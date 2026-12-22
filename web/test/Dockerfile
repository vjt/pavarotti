# What the tests here need: bun, Playwright with its Chromium, and jq, inotifywait, ffmpeg and git for the .py ones.
# (joker's own jq has no regex: there voce-watch drops every «ascolta» request.) Built and run on joker, never on the Pi:
#   docker build --network host -t pavarotti-test web/test
#   docker run --rm --network none -v $PWD:/r -w /r/web/test pavarotti-test python3 chr-replay.py /r/web /tmp
#   test-replay.py needs the repository's history: `git config --global --add safe.directory /r` in the container first
FROM mcr.microsoft.com/playwright/python:v1.56.0-noble
RUN apt-get update && apt-get install -y --no-install-recommends jq ffmpeg inotify-tools git curl util-linux unzip && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir playwright==1.56.0
RUN curl -fsSL https://bun.sh/install | BUN_INSTALL=/usr/local bash
