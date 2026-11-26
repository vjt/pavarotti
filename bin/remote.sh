# remote.sh — sourced by bin/stt: the remote attempt.
# remote <cmd>: runs VOICE_REMOTE_DIR/bin/<cmd> - on VOICE_REMOTE, stdin and stdout passed through; fails (and the
# caller does it locally) when VOICE_REMOTE is unset, the host does not answer in 2 s or the run fails.
# Output is held until the remote run succeeds, so a failure halfway never leaves half a result behind.
remote() {
  [ -n "${VOICE_REMOTE:-}" ] || return 1
  local out; out=$(mktemp)
  if ssh -o ConnectTimeout=2 -o BatchMode=yes "$VOICE_REMOTE" "${VOICE_REMOTE_DIR:?}/bin/$1 -" > "$out" 2>/dev/null
  then cat "$out"; rm -f "$out"; return 0; fi
  rm -f "$out"; return 1
}
