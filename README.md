# pavarotti — local voice notes for Telegram bots

Speech-to-text (whisper.cpp) and text-to-speech (piper) in docker, all on the machine: no
external services, and no third-party code on the host. Built for a Raspberry Pi 5: half a
minute of voice note transcribes in 10-15 s with the small model, a reply synthesizes in ~5 s.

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

`skill/SKILL.md` is the Claude Code skill: link it into `.claude/skills/voice/` of the bot's
project.

`setup.sh` also creates a stopped container per image (`voice-whisper-pin`, `voice-piper-pin`)
so that `docker image prune -a` leaves the images alone. If they go anyway, `./setup.sh`
rebuilds them; models and voices already downloaded stay.
