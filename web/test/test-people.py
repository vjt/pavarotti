# What each person of an agent gets, and what one of them can do to the others: a link revoked or given another role with
# its page open and its phone subscribed.
# web/server.py in this process (plain HTTP on localhost) with a push that only writes down whom it would go to, and
# bin/voce-agent on its data: throwaway, with fake people (alice and dave admins, bob publisher, carol viewer).
# usage: python3 test-people.py <pavarotti dir>
import base64, hashlib, http.client, http.server, importlib.util, json, os, shutil, socket, subprocess, sys, tempfile, threading, time
import urllib.error, urllib.request

PAV = os.path.abspath(sys.argv[1])
A, B, C, D, R = "a" * 40, "b" * 40, "c" * 40, "d" * 40, "r" * 40
ok = fail = 0


def check(name, cond, extra=""):
    global ok, fail
    ok += bool(cond)
    fail += not cond
    print(f"{'ok  ' if cond else 'FAIL'} {name}{'' if cond else '  ' + str(extra)[:600]}", flush=True)


tmp = tempfile.mkdtemp(prefix="voce-people-")
data = os.path.join(tmp, "data")
os.makedirs(os.path.join(data, "notes"))
sha = lambda t: hashlib.sha256(t.encode()).hexdigest()
PEOPLE = [{"id": u, "name": u, "role": r, "token_sha256": sha(t), "agents": ["notes", "other"]}
          for u, r, t in (("alice", "admin", A), ("bob", "publisher", B), ("carol", "viewer", C), ("dave", "admin", D))]


def write_users(users):
    path = os.path.join(data, "agents.json")
    json.dump({"agents": [{"id": "notes", "title": "Notes"}, {"id": "other", "title": "Other"}], "users": users}, open(path + ".new", "w"))
    os.replace(path + ".new", path)


def voce_agent(*args):
    subprocess.run([sys.executable, os.path.join(PAV, "bin", "voce-agent"), "--data", data, *args], check=True, capture_output=True)


write_users(PEOPLE)
sys.dont_write_bytecode = True  # no __pycache__ beside server.py
spec = importlib.util.spec_from_file_location("voce_server", os.path.join(PAV, "web", "server.py"))
srvmod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(srvmod)
srvlog = []
srvmod.log = srvlog.append
pushes = []


class FakePush(srvmod.Push):
    def __init__(self):
        self.key = "k"

    def _send(self, hub, subs, body):
        for s in subs:
            pushes.append((s["owner"], json.loads(body)["body"]))


srv = srvmod.Server(("127.0.0.1", 0), srvmod.Handler)
srv.reply_token, srv.reply_from = R, {srvmod.ipaddress.ip_address("127.0.0.1")}
srv.agents = srvmod.Agents(data, 100)
srv.push, srv.tls = FakePush(), None
port = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
hub = srv.agents.hub("notes")


def req(method, path, body=None, cookie=None, token=None, headers=None, raw=None, agent="notes"):
    h = {"Cookie": f"voce_{agent}={cookie}"} if cookie else {"Authorization": f"Bearer {token}"} if token else {}
    if body is not None:
        h["Content-Type"] = "application/json"
        raw = json.dumps(body).encode()
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=20)
    c.request(method, f"/a/{agent}/{path}", raw, {**h, **(headers or {})})
    r = c.getresponse()
    text = r.read()
    c.close()
    try:
        return r.status, json.loads(text or b"null")
    except ValueError:
        return r.status, text.decode()


