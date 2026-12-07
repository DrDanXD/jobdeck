"""The OS layer: the only part that changes between Mac, Windows and (later)
phones. Everything above it (router, brain, browser driver) is shared."""

from __future__ import annotations

import threading


class OSAdapter:
    name = "base"

    # Apps and windows
    def open_app(self, name: str) -> str:
        raise NotImplementedError

    def frontmost_pid(self) -> int | None:
        return None

    def frontmost_app(self) -> str:
        return ""

    def focus_pid(self, pid: int) -> None:
        pass

    # Keyboard and mouse
    def hotkey(self, combo: str) -> None:
        """combo like 'cmd+shift+t', 'enter', 'escape'."""
        raise NotImplementedError

    def type_text(self, text: str) -> None:
        raise NotImplementedError

    def scroll(self, direction: str, amount: int = 5) -> None:
        raise NotImplementedError

    # Eyes
    def read_screen(self, max_chars: int = 12000) -> str:
        raise NotImplementedError

    # Voice and sound
    def say(self, text: str, rate: int = 215, voice: str = "") -> None:
        print(f"[say] {text}")

    def is_speaking(self) -> bool:
        return False

    def stop_speaking(self) -> None:
        pass

    def chime(self, kind: str) -> None:
        pass

    # Push-to-talk: call on_down/on_up when the talk key goes down/up.
    def install_hotkey(self, key: str, on_down, on_up) -> None:
        raise NotImplementedError

    # The main loop. On a Mac it is the AppKit loop that also draws the HUD,
    # so it must run on the main thread. Blocks until stop_main_loop() or Ctrl+C.
    _main_stop: threading.Event | None = None

    def run_main_loop(self) -> None:
        self._main_stop = threading.Event()
        try:
            while not self._main_stop.wait(0.25):  # short waits so Ctrl+C still works
                pass
        except KeyboardInterrupt:
            pass

    def stop_main_loop(self) -> None:
        if self._main_stop is not None:
            self._main_stop.set()

    def run_hotkey_loop(self, key: str, on_down, on_up) -> None:
        self.install_hotkey(key, on_down, on_up)
        self.run_main_loop()


class NullAdapter(OSAdapter):
    """Records actions instead of doing them. Used by tests and --dry-run."""

    name = "null"

    def __init__(self):
        self.log: list[tuple] = []

    def open_app(self, name: str) -> str:
        self.log.append(("open_app", name))
        return f"Opened {name}."

    def hotkey(self, combo: str) -> None:
        self.log.append(("hotkey", combo))

    def type_text(self, text: str) -> None:
        self.log.append(("type_text", text))

    def scroll(self, direction: str, amount: int = 5) -> None:
        self.log.append(("scroll", direction, amount))

    def read_screen(self, max_chars: int = 12000) -> str:
        self.log.append(("read_screen",))
        return "(screen text unavailable in dry run)"

    def say(self, text: str, rate: int = 215, voice: str = "") -> None:
        self.log.append(("say", text))

    def install_hotkey(self, key: str, on_down, on_up) -> None:
        self.log.append(("install_hotkey", key))
