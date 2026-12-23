# The permission requests' server and host side, end to end on throwaway data: web/server.py in this process (plain HTTP
# on localhost, its Web Push replaced by a recorder), bin/voce-watch for one agent whose `perm` dir is a scratch
# consumer, bin/voce-perm, bin/voce-say. The hook is played by this script: it writes the pending files as claude-tgbot's
# hooks/permission.py does, reads the answers, writes the outcomes. Fake people (alice admin, bob publisher, carol viewer).
# usage: VOCE_TGBOT=<claude-tgbot dir> python3 test-perms.py <pavarotti dir>   (needs jq and inotifywait, as voce-watch does)
import fcntl, hashlib, http.client, importlib.util, json, os, shutil, signal, socket, subprocess, sys, tempfile, threading, time
import urllib.error, urllib.request

PAV = os.path.abspath(sys.argv[1])
if not os.path.isfile(os.path.join(os.environ.get("VOCE_TGBOT") or "/nonexistent", "ccrules.py")):
    sys.exit("test-perms.py: set VOCE_TGBOT to the claude-tgbot checkout (its ccrules.py checks the edited rules)")
A, B, C, R = "a" * 40, "b" * 40, "c" * 40, "r" * 40
ok = fail = 0


def check(name, cond, extra=""):
    global ok, fail
    ok += bool(cond)
    fail += not cond
    print(f"{'ok  ' if cond else 'FAIL'} {name}{'' if cond else '  ' + str(extra)}", flush=True)


def sha(b):
    return hashlib.sha256(b).hexdigest()


tmp = tempfile.mkdtemp(prefix="voce-perms-")
data, proj, cons, trans = (os.path.join(tmp, d) for d in ("data", "proj", "consumer", "transcripts"))
perm = os.path.join(cons, "perm")
for d in (data, os.path.join(proj, ".claude"), perm, trans, os.path.join(data, "notes"), os.path.join(data, "other")):
    os.makedirs(d)
users = [{"id": u, "name": u, "role": r, "token_sha256": sha(t.encode()), "agents": ["notes", "other"]}
         for u, r, t in (("alice", "admin", A), ("bob", "publisher", B), ("carol", "viewer", C))]
json.dump({"agents": [{"id": "notes", "title": "Notes", "perm": cons}, {"id": "other", "title": "Other"}], "users": users},
          open(os.path.join(data, "agents.json"), "w"))
open(os.path.join(proj, ".claude", "settings.local.json"), "w").write("{}\n")

# ---- the server, in this process, with a recording push
sys.dont_write_bytecode = True  # no __pycache__ beside server.py
spec = importlib.util.spec_from_file_location("voce_server", os.path.join(PAV, "web", "server.py"))
srvmod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(srvmod)
srvlog = open(os.path.join(tmp, "srv.log"), "w")
srvmod.log = lambda msg: print(msg, file=srvlog, flush=True)  # the server's log, to a file the checks read
pushes = []


class FakePush(srvmod.Push):
    def __init__(self):
        self.key = "k"

    def _send(self, hub, subs, body):
        for s in subs:
            pushes.append((s["owner"], json.loads(body)))


srv = srvmod.Server(("127.0.0.1", 0), srvmod.Handler)
srv.reply_token, srv.reply_from = R, {srvmod.ipaddress.ip_address("127.0.0.1")}
srv.agents = srvmod.Agents(data, 100)
srv.push, srv.tls = FakePush(), None
port = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
for who, (endpoint, owner) in {"a": ("https://push.invalid/alice", "alice"), "b": ("https://push.invalid/bob", "bob")}.items():
    srv.agents.hub("notes").subscribe({"endpoint": endpoint, "keys": {"p256dh": "x", "auth": "y"}, "owner": owner})
envf = os.path.join(tmp, "env")
open(envf, "w").write(f"VOCE_URL=http://127.0.0.1:{port}\nVOCE_REPLY_TOKEN={R}\n")


