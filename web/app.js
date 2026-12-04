"use strict";
// voce — the page. It listens with the phone's own speech recognition (it-IT), sends each final sentence
// to the server as text, and speaks the replies with the phone's own synthesis. No audio reaches the server.
//
// iOS, measured: `continuous` is ignored, recognition ends after the first final result, so it is started
// again on `end` (not while a reply is being spoken, not after «pausa»). Two start() in a row fail with
// "aborted: Another request is started": `st.listening` guards it.
//
// Measured on an iPhone (trace): a recognition started in the ~15 s after a reply was spoken comes up deaf,
// microphone on and no event, even when started from a tap. So the recognition is not stopped for the
// reply: it keeps running, and what it hears while the reply is spoken (and MUTE_MS after) is dropped.
// One that has heard nothing for DEAF_MS is let go and started again. Every microphone and voice event goes to the server
// log (/api/trace, names and numbers only): what the phone does is otherwise invisible.

const AFTER_TTS_MS = 800;
const DEAF_MS = 8000;
const MUTE_MS = 1000;

const $ = (id) => document.getElementById(id);
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const tts = "speechSynthesis" in window ? window.speechSynthesis : null;

const st = {
  on: false,         // «parla» pressed and not paused
  rec: null,         // the current recognition object; events from older ones are ignored
  listening: false,  // start() called, `end` not seen yet
  interim: "",       // words heard, not final yet
  speaking: false,   // a reply is being spoken
  queue: [],         // replies waiting to be spoken
  errors: 0,         // recognition errors in a row: the restart backs off
  wake: null,        // screen wake lock: a locked screen closes the microphone
  conv: "",          // last thing that happened to the conversation
  bad: false,
  loaded: false,     // history shown once: later loads (reconnections) speak what they bring
  heard: 0,          // when the current recognition started or last gave a result
  mute: 0,           // results before this time are the reply heard by the microphone: dropped
  n: 0,              // recognitions started, to tell their events apart in the trace
};
const msgs = new Map();  // id → {e, el, state}
const RANK = { "non inviato": 0, inviato: 1, ricevuto: 2, risposta: 3 };

function trace(ev) {
  fetch("/api/trace", {
    method: "POST", headers: { "Content-Type": "application/json" }, keepalive: true,
    body: JSON.stringify({ ev: `${(performance.now() / 1000).toFixed(2)} ${ev}` }),
  }).catch(() => {});
}

// ---- status line: «microphone · conversation»

function render() {
  const mic = !st.on ? "pausa" : st.speaking ? "risposta" : st.listening ? "ascolto" : "…";
  const s = $("status");
  s.textContent = st.conv ? `${mic} · ${st.conv}` : mic;
  s.classList.toggle("bad", st.bad);
}
function conv(text, bad = false) { st.conv = text; st.bad = bad; render(); }
function setInterim(text) { st.interim = text; $("interim").textContent = text; }

// ---- conversation

function stamp(m) {
  const t = new Date(m.e.time).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
  const state = m.e.who === "user" && m.state ? ` · ${m.state === "risposta" ? "risposto" : m.state}` : "";
  m.el.querySelector("small").textContent = t + state;
}

// Shows a message once (it can come from the POST, the event stream and the history); true if new.
function upsert(e, state) {
  let m = msgs.get(e.id);
  const isNew = !m;
  if (isNew) {
    const el = document.createElement("div");
    el.className = `msg ${e.who === "claude" ? "claude" : "user"}`;
    el.append(document.createTextNode(e.text), document.createElement("small"));
    m = { e, el, state: e.answered ? "risposta" : e.who === "user" ? "inviato" : "" };
    msgs.set(e.id, m);
    $("log").append(el);
    $("log").scrollTop = $("log").scrollHeight;
  }
  if (state && (RANK[state] ?? 0) > (RANK[m.state] ?? -1)) m.state = state;
  stamp(m);
  return isNew;
}

