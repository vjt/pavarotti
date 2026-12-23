# What a person says, cut by the page at every pause and at its cap: one message on the page, handed to the session whole,
# with a SPEAKING line while it is held; and what the session read.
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


def heard(mid, n=1):
    """The watcher is done with `n` pieces of spoken message `mid` (their words on the page, their files gone, what it
    holds looked at)."""
    until(lambda: sttlog().count(f" id={mid} where=") >= n)
    time.sleep(0.6)


def line(kind, mid, who, text=None, extra="", typed=False):
    """A line of the watcher's: MSG with its words, marked as heard unless typed, SPEAKING without."""
    extra += "" if typed or text is None else " HEARD=1"
    who = {"alice": "FROM=alice ROLE=admin", "bob": "FROM=bob ROLE=publisher"}[who]
    return f"{kind} {mid} {who} SPEAK=1{extra}" + ("" if text is None else f" {json.dumps(text)}")


env = {k: v for k, v in os.environ.items() if k not in ("WATCHD_DIR", "WATCHD_STATE", "VOCE_TRANSCRIPTS", "VOCE_BUDGET")}
watch = subprocess.Popen(["bash", os.path.join(pav, "bin", "voce-watch"), "notes", "--speaking"], stdout=open(wout_path, "w"),
                         stderr=open(werr_path, "a"), start_new_session=True,  # stdout alone is the session's
                         env=dict(env, VOCE_DATA_DIR=data, VOCE_ENV=envf, STUB_DIR=stub, STT_LANG="it"))

# ---- api/speaking: a page's, by its event stream
check("on, no stream of that page: 409", req("POST", "api/speaking", {"on": True, "p": P1}, cookie=A)[0] == 409)
check("off, no stream: fine", req("POST", "api/speaking", {"on": False, "p": P1}, cookie=A)[0] == 200)
check("no cookie: 401", req("POST", "api/speaking", {"on": True, "p": P1})[0] == 401)
check("not a boolean, not a page id: 400", req("POST", "api/speaking", {"on": 1, "p": P1}, cookie=A)[0] == 400
      and req("POST", "api/speaking", {"on": True, "p": "zz"}, cookie=A)[0] == 400)
alice = Page(A, P1)
talks = lambda: [d for e, d in alice.ev if e == "speaking"]
check("a page that connects is told who speaks: nobody", until(lambda: talks() == [[]]), talks())
check("another person with that page's id: 409", req("POST", "api/speaking", {"on": True, "p": P1}, cookie=B)[0] == 409)
check("on: 200, speaking.json names her, and the pages are told", alice.speak(True) == 200 and speaking() == ["alice"]
      and until(lambda: talks()[1:] == [["alice"]]), (speaking(), talks()))
check("off: nobody, and a .quiet the watcher takes", alice.speak(False) == 200 and speaking() == []
      and until(lambda: talks()[2:] == [[]])
      and until(lambda: not glob.glob(os.path.join(inbox, "*.quiet"))) and watch.poll() is None, os.listdir(inbox))

# ---- nobody speaks: a spoken message goes as it comes
a1 = audio("ciao come stai", A)
check("not speaking: its MSG line, as ever, and no SPEAKING", until(lambda: lines() == [line("MSG", a1, "alice", "ciao come stai")]), lines())
check("its words on the page", until(lambda: ("heard", {"id": a1, "text": "ciao come stai"}) in alice.ev))
check("open until it went: ricevuto then, not before", entry(a1)["open"] is False
      and until(lambda: ("status", {"id": a1, "state": "ricevuto", "open": False}) in alice.ev)
      and [d for e, d in alice.ev if e == "msg" and d["id"] == a1][0]["open"] is True, entry(a1))

# ---- she speaks on: what she said is one message, waits, and goes whole when she stops
alice.speak(True)
a2 = audio("prima parte", A)
heard(a2)
check("speaking: the words on the page, and the session told she speaks", ("heard", {"id": a2, "text": "prima parte"}) in alice.ev
      and lines()[1:] == [line("SPEAKING", a2, "alice")] and entry(a2)["open"], lines())
