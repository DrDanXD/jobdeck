"""Settings. Every value can be overridden with an environment variable or a
line in ~/.sarathi/.env (KEY=value)."""

from __future__ import annotations

import os
import platform
from dataclasses import dataclass
from pathlib import Path

HOME_DIR = Path(os.environ.get("SARATHI_HOME", Path.home() / ".sarathi"))


def load_dotenv() -> None:
    """Read KEY=value lines from ~/.sarathi/.env and ./.env (no overwrite)."""
    for path in (HOME_DIR / ".env", Path.cwd() / ".env"):
        if not path.is_file():
            continue
        for raw in path.read_text().splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


def _flag(name: str, default: bool) -> bool:
    value = os.environ.get(name)
    if value is None:
        return default
    return value.strip().lower() in ("1", "true", "yes", "on")


def _default_browser() -> str:
    system = platform.system()
    candidates: list[str] = []
    if system == "Darwin":
        candidates = [
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
            "/Applications/Chromium.app/Contents/MacOS/Chromium",
        ]
    elif system == "Windows":
        pf = os.environ.get("PROGRAMFILES", r"C:\Program Files")
        pf86 = os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)")
        local = os.environ.get("LOCALAPPDATA", "")
        candidates = [
            rf"{pf}\Google\Chrome\Application\chrome.exe",
            rf"{pf86}\Google\Chrome\Application\chrome.exe",
            rf"{local}\Google\Chrome\Application\chrome.exe",
            rf"{pf86}\Microsoft\Edge\Application\msedge.exe",
        ]
    else:
        candidates = ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"]
    for path in candidates:
        if Path(path).exists():
            return path
    return candidates[0] if candidates else "chrome"


@dataclass
class Config:
    # Brain (Claude). Only used when a command is not handled by the fast path.
    model: str
    effort: str
    fast_mode: bool
    # Ears (speech to text, runs on your Mac; audio never leaves it).
    stt_backend: str
    stt_model: str
    hotkey: str
    # Mouth.
    speak: bool
    voice_rate: int
    # Hands (the browser Sarathi drives for Claude / ChatGPT / Gemini).
    browser_path: str
    cdp_port: int
    profile_dir: str
    default_site: str

    @classmethod
    def load(cls) -> "Config":
        load_dotenv()
        env = os.environ.get
        return cls(
            model=env("SARATHI_MODEL", "claude-opus-5-5"),
            effort=env("SARATHI_EFFORT", "low"),
            fast_mode=_flag("SARATHI_FAST", False),
            stt_backend=env("SARATHI_STT", "auto"),
            stt_model=env("SARATHI_STT_MODEL", ""),
            hotkey=env("SARATHI_HOTKEY", "right_option"),
            speak=_flag("SARATHI_SPEAK", True),
            voice_rate=int(env("SARATHI_VOICE_RATE", "215")),
            browser_path=env("SARATHI_BROWSER", "") or _default_browser(),
            cdp_port=int(env("SARATHI_CDP_PORT", "9222")),
            profile_dir=env("SARATHI_PROFILE_DIR", str(HOME_DIR / "browser-profile")),
            default_site=env("SARATHI_DEFAULT_SITE", "claude"),
        )
