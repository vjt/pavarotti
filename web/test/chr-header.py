# The header's one row in real Chromium layout: a throwaway server.py (plain HTTP on localhost, scratch data, two agents
# with avatars), on a phone (375x812, dark, the notch's insets) and a desktop (1280x800, light). A person of one agent
# (bob, publisher) and one of both (alice, admin); the session idle (💤) and at its fullest (✨, ✨3, ⏳2), its watches
# (one restarting: «5/6», the widest) and tasks, the budget (🧾 shows, ⚠ too); the page's own status and an error
# («invio fallito», ❗ on the glyph's corner); a long name. Measured: every control of the header on one row, the header as tall in every case (and
# before any state), the counter one item over the other, each by its bar (👁 by 🧠, ⏰ by 🧾), its box and hit area (a
# 44 px square round its centre), its icons' glyph boxes and ink against the bars', the glyphs by the name never cut
# (the name gives way), no page wider than the screen. Screenshots of the header, of the agents' list it opens and of
# the state panel with the error.
# Writes <out>/out.json, <out>/srv-*.log and the PNGs. A colour emoji font makes the glyphs emoji (the image has none):
# mount one, e.g. Noto Color Emoji, at /usr/share/fonts/truetype/noto/.
# usage: python3 chr-header.py <web dir> <out dir>   (Playwright for Python, with its Chromium; e.g. the gastone-browser
# image: docker run --rm --user 1000:1000 -e HOME=/tmp -v <web>:/w:ro -v <out>:/o
# -v <NotoColorEmoji.ttf>:/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf:ro --entrypoint python3 <image>
# /w/test/chr-header.py /w /o)
import hashlib, json, os, socket, struct, subprocess, sys, tempfile, time, urllib.request, zlib
from playwright.sync_api import sync_playwright

WEB, OUT = sys.argv[1:3]
A, B, R = "a" * 40, "b" * 40, "r" * 40
sha = lambda t: hashlib.sha256(t.encode()).hexdigest()
# an avatar each: a flat 180x180 PNG of one colour
def png(rgb, n=180):
    chunk = lambda k, b: struct.pack(">I", len(b)) + k + b + struct.pack(">I", zlib.crc32(k + b))
    raw = b"".join(b"\0" + bytes(rgb) * n for _ in range(n))
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", n, n, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")
# a server of its own for each page, on scratch data: its agent has no state until the page has been measured without one
srv, port = None, 0
def serve(tag):
    global srv, port
    if srv:
        srv.terminate()
        srv.wait()
    data = tempfile.mkdtemp(prefix="voce-header-")
    json.dump({"agents": [{"id": "notes", "title": "Notes"}, {"id": "claude", "title": "Claude"}],
               "users": [{"id": "alice", "name": "alice", "role": "admin", "token_sha256": sha(A), "agents": ["notes", "claude"]},
                         {"id": "bob", "name": "bob", "role": "publisher", "token_sha256": sha(B), "agents": ["notes"]}]},
              open(os.path.join(data, "agents.json"), "w"))
    for agent, rgb in (("notes", (46, 125, 220)), ("claude", (217, 119, 87))):
        os.makedirs(os.path.join(data, agent))
        open(os.path.join(data, agent, "icon-180.png"), "wb").write(png(rgb))
    s = socket.socket(); s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]; s.close()
    env = dict(os.environ, VOCE_REPLY_TOKEN=R, VOCE_DATA=data, VOCE_PORT=str(port), VOCE_CERT="")
    srv = subprocess.Popen([sys.executable, os.path.join(WEB, "server.py")], env=env, stderr=open(os.path.join(OUT, f"srv-{tag}.log"), "w"))
    time.sleep(1.5)
    post("notes", "api/reply", {"text": "una risposta"})
    post("claude", "api/state", {**STATES["busy"], "subs": []})  # the other agent, at work: its sparkles in alice's list
def post(agent, path, body):
    urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{port}/a/{agent}/{path}", json.dumps(body).encode(),
                           {"Content-Type": "application/json", "Authorization": "Bearer " + R}))
