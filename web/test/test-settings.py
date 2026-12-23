# The settings editor's server and host side, end to end on throwaway data: web/server.py (plain HTTP on localhost),
# bin/voce-watch for one agent whose session folder is a scratch project, bin/voce-settings, bin/voce-say. Fake people
# (alice admin, bob publisher, carol viewer) and fake rules: nothing of a real session.
# The grammar of the rules is claude-tgbot's ccrules.py, the one implementation: VOCE_TGBOT must name its checkout.
# usage: VOCE_TGBOT=<claude-tgbot dir> python3 test-settings.py <pavarotti dir>   (needs jq and inotifywait, as voce-watch does)
import fcntl, hashlib, http.client, importlib.machinery, importlib.util, json, os, shutil, signal, socket, subprocess, sys, tempfile, threading, time, urllib.error, urllib.request

PAV = os.path.abspath(sys.argv[1])
TGBOT = os.environ.get("VOCE_TGBOT")
if not TGBOT or not os.path.isfile(os.path.join(TGBOT, "ccrules.py")):
    sys.exit("test-settings.py: set VOCE_TGBOT to the claude-tgbot checkout (its ccrules.py is the rules' grammar)")
A, B, C, R = "a" * 40, "b" * 40, "c" * 40, "r" * 40
ok = fail = 0


def check(name, cond, extra=""):
    global ok, fail
    ok += bool(cond)
    fail += not cond
    print(f"{'ok  ' if cond else 'FAIL'} {name}{'' if cond else '  ' + str(extra)}", flush=True)


def sha(b):
    return hashlib.sha256(b).hexdigest()


tmp = tempfile.mkdtemp(prefix="voce-settings-")
data, proj, trans = (os.path.join(tmp, d) for d in ("data", "proj", "transcripts"))
for d in (data, os.path.join(proj, ".claude"), trans, os.path.join(data, "notes")):
    os.makedirs(d)
users = [{"id": u, "name": u, "role": r, "token_sha256": sha(t.encode()), "agents": ["notes", "other"]}
         for u, r, t in (("alice", "admin", A), ("bob", "publisher", B), ("carol", "viewer", C))]
json.dump({"agents": [{"id": "notes", "title": "Notes"}, {"id": "other", "title": "Other"}], "users": users},
          open(os.path.join(data, "agents.json"), "w"))
LOCAL = os.path.join(proj, ".claude", "settings.local.json")
SHARED = os.path.join(proj, ".claude", "settings.json")
FIRST = json.dumps({"permissions": {"allow": ["Bash(fixture-marker-cmd:*)", "Read(//scratch/**)"], "deny": ["WebFetch(domain:fixture.invalid)"]},
                    "hooks": {}}, indent=2) + "\n"
open(LOCAL, "w").write(FIRST)
os.chmod(LOCAL, 0o640)
open(SHARED, "w").write('{"permissions": {"allow": ["Bash"]}}\n')
SHARED_BYTES = open(SHARED, "rb").read()


def listens(port):
    """Until the server just started takes connections."""
    for _ in range(300):
        try:
            return socket.create_connection(("127.0.0.1", port), 1).close()
        except OSError:
            time.sleep(0.1)
    sys.exit(f"no server on :{port} after 30 s")


s = socket.socket(); s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]; s.close()
srvlog = open(os.path.join(tmp, "srv.log"), "w")
srv = subprocess.Popen([sys.executable, os.path.join(PAV, "web", "server.py")], stderr=srvlog,
                       env=dict(os.environ, VOCE_REPLY_TOKEN=R, VOCE_DATA=data, VOCE_PORT=str(port), VOCE_CERT=""))
envf = os.path.join(tmp, "env")
open(envf, "w").write(f"VOCE_URL=http://127.0.0.1:{port}\nVOCE_REPLY_TOKEN={R}\n")
URL = f"http://127.0.0.1:{port}/a/notes/"
listens(port)


def req(method, path, body=None, cookie=None, token=None, ctype="application/json", agent="notes"):
    h = {}
    if cookie:
        h["Cookie"] = f"voce_{agent}={cookie}"
    if token:
        h["Authorization"] = f"Bearer {token}"
    if body is not None:
        h["Content-Type"] = ctype
        body = body if isinstance(body, bytes) else json.dumps(body).encode()
    r = urllib.request.Request(f"http://127.0.0.1:{port}/a/{agent}/{path}", data=body, method=method, headers=h)
    try:
        with urllib.request.urlopen(r, timeout=10) as x:
            return x.status, json.loads(x.read() or b"null")
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"null")