def req(method, path, body=None, cookie=None, token=None, agent="notes"):
    h = {}
    if cookie:
        h["Cookie"] = f"voce_{agent}={cookie}"
    if token:
        h["Authorization"] = f"Bearer {token}"
    if body is not None:
        h["Content-Type"] = "application/json"
        body = json.dumps(body).encode()
    r = urllib.request.Request(f"http://127.0.0.1:{port}/a/{agent}/{path}", data=body, method=method, headers=h)
    try:
        with urllib.request.urlopen(r, timeout=10) as x:
            return x.status, json.loads(x.read() or b"null")
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"null")


def stream(cookie, out, agent="notes"):
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=120)
    c.request("GET", f"/a/{agent}/api/events", headers={"Cookie": f"voce_{agent}={cookie}"})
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


def put(path, obj):
    t = os.path.join(os.path.dirname(path), "." + os.path.basename(path) + ".tmp")
    open(t, "w").write(json.dumps(obj))
    os.replace(t, path)


held = {}  # the requests this script's hook waits on: their descriptors


def pending(pid, tool="Bash", what="git push origin main", rules=("Bash(git push *)",), waiting=True):
    obj = {"tool": tool, "at": time.time()}
    if waiting:
        obj.update(agent="proj", what=what, desc="push the branch", rules=list(rules), kind="dialog", until=int(time.time() + 300))
    t = os.path.join(perm, f".{pid}.json")
    held[pid] = open(t, "w")
    held[pid].write(json.dumps(obj))
    held[pid].flush()
    if waiting:
        fcntl.flock(held[pid], fcntl.LOCK_EX)
    os.rename(t, os.path.join(perm, f"{pid}.json"))


def hook_ends(pid, choice, by, where, rules=None):
    """As the hook does when it is answered: the answer read, or closed with none, the pending removed, the outcome written."""
    if not os.path.exists(os.path.join(perm, f"{pid}.answer")):
        put(os.path.join(perm, f"{pid}.answer"), {"choice": None})
    os.unlink(os.path.join(perm, f"{pid}.json"))
    held.pop(pid).close()
    put(os.path.join(perm, f"{pid}.done"), {"choice": choice, "by": by, "where": where, "rules": rules, "at": time.time()})


P1, P2, P3 = "1" * 16, "2" * 16, "3" * 16
# ---- before the watcher: nothing, and nothing to answer
check("no watcher: GET gives no list", req("GET", "api/perms", cookie=A) == (200, {"pending": None, "done": []}))
check("no watcher: an answer is refused (not pending)", req("POST", "api/perm", {"id": P1, "choice": "y"}, cookie=A)[0] == 409)

wenv = dict(os.environ, VOCE_DATA_DIR=data, VOCE_ENV=envf, WATCHD_DIR=proj, VOCE_TRANSCRIPTS=trans)
wout = open(os.path.join(tmp, "watch.out"), "w")
watch = subprocess.Popen(["bash", os.path.join(PAV, "bin", "voce-watch"), "notes"], env=wenv, stdout=wout, stderr=subprocess.STDOUT,
                         start_new_session=True)
until(lambda: req("GET", "api/perms", cookie=A)[1]["pending"] is not None)
check("the watcher posts the (empty) list", req("GET", "api/perms", cookie=A) == (200, {"pending": [], "done": []}))

ev_admin, ev_viewer, ev_peek_admin, ev_peek_viewer = [], [], [], []
threading.Thread(target=stream, args=(A, ev_admin), daemon=True).start()
threading.Thread(target=stream, args=(C, ev_viewer), daemon=True).start()
threading.Thread(target=stream, args=(A, ev_peek_admin, "other"), daemon=True).start()
threading.Thread(target=stream, args=(C, ev_peek_viewer, "other"), daemon=True).start()
time.sleep(0.8)
# the admin has a page open now: no push to alice. Close it for the push checks below: a second admin stream is kept
# only on "other"... which also counts as a page open. So the push checks use a fresh request with no page open, later.

