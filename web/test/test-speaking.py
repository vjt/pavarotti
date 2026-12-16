# What a person says, cut by the page at every pause and at its cap, handed to the session whole; and what the session read.
# web/server.py in this process (plain HTTP on localhost), bin/voce-watch and bin/voce-say copied next to a stub bin/stt
# (the words are the WAV's bytes after its header; it waits while stub/hold is there), on throwaway data. Fake people
# (alice admin, bob publisher). The pages are this script: an event stream with its page id, api/speaking, api/audio.
# usage: python3 test-speaking.py <pavarotti dir>   (needs jq and inotifywait, as voce-watch does)
import glob, hashlib, http.client, importlib.util, json, os, shutil, signal, socket, subprocess, sys, tempfile, threading, time
import urllib.error, urllib.request

PAV = os.path.abspath(sys.argv[1])
A, B, R = "a" * 40, "b" * 40, "r" * 40
P1, P2, P3 = "00000001", "00000002", "00000003"
ok = fail = 0


def check(name, cond, extra=""):
    global ok, fail
    ok += bool(cond)
    fail += not cond
    print(f"{'ok  ' if cond else 'FAIL'} {name}{'' if cond else '  ' + str(extra)}", flush=True)


tmp = tempfile.mkdtemp(prefix="voce-speaking-")
data, pav, stub = (os.path.join(tmp, d) for d in ("data", "pav", "stub"))
for d in (os.path.join(data, "notes"), os.path.join(pav, "bin"), stub):
    os.makedirs(d)
users = [{"id": u, "name": u, "role": r, "token_sha256": hashlib.sha256(t.encode()).hexdigest(), "agents": ["notes"]}
         for u, r, t in (("alice", "admin", A), ("bob", "publisher", B))]
json.dump({"agents": [{"id": "notes", "title": "Notes"}], "users": users}, open(os.path.join(data, "agents.json"), "w"))
for name in ("voce-watch", "voce-say"):
    shutil.copy(os.path.join(PAV, "bin", name), os.path.join(pav, "bin", name))
open(os.path.join(pav, "bin", "stt"), "w").write("""#!/usr/bin/env bash
while [[ -e $STUB_DIR/hold ]]; do sleep 0.05; done
echo "stt: local" >&2
tail -c +45 "$1"
""")
open(os.path.join(pav, "bin", "wake"), "w").write("#!/bin/sh\necho off\n")
for name in ("stt", "wake"):
    os.chmod(os.path.join(pav, "bin", name), 0o755)
hold = os.path.join(stub, "hold")

# ---- the server, in this process
sys.dont_write_bytecode = True  # no __pycache__ beside server.py
spec = importlib.util.spec_from_file_location("voce_server", os.path.join(PAV, "web", "server.py"))
srvmod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(srvmod)
srvlog = open(os.path.join(tmp, "srv.log"), "w")
srvmod.log = lambda msg: print(msg, file=srvlog, flush=True)

# a server that starts with names left in speaking.json (it stopped while somebody spoke): none, and the watcher told
old = os.path.join(tmp, "old")
os.makedirs(old)
open(os.path.join(old, "speaking.json"), "w").write('["alice"]')
srvmod.Hub(old, 100)
check("a server that starts: nobody speaks, a .quiet for the watcher", open(os.path.join(old, "speaking.json")).read() == "[]"
      and len(glob.glob(os.path.join(old, "inbox", "*.quiet"))) == 1, os.listdir(os.path.join(old, "inbox")))

srv = srvmod.Server(("127.0.0.1", 0), srvmod.Handler)
srv.reply_token, srv.reply_from = R, {srvmod.ipaddress.ip_address("127.0.0.1")}
srv.agents = srvmod.Agents(data, 100)
srv.push, srv.tls = None, None
port = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
hub = srv.agents.hub("notes")
envf = os.path.join(tmp, "env")
open(envf, "w").write(f"VOCE_URL=http://127.0.0.1:{port}\nVOCE_REPLY_TOKEN={R}\n")
inbox, speaking_file = os.path.join(data, "notes", "inbox"), os.path.join(data, "notes", "speaking.json")


def req(method, path, body=None, cookie=None, raw=None):
    h = {"Cookie": f"voce_notes={cookie}"} if cookie else {}
    if body is not None:
        h["Content-Type"] = "application/json"
        raw = json.dumps(body).encode()
    elif raw is not None:
        h["Content-Type"] = "audio/wav"
    r = urllib.request.Request(f"http://127.0.0.1:{port}/a/notes/{path}", data=raw, method=method, headers=h)
    try:
        with urllib.request.urlopen(r, timeout=10) as x:
            return x.status, json.loads(x.read() or b"null")
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"null")


