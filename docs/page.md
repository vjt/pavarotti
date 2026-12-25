# The page

The page's labels are Italian:

| label | meaning |
|---|---|
| «ON AIR» (the big button) | talk / pause: lit red while the microphone is open and listening, unlit (an outline) in pausa, a red frame without the light while muted; called «parla» / «pausa» below |
| «muto» (microphone: lit while it hears, dim and struck through when muted) | mute |
| the speaker (left of «parla»: lit when the replies are spoken, dim and struck through when not) | the agent's replies spoken to you, or only written |
| «invia» | send |
| «azzera» (↺, in the agents list) | clear that agent's context |
| «notifiche» | notifications |
| the bell (in the agents list: lit on, dim and struck through when silenced) | that agent's notifications to you |
| by the name: ⏸️ «pausa», 🎙️ «…», 👂 «ascolto», 🗣️ «sento…», 🔊 «risposta», 🙉 «muto» | paused, opening the microphone, listening, hearing speech, a reply playing, muted; the words on the state panel's first line |
| ❗ on that glyph's corner | the last thing that happened went wrong: the panel's first line says what, in red |
| «trascrivo…», «capito», «non capito» | transcribing, understood, nothing understood |
| «sto inviando», «inviato per trascrizione» (what you say, one bubble) | you speak, its pieces going to the host; you stopped, all of it there, being transcribed |
| 👀 after either | the session knows you are speaking: it read the line that says so |
| «inviato», «ricevuto», «letto», «risposto» | sent, taken by the host (a spoken one: transcribed, and handed on), read by the session, answered |
| «…» in a bubble of the agent's, last in the conversation | the session read a message of yours and works on its answer |
| «in attesa» | handed on, but held: the session was stopped with Esc |
| «Sessione fermata con Esc · N messaggi in attesa (3 voce, 1 tg)», «Ripristina» (an admin's page) | an Esc in the session's terminal: until someone types there, every line of its watches waits, counted by watch. «Ripristina» has claude-watchdog type a line in the pane, which a person's input is: the lines go in at the end of that turn. Nothing else restores it. «ripristinata», or why not (a draft in the box, a dialog, a turn running) |
| ❓ cards over the buttons (an admin's page): «1. …», «2. …» | a dialog open in the session's terminal, its lines as on screen and a button per option: claude-watchdog presses that key if the same dialog is still there. Hidden while a permission request waits (its 🔐 card is that dialog). «risposto», «non più a schermo», «chiusa» |
| ⏸️ in the agents list | that agent was stopped with Esc |
| 🔐 cards over the buttons (an admin's page): «sì», «sempre», «no», «sempre =» | a permission request of the session: yes this once, always (store the rule shown, editable), no; see [permission requests](permission-requests.md) |
| «permessi della sessione» (an admin's status panel) | the session's `.claude/settings.local.json`: «consenti» allow, «chiedi» ask, «nega» deny, «altro» the mode and extra folders, «versioni» the replaced versions, «modifica» / «+ aggiungi regola» a rule edited in place, «salva» / «annulla» / «ripristina» save, drop the changes, put one back; see [permissions](permissions.md) |

**Listening.** «parla» opens the microphone once, inside the tap, with the browser's echo cancellation,
noise suppression and gain control on. It stays open until «pausa». The detector compares each frame's
level with an adaptive noise floor. Every utterance it finds goes to the server as a WAV, with a short
pre-roll, and short noises are dropped. Its constants are at the top of `web/app.js`. The bar under the log
is the level: empty at -70 dB, normal speech at about three quarters. While listening, the
page asks to keep the screen on, because a locked screen closes the microphone. A microphone track that
goes mute, ends, or sends only zeros is opened again, with no tap. «pausa» sends the sentence being said,
instead of throwing it away.

**One message.** The detector cuts what you say at every pause of 0.9 s, and at 30 s (`END_MS`, `MAX_MS`); each
piece is transcribed by itself. They are one message: one bubble, each piece's words added as they come, and one
line to the session, once you have stopped. The page tells the server while it hears you (`POST api/speaking`): a
sentence open, one on its way to the server, and after one cut at 30 s (sent with `more=1`) until the quiet adds up
to a pause. `voce-watch` holds your pieces meanwhile, and whenever another of them already waits to be transcribed
([reference](reference.md#binvoce-watch-agent)). A sentence over a reply counts once it stops it. «pausa», «muto»,
another agent in front and the page closed all end it: what was held goes. Something you type or attach goes at
once, after what you had said. Nobody else's messages wait for you.

The bubble comes with the first piece and says «sto inviando» while you speak, «inviato per trascrizione» once you
do not: the host has all of it. A sentence started before the last was transcribed takes it back to «sto inviando».
«ricevuto» when it went to the session, then as any message. When your first words are transcribed and you go on,
the session gets a line that says you speak (`SPEAKING`), and 👀 by the state says it read it (the watch's `seen`
command, as «letto»). A message that goes at once has neither the line nor the 👀.

**The agent at work.** «letto» on a message says the session read it: claude-watchd runs `voce-say --seen` when it
hands the lines to the model, as the watch's `seen` command ([setup](setup.md)); a watch without one never says
it. While a message of yours is «letto», later than the agent's newest reply, and the session works, a bubble of
the agent's with «…» is the last of the conversation, as a spoken message's own before its words. It comes with
«letto» and goes with the reply, with the session's state when that says idle, or with an Esc. The state is read every
3 s and sent when it changes: a turn that ends sooner, without a reply, leaves the bubble until the next state, a minute
at most.

**Mute.** «muto», beside «parla», keeps the microphone open and throws away what it hears: nothing is
recorded or sent, nothing stops a reply, and the replies play as while listening. A sentence being said
is dropped. Back on, it listens at once, with a new noise floor. The level bar stays flat meanwhile. The
browser remembers it. It differs from «pausa», which closes the microphone: on iOS the next
«parla» may ask for the microphone again once a minute has passed.

**Speech.** The speaker button, left of «parla», says whether the agent's replies are spoken to you: off, the page
plays none of them, only shows them. It is kept by the server, for each person and agent (`api/speak`), so it
follows you across your devices; «parla» never changes it. `voce-say` synthesizes a reply only when somebody wants
it spoken: one of the people with the agent in front, if any (on an agent two people share, either), else anybody who
opens the agent (they hear it when they come back). Otherwise it prints `voice: skipped (speech off)` and runs neither
piper nor the faster machine. The session knows too: each message's line carries `SPEAK=1|0`, the sender's choice.

**Noise.** The microphone goes through RNNoise (`web/rnnoise.js`, an AudioWorklet; its WebAssembly builds,
SIMD and plain, and its BSD licence in `web/rnnoise/`) before the detector and the recording. The page asks
for a 48 kHz AudioContext, RNNoise's rate, and the browser resamples the microphone. RNNoise also gives
each frame a voice probability: the page counts the **voiced** ms of each utterance, and sends them with the
ms over its level gate, `POST api/audio?speech=<ms>&voiced=<ms>`, kept in the inbox JSON. It is always on: a
browser without AudioWorklet, without WebAssembly in it, or not at 48 kHz gets the raw microphone, and the
trace says why (`rnn off: …`).
Through RNNoise the detector wants 15 dB over the noise floor (`RNN_OVER_DB`), 10 without it (`OVER_DB`):
the floor drops, and voices behind would trigger. Whisper's stock phrases are handled by `voce-watch`
([reference](reference.md#binvoce-watch-agent)).

**Replies.** Each reply plays once, never over a sentence being said, and only while the page is in front.
Replies that were already in the history when the page loaded, or that came before the first «parla» (or «ascolta»),
are only shown. In «pausa», replies still play, through the loudspeaker. `voce-say` says «link» in place of an address.

**Listening again.** «ascolta», in a reply's menu (one with words), plays it once more: one that came with the speaker
off, or one heard already. It plays as a reply plays, at the head of the queue: what plays then stops for it, the replies
waiting stay and follow. Its voice is the one kept with the reply; a reply never spoken is synthesized then, on the host
(`voce-watch` runs `voce-say --voice`: `bin/tts`, with the voices the reply was sent with), and kept, so a second tap is
instant; meanwhile the page says «preparo la voce…». It is a one-off: the speaker's choice stays as it was, nothing is
pushed, the other pages play nothing. Trace `replay id= cached=0|1 ms= bytes=`.

**Replies**, as Telegram's: swipe a bubble right (with a mouse, double click it) and it waits over the box, its author and
words, with ✕ to drop it. The next message, typed, said, a picture or a file, answers it: the server quotes it from its
own history (`re`, an id; the entry's `reply` {id, who, text}, 140 characters) and the session's line says `RE=<id>`.
The reply shows its quote on top; a tap on the quote goes to the message, and lights it.

**Copying.** A tap on a bubble (not on a link, a button, a picture or a video) opens a menu where the finger was, as
Telegram's: a card over the page, whole on screen with the keyboard up or not, under the finger or over it when there is
no room under. «ascolta» (on a reply) speaks it again, see above. «copia» puts the message's whole words on the clipboard (✓ «copiato» on the button, then the menu closes),
«condividi» gives them to the phone's share sheet where there is one, «rispondi» answers it. The words are the message's
own, links as written, without its quote, name or time; a file or a picture gives its caption, a voice message its
transcript. A long press stays the phone's (selecting part of the words, a link's or a picture's menu), and a tap while
words are selected only ends the selection. A tap elsewhere, scrolling the log, Escape or the keyboard coming or going
closes the menu.

**Sharing.** A file or a picture in a bubble has a small ⤴ at its corner: the phone's share sheet with the file itself
(save the mp3, send it on), fetched with the page's key; where files cannot be shared, the sheet with its address, which
opens only with this app's key; with no sheet at all, the address copied.

**Links and media.** An http(s) address in any message, yours or the agent's, is a link (built as DOM nodes: the
text never becomes markup). Another site's opens over the app (on an iPhone's Home-screen app, a browser sheet with
its way back); one of this site's would be in the app's scope there and replace the app with no way back, so a plain
tap hands it to Safari (`x-safari-https:`, iOS 17+), as cicchetto does. The https address of an audio file (mp3, m4a,
aac, ogg, opus, wav, flac) gets a ▶ chip with its name under the words, a video (mp4, m4v, mov, webm; m3u8 where the
browser plays it) a `<video controls playsinline>`; the link stays. Audio and video **files**, either way (`voce-say
--file song.mp3`, or picked on the phone), get the same under their card. A tap on a chip plays its track in the
**player bar**, over the buttons: ▶/⏸, a seek bar (tap or drag) with the time, the name, ✕ to stop it and close it; a
tap on the chip of the track loaded pauses or resumes it. One track at a time; the bar stays while the log scrolls, and
the log is shorter by its height, so it covers no message. The lock screen shows the track and drives it (Media
Session); the page leaves it playing in the background. Nothing loads before a tap and nothing plays by itself (CSP
`media-src 'self' https:`). Starting the track or a video pauses the others and the reply, and puts the microphone in
«pausa»: what the phone plays must not become a message. A reply that starts pauses them, and so does «parla».

<img src="../assets/video-message.jpg" width="300" alt="A video sent from the phone, playing inline in its bubble with the native controls, its caption under it">

**Pictures.** A tap on a picture in the conversation opens it full screen (a `<dialog>`), with the browser's own
pinch zoom: the page's viewport, which forbids zooming the app, allows it while the picture is open. ‹ ›, the arrow
keys or a swipe go through the conversation's pictures; ✕, Esc, a swipe down or a tap beside the picture closes it.
A long press is still the phone's own (save to Photos).

**Barge-in.** While a reply plays, and for a moment after it, the detector listens behind a stricter, fixed
gate. The reply's own voice, after the phone's echo cancellation, stays under the gate. Speech close to the
phone goes over it, and enough of it stops the reply and the replies queued after it. The reply's bubble is
marked «interrotta» (cut), and what you said goes as an ordinary utterance. Any new message from the page
stops the reply and drops the queue too, barge-in or not: a typed one, a file, an utterance that ends and
goes (one said while a reply was on its way, or over one that then ended by itself). Replies that come
after it play as usual. The trace says `play stop=barge|typed|file|utterance` and `queue dropped <why> n=`.

**In the background.** When the page is hidden, it goes to «pausa» and closes its event stream: iOS leaves
the microphone of a page in the background stuck. With the stream closed, the server pushes replies as
notifications. Back in front, the stream opens again, the history brings what came meanwhile, and that
plays. The audio context is suspended in the background whether on air or not: one left running there (in «pausa»,
after a reply) stops rendering on iOS and, back in front, still says `running` while it plays nothing. A reply
playing in «pausa» when the page is hidden goes back to the queue, and plays again on the return (`play hidden`).

**Scrolling.** The app never moves as a whole: only the conversation scrolls, the box once it has
more than four lines, and a panel under the header (the state, the watches, the agents) once it is taller than
the room down to the bottom of the app, the keyboard's top when it is up. A drag anywhere else does nothing, and
so does one that pushes any of them past its end. A panel is not drawn again while a finger is on it.
With the keyboard up, iOS would otherwise pan the whole app, header and all. Scrolled up, a round ↓ over the
log's corner goes back to the end, with a dot when something came meanwhile; a reply that comes then leaves
the log where it is, a message of yours brings it to the end. The bar under the messages is the end of the log: scrolled
up, the box and the buttons over it go down with the messages, in the same movement of the finger, and the
conversation gets their room; the player stops at the bottom and stays there, whole, over the messages (without a
player, only its thin line). Scrolled back to the end, or by ↓, they come up with the messages. They stay, all of the
bar at the bottom, while the box has the focus or the keyboard is up, while a reply or files wait to be sent, while
«ON AIR» is on, and while permission requests, dialogs or a stop show. The messages on screen never move for the bar.

**Typing.** A tap on the controls by the box (the speaker, «ON AIR», «muto», «invia», ✕, ↓) leaves the
keyboard up: they never take the focus from the box. The box grows with its lines, up to four. Return makes a new line. «invia» sends, as does
⌘/Ctrl+Enter from a real keyboard, and the line breaks reach the session.

**Files.** Files from the paperclip (the photo library, the camera or the files on iOS, several at once), or
pasted into the box, wait over the box in a row, each with its ✕. «invia» sends each one as its own message, in
their order: the box's words are the first one's caption (and a reply bar the first one's), the others go
without. Images (jpeg, png, gif, webp, heic) become `IMG` lines and any other file a `FILE` line, one line per
file, 500 MB at most each. A HEIC is converted to a JPEG
next to it, because Claude Code's Read does not open HEIC. The session sends files back with `voce-say
--file`. An image shows in its bubble, and anything else shows as a card with its name and size. A tap on
a card opens the share sheet in an iPhone Home-screen app (open in another app, save to Files, print),
because there a link or a download replaces the app with the file and gives no way back. Elsewhere a tap
downloads the file.

**Who said what.** Every message the page sends (typed, spoken, an image, a file) is the user's of its token:
the server writes the name and role into the message and its history entry, never taken from the page. On an
agent that several people talk to, the bubbles of the others carry their name on top, live and in the history.
The agent's replies go to everybody's page.

**Agents.** A tap on the name or the avatar lists the agents the link opens, with their avatar, their state (✨ or 💤,
as the header's), and a dot for a reply not seen yet; the same dot shows by the name. Seen is a person's, not a
device's: the server keeps the time of the newest reply of each agent that person has seen (`api/read`, `read.json`)
and tells their other open pages, so a reply shown on one device has no dot on the others. The one in front is framed, with
its model under its name (the others' state, from the server, has no model). Each row ends with ↺ «azzera», for
anyone but a viewer, and a bell: ↺ asks for confirmation, then clears that agent's context (below); the bell is lit
while that agent's replies come to this person's phones as notifications, struck through when silenced (kept by the
server, per person and agent, `notify.json`); a silenced agent still gets its dot. The name is dotted, and opens the
list, when there is something to do in it: another agent, or ↺ and the model for anyone but a viewer, on a link of one
agent too. A tap on another agent
puts it in front, in place: its history, status bar, panel, models and budget replace the others'. Only the agent
in front gets what the microphone hears and speaks its replies; a sentence being said at the switch goes to the
agent it was said to, a reply playing stops. The page opens on the agent that was in front last time (kept by the
browser), or on the one of a notification it was opened from. The server sends
the page what it shows of the others (`peer` events on its stream: busy, newest reply), for the agents of its
user only.

<img src="../assets/agents.jpg" width="360" alt="The agents list a tap on the name opens: each agent with its avatar, its state (working, waiting on background work, idle) and its notification bell, one of them silenced">

**The header.**

<img src="../assets/panel.jpg" width="360" align="top" alt="The header and the panel a tap on the bar opens: the session waiting on background jobs, the context and the model, the subagents at work, waiting or finished, the week's budget drawn against its line, the reset, today's spend"> <img src="../assets/watches.jpg" width="360" align="top" alt="The panel a tap on the watches and tasks counters opens, on its «osservati» tab: each watch of the session with its state, since when, and the lines it handed on">

- **The bar**: the context of the last reply, in tokens («122k»), whatever the window: what counts is its
  size. Full at 400k, green under 200k, yellow to 300k, red over (`CTX_*` in `app.js`).
- **One row**, on a 375 px phone too: the avatar; the name, the microphone's state and the session's, the dot and 🔐;
  ⚠ and the two bars; the watches over the scheduled tasks. The name gives way first. The row is as tall as the two
  bars stacked, whatever shows in it, so nothing moves when the glyphs come and go.
- **The microphone's state**, right of the name, a glyph: ⏸️ «pausa», 🎙️ while the microphone opens, 👂 «ascolto»,
  🗣️ «sento…», 🔊 «risposta», 🙉 «muto». ❗ on its corner when the last thing that happened went wrong. Its words, and
  what last happened to the conversation («inviato», «trascrivo…», an error whole), are in its label and on the
  first line of the panel a tap on it opens, red for an error.
- **The state**, after it: ✨ while the session works; else ⏳ with the count of the background work it waits on
  (commands run in the background, Monitors, background agents, workflows); 💤 when it does neither. Its subagents, smaller: ✨
  with how many work, ⏳ with how many wait on background work of their own. The same glyphs, larger, in the agents
  list; in the panel, the session's on its block's first line (the session's own state only) and each subagent's on
  its block, with its count of background jobs. A tap on them opens the panel, as on the bar. Only the glyph moves,
  inside its own box: its count and what follows stay put. The sparkles twinkle, still with reduced motion.
- **The model**: the model of the last reply, in the agents list under the name of the agent in front, and in the
  panel by the context.
- **A tap on the bar** opens a panel, in blocks: the status, whole (above); working (✨, with the spinner's verb and
  since when) or idle (💤); the context in tokens behind a dot of the bar's colour, and the model; the subagents, one block each
  (description, then model, start, last tool and when), the running ones and those finished in the last 10
  minutes; each workflow in a block of its own under its name, with how many of its agents work and how many have
  finished in all, its agents drawn as the subagents, with their phase; how many more there are when the watcher could
  not name them all; and, with `voce-agent budget <id> on`, the subscription's budget: the week drawn (spent, a point an
  hour, against the budget line), the reset under it, then the rest of claude-tgbot's `/bolletta` lines
  (today's share, the 5-hour session on a plan that has it, when the tokens run out at this pace if they do before
  the reset, Anthropic's status), with the age of its sample.
- **The budget, drawn** (same agents): ⚠ left of the bar when the verdict is at risk (yellow), over or the
  tokens gone (red); under the context bar, 🧾 today's spend against today's budget (the week against
  its line when there is no sample near midnight), and under it a thinner bar, the 5-hour session, on a plan that has
  one; each in its own verdict's colour, all dim when the sample is over 30 minutes old. A tap on it opens the panel too.
- **A tap on the model** in the agents list (dotted underline when the agent has a list, and not for a viewer) lists
  the models from `voce-agent models`. `voce-watch` types `/model <name>` into the session's pane only when the
  session is idle and its input box is on screen and empty. The page then says Claude Code's answer, or why nothing
  was typed, in the status (above).
- **The watches and the scheduled tasks** (claude-watchd 0.6, through `voce-watch`): right of the bars, one over
  the other, 👁 by 🧠 and ⏰ by 🧾, small, their icons the size of the bars', 👁 how many watches the session has and
  ⏰ how many tasks it has planned; a tap anywhere in a box at least 44 px a side round them opens the panel. A watch that is not up
  turns the first into up/all, yellow while it restarts, red once claude-watchd has given up on it. A tap opens a
  panel with two tabs: «osservati», each watch with its state and since when, the lines it handed on, when the last
  came and its restarts; «pianificati», each task soonest first, 🔁 cron or ⏱ once, when it fires next on the phone's
  clock and how long until then, its label and the start of its prompt on one line; a tap on a task shows those 200
  characters whole, with its cron, zone and id. The full prompt stays on the host. It follows every new state, and
  the clock.
- **«azzera»** (↺, on each row of the agents list, for anyone but a viewer) asks for confirmation, then that agent's
  `voce-watch` sends SIGUSR1 to the user unit
  `claude-watchdog@<instance>.service`, which clears the session at the end of its turn. At most one per
  minute.

**Push.** «notifiche» shows where the page can subscribe and has not yet: on iOS, a Home-screen app on
16.4+, not a Safari tab. It subscribes with the server's VAPID key, made on the server's first start
(`vapid.pem`, 600: losing it means subscribing again), for every agent its link opens, and the server keeps each
device's subscription with its owner, the person whose link posted it. The page posts it again at every start. A reply
is pushed to a device unless its owner has a voce page open, showing any agent, on any device (a page has its event
stream open only while it is in front), or has silenced that agent with its bell. People are independent: one person
with the app open, or with an agent silenced, changes nothing for another. A subscription lives as long as the link that
posted it: revoked, or no longer opening the agent, its devices get nothing more. The log has one line per reply,
`push <agent>: <owner> <send|here|off>, …`, then one per device tried.
- The title is the agent's title, and the body is the reply's first 500 characters (`📎 <name>` for a
  file).
- It is encrypted for the device (RFC 8291) and signed with VAPID (RFC 8292), with a TTL of a day.
- A tap opens the app with that agent in front, and an agent's notifications go away when it is in front.
- **The badge** on the app's icon (Badging API) counts the replies pushed and not read yet, over all the agents
  of the app; an agent's count goes when it is in front, and the count of one whose replies were seen on another
  device goes when the app next opens (nothing tells a closed app: until then the icon keeps it). iOS shows it only
  for a Home-screen app (16.4+) whose notifications are allowed; elsewhere without the API, nothing happens.
- A 404 or 410 from the push service drops the subscription.
- The container needs outbound HTTPS to the push services.

**Trace.** The page posts its microphone, utterance, upload and playback events to `api/trace`, and the
server logs them: names and numbers, never words. Read them with `docker logs voce | grep page:`. Among
them: `rnn ready simd=0|1 clock=perf|date` (RNNoise loaded), `mic open … rnn=0|1`, `mute 0|1` (`mute 1 kept` at load), every 5 s
`lvl floor= peak= … rnn=<mean>/<max>` (dB, and RNNoise's ms per 10 ms frame: near 10 it cannot keep up),
`utt end ms= speech= voiced= bytes=`, `play start s= fetch=` and `play end|timeout|hidden|stop=<why> ms= peak=`, both
ending `ctx= clock= mic= muted= as=` (the context's state and time, the microphone, «muto», under which `peak` stays
-100, and `navigator.audioSession.state`, `-` where there is none), `visible visible|hidden ctx= clock= mic= as=`. A
`clock` that stands still between two lines means a context that does not render. The gates' constants, at the top
of `app.js`: while a reply plays the detector listens only over `PLAY_MIN_DB` (-28 dB), and `BARGE_MS` (550) of speech
stop it. The server's own log has each `POST …/api/speaking`: when a page's person started and stopped speaking.
`/speech-test.html` is a diagnostic of the phone's own recognition and synthesis.
