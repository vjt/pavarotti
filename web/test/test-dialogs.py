# A session stopped with Esc, and the dialogs of its terminal: the server's and the host's side, end to end on throwaway
# data. web/server.py in this process (plain HTTP on localhost, its Web Push replaced by a recorder), bin/voce-watch for one
# agent, bin/voce-say. claude-watchd is played by this script (the state file it hands its watches, WATCHD_STATE, as its
# snapshot.ts writes it: problems.submit, held), claude-watchdog by a stub on PATH that answers its `request` as its
# contract says (one JSON line; exit 0, 2 or 1) and keeps what it was asked. Fake people (alice admin, bob publisher,
# carol viewer). usage: python3 test-dialogs.py <pavarotti dir>   (needs jq and inotifywait, as voce-watch does)
import hashlib, http.client, importlib.util, json, os, shutil, signal, subprocess, sys, tempfile, threading, time
import urllib.error, urllib.request
from datetime import datetime, timedelta, timezone

PAV = os.path.abspath(sys.argv[1])
A, B, C, R = "a" * 40, "b" * 40, "c" * 40, "r" * 40
ok = fail = 0


def check(name, cond, extra=""):
    global ok, fail
    ok += bool(cond)
    fail += not cond
    print(f"{'ok  ' if cond else 'FAIL'} {name}{'' if cond else '  ' + str(extra)}", flush=True)


def sha(b):
    return hashlib.sha256(b).hexdigest()


tmp = tempfile.mkdtemp(prefix="voce-dialogs-")
data, proj, trans, stub = (os.path.join(tmp, d) for d in ("data", "proj", "transcripts", "stub"))
for d in (data, os.path.join(proj, ".claude"), trans, stub, os.path.join(data, "notes"), os.path.join(data, "other")):
    os.makedirs(d)
users = [{"id": u, "name": u, "role": r, "token_sha256": sha(t.encode()), "agents": ["notes", "other"]}
         for u, r, t in (("alice", "admin", A), ("bob", "publisher", B), ("carol", "viewer", C))]
json.dump({"agents": [{"id": "notes", "title": "Notes", "watchdog": "notes-wd"}, {"id": "other", "title": "Other"}],
           "users": users}, open(os.path.join(data, "agents.json"), "w"))
open(os.path.join(proj, ".claude", "settings.local.json"), "w").write("{}\n")
# a transcript with one reply: the watcher posts its state from it (context, model)
open(os.path.join(trans, "s1.jsonl"), "w").write(json.dumps({
    "type": "assistant", "timestamp": "2026-01-01T00:00:00Z",
    "message": {"model": "claude-opus-5-5", "usage": {"input_tokens": 1000}, "stop_reason": "end_turn", "content": []}}) + "\n")
# claude-watchdog's request: what it was asked to stub/calls, one JSON array of its arguments a line; its answer from
# stub/reply, its exit status from stub/rc
open(os.path.join(stub, "claude-watchdog"), "w").write("""#!/usr/bin/env bash
python3 -c 'import json, sys; print(json.dumps(sys.argv[1:]))' "$@" >> "$STUB_DIR/calls"
cat "$STUB_DIR/reply"
exit "$(cat "$STUB_DIR/rc")"
""")
os.chmod(os.path.join(stub, "claude-watchdog"), 0o755)


def answer(reply, rc):
    open(os.path.join(stub, "reply"), "w").write(reply)
    open(os.path.join(stub, "rc"), "w").write(str(rc))


def calls():
    try:
        return [json.loads(x) for x in open(os.path.join(stub, "calls"))]
    except FileNotFoundError:
        return []


answer('{"ok": true, "why": ""}\n', 0)

# ---- the server, in this process, with a recording push
sys.dont_write_bytecode = True  # no __pycache__ beside server.py
spec = importlib.util.spec_from_file_location("voce_server", os.path.join(PAV, "web", "server.py"))
srvmod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(srvmod)
srvlog = open(os.path.join(tmp, "srv.log"), "w")
srvmod.log = lambda msg: print(msg, file=srvlog, flush=True)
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
for endpoint, owner in (("https://push.invalid/alice", "alice"), ("https://push.invalid/bob", "bob")):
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


