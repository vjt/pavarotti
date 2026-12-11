// the session's watches and scheduled tasks (claude-watchd, the state's `watchd`): the counter right of the bars, the
// panel with its two tabs. usage: bun test-watchd.js <app.js> <index.html> (times on the clock of the process, any TZ)
const { page: open, sleep } = require("./harness.js");
const [appPath, htmlPath] = process.argv.slice(2);
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : "  " + extra}`); };
const now = () => Math.floor(Date.now() / 1000);

function page() {
  const P = open(appPath, htmlPath);
  const d = P.w.document, pop = d.getElementById("pop");
  Object.assign(P, { d, pop, $: (id) => d.getElementById(id) });
  P.ev = (obj) => P.es.emit("agent", obj);
  P.down = (el) => el.dispatchEvent(new P.w.Event("pointerdown", { bubbles: true }));
  P.up = (el) => el.dispatchEvent(new P.w.Event("pointerup", { bubbles: true }));
  P.tap = (el) => { P.down(el); P.up(el); el.click(); };
  P.tabs = () => [...pop.querySelectorAll(".tabs button")].map((b) => `${b.textContent}${b.getAttribute("aria-selected") === "true" ? "*" : ""}`);
  P.items = () => [...pop.querySelectorAll(".item")].map((i) => [...i.children].map((p) => p.textContent));
  return P;
}

const BASE = (o = {}) => ({ used: 120000, window: 1000000, model: "claude-opus-5-5", busy: false, ...o });
// on the clock of the process: tomorrow 09:00, the next Monday 09:00, and 200 days on, as epochs
const at = (days, h, m) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(h, m, 0, 0); return Math.floor(d / 1000); };
const daysToMon = ((8 - new Date().getDay()) % 7) || 7;  // the next Monday, never today
const TOMORROW = at(1, 9, 0), MONDAY = at(daysToMon, 9, 0), FAR = at(200, 9, 30);
const PROMPT = "renew the certificate for the test host, then reply with its new expiry date and the serial; " +
  "if the renewal fails, keep the old one and say why in one line";
const WATCHES = () => [
  { name: "bot", state: "up", since: now() - 7230, lines: 41, restarts: 0, last: now() - 185 },
  { name: "alarms", state: "up", since: now() - 3600, lines: 1, restarts: 0, last: now() - 3000 },
];
const TASKS = () => [
  { id: "8b21d4e7", kind: "at", tz: "Europe/Rome", next: TOMORROW, prompt: PROMPT },
  { id: "3f9a0c12", label: "backups", kind: "cron", cron: "0 9 * * 1", tz: "Europe/Rome", next: MONDAY, prompt: "check the backups" },
];
const WD = (o = {}) => ({ watches: WATCHES(), tasks: TASKS(), more: 0, ...o });

(async () => {
  const P = page();
  await sleep(20);
  const wd = P.$("wd");

  // A: where it sits; an older watcher (no watchd) shows nothing
  check("A the counter is in the header's one row, just right of the bars, its last control",
    wd.parentElement.tagName === "HEADER" && wd.previousElementSibling && wd.previousElementSibling.id === "session"
    && wd.nextElementSibling && wd.nextElementSibling.id === "pop");
  P.ev(BASE());
  check("A no watchd: hidden", wd.hidden);

  // B: the counter
  P.ev(BASE({ watchd: WD() }));
  check("B all up, two tasks: one item each", !wd.hidden && wd.textContent === "👁\uFE0F\u202f2⏰\u202f2" && wd.children.length === 2, wd.textContent);
  const tone = () => wd.firstChild.className;
  // one over the other, 👁 then ⏰, as the bars: a column, its items at its left edge, the bars' gap and lines; the eye
  // the emoji (VS16), never the text glyph; each icon the bars' i.ico
  const css = [...P.d.querySelectorAll("style")].map((x) => x.textContent).join("\n"), rule = (css.match(/#wd \{[^}]*\}/) || [""])[0];
  check("B a column: #wd a flex column, items at its left, the bars' gap and line height",
    /display: flex; flex-direction: column;/.test(rule) && /align-items: flex-start;/.test(rule) && /gap: \.2rem;/.test(rule)
    && /line-height: var\(--bline\);/.test(rule) && /#meters \{[^}]*gap: \.2rem;/.test(css), rule);
  check("B 👁 first, ⏰ second, both i.ico", [...wd.children].map((c) => c.firstChild.textContent).join(" ") === "👁\uFE0F ⏰"
    && [...wd.children].every((c) => c.firstChild.tagName === "I" && c.firstChild.className === "ico"), wd.innerHTML);
  check("B no colour while all are up", tone() === "", tone());
  check("B its label", wd.getAttribute("aria-label") === "2 osservati, 2 pianificati", wd.getAttribute("aria-label"));
  let ws = WATCHES(); ws[1] = { ...ws[1], state: "restarting", since: now() - 12, restarts: 1 };
  P.ev(BASE({ watchd: WD({ watches: ws }) }));
  check("B one restarting: up/all, the watches' item yellow", wd.textContent === "👁\uFE0F\u202f1/2⏰\u202f2" && tone() === "warn" && wd.lastChild.className === "",
    `${wd.textContent} ${tone()}`);
  check("B the label names it", wd.getAttribute("aria-label") === "2 osservati: alarms riparte, 2 pianificati", wd.getAttribute("aria-label"));
  ws = WATCHES(); ws[0] = { ...ws[0], state: "dead", since: now() - 60, restarts: 5 }; ws[1] = { ...ws[1], state: "restarting" };
  P.ev(BASE({ watchd: WD({ watches: ws }) }));
  check("B one given up: red", wd.textContent === "👁\uFE0F\u202f0/2⏰\u202f2" && tone() === "bad", `${wd.textContent} ${tone()}`);
  P.ev(BASE({ watchd: WD({ tasks: [] }) }));
  check("B no tasks: the watches only", wd.textContent === "👁\uFE0F\u202f2" && wd.children.length === 1, wd.textContent);
  P.ev(BASE({ watchd: WD({ watches: [], more: 5 }) }));
  check("B no watches, tasks and more: all counted", wd.textContent === "⏰\u202f7", wd.textContent);
  P.ev(BASE({ watchd: WD({ watches: [], tasks: [] }) }));
  check("B nothing at all: hidden", wd.hidden);

  // C: the panel, the watches' tab
  P.ev(BASE({ watchd: WD() }));
  P.tap(wd);
  check("C a tap opens the panel", !P.pop.hidden && P.pop.className === "watchd", P.pop.className);
  check("C two tabs, the watches first", JSON.stringify(P.tabs()) === JSON.stringify(["osservati 2*", "pianificati 2"]), JSON.stringify(P.tabs()));
  let it = P.items();
  check("C a block per watch", it.length === 2, JSON.stringify(it));
  check("C state and since when", it[0][0] === "🟢 bot · attivo da 2h 0m", it[0][0]);
  check("C lines and the last one", it[0][1] === "41 righe · l'ultima 3m fa", it[0][1]);
  check("C one line, singular", it[1][1] === "1 riga · l'ultima 50m fa", it[1][1]);
  ws = WATCHES(); ws[1] = { ...ws[1], state: "restarting", since: now() - 12, restarts: 1, lines: 0, last: undefined };
  P.ev(BASE({ watchd: WD({ watches: ws }) }));
  it = P.items();
  check("C a new state redraws it: restarting, since its exit", /^🟡 alarms · riparte da 1[23]s$/.test(it[1][0]), it[1][0]);
  check("C restarts counted, no last line", it[1][1] === "0 righe · 1 riavvio", it[1][1]);
  ws[0] = { ...ws[0], state: "dead", restarts: 5 };
  P.ev(BASE({ watchd: WD({ watches: ws }) }));
  check("C given up", P.items()[0][0].startsWith("🔴 bot · fermo da ") && P.items()[0][1].endsWith("5 riavvii"), JSON.stringify(P.items()[0]));

  // D: the planned tab
  P.ev(BASE({ watchd: WD() }));
  P.tap(P.pop.querySelectorAll(".tabs button")[1]);
  check("D the tab switches", JSON.stringify(P.tabs()) === JSON.stringify(["osservati 2", "pianificati 2*"]), JSON.stringify(P.tabs()));
  it = P.items();
  check("D a block per task, as they come (soonest first)", it.length === 2, JSON.stringify(it));
  check("D a one-shot: tomorrow, how long", /^⏱ domani 09:00, tra (\d+h\d\dm|1g \d+h)$/.test(it[0][0]), it[0][0]);
  const mon = daysToMon === 1 ? "domani" : daysToMon < 7 ? "lun" : "";
  check("D a cron: its day, its label", new RegExp(`^🔁 ${mon || "\\d+/\\d+"} 09:00, tra (\\d+g \\d+h|\\d+h\\d\\dm) · backups$`).test(it[1][0]), it[1][0]);
  let task = P.pop.querySelectorAll(".item")[0];
  check("D the prompt on one line, cut by the page", task.children[1].classList.contains("clip") && task.children[1].textContent === PROMPT,
    task.children[1].className);
  check("D no detail yet", task.children.length === 2 && task.getAttribute("aria-expanded") === "false");
  P.tap(task);
  task = P.pop.querySelectorAll(".item")[0];
  check("D a tap shows it whole, with its zone and id", !task.children[1].classList.contains("clip")
    && task.children[2] && task.children[2].textContent === "una volta (Europe/Rome) · id 8b21d4e7" && task.getAttribute("aria-expanded") === "true",
    task.innerHTML);
  P.tap(P.pop.querySelectorAll(".item")[1]);
  const t2 = P.pop.querySelectorAll(".item");
  check("D one open at a time: the cron's, with its cron", t2[0].children.length === 2 && t2[1].children[2]
    && t2[1].children[2].textContent === "cron 0 9 * * 1 (Europe/Rome) · id 3f9a0c12", t2[1].innerHTML);
  P.tap(P.pop.querySelectorAll(".item")[1]);
  check("D a second tap closes it", P.pop.querySelectorAll(".item")[1].children.length === 2);

  // E: live, the tab kept; the far one with its year; more; past due
  P.ev(BASE({ watchd: WD({ tasks: [...TASKS(), { id: "00000001", kind: "at", tz: "UTC", next: FAR, prompt: "far" }], more: 3 }) }));
  check("E a new state keeps the tab", JSON.stringify(P.tabs()) === JSON.stringify(["osservati 2", "pianificati 6*"]), JSON.stringify(P.tabs()));
  const far = new Date(FAR * 1000);
  const farDay = `${far.getDate()}/${far.getMonth() + 1}${far.getFullYear() === new Date().getFullYear() ? "" : `/${far.getFullYear()}`}`;
  check("E a far one: day/month (and its year when another)", new RegExp(`^⏱ ${farDay} 09:30, tra \\d+g \\d+h$`).test(P.items()[2][0]), P.items()[2][0]);
  check("E the ones left out", P.pop.lastChild.textContent === "e 3 altri più avanti", P.pop.lastChild.textContent);
  P.ev(BASE({ watchd: WD({ tasks: [{ id: "0000000a", kind: "at", tz: "UTC", next: now() - 5, prompt: "late" },
                                   { id: "0000000b", kind: "cron", cron: "30 2 29 2 *", tz: "UTC", prompt: "never" }] }) }));
  check("E past its time: adesso", P.items()[0][0] === "⏱ adesso", P.items()[0][0]);
  check("E a cron that never fires: mai", P.items()[1][0] === "🔁 mai", P.items()[1][0]);

  // F: the clock ticks it, but never under a finger
  P.ev(BASE({ watchd: WD() }));
  P.tap(P.pop.querySelectorAll(".tabs button")[0]);
  const first = P.pop.querySelector(".item");
  await sleep(1100);
  check("F redrawn every second", !first.isConnected && P.items().length === 2, JSON.stringify(P.items()));
  const row = P.pop.querySelectorAll(".tabs button")[1];
  P.down(row);
  P.ev(BASE({ watchd: WD() }));
  await sleep(1100);
  check("F held: the tapped node is still there after a tick and a state", row.isConnected);
  P.up(row);
  row.click();
  check("F its click lands", JSON.stringify(P.tabs()) === JSON.stringify(["osservati 2", "pianificati 2*"]), JSON.stringify(P.tabs()));
  await sleep(1100);
  check("F let go: ticking again", !row.isConnected);

  // G: closing
  P.down(P.d.getElementById("log"));
  check("G a tap outside closes it", P.pop.hidden);
  P.tap(wd);
  check("G and the counter opens it again, on the last tab", !P.pop.hidden && P.tabs()[1].endsWith("*"));
  P.tap(wd);
  check("G a second tap on the counter closes it", P.pop.hidden);
  P.tap(wd);
  P.ev(BASE());
  check("G a state without watchd: hidden, panel closed", wd.hidden && P.pop.hidden);

  // H: the state panel is as before
  P.ev(BASE({ watchd: WD() }));
  P.tap(P.$("session"));
  check("H the bar still opens the state panel: the status, then the session's block", !P.pop.hidden && P.pop.className === "state"
    && P.pop.firstChild.textContent === `${P.$("status").textContent} ${P.$("status").title}`
    && /^💤 in attesa/.test(P.pop.querySelector(":scope > section").textContent), P.pop.className);
  P.ev(BASE({ watchd: WD() }));
  check("H a state does not turn it into the watches'", P.pop.className === "state");

  console.log(`\n${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})();
