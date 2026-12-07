"""macOS hands, eyes, ears and voice.

Uses Apple's own APIs through PyObjC:
  - Quartz event taps for the push-to-talk key (no polling, near-zero cost)
  - Quartz keyboard events for shortcuts
  - the pasteboard for instant typing (paste, not one key at a time)
  - the Accessibility API to read text in any app's window
  - `say` and `afplay` for voice and sounds

Permissions (System Settings > Privacy & Security), for the app you run
Jarvis from (Terminal, iTerm, VS Code...):
  - Accessibility      -> send keys, read other apps' text
  - Input Monitoring   -> hear the push-to-talk key
  - Microphone         -> hear you
"""

from __future__ import annotations

import difflib
import re
import subprocess
import time
from pathlib import Path

import Quartz
from AppKit import (
    NSApplicationActivateIgnoringOtherApps,
    NSPasteboard,
    NSPasteboardTypeString,
    NSRunningApplication,
    NSWorkspace,
)
from ApplicationServices import (
    AXIsProcessTrusted,
    AXUIElementCopyAttributeValue,
    AXUIElementCreateApplication,
    AXUIElementSetAttributeValue,
)
from CoreFoundation import (
    CFMachPortCreateRunLoopSource,
    CFRunLoopAddSource,
    CFRunLoopGetMain,
    kCFRunLoopCommonModes,
)

from .base import OSAdapter

# macOS virtual key codes (US layout positions).
KEYCODES: dict[str, int] = {
    "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9,
    "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17, "1": 18, "2": 19,
    "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26, "-": 27, "8": 28,
    "0": 29, "]": 30, "o": 31, "u": 32, "[": 33, "i": 34, "p": 35, "l": 37, "j": 38,
    "'": 39, "k": 40, ";": 41, "\\": 42, ",": 43, "/": 44, "n": 45, "m": 46, ".": 47,
    "`": 50,
    "enter": 36, "return": 36, "tab": 48, "space": 49, "delete": 51, "backspace": 51,
    "escape": 53, "esc": 53, "forward_delete": 117,
    "home": 115, "end": 119, "pageup": 116, "page_up": 116, "pagedown": 121, "page_down": 121,
    "left": 123, "right": 124, "down": 125, "up": 126,
    "f1": 122, "f2": 120, "f3": 99, "f4": 118, "f5": 96, "f6": 97, "f7": 98, "f8": 100,
    "f9": 101, "f10": 109, "f11": 103, "f12": 111, "f13": 105, "f14": 107, "f15": 113,
    "f16": 106, "f17": 64, "f18": 79, "f19": 80,
}

MODIFIERS: dict[str, int] = {
    "cmd": Quartz.kCGEventFlagMaskCommand,
    "command": Quartz.kCGEventFlagMaskCommand,
    "shift": Quartz.kCGEventFlagMaskShift,
    "alt": Quartz.kCGEventFlagMaskAlternate,
    "option": Quartz.kCGEventFlagMaskAlternate,
    "opt": Quartz.kCGEventFlagMaskAlternate,
    "ctrl": Quartz.kCGEventFlagMaskControl,
    "control": Quartz.kCGEventFlagMaskControl,
    "fn": Quartz.kCGEventFlagMaskSecondaryFn,
}

# Push-to-talk keys: modifier keys are detected through flag changes.
TALK_MODIFIERS: dict[str, tuple[int, int]] = {
    "right_option": (61, Quartz.kCGEventFlagMaskAlternate),
    "left_option": (58, Quartz.kCGEventFlagMaskAlternate),
    "right_command": (54, Quartz.kCGEventFlagMaskCommand),
    "right_control": (62, Quartz.kCGEventFlagMaskControl),
    "right_shift": (60, Quartz.kCGEventFlagMaskShift),
    "fn": (63, Quartz.kCGEventFlagMaskSecondaryFn),
}

SOUNDS = {
    "listen": "/System/Library/Sounds/Tink.aiff",
    "done": "/System/Library/Sounds/Pop.aiff",
    "error": "/System/Library/Sounds/Basso.aiff",
}

APP_DIRS = [
    Path("/Applications"),
    Path("/System/Applications"),
    Path("/System/Applications/Utilities"),
    Path.home() / "Applications",
]


def _ax(element, attribute):
    err, value = AXUIElementCopyAttributeValue(element, attribute, None)
    return value if err == 0 else None


