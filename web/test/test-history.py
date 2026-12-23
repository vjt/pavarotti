# The history of an agent that several people talk to: one person's messages, however many, leave the others' where they
# are, and a question without an answer above all. Then the page's own request, compressed.
# web/server.py's Hub in this process, and a server on localhost, on throwaway data. Fake people (alice, bob).
# usage: python3 test-history.py <pavarotti dir>
import gzip, hashlib, http.client, importlib.util, json, os, shutil, sys, tempfile, threading

PAV = os.path.abspath(sys.argv[1])
A, R = "a" * 40, "r" * 40
KEEP = 20
ok = fail = 0


def check(name, cond, extra=""):
    global ok, fail
    ok += bool(cond)
    fail += not cond
    print(f"{'ok  ' if cond else 'FAIL'} {name}{'' if cond else '  ' + str(extra)[:600]}", flush=True)


tmp = tempfile.mkdtemp(prefix="voce-history-")
data = os.path.join(tmp, "data")
os.makedirs(data)
json.dump({"agents": [{"id": "notes", "title": "Notes"}],
           "users": [{"id": "alice", "name": "alice", "role": "admin", "token_sha256": hashlib.sha256(A.encode()).hexdigest(), "agents": ["notes"]}]},
          open(os.path.join(data, "agents.json"), "w"))
sys.dont_write_bytecode = True  # no __pycache__ beside server.py
spec = importlib.util.spec_from_file_location("voce_server", os.path.join(PAV, "web", "server.py"))
srvmod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(srvmod)
srvmod.log = lambda msg: None
srv = srvmod.Server(("127.0.0.1", 0), srvmod.Handler)
srv.reply_token, srv.reply_from = R, {srvmod.ipaddress.ip_address("127.0.0.1")}
srv.agents = srvmod.Agents(data, KEEP)
srv.push, srv.tls = None, None
threading.Thread(target=srv.serve_forever, daemon=True).start()
hub = srv.agents.hub("notes")
alice, bob = ({"from": u, "role": r} for u, r in (("alice", "admin"), ("bob", "publisher")))


def take():
    """What a watcher does with the inbox."""
    for n in os.listdir(hub.inbox):
        os.unlink(os.path.join(hub.inbox, n))


def say(who, text, **kw):
    e = hub.say(who, text, **kw)
    take()
    return e["id"]


texts = lambda who=None: [e["text"] for e in hub.snapshot() if who is None or who in (e.get("from"), e.get("to"))]

# ---- one person writes much more than the window
q = say(alice, "la caldaia è in blocco?")
hub.reply("la guardo", q)
q2 = say(alice, "e le scadenze di gennaio?")  # nobody answers this one
spoken = say(alice, "", wav=b"RIFF")
hub.heard(spoken, "dimmi quando")
hub.said(spoken)
for i in range(3 * KEEP):
    m = say(bob, f"bob {i}")
    if i % 2:
        hub.reply(f"a bob {i}", m)
check("another's flood: alice's questions, spoken one too, and the reply she got are all there",
      texts("alice") == ["la caldaia è in blocco?", "la guardo", "e le scadenze di gennaio?", "dimmi quando"], texts("alice"))
check("bob keeps his newest: the ones answered with their replies, the ones that wait",
      texts("bob")[-2:] == [f"bob {3 * KEEP - 1}", f"a bob {3 * KEEP - 1}"]
      and [t for t in texts("bob") if t.startswith("a bob")] == [f"a bob {i}" for i in range(3 * KEEP - KEEP + 1, 3 * KEEP, 2)]
      and [t for t in texts("bob") if int(t.split()[-1]) % 2 == 0] == [f"bob {i}" for i in range(KEEP + 2, 3 * KEEP, 2)], texts("bob"))
times = [e["time"] for e in hub.snapshot()]
check("in the order they came", times == sorted(times) and texts()[0] == "la caldaia è in blocco?")
for i in range(3 * KEEP):
    hub.reply(f"novità {i}", None)
check("the session's own news push nobody's out, and have a window too",
      "la caldaia è in blocco?" in texts("alice") and [t for t in texts() if t.startswith("novità")] == [f"novità {i}" for i in range(2 * KEEP, 3 * KEEP)])
check("the same after a restart", srvmod.Hub(hub.data, KEEP).snapshot() == hub.snapshot())

