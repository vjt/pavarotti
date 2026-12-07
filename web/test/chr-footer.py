# The footer in real Chromium layout: a throwaway server.py (plain HTTP on localhost, scratch data), more than a screen of
# replies, the last with an audio link (the player open on it, paused), at 375x667 and 390x844. Measured: each control's
# box (ON AIR, the speaker, «muto», the clip, «invia», ▶/⏸ with the bar there and away), its radius, background, border,
# icon and centre, and what a tap meets at the centre, the corners and the middle of each side of a 42x42 square round
# it (elementFromPoint: a 44 px target; a disc, the centre and the sides only); the rows' heights. Then the bar leaving and coming back, frame by frame (rAF):
# the footer's top and the first bubble's top on screen, which must not move before, during or after; by scrolling up,
# by scrolling back to the end, by ↓; and with less motion asked (prefers-reduced-motion: no slide, at once). Writes
# <out>/out.json and screenshots.
# usage: python3 chr-footer.py <web dir> <out dir>   (Playwright for Python, with its Chromium; e.g. the gastone-browser
# image: docker run --rm --user 1000:1000 --network host -e HOME=/tmp -v <web>:/w:ro -v <out>:/o --entrypoint python3
# <image> /w/test/chr-footer.py /w /o)
import hashlib, json, os, socket, struct, subprocess, sys, tempfile, time, urllib.request
from playwright.sync_api import sync_playwright

WEB, OUT = sys.argv[1:3]
A, R = "a" * 40, "r" * 40
SONG = "https://media.test/una%20canzone%20di%20prova.mp3"
data = tempfile.mkdtemp(prefix="voce-footer-")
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
post("api/state", {"used": 120000, "window": 1000000, "model": "claude-opus-5-5", "busy": False})
pcm = b"\0\0" * 8000 * 5
WAV = b"RIFF" + struct.pack("<I", 36 + len(pcm)) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, 1, 8000, 16000, 2, 16) \
      + b"data" + struct.pack("<I", len(pcm)) + pcm

CONTROLS = ["toggle", "speak", "mute", "pick", "send", "pplay", "text"]
GEOM = """(ids) => {
  const $ = (id) => document.getElementById(id), q = (x) => Math.round(x * 10) / 10;
  const box = (el) => { const r = el.getBoundingClientRect(); return [q(r.left), q(r.top), q(r.width), q(r.height)]; };
  const ctl = {};
  for (const id of ids) {
    const el = $(id), cs = getComputedStyle(el), r = el.getBoundingClientRect(), svg = el.querySelector('svg');
    if (!r.width) { ctl[id] = null; continue; }
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const pts = [[0, 0], [-21, -21], [21, -21], [-21, 21], [21, 21], [0, -21], [0, 21], [-21, 0], [21, 0]];
    ctl[id] = { box: box(el), centreY: q(cy), radius: cs.borderTopLeftRadius, bg: cs.backgroundColor, border: `${cs.borderTopWidth} ${cs.borderTopColor}`,
                icon: svg ? box(svg).slice(2) : null, font: cs.fontSize,
                // a disc (radius 50%) is a target as wide as it is: the centre and the four sides; the corners are out
                hit: pts.slice(0, cs.borderTopLeftRadius === '50%' ? 1 : 9).concat(cs.borderTopLeftRadius === '50%' ? pts.slice(5) : [])
                  .filter(([dx, dy]) => { const e = document.elementFromPoint(cx + dx, cy + dy); return e && (e === el || el.contains(e)); }).length,
                of: cs.borderTopLeftRadius === '50%' ? 5 : 9 };
  }
  const log = $('log'), lr = log.getBoundingClientRect(), msgs = [...log.querySelectorAll('.msg')];
  const i = msgs.findIndex((m) => m.getBoundingClientRect().bottom > lr.top);
  const rows = {};
  for (const id of ['player', 'mic', 'type']) rows[id] = q($(id).getBoundingClientRect().height);
  return { ctl, rows, footer: q(document.querySelector('footer').getBoundingClientRect().height), log: q(lr.height),
           away: document.querySelector('footer').classList.contains('away'), first: [i, q(msgs[i].getBoundingClientRect().top)],
           end: Math.round(log.scrollHeight - log.scrollTop - log.clientHeight) };
}"""
# a move (scroll up by dy, to the end, or ↓), then every frame for n frames: the footer's top, #level's, the first bubble's
# top, the bar's state
FRAMES = """async ([how, n]) => {
  const $ = (id) => document.getElementById(id), log = $('log'), f = document.querySelector('footer'), q = (x) => Math.round(x * 10) / 10;
  const snap = () => { const lr = log.getBoundingClientRect(), msgs = [...log.querySelectorAll('.msg')];
    const i = msgs.findIndex((m) => m.getBoundingClientRect().bottom > lr.top);
    return [q(f.getBoundingClientRect().top), q($('level').getBoundingClientRect().top), i, q(msgs[i].getBoundingClientRect().top), f.classList.contains('away') ? 1 : 0]; };
  const out = [snap()];
  if (how === 'down') $('down').click();
  else if (how === 'end') log.scrollTop = log.scrollHeight;
  else log.scrollTop += how;
  for (let k = 0; k < n; k++) { await new Promise((r) => requestAnimationFrame(r)); out.push(snap()); }
  return out;
}"""