class MacOSAdapter(OSAdapter):
    name = "macos"

    def __init__(self):
        self._speech: subprocess.Popen | None = None
        self._voices: dict[str, str] | None = None
        self._taps: list = []  # keep the event tap and its callback alive
        if not AXIsProcessTrusted():
            print(
                "! Accessibility permission is off. Turn it on for your terminal app in\n"
                "  System Settings > Privacy & Security > Accessibility, then restart Jarvis."
            )

    # -- apps and windows -------------------------------------------------- #

    def _installed_apps(self) -> list[str]:
        names = []
        for folder in APP_DIRS:
            if folder.is_dir():
                names += [p.stem for p in folder.glob("*.app")]
        return names

    def open_app(self, name: str) -> str:
        if subprocess.run(["open", "-a", name], capture_output=True).returncode == 0:
            return f"Opened {name}."
        apps = self._installed_apps()
        lowered = {a.lower(): a for a in apps}
        match = difflib.get_close_matches(name.lower(), list(lowered), n=1, cutoff=0.55)
        if match and subprocess.run(["open", "-a", lowered[match[0]]], capture_output=True).returncode == 0:
            return f"Opened {lowered[match[0]]}."
        raise RuntimeError(f"Couldn't find an app called {name}.")

    def _front_window(self) -> tuple[int | None, str]:
        windows = Quartz.CGWindowListCopyWindowInfo(
            Quartz.kCGWindowListOptionOnScreenOnly | Quartz.kCGWindowListExcludeDesktopElements,
            Quartz.kCGNullWindowID,
        )
        for w in windows or []:
            if w.get("kCGWindowLayer", 1) == 0:
                return int(w.get("kCGWindowOwnerPID")), str(w.get("kCGWindowOwnerName", ""))
        return None, ""

    def frontmost_pid(self) -> int | None:
        return self._front_window()[0]

    def frontmost_app(self) -> str:
        return self._front_window()[1]

    def focus_pid(self, pid: int) -> None:
        app = NSRunningApplication.runningApplicationWithProcessIdentifier_(pid)
        if app is not None:
            app.activateWithOptions_(NSApplicationActivateIgnoringOtherApps)
            time.sleep(0.05)
            if self.frontmost_pid() == pid:
                return
        script = f'tell application "System Events" to set frontmost of (first process whose unix id is {pid}) to true'
        subprocess.run(["osascript", "-e", script], capture_output=True)

    # -- keyboard and mouse ------------------------------------------------ #

    def _post_key(self, keycode: int, flags: int = 0) -> None:
        for down in (True, False):
            event = Quartz.CGEventCreateKeyboardEvent(None, keycode, down)
            Quartz.CGEventSetFlags(event, flags)
            Quartz.CGEventPost(Quartz.kCGHIDEventTap, event)

    def hotkey(self, combo: str) -> None:
        parts = [p.strip().lower() for p in combo.replace(" ", "").split("+") if p.strip()]
        flags, key = 0, None
        for part in parts:
            if part in MODIFIERS:
                flags |= MODIFIERS[part]
            else:
                key = part
        if key is None or key not in KEYCODES:
            raise ValueError(f"Unknown key in '{combo}'")
        self._post_key(KEYCODES[key], flags)

    def type_text(self, text: str) -> None:
        """Paste the text: instant, and safe for any language or emoji."""
        pb = NSPasteboard.generalPasteboard()
        previous = pb.stringForType_(NSPasteboardTypeString)
        pb.clearContents()
        pb.setString_forType_(text, NSPasteboardTypeString)
        self._post_key(KEYCODES["v"], Quartz.kCGEventFlagMaskCommand)
        time.sleep(0.12)  # let the app read the clipboard before we restore it
        if previous is not None:
            pb.clearContents()
            pb.setString_forType_(previous, NSPasteboardTypeString)

    def scroll(self, direction: str, amount: int = 5) -> None:
        lines = amount if direction == "up" else -amount
        try:
            event = Quartz.CGEventCreateScrollWheelEvent(None, Quartz.kCGScrollEventUnitLine, 1, lines)
            Quartz.CGEventPost(Quartz.kCGHIDEventTap, event)
        except Exception:
            self.hotkey("pageup" if direction == "up" else "pagedown")

    # -- eyes: read the front window's text -------------------------------- #

    def read_screen(self, max_chars: int = 12000) -> str:
        app = NSWorkspace.sharedWorkspace().frontmostApplication()
        pid, owner = self._front_window()
        if pid is None and app is not None:
            pid, owner = app.processIdentifier(), app.localizedName()
        if pid is None:
            return ""
        root = AXUIElementCreateApplication(pid)
        # Electron apps (Claude desktop, Slack, VS Code...) only build their
        # accessibility tree when asked.
        if AXUIElementSetAttributeValue(root, "AXManualAccessibility", True) == 0:
            time.sleep(0.25)
        start = _ax(root, "AXFocusedWindow") or root
        title = _ax(start, "AXTitle") or ""
        texts: list[str] = []
        seen = 0
        stack = [(start, 0)]
        while stack and seen < 6000:
            element, depth = stack.pop()
            seen += 1
            role = _ax(element, "AXRole")
            if role in ("AXStaticText", "AXTextArea", "AXTextField", "AXHeading", "AXLink"):
                for attr in ("AXValue", "AXTitle", "AXDescription"):
                    value = _ax(element, attr)
                    if isinstance(value, str) and value.strip():
                        text = value.strip()
                        if not texts or texts[-1] != text:
                            texts.append(text)
                        break
            if depth < 60:
                children = _ax(element, "AXChildren") or []
                stack.extend((child, depth + 1) for child in reversed(list(children)))
        body = "\n".join(texts)
        if len(body) > max_chars:
            body = body[: max_chars // 3] + "\n...\n" + body[-(max_chars * 2 // 3):]
        return f"[{owner} - {title}]\n{body}"

    # -- voice and sounds --------------------------------------------------- #

    def _voice_name(self, wanted: str) -> str | None:
        """The installed voice that matches `wanted` ("Daniel" also finds
        "Daniel (Enhanced)"), or None to use the system voice."""
        if not wanted:
            return None
        if self._voices is None:
            out = subprocess.run(["say", "-v", "?"], capture_output=True, text=True).stdout
            names = [re.split(r"\s{2,}", line.strip())[0] for line in out.splitlines() if line.strip()]
            self._voices = {n.lower(): n for n in names}
        key = wanted.lower()
        if key in self._voices:
            return self._voices[key]
        for low, name in self._voices.items():
            if low.startswith(key):
                return name
        print(f"(voice '{wanted}' is not installed; using the system voice. Add it in "
              "System Settings > Accessibility > Spoken Content > System Voice > Manage Voices)")
        self._voices[key] = ""
        return None

    def say(self, text: str, rate: int = 215, voice: str = "") -> None:
        self.stop_speaking()
        cmd = ["say", "-r", str(rate)]
        name = self._voice_name(voice)
        if name:
            cmd += ["-v", name]
        # A leading "-" would be read as an option; a space in front is spoken the same.
        self._speech = subprocess.Popen(cmd + [" " + text if text.startswith("-") else text])

    def is_speaking(self) -> bool:
        return self._speech is not None and self._speech.poll() is None

    def stop_speaking(self) -> None:
        if self._speech and self._speech.poll() is None:
            self._speech.terminate()
        self._speech = None

    def chime(self, kind: str) -> None:
        sound = SOUNDS.get(kind)
        if sound and Path(sound).exists():
            subprocess.Popen(["afplay", "-v", "0.5", sound])

    # -- push-to-talk key ---------------------------------------------------- #

    def install_hotkey(self, key: str, on_down, on_up) -> None:
        key = key.lower()
        if key in TALK_MODIFIERS:
            keycode, flag = TALK_MODIFIERS[key]
        elif key in KEYCODES:
            keycode, flag = KEYCODES[key], 0
        else:
            raise ValueError(f"Unsupported talk key '{key}'. Try right_option, right_command, fn or f13.")

        held = {"down": False}
        tap_ref: list = []

        def callback(proxy, event_type, event, refcon):
            try:
                if event_type in (Quartz.kCGEventTapDisabledByTimeout, Quartz.kCGEventTapDisabledByUserInput):
                    if tap_ref:
                        Quartz.CGEventTapEnable(tap_ref[0], True)
                    return event
                code = Quartz.CGEventGetIntegerValueField(event, Quartz.kCGKeyboardEventKeycode)
                if code != keycode:
                    return event
                if event_type == Quartz.kCGEventFlagsChanged and flag:
                    down = bool(Quartz.CGEventGetFlags(event) & flag)
                elif event_type == Quartz.kCGEventKeyDown and not flag:
                    if Quartz.CGEventGetIntegerValueField(event, Quartz.kCGKeyboardEventAutorepeat):
                        return event
                    down = True
                elif event_type == Quartz.kCGEventKeyUp and not flag:
                    down = False
                else:
                    return event
                if down != held["down"]:
                    held["down"] = down
                    (on_down if down else on_up)()
            except Exception as exc:  # never let an error kill the tap
                print(f"! hotkey error: {exc}")
            return event

        mask = (
            Quartz.CGEventMaskBit(Quartz.kCGEventFlagsChanged)
            | Quartz.CGEventMaskBit(Quartz.kCGEventKeyDown)
            | Quartz.CGEventMaskBit(Quartz.kCGEventKeyUp)
        )
        tap = Quartz.CGEventTapCreate(
            Quartz.kCGSessionEventTap,
            Quartz.kCGHeadInsertEventTap,
            Quartz.kCGEventTapOptionListenOnly,
            mask,
            callback,
            None,
        )
        if tap is None:
            raise PermissionError(
                "macOS blocked the push-to-talk key. Give your terminal app Input Monitoring "
                "and Accessibility in System Settings > Privacy & Security, then restart it."
            )
        tap_ref.append(tap)
        source = CFMachPortCreateRunLoopSource(None, tap, 0)
        CFRunLoopAddSource(CFRunLoopGetMain(), source, kCFRunLoopCommonModes)
        Quartz.CGEventTapEnable(tap, True)
        self._taps.append((tap, source, callback))

    # -- main loop: AppKit, so the HUD window can draw ------------------------ #

    def run_main_loop(self) -> None:
        from AppKit import NSApplication, NSApplicationActivationPolicyAccessory
        from PyObjCTools import AppHelper

        app = NSApplication.sharedApplication()
        app.setActivationPolicy_(NSApplicationActivationPolicyAccessory)  # no Dock icon
        try:
            AppHelper.runEventLoop(installInterrupt=True)  # Ctrl+C stops it
        except KeyboardInterrupt:
            pass

    def stop_main_loop(self) -> None:
        from PyObjCTools import AppHelper

        AppHelper.callAfter(AppHelper.stopEventLoop)
