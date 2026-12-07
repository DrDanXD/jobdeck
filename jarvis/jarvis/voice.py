"""Ears: microphone + speech-to-text, all on your machine.

Backends:
  mlx            Apple Silicon, fastest on a Mac (pip install mlx-whisper)
  faster-whisper any CPU, Mac Intel / Windows / Linux (pip install faster-whisper)
"""

from __future__ import annotations

import importlib.util
import platform
import threading
import time
from collections import deque

import numpy as np

SAMPLE_RATE = 16000

# Words Whisper should expect. Helps it write "Claude", not "cloud".
VOCAB_PROMPT = (
    "Jarvis, open Claude, ChatGPT, Gemini. New chat. Go to my chat about the pitch deck. "
    "Type hello and send. Summarize my chats."
)

# Whisper sometimes invents these on silence.
HALLUCINATIONS = {"", "you", "thank you.", "thank you", "thanks for watching!", "bye.", "."}


class Recorder:
    """Keeps the mic stream open so recording starts instantly (no clipped
    first word). Audio is only kept while recording, plus a short rolling
    buffer so a wake word can include the words said just before it fired.

    on_level(rms) gets the loudness of every block (drives the HUD orb).
    on_audio(block) gets every block (feeds the wake word).
    Both run on the audio thread, so they must return fast."""

    def __init__(self, on_level=None, on_audio=None, preroll_seconds: float = 1.0):
        import sounddevice as sd

        self._frames: list[np.ndarray] = []
        self._ring: deque[np.ndarray] = deque()
        self._ring_samples = 0
        self._ring_max = int(preroll_seconds * SAMPLE_RATE)
        self._recording = False
        self._lock = threading.Lock()
        self.on_level = on_level
        self.on_audio = on_audio
        self._stream = sd.InputStream(
            samplerate=SAMPLE_RATE, channels=1, dtype="float32", callback=self._callback
        )
        self._stream.start()

    def _callback(self, indata, frames, time_info, status):
        block = indata[:, 0].copy()
        with self._lock:
            if self._recording:
                self._frames.append(block)
            else:
                self._ring.append(block)
                self._ring_samples += block.size
                while self._ring and self._ring_samples - self._ring[0].size >= self._ring_max:
                    self._ring_samples -= self._ring.popleft().size
        if self.on_level is not None:
            self.on_level(float(np.sqrt(np.mean(block * block))) if block.size else 0.0)
        if self.on_audio is not None:
            self.on_audio(block)

    def start(self, preroll: float = 0.0) -> None:
        """Start keeping audio. preroll: seconds from just before now to keep too."""
        with self._lock:
            self._frames = []
            if preroll > 0 and self._ring:
                tail = np.concatenate(self._ring)[-int(preroll * SAMPLE_RATE):]
                self._frames.append(tail)
            self._ring.clear()
            self._ring_samples = 0
            self._recording = True

    def stop(self) -> np.ndarray:
        time.sleep(0.12)  # catch the tail of the last word
        with self._lock:
            self._recording = False
            frames, self._frames = self._frames, []
        if not frames:
            return np.zeros(0, dtype=np.float32)
        return np.concatenate(frames).reshape(-1)

    def cancel(self) -> None:
        with self._lock:
            self._recording = False
            self._frames = []

    def close(self) -> None:
        self._stream.stop()
        self._stream.close()


def _has(module: str) -> bool:
    return importlib.util.find_spec(module) is not None


class Transcriber:
    def __init__(self, backend: str = "auto", model: str = ""):
        if backend == "auto":
            apple_silicon = platform.system() == "Darwin" and platform.machine() == "arm64"
            if apple_silicon and _has("mlx_whisper"):
                backend = "mlx"
            elif _has("faster_whisper"):
                backend = "faster-whisper"
            else:
                raise RuntimeError(
                    "No speech-to-text engine installed. On a Mac with Apple Silicon run "
                    "`pip install mlx-whisper`; otherwise `pip install faster-whisper`."
                )
        self.backend = backend
        if backend == "mlx":
            import mlx_whisper

            self._mlx = mlx_whisper
            self.model = model or "mlx-community/whisper-large-v3-turbo"
        elif backend == "faster-whisper":
            from faster_whisper import WhisperModel

            self.model = model or "small.en"
            self._fw = WhisperModel(self.model, device="auto", compute_type="int8")
        else:
            raise ValueError(f"Unknown speech backend '{backend}'")

    def warm_up(self) -> None:
        """Load the model now so the first real command is fast."""
        self.transcribe(np.zeros(SAMPLE_RATE // 2, dtype=np.float32), min_seconds=0)

    def transcribe(self, audio: np.ndarray, min_seconds: float = 0.3) -> str:
        if audio.size < SAMPLE_RATE * min_seconds:
            return ""
        if min_seconds and float(np.sqrt(np.mean(audio**2))) < 0.004:
            return ""  # silence
        if self.backend == "mlx":
            result = self._mlx.transcribe(
                audio,
                path_or_hf_repo=self.model,
                language="en",
                initial_prompt=VOCAB_PROMPT,
                condition_on_previous_text=False,
            )
            text = result.get("text", "")
        else:
            segments, _ = self._fw.transcribe(
                audio,
                language="en",
                beam_size=1,
                initial_prompt=VOCAB_PROMPT,
                condition_on_previous_text=False,
            )
            text = "".join(s.text for s in segments)
        text = text.strip()
        return "" if text.lower() in HALLUCINATIONS else text
