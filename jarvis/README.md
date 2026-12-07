# Jarvis

**Voice control for your computer, with a face. Voice today, thought tomorrow.**

Say *"Hey Jarvis, go to Claude, new chat, type hello world and send."* It's done
before you've finished blinking. Say *"summarize my last five Claude chats"* and
Jarvis opens them one after another, reads them, and tells you what's in them,
out loud, while a glowing core in the corner of your screen shows every step.

![The Jarvis core: listening, executing, thinking, speaking](docs/core-states.png)

---

## The core

A floating, see-through orb in the top-right corner of your screen. It sits above
every app and every Space, never takes focus, and lets clicks pass straight
through it. It shows what Jarvis is doing, live:

| State | Color | What you see |
|---|---|---|
| Standing by | ice blue | slow rotating rings; shrinks out of the way after 6 seconds |
| Listening | bright cyan | a ring of bars that moves with your voice |
| Thinking | amber | rings spin up, a comet sweep circles the core |
| Executing | electric blue | each step rises into view with its time, like `Open Claude  12 ms` |
| Speaking | teal | the reply as a caption, bars pulse with the voice |
| Something went wrong | red | what failed, in plain words |

It is one HTML file (`jarvis/ui/core.html`), drawn on a GPU canvas at 60 fps.
To watch the tour, drag that file into a Chrome window and add `?demo` to the
end of the address.

---

## How it works

```mermaid
flowchart LR
    W["Say 'Hey Jarvis'<br/>or hold Right Option"] --> B["Ears<br/>Whisper on your Mac<br/>a few hundred ms"]
    B --> C{"Fast path<br/>understands it?<br/>~0.03 ms"}
    C -- "yes (most commands)" --> E["Hands<br/>Chrome DevTools + macOS keys<br/>tens of ms per action"]
    C -- "no: summarize, compare,<br/>anything open-ended" --> D["Brain<br/>Claude plans with tools<br/>seconds"]
    D --> E
    E --> F["Mouth<br/>British voice + caption"]
    B -.-> H(["The core<br/>shows every stage"])
    D -.-> H
    E -.-> H
    F -.-> H
```

Three ideas make it fast:

1. **Speech-to-text runs on your Mac** (MLX Whisper on Apple Silicon). No upload,
   no network wait, and your voice never leaves the machine. The wake word runs
   on your Mac too.
2. **A fast path skips the AI for everyday commands.** "Go to ChatGPT", "new chat",
   "type ... and send", "open my chat about the pitch deck", "scroll down",
   "open Slack": pattern rules understand these in about 0.03 ms. Claude is only
   called when the command needs thinking.
3. **It talks to the page, not the pixels.** Jarvis drives Chrome through the
   Chrome DevTools Protocol, so opening a chat or typing into it is one direct
   instruction (measured in tests: open a chat by name in 17 ms, type and send
   in 16 ms). No screenshots, no mouse moving around.

### Ideas borrowed from Hedwig

