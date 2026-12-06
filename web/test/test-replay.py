# «ascolta», the server and host side, end to end on throwaway data: web/server.py in this process (plain HTTP on
# localhost, its Web Push a recorder), and copies of bin/voce-watch and bin/voce-say in a scratch pavarotti whose bin/tts
# is a stand-in: a WAV of a tone after a delay (5 s for SLOW, exit 3 for FAILME), each call's voices and words noted.
# Measured: a reply spoken live is reused (cached); one never spoken (speech off) is made once, however many ask, with
# the voices it was sent with, kept, and given only to who asked (no event, no `voice` in the entry, no push, the
# speaker's choice untouched); two replies made one at a time; 202 while it is made; a failure said at once; no watcher
# (or one from before «ascolta», 7950270's voce-watch, which must skip the request and print nothing) → 503 after
# REPLAY_TAKE; the voice goes with its reply. Fake people (alice admin, bob viewer).
# usage: python3 test-replay.py <pavarotti dir>   (needs jq, inotifywait and ffmpeg, as voce-watch and voce-say do)
import hashlib, http.client, importlib.util, json, os, shutil, signal, subprocess, sys, tempfile, threading, time
import urllib.error, urllib.request

PAV = os.path.abspath(sys.argv[1])
A, B, R = "a" * 40, "b" * 40, "r" * 40
ok = fail = 0


def check(name, cond, extra=""):
    global ok, fail
    ok += bool(cond)
    fail += not cond
    print(f"{'ok  ' if cond else 'FAIL'} {name}{'' if cond else '  ' + str(extra)}", flush=True)


def sha(b):
    return hashlib.sha256(b).hexdigest()


tmp = tempfile.mkdtemp(prefix="voce-replay-")
data, pav = os.path.join(tmp, "data"), os.path.join(tmp, "pav")
os.makedirs(os.path.join(data, "notes"))
os.makedirs(os.path.join(pav, "bin"))
for f in ("voce-watch", "voce-say"):  # copies: both find bin/tts (the stand-in) next to themselves, by their real path
    shutil.copy2(os.path.join(PAV, "bin", f), os.path.join(pav, "bin", f))
CALLS = os.path.join(pav, "calls.jsonl")
open(os.path.join(pav, "bin", "tts"), "w").write(f"""#!/usr/bin/env python3
import json, math, os, struct, sys, time, wave
text = sys.stdin.read()
open({CALLS!r}, "a").write(json.dumps({{"voice": os.environ.get("TTS_VOICE"), "remote": os.environ.get("TTS_VOICE_REMOTE"), "text": text}}) + "\\n")
time.sleep(5 if "SLOW" in text else 1)
open({CALLS!r}, "a").write(json.dumps({{"end": text}}) + "\\n")
if "FAILME" in text:
    sys.exit(3)
with wave.open(sys.argv[1], "wb") as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(22050)
    w.writeframes(b"".join(struct.pack("<h", int(8000 * math.sin(i * 0.1254))) for i in range(11025)))
print("tts: local", file=sys.stderr)
""")
os.chmod(os.path.join(pav, "bin", "tts"), 0o755)
users = [{"id": u, "name": u, "role": r, "token_sha256": sha(t.encode()), "agents": ["notes"]} for u, r, t in (("alice", "admin", A), ("bob", "viewer", B))]
json.dump({"agents": [{"id": "notes", "title": "Notes"}], "users": users}, open(os.path.join(data, "agents.json"), "w"))

# ---- the server, in this process: a short wait per request and a short REPLAY_TAKE, so the test takes seconds
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location("voce_server", os.path.join(PAV, "web", "server.py"))
srvmod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(srvmod)
srvmod.REPLAY_POLL, srvmod.REPLAY_TAKE = 3, 4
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
srv.agents = srvmod.Agents(data, 16)
srv.push, srv.tls = FakePush(), None
port = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
hub = srv.agents.hub("notes")
for u in ("alice", "bob"):
    hub.subscribe({"endpoint": f"https://push.invalid/{u}", "keys": {"p256dh": "x", "auth": "y"}, "owner": u})
envf = os.path.join(tmp, "env")
open(envf, "w").write(f"VOCE_URL=http://127.0.0.1:{port}\nVOCE_REPLY_TOKEN={R}\n")
SAY = [os.path.join(pav, "bin", "voce-say"), "--env", envf, "--agent", "notes"]


