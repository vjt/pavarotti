# The bar carried by the log's scroll, in a real browser's layout, Chromium or WebKit: a throwaway server.py (HTTPS on
# localhost, a self-signed certificate, scratch data), more than a screen of replies, the last with an audio link (the player open on it, paused),
# at 375x667 and 390x844. Every frame (rAF) while the log scrolls: the log's distance to its end, the bar's top against
# its top at the end (its offset), and where the messages sit in the content (a bubble's top plus the scroll position:
# constant if nothing on screen jumped). The offset must equal the distance, up to what the scroll may take away
# (--carry), and stay there: the player stays at the bottom. Scrolled by steps of the scroll position, by the wheel, by
# the browser's smooth scroll and (Chromium) a synthetic scroll gesture; back to the end by scrolling and by ↓. Never carried away: the box
# focused, a reply waiting; carried again when they go. Without a player: only the level line stays, ↓ above it. Writes
# <out>/out.json and screenshots.
# usage: python3 chr-carry.py <web dir> <out dir> [chromium|webkit]   (Playwright for Python with its browsers; e.g.
# Chromium in the gastone-browser image: docker run --rm --user 1000:1000 --network host -e HOME=/tmp -v <web>:/w:ro
# -v <out>:/o --entrypoint python3 <image> /w/test/chr-carry.py /w /o chromium; WebKit in mcr.microsoft.com/playwright/
# python:v1.52.0-noble, the playwright package on PYTHONPATH)
import hashlib, json, os, socket, struct, subprocess, sys, tempfile, time, urllib.request
from playwright.sync_api import sync_playwright

WEB, OUT = sys.argv[1:3]
ENGINE = sys.argv[3] if len(sys.argv) > 3 else "chromium"
A, R = "a" * 40, "r" * 40
SONG = "https://media.test/una%20canzone%20di%20prova.mp3"
data = tempfile.mkdtemp(prefix="voce-carry-")
json.dump({"agents": [{"id": "notes", "title": "Notes"}],
           "users": [{"id": "alice", "name": "alice", "role": "admin", "token_sha256": hashlib.sha256(A.encode()).hexdigest(), "agents": ["notes"]}]},
          open(os.path.join(data, "agents.json"), "w"))
os.makedirs(os.path.join(data, "notes"))
s = socket.socket(); s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]; s.close()
# HTTPS with a throwaway self-signed certificate: the page's cookie is Secure, and WebKit keeps none over plain HTTP
cert, key = os.path.join(data, "cert.pem"), os.path.join(data, "key.pem")
subprocess.run(["openssl", "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "1",
                "-subj", "/CN=localhost", "-keyout", key, "-out", cert], check=True, capture_output=True)
env = dict(os.environ, VOCE_REPLY_TOKEN=R, VOCE_DATA=data, VOCE_PORT=str(port), VOCE_CERT=cert, VOCE_KEY=key)
srv = subprocess.Popen([sys.executable, os.path.join(WEB, "server.py")], env=env, stderr=open(os.path.join(OUT, "srv.log"), "w"))
time.sleep(1.5)
BASE = f"https://127.0.0.1:{port}/a/notes/"
import ssl
UNVERIFIED = ssl._create_unverified_context()
def post(path, body):
    urllib.request.urlopen(urllib.request.Request(BASE + path, json.dumps(body).encode(),
                           {"Content-Type": "application/json", "Authorization": "Bearer " + R}), context=UNVERIFIED)
for i in range(14):
    post("api/reply", {"text": f"risposta {i}: " + "parole di una risposta abbastanza lunga da andare a capo. " * 2})
post("api/reply", {"text": f"ecco la canzone: {SONG}"})
post("api/state", {"used": 120000, "window": 1000000, "model": "claude-opus-5-5", "busy": False})
pcm = b"\0\0" * 8000 * 5
WAV = b"RIFF" + struct.pack("<I", 36 + len(pcm)) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, 1, 8000, 16000, 2, 16) \
      + b"data" + struct.pack("<I", len(pcm)) + pcm

