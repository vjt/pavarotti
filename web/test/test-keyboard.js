// the keyboard: whoever focuses the box (a tap on it, «rispondi», the swipe, a double click, a page's own focus()), the
// app is put on the visual viewport, so the box sits on the keyboard. usage: bun test-keyboard.js <app.js> <index.html>
//
// The phone is simulated: a visual viewport that shrinks by the keyboard's height when the box gets the focus, and that
// iOS may also pan over the page (by all of the keyboard, part of it, or not at all; a focus() from the page with
// preventScroll gets no pan). jsdom has no layout: the box's bottom is modelled as the app's bottom (<html>: the
// layout viewport, or where fit() put it) minus the body's bottom padding. The real layout is measured in Chromium.
const { page, sleep } = require("./harness.js");
const [appPath, htmlPath] = process.argv.slice(2);
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : "  " + extra}`); };
const T = "2026-12-05T20:00:00Z";
const ENTRIES = [
  { id: "r1", who: "claude", time: T, text: "la risposta dell'agente" },
  { id: "u1", who: "user", time: T, text: "una mia", from: "alice" },
  { id: "f1", who: "claude", time: T, text: "il brano", file: "20261205T100000000-aaaaaaaa.mp3", filename: "brano.mp3", size: 4000 },
];
const json = (o, status = 200) => ({ ok: status < 300, status, json: async () => o });
const route = async (url, opt, P) => {
  if (url === "/a/notes/api/trace") { P.traces.push(JSON.parse(opt.body).ev.replace(/^\S+ /, "")); return { ok: true }; }
  if (url === "/a/notes/api/history") return json({ agent: { id: "notes" }, me: { name: "alice", role: "admin", speak: true }, entries: ENTRIES, agents: [] });
  if (/^\/a\/notes\/api\/file\//.test(url)) return { ok: true, status: 200, blob: async () => new P.w.Blob(["bytes"], { type: "audio/mpeg" }) };
  return undefined;
};
const H = 844, K = 336, PAD = 8;  // an iPhone's layout viewport, its keyboard, the body's bottom padding over it
// a visual viewport as iOS's: the page's own EventTarget, with the attributes fit() reads
function phone(P) {
  const w = P.w, vv = new w.EventTarget();
  Object.assign(vv, { width: 390, height: H, offsetLeft: 0, offsetTop: 0, pageLeft: 0, pageTop: 0, scale: 1 });
  Object.defineProperty(w, "visualViewport", { value: vv, configurable: true });
  Object.defineProperty(w, "innerHeight", { value: H, configurable: true });
  Object.defineProperty(w.document.documentElement, "clientHeight", { get: () => H, configurable: true });
  P.vv = vv;
  P.move = (o) => { Object.assign(vv, o); vv.dispatchEvent(new w.Event("resize")); vv.dispatchEvent(new w.Event("scroll")); };
  P.kbUp = (pan) => P.move({ height: H - K, offsetTop: pan });
  P.kbDown = () => P.move({ height: H, offsetTop: 0 });
}
const px = (P, name) => P.w.document.documentElement.style.getPropertyValue(name);
// the app's box (<html>): where fit() put it, else the layout viewport
const app = (P) => { const t = px(P, "--app-top"), h = px(P, "--app-h"); return { top: t ? parseFloat(t) : 0, h: h ? parseFloat(h) : H }; };
// the box's bottom, on that model: the app's bottom less the padding (the inset is gone over the keyboard)
const boxBottom = (P) => { const a = app(P); return a.top + a.h - PAD; };
// the header's top: the app's top
const inside = (P) => {
  const a = app(P), vvTop = P.vv.offsetTop, vvBottom = P.vv.offsetTop + P.vv.height, b = boxBottom(P);
  return { ok: b <= vvBottom && b > vvTop && a.top >= vvTop && a.top + a.h <= vvBottom, why: `box=${b} app=${a.top}+${a.h} vv=${vvTop}+${P.vv.height}` };
};

let P;
(async () => {
  let shared = [];
  P = page(appPath, htmlPath, { title: "Notes", url: "https://x/a/notes/", route, before: (P) => {
    phone(P);
    P.w.navigator.canShare = (o) => Boolean(o.files);
    P.w.navigator.share = async (o) => { shared.push(o); };
  } });
  await sleep(60);
  const w = P.w, d = w.document, $ = (id) => d.getElementById(id), bub = (id) => d.querySelector(`#log .msg[data-id="${id}"]`);
  const tap = (el, detail = 1) => el.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true, detail }));
  const touch = (el, type, x, y) => { const e = new w.Event(type, { bubbles: true }); Object.assign(e, { touches: type === "touchend" ? [] : [{ clientX: x, clientY: y }] }); el.dispatchEvent(e); };
  const css = [...d.querySelectorAll("style")].map((s) => s.textContent).join("\n");

  // the CSS the model stands on: <html> is the app, placed and sized by fit(), the body fills it, the box is in its flow
  check("CSS: <html> fixed at var(--app-top), var(--app-h) tall", /html \{ position: fixed; left: 0; right: 0; top: var\(--app-top, 0px\); height: var\(--app-h, 100%\);/.test(css));
  check("CSS: the body fills it", /body \{ height: 100%;/.test(css));
  check("CSS: the home indicator's inset less the keyboard (--kbd)", /env\(safe-area-inset-bottom\) - var\(--kbd, 0px\) - \.5rem/.test(css));
  check("CSS: no keyboard rule tied to the box's focus any more", !/:has\(#text:focus\)/.test(css));
  // the bar is the log's last part, held at the log's bottom by sticky (the log's own box, in the app): never fixed or
  // absolute, which would leave it on the layout viewport, under the keyboard
  check("the box is in the footer, the log's last part, sticky in its flow (never fixed or absolute)",
        $("type").closest("footer") && $("type").closest("footer").parentElement === $("log") && !$("type").closest("footer").nextElementSibling
        && /footer \{ position: sticky; bottom: calc\(-1 \* var\(--carry, 0px\)\);/.test(css)
        && !/(^|\s)(footer|form|#type)\s*\{[^}]*position: (absolute|fixed)/m.test(css));

  check("at load: the app is the whole visual viewport", px(P, "--app-top") === "0px" && px(P, "--app-h") === `${H}px` && px(P, "--kbd") === "0px",
        [px(P, "--app-top"), px(P, "--app-h"), px(P, "--kbd")].join(" "));
  check("at load: traced, numbers only", P.has(new RegExp(`^kbd fit ih=${H} ch=${H} vvh=${H} off=0 scale=1 vvb=${H} box=[\\d.-]+$`)), P.traces.filter((t) => t.startsWith("kbd")).join(" / "));

  // every way the box gets the focus, each with iOS panning by all the keyboard, part of it, or not at all
  const paths = {
    "a tap on the box": () => $("text").focus(),
    "«rispondi» in a bubble's menu": () => {
      tap(bub("r1").querySelector(":scope > span"));
      const b = [...d.querySelectorAll("#menu button")].find((x) => x.textContent === "rispondi");
      b.click();
    },
    "the swipe": () => { const r = bub("r1"); touch(r, "touchstart", 50, 300); touch(r, "touchmove", 90, 302); touch(r, "touchmove", 140, 303); touch(r, "touchend", 0, 0); },
    "a double click": () => bub("u1").dispatchEvent(new w.MouseEvent("dblclick", { bubbles: true })),
    "a focus() from any other button": () => { const b = d.createElement("button"); b.onclick = () => $("text").focus({ preventScroll: true }); d.body.append(b); b.click(); b.remove(); },
  };
  for (const [name, go] of Object.entries(paths)) {
    for (const pan of [0, K / 2, K]) {
      $("text").blur(); P.kbDown(); $("unreply").click();
      const before = P.traces.length;
      go();
      const focused = d.activeElement === $("text");  // in the tap itself: iOS raises the keyboard only then
      const replying = !$("reply").hidden;
      P.kbUp(pan);
      const r = inside(P), tr = P.traces.slice(before);
      check(`${name}, iOS pan ${pan}: the box has the focus in the tap, and sits inside the visual viewport, on the keyboard`,
            focused && replying === /rispondi|swipe|double/.test(name) && r.ok && px(P, "--app-top") === `${pan}px` && px(P, "--app-h") === `${H - K}px` && px(P, "--kbd") === `${K}px`, `focused=${focused} replying=${replying} ${r.why}`);
      check(`${name}, iOS pan ${pan}: traced focusin, then fit with box <= vvb`,
            tr.some((t) => /^kbd focusin ih=844 ch=844 vvh=844 off=0 scale=1 vvb=844 box=[\d.-]+$/.test(t))
            && tr.some((t) => new RegExp(`^kbd fit ih=844 ch=844 vvh=${H - K} off=${pan} scale=1 vvb=${H - K + pan} box=[\\d.-]+$`).test(t)), tr.join(" / "));
    }
  }

  // the keyboard down: the app is the whole screen again, with the home indicator's inset
  $("text").blur(); P.kbDown();
  check("keyboard down: the whole screen again, --kbd 0", px(P, "--app-top") === "0px" && px(P, "--app-h") === `${H}px` && px(P, "--kbd") === "0px");

  // iOS pans the visual viewport after the keyboard is up (a drag, a caret it reveals): the app follows it
  $("text").focus(); P.kbUp(0);
  P.move({ offsetTop: 120 });
  check("a pan with the keyboard up: the app follows it", px(P, "--app-top") === "120px" && inside(P).ok, inside(P).why);

  // ⤴ while typing: the share sheet takes the keyboard down and gives it back; the app follows both ways
  P.kbUp(K);
  bub("f1").querySelector(".share").click();
  await sleep(30);
  check("⤴ while typing: shared, and the box still inside the visual viewport", shared.length === 1 && inside(P).ok, inside(P).why);
  P.kbDown();
  check("⤴: the sheet over the keyboard (the keyboard down): the whole screen", px(P, "--app-h") === `${H}px` && inside(P).ok, inside(P).why);
  P.kbUp(0);
  check("⤴: back from the sheet, the keyboard up again with no pan: the box on it", inside(P).ok && px(P, "--app-top") === "0px", inside(P).why);
  $("text").blur(); P.kbDown();

  // a pinch (the picture viewer): the room is the same, so nothing is laid out again and nothing traced
  const n = P.traces.length;
  for (const [scale, off] of [[1.5, 0], [2, 100], [2, H / 2], [3.7, 300], [8, H - H / 8]]) P.move({ scale, height: H / scale, offsetTop: off });
  check("a pinch, panned anywhere: the app stays the whole screen", px(P, "--app-top") === "0px" && px(P, "--app-h") === `${H}px` && px(P, "--kbd") === "0px",
        [px(P, "--app-top"), px(P, "--app-h"), px(P, "--kbd")].join(" "));
  check("a pinch traces nothing", P.traces.length === n, P.traces.slice(n).join(" / "));
  P.move({ scale: 1, height: H, offsetTop: 0 });

  // a turned screen: the visual viewport is the new screen
  P.move({ width: 844, height: 390 });
  Object.defineProperty(w.document.documentElement, "clientHeight", { get: () => 390, configurable: true });
  P.move({});
  check("a turned screen: the app is the new screen", px(P, "--app-h") === "390px" && px(P, "--kbd") === "0px", [px(P, "--app-h"), px(P, "--kbd")].join(" "));

  // no visual viewport (an old browser): nothing set, the CSS's whole layout viewport; the trace says so
  const Q = page(appPath, htmlPath, { title: "Notes", url: "https://x/a/notes/", route });
  await sleep(60);
  Q.w.document.getElementById("text").focus();
  check("no visual viewport: nothing set, no error", !px(Q, "--app-h") && !px(Q, "--app-top"));
  check("no visual viewport: focusin traced with vv=-", Q.has(/^kbd focusin ih=\d+ ch=\d+ vv=- box=[\d.-]+$/), Q.traces.filter((t) => t.startsWith("kbd")).join(" / "));

  console.log(`${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log(e); process.exit(2); });
