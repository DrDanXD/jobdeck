# Sarathi

**Voice control for your computer. Voice today, thought tomorrow.**

Hold a key, say *"go to Claude, new chat, type hello world and send"*, let go.
It's done before you've finished blinking. Say *"summarize my last five Claude
chats"* and Sarathi opens them one after another, reads them, and tells you
what's in them.

The name comes from the Gita: Krishna was Arjuna's *sarathi*, his charioteer.
You decide where to go. Sarathi drives.

---

## How it works

```mermaid
flowchart LR
    A["Hold Right Option<br/>and speak"] --> B["Ears<br/>Whisper on your Mac<br/>a few hundred ms"]
    B --> C{"Fast path<br/>understands it?<br/>0.03 ms"}
    C -- "yes (most commands)" --> E["Hands<br/>Chrome DevTools + macOS keys<br/>tens of ms per action"]
    C -- "no: summarize, compare,<br/>anything open-ended" --> D["Brain<br/>Claude plans with tools<br/>seconds"]
    D --> E
    E --> F["Mouth<br/>chime or spoken reply"]
```

Three ideas make it fast:

1. **Speech-to-text runs on your Mac** (MLX Whisper on Apple Silicon). No upload,
   no network wait, and your voice never leaves the machine.
2. **A fast path skips the AI for everyday commands.** "Go to ChatGPT", "new chat",
   "type ... and send", "open my chat about the pitch deck", "scroll down",
   "open Slack": these are understood by pattern rules in about 0.03 ms. Claude is
   only called when the command needs thinking.
3. **It talks to the page, not the pixels.** Sarathi drives Chrome through the
   Chrome DevTools Protocol, so opening a chat or typing into it is one direct
   instruction (measured in tests: open a chat by name in 17 ms, type and send
   in 16 ms). No screenshots, no mouse moving around.

---

## Set up on your Mac (about 10 minutes, once)

You need: a Mac, Google Chrome, and Python 3.10+ (`brew install python@3.12`).

```bash
cd sarathi
./setup_mac.sh          # makes a .venv, installs everything, checks your setup
```

Then three one-time steps:

**1. Log in to the AI sites in Sarathi's browser**

```bash
./run --login
```

A Chrome window opens with Claude, ChatGPT and Gemini. Log in to each, then quit
that window (Cmd+Q). Sarathi uses its own Chrome profile
(`~/.sarathi/browser-profile`), so your everyday Chrome is untouched, and the
logins are remembered.

**2. Give the brain a Claude API sign-in** (only needed for "thinking" commands)

```bash
brew install anthropics/tap/ant
ant auth login
```

Or create an API key at platform.claude.com and put `ANTHROPIC_API_KEY=...` in
`~/.sarathi/.env`. API usage is billed to your Claude Console account, which is
separate from a claude.ai subscription. If Claude Code ever warns that its own
`/login` is expiring, run `/login` in Claude Code first, so it keeps using your
subscription and doesn't switch to this sign-in.

**3. Allow the permissions** (System Settings > Privacy & Security), for the app
you run Sarathi from (Terminal, iTerm, VS Code...):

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
./run                  # voice: hold Right Option, speak, let go
./run --text           # type commands instead (great for quiet places)
./run --once "go to gemini and start a new chat"
```

Every command prints its timing, so you can see where each millisecond goes
(example output; your numbers will differ):

```
heard: "Go to Claude, new chat, type hello world and send."  (speech-to-text 212 ms, 340 ms after you let go)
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
| "Open YouTube" / "Search for longevity labs on Google" | websites | fast |
| "Open the Claude app" | the desktop app instead of the website | fast |
| "Summarize all my Claude chats" | opens your recent chats one by one, reads them, speaks a summary | brain |
| "Ask Claude and Gemini what drives brain aging and tell me where they disagree" | asks both, waits, compares | brain |
| "What's on my screen?" | reads the front window's text and explains it | brain |
| "Stop" | stops talking | fast |

Speech-to-text often hears "Claude" as "cloud". Sarathi knows this and treats
"go to cloud" as Claude.

---

## Settings

Everything lives in `~/.sarathi/.env` (see `.env.example`). The ones you'll touch:

