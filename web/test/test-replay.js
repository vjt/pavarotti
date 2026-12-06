// «ascolta»: a reply's voice again, from its menu. Only on replies with words; the context made and resumed inside the tap
// (iOS), the loudspeaker with the microphone closed; api/replay/<id> asked again while the server makes it (202); played
// through the queue and pump as any reply (play start, the music paused), at its head: what plays stops, the queue behind
// stays. The speaker's choice, the other replies and their «played» stay as they were. Failures said, older taps dropped.
// usage: bun test-replay.js <app.js> <index.html>
const { page, sleep } = require("./harness.js");
const [appPath, htmlPath] = process.argv.slice(2);
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : "  " + extra}`); };
const T = "2026-12-06T20:00:00Z";
const ENTRIES = [
  { id: "r1", who: "claude", time: T, text: "una risposta arrivata col muto" },
  { id: "r2", who: "claude", time: T, text: "una risposta già detta", voice: "api/voice/r2" },
  { id: "u1", who: "user", time: T, text: "una mia", from: "alice" },
  { id: "f1", who: "claude", time: T, text: "", file: "20261206T200000000-aaaaaaaa.pdf", filename: "doc.pdf", size: 4000 },
  { id: "v1", who: "user", time: T, text: "", audio: true, heard: false, from: "alice" },
  { id: "r3", who: "claude", time: T, text: "un'altra risposta" },
];
const json = (o, status = 200) => ({ ok: status < 300, status, json: async () => o });

// a page; speak: the person's speaker. The server's answers to api/replay/<id>, in order, in P.answers[id]: {status, body,
// gate (a promise it waits on)}
function open(speak) {
  const answers = {}, asked = [];
  const route = async (url, opt, P) => {
    // traces at once (the tap's own, checked before anything is awaited), from either agent
    if (/^\/a\/\w+\/api\/trace$/.test(url)) { P.traces.push(JSON.parse(opt.body).ev.replace(/^\S+ /, "")); return { ok: true }; }
    if (url === "/a/claude/api/history") return json({ agent: { id: "claude" }, me: { name: "alice", role: "viewer", speak }, entries: ENTRIES,
      agents: [{ id: "claude", title: "Claude" }, { id: "ops", title: "Ops" }] });
    if (url === "/a/ops/api/history") return json({ agent: { id: "ops" }, me: { name: "alice", role: "viewer", speak }, entries: [] });
    const m = /^\/a\/claude\/api\/replay\/(\w+)$/.exec(url);
    if (m) {
      asked.push({ id: m[1], method: opt && opt.method });
      const a = (answers[m[1]] || []).shift() || { status: 404, body: { error: "no such reply" } };
      if (a.gate) await a.gate;
      return json(a.body, a.status);
    }
    if (/^\/a\/claude\/api\/voice\/\w+$/.test(url)) return { ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(8) };
    return undefined;
  };
  const P = page(appPath, htmlPath, { title: "Claude", route, before: (P) => {
    Object.defineProperty(P.w.navigator, "audioSession", { value: { type: "auto", state: "inactive" }, configurable: true });
  } });
  P.answers = answers;
  P.asked = asked;
  return P;
}
const made = (id, bytes = 4321) => ({ status: 200, body: { id, url: `api/voice/${id}`, cached: false, bytes, ms: 1500 } });
const kept = (id, bytes = 4321) => ({ status: 200, body: { id, url: `api/voice/${id}`, cached: true, bytes, ms: 0 } });
const wait = (id) => ({ status: 202, body: { id, taken: true } });

(async () => {
  // ---- the speaker off, never «parla»: the case it is for
  let P = open(false);
  await sleep(60);
  let w = P.w, d = w.document, $ = (id) => d.getElementById(id);
  const bub = (id) => d.querySelector(`#log .msg[data-id="${id}"]`);
  const tapOn = (id) => {
    const el = bub(id).querySelector(":scope > span") || bub(id).querySelector("small");
    el.dispatchEvent(new w.MouseEvent("pointerdown", { bubbles: true }));
    el.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
  };
  const labels = () => [...$("menu").querySelectorAll("button")].map((b) => b.textContent).join("|");
  const item = (label) => [...$("menu").querySelectorAll("button")].find((b) => b.textContent === label);
  const menuOf = (id) => { d.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape" })); tapOn(id); return labels(); };
  const urls = () => P.urls.map((u) => `${u.method} ${u.url}`);

  check("«ascolta» on a reply with words, first", menuOf("r1").startsWith("ascolta|"), labels());
  check("… on one spoken already too", menuOf("r2").startsWith("ascolta|"), labels());
  check("not on a message of one's own", !menuOf("u1").includes("ascolta"), labels());
  check("not on a reply's file without words", !menuOf("f1").includes("ascolta"), labels());
  check("not on a spoken message of one's own", !menuOf("v1").includes("ascolta"), labels());
  d.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape" }));

  check("(the speaker off, no context yet: replies only shown)", !P.st().ctx && $("speak").getAttribute("aria-pressed") === "true");
  const playedBefore = [...P.st().played].sort().join(",");
  // a track of the player bar playing: «ascolta» pauses it, as a live reply does
  const tr = $("paudio");
  let trackOn = true, trackPauses = 0;
  Object.defineProperty(tr, "paused", { get: () => !trackOn, configurable: true });
  tr.pause = () => { trackPauses++; trackOn = false; };
  // r1, never spoken: the server makes it (202 once), then gives it
  let release;
  P.answers.r1 = [wait("r1"), { ...made("r1"), gate: new Promise((r) => { release = r; }) }];
  menuOf("r1");
  let n = P.traces.length;
  item("ascolta").click();
  // all of this inside the tap, before anything is awaited
  check("inside the tap: the context made and resumed, the menu closed", P.st().ctx && P.ctx.resumes.length === 1 && $("menu").hidden
        && P.traces.slice(n).includes("pop ascolta") && P.traces.slice(n).includes("pop close done"), JSON.stringify(P.traces.slice(n)));
  check("… the microphone closed: the loudspeaker (playback), as in «pausa»", w.navigator.audioSession.type === "playback");
  check("… the microphone not opened, «parla» not pressed", P.gum === 0 && !P.st().on);
  await sleep(10);
  check("asked the server: POST api/replay/r1, then again after its 202", P.asked.length === 2 && P.asked.every((a) => a.id === "r1" && a.method === "POST"),
        JSON.stringify(P.asked));
  check("… «preparo la voce…» meanwhile", $("status").textContent.includes("preparo la voce"), $("status").textContent);
  release();
  await sleep(40);
  const t1 = P.traces.slice(n);
  check("then fetched and played through the queue: play start, a source started", urls().includes("GET /a/claude/api/voice/r1")
        && t1.some((t) => /^play start s=/.test(t)) && P.ctx.sources.length === 1 && P.ctx.sources[0].started, JSON.stringify(t1));
  check("traced: replay id= cached=0 ms= bytes=", t1.some((t) => /^replay id=r1 cached=0 ms=\d+ bytes=4321$/.test(t)), JSON.stringify(t1));
  check("the track of the bar paused", trackPauses === 1 && !trackOn);
  check("the speaker still off, nothing asked of it", $("speak").getAttribute("aria-pressed") === "true" && !urls().some((u) => u.includes("api/speak")));
  check("only r1 counts as played now, nothing else changed", [...P.st().played].sort().join(",") === [...new Set([...playedBefore.split(",").filter(Boolean), "r1"])].sort().join(","),
        [...P.st().played].join(","));
  P.ctx.sources[0].onended();
  await sleep(5);
  check("its end: play end, nothing else plays (no queue replayed)", P.has(/^play end/) && !P.st().speaking && P.ctx.sources.length === 1
        && P.st().queue.length === 0);
  // a live reply with the speaker off: still only written
  P.es.emit("msg", { id: "r4", who: "claude", time: T, text: "nuova" });
  P.voice("r4");
  await sleep(30);
  check("the next live reply, speaker off: not played («ascolta» was one-off)", P.ctx.sources.length === 1 && !urls().includes("GET /a/claude/voice/r4.wav"));
  // the second tap: kept, instant
  P.answers.r1 = [kept("r1")];
  menuOf("r1");
  n = P.traces.length;
  item("ascolta").click();
  await sleep(40);
  check("a second tap: cached=1, one ask, played again", P.traces.slice(n).some((t) => /^replay id=r1 cached=1 ms=\d+ bytes=4321$/.test(t))
        && P.asked.length === 3 && P.ctx.sources.length === 2 && P.ctx.sources[1].started, JSON.stringify(P.traces.slice(n)));
  P.ctx.sources[1].onended();
  await sleep(5);
  // the server could not make it
  P.answers.r3 = [{ status: 503, body: { error: "no watcher took it" } }];
  menuOf("r3");
  n = P.traces.length;
  item("ascolta").click();
  await sleep(20);
  check("not made: said, traced, nothing plays", $("status").textContent.includes("voce non pronta: no watcher took it")
        && P.traces.slice(n).some((t) => /^replay id=r3 fail status=503 ms=\d+$/.test(t)) && P.ctx.sources.length === 2, $("status").textContent);
  // two taps: the earlier one's voice, coming late, is dropped
  let late;
  P.answers.r1 = [{ ...kept("r1"), gate: new Promise((r) => { late = r; }) }];
  P.answers.r3 = [kept("r3")];
  menuOf("r1"); item("ascolta").click();
  await sleep(5);
  menuOf("r3"); item("ascolta").click();
  await sleep(40);
  late();
  await sleep(40);
  check("tapped again on another: that one plays, the earlier dropped (traced)", P.has(/^replay id=r1 drop$/) && P.ctx.sources.length === 3
        && !urls().slice(-6).includes("GET /a/claude/api/voice/r1"), JSON.stringify(P.traces.slice(-8)));
  P.ctx.sources[2].onended();
  await sleep(5);
  // another agent in front while it is made: dropped
  let slow;
  P.answers.r1 = [{ ...made("r1"), gate: new Promise((r) => { slow = r; }) }];
  menuOf("r1"); item("ascolta").click();
  await sleep(5);
  w.switchTo("ops");
  await sleep(20);
  slow();
  await sleep(40);
  check("another agent in front meanwhile: dropped, nothing plays", P.traces.filter((t) => t === "replay id=r1 drop").length === 2 && P.ctx.sources.length === 3);
  const bad = P.traces.filter((t) => t.startsWith("replay")).filter((t) => !/^replay id=\w+( cached=[01] ms=\d+ bytes=\d+| fail status=\d+ ms=\d+| drop)$/.test(t));
  check("the replay traces: numbers only", bad.length === 0, bad.join(" / "));

  // ---- on air, the speaker on: a live reply playing, another waiting
  P = open(true);
  await sleep(60);
  w = P.w; d = w.document;
  const $2 = (id) => d.getElementById(id);
  P.tap();
  await sleep(40);
  check("(on air, play-and-record)", P.st().on && w.navigator.audioSession.type === "play-and-record");
  P.es.emit("msg", { id: "a1", who: "claude", time: T, text: "prima" });
  P.es.emit("msg", { id: "a2", who: "claude", time: T, text: "seconda" });
  P.voice("a1");
  P.voice("a2");
  await sleep(40);
  check("(a1 playing, a2 waiting)", P.st().playId === "a1" && P.st().playing && P.st().queue.length === 1 && P.st().queue[0].id === "a2");
  P.answers.r1 = [kept("r1")];
  const sp = d.querySelector('#log .msg[data-id="r1"] > span');
  sp.dispatchEvent(new w.MouseEvent("pointerdown", { bubbles: true }));
  sp.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
  const n2 = P.traces.length, srcs = P.ctx.sources.length;
  [...$2("menu").querySelectorAll("button")].find((b) => b.textContent === "ascolta").click();
  check("on air: the session left as it is (play-and-record)", w.navigator.audioSession.type === "play-and-record");
  await sleep(60);
  const t2 = P.traces.slice(n2);
  check("what played stops for it (play stop=replay), marked interrotta; r1 plays", t2.some((t) => /^play stop=replay/.test(t)) && P.st().playId === "r1"
        && P.ctx.sources.length === srcs + 1 && d.querySelector('#log .msg[data-id="a1"] small').textContent.includes("interrotta"), JSON.stringify(t2));
  check("… the queue behind it kept: a2 still waits", P.st().queue.length === 1 && P.st().queue[0].id === "a2" && !t2.some((t) => t.startsWith("queue dropped")));
  P.ctx.sources.at(-1).onended();
  await sleep(40);
  check("r1 ends: a2 plays next, as it would have", P.st().playId === "a2" && P.ctx.sources.length === srcs + 2);
  P.ctx.sources.at(-1).onended();
  await sleep(5);
  // a1, cut, heard again in full: «interrotta» goes
  P.answers.a1 = [{ status: 200, body: { id: "a1", url: "voice/a1.wav", cached: true, bytes: 8, ms: 0 } }];
  const sa = d.querySelector('#log .msg[data-id="a1"] > span');
  sa.dispatchEvent(new w.MouseEvent("pointerdown", { bubbles: true }));
  sa.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
  [...$2("menu").querySelectorAll("button")].find((b) => b.textContent === "ascolta").click();
  await sleep(60);
  check("a cut reply heard again: «interrotta» gone", P.st().playId === "a1" && !d.querySelector('#log .msg[data-id="a1"] small').textContent.includes("interrotta"));

  console.log(`${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log(e); process.exit(2); });
