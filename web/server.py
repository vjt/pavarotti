#!/usr/bin/env python3
"""voce — the phone's side of spoken conversations with Claude Code sessions, one per agent.

The phone records and plays; transcription and synthesis happen on the host, outside this server, which
only moves files and text, with the standard library alone, Web Push aside. Each agent (a session) has its
own page, history, inbox and audio, all under /a/<id>/. A user's token opens the agents of that user's list,
and no other: one page can switch among them. A user is a person, with a name and a role (admin, publisher or
viewer), and every message the page sends carries them: the token is the only credential.
Under /a/<id>/:

    /  app.js  sw.js  voce.webmanifest   the page (?t=<token> once: it becomes the agent's cookie; in a browser
                                 that has the cookie of another person, or role, a question first, whose button
                                 POSTs the same address)
    rnnoise.js  rnnoise/*.wasm   the page's noise filter (an AudioWorklet and its WebAssembly)
    pdfjs/pdf.min.mjs  pdfjs/pdf.worker.min.mjs   the page's PDF viewer (PDF.js and its worker), at its first PDF
    POST api/say    {text, re?}  page → one JSON file in the agent's inbox, which a watcher hands to its
                                 session and then removes → 202 {id}. This and the three below write the
                                 sender, from its token, in the message and its history entry: from (the
                                 user's name) and role. re (a body field, or ?re= for the three below): the
                                 message it answers (Telegram's reply), an id in the history: the message gets
                                 `re`, the entry `reply` {id, who, text}, an excerpt made here
    POST api/audio?speech=<ms>&voiced=<ms>  (audio/wav)  page → <name>.wav and <name>.json {id, time,
                                 text: "", audio: true, speech?, voiced?} in the inbox: the watcher
                                 transcribes it, then as above → 202 {id}. speech: ms over the page's level
                                 gate; voiced: ms RNNoise took for voice, when it ran. more=1&p=<page>: cut at
                                 the page's cap while its person went on: speaking, as api/speaking {on: true}.
                                 The page cuts what a person says into pieces, and they are ONE message: its entry
                                 is `open` from the first until the watcher hands it on (api/said), and a piece
                                 that comes meanwhile is that message's, under its id: no entry, no event
    POST api/speaking  {on, p}   page <p> (the id of its event stream, api/events?p=) hears its person speak to this
                                 agent, or no longer does: a sentence open, or on its way here. Kept by that stream, whose
                                 end ends it: 409 for an `on` without one. The names speaking are speaking.json in the
                                 agent's data, for the watcher, which hands the session nothing of a person's spoken
                                 messages while that person speaks, then all of it as one; each name that leaves it puts
                                 a <time>-<id>.quiet file in the inbox, at which the watcher looks again. The pages get
                                 the names too, event `speaking` [<name>, …] (and on connect): an open message says
                                 «sto inviando» while its person speaks, «inviato per trascrizione» once not
    POST api/image?text=<caption>  (image/*: jpeg, png, gif, webp, heic) page → images/<name>.<ext>, kept,
                                 and <name>.json {id, time, text, image: "<name>.<ext>"} in the inbox
                                 → 202 {id}; GET api/image/<name>.<ext> shows it
    POST api/file?name=<its name>&text=<caption>  (any other file) page → files/<name>.<ext>, kept, and
                                 <name>.json {id, time, text, file: "<name>.<ext>", filename, size} in the inbox
                                 → 202 {id}; GET api/file/<name>.<ext> gives it back
    POST api/heard  {id, text}   reply side: the transcript of a piece of spoken message <id>, added to its words → the
                                 pages, `heard` {id, text}: all of them so far
    POST api/said  {id}          reply side (the watcher): spoken message <id> went to the session, all its person said
                                 as one line, or nothing of it was understood: no longer `open`, and what that person
                                 says next is another message → the pages, `status` {id, state: "ricevuto", open: false}
    POST api/seen  {ids?, speaking?}   reply side (bin/voce-say --seen, a watch's `seen` command in claude-watchd): the
                                 session read these messages' lines → each one not answered gets `seen`, the time, and
                                 the pages `status` {id, state: "letto", seen}. speaking: the messages whose SPEAKING
                                 line it read (the watcher's: their person speaks on) → `noticed`, the time, and
                                 `status` {id, noticed}: the page's 👀 on a message still open
    GET  api/events?p=<page>     Server-Sent Events to the agent's open pages, until their link is revoked or
                                 changes role, name or agents (agents.json): messages and their state;
                                 and `peer` {id, busy, bg, subs, wait, last} for each other agent the user
                                 opens: whether its session works, its background work, how many subagents
                                 work and wait, the time of its newest reply (the page's unread dot, with api/read).
                                 A page connecting puts a {wake: true} file in the inbox, at most every
                                 WAKE_EVERY seconds: the watcher gets the transcriber ready
    POST api/reply  {text, re?, tts?}  reply side (bin/voce-say) → the pages. tts {voice?, remote?}: the piper
                                 voices voce-say had (TTS_VOICE, TTS_VOICE_REMOTE), kept in the entry: «ascolta»
                                 speaks it with them
    POST api/reply-file?name=<its name>&text=<caption>&re=<id>&tts_voice=&tts_remote=   reply side: a file as a
                                 reply, kept in files/ as the page's → the pages (an image shown, anything else a card)
    POST api/voice/<id> (mp3)    reply side: the reply <id> spoken, kept while the reply is in the
                                 history → the pages get its URL, GET api/voice/<id>, and play it.
                                 ?replay=1: made for «ascolta» (below), kept the same way, for the pages that asked
                                 only: no `voice` event, no `voice` in the entry (a page would play it as a live one)
    POST api/replay/<id>         page: «ascolta», reply <id> (one with words) spoken again → 200 {id, url, cached,
                                 bytes, ms}, the page fetches url and plays it. Its voice is the kept one (cached:
                                 true); a reply never spoken (speech off) is asked of the watcher, once however many
                                 pages ask, as a <time>-<id>.replay file in the inbox (bin/voce-say --voice: bin/tts,
                                 the reply's `tts`), and waited for up to REPLAY_POLL s: 202 {id, taken} meanwhile (the
                                 page asks again), 503 {error} when it could not be made, or no watcher took it within
                                 REPLAY_TAKE s; 404 for no such reply. Nothing else: no event, no push, the speaker's
                                 choice as it was
    POST api/replay-failed  {id, error}   reply side (voce-say --voice): that voice could not be made → the page waiting
    GET  api/history             the last messages, for a reloaded page or a session that lost its own;
                                 for a page, also `agents` [{id, title, icon, busy, bg, subs, wait, last, notify, read}]:
                                 those its user opens, this one included (the page's switcher; notify: this person's
                                 choice, api/notify; read: api/read), and `me` {name, role, speak}
    POST api/state  {used, window, model, busy, work?, tool?, tat?, run?, bg?, waits?, subs?, done?, flows?, models?,
                     budget?, watchd?, stopped?, cut?}   reply side:
                                 the session's context fill, model, whether it is working (and since when, at
                                 what), what it does (activity_ok: its last tool call, the background work it
                                 waits on), its running subagents (each with its own, and wait) and just
                                 finished ones, a workflow's agents too (flow, phase; flows
                                 [{id, name, ended}]: the runs; cut {subs, wait, done}: how
                                 many more there was no room for), the models it may be
                                 switched to, the subscription's budget {at, level, lines, week?, today?,
                                 session?, chart?},
                                 its watches and scheduled tasks (watchd {watches, tasks, more}, see watchd_ok) →
                                 the pages (event `agent`, and on connect). stopped {held, since, ids}: the session was
                                 stopped with Esc and claude-watchd holds its lines (stopped_ok): the page's banner, and
                                 its messages `ids` shown as waiting. The first state that has it is pushed to the
                                 agent's people (tag stop-<agent>), the first without it replaces that notification
    POST api/unstop  {}          an admin's page: «Ripristina», the session stopped with Esc is to be restored (only while
                                 the state says stopped: 409 otherwise) → a <time>-<req>-unstop.request file in the inbox
                                 {unstop: true, req, from, role, time}: the watcher asks claude-watchdog (its `request`
                                 unstop, which types a line into the pane under its guards) → 202 {req}. The outcome comes
                                 back by api/request-done. Never done by anything but this tap
    POST api/dialog  {id, title?, lines, options: [{n, label}]}   reply side (bin/voce-say --dialog, from claude-watchdog's
                                 `dialog` event): a dialog open in the session's terminal, kept until it goes → the admins'
                                 pages, event `dialogs` {dialogs} (and on connect), a card with a button per option; a new one
                                 is pushed to the admins (tag dialog-<id>), unless a permission request is pending (its card
                                 shows that one). Kept in dialogs.json
    POST api/dialog-gone  {id}   reply side (voce-say --dialog-gone): it left the screen → the admins' pages; a pushed one's
                                 notification replaced
    POST api/dialog-answer  {id, choice}   an admin's page picks option `choice` (an `n` of its options) of a dialog still
                                 shown (409 otherwise) → a <time>-<req>-dialog.request file in the inbox {dialog: {id,
                                 choice}, req, from, role, time}: the watcher asks claude-watchdog (its `request` answer,
                                 which checks the dialog on screen is still that one) → 202 {req}
    POST api/request-done  {req, ok, why?}   reply side: how a request of the two above went (claude-watchdog's answer) →
                                 the admins' pages, event `request-done` {req, ok, why, kind, id?}. A dialog answered, or
                                 found gone (why "stale"), is dropped
                                 The .request files are not .json: a watcher from before them would hand them to the
                                 session as a MSG, and skips them
    POST api/clear               page: the session's context is to be cleared → a {clear: true} file in
                                 the inbox, for the watcher; at most one every CLEAR_EVERY seconds. Not
                                 for a viewer (403), nor api/model
    POST api/model  {name}       page: switch the session to model <name>, one of the `models` its watcher
                                 posted → a {model: name} file in the inbox; at most one every MODEL_EVERY s
    POST api/model-done  {name, result, line}   reply side: how the switch went → the pages (event `model`)
    POST api/speak  {on}         page: its person wants the replies of this agent spoken, or not (kept, per person
                                 and agent, speak.json; on by default). api/reply and api/reply-file answer
                                 `speak`: whether anybody wants this reply spoken, the people with the agent in
                                 front when there are some, else anybody who opens it: voce-say skips the
                                 synthesis when not. A message from the page carries its sender's `speak`
    POST api/notify  {on}        page: its person wants the replies of this agent as notifications, or not (kept, per
                                 person and agent, notify.json; on by default); api/history's `agents` carry it
    POST api/read  {time}        page: its person has seen this agent's replies up to the one of `time`, the newest it
                                 showed ("": an agent met before its first reply). Kept per person, for all their agents
                                 ($VOCE_DATA/read.json {name: {agent: time}}), where a time only moves forward → 200
                                 {read}, the time kept, and that person's open pages, whatever agent each shows, event
                                 `read` {agent, time}; api/history's `agents` carry it (`read`; null: never met). An agent
                                 whose `last` is later has the page's unread dot: the same on every device of a person
    POST api/trace  {ev}         the page's microphone and playback events, to the log
    GET  api/settings            an admin's page only (403 for anyone else): the session's .claude/settings.local.json as
                                 its watcher last posted it {path, exists, hash, size, mtime_ns, text, backups, problem}
                                 (null before it did), and the outcomes of the latest writes asked for, `done`
    POST api/settings  {base, text} | {base, restore}   an admin's page: the file is to become `text` (checked here:
                                 JSON, an object, no key twice, at most MAX_SETTINGS bytes), or the kept version `restore`
                                 (one of the backups) → a {settings: {base, text|restore}, req} file in the inbox, which the
                                 watcher writes (bin/voce-settings, on the host: this server never touches the session's
                                 files) only if the file on disk is still `base` (its hash; "none": no file) → 202 {req};
                                 409 when the file posted is not `base` already. The outcome comes back by api/settings-done
    POST api/rules  {kind, rules, proposed?}   an admin's page: Claude Code's verdict on each rule, from claude-tgbot's
                                 ccrules.py (VOCE_TGBOT: its checkout, mounted read-only), the one grammar: {verdicts:
                                 [{tool, pattern, error, warning, message, args, broader?}]} (broader: with `proposed`,
                                 the rule at the same place, not shown to allow nothing more); 503 without ccrules.py
    POST api/settings-file  {path, exists, hash, ...}   reply side (the watcher): the file, as it is now → the admins'
                                 pages, event `settings` {hash, exists, mtime_ns} (no content: the page asks for it)
    POST api/settings-done  {req, ok, error?, problems?, hash?, backup?, unchanged?}   reply side: how a write went →
                                 the admins' pages, event `settings-done`
    POST api/perms  {pending, done}   reply side (the watcher, bin/voce-perm list): the session's permission requests a
                                 claude-tgbot hook waits on, and how the last ones ended → the admins' pages, event
                                 `perms` {pending} when it changes, `perm-done` {id, tool, choice, by, where, rules} for
                                 one that was pending here and ended (on Telegram, in the pane, here, or nobody); a new
                                 one is pushed to its admins (none with a page open; the bell), tag perm-<id>, and the
                                 notification replaced when it ends; `more` on one: the characters of it left out, only
                                 a no can be given here. The count is in `peer` and api/history's `agents`
                                 (`perms`), for an admin's page only
    GET  api/perms               an admin's page only: {pending, done}
    POST api/perm  {id, choice: y|a|n, rules?}   an admin's page answers a pending request (rules: the «always» rules,
                                 edited) → a {perm: {id, choice, rules}, req} file in the inbox: the watcher writes the
                                 hook's answer (bin/voce-perm answer, on the host) → 202 {req}; 409 when it is not pending
    POST api/perm-answer  {req, ok, error?}   reply side: how writing that answer went → the admins' pages
    GET  api/push                {key}: the VAPID public key, for the page's PushManager.subscribe
    POST api/push   {endpoint, keys: {p256dh, auth}}   page: its push subscription (one per device),
                                 kept in push.json with its owner, the person of the request, and the link it
                                 came with (its token's hash), as long as that link opens the agent. A reply is
                                 pushed, {title, body, agent}, to each device of a person who has no voce
                                 page open, on any agent and any device (an event stream: a page closes its
                                 own when hidden), and wants this agent's notifications (api/notify); the
                                 service worker shows it. The page posts it again at every start. 404/410 drops it
    icon-180.png icon-192.png icon-512.png   the agent's Home-screen icon, if $VOCE_DATA/<id>/ has them
                                 (bin/voce-agent icon): index.html and the manifest name them only then
    icons/<hash>-180.png -192 -512   a user's own Home-screen icon, $VOCE_DATA/icons/ (bin/voce-agent user icon),
                                 in place of the agent's: index.html, for a request of that user (its ?t=, else
                                 its cookie), names it, and the manifest as voce.webmanifest?i=<hash>, whose
                                 icons are then those. The header's avatar stays the agent's. No cookie, as the
                                 agent's

/ redirects to the first agent. Agents and users are $VOCE_DATA/agents.json, {"agents": [{id, title}],
"users": [{id, token_sha256, agents: [<agent id>...], name?, role?, icon?}]}, written by bin/voce-agent and re-read
when it changes; each agent's data is in $VOCE_DATA/<id>/. A user without a name is named by its id, one
without a role is a publisher. In a file from before users, an agent's own token_sha256 is a user who opens
that agent alone.

Auth: the page link /a/<id>/?t=<token> carries a user's token once. If that user opens agent <id>, it becomes
a cookie voce_<id> with Path=/a/<id>/, and, for a user who opens more than one agent, a cookie voce with
Path=/a/ too, which the page's requests to its other agents carry. Every request under /a/<id>/ that needs
a page's auth wants one of those two cookies, of a user whose list has <id>: checked here, on each request,
never only in the page. The reply side wants `Authorization: Bearer
<VOCE_REPLY_TOKEN>` (one for every agent: the sessions run on the host) from an address in
VOCE_REPLY_FROM. Every request must come from a private address, or from 100.64.0.0/10 (carrier-grade
NAT, which some VPNs hand out: not routed on the Internet either). A POST, or an event stream, that another
origin's page asked for is refused, cookie or not (Handler.route).

Environment: VOCE_REPLY_TOKEN (required), VOCE_REPLY_FROM (comma separated, default loopback),
VOCE_DATA (/data), VOCE_PORT (443), VOCE_CERT / VOCE_KEY (/acme/live/fullchain.pem, key.pem; an empty
VOCE_CERT serves plain HTTP), VOCE_HISTORY (entries kept per agent and person, 100: Hub._save), VOCE_DOMAIN (the VAPID
`sub`).

Files and images, from either side, are never deleted, and go back only to the agent's cookie or the reply
token. Their content never runs on this origin, which is the agent's session: stored under a name of ours,
only images and PDFs whose bytes say so, and audio and video files by their extension, are served inline, as their
own type (the page plays the media in place, byte ranges answered); anything else is a download,
application/octet-stream; all of them nosniff and CSP sandbox.

Web Push needs http_ece, cryptography and py_vapid (the image has them); without them it is off. Its VAPID
key is made once, $VOCE_DATA/vapid.pem (600).
"""
import base64
import gzip
import hashlib
import hmac
import html
import importlib.machinery
import importlib.util
import ipaddress
import json
import os
import queue
import re
import secrets
import select
import shutil
import signal
import socket
import ssl
import sys
import threading
import time
import unicodedata
import urllib.error
import urllib.request
from datetime import datetime, timezone
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

