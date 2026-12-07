// a PDF's card opens it here (#pdf): PDF.js loaded at the first PDF and never before, the pages as sheets of their own
// size, drawn as they come near the screen at its pixels and let go as they leave, drawn again at a new width; ⤴ the
// card's way out; ✕ lets everything go. A PDF is the server's stored name, never the file's own; other cards as before.
// PDF.js itself is a fake here (jsdom runs no import()): chr-pdf.py runs the real one in Chromium and WebKit.
// usage: bun test-pdf.js <app.js> <index.html>
const fs = require("fs");
const { page, sleep } = require("./harness.js");
const [appPath, htmlPath] = process.argv.slice(2);
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : "  " + extra}`); };
const T = "2026-12-07T15:00:00Z";
const IMPORT = 'import("./pdfjs/pdf.min.mjs")';
const ENTRIES = [
  { id: "r1", who: "claude", time: T, text: "prima" },
  { id: "f1", who: "claude", time: T, text: "eccolo", file: "20261207T150000000-aaaaaaaa.pdf", filename: "documento.pdf", size: 4000 },
  { id: "f2", who: "user", time: T, text: "", file: "20261207T150000000-bbbbbbbb.pdf", filename: "mio.pdf", size: 3000, from: "alice" },
  { id: "f3", who: "claude", time: T, text: "", file: "20261207T150000000-cccccccc.bin", filename: "falso.pdf", size: 100 },
  { id: "f4", who: "claude", time: T, text: "", file: "20261207T150000000-dddddddd.zip", filename: "a.zip", size: 100 },
  { id: "f5", who: "claude", time: T, text: "", file: "20261207T150000000-eeeeeeee.pdf", filename: "rotto.pdf", size: 10 },
  { id: "f6", who: "claude", time: T, text: "", file: "20261207T150000000-ffffffff.pdf", filename: "nuovo.pdf", size: 10 },
  { id: "i1", who: "claude", time: T, text: "", image: "20261207T150000000-11111111.png" },
];
const BYTES = { aaaaaaaa: "%PDF-1.5 documento", bbbbbbbb: "%PDF-1.5 mio", cccccccc: "testo", dddddddd: "PK zip", eeeeeeee: "%PDF-rotto",
                ffffffff: "%PDF-1.5 nuovo" };
const json = (o, status = 200) => ({ ok: status < 300, status, json: async () => o });
const S = { fetches: [], status: 200, slow: null };
// the fake PDF.js: a document of N pages, A4 but the second landscape; renders that end when the test says
const N = 6, A4 = [595.28, 841.89];
const lib = { GlobalWorkerOptions: {}, loads: 0, importFails: false, tasks: [], renders: [], cleanups: [],
  getDocument(src) {
    const t = { src, destroyed: false, destroy() { t.destroyed = true; return Promise.resolve(); } };
    const bad = new TextDecoder().decode(src.data).includes("rotto");
    t.promise = (S.slow || Promise.resolve()).then(() => {
      if (t.destroyed) throw Object.assign(new Error("Worker was destroyed"), { name: "AbortException" });
      if (bad) throw Object.assign(new Error("Invalid PDF structure."), { name: "InvalidPDFException" });
      return { numPages: N, getPage: async (i) => fakePage(i) };
    });
    lib.tasks.push(t);
    return t;
  } };
function fakePage(i) {
  const [w0, h0] = i === 2 ? [A4[1], A4[0]] : A4;
  const pg = { i, getViewport: ({ scale }) => ({ width: w0 * scale, height: h0 * scale, scale }),
    render({ canvas, viewport }) {
      let done, failed;
      const r = { i, canvas, viewport, cancelled: false, promise: new Promise((a, b) => { done = a; failed = b; }),
        cancel() { r.cancelled = true; failed(Object.assign(new Error("cancelled"), { name: "RenderingCancelledException" })); },
        done: () => done() };
      lib.renders.push(r);
      return r;
    },
    cleanup() { lib.cleanups.push(i); return true; } };
  return pg;
}
const route = async (url, opt, P) => {
  if (url === "/a/notes/api/trace") { P.traces.push(JSON.parse(opt.body).ev.replace(/^\S+ /, "")); return { ok: true }; }
  if (url === "/a/notes/api/history") return json({ agent: { id: "notes" }, me: { name: "alice", role: "admin", speak: true }, entries: ENTRIES, agents: [] });
  const m = /^\/a\/notes\/api\/file\/\d{8}T\d{9}-([0-9a-f]{8})\.\w+$/.exec(url);
  if (m) {
    S.fetches.push(m[1]);
    if (S.status === 401) return { ok: false, status: 401 };
    const body = BYTES[m[1]];
    return { ok: true, status: 200, blob: async () => new P.w.Blob([body], { type: m[1] === "cccccccc" ? "application/octet-stream" : "application/pdf" }) };
  }
  return undefined;
};

(async () => {
  const src = fs.readFileSync(appPath, "utf8");
  check("app.js imports PDF.js where this test hands its fake in (once)", src.split(IMPORT).length === 2);
  const shared = [];
  let io = null, ro = null;
  const open = () => page(appPath, htmlPath, { title: "Notes", url: "https://x/a/notes/", route,
    app: (t) => t.replace(IMPORT, "window.__pdfImport()"),
    before: (P) => {
      const w = P.w;
      w.__pdfImport = () => { lib.loads++; return lib.importFails ? Promise.reject(Object.assign(new Error("no module"), { name: "TypeError" })) : Promise.resolve(lib); };
      // jsdom has no modal dialog, no IntersectionObserver, lays nothing out
      w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
      w.HTMLDialogElement.prototype.close = function () {
        if (!this.hasAttribute("open")) return;
        this.removeAttribute("open");
        this.dispatchEvent(new w.Event("close"));
      };
      w.IntersectionObserver = class { constructor(cb, o) { this.cb = cb; this.o = o; this.seen = new Set(); this.off = false; io = this; }
        observe(el) { this.seen.add(el); } unobserve(el) { this.seen.delete(el); } disconnect() { this.seen.clear(); this.off = true; } };
      w.ResizeObserver = class { constructor(cb) { this.cb = cb; this.on = false; if (cb.toString().includes("pdfPages")) ro = this; }
        observe() { this.on = true; } disconnect() { this.on = false; } };
      w.devicePixelRatio = 3;
      // jsdom's Blob has no arrayBuffer(): the browsers' (a File is one), through its FileReader
      w.Blob.prototype.arrayBuffer = function () {
        return new Promise((ok, no) => { const r = new w.FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(r.error); r.readAsArrayBuffer(this); });
      };
      Object.defineProperty(w.navigator, "standalone", { value: true, configurable: true });
      w.navigator.canShare = (o) => Boolean(o.files);
      w.navigator.share = (o) => { shared.push(o); return Promise.resolve(); };
    } });
  const P = open();
  await sleep(60);
  const w = P.w, d = w.document, $ = (id) => d.getElementById(id), bub = (id) => d.querySelector(`#log .msg[data-id="${id}"]`);
  const card = (id) => bub(id).querySelector("button.file");
  const tap = (el) => {
    el.dispatchEvent(new w.MouseEvent("pointerdown", { bubbles: true, cancelable: true }));
    el.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
  };
  let width = 375;
  Object.defineProperty($("pdfpages"), "clientWidth", { get: () => width, configurable: true });
  const sheets = () => [...$("pdfpages").querySelectorAll(".pg")];
  const near = (i, on = true) => io.cb([{ target: sheets()[i], isIntersecting: on }], io);
  const isOpen = () => $("pdf").hasAttribute("open");
  const vp = () => d.querySelector('meta[name="viewport"]').content;
  const VP0 = vp();
  const settle = () => sleep(20);
  const since = (n) => P.traces.slice(n);

  // as before: the cards, a picture; nothing of PDF.js until a PDF is opened
  check("the PDF's card as before: its name and size", card("f1").textContent === "📄 documento.pdf · 4 KB", card("f1").textContent);
  check("a picture is still a picture", bub("i1").querySelector(":scope > img") && !bub("i1").querySelector("button.file"));
  check("PDF.js not loaded with the page", lib.loads === 0 && !isOpen());

  // the agent's PDF
  let n0 = P.traces.length;
  tap(card("f1"));
  check("a tap on the PDF's card: the viewer open at once, its name, «apro…»", isOpen() && $("pdfname").textContent === "documento.pdf"
        && !$("pdfmsg").hidden && $("pdfmsg").textContent === "apro…");
  check("the dialog's focus goes to the pages (autofocus), no button", $("pdfpages").hasAttribute("autofocus") && $("pdfpages").tabIndex === -1);
  check("the viewport lets a pinch zoom while it is open", /maximum-scale=8/.test(vp()) && !/user-scalable=no/.test(vp()), vp());
  check("traced: pdf open bytes=4000", since(n0).includes("pdf open bytes=4000"), since(n0));
  await settle();
  check("PDF.js loaded at the first PDF, its worker under the page's path", lib.loads === 1
        && lib.GlobalWorkerOptions.workerSrc === "https://x/a/notes/pdfjs/pdf.worker.min.mjs", lib.GlobalWorkerOptions.workerSrc);
  const t1 = lib.tasks[0];
  check("the document from the card's own bytes (fetched once with the cookie)", S.fetches.join() === "aaaaaaaa" && t1
        && new TextDecoder().decode(t1.src.data) === BYTES.aaaaaaaa);
  check("PDF.js's pictures as pixels, not its OffscreenCanvas's ImageBitmaps", t1.src.isOffscreenCanvasSupported === false
        && Object.keys(t1.src).sort().join() === "data,isOffscreenCanvasSupported", Object.keys(t1.src).join());
  check(`${N} sheets in order, each of its page's proportions (the second landscape)`, sheets().length === N
        && sheets()[0].style.aspectRatio === `${A4[0]} / ${A4[1]}` && sheets()[1].style.aspectRatio === `${A4[1]} / ${A4[0]}`,
        sheets().map((s) => s.style.aspectRatio).join(" | "));
  check("every sheet watched, from the pages' scroller, a screen above and below", io.o.root === $("pdfpages") && io.o.rootMargin === "100% 0px"
        && sheets().every((s) => io.seen.has(s)));
  check("«apro…» gone once the pages are there; nothing drawn before they come near", $("pdfmsg").hidden && !d.querySelector("#pdfpages canvas") && !lib.renders.length);
  check("traced: pdf load ms= pages=", since(n0).some((t) => new RegExp(`^pdf load ms=\\d+ pages=${N}$`).test(t)), since(n0));

  // near the screen: drawn at the screen's pixels, as wide as the viewer
  near(0); near(1);
  const c0 = sheets()[0].querySelector("canvas"), c1 = sheets()[1].querySelector("canvas");
  check("the first page drawn: a canvas 375 × 3 px wide, of its height", c0 && c0.width === 1125 && c0.height === Math.round(1125 * A4[1] / A4[0]), c0 && `${c0.width}x${c0.height}`);
  check("the landscape one: 1125 wide too, its own height", c1 && c1.width === 1125 && c1.height === Math.round(1125 * A4[0] / A4[1]), c1 && `${c1.width}x${c1.height}`);
  const r0 = lib.renders.find((r) => r.i === 1);
  check("PDF.js draws into that canvas at that scale", r0 && r0.canvas === c0 && Math.abs(r0.viewport.width - 1125) < 1e-6);
  near(0);
  check("near again while drawn: not drawn twice", lib.renders.filter((r) => r.i === 1).length === 1);
  n0 = P.traces.length;
  r0.done();
  await settle();
  check("traced once drawn: pdf first ms=", since(n0).some((t) => /^pdf first ms=\d+$/.test(t)), since(n0));
  check("the sheet drawn whole says so (data-drawn); the one still being drawn does not", "drawn" in sheets()[0].dataset && !("drawn" in sheets()[1].dataset));
  // far: its pixels let go, a drawing on the way cancelled
  const r1 = lib.renders.find((r) => r.i === 2);
  near(1, false);
  await settle();
  check("gone farther while being drawn: cancelled, the canvas sized 0 and out, the page cleaned up", r1.cancelled && c1.width === 0
        && !sheets()[1].querySelector("canvas") && lib.cleanups.includes(2));
  check("a cancelled drawing traces no failure", !P.traces.some((t) => t.startsWith("pdf page fail")));
  near(0, false);
  check("let go: no longer drawn (data-drawn gone)", !("drawn" in sheets()[0].dataset) && !sheets()[0].querySelector("canvas"));
  near(0);
  near(1);
  check("near again: drawn again", sheets()[1].querySelector("canvas") && lib.renders.filter((r) => r.i === 2).length === 2);
  // the phone turned: a new width, the pages drawn are drawn again at it; the same width draws nothing
  const before = lib.renders.length;
  ro.cb([]);
  check("a resize with the same width draws nothing again", lib.renders.length === before);
  width = 390;
  ro.cb([]);
  check("a new width: the pages drawn are drawn again at it (390 × 3)", lib.renders.length === before + 2
        && sheets()[0].querySelector("canvas").width === 1170 && sheets()[1].querySelector("canvas").width === 1170 && !sheets()[2].querySelector("canvas"));
  width = 375;

  // ⤴: the card's way out, with the bytes already here (inside the tap)
  $("pdfshare").click();
  await settle();
  check("⤴ in the viewer: the share sheet with the file itself (a Home-screen app)", shared.length === 1 && shared[0].files[0].name === "documento.pdf"
        && S.fetches.length === 1, JSON.stringify(shared.map((s) => s.files && s.files[0].name)));
  check("⤴ carries the share icon", $("pdfshare").querySelector("svg") !== null);

  // ✕: everything goes
  const held = sheets().filter((s) => s.querySelector("canvas")).length, canv = [...d.querySelectorAll("#pdfpages canvas")];
  n0 = P.traces.length;
  $("pdfclose").click();
  check("✕: closed, no sheet left, every canvas sized 0", !isOpen() && sheets().length === 0 && canv.every((c) => c.width === 0));
  check("✕: the document and its worker destroyed, nothing watched", t1.destroyed && io.off && !ro.on);
  check("✕: the viewport as before", vp() === VP0, vp());
  check(`traced: pdf close drawn=1 held=${held}`, since(n0).includes(`pdf close drawn=1 held=${held}`), since(n0));
  check("a late drawing after the close counts for nothing and throws nothing", (() => { lib.renders.forEach((r) => r.done()); return true; })());

  // again: PDF.js and the bytes already here
  tap(card("f1"));
  await settle();
  check("again: PDF.js not loaded again, the bytes not fetched again, a new document", lib.loads === 1 && S.fetches.length === 1
        && lib.tasks.length === 2 && sheets().length === N && io.seen.size === N && ro.on);
  $("pdfclose").click();

  // the user's own PDF
  tap(card("f2"));
  await settle();
  check("a PDF the user sent opens the viewer too", isOpen() && $("pdfname").textContent === "mio.pdf" && sheets().length === N);
  $("pdfclose").click();

  // not PDFs: a .bin whose name says .pdf, a zip: the card's way, no viewer
  shared.length = 0;
  const tasks = lib.tasks.length;
  tap(card("f3"));
  await settle();
  check("falso.pdf, stored as .bin: no viewer, the share sheet as before", !isOpen() && lib.tasks.length === tasks
        && shared.length === 1 && shared[0].files[0].name === "falso.pdf");
  tap(card("f4"));
  await settle();
  check("a.zip: no viewer, the share sheet as before", !isOpen() && shared.length === 2 && shared[1].files[0].name === "a.zip");

  // closed while it was being read: nothing of it comes in afterwards
  let go;
  S.slow = new Promise((r) => { go = r; });
  tap(card("f1"));
  await settle();
  const t3 = lib.tasks[lib.tasks.length - 1];
  n0 = P.traces.length;
  $("pdfclose").click();
  go();
  await settle();
  check("closed while loading: its document destroyed, no sheet comes in, no failure said", t3.destroyed && sheets().length === 0 && !isOpen()
        && !since(n0).some((t) => t.startsWith("pdf fail")), since(n0));
  S.slow = null;

  // a broken PDF: said in the viewer, ⤴ still there
  n0 = P.traces.length;
  tap(card("f5"));
  await settle();
  check("a broken PDF: said in the viewer, traced, no sheet", isOpen() && !$("pdfmsg").hidden && $("pdfmsg").textContent.includes("Invalid PDF structure.")
        && since(n0).includes("pdf fail InvalidPDFException") && sheets().length === 0, $("pdfmsg").textContent);
  shared.length = 0;
  $("pdfshare").click();
  await settle();
  check("…and ⤴ still gives it to the phone", shared.length === 1 && shared[0].files[0].name === "rotto.pdf");
  $("pdfclose").click();

  // without the key: the page says so, the viewer closes
  S.status = 401;
  tap(card("f6"));
  await settle();
  await settle();
  check("without the key (401): the viewer closes, the page asks for the link", !isOpen() && $("status").textContent.includes("serve il link con la chiave"),
        $("status").textContent);
  S.status = 200;

  // the touch guard leaves the viewer's own scroll and pinch alone
  const tm = new w.Event("touchmove", { bubbles: true, cancelable: true });
  Object.assign(tm, { touches: [{ clientX: 100, clientY: 100 }] });
  tap(card("f1"));
  await settle();
  sheets()[0].dispatchEvent(tm);
  check("a drag on the pages is the pages' own (not prevented)", !tm.defaultPrevented);
  $("pdfclose").click();

  // another page, whose PDF.js does not load: said, and tried again at the next PDF
  lib.importFails = true;
  const loads = lib.loads, Q = open();
  await sleep(60);
  const q = (id) => Q.w.document.getElementById(id), qcard = Q.w.document.querySelector('#log .msg[data-id="f1"] button.file');
  Object.defineProperty(q("pdfpages"), "clientWidth", { get: () => width, configurable: true });
  qcard.click();
  await settle();
  check("PDF.js not loaded: said in the viewer, traced", q("pdf").hasAttribute("open") && q("pdfmsg").textContent.includes("no module")
        && lib.loads === loads + 1 && Q.traces.includes("pdf fail TypeError"), q("pdfmsg").textContent);
  q("pdfclose").click();
  lib.importFails = false;
  qcard.click();
  await settle();
  check("…tried again at the next PDF, and shown", lib.loads === loads + 2 && q("pdfpages").querySelectorAll(".pg").length === N);
  q("pdfclose").click();

  console.log(`${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})();
