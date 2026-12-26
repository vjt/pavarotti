"use strict";
// voce — the page. The phone records: one microphone stream, opened by «parla» and kept open until «pausa».
// A voice activity detector cuts it into utterances; each one goes to the server as a 16 kHz mono WAV, the
// host transcribes it (whisper) and the transcript comes back over the event stream. Replies are synthesized
// on the host too: the page fetches each one's MP3 and plays it through the same AudioContext that records.
// Nothing of the phone's own speech is used, measured on an iPhone: its recognition went deaf once a reply
// had been spoken (v1), and its synthesis took the audio session away from the page, muting the microphone
// for good and never ending (v2). Playing through the recording context keeps one audio session, and
// `onended` says exactly when the reply is over.
//
// While a reply plays, and AFTER_PLAY_MS after it, the detector keeps listening behind a stricter gate
// (PLAY_*): the phone's own voice, what is left of it after echo cancellation, must not become a message,
// but someone talking over the reply stops it (barge-in) and becomes one. A microphone track that goes
// mute, ends, or sends only zeros is opened again (no tap needed once allowed). Every microphone,
// utterance, upload and playback event goes to the server log (/api/trace): names and numbers, never words.
//
// The context runs at 48 kHz, so the browser resamples the microphone natively (an iPhone's default follows its
// output, 44.1 kHz). There the microphone goes through RNNoise (rnnoise.js, an AudioWorklet) before the detector
// and the recording: an iPhone page gets echo cancellation from the system, not its noise suppression. A browser that
// cannot run it gets the microphone as it is (the trace says why).
//
// «muto» leaves the microphone open and throws away what it hears: no utterance, no barge-in, nothing sent, and the
// replies play as while listening. Closing it, as «pausa» does, lets iOS ask for it again from a minute later.
//
// One page, several agents: a tap on the name lists the agents its link opens (the server's list: a link that
// opens one agent gets no list), and a tap on another one switches the page to it in place. Only the agent in front gets
// what the microphone hears and speaks its replies; the others show a dot when they reply. Each has a bell in the list:
// its replies as notifications to this person, or not. The server pushes nothing to a person with a page open anywhere.

// Voice activity detector: levels are RMS in dBFS, one per FRAME samples (~43 ms at 48 kHz). The noise
// floor follows quiet frames, fast down and slow up, and stands still during an utterance and a reply.
const FRAME = 2048;
const OVER_DB = 10;          // speech: this far over the noise floor ...
const MIN_DB = -55;          // ... and over this level
// Through RNNoise the margin is wider: it takes away the steady noise that held the floor up, and the voices
// behind (a shop) then stand 10 dB over it.
const RNN_OVER_DB = 15;
const START_MS = 150;        // over for this long: an utterance starts
const END_MS = 900;          // under for this long: it ends
const PREROLL_MS = 300;      // audio kept from before the start
const MAX_MS = 30000;        // an utterance is cut here
const MIN_SPEECH_MS = 250;   // less time over than this: a noise, dropped
const VOICED_P = 0.5;        // RNNoise's voice probability over this: the frame counts as voiced (sent as voiced=)
// While a reply plays: its own voice, after the phone's echo cancellation, measured at -87..-40 dB per frame
// at home, up to -27 in a car over Bluetooth; someone talking over it, close to the phone, -23..-17. In doubt,
// the reply goes on: a short loud sound (a bang, a cough, a word in passing) must not stop it. A fixed gate: one
// measured on the reply's first second took a voice there for echo.
const PLAY_MIN_DB = -28;     // speech over a reply: over this level
const BARGE_MS = 550;        // that much speech over the gate, with no gap of BARGE_GAP_MS, stops the reply
const BARGE_GAP_MS = 250;
const AFTER_PLAY_MS = 600;   // the stricter gate stays this long after a reply
const REOPEN_AFTER_MS = 1000; // a track still mute this long after `mute` is opened again
const RATE = 16000;          // what is sent
const LEVEL_EVERY_MS = 5000; // a level line in the trace, while on: shows whether the microphone still hears

const $ = (id) => document.getElementById(id);
// The agent in front: at first the page's own (its address, /a/<id>/), then the one picked from the list. Every
// request goes under its path, with the cookie that opens it.
const home = location.pathname.split("/")[2];
let cur = { id: home, title: $("title").textContent, icon: Boolean($("avatar")) };
let agents = [];  // [{id, title, icon, busy, last, read}]: the agents this page's link opens, from api/history
// Who this page is, {name, role}, from api/history: on an agent that several people talk to, the bubbles of the
// others carry their name. A viewer cannot clear the session or switch its model (the server says no).
let me = null;
const mayAct = () => !me || me.role !== "viewer";
// The agent's replies spoken to this person or not: the server keeps it, per person and agent (api/speak), and voce-say
// synthesizes a reply only when somebody wants it. Off, this page plays none. «parla» leaves it as it is.
let speakOn = true;
function showSpeak() {
  $("speak").setAttribute("aria-pressed", !speakOn);
  $("speak").title = `risposte a voce: ${speakOn ? "sì" : "no"}`;
}
const at = (p, a = cur.id) => `/a/${a}/${p}`;
// Attachments: an image of these types goes to api/image (the session gets an IMG line), any other file to
// api/file (a FILE line); 500 MB at most, the server's cap. Of the files, the page shows as pictures those the
// server stored as one (it names them by their bytes); the others are cards, and a tap on a card opens here (viewPdf)
// the ones it stored as a PDF, by their bytes too: never by the name a file came with.
const IMAGE_TYPE = /^image\/(jpeg|png|gif|webp|heic|heif)$/;
const PICTURE = /\.(jpg|png|gif|webp)$/;
const PDF = /\.pdf$/;
const MAX_FILE = 500 * 1024 * 1024;
const TOO_BIG = `troppo grande, al massimo ${MAX_FILE / 2 ** 20} MB`;
const bytes = (n) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : `${(n / 1e6).toFixed(1)} MB`);
const AC = window.AudioContext || window.webkitAudioContext;
// a module that only a browser with WebAssembly SIMD validates (wasm-feature-detect's test)
const SIMD = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);

const st = {
  on: false,        // «parla» pressed and not paused
  muted: false,     // «muto»: the microphone stays open, what it hears goes nowhere (this browser's choice, kept)
  ctx: null,        // AudioContext, made and resumed inside the first tap
  sink: null,       // a silent node: the processor must lead somewhere to run
  stream: null,     // the open microphone
  live: false,      // its audio reaches us: a frame came since it opened, the context running (the «ON AIR» light)
  nodes: null,      // [source, processor, RNNoise where it runs]
  rnnNode: null,    // a promise of the RNNoise node, made once per context (null in it: this browser can't)
  rnn: false,       // the open microphone goes through it
  rnnCost: null,    // {mean, max} ms per 10 ms frame, from the worklet every 5 s
  speaking: false,  // a reply is being fetched or played
  playing: null,    // its AudioBufferSourceNode, once it plays: the stricter gate and barge-in only then
  playN: 0,         // the current playback: a late end of an older one (after «pausa») changes nothing
  playId: null,     // the reply it plays
  playAt: 0,        // ctx.currentTime when it started
  playPeak: -100,   // loudest frame while it played, outside an utterance: for tuning
  barged: false,    // why it was stopped by a new message (stopReply), or false
  finish: null,     // ends the current playback (pump's), for stopReply
  strictUntil: 0,   // performance.now() until which the stricter gate stays after a reply
  queue: [],        // {id, url, buf?} of replies waiting to be played (buf: already fetched and decoded)
  played: new Set(),// replies already played or skipped: each one at most once
  reopened: -1e9,   // performance.now() of the last microphone reopen
  silent: 0,        // level lines in a row with nothing but zeros
  wake: null,       // screen wake lock: a locked screen closes the microphone
  conv: "",         // last thing that happened to the conversation
  bad: false,
  loaded: false,    // history shown once: later loads (reconnections) play what they bring
  // detector
  floor: null, pre: [], preMs: 0, overMs: 0, utt: null,
  more: null,       // ms of quiet since a sentence was cut at its cap while it went on (null: none was)
  frames: 0, peak: -100,  // since the last level line
};
const msgs = new Map();  // id → {e, el, state}
const RANK = { "non inviato": 0, inviato: 1, ricevuto: 2, letto: 3, risposta: 4 };

function trace(ev) {
  fetch(at("api/trace"), {
    method: "POST", headers: { "Content-Type": "application/json" }, keepalive: true,
    body: JSON.stringify({ ev: `${(performance.now() / 1000).toFixed(2)} ${ev}` }),
  }).catch(() => {});
}
// an error that stops the script, to the log: a page that dies on its way to the start shows only its empty frame
addEventListener("error", (ev) => trace(`error ${ev.message} ${String(ev.filename).split("/").pop()}:${ev.lineno}`.slice(0, 180)));
// how the page itself came, to the log (2026-12-10): some Home-screen launches run this script on a page of 12-06 or
// older that was never asked of the server (no GET of it, no-store notwithstanding), always the same one, while every
// other launch fetches it. Navigation type, bytes over the wire and the address (query keys only: the token stays out)
// tell a restored session from a cold start; paudio (12-06) tells the stale page from today's.
// t= (12-10): the first 8 hex of the sha256 of the address's token, against token_sha256 in agents.json. The stale page
// comes as type=back_forward xfer=0 while other back_forward launches fetch the page: is its address an older token's?
// No (12-11 19:16, t= the current token's). host= and inst= (12-11): each Home-screen app has its own website data, so
// its own cache, and the stale page dated 12-07 on 12-08 and ≤12-06 since 12-10: more than one stored page, so more
// than one store, or address. inst= is an id this store's localStorage keeps from its first launch (new=1 that launch):
// a stale launch's inst never seen on a launch that fetched the page = a Home-screen app nobody opens cold.
// navids (12-11): which index.html the page is, to the commit: the count and the first 8 hex of the sha256 of its element
// ids, sorted and joined by ",", the avatar left out (the server adds it), taken before this script makes any. vjt has one
// Home-screen icon, so one store: a page older than every fetch of it since is not the HTTP cache's latest copy.
const navIds = [...document.querySelectorAll("[id]")].map((e) => e.id).filter((i) => i !== "avatar").sort();
(async () => {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(navIds.join(","))));
  trace(`navids n=${navIds.length} h=${[...d].slice(0, 4).map((b) => b.toString(16).padStart(2, "0")).join("")}`);
})().catch((e) => trace(`navids ? ${e}`));
(async () => {
  const n = performance.getEntriesByType("navigation")[0] || {}, p = new URLSearchParams(location.search);
  const q = [...p.keys()].join(","), t = p.get("t");
  const h = t ? [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))]
    .slice(0, 4).map((b) => b.toString(16).padStart(2, "0")).join("") : "-";
  let inst = localStorage.getItem("voce-inst"), fresh = 0;
  if (!inst) { inst = `${Math.random().toString(36).slice(2, 8)}.${new Date().toISOString().slice(0, 10)}`; fresh = 1;
               localStorage.setItem("voce-inst", inst); }
  trace(`nav type=${n.type} xfer=${n.transferSize} body=${n.encodedBodySize} sw=${n.workerStart > 0 ? 1 : 0}`
    + ` host=${location.host} path=${location.pathname}${q ? `?${q}` : ""}${location.hash} t=${h} hist=${history.length}`
    + ` standalone=${navigator.standalone ? 1 : 0} paudio=${document.getElementById("paudio") ? 1 : 0}`
    + ` inst=${inst}${fresh ? " new=1" : ""}`);
})().catch((e) => trace(`nav ? ${e}`));

// ---- status: «microphone · conversation». By the name, the microphone's state as a glyph, ❗ on its corner while what
// last happened to the conversation is an error (index.html, #status.bad); the words, whole, in its label and on the first
// line of the state panel (a tap on the glyph opens it). ⏸, 🎙 and 🗣 with VS16, as 👁 (showWatchd): alone they are text
// glyphs by default.
const MIC = { pausa: "⏸\uFE0F", "…": "🎙\uFE0F", muto: "🙉", "sento…": "🗣\uFE0F", risposta: "🔊", ascolto: "👂" };
const micWord = () => (!st.on ? "pausa" : !st.live ? "…" : st.muted ? "muto" : st.utt ? "sento…" : st.speaking ? "risposta" : "ascolto");
const statusText = () => (st.conv ? `${micWord()} · ${st.conv}` : micWord());
function render() {
  const s = $("status");
  s.textContent = MIC[micWord()];
  s.classList.toggle("bad", st.bad);
  s.title = statusText();
  s.setAttribute("aria-label", s.title);
}
function conv(text, bad = false) { st.conv = text; st.bad = bad; render(); }

// ---- conversation

// A spoken message is one, whatever the pieces the detector cut it into (the server's: one entry, `open` until the watcher
// hands it to the session): «sto inviando» while its person speaks (the server's names, event `speaking`), «inviato per
// trascrizione» once not, all of it at the host; 👀 when the session read the line that says so (the watcher's SPEAKING:
// `noticed`). Then as any message.
let speakers = new Set();
function stamp(m) {
  const t = new Date(m.e.time).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
  // handed to the session but held by claude-watchd while it is stopped with Esc (halt, below): waiting, not received
  const s = m.state !== "risposta" && halt.ids.has(m.e.id) ? "in attesa"
    : m.e.open && m.state === "inviato"
      ? (speakers.has(m.e.from) ? "sto inviando" : "inviato per trascrizione") + (m.e.noticed ? " 👀" : "")
      : m.state;
  const state = m.e.who === "user" && s ? ` · ${s === "risposta" ? "risposto" : s}`
    : m.cut ? " · interrotta" : "";
  m.el.querySelector("small").textContent = t + state;
}

// What a bubble says: a spoken message is «…» until its transcript comes.
function words(e) {
  if (!e.audio) return e.text;
  return !e.heard ? "…" : e.text || "non capito";
}

// The conversation stays pinned to its end while the reader is there: a bubble that grows (a transcript
// arriving) or a rotated screen would otherwise leave the last lines under the bottom edge. Scrolled up to
// read, it is left alone. A turn of the screen moves the scroll position too, and that scroll event comes
// before the resize: one that comes with a change of the log's size is the layout's, not the reader's,
// and does not count as scrolling up. Away from the end, a round ↓ over the log, as Telegram's: a dot on it
// when something new came meanwhile; a tap glides to the end and pins the log there again.
const log = $("log");
let atEnd = true, box = "", glide = 0;
const size = () => `${log.clientWidth}x${log.clientHeight}`;
function showDown() {
  $("down").hidden = atEnd;
  if (atEnd) $("down").classList.remove("new");
}
log.addEventListener("scroll", () => {
  if (size() !== box) return;  // the layout moved it
  const end = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  if (!end && Date.now() < glide) return;  // on its way down after a tap on ↓
  atEnd = end;
  showDown();
});
const toEnd = () => { box = size(); if (atEnd) log.scrollTop = log.scrollHeight; };
$("down").onclick = () => {
  atEnd = true;
  glide = Date.now() + 1000;
  showDown();
  log.scrollTo({ top: log.scrollHeight, behavior: "smooth" });
};

// The bar is the log's last part (index.html: the footer, after the messages): the scroll carries it as it carries the
// end of the messages, one movement, the browser's own, through the finger and the momentum alike; and the browser
// holds what stays of it at the screen's bottom (position: sticky). What stays: its top down to the player (the level
// line alone without a player); all of it while it must stay: the box focused or the keyboard up, a reply or files
// waiting, the microphone on air (its sign must be seen), permission requests, dialogs or the stop shown. Each of those calls room() when it
// changes, and so does any change of the bar's size: room() sets --carry, what the scroll may take away. The log never
// changes size for the bar, so nothing on screen moves.
const footer = document.querySelector("footer");
const stays = () => document.activeElement === $("text") || kbdPx > 0 || replying !== null || attached.length > 0 || st.on
  || !$("asks").hidden || !$("halt").hidden || !$("dlgs").hidden;
const dec = (x) => (Math.round(x * 10) / 10).toString();
let pinned = null;
function room(why) {
  const pin = stays(), was = pinned, player = !$("player").hidden;
  const f = footer.getBoundingClientRect(), last = (player ? $("player") : $("level")).getBoundingClientRect();
  const keep = last.bottom - f.top + (player ? parseFloat(getComputedStyle(footer).paddingBottom) || 0 : 0);
  const carry = pin ? 0 : Math.max(0, f.height - keep);
  footer.style.setProperty("--carry", `${carry}px`);
  pinned = pin;
  if (pin !== was) trace(`bar ${pin ? "pin" : "free"} why=${why} carry=${dec(carry)}`);
}
new ResizeObserver(toEnd).observe(log);
// the messages' changes (the bar's own, a player's clock ticking, are not the log's end moving)
new MutationObserver((recs) => { if (recs.some((r) => !footer.contains(r.target))) toEnd(); })
  .observe(log, { childList: true, subtree: true, characterData: true });
// the bar's size: what the scroll may take away, and the end kept in view at the end (a box growing, a player opened)
new ResizeObserver(() => { room("size"); toEnd(); }).observe(footer);
// iOS settles the layout of a turned screen in steps, some after the last resize
window.addEventListener("orientationchange", () => setTimeout(toEnd, 400));

// ---- replies, as Telegram's: a bubble swiped right (a finger) or double clicked (a mouse) is the message you answer;
// it waits over the box with ✕, and the next message (typed, said, a file) carries it (re=), the server quoting it. A
// reply shows its quote on top; a tap on the quote goes to the message.
let replying = null;  // the id of the message answered
const quoteWho = (who) => (who === "claude" ? cur.title : me && who === me.name ? "tu" : who === "user" ? "tu" : who);
function excerpt(e) {
  return [e.filename ? `📄 ${e.filename}` : e.image ? "📷" : e.audio && !e.text ? "🎤" : "", e.text || ""].join(" ").trim();
}
function setReply(id) {
  const m = msgs.get(id);
  if (!m) return;
  replying = id;
  const t = $("replytext");
  t.replaceChildren(Object.assign(document.createElement("b"), { textContent: quoteWho(m.e.who === "claude" ? "claude" : m.e.from || "user") }),
                    excerpt(m.e));
  $("reply").hidden = false;
  room("reply");  // the bar back first: a box that is not shown takes no focus
  trace(`reply to=${id}`);
  $("text").focus({ preventScroll: true });
}
function takeReply() {
  const id = replying;
  replying = null;
  $("reply").hidden = true;
  room("reply");
  return id;
}
$("unreply").onclick = () => takeReply();
function quoteOf(q) {
  const b = Object.assign(document.createElement("button"), { type: "button", className: "quote" });
  b.append(Object.assign(document.createElement("b"), { textContent: quoteWho(q.who) }), q.text || "");
  b.onclick = () => {
    const m = msgs.get(q.id);
    if (!m) return conv("il messaggio citato non è più nella storia");
    m.el.scrollIntoView({ block: "center", behavior: "smooth" });
    m.el.classList.remove("flash");
    void m.el.offsetWidth;  // the flash again on a second tap
    m.el.classList.add("flash");
  };
  return b;
}
// the swipe: a bubble follows the finger right, up to 80 px; let go past 56, it is answered. A vertical drag is the log's
let swipeMsg = null;
log.addEventListener("touchstart", (ev) => {
  const el = ev.target.closest(".msg");
  swipeMsg = el && el.dataset.id && ev.touches.length === 1 && !ev.target.closest("a, button, audio, video")
    ? { el, x: ev.touches[0].clientX, y: ev.touches[0].clientY, dx: 0, on: false } : null;
}, { passive: true });
log.addEventListener("touchmove", (ev) => {
  const w = swipeMsg;
  if (!w) return;
  const dx = ev.touches[0].clientX - w.x, dy = ev.touches[0].clientY - w.y;
  if (!w.on) {
    if (Math.abs(dy) > 12 || dx < -12) { swipeMsg = null; return; }
    if (dx < 12) return;
    w.on = true;
  }
  w.dx = Math.max(0, Math.min(80, dx));
  w.el.style.transform = `translateX(${w.dx}px)`;
}, { passive: true });
log.addEventListener("touchend", () => {
  const w = swipeMsg;
  swipeMsg = null;
  if (!w || !w.on) return;
  w.el.style.transform = "";
  if (w.dx >= 56) setReply(w.el.dataset.id);
});
log.addEventListener("dblclick", (ev) => {
  const el = ev.target.closest(".msg");
  if (!el || !el.dataset.id || ev.target.closest("a, button, audio, video, img")) return;
  closeMenu("reply");  // its first click opened it
  setReply(el.dataset.id);
});

// ---- a message's words, whole, as Telegram's: a tap on a bubble (not on a link, a button, a picture or a video) opens a
// menu where the finger was: «ascolta» (a reply with words) speaks it again, «copia» puts its words on the clipboard,
// «condividi» gives them to the phone's share sheet (where there is one), «rispondi» answers it. All inside the tap, as
// the context, the clipboard and the sheet want. The words are
// the message's own (`e.text`, links as written), never the bubble's: no quote, name or time; a file or a picture gives
// its caption. A long press stays the phone's (part of the words, a link's or a picture's menu): nothing here stands in
// its way, and a tap while words are selected only ends the selection. The swipe and a double click still reply.
//
// The menu is a card in the app (<html>, which fit() puts on the visual viewport, keyboard up or not), whole inside the
// body's room (under the status bar, over the home indicator or the keyboard): under the finger, over it when the room
// under is too short, pushed off the edges; never a scroll away. It keeps the point tapped as a point of its bubble, and
// closes on a tap anywhere else (a finger that scrolls the log starts with one), a wheel over the log, its action,
// Escape, its message drawn again or gone, the keyboard coming or going. Two moves are the page's, not the reader's, and
// the card follows its bubble through them: the log kept at its end when something new comes, and the keyboard that the
// opening tap itself let go (a tap on words takes the focus from the box). Once the point tapped leaves the log's view,
// it closes. One at a time.
const MENU_GAP = 8, MENU_EDGE = 8;  // px: from the finger's point to the card, from the room's edges to the card
// where a tap leaves #pop open: the card itself and what opens it
const POP_KEEP = "#pop, #session, #wd, #day, #title, #avatar, #unread, #busy, #status";
let menu = null;  // {el: the bubble, dx, dy: the point tapped, in it, drop: the tap took the focus from the box, at: where}
let tapBox = false, tapSel = false, tapClosed = null;  // at this tap's start: the box focused, words selected, the bubble whose menu it closed
let tapPop = false;  // at this tap's start: it is the tap that closes #pop, so it does nothing else (no bubble's menu under it)
function closeMenu(why) {
  if (!menu) return;
  menu.el.classList.remove("picked");
  $("menu").hidden = true;
  $("menu").replaceChildren();
  menu = null;
  trace(`pop close ${why}`);
}
function menuItem(label, fn) {
  const b = Object.assign(document.createElement("button"), { type: "button", textContent: label });
  b.setAttribute("role", "menuitem");
  b.onclick = () => { trace(`pop ${label}`); fn(b); };
  return b;
}
function openMenu(el, x, y) {
  const m = msgs.get(el.dataset.id);
  if (!m) return;
  const items = [];
  if (m.e.who === "claude" && m.e.text) items.push(menuItem("ascolta", () => ascolta(m)));
  if (m.e.text && navigator.clipboard) items.push(menuItem("copia", (b) => copyText(m, b)));
  if (m.e.text && navigator.share) items.push(menuItem("condividi", () => shareText(m)));
  items.push(menuItem("rispondi", () => { closeMenu("done"); setReply(m.e.id); }));
  $("menu").replaceChildren(...items);
  $("menu").hidden = false;
  const r = el.getBoundingClientRect();
  menu = { el, dx: x - r.left, dy: y - r.top, drop: tapBox && document.activeElement !== $("text"), at: "" };
  el.classList.add("picked");
  placeMenu("open");
}
// The card, from the point tapped where its bubble is now. Traced in the app's own px (its top left is 0,0): the point,
// the side (flip=1: over the finger), the card's top left and size, the room it had (left, top, right, bottom).
function placeMenu(why) {
  const box = $("menu"), app = document.documentElement.getBoundingClientRect(), body = document.body.getBoundingClientRect();
  const r = menu.el.getBoundingClientRect(), view = log.getBoundingClientRect(), cs = getComputedStyle(document.body);
  const x = r.left + menu.dx, y = r.top + menu.dy;
  if (y < view.top || y > view.bottom) return closeMenu("away");
  const top = body.top + (parseFloat(cs.paddingTop) || 0) + MENU_EDGE, bottom = body.bottom - (parseFloat(cs.paddingBottom) || 0) - MENU_EDGE;
  const left = body.left + MENU_EDGE, right = body.right - MENU_EDGE;
  // measured at the corner, where nothing squeezes it; a room shorter than the card (a turned phone, the keyboard up):
  // it scrolls in itself
  Object.assign(box.style, { left: "0px", top: "0px", maxWidth: `${Math.max(0, Math.floor(right - left))}px`,
                             maxHeight: `${Math.max(0, Math.floor(bottom - top))}px` });
  const w = box.offsetWidth, h = box.offsetHeight, under = bottom - (y + MENU_GAP), over = y - MENU_GAP - top;
  const flip = h <= under ? 0 : h <= over ? 1 : over > under ? 1 : 0;
  const t = Math.max(top, Math.min(flip ? y - MENU_GAP - h : y + MENU_GAP, bottom - h)), l = Math.max(left, Math.min(x - w / 2, right - w));
  box.style.left = `${Math.round(l - app.left)}px`;
  box.style.top = `${Math.round(t - app.top)}px`;
  const X = (v) => Math.round(v - app.left), Y = (v) => Math.round(v - app.top);
  const at = `flip=${flip} at=${X(l)},${Y(t)} size=${w}x${h} room=${X(left)},${Y(top)},${X(right)},${Y(bottom)}`;
  if (why === "open") trace(`pop open x=${X(x)} y=${Y(y)} ${at} drop=${menu.drop ? 1 : 0}`);
  else if (at !== menu.at) trace(`pop follow ${why} ${at}`);
  menu.at = at;
}
// the keyboard came or went (fit: the app's height changed). The one the opening tap let go is followed, any other closes
function fitMenu(was, h) {
  if (!menu || !was || h === was) return;
  if (menu.drop && h > was && document.activeElement !== $("text")) placeMenu("kbd");
  else closeMenu("kbd");
}
function copyText(m, b) {
  const text = m.e.text, mine = menu;
  navigator.clipboard.writeText(text).then(() => {
    trace(`copy ok chars=${text.length}`);
    b.textContent = "copiato ✓";
    b.classList.add("done");
    setTimeout(() => { if (menu === mine) closeMenu("done"); }, 1200);
  }, (err) => {
    trace(`copy ${err.name}`);
    conv(`copia non riuscita: ${err.message || err.name}`, true);
  });
}
async function shareText(m) {
  const text = m.e.text;
  closeMenu("done");
  try {
    await navigator.share({ text });
    trace(`share text ok chars=${text.length}`);
  } catch (err) {
    trace(`share text ${err.name}`);
    if (err.name !== "AbortError") conv(`condividi: ${err.message || err.name}`, true);
  }
}
// The tap's start, before the browser moves the focus or ends a selection: what its click will need to know. A tap
// anywhere but on the card closes it.
document.addEventListener("pointerdown", (ev) => {
  const s = getSelection();
  tapBox = document.activeElement === $("text");
  tapSel = Boolean(s && !s.isCollapsed && log.contains(s.anchorNode));
  tapClosed = null;
  tapPop = Boolean(pop) && !ev.target.closest(POP_KEEP);
  if (menu && !$("menu").contains(ev.target)) { tapClosed = menu.el; closeMenu("outside"); }
}, true);
log.addEventListener("click", (ev) => {
  const el = ev.target.closest(".msg");
  if (!el || !el.dataset.id || ev.detail > 1 || ev.target.closest("a, button, audio, video, img")) return;
  if (tapPop) return trace("pop closed, no menu");  // the tap that closed the session's card only closes it
  const s = getSelection();
  if (tapSel || (s && !s.isCollapsed && el.contains(s.anchorNode))) return trace("pop sel");  // words being selected
  if (tapClosed === el || (menu && menu.el === el)) return closeMenu("again");  // a second tap on it closes it
  closeMenu("other");
  openMenu(el, ev.clientX, ev.clientY);
});
log.addEventListener("wheel", () => closeMenu("scroll"), { passive: true });
log.addEventListener("scroll", () => { if (menu) placeMenu("scroll"); });
document.addEventListener("keydown", (ev) => { if (ev.key === "Escape") closeMenu("esc"); });
new MutationObserver(() => { if (menu && !menu.el.isConnected) closeMenu("gone"); }).observe(log, { childList: true });
// A long press selects part of the words: no user-select or touch-callout rule, and no touchstart or pointerdown here
// prevents its default. Traced when a selection starts in the log, its length only, so the phone's trace shows it.
let selecting = false;
document.addEventListener("selectionchange", () => {
  const s = getSelection(), on = Boolean(s && !s.isCollapsed && log.contains(s.anchorNode));
  if (on && !selecting) trace(`sel chars=${s.toString().length}`);
  selecting = on;
});

