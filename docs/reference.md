# Reference

## `bin/stt` and `bin/tts`

```
bin/stt note.oga                    # the text on stdout; `-` reads the audio from stdin
bin/tts reply.ogg < text.txt        # OGG/Opus at 32 kbit/s, the Telegram voice-note format; `-` = stdout
```

Both print where they ran on stderr: `stt: remote`, `tts: local`, and so on. `stt` converts any input to
16 kHz mono with ffmpeg inside the container. For the wake below it measures the audio with the host's
`ffprobe`; without one it says so and transcribes locally. `tts -` always runs locally, because it is the form the
remote is called with.

## A faster machine, when it is on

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

## GPU (Vulkan)

The whisper image is CPU only by default. The build args `WHISPER_GPU=vulkan` and
`BASE=debian:trixie-slim` add whisper.cpp's Vulkan backend (Mesa RADV at runtime). The base must be trixie
because bookworm's Vulkan headers are too old. `setup.sh` builds that image when `voice.env` has
`WHISPER_GPU=vulkan`, and `remote-setup.sh ... vulkan` sets that up on the remote. By hand:

```
docker build --network host --build-arg WHISPER_GPU=vulkan --build-arg BASE=debian:trixie-slim \
  -t voice-whisper-vulkan docker-whisper
```

`bin/stt` then needs `STT_IMAGE=voice-whisper-vulkan` and `STT_DOCKER_ARGS="--device /dev/dri"` in that
machine's `voice.env`. Mesa's shader cache lives in `cache/mesa` (mounted into each run): without it every run
compiled the Vulkan pipelines again, about 0.5 s.

## Telegram: `bin/tg-voice` and the skill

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


## `bin/voce-watch <agent>`

`voce-watch` watches `<data>/<agent>/inbox` with inotify. It handles the files already there first, oldest
first. Each person has a lane, a process of the watcher's: what they say, type and send, and the clear and the change of
model they ask for, go one after the other in it, in their order. Nobody waits for somebody else's: a transcription, or the
conversion of a picture (a minute at most), holds only its own sender. An admin's answers and saves, and the other
markers, are in no lane: done as they come. Its stdout is the session's prompt, and it prints only these lines:

```
MSG <id> FROM=<name> ROLE=<role> SPEAK=1|0 "<text>"   typed (a JSON string: never a raw newline)
MSG <id> FROM=<name> ROLE=<role> SPEAK=1|0 HEARD=1 "<text>"   spoken, and transcribed
IMG <id> FROM=<name> ROLE=<role> <absolute path> "<caption>"   an image, kept in <data>/<agent>/images/ (a HEIC
                                        as its JPEG)
FILE <id> FROM=<name> ROLE=<role> <absolute path> "<caption>"   any other file, kept in <data>/<agent>/files/
                                        under the server's name
SPEAKING <id> FROM=<name> ROLE=<role> SPEAK=1|0   that person is saying spoken message <id>, and goes on: its MSG
                                        follows. Nothing to answer
VOCE-WATCH-ERROR <what>                 something the session should know (a file kept as .bad-<name>, ...)
```

`FROM` and `ROLE` are the sender's, from its token (`voce-agent user`), `SPEAK` whether the sender wants the replies
spoken (the speaker button: with 0 nothing is synthesized for that person), `RE=<id>` (only on a reply) the message it
answers: `voce-say --show <id>` prints that one. `HEARD=1` says that the words are a transcription of what a microphone
took in: a word may be another one, and a voice in the room, or a television, another person's than `FROM`'s. A session
that acts on its messages may want to ask before something that cannot be undone. A name has no space, quote or `=`, so a
line splits at spaces up to the first `"`, and the JSON string runs to its end. A message written before users had
names has none of these fields, as the lines were before. IMG and FILE carry them too, before the path. For example:

```
MSG 3f2a91c0 FROM=alice ROLE=admin SPEAK=1 HEARD=1 "che tempo fa domani?"
MSG 5d10b7e4 FROM=alice ROLE=admin SPEAK=1 "e dopodomani?"
IMG 8b7e0d12 FROM=bob ROLE=publisher SPEAK=0 /srv/pavarotti/web/data/notes/images/20261205T210144243-8b7e0d12.png "guarda"
```