def audio(text, cookie, extra=""):
    """A spoken message: a WAV whose bytes after the header are its words (the stub stt)."""
    code, r = req("POST", f"api/audio?speech=2000&voiced=1500{extra}", cookie=cookie,
                  raw=b"RIFF\0\0\0\0WAVE" + b"\0" * 32 + text.encode())
    assert code == 202, (code, r)
    return r["id"]


class Page:
    """A page in front: its event stream, with its id; close() is the page gone."""

    def __init__(self, cookie, pid):
        self.ev, self.pid, self.cookie = [], pid, cookie
        self.c = http.client.HTTPConnection("127.0.0.1", port, timeout=120)
        self.c.request("GET", f"/a/notes/api/events?p={pid}", headers={"Cookie": f"voce_notes={cookie}"})
        self.r = self.c.getresponse()
        threading.Thread(target=self.read, daemon=True).start()
        until(lambda: pid in hub.page_ids.values())

    def read(self):
        ev = None
        try:
            while True:
                line = self.r.fp.readline().decode().strip()
                if line.startswith("event: "):
                    ev = line[7:]
                elif line.startswith("data: ") and ev:
                    self.ev.append((ev, json.loads(line[6:])))
                    ev = None
        except (OSError, ValueError, AttributeError):
            pass

    def speak(self, on):
        return req("POST", "api/speaking", {"on": on, "p": self.pid}, cookie=self.cookie)[0]

    def close(self):
        self.c.sock.shutdown(socket.SHUT_RDWR)
        until(lambda: self.pid not in hub.page_ids.values())


def until(cond, t=10.0):
    end = time.monotonic() + t
    while time.monotonic() < end:
        v = cond()
        if v:
            return v
        time.sleep(0.05)
    return cond()


def say(*args, stdin=""):
    return subprocess.run([os.path.join(PAV, "bin", "voce-say"), "--env", envf, "--agent", "notes", *args], input=stdin,
                          capture_output=True, text=True, timeout=60, env=dict(os.environ, VOCE_DATA_DIR=data))


def entry(mid):
    return next(e for e in hub.snapshot() if e["id"] == mid)


def speaking():
    return json.load(open(speaking_file))


wout_path, werr_path = os.path.join(tmp, "watch.out"), os.path.join(tmp, "watch.err")
sttlog = lambda: open(os.path.join(data, "notes", "stt.log")).read() if os.path.exists(os.path.join(data, "notes", "stt.log")) else ""
lines = lambda: open(wout_path).read().splitlines()


def heard(mid):
    """The watcher is done with spoken message `mid` (its words on the page, its files gone, what it holds looked at)."""
    until(lambda: f" id={mid} " in sttlog())
    time.sleep(0.6)


env = {k: v for k, v in os.environ.items() if k not in ("WATCHD_DIR", "WATCHD_STATE", "VOCE_TRANSCRIPTS", "VOCE_BUDGET")}
watch = subprocess.Popen(["bash", os.path.join(pav, "bin", "voce-watch"), "notes"], stdout=open(wout_path, "w"),
                         stderr=open(werr_path, "a"), start_new_session=True,  # stdout alone is the session's
                         env=dict(env, VOCE_DATA_DIR=data, VOCE_ENV=envf, STUB_DIR=stub, STT_LANG="it"))

# ---- api/speaking: a page's, by its event stream
check("on, no stream of that page: 409", req("POST", "api/speaking", {"on": True, "p": P1}, cookie=A)[0] == 409)
check("off, no stream: fine", req("POST", "api/speaking", {"on": False, "p": P1}, cookie=A)[0] == 200)
check("no cookie: 401", req("POST", "api/speaking", {"on": True, "p": P1})[0] == 401)
check("not a boolean, not a page id: 400", req("POST", "api/speaking", {"on": 1, "p": P1}, cookie=A)[0] == 400
      and req("POST", "api/speaking", {"on": True, "p": "zz"}, cookie=A)[0] == 400)
alice = Page(A, P1)
check("another person with that page's id: 409", req("POST", "api/speaking", {"on": True, "p": P1}, cookie=B)[0] == 409)
check("on: 200, speaking.json names her", alice.speak(True) == 200 and speaking() == ["alice"], speaking())
check("off: nobody, and a .quiet the watcher takes", alice.speak(False) == 200 and speaking() == []
      and until(lambda: not glob.glob(os.path.join(inbox, "*.quiet"))) and watch.poll() is None, os.listdir(inbox))

