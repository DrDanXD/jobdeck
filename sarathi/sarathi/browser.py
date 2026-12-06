"""Drives Chrome over the Chrome DevTools Protocol (CDP).

Why CDP and not clicking pixels: it talks to the page directly, so every
action takes milliseconds, it can read every chat, and the same code runs on
Mac, Windows and Linux.

Sarathi starts its own Chrome window with a separate profile
(~/.sarathi/browser-profile). Log in to Claude, ChatGPT and Gemini there once;
the logins are remembered.
"""

from __future__ import annotations

import difflib
import itertools
import json
import re
import shutil
import subprocess
import threading
import time
import urllib.parse
import urllib.request
from dataclasses import dataclass
from pathlib import Path

import websocket  # websocket-client

from .sites import SITES, Site, site_for_url


class BrowserError(RuntimeError):
    pass


# --------------------------------------------------------------------------- #
# Low-level CDP
# --------------------------------------------------------------------------- #


class Tab:
    """One browser tab with its own DevTools websocket."""

    def __init__(self, info: dict):
        self.id: str = info["id"]
        self.url: str = info.get("url", "")
        self.title: str = info.get("title", "")
        self.ws_url: str = info["webSocketDebuggerUrl"]
        self._ws: websocket.WebSocket | None = None
        self._ids = itertools.count(1)
        self._lock = threading.Lock()

    def _connect(self) -> websocket.WebSocket:
        if self._ws is None:
            # suppress_origin: Chrome refuses DevTools websockets that send an
            # Origin header unless it was started with --remote-allow-origins.
            self._ws = websocket.create_connection(self.ws_url, timeout=10, suppress_origin=True)
        return self._ws

    def call(self, method: str, params: dict | None = None, timeout: float = 15) -> dict:
        with self._lock:
            ws = self._connect()
            msg_id = next(self._ids)
            ws.send(json.dumps({"id": msg_id, "method": method, "params": params or {}}))
            deadline = time.monotonic() + timeout
            while True:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise BrowserError(f"{method} timed out")
                ws.settimeout(remaining)
                try:
                    raw = ws.recv()
                except websocket.WebSocketTimeoutException as exc:
                    raise BrowserError(f"{method} timed out") from exc
                except (websocket.WebSocketException, OSError) as exc:
                    self._ws = None
                    raise BrowserError(f"lost connection to tab: {exc}") from exc
                msg = json.loads(raw)
                if msg.get("id") != msg_id:
                    continue  # an event, not our reply
                if "error" in msg:
                    raise BrowserError(f"{method}: {msg['error'].get('message')}")
                return msg.get("result", {})

    def js(self, expression: str, timeout: float = 15):
        result = self.call(
            "Runtime.evaluate",
            {"expression": expression, "returnByValue": True, "awaitPromise": True},
            timeout=timeout,
        )
        if "exceptionDetails" in result:
            details = result["exceptionDetails"]
            text = details.get("exception", {}).get("description") or details.get("text")
            raise BrowserError(f"page script failed: {text}")
        return result.get("result", {}).get("value")

    def insert_text(self, text: str) -> None:
        self.call("Input.insertText", {"text": text})

    def press_enter(self) -> None:
        for kind in ("keyDown", "keyUp"):
            params = {
                "type": kind,
                "key": "Enter",
                "code": "Enter",
                "windowsVirtualKeyCode": 13,
                "nativeVirtualKeyCode": 13,
            }
            if kind == "keyDown":
                params["text"] = "\r"
            self.call("Input.dispatchKeyEvent", params)

    def close(self) -> None:
        if self._ws is not None:
            try:
                self._ws.close()
            finally:
                self._ws = None


