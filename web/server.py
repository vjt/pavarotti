#!/usr/bin/env python3
"""voce — the phone's side of a spoken conversation with a Claude Code session.

The phone records and speaks; the transcription happens on the host, outside this server, which only
moves files and text, with the standard library alone:

    POST /api/say    {text}        page → one JSON file in the inbox, which a watcher hands to the
                                   session and then removes → 202 {id}
    POST /api/audio  (audio/wav)   page → <name>.wav and <name>.json {id, time, text: "", audio: true}
                                   in the inbox: the watcher transcribes it, then as above → 202 {id}
    POST /api/heard  {id, text}    reply side: the transcript of an audio message → the pages
    GET  /api/events               Server-Sent Events to every open page: messages and their state. A
                                   page connecting puts a {wake: true} file in the inbox, at most
                                   every WAKE_EVERY seconds: the watcher gets the transcriber ready
    POST /api/reply  {text, re?}   from VOCE_REPLY_FROM with the reply token (bin/voce-say) → the pages
    POST /api/voice/<id> (wav)     reply side: the reply <id> spoken (bin/voce-say synthesizes it), kept
                                   in $VOCE_DATA/voice while the reply is in the history → the pages get
                                   its URL, GET /api/voice/<id> (cookie), and play it
    GET  /api/history              the last messages, for a reloaded page or a session that lost its own

Auth: the page link carries ?t=<VOCE_TOKEN>, which becomes a cookie; the API wants that cookie. The
reply side (/api/reply, /api/heard) wants `Authorization: Bearer <VOCE_REPLY_TOKEN>` from an address in
VOCE_REPLY_FROM. Every request must come from a private address. Static files carry no secret and need
no auth.

Environment: VOCE_TOKEN, VOCE_REPLY_TOKEN (required), VOCE_REPLY_FROM (comma separated, default
loopback), VOCE_DATA (/data), VOCE_PORT (443), VOCE_CERT / VOCE_KEY (/certs/cert.pem, key.pem; an
empty VOCE_CERT serves plain HTTP), VOCE_HISTORY (entries kept, 100).
"""
import hmac
import ipaddress
import json
import os
import queue
import re
import secrets
import signal
import ssl
import sys
import threading
import time
from datetime import datetime, timezone
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

