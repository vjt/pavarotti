// room on a small phone: the bar is the log's last part, after the messages, carried by the log's own scroll as the end
// of the messages is, and held at the log's bottom by what of it stays (sticky, --carry): its top down to the player, the
// level line alone without a player, all of it while it must stay (the box focused, the keyboard up, a reply or files
// waiting, on air, permission requests). usage: bun test-space.js <app.js> <index.html>
//
// jsdom lays nothing out and scrolls nothing: the bar is a model here (its rows shown, one under the other, the gaps and
// the padding), so is the log's scroll (its content the messages, 100 px each, then the bar). What is tested: where the
// bar is, the CSS it stands on, --carry from the bar's boxes and its traces, every case that keeps all of it, and that the
// bar's own changes never pull the log to its end. The real layout, frame by frame, is chr-carry.py's (Chromium, WebKit).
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

// whole px: the bar's top padding, the level line and its margin, the gap between its rows, its bottom padding
const H = 667, W = 375, LOGH = 549, MSG = 100, MGAP = 8, PADT = 5, LEVEL = 4, LMB = 2, GAP = 8, PADB = 8, K = 260;
const ROW = { asks: 120, player: 60, mic: 45, reply: 48, attach: 72, type: 45 };
function phone(P) {
  const w = P.w, d = w.document, $ = (id) => d.getElementById(id);
  const vv = new w.EventTarget();
  Object.assign(vv, { width: W, height: H, offsetLeft: 0, offsetTop: 0, pageLeft: 0, pageTop: 0, scale: 1 });
  Object.defineProperty(w, "visualViewport", { value: vv, configurable: true });
  Object.defineProperty(w, "innerHeight", { value: H, configurable: true });
  Object.defineProperty(d.documentElement, "clientHeight", { get: () => H, configurable: true });
  P.kb = (up) => { vv.height = up ? H - K : H; vv.dispatchEvent(new w.Event("resize")); };
  // the bar: its rows shown, from its top: [id, top, height]
  const rows = () => {
    const out = [["level", PADT, LEVEL]];
    let y = PADT + LEVEL + LMB;
    for (const id of ["asks", "player", "mic", "reply", "attach", "type"]) {
      if ($(id).hidden) continue;
      y += GAP;
      out.push([id, y, ROW[id]]);
      y += ROW[id];
    }
    return { out, h: y + PADB };
  };
  P.barH = () => rows().h;
  P.rows = rows;
  let raw = 0;
  const log = () => $("log"), msgs = () => log().querySelectorAll(".msg").length;
  const content = () => MGAP + msgs() * (MSG + MGAP) + rows().h;
  const max = () => Math.max(0, content() - LOGH);
  const TOP = 118, FTOP = 400;  // where the log and (any place: room reads differences) the bar sit
  const E = w.Element.prototype, real = E.getBoundingClientRect;
  E.getBoundingClientRect = function () {
    if (this.tagName === "FOOTER") return { top: FTOP, bottom: FTOP + rows().h, height: rows().h, left: 0, right: W, width: W };
    const r = rows().out.find(([id]) => id === this.id);
    if (r) return { top: FTOP + r[1], bottom: FTOP + r[1] + r[2], height: r[2], left: 0, right: W, width: W };
    if (this.id === "log") return { top: TOP, bottom: TOP + LOGH, height: LOGH, left: 0, right: W, width: W };
    return real.call(this);
  };
  // the bar's bottom padding as a browser computes it (jsdom gives the declared .5rem)
  const gcs = w.getComputedStyle;
  w.getComputedStyle = (el, ...a) => {
    const cs = gcs.call(w, el, ...a);
    return el && el.tagName === "FOOTER" ? new Proxy(cs, { get: (t, k) => (k === "paddingBottom" ? `${PADB}px` : typeof t[k] === "function" ? t[k].bind(t) : t[k]) }) : cs;
  };
  P.wire = () => {
    const l = log();
    Object.defineProperty(l, "clientHeight", { get: () => LOGH, configurable: true });
    Object.defineProperty(l, "clientWidth", { get: () => W, configurable: true });
    Object.defineProperty(l, "scrollHeight", { get: () => Math.max(content(), LOGH), configurable: true });
    Object.defineProperty(l, "scrollTop", { get: () => Math.min(raw, max()), set: (v) => {
      const was = raw;
      raw = Math.max(0, Math.min(v, max()));
      if (raw !== was) setTimeout(() => l.dispatchEvent(new w.Event("scroll")), 0);  // as a browser's: the next frame
    }, configurable: true });
    l.scrollTo = (o) => { l.scrollTop = o.top; };
  };
  // ResizeObservers by element: a test calls the bar's, as a browser would on a change of its size
  const ros = [];
  w.ResizeObserver = class { constructor(cb) { this.cb = cb; ros.push(this); } observe(el) { this.el = el; } };
  P.resized = (el) => { for (const r of ros) if (r.el === el) r.cb([]); };
  P.end = () => Math.round(log().scrollHeight - log().scrollTop - log().clientHeight);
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
  const carry = () => parseFloat(footer.style.getPropertyValue("--carry"));
  const bars = () => P.traces.filter((t) => t.startsWith("bar "));
  const lastBar = () => bars().slice(-1)[0] || "";
  const resize = async () => { P.resized(footer); await sleep(5); };
  const css = [...d.querySelectorAll("style")].map((s) => s.textContent).join("\n");
  await sleep(80);
  await resize();
  const msgs = () => [...log.querySelectorAll(".msg")];

  // A: where the bar is
  check("A the bar is the log's last part: the footer its last child, after every message, #level its first row",
        footer.parentElement === log && log.lastElementChild === footer && msgs().length === 30 && msgs().every((m) => m.compareDocumentPosition(footer) & 4)
        && footer.firstElementChild === $("level"));
  P.es.emit("msg", { id: "r30", who: "claude", time: T, text: "una nuova" });
  await sleep(10);
  check("A a new reply goes in before the bar", log.lastElementChild === footer && footer.previousElementSibling.dataset.id === "r30",
        footer.previousElementSibling && footer.previousElementSibling.dataset.id);
  check("A the bar is not read out with the messages (its own aria-live off)", log.getAttribute("aria-live") === "polite" && footer.getAttribute("aria-live") === "off");

  // B: the CSS it stands on
  check("B sticky at the log's bottom, less --carry; pushed down when the messages are few; the log's whole width; opaque",
        /footer \{ position: sticky; bottom: calc\(-1 \* var\(--carry, 0px\)\); flex: none; margin: auto -1rem 0; padding: \.3rem 1rem \.5rem;\s+background: var\(--bg\);/.test(css));
  check("B the log has no padding under: the bar is its end", /#log \{[^}]*padding: \.8rem 1rem 0;/.test(css));
  check("B no slide, no transition, no layout of its own going away: no .away, --aside, .slid, transform",
        !/footer\.away|--aside|body\.slid|--slide/.test(css) && !/footer[^{]*\{[^}]*(transition|transform)/.test(css));
  check("B ↓ over the bar's top, with it", /#down \{ position: absolute; right: 1rem; bottom: calc\(100% \+ \.3rem\);/.test(css));
  check("B the permissions page hides the log, the bar with it", /body\.perms > header, body\.perms > #log \{ display: none; \}/.test(css));

  // C: what the scroll may take away: all but the bar's top down to the player and its bottom padding
  msgs().find((m) => m.dataset.id === "r29").querySelector("button.track").click();
  await sleep(10);
  await resize();
  let R = P.rows(), pl = R.out.find(([id]) => id === "player");
  check("C with a player: --carry = the bar less its top down to the player's bottom and the padding under",
        !$("player").hidden && carry() === R.h - (pl[1] + pl[2] + PADB), `${carry()} vs ${R.h - (pl[1] + pl[2] + PADB)}`);
  check("C traced, numbers only", /^bar free why=\w+ carry=[\d.]+$/.test(lastBar()), lastBar());
  $("pclose").click();
  await sleep(10);
  await resize();
  R = P.rows();
  check("C no player: only the level line stays", $("player").hidden && carry() === R.h - (PADT + LEVEL), `${carry()} vs ${R.h - (PADT + LEVEL)}`);
  msgs().find((m) => m.dataset.id === "r29").querySelector("button.track").click();
  await sleep(10);
  await resize();
  const free = carry();

  // D: all of it stays while the box has the focus; let go, the scroll may take it again
  $("text").focus();
  await sleep(5);
  check("D the box focused: --carry 0 (why=focus)", carry() === 0 && /^bar pin why=focus carry=0$/.test(lastBar()), lastBar());
  $("text").blur();
  await sleep(5);
  check("D let go: --carry back (why=focus)", carry() === free && /^bar free why=focus carry=[\d.]+$/.test(lastBar()), lastBar());
  // E: the keyboard up, whatever has the focus
  P.kb(true);
  await sleep(20);
  check("E the keyboard up: --carry 0 (why=kbd)", carry() === 0 && /^bar pin why=kbd /.test(lastBar()), lastBar());
  P.kb(false);
  await sleep(20);
  check("E the keyboard down: back (why=kbd)", carry() === free && /^bar free why=kbd /.test(lastBar()), lastBar());

  // F: a reply: all of it there before the box takes the focus, in the same tap; stays while it waits; ✕ lets it go
  const r = msgs()[10];
  const touch = (el, type, x, y) => { const e = new w.Event(type, { bubbles: true }); Object.assign(e, { touches: type === "touchend" ? [] : [{ clientX: x, clientY: y }] }); el.dispatchEvent(e); };
  let carryAtFocus = null;
  $("text").addEventListener("focus", () => { carryAtFocus = carry(); }, { once: true });
  touch(r, "touchstart", 50, 300); touch(r, "touchmove", 80, 302); touch(r, "touchmove", 140, 303); touch(r, "touchend", 0, 0);
  check("F a swipe: the reply waits, --carry 0 before the box takes the focus", !$("reply").hidden && carryAtFocus === 0 && d.activeElement === $("text")
        && bars().some((b) => /^bar pin why=reply /.test(b)), `${carryAtFocus} ${bars().slice(-2)}`);
  $("text").blur();
  await sleep(5);
  check("F the reply waiting, the box let go: still 0", carry() === 0);
  $("unreply").click();
  await sleep(5);
  check("F ✕: back (why=reply)", carry() === free && /^bar free why=reply /.test(lastBar()), lastBar());

  // G: files waiting
  const f = new w.File(["x"], "nota.txt", { type: "text/plain" });
  Object.defineProperty($("file"), "files", { value: [f], configurable: true });
  $("file").dispatchEvent(new w.Event("change"));
  await sleep(10);
  check("G a file waiting: 0 (why=attach)", carry() === 0 && !$("attach").hidden && /^bar pin why=attach /.test(lastBar()), lastBar());
  $("attach").querySelector("button").click();
  await sleep(10);
  check("G its ✕: back (why=attach)", carry() === free && /^bar free why=attach /.test(lastBar()), lastBar());

  // H: on air (its sign seen); «pausa» lets it go
  $("toggle").click();
  await sleep(20);
  check("H on air: 0 (why=mic)", carry() === 0 && P.st().on && /^bar pin why=mic /.test(lastBar()), lastBar());
  $("toggle").click();
  await sleep(20);
  check("H pausa: back (why=mic)", carry() === free && !P.st().on && /^bar free why=mic /.test(lastBar()), lastBar());

  // I: permission requests: all of it while one shows (#asks is in it), back when none
  P.es.emit("perms", { pending: [REQ] });
  await sleep(10);
  check("I a permission request: 0 (why=asks), #asks shown", carry() === 0 && !$("asks").hidden && /^bar pin why=asks /.test(lastBar()), lastBar());
  P.es.emit("perms", { pending: [] });
  await sleep(8200);  // the card says it is no longer waiting, then goes (twice ASK_GONE_MS)
  check("I the request gone: back (why=asks)", carry() === free && $("asks").hidden && /^bar free why=asks /.test(lastBar()), lastBar());

  // J: the bar's own changes are not the log's end moving: 20 px short of the end (inside the tolerance, still «at the
  // end»), a change in the bar leaves the log where it is; a change in the messages takes it to the end
  log.scrollTop = log.scrollHeight;
  await sleep(10);
  log.scrollTop = log.scrollTop - 20;
  await sleep(10);
  check("J 20 px short of the end, inside the tolerance: no ↓", P.end() === 20 && $("down").hidden, P.end());
  $("pname").textContent = "un altro nome";
  $("pnow").textContent = "0:01";
  await sleep(10);
  check("J the player's name and clock changed: the log where it was", P.end() === 20, P.end());
  P.es.emit("msg", { id: "r31", who: "claude", time: T, text: "un'altra" });
  await sleep(10);
  check("J a new reply: the log at its end", P.end() === 0, P.end());
  // the bar's size changed (a reply row): --carry measured again, the end kept in view at the end
  log.scrollTop = log.scrollTop - 20;
  await sleep(10);
  $("reply").hidden = false;
  await resize();
  check("J the bar resized at the end: kept at the end", P.end() === 0, P.end());
  $("reply").hidden = true;
  await resize();

  // K: the traces
  check("K every trace numbers only", bars().every((x) => /^bar (pin|free) why=(size|focus|kbd|reply|attach|mic|asks) carry=[\d.]+$/.test(x)), bars().join(" / "));

  // L: the watchd counter's icons are the bars' (i.ico, one rule) and its box a thumb's (the CSS; chr-header.py measures it)
  P.es.emit("agent", { used: 1000, window: 1e6, model: "claude-opus-5-5", busy: false,
                       watchd: { watches: [{ name: "w", state: "up", since: 1, lines: 0, restarts: 0 }], tasks: [], more: 0 } });
  await sleep(5);
  check("L the counter's icons are i.ico, as the bars'", [...$("wd").querySelectorAll("i")].every((i) => i.className === "ico") && $("wd").querySelectorAll("i.ico").length === 1
        && $("wd").textContent === "👁\uFE0F\u202f1", $("wd").innerHTML);
  check("L its box: 2.75rem wide at least, as tall over the row's --hrow, over the gap left to the bars, square",
        /header \{[^}]*--bline: calc\(1\.4 \* \.8rem\); --hrow: calc\(2 \* var\(--bline\) \+ \.2rem\);/.test(css)
        && /#who \{[^}]*min-height: var\(--hrow\);/.test(css) && /header \{[^}]* gap: \.35rem;/.test(css)
        && /#wd \{[^}]*min-width: 2\.75rem; margin: calc\(\(var\(--hrow\) - 2\.75rem\) \/ 2\) -\.5rem calc\(\(var\(--hrow\) - 2\.75rem\) \/ 2\) -\.35rem;\s*padding: 0 \.5rem 0 \.35rem; border-radius: 0;/.test(css));
  // M: the footer's sizes (vjt: ▶ at 44, the sign and its buttons a bit lower, the clip as «invia»)
  check("M one row height for the footer's controls: --row, the box's line", /footer \{[^}]*--row: calc\(2\.55em \+ 2px\);/.test(css)
        && /#mic \{[^}]*height: var\(--row\);/.test(css) && /form button \{[^}]*width: var\(--row\); height: var\(--row\);/.test(css)
        && /#pplay \{[^}]*width: var\(--row\); height: var\(--row\);/.test(css));
  check("M the sign's padding only at its sides (its height the row's)", /#toggle \{[^}]*padding: 0 1\.15rem;/.test(css));
  check("M the clip a disc as «invia», in the box's colours", /#pick \{ background: var\(--it\); border: 1px solid var\(--line\); \}/.test(css));
  console.log(`${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})();
