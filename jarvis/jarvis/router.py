"""Fast path: turns common spoken commands straight into actions, with no AI
call. This is where the "milliseconds" feel comes from.

    "go to claude, new chat, type hello world and send"
        -> open_site(claude) -> new_chat(claude) -> type_text("hello world") -> send

If any part of a command is not understood, route() returns None and the whole
command goes to the Claude brain instead. Nothing is half-done by guesswork.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from .sites import SITE_WORD, resolve_site


@dataclass
class Step:
    tool: str
    args: dict = field(default_factory=dict)

    def __repr__(self) -> str:  # compact for logs and tests
        inner = ", ".join(f"{k}={v!r}" for k, v in self.args.items())
        return f"{self.tool}({inner})"


VERBS = (
    r"open|go|switch|launch|start|new|create|type|dictate|send|submit|press|hit|scroll|"
    r"ask|tell|search|google|close|show|find|pull|jump|take|bring|summari[sz]e|read"
)

_SPLIT = re.compile(
    rf"(?:\s*,\s*(?:and\s+then|then|and|after\s+that)?\s*|\s+(?:and\s+then|then|and|after\s+that)\s+|\.\s+)"
    rf"(?=(?:{VERBS})\b)",
    re.IGNORECASE,
)

_LEAD = re.compile(
    r"^(?:(?:hey|ok|okay|yo|hi)[\s,]+)?(?:jarvis|jarvas|jervis|javis|travis)?[\s,]*"
    r"(?:(?:please|can\s+you|could\s+you|would\s+you|will\s+you|i\s+want\s+you\s+to|"
    r"i\s+need\s+you\s+to|let's|lets|just|now|okay|ok|so)[\s,]+)*",
    re.IGNORECASE,
)
_TRAIL = re.compile(r"(?:[\s,]+(?:please|for\s+me|now|thanks|thank\s+you))+[.!?]*$", re.IGNORECASE)

SEND_CLAUSE = re.compile(
    r"^(?:send|send\s+it|send\s+that|send\s+this|send\s+(?:the\s+)?message|submit|submit\s+it|"
    r"hit\s+enter|press\s+enter|hit\s+send|press\s+send|hit\s+return|press\s+return)$",
    re.IGNORECASE,
)

KEY_WORDS = {
    "command": "cmd", "cmd": "cmd", "control": "ctrl", "ctrl": "ctrl", "shift": "shift",
    "option": "option", "alt": "option", "enter": "enter", "return": "enter",
    "escape": "escape", "esc": "escape", "tab": "tab", "space": "space", "spacebar": "space",
    "delete": "delete", "backspace": "delete", "up": "up", "down": "down", "left": "left",
    "right": "right", "home": "home", "end": "end",
}

TAB_KEYS = {
    "new tab": "cmd+t",
    "open a new tab": "cmd+t",
    "open new tab": "cmd+t",
    "close tab": "cmd+w",
    "close this tab": "cmd+w",
    "close the tab": "cmd+w",
    "next tab": "ctrl+tab",
    "previous tab": "ctrl+shift+tab",
    "go back": "cmd+[",
    "back": "cmd+[",
    "go forward": "cmd+]",
    "reload": "cmd+r",
    "refresh": "cmd+r",
    "reload the page": "cmd+r",
    "refresh the page": "cmd+r",
    "undo": "cmd+z",
    "redo": "cmd+shift+z",
    "select all": "cmd+a",
    "copy": "cmd+c",
    "copy that": "cmd+c",
    "paste": "cmd+v",
    "paste it": "cmd+v",
}

WEBSITES = {
    "youtube": "https://www.youtube.com",
    "gmail": "https://mail.google.com",
    "google": "https://www.google.com",
    "google calendar": "https://calendar.google.com",
    "google drive": "https://drive.google.com",
    "google docs": "https://docs.google.com",
    "github": "https://github.com",
    "linkedin": "https://www.linkedin.com",
    "twitter": "https://x.com",
    "x": "https://x.com",
    "instagram": "https://www.instagram.com",
    "perplexity": "https://www.perplexity.ai",
    "notion": "https://www.notion.so",
}

# Words that mean "this is not an app name" for "open X".
NOT_APPS = re.compile(
    r"\b(chat|chats|conversation|thread|this|that|it|file|folder|email|mail\s+from|message|"
    r"document|link|page|tab|window|last|first|recent|my\s+\w+\s+chat|summary|new)\b",
    re.IGNORECASE,
)

S = SITE_WORD


def normalize(text: str) -> str:
    text = re.sub(r"\s+", " ", text).strip()
    text = _LEAD.sub("", text, count=1)
    if not re.search(r"\b(?:type|dictate|ask|tell)\b", text, re.IGNORECASE):
        text = _TRAIL.sub("", text)  # never trim words off dictated text
    return text.strip()


def _strip_end(clause: str) -> str:
    return re.sub(r"[\s.,!;:]+$", "", clause.strip())


def split_clauses(text: str) -> list[str]:
    parts = [p for p in _SPLIT.split(text) if p and p.strip()]
    clauses: list[str] = []
    for i, part in enumerate(parts):
        part = part.strip()
        verb = part.split(" ", 1)[0].lower()
        if verb in ("type", "dictate", "ask", "tell"):
            # Dictated text swallows everything after it, except a final "send".
            rest = parts[i + 1 :]
            send_tail = []
            while rest and SEND_CLAUSE.match(_strip_end(rest[-1])):
                send_tail.insert(0, _strip_end(rest.pop()))
            payload = part
            for r in rest:
                payload += " and " + r.strip()
            clauses.append(payload)
            clauses.extend(send_tail)
            return clauses
        clauses.append(_strip_end(part))
    return clauses


def _key_combo(spoken: str) -> str | None:
    words = re.findall(r"[a-z0-9]+", spoken.lower().replace("+", " "))
    words = [w for w in words if w not in ("key", "keys", "the", "and", "plus", "button")]
    if not words:
        return None
    out = []
    i = 0
    while i < len(words):
        w = words[i]
        if w == "page" and i + 1 < len(words) and words[i + 1] in ("up", "down"):
            out.append("page" + words[i + 1])
            i += 2
            continue
        if w in KEY_WORDS:
            out.append(KEY_WORDS[w])
        elif re.fullmatch(r"[a-z0-9]", w) or re.fullmatch(r"f\d{1,2}", w):
            out.append(w)
        else:
            return None
        i += 1
    return "+".join(out)


def _clause_steps(clause: str, ctx: dict) -> list[Step] | None:
    low = clause.lower()
    site = ctx.get("site")

    # "stop" / "cancel"
    if re.fullmatch(r"(?:stop|cancel|never\s*mind|nevermind|shut\s+up|be\s+quiet|quiet|silence)", low):
        return [Step("stop", {})]

    # send
    if SEND_CLAUSE.match(low):
        return [Step("send", {"site": site} if site else {})]

    # new chat [in <site>] / new <site> chat
    m = re.fullmatch(
        rf"(?:(?:open|start|create|make|begin)\s+)?(?:a\s+|up\s+a\s+)?(?:new|fresh|another|brand\s+new)\s+"
        rf"(?:({S})\s+)?(?:chat|conversation|thread)(?:\s+(?:in|on|with|at)\s+(?:my\s+)?({S}))?",
        low,
    )
    if m:
        named = resolve_site(m.group(1) or m.group(2))
        if named:
            ctx["site"] = named.key
        target = named.key if named else site
        return [Step("new_chat", {"site": target} if target else {})]

    # open / go to <site> [app]
    m = re.fullmatch(
        rf"(?:(?:open|go\s+to|go|switch\s+to|switch|launch|show(?:\s+me)?|bring\s+up|pull\s+up|"
        rf"take\s+me\s+to|jump\s+to|back\s+to|go\s+back\s+to|start)\s+)?(?:my\s+|the\s+)?({S})"
        rf"(?:\s+(app|application|desktop\s+app|tab|website|site|web|on\s+the\s+web|chat))?",
        low,
    )
    if m:
        named = resolve_site(m.group(1))
        if named:
            if m.group(2) and "app" in m.group(2):
                ctx["site"] = None
                return [Step("open_app", {"name": named.name})]
            ctx["site"] = named.key
            return [Step("open_site", {"site": named.key})]

    # open the chat about X / go to my X chat
    m = re.fullmatch(
        rf"(?:open|go\s+to|switch\s+to|show(?:\s+me)?|find|pull\s+up|jump\s+to|take\s+me\s+to)\s+"
        rf"(?:my\s+|the\s+)?(?:({S})\s+)?(?:chat|conversation|thread)\s+"
        rf"(?:about|on|called|named|titled|for|regarding|with|where\s+we\s+talked\s+about)\s+(.+?)"
        rf"(?:\s+(?:in|on)\s+({S}))?",
        low,
    )
    if not m:
        m2 = re.fullmatch(
            rf"(?:open|go\s+to|switch\s+to|show(?:\s+me)?|pull\s+up|jump\s+to)\s+(?:my|the)\s+(.+?)\s+"
            rf"(?:chat|conversation|thread)(?:\s+(?:in|on)\s+({S}))?",
            low,
        )
        if m2 and not resolve_site(m2.group(1)) and not re.match(r"^(new|last|latest|recent)\b", m2.group(1)):
            named = resolve_site(m2.group(2))
            query = m2.group(1)
        else:
            named, query = None, None
    else:
        named = resolve_site(m.group(1) or m.group(3))
        query = m.group(2)
    if query:
        if named:
            ctx["site"] = named.key
        target = named.key if named else site
        args = {"query": query}
        if target:
            args["site"] = target
        return [Step("open_chat", args)]

    # type <text> [and send]
    m = re.match(r"^(?:type|dictate)(?:\s+out|\s+in)?\s+(.+)$", clause, re.IGNORECASE | re.DOTALL)
    if m:
        text = m.group(1).strip()
        text = re.sub(r"\.$", "", text)  # Whisper adds a full stop to everything
        if not text:
            return None
        return [Step("type_text", {"text": text, **({"site": site} if site else {})})]

    # ask <site> [to] <prompt>
    m = re.match(rf"^(?:ask|tell|prompt)\s+(?:my\s+)?({S})[\s,]+(?:to\s+)?(.+)$", clause, re.IGNORECASE | re.DOTALL)
    if m:
        named = resolve_site(m.group(1))
        prompt = re.sub(r"\.$", "", m.group(2).strip())
        if not named or not prompt:
            return None
        # "...and tell me what it says" needs reading and summarizing: brain's job.
        if re.search(r"\b(?:tell|read|say|give)\s+(?:me|it\s+back|back)\b|\bwhat\s+(?:it|they)\s+says?\b", prompt, re.I):
            return None
        ctx["site"] = named.key
        return [Step("ask", {"site": named.key, "prompt": prompt})]

    # tabs, back, undo, copy, paste...
    if low in TAB_KEYS:
        return [Step("press_keys", {"keys": TAB_KEYS[low]})]

    # press / hit <keys>
    m = re.fullmatch(r"(?:press|hit|tap)\s+(.+)", low)
    if m:
        combo = _key_combo(m.group(1))
        return [Step("press_keys", {"keys": combo})] if combo else None

    # scroll
    m = re.fullmatch(r"scroll\s+(up|down)(?:\s+(?:a\s+)?(little|bit|lot|more|all\s+the\s+way))?", low)
    if m:
        amount = {"little": 3, "bit": 3, "lot": 15, "all the way": 60}.get(m.group(2) or "", 8)
        return [Step("scroll", {"direction": m.group(1), "amount": amount})]

    # search the web / youtube
    m = re.fullmatch(
        r"(?:search|google|look\s+up)\s+(?:(?:on\s+)?(google|youtube)\s+)?(?:for\s+)?(.+?)"
        r"(?:\s+(?:on|in)\s+(google|youtube))?",
        low,
    )
    if m:
        query = m.group(2)
        if "youtube" in (m.group(1), m.group(3)):
            url = "https://www.youtube.com/results?search_query=" + re.sub(r"\s+", "+", query)
        else:
            url = "https://www.google.com/search?q=" + re.sub(r"\s+", "+", query)
        return [Step("open_url", {"url": url})]

    # open <website.com>
    m = re.fullmatch(r"(?:open|go\s+to|launch)\s+(?:the\s+)?([a-z0-9-]+(?:\s*(?:\.|dot)\s*[a-z]{2,})+)", low)
    if m:
        url = re.sub(r"\s*(?:\.|dot)\s*", ".", m.group(1))
        return [Step("open_url", {"url": url})]

    # open a well-known website by name
    m = re.fullmatch(r"(?:open|go\s+to|launch|show\s+me|pull\s+up)\s+(?:the\s+|my\s+)?([a-z ]+?)(?:\s+website)?", low)
    if m and m.group(1) in WEBSITES:
        return [Step("open_url", {"url": WEBSITES[m.group(1)]})]

    # open <app>
    m = re.fullmatch(
        r"(?:open|launch|start|switch\s+to|go\s+to|bring\s+up)\s+(?:the\s+|my\s+)?"
        r"([a-z0-9][a-z0-9 .&+'-]{1,40}?)(?:\s+app)?",
        low,
    )
    if m and not NOT_APPS.search(m.group(1)) and len(m.group(1).split()) <= 4:
        ctx["site"] = None
        name = m.group(1).strip()
        return [Step("open_app", {"name": " ".join(w.capitalize() for w in name.split())})]

    return None


def route(text: str) -> list[Step] | None:
    """Return the steps for a command, or None to hand it to the brain."""
    text = normalize(text)
    if not text:
        return None
    clauses = split_clauses(text)
    steps: list[Step] = []
    ctx: dict = {"site": None}
    for clause in clauses:
        clause_steps = _clause_steps(clause, ctx)
        if clause_steps is None:
            return None
        steps.extend(clause_steps)
    return steps or None
