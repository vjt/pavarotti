// The session stopped with Esc, and the dialogs of its terminal, on the page: the banner for everyone, «Ripristina» for an
// admin only, its outcome; the messages held say «in attesa»; a dialog's card for an admin only, a button per option, hidden
// while a permission request waits, its answer and how it went; ⏸ and the count in the agents' list.
// usage: bun test-halt.js <app.js> <index.html>
const { page, sleep } = require("./harness.js");
const [appPath, htmlPath] = process.argv.slice(2);
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : "  " + extra}`); };
const json = (o, status = 200) => ({ ok: status < 300, status, json: async () => o });
const now = Math.floor(Date.now() / 1000);
const STATE = (o = {}) => ({ used: 120000, window: 1000000, model: "claude-opus-5-5", busy: false, ...o });
const STOP = (o = {}) => ({ held: { voce: 3, tg: 1 }, since: now - 60, ids: ["0000aaaa"], ...o });
const D = (id, o = {}) => ({ id, title: "Do you trust the files in this folder?", lines: ["Do you trust the files in this folder?",
  "/srv/x", "❯ 1. Yes, proceed", "  2. No, exit"], options: [{ n: 1, label: "Yes, proceed" }, { n: 2, label: "No, exit" }], ...o });
const PERM = { id: "1".repeat(16), tool: "Bash", agent: "proj", what: "ls", desc: "", rules: ["Bash(ls)"], kind: "dialog",
  at: now, until: now + 300 };

function open(role) {
  const S = { posts: [], reply: null };
  const route = async (url, opt) => {
    if (url === "/a/claude/api/history") return json({ agent: { id: "claude" }, me: { name: "x", role, speak: true }, entries: [],
      agents: [{ id: "claude", title: "Claude" }, { id: "notes", title: "Notes", ...(role === "admin" ? { perms: 1, dialogs: 2 } : {}) }] });
    if (url === "/a/claude/api/perms") return role === "admin" ? json({ pending: [], done: [] }) : json({ error: "admins only" }, 403);
    if (url === "/a/claude/api/unstop" || url === "/a/claude/api/dialog-answer") {
      const b = JSON.parse(opt.body);
      S.posts.push([url.split("/").pop(), b]);
      return S.reply ? S.reply(b) : json({ req: `0000000${S.posts.length}` }, 202);
    }
    return undefined;
  };
  const P = page(appPath, htmlPath, { route, title: "Claude" });
  P.S = S;
  return P;
}
const msg = (P, id, text) => {
  P.es.emit("msg", { id, time: new Date().toISOString(), who: "user", text, from: "x", role: "admin", answered: false });
  P.es.emit("status", { id, state: "ricevuto" });
};
const small = (P, id) => P.w.document.querySelector(`.msg[data-id="${id}"] small`).textContent.replace(/^\S+/, "");

(async () => {
  // ---- a viewer: the banner, no button, no dialogs
  {
    const P = open("viewer");
    await sleep(40);
    const d = P.w.document, $ = (id) => d.getElementById(id);
    msg(P, "0000aaaa", "uno");
    P.es.emit("agent", STATE({ stopped: STOP() }));
    check("viewer: the banner, its words, by watch", !$("halt").hidden
      && $("halttext").textContent === "Sessione fermata con Esc · 4 messaggi in attesa (3 voce, 1 tg)", $("halttext").textContent);
    check("viewer: no «Ripristina»", $("unstop").hidden);
    check("viewer: the message held says «in attesa»", small(P, "0000aaaa") === " · in attesa", small(P, "0000aaaa"));
    P.es.emit("dialogs", { dialogs: [D("d1")] });  // never sent to them; were it, nothing shows
    check("viewer: no dialog card", $("dlgs").hidden && !d.querySelector(".dlg"));
  }

  const P = open("admin");
  await sleep(60);
  const w = P.w, d = w.document, $ = (id) => d.getElementById(id);
  P.es.emit("agent", STATE());
  check("not stopped: no banner", $("halt").hidden);

  // ---- stopped: the banner, «Ripristina», the messages held
  msg(P, "0000aaaa", "uno");
  msg(P, "0000bbbb", "due");
  P.es.emit("agent", STATE({ stopped: STOP() }));
  await sleep(5);  // the traces go out through the page's fetch
  check("the banner over the buttons, in the bar", !$("halt").hidden && $("halt").parentElement.tagName === "FOOTER"
    && $("halt").nextElementSibling.id === "asks");
  check("«Ripristina» for an admin", !$("unstop").hidden && !$("unstop").disabled && $("unstop").textContent === "Ripristina");
  check("since when, in its title", /^dalle \d\d:\d\d$/.test($("halttext").title), $("halttext").title);
  check("the message held: «in attesa»; the other one «ricevuto»", small(P, "0000aaaa") === " · in attesa"
    && small(P, "0000bbbb") === " · ricevuto", `${small(P, "0000aaaa")} / ${small(P, "0000bbbb")}`);
  check("the bar stays while it shows", P.traces.some((t) => /^bar pin why=halt/.test(t)), P.traces.filter((t) => t.startsWith("bar")).join(" / "));
  P.es.emit("agent", STATE({ stopped: STOP({ held: { voce: 1 }, ids: ["0000aaaa", "0000bbbb"] }) }));
  check("one held, one watch: «1 messaggio», both messages held", $("halttext").textContent === "Sessione fermata con Esc · 1 messaggio in attesa (1 voce)"
    && small(P, "0000bbbb") === " · in attesa", $("halttext").textContent);

  P.es.emit("agent", STATE({ stopped: STOP({ held: {}, ids: ["0000aaaa", "0000bbbb"] }) }));
  check("how many not told (a viewer's page): only that it was stopped", $("halttext").textContent === "Sessione fermata con Esc", $("halttext").textContent);

  // «Ripristina»: asked, refused (busy), asked again, done
  $("unstop").click();
  await sleep(10);
  check("tap: api/unstop, «ripristino…», the button off", JSON.stringify(P.S.posts[0]) === JSON.stringify(["unstop", {}])
    && $("haltnote").textContent === "ripristino…" && $("unstop").disabled);
  P.es.emit("request-done", { req: "99999999", ok: true, kind: "unstop" });
  check("another page's outcome: nothing changes", $("haltnote").textContent === "ripristino…" && $("unstop").disabled);
  P.es.emit("request-done", { req: "00000001", ok: false, why: "a draft in the input box", kind: "unstop" });
  check("busy: why, the button back", $("haltnote").textContent === "non ripristinata: a draft in the input box"
    && $("haltnote").className === "err" && !$("unstop").disabled);
  $("unstop").click();
  await sleep(10);
  P.es.emit("request-done", { req: "00000002", ok: true, kind: "unstop" });
  check("done: said; the banner stays until the state drops it", $("haltnote").textContent === "ripristinata: i messaggi entrano a fine turno"
    && !$("halt").hidden);
  P.es.emit("agent", STATE());
  check("the stop cleared: no banner, the messages «ricevuto» again", $("halt").hidden && small(P, "0000aaaa") === " · ricevuto"
    && small(P, "0000bbbb") === " · ricevuto");
  P.es.emit("agent", STATE({ stopped: STOP() }));
  check("stopped again: no note left from before", !$("halt").hidden && $("haltnote").textContent === "");
  P.S.reply = () => json({ error: "not stopped" }, 409);
  $("unstop").click();
  await sleep(10);
  check("409: «non è più fermata»", $("haltnote").textContent === "non è più fermata" && !$("unstop").disabled);
  P.S.reply = null;

  // ---- a dialog: its card, a button per option
  P.es.emit("dialogs", { dialogs: [D("d1")] });
  const card = (id) => d.querySelector(`.dlg[data-id="${id}"]`), btns = (c) => [...c.querySelectorAll(".ab button")];
  let c = card("d1");
  check("its card over the buttons, after the permission requests", c && !$("dlgs").hidden && $("dlgs").parentElement.tagName === "FOOTER"
    && $("dlgs").previousElementSibling.id === "asks");
  check("its title, its lines as on screen", c.querySelector(".ah b").textContent === "❓ Do you trust the files in this folder?"
    && c.querySelector("pre").textContent === "Do you trust the files in this folder?\n/srv/x\n❯ 1. Yes, proceed\n  2. No, exit");
  check("a button per option, its key and label", btns(c).map((b) => b.textContent).join("|") === "1. Yes, proceed|2. No, exit");
  P.es.emit("perms", { pending: [PERM] });
  check("a permission request waits: the dialog's card hidden, the request's shown", $("dlgs").hidden && !$("asks").hidden);
  P.es.emit("perms", { pending: [] });
  check("no request waits: the card back", !$("dlgs").hidden && card("d1") === c);
  btns(c)[1].click();
  await sleep(10);
  check("tap: api/dialog-answer {id, choice}, «inviato», the buttons off", JSON.stringify(P.S.posts.at(-1)) === JSON.stringify(["dialog-answer", { id: "d1", choice: 2 }])
    && /^inviato: 2/.test(c.querySelector(".as").textContent) && btns(c).every((b) => b.disabled), c.querySelector(".as").textContent);
  let rq = `0000000${P.S.posts.length}`;
  P.es.emit("request-done", { req: rq, ok: false, why: "a turn is running", kind: "dialog", id: "d1" });
  check("refused: why, the buttons back", c.querySelector(".as").textContent === "non risposto: a turn is running" && !btns(c)[0].disabled);
  btns(c)[0].click();
  await sleep(10);
  rq = `0000000${P.S.posts.length}`;
  P.es.emit("request-done", { req: rq, ok: true, kind: "dialog", id: "d1" });
  P.es.emit("dialogs", { dialogs: [] });
  check("answered: «risposto», kept over the list's «chiusa»", c.querySelector(".as").textContent === "risposto" && btns(c).every((b) => b.disabled));
  await sleep(4200);
  check("then it goes, and the box with it", !card("d1") && $("dlgs").hidden);

  // stale, gone elsewhere, a 409
  P.es.emit("dialogs", { dialogs: [D("d2"), D("d3", { title: "", lines: ["Continue?"], options: [{ n: 1, label: "Yes" }] })] });
  check("no title: a name for it", card("d3").querySelector(".ah b").textContent === "❓ finestra di dialogo");
  btns(card("d2"))[0].click();
  await sleep(10);
  P.es.emit("request-done", { req: `0000000${P.S.posts.length}`, ok: false, why: "stale", kind: "dialog", id: "d2" });
  check("stale: «non più a schermo»", card("d2").querySelector(".as").textContent === "non più a schermo");
  P.es.emit("dialogs", { dialogs: [] });
  check("gone, answered in the pane: «chiusa»", card("d3").querySelector(".as").textContent === "chiusa");
  P.es.emit("dialogs", { dialogs: [D("d4")] });
  P.S.reply = () => json({ error: "not on screen" }, 409);
  btns(card("d4"))[0].click();
  await sleep(10);
  check("409: «non più a schermo»", card("d4").querySelector(".as").textContent === "non più a schermo");
  P.S.reply = null;

  // ---- the agents' list: ⏸ on a stopped agent, the lock counts dialogs too
  P.es.emit("peer", { id: "notes", busy: false, stopped: true, perms: 1, dialogs: 2 });
  $("title").click();
  const rows = [...$("pop").querySelectorAll(".agent")];
  check("⏸ on the agent in front (stopped) and on the other", rows.every((r) => r.querySelector(".halted")), rows.map((r) => r.textContent).join(" / "));
  check("🔐3: a permission request and two dialogs", rows[1].querySelector(".lock").textContent === "🔐3" && !$("plock").hidden);

  // ---- another agent in front: none of this one's
  P.es.emit("dialogs", { dialogs: [D("d5")] });
  w.eval("switchTo('notes')");
  await sleep(10);
  check("switching agent: no banner, no dialog", $("halt").hidden && $("dlgs").hidden && !d.querySelector(".dlg"));
  check("trace: names and numbers only", P.traces.some((t) => /^dialog answer 2 202$/.test(t)) && P.traces.some((t) => /^stop held=4 mine=1$/.test(t))
    && !P.traces.some((t) => /trust|srv|draft|turn is/.test(t)), P.traces.filter((t) => /stop|dialog|unstop/.test(t)).join(" / "));

  console.log(`${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})();
