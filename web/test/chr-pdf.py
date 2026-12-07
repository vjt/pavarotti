# A PDF read inside the page, in a real browser, Chromium or WebKit: a throwaway server.py (HTTPS on localhost, a
# self-signed certificate, scratch data), a log longer than a screen with a reply carrying a synthetic 81-page A4 PDF
# (made here: text in the standard fonts, a table, a figure and the same picture on every page; or the PDF given), a PDF the
# user sent, a file whose name says .pdf and whose bytes do not, at 375x667 and 390x844, device pixels 3 as an iPhone's.
# Measured: PDF.js fetched only at the first PDF opened, never with the page; the time from the tap to the first page
# drawn (the page's own trace), cold and again; the pages as wide as the viewer, at its pixels, drawn (pixels not white),
# the picture they share drawn on each (the synthetic layout: in WebKit, PDF.js's OffscreenCanvas path left it blank);
# the browser's pinch zoom allowed while open, by the viewport (headless Chromium zooms with no pinch gesture, even where
# the page allows it: measured, so no gesture here); scrolled to the end a screen at a time: every page in view drawn on
# the way, the canvases held, their pixels and the browser's memory (PSS of its processes, Linux: this container's); ✕:
# the log at the same scroll position (px), nothing held; ⤴ in the viewer gives the file (a download here); the .bin
# card downloads as before; no console error (a CSP refusal is one) from the first tap on.
# Writes <out>/out.json, <out>/synthetic.pdf and screenshots.
# usage: python3 chr-pdf.py <web dir> <out dir> [chromium|webkit] [pdf]   (Playwright for Python with its browsers; e.g.
# Chromium in the gastone-browser image: docker run --rm --user 1000:1000 --network host -e HOME=/tmp -v <web>:/w:ro
# -v <out>:/o --entrypoint python3 <image> /w/test/chr-pdf.py /w /o chromium; WebKit in mcr.microsoft.com/playwright/
# python:v1.52.0-noble, the playwright package on PYTHONPATH)
import base64, hashlib, json, os, random, re, socket, ssl, subprocess, sys, tempfile, time, urllib.request, zlib
from playwright.sync_api import sync_playwright

WEB, OUT = sys.argv[1:3]
ENGINE = sys.argv[3] if len(sys.argv) > 3 else "chromium"
GIVEN = sys.argv[4] if len(sys.argv) > 4 else None
A, R = "a" * 40, "r" * 40
DPR = 3


