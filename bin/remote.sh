# remote.sh — sourced by bin/stt: the remote attempt.
# remote <cmd>: runs VOICE_REMOTE_DIR/bin/<cmd> - on VOICE_REMOTE, with STT_LANG, STT_MODEL and TTS_VOICE passed along, stdin and stdout passed through; fails (and the
# caller does it locally) when VOICE_REMOTE is unset, the host takes no TCP connection on port 22 within 0.2 s or the run fails.
# Output is held until the remote run succeeds, so a failure halfway never leaves half a result behind.
remote() {
  [ -n "${VOICE_REMOTE:-}" ] || return 1
  # On a LAN a host that does not take a TCP connection in 0.2 s is down; ssh's ConnectTimeout counts whole seconds.
  timeout 0.2 bash -c "</dev/tcp/${VOICE_REMOTE#*@}/22" 2>/dev/null || return 1
  local out; out=$(mktemp)
  if ssh -o ConnectTimeout=1 -o BatchMode=yes "$VOICE_REMOTE" "env ${STT_LANG:+STT_LANG=$STT_LANG} ${STT_MODEL:+STT_MODEL=$STT_MODEL} ${TTS_VOICE:+TTS_VOICE=$TTS_VOICE} ${VOICE_REMOTE_DIR:?}/bin/$1 -" > "$out" 2>/dev/null
  then cat "$out"; rm -f "$out"; return 0; fi
  rm -f "$out"; return 1
}
