# What reaches the host from several people at once: each person's messages in their own order, nobody's behind another's,
# an admin's taps behind nothing; and a picture's conversion, by what the file is and never without an end.
# web/server.py in this process (plain HTTP on localhost), bin/voce-watch and bin/voce-say copied next to a stub bin/stt
# (the words are the WAV's bytes after its header; while stub/hold-<first word> is there it waits) and a stub `magick` that
# writes down its arguments (it hangs while stub/hang is there), on throwaway data. Fake people (alice admin, bob
# publisher, carol viewer), a fake claude-tgbot consumer dir with a pending permission request.
# usage: python3 test-lanes.py <pavarotti dir>   (needs jq and inotifywait, as voce-watch does)
import glob, hashlib, importlib.util, json, os, re, shutil, signal, subprocess, sys, tempfile, threading, time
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
