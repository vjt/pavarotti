# How it works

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
   become prompts. It transcribes the WAV with `bin/stt`, sends the transcript to the page, removes the
   files, and prints one line `MSG <id> "<text>"`. The page tells the server while it hears its person
   speak, and the line waits until then: what was said in several utterances is one message, one bubble on
   the page and one line. While it waits, a line `SPEAKING <id>` tells the session that person speaks. Typed
   text, images and files arrive the same way, as `MSG`, `IMG` and `FILE` lines.
3. The session answers with `bin/voce-say --agent <agent> --re <id>`. The text reaches the page at once.
   Then `bin/tts` synthesizes it, `voce-say` posts the audio, and the page plays it through the same
   AudioContext that records. A single audio session records and plays, and the page knows exactly when
   the reply ends.
4. Every 3 s, `voce-watch` reads the end of the session's transcript and its tmux pane, and posts the
   session's state (context size, model, busy, subagents, budget) to the page when it changes.
5. When the session reads the lines, claude-watchd runs the watch's `seen` command, `voce-say --seen`: the
   page says «letto» on those messages, and shows «…» in a bubble of the agent's while it works on the answer;
   👀 on a message still being said, once the session read its `SPEAKING` line.


## Measured, and why the host does the speech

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
