// room on a small phone: reading back (the log away from its end, the notion that shows ↓) the bar's typing part steps
// aside and the log gets its room; at the end again, scrolled or by ↓, it comes back; the player stays as one row; never
// while the box has the focus or the keyboard is up, a reply or files wait, the microphone is on air, or permission
// requests show; nothing on screen moves either way. usage: bun test-space.js <app.js> <index.html>
//
// jsdom lays nothing out, so the phone is a model: a 375x667 app, a header and #level of fixed heights, the footer the sum of
// its rows shown (#mic and #type gone and the player one row while the footer is .away, no padding when nothing shows),
// the log the rest, its messages 100 px each. The log's scroll position is cut to its range at every layout (any read of
// its geometry), as a browser's is; its bottom padding takes --aside; style.flex "0 0 <h>px" holds its height. A
// ResizeObserver as a browser's: it reports a change of the log's content box. The real layout is chr-space.py's. M: the
// footer's sizes (CSS). N: the bar's slide out and back (its transitionend dispatched by hand); chr-footer.py runs it in
// Chromium, frame by frame.
const { page, sleep } = require("./harness.js");
const [appPath, htmlPath] = process.argv.slice(2);
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : "  " + extra}`); };
const T = "2026-12-07T10:00:00Z";
const SONG = "https://ex.org/una%20canzone.mp3";
const ENTRIES = [...Array(30)].map((_, i) => ({ id: `r${i}`, who: "claude", time: T, text: i === 29 ? `senti ${SONG}` : `risposta ${i}` }));
const until = Math.floor(Date.now() / 1000) + 600;
const REQ = { id: "a".repeat(16), tool: "Bash", agent: "proj", what: "git push origin main", desc: "push", rules: ["Bash(git push *)"],
              kind: "dialog", at: until - 300, until };
const json = (o, status = 200) => ({ ok: status < 300, status, json: async () => o });
const route = async (url, opt, P) => (url === "/a/notes/api/trace" ? (P.traces.push(JSON.parse(opt.body).ev.replace(/^\S+ /, "")), { ok: true })
  : url === "/a/notes/api/history"
  ? json({ agent: { id: "notes" }, me: { name: "alice", role: "admin", speak: true }, entries: ENTRIES, agents: [] })
  : url === "/a/notes/api/perms" ? json({ pending: [], done: [] }) : undefined);

const H = 667, W = 375, TOP = 28, HEAD = 102, LEVEL = 4, BOT = 8, PAD = 13, MSG = 100, GAP = 8, FPAD = 18;  // whole px: no rounding
const ROW = { asks: 120, player: 60, mic: 45, reply: 48, attach: 72, type: 45 }, COMPACT = 50, K = 260;
function phone(P) {
  const w = P.w, d = w.document, $ = (id) => d.getElementById(id);
  // the visual viewport (fit's), the keyboard K px under it
  const vv = new w.EventTarget();
  Object.assign(vv, { width: W, height: H, offsetLeft: 0, offsetTop: 0, pageLeft: 0, pageTop: 0, scale: 1 });
  Object.defineProperty(w, "visualViewport", { value: vv, configurable: true });
  Object.defineProperty(w, "innerHeight", { value: H, configurable: true });
  Object.defineProperty(d.documentElement, "clientHeight", { get: () => H, configurable: true });
  P.kb = (up) => { vv.height = up ? H - K : H; vv.dispatchEvent(new w.Event("resize")); };
  const appH = () => parseFloat(d.documentElement.style.getPropertyValue("--app-h")) || H;
  // the footer: its rows shown, one under the other
  const footerH = () => {
    const f = d.querySelector("footer"), away = f.classList.contains("away");
    const rows = ["asks", "player", "mic", "reply", "attach", "type"]
      .filter((id) => !$(id).hidden && !(away && ["mic", "reply", "attach", "type"].includes(id)))
      .map((id) => (id === "player" && away ? COMPACT : ROW[id]));
    return rows.length ? FPAD + rows.reduce((a, b) => a + b, 0) + GAP * (rows.length - 1) : 0;
  };
  P.footerH = footerH;
  let raw = 0;
  const log = () => $("log");
  const aside = () => parseFloat(log().style.getPropertyValue("--aside")) || 0;
  const held = () => { const m = /^0 0 ([\d.]+)px$/.exec(log().style.flex || ""); return m ? parseFloat(m[1]) : null; };
  const logH = () => held() ?? appH() - TOP - HEAD - LEVEL - footerH() - BOT;
  const content = () => { const n = log().children.length; return PAD + n * MSG + Math.max(0, n - 1) * GAP + PAD + aside(); };
  const max = () => Math.max(0, content() - logH());
  P.cut = 0;  // how many times a layout cut the scroll position short
  const layout = () => { const m = max(); if (raw > m) { raw = m; P.cut++; } if (raw < 0) raw = 0; };
  P.layout = layout;
  const E = w.Element.prototype, real = E.getBoundingClientRect;
  E.getBoundingClientRect = function () {
    const top = TOP + HEAD;
    if (this.id === "log") { layout(); const h = logH(); return { top, bottom: top + h, height: h, left: 0, right: W, width: W }; }
    if (this.tagName === "FOOTER") { const h = footerH(); return { top: H - BOT - h, bottom: H - BOT, height: h, left: 0, right: W, width: W }; }
    if (this.parentElement && this.parentElement.id === "log") {
      layout();
      const i = [...this.parentElement.children].indexOf(this), t = top + PAD + i * (MSG + GAP) - raw;
      return { top: t, bottom: t + MSG, height: MSG, left: 0, right: W, width: W };
    }
    return real.call(this);
  };
  // the log's own: defined on the element once it exists (the page's markup is in before the script runs)
  P.wire = () => {
    const l = log();
    Object.defineProperty(l, "clientHeight", { get: () => { layout(); return Math.round(logH()); }, configurable: true });
    Object.defineProperty(l, "clientWidth", { get: () => W, configurable: true });
    Object.defineProperty(l, "scrollHeight", { get: () => { layout(); return Math.round(Math.max(content(), logH())); }, configurable: true });
    Object.defineProperty(l, "scrollTop", { get: () => { layout(); return raw; }, set: (v) => {
      layout();
      const was = raw;
      raw = Math.max(0, Math.min(v, max()));
      if (raw !== was) setTimeout(() => l.dispatchEvent(new w.Event("scroll")), 0);  // as a browser's: the next frame
    }, configurable: true });
    l.scrollTo = (o) => { l.scrollTop = o.top; };
  };
  // a browser's ResizeObserver: a change of the log's content box (its padding not counted) is reported
  const ros = [];
  w.ResizeObserver = class { constructor(cb) { this.cb = cb; this.last = null; ros.push(this); } observe(el) { this.el = el; } };
  P.ro = () => { for (const r of ros) { const s = `${W}x${logH() - 2 * PAD - aside()}`; if (r.el && s !== r.last) { r.last = s; r.cb([]); } } };
  P.end = () => Math.round(log().scrollHeight - log().scrollTop - log().clientHeight);
  P.first = () => { layout(); for (const el of log().children) { const r = el.getBoundingClientRect(); if (r.bottom > TOP + HEAD) return [el.dataset.id, r.top]; } return null; };
}
const media = (P) => {
  const w = P.w, M = w.HTMLMediaElement.prototype;
  Object.defineProperty(M, "paused", { get() { return this._paused !== false; }, configurable: true });
  M.play = function () { if (this._paused !== false) { this._paused = false; this.dispatchEvent(new w.Event("play")); } return Promise.resolve(); };
  M.pause = function () { if (this._paused === false) { this._paused = true; this.dispatchEvent(new w.Event("pause")); } };
  M.load = function () {};
};

(async () => {
  const P = page(appPath, htmlPath, { title: "Notes", url: "https://x/a/notes/", route, before: (P) => { phone(P); media(P); } });
  P.wire();
  const w = P.w, d = w.document, $ = (id) => d.getElementById(id), footer = d.querySelector("footer"), log = $("log");
  const away = () => footer.classList.contains("away");
  const settle = async () => { await sleep(5); P.ro(); await sleep(5); P.ro(); await sleep(5); };
  const bars = () => P.traces.filter((t) => t.startsWith("bar "));
  const lastBar = () => bars().slice(-1)[0] || "";
  // a scroll by the reader: the first message on screen right after it (before its event), then after the page answered
  const scroll = async (to) => {
    const cut = P.cut;
    log.scrollTop = to === "end" ? log.scrollHeight : typeof to === "string" ? log.scrollHeight - log.clientHeight - parseFloat(to) : log.scrollTop + to;
    const before = P.first(), end = P.end();
    await settle();
    return { before, after: P.first(), end, endAfter: P.end(), cut: P.cut - cut };
  };
  const css = [...d.querySelectorAll("style")].map((s) => s.textContent).join("\n");
  await sleep(80);
  await settle();
  // the player open on the last message's track: the bar at its tallest
  log.lastElementChild.querySelector("button.track").click();
  await settle();
  check("at load: at the end, the bar in, the player open, ↓ hidden", !away() && !$("player").hidden && $("down").hidden && P.end() === 0, P.end());
  const h0 = log.clientHeight;

  // A: reading back, 60 px up (past the tolerance, 40)
  let s = await scroll(-60);
  check("A 60 px up: the bar steps aside, ↓ shows", away() && !$("down").hidden);
  check("A the log gets the room: taller by the bar's rows less the player's second line", log.clientHeight === Math.round(h0 + ROW.mic + ROW.type + 2 * GAP + ROW.player - COMPACT),
        `${h0} -> ${log.clientHeight}`);
  check("A nothing on screen moved, the distance to the end the same", s.after[0] === s.before[0] && s.after[1] === s.before[1] && s.endAfter === s.end && s.cut === 0,
        JSON.stringify(s));
  check("A the player stays, one row: its CSS (times and ✕ out, name and seek side by side)",
        !$("player").hidden && /footer\.away :is\(#pnow, #plen, #pclose\) \{ display: none; \}/.test(css) && /footer\.away #pmid \{ flex-direction: row;/.test(css));
  check("A the CSS hides the typing part only: #mic, #reply, #attach, #type", /footer\.away > :is\(#mic, #reply, #attach, #type\) \{ display: none; \}/.test(css));
  check("A the log's bottom padding takes --aside", /#log \{[^}]*padding: \.8rem 1rem calc\(\.8rem \+ var\(--aside, 0px\)\)/.test(css));
  check("A traced, numbers only", /^bar away why=scroll log=[\d.]+>[\d.]+ aside=[\d.]+ top=-?[\d.]+>-?[\d.]+ end=[\d.]+>[\d.]+$/.test(lastBar()), lastBar());
  const t = /top=(-?[\d.]+)>(-?[\d.]+) end=([\d.]+)>([\d.]+)/.exec(lastBar());
  check("A the trace says the same: top and end unchanged", t && t[1] === t[2] && t[3] === t[4], lastBar());
  // further up: still away, nothing more traced
  const n = bars().length;
  await scroll(-500);
  check("A further up: still away, no new transition", away() && bars().length === n);

  // B: back by scrolling to the end, and 20 px short of it (inside the tolerance): nothing moves
  s = await scroll("end");
  check("B scrolled to the end: back, ↓ hidden", !away() && $("down").hidden && /^bar back why=scroll /.test(lastBar()), lastBar());
  check("B nothing moved, the log as before", s.after[1] === s.before[1] && log.clientHeight === h0 && s.cut === 0, JSON.stringify(s));
  await scroll(-300);
  s = await scroll("20");
  check("B 20 px short of the end: back, still 20 px short (no jump to it)", !away() && s.after[1] === s.before[1] && s.endAfter === 20, JSON.stringify(s));
  // without the content box's change ResizeObserver says nothing: the reader's next scroll still counts
  await scroll(-300);
  check("B the reader's scroll after a move of the bar still counts", away());

  // C: ↓ brings it back at the tap
  $("down").click();
  check("C ↓: back at the tap", !away() && /^bar back why=down /.test(lastBar()), lastBar());
  await settle();
  check("C ↓: at the end", P.end() === 0, P.end());
  await sleep(1050);  // its glide over: until then a scroll up is the glide's, not the reader's (the existing rule)

  // D: never while the box has the focus; it goes when the box lets it go, reading back
  $("text").focus();
  await scroll(-300);
  check("D the box focused: stays while reading back", !away() && !$("down").hidden);
  $("text").blur();
  await settle();
  check("D the box blurred, reading back: away (why=focus)", away() && /^bar away why=focus /.test(lastBar()), lastBar());
  // E: never with the keyboard up (whatever has the focus), back when it comes
  P.kb(true);
  await settle();
  check("E the keyboard up: back (why=kbd)", !away() && /^bar back why=kbd /.test(lastBar()), lastBar());
  await scroll(-100);
  check("E the keyboard up: stays while reading back", !away());
  P.kb(false);
  await settle();
  check("E the keyboard down, reading back: away (why=kbd)", away() && /^bar away why=kbd /.test(lastBar()), lastBar());

  // F: a reply: the bar back in the same tap, before the box takes the focus (a box not shown takes none); stays while
  // the reply waits; ✕ lets it go
  const r = log.children[10];
  const touch = (el, type, x, y) => { const e = new w.Event(type, { bubbles: true }); Object.assign(e, { touches: type === "touchend" ? [] : [{ clientX: x, clientY: y }] }); el.dispatchEvent(e); };
  let barAtFocus = null;
  $("text").addEventListener("focus", () => { barAtFocus = away(); }, { once: true });
  s = { before: P.first(), cut: P.cut };
  touch(r, "touchstart", 50, 300); touch(r, "touchmove", 80, 302); touch(r, "touchmove", 140, 303); touch(r, "touchend", 0, 0);
  check("F a swipe: the reply waits, the bar back before the focus, the box focused", !$("reply").hidden && !away() && barAtFocus === false
        && d.activeElement === $("text") && /^bar back why=reply /.test(bars().slice(-1)[0]), `${barAtFocus} ${lastBar()}`);
  check("F nothing on screen moved", P.first()[1] === s.before[1] && P.cut === s.cut, `${s.before} ${P.first()}`);
  $("text").blur();
  await settle();
  check("F the reply waiting: stays, box blurred, reading back", !away());
  $("unreply").click();
  await settle();
  check("F ✕: away (why=reply)", away() && /^bar away why=reply /.test(lastBar()), lastBar());

  // G: files waiting: back while they wait, away when the last goes
  const f = new w.File(["x"], "nota.txt", { type: "text/plain" });
  Object.defineProperty($("file"), "files", { value: [f], configurable: true });
  $("file").dispatchEvent(new w.Event("change"));
  await settle();
  check("G a file waiting: back (why=attach)", !away() && !$("attach").hidden && /^bar back why=attach /.test(lastBar()), lastBar());
  await scroll(-100);
  check("G a file waiting: stays while reading back", !away());
  $("attach").querySelector("button").click();
  await settle();
  check("G its ✕: away (why=attach)", away() && /^bar away why=attach /.test(lastBar()), lastBar());

  // H: on air: back (its sign seen) and stays; «pausa» lets it go
  $("toggle").click();
  await settle();
  check("H on air: back (why=mic)", !away() && P.st().on && /^bar back why=mic /.test(lastBar()), lastBar());
  await scroll(-100);
  check("H on air: stays while reading back", !away());
  $("toggle").click();
  await settle();
  check("H pausa, reading back: away (why=mic)", away() && !P.st().on && /^bar away why=mic /.test(lastBar()), lastBar());

  // I: permission requests: back while one shows (#asks itself never leaves), away when none
  P.es.emit("perms", { pending: [REQ] });
  await settle();
  check("I a permission request: back (why=asks), #asks shown", !away() && !$("asks").hidden && /^bar back why=asks /.test(lastBar()), lastBar());
  await scroll(-100);
  check("I a request showing: stays while reading back", !away());
  check("I #asks is never in what steps aside", !/footer\.away[^{]*#asks/.test(css));

  // J: the player, closed while at the end, then reading back: the footer takes no room at all (CSS), the log all of it
  P.es.emit("perms", { pending: [] });
  await sleep(8200);  // the card says it is no longer waiting, then goes (twice ASK_GONE_MS)
  await settle();
  check("J the request gone: away (why=asks)", away() && $("asks").hidden && /^bar away why=asks /.test(lastBar()), lastBar());
  await scroll("end");
  $("pclose").click();
  await settle();
  const h1 = log.clientHeight;
  s = await scroll(-60);
  check("J no player: the footer takes no room (CSS), the log all of it", away() && P.footerH() === 0 && log.clientHeight === Math.round(h1 + ROW.mic + ROW.type + GAP + FPAD)
        && /footer\.away:has\(> #player\[hidden\]\) \{ padding-top: 0; padding-bottom: 0; \}/.test(css), `${h1} -> ${log.clientHeight}`);
  check("J nothing moved", s.after[1] === s.before[1] && s.endAfter === s.end && s.cut === 0, JSON.stringify(s));
  // K: the traces
  check("K every trace numbers only", bars().every((x) => /^bar (away|back) why=(scroll|down|focus|kbd|reply|attach|mic|asks|own|switch) log=[\d.]+>[\d.]+ aside=[\d.]+ top=-?[\d.]+>-?[\d.]+ end=-?[\d.]+>-?[\d.]+$/.test(x)),
        bars().join(" / "));

  // L: the watchd counter's icons are the bars' (i.ico, one rule) and its box a thumb's (the CSS; chr-space.py measures it)
  P.es.emit("agent", { used: 1000, window: 1e6, model: "claude-opus-5-5", busy: false,
                       watchd: { watches: [{ name: "w", state: "up", since: 1, lines: 0, restarts: 0 }], tasks: [], more: 0 } });
  await sleep(5);
  check("L the counter's icons are i.ico, as the bars'", [...$("wd").querySelectorAll("i")].every((i) => i.className === "ico") && $("wd").querySelectorAll("i.ico").length === 1
        && $("wd").textContent === "👁\uFE0F 1", $("wd").innerHTML);
  check("L its box: 2.75rem wide at least, as tall over the line's 2.3rem, square", /#line2 \{[^}]*--l2: 2\.3rem; min-height: var\(--l2\);/.test(css)
        && /#wd \{[^}]*min-width: 2\.75rem; margin: calc\(\(var\(--l2\) - 2\.75rem\) \/ 2\) -\.5rem; padding: 0 \.5rem; border-radius: 0;/.test(css));
  // M: the footer's sizes (vjt: ▶ at 44 while away, the sign and its buttons a bit lower, the clip as «invia»)
  check("M one row height for the footer's controls: --row, the box's line", /footer \{[^}]*--row: calc\(2\.55em \+ 2px\);/.test(css)
        && /#mic \{[^}]*height: var\(--row\);/.test(css) && /form button \{[^}]*width: var\(--row\); height: var\(--row\);/.test(css)
        && /#pplay \{[^}]*width: var\(--row\); height: var\(--row\);/.test(css));
  check("M the sign's padding only at its sides (its height the row's)", /#toggle \{[^}]*padding: 0 1\.15rem;/.test(css));
  check("M ▶ away keeps its size: no away rule for #pplay", !/footer\.away #pplay/.test(css));
  check("M the clip a disc as «invia», in the box's colours", /#pick \{ background: var\(--it\); border: 1px solid var\(--line\); \}/.test(css));
  check("M the slide's CSS: footer and #level by --slide, none for less motion",
        /footer, #level \{ transition: transform \.2s ease-in-out; \}/.test(css) && /body\.slid footer, body\.slid #level \{ transform: translateY\(var\(--slide, 0px\)\); \}/.test(css)
        && /@media \(prefers-reduced-motion: reduce\) \{ footer, #level \{ transition: none; \} \}/.test(css));

  // N: the slide. jsdom runs no transitions and reads no shorthand: a page with the footer's duration given long hand, and
  // its transitionend dispatched by hand. The rest of this file ran without (no duration: at once, as less motion)
  {
    const Q = page(appPath, htmlPath, { title: "Notes", url: "https://x/a/notes/", route, before: (P) => { phone(P); media(P); } });
    Q.wire();
    const w2 = Q.w, d2 = w2.document, q = (id) => d2.getElementById(id), foot = d2.querySelector("footer"), lg = q("log"), body = d2.body;
    const st = d2.createElement("style");
    st.textContent = "footer, #level { transition-duration: .2s; }";
    d2.head.append(st);
    const out = () => foot.classList.contains("away"), slidOn = () => body.classList.contains("slid");
    const slide = () => parseFloat(body.style.getPropertyValue("--slide"));
    const settle2 = async () => { await sleep(5); Q.ro(); await sleep(5); Q.ro(); await sleep(5); };
    const bars2 = () => Q.traces.filter((t) => t.startsWith("bar ")), slides2 = () => Q.traces.filter((t) => t.startsWith("slide "));
    const ended = (prop = "transform", el = foot, type = "transitionend") => {
      const e = new w2.Event(type, { bubbles: true });
      Object.defineProperty(e, "propertyName", { value: prop });
      el.dispatchEvent(e);
    };
    // body's slid since the last call: the state before each change of its class, then now, repeats dropped
    const recs = [], mo = new w2.MutationObserver((l) => recs.push(...l));
    mo.observe(body, { attributes: true, attributeFilter: ["class"], attributeOldValue: true });
    const flips = () => {
      const seq = recs.splice(0).concat(mo.takeRecords()).map((m) => /\bslid\b/.test(m.oldValue || "")).concat([slidOn()]);
      return seq.filter((x, i) => i === 0 || x !== seq[i - 1]).join();
    };
    const go = async (to) => {
      const cut = Q.cut;
      lg.scrollTop = to === "end" ? lg.scrollHeight : lg.scrollTop + to;
      const before = Q.first(), end = Q.end();
      await settle2();
      return { before, after: Q.first(), end, endAfter: Q.end(), cut: Q.cut - cut };
    };
    await sleep(80);
    await settle2();
    lg.lastElementChild.querySelector("button.track").click();
    await settle2();
    const full = Q.footerH(), lh = lg.clientHeight, D = ROW.mic + ROW.type + 2 * GAP + ROW.player - COMPACT;
    let r = await go(-60);
    check("N 60 px up: the bar slides out by the room it will leave, the layout not yet", slidOn() && slide() === D && !out() && lg.clientHeight === lh
          && Q.footerH() === full && bars2().length === 0 && /^slide out by=[\d.]+ why=scroll$/.test(slides2().slice(-1)[0] || ""), `${slide()} ${D} ${slides2()}`);
    check("N while it slides nothing on screen moved", r.after[1] === r.before[1] && r.endAfter === r.end && r.cut === 0, JSON.stringify(r));
    ended("background-color");
    ended("transform", q("toggle"));
    foot.getClientRects = () => [{}];  // on screen (jsdom has no boxes)
    ended("transform", foot, "transitioncancel");
    delete foot.getClientRects;
    check("N another property's end, a child's, a cancel with the bar on screen: still sliding", slidOn() && !out());
    let b = Q.first();
    ended();
    check("N out of sight: the layout follows, the slide off at once, traced", out() && !slidOn() && lg.clientHeight === lh + D
          && /^bar away why=scroll /.test(bars2().slice(-1)[0] || ""), `${lg.clientHeight} ${bars2()}`);
    check("N the layout following moved nothing", Q.first()[1] === b[1] && Q.cut === r.cut + 0, `${b} ${Q.first()}`);
    // back by scrolling to the end: the layout at once, the bar up from where it was
    flips();
    r = await go("end");
    const f1 = flips();
    check("N back at the end: the layout back, the bar slid in from below (on, then off)", !out() && !slidOn() && f1 === "false,true,false" && slide() === D
          && /^bar back why=scroll /.test(bars2().slice(-1)[0]) && /^slide in by=[\d.]+ why=scroll$/.test(slides2().slice(-1)[0]), `${f1} ${slides2()}`);
    check("N back: nothing moved", r.after[1] === r.before[1] && r.cut === 0 && lg.clientHeight === lh, JSON.stringify(r));
    // out, and back before it is out: it turns round, the layout never changed, nothing traced as away
    const nb = bars2().length;
    await go(-60);
    check("N out again: sliding", slidOn() && !out());
    r = await go("end");
    check("N back before it was out: turned round, never away", !slidOn() && !out() && bars2().length === nb && /^slide turn why=scroll$/.test(slides2().slice(-1)[0]),
          `${bars2().slice(nb)} ${slides2().slice(-1)}`);
    ended();
    check("N the turned slide's end does nothing", !out() && bars2().length === nb);
    // the box focused while it is away: back at once, no slide (a box out of sight takes no focus where it is)
    await go(-60);
    ended();
    check("N away again", out());
    flips();
    q("text").focus();
    await settle2();
    const f2 = flips();
    check("N the box focused: back at once, no slide", !out() && f2 === "false" && /^bar back why=focus /.test(bars2().slice(-1)[0]), `${f2} ${bars2().slice(-1)}`);
    q("text").blur();
    await settle2();
    check("N the box let go, reading back: slides out", slidOn() && !out() && /why=focus$/.test(slides2().slice(-1)[0]), slides2().slice(-1));
    // a cancel with the bar gone from the screen (the permissions page): over, the layout follows
    foot.getClientRects = () => [];
    ended("transform", foot, "transitioncancel");
    delete foot.getClientRects;
    check("N a cancel with no bar on screen: the layout follows", out() && !slidOn());
    check("N every slide trace numbers only", slides2().every((x) => /^slide (out|in) by=[\d.]+ why=\w+$|^slide turn why=\w+$/.test(x)), slides2().join(" / "));
  }
  console.log(`${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})();
