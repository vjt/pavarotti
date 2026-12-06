// a bubble's whole words: a tap opens a menu, «copia» / «condividi» / «rispondi»; links, swipe, double click untouched.
// (where the menu goes, and what closes it: test-menu.js)
// usage: bun test-copy.js <app.js> <index.html>
const { page, sleep } = require("./harness.js");
const [appPath, htmlPath] = process.argv.slice(2);
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : "  " + extra}`); };
const T = "2026-12-05T20:00:00Z";
const LONG = "Prima riga di una risposta lunga, più lunga dei 140 caratteri di una citazione, con un link https://example.org/a/b?c=1, e poi.\n\nSeconda riga «virgolette» e un'altra frase ancora per allungare il messaggio oltre ogni ragionevole quota.";
const ENTRIES = [
  { id: "r1", who: "claude", time: T, text: LONG },
  { id: "u1", who: "user", time: T, text: "una mia", from: "alice" },
  { id: "u2", who: "user", time: T, text: "a quella", from: "alice", reply: { id: "r1", who: "claude", text: "Prima riga" } },
  { id: "i1", who: "user", time: T, text: "la didascalia", image: "20261205T100000000-11111111.png", from: "alice" },
  { id: "f1", who: "claude", time: T, text: "", file: "20261205T100000000-bbbbbbbb.pdf", filename: "doc.pdf", size: 4000 },
  { id: "v1", who: "user", time: T, text: "", audio: true, heard: false, from: "alice" },
];
const json = (o, status = 200) => ({ ok: status < 300, status, json: async () => o });
const route = async (url, opt, P) => {
  if (url === "/a/notes/api/trace") { P.traces.push(JSON.parse(opt.body).ev.replace(/^\S+ /, "")); return { ok: true }; }
  if (url === "/a/notes/api/history") return json({ agent: { id: "notes" }, me: { name: "alice", role: "admin", speak: true }, entries: ENTRIES, agents: [] });
  return undefined;
};
let P;
(async () => {
  let copied = [], shared = [], copyFails = null, shareFails = null;
  P = page(appPath, htmlPath, { title: "Notes", url: "https://x/a/notes/", route, before: (P) => {
    Object.defineProperty(P.w.navigator, "clipboard", { value: { writeText: (t) => { copied.push(t); return copyFails ? Promise.reject(copyFails) : Promise.resolve(); } }, configurable: true });
    P.w.navigator.share = (o) => { shared.push(o); return shareFails ? Promise.reject(shareFails) : Promise.resolve(); };
  } });
  await sleep(60);
  const w = P.w, d = w.document, $ = (id) => d.getElementById(id), bub = (id) => d.querySelector(`#log .msg[data-id="${id}"]`);
  const words = (id) => bub(id).querySelector(":scope > span");
  // a tap as a browser sends it: its pointerdown, then its click
  const tap = (el, detail = 1) => {
    el.dispatchEvent(new w.MouseEvent("pointerdown", { bubbles: true, cancelable: true }));
    el.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true, detail }));
  };
  const open = () => !$("menu").hidden;
  const row = (id) => (open() && bub(id).classList.contains("picked") ? $("menu") : null);  // the menu, if it is this bubble's
  const labels = (id) => row(id) ? [...row(id).querySelectorAll("button")].map((b) => b.textContent).join("|") : null;
  const btn = (id, label) => [...row(id).querySelectorAll("button")].find((b) => b.textContent === label);
  const touch = (el, type, x, y) => { const e = new w.Event(type, { bubbles: true }); Object.assign(e, { touches: type === "touchend" ? [] : [{ clientX: x, clientY: y }] }); el.dispatchEvent(e); };

  check("nothing open at first", !open() && !d.querySelector(".picked"));
  tap(words("r1"));
  check("a tap on a reply's words: the menu, ascolta | copia | condividi | rispondi, outside the bubble and the log", labels("r1") === "ascolta|copia|condividi|rispondi"
        && !bub("r1").contains($("menu")) && !$("log").contains($("menu")) && $("menu").getAttribute("role") === "menu", labels("r1"));
  check("the old row is gone: nothing added to the bubble", !d.querySelector(".acts") && bub("r1").lastElementChild.tagName === "SMALL");
  // copia: inside the tap, the message's own words, whole
  btn("r1", "copia").click();
  check("copia: writeText called inside the tap (synchronously)", copied.length === 1);
  check("copia: the whole text, newlines and the link as written, no time/quote", copied[0] === LONG, JSON.stringify(copied[0]));
  await sleep(10);
  check("copiato ✓ shown on the button", btn("r1", "copiato ✓") && btn("r1", "copiato ✓").classList.contains("done"), labels("r1"));
  check("traced with the length only", P.has(new RegExp(`^copy ok chars=${LONG.length}$`)), P.traces.join(" / "));
  check("the menu stays meanwhile", Boolean(row("r1")));
  await sleep(1300);
  check("the menu closes by itself after the confirmation", !open() && !bub("r1").classList.contains("picked") && P.has(/^pop copia$/) && P.has(/^pop close done$/));
  // the link is still a link, and a tap on it opens no menu
  const a = words("r1").querySelector("a");
  check("the link is still a link", a && a.href === "https://example.org/a/b?c=1" && a.target === "_blank");
  a.addEventListener("click", (ev) => ev.preventDefault());  // jsdom would navigate
  tap(a);
  check("a tap on the link opens no menu", !open());
  // toggle, one at a time, outside closes
  tap(words("u1"));
  check("a tap on my own bubble opens its menu", labels("u1") === "copia|condividi|rispondi");
  tap(words("u1"));
  check("a second tap on it closes it, and opens nothing", !open() && !d.querySelector(".picked"));
  tap(words("u1")); tap(words("r1"));
  check("a tap on another bubble: only that one open", !row("u1") && row("r1") && d.querySelectorAll(".picked").length === 1);
  tap($("log"));
  check("a tap outside the bubble closes it", !open());
  tap(words("r1"));
  tap(bub("r1").querySelector("small"));
  check("a tap on the time is the bubble too (closes it)", !row("r1"));
  // condividi
  tap(words("u1"));
  btn("u1", "condividi").click();
  check("condividi: navigator.share({text}) inside the tap, the menu closed", shared.length === 1 && shared[0].text === "una mia" && Object.keys(shared[0]).join() === "text" && !row("u1"), JSON.stringify(shared));
  await sleep(10);
  check("share traced", P.has(/^share text ok chars=7$/));
  shareFails = Object.assign(new Error("annullato"), { name: "AbortError" });
  const statusBefore = $("status").textContent;
  tap(words("u1")); btn("u1", "condividi").click(); await sleep(10);
  check("share cancelled: silent", $("status").textContent === statusBefore && P.has(/^share text AbortError$/), $("status").textContent);
  shareFails = null;
  // rispondi
  tap(words("u2"));
  check("a reply's bubble: the quote is a button, a tap on the words opens the menu", labels("u2") === "copia|condividi|rispondi");
  btn("u2", "copia").click();
  check("a reply copies its own words, not the quote", copied.at(-1) === "a quella");
  tap(words("r1"));
  btn("r1", "rispondi").click();
  check("rispondi: the reply bar, the menu closed, the box focused", !$("reply").hidden && !row("r1") && d.activeElement === $("text") && /^Notes/.test($("replytext").textContent));
  $("unreply").click();
  // the picture: its caption; a tap on the picture is the viewer's
  const img = bub("i1").querySelector("img");
  try { tap(img); } catch { /* the viewer, in jsdom */ }
  check("a tap on the picture opens no menu", !open());
  if (d.querySelector("#viewer") && d.querySelector("#viewer").open) d.querySelector("#viewer").close();
  tap(words("i1"));
  btn("i1", "copia").click();
  check("a picture's bubble copies its caption", copied.at(-1) === "la didascalia");
  check("⤴ of the picture still there", Boolean(bub("i1").querySelector(".share")));
  // a file with no caption, a voice not yet heard: only rispondi
  tap(bub("f1").querySelector("small"));
  check("a reply's file without caption: only rispondi (nothing to say: no ascolta)", labels("f1") === "rispondi", labels("f1"));
  tap(words("v1"));
  check("a voice not yet heard: only rispondi", labels("v1") === "rispondi", labels("v1"));
  tap($("log"));
  P.es.emit("heard", { id: "v1", text: "detto a voce" });
  tap(words("v1"));
  btn("v1", "copia").click();
  check("heard: its transcript copied", copied.at(-1) === "detto a voce");
  tap($("log"));
  // a double click (a mouse): its first click opens, the second is ignored, the dblclick closes and replies
  tap(words("u1"), 1); tap(words("u1"), 2);
  bub("u1").dispatchEvent(new w.MouseEvent("dblclick", { bubbles: true }));
  check("double click: no menu left, the reply bar", !open() && !$("reply").hidden && $("replytext").textContent === "tuuna mia");
  $("unreply").click();
  // the swipe still replies, and opens nothing
  const r1 = bub("r1");
  touch(r1, "touchstart", 50, 300); touch(r1, "touchmove", 80, 302);
  check("the swipe still moves the bubble", /translateX\(30px\)/.test(r1.style.transform));
  touch(r1, "touchmove", 140, 303); touch(r1, "touchend", 0, 0);
  check("the swipe still replies, no menu", !$("reply").hidden && !open());
  $("unreply").click();
  // words selected with a mouse: no menu
  const range = d.createRange(); range.selectNodeContents(words("u1"));
  w.getSelection().removeAllRanges(); w.getSelection().addRange(range);
  tap(words("u1"));
  check("words selected in the bubble: no menu", !open());
  w.getSelection().removeAllRanges();
  // the clipboard refuses
  copyFails = Object.assign(new Error("no"), { name: "NotAllowedError" });
  tap(words("u1")); btn("u1", "copia").click(); await sleep(10);
  check("clipboard refused: said, traced, no ✓", /copia non riuscita/.test($("status").textContent) && P.has(/^copy NotAllowedError$/) && btn("u1", "copia"), $("status").textContent);
  copyFails = null;
  tap($("log"));
  // keyboard: a tap on «copia» while typing leaves the box focused
  $("text").focus();
  tap(words("u1"));
  const c = btn("u1", "copia"), pd = new w.Event("pointerdown", { bubbles: true, cancelable: true });
  c.dispatchEvent(pd);
  c.click();
  check("typing: «copia» never takes the focus", pd.defaultPrevented && d.activeElement === $("text"));
  // no clipboard, no share sheet: only rispondi
  tap($("log"));
  Object.defineProperty(w.navigator, "clipboard", { value: undefined, configurable: true });
  w.navigator.share = undefined;
  tap(words("u1"));
  check("no clipboard, no sheet: only rispondi", labels("u1") === "rispondi", labels("u1"));
  console.log(`${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})();
