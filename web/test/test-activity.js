// what an agent does in the state panel, the session and each subagent drawn by the one renderer: its last tool call on
// a line of its own, a past one with the time it was made ("ultimo: SendMessage 13:20"), the current one only while it
// still runs (no result yet); what it waits on in the background on another line, by name, never a count of jobs.
// usage: bun test-activity.js <app.js> <index.html>
const { page, sleep } = require("./harness.js");
const [appPath, htmlPath] = process.argv.slice(2);
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : "  " + extra}`); };
const now = () => Math.floor(Date.now() / 1000);
const T = now() - 3000;  // when the last tool call was made
const hhmm = new Date(T * 1000).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
const RADIO = { tool: "SendMessage", tat: T, bg: 1, waits: ["Generate the full v6 on joker, then run the Sbatti score"] };

const SUBS = [
  // its turn ended after a message to main, a command of its own still running
  { desc: "radio", model: "opus", start: now() - 3600, last: now() - 5, ...RADIO, wait: true },
  // working, a command running now
  { desc: "running", model: "opus", start: now() - 600, tool: "Bash", last: now() - 5, tat: now() - 120, run: true },
  // working, more in the background than the watcher names
  { desc: "more", model: "sonnet", start: now() - 600, tool: "Read", last: now() - 5, tat: T, bg: 5, waits: ["a", "b", "c"] },
];
const BASE = { used: 1000, window: 200000, model: "claude-opus-5-5" };

(async () => {
  const P = page(appPath, htmlPath);
  await sleep(30);
  const d = P.w.document, $ = (id) => d.getElementById(id), pop = $("pop");
  // the session's lines: its block's paragraphs (the first block, after the page's status), its first (the glyph and the
  // state) and the context's left out
  const session = () => [...pop.querySelector(":scope > section").children].filter((e) => e.tagName === "P").map((p) => p.textContent.trim())
    .filter((t, i) => i > 0 && !/contesto/.test(t));
  const subs = () => {
    const lines = {};
    for (const b of pop.querySelectorAll(".sub")) {
      const ps = [...b.querySelectorAll("p")].map((p) => p.textContent.trim());
      lines[ps[0].replace(/^\S+\s+/, "")] = ps.slice(1);  // its glyph off the description
    }
    return lines;
  };

  // the session waits, as the radio subagent does, on the same work after the same call
  P.es.emit("agent", { ...BASE, busy: false, ...RADIO, subs: SUBS });
  $("session").click();
  const s = session(), lines = subs(), r = lines.radio || [];
  check("subagent waiting: its last call a past one, with the time it was made", r.includes(`ultimo: SendMessage ${hhmm}`), JSON.stringify(r));
  check("subagent waiting: what it waits on, by its description, on a line of its own",
        r.includes("in attesa: Generate the full v6 on joker, then run the Sbatti score"), JSON.stringify(r));
  check("subagent waiting: the last call and the wait never on one line",
        !r.some((l) => /SendMessage/.test(l) && /attesa|background|job/.test(l)), JSON.stringify(r));
  check("session waiting: the same two lines as the subagent's, drawn alike", JSON.stringify(s) === JSON.stringify(r.slice(1)),
        `${JSON.stringify(s)} vs ${JSON.stringify(r.slice(1))}`);
  check("no count of jobs anywhere in the panel", !/\bjob\b/.test(pop.textContent), pop.textContent);
  check("subagent running: the current call, since when", (lines.running || []).includes("in corso: Bash da 2m"), JSON.stringify(lines.running));
  check("subagent working with more in the background than named: the names and how many more",
        (lines.more || []).includes("in background: a · b · c · 2 altri") && (lines.more || []).includes(`ultimo: Read ${hhmm}`),
        JSON.stringify(lines.more));

  // the session at work: its running call, what runs in the background meanwhile
  P.es.emit("agent", { ...BASE, busy: true, work: { since: now() - 30, what: "Thinking…" }, tool: "Bash", tat: now() - 60, run: true,
                       bg: 2, waits: ["Build the image", "Watch the deploy"] });
  await sleep(1100);  // the panel's redraw, every second
  const w = session();
  check("session working: its running call, since when; what runs in the background, by name",
        JSON.stringify(w) === JSON.stringify(["in corso: Bash da 1m", "in background: Build the image · Watch the deploy"]), JSON.stringify(w));
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