// ⤴ on a file or a picture: the phone's share sheet with the file itself; where files cannot be shared, the sheet with
// its address (which opens only with this app's key); with no sheet at all, the address copied. The bytes come at the
// first tap: when that used up the tap, the next one shares.
const SHARE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V3M7 8l5-5 5 5M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>';
function shareButton(e) {
  const b = Object.assign(document.createElement("button"), { type: "button", className: "share", title: "condividi" });
  b.setAttribute("aria-label", "condividi");
  b.innerHTML = SHARE_ICON;  // a constant of this file, never the message's words
  b.onclick = (ev) => { ev.stopPropagation(); shareKept(e); };
  return b;
}
async function shareKept(e) {
  const name = e.filename || e.file || e.image, url = new URL(at(`api/${e.file ? "file" : "image"}/${e.file || e.image}`), location.href).href;
  try {
    const f = await keptFile(e);
    if (!f) return;
    if (navigator.canShare && navigator.canShare({ files: [f] })) await navigator.share({ files: [f] });
    else if (navigator.share) await navigator.share({ url, title: name });
    else { await navigator.clipboard.writeText(url); conv(`${name}: link copiato`); }
    trace("share ok");
  } catch (err) {
    trace(`share ${err.name}`);
    if (err.name === "NotAllowedError") conv(`${name}: pronto, tocca di nuovo`);
    else if (err.name !== "AbortError") conv(`${name}: ${err.message || err.name}`, true);
  }
}

// ---- links and media
// A bubble's words, as DOM nodes: http(s) addresses, in anyone's message, become links, never markup from the text.
// Another site's link opens over the app (a browser sheet, from an iPhone's Home-screen app, with its way back). One of
// this site's would be in the app's scope there, and replace the app with no way back: a plain tap hands it to Safari
// (x-safari-https:, iOS 17+), as cicchetto does. Returns the https addresses of audio and video, for under the words: a
// track for the player each, or a native video player (an http one would be mixed content).
const URL_RE = /https?:\/\/[^\s<>"«»]+/g;
const AUDIO = /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac)$/i, VIDEO = /\.(mp4|m4v|mov|webm|m3u8)$/i;
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 0);
const standalone = () => navigator.standalone === true || Boolean(window.matchMedia && matchMedia("(display-mode: standalone)").matches);
// "audio", "video" or null, by the address's extension; a playlist (m3u8) only where the browser plays one (Safari)
function mediaKind(url) {
  let p;
  try { p = new URL(url, location.href).pathname; } catch { return null; }
  if (AUDIO.test(p)) return "audio";
  if (!VIDEO.test(p)) return null;
  return !/\.m3u8$/i.test(p) || document.createElement("video").canPlayType("application/vnd.apple.mpegurl") ? "video" : null;
}
function leave(ev) {
  const a = ev.currentTarget;
  if (!IOS || !standalone() || a.origin !== location.origin || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button) return;
  ev.preventDefault();
  location.assign(`x-safari-${a.href}`);
}
function fill(span, text) {
  span.replaceChildren();
  const media = [];
  let pos = 0;
  for (const m of text.matchAll(URL_RE)) {
    const url = m[0].replace(/[.,;:!?)\]}'»”]+$/, "");
    span.append(text.slice(pos, m.index));
    const a = document.createElement("a");
    a.href = url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.textContent = url;
    a.onclick = leave;
    span.append(a);
    pos = m.index + url.length;
    const kind = url.startsWith("https://") && mediaKind(url);
    if (kind && !media.some((x) => x.url === url)) media.push({ url, kind });
  }
  span.append(text.slice(pos));
  return media;
}

// Whatever starts playing, the player's track or a video, pauses the others and the reply, and puts the microphone in
// «pausa»: what the phone plays must not become a message. A reply that starts pauses them all (pump).
function mediaPlays(el, kind) {
  trace(`media play ${kind}`);
  pauseMedia(el);
  stopReply("media");
  if (st.on) setOn(false, "media");
}
// Only what plays is paused: an idle element (the bar's with no track, a video never started) is left alone, never
// handed to the browser's media bookkeeping for nothing.
const pauseMedia = (but) => { for (const o of document.querySelectorAll("audio, video")) if (o !== but && !o.paused) o.pause(); };
// A native video player, never started by itself: a link's loads nothing before a tap, a kept file its first bytes.
function video(url) {
  const el = document.createElement("video");
  el.controls = true;
  el.preload = url.startsWith("/") ? "metadata" : "none";
  el.setAttribute("playsinline", "");
  el.src = url;
  el.addEventListener("play", () => mediaPlays(el, "video"));
  return el;
}

// The player: one audio track at a time, in a bar over the buttons (#player), outside the log, so it stays while the log
// scrolls; the log is shorter by its height while it shows, and no message is ever under it. In a bubble an audio file or
// link is a chip with its name; a tap on it loads it into the bar and starts it (inside the tap: iOS plays only from one),
// a tap on the chip of the track loaded pauses or resumes it. The bar: ▶/⏸, the seek bar (a tap or a drag, which seeks
// when the finger lifts) with the time either side, ✕ to stop it and close it. Nothing starts by itself. In the background
// the page leaves it playing (whether iOS does is the phone's); the lock screen shows its name and drives it (Media
// Session).
const audio = $("paudio"), MS = navigator.mediaSession;
const bar = { url: null, name: "", by: "", art: null, drag: null };  // drag: the seek bar's fraction under the finger
// the last part of an address's path, as words: "brano%20uno.mp3?x=1" → "brano uno.mp3"
function trackName(url) {
  let s = url;
  try { s = new URL(url, location.href).pathname.split("/").filter(Boolean).pop() || url; s = decodeURIComponent(s); } catch { /* as it is */ }
  return s;
}
const PLAY_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path class="play" d="M8 5v14l11-7z"/>'
  + '<path class="pause" d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg>';
function track(url, name) {
  const b = Object.assign(document.createElement("button"), { type: "button", className: "track" });
  b.dataset.url = url;
  b.dataset.name = name;
  const i = document.createElement("i");
  i.innerHTML = PLAY_ICON;  // a constant of this file, never the message's words
  b.append(i, Object.assign(document.createElement("span"), { textContent: name }));
  b.onclick = () => playTrack(url, name);
  showChip(b);
  return b;
}
function showChip(b) {
  const loaded = b.dataset.url === bar.url, playing = loaded && !audio.paused;
  b.classList.toggle("cur", loaded);
  b.classList.toggle("playing", playing);
  b.setAttribute("aria-label", `${playing ? "metti in pausa" : "riproduci"}: ${b.dataset.name}`);
}
function playTrack(url, name) {
  if (url === bar.url) return audio.paused ? resumeTrack() : audio.pause();
  Object.assign(bar, { url, name, by: cur.title, art: cur.icon ? new URL(at("icon-180.png"), location.href).href : null, drag: null });
  trace("media load audio");
  audio.src = url;
  $("pname").textContent = $("pname").title = name;
  $("player").hidden = false;
  if (MS) try {
    MS.metadata = new MediaMetadata({ title: name, artist: bar.by, artwork: bar.art ? [{ src: bar.art, sizes: "180x180", type: "image/png" }] : [] });
  } catch { /* no lock-screen title */ }
  resumeTrack();
  showBar();
}
// a refused start says so; one that never could (a bad address, a format the phone can't play) comes as `error`
function resumeTrack() {
  if (!bar.url) return;
  audio.play().catch((err) => {
    trace(`media play ${err.name}`);
    if (err.name === "NotAllowedError") conv("audio: tocca ▶ per farlo partire", true);
  });
}
function closeBar() {
  if (!bar.url) return;
  trace("media close");
  bar.url = null;
  bar.drag = null;
  audio.pause();
  audio.removeAttribute("src");
  audio.load();  // what it was fetching stops too
  $("player").hidden = true;
  if (MS) try { MS.metadata = null; } catch { /* nothing shown */ }
  showBar();
}
function seekTo(t) {
  const d = audio.duration;
  if (!bar.url || !Number.isFinite(d)) return;
  audio.currentTime = Math.max(0, Math.min(d, t));
  showBar();
}
// "3:07", "1:02:09"; "-:--" for a length not known (yet, or a stream)
function clock(s) {
  if (!Number.isFinite(s)) return "-:--";
  s = Math.floor(s);
  const m = Math.floor(s / 60) % 60, h = Math.floor(s / 3600), ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}
function showBar() {
  const d = audio.duration, known = Number.isFinite(d) && d > 0;
  const t = known && bar.drag !== null ? bar.drag * d : audio.currentTime, f = known ? Math.min(1, t / d) : 0;
  $("player").classList.toggle("playing", !audio.paused);
  $("pplay").setAttribute("aria-label", audio.paused ? "riproduci" : "metti in pausa");
  $("pfill").style.width = $("pknob").style.left = `${(f * 100).toFixed(2)}%`;
  $("pnow").textContent = clock(t);
  $("plen").textContent = clock(known ? d : NaN);
  const s = $("pseek");
  s.setAttribute("aria-disabled", !known);
  s.setAttribute("aria-valuemax", known ? Math.round(d) : 0);
  s.setAttribute("aria-valuenow", Math.round(t));
  s.setAttribute("aria-valuetext", `${clock(t)} di ${clock(known ? d : NaN)}`);
  for (const b of log.querySelectorAll("button.track")) showChip(b);
}
// the lock screen's state and position (it moves the time on by itself)
function showSession() {
  const d = audio.duration;
  if (MS) try {
    MS.playbackState = !bar.url ? "none" : audio.paused ? "paused" : "playing";
    if (bar.url && Number.isFinite(d) && d > 0) MS.setPositionState({ duration: d, playbackRate: audio.playbackRate || 1, position: Math.min(audio.currentTime, d) });
  } catch { /* the lock screen guesses */ }
}
audio.addEventListener("play", () => mediaPlays(audio, "audio"));
audio.addEventListener("pause", () => trace(`media pause t=${audio.currentTime.toFixed(1)} hidden=${document.hidden ? 1 : 0}`));
for (const ev of ["play", "pause", "ended", "seeked", "loadedmetadata", "durationchange", "emptied"]) {
  audio.addEventListener(ev, () => { showBar(); showSession(); });
}
audio.addEventListener("timeupdate", () => { if (bar.drag === null) showBar(); });  // under the finger, the finger's time
audio.addEventListener("error", () => {
  if (!bar.url) return;  // closed: no address, no error
  trace(`media error ${audio.error ? audio.error.code : "-"}`);
  conv(`audio non riprodotto: ${bar.name}`, true);
  showBar();
});
$("pplay").onclick = () => (audio.paused ? resumeTrack() : audio.pause());
$("pclose").onclick = closeBar;
// the seek bar: the finger's place on its line, kept while it moves (the time shows where it would go), sought on lifting
const seekBar = $("pseek");
function seekAt(ev) {
  const r = $("ptrack").getBoundingClientRect();
  return r.width ? Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)) : 0;
}
seekBar.addEventListener("pointerdown", (ev) => {
  if (!Number.isFinite(audio.duration)) return;
  bar.drag = seekAt(ev);
  try { seekBar.setPointerCapture(ev.pointerId); } catch { /* the moves outside it are lost */ }
  showBar();
});
seekBar.addEventListener("pointermove", (ev) => { if (bar.drag !== null) { bar.drag = seekAt(ev); showBar(); } });
seekBar.addEventListener("pointerup", (ev) => {
  if (bar.drag === null) return;
  const f = seekAt(ev);
  bar.drag = null;
  seekTo(f * audio.duration);
});
seekBar.addEventListener("pointercancel", () => { bar.drag = null; showBar(); });
seekBar.addEventListener("keydown", (ev) => {
  const step = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5 }[ev.key];
  if (step) seekTo(audio.currentTime + step);
  else if (ev.key === "Home" || ev.key === "End") seekTo(ev.key === "Home" ? 0 : audio.duration);
  else return;
  ev.preventDefault();
});
if (MS) {
  const on = { play: resumeTrack, pause: () => audio.pause(), stop: closeBar, seekto: (d) => seekTo(d.seekTime),
               seekbackward: (d) => seekTo(audio.currentTime - (d.seekOffset || 10)),
               seekforward: (d) => seekTo(audio.currentTime + (d.seekOffset || 10)) };
  for (const [k, f] of Object.entries(on)) try { MS.setActionHandler(k, f); } catch { /* not this one, here */ }
}

// a bubble's tracks and videos, under its words: made again only when its addresses change (a transcript)
function showMedia(m, list) {
  const key = list.map((x) => x.url).join(" ");
  if ((m.mediaKey || "") === key) return;
  m.mediaKey = key;
  let box = m.el.querySelector(".media");
  if (!list.length) return box && box.remove();
  if (!box) {
    box = Object.assign(document.createElement("div"), { className: "media" });
    m.el.querySelector("small").before(box);
  }
  box.replaceChildren(...list.map((x) => (x.kind === "audio" ? track(x.url, trackName(x.url)) : video(x.url))));
}

// Shows a message once (it can come from the POST, the event stream and the history), or updates its
// words (a transcript); true if new.
function upsert(e, state) {
  let m = msgs.get(e.id);
  const isNew = !m;
  if (isNew) {
    const el = document.createElement("div");
    // another person's message (one page, several people): still a human's bubble, on the left like the agent's
    const other = e.who === "user" && e.from && me && e.from !== me.name;
    el.className = `msg ${e.who === "claude" ? "claude" : "user"}${other ? " other" : ""}`;
    el.dataset.id = e.id;
    // who wrote it, on the first bubble of a run only (as Telegram's groups): the agent's 🤖 and name, another
    // person's name in a colour of its own, drawn from the name. Mine carry none.
    const by = e.who === "claude" ? "claude" : other ? e.from : "";
    el.dataset.by = by;
    if (by && lastBy() !== by) {
      const b = Object.assign(document.createElement("b"), { className: "from" });
      if (other) { b.classList.add("person"); b.style.setProperty("--h", hue(e.from)); b.textContent = e.from; }
      else b.textContent = `🤖 ${cur.title}`;
      el.append(b);
    }
    if (e.reply) el.append(quoteOf(e.reply));
    if (e.image || e.file) el.append(shareButton(e));
    const pic = e.image ? at(`api/image/${e.image}`) : e.file && PICTURE.test(e.file) ? at(`api/file/${e.file}`) : null;
    if (pic) {
      const img = document.createElement("img");
      img.src = pic;
      img.alt = "immagine";
      img.loading = "lazy";
      img.onload = toEnd;  // it grows the bubble once loaded
      img.onclick = () => view(img);
      el.append(img);
    } else if (e.file) {
      el.append(fileCard(e));
      const kind = mediaKind(e.file), url = at(`api/file/${e.file}`);  // the server's name keeps a media file's extension
      if (kind) el.append(kind === "audio" ? track(url, e.filename || e.file) : video(url));
    }
    el.append(document.createElement("span"), document.createElement("small"));
    m = { e, el, state: e.answered ? "risposta" : e.who === "user" ? "inviato" : "" };
    msgs.set(e.id, m);
    log.insertBefore(el, footer);  // the messages, then the bar
  } else if (e !== m.e && !(m.e.heard && (!e.heard || e.text.length < m.e.text.length))) {
    m.e = { ...m.e, ...e };  // an older copy never undoes a transcript, which only grows (a piece's words after another's)
  }
  // a history says what the events it missed would have: answered, read by the session, a spoken one handed to it
  if (!state && m.e.who === "user") {
    state = m.e.answered ? "risposta" : m.e.seen ? "letto" : m.e.open === false ? "ricevuto" : state;
  }
  if (m.e.who === "claude" && m.e.time > lastReply) lastReply = m.e.time;
  // the words are drawn again only when they change (a transcript): a selection in them survives a state or a voice
  // coming, and a menu on them closes when they change
  const said = words(m.e);
  if (m.said !== said) {
    if (menu && menu.el === m.el) closeMenu("redraw");
    m.said = said;
    m.media = fill(m.el.querySelector(":scope > span"), said);  // the words' own, not a track's name
  }
  showMedia(m, m.media);
  m.el.classList.toggle("dim", Boolean(m.e.audio && !m.e.text));
  if (state && (RANK[state] ?? 0) > (RANK[m.state] ?? -1)) m.state = state;
  stamp(m);
  if (e.who === "claude") saw(cur.id, e.time);  // shown: the agent in front has nothing unread
  // the log follows (toEnd) while the reader is at its end, or when the message is the reader's own
  if (isNew && e.who === "user") { atEnd = true; showDown(); }
  else if (isNew && !atEnd) $("down").classList.add("new");
  showTyping();
  showSaying();
  return isNew;
}

// Its person speaking, and no spoken message of theirs open on the server yet: the first piece goes only at a pause or at
// the cap, up to 30 s in, and the message's bubble comes with it. Meanwhile one bubble of the page's own says «sto
// parlando», at the log's end; the message's bubble takes its place. talk.want is what api/speaking is told.
const saying = Object.assign(document.createElement("div"), { className: "msg user" });
saying.append(Object.assign(document.createElement("span"), { textContent: "…" }),
              Object.assign(document.createElement("small"), { textContent: "sto parlando" }));
function showSaying() {
  const open = [...msgs.values()].some((m) => m.e.open && m.e.who === "user" && !(m.e.from && me && m.e.from !== me.name));
  if (!talk.want || open) return saying.remove();
  if (!saying.isConnected) { log.insertBefore(saying, footer); atEnd = true; showDown(); }
}

// The agent at work on its answer: one «…» bubble of its own at the log's end, as a spoken message's until its words
// come. While the session read a message of mine (`letto`: its watch's `seen` command, voce-say --seen; without one,
// never) after its newest reply, works, and was not stopped with Esc. Its state is polled: one older than the reading
// counts as working, so the bubble comes with the reading; it goes with the reply, or the first state that says idle.
const typing = Object.assign(document.createElement("div"), { className: "typing", textContent: "…", title: "sta rispondendo" });
let lastReply = "", readAt = 0, sessAt = 0;  // the newest reply's time (the server's); when a reading, and a state, came
function showTyping() {
  const mine = (e) => e.who === "user" && !(e.from && me && e.from !== me.name);
  const on = Boolean(sess) && !halt.on && (sess.busy || sessAt < readAt)
    && [...msgs.values()].some((m) => m.state === "letto" && mine(m.e) && (m.e.seen || "") >= lastReply);
  if (!on) return typing.remove();
  if (typing.nextElementSibling !== footer) log.insertBefore(typing, footer);
}

// the author of the last bubble in the log ("" mine, or none)
function lastBy() {
  let p = footer.previousElementSibling;
  while (p && !p.classList.contains("msg")) p = p.previousElementSibling;
  return p ? p.dataset.by || "" : "";
}
// a name's colour: its hue, the same on every page
function hue(name) {
  let h = 0;
  for (const c of name) h = (h * 31 + c.codePointAt(0)) >>> 0;
  return String(h % 360);
}

function failed(label, retry) {
  const el = document.createElement("div");
  el.className = "msg user";
  el.append(document.createTextNode(label), document.createElement("small"));
  el.querySelector("small").textContent = "non inviato · tocca per riprovare";
  el.onclick = () => { el.remove(); retry(); };
  log.insertBefore(el, footer);
  log.scrollTop = log.scrollHeight;
}

function unauthorized() { conv("serve il link con la chiave", true); }

// To the agent in front when called: an answer that comes after a switch is that agent's, in its history, and never
// shown here (gone: no bubble, no retry, which would go to the agent now in front).
async function post(path, ctype, body, a = cur.id) {
  const r = await fetch(at(path, a), { method: "POST", headers: { "Content-Type": ctype }, body });
  if (a !== cur.id) throw Object.assign(new Error(`${r.status} after the switch`), { quiet: true, gone: true });
  if (r.status === 401) { unauthorized(); throw Object.assign(new Error("chiave"), { quiet: true }); }
  const why = { 413: TOO_BIG, 429: "troppi messaggi che la sessione non ha ancora preso", 507: "il disco del server è quasi pieno" };
  if (!r.ok) throw new Error(why[r.status] || `HTTP ${r.status}`);
  return (await r.json()).entry;
}

async function send(text, re = takeReply()) {
  text = text.trim();
  if (!text) return;
  stopReply("typed");
  conv("invio…");
  try {
    upsert(await post("api/say", "application/json", JSON.stringify({ text, ...(re ? { re } : {}) })), "inviato");
    if (RANK[st.conv] === undefined || RANK[st.conv] < RANK.inviato) conv("inviato");
  } catch (err) {
    if (err.gone) return;
    if (!err.quiet) conv(`invio fallito: ${err.message}`, true);
    failed(text, () => send(text, re));
  }
}

// A file, from the picker (photo library, camera, files) or pasted, with its caption, to agent `a`: the one it was
// attached in front of. After a switch it still goes there, quietly: what plays and the status line are the new one's.
async function sendFile(f, text, re = takeReply(), a = cur.id) {
  if (a === cur.id) { stopReply("file"); conv("invio…"); }
  const image = IMAGE_TYPE.test(f.type), q = `text=${encodeURIComponent(text)}${re ? `&re=${re}` : ""}`;
  try {
    upsert(await post(image ? `api/image?${q}` : `api/file?name=${encodeURIComponent(f.name)}&${q}`,
                      f.type || "application/octet-stream", f, a), "inviato");
    if (RANK[st.conv] === undefined || RANK[st.conv] < RANK.inviato) conv("inviato");
  } catch (err) {
    if (err.gone || a !== cur.id) return;  // that agent is no longer in front: nowhere to show it
    if (!err.quiet) conv(`invio fallito: ${err.message}`, true);
    failed(`(${image ? "immagine" : `📄 ${f.name}`}) ${text}`.trim(), () => sendFile(f, text, re, a));
  }
}
// The files waiting over the box, each its own message, one after the other in their order (the session gets one IMG
// or FILE line each): the box's words are the first one's caption, and the message answered is the first one's too.
async function sendFiles(files, text) {
  const a = cur.id;
  let re = takeReply();
  for (const f of files) {
    await sendFile(f, text, re, a);
    text = "";
    re = null;
  }
}

