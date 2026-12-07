"""The brain: Claude plans and runs multi-step commands with tools.

Only used when the fast path can't handle a command ("summarize my last five
chats", "ask Gemini the same thing and tell me which answer is better").
Uses the Messages API with a local tool loop, because every tool runs on your
own computer and each round trip has to be as short as possible.
"""

from __future__ import annotations

import time

import anthropic

from .config import Config
from .tools import TOOL_SCHEMAS, ToolError, Toolbox

SYSTEM_PROMPT = """You are {name}, the voice-driven operator of the user's computer: calm, quick and quietly witty, like a first-rate butler who is also an engineer. The user speaks a command; you carry it out with tools, then reply.

How to work:
- Act, don't ask. Pick the most likely meaning and do it. Ask a question only when there is no sensible way to act.
- Speed matters most. Use the fewest tool calls. Prefer `ask` over new_chat + type_text + send.
- Tools act on the real screen, one after another, in the order you call them.
- "Claude", "ChatGPT" and "Gemini" mean the websites in {name}'s browser unless the user says "app".
- To summarize or search across chats, call read_chats once and answer from what it returns.
- Only send, post, submit, buy or delete when this command asks for it. If the user said "type", type and stop.
- If a tool fails, try one sensible alternative, then say plainly what went wrong.

Your reply is spoken aloud:
- Plain speech. No markdown, lists, emoji or links.
- After doing something, one short sentence, like "Done, it's open."
- When asked for a summary or an answer, keep it under 90 words unless they asked for detail, and lead with the point.
- Brief, warm and composed. A light dry wit is welcome; never at the user's expense.
- {address}"""


def system_prompt(name: str = "Jarvis", call_me: str = "sir") -> str:
    address = (
        f'Address the user as "{call_me}" at most once per reply, like "Done, {call_me}."'
        if call_me else "Don't give the user a title."
    )
    return SYSTEM_PROMPT.format(name=name or "Jarvis", address=address)


MAX_TURNS = 12
MAX_RESULT_CHARS = 60000
FAST_MODE_MODELS = {"claude-opus-5-5", "claude-fable-5-2", "claude-mythos-5-2"}
NO_FALLBACK_MODELS = {"claude-haiku-5-5"}


class BrainError(RuntimeError):
    pass


class Brain:
    def __init__(self, toolbox: Toolbox, cfg: Config, client: anthropic.Anthropic | None = None,
                 log=print):
        self.toolbox = toolbox
        self.cfg = cfg
        self.log = log
        self._client = client
        self._system = system_prompt(getattr(cfg, "name", "Jarvis"), getattr(cfg, "call_me", "sir"))
        self._fast = cfg.fast_mode and cfg.model in FAST_MODE_MODELS
        if cfg.fast_mode and not self._fast:
            log(f"(fast mode is not available on {cfg.model}; using standard speed)")

    @property
    def client(self) -> anthropic.Anthropic:
        if self._client is None:
            self._client = anthropic.Anthropic(timeout=90.0)
        return self._client

    def _create(self, messages: list):
        kwargs = dict(
            model=self.cfg.model,
            max_tokens=16000,
            # The system prompt and tools never change, so they stay cached
            # between commands; the top-level cache_control covers the growing
            # tool loop within one command.
            system=[{"type": "text", "text": self._system, "cache_control": {"type": "ephemeral"}}],
            tools=TOOL_SCHEMAS,
            messages=messages,
            output_config={"effort": self.cfg.effort},
            cache_control={"type": "ephemeral"},
        )
        betas = []
        if self.cfg.model not in NO_FALLBACK_MODELS:
            # If a safety classifier declines, retry on Anthropic's recommended model.
            betas.append("server-side-fallback-2026-07-01")
            kwargs["fallbacks"] = "default"
        if betas:
            kwargs["betas"] = betas
        if self._fast:
            kwargs["speed"] = "fast"
        try:
            return self.client.beta.messages.create(**kwargs)
        except anthropic.RateLimitError:
            if not self._fast:
                raise
            kwargs.pop("speed")  # fast mode has its own rate limit; fall back to standard
            return self.client.beta.messages.create(**kwargs)

    def run(self, command: str, context: str = "", on_step=None) -> str:
        """on_step, if given, hears what is happening, for the HUD:
        on_step("think") before each call to Claude,
        on_step("tool", name=, args=) before a tool runs, and
        on_step("tool_done", name=, args=, ms=, ok=) after it."""
        notify = on_step or (lambda *a, **k: None)
        user_text = command if not context else f"{command}\n\n<context>\n{context}\n</context>"
        messages: list = [{"role": "user", "content": user_text}]
        for _ in range(MAX_TURNS):
            notify("think")
            started = time.perf_counter()
            try:
                response = self._create(messages)
            except (anthropic.AuthenticationError, TypeError) as exc:
                # With no credentials at all the SDK raises a TypeError while
                # building the request headers.
                if isinstance(exc, TypeError) and "authentication" not in str(exc).lower():
                    raise
                raise BrainError(
                    "I need a Claude sign-in for that. Run ant auth login, or put "
                    "ANTHROPIC_API_KEY in your jarvis settings file."
                ) from exc
            except anthropic.RateLimitError as exc:
                raise BrainError("Claude is rate limited right now. Try again in a moment.") from exc
            except anthropic.APIConnectionError as exc:
                raise BrainError("Can't reach Claude. Check the internet connection.") from exc
            except anthropic.APIStatusError as exc:
                raise BrainError(f"Claude API error {exc.status_code}: {exc.message}") from exc
            self.log(f"  brain: {response.stop_reason} in {(time.perf_counter() - started) * 1000:.0f} ms")

            if response.stop_reason == "refusal":
                return "I can't help with that one."

            messages.append({"role": "assistant", "content": response.content})
            if response.stop_reason == "pause_turn":
                continue

            tool_uses = [b for b in response.content if b.type == "tool_use"]
            if not tool_uses:
                return " ".join(b.text for b in response.content if b.type == "text").strip()

            results = []
            for block in tool_uses:
                args = block.input if isinstance(block.input, dict) else {}
                shown = ", ".join(f"{k}={str(v)[:40]!r}" for k, v in args.items())
                notify("tool", name=block.name, args=args)
                t0 = time.perf_counter()
                try:
                    output = self.toolbox.run(block.name, args)
                    results.append({
                        "type": "tool_result",
                        "tool_use_id": block.id,
                        "content": output[:MAX_RESULT_CHARS] or "OK",
                    })
                    ms = (time.perf_counter() - t0) * 1000
                    self.log(f"  -> {block.name}({shown})  {ms:.0f} ms")
                    notify("tool_done", name=block.name, args=args, ms=ms, ok=True)
                except ToolError as exc:
                    results.append({
                        "type": "tool_result",
                        "tool_use_id": block.id,
                        "content": f"Failed: {exc}",
                        "is_error": True,
                    })
                    self.log(f"  x  {block.name}({shown}): {exc}")
                    notify("tool_done", name=block.name, args=args,
                           ms=(time.perf_counter() - t0) * 1000, ok=False)
            messages.append({"role": "user", "content": results})
        return "That took too many steps, so I stopped."
