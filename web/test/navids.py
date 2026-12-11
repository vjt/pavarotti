#!/usr/bin/env python3
"""navids h= of every committed web/index.html, newest first: which page a `navids n= h=` trace line is.

The page's own ids, sorted, joined by ",", sha256, first 8 hex; the avatar left out (server.py adds it).
"""
import hashlib, re, subprocess, sys

def ids(html):
    return sorted(i for i in re.findall(r'\bid="([^"]+)"', html) if i != "avatar")

def h(i):
    return hashlib.sha256(",".join(i).encode()).hexdigest()[:8]

log = subprocess.run(["git", "log", "--format=%h %ad", "--date=format:%m-%d %H:%M", "--", "web/index.html"],
                     capture_output=True, text=True, check=True).stdout.split("\n")
want = sys.argv[1] if len(sys.argv) > 1 else None
for line in filter(None, log):
    c, when = line.split(" ", 1)
    html = subprocess.run(["git", "show", f"{c}:web/index.html"], capture_output=True, text=True).stdout
    i = ids(html)
    if not want or h(i) == want:
        print(f"{c} {when} n={len(i)} h={h(i)}")
