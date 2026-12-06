# The permissions sheet (.claude/settings.local.json, an admin's page) in real Chromium layout: a throwaway server.py (plain
# HTTP on localhost, scratch data, the file posted as the watcher would, fake rules), at 375 and 390 px, a visual viewport
# faked as an iPhone's for the keyboard (as chr-keyboard.py). Checked: only the sheet shows, nothing wider than the screen,
# the list scrolls, with the keyboard up the builder and «salva» stay over it; no page errors. Screenshots in <out dir>.
# usage: python3 chr-settings.py <web dir> <out dir>   (Playwright for Python, with its Chromium; e.g. the gastone-browser
# image: docker run --rm --user 1000:1000 --network host -e HOME=/tmp -v <web>:/w:ro -v <out>:/o --entrypoint python3 <image>
# /w/test/chr-settings.py /w /o)
import hashlib, json, os, socket, subprocess, sys, tempfile, time, urllib.request
from playwright.sync_api import sync_playwright
WEB, OUT = sys.argv[1:3]
A, R = "a" * 40, "r" * 40
K = 336
data = tempfile.mkdtemp(prefix="voce-perm-")
json.dump({"agents": [{"id": "notes", "title": "Notes"}],
           "users": [{"id": "alice", "name": "alice", "role": "admin", "token_sha256": hashlib.sha256(A.encode()).hexdigest(), "agents": ["notes"]}]},
          open(os.path.join(data, "agents.json"), "w"))
os.makedirs(os.path.join(data, "notes"))
s = socket.socket(); s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]; s.close()
srv = subprocess.Popen([sys.executable, os.path.join(WEB, "server.py")], env=dict(os.environ, VOCE_REPLY_TOKEN=R, VOCE_DATA=data, VOCE_PORT=str(port), VOCE_CERT=""),
                       stderr=open(os.path.join(OUT, "srv.log"), "w"))
time.sleep(1.5)
def post(path, obj):
    urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{port}/a/notes/api/{path}", json.dumps(obj).encode(),
                           {"Content-Type": "application/json", "Authorization": "Bearer " + R}))
rules = [f"Bash(fixture-command-{i} --with-a-rather-long-argument-list:*)" for i in range(25)] + ["Read(//scratch/a/very/long/path/that/keeps/going/**)",
         "mcp__fixture_server__fixture_tool_with_long_name", "WebFetch(domain:fixture.example.org)", "bash(lower)", "Bash(git * status)"]
text = json.dumps({"permissions": {"allow": rules, "deny": ["Bash(rm:*)"]}, "hooks": {}}, indent=2) + "\n"
post("state", {"used": 1000, "window": 1000000, "model": "claude-opus-5-5", "busy": False})
post("settings-file", {"path": "/scratch/proj/.claude/settings.local.json", "exists": True, "hash": hashlib.sha256(text.encode()).hexdigest(),
                       "size": len(text), "mtime_ns": 1, "text": text, "problem": None,
                       "backups": [{"name": "20261206T120000-aaaaaaaaaaaa.json", "time": "2026-12-06T12:00:00Z", "size": 900, "hash": "4" * 64}]})
FAKE = """(() => { let k = 0, pan = 0; const vv = new EventTarget();
  Object.defineProperties(vv, { width: { get: () => innerWidth }, height: { get: () => innerHeight - k }, offsetLeft: { value: 0 },
    offsetTop: { get: () => pan }, pageLeft: { value: 0 }, pageTop: { get: () => pan }, scale: { value: 1 } });
  Object.defineProperty(window, "visualViewport", { value: vv, configurable: true });
  window.__kb = (kk, p) => { k = kk; pan = p; vv.dispatchEvent(new Event("resize")); vv.dispatchEvent(new Event("scroll")); }; })()"""
GEOM = """() => { const r = (s) => document.querySelector(s).getBoundingClientRect();
  return { shown: [...document.body.children].filter(e => getComputedStyle(e).display !== 'none').map(e => e.id || e.tagName), scrollW: [document.documentElement.scrollWidth, innerWidth], head: r('#phead').top, tabs: r('#ptabs').bottom, edit: [r('#pedit').top, r('#pedit').bottom],
           foot: r('#pfoot').bottom, body: [r('#pbody').top, r('#pbody').bottom], sh: document.getElementById('pbody').scrollHeight,
           vvb: visualViewport.offsetTop + visualViewport.height, header: getComputedStyle(document.querySelector('header')).display,
           wide: [...document.querySelectorAll('#perms *')].filter(e => e.getBoundingClientRect().right > innerWidth + 0.5).map(e => e.id || e.className || e.tagName).slice(0, 5) }; }"""