[Hedwig AI](https://hedwig-ai.com) is a voice assistant for Mac and Windows that
got a lot right. Jarvis takes these ideas from it:

- **Hold to talk, mic only matters while held.** Hedwig uses Space; Jarvis uses
  Right Option (any key you like). Hold it again while Jarvis is talking to cut in.
- **Answers aloud with a caption line**, and the steps "rise into view" as they happen.
- **Reads freely, but careful with actions that can't be undone.** Hedwig waits
  for you to press Apply before it sends, posts, pays or deletes. Jarvis uses a
  lighter rule: it only sends, posts, buys or deletes when your command says so.
  "Type hello" types and stops; "type hello and send" sends.

Where Jarvis goes further: "Hey Jarvis" hands-free, a fast path that skips the AI
for everyday commands, and driving Claude, ChatGPT and Gemini directly inside the page.

---

## Set up on your Mac (about 10 minutes, once)

You need: a Mac, Google Chrome, and Python 3.10+ (`brew install python@3.12`).

```bash
cd jarvis
./setup_mac.sh          # makes a .venv, installs everything, checks your setup
```

Then three one-time steps:

**1. Log in to the AI sites in Jarvis's browser**

```bash
./run --login
```

A Chrome window opens with Claude, ChatGPT and Gemini. Log in to each, then quit
that window (Cmd+Q). Jarvis uses its own Chrome profile
(`~/.jarvis/browser-profile`), so your everyday Chrome is untouched, and the
logins are remembered.

**2. Give the brain a Claude API sign-in** (only needed for "thinking" commands)

```bash
brew install anthropics/tap/ant
ant auth login
```

Or create an API key at platform.claude.com and put `ANTHROPIC_API_KEY=...` in
`~/.jarvis/.env`. API usage is billed to your Claude Console account, which is
separate from a claude.ai subscription. If Claude Code ever warns that its own
`/login` is expiring, run `/login` in Claude Code first, so it keeps using your
subscription and doesn't switch to this sign-in.

**3. Allow the permissions** (System Settings > Privacy & Security), for the app
you run Jarvis from (Terminal, iTerm, VS Code...):

| Permission | Why |
|---|---|
| Microphone | to hear you |
| Input Monitoring | to notice when you hold the talk key |
| Accessibility | to press keys and read text in other apps |

macOS asks the first time; if you miss a prompt, add the app by hand in those
settings and restart it. `./run --check` tells you what's missing.

---

## Use it

```bash
./run                  # hold Right Option, speak, let go
./run --wake           # ...and also just say "Hey Jarvis, open Claude"
./run --text           # type commands instead (great for quiet places)
./run --once "go to gemini and start a new chat"
./run --no-hud         # no core on screen
```

Jarvis greets you ("Online and ready, sir."), and every command prints its
timing, so you can see where each millisecond goes (example output; your numbers
will differ):

```
  wake word (0.97, 1.6 ms)
heard: "Go to Claude, new chat, type hello world and send."  (speech-to-text 212 ms, 340 ms after you stopped)
  fast path: open_site(site='claude') -> new_chat(site='claude') -> type_text(...) -> send(...)  (decided in 0.03 ms)
  total 61 ms
```

### Things you can say

| Say | What happens | Path |
|---|---|---|
| "Go to Claude" / "Open ChatGPT" / "Switch to Gemini" | brings that site's tab to the front | fast |
| "New chat" / "Start a new chat in Gemini" | fresh chat | fast |
| "Open my chat about the pitch deck" | finds the closest chat title and opens it | fast |
| "Type I'll send the deck tonight and send" | types it into the message box, sends | fast |
| "Ask ChatGPT to write a haiku about the ocean" | new chat, types, sends | fast |
| "Open Slack and type good morning team and send" | works in any app (pastes, presses Enter) | fast |
| "Press command shift T" / "New tab" / "Go back" / "Scroll down a little" | keys | fast |
| "Open YouTube" / "Search Google for longevity labs" | websites | fast |
| "Open the Claude app" | the desktop app instead of the website | fast |
| "Summarize all my Claude chats" | opens your recent chats one by one, reads them, speaks a summary | brain |
| "Ask Claude and Gemini what drives brain aging and tell me where they disagree" | asks both, waits, compares | brain |
| "What's on my screen?" | reads the front window's text and explains it | brain |
| "Stop" | stops talking | fast |

Speech-to-text often hears "Claude" as "cloud". Jarvis knows this and treats
"go to cloud" as Claude.

---

## Settings

Everything lives in `~/.jarvis/.env` (see `.env.example`). The ones you'll touch:

| Setting | Default | Notes |
|---|---|---|
| `JARVIS_NAME` | `Jarvis` | what it calls itself (the wake phrase stays "Hey Jarvis") |
| `JARVIS_CALL_ME` | `sir` | how it addresses you: `boss`, your name, or empty for nothing |
| `JARVIS_VOICE` | `Daniel` | any voice from `say -v '?'`; Daniel is British English and ships with macOS |
| `JARVIS_ACK` | `chime` | after a quick command: `chime`, `voice` ("Done, sir.") or `off` |
| `JARVIS_HUD` | `corner` | the core: `corner`, `center` or `off` |
| `JARVIS_WAKE` | `0` | `1` = always listen for "Hey Jarvis" (same as `--wake`) |
| `JARVIS_WAKE_THRESHOLD` | `0.5` | raise toward `0.7` if it wakes by mistake, lower toward `0.3` if it misses you |
| `JARVIS_HOTKEY` | `right_option` | also `right_command`, `right_control`, `fn`, `f13`...`f19` |
| `JARVIS_MODEL` | `claude-opus-5-5` | `claude-haiku-5-5` is the fastest and cheapest brain |
| `JARVIS_EFFORT` | `low` | how hard the brain thinks: `low` is quickest |
| `JARVIS_FAST` | `0` | `1` = fast mode on Opus 5.5: up to 2.5x faster replies at 2x the price |
| `JARVIS_SPEAK` | `1` | `0` to only show and print replies |

For a richer voice, download "Daniel (Enhanced)" in System Settings > Accessibility
> Spoken Content > System Voice > Manage Voices. Jarvis picks it up automatically.

About the brain: it uses the Claude Messages API with a tool loop that runs on
your Mac, because every tool touches your own screen and each round trip has to
be short. It turns on Anthropic's server-side fallback, so if a safety
classifier declines a request, Claude retries it on the recommended fallback
model.

---

## What's inside

```
jarvis/
  router.py        fast path: spoken command -> steps, no AI (the speed)
  brain.py         Claude tool loop + the Jarvis persona
  tools.py         the 15 actions (the router and the brain share them) + HUD labels
  browser.py       Chrome DevTools driver: tabs, chats, typing, reading
  sites.py         Claude / ChatGPT / Gemini profiles (add more in a few lines)
  voice.py         mic + local Whisper
  wake.py          "Hey Jarvis" + knowing when you've finished talking
  hud.py           what the core should show, as calls any window can render
  app.py           ties it together, prints timings
  ui/core.html     the core itself (open with ?demo for the tour)
  platforms/
    macos.py       keys, paste-typing, talk key, screen reading, voice
    macos_hud.py   the floating see-through window for the core
    windows.py     the Windows version of the same (preview)
tests/             86 tests (see below)
```

To add a site such as Perplexity, add one `Site(...)` entry and its spoken
aliases in `sites.py`. Every action works on it at once.

Run the tests: `pip install -r requirements-dev.txt && python -m pytest tests`.

---

## What was tested, honestly

- **Tested (86 passing):**
  - the router on 55 real phrasings;
  - the browser driver in real headless Chrome against a fake chat site built
    like Claude's (open a chat by name, new chat, type, send, wait for a streamed
    answer, read several chats);
  - the brain's tool loop, error handling and fast-path hand-off, with a stand-in
    for the API;
  - the core: the app's real HUD calls replayed into `core.html` in headless Chrome
    (steps, captions, reply, states);
  - the wake word: knowing when you stopped talking, staying deaf while Jarvis
    talks, and cancelling when nothing follows.
