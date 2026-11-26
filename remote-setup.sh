#!/bin/bash
# remote-setup.sh <user@host> <dir> [docker] — install pavarotti on the faster machine VOICE_REMOTE points at.
# Copies the tracked code, the whisper model and every voice in piper-voices/ (the fine-tuned ones exist only here),
# writes the remote's voice.env (DOCKER, STT_THREADS = its cores / 2, TTS_VOICE = this machine's), and runs
# setup.sh there, which builds the images for its own architecture. Idempotent: rerun after any change here.
# Then set VOICE_REMOTE and VOICE_REMOTE_DIR in this machine's voice.env.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
[ -f voice.env ] && . ./voice.env
host=${1:?user@host} dir=${2:?remote dir} docker=${3:-docker}
git ls-files | grep -v '^\.gitignore$' | rsync -a --files-from=- . "$host:$dir/"
rsync -a "models/ggml-${STT_MODEL:-small}.bin" "$host:$dir/models/"
rsync -a piper-voices/ "$host:$dir/piper-voices/"
ssh "$host" "cat > '$dir/voice.env'" <<EOF
# voice.env — written by remote-setup.sh: this machine serves VOICE_REMOTE for another one, never a remote itself.
DOCKER=$docker
STT_THREADS=\${STT_THREADS:-$(( $(ssh "$host" nproc) / 2 ))}
TTS_VOICE=\${TTS_VOICE:-${TTS_VOICE:-it_IT-paola-medium}}
EOF
ssh "$host" "cd '$dir' && DOCKER='$docker' ./setup.sh"