res, ok = {"cases": {}}, True
def check(name, cond, info=""):
    global ok
    ok = ok and bool(cond)
    res["cases"][name] = bool(cond)
    print(f"{'ok  ' if cond else 'FAIL'} {name} {info}")

def still(frames, keyfrom=0):
    """the first bubble on screen through the frames: one index, one top (the reader's own scroll is the first move,
    done before frame 1)"""
    return len({(x[2], x[3]) for x in frames[keyfrom:]}) == 1

with sync_playwright() as pw:
    b = pw.chromium.launch(headless=True)
    for W, H, top, bottom in ((375, 667, 20, 0), (390, 844, 47, 34)):
        for motion in ("no-preference", "reduce"):
            tag = f"{W}x{H}{'' if motion == 'no-preference' else ' reduced'}"
            ctx = b.new_context(viewport={"width": W, "height": H}, device_scale_factor=2, color_scheme="dark", has_touch=True,
                                is_mobile=True, reduced_motion=motion)
            ctx.route("https://media.test/**", lambda r: r.fulfill(status=200, body=WAV, headers={"Content-Type": "audio/wav", "Accept-Ranges": "none"}))
            pg = ctx.new_page()
            errs, traces = [], []
            pg.on("pageerror", lambda e: errs.append(str(e)))
            pg.on("request", lambda q: traces.append(json.loads(q.post_data)["ev"].split(" ", 1)[1]) if q.url.endswith("/api/trace") else None)
            cdp = ctx.new_cdp_session(pg)
            try:
                cdp.send("Emulation.setSafeAreaInsetsOverride", {"insets": {"top": top, "bottom": bottom}})
            except Exception as e:
                res[f"{tag} insets"] = f"not emulated: {str(e)[:80]}"
            pg.goto(f"http://127.0.0.1:{port}/a/notes/?t={A}")
            pg.wait_for_timeout(1500)
            g = lambda: pg.evaluate(GEOM, CONTROLS)
            pg.evaluate("() => { const l = document.getElementById('log'); l.scrollTop = l.scrollHeight; }")
            pg.wait_for_timeout(250)
            pg.tap("#log button.track")
            pg.wait_for_timeout(600)
            pg.evaluate("() => document.getElementById('paudio').pause()")
            pg.evaluate("() => { document.activeElement.blur(); const l = document.getElementById('log'); l.scrollTop = l.scrollHeight; }")
            pg.wait_for_timeout(400)
            G = res[f"{tag} at end"] = g()
            if motion == "no-preference":
                pg.screenshot(path=os.path.join(OUT, f"{W}x{H}-end.png"))
            print(tag, "at end:", json.dumps(G))
            c = G["ctl"]
            if motion == "no-preference":
                for k in ("toggle", "speak", "mute", "pick", "send", "pplay"):
                    check(f"{tag} {k}: a 44 px target (a 42 px square round its centre, a disc's centre and sides)", c[k] and c[k]["hit"] == c[k]["of"],
                          c[k] and (c[k]["box"], f'{c[k]["hit"]}/{c[k]["of"]}'))
                check(f"{tag} clip and send: one size, one shape, one centre line",
                      c["pick"]["box"][2:] == c["send"]["box"][2:] and c["pick"]["radius"] == c["send"]["radius"] and c["pick"]["centreY"] == c["send"]["centreY"]
                      and c["pick"]["icon"] == c["send"]["icon"],
                      {k: c[k] for k in ("pick", "send")})
                check(f"{tag} clip and send: both a visible disc", "rgba(0, 0, 0, 0)" not in (c["pick"]["bg"], c["send"]["bg"]), (c["pick"]["bg"], c["send"]["bg"]))

            # leaving: 60 px up, every frame
            fr = res[f"{tag} out frames"] = pg.evaluate(FRAMES, [-60, 30])
            pg.wait_for_timeout(300)
            A1 = res[f"{tag} away"] = g()
            if motion == "no-preference":
                pg.screenshot(path=os.path.join(OUT, f"{W}x{H}-away.png"))
            print(tag, "out frames [footer top, level top, bubble, its top, away]:", fr)
            print(tag, "away:", json.dumps(A1))
            moved = len({x[0] for x in fr[1:]}) > 2
            check(f"{tag} out: the first bubble still, before, during, after", still(fr, 1) and A1["first"] == [fr[1][2], fr[1][3]], (fr[1], fr[-1], A1["first"]))
            check(f"{tag} out: away in the end", A1["away"], A1["rows"])
            if motion == "no-preference":
                check(f"{tag} out: the bar slides (its top through more than two places)", moved, [x[0] for x in fr])
                p = A1["ctl"]["pplay"]
                check(f"{tag} away: ▶/⏸ a 44 px target", p and p["box"][2] >= 44 and p["box"][3] >= 44 and p["hit"] == p["of"], p)
            else:
                check(f"{tag} out: no slide, away at once", fr[1][4] == 1 and len({x[0] for x in fr[1:]}) == 1, [x[0] for x in fr])
            # back by scrolling to the end, every frame
            fr = res[f"{tag} back frames"] = pg.evaluate(FRAMES, ["end", 30])
            pg.wait_for_timeout(300)
            B1 = g()
            print(tag, "back frames:", fr)
            check(f"{tag} back: the first bubble still, during, after", still(fr, 1) and B1["first"] == [fr[1][2], fr[1][3]], (fr[1], fr[-1], B1["first"]))
            check(f"{tag} back: the same layout as before", not B1["away"] and B1["footer"] == G["footer"] and B1["log"] == G["log"], (B1["footer"], B1["log"]))
            if motion == "no-preference":
                check(f"{tag} back: the bar slides up", len({x[0] for x in fr[1:]}) > 2, [x[0] for x in fr])
            # out and back before it is out: it turns round, and the layout never changes
            fr = pg.evaluate(FRAMES, [-60, 3]) + pg.evaluate(FRAMES, ["end", 30])
            pg.wait_for_timeout(300)
            B2 = g()
            res[f"{tag} turn frames"] = fr
            check(f"{tag} turned round mid-way: back as before", not B2["away"] and B2["footer"] == G["footer"], (B2["footer"], [x[0] for x in fr]))
            # ↓: out, then back with the glide
            pg.evaluate(FRAMES, [-400, 30])
            pg.wait_for_timeout(300)
            fr = res[f"{tag} down frames"] = pg.evaluate(FRAMES, ["down", 60])
            pg.wait_for_timeout(1200)
            D = g()
            check(f"{tag} ↓: back at the end, the layout as before", not D["away"] and D["end"] <= 1 and D["footer"] == G["footer"], (D["end"], D["footer"]))
            res[f"{tag} traces"] = [t for t in traces if t.startswith("bar ")]
            res[f"{tag} errors"] = errs
            check(f"{tag} no page errors", not errs, errs)
            ctx.close()
    b.close()
srv.terminate()
res["ok"] = ok
json.dump(res, open(os.path.join(OUT, "out.json"), "w"), indent=1, ensure_ascii=False)
for k, v in res.items():
    if k.endswith("traces"):
        print(k, *v, sep="\n  ")
print("ALL OK" if ok else "NOT ALL OK")
