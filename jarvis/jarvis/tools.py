"""The actions Jarvis can take. The fast-path router and the Claude brain both
call these same tools, so they behave the same whichever one decides."""

from __future__ import annotations

import json
import time

from .browser import BrowserError, ChatDriver
from .platforms.base import OSAdapter
from .sites import SITES

SITE_ENUM = list(SITES)
DESKTOP_CHAT_APPS = {"Claude", "ChatGPT"}


class ToolError(RuntimeError):
    pass


def _site_prop(desc: str = "Which AI site. Leave out to use the current one.") -> dict:
    return {"type": "string", "enum": SITE_ENUM, "description": desc}


# Tool definitions sent to Claude. Keep this list stable: it is part of the
# cached prompt prefix.
TOOL_SCHEMAS: list[dict] = [
    {
        "name": "open_site",
        "description": "Bring an AI chat site (Claude, ChatGPT, Gemini) to the front in Jarvis's browser.",
        "input_schema": {
            "type": "object",
            "properties": {"site": _site_prop("Which AI site.")},
            "required": ["site"],
        },
    },
    {
        "name": "new_chat",
        "description": "Start a new chat on an AI site (or in the front desktop chat app).",
        "input_schema": {"type": "object", "properties": {"site": _site_prop()}},
    },
    {
        "name": "list_chats",
        "description": "List the titles of recent chats in an AI site's sidebar, newest first.",
        "input_schema": {
            "type": "object",
            "properties": {
                "site": _site_prop(),
                "limit": {"type": "integer", "description": "Max chats to list (default 30)."},
            },
        },
    },
    {
        "name": "open_chat",
        "description": "Open a saved chat whose title best matches the query.",
        "input_schema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Words from the chat's title."},
                "site": _site_prop(),
            },
            "required": ["query"],
        },
    },
    {
        "name": "type_text",
        "description": "Type text into the message box of the current AI site, or into the front app.",
        "input_schema": {
            "type": "object",
            "properties": {"text": {"type": "string"}, "site": _site_prop()},
            "required": ["text"],
        },
    },
    {
        "name": "send",
        "description": "Send the message that was typed (presses Enter).",
        "input_schema": {"type": "object", "properties": {"site": _site_prop()}},
    },
    {
        "name": "ask",
        "description": (
            "One step: open a new chat on a site, type the prompt, send it. With wait=true, "
            "waits for the full answer and returns the end of the page text so you can report it."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "site": _site_prop("Which AI site."),
                "prompt": {"type": "string"},
                "new_chat": {"type": "boolean", "description": "Default true."},
                "wait": {"type": "boolean", "description": "Wait for and return the answer. Default false."},
            },
            "required": ["site", "prompt"],
        },
    },
    {
        "name": "read_page",
        "description": "Read the text of the open chat or web page in Jarvis's browser.",
        "input_schema": {
            "type": "object",
            "properties": {"site": _site_prop(), "max_chars": {"type": "integer"}},
        },
    },
    {
        "name": "read_chats",
        "description": (
            "Open the most recent chats on a site one by one and return each one's title and text. "
            "Use this to summarize or search across chats."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "site": _site_prop(),
                "limit": {"type": "integer", "description": "How many chats (default 8, max 25)."},
            },
        },
    },
    {
        "name": "wait_for_reply",
        "description": "Wait until the AI on the current site finishes answering; returns the end of the page.",
        "input_schema": {"type": "object", "properties": {"site": _site_prop()}},
    },
    {
        "name": "open_app",
        "description": "Open or switch to a Mac app by name (e.g. Notes, Slack, Claude, ChatGPT desktop app).",
        "input_schema": {
            "type": "object",
            "properties": {"name": {"type": "string"}},
            "required": ["name"],
        },
    },
    {
        "name": "open_url",
        "description": "Open a web address in a new tab of Jarvis's browser.",
        "input_schema": {
            "type": "object",
            "properties": {"url": {"type": "string"}},
            "required": ["url"],
        },
    },
    {
        "name": "press_keys",
        "description": "Press a key or shortcut in the front app, e.g. 'enter', 'escape', 'cmd+shift+t'.",
        "input_schema": {
            "type": "object",
            "properties": {"keys": {"type": "string"}},
            "required": ["keys"],
        },
    },
    {
        "name": "scroll",
        "description": "Scroll the front window.",
        "input_schema": {
            "type": "object",
            "properties": {
                "direction": {"type": "string", "enum": ["up", "down"]},
                "amount": {"type": "integer"},
            },
            "required": ["direction"],
        },
    },
    {
        "name": "read_screen",
        "description": "Read the visible text of the front app's window (any Mac app).",
        "input_schema": {"type": "object", "properties": {}},
    },
]


def _clip(text: str, limit: int = 26) -> str:
    text = " ".join(str(text).split())
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def _site_name(key) -> str:
    site = SITES.get(str(key or "").lower())
    return site.name if site else ""


