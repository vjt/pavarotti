# What a person has seen of each agent's replies, kept by the server for all their pages (api/read, read.json): a read on
# one page reaches that person's other pages, whatever agent each shows, and api/history; a time only moves forward;
# nobody else's is touched; an agent outside the user's list is refused.
# web/server.py in this process (plain HTTP on localhost), on throwaway data. Fake people (alice and bob open notes and
# joker, carol notes alone). The pages are this script: an event stream each, and api/read.
# usage: python3 test-read.py <pavarotti dir>
import hashlib, http.client, importlib.util, json, os, shutil, sys, tempfile, threading, time, urllib.error, urllib.request

PAV = os.path.abspath(sys.argv[1])
A, B, C, R = "a" * 40, "b" * 40, "c" * 40, "r" * 40
# times as the server writes them: two before any reply of this run, one after them all
T0, T1, T2 = "2001-01-01T00:00:00Z", "2002-01-01T00:00:00Z", "2099-01-01T00:00:00Z"
ok = fail = 0


def check(name, cond, extra=""):
    global ok, fail
    ok += bool(cond)
    fail += not cond
    print(f"{'ok  ' if cond else 'FAIL'} {name}{'' if cond else '  ' + str(extra)}", flush=True)


tmp = tempfile.mkdtemp(prefix="voce-read-")
data = os.path.join(tmp, "data")
os.makedirs(data)
users = [{"id": u, "name": u, "role": r, "token_sha256": hashlib.sha256(t.encode()).hexdigest(), "agents": ags}
         for u, r, t, ags in (("alice", "admin", A, ["notes", "joker"]), ("bob", "publisher", B, ["notes", "joker"]),
                              ("carol", "viewer", C, ["notes"]))]
json.dump({"agents": [{"id": "notes", "title": "Notes"}, {"id": "joker", "title": "Joker"}], "users": users},
          open(os.path.join(data, "agents.json"), "w"))
read_file = os.path.join(data, "read.json")
kept = lambda: json.load(open(read_file))

# ---- the server, in this process
sys.dont_write_bytecode = True  # no __pycache__ beside server.py
spec = importlib.util.spec_from_file_location("voce_server", os.path.join(PAV, "web", "server.py"))
srvmod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(srvmod)
srvlog = open(os.path.join(tmp, "srv.log"), "w")
srvmod.log = lambda msg: print(msg, file=srvlog, flush=True)
srv = srvmod.Server(("127.0.0.1", 0), srvmod.Handler)
srv.reply_token, srv.reply_from = R, {srvmod.ipaddress.ip_address("127.0.0.1")}
srv.agents = srvmod.Agents(data, 100)
srv.push, srv.tls = None, None
port = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()


def req(method, agent, path, body=None, cookie=None, bearer=None):
    h = {"Cookie": f"voce={cookie}"} if cookie else {"Authorization": f"Bearer {bearer}"} if bearer else {}
    if body is not None:
        h["Content-Type"] = "application/json"
    r = urllib.request.Request(f"http://127.0.0.1:{port}/a/{agent}/{path}", method=method, headers=h,
                               data=None if body is None else json.dumps(body).encode())
    try:
        with urllib.request.urlopen(r, timeout=10) as x:
            return x.status, json.loads(x.read() or b"null")
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"null")


def read(agent, t, cookie):
    return req("POST", agent, "api/read", {"time": t}, cookie=cookie)


def listed(agent, cookie):
    """api/history's agents, for a page of `agent`: {id: read}."""
    return {a["id"]: a["read"] for a in req("GET", agent, "api/history", cookie=cookie)[1]["agents"]}


def until(cond, t=10.0):
    end = time.monotonic() + t
    while time.monotonic() < end:
        v = cond()
        if v:
            return v
        time.sleep(0.05)
    return cond()


class Page:
    """A page in front of `agent`: its event stream."""

    def __init__(self, agent, cookie, pid):
        self.ev = []
        self.c = http.client.HTTPConnection("127.0.0.1", port, timeout=120)
        self.c.request("GET", f"/a/{agent}/api/events?p={pid}", headers={"Cookie": f"voce={cookie}"})
        self.r = self.c.getresponse()
        threading.Thread(target=self.listen, daemon=True).start()
        until(lambda: pid in srv.agents.hub(agent).page_ids.values())

    def listen(self):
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

    def reads(self):
        return [d for ev, d in self.ev if ev == "read"]


# ---- before anybody read anything
check("history: nothing read, an agent never met is null", listed("notes", A) == {"notes": None, "joker": None}, listed("notes", A))
check("the reply side's history has no agents", req("GET", "notes", "api/history", bearer=R)[1]["agents"] == [])

