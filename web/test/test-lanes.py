# What reaches the host from several people at once: each person's messages in their own order, nobody's behind another's,
# an admin's taps behind nothing; and a picture's conversion, by what the file is and never without an end.
# web/server.py in this process (plain HTTP on localhost), bin/voce-watch and bin/voce-say copied next to a stub bin/stt
# (the words are the WAV's bytes after its header; while stub/hold-<first word> is there it waits) and a stub `magick` that
# writes down its arguments (it hangs while stub/hang is there), on throwaway data. Fake people (alice admin, bob
# publisher, carol viewer), a fake claude-tgbot consumer dir with a pending permission request.
# usage: python3 test-lanes.py <pavarotti dir>   (needs jq and inotifywait, as voce-watch does)
import fcntl, glob, hashlib, importlib.util, json, os, re, shutil, signal, subprocess, sys, tempfile, threading, time
import urllib.error, urllib.parse, urllib.request

PAV = os.path.abspath(sys.argv[1])
A, B, C, R = "a" * 40, "b" * 40, "c" * 40, "r" * 40
HEIC = b"\0\0\0\x18ftypheic\0\0\0\0mif1heic" + b"\0" * 64
PS = b"%!PS\n{} loop\n"
ok = fail = 0


def check(name, cond, extra=""):
    global ok, fail
    ok += bool(cond)
    fail += not cond
    print(f"{'ok  ' if cond else 'FAIL'} {name}{'' if cond else '  ' + str(extra)}", flush=True)


tmp = tempfile.mkdtemp(prefix="voce-lanes-")
data, pav, stub, consumer = (os.path.join(tmp, d) for d in ("data", "pav", "stub", "consumer"))
for d in (os.path.join(data, "notes"), os.path.join(pav, "bin"), stub, os.path.join(consumer, "perm")):
    os.makedirs(d)
users = [{"id": u, "name": u, "role": r, "token_sha256": hashlib.sha256(t.encode()).hexdigest(), "agents": ["notes"]}
         for u, r, t in (("alice", "admin", A), ("bob", "publisher", B), ("carol", "viewer", C))]
json.dump({"agents": [{"id": "notes", "title": "Notes", "perm": consumer}], "users": users}, open(os.path.join(data, "agents.json"), "w"))
for name in ("voce-watch", "voce-say", "voce-perm", "voce-settings"):
    shutil.copy(os.path.join(PAV, "bin", name), os.path.join(pav, "bin", name))
# a conversion's end, here in 3 s
watch_sh = os.path.join(pav, "bin", "voce-watch")
text = open(watch_sh).read()
open(watch_sh, "w").write(re.sub(r"^CONVERT_MAX=\d+", "CONVERT_MAX=3", text, flags=re.M))
STUBS = {
    "bin/stt": """#!/usr/bin/env bash
words=$(tail -c +45 "$1")
while [[ -e $STUB_DIR/hold-${words%% *} ]]; do sleep 0.05; done
echo "stt: local" >&2
echo "$words"
""",
    "bin/wake": "#!/bin/sh\necho off\n",
    # `magick`, as voce-watch calls it: the last argument is where the picture goes, after its format
    "../stub/magick": """#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$STUB_DIR/magick.log"
out=${!#}
printf half > "${out#jpg:}"
while [[ -e $STUB_DIR/hang ]]; do sleep 0.05; done
printf jpeg > "${out#jpg:}"
"""}
for name, text in STUBS.items():
    path = os.path.join(pav, name)
    open(path, "w").write(text)
    os.chmod(path, 0o755)
stub_file = lambda name: os.path.join(stub, name)
hold = lambda word: open(stub_file(f"hold-{word}"), "w").close()
let_go = lambda word: os.unlink(stub_file(f"hold-{word}"))

# ---- the server, in this process
sys.dont_write_bytecode = True  # no __pycache__ beside server.py
spec = importlib.util.spec_from_file_location("voce_server", os.path.join(PAV, "web", "server.py"))
srvmod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(srvmod)
srvmod.log = lambda msg: None
srv = srvmod.Server(("127.0.0.1", 0), srvmod.Handler)
srv.reply_token, srv.reply_from = R, {srvmod.ipaddress.ip_address("127.0.0.1")}
srv.agents = srvmod.Agents(data, 100)
srv.push, srv.tls = None, None
port = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
hub = srv.agents.hub("notes")
envf = os.path.join(tmp, "env")
open(envf, "w").write(f"VOCE_URL=http://127.0.0.1:{port}\nVOCE_REPLY_TOKEN={R}\n")
inbox = os.path.join(data, "notes", "inbox")


def req(path, cookie, body=None, raw=b"", ctype="application/json"):
    raw = json.dumps(body).encode() if body is not None else raw
    r = urllib.request.Request(f"http://127.0.0.1:{port}/a/notes/{path}", data=raw, method="POST",
                               headers={"Cookie": f"voce_notes={cookie}", "Content-Type": ctype})
    try:
        with urllib.request.urlopen(r, timeout=10) as x:
            return x.status, json.loads(x.read() or b"null")
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"null")


