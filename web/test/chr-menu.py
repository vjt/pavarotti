# A bubble's menu, in real Chromium layout: a throwaway server.py (plain HTTP on localhost, scratch data), replies and one
# taller than the screen, a message of one's own, and the page with a visual viewport faked as an iPhone's (as
# chr-keyboard.py). Measured: the card against the room the keyboard leaves (the body's content box) and the visual
# viewport, for taps mid screen, near the log's bottom and top, at both edges, with the keyboard up (iOS panned or not)
# and through the keyboard that the opening tap let go; a long press (a touch held) selects words and opens nothing, a
# tap then opens nothing; the closes; «rispondi» then ✕ leaves the log at its end. Writes <out>/out.json and screenshots.
# usage: python3 chr-menu.py <web dir> <out dir>   (Playwright for Python, with its Chromium)
import hashlib, json, os, socket, subprocess, sys, tempfile, time, urllib.request
from playwright.sync_api import sync_playwright

WEB, OUT = sys.argv[1:3]
A, R = "a" * 40, "r" * 40
W, H, K = 390, 844, 336  # an iPhone's screen and its keyboard, CSS px
data = tempfile.mkdtemp(prefix="voce-menu-")
json.dump({"agents": [{"id": "notes", "title": "Notes"}],
           "users": [{"id": "alice", "name": "alice", "role": "admin", "token_sha256": hashlib.sha256(A.encode()).hexdigest(), "agents": ["notes"]}]},
          open(os.path.join(data, "agents.json"), "w"))
os.makedirs(os.path.join(data, "notes"))
s = socket.socket(); s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]; s.close()
env = dict(os.environ, VOCE_REPLY_TOKEN=R, VOCE_DATA=data, VOCE_PORT=str(port), VOCE_CERT="")
srv = subprocess.Popen([sys.executable, os.path.join(WEB, "server.py")], env=env, stderr=open(os.path.join(OUT, "srv.log"), "w"))
time.sleep(1.5)
def reply(text):
    urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{port}/a/notes/api/reply", json.dumps({"text": text}).encode(),
                           {"Content-Type": "application/json", "Authorization": "Bearer " + R}))
for i in range(6):
    reply(f"risposta {i}: " + "parole di una risposta abbastanza lunga da andare a capo. " * 2)
reply("la risposta lunga: " + "una frase dopo l'altra, più alta dello schermo intero del telefono. " * 40)

FAKE = """(() => {
  let k = 0, pan = 0;
  const vv = new EventTarget();
  Object.defineProperties(vv, { width: { get: () => innerWidth }, height: { get: () => innerHeight - k }, offsetLeft: { value: 0 },
    offsetTop: { get: () => pan }, pageLeft: { value: 0 }, pageTop: { get: () => pan }, scale: { value: 1 } });
  Object.defineProperty(window, "visualViewport", { value: vv, configurable: true });
  window.__kb = (kk, p) => { k = kk; pan = p; vv.dispatchEvent(new Event("resize")); vv.dispatchEvent(new Event("scroll")); };
  navigator.share = () => Promise.resolve();  // a phone's share sheet: «condividi» in the menu, three lines as on the iPhone
})()"""
# the card, the room (the body's content box, less the 8 px edge), the visual viewport, the log; client px
GEOM = """() => {
  const m = document.getElementById('menu'), b = document.body.getBoundingClientRect(), cs = getComputedStyle(document.body);
  const r = m.getBoundingClientRect(), vv = visualViewport, log = document.getElementById('log'), lr = log.getBoundingClientRect();
  const last = [...document.querySelectorAll('#log .msg')].pop().getBoundingClientRect();
  return { open: !m.hidden, labels: [...m.querySelectorAll('button')].map((x) => x.textContent).join('|'),
           card: [r.left, r.top, r.right, r.bottom].map(Math.round),
           room: [b.left + 8, b.top + parseFloat(cs.paddingTop) + 8, b.right - 8, b.bottom - parseFloat(cs.paddingBottom) - 8].map(Math.round),
           // the messages' part of the log: down to the bar's top (the bar is the log's last part, held at its bottom)
           vv: [vv.offsetTop, vv.offsetTop + vv.height], log: [Math.round(lr.top), Math.round(Math.min(lr.bottom, document.querySelector('footer').getBoundingClientRect().top))],
           picked: document.querySelectorAll('.picked').length, focus: document.activeElement.id || document.activeElement.tagName,
           sel: getSelection().toString().length, lastBottom: Math.round(last.bottom), logEnd: Math.round(log.scrollHeight - log.scrollTop - log.clientHeight),
           scrollW: [document.documentElement.scrollWidth, innerWidth], shadow: getComputedStyle(m).boxShadow !== 'none',
           userSelect: getComputedStyle(document.querySelector('#log .msg > span')).userSelect };
}"""

