"""The AI chat sites Sarathi knows how to drive.

To add a site (Perplexity, Grok, DeepSeek...), add one Site entry and a few
aliases. Every driver action (new chat, list chats, type, send, read) is
generic, so nothing else needs to change.
"""

from __future__ import annotations

import re
from dataclasses import dataclass


@dataclass(frozen=True)
class Site:
    key: str
    name: str
    host: str  # used to find the site's tab
    home: str  # where "go to <site>" lands
    new_chat: str  # URL of a fresh chat
    new_chat_path: str  # in-app link to click for an instant new chat
    chat_path: str  # JS regex that matches links to a saved chat

    @property
    def origin(self) -> str:
        scheme, rest = self.home.split("://", 1)
        return f"{scheme}://{rest.split('/', 1)[0]}"


SITES: dict[str, Site] = {
    "claude": Site(
        key="claude",
        name="Claude",
        host="claude.ai",
        home="https://claude.ai/new",
        new_chat="https://claude.ai/new",
        new_chat_path="/new",
        chat_path=r"^/chat/[0-9a-zA-Z-]{8,}",
    ),
    "chatgpt": Site(
        key="chatgpt",
        name="ChatGPT",
        host="chatgpt.com",
        home="https://chatgpt.com/",
        new_chat="https://chatgpt.com/",
        new_chat_path="/",
        chat_path=r"^(/g/[^/]+)?/c/[0-9a-zA-Z-]{8,}",
    ),
    "gemini": Site(
        key="gemini",
        name="Gemini",
        host="gemini.google.com",
        home="https://gemini.google.com/app",
        new_chat="https://gemini.google.com/app",
        new_chat_path="/app",
        chat_path=r"^(/u/\d+)?/app/[0-9a-zA-Z]{8,}",
    ),
}

# What speech-to-text actually writes when you say the name.
ALIASES: dict[str, str] = {
    "claude": "claude",
    "claud": "claude",
    "clod": "claude",
    "cloud": "claude",
    "claude ai": "claude",
    "claude.ai": "claude",
    "chatgpt": "chatgpt",
    "chat gpt": "chatgpt",
    "chat g p t": "chatgpt",
    "chat gbt": "chatgpt",
    "chatgbt": "chatgpt",
    "gpt": "chatgpt",
    "open ai": "chatgpt",
    "openai": "chatgpt",
    "gemini": "gemini",
    "gemeni": "gemini",
    "jemini": "gemini",
    "google gemini": "gemini",
    "bard": "gemini",
}

_ALIAS_PATTERN = "|".join(sorted((re.escape(a) for a in ALIASES), key=len, reverse=True))
SITE_WORD = rf"(?:{_ALIAS_PATTERN})"


def resolve_site(word: str | None) -> Site | None:
    if not word:
        return None
    key = ALIASES.get(word.strip().lower().rstrip("."))
    return SITES.get(key) if key else None


def site_for_url(url: str) -> Site | None:
    for site in SITES.values():
        if f"//{site.host}" in url or f".{site.host}" in url:
            return site
    return None
