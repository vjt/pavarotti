// the unread dot follows what the server says its person has seen, on any of their pages (api/read: `read` in the
// history's agents, `read` events), and the server is told what this page shows; an agent met for the first time starts
// as seen; what the browser kept before the server did (localStorage's voce-seen) goes to the server, once; the app
// icon's badge keeps the counts of the agents with a dot, by the list of a history. usage: bun test-read.js <app.js> <index.html>
const { page, sleep } = require("./harness.js");
const [appPath, htmlPath] = process.argv.slice(2);
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : "  " + extra}`); };
const json = (o, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => o });
const T = (n) => `2026-12-17T10:00:0${n}Z`;
const reply = (n) => ({ id: `0000000${n}`, time: T(n), who: "claude", text: `risposta ${n}` });
const agent = (id, last, read) => ({ id, title: id[0].toUpperCase() + id.slice(1), busy: false, last, read });

// the page of /a/notes/ for alice, whose link opens S.agents; each agent's history has S.entries[<id>]; api/read answers
// as the server (401 for an agent she does not open, here `gone`), or not at all (opts.down); opts.slow: the history takes
// that many ms; S.badge: the counts sw.js keeps (Cache Storage), S.badges: what the icon's badge was set to (0: cleared)
function open(agents, opts = {}) {
  const S = { agents, entries: { notes: [reply(1)] }, badge: opts.badge, badges: [] };
  const route = async (url, opt, P) => {
    if (url.endsWith("/api/trace")) { P.traces.push(JSON.parse(opt.body).ev.replace(/^\S+ /, "")); return { ok: true }; }
    const m = /^\/a\/(\w+)\/api\/(history|read)$/.exec(url);
    if (m && m[2] === "history") {
      if (opts.slow) await sleep(opts.slow);
      return json({ agent: { id: m[1] }, me: { name: "alice", role: "publisher", speak: true }, entries: S.entries[m[1]] || [], agents: S.agents });
    }
    if (m && opts.down) throw new Error("unreachable");
    if (m) return m[1] === "gone" ? json({ error: "token" }, 401) : json({ read: JSON.parse(opt.body).time });
    return undefined;
  };
  const before = (P) => {
    const w = P.w;
    w.Response = class { constructor(body) { this.body = body; } };
    w.caches = { open: async () => ({ match: async () => (S.badge ? { json: async () => JSON.parse(S.badge) } : undefined),
                                      put: async (k, r) => { S.badge = r.body; } }) };
    Object.defineProperty(w.navigator, "setAppBadge", { value: async (n) => { S.badges.push(n); } });
    Object.defineProperty(w.navigator, "clearAppBadge", { value: async () => { S.badges.push(0); } });
  };
  const P = page(appPath, htmlPath, { route, before, title: "Notes", url: "https://x/a/notes/", local: opts.local });
  const d = P.w.document, $ = (id) => d.getElementById(id);
  Object.assign(P, { S, $ });
  // the agents with a dot in the list (opened once: it is drawn again with every change), and the dot by the name
  P.dots = () => {
    if ($("pop").hidden) { $("title").dispatchEvent(new P.w.Event("pointerdown", { bubbles: true })); $("title").click(); }
    return [...$("pop").querySelectorAll(".row")].filter((r) => r.querySelector(".dot")).map((r) => r.querySelector(".name").textContent).join()
      + ($("unread").hidden ? "" : " •");
  };
  P.reads = () => P.urls.filter((u) => /\/api\/read$/.test(u.url)).map((u) => `${u.method} ${u.url} ${u.body}`);
  P.kept = () => P.w.localStorage.getItem("voce-seen");
  return P;
}
const told = (id, t) => `POST /a/${id}/api/read ${JSON.stringify({ time: t })}`;

(async () => {
  // A: the dot is the server's word
  let P = open([agent("notes", T(1), T(1)), agent("claude", T(2), T(1)), agent("joker", T(2), T(2))],
               { badge: JSON.stringify({ notes: 2, claude: 1, joker: 3, gone: 1 }) });
  await sleep(40);
  let { S } = P;
  check("A a reply later than what the server says its person saw: a dot; seen up to its newest, or in front: none", P.dots() === "Claude •", P.dots());
  check("A nothing this page shows is news to the server: it is told nothing", P.reads().length === 0, P.reads().join("\n"));
  check("A nothing kept in the browser", P.kept() === null, P.kept());
  check("A the badge: the count of the agent with a dot; none for the one in front, one seen elsewhere, one no longer opened",
        S.badge === JSON.stringify({ claude: 1 }) && S.badges.join() === "1", `${S.badge} ${S.badges}`);
  P.es.emit("read", { agent: "claude", time: T(2) });
  await sleep(10);
  check("A seen on another page (`read`): the dot goes here too", P.dots() === "", P.dots());
  check("A … and its count from the badge", S.badge === "{}" && S.badges.join() === "1,0", `${S.badge} ${S.badges}`);
  check("A … and the server is not told back", P.reads().length === 0, P.reads().join("\n"));
  P.es.emit("peer", { id: "claude", busy: false, last: T(3) });
  check("A a newer reply of it (`peer`): the dot again", P.dots() === "Claude •", P.dots());
  P.es.emit("read", { agent: "claude", time: T(1) });
  await sleep(10);
  check("A an older `read`: a time only moves forward, the dot stays", P.dots() === "Claude •" && S.badges.join() === "1,0", `${P.dots()} ${S.badges}`);

  // B: what this page shows, the server is told
  P.es.emit("msg", reply(4));
  await sleep(10);
  check("B a reply shown in front: the server is told its time, under its agent's path", P.reads().join("\n") === told("notes", T(4)), P.reads().join("\n"));
  S.entries.notes = [1, 4, 5, 6, 7].map(reply);
  S.agents = [agent("notes", T(7), T(4)), agent("claude", T(3), T(3)), agent("joker", T(2), T(2))];
  P.es.onopen();
  await sleep(20);
  check("B a history with three more replies: told once, the newest", P.reads().join("\n") === [told("notes", T(4)), told("notes", T(7))].join("\n"),
        P.reads().join("\n"));
  check("B … and its list says the other agent seen meanwhile: no dot", P.dots() === "", P.dots());

  // C: a page back in front knows what came meanwhile only from its history: the badge waits for it
  P.setHidden(true);
  S.badge = JSON.stringify({ joker: 1 });  // pushed meanwhile, counted by sw.js
  S.agents = [agent("notes", T(7), T(7)), agent("claude", T(3), T(3)), agent("joker", T(8), T(2))];
  S.entries.joker = [reply(2), reply(8)];
  const n = S.badges.length;
  P.setHidden(false);
  await sleep(20);
  check("C back in front, before the history: the count of a reply pushed meanwhile is not taken for seen", S.badge === JSON.stringify({ joker: 1 })
        && S.badges.length === n, `${S.badge} ${S.badges}`);
  P.es.onopen();
  await sleep(20);
  check("C the history: that agent has a dot, its count stays", P.dots() === "Joker •" && S.badge === JSON.stringify({ joker: 1 })
        && S.badges.slice(n).join() === "1", `${P.dots()} ${S.badge} ${S.badges}`);
  P.w.switchTo("joker");
  await sleep(40);
  check("C that agent in front: its replies shown, the server told once, the newest", P.reads().slice(2).join("\n") === told("joker", T(8)),
        P.reads().join("\n"));
  check("C … no dot, no count", P.dots() === "" && S.badge === "{}" && S.badges.slice(n).join() === "1,0", `${P.dots()} ${S.badge} ${S.badges}`);

  // … and before the first one, with no list yet, it keeps what it has but the count of the agent in front
  P = open([agent("notes", T(1), T(1)), agent("claude", T(2), T(1)), agent("joker", T(2), T(2))],
           { badge: JSON.stringify({ notes: 2, claude: 1, joker: 3 }), slow: 80 });
  await sleep(20);
  P.es.emit("read", { agent: "joker", time: T(2) });
  await sleep(20);
  check("C a `read` before the first history: no list to tell the dots by, the other agents' counts stay",
        P.S.badge === JSON.stringify({ claude: 1, joker: 3 }) && P.S.badges.join() === "4", `${P.S.badge} ${P.S.badges}`);
  await sleep(100);
  check("C … the history: the count of the one with a dot", P.S.badge === JSON.stringify({ claude: 1 }) && P.S.badges.join() === "4,1"
        && P.dots() === "Claude •", `${P.S.badge} ${P.S.badges} ${P.dots()}`);

  // D: an agent met for the first time starts as seen, and the server learns it
  P = open([agent("notes", T(1), T(1)), agent("claude", T(2), null), agent("joker", null, null)]);
  await sleep(40);
  ({ S } = P);
  check("D never met (the server has nothing of it): no dot", P.dots() === "", P.dots());
  check("D the server is told: its newest reply seen; none yet, met",
        P.reads().join("\n") === [told("claude", T(2)), told("joker", "")].join("\n"), P.reads().join("\n"));
  P.es.emit("peer", { id: "joker", busy: false, last: T(3) });
  check("D the first reply of an agent met without one: a dot", P.dots() === "Joker •", P.dots());
  S.agents = [agent("notes", T(1), T(1)), agent("claude", T(2), T(2)), agent("joker", T(3), "")];
  P.es.onopen();
  await sleep(20);
  check("D … still there with the next history (met is the server's word too), nothing more told", P.dots() === "Joker •" && P.reads().length === 2,
        `${P.dots()} ${P.reads().join("\n")}`);

  // E: what the browser kept before the server did goes to the server, once
  const old = { notes: T(1), claude: T(1), joker: T(3), gone: T(1) };
  P = open([agent("notes", T(1), null), agent("claude", T(2), null), agent("joker", T(3), T(2))], { local: { "voce-seen": JSON.stringify(old) } });
  await sleep(40);
  check("E the server is told all the browser kept, each under its agent's path, and nothing else",
        P.reads().slice().sort().join("\n") === Object.entries(old).map(([id, t]) => told(id, t)).sort().join("\n"), P.reads().join("\n"));
  check("E the dots as the browser had them: not met for the first time; the later of its time and the server's", P.dots() === "Claude •", P.dots());
  check("E answered, also a no for an agent no longer opened: the key goes", P.kept() === null, P.kept());

  // F: … and stays in the browser while the server does not answer
  P = open([agent("notes", T(1), null), agent("claude", T(2), null)], { local: { "voce-seen": JSON.stringify({ claude: T(1) }) }, down: true });
  await sleep(40);
  check("F the server unreachable: tried, and the key stays for the next start", P.reads().includes(told("claude", T(1)))
        && P.kept() === JSON.stringify({ claude: T(1) }), `${P.reads().join("\n")} ${P.kept()}`);
  check("F … the dots by what it holds meanwhile", P.dots() === "Claude •", P.dots());

  console.log(`${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})();