now = int(time.time())
WATCHD = {"watches": [{"name": f"w{i}", "state": "restarting" if i == 0 else "up", "since": now - 3600, "lines": 3, "restarts": 0}
                      for i in range(6)],
          "tasks": [{"id": f"0000000{i}", "kind": "at", "tz": "UTC", "next": now + 3600, "prompt": "p"} for i in range(3)], "more": 0}
BUDGET = {"at": now, "level": 1, "lines": ["settimana 41% (linea 38%)"], "today": {"spent": 12, "budget": 20},
          "session": {"pct": 45, "reset": now + 7200, "level": 0}}
SUB = lambda i, **o: {"desc": f"s{i}", "model": "claude-opus-5-5", "start": now - 60, "tool": "Bash", "last": now - 5, **o}
MODELS = ["opus", "sonnet", "haiku"]
STATES = {
    "idle": {"used": 120000, "window": 1000000, "model": "claude-opus-5-5", "busy": False, "budget": BUDGET, "watchd": WATCHD,
             "models": MODELS},
    "busy": {"used": 260000, "window": 1000000, "model": "claude-opus-5-5", "busy": True, "budget": BUDGET, "watchd": WATCHD,
             "models": MODELS, "work": {"since": now - 40, "what": "Thinking…"}, "bg": 2, "waits": ["build", "deploy"],
             "subs": [SUB(i) for i in range(3)] + [SUB(i, wait=True, bg=1) for i in range(3, 5)]},
}
ERROR = "invio fallito: HTTP 502"

