// one page, several people: my messages on the right, another person's on the left (still a human's bubble, with
// their name), the agent's on the left. usage: bun test-others.js <app.js> <index.html>
const { page, sleep } = require("./harness.js");
const [appPath, htmlPath] = process.argv.slice(2);
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : "  " + extra}`); };
const T = "2026-12-08T10:00:00Z";
const ENTRIES = [
  { id: "a1", who: "user", time: T, text: "mia", from: "alice" },
  { id: "b1", who: "user", time: T, text: "di bob", from: "bob" },
  { id: "c1", who: "claude", time: T, text: "dell'agente" },
  { id: "o1", who: "user", time: T, text: "vecchia, senza mittente" },
];
const json = (o, status = 200) => ({ ok: status < 300, status, json: async () => o });
const route = async (url) => {
  if (url === "/a/notes/api/history") return json({ agent: { id: "notes" }, me: { name: "alice", role: "admin", speak: true }, entries: ENTRIES, agents: [] });
  return undefined;
};
(async () => {
  const P = page(appPath, htmlPath, { title: "Notes", url: "https://x/a/notes/", route });
  await sleep(60);
  const d = P.w.document, bub = (id) => d.querySelector(`#log .msg[data-id="${id}"]`);
  const side = (id) => P.w.getComputedStyle(bub(id)).alignSelf;
  check("mine: a human's bubble, on the right, no name", bub("a1").className === "msg user" && side("a1") === "flex-end" && !bub("a1").querySelector("b.from"), `${bub("a1").className} ${side("a1")}`);
  check("bob's: a human's bubble, on the left, with his name", bub("b1").className === "msg user other" && side("b1") === "flex-start" && bub("b1").querySelector("b.from").textContent === "bob", `${bub("b1").className} ${side("b1")}`);
  check("the agent's: on the left", bub("c1").className === "msg claude" && side("c1") === "flex-start", `${bub("c1").className} ${side("c1")}`);
  check("one without a sender (before names): mine, on the right", bub("o1").className === "msg user" && side("o1") === "flex-end", `${bub("o1").className} ${side("o1")}`);
  console.log(`\n${pass} ok, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