# one sample: [distance to the end, the bar's top, the log's bottom, the 6th bubble's place in the content, --carry,
# the bar's height, ↓ shown and its bottom, the scroll position]
SAMPLE = """() => {
  const log = document.getElementById('log'), f = document.querySelector('footer'), m = log.querySelectorAll('.msg')[5];
  const lr = log.getBoundingClientRect(), fr = f.getBoundingClientRect(), dn = document.getElementById('down');
  return [log.scrollHeight - log.scrollTop - log.clientHeight, fr.top, lr.bottom, m.getBoundingClientRect().top + log.scrollTop,
          parseFloat(f.style.getPropertyValue('--carry')) || 0, fr.height, dn.hidden ? null : dn.getBoundingClientRect().bottom, log.scrollTop];
}"""
# every frame (rAF) and every scroll event, sampled: for ms, or with steps of the scroll position (px per frame) until
# the distance to the end reaches to (then 200 ms more); without steps another input drives it. Headless WebKit runs
# few frames (measured: 4 to 17 in 1.6 s), its scroll events count too
RECORD = """async ([ms, step, to]) => {
  const log = document.getElementById('log'), sample = %s, out = [], on = () => out.push(sample());
  log.addEventListener('scroll', on);
  const t0 = performance.now();
  let at = 0;
  while (performance.now() - t0 < ms) {
    if (step) {
      const d = log.scrollHeight - log.scrollTop - log.clientHeight;
      if ((step > 0 && d < to) || (step < 0 && d > to)) log.scrollTop -= step;
      else if (!at) at = performance.now();
      else if (performance.now() - at > 200) break;
    }
    await new Promise((r) => requestAnimationFrame(r));
    out.push(sample());
  }
  log.removeEventListener('scroll', on);
  return out;
}""" % SAMPLE

res, ok = {"engine": ENGINE, "cases": {}}, True
def check(name, cond, info=""):
    global ok
    ok = ok and bool(cond)
    res["cases"][name] = bool(cond)
    print(f"{'ok  ' if cond else 'FAIL'} {name} {info}")

def carried(frames, top0):
    """the worst error over the frames of the bar's top against where the scroll puts it: its top at the end moved by the
    distance to the end (carried as the end of the content), but never lower than the log's bottom less what stays
    (held there). At the end the content's end may sit a fraction of a px over the log's bottom: the scroll position is
    whole device px, the content not"""
    worst = 0
    for d, top, lb, m, carry, fh, dn, st in frames:
        worst = max(worst, abs(top - min(top0 + max(d, 0), lb + carry - fh)))
    return worst

