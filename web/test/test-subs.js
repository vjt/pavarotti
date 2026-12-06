// a subagent in the state panel: its last tool call on a line of its own, a past one with the time it was made
// ("ultimo: SendMessage 13:20"), the current one only while it still runs (no result yet); what it waits on in the
// background on another line, by name, not a count of jobs. usage: bun test-subs.js <app.js> <index.html>
const { page, sleep } = require("./harness.js");
const [appPath, htmlPath] = process.argv.slice(2);
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : "  " + extra}`); };
const now = () => Math.floor(Date.now() / 1000);
const T = now() - 3000;  // when the last tool call was made
const hhmm = new Date(T * 1000).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });

const SUBS = [
  // its turn ended after a message to main, a command of its own still running
  { desc: "radio", model: "opus", start: now() - 3600, tool: "SendMessage", last: now() - 5, tat: T, bg: 1,
    waits: ["Generate the full v6 on joker, then run the Sbatti score"], wait: true },
  // working, a command running now
  { desc: "running", model: "opus", start: now() - 600, tool: "Bash", last: now() - 5, tat: now() - 120, run: true },
  // working, more in the background than the watcher names
  { desc: "more", model: "sonnet", start: now() - 600, tool: "Read", last: now() - 5, tat: T, bg: 5, waits: ["a", "b", "c"] },
  // an older watcher: no tat, run, waits
  { desc: "old", model: "opus", start: now() - 600, tool: "Bash", last: now() - 5, bg: 2, wait: true },
];

(async () => {
  const P = page(appPath, htmlPath);
  await sleep(30);
  const d = P.w.document, $ = (id) => d.getElementById(id);
  P.es.emit("agent", { used: 1000, window: 200000, model: "claude-opus-5-5", busy: false, subs: SUBS });
  $("session").click();
  const lines = {};
  for (const b of $("pop").querySelectorAll(".sub")) {
    const ps = [...b.querySelectorAll("p")].map((p) => p.textContent.trim());
    lines[ps[0].replace(/^\S+\s+/, "")] = ps.slice(1);  // its glyph off the description
  }
  const r = lines.radio || [];
  check("waiting: its last call a past one, with the time it was made", r.includes(`ultimo: SendMessage ${hhmm}`), JSON.stringify(r));
  check("waiting: what it waits on, by its description, on a line of its own",
        r.includes("in attesa: Generate the full v6 on joker, then run the Sbatti score"), JSON.stringify(r));
  check("waiting: the last call and the wait never on one line", !r.some((l) => /SendMessage/.test(l) && /attesa|background|job/.test(l)), JSON.stringify(r));
  check("waiting: no count of jobs", !r.some((l) => /job/.test(l)), JSON.stringify(r));
  check("running: the current call, since when", (lines.running || []).includes("in corso: Bash da 2m"), JSON.stringify(lines.running));
  check("working with more in the background than named: the names and how many more",
        (lines.more || []).includes("in background: a · b · c · e 2 altri") && (lines.more || []).includes(`ultimo: Read ${hhmm}`),
        JSON.stringify(lines.more));
  check("an older watcher: the tool's name alone as the last, the count of the jobs",
        JSON.stringify((lines.old || []).slice(1)) === JSON.stringify(["ultimo: Bash", "in attesa: 2 job"]), JSON.stringify(lines.old));
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
