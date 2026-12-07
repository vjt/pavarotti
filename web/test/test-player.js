// the player bar: tracks in bubbles, load/toggle/seek/close, the reply and the microphone, background, Media Session.
// usage: bun test-player.js <app.js> <index.html>
const { page, sleep } = require("./harness.js");
const [appPath, htmlPath] = process.argv.slice(2);
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : "  " + extra}`); };
const T = "2026-12-06T10:00:00Z";
const LINK = "https://ex.org/a/brano%20uno.MP3?x=1";
const FILE = "/a/claude/api/file/20261206T100000000-aaaaaaaa.mp3";
const ENTRIES = [
  { id: "u1", who: "user", time: T, text: `senti ${LINK} e https://ex.org/v.webm`, from: "me" },
  { id: "r2", who: "claude", time: T, text: "il brano", file: "20261206T100000000-aaaaaaaa.mp3", filename: "brano.mp3", size: 4000 },
  { id: "r3", who: "claude", time: T, text: `di nuovo ${LINK}` },
];
const json = (o, status = 200) => ({ ok: status < 300, status, json: async () => o });
const route = async (url) => (url === "/a/claude/api/history" ? json({ agent: { id: "claude" }, me: { name: "me", role: "admin" }, entries: ENTRIES,
  agents: [{ id: "claude", title: "Claude", icon: true, busy: false, subs: 0, last: T }, { id: "ops", title: "Ops", icon: false, busy: false, subs: 0, last: T }],
  state: { used: 1000, window: 1e6, model: "claude-opus-5-5", busy: false } })
  : url === "/a/ops/api/history" ? json({ agent: { id: "ops" }, me: { name: "me", role: "admin" }, entries: [] }) : undefined);
