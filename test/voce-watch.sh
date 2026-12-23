#!/usr/bin/env bash
# What the session and its subagents do, in the session's state: run voce-watch on the fixture transcripts in
# voce-watch/project (fake content, the layout of a Claude Code project dir) with a fake voce-say that keeps the state
# it is given, and check which subagents show as working, waiting or done, and that the session and each subagent
# give their last call and what they wait on alike; and that the server takes that state (web/server.py's state_ok).
# No network, no tmux, no watchd; needs jq, inotifywait and python3.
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
# s0: the session before a /clear; its workflow's agents went on in s1, their transcripts there the newer ones
touch "$T"/project/s1/subagents/workflows/wf_00000000-002/agent-*.jsonl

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
  else fail=$((fail + 1)); echo "FAIL $1"; jq -c '{tool, tat, run, bg, waits, busy, subs, done, flows}' "$T/state.json"; fi
}
sub() { printf '(.subs // [] | map(select(.desc == "%s")) | first)' "$1"; }
check "handed back with a Monitor left open: done, not working" \
  "$(sub "handed back, its Monitor left open") == null and any(.done[]; .desc == \"handed back, its Monitor left open\")"
check "handed back, the meta not yet finished: done" \
  "$(sub "handed back, the meta not yet finished") == null and any(.done[]; .desc == \"handed back, the meta not yet finished\")"
check "resumed after its hand-back: working, waits on nothing it started before" \
  "$(sub "resumed after its hand-back, working") | . != null and .wait == null and .bg == null"
check "its last tool done: named with when it was called, not running" \
  "$(sub "resumed after its hand-back, working") | .tool == \"Bash\" and .tat == 1767261785 and .run == null"
check "no hand-back, its turn ended, a command in the background: waiting on it, by its command" \
  "$(sub "waiting on its command") | .wait == true and .bg == 1 and .waits == [\"make report\"]"
check "resumed after its hand-back, turn ended: waits only on what it started since" \
  "$(sub "resumed, waiting on what it started since") | .wait == true and .bg == 1 and .waits == [\"make release\"]"
check "its last call a message to main: a past call; waits on its command, by its description" \
  "$(sub "waiting, its last call a message to main") | .tool == \"SendMessage\" and .tat == 1767262100 and .run == null
   and .wait == true and .bg == 1 and .waits == [\"Generate the song, then score it\"]"
check "a message that resumes its parent is no background work, one that resumes its child is" \
  "$(sub "messaged its parent and its child, a command running") | .bg == 1 and .waits == [\"Rerun the dark shots\"]"
check "its last tool still running (no result yet): running, since when it was called" \
  "$(sub "messaged its parent and its child, a command running") | .tool == \"Bash\" and .run == true and .tat == 1767262160
   and .wait == null"
check "a workflow's agent at work: shown, with its workflow and its phase" \
  "$(sub "find:nginx") | .flow == \"wf_00000000-001\" and .phase == \"Find\" and .model == \"fable\" and .run == true and .wait == null"
check "a workflow's agent with its result in the journal: done, in its workflow" \
  "$(sub "find:mail") == null and any(.done[]; .desc == \"find:mail\" and .flow == \"wf_00000000-001\")"
check "a workflow's agent interrupted, no result: neither at work nor done" \
  "$(sub "find:cron") == null and all(.done[]; .desc != \"find:cron\")"
check "the workflow: its name, how many of its agents ended" \
  '.flows | map(select(.id == "wf_00000000-001")) == [{id: "wf_00000000-001", name: "log-sweep", ended: 1}]'
check "a workflow's agent that went on after a /clear: shown, since it began, with what it does now" \
  "$(sub "find:smart") | .flow == \"wf_00000000-002\" and .phase == \"Find\" and .tool == \"Read\" and .start == 1767264000"
check "a workflow's agent that ended after a /clear: done, in its workflow" \
  "$(sub "find:raid") == null and any(.done[]; .desc == \"find:raid\" and .flow == \"wf_00000000-002\")"
check "a workflow that went on after a /clear: once, its name, how many of its agents ended" \
  '.flows | map(select(.id == "wf_00000000-002")) == [{id: "wf_00000000-002", name: "disk-sweep", ended: 1}]'
check "a plain subagent names no workflow" "$(sub "waiting on its command") | has(\"flow\") | not"
check "the session: its last call a past one, with when it was made; waiting on its command, by its description, and on its workflow, by name" \
  '.tool == "Read" and .tat == 1767261603 and .run == null and .busy == false and .bg == 2 and .waits == ["Build the image", "log-sweep"]'
check "the session and a subagent: the same fields of what they do" \
  "([.tool, .tat, .run, .bg, .waits] | map(type)) == ($(sub "waiting, its last call a message to main") | [.tool, .tat, .run, .bg, .waits] | map(type))"
server_takes() {  # <name>: web/server.py takes the state posted, every key of it
  if python3 -I -B -c 'import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("server", sys.argv[1]); m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
st = json.load(open(sys.argv[2]))
sys.exit(0 if m.state_ok({k: st[k] for k in m.STATE_KEYS if k in st}) and set(st) <= set(m.STATE_KEYS) else 1)' \
    "$HERE/../web/server.py" "$T/state.json"; then pass=$((pass + 1)); echo "ok   $1"
  else fail=$((fail + 1)); echo "FAIL $1"; fi
}
server_takes "the server takes it whole: every key kept, checked"
check "there is room for all: none cut" 'has("cut") | not'

# more subagents than the server takes in one state: 60 at work with the longest words, 30 waiting on a command
was=$(jq -c '[(.subs | map(select(.wait | not)) | length), (.subs | map(select(.wait)) | length), (.done | length)]' "$T/state.json")
subs="$T/project/s1/subagents"
for ((i = 0; i < 90; i++)); do
  id=$(printf 'agent-b%015d' "$i") from=$((i < 60 ? 2 : 3))
  jq -c --arg d "$(printf '%03d %s' "$i" "$(printf 'è%.0s' {1..110})")" '.description = $d' "$subs/agent-a000000000000000$from.meta.json" > "$subs/$id.meta.json"
  cp "$subs/agent-a000000000000000$from.jsonl" "$subs/.$id" && mv "$subs/.$id" "$subs/$id.jsonl"
done
all() { jq -e --argjson was "$was" '([(.subs | map(select(.wait | not)) | length), (.subs | map(select(.wait)) | length), (.done | length)] as $s
  | [$s[0] + (.cut.subs // 0), $s[1] + (.cut.wait // 0), $s[2] + (.cut.done // 0)]) == [$was[0] + 60, $was[1] + 30, $was[2]]' "$T/state.json" >/dev/null; }
for ((i = 0; i < 600; i++)); do all && break; sleep 0.1; done
check "many more subagents than fit: a part of them, and each of the others counted" \
  '(.subs | length) >= 20 and .cut.subs > 0 and .cut.wait > 0'
if all; then pass=$((pass + 1)); echo "ok   … at work, waiting and finished: the right numbers"
else fail=$((fail + 1)); echo "FAIL … at work, waiting and finished: the right numbers"; jq -c '[$was, (.subs | length), (.done | length), .cut]' --arg was "$was" "$T/state.json"; fi
server_takes "… and the server takes that too"
echo "$pass passed, $fail failed"
(( fail == 0 ))