def said(text, cookie):
    """A spoken message: a WAV whose bytes after the header are its words (the stub stt)."""
    return req("api/audio?speech=2000&voiced=1500", cookie, raw=b"RIFF\0\0\0\0WAVE" + b"\0" * 32 + text.encode(), ctype="audio/wav")[1]["id"]


def typed(text, cookie):
    return req("api/say", cookie, {"text": text})[1]["id"]


def sent(name, data_, cookie, path="api/file"):
    return req(f"{path}?name={urllib.parse.quote(name)}&text=guarda", cookie, raw=data_,
               ctype="image/heic" if path == "api/image" else "application/octet-stream")[1]["entry"]


def until(cond, t=10.0):
    end = time.monotonic() + t
    while time.monotonic() < end:
        v = cond()
        if v:
            return v
        time.sleep(0.05)
    return cond()


wout = os.path.join(tmp, "watch.out")
lines = lambda: open(wout).read().splitlines()
line_of = lambda mid: next((x for x in lines() if x.split()[1:2] == [mid]), "")
env = {k: v for k, v in os.environ.items() if k not in ("WATCHD_DIR", "WATCHD_STATE", "VOCE_TRANSCRIPTS", "VOCE_BUDGET")}
env.update(VOCE_DATA_DIR=data, VOCE_ENV=envf, STUB_DIR=stub, STT_LANG="it", PATH=f"{stub}:{env['PATH']}")


def watcher():
    return subprocess.Popen(["bash", os.path.join(pav, "bin", "voce-watch"), "notes"], stdout=open(wout, "a"),
                            stderr=open(os.path.join(tmp, "watch.err"), "a"), start_new_session=True, env=env)


watch = watcher()

# ---- a file is what its bytes say, not what its name says
e = sent("boom.heic", PS, C)
check("a text named .heic: kept as .bin", e["file"].endswith(".bin"), e)
check("… and never given to ImageMagick", until(lambda: line_of(e["id"])).endswith('.bin "guarda"') and not os.path.exists(stub_file("magick.log")),
      lines())
for name, want in (("a.jpg", "bin"), ("a.pdf", "bin"), ("a.webp", "bin"), ("a.txt", "txt"), ("a", "bin")):
    check(f"bytes of no picture, named {name}: .{want}", srvmod.file_ext(name, PS) == want, srvmod.file_ext(name, PS))
check("a HEIC under any name: .heic", srvmod.file_ext("foto.mov", HEIC[:16]) == "heic", srvmod.file_ext("foto.mov", HEIC[:16]))
# one kept before the server looked at the bytes, or with a header that lies: ImageMagick is told the decoder
os.makedirs(os.path.join(data, "notes", "files"), exist_ok=True)
old = "20260101T000000000-0badf00d"
open(os.path.join(data, "notes", "files", f"{old}.heic"), "wb").write(PS)
open(os.path.join(inbox, f"{old}.json"), "w").write(json.dumps({"id": "0badf00d", "text": "", "file": f"{old}.heic", "from": "carol", "role": "viewer"}))
until(lambda: line_of("0badf00d"))
calls = open(stub_file("magick.log")).read().splitlines()
src = os.path.join(data, "notes", "files", f"{old}.heic")
check("ImageMagick is told what to read and what to write, never left to guess", len(calls) == 1
      and f" heic:{src} " in f" {calls[0]} " and calls[0].split()[-1].startswith("jpg:"), calls)
real = shutil.which("magick")
if real:
    p = subprocess.run(["timeout", "10", real, f"heic:{src}", f"jpg:{tmp}/out.jpg"], capture_output=True)
    check("the real one, told so, refuses a PostScript at once", p.returncode not in (0, 124), p)

# ---- a picture that never ends converting: its sender's own messages wait, for as long as the limit
e = sent("foto.heic", HEIC, C, "api/image")
check("a HEIC: the line names its JPEG", until(lambda: line_of(e["id"])).endswith(f"{e['image'][:-5]}.jpg \"guarda\""), lines())
open(stub_file("hang"), "w").close()
e = sent("foto.heic", HEIC, C, "api/image")
until(lambda: len(open(stub_file("magick.log")).read().splitlines()) == 3)
a = typed("intanto", A)
check("a conversion that hangs holds nobody else's message", until(lambda: line_of(a), 3), lines())
c = typed("e io?", C)
time.sleep(0.5)
check("… its sender's next one waits: one person's words stay in order", not line_of(c), lines())
check("… and it has an end", until(lambda: line_of(c)), lines())
os.unlink(stub_file("hang"))
check("… after which the line names the HEIC, and no half JPEG is left", line_of(e["id"]).endswith(f"{e['image']} \"guarda\"")
      and not glob.glob(os.path.join(data, "notes", "images", f"*{e['image'][:-5]}*.jpg")), (line_of(e["id"]), os.listdir(os.path.join(data, "notes", "images"))))