// Picked or pasted files wait over the box, as Telegram's, in a row: an image as its thumbnail, anything else as its
// name and size, each with its ✕. «invia» sends them with the box's words, and the box is left alone.
let attached = [];  // [{f, el}], in the order they came
function attachFile(f) {
  const el = document.createElement("div"), x = document.createElement("button");
  el.className = "att";
  if (IMAGE_TYPE.test(f.type)) el.append(Object.assign(document.createElement("img"), { src: URL.createObjectURL(f), alt: f.name }));
  else el.append(Object.assign(document.createElement("span"), { textContent: `📄 ${f.name} · ${bytes(f.size)}` }));
  Object.assign(x, { type: "button", textContent: "✕" });
  x.setAttribute("aria-label", "togli l'allegato");
  const it = { f, el };
  x.onclick = () => unattach(it);
  el.append(x);
  attached.push(it);
  $("attach").append(el);
  $("attach").hidden = false;
  room("attach");
}
// one of them (its ✕), or all (sent)
function unattach(it) {
  for (const a of it ? [it] : attached) {
    const img = a.el.querySelector("img");
    if (img) URL.revokeObjectURL(img.src);
    a.el.remove();
  }
  attached = it ? attached.filter((a) => a !== it) : [];
  $("attach").hidden = !attached.length;
  room("attach");
}

function take(f, how) {
  if (!f) return false;
  trace(`${IMAGE_TYPE.test(f.type) ? "image" : "file"} ${how} type=${f.type || "-"} bytes=${f.size}`);
  if (f.size > MAX_FILE) conv(`${f.name}: ${TOO_BIG}`, true);
  else attachFile(f);
  return true;
}

// A file that is not a picture, in a bubble: its name and size; a tap gives it to the phone (a PDF opens here instead,
// viewPdf, whose ⤴ does this). On an iPhone's Home-screen app that is the share sheet (open in another app, save to
// Files, print): there a link or a download opens the file in place of the app, with no way back (cicchetto measured
// it). Elsewhere it is a download. The bytes come with the page's cookie at the first tap and are kept; the sheet must
// open within the tap's few seconds, so when the fetch took them the second tap opens it.
const fetched = new Map();  // stored name → File
function fileCard(e) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "file";
  b.textContent = `📄 ${e.filename} · ${bytes(e.size)}`;
  b.onclick = () => (PDF.test(e.file) ? viewPdf(e) : openFile(e));
  return b;
}
// a kept file or image as a File, fetched with the page's cookie once and kept; null without the key
async function keptFile(e) {
  const name = e.file || e.image;
  let f = fetched.get(name);
  if (!f) {
    const r = await fetch(at(`api/${e.file ? "file" : "image"}/${name}`));
    if (r.status === 401) { unauthorized(); return null; }
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const blob = await r.blob();
    f = new File([blob], e.filename || name, { type: blob.type });
    fetched.set(name, f);
  }
  return f;
}
async function openFile(e) {
  try {
    const f = await keptFile(e);
    if (!f) return;
    if (navigator.standalone && navigator.canShare && navigator.canShare({ files: [f] })) {
      await navigator.share({ files: [f] });
    } else {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(f);
      a.download = e.filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    }
  } catch (err) {
    trace(`file open ${err.name}`);
    if (err.name === "NotAllowedError") conv(`${e.filename}: pronto, tocca di nuovo`);
    else if (err.name !== "AbortError") conv(`${e.filename}: ${err.message || err.name}`, true);  // Abort: the sheet closed
  }
}

async function sendAudio(wav, ms, q) {
  conv("invio…");
  const t0 = performance.now(), a = cur.id;
  talk.ups++;
  if (q.includes("more=1")) talk.told = true;  // the server takes it for speaking: whatever comes of it, told when not
  try {
    const e = await post(`api/audio?${q}`, "audio/wav", wav);
    trace(`upload ok id=${e.id} bytes=${wav.size} audio=${ms} ms=${Math.round(performance.now() - t0)}`);
    upsert(e, "inviato");  // a piece after the first: the message it is of, there already
    if (st.conv === "invio…") conv("trascrivo…");  // unless its words came first
  } catch (err) {
    trace(`upload fail ${err.message} bytes=${wav.size} ms=${Math.round(performance.now() - t0)}${err.gone ? ` to=${a}` : ""}`);
    if (err.gone) return;
    if (!err.quiet) conv(`invio fallito: ${err.message}`, true);
    failed("(voce)", () => sendAudio(wav, ms, q));
  } finally {
    talk.ups--;
    talking();
  }
}

async function load() {
  const a = cur.id;
  try {
    const r = await fetch(at("api/history"));
    if (a !== cur.id) return;  // switched meanwhile: that agent loads its own
    if (r.status === 401) return unauthorized();
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const h = await r.json();
    if (a !== cur.id) return trace(`load stale a=${a} cur=${cur.id}`);
    trace(`load ok a=${a} n=${h.entries.length} agents=${(h.agents || []).length}`);
    if (h.me) { me = h.me; speakOn = me.speak !== false; showSpeak(); }
    if (h.agents) showAgents(h.agents);
    if (h.state) showState(h.state);
    for (const e of h.entries) {
      upsert(e);
      if (e.voice) st.loaded ? enqueue(e.id, e.voice) : st.played.add(e.id);
    }
    st.loaded = true;
    if (st.bad) conv("");
    loadAsks();
    unnotify();  // with this history's list: the badge is what it says unread
  } catch (err) {
    trace(`load fail a=${a} cur=${cur.id} ${err.name} ${err.message}`.slice(0, 180));
    if (a === cur.id) conv(`storia: ${err.message}`, true);
  }
}

// ---- event stream

// Open only while the page is in front: the server pushes a reply to the phone when no page of the agent has
// its stream open, and iOS keeps the stream of a page in the background open for a while.
let es = null;
function connect() {
  if (document.hidden) return;  // the return to the front connects
  const a = cur.id, me = new EventSource(at(`api/events?p=${PAGE}`));
  es = me;
  // the user's other agents: busy, and the time of their newest reply (the dot); what this person saw on another page
  es.addEventListener("peer", (ev) => peer(JSON.parse(ev.data)));
  es.addEventListener("read", (ev) => sawElsewhere(JSON.parse(ev.data)));
  es.addEventListener("msg", (ev) => {
    const e = JSON.parse(ev.data);
    if (upsert(e) && e.who === "claude") conv("risposta");
  });
  es.addEventListener("agent", (ev) => showState(JSON.parse(ev.data)));
  es.addEventListener("model", (ev) => modelDone(JSON.parse(ev.data)));
  // an admin's page only: the session's settings file changed, a save went
  es.addEventListener("settings", (ev) => psettingsEvent(JSON.parse(ev.data)));
  es.addEventListener("settings-done", (ev) => psettingsDone(JSON.parse(ev.data)));
  // an admin's page only: the permission requests waiting, how one ended, how an answer from here went
  es.addEventListener("perms", (ev) => showAsks(JSON.parse(ev.data).pending));
  es.addEventListener("perm-done", (ev) => { const d = JSON.parse(ev.data); askEnded(d.id, d); });
  es.addEventListener("perm-answer", (ev) => askAnswered(JSON.parse(ev.data)));
  // an admin's page only: the dialogs open in the session's terminal, how a request from here to claude-watchdog went
  es.addEventListener("dialogs", (ev) => showDialogs(JSON.parse(ev.data).dialogs));
  es.addEventListener("request-done", (ev) => requestDone(JSON.parse(ev.data)));
  es.addEventListener("voice", (ev) => {
    const v = JSON.parse(ev.data);
    const m = msgs.get(v.id);
    if (m) upsert({ ...m.e, voice: v.url });
    enqueue(v.id, v.url);
  });
  es.addEventListener("heard", (ev) => {
    const h = JSON.parse(ev.data);
    const m = msgs.get(h.id);
    // a piece transcribed: all the words of its message so far, more than before unless nothing of it was understood
    const got = h.text !== (m ? m.e.text : "");
    if (m) upsert({ ...m.e, text: h.text, heard: true });
    trace(`heard id=${h.id} chars=${h.text.length}`);
    // a spoken message stops the reply once it is words: noise uploads too, and is heard as nothing
    if (got) stopReply("utterance");
    conv(got ? "capito" : "non capito", !got);
  });
  // a message's new state, with what changed in its entry (seen, open); or only that (noticed)
  es.addEventListener("status", (ev) => {
    const { id, state, ...more } = JSON.parse(ev.data);
    const m = msgs.get(id);
    if (state === "letto") readAt = performance.now();
    if (m) upsert({ ...m.e, ...more }, state);
    if (!state || state === "risposta") return;
    conv(state === "inviato" && m && m.e.audio && !m.e.heard ? "trascrivo…" : state);
  });
  es.addEventListener("speaking", (ev) => {
    speakers = new Set(JSON.parse(ev.data));
    for (const m of msgs.values()) stamp(m);
  });
  // fills in what came while disconnected; the server is told anew whether its person speaks: this stream knows nothing,
  // and one before it, not yet known dead there, may still say so
  es.onopen = () => { if (st.bad) conv(""); load(); if (perms.open) psync(false); talk.told = null; tellTalk(); };
  es.onerror = async () => {
    if (me.readyState !== EventSource.CLOSED) return conv("riconnessione…", true);
    // closed for good: the server said no, or it is down
    const r = await fetch(at("api/history", a)).catch(() => null);
    if (a !== cur.id) return;  // switched meanwhile: the new agent has its own stream
    if (r && r.status === 401) return unauthorized();  // no use retrying without the key
    conv("collegamento perso", true);
    setTimeout(() => { if (es === me) connect(); }, 5000);
  };
}

// ---- speaking: the host's audio, through the recording context

function enqueue(id, url) {
  if (st.played.has(id)) return;
  st.played.add(id);
  if (!speakOn) return;  // only written, for this person
  if (!st.ctx) return;  // before the first «parla» (or «ascolta») the replies are only shown; in pausa they play too:
  st.queue.push({ id, url: at(url) });  // «pausa» stops what plays then, not the answer to what was just said
  pump();
}

const decode = (buf) => new Promise((ok, ko) => st.ctx.decodeAudioData(buf, ok, (e) => ko(e || new Error("decode"))));

async function pump() {
  if (!st.ctx || st.speaking || !st.queue.length || st.utt) return;  // never over a sentence being said
  // Only on a running context, in front: a source started on a suspended one plays whenever the context
  // runs again, past its guard, where neither barge-in nor «pausa» can stop it. The reply waits in the
  // queue; the context's `running` and the page's return call here again.
  if (document.hidden || st.ctx.state !== "running") return resume();
  st.speaking = true;
  vadReset();
  render();
  const item = st.queue.shift(), { id, url } = item;
  const t0 = performance.now(), me = ++st.playN;
  st.playId = id;
  st.playPeak = -100;
  let done = false, guard = 0, src = null;
  const finish = (how) => {
    if (done) return;
    done = true;
    clearTimeout(guard);
    if (src) try { src.stop(); } catch { /* not started */ }  // a timeout must not leave it playing
    if (me !== st.playN) return trace(`play ${how} (old)`);
    const barged = st.barged;
    st.barged = false;
    trace(`play ${barged ? `stop=${barged}` : how} ms=${Math.round(performance.now() - t0)} peak=${st.playPeak.toFixed(0)} ${audioState()}`);
    st.speaking = false;
    st.playing = null;
    st.playItem = null;
    // its echo may linger; after a barge-in someone is talking, and a reply that never played left no echo
    st.strictUntil = src && !barged ? performance.now() + AFTER_PLAY_MS : 0;
    render();
    setTimeout(() => checkMic("after reply"), AFTER_PLAY_MS);
    pump();
  };
  st.finish = finish;
  try {
    // A fetch can take seconds on a phone's network: meanwhile the detector listens as usual, and a sentence
    // begun then keeps the reply, decoded, waiting for its end.
    let buf = item.buf;
    if (!buf) {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      buf = await decode(await r.arrayBuffer());
    }
    if (done) return;  // stopped meanwhile (stopReply)
    if (me !== st.playN) return finish("dropped");  // «pausa» meanwhile: playN moved on
    if (st.utt || document.hidden || st.ctx.state !== "running") { st.queue.unshift({ id, url, buf }); return finish("wait"); }
    src = st.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(st.ctx.destination);
    src.onended = () => finish("end");
    // a context that stops running never ends the source: give up a little after its length
    guard = setTimeout(() => finish("timeout"), buf.duration * 1000 + 3000);
    st.playing = src;
    st.playItem = { id, url, buf };  // put back whole if the page goes to the background (holdReply)
    pauseMedia();
    trace(`play start s=${buf.duration.toFixed(1)} fetch=${Math.round(performance.now() - t0)} ${audioState()}`);
    src.start();
    st.playAt = st.ctx.currentTime;
    const pm = msgs.get(id);
    if (pm && pm.cut) { pm.cut = false; stamp(pm); }  // «interrotta» before, heard again from the start («ascolta»)
  } catch (err) {
    trace(`play error ${err.name || ""} ${err.message || ""}`);
    conv(`voce non riprodotta: ${err.message || err.name}`, true);  // the text is there, listening goes on
    finish("error");
  }
}

// The page goes to the background in «pausa» with a reply playing: it goes back to the head of the queue, whole, and
// plays again on the return (the context is suspended meanwhile, see the visibility handler). One still on its way
// goes back by itself once fetched (`play wait`).
function holdReply() {
  if (!st.playing || !st.playItem) return;
  st.queue.unshift(st.playItem);
  st.finish("hidden");
}

// A new message from the page stops the reply at once, playing or on its way, and the rest of the queue with it
// (the talk moved on); a reply that played keeps its text, marked. why: barge (talked over it), typed, file,
// utterance (one heard as words, barge-in or not), switch (another agent in front), replay («ascolta»: the queue is
// kept, `keep`, its head the reply asked for). Replies that come after it play as usual.
function stopReply(why, keep = false) {
  if (!keep) {
    if (st.queue.length) trace(`queue dropped ${why} n=${st.queue.length}`);
    st.queue = [];
  }
  if (!st.speaking) return;
  if (st.playing) {
    const m = msgs.get(st.playId);
    if (m) { m.cut = true; stamp(m); }
  }
  st.barged = why;
  st.finish(why);
}

// «ascolta», in a reply's menu: its voice once more, on demand, whether it came with the speaker off or was heard already.
// It plays as any reply plays (pump: in front only, never over a sentence being said, the music paused), at the head of
// the queue: what plays now stops for it, the replies waiting behind stay and follow it. The context is made, or resumed,
// inside the tap, as iOS wants. The voice is the server's, api/replay/<id>: the one kept, or one the host makes now (the
// reply's own voices) and keeps, so that a second tap is instant; while it is being made the server answers 202 and the
// page asks again. Nothing else changes: the speaker's choice (off, the next replies stay written only), the others.
let replayN = 0;  // the latest «ascolta»: the voice of an earlier one, still on its way, is dropped
async function ascolta(m) {
  closeMenu("done");
  const id = m.e.id, a = cur.id, n = ++replayN, t0 = performance.now();
  if (!AC) return conv("questo browser non riproduce l'audio", true);
  audioCtx();
  // the microphone closed: the loudspeaker, as in «pausa»; open, the session records and plays already
  if (!st.on) try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch { /* older iOS */ }
  resume();
  // its voice is being fetched already: a tap that cut it would only start the same download again, from zero
  if (st.speaking && !st.playing && st.playId === id) return trace(`replay id=${id} on its way`);
  st.played.add(id);  // its live voice, if still on its way, plays no second time
  let made = false;  // the server made it while this tap waited (cached=0)
  for (;;) {
    const r = await fetch(at(`api/replay/${id}`, a), { method: "POST" }).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : {};
    if (n !== replayN || a !== cur.id) return trace(`replay id=${id} drop`);
    if (r && r.status === 202) { made = true; conv("preparo la voce…"); continue; }
    if (!r || !r.ok) {
      if (r && r.status === 401) return unauthorized();
      trace(`replay id=${id} fail status=${r ? r.status : 0} ms=${Math.round(performance.now() - t0)}`);
      return conv(`voce non pronta: ${j.error || (r ? `HTTP ${r.status}` : "rete")}`, true);
    }
    trace(`replay id=${id} cached=${j.cached && !made ? 1 : 0} ms=${Math.round(performance.now() - t0)} bytes=${j.bytes}`);
    if (made) conv("");
    st.queue = st.queue.filter((q) => q.id !== id);
    st.queue.unshift({ id, url: at(j.url, a) });
    return st.speaking ? stopReply("replay", true) : pump();
  }
}

// Someone talks over the reply. The utterance goes on as an ordinary one.
function bargeIn(db, u) {
  trace(`barge-in at s=${(st.ctx.currentTime - st.playAt).toFixed(1)} db=${db.toFixed(0)} ` +
        `speech=${Math.round(u.speech)} peak=${st.playPeak.toFixed(0)}`);
  stopReply("barge");
  talking();
}

// ---- listening

function vadReset() {
  st.pre = []; st.preMs = 0; st.overMs = 0; st.more = null;
  if (st.utt) { trace(`utt cut ms=${Math.round(st.utt.ms)}`); st.utt = null; render(); }
  talking();
}

// The server knows while this page hears its person speak to the agent in front (api/speaking): a sentence open (one
// over a reply, once it stopped it), the quiet after one cut at its cap (st.more), an upload on its way. Meanwhile the
// watcher hands the session nothing of what that person said, then all of it as one message. It is kept there by this
// page's event stream (PAGE), whose end ends it: every stream that opens is told again (connect: told null), and what
// did not get there is sent again while the stream lives.
const PAGE = Math.random().toString(16).slice(2, 10).padEnd(8, "0");
const talk = { want: false, told: false, ups: 0, busy: false };
function talking() {
  talk.want = Boolean((st.utt && !st.utt.barge) || st.more !== null || talk.ups);
  tellTalk();
  showSaying();
}
async function tellTalk() {
  if (talk.busy) return;
  talk.busy = true;
  while (talk.want !== talk.told && es && es.readyState !== EventSource.CLOSED) {
    const on = talk.want, to = es;
    const r = await fetch(at("api/speaking"), { method: "POST", headers: { "Content-Type": "application/json" },
                                                body: JSON.stringify({ on, p: PAGE }) }).catch(() => null);
    if (to !== es) continue;  // another stream since: that one starts from nothing
    if (r && r.ok) talk.told = on;
    else if (r && r.status < 500) break;  // no stream of this page there yet (its opening tells again), or an older server
    else await new Promise((f) => setTimeout(f, 1000));
  }
  talk.busy = false;
}

// x: the samples; v: RNNoise's voice probability for each, when the microphone goes through it
function frame(x, v, rate) {
  const fms = (x.length / rate) * 1000;
  let sum = 0, voiced = 0;
  for (let i = 0; i < x.length; i++) sum += x[i] * x[i];
  if (v) for (let i = 0; i < v.length; i++) voiced += v[i] > VOICED_P;
  x.voiced = (voiced / rate) * 1000;  // ms, summed over an utterance's chunks when it is sent
  const db = Math.max(-100, 10 * Math.log10(sum / x.length + 1e-12));
  st.frames++;
  if (!st.live && st.stream) { st.live = true; trace("live"); showAir(); render(); }
  st.peak = Math.max(st.peak, db);
  // -70 dB empty, 0 dB (a shout into the phone) 88%: normal speech, peaking -12..-6 on the iPhone, sits at 70-80%
  $("meter").style.width = `${Math.max(0, Math.min(100, ((db + 70) / 80) * 100))}%`;
  if (!st.on || st.muted) {
    if (st.pre.length || st.utt || st.more !== null) vadReset();
    return;
  }
  if (st.floor === null) st.floor = db;
  const now = performance.now(), playing = Boolean(st.playing);
  const strict = playing || now < st.strictUntil;
  let over;
  if (strict) {  // a reply plays, or just did: its own echo must not count
    over = db > PLAY_MIN_DB;
    if (!st.utt && playing) st.playPeak = Math.max(st.playPeak, db);
  } else {
    over = db > Math.max(st.floor + (st.rnn ? RNN_OVER_DB : OVER_DB), MIN_DB);
  }
  if (!st.utt) {
    if (!strict) st.floor += (db - st.floor) * (db < st.floor ? 0.3 : 0.02);
    st.pre.push(x);
    st.preMs += fms;
    while (st.preMs - fms > PREROLL_MS + START_MS) st.preMs -= (st.pre.shift().length / rate) * 1000;
    st.overMs = over ? st.overMs + fms : 0;
    // cut at its cap, the sentence went on: its person speaks until the quiet since adds up to END_MS, as it ends one
    if (st.more !== null && !over && (st.more += fms) >= END_MS) { st.more = null; talking(); }
    if (st.overMs >= START_MS) {
      st.utt = { chunks: st.pre, ms: st.preMs, speech: st.overMs, under: 0, t0: now, barge: playing };
      st.pre = []; st.preMs = 0; st.overMs = 0; st.more = null;
      trace(`utt start floor=${st.floor.toFixed(0)} db=${db.toFixed(0)}` + (strict ? ` strict play=${playing ? 1 : 0}` : ""));
      render();
      talking();
    }
    return;
  }
  const u = st.utt;
  u.chunks.push(x);
  u.ms += fms;
  if (over) { u.under = 0; u.speech += fms; } else u.under += fms;
  if (u.barge && !st.playing) {  // the reply ended by itself: an ordinary utterance now, but only the
    u.barge = false;               // speech from here on counts (what came before may be the reply's echo)
    u.speech = 0;
    talking();
  }
  if (u.barge) {  // over a reply: speech, steady, or nothing
    if (u.under >= BARGE_GAP_MS) {
      trace(`barge drop speech=${Math.round(u.speech)} db=${db.toFixed(0)}`);
      st.utt = null;
      return render();
    }
    if (u.speech >= BARGE_MS) { u.barge = false; bargeIn(db, u); }
    return;
  }
  if (u.under >= END_MS || u.ms >= MAX_MS) {
    st.utt = null;
    if (u.under < END_MS) st.more = u.under;  // cut while it went on
    render();
    uttSend(u, rate, u.ms >= MAX_MS ? "cap" : "end");
    pump();
    talking();
  }
}

// An utterance that is over goes to the server, unless it was too little speech to be anything.
function uttSend(u, rate, why) {
  if (u.speech < MIN_SPEECH_MS) return trace(`utt drop ms=${Math.round(u.ms)} speech=${Math.round(u.speech)}`);
  const wav = toWav(u.chunks, rate);
  // how much of it was speech, for the host: whisper makes up stock phrases on noise («Thank you.»)
  const voiced = u.chunks.reduce((a, c) => a + c.voiced, 0);
  const re = takeReply();  // a reply bar over the box: the sentence said answers that message
  const q = `speech=${Math.round(u.speech)}${st.rnn ? `&voiced=${Math.round(voiced)}` : ""}${re ? `&re=${re}` : ""}`
    + (st.more !== null ? `&more=1&p=${PAGE}` : "");  // the server takes its person for still speaking, with the file
  trace(`utt ${why} ms=${Math.round(u.ms)} ${q.replace("&", " ")} bytes=${wav.size}`);
  sendAudio(wav, Math.round(u.ms), q);
}

// Mono float chunks at `rate` → 16-bit WAV at RATE, each output sample the mean of the input samples it
// covers (a box filter: enough against aliasing for speech).
function toWav(chunks, rate) {
  const n = chunks.reduce((a, c) => a + c.length, 0);
  const x = new Float32Array(n);
  let o = 0;
  for (const c of chunks) { x.set(c, o); o += c.length; }
  const ratio = rate / RATE;
  const m = Math.floor(n / ratio);
  const v = new DataView(new ArrayBuffer(44 + m * 2));
  const str = (at, s) => { for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i)); };
  str(0, "RIFF"); v.setUint32(4, 36 + m * 2, true); str(8, "WAVE");
  str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, "data"); v.setUint32(40, m * 2, true);
  for (let i = 0; i < m; i++) {
    const a = Math.floor(i * ratio), b = Math.min(n, Math.max(a + 1, Math.floor((i + 1) * ratio)));
    let s = 0;
    for (let j = a; j < b; j++) s += x[j];
    const y = Math.max(-1, Math.min(1, s / (b - a)));
    v.setInt16(44 + i * 2, y < 0 ? y * 0x8000 : y * 0x7fff, true);
  }
  return new Blob([v.buffer], { type: "audio/wav" });
}