GEOM = """() => {
  const $ = (id) => document.getElementById(id), q = (x) => Math.round(x * 10) / 10;
  const box = (el) => { const r = el.getBoundingClientRect(); return [q(r.left), q(r.top), q(r.width), q(r.height)]; };
  const hd = document.querySelector('header'), shown = (el) => el && !el.hidden && el.getClientRects().length > 0;
  const kids = [...hd.children].filter((c) => c.id !== 'pop' && shown(c));
  const glyphs = ['status', 'busy', 'unread', 'plock'].map($).filter(shown);
  const who = $('who').getBoundingClientRect();
  const meters = [...document.querySelectorAll('#meters .meter')].filter(shown);
  return {
    header: q(hd.getBoundingClientRect().height), row: kids.map((c) => [c.id || c.tagName, ...box(c)]),
    who: box($('who')), title: { box: box($('title')), cut: $('title').scrollWidth > $('title').clientWidth },
    // the glyphs by the name: inside the name's block, none cut
    glyphs: glyphs.map((g) => { const r = g.getBoundingClientRect(); return [g.id, q(r.left), q(r.right), r.right <= who.right + .5 && r.left >= who.left - .5]; }),
    status: { text: $('status').textContent, title: $('status').title, cls: $('status').className },
    session: shown($('session')) ? box($('session')) : null, meters: meters.map(box),
    wd: shown($('wd')) ? { box: box($('wd')), items: [...$('wd').children].map((c) => [c.textContent, c.className, ...box(c)]),
                           dir: getComputedStyle($('wd')).flexDirection } : null,
    // each icon: its size, and its glyph's box (a range over its text: the advance and the font's height)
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
# CSS px. The PNG decoded here (8-bit RGB or RGBA, not interlaced: what Chromium writes)
def ink(png, dpr):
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

def header_shot(pg, path, W, extra=None):
    """The header (and what hangs under it: the open panel) to a PNG."""
    hb = pg.evaluate("""() => Math.max(document.querySelector('header').getBoundingClientRect().bottom,
                                       document.getElementById('pop').hidden ? 0 : document.getElementById('pop').getBoundingClientRect().bottom)""")
    pg.screenshot(path=os.path.join(OUT, path), clip={"x": 0, "y": 0, "width": W, "height": hb + 8})

with sync_playwright() as pw:
    b = pw.chromium.launch(headless=True)
    for W, H, top, bottom, scheme, mobile in ((375, 812, 47, 34, "dark", True), (1280, 800, 0, 0, "light", False)):
        dpr = 2 if mobile else 1
        for who, token in (("one", B), ("two", A)):
            tag = f"{W}x{H}-{who}"
            serve(tag)
            ctx = b.new_context(viewport={"width": W, "height": H}, device_scale_factor=dpr, color_scheme=scheme, has_touch=mobile, is_mobile=mobile)
            pg = ctx.new_page()
            errs = []
            pg.on("pageerror", lambda e: errs.append(str(e)))
            pg.on("dialog", lambda d: d.dismiss())  # never a confirm() answered here: nothing is cleared
            if mobile:
                cdp = ctx.new_cdp_session(pg)
                try:
                    cdp.send("Emulation.setSafeAreaInsetsOverride", {"insets": {"top": top, "bottom": bottom}})
                except Exception as e:
                    res[f"{tag} insets"] = f"not emulated: {str(e)[:80]}"
            pg.goto(f"http://127.0.0.1:{port}/a/notes/?t={token}")
            pg.wait_for_timeout(1500)
            heights = {"before any state": pg.evaluate("() => Math.round(document.querySelector('header').getBoundingClientRect().height * 10) / 10")}
            header_shot(pg, f"{tag}-nostate.png", W)
            for name, state in STATES.items():
                for status in (None, ERROR):
                    case = f"{tag} {name}{' error' if status else ''}"
                    post("notes", "api/state", state)
                    pg.wait_for_timeout(700)
                    pg.evaluate("(e) => conv(e || '', Boolean(e))", status)
                    G = res[case] = pg.evaluate(GEOM)
                    heights[case] = G["header"]
                    G["hit"] = pg.evaluate(HIT)
                    inks = {}
                    for k, (glyph, (_, x, y, w, h)) in enumerate(G["icons"].items()):
                        pg.evaluate("""(k) => { document.querySelector('header').style.visibility = 'hidden';
                          [...document.querySelectorAll('header i.ico')].filter((i) => i.offsetParent)[k].style.visibility = 'visible'; }""", k)
                        inks[glyph] = ink(pg.screenshot(clip={"x": x - 3, "y": y - 3, "width": w + 6, "height": h + 6}), dpr)
                        pg.evaluate("() => { document.querySelector('header').style.visibility = ''; document.querySelectorAll('header i.ico').forEach((i) => { i.style.visibility = ''; }); }")
                    G["ink"] = inks
                    header_shot(pg, f"{tag}-{name}{'-error' if status else ''}.png", W)
                    print(case, json.dumps(G, ensure_ascii=False))
                    hd = G["header"]
                    # one row: every control's vertical centre within a px of the name's block's
                    mid = G["who"][1] + G["who"][3] / 2
                    check(f"{case}: one row", all(abs(r[2] + r[4] / 2 - mid) < 1 for r in G["row"]), G["row"])
                    check(f"{case}: the bars fit the row", G["session"][3] <= G["who"][3] + .5, f'{G["session"]} {G["who"]}')
                    check(f"{case}: the glyphs by the name whole, inside its block", all(g[3] for g in G["glyphs"]), G["glyphs"])
                    check(f"{case}: the status a glyph, its words in its title, ❗ (its class) on an error", G["status"]["text"] == "⏸\uFE0F"
                          and G["status"]["title"] == (f"pausa · {status}" if status else "pausa") and G["status"]["cls"] == ("bad" if status else ""),
                          G["status"])
                    # ❗ is a badge: nothing after the glyph moves when it comes
                    if status:
                        check(f"{case}: the sparkles where they were without the error", G["glyphs"] == res[case[:-len(" error")]]["glyphs"],
                              f'{res[case[:-len(" error")]]["glyphs"]} -> {G["glyphs"]}')
                    items = G["wd"]["items"]
                    check(f"{case}: the counter, 👁 over ⏰, at one left edge", [i[0][:1] for i in items] == ["👁", "⏰"] and G["wd"]["dir"] == "column"
                          and items[0][3] + items[0][5] <= items[1][3] + .5 and abs(items[0][2] - items[1][2]) < .5, items)
                    m = G["meters"]
                    check(f"{case}: 👁 by 🧠, ⏰ by 🧾 (their lines' centres)", len(m) == 2
                          and all(abs((it[3] + it[5] / 2) - (mm[1] + mm[3] / 2)) < 1 for it, mm in zip(items, m)), f"{items} {m}")
                    check(f"{case}: right of the bars", G["wd"]["box"][0] >= G["session"][0] + G["session"][2] - .5, f'{G["wd"]["box"]} {G["session"]}')
                    ic = G["icons"]
                    check(f"{case}: 👁 ⏰ glyph boxes = 🧠 🧾 glyph boxes", len(ic) == 4 and all(v[0] == ic["🧠"][0] and v[3:] == ic["🧠"][3:] for v in ic.values()),
                          {g: [v[0], v[3], v[4]] for g, v in ic.items()})
                    check(f"{case}: counter box >= 44x44", G["wd"]["box"][2] >= 44 and G["wd"]["box"][3] >= 44, G["wd"]["box"])
                    check(f"{case}: hit area 44x44 round its centre", all(x is True for x in G["hit"]), G["hit"])
                    check(f"{case}: no page wider than the screen", G["scrollW"] == W, G["scrollW"])
            pg.evaluate("() => conv('')")
            # a long name: it gives way, the glyphs after it stay whole
            pg.evaluate("() => { document.getElementById('title').textContent = 'Un agente dal nome lunghissimo, davvero troppo'; }")
            G = res[f"{tag} long name"] = pg.evaluate(GEOM)
            heights[f"{tag} long name"] = G["header"]
            check(f"{tag} long name: cut with an ellipsis{' (room enough here)' if not mobile else ''}", G["title"]["cut"] or not mobile, G["title"])
            check(f"{tag} long name: the glyphs after it whole", all(g[3] for g in G["glyphs"]), G["glyphs"])
            check(f"{tag} long name: no page wider than the screen", G["scrollW"] == W, G["scrollW"])
            header_shot(pg, f"{tag}-longname.png", W)
            pg.evaluate("() => { document.getElementById('title').textContent = 'Notes'; }")
            check(f"{tag}: the header as tall in every case, before any state too", len(set(heights.values())) == 1, heights)
            # the agents' list a tap on the name opens: ↺ on each row (who may act), the model under the front one's name
            pg.click("#title")
            pg.wait_for_timeout(300)
            L = pg.evaluate("""() => ({ cls: document.getElementById('pop').className,
              rows: [...document.querySelectorAll('#pop .row')].map((r) => [...r.children].map((c) => c.className)),
              model: (document.querySelector('#pop .model') || {}).textContent || null,
              boxes: [...document.querySelectorAll('#pop .row button.clear, #pop .row button.bell')].map((c) => { const r = c.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; }) })""")
            res[f"{tag} list"] = L
            check(f"{tag}: the name opens the list, ↺ and the bell on each row, the model under the front one", L["cls"] == "agents"
                  and len(L["rows"]) == (1 if who == "one" else 2) and all(r[-2:] == ["clear", "bell"] for r in L["rows"]) and L["model"] == "Opus 5.5", L)
            check(f"{tag}: ↺ and the bell a thumb's box", all(w >= 44 and h >= 44 for w, h in L["boxes"]), L["boxes"])
            header_shot(pg, f"{tag}-agents.png", W)
            pg.click("#log", position={"x": 20, "y": 200})
            # the state panel, the error on its first line
            pg.evaluate(f"() => conv({json.dumps(ERROR)}, true)")
            pg.click("#status")
            pg.wait_for_timeout(300)
            first = pg.evaluate("() => { const p = document.querySelector('#pop > p'); return [p.textContent, getComputedStyle(p).color, p.className]; }")
            res[f"{tag} state first"] = first
            check(f"{tag}: a tap on the glyph opens the state panel, the error whole and red first", first[0].endswith(f"pausa · {ERROR}") and first[2] == "bad", first)
            header_shot(pg, f"{tag}-state-error.png", W)
            res[f"{tag} errors"] = errs
            check(f"{tag} no page errors", not errs, errs)
            ctx.close()
    b.close()
srv.terminate()
res["ok"] = ok
json.dump(res, open(os.path.join(OUT, "out.json"), "w"), indent=1, ensure_ascii=False)
print("ALL OK" if ok else "NOT ALL OK")
