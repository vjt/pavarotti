# Features

- **voce**, a spoken conversation from a phone: «parla» (talk) opens the microphone once and keeps it
  open; a voice activity detector in the page cuts it into utterances, each one is transcribed on the host,
  what was said goes to the session as one message once the person stops speaking, and the reply is shown,
  synthesized on the host and played by the page. What you say is one bubble: it says while it goes out, when
  the host has it all, when the session knows you speak and when it has read it; «…» while it works on the answer.
- **Barge-in**: talking over a reply stops it, and what you said is sent as usual.
- **One page per agent** (a Claude Code session), each with its own history, inbox and icon; **users** whose
  link opens a set of agents, switched in place with a tap on the name (one Home-screen app for all of them),
  with an unread dot for the others, the same on every device of a person. The server enforces each user's list on
  every request. A user is a person, with a name and a role: the session knows who said what, and the others'
  messages show their name.
- **Typing and files both ways**: a multi-line text box; images and any other file from the phone (photo
  library, camera, files, paste), and files from the session back to the phone. Links in any message; audio files
  and links play in a player bar over the buttons, videos in native players; pictures full screen, zoomable, browsable.
- **The session's status** in the header, one row: context size in tokens, ✨ while it or its subagents work (💤 when
  idle), the microphone's state as a glyph, and a panel
  with what it is doing, its subagents and the subscription's budget. In the agents list, its model, switched from a
  list, and ↺ to clear any agent's context.
- **The session's permissions**, for admins: its `.claude/settings.local.json` read and edited from the page (the
  rules by list, a builder that checks them with Claude Code's own grammar, the whole file as JSON), saved by the host
  only over the version read, the replaced one kept and one tap away. [More](permissions.md).
- **Permission requests**, for admins: what a session asks through claude-tgbot's hooks, as a card on the page (the
  command, path or address; the rule «always» would store, editable and checked) with yes / always / no, a second
  answerer beside Telegram, pushed when no page is open, and how each ended. [More](permission-requests.md).
- **An Esc is not the end of the conversation**: a session stopped with Esc holds what is said to it, and the page says
  so (a banner, the messages «in attesa», a push), until someone types in its terminal or an admin taps «Ripristina»,
  which has claude-watchdog type a line there. **The terminal's own dialogs** (folder trust, MCP servers, …), from
  claude-watchdog, as cards for admins, answered with a tap.
- **Web Push** of a reply to the phones of each person who has no page open, on any agent, and a bell per agent
  to silence its notifications; the count of unread replies as the app icon's badge.
- **Noise suppression** (RNNoise, in the page) before the detector, wherever the browser can run it.
- **Speech recognition** with whisper.cpp: one language, `auto`, or a list such as `it,en`, with a
  fallback to the first when whisper detects another one. Whisper's stock phrases for noise and silence are
  dropped, not handed to the session.
- **A faster machine**, such as a box with a Vulkan GPU, is used over ssh when it is up, and powered on
  with Wake-on-LAN when it is needed. Otherwise everything runs locally (a Raspberry Pi 5 is enough).
- **Telegram**: transcribe a voice note by its `file_id`, send an OGG/Opus as a voice note, and a Claude
  Code skill for bots.