class Page:
    """A page in front: its event stream. over: the server ended it, as a whole answer."""

    def __init__(self, cookie, agent="notes", headers=None):
        self.ev, self.over = [], False
        self.c = http.client.HTTPConnection("127.0.0.1", port, timeout=120)
        self.c.request("GET", f"/a/{agent}/api/events", headers={"Cookie": f"voce_{agent}={cookie}", **(headers or {})})
        self.r = self.c.getresponse()
        self.status = self.r.status
        if self.status == 200:
            threading.Thread(target=self.read, daemon=True).start()

    def read(self):
        ev = None
        try:
            for line in self.r:
                line = line.decode().strip()
                if line.startswith("event: "):
                    ev = line[7:]
                elif line.startswith("data: ") and ev:
                    self.ev.append((ev, json.loads(line[6:])))
                    ev = None
            self.over = True
        except (OSError, ValueError, AttributeError, http.client.HTTPException):
            pass

    def got(self, event):
        return [d for e, d in self.ev if e == event]

    def close(self):
        try:
            self.c.sock.shutdown(socket.SHUT_RDWR)
        except (OSError, AttributeError):
            pass


def until(cond, t=10.0):
    end = time.monotonic() + t
    while time.monotonic() < end:
        v = cond()
        if v:
            return v
        time.sleep(0.05)
    return cond()


b64 = lambda b: base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def subscribe(cookie, name, host="web.push.apple.com", agent="notes"):
    return req("POST", "api/push", {"endpoint": f"https://{host}/{name}", "keys": {"p256dh": b64(b"\4" * 65), "auth": b64(b"\1" * 16)}},
               cookie=cookie, agent=agent)[0]


def pushed(text, **kw):
    """The people a reply with these words is pushed to."""
    pushes.clear()
    code, r = req("POST", "api/reply", {"text": text, **kw}, token=R)
    assert code == 200, (code, r)
    time.sleep(0.3)
    return sorted(o for o, t in pushes if t == text)


perm = {"tool": "Bash", "agent": "proj", "what": "make", "desc": "", "rules": [], "kind": "dialog", "at": 1, "until": 2 ** 31}
ask = lambda *ids: req("POST", "api/perms", {"pending": [{**perm, "id": i} for i in ids], "done": []}, token=R)
devices = lambda: json.load(open(os.path.join(data, "notes", "push.json")))

# ---- a link revoked, its page open and its phone subscribed
for who, tok in (("alice", A), ("bob", B), ("carol", C), ("dave", D)):
    subscribe(tok, who)
check("nobody has a page open: a reply is pushed to all four", pushed("uno") == ["alice", "bob", "carol", "dave"], pushes)
alice, bob, dave = Page(A), Page(B), Page(D)
ask("1" * 16)
check("an admin's page has the permission request, a publisher's not", until(lambda: dave.got("perms")[-1:] == [{"pending": [{**perm, "id": "1" * 16}]}])
      and not bob.got("perms"), dave.ev)
voce_agent("user", "revoke", "bob")
voce_agent("user", "role", "dave", "viewer")
check("bob revoked: his page's stream ends by itself", until(lambda: bob.over, 6), bob.over)
check("… and asking again gets 401", Page(B).status == 401)
check("dave now a viewer: his stream ends too", until(lambda: dave.over, 6), dave.over)
check("alice's goes on", not alice.over)
n, m = len(bob.ev), len(dave.ev)
again = Page(D)
check("dave's page asks again: 200", again.status == 200)
ask("1" * 16, "2" * 16)
req("POST", "api/reply", {"text": "due"}, token=R)
until(lambda: again.got("msg"))
check("a viewer's stream: the reply, no permission request, no dialog", [e["text"] for e in again.got("msg")] == ["due"]
      and not again.got("perms") and not again.got("dialogs"), again.ev)
check("nothing more came to the two old streams", (len(bob.ev), len(dave.ev)) == (n, m), (bob.ev[n:], dave.ev[m:]))
check("alice's has it all", until(lambda: [e["text"] for e in alice.got("msg")] == ["due"] and len(alice.got("perms")[-1]["pending"]) == 2), alice.ev)
for p in (alice, again):
    p.close()
