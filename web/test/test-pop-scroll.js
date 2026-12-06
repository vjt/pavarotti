// the header's panel (#pop: the state, the watches, the agents, the models) is never taller than its room: from under the
// header down to the bottom of the body's content, the app's bottom (the keyboard's top when it is up) less the body's
// bottom padding; longer, it scrolls in itself, and a drag in it scrolls it (the drag guard lets it through), also while
// the 1 s redraw would replace what the finger holds. usage: bun test-pop-scroll.js <app.js> <index.html>
//
// jsdom has no layout: the body's bottom, the panel's top and the panel's scroll sizes are modelled.
const { page, sleep } = require("./harness.js");
const [appPath, htmlPath] = process.argv.slice(2);
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : "  " + extra}`); };
const H = 844, K = 336, TOP = 110;  // an iPhone's layout viewport, its keyboard, the panel's top (under the header)
const now = () => Math.floor(Date.now() / 1000);

function phone(P) {
  const w = P.w, vv = new w.EventTarget();
  Object.assign(vv, { width: 390, height: H, offsetLeft: 0, offsetTop: 0, pageLeft: 0, pageTop: 0, scale: 1 });
  Object.defineProperty(w, "visualViewport", { value: vv, configurable: true });
  Object.defineProperty(w, "innerHeight", { value: H, configurable: true });
  Object.defineProperty(w.document.documentElement, "clientHeight", { get: () => H, configurable: true });
  P.vv = vv;
  P.move = (o) => { Object.assign(vv, o); vv.dispatchEvent(new w.Event("resize")); vv.dispatchEvent(new w.Event("scroll")); };
}
// the layout: the body is the app (where fit() put it, else the layout viewport), the panel's top under the header
function layout(P) {
  const d = P.w.document, s = d.documentElement.style;
  const app = () => { const t = s.getPropertyValue("--app-top"), h = s.getPropertyValue("--app-h");
                      const top = t ? parseFloat(t) : 0; return { top, bottom: top + (h ? parseFloat(h) : H) }; };
  d.body.getBoundingClientRect = () => ({ ...app(), left: 0, right: 390, width: 390, height: app().bottom - app().top });
  const pop = d.getElementById("pop");
  pop.getBoundingClientRect = () => ({ top: app().top + TOP, bottom: 0, left: 0, right: 0, width: 0, height: 0 });
  P.pad = parseFloat(P.w.getComputedStyle(d.body).paddingBottom) || 0;  // what jsdom computes of the body's padding
  P.room = () => Math.floor(app().bottom - P.pad - (app().top + TOP));
  // its scroll sizes: content of `content` px in a box as tall as its max-height
  P.scroller = (content) => {
    Object.defineProperty(pop, "scrollHeight", { get: () => content, configurable: true });
    Object.defineProperty(pop, "clientHeight", { get: () => Math.min(content, parseFloat(pop.style.maxHeight) || content), configurable: true });
  };
}

const SUBS = Array.from({ length: 30 }, (_, i) => ({ desc: `subagent number ${i}`, model: "opus", start: now() - 600, tool: "Bash", last: now() - 5 }));
const STATE = { used: 120000, window: 1000000, model: "claude-opus-5-5", busy: true, subs: SUBS,
  watchd: { watches: Array.from({ length: 20 }, (_, i) => ({ name: `w${i}`, state: "up", since: now() - 60, lines: 1, restarts: 0 })), tasks: [], more: 0 } };

(async () => {
  const P = page(appPath, htmlPath, { before: phone });
  await sleep(30);
  layout(P);
  const w = P.w, d = w.document, $ = (id) => d.getElementById(id), pop = $("pop");
  const css = [...d.querySelectorAll("style")].map((s) => s.textContent).join("\n");
  const touch = (el, type, y) => { const e = new w.Event(type, { bubbles: true, cancelable: true });
    Object.assign(e, { touches: type === "touchend" || type === "touchcancel" ? [] : [{ clientX: 100, clientY: y }] }); el.dispatchEvent(e); return e; };
  const drag = (el, from, to) => { touch(el, "touchstart", from); const e = touch(el, "touchmove", to); return e.defaultPrevented; };

  check("CSS: every panel scrolls in itself, contained", /#pop \{[^}]*overflow-y: auto; overscroll-behavior: contain; \}/.test(css));
  check("CSS: no fixed share of the screen for the watches' panel any more", !/65dvh/.test(css));

  P.es.emit("agent", STATE);
  $("session").click();
  check("the state panel opens", !pop.hidden && pop.className === "state" && pop.querySelectorAll(".sub").length === 30, pop.className);
  check("its max-height: from under the header to the app's bottom less the body's padding",
        pop.style.maxHeight === `${P.room()}px` && P.room() === H - TOP - P.pad, `${pop.style.maxHeight} room=${P.room()}`);

  // the keyboard: fit() puts the app on the visual viewport, and the panel's room follows
  P.move({ height: H - K, offsetTop: 0 });
  check("keyboard up: the room is what the keyboard leaves", pop.style.maxHeight === `${H - K - TOP - P.pad}px`, pop.style.maxHeight);
  P.move({ height: H - K, offsetTop: K });  // iOS panned the page by the keyboard: the app moves down with it
  check("keyboard up, page panned: the same room", pop.style.maxHeight === `${H - K - TOP - P.pad}px`, pop.style.maxHeight);
  P.move({ height: H, offsetTop: 0 });
  check("keyboard down: the whole room again", pop.style.maxHeight === `${H - TOP - P.pad}px`, pop.style.maxHeight);

  // the drag guard: a drag in the panel scrolls it, unless it pushes past an end; anywhere else (the header) it is stopped
  P.scroller(2400);
  const inner = pop.querySelectorAll(".sub")[10];
  pop.scrollTop = 500;
  check("a drag up in the middle of it scrolls it (not prevented)", !drag(inner, 400, 300));
  touch(inner, "touchend", 0);
  check("a drag down in the middle of it scrolls it (not prevented)", !drag(inner, 300, 400));
  touch(inner, "touchend", 0);
  pop.scrollTop = 0;
  check("at its top, a drag down is stopped (iOS would pan the app)", drag(inner, 300, 400));
  touch(inner, "touchend", 0);
  pop.scrollTop = 2400 - (H - TOP - P.pad);
  check("at its end, a drag up is stopped", drag(inner, 400, 300));
  touch(inner, "touchend", 0);
  check("a drag on the header is stopped", drag($("title"), 300, 400));
  touch($("title"), "touchend", 0);

  // the 1 s redraw: not under a finger on the panel; after it lifts, at the next tick
  pop.scrollTop = 500;
  touch(inner, "touchstart", 400);
  w.document.dispatchEvent(Object.assign(new w.Event("pointercancel"), {}));  // iOS: the drag became a scroll
  await sleep(1300);
  check("held: no redraw, the finger's node is still in the panel", inner.isConnected && pop.contains(inner));
  check("held: the drag still scrolls it", !touch(inner, "touchmove", 300).defaultPrevented);
  touch(inner, "touchend", 0);
  await sleep(1300);
  check("let go: drawn again at the next tick", !inner.isConnected && pop.querySelectorAll(".sub").length === 30);

  // the watches' panel and the agents' list: the same room
  $("wd").click();
  check("the watches' panel: the same max-height", pop.className === "watchd" && pop.style.maxHeight === `${H - TOP - P.pad}px`, `${pop.className} ${pop.style.maxHeight}`);
  P.move({ height: H - K, offsetTop: 0 });
  check("the watches' panel follows the keyboard", pop.style.maxHeight === `${H - K - TOP - P.pad}px`, pop.style.maxHeight);
  P.move({ height: H, offsetTop: 0 });
  // a tab still switches with a tap (pointerdown, pointerup, click, no touch held)
  const tab = pop.querySelectorAll(".tabs button")[1];
  tab.dispatchEvent(new w.Event("pointerdown", { bubbles: true }));
  tab.dispatchEvent(new w.Event("pointerup", { bubbles: true }));
  tab.click();
  await sleep(10);
  check("a tab still switches", pop.querySelectorAll(".tabs button")[1].getAttribute("aria-selected") === "true");
  // a closed panel is never sized
  $("wd").click();
  check("closed: hidden", pop.hidden);
  P.move({ height: H - K, offsetTop: 0 });
  check("closed: fit() leaves it alone", pop.style.maxHeight === `${H - TOP - P.pad}px`, pop.style.maxHeight);

  console.log(`${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})();