def stream(cookie, out):
    """An event stream of a page, its events appended to `out` as (event, data)."""
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=60)
    c.request("GET", "/a/notes/api/events", headers={"Cookie": f"voce_notes={cookie}"})
    r = c.getresponse()
    ev = None
    while True:
        line = r.fp.readline()
        if not line:
            return
        line = line.decode().strip()
        if line.startswith("event: "):
            ev = line[7:]
        elif line.startswith("data: ") and ev:
            out.append((ev, json.loads(line[6:])))
            ev = None


def until(cond, t=8.0):
    end = time.monotonic() + t
    while time.monotonic() < end:
        v = cond()
        if v:
            return v
        time.sleep(0.1)
    return cond()


inbox = os.path.join(data, "notes", "inbox")
# ---- before any watcher: nothing to show, nothing to write (an older watcher would hand a write to the session)
check("no watcher yet: GET gives null", req("GET", "api/settings", cookie=A) == (200, {"settings": None, "done": []}))
code, j = req("POST", "api/settings", {"base": sha(FIRST.encode()), "text": FIRST}, cookie=A)
check("no watcher yet: a write is refused 503, nothing in the inbox", code == 503 and not os.listdir(inbox) if os.path.isdir(inbox) else code == 503, (code, j))

# ---- the watcher
wenv = dict(os.environ, VOCE_DATA_DIR=data, VOCE_ENV=envf, WATCHD_DIR=proj, VOCE_TRANSCRIPTS=trans)
wout = open(os.path.join(tmp, "watch.out"), "w")
watch = subprocess.Popen(["bash", os.path.join(PAV, "bin", "voce-watch"), "notes"], env=wenv, stdout=wout, stderr=subprocess.STDOUT,
                         start_new_session=True)
m = until(lambda: req("GET", "api/settings", cookie=A)[1]["settings"])
check("the watcher posts the file: its text and hash", m and m["text"] == FIRST and m["hash"] == sha(FIRST.encode())
      and m["exists"] and m["path"] == LOCAL and m["backups"] == [] and m["problem"] is None, m)

# ---- who may see it
check("no cookie: 401", req("GET", "api/settings")[0] == 401)
check("a viewer: 403", req("GET", "api/settings", cookie=C)[0] == 403)
check("a publisher: 403", req("GET", "api/settings", cookie=B)[0] == 403)
check("the reply token: 401 (a page route)", req("GET", "api/settings", token=R)[0] == 401)
for who, ck in (("viewer", C), ("publisher", B)):
    code, _ = req("POST", "api/settings", {"base": m["hash"], "text": FIRST}, cookie=ck)
    check(f"a {who} cannot write: 403", code == 403)
check("nothing reached the inbox from them", not [n for n in os.listdir(inbox) if "settings" in n])
code, _ = req("POST", "api/settings-file", m, cookie=A)
check("a page cannot post the file (reply side): 401", code == 401)
code, _ = req("POST", "api/settings-done", {"req": "0123abcd", "ok": True}, cookie=A)
check("a page cannot post an outcome (reply side): 401", code == 401)

# event streams: an admin's and a viewer's
ev_admin, ev_viewer = [], []
for ck, out in ((A, ev_admin), (C, ev_viewer)):
    threading.Thread(target=stream, args=(ck, out), daemon=True).start()
time.sleep(0.8)
check("an admin's stream gets the file's hash at once, no content", any(e == "settings" and d["hash"] == m["hash"] and "text" not in d for e, d in ev_admin), ev_admin)

# ---- the page's checks
H = m["hash"]
for name, body, want in (
        ("not JSON", {"base": H, "text": "{nope"}, 400),
        ("NaN", {"base": H, "text": '{"a": NaN}'}, 400),
        ("a key twice", {"base": H, "text": '{"a": 1, "a": 2}'}, 400),
        ("not an object", {"base": H, "text": "[1]"}, 400),
        ("too large", {"base": H, "text": json.dumps({"x": "y" * (130 * 1024)})}, 413),
        ("a base that is no hash", {"base": "../x", "text": FIRST}, 400),
        ("a backup that is not one", {"base": H, "restore": "../../settings.json"}, 400)):
    code, j = req("POST", "api/settings", body, cookie=A)
    check(f"refused, {name}: {want}", code == want, (code, j))
