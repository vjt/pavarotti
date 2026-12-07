# The keyboard, in real Chromium layout: a throwaway server.py (plain HTTP on localhost, scratch data) and the page with a
# visual viewport faked as an iPhone's (Chromium on a desktop has no on-screen keyboard to raise): the box focused by a
# tap, by «rispondi», by the swipe, then the visual viewport shrunk by the keyboard and panned as iOS may (all of it, or
# not at all). Measured: the box's bottom against the visual viewport's bottom, the header's top against its top, the
# last message against the log's bottom. Then, while typing, a tap on the clip and on ✕ of the reply bar: the box keeps
# the focus. Writes <out>/out.json and a screenshot of the visible part of each case.
# usage: python3 chr-keyboard.py <web dir> <out dir>   (Playwright for Python, with its Chromium)
import hashlib, json, os, socket, subprocess, sys, tempfile, time, urllib.request
from playwright.sync_api import sync_playwright

WEB, OUT = sys.argv[1:3]
A, R = "a" * 40, "r" * 40
W, H, K = 390, 844, 336  # an iPhone's screen and its keyboard, CSS px
data = tempfile.mkdtemp(prefix="voce-kbd-")
json.dump({"agents": [{"id": "notes", "title": "Notes"}],
           "users": [{"id": "alice", "name": "alice", "role": "admin", "token_sha256": hashlib.sha256(A.encode()).hexdigest(), "agents": ["notes"]}]},
          open(os.path.join(data, "agents.json"), "w"))
os.makedirs(os.path.join(data, "notes"))
s = socket.socket(); s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]; s.close()
env = dict(os.environ, VOCE_REPLY_TOKEN=R, VOCE_DATA=data, VOCE_PORT=str(port), VOCE_CERT="")
srv = subprocess.Popen([sys.executable, os.path.join(WEB, "server.py")], env=env, stderr=open(os.path.join(OUT, "srv.log"), "w"))
time.sleep(1.5)
for i in range(12):  # more than a screen of replies: the log scrolls, and must stay at its end
    urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{port}/a/notes/api/reply",
                           json.dumps({"text": f"risposta {i}: " + "parole di una risposta abbastanza lunga da andare a capo. " * 2}).encode(),
                           {"Content-Type": "application/json", "Authorization": "Bearer " + R}))

# the visual viewport: K px of keyboard under it, panned by `pan` over the page; the page's own EventTarget
FAKE = """(() => {
  let k = 0, pan = 0;
  const vv = new EventTarget();
  Object.defineProperties(vv, { width: { get: () => innerWidth }, height: { get: () => innerHeight - k }, offsetLeft: { value: 0 },
    offsetTop: { get: () => pan }, pageLeft: { value: 0 }, pageTop: { get: () => pan }, scale: { value: 1 } });
  Object.defineProperty(window, "visualViewport", { value: vv, configurable: true });
  window.__kb = (kk, p) => { k = kk; pan = p; vv.dispatchEvent(new Event("resize")); vv.dispatchEvent(new Event("scroll")); };
})()"""
GEOM = """() => {
  const r = (s) => document.querySelector(s).getBoundingClientRect(), vv = visualViewport, log = document.getElementById('log');
  const last = [...document.querySelectorAll('#log .msg')].pop().getBoundingClientRect(), cs = getComputedStyle(document.documentElement);
  const rp = document.getElementById('reply');
  return { vvTop: vv.offsetTop, vvBottom: vv.offsetTop + vv.height, headerTop: r('header').top, boxTop: r('#type').top, boxBottom: r('#type').bottom,
           reply: rp.hidden ? null : [r('#reply').top, r('#reply').bottom], logTop: r('#log').top, logBottom: r('#log').bottom,
           lastBottom: Math.round(last.bottom), logEnd: Math.round(log.scrollHeight - log.scrollTop - log.clientHeight),
           focus: document.activeElement.id, htmlTop: cs.top, htmlHeight: cs.height, padBottom: getComputedStyle(document.body).paddingBottom,
           scrollW: [document.documentElement.scrollWidth, innerWidth] };
}"""

def inside(g):
    return (g["boxBottom"] <= g["vvBottom"] and g["boxTop"] >= g["vvTop"] and g["headerTop"] >= g["vvTop"]
            and g["lastBottom"] <= g["logBottom"] and g["logEnd"] <= 1 and g["scrollW"][0] <= g["scrollW"][1])