def synthetic_pdf(pages=81):
    """A4 pages as a long LaTeX document looks (a heading, justified-looking text, a table every third page, a vector chart
    and a picture on every page, the page number), in the standard fonts, not embedded. Seeded: the same bytes every run."""
    rnd = random.Random(81)
    words = ("della voce pagina sessione risposta telefono messaggio registro modello contesto lettura documento sistema "
             "rete servizio agente file prova misura tempo memoria canvas schermo larghezza altezza punto colonna testo "
             "è più già così perché città qualità").split()
    objs = []

    def add(b):
        objs.append(b)
        return len(objs)

    def stream(raw, extra=b""):
        z = zlib.compress(raw, 9)
        return b"<< /Length %d /Filter /FlateDecode %s>>\nstream\n" % (len(z), extra) + z + b"\nendstream"

    def esc(t):
        out = b""
        for ch in t.encode("cp1252"):
            out += b"\\%03o" % ch if ch > 126 or ch in b"()\\" else bytes([ch])
        return out

    fonts = {n: add(b"<< /Type /Font /Subtype /Type1 /BaseFont /%s /Encoding /WinAnsiEncoding >>" % n.encode())
             for n in ("Times-Roman", "Helvetica-Bold", "Courier")}
    W, H = 320, 200
    px = bytearray()
    for y in range(H):
        px += b"\0"
        for x in range(W):
            px += bytes(((x * 255) // W, (y * 255) // H, ((x ^ y) * 3) & 255))
    img = add(stream(bytes(px),  # each row after a PNG predictor's byte (0: as it is)
                     b"/Type /XObject /Subtype /Image /Width %d /Height %d /ColorSpace /DeviceRGB /BitsPerComponent 8 "
                     b"/DecodeParms << /Predictor 15 /Colors 3 /Columns %d >> " % (W, H, W)))
    res = b"<< /Font << /F1 %d 0 R /F2 %d 0 R /F3 %d 0 R >> /XObject << /Im1 %d 0 R >> >>" % (
        fonts["Times-Roman"], fonts["Helvetica-Bold"], fonts["Courier"], img)
    kids = []
    pages_id = len(objs) + 2 * pages + 1  # the Pages object comes after every page and its content
    for n in range(1, pages + 1):
        c = [b"BT /F2 15 Tf 72 780 Td (%s) Tj ET" % esc(f"{n}. Capitolo di prova numero {n}")]
        y = 752
        lines = 30 if n % 3 == 0 else 38
        for i in range(lines):
            t = " ".join(rnd.choice(words) for _ in range(16))
            c.append(b"BT /F1 10.5 Tf 72 %d Td (%s) Tj ET" % (y, esc(t[:96])))
            y -= 13
        if n % 3 == 0:  # a table: rules and figures in Courier
            top = y - 4
            for r in range(7):
                c.append(b"0.6 w 72 %d m 523 %d l S" % (top - r * 14, top - r * 14))
                if r < 6:
                    cells = "  ".join(f"{rnd.randint(0, 99999):>8}" for _ in range(5))
                    c.append(b"BT /F3 9 Tf 76 %d Td (%s) Tj ET" % (top - r * 14 - 10, esc(cells)))
            y = top - 6 * 14 - 16
        # a chart: a frame and a curve, and the picture beside it
        c.append(b"q 0.2 0.3 0.7 RG 1 w 72 %d 220 120 re S 72 %d m" % (y - 130, y - 70))
        c.append(b" ".join(b"%d %d %d %d %d %d c" % (72 + k * 44 + 15, y - 70 + rnd.randint(-50, 50), 72 + k * 44 + 30,
                                                       y - 70 + rnd.randint(-50, 50), 72 + (k + 1) * 44, y - 70 + rnd.randint(-40, 40))
                           for k in range(5)) + b" S Q")
        c.append(b"q 200 0 0 125 315 %d cm /Im1 Do Q" % (y - 130))
        c.append(b"BT /F1 9 Tf 290 40 Td (%d) Tj ET" % n)
        content = add(stream(b"\n".join(c)))
        kids.append(add(b"<< /Type /Page /Parent %d 0 R /MediaBox [0 0 595.28 841.89] /Resources %s /Contents %d 0 R >>"
                        % (pages_id, res, content)))
    assert add(b"<< /Type /Pages /Kids [%s] /Count %d >>" % (b" ".join(b"%d 0 R" % k for k in kids), pages)) == pages_id
    cat = add(b"<< /Type /Catalog /Pages %d 0 R >>" % pages_id)
    out, offs = bytearray(b"%PDF-1.5\n%\xe2\xe3\xcf\xd3\n"), []
    for i, o in enumerate(objs, 1):
        offs.append(len(out))
        out += b"%d 0 obj\n" % i + o + b"\nendobj\n"
    x = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1) + b"".join(b"%010d 00000 n \n" % o for o in offs)
    out += b"trailer\n<< /Size %d /Root %d 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, cat, x)
    return bytes(out)


PDF_BYTES = open(GIVEN, "rb").read() if GIVEN else synthetic_pdf()
if not GIVEN:
    open(os.path.join(OUT, "synthetic.pdf"), "wb").write(PDF_BYTES)
data = tempfile.mkdtemp(prefix="voce-pdf-")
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
UNVERIFIED = ssl._create_unverified_context()


def post(path, body, ctype="application/json"):
    req = urllib.request.Request(BASE + path, body if isinstance(body, bytes) else json.dumps(body).encode(),
                                 {"Content-Type": ctype, "Authorization": "Bearer " + R})
    return json.load(urllib.request.urlopen(req, context=UNVERIFIED))


for i in range(8):
    post("api/reply", {"text": f"risposta {i}: " + "parole di una risposta abbastanza lunga da andare a capo. " * 2})
sent = post("api/reply-file?name=documento%20lungo.pdf&text=eccolo", PDF_BYTES, "application/octet-stream")
FAKE = b"just text, whatever its name says\n" * 20
fake = post("api/reply-file?name=falso.pdf", FAKE, "application/octet-stream")
for i in range(8, 14):
    post("api/reply", {"text": f"risposta {i}: " + "parole di una risposta abbastanza lunga da andare a capo. " * 2})
res, ok = {"engine": ENGINE, "pdf": {"bytes": len(PDF_BYTES), "given": bool(GIVEN), "stored": sent["file"], "fake": fake["file"]}, "cases": {}}, True


def check(name, cond, info=""):
    global ok
    ok = ok and bool(cond)
    res["cases"][name] = bool(cond)
    print(f"{'ok  ' if cond else 'FAIL'} {name} {info}")


def browsers_dir(exe):
    """where Playwright keeps its browsers: the parent of the <browser>-<revision> directory of exe"""
    d = os.path.realpath(exe)
    while not re.fullmatch(r"[a-z_]+-\d+", os.path.basename(d)):
        d = os.path.dirname(d)
    return os.path.dirname(d) + "/"


def pss(root):
    """kB: the proportional set size of the browser's processes (every process of this container whose program is
    under root)"""
    total = 0
    for pid in filter(str.isdigit, os.listdir("/proc")):
        try:
            if not os.readlink(f"/proc/{pid}/exe").startswith(root):
                continue
            for line in open(f"/proc/{pid}/smaps_rollup"):
                if line.startswith("Pss:"):
                    total += int(line.split()[1])
        except OSError:
            pass
    return total


# the viewer's state: open, sheets, canvases held and their pixels, drawn ones (whole, data-drawn, and pixels not all
# white), the ones whose
# picture is drawn, the first sheet's canvas against the viewer's width
STATE = """() => {
  const d = document.getElementById('pdf'), pages = document.getElementById('pdfpages'), boxes = [...pages.querySelectorAll('.pg')];
  const cs = [...pages.querySelectorAll('canvas')];
  // ink: the canvas shrunk to a few pixels (text averages to grey), any of them not white
  const inked = (c) => { if (!c.width) return false; const t = document.createElement('canvas'); t.width = 40; t.height = 56;
    const g = t.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 40, 56); g.drawImage(c, 0, 0, 40, 56);
    const p = g.getImageData(0, 0, 40, 56).data; for (let i = 0; i < p.length; i += 4) if (p[i] < 245 || p[i + 1] < 245 || p[i + 2] < 245) return true;
    return false; };
  // the synthetic layout's picture (the same XObject on every page): its centre, not white, on a drawn page
  const pic = (i) => { const c = boxes[i].querySelector('canvas'), n = i + 1; if (!c || !c.width) return false;
    let y = 752 - 13 * (n % 3 === 0 ? 30 : 38); if (n % 3 === 0) y = y - 4 - 6 * 14 - 16;
    const s = c.width / 595.28, t = document.createElement('canvas'); t.width = t.height = 1;
    const g = t.getContext('2d'); g.drawImage(c, Math.round(415 * s), Math.round((841.89 - (y - 67.5)) * s), 1, 1, 0, 0, 1, 1);
    const p = g.getImageData(0, 0, 1, 1).data; return !(p[0] > 245 && p[1] > 245 && p[2] > 245); };
  const pr = pages.getBoundingClientRect();
  const inView = boxes.map((b, i) => [i, b.getBoundingClientRect()]).filter(([, r]) => r.bottom > pr.top && r.top < pr.bottom).map(([i]) => i);
  const c0 = boxes[0] && boxes[0].querySelector('canvas');
  return { open: d.open, sheets: boxes.length, held: cs.length, px: cs.reduce((a, c) => a + c.width * c.height, 0),
           inView, drawnInView: inView.filter((i) => { const c = boxes[i].querySelector('canvas'); return c && 'drawn' in boxes[i].dataset && inked(c); }),
           picInView: inView.filter((i) => pic(i)),
           w: pages.clientWidth, c0w: c0 ? c0.width : null, c0css: c0 ? c0.getBoundingClientRect().width : null,
           c0ink: c0 ? inked(c0) : false, name: document.getElementById('pdfname').textContent, msg: document.getElementById('pdfmsg').textContent,
           vp: document.querySelector('meta[name=viewport]').content, top: pages.scrollTop, end: pages.scrollHeight - pages.clientHeight,
           heap: performance.memory ? performance.memory.usedJSHeapSize : null };
}"""
FPS = """() => new Promise((r) => { let n = 0; const t0 = performance.now();
  const f = () => { n++; if (performance.now() - t0 < 1000) requestAnimationFrame(f); else r(n); }; requestAnimationFrame(f); })"""
SETTLED = f"() => {{ const s = ({STATE})(); return s.drawnInView.length === s.inView.length; }}"


def wait(pg, js, timeout):
    """until js is true in the page, polled (wait_for_function builds its predicate with an eval, which the page's CSP
    refuses); False when the time is up"""
    end = time.time() + timeout
    while not pg.evaluate(js):
        if time.time() > end:
            return False
        pg.wait_for_timeout(50)
    return True


with sync_playwright() as pw:
    bt = getattr(pw, ENGINE)
    b = bt.launch(headless=True)
    ROOT = browsers_dir(bt.executable_path)
    for W, H in ((375, 667), (390, 844)):
        tag = f"{ENGINE} {W}x{H}"
        opts = dict(viewport={"width": W, "height": H}, device_scale_factor=DPR, color_scheme="dark", has_touch=True,
                    ignore_https_errors=True, accept_downloads=True)
        if ENGINE == "chromium":
            opts["is_mobile"] = True
        ctx = b.new_context(**opts)
        pg = ctx.new_page()
        errs, traces, reqs, warns = [], [], [], []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.on("console", lambda m: (errs if m.type == "error" else warns).append(f"{m.text} @{m.location.get('url', '')}")
              if m.type in ("error", "warning") else None)
        pg.on("request", lambda q: traces.append(json.loads(q.post_data)["ev"].split(" ", 1)[1]) if q.url.endswith("/api/trace") else None)
        ctx.on("request", lambda q: reqs.append(q.url))  # the worker's own fetch too
        pg.goto(f"{BASE}?t={A}")
        pg.wait_for_timeout(1500)
        state = lambda: pg.evaluate(STATE)
        trace = lambda pre: [t for t in traces if t.startswith(pre)]
        # at load, before any PDF: the service worker's registration, refused over the throwaway certificate (measured:
        # "Failed to register a ServiceWorker ... An SSL certificate error occurred when fetching the script"); kept apart
        loaded = res[f"{tag} errors at load"] = list(errs)
        card = pg.locator("#log button.file").first
        check(f"{tag} the PDF's card, as before", card.inner_text().startswith("📄 documento lungo.pdf"), card.inner_text())
        check(f"{tag} PDF.js not fetched with the page", not any("/pdfjs/" in u for u in reqs), [u for u in reqs if "/pdfjs/" in u])
        check(f"{tag} the hidden viewer's autofocus takes no focus at load", pg.evaluate("() => !document.activeElement.closest('#pdf')"),
              pg.evaluate("() => document.activeElement.id || document.activeElement.tagName"))
        # the card in the middle of the log, read back from the end
        pg.evaluate("() => { const l = document.getElementById('log'), c = l.querySelector('button.file');"
                    " l.scrollTop += c.getBoundingClientRect().top - l.getBoundingClientRect().top - l.clientHeight / 2; }")
        pg.wait_for_timeout(300)
        POS = "() => { const l = document.getElementById('log'); return [l.scrollTop, l.querySelector('button.file').getBoundingClientRect().top]; }"
        pos0 = pg.evaluate(POS)
        check(f"{tag} the card in view, the log read back from its end", 0 < pos0[1] < H and pos0[0] > 0, pos0)
        mem0 = pss(ROOT)
        card.tap()
        wait(pg, "() => document.querySelectorAll('#pdfpages .pg canvas').length > 0 || !document.getElementById('pdfmsg').hidden && document.getElementById('pdfmsg').textContent.startsWith('non')", 60)
        t_end = time.time() + 60
        while not trace("pdf first") and not trace("pdf fail") and time.time() < t_end:
            pg.wait_for_timeout(50)
        first = trace("pdf first")
        res[f"{tag} traces cold"] = [t for t in traces if t.startswith("pdf")]
        cold = int(first[0].split("ms=")[1]) if first else None
        check(f"{tag} cold: the first page drawn", cold is not None, res[f"{tag} traces cold"])
        wait(pg, "() => document.querySelectorAll('#pdfpages .pg').length === 81 || document.getElementById('pdfmsg').textContent.startsWith('non')", 60)
        wait(pg, SETTLED, 60)  # the pages in view whole (the first one drawn may be the second page)
        S = res[f"{tag} open"] = state()
        mem1 = pss(ROOT)
        posT = pg.evaluate(POS)
        check(f"{tag} PDF.js's worker running", len(pg.workers) == 1, [w.url for w in pg.workers])
        print(tag, "open:", {k: S[k] for k in ("sheets", "held", "px", "inView", "drawnInView", "w", "c0w", "c0css", "msg")})
        pdfjs_reqs = [u.split("/a/notes/")[1] for u in reqs if "/pdfjs/" in u]
        check(f"{tag} PDF.js and its worker fetched at the tap, once each", sorted(pdfjs_reqs) == ["pdfjs/pdf.min.mjs", "pdfjs/pdf.worker.min.mjs"], pdfjs_reqs)
        check(f"{tag} the viewer open over the app, its name", S["open"] and S["name"] == "documento lungo.pdf" and not S["msg"], (S["name"], S["msg"]))
        check(f"{tag} the focus on the pages (keys scroll them), no button ringed", pg.evaluate("() => document.activeElement.id") == "pdfpages",
              pg.evaluate("() => document.activeElement.id || document.activeElement.tagName"))
        check(f"{tag} 81 sheets, one per page", S["sheets"] == 81, S["sheets"])
        check(f"{tag} the page as wide as the viewer, at its pixels", S["c0w"] == round(S["w"] * DPR) and abs(S["c0css"] - S["w"]) < 0.5,
              f"canvas {S['c0w']} px for {S['w']} css (css width {S['c0css']})")
        check(f"{tag} the pages in view drawn (ink)", S["inView"] and S["drawnInView"] == S["inView"], (S["inView"], S["drawnInView"]))
        check(f"{tag} the picture every page shares drawn on each page in view (the synthetic layout)", GIVEN or S["picInView"] == S["inView"],
              (S["inView"], S["picInView"]))
        check(f"{tag} the viewport lets a pinch zoom while open", "user-scalable=no" not in S["vp"] and "maximum-scale=8" in S["vp"], S["vp"])
        pg.screenshot(path=os.path.join(OUT, f"pdf-{ENGINE}-{W}x{H}-first.png"))
        # the frames this browser gives the page meanwhile: IntersectionObserver's notes and PDF.js's drawing wait for
        # them (headless WebKit gives few: its times are bound by them, not by the work)
        fps = res[f"{tag} frames per second, open"] = pg.evaluate(FPS)
        # to the end, a screen at a time: what is held on the way, and every page in view drawn once it settles
        held_max, px_max, undrawn, steps, mems, nopic = 0, 0, [], 0, [], set()
        while True:
            S = state()
            if S["top"] >= S["end"] - 1:
                break
            pg.evaluate("() => { const p = document.getElementById('pdfpages'); p.scrollTop += p.clientHeight; }")
            steps += 1
            if not wait(pg, SETTLED, 30):
                undrawn.append(steps)
            S = state()
            held_max, px_max = max(held_max, S["held"]), max(px_max, S["px"])
            nopic |= set(S["inView"]) - set(S["picInView"])
            if steps % 10 == 0:
                mems.append(pss(ROOT))
        pg.wait_for_timeout(500)
        S = res[f"{tag} end"] = state()
        mem2 = pss(ROOT)
        last_drawn = 80 in S["drawnInView"]
        check(f"{tag} scrolled to the end ({steps} screens): every page in view drawn on the way", not undrawn and last_drawn,
              f"undrawn at {undrawn}, last page drawn {last_drawn}")
        check(f"{tag} the shared picture drawn on every page on the way (the synthetic layout)", GIVEN or not nopic, sorted(nopic))
        res[f"{tag} pages without the picture"] = sorted(nopic)
        check(f"{tag} held: a few pages' pixels, never all of them", held_max < 81 and S["held"] < 81,
              f"at most {held_max} canvases, {px_max * 4 / 2**20:.1f} MB of pixels; at the end {S['held']}, {S['px'] * 4 / 2**20:.1f} MB")
        pg.screenshot(path=os.path.join(OUT, f"pdf-{ENGINE}-{W}x{H}-end.png"))
        pg.locator("#pdfclose").tap()
        pg.wait_for_timeout(500)
        S = res[f"{tag} closed"] = state()
        pos1 = pg.evaluate(POS)
        mem3 = pss(ROOT)
        check(f"{tag} ✕: closed, nothing held, the viewport as before", not S["open"] and S["sheets"] == 0 and S["held"] == 0 and "user-scalable=no" in S["vp"],
              {k: S[k] for k in ("open", "sheets", "held", "vp")})
        check(f"{tag} the log behind the viewer never moved, and ✕ leaves it where it was (px)", posT == pos0 and pos1 == pos0,
              f"scrollTop {pos0[0]} → {posT[0]} open → {pos1[0]} closed, card top {pos0[1]} → {posT[1]} → {pos1[1]}")
        closed = trace("pdf close")
        check(f"{tag} closed traced: every page drawn whole at least once on the way", closed and int(closed[0].split("drawn=")[1].split()[0]) >= 81, closed)
        check(f"{tag} ✕: its worker gone", not pg.workers, [w.url for w in pg.workers])
        heap = [res[f"{tag} end"]["heap"], S["heap"]]
        if ENGINE == "chromium":  # what stays once collected: Chromium only
            cdp = ctx.new_cdp_session(pg)
            cdp.send("HeapProfiler.collectGarbage")
            pg.wait_for_timeout(500)
            heap.append(pg.evaluate("() => performance.memory.usedJSHeapSize"))
            mem3 = [mem3, pss(ROOT)]
        res[f"{tag} memory kB (PSS: before, first page, end, closed[, collected])"] = [mem0, mem1, mem2, mem3]
        res[f"{tag} memory kB every 10 screens"] = mems
        res[f"{tag} JS heap bytes (end, closed[, collected])"] = heap
        print(f"{tag} JS heap MB (end, closed, collected): {[round(h / 2**20, 1) for h in heap if h]}")
        # again: PDF.js already here (its worker fetched again: the document and its worker went at the close)
        n0 = len(traces)
        card.tap()
        t_end = time.time() + 60
        while not [t for t in traces[n0:] if t.startswith("pdf first")] and time.time() < t_end:
            pg.wait_for_timeout(50)
        warm_t = [t for t in traces[n0:] if t.startswith("pdf first")]
        warm = int(warm_t[0].split("ms=")[1]) if warm_t else None
        check(f"{tag} again: the first page drawn", warm is not None, traces[n0:])
        res[f"{tag} first page ms (cold, again)"] = [cold, warm]
        print(f"{tag} first page: cold {cold} ms, again {warm} ms ({fps} frames/s open); PSS kB {[mem0, mem1, mem2, mem3]}, every 10 screens {mems}")
        # ⤴ in the viewer: the card's way out (here a download, the PDF's own name and bytes)
        with pg.expect_download(timeout=10000) as dl:
            pg.locator("#pdfshare").tap()
        d = dl.value
        got = open(d.path(), "rb").read()
        check(f"{tag} ⤴ gives the file (download: its name, its bytes)", d.suggested_filename == "documento lungo.pdf" and got == PDF_BYTES,
              (d.suggested_filename, len(got)))
        pg.keyboard.press("Escape")
        pg.wait_for_timeout(300)
        check(f"{tag} Esc closes it", not pg.evaluate("() => document.getElementById('pdf').open"))
        # a file named .pdf whose bytes are not: a card that downloads, no viewer
        fake_card = pg.locator("#log button.file").nth(1)
        with pg.expect_download(timeout=10000) as dl:
            fake_card.tap()
        check(f"{tag} the .bin named falso.pdf: downloaded, no viewer", dl.value.suggested_filename == "falso.pdf" and not pg.evaluate("() => document.getElementById('pdf').open"),
              dl.value.suggested_filename)
        # a PDF the user sends: its card opens the viewer too
        n0 = len(traces)
        pg.evaluate("""async (b64) => { const b = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
          await fetch('api/file?name=' + encodeURIComponent('mio.pdf'), { method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body: b }); }""",
                    base64.b64encode(synthetic_pdf(3)).decode())
        wait(pg, "() => [...document.querySelectorAll('#log .msg.user button.file')].some((b) => b.textContent.includes('mio.pdf'))", 10)
        pg.locator("#log .msg.user button.file").last.tap()
        t_end = time.time() + 30
        while not [t for t in traces[n0:] if t.startswith("pdf first")] and time.time() < t_end:
            pg.wait_for_timeout(50)
        S = state()
        check(f"{tag} the user's own PDF opens the viewer", S["open"] and S["name"] == "mio.pdf" and S["sheets"] == 3 and S["c0ink"], (S["name"], S["sheets"]))
        pg.locator("#pdfclose").tap()
        pg.wait_for_timeout(300)
        # no console error (a CSP refusal is one), no page error, from the first PDF on. WebKit logs one each time the
        # viewport changes (a viewer opens or closes: the picture's too) for a key it does not know, which index.html sets
        # for Chromium: not an error of this page
        later = [x for x in errs[len(loaded):] if not x.startswith('Viewport argument key "interactive-widget" not recognized')]
        check(f"{tag} no console or page error from the first tap on", not later, later[:5])
        res[f"{tag} warnings"] = sorted(set(warns))[:20]
        res[f"{tag} traces"] = [t for t in traces if t.startswith("pdf")]
        ctx.close()
    b.close()
srv.terminate()
json.dump(res, open(os.path.join(OUT, "out.json"), "w"), indent=1, ensure_ascii=False)
print("ALL OK" if ok else "SOME FAILED")
sys.exit(0 if ok else 1)
