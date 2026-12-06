"""Puts it together: hear -> route (fast path) or think (brain) -> act -> speak."""

from __future__ import annotations

import queue
import threading
import time
from collections import deque

from .brain import Brain, BrainError
from .browser import Browser, ChatDriver
from .config import Config
from .platforms import get_adapter
from .platforms.base import OSAdapter
from .router import route
from .tools import Toolbox, ToolError


def _ms(seconds: float) -> str:
    return f"{seconds * 1000:.0f} ms" if seconds >= 0.001 else f"{seconds * 1000:.2f} ms"


class Sarathi:
    def __init__(self, cfg: Config, os_adapter: OSAdapter, toolbox: Toolbox, brain: Brain,
                 log=print):
        self.cfg = cfg
        self.os = os_adapter
        self.toolbox = toolbox
        self.brain = brain
        self.log = log
        self.history: deque[tuple[str, str]] = deque(maxlen=5)
        self._busy = threading.Lock()

    @classmethod
    def build(cls, cfg: Config, dry_run: bool = False) -> "Sarathi":
        os_adapter = get_adapter(dry_run=dry_run)
        browser = Browser(cfg.cdp_port, cfg.browser_path, cfg.profile_dir)
        toolbox = Toolbox(os_adapter, ChatDriver(browser))
        return cls(cfg, os_adapter, toolbox, Brain(toolbox, cfg))

    def _context(self, extra: str = "") -> str:
        lines = []
        front = self.os.frontmost_app()
        if front:
            lines.append(f"Front app: {front}")
        site = self.toolbox.driver.current
        if site:
            lines.append(f"Current AI site in Sarathi's browser: {site.name}")
        if self.history:
            lines.append("Recent commands (oldest first):")
            lines += [f"- {cmd} -> {reply[:120]}" for cmd, reply in self.history]
        if extra:
            lines.append(extra)
        return "\n".join(lines)

    def handle(self, text: str) -> str:
        """Run one command. Returns what Sarathi says back ('' for silent success)."""
        with self._busy:
            self.os.stop_speaking()
            started = time.perf_counter()
            steps = route(text)
            routed = time.perf_counter()
            reply = ""
            if steps:
                self.log(f"  fast path: {' -> '.join(map(repr, steps))}  (decided in {_ms(routed - started)})")
                done: list[str] = []
                for step in steps:
                    try:
                        out = self.toolbox.run(step.tool, step.args)
                        done.append(f"{step!r}: {out}")
                    except ToolError as exc:
                        self.log(f"  x {step!r}: {exc}  -> asking the brain")
                        note = (
                            "The fast path already did: " + ("; ".join(done) or "nothing")
                            + f". Then {step!r} failed: {exc}. Finish the command from here."
                        )
                        reply = self._think(text, note)
                        break
                else:
                    self.os.chime("done")
            else:
                self.log(f"  brain: thinking...  (no fast-path match, {_ms(routed - started)})")
                reply = self._think(text)
            self.log(f"  total {_ms(time.perf_counter() - started)}")
            if reply:
                self.log(f"  sarathi: {reply}")
                if self.cfg.speak:
                    self.os.say(reply, self.cfg.voice_rate)
            self.history.append((text, reply or "done"))
            return reply

    def _think(self, text: str, extra: str = "") -> str:
        try:
            return self.brain.run(text, self._context(extra))
        except BrainError as exc:
            self.os.chime("error")
            return str(exc)

    # -- input loops ---------------------------------------------------------- #

    def run_text(self) -> None:
        self.log("Type a command (or 'quit'). Example: go to claude, new chat, type hello and send")
        while True:
            try:
                line = input("sarathi> ").strip()
            except (EOFError, KeyboardInterrupt):
                print()
                return
            if line.lower() in ("quit", "exit", "q"):
                return
            if line:
                self.handle(line)

    def run_voice(self) -> None:
        from .voice import Recorder, Transcriber

        self.log("Loading the speech model (first run downloads it)...")
        t0 = time.perf_counter()
        ears = Transcriber(self.cfg.stt_backend, self.cfg.stt_model)
        ears.warm_up()
        self.log(f"Speech model ready: {ears.backend} / {ears.model} ({_ms(time.perf_counter() - t0)})")
        mic = Recorder()
        jobs: queue.Queue = queue.Queue()

        def on_down():
            self.os.stop_speaking()
            mic.start()
            self.os.chime("listen")

        def on_up():
            jobs.put(time.perf_counter())

        def worker():
            while True:
                released = jobs.get()
                audio = mic.stop()
                t_stt = time.perf_counter()
                try:
                    heard = ears.transcribe(audio)
                except Exception as exc:  # keep listening whatever happens
                    self.log(f"! speech error: {exc}")
                    continue
                if not heard:
                    continue
                now = time.perf_counter()
                self.log(f'\nheard: "{heard}"  (speech-to-text {_ms(now - t_stt)}, '
                         f"{_ms(now - released)} after you let go)")
                try:
                    self.handle(heard)
                except Exception as exc:
                    self.log(f"! {exc}")
                    self.os.chime("error")

        threading.Thread(target=worker, daemon=True).start()
        key = self.cfg.hotkey.replace("_", " ")
        self.log(f"\nReady. Hold {key}, speak, let go.  Ctrl+C to quit.\n")
        try:
            self.os.run_hotkey_loop(self.cfg.hotkey, on_down, on_up)
        except KeyboardInterrupt:
            print()
        finally:
            mic.close()