def until(cond, t=10.0):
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


def say(*args, stdin=""):
    return subprocess.run([os.path.join(PAV, "bin", "voce-say"), "--env", envf, "--agent", "notes", *args], input=stdin,
                          capture_output=True, text=True, timeout=60)


def state():
    return req("GET", "api/history", cookie=A)[1]["state"]


wstate = os.path.join(tmp, "watchd-state.json")
REFUSED = "refused: the session was stopped and nobody has sent input since"


def watchd(held=None, refused=True):
    """claude-watchd's state file as snapshot.ts writes it: the watches, the problems, the lines held by watch."""
    put(wstate, {"dir": proj, "tz": "UTC", "watches": [{"name": "voce", "state": "up", "since": 0, "restarts": 0, "lines": 0}],
                 "tasks": [], **({"problems": {"submit": REFUSED}} if refused else {}), **({"held": held} if held else {})})


watchd(refused=False)
wenv = dict(os.environ, VOCE_DATA_DIR=data, VOCE_ENV=envf, WATCHD_DIR=proj, VOCE_TRANSCRIPTS=trans, WATCHD="voce",
            WATCHD_STATE=wstate, STUB_DIR=stub, PATH=f"{stub}:{os.environ['PATH']}")
wout_path = os.path.join(tmp, "watch.out")
wout = open(wout_path, "w")
watch = subprocess.Popen(["bash", os.path.join(PAV, "bin", "voce-watch"), "notes"], env=wenv, stdout=wout,
                         stderr=subprocess.STDOUT, start_new_session=True)
check("the watcher posts the state, not stopped", until(lambda: state()) and "stopped" not in state(), state())
check("unstop while not stopped: 409", req("POST", "api/unstop", {}, cookie=A)[0] == 409)

# ---- two messages handed on, then claude-watchd refuses them: stopped
m1 = req("POST", "api/say", {"text": "uno"}, cookie=A)[1]["id"]
until(lambda: len(open(wout_path).read().splitlines()) == 1)  # each person's go in a lane of their own
m2 = req("POST", "api/say", {"text": "due"}, cookie=B)[1]["id"]
until(lambda: len(open(wout_path).read().splitlines()) == 2)
check("handed.ids: the two messages' ids, in order", open(os.path.join(data, "notes", "handed.ids")).read().split() == [m1, m2])
watchd({"voce": 2, "tg": 1})
st = until(lambda: state().get("stopped"))
check("stopped: the lines held by watch, since when, this page's two messages", st and st["held"] == {"voce": 2, "tg": 1}
      and st["ids"] == [m1, m2] and abs(st["since"] - time.time()) < 30, st)
since = st and st["since"]
p = until(lambda: len(pushes) >= 2)
check("pushed to its people (no page open), tagged stop-<agent>, counted", p and sorted(o for o, _ in pushes) == ["alice", "bob"]
      and all(x["tag"] == "stop-notes" and x["body"] == "⏸ sessione fermata con Esc: 3 messaggi in attesa" and x["agent"] == "notes"
              for _, x in pushes), pushes)
m3 = req("POST", "api/say", {"text": "tre"}, cookie=A)[1]["id"]
until(lambda: len(open(wout_path).read().splitlines()) == 3)
watchd({"voce": 3, "tg": 1})
st = until(lambda: (state().get("stopped") or {}).get("ids") == [m1, m2, m3] and state()["stopped"])
check("a third one waits too: its id; the same since", st and st["held"] == {"voce": 3, "tg": 1} and st["since"] == since, st)
time.sleep(1)
check("no second push for the same stop", len(pushes) == 2, pushes)
watchd({"voce": 1})  # the lines held are this watcher's last: only m3
check("held 1 of voce: only the last one handed on", until(lambda: (state().get("stopped") or {}).get("ids") == [m3]), state().get("stopped"))
watchd({"voce": 3, "tg": 1})
until(lambda: (state().get("stopped") or {}).get("ids") == [m1, m2, m3])
other = srv.agents.hub("other")
check("another agent's page: peer says stopped", srv.agents.hub("notes").peer()["stopped"] is True and other.peer()["stopped"] is False)

