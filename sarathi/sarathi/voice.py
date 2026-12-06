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

import numpy as np

SAMPLE_RATE = 16000

# Words Whisper should expect. Helps it write "Claude", not "cloud".
VOCAB_PROMPT = (
    "Sarathi, open Claude, ChatGPT, Gemini. New chat. Go to my chat about the pitch deck. "
    "Type hello and send. Summarize my chats."
)

# Whisper sometimes invents these on silence.
HALLUCINATIONS = {"", "you", "thank you.", "thank you", "thanks for watching!", "bye.", "."}


class Recorder:
    """Keeps the mic stream open so recording starts instantly (no clipped
    first word); audio is only kept while the talk key is held."""

    def __init__(self):
        import sounddevice as sd

        self._frames: list[np.ndarray] = []
        self._recording = False
        self._lock = threading.Lock()
        self._stream = sd.InputStream(
            samplerate=SAMPLE_RATE, channels=1, dtype="float32", callback=self._callback
        )
        self._stream.start()

    def _callback(self, indata, frames, time_info, status):
        if self._recording:
            with self._lock:
                self._frames.append(indata.copy())

    def start(self) -> None:
        with self._lock:
            self._frames = []
        self._recording = True

    def stop(self) -> np.ndarray:
        time.sleep(0.12)  # catch the tail of the last word
        self._recording = False
        with self._lock:
            frames, self._frames = self._frames, []
        if not frames:
            return np.zeros(0, dtype=np.float32)
        return np.concatenate(frames).reshape(-1)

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