- A spoken message whose transcript is empty, or only whisper's stock phrases for noise and silence,
  produces no line. The page shows «non capito». The English ones and the subtitle credits («Thank you.»,
  «Bye-bye.», «Sottotitoli … Amara.org») go always. The Italian ones that are also real answers («Grazie.»,
  «Ciao.», «Ok.») go through only when the page heard a short clear phrase: 150 to 1500 ms voiced (300 to
  1500 over the gate without the filter). `stt.log` says `noise=true|kept|false speech= voiced=`.
- A failed transcription keeps the WAV as `.bad-*` in the inbox.
- What a person says is one message: one bubble on the page, one line to the session. The page cuts it into pieces;
  the server keeps them one message, `open`, and each piece comes to the inbox under its id. Each is transcribed as it
  comes, its words are added to the message on the page (`voce-say --heard`), and wait in
  `<data>/<agent>/held.jsonl` while that person still speaks (`speaking.json`, the server's: `api/speaking`) or
  another piece of theirs is in the inbox. Then `voce-say --said` tells the server the message went (what that person
  says next is another), and one `MSG` goes: the words joined, `RE` of the first piece that answers a message; none
  when nothing of it was understood. The watcher looks at what it holds after every file of the inbox, and at its
  start. The server puts a `<time>-<id>.quiet` file there whenever somebody stops speaking: the page said so, its
  event stream ended, or the server started with names left from before. So nothing stays held. A typed message, an
  image or a file of that person sends what is held first. `stt.log` says `said id= parts=` for each message, with
  `no words` when no line went.
- `SPEAKING`, with `--speaking` only (a session told what it is), goes once a message: when its first words are transcribed and they are held, because that person
  speaks on or more of theirs waits. A message that goes at once has none, and noise never makes one. It wakes the
  session, which answers nothing: with a `seen` command, the page shows 👀 on that message.
- Marker files in the inbox are handled here: `wake` (runs `bin/wake`), `clear` (SIGUSR1 to the agent's
  claude-watchdog), `model` (types `/model <name>` into the pane) and `settings` (an admin's page edits the session's
  `.claude/settings.local.json`: `bin/voce-settings apply`, see [permissions](permissions.md)) and `perm` (an admin's
  page answers a permission request: `bin/voce-perm answer`, see [permission requests](permission-requests.md)). Of
  these, only a failed clear prints a line.
- A `<time>-<req>-unstop.request` or `<time>-<req>-dialog.request` file is an admin's page asking claude-watchdog, the
  one thing that types into the session's pane: «Ripristina» after an Esc, or an option of a dialog open in the terminal.
  The watcher runs `claude-watchdog request --instance <the agent's watchdog> '{"kind":"unstop","by":"<name>"}'` (or
  `{"kind":"answer","dialog":"<id>","choice":<n>,"by":"<name>"}`) in the background, and posts its answer, `{ok, why}`,
  to the page (`voce-say --request-done`), never to stdout. Not from an admin, or older than 2 minutes: refused, the
  watchdog never asked. `VOCE_WATCHDOG` names another command. Not `.json` either, for the same reason as `.replay`.
- Each stdout line's message id (`-` for a line of no message) goes to `<data>/<agent>/handed.ids`, the last 1000 kept:
  after an Esc, claude-watchd holds a watch's newest lines, so the messages held are the last `held[$WATCHD]` of them.
- A `<time>-<id>.replay` file is a page's «ascolta» on reply `<id>`, never spoken: `voce-say --voice <id>` makes its
  voice in the background, one at a time, and posts it for that page, `stt.log` says how. Not a `.json`, which a watcher from before
  would hand to the session as a message: that one skips it, and the page hears that no watcher took it.
- The session's `.claude/settings.local.json` (`WATCHD_DIR`'s) goes to the server when it changes on disk, checked
  every second, and once a minute: `bin/voce-settings show`, for an admin's page only. So do the session's pending
  permission requests, from the agent's `perm` dir (`voce-agent perm`): `bin/voce-perm list`.
- `<data>/<agent>/stt.log` gets each transcription's time, audio length and where it ran. Never the words.

The session's state is collected from these places:

- **The transcript**: the newest `*.jsonl` in the Claude Code project directory of `WATCHD_DIR`, or in
  `VOCE_TRANSCRIPTS` (only its end is read). It gives the context fill, the model, and what the session does
  (its activity, below).