async function openMic() {
  if (st.stream) return;
  try {
    const s = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    const rnn = await (st.rnnNode ||= rnnoise(st.ctx));
    if (!st.on || st.stream) { s.getTracks().forEach((t) => t.stop()); return; }  // paused meanwhile
    const track = s.getAudioTracks()[0];
    for (const e of ["mute", "unmute", "ended"]) {
      track.addEventListener(e, () => {
        trace(`track ${e}${st.stream === s ? "" : " (old)"} speaking=${st.speaking ? 1 : 0}`);
        if (st.stream !== s) return;
        if (e === "ended") checkMic("ended");
        if (e === "mute") setTimeout(() => checkMic("still mute"), REOPEN_AFTER_MS);
      });
    }
    const src = st.ctx.createMediaStreamSource(s);
    const proc = st.ctx.createScriptProcessor(FRAME, 2, 1);  // channel 1: RNNoise's voice probability
    const rate = st.ctx.sampleRate;
    proc.onaudioprocess = (ev) => frame(new Float32Array(ev.inputBuffer.getChannelData(0)),
                                        rnn && ev.inputBuffer.getChannelData(1), rate);
    if (rnn) { src.connect(rnn); rnn.connect(proc); } else src.connect(proc);
    proc.connect(st.sink);
    st.stream = s;
    st.nodes = rnn ? [src, proc, rnn] : [src, proc];
    st.rnn = Boolean(rnn);
    st.floor = null;
    const t = track.getSettings ? track.getSettings() : {};
    trace(`mic open rate=${rate} track=${t.sampleRate ?? "-"} ec=${t.echoCancellation ?? "-"} ` +
          `ns=${t.noiseSuppression ?? "-"} agc=${t.autoGainControl ?? "-"} ctx=${st.ctx.state} ` +
          `session=${navigator.audioSession ? navigator.audioSession.type : "-"} muted=${track.muted} rnn=${st.rnn ? 1 : 0}`);
    if (st.ctx.state !== "running") resume();
    render();
  } catch (err) {
    setOn(false, `mic error ${err.name}:`);
    conv(`microfono: ${err.name}`, true);
  }
}

// The RNNoise node (rnnoise.js), on a 48 kHz context only; null, said in the trace, where it can't run: no
// AudioWorklet, no WebAssembly in it, another rate (tried again at the next microphone). It lives as long as
// the context; each microphone is connected to it in turn.
async function rnnoise(ctx) {
  try {
    if (ctx.sampleRate !== 48000) throw new Error(`rate ${ctx.sampleRate}`);
    const simd = WebAssembly.validate(SIMD);
    const [, wasm] = await Promise.all([ctx.audioWorklet.addModule("rnnoise.js"),
      fetch(`rnnoise/rnnoise${simd ? "_simd" : ""}.wasm`).then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.arrayBuffer();
      })]);
    const node = new AudioWorkletNode(ctx, "rnnoise", { outputChannelCount: [2], processorOptions: { wasm } });
    const ready = await new Promise((ok, ko) => {
      node.port.onmessage = (ev) => (ev.data.error ? ko(new Error(ev.data.error)) : ok(ev.data));
      setTimeout(() => ko(new Error("no answer")), 3000);  // never the microphone held up for it
    });
    node.port.onmessage = (ev) => { st.rnnCost = ev.data; };
    trace(`rnn ready simd=${simd ? 1 : 0} clock=${ready.clock}`);
    return node;
  } catch (err) {
    trace(`rnn off: ${err.name} ${err.message}`);
    st.rnnNode = null;
    return null;
  }
}

// Never in the background: iOS refuses it there (InvalidStateError), and after such a refusal the next
// «parla» got a context that said running but gave the microphone no frames until a «pausa» and «parla».
function resume() {
  if (document.hidden) return;
  st.ctx.resume().then(() => trace(`ctx resume: ${st.ctx.state}`), (err) => trace(`ctx resume ${err.name}`));
}

function micState() {
  const t = st.stream && st.stream.getAudioTracks()[0];
  return !t ? "none" : t.readyState === "ended" ? "ended" : t.muted ? "mute" : "live";
}
// iOS's audio session as the page sees it (inactive, active, interrupted); "-" where the browser has none
function sessionState() {
  try { return (navigator.audioSession && navigator.audioSession.state) || "-"; } catch { return "-"; }
}
const ctxClock = () => (st.ctx ? st.ctx.currentTime.toFixed(1) : "-");
// for the play lines: the context and its clock (a clock standing still renders nothing), the microphone, «muto» (it
// keeps the play's peak at -100), the session
const audioState = () => `ctx=${st.ctx ? st.ctx.state : "-"} clock=${ctxClock()} mic=${micState()} muted=${st.muted ? 1 : 0} as=${sessionState()}`;

// A microphone that went mute or ended is opened again, outside a tap: once the permission is given, iOS
// allows it. Not while a reply plays (checked again after it), and at most every 3 s.
function checkMic(why, force = false) {
  if (!st.on || st.speaking || !st.stream) return;
  if (!force && micState() === "live") return;
  if (performance.now() - st.reopened < 3000) return;
  st.reopened = performance.now();
  trace(`mic reopen: ${why} (${micState()})`);
  closeMic();
  openMic();
}

function closeMic() {
  if (st.nodes) { for (const n of st.nodes) n.disconnect(); st.nodes = null; }
  if (st.stream) { st.stream.getTracks().forEach((t) => t.stop()); st.stream = null; trace("mic close"); }
  st.rnn = false;
  st.live = false;
  showAir();
  vadReset();
}

// The «ON AIR» sign, by the microphone's state and nothing else: off air unlit; on air, its red frame alone (.wait)
// from the tap until the first frame of audio, then lit (.on); unlit again whenever the audio stops (the microphone
// closed or reopened, the context interrupted). Opening takes ~0.8 s on an iPhone (trace: tap → «mic open»).
function showAir() {
  $("toggle").classList.toggle("wait", st.on && !st.live);
  $("toggle").classList.toggle("on", st.on && st.live);
}

setInterval(() => {
  if (!st.on) return;
  // clock: the context's own time; if it stands still between two lines the context does not render at all
  // rnn=<mean>/<max>: ms RNNoise took per 10 ms frame in the last 5 s, on this device
  const c = st.rnn && st.rnnCost;
  trace(`lvl floor=${st.floor === null ? "-" : st.floor.toFixed(0)} peak=${st.peak.toFixed(0)} ` +
        `frames=${st.frames} ctx=${st.ctx ? st.ctx.state : "-"} clock=${st.ctx ? st.ctx.currentTime.toFixed(1) : "-"} ` +
        `mic=${micState()} play=${st.speaking ? 1 : 0} rnn=${c ? `${c.mean.toFixed(2)}/${c.max.toFixed(2)}` : st.rnn ? "on" : "off"}`);
  if (st.stream && !st.frames) conv("il microfono non manda niente: pausa e parla", true);
  st.silent = st.stream && st.frames && st.peak <= -99 && !st.speaking ? st.silent + 1 : 0;
  if (st.silent >= 2) { st.silent = 0; checkMic("only zeros", true); }
  st.frames = 0;
  st.peak = -100;
}, LEVEL_EVERY_MS);

async function wakeLock() {
  try {
    if ("wakeLock" in navigator && !st.wake) {
      st.wake = await navigator.wakeLock.request("screen");
      st.wake.addEventListener("release", () => { st.wake = null; });
    }
  } catch { /* not granted: the screen may lock, and iOS then closes the microphone */ }
}

// The one context, that records and plays, made inside the first tap that needs it («parla», «ascolta»): iOS lets a page
// start audio only from one.
function audioCtx() {
  if (st.ctx) return;
  try { st.ctx = new AC({ sampleRate: 48000 }); } catch { st.ctx = new AC(); }  // an older one takes no rate
  st.sink = st.ctx.createGain();
  st.sink.gain.value = 0;
  st.sink.connect(st.ctx.destination);
  // iOS interrupts a context (the microphone opening, a call): no frames until it runs again
  st.ctx.onstatechange = () => {
    trace(`ctx ${st.ctx.state}`);
    if (st.ctx.state !== "running" && st.live) { st.live = false; showAir(); render(); }  // lit again by a frame
    if (st.ctx.state === "running") pump();  // a reply that waited for it
    else if (st.on) resume();
  };
}

// Everything here runs inside the tap: iOS lets a page start audio, and speak, only from one.
function setOn(on, why = "tap") {
  trace(`${why} ${on ? "parla" : "pausa"}`);
  st.on = on;
  // the button's words follow the tap (a screen reader); its light follows the microphone's audio (showAir)
  showAir();
  room("mic");
  $("toggle").setAttribute("aria-pressed", on);
  $("toggle").setAttribute("aria-label", on ? "in onda: tocca per la pausa" : "in pausa: tocca per parlare");
  if (on) {
    if (!AC || !navigator.mediaDevices) {
      setOn(false, "no audio:");
      return conv("questo browser non registra: scrivi", true);
    }
    audioCtx();
    // one session that records and plays (iOS 17+); the microphone would make it so anyway
    try { if (navigator.audioSession) navigator.audioSession.type = "play-and-record"; } catch { /* older iOS */ }
    st.frames = 0;  // the first level line counts this microphone only, not what came before «pausa»
    st.peak = -100;
    pauseMedia();  // the microphone must not hear the music or a video, and send it as messages
    resume();
    wakeLock();
    openMic();
  } else {
    // «pausa» ends the sentence being said, it does not throw it away (one over a reply may be its echo)
    const u = st.utt;
    st.utt = null;
    if (u && !u.barge) uttSend(u, st.ctx.sampleRate, "pausa");
    st.queue = [];
    if (st.playing) try { st.playing.stop(); } catch { /* not started */ }
    st.playN++;
    st.speaking = false;
    st.playing = null;
    closeMic();
    // with the microphone closed a play-and-record session plays from the earpiece (iOS): the answers that
    // still play in pausa go to the loudspeaker
    try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch { /* older iOS */ }
    if (st.ctx) st.ctx.suspend().catch(() => {});
    if (st.wake) st.wake.release().catch(() => {});
  }
  showMute();  // «muto» follows the sign; it renders
}

// ---- wiring

// ---- the session: context fill, model, busy, subagents; switching its model; clearing it

// "claude-opus-5-5" → "Opus 5.5"
function modelName(id) {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(id);
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ""}` : id.replace(/^claude-/, "");
}

// The context in tokens, whatever the window: what counts is its size (past 300k a session is in trouble).
const CTX_FULL = 400000, CTX_WARN = 200000, CTX_BAD = 300000;
const ktok = (n) => `${Math.round(n / 1000)}k`;

let sess = null;  // the last state from the watcher
const models = () => (sess && Array.isArray(sess.models) ? sess.models : []);  // none from an older watcher

function showState(s) {
  sess = s;
  sessAt = performance.now();
  const bar = $("ctxbar");
  bar.style.width = `${Math.min(100, (100 * s.used) / CTX_FULL)}%`;  // full at CTX_FULL, past the red line
  bar.classList.toggle("warn", s.used >= CTX_WARN && s.used <= CTX_BAD);
  bar.classList.toggle("full", s.used > CTX_BAD);
  $("ctx").title = `contesto ${ktok(s.used)} token`;
  $("pct").textContent = ktok(s.used);
  $("session").hidden = false;
  glyphs($("busy"), counts(s));
  showBudget(s.budget);
  showWatchd(s.watchd);
  showHalt(s.stopped);
  showTyping();
  // the agents' list shows the state of the one in front: its glyphs, its model
  if (pop === "state" || pop === "agents" || (pop === "watchd" && s.watchd)) openPop(pop);
}

// The subscription's budget, for an agent that has it (claude-tgbot's usage.py, through the watcher): ⚠ left of the
// context bar when the verdict is at risk (yellow), over or the tokens gone (red); under the context bar, a
// bar of today's spend against today's budget, or of the week's percent against its line when today is not known
// (an older watcher sends neither), and under it, thinner, the 5-hour session's, on a plan that has one and until its
// reset. Each bar in its own level's colour. All dim when the newest sample is older than BUDGET_OLD s.
const BUDGET_OLD = 1800;
const budgetTone = (level) => (!level ? "" : level === 1 ? "risk" : "over");
function showBudget(b) {
  const tone = budgetTone(b && b.level);
  const old = Boolean(b) && Date.now() / 1000 - b.at > BUDGET_OLD;
  const [part, n, of] = b && b.today ? ["oggi", b.today.spent, b.today.budget]
    : b && b.week ? ["settimana", b.week.pct, b.week.line] : [];
  $("warn").hidden = !tone;
  $("warn").className = `${tone}${old ? " old" : ""}`;
  $("day").hidden = !part;
  $("day").classList.toggle("old", old);
  if (!part) return;
  $("daybar").style.width = `${of > 0 ? Math.min(100, Math.max(0, (100 * n) / of)) : 100}%`;
  $("daybar").className = b.week && b.week.level !== undefined ? budgetTone(b.week.level) : tone;  // an older usage.py: the verdict's
  const s = b.session && (b.session.reset === null || b.session.reset > Date.now() / 1000) ? b.session : null;
  $("ses").hidden = !s;
  $("sesbar").style.width = `${s ? Math.min(100, Math.max(0, s.pct)) : 0}%`;
  $("sesbar").className = budgetTone(s && s.level);
  $("daypct").textContent = `${Math.round(n)}/${Math.round(of)}%`;
  $("day").title = `${part} ${Math.round(n)}% su ${Math.round(of)}%${s ? `, sessione 5h ${Math.round(s.pct)}%` : ""}`;
  $("day").setAttribute("aria-label", $("day").title);
}

// An agent's state, the same glyphs everywhere (the header, the agents list, the panel). The session: a big ✨ while it
// works, else a big ⏳ with the count of the background work it waits on (commands, Monitors, background agents), else
// 💤. Its subagents, smaller: ✨ with how many work, ⏳ with how many wait on background work of their own. g: {busy,
// bg, subs, wait}, counts. Returns `el`.
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
function glyphs(el, g) {
  // the glyph moves (its <i>, alone), its count does not: what follows never shifts
  const one = (glyph, cls, n) => {
    const sp = Object.assign(document.createElement("span"), { className: cls });
    sp.append(Object.assign(document.createElement("i"), { textContent: glyph }));
    if (n) sp.append(Object.assign(document.createElement("b"), { textContent: n }));
    return sp;
  };
  const parts = [], words = [];
  if (g.busy) { parts.push(one("✨", "spark")); words.push("al lavoro"); }
  else if (g.bg) { parts.push(one("⏳", "hour", g.bg)); words.push(`in attesa di ${plural(g.bg, "job", "job")} in background`); }
  if (g.subs) { parts.push(one("✨", "spark small", g.subs)); words.push(`${plural(g.subs, "subagente", "subagenti")} al lavoro`); }
  if (g.wait) { parts.push(one("⏳", "hour small", g.wait)); words.push(`${plural(g.wait, "subagente", "subagenti")} in attesa del background`); }
  if (!parts.length) { parts.push(one("💤", "zz")); words.push("in attesa"); }
  el.className = "busy";
  el.replaceChildren(...parts);
  el.hidden = false;
  el.title = words.join(", ");
  el.setAttribute("aria-label", el.title);
  return el;
}
// a state's counts: subagents that work, and that wait (their turn ended) on background work
// (cut: the ones the watcher had no room for in the state)
const counts = (s) => ({ busy: Boolean(s.busy), bg: s.bg || 0, subs: (s.subs || []).filter((a) => !a.wait).length + (s.cut ? s.cut.subs : 0),
                         wait: (s.subs || []).filter((a) => a.wait && a.bg).length + (s.cut ? s.cut.wait : 0) });

// "1m" from an epoch in seconds: the host's clock, the phone's, both kept by NTP
// "13:20", the phone's own time, from an epoch in seconds
const hhmm = (t) => new Date(t * 1000).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
function ago(t) {
  const s = Math.max(0, Math.round(Date.now() / 1000 - t));
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}
function para(text, dim) {
  const p = document.createElement("p");
  p.textContent = text;
  if (dim) p.className = "dim";
  return p;
}

// #pop, under the header: the state (a tap on the bar or the glyphs), the agents (a tap on the name), the models to switch
// the agent in front to (a tap on its model, in the agents' list, when it has a list), the watches. A tap anywhere else
// closes it. Open on the state, it follows the clock and every new state.
// It is never taller than the room it has (sizePop): longer, it scrolls in itself.
let pop = null, popTick = null, popHeld = false, popTouch = false;
function openPop(kind) {
  // the watches' panel has things to tap: drawn again under a finger, the tap would land on what is gone. No panel is
  // drawn again under a finger that touches it: a drag scrolling it would lose its node (the touch's target, gone from the
  // page, is in no panel for the drag guard, which then stops the scroll)
  if (kind === pop && ((kind === "watchd" && popHeld) || popTouch)) return;
  pop = kind;
  $("pop").replaceChildren(...(kind === "state" ? stateLines() : kind === "agents" ? agentChoice()
    : kind === "watchd" ? watchdLines() : modelChoice()));
  $("pop").className = kind;
  $("pop").hidden = false;
  sizePop();
  clearInterval(popTick);
  if (kind === "state" || kind === "watchd") popTick = setInterval(() => openPop(kind), 1000);
}
// The panel's room: from its top, under the header, down to the bottom of the body's content, the app's bottom less its
// bottom padding (the app ends at the keyboard's top when it is up: fit). Measured again at each drawing and each fit.
function sizePop() {
  const p = $("pop");
  if (p.hidden) return;
  const body = document.body, bottom = body.getBoundingClientRect().bottom - (parseFloat(getComputedStyle(body).paddingBottom) || 0);
  p.style.maxHeight = `${Math.max(0, Math.floor(bottom - p.getBoundingClientRect().top))}px`;
}
window.addEventListener("resize", sizePop);
$("pop").addEventListener("pointerdown", () => { popHeld = true; });
// let go after the click that follows (or wherever the finger or the mouse went)
document.addEventListener("pointerup", () => setTimeout(() => { popHeld = false; }, 0));
document.addEventListener("pointercancel", () => { popHeld = false; });
// a finger on the panel, from its touchstart to its end: iOS cancels the pointer once the drag becomes a scroll, so
// popHeld is gone by then, and the touch is what lasts
$("pop").addEventListener("touchstart", () => { popTouch = true; }, { passive: true });
for (const t of ["touchend", "touchcancel"]) document.addEventListener(t, (ev) => { if (!ev.touches.length) popTouch = false; }, { passive: true });
const redraw = () => { popHeld = false; openPop(pop); };  // a tap's own change, drawn at once
function closePop() { pop = null; $("pop").hidden = true; clearInterval(popTick); }
const togglePop = (kind) => (pop === kind ? closePop() : openPop(kind));

// The state, in blocks: the status, whole (the microphone, what last happened to the conversation: red when it went
// wrong), before the session's state is known too; what the session does (the verb of Claude Code's spinner, read from
// its pane, and its activity as each subagent's), its context (a dot in the bar's colour), its subagents (one block
// each, running then finished), the subscription's budget.
function stateLines() {
  const s = sess, out = [para(`${MIC[micWord()]} ${statusText()}`)];
  if (st.bad) out[0].className = "bad";
  if (s) out.push(...sessionLines(s));
  if (isAdmin()) {  // the session's permissions: an admin's page only
    const box = document.createElement("section");
    box.append(pbtn("permessi della sessione", openSettings, "perm"));
    out.push(box);
  }
  return out;
}
function sessionLines(s) {
  const out = [], own = document.createElement("section");
  // the session's own state only, its glyph the header's: its subagents are in their block below
  const busy = Boolean(s.work || s.busy);
  const first = para([busy ? " lavorando" : " in attesa", busy && s.work && s.work.what, busy && s.work && `da ${ago(s.work.since)}`]
    .filter(Boolean).join(" · "));
  first.prepend(glyphs(document.createElement("span"), { busy, bg: s.bg || 0 }));
  const dot = s.used > CTX_BAD ? "🔴" : s.used >= CTX_WARN ? "🟠" : "🟢";
  own.append(first, ...actLines(s, busy).map((l) => para(l, true)), para(`${dot} contesto ${ktok(s.used)} token · ${modelName(s.model)}`));
  out.push(own);
  // the subagents the session launched itself, then each workflow's (flow, the run's id), in a block under its name
  const subs = s.subs || [], done = (s.done || []).filter((d) => Date.now() / 1000 - d.at < 600);
  const plain = (l) => l.filter((a) => !a.flow);
  if (plain(subs).length || plain(done).length) out.push(subsBlock("subagenti", plain(subs), plain(done), plain(done).length));
  for (const f of s.flows || []) {
    const of = (l) => l.filter((a) => a.flow === f.id);
    if (of(subs).length || of(done).length) out.push(subsBlock(`workflow ${f.name}`, of(subs), of(done), f.ended));
  }
  if (s.cut) {
    const { subs: n, wait, done: ended } = s.cut;
    out.push(para(`altri subagenti: ${[n && `${n} al lavoro`, wait && `${wait} in attesa`, ended && `${ended} ${ended === 1 ? "finito" : "finiti"}`]
      .filter(Boolean).join(", ")}`, true));
  }
  if (s.budget) out.push(budgetBlock(s.budget));
  return out;
}
// Some subagents in one block: its title with how many work, wait and ended, then one block each, running then finished
// (`ended` counts them all: a workflow's, those that finished longer ago too).
function subsBlock(title, subs, done, ended) {
  const box = document.createElement("section"), c = counts({ subs }), idle = subs.filter((a) => a.wait && !a.bg).length;
  box.append(para(`${title}: ${[c.subs && `${c.subs} al lavoro`, c.wait && `${c.wait} in attesa del background`,
                                idle && `${idle} ${idle === 1 ? "fermo" : "fermi"}`,
                                ended && `${ended} ${ended === 1 ? "finito" : "finiti"}`].filter(Boolean).join(", ")}`, true));
  for (const a of subs) {
    box.append(subBlock(a.desc, [[a.model, a.phase, `da ${ago(a.start)}`].filter(Boolean).join(" · "), ...actLines(a, !a.wait)], false,
                        glyphs(document.createElement("span"), { busy: !a.wait, bg: a.bg || 0 })));
  }
  for (const a of done) box.append(subBlock(a.desc, `finito ${ago(a.at)} fa`, true));
  return box;
}
// What an agent does, the session and each subagent alike (the watcher's activity), a line each: its last tool call, a
// past one with the time it was made, unless it still runs (no result for it yet: the current one, since when); the
// background work it waits on (`working`: what runs there while it works), by name: the watcher names the oldest
// three, `bg` counts them all.
function actLines(x, working) {
  const out = [];
  if (x.tool) out.push(x.run ? `in corso: ${x.tool}${x.tat ? ` da ${ago(x.tat)}` : ""}` : `ultimo: ${x.tool}${x.tat ? ` ${hhmm(x.tat)}` : ""}`);
  if (x.bg) {
    const named = x.waits || [], more = x.bg - named.length;
    out.push(`${working ? "in background" : "in attesa"}: ${[...named, more > 0 && plural(more, "altro", "altri")].filter(Boolean).join(" · ")}`);
  }
  return out;
}
// what: a line, or several
function subBlock(desc, what, done, glyph) {
  const d = document.createElement("div");
  d.className = done ? "sub done" : "sub";
  const p = para(desc, done);
  if (glyph) p.prepend(glyph, " ");
  d.append(p, ...[what].flat().map((w) => para(w, true)));
  return d;
}

// The subscription's budget, as claude-tgbot's /bolletta words it, from its newest sample (every 10 min): its lines,
// the week's first, then today's, then the 5-hour session's, the warning, Anthropic's status. The week's line and the
// session's give way to their windows drawn (from usage.py): the numbers over the chart, the reset under it.
function budgetBlock(b) {
  const box = document.createElement("section"), now = Date.now() / 1000, s = b.session, drawn = [];
  const key = (name, pct, line) => {
    const p = document.createElement("p");
    p.className = "key";
    const k = (cls) => { const i = document.createElement("i"); i.className = `k ${cls}`; return i; };
    p.append(k("spent"), `${name} ${Math.round(pct)}% · `, k("ceil"), `linea ${Math.round(line)}%`);
    return p;
  };
  if (b.chart) {
    drawn[0] = [b.week ? key("settimana", b.week.pct, b.week.line) : para(b.lines[0]),
                weekChart(b.chart, b.at), para(`reset ${resetWhen(b.chart.reset)}`, true)];
  }
  if (s && s.points && s.reset > now) {
    drawn[b.today ? 2 : 1] = [key("sessione 5h", s.pct, 100 * (1 - (s.reset - now) / SESSION)),
                              sessionChart(s), para(`reset ${resetWhen(s.reset)}`, true)];
  }
  b.lines.forEach((l, i) => box.append(...(drawn[i] || [para(l)])));
  box.append(para(`bolletta di ${ago(b.at)} fa`, true));
  return box;
}

const DAYS = ["dom", "lun", "mar", "mer", "gio", "ven", "sab"];
const two = (n) => String(n).padStart(2, "0");
// "3g 22h", "5h07m", "12m": how long until an epoch in seconds
function until(t) {
  const left = Math.max(0, Math.floor(t - Date.now() / 1000));
  const g = Math.floor(left / 86400), h = Math.floor((left % 86400) / 3600), m = Math.floor((left % 3600) / 60);
  return g ? `${g}g ${h}h` : h ? `${h}h${two(m)}m` : `${m}m`;
}
// "mer 15:00, tra 3g 22h", on the phone's clock, as usage.py words it
function resetWhen(t) {
  const d = new Date(t * 1000);
  return `${DAYS[d.getDay()]} ${two(d.getHours())}:${two(d.getMinutes())}, tra ${until(t)}`;
}

function svgEl(tag, attrs, parent) {
  const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (parent) parent.append(e);
  return e;
}
const WEEK = 7 * 86400, SESSION = 5 * 3600, CHART_L = 2, CHART_R = 268;
// A window of the subscription drawn, start to end (epochs), 0-100%: spent (solid; pts, {t, p, gap}, oldest first, from 0
// at the start) against its line (dashed; the percent at the start and at the end). gap: nothing was measured since the
// point before (the bridge was down, or had not kept it), a stretch drawn dotted, never as measured. grid: the epochs
// with a line of their own; labels: {t, text} under the chart.
function usageChart({ start, end, line, pts, grid, labels, name }) {
  const W = 300, H = 100, L = CHART_L, R = CHART_R, T = 6, B = 84;
  const x = (t) => (L + ((R - L) * Math.min(1, Math.max(0, (t - start) / (end - start))))).toFixed(1);
  const y = (p) => (B - ((B - T) * Math.min(100, Math.max(0, p))) / 100).toFixed(1);
  const g = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart", role: "img", "aria-label": `${name}: spesa e linea` });
  for (const p of [0, 50, 100]) {
    svgEl("line", { x1: x(start), x2: x(end), y1: y(p), y2: y(p), class: "grid" }, g);
    svgEl("text", { x: R + 4, y: Number(y(p)) + 3, class: "lab" }, g).textContent = p ? `${p}%` : "0";
  }
  for (const t of grid) svgEl("line", { x1: x(t), x2: x(t), y1: y(100), y2: y(0), class: "grid" }, g);
  for (const l of labels) svgEl("text", { x: x(l.t), y: H - 4, class: "lab mid" }, g).textContent = l.text;
  // the line: an anchored one (usage.py's ceiling) may start below 0 mid-week, from where it crosses 0
  let [t0, v0] = [start, line[0]];
  if (v0 < 0 && line[1] > v0) [t0, v0] = [start + ((end - start) * -v0) / (line[1] - v0), 0];
  svgEl("line", { x1: x(t0), y1: y(v0), x2: x(end), y2: y(line[1]), class: "ceil" }, g);
  // spent: runs of measured points, the stretches between them dotted
  const runs = [];
  let prev = { t: start, p: 0 }, run = [prev];
  for (const pt of pts) {
    if (pt.gap) {
      if (run.length > 1) runs.push(run);
      svgEl("line", { x1: x(prev.t), y1: y(prev.p), x2: x(pt.t), y2: y(pt.p), class: "gap" }, g);
      run = [pt];
    } else run.push(pt);
    prev = pt;
  }
  if (run.length > 1) runs.push(run);
  for (const r of runs) {
    const path = r.map((q) => `${x(q.t)},${y(q.p)}`).join(" ");
    svgEl("polygon", { points: `${x(r[0].t)},${y(0)} ${path} ${x(r[r.length - 1].t)},${y(0)}`, class: "area" }, g);
    svgEl("polyline", { points: path, class: "spent" }, g);
  }
  if (pts.length) {  // now: where the window is, and where the line is
    svgEl("circle", { cx: x(prev.t), cy: y(line[0] + ((line[1] - line[0]) * (prev.t - start)) / (end - start)), r: 2.5, class: "dot ceil" }, g);
    svgEl("circle", { cx: x(prev.t), cy: y(prev.p), r: 3, class: "dot spent" }, g);
  }
  return g;
}
// the week: the newest sample of each hour (null for an hour without one), the last at `at`; the phone's midnights
function weekChart(c, at) {
  const start = c.reset - WEEK, pts = [], grid = [], d = new Date(start * 1000);
  let last = -1;
  c.hourly.forEach((p, i) => {
    if (p === null) return;
    pts.push({ t: Math.min(start + (i + 1) * 3600, at), p, gap: i - last > 1 });
    last = i;
  });
  d.setHours(24, 0, 0, 0);  // the first midnight after the start, then one a day (a DST day too)
  for (; d.getTime() / 1000 < c.reset; d.setDate(d.getDate() + 1)) grid.push(d.getTime() / 1000);
  const edges = [start, ...grid, c.reset], labels = [];
  for (let i = 0; i + 1 < edges.length; i++) {
    const [a, b] = [edges[i], edges[i + 1]];
    if (((CHART_R - CHART_L) * (b - a)) / WEEK >= 22) {  // a day's name where it fits: not on the week's first and last few hours
      labels.push({ t: (a + b) / 2, text: DAYS[new Date(a * 1000).getDay()] });
    }
  }
  return usageChart({ start, end: c.reset, line: c.line, pts, grid, labels, name: "la settimana" });
}
// the 5-hour session: its samples, one every 10 minutes ([seconds from its start, percent]); the phone's hours. Its line is
// the even pace, which ends the tokens with the window
function sessionChart(s) {
  const start = s.reset - SESSION, grid = [], d = new Date(start * 1000);
  const pts = s.points.map(([sec, p], i, all) => ({ t: start + sec, p, gap: sec - (i ? all[i - 1][0] : 0) > 900 }));
  d.setMinutes(60, 0, 0);
  for (; d.getTime() / 1000 < s.reset; d.setHours(d.getHours() + 1)) grid.push(d.getTime() / 1000);
  const labels = grid.filter((t) => t - start >= 600).map((t) => ({ t, text: `${new Date(t * 1000).getHours()}:00` }));  // not cut by the edge
  return usageChart({ start, end: s.reset, line: [0, 100], pts, grid, labels, name: "la sessione di 5 ore" });
}

// ---- the session's watches and scheduled tasks (claude-watchd's, through the watcher: the state's `watchd`)

const WATCH_WORD = { up: "attivo", restarting: "riparte", dead: "fermo" };
const WATCH_DOT = { up: "🟢", restarting: "🟡", dead: "🔴" };
// At the header's right end, right of the bars: 👁 the watches over ⏰ the scheduled tasks. A watch not up shows as
// up/all, yellow while it restarts, red once given up. Hidden without them (an older watcher or claude-watchd).
function showWatchd(w) {
  const el = $("wd"), ws = (w && w.watches) || [], tasks = w ? w.tasks.length + (w.more || 0) : 0;
  el.hidden = !ws.length && !tasks;
  if (el.hidden) { if (pop === "watchd") closePop(); return; }
  const up = ws.filter((x) => x.state === "up").length;
  // one over the other, 👁 then ⏰, small text. The icons are the bars' (i.ico, one size). 👁 with VS16 (U+FE0F):
  // U+1F441 alone is text by default, and where a text font has it that font draws it, narrower and in the text's
  // colour; with VS16 it is the emoji, as ⏰, 🧠 and 🧾 are without it
  const item = (icon, text, cls) => {
    const l = Object.assign(document.createElement("span"), { className: cls });
    l.append(Object.assign(document.createElement("i"), { className: "ico", textContent: icon }), `\u202f${text}`);
    return l;
  };
  el.replaceChildren(...[
    ws.length && item("👁\uFE0F", up < ws.length ? `${up}/${ws.length}` : ws.length,
                      ws.some((x) => x.state === "dead") ? "bad" : up < ws.length ? "warn" : ""),
    tasks && item("⏰", tasks, "")].filter(Boolean));
  const down = ws.filter((x) => x.state !== "up").map((x) => `${x.name} ${WATCH_WORD[x.state] || x.state}`);
  el.title = [`${plural(ws.length, "osservato", "osservati")}${down.length ? `: ${down.join(", ")}` : ""}`,
              plural(tasks, "pianificato", "pianificati")].join(", ");
  el.setAttribute("aria-label", el.title);
}

// The panel, two tabs: what is watched (each watch: state and since when, lines handed on, the last one, restarts)
// and what is planned (each task, soonest first: when, label; the start of its prompt, whole on a tap, with its cron).
let wdTab = "watches", wdOpen = null;
function watchdLines() {
  const w = sess.watchd, tasks = w.tasks.length + (w.more || 0);
  const tabs = document.createElement("div");
  tabs.className = "tabs";
  tabs.setAttribute("role", "tablist");
  for (const [k, label] of [["watches", `osservati ${w.watches.length}`], ["tasks", `pianificati ${tasks}`]]) {
    const b = Object.assign(document.createElement("button"), { type: "button", textContent: label });
    b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", String(wdTab === k));
    b.onclick = () => { wdTab = k; redraw(); };
    tabs.append(b);
  }
  const out = [tabs];
  if (wdTab === "watches") {
    for (const x of w.watches) {
      out.push(item(`${WATCH_DOT[x.state] || "⚪"} ${x.name} · ${WATCH_WORD[x.state] || x.state} da ${ago(x.since)}`,
                    [plural(x.lines, "riga", "righe"), x.last && `l'ultima ${ago(x.last)} fa`,
                     x.restarts && plural(x.restarts, "riavvio", "riavvii")].filter(Boolean).join(" · ")));
    }
    if (!w.watches.length) out.push(para("nessuno", true));
    return out;
  }
  for (const t of w.tasks) {
    const open = wdOpen === t.id;
    const d = item(`${t.kind === "cron" ? "🔁" : "⏱"} ${t.next ? nextWhen(t.next) : "mai"}${t.label ? ` · ${t.label}` : ""}`, t.prompt);
    if (!open) d.lastChild.classList.add("clip");
    else d.append(para(`${t.kind === "cron" ? `cron ${t.cron}` : "una volta"} (${t.tz}) · id ${t.id}`, true));
    d.classList.add("task");
    d.setAttribute("role", "button");
    d.setAttribute("aria-expanded", String(open));
    d.onclick = () => { wdOpen = open ? null : t.id; redraw(); };
    out.push(d);
  }
  if (w.more) out.push(para(`e ${plural(w.more, "altro", "altri")} più avanti`, true));
  if (!tasks) out.push(para("niente", true));
  return out;
}
function item(head, what) {
  const d = document.createElement("div");
  d.className = "item";
  d.append(para(head), para(what, true));
  return d;
}
// "oggi 18:00", "domani 09:00", "lun 09:00", "25/12 09:00", "15/6/2027 09:00", then how long: on the phone's clock.
// A one-shot past its time is being handed over (or waits for the session to start): «adesso».
function nextWhen(t) {
  if (t <= Date.now() / 1000) return "adesso";
  const d = new Date(t * 1000), n = new Date(), hm = `${two(d.getHours())}:${two(d.getMinutes())}`;
  const days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(n.getFullYear(), n.getMonth(), n.getDate())) / 864e5);
  const day = days === 0 ? "oggi" : days === 1 ? "domani" : days < 7 ? DAYS[d.getDay()]
    : `${d.getDate()}/${d.getMonth() + 1}${d.getFullYear() === n.getFullYear() ? "" : `/${d.getFullYear()}`}`;
  return `${day} ${hm}, tra ${until(t)}`;
}