code, j = req("POST", "api/settings", {"base": "0" * 64, "text": FIRST}, cookie=A)
check("a stale base: 409 conflict with the hash on file", code == 409 and j == {"error": "conflict", "hash": H}, (code, j))
time.sleep(0.5)
check("none of them reached the inbox", not [n for n in os.listdir(inbox) if "settings" in n])

# ---- a write
st0 = os.stat(LOCAL)
NEW = json.dumps({"permissions": {"allow": ["Bash(fixture-marker-cmd:*)", "Read(//scratch/**)", "Bash(fixture-new *)"],
                                  "ask": ["Bash(fixture-ask:*)"], "deny": []}, "hooks": {}, "env": {"FIXTURE": "1"}}, indent=2) + "\n"
code, j = req("POST", "api/settings", {"base": H, "text": NEW}, cookie=A)
check("an admin's write: 202 {req}", code == 202 and len(j.get("req", "")) == 8, (code, j))
rq = j.get("req")
done = until(lambda: next((d for e, d in ev_admin if e == "settings-done" and d["req"] == rq), None))
check("its outcome to the admin's page: ok, the new hash, a backup", done and done["ok"] and done["hash"] == sha(NEW.encode()) and done.get("backup"), done)
check("the file on disk is the text sent, byte for byte", open(LOCAL).read() == NEW)
st1 = os.stat(LOCAL)
check("written by a rename (a new inode), its mode kept", st1.st_ino != st0.st_ino and (st1.st_mode & 0o777) == 0o640, (st0.st_ino, st1.st_ino, oct(st1.st_mode)))
check("no temporary file left beside it", sorted(os.listdir(os.path.join(proj, ".claude"))) == ["settings.json", "settings.local.json"],
      os.listdir(os.path.join(proj, ".claude")))
bdir = os.path.join(data, "notes", "settings")
check("the old version kept, byte for byte", done and open(os.path.join(bdir, done["backup"])).read() == FIRST)
m2 = until(lambda: (lambda x: x if x and x["hash"] == sha(NEW.encode()) else None)(req("GET", "api/settings", cookie=A)[1]["settings"]))
check("the server has the new file, and its version", m2 and m2["text"] == NEW and [b["name"] for b in m2["backups"]] == [done["backup"]], m2)
check("a viewer's stream got nothing of it", not [e for e, _ in ev_viewer if e.startswith("settings")], ev_viewer)
logl = open(os.path.join(data, "notes", "settings.log")).read()
check("logged: who, the counts, the keys; never a rule or a value", "by=alice write" in logl and "allow +1 -0" in logl
      and "ask +1 -0" in logl and "+env" in logl and "fixture" not in logl and "FIXTURE" not in logl, logl)
check("the server's log has none of the file", "fixture" not in open(os.path.join(tmp, "srv.log")).read())
check("the session got no line (stdout)", open(os.path.join(tmp, "watch.out")).read() == "", open(os.path.join(tmp, "watch.out")).read())

# ---- a rule Claude Code rejects: JSON, so the server lets it through; the host refuses it
H2 = sha(NEW.encode())
BAD = json.dumps({"permissions": {"allow": ["bash(ls)", "WebFetch(fixture.invalid)"]}}, indent=2) + "\n"
code, j = req("POST", "api/settings", {"base": H2, "text": BAD}, cookie=A)
rq = j.get("req")
done = until(lambda: next((d for e, d in ev_admin if e == "settings-done" and d["req"] == rq), None))
check("rules Claude Code rejects: refused by the host, with why", code == 202 and done and not done["ok"] and done["error"] == "invalid"
      and len(done["problems"]) == 2 and "uppercase" in done["problems"][0], done)
check("the file untouched", open(LOCAL).read() == NEW)

# ---- the file changed on disk meanwhile (the Telegram bridge's «always»): the host writes nothing
code, j = req("POST", "api/settings", {"base": H2, "text": FIRST}, cookie=A)
rq = j.get("req")
OTHER = NEW.replace('"Bash(fixture-new *)"', '"Bash(fixture-new *)",\n      "Bash(fixture-always)"')
open(LOCAL + ".x", "w").write(OTHER)
os.replace(LOCAL + ".x", LOCAL)  # before the watcher gets to the request? usually not: then the write wins, and that is
time.sleep(0.1)                  # checked below by voce-settings directly
done = until(lambda: next((d for e, d in ev_admin if e == "settings-done" and d["req"] == rq), None))
check("a write raced by a change on disk: refused as a conflict, or written over the old base only",
      done and ((not done["ok"] and done["error"] == "conflict" and open(LOCAL).read() == OTHER) or (done["ok"] and open(LOCAL).read() == FIRST)), done)
