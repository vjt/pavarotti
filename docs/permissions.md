# The session's permissions

An admin's page can read and edit the session's `.claude/settings.local.json`: the rules Claude Code allows, asks
about and denies, the permission mode, the extra folders, and the rest of the file as JSON. No model is involved: the
page edits the file, the host writes it.

**Only for admins.** The entry is shown only to a person whose role is `admin` (`voce-agent user role`), and the server
checks the role on every request: anybody else gets 403 from `api/settings`, and their event streams never carry the
file's events. A publisher or a viewer never sees the section.

## On the page

The status panel (a tap on the bar in the header) ends, on an admin's page, with «permessi della sessione». It opens a
sheet in place of the conversation, for the agent in front; ‹ closes it, and switching agent closes it too.

| label | what it is |
|---|---|
| «consenti», «chiedi», «nega» | `permissions.allow`, `ask`, `deny`, with their counts |
| «altro» | `permissions.defaultMode` («modalità») and `additionalDirectories` («cartelle in più») |
| «JSON» | the whole file as text, to change any other key (hooks, env, …) |
| «versioni» | the versions replaced by saves from here, newest first, each with «ripristina» |

- **A list** shows each rule as its tool and its pattern (`Bash` `git status:*`, `Read` `//srv/**`, `WebFetch`
  `domain:example.org`, `mcp` `server__tool`). «cerca» filters them. A rule Claude Code would skip says why, in red; one
  that matches more, or less, than it seems says so in yellow (its warnings: a `*` before the rest of a command, a `*`
  in a variable's value, `Write(…)` where only `Edit(…)` counts, …). Rules added since the file was read have a green
  edge.
- **A tap on a rule**: «modifica», «→ chiedi» / «→ nega» / «→ consenti» (move it to another list), «elimina».
- **«modifica»** turns that rule's block into the editor, in place: the whole rule (`Bash(git log *)`) in a text area as
  wide as the block and as tall as the rule, growing and wrapping as it is typed, never scrolling sideways; under it what
  Claude Code would say of it, as it is typed, and «annulla» / «salva». «salva» (or Enter: a rule is one line) is off for
  a rule Claude Code would reject or one already in the list. The list is not redrawn around it: it stays where it was
  scrolled, and what is typed survives anything else the page redraws.
- **«+ aggiungi regola»**, under the list, opens a new item at the end of the list, already in that editor (the keyboard
  comes up). «altro»'s folders work the same way: «+ aggiungi cartella», and a tap on a folder for «modifica» /
  «elimina». It is the same editor as the «sempre» of a [permission request](permission-requests.md).
- **«salva»** sends the whole file. What changed is counted beside it («consenti +2 −1 · modalità»); «annulla» drops
  every change. A list edit writes the file as JSON with 2 spaces, as Claude Code and the Telegram bridge write it; the
  «JSON» tab's text is written exactly as typed.
- **Validation.** Nothing is saved that is not JSON, not an object, has a key twice, or has a rule Claude Code would
  reject. The verdicts come from [claude-tgbot](https://github.com/vjt/claude-tgbot)'s `ccrules.py`, the one
  implementation (the page asks the server, `api/rules`, and keeps no copy; the host checks again with it before
  writing): until a rule's verdict comes, nothing is saved. The grammar is Claude Code's own (its validator, read in
  2.1.333, rule by rule the same verdict as its `/status`): `Tool` or `Tool(content)` ending at its
  last unescaped `)`; an uppercase tool name; no pattern on an `mcp__` rule; `WebFetch(domain:…)`; no `:*` but as a
  Bash prefix; no `*` in a tool name in «consenti» (only after `mcp__server__`). The mode is one of `default`,
  `acceptEdits`, `plan`, `auto`, `dontAsk`, `bypassPermissions`. Other keys are left to Claude Code.

## When the file changes elsewhere

The Telegram bridge's «sempre» adds a rule to the same file, and so does anyone editing it by hand. The page knows
the file's hash when it read it, and is told when the file on disk changes:

- with nothing changed on the page, it shows the new one, and says so;
- with changes of its own, a yellow note: «ricarica» drops them for the new file, «unisci le mie modifiche» puts them
  (the rules added and removed, per list, and the mode) on the new file, to look at and save.

A save is written only if the file on disk is still the one the page read; otherwise nothing is written and the same
note shows. The bridge and the page's save hold the same lock while they read and write (`flock` on the project's
`.claude` folder), so neither can write over the other. Claude Code and an editor take no lock: for them the file is
compared once more just before the new one takes its name, which leaves them the time of one system call.

## Where the write happens, and why there

The server runs in docker and has no access to the sessions' folders: it never gets a mount of any project's
`.claude/`. The file is read and written on the host by the agent's own watcher, `bin/voce-watch`, which runs as the
session's user and already knows the session's folder (`WATCHD_DIR`):

1. the watcher posts the file as it is (`bin/voce-settings show`: its text, hash, size, versions) to the server when it
   changes on disk (checked every second), and once a minute; the server keeps it in memory for admins' pages;
2. a save from the page (`POST api/settings {base, text}`, an admin's cookie) is checked by the server (JSON, an
   object, no key twice, 128 KB at most, `base` still the file it holds) and becomes a request file in the agent's
   inbox;
3. the watcher hands it to `bin/voce-settings apply`, which writes only `<WATCHD_DIR>/.claude/settings.local.json`
   (never `settings.json`, never `~/.claude/settings.json`; never through a link), only valid text, only if the file
   on disk still has the hash `base`. It keeps the file it replaces, then writes the new one beside it and renames it
   over (atomic). A request not from an admin, or older than 2 minutes, is refused there too;
4. the outcome goes back to the admins' pages (`settings-done`), and the new file follows.

Nothing of this reaches the session's prompt: the watcher prints no line for it.

## Versions and the log

- `<data>/<agent>/settings/` keeps the newest 20 versions replaced (`<UTC time>-<hash>.json`, 600). «ripristina» writes
  one back the same way as a save; the version it replaces is kept in turn.
- `<data>/<agent>/settings.log` has one line per write: when, who (the page's person), restore or write, the hashes,
  how many rules each list gained and lost, the top-level keys added, removed or changed. Never a rule or a value:
  they can hold paths, hosts and commands with their arguments.

## When it takes effect

Claude Code reads `settings.local.json` again by itself while the session runs. Measured on 2.1.333: a deny rule
written into a running session's file (a temporary file renamed over it, as here) refused the next Bash call that
matched it, about 3 seconds later, «rule from project local settings»; removed, the next call ran. No restart.

## Limits

- The file is at most 128 KB.
- A save waits behind no message, whoever's: the watcher does it as it comes. After 30 s without an outcome (no watcher)
  the page says the request is still waiting; the watcher drops it after 2 minutes.
- An agent whose watcher is older than this feature, or does not run, shows «il watcher della sessione non ha mandato
  il file», and the server refuses saves for it (503): an older watcher would hand the request to the session as a
  message.
