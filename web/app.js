"use strict";
// voce — the page. It listens with the phone's own speech recognition (it-IT), sends each final sentence
// to the server as text, and speaks the replies with the phone's own synthesis. No audio reaches the server.
//
// iOS, measured: `continuous` is ignored, recognition ends after the first final result, so it is started
// again on `end` (not while a reply is being spoken, not after «pausa»). Two start() in a row fail with
// "aborted: Another request is started": `st.listening` guards it.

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
};
const msgs = new Map();  // id → {e, el, state}
const RANK = { "non inviato": 0, inviato: 1, ricevuto: 2, risposta: 3 };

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
  if (st.listening && st.rec) st.rec.abort();  // the microphone must not hear the reply
  const u = new SpeechSynthesisUtterance(st.queue.shift());
  u.lang = "it-IT";
  const v = voice();
  if (v) u.voice = v;
  let done = false, quiet = 0, guard = 0;
  const finish = () => {
    if (done) return;
    done = true;
    clearInterval(guard);
    st.speaking = false;
    render();
    if (st.queue.length) pump(); else listen();
  };
  u.onend = finish;
  u.onerror = finish;
  // `end` does not always come on iOS: stop waiting once the synthesis has been quiet for a second
  guard = setInterval(() => { quiet = tts.speaking || tts.pending ? 0 : quiet + 1; if (quiet >= 2) finish(); }, 500);
  render();
  tts.speak(u);
}

// ---- listening

function listen() {
  if (!st.on || st.speaking || st.listening || !SR) return render();
  const r = new SR();
  r.lang = "it-IT";
  r.continuous = true;
  r.interimResults = true;
  r.onresult = (ev) => {
    if (r !== st.rec) return;
    st.errors = 0;
    let interim = "";
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      const res = ev.results[i];
      if (res.isFinal) send(res[0].transcript);
      else interim += res[0].transcript;
    }
    setInterim(interim);
    if (!interim) pump();
  };
  r.onerror = (ev) => {
    if (r !== st.rec) return;
    if (["not-allowed", "service-not-allowed", "audio-capture"].includes(ev.error)) {
      setOn(false);
      return conv(`microfono: ${ev.error}`, true);
    }
    if (ev.error !== "no-speech" && ev.error !== "aborted") { st.errors++; conv(`riconoscimento: ${ev.error}`, true); }
  };
  r.onend = () => {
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

async function wakeLock() {
  try {
    if ("wakeLock" in navigator && !st.wake) {
      st.wake = await navigator.wakeLock.request("screen");
      st.wake.addEventListener("release", () => { st.wake = null; });
    }
  } catch { /* not granted: the screen may lock, and iOS then closes the microphone */ }
}

function setOn(on) {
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