function modelChoice() {
  return [para(`ultima risposta: ${modelName(sess.model)}`, true), ...models().map((name) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = name;
    b.onclick = () => setModel(name);
    return b;
  })];
}

// The watcher types `/model <name>` into the session's terminal, only when the session is idle with nothing typed,
// and answers with an event `model`. The model shown (the agents' list, the state panel) is the last reply's: it
// changes with the next one.
async function setModel(name) {
  closePop();
  const r = await fetch(at("api/model"), { method: "POST", headers: { "Content-Type": "application/json" },
                                       body: JSON.stringify({ name }) }).catch(() => null);
  trace(`model ${name} ${r ? r.status : "fail"}`);
  if (r && r.status === 202) conv(`modello ${name} chiesto`);
  else if (r && r.status === 429) conv("modello: già chiesto un momento fa", true);
  else if (r && r.status === 401) unauthorized();
  else conv("modello non chiesto: errore", true);
}
const MODEL_SAYS = {
  busy: "la sessione lavora: riprova quando è in attesa", no_agent: "sessione non trovata nel terminale",
  no_box: "nella sessione c'è un dialogo aperto", typing: "nella casella della sessione c'è del testo: non lo tocco",
  bad_name: "non è nella lista",
};
function modelDone(m) {
  trace(`model ${m.name} ${m.result}`);
  if (m.result === "done") conv(`modello: ${m.line.replace(/^Set model to /, "").replace(/ and saved as .*$/, "")}`);
  else if (m.result === "sent") conv(`modello: /model ${m.name} scritto, nessuna risposta`, true);
  else if (m.result === "failed") conv(`modello: non riesco a scriverlo (${m.line})`, true);
  else conv(`modello ${m.name}: ${MODEL_SAYS[m.result] || m.result}`, true);
}

// ---- the agents: a tap on the name lists those this page's link opens; a tap on another one puts it in front

// seen: agent → the time of its newest reply this person has seen, on any of their pages: the server keeps it (api/read)
// and says what the other pages saw (`read` in api/history's agents, `read` events); an agent whose newest reply is later
// has a dot, in the list and by the name. An agent met for the first time starts as seen ("" while it has no reply).
const seen = new Map();
// whether it is news here: a time only moves forward
function seenTo(id, t) {
  if (typeof t !== "string" || (seen.has(id) && seen.get(id) >= t)) return false;
  seen.set(id, t);
  return true;
}
const tellSeen = (id, t) => fetch(at("api/read", id), { method: "POST", headers: { "Content-Type": "application/json" },
                                                        body: JSON.stringify({ time: t }) });
// seen on this page: the server is told, once for all the replies of a history
function saw(id, t) {
  if (seenTo(id, t)) queueMicrotask(() => { if (seen.get(id) === t) tellSeen(id, t).catch(() => {}); });
}
// Once: what this browser kept before the server did (voce-seen) goes to the server; the key goes when it has answered.
try {
  const kept = Object.entries(JSON.parse(localStorage.getItem("voce-seen")) || {});
  for (const [id, t] of kept) seenTo(id, t);
  Promise.all(kept.map(([id, t]) => tellSeen(id, t))).then(() => localStorage.removeItem("voce-seen")).catch(() => {});
} catch { /* no storage: nothing kept */ }
const isUnread = (a) => a.id !== cur.id && Boolean(a.last) && a.last > (seen.get(a.id) || "");
const others = () => agents.filter((a) => a.id !== cur.id);

function showAgents(list) {
  agents = list;
  for (const a of agents) {
    seenTo(a.id, a.read);
    if (!seen.has(a.id)) saw(a.id, a.last || "");
  }
  renderAgents();
}
// seen on another page of this person: the dot goes here too, and its count from the badge
function sawElsewhere(r) {
  if (!seenTo(r.agent, r.time)) return;
  renderAgents();
  unbadge().catch(() => {});
}
// The name opens the list when there is something to do in it: another agent to put in front, or, for whoever may act,
// the agent's context to clear and its model to switch (a link of one agent too). Then it is dotted.
const listed = () => agents.length > 0 && (others().length > 0 || mayAct());
function renderAgents() {
  $("title").classList.toggle("pick", listed());
  $("unread").hidden = !others().some(isUnread);
  $("plock").hidden = !others().some((a) => waits(a) > 0);  // another agent waits on a permission or a dialog (an admin's page)
  if (pop === "agents") openPop("agents");
}
// what an agent waits on an admin for: its permission requests and the dialogs open in its terminal
const waits = (a) => (a.perms || 0) + (a.dialogs || 0);
function peer(p) {
  const a = agents.find((x) => x.id === p.id);
  if (a) { Object.assign(a, p); renderAgents(); }
}
// A row per agent, in the server's order: the agent (a button that puts it in front; the one in front is framed, is no
// button, and shows the session's own state, which no `peer` brings for it: its glyphs as the header's, its model under
// its name, which no `peer` carries for the others either); ↺, for whoever may act, which clears that agent's context;
// its bell, lit while its replies come to this person's devices as notifications, struck through when not. The server
// keeps that, per person and agent (api/notify); a silenced agent still has its dot here.
const BELL = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"'
  + ' stroke-linejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a2 2 0 0 0 3.4 0"/>'
  + '<path class="slash" d="M3 3l18 18"/></svg>';
const CLEAR = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"'
  + ' stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>';
function agentChoice() {
  return agents.map((a) => {
    const row = document.createElement("div"), here = a.id === cur.id, off = a.notify === false;
    row.className = "row";
    const b = document.createElement(here ? "div" : "button");
    b.className = here ? "agent here" : "agent";
    if (!here) {
      b.type = "button";
      b.onclick = () => switchTo(a.id);
    }
    if (a.icon) b.append(Object.assign(document.createElement("img"), { src: at("icon-180.png", a.id), alt: "" }));
    const name = Object.assign(document.createElement("span"), { className: "name" });
    name.append(Object.assign(document.createElement("span"), { textContent: a.title }));
    if (here && sess) name.append(modelLine());
    b.append(name, glyphs(document.createElement("span"), here && sess ? counts(sess)
      : { busy: a.busy, bg: a.bg || 0, subs: a.subs || 0, wait: a.wait || 0 }));
    if (isUnread(a)) b.append(Object.assign(document.createElement("i"), { className: "dot", title: "risposta nuova" }));
    if (here ? sess && sess.stopped : a.stopped) b.append(Object.assign(document.createElement("i"), { className: "halted", textContent: "⏸\uFE0F",
      title: "fermata con Esc" }));
    if (waits(a) > 0) b.append(Object.assign(document.createElement("i"), { className: "lock", textContent: `🔐${waits(a)}`,
      title: "richieste di permesso e finestre di dialogo" }));
    const bell = Object.assign(document.createElement("button"), { type: "button", className: "bell", title: `notifiche: ${off ? "no" : "sì"}` });
    bell.innerHTML = BELL;  // a constant of this file
    bell.setAttribute("aria-label", `notifiche di ${a.title} silenziate`);
    bell.setAttribute("aria-pressed", off);
    bell.onclick = () => setNotify(a.id, off);
    row.append(b);
    if (mayAct()) {
      const clear = Object.assign(document.createElement("button"), { type: "button", className: "clear", title: "azzera" });
      clear.innerHTML = CLEAR;  // a constant of this file
      clear.setAttribute("aria-label", `azzera ${a.title}`);
      clear.onclick = () => clearAgent(a);
      row.append(clear);
    }
    row.append(bell);
    return row;
  });
}
// the model of the agent in front, under its name: a tap lists the models it can be switched to, when it has a list
// and this person may act (dotted then); else only words
function modelLine() {
  const pick = models().length > 0 && mayAct(), m = document.createElement(pick ? "button" : "span");
  m.className = pick ? "model pick" : "model";
  m.textContent = modelName(sess.model);
  if (pick) {
    m.type = "button";
    m.onclick = () => togglePop("models");
  }
  return m;
}
// Clearing an agent's context, the one in front or another, under its own path (the server checks the cookie and the
// role for that agent): asked once more, as it cannot be undone. The watcher clears the session at the end of its turn.
async function clearAgent(a) {
  if (!confirm(`Il contesto di ${a.title} si azzera. Continuo?`)) return;
  closePop();
  const r = await fetch(at("api/clear", a.id), { method: "POST" }).catch(() => null);
  trace(`clear ${a.id} ${r ? r.status : "fail"}`);
  if (r && r.status === 202) conv(`clear di ${a.title} chiesto`);
  else if (r && r.status === 429) conv(`clear di ${a.title} già chiesto da meno di un minuto`, true);
  else if (r && r.status === 401) unauthorized();
  else conv(`clear di ${a.title} non chiesto: errore`, true);
}
async function setNotify(id, on) {
  const r = await fetch(at("api/notify", id), { method: "POST", headers: { "Content-Type": "application/json" },
                                                body: JSON.stringify({ on }) }).catch(() => null);
  trace(`notify ${id} ${on ? 1 : 0} ${r ? r.status : "fail"}`);
  const a = agents.find((x) => x.id === id);
  if (r && r.ok) {
    if (a) a.notify = on;
    renderAgents();
    conv(`notifiche di ${a ? a.title : id}: ${on ? "sì" : "no"}`);
  } else if (r && r.status === 401) unauthorized();
  else conv("notifiche: non cambiate, errore", true);
}
function pickAgent() { if (listed()) togglePop("agents"); }
$("title").onclick = $("unread").onclick = $("plock").onclick = pickAgent;
if ($("avatar")) $("avatar").onclick = pickAgent;

// The header shows the agent in front: its name, its avatar, the page's title.
function showAgent() {
  $("title").textContent = cur.title;
  document.title = `Voce · ${cur.title}`;
  let img = $("avatar");
  if (cur.icon && !img) {
    img = Object.assign(document.createElement("img"), { id: "avatar", alt: "", onclick: pickAgent });
    document.querySelector("header").prepend(img);
  }
  if (img) {
    img.hidden = !cur.icon;
    if (cur.icon) img.src = at("icon-180.png");
  }
}

// Another agent in front, in place. What is being said goes to the agent it was said to, and its answer stays in that
// agent's history; the reply playing or on its way stops, the queue goes. The microphone stays as it is: from now on
// what it hears goes to the new agent, whose history, state and stream replace the old one's.
function switchTo(id) {
  closePop();
  closeSettings();
  clearAsks();
  clearDialogs();
  const a = agents.find((x) => x.id === id);
  if (!a || id === cur.id) return;
  trace(`switch to=${id}`);
  const u = st.utt;
  st.utt = null;
  if (u && !u.barge && st.ctx) uttSend(u, st.ctx.sampleRate, "switch");
  vadReset();
  stopReply("switch");
  takeReply();  // a message of that agent: nothing to answer here
  if (es) { es.close(); es = null; }
  cur = a;
  try { localStorage.setItem(`voce-agent-${home}`, id); } catch { /* the page's own at the next start */ }
  showAgent();
  msgs.clear();
  lastReply = "";
  readAt = 0;
  speakers = new Set();
  log.replaceChildren(footer);  // the bar stays: it is the log's end
  atEnd = true;
  showDown();
  sess = null;
  showHalt(null);
  $("session").hidden = $("busy").hidden = $("wd").hidden = true;
  if (pop === "watchd") closePop();
  if (viewer.open) viewer.close();
  showBudget(null);
  st.loaded = false;  // its history is shown, not played
  conv("");
  renderAgents();
  load();
  connect();
}

// ---- the session's permissions: its .claude/settings.local.json, on an admin's page only (the server answers nobody else,
// and sends nobody else its events). The watcher, on the host, posts the file as it is (bin/voce-settings); the page shows
// its rules by list, «consenti» «chiedi» «nega» (allow, ask, deny), the mode and the extra folders, the whole file as JSON,
// and the versions it replaced. A change is made here, on a copy, and sent whole with the hash the file had when it was
// read: the host writes it only if the file on disk is still that one (else nothing is written, and the page offers to
// load the new one, or to put its own changes on it), keeps the one it replaces, and says how it went (settings-done).
// Claude Code reads the file again by itself: a rule counts from the session's next tool call (measured, 2.1.333).
const PLISTS = [["allow", "consenti"], ["ask", "chiedi"], ["deny", "nega"]];
const PMODES = ["default", "acceptEdits", "plan", "auto", "dontAsk", "bypassPermissions"];
const PDIRS = "additionalDirectories";  // «altro»'s folders: a list edited as the rules are
// what a new item's editor shows while empty
const PHINT = { rule: "Strumento(pattern): Bash(git log *), Read(//srv/**), WebFetch(domain:esempio.it), mcp__server__tool",
  dir: "/percorso/della/cartella" };
const isAdmin = () => Boolean(me && me.role === "admin");
const perms = {
  open: false, file: null,  // the file as the server has it: {path, exists, hash, text, backups, problem}
  base: null, orig: null,   // the hash the edits start from ("none": no file), and its content parsed (null: not JSON)
  draft: null,              // the edited copy, an object
  raw: null,                // the text of the JSON tab, when it was edited there last (sent as it is)
  tab: "allow", sel: null, edit: null, find: "",  // the list shown, the item open (its index), the one being edited (or "new"), the filter
  req: null, sent: null, waitT: 0, changed: null,  // a save on its way: its id, the text sent; the hash on disk when it moved
  rev: 0,                   // bumped when the copy is replaced (read again, merged, dropped, saved): the JSON tab redrawn
  await: null,              // the hash just written: the server's copy is older until the watcher posts it
  awaitFresh: false, awaitNote: "",  // once it comes: the copy starts again from it (a version put back), with this note
  note: "", noteBad: false, problems: [],
};
const pser = (o) => `${JSON.stringify(o, null, 2)}\n`;
const pclone = (o) => (o === null ? null : JSON.parse(JSON.stringify(o)));

