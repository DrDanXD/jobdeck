"""Tests the brain's tool loop and the fast-path -> brain hand-off with a fake
Claude client (no network, no API key)."""

from types import SimpleNamespace as NS

from sarathi.app import Sarathi
from sarathi.brain import Brain
from sarathi.config import Config
from sarathi.platforms.base import NullAdapter
from sarathi.tools import ToolError


def cfg(**over):
    base = dict(model="claude-opus-5-5", effort="low", fast_mode=False, stt_backend="auto",
                stt_model="", hotkey="right_option", speak=True, voice_rate=215,
                browser_path="", cdp_port=9222, profile_dir="/tmp/x", default_site="claude")
    base.update(over)
    return Config(**base)


def text(t):
    return NS(type="text", text=t)


def tool(id_, tool_name, **args):
    return NS(type="tool_use", id=id_, name=tool_name, input=args)


class FakeClient:
    def __init__(self, responses):
        self.responses = list(responses)
        self.calls = []
        self.beta = NS(messages=NS(create=self._create))

    def _create(self, **kwargs):
        # Copy the messages list: the brain keeps appending to the same one.
        self.calls.append({**kwargs, "messages": list(kwargs["messages"])})
        return self.responses.pop(0)


class FakeToolbox:
    def __init__(self, fail=()):
        self.ran = []
        self.fail = set(fail)
        self.driver = NS(current=None)

    def run(self, name, args):
        self.ran.append((name, args))
        if name in self.fail:
            raise ToolError(f"{name} broke")
        return f"{name} ok"


def test_tool_loop_runs_tools_and_returns_spoken_reply():
    client = FakeClient([
        NS(stop_reason="tool_use", content=[
            NS(type="thinking", thinking=""),
            tool("t1", "open_site", site="claude"),
            tool("t2", "read_chats", site="claude", limit=5),
        ]),
        NS(stop_reason="end_turn", content=[text("Your chats are about fundraising and brain health.")]),
    ])
    toolbox = FakeToolbox()
    brain = Brain(toolbox, cfg(), client=client, log=lambda *a: None)
    reply = brain.run("summarize my last five claude chats")

    assert reply == "Your chats are about fundraising and brain health."
    assert toolbox.ran == [("open_site", {"site": "claude"}), ("read_chats", {"site": "claude", "limit": 5})]

    first, second = client.calls
    assert first["model"] == "claude-opus-5-5"
    assert first["output_config"] == {"effort": "low"}
    assert first["fallbacks"] == "default"
    assert first["betas"] == ["server-side-fallback-2026-07-01"]
    assert first["system"][0]["cache_control"] == {"type": "ephemeral"}
    assert "speed" not in first
    # Second request: assistant turn passed back whole (thinking included),
    # then ALL tool results in ONE user message.
    assistant, results = second["messages"][1], second["messages"][2]
    assert assistant["role"] == "assistant" and assistant["content"][0].type == "thinking"
    assert results["role"] == "user"
    assert [r["tool_use_id"] for r in results["content"]] == ["t1", "t2"]


def test_tool_errors_go_back_to_claude():
    client = FakeClient([
        NS(stop_reason="tool_use", content=[tool("t1", "open_app", name="Spotfy")]),
        NS(stop_reason="end_turn", content=[text("I couldn't find Spotify.")]),
    ])
    brain = Brain(FakeToolbox(fail={"open_app"}), cfg(), client=client, log=lambda *a: None)
    assert brain.run("open spotfy") == "I couldn't find Spotify."
    result = client.calls[1]["messages"][2]["content"][0]
    assert result["is_error"] is True and "open_app broke" in result["content"]


def test_refusal_is_handled():
    client = FakeClient([NS(stop_reason="refusal", content=[])])
    brain = Brain(FakeToolbox(), cfg(), client=client, log=lambda *a: None)
    assert brain.run("something") == "I can't help with that one."


def test_haiku_gets_no_fallbacks_and_fast_mode_only_where_supported():
    client = FakeClient([NS(stop_reason="end_turn", content=[text("ok")])])
    Brain(FakeToolbox(), cfg(model="claude-haiku-5-5", fast_mode=True), client=client,
          log=lambda *a: None).run("hi")
    call = client.calls[0]
    assert "fallbacks" not in call and "betas" not in call and "speed" not in call

    client = FakeClient([NS(stop_reason="end_turn", content=[text("ok")])])
    Brain(FakeToolbox(), cfg(fast_mode=True), client=client, log=lambda *a: None).run("hi")
    assert client.calls[0]["speed"] == "fast"


def test_fast_path_failure_hands_over_to_brain():
    client = FakeClient([NS(stop_reason="end_turn", content=[text("Opened YouTube in the browser.")])])
    toolbox = FakeToolbox(fail={"open_app"})
    os_adapter = NullAdapter()
    brain = Brain(toolbox, cfg(), client=client, log=lambda *a: None)
    app = Sarathi(cfg(), os_adapter, toolbox, brain, log=lambda *a: None)

    reply = app.handle("open spotify and type hello")
    assert reply == "Opened YouTube in the browser."
    # The brain was told what already happened and what failed.
    sent = client.calls[0]["messages"][0]["content"]
    assert "open_app(name='Spotify') failed" in sent
    assert ("say", "Opened YouTube in the browser.") in os_adapter.log


def test_fast_path_success_never_calls_claude():
    client = FakeClient([])
    toolbox = FakeToolbox()
    app = Sarathi(cfg(), NullAdapter(), toolbox, Brain(toolbox, cfg(), client=client),
                  log=lambda *a: None)
    assert app.handle("go to claude and open a new chat") == ""
    assert toolbox.ran == [("open_site", {"site": "claude"}), ("new_chat", {"site": "claude"})]
    assert client.calls == []


def test_missing_credentials_becomes_a_spoken_hint():
    import pytest

    from sarathi.brain import BrainError

    class NoAuth(FakeClient):
        def _create(self, **kwargs):
            raise TypeError('"Could not resolve authentication method. Expected one of api_key..."')

    brain = Brain(FakeToolbox(), cfg(), client=NoAuth([]), log=lambda *a: None)
    with pytest.raises(BrainError, match="ant auth login"):
        brain.run("summarize my chats")