try:
    import http_ece
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    from py_vapid import Vapid
except ImportError:
    http_ece = None

HERE = os.path.dirname(os.path.abspath(__file__))
STATIC = {  # outside the agents: a diagnostic page
    "/speech-test.html": ("speech-test.html", "text/html; charset=utf-8"),
    "/speech-test.webmanifest": ("speech-test.webmanifest", "application/manifest+json"),
}
PAGE = {  # under /a/<id>/; index.html gets the agent's title and its own CSP
    "": ("index.html", "text/html; charset=utf-8"),
    "index.html": ("index.html", "text/html; charset=utf-8"),
    "app.js": ("app.js", "text/javascript; charset=utf-8"),
    "sw.js": ("sw.js", "text/javascript; charset=utf-8"),
    "rnnoise.js": ("rnnoise.js", "text/javascript; charset=utf-8"),  # the page's noise filter, an AudioWorklet
    "rnnoise/rnnoise.wasm": ("rnnoise/rnnoise.wasm", "application/wasm"),
    "rnnoise/rnnoise_simd.wasm": ("rnnoise/rnnoise_simd.wasm", "application/wasm"),
    # PDF.js 6.5.438 (npm pdfjs-dist, sha512-vg8Pw1x+AFKy4AMDvhuWl5cOYV8d698UoEANoFFhc79hqXDnZQqnOXoxw3HG907WHOg1JYOvLhP756boddFxpA==),
    # its legacy build as published (pdfjs/LICENSE, Apache 2.0): the modern build calls Map.prototype.getOrInsertComputed,
    # which neither Chromium 136 nor WebKit 18.4 has (measured). The page loads it at the first PDF it opens
    "pdfjs/pdf.min.mjs": ("pdfjs/pdf.min.mjs", "text/javascript; charset=utf-8"),
    "pdfjs/pdf.worker.min.mjs": ("pdfjs/pdf.worker.min.mjs", "text/javascript; charset=utf-8"),
}
AGENT_ID = r"[a-z][a-z0-9-]{0,31}"
AGENT_PATH = re.compile(rf"/a/({AGENT_ID})(/.*)?")
# wasm-unsafe-eval: the noise filter compiles its WebAssembly (served from here) in the page's worklet
# blob: the thumbnail of a file waiting to be sent (URL.createObjectURL), refused without it
# media-src https: the native player of an audio or video link in a message, from wherever it points (only https: an
# http one would be mixed content)
CSP = ("default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; "
       "img-src 'self' data: blob:; media-src 'self' https:; base-uri 'none'; frame-ancestors 'none'")
# A link opened in a browser that is somebody else's here: whose it stays, asked before the cookie changes hands. No script;
# with no referrer at all the form's Origin would be null
OTHER = """<!doctype html><html lang="it"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta name="referrer" content="same-origin">
<title>Voce</title><style>body{{background:#111;color:#eee;font:18px system-ui;margin:12vh auto;max-width:24em;padding:0 1em}}
button,a{{display:block;box-sizing:border-box;width:100%;margin:1em 0;padding:.8em;border:1px solid #555;border-radius:.6em;
background:#222;color:#eee;font:inherit;text-align:center;text-decoration:none}}</style>
<p>Qui sei <b>{old}</b> ({old_role}). Il link è di <b>{new}</b> ({new_role}): se lo apri, da questo browser scrivi come <b>{new}</b>.
<a href="{stay}">Resta {old}</a><form method="post"><button>Apri come {new}</button></form></html>"""
OTHER_CSP = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
MAX_BODY = 64 * 1024
MAX_AUDIO = 2 * 1024 * 1024  # 30 s of 16 kHz 16-bit mono is under 1 MB
MAX_VOICE = 32 * 1024 * 1024  # an hour and a half at voce-say's 48 kbit/s
VOICE_PATH = re.compile(r"api/voice/([0-9a-f]{8})")
REPLAY_PATH = re.compile(r"api/replay/([0-9a-f]{8})")
# «ascolta» on a reply never spoken: a page's request waits this long for the voice, then hears 202 and asks again (well
# under a minute: a phone's browser, or a proxy, may give up on an answer that long in coming)
REPLAY_POLL = 25
# a request still in the inbox after this long: no watcher takes it (none runs, or one from before «ascolta», which skips
# .replay files). A watcher takes it as it comes, behind nobody's message
REPLAY_TAKE = 60
# taken and still not made: voce-say gives bin/tts 300 s, then tries its post for 20
REPLAY_MAX = 360
# a piper voice (it_IT-paola-medium): bin/tts puts it in a file name and in the remote's command line
TTS_NAME = re.compile(r"[A-Za-z][A-Za-z0-9_.-]{0,63}")
MAX_FILE = 500 * 1024 * 1024  # an image or any other file, from either side (an iPhone video of 94.5 MB was refused at 50)
KEEP_FREE = 10 * MAX_FILE  # files are kept for good, on a disk that others use too: this much of it is not for them
MAX_WAITING = 100  # messages of one person that the watcher has not taken yet: the next one is refused
CHUNK = 1024 * 1024  # a kept file goes to disk, and back out, this much at a time: never whole in memory
SNIFF = 16  # the bytes image_kind and file_ext look at
IMAGES = {"jpg": "image/jpeg", "png": "image/png", "gif": "image/gif", "webp": "image/webp", "heic": "image/heic"}
# a file served inline, as this type: only when its bytes said so on the way in (file_ext)
INLINE = {"jpg": "image/jpeg", "png": "image/png", "gif": "image/gif", "webp": "image/webp", "pdf": "application/pdf"}
# audio and video files, served as their type (named so by their extension: the page plays them in a native player). Not
# a page whatever the bytes are: nosniff and CSP sandbox, as everything kept. Byte ranges: Safari plays media only from
# a server that answers them (206)
MEDIA = {"mp3": "audio/mpeg", "m4a": "audio/mp4", "aac": "audio/aac", "ogg": "audio/ogg", "oga": "audio/ogg",
         "opus": "audio/ogg", "wav": "audio/wav", "flac": "audio/flac", "mp4": "video/mp4", "m4v": "video/mp4",
         "mov": "video/quicktime", "webm": "video/webm"}
KEPT_PATH = re.compile(r"api/(image|file)/(\d{8}T\d{9}-[0-9a-f]{8}\.([a-z0-9]{1,10}))")
ICONS = ("icon-180.png", "icon-192.png", "icon-512.png")
ICON_HASH = re.compile(r"[0-9a-f]{16}")  # a user's icon (bin/voce-agent user icon): $VOCE_DATA/icons/<hash>-<px>.png
USER_ICON = re.compile(r"icons/([0-9a-f]{16})-(180|192|512)\.png")
AUDIO_TYPES = ("audio/wav", "audio/wave", "audio/x-wav")
VOICE_TYPE = "audio/mpeg"  # a reply's voice: every browser's decodeAudioData takes MP3, at an eighth of a WAV
WAKE_EVERY = 600
CLEAR_EVERY = 60
MODEL_EVERY = 10
# typed into the session's terminal by the watcher: these characters only (claude-tgbot's MODEL_NAME)
MODEL_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9.\[\]_-]{0,55}")
MODEL_RESULTS = ("done", "sent", "busy", "no_agent", "no_box", "typing", "failed", "bad_name")
# A user's role, as claude-tgbot's: an admin and a publisher act, a viewer only talks (the session decides what its
# words are worth; here it cannot clear the session or switch its model). A name goes into the watcher's lines as
# FROM=<name>: no space, quote or =.
ROLES = ("admin", "publisher", "viewer")
USER_NAME = re.compile(r"[\w.-]{1,32}")
STATE_KEYS = ("used", "window", "model", "busy", "work", "tool", "tat", "run", "bg", "waits", "subs", "done", "flows",
              "models", "budget", "watchd", "stopped", "cut")
VIEWER_KEYS = ("used", "window", "model", "busy")  # what a viewer's page gets of it, and the stop
# Bytes of the state, compact UTF-8 JSON (wire): the watchd part has its own half, so a long schedule can never
# push out the rest. The watcher leaves out the tasks that come last until it fits (`more` counts them).
MAX_STATE = 16384
MAX_WATCHD = 8192
WATCH_STATES = ("up", "restarting", "dead")
CGNAT = ipaddress.ip_network("100.64.0.0/10")  # not is_private, not routed on the Internet either
MAX_SAY = 4000
MAX_REPLY = 50000
MAX_PAGES = 16  # open event streams per agent and person, each a thread: the oldest ends
MAX_SUBS = 8    # push subscriptions per agent and person: one per device, the oldest goes
PUSH_TEXT = 500  # a reply's characters in its notification
# The browsers' push services, these hosts and those under them: Safari's, Chrome's (and Android's), Firefox's, Edge's. The
# page says where to post a notification, and this server can reach what the page's person cannot
PUSH_HOSTS = ("push.apple.com", "fcm.googleapis.com", "jmt17.google.com", "push.services.mozilla.com", "notify.windows.com")
# a person's choices, per agent, each kept in <agent>/<choice>.json {name: bool}, on by default: the replies spoken (the
# speaker), the replies pushed (the bell)
CHOICES = ("speak", "notify")
QUOTE_TEXT = 140  # a quoted message's characters, in the reply that quotes it
# The session's .claude/settings.local.json: shown to and edited by an admin's page only. Its bytes at most (bin/voce-settings'
# MAX_TEXT), and a body that carries it as a JSON string (escapes) and its backups' list
MAX_SETTINGS = 128 * 1024
MAX_SETTINGS_BODY = 4 * MAX_SETTINGS
BACKUP_NAME = re.compile(r"\d{8}T\d{6}-[0-9a-f]{12}\.json")
HEX64 = re.compile(r"[0-9a-f]{64}")
REQ_ID = re.compile(r"[0-9a-f]{8}")
SETTINGS_DONE = 20  # outcomes kept, for a page that missed their event
MAX_RULES = 500  # rules in one api/rules question
# The session's permission requests (claude-tgbot's perm/): an admin's page only
PERM_ID = re.compile(r"[0-9a-f]{16}")
PERM_CHOICES = ("y", "a", "n")
PERM_KEEP = 50  # requests remembered after they ended (to say how), and outcomes kept for a page
MAX_PERMS_BODY = 4 * 1024 * 1024  # twenty requests of 20000 characters, which bin/voce-perm keeps to
# A dialog open in the session's terminal (claude-watchdog's `dialog` event): its id, the hash of its text, goes back to
# the watchdog in an answer. The dialogs kept, oldest dropped (one that never said it went: a watchdog that died)
DIALOG_ID = re.compile(r"[A-Za-z0-9_:+=-]{1,128}")
MAX_DIALOGS = 8
# claude-watchdog requests asked from the pages (unstop, a dialog's answer): what each one was, until its outcome comes
REQ_KEEP = 50
MSG_ID = re.compile(r"[0-9a-f]{8}")  # a message's id (Hub.say)
# the time of a reply a person has seen (api/read), as now() writes it: such strings sort as their times; "": none yet
TIME = re.compile(r"(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ)?")


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def log(msg):
    print(f"{now()} {msg}", file=sys.stderr, flush=True)


def image_kind(b):
    """The image's type from its first SNIFF bytes, the browser's Content-Type being only a claim; None if it
    is none of IMAGES."""
    if b[:3] == b"\xff\xd8\xff":
        return "jpg"
    if b[:8] == b"\x89PNG\r\n\x1a\n":
        return "png"
    if b[:6] in (b"GIF87a", b"GIF89a"):
        return "gif"
    if b[:4] == b"RIFF" and b[8:12] == b"WEBP":
        return "webp"
    if b[4:8] == b"ftyp" and b[8:12] in (b"heic", b"heix", b"hevc", b"hevx", b"mif1", b"msf1"):
        return "heic"
    return None


def file_ext(name, data):
    """A kept file's extension: from its first bytes for an image or a PDF, else from its name, sanitized, and never
    one of those (a .heic or a .pdf that is not one is a .bin): the host converts, and the page shows, by it."""
    kind = image_kind(data) or ("pdf" if data[:5] == b"%PDF-" else None)
    if kind:
        return kind
    ext = name.rsplit(".", 1)[1].lower() if "." in name else ""
    return ext if re.fullmatch(r"[a-z0-9]{1,10}", ext) and ext not in IMAGES and ext not in INLINE else "bin"


def file_label(name):
    """A file's own name, shown and given back as its name only: the last part of a path, without control and
    format characters (a right-to-left override would show another extension)."""
    name = "".join(c for c in name.replace("\\", "/").rsplit("/", 1)[-1] if unicodedata.category(c)[0] != "C")
    return name.strip()[:200] or "file"


def tidy(text):
    """Spaces collapsed within each line, the lines kept: the page's box has several."""
    return "\n".join(" ".join(line.split()) for line in text.strip().splitlines())


def tts_of(voice, remote):
    """{voice?, remote?}: the piper voices voce-say spoke a reply with (or would have), for «ascolta»; None for none.
    A name that is not a voice's is left out (the reply goes all the same): «ascolta» then speaks with bin/tts's own."""
    t = {k: v for k, v in (("voice", voice), ("remote", remote)) if isinstance(v, str) and TTS_NAME.fullmatch(v)}
    return t or None


def b64url(s):
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def push_service(endpoint):
    """Whether this address is one of a browser's push service; the log says which one is not."""
    url = urlsplit(endpoint)
    ok = url.scheme == "https" and any(f".{url.hostname}".endswith(f".{h}") for h in PUSH_HOSTS)
    if not ok:
        log(f"push: no service known here: {url.scheme} {url.hostname!r}")
    return ok


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """A push service answers where it was asked: its redirect is an answer as any other (HTTPError)."""

    def redirect_request(self, *args):
        return None


def subscription(obj):
    """A PushSubscription's toJSON(), {endpoint, keys: {p256dh, auth}}, checked; None if it is not one."""
    try:
        sub = {"endpoint": obj["endpoint"], "keys": {k: obj["keys"][k] for k in ("p256dh", "auth")}}
        ok = (len(sub["endpoint"]) <= 1024 and push_service(sub["endpoint"])
              and len(b64url(sub["keys"]["p256dh"])) == 65 and len(b64url(sub["keys"]["auth"])) == 16)
    except (KeyError, TypeError, AttributeError, ValueError):
        return None
    return sub if ok else None


def session_ok(s):
    """The budget's 5-hour window: its percent, its reset an epoch (null with no window open), its own level, and drawn, the
    percent at so many seconds from its start (an older usage.py has no points)."""
    def pct(x):
        return type(x) in (int, float) and abs(x) <= 1000  # NaN fails the bound
    points = s.get("points", [])
    return (pct(s["pct"]) and isinstance(points, list) and len(points) <= 64
            and all(isinstance(p, list) and len(p) == 2 and type(p[0]) is int and 0 <= p[0] <= 18000 and pct(p[1]) for p in points)
            and (s["reset"] is None or type(s["reset"]) is int and s["reset"] > 0)
            and type(s["level"]) is int and 0 <= s["level"] <= 3)


