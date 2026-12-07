"""Puts it together: hear -> route (fast path) or think (brain) -> act -> speak,
with the Jarvis core on screen showing each stage live."""

from __future__ import annotations

import queue
import threading
import time
from collections import deque

from .brain import Brain, BrainError
from .browser import Browser, ChatDriver
from .config import Config
from .hud import HUD, make_hud
from .platforms import get_adapter
from .platforms.base import OSAdapter
from .router import route
from .tools import Toolbox, ToolError, describe


def _ms(seconds: float) -> str:
    return f"{seconds * 1000:.0f} ms" if seconds >= 0.001 else f"{seconds * 1000:.2f} ms"


class Jarvis:
    def __init__(self, cfg: Config, os_adapter: OSAdapter, toolbox: Toolbox, brain: Brain,
                 hud: HUD | None = None, log=print):
        self.cfg = cfg
        self.os = os_adapter
        self.toolbox = toolbox
        self.brain = brain
        self.hud = hud or HUD()
        self.log = log
        self.history: deque[tuple[str, str]] = deque(maxlen=5)
        self._busy = threading.Lock()
        self._turn = 0  # bumps with every new command; stale timers check it
        self._failed = False
        self.listening = False

    @classmethod
    def build(cls, cfg: Config, dry_run: bool = False, show_hud: bool = True) -> "Jarvis":
        os_adapter = get_adapter(dry_run=dry_run)
        browser = Browser(cfg.cdp_port, cfg.browser_path, cfg.profile_dir)
        toolbox = Toolbox(os_adapter, ChatDriver(browser))
        hud = make_hud(cfg, dry_run=dry_run) if show_hud else HUD()
        return cls(cfg, os_adapter, toolbox, Brain(toolbox, cfg), hud)

    # -- helpers --------------------------------------------------------------- #

    def _new_turn(self) -> int:
        self._turn += 1
        return self._turn

    def _later(self, seconds: float, turn: int, fn) -> None:
        """Run fn after a delay, unless a newer command has started since."""
        def run():
            if self._turn == turn:
                fn()
        timer = threading.Timer(seconds, run)
        timer.daemon = True
        timer.start()

    def _speak(self, text: str, turn: int) -> None:
        """Say it, show it, and drop back to standby when the voice stops."""
        self.hud.say(text)
        if not self.cfg.speak:
            self.hud.state("idle")
            return
        self.os.say(text, self.cfg.voice_rate, self.cfg.voice)
        self.hud.state("speaking")

        def wait_for_silence():
            time.sleep(0.15)
            deadline = time.monotonic() + 180
            while self.os.is_speaking() and time.monotonic() < deadline:
                time.sleep(0.1)
            if self._turn == turn:
                self.hud.state("idle")

        threading.Thread(target=wait_for_silence, daemon=True).start()

    def _address(self, text: str) -> str:
        """'Done.' -> 'Done, sir.'"""
        if not self.cfg.call_me:
            return text
        return f"{text.rstrip('.!')}, {self.cfg.call_me}."

    def _context(self, extra: str = "") -> str:
        lines = []
        front = self.os.frontmost_app()
        if front:
            lines.append(f"Front app: {front}")
        site = self.toolbox.driver.current
        if site:
            lines.append(f"Current AI site in {self.cfg.name}'s browser: {site.name}")
        if self.history:
            lines.append("Recent commands (oldest first):")
            lines += [f"- {cmd} -> {reply[:120]}" for cmd, reply in self.history]
        if extra:
            lines.append(extra)
        return "\n".join(lines)

    # -- one command ------------------------------------------------------------ #

    def handle(self, text: str) -> str:
        """Run one command. Returns what Jarvis says back ('' for silent success)."""
        with self._busy:
            turn = self._new_turn()
            self._failed = False
            self.os.stop_speaking()
            hud = self.hud
            hud.say("")
            hud.clear()
            hud.heard(text)
            started = time.perf_counter()
            steps = route(text)
            routed = time.perf_counter()
            reply = ""
            if steps:
                self.log(f"  fast path: {' -> '.join(map(repr, steps))}  (decided in {_ms(routed - started)})")
                hud.state("acting")
                done: list[str] = []
                for step in steps:
                    t0 = time.perf_counter()
                    try:
                        out = self.toolbox.run(step.tool, step.args)
                        hud.step(describe(step.tool, step.args), (time.perf_counter() - t0) * 1000)
                        done.append(f"{step!r}: {out}")
                    except ToolError as exc:
                        hud.step(describe(step.tool, step.args), (time.perf_counter() - t0) * 1000, ok=False)
                        self.log(f"  x {step!r}: {exc}  -> asking the brain")
                        note = (
                            "The fast path already did: " + ("; ".join(done) or "nothing")
                            + f". Then {step!r} failed: {exc}. Finish the command from here."
                        )
                        reply = self._think(text, note)
                        break
            else:
                self.log(f"  brain: thinking...  (no fast-path match, {_ms(routed - started)})")
                reply = self._think(text)
            total = time.perf_counter() - started
            self.log(f"  total {_ms(total)}")
            hud.done(total * 1000)

            if reply:
                self.log(f"  {self.cfg.name.lower()}: {reply}")
            if self._failed:
                hud.say(reply)
                hud.state("error")
                if self.cfg.speak:
                    self.os.say(reply, self.cfg.voice_rate, self.cfg.voice)
                self._later(4.0, turn, lambda: hud.state("idle"))
            elif reply:
                self._speak(reply, turn)
            elif self.cfg.ack == "voice":
                self._speak(self._address("Done."), turn)
            else:
                if self.cfg.ack != "off":
                    self.os.chime("done")
                hud.state("idle")
            self.history.append((text, reply or "done"))
            return reply

    def _think(self, text: str, extra: str = "") -> str:
        hud = self.hud

        def on_step(event: str, name: str = "", args: dict | None = None, ms: float = 0.0,
                    ok: bool = True) -> None:
            if event == "think":
                hud.state("thinking")
            elif event == "tool":
                hud.state("acting")
            elif event == "tool_done":
                hud.step(describe(name, args), ms, ok)

        try:
            return self.brain.run(text, self._context(extra), on_step=on_step)
        except BrainError as exc:
            self._failed = True
            self.os.chime("error")
            return str(exc)

    def greet(self) -> None:
        line = self._address("Online and ready.")
        self.log(f"{self.cfg.name}: {line}")
        self._speak(line, self._new_turn())

    # -- input loops ------------------------------------------------------------ #

    def _repl(self) -> None:
        self.log("Type a command (or 'quit'). Example: go to claude, new chat, type hello and send")
        prompt = f"{self.cfg.name.lower()}> "
        try:
            while True:
                try:
                    line = input(prompt).strip()
                except (EOFError, KeyboardInterrupt):
                    print()
                    return
                if line.lower() in ("quit", "exit", "q"):
                    return
                if line:
                    try:
                        self.handle(line)
                    except Exception as exc:  # keep the prompt alive
                        self.log(f"! {exc}")
        finally:
            self.hud.close()
            self.os.stop_main_loop()

    def run_text(self) -> None:
        if self.hud.needs_main_loop:
            # The HUD window needs the main thread; the prompt runs beside it.
            threading.Thread(target=self._repl, daemon=True).start()
            self.os.run_main_loop()
        else:
            self._repl()

    def run_voice(self) -> None:
        from .voice import Recorder, Transcriber

        cfg = self.cfg
        self.log("Loading the speech model (first run downloads it)...")
        t0 = time.perf_counter()
        ears = Transcriber(cfg.stt_backend, cfg.stt_model)
        ears.warm_up()
        self.log(f"Speech model ready: {ears.backend} / {ears.model} ({_ms(time.perf_counter() - t0)})")

        jobs: queue.Queue = queue.Queue()
        blocks: queue.Queue = queue.Queue(maxsize=400)
        wake = None

        def on_level(rms: float) -> None:
            if self.listening:
                self.hud.level(min(1.0, rms * 8))

        def on_audio(block) -> None:
            if wake is not None:
                try:
                    blocks.put_nowait(block)
                except queue.Full:
                    pass

        mic = Recorder(on_level=on_level, on_audio=on_audio)

        def begin(preroll: float = 0.0) -> None:
            self._new_turn()
            self.os.stop_speaking()
            mic.start(preroll=preroll)
            self.listening = True
            self.hud.state("listening")
            self.os.chime("listen")

        def finish() -> None:
            self.listening = False
            self.hud.level(0)
            jobs.put(time.perf_counter())

        def on_down() -> None:
            if wake is not None and wake.recording:
                wake.abort()  # the talk key takes over from the wake word
            begin()

        def on_up() -> None:
            if self.listening:
                finish()

        def on_wake_cancel() -> None:
            self.listening = False
            mic.cancel()
            self.hud.level(0)
            self.hud.state("idle")

        if cfg.wake:
            try:
                from .wake import WakeLoop, WakeWord

                detector = WakeWord(threshold=cfg.wake_threshold)
                wake = WakeLoop(
                    detector,
                    on_wake=lambda: begin(preroll=0.3),
                    on_end=finish,
                    on_cancel=on_wake_cancel,
                    muted=lambda: self.os.is_speaking() or (self.listening and not wake.recording),
                    log=self.log,
                )

                def wake_worker() -> None:
                    while True:
                        block = blocks.get()
                        try:
                            wake.feed(block)
                        except Exception as exc:  # keep listening whatever happens
                            self.log(f"! wake word error: {exc}")

                threading.Thread(target=wake_worker, daemon=True).start()
            except Exception as exc:
                wake = None
                self.log(f"! wake word off: {exc}")

        def worker() -> None:
            while True:
                released = jobs.get()
                audio = mic.stop()
                self.hud.state("thinking")
                t_stt = time.perf_counter()
                try:
                    heard = ears.transcribe(audio)
                except Exception as exc:
                    self.log(f"! speech error: {exc}")
                    self.hud.state("idle")
                    continue
                if not heard:
                    self.hud.state("idle")
                    continue
                now = time.perf_counter()
                self.log(f'\nheard: "{heard}"  (speech-to-text {_ms(now - t_stt)}, '
                         f"{_ms(now - released)} after you stopped)")
                try:
                    self.handle(heard)
                except Exception as exc:
                    self.log(f"! {exc}")
                    self.os.chime("error")
                    self.hud.state("error")

        threading.Thread(target=worker, daemon=True).start()

        key = cfg.hotkey.replace("_", " ")
        try:
            self.os.install_hotkey(cfg.hotkey, on_down, on_up)
            how = f"Hold {key}, speak, let go"
        except PermissionError as exc:
            if wake is None:
                raise
            self.log(f"! {exc}")
            how = "Talk key unavailable"
        if wake is not None:
            how += '. Or say "Hey Jarvis" and your command'
        self.log(f"\nReady. {how}.  Ctrl+C to quit.\n")
        self.greet()
        try:
            self.os.run_main_loop()
        except KeyboardInterrupt:
            print()
        finally:
            self.hud.close()
            mic.close()