- **The tmux pane**: the pane running `claude` whose working directory is `WATCHD_DIR`. It gives busy,
  which wins over the transcript's, plus since when and the spinner's text.
- **The subagents**: Claude Code's `subagents/agent-*.jsonl` of the last 4 hours with their `.meta.json`: shown while
  written in the last 15 minutes, or while they wait on background work; finished ones for 10 minutes; each with
  its activity (its turn ended: `wait`; its hand-back: finished). The state has as many as fit in the 16 KB that the
  server takes, the finished ones after the others, and counts the rest (`cut`: at work, waiting, finished).
- **A workflow's agents** (the Workflow tool): `subagents/workflows/<run id>/agent-*.jsonl`, read the same way, each with
  the run it belongs to (`flow`) and its `phase`; `flows` gives each run's name (its script's file name) and how many of
  its agents ended, from the run's `journal.jsonl`: their meta never says so. One cut off with its run is not shown.
  How many wait in the workflow's queue is not known: Claude Code keeps that in memory only.
  A run outlives a `/clear`: its agents write on in a new `.jsonl` under the new session, their `.meta.json`, the
  journal and the script stay under the old one, so each is looked for by its id in every session of the project.
- **The activity**, the session's and each subagent's alike, one path in the watcher (`activity`), the server
  (`activity_ok`) and the page (`actLines`): from the end of its transcript, whether it works and its last tool
  call, the tool, when it was made (`tat`) and `run` while no result for it came yet; the page shows it as the last
  one, with its time, unless it still runs. From the whole transcript, through grep (~50 ms for 11 MB), the
  background work it waits on, `bg` counting it and `waits` naming the oldest three: the description of the call
  that started each, else its message's summary, else its command. A start is a tool result that begins with the
  harness's own words (a command run in or moved to the background, a Monitor started, a background agent launched
  or resumed); an end is that task's `<task-notification>` (completed, failed, killed or stopped), a TaskStop, or a
  subagent's hand-back (it ends them all). A message that resumes a subagent's own parent starts nothing: the
  parent's end never reaches it. Not known: work started before a `/clear` (another transcript), anything started
  with `&` or `nohup`.
- **The budget**, for an agent with `voce-agent budget <id> on`: `VOCE_BUDGET`'s output, every 5 minutes.
  The subscription is the account's, the same for every agent. claude-tgbot's `usage.py <consumer dir>`
  reads that bridge's own samples: no second reader of the OAuth token, no extra call to the usage
  endpoint. It has the week and, on a plan with one, the 5-hour session, each with the points of its chart.
- **The watches and the schedule**: claude-watchd's state file, `WATCHD_STATE`, read again whenever claude-watchd
  renames a new one into place. Each watch's name, state (up, restarting, dead) and since when, the lines it handed on
  and when the last came; each scheduled task, soonest first, with its id, label, at or cron, zone, next time and the
  first line of its prompt cut at 200 characters. That part of the state stays under 8 KB: the tasks that come last
  are left out (`more` counts them). Nothing of what the watches print is in the file.
- **Stopped with Esc**: from the same file. After an Esc the engine refuses every prompt that is not a person's until
  someone types in the terminal, and claude-watchd holds the watches' lines: its `problems.submit` reads `refused: the
  session was stopped …` and its `held` counts the lines by watch. While so, the state has `stopped {held, since,
  ids}`: the lines held by watch, since when (the file's time when the watcher first read it so), and the messages of
  this page among them (`handed.ids`). The page shows the banner and those messages as «in attesa».

The state is posted when it changes, and once a minute anyway. Nothing else of the transcript leaves the
host. Without a transcript directory there is no status. The pane is found only through `WATCHD_DIR`, and
without it there is no model switch.

## `bin/voce-say`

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
voce-say --heard <id> < text                   (the watcher) the transcript of a piece of spoken message <id>
voce-say --said <id>                           (the watcher) spoken message <id> went to the session, or nothing of it
                                               was understood
voce-say --seen < lines                        a watch's `seen` command in claude-watchd: the lines the session just
                                               read → «letto» on the page for MSG / IMG / FILE, 👀 for SPEAKING:
                                               `seen ids=<n> speaking=<n> pages=<n>`
voce-say --voice <id>                          (the watcher) «ascolta» on a reply never spoken: synthesized now, with the
                                               voices it was sent with, for the page waiting only
voce-say --state < json, --model-done < json   (the watcher) the session's state, how a model switch went
voce-say --settings < json, --settings-done < json   (the watcher) the session's settings file, how a save went
voce-say --perms < json, --perm-answer < json        (the watcher) the permission requests, how an answer went
voce-say --dialog < json                       a dialog open in the session's terminal, claude-watchdog's `dialog` event
                                               ({id, title, lines, options: [{n, label}]}): an admin's card and a push
voce-say --dialog-gone <id>                    claude-watchdog's `dialog-gone`: that card goes
voce-say --request-done < json                 (the watcher) {req, ok, why?}: claude-watchdog's answer to a page's request
```

