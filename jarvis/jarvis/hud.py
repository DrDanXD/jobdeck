"""The Jarvis core on screen (the glowing HUD orb).

The look lives in ui/core.html. This module only says what to show:
listening, thinking, acting, speaking; the words heard; each step with its
time; the reply. A platform window (macOS: platforms/macos_hud.py) renders it.

Every method is safe to call from any thread.
"""

from __future__ import annotations

import json
import threading
import time
from pathlib import Path

CORE_HTML = Path(__file__).resolve().parent / "ui" / "core.html"
STATES = ("idle", "listening", "thinking", "acting", "speaking", "error")


class HUD:
    """No HUD: every call does nothing. Used with JARVIS_HUD=off, --once and tests."""

    needs_main_loop = False

    def config(self, name: str = "", mode: str = "") -> None: ...
    def state(self, s: str) -> None: ...
    def level(self, x: float) -> None: ...
    def heard(self, text: str) -> None: ...
    def say(self, text: str) -> None: ...
    def step(self, label: str, ms: float | None = None, ok: bool = True) -> None: ...
    def done(self, ms: float) -> None: ...
    def clear(self) -> None: ...
    def close(self) -> None: ...


class RecordingHUD(HUD):
    """Keeps every call in .events. For tests."""

    def __init__(self):
        self.events: list[tuple] = []

    def config(self, name: str = "", mode: str = "") -> None:
        self.events.append(("config", name, mode))

    def state(self, s: str) -> None:
        self.events.append(("state", s))

    def level(self, x: float) -> None:
        pass  # too many to be useful in a test log

    def heard(self, text: str) -> None:
        self.events.append(("heard", text))

    def say(self, text: str) -> None:
        self.events.append(("say", text))

    def step(self, label: str, ms: float | None = None, ok: bool = True) -> None:
        self.events.append(("step", label, ok))

    def done(self, ms: float) -> None:
        self.events.append(("done",))

    def clear(self) -> None:
        self.events.append(("clear",))

    def states(self) -> list[str]:
        return [e[1] for e in self.events if e[0] == "state"]


class ScriptHUD(HUD):
    """Turns each call into one line of JavaScript for core.html's
    `window.jarvis` API and hands it to `send`. Platform windows subclass it."""

    LEVEL_INTERVAL = 1 / 30  # mic level updates per second the page needs

    def __init__(self, send=None):
        self._send = send or (lambda js: None)
        self._last_level = 0.0
        self._lock = threading.Lock()

    @staticmethod
    def js(method: str, *args) -> str:
        payload = ", ".join(json.dumps(a, ensure_ascii=False) for a in args)
        return f"window.jarvis && jarvis.{method}({payload});"

    def _call(self, method: str, *args) -> None:
        self._send(self.js(method, *args))

    def config(self, name: str = "", mode: str = "") -> None:
        self._call("config", {k: v for k, v in (("name", name), ("mode", mode)) if v})

    def state(self, s: str) -> None:
        self._call("state", s if s in STATES else "idle")

    def level(self, x: float) -> None:
        now = time.monotonic()
        with self._lock:
            if now - self._last_level < self.LEVEL_INTERVAL and x > 0:
                return
            self._last_level = now
        self._call("level", round(max(0.0, min(1.0, float(x))), 3))

    def heard(self, text: str) -> None:
        self._call("heard", text or "")

    def say(self, text: str) -> None:
        self._call("say", text or "")

    def step(self, label: str, ms: float | None = None, ok: bool = True) -> None:
        self._call("step", label, None if ms is None else round(ms, 1), bool(ok))

    def done(self, ms: float) -> None:
        self._call("done", round(ms, 1))

    def clear(self) -> None:
        self._call("clear")


def make_hud(cfg, dry_run: bool = False, log=print) -> HUD:
    """The best HUD this computer can show, or the no-op one."""
    mode = (getattr(cfg, "hud", "corner") or "off").lower()
    if dry_run or mode in ("off", "none", "0", "false", "no"):
        return HUD()
    import platform

    if platform.system() == "Darwin":
        try:
            from .platforms.macos_hud import MacHUD

            hud = MacHUD(mode=mode)
            hud.config(name=cfg.name, mode=mode)
            return hud
        except ImportError as exc:
            log(f"(no HUD: {exc}. Run: pip install pyobjc-framework-WebKit)")
        except Exception as exc:  # never let the HUD stop Jarvis from working
            log(f"(no HUD: {exc})")
    return HUD()
