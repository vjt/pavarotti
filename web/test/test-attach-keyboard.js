// a tap on a control while you type leaves the keyboard up, every control (the clip first: it was left out), made now or
// later; words, pictures and links let it go; the clip's picker traced. usage: bun test-attach-keyboard.js <app.js> <index.html>
const { page, sleep } = require("./harness.js");
const [appPath, htmlPath] = process.argv.slice(2);
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : "  " + extra}`); };
const T = "2026-12-05T20:00:00Z";
const ENTRIES = [
  { id: "r1", who: "claude", time: T, text: "la risposta, con un link https://example.org/x" },
  { id: "u2", who: "user", time: T, text: "a quella", from: "alice", reply: { id: "r1", who: "claude", text: "la risposta" } },
  { id: "f1", who: "claude", time: T, text: "il brano", file: "20261205T100000000-aaaaaaaa.mp3", filename: "brano.mp3", size: 4000 },
  { id: "i1", who: "user", time: T, text: "foto", image: "20261205T100000000-11111111.png", from: "alice" },
];
const json = (o, status = 200) => ({ ok: status < 300, status, json: async () => o });
const route = async (url, opt, P) => {
  if (url === "/a/notes/api/trace") { P.traces.push(JSON.parse(opt.body).ev.replace(/^\S+ /, "")); return { ok: true }; }
  if (url === "/a/notes/api/history") return json({ agent: { id: "notes" }, me: { name: "alice", role: "admin", speak: true }, entries: ENTRIES, agents: [] });
  if (/^\/a\/notes\/api\/file\//.test(url)) return { ok: true, status: 200, blob: async () => new P.w.Blob(["bytes"], { type: "audio/mpeg" }) };
  return undefined;
};
let P;
(async () => {
  const shared = [];
  P = page(appPath, htmlPath, { title: "Notes", url: "https://x/a/notes/", route, before: (P) => {
    P.w.navigator.canShare = (o) => Boolean(o.files);
    P.w.navigator.share = async (o) => { shared.push(o); };
    Object.defineProperty(P.w.navigator, "clipboard", { value: { writeText: () => Promise.resolve() }, configurable: true });
  } });
  await sleep(60);
  const w = P.w, d = w.document, $ = (id) => d.getElementById(id), bub = (id) => d.querySelector(`#log .msg[data-id="${id}"]`);
  const PE = w.PointerEvent || w.MouseEvent;
  const down = (el) => { const e = new PE("pointerdown", { bubbles: true, cancelable: true }); el.dispatchEvent(e); return e.defaultPrevented; };
  const tap = (el) => { const kept = down(el); el.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })); return kept; };
  const typing = () => { $("text").focus(); return d.activeElement === $("text"); };
  let picked = 0;
  $("file").click = () => { picked++; };  // jsdom has no picker: the phone's opens here

  // the clip, while typing
  check("typing: the box has the focus", typing());
  const n = P.traces.length;
  const kept = tap($("pick"));
  check("the clip: its pointerdown never takes the focus from the box", kept);
  check("the clip: the box keeps the focus, and the picker opens (inside the tap)", d.activeElement === $("text") && picked === 1, `active=${d.activeElement.id} picked=${picked}`);
  check("the clip: traced pick box=1, and no focusout of the box", P.traces.slice(n).includes("pick box=1") && !P.traces.slice(n).some((t) => t.startsWith("kbd focusout")), P.traces.slice(n).join(" / "));
  $("file").dispatchEvent(new w.Event("cancel"));
  check("the picker cancelled: traced pick cancel, the box still focused", P.has(/^pick cancel$/) && d.activeElement === $("text"));
  const f = new w.File(["x"], "a.pdf", { type: "application/pdf" });
  Object.defineProperty($("file"), "files", { value: [f], configurable: true });
  $("file").dispatchEvent(new w.Event("change"));
  check("a file picked: traced pick files=1, it waits over the box, the box still focused",
        P.has(/^pick files=1$/) && $("attach").querySelectorAll(".att").length === 1 && d.activeElement === $("text"), `${$("attach").children.length}`);
  // the clip with no box focused: nothing kept, traced box=0
  $("text").blur();
  check("the box left: focusout traced (numbers only)", P.has(/^kbd focusout ih=\d+ ch=\d+ vv=- box=[\d.-]+$/), P.traces.filter((t) => t.includes("focusout")).join(" / "));
  check("the clip with the box not focused: its pointerdown left alone, traced pick box=0", !tap($("pick")) && P.has(/^pick box=0$/) && picked === 2);

  // every control, those of the page and those made later: none takes the focus from the box
  $("text").focus();
  bub("r1").dispatchEvent(new w.MouseEvent("dblclick", { bubbles: true }));  // the reply bar and its ✕
  bub("r1").querySelector(":scope > span").dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));  // its menu
  $("text").focus();
  // the menu's own first: a tap anywhere else closes it (and its buttons go)
  const controls = [...d.querySelectorAll("button, [role=slider]")].filter((el) => !el.closest("#viewer"))
    .sort((a, b) => Boolean(b.closest("#menu")) - Boolean(a.closest("#menu")));
  const missing = ["#pick", "#unreply", "#sendbtn", "#toggle", "#speak", "#mute", "#nr", "#clear", "#down", "#pplay", "#pseek", "#pclose",
                   "#menu button", ".att button", ".share", ".quote", "button.track"].filter((s) => !controls.some((el) => el.matches(s)));
  check("the controls tested include the clip, ✕ of the reply, a bubble's menu, an attachment's ✕, ⤴, a quote, a chip", missing.length === 0, missing.join(" "));
  const notKept = controls.filter((el) => { $("text").focus(); return !down(el); }).map((el) => el.id || el.className || el.textContent);
  check(`every control (${controls.length}): its pointerdown never takes the focus from the box`, notKept.length === 0, notKept.join(" | "));
  // should the box lose the focus anyway (an old WebKit moving it on the tap), it gets it back in the same tap
  for (const sel of ["#unreply", ".share", "#pick"]) {
    $("text").focus();
    const el = d.querySelector(sel);
    down(el);
    $("text").blur();
    el.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
    check(`${sel}: the focus lost in the tap comes back in the same tap`, d.activeElement === $("text"), d.activeElement.id);
  }
  await sleep(30);
  // what is no control lets the keyboard go: the words, a picture, a link; and the box itself is the browser's
  $("text").focus();
  check("a tap on a bubble's words: left alone (the keyboard goes, as Telegram's)", !down(bub("u2").querySelector(":scope > span")));
  check("a tap on a picture: left alone", !down(bub("i1").querySelector("img")));
  check("a tap on a link: left alone", !down(bub("r1").querySelector("a")));
  check("a tap on the box: left alone", !down($("text")));
  // a control made after the load (a future button) is covered too
  const later = d.createElement("button");
  $("mic").append(later);
  $("text").focus();
  check("a button made later: covered, with nothing to wire", down(later));
  // not typing: every control behaves as a plain button
  $("text").blur();
  check("not typing: no control's pointerdown is prevented", controls.every((el) => !down(el)));

  console.log(`${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log(e); process.exit(2); });