class Browser:
    """Finds, starts and talks to the Chrome instance Sarathi controls."""

    def __init__(self, port: int = 9222, browser_path: str = "", profile_dir: str = ""):
        self.port = port
        self.browser_path = browser_path
        self.profile_dir = profile_dir
        self.pid: int | None = None
        self._tabs: dict[str, Tab] = {}

    # -- HTTP endpoints ---------------------------------------------------- #

    def _http(self, path: str, method: str = "GET", timeout: float = 2.0):
        req = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", method=method)
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = resp.read().decode()
        try:
            return json.loads(body)
        except json.JSONDecodeError:
            return body

    def is_up(self) -> bool:
        try:
            self._http("/json/version", timeout=0.4)
            return True
        except OSError:
            return False

    def ensure(self) -> None:
        if self.is_up():
            if self.pid is None:
                self.pid = self._find_pid()
            return
        self.launch()

    def _chrome_args(self, remote_control: bool = True) -> list[str]:
        path = self.browser_path
        if not path or not (Path(path).exists() or shutil.which(path)):
            raise BrowserError(
                f"Could not find Chrome at '{path}'. Install Google Chrome or set SARATHI_BROWSER."
            )
        Path(self.profile_dir).mkdir(parents=True, exist_ok=True)
        args = [path, f"--user-data-dir={self.profile_dir}", "--no-first-run", "--no-default-browser-check"]
        if remote_control:
            args.insert(1, f"--remote-debugging-port={self.port}")
        return args

    def open_for_login(self, urls: list[str]) -> None:
        """Open Sarathi's Chrome profile *without* remote control, so Google and
        the AI sites treat it as a normal browser while you sign in."""
        subprocess.Popen(
            self._chrome_args(remote_control=False) + urls,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
        )

    def launch(self) -> None:
        args = self._chrome_args()
        proc = subprocess.Popen(
            args,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            start_new_session=True,  # keep Chrome open when Sarathi quits
        )
        self.pid = proc.pid
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            if self.is_up():
                return
            time.sleep(0.1)
        raise BrowserError("Chrome started but its DevTools port never opened.")

    def _find_pid(self) -> int | None:
        if not shutil.which("pgrep"):
            return None
        try:
            out = subprocess.run(
                ["pgrep", "-o", "-f", f"remote-debugging-port={self.port}"],
                capture_output=True,
                text=True,
                timeout=2,
            ).stdout.strip()
            return int(out.splitlines()[0]) if out else None
        except (OSError, ValueError, subprocess.SubprocessError):
            return None

    # -- tabs --------------------------------------------------------------- #

    def tabs(self) -> list[Tab]:
        infos = self._http("/json/list")
        live: dict[str, Tab] = {}
        result = []
        for info in infos:
            if info.get("type") != "page" or "webSocketDebuggerUrl" not in info:
                continue
            tab = self._tabs.get(info["id"]) or Tab(info)
            tab.url, tab.title = info.get("url", ""), info.get("title", "")
            live[tab.id] = tab
            result.append(tab)
        for gone in set(self._tabs) - set(live):
            self._tabs[gone].close()
        self._tabs = live
        return result

    def active_tab(self) -> Tab | None:
        # /json/list returns tabs most-recently-focused first.
        tabs = self.tabs()
        return tabs[0] if tabs else None

    def find_tab(self, host: str) -> Tab | None:
        for tab in self.tabs():
            if f"//{host}" in tab.url or f".{host}" in tab.url:
                return tab
        return None

    def new_tab(self, url: str) -> Tab:
        quoted = urllib.parse.quote(url, safe=":/?=&%#")
        try:
            info = self._http(f"/json/new?{quoted}", method="PUT")
        except OSError:
            info = self._http(f"/json/new?{quoted}")  # older Chrome wants GET
        tab = Tab(info)
        self._tabs[tab.id] = tab
        return tab

    def activate(self, tab: Tab) -> None:
        self._http(f"/json/activate/{tab.id}")


# --------------------------------------------------------------------------- #
# Page scripts (generic: they work on Claude, ChatGPT and Gemini alike)
# --------------------------------------------------------------------------- #

_JS_VISIBLE = """
const __vis = (el) => {
  const r = el.getBoundingClientRect();
  const s = getComputedStyle(el);
  return r.width > 30 && r.height > 8 && s.visibility !== 'hidden' && s.display !== 'none'
         && !el.closest('[aria-hidden="true"]');
};
"""

JS_FOCUS_COMPOSER = (
    "(() => {"
    + _JS_VISIBLE
    + """
  const cands = [...document.querySelectorAll('[contenteditable="true"], textarea')]
    .filter(el => __vis(el) && !el.disabled && !el.readOnly);
  if (!cands.length) return false;
  // The message box is the lowest editable box on the screen.
  cands.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom);
  const el = cands[0];
  el.focus();
  if (el.isContentEditable) {
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  } else {
    el.selectionStart = el.selectionEnd = el.value.length;
  }
  return true;
})()"""
)