# ---- a request the hook does not wait on yet ({tool, at} only): not shown
pending(P1, waiting=False)
time.sleep(2.5)
check("a pending file without `until` (the hook not waiting yet) is not shown", req("GET", "api/perms", cookie=A)[1]["pending"] == [])
# ---- now it waits
pending(P1)
lst = until(lambda: req("GET", "api/perms", cookie=A)[1]["pending"])
check("waiting: shown with tool, what, desc, rules, kind, until", lst and lst[0]["id"] == P1 and lst[0]["what"] == "git push origin main"
      and lst[0]["rules"] == ["Bash(git push *)"] and lst[0]["kind"] == "dialog" and lst[0]["until"] > time.time(), lst)
check("the admin's stream gets `perms`", until(lambda: [d for e, d in ev_admin if e == "perms" and d["pending"] and d["pending"][0]["id"] == P1]))
check("a viewer's stream gets nothing of it", not [e for e, _ in ev_viewer if e.startswith("perm")], ev_viewer)
pa = until(lambda: [d for e, d in ev_peek_admin if e == "peer" and d.get("id") == "notes" and d.get("perms") == 1])
check("an admin's page on another agent: `peer` carries perms 1", pa, [d for e, d in ev_peek_admin if e == "peer"])
check("a viewer's page on another agent: `peer` without perms", [d for e, d in ev_peek_viewer if e == "peer"]
      and not any("perms" in d for e, d in ev_peek_viewer if e == "peer"))
h = req("GET", "api/history", cookie=A, agent="other")[1]
hv = req("GET", "api/history", cookie=C, agent="other")[1]
check("api/history: perms for an admin, none for a viewer", next(a for a in h["agents"] if a["id"] == "notes").get("perms") == 1
      and all("perms" not in a for a in hv["agents"]), (h["agents"], hv["agents"]))
check("with alice's page open: no push to her, and never to bob (not an admin)", not pushes, pushes)

# ---- who may see and answer
for who, ck, code in (("no cookie", None, 401), ("a viewer", C, 403), ("a publisher", B, 403)):
    check(f"GET api/perms, {who}: {code}", req("GET", "api/perms", cookie=ck)[0] == code)
    check(f"POST api/perm, {who}: {code}", req("POST", "api/perm", {"id": P1, "choice": "y"}, cookie=ck)[0] == code)
check("a page cannot post the list (reply side): 401", req("POST", "api/perms", {"pending": [], "done": []}, cookie=A)[0] == 401)
for name, body, code in (("a bad choice", {"id": P1, "choice": "x"}, 400), ("rules with yes", {"id": P1, "choice": "y", "rules": ["Bash"]}, 400),
                         ("a rule on two lines", {"id": P1, "choice": "a", "rules": ["Bash(a\nb)"]}, 400),
                         ("an id not pending", {"id": "f" * 16, "choice": "y"}, 409), ("a path for an id", {"id": "../x", "choice": "y"}, 409)):
    check(f"refused, {name}: {code}", req("POST", "api/perm", body, cookie=A)[0] == code)
time.sleep(0.5)
check("none of them reached the hook", not os.path.exists(os.path.join(perm, f"{P1}.answer")))

# ---- an edited rule Claude Code rejects: the host refuses it, writes nothing
code, j = req("POST", "api/perm", {"id": P1, "choice": "a", "rules": ["bash(git push)"]}, cookie=A)
rq = j.get("req")
ans = until(lambda: next((d for e, d in ev_admin if e == "perm-answer" and d["req"] == rq), None))
check("an invalid edited rule: refused by the host, why", code == 202 and ans and not ans["ok"] and "invalid rule" in ans["error"]
      and not os.path.exists(os.path.join(perm, f"{P1}.answer")), ans)

# ---- «always» with an edited rule: the hook's answer file, as the bridge writes it, plus via and rules
code, j = req("POST", "api/perm", {"id": P1, "choice": "a", "rules": ["Bash(git push origin *)"]}, cookie=A)
rq = j.get("req")
ans = until(lambda: next((d for e, d in ev_admin if e == "perm-answer" and d["req"] == rq), None))
af = os.path.join(perm, f"{P1}.answer")
check("answered: 202, the watcher says ok", code == 202 and ans and ans["ok"], ans)
check("the answer file: choice, by, chat 0, via pavarotti, the edited rules", os.path.exists(af)
      and json.load(open(af)) == {"choice": "a", "by": "alice", "chat": 0, "via": "pavarotti", "rules": ["Bash(git push origin *)"]})
