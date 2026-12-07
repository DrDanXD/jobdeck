"""Hands-free: say "Hey Jarvis", then your command.

openWakeWord's pretrained "hey jarvis" model runs on your own CPU (about 2 ms
per 80 ms of audio), so nothing is sent anywhere until you speak to it. After
the wake word, Jarvis records until you stop talking, then runs the command
exactly as if you had held the talk key.

It does not listen while Jarvis is talking, so it cannot wake itself.
"""

from __future__ import annotations

import os
import time

import numpy as np

SAMPLE_RATE = 16000
FRAME = 1280  # 80 ms: the chunk size openWakeWord is built for


class WakeWord:
    """The "hey jarvis" detector. score() takes 80 ms of 16 kHz int16 audio."""

    def __init__(self, model: str = "hey_jarvis", threshold: float = 0.5):
        try:
            import openwakeword
            from openwakeword.model import Model
            from openwakeword.utils import download_models
        except ImportError as exc:
            raise RuntimeError("The wake word needs openWakeWord: pip install openwakeword") from exc
        ours = [p for p in openwakeword.get_pretrained_model_paths("onnx") if model in os.path.basename(p)]
        ours += [m["model_path"].replace(".tflite", ".onnx") for m in openwakeword.FEATURE_MODELS.values()]
        if len(ours) < 3 or not all(os.path.exists(p) for p in ours):
            print("Downloading the wake word model (one time, a few MB)...")
            download_models([f"{model}_v0.1"])
        self.name = model
        self.threshold = threshold
        self._model = Model(wakeword_models=[model], inference_framework="onnx")

    def score(self, frame: np.ndarray) -> float:
        prediction = self._model.predict(frame)
        return float(max(prediction.values())) if prediction else 0.0

    def reset(self) -> None:
        self._model.reset()


class Endpointer:
    """Decides when you have finished speaking, from loudness alone.

    push() each block of float32 audio; it answers:
      "listen"  keep recording
      "end"     you spoke and then went quiet: run the command
      "cancel"  you never said anything: drop it
    """

    def __init__(self, noise_floor: float = 0.003, silence_s: float = 0.8,
                 max_s: float = 10.0, no_speech_s: float = 4.0, min_speech_s: float = 0.2,
                 rate: int = SAMPLE_RATE):
        self.threshold = max(0.008, noise_floor * 3.5)
        self.silence_s, self.max_s, self.no_speech_s = silence_s, max_s, no_speech_s
        self.min_speech_s, self.rate = min_speech_s, rate
        self.elapsed = self.speech = self.silence = 0.0

    @property
    def heard_speech(self) -> bool:
        return self.speech >= self.min_speech_s

    def push(self, block: np.ndarray) -> str:
        seconds = block.size / self.rate
        self.elapsed += seconds
        rms = float(np.sqrt(np.mean(block * block))) if block.size else 0.0
        if rms >= self.threshold:
            self.speech += seconds
            self.silence = 0.0
        else:
            self.silence += seconds
        if self.elapsed >= self.max_s:
            return "end" if self.heard_speech else "cancel"
        if not self.heard_speech and self.elapsed >= self.no_speech_s:
            return "cancel"
        if self.heard_speech and self.silence >= self.silence_s:
            return "end"
        return "listen"


class WakeLoop:
    """Glue between the mic and the detector. Call feed() with every mic block
    (from a worker thread, not the audio thread).

    on_wake()   the wake word was heard: start recording
    on_end()    the command is over: stop recording and run it
    on_cancel() nothing was said after the wake word
    muted()     True while Jarvis talks or you hold the talk key
    """

    COOLDOWN_S = 0.6  # ignore the echo right after Jarvis stops talking

    def __init__(self, detector, on_wake, on_end, on_cancel, muted=lambda: False,
                 rate: int = SAMPLE_RATE, log=print):
        self.detector = detector
        self.on_wake, self.on_end, self.on_cancel, self.muted = on_wake, on_end, on_cancel, muted
        self.rate = rate
        self.log = log
        self.recording = False
        self._pending = np.zeros(0, dtype=np.int16)
        self._levels: list[float] = []  # recent loudness, to learn the room's noise
        self._skip = 0  # samples still to ignore after being muted
        self._was_muted = False
        self._endpointer: Endpointer | None = None
        self.last_score = 0.0

    def _noise_floor(self) -> float:
        if not self._levels:
            return 0.003
        return float(np.percentile(self._levels, 20))

    def feed(self, block: np.ndarray) -> None:
        if self.recording:
            verdict = self._endpointer.push(block)
            if verdict != "listen":
                self.recording = False
                self._pending = np.zeros(0, dtype=np.int16)
                self.detector.reset()
                (self.on_end if verdict == "end" else self.on_cancel)()
            return

        if self.muted():
            self._was_muted = True
            self._pending = np.zeros(0, dtype=np.int16)
            return
        if self._was_muted:  # just un-muted: start fresh and skip the echo
            self._was_muted = False
            self._skip = int(self.COOLDOWN_S * self.rate)
            self.detector.reset()
        if self._skip > 0:
            self._skip -= block.size
            return

        if block.size:
            self._levels.append(float(np.sqrt(np.mean(block * block))))
            del self._levels[:-200]  # about the last 2 to 4 seconds
        pcm = (np.clip(block, -1.0, 1.0) * 32767).astype(np.int16)
        self._pending = np.concatenate([self._pending, pcm])
        while self._pending.size >= FRAME:
            frame, self._pending = self._pending[:FRAME], self._pending[FRAME:]
            t0 = time.perf_counter()
            score = self.detector.score(frame)
            self.last_score = score
            if score >= self.detector.threshold:
                self.log(f"  wake word ({score:.2f}, {(time.perf_counter() - t0) * 1000:.1f} ms)")
                self.detector.reset()
                self._pending = np.zeros(0, dtype=np.int16)
                self._endpointer = Endpointer(noise_floor=self._noise_floor(), rate=self.rate)
                self.recording = True
                self.on_wake()
                return

    def abort(self) -> None:
        """Stop a wake recording without running anything (the talk key took over)."""
        self.recording = False
        self._pending = np.zeros(0, dtype=np.int16)