until(lambda: not hub.pages)
check("pages closed: a reply is pushed, to bob no more", pushed("tre") == ["alice", "carol", "dave"], pushes)
check("… and his subscription is gone from the disk", sorted(s["owner"] for s in devices()) == ["alice", "carol", "dave"], devices())
pushes.clear()
ask("3" * 16)
time.sleep(0.3)
check("a permission request is pushed to the admin who is left", [o for o, _ in pushes] == ["alice"], pushes)

# ---- the same person with a new link: the phone that had the old one is another's
write_users([{**u, "token_sha256": sha("n" * 40)} if u["id"] == "carol" else {**u, "role": "admin"} if u["id"] == "dave" else u for u in PEOPLE])
time.sleep(2.1)
check("a new link for carol: the subscription of the old one is over", pushed("quattro") == ["alice", "dave"], pushes)
subscribe("n" * 40, "carol")
check("… and the one its page posts counts", pushed("cinque") == ["alice", "carol", "dave"], pushes)
hub.subscribe({"endpoint": "https://web.push.apple.com/old", "keys": {}, "owner": "bob"})
hub.subscribe({"endpoint": "https://web.push.apple.com/old2", "keys": {}, "owner": "eve"})
check("one kept before its link was: by its owner's name", pushed("sei") == ["alice", "bob", "carol", "dave"] and len(devices()) == 4, pushes)

# ---- many pages and many devices of one person: his own oldest go, nobody else's
write_users(PEOPLE)
time.sleep(2.1)
alice = Page(A)
bobs = [Page(B) for _ in range(20)]
check("twenty pages of bob's: each opens", [p.status for p in bobs] == [200] * 20, [p.status for p in bobs])
check("… and his four oldest end", until(lambda: [p.over for p in bobs] == [True] * 4 + [False] * 16), [p.over for p in bobs])
late = Page(D)
req("POST", "api/reply", {"text": "sette"}, token=R)
check("alice's goes on, dave's opens: both get the reply", alice.status == late.status == 200
      and until(lambda: [[e["text"] for e in p.got("msg")] for p in (alice, late)] == [["sette"]] * 2), (alice.ev, late.status))
for p in (alice, late, *bobs):
    p.close()
until(lambda: not hub.pages)
for who, tok in (("alice", A), ("carol", C), ("dave", D)):
    subscribe(tok, who)
for i in range(12):
    subscribe(B, f"bob{i}")
check("twelve devices of bob's: his newest eight", [s["endpoint"].rsplit("/", 1)[1] for s in devices() if s["owner"] == "bob"]
      == [f"bob{i}" for i in range(4, 12)], devices())
check("… and everybody else's still get the replies", pushed("otto") == ["alice"] + ["bob"] * 8 + ["carol", "dave"], pushes)

# ---- a page of another origin on the same site: the browser sends alice's cookie with what it asks
here = f"http://127.0.0.1:{port}"
form = {"Content-Type": "application/x-www-form-urlencoded"}
pdf = {"Content-Type": "application/pdf"}
posts = {"api/clear": (b"", form), "api/file?name=x.pdf&text=ordine": (b"%PDF-1.4", pdf), "api/image": (b"\x89PNG\r\n\x1a\n", {"Content-Type": "image/png"}),
         "api/audio": (b"RIFF", {"Content-Type": "audio/wav"}), "api/say": (b'{"text": "x"}', {"Content-Type": "application/json"})}
src = open(os.path.join(PAV, "web", "server.py")).read()
for m in srvmod.re.findall(r'path == "(api/[a-z-]+)"', src[src.index("def do_POST"):]):
    posts.setdefault(m, (b"{}", {"Content-Type": "application/json"}))
before = sorted(os.listdir(hub.inbox)), len(hub.snapshot())
for origin in ("http://127.0.0.1:1", "http://other.localhost", "null"):
    got = {p: req("POST", p, raw=raw, cookie=A, headers={**h, "Origin": origin})[0] for p, (raw, h) in posts.items()}
    check(f"asked for by a page of {origin}: every POST refused, {len(posts)} of them", set(got.values()) == {403}, got)
    p = Page(A, headers={"Origin": origin})
    check("… and an event stream", p.status == 403)
    p.close()
