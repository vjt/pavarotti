# The watchd counter on the header's second line, in real Chromium layout: a throwaway server.py (plain HTTP on localhost,
# scratch data), the session's watches (one restarting: «5/6», the widest) and tasks, the budget (🧾 shows), at 375x667 and
# 390x844. Two states, idle (💤) and the line at its fullest (✨, ✨3, ⏳2), each with the page's own status («pausa») and
# with a long one. Measured: the header and #line2 heights, each #line2 child's box, the status's width and lines and
# whether any of it is cut, the counter's box, its items' boxes (one row: 👁 left of ⏰), the icons' glyph boxes and their
# ink (the screenshot's pixels that differ from the background, the header hidden but the one icon) against 🧠 and 🧾,
# and the hit area (elementFromPoint over a 42x42 square round its centre). The header with the counter must be as tall
# as without it when the status keeps its lines; what the counter's width costs the status (px, lines) is printed.
# Writes <out>/out.json and screenshots of the header. A colour emoji font makes the icons emoji (the image has none):
# mount one, e.g. Noto Color Emoji, at /usr/share/fonts/truetype/noto/.
# usage: python3 chr-wd.py <web dir> <out dir>   (Playwright for Python, with its Chromium; e.g. the gastone-browser
# image: docker run --rm --user 1000:1000 --network host -e HOME=/tmp -v <web>:/w:ro -v <out>:/o
# -v <NotoColorEmoji.ttf>:/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf:ro --entrypoint python3 <image>
# /w/test/chr-wd.py /w /o)
import hashlib, json, os, socket, struct, subprocess, sys, tempfile, time, urllib.request, zlib
from playwright.sync_api import sync_playwright

WEB, OUT = sys.argv[1:3]
A, R = "a" * 40, "r" * 40
LONG = "pausa · modello: già chiesto un momento fa"  # a real status (app.js, the model asked twice)
data = tempfile.mkdtemp(prefix="voce-wd-")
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
now = int(time.time())
WATCHD = {"watches": [{"name": f"w{i}", "state": "restarting" if i == 0 else "up", "since": now - 3600, "lines": 3, "restarts": 0}
                      for i in range(6)],
          "tasks": [{"id": f"0000000{i}", "kind": "at", "tz": "UTC", "next": now + 3600, "prompt": "p"} for i in range(3)], "more": 0}
BUDGET = {"at": now, "level": 0, "lines": [], "today": {"spent": 12, "budget": 20}}
SUB = lambda i, **o: {"desc": f"s{i}", "model": "claude-opus-5-5", "start": now - 60, "tool": "Bash", "last": now - 5, **o}
STATES = {
    "idle": {"used": 120000, "window": 1000000, "model": "claude-opus-5-5", "busy": False, "budget": BUDGET, "watchd": WATCHD},
    "full": {"used": 120000, "window": 1000000, "model": "claude-opus-5-5", "busy": True, "budget": BUDGET, "watchd": WATCHD,
             "subs": [SUB(i) for i in range(3)] + [SUB(i, wait=True, bg=1) for i in range(3, 5)]},
}
post("api/reply", {"text": "una risposta"})

