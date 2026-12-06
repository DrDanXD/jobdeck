"""Windows adapter - PREVIEW, not yet tested on a Windows machine.

The router, brain and browser driver are shared with the Mac version and need
no changes; only this file is Windows-specific. Needs: pip install pynput pyperclip
"""

from __future__ import annotations

import subprocess
import time

from .base import OSAdapter


class WindowsAdapter(OSAdapter):
    name = "windows"

    def __init__(self):
        from pynput.keyboard import Controller as Keys
        from pynput.mouse import Controller as Mouse

        self._keys = Keys()
        self._mouse = Mouse()
        self._speech: subprocess.Popen | None = None

    def open_app(self, name: str) -> str:
        # The Start-menu search does fuzzy matching for us.
        self.hotkey("win")
        time.sleep(0.35)
        self._keys.type(name)
        time.sleep(0.45)
        self.hotkey("enter")
        return f"Opened {name}."

    def _key(self, name: str):
        from pynput.keyboard import Key

        aliases = {"cmd": "ctrl", "command": "ctrl", "option": "alt", "opt": "alt",
                   "return": "enter", "escape": "esc", "win": "cmd", "pageup": "page_up",
                   "pagedown": "page_down"}
        name = aliases.get(name, name)
        return getattr(Key, name, None) or name

    def hotkey(self, combo: str) -> None:
        parts = [self._key(p.strip().lower()) for p in combo.split("+") if p.strip()]
        for k in parts:
            self._keys.press(k)
        for k in reversed(parts):
            self._keys.release(k)

    def type_text(self, text: str) -> None:
        import pyperclip

        previous = pyperclip.paste()
        pyperclip.copy(text)
        self.hotkey("ctrl+v")
        time.sleep(0.12)
        pyperclip.copy(previous)

    def scroll(self, direction: str, amount: int = 5) -> None:
        self._mouse.scroll(0, amount if direction == "up" else -amount)

    def read_screen(self, max_chars: int = 12000) -> str:
        # TODO(windows): walk the UI Automation tree (pip install uiautomation).
        raise NotImplementedError("Reading other apps' text is not built for Windows yet.")

    def say(self, text: str, rate: int = 215) -> None:
        self.stop_speaking()
        safe = text.replace("'", "''")
        script = (
            "Add-Type -AssemblyName System.Speech; "
            f"(New-Object System.Speech.Synthesis.SpeechSynthesizer).Speak('{safe}')"
        )
        self._speech = subprocess.Popen(
            ["powershell", "-NoProfile", "-Command", script],
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )

    def stop_speaking(self) -> None:
        if self._speech and self._speech.poll() is None:
            self._speech.terminate()
        self._speech = None

    def chime(self, kind: str) -> None:
        try:
            import winsound

            winsound.MessageBeep(winsound.MB_ICONHAND if kind == "error" else winsound.MB_OK)
        except Exception:
            pass

    def run_hotkey_loop(self, key: str, on_down, on_up) -> None:
        from pynput import keyboard

        names = {"right_option": "alt_r", "right_control": "ctrl_r", "right_shift": "shift_r"}
        target = getattr(keyboard.Key, names.get(key, key), None)
        if target is None:
            raise ValueError(f"Unsupported talk key '{key}' on Windows. Try right_control or f13.")
        held = {"down": False}

        def press(k):
            if k == target and not held["down"]:
                held["down"] = True
                on_down()

        def release(k):
            if k == target and held["down"]:
                held["down"] = False
                on_up()

        with keyboard.Listener(on_press=press, on_release=release) as listener:
            listener.join()