# ---- somebody's audio in transcription: it is theirs to wait for
hooks = []


def perm(pid):
    f = open(os.path.join(consumer, "perm", f"{pid}.json"), "w")
    json.dump({"tool": "Bash", "at": time.time(), "agent": "proj", "what": "make", "desc": "", "rules": [], "kind": "dialog",
               "until": int(time.time() + 300)}, f)
    f.flush()
    fcntl.flock(f, fcntl.LOCK_EX)  # its hook waits
    hooks.append(f)
    hub.set_perms({"pending": [{"id": pid, "tool": "Bash", "agent": "proj", "what": "make", "desc": "", "rules": [], "kind": "dialog",
                                "at": int(time.time()), "until": int(time.time() + 300)}], "done": []})


hold("uno")
c1 = said("uno", C)
c2 = typed("due", C)
c3 = typed("tre", C)
time.sleep(0.5)
a1 = typed("scritto da alice", A)
check("what an admin writes goes while a viewer's audio is transcribed", until(lambda: line_of(a1), 5), lines())
a2 = said("detto", A)
check("… what an admin says too", until(lambda: line_of(a2), 5), lines())
perm("1" * 16)
t0 = time.monotonic()
code, r = req("api/perm", A, {"id": "1" * 16, "choice": "y"})
answer = os.path.join(consumer, "perm", "1" * 16 + ".answer")
check("… and an admin's tap on a permission is written", code == 202 and until(lambda: os.path.exists(answer), 5), (code, r))
check("the viewer's own messages wait for it, in their order", not any(line_of(m) for m in (c1, c2, c3)), lines())
let_go("uno")
until(lambda: line_of(c3))
order = [x.split()[1] for x in lines()]
check("… and go in the order they were sent", c3 in order and [i for i in order if i in (c1, c2, c3)] == [c1, c2, c3], lines())

# ---- a clear and a change of model stay behind what their person said before them
hub.state = {"used": 1, "window": 2, "model": "claude-x-1", "busy": False, "models": ["opus"]}
sttlog = lambda: open(os.path.join(data, "notes", "stt.log")).read()
hold("quattro")
b1 = said("quattro", B)
check("a clear asked: 202", req("api/clear", B)[0] == 202)
time.sleep(1)
check("a clear waits for its person's words before it", "clear:" not in sttlog(), sttlog())
let_go("quattro")
check("… then goes", until(lambda: line_of(b1)) and until(lambda: "clear: no watchdog for notes" in sttlog()), sttlog())

# ---- several people at once: every line whole, one id in handed.ids for each, in the same order
n = len(lines())
long = "parola " * 500
threads = [threading.Thread(target=lambda c=c, w=w: [typed(f"{w} {i} {long}", c) for i in range(10)])
           for c, w in ((A, "alice"), (B, "bob"), (C, "carol"))]
for t in threads:
    t.start()
for t in threads:
    t.join()
until(lambda: len(lines()) >= n + 30, 30)
mine = [re.fullmatch(r'MSG ([0-9a-f]{8}) FROM=(\w+) ROLE=\w+ SPEAK=1 (".*")', x) for x in lines()[n:]]
check("30 long messages of three people: 30 whole lines", len(mine) == 30 and all(m and json.loads(m[3]) for m in mine),
      [x[:60] for x in lines()[n:]])
check("each person's in order", all([json.loads(m[3]).split()[1] for m in mine if m and m[2] == w] == [str(i) for i in range(10)]
                                    for w in ("alice", "bob", "carol")))
ids = open(os.path.join(data, "notes", "handed.ids")).read().split()
check("handed.ids: the ids of the lines, in the lines' order", ids == [x.split()[1] for x in lines()], (len(ids), len(lines())))

# ---- the watcher stopped: nothing of it goes on
hold("cinque")
b2 = said("cinque", B)
until(lambda: glob.glob(os.path.join(inbox, "*.wav")))
time.sleep(0.5)
n = len(lines())
watch.terminate()
try:
    code = watch.wait(5)
except subprocess.TimeoutExpired:
    code = None
check("the watcher ends at once when it is told to, a transcription running", code == 143, code)
let_go("cinque")
time.sleep(1.5)
check("… and hands nothing on after its end", len(lines()) == n and glob.glob(os.path.join(inbox, "*.wav")), lines()[n:])
os.killpg(watch.pid, signal.SIGKILL) if code is None else None
watch = watcher()
check("the next one starts from there, once", until(lambda: line_of(b2)) and len(lines()) == n + 1, lines()[n:])

os.killpg(watch.pid, signal.SIGTERM)
watch.wait(5)
check("the watcher said nothing on stderr", os.path.getsize(os.path.join(tmp, "watch.err")) == 0, open(os.path.join(tmp, "watch.err")).read())
srv.shutdown()
print(f"{ok}/{ok + fail}")
if not fail:
    shutil.rmtree(tmp)
else:
    print("kept", tmp)
sys.exit(1 if fail else 0)