cur = open(LOCAL, "rb").read()
r = subprocess.run([os.path.join(PAV, "bin", "voce-settings"), "apply", "--dir", proj, "--data", os.path.join(data, "notes"), "--by", "alice"],
                   input=json.dumps({"base": H2 if sha(cur) != H2 else "0" * 64, "text": NEW}).encode(), capture_output=True)
res = json.loads(r.stdout)
check("voce-settings: a base that is not the file on disk → conflict, the hash it has, nothing written",
      res == {"ok": False, "error": "conflict", "hash": sha(cur)} and open(LOCAL, "rb").read() == cur, res)
ev = until(lambda: [d for e, d in ev_admin if e == "settings" and d["hash"] == sha(cur)])
check("a change on disk reaches the admin's page as `settings` with the new hash", ev, ev_admin[-3:])

# ---- put a version back
m3 = until(lambda: (lambda x: x if x and x["hash"] == sha(cur) else None)(req("GET", "api/settings", cookie=A)[1]["settings"]))
first_b = next(b for b in m3["backups"] if b["hash"] == sha(FIRST.encode()))
code, j = req("POST", "api/settings", {"base": m3["hash"], "restore": first_b["name"]}, cookie=A)
rq = j.get("req")
done = until(lambda: next((d for e, d in ev_admin if e == "settings-done" and d["req"] == rq), None))
check("restore: the version put back, the one it replaced kept", done and done["ok"] and open(LOCAL).read() == FIRST
      and open(os.path.join(bdir, done["backup"]), "rb").read() == cur, done)

# ---- the watcher's own guards: a request not from an admin, a stale one (written into the inbox as the server would)
for name, extra, why in (("not from an admin", {"role": "publisher"}, "admins only"),
                         ("older than 2 minutes", {"time": "2020-01-01T00:00:00Z"}, "older than 2 minutes")):
    rid = os.urandom(4).hex()
    body = {"settings": {"base": sha(FIRST.encode()), "text": NEW}, "req": rid, "from": "alice", "role": "admin",
            "time": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), **extra}
    t = os.path.join(inbox, f".tmp-{rid}")
    open(t, "w").write(json.dumps(body))
    os.replace(t, os.path.join(inbox, f"20990101T000000000-{rid}-settings.json"))
    done = until(lambda: next((d for e, d in ev_admin if e == "settings-done" and d["req"] == rid), None))
    check(f"the watcher refuses one {name}", done and not done["ok"] and why in done["error"] and open(LOCAL).read() == FIRST, done)

# ---- the server keeps the newest file: an older post (the watcher posts from two places) is dropped
m4 = req("GET", "api/settings", cookie=A)[1]["settings"]
code, j = req("POST", "api/settings-file", {**m4, "mtime_ns": m4["mtime_ns"] - 10**9, "text": NEW, "hash": H2}, token=R)
check("an older post is dropped", code == 200 and j["stale"] and req("GET", "api/settings", cookie=A)[1]["settings"]["hash"] == m4["hash"], j)
code, _ = req("POST", "api/settings-file", {**m4, "text": "x" * (129 * 1024)}, token=R)
check("a post over the size: 400", code == 400)

# ---- voce-settings alone: versions kept (the newest 20), links refused, settings.json never touched
d2 = os.path.join(tmp, "d2")
os.makedirs(os.path.join(d2, "p", ".claude"))
os.makedirs(os.path.join(d2, "data"))
VS = [os.path.join(PAV, "bin", "voce-settings")]
base = "none"
for i in range(25):
    t = json.dumps({"permissions": {"allow": [f"Bash(fixture-{i})"]}}, indent=2) + "\n"
    out = json.loads(subprocess.run(VS + ["apply", "--dir", os.path.join(d2, "p"), "--data", os.path.join(d2, "data"), "--by", "x"],
                                    input=json.dumps({"base": base, "text": t}).encode(), capture_output=True).stdout)
    if not out.get("ok"):
        break
    base = out["hash"]
    time.sleep(1.01 if i in (0, 1) else 0)  # distinct names for the first ones; the rest share seconds (and differ by hash)
