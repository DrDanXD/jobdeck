"""The Jarvis core: what the app tells the HUD at each stage, the labels it
shows, and (in headless Chrome) that core.html renders those calls."""

import shutil
import subprocess
import tempfile
import time
from types import SimpleNamespace as NS

import pytest
from test_brain import FakeClient, FakeToolbox, cfg, text, tool
from test_browser import _chrome, _free_port

from jarvis.app import Jarvis
from jarvis.brain import Brain, BrainError
from jarvis.browser import Browser
from jarvis.hud import CORE_HTML, RecordingHUD, ScriptHUD
from jarvis.platforms.base import NullAdapter
from jarvis.tools import describe


def quiet(*a, **k):
    pass


def steps(hud):
    return [e[1] for e in hud.events if e[0] == "step"]


def wait_for(cond, timeout=2.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if cond():
            return True
        time.sleep(0.02)
    return cond()


def test_fast_path_shows_each_step_then_stands_by():
    hud, os_adapter, toolbox = RecordingHUD(), NullAdapter(), FakeToolbox()
    app = Jarvis(cfg(), os_adapter, toolbox, Brain(toolbox, cfg(), client=FakeClient([])), hud, log=quiet)

    assert app.handle("go to claude, new chat, type hello world and send") == ""

    assert ("heard", "go to claude, new chat, type hello world and send") in hud.events
    assert steps(hud) == ["Open Claude", "New chat", "Type “hello world”", "Send"]
    assert hud.states() == ["acting", "idle"]
    assert ("done",) in hud.events
    assert not any(e[0] == "say" and e[1] for e in hud.events)  # silent success, just a chime


def test_voice_ack_says_done_sir():
    hud, os_adapter, toolbox = RecordingHUD(), NullAdapter(), FakeToolbox()
    app = Jarvis(cfg(ack="voice"), os_adapter, toolbox, Brain(toolbox, cfg(), client=FakeClient([])),
                 hud, log=quiet)
    app.handle("open claude")
    assert ("say", "Done, sir.") in os_adapter.log
    assert ("say", "Done, sir.") in hud.events
    assert "speaking" in hud.states()
    assert wait_for(lambda: hud.states()[-1] == "idle")  # back to standby when the voice stops


def test_brain_command_thinks_acts_then_speaks():
    client = FakeClient([
        NS(stop_reason="tool_use", content=[
            tool("t1", "open_site", site="claude"),
            tool("t2", "read_chats", site="claude", limit=5),
        ]),
        NS(stop_reason="end_turn", content=[text("Three threads, sir: the pitch, the plan, the roadmap.")]),
    ])
    hud, os_adapter, toolbox = RecordingHUD(), NullAdapter(), FakeToolbox()
    app = Jarvis(cfg(), os_adapter, toolbox, Brain(toolbox, cfg(), client=client, log=quiet), hud, log=quiet)

    reply = app.handle("summarize my last five claude chats")

    assert reply.startswith("Three threads")
    assert steps(hud) == ["Open Claude", "Read 5 chats"]
    assert hud.states()[:4] == ["thinking", "acting", "acting", "thinking"]
    assert "speaking" in hud.states()
    assert ("say", reply) in hud.events
    assert ("say", reply) in os_adapter.log
    assert wait_for(lambda: hud.states()[-1] == "idle")


def test_failed_fast_step_is_marked_and_the_brain_takes_over():
    client = FakeClient([NS(stop_reason="end_turn", content=[text("It's open in the app instead.")])])
    hud, toolbox = RecordingHUD(), FakeToolbox(fail={"open_site"})
    app = Jarvis(cfg(), NullAdapter(), toolbox, Brain(toolbox, cfg(), client=client, log=quiet), hud, log=quiet)
    app.handle("open claude")
    assert ("step", "Open Claude", False) in hud.events
    assert "thinking" in hud.states()


def test_errors_turn_the_core_red_then_back_to_standby(monkeypatch):
    class BrokenBrain:
        def run(self, *a, **k):
            raise BrainError("I need a Claude sign-in for that.")

    hud, os_adapter = RecordingHUD(), NullAdapter()
    app = Jarvis(cfg(), os_adapter, FakeToolbox(), BrokenBrain(), hud, log=quiet)
    timers = []
    monkeypatch.setattr(app, "_later", lambda s, turn, fn: timers.append((turn, fn)))

    app.handle("what's on my screen and why")

    assert hud.states()[-1] == "error"
    assert ("say", "I need a Claude sign-in for that.") in hud.events
    turn, back_to_idle = timers[-1]
    back_to_idle()
    assert hud.states()[-1] == "idle"


def test_greeting_uses_the_persona():
    hud, os_adapter = RecordingHUD(), NullAdapter()
    app = Jarvis(cfg(call_me="boss"), os_adapter, FakeToolbox(), None, hud, log=quiet)
    app.greet()
    assert ("say", "Online and ready, boss.") in os_adapter.log
    app = Jarvis(cfg(call_me=""), NullAdapter(), FakeToolbox(), None, RecordingHUD(), log=quiet)
    assert app._address("Done.") == "Done."


def test_labels():
    assert describe("open_site", {"site": "chatgpt"}) == "Open ChatGPT"
    assert describe("open_chat", {"query": "the pitch deck"}) == "Open chat “the pitch deck”"
    assert describe("type_text", {"text": "a" * 60}).endswith("…”")
    assert describe("ask", {"site": "gemini", "prompt": "hi"}) == "Ask Gemini"
    assert describe("open_url", {"url": "https://www.youtube.com/watch?v=1"}) == "Open youtube.com"
    assert describe("press_keys", {"keys": "cmd+t"}) == "Press cmd+t"
    assert describe("read_chats", {}) == "Read chats"
    assert describe("something_new", {}) == "Something new"


def test_script_hud_writes_safe_javascript():
    sent = []
    hud = ScriptHUD(send=sent.append)
    hud.state("acting")
    hud.state("party")  # unknown states fall back to standby
    hud.step('Type “</script>"x"”', 6.04)
    hud.level(0.5)
    hud.level(0.6)  # within 1/30 s of the last one: dropped
    hud.config(name="Jarvis", mode="corner")
    assert sent[0] == 'window.jarvis && jarvis.state("acting");'
    assert sent[1] == 'window.jarvis && jarvis.state("idle");'
    assert sent[2] == 'window.jarvis && jarvis.step("Type “</script>\\"x\\"”", 6.0, true);'
    assert sum(js.startswith("window.jarvis && jarvis.level(") for js in sent) == 1
    assert sent[-1] == 'window.jarvis && jarvis.config({"name": "Jarvis", "mode": "corner"});'


# --------------------------------------------------------------------------- #
# core.html in a real browser, driven by the exact JavaScript the app sends
# --------------------------------------------------------------------------- #

@pytest.fixture(scope="module")
def core_tab():
    chrome = _chrome()
    if not chrome:
        pytest.skip("no Chrome/Chromium available")
    port = _free_port()
    profile = tempfile.mkdtemp(prefix="jarvis-hud-")
    proc = subprocess.Popen(
        [chrome, "--headless=new", "--no-sandbox", "--disable-gpu", f"--remote-debugging-port={port}",
         f"--user-data-dir={profile}", "--no-first-run", "--allow-file-access-from-files", "about:blank"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    browser = Browser(port=port, browser_path=chrome, profile_dir=profile)
    deadline = time.time() + 20
    while not browser.is_up():
        if time.time() > deadline:
            proc.kill()
            pytest.skip("Chrome did not open its DevTools port")
        time.sleep(0.1)
    tab = browser.new_tab(CORE_HTML.as_uri())
    assert wait_for(lambda: tab.js("typeof window.jarvis") == "object", timeout=10)
    yield tab
    proc.kill()
    shutil.rmtree(profile, ignore_errors=True)


def test_core_page_renders_what_the_app_sends(core_tab):
    sent = []
    client = FakeClient([
        NS(stop_reason="tool_use", content=[tool("t1", "open_chat", query="pitch deck")]),
        NS(stop_reason="end_turn", content=[text("Opened it, sir.")]),
    ])
    toolbox = FakeToolbox()
    app = Jarvis(cfg(), NullAdapter(), toolbox, Brain(toolbox, cfg(), client=client, log=quiet),
                 ScriptHUD(send=sent.append), log=quiet)

    app.handle("go to claude, new chat, type hello world and send")
    for js in sent:
        core_tab.js(js)
    page = core_tab.js("""({
        steps: [...document.querySelectorAll('#steps .step .label')].map(e => e.textContent),
        status: document.getElementById('status').textContent,
        total: document.getElementById('total').textContent,
        heard: document.getElementById('heard').textContent,
    })""")
    assert page["steps"] == ["Open Claude", "New chat", "Type “hello world”", "Send"]
    assert page["status"] == "STANDING BY"
    assert page["total"].startswith("DONE IN ")
    assert page["heard"] == "“go to claude, new chat, type hello world and send”"

    sent.clear()
    app.handle("open the chat where I worked on the pitch deck and tell me where we left off")
    for js in sent:
        core_tab.js(js)
    page = core_tab.js("""({
        reply: document.getElementById('reply').textContent,
        status: document.getElementById('status').textContent,
        steps: [...document.querySelectorAll('#steps .step .label')].map(e => e.textContent),
        collapsed: document.getElementById('steps').classList.contains('collapsed'),
    })""")
    assert page["reply"] == "Opened it, sir."
    assert page["steps"] == ["Open chat “pitch deck”"]
    assert page["collapsed"]  # the answer replaces the finished steps
    assert page["status"] in ("SPEAKING", "STANDING BY")
