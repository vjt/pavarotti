// The agent at work on its answer, and the page's own person speaking. «letto» (the session read the message: the watch's
// `seen` command) and the «…» bubble of the agent: there with the reading, gone with the reply, an idle state, a stop;
// never without a reading, never for another person's message. api/speaking: on while a sentence is open and until its
// upload is there, off after; one cut at its cap goes with more=1 and its person speaks on, until the quiet says not;
// a noise tells nothing; every stream that opens is told again. What a person says: one bubble, «sto inviando» while that
// person speaks (the server's names), «inviato per trascrizione» once not, 👀 when the session knows, «ricevuto» handed on.
// usage: bun test-typing.js <app.js> <index.html>
const { page, sleep } = require("./harness.js");
const [appPath, htmlPath] = process.argv.slice(2);
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : "  " + extra}`); };
const json = (o, status = 200) => ({ ok: status < 300, status, json: async () => o });
const STATE = (o = {}) => ({ used: 120000, window: 1000000, model: "claude-opus-5-5", busy: false, ...o });
const T = (s) => `2026-12-16T10:00:${String(s).padStart(2, "0")}Z`;

function open(entries = [], state = null) {
  const route = async (url) => (url === "/a/claude/api/history"
    ? json({ agent: { id: "claude" }, me: { name: "x", role: "admin", speak: true }, entries, state, agents: [] }) : undefined);
  return page(appPath, htmlPath, { route, title: "Claude" });
}
const mine = (P, id, t, from = "x") => {
  P.es.emit("msg", { id, time: T(t), who: "user", text: "ciao", from, role: "admin", answered: false });
  P.es.emit("status", { id, state: "ricevuto" });
};
const read = (P, id, t) => P.es.emit("status", { id, state: "letto", seen: T(t) });
const reply = (P, id, t, re) => {
  P.es.emit("msg", { id, time: T(t), who: "claude", text: "ecco" });
  for (const r of re) P.es.emit("status", { id: r, state: "risposta" });
};
const dots = (P) => P.w.document.querySelector("#log .typing");
const small = (P, id) => P.w.document.querySelector(`.msg[data-id="${id}"] small`).textContent.replace(/^\S+/, "");
const talks = (P) => P.urls.filter((u) => u.url === "/a/claude/api/speaking").map((u) => JSON.parse(u.body));

(async () => {
  // ---- the agent's «…»
  {
    const P = open();
    await sleep(40);
    const d = P.w.document;
    P.es.emit("agent", STATE());
    mine(P, "0000aaaa", 1);
    check("received, not read: no bubble", !dots(P) && small(P, "0000aaaa") === " · ricevuto", small(P, "0000aaaa"));
    P.es.emit("agent", STATE({ busy: true }));
    check("the session at work, the message not read: no bubble", !dots(P));
    P.es.emit("agent", STATE());
    await sleep(2);
    read(P, "0000aaaa", 2);
    check("read: «letto», and the bubble at once, the idle state being older", dots(P) && small(P, "0000aaaa") === " · letto"
      && dots(P).textContent === "…", small(P, "0000aaaa"));
    check("the bubble is the log's last, before the bar, and no message", dots(P).nextElementSibling === d.querySelector("footer")
      && !dots(P).classList.contains("msg"));
    P.es.emit("agent", STATE({ busy: true }));
    check("at work: still there", Boolean(dots(P)));
    mine(P, "0000bbbb", 3);
    check("a message of mine meanwhile goes over it", dots(P) && dots(P).previousElementSibling.dataset.id === "0000bbbb");
    reply(P, "0000cccc", 4, ["0000aaaa"]);
    check("the reply: gone, though the session still works", !dots(P) && small(P, "0000aaaa") === " · risposto");
    check("the reply's bubble carries the agent's name (the «…» was no bubble before it)",
      d.querySelector('.msg[data-id="0000cccc"] b.from') !== null);
    read(P, "0000bbbb", 5);
    check("the next one read: there again", Boolean(dots(P)));
    await sleep(2);
    P.es.emit("agent", STATE());
    check("the turn ended without a reply (an idle state after the reading): gone", !dots(P));
    P.es.emit("agent", STATE({ busy: true }));
    check("at work again, that message read and not answered since the last reply: there", Boolean(dots(P)));
    P.es.emit("agent", STATE({ busy: true, stopped: { held: { voce: 1 }, since: 1, ids: [] } }));
    check("stopped with Esc: gone", !dots(P));
    P.es.emit("agent", STATE({ busy: true }));
    mine(P, "0000dddd", 6, "bob");
    reply(P, "0000eeee", 7, ["0000bbbb"]);
    read(P, "0000dddd", 8);
    check("another person's message read: no bubble here", !dots(P) && small(P, "0000dddd") === " · letto");
    P.w.eval("switchTo('nowhere')");  // not one of its agents: nothing moves
    check("status line: the reading said", /letto/.test(d.getElementById("status").title), d.getElementById("status").title);
  }
  // ---- a history that comes with it (a page back in front)
  {
    const P = open([{ id: "0000aaaa", time: T(1), who: "user", text: "uno", from: "x", answered: true, seen: T(2) },
      { id: "0000bbbb", time: T(3), who: "claude", text: "ecco" },
      { id: "0000cccc", time: T(4), who: "user", text: "due", from: "x", answered: false, seen: T(5) },
      { id: "0000dddd", time: T(6), who: "user", text: "tre", from: "x", answered: false }], STATE({ busy: true }));
    await sleep(60);
    check("history: read after the newest reply, the session at work: the bubble", Boolean(dots(P)));
    check("history: answered, read, sent", small(P, "0000aaaa") === " · risposto" && small(P, "0000cccc") === " · letto"
      && small(P, "0000dddd") === " · inviato", [small(P, "0000aaaa"), small(P, "0000cccc"), small(P, "0000dddd")].join("|"));
    P.es.emit("agent", STATE());
    check("history: idle, gone", !dots(P));
  }
  {
    const P = open([{ id: "0000aaaa", time: T(1), who: "user", text: "uno", from: "x", answered: false, seen: T(2) },
      { id: "0000bbbb", time: T(3), who: "claude", text: "ecco" }], STATE({ busy: true }));
    await sleep(60);
    check("history: read before the newest reply (answered without its id): no bubble", !dots(P));
  }

  // ---- speaking
  {
    const P = open();
    await sleep(40);
    const page_ = /^\/a\/claude\/api\/events\?p=([0-9a-f]{8})$/.exec(P.es.url);
    check("the stream carries the page's id", Boolean(page_), P.es.url);
    const pid = page_ && page_[1];
    P.tap(); await sleep(40);
    P.feed(-60, 30);
    check("quiet: nothing told", talks(P).length === 0);
    P.feed(-15, 3); P.feed(-60, 30); await sleep(10);
    check("a noise too short to open a sentence: nothing told", talks(P).length === 0, JSON.stringify(talks(P)));
    P.feed(-15, 8); await sleep(10);
    check("a sentence opens: on, with the page's id", JSON.stringify(talks(P)) === JSON.stringify([{ on: true, p: pid }]), JSON.stringify(talks(P)));
    P.fetchDelay = 0;
    P.feed(-60, 30); await sleep(30);
    check("it ends and goes: off, after the upload", JSON.stringify(talks(P).map((t) => t.on)) === "[true,false]"
      && P.urls.findIndex((u) => u.url.startsWith("/a/claude/api/audio")) < P.urls.findLastIndex((u) => u.url === "/a/claude/api/speaking"),
      JSON.stringify(talks(P)));
    check("an ordinary end: no more=1", P.posts.length === 1 && !/more=/.test(P.posts[0]), P.posts.join(" "));
    // a sentence dropped (too little speech): on, then off, nothing sent
    P.feed(-15, 4); P.feed(-60, 30); await sleep(20);
    check("too little speech: told on and off, nothing sent", JSON.stringify(talks(P).map((t) => t.on)) === "[true,false,true,false]"
      && P.posts.length === 1 && P.has(/^utt drop/), JSON.stringify(talks(P)));
    // the cap: 30 s of speech, cut while it goes on
    P.feed(-15, 720); await sleep(30);
    check("cut at the cap while it went on: sent with more=1 and the page's id", P.posts.length === 2
      && new RegExp(`&more=1&p=${pid}$`).test(P.posts[1]) && P.has(/^utt cap/), P.posts.join(" "));
    check("its person speaks on: on, never off", JSON.stringify(talks(P).map((t) => t.on)) === "[true,false,true,false,true]",
      JSON.stringify(talks(P).map((t) => t.on)));
    P.feed(-60, 30); await sleep(30);
    check("the sentence that went on ends: off, once", JSON.stringify(talks(P).map((t) => t.on)) === "[true,false,true,false,true,false]"
      && P.posts.length === 3 && !/more=/.test(P.posts[2]), JSON.stringify(talks(P).map((t) => t.on)));
    // the cap, then nothing: the quiet ends it
    for (let i = 0; i < 1000 && P.st().more === null; i++) P.feed(-15, 1);  // up to the frame that cuts it
    await sleep(30);
    const n = P.posts.length;
    P.feed(-60, 10); await sleep(20);
    check("cut at the cap, then quiet: still on before END_MS of it", n === 4 && /more=1/.test(P.posts[3]) && talks(P).at(-1).on === true
      && P.st().more !== null, `${n} ${JSON.stringify(talks(P).at(-1))}`);
    P.feed(-60, 15); await sleep(20);
    check("END_MS of quiet: off, nothing more sent", talks(P).at(-1).on === false && P.st().more === null && P.posts.length === 4);
    // a stream that opens anew is told again
    P.feed(-15, 8); await sleep(10);
    const k = talks(P).length;
    P.es.onopen(); await sleep(20);
    check("a stream that opens while a sentence is open: told on again", talks(P).length === k + 1 && talks(P).at(-1).on === true,
      JSON.stringify(talks(P).slice(k)));
    // «pausa» sends the sentence: off after its upload
    P.tap(); await sleep(40);
    check("«pausa»: the sentence sent, then off", P.posts.length === 5 && talks(P).at(-1).on === false);
    const k2 = talks(P).length;
    P.es.onopen(); await sleep(20);
    check("a stream that opens with nobody speaking: told off (an older one of this page may still say on)",
      talks(P).length === k2 + 1 && talks(P).at(-1).on === false);
    check("trace: names and numbers only", !P.traces.some((t) => /ciao|ecco/.test(t)));
  }
  // ---- a POST that does not get there is sent again
  {
    let down = true;
    const route = async (url) => {
      if (url === "/a/claude/api/history") return json({ agent: { id: "claude" }, entries: [], agents: [] });
      if (url === "/a/claude/api/speaking" && down) throw new Error("network");
      return undefined;
    };
    const P = page(appPath, htmlPath, { route, title: "Claude" });
    await sleep(40);
    P.tap(); await sleep(40);
    P.feed(-60, 30); P.feed(-15, 8); await sleep(20);
    check("the network down: one try, on", talks(P).length === 1 && talks(P)[0].on === true);
    down = false;
    await sleep(1100);
    check("sent again once it is back", talks(P).length === 2 && talks(P)[1].on === true, JSON.stringify(talks(P)));
    P.feed(-60, 30); await sleep(30);
    check("and off at its end", talks(P).at(-1).on === false);
  }
  // ---- a server from before api/speaking: asked once a change, never in a loop
  {
    const route = async (url) => {
      if (url === "/a/claude/api/history") return json({ agent: { id: "claude" }, entries: [], agents: [] });
      if (url === "/a/claude/api/speaking") return json({ error: "not found" }, 404);
      return undefined;
    };
    const P = page(appPath, htmlPath, { route, title: "Claude" });
    await sleep(40);
    P.tap(); await sleep(40);
    P.feed(-60, 30); P.feed(-15, 20); P.feed(-60, 30); await sleep(1200);
    check("an older server (404): the sentence goes, a few tries and no loop", P.posts.length === 1 && talks(P).length <= 4,
      String(talks(P).length));
  }
  // ---- what a person says: one bubble, and its state
  {
    const P = open();
    await sleep(40);
    const said = (id) => P.w.document.querySelector(`.msg[data-id="${id}"] > span`).textContent;
    const status = () => P.w.document.getElementById("status").title;
    const spoken = (o = {}) => ({ id: "0000aaaa", time: T(1), who: "user", text: "", audio: true, heard: false, open: true,
                                  from: "x", role: "admin", answered: false, ...o });
    P.es.emit("speaking", ["x"]);
    P.es.emit("msg", spoken());
    P.es.emit("status", { id: "0000aaaa", state: "inviato" });
    check("its first piece, its person speaking: «sto inviando», no words yet", small(P, "0000aaaa") === " · sto inviando"
      && said("0000aaaa") === "…", small(P, "0000aaaa"));
    P.es.emit("heard", { id: "0000aaaa", text: "prima" });
    P.es.emit("heard", { id: "0000aaaa", text: "prima seconda" });
    check("each piece's words in the one bubble", said("0000aaaa") === "prima seconda"
      && P.w.document.querySelectorAll("#log .msg").length === 1 && /· capito$/.test(status()), `${said("0000aaaa")} ${status()}`);
    P.es.emit("heard", { id: "0000aaaa", text: "prima seconda" });
    check("a piece with no words: the bubble as it was, «non capito» on the status line", said("0000aaaa") === "prima seconda"
      && /· non capito$/.test(status()), status());
    P.es.emit("msg", spoken({ text: "prima", heard: true }));
    check("an older copy of it takes no words away", said("0000aaaa") === "prima seconda");
    P.es.emit("status", { id: "0000aaaa", noticed: T(2) });
    check("the session read its SPEAKING line: 👀", small(P, "0000aaaa") === " · sto inviando 👀", small(P, "0000aaaa"));
    P.es.emit("speaking", []);
    check("its person stopped: «inviato per trascrizione»", small(P, "0000aaaa") === " · inviato per trascrizione 👀", small(P, "0000aaaa"));
    P.es.emit("speaking", ["bob"]);
    check("somebody else speaks: not this one's", small(P, "0000aaaa") === " · inviato per trascrizione 👀");
    P.es.emit("status", { id: "0000aaaa", state: "ricevuto", open: false });
    check("handed to the session: «ricevuto»", small(P, "0000aaaa") === " · ricevuto", small(P, "0000aaaa"));
    read(P, "0000aaaa", 3);
    check("then as any message: «letto»", small(P, "0000aaaa") === " · letto");
  }
  {
    const P = open([{ id: "0000aaaa", time: T(1), who: "user", text: "detto", audio: true, heard: true, open: false, from: "x", answered: false },
      { id: "0000bbbb", time: T(2), who: "user", text: "sto", audio: true, heard: true, open: true, from: "x", answered: false }]);
    await sleep(60);
    check("history: a spoken one handed on, one still being said", small(P, "0000aaaa") === " · ricevuto"
      && small(P, "0000bbbb") === " · inviato per trascrizione", [small(P, "0000aaaa"), small(P, "0000bbbb")].join("|"));
  }
  console.log(`${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})();