const MSx = { handlers: {}, metadata: null, playbackState: "none", pos: null };
const before = (P) => {
  const w = P.w, M = w.HTMLMediaElement.prototype;
  // a media element as a browser's, enough for the page: play() resolves and fires play, pause() fires pause once
  Object.defineProperty(M, "paused", { get() { return this._paused !== false; }, configurable: true });
  Object.defineProperty(M, "duration", { get() { return this._dur ?? NaN; }, configurable: true });
  Object.defineProperty(M, "currentTime", { get() { return this._t || 0; }, set(v) { this._t = v; }, configurable: true });
  // a new source: the element stops, from 0, its length not known yet
  Object.defineProperty(M, "src", { get() { return this.getAttribute("src") || ""; },
    set(v) { this.setAttribute("src", v); this._paused = true; this._t = 0; this._dur = undefined; }, configurable: true });
  M.play = function () {
    this.plays = (this.plays || 0) + 1;
    if (this.refuse) return Promise.reject(Object.assign(new Error("gesture"), { name: "NotAllowedError" }));
    if (!this.getAttribute("src")) return Promise.reject(Object.assign(new Error("no src"), { name: "NotSupportedError" }));
    if (this._paused === false) return Promise.resolve();
    this._paused = false;
    this.dispatchEvent(new w.Event("play"));
    return Promise.resolve();
  };
  M.pause = function () { this.pauses = (this.pauses || 0) + 1; if (this._paused === false) { this._paused = true; this.dispatchEvent(new w.Event("pause")); } };
  M.load = function () { this.loads = (this.loads || 0) + 1; };
  w.MediaMetadata = class { constructor(o) { Object.assign(this, o); } };
  Object.defineProperty(w.navigator, "mediaSession", { value: {
    setActionHandler(k, f) { MSx.handlers[k] = f; },
    set metadata(m) { MSx.metadata = m; }, get metadata() { return MSx.metadata; },
    set playbackState(s) { MSx.playbackState = s; }, get playbackState() { return MSx.playbackState; },
    setPositionState(o) { MSx.pos = o; },
  } });
};
const pc = (x) => parseFloat(x);
const bubble = (P, id) => P.w.document.querySelector(`#log .msg[data-id="${id}"]`);
(async () => {
  const P = page(appPath, htmlPath, { title: "Claude", avatar: true, route, before });
  await sleep(60);
  const d = P.w.document, $ = (id) => d.getElementById(id), a = $("paudio");
  const chips = () => [...d.querySelectorAll("#log button.track")];
  const chipOf = (id) => bubble(P, id).querySelector("button.track");
  // the bubbles
  const u1 = bubble(P, "u1"), r2 = bubble(P, "r2"), r3 = bubble(P, "r3");
  check("no native audio player in the messages any more", !d.querySelector("#log .msg audio"));
  check("a link to an mp3: a chip with the address's last part, decoded, under the words",
        chipOf("u1") && chipOf("u1").dataset.url === LINK && chipOf("u1").querySelector("span").textContent === "brano uno.MP3"
        && chipOf("u1").parentElement.className === "media", chipOf("u1") && chipOf("u1").outerHTML);
  check("... the link itself stays, and the webm keeps its native video", u1.querySelectorAll("span a").length === 2 && u1.querySelector(".media video")
        && u1.querySelector(".media video").getAttribute("src") === "https://ex.org/v.webm");
  check("an mp3 file: its card, then a chip with its file name, from /a/claude/api/file/",
        r2.querySelector("button.file") && chipOf("r2") && chipOf("r2").dataset.url === FILE && chipOf("r2").textContent === "brano.mp3"
        && r2.querySelector("button.file").nextElementSibling === chipOf("r2"));
  check("chips are buttons (no swipe, no double click on them), labelled «riproduci: name»", chips().every((b) => b.type === "button")
        && chipOf("r2").getAttribute("aria-label") === "riproduci: brano.mp3");
  check("the bar: in the footer (the log's last part, after the messages), right over the buttons; hidden", $("player").parentElement.tagName === "FOOTER"
        && $("player").nextElementSibling === $("mic") && !$("player").closest(".msg") && $("player").hidden);
  check("nothing starts by itself: no play, no source", !a.plays && !a.getAttribute("src") && !P.has(/^media/));
  // on air, a reply playing: then a tap on the file's chip
  P.tap();
  await sleep(40);
  P.voice("v1");
  await sleep(60);
  check("on air, a reply playing", P.st().on && P.st().playing);
  chipOf("r2").click();
  await sleep(10);
  check("a tap on the file's chip: the bar shows it, loaded and playing", !$("player").hidden && a.getAttribute("src") === FILE && a.plays === 1 && !a.paused
        && $("pname").textContent === "brano.mp3" && $("player").classList.contains("playing"));
  check("... the reply stopped, the microphone in «pausa», traced", !P.st().speaking && !P.st().on && P.has(/^play stop=media/) && P.has(/^media pausa$/)
        && P.has(/^media load audio$/) && P.has(/^media play audio$/));
  check("... its chip lit and ⏸, the others not", chipOf("r2").classList.contains("cur") && chipOf("r2").classList.contains("playing")
        && chipOf("r2").getAttribute("aria-label") === "metti in pausa: brano.mp3" && !chipOf("u1").classList.contains("cur"));
  check("... ▶/⏸ says pause", $("pplay").getAttribute("aria-label") === "metti in pausa");
  // toggles
  chipOf("r2").click();
  await sleep(1);
  check("the chip again: paused, still loaded, the bar still there", a.paused && a.getAttribute("src") === FILE && !$("player").hidden
        && chipOf("r2").classList.contains("cur") && !chipOf("r2").classList.contains("playing") && !$("player").classList.contains("playing"));
  check("... traced with its time, in front", P.has(/^media pause t=0\.0 hidden=0$/));
  chipOf("r2").click();
  check("and again: playing, the same source, not reloaded", !a.paused && a.getAttribute("src") === FILE && a.plays === 2);
  $("pplay").click();
  check("▶/⏸ in the bar pauses", a.paused && $("pplay").getAttribute("aria-label") === "riproduci");
  $("pplay").click();
  check("... and plays", !a.paused);
  // seek
  const pt = (type, x) => { const e = new P.w.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x }); $("pseek").dispatchEvent(e); return e; };
  pt("pointerdown", 150); pt("pointerup", 150);
  check("before its length is known: the seek bar is off, no seek, -:--", a.currentTime === 0 && $("pseek").getAttribute("aria-disabled") === "true"
        && $("plen").textContent === "-:--");
  a._dur = 200;
  a.dispatchEvent(new P.w.Event("loadedmetadata"));
  check("length known: 3:20, the seek bar on", $("plen").textContent === "3:20" && $("pseek").getAttribute("aria-disabled") === "false" && $("pnow").textContent === "0:00");
  $("ptrack").getBoundingClientRect = () => ({ left: 100, width: 200, top: 0, height: 4 });
  pt("pointerdown", 150);
  check("a finger on the line at 1/4: the time shows 0:50, the knob there, nothing sought yet", $("pnow").textContent === "0:50" && a.currentTime === 0
        && pc($("pknob").style.left) === 25 && pc($("pfill").style.width) === 25, $("pnow").textContent + " " + $("pknob").style.left);
  pt("pointermove", 200);
  a._t = 1; a.dispatchEvent(new P.w.Event("timeupdate"));
  check("dragged to the middle: 1:40, kept while the track plays on", $("pnow").textContent === "1:40" && pc($("pfill").style.width) === 50 && a.currentTime === 1);
  pt("pointerup", 250);
  check("lifted at 3/4: sought to 150 s, 2:30", a.currentTime === 150 && $("pnow").textContent === "2:30" && pc($("pfill").style.width) === 75);
  pt("pointerdown", 40); pt("pointerup", 400);
  check("past the end: 200 s, never beyond", a.currentTime === 200);
  pt("pointerdown", 20); pt("pointerup", 20);
  check("a tap before the start: 0", a.currentTime === 0);
  a._t = 100;
  $("pseek").dispatchEvent(new P.w.KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
  check("← from the keyboard: 5 s back", a.currentTime === 95);
  check("the slider's numbers", $("pseek").getAttribute("aria-valuemax") === "200" && $("pseek").getAttribute("aria-valuenow") === "95"
        && $("pseek").getAttribute("aria-valuetext") === "1:35 di 3:20");
  pt("pointerdown", 200); pt("pointercancel", 0);
  check("a drag the browser took away: nothing sought", a.currentTime === 95);
  // another track: the link, shown in two bubbles
  chipOf("u1").click();
  check("a tap on another chip: that one loaded and playing, its name", a.getAttribute("src") === LINK && !a.paused && $("pname").textContent === "brano uno.MP3"
        && $("plen").textContent === "-:--");
  a._dur = 200;
  a.dispatchEvent(new P.w.Event("loadedmetadata"));
  check("... both bubbles with that address lit, the file's not", chipOf("u1").classList.contains("playing") && chipOf("r3").classList.contains("playing")
        && !chipOf("r2").classList.contains("cur"));
  // a message that comes with the address being played: its chip lit from the start
  P.es.emit("msg", { id: "r4", who: "claude", time: T, text: `ancora ${LINK}` });
  check("a new bubble with the track playing: its chip lit at once", chipOf("r4").classList.contains("playing"));
  // a video and the bar pause each other
  const v = u1.querySelector("video");
  v.play();
  await sleep(1);
  check("a video that starts pauses the bar's track", a.paused && !v.paused && P.has(/^media play video$/));
  chipOf("u1").click();
  check("the track that starts pauses the video", !a.paused && v.paused);
  // a spoken reply while the track plays: as with the inline player before
  check("(the microphone is in «pausa», the context suspended)", !P.st().on && P.st().ctx.state === "suspended");
  P.voice("v2");
  await sleep(80);
  check("a reply that comes while the track plays: it plays (the context resumed), the track paused, the bar stays",
        P.st().playing && P.has(/^play start/) && a.paused && !$("player").hidden && P.st().ctx.state === "running");
  check("... the microphone stays in «pausa»", !P.st().on);
  check("... its chip still lit, ▶", chipOf("u1").classList.contains("cur") && !chipOf("u1").classList.contains("playing"));
  chipOf("u1").click();
  await sleep(10);
  check("the track again: the reply stops", !a.paused && !P.st().speaking);
  // background
  const pauses = a.pauses || 0;
  P.setHidden(true);
  await sleep(1);
  check("to the background: the page does not pause the track, the trace says it plays and where", !a.paused && (a.pauses || 0) === pauses
        && P.has(/^visible hidden ctx=\S+ (clock=\S+ )?mic=0 (as=\S+ )?track=playing t=0\.0$/));
  a._t = 42.5;
  P.setHidden(false);
  await sleep(1);
  check("back in front: traced again with its time", P.has(/^visible visible ctx=\S+ (clock=\S+ )?mic=0 (as=\S+ )?track=playing t=42\.5$/) && !a.paused);
  // Media Session
  check("lock screen: title, the agent as artist, its icon; playing", MSx.metadata && MSx.metadata.title === "brano uno.MP3" && MSx.metadata.artist === "Claude"
        && MSx.metadata.artwork[0].src === "https://x/a/claude/icon-180.png" && MSx.playbackState === "playing", JSON.stringify(MSx.metadata));
  check("... its position", MSx.pos && MSx.pos.duration === 200 && MSx.pos.position >= 0, JSON.stringify(MSx.pos));
  MSx.handlers.pause();
  check("lock screen ⏸: paused, the state says so", a.paused && MSx.playbackState === "paused");
  MSx.handlers.play();
  check("lock screen ▶: playing", !a.paused && MSx.playbackState === "playing");
  MSx.handlers.seekto({ seekTime: 30 });
  check("lock screen seek: 30 s", a.currentTime === 30);
  MSx.handlers.seekbackward({});
  check("lock screen back 10 s", a.currentTime === 20);
  // the keyboard stays up through the bar's buttons
  $("text").focus();
  const pd = new P.w.Event("pointerdown", { bubbles: true, cancelable: true });
  $("pplay").dispatchEvent(pd);
  check("box focused: a tap on ▶/⏸ leaves the focus there", pd.defaultPrevented);
  $("text").blur();
  // a refused start, an error
  a.refuse = true;
  $("pplay").click(); $("pplay").click();
  await sleep(10);
  check("a start the browser refuses: the status says to tap ▶, traced", P.has(/^media play NotAllowedError$/) && $("status").textContent.includes("tocca ▶"));
  a.refuse = false;
  a.dispatchEvent(new P.w.Event("error"));
  await sleep(1);
  check("an error of the track: the status says which", $("status").textContent.includes("audio non riprodotto: brano uno.MP3") && P.has(/^media error/));
  // switching agent: the bar plays on
  $("pplay").click();
  P.w.switchTo("ops");
  await sleep(30);
  check("another agent in front: the bar plays on, its track", !a.paused && !$("player").hidden && a.getAttribute("src") === LINK && !chips().length);
  // ✕
  $("pclose").click();
  await sleep(1);
  check("✕: stopped, the bar gone, no source, the fetch dropped, traced (to the agent in front: ops)", a.paused && $("player").hidden && !a.getAttribute("src") && a.loads >= 1
        && P.urls.some((u) => u.url === "/a/ops/api/trace" && / media close$/.test(JSON.parse(u.body).ev)), JSON.stringify([a.paused, $("player").hidden, a.getAttribute("src"), a.loads, P.traces.slice(-4)]));
  check("... the lock screen cleared", MSx.metadata === null && MSx.playbackState === "none");
  P.w.switchTo("claude");
  await sleep(60);
  check("back on the first agent: no chip lit", chips().length === 3 && chips().every((b) => !b.classList.contains("cur")), chips().length);
  a.dispatchEvent(new P.w.Event("error"));
  check("closed: an error event says nothing", !$("status").textContent.includes("audio non riprodotto"));
  MSx.handlers.play();
  check("closed: lock screen ▶ starts nothing", a.paused);
  chipOf("r2").click();
  check("a chip after ✕: loaded again, playing", !$("player").hidden && a.getAttribute("src") === FILE && !a.paused);
  // «parla» while the track plays: the microphone must not hear it (it would send the song as messages)
  const n0 = P.traces.length;
  check("(off air, the track playing)", !P.st().on && !a.paused);
  P.tap();
  await sleep(40);
  const tr = P.traces.slice(n0);
  check("«parla» while the track plays: the track paused (traced), on air, the bar stays, ▶", a.paused && P.st().on && !$("player").hidden
        && tr.includes("tap parla") && tr.some((t) => /^media pause t=\S+ hidden=0$/.test(t)) && $("pplay").getAttribute("aria-label") === "riproduci",
        JSON.stringify(tr));
  a._paused = false; a.dispatchEvent(new P.w.Event("play"));  // the track started again (from the bar): «pausa», as before
  await sleep(1);
  check("... a track started while on air: «pausa», as before", !P.st().on && !a.paused);
  a._paused = true; a.dispatchEvent(new P.w.Event("ended"));
  check("at its end: ▶ again, the bar stays", $("pplay").getAttribute("aria-label") === "riproduci" && !$("player").hidden);
  console.log(`${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})();
