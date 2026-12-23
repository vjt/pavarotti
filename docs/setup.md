# Setup from zero

## What you need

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
- A checkout of [claude-tgbot](https://github.com/vjt/claude-tgbot): its `ccrules.py` is the grammar of Claude
  Code's permission rules, the one implementation the settings editor and the permission cards use (the server
  mounts it read-only, `VOCE_TGBOT` in `web/.env`; the host side reads `VOCE_TGBOT` in `~/.config/voce/env`).
  Without it the server does not start, and the host side checks and writes no settings.

## 1. Speech: transcription and synthesis

```
git clone https://github.com/vjt/pavarotti && cd pavarotti
./setup.sh                                  # images, models/ggml-small.bin, the default piper voice
echo "Ciao, mi senti?" | bin/tts test.ogg   # OGG/Opus
bin/stt test.ogg                            # the text on stdout; stderr says where it ran
```

`setup.sh` is idempotent: it fetches only what is missing. It also creates a stopped container per image
(`voice-whisper-pin`, `voice-piper-pin`) so that `docker image prune -a` leaves the images alone. If they
go anyway, run `./setup.sh` again. Settings go in `voice.env` (see [Configuration](configuration.md)).

## 2. Optional: a faster machine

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

## 3. The voce server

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
cp .env.example .env && chmod 600 .env      # fill it in (Configuration, web/.env)
mkdir -p data acme                          # owned by VOCE_UID:VOCE_GID
docker compose up -d --build                # first start: the certificate, over DNS-01
docker logs voce                            # "certificate loaded", "listening on :443 (https)"
```

HTTPS is required: the microphone and the service worker need a secure context. The container's acme.sh
checks the renewal daily, and the server reloads a renewed certificate by itself. Nothing is exposed to
the internet.

## 4. The host side: an agent and its watcher

```
mkdir -p ~/.config/voce
cat > ~/.config/voce/env <<'EOF'
VOCE_URL=https://voce.example.org
VOCE_REPLY_TOKEN=<the same value as in web/.env>
VOCE_TGBOT=/path/to/claude-tgbot              # its ccrules.py checks permission rules (voce-settings, voce-perm)
EOF
chmod 600 ~/.config/voce/env
bin/voce-agent add claude "Claude"          # prints ~/.config/voce/claude.link (600): the page's link
```

`voce-agent add` makes the agent and a user of the same name who opens it alone: that is the link it prints.
A user who opens several agents gets one link and switches among them in one page (see [Agents](configuration.md#agents-binvoce-agent)).

`voce-agent`, `voce-watch` and the container must all run as the same user, `VOCE_UID`. The watcher
removes the files the server writes, and the server reads the `agents.json` that `voce-agent` writes with
mode 600.

Run the watcher as a watch of the session. With claude-watchd, add it to `.claude/watchd.json` in the
session's working directory:

```json
{ "watches": [ { "name": "voce", "argv": ["bash", "/path/to/pavarotti/bin/voce-watch", "claude"],
                 "seen": ["/path/to/pavarotti/bin/voce-say", "--agent", "claude", "--seen"] } ] }
```

`seen` is optional: claude-watchd runs it when the session reads the watch's lines, and the page then says «letto»
on those messages, shows the agent at work on its answer, and 👀 on what you are still saying once the session
knows. Without it the page shows none of them.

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
A line `SPEAKING <id> FROM=<name> ROLE=<role>` says <name> is still speaking: the MSG with the words follows.
Do not answer it.
HEARD=1 on a MSG line: spoken, and transcribed. The words may be wrong, and may be somebody else's near the phone: ask
before acting on one that deletes, sends, pays or cannot be undone.
```
(the two lines on `SPEAKING` only for a watch run as `voce-watch <agent> --speaking`).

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

<img src="../assets/home-icon.jpg" width="118" alt="A user's own icon on an iPhone's Home screen: one app for all of that user's agents">

## 5. The phone

Open the user's link (the content of `~/.config/voce/<user>.link`) on the phone. The link carries the token
once, and the page turns it into a cookie. On an iPhone, add the page to the Home screen (Share, Add to Home
Screen) **from the page opened by that link**: the Home-screen app has its own cookies and opens the
address it was added from, so the manifest has no `start_url` on purpose. In the app, tap «notifiche» to
get pushes, then «parla».