# ---- who may, and what a time is
check("no cookie: 401", read("joker", T1, None)[0] == 401)
check("an agent outside the user's list: 401", read("joker", T1, C)[0] == 401)
check("no such agent: 404", read("nope", T1, A)[0] == 404)
bad = [None, 5, "ieri", "2026-12-17 10:00:00", "2026-12-17T10:00:00+00:00", "2026-12-17T10:00:00Z\n", ["2026-12-17T10:00:00Z"]]
check("not a time as the server writes it: 400", all(read("joker", t, A)[0] == 400 for t in bad), [read("joker", t, A) for t in bad])
check("no time: 400", req("POST", "joker", "api/read", {}, cookie=A)[0] == 400)
check("none of that kept", not os.path.exists(read_file))

# ---- a person's pages, on different agents; another person's
a_notes, a_joker, b_notes = Page("notes", A, "00000001"), Page("joker", A, "00000002"), Page("notes", B, "00000003")
code, r = req("POST", "joker", "api/reply", {"text": "eccomi"}, bearer=R)
last = srv.agents.hub("joker").last
check("a reply of joker: its time is a time", code == 200 and srvmod.TIME.fullmatch(last) and last, (code, r, last))
check("… and the page on notes knows it (peer)", until(lambda: any(ev == "peer" and d["last"] == last for ev, d in a_notes.ev)), a_notes.ev)
check("the page on joker shows it: read, the time kept returned", read("joker", last, A) == (200, {"read": last}))
want = [{"agent": "joker", "time": last}]
check("that person's other page, on notes, is told", until(lambda: a_notes.reads() == want), a_notes.reads())
check("… and the one that said it", until(lambda: a_joker.reads() == want), a_joker.reads())
check("kept, per person", kept() == {"alice": {"joker": last}}, kept())
check("history, from either agent: joker read, notes never met", listed("notes", A) == listed("joker", A) == {"notes": None, "joker": last},
      (listed("notes", A), listed("joker", A)))
check("another person's: nothing read", listed("notes", B) == {"notes": None, "joker": None}, listed("notes", B))

# ---- a time only moves forward
check("an older time: the one kept stays", read("joker", T0, A) == (200, {"read": last}) and kept() == {"alice": {"joker": last}}, kept())
check("the same time: the same", read("joker", last, A) == (200, {"read": last}))
check("a later one: kept", read("joker", T2, A) == (200, {"read": T2}) and kept() == {"alice": {"joker": T2}}, kept())
want.append({"agent": "joker", "time": T2})
check("the pages told of the later one alone: no event for what moved nothing", until(lambda: a_notes.reads() == want)
      and until(lambda: a_joker.reads() == want), (a_notes.reads(), a_joker.reads()))

# ---- an agent met before its first reply
check("met, no reply yet: kept as such", read("notes", "", A) == (200, {"read": ""}) and kept()["alice"] == {"joker": T2, "notes": ""}, kept())
want.append({"agent": "notes", "time": ""})
check("… the pages told", until(lambda: a_joker.reads() == want), a_joker.reads())
check("… history says it met (not null)", listed("joker", A) == {"notes": "", "joker": T2}, listed("joker", A))
check("its first reply seen: forward", read("notes", T1, A) == (200, {"read": T1}))
check("met again: the time stays", read("notes", "", A) == (200, {"read": T1}) and kept()["alice"]["notes"] == T1, kept())
want.append({"agent": "notes", "time": T1})

# ---- another person's is their own
check("bob reads joker up to an older reply: his", read("joker", T0, B) == (200, {"read": T0}))
check("kept beside alice's, hers untouched", kept() == {"alice": {"joker": T2, "notes": T1}, "bob": {"joker": T0}}, kept())
check("his page told", until(lambda: b_notes.reads() == [{"agent": "joker", "time": T0}]), b_notes.reads())
check("hers told nothing of his, nor his of hers", a_notes.reads() == want and a_joker.reads() == want, (a_notes.reads(), a_joker.reads()))
check("his history his, hers hers", listed("notes", B) == {"notes": None, "joker": T0} and listed("notes", A) == {"notes": T1, "joker": T2},
      (listed("notes", B), listed("notes", A)))
check("carol, who opens notes alone: her history lists notes alone", listed("notes", C) == {"notes": None}, listed("notes", C))

# ---- a server that starts again has it
again = srvmod.Agents(data, 100)
check("a server that starts again: the same", again.read == kept() == {"alice": {"joker": T2, "notes": T1}, "bob": {"joker": T0}}, again.read)
check("… and forward only, from there", again.read_to("alice", "joker", T1) == T2 and again.read_to("bob", "joker", T1) == T1
      and kept() == {"alice": {"joker": T2, "notes": T1}, "bob": {"joker": T1}}, kept())
check("the server's log has no token", A not in open(os.path.join(tmp, "srv.log")).read())

srv.shutdown()
print(f"{ok}/{ok + fail}")
if not fail:
    shutil.rmtree(tmp)
else:
    print("kept", tmp)
sys.exit(1 if fail else 0)