def inside(g):
    c, r, v = g["card"], g["room"], g["vv"]
    return (g["open"] and c[0] >= r[0] and c[1] >= r[1] and c[2] <= r[2] and c[3] <= r[3] and c[1] >= v[0] and c[3] <= v[1]
            and g["scrollW"][0] <= g["scrollW"][1])

res, ok = {}, True
with sync_playwright() as pw:
    b = pw.chromium.launch(headless=True)
    ctx = b.new_context(viewport={"width": W, "height": H}, device_scale_factor=2, color_scheme="dark", has_touch=True, is_mobile=True)
    ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=f"http://127.0.0.1:{port}")
    ctx.add_init_script(FAKE)
    pg = ctx.new_page()
    errs, traces = [], []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.on("request", lambda q: traces.append(json.loads(q.post_data)["ev"].split(" ", 1)[1]) if q.url.endswith("/api/trace") else None)
    cdp = ctx.new_cdp_session(pg)
    try:
        cdp.send("Emulation.setSafeAreaInsetsOverride", {"insets": {"top": 47, "bottom": 34}})
        res["insets"] = "emulated 47/34"
    except Exception as e:
        res["insets"] = f"not emulated: {str(e)[:80]}"
    pg.goto(f"http://127.0.0.1:{port}/a/notes/?t={A}")
    pg.wait_for_timeout(1200)
    # a message of one's own (a bubble on the right), then the long reply after it, at the log's end
    pg.fill("#text", "una mia, per il bordo destro")
    pg.click("#send")
    pg.wait_for_timeout(500)
    reply("la risposta lunga dopo: " + "una frase dopo l'altra, più alta dello schermo intero del telefono. " * 40)
    pg.wait_for_timeout(800)
    pg.evaluate("() => document.activeElement.blur()")

    def g():
        return pg.evaluate(GEOM)
    def esc():
        pg.keyboard.press("Escape")
        pg.wait_for_timeout(80)
    # a tap, then long enough before the next that Chromium never counts two at one place as a double (a reply) or
    # triple click (a paragraph selected)
    def tap(x, y):
        pg.touchscreen.tap(x, y)
        pg.wait_for_timeout(650)
    def rec(name, want=inside, shot=False, clip_top=0, clip_h=H):
        global ok
        v = g()
        v["traces"] = [t for t in traces if t.startswith(("pop", "sel"))][-3:]
        v["ok"] = bool(want(v))
        ok = ok and v["ok"]
        res[name] = v
        if shot:
            pg.screenshot(path=os.path.join(OUT, f"{name}.png"), clip={"x": 0, "y": clip_top, "width": W, "height": clip_h})
        return v
    longest = "#log .msg:nth-last-child(2) > span"  # the last message: the bar (footer) is the log's last child
    def box(sel):
        return pg.query_selector(sel).bounding_box()

    # the long reply fills the log: taps on it mid screen, near the log's bottom and top, at the left edge
    lg = g()["log"]
    tap(200, 420)
    rec("mid", shot=True)
    esc()
    # the long reply over the log's bottom too (scrolled up a little): a tap there has no room under, the card goes over
    pg.evaluate("() => { document.getElementById('log').scrollTop -= 300; }"); pg.wait_for_timeout(200)
    tap(200, lg[1] - 4)
    rec("bottom-flip", lambda v: inside(v) and v["card"][3] <= lg[1] - 4 and "flip=1" in v["traces"][-1], shot=True)
    esc()
    tap(200, lg[0] + 4)
    rec("top", lambda v: inside(v) and v["card"][1] >= lg[0] + 4)
    esc()
    tap(30, 420)
    rec("left-edge", lambda v: inside(v) and v["card"][0] == v["room"][0])
    esc()
    # one's own bubble, on the right: scroll it into view, tap near its right end
    pg.evaluate("() => { const m = [...document.querySelectorAll('#log .msg.user')].pop(); m.scrollIntoView({ block: 'center' }); }")
    pg.wait_for_timeout(200)
    u = box("#log .msg.user > span")
    tap(u["x"] + u["width"] - 3, u["y"] + u["height"] / 2)
    rec("right-edge", lambda v: inside(v) and v["card"][2] == v["room"][2], shot=True)
    # a wheel over the log closes it; Escape too
    pg.mouse.move(200, 400); pg.mouse.wheel(0, 120); pg.wait_for_timeout(200)
    rec("wheel-closes", lambda v: not v["open"] and v["picked"] == 0)
    pg.evaluate("() => { const l = document.getElementById('log'); l.scrollTop = l.scrollHeight; }")
    pg.wait_for_timeout(200)
    tap(200, 420)
    was = g()["open"]
    pg.keyboard.press("Escape"); pg.wait_for_timeout(80)
    rec("esc-closes", lambda v: was and not v["open"])
    # a finger dragging the log: closes (its pointerdown)
    tap(200, 420)
    was = g()["open"]
    cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": 100, "y": 500}]})
    for dy in (20, 60, 120):
        cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": 100, "y": 500 - dy}]})
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    pg.wait_for_timeout(200)
    rec("drag-closes", lambda v: was and not v["open"] and v["focus"] != "text")
    pg.evaluate("() => { const l = document.getElementById('log'); l.scrollTop = l.scrollHeight; }")
    pg.wait_for_timeout(200)

    # «copia»: the whole words on the clipboard, ✓
    tap(200, 420)
    pg.tap("#menu button:has-text('copia')"); pg.wait_for_timeout(150)
    res["copy"] = {"clip": len(pg.evaluate("() => navigator.clipboard.readText()")), "done": g()["labels"]}
    pg.wait_for_timeout(1400)
    res["copy"]["closed"] = not g()["open"]
    ok = ok and res["copy"]["clip"] > 2000 and "copiato ✓" in res["copy"]["done"] and res["copy"]["closed"]

    # a long press on the words, two ways (a touch held 1.2 s; Chromium's own synthesized long tap): measured only, what
    # this Chromium does with it is not what iOS does (iOS sends no click after its long press)
    lp = {}
    cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": 150, "y": 420}]})
    pg.wait_for_timeout(1200)
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    pg.wait_for_timeout(300)
    v = g(); lp["held"] = {"sel": v["sel"], "menu": v["open"]}
    esc(); pg.evaluate("() => getSelection().removeAllRanges()"); pg.wait_for_timeout(600)
    try:
        cdp.send("Input.synthesizeTapGesture", {"x": 150, "y": 420, "duration": 1200, "tapCount": 1, "gestureSourceType": "touch"})
        pg.wait_for_timeout(300)
        v = g(); lp["synthesized"] = {"sel": v["sel"], "menu": v["open"]}
    except Exception as e:
        lp["synthesized"] = str(e)[:80]
    lp["userSelect"] = v["userSelect"]
    res["long-press"] = lp
    esc(); pg.evaluate("() => getSelection().removeAllRanges()"); pg.wait_for_timeout(600)
    # words selected (what a long press leaves): a tap opens nothing (pop sel); with nothing selected the next one opens
    pg.evaluate("() => { const r = document.createRange(), t = document.querySelector('#log .msg:nth-last-child(2) > span').firstChild;"
                " r.setStart(t, 10); r.setEnd(t, 30); getSelection().removeAllRanges(); getSelection().addRange(r); }")
    pg.wait_for_timeout(100)
    tap(150, 420)
    rec("tap-on-selection", lambda v: not v["open"] and "pop sel" in v["traces"])
    pg.evaluate("() => getSelection().removeAllRanges()")
    tap(150, 420)
    rec("tap-after", inside)
    esc()

    # the keyboard up (iOS panned by all of it, or not at all): typing, a tap on the words opens the card in the room over
    # the keyboard; Chromium takes the focus from the box on that tap, so the keyboard would go: it goes, and the card
    # follows its bubble into the whole screen
    for pan in (0, K):
        pg.tap("#text"); pg.wait_for_timeout(100)
        pg.evaluate(f"() => window.__kb({K}, {pan})"); pg.wait_for_timeout(250)
        lg = g()["log"]
        y = (lg[0] + lg[1]) // 2
        tap(200, y)
        up = rec(f"kbd-up-pan{pan}", lambda v: inside(v) and v["focus"] != "text", shot=True, clip_top=pan, clip_h=H - K)
        pg.evaluate("() => window.__kb(0, 0)"); pg.wait_for_timeout(300)
        rec(f"kbd-dropped-pan{pan}", lambda v: inside(v) and any(t.startswith("pop follow kbd") for t in v["traces"]), shot=True)
        esc()
        pg.evaluate("() => { const l = document.getElementById('log'); l.scrollTop = l.scrollHeight; }")
        pg.wait_for_timeout(150)
    # open, then the keyboard comes (a focus from the page): closes
    tap(200, 420)
    pg.evaluate(f"() => {{ document.getElementById('text').focus(); window.__kb({K}, 0); }}"); pg.wait_for_timeout(250)
    rec("kbd-comes-closes", lambda v: not v["open"] and any(t == "pop close kbd" for t in v["traces"]))
    pg.evaluate("() => { document.activeElement.blur(); window.__kb(0, 0); }"); pg.wait_for_timeout(250)

    # «rispondi» from the menu, then ✕ of the reply bar: the log at its end (the old row left it 30 px short)
    pg.evaluate("() => { const l = document.getElementById('log'); l.scrollTop = l.scrollHeight; }")
    pg.wait_for_timeout(200)
    tap(200, 420)
    pg.tap("#menu button:has-text('rispondi')"); pg.wait_for_timeout(200)
    pg.tap("#unreply"); pg.wait_for_timeout(300)
    rec("rispondi-unreply-end", lambda v: not v["open"] and v["logEnd"] <= 1 and v["lastBottom"] <= v["log"][1])

    res["errors"], res["traces"] = errs, [t for t in traces if t.startswith(("pop", "sel"))]
    ok = ok and not errs
    b.close()
srv.terminate()
res["ok"] = ok
json.dump(res, open(os.path.join(OUT, "out.json"), "w"), indent=1)
for k, v in res.items():
    if isinstance(v, dict) and "card" in v:
        print(f"{'ok  ' if v['ok'] else 'FAIL'} {k}: open={v['open']} card={v['card']} room={v['room']} vv={v['vv']} log={v['log']} sel={v['sel']} focus={v['focus']} {v['traces'][-1:] }")
print("copy:", res["copy"])
print("long press:", res["long-press"])
print("insets:", res["insets"], "errors:", res["errors"])
print("traces:", *res["traces"], sep="\n  ")
print("ALL OK" if ok else "NOT ALL OK")
