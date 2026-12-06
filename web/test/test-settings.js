// the session's permissions (.claude/settings.local.json) on the page: an admin's only; the lists, the builder, edit, move,
// delete, the JSON tab, a save and its outcome, a file changed on disk (reload or merge), a version put back.
// usage: bun test-settings.js <app.js> <index.html>. Fake rules only.
const { page, sleep, fakeRules } = require("./harness.js");
const [appPath, htmlPath] = process.argv.slice(2);
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : "  " + extra}`); };
const json = (o, status = 200) => ({ ok: status < 300, status, json: async () => o });
const H1 = "1".repeat(64), H2 = "2".repeat(64), H3 = "3".repeat(64), H4 = "4".repeat(64);
const FILE1 = { allow: ["Bash(fixture-one:*)", "Read(//scratch/**)", "bash(lower)"], deny: ["WebFetch(domain:fixture.invalid)"] };
const text = (perm, extra = {}) => `${JSON.stringify({ permissions: perm, ...extra }, null, 2)}\n`;
const STATE = { used: 1000, window: 1000000, model: "claude-opus-5-5", busy: false };

function open(role, opts = {}) {
  const S = { file: { path: "/scratch/proj/.claude/settings.local.json", exists: true, hash: H1, size: 10, mtime_ns: 1,
                      text: text(FILE1, { hooks: {} }), backups: [{ name: "20261206T120000-aaaaaaaaaaaa.json", time: "2026-12-06T12:00:00Z", size: 9, hash: H4 }], problem: null },
              done: [], posts: [], gets: 0, postReply: null };
  if (opts.noFile) S.file = null;
  const route = async (url, opt, P) => {
    if (url === "/a/claude/api/history") return json({ agent: { id: "claude" }, me: { name: "x", role, speak: true }, entries: [],
      agents: [{ id: "claude", title: "Claude" }, { id: "notes", title: "Notes" }] });
    if (url === "/a/claude/api/rules") { S.rulesAsked = (S.rulesAsked || 0) + 1; return json(fakeRules(JSON.parse(opt.body))); }
    if (url === "/a/claude/api/settings") {
      if (!opt || !opt.method || opt.method === "GET") { S.gets++; return role === "admin" ? json({ settings: S.file, done: S.done }) : json({ error: "admins only" }, 403); }
      const b = JSON.parse(opt.body);
      S.posts.push(b);
      return S.postReply ? S.postReply(b) : json({ req: `0000000${S.posts.length}` }, 202);
    }
    return undefined;
  };
  const P = page(appPath, htmlPath, { route, title: "Claude", before: (P) => { P.w.confirm = () => true; } });
  P.S = S;
  return P;
}

(async () => {
  // ---- not an admin: no way in, no request
  for (const role of ["viewer", "publisher"]) {
    const P = open(role);
    await sleep(40);
    const d = P.w.document, $ = (id) => d.getElementById(id);
    P.es.emit("agent", STATE);
    $("session").click();
    check(`${role}: the state panel has no «permessi»`, !$("pop").hidden && !$("pop").querySelector("button.perm"));
    check(`${role}: the section stays hidden, nothing asked of api/settings`, $("perms").hidden && P.S.gets === 0 && !P.urls.some((u) => u.url.includes("api/settings")));
  }

  const P = open("admin");
  await sleep(40);
  const w = P.w, d = w.document, $ = (id) => d.getElementById(id);
  const tabs = () => [...$("ptabs").children].map((b) => `${b.textContent}${b.getAttribute("aria-selected") === "true" ? "*" : ""}`);
  const rows = () => [...$("pbody").querySelectorAll(".rule")].filter((r) => !r.hidden && !r.classList.contains("editing")).map((r) => `${r.querySelector(".tool") ? r.querySelector(".tool").textContent : "?"}|${r.querySelector("code").textContent}${r.classList.contains("new") ? "+" : ""}`);
  const tab = (label) => [...$("ptabs").children].find((b) => b.textContent.startsWith(label)).click();
  const btn = (root, label) => [...root.querySelectorAll("button")].find((b) => b.textContent === label);
  // typed, and the verdicts it asks for (the server's, async) come
  const type = async (el, v) => { el.value = v; el.dispatchEvent(new w.Event("input", { bubbles: true })); await sleep(15); };
  // the editor (one, shared by every list and by the cards' «sempre»), its textarea and buttons; adding through it
  const editor = () => $("pbody").querySelector(".rule.editing .rte");
  const ta = () => editor().querySelector("textarea");
  const esave = () => btn(editor(), "salva");
  const add = async (v) => { $("padd").click(); await type(ta(), v); esave().click(); await sleep(15); };

  P.es.emit("agent", STATE);
  $("session").click();
  const entry = $("pop").querySelector("button.perm");
  check("admin: «permessi della sessione» at the bottom of the state panel", entry && entry.textContent === "permessi della sessione");
  entry.click();
  await sleep(20);
  check("open: in place of the page, header and footer hidden", !$("perms").hidden && d.body.classList.contains("perms") && $("pop").hidden);
  check("the title and the file's path", $("ptitle").textContent === "Permessi · Claude" && $("ppath").textContent === "/scratch/proj/.claude/settings.local.json");
  check("tabs with counts, «consenti» first", tabs().join(" ") === "consenti 3* chiedi 0 nega 1 altro JSON versioni 1", tabs().join(" "));
  check("the rules, tool and pattern", rows().join(" ") === "Bash|fixture-one:* Read|//scratch/** bash|lower", rows().join(" "));
  const bad = $("pbody").querySelectorAll(".rule")[2];
  check("a rule Claude Code skips says why", bad.querySelector("p.err") && /maiuscola/.test(bad.querySelector("p.err").textContent));
  check("nothing changed: save off, «1 da sistemare» (the file's own bad rule)", $("psave").disabled && $("pdiff").textContent === "1 da sistemare", $("pdiff").textContent);

  // a tap on a rule changes that row only: the list is not rebuilt (rebuilt, a scrolled list went back to its top on the
  // phone), «cerca», the rows' box and every row stay the same elements
  const els = () => [$("pfind"), $("pbody").querySelector(".rules"), ...$("pbody").querySelectorAll(".rule")];
  const before = els();
  $("pbody").querySelectorAll(".rule")[0].querySelector("button.line").click();
  check("tap: the same elements, only that row open", els().every((e, i) => e === before[i]) && els().length === before.length
    && $("pbody").querySelectorAll(".rule.sel").length === 1 && $("pbody").querySelectorAll(".racts").length === 1);
  $("pbody").querySelectorAll(".rule")[0].querySelector("button.line").click();
  check("tap again: closed, the same elements", els().every((e, i) => e === before[i]) && !$("pbody").querySelector(".racts"));

  // delete the bad one
  bad.querySelector("button.line").click();
  check("a tap on a rule: modifica, → chiedi, → nega, elimina", [...$("pbody").querySelectorAll(".racts button")].map((b) => b.textContent).join("|") === "modifica|→ chiedi|→ nega|elimina");
  btn($("pbody"), "elimina").click();
  check("elimina: gone, «consenti −1», save on", rows().length === 2 && $("pdiff").textContent === "consenti −1" && !$("psave").disabled, $("pdiff").textContent);
  check("elimina: the other rows are the same elements", els()[2] === before[2] && els()[3] === before[3] && !before[4].isConnected);

  // adding: «+ aggiungi» opens a new item at the end of the list, already in the editor; no form with a small field
  check("under the list only «+ aggiungi regola»: no builder", !$("ptool") && !$("ppat") && $("pedit").children.length === 1
    && $("padd").textContent === "+ aggiungi regola" && !$("padd").disabled);
  const kept = els();
  $("padd").click();
  const newRow = $("pbody").querySelector(".rules").lastElementChild;
  check("aggiungi: a new row at the end, its editor open, the textarea focused, the other rows untouched",
    editor() && newRow.classList.contains("editing") && newRow.contains(editor()) && d.activeElement === ta()
    && kept.every((e) => e.isConnected) && $("padd").disabled);
  check("empty: «salva» off, the hint shown", esave().disabled && /Strumento\(pattern\)/.test(ta().placeholder) && ta().rows === 1);
  await type(ta(), "Bash(git log *)");
  check("typed: «salva» on, nothing to say", !esave().disabled && !editor().querySelector(".rten").textContent);
  esave().click();
  check("salva: the rule at the end, marked new; «consenti +1 −1»; «+ aggiungi» back",
    rows().join(" ") === "Bash|fixture-one:* Read|//scratch/** Bash|git log *+" && $("pdiff").textContent === "consenti +1 −1" && !editor()
    && !$("padd").disabled, `${rows()} ${$("pdiff").textContent}`);
  check("salva: the row that was the editor is the rule's element now", $("pbody").querySelector(".rules").lastElementChild === newRow);
  $("padd").click();
  await type(ta(), "bash(ls)");
  check("a rule Claude Code rejects: why, no «salva»", /maiuscola/.test(editor().querySelector(".rten").textContent)
    && editor().querySelector(".rten").classList.contains("err") && esave().disabled);
  await type(ta(), "Bash(fixture-one:*)");
  check("a rule already there: «c'è già», no «salva»", /c'è già/.test(editor().querySelector(".rten").textContent) && esave().disabled);
  await type(ta(), "Bash(a)\nBash(b)");
  check("a line break: refused", /una riga/.test(editor().querySelector(".rten").textContent) && esave().disabled);
  await type(ta(), "Bash(git * status)");
  check("a warning (a * before the rest of the command) does not stop it", editor().querySelector(".rten.wrn") && !esave().disabled);
  btn(editor(), "annulla").click();
  check("annulla: no new row, nothing changed", !editor() && rows().length === 3 && $("pdiff").textContent === "consenti +1 −1");

  // editing: «modifica» turns that block into the editor, in place, the whole rule in it
  $("pbody").querySelectorAll(".rule")[1].querySelector("button.line").click();
  btn($("pbody"), "modifica").click();
  const r1 = $("pbody").querySelectorAll(".rule")[1];
  check("modifica: that block is the editor now, the whole rule in it, focused", r1.classList.contains("editing") && r1.contains(editor())
    && ta().value === "Read(//scratch/**)" && d.activeElement === ta() && $("padd").disabled);
  await type(ta(), "Read(//scratch/docs/**");
  const area = ta();
  w.eval("prender()");
  check("a redraw keeps the editor and what is typed", ta() === area && area.value === "Read(//scratch/docs/**" && /malformata/.test(editor().querySelector(".rten").textContent));
  await type(ta(), "Read(//scratch/docs/**)");
  ta().dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  check("Enter saves: replaced in place, the same element", rows()[1] === "Read|//scratch/docs/**+" && $("pbody").querySelectorAll(".rule")[1] === r1 && !editor(),
    rows().join(" "));
  $("pbody").querySelectorAll(".rule")[0].querySelector("button.line").click();
  btn($("pbody"), "→ nega").click();
  check("→ nega: out of «consenti», into «nega»", tabs()[0] === "consenti 2*" && tabs()[2] === "nega 2", tabs().join(" "));
  tab("nega");
  await sleep(15);  // a rule moved here is judged again as a deny rule (the server's verdict)
  check("«nega» lists it after its own", rows().join(" ") === "WebFetch|domain:fixture.invalid Bash|fixture-one:*+", rows().join(" "));
  await type($("pfind"), "fixture.inv");
  check("cerca: filters the rows", rows().join(" ") === "WebFetch|domain:fixture.invalid", rows().join(" "));

  // altro: the mode, the folders
  tab("altro");
  $("pmode").value = "plan"; $("pmode").dispatchEvent(new w.Event("change"));
  check("altro: «+ aggiungi cartella», no small field", $("padd").textContent === "+ aggiungi cartella" && !$("pdir"));
  $("padd").click();
  check("a folder in the same editor", editor() && /percorso/.test(ta().placeholder));
  await type(ta(), "/scratch/more");
  esave().click();
  check("altro: mode and a folder", /modalità/.test($("pdiff").textContent) && /cartelle \+1/.test($("pdiff").textContent) && $("pbody").querySelector(".rule.dir code").textContent === "/scratch/more", $("pdiff").textContent);

  // save: the copy, 2 spaces, with the hash it was read at
  $("psave").click();
  await sleep(10);
  const sent = P.S.posts[0];
  const want = { permissions: { allow: ["Read(//scratch/docs/**)", "Bash(git log *)"], deny: ["WebFetch(domain:fixture.invalid)", "Bash(fixture-one:*)"],
    defaultMode: "plan", additionalDirectories: ["/scratch/more"] }, hooks: {} };
  check("salva: base and the whole text, 2 spaces", sent && sent.base === H1 && sent.text === `${JSON.stringify(want, null, 2)}\n`, sent && sent.text);
  check("while it goes: «salvo…», no second save", $("psave").textContent === "salvo…" && $("psave").disabled);
  P.es.emit("settings", { hash: H2, exists: true, mtime_ns: 2 });  // the watcher's post can come first: ignored while saving
  check("a `settings` event while saving changes nothing", !$("pnote").textContent.includes("cambiato"));
  P.S.file = { ...P.S.file, hash: H2, text: sent.text };
  P.es.emit("settings-done", { req: "00000001", ok: true, hash: H2, backup: "20261206T130000-111111111111.json" });
  await sleep(20);
  check("done: «salvato», nothing left to save", /salvato/.test($("pnote").textContent) && $("psave").disabled && $("pdiff").textContent === "nessuna modifica", `${$("pnote").textContent} ${$("pdiff").textContent}`);

  // the file changed on disk, with an edit of ours pending: reload or merge
  tab("consenti");
  await add("Bash(fixture-mine)");
  const OTHER = { ...want, permissions: { ...want.permissions, allow: [...want.permissions.allow, "Bash(fixture-always)"] } };
  P.S.file = { ...P.S.file, hash: H3, text: `${JSON.stringify(OTHER, null, 2)}\n` };
  P.es.emit("settings", { hash: H3, exists: true, mtime_ns: 3 });
  await sleep(10);
  check("changed on disk while editing: the banner, «ricarica» and «unisci»", /cambiato sul disco/.test($("pnote").textContent)
    && btn($("pnote"), "ricarica") && btn($("pnote"), "unisci le mie modifiche"));
  btn($("pnote"), "unisci le mie modifiche").click();
  await sleep(20);
  check("unisci: the new file's rule and mine", rows().join(" ") === "Read|//scratch/docs/** Bash|git log * Bash|fixture-always Bash|fixture-mine+", rows().join(" "));
  $("psave").click();
  await sleep(10);
  check("saved against the new hash", P.S.posts[1].base === H3 && JSON.parse(P.S.posts[1].text).permissions.allow.length === 4);
  P.es.emit("settings-done", { req: "00000002", ok: false, error: "conflict", hash: H4 });
  await sleep(10);
  check("a conflict from the host: the banner again", /cambiato sul disco/.test($("pnote").textContent));
  P.S.file = { ...P.S.file, hash: H4, text: text({ allow: ["Bash(fixture-four)"] }) };
  btn($("pnote"), "ricarica").click();
  await sleep(20);
  check("ricarica: the file as it is, my edits gone", rows().join(" ") === "Bash|fixture-four" && $("pdiff").textContent === "nessuna modifica", rows().join(" "));
  P.es.emit("settings", { hash: "5".repeat(64), exists: true, mtime_ns: 5 });
  P.S.file = { ...P.S.file, hash: "5".repeat(64), text: text({ allow: ["Bash(fixture-five)"] }) };
  await sleep(20);
  // (the event came before the server had it: the page asked, got the older one, and keeps what the event said)
  P.es.emit("settings", { hash: "5".repeat(64), exists: true, mtime_ns: 6 });
  await sleep(20);
  check("changed on disk with nothing of ours: the new one, said so", rows().join(" ") === "Bash|fixture-five" && /cambiato sul disco/.test($("pnote").textContent), rows().join(" "));

  // the JSON tab
  tab("JSON");
  const raw = $("praw");
  check("JSON: the file's own text", raw.value === P.S.file.text);
  await type(raw, "{ \"permissions\": ");
  check("not JSON: save off, why", $("psave").disabled && /JSON non valido/.test($("pnote").textContent));
  const RAW = '{"permissions":{"allow":["Bash(fixture-raw)"]},"env":{"A":"1"}}\n';
  await type(raw, RAW);
  check("JSON: «altre chiavi» and the rules counted", /consenti \+1 −1/.test($("pdiff").textContent) && /altre chiavi/.test($("pdiff").textContent) && !$("psave").disabled, $("pdiff").textContent);
  tab("consenti");
  check("back to a list: the JSON's rules", rows().join(" ") === "Bash|fixture-raw+");
  $("psave").click();
  await sleep(10);
  check("saved as typed, not reformatted", P.S.posts[2].text === RAW);
  P.es.emit("settings-done", { req: "00000003", ok: false, error: "invalid", problems: ["permissions.allow: \"x\": fixture problem"] });
  await sleep(10);
  check("refused by the host: its problems shown", /non salvato/.test($("pnote").textContent) && /fixture problem/.test($("pnote").textContent));

  // versions: put one back
  $("pundo").click();
  tab("versioni");
  const ver = $("pbody").querySelector(".rule.ver");
  check("versioni: when, size, hash, «ripristina»", ver && /· 1 KB · 44444444$/.test(ver.querySelector("span").textContent) && btn(ver, "ripristina"), ver && ver.textContent);
  btn(ver, "ripristina").click();
  await sleep(10);
  check("ripristina: base and the version's name", P.S.posts[3].base === "5".repeat(64) && P.S.posts[3].restore === "20261206T120000-aaaaaaaaaaaa.json");
  P.es.emit("settings-done", { req: "00000004", ok: true, hash: "6".repeat(64), backup: "20261206T140000-555555555555.json" });
  await sleep(20);
  check("done, the server not there yet: waits", /ripristino/.test($("pnote").textContent));
  P.S.file = { ...P.S.file, hash: "6".repeat(64), text: text({ allow: ["Bash(fixture-six)"] }) };
  P.es.emit("settings", { hash: "6".repeat(64), exists: true, mtime_ns: 7 });
  await sleep(20);
  tab("consenti");
  check("its post: the version put back, «ripristinato»", rows().join(" ") === "Bash|fixture-six" && /ripristinato/.test($("pnote").textContent), `${rows()} ${$("pnote").textContent}`);

  // a stale base at the server: 409
  P.S.postReply = () => json({ error: "conflict", hash: "7".repeat(64) }, 409);
  await add("Bash(fixture-x)");
  $("psave").click();
  await sleep(10);
  check("409 from the server: the banner", /cambiato sul disco/.test($("pnote").textContent));

  // the drag guard lets the list scroll
  Object.defineProperty($("pbody"), "scrollHeight", { get: () => 2000, configurable: true });
  Object.defineProperty($("pbody"), "clientHeight", { get: () => 500, configurable: true });
  $("pbody").scrollTop = 300;
  const r0 = $("pbody").querySelector(".rule");
  const t = (type, y) => { const e = new w.Event(type, { bubbles: true, cancelable: true }); Object.assign(e, { touches: [{ clientX: 10, clientY: y }] }); r0.dispatchEvent(e); return e; };
  t("touchstart", 400);
  check("a drag in the list scrolls it", !t("touchmove", 300).defaultPrevented);

  // another agent in front: closed
  w.eval("switchTo('notes')");
  await sleep(10);
  check("switching agent closes it", $("perms").hidden && !d.body.classList.contains("perms"));
  check("trace: names and numbers only, no rule", P.traces.filter((x) => x.startsWith("settings")).length >= 5 && !P.traces.some((x) => /fixture|scratch/.test(x)),
    P.traces.filter((x) => x.startsWith("settings")).join(" / "));

  // no file from the watcher
  const Q = open("admin", { noFile: true });
  await sleep(40);
  Q.es.emit("agent", STATE);
  Q.w.document.getElementById("session").click();
  Q.w.document.querySelector("#pop button.perm").click();
  await sleep(20);
  check("no file posted: says the watcher has not sent it, no tabs to edit", /watcher/.test(Q.w.document.getElementById("pnote").textContent)
    && Q.w.document.getElementById("psave").disabled);

  console.log(`${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})();
