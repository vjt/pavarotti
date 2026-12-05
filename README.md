# pavarotti — local voice notes for Telegram bots

Speech-to-text (whisper.cpp) and text-to-speech (piper) in docker, all on the machine: no
external services, and no third-party code on the host. Built for a Raspberry Pi 5, with a faster
machine on the LAN used when it is on (timings below).

```
./setup.sh                          # docker images + whisper model + piper voice
bin/stt note.oga                    # text on stdout
bin/tts reply.ogg < text.txt        # OGG/Opus, the Telegram voice-note format
bin/tg-voice get <file_id>          # download a voice note from the Bot API and transcribe it
bin/tg-voice send <chat_id> r.ogg   # send it as a voice note
bin/wake                            # power the remote below on if it is down (VOICE_WAKE)
```

Settings come from environment variables, or from a `voice.env` next to this file (kept out
of the repo, every script reads it):

| variable | default | |
|---|---|---|
| `STT_LANG` | `it` | whisper language |
| `STT_MODEL` | `small` | `models/ggml-$STT_MODEL.bin` |
| `STT_THREADS` | `4` | |
| `STT_IMAGE` | `voice-whisper` | whisper image: `voice-whisper-vulkan` for the GPU build below |
| `STT_DOCKER_ARGS` | — | extra `docker run` flags, e.g. `--device /dev/dri` for the GPU build |
| `TTS_VOICE` | `it_IT-paola-medium` | `piper-voices/$TTS_VOICE.onnx`, catalog at [rhasspy/piper-voices](https://huggingface.co/rhasspy/piper-voices) |
| `TG_TOKEN_FILE` | — | file holding only the bot token, for `tg-voice` |
| `DOCKER` | `docker` | the docker binary, for a machine where it is not in `PATH` |
| `VOICE_REMOTE` | — | `user@host` of a faster machine running pavarotti too: tried first, over ssh |
| `VOICE_REMOTE_DIR` | — | pavarotti's directory on that machine |
| `TTS_VOICE_REMOTE` | `TTS_VOICE` | voice used when the remote synthesizes (a `-high` one, too slow locally) |
| `VOICE_WAKE` | — | command that powers the remote on (Wake-on-LAN): run by `stt` for long audio when it is down |
| `VOICE_WAKE_AFTER` | `180` | seconds of audio from which `stt` wakes the remote |
| `VOICE_WAKE_WAIT` | `180` | how long `stt` keeps trying the woken remote before transcribing locally |
| `STT_LOCAL`, `TTS_LOCAL` | — | `1`: `stt` / `tts` never try the remote. Both say on stderr where they ran: `stt: remote`, `tts: local`… |

### A faster machine, when it is on

With `VOICE_REMOTE` set, `bin/stt` and `bin/tts` first run `$VOICE_REMOTE_DIR/bin/stt -` (or `tts -`) there over
ssh, audio or text on stdin and the result on stdout (`STT_LANG`, `STT_MODEL`, `TTS_VOICE` passed along), and do
the job locally when the machine does not take a TCP connection on port 22 within 0.2 s (meant for a LAN) or the
run fails. The remote result is held until the run succeeds, so a failure halfway never leaves half a result
behind. `./remote-setup.sh user@host dir [docker]` installs it there: code, model and voices copied from here, its own
`voice.env`, `./setup.sh` run there (images for its own architecture). The remote must not set `VOICE_REMOTE`. `-` as the file name reads the audio from stdin (`stt`) or writes the
OGG to stdout (`tts`), the form the remote is called with. Measured, Pi 5 against a Ryzen 7 8845HS over the LAN:
a 40 s note transcribes in 46 s here and 5 s there; 40 s of reply synthesizes in 13-19 s here and 2.3 s there.

### GPU (Vulkan)

The whisper image is CPU only by default. For a machine with a Vulkan GPU (Mesa RADV), the build args
`WHISPER_GPU=vulkan` and `BASE=debian:trixie-slim` (bookworm's Vulkan headers are too old) add whisper.cpp's
Vulkan backend: `docker build --network host --build-arg WHISPER_GPU=vulkan --build-arg BASE=debian:trixie-slim -t
voice-whisper-vulkan docker-whisper` (`setup.sh` builds only the CPU image). `bin/stt` uses it with
`STT_IMAGE=voice-whisper-vulkan` and `STT_DOCKER_ARGS="--device /dev/dri"` in that machine's `voice.env`.

`skill/SKILL.md` is the Claude Code skill: link it into `.claude/skills/voice/` of the bot's
project.

`setup.sh` also creates a stopped container per image (`voice-whisper-pin`, `voice-piper-pin`)
so that `docker image prune -a` leaves the images alone. If they go anyway, `./setup.sh`
rebuilds them; models and voices already downloaded stay.

## web/ — voce: a spoken conversation from a phone, on the LAN

One page per agent (a Claude Code session), each installable from the iPhone Home screen as its own app.
A page (installable from the iPhone Home screen) that records with the phone's microphone, transcribes
on the host with `bin/stt`, and plays the replies synthesized on the host with `bin/tts`. «parla» opens
the microphone once (`getUserMedia`, echo cancellation, noise suppression and gain control on) and keeps
it open until «pausa». A voice activity detector in the page
(level over an adaptive noise floor; the constants are at the top of `app.js`) cuts the stream into
utterances, each sent as a 16 kHz mono WAV to `POST api/audio`, which writes it into the agent's inbox
directory with a JSON file next to it. `bin/voce-watch <agent>` transcribes it, hands the text to a Claude Code session and
removes both files; the session answers with `bin/voce-say`, and the page gets the transcript and the
reply over Server-Sent Events. `voce-say` then synthesizes the reply (`bin/tts`, the remote when it
answers), converts it to WAV and posts it (`POST api/voice/<id>`); the page fetches it
(`GET api/voice/<id>`, cookie) and plays it through the same AudioContext that records, so a single
audio session records and plays, and the end of the reply is known exactly. While a reply plays the
detector keeps listening behind a stricter gate (over -30 dB and 10 dB over the reply's echo measured in
its first second, for 450 ms): talking over the reply stops it (barge-in), and that utterance is sent
as usual; the reply's own echo, after the phone's echo cancellation, stays under the gate. A microphone
track that goes mute, ends, or sends only zeros is opened again. Typed messages (`POST api/say`) still
work: the box grows with its lines up to 4, the return key makes a new line, «invia» sends (⌘/Ctrl+Enter
from a real keyboard), and the line breaks reach the session. A file, from the paperclip (the photo library,
the camera or the files) or pasted into the text box, waits over the box and goes with the words in it as its
caption: an image to `POST api/image` (jpeg, png, gif, webp or heic), anything else to `POST api/file`, 50 MB
at most; the session gets its path. The session sends files back with `voce-say --file`. Every path above is
under `/a/<agent>/`.

```
cd web && cp .env.example .env     # fill in, chmod 600; mkdir data acme owned by VOCE_UID
docker compose up -d --build       # Let's Encrypt certificate (DNS-01 on Cloudflare) on first start
bin/voce-agent add <id> "<title>"  # an agent: its link goes to ~/.config/voce/<id>.link (600); list, revoke
bin/voce-agent icon <id>           # its Home-screen icon, from $VOCE_DATA/<id>/avatar.jpg (ImageMagick)
bin/voce-watch <id>                # the agent's watcher, run as a watch of its session: MSG lines on stdout
bin/voce-say --agent <id> < reply  # `sent id=N pages=N`, then `voiced …`; --re <id> answers one message
bin/voce-say --agent <id> --file <path> < caption  # a file as the reply (the caption may be empty)
bin/voce-say --agent <id> --pending  # messages still without a reply, `MSG <id> "<text>"` (or `IMG …`, `FILE …`)
```

- **Server** `web/server.py`, Python standard library only, in a container with its own LAN address
  (macvlan) and [acme.sh](https://github.com/acmesh-official/acme.sh), which gets a Let's Encrypt
  certificate over DNS-01 on Cloudflare (nothing exposed to the internet), checks its renewal daily, and
  the server reloads it. HTTPS is mandatory: the microphone and the service worker need a secure context.
- **DNS**: a public A record for `VOCE_DOMAIN` pointing at the LAN address, so a phone on a VPN that
  does not carry its DNS still resolves it. Resolvers with DNS rebinding protection (that drop private
  addresses from public answers) will not.
- **Agents** `$VOCE_DATA/agents.json`, `{id, title, token_sha256}` each, written by `bin/voce-agent` and
  re-read by the server when it changes. Everything of an agent is under `/a/<id>/` and
  `$VOCE_DATA/<id>/`: page, manifest (its own name and scope), cookie, history, inbox, audio. `/`
  redirects to the first agent. `voce-say --agent` defaults to `$VOCE_AGENT`, else `claude`. With an
  `avatar.jpg` in its data dir, `bin/voce-agent icon <id>` makes the agent's Home-screen icon (180, 192
  and 512 px PNGs next to it), which the page and its manifest then name; iOS reads it when the app is
  added to the Home screen.
- **Inbox** `$VOCE_DATA/<id>/inbox/<time>-<id>.json`, written atomically (rename): `{id, time, text}` typed,
  `{id, time, text: "", audio: true}` spoken, with `<time>-<id>.wav` written before it; `{id, time, text,
  image: "<name>"}` an image, written first to `$VOCE_DATA/<id>/images/<name>`, where it stays; `{id, time, text,
  file: "<name>", filename, size}` any other file, the same in `$VOCE_DATA/<id>/files/`. A page opening the
  event stream also drops a `{wake: true, time}` file, at most every 10 minutes: the watcher runs
  `bin/wake`, which powers the remote on (`VOICE_WAKE`) if it is down, so that the transcriptions go to it.
  `$VOCE_DATA/<id>/history.json` keeps the last 100 messages, so a reloaded page shows them and
  `voce-say --pending` finds the ones never answered.
- **Auth**: private addresses only. An agent's link carries `?t=<token>`, turned into a cookie
  `voce_<id>` with `Path=/a/<id>/`, so one agent's page never reaches another's; add the page to the Home
  screen **from that link**, because the app has its own cookies and opens the URL it was added from (the
  manifest has no `start_url` on purpose). Replies and transcripts need `VOCE_REPLY_TOKEN` (one for every
  agent: the sessions run on the host) and must come from an address in `VOCE_REPLY_FROM` (the host's
  own on that network). `bin/voce-say` reads `VOCE_URL` and `VOCE_REPLY_TOKEN` from `~/.config/voce/env`
  (or `--env`).
- **Watcher** `bin/voce-watch <id>`: `inotifywait` on the agent's inbox, `bin/stt` on each WAV,
  `voce-say --heard`, and one `MSG <id> "<text>"` line per message on stdout; an image is one
  `IMG <id> <absolute path> "<caption>"` line, a HEIC converted to a JPEG next to it first (ImageMagick),
  since Claude Code's Read does not open HEIC; any other file is one `FILE <id> <absolute path> "<caption>"`
  line. On noise or silence whisper writes stock phrases («Grazie.»): those are dropped, not handed over.
- **Files**, both ways: `voce-say --file <path> < caption` posts the file (`POST api/reply-file`, reply side;
  a HEIC as a JPEG) as a reply: the page shows an image in its bubble and anything else as a card (name,
  size). A tap on a card fetches the file with the page's cookie and, in an iPhone's Home-screen app, opens
  the share sheet (open in another app, save to Files, print), since there a link or a download replaces the
  app with the file and no way back; elsewhere it is a download. Its push says `📎 <name>` and the caption.
  Every file and image is kept for good under a name of the server's (`<time>-<id>.<ext>`, the extension from
  the bytes for images and PDFs, else from the original name, sanitized; the original name is shown, never
  used as a path), 50 MB at most, and goes back (`GET api/file/<name>`) only with the agent's cookie or the
  reply token. Only images and PDFs are served inline, as their own type; anything else is
  `application/octet-stream` and `Content-Disposition: attachment`; all with `nosniff` and
  `Content-Security-Policy: sandbox`, so nothing uploaded runs on the page's origin.
- **Session**: the watcher posts the session's state every 3 s when it changes (`voce-say --state`): the
  context fill and model of the last reply, from the end of its newest transcript; working or not, since when
  and the spinner's text, from its tmux pane (claude running in `$WATCHD_DIR`); its subagents, running (no
  `finished` in Claude Code's `subagents/agent-<id>.meta.json`, jsonl written in the last 15 min) and just
  finished, with description, model, start, last tool and last write. The header shows the bar, the model
  and a gear while it works; a tap on the bar opens the rest. «azzera» clears the session through
  `claude-watchdog@<instance>` (`bin/voce-agent watchdog <id> <instance>`). With
  `bin/voce-agent models <id> "opus sonnet haiku"` a tap on the model's name lists those: the watcher types
  `/model <name>` into the pane only when the session is idle with an empty input box, and the page shows
  Claude Code's answer. No list, no switch.
- **Push**: «notifiche» in the header (shown only where the page can subscribe: a Home-screen app on iOS
  16.4+, not a Safari tab) asks the permission, subscribes with the server's VAPID key (`GET api/push`) and
  posts the subscription (`POST api/push`), kept per agent in `$VOCE_DATA/<id>/push.json`, one per device, and
  posted again at each start. A page closes its event stream when it goes to the background, so the
  server's count of open streams is the count of pages in front (a close is seen within a second; a phone
  gone off the network, 30 s after a ping). A reply that comes with none open is pushed to every
  subscription: `{title, body}` (the agent's title, the reply's first 500 characters), encrypted for the
  device (RFC 8291, `http_ece`) and signed with VAPID (RFC 8292, `py_vapid`), TTL a day. The service worker
  shows it; a tap opens the agent's app. A 404/410 from the push service drops the subscription. The
  VAPID key is made by the server on its first start, `$VOCE_DATA/vapid.pem` (600): losing it means
  subscribing again. The log has `push <agent> <push service host> <status>`, and
  `events end after <s>` for each closed stream.
- **Trace**: the page posts its microphone, utterance, upload and voice events to `POST api/trace`,
  logged by the server with the agent's id (names and numbers, never words): `docker logs voce | grep page:`.

`web/speech-test.html` stays as a diagnostic of the phone's own recognition and synthesis.

Measured on an iPhone: with the phone's own recognition, once a reply had been spoken, every new
recognition was deaf for minutes; with the phone's own synthesis (`speechSynthesis`), the microphone
track went mute when a reply started and never came back, and the utterance never ended. Hence the
host does both. iOS closes the microphone of a page in the background or behind a locked screen: the
page keeps the screen on while listening, and goes to «pausa» when it is hidden (its microphone came
back stuck otherwise; «parla» needs a tap anyway). Measured on the Pi 5: from the POST of a 3-5 s WAV to the
session's message, ~2.2 s with the remote's GPU, ~12 s on the Pi's CPU; an 8 s reply synthesizes in
~0.9 s on the remote, ~6.5 s on the Pi.
