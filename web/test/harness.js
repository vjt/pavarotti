// the voce page in jsdom with stub audio, shared by the tests: page(appPath, htmlPath, opts)
// Run from this directory, with bun (jsdom 24: 31 breaks under bun), e.g. in docker:
//   docker run --rm --user $(id -u):$(id -g) -v $PWD:/t -w /t oven/bun:1 bun install
//   docker run --rm --user $(id -u):$(id -g) -v $PWD:/t -v $PWD/..:/w:ro -w /t oven/bun:1 bun test-keyboard.js /w/app.js /w/index.html
// Each test prints ok/FAIL lines and <passed>/<total>. chr-keyboard.py is the keyboard in real Chromium (Playwright).
const { JSDOM } = require("jsdom");
const fs = require("fs");
function page(appPath, htmlPath, opts = {}) {
  // opts.app: the script's text as a test needs it (jsdom runs no import(): test-pdf.js hands PDF.js in its place)
  const APP = (opts.app || ((t) => t))(fs.readFileSync(appPath, "utf8"));
  // id="send" renamed for jsdom only: under bun a named element hides a global function of the same name;
  // real browsers resolve the function first, and app.js never looks the button up by id
  const HTML = fs.readFileSync(htmlPath, "utf8").replace("{{title}}", opts.title || "x").replace("{{avatar}}", opts.avatar ? '<img id="avatar" src="icon-180.png" alt="">' : "x")
    .replace(/\{\{\w+\}\}/g, "x").replace('<script src="app.js"></script>', "")
    .replace('id="send"', 'id="sendbtn"');
  const dom = new JSDOM(HTML, { runScripts: "dangerously", url: opts.url || "https://x/a/claude/" });
  const w = dom.window;
  const P = { urls: [], streams: [], traces: [], posts: [], hidden: false, dur: 0.05, ctx: null, es: null, lvl: null, procs: [], nodes: [], fetchDelay: 0 };
  if (opts.storage) w.localStorage.setItem("voce-nr", opts.storage);
  if (opts.mute) w.localStorage.setItem("voce-mute", opts.mute);
  for (const [k, v] of Object.entries(opts.local || {})) w.localStorage.setItem(k, v);
  P.w = w;
  // jsdom lays nothing out, so it has no scrollIntoView: here it records which element asked, and does nothing
  P.scrolled = [];
  w.Element.prototype.scrollIntoView = function () { P.scrolled.push(this); };
  if (opts.before) opts.before(P);
  if (opts.sw) Object.defineProperty(w.navigator, "serviceWorker", { value: opts.sw(P) });
  Object.defineProperty(w.document, "hidden", { get: () => P.hidden, configurable: true });
  Object.defineProperty(w.document, "visibilityState", { get: () => (P.hidden ? "hidden" : "visible"), configurable: true });
  P.setHidden = (h) => { P.hidden = h; w.document.dispatchEvent(new w.Event("visibilitychange")); };
  w.fetch = async (url, opt) => {
    P.urls.push({ url: String(url), method: (opt && opt.method) || "GET", body: opt && opt.body });
    if (opts.route) { const r = await opts.route(String(url), opt, P); if (r !== undefined) return r; }
    url = String(url).replace(/^\/a\/claude\//, "");  // the page asks under its agent's path
    if (url === "api/trace") { P.traces.push(JSON.parse(opt.body).ev.replace(/^\S+ /, "")); return { ok: true }; }
    if (url === "api/history") return { ok: true, status: 200, json: async () => ({ entries: [] }) };
    if (url.startsWith("voice/")) {
      if (P.fetchDelay) await new Promise((r) => setTimeout(r, P.fetchDelay));
      return { ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(8) };
    }
    if (url.startsWith("rnnoise/")) { P.wasmUrl = url; return { ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(8) }; }
    if (url.startsWith("api/audio")) { P.posts.push(url); return { ok: true, status: 202, json: async () => ({ entry: { id: `a${P.posts.length}`, who: "user", text: "", audio: true, time: 0 } }) }; }
    return { ok: true, status: 200, json: async () => ({}) };
  };
  class ES { constructor(u) { this.url = u; this.l = {}; this.readyState = 1; P.es = this; P.streams.push(this); } addEventListener(n, f) { this.l[n] = f; }
    emit(n, d) { this.l[n]({ data: JSON.stringify(d) }); } close() { this.readyState = 2; } }
  ES.CLOSED = 2;
  w.EventSource = ES;
  w.ResizeObserver = w.ResizeObserver || class { observe() {} };  // a test's own (before), with a layout of its own
  const realSI = w.setInterval;
  w.setInterval = (f, ms) => { if (ms === 5000) { P.lvl = f; return 0; } return realSI(f, ms); };
  class Ctx {
    constructor(o) { this.opts = o; this.state = "suspended"; this.currentTime = 0; this.sampleRate = opts.rate || 48000; this.destination = {};
      this.resumes = []; this.resumeOk = true; this.sources = []; P.ctx = this;
      if (opts.worklet !== false) this.audioWorklet = { addModule: async (u) => { P.module = u; if (opts.worklet === "fail") throw new Error("no module"); } }; }
    set(s) { if (this.state === s) return; this.state = s; if (this.onstatechange) this.onstatechange(); }
    resume() {
      this.resumes.push({ hidden: P.hidden });
      if (!this.resumeOk) return Promise.reject(Object.assign(new Error("x"), { name: "InvalidStateError" }));
      return Promise.resolve().then(() => this.set("running"));
    }
    suspend() { return Promise.resolve().then(() => this.set("suspended")); }
    createGain() { return { gain: { value: 1 }, connect() {} }; }
    decodeAudioData(buf, ok) { setTimeout(() => ok({ duration: P.dur }), 5); }
    createBufferSource() {
      const ctx = this;
      const s = { started: false, stopped: false, connect() {},
        start() { this.started = true; this.ctxAtStart = ctx.state; },
        stop() { if (!this.started) throw new Error("not started"); this.stopped = true; if (this.onended) setTimeout(this.onended, 0); } };
      this.sources.push(s);
      return s;
    }
    createMediaStreamSource() { const s = { to: [], connect(n) { s.to.push(n); }, disconnect() { s.gone = true; } }; P.src = s; return s; }
    createScriptProcessor(n, ins) { const p = { ins, connect() {}, disconnect() { p.gone = true; } }; P.procs.push(p); return p; }
  }
  w.AudioContext = Ctx;
  w.AudioWorkletNode = class {
    constructor(ctx, name, o) { this.name = name; this.o = o; this.to = []; this.port = {}; P.nodes.push(this);
      setTimeout(() => this.port.onmessage({ data: opts.workletError ? { error: "LinkError: x" } : { ready: true, clock: "perf" } }), 0); }
    connect(n) { this.to.push(n); } disconnect() { this.to = []; }
  };
  P.gum = 0;
  Object.defineProperty(w.navigator, "mediaDevices", { value: { getUserMedia: async () => {
    P.gum++;
    const t = { muted: false, readyState: "live", addEventListener() {}, stop() { this.readyState = "ended"; }, getSettings: () => ({}) };
    return { getTracks: () => [t], getAudioTracks: () => [t] };
  } } });
  const live = () => P.procs.filter((x) => !x.gone).pop();
  // n frames of a level in dB, voice probability vp, through the live processor
  P.feed = (db, n, vp = 0) => {
    const p = live();
    const a = Math.pow(10, db / 20), x = new Float32Array(2048).fill(a), v = new Float32Array(2048).fill(vp);
    for (let i = 0; i < n; i++) p.onaudioprocess({ inputBuffer: { getChannelData: (c) => (c ? v : x) } });
  };
  // real samples (and voice probabilities), 2048 at a time
  P.feedReal = (x, v) => {
    const p = live();
    for (let i = 0; i + 2048 <= x.length; i += 2048) {
      const a = x.subarray(i, i + 2048), b = v ? v.subarray(i, i + 2048) : a;
      p.onaudioprocess({ inputBuffer: { getChannelData: (c) => (c ? b : a) } });
    }
  };
  P.tap = () => w.document.getElementById("toggle").click();
  P.voice = (id) => P.es.emit("voice", { id, url: `voice/${id}.wav` });
  P.has = (re) => P.traces.some((t) => re.test(t));
  P.st = () => w.__st();
  const sc = w.document.createElement("script");
  sc.textContent = APP + "\n;window.__st = () => st;";
  w.document.body.append(sc);
  P.w = w;
  return P;
}
// api/rules in the page tests: on the real server claude-tgbot's ccrules.py answers it (test-settings.py and test-perms.py
// check that, with the 41-rule corpus); here only the verdicts these tests need, every other rule valid, Tool(x) shown as
// Tool and x. No grammar: a table.
const FAKE_VERDICTS = { "bash(lower)": { error: "lowercase_tool" }, "bash(ls)": { error: "lowercase_tool" },
  "bash(git push)": { error: "lowercase_tool" }, "Read(//scratch/docs/**": { error: "malformed" },
  "Bash(git * status)": { warning: "bash_star_before", args: { cmd: "git" } } };
const FAKE_WITHIN = new Set(["Bash(git push origin *)\u0000Bash(git push *)"]);
function fakeRules(body) {
  return { verdicts: body.rules.map((r, i) => {
    const m = /^([^(]+)\((.*)\)$/.exec(r), v = FAKE_VERDICTS[r] || {};
    return { tool: m ? m[1] : r, pattern: m ? m[2] : "", error: v.error || null, warning: v.warning || null, args: v.args || {},
      message: null, ...(body.proposed ? { broader: r !== body.proposed[i] && !FAKE_WITHIN.has(`${r}\u0000${body.proposed[i]}`) } : {}) };
  }) };
}

module.exports = { page, fakeRules, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };
