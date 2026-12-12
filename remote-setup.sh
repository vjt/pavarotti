#!/bin/bash
# remote-setup.sh <user@host> <dir> [docker] [vulkan] — install pavarotti on the faster machine VOICE_REMOTE points at.
# `vulkan`: the remote has a Vulkan GPU (Mesa RADV), and its whisper runs there with large-v3-turbo.
# Copies the tracked code, the whisper model and every voice in piper-voices/ (the fine-tuned ones exist only here),
# writes the remote's voice.env (DOCKER, STT_THREADS = its cores / 2, TTS_VOICE = this machine's), and runs
# setup.sh there, which builds the images for its own architecture. Idempotent: rerun after any change here.
# Then set VOICE_REMOTE and VOICE_REMOTE_DIR in this machine's voice.env.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
[ -f voice.env ] && . ./voice.env
host=${1:?user@host} dir=${2:?remote dir} docker=${3:-docker} gpu=${4:-}
git ls-files | grep -v '^\.gitignore$' | rsync -a --files-from=- . "$host:$dir/"
rsync -a "models/ggml-${STT_MODEL:-small}.bin" "$host:$dir/models/"
rsync -a piper-voices/ "$host:$dir/piper-voices/"
ssh "$host" "cat > '$dir/voice.env'" <<EOF
# voice.env — written by remote-setup.sh: this machine serves VOICE_REMOTE for another one, never a remote itself.
DOCKER=$docker
STT_THREADS=\${STT_THREADS:-$(( $(ssh "$host" nproc) / 2 ))}
TTS_VOICE=\${TTS_VOICE:-${TTS_VOICE:-it_IT-paola-medium}}
EOF
if [ "$gpu" = vulkan ]; then
  # On a Radeon 780M, 77 s of speech: 8.5 s with large-v3-turbo; on 8 idle cores 9.8 s with small, 32.9 s with turbo.
  ssh "$host" "cat >> '$dir/voice.env'" <<'EOF'
WHISPER_GPU=vulkan
STT_IMAGE=${STT_IMAGE:-voice-whisper-vulkan}
STT_DOCKER_ARGS=${STT_DOCKER_ARGS:---device /dev/dri}
STT_MODEL=${STT_MODEL:-large-v3-turbo}
EOF
  # STT_GPU_PCI in this machine's environment: the remote's GPU for whisper, when it has two (see bin/stt).
  [ -z "${STT_GPU_PCI:-}" ] || ssh "$host" "echo 'STT_GPU_PCI=\${STT_GPU_PCI:-$STT_GPU_PCI}' >> '$dir/voice.env'"
fi
ssh "$host" "cd '$dir' && DOCKER='$docker' ./setup.sh"