# ---- one person's own: a question that waits outlives the talk that goes on after it
q3 = say(alice, "una domanda rimasta lì")
for i in range(3 * KEEP):
    hub.reply(f"a alice {i}", say(alice, f"alice {i}"))
check("her own talk goes on: the question without an answer stays", "una domanda rimasta lì" in texts("alice"), texts("alice"))
check("… what was answered long ago goes", "la caldaia è in blocco?" not in texts() and f"a alice {3 * KEEP - 1}" in texts())
for i in range(3 * KEEP):  # a noise: a spoken message nothing was understood of
    n = say(alice, "", wav=b"RIFF")
    hub.heard(n, "")
    hub.said(n)
check("noises are no questions: they push none out", "una domanda rimasta lì" in texts("alice"))
hub.reply("eccola", q3)
check("answered late: it stays as long as its answer", texts("alice")[-1] == "eccola"
      and [e["answered"] for e in hub.snapshot() if e["id"] == q3] == [True])

# ---- a history from before: no `to`
old = os.path.join(tmp, "old")
os.makedirs(old)
json.dump([{"id": f"{i:08x}", "time": "2026-12-01T00:00:00Z", "who": "claude" if i % 2 else "user", "text": str(i),
            **({"re": f"{i - 1:08x}"} if i % 2 else {"from": "alice", "answered": True})} for i in range(KEEP)], open(os.path.join(old, "history.json"), "w"))
o = srvmod.Hub(old, KEEP)
o.reply("nuova", None)
check("a history from before is read as it is, nothing lost", [e["text"] for e in o.snapshot()] == [str(i) for i in range(KEEP)] + ["nuova"])


# ---- a file cut short (the power went): set aside, and the agent's page opens
def broken(name, content):
    """A hub, or the server's list of agents, on a folder where `name` is broken: (it, or what it raised; what is set aside)."""
    d = os.path.join(tmp, f"broken-{name}-{len(content)}")
    os.makedirs(d)
    with open(os.path.join(d, name), "wb") as f:
        f.write(content)
    try:
        h = srvmod.Agents(d, KEEP) if name == "read.json" else srvmod.Hub(d, KEEP)
    except Exception as e:
        return repr(e), []
    return h, [open(os.path.join(d, n), "rb").read() for n in os.listdir(d) if n.startswith(f"{name}.broken-")]


for name in ("history.json", "push.json", "speak.json", "notify.json", "dialogs.json", "read.json"):
    for content in (b"", b'[{"id": "0000', b"\0" * 64, b"null"):
        h, aside = broken(name, content)
        if isinstance(h, str) or aside != [content]:
            check(f"{name}, {content[:16]!r}: starts, the file set aside", False, (h, aside))
            break
    else:
        check(f"{name} empty, cut, zeroed or null: starts, the file set aside", True)
h, _ = broken("history.json", b"[")
h.say(alice, "dopo")
check("… and the history goes on from there", [e["text"] for e in json.load(open(h.history_file))] == ["dopo"])
synced, real = [], os.fsync
os.fsync = lambda fd: (synced.append(os.readlink(f"/proc/self/fd/{fd}")), real(fd))
h.say(alice, "ancora")
os.fsync = real
check("what is saved is on the disk before it takes the name", any(p.endswith("/.tmp-history.json") for p in synced), synced)


# ---- api/history, compressed for who asks it
def history(**headers):
    c = http.client.HTTPConnection("127.0.0.1", srv.server_address[1], timeout=20)
    c.request("GET", "/a/notes/api/history", headers={"Cookie": f"voce_notes={A}", **headers})
    r = c.getresponse()
    return r.status, r.getheader("Content-Encoding"), r.read()


plain, packed = history(), history(**{"Accept-Encoding": "gzip, deflate, br"})
check("api/history: compressed for a page, the same words", packed[1] == "gzip" and plain[1] is None
      and packed[1] and json.loads(gzip.decompress(packed[2])) == json.loads(plain[2]) and len(packed[2]) < len(plain[2]) / 3,
      (packed[:2], plain[:2], len(packed[2]), len(plain[2])))

srv.shutdown()
print(f"{ok}/{ok + fail}")
if not fail:
    shutil.rmtree(tmp)
else:
    print("kept", tmp)
sys.exit(1 if fail else 0)