GEOM = """() => {
  const $ = (id) => document.getElementById(id), q = (x) => Math.round(x * 10) / 10;
  const box = (el) => { const r = el.getBoundingClientRect(); return [q(r.left), q(r.top), q(r.width), q(r.height)]; };
  const st = $('status'), rg = document.createRange();
  rg.selectNodeContents(st);
  const lines = new Set([...rg.getClientRects()].map((r) => Math.round(r.top))).size;
  return {
    header: q(document.querySelector('header').getBoundingClientRect().height), line2: box($('line2')),
    kids: [...$('line2').children].filter((c) => !c.hidden).map((c) => [c.id, ...box(c)]),
    status: { text: st.textContent, box: box(st), lines, cut: st.scrollWidth > st.clientWidth || st.scrollHeight > st.clientHeight },
    wd: { box: box($('wd')), items: [...$('wd').children].map((c) => [c.textContent, c.className, ...box(c)]),
          dir: getComputedStyle($('wd')).flexDirection, text: $('wd').textContent },
    // each icon: its size, and its glyph's box (a range over its text: the advance and the font's height, whatever the
    // element's own box)
    icons: Object.fromEntries([...document.querySelectorAll('header i.ico')].filter((i) => i.offsetParent).map((i) => {
      const g = document.createRange();
      g.selectNodeContents(i);
      return [i.textContent, [getComputedStyle(i).fontSize, ...box(g)]];
    })),
    scrollW: document.documentElement.scrollWidth,
  };
}"""
HIT = """() => {
  const r = document.getElementById('wd').getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const pts = [[0, 0], [-21, -21], [21, -21], [-21, 21], [21, 21], [0, -21], [0, 21], [-21, 0], [21, 0]];
  return pts.map(([dx, dy]) => { const e = document.elementFromPoint(cx + dx, cy + dy); return e && e.closest('#wd') ? true : `${e ? e.id || e.tagName : '-'}@${Math.round(cx + dx)},${Math.round(cy + dy)}`; });
}"""
# the ink of a screenshot's clip: the bounding box of the pixels that differ from its top-left pixel (the background), in
# CSS px (dpr 2). The PNG decoded here (8-bit RGB or RGBA, not interlaced: what Chromium writes)
def ink(png, dpr=2):
    pos, idat, w = 8, b"", 0
    while pos < len(png):
        n, kind = struct.unpack(">I4s", png[pos:pos + 8])
        body = png[pos + 8:pos + 8 + n]
        if kind == b"IHDR":
            w, h, depth, color = struct.unpack(">IIBB", body[:10])
            assert depth == 8 and color in (2, 6), (depth, color)
            bpp = 3 if color == 2 else 4
        elif kind == b"IDAT":
            idat += body
        pos += 12 + n
    raw, rows, prev = zlib.decompress(idat), [], bytearray(w * bpp)
    for y in range(h):
        f, line = raw[y * (w * bpp + 1)], bytearray(raw[y * (w * bpp + 1) + 1:(y + 1) * (w * bpp + 1)])
        for i in range(len(line)):
            a = line[i - bpp] if i >= bpp else 0
            c = prev[i - bpp] if i >= bpp else 0
            pr = a + prev[i] - c
            pa, pb, pc = abs(pr - a), abs(pr - prev[i]), abs(pr - c)
            line[i] = (line[i] + (0, a, prev[i], (a + prev[i]) // 2, a if pa <= pb and pa <= pc else prev[i] if pb <= pc else c)[f]) & 255
        rows.append(line)
        prev = line
    bg = rows[0][:3]
    xs, ys = [], []
    for y, line in enumerate(rows):
        for x in range(w):
            if line[x * bpp:x * bpp + 3] != bg:
                xs.append(x); ys.append(y)
    return [(max(xs) - min(xs) + 1) / dpr, (max(ys) - min(ys) + 1) / dpr] if xs else None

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
        pg = ctx.new_page()
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        cdp = ctx.new_cdp_session(pg)
        try:
            cdp.send("Emulation.setSafeAreaInsetsOverride", {"insets": {"top": top, "bottom": bottom}})
        except Exception as e:
            res[f"{tag} insets"] = f"not emulated: {str(e)[:80]}"
        pg.goto(f"http://127.0.0.1:{port}/a/notes/?t={A}")
        pg.wait_for_timeout(1500)
        for name, state in STATES.items():
            for status in (None, LONG):
                case = f"{tag} {name}{' long' if status else ''}"
                post("api/state", state)
                pg.wait_for_timeout(700)
                own = pg.evaluate("(t) => { const s = document.getElementById('status'), own = s.textContent; if (t) s.textContent = t; return own; }", status)
                G = res[case] = pg.evaluate(GEOM)
                G["hit"] = pg.evaluate(HIT)
                # the icons' ink: the header hidden but the one icon, its glyph's box and 3 px round it
                inks = {}
                for k, (glyph, (_, x, y, w, h)) in enumerate(G["icons"].items()):
                    pg.evaluate("""(k) => { document.querySelector('header').style.visibility = 'hidden';
                      document.querySelectorAll('header i.ico').forEach((i) => { i.style.visibility = ''; });
                      [...document.querySelectorAll('header i.ico')].filter((i) => i.offsetParent)[k].style.visibility = 'visible'; }""", k)
                    png = pg.screenshot(clip={"x": x - 3, "y": y - 3, "width": w + 6, "height": h + 6})
                    inks[glyph] = ink(png)
                G["ink"] = inks
                pg.evaluate("() => { document.querySelector('header').style.visibility = ''; document.querySelectorAll('header i.ico').forEach((i) => { i.style.visibility = ''; }); }")
                # without the counter: as tall?
                pg.evaluate("() => { document.getElementById('wd').hidden = true; }")
                G["header without counter"] = pg.evaluate("() => Math.round(document.querySelector('header').getBoundingClientRect().height * 10) / 10")
                G["status without counter"] = pg.evaluate(GEOM)["status"]
                pg.evaluate("() => { document.getElementById('wd').hidden = false; }")
                hb = pg.evaluate("() => document.querySelector('header').getBoundingClientRect().bottom")
                pg.screenshot(path=os.path.join(OUT, f"{tag}-{name}{'-long' if status else ''}.png"), clip={"x": 0, "y": 0, "width": W, "height": hb + 8})
                pg.evaluate("(t) => { document.getElementById('status').textContent = t; }", own)
                print(case, json.dumps(G, ensure_ascii=False))
                items = G["wd"]["items"]
                check(f"{case}: the counter, 👁 and ⏰", [i[0][:1] for i in items] == ["👁", "⏰"], items)
                check(f"{case}: one row, 👁 left of ⏰", len(items) == 2 and abs((items[0][3] + items[0][5] / 2) - (items[1][3] + items[1][5] / 2)) < 0.5
                      and items[0][2] + items[0][4] <= items[1][2], items)
                ic = G["icons"]
                check(f"{case}: 👁 ⏰ glyph boxes = 🧠 🧾 glyph boxes", len(ic) == 4 and all(v[0] == ic["🧠"][0] and v[3:] == ic["🧠"][3:] for v in ic.values()),
                      {g: [v[0], v[3], v[4]] for g, v in ic.items()})
                check(f"{case}: box >= 44x44", G["wd"]["box"][2] >= 44 and G["wd"]["box"][3] >= 44, G["wd"]["box"])
                check(f"{case}: hit area 42x42 round its centre", all(x is True for x in G["hit"]), G["hit"])
                # the counter's own height takes none of the header's: as tall as without it, the status on as many lines (its
                # width is the status's: fewer px, maybe more lines, printed)
                wo = G["status without counter"]
                print(f"  {case}: status {wo['box'][2]} px, {wo['lines']} lines -> {G['status']['box'][2]} px, {G['status']['lines']} lines; header {G['header without counter']} -> {G['header']}")
                check(f"{case}: the header no taller for the counter's height", G["status"]["lines"] != wo["lines"] or G["header"] == G["header without counter"],
                      f'{G["header without counter"]} -> {G["header"]}')
                check(f"{case}: the status not cut", not G["status"]["cut"], G["status"])
                check(f"{case}: no page wider than the screen", G["scrollW"] == W, G["scrollW"])
        res[f"{tag} errors"] = errs
        check(f"{tag} no page errors", not errs, errs)
        ctx.close()
    b.close()
srv.terminate()
res["ok"] = ok
json.dump(res, open(os.path.join(OUT, "out.json"), "w"), indent=1, ensure_ascii=False)
print("ALL OK" if ok else "NOT ALL OK")
