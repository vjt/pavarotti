# Room on a small phone, in real Chromium layout: a throwaway server.py (plain HTTP on localhost, scratch data), more than a
# screen of replies, the last with an audio link (the player open on it), the session's watches and tasks (the counter),
# and the page with a visual viewport faked as an iPhone's (as chr-keyboard.py), at 375x667 and 390x844. Measured: the
# header, each footer row, #level and the log, at the log's end and reading back; the bar stepping aside and coming back
# (scrolled, ↓), the first bubble on screen and the distance to the end before and after each move; the never-hide cases
# (the box focused with the keyboard up, a reply waiting); the watchd counter's box and its hit area (elementFromPoint
# over a 44x44 square round its centre). Writes <out>/out.json and screenshots.
# usage: python3 chr-space.py <web dir> <out dir>   (Playwright for Python, with its Chromium; e.g. the gastone-browser
# image: docker run --rm --user 1000:1000 --network host -e HOME=/tmp -v <web>:/w:ro -v <out>:/o --entrypoint python3
# <image> /w/test/chr-space.py /w /o)
import hashlib, json, os, socket, struct, subprocess, sys, tempfile, time, urllib.request
from playwright.sync_api import sync_playwright

WEB, OUT = sys.argv[1:3]
A, R = "a" * 40, "r" * 40
K = 260  # a keyboard, CSS px
SONG = "https://media.test/una%20canzone%20di%20prova%20dal%20titolo%20lungo.mp3"
data = tempfile.mkdtemp(prefix="voce-space-")
json.dump({"agents": [{"id": "notes", "title": "Notes"}],
           "users": [{"id": "alice", "name": "alice", "role": "admin", "token_sha256": hashlib.sha256(A.encode()).hexdigest(), "agents": ["notes"]}]},
          open(os.path.join(data, "agents.json"), "w"))
os.makedirs(os.path.join(data, "notes"))
s = socket.socket(); s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]; s.close()
env = dict(os.environ, VOCE_REPLY_TOKEN=R, VOCE_DATA=data, VOCE_PORT=str(port), VOCE_CERT="")
srv = subprocess.Popen([sys.executable, os.path.join(WEB, "server.py")], env=env, stderr=open(os.path.join(OUT, "srv.log"), "w"))
time.sleep(1.5)
def post(path, body):
    urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{port}/a/notes/{path}", json.dumps(body).encode(),
                           {"Content-Type": "application/json", "Authorization": "Bearer " + R}))
for i in range(14):
    post("api/reply", {"text": f"risposta {i}: " + "parole di una risposta abbastanza lunga da andare a capo. " * 2})
post("api/reply", {"text": f"ecco la canzone: {SONG}"})
now = int(time.time())
post("api/state", {"used": 120000, "window": 1000000, "model": "claude-opus-5-5", "busy": False,
                   "watchd": {"watches": [{"name": f"w{i}", "state": "up", "since": now - 3600, "lines": 3, "restarts": 0}
                                          for i in range(6)],
                              "tasks": [{"id": f"0000000{i}", "kind": "at", "tz": "UTC", "next": now + 3600, "prompt": "p"}
                                        for i in range(3)], "more": 0}})
# five seconds of silence, 8 kHz mono: what the link plays
pcm = b"\0\0" * 8000 * 5
WAV = b"RIFF" + struct.pack("<I", 36 + len(pcm)) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, 1, 8000, 16000, 2, 16) \
      + b"data" + struct.pack("<I", len(pcm)) + pcm