def chart_ok(c):
    """The budget's week drawn: reset an epoch, hourly the percents of the week's hours so far (null for an hour
    without a sample), line the budget line at the week's start and at the reset."""
    def pct(x):
        return type(x) in (int, float) and abs(x) <= 1000  # NaN fails the bound
    return (type(c["reset"]) is int and c["reset"] > 0 and isinstance(c["hourly"], list) and len(c["hourly"]) <= 170
            and all(x is None or pct(x) for x in c["hourly"])
            and isinstance(c["line"], list) and len(c["line"]) == 2 and all(pct(x) for x in c["line"]))


def wire(obj):
    """An object's size in bytes as compact UTF-8 JSON, the watcher's own measure (jq's tojson | utf8bytelength, never
    smaller than this)."""
    return len(json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode())


def watchd_ok(w):
    """The session's watches and schedule, as claude-watchd's state file has them and the watcher cut them: each
    watch's name, state, since when (epoch s), lines handed on, restarts, when the last line came; each task, soonest
    first: id, label, kind, cron, zone, next time (epoch s) and the start of its prompt; `more` tasks left out."""
    def num(x):
        return type(x) is int and x >= 0

    def text(x, n, empty=False):
        return isinstance(x, str) and (empty or x != "") and len(x) <= n
    return (isinstance(w["watches"], list)
            and all(text(x["name"], 64) and x["state"] in WATCH_STATES and all(num(x[k]) for k in ("since", "lines", "restarts"))
                    and (x.get("last") is None or num(x["last"])) for x in w["watches"])
            and isinstance(w["tasks"], list)
            and all(text(t["id"], 16) and t["kind"] in ("at", "cron") and text(t["tz"], 64) and text(t["prompt"], 200, True)
                    and (t.get("label") is None or text(t["label"], 80))
                    and (t.get("cron") is None or text(t["cron"], 64)) and (t.get("next") is None or num(t["next"]))
                    for t in w["tasks"])
            and (w.get("more") is None or num(w["more"])) and wire(w) <= MAX_WATCHD)


_ccrules = {"key": None, "mod": None, "lock": threading.Lock()}


def ccrules():
    """claude-tgbot's ccrules.py (VOCE_TGBOT: the checkout, in the container /tgbot mounted read-only), the grammar of
    Claude Code's rules the page shows: loaded again when it changes; None when it is not there (said at start)."""
    d = os.environ.get("VOCE_TGBOT")
    path = os.path.join(d, "ccrules.py") if d else None
    try:
        st = os.stat(path)
    except (OSError, TypeError):
        return None
    with _ccrules["lock"]:
        if _ccrules["key"] != (st.st_ino, st.st_mtime_ns):
            sys.dont_write_bytecode = True
            loader = importlib.machinery.SourceFileLoader("ccrules", path)
            mod = importlib.util.module_from_spec(importlib.util.spec_from_loader("ccrules", loader))
            loader.exec_module(mod)
            _ccrules.update(key=(st.st_ino, st.st_mtime_ns), mod=mod)
        return _ccrules["mod"]


def settings_text_error(text):
    """Why `text` cannot be a settings file, here (bin/voce-settings checks it again, with the rules): None if it can."""
    if not isinstance(text, str) or len(text.encode()) > MAX_SETTINGS:
        return f"text: a string of at most {MAX_SETTINGS // 1024} KB"

    def pairs(kv):
        keys = [k for k, _ in kv]
        if len(set(keys)) != len(keys):
            raise ValueError("a key given twice")
        return dict(kv)

    def const(name):
        raise ValueError(f"not JSON: {name}")
    try:
        obj = json.loads(text, object_pairs_hook=pairs, parse_constant=const)
    except ValueError as e:
        return f"not valid JSON: {e}"
    return None if isinstance(obj, dict) else "not a JSON object"


def settings_ok(m):
    """The file as the watcher posts it (bin/voce-settings show), checked."""
    try:
        return (isinstance(m["path"], str) and len(m["path"]) <= 4096 and type(m["exists"]) is bool
                and (m["hash"] is None and not m["exists"] or isinstance(m["hash"], str) and HEX64.fullmatch(m["hash"]))
                and type(m["size"]) is int and m["size"] >= 0 and type(m["mtime_ns"]) is int and m["mtime_ns"] >= 0
                and isinstance(m["text"], str) and len(m["text"].encode()) <= MAX_SETTINGS
                and (m.get("problem") is None or isinstance(m["problem"], str) and len(m["problem"]) <= 200)
                and isinstance(m["backups"], list) and len(m["backups"]) <= 50
                and all(isinstance(b["name"], str) and BACKUP_NAME.fullmatch(b["name"]) and isinstance(b["time"], str)
                        and len(b["time"]) <= 32 and type(b["size"]) is int and isinstance(b["hash"], str) and HEX64.fullmatch(b["hash"])
                        for b in m["backups"]))
    except (KeyError, TypeError):
        return False


def settings_done_ok(r):
    """How a write went, as the watcher posts it."""
    try:
        return (isinstance(r["req"], str) and REQ_ID.fullmatch(r["req"]) and type(r["ok"]) is bool
                and (r.get("error") is None or isinstance(r["error"], str) and len(r["error"]) <= 300)
                and (r.get("problems") is None or isinstance(r["problems"], list) and len(r["problems"]) <= 50
                     and all(isinstance(x, str) and len(x) <= 500 for x in r["problems"]))
                and (r.get("hash") is None or isinstance(r["hash"], str) and HEX64.fullmatch(r["hash"]))
                and (r.get("backup") is None or isinstance(r["backup"], str) and BACKUP_NAME.fullmatch(r["backup"]))
                and r.get("unchanged") in (True, False, None))
    except (KeyError, TypeError):
        return False


def perms_ok(m):
    """The requests as the watcher posts them (bin/voce-perm list), checked."""
    def text(x, n, empty=True):
        return isinstance(x, str) and (empty or x) and len(x) <= n

    def rules(x):
        return isinstance(x, list) and len(x) <= 10 and all(text(r, 1000, False) for r in x)
    try:
        return (isinstance(m["pending"], list) and len(m["pending"]) <= 20 and isinstance(m["done"], list) and len(m["done"]) <= 30
                and all(PERM_ID.fullmatch(p["id"]) and text(p["tool"], 100) and text(p["agent"], 100) and text(p["what"], 20000)
                        and text(p["desc"], 300) and rules(p["rules"]) and p["kind"] in ("dialog", "gate")
                        and type(p["at"]) is int and type(p["until"]) is int
                        and (p.get("more") is None or type(p["more"]) is int and p["more"] > 0) for p in m["pending"])
                and all(PERM_ID.fullmatch(d["id"]) and d["choice"] in (*PERM_CHOICES, None) and (d["by"] is None or text(d["by"], 64))
                        and text(d["where"], 32) and (d["rules"] is None or rules(d["rules"])) and type(d["at"]) is int
                        for d in m["done"]))
    except (KeyError, TypeError):
        return False


def stopped_ok(s):
    """The session stopped with Esc, as the watcher reads it in claude-watchd's state file: the lines held, by watch
    {<watch>: n}; since when (epoch s); ids, this page's messages among them."""
    return (isinstance(s["held"], dict) and len(s["held"]) <= 32
            and all(isinstance(k, str) and 0 < len(k) <= 64 and type(v) is int and v >= 0 for k, v in s["held"].items())
            and type(s["since"]) is int and s["since"] >= 0
            and (s.get("ids") is None or isinstance(s["ids"], list) and len(s["ids"]) <= 50
                 and all(isinstance(i, str) and MSG_ID.fullmatch(i) for i in s["ids"])))


def dialog_of(d):
    """A dialog as claude-watchdog reports it (its `dialog` event, through voce-say --dialog), checked and kept as
    {id, title, lines, options: [{n, label}]}: its id (the hash of its text), title, lines (the question and the options,
    as on screen) and options (n: the key that picks it); None if it is not one."""
    def text(x, n):
        return isinstance(x, str) and len(x) <= n
    try:
        title = d.get("title") or ""
        ok = (isinstance(d["id"], str) and DIALOG_ID.fullmatch(d["id"]) and text(title, 300)
              and isinstance(d["lines"], list) and len(d["lines"]) <= 200 and all(text(x, 1000) for x in d["lines"])
              and isinstance(d["options"], list) and 0 < len(d["options"]) <= 20
              and all(type(o["n"]) is int and 0 <= o["n"] <= 99 and text(o["label"], 200) for o in d["options"])
              and len({o["n"] for o in d["options"]}) == len(d["options"]))
    except (KeyError, TypeError, AttributeError):
        return None
    return {"id": d["id"], "title": title, "lines": d["lines"],
            "options": [{"n": o["n"], "label": o["label"]} for o in d["options"]]} if ok else None


def activity_ok(a):
    """What an agent does, the session's and each subagent's alike: its last tool call (tool, when it was made tat,
    run while it runs) and the background work it waits on (bg counting it, waits naming the oldest three)."""
    return ((a.get("tool") is None or isinstance(a["tool"], str) and len(a["tool"]) <= 40)
            and (a.get("tat") is None or type(a["tat"]) is int and a["tat"] >= 0)
            and a.get("run") in (True, None)
            and (a.get("bg") is None or type(a["bg"]) is int and 0 <= a["bg"] <= 999)
            and (a.get("waits") is None or isinstance(a["waits"], list) and len(a["waits"]) <= 3
                 and all(isinstance(w, str) and len(w) <= 80 for w in a["waits"])))


def state_ok(st):
    """The watcher's state, checked: the page shows it as it comes (as text). An older watcher sends only
    used, window, model, busy."""
    try:
        return (isinstance(st["used"], int) and isinstance(st["window"], int) and st["window"] > 0
                and 0 <= st["used"] <= 10 * st["window"] and isinstance(st["model"], str) and len(st["model"]) <= 40
                and st.get("busy") in (True, False, None)
                # what it does, the session and each subagent alike; a subagent's `wait` when it is not working
                and activity_ok(st) and all(activity_ok(s) and s.get("wait") in (True, None) for s in st.get("subs", []))
                and (st.get("work") is None or isinstance(st["work"]["since"], int) and isinstance(st["work"]["what"], str))
                and all(isinstance(s[k], t) for s in st.get("subs", []) for k, t in
                        (("desc", str), ("model", str), ("start", int), ("tool", str), ("last", int)))
                and all(isinstance(s["desc"], str) and isinstance(s["at"], int) for s in st.get("done", []))
                and all(isinstance(st.get(k, []), list) for k in ("subs", "done", "flows", "models"))
                # a workflow's agents name it by its run id (flow), with their phase; flows: each run's name and how many
                # of its agents ended
                and all(isinstance(s.get(k, ""), str) and len(s.get(k, "")) <= 80
                        for s in (*st.get("subs", []), *st.get("done", [])) for k in ("flow", "phase"))
                and all(isinstance(f["id"], str) and len(f["id"]) <= 80 and isinstance(f["name"], str) and len(f["name"]) <= 80
                        and type(f["ended"]) is int and f["ended"] >= 0 for f in st.get("flows", []))
                and len(st.get("models", [])) <= 8
                and all(isinstance(m, str) and MODEL_NAME.fullmatch(m) for m in st.get("models", []))
                and (st.get("budget") is None or isinstance(st["budget"]["at"], int)
                     and type(st["budget"]["level"]) is int and 0 <= st["budget"]["level"] <= 3
                     and isinstance(st["budget"]["lines"], list)
                     and len(st["budget"]["lines"]) <= 6 and all(isinstance(x, str) for x in st["budget"]["lines"])
                     # week {pct, line, level?}, today {spent, budget}: numbers, percents of the week (NaN fails the bound)
                     and all(type(x) in (int, float) and abs(x) <= 1000
                             for k in ("week", "today") for x in (st["budget"].get(k) or {}).values())
                     and (st["budget"].get("session") is None or session_ok(st["budget"]["session"]))
                     and (st["budget"].get("chart") is None or chart_ok(st["budget"]["chart"])))
                and (st.get("watchd") is None or watchd_ok(st["watchd"]))
                and (st.get("stopped") is None or stopped_ok(st["stopped"]))
                # the subagents there was no room for: how many at work, waiting, finished
                and (st.get("cut") is None or set(st["cut"]) == {"subs", "wait", "done"}
                     and all(type(n) is int and n >= 0 for n in st["cut"].values()))
                and wire(st) <= MAX_STATE)
    except (KeyError, TypeError, AttributeError):
        return False


def lan(ip):
    return ip.is_private or ip in CGNAT


def read_file(path):
    try:
        with open(path, "rb") as f:
            return f.read()
    except FileNotFoundError:
        return None


def for_viewer(state):
    """The session's state as a viewer gets it: how full, which model, whether it works, whether it was stopped and which
    messages wait; not at what, with whom, nor the names of its watches."""
    if not state:
        return None
    stop = state.get("stopped")
    return {**{k: state[k] for k in VIEWER_KEYS if k in state}, **({"stopped": {**stop, "held": {}}} if stop else {})}


def kept(path, none):
    """What the server keeps as JSON at `path`, of the type of `none`: the answer when there is no such file. One that is
    not that (cut short with the power, or by hand) is set aside, the log says so, and the server goes on without."""
    data = read_file(path)
    if data is None:
        return none
    try:
        obj = json.loads(data)
        if type(obj) is type(none):
            return obj
    except ValueError:
        pass
    aside = f"{path}.broken-{time.strftime('%Y%m%dT%H%M%S')}"
    os.rename(path, aside)
    log(f"{path}: not what was kept there, {len(data)} bytes, set aside as {os.path.basename(aside)}")
    return none


def write_atomic(path, data):
    """The file, whole: on the disk before it takes the old one's name (without that, a power cut may leave it empty)."""
    tmp = os.path.join(os.path.dirname(path), f".tmp-{os.path.basename(path)}")
    with open(tmp, "wb") as f:
        f.write(data if isinstance(data, bytes) else data.encode())
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)


