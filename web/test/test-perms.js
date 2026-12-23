// the session's permission requests on the page: cards for an admin only, the rule editable (grammar, broader than
// proposed), yes / always / no, an answer refused, a request decided elsewhere, the lock in the agents' list; and sw.js:
// a tagged push replaces quietly and leaves the badge. usage: bun test-perms.js <app.js> <index.html> [<sw.js>]
const { page, sleep, fakeRules } = require("./harness.js");
const fs = require("fs");
const [appPath, htmlPath, swPath] = process.argv.slice(2);
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : "  " + extra}`); };
const json = (o, status = 200) => ({ ok: status < 300, status, json: async () => o });
const until = Math.floor(Date.now() / 1000) + 300;
const REQ = (id, o = {}) => ({ id, tool: "Bash", agent: "proj", what: "git push origin main", desc: "push the branch",
  rules: ["Bash(git push *)"], kind: "dialog", at: until - 300, until, ...o });

function open(role, o = {}) {
  const S = { posts: [], gets: 0, reply: null, confirm: true };
  const route = async (url, opt) => {
    if (url === "/a/claude/api/history") return json({ agent: { id: "claude" }, me: { name: "x", role, speak: true }, entries: [],
      agents: [{ id: "claude", title: "Claude" }, { id: "notes", title: "Notes", ...(role === "admin" ? { perms: o.otherPerms || 0 } : {}) }] });
    if (url === "/a/claude/api/perms") { S.gets++; return role === "admin" ? json({ pending: o.pending || [], done: [] }) : json({ error: "admins only" }, 403); }
    if (url === "/a/claude/api/rules") return json(fakeRules(JSON.parse(opt.body)));
    if (url === "/a/claude/api/perm") { const b = JSON.parse(opt.body); S.posts.push(b); return S.reply ? S.reply(b) : json({ req: `0000000${S.posts.length}` }, 202); }
    return undefined;
  };
  const P = page(appPath, htmlPath, { route, title: "Claude", before: (P) => { P.w.confirm = (m) => { S.asked = m; return S.confirm; }; } });
  P.S = S;
  return P;
}

(async () => {
  // ---- not an admin
  for (const role of ["viewer", "publisher"]) {
    const P = open(role, { pending: [REQ("1".repeat(16))] });
    await sleep(40);
    P.es.emit("perms", { pending: [REQ("1".repeat(16))] });  // never sent to them; were it, nothing shows
    const d = P.w.document;
    check(`${role}: no card, no request for the list`, d.getElementById("asks").hidden && !d.querySelector(".ask") && P.S.gets === 0);
  }

  const P = open("admin", { pending: [REQ("1".repeat(16))], otherPerms: 2 });
  await sleep(60);
  const w = P.w, d = w.document, $ = (id) => d.getElementById(id);
  const card = (id) => d.querySelector(`.ask[data-id="${id}"]`);
  const btn = (c, k) => c.querySelector(`button.k${k}`);
  const lbl = (root, label) => [...root.querySelectorAll("button")].find((b) => b.textContent === label);
  // typed, and the verdicts it asks for (the server's, async) come
  const type = async (el, v) => { el.value = v; el.dispatchEvent(new w.Event("input", { bubbles: true })); await sleep(15); };
  const A = "1".repeat(16), B = "2".repeat(16), C = "3".repeat(16);

  let c = card(A);
  check("admin: the pending request as a card over the buttons", c && !$("asks").hidden && $("asks").parentElement.tagName === "FOOTER");
  check("its tool, what, description", c.querySelector(".ah b").textContent === "🔐 Bash" && c.querySelector("pre").textContent === "git push origin main"
    && c.querySelector(".ad").textContent === "push the branch");
  check("«sempre =» the proposed rule, whole, with «modifica»; no small field", c.querySelector(".arule > code").textContent === "Bash(git push *)"
    && lbl(c.querySelector(".arule"), "modifica") && !c.querySelector("input"));
  check("✅ sì, ✅ sempre, ❌ no", [...c.querySelectorAll(".ab button")].map((b) => b.textContent).join("|") === "✅ sì|✅ sempre|❌ no");
  check("the other agent's requests: 🔐 by the name", !$("plock").hidden);

  // edit the rule: «modifica» puts the sheet's own editor in the rule's block; narrower is fine, broader warns, invalid
  // cannot be saved; while it is open «sempre» waits
  const blk = c.querySelector(".arule");
  lbl(blk, "modifica").click();
  const ed = () => blk.querySelector(".rte"), area = () => ed().querySelector("textarea"), note = () => ed().querySelector(".rten");
  check("modifica: the editor in the block, the rule in its textarea, focused; «sempre» off meanwhile", ed() && area().value === "Bash(git push *)"
    && d.activeElement === area() && btn(c, "a").disabled && !blk.querySelector(":scope > code"));
  check("the same editor as the sheet's (ruleEditor)", ed().className === "rte" && lbl(ed(), "salva") && lbl(ed(), "annulla"));
  await type(area(), "Bash(git push origin *)");
  check("narrower: nothing to say, «salva» on", !note().textContent && !lbl(ed(), "salva").disabled);
  await type(area(), "Bash(git *)");
  check("broader: said, «salva» still on", /più larga/.test(note().textContent) && note().classList.contains("wrn") && !lbl(ed(), "salva").disabled);
  await type(area(), "bash(git push)");
  check("invalid: why, no «salva»", /maiuscola/.test(note().textContent) && lbl(ed(), "salva").disabled);
  await type(area(), "Read(//srv/**)");
  check("another tool: broader", /più larga/.test(note().textContent));
  lbl(ed(), "annulla").click();
  check("annulla: the rule as it was, «sempre» back", blk.querySelector(":scope > code").textContent === "Bash(git push *)" && !btn(c, "a").disabled);
  lbl(blk, "modifica").click();
  await type(area(), "Bash(git *)");
  lbl(ed(), "salva").click();
  check("salva: the block shows the edited rule; the card says it is broader; «sempre» on", blk.querySelector(":scope > code").textContent === "Bash(git *)"
    && /più larga/.test(c.querySelector(".an").textContent) && c.querySelector(".an").classList.contains("wrn") && !btn(c, "a").disabled);
  // «sempre» broader: asks first; no → nothing sent
  P.S.confirm = false;
  btn(c, "a").click();
  await sleep(10);
  check("broader «sempre», not confirmed: nothing sent", P.S.asked && /più larga/.test(P.S.asked) && !P.S.posts.length);
  P.S.confirm = true;
  btn(c, "a").click();
  await sleep(10);
  check("confirmed: id, a, the edited rule", JSON.stringify(P.S.posts[0]) === JSON.stringify({ id: A, choice: "a", rules: ["Bash(git *)"] }));
  check("then: «inviato», the buttons off", /inviato/.test(c.querySelector(".as").textContent) && [...c.querySelectorAll(".ab button")].every((b) => b.disabled));

  // a new list keeps the card as it is (its edit, its state); a second request gets its own
  P.es.emit("perms", { pending: [REQ(A), REQ(B, { tool: "Write", what: "/scratch/x", desc: "", rules: ["Write(//scratch/x)"], kind: "gate" })] });
  check("a new list: the same card, untouched", card(A) === c && c.querySelector(".arule > code").textContent === "Bash(git *)" && card(B));
  check("the gate's: «fuori dalle regole», no description", /fuori dalle regole/.test(card(B).querySelector(".ah").textContent) && !card(B).querySelector(".ad"));
  // the hook took the answer: it leaves the list, then how
  P.es.emit("perms", { pending: [REQ(B, { tool: "Write", what: "/scratch/x", desc: "", rules: ["Write(//scratch/x)"], kind: "gate" })] });
  check("gone from the list: still shown, «non più in attesa»", card(A) && /non più in attesa/.test(c.querySelector(".as").textContent));
  P.es.emit("perm-done", { id: A, tool: "Bash", choice: "a", by: "x", where: "pavarotti", rules: ["Bash(git *)"] });
  check("how it ended", /deciso: sempre \(x, pavarotti\)/.test(c.querySelector(".as").textContent), c.querySelector(".as").textContent);
  await sleep(4200);
  check("then it goes", !card(A) && card(B));

  // yes and no; no rules sent with them
  btn(card(B), "y").click();
  await sleep(10);
  check("sì: id and y, no rules", JSON.stringify(P.S.posts[1]) === JSON.stringify({ id: B, choice: "y" }));
  P.es.emit("perm-answer", { req: "00000002", ok: false, error: "no longer pending: decided elsewhere, or expired" });
  check("the watcher refused it: why, the buttons back", /non scritto: no longer pending/.test(card(B).querySelector(".as").textContent) && !btn(card(B), "n").disabled);
  btn(card(B), "n").click();
  await sleep(10);
  check("no: id and n", JSON.stringify(P.S.posts[2]) === JSON.stringify({ id: B, choice: "n" }));

  // decided on Telegram while shown here
  P.es.emit("perms", { pending: [REQ(C)] });
  P.es.emit("perm-done", { id: B, tool: "Write", choice: "y", by: "x", where: "telegram", rules: null });
  check("decided on Telegram: says so", /deciso: sì \(x, Telegram\)/.test(card(B).querySelector(".as").textContent), card(B).querySelector(".as").textContent);
  P.es.emit("perms", { pending: [] });
  P.es.emit("perm-done", { id: C, tool: "Bash", choice: null, by: null, where: "pane", rules: null });
  check("decided in the pane", /deciso nel pane/.test(card(C).querySelector(".as").textContent));

  // a 409 from the server
  P.es.emit("perms", { pending: [REQ("4".repeat(16))] });
  P.S.reply = () => json({ error: "not pending: decided elsewhere, or expired" }, 409);
  btn(card("4".repeat(16)), "y").click();
  await sleep(10);
  check("409: «non più in attesa: deciso altrove, o scaduto»", /deciso altrove, o scaduto/.test(card("4".repeat(16)).querySelector(".as").textContent));
  // no rules proposed (an MCP tool): no «sempre»
  P.es.emit("perms", { pending: [REQ("5".repeat(16), { tool: "mcp__x__y", what: "{}", rules: [] })] });
  check("no rule proposed: no «sempre», no field", ![...card("5".repeat(16)).querySelectorAll(".ab button")].some((b) => b.textContent === "✅ sempre")
    && !card("5".repeat(16)).querySelector(".arule"));

  // long: the box scrolls (said when it does); more than the page gets: said, and only «no»
  P.es.emit("perms", { pending: [REQ("6".repeat(16)), REQ("7".repeat(16), { what: "x".repeat(20000), more: 12345 })] });
  const whole = card("6".repeat(16)), cutc = card("7".repeat(16)), pre = whole.querySelector("pre");
  check("it fits: nothing said", whole.querySelector(".al").hidden && whole.querySelectorAll(".ab button").length === 3);
  Object.defineProperty(pre, "scrollHeight", { value: 900 }); Object.defineProperty(pre, "clientHeight", { value: 120 });
  P.es.emit("perms", { pending: [REQ("6".repeat(16)), REQ("7".repeat(16), { what: "x".repeat(20000), more: 12345 })] });
  check("longer than its box: how long, and to scroll", !whole.querySelector(".al").hidden && /^20 caratteri: scorri/.test(whole.querySelector(".al").textContent), whole.querySelector(".al").textContent);
  check("longer than the page gets: how much is missing, only «no»", !cutc.querySelector(".al").hidden && /mancano 12345 caratteri/.test(cutc.querySelector(".al").textContent)
    && [...cutc.querySelectorAll(".ab button")].map((b) => b.textContent).join() === "❌ no");

  // the agents' list: the lock and its count
  $("title").click();
  check("the agents' list: 🔐2 on the other agent", [...$("pop").querySelectorAll(".agent .lock")].map((i) => i.textContent).join() === "🔐2");
  // another agent in front: the cards go
  w.eval("switchTo('notes')");
  await sleep(10);
  check("switching agent: no card", !d.querySelector(".ask") && $("asks").hidden);
  check("trace: names and numbers only", P.traces.some((t) => /^perm answer a edited 202$/.test(t)) && !P.traces.some((t) => /git|scratch/.test(t)),
    P.traces.filter((t) => t.startsWith("perm")).join(" / "));

  // ---- sw.js: a tagged push replaces quietly and is no reply (the badge stays); an untagged one counts
  if (swPath) {
    const shown = [], badges = [], handlers = {}, store = {};
    const self = { addEventListener: (n, f) => { handlers[n] = f; }, registration: { showNotification: async (t, o) => { shown.push([t, o]); } },
      navigator: { setAppBadge: async (n) => { badges.push(n); } }, skipWaiting() {}, clients: { claim() {} } };
    const caches = { open: async () => ({ match: async (k) => (store[k] ? { json: async () => JSON.parse(store[k]) } : undefined),
      put: async (k, r) => { store[k] = await r.text(); } }) };
    new Function("self", "caches", "Response", fs.readFileSync(swPath, "utf8"))(self, caches, Response);
    const push = async (m) => { let p; handlers.push({ data: { json: () => m }, waitUntil: (x) => { p = x; } }); await p; };
    await push({ title: "Claude", body: "🔐 Bash: git push", agent: "claude", tag: "perm-1111111111111111" });
    check("sw: a tagged push shows with its tag, renotify off", shown[0][1].tag === "perm-1111111111111111" && shown[0][1].renotify === false
      && shown[0][1].data.agent === "claude");
    check("sw: and leaves the badge", !badges.length);
    await push({ title: "Claude", body: "una risposta", agent: "claude" });
    check("sw: an untagged reply counts in the badge, no tag", badges.length === 1 && shown[1][1].tag === undefined);
  }

  console.log(`${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})();
