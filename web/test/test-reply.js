// replies (swipe, double click, ✕, every kind of send carries re, the quote jumps), a send refused, and ⤴ share. usage: bun test-reply.js <app.js> <index.html>
const { page, sleep } = require("./harness.js");
const [appPath, htmlPath] = process.argv.slice(2);
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : "  " + extra}`); };
const T = "2026-12-05T20:00:00Z";
const ENTRIES = [
  { id: "r1", who: "claude", time: T, text: "la risposta dell'agente" },
  { id: "u1", who: "user", time: T, text: "una mia", from: "alice" },
  { id: "u2", who: "user", time: T, text: "a quella", from: "alice", reply: { id: "r1", who: "claude", text: "la risposta dell'agente" } },
  { id: "f1", who: "claude", time: T, text: "il brano", file: "20261205T100000000-aaaaaaaa.mp3", filename: "brano.mp3", size: 4000 },
  { id: "i1", who: "user", time: T, text: "foto", image: "20261205T100000000-11111111.png", from: "alice" },
];
const json = (o, status = 200) => ({ ok: status < 300, status, json: async () => o });
const posts = [];
let refuse = 0;
const route = async (url, opt) => {
  if (url === "/a/notes/api/history") return json({ agent: { id: "notes" }, me: { name: "alice", role: "admin", speak: true }, entries: ENTRIES, agents: [] });
  if (/^\/a\/notes\/api\/(say|image|file|audio)/.test(url) && opt && opt.method === "POST") {
    if (refuse) return json({ error: "x" }, refuse);
    posts.push({ url, body: typeof opt.body === "string" ? JSON.parse(opt.body) : null });
    return json({ entry: { id: `n${posts.length}`, who: "user", time: T, text: "x", from: "alice" } }, 202);
  }
  if (/^\/a\/notes\/api\/(file|image)\//.test(url)) return { ok: true, status: 200, blob: async () => new P.w.Blob(["bytes"], { type: "audio/mpeg" }) };
  return undefined;
};
let P;
(async () => {
  P = page(appPath, htmlPath, { title: "Notes", url: "https://x/a/notes/", route });
  await sleep(60);
  const d = P.w.document, $ = (id) => d.getElementById(id), bub = (id) => d.querySelector(`#log .msg[data-id="${id}"]`);
  const touch = (el, type, x, y) => { const e = new P.w.Event(type, { bubbles: true }); Object.assign(e, { touches: type === "touchend" ? [] : [{ clientX: x, clientY: y }] }); el.dispatchEvent(e); };
  // the swipe
  const r1 = bub("r1");
  touch(r1, "touchstart", 50, 300); touch(r1, "touchmove", 80, 302);
  check("a swipe moves the bubble with the finger", /translateX\(30px\)/.test(r1.style.transform), r1.style.transform);
  touch(r1, "touchmove", 140, 303); touch(r1, "touchend", 0, 0);
  check("past 56 px: the reply bar, «Notes» and its words, the bubble back", !$("reply").hidden && $("replytext").textContent === "Notesla risposta dell'agente" && !r1.style.transform, $("replytext").textContent);
  $("unreply").click();
  check("✕: no reply", $("reply").hidden);
  touch(r1, "touchstart", 50, 300); touch(r1, "touchmove", 55, 340); touch(r1, "touchmove", 140, 345); touch(r1, "touchend", 0, 0);
  check("a vertical drag (the log scrolling) never replies", $("reply").hidden && !r1.style.transform);
  touch(r1, "touchstart", 50, 300); touch(r1, "touchmove", 90, 301); touch(r1, "touchend", 0, 0);
  check("let go before 56 px: nothing", $("reply").hidden);
  // a typed reply
  bub("u1").dispatchEvent(new P.w.MouseEvent("dblclick", { bubbles: true }));
  check("a double click (a mouse): the reply bar, «tu» for one's own", !$("reply").hidden && $("replytext").textContent === "tuuna mia" && d.activeElement === $("text"));
  $("text").value = "rispondo";
  $("type").dispatchEvent(new P.w.Event("submit", { cancelable: true }));
  await sleep(30);
  check("typed: POST api/say {text, re}, the bar gone", posts.at(-1).url === "/a/notes/api/say" && posts.at(-1).body.re === "u1" && $("reply").hidden, JSON.stringify(posts.at(-1)));
  $("text").value = "senza";
  $("type").dispatchEvent(new P.w.Event("submit", { cancelable: true }));
  await sleep(30);
  check("the next message answers nothing", !("re" in posts.at(-1).body));
  for (const [code, why] of [[429, /troppi messaggi/], [507, /disco del server/]]) {
    refuse = code;
    $("text").value = `rifiutato ${code}`;
    $("type").dispatchEvent(new P.w.Event("submit", { cancelable: true }));
    await sleep(30);
    check(`refused with ${code}: why, in words`, why.test($("status").title), $("status").title);
  }
  refuse = 0;
  // a file
  bub("r1").dispatchEvent(new P.w.MouseEvent("dblclick", { bubbles: true }));
  const f = new P.w.File(["x"], "a.pdf", { type: "application/pdf" });
  Object.defineProperty($("file"), "files", { value: [f], configurable: true }); $("file").dispatchEvent(new P.w.Event("change"));
  $("type").dispatchEvent(new P.w.Event("submit", { cancelable: true }));
  await sleep(30);
  check("a file: api/file?…&re=r1", /^\/a\/notes\/api\/file\?name=a\.pdf&text=&re=r1$/.test(posts.at(-1).url), posts.at(-1).url);
  // a spoken one
  bub("r1").dispatchEvent(new P.w.MouseEvent("dblclick", { bubbles: true }));
  P.tap(); await sleep(40);
  P.feed(-60, 30); P.feed(-15, 20); P.feed(-60, 30); await sleep(40);
  check("said: api/audio?…&re=r1", posts.some((p) => /^\/a\/notes\/api\/audio\?speech=\d+&voiced=\d+&re=r1$/.test(p.url)), posts.map((p) => p.url).join(" "));
  // the quote in a bubble
  const q = bub("u2").querySelector(".quote");
  check("a reply shows its quote first: «Notes» and the words", q && bub("u2").firstElementChild === q && q.textContent === "Notesla risposta dell'agente");
  let scrolled = null;
  r1.scrollIntoView = (o) => { scrolled = o; };
  q.click();
  check("a tap on the quote goes to the message, and lights it", scrolled && scrolled.block === "center" && r1.classList.contains("flash"));
  // share
  check("⤴ on the file and on the picture, not on words", bub("f1").querySelector(".share") && bub("i1").querySelector(".share") && !bub("r1").querySelector(".share") && !bub("u2").querySelector(".share"));
  const shared = [];
  Object.assign(P.w.navigator, {});
  P.w.navigator.canShare = (o) => Boolean(o.files);
  P.w.navigator.share = async (o) => { shared.push(o); };
  bub("f1").querySelector(".share").click(); await sleep(30);
  check("⤴ with files shareable: the file itself, its own name", shared.length === 1 && shared[0].files[0].name === "brano.mp3");
  P.w.navigator.canShare = () => false;
  bub("i1").querySelector(".share").click(); await sleep(30);
  check("files not shareable: the sheet with the address", shared.length === 2 && shared[1].url === "https://x/a/notes/api/image/20261205T100000000-11111111.png");
  delete P.w.navigator.share; P.w.navigator.share = undefined; P.w.navigator.canShare = undefined;
  let copied = null;
  Object.defineProperty(P.w.navigator, "clipboard", { value: { writeText: async (t) => { copied = t; } }, configurable: true });
  bub("f1").querySelector(".share").click(); await sleep(30);
  check("no sheet: the address copied, said", copied === "https://x/a/notes/api/file/20261205T100000000-aaaaaaaa.mp3" && /link copiato/.test($("status").title));
  console.log(`${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})();
