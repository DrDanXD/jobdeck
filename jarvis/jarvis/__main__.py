"""python -m jarvis            voice mode (hold the talk key, speak, let go)
python -m jarvis --wake     voice mode + say "Hey Jarvis" hands-free
python -m jarvis --text     type commands instead of speaking
python -m jarvis --once "go to claude and open a new chat"
python -m jarvis --login    open Jarvis's browser to log in to Claude, ChatGPT, Gemini
python -m jarvis --check    check setup and permissions
"""

from __future__ import annotations

import argparse
import importlib.util
import os
import platform
import sys

from .config import Config


def check(cfg: Config) -> int:
    ok = True

    def row(good: bool, label: str, fix: str = "") -> None:
        nonlocal ok
        ok = ok and good
        print(f"  [{'ok' if good else '!!'}] {label}" + ("" if good or not fix else f"\n        fix: {fix}"))

    print(f"Jarvis setup check ({platform.system()} {platform.machine()}, Python {platform.python_version()})")
    row(sys.version_info >= (3, 10), "Python 3.10 or newer", "install Python 3.12 from python.org or `brew install python`")
    for module, pip in (("anthropic", "anthropic"), ("websocket", "websocket-client"),
                        ("numpy", "numpy"), ("sounddevice", "sounddevice")):
        row(importlib.util.find_spec(module) is not None, f"package {pip}", f"pip install {pip}")
    stt = importlib.util.find_spec("mlx_whisper") or importlib.util.find_spec("faster_whisper")
    row(stt is not None, "speech-to-text engine", "pip install mlx-whisper  (Intel Mac: faster-whisper)")
    if platform.system() == "Darwin":
        row(importlib.util.find_spec("Quartz") is not None, "PyObjC (Mac control)",
            "pip install pyobjc-framework-Quartz pyobjc-framework-ApplicationServices pyobjc-framework-Cocoa")
        if cfg.hud != "off":
            row(importlib.util.find_spec("WebKit") is not None, "PyObjC WebKit (the Jarvis core on screen)",
                "pip install pyobjc-framework-WebKit   (or set JARVIS_HUD=off)")
        if cfg.voice:
            import subprocess

            voices = subprocess.run(["say", "-v", "?"], capture_output=True, text=True).stdout.lower()
            row(cfg.voice.lower() in voices, f"voice {cfg.voice}",
                "System Settings > Accessibility > Spoken Content > System Voice > Manage Voices")
        try:
            from ApplicationServices import AXIsProcessTrusted

            row(bool(AXIsProcessTrusted()), "Accessibility permission for this terminal",
                "System Settings > Privacy & Security > Accessibility: add your terminal app")
        except Exception:
            pass
    row(os.path.exists(cfg.browser_path), f"browser: {cfg.browser_path}", "install Google Chrome or set JARVIS_BROWSER")
    has_key = bool(os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_AUTH_TOKEN"))
    profile = os.path.exists(os.path.expanduser("~/.config/anthropic"))
    row(has_key or profile, "Claude credentials (only needed for the brain)",
        "ant auth login   (or put ANTHROPIC_API_KEY=... in ~/.jarvis/.env)")
    if cfg.wake:
        row(importlib.util.find_spec("openwakeword") is not None, 'wake word ("Hey Jarvis")',
            "pip install openwakeword   (or set JARVIS_WAKE=0)")
    print(f"  model {cfg.model}, effort {cfg.effort}, fast mode {'on' if cfg.fast_mode else 'off'}, "
          f"talk key {cfg.hotkey}, wake word {'on' if cfg.wake else 'off'}, HUD {cfg.hud}")
    print("All good." if ok else "Fix the !! lines, then run this again.")
    return 0 if ok else 1


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="jarvis", description="Jarvis: voice control for your computer.")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--text", action="store_true", help="type commands instead of speaking")
    mode.add_argument("--once", metavar="COMMAND", help="run one command and exit")
    mode.add_argument("--check", action="store_true", help="check setup")
    mode.add_argument("--login", action="store_true", help="open the sites to log in once")
    parser.add_argument("--wake", action="store_true", help='also listen for "Hey Jarvis"')
    parser.add_argument("--no-hud", action="store_true", help="hide the Jarvis core on screen")
    parser.add_argument("--dry-run", action="store_true", help="print OS actions instead of doing them")
    args = parser.parse_args(argv)

    cfg = Config.load()
    if args.wake:
        cfg.wake = True
    if args.no_hud:
        cfg.hud = "off"
    if args.check:
        return check(cfg)

    if args.login:
        from .browser import Browser
        from .sites import SITES

        browser = Browser(cfg.cdp_port, cfg.browser_path, cfg.profile_dir)
        if browser.is_up():
            print("Jarvis's Chrome is running. Quit it first (Cmd+Q in that window), then run --login again.")
            return 1
        browser.open_for_login([site.home for site in SITES.values()])
        print("A Chrome window opened with Claude, ChatGPT and Gemini.\n"
              "1. Log in to each one.\n"
              "2. Quit that Chrome window (Cmd+Q).\n"
              "3. Start Jarvis. Your logins are remembered.")
        return 0

    from .app import Jarvis

    app = Jarvis.build(cfg, dry_run=args.dry_run, show_hud=not args.once)
    if args.once:
        app.handle(args.once)
        return 0
    if args.text:
        app.run_text()
        return 0
    app.run_voice()
    return 0


if __name__ == "__main__":
    sys.exit(main())