def req(method, path, body=None, cookie=None, token=None, raw=False):
    h = {}
    if cookie:
        h["Cookie"] = f"voce_notes={cookie}"
    if token:
        h["Authorization"] = f"Bearer {token}"
    if body is not None:
        h["Content-Type"] = "application/json"
        body = json.dumps(body).encode()
    r = urllib.request.Request(f"http://127.0.0.1:{port}/a/notes/{path}", data=body, method=method, headers=h)
    try:
        with urllib.request.urlopen(r, timeout=30) as x:
            b = x.read()
            return x.status, b if raw else json.loads(b or b"null")
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"null")


def say(text, env=None, *args):
    r = subprocess.run(SAY + list(args), input=text, capture_output=True, text=True, env=dict(os.environ, **(env or {})), timeout=60)
    sent = next((l for l in r.stdout.splitlines() if l.startswith("sent id=")), "")
    return sent.split()[1][3:] if sent else None, r.stdout


def stream(cookie, out):
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=300)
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


def until(cond, t=10.0):
    end = time.monotonic() + t
    while time.monotonic() < end:
        v = cond()
        if v:
            return v
        time.sleep(0.1)
    return cond()


def calls():
    try:
        return [c for c in map(json.loads, open(CALLS)) if "text" in c]
    except FileNotFoundError:
        return []


def entry(mid):
    return next((e for e in req("GET", "api/history", token=R)[1]["entries"] if e["id"] == mid), None)


def inbox():
    return sorted(n for n in os.listdir(os.path.join(data, "notes", "inbox")) if not n.startswith("."))


wav = lambda mid: os.path.join(data, "notes", "voice", mid + ".wav")
wenv = dict(os.environ, VOCE_DATA_DIR=data, VOCE_ENV=envf)
for k in ("WATCHD_DIR", "VOCE_TRANSCRIPTS", "TTS_VOICE", "TTS_VOICE_REMOTE"):
    wenv.pop(k, None)


def watcher(path, out):
    p = subprocess.Popen(["bash", path, "notes"], env=wenv, stdout=open(out, "w"), stderr=subprocess.STDOUT, start_new_session=True)
    until(lambda: False, 1.5)  # its inotify watch up
    return p


def stop(p):
    os.killpg(p.pid, signal.SIGTERM)
    p.wait(5)


watch = watcher(os.path.join(pav, "bin", "voce-watch"), os.path.join(tmp, "watch.out"))

# ---- a reply spoken live (the speaker on): its kept voice is reused
live, out = say("detta dal vivo")
check("a live reply: voiced as before (voce-say, the stand-in tts)", live and f"voiced id={live} where=local" in out and os.path.exists(wav(live)), out)
n = len(calls())
st, j = req("POST", f"api/replay/{live}", cookie=A)
check("«ascolta» on it: 200, cached, its URL, its bytes, nothing synthesized", st == 200 and j["cached"] is True and j["url"] == f"api/voice/{live}"
      and j["bytes"] == os.path.getsize(wav(live)) and len(calls()) == n, (st, j))

# ---- the speaker off for both: replies only written, with the voices they were sent with
for c in (A, B):
    req("POST", "api/speak", {"on": False}, cookie=c)
en, out = say("hello https://example.invalid/x world", {"TTS_VOICE": "en_US-test-low", "TTS_VOICE_REMOTE": "en_US-test-high"})
check("speech off: voice: skipped, nothing synthesized", "voice: skipped (speech off)" in out and len(calls()) == n, out)
check("… the entry keeps its voices, no voice", entry(en).get("tts") == {"voice": "en_US-test-low", "remote": "en_US-test-high"}
      and "voice" not in entry(en) and not os.path.exists(wav(en)), entry(en))
dflt, _ = say("risposta con la voce di sempre")
check("no TTS_VOICE: no tts in the entry", "tts" not in entry(dflt))
odd, _ = say("voce strana", {"TTS_VOICE": "../x; rm -rf /"})
check("a TTS_VOICE that is no voice's name: left out", "tts" not in entry(odd))
open(os.path.join(tmp, "doc.txt"), "w").write("un documento\n")
f1, out = say("", None, "--file", os.path.join(tmp, "doc.txt"))
check("(a file as a reply, no caption)", f1 is not None, out)
st, j = req("POST", "api/say", {"text": "una mia"}, cookie=A)
mine = j["id"]
until(lambda: not any(n.endswith(".json") for n in inbox()))  # the watcher took it (a MSG line)
time.sleep(0.5)  # the replies' pushes go in threads of their own
pushed = len(pushes)

