#!/usr/bin/env bash
# The host's small tools: a remote that stops answering is given up. A fake ssh in front of the real one; no network.
# usage: test/tools.sh [<pavarotti dir>]   (default: the one this file is in)
set -uo pipefail
R=$(readlink -f "${1:-$(dirname "$0")/..}")
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
mkdir -p "$T/bin" "$T/data"
pass=0 fail=0
check() { if [[ $2 == 0 ]]; then pass=$((pass + 1)); echo "ok   $1"; else fail=$((fail + 1)); echo "FAIL $1  ${3-}"; fi; }

cat > "$T/bin/ssh" <<'E'
#!/usr/bin/env bash
printf '%s\n' "$*" > "$TOOLS_T/ssh.args"
echo words
E
chmod +x "$T/bin/"*
export TOOLS_T=$T PATH=$T/bin:$PATH

out=$(. "$R/bin/remote.sh"; remote_up() { :; }; VOICE_REMOTE=me@example VOICE_REMOTE_DIR=/opt/x remote stt </dev/null)
[[ $out == words ]]; check "remote: runs the command there" $?
[[ $(<"$T/ssh.args") == *"ServerAliveInterval=5"*"ServerAliveCountMax=3"* ]]; check "remote: a machine that stops answering is given up" $? "$(<"$T/ssh.args")"

echo "$pass passed, $fail failed"
(( fail == 0 ))
