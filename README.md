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

A page (installable from the iPhone Home screen) that listens continuously with the phone's own speech
recognition (`webkitSpeechRecognition`, it-IT) and speaks the replies with the phone's own synthesis
(an Italian voice, «Alice» when there is one). Only text reaches the server: no audio, no whisper, no
piper. Each final sentence goes to `POST /api/say`, which writes it as one JSON file into an inbox
directory; a watcher hands each file to a Claude Code session and removes it; the session answers with
`bin/voce-say`, and the page gets the reply over Server-Sent Events. While a reply is being spoken the
recognition is paused, then resumes; «pausa» stops both.

```
cd web && cp .env.example .env     # fill in, chmod 600; mkdir data certs owned by VOCE_UID
docker compose up -d --build       # certificate from the private CA's ACME provisioner on first start
bin/voce-say < reply.txt           # prints `sent id=N pages=N`; --re <id> answers one message
bin/voce-say --pending             # messages still without a reply, `MSG <id> "<text>"`
```

- **Server** `web/server.py`, Python standard library only, in a container with its own LAN address
  (macvlan) and the [step](https://smallstep.com/docs/step-cli/) CLI, which gets the certificate over ACME
  (http-01 on port 80 for a few seconds), renews it daily and the server reloads it. HTTPS is mandatory:
  the microphone and the service worker need a secure context.
- **Inbox** `$VOCE_DATA/inbox/<time>-<id>.json` = `{id, time, text}`, written atomically (rename).
  `$VOCE_DATA/history.json` keeps the last 100 messages, so a reloaded page shows them and
  `voce-say --pending` finds the ones never answered.
- **Auth**: private addresses only. The page link carries `?t=<VOCE_TOKEN>`, turned into a cookie; add
  the page to the Home screen **from that link**, because the app has its own cookies and opens the URL
  it was added from (the manifest has no `start_url` on purpose). Replies need `VOCE_REPLY_TOKEN` and must
  come from an address in `VOCE_REPLY_FROM` (the host's own on that network). `bin/voce-say` reads
  `VOCE_URL` and `VOCE_REPLY_TOKEN` from `~/.config/voce/env` (or `--env`).
- **Watcher**: anything that turns each new inbox file into a message to the session and then deletes
  it, e.g. `inotifywait -m -e close_write -e moved_to` and `jq '"MSG \(.id) \(.text|tojson)"'`.

`web/speech-test.html` stays as a diagnostic: it shows which recognition and synthesis the phone has,
with timings, independent of the server.

Measured on an iPhone (Safari and Home-screen app): a final result ~1 s after the end of speech;
`continuous` is ignored, so the page restarts recognition after every sentence; the microphone
permission is asked once per origin (again for the Home-screen app). iOS closes the microphone of a
page in the background or behind a locked screen: the page keeps the screen on while listening.