def describe(tool: str, args: dict | None = None) -> str:
    """A short label for the HUD: 'Open Claude', 'Type "hello world"', 'Send'."""
    a = args or {}
    site = _site_name(a.get("site"))
    if tool == "open_site":
        return f"Open {site or 'site'}"
    if tool == "new_chat":
        return "New chat"
    if tool == "list_chats":
        return "List chats"
    if tool == "open_chat":
        return f'Open chat “{_clip(a.get("query", ""), 22)}”'
    if tool == "type_text":
        return f'Type “{_clip(a.get("text", ""))}”'
    if tool == "send":
        return "Send"
    if tool == "ask":
        return f"Ask {site or 'AI'}"
    if tool == "read_page":
        return "Read the page"
    if tool == "read_chats":
        n = a.get("limit")
        return f"Read {n} chats" if n else "Read chats"
    if tool == "wait_for_reply":
        return "Wait for the reply"
    if tool == "open_app":
        return f"Open {_clip(a.get('name', 'app'), 22)}"
    if tool == "open_url":
        url = str(a.get("url", ""))
        host = url.split("://", 1)[-1].split("/", 1)[0].removeprefix("www.")
        return f"Open {_clip(host or url, 24)}"
    if tool == "press_keys":
        return f"Press {_clip(a.get('keys', ''), 20)}"
    if tool == "scroll":
        return f"Scroll {a.get('direction', 'down')}"
    if tool == "read_screen":
        return "Read the screen"
    if tool == "stop":
        return "Stop"
    return tool.replace("_", " ").capitalize()


class Toolbox:
    def __init__(self, os_adapter: OSAdapter, driver: ChatDriver):
        self.os = os_adapter
        self.driver = driver
        # Where the last action happened: "browser" or "desktop".
        self.surface = "browser"

    # -- helpers ------------------------------------------------------------ #

    def _browser_in_front(self) -> bool:
        pid = self.os.frontmost_pid()
        if pid is None or self.driver.browser.pid is None:
            return self.surface == "browser"
        return pid == self.driver.browser.pid

    def _raise_browser(self) -> None:
        pid = self.driver.browser.pid
        if pid and self.os.frontmost_pid() not in (None, pid):
            self.os.focus_pid(pid)
        self.surface = "browser"

    # -- dispatcher --------------------------------------------------------- #

    def run(self, name: str, args: dict | None) -> str:
        args = dict(args or {})
        handler = getattr(self, f"t_{name}", None)
        if handler is None or name not in {t["name"] for t in TOOL_SCHEMAS} | {"stop"}:
            raise ToolError(f"Unknown tool {name}")
        try:
            result = handler(**args)
        except TypeError as exc:
            raise ToolError(f"Bad arguments for {name}: {exc}") from exc
        except (BrowserError, RuntimeError, ValueError, NotImplementedError, OSError) as exc:
            raise ToolError(str(exc)) from exc
        if not isinstance(result, str):
            result = json.dumps(result, ensure_ascii=False)
        return result

    # -- tools -------------------------------------------------------------- #

    def t_stop(self) -> str:
        self.os.stop_speaking()
        return "Stopped."

    def t_open_site(self, site: str) -> str:
        found, _ = self.driver.go(site)
        self._raise_browser()
        return f"{found.name} is up."

    def t_new_chat(self, site: str | None = None) -> str:
        if site is None and not self._browser_in_front():
            front = self.os.frontmost_app()
            if front in DESKTOP_CHAT_APPS or self.surface == "desktop":
                # The Claude and ChatGPT desktop apps use Cmd+N for a new chat.
                self.os.hotkey("cmd+n")
                return "New chat."
        msg = self.driver.new_chat(site)
        self._raise_browser()
        return msg

    def t_list_chats(self, site: str | None = None, limit: int = 30) -> str:
        chats = self.driver.list_chats(site, limit=max(1, min(int(limit), 200)))
        self._raise_browser()
        if not chats:
            return "No chats visible in the sidebar."
        return "\n".join(f"{i + 1}. {c.title}" for i, c in enumerate(chats))

    def t_open_chat(self, query: str, site: str | None = None) -> str:
        msg = self.driver.open_chat(query, site)
        self._raise_browser()
        return msg

    def t_type_text(self, text: str, site: str | None = None) -> str:
        if site is not None or self._browser_in_front():
            msg = self.driver.type_text(text, site)
            self._raise_browser()
            return msg
        self.os.type_text(text)
        self.surface = "desktop"
        return "Typed."

    def t_send(self, site: str | None = None) -> str:
        if site is not None or self._browser_in_front():
            return self.driver.send(site)
        self.os.hotkey("enter")
        return "Sent."

    def t_ask(self, site: str, prompt: str, new_chat: bool = True, wait: bool = False) -> str:
        self.driver.go(site)
        self._raise_browser()
        return self.driver.ask(prompt, site, new_chat=new_chat, wait=wait)

    def t_read_page(self, site: str | None = None, max_chars: int = 20000) -> str:
        page = self.driver.read(max_chars=max(500, min(int(max_chars), 60000)), site_key=site)
        return f"[{page['title']}] {page['url']}\n{page['text']}"

    def t_read_chats(self, site: str | None = None, limit: int = 8) -> str:
        self._raise_browser()
        chats = self.driver.read_chats(site, limit=max(1, min(int(limit), 25)))
        if not chats:
            return "No chats found."
        return "\n\n".join(f"=== {c['title']} ===\n{c['text']}" for c in chats)

    def t_wait_for_reply(self, site: str | None = None) -> str:
        return self.driver.wait_for_reply(site_key=site)[-6000:]

    def t_open_app(self, name: str) -> str:
        msg = self.os.open_app(name)
        self.surface = "desktop"
        return msg

    def t_open_url(self, url: str) -> str:
        msg = self.driver.open_url(url)
        self._raise_browser()
        return msg

    def t_press_keys(self, keys: str) -> str:
        self.os.hotkey(keys)
        return f"Pressed {keys}."

    def t_scroll(self, direction: str, amount: int = 8) -> str:
        self.os.scroll(direction, int(amount))
        return f"Scrolled {direction}."

    def t_read_screen(self) -> str:
        time.sleep(0.05)
        return self.os.read_screen()