class Hub:
    """History, open event streams, and the inbox files not yet taken by the watcher."""

    def __init__(self, data, keep):
        self.data = data
        self.id = os.path.basename(data)
        self.inbox = os.path.join(data, "inbox")
        self.history_file = os.path.join(data, "history.json")
        self.keep = keep
        self.voice_dir = os.path.join(data, "voice")
        self.image_dir = os.path.join(data, "images")  # never pruned: the session reads them when it wants
        self.file_dir = os.path.join(data, "files")  # the same, for any other file, and for the session's
        for d in (self.inbox, self.voice_dir, self.image_dir, self.file_dir):
            os.makedirs(d, exist_ok=True)
        for d in (self.image_dir, self.file_dir):  # uploads cut off by a server that stopped: no Hub, no upload yet
            for name in os.listdir(d):
                if name.startswith(".tmp-"):
                    os.unlink(os.path.join(d, name))
        self.lock = threading.Lock()
        self.pages = set()
        # the event streams of pages showing another agent of the same user: they get this one's `peer` only, and do
        # not count as pages (a reply is pushed to the phone while nobody has this agent in front)
        self.peeks = set()
        self.told = None  # the last `peer` sent to them
        self.present = {}  # event stream → the name of the person whose page shows this agent
        # the streams of the pages that hear their person speak (api/speaking), each found by its page's id; their names
        # are speaking.json, the watcher's. A stream's end ends it; a server that starts knows none
        self.page_ids = {}
        self.speaking = set()
        self.speaking_file = os.path.join(data, "speaking.json")
        stale = read_file(self.speaking_file) not in (None, b"[]")
        write_atomic(self.speaking_file, "[]")
        if stale:
            self._quiet()
        self.choices = {k: kept(os.path.join(data, f"{k}.json"), {}) for k in CHOICES}
        self.waiting = {}  # inbox path → (message id, whose; None for the id of a piece of a spoken one)
        self.marks = {}  # kind → time.monotonic() of its last file in the inbox (wake, clear, model)
        # «ascolta»: reply id → its voice asked of the watcher and not made yet, {done: an Event, t0: monotonic() of the
        # request, file: its request in the inbox, error: why it could not be made}
        self.replays = {}
        self.state = None  # the session's, from the watcher: context fill, model, busy, subagents, models
        # the session's .claude/settings.local.json, as the watcher last posted it, and the outcomes of the latest writes:
        # for the admins' pages only, the event streams in `admins`
        self.settings = None
        self.settings_done = []
        self.admins, self.viewers = set(), set()  # their event streams, among `pages`
        # its permission requests (claude-tgbot's perm/), from the watcher: pending now (None before it posted), the ones
        # seen pending (id → the request: to say how one ended), how they ended (for a page), the ones pushed
        self.perms = None
        self.perm_seen = {}
        self.perm_done = []
        self.perm_pushed = set()
        self.admin_peeks = set()  # the peeks of admins' pages: they get `perms` and `dialogs` in `peer`
        # the dialogs open in the session's terminal (claude-watchdog's, through voce-say), id → dialog, oldest first, kept
        # in dialogs.json (a restarted server still shows them): for the admins' pages; the ones pushed
        self.dialogs_file = os.path.join(data, "dialogs.json")
        self.dialogs = {d["id"]: d for d in map(dialog_of, kept(self.dialogs_file, [])) if d}
        self.dialog_pushed = set()
        self.requests = {}  # the requests for claude-watchdog asked from a page, req → {kind, id?}, until their outcome
        self.stop_pushed = False  # the stop's notification went out: the state without it replaces it
        self.push_file = os.path.join(data, "push.json")
        self.subs = [s for s in kept(self.push_file, []) if push_service(s["endpoint"])]
        self.history = kept(self.history_file, [])
        self.last = next((e["time"] for e in reversed(self.history) if e["who"] == "claude"), None)  # newest reply
        threading.Thread(target=self._watch_inbox, daemon=True).start()

    def _broadcast(self, event, obj, to=None):
        """An event to the agent's open pages, or to those in `to`: its admins', its viewers'."""
        data = f"event: {event}\ndata: {json.dumps(obj, ensure_ascii=False)}\n\n".encode()
        for q in self.pages if to is None else to:
            q.put(data)

    def tell(self, name, event, obj):
        """An event to the open pages of one person here."""
        data = f"event: {event}\ndata: {json.dumps(obj)}\n\n".encode()
        with self.lock:
            for q, who in self.present.items():
                if who == name:
                    q.put(data)

    @staticmethod
    def settings_meta(m):
        return {"hash": m["hash"], "exists": m["exists"], "mtime_ns": m["mtime_ns"], "problem": m.get("problem")}

    def set_settings(self, m):
        """The file as it is now, from the watcher; one older than the one held (both there: its mtime) is dropped, since
        the watcher posts it from two places. The admins' pages are told its hash, never its content."""
        with self.lock:
            cur = self.settings
            if cur and cur["exists"] and m["exists"] and m["mtime_ns"] < cur["mtime_ns"]:
                return None
            changed = cur is None or self.settings_meta(cur) != self.settings_meta(m) or cur["backups"] != m["backups"]
            self.settings = m
            if changed:
                self._broadcast("settings", self.settings_meta(m), self.admins)
            return len(self.admins)

    def set_settings_done(self, r):
        with self.lock:
            self.settings_done = (self.settings_done + [r])[-SETTINGS_DONE:]
            self._broadcast("settings-done", r, self.admins)
            return len(self.admins)

    def set_perms(self, m):
        """The requests as they are now. Returns (the new ones, the ones that ended with their outcome) for the pushes.
        One that left the pending list without an outcome yet is told when the outcome comes (a later post)."""
        with self.lock:
            before = {p["id"] for p in self.perms or []}
            now = {p["id"]: p for p in m["pending"]}
            new = [p for i, p in now.items() if i not in before and i not in self.perm_seen]
            self.perm_seen.update(now)
            ended = []
            for d in m["done"]:
                if d["id"] in self.perm_seen and d["id"] not in now:
                    p = self.perm_seen.pop(d["id"])
                    ended.append({**d, "tool": p["tool"]})
            while len(self.perm_seen) > PERM_KEEP + len(now):  # forgotten, oldest first: never ended where it was seen
                self.perm_seen.pop(next(i for i in self.perm_seen if i not in now))
            changed = self.perms is None or [p["id"] for p in self.perms] != list(now)
            self.perms = m["pending"]
            if changed:
                self._broadcast("perms", {"pending": self.perms}, self.admins)
                self._tell_peeks()
            for e in ended:
                self.perm_done = (self.perm_done + [e])[-PERM_KEEP:]
                self._broadcast("perm-done", e, self.admins)
            return new, ended

    def perm_ask(self, sender, body):
        """An answer from an admin's page, for the watcher: {perm: {id, choice, rules?}, req, from, role, time}."""
        req = secrets.token_hex(4)
        with self.lock:
            write_atomic(self._name(f"{req}-perm.json"),
                         json.dumps({"perm": body, "req": req, "from": sender["from"], "role": sender["role"], "time": now()},
                                    ensure_ascii=False))
        return req

    def perm_answered(self, r):
        with self.lock:
            self._broadcast("perm-answer", r, self.admins)
            return len(self.admins)

    def ask(self, sender, kind, body):
        """A request for claude-watchdog from an admin's page, for the watcher: a <time>-<req>-<kind>.request file, {<kind>:
        body, req, from, role, time} (kind unstop, body true; kind dialog, body {id, choice}). Never a .json: a watcher
        from before these would hand it to the session as a MSG; it skips it."""
        req = secrets.token_hex(4)
        with self.lock:
            self.requests[req] = {"kind": kind, **({"id": body["id"]} if kind == "dialog" else {})}
            while len(self.requests) > REQ_KEEP:
                self.requests.pop(next(iter(self.requests)))
            write_atomic(self._name(f"{req}-{kind}.request"),
                         json.dumps({kind: body, "req": req, "from": sender["from"], "role": sender["role"], "time": now()},
                                    ensure_ascii=False))
        return req

    def request_done(self, r):
        """How a request went (the watcher, claude-watchdog's answer): the admins' pages get it with what it was (kind, the
        dialog's id). A dialog answered, or no longer on screen (stale), is dropped: returned, for its notification."""
        with self.lock:
            res = {**r, **self.requests.pop(r["req"], {"kind": None})}
            self._broadcast("request-done", res, self.admins)  # first: the card says how, then it goes
            gone = self._drop_dialog(res["id"]) if res["kind"] == "dialog" and (r["ok"] or r.get("why") == "stale") else None
            return res, gone

    def set_dialog(self, d):
        """A dialog on the session's screen: kept, the admins' pages told. True if it is new."""
        with self.lock:
            new = d["id"] not in self.dialogs
            self.dialogs[d["id"]] = d
            while len(self.dialogs) > MAX_DIALOGS:
                self.dialog_pushed.discard(self.dialogs.pop(next(iter(self.dialogs)))["id"])
            self._dialogs_changed()
            return new

    def drop_dialog(self, did):
        with self.lock:
            return self._drop_dialog(did)

    def _drop_dialog(self, did):
        """A dialog gone from the screen (under the lock): the one dropped, or None."""
        d = self.dialogs.pop(did, None)
        if d:
            self._dialogs_changed()
        return d

    def _dialogs_changed(self):
        write_atomic(self.dialogs_file, json.dumps(list(self.dialogs.values()), ensure_ascii=False))
        self._broadcast("dialogs", {"dialogs": list(self.dialogs.values())}, self.admins)
        self._tell_peeks()

    def settings_ask(self, sender, body):
        """A write of the settings file, for the watcher: {settings: {base, text|restore}, req, from, role, time}."""
        req = secrets.token_hex(4)
        with self.lock:
            write_atomic(self._name(f"{req}-settings.json"),
                         json.dumps({"settings": body, "req": req, "from": sender["from"], "role": sender["role"], "time": now()},
                                    ensure_ascii=False))
        return req

    def peer(self):
        """What a page showing another agent knows of this one: whether it works, the background work it waits on,
        how many of its subagents work and how many wait on theirs, the time of its newest reply, whether it was stopped
        with Esc."""
        st = self.state or {}
        subs, cut = [s for s in st.get("subs") or [] if isinstance(s, dict)], st.get("cut") or {"subs": 0, "wait": 0}
        return {"id": self.id, "busy": bool(st.get("busy")), "bg": st.get("bg") or 0,
                "subs": sum(not s.get("wait") for s in subs) + cut["subs"],
                "wait": sum(bool(s.get("wait") and s.get("bg")) for s in subs) + cut["wait"],
                "last": self.last, "stopped": bool(st.get("stopped"))}

    def _peer_for(self, q, p):
        """`peer` for one peeking stream: an admin's also gets how many permission requests and dialogs wait."""
        return {**p, "perms": len(self.perms or []), "dialogs": len(self.dialogs)} if q in self.admin_peeks else p

    def _tell_peeks(self, reply=False):
        p = self.peer()
        told = (p, len(self.perms or []), len(self.dialogs))
        if reply or told != self.told:  # the watcher posts its state every minute: told only when it changes
            self.told = told
            for q in self.peeks:
                q.put(f"event: peer\ndata: {json.dumps(self._peer_for(q, p))}\n\n".encode())

    def peek(self, q, admin=False):
        with self.lock:
            self.peeks.add(q)
            if admin:
                self.admin_peeks.add(q)
            q.put(f"event: peer\ndata: {json.dumps(self._peer_for(q, self.peer()))}\n\n".encode())

    def unpeek(self, q):
        with self.lock:
            self.peeks.discard(q)
            self.admin_peeks.discard(q)

    @staticmethod
    def waits(e):
        """A message its person waits an answer to: not one that nothing was understood of."""
        return e["who"] == "user" and not e.get("answered") and bool(e.get("text") or e.get("image") or e.get("file") or e.get("open"))

    def _save(self):
        # what stays: of each person, the newest `keep` of what is over (their messages and the replies to them) and the
        # newest `keep` of what waits for an answer; of the replies to nobody, the newest `keep`; and a question as long as
        # its answer. So a person's part goes only for newer things of the same person, and a question that waits not for
        # what was said after it, however much
        n, stay, asked = {}, [], set()
        for e in reversed(self.history):
            part = (e.get("from") if e["who"] == "user" else e.get("to"), self.waits(e))
            n[part] = n.get(part, 0) + 1
            if n[part] <= self.keep or e["id"] in asked:
                stay.append(e)
                asked.add(e.get("re"))
        self.history = stay[::-1]
        write_atomic(self.history_file, json.dumps(self.history, ensure_ascii=False, indent=0))
        kept = {e["id"] + ".mp3" for e in self.history if e["who"] == "claude"}
        for name in os.listdir(self.voice_dir):  # a reply's audio goes with it (spoken live, or made for «ascolta»)
            if name not in kept and not name.startswith(".tmp-"):
                os.unlink(os.path.join(self.voice_dir, name))

    def voice(self, mid, mp3, replay=False):
        """A reply's voice, kept in voice/. Live: the pages are told (event `voice`, the entry's `voice`) and play it. Made
        for «ascolta» (replay): only the pages waiting on api/replay get it. Either one answers those."""
        with self.lock:
            for e in reversed(self.history):
                if e["id"] == mid and e["who"] == "claude":
                    write_atomic(os.path.join(self.voice_dir, mid + ".mp3"), mp3)
                    r = self.replays.pop(mid, None)
                    if r:
                        r["done"].set()
                    if not replay:
                        e["voice"] = f"api/voice/{mid}"  # relative: the page is at /a/<id>/
                        self._save()
                        self._broadcast("voice", {"id": mid, "url": e["voice"]})
                    return len(self.pages)
        return None

    def replay(self, mid, wait):
        """«ascolta»: reply `mid`'s voice for a page. Kept: at once. Never made (speech off): asked of the watcher, once
        however many pages ask (a <time>-<id>.replay file in the inbox: never a .json, which a watcher from before would
        hand to the session as a message), and waited for up to `wait` s. Returns (how, info): ("cached", bytes);
        ("made", (bytes, ms since the request)); ("wait", taken: the watcher took the request); ("failed", why);
        ("none", None) for no reply with words."""
        path = os.path.join(self.voice_dir, mid + ".mp3")
        with self.lock:
            e = next((e for e in reversed(self.history) if e["id"] == mid), None)
            if not e or e["who"] != "claude" or not e.get("text"):
                return "none", None
            if os.path.exists(path):
                return "cached", os.path.getsize(path)
            r = self.replays.get(mid)
            if r is None:
                r = self.replays[mid] = {"done": threading.Event(), "t0": time.monotonic(), "file": self._name(f"{mid}.replay"),
                                         "error": None}
                write_atomic(r["file"], json.dumps({"replay": mid, "time": now()}))
        r["done"].wait(wait)
        with self.lock:
            if os.path.exists(path):
                return "made", (os.path.getsize(path), int((time.monotonic() - r["t0"]) * 1000))
            if not r["error"]:
                taken, age = not os.path.exists(r["file"]), time.monotonic() - r["t0"]
                if not taken and age > REPLAY_TAKE:
                    r["error"] = "no watcher took it"
                elif age > REPLAY_MAX:
                    r["error"] = "not made in time"
                else:
                    return "wait", taken
                self._replay_end(mid, r)
            return "failed", r["error"]

    def _replay_end(self, mid, r):
        """A request that ended without a voice: out of the inbox if still there, its other waiters told (under the lock)."""
        if self.replays.get(mid) is r:
            del self.replays[mid]
        try:
            os.unlink(r["file"])
        except FileNotFoundError:
            pass
        r["done"].set()

    def replay_failed(self, mid, why):
        with self.lock:
            r = self.replays.get(mid)
            if r:
                r["error"] = why
                self._replay_end(mid, r)
            return r is not None

    def voice_file(self, mid):
        return read_file(os.path.join(self.voice_dir, mid + ".mp3"))

    def _name(self, tag):
        t = time.time()  # names sort by time: the watcher takes what it finds oldest first
        return os.path.join(self.inbox, time.strftime("%Y%m%dT%H%M%S", time.gmtime(t)) + f"{int(t * 1000) % 1000:03d}-{tag}")

    def store(self, base, tmp, ext, filename=None):
        """An upload (Handler.upload_file's temporary file, in the folder it goes to) renamed in place: an image from
        the page (no filename) in images/, any other file in files/, for good; the fields of its message that name it."""
        name = f"{os.path.basename(base)}.{ext}"
        path = os.path.join(self.image_dir if filename is None else self.file_dir, name)
        os.replace(tmp, path)
        return {"image": name} if filename is None else {"file": name, "filename": filename, "size": os.path.getsize(path)}

    def quote(self, mid):
        """{id, who, text} of message `mid` in the history, for a reply to it: who is "claude" for the agent's, the
        sender's name for the page's; text an excerpt (a file's name, an image's mark, before its words). None if
        there is no such message."""
        e = next((e for e in reversed(self.history) if e["id"] == mid), None) if isinstance(mid, str) else None
        if not e:
            return None
        head = f"📄 {e['filename']}" if e.get("filename") else "📷" if e.get("image") else "🎤" if e.get("audio") else ""
        text = " ".join(f"{head} {e.get('text') or ''}".split())
        return {"id": mid, "who": "claude" if e["who"] == "claude" else e.get("from") or "user",
                "text": text if len(text) <= QUOTE_TEXT else text[:QUOTE_TEXT - 1] + "…"}

    def say(self, sender, text, wav=None, kept=None, hint=None, reply=None):
        """A message from the page, from `sender` {from, role}: its text, or a WAV to transcribe (text "" until
        /api/heard, `hint` for the watcher next to it), or an image (upload, kind) or a file (upload, ext, its name)
        with its caption (the upload: upload_file's temporary file); `reply`, a quote(), when it answers another message.
        A WAV is a piece of what its person says: one message, `open` from its first piece until the watcher hands it on
        (said). A piece that comes meanwhile goes to the watcher under that message's id, and is no message of its own."""
        mid = secrets.token_hex(4)
        entry = {"id": mid, "time": now(), "who": "user", "text": text, "answered": False, **sender}
        msg = {"id": mid, "time": entry["time"], "text": text, **sender}
        if reply:
            entry["reply"], msg["re"] = reply, reply["id"]
        if wav is not None:
            entry.update(audio=True, heard=False, open=True)
            msg.update(hint or {}, audio=True)
        base = self._name(mid)
        # the WAV or the file before the .json, which is what the watcher acts on
        if kept is not None:
            names = self.store(base, *kept)
            msg.update(names)
            entry.update(names)
        with self.lock:
            # what that person is saying: this piece is its, under its id; it answers what its first piece that does, does
            saying = wav is not None and next((e for e in reversed(self.history)
                                               if e.get("open") and e.get("from") == sender["from"]), None)
            if saying:
                msg["id"] = saying["id"]
                if reply and "reply" not in saying:
                    saying["reply"] = reply
                    self._save()
            if wav is not None:
                write_atomic(base + ".wav", wav)
            write_atomic(base + ".json", json.dumps(msg, ensure_ascii=False))
            # «ricevuto» once the watcher took it; a spoken one, once it handed it on (said)
            self.waiting[base + ".json"] = None if wav is not None else mid, sender["from"]
            if saying:
                return saying
            self.history.append(entry)
            self._save()
            self._broadcast("msg", entry)
            self._broadcast("status", {"id": mid, "state": "inviato"})
        return entry

    def heard(self, mid, text):
        """The words of a piece of spoken message `mid` ("": nothing understood), after those of its pieces before."""
        with self.lock:
            for e in reversed(self.history):
                if e["id"] == mid and e.get("audio"):
                    e["text"], e["heard"] = " ".join(t for t in (e["text"], text) if t), True
                    self._save()
                    self._broadcast("heard", {"id": mid, "text": e["text"]})
                    return len(self.pages)
        return None

    def said(self, mid):
        """Spoken message `mid` went to the session, or nothing of it was understood: no longer `open`."""
        with self.lock:
            for e in reversed(self.history):
                if e["id"] == mid and e.get("audio"):
                    e["open"] = False
                    self._save()
                    self._broadcast("status", {"id": mid, "state": "ricevuto", "open": False})
                    return len(self.pages)
        return None

    def seen(self, ids, speaking):
        """The session read the lines of messages `ids`: `seen`, the time, on each one not answered; and the SPEAKING
        lines of messages `speaking`: `noticed`, the time."""
        with self.lock:
            t, found = now(), False
            for e in self.history:
                if e["who"] != "user" or e.get("answered"):
                    continue
                for key, lines, state in (("seen", ids, {"state": "letto"}), ("noticed", speaking, {})):
                    if e["id"] in lines and not e.get(key):
                        e[key], found = t, True
                        self._broadcast("status", {"id": e["id"], **state, key: t})
            if found:
                self._save()
            return len(self.pages)

    def mark(self, kind, every, value=True, by=None):
        """A {<kind>: value, time, from?} file in the inbox, for the watcher (`by`: who asked, whose earlier messages go
        first); False if the last one is younger than `every` seconds."""
        with self.lock:
            last = self.marks.get(kind)
            if last is not None and time.monotonic() - last < every:
                return False
            self.marks[kind] = time.monotonic()
            write_atomic(self._name(f"{kind}.json"), json.dumps({kind: value, "time": now(), **({"from": by} if by else {})}))
            return True

    def model_done(self, result):
        with self.lock:
            self._broadcast("model", result)
            return len(self.pages)

    def set_state(self, state):
        """The session's state, from the watcher. Returns (pages, stop): stop "stopped" when this state is the first that
        says the session was stopped with Esc, "restored" when it is the first since that says it no longer is, else None."""
        with self.lock:
            was, now_ = bool((self.state or {}).get("stopped")), bool(state.get("stopped"))
            self.state = state
            self._broadcast("agent", state, self.pages - self.viewers)
            self._broadcast("agent", for_viewer(state), self.viewers)
            self._tell_peeks()
            return len(self.pages), "stopped" if now_ and not was else "restored" if was and not now_ else None

    def reply(self, text, re, kept=None, tts=None):
        entry = {"id": secrets.token_hex(4), "time": now(), "who": "claude", "text": text}
        if re:
            entry["re"] = re
        if tts:  # the voices it is spoken with, if «ascolta» ever needs to make it
            entry["tts"] = tts
        if kept is not None:  # a file (upload, ext, its name)
            entry.update(self.store(self._name(entry["id"]), *kept))
        with self.lock:
            answered = []
            # a reply to one message answers it; one without `re` answers them all, but one still being said (open)
            for e in self.history:
                if re and e["id"] == re:
                    entry["to"] = e.get("from")  # whose part of the history it is in (_save)
                if e["who"] == "user" and not e.get("answered") and (e["id"] == re if re else not e.get("open")):
                    e["answered"] = True
                    answered.append(e["id"])
            self.history.append(entry)
            self._save()
            self._broadcast("msg", entry)
            for mid in answered:
                self._broadcast("status", {"id": mid, "state": "risposta"})
            self.last = entry["time"]
            self._tell_peeks(reply=True)
            return entry, len(self.pages)

    def subscribe(self, sub, keep=True):
        """A device's push subscription, kept (replacing its older one, whoever posted that) or dropped."""
        with self.lock:
            self.subs = [s for s in self.subs if s["endpoint"] != sub["endpoint"]] + ([sub] if keep else [])
            for s in [s for s in self.subs if s.get("owner") == sub.get("owner")][:-MAX_SUBS]:
                self.subs.remove(s)
            write_atomic(self.push_file, json.dumps(self.subs))

    def push_to(self, here, people):
        """Each push subscription and whether a reply goes to it now: "send"; "here", its person has a voce page open (on
        any agent: `here`, their names); "off", its person turned this agent's notifications off. A subscription lives as
        long as the link that posted it: when that is no longer one of `people`, who open this agent now, it is dropped
        here. One from before the link was kept with it goes by its owner's name, until the page posts it again."""
        owner = {u["token_sha256"]: u["name"] for u in people}
        with self.lock:
            live = [{**s, "owner": owner[s["link"]]} if "link" in s else s for s in self.subs
                    if (s["link"] in owner if "link" in s else s.get("owner") in owner.values())]
            if live != self.subs:
                log(f"push {self.id}: {len(self.subs) - len(live)} subscriptions of links gone, dropped")
                self.subs = live
                write_atomic(self.push_file, json.dumps(self.subs))
            return [(s, "here" if s["owner"] in here else "send" if self.choices["notify"].get(s["owner"], True) else "off")
                    for s in self.subs]

    def snapshot(self):
        with self.lock:
            return list(self.history)

    def join(self, name, role, page=None):
        """A new event stream of `name`'s; b"" in a stream's queue is its end."""
        with self.lock:
            for old in [s for s, who in self.present.items() if who == name][:1 - MAX_PAGES]:
                old.put(b"")
            q = queue.Queue()
            self.pages.add(q)
            self.present[q] = name
            if page:
                self.page_ids[q] = page
            if role == "viewer":
                self.viewers.add(q)
            if self.state:
                q.put(f"event: agent\ndata: {json.dumps(for_viewer(self.state) if role == 'viewer' else self.state)}\n\n".encode())
            q.put(f"event: speaking\ndata: {json.dumps(self._speakers(), ensure_ascii=False)}\n\n".encode())
            if role == "admin":
                self.admins.add(q)
                if self.settings:
                    q.put(f"event: settings\ndata: {json.dumps(self.settings_meta(self.settings))}\n\n".encode())
                if self.perms is not None:
                    q.put(f"event: perms\ndata: {json.dumps({'pending': self.perms}, ensure_ascii=False)}\n\n".encode())
                q.put(f"event: dialogs\ndata: {json.dumps({'dialogs': list(self.dialogs.values())}, ensure_ascii=False)}\n\n".encode())
            return q

    def leave(self, q):
        with self.lock:
            self.pages.discard(q)
            self.admins.discard(q)
            self.viewers.discard(q)
            self._speak(q, False)
            self.page_ids.pop(q, None)
            self.present.pop(q, None)

    def speak(self, name, page, on):
        """`name`'s page `page` hears its person speak to this agent, or no longer does: on each stream of that page (a
        new one may open before the old one is known dead). False for an `on` of a page with none here: nothing would
        end it."""
        with self.lock:
            qs = [q for q, p in self.page_ids.items() if p == page and self.present.get(q) == name]
            for q in qs:
                self._speak(q, on)
            return bool(qs) or not on

    def _speakers(self):
        return sorted({self.present[s] for s in self.speaking})

    def _speak(self, q, on):
        was = self._speakers()
        (self.speaking.add if on else self.speaking.discard)(q)
        names = self._speakers()
        if names != was:
            write_atomic(self.speaking_file, json.dumps(names, ensure_ascii=False))
            self._broadcast("speaking", names)
            if set(was) - set(names):
                self._quiet()

    def _quiet(self):
        """Somebody no longer speaks: a <time>-<id>.quiet file in the inbox, at which the watcher looks again at what it
        holds. Not a .json: a watcher from before it would hand it to the session as a MSG, and skips it."""
        write_atomic(self._name(f"{secrets.token_hex(4)}.quiet"), json.dumps({"quiet": True, "time": now()}))

    def choose(self, kind, name, on):
        with self.lock:
            self.choices[kind][name] = on
            write_atomic(os.path.join(self.data, f"{kind}.json"), json.dumps(self.choices[kind], ensure_ascii=False))

    def chose(self, kind, name):
        return self.choices[kind].get(name, True)

    def names(self):
        """The people with this agent in front: their pages' event streams."""
        with self.lock:
            return set(self.present.values())

    def wanted(self, names):
        """Whether a reply is to be spoken: by a person with this agent in front if there is one (several, on a shared
        agent: any of them), else by any of `names`, the people who open it (they hear it when they come back)."""
        return any(self.chose("speak", n) for n in (self.names() or names))

    def _watch_inbox(self):
        """A file gone from the inbox has been handed to the session: tell the pages."""
        while True:
            time.sleep(0.5)
            with self.lock:
                for path, (mid, _) in list(self.waiting.items()):
                    if not os.path.exists(path):
                        del self.waiting[path]
                        if mid:
                            self._broadcast("status", {"id": mid, "state": "ricevuto"})

    def full(self, name):
        """As many messages of `name`'s as the inbox may hold are there: nobody takes them, or not as fast as they come."""
        with self.lock:
            return sum(who == name for _, who in self.waiting.values()) >= MAX_WAITING