a3 = audio("seconda parte", A)
check("the next piece is the same message: its id, no other entry, no other msg", a3 == a2
      and len([1 for e, d in alice.ev if e == "msg" and d["id"] == a2]) == 1 and len([1 for e in hub.snapshot() if e["who"] == "user"]) == 2)
heard(a2, 2)
check("still speaking: its words added on the page, nothing more to the session",
      ("heard", {"id": a2, "text": "prima parte seconda parte"}) in alice.ev and len(lines()) == 2, lines())
p = say("--pending")
check("--pending: not what is still being said", f"MSG {a2} " not in p.stdout and f"MSG {a1} " in p.stdout, p.stdout + p.stderr)
r = say("--seen", stdin=line("SPEAKING", a2, "alice") + "\n")
check("--seen on its SPEAKING line: noticed, not read", r.stdout.strip() == "seen ids=0 speaking=1 pages=1"
      and until(lambda: ("status", {"id": a2, "noticed": entry(a2)["noticed"]}) in alice.ev) and "seen" not in entry(a2), r.stdout + r.stderr)
r = say("--no-voice", stdin="a tutti")
check("a reply to all answers what the session got, not what is still being said", r.returncode == 0 and entry(a1)["answered"]
      and not entry(a2)["answered"], r.stdout + r.stderr)
alice.speak(False)
check("she stops: ONE line, its id, the words joined",
      until(lambda: lines()[2:] == [line("MSG", a2, "alice", "prima parte seconda parte")]), lines())
check("no longer open: ricevuto", until(lambda: ("status", {"id": a2, "state": "ricevuto", "open": False}) in alice.ev)
      and entry(a2)["open"] is False and entry(a2)["text"] == "prima parte seconda parte", entry(a2))
p = say("--pending")
check("--pending: one line, as the session got it", line("MSG", a2, "alice", "prima parte seconda parte") in p.stdout.splitlines(),
      p.stdout + p.stderr)

# ---- the session read it (a watch's `seen` command), then answers it
r = say("--seen", stdin=line("MSG", a2, "alice", "prima parte seconda parte") + "\n")
check("--seen: the line's id, the pages", r.stdout.strip() == "seen ids=1 speaking=0 pages=1", r.stdout + r.stderr)
read = [d for e, d in alice.ev if e == "status" and d.get("state") == "letto"]
check("letto, with the time, on it alone", [d["id"] for d in read] == [a2] and read[0]["seen"] == entry(a2)["seen"]
      and "seen" not in entry(a1), read)
r = say("--seen", stdin="VOCE-WATCH-ERROR inotifywait ended\n")
check("--seen with no message's line: nothing asked, fine", r.returncode == 0 and r.stdout.strip() == "seen ids=0 speaking=0 pages=0",
      r.stdout + r.stderr)
n = len(alice.ev)
r = say("--seen", stdin=line("SPEAKING", a2, "alice") + "\n" + line("MSG", a2, "alice", "x") + "\n")
check("read twice: told once", r.returncode == 0 and not [1 for e, d in alice.ev[n:] if e == "status"])
check("a page's cookie is not the reply side: 401", req("POST", "api/seen", {"ids": [a1]}, cookie=A)[0] in (401, 403))
r = say("--re", a2, "--no-voice", stdin="eccomi")
check("a reply to the line's id answers it", r.returncode == 0 and entry(a2)["answered"], r.stdout + r.stderr)
check("risposta to the pages", a2 in [d["id"] for e, d in alice.ev if e == "status" and d.get("state") == "risposta"])