No `sent` line means the reply did not go out, and the exit status is non-zero. A failed voice leaves the
text shown and exits 0, because the reply did go out. Network errors and 5xx answers are retried for about
20 seconds, and a 4xx answer is final. A reply without `--re` answers every pending message.

## `bin/voce-settings`

```
voce-settings show --dir <project> --data <agent data>    the file as the page shows it: path, exists, hash, size,
                                                          mtime_ns, text, backups, problem
voce-settings apply --dir <project> --data <agent data> --by <name> < {"base": <hash>|"none", "text"|"restore": …}
                                                          writes it: {ok, hash, backup, unchanged} or {ok: false,
                                                          error: conflict|invalid|…, problems?, hash?}
voce-settings check < text                                the problems of a settings text, one per line
```

Only `<project>/.claude/settings.local.json`, never through a link; only if the file on disk is still `base`; the
replaced one kept in `<agent data>/settings/` (the newest 20); a line in `<agent data>/settings.log` (counts and key
names, never a rule). The rules are checked with claude-tgbot's `ccrules.py` (`VOCE_TGBOT`), the one grammar; without
it `check` exits non-zero and `apply` writes nothing, saying why. See [permissions](permissions.md).

## `bin/voce-perm`

```
voce-perm list --dir <consumer>                           the requests a hook waits on, and how the last ones ended
voce-perm answer --dir <consumer> --data <agent data> --by <name> < {"id", "choice", "rules"?}
                                                          writes <consumer>/perm/<id>.answer as the Telegram bridge
                                                          does (plus via and rules): {ok} or {ok: false, error}
```

Only `<id>.answer`, only for a request that a hook still holds (`flock`), the first answer standing; only a no to one that
`list` cannot show whole (`more`: the characters left out); edited rules checked with Claude Code's grammar;
a line in `<agent data>/perms.log`. See [permission requests](permission-requests.md).

## The server

`web/server.py` uses only the Python standard library, except for Web Push (`http_ece`, `cryptography`,
`py_vapid`, all in the image). It moves files and text and never touches audio. Its header lists every
endpoint. Everything of an agent is under `/a/<id>/` on the server, and `/` redirects to the first agent.