class Agents:
    """agents.json, re-read when it changes (checked at most every 2 s): the agents, the users and the agents each
    one opens; and one Hub per agent."""

    def __init__(self, data, keep):
        self.data, self.keep = data, keep
        self.file = os.path.join(data, "agents.json")
        self.lock = threading.Lock()
        self.list, self.users, self.stamp, self.checked = [], [], None, 0.0
        self.hubs = {}
        # read.json: person → {agent: the time of its newest reply that person has seen}, on any of their pages
        self.read = kept(os.path.join(data, "read.json"), {})
        self.get(None)
        log(f"agents: {', '.join(a['id'] for a in self.list) or 'none'}; users: {len(self.users)}")

    def _load(self):
        if time.monotonic() - self.checked < 2:
            return
        self.checked = time.monotonic()
        try:
            stamp = os.stat(self.file).st_mtime_ns
            if stamp != self.stamp:
                with open(self.file, encoding="utf-8") as f:
                    data = json.load(f)
                agents = [a for a in data["agents"] if re.fullmatch(AGENT_ID, a["id"])]
                ids = {a["id"] for a in agents}
                # a file from before users: an agent's own token opens that agent alone
                users = data.get("users", []) + [{"id": a["id"], "token_sha256": a["token_sha256"], "agents": [a["id"]]}
                                                 for a in agents if "token_sha256" in a]
                for u in users:  # one written by hand and misspelt is nobody's, not another one's
                    if u.get("role", "publisher") not in ROLES:
                        log(f"agents.json: user {u.get('id')!r} opens nothing, no such role: {u['role']!r}")
                self.users = [{"id": u["id"], "token_sha256": u["token_sha256"], "agents": [x for x in u["agents"] if x in ids],
                               "name": u["name"] if isinstance(u.get("name"), str) and USER_NAME.fullmatch(u["name"]) else u["id"],
                               "role": u.get("role", "publisher"),  # none: a file from before roles
                               "icon": u["icon"] if isinstance(u.get("icon"), str) and ICON_HASH.fullmatch(u["icon"]) else None}
                              for u in users if u.get("role", "publisher") in ROLES and isinstance(u["token_sha256"], str)
                              and re.fullmatch(r"[0-9a-f]{64}", u["token_sha256"]) and isinstance(u["agents"], list)]
                self.list, self.stamp = agents, stamp
        except FileNotFoundError:
            self.list, self.users, self.stamp = [], [], None
        except (OSError, ValueError, KeyError, TypeError) as e:
            log(f"agents.json not loaded, keeping the previous list: {e}")

    def get(self, aid):
        with self.lock:
            self._load()
            return next((a for a in self.list if a["id"] == aid), None)

    def all(self):
        with self.lock:
            self._load()
            return list(self.list)

    def user(self, token):
        """The user whose token this is, with the agents it opens; None for no user's."""
        h = hashlib.sha256(token.encode()).hexdigest()
        with self.lock:
            self._load()
            return next((u for u in self.users if hmac.compare_digest(h, u["token_sha256"])), None)

    def people(self, aid):
        """The users who open agent `aid` now."""
        with self.lock:
            self._load()
            return [u for u in self.users if aid in u["agents"]]

    def first(self):
        with self.lock:
            self._load()
            return self.list[0]["id"] if self.list else None

    def hub(self, aid):
        with self.lock:
            if aid not in self.hubs:
                self.hubs[aid] = Hub(os.path.join(self.data, aid), self.keep)
            return self.hubs[aid]

    def read_to(self, name, aid, t):
        """`name` has seen agent `aid`'s replies up to the one of time `t` (api/read): kept, and that person's open pages
        told, whatever agent each shows. A time only moves forward: the one kept, returned."""
        with self.lock:
            mine = self.read.setdefault(name, {})
            if aid in mine and t <= mine[aid]:
                return mine[aid]
            mine[aid] = t
            write_atomic(os.path.join(self.data, "read.json"), json.dumps(self.read, ensure_ascii=False))
            hubs = list(self.hubs.values())
        for h in hubs:
            h.tell(name, "read", {"agent": aid, "time": t})
        return t

    def here(self):
        """The people with a voce page open, on any agent, on any device. Each open page has one event stream, on the
        agent it shows (it only peeks at the others): the people of every agent's streams."""
        with self.lock:
            hubs = list(self.hubs.values())
        return {n for h in hubs for n in h.names()}