# ---- another piece of the same person already in the inbox: held too, with no page saying so
open(hold, "w").close()
b1 = audio("uno", B)
b2 = audio("due", B)
time.sleep(0.5)
os.unlink(hold)
check("two in a row, the second there before the first's words: one message, one line after its SPEAKING", b2 == b1
      and until(lambda: lines()[3:] == [line("SPEAKING", b1, "bob"), line("MSG", b1, "bob", "uno due")]), lines())

# ---- she speaks, he does not: his goes; her page gone mid-sentence: hers goes then
alice.speak(True)
a4 = audio("di alice", A)
heard(a4)
b3 = audio("di bob", B)
check("another person's goes at once, a message of its own", b3 != b1
      and until(lambda: lines()[5:] == [line("SPEAKING", a4, "alice"), line("MSG", b3, "bob", "di bob")]), lines())
alice.close()
check("her page gone while she spoke: nobody speaks, hers goes", until(lambda: lines()[7:] == [line("MSG", a4, "alice", "di alice")])
      and speaking() == [], lines())

# ---- cut at the cap: the upload itself says she speaks on
alice = Page(A, P2)
a5 = audio("i primi trenta secondi", A, f"&more=1&p={P2}")
check("more=1: speaking, by the upload", until(lambda: speaking() == ["alice"]), speaking())
heard(a5)
check("held, the session told", lines()[8:] == [line("SPEAKING", a5, "alice")], lines())
alice.speak(True)
a6 = audio("e il resto", A, f"&re={a1}")
heard(a5, 2)
alice.speak(False)
check("the rest, then quiet: one line, RE of the piece that answers", a6 == a5
      and until(lambda: lines()[9:] == [line("MSG", a5, "alice", "i primi trenta secondi e il resto", f" RE={a1}")])
      and entry(a5)["reply"]["id"] == a1, lines())

# ---- a noise last: what was held goes by itself; a noise alone: no line; a typed message: what was said goes first
open(hold, "w").close()
a7 = audio("una frase vera", A)
a8 = audio("Thank you.", A)
time.sleep(0.5)
os.unlink(hold)
check("a noise after it: the sentence alone", a8 == a7
      and until(lambda: lines()[10:] == [line("SPEAKING", a7, "alice"), line("MSG", a7, "alice", "una frase vera")])
      and entry(a7)["text"] == "una frase vera" and until(lambda: f"said id={a7} parts=2\n" in sttlog()), lines())
n1 = audio("Thank you.", A)
check("a noise alone: no line, nothing understood, and over", n1 != a7 and until(lambda: f"said id={n1} parts=1 no words" in sttlog())
      and len(lines()) == 12 and entry(n1)["heard"] and entry(n1)["text"] == "" and entry(n1)["open"] is False, lines())
alice.speak(True)
a9 = audio("detto", A)
heard(a9)
t1 = req("POST", "api/say", {"text": "scritto"}, cookie=A)[1]["id"]
check("she types while speaking: what she said first, then what she typed", a9 != n1 and until(lambda: lines()[12:]
      == [line("SPEAKING", a9, "alice"), line("MSG", a9, "alice", "detto"), line("MSG", t1, "alice", "scritto", typed=True)]), lines())
p = say("--pending")
check("--pending: the same lines, the spoken one marked, the typed one not", {line("MSG", a9, "alice", "detto"), line("MSG", t1, "alice", "scritto", typed=True)}
      <= set(p.stdout.splitlines()), p.stdout)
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
check("a watcher that starts with words held: handed on", until(lambda: lines()[15:] == ['MSG 0000abcd FROM=bob ROLE=publisher SPEAK=0 HEARD=1 "rimasto"']), lines())

# ---- the logs
check("handed.ids: one id a line handed on, none for a SPEAKING line", open(os.path.join(data, "notes", "handed.ids")).read().split()
      == [a1, "-", a2, "-", b1, "-", b3, a4, "-", a5, "-", a7, "-", a9, t1, "0000abcd"])
log = sttlog()
check("stt.log: how many pieces went in each line, never the words", f"said id={a2} parts=2" in log and f"said id={a1} parts=1" in log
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