shown = json.loads(subprocess.run(VS + ["show", "--dir", os.path.join(d2, "p"), "--data", os.path.join(d2, "data")], capture_output=True).stdout)
check("25 writes from no file: all ok, the newest 20 versions kept", out.get("ok") and len(shown["backups"]) == 20
      and len(os.listdir(os.path.join(d2, "data", "settings"))) == 20, (out, len(shown["backups"])))
os.makedirs(os.path.join(d2, "q", ".claude"))
victim = os.path.join(d2, "victim.json")
open(victim, "w").write("{}\n")
os.symlink(victim, os.path.join(d2, "q", ".claude", "settings.local.json"))
shown = json.loads(subprocess.run(VS + ["show", "--dir", os.path.join(d2, "q"), "--data", os.path.join(d2, "data")], capture_output=True).stdout)
out = json.loads(subprocess.run(VS + ["apply", "--dir", os.path.join(d2, "q"), "--data", os.path.join(d2, "data")],
                                input=json.dumps({"base": sha(b"{}\n"), "text": '{"a": 1}'}).encode(), capture_output=True).stdout)
check("a link in place of the file: shown as a problem, never written through", shown["problem"] and not shown["text"]
      and not out["ok"] and open(victim).read() == "{}\n", (shown["problem"], out))
# ---- two writers at once: the gate adds a rule while a save is on its way
dl = os.path.join(d2, "l", ".claude")
fl = os.path.join(dl, "settings.local.json")
os.makedirs(dl)
RULES = lambda *deny: json.dumps({"permissions": {"allow": ["Bash(fixture-a)"], "deny": list(deny)}})


def swap(text):
    open(fl + ".x", "w").write(text)
    os.replace(fl + ".x", fl)


swap(RULES())
fd = os.open(dl, os.O_RDONLY | os.O_DIRECTORY)  # the gate's part, as claude-tgbot does it
fcntl.flock(fd, fcntl.LOCK_EX)
p = subprocess.Popen(VS + ["apply", "--dir", os.path.join(d2, "l"), "--data", os.path.join(d2, "data")], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
p.stdin.write(json.dumps({"base": sha(RULES().encode()), "text": '{"model": "opus"}'}).encode())
p.stdin.close()
time.sleep(1.5)
waits = p.poll() is None and open(fl).read() == RULES()
swap(RULES("Bash(fixture-never)"))
os.close(fd)
out = json.loads(p.stdout.read())
check("a save waits for whoever has the file, then finds it changed: a conflict, the rule stays", waits
      and out == {"ok": False, "error": "conflict", "hash": sha(RULES("Bash(fixture-never)").encode())} and open(fl).read() == RULES("Bash(fixture-never)"), (waits, out))
sys.dont_write_bytecode = True
loader = importlib.machinery.SourceFileLoader("voce_settings", VS[0])
mod = importlib.util.module_from_spec(importlib.util.spec_from_loader("voce_settings", loader))
loader.exec_module(mod)
real = os.fsync


def late(fd):  # Claude Code, which takes no lock, while the new text goes to the disk
    if "/.settings.local.json.voce-" in os.readlink(f"/proc/self/fd/{fd}"):
        swap(RULES("Bash(fixture-late)"))
    real(fd)


os.fsync = late
out = mod.apply(os.path.join(d2, "l"), os.path.join(d2, "data"), "x", {"base": sha(open(fl, "rb").read()), "text": '{"model": "opus"}'})
os.fsync = real
check("… and one who takes no lock, up to the rename: the same", out == {"ok": False, "error": "conflict", "hash": sha(RULES("Bash(fixture-late)").encode())}
      and open(fl).read() == RULES("Bash(fixture-late)") and os.listdir(dl) == ["settings.local.json"], (out, os.listdir(dl)))
check("settings.json never touched", open(SHARED, "rb").read() == SHARED_BYTES)
r = subprocess.run(VS + ["check"], input=open(LOCAL, "rb").read(), capture_output=True)
check("check: the file as written is clean", r.returncode == 0 and not r.stdout, r.stdout)

# Claude Code's grammar, claude-tgbot's ccrules.py the one implementation: the 41 rules whose verdicts matched Claude Code's
# /status, through voce-settings (the host's check) and through api/rules (what the page shows)
corpus = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "rules.json")))
wrong = [(r, k, want) for r, k, want in corpus
         if (subprocess.run(VS + ["check"], input=json.dumps({"permissions": {k: [r]}}).encode(), capture_output=True).returncode != 0)
         != (want == "error")]
