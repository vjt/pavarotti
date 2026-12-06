// a bubble's menu: a tap opens it where the finger was, whole inside the room the keyboard leaves (under the finger, over
// it with no room under, off the edges, a bubble taller than the screen); every way it closes; the keyboard its own tap
// let go and the log the page moves are followed; a tap while words are selected opens nothing; a long press is left to
// the phone. usage: bun test-menu.js <app.js> <index.html>
//
// jsdom has no layout: the app (<html>, where fit() put it), the body's paddings, the log, the bubbles and the card's
// size are modelled. A visual viewport as iOS's, as in test-keyboard.js. The real layout is chr-menu.py's.
const { page, sleep } = require("./harness.js");
const [appPath, htmlPath] = process.argv.slice(2);
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : "  " + extra}`); };
const T = "2026-12-05T20:00:00Z";
const LONG = "una risposta molto lunga, più alta dello schermo. ".repeat(60);
const ENTRIES = [
  { id: "r1", who: "claude", time: T, text: LONG },
  { id: "u1", who: "user", time: T, text: "una mia", from: "alice" },
  { id: "v1", who: "user", time: T, text: "", audio: true, heard: false, from: "alice" },
];
const json = (o, status = 200) => ({ ok: status < 300, status, json: async () => o });
const route = async (url, opt, P) => {
  if (url === "/a/notes/api/trace") { P.traces.push(JSON.parse(opt.body).ev.replace(/^\S+ /, "")); return { ok: true }; }
  if (url === "/a/notes/api/history") return json({ agent: { id: "notes" }, me: { name: "alice", role: "admin", speak: true }, entries: ENTRIES, agents: [] });
  return undefined;
};
const W = 390, H = 844, K = 336;  // an iPhone's layout viewport and its keyboard
// the body's top padding (status bar), the header's bottom, the footer's height: a phone upright (a turned one: chrome())
const UPRIGHT = { pt: 55, head: 110, foot: 150 };
const ITEM = 44, PAD = 8, MW = 176;  // a menu line, the card's padding (top and bottom together) and the room's edge, its min-width (11rem)

function phone(P) {
  const w = P.w, vv = new w.EventTarget();
  Object.assign(vv, { width: W, height: H, offsetLeft: 0, offsetTop: 0, pageLeft: 0, pageTop: 0, scale: 1 });
  Object.defineProperty(w, "visualViewport", { value: vv, configurable: true });
  Object.defineProperty(w, "innerHeight", { value: H, configurable: true });
  Object.defineProperty(w.document.documentElement, "clientHeight", { get: () => H, configurable: true });
  P.vv = vv;
  P.move = (o) => { Object.assign(vv, o); vv.dispatchEvent(new w.Event("resize")); vv.dispatchEvent(new w.Event("scroll")); };
  P.kbUp = (pan) => P.move({ height: H - K, offsetTop: pan });
  P.kbDown = () => P.move({ height: H, offsetTop: 0 });
}
// The layout. The app is where fit() put it; the body fills it, its bottom padding the home indicator's (26) or, over the
// keyboard, 8; the log between the header and the footer; each bubble at a place in the log's content, less the log's
// scroll; the card as tall as its lines (never more than its max-height), 11rem wide.
function layout(P) {
  const w = P.w, d = w.document, s = d.documentElement.style;
  const app = () => { const t = s.getPropertyValue("--app-top"), h = s.getPropertyValue("--app-h"), k = s.getPropertyValue("--kbd");
                      const top = t ? parseFloat(t) : 0; return { top, h: h ? parseFloat(h) : H, kbd: k ? parseFloat(k) : 0 }; };
  const pb = () => (app().kbd > 0 ? 8 : 26);
  const rect = (left, top, right, bottom) => ({ left, top, right, bottom, x: left, y: top, width: right - left, height: bottom - top });
  P.app = app;
  P.chrome = { ...UPRIGHT };
  P.room = () => { const a = app(); return { left: PAD, top: a.top + P.chrome.pt + PAD, right: W - PAD, bottom: a.top + a.h - pb() - PAD }; };
  P.logBox = () => { const a = app(); return { top: a.top + P.chrome.head, bottom: a.top + a.h - pb() - P.chrome.foot }; };
  P.scroll = 0;
  P.at = { r1: [-600, 1500, 16, 340], u1: [1520, 1560, 230, 374], v1: [1580, 1620, 300, 374] };  // top, bottom, left, right in the log's content
  const real = w.Element.prototype.getBoundingClientRect;
  w.Element.prototype.getBoundingClientRect = function () {
    const a = app();
    if (this === d.documentElement || this === d.body) return rect(0, a.top, W, a.top + a.h);
    if (this.id === "log") { const l = P.logBox(); return rect(0, l.top, W, l.bottom); }
    if (this.dataset && P.at[this.dataset.id]) {
      const [t, b, l, r] = P.at[this.dataset.id], top = P.logBox().top - P.scroll;
      return rect(l, top + t, r, top + b);
    }
    return real.call(this);
  };
  const gcs = w.getComputedStyle.bind(w);
  w.getComputedStyle = (el, p) => (el === d.body ? { paddingTop: `${P.chrome.pt}px`, paddingBottom: `${pb()}px` } : gcs(el, p));
  const menu = d.getElementById("menu");
  Object.defineProperty(menu, "offsetWidth", { get: () => Math.min(MW, parseFloat(menu.style.maxWidth) || MW), configurable: true });
  Object.defineProperty(menu, "offsetHeight", { get: () => { const n = PAD + ITEM * menu.children.length; return Math.min(n, parseFloat(menu.style.maxHeight) || n); }, configurable: true });
  // where the card is, in the client's px
  P.card = () => { const a = app(); return { left: parseFloat(menu.style.left), top: a.top + parseFloat(menu.style.top),
                                             w: menu.offsetWidth, h: menu.offsetHeight }; };
}

let P;
(async () => {
  let copied = [];
  P = page(appPath, htmlPath, { title: "Notes", url: "https://x/a/notes/", route, before: (P) => {
    phone(P);
    Object.defineProperty(P.w.navigator, "clipboard", { value: { writeText: (t) => { copied.push(t); return Promise.resolve(); } }, configurable: true });
    P.w.navigator.share = () => Promise.resolve();
  } });
  await sleep(60);
  layout(P);
  const w = P.w, d = w.document, $ = (id) => d.getElementById(id), bub = (id) => d.querySelector(`#log .msg[data-id="${id}"]`);
  const words = (id) => bub(id).querySelector(":scope > span");
  const open = () => !$("menu").hidden;
  const labels = () => [...$("menu").querySelectorAll("button")].map((b) => b.textContent).join("|");
  const btn = (label) => [...$("menu").querySelectorAll("button")].find((b) => b.textContent === label);
  const down = (el, x = 0, y = 0) => { const e = new w.MouseEvent("pointerdown", { bubbles: true, cancelable: true, clientX: x, clientY: y }); el.dispatchEvent(e); return e.defaultPrevented; };
  const click = (el, x, y) => el.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, clientX: x, clientY: y }));
  const tap = (el, x, y) => { down(el, x, y); click(el, x, y); };
  const esc = () => d.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  const fresh = (id, x, y) => { esc(); tap(words(id), x, y); };  // a menu opened afresh
  const since = (n) => P.traces.slice(n);
  // the card whole inside the room, and its numbers traced as they are
  const inside = () => {
    const c = P.card(), r = P.room();
    return { ok: c.top >= r.top && c.top + c.h <= r.bottom && c.left >= r.left && c.left + c.w <= r.right,
             why: `card ${c.left},${c.top} ${c.w}x${c.h} room ${r.left},${r.top},${r.right},${r.bottom}` };
  };
  const css = [...d.querySelectorAll("style")].map((s) => s.textContent).join("\n");

  // one mechanism: the old row and its CSS are gone; the card is <html>'s (absolute: the app is its containing block)
  check("CSS: no .acts row any more, #menu absolute", !/\.acts\b/.test(css) && /#menu \{ position: absolute;/.test(css));
  check("the card is the body's, outside the log", $("menu").parentElement === d.body && !$("log").contains($("menu")) && $("menu").hidden);

  // the long press is the phone's: no rule takes the selection or the callout away, nothing prevents a touch's start
  check("CSS: no user-select and no touch-callout rule", !/user-select|touch-callout/.test(css));
  const ts = new w.Event("touchstart", { bubbles: true, cancelable: true });
  Object.assign(ts, { touches: [{ clientX: 100, clientY: 300 }] });
  words("r1").dispatchEvent(ts);
  check("a touch's start on the words: not prevented", !ts.defaultPrevented);
  check("a pointerdown on the words: not prevented", !down(words("r1"), 100, 300));
  $("text").focus();
  check("…not while typing either", !down(words("r1"), 100, 300));
  $("text").blur();

  // a bubble taller than the screen, tapped in the middle: under the finger, centred on it
  let n = P.traces.length;
  tap(words("r1"), 200, 400);
  let c = P.card();
  check("tall bubble (a reply), a tap mid screen: open, ascolta first, under the finger, centred on it",
        open() && labels() === "ascolta|copia|condividi|rispondi" && c.top === 408 && c.left === 200 - MW / 2 && inside().ok, inside().why);
  check("traced: the point, the side, the card, the room, numbers only",
        since(n).includes(`pop open x=200 y=400 flip=0 at=112,408 size=176x184 room=8,63,382,810 drop=0`), since(n).join(" / "));
  check("the bubble it is about is outlined", bub("r1").classList.contains("picked"));
  // near the log's bottom: under it if it fits, else over the finger
  const lb = P.logBox().bottom;  // 668
  fresh("r1", 200, lb - 50);  // 618: 8 + 184 to the room's bottom, 810
  check("near the bottom, room under: still under", open() && P.card().top === lb - 42 && inside().ok, inside().why);
  esc();
  n = P.traces.length;
  tap(words("r1"), 200, lb - 3);
  c = P.card();
  check("near the bottom, no room under: over the finger (flip=1), whole", open() && c.top + c.h === lb - 3 - 8 && inside().ok, inside().why);
  check("traced flip=1", since(n).some((t) => /^pop open x=200 y=665 flip=1 at=112,473 /.test(t)), since(n).join(" / "));
  // near the top of the log, and at the edges
  fresh("r1", 200, P.logBox().top + 4);
  check("near the log's top: under the finger", open() && P.card().top === P.logBox().top + 12 && inside().ok, inside().why);
  fresh("r1", 3, 300);
  check("at the left edge: pushed in, 8 px from it", open() && P.card().left === 8 && inside().ok, inside().why);
  fresh("r1", 388, 300);
  check("at the right edge: pushed in", open() && P.card().left === W - 8 - MW && inside().ok, inside().why);
  esc();

  // the keyboard up, iOS panned by all of it or by none: the room is the part the keyboard leaves
  for (const pan of [0, K]) {
    $("text").focus(); P.kbUp(pan);
    for (const y of [UPRIGHT.head + 2, 200, P.logBox().bottom - pan - 1]) {
      fresh("r1", 150, pan + y);
      check(`keyboard up, pan ${pan}, a tap at ${y} of the app: whole inside the room over the keyboard`, open() && inside().ok, inside().why);
    }
    esc();
  }
  $("text").blur(); P.kbDown();
  // a room shorter than the card (a phone turned, the keyboard up, little header and footer): as tall as the room, it
  // scrolls in itself
  P.chrome = { pt: 0, head: 30, foot: 20 };
  P.move({ height: 150, offsetTop: 0 });
  fresh("r1", 150, 76);
  c = P.card();
  check("a room shorter than the card: as tall as the room, inside it", open() && c.h === P.room().bottom - P.room().top && inside().ok, inside().why);
  esc();
  P.chrome = { ...UPRIGHT };
  P.kbDown();

  // what closes it
  const closes = (name, how, why) => {
    const was = open(), m = P.traces.length;
    how();
    check(`closes on ${name}`, was && !open() && !d.querySelector(".picked") && since(m).includes(`pop close ${why}`), since(m).join(" / "));
  };
  P.at.u1 = [100, 140, 230, 374];  // u1 in view, keyboard up or not
  const u1y = () => P.logBox().top - P.scroll + 120;
  const openU1 = () => tap(words("u1"), 300, u1y());
  openU1();
  check("u1 open: a message of one's own, no ascolta", open() && labels() === "copia|condividi|rispondi");
  closes("a tap outside (the header)", () => tap(d.querySelector("header"), 5, 5), "outside");
  openU1();
  closes("a tap on the log beside the bubbles", () => tap($("log"), 20, u1y()), "outside");
  openU1();
  closes("a second tap on its bubble (and nothing opens)", () => tap(words("u1"), 300, u1y()), "outside");
  check("…nothing opened by that tap", !open());
  openU1();
  tap(words("r1"), 100, 300);
  check("a tap on another bubble: that one's, one at a time", open() && bub("r1").classList.contains("picked") && d.querySelectorAll(".picked").length === 1);
  closes("a finger scrolling the log (it starts with a pointerdown)", () => down($("log"), 100, 400), "outside");
  openU1();
  closes("a wheel over the log", () => $("log").dispatchEvent(new w.WheelEvent("wheel", { bubbles: true, deltaY: 40 })), "scroll");
  openU1();
  closes("Escape", esc, "esc");
  openU1();
  closes("«rispondi» (its action)", () => { btn("rispondi").click(); }, "done");
  check("…which replied, and traced the action", !$("reply").hidden && P.has(/^pop rispondi$/));
  $("unreply").click(); $("text").blur();
  openU1();
  closes("«condividi»", () => btn("condividi").click(), "done");
  openU1();
  btn("copia").click();
  await sleep(10);
  check("«copia»: copied, ✓, the card stays a moment", copied.at(-1) === "una mia" && btn("copiato ✓") && open());
  n = P.traces.length;
  await sleep(1300);
  check("…then closes (done)", !open() && since(n).includes("pop close done"));
  // its message drawn again (a transcript), or another state of the same words: only the first closes it
  P.at.v1 = [160, 200, 300, 374];
  tap(words("v1"), 330, P.logBox().top + 180);
  check("an unheard voice: only rispondi", open() && labels() === "rispondi");
  n = P.traces.length;
  P.es.emit("status", { id: "v1", state: "ricevuto" });
  check("a new state, the same words: still open", open() && !since(n).some((t) => t.startsWith("pop close")));
  closes("its words drawn again (the transcript came)", () => P.es.emit("heard", { id: "v1", text: "detto a voce" }), "redraw");
  // the message gone (a switch of agent empties the log)
  openU1();
  const gone = bub("u1");
  n = P.traces.length;
  gone.remove();
  await sleep(0);
  check("closes on its message gone", !open() && since(n).includes("pop close gone"), since(n).join(" / "));
  $("log").append(gone);
  // the keyboard coming or going, with the card open
  openU1();
  closes("the keyboard coming up", () => { $("text").focus(); P.kbUp(0); }, "kbd");
  tap(words("u1"), 300, u1y());  // in a browser this tap would take the box's focus; here the box keeps it
  check("open with the keyboard up, the box still focused", open());
  closes("the keyboard going down", () => { $("text").blur(); P.kbDown(); }, "kbd");

  // the keyboard the opening tap let go: typing, a tap on the words takes the focus from the box (the browser's
  // mousedown), the keyboard goes down after the click: the card follows its bubble into the whole screen
  for (const pan of [0, K]) {
    $("text").focus(); P.kbUp(pan);
    P.scroll = 0;
    const y = u1y();
    n = P.traces.length;
    down(words("u1"), 300, y);
    $("text").blur();
    click(words("u1"), 300, y);
    check(`typing, pan ${pan}: a tap on the words opens it, traced drop=1`, open() && since(n).some((t) => /^pop open .* drop=1$/.test(t)), since(n).join(" / "));
    const before = P.card().top - P.app().top;
    n = P.traces.length;
    P.kbDown();
    check(`pan ${pan}: the keyboard it let go is followed, not a close; whole in the bigger room`,
          open() && inside().ok && P.card().top - P.app().top === before && since(n).some((t) => /^pop follow kbd flip=0 /.test(t)), `${inside().why} ${since(n).join(" / ")}`);
    // then the log is kept at its end (the page's scroll): the card follows the bubble
    P.scroll = -60;
    $("log").dispatchEvent(new w.Event("scroll"));
    check(`pan ${pan}: the log moved by the page: the card moves with its bubble`, open() && P.card().top - P.app().top === before + 60 && inside().ok, inside().why);
    // the keyboard up again: closes
    closes(`pan ${pan}: the keyboard coming back`, () => { $("text").focus(); P.kbUp(pan); }, "kbd");
    $("text").blur(); P.kbDown(); P.scroll = 0;
  }
  // the page moves the log so far the point tapped leaves its view: closes
  openU1();
  closes("the point tapped leaving the log's view (moved by the page)", () => { P.scroll = 400; $("log").dispatchEvent(new w.Event("scroll")); }, "away");
  P.scroll = 0;

  // a tap while words are selected only ends the selection
  const sel = (el) => { const r = d.createRange(); r.selectNodeContents(el); w.getSelection().removeAllRanges(); w.getSelection().addRange(r); d.dispatchEvent(new w.Event("selectionchange")); };
  n = P.traces.length;
  sel(words("r1"));
  check("a selection starting in the log is traced, its length only", since(n).some((t) => new RegExp(`^sel chars=${LONG.length}$`).test(t)), since(n).join(" / "));
  tap(words("r1"), 100, 300);
  check("words selected in the bubble: the tap opens nothing (pop sel)", !open() && P.has(/^pop sel$/));
  // iOS ends the selection between the finger's down and its click: what counts is the tap's start
  sel(words("u1"));
  down(words("u1"), 300, u1y());
  w.getSelection().removeAllRanges();
  click(words("u1"), 300, u1y());
  check("a selection there when the tap started, gone by its click: still nothing", !open());
  tap(words("u1"), 300, u1y());
  check("the next tap, nothing selected: open", open());
  esc();

  // every trace of the menu is numbers and names, never words
  const pops = P.traces.filter((t) => /^(pop|sel)\b/.test(t));
  const bad = pops.filter((t) => !/^(pop (open|follow \w+|close \w+|sel|ascolta|copia|condividi|rispondi)|sel)( [a-z]+=[-\d,x]+)*$/.test(t));
  check(`the menu's traces: numbers only (${pops.length})`, bad.length === 0, bad.join(" / "));

  console.log(`${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log(e); process.exit(2); });