JS_LIST_CHATS = """
((pattern, limit) => {
  const re = new RegExp(pattern);
  const seen = new Set();
  const out = [];
  for (const a of document.querySelectorAll('a[href]')) {
    let path;
    try { path = new URL(a.href, location.href).pathname; } catch { continue; }
    if (!re.test(path) || seen.has(path)) continue;
    const title = (a.innerText || a.getAttribute('aria-label') || a.title || '').trim().split('\\n')[0];
    if (!title) continue;
    seen.add(path);
    out.push({title: title.slice(0, 120), path});
    if (out.length >= limit) break;
  }
  return out;
})(%s, %d)
"""

JS_CLICK_PATH = """
((path, url) => {
  for (const a of document.querySelectorAll('a[href]')) {
    let p;
    try { p = new URL(a.href, location.href).pathname; } catch { continue; }
    if (p === path) { a.click(); return 'clicked'; }
  }
  location.assign(url);
  return 'navigated';
})(%s, %s)
"""

JS_READ = """
(() => {
  const root = document.querySelector('main') || document.body;
  return {title: document.title, url: location.href, text: (root.innerText || '').trim()};
})()
"""

JS_STATE = """
(() => {
  const root = document.querySelector('main') || document.body;
  const busy = !!document.querySelector(
    'button[aria-label*="Stop" i], button[data-testid*="stop" i], [aria-label*="Stop response" i]');
  return {ready: document.readyState, len: (root.innerText || '').length, busy, url: location.href};
})()
"""


@dataclass
class Chat:
    title: str
    path: str


def _clip(text: str, max_chars: int) -> str:
    """Keep the start and the most recent part of long text."""
    if len(text) <= max_chars:
        return text
    head = max_chars // 3
    tail = max_chars - head
    return text[:head] + "\n...[middle skipped]...\n" + text[-tail:]


def best_match(query: str, chats: list[Chat]) -> tuple[Chat | None, float]:
    """Fuzzy-match a spoken chat name against chat titles. Returns (chat, score 0-1)."""
    q = query.lower().strip()
    q_words = set(re.findall(r"[a-z0-9]+", q))
    best, best_score = None, 0.0
    for chat in chats:
        t = chat.title.lower()
        t_words = set(re.findall(r"[a-z0-9]+", t))
        overlap = len(q_words & t_words) / max(1, len(q_words))
        ratio = difflib.SequenceMatcher(None, q, t).ratio()
        contains = 1.0 if q and q in t else 0.0
        score = max(overlap * 0.9, ratio, contains)
        if score > best_score:
            best, best_score = chat, score
    return best, best_score


# --------------------------------------------------------------------------- #
# High-level driver
# --------------------------------------------------------------------------- #