# ---- dialogs, no page open: pushed to the admins; not while a permission request is pending
D1 = {"id": "d1" * 8, "title": "Do you trust the files in this folder?", "lines": ["Do you trust the files in this folder?",
      "/srv/x", "❯ 1. Yes, proceed", "  2. No, exit"], "options": [{"n": 1, "label": "Yes, proceed"}, {"n": 2, "label": "No, exit"}]}
pushes.clear()
r = say("--dialog", stdin=json.dumps(D1))
check("voce-say --dialog: posted", r.returncode == 0 and r.stdout.strip() == "dialog pages=0", (r.stdout, r.stderr))
p = until(lambda: pushes)
check("a new dialog: pushed to alice (admin) only, tagged dialog-<id>, its title", p and [o for o, _ in pushes] == ["alice"]
      and pushes[0][1]["tag"] == f"dialog-{D1['id']}" and pushes[0][1]["body"] == f"❓ {D1['title']}", pushes)
say("--dialog", stdin=json.dumps(D1))
time.sleep(0.5)
check("the same dialog again: kept, no second push", len(pushes) == 1, pushes)
r = say("--dialog-gone", D1["id"])
p = until(lambda: len(pushes) >= 2)
check("gone: its notification replaced, the same tag", r.returncode == 0 and p and pushes[1][0] == "alice"
      and pushes[1][1]["tag"] == f"dialog-{D1['id']}" and pushes[1][1]["body"] == f"❓ {D1['title']}: chiusa", pushes)
pend = [{"id": "1" * 16, "tool": "Bash", "agent": "proj", "what": "x", "desc": "", "rules": [], "kind": "dialog", "at": 1, "until": 2}]
req("POST", "api/perms", {"pending": pend, "done": []}, token=R)
D2 = {"id": "d2" * 8, "title": "", "lines": ["Do you want to proceed?", "❯ 1. Yes", "  2. No"],
      "options": [{"n": 1, "label": "Yes"}, {"n": 2, "label": "No"}]}
say("--dialog", stdin=json.dumps(D2))
time.sleep(0.5)
dpush = lambda: [x for _, x in pushes if x["tag"].startswith("dialog-")]  # noqa: E731
check("a permission request pending: the dialog kept, not pushed (its card shows it)", len(dpush()) == 2
      and D2["id"] in srv.agents.hub("notes").dialogs, pushes)
say("--dialog-gone", D2["id"])
req("POST", "api/perms", {"pending": [], "done": []}, token=R)
time.sleep(0.3)
check("gone, never pushed: no notification", len(dpush()) == 2, pushes)
for name, bad in (("no options", {**D2, "options": []}), ("an option twice", {**D2, "options": [{"n": 1, "label": "a"}] * 2}),
                  ("an id that is a path", {**D2, "id": "../x"}), ("lines not a list", {**D2, "lines": "x"})):
    r = say("--dialog", stdin=json.dumps(bad))
    check(f"a bad dialog ({name}): refused, voce-say says so", r.returncode != 0 and "HTTP 400" in r.stderr, (r.returncode, r.stderr))

# ---- pages open
# bob's page stays closed: the stop's end is pushed to him
ev_admin, ev_viewer, ev_pub = [], [], []
threading.Thread(target=stream, args=(A, ev_admin), daemon=True).start()
threading.Thread(target=stream, args=(C, ev_viewer), daemon=True).start()
time.sleep(0.8)
check("on connect: the state has stopped, for every page", all(any(e == "agent" and d.get("stopped") for e, d in ev)
                                                                for ev in (ev_admin, ev_viewer)))
check("on connect: an admin's page gets the dialogs (none now), the others nothing of them",
      [d for e, d in ev_admin if e == "dialogs"] == [{"dialogs": []}] and not [e for e, _ in ev_viewer + ev_pub if e == "dialogs"])

