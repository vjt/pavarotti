# pavarotti

![pavarotti: talk to your agents](assets/cover.jpg)

Talk to your Claude Code sessions out loud from a phone: one installable web page per session listens,
the host transcribes, the session answers, and the answer is spoken back. It also gives Telegram bots
voice notes, which is how it started. Speech recognition (whisper.cpp) and synthesis (piper) run in
docker on your own machines.

<p align="center"><a href="https://sindro.me/t/pavarotti/demo.mp4"><img src="assets/demo.jpg" width="270" alt="Demo video, 39 seconds: a spoken conversation with a session on an iPhone, the answer read back aloud. Tap to play"></a><br>Demo, 39 s: tap to play</p>

<table>
<tr>
<td align="center" valign="top" width="33%"><img src="assets/conversation.jpg" width="240" alt="The voce page on an iPhone, on air: the header with the context and budget bars and the session's state, the conversation, the level bar, the lit ON AIR button between the speaker and the microphone, and the text box"><br>On air</td>
<td align="center" valign="top" width="33%"><img src="assets/typing.jpg" width="240" alt="The same page in pausa, the microphone muted, the keyboard up: a picture sent with its caption, the agent's reply, the header still in place"><br>Typing, in pausa</td>
<td align="center" valign="top" width="33%"><img src="assets/video-message.jpg" width="240" alt="A video sent from the phone, playing inline in its bubble with the native controls, its caption under it"><br>A video in the conversation</td>
</tr>
<tr>
<td align="center" valign="top"><img src="assets/panel.jpg" width="240" alt="The header and the panel a tap on the bar opens: the session waiting on background jobs, the context and the model, the subagents at work, waiting or finished, the week's budget drawn against its line, the reset, today's spend"><br>The session's status and budget</td>
<td align="center" valign="top"><img src="assets/watches.jpg" width="240" alt="The panel a tap on the watches and tasks counters opens, on its «osservati» tab: each watch of the session with its state, since when, and the lines it handed on"><br>Watches and scheduled tasks</td>
<td align="center" valign="top"><img src="assets/agents.jpg" width="240" alt="The agents list a tap on the name opens: each agent with its avatar, its state (working, waiting on background work, idle) and its notification bell, one of them silenced"><br>Several agents, one app</td>
</tr>
</table>

## Features

- **Talk**: «ON AIR» keeps the microphone open; each sentence is transcribed on the host and handed to the
  session, and the reply is spoken back. Talk over a reply to stop it.
- **Several agents in one app**: one page per Claude Code session, switched with a tap. Each person gets a
  link to their own agents, with a name and a role.
- **Typing, pictures and files** both ways; links, audio and video play in the page.
- **The session at a glance**: context, model, working or idle, subagents and background work, watches and
  scheduled tasks, the subscription's budget. Switch the model or clear the context from the phone.
- **The session's permissions**, for admins: its `.claude/settings.local.json` edited from the page, rule by rule or
  as JSON, checked as Claude Code checks it, written by the host, the previous version kept. [How](docs/permissions.md).
- **Permission requests**, for admins: the session's Claude Code permission requests (through claude-tgbot's hooks)
  as cards to answer yes, always or no, the rule editable, beside Telegram, with a notification. [How](docs/permission-requests.md).
- **Web Push** for replies while the app is closed, and an unread badge on its icon.
- **Your own machines**: whisper.cpp and piper in docker; a Raspberry Pi 5 is enough, and a GPU box is used
  over ssh when it is up, woken on LAN when needed.
- **Telegram**: voice notes for bots.

## Documentation

- [Setup from zero](docs/setup.md): speech, the optional faster machine, the server, the host side, the phone.
- [Configuration](docs/configuration.md): `voice.env`, `web/.env`, the host side, agents, users and roles.
- [The page](docs/page.md): every control and label (the labels are Italian), listening, mute, replies,
  files, media, agents, the header, push.
- [How it works](docs/how-it-works.md): the path of a message, and why the host does the speech.
- [Reference](docs/reference.md): `bin/stt`, `bin/tts`, `bin/tg-voice`, `bin/voce-watch`, `bin/voce-say`, the
  server.
- [Features](docs/features.md): the full list.

The defaults are Italian (whisper's language, the piper voice, the page's labels): see
[Configuration](docs/configuration.md) to change the first two, and [The page](docs/page.md) for a glossary of
the labels.