HERE = os.path.dirname(os.path.abspath(__file__))
STATIC = {  # path → (file, content type); index.html gets its own CSP below
    "/": ("index.html", "text/html; charset=utf-8"),
    "/index.html": ("index.html", "text/html; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/sw.js": ("sw.js", "text/javascript; charset=utf-8"),
    "/voce.webmanifest": ("voce.webmanifest", "application/manifest+json"),
    "/speech-test.html": ("speech-test.html", "text/html; charset=utf-8"),
    "/speech-test.webmanifest": ("speech-test.webmanifest", "application/manifest+json"),
}
CSP = ("default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; "
       "base-uri 'none'; frame-ancestors 'none'")
COOKIE = "voce"
MAX_BODY = 64 * 1024
MAX_AUDIO = 2 * 1024 * 1024  # 30 s of 16 kHz 16-bit mono is under 1 MB
MAX_VOICE = 32 * 1024 * 1024  # 10 minutes of 24 kHz 16-bit mono
VOICE_PATH = re.compile(r"/api/voice/([0-9a-f]{8})")
AUDIO_TYPES = ("audio/wav", "audio/wave", "audio/x-wav")
WAKE_EVERY = 600
MAX_SAY = 4000
MAX_REPLY = 50000
MAX_PAGES = 16  # open event streams: each holds a thread


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def log(msg):
    print(f"{now()} {msg}", file=sys.stderr, flush=True)


def write_atomic(path, data):
    tmp = os.path.join(os.path.dirname(path), f".tmp-{os.path.basename(path)}")
    with open(tmp, "wb") as f:
        f.write(data if isinstance(data, bytes) else data.encode())
    os.replace(tmp, path)


class Hub:
    """History, open event streams, and the inbox files not yet taken by the watcher."""

    def __init__(self, data, keep):
        self.inbox = os.path.join(data, "inbox")
        self.history_file = os.path.join(data, "history.json")
        self.keep = keep
        self.voice_dir = os.path.join(data, "voice")
        os.makedirs(self.inbox, exist_ok=True)
        os.makedirs(self.voice_dir, exist_ok=True)
        self.lock = threading.Lock()
        self.pages = set()
        self.waiting = {}  # inbox path → message id
        self.woke = None   # time.monotonic() of the last wake file
        try:
            with open(self.history_file, encoding="utf-8") as f:
                self.history = json.load(f)
        except FileNotFoundError:
            self.history = []
        threading.Thread(target=self._watch_inbox, daemon=True).start()

    def _broadcast(self, event, obj):
        data = f"event: {event}\ndata: {json.dumps(obj, ensure_ascii=False)}\n\n".encode()
        for q in self.pages:
            q.put(data)

    def _save(self):
        self.history = self.history[-self.keep:]
        write_atomic(self.history_file, json.dumps(self.history, ensure_ascii=False, indent=0))
        kept = {e["id"] + ".wav" for e in self.history if e.get("voice")}
        for name in os.listdir(self.voice_dir):  # a reply's audio goes with it
            if name not in kept and not name.startswith(".tmp-"):
                os.unlink(os.path.join(self.voice_dir, name))

    def voice(self, mid, wav):
        with self.lock:
            for e in reversed(self.history):
                if e["id"] == mid and e["who"] == "claude":
                    write_atomic(os.path.join(self.voice_dir, mid + ".wav"), wav)
                    e["voice"] = f"/api/voice/{mid}"
                    self._save()
                    self._broadcast("voice", {"id": mid, "url": e["voice"]})
                    return len(self.pages)
        return None

    def voice_file(self, mid):
        try:
            with open(os.path.join(self.voice_dir, mid + ".wav"), "rb") as f:
                return f.read()
        except FileNotFoundError:
            return None

    def _name(self, tag):
        t = time.time()  # names sort by time: the watcher takes what it finds oldest first
        return os.path.join(self.inbox, time.strftime("%Y%m%dT%H%M%S", time.gmtime(t)) + f"{int(t * 1000) % 1000:03d}-{tag}")

    def say(self, text, wav=None):
        """A message from the page: its text, or a WAV to transcribe (text "" until /api/heard)."""
        mid = secrets.token_hex(4)
        entry = {"id": mid, "time": now(), "who": "user", "text": text, "answered": False}
        msg = {"id": mid, "time": entry["time"], "text": text}
        if wav is not None:
            entry.update(audio=True, heard=False)
            msg["audio"] = True
        base = self._name(mid)
        with self.lock:
            if wav is not None:
                write_atomic(base + ".wav", wav)  # before the .json, which is what the watcher acts on
            write_atomic(base + ".json", json.dumps(msg, ensure_ascii=False))
            self.waiting[base + ".json"] = mid
            self.history.append(entry)
            self._save()
            self._broadcast("msg", entry)
            self._broadcast("status", {"id": mid, "state": "inviato"})
        return entry

    def heard(self, mid, text):
        with self.lock:
            for e in reversed(self.history):
                if e["id"] == mid and e.get("audio"):
                    e["text"], e["heard"] = text, True
                    self._save()
                    self._broadcast("heard", {"id": mid, "text": text})
                    return len(self.pages)
        return None

    def wake(self):
        with self.lock:
            if self.woke is not None and time.monotonic() - self.woke < WAKE_EVERY:
                return
            self.woke = time.monotonic()
            write_atomic(self._name("wake.json"), json.dumps({"wake": True, "time": now()}))

    def reply(self, text, re):
        entry = {"id": secrets.token_hex(4), "time": now(), "who": "claude", "text": text}
        if re:
            entry["re"] = re
        with self.lock:
            answered = []
            for e in self.history:  # a reply to one message answers it; one without `re` answers them all
                if e["who"] == "user" and not e.get("answered") and (not re or e["id"] == re):
                    e["answered"] = True
                    answered.append(e["id"])
            self.history.append(entry)
            self._save()
            self._broadcast("msg", entry)
            for mid in answered:
                self._broadcast("status", {"id": mid, "state": "risposta"})
            return entry, len(self.pages)

    def snapshot(self):
        with self.lock:
            return list(self.history)

    def join(self):
        with self.lock:
            if len(self.pages) >= MAX_PAGES:
                return None
            q = queue.Queue()
            self.pages.add(q)
            return q

    def leave(self, q):
        with self.lock:
            self.pages.discard(q)

    def _watch_inbox(self):
        """A file gone from the inbox has been handed to the session: tell the pages."""
        while True:
            time.sleep(0.5)
            with self.lock:
                for path, mid in list(self.waiting.items()):
                    if not os.path.exists(path):
                        del self.waiting[path]
                        self._broadcast("status", {"id": mid, "state": "ricevuto"})


class TLS:
    """The server context, rebuilt when the certificate files change (renewal), the old one kept on
    a failed load (a half-written file during the renewal)."""

    def __init__(self, cert, key):
        self.cert, self.key = cert, key
        self.lock = threading.Lock()
        self.stamp = None
        self.ctx = None
        self.checked = 0.0
        self.context()
        if self.ctx is None:
            sys.exit(f"voce: cannot load {cert} / {key}")

    def context(self):
        with self.lock:
            if time.monotonic() - self.checked < 5 and self.ctx:
                return self.ctx
            self.checked = time.monotonic()
            try:
                stamp = (os.stat(self.cert).st_mtime_ns, os.stat(self.key).st_mtime_ns)
                if stamp != self.stamp:
                    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
                    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
                    ctx.set_alpn_protocols(["http/1.1"])
                    ctx.load_cert_chain(self.cert, self.key)
                    self.ctx, self.stamp = ctx, stamp
                    log("certificate loaded")
            except (OSError, ssl.SSLError) as e:
                log(f"certificate not loaded, keeping the previous one: {e}")
            return self.ctx


class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 32

    def finish_request(self, request, client_address):
        # TLS handshake here, in the connection's own thread: a slow client never holds up accept().
        if self.tls:
            request.settimeout(10)
            try:
                request = self.tls.context().wrap_socket(request, server_side=True)
            except OSError:
                return
        try:
            self.RequestHandlerClass(request, client_address, self)
        finally:
            if self.tls:
                request.close()


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "voce"
    sys_version = ""
    timeout = 60

    # ---- plumbing

    def log_request(self, code="-", size="-"):
        # never the query string: the page link carries the token. A trace logs itself.
        if urlsplit(self.path).path == "/api/trace" and code == 204:
            return
        log(f"{self.client_address[0]} {self.command} {urlsplit(self.path).path} {code}")

    def log_error(self, fmt, *args):
        log(f"{self.client_address[0]} error: {fmt % args}")

    def send(self, code, body=b"", ctype="application/json", headers=()):
        if isinstance(body, (dict, list)):
            body = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        for k, v in headers:
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def fail(self, code, why):
        self.close_connection = True  # a body we did not read must not be taken for the next request
        self.send(code, {"error": why}, headers=[("Connection", "close")])

    def peer(self):
        return ipaddress.ip_address(self.client_address[0].removeprefix("::ffff:"))

    def cookie_ok(self):
        c = SimpleCookie()
        try:
            c.load(self.headers.get("Cookie", ""))
        except Exception:
            return False
        return COOKIE in c and hmac.compare_digest(c[COOKIE].value.encode(), self.server.token.encode())

    def reply_ok(self):
        auth = self.headers.get("Authorization", "")
        return (self.peer() in self.server.reply_from and auth.startswith("Bearer ")
                and hmac.compare_digest(auth[7:].encode(), self.server.reply_token.encode()))

    def body(self):
        if not self.headers.get("Content-Type", "").startswith("application/json"):
            return None, "json only"
        try:
            n = int(self.headers.get("Content-Length", ""))
        except ValueError:
            return None, "length required"
        if not 0 < n <= MAX_BODY:
            return None, "body too large"
        try:
            obj = json.loads(self.rfile.read(n))
        except ValueError:
            return None, "bad json"
        return (obj, None) if isinstance(obj, dict) else (None, "bad json")

    def wav(self, cap):
        """The request body, if it is a WAV of at most `cap` bytes; else None, the error already sent."""
        if self.headers.get("Content-Type", "").split(";")[0].strip().lower() not in AUDIO_TYPES:
            return self.fail(400, "wav only")
        try:
            n = int(self.headers.get("Content-Length", ""))
        except ValueError:
            return self.fail(411, "length required")
        if n > cap:
            return self.fail(413, "audio too large")
        wav = self.rfile.read(n) if n > 44 else b""
        if len(wav) != n or wav[:4] != b"RIFF" or wav[8:12] != b"WAVE":
            return self.fail(400, "not a wav")
        return wav

    def handle_one_request(self):
        try:
            super().handle_one_request()
        except (ConnectionError, TimeoutError, ssl.SSLError):
            self.close_connection = True

    # ---- routes

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        if not self.peer().is_private:
            return self.fail(403, "lan only")
        url = urlsplit(self.path)
        if url.path in STATIC:
            return self.static(url)
        m = VOICE_PATH.fullmatch(url.path)
        if m:
            if not (self.cookie_ok() or self.reply_ok()):
                return self.fail(401, "token")
            wav = self.server.hub.voice_file(m[1])
            return self.send(200, wav, "audio/wav") if wav else self.fail(404, "no such voice")
        if url.path == "/api/history":
            if not (self.cookie_ok() or self.reply_ok()):
                return self.fail(401, "token")
            return self.send(200, {"entries": self.server.hub.snapshot()})
        if url.path == "/api/events":
            if not self.cookie_ok():
                return self.fail(401, "token")
            return self.events()
        self.fail(404, "not found")

    def do_POST(self):
        if not self.peer().is_private:
            return self.fail(403, "lan only")
        path = urlsplit(self.path).path
        if path == "/api/say":
            if not self.cookie_ok():
                return self.fail(401, "token")
            obj, err = self.body()
            text = obj.get("text") if obj else None
            if not isinstance(text, str) or not text.strip() or len(text) > MAX_SAY:
                return self.fail(400, err or "text")
            entry = self.server.hub.say(" ".join(text.split()))
            return self.send(202, {"id": entry["id"], "entry": entry})
        if path == "/api/audio":
            if not self.cookie_ok():
                return self.fail(401, "token")
            wav = self.wav(MAX_AUDIO)
            if wav is None:
                return
            entry = self.server.hub.say("", wav)
            return self.send(202, {"id": entry["id"], "entry": entry})
        m = VOICE_PATH.fullmatch(path)
        if m:
            if self.peer() not in self.server.reply_from:
                return self.fail(403, "not from the host")
            if not self.reply_ok():
                return self.fail(401, "token")
            wav = self.wav(MAX_VOICE)
            if wav is None:
                return
            pages = self.server.hub.voice(m[1], wav)
            if pages is None:
                return self.fail(404, "no such reply")
            return self.send(200, {"id": m[1], "pages": pages})
        if path in ("/api/reply", "/api/heard"):
            if self.peer() not in self.server.reply_from:
                return self.fail(403, "not from the host")
            if not self.reply_ok():
                return self.fail(401, "token")
            obj, err = self.body()
            if path == "/api/heard":
                mid, text = (obj.get("id"), obj.get("text")) if obj else (None, None)
                if not isinstance(mid, str) or not isinstance(text, str) or len(text) > MAX_SAY:
                    return self.fail(400, err or "id, text")
                pages = self.server.hub.heard(mid, " ".join(text.split()))
                if pages is None:
                    return self.fail(404, "no such audio message")
                return self.send(200, {"id": mid, "pages": pages})
            text, re = (obj.get("text"), obj.get("re")) if obj else (None, None)
            if not isinstance(text, str) or not text.strip() or len(text) > MAX_REPLY:
                return self.fail(400, err or "text")
            if re is not None and not isinstance(re, str):
                return self.fail(400, "re")
            entry, pages = self.server.hub.reply(text.strip(), re)
            return self.send(200, {"id": entry["id"], "pages": pages})
        if path == "/api/trace":
            # the page's microphone and voice events, to the log: what the phone does is otherwise
            # invisible. Event names and numbers only, never what was said.
            if not self.cookie_ok():
                return self.fail(401, "token")
            obj, err = self.body()
            ev = obj.get("ev") if obj else None
            if not isinstance(ev, str) or not ev or len(ev) > 200:
                return self.fail(400, err or "ev")
            log(f"{self.client_address[0]} page: {ev.encode('unicode_escape').decode()}")
            return self.send(204)
        self.fail(404, "not found")

    def static(self, url):
        name, ctype = STATIC[url.path]
        headers = []
        token = parse_qs(url.query).get("t", [""])[0]
        if token and hmac.compare_digest(token.encode(), self.server.token.encode()):
            headers.append(("Set-Cookie", f"{COOKIE}={token}; Path=/; Max-Age=31536000; HttpOnly; Secure; "
                                          "SameSite=Strict"))
        if name == "index.html":
            headers.append(("Content-Security-Policy", CSP))
        with open(os.path.join(HERE, name), "rb") as f:
            self.send(200, f.read(), ctype, headers)

    def events(self):
        hub = self.server.hub
        q = hub.join()
        if q is None:
            return self.fail(503, "too many pages")
        hub.wake()
        self.close_connection = True
        try:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Transfer-Encoding", "chunked")
            self.end_headers()
            self.chunk(b"retry: 3000\n\n")
            while True:
                try:
                    data = q.get(timeout=20)
                except queue.Empty:
                    data = b": ping\n\n"  # keeps the stream open, and finds a page that went away
                self.chunk(data)
        except OSError:
            pass
        finally:
            hub.leave(q)

    def chunk(self, data):
        self.wfile.write(b"%x\r\n%s\r\n" % (len(data), data))
        self.wfile.flush()


def main():
    env = os.environ
    token, reply_token = env.get("VOCE_TOKEN", ""), env.get("VOCE_REPLY_TOKEN", "")
    if len(token) < 32 or len(reply_token) < 32 or token == reply_token:
        sys.exit("voce: VOCE_TOKEN and VOCE_REPLY_TOKEN must be set, 32+ characters, and differ")
    srv = Server(("0.0.0.0", int(env.get("VOCE_PORT", "443"))), Handler)
    srv.token, srv.reply_token = token, reply_token
    srv.reply_from = {ipaddress.ip_address(a.strip())
                      for a in env.get("VOCE_REPLY_FROM", "127.0.0.1,::1").split(",") if a.strip()}
    srv.hub = Hub(env.get("VOCE_DATA", "/data"), int(env.get("VOCE_HISTORY", "100")))
    cert = env.get("VOCE_CERT", "/certs/cert.pem")
    srv.tls = TLS(cert, env.get("VOCE_KEY", "/certs/key.pem")) if cert else None
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    log(f"listening on :{srv.server_address[1]} ({'https' if srv.tls else 'http'}), "
        f"replies from {', '.join(map(str, sorted(srv.reply_from, key=str)))}")
    srv.serve_forever()


if __name__ == "__main__":
    main()
