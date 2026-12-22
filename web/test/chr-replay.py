# «ascolta» in real Chromium: a throwaway server.py (plain HTTP on localhost, scratch data), the page with the speaker off and
# «parla» never pressed. The watcher is played here: a .replay in the inbox gets, a second later, an MP3 posted as voce-say
# --voice posts it (?replay=1). Measured: the menu on a reply, «ascolta» first (no «condividi»: no share sheet here); the
# tap makes the context and it runs; the voice made, fetched, decoded and played to its end (cached=0), a second tap
# instant (cached=1); the speaker still off; a live voice after it not played; no page error. Not measurable here: the
# gesture rule. This headless Chromium runs a context made with no gesture at all (the control, an init script's, even
# under --autoplay-policy=user-gesture-required): that the tap itself makes and resumes it is test-replay.js's to show.
# Writes <out>/out.json.
# usage: python3 chr-replay.py <web dir> <out dir>   (Playwright for Python, with its Chromium)
import glob, hashlib, io, json, math, os, socket, struct, subprocess, sys, tempfile, threading, time, urllib.request, wave
from playwright.sync_api import sync_playwright

WEB, OUT = sys.argv[1:3]
A, R = "a" * 40, "r" * 40
data = tempfile.mkdtemp(prefix="voce-replay-")
json.dump({"agents": [{"id": "notes", "title": "Notes"}],
           "users": [{"id": "alice", "name": "alice", "role": "admin", "token_sha256": hashlib.sha256(A.encode()).hexdigest(), "agents": ["notes"]}]},
          open(os.path.join(data, "agents.json"), "w"))
os.makedirs(os.path.join(data, "notes"))
s = socket.socket(); s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]; s.close()
env = dict(os.environ, VOCE_REPLY_TOKEN=R, VOCE_DATA=data, VOCE_PORT=str(port), VOCE_CERT="")
srvlog = os.path.join(OUT, "srv.log")
srv = subprocess.Popen([sys.executable, os.path.join(WEB, "server.py")], env=env, stderr=open(srvlog, "w"))
time.sleep(1.5)


def post(path, body, ctype="application/json"):
    r = urllib.request.Request(f"http://127.0.0.1:{port}/a/notes/{path}", body if isinstance(body, bytes) else json.dumps(body).encode(),
                               {"Content-Type": ctype, "Authorization": "Bearer " + R})
    with urllib.request.urlopen(r) as x:
        return json.loads(x.read())


def tone(seconds=1.0, rate=24000):
    b = io.BytesIO()
    with wave.open(b, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate)
        w.writeframes(b"".join(struct.pack("<h", int(6000 * math.sin(2 * math.pi * 440 * i / rate))) for i in range(int(seconds * rate))))
    # to a file, as voce-say does: into a pipe ffmpeg cannot go back to write the header that says how much to trim (1.0 s played 1.06)
    with tempfile.TemporaryDirectory() as d:
        mp3 = os.path.join(d, "r.mp3")
        subprocess.run(["ffmpeg", "-loglevel", "error", "-i", "-", "-c:a", "libmp3lame", "-b:a", "48k", mp3], input=b.getvalue(), check=True)
        with open(mp3, "rb") as f:
            return f.read()


made = []
def watcher():  # voce-watch and voce-say --voice, played: a second to synthesize, then the MP3 for the page waiting
    while True:
        for f in glob.glob(os.path.join(data, "notes", "inbox", "*.replay")):
            mid = json.load(open(f))["replay"]
            os.unlink(f)
            time.sleep(1)
            made.append(mid)
            post(f"api/voice/{mid}?replay=1", tone(), "audio/mpeg")
        time.sleep(0.1)
threading.Thread(target=watcher, daemon=True).start()

res, ok = {}, True
with sync_playwright() as pw:
    b = pw.chromium.launch(headless=True, args=["--autoplay-policy=user-gesture-required"])
    ctx = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, has_touch=True, is_mobile=True)
    # the control: a context made by the page with no gesture at all (Playwright's evaluate counts as one)
    ctx.add_init_script("window.__ctl = new AudioContext()")
    pg = ctx.new_page()
    errs, traces = [], []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.on("request", lambda q: traces.append(json.loads(q.post_data)["ev"].split(" ", 1)[1]) if q.url.endswith("/api/trace") else None)
    pg.goto(f"http://127.0.0.1:{port}/a/notes/?t={A}")
    pg.wait_for_timeout(1200)
    res["control"] = pg.evaluate("() => window.__ctl.state")  # made with no gesture: measured, not checked (see above)
    pg.tap("#speak"); pg.wait_for_timeout(400)  # the speaker off
    rid = post("api/reply", {"text": "arrivata col muto: " + "una frase da ascoltare dopo. " * 4})
    res["reply"] = {"speak": rid["speak"]}
    pg.wait_for_timeout(600)
    sel = f'#log .msg[data-id="{rid["id"]}"] > span'
    def tap_words():
        bb = pg.query_selector(sel).bounding_box()
        pg.touchscreen.tap(bb["x"] + 60, bb["y"] + bb["height"] / 2)
        pg.wait_for_timeout(400)
    def since(n):
        return traces[n:]
    tap_words()
    res["menu"] = pg.evaluate("() => [...document.querySelectorAll('#menu button')].map((x) => x.textContent).join('|')")
    n = len(traces)
    pg.tap("#menu button:has-text('ascolta')")
    pg.wait_for_timeout(3500)
    t = since(n)
    res["first"] = t
    first_ok = (res["menu"] == "ascolta|copia|rispondi" and "pop ascolta" in t
                and "ctx running" in t and any(x.startswith(f"replay id={rid['id']} cached=0 ms=") for x in t)
                and any(x.startswith("play start s=1.0") and "ctx=running" in x for x in t) and any(x.startswith("play end") for x in t)
                and made == [rid["id"]])
    n = len(traces)
    tap_words()
    pg.tap("#menu button:has-text('ascolta')")
    pg.wait_for_timeout(2000)
    t = since(n)
    res["second"] = t
    second_ok = (any(x.startswith(f"replay id={rid['id']} cached=1 ms=") for x in t) and any(x.startswith("play end") for x in t)
                 and made == [rid["id"]])
    res["speaker"] = pg.get_attribute("#speak", "aria-pressed")
    # a live reply's voice now, the speaker still off: written only
    n = len(traces)
    live = post("api/reply", {"text": "nuova, dal vivo"})
    post(f"api/voice/{live['id']}", tone(0.5), "audio/mpeg")
    pg.wait_for_timeout(1500)
    res["live"] = since(n)
    live_ok = not any(x.startswith("play start") for x in res["live"])
    res["log"] = [l.split(" ", 1)[1] for l in open(srvlog).read().splitlines() if " replay id=" in l]
    res["errors"] = errs
    ok = first_ok and second_ok and res["speaker"] == "true" and live_ok and not errs and res["reply"]["speak"] is False
    res["checks"] = {"first": first_ok, "second": second_ok, "speaker_off": res["speaker"] == "true", "live_not_played": live_ok}
    b.close()
srv.terminate()
res["ok"] = ok
json.dump(res, open(os.path.join(OUT, "out.json"), "w"), indent=1)
print("control, a context made with no gesture (not checked):", res["control"])
print("menu:", res["menu"])
print("first tap:", *res["first"], sep="\n  ")
print("second tap:", *res["second"], sep="\n  ")
print("live, speaker off:", *res["live"], sep="\n  ")
print("server:", *res["log"], sep="\n  ")
print("checks:", res["checks"], "errors:", res["errors"])
print("ALL OK" if ok else "NOT ALL OK")