FAKE = """(() => {
  let k = 0, pan = 0;
  const vv = new EventTarget();
  Object.defineProperties(vv, { width: { get: () => innerWidth }, height: { get: () => innerHeight - k }, offsetLeft: { value: 0 },
    offsetTop: { get: () => pan }, pageLeft: { value: 0 }, pageTop: { get: () => pan }, scale: { value: 1 } });
  Object.defineProperty(window, "visualViewport", { value: vv, configurable: true });
  window.__kb = (kk, p) => { k = kk; pan = p; vv.dispatchEvent(new Event("resize")); vv.dispatchEvent(new Event("scroll")); };
})()"""
# heights (0: not shown), the log's distance to its end, and the first bubble on screen: its index and its top
GEOM = """() => {
  const $ = (id) => document.getElementById(id), h = (el) => Math.round(el.getBoundingClientRect().height * 10) / 10;
  const log = $('log'), lr = log.getBoundingClientRect(), cs = getComputedStyle(document.body);
  const msgs = [...log.querySelectorAll('.msg')];
  const i = msgs.findIndex((m) => m.getBoundingClientRect().bottom > lr.top);
  const rows = {};
  for (const id of ['asks', 'player', 'mic', 'reply', 'attach', 'type']) rows[id] = h($(id));
  const wd = $('wd').getBoundingClientRect(), ws = getComputedStyle($('wd'));
  return { header: h(document.querySelector('header')), log: h(log), level: h($('level')), footer: h(document.querySelector('footer')),
           // unrounded (layout units, 1/64 px: their sums exact), for the sum of the log and the footer
           raw: [lr.height, document.querySelector('footer').getBoundingClientRect().height],
           rows, bodyPad: [parseFloat(cs.paddingTop), parseFloat(cs.paddingBottom)], app: [innerWidth, innerHeight],
           end: Math.round(log.scrollHeight - log.scrollTop - log.clientHeight), first: [i, Math.round(msgs[i].getBoundingClientRect().top * 10) / 10],
           down: !$('down').hidden, away: document.querySelector('footer').classList.contains('away'),
           focus: document.activeElement.id || document.activeElement.tagName,
           wd: { hidden: $('wd').hidden, box: [wd.left, wd.top, wd.width, wd.height].map((x) => Math.round(x * 10) / 10),
                 icon: [...$('wd').querySelectorAll('i')].map((x) => getComputedStyle(x).fontSize),
                 iconMeter: getComputedStyle(document.querySelector('#session i.ico')).fontSize, text: $('wd').textContent },
           status: [Math.round($('status').getBoundingClientRect().width), $('status').textContent],
           standalone: matchMedia('(display-mode: standalone)').matches, scrollW: document.documentElement.scrollWidth };
}"""
# the counter's hit area: what a tap meets at the centre, the corners and the middle of each side of a 42x42 square round
# the counter's centre (1 px inside a 44 px box: its neighbours touch it)
HIT = """() => {
  const r = document.getElementById('wd').getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const pts = [[0, 0], [-21, -21], [21, -21], [-21, 21], [21, 21], [0, -21], [0, 21], [-21, 0], [21, 0]];
  return pts.map(([dx, dy]) => { const e = document.elementFromPoint(cx + dx, cy + dy); return e && e.closest('#wd') ? true : `${e ? e.id || e.tagName : '-'}@${Math.round(cx + dx)},${Math.round(cy + dy)}`; });
}"""
# a scroll by dy, and the layout right after it, before its scroll event (the bar still as it was)
SCROLL = """(dy) => {
  const log = document.getElementById('log'), lr = log.getBoundingClientRect(), msgs = [...log.querySelectorAll('.msg')];
  if (dy === 'end') log.scrollTop = log.scrollHeight; else if (typeof dy === 'string') log.scrollTop = log.scrollHeight - log.clientHeight - parseFloat(dy); else log.scrollTop += dy;
  const i = msgs.findIndex((m) => m.getBoundingClientRect().bottom > lr.top);
  return { end: Math.round(log.scrollHeight - log.scrollTop - log.clientHeight), first: [i, Math.round(msgs[i].getBoundingClientRect().top * 10) / 10] };
}"""

res, ok = {"cases": {}}, True
def check(name, cond, info=""):
    global ok
    ok = ok and bool(cond)
    res["cases"][name] = bool(cond)
    print(f"{'ok  ' if cond else 'FAIL'} {name} {info}")

