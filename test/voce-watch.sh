#!/usr/bin/env bash
# voce-watch's subagents in the session's state: run it on the fixture transcripts in voce-watch/project (fake
# content, the layout of a Claude Code project dir) with a fake voce-say that keeps the state it is given, and check
# which subagents show as working, waiting or done. No network, no tmux, no watchd; needs jq and inotifywait.
# usage: test/voce-watch.sh [<voce-watch to test>]   (default bin/voce-watch next to this dir)
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
SRC=$(readlink -f "${1:-$HERE/../bin/voce-watch}")
T=$(mktemp -d)
W=
trap '[[ -n $W ]] && kill "$W" 2>/dev/null; wait 2>/dev/null; rm -rf "$T"' EXIT
mkdir -p "$T/bin" "$T/data"
cp "$SRC" "$T/bin/voce-watch"
cat > "$T/bin/voce-say" <<'EOF'
#!/usr/bin/env bash
# the state, as voce-watch posts it, into $VOCE_TEST_STATE; anything else read and dropped
for a; do [[ $a == --state ]] && { cat > "$VOCE_TEST_STATE.new" && mv "$VOCE_TEST_STATE.new" "$VOCE_TEST_STATE"; exit; }; done
cat >/dev/null
EOF
chmod +x "$T/bin/voce-watch" "$T/bin/voce-say"
cp -r "$HERE/voce-watch/project" "$T/project"  # written now: voce-watch reads the subagents of the last 4 hours

env -u WATCHD_DIR -u WATCHD_STATE VOCE_DATA_DIR="$T/data" VOCE_TRANSCRIPTS="$T/project" VOCE_ENV=/dev/null \
  VOCE_BUDGET= VOCE_TEST_STATE="$T/state.json" "$T/bin/voce-watch" test >"$T/stdout" 2>&1 &
W=$!
for ((i = 0; i < 100; i++)); do [[ -s $T/state.json ]] && break; sleep 0.1; done
if [[ ! -s $T/state.json ]]; then
  echo "FAIL no state posted"; cat "$T/stdout"; exit 1
fi

pass=0 fail=0
check() {  # <name> <jq filter over the state, true when it holds>
  if jq -e "$2" "$T/state.json" >/dev/null; then pass=$((pass + 1)); echo "ok   $1"
  else fail=$((fail + 1)); echo "FAIL $1"; jq -c '{subs, done}' "$T/state.json"; fi
}
sub() { printf '(.subs // [] | map(select(.desc == "%s")) | first)' "$1"; }
check "handed back with a Monitor left open: done, not working" \
  "$(sub "handed back, its Monitor left open") == null and any(.done[]; .desc == \"handed back, its Monitor left open\")"
check "handed back, the meta not yet finished: done" \
  "$(sub "handed back, the meta not yet finished") == null and any(.done[]; .desc == \"handed back, the meta not yet finished\")"
check "resumed after its hand-back: working, waits on nothing it started before" \
  "$(sub "resumed after its hand-back, working") | . != null and .wait == null and .bg == null"
check "no hand-back, its turn ended, a command in the background: waiting on it" \
  "$(sub "waiting on its command") | .wait == true and .bg == 1"
check "resumed after its hand-back, turn ended: waits only on what it started since" \
  "$(sub "resumed, waiting on what it started since") | .wait == true and .bg == 1"
check "the session itself waits on nothing" '.bg == null'
echo "$pass passed, $fail failed"
(( fail == 0 ))