code, j = req("POST", "api/perm", {"id": P1, "choice": "n"}, cookie=A)
ans = until(lambda: next((d for e, d in ev_admin if e == "perm-answer" and d["req"] == j.get("req")), None))
check("a second answer before the hook took the first: refused", ans and not ans["ok"] and "already" in ans["error"]
      and json.load(open(af))["choice"] == "a", ans)
plog = open(os.path.join(data, "notes", "perms.log")).read()
check("logged: who, the tool, the choice, the rule", f"by=alice id={P1} tool=Bash choice=a edited rules=Bash(git push origin *)" in plog, plog)
check("the session got no line (stdout)", open(os.path.join(tmp, "watch.out")).read() == "")
hook_ends(P1, "a", "alice", "pavarotti", ["Bash(git push origin *)"])
done = until(lambda: next((d for e, d in ev_admin if e == "perm-done" and d["id"] == P1), None))
check("the hook took it: `perm-done` with how, where and the tool", done and done["choice"] == "a" and done["where"] == "pavarotti"
      and done["by"] == "alice" and done["tool"] == "Bash", done)
check("the list is empty again; peer perms 0", until(lambda: req("GET", "api/perms", cookie=A)[1]["pending"] == [])
      and until(lambda: [d for e, d in ev_peek_admin if e == "peer" and d.get("id") == "notes" and d.get("perms") == 0]))

# ---- decided elsewhere: on Telegram, in the pane
pending(P2, what="rm -rf build")
until(lambda: req("GET", "api/perms", cookie=A)[1]["pending"])
hook_ends(P2, "y", "alice", "telegram")
done = until(lambda: next((d for e, d in ev_admin if e == "perm-done" and d["id"] == P2), None))
check("decided on Telegram: perm-done says so", done and done["choice"] == "y" and done["where"] == "telegram", done)
code, _ = req("POST", "api/perm", {"id": P2, "choice": "n"}, cookie=A)
check("answering it afterwards: 409", code == 409)

# ---- pushes: with no page open, a new request goes to the admins' devices only, and its end replaces it
os.killpg(watch.pid, signal.SIGSTOP)  # nothing posted while the streams close
srv.shutdown(); srv.server_close()
srv = srvmod.Server(("127.0.0.1", port), srvmod.Handler)  # the same address: no stream open on it
srv.reply_token, srv.reply_from, srv.agents, srv.push, srv.tls = R, {srvmod.ipaddress.ip_address("127.0.0.1")}, srvmod.Agents(data, 100), FakePush(), None
srv.agents.hub("notes").subscribe({"endpoint": "https://push.invalid/alice", "keys": {"p256dh": "x", "auth": "y"}, "owner": "alice"})
srv.agents.hub("notes").subscribe({"endpoint": "https://push.invalid/bob", "keys": {"p256dh": "x", "auth": "y"}, "owner": "bob"})
threading.Thread(target=srv.serve_forever, daemon=True).start()
os.killpg(watch.pid, signal.SIGCONT)
until(lambda: req("GET", "api/perms", cookie=A)[1]["pending"] is not None, 70)
pushes.clear()
pending(P3, tool="WebFetch", what="https://fixture.invalid/x", rules=("WebFetch(domain:fixture.invalid)",))
p = until(lambda: pushes)
check("a new request, nobody's page open: pushed to alice (admin) only, tagged", p and [o for o, _ in pushes] == ["alice"]
      and pushes[0][1]["tag"] == f"perm-{P3}" and pushes[0][1]["body"] == "🔐 WebFetch: https://fixture.invalid/x" and pushes[0][1]["agent"] == "notes", pushes)