# ---- nobody speaks: a spoken message goes as it comes
a1 = audio("ciao come stai", A)
check("not speaking: its MSG line, as ever", until(lambda: lines() == [f'MSG {a1} FROM=alice ROLE=admin SPEAK=1 "ciao come stai"']), lines())
check("its words on the page", until(lambda: ("heard", {"id": a1, "text": "ciao come stai"}) in alice.ev))

# ---- she speaks on: what she said waits, and goes whole when she stops
alice.speak(True)
a2 = audio("prima parte", A)
heard(a2)
check("speaking: the words on the page, nothing to the session", ("heard", {"id": a2, "text": "prima parte"}) in alice.ev
      and len(lines()) == 1, lines())
a3 = audio("seconda parte", A)
heard(a3)
check("still speaking: still nothing", len(lines()) == 1, lines())
alice.speak(False)
check("she stops: ONE line, the id of the last, the words joined",
      until(lambda: lines()[1:] == [f'MSG {a3} FROM=alice ROLE=admin SPEAK=1 "prima parte seconda parte"']), lines())
check("the server knows the first went inside the last", until(lambda: entry(a2).get("into") == a3) and "into" not in entry(a3)
      and "into" not in entry(a1), entry(a2))
p = say("--pending")
check("--pending: the two as one line, as the session got them", f'MSG {a3} FROM=alice ROLE=admin SPEAK=1 "prima parte seconda parte"'
      in p.stdout.splitlines() and f"MSG {a2} " not in p.stdout and f"MSG {a1} " in p.stdout, p.stdout + p.stderr)
say("--state", stdin=json.dumps({"used": 1, "window": 10, "model": "m", "busy": True,
                                 "stopped": {"held": {"voce": 1}, "since": 1, "ids": [a3]}}))
check("stopped with Esc, that line held: both messages wait", hub.state["stopped"]["ids"] == [a2, a3], hub.state.get("stopped"))
say("--state", stdin=json.dumps({"used": 1, "window": 10, "model": "m", "busy": True}))

# ---- the session read it (a watch's `seen` command), then answers it
r = say("--seen", stdin=f'MSG {a3} FROM=alice ROLE=admin SPEAK=1 "prima parte seconda parte"\n')
check("--seen: the line's id, the pages", r.stdout.strip() == "seen ids=1 pages=1", r.stdout + r.stderr)
read = [d for e, d in alice.ev if e == "status" and d["state"] == "letto"]
check("letto, with the time, on both; not on the one never read", sorted(d["id"] for d in read) == sorted([a2, a3])
      and all(d["seen"] == entry(d["id"])["seen"] for d in read) and "seen" not in entry(a1), read)
r = say("--seen", stdin="VOCE-WATCH-ERROR inotifywait ended\n")
check("--seen with no message's line: nothing asked, fine", r.returncode == 0 and r.stdout.strip() == "seen ids=0 pages=0", r.stdout + r.stderr)
n = len(alice.ev)
r = say("--seen", stdin=f'MSG {a3} FROM=alice ROLE=admin SPEAK=1 "x"\n')
check("read twice: told once", r.returncode == 0 and not [1 for e, d in alice.ev[n:] if e == "status"])
check("a page's cookie is not the reply side: 401", req("POST", "api/seen", {"ids": [a1]}, cookie=A)[0] in (401, 403))
r = say("--re", a3, "--no-voice", stdin="eccomi")
check("a reply to the line's id answers both, not the other", r.returncode == 0 and entry(a2)["answered"] and entry(a3)["answered"]
      and not entry(a1)["answered"], r.stdout + r.stderr)
check("risposta to the pages, for both", sorted(d["id"] for e, d in alice.ev if e == "status" and d["state"] == "risposta") == sorted([a2, a3]))

# ---- another spoken message of the same person already in the inbox: held too, with no page saying so
open(hold, "w").close()
b1 = audio("uno", B)
b2 = audio("due", B)
time.sleep(0.5)
os.unlink(hold)
check("two in a row, the second there before the first's words: one line",
      until(lambda: lines()[2:] == [f'MSG {b2} FROM=bob ROLE=publisher SPEAK=1 "uno due"']), lines())

# ---- she speaks, he does not: his goes; her page gone mid-sentence: hers goes then
alice.speak(True)
a4 = audio("di alice", A)
heard(a4)
b3 = audio("di bob", B)
check("another person's goes at once", until(lambda: lines()[3:] == [f'MSG {b3} FROM=bob ROLE=publisher SPEAK=1 "di bob"']), lines())
alice.close()
check("her page gone while she spoke: nobody speaks, hers goes", until(lambda: lines()[4:] == [f'MSG {a4} FROM=alice ROLE=admin SPEAK=1 "di alice"'])
      and speaking() == [], lines())