# ---- «Ripristina»: an admin's, through the watcher, to claude-watchdog's request
inbox = os.path.join(data, "notes", "inbox")
for who, ck, code in (("no cookie", None, 401), ("a viewer", C, 403), ("a publisher", B, 403)):
    check(f"unstop, {who}: {code}", req("POST", "api/unstop", {}, cookie=ck)[0] == code)
time.sleep(0.3)
check("none of them reached the watchdog", calls() == [])


def done_of(rq, evs=ev_admin):
    return until(lambda: next((d for e, d in evs if e == "request-done" and d["req"] == rq), None))


code, j = req("POST", "api/unstop", {}, cookie=A)
d = done_of(j.get("req"))
check("unstop: 202, the watchdog asked as its contract says, the page told it went", code == 202 and d and d["ok"] is True
      and d["kind"] == "unstop" and calls() == [["request", "--instance", "notes-wd", json.dumps({"kind": "unstop", "by": "alice"},
                                                                                            separators=(",", ":"))]], (d, calls()))
answer('{"ok": false, "why": "a draft in the input box"}\n', 2)
d = done_of(req("POST", "api/unstop", {}, cookie=A)[1]["req"])
check("busy: not ok, why, as the watchdog said", d and d["ok"] is False and d["why"] == "a draft in the input box", d)
answer("", 1)
d = done_of(req("POST", "api/unstop", {}, cookie=A)[1]["req"])
check("no answer: not ok, the exit status", d and d["ok"] is False and d["why"] == "claude-watchdog request: no answer (exit 1)", d)
n = len(calls())
old = (datetime.now(timezone.utc) - timedelta(minutes=3)).isoformat(timespec="seconds").replace("+00:00", "Z")
put(os.path.join(inbox, "20260101T000000000-0000000a-unstop.request"),
    {"unstop": True, "req": "0000000a", "from": "alice", "role": "admin", "time": old})
d = done_of("0000000a")
check("a request older than 2 minutes: refused, the watchdog never asked", d and not d["ok"] and "older than 2 minutes" in d["why"]
      and len(calls()) == n, d)
put(os.path.join(inbox, "20260101T000000000-0000000b-unstop.request"),
    {"unstop": True, "req": "0000000b", "from": "bob", "role": "publisher", "time": srvmod.now()})
d = done_of("0000000b")
check("a request not from an admin: refused, the watchdog never asked", d and d["why"] == "admins only" and len(calls()) == n, d)
check("a viewer's page gets no outcome", not [e for e, _ in ev_viewer + ev_pub if e == "request-done"])
check("the requests are gone from the inbox", not [x for x in os.listdir(inbox) if x.endswith(".request")], os.listdir(inbox))

# ---- the stop clears (a person's input, then the lines went in): gone from the state, its notification replaced
pushes.clear()
watchd(refused=False)
check("restored: no stopped in the state", until(lambda: "stopped" not in state()), state())
check("pushed where pushed before (bob: no page open), the same tag", until(lambda: pushes) and [o for o, _ in pushes] == ["bob"]
      and pushes[0][1]["tag"] == "stop-notes" and pushes[0][1]["body"] == "▶ sessione ripristinata", pushes)
check("unstop now: 409", req("POST", "api/unstop", {}, cookie=A)[0] == 409)

# ---- a dialog on screen: an admin's card, answered through the watcher
answer('{"ok": true, "why": ""}\n', 0)
D3 = {"id": "d3" * 8, "title": "Allow this MCP server?", "lines": ["Allow this MCP server?", "❯ 1. Yes", "  2. Yes, always",
      "  3. No"], "options": [{"n": 1, "label": "Yes"}, {"n": 2, "label": "Yes, always"}, {"n": 3, "label": "No"}]}