check("nothing of it in the inbox or in the history", (sorted(os.listdir(hub.inbox)), len(hub.snapshot())) == before, os.listdir(hub.inbox))
check("each refusal in the log, with both addresses", sum("refused" in x and "other.localhost" in x and f"127.0.0.1:{port}" in x for x in srvlog) == len(posts) + 1)
check("from the page itself: done", [req("POST", "api/say", {"text": t}, cookie=A, headers=h)[0] for t, h in (("a", {"Origin": here}), ("b", {}))] == [202, 202])
p = http.client.HTTPConnection("127.0.0.1", port, timeout=20)
p.request("GET", "/a/notes/", headers={"Cookie": f"voce_notes={A}", "Origin": "http://other.localhost", "Sec-Fetch-Site": "cross-site"})
check("a link to the page, from anywhere: opens", p.getresponse().status == 200)


class Tls:  # says it is there, and hands the plain socket back
    context = lambda self: self
    wrap_socket = lambda self, sock, server_side: sock


srv.tls = Tls()
check("served over HTTPS: a plain HTTP page of the same name is another origin", req("POST", "api/say", {"text": "c"}, cookie=A, headers={"Origin": here})[0] == 403
      and req("POST", "api/say", {"text": "d"}, cookie=A, headers={"Origin": here.replace("http:", "https:")})[0] == 202)
srv.tls = None

# ---- the link of another person, in a browser that is somebody's already


def visit(method, path, cookies, headers=None):
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=20)
    c.request(method, path, headers={"Cookie": "; ".join(f"{k}={v}" for k, v in cookies.items()), **(headers or {})})
    r = c.getresponse()
    text = r.read().decode()
    c.close()
    return r.status, sorted(v.split(";")[0] for k, v in r.getheaders() if k == "Set-Cookie"), text, r.getheader("Location")


write_users([*PEOPLE, {"id": "alice2", "name": "alice", "role": "viewer", "token_sha256": sha("v" * 40), "agents": ["notes"]},
             {"id": "alice3", "name": "alice", "role": "admin", "token_sha256": sha("w" * 40), "agents": ["notes", "other"]}])
time.sleep(2.1)
asks = lambda r: r[0] == 200 and "<form" in r[2] and "app.js" not in r[2] and r[1] == []
opens = lambda r, t: r[0] == 200 and "app.js" in r[2] and r[1] == [f"voce={t}", f"voce_notes={t}"]
hers = {"voce": A, "voce_notes": A}
check("a first link: opens at once", opens(visit("GET", f"/a/notes/?t={A}", {}), A))
check("her own again, or a new one of hers: at once", opens(visit("GET", f"/a/notes/?t={A}", hers), A) and opens(visit("GET", f"/a/notes/?t={'w' * 40}", hers), "w" * 40))
check("a link that works no more leaves nothing to ask about", opens(visit("GET", f"/a/notes/?t={A}", {"voce": "x" * 40}), A))
r = visit("GET", f"/a/notes/?t={C}", hers)
check("carol's link in alice's browser: asked, no cookie yet", asks(r) and "Apri come carol" in r[2] and "Resta alice" in r[2] and "(viewer)" in r[2], r)
check("… with the cookie of all her agents alone too", asks(visit("GET", f"/a/notes/?t={C}", {"voce": A})))
check("the same name with another role: asked", asks(visit("GET", f"/a/notes/?t={'v' * 40}", hers)))
check("the button: carol's cookies, and back to the link", visit("POST", f"/a/notes/?t={C}", hers, {"Origin": here, **form})[:2]
      == (303, [f"voce={C}", f"voce_notes={C}"]) and opens(visit("GET", f"/a/notes/?t={C}", {"voce": C, "voce_notes": C}), C))