# ---- cut at the cap: the upload itself says she speaks on
alice = Page(A, P2)
a5 = audio("i primi trenta secondi", A, f"&more=1&p={P2}")
check("more=1: speaking, by the upload", until(lambda: speaking() == ["alice"]), speaking())
heard(a5)
check("held", len(lines()) == 5, lines())
alice.speak(True)
a6 = audio("e il resto", A, f"&re={a1}")
heard(a6)
alice.speak(False)
check("the rest, then quiet: one line, RE of the one that answers",
      until(lambda: lines()[5:] == [f'MSG {a6} FROM=alice ROLE=admin SPEAK=1 RE={a1} "i primi trenta secondi e il resto"']), lines())

# ---- a noise last: what was held goes by itself; a typed message: what was said goes first
open(hold, "w").close()
a7 = audio("una frase vera", A)
a8 = audio("Thank you.", A)
time.sleep(0.5)
os.unlink(hold)
check("a noise after it: the sentence alone, under its own id", until(lambda: lines()[6:] == [f'MSG {a7} FROM=alice ROLE=admin SPEAK=1 "una frase vera"'])
      and until(lambda: ("heard", {"id": a8, "text": ""}) in alice.ev) and "into" not in entry(a7), lines())
alice.speak(True)
a9 = audio("detto", A)
heard(a9)
t1 = req("POST", "api/say", {"text": "scritto"}, cookie=A)[1]["id"]
check("she types while speaking: what she said first, then what she typed",
      until(lambda: lines()[7:] == [f'MSG {a9} FROM=alice ROLE=admin SPEAK=1 "detto"', f'MSG {t1} FROM=alice ROLE=admin SPEAK=1 "scritto"']), lines())
alice.speak(False)
time.sleep(1)

# ---- a page whose stream opened again before the old one was known dead: both say it, the old one's end ends nothing
n = len(hub.page_ids)
old_, new_ = Page(A, P3), Page(A, P3)
check("the same page on two streams", until(lambda: len(hub.page_ids) == n + 2), len(hub.page_ids))
new_.speak(True)
old_.c.sock.shutdown(socket.SHUT_RDWR)
check("the old one's end leaves her speaking", until(lambda: len(hub.page_ids) == n + 1) and speaking() == ["alice"],
      (len(hub.page_ids), speaking()))
check("off: nobody", new_.speak(False) == 200 and speaking() == [])

# ---- a watcher that starts with words held and nobody speaking hands them on
os.killpg(watch.pid, signal.SIGTERM)
watch.wait(5)
held = os.path.join(data, "notes", "held.jsonl")
check("nothing held at the end", not os.path.exists(held) or os.path.getsize(held) == 0, open(held).read() if os.path.exists(held) else "")
open(held, "w").write(json.dumps({"id": "0000abcd", "from": "bob", "role": "publisher", "speak": False, "audio": True, "text": "rimasto"}) + "\n")
watch = subprocess.Popen(["bash", os.path.join(pav, "bin", "voce-watch"), "notes"], stdout=open(wout_path, "a"),
                         stderr=open(werr_path, "a"), start_new_session=True,
                         env=dict(env, VOCE_DATA_DIR=data, VOCE_ENV=envf, STUB_DIR=stub, STT_LANG="it"))
check("a watcher that starts with words held: handed on", until(lambda: lines()[9:] == ['MSG 0000abcd FROM=bob ROLE=publisher SPEAK=0 "rimasto"']), lines())

# ---- the logs
check("handed.ids: one id a line handed on", open(os.path.join(data, "notes", "handed.ids")).read().split()
      == [a1, a3, b2, b3, a4, a6, a7, a9, t1, "0000abcd"])
log = sttlog()
check("stt.log: how many went in each line, never the words", f"said id={a3} parts=2" in log and f"said id={a1} parts=1" in log
      and "prima" not in log and "scritto" not in log, log)
check("the server's log has none of the words", "prima" not in open(os.path.join(tmp, "srv.log")).read())

os.killpg(watch.pid, signal.SIGTERM)
watch.wait(5)
srv.shutdown()
print(f"{ok}/{ok + fail}")
if not fail:
    shutil.rmtree(tmp)
else:
    print("kept", tmp)
sys.exit(1 if fail else 0)