with sync_playwright() as pw:
    bt = getattr(pw, ENGINE)
    b = bt.launch(headless=True)
    for W, H in ((375, 667), (390, 844)):
        tag = f"{ENGINE} {W}x{H}"
        opts = dict(viewport={"width": W, "height": H}, device_scale_factor=2, color_scheme="dark", has_touch=True, ignore_https_errors=True)
        if ENGINE == "chromium":
            opts["is_mobile"] = True
        ctx = b.new_context(**opts)
        ctx.route("https://media.test/**", lambda r: r.fulfill(status=200, body=WAV, headers={"Content-Type": "audio/wav", "Accept-Ranges": "none"}))
        pg = ctx.new_page()
        errs, traces = [], []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.on("request", lambda q: traces.append(json.loads(q.post_data)["ev"].split(" ", 1)[1]) if q.url.endswith("/api/trace") else None)
        pg.goto(f"{BASE}?t={A}")
        pg.wait_for_timeout(1500)
        sample = lambda: pg.evaluate(SAMPLE)
        pg.evaluate("() => { const l = document.getElementById('log'); l.scrollTop = l.scrollHeight; }")
        pg.wait_for_timeout(250)
        pg.locator("#log button.track").last.tap()
        pg.wait_for_timeout(600)
        pg.evaluate("() => document.getElementById('paudio').pause()")
        pg.evaluate("() => { document.activeElement.blur(); const l = document.getElementById('log'); l.scrollTop = l.scrollHeight; }")
        pg.wait_for_timeout(400)
        E = res[f"{tag} at end"] = sample()
        top0, carry = E[1], E[4]
        keep = E[5] - carry
        print(tag, "at end [distance, bar top, log bottom, bubble in content, carry, bar height, ↓]:", E)
        check(f"{tag} at the end: the bar's bottom is the log's (within its last px)", 0 <= E[2] - (E[1] + E[5]) < 1 and E[0] <= 1, E)
        check(f"{tag} what stays: the player and its frame (carry < bar)", 0 < carry < E[5], f"carry {carry} of {E[5]}, stays {keep}")
        pg.screenshot(path=os.path.join(OUT, f"{ENGINE}-{W}x{H}-end.png"))
        # steps of 20 px a frame, up to 400 px from the end, then back
        up = res[f"{tag} steps up"] = pg.evaluate(RECORD, [30000, 20, 400])
        pg.screenshot(path=os.path.join(OUT, f"{ENGINE}-{W}x{H}-up.png"))
        down = res[f"{tag} steps down"] = pg.evaluate(RECORD, [30000, -20, 0])
        for name, fr in (("up", up), ("down", down)):
            err = carried(fr, top0)
            moved = len({round(x[1], 1) for x in fr})
            check(f"{tag} steps {name}: the bar's offset = the distance (up to carry) every frame", err < 0.51 and moved > 5,
                  f"worst {err:.2f} px over {len(fr)} frames, {moved} places")
            check(f"{tag} steps {name}: the messages never jumped (one place in the content)", max(x[3] for x in fr) - min(x[3] for x in fr) < 0.51,
                  (min(x[3] for x in fr), max(x[3] for x in fr)))
        stuck = [x for x in up if x[0] >= carry]
        check(f"{tag} carried as far as carry, then held: the player at the bottom", stuck and all(abs(x[1] + x[5] - x[4] - x[2]) < 0.01 for x in stuck),
              stuck[-1:] if stuck else "never")
        # a midway frame for the eye
        pg.evaluate("() => { const l = document.getElementById('log'); l.scrollTop = l.scrollHeight - l.clientHeight - 60; }")
        pg.wait_for_timeout(200)
        pg.screenshot(path=os.path.join(OUT, f"{ENGINE}-{W}x{H}-60.png"))
        pg.evaluate("() => { const l = document.getElementById('log'); l.scrollTop = l.scrollHeight; }")
        pg.wait_for_timeout(200)
        # the wheel: notches of 40 px up while the frames are recorded
        pg.mouse.move(W / 2, 300)
        rec = pg.evaluate_handle(f"(() => {{ const p = ({RECORD})([3000, 0, 0]); return {{ p }}; }})()")
        for _ in range(10):
            pg.mouse.wheel(0, -40)
            pg.wait_for_timeout(100)
        wheel = res[f"{tag} wheel"] = pg.evaluate("(h) => h.p", rec)
        err = carried(wheel, top0)
        check(f"{tag} wheel: offset = distance every frame, nothing jumped", err < 0.51 and max(x[3] for x in wheel) - min(x[3] for x in wheel) < 0.51
              and max(x[0] for x in wheel) > carry, f"worst {err:.2f}, reached {max(x[0] for x in wheel):.0f}")
        # the browser's own animated scrolls, up then down: a smooth scrollBy (both engines) and (Chromium) a synthetic
        # scroll gesture (its mouse source: headless Chromium sends no touch gestures, measured: no touchmove, no scroll)
        cdp = ctx.new_cdp_session(pg) if ENGINE == "chromium" else None
        for how in ("smooth", "gesture") if cdp else ("smooth",):
            pg.evaluate("() => { const l = document.getElementById('log'); l.scrollTop = l.scrollHeight; }")
            pg.wait_for_timeout(200)
            for dirn, dy in (("up", 400), ("down", -600)):
                rec = pg.evaluate_handle(f"(() => {{ const p = ({RECORD})([3000, 0, 0]); return {{ p }}; }})()")
                if how == "smooth":
                    pg.evaluate("(dy) => document.getElementById('log').scrollBy({ top: -dy, behavior: 'smooth' })", dy)
                else:
                    cdp.send("Input.synthesizeScrollGesture", {"x": W / 2, "y": 300, "yDistance": dy, "speed": 1500, "gestureSourceType": "mouse"})
                fl = res[f"{tag} {how} {dirn}"] = pg.evaluate("(h) => h.p", rec)
                err = carried(fl, top0)
                check(f"{tag} {how} scroll {dirn}: offset = distance every frame, nothing jumped",
                      err < 0.51 and max(x[3] for x in fl) - min(x[3] for x in fl) < 0.51 and (max(x[0] for x in fl) >= 390 if dirn == "up" else min(x[0] for x in fl) <= 10),
                      f"worst {err:.2f} over {len(fl)} frames, {len({round(x[0]) for x in fl})} distances, {round(fl[0][0])}..{round(fl[-1][0])}")
        # ↓: from 400 px up, back with the glide, the bar with the content
        pg.evaluate("() => { const l = document.getElementById('log'); l.scrollTop = l.scrollHeight - l.clientHeight - 400; }")
        pg.wait_for_timeout(300)
        S = sample()
        check(f"{tag} 400 px up: ↓ shows, over what stays", S[6] is not None and S[6] <= S[1], S)
        rec = pg.evaluate_handle(f"(() => {{ const p = ({RECORD})([1500, 0, 0]); return {{ p }}; }})()")
        pg.click("#down")
        dn = res[f"{tag} down"] = pg.evaluate("(h) => h.p", rec)
        err = carried(dn, top0)
        check(f"{tag} ↓: back to the end, the bar with the content every frame", err < 0.51 and dn[-1][0] <= 1,
              f"worst {err:.2f}, end {dn[-1][0]:.1f}")
        # never carried: the box focused (a tap, at the end), then the log scrolled up 300 px: the whole bar at the bottom
        # every frame; let go: carried (held at what stays)
        pg.evaluate("() => { const l = document.getElementById('log'); l.scrollTop = l.scrollHeight; }")
        pg.wait_for_timeout(200)
        pg.locator("#text").tap()
        pg.wait_for_timeout(200)
        fz = res[f"{tag} focused, scrolled"] = pg.evaluate(RECORD, [30000, 20, 300])
        whole = lambda x: x[4] == 0 and 0 <= x[2] - (x[1] + x[5]) < 1
        check(f"{tag} the box focused: the whole bar at the bottom every frame while the log scrolls up",
              all(whole(x) for x in fz) and fz[-1][0] >= 290 and max(x[3] for x in fz) - min(x[3] for x in fz) < 0.51, (fz[0], fz[-1]))
        pg.evaluate("() => document.activeElement.blur()")
        pg.wait_for_timeout(200)
        F = sample()
        check(f"{tag} let go: carried again, held at what stays", F[4] == carry and abs(F[1] + F[5] - F[4] - F[2]) < 0.01, F)
        # a reply from a bubble's menu, reading back: the bar there at once, the box focused, the log where it was
        before = sample()
        pg.touchscreen.tap(W / 2, 200)
        pg.wait_for_timeout(500)
        pg.locator("#menu button", has_text="rispondi").tap()
        pg.wait_for_timeout(300)
        Rp = sample()
        focus = pg.evaluate("() => document.activeElement.id")
        check(f"{tag} rispondi, reading back: the whole bar there, the box focused, the log not moved",
              whole(Rp) and focus == "text" and Rp[7] == before[7] and Rp[3] == before[3], (before, Rp, focus))
        pg.evaluate("() => document.activeElement.blur()")
        pg.wait_for_timeout(200)
        check(f"{tag} the reply waiting: stays", whole(sample()), sample())
        pg.locator("#unreply").tap()
        pg.wait_for_timeout(300)
        check(f"{tag} ✕: carried again", sample()[4] == carry, sample())
        # no player: only the level line stays, ↓ over it
        pg.evaluate("() => { const l = document.getElementById('log'); l.scrollTop = l.scrollHeight; }")
        pg.wait_for_timeout(200)
        pg.locator("#pclose").tap()
        pg.wait_for_timeout(300)
        N = res[f"{tag} no player at end"] = sample()
        up2 = pg.evaluate(RECORD, [30000, 20, 300])
        N2 = up2[-1]
        err = carried(up2, N[1])
        pg.screenshot(path=os.path.join(OUT, f"{ENGINE}-{W}x{H}-noplayer-up.png"))
        check(f"{tag} no player: carried every frame, then only the level line ({N[5] - N[4]:.1f} px) stays, ↓ above it",
              err < 0.51 and abs(N2[2] - N2[1] - (N2[5] - N2[4])) < 0.01 and N2[6] is not None and N2[6] <= N2[1], (N, N2, f"worst {err:.2f}"))
        res[f"{tag} traces"] = [t for t in traces if t.startswith("bar ")]
        res[f"{tag} errors"] = errs
        check(f"{tag} no page errors", not errs, errs)
        ctx.close()
    b.close()
srv.terminate()
res["ok"] = ok
json.dump(res, open(os.path.join(OUT, f"out-{ENGINE}.json"), "w"), indent=1, ensure_ascii=False)
for k, v in res.items():
    if k.endswith("traces"):
        print(k, *v, sep="\n  ")
print("ALL OK" if ok else "NOT ALL OK")
