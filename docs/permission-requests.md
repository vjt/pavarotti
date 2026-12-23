# Permission requests

When a session asks for a permission through [claude-tgbot](https://github.com/vjt/claude-tgbot)'s hooks (the
`PermissionRequest` dialog, `hooks/permission.py`, or the `PreToolUse` gate, `hooks/gate-permission.py`), every admin
gets a Telegram DM with ✅ yes / ✅ always / ❌ no. The voce page of an admin shows the same request, and can answer it:
a second answerer beside Telegram, which stays as it is (whoever does not use the page keeps answering there). Whoever
answers first decides: a tap on Telegram, the page, or the pane.

**Only for admins.** Nobody else sees a request, its count, or its notification: the server checks the role on every
request (403), and sends the events and the pushes to admins only.

## Setup

Name, per agent, the consumer dir of its hooks (the one with `perm/`, the hook's argument):

```
bin/voce-agent perm <agent> /path/to/consumer      # - for none
```

The agent's watcher picks it up within a second. The hooks need a claude-tgbot whose hooks hold their request with `flock`
while they wait (its `permfiles.py` says what each file of `perm/` is): with an older one the page shows no request.

## On the page

Each request the hook waits on is a card over the buttons, yellow-edged:

- «🔐 <tool> · chiede» (the dialog) or «· fuori dalle regole» (the gate), and until when the hook waits;
- what is asked, whole: the command, a path and what is written there, the address, or the input; the command's
  description. Longer than its box, it scrolls, and a line says how long it is. Of one longer than 20000 characters the
  card says how much is missing, and only «❌ no» can be given here: nobody says yes to what they were not shown;
- «sempre =», the rule «always» would store, whole, one block per rule, with «modifica»: it turns the block into the
  rule editor of [the settings sheet](permissions.md), in place (as wide as the block, growing with the text). An edited
  rule is checked with Claude Code's grammar (claude-tgbot's `ccrules.py`, through the server): an error turns «salva»
  off. One that is not provably narrower than the rule
  proposed (the same tool, and its text one of the things the proposed pattern matches, as the gate's fnmatch reads it)
  is said to be broader, and «✅ sempre» asks before sending it. While a rule is being edited, «✅ sempre» waits;
- «✅ sì» (this once), «✅ sempre» (also store the rule, the edited one if it was edited), «❌ no». «✅ sempre» is not
  there when the hook proposes no rule.

After a tap the card says «inviato: decide l'hook»; when the request ends it says how and goes after a few seconds:
«deciso: sì (vjt, pavarotti)», «deciso: sempre (vjt, Telegram)», «deciso nel pane», «nessuna risposta in tempo». An
answer that came too late says «non più in attesa: deciso altrove, o scaduto».

Another agent with requests waiting shows 🔐 by the name in the header, and «🔐N» in the agents' list.

**Notifications.** A new request is pushed to the admins of the agent who have no voce page open and its bell on (the
same rules as replies), tagged: when it ends, a second push with the same tag replaces it, quietly, saying how. It
does not count in the app icon's badge.

## How the answer travels

The server in docker has no access to the hooks' files. The agent's own watcher, `bin/voce-watch`, on the host as the
session's user, does both halves with `bin/voce-perm`:

1. `voce-perm list` reads `<consumer>/perm/`: the requests a hook waits on (`<id>.json`, held by its hook) and how the
   last ones ended (`<id>.done`, the last hour). The watcher posts them when a file there changes (checked every second),
   and once a minute: the request of a hook that was killed goes within the minute.
2. A tap posts `api/perm {id, choice, rules?}`: the server takes it only from an admin, only for a request it has as
   pending (409 otherwise), and leaves it in the agent's inbox.
3. `voce-perm answer` writes `<consumer>/perm/<id>.answer` as the Telegram bridge does, `{choice, by, chat: 0}`, plus
   `via: "pavarotti"` and the edited `rules`, only if a hook still holds `<id>.json`; the file is linked into place, so
   the first answer stands, wherever it was given, and a later one is told which it was. Edited rules are checked again
   with Claude Code's grammar. The hook reads it as it reads a tap: the DMs say «(vjt, on
   pavarotti)», the agent's reason «said yes on pavarotti», and «always» stores the edited rules. Requests not from an
   admin, or older than 2 minutes, are refused.
4. The hook writes `<id>.done`; the watcher posts it, and the card says how it ended.

Only `<id>.answer` is ever written, for an id of 16 hex digits whose pending file exists: no other file, no path from
the request.

## The log

`<data>/<agent>/perms.log`: one line per answer given from the page: when, who, the request's id and tool, the choice,
the rules stored (edited or proposed). Never the command or the input.

## Limits

- A request is shown up to a second after the hook asks. An answer waits behind no message, whoever's: the
  watcher writes it as it comes.
- The page shows a request only while the hook waits (`TELEGRAM_PERM_WAIT`, default 300 s): after that the pane
  decides, as before.
- A request whose hook sent no DM (no admin, Telegram unreachable) is not waited on, so it is not shown: the pane
  decides, as before.
- Whether a push with the same tag replaces the earlier notification quietly on iOS is the phone's to show.
