# The permissions sheet (.claude/settings.local.json, an admin's page) and a permission request's card in real Chromium
# layout: a throwaway server.py (plain HTTP on localhost, scratch data, the file and a request posted as the watcher
# would, fake rules), at 375 and 393 px (an iPhone's), a visual viewport faked as an iPhone's for the keyboard (as
# chr-keyboard.py). Checked: only the sheet shows, nothing wider than the screen, the list scrolls and stays where it was
# under a tap; the rule editor (one, in the sheet and on the card) is as wide as the block it replaces, as tall as its
# text, never scrolls sideways, grows with a long rule, stays over the keyboard; «+ aggiungi» opens it on a new item at
# the end of the list; no page errors. Screenshots in <out dir>.
# The rules' verdicts come from claude-tgbot's ccrules.py through the server: VOCE_TGBOT must name its checkout.
# usage: VOCE_TGBOT=<claude-tgbot dir> python3 chr-settings.py <web dir> <out dir>   (Playwright for Python, with its
# Chromium; e.g. the gastone-browser image: docker run --rm --user 1000:1000 --network host -e HOME=/tmp -e VOCE_TGBOT=/tgbot
# -v <claude-tgbot>:/tgbot:ro -v <web>:/w:ro -v <out>:/o --entrypoint python3 <image> /w/test/chr-settings.py /w /o)
import hashlib, json, os, socket, subprocess, sys, tempfile, time, urllib.request
from playwright.sync_api import sync_playwright
WEB, OUT = sys.argv[1:3]
if not os.path.isfile(os.path.join(os.environ.get("VOCE_TGBOT") or "/nonexistent", "ccrules.py")):
    sys.exit("chr-settings.py: set VOCE_TGBOT to the claude-tgbot checkout (its ccrules.py judges the rules)")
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
post("perms", {"pending": [{"id": "1" * 16, "tool": "Bash", "agent": "proj", "what": "git push origin main --force-with-lease",
                            "desc": "push the branch", "rules": ["Bash(git push origin main --force-with-lease)"], "kind": "dialog",
                            "at": int(time.time()), "until": int(time.time()) + 3600}], "done": []})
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
# the editor open (the first one in `root`): its textarea against the block it is in, its text, its «salva»
EDITOR = """(root) => { const t = document.querySelector(root + ' .rte textarea'), box = t.closest('.rte'), blk = box.parentElement;
  const r = (e) => e.getBoundingClientRect(), cs = getComputedStyle(box), list = document.getElementById(root === '#pbody' ? 'pbody' : 'asks');
  const save = [...box.querySelectorAll('button')].find((b) => b.textContent === 'salva');
  return { ta: r(t).width, content: r(box).width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight), blk: blk.clientWidth,
           box: r(box).width, h: r(t).height, sw: t.scrollWidth, cw: t.clientWidth, sh: t.scrollHeight, ch: t.clientHeight,
           focused: document.activeElement === t, save: [r(save).top, r(save).bottom], list: [r(list).top, r(list).bottom],
           last: blk === blk.parentElement.lastElementChild, vvb: visualViewport.offsetTop + visualViewport.height,
           wide: [...document.querySelectorAll('body *')].filter((e) => r(e).right > innerWidth + 0.5).length }; }"""
