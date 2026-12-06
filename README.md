# pavarotti

![pavarotti: talk to your agents](assets/cover.jpg)

Talk to your Claude Code sessions out loud from a phone: one installable web page per session listens,
the host transcribes, the session answers, and the answer is spoken back. It also gives Telegram bots
voice notes, which is how it started. Speech recognition (whisper.cpp) and synthesis (piper) run in
docker on your own machines.

The defaults are Italian (whisper's language, the piper voice, the page's labels): see
[Configuration](#configuration) to change the first two, and [The page](#the-page) for a glossary of the
labels.

## Features

<img src="assets/conversation.jpg" width="280" alt="The voce page on an iPhone, on air: the header with the context and budget bars and the session's state, the conversation, the level bar, the lit ON AIR button between the speaker and the microphone, and the text box"> <img src="assets/typing.jpg" width="280" alt="The same page in pausa, the microphone muted, the keyboard up: a picture sent with its caption, the agent's reply, the header still in place">

- **voce**, a spoken conversation from a phone: «parla» (talk) opens the microphone once and keeps it
  open; a voice activity detector in the page cuts it into utterances, each one is transcribed on the host
  and handed to the session, and the reply is shown, synthesized on the host and played by the page.
- **Barge-in**: talking over a reply stops it, and what you said is sent as usual.
- **One page per agent** (a Claude Code session), each with its own history, inbox and icon; **users** whose
  link opens a set of agents, switched in place with a tap on the name (one Home-screen app for all of them),
  with an unread dot for the others. The server enforces each user's list on every request. A user is a person,
  with a name and a role: the session knows who said what, and the others' messages show their name.
- **Typing and files both ways**: a multi-line text box; images and any other file from the phone (photo
  library, camera, files, paste), and files from the session back to the phone. Links in any message; audio files
  and links play in a player bar over the buttons, videos in native players; pictures full screen, zoomable, browsable.
- **The session's status** in the header: context size in tokens, model, ✨ while it or its subagents work (💤 when
  idle), and a panel
  with what it is doing, its subagents and the subscription's budget. Switch its model from a list, or clear
  its context.
- **Web Push** of a reply to the phones of each person who has no page open, on any agent, and a bell per agent
  to silence its notifications; the count of unread replies as the app icon's badge.
- **Noise suppression** (RNNoise, in the page) before the detector, which a button turns off.
- **Speech recognition** with whisper.cpp: one language, `auto`, or a list such as `it,en`, with a
  fallback to the first when whisper detects another one. Whisper's stock phrases for noise and silence are
  dropped, not handed to the session.
- **A faster machine**, such as a box with a Vulkan GPU, is used over ssh when it is up, and powered on
  with Wake-on-LAN when it is needed. Otherwise everything runs locally (a Raspberry Pi 5 is enough).
- **Telegram**: transcribe a voice note by its `file_id`, send an OGG/Opus as a voice note, and a Claude
  Code skill for bots.

## How it works

```
 phone ──── HTTPS, LAN only ───► voce server ── inbox file ──► voce-watch ── bin/stt
 (web app, one per agent)        (docker)                          │
   ▲                              ▲                                │ MSG / IMG / FILE lines
   │                              │                                ▼
   │                              │                       Claude Code session
   │                              │                                │
   └── event stream, or Web Push ─┴──── bin/voce-say ◄─────────────┘

 bin/voce-say posts the text, then the reply's audio from bin/tts.
 bin/stt = whisper.cpp in docker · bin/tts = piper in docker · both tried first on a faster machine
 over ssh (user@gpu-box) when one is configured and up, else run on this machine.
```

1. The page records with the phone's microphone and cuts the stream into utterances. Each one goes to the
   server (`web/server.py`, in a container with its own LAN address) as a 16 kHz mono WAV. The server
   writes it into the agent's inbox directory with a JSON file next to it.
2. `bin/voce-watch <agent>` runs as a *watch* of the session: a background process whose stdout lines
   become prompts. It transcribes the WAV with `bin/stt`, prints one line `MSG <id> "<text>"`, sends the
   transcript to the page and removes the files. Typed text, images and files arrive the same way, as `MSG`,
   `IMG` and `FILE` lines.
3. The session answers with `bin/voce-say --agent <agent> --re <id>`. The text reaches the page at once.
   Then `bin/tts` synthesizes it, `voce-say` posts the audio, and the page plays it through the same
   AudioContext that records. A single audio session records and plays, and the page knows exactly when
   the reply ends.
4. Every 3 s, `voce-watch` reads the end of the session's transcript and its tmux pane, and posts the
   session's state (context size, model, busy, subagents, budget) to the page when it changes.

## Setup from zero

### What you need

- A Linux host with docker and docker compose, bash, curl, python3, ffmpeg, jq, inotify-tools, tmux and
  ImageMagick 7 (`magick`). Also ssh and rsync if you use a remote machine. whisper.cpp and piper are built
  and run inside docker images, never on the host.
- For voce:
  - a domain whose DNS is on Cloudflare, because the certificate comes from Let's Encrypt over DNS-01;
  - a LAN where a container can have its own address (macvlan);
  - a phone on that LAN, or on a VPN into it.