check(f"voce-settings check: {len(corpus)} rules, the errors as Claude Code's", not wrong, wrong)
wrong = []
for kind in ("allow", "deny"):
    part = [(r, w) for r, k, w in corpus if k == kind]
    code, j = req("POST", "api/rules", {"kind": kind, "rules": [r for r, _ in part]}, cookie=A)
    got = [("error" if v["error"] else "warning" if v["warning"] else "ok") for v in j["verdicts"]] if code == 200 else []
    wrong += [(r, w, g) for (r, w), g in zip(part, got) if g != w] or ([] if code == 200 else [code])
check(f"api/rules: {len(corpus)} rules, error, warning or nothing as Claude Code's", not wrong, wrong)
code, j = req("POST", "api/rules", {"kind": "allow", "rules": ["Bash(git push origin *)", "Bash(git *)", "Edit(//x/a/**)"],
                                    "proposed": ["Bash(git push *)", "Bash(git push *)", "Edit(//x/**)"]}, cookie=A)
check("api/rules: the split to show, broader than proposed", code == 200 and [v["broader"] for v in j["verdicts"]] == [False, True, False]
      and j["verdicts"][0]["tool"] == "Bash" and j["verdicts"][0]["pattern"] == "git push origin *", j)
check("api/rules: admins only", req("POST", "api/rules", {"kind": "allow", "rules": ["Bash"]}, cookie=B)[0] == 403
      and req("POST", "api/rules", {"kind": "allow", "rules": ["Bash"]}, cookie=C)[0] == 403
      and req("POST", "api/rules", {"kind": "allow", "rules": ["Bash"]})[0] == 401)
check("api/rules: a bad question: 400", req("POST", "api/rules", {"kind": "maybe", "rules": ["Bash"]}, cookie=A)[0] == 400
      and req("POST", "api/rules", {"kind": "allow", "rules": ["Bash"], "proposed": []}, cookie=A)[0] == 400)
# no grammar: said, nothing judged, nothing written
s2 = socket.socket(); s2.bind(("127.0.0.1", 0)); port2 = s2.getsockname()[1]; s2.close()
log2 = open(os.path.join(tmp, "srv2.log"), "w")
env2 = {k: v for k, v in os.environ.items() if k != "VOCE_TGBOT"}
srv2 = subprocess.Popen([sys.executable, os.path.join(PAV, "web", "server.py")], stderr=log2,
                        env=dict(env2, VOCE_REPLY_TOKEN=R, VOCE_DATA=data, VOCE_PORT=str(port2), VOCE_CERT=""))
listens(port2)
r2 = urllib.request.Request(f"http://127.0.0.1:{port2}/a/notes/api/rules", data=json.dumps({"kind": "allow", "rules": ["Bash"]}).encode(),
                            method="POST", headers={"Cookie": f"voce_notes={A}", "Content-Type": "application/json"})
try:
    urllib.request.urlopen(r2, timeout=10); code2 = 200
except urllib.error.HTTPError as e:
    code2, why2 = e.code, json.loads(e.read())["error"]
srv2.terminate(); srv2.wait(5)
check("no VOCE_TGBOT: api/rules 503, the start says so", code2 == 503 and "VOCE_TGBOT" in why2 and "no claude-tgbot ccrules.py" in open(os.path.join(tmp, "srv2.log")).read(), code2)
r = subprocess.run(VS + ["apply", "--dir", os.path.join(d2, "p"), "--data", os.path.join(d2, "data"), "--by", "x"], capture_output=True, text=True,
                   input=json.dumps({"base": "none", "text": '{"permissions": {"allow": ["Bash"]}}'}), env=dict(env2, VOCE_ENV="/dev/null"))
check("no VOCE_TGBOT: voce-settings writes nothing, says why", json.loads(r.stdout)["ok"] is False and "VOCE_TGBOT" in json.loads(r.stdout)["error"], r.stdout)

os.killpg(watch.pid, signal.SIGTERM)
srv.terminate()
watch.wait(5)
srv.wait(5)
print(f"{ok}/{ok + fail}")
if not fail:
    shutil.rmtree(tmp)
else:
    print("kept", tmp)
sys.exit(1 if fail else 0)