# ---- «ascolta» on a reply never spoken: made once, with its voices, for who asked only
ev = []
threading.Thread(target=stream, args=(A, ev), daemon=True).start()
until(lambda: hub.names() == {"alice"})
speak_before = open(os.path.join(data, "notes", "speak.json")).read()
t0 = time.monotonic()
st, j = req("POST", f"api/replay/{en}", cookie=A)
took = time.monotonic() - t0
c = calls()[n:]
check("made: 200, cached false, its URL and bytes", st == 200 and j["cached"] is False and j["url"] == f"api/voice/{en}" and os.path.exists(wav(en))
      and j["bytes"] == os.path.getsize(wav(en)) and j["ms"] >= 900, (st, j))
check("… by bin/tts once, with the reply's voices, the address said as «link»", len(c) == 1 and c[0] == {"voice": "en_US-test-low",
      "remote": "en_US-test-high", "text": "hello link world"}, c)
st2, body = req("GET", f"api/voice/{en}", cookie=A, raw=True)
check("GET api/voice/<id>: the WAV kept", st2 == 200 and body[:4] == b"RIFF" and body == open(wav(en), "rb").read())
time.sleep(0.5)
check("no `voice` event, no `voice` in the entry: no page plays it as a live reply", not [e for e in ev if e[0] == "voice"]
      and "voice" not in entry(en), [e[0] for e in ev])
check("no push", len(pushes) == pushed, pushes[pushed:])
check("the speaker's choices untouched", open(os.path.join(data, "notes", "speak.json")).read() == speak_before)
check("the request left the inbox", not any(n.endswith(".replay") for n in inbox()), inbox())
check("stt.log: the watcher's outcome, numbers only", until(lambda: f"replay: id={en} voiced id={en} where=local ms=" in open(os.path.join(data, "notes", "stt.log")).read()))
n = len(calls())
t0 = time.monotonic()
st, j = req("POST", f"api/replay/{en}", cookie=B)
check("the second tap (bob, a viewer): cached, instant, nothing synthesized", st == 200 and j["cached"] is True and j["ms"] == 0 and len(calls()) == n
      and time.monotonic() - t0 < 0.5, (st, j))

# two pages at once on one never made: one synthesis
res = []
ths = [threading.Thread(target=lambda c=c: res.append(req("POST", f"api/replay/{dflt}", cookie=c))) for c in (A, B)]
for t in ths:
    t.start()
    time.sleep(0.2)
for t in ths:
    t.join()
c = calls()[n:]
check("two pages at once: both 200, one synthesis, bin/tts's own voices (none set)", [s for s, _ in res] == [200, 200] and len(c) == 1
      and c[0]["voice"] is None and c[0]["remote"] is None and c[0]["text"] == "risposta con la voce di sempre", (res, c))
check("… one request file, none left", not any(n.endswith(".replay") for n in inbox()))
# two replies at once: made one at a time (each bin/tts may be a local piper)
one, _ = say("la prima di due")
two, _ = say("la seconda di due")
res = []
ths = [threading.Thread(target=lambda m=m: res.append(req("POST", f"api/replay/{m}", cookie=A)[0])) for m in (one, two)]
for t in ths:
    t.start()
for t in ths:
    t.join()
seq = [("start", c["text"]) if "text" in c else ("end", c["end"]) for c in map(json.loads, open(CALLS))][-4:]
check("two replies at once: both made, one after the other", res == [200, 200] and [k for k, _ in seq] == ["start", "end", "start", "end"]
      and seq[0][1] == seq[1][1], (res, seq))
n = len(calls())

# made slower than one request waits: 202, asked again
slow, _ = say("una SLOW da fare")
st, j = req("POST", f"api/replay/{slow}", cookie=A)
check("slower than REPLAY_POLL: 202, taken by the watcher", st == 202 and j == {"id": slow, "taken": True}, (st, j))
st, j = req("POST", f"api/replay/{slow}", cookie=A)
check("… asked again: 200, made for it (cached false), one synthesis", st == 200 and j["cached"] is False and len(calls()) == n + 1, (st, j))
n = len(calls())

# cannot be made: said at once
bad, _ = say("questa FAILME")
t0 = time.monotonic()
st, j = req("POST", f"api/replay/{bad}", cookie=A)
check("bin/tts fails: 503 with why, as soon as the watcher says so", st == 503 and "tts failed, exit 3" in j["error"] and time.monotonic() - t0 < 2.9, (st, j))
check("… and nothing kept", not os.path.exists(wav(bad)))