// Claude Code's verdict on a rule comes from the server (api/rules): claude-tgbot's ccrules.py, the one implementation of
// its grammar. The page keeps no copy of it: it shows the verdict, {tool, pattern, error, warning, args, message,
// broader?}, in its own words (VSAY), and where a verdict has not come it judges nothing: no «salva», no «sempre».
const verdicts = new Map();  // `${kind}\0${rule}\0${proposed}` → verdict, for the page's life
const vasked = new Map();    // the same keys → the promise of the question on its way
const vkey = (kind, rule, proposed = "") => `${kind}\u0000${rule}\u0000${proposed}`;
let verror = "";             // why the last question failed: said, never guessed past
// the verdicts of `rules` (with `proposed`: whether each is broader than the one at its place): one question for those
// with none yet
function verdictsFor(kind, rules, proposed) {
  const keys = rules.map((r, i) => vkey(kind, r, proposed ? proposed[i] : ""));
  const miss = [...new Set(keys.filter((k) => !verdicts.has(k) && !vasked.has(k)))];
  if (miss.length) {
    const ask = miss.map((k) => k.split("\u0000"));
    const pr = fetch(at("api/rules"), { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind, rules: ask.map((x) => x[1]), ...(proposed ? { proposed: ask.map((x) => x[2]) } : {}) }) })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !Array.isArray(j.verdicts)) throw new Error(j.error || `HTTP ${r.status}`);
        miss.forEach((k, n) => verdicts.set(k, j.verdicts[n]));
        verror = "";
      })
      .catch((e) => { verror = `verifica delle regole non riuscita: ${e.message}`; throw e; })
      .finally(() => miss.forEach((k) => vasked.delete(k)));
    miss.forEach((k) => vasked.set(k, pr));
  }
  return Promise.all(keys.map((k) => vasked.get(k))).then(() => keys.map((k) => verdicts.get(k)));
}
const verdictOf = (kind, rule) => verdicts.get(vkey(kind, rule));
// the verdict in the page's words: {error} or {warning} (an unknown code: the server's English)
const VSAY = {
  empty: "regola vuota", malformed: "malformata: Strumento o Strumento(pattern), chiusa dalla sua «)»",
  empty_parens: "parentesi vuote: toglile, o scrivi un pattern", empty_parens_no_tool: "parentesi vuote senza strumento",
  mcp_pattern: "le regole MCP non hanno pattern: mcp__server, mcp__server__tool, mcp__server__*",
  mcp_server_wildcard: "in «consenti» niente * nel nome del server", empty_tool: "manca lo strumento",
  tool_wildcard: "in «consenti» niente * nel nome dello strumento (solo dopo mcp__server__)",
  lowercase_tool: "lo strumento comincia con la maiuscola", ambiguous_escape: "«\\(» o «\\)» ambigui accanto a una parentesi",
  websearch_wildcard: "WebSearch non accetta * né ?", webfetch_url: "WebFetch vuole domain:host, non un indirizzo",
  webfetch_domain: "WebFetch vuole «domain:host»", bash_empty_prefix: "prefisso vuoto prima di :*",
  path_prefix: "«:*» è solo per i prefissi di Bash: per i percorsi * e **",
  bash_star_in_var: (a) => `un * nel valore di una variabile copre anche gli spazi: può approvare un altro comando con ${a.cmd} più avanti`,
  bash_star_before: (a) => `un * prima del resto del comando approva qualunque opzione in quel punto${a.cmd === "git" ? " (per git, -c ed --exec-path eseguono comandi)" : ""}`,
  bash_star_and_prefix: "* insieme al :* finale: letto alla lettera, quasi certamente non scatta mai",
  bash_prefix_not_last: ":* non in fondo: vale come un * (il : è letterale)",
  file_rule_unread: (a) => `${a.tool}(…) non conta nei controlli sui file: vale ${a.as}(…)`,
};
function vtext(v) {
  if (!v) return {};
  const say = (code) => { const t = VSAY[code]; return typeof t === "function" ? t(v.args || {}) : t || v.message || code; };
  return v.error ? { error: say(v.error) } : v.warning ? { warning: say(v.warning) } : {};
}

const plist = (o, k) => (o && o.permissions && Array.isArray(o.permissions[k]) ? o.permissions[k] : []);
// the text a save sends: the JSON tab's as typed, else the copy, 2 spaces as Claude Code and the Telegram bridge write it
function ptext() {
  if (perms.raw !== null) return perms.raw;
  return perms.draft ? pser(perms.draft) : perms.file ? perms.file.text : "";
}
// something to save: the JSON tab's text is not the file's, or the copy is not the file read (as data: its spacing aside)
const pdirty = () => Boolean(perms.file) && (perms.raw !== null ? perms.raw !== (perms.file.exists ? perms.file.text : "")
  : Boolean(perms.draft && perms.orig) && pser(perms.draft) !== pser(perms.orig));
// what the copy changes, counted: «consenti +2 −1 · modalità»
function diffText() {
  let o, d;
  try { o = perms.orig || {}; d = perms.raw !== null ? JSON.parse(perms.raw) : perms.draft || {}; } catch { return "JSON da sistemare"; }
  const out = [];
  for (const [k, label] of [...PLISTS, ["additionalDirectories", "cartelle"]]) {
    const a = plist(o, k), b = plist(d, k), plus = b.filter((r) => !a.includes(r)).length, minus = a.filter((r) => !b.includes(r)).length;
    if (plus || minus) out.push(`${label} ${plus ? `+${plus}` : ""}${plus && minus ? " " : ""}${minus ? `−${minus}` : ""}`);
  }
  if ((o.permissions || {}).defaultMode !== (d.permissions || {}).defaultMode) out.push("modalità");
  const other = (x) => JSON.stringify(Object.entries(x).filter(([k]) => k !== "permissions"));
  const otherP = (x) => JSON.stringify(Object.entries(x.permissions || {}).filter(([k]) => !["allow", "ask", "deny", "additionalDirectories", "defaultMode"].includes(k)));
  if (other(o) !== other(d) || otherP(o) !== otherP(d)) out.push("altre chiavi");
  return out.join(" · ") || (pdirty() ? "solo la forma del testo" : "nessuna modifica");
}
// The problems of the copy, as the host would refuse them: JSON, an object, the lists' rules (by their verdicts). A rule
// with no verdict yet counts as a problem until it comes (the save waits for it), and is asked for (`ask`: a user's
// action; its answer draws again without asking, so a server that cannot answer is not asked in a loop).
function pproblems(ask = true) {
  let d;
  try { d = perms.raw !== null ? JSON.parse(perms.raw) : perms.draft; } catch (e) { return [`JSON non valido: ${e.message}`]; }
  if (!d || typeof d !== "object" || Array.isArray(d)) return ["non è un oggetto JSON"];
  const p = d.permissions, out = [];
  if (p === undefined) return [];
  if (!p || typeof p !== "object" || Array.isArray(p)) return ["permissions non è un oggetto"];
  for (const [k, label] of [...PLISTS, ["additionalDirectories", "cartelle"]]) {
    if (p[k] === undefined) continue;
    if (!Array.isArray(p[k]) || p[k].some((r) => typeof r !== "string")) { out.push(`${label}: non è una lista di testi`); continue; }
    if (k === "additionalDirectories") continue;
    const missing = p[k].filter((r) => !verdictOf(k, r));
    if (missing.length) {
      out.push(verror || `${label}: verifica in corso`);
      if (ask) verdictsFor(k, missing).then(pverified, pverified);
    }
    for (const r of p[k]) { const t = vtext(verdictOf(k, r)); if (t.error) out.push(`${label}: ${r}: ${t.error}`); }
  }
  if (p.defaultMode !== undefined && ![...PMODES, "manual"].includes(p.defaultMode)) out.push(`modalità: una di ${PMODES.join(", ")}`);
  return out;
}
// verdicts came (or the question failed): the rows and the save drawn again, nothing asked
function pverified() {
  if (!perms.open) return;
  if (pkey()) prenderRows();
  if (perms.tab === "json") perms.problems = pproblems(false).slice(0, 3);
  pstate(false);
}

async function openSettings() {
  if (!isAdmin()) return;
  closePop();
  perms.open = true;
  perms.tab = "allow"; perms.sel = perms.edit = null; perms.find = ""; perms.file = null; perms.await = null;
  document.body.classList.add("perms");
  $("perms").hidden = false;
  $("ptitle").textContent = `Permessi · ${cur.title}`;
  trace("settings open");
  setNote("carico…");
  prender();
  await psync(true);
}
function closeSettings() {
  if (!perms.open) return;
  perms.open = false;
  $("perms").hidden = true;
  document.body.classList.remove("perms");
  toEnd();
}
// The file from the server. `fresh`: the copy starts again from it, with `note` shown; else only the versions kept are
// taken, the copy stays. A file other than the one this page holds is never taken that way: the `settings` event of its
// change says what to do. A save's outcome missed while the stream was closed is in `done`.
async function psync(fresh, note = "") {
  const a = cur.id;
  const r = await fetch(at("api/settings")).catch(() => null);
  if (a !== cur.id || !perms.open) return;
  if (!r || !r.ok) return setNote(r && r.status === 403 ? "solo per chi è admin" : `non caricato: ${r ? `HTTP ${r.status}` : "rete"}`, true);
  const h = await r.json();
  const f = h.settings, missed = perms.req && (h.done || []).find((x) => x.req === perms.req);
  if (missed) return psettingsDone(missed);
  if (!f) { perms.file = null; setNote("il watcher della sessione non ha mandato il file: voce-watch è aggiornato e attivo?", true); return prender(); }
  if (perms.await) {
    if (f.hash !== perms.await) return;  // the server has the file from before the write: its event comes
    fresh ||= perms.awaitFresh;
    note ||= perms.awaitNote;
    perms.await = null; perms.awaitFresh = false; perms.awaitNote = "";
  }
  if (fresh || !perms.file) {
    perms.file = f;
    perms.base = f.hash || "none";
    try { perms.orig = f.exists ? JSON.parse(f.text) : {}; } catch { perms.orig = null; }
    perms.draft = pclone(perms.orig);
    perms.rev++;
    perms.sel = perms.edit = null;
    perms.raw = perms.orig ? null : f.text;  // not JSON: only the JSON tab, to mend it
    if (!perms.orig) perms.tab = "json";
    perms.changed = null; perms.problems = [];
    setNote(f.problem ? `non modificabile: ${f.problem}` : note, Boolean(f.problem));
  } else if (f.hash === perms.base) {
    perms.file = { ...perms.file, backups: f.backups, path: f.path };
  }
  prender();
}
function setNote(text, bad = false) { perms.note = text; perms.noteBad = bad; if (perms.open) prenderNote(); }
function prenderNote() {
  const n = $("pnote");
  n.replaceChildren();
  n.className = perms.noteBad ? "bad" : "";
  if (perms.changed) {
    n.className = "warn";
    n.append(para("Il file è cambiato sul disco (un «sempre» da Telegram, o a mano)."));
    const row = document.createElement("div");
    row.append(pbtn("ricarica", () => { trace("settings reload"); perms.changed = null; perms.await = null; perms.awaitFresh = false; psync(true); }));
    if (perms.orig && perms.raw === null) row.append(pbtn("unisci le mie modifiche", pmerge));
    n.append(row);
  }
  if (perms.note) n.append(para(perms.note));
  for (const x of perms.problems) n.append(para(x, true));
  n.hidden = !n.childNodes.length;
}
function pbtn(label, fn, cls = "") {
  const b = Object.assign(document.createElement("button"), { type: "button", textContent: label, className: cls });
  b.onclick = fn;
  return b;
}
// The file moved on disk while this copy was edited: the copy's own changes (rules added and taken away, per list; the
// mode) put on the new file, to look at and save. Anything else changed needs «ricarica».
async function pmerge() {
  const a = cur.id;
  const r = await fetch(at("api/settings")).catch(() => null);
  if (a !== cur.id || !r || !r.ok) return setNote("non caricato", true);
  const f = (await r.json()).settings;
  let next;
  try { next = f && f.exists ? JSON.parse(f.text) : {}; } catch { return setNote("il file nuovo non è JSON: ricarica", true); }
  const o = perms.orig, d = perms.draft;
  for (const [k] of [...PLISTS, ["additionalDirectories"]]) {
    const was = plist(o, k), now = plist(d, k), gone = was.filter((x) => !now.includes(x)), came = now.filter((x) => !was.includes(x));
    if (!gone.length && !came.length) continue;
    next.permissions = next.permissions || {};
    const list = plist(next, k).filter((x) => !gone.includes(x));
    next.permissions[k] = list.concat(came.filter((x) => !list.includes(x)));
  }
  if ((o.permissions || {}).defaultMode !== (d.permissions || {}).defaultMode) {
    next.permissions = next.permissions || {};
    if ((d.permissions || {}).defaultMode === undefined) delete next.permissions.defaultMode;
    else next.permissions.defaultMode = d.permissions.defaultMode;
  }
  perms.file = f; perms.base = f.hash || "none"; perms.await = null;
  perms.orig = f.exists ? JSON.parse(f.text) : {};
  perms.draft = next; perms.raw = null; perms.changed = null; perms.problems = []; perms.rev++; perms.sel = perms.edit = null;
  trace("settings merge");
  setNote("le tue modifiche sono sul file nuovo: guarda e salva");
  prender();
}

// A change of the copy: drawn again, the JSON tab's own text dropped (it is the copy's from now on)
function pchange(fn) {
  if (!perms.draft) return;
  fn(perms.draft);
  perms.raw = null;
  perms.problems = [];
  if (!perms.req && !perms.changed) setNote("");
  prender();
}
const pperm = (d) => (d.permissions = d.permissions && typeof d.permissions === "object" ? d.permissions : {});
const plistOf = (d, k) => { const p = pperm(d); if (!Array.isArray(p[k])) p[k] = []; return p[k]; };

function prender() {
  if (!perms.open) return;
  const f = perms.file, d = perms.draft, can = Boolean(f && !f.problem);
  $("ppath").textContent = f ? `${f.path}${f.exists ? "" : " (non c'è ancora)"}` : "";
  const tabs = [...PLISTS.map(([k, l]) => [k, `${l} ${plist(d || perms.orig, k).length}`]), ["more", "altro"], ["json", "JSON"],
    ["versions", `versioni ${f ? f.backups.length : 0}`]];
  $("ptabs").replaceChildren(...tabs.map(([k, l]) => {
    const b = pbtn(l, () => ptab(k));
    b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", perms.tab === k);
    b.disabled = !d && !["json", "versions"].includes(k);
    return b;
  }));
  // A list is drawn once per tab and then updated in place, row by row: rebuilt, it left the scrolled list for a moment
  // with nothing in it, its rows and the tapped button gone, and the browser moved it (measured in Chromium, a pointer's
  // taps on a rule: 900 → 854 → 809, its scroll anchoring at work; on the phone, back at the top). So is «altro» (its
  // folders are such a list), an item being edited with what is typed in it, and the JSON tab's text, until the copy is
  // replaced (rev). The rest is short, and drawn again.
  const body = $("pbody"), ed = $("pedit"), k = d ? pkey() : null;
  const view = !f ? "" : k && k !== PDIRS ? `list:${k}` : k === PDIRS ? "more" : perms.tab === "json" ? `json:${perms.rev}`
    : perms.tab === "versions" ? "versions" : "";
  if (k && body.dataset.view === view) {
    if (view === "more" && document.activeElement !== $("pmode")) $("pmode").value = (d.permissions || {}).defaultMode || "";
    prenderRows();
  } else {
    body.replaceChildren();
    if (view.startsWith("list:")) prenderList(body);
    else if (view === "more") prenderMore(body, can);
    else if (view.startsWith("json:")) prenderJson(body, can);
    else if (view === "versions") prenderVersions(body, can);
  }
  body.dataset.view = view;
  // under a list: «+ aggiungi», which opens a new item at the end of it, being edited (one item at a time)
  ed.hidden = !(k && can);
  if (!ed.hidden) {
    if (!$("padd")) ed.replaceChildren(Object.assign(pbtn("", padd, "go"), { id: "padd" }));
    $("padd").textContent = k === PDIRS ? "+ aggiungi cartella" : "+ aggiungi regola";
    $("padd").disabled = perms.edit !== null || Boolean(perms.req);
  }
  pstate();
}
// what changed, what is wrong, and the save's buttons
function pstate(ask = true) {
  const f = perms.file, can = Boolean(f && !f.problem), bad = f ? pproblems(ask) : [];
  $("pdiff").textContent = f ? (bad.length ? `${bad.length} da sistemare` : diffText()) : "";
  $("pdiff").className = bad.length ? "bad" : "";
  $("psave").disabled = !can || !pdirty() || bad.length > 0 || Boolean(perms.req);
  $("pundo").disabled = !pdirty() || Boolean(perms.req);
  $("psave").textContent = perms.req ? "salvo…" : "salva";
  prenderNote();
}
function ptab(k) {
  if (perms.tab === "json" && perms.raw !== null) {  // back from the JSON tab: its text becomes the copy, if it is JSON
    try { perms.draft = JSON.parse(perms.raw); } catch (e) { return setNote(`JSON non valido: ${e.message}`, true); }
    if (!perms.orig) perms.orig = {};
  }
  perms.tab = k; perms.sel = perms.edit = null; perms.find = "";
  prender();
}
// the list's frame: «cerca» and the rows' box, once per tab
function prenderList(body) {
  const find = Object.assign(document.createElement("input"), { type: "search", id: "pfind", placeholder: "cerca", value: perms.find,
    autocapitalize: "off", spellcheck: false });
  find.setAttribute("autocorrect", "off");
  find.oninput = () => { perms.find = find.value; prenderRows(); };
  const rows = document.createElement("div");
  rows.className = "rules";
  body.append(find, rows);
  prenderRows();
}
// the list the view edits: a list of rules, «altro»'s folders, or none
const pkey = () => (PLISTS.some(([k]) => k === perms.tab) ? perms.tab : perms.tab === "more" ? PDIRS : null);
// «+ aggiungi»: a new item at the end of the list, being edited (the editor takes the focus inside this tap: the keyboard)
function padd() {
  if (perms.edit !== null || !pkey()) return;
  perms.sel = null;
  perms.edit = "new";
  prender();
}
// The rows, in place: an item keeps its element (keyed by its text, and which of its copies it is), only its marks,
// actions or editor change; an item gone takes its element away, a new one comes in at its place. The new item being
// added is a row at the end. Nothing else is rebuilt.
function prenderRows() {
  const rows = $("pbody").querySelector(".rules"), k = pkey();
  if (!rows || !k) return;
  const list = plist(perms.draft, k), was = plist(perms.orig, k), can = Boolean(perms.file && !perms.file.problem);
  const q = k === PDIRS ? "" : perms.find.trim().toLowerCase(), old = new Map(), copies = new Map();
  for (const el of rows.children) if (el.dataset.key) old.set(el.dataset.key, el); else el.remove();
  let at = rows.firstElementChild, shown = 0;
  const place = (key, rule, i) => {
    let row = old.get(key);
    if (row) old.delete(key);
    else row = Object.assign(document.createElement("div"), { className: "rule" });
    row.dataset.key = key;
    if (row === at) at = at.nextElementSibling;
    else rows.insertBefore(row, at);
    paintRow(row, rule, i, k, was, can);  // in the page first: an editor it opens takes the focus and measures its text
    row.hidden = Boolean(q) && perms.edit !== i && !rule.toLowerCase().includes(q);
    shown += !row.hidden;
  };
  list.forEach((rule, i) => {
    const n = (copies.get(rule) || 0) + 1;
    copies.set(rule, n);
    place(`${rule}\u0000${n}`, rule, i);
  });
  if (perms.edit === "new" && can) place("\u0000new", "", "new");
  for (const el of old.values()) el.remove();
  if (!shown) rows.append(para(q ? "nessuna regola trovata" : k === PDIRS ? "nessuna cartella" : "nessuna regola", true));
}
// One item of a list, in its element: the rule (its tool and its pattern) or the folder, what Claude Code would say of it
// and, open, what can be done with it; being edited, the editor in its place. The element stays the same through all of it.
function paintRow(row, rule, i, k, was, can) {
  const editing = can && perms.edit === i;
  row.dataset.i = i;
  row.className = `rule${k === PDIRS ? " dir" : ""}${i === "new" || !was.includes(rule) ? " new" : ""}`
    + `${editing ? " editing" : perms.sel === i ? " sel" : ""}`;
  if (editing) {
    if (row.dataset.shown === "\u0000editor") return;
    const e = ruleEditor({ value: rule, placeholder: PHINT[k === PDIRS ? "dir" : "rule"], check: (v) => itemCheck(v, i, k),
      onSave: (v) => {
        row.dataset.key = `${v}\u00001`;  // its key once saved (no copy of it can be there: itemCheck): the element stays
        pchange((d) => { const l = plistOf(d, k); if (i === "new") l.push(v); else l[i] = v; perms.edit = null; });
        trace(`settings ${i === "new" ? "add" : "edit"} list=${k}`);
      },
      onCancel: () => { perms.edit = null; prender(); } });
    row.replaceChildren(e);
    row.dataset.shown = "\u0000editor";
    e.start();
    return;
  }
  const v = k === PDIRS ? null : verdictOf(k, rule), shown = `${rule}\u0001${v ? "v" : ""}`;
  if (row.dataset.shown !== shown) {  // drawn again when its verdict comes: until then the rule as written, nothing said
    const line = Object.assign(document.createElement("button"), { type: "button", className: "line" });
    if (!v) line.append(Object.assign(document.createElement("code"), { textContent: rule }));
    else {
      line.append(Object.assign(document.createElement("span"), { className: "tool", textContent: v.tool }),
                  Object.assign(document.createElement("code"), { textContent: v.pattern }));
    }
    line.onclick = () => { const j = Number(row.dataset.i); perms.sel = perms.sel === j ? null : j; prender(); };
    row.replaceChildren(line);
    const c = vtext(v);
    if (c.error) row.append(Object.assign(para(c.error), { className: "err" }));
    else if (c.warning) row.append(Object.assign(para(c.warning), { className: "wrn" }));
    row.dataset.shown = shown;
  }
  const acts = row.querySelector(":scope > .racts");
  if (acts) acts.remove();
  if (perms.sel === i && can) row.append(ruleActs(rule, i, k));
}
// what the editor says of an item as it is typed: Claude Code's verdict on a rule (a promise: the server's), and one
// already in the list
function itemCheck(v, i, k) {
  const dup = plist(perms.draft, k).some((r, j) => r === v && j !== i) ? { error: "c'è già" } : null;
  if (k === PDIRS) return dup || {};
  const say = (c) => { const t = vtext(c); return t.error ? t : dup || t; };
  return verdictOf(k, v) ? say(verdictOf(k, v)) : verdictsFor(k, [v]).then(([c]) => say(c));  // known: at once
}
// under the item open: modifica (its editor in its place), to another list, elimina (for the item at index i, as the list
// is now)
function ruleActs(rule, i, k) {
  const acts = document.createElement("div");
  acts.className = "racts";
  acts.append(pbtn("modifica", () => { perms.edit = i; perms.sel = null; prender(); }));
  if (k !== PDIRS) for (const [to, label] of PLISTS) {
    if (to !== k) acts.append(pbtn(`→ ${label}`, () => pchange((d) => {
      const from = plistOf(d, k), dest = plistOf(d, to);
      from.splice(i, 1);
      if (!dest.includes(rule)) dest.push(rule);
      perms.sel = null;
    })));
  }
  acts.append(pbtn("elimina", () => pchange((d) => { plistOf(d, k).splice(i, 1); perms.sel = null; }), "bad"));
  return acts;
}
function prenderMore(body, can) {
  const p = (perms.draft.permissions || {}), mode = document.createElement("select");
  mode.id = "pmode";
  mode.append(Object.assign(document.createElement("option"), { value: "", textContent: "— non impostata —" }),
              ...PMODES.map((m) => Object.assign(document.createElement("option"), { value: m, textContent: m })));
  if (p.defaultMode && !PMODES.includes(p.defaultMode)) mode.append(Object.assign(document.createElement("option"), { value: p.defaultMode, textContent: p.defaultMode }));
  mode.value = p.defaultMode || "";
  mode.disabled = !can;
  mode.onchange = () => pchange((d) => { if (mode.value) pperm(d).defaultMode = mode.value; else delete pperm(d).defaultMode; });
  const lab = document.createElement("label");
  lab.className = "mode";
  lab.append("modalità ", mode);
  const rows = Object.assign(document.createElement("div"), { className: "rules" });
  body.append(lab, para("cartelle in più (additionalDirectories)", true), rows,
              para("Le altre chiavi del file (hooks, env, …) si cambiano nella scheda JSON.", true));
  prenderRows();
}