check("the button on another site's page: refused", visit("POST", f"/a/notes/?t={C}", hers, {"Origin": "http://other.localhost", **form})[:2] == (403, []))

# ---- a device's push address: a push service's, and no other
check("the browsers' push services are taken", [subscribe(A, "x", h) for h in ("web.push.apple.com", "fcm.googleapis.com", "jmt17.google.com",
      "updates.push.services.mozilla.com", "wns2-par02p.notify.windows.com")] == [200] * 5)
check("an address of anybody else's is not", [subscribe(C, "x", h) for h in ("192.168.1.1", "localhost", "push.apple.com.example.org", "notpush.apple.com.",
      "evilfcm.googleapis.com", "fcm.googleapis.com@192.168.1.1")] == [400] * 6)
check("… nor over plain HTTP", req("POST", "api/push", {"endpoint": "http://web.push.apple.com/x", "keys": {"p256dh": b64(b"\4" * 65), "auth": b64(b"\1" * 16)}}, cookie=C)[0] == 400)
json.dump([{"endpoint": f"https://{h}/x", "keys": {}, "owner": "alice"} for h in ("192.168.1.1", "web.push.apple.com")], open(os.path.join(tmp, "push.json"), "w"))
check("one kept from before is dropped at the start", [s["endpoint"] for s in srvmod.Hub(tmp, 100).subs] == ["https://web.push.apple.com/x"])
seen = []


class Service(http.server.BaseHTTPRequestHandler):  # a push service that sends its caller elsewhere
    def do_POST(self):
        seen.append(("POST", self.path))
        self.send_response(302)
        self.send_header("Location", "/inner")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        seen.append(("GET", self.path))
        self.send_response(200)
        self.end_headers()

    log_message = lambda self, *a: None


svc = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Service)
threading.Thread(target=svc.serve_forever, daemon=True).start()
srvmod.http_ece = type("E", (), {"encrypt": staticmethod(lambda *a, **k: b"x")})
srvmod.ec = type("K", (), {"generate_private_key": staticmethod(lambda c: None), "SECP256R1": staticmethod(lambda: None)})
real = srvmod.Push.__new__(srvmod.Push)
real.vapid, real.sub = type("V", (), {"sign": lambda self, claims: {}})(), "x"
real._send(hub, [{"endpoint": f"http://127.0.0.1:{svc.server_address[1]}/push", "keys": {"p256dh": "", "auth": ""}}], b"x")
check("where a push service answers «elsewhere», nobody goes", seen == [("POST", "/push")] and srvlog[-1].endswith("302"), (seen, srvlog[-1:]))
svc.shutdown()

# ---- a role that is none
write_users([{**u, "role": "Viewer"} if u["id"] == "carol" else {k: v for k, v in u.items() if k != "role"} if u["id"] == "bob" else u for u in PEOPLE])
time.sleep(2.1)
me = lambda c: (lambda r: r[1]["me"]["role"] if r[0] == 200 else r[0])(req("GET", "api/history", cookie=c))
check("a misspelt role opens nothing, everyone else goes on; without a role, a publisher as ever",
      [me(c) for c in (A, B, C, D)] == ["admin", "publisher", 401, "admin"], [me(c) for c in (A, B, C, D)])
check("… and the log says whose and which", any("carol" in x and "'Viewer'" in x for x in srvlog))
write_users(PEOPLE)
time.sleep(2.1)

# ---- the session's state: what it works at is not for a viewer
state = {"used": 1000, "window": 200000, "model": "opus", "busy": True, "work": {"what": "Bash make backup", "since": 1}, "bg": 1,
         "waits": ["ssh backup"], "models": ["opus"], "stopped": {"held": {"voce": 1, "diary": 2}, "since": 5, "ids": ["0" * 8]}}