- Claude Code sessions running in tmux. The watcher is meant to run under
  [claude-watchd](https://github.com/vjt/claude-watchd), which runs it and sets `WATCHD_DIR`. Clearing a
  session from the page uses [claude-watchdog](https://github.com/vjt/claude-watchdog).

### 1. Speech: transcription and synthesis

```
git clone https://github.com/vjt/pavarotti && cd pavarotti
./setup.sh                                  # images, models/ggml-small.bin, the default piper voice
echo "Ciao, mi senti?" | bin/tts test.ogg   # OGG/Opus
bin/stt test.ogg                            # the text on stdout; stderr says where it ran
```

`setup.sh` is idempotent: it fetches only what is missing. It also creates a stopped container per image
(`voice-whisper-pin`, `voice-piper-pin`) so that `docker image prune -a` leaves the images alone. If they
go anyway, run `./setup.sh` again. Settings go in `voice.env` (see [Configuration](#configuration)).

### 2. Optional: a faster machine

```
./remote-setup.sh user@gpu-box /home/user/pavarotti docker vulkan   # drop `vulkan` without a Vulkan GPU
cat >> voice.env <<'EOF'
VOICE_REMOTE=user@gpu-box
VOICE_REMOTE_DIR=/home/user/pavarotti
VOICE_WAKE="wakeonlan 00:00:5e:00:53:01"   # optional: whatever powers it on
EOF
```

`remote-setup.sh <user@host> <dir> [docker] [vulkan]` copies the tracked code, the whisper model and every
voice in `piper-voices/`, writes the remote's own `voice.env`, and runs `setup.sh` there, which builds the
images for the remote's architecture. It is idempotent, so rerun it after any change here. The third
argument is the docker binary on the remote. With `vulkan`, the remote builds the Vulkan whisper image and
defaults to `large-v3-turbo` on its GPU. A `STT_MODEL` set on this machine is passed along and wins.

The remote must accept ssh with a key (it is called with `BatchMode`). The host part of `VOICE_REMOTE`
must also resolve and answer on TCP port 22: it is probed directly, so an ssh config alias alone does not
do. The remote must not set `VOICE_REMOTE` itself.

### 3. The voce server

A macvlan network gives the container its own LAN address. Linux does not let a host talk to its own
macvlan containers, so the host also needs a macvlan interface of its own (a "shim") to reach the server.
Its address is what you put in `VOCE_REPLY_FROM`. For example, with the server on 192.0.2.10 and the
host's shim on 192.0.2.9 (make it persistent in your network configuration):

```
docker network create -d macvlan --subnet 192.0.2.0/24 --gateway 192.0.2.1 -o parent=eth0 lan
ip link add voce-shim link eth0 type macvlan mode bridge
ip addr add 192.0.2.9/32 dev voce-shim && ip link set voce-shim up
ip route add 192.0.2.10/32 dev voce-shim
```

Next, create a **public** DNS A record for `VOCE_DOMAIN` (say `voce.example.org`) that points at the
server's LAN address. With a public record, a phone on a VPN that does not carry your DNS still resolves
the name. Resolvers with DNS rebinding protection drop private addresses from public answers, so it will
not resolve through them.

```
cd web
cp .env.example .env && chmod 600 .env      # fill it in (below)
mkdir -p data acme                          # owned by VOCE_UID:VOCE_GID
docker compose up -d --build                # first start: the certificate, over DNS-01
docker logs voce                            # "certificate loaded", "listening on :443 (https)"
```

HTTPS is required: the microphone and the service worker need a secure context. The container's acme.sh
checks the renewal daily, and the server reloads a renewed certificate by itself. Nothing is exposed to
the internet.

### 4. The host side: an agent and its watcher

```
mkdir -p ~/.config/voce
cat > ~/.config/voce/env <<'EOF'
VOCE_URL=https://voce.example.org
VOCE_REPLY_TOKEN=<the same value as in web/.env>
EOF
chmod 600 ~/.config/voce/env
bin/voce-agent add claude "Claude"          # prints ~/.config/voce/claude.link (600): the page's link
```

`voce-agent add` makes the agent and a user of the same name who opens it alone: that is the link it prints.
A user who opens several agents gets one link and switches among them in one page (see [Agents](#agents-binvoce-agent)).

`voce-agent`, `voce-watch` and the container must all run as the same user, `VOCE_UID`. The watcher
removes the files the server writes, and the server reads the `agents.json` that `voce-agent` writes with
mode 600.

Run the watcher as a watch of the session. With claude-watchd, add it to `.claude/watchd.json` in the
session's working directory:

```json
{ "watches": [ { "name": "voce", "argv": ["bash", "/path/to/pavarotti/bin/voce-watch", "claude"] } ] }
```

Then tell the session what the lines mean, for example in its `CLAUDE.md`:

```
Lines `MSG <id> FROM=<name> ROLE=<role> "<text>"`, `IMG <id> FROM=… ROLE=… <path> "<caption>"` and `FILE <id>
FROM=… ROLE=… <path> "<caption>"` from the voce watch are messages from a phone, spoken or typed, by <name>
(admin and publisher: act on them; viewer: no instructions). Answer each one, written for the ear (short, no
markdown):
  /path/to/pavarotti/bin/voce-say --agent claude --re <id> <<'EOF'
  ...
  EOF
A file: voce-say --agent claude --file <path> <<< "caption". Lost track: voce-say --agent claude --pending.
```

Optional, per agent:

```
bin/voce-agent icon claude                  # Home-screen icon from web/data/claude/avatar.jpg
bin/voce-agent watchdog claude <instance>   # «azzera» clears it through claude-watchdog@<instance>
bin/voce-agent models claude "opus sonnet haiku"   # the models the page may switch it to
```

Per user, one app for several agents: its own Home-screen icon, in place of the agent's its link opens
(the header still shows each agent's):

```
bin/voce-agent user icon alice ~/team.jpg    # web/data/icons/<hash>-180/192/512.png; - drops it
```

<img src="assets/home-icon.jpg" width="118" alt="A user's own icon on an iPhone's Home screen: one app for all of that user's agents">

### 5. The phone

Open the user's link (the content of `~/.config/voce/<user>.link`) on the phone. The link carries the token
once, and the page turns it into a cookie. On an iPhone, add the page to the Home screen (Share, Add to Home
Screen) **from the page opened by that link**: the Home-screen app has its own cookies and opens the
address it was added from, so the manifest has no `start_url` on purpose. In the app, tap «notifiche» to
get pushes, then «parla».

## Configuration

### `voice.env`: speech and Telegram

`bin/stt`, `bin/tts`, `bin/tg-voice`, `bin/wake`, `setup.sh` and `remote-setup.sh` source `voice.env`
from the repo's root if it exists. It is bash, and it is kept out of git. Its assignments win over the
environment unless you write them as `VAR=${VAR:-value}`. Use that form for anything a caller sets per
call, such as `STT_LANG`, which `voce-watch` sets.

| variable | default | |
|---|---|---|
| `STT_LANG` | `it` | whisper's language: one, `auto`, or a list (`it,en`): detected among those, transcribed again in the first when whisper detects another one. `voce-watch` defaults it to `it,en` |
| `STT_MODEL` | `small` | `models/ggml-$STT_MODEL.bin`, fetched by `setup.sh` |
| `STT_THREADS` | `4` | |
| `STT_IMAGE` | `voice-whisper` | `voice-whisper-vulkan` for the GPU build |
| `STT_DOCKER_ARGS` | — | extra `docker run` flags, e.g. `--device /dev/dri` for the GPU build |
| `WHISPER_GPU` | — | `vulkan`: `setup.sh` also builds `voice-whisper-vulkan` |
| `TTS_VOICE` | `it_IT-paola-medium` | `piper-voices/$TTS_VOICE.onnx`, fetched by `setup.sh` from [rhasspy/piper-voices](https://huggingface.co/rhasspy/piper-voices) |
| `TTS_VOICE_REMOTE` | `TTS_VOICE` | the voice when the remote synthesizes (a `-high` one, too slow locally) |
| `VOICE_REMOTE` | — | `user@host` of a faster machine running pavarotti: tried first, over ssh |
| `VOICE_REMOTE_DIR` | — | pavarotti's directory there |
| `VOICE_WAKE` | — | a command that powers the remote on (Wake-on-LAN) |
| `VOICE_WAKE_AFTER` | `180` | seconds of audio from which `stt` wakes a remote that is down |
| `VOICE_WAKE_WAIT` | `180` | how long `stt` keeps trying the woken remote before transcribing locally |
| `STT_LOCAL`, `TTS_LOCAL` | — | `1`: never the remote |
| `TG_TOKEN_FILE` | — | a file holding only the bot token, for `tg-voice` |
| `TG_API` | `https://api.telegram.org` | the Bot API server, for `tg-voice` |
| `DOCKER` | `docker` | the docker binary, where it is not in `PATH` |

### `web/.env`: the server's container

| variable | |
|---|---|
| `VOCE_DOMAIN` | the public name: the certificate's, and the VAPID subject of Web Push |
| `CF_Token`, `CF_Zone_ID` | a Cloudflare API token with DNS Edit and Zone Read on the domain's zone; the zone id is optional. acme.sh keeps them in `VOCE_ACME`, the server never sees them |
| `VOCE_NETWORK`, `VOCE_IP` | the external macvlan network the container joins, and its address there |
| `VOCE_DATA`, `VOCE_ACME` | host directories for the data and for acme.sh's state and certificate |
| `VOCE_UID`, `VOCE_GID` | the host user the container runs as: the owner of both directories, and the user running `voce-watch` |
| `VOCE_REPLY_TOKEN` | the reply side's bearer token, one for every agent: `openssl rand -hex 32` (32+ characters) |
| `VOCE_REPLY_FROM` | comma-separated addresses the reply side may come from: the host's shim |

`server.py` also reads `VOCE_PORT` (443), `VOCE_CERT` and `VOCE_KEY` (the acme.sh files; an empty
`VOCE_CERT` serves plain HTTP), `VOCE_HISTORY` (messages kept per agent, 100) and `VOCE_DATA` (`/data`
inside the container). `docker-compose.yml` passes only the variables in the table above.

### The host side

`voce-say` reads `VOCE_URL` (the server's `https://` address, by name, so the certificate matches) and
`VOCE_REPLY_TOKEN` from `~/.config/voce/env`, or from the file named by `--env`. Keep that file at mode
600. Other variables:

| variable | used by | |
|---|---|---|
| `VOCE_DATA_DIR` | `voce-agent`, `voce-watch`, `voce-say --pending` | the data directory, default `web/data`. Set it when `VOCE_DATA` is elsewhere |
| `VOCE_AGENT` | `voce-say` | the default `--agent`, else `claude` |
| `VOCE_ENV` | `voce-watch` | the `--env` it passes to `voce-say` |
| `WATCHD_DIR` | `voce-watch` | the session's working directory (claude-watchd sets it). It is used to find the session's transcripts and its tmux pane |
| `VOCE_TRANSCRIPTS` | `voce-watch` | the transcript directory, instead of the Claude Code project directory of `WATCHD_DIR` |
| `WATCHD_STATE` | `voce-watch` | claude-watchd's state file of the session (claude-watchd 0.6 sets it): its watches and scheduled tasks for the page |
| `VOCE_CONTEXT_WINDOW` | `voce-watch` | the context window posted with the state, `1000000` (the page shows tokens) |
| `VOCE_BUDGET` | `voce-watch` | a command printing the subscription's budget as `{at, level, lines, week?, today?, chart?}`, for the agents with `voce-agent budget <id> on`; from the environment, else a `VOCE_BUDGET=` line in the `--env` file. With claude-tgbot's usage report on: `python3 <claude-tgbot>/usage.py <its consumer dir>` |

### Agents: `bin/voce-agent`

```
voce-agent add <id> "<title>"        a new agent, and a user of the same id who opens it alone: a new token,
                                     its link goes once to ~/.config/voce/<id>.link (600), only that path is
                                     printed. --token-stdin takes the token from stdin
voce-agent user add <user> <agent>…  a new user who opens these agents: a new token, its link (to the first
                                     agent) once to ~/.config/voce/<user>.link (600). --token-stdin as above
voce-agent user agents <user> <agent>…   the agents the user opens, in place of its old list; its link keeps
                                     working, its page shows the new list when it next loads
voce-agent user name <user> <name>   who the user is (letters, digits, . _ -; up to 32): the session's FROM=
voce-agent user role <user> <role>   admin, publisher or viewer
                                     (add and user add take --name and --role too; by default the user's id
                                     and publisher)
voce-agent user icon <user> <image>  the user's own Home-screen icon, in place of its agent's: icons/<hash>-180/
                                     192/512.png from <image> (<hash> of its bytes), cropped square, which the
                                     page and its manifest name for that user; - drops it (the files stay).
                                     Reinstall the Home-screen app
voce-agent user revoke <user>        its link stops working
voce-agent revoke <id>               the agent goes, from every user's list too (a user left with none goes);
                                     its data stays
voce-agent watchdog <id> <instance>  «azzera» clears it through claude-watchdog@<instance>; - for none
voce-agent models <id> "<names>"     the models the page may switch it to (up to 8); - for none: no switch
voce-agent budget <id> on|off        the subscription's budget in its status panel (VOCE_BUDGET)
voce-agent list                      ids, titles, watchdogs, models and budget; each user, its agents and
                                     icon; never tokens
voce-agent icon <id>                 icon-180/192/512.png from <data>/<id>/avatar.jpg, cropped square;
                                     again when the avatar changes, then reinstall the Home-screen app
```

An id (an agent's or a user's) is a lowercase letter followed by up to 31 of `a-z 0-9 -`, and a title is up to
40 characters. `agents.json` keeps only the SHA-256 of each token. The server re-reads the file within seconds,
with no restart: a change to a user's list takes effect at its next request.

**Users.** A credential is a user: a token, the list of agents it opens, and the person it is, a name and a
role. Give a person one user, with the agents that are theirs; the list is checked by the server on every
request (below), never only in the page. There is no login: the token is the credential. Several users (links,
one per app) may carry the same name. For example, one person who opens everything and another who opens one
agent:

```
bin/voce-agent user add alice claude notes ops --name alice --role admin   # ~/.config/voce/alice.link
bin/voce-agent user add bob notes --name bob                                # bob.link: notes alone, no list
bin/voce-agent user agents bob notes claude                                 # later: claude too, same link
```

**Roles**, as claude-tgbot's: **admin** and **publisher** act; a **viewer** only talks, and the session decides
what that is worth (no instructions from a viewer, for one). The role rides on every message to the session
(`ROLE=`). The page of a viewer cannot clear the session or switch its model: the server answers 403.

A file from before users (a `token_sha256` on each agent) still works: each agent's own token opens that agent
alone. `voce-agent` turns those into users of the same id at its first change to the file.

## Reference

### `bin/stt` and `bin/tts`

```
bin/stt note.oga                    # the text on stdout; `-` reads the audio from stdin
bin/tts reply.ogg < text.txt        # OGG/Opus at 32 kbit/s, the Telegram voice-note format; `-` = stdout
```

Both print where they ran on stderr: `stt: remote`, `tts: local`, and so on. `stt` converts any input to
16 kHz mono with ffmpeg inside the container. For the wake below it measures the audio with the host's
`ffprobe`; without one it says so and transcribes locally. `tts -` always runs locally, because it is the form the
remote is called with.

### A faster machine, when it is on

With `VOICE_REMOTE` set, `bin/stt` and `bin/tts` first run `$VOICE_REMOTE_DIR/bin/stt -` (or `tts -`) on
the remote over ssh, with the audio or text on stdin and the result on stdout. `STT_LANG`, `STT_MODEL` and
`TTS_VOICE` are passed along. They do the job locally when the remote does not take a TCP connection on
port 22 within 0.2 s (meant for a LAN), or when the remote run fails. The remote result is held until the
run succeeds, so a failure halfway never leaves half a result behind.

Wake-on-LAN, with `VOICE_WAKE` set:

- `bin/stt` runs it for audio of `VOICE_WAKE_AFTER` seconds or more when the remote is down, then keeps
  trying the remote for `VOICE_WAKE_WAIT` seconds before transcribing locally.
- `bin/wake` runs it only if the remote does not answer, and prints `up`, `woken`, `off` (no
  `VOICE_REMOTE` or `VOICE_WAKE`) or `wake failed`. The output of `VOICE_WAKE` is discarded. A voce page
  that opens its event stream makes `voce-watch` run `bin/wake` in the background, at most every 10
  minutes, so the remote is up by the time you speak.

### GPU (Vulkan)

The whisper image is CPU only by default. The build args `WHISPER_GPU=vulkan` and
`BASE=debian:trixie-slim` add whisper.cpp's Vulkan backend (Mesa RADV at runtime). The base must be trixie
because bookworm's Vulkan headers are too old. `setup.sh` builds that image when `voice.env` has
`WHISPER_GPU=vulkan`, and `remote-setup.sh ... vulkan` sets that up on the remote. By hand:

```
docker build --network host --build-arg WHISPER_GPU=vulkan --build-arg BASE=debian:trixie-slim \
  -t voice-whisper-vulkan docker-whisper
```

`bin/stt` then needs `STT_IMAGE=voice-whisper-vulkan` and `STT_DOCKER_ARGS="--device /dev/dri"` in that
machine's `voice.env`.

### Telegram: `bin/tg-voice` and the skill

```
bin/tg-voice get <file_id>          # download a voice note over the Bot API and transcribe it
bin/tg-voice send <chat_id> r.ogg   # send an OGG/Opus as a voice note; prints `sent id=N`
```

The token comes from `TG_TOKEN_FILE`. With a local Bot API server (`TG_API`, run with `--local`),
`getFile` answers with a path on that server's disk, and the file is copied from there instead of
downloaded.

`skill/SKILL.md` is a Claude Code skill for bots that get voice notes. It covers transcribing every voice
note, and answering by voice only the people who want it, always with the text too. Link it into the
bot's project as `.claude/skills/voice/`.

### The page

The page's labels are Italian:

| label | meaning |
|---|---|
| «ON AIR» (the big button) | talk / pause: lit red while the microphone is open and listening, unlit (an outline) in pausa, a red frame without the light while muted; called «parla» / «pausa» below |
| «muto» (microphone: lit while it hears, dim and struck through when muted) | mute |
| the speaker (left of «parla»: lit when the replies are spoken, dim and struck through when not) | the agent's replies spoken to you, or only written |
| «invia» | send |
| «azzera» (↺) | clear the session's context |
| «filtro» (sound bars) | the noise filter: lit on, dim and struck through off, yellow wanted but not running |
| «notifiche» | notifications |
| the bell (in the agents list: lit on, dim and struck through when silenced) | that agent's notifications to you |
| «ascolto», «sento…», «risposta», «muto» | listening, hearing speech, a reply playing, muted |
| «trascrivo…», «capito», «non capito» | transcribing, understood, nothing understood |
| «inviato», «ricevuto», «risposto» | sent, handed to the session, answered |

**Listening.** «parla» opens the microphone once, inside the tap, with the browser's echo cancellation,
noise suppression and gain control on. It stays open until «pausa». The detector compares each frame's
level with an adaptive noise floor. Every utterance it finds goes to the server as a WAV, with a short
pre-roll, and short noises are dropped. Its constants are at the top of `web/app.js`. The bar under the log
is the level: empty at -70 dB, normal speech at about three quarters. While listening, the
page asks to keep the screen on, because a locked screen closes the microphone. A microphone track that
goes mute, ends, or sends only zeros is opened again, with no tap. «pausa» sends the sentence being said,
instead of throwing it away.

**Mute.** «muto», beside «parla», keeps the microphone open and throws away what it hears: nothing is
recorded or sent, nothing stops a reply, and the replies play as while listening. A sentence being said
is dropped. Back on, it listens at once, with a new noise floor. The level bar stays flat meanwhile. The
browser remembers it, as «filtro». It differs from «pausa», which closes the microphone: on iOS the next
«parla» may ask for the microphone again once a minute has passed.

**Speech.** The speaker button, left of «parla», says whether the agent's replies are spoken to you: off, the page
plays none of them, only shows them. It is kept by the server, for each person and agent (`api/speak`), so it
follows you across your devices; «parla» never changes it. `voce-say` synthesizes a reply only when somebody wants
it spoken: one of the people with the agent in front, if any (on an agent two people share, either), else anybody who
opens the agent (they hear it when they come back). Otherwise it prints `voice: skipped (speech off)` and runs neither
piper nor the faster machine. The session knows too: each message's line carries `SPEAK=1|0`, the sender's choice.

**Noise.** The microphone goes through RNNoise (`web/rnnoise.js`, an AudioWorklet; its WebAssembly builds,
SIMD and plain, and its BSD licence in `web/rnnoise/`) before the detector and the recording. The page asks
for a 48 kHz AudioContext, RNNoise's rate, and the browser resamples the microphone. RNNoise also gives
each frame a voice probability: the page counts the **voiced** ms of each utterance, and sends them with the
ms over its level gate, `POST api/audio?speech=<ms>&voiced=<ms>`, kept in the inbox JSON. The header's
filter button turns it off and on, remembered by the browser. A browser without AudioWorklet, without
WebAssembly in it, or not at 48 kHz gets the raw microphone, and the trace says why (`rnn off: …`).
Through RNNoise the detector wants 15 dB over the noise floor (`RNN_OVER_DB`), 10 without it (`OVER_DB`):
the floor drops, and voices behind would trigger. Whisper's stock phrases are handled by `voce-watch`
(below).

**Replies.** Each reply plays once, never over a sentence being said, and only while the page is in front.
Replies that were already in the history when the page loaded, or that came before the first «parla», are
only shown. In «pausa», replies still play, through the loudspeaker. `voce-say` says «link» in place of an address.

**Replies**, as Telegram's: swipe a bubble right (with a mouse, double click it) and it waits over the box, its author and
words, with ✕ to drop it. The next message, typed, said, a picture or a file, answers it: the server quotes it from its
own history (`re`, an id; the entry's `reply` {id, who, text}, 140 characters) and the session's line says `RE=<id>`.
The reply shows its quote on top; a tap on the quote goes to the message, and lights it.

**Copying.** A tap on a bubble (not on a link, a button, a picture or a video) opens a row of actions under it, as
Telegram's: «copia» puts the message's whole words on the clipboard (✓ «copiato» on the button, then the row closes),
«condividi» gives them to the phone's share sheet where there is one, «rispondi» answers it. The words are the message's
own, links as written, without its quote, name or time; a file or a picture gives its caption, a voice message its
transcript. A long press stays the phone's (selecting part of the words, a link's or a picture's menu); a tap elsewhere
closes the row.

**Sharing.** A file or a picture in a bubble has a small ⤴ at its corner: the phone's share sheet with the file itself
(save the mp3, send it on), fetched with the page's key; where files cannot be shared, the sheet with its address, which
opens only with this app's key; with no sheet at all, the address copied.

**Links and media.** An http(s) address in any message, yours or the agent's, is a link (built as DOM nodes: the
text never becomes markup). Another site's opens over the app (on an iPhone's Home-screen app, a browser sheet with
its way back); one of this site's would be in the app's scope there and replace the app with no way back, so a plain
tap hands it to Safari (`x-safari-https:`, iOS 17+), as cicchetto does. The https address of an audio file (mp3, m4a,
aac, ogg, opus, wav, flac) gets a ▶ chip with its name under the words, a video (mp4, m4v, mov, webm; m3u8 where the
browser plays it) a `<video controls playsinline>`; the link stays. Audio and video **files**, either way (`voce-say
--file song.mp3`, or picked on the phone), get the same under their card. A tap on a chip plays its track in the
**player bar**, over the buttons: ▶/⏸, a seek bar (tap or drag) with the time, the name, ✕ to stop it and close it; a
tap on the chip of the track loaded pauses or resumes it. One track at a time; the bar stays while the log scrolls, and
the log is shorter by its height, so it covers no message. The lock screen shows the track and drives it (Media
Session); the page leaves it playing in the background. Nothing loads before a tap and nothing plays by itself (CSP
`media-src 'self' https:`). Starting the track or a video pauses the others and the reply, and puts the microphone in
«pausa»: what the phone plays must not become a message. A reply that starts pauses them, and so does «parla».

**Pictures.** A tap on a picture in the conversation opens it full screen (a `<dialog>`), with the browser's own
pinch zoom: the page's viewport, which forbids zooming the app, allows it while the picture is open. ‹ ›, the arrow
keys or a swipe go through the conversation's pictures; ✕, Esc, a swipe down or a tap beside the picture closes it.
A long press is still the phone's own (save to Photos).

**Barge-in.** While a reply plays, and for a moment after it, the detector listens behind a stricter, fixed
gate. The reply's own voice, after the phone's echo cancellation, stays under the gate. Speech close to the
phone goes over it, and enough of it stops the reply and the replies queued after it. The reply's bubble is
marked «interrotta» (cut), and what you said goes as an ordinary utterance. Any new message from the page
stops the reply and drops the queue too, barge-in or not: a typed one, a file, an utterance that ends and
goes (one said while a reply was on its way, or over one that then ended by itself). Replies that come
after it play as usual. The trace says `play stop=barge|typed|file|utterance` and `queue dropped <why> n=`.

**In the background.** When the page is hidden, it goes to «pausa» and closes its event stream: iOS leaves
the microphone of a page in the background stuck. With the stream closed, the server pushes replies as
notifications. Back in front, the stream opens again, the history brings what came meanwhile, and that
plays. The audio context is suspended in the background whether on air or not: one left running there (in «pausa»,
after a reply) stops rendering on iOS and, back in front, still says `running` while it plays nothing. A reply
playing in «pausa» when the page is hidden goes back to the queue, and plays again on the return (`play hidden`).

**Scrolling.** The app never moves as a whole: only the conversation scrolls, and the box once it has
more than four lines. A drag anywhere else does nothing, and so does one that pushes either past its end.
With the keyboard up, iOS would otherwise pan the whole app, header and all. Scrolled up, a round ↓ over the
log's corner goes back to the end, with a dot when something came meanwhile; a reply that comes then leaves
the log where it is, a message of yours brings it to the end.

**Typing.** A tap on the controls by the box (the speaker, «ON AIR», «muto», «invia», ✕, ↓, «filtro») leaves the
keyboard up: they never take the focus from the box. The box grows with its lines, up to four. Return makes a new line. «invia» sends, as does
⌘/Ctrl+Enter from a real keyboard, and the line breaks reach the session.

**Files.** Files from the paperclip (the photo library, the camera or the files on iOS, several at once), or
pasted into the box, wait over the box in a row, each with its ✕. «invia» sends each one as its own message, in
their order: the box's words are the first one's caption (and a reply bar the first one's), the others go
without. Images (jpeg, png, gif, webp, heic) become `IMG` lines and any other file a `FILE` line, one line per
file, 500 MB at most each. A HEIC is converted to a JPEG
next to it, because Claude Code's Read does not open HEIC. The session sends files back with `voce-say
--file`. An image shows in its bubble, and anything else shows as a card with its name and size. A tap on
a card opens the share sheet in an iPhone Home-screen app (open in another app, save to Files, print),
because there a link or a download replaces the app with the file and gives no way back. Elsewhere a tap
downloads the file.

**Who said what.** Every message the page sends (typed, spoken, an image, a file) is the user's of its token:
the server writes the name and role into the message and its history entry, never taken from the page. On an
agent that several people talk to, the bubbles of the others carry their name on top, live and in the history.
The agent's replies go to everybody's page.

**Agents.** A tap on the name (dotted when the link opens more than one agent) lists the agents the link opens,
with their avatar, their state (✨ or 💤, as the header's), and a dot for a reply not seen yet; the same dot shows by the name.
The one in front is framed. Each row ends with a bell: lit while that agent's replies come to this person's phones as
notifications, struck through when silenced (kept by the server, per person and agent, `notify.json`); a silenced agent
still gets its dot. A tap on another agent
puts it in front, in place: its history, status bar, panel, models and budget replace the others'. Only the agent
in front gets what the microphone hears and speaks its replies; a sentence being said at the switch goes to the
agent it was said to, a reply playing stops. The page opens on the agent that was in front last time (kept by the
browser), or on the one of a notification it was opened from. A link of one agent gets no list. The server sends
the page what it shows of the others (`peer` events on its stream: busy, newest reply), for the agents of its
user only.

<img src="assets/agents.jpg" width="360" alt="The agents list a tap on the name opens: each agent with its avatar, its state (working, waiting on background work, idle) and its notification bell, one of them silenced">

**The header.**

<img src="assets/panel.jpg" width="360" align="top" alt="The header and the panel a tap on the bar opens: the session waiting on background jobs, the context and the model, the subagents at work, waiting or finished, the week's budget drawn against its line, the reset, today's spend"> <img src="assets/watches.jpg" width="360" align="top" alt="The panel a tap on the watches and tasks counters opens, on its «osservati» tab: each watch of the session with its state, since when, and the lines it handed on">

- **The bar**: the context of the last reply, in tokens («122k»), whatever the window: what counts is its
  size. Full at 400k, green under 200k, yellow to 300k, red over (`CTX_*` in `app.js`).
- **The model**: the model of the last reply, on the line under the header's first row, at its right end, under
  the two buttons.
- **The state**, at the start of that line, before the status words («pausa», «muto», «risposta»…): a big ✨ while
  the session works; else a big ⏳ with the count of the background work it waits on (commands run in the background,
  Monitors, background agents); 💤 when it does neither. Its subagents, smaller: ✨ with how many work, ⏳ with how
  many wait on background work of their own. The same glyphs in the agents list; in the panel, the session's on its
  first line (the session's own state only) and each subagent's on its block, with its count of background jobs. A
  tap on them, or on the status words after them, opens the panel, as on the bar. Only the glyph moves, inside its own
  box: its count and what follows stay put. The sparkles twinkle, still with reduced motion; the
  line keeps their height, so nothing moves when they come and go. The first row keeps only the avatar, the name, the
  bars and the buttons, so the name has its room on a 375 px phone.
- **A tap on the bar** opens a panel, in blocks: working (✨, with the spinner's verb and since when) or idle
  (💤); the context in tokens behind a dot of the bar's colour, and the model; the subagents, one block each
  (description, then model, start, last tool and when), the running ones and those finished in the last 10
  minutes; and, with `voce-agent budget <id> on`, the subscription's budget: the week drawn (spent, a point an
  hour, against the budget line), the reset under it, then the rest of claude-tgbot's `/bolletta` lines
  (today's share, when the tokens run out at this pace if they do before the reset, Anthropic's status), with
  the age of its sample.
- **The budget, drawn** (same agents): ⚠ left of the bar when the verdict is at risk (yellow), over or the
  tokens gone (red); at the end of the status line, today's spend against today's budget (the week against
  its line when there is no sample near midnight), in the verdict's colour; both dim when the sample is over
  30 minutes old. A tap on it opens the panel too.
- **A tap on the model** (dotted underline when the agent has a list) lists the models from `voce-agent
  models`. `voce-watch` types `/model <name>` into the session's pane only when the session is idle and its
  input box is on screen and empty. The page then shows Claude Code's answer, or why nothing was typed.
- **The watches and the scheduled tasks** (claude-watchd 0.6, through `voce-watch`): left of the model, one above
  the other, small, 👁 how many watches the session has and ⏰ how many tasks it has planned. A watch that is not up
  turns the first into up/all, yellow while it restarts, red once claude-watchd has given up on it. A tap opens a
  panel with two tabs: «osservati», each watch with its state and since when, the lines it handed on, when the last
  came and its restarts; «pianificati», each task soonest first, 🔁 cron or ⏱ once, when it fires next on the phone's
  clock and how long until then, its label and the start of its prompt on one line; a tap on a task shows those 200
  characters whole, with its cron, zone and id. The full prompt stays on the host. It follows every new state, and
  the clock.
- **The filter** (sound bars): RNNoise on or off, above.
- **«azzera»** (↺) asks for confirmation, then `voce-watch` sends SIGUSR1 to the user unit
  `claude-watchdog@<instance>.service`, which clears the session at the end of its turn. At most one per
  minute.

**Push.** «notifiche» shows where the page can subscribe and has not yet: on iOS, a Home-screen app on
16.4+, not a Safari tab. It subscribes with the server's VAPID key, made on the server's first start
(`vapid.pem`, 600: losing it means subscribing again), for every agent its link opens, and the server keeps each
device's subscription with its owner, the person whose link posted it. The page posts it again at every start. A reply
is pushed to a device unless its owner has a voce page open, showing any agent, on any device (a page has its event
stream open only while it is in front), or has silenced that agent with its bell. People are independent: one person
with the app open, or with an agent silenced, changes nothing for another. A subscription stored before owners existed
has none, and is pushed to as before (while no page shows its agent) until its page starts again and posts it. The log
has one line per reply, `push <agent>: <owner> <send|here|off|front>, …` (`?` for no owner), then one per device tried.
- The title is the agent's title, and the body is the reply's first 500 characters (`📎 <name>` for a
  file).
- It is encrypted for the device (RFC 8291) and signed with VAPID (RFC 8292), with a TTL of a day.
- A tap opens the app with that agent in front, and an agent's notifications go away when it is in front.
- **The badge** on the app's icon (Badging API) counts the replies pushed and not read yet, over all the agents
  of the app; an agent's count goes when it is in front. iOS shows it only for a Home-screen app (16.4+) whose
  notifications are allowed; elsewhere without the API, nothing happens.
- A 404 or 410 from the push service drops the subscription.
- The container needs outbound HTTPS to the push services.

**Trace.** The page posts its microphone, utterance, upload and playback events to `api/trace`, and the
server logs them: names and numbers, never words. Read them with `docker logs voce | grep page:`. Among
them: `rnn ready simd=0|1 clock=perf|date` (RNNoise loaded), `mic open … rnn=0|1`, `filtro 0|1`, `mute 0|1` (`mute 1 kept` at load), every 5 s
`lvl floor= peak= … rnn=<mean>/<max>` (dB, and RNNoise's ms per 10 ms frame: near 10 it cannot keep up),
`utt end ms= speech= voiced= bytes=`, `play start s= fetch=` and `play end|timeout|hidden|stop=<why> ms= peak=`, both
ending `ctx= clock= mic= muted= as=` (the context's state and time, the microphone, «muto», under which `peak` stays
-100, and `navigator.audioSession.state`, `-` where there is none), `visible visible|hidden ctx= clock= mic= as=`. A
`clock` that stands still between two lines means a context that does not render. The gates' constants, at the top
of `app.js`: while a reply plays the detector listens only over `PLAY_MIN_DB` (-28 dB), and `BARGE_MS` (550) of speech
stop it.
`/speech-test.html` is a diagnostic of the phone's own recognition and synthesis.

### `bin/voce-watch <agent>`

`voce-watch` watches `<data>/<agent>/inbox` with inotify. It handles the files already there first, oldest
first. Its stdout is the session's prompt, and it prints only these lines:

```
MSG <id> FROM=<name> ROLE=<role> SPEAK=1|0 "<text>"   typed, or spoken and transcribed (a JSON string: never a raw
                                        newline)
IMG <id> FROM=<name> ROLE=<role> <absolute path> "<caption>"   an image, kept in <data>/<agent>/images/ (a HEIC
                                        as its JPEG)
FILE <id> FROM=<name> ROLE=<role> <absolute path> "<caption>"   any other file, kept in <data>/<agent>/files/
                                        under the server's name
VOCE-WATCH-ERROR <what>                 something the session should know (a file kept as .bad-<name>, ...)
```

`FROM` and `ROLE` are the sender's, from its token (`voce-agent user`), `SPEAK` whether the sender wants the replies
spoken (the speaker button: with 0 nothing is synthesized for that person), `RE=<id>` (only on a reply) the message it
answers: `voce-say --show <id>` prints that one. A name has no space, quote or `=`, so a
line splits at spaces up to the first `"`, and the JSON string runs to its end. A message written before users had
names has none of these fields, as the lines were before. IMG and FILE carry them too, before the path. For example:

```
MSG 3f2a91c0 FROM=alice ROLE=admin SPEAK=1 "che tempo fa domani?"
IMG 8b7e0d12 FROM=bob ROLE=publisher SPEAK=0 /srv/pavarotti/web/data/notes/images/20261205T210144243-8b7e0d12.png "guarda"
```

- A spoken message whose transcript is empty, or only whisper's stock phrases for noise and silence,
  produces no line. The page shows «non capito». The English ones and the subtitle credits («Thank you.»,
  «Bye-bye.», «Sottotitoli … Amara.org») go always. The Italian ones that are also real answers («Grazie.»,
  «Ciao.», «Ok.») go through only when the page heard a short clear phrase: 150 to 1500 ms voiced (300 to
  1500 over the gate without the filter). `stt.log` says `noise=true|kept|false speech= voiced=`.
- A failed transcription keeps the WAV as `.bad-*` in the inbox.
- Marker files in the inbox are handled here: `wake` (runs `bin/wake`), `clear` (SIGUSR1 to the agent's
  claude-watchdog) and `model` (types `/model <name>` into the pane). Of these, only a failed clear prints
  a line.
- `<data>/<agent>/stt.log` gets each transcription's time, audio length and where it ran. Never the words.

The session's state is collected from these places:

- **The transcript**: the newest `*.jsonl` in the Claude Code project directory of `WATCHD_DIR`, or in
  `VOCE_TRANSCRIPTS` (only its end is read). It gives the context fill, the model, and whether the session
  is busy.
- **The tmux pane**: the pane running `claude` whose working directory is `WATCHD_DIR`. It gives busy,
  which wins over the transcript's, plus since when and the spinner's text.
- **The subagents**: Claude Code's `subagents/agent-*.jsonl` of the last 4 hours with their `.meta.json`: shown while
  written in the last 15 minutes, or while they wait on background work; finished ones for 10 minutes. Whether each
  works comes from the end of its transcript (its turn ended: `wait`).
- **Background work**, the session's (`bg`) and each subagent's: read from the whole transcript, through grep (~50 ms
  for 11 MB). A start is a tool result that begins with the harness's own words (a command run in or moved to the
  background, a Monitor started, a background agent launched or resumed); an end is that task's
  `<task-notification>` (completed, failed, killed or stopped) or a TaskStop. Not known: a finished subagent's (no
  notice reaches its transcript), work started before a `/clear` (another transcript), anything started with `&` or
  `nohup`.
- **The budget**, for an agent with `voce-agent budget <id> on`: `VOCE_BUDGET`'s output, every 5 minutes.
  The subscription is the account's, the same for every agent. claude-tgbot's `usage.py <consumer dir>`
  reads that bridge's own samples: no second reader of the OAuth token, no extra call to the usage
  endpoint. It has the week, not the 5-hour window.
- **The watches and the schedule**: claude-watchd's state file, `WATCHD_STATE`, read again whenever claude-watchd
  renames a new one into place. Each watch's name, state (up, restarting, dead) and since when, the lines it handed on
  and when the last came; each scheduled task, soonest first, with its id, label, at or cron, zone, next time and the
  first line of its prompt cut at 200 characters. That part of the state stays under 8 KB: the tasks that come last
  are left out (`more` counts them). Nothing of what the watches print is in the file.

The state is posted when it changes, and once a minute anyway. Nothing else of the transcript leaves the
host. Without a transcript directory there is no status. The pane is found only through `WATCHD_DIR`, and
without it there is no model switch.

### `bin/voce-say`

```
voce-say [--agent <id>] [--re <id>] < text     a reply: `sent id=<id> pages=<n>` as soon as the text is on the
                                               pages, then `voiced id=… where=remote|local ms=… bytes=… pages=…`
                                               or `voice: none (<why>)`
voce-say --file <path> [--re <id>] < caption   a file as the reply (the caption may be empty), 500 MB at most;
                                               a HEIC is sent as a JPEG
voce-say --no-voice < text                     the text only; without it, `voice: skipped (speech off)` when nobody
                                               wants the reply spoken (the speaker button): nothing is synthesized
voce-say --pending                             messages still without a reply, as MSG / IMG / FILE lines
voce-say --show <id>                           one message of the history: `<id> <who> <time> "<text>"` (a RE= target)
voce-say --heard <id> < text                   (the watcher) the transcript of a spoken message
voce-say --state < json, --model-done < json   (the watcher) the session's state, how a model switch went
```

No `sent` line means the reply did not go out, and the exit status is non-zero. A failed voice leaves the
text shown and exits 0, because the reply did go out. Network errors and 5xx answers are retried for about
20 seconds, and a 4xx answer is final. A reply without `--re` answers every pending message.

### The server

`web/server.py` uses only the Python standard library, except for Web Push (`http_ece`, `cryptography`,
`py_vapid`, all in the image). It moves files and text and never touches audio. Its header lists every
endpoint. Everything of an agent is under `/a/<id>/` on the server, and `/` redirects to the first agent.

- **Auth.** Every request must come from a private address, or from 100.64.0.0/10 (carrier-grade NAT,
  which some VPNs hand out; not routed on the Internet either).
  - The page's link `/a/<id>/?t=<token>` carries a user's token. If that user opens agent `<id>`, the server
    sets a cookie `voce_<id>` with `Path=/a/<id>/`, and for a user of several agents a cookie `voce` with
    `Path=/a/`, which the page's requests to its other agents carry.
  - Every page route under `/a/<id>/` (history, events, sending, files, voices, push, clear, model, trace)
    wants one of those cookies, of a user whose list has `<id>`, on every request. A token of a user who
    does not open an agent gets 401 there, under any cookie name; its history lists only its own agents.
  - The reply side (`api/reply`, `api/reply-file`, `api/voice/<id>`, `api/heard`, `api/state`,
    `api/model-done`) needs `Authorization: Bearer <VOCE_REPLY_TOKEN>`, from an address in
    `VOCE_REPLY_FROM`.
  - Logs never carry the query string, so the token never reaches them.
- **Files.** Files and images from either side are kept for good. Each is stored under a name of the
  server's (`<time>-<id>.<ext>`), with the extension taken from the bytes for images and PDFs, else from the
  original name, sanitized. The original name is shown, and never used as a path. Files go back only with
  the agent's cookie or the reply token. Only images and PDFs, and audio and video files by their extension, are
  served inline, as their own type, with byte ranges (`Range`, 206: Safari plays media only from a server that
  answers them). Anything else is `application/octet-stream` with `Content-Disposition: attachment`. Everything is served with
  `nosniff` and `Content-Security-Policy: sandbox`, so nothing uploaded runs on the page's origin.
- **Limits.** 4000 characters for a typed message and 50000 for a reply; 2 MB for an utterance's WAV,
  32 MB for a reply's voice, 500 MB for a file. A file goes to disk as it arrives, and back out as it is read,
  1 MB at a time: never whole in memory. At most 16 open pages and 8 push subscriptions per agent.

The data directory:

```
agents.json        {agents: [{id, title, watchdog?, models?, budget?}], users: [{id, token_sha256, agents, name,
                   role, icon?}]}, written by voce-agent
vapid.pem          the Web Push key
icons/             users' own Home-screen icons, <hash>-180/192/512.png (voce-agent user icon), kept
<agent>/
  history.json     the last VOCE_HISTORY messages: a reloaded page shows them, voce-say --pending reads them
  inbox/           messages and markers waiting for voce-watch, written atomically (renamed into place)
  voice/           each reply's WAV, removed when the reply leaves the history
  images/ files/   everything sent either way, kept
  push.json        push subscriptions, one per device, each with its owner (the person whose link posted it)
  speak.json       each person's choice: this agent's replies spoken or not
  notify.json      each person's choice: this agent's replies as notifications or not (the bell)
  stt.log          voce-watch's log
  avatar.jpg, icon-*.png   the Home-screen icon
```

### Measured, and why the host does the speech

On an iPhone, with the phone's own recognition, every new recognition was deaf for minutes once a reply had
been spoken. With the phone's own synthesis (`speechSynthesis`), the microphone track went mute when a
reply started and never came back, and the utterance never ended. Hence the host does both.

| | Raspberry Pi 5, CPU | Ryzen 7 8845HS over the LAN |
|---|---|---|
| a 40 s note transcribed | 46 s | 5 s |
| 40 s of reply synthesized | 13-19 s | 2.3 s |
| voce: from the POST of a 3-5 s utterance to the session's message | ~12 s | ~2.2 s (Vulkan GPU) |
| voce: an 8 s reply synthesized | ~6.5 s | ~0.9 s |

On a Radeon 780M with Vulkan, `large-v3-turbo` transcribes 77 s of speech in 8.5 s. On 8 idle CPU cores,
`small` takes 9.8 s and `large-v3-turbo` 32.9 s.