class Push:
    """Web Push of a reply to the agent's subscribed devices: payload encrypted for each one (RFC 8291,
    http_ece), the push service told who sends it (VAPID, RFC 8292, py_vapid). It goes in a thread of its
    own: the reply is out already, and a push service can be slow."""

    opener = urllib.request.build_opener(NoRedirect)

    def __init__(self, data, sub):
        path = os.path.join(data, "vapid.pem")
        if not os.path.exists(path):
            pem = ec.generate_private_key(ec.SECP256R1()).private_bytes(
                serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
            with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as f:
                f.write(pem)
            log("push: new VAPID key")
        self.vapid = Vapid(serialization.load_pem_private_key(read_file(path), None))
        raw = self.vapid.public_key.public_bytes(serialization.Encoding.X962,
                                                 serialization.PublicFormat.UncompressedPoint)
        self.key = base64.urlsafe_b64encode(raw).rstrip(b"=").decode()
        self.sub = sub

    def send(self, hub, title, text, here, people, tag=None, admins=False):
        """A reply of the hub's agent to the devices Hub.push_to says (here: the people with a voce page open; people: who
        opens the agent). Each device's verdict goes to the log, by its owner. admins: only their devices (a permission
        request, a dialog); tag: the notification's, which a later push with the same one replaces."""
        to = {u["name"] for u in people if not admins or u["role"] == "admin"}
        subs = [(s, v) for s, v in hub.push_to(here, people) if s["owner"] in to]
        if not subs:
            return
        log(f"push {hub.id}{f' {tag}' if tag else ''}: " + ", ".join(f"{s['owner']} {v}" for s, v in subs))
        go = [s for s, v in subs if v == "send"]
        if go:
            body = {"title": title, "body": text if len(text) <= PUSH_TEXT else text[:PUSH_TEXT - 1] + "…",
                    "agent": hub.id, **({"tag": tag} if tag else {})}  # a tap opens that agent, also in a page whose own agent is another
            threading.Thread(target=self._send, args=(hub, go, json.dumps(body, ensure_ascii=False).encode()),
                             daemon=True).start()

    def _send(self, hub, subs, body):
        for s in subs:
            url = urlsplit(s["endpoint"])
            try:
                data = http_ece.encrypt(body, private_key=ec.generate_private_key(ec.SECP256R1()),
                                        dh=b64url(s["keys"]["p256dh"]), auth_secret=b64url(s["keys"]["auth"]))
                auth = self.vapid.sign({"aud": f"{url.scheme}://{url.netloc}", "exp": int(time.time()) + 3600,
                                        "sub": self.sub})
                req = urllib.request.Request(s["endpoint"], data, {
                    **auth, "TTL": "86400", "Urgency": "high", "Content-Encoding": "aes128gcm",
                    "Content-Type": "application/octet-stream"})
                with self.opener.open(req, timeout=15) as r:
                    code = r.status
            except urllib.error.HTTPError as e:
                code = e.code
            except Exception as e:  # logged; the other devices are still tried
                code = type(e).__name__
            if code in (404, 410):  # gone: the app removed, or its notifications turned off
                hub.subscribe(s, keep=False)
            log(f"push {os.path.basename(hub.data)} {url.hostname} {code}")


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
        if urlsplit(self.path).path.endswith("/api/trace") and code == 204:
            return
        log(f"{self.client_address[0]} {self.command} {urlsplit(self.path).path} {code}")

    def log_error(self, fmt, *args):
        log(f"{self.client_address[0]} error: {fmt % args}")

    def send(self, code, body=b"", ctype="application/json", headers=(), cache="no-cache"):
        if isinstance(body, (dict, list)):
            body = json.dumps(body, ensure_ascii=False).encode()
        self.head(code, len(body), ctype, headers, cache)
        if self.command != "HEAD":
            self.wfile.write(body)

    def head(self, code, length, ctype, headers=(), cache="no-cache"):
        """The status line and headers of a response of `length` bytes, its body still to be written."""
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(length))
        self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        for k, v in headers:
            self.send_header(k, v)
        self.end_headers()

    def fail(self, code, why):
        self.close_connection = True  # a body we did not read must not be taken for the next request
        self.send(code, {"error": why}, headers=[("Connection", "close")])

    def peer(self):
        return ipaddress.ip_address(self.client_address[0].removeprefix("::ffff:"))

    def users(self, agent):
        """The users whose tokens this request carries and whose list has this agent. Every page route checks it, on every
        request."""
        return [u for u in self.known(agent) if agent["id"] in u["agents"]]

    def known(self, agent):
        """The users whose tokens this request carries, as the page's own cookie voce_<id> or as voce (a user of several
        agents)."""
        c = SimpleCookie()
        try:
            c.load(self.headers.get("Cookie", ""))
        except Exception:
            return []
        found = []
        for name in (f"voce_{agent['id']}", "voce"):
            u = self.server.agents.user(c[name].value) if name in c and c[name].value else None
            if u:
                found.append(u)
        return found

    def cookie_ok(self, agent):
        return bool(self.users(agent))

    def admin_ok(self, agent):
        """An admin's page: the user of the page's own cookie (else of voce), as sender() takes it, is an admin."""
        u = self.users(agent)
        return bool(u) and u[0]["role"] == "admin"

    def sender(self, agent):
        """Who sends this page request: the user of the page's own cookie, else of voce. Never from the request's
        body: a page cannot say it is someone else."""
        u = self.users(agent)[0]
        return {"from": u["name"], "role": u["role"], "speak": self.server.agents.hub(agent["id"]).chose("speak", u["name"])}

    def wanted(self, agent, hub):
        """Whether a reply of this agent is to be spoken (Hub.wanted), over the people whose list has it."""
        return hub.wanted({u["name"] for u in self.server.agents.people(agent["id"])})

    def notify(self, agent, hub, text, tag=None, admins=False):
        """A notification of the agent, a reply's or another, to its people or its `admins` only, on the devices Push.send
        picks: never to a person with a voce page open."""
        if self.server.push:
            agents = self.server.agents
            self.server.push.send(hub, agent["title"], text, agents.here(), agents.people(agent["id"]), tag, admins)

    @staticmethod
    def dialog_what(d):
        """A dialog in a notification: its title, else its first line."""
        return " ".join((d["title"] or next((x for x in d["lines"] if x.strip()), "") or "una finestra di dialogo").split())

    def dialog_ended(self, agent, hub, d, how):
        """A dialog gone: its notification, if one was pushed, says so (the same tag replaces it)."""
        if d["id"] in hub.dialog_pushed:
            hub.dialog_pushed.discard(d["id"])
            self.notify(agent, hub, f"❓ {self.dialog_what(d)}: {how}", f"dialog-{d['id']}", admins=True)

    def stop_changed(self, agent, hub, stop, stopped):
        """The session stopped with Esc (the first state that says so): pushed to its people, as a reply is, the lines
        waiting counted; restored: that notification replaced (the same tag)."""
        held = (stopped or {}).get("held") or {}
        log(f"{self.client_address[0]} {agent['id']} {stop}" + (f" held {' '.join(f'{k}={v}' for k, v in held.items())}" if held else ""))
        if not self.server.push:
            return
        n, tag = sum(held.values()), f"stop-{agent['id']}"
        if stop == "stopped":
            hub.stop_pushed = True
            self.notify(agent, hub, f"⏸ sessione fermata con Esc: {n} {'messaggio' if n == 1 else 'messaggi'} in attesa", tag)
        elif hub.stop_pushed:
            hub.stop_pushed = False
            self.notify(agent, hub, "▶ sessione ripristinata", tag)

    def opens(self, agent):
        """The agents this request's users open, this one included, in agents.json's order: the page's switcher, and
        the agents its event stream peeks at. A user of one agent gets that one alone."""
        ids = {x for u in self.users(agent) for x in u["agents"]}
        return [a for a in self.server.agents.all() if a["id"] in ids]

    def icon_file(self, h, px):
        return os.path.join(self.server.agents.data, "icons", f"{h}-{px}.png")

    def user_icon(self, h):
        """h, if it names a user's icon whose three files are there (voce-agent writes them before naming it); else None."""
        ok = isinstance(h, str) and ICON_HASH.fullmatch(h) and all(os.path.isfile(self.icon_file(h, n)) for n in (180, 192, 512))
        return h if ok else None

    def reply_ok(self):
        auth = self.headers.get("Authorization", "")
        return (self.peer() in self.server.reply_from and auth.startswith("Bearer ")
                and hmac.compare_digest(auth[7:].encode(), self.server.reply_token.encode()))

    def body(self, cap=MAX_BODY):
        if not self.headers.get("Content-Type", "").startswith("application/json"):
            return None, "json only"
        try:
            n = int(self.headers.get("Content-Length", ""))
        except ValueError:
            return None, "length required"
        if not 0 < n <= cap:
            return None, "body too large"
        try:
            obj = json.loads(self.rfile.read(n))
        except ValueError:
            return None, "bad json"
        return (obj, None) if isinstance(obj, dict) else (None, "bad json")

    def length(self, ok, cap):
        """The request body's length, if `ok(its Content-Type)` and it is 1 to `cap` bytes; else None, the error
        already sent. Never more than that length is read: the cap holds whatever the client sends."""
        if not ok(self.headers.get("Content-Type", "").split(";")[0].strip().lower()):
            return self.fail(400, "type")
        try:
            n = int(self.headers.get("Content-Length", ""))
        except ValueError:
            return self.fail(411, "length required")
        if n > cap:
            return self.fail(413, "too large")
        return n if n > 0 else self.fail(400, "empty or short body")

    def upload(self, ok, cap):
        """The request body, in memory, as length() allows it; else None, the error already sent."""
        n = self.length(ok, cap)
        if n is None:
            return None
        data = self.rfile.read(n)
        return data if len(data) == n else self.fail(400, "empty or short body")

    def upload_file(self, ok, cap, folder):
        """The request body, as length() allows it, written CHUNK by CHUNK to a temporary file in `folder`, where it
        is kept (Hub.store renames it): a file of hundreds of MB is never in memory. (its path, its first SNIFF bytes);
        else None, the error sent and nothing left on disk."""
        n = self.length(ok, cap)
        if n is None:
            return None
        if shutil.disk_usage(folder).free - n < KEEP_FREE:
            return self.fail(507, "disk almost full")
        tmp = os.path.join(folder, f".tmp-{secrets.token_hex(8)}")
        head, left = b"", n
        try:
            with open(tmp, "wb") as f:
                while left:
                    chunk = self.rfile.read(min(left, CHUNK))
                    if not chunk:
                        break
                    head += chunk[:SNIFF - len(head)]
                    f.write(chunk)
                    left -= len(chunk)
        except BaseException:  # the connection cut or timed out midway: handle_one_request ends it
            os.unlink(tmp)
            raise
        if left:
            os.unlink(tmp)
            return self.fail(400, "empty or short body")
        return tmp, head

    def wav(self, cap):
        """The request body, if it is a WAV of at most `cap` bytes; else None, the error already sent."""
        wav = self.upload(lambda t: t in AUDIO_TYPES, cap)
        if wav is not None and (len(wav) <= 44 or wav[:4] != b"RIFF" or wav[8:12] != b"WAVE"):
            return self.fail(400, "not a wav")
        return wav

    def mp3(self, cap):
        """The request body, if it is an MP3 (an ID3 tag, or a frame's sync) of at most `cap` bytes; else None, the error
        already sent."""
        mp3 = self.upload(lambda t: t == VOICE_TYPE, cap)
        if mp3 is not None and mp3[:3] != b"ID3" and not (len(mp3) > 1 and mp3[0] == 0xFF and mp3[1] & 0xE0 == 0xE0):
            return self.fail(400, "not an mp3")
        return mp3

    def handle_one_request(self):
        try:
            super().handle_one_request()
        except (ConnectionError, TimeoutError, ssl.SSLError):
            self.close_connection = True

    # ---- routes

    def do_HEAD(self):
        self.do_GET()

    def route(self):
        """(agent, hub, rest) for /a/<id>/<rest>; None after answering anything else."""
        url = urlsplit(self.path)
        if not lan(self.peer()):
            return self.fail(403, "lan only")
        if self.command in ("GET", "HEAD"):
            if url.path in STATIC:
                name, ctype = STATIC[url.path]
                with open(os.path.join(HERE, name), "rb") as f:
                    return self.send(200, f.read(), ctype)
            if url.path == "/":
                first = self.server.agents.first()
                if not first:
                    return self.fail(404, "no agents")
                return self.redirect(f"/a/{first}/", url.query)
        m = AGENT_PATH.fullmatch(url.path)
        agent = self.server.agents.get(m[1]) if m else None
        if not agent:
            return self.fail(404, "not found")
        if not m[2]:
            return self.redirect(f"/a/{agent['id']}/", url.query)
        # what changes something (a stream too: while it is open its person gets no push) only from a page of ours. The
        # cookie alone does not say so: SameSite lets through another port of this host, and its sister names
        if (self.command == "POST" or m[2] == "/api/events") and not self.own():
            log(f"{self.client_address[0]} {agent['id']} refused {self.command} {m[2]}: Origin {self.headers['Origin']!r}, Host {self.headers['Host']!r}")
            return self.fail(403, "another origin")
        return agent, self.server.agents.hub(agent["id"]), m[2][1:]

    def own(self):
        """Not sent by a page of another origin: the browser writes in `Origin` whose page asks (null: one with none, as a
        file served from here in its sandbox). A program sends none. Plain HTTP here may have HTTPS in front of it."""
        return self.headers.get("Origin") in (None, *(f"{scheme}://{self.headers.get('Host')}" for scheme in
                                                      (("https",) if self.server.tls else ("https", "http"))))

    def redirect(self, to, query):
        self.send(302, b"", "text/plain", [("Location", to + (f"?{query}" if query else ""))])

    def do_GET(self):
        r = self.route()
        if not r:
            return
        agent, hub, rest = r
        if rest in PAGE:
            return self.page(agent, hub, rest)
        if rest == "voce.webmanifest":
            return self.manifest(agent, hub)
        if rest in ICONS:  # like the page: no cookie, the phone fetches them while installing
            png = read_file(os.path.join(hub.data, rest))
            return self.send(200, png, "image/png") if png else self.fail(404, "no icon")
        m = USER_ICON.fullmatch(rest)
        if m:  # a user's: no cookie either
            png = read_file(self.icon_file(m[1], m[2]))
            return self.send(200, png, "image/png") if png else self.fail(404, "no icon")
        m = KEPT_PATH.fullmatch(rest)
        if m:
            if not (self.cookie_ok(agent) or self.reply_ok()):
                return self.fail(401, "token")
            image = m[1] == "image"
            ctype = (IMAGES if image else {**INLINE, **MEDIA}).get(m[3])
            path = os.path.join(hub.image_dir if image else hub.file_dir, m[2])
            size = os.path.getsize(path) if (ctype or not image) and os.path.isfile(path) else 0
            if not size:
                return self.fail(404, f"no such {m[1]}")
            # one byte range (a media element asks for them), else the whole file
            start, end, code = 0, size - 1, 200
            r = re.fullmatch(r"bytes=(\d*)-(\d*)", self.headers.get("Range", "").strip())
            if r and (r[1] or r[2]):
                start, end = (int(r[1]), min(int(r[2] or size - 1), size - 1)) if r[1] else (max(0, size - int(r[2])), size - 1)
                if start > end:
                    return self.send(416, {"error": "range"}, headers=[("Content-Range", f"bytes */{size}")])
                code = 206
            # the names never change; whatever the bytes are, they never run here as a page
            self.head(code, end - start + 1, ctype or "application/octet-stream", cache="private, max-age=31536000, immutable",
                      headers=[("Content-Disposition", "inline" if ctype else "attachment"),
                               ("Content-Security-Policy", "sandbox"), ("Accept-Ranges", "bytes")]
                      + ([("Content-Range", f"bytes {start}-{end}/{size}")] if code == 206 else []))
            if self.command == "HEAD":
                return
            with open(path, "rb") as f:  # CHUNK by CHUNK: a video of hundreds of MB is never in memory
                f.seek(start)
                left = end - start + 1
                while left:
                    data = f.read(min(left, CHUNK))
                    if not data:  # shorter than its size said: never for a kept file (renamed in whole); ends the loop
                        self.close_connection = True
                        return
                    self.wfile.write(data)
                    left -= len(data)
            return
        m = VOICE_PATH.fullmatch(rest)
        if m:
            if not (self.cookie_ok(agent) or self.reply_ok()):
                return self.fail(401, "token")
            mp3 = hub.voice_file(m[1])
            return self.send(200, mp3, VOICE_TYPE) if mp3 else self.fail(404, "no such voice")
        if rest == "api/history":
            if not (self.cookie_ok(agent) or self.reply_ok()):
                return self.fail(401, "token")
            hubs = [(a, self.server.agents.hub(a["id"])) for a in self.opens(agent)]  # none for the reply side
            me = self.sender(agent) if hubs else None  # who the page is: the others' messages show their name
            agents = [{"title": a["title"], "icon": os.path.exists(os.path.join(h.data, ICONS[0])), **h.peer(),
                       "notify": h.chose("notify", me["from"]), "read": self.server.agents.read.get(me["from"], {}).get(a["id"]),
                       **({"perms": len(h.perms or []), "dialogs": len(h.dialogs)} if me["role"] == "admin" else {})}
                      for a, h in hubs]
            body = json.dumps({"agent": {"id": agent["id"], "title": agent["title"]},
                               "state": for_viewer(hub.state) if me and me["role"] == "viewer" else hub.state, "entries": hub.snapshot(), "agents": agents,
                               "me": me and {"name": me["from"], "role": me["role"], "speak": me["speak"]}}, ensure_ascii=False).encode()
            if "gzip" in self.headers.get("Accept-Encoding", ""):  # a third of the bytes, for a phone on the move
                return self.send(200, gzip.compress(body, 1), headers=[("Content-Encoding", "gzip")])
            return self.send(200, body)
        if rest == "api/settings":
            if not self.cookie_ok(agent):
                return self.fail(401, "token")
            if not self.admin_ok(agent):
                return self.fail(403, "admins only")
            return self.send(200, {"settings": hub.settings, "done": hub.settings_done})
        if rest == "api/perms":
            if not self.cookie_ok(agent):
                return self.fail(401, "token")
            if not self.admin_ok(agent):
                return self.fail(403, "admins only")
            return self.send(200, {"pending": hub.perms, "done": hub.perm_done})
        if rest == "api/events":
            if not self.cookie_ok(agent):
                return self.fail(401, "token")
            return self.events(agent, hub)
        if rest == "api/push":
            if not self.cookie_ok(agent):
                return self.fail(401, "token")
            return self.send(200, {"key": self.server.push.key}) if self.server.push else self.fail(404, "no push")
        self.fail(404, "not found")

    def do_POST(self):
        r = self.route()
        if not r:
            return
        agent, hub, path = r
        if path in ("", "index.html"):
            return self.page(agent, hub, path)
        if path in ("api/say", "api/audio", "api/image", "api/file"):
            if not self.cookie_ok(agent):
                return self.fail(401, "token")
            if hub.full(self.sender(agent)["from"]):
                return self.fail(429, "too many messages waiting")
        if path == "api/say":
            obj, err = self.body()
            text = obj.get("text") if obj else None
            if not isinstance(text, str) or not text.strip() or len(text) > MAX_SAY:
                return self.fail(400, err or "text")
            entry = hub.say(self.sender(agent), tidy(text), reply=hub.quote(obj.get("re")))
            return self.send(202, {"id": entry["id"], "entry": entry})
        if path == "api/audio":
            wav = self.wav(MAX_AUDIO)
            if wav is None:
                return
            # how much of it the page heard as speech: the watcher drops whisper's stock phrases made up on noise
            q = parse_qs(urlsplit(self.path).query)
            hint = {k: int(q[k][0]) for k in ("speech", "voiced") if re.fullmatch(r"\d{1,6}", q.get(k, [""])[0])}
            who = self.sender(agent)
            if q.get("more") == ["1"]:  # cut at the cap, its person going on: before the file the watcher acts on
                hub.speak(who["from"], q.get("p", [""])[0], True)
            entry = hub.say(who, "", wav, hint=hint, reply=hub.quote(q.get("re", [None])[0]))
            return self.send(202, {"id": entry["id"], "entry": entry})
        if path == "api/speaking":
            if not self.cookie_ok(agent):
                return self.fail(401, "token")
            obj, err = self.body()
            on, page = (obj.get("on"), obj.get("p")) if obj else (None, None)
            if not isinstance(on, bool) or not (isinstance(page, str) and REQ_ID.fullmatch(page)):
                return self.fail(400, err or "on, p")
            if not hub.speak(self.sender(agent)["from"], page, on):
                return self.fail(409, "no event stream of this page")
            return self.send(200, {"on": on})
        if path in ("api/image", "api/file"):
            q = parse_qs(urlsplit(self.path).query)
            text = tidy(q.get("text", [""])[0])
            if len(text) > MAX_SAY:
                return self.fail(400, "text")
            up = self.upload_file(lambda t: path == "api/file" or t.startswith("image/"), MAX_FILE,
                                  hub.file_dir if path == "api/file" else hub.image_dir)
            if up is None:
                return
            tmp, head = up
            kind = image_kind(head)
            if path == "api/file":
                name = q.get("name", [""])[0]
                entry = hub.say(self.sender(agent), text, kept=(tmp, file_ext(name, head), file_label(name)),
                                reply=hub.quote(q.get("re", [None])[0]))
            elif kind:
                entry = hub.say(self.sender(agent), text, kept=(tmp, kind), reply=hub.quote(q.get("re", [None])[0]))
            else:
                os.unlink(tmp)
                return self.fail(400, "jpeg, png, gif, webp or heic only")
            return self.send(202, {"id": entry["id"], "entry": entry})
        if path == "api/push":
            if not self.cookie_ok(agent):
                return self.fail(401, "token")
            if not self.server.push:
                return self.fail(404, "no push")
            obj, err = self.body()
            sub = subscription(obj)
            if not sub:
                return self.fail(400, err or "endpoint, keys")
            who = self.users(agent)[0]
            hub.subscribe({**sub, "owner": who["name"], "link": who["token_sha256"]})
            log(f"{self.client_address[0]} {agent['id']} push subscription {urlsplit(sub['endpoint']).hostname} {who['name']}")
            return self.send(200, {"push": True})
        if path in ("api/clear", "api/model") and self.cookie_ok(agent) and self.sender(agent)["role"] == "viewer":
            return self.fail(403, "a viewer")
        if path == "api/clear":
            if not self.cookie_ok(agent):
                return self.fail(401, "token")
            if not hub.mark("clear", CLEAR_EVERY, by=self.sender(agent)["from"]):
                return self.fail(429, "cleared less than a minute ago")
            log(f"{self.client_address[0]} {agent['id']} clear asked")
            return self.send(202, {"clear": True})
        if path == "api/model":
            if not self.cookie_ok(agent):
                return self.fail(401, "token")
            obj, err = self.body()
            name = obj.get("name") if obj else None
            if not name or name not in ((hub.state or {}).get("models") or []):  # none from an older watcher
                return self.fail(400, err or "name: not one of the session's models")
            if not hub.mark("model", MODEL_EVERY, name, self.sender(agent)["from"]):
                return self.fail(429, "model asked a moment ago")
            log(f"{self.client_address[0]} {agent['id']} model {name} asked")
            return self.send(202, {"model": name})
        if path in ("api/speak", "api/notify"):
            if not self.cookie_ok(agent):
                return self.fail(401, "token")
            obj, err = self.body()
            on = obj.get("on") if obj else None
            if not isinstance(on, bool):
                return self.fail(400, err or "on")
            kind, who = path[4:], self.sender(agent)["from"]
            hub.choose(kind, who, on)
            log(f"{self.client_address[0]} {agent['id']} {kind} {who} {int(on)}")
            return self.send(200, {kind: on})
        if path == "api/read":
            if not self.cookie_ok(agent):
                return self.fail(401, "token")
            obj, err = self.body()
            t = obj.get("time") if obj else None
            if not isinstance(t, str) or not TIME.fullmatch(t):
                return self.fail(400, err or "time")
            return self.send(200, {"read": self.server.agents.read_to(self.sender(agent)["from"], agent["id"], t)})
        if path == "api/settings":
            if not self.cookie_ok(agent):
                return self.fail(401, "token")
            if not self.admin_ok(agent):
                return self.fail(403, "admins only")
            obj, err = self.body(MAX_SETTINGS_BODY)
            if obj is None:
                return self.fail(413 if err == "body too large" else 400, err)
            base, cur = obj.get("base"), hub.settings
            if not (base == "none" or isinstance(base, str) and HEX64.fullmatch(base)):
                return self.fail(400, "base: the file's hash, or none")
            if "restore" in obj:
                if not (cur and isinstance(obj["restore"], str) and any(b["name"] == obj["restore"] for b in cur["backups"])):
                    return self.fail(400, "restore: not one of the backups")
                ask = {"base": base, "restore": obj["restore"]}
            else:
                why = settings_text_error(obj.get("text"))
                if why:
                    return self.fail(413 if why.startswith("text:") and isinstance(obj.get("text"), str) else 400, why)
                ask = {"base": base, "text": obj["text"]}
            if cur is None:  # no watcher posted it: none that would write it (an older one would hand it to the session)
                return self.fail(503, "the session's watcher has not sent the file: is voce-watch running, and up to date?")
            if cur.get("problem"):
                return self.fail(409, cur["problem"])
            if base != (cur["hash"] or "none"):
                self.close_connection = True
                return self.send(409, {"error": "conflict", "hash": cur["hash"]}, headers=[("Connection", "close")])
            req = hub.settings_ask(self.sender(agent), ask)
            log(f"{self.client_address[0]} {agent['id']} settings {'restore' if 'restore' in ask else 'write'} asked {req} by {self.sender(agent)['from']}")
            return self.send(202, {"req": req})
        if path == "api/rules":
            if not self.cookie_ok(agent):
                return self.fail(401, "token")
            if not self.admin_ok(agent):
                return self.fail(403, "admins only")
            obj, err = self.body(MAX_SETTINGS_BODY)
            if obj is None:
                return self.fail(413 if err == "body too large" else 400, err)
            kind, rules, proposed = obj.get("kind"), obj.get("rules"), obj.get("proposed")
            ok = lambda x: isinstance(x, list) and len(x) <= MAX_RULES and all(isinstance(r, str) and len(r) <= 1000 for r in x)  # noqa: E731
            if kind not in ("allow", "ask", "deny") or not ok(rules) or proposed is not None and not (ok(proposed) and len(proposed) == len(rules)):
                return self.fail(400, "kind: allow, ask or deny; rules: strings; proposed: as many")
            cc = ccrules()
            if cc is None:
                return self.fail(503, "no claude-tgbot ccrules.py here: VOCE_TGBOT (the claude-tgbot checkout, mounted by docker-compose)")
            out = []
            for i, r in enumerate(rules):
                v = {**cc.show(r), **cc.check(r, kind)}
                if proposed is not None:
                    v["broader"] = cc.within(r, proposed[i]) is not True
                out.append(v)
            return self.send(200, {"verdicts": out})
        if path == "api/perm":
            if not self.cookie_ok(agent):
                return self.fail(401, "token")
            if not self.admin_ok(agent):
                return self.fail(403, "admins only")
            obj, err = self.body()
            if obj is None:
                return self.fail(400, err)
            pid, choice, rules = obj.get("id"), obj.get("choice"), obj.get("rules")
            if choice not in PERM_CHOICES:
                return self.fail(400, "choice: y, a or n")
            if rules is not None and not (choice == "a" and isinstance(rules, list) and 0 < len(rules) <= 10
                                          and all(isinstance(r, str) and r.strip() and len(r) <= 1000 and "\n" not in r for r in rules)):
                return self.fail(400, "rules: only with a, 1 to 10 rules of one line")
            if not (isinstance(pid, str) and PERM_ID.fullmatch(pid) and any(p["id"] == pid for p in hub.perms or [])):
                return self.fail(409, "not pending: decided elsewhere, or expired")
            req = hub.perm_ask(self.sender(agent), {"id": pid, "choice": choice, **({"rules": rules} if rules else {})})
            log(f"{self.client_address[0]} {agent['id']} perm {pid} {choice}{' edited' if rules else ''} asked {req} by {self.sender(agent)['from']}")
            return self.send(202, {"req": req})
        if path in ("api/unstop", "api/dialog-answer"):
            if not self.cookie_ok(agent):
                return self.fail(401, "token")
            if not self.admin_ok(agent):
                return self.fail(403, "admins only")
            obj, err = self.body()
            if obj is None:
                return self.fail(400, err)
            who = self.sender(agent)
            if path == "api/unstop":
                if not (hub.state or {}).get("stopped"):  # also: no watcher that knows the stop, none that would ask
                    return self.fail(409, "not stopped")
                req = hub.ask(who, "unstop", True)
                log(f"{self.client_address[0]} {agent['id']} unstop asked {req} by {who['from']}")
                return self.send(202, {"req": req})
            did, choice = obj.get("id"), obj.get("choice")
            d = hub.dialogs.get(did) if isinstance(did, str) else None
            if not d:
                return self.fail(409, "not on screen: answered elsewhere, or gone")
            if type(choice) is not int or all(o["n"] != choice for o in d["options"]):
                return self.fail(400, "choice: the n of one of its options")
            req = hub.ask(who, "dialog", {"id": did, "choice": choice})
            log(f"{self.client_address[0]} {agent['id']} dialog {did[:16]} {choice} asked {req} by {who['from']}")
            return self.send(202, {"req": req})
        if path == "api/trace":
            # the page's microphone and playback events, to the log: what the phone does is otherwise
            # invisible. Event names and numbers only, never what was said.
            if not self.cookie_ok(agent):
                return self.fail(401, "token")
            obj, err = self.body()
            ev = obj.get("ev") if obj else None
            if not isinstance(ev, str) or not ev or len(ev) > 200:
                return self.fail(400, err or "ev")
            log(f"{self.client_address[0]} {agent['id']} page: {ev.encode('unicode_escape').decode()}")
            return self.send(204)
        m = REPLAY_PATH.fullmatch(path)
        if m:  # «ascolta»: any role may listen; numbers only in the log, as the page's trace
            if not self.cookie_ok(agent):
                return self.fail(401, "token")
            how, info = hub.replay(m[1], REPLAY_POLL)
            where = f"{self.client_address[0]} {agent['id']} replay id={m[1]}"
            if how == "none":
                return self.fail(404, "no such reply")
            if how == "wait":
                log(f"{where} wait taken={int(info)}")
                return self.send(202, {"id": m[1], "taken": info})
            if how == "failed":
                log(f"{where} failed: {info}")
                return self.send(503, {"error": info})
            size, ms = (info, 0) if how == "cached" else info
            log(f"{where} cached={int(how == 'cached')} ms={ms} bytes={size}")
            return self.send(200, {"id": m[1], "url": f"api/voice/{m[1]}", "cached": how == "cached", "bytes": size, "ms": ms})
        m = VOICE_PATH.fullmatch(path)
        if not (m or path in ("api/reply", "api/reply-file", "api/heard", "api/state", "api/model-done", "api/settings-file",
                              "api/settings-done", "api/perms", "api/perm-answer", "api/replay-failed", "api/dialog",
                              "api/dialog-gone", "api/request-done", "api/seen", "api/said")):
            return self.fail(404, "not found")
        # the reply side
        if self.peer() not in self.server.reply_from:
            return self.fail(403, "not from the host")
        if not self.reply_ok():
            return self.fail(401, "token")
        if m:
            mp3 = self.mp3(MAX_VOICE)
            if mp3 is None:
                return
            pages = hub.voice(m[1], mp3, replay=parse_qs(urlsplit(self.path).query).get("replay") == ["1"])
            if pages is None:
                return self.fail(404, "no such reply")
            return self.send(200, {"id": m[1], "pages": pages})
        if path == "api/reply-file":
            q = parse_qs(urlsplit(self.path).query)
            text, re_, name, voice, remote = (q.get(k, [""])[0] for k in ("text", "re", "name", "tts_voice", "tts_remote"))
            if len(text) > MAX_SAY:
                return self.fail(400, "text")
            up = self.upload_file(lambda t: True, MAX_FILE, hub.file_dir)
            if up is None:
                return
            tmp, head = up
            entry, pages = hub.reply(text.strip(), re_, (tmp, file_ext(name, head), file_label(name)), tts_of(voice, remote))
            self.notify(agent, hub, f"📎 {entry['filename']}\n{entry['text']}".strip())
            return self.send(200, {"id": entry["id"], "pages": pages, "file": entry["file"], "speak": self.wanted(agent, hub)})
        if path == "api/settings-file":
            obj, err = self.body(MAX_SETTINGS_BODY)
            if not (obj and settings_ok(obj)):
                return self.fail(400, err or "path, exists, hash, size, mtime_ns, text, backups, problem")
            pages = hub.set_settings({k: obj.get(k) for k in ("path", "exists", "hash", "size", "mtime_ns", "text", "backups", "problem")})
            return self.send(200, {"pages": pages if pages is not None else len(hub.admins), "stale": pages is None})
        if path == "api/perms":
            obj, err = self.body(MAX_PERMS_BODY)
            if not (obj and perms_ok(obj)):
                return self.fail(400, err or "pending, done")
            new, ended = hub.set_perms({"pending": obj["pending"], "done": obj["done"]})
            if self.server.push:
                for p in new:
                    what = " ".join(p["what"].split())
                    self.notify(agent, hub, f"🔐 {p['tool']}: {what}" if what else f"🔐 {p['tool']}", f"perm-{p['id']}", admins=True)
                    hub.perm_pushed.add(p["id"])
                for e in ended:  # its notification, if one was pushed, says how it ended (the same tag replaces it)
                    if e["id"] in hub.perm_pushed:
                        hub.perm_pushed.discard(e["id"])
                        who = ", ".join(x for x in (e.get("by"), e["where"]) if x)
                        verdict = {"y": "sì", "a": "sempre", "n": "no"}.get(e["choice"], "nessuna risposta" if e["where"] == "timeout"
                                                                                       else "deciso nel pane")
                        self.notify(agent, hub, f"🔐 {e['tool']}: {verdict}{f' ({who})' if who else ''}", f"perm-{e['id']}", admins=True)
            for e in ended:
                log(f"{self.client_address[0]} {agent['id']} perm {e['id']} ended: {e['choice'] or '-'} {e['where']}")
            return self.send(200, {"pages": len(hub.admins), "new": len(new), "ended": len(ended)})
        obj, err = self.body()
        if path == "api/dialog":
            d = dialog_of(obj) if obj else None
            if not d:
                return self.fail(400, err or "id, title, lines, options [{n, label}]")
            new = hub.set_dialog(d)
            # a permission request pending: its card and its notification show this dialog already (the hook's own)
            pushed = new and self.server.push and not hub.perms
            if pushed:
                hub.dialog_pushed.add(d["id"])
                self.notify(agent, hub, f"❓ {self.dialog_what(d)}", f"dialog-{d['id']}", admins=True)
            log(f"{self.client_address[0]} {agent['id']} dialog {d['id'][:16]} {'new' if new else 'again'}"
                f" options={len(d['options'])}{' pushed' if pushed else ''}")
            return self.send(200, {"pages": len(hub.admins), "new": new})
        if path == "api/dialog-gone":
            did = obj.get("id") if obj else None
            if not (isinstance(did, str) and DIALOG_ID.fullmatch(did)):
                return self.fail(400, err or "id")
            d = hub.drop_dialog(did)
            if d:
                self.dialog_ended(agent, hub, d, "chiusa")
            log(f"{self.client_address[0]} {agent['id']} dialog {did[:16]} gone{'' if d else ' (not shown)'}")
            return self.send(200, {"pages": len(hub.admins), "known": d is not None})
        if path == "api/request-done":
            if not (obj and isinstance(obj.get("req"), str) and REQ_ID.fullmatch(obj["req"]) and type(obj.get("ok")) is bool
                    and (obj.get("why") is None or isinstance(obj["why"], str) and len(obj["why"]) <= 300)):
                return self.fail(400, err or "req, ok, why")
            res, gone = hub.request_done({k: obj[k] for k in ("req", "ok", "why") if obj.get(k) is not None})
            if gone:
                self.dialog_ended(agent, hub, gone, "risposta" if res["ok"] else "chiusa")
            log(f"{self.client_address[0]} {agent['id']} request {res['req']} {res['kind'] or '?'}"
                f" {'done' if res['ok'] else 'refused: ' + res.get('why', '')}")
            return self.send(200, {"pages": len(hub.admins)})
        if path == "api/perm-answer":
            if not (obj and isinstance(obj.get("req"), str) and REQ_ID.fullmatch(obj["req"]) and type(obj.get("ok")) is bool
                    and (obj.get("error") is None or isinstance(obj["error"], str) and len(obj["error"]) <= 300)):
                return self.fail(400, err or "req, ok, error")
            res = {k: obj[k] for k in ("req", "ok", "error") if obj.get(k) is not None}
            log(f"{self.client_address[0]} {agent['id']} perm answer {res['req']} {'ok' if res['ok'] else 'refused'}")
            return self.send(200, {"pages": hub.perm_answered(res)})
        if path == "api/replay-failed":
            mid, why = (obj.get("id"), obj.get("error")) if obj else (None, None)
            if not (isinstance(mid, str) and re.fullmatch(r"[0-9a-f]{8}", mid) and isinstance(why, str) and 0 < len(why) <= 300):
                return self.fail(400, err or "id, error")
            waited = hub.replay_failed(mid, why)
            log(f"{self.client_address[0]} {agent['id']} replay id={mid} not made{'' if waited else ' (nobody waits)'}: {why}")
            return self.send(200, {"id": mid, "waited": waited})
        if path == "api/settings-done":
            if not (obj and settings_done_ok(obj)):
                return self.fail(400, err or "req, ok, error, problems, hash, backup, unchanged")
            res = {k: obj[k] for k in ("req", "ok", "error", "problems", "hash", "backup", "unchanged") if obj.get(k) is not None}
            log(f"{self.client_address[0]} {agent['id']} settings {res['req']} {'ok' if res['ok'] else res.get('error', 'failed')}")
            return self.send(200, {"pages": hub.set_settings_done(res)})
        if path == "api/state":
            st = {k: obj[k] for k in STATE_KEYS if k in obj} if obj else {}
            if not state_ok(st):
                return self.fail(400, err or "used, window, model, busy; work, subs, done, models, budget, watchd, stopped")
            pages, stop = hub.set_state(st)
            if stop:
                self.stop_changed(agent, hub, stop, st.get("stopped"))
            return self.send(200, {"pages": pages})
        if path == "api/model-done":
            res = {k: obj.get(k) for k in ("name", "result", "line")} if obj else {}
            if not (isinstance(res.get("name"), str) and len(res["name"]) <= 64 and res.get("result") in MODEL_RESULTS
                    and isinstance(res.get("line"), str) and len(res["line"]) <= 300):
                return self.fail(400, err or "name, result, line")
            log(f"{self.client_address[0]} {agent['id']} model {res['name']} {res['result']}")
            return self.send(200, {"pages": hub.model_done(res)})
        if path == "api/seen":
            told = [obj.get(k, []) for k in ("ids", "speaking")] if obj else []
            if not (any(told) and all(isinstance(ids, list) and len(ids) <= 50
                                      and all(isinstance(i, str) and MSG_ID.fullmatch(i) for i in ids) for ids in told)):
                return self.fail(400, err or "ids, speaking")
            return self.send(200, {"pages": hub.seen(*told)})
        if path == "api/said":
            mid = obj.get("id") if obj else None
            if not isinstance(mid, str):
                return self.fail(400, err or "id")
            pages = hub.said(mid)
            if pages is None:
                return self.fail(404, "no such spoken message")
            return self.send(200, {"id": mid, "pages": pages})
        if path == "api/heard":
            mid, text = (obj.get("id"), obj.get("text")) if obj else (None, None)
            if not isinstance(mid, str) or not isinstance(text, str) or len(text) > MAX_SAY:
                return self.fail(400, err or "id, text")
            pages = hub.heard(mid, " ".join(text.split()))
            if pages is None:
                return self.fail(404, "no such audio message")
            return self.send(200, {"id": mid, "pages": pages})
        text, re_ = (obj.get("text"), obj.get("re")) if obj else (None, None)
        if not isinstance(text, str) or not text.strip() or len(text) > MAX_REPLY:
            return self.fail(400, err or "text")
        if re_ is not None and not isinstance(re_, str):
            return self.fail(400, "re")
        tts = obj.get("tts") if isinstance(obj.get("tts"), dict) else {}
        entry, pages = hub.reply(text.strip(), re_, tts=tts_of(tts.get("voice"), tts.get("remote")))
        self.notify(agent, hub, entry["text"])
        return self.send(200, {"id": entry["id"], "pages": pages, "speak": self.wanted(agent, hub)})

    def page(self, agent, hub, rest):
        name, ctype = PAGE[rest]
        headers = []
        token = parse_qs(urlsplit(self.path).query).get("t", [""])[0]
        user = self.server.agents.user(token) if token else None
        if user and agent["id"] in user["agents"]:
            other = next((u for u in self.known(agent) if u["agents"] and (u["name"], u["role"]) != (user["name"], user["role"])), None)
            if other and self.command != "POST":  # the link of another person: the button there posts it
                a = agent["id"] if agent["id"] in other["agents"] else other["agents"][0]
                words = {"old": other["name"], "old_role": other["role"], "new": user["name"], "new_role": user["role"], "stay": f"/a/{a}/"}
                return self.send(200, OTHER.format(**{k: html.escape(v) for k, v in words.items()}).encode(), "text/html; charset=utf-8",
                                 [("Content-Security-Policy", OTHER_CSP)], cache="no-store")
            # the page's own agent; and every agent of a user who opens several: the page switches among them
            for cookie, path in [(f"voce_{agent['id']}", f"/a/{agent['id']}/")] + ([("voce", "/a/")] if len(user["agents"]) > 1 else []):
                headers.append(("Set-Cookie", f"{cookie}={token}; Path={path}; Max-Age=31536000; HttpOnly; Secure; SameSite=Strict"))
            if self.command == "POST":
                self.close_connection = True
                log(f"{self.client_address[0]} {agent['id']} opened as {user['name']}, was {other and other['name']}")
                return self.send(303, b"", "text/plain", [*headers, ("Location", self.path)])
        else:
            user = (self.users(agent) or [None])[0]
        with open(os.path.join(HERE, name), "rb") as f:
            body = f.read()
        if name == "index.html":
            headers.append(("Content-Security-Policy", CSP))
            icon = os.path.exists(os.path.join(hub.data, ICONS[0]))
            # the Home-screen app's icon: its user's own, if it has one, else the agent's; the header's is the agent's
            mine = self.user_icon(user and user["icon"])
            touch = f"icons/{mine}-180.png" if mine else "icon-180.png" if icon else None
            body = (body.replace(b"{{name}}", html.escape(f"Voce · {agent['title']}").encode())
                        .replace(b"{{title}}", html.escape(agent["title"]).encode())
                        .replace(b"{{manifest}}", f"voce.webmanifest?i={mine}".encode() if mine else b"voce.webmanifest")
                        .replace(b"{{icon}}", f'<link rel="apple-touch-icon" href="{touch}">'.encode() if touch else b"")
                        .replace(b"{{avatar}}", b'<img id="avatar" src="icon-180.png" alt="">' if icon else b""))
        # no-store, not no-cache: WebKit reopening the Home-screen app may take the page from its cache without asking
        # (no request in the log) and fetch app.js fresh; a page older than the script then stops it at its first
        # missing element, and the app opens empty (2026-12-08: the page of 12-07 morning with today's app.js, measured
        # in jsdom). Nothing stored, nothing to reopen: page and script always come together, from here.
        self.send(200, body, ctype, headers, cache="no-store")

    def manifest(self, agent, hub):
        # no start_url: it is the address the app was added from, which carries ?t= — the Home-screen
        # app has its own cookies, and gets the agent's from that first load
        # ?i=<hash>: a user's icon (index.html names it so for its user), in place of the agent's
        i = parse_qs(urlsplit(self.path).query).get("i")
        if i is not None and not (len(i) == 1 and self.user_icon(i[0])):
            return self.fail(404, "no such icon")
        base = f"/a/{agent['id']}/"
        name = f"Voce · {agent['title']}"
        icons = ([{"src": f"icons/{i[0]}-{n}.png", "sizes": f"{n}x{n}", "type": "image/png"} for n in (192, 512)] if i else
                 [{"src": n, "sizes": f"{n[5:8]}x{n[5:8]}", "type": "image/png"} for n in ICONS[1:]
                  if os.path.exists(os.path.join(hub.data, n))])
        self.send(200, {"name": name, "short_name": name, "id": base, "scope": base, "lang": "it",
                        "display": "standalone", "background_color": "#111111", "theme_color": "#111111",
                        **({"icons": icons} if icons else {})}, "application/manifest+json")

    def events(self, agent, hub):
        """The page's event stream, for as long as its link opens this agent as it did when the stream began: revoked, or
        with another role, name or list of agents, it ends, and the page that asks again gets what it may see now."""
        users = self.users(agent)
        page = parse_qs(urlsplit(self.path).query).get("p", [""])[0]
        admin = users[0]["role"] == "admin"
        q = hub.join(users[0]["name"], users[0]["role"], page if REQ_ID.fullmatch(page) else None)
        # the user's other agents: their `peer` comes on this stream too, and this page does not count as theirs
        others = [self.server.agents.hub(a["id"]) for a in self.opens(agent) if a["id"] != agent["id"]]
        for h in others:  # an admin of this agent: of the others, peeks with the permission count where it is an admin too
            h.peek(q, admin and any(u["role"] == "admin" and h.id in u["agents"] for u in users))
        hub.mark("wake", WAKE_EVERY)
        self.close_connection = True
        t0 = time.monotonic()
        # A phone gone off the network sends no close: with this the kernel gives up on the stream 30 s after a
        # ping is not acknowledged, not after its 15 minutes of retries, and the replies go as pushes.
        self.connection.setsockopt(socket.IPPROTO_TCP, socket.TCP_USER_TIMEOUT, 30000)
        try:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Transfer-Encoding", "chunked")
            self.end_headers()
            self.chunk(b"retry: 3000\n\n")
            idle = 0
            while True:
                try:
                    data = q.get(timeout=1)
                except queue.Empty:
                    data = None
                if self.users(agent) != users:
                    data = b""
                if data is None:
                    # The page sends nothing after its request: something to read is its close (it went to the
                    # background), seen within a second, so that a reply then goes as a push.
                    if select.select([self.connection], [], [], 0)[0]:
                        break
                    idle += 1
                    if idle < 20:
                        continue
                    data = b": ping\n\n"  # keeps the stream open, and finds a page that went away
                idle = 0
                self.chunk(data)
                if not data:  # the end, said: the page asks again
                    break
        except OSError:
            pass
        finally:
            hub.leave(q)
            for h in others:
                h.unpeek(q)
            log(f"{self.client_address[0]} {agent['id']} events end after {time.monotonic() - t0:.1f} s")

    def chunk(self, data):
        self.wfile.write(b"%x\r\n%s\r\n" % (len(data), data))
        self.wfile.flush()


