// the header's one row and what left it: the microphone's state as a glyph by the name (the words in its label and on the
// state panel's first line, ❗ on its corner while an error waits there), and the agents' list: the model of the agent in front under
// its name, ↺ on each row for whoever may act (that agent's own api/clear), the list opening on a link of one agent when
// there is something to do in it. usage: bun test-agents.js <app.js> <index.html>
const { page, sleep } = require("./harness.js");
const [appPath, htmlPath] = process.argv.slice(2);
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : "  " + extra}`); };
const json = (o, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => o });
const NOTES = { id: "notes", title: "Notes", busy: false, last: "" }, CLAUDE = { id: "claude", title: "Claude", busy: true, last: "" };
const STATE = { used: 120000, window: 1000000, model: "claude-opus-5-5", busy: false, models: ["opus", "sonnet"] };

// the page of /a/notes/ for a person of `role`, whose link opens `agents`; api/clear answers S.clear, confirm() S.confirm
function open(role, agents) {
  const S = { confirm: true, asked: null, clear: 202 };
  const route = async (url, opt, P) => {
    if (url.endsWith("/api/trace")) { P.traces.push(JSON.parse(opt.body).ev.replace(/^\S+ /, "")); return { ok: true }; }
    if (url === "/a/notes/api/history") {
      return json({ agent: { id: "notes", title: "Notes" }, me: { name: "alice", role, speak: true }, entries: [], agents });
    }
    if (/^\/a\/\w+\/api\/clear$/.test(url)) return json({}, S.clear);
    return undefined;
  };
  const P = page(appPath, htmlPath, { route, title: "Notes", url: "https://x/a/notes/",
                                      before: (P) => { P.w.confirm = (m) => { S.asked = m; return S.confirm; }; } });
  const d = P.w.document, $ = (id) => d.getElementById(id);
  Object.assign(P, { S, d, $, pop: $("pop") });
  P.down = (el) => el.dispatchEvent(new P.w.Event("pointerdown", { bubbles: true }));
  P.tap = (el) => { P.down(el); el.click(); };
  P.rows = () => [...P.pop.querySelectorAll(".row")];
  P.clears = () => P.urls.filter((u) => /\/api\/clear$/.test(u.url)).map((u) => `${u.method} ${u.url}`);
  return P;
}

(async () => {
  // A: one row, and what left it
  let P = open("admin", [NOTES]);
  await sleep(40);
  const { $ } = P;
  check("A gone: the filter, ↺ and the model from the header, its second line", ["nr", "clear", "model", "line2", "tools"].every((id) => !$(id)),
        ["nr", "clear", "model", "line2", "tools"].filter((id) => $(id)).join(" "));
  check("A one row: the name's block, «notifiche», the bars, the counter (then the panel)",
        [...P.d.querySelector("header").children].map((e) => e.id).join(" ") === "who notify session wd pop",
        [...P.d.querySelector("header").children].map((e) => e.id).join(" "));
  check("A by the name: the status's glyph, the sparkles, the dot, 🔐", [...$("who").children].map((e) => e.id).join(" ") === "title status busy unread plock",
        [...$("who").children].map((e) => e.id).join(" "));
  check("A no «voce-nr» kept: the filter is not this browser's choice any more", P.w.localStorage.getItem("voce-nr") === null);

  // B: the microphone's state, a glyph; its words in the label
  const st = P.st(), s = $("status");
  const as = (o) => { Object.assign(st, o); P.w.render(); return [s.textContent, s.title, s.getAttribute("aria-label"), s.className]; };
  // ⏸, 🎙 and 🗣 with VS16 (U+FE0F): the emoji, never the text glyph
  const MAP = [[{ on: false }, "⏸\uFE0F", "pausa"], [{ on: true, live: false }, "🎙\uFE0F", "…"], [{ live: true }, "👂", "ascolto"],
               [{ muted: true }, "🙉", "muto"], [{ muted: false, utt: { ms: 0 } }, "🗣\uFE0F", "sento…"],
               [{ utt: null, speaking: true }, "🔊", "risposta"]];
  for (const [o, glyph, word] of MAP) {
    const [t, title, label, cls] = as(o);
    check(`B ${word}: ${glyph}, «${word}» in its title and label`, t === glyph && title === word && label === word && cls === "",
          `${t} ${title} ${label} ${cls}`);
  }
  as({ on: false, live: false, speaking: false });
  P.w.conv("invio fallito: HTTP 502", true);
  const css = [...P.d.querySelectorAll("style")].map((x) => x.textContent).join("\n");
  check("B an error: the glyph, ❗ on its corner (taking no room), the words whole in the title and label", s.textContent === "⏸\uFE0F"
        && s.className === "bad" && s.title === "pausa · invio fallito: HTTP 502" && s.getAttribute("aria-label") === s.title
        && /#status\.bad::after \{ content: "❗"; position: absolute;/.test(css), `${s.textContent} ${s.className} ${s.title}`);
  P.tap(s);
  const first = P.pop.firstChild;
  check("B a tap on it, before any state of the session: the panel, the status whole and red on its first line, no session's lines",
        !P.pop.hidden && P.pop.className === "state" && first.textContent === "⏸\uFE0F pausa · invio fallito: HTTP 502"
        && first.className === "bad" && P.pop.querySelectorAll("p").length === 1, P.pop.innerHTML);
  P.tap(s);
  P.w.conv("inviato");
  check("B what follows, not an error: no ❗, the words in the title", s.className === "" && s.title === "pausa · inviato", `${s.className} ${s.title}`);

  // C: one agent, an admin: the list opens (↺ and the model are in it), the model under the name
  check("C one agent, who may act: the name dotted", $("title").classList.contains("pick"));
  P.es.emit("agent", STATE);
  P.tap($("title"));
  let rows = P.rows();
  check("C a tap on the name opens the list: one row, the agent in front", !P.pop.hidden && P.pop.className === "agents" && rows.length === 1
        && rows[0].querySelector(".agent.here"), P.pop.innerHTML);
  let model = rows[0].querySelector(".name .model");
  check("C its model under its name, dotted: it can be switched", model && model.tagName === "BUTTON" && model.textContent === "Opus 5.5"
        && model.classList.contains("pick") && model.previousElementSibling.textContent === "Notes", rows[0].innerHTML);
  const sp = (el) => [...el.querySelectorAll(".busy i")].map((i) => i.textContent).join("");
  check("C its glyphs the session's own (no `peer` comes for the agent in front)", sp(rows[0]) === "💤", sp(rows[0]));
  P.es.emit("agent", { ...STATE, busy: true });
  rows = P.rows();
  check("C … redrawn with each state, as the header's; the model still under the name", sp(rows[0]) === "✨"
        && sp(rows[0]) === sp($("busy")) && rows[0].querySelector(".name .model"), `${sp(rows[0])} ${sp($("busy"))}`);
  P.es.emit("agent", STATE);
  rows = P.rows();
  model = rows[0].querySelector(".name .model");
  check("C the row: the agent, ↺, the bell", [...rows[0].children].map((e) => e.className).join(" ") === "agent here clear bell",
        [...rows[0].children].map((e) => e.className).join(" "));
  const clear = rows[0].querySelector("button.clear");
  check("C ↺ labelled with the agent's name", clear.getAttribute("aria-label") === "azzera Notes" && clear.title === "azzera");
  P.tap(model);
  check("C a tap on the model lists the models", P.pop.className === "models"
        && [...P.pop.querySelectorAll("button")].map((b) => b.textContent).join() === "opus,sonnet", P.pop.innerHTML);
  P.tap($("title"));
  P.S.confirm = false;
  P.tap(P.rows()[0].querySelector("button.clear"));
  await sleep(10);
  check("C ↺ asks first; not confirmed, nothing asked of the server", P.S.asked === "Il contesto di Notes si azzera. Continuo?"
        && P.clears().length === 0, P.clears().join());
  P.S.confirm = true;
  P.tap(P.rows()[0].querySelector("button.clear"));
  await sleep(10);
  check("C confirmed: a POST to its own api/clear, traced, said; the list closed", P.clears().join() === "POST /a/notes/api/clear"
        && P.has(/^clear notes 202$/) && s.title === "pausa · clear di Notes chiesto" && s.className === "" && P.pop.hidden,
        `${P.clears().join()} ${s.title}`);

  // D: one agent, a viewer: nothing to do in the list, it does not open
  P = open("viewer", [NOTES]);
  await sleep(40);
  P.es.emit("agent", STATE);
  P.tap(P.$("title"));
  check("D one agent, a viewer: the name not dotted, a tap opens nothing", !P.$("title").classList.contains("pick") && P.pop.hidden);

  // E: two agents, a viewer: the list, no ↺, the model only words
  P = open("viewer", [NOTES, CLAUDE]);
  await sleep(40);
  P.es.emit("agent", STATE);
  P.tap(P.$("title"));
  rows = P.rows();
  check("E two agents, a viewer: the list opens, two rows, no ↺", !P.pop.hidden && rows.length === 2 && !P.pop.querySelector(".clear")
        && rows.every((r) => r.querySelector(".bell")), P.pop.innerHTML);
  const m = rows[0].querySelector(".model");
  check("E the model in front: words, not a button, not dotted", m && m.tagName === "SPAN" && !m.classList.contains("pick") && m.textContent === "Opus 5.5");
  check("E the other agent: no model (the server tells its state without it)", !rows[1].querySelector(".model")
        && rows[1].querySelector(".name").textContent === "Claude");

  // F: two agents, a publisher: ↺ on each row, each to its own agent
  P = open("publisher", [NOTES, CLAUDE]);
  await sleep(40);
  P.tap(P.$("title"));
  check("F who may act: ↺ on each row", P.rows().length === 2 && P.rows().every((r) => r.querySelector("button.clear")));
  check("F before the session's state: no model line yet", !P.pop.querySelector(".model"));
  P.tap(P.rows()[1].querySelector("button.clear"));
  await sleep(10);
  check("F ↺ of the other agent: asked by its name, a POST to its api/clear, not the one in front's",
        P.S.asked === "Il contesto di Claude si azzera. Continuo?" && P.clears().join() === "POST /a/claude/api/clear" && P.has(/^clear claude 202$/)
        && P.$("status").title === "pausa · clear di Claude chiesto", `${P.clears().join()} ${P.$("status").title}`);
  const again = async (code) => {
    P.S.clear = code;
    P.tap(P.$("title"));
    P.tap(P.rows()[1].querySelector("button.clear"));
    await sleep(10);
    return [P.$("status").className, P.$("status").title];
  };
  let [g, t] = await again(429);
  check("F 429: ❗, «già chiesto»", g === "bad" && t === "pausa · clear di Claude già chiesto da meno di un minuto" && P.has(/^clear claude 429$/), `${g} ${t}`);
  [g, t] = await again(401);
  check("F 401: ❗, the link with the key", g === "bad" && t === "pausa · serve il link con la chiave", `${g} ${t}`);
  [g, t] = await again(500);
  check("F anything else: ❗, not asked", g === "bad" && t === "pausa · clear di Claude non chiesto: errore", `${g} ${t}`);
  check("F every one to the other agent", P.clears().every((c) => c === "POST /a/claude/api/clear") && P.clears().length === 4, P.clears().join());

  console.log(`${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})();