# nothing to say, or no such reply
check("a reply's file without words: 404", req("POST", f"api/replay/{f1}", cookie=A)[0] == 404)
check("one's own message: 404", req("POST", f"api/replay/{mine}", cookie=A)[0] == 404)
check("an id not in the history: 404", req("POST", "api/replay/0badc0de", cookie=A)[0] == 404)
check("no cookie: 401", req("POST", f"api/replay/{en}")[0] == 401)
check("replay-failed from a page: refused", req("POST", "api/replay-failed", {"id": en, "error": "x"}, cookie=A)[0] in (401, 403))
check("replay-failed with no id: 400", req("POST", "api/replay-failed", {"error": "x"}, token=R)[0] == 400)
check("replay-failed for nothing pending: 200, nobody waits", req("POST", "api/replay-failed", {"id": en, "error": "x"}, token=R) == (200, {"id": en, "waited": False}))

# ---- no watcher, then one from before «ascolta» (7950270's): nobody takes it, 503, the request removed; the session told nothing
stop(watch)
nobody, _ = say("risposta per nessuno")
st, j = req("POST", f"api/replay/{nobody}", cookie=A)
check("no watcher: 202, not taken", st == 202 and j == {"id": nobody, "taken": False}, (st, j))
check("… its request waits in the inbox, a .replay", [n for n in inbox() if n.endswith(".replay")] and all(n.endswith(f"-{nobody}.replay") for n in inbox()), inbox())
st, j = req("POST", f"api/replay/{nobody}", cookie=A)
check("after REPLAY_TAKE: 503, no watcher took it, the request removed", st == 503 and j["error"] == "no watcher took it" and not inbox(), (st, j, inbox()))
old = os.path.join(pav, "bin", "voce-watch.head")
r = subprocess.run(["git", "-C", PAV, "show", "7950270:bin/voce-watch"], capture_output=True)  # the last before «ascolta»
if r.returncode == 0 and b".replay" not in r.stdout:
    open(old, "wb").write(r.stdout)
    w2 = watcher(old, os.path.join(tmp, "old.out"))
    st, j = req("POST", f"api/replay/{nobody}", cookie=A)
    check("a watcher from before: 202, not taken", st == 202 and j["taken"] is False, (st, j))
    st, j = req("POST", f"api/replay/{nobody}", cookie=A)
    stop(w2)
    check("… it skips the request, prints nothing to its session; 503 after REPLAY_TAKE", st == 503 and open(os.path.join(tmp, "old.out")).read() == ""
          and not inbox(), (st, open(os.path.join(tmp, "old.out")).read(), inbox()))
else:
    print(f"skip: no 7950270 voce-watch to run (not a git checkout?): {r.returncode}")
# a request left by a watcher that was down: the next one takes it at its start, and the voice is kept
hub.replay(nobody, 0)
check("(a request left in the inbox)", any(n.endswith(f"-{nobody}.replay") for n in inbox()))
watch = watcher(os.path.join(pav, "bin", "voce-watch"), os.path.join(tmp, "watch2.out"))
check("a watcher started later takes it and makes it: kept for the next tap", until(lambda: os.path.exists(wav(nobody))) and not inbox())
st, j = req("POST", f"api/replay/{nobody}", cookie=A)
check("… which is instant", st == 200 and j["cached"] is True, (st, j))

# ---- the voice goes with its reply
for i in range(16):
    say(f"riempitivo {i}", None, "--no-voice")
check("the replies out of the history (16 kept): their voices removed, live and made alike",
      not any(os.path.exists(wav(m)) for m in (live, en, dflt, one, two, slow, nobody)), os.listdir(os.path.join(data, "notes", "voice")))
check("… the watcher's stdout: only the MSG of the page's own message", [l.split()[0] for l in open(os.path.join(tmp, "watch.out")).read().splitlines()] == ["MSG"]
      and open(os.path.join(tmp, "watch2.out")).read() == "", open(os.path.join(tmp, "watch.out")).read())
log = open(os.path.join(tmp, "srv.log")).read()
check("the server's log: replay lines with numbers, none of the words", f"replay id={en} cached=0 ms=" in log and f"replay id={en} cached=1 ms=0 bytes=" in log
      and "hello" not in log and "riempitivo" not in log and "SLOW" not in log)

stop(watch)
srv.shutdown()
print(f"{ok}/{ok + fail}")
if not fail:
    shutil.rmtree(tmp)
else:
    print("kept", tmp)
sys.exit(1 if fail else 0)