LONG = "Bash(" + "fixture-segment-" * 6 + "end *)"  # one long token: it wraps, the box grows
res = {}
with sync_playwright() as pw:
    b = pw.chromium.launch(headless=True)
    for W in (375, 393):
        ctx = b.new_context(viewport={"width": W, "height": 844}, device_scale_factor=2, color_scheme="dark", has_touch=True, is_mobile=True)
        ctx.add_init_script(FAKE)
        pg = ctx.new_page(); errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.goto(f"http://127.0.0.1:{port}/a/notes/?t={A}"); time.sleep(1.5)
        # the card's «sempre»: «modifica» puts the same editor in the rule's block
        pg.click(".ask .arule button"); time.sleep(0.3)
        res[f"{W} card"] = pg.evaluate(EDITOR, ".ask")
        pg.fill(".ask .rte textarea", LONG); time.sleep(0.2)
        res[f"{W} card long"] = pg.evaluate(EDITOR, ".ask")
        pg.screenshot(path=os.path.join(OUT, f"card-{W}.png"))
        pg.click(".ask .rte .rteb button:first-child"); time.sleep(0.2)  # annulla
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
        # «modifica» on a rule: its block becomes the editor, in place
        pg.click("#pbody .rule:nth-child(1) button.line"); time.sleep(0.2)
        pg.click("#pbody .rule:nth-child(1) .racts button:first-child"); time.sleep(0.3)
        res[f"{W} edit"] = pg.evaluate(EDITOR, "#pbody")
        pg.screenshot(path=os.path.join(OUT, f"edit-{W}.png"))
        pg.fill("#pbody .rte textarea", LONG); time.sleep(0.2)
        res[f"{W} edit long"] = pg.evaluate(EDITOR, "#pbody")
        pg.evaluate(f"() => window.__kb({K}, 0)"); time.sleep(0.4)
        res[f"{W} kbd"] = pg.evaluate(GEOM)
        res[f"{W} edit kbd"] = pg.evaluate(EDITOR, "#pbody")
        pg.screenshot(path=os.path.join(OUT, f"kbd-{W}.png"))
        pg.evaluate("() => window.__kb(0, 0)"); time.sleep(0.3)
        pg.click("#pbody .rte .rteb button:first-child"); time.sleep(0.2)  # annulla
        # «+ aggiungi»: a new item at the end of the long list, being edited, in view
        pg.click("#padd"); time.sleep(0.4)
        res[f"{W} add"] = pg.evaluate(EDITOR, "#pbody")
        pg.screenshot(path=os.path.join(OUT, f"add-{W}.png"))
        pg.click("#pbody .rte .rteb button:first-child"); time.sleep(0.2)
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
def full(e):
    """the textarea as wide as the block it replaced: the editor fills the block, the textarea the editor (its padding aside)"""
    return abs(e["ta"] - e["content"]) < 1 and abs(e["box"] - e["blk"]) < 1
def whole(e):
    """all of the text shown: no sideways scroll, no scroll inside"""
    return e["sw"] <= e["cw"] and e["sh"] <= e["ch"] + 1
for W in (375, 393):
    o, k, j = res[f"{W} open"], res[f"{W} kbd"], res[f"{W} json"]
    check(f"{W}: only the sheet shows", o["shown"] == ["perms"], o["shown"])
    check(f"{W}: nothing wider than the screen", o["scrollW"][0] <= o["scrollW"][1] and not o["wide"] and not k["wide"], [o["scrollW"], o["wide"]])
    check(f"{W}: the list scrolls, «+ aggiungi» and the save under it", o["sh"] > o["body"][1] - o["body"][0] and o["body"][1] <= o["edit"][0] <= o["edit"][1] <= o["foot"] <= o["vvb"], o)
    e, el, ek, ea = res[f"{W} edit"], res[f"{W} edit long"], res[f"{W} edit kbd"], res[f"{W} add"]
    check(f"{W}: modifica: the textarea as wide as the rule's block, the whole rule in it, focused", full(e) and whole(e) and e["focused"] and e["ta"] > W - 60, e)
    check(f"{W}: a long rule: it wraps and the textarea grows, as wide as before, no scrolling", whole(el) and el["h"] > e["h"] + 30 and abs(el["ta"] - e["ta"]) < 1 and not el["wide"], [e, el])
    check(f"{W}: keyboard up: the editor's «salva» in view over it, «+ aggiungi» and the sheet's save too", ek["save"][1] <= ek["vvb"] and ek["save"][0] >= ek["list"][0] - 1
          and ek["save"][1] <= ek["list"][1] + 1 and k["foot"] <= k["vvb"] and whole(ek), [ek, k])
    check(f"{W}: aggiungi: the editor on a new item at the end of the list, in view, as wide, focused", ea["last"] and full(ea) and ea["focused"]
          and ea["save"][1] <= ea["list"][1] + 1 and ea["save"][0] >= ea["list"][0] - 1, ea)
    c, cl = res[f"{W} card"], res[f"{W} card long"]
    check(f"{W}: the card's «sempre»: the same editor, as wide as the rule's block, focused", full(c) and whole(c) and c["focused"], c)
    check(f"{W}: the card's, with a long rule: wraps, grows, no scrolling", whole(cl) and cl["h"] > c["h"] + 30 and not cl["wide"], [c, cl])
    check(f"{W}: JSON: the text fills the room, no «+ aggiungi»", j["edit"] == [0, 0] and j["body"][1] <= j["foot"], j)
    sc = res[f"{W} scroll"]
    check(f"{W}: a tap on a rule in a scrolled list leaves it where it was, open and closed", sc[0] > 0 and sc[0] == sc[1] == sc[2], sc)
    check(f"{W}: no page errors", not res[f"{W} errs"], res[f"{W} errs"])
print(f"{ok}/{ok + fail}")
sys.exit(1 if fail else 0)