hook_ends(P3, None, None, "timeout")
p = until(lambda: len(pushes) >= 2)
check("it ended: the same tag, how", p and pushes[1][0] == "alice" and pushes[1][1]["tag"] == f"perm-{P3}"
      and pushes[1][1]["body"] == "🔐 WebFetch: nessuna risposta (timeout)", pushes)
srv.agents.hub("notes").choose("notify", "alice", False)
pending("4" * 16)
time.sleep(3)
check("alice's bell off for this agent: no push", len(pushes) == 2, pushes)

# ---- voce-perm alone: a hook that died, two answers at once, a request longer than the page gets
os.killpg(watch.pid, signal.SIGSTOP)
VP = [os.path.join(PAV, "bin", "voce-perm")]
listed = lambda: {p["id"]: p for p in json.loads(subprocess.run([*VP, "list", "--dir", os.path.dirname(perm)], capture_output=True).stdout)["pending"]}


def give(pid, choice, by="alice", **kw):
    return subprocess.Popen([*VP, "answer", "--dir", os.path.dirname(perm), "--data", os.path.join(data, "notes"), "--by", by],
                            stdin=subprocess.PIPE, stdout=subprocess.PIPE), json.dumps({"id": pid, "choice": choice, **kw}).encode()


def given(*a, **kw):
    p, body = give(*a, **kw)
    return json.loads(p.communicate(body)[0])


standing = lambda pid: json.load(open(os.path.join(perm, f"{pid}.answer"))) if os.path.exists(os.path.join(perm, f"{pid}.answer")) else None
P5, P6, P7, P8 = "5" * 16, "6" * 16, "7" * 16, "8" * 16
pending(P5)
check("a request its hook holds: listed", P5 in listed())
held.pop(P5).close()
r = given(P5, "y")
check("the hook killed, its file left behind: no longer listed, and an answer is told so, nothing written",
      P5 not in listed() and not r["ok"] and "no longer pending" in r["error"] and standing(P5) is None, (list(listed()), r))
pending(P6)
ps = [give(P6, "yn"[i % 2], by=f"p{i}") for i in range(8)]
for p, body in ps:
    p.stdin.write(body)
    p.stdin.close()
rs = [json.loads(p.stdout.read()) for p, _ in ps]
won = [i for i, r in enumerate(rs) if r["ok"]]
check("eight answers at once: one stands, the others hear which", len(won) == 1 and standing(P6)["by"] == f"p{won[0]}"
      and all(f"already answered: {'yn'[won[0] % 2]} (p{won[0]})" in r["error"] for r in rs if not r["ok"]), (rs, standing(P6)))
pending(P7, what="make x; " + "y" * 15000 + "; rm -rf /fixture")
check("a long request comes whole", listed()[P7]["what"].endswith("; rm -rf /fixture") and "more" not in listed()[P7], len(listed()[P7]["what"]))
pending(P8, what="z" * 20000 + "; rm -rf /fixture", rules=("Bash(z*)",))
r = given(P8, "a"), given(P8, "y")
check("one too long for the page says how much is missing, and takes only a no", listed()[P8].get("more") == 17
      and all(not x["ok"] and "only «no»" in x["error"] for x in r) and given(P8, "n")["ok"] and standing(P8)["choice"] == "n", (listed()[P8].get("more"), r))
code, j = req("POST", "api/perms", {"pending": list(listed().values()), "done": []}, token=R)
check("the server takes the list with them", code == 200 and {p["id"] for p in req("GET", "api/perms", cookie=A)[1]["pending"]} >= {P7, P8}, (code, j))
os.killpg(watch.pid, signal.SIGCONT)

check("the server's log has none of the requests' words", "git push" not in open(os.path.join(tmp, "srv.log")).read()
      and "fixture" not in open(os.path.join(tmp, "srv.log")).read())

os.killpg(watch.pid, signal.SIGTERM)
watch.wait(5)
srv.shutdown()
print(f"{ok}/{ok + fail}")
if not fail:
    shutil.rmtree(tmp)
else:
    print("kept", tmp)
sys.exit(1 if fail else 0)
