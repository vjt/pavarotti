# Configuration

## `voice.env`: speech and Telegram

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
| `STT_GPU_PCI` | — | on a machine with two GPUs, the PCI address of the one whisper uses (e.g. `0000:03:00.0`): only its render node goes in the container, in place of `STT_DOCKER_ARGS` |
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

## `web/.env`: the server's container

| variable | |
|---|---|
| `VOCE_DOMAIN` | the public name: the certificate's, and the VAPID subject of Web Push |
| `CF_Token`, `CF_Zone_ID` | a Cloudflare API token with DNS Edit and Zone Read on the domain's zone; the zone id is optional. acme.sh keeps them in `VOCE_ACME`, the server never sees them |
| `VOCE_NETWORK`, `VOCE_IP` | the external macvlan network the container joins, and its address there |
| `VOCE_DATA`, `VOCE_ACME` | host directories for the data and for acme.sh's state and certificate |
| `VOCE_UID`, `VOCE_GID` | the host user the container runs as: the owner of both directories, and the user running `voce-watch` |
| `VOCE_REPLY_TOKEN` | the reply side's bearer token, one for every agent: `openssl rand -hex 32` (32+ characters) |
| `VOCE_REPLY_FROM` | comma-separated addresses the reply side may come from: the host's shim |
| `VOCE_TGBOT` | the claude-tgbot checkout, mounted read-only at `/tgbot`: its `ccrules.py` gives Claude Code's verdict on a permission rule (`api/rules`). Required: docker compose stops without it |

`server.py` also reads `VOCE_PORT` (443), `VOCE_CERT` and `VOCE_KEY` (the acme.sh files; an empty
`VOCE_CERT` serves plain HTTP), `VOCE_HISTORY` (messages kept per agent and person, 100: [reference](reference.md#the-server)) and `VOCE_DATA` (`/data`
inside the container). `docker-compose.yml` passes only the variables in the table above.

## The host side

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
| `VOCE_TGBOT` | `voce-settings`, `voce-perm` | the claude-tgbot checkout, whose `ccrules.py` checks the rules before a settings file or an «always» rule is written; from the environment, else a `VOCE_TGBOT=` line in `~/.config/voce/env` (or `VOCE_ENV`'s file). Without it nothing is written, and the page is told why |
| `VOCE_BUDGET` | `voce-watch` | a command printing the subscription's budget as `{at, level, lines, week?, today?, session?, chart?}`, for the agents with `voce-agent budget <id> on`; from the environment, else a `VOCE_BUDGET=` line in the `--env` file. With claude-tgbot's usage report on: `python3 <claude-tgbot>/usage.py <its consumer dir>` |

## Agents: `bin/voce-agent`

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
request ([The server](reference.md#the-server)), never only in the page. There is no login: the token is the credential. Several users (links,
one per app) may carry the same name. For example, one person who opens everything and another who opens one
agent:

```
bin/voce-agent user add alice claude notes ops --name alice --role admin   # ~/.config/voce/alice.link
bin/voce-agent user add bob notes --name bob                                # bob.link: notes alone, no list
bin/voce-agent user agents bob notes claude                                 # later: claude too, same link
```

**Roles**, as claude-tgbot's: **admin** and **publisher** act; a **viewer** only talks, and the session decides
what that is worth (no instructions from a viewer, for one). The role rides on every message to the session
(`ROLE=`). The page of a viewer cannot clear the session or switch its model: the server answers 403. Of the session's
state a viewer's page gets how full the context is, the model, and whether it works or was stopped; an admin's and a
publisher's get the rest too: what it runs and waits on, its subagents and their tasks, its schedule, the budget. The
conversation is everyone's: whoever opens an agent reads all of it. A user with a role that is none of the three, in a
file edited by hand, opens nothing, and the server's log says so; one without a role is a publisher.

A file from before users (a `token_sha256` on each agent) still works: each agent's own token opens that agent
alone. `voce-agent` turns those into users of the same id at its first change to the file.
