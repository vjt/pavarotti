// the subscription's budget: the header's 🧾 line (today's bar, the 5 h session's strip under it), ⚠, the panel's lines.
// usage: bun test-budget.js <app.js> <index.html>
const { page: open, sleep } = require("./harness.js");
const [appPath, htmlPath] = process.argv.slice(2);
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : "  " + extra}`); };
const now = () => Math.floor(Date.now() / 1000);

const LINES = ["settimana 28%, linea 29% — reset mer 15:00 (tra 4g 23h)", "oggi 12% su 20%", "sessione 5h 19% — reset ven 16:30 (tra 58m)"];
const BUDGET = (o = {}) => ({ at: now(), level: 0, lines: LINES, week: { pct: 28, line: 29, level: 0 }, today: { spent: 12, budget: 20 }, ...o });
const SESSION = (o = {}) => ({ pct: 19, reset: now() + 3500, level: 0, ...o });
const STATE = (budget) => ({ used: 120000, window: 1000000, model: "claude-opus-5-5", busy: false, ...(budget ? { budget } : {}) });

(async () => {
  const P = open(appPath, htmlPath);
  const $ = (id) => P.w.document.getElementById(id), show = (b) => P.es.emit("agent", STATE(b));
  await sleep(20);

  show(BUDGET());
  check("a plan without the 5 h limit: today's bar alone", !$("day").hidden && $("ses").hidden && $("daybar").style.width === "60%");
  check("its label says today only", $("day").getAttribute("aria-label") === "oggi 12% su 20%", $("day").title);

  show(BUDGET({ session: SESSION() }));
  check("the 5 h strip: its percent", !$("ses").hidden && $("sesbar").style.width === "19%" && $("sesbar").className === "", $("sesbar").outerHTML);
  check("the label says both", $("day").getAttribute("aria-label") === "oggi 12% su 20%, sessione 5h 19%", $("day").title);
  check("the text by the bars is still today's", $("daypct").textContent === "12/20%", $("daypct").textContent);

  show(BUDGET({ level: 1, session: SESSION({ pct: 85, level: 1 }) }));
  check("the session nearly gone: ⚠ and its strip yellow, today's bar not",
    !$("warn").hidden && $("warn").className === "risk" && $("sesbar").className === "risk" && $("daybar").className === "",
    `${$("warn").className} ${$("sesbar").className} ${$("daybar").className}`);
  show(BUDGET({ level: 3, session: SESSION({ pct: 100, level: 3 }) }));
  check("the session used up: ⚠ and its strip red, full", $("warn").className === "over" && $("sesbar").className === "over" && $("sesbar").style.width === "100%");
  show(BUDGET({ level: 2, week: { pct: 40, line: 29, level: 2 }, session: SESSION() }));
  check("over today: today's bar red, the strip not", $("daybar").className === "over" && $("sesbar").className === "", `${$("daybar").className} ${$("sesbar").className}`);

  show(BUDGET({ session: SESSION({ reset: now() - 1 }) }));
  check("the window has reset since: no strip", $("ses").hidden && $("day").title === "oggi 12% su 20%", $("day").title);
  show(BUDGET({ session: SESSION({ pct: 0, reset: null }) }));
  check("no window open: an empty strip", !$("ses").hidden && $("sesbar").style.width === "0%", $("sesbar").style.width);

  show({ at: now(), level: 1, lines: LINES, week: { pct: 28, line: 29 }, today: { spent: 18, budget: 20 } });
  check("an older usage.py (no level of the week's own): today's bar in the verdict's colour", $("daybar").className === "risk" && $("ses").hidden);

  show(BUDGET({ session: SESSION(), chart: { reset: now() + 4 * 86400, hourly: [1, 2], line: [0, 100] } }));
  $("session").click();
  const text = [...P.w.document.querySelectorAll("#pop p")].map((p) => p.textContent);
  check("the panel, the week drawn: the session's line stays", text.includes(LINES[2]) && !text.includes(LINES[0]), JSON.stringify(text));
  show(null);
  check("no budget: hidden", $("day").hidden && $("warn").hidden);

  console.log(`${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})();