function failed(text) {
  const el = document.createElement("div");
  el.className = "msg user";
  el.append(document.createTextNode(text), document.createElement("small"));
  el.querySelector("small").textContent = "non inviato · tocca per riprovare";
  el.onclick = () => { el.remove(); send(text); };
  $("log").append(el);
  $("log").scrollTop = $("log").scrollHeight;
}

function unauthorized() { conv("serve il link con la chiave", true); }

async function send(text) {
  text = text.trim();
  if (!text) return;
  conv("invio…");
  try {
    const r = await fetch("/api/say", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }),
    });
    if (r.status === 401) { unauthorized(); failed(text); return; }
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    upsert((await r.json()).entry, "inviato");
    if (RANK[st.conv] === undefined || RANK[st.conv] < RANK.inviato) conv("inviato");
  } catch (err) {
    conv(`invio fallito: ${err.message}`, true);
    failed(text);
  }
}

async function load() {
  try {
    const r = await fetch("/api/history");
    if (r.status === 401) return unauthorized();
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    for (const e of (await r.json()).entries) {
      if (upsert(e) && st.loaded && e.who === "claude") enqueue(e.text);
    }
    st.loaded = true;
    if (st.bad) conv("");
  } catch (err) {
    conv(`storia: ${err.message}`, true);
  }
}

// ---- event stream

let es = null;
function connect() {
  es = new EventSource("/api/events");
  es.addEventListener("msg", (ev) => {
    const e = JSON.parse(ev.data);
    if (upsert(e) && e.who === "claude") { conv("risposta"); enqueue(e.text); }
  });
  es.addEventListener("status", (ev) => {
    const s = JSON.parse(ev.data);
    const m = msgs.get(s.id);
    if (m) upsert(m.e, s.state);
    if (s.state !== "risposta") conv(s.state);
  });
  es.onopen = () => { if (st.bad) conv(""); load(); };  // fills in what came while disconnected
  es.onerror = async () => {
    if (es.readyState !== EventSource.CLOSED) return conv("riconnessione…", true);
    // closed for good: the server said no, or it is down
    const r = await fetch("/api/history").catch(() => null);
    if (r && r.status === 401) return unauthorized();  // no use retrying without the key
    conv("collegamento perso", true);
    setTimeout(connect, 5000);
  };
}

// ---- speaking

function voice() {
  const it = tts.getVoices().filter((v) => v.lang.replace("_", "-").toLowerCase().startsWith("it"));
  return it.find((v) => /alice/i.test(v.name)) || it[0] || null;
}

function enqueue(text) {
  if (!st.on || !tts) return;  // in pausa the replies are only shown
  st.queue.push(text);
  pump();
}

function pump() {
  if (!st.on || st.speaking || !st.queue.length || st.interim) return;  // never over a sentence being said
  st.speaking = true;
  st.mute = Infinity;  // the microphone stays open (see the top) and must not take the reply for the user
  setInterim("");
  const u = new SpeechSynthesisUtterance(st.queue.shift());
  u.lang = "it-IT";
  const v = voice();
  if (v) u.voice = v;
  let done = false, quiet = 0, guard = 0;
  const finish = (how) => {
    if (done) return;
    done = true;
    trace(`tts ${how}`);
    clearInterval(guard);
    st.speaking = false;
    st.mute = Date.now() + MUTE_MS;
    st.heard = Date.now();
    render();
    if (st.queue.length) pump(); else setTimeout(listen, AFTER_TTS_MS);
  };
  u.onend = () => finish("end");
  u.onerror = (ev) => finish(`error ${ev.error}`);
  // `end` does not always come on iOS: stop waiting once the synthesis has been quiet for a second
  guard = setInterval(() => { quiet = tts.speaking || tts.pending ? 0 : quiet + 1; if (quiet >= 2) finish("quiet"); }, 500);
  render();
  trace(`tts speak voice=${v ? v.name : "-"}`);
  tts.speak(u);
}

// ---- listening