class ChatDriver:
    """Everything Sarathi does inside AI chat sites."""

    def __init__(self, browser: Browser):
        self.browser = browser
        self.current: Site | None = None

    # -- helpers ------------------------------------------------------------ #

    def _site(self, key: str | None) -> Site:
        if key:
            if key not in SITES:
                raise BrowserError(f"Unknown site '{key}'. Known: {', '.join(SITES)}")
            return SITES[key]
        if self.current:
            return self.current
        tab = self.browser.active_tab()
        site = site_for_url(tab.url) if tab else None
        if site:
            return site
        raise BrowserError("Which site? Say Claude, ChatGPT or Gemini.")

    def _settle(self, tab: Tab, max_wait: float = 6.0, quiet: float = 0.6) -> None:
        """Wait until the page has loaded and its text stops changing."""
        deadline = time.monotonic() + max_wait
        last_len, stable_since = -1, time.monotonic()
        while time.monotonic() < deadline:
            try:
                state = tab.js(JS_STATE, timeout=3)
            except BrowserError:
                time.sleep(0.1)
                continue
            if state["ready"] == "complete" and state["len"] > 0:
                if state["len"] != last_len:
                    last_len, stable_since = state["len"], time.monotonic()
                elif time.monotonic() - stable_since >= quiet:
                    return
            time.sleep(0.08)

    # -- actions -------------------------------------------------------------- #

    def go(self, site_key: str | None = None) -> tuple[Site, Tab]:
        """Bring the site's tab to the front, opening it if needed."""
        self.browser.ensure()
        site = self._site(site_key)
        tab = self.browser.find_tab(site.host)
        if tab is None:
            tab = self.browser.new_tab(site.home)
        self.browser.activate(tab)
        self.current = site
        return site, tab

    def new_chat(self, site_key: str | None = None) -> str:
        site, tab = self.go(site_key)
        try:
            tab.js(JS_CLICK_PATH % (json.dumps(site.new_chat_path), json.dumps(site.new_chat)))
        except BrowserError:
            tab.call("Page.navigate", {"url": site.new_chat})
        return f"Opened a new {site.name} chat."

    def list_chats(self, site_key: str | None = None, limit: int = 30) -> list[Chat]:
        site, tab = self.go(site_key)
        chats: list[Chat] = []
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:  # the sidebar can take a moment to render
            raw = tab.js(JS_LIST_CHATS % (json.dumps(site.chat_path), int(limit))) or []
            chats = [Chat(c["title"], c["path"]) for c in raw]
            if chats:
                break
            time.sleep(0.25)
        return chats

    def open_chat(self, query: str, site_key: str | None = None) -> str:
        site, tab = self.go(site_key)
        chats = self.list_chats(site.key, limit=200)
        chat, score = best_match(query, chats)
        if chat is None or score < 0.45:
            names = "; ".join(c.title for c in chats[:10]) or "none visible"
            raise BrowserError(f"No {site.name} chat matches '{query}'. Recent chats: {names}")
        url = f"{site.origin}{chat.path}"
        tab.js(JS_CLICK_PATH % (json.dumps(chat.path), json.dumps(url)))
        return f"Opened '{chat.title}' in {site.name}."

    def type_text(self, text: str, site_key: str | None = None) -> str:
        site, tab = self.go(site_key)
        deadline = time.monotonic() + 6
        while not tab.js(JS_FOCUS_COMPOSER):
            if time.monotonic() > deadline:
                raise BrowserError(f"Could not find the message box on {site.name}.")
            time.sleep(0.15)
        tab.insert_text(text)
        return f"Typed into {site.name}."

    def send(self, site_key: str | None = None) -> str:
        site, tab = self.go(site_key)
        tab.js(JS_FOCUS_COMPOSER)
        tab.press_enter()
        return f"Sent on {site.name}."

    def read(self, max_chars: int = 20000, site_key: str | None = None) -> dict:
        if site_key or self.current:
            _, tab = self.go(site_key)
        else:
            tab = self.browser.active_tab()
            if tab is None:
                raise BrowserError("No browser tab is open.")
        page = tab.js(JS_READ)
        page["text"] = _clip(page["text"], max_chars)
        return page

    def wait_for_reply(self, timeout: float = 120.0, site_key: str | None = None) -> str:
        """Wait until the AI finishes answering, then return the page text."""
        _, tab = self.go(site_key)
        start = time.monotonic()
        base = tab.js(JS_STATE)["len"]
        last_len, stable_since = base, time.monotonic()
        while time.monotonic() - start < timeout:
            time.sleep(0.4)
            state = tab.js(JS_STATE)
            if state["len"] != last_len:
                last_len, stable_since = state["len"], time.monotonic()
                continue
            grew = state["len"] > base
            if grew and not state["busy"] and time.monotonic() - stable_since > 1.5:
                break
        return self.read(site_key=site_key)["text"]

    def ask(self, prompt: str, site_key: str | None = None, new_chat: bool = True,
            wait: bool = True) -> str:
        if new_chat:
            self.new_chat(site_key)
            self._settle(self.browser.find_tab(self._site(site_key).host), max_wait=4, quiet=0.3)
        self.type_text(prompt, site_key)
        self.send(site_key)
        if not wait:
            return "Asked."
        text = self.wait_for_reply(site_key=site_key)
        # The reply is at the end of the page; return the tail.
        return text[-6000:]

    def read_chats(self, site_key: str | None = None, limit: int = 8,
                   per_chat_chars: int = 3500) -> list[dict]:
        """Open each of the most recent chats in turn and read it."""
        site, tab = self.go(site_key)
        chats = self.list_chats(site.key, limit=limit)
        out = []
        for chat in chats:
            url = f"{site.origin}{chat.path}"
            tab.js(JS_CLICK_PATH % (json.dumps(chat.path), json.dumps(url)))
            time.sleep(0.15)
            self._settle(tab, max_wait=6, quiet=0.5)
            page = tab.js(JS_READ)
            out.append({"title": chat.title, "text": _clip(page["text"], per_chat_chars)})
        return out

    def open_url(self, url: str) -> str:
        self.browser.ensure()
        if not re.match(r"^https?://", url):
            url = "https://" + url
        tab = self.browser.new_tab(url)
        self.browser.activate(tab)
        self.current = site_for_url(url)
        return f"Opened {url}."
