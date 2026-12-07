"""Hands-free mode: deciding when you stopped talking, and the wake loop's
rules (never wake on Jarvis's own voice, cancel when nothing follows)."""

import numpy as np
import pytest

from jarvis.wake import FRAME, SAMPLE_RATE, Endpointer, WakeLoop

BLOCK = 512  # what a Mac mic callback typically hands over


def blocks(seconds, amplitude, freq=220.0):
    n = int(seconds * SAMPLE_RATE)
    t = np.arange(n) / SAMPLE_RATE
    if amplitude == 0:
        audio = np.zeros(n, dtype=np.float32)
    elif freq:
        audio = (amplitude * np.sin(2 * np.pi * freq * t)).astype(np.float32)
    else:
        audio = (amplitude * np.random.default_rng(0).standard_normal(n)).astype(np.float32)
    return [audio[i:i + BLOCK] for i in range(0, n, BLOCK)]


def run(endpointer, chunks):
    for i, block in enumerate(chunks):
        verdict = endpointer.push(block)
        if verdict != "listen":
            return verdict, (i + 1) * BLOCK / SAMPLE_RATE
    return "listen", len(chunks) * BLOCK / SAMPLE_RATE


def test_ends_shortly_after_you_stop_talking():
    ep = Endpointer(noise_floor=0.002)
    audio = blocks(0.3, 0.002, freq=0) + blocks(1.2, 0.08) + blocks(2.0, 0.002, freq=0)
    verdict, at = run(ep, audio)
    assert verdict == "end"
    assert 1.5 + 0.7 <= at <= 1.5 + 1.0  # about 0.8 s of quiet after the last word


def test_cancels_when_nothing_follows_the_wake_word():
    verdict, at = run(Endpointer(noise_floor=0.002), blocks(6.0, 0.002, freq=0))
    assert verdict == "cancel"
    assert 3.9 <= at <= 4.1


def test_long_commands_are_cut_at_the_limit():
    verdict, at = run(Endpointer(max_s=5.0), blocks(8.0, 0.08))
    assert verdict == "end"
    assert at == pytest.approx(5.0, abs=0.05)


def test_noisy_room_raises_the_bar():
    quiet_room, loud_room = Endpointer(noise_floor=0.001), Endpointer(noise_floor=0.02)
    assert quiet_room.threshold == 0.008
    assert loud_room.threshold == pytest.approx(0.07)


class ScriptedDetector:
    """Says "wake" on the frames you choose."""

    threshold = 0.5

    def __init__(self, wake_on_frames=()):
        self.wake_on = set(wake_on_frames)
        self.frames = 0
        self.resets = 0

    def score(self, frame):
        assert frame.dtype == np.int16 and frame.size == FRAME
        self.frames += 1
        return 0.97 if self.frames in self.wake_on else 0.01

    def reset(self):
        self.resets += 1


def make_loop(detector, muted=lambda: False):
    events = []
    loop = WakeLoop(
        detector,
        on_wake=lambda: events.append("wake"),
        on_end=lambda: events.append("end"),
        on_cancel=lambda: events.append("cancel"),
        muted=muted,
        log=lambda *a: None,
    )
    return loop, events


def test_wake_then_command_then_end():
    detector = ScriptedDetector(wake_on_frames={5})
    loop, events = make_loop(detector)
    for block in blocks(1.0, 0.002, freq=0):  # "hey jarvis" fires on the 5th frame
        loop.feed(block)
    assert events == ["wake"] and loop.recording
    for block in blocks(1.0, 0.08) + blocks(1.5, 0.002, freq=0):
        loop.feed(block)
    assert events == ["wake", "end"] and not loop.recording


def test_wake_with_nothing_after_it_cancels():
    loop, events = make_loop(ScriptedDetector(wake_on_frames={1}))
    for block in blocks(5.0, 0.002, freq=0):
        loop.feed(block)
    assert events == ["wake", "cancel"]


def test_never_listens_while_jarvis_is_talking():
    talking = {"now": True}
    detector = ScriptedDetector(wake_on_frames=set(range(1, 500)))
    loop, events = make_loop(detector, muted=lambda: talking["now"])
    for block in blocks(2.0, 0.08):  # Jarvis says "Jarvis" out loud: ignored
        loop.feed(block)
    assert events == [] and detector.frames == 0

    talking["now"] = False
    for block in blocks(WakeLoop.COOLDOWN_S - 0.1, 0.002, freq=0):  # the echo window
        loop.feed(block)
    assert events == [] and detector.frames == 0
    for block in blocks(0.5, 0.002, freq=0):
        loop.feed(block)
    assert events == ["wake"]
    assert detector.resets >= 2  # fresh start after the voice, and again after waking


def test_abort_hands_over_to_the_talk_key():
    loop, events = make_loop(ScriptedDetector(wake_on_frames={1}))
    for block in blocks(0.2, 0.002, freq=0):
        loop.feed(block)
    assert loop.recording
    loop.abort()
    assert not loop.recording and events == ["wake"]