// The editor of a rule (or a folder), in place of the block that shows it: one for every list of the sheet and for the
// «sempre» of a permission request. A textarea as wide as the block and as tall as what is in it (it grows with the text
// and wraps, never scrolls sideways), what Claude Code would say of it as it is typed, «salva» and «annulla».
// check(value) → {error?, warning?}, or the promise of it (until it comes, no «salva»; a failure is an error): an error
// turns «salva» off. A rule is one line: Enter saves, a line break is refused.
// start(), once it is in the page: its height, the check, the focus (inside the tap that opened it: the keyboard comes up).
function ruleEditor({ value, placeholder = "", check, onSave, onCancel }) {
  const box = Object.assign(document.createElement("div"), { className: "rte" }), t = document.createElement("textarea");
  Object.assign(t, { value, placeholder, rows: 1, spellcheck: false, enterKeyHint: "done" });
  for (const [a, v] of [["autocapitalize", "off"], ["autocorrect", "off"], ["aria-label", "regola"]]) t.setAttribute(a, v);
  const note = Object.assign(document.createElement("p"), { className: "rten" }), bar = Object.assign(document.createElement("div"), { className: "rteb" });
  let seq = 0, wait = Promise.resolve(), judged = null;  // judged: the text whose verdict is shown
  const paint = (c, text) => {
    note.textContent = c.error || c.warning || "";
    note.className = `rten${c.error ? " err" : c.warning ? " wrn" : ""}`;
    save.disabled = !text.trim() || Boolean(c.error);
    judged = text;
  };
  const show = () => {
    const text = t.value, v = text.trim(), my = ++seq, c = text.includes("\n") ? { error: "una regola sta su una riga" } : v ? check(v) : {};
    judged = null;
    if (!c || typeof c.then !== "function") { wait = Promise.resolve(); return paint(c, text); }
    save.disabled = true;
    note.textContent = "verifico…";
    note.className = "rten";
    wait = c.then((r) => { if (my === seq) paint(r, text); }, (e) => { if (my === seq) paint({ error: `verifica non riuscita: ${e.message}` }, text); });
  };
  // the verdict of what is typed shown: saved now; else once it comes
  const go = () => {
    if (judged === t.value) { if (!save.disabled) onSave(t.value.trim()); return; }
    show();
    wait.then(() => { if (judged === t.value && !save.disabled) onSave(t.value.trim()); });
  };
  const save = pbtn("salva", go, "go"), cancel = pbtn("annulla", () => onCancel());
  t.oninput = () => { fitArea(t); show(); };
  t.onkeydown = (ev) => {
    if (ev.key === "Enter" && !ev.isComposing) { ev.preventDefault(); go(); }
    else if (ev.key === "Escape") { ev.preventDefault(); onCancel(); }
  };
  bar.append(cancel, save);
  box.append(t, note, bar);
  box.start = () => {
    fitArea(t);
    show();
    t.focus({ preventScroll: true });
    t.setSelectionRange(t.value.length, t.value.length);
    box.scrollIntoView({ block: "nearest" });
  };
  return box;
}
// A textarea as tall as its text: measured with no height of its own, then given that one (and its borders)
function fitArea(t) {
  if (!t.isConnected) return;
  t.style.height = "auto";
  t.style.height = `${t.scrollHeight + t.offsetHeight - t.clientHeight}px`;
}
// the editors open, after the app's size changed (the keyboard, a rotation): their height again, the one typed in in view
function refitEditors() {
  for (const t of document.querySelectorAll(".rte textarea")) fitArea(t);
  const a = document.activeElement;
  if (a && a.closest && a.closest(".rte")) a.closest(".rte").scrollIntoView({ block: "nearest" });
}
function prenderJson(body, can) {
  const t = document.createElement("textarea");
  t.id = "praw";
  t.spellcheck = false;
  t.setAttribute("autocapitalize", "off");
  t.setAttribute("autocorrect", "off");
  t.readOnly = !can;
  // as it is on disk until something changed; then the copy, 2 spaces
  t.value = perms.raw !== null ? perms.raw : pdirty() ? pser(perms.draft) : perms.file.exists ? perms.file.text : "{}\n";
  t.oninput = () => {
    perms.raw = t.value;
    const bad = pproblems();
    $("pdiff").textContent = bad.length ? `${bad.length} da sistemare` : diffText();
    $("pdiff").className = bad.length ? "bad" : "";
    $("psave").disabled = !can || !pdirty() || bad.length > 0 || Boolean(perms.req);
    $("pundo").disabled = !pdirty() || Boolean(perms.req);
    perms.problems = bad.slice(0, 3);
    prenderNote();
  };
  body.append(t);
}
function prenderVersions(body, can) {
  const list = perms.file.backups;
  body.append(para(list.length ? "Le versioni sostituite, le più recenti prima. «ripristina» rimette quella; l'attuale resta tra le versioni."
    : "Nessuna versione ancora: ogni salvataggio da qui tiene quella che sostituisce.", true));
  for (const b of list) {
    const row = document.createElement("div"), when = new Date(b.time);
    row.className = "rule ver";
    row.append(Object.assign(document.createElement("span"), {
      textContent: `${when.toLocaleString("it-IT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} · ${bytes(b.size)} · ${b.hash.slice(0, 8)}` }));
    if (can) row.append(pbtn("ripristina", () => prestore(b)));
    body.append(row);
  }
}

async function saveSettings(restore) {
  if (perms.req || !perms.file) return;
  const a = cur.id, text = restore ? null : ptext();
  const body = restore ? { base: perms.base, restore: restore.name } : { base: perms.base, text };
  perms.problems = [];
  perms.req = "…";
  prender();
  const r = await fetch(at("api/settings"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  if (a !== cur.id) return;
  const j = r ? await r.json().catch(() => ({})) : {};
  trace(`settings ${restore ? "restore" : "save"} ${r ? r.status : "fail"}`);
  if (r && r.status === 202) {
    perms.req = j.req; perms.sent = restore ? null : text;
    setNote("salvo…");
    clearTimeout(perms.waitT);
    perms.waitT = setTimeout(() => { if (perms.req === j.req) setNote("il watcher non ha ancora risposto: la richiesta aspetta in coda (2 minuti al massimo)", true); }, 30000);
    return prender();
  }
  perms.req = null;
  if (r && r.status === 409 && j.error === "conflict") { perms.changed = { hash: j.hash }; setNote(""); return prender(); }
  setNote(`non salvato: ${r ? (j.error || `HTTP ${r.status}`) : "rete"}`, true);
  prender();
}
function prestore(b) {
  if (perms.req) return;
  const when = new Date(b.time).toLocaleString("it-IT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  if (!confirm(`Rimetto la versione del ${when}? Quella di adesso resta tra le versioni.${pdirty() ? " Le modifiche non salvate si perdono." : ""}`)) return;
  saveSettings(b);
}
// The event stream: `settings` (the file's hash, when it changed on disk or its versions did) and `settings-done` (how a
// save went). Only an admin's page gets them.
function psettingsEvent(m) {
  if (!perms.open || !perms.file) return;
  if (perms.req) return;  // a save on its way: its outcome says what the file is
  if (m.hash === perms.base || m.hash === perms.await) return psync(false);  // the file this page holds: its versions
  if (!pdirty()) return psync(true, "il file è cambiato sul disco: questo è il nuovo");  // nothing of ours to lose
  perms.changed = m;
  prender();
}
function psettingsDone(res) {
  if (!perms.open || res.req !== perms.req) return;
  clearTimeout(perms.waitT);
  const sent = perms.sent;
  perms.req = perms.sent = null;
  trace(`settings done ok=${res.ok ? 1 : 0}${res.error ? ` error=${res.error.split(" ")[0]}` : ""}`);
  if (res.ok) {
    if (sent !== null) {  // the file is now what was sent: the copy starts from it
      perms.base = res.hash; perms.file = { ...perms.file, exists: true, hash: res.hash, text: sent };
      try { perms.orig = JSON.parse(sent); } catch { perms.orig = null; }
      perms.draft = pclone(perms.orig); perms.raw = perms.orig ? null : sent; perms.rev++;
      perms.sel = perms.edit = null;
      Object.assign(perms, { await: res.unchanged ? null : res.hash, awaitFresh: false, awaitNote: "" });
      setNote(res.unchanged ? "nessuna modifica da scrivere" : "salvato: vale dalla prossima azione della sessione");
      prender();
      return psync(false);
    }
    // a version put back: its text comes with the watcher's post
    Object.assign(perms, { await: res.hash, awaitFresh: true, awaitNote: "ripristinato: vale dalla prossima azione della sessione" });
    setNote("ripristino…");
    prender();
    return psync(true);
  }
  if (res.error === "conflict") { perms.changed = { hash: res.hash }; setNote(""); return prender(); }
  perms.problems = (res.problems || []).slice(0, 10);
  setNote(`non salvato: ${res.error === "invalid" ? "il file non va bene" : res.error}`, true);
  prender();
}
$("pback").onclick = closeSettings;
$("psave").onclick = () => saveSettings(null);
$("pundo").onclick = () => {
  perms.draft = pclone(perms.orig);
  perms.rev++;
  perms.raw = perms.orig ? null : perms.file.text;
  perms.sel = perms.edit = null; perms.problems = [];
  setNote("");
  prender();
};

// ---- the session's permission requests (claude-tgbot's hooks), on an admin's page only: a second answerer beside Telegram,
// whose DMs stay as they are. Each request the hook waits on is a card over the buttons: the tool, what it asks (the
// command, path, address or input, as the DM shows it), its description, the rules «sempre» would store, editable, and
// ✅ sì / ✅ sempre / ❌ no. An edited rule is checked with Claude Code's grammar (an error stops «sempre») and against the
// rule proposed: one that is not provably narrower is said to be broader, and «sempre» asks first. The answer goes to the
// watcher, which writes the hook's answer as the Telegram bridge does (via pavarotti); whoever answers first decides. A
// request that ends, here or elsewhere (Telegram, the pane, nobody in time), shows how for a moment, then goes.
const asks = { list: [], cards: new Map(), sent: new Map(), loaded: null };  // pending; id → card; req → id
const ASK_GONE_MS = 4000;  // a card that ended stays this long, saying how
const VERDICT = { y: "sì", a: "sempre", n: "no" };

async function loadAsks() {
  const a = cur.id;
  if (!isAdmin()) return;
  const r = await fetch(at("api/perms")).catch(() => null);
  if (a !== cur.id || !r || !r.ok) return;
  const h = await r.json();
  if (h.pending) showAsks(h.pending);
}
function showAsks(list) {
  if (!isAdmin()) return;
  asks.list = list;
  const now = new Set(list.map((p) => p.id));
  for (const [id, c] of asks.cards) if (!now.has(id) && !c.gone) askEnded(id, null);
  for (const p of list) if (!asks.cards.has(p.id)) asks.cards.set(p.id, askCard(p));
  const box = $("asks");
  box.replaceChildren(...[...asks.cards.values()].map((c) => c.el));
  box.hidden = !asks.cards.size;
  for (const c of asks.cards.values()) c.long.hidden = !c.p.more && c.what.scrollHeight <= c.what.clientHeight;
  room("asks");
  showDlgs();
  trace(`perms n=${list.length}`);
}
function askCard(p) {
  // rules: «sempre»'s, as edited here; views: each rule's block drawn as shown (closing its editor); editing: editors open
  const el = document.createElement("div"), c = { p, el, gone: false, rules: [...p.rules], views: [], editing: 0 };
  el.className = "ask";
  el.dataset.id = p.id;
  const head = document.createElement("p");
  head.className = "ah";
  head.append(Object.assign(document.createElement("b"), { textContent: `🔐 ${p.tool}` }),
              Object.assign(document.createElement("span"), { textContent: ` · ${p.kind === "gate" ? "fuori dalle regole" : "chiede"}`
                + ` · fino alle ${new Date(p.until * 1000).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" })}` }));
  c.what = Object.assign(document.createElement("pre"), { className: "aw", textContent: p.what });
  // iOS shows no scrollbar: that there is more under the box's edge is said. More than the page gets: only «no» from here
  c.long = Object.assign(document.createElement("p"), { className: `al${p.more ? " wrn" : ""}`, hidden: true, textContent: p.more
    ? `troppo lunga per questa pagina, mancano ${p.more} caratteri: da qui solo «no», intera è su Telegram`
    : `${p.what.length} caratteri: scorri il riquadro per leggerli tutti` });
  el.append(head, c.what, c.long);
  if (p.desc) el.append(Object.assign(para(p.desc, true), { className: "ad" }));
  const note = document.createElement("p");
  note.className = "an";
  p.rules.forEach((_, i) => el.append(askRule(c, i)));
  const row = document.createElement("div");
  row.className = "ab";
  c.btns = [...(p.more ? [] : [["y", "✅ sì"], ...(p.rules.length ? [["a", "✅ sempre"]] : [])]), ["n", "❌ no"]].map(([k, label]) => {
    const b = pbtn(label, () => askAnswer(c, k), `k${k}`);
    row.append(b);
    return b;
  });
  c.status = document.createElement("p");
  c.status.className = "as";
  el.append(note, row, c.status);
  c.note = note;
  askCheck(c);
  return c;
}
// One rule of «sempre», as a block: the rule, whole, and «modifica», which puts the rule editor (ruleEditor, the sheet's
// own) in its place; «salva» there changes the rule «sempre» will send, «annulla» leaves it.
function askRule(c, i) {
  const blk = Object.assign(document.createElement("div"), { className: "arule" });
  const view = () => {
    const head = Object.assign(document.createElement("div"), { className: "arh" });
    const edit = pbtn("modifica", () => {
      c.editing++;
      const e = ruleEditor({ value: c.rules[i], check: (v) => askRuleCheck(c, v, i),
        onSave: (v) => { c.rules[i] = v; close(); }, onCancel: () => close() });
      blk.replaceChildren(e);
      blk.dataset.editing = "1";
      e.start();
      askCheck(c);
    }, "am");
    edit.disabled = c.gone || Boolean(c.req);
    head.append(Object.assign(document.createElement("span"), { textContent: "sempre =" }), edit);
    blk.replaceChildren(head, Object.assign(document.createElement("code"), { textContent: c.rules[i] }));
  };
  const close = () => { if (blk.dataset.editing) { delete blk.dataset.editing; c.editing--; } view(); askCheck(c); };
  c.views[i] = close;
  view();
  return blk;
}
// a «sempre» rule: Claude Code's verdict, and whether it is not shown to allow nothing more than the one proposed (the
// server's, ccrules.within): a promise
function askRuleCheck(c, v, i) {
  const say = (k) => {
    const t = vtext(k);
    return t.error ? t : k.broader ? { warning: `più larga di quella proposta (${c.p.rules[i]})` } : t;
  };
  const known = verdicts.get(vkey("allow", v, c.p.rules[i]));
  return known ? say(known) : verdictsFor("allow", [v], [c.p.rules[i]]).then(([k]) => say(k));
}
// the rules «sempre» will send, by their verdicts (the server's): errors (no «sempre»), broader than proposed (a warning,
// «sempre» asks first); until the verdicts come, and while one is being edited, no «sempre» (it would send the rule as
// it was)
function askCheck(c) {
  const my = c.checked = (c.checked || 0) + 1;
  const apply = (vs) => {
    if (my !== c.checked) return;
    const out = [];
    c.broader = c.bad = false;
    vs.forEach((k, i) => {
      const r = c.rules[i], t = vtext(k);
      if (t.error) { c.bad = true; out.push(`${r || "(vuota)"}: ${t.error}`); return; }
      if (k.broader) { c.broader = true; out.push(`${r}: più larga di quella proposta (${c.p.rules[i]})`); }
      else if (t.warning) out.push(`${r}: ${t.warning}`);
    });
    c.verified = true;
    c.note.textContent = out.join(" · ");
    c.note.className = `an${c.bad ? " err" : out.length ? " wrn" : ""}`;
    askButtons(c);
  };
  const known = c.rules.map((r, i) => verdicts.get(vkey("allow", r, c.p.rules[i])));
  if (known.every(Boolean)) return apply(known);  // all known: at once
  c.verified = false;
  askButtons(c);
  verdictsFor("allow", c.rules, c.p.rules).then(apply, (e) => {
    if (my !== c.checked) return;
    c.note.textContent = `verifica non riuscita: ${e.message}`;
    c.note.className = "an err";
    askButtons(c);
  });
}
function askButtons(c) {
  for (const b of c.btns) b.disabled = c.gone || Boolean(c.req) || (b.className === "ka" && (c.bad || c.editing > 0 || !c.verified));
  for (const b of c.el.querySelectorAll(".arule button.am")) b.disabled = c.gone || Boolean(c.req);
}
async function askAnswer(c, choice) {
  if (c.gone || c.req) return;
  const rules = c.rules, edited = choice === "a" && rules.some((r, i) => r !== c.p.rules[i]);
  if (choice === "a" && (c.bad || c.editing || !c.verified)) return;
  if (choice === "a" && c.broader && !confirm("La regola è più larga di quella proposta. La salvo così?")) return;
  const a = cur.id;
  c.req = "…";
  askStatus(c, "invio…");
  const r = await fetch(at("api/perm"), { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: c.p.id, choice, ...(edited ? { rules } : {}) }) }).catch(() => null);
  if (a !== cur.id) return;
  const j = r ? await r.json().catch(() => ({})) : {};
  trace(`perm answer ${choice}${edited ? " edited" : ""} ${r ? r.status : "fail"}`);
  if (r && r.status === 202) { c.req = j.req; asks.sent.set(j.req, c.p.id); return askStatus(c, "inviato: decide l'hook"); }
  c.req = null;
  if (r && r.status === 409) return askEnded(c.p.id, null, "non più in attesa: deciso altrove, o scaduto");
  askStatus(c, `non inviato: ${r ? (j.error || `HTTP ${r.status}`) : "rete"}`, true);
}
function askStatus(c, text, bad = false) {
  c.status.textContent = text;
  c.status.className = `as${bad ? " err" : ""}`;
  askButtons(c);
}
// An answer from here, written or refused by the watcher (api/perm-answer)
function askAnswered(r) {
  const id = asks.sent.get(r.req), c = id && asks.cards.get(id);
  asks.sent.delete(r.req);
  if (!c || c.gone) return;
  c.req = null;
  if (!r.ok) askStatus(c, `non scritto: ${r.error || "?"}`, true);
}
// A request that ended: how (perm-done {choice, by, where}), or only that it left the pending list (d null: how comes
// next, or never)
function askEnded(id, d, text) {
  const c = asks.cards.get(id);
  if (!c) return;
  if (d) {
    const who = [d.by, d.where === "telegram" ? "Telegram" : d.where === "pane" ? "nel pane" : d.where].filter(Boolean).join(", ");
    text = d.choice ? `deciso: ${VERDICT[d.choice]} (${who})` : d.where === "timeout" ? "nessuna risposta in tempo" : "deciso nel pane";
  }
  c.gone = true;
  for (const close of c.views) close();  // an editor open: nothing left to edit
  askStatus(c, text || "non più in attesa");
  clearTimeout(c.t);
  c.t = setTimeout(() => {
    if (asks.list.some((p) => p.id === id)) return;  // back in the list (never: ids are not reused)
    asks.cards.delete(id);
    c.el.remove();
    $("asks").hidden = !asks.cards.size;
    room("asks");
  }, d || text ? ASK_GONE_MS : ASK_GONE_MS * 2);
}
function clearAsks() {
  for (const c of asks.cards.values()) clearTimeout(c.t);
  asks.list = []; asks.cards.clear(); asks.sent.clear();
  $("asks").replaceChildren();
  $("asks").hidden = true;
  room("asks");
  showDlgs();
}

// ---- stopped with Esc: an Esc in the session's terminal is a choice, and after it the engine refuses every prompt that is
// not a person's, so claude-watchd holds the lines of the watches (these messages among them) until someone types there.
// The watcher reads it in claude-watchd's state file (the state's `stopped` {held, since, ids}). A banner over the buttons,
// for everyone: «Sessione fermata con Esc · N messaggi in attesa», by watch; on an admin's page with «Ripristina», which asks
// claude-watchdog (through the watcher) to type a line into the pane under its guards: a person's input, which ends the
// Stop; the lines go in at the end of that turn. Nothing restores it but that tap. The messages of this page among the lines
// held (`ids`) say «in attesa» in place of «ricevuto» until they go in.
const halt = { on: null, ids: new Set(), req: null };  // the state's stopped; its messages held; the request asked from here
function showHalt(s) {
  const ids = new Set((s && s.ids) || []), box = $("halt");
  const moved = ids.size !== halt.ids.size || [...ids].some((i) => !halt.ids.has(i));
  halt.on = s || null;
  halt.ids = ids;
  if (moved) for (const m of msgs.values()) stamp(m);
  if (!s) {
    if (box.hidden) return;
    box.hidden = true;
    halt.req = null;
    haltNote("");
    room("halt");
    return trace("stop off");
  }
  const held = Object.entries(s.held || {}).filter(([, n]) => n > 0), n = held.reduce((x, [, k]) => x + k, 0);
  // how many, by watch: a viewer's page is not told
  $("halttext").textContent = "Sessione fermata con Esc"
    + (n ? ` · ${plural(n, "messaggio", "messaggi")} in attesa (${held.map(([w, k]) => `${k} ${w}`).join(", ")})` : "");
  $("halttext").title = `dalle ${hhmm(s.since)}`;
  $("unstop").hidden = !isAdmin();
  $("unstop").disabled = Boolean(halt.req);
  if (!box.hidden) return;
  box.hidden = false;
  room("halt");
  trace(`stop held=${n} mine=${ids.size}`);
}
function haltNote(text, bad = false) {
  $("haltnote").textContent = text;
  $("haltnote").className = bad ? "err" : "";
}
async function askRestore() {
  if (!isAdmin() || halt.req || !halt.on) return;
  const a = cur.id;
  halt.req = "…";
  $("unstop").disabled = true;
  haltNote("ripristino…");
  const r = await fetch(at("api/unstop"), { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })
    .catch(() => null);
  if (a !== cur.id) return;
  const j = r ? await r.json().catch(() => ({})) : {};
  trace(`unstop ${r ? r.status : "fail"}`);
  if (r && r.status === 202) { halt.req = j.req; return; }
  halt.req = null;
  $("unstop").disabled = false;
  if (r && r.status === 401) return unauthorized();
  haltNote(r && r.status === 409 ? "non è più fermata" : `non chiesto: ${r ? (j.error || `HTTP ${r.status}`) : "rete"}`, !(r && r.status === 409));
}
$("unstop").onclick = askRestore;
// claude-watchdog's answer to a request from this page (the watcher's api/request-done): «Ripristina» or a dialog's option
function requestDone(r) {
  if (r.kind === "dialog") return dialogDone(r);
  if (!r.req || r.req !== halt.req) return;  // another page's
  halt.req = null;
  $("unstop").disabled = false;
  trace(`unstop done ok=${r.ok ? 1 : 0}`);
  haltNote(r.ok ? "ripristinata: i messaggi entrano a fine turno" : `non ripristinata: ${r.why || "?"}`, !r.ok);
}

// ---- dialogs open in the session's terminal (claude-watchdog's `dialog` events, through voce-say): an admin's page only. Each
// is a card over the buttons, its lines as the screen has them and a button per option; a tap asks claude-watchdog (through
// the watcher) to press that option's key, which it does only while the same dialog is on screen. Hidden while a permission
// request waits: that one is the hook's own dialog, and its card, above, answers it with more. A dialog that went (answered
// here or in the pane) says how for a moment, then goes.
const dlgs = { list: [], cards: new Map() };  // on screen, as the server has them; id → card
function showDialogs(list) {
  if (!isAdmin()) return;
  dlgs.list = list;
  const now = new Set(list.map((d) => d.id));
  for (const c of dlgs.cards.values()) if (!now.has(c.d.id) && !c.gone) dialogGone(c);
  for (const d of list) if (!dlgs.cards.has(d.id)) dlgs.cards.set(d.id, dialogCard(d));
  $("dlgs").replaceChildren(...[...dlgs.cards.values()].map((c) => c.el));
  showDlgs();
  trace(`dialogs n=${list.length}`);
}
function showDlgs() {
  const box = $("dlgs"), hide = !dlgs.cards.size || asks.list.length > 0;
  if (box.hidden === hide) return;
  box.hidden = hide;
  room("dialogs");
}
function dialogCard(d) {
  const el = document.createElement("div"), c = { d, el, gone: false, req: null, t: 0 };
  el.className = "ask dlg";
  el.dataset.id = d.id;
  const head = Object.assign(document.createElement("p"), { className: "ah" });
  head.append(Object.assign(document.createElement("b"), { textContent: `❓ ${d.title || "finestra di dialogo"}` }),
              Object.assign(document.createElement("span"), { textContent: " · nel terminale" }));
  el.append(head);
  if (d.lines.length) el.append(Object.assign(document.createElement("pre"), { className: "aw", textContent: d.lines.join("\n") }));
  const row = Object.assign(document.createElement("div"), { className: "ab" });
  c.btns = d.options.map((o) => {
    const b = pbtn(`${o.n}. ${o.label}`, () => dialogAnswer(c, o.n));
    b.dataset.n = o.n;
    row.append(b);
    return b;
  });
  c.status = Object.assign(document.createElement("p"), { className: "as" });
  el.append(row, c.status);
  return c;
}
function dialogStatus(c, text, bad = false) {
  c.status.textContent = text;
  c.status.className = `as${bad ? " err" : ""}`;
  for (const b of c.btns) b.disabled = c.gone || Boolean(c.req);
}
async function dialogAnswer(c, n) {
  if (c.gone || c.req) return;
  const a = cur.id;
  c.req = "…";
  dialogStatus(c, "invio…");
  const r = await fetch(at("api/dialog-answer"), { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: c.d.id, choice: n }) }).catch(() => null);
  if (a !== cur.id) return;
  const j = r ? await r.json().catch(() => ({})) : {};
  trace(`dialog answer ${n} ${r ? r.status : "fail"}`);
  if (r && r.status === 202) { c.req = j.req; return dialogStatus(c, `inviato: ${n}, lo preme il watchdog`); }
  c.req = null;
  if (r && r.status === 409) return dialogGone(c, "non più a schermo");
  if (r && r.status === 401) unauthorized();
  dialogStatus(c, `non inviato: ${r ? (j.error || `HTTP ${r.status}`) : "rete"}`, true);
}
function dialogDone(r) {
  const c = [...dlgs.cards.values()].find((x) => x.req === r.req);
  if (!c) return;  // another page's
  c.req = null;
  trace(`dialog done ok=${r.ok ? 1 : 0}`);
  if (r.ok) return dialogGone(c, "risposto");
  if (r.why === "stale") return dialogGone(c, "non più a schermo");
  dialogStatus(c, `non risposto: ${r.why || "?"}`, true);
}
// gone from the screen (the watchdog's answer to this page, or the server's list without it): how, for a moment
function dialogGone(c, text = "chiusa") {
  const first = !c.gone;
  c.gone = true;
  dialogStatus(c, text);
  if (!first) return;
  c.t = setTimeout(() => {
    dlgs.cards.delete(c.d.id);
    c.el.remove();
    showDlgs();
  }, ASK_GONE_MS);
}
function clearDialogs() {
  for (const c of dlgs.cards.values()) clearTimeout(c.t);
  dlgs.list = []; dlgs.cards.clear();
  $("dlgs").replaceChildren();
  showDlgs();
}