- **Also checked by hand:** the real "Hey Jarvis" model on synthetic speech in an
  American and a British voice. It woke on "Hey Jarvis, open Claude" about 0.15 s
  after the phrase, ignored sentences without it, and closed the command about
  0.6 s after the speech ended, using about 2.5% of one CPU core.
- **Not yet run on a real Mac:** the macOS layer (talk key, key presses, paste,
  screen reading, the floating core window), the microphone, Whisper, the Daniel
  voice, and the live Claude, ChatGPT and Gemini sites. The code follows Apple's
  documented APIs, but the first run on your MacBook is the real test. Expect
  small fixes, mostly in how each site's page is laid out.
- The live sites change their layouts from time to time. Jarvis avoids
  site-specific selectors (it finds "the lowest text box on the page" and "links
  that look like chats"), so most redesigns won't break it.

---

## Privacy and safety

- Your voice is transcribed on your Mac. Only commands the fast path can't
  handle are sent to Claude, as text.
- The mic stream stays open while Jarvis runs (so your first word is never cut
  off), and macOS shows the orange dot. With `--wake`, the wake word listens to
  that stream on your Mac; audio is only kept after "Hey Jarvis" or while you hold
  the talk key, and never saved to disk.
- The wake word is muted while Jarvis talks, so it can't wake itself.
- Jarvis's Chrome has a DevTools port open on `127.0.0.1:9222`. Other programs
  on your Mac can use it to control that browser too, so only run software you
  trust while Jarvis's Chrome is open, and quit it when you're done.

---

## The road ahead

```mermaid
flowchart LR
    V1["v1 Mac<br/>voice + core + Chrome + Mac apps"] --> V2["v2 Windows<br/>swap one file"]
    V2 --> V3["v3 Phone<br/>Android: full control<br/>iPhone: remote + Shortcuts"]
    V3 --> V4["v4 Thought<br/>BCI decoder -> same pipeline"]
```

**Windows.** The router, the brain, the browser driver, the speech engine, the
wake word and the core's HTML are shared. Only `platforms/windows.py` changes, and
a first version is already there (keys, paste-typing, talk key, speech). Still to
build: reading other apps' text through Windows UI Automation, and a see-through
window for the core.

**Phone.**
- *Android:* an Accessibility Service can see and tap any app, so the full
  Jarvis fits. Build the hands in Kotlin, keep the same brain and the same core.
- *iPhone:* apps can't control other apps, so take a different road. (1) Make the
  phone the microphone and remote for your Mac: speak into the phone, the Mac
  acts. (2) Use Shortcuts and App Intents so Siri can trigger Jarvis actions.
  (3) Drive the Claude, ChatGPT and Gemini websites inside Jarvis's own in-app
  browser, which it fully controls.

**Thought.** Look at `app.py`: everything after "heard:" takes plain text.
Voice is just one way to produce that text. A brain-computer interface that
decodes intent into words, or even into a direct step like `open_site(claude)`,
plugs into `Jarvis.handle()` or straight into the tools, and the rest of the
machine is ready for it today. The core is ready too: a "thinking" state for a
thought is one more color.
