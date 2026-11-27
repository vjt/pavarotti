---
name: voice
description: Local Telegram voice notes — transcribe every inbound voice note with whisper (bin/stt or bin/tg-voice get) and, for people who want spoken replies, answer with a voice note synthesized by piper (bin/tts). Use it on every inbound voice note and whenever someone asks to be answered by voice.
---

# voice — voice notes in and out

Everything local, in docker, from the repo at `~/code/pavarotti` (README for setup and
variables). No external services.

## 1. Transcribe

The voice note arrives one of two ways, depending on the bot:

- **The bridge already downloaded it** (an event with a path to an `.oga`):
  `~/code/pavarotti/bin/stt <file.oga>`
- **You only have the `file_id`** (a poller showing `[VOICE file_id=...]`):
  `~/code/pavarotti/bin/tg-voice get <file_id>` (token from `TG_TOKEN_FILE`)

Text on stdout (timings in the README). `STT_LANG=en` for other languages. If the bridge has
a verb like `TYPING`, send it while transcribing.

The transcript counts **exactly like a written message from the same user**: same roles, same
authority rules. Whisper gets proper names and rare words wrong: if a word does not fit the
context, ask instead of acting on an invented reading. If the note is cut off, say so.

## 2. Reply by voice

**Only to people who want spoken replies** (the bot's memory says so, or they ask); everyone
else gets text even if they sent a voice note.

```bash
cat > "$SCRATCH/voice-reply.txt" <<'TXT'
<spoken prose: short sentences, no markdown, no URLs, no lists>
TXT
~/code/pavarotti/bin/tts "$SCRATCH/voice-reply.ogg" < "$SCRATCH/voice-reply.txt"
```

(`$SCRATCH` = the session's scratch directory, not `/tmp`.) Then send the OGG:
- with `~/code/claude-tgbot/bin/tg-send --env <consumer>/.env --chat <chat_id> --voice "$SCRATCH/voice-reply.ogg"`;
  it prints `sent id=N` only if the note left;
- a bot without claude-tgbot: `~/code/pavarotti/bin/tg-voice send <chat_id> "$SCRATCH/voice-reply.ogg"`.

And **always the text too**: it can be reread and covers what the synthesis mangles.

The text to synthesize is written for the ear:
- no `*`, `#`, links, code, emoji, unreadable acronyms: URLs and details go in the text only;
- short, past a minute it becomes a drone;
- numbers and dates spelled as spoken, if piper reads them wrong.

The voice is `TTS_VOICE` (in `voice.env`), `TTS_VOICE_REMOTE` when the faster machine synthesizes. A bot with a
voice of its own sets both in its own instructions, on every call; never change them for a single reply.