res = {}
with sync_playwright() as pw:
    b = pw.chromium.launch(headless=True)
    for W in (375, 390):
        ctx = b.new_context(viewport={"width": W, "height": 844}, device_scale_factor=2, color_scheme="dark", has_touch=True, is_mobile=True)
        ctx.add_init_script(FAKE)
        pg = ctx.new_page(); errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.goto(f"http://127.0.0.1:{port}/a/notes/?t={A}"); time.sleep(1.5)
        pg.click("#session"); time.sleep(0.3)
        pg.screenshot(path=os.path.join(OUT, f"pop-{W}.png"))
        pg.click("#pop button.perm"); time.sleep(0.8)
        res[f"{W} open"] = pg.evaluate(GEOM)
        # a tap on a rule in a scrolled list: the list stays where it is (it went back to its top when it was rebuilt)
        pg.evaluate("() => { document.getElementById('pbody').scrollTop = 900; }"); time.sleep(0.3)
        top0 = pg.evaluate("() => document.getElementById('pbody').scrollTop")
        # a pointer's tap where a rule is on screen (Playwright's click() would scroll its target into view first)
        xy = pg.evaluate("""() => { const b = document.getElementById('pbody').getBoundingClientRect();
          const r = [...document.querySelectorAll('#pbody .rule .line')].map((e) => e.getBoundingClientRect())
            .find((r) => r.top > b.top + 40 && r.bottom < b.bottom - 40); return [r.left + 30, r.top + r.height / 2]; }""")
        pg.mouse.click(*xy); time.sleep(0.3)
        top1 = pg.evaluate("() => document.getElementById('pbody').scrollTop")
        pg.mouse.click(*xy); time.sleep(0.3)
        res[f"{W} scroll"] = [top0, top1, pg.evaluate("() => document.getElementById('pbody').scrollTop")]
        pg.evaluate("() => { document.getElementById('pbody').scrollTop = 0; }"); time.sleep(0.2)
        pg.screenshot(path=os.path.join(OUT, f"open-{W}.png"))
        pg.click("#pbody .rule:nth-child(29) button.line"); time.sleep(0.2)
        pg.screenshot(path=os.path.join(OUT, f"sel-{W}.png"))
        pg.tap("#ppat"); pg.fill("#ppat", "git log *"); time.sleep(0.2)
        pg.evaluate(f"() => window.__kb({K}, 0)"); time.sleep(0.4)
        res[f"{W} kbd"] = pg.evaluate(GEOM)
        pg.screenshot(path=os.path.join(OUT, f"kbd-{W}.png"))
        pg.evaluate("() => window.__kb(0, 0)"); time.sleep(0.3)
        pg.click("#pedit button.go"); time.sleep(0.2)
        pg.click("#ptabs button:nth-child(5)"); time.sleep(0.3)
        res[f"{W} json"] = pg.evaluate(GEOM)
        pg.screenshot(path=os.path.join(OUT, f"json-{W}.png"))
        pg.click("#ptabs button:nth-child(6)"); time.sleep(0.3)
        pg.screenshot(path=os.path.join(OUT, f"ver-{W}.png"))
        res[f"{W} errs"] = errs
        ctx.close()
    b.close()
srv.terminate()
json.dump(res, open(os.path.join(OUT, "out.json"), "w"), indent=1)
ok = fail = 0
def check(name, cond, extra=""):
    global ok, fail
    ok += bool(cond); fail += not cond
    print(f"{'ok  ' if cond else 'FAIL'} {name}{'' if cond else '  ' + json.dumps(extra)}")
for W in (375, 390):
    o, k, j = res[f"{W} open"], res[f"{W} kbd"], res[f"{W} json"]
    check(f"{W}: only the sheet shows", o["shown"] == ["perms"], o["shown"])
    check(f"{W}: nothing wider than the screen", o["scrollW"][0] <= o["scrollW"][1] and not o["wide"] and not k["wide"], [o["scrollW"], o["wide"]])
    check(f"{W}: the list scrolls, the builder and the save under it", o["sh"] > o["body"][1] - o["body"][0] and o["body"][1] <= o["edit"][0] <= o["edit"][1] <= o["foot"] <= o["vvb"], o)
    check(f"{W}: keyboard up: the builder and «salva» over it, the list shorter", k["foot"] <= k["vvb"] and k["edit"][1] <= k["vvb"] and k["body"][1] - k["body"][0] > 40, k)
    check(f"{W}: JSON: the text fills the room, no builder", j["edit"] == [0, 0] and j["body"][1] <= j["foot"], j)
    sc = res[f"{W} scroll"]
    check(f"{W}: a tap on a rule in a scrolled list leaves it where it was, open and closed", sc[0] > 0 and sc[0] == sc[1] == sc[2], sc)
    check(f"{W}: no page errors", not res[f"{W} errs"], res[f"{W} errs"])
print(f"{ok}/{ok + fail}")
sys.exit(1 if fail else 0)