with sync_playwright() as pw:
    b = pw.chromium.launch(headless=True)
    for W, H, top, bottom in ((375, 667, 20, 0), (390, 844, 47, 34)):
        tag = f"{W}x{H}"
        ctx = b.new_context(viewport={"width": W, "height": H}, device_scale_factor=2, color_scheme="dark", has_touch=True, is_mobile=True)
        ctx.add_init_script(FAKE)
        ctx.route("https://media.test/**", lambda r: r.fulfill(status=200, body=WAV, headers={"Content-Type": "audio/wav", "Accept-Ranges": "none"}))
        pg = ctx.new_page()
        errs, traces = [], []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.on("request", lambda q: traces.append(json.loads(q.post_data)["ev"].split(" ", 1)[1]) if q.url.endswith("/api/trace") else None)
        cdp = ctx.new_cdp_session(pg)
        try:
            cdp.send("Emulation.setSafeAreaInsetsOverride", {"insets": {"top": top, "bottom": bottom}})
            res[f"{tag} insets"] = f"emulated {top}/{bottom}"
        except Exception as e:
            res[f"{tag} insets"] = f"not emulated: {str(e)[:80]}"
        try:
            cdp.send("Emulation.setEmulatedMedia", {"features": [{"name": "display-mode", "value": "standalone"}, {"name": "prefers-color-scheme", "value": "dark"}]})
        except Exception as e:
            res[f"{tag} standalone"] = f"not emulated: {str(e)[:80]}"
        pg.goto(f"http://127.0.0.1:{port}/a/notes/?t={A}")
        pg.wait_for_timeout(1500)
        g = lambda: pg.evaluate(GEOM)
        def settle(ms=250):
            pg.wait_for_timeout(ms)
        def shot(name):
            pg.screenshot(path=os.path.join(OUT, f"{tag}-{name}.png"))
        # the player, opened on the last reply's track and paused: the bar at its tallest without the keyboard
        pg.evaluate("() => { const l = document.getElementById('log'); l.scrollTop = l.scrollHeight; }")
        settle()
        pg.tap("#log button.track")
        settle(600)
        pg.evaluate("() => document.getElementById('paudio').pause()")
        pg.evaluate("() => { document.activeElement.blur(); const l = document.getElementById('log'); l.scrollTop = l.scrollHeight; }")
        settle(400)
        G = res[f"{tag} at end"] = g()
        res[f"{tag} hit"] = pg.evaluate(HIT)
        shot("end")
        print(tag, "at end:", json.dumps(G))
        print(tag, "counter hit (centre, corners, sides of 42x42):", res[f"{tag} hit"])
        check(f"{tag} counter box >= 44x44", G["wd"]["box"][2] >= 44 and G["wd"]["box"][3] >= 44, G["wd"]["box"])
        check(f"{tag} counter hit area 44x44", all(x is True for x in res[f"{tag} hit"]), res[f"{tag} hit"])
        check(f"{tag} counter icons = the meters' icons", G["wd"]["icon"] and all(x == G["wd"]["iconMeter"] for x in G["wd"]["icon"]), G["wd"]["icon"])
        check(f"{tag} player open at end", G["rows"]["player"] > 0 and not G["away"])

        # reading back: a scroll of 60 px up, past the tolerance; the bar steps aside, nothing on screen moves
        before = pg.evaluate(SCROLL, -60)
        settle()
        A1 = res[f"{tag} away"] = g()
        shot("away")
        print(tag, "away:", json.dumps(A1))
        check(f"{tag} away after 60 px up", A1["away"] and A1["rows"]["mic"] == 0 and A1["rows"]["type"] == 0, A1["rows"])
        check(f"{tag} away: log taller", A1["log"] > G["log"], f'{G["log"]} -> {A1["log"]}')
        check(f"{tag} away: player one row", 0 < A1["rows"]["player"] < G["rows"]["player"], f'{G["rows"]["player"]} -> {A1["rows"]["player"]}')
        check(f"{tag} away: header as it was", A1["header"] == G["header"], f'{G["header"]} -> {A1["header"]}')
        check(f"{tag} away: first bubble unmoved", A1["first"] == before["first"], f'{before["first"]} -> {A1["first"]}')
        check(f"{tag} away: distance to the end unchanged", A1["end"] == before["end"], f'{before["end"]} -> {A1["end"]}')
        # further up: still away
        pg.evaluate(SCROLL, -400)
        settle()
        check(f"{tag} still away further up", g()["away"])
        # back by scrolling to the very end: nothing moves
        before = pg.evaluate(SCROLL, "end")
        settle()
        B1 = res[f"{tag} back at end"] = g()
        check(f"{tag} back at the end", not B1["away"] and B1["rows"]["type"] > 0 and B1["rows"]["player"] == G["rows"]["player"], B1["rows"])
        check(f"{tag} back: first bubble unmoved", B1["first"] == before["first"], f'{before["first"]} -> {B1["first"]}')
        check(f"{tag} back: the same layout as before", B1["log"] == G["log"] and B1["footer"] == G["footer"], f'{B1["log"]} {B1["footer"]}')
        # away again, then back within the tolerance (20 px short of the end): nothing moves, the log stays 20 px short
        pg.evaluate(SCROLL, -200)
        settle()
        before = pg.evaluate(SCROLL, "20")
        settle()
        B2 = res[f"{tag} back within tolerance"] = g()
        bar = [t for t in traces if t.startswith("bar back")][-1:] or ["-"]
        print(tag, "back 20 px short:", before, "->", B2["first"], B2["end"], bar)
        check(f"{tag} back 20 px short of the end, nothing moved", not B2["away"] and B2["first"] == before["first"] and B2["end"] == before["end"],
              f'{before} -> {B2["first"]} {B2["end"]}')
        # ↓: back at the tap, the log at its end
        pg.evaluate(SCROLL, -500)
        settle()
        tops = pg.evaluate("""async () => {
          const log = document.getElementById('log'), out = [];
          document.getElementById('down').click();
          out.push([document.querySelector('footer').classList.contains('away'), Math.round(log.scrollTop)]);
          for (let i = 0; i < 40; i++) { await new Promise((r) => requestAnimationFrame(r)); out.push(Math.round(log.scrollTop)); }
          return out;
        }""")
        settle(1200)
        D = res[f"{tag} down"] = g()
        print(tag, "↓ scrollTop per frame:", tops[:12], "...", tops[-1])
        res[f"{tag} down frames"] = tops
        check(f"{tag} ↓: back at the tap, at the end", tops[0][0] is False and not D["away"] and D["end"] <= 1, tops[0])
        check(f"{tag} ↓: a glide, not a jump", len(set(tops[1:6])) > 2, tops[:8])

        # never hide: the box focused with the keyboard up, scrolled up
        pg.focus("#text")
        pg.evaluate(f"() => window.__kb({K}, 0)")
        settle()
        pg.evaluate(SCROLL, -300)
        settle()
        F = g()
        check(f"{tag} keyboard up: stays", not F["away"] and F["rows"]["type"] > 0 and F["down"], F["rows"])
        # the keyboard goes, the box lets the focus go: reading back, it steps aside
        pg.evaluate("() => { document.activeElement.blur(); window.__kb(0, 0); }")
        settle()
        check(f"{tag} keyboard gone, reading back: away", g()["away"])
        # a reply from a bubble's menu: back, the box focused; the reply waiting keeps it; ✕ lets it go
        pg.touchscreen.tap(W / 2, 200)
        settle(500)
        pg.tap("#menu button:has-text('rispondi')")
        settle()
        Rp = g()
        check(f"{tag} rispondi: back, box focused", not Rp["away"] and Rp["focus"] == "text", Rp["focus"])
        pg.evaluate("() => { document.activeElement.blur(); window.__kb(0, 0); }")
        settle()
        check(f"{tag} reply waiting: stays", not g()["away"])
        pg.tap("#unreply")
        settle()
        check(f"{tag} reply dropped, reading back: away", g()["away"])
        # no player: at the end, then reading back, the footer takes no room at all
        pg.evaluate(SCROLL, "end")
        settle()
        pg.tap("#pclose")
        settle()
        G2 = res[f"{tag} at end, no player"] = g()
        before = pg.evaluate(SCROLL, -60)
        settle()
        A2 = res[f"{tag} away, no player"] = g()
        shot("away-noplayer")
        print(tag, "no player:", G2["log"], G2["footer"], "->", A2["log"], A2["footer"])
        check(f"{tag} no player, away: footer 0, the log all of it", A2["away"] and A2["footer"] == 0 and A2["raw"][0] == G2["raw"][0] + G2["raw"][1],
              f'{G2["log"]}+{G2["footer"]} -> {A2["log"]}+{A2["footer"]}')
        # the distance to the end comes from clientHeight and scrollHeight, whole px each: a room of 131.7 px moves it by one
        check(f"{tag} no player, away: first bubble unmoved", A2["first"] == before["first"] and abs(A2["end"] - before["end"]) <= 1,
              f'{before} -> {A2["first"]} {A2["end"]}')
        pg.evaluate(SCROLL, "end")
        settle()
        res[f"{tag} traces"] = [t for t in traces if t.startswith("bar ")]
        res[f"{tag} errors"] = errs
        check(f"{tag} no page errors", not errs, errs)
        ctx.close()
    b.close()
srv.terminate()
res["ok"] = ok
json.dump(res, open(os.path.join(OUT, "out.json"), "w"), indent=1)
for k, v in res.items():
    if k.endswith("traces"):
        print(k, *v, sep="\n  ")
print("ALL OK" if ok else "NOT ALL OK")