say("--dialog", stdin=json.dumps({**D3, "extra": "dropped"}))
got = until(lambda: next((d for e, d in ev_admin if e == "dialogs" and d["dialogs"]), None))
check("the admin's page gets it: id, title, lines, options, nothing else", got and got["dialogs"] == [D3], got)
check("the others' pages get nothing of it", not [e for e, _ in ev_viewer + ev_pub if e == "dialogs"])
h, hv = req("GET", "api/history", cookie=A, agent="other")[1], req("GET", "api/history", cookie=C, agent="other")[1]
check("api/history: the count for an admin, none for a viewer", next(a for a in h["agents"] if a["id"] == "notes").get("dialogs") == 1
      and all("dialogs" not in a for a in hv["agents"]), (h["agents"], hv["agents"]))
check("kept in dialogs.json", json.load(open(os.path.join(data, "notes", "dialogs.json"))) == [D3])
n = len(calls())
for who, ck, body, code in (("a viewer", C, {"id": D3["id"], "choice": 1}, 403), ("a publisher", B, {"id": D3["id"], "choice": 1}, 403),
                            ("not on screen", A, {"id": "zz", "choice": 1}, 409), ("no such option", A, {"id": D3["id"], "choice": 5}, 400),
                            ("a choice as text", A, {"id": D3["id"], "choice": "1"}, 400)):
    check(f"answer, {who}: {code}", req("POST", "api/dialog-answer", body, cookie=ck)[0] == code)
time.sleep(0.3)
check("none of them reached the watchdog", len(calls()) == n)
code, j = req("POST", "api/dialog-answer", {"id": D3["id"], "choice": 2}, cookie=A)
d = done_of(j.get("req"))
check("answered: the watchdog asked for that dialog and option, by whom", code == 202 and d and d["ok"] and d["kind"] == "dialog"
      and d["id"] == D3["id"] and calls()[-1] == ["request", "--instance", "notes-wd", json.dumps(
          {"kind": "answer", "dialog": D3["id"], "choice": 2, "by": "alice"}, separators=(",", ":"))], (d, calls()[-1:]))
check("then it is dropped: the pages told", until(lambda: [d for e, d in ev_admin if e == "dialogs"][-1] == {"dialogs": []}))
D4 = {**D3, "id": "d4" * 8}
say("--dialog", stdin=json.dumps(D4))
until(lambda: D4["id"] in srv.agents.hub("notes").dialogs)
answer('{"ok": false, "why": "stale"}\n', 2)
d = done_of(req("POST", "api/dialog-answer", {"id": D4["id"], "choice": 1}, cookie=A)[1]["req"])
check("stale (another dialog on screen, or none): not ok, and dropped", d and not d["ok"] and d["why"] == "stale"
      and until(lambda: D4["id"] not in srv.agents.hub("notes").dialogs), d)
D5 = {**D3, "id": "d5" * 8}
say("--dialog", stdin=json.dumps(D5))
until(lambda: D5["id"] in srv.agents.hub("notes").dialogs)
answer('{"ok": false, "why": "a turn is running"}\n', 2)
d = done_of(req("POST", "api/dialog-answer", {"id": D5["id"], "choice": 3}, cookie=A)[1]["req"])
check("refused otherwise: not ok, why, still shown", d and not d["ok"] and d["why"] == "a turn is running"
      and D5["id"] in srv.agents.hub("notes").dialogs, d)
say("--dialog-gone", D5["id"])
check("dialog-gone: dropped, the pages told", until(lambda: [d for e, d in ev_admin if e == "dialogs"][-1] == {"dialogs": []}))
r = say("--dialog-gone", "never-shown")
check("dialog-gone of one never shown: fine", r.returncode == 0, r.stderr)

# ---- what the session saw, and the log
check("the session got the three messages and nothing else", [x.split()[:2] for x in open(wout_path).read().splitlines()]
      == [["MSG", m1], ["MSG", m2], ["MSG", m3]], open(wout_path).read())
slog = open(os.path.join(tmp, "srv.log")).read()
check("the server's log has none of the dialogs' words", "trust" not in slog and "MCP" not in slog and "proceed" not in slog)

os.killpg(watch.pid, signal.SIGTERM)
watch.wait(5)
srv.shutdown()
print(f"{ok}/{ok + fail}")
if not fail:
    shutil.rmtree(tmp)
else:
    print("kept", tmp)
sys.exit(1 if fail else 0)