- **Auth.** Every request must come from a private address, or from 100.64.0.0/10 (carrier-grade NAT,
  which some VPNs hand out; not routed on the Internet either).
  - The page's link `/a/<id>/?t=<token>` carries a user's token. If that user opens agent `<id>`, the server
    sets a cookie `voce_<id>` with `Path=/a/<id>/`, and for a user of several agents a cookie `voce` with
    `Path=/a/`, which the page's requests to its other agents carry. In a browser that has the cookie of another person,
    or of the same one with another role, the link first asks whose the browser is to be: a message is its cookie's. (Not
    when a page of another site has the link: the browser then sends no cookie along, and there is nothing to compare.)
  - Every page route under `/a/<id>/` (history, events, sending, speaking, files, voices, push, clear, model, read, trace)
    wants one of those cookies, of a user whose list has `<id>`, on every request. A token of a user who
    does not open an agent gets 401 there, under any cookie name; its history lists only its own agents.
  - A POST, or an event stream, asked for by a page of another origin gets 403, whatever cookie comes with it: the
    `Origin` that the browser writes must be the address the page is served at. `SameSite=Strict` alone lets through
    another port of the same host, and other names of the same domain. A program sends no `Origin`.
  - What is already open ends with the link: when `agents.json` changes, the event stream of a page whose user was
    revoked, or has another role, name or list of agents, is closed within seconds (the page asks again, and gets what
    it may see now, or 401); a push subscription is dropped when the link that posted it no longer opens the agent.
  - `api/settings` (the session's `.claude/settings.local.json`, read and saved), `api/rules` (Claude Code's verdict on
    rules, from claude-tgbot's `ccrules.py`, mounted read-only: 503 without it), `api/perms`, `api/perm` (its
    permission requests), `api/unstop` («Ripristina») and `api/dialog-answer` (a dialog's option) want, on top of that,
    the user's role to be `admin`: 403 for anyone else. Their events (`settings`, `settings-done`, `perms`, `perm-done`,
    `perm-answer`, `dialogs`, `request-done`) go only to admins' event streams, a request's or a dialog's push only to
    admins' devices, their counts in `peer` and `agents` only to admins' pages. The stop (the state's `stopped`) is
    everyone's: its push goes to the agent's people as a reply does.
  - The reply side (`api/reply`, `api/reply-file`, `api/voice/<id>`, `api/heard`, `api/said`, `api/seen`, `api/state`,
    `api/model-done`, `api/settings-file`, `api/settings-done`, `api/perms`, `api/perm-answer`, `api/replay-failed`,
    `api/dialog`, `api/dialog-gone`, `api/request-done`) needs
    `Authorization: Bearer <VOCE_REPLY_TOKEN>`,
    from an address in `VOCE_REPLY_FROM`.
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
  1 MB at a time: never whole in memory. Of each person, at most 16 open pages and 8 push subscriptions per
  agent: one more ends their oldest, and nobody else's. A person's messages that the watcher has not taken yet are at
  most 100 per agent (429, and the page says so). No file is taken that leaves less than 5 GB free on the data's disk
  (507): the server never removes files, see [the data](#the-data-directory).

### The data directory

```
agents.json        {agents: [{id, title, watchdog?, models?, budget?}], users: [{id, token_sha256, agents, name,
                   role, icon?}]}, written by voce-agent
vapid.pem          the Web Push key
icons/             users' own Home-screen icons, <hash>-180/192/512.png (voce-agent user icon), kept
read.json          {name: {agent: time}}: the newest reply of each agent each person has seen (api/read, the unread dot)
<agent>/
  history.json     the messages, which a reloaded page shows and voce-say --pending reads. Each person has a part of
                   their own: of their messages and the replies to them the last VOCE_HISTORY, and as many again of
                   their messages that no reply answered yet; the replies to nobody have one too. So nobody's
                   messages push somebody else's out, nor one's own talk a question that waits. A message read by the
                   session has `seen`, the time; a spoken one is `open` until the watcher handed it on, and has
                   `noticed`, the time, once the session read its SPEAKING line
  inbox/           messages and markers waiting for voce-watch, written atomically (renamed into place)
  speaking.json    the names of the people who speak now (api/speaking), for voce-watch; [] when the server starts
  held.jsonl       voce-watch's: the pieces of spoken messages transcribed and not handed to the session yet
  voice/           each reply's MP3, spoken live or made for «ascolta», removed when the reply leaves the history
  images/ files/   everything sent either way, kept
  push.json        push subscriptions, one per device, each with its owner (the person whose link posted it) and `link`
                   (the hash of that link's token): dropped when the link no longer opens the agent. Only addresses of
                   the browsers' push services are taken (PUSH_HOSTS in server.py), and none is followed elsewhere
  speak.json       each person's choice: this agent's replies spoken or not
  notify.json      each person's choice: this agent's replies as notifications or not (the bell)
  stt.log          voce-watch's log
  settings/        the versions of the session's settings.local.json replaced by saves from the page (the newest 20)
  settings.log     one line per such save: who, when, counts of rules added and removed, key names
  perms.log        one line per permission request answered from the page: who, when, the tool, the choice, the rules
  dialogs.json     the dialogs open in the session's terminal, as claude-watchdog reported them, until they go
  handed.ids       voce-watch's: each line it handed the session, its message's id or -, the last 1000
  avatar.jpg, icon-*.png   the Home-screen icon
```

The server writes each of its files whole, on the disk before it takes the old one's name. One that it finds broken at
its start all the same is set aside as `<name>.broken-<time>`, said in its log, and it starts without what was in it.

Files, images, the logs and the messages set aside (`inbox/.bad-*`) are never removed: only a person knows when they are
no longer wanted. All of them may be removed by hand at any time, with the server and the watcher running: a message
whose file is gone stays, and its file answers 404. What each agent takes: `du -sh <data>/*/files <data>/*/images`.