def main():
    env = os.environ
    reply_token = env.get("VOCE_REPLY_TOKEN", "")
    if len(reply_token) < 32:
        sys.exit("voce: VOCE_REPLY_TOKEN must be set, 32+ characters")
    srv = Server(("0.0.0.0", int(env.get("VOCE_PORT", "443"))), Handler)
    srv.reply_token = reply_token
    srv.reply_from = {ipaddress.ip_address(a.strip())
                      for a in env.get("VOCE_REPLY_FROM", "127.0.0.1,::1").split(",") if a.strip()}
    srv.agents = Agents(env.get("VOCE_DATA", "/data"), int(env.get("VOCE_HISTORY", "100")))
    srv.push = Push(srv.agents.data, f"https://{env.get('VOCE_DOMAIN') or 'localhost'}") if http_ece else None
    if not srv.push:
        log("push: off, no http_ece / cryptography / py_vapid")
    if ccrules() is None:  # said, never replaced by a grammar of its own: the settings editor checks nothing without it
        log(f"rules: no claude-tgbot ccrules.py in VOCE_TGBOT ({env.get('VOCE_TGBOT') or 'not set'}): api/rules answers 503")
    cert = env.get("VOCE_CERT", "/acme/live/fullchain.pem")
    srv.tls = TLS(cert, env.get("VOCE_KEY", "/acme/live/key.pem")) if cert else None
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    log(f"listening on :{srv.server_address[1]} ({'https' if srv.tls else 'http'}), "
        f"replies from {', '.join(map(str, sorted(srv.reply_from, key=str)))}")
    srv.serve_forever()


if __name__ == "__main__":
    main()