function listen() {
  if (!st.on || st.speaking || st.listening || !SR) return render();
  const r = new SR();
  const n = ++st.n;
  for (const e of ["start", "audiostart", "soundstart", "speechstart", "speechend", "soundend", "audioend"]) {
    r.addEventListener(e, () => trace(`rec${n} ${e}${r === st.rec ? "" : " (old)"}`));
  }
  r.lang = "it-IT";
  r.continuous = true;
  r.interimResults = true;
  r.onresult = (ev) => {
    if (r !== st.rec) return trace(`rec${n} result (old)`);
    if (Date.now() < st.mute) return trace(`rec${n} result muted`);
    st.errors = 0;
    st.heard = Date.now();
    let interim = "";
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      const res = ev.results[i];
      if (res.isFinal) send(res[0].transcript);
      else interim += res[0].transcript;
    }
    trace(`rec${n} result final=${ev.results[ev.results.length - 1].isFinal} interim=${interim.length}`);
    setInterim(interim);
    if (!interim) pump();
  };
  r.onerror = (ev) => {
    trace(`rec${n} error ${ev.error}${r === st.rec ? "" : " (old)"}`);
    if (r !== st.rec) return;
    if (["not-allowed", "service-not-allowed", "audio-capture"].includes(ev.error)) {
      setOn(false);
      return conv(`microfono: ${ev.error}`, true);
    }
    if (ev.error !== "no-speech" && ev.error !== "aborted") { st.errors++; conv(`riconoscimento: ${ev.error}`, true); }
  };
  r.onend = () => {
    trace(`rec${n} end${r === st.rec ? "" : " (old)"}`);
    if (r !== st.rec) return;
    st.listening = false;
    setInterim("");
    render();
    if (!st.on) return;
    pump();
    setTimeout(listen, Math.min(5000, 250 * 2 ** st.errors));
  };
  st.rec = r;
  st.listening = true;
  st.heard = Date.now();
  trace(`rec${n} listen`);
  try {
    r.start();
  } catch (err) {
    st.listening = false;
    st.errors++;
    conv(`microfono: ${err.message}`, true);
    setTimeout(listen, Math.min(5000, 250 * 2 ** st.errors));
  }
  render();
}

// A recognition that hears nothing for DEAF_MS is let go (its late events are ignored) and a new one
// started. Not while words are coming in: those reset `heard`.
setInterval(() => {
  if (!st.on || st.speaking || !st.listening || !st.rec || st.interim || Date.now() - st.heard < DEAF_MS) return;
  const r = st.rec;
  trace(`rec${st.n} deaf: restart`);
  st.rec = null;
  st.listening = false;
  r.abort();
  listen();
}, 1000);

async function wakeLock() {
  try {
    if ("wakeLock" in navigator && !st.wake) {
      st.wake = await navigator.wakeLock.request("screen");
      st.wake.addEventListener("release", () => { st.wake = null; });
    }
  } catch { /* not granted: the screen may lock, and iOS then closes the microphone */ }
}

function setOn(on) {
  trace(on ? "tap parla" : "tap pausa");
  st.on = on;
  $("toggle").textContent = on ? "pausa" : "parla";
  $("toggle").classList.toggle("on", on);
  if (on) {
    // iOS lets a page speak only after a first speak() inside a tap: this one, empty
    if (tts) tts.speak(new SpeechSynthesisUtterance(""));
    if (!SR) conv("questo browser non riconosce la voce: scrivi", true);
    st.errors = 0;
    wakeLock();
    listen();
  } else {
    st.queue = [];
    if (tts) tts.cancel();
    st.speaking = false;
    const r = st.rec;
    st.rec = null;
    st.listening = false;
    if (r) r.abort();
    setInterim("");
    if (st.wake) st.wake.release().catch(() => {});
  }
  render();
}

// ---- wiring

$("toggle").onclick = () => setOn(!st.on);
$("type").onsubmit = (ev) => {
  ev.preventDefault();
  send($("text").value);
  $("text").value = "";
};
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  if (es && es.readyState === EventSource.CLOSED) connect();
  if (st.on) { wakeLock(); setTimeout(listen, 300); }
});
if (tts) tts.onvoiceschanged = () => {};  // some engines load the voice list only once asked
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});

render();
load();
connect();