res, ok = {}, True
with sync_playwright() as pw:
    b = pw.chromium.launch(headless=True)
    ctx = b.new_context(viewport={"width": W, "height": H}, device_scale_factor=2, color_scheme="dark", has_touch=True, is_mobile=True)
    ctx.add_init_script(FAKE)
    pg = ctx.new_page()
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    traces = []
    pg.on("request", lambda q: traces.append(json.loads(q.post_data)["ev"].split(" ", 1)[1]) if q.url.endswith("/api/trace") else None)
    cdp = ctx.new_cdp_session(pg)
    try:  # the home indicator's inset, where this Chromium can emulate it
        cdp.send("Emulation.setSafeAreaInsetsOverride", {"insets": {"top": 47, "bottom": 34}})
        res["insets"] = "emulated 47/34"
    except Exception as e:
        res["insets"] = f"not emulated: {str(e)[:80]}"
    pg.goto(f"http://127.0.0.1:{port}/a/notes/?t={A}")
    pg.wait_for_timeout(1200)

    def case(name, focus, pan):
        global ok
        pg.evaluate("() => { document.activeElement.blur(); document.getElementById('unreply').click(); window.__kb(0, 0); }")
        pg.wait_for_timeout(150)
        rest = pg.evaluate(GEOM)
        focus()
        pg.wait_for_timeout(150)
        focused = pg.evaluate("() => document.activeElement.id")
        pg.evaluate(f"() => window.__kb({K}, {pan})")
        pg.wait_for_timeout(250)
        g = pg.evaluate(GEOM)
        g["inside"] = inside(g) and focused == "text"
        ok = ok and g["inside"]
        res[name] = {"rest": rest, "focused": focused, "up": g}
        pg.screenshot(path=os.path.join(OUT, f"{name}.png"), clip={"x": 0, "y": pan, "width": W, "height": H - K})

    def swipe():  # the second last message (the bar, footer, is the log's last child)
        el = pg.query_selector("#log .msg:nth-last-child(3)").bounding_box()
        x, y = el["x"] + 30, el["y"] + el["height"] / 2
        cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": x, "y": y}]})
        for dx in (20, 50, 90):
            cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": x + dx, "y": y + 2}]})
        cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})

    def rispondi():
        pg.tap("#log .msg:nth-last-child(3) > span")
        pg.tap("#menu button:has-text('rispondi')")

    case("tap-pan-full", lambda: pg.tap("#text"), K)
    case("tap-pan-none", lambda: pg.tap("#text"), 0)
    case("rispondi-pan-none", rispondi, 0)
    case("rispondi-pan-half", rispondi, K // 2)
    case("swipe-pan-none", swipe, 0)
    # while typing, a tap on the clip (its picker opens, Chromium's here) and on ✕ of the reply bar: the box keeps the focus
    swipe()
    pg.evaluate(f"() => window.__kb({K}, 0)")
    pg.wait_for_timeout(150)
    with pg.expect_file_chooser(timeout=3000) as fc:
        pg.tap("#pick")
    clip = {"chooser": bool(fc.value), "focus": pg.evaluate("() => document.activeElement.id")}
    pg.tap("#unreply")
    pg.wait_for_timeout(300)
    clip["unreply"] = pg.evaluate("() => [document.activeElement.id, document.getElementById('reply').hidden]")
    clip["up"] = pg.evaluate(GEOM)
    clip["inside"] = clip["focus"] == "text" and clip["unreply"] == ["text", True] and inside(clip["up"])
    ok = ok and clip["inside"]
    res["clip"] = clip
    pg.evaluate("() => { document.activeElement.blur(); window.__kb(0, 0); }")
    pg.wait_for_timeout(150)
    res["down"] = pg.evaluate(GEOM)
    res["errors"], res["traces"] = errs, [t for t in traces if t.startswith(("kbd", "pick"))]
    b.close()
srv.terminate()
res["ok"] = ok
json.dump(res, open(os.path.join(OUT, "out.json"), "w"), indent=1)
print(json.dumps({k: (v["up"] | {"focused": v["focused"]} if isinstance(v, dict) and "focused" in v else v) for k, v in res.items() if k != "traces"}, indent=1))
print("traces:", *res["traces"], sep="\n  ")
print("ALL INSIDE" if ok else "NOT ALL INSIDE")