// ---- pictures: a tap on one opens it full screen (#viewer, a <dialog>), with the browser's own pinch zoom: the page's
// viewport, which forbids zooming the app, allows it while the viewer is open. ‹ ›, the arrow keys or a swipe go through
// the conversation's pictures; ✕, Esc, a swipe down or a tap beside the picture closes it.
const viewer = $("viewer"), VP = document.querySelector('meta[name="viewport"]'), VP0 = VP ? VP.content : "";
let pics = [], pic = 0;
// the page's viewport lets a pinch zoom it while a viewer is open (a picture's, a PDF's), and only then
const zoomable = (on) => { if (VP) VP.content = on ? VP0.replace("maximum-scale=1, user-scalable=no", "maximum-scale=8") : VP0; };
function view(img) {
  pics = [...log.querySelectorAll(".msg > img")];
  pic = Math.max(0, pics.indexOf(img));
  zoomable(true);
  showPic();
  if (!viewer.open) viewer.showModal();
  trace(`viewer open n=${pics.length}`);
}
function showPic() {
  viewer.querySelector("img").src = pics[pic].src;
  $("vprev").hidden = pic === 0;
  $("vnext").hidden = pic >= pics.length - 1;
  $("vcount").textContent = pics.length > 1 ? `${pic + 1} / ${pics.length}` : "";
}
function step(d) { if (pics[pic + d]) { pic += d; showPic(); } }
viewer.addEventListener("close", () => { zoomable(false); viewer.querySelector("img").removeAttribute("src"); });
$("vprev").onclick = () => step(-1);
$("vnext").onclick = () => step(1);
$("vclose").onclick = () => viewer.close();
viewer.addEventListener("click", (ev) => { if (ev.target === viewer) viewer.close(); });
viewer.addEventListener("keydown", (ev) => {
  if (ev.key === "ArrowLeft" || ev.key === "ArrowRight") { ev.preventDefault(); step(ev.key === "ArrowLeft" ? -1 : 1); }
});
let swipe = null;
const zoomed = () => Boolean(window.visualViewport && visualViewport.scale > 1.05);  // a drag then pans the picture
viewer.addEventListener("touchstart", (ev) => {
  swipe = ev.touches.length === 1 && !zoomed() ? { x: ev.touches[0].clientX, y: ev.touches[0].clientY } : null;
}, { passive: true });
viewer.addEventListener("touchend", (ev) => {
  const t = ev.changedTouches[0];
  if (!swipe || !t || ev.touches.length) return;
  const dx = t.clientX - swipe.x, dy = t.clientY - swipe.y;
  swipe = null;
  if (Math.abs(dx) > 60 && Math.abs(dx) > 1.5 * Math.abs(dy)) step(dx < 0 ? 1 : -1);
  else if (dy > 80 && dy > 1.5 * Math.abs(dx)) viewer.close();
});

// ---- PDFs: a tap on a PDF's card opens it here, over the app (#pdf, a <dialog>): its pages one under the other, as wide
// as the app's column, with the browser's own pinch zoom, as a picture's. Not a link or a new window: on an iPhone's
// Home-screen app those replace the app with no way back (fileCard); and not WebKit's own view of a PDF in a frame,
// which on an iPhone has shown one page and no scroll (no iPhone here to measure it). PDF.js draws it (pdfjs/, served
// from here), loaded at the first PDF the page opens, never with the page. The bytes are the card's (keptFile): ⤴ gives
// them to the phone within its tap, as the card did (openFile). Each page, as PDF.js reads it, becomes a white sheet of
// its size after the ones before (nothing above the visible part ever moves), drawn as it comes within a screen of the
// visible part (an IntersectionObserver), at the screen's pixels (devicePixelRatio); one that goes farther lets its
// pixels go, so a long PDF holds a few pages' pixels, never all of them. ✕ or Esc closes it: PDF.js's document and its
// worker go, and the log is where it was.
const pdfDlg = $("pdf"), pdfPages = $("pdfpages"), pdfBoxes = new Map();  // a page's sheet → {page, canvas, w, render}
let pdfLib = null;  // a promise of the PDF.js module, made at the first PDF (a failed one is tried again at the next)
let pdfIO = null, pdfRO = null;  // made at the first PDF too
let pdfOn = null;   // the PDF on screen: {e, run, t0, task, n, drawn, first}
let pdfRun = 0;     // one per opening: what a closed one still had on the way is dropped
function pdfjs() {
  if (!pdfLib) {
    pdfLib = import("./pdfjs/pdf.min.mjs").then((m) => {
      m.GlobalWorkerOptions.workerSrc = new URL("pdfjs/pdf.worker.min.mjs", location.href).href;
      return m;
    });
    pdfLib.catch(() => { pdfLib = null; });
  }
  return pdfLib;
}
function pdfSay(text) {
  $("pdfmsg").textContent = text;
  $("pdfmsg").hidden = !text;
}
async function viewPdf(e) {
  const run = ++pdfRun, o = pdfOn = { e, run, t0: performance.now(), task: null, n: 0, drawn: 0, first: false };
  $("pdfname").textContent = e.filename || e.file;
  pdfSay("apro…");
  zoomable(true);
  if (!pdfDlg.open) pdfDlg.showModal();
  pdfPages.scrollTop = 0;
  trace(`pdf open bytes=${e.size}`);
  pdfIO ||= new IntersectionObserver((xs) => { for (const x of xs) (x.isIntersecting ? drawPage : dropPage)(x.target); },
                                     { root: pdfPages, rootMargin: "100% 0px" });  // a screen above and below
  // a new width (the phone turned): the pages drawn are drawn again at it; a pinch changes no width
  pdfRO ||= new ResizeObserver(() => {
    for (const [box, p] of pdfBoxes) if (p.canvas && p.w !== pdfPages.clientWidth) { dropPage(box); drawPage(box); }
  });
  pdfRO.observe(pdfPages);
  try {
    const [lib, f] = await Promise.all([pdfjs(), keptFile(e)]);
    if (run !== pdfRun) return;
    if (!f) { pdfDlg.close(); return; }  // without the key: unauthorized() said so
    const data = new Uint8Array(await f.arrayBuffer());  // PDF.js hands it to its worker: the kept File stays whole
    if (run !== pdfRun) return;
    // isOffscreenCanvasSupported false: PDF.js's worker hands a picture's pixels over, not an ImageBitmap of its own
    // OffscreenCanvas. That ImageBitmap, in WebKit 18.4, came out blank on the first of two pages drawn together that
    // share the picture (a logo, a letterhead), and a few levels off in colour on the others; the pixels are drawn
    // right in WebKit and in Chromium (measured, chr-pdf.py)
    o.task = lib.getDocument({ data, isOffscreenCanvasSupported: false });
    const doc = await o.task.promise;
    o.n = doc.numPages;
    trace(`pdf load ms=${Math.round(performance.now() - o.t0)} pages=${o.n}`);
    for (let i = 1; i <= o.n; i++) {
      const page = await doc.getPage(i);
      if (run !== pdfRun) return;
      const v = page.getViewport({ scale: 1 }), box = document.createElement("div");
      box.className = "pg";
      box.style.aspectRatio = `${v.width} / ${v.height}`;
      pdfBoxes.set(box, { page, canvas: null, w: 0, render: null });
      pdfPages.append(box);
      pdfIO.observe(box);
      if (i === 1) pdfSay("");
    }
  } catch (err) {
    if (run !== pdfRun) return;  // closed meanwhile: its document was destroyed
    trace(`pdf fail ${err.name}`);
    pdfSay(`non riesco a mostrarlo (${err.message || err.name}): ⤴ lo dà a un'altra app`);
  }
}
function drawPage(box) {
  const p = pdfBoxes.get(box);
  if (!p || p.canvas) return;
  const w = pdfPages.clientWidth, c = document.createElement("canvas");
  const vp = p.page.getViewport({ scale: (w * (window.devicePixelRatio || 1)) / p.page.getViewport({ scale: 1 }).width });
  c.width = Math.round(vp.width);
  c.height = Math.round(vp.height);
  Object.assign(p, { canvas: c, w });
  box.append(c);
  const o = pdfOn, r = p.render = p.page.render({ canvas: c, viewport: vp });
  r.promise.then(() => {
    if (p.render === r) p.render = null;
    box.dataset.drawn = "";  // whole (the inspector's, and chr-pdf.py's)
    o.drawn++;
    if (!o.first) { o.first = true; trace(`pdf first ms=${Math.round(performance.now() - o.t0)}`); }
  }, (err) => {
    if (p.render === r) p.render = null;
    if (err.name !== "RenderingCancelledException") trace(`pdf page fail ${err.name}`);
  });
}
// its pixels let go: a canvas sized 0 (WebKit keeps a canvas's memory until then), the page's objects cleaned up
function dropPage(box) {
  const p = pdfBoxes.get(box);
  if (!p || !p.canvas) return;
  if (p.render) p.render.cancel();
  delete box.dataset.drawn;
  p.canvas.width = p.canvas.height = 0;
  p.canvas.remove();
  p.canvas = p.render = null;
  p.page.cleanup();
}
pdfDlg.addEventListener("close", () => {
  const o = pdfOn;
  pdfRun++;
  pdfOn = null;
  if (pdfIO) pdfIO.disconnect();
  if (pdfRO) pdfRO.disconnect();
  let held = 0;
  for (const [box, p] of pdfBoxes) {
    if (p.canvas) held++;
    if (p.render) p.render.cancel();
    if (p.canvas) p.canvas.width = p.canvas.height = 0;
    box.remove();
  }
  pdfBoxes.clear();
  if (o && o.task) o.task.destroy();  // the document, and the worker PDF.js made for it
  zoomable(false);
  if (o) trace(`pdf close drawn=${o.drawn} held=${held}`);
});
$("pdfshare").innerHTML = SHARE_ICON;  // a constant of this file
$("pdfshare").onclick = () => { if (pdfOn) openFile(pdfOn.e); };
$("pdfclose").onclick = () => pdfDlg.close();

// ---- the keyboard. iOS lays the page out on the whole screen whatever its keyboard covers (it ignores
// interactive-widget=resizes-content): only the visual viewport shrinks. A tap on the box got it shown because iOS
// then pans the visual viewport over the page to it; a focus() from the page («rispondi», the swipe) left it under the
// keyboard. So the app (<html>, fixed) is put on the visual viewport at every change of it, whoever focused what: the
// box sits on the keyboard, the header at the top, and the log, shorter, stays at its end. This is the one place that
// follows the keyboard. A pinch magnifies the page and leaves it the same room: the height is the visual viewport's
// times its scale, the top where that room starts. --kbd, the screen under the app, takes the home indicator's inset
// off the bottom over the keyboard. Whole pixels, so a pinch's float noise never lays the page out again.
const vv = window.visualViewport;
let fitted = "", fittedH = 0, kbdPx = 0;  // kbdPx: the keyboard's, for the bar (room) too
function fit() {
  const h = Math.round(vv.height * vv.scale), top = Math.max(0, Math.round(vv.offsetTop + vv.height - h));
  const kbd = Math.max(0, document.documentElement.clientHeight - h);  // the root's: the layout viewport
  if (`${top} ${h} ${kbd}` === fitted) return;
  fitted = `${top} ${h} ${kbd}`;
  const was = fittedH;
  fittedH = h;
  kbdPx = kbd;
  const s = document.documentElement.style;
  s.setProperty("--app-top", `${top}px`);
  s.setProperty("--app-h", `${h}px`);
  s.setProperty("--kbd", `${kbd}px`);
  room("kbd");
  sizePop();
  refitEditors();
  fitMenu(was, h);
  kbdTrace("fit");
}
// for the phone's trace: the layout viewport (innerHeight, the root's height), the visual one, and the box's bottom
// against the visual viewport's bottom (box <= vvb: the box is over the keyboard)
function kbdTrace(why) {
  const n = (x) => (Math.round(x * 10) / 10).toString();
  const v = vv ? `vvh=${n(vv.height)} off=${n(vv.offsetTop)} scale=${n(vv.scale)} vvb=${n(vv.offsetTop + vv.height)}` : "vv=-";
  trace(`kbd ${why} ih=${innerHeight} ch=${document.documentElement.clientHeight} ${v} box=${n($("type").getBoundingClientRect().bottom)}`);
}
if (vv) {
  vv.addEventListener("resize", fit);
  vv.addEventListener("scroll", fit);
  fit();
}
document.addEventListener("focusin", (ev) => { if (ev.target.matches("textarea, input")) kbdTrace("focusin"); });
document.addEventListener("focusout", (ev) => { if (ev.target.matches("textarea, input")) kbdTrace("focusout"); });
$("text").addEventListener("focus", () => room("focus"));
$("text").addEventListener("blur", () => room("focus"));
// A tap on a control while you type leaves the keyboard up, whatever the control, made now or later (the clip, ✕, ⤴,
// a bubble's menu, the player, the header): it never takes the focus from the box (the default of its pointerdown moves
// it there, and the box's blur drops the keyboard), and should the box lose it anyway it gets it back in the same tap.
// Words, pictures and links are no controls: a tap there lets the keyboard go, as Telegram's. Under the clip's menu and
// pickers the keyboard is iOS's: WebKit takes it away while they show, and gives it back to the box that kept the focus.
const CONTROL = "button, [role=slider]";
let keep = false;  // this tap began on a control while the box had the focus
document.addEventListener("pointerdown", (ev) => {
  keep = document.activeElement === $("text") && Boolean(ev.target.closest(CONTROL));
  if (keep) ev.preventDefault();
}, true);
document.addEventListener("click", (ev) => {
  if (keep && document.activeElement !== $("text") && ev.target.closest(CONTROL)) $("text").focus({ preventScroll: true });
  keep = false;
}, true);

// With the keyboard up iOS lets a drag pan the whole app, header and all (the visual viewport moves over the
// page; fit() would bring the app back, a step behind the finger). Only the log scrolls, the box once its lines
// overflow, the panel or a bubble's menu once taller than its room, and the permissions' list and JSON: a drag anywhere
// else is no scroll, and neither is one that pushes any of them past its end, which iOS would hand on to the app.
let touchY = 0;
document.addEventListener("touchstart", (ev) => { touchY = ev.touches[0].clientY; }, { passive: true });
document.addEventListener("touchmove", (ev) => {
  if (ev.target.closest("#viewer, #pdf")) return;  // pinch and pan are the viewer's there, and the pages' scroll
  const y = ev.touches[0].clientY, dy = y - touchY, el = ev.target.closest("#log, #text, #pop, #menu, #praw, #pbody, #asks");
  touchY = y;  // dy > 0: the finger goes down, the content towards its top
  if (!el || el.scrollHeight <= el.clientHeight || (dy > 0 && el.scrollTop <= 0)
      || (dy < 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 1)) ev.preventDefault();
}, { passive: false });

$("session").onclick = () => togglePop("state");  // the budget bar is inside it
$("busy").onclick = $("status").onclick = () => togglePop("state");  // and the glyphs by the name: ✨/⏳/💤, 👂, ⏸…
$("wd").onclick = () => togglePop("watchd");
// pointerdown, not click: iOS sends no click to the document from a tap on plain text
document.addEventListener("pointerdown", (ev) => {
  if (pop && !ev.target.closest(POP_KEEP)) closePop();
});

// «parla» means talk: a «muto» kept from before is lifted with it
$("toggle").onclick = () => {
  if (!st.on && st.muted) setMuted(false);
  setOn(!st.on);
};
// «muto»: kept by this browser too. A sentence being said is dropped, not sent; back on, the noise floor starts again
// from what the microphone hears then, and a reply that waited for that sentence plays.
// Off air the microphone is closed: «muto» is dim, struck through and does nothing (going on air lifts a mute anyway).
function showMute() {
  $("mute").setAttribute("aria-pressed", st.muted);
  $("mute").disabled = !st.on;
  $("toggle").classList.toggle("muted", st.muted);  // on air but muted: the sign's frame, not its light
  $("level").classList.toggle("muted", st.muted);
  render();
}
try { st.muted = localStorage.getItem("voce-mute") === "1"; } catch { /* no storage: not muted */ }
if (st.muted) trace("mute 1 kept");
showMute();
$("mute").onclick = () => setMuted(!st.muted);
function setMuted(m) {
  st.muted = m;
  try { localStorage.setItem("voce-mute", st.muted ? "1" : "0"); } catch { /* for this page only */ }
  trace(`mute ${st.muted ? 1 : 0}`);
  // as «pausa»: muting ends the sentence being said and sends it, it does not throw it away
  const u = st.utt;
  st.utt = null;
  if (st.muted && u && !u.barge && st.ctx) uttSend(u, st.ctx.sampleRate, "muto");
  vadReset();
  st.floor = null;
  showMute();
  pump();
}
$("speak").onclick = async () => {
  const on = !speakOn, a = cur.id;
  const r = await fetch(at("api/speak"), { method: "POST", headers: { "Content-Type": "application/json" },
                                           body: JSON.stringify({ on }) }).catch(() => null);
  trace(`speak ${on ? 1 : 0} ${r ? r.status : "fail"}`);
  if (a !== cur.id) return;
  if (r && r.ok) {
    speakOn = on;
    showSpeak();
    if (!on) stopReply("speak");
    conv(on ? "risposte a voce" : "risposte solo scritte");
  } else if (r && r.status === 401) unauthorized();
  else conv("voce: non cambiata, errore", true);
};
showSpeak();
// the clip: the phone's own picker. box=1: the box kept the focus, and iOS gives it the keyboard back after the picker
$("pick").onclick = () => {
  trace(`pick box=${document.activeElement === $("text") ? 1 : 0}`);
  $("file").click();
};
$("file").addEventListener("cancel", () => trace("pick cancel"));
$("file").onchange = () => {
  trace(`pick files=${$("file").files.length}`);
  for (const f of $("file").files) take(f, "pick");
  $("file").value = "";
};
// files pasted (into the box, on iOS) are attached, not pasted as text
document.addEventListener("paste", (ev) => {
  const files = [...(ev.clipboardData ? ev.clipboardData.items : [])].filter((i) => i.kind === "file").map((i) => i.getAsFile());
  if (files.filter((f) => take(f, "paste")).length) ev.preventDefault();
  setTimeout(grow);
});
$("type").onsubmit = (ev) => {
  ev.preventDefault();
  if (attached.length) sendFiles(attached.map((a) => a.f), $("text").value.trim());
  else send($("text").value);
  unattach();
  clearBox();
};
// The box grows with its lines, as Telegram's, up to its CSS max-height (4 lines), then scrolls. The return key
// makes a new line (the iOS keyboard has no other); «invia» sends, or ⌘/Ctrl+Enter from a real keyboard.
function grow() {
  const t = $("text");
  t.style.height = "auto";
  t.style.height = `${t.scrollHeight + t.offsetHeight - t.clientHeight}px`;
}
function clearBox() { $("text").value = ""; grow(); }
// keyup and paste too: on the iPhone the box was seen two lines tall round one line of text (cause unknown)
$("text").addEventListener("input", grow);
$("text").addEventListener("keyup", grow);
$("text").addEventListener("keydown", (ev) => {
  if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey)) { ev.preventDefault(); $("type").requestSubmit(); }
});

// ---- notifications: Web Push, for a Home-screen app (iOS 16.4+; a Safari tab has no PushManager)

const canPush = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

// The device's subscription goes to every agent this page opens: a reply of one not in front comes as a notification.
async function keepSub(sub) {
  for (const a of agents.length ? agents.map((x) => x.id) : [cur.id]) {
    const r = await fetch(at("api/push", a), { method: "POST", headers: { "Content-Type": "application/json" },
                                               body: JSON.stringify(sub.toJSON()) });
    trace(`push sub ${r.status}${a === cur.id ? "" : ` ${a}`}`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
  }
}

// At the start: a subscription is posted again (the server may have lost it); without one, «notifiche», once
// the server's key is here: iOS wants subscribe() straight from the tap, nothing awaited before it.
let pushReg = null, pushKey = null;
async function pushCheck() {
  if (!canPush) return;
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  trace(`push ${Notification.permission} sub=${sub ? 1 : 0}`);
  if (sub) return keepSub(sub);
  if (Notification.permission === "denied") return;
  const r = await fetch(at("api/push"));
  if (!r.ok) return;
  const key = (await r.json()).key.replace(/-/g, "+").replace(/_/g, "/");
  [pushReg, pushKey] = [reg, Uint8Array.from(atob(key), (c) => c.charCodeAt(0))];
  $("notify").hidden = false;
}

// In front, the agent's notifications are read: they go, as Telegram's do; the other agents' stay, and so does the count
// on the app's icon of those with a dot. With each history (load): a page back in front knows what came meanwhile, and
// what its person saw elsewhere, only from the list it brings.
function unnotify() {
  if (canPush) navigator.serviceWorker.ready.then((reg) => reg.getNotifications())
    .then((ns) => ns.forEach((n) => { if (!(n.data && n.data.agent) || n.data.agent === cur.id) n.close(); })).catch(() => {});
  unbadge().catch(() => {});
}

// The app icon's badge (sw.js counts the pushed replies per agent): the agent in front has none left, nor has an agent
// this page no longer opens, nor one without its dot, whose replies this person saw on another device: this one learns
// it here, when the app opens (nothing tells a closed app). The badge is the rest, or nothing. Where there is no
// Badging API, nothing.
async function unbadge() {
  if (!navigator.setAppBadge || !window.caches) return;
  const store = await caches.open("voce-badge"), r = await store.match("counts"), n = r ? await r.json() : {};
  for (const id of Object.keys(n)) if (id === cur.id || (agents.length && !agents.some((a) => a.id === id && isUnread(a)))) delete n[id];
  await store.put("counts", new Response(JSON.stringify(n)));
  const sum = Object.values(n).reduce((a, b) => a + b, 0);
  await (sum ? navigator.setAppBadge(sum) : navigator.clearAppBadge());
}

// subscribe() asks for the permission itself
$("notify").onclick = async () => {
  try {
    await keepSub(await pushReg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: pushKey }));
    $("notify").hidden = true;
    conv("notifiche attive");
  } catch (err) {
    const perm = Notification.permission;
    trace(`push fail ${err.name} ${err.message} permission=${perm}`);
    $("notify").hidden = perm === "denied";
    conv(perm === "granted" ? `notifiche: ${err.message || err.name}` : "notifiche non permesse", true);
  }
};
// In the background iOS leaves the microphone stuck: «pausa», and back in front a tap on «parla», which
// iOS needs to open audio again anyway. The event stream closes too, so that the server pushes the replies;
// back in front it opens again, its history brings what came meanwhile, and that plays, as in any «pausa». The player's
// track is left playing: whether iOS lets it go on shows in the trace (its time at each change, a pause while hidden).
// The context never goes to the background running, in «pausa» too (where a reply resumed it): iOS stops rendering a
// running context there and, back in front, it still says `running`, renders nothing, and resume() does nothing to it;
// each reply started on it timed out, and only a suspend and a resume brought it back (trace, 2026-12-06). Suspended,
// it comes back with the reply that resumes it. A reply playing in «pausa» goes back to the queue for the return.
document.addEventListener("visibilitychange", () => {
  const tr = bar.url ? ` track=${audio.paused ? "paused" : "playing"} t=${audio.currentTime.toFixed(1)}` : "";
  trace(`visible ${document.visibilityState} ctx=${st.ctx ? st.ctx.state : "-"} clock=${ctxClock()} mic=${st.stream ? 1 : 0} ` +
        `as=${sessionState()}${tr}`);
  if (document.visibilityState !== "visible") {
    if (st.on) setOn(false, "hidden");  // as a tap on «pausa»: the reply stops, the context is suspended
    else if (st.ctx) {
      holdReply();
      st.ctx.suspend().catch(() => {});
    }
    if (es) es.close();
    return;
  }
  if (!es || es.readyState === EventSource.CLOSED) connect();
  pump();
});
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
  // a tap on another agent's notification, with this page open: that agent in front
  navigator.serviceWorker.addEventListener("message", (ev) => { if (ev.data && ev.data.agent) switchTo(ev.data.agent); });
}

// In front at the start: the agent of a notification's tap (#<id>), else the one in front last time, if this page's link
// opens it; else the page's own. The subscription is posted once the list is known: it goes to every agent of it.
async function start() {
  let want = location.hash.slice(1);
  if (want) history.replaceState(null, "", location.pathname + location.search);
  try { want ||= localStorage.getItem(`voce-agent-${home}`) || ""; } catch { /* no storage: the page's own */ }
  trace(`start home=${home} want=${want || "-"} vis=${document.visibilityState}`);
  if (want && want !== home) {
    // the list alone first: the page's own agent shown on the way would count its replies as seen
    const r = await fetch(at("api/history")).catch(() => null);
    const h = r && r.ok ? await r.json().catch(() => null) : null;
    if (h && h.agents) showAgents(h.agents);
    if (agents.some((a) => a.id === want)) return switchTo(want);
  }
  connect();
  await load();
}
render();
start().then(() => pushCheck()).catch(() => {});