| Setting | Default | Notes |
|---|---|---|
| `SARATHI_HOTKEY` | `right_option` | also `right_command`, `right_control`, `fn`, `f13`...`f19` |
| `SARATHI_MODEL` | `claude-opus-5-5` | `claude-haiku-5-5` is the fastest and cheapest brain |
| `SARATHI_EFFORT` | `low` | how hard the brain thinks: `low` is quickest |
| `SARATHI_FAST` | `0` | `1` = fast mode on Opus 5.5: up to 2.5x faster replies at 2x the price |
| `SARATHI_SPEAK` | `1` | `0` to only print replies |
| `SARATHI_STT_MODEL` | turbo | e.g. `mlx-community/whisper-small.en-mlx` for even faster, less accurate |

About the brain: it uses the Claude Messages API with a tool loop that runs on
your Mac, because every tool touches your own screen and each round trip has to
be short. It turns on Anthropic's server-side fallback, so if a safety
classifier declines a request, Claude retries it on the recommended fallback
model. (Claude Managed Agents, where Anthropic hosts the agent loop in the cloud,
is the other way to build an agent; it's a poor fit here because the hands are
on your machine.)

---

## What's inside

```
sarathi/
  router.py        fast path: spoken command -> steps, no AI (the speed)
  brain.py         Claude tool loop for everything else
  tools.py         the 15 actions; the router and the brain share them
  browser.py       Chrome DevTools driver: tabs, chats, typing, reading
  sites.py         Claude / ChatGPT / Gemini profiles (add more in a few lines)
  voice.py         mic + local Whisper
  app.py           ties it together, prints timings
  platforms/
    macos.py       keys, paste-typing, push-to-talk key, screen reading, voice
    windows.py     the Windows version of the same (preview)
tests/             66 tests: router phrasing, a real Chrome against a fake chat site, the brain loop
```

To add a site such as Perplexity, add one `Site(...)` entry and its spoken
aliases in `sites.py`. Every action works on it at once.

Run the tests: `pip install -r requirements-dev.txt && python -m pytest tests`.

---

## What was tested, honestly

- **Tested (66 passing):** the router on 52 real phrasings; the browser driver
  in real headless Chrome against a fake chat site built like Claude's (open
  chat by name, new chat, type, send, wait for a streamed answer, read several
  chats); the brain's tool loop, error handling and fast-path hand-off with a
  stand-in for the API.
- **Not yet run on a real Mac:** the macOS layer (push-to-talk key, key presses,
  paste, screen reading), the microphone, Whisper, and the live Claude, ChatGPT
  and Gemini sites. The code follows Apple's documented APIs, but the first run
  on your MacBook is the real test. Expect small fixes, mostly in how each site's
  page is laid out.
- The live sites change their layouts from time to time. Sarathi avoids
  site-specific selectors (it finds "the lowest text box on the page" and "links
  that look like chats"), so most redesigns won't break it.

---

## Privacy and safety

- Your voice is transcribed on your Mac. Only commands the fast path can't
  handle are sent to Claude, as text.
- The mic stream stays open while Sarathi runs (so your first word is never cut
  off), and macOS shows the orange dot. Audio is only kept while you hold the
  talk key, and never saved to disk.
- Sarathi's Chrome has a DevTools port open on `127.0.0.1:9222`. Other programs
  on your Mac can use it to control that browser too, so only run software you
  trust while Sarathi's Chrome is open, and quit it when you're done.

---

## The road ahead

```mermaid
flowchart LR
    V1["v1 Mac<br/>voice + Chrome + Mac apps"] --> V2["v2 Windows<br/>swap one file"]
    V2 --> V3["v3 Phone<br/>Android: full control<br/>iPhone: remote + Shortcuts"]
    V3 --> V4["v4 Thought<br/>BCI decoder -> same pipeline"]
```

**Windows.** The router, the brain, the browser driver and the speech engine are
shared. Only `platforms/windows.py` changes, and a first version is already
there (keys, paste-typing, push-to-talk, speech). Still to build: reading other
apps' text through Windows UI Automation.

**Phone.**
- *Android:* an Accessibility Service can see and tap any app, so the full
  Sarathi fits. Build the hands in Kotlin, keep the same brain.
- *iPhone:* apps can't control other apps, so take a different road. (1) Make the
  phone the microphone and remote for your Mac: speak into the phone, the Mac
  acts. (2) Use Shortcuts and App Intents so Siri can trigger Sarathi actions.
  (3) Drive the Claude, ChatGPT and Gemini websites inside Sarathi's own
  in-app browser, which it fully controls.

**Thought.** Look at `app.py`: everything after "heard:" takes plain text.
Voice is just one way to produce that text. A brain-computer interface that
decodes intent into words, or even into a direct step like `open_site(claude)`,
plugs into `Sarathi.handle()` or straight into the tools, and the rest of the
machine is ready for it today.