bob, carol, dave = Page(B), Page(C), Page(D)
code = req("POST", "api/state", state, token=R)
check("a state goes to every page", code[0] == 200 and until(lambda: bob.got("agent") and carol.got("agent") and dave.got("agent")), code)
least = {"used": 1000, "window": 200000, "model": "opus", "busy": True, "stopped": {"held": {}, "since": 5, "ids": ["0" * 8]}}
check("an admin's and a publisher's get it whole", bob.got("agent")[-1] == dave.got("agent")[-1] == state, bob.got("agent"))
check("a viewer's: how full, the model, that it works, that it was stopped", carol.got("agent")[-1] == least, carol.got("agent"))
again = Page(C)
check("… the same on opening, and in the history", until(lambda: again.got("agent")) == [least]
      and req("GET", "api/history", cookie=C)[1]["state"] == least, again.ev)
check("the history has it whole for a publisher and for the session's side", req("GET", "api/history", cookie=B)[1]["state"] == state
      and req("GET", "api/history", token=R)[1]["state"] == state)
other = Page(A, "other")
subs = [{"desc": "x", "model": "opus", "start": 1, "tool": "Bash", "last": 2}]
check("more subagents than the state had room for: counted in what another agent's page gets", req("POST", "api/state", {**state, "subs": subs,
      "cut": {"subs": 40, "wait": 3, "done": 1}}, token=R)[0] == 200 and until(lambda: any(p["id"] == "notes" and (p["subs"], p["wait"]) == (41, 3) for p in other.got("peer"))), other.ev)
check("… three numbers, or not a state", req("POST", "api/state", {**state, "cut": {"subs": "40"}}, token=R)[0] == 400)
other.close()
check("not stopped, no word of it", req("POST", "api/state", {**state, "stopped": None}, token=R)[0] == 200
      and until(lambda: carol.got("agent")[-1] == {k: least[k] for k in ("used", "window", "model", "busy")}), carol.got("agent"))
for p in (bob, carol, dave, again):
    p.close()

# ---- more than the session takes, and more than the disk holds
for n in os.listdir(hub.inbox):
    os.unlink(os.path.join(hub.inbox, n))
time.sleep(1.2)
wav = b"RIFF\x2c\0\0\0WAVE" + b"\0" * 100
sent = [req("POST", "api/audio", raw=wav, cookie=C, headers={"Content-Type": "audio/wav"})[0] if i % 2
        else req("POST", "api/say", {"text": str(i)}, cookie=C)[0] for i in range(103)]
check("nobody takes carol's messages, written and spoken: the hundred and first is refused", sent == [202] * 100 + [429] * 3, sent)
check("… a file of hers too", req("POST", "api/file?name=x.pdf", raw=b"%PDF-1.4", cookie=C, headers=pdf)[0] == 429)
check("… and alice's go", req("POST", "api/say", {"text": "x"}, cookie=A)[0] == 202)
for n in os.listdir(hub.inbox):
    os.unlink(os.path.join(hub.inbox, n))
time.sleep(1.2)
check("taken: hers go again", req("POST", "api/say", {"text": "x"}, cookie=C)[0] == 202)
real, shutil.disk_usage = shutil.disk_usage, lambda p: type("U", (), {"free": 5000 * 2 ** 20})
files = len(os.listdir(hub.file_dir))
check("a disk with room for ten of the largest files left: no more files, the words go",
      (req("POST", "api/file?name=x.pdf", raw=b"%PDF-1.4", cookie=A, headers=pdf)[0], req("POST", "api/say", {"text": "x"}, cookie=A)[0]) == (507, 202))
check("… nothing left in the folder", len(os.listdir(hub.file_dir)) == files)
shutil.disk_usage = real
check("room again: they go", req("POST", "api/file?name=x.pdf", raw=b"%PDF-1.4", cookie=A, headers=pdf)[0] == 202)

srv.shutdown()
print(f"{ok}/{ok + fail}")
if not fail:
    shutil.rmtree(tmp)
else:
    print("kept", tmp)
sys.exit(1 if fail else 0)
