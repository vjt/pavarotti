#!/usr/bin/env bash
# The host's small tools: a remote that stops answering is given up, the bot's token is on no command line, two changes to
# agents.json at once both stay. Fake ssh and curl in front of the real ones; no network. Needs jq and python3.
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
cat > "$T/bin/curl" <<'E'
#!/usr/bin/env bash
# what is on the command line, and the config on stdin; answers as Telegram does, or writes the -o file
printf '%s\n' "$*" >> "$TOOLS_T/curl.args"
for ((i = 1; i <= $#; i++)); do [[ ${!i} == -K ]] && cat >> "$TOOLS_T/curl.config"; [[ ${!i} == -o ]] && { j=$((i + 1)); echo audio > "${!j}"; exit; }; done
echo '{"ok": true, "result": {"file_path": "voice/file_1.oga", "message_id": 7}}'
E
chmod +x "$T/bin/"*
export TOOLS_T=$T PATH=$T/bin:$PATH

out=$(. "$R/bin/remote.sh"; remote_up() { :; }; VOICE_REMOTE=me@example VOICE_REMOTE_DIR=/opt/x remote stt </dev/null)
[[ $out == words ]]; check "remote: runs the command there" $?
[[ $(<"$T/ssh.args") == *"ServerAliveInterval=5"*"ServerAliveCountMax=3"* ]]; check "remote: a machine that stops answering is given up" $? "$(<"$T/ssh.args")"

# stt here: docker, whisper-cli and ffmpeg are fakes, the script inside is the real one
cat > "$T/bin/docker" <<'E'
#!/usr/bin/env bash
while [[ $1 != bash ]]; do shift; done; exec "$@"
E
cat > "$T/bin/whisper-cli" <<'E'
#!/usr/bin/env bash
printf '%s\n' "$*" > "$TOOLS_T/whisper.args"
[[ -e $TOOLS_T/whisper.fails ]] && exit 3
printf '\n[00:00:00.000 --> 00:00:29.120]   Five. The cat sleeps.\n[00:00:29.120 --> 00:01:02.660]   Six. [Music] Stop the base.\n'
E
printf '#!/bin/bash\n' > "$T/bin/ffmpeg"; chmod +x "$T/bin/"*; echo x > "$T/a.ogg"
out=$(STT_LOCAL=1 DOCKER=docker STT_LANG=it "$R/bin/stt" "$T/a.ogg" 2>/dev/null)
[[ $out == "Five. The cat sleeps. Six. [Music] Stop the base." ]]; check "stt: one line, without the times" $? "$out"
[[ " $(<"$T/whisper.args") " != *" -nt "* && $(<"$T/whisper.args") == *"-mc 0"* ]]; check "stt: whisper decodes with its timestamps, each window by itself" $? "$(<"$T/whisper.args")"
touch "$T/whisper.fails"; STT_LOCAL=1 DOCKER=docker STT_LANG=it "$R/bin/stt" "$T/a.ogg" > /dev/null 2>&1; [[ $? != 0 ]]; check "stt: a whisper that fails is a failure" $?
rm "$T/whisper.fails"

# tg-voice, with a stub of stt beside it
mkdir -p "$T/v/bin"
cp "$R/bin/tg-voice" "$T/v/bin/"
printf '#!/bin/bash\necho "heard: $(<"$1")"\n' > "$T/v/bin/stt"; chmod +x "$T/v/bin/stt"
echo "123:SECRET" > "$T/token"
export TG_TOKEN_FILE=$T/token TG_API=http://127.0.0.1:9
[[ $("$T/v/bin/tg-voice" get "FILE id&1") == "heard: audio" ]]; check "tg-voice get: the note, transcribed" $?
[[ $("$T/v/bin/tg-voice" send 42 "$T/token") == "sent id=7" ]]; check "tg-voice send: sent" $?
! grep -q SECRET "$T/curl.args"; check "the token is on no command line" $? "$(<"$T/curl.args")"
[[ $(grep -c 'url = "http://127.0.0.1:9/.*bot123:SECRET/' "$T/curl.config" 2>/dev/null) == 3 ]]; check "… and in each of the three addresses" $? "$(cat "$T/curl.config" 2>/dev/null)"

# voce-agent: twelve people added at once
echo "VOCE_URL=https://voce.example" > "$T/env"
va() { "$R/bin/voce-agent" --data "$T/data" --env "$T/env" "$@"; }
va add notes Notes >/dev/null
for i in {1..12}; do va user add "p$i" notes >/dev/null & done; wait
n=$(va list | grep -c '^user p')
[[ $n == 12 ]]; check "twelve changes to agents.json at once: all there" $? "$n"

echo "$pass passed, $fail failed"
(( fail == 0 ))
