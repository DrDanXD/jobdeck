"""Drives a real (headless) Chrome against a fake chat site over CDP.

Skipped when no Chrome/Chromium is installed. Set SARATHI_TEST_CHROME to point
at a specific browser binary.
"""

import http.server
import os
import shutil
import socket
import subprocess
import tempfile
import threading
import time
from pathlib import Path

import pytest

from sarathi import sites
from sarathi.browser import Browser, ChatDriver, best_match, Chat
from sarathi.platforms.base import NullAdapter
from sarathi.tools import Toolbox

MOCK_HTML = (Path(__file__).parent / "mock_site" / "index.html").read_bytes()


def _free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _chrome():
    for path in (
        os.environ.get("SARATHI_TEST_CHROME", ""),
        "/opt/pw-browsers/chromium-1243/chrome-linux64/chrome",
        shutil.which("chromium") or "",
        shutil.which("google-chrome") or "",
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    ):
        if path and Path(path).exists():
            return path
    return None


class _Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):  # every path is the single-page app
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.end_headers()
        self.wfile.write(MOCK_HTML)

    def log_message(self, *args):
        pass


@pytest.fixture(scope="module")
def env():
    chrome = _chrome()
    if not chrome:
        pytest.skip("no Chrome/Chromium available")
    web_port = _free_port()
    server = http.server.ThreadingHTTPServer(("127.0.0.1", web_port), _Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()

    origin = f"http://127.0.0.1:{web_port}"
    mock = sites.Site(
        key="mock",
        name="MockChat",
        host=f"127.0.0.1:{web_port}",
        home=f"{origin}/new",
        new_chat=f"{origin}/new",
        new_chat_path="/new",
        chat_path=r"^/chat/[0-9a-zA-Z-]{8,}",
    )
    sites.SITES["mock"] = mock

    cdp_port = _free_port()
    profile = tempfile.mkdtemp(prefix="sarathi-test-")
    proc = subprocess.Popen(
        [chrome, "--headless=new", "--no-sandbox", "--disable-gpu", f"--remote-debugging-port={cdp_port}",
         f"--user-data-dir={profile}", "--no-first-run", "about:blank"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    browser = Browser(port=cdp_port, browser_path=chrome, profile_dir=profile)
    deadline = time.time() + 20
    while not browser.is_up():
        if time.time() > deadline:
            proc.kill()
            pytest.skip("Chrome did not open its DevTools port")
        time.sleep(0.1)
    browser.pid = proc.pid
    yield browser
    del sites.SITES["mock"]
    proc.kill()
    server.shutdown()
    shutil.rmtree(profile, ignore_errors=True)


def _path(driver):
    _, tab = driver.go("mock")
    return tab.js("location.pathname")


def test_go_opens_and_reuses_tab(env):
    driver = ChatDriver(env)
    site, tab = driver.go("mock")
    assert site.key == "mock"
    _, tab2 = driver.go("mock")
    assert tab2.id == tab.id  # second time it reuses the tab


def test_list_and_open_chat(env):
    driver = ChatDriver(env)
    chats = driver.list_chats("mock")
    assert [c.title for c in chats] == [
        "Pitch deck for investors",
        "Brain aging research notes",
        "O-1 visa evidence plan",
    ]
    t0 = time.perf_counter()
    msg = driver.open_chat("brain aging", "mock")
    took = time.perf_counter() - t0
    assert "Brain aging research notes" in msg
    assert _path(driver) == "/chat/bbbb2222-brain"
    assert "Inflammation" in driver.read(site_key="mock")["text"]
    print(f"open_chat took {took * 1000:.0f} ms")


def test_new_chat_type_send_and_wait(env):
    driver = ChatDriver(env)
    driver.open_chat("pitch deck", "mock")
    driver.new_chat("mock")
    assert _path(driver) == "/new"
    t0 = time.perf_counter()
    driver.type_text("Hello from Sarathi", "mock")
    driver.send("mock")
    took = time.perf_counter() - t0
    reply = driver.wait_for_reply(site_key="mock")
    assert "User: Hello from Sarathi" in reply
    assert "several words." in reply  # waited for the whole streamed answer
    print(f"type+send took {took * 1000:.0f} ms")


def test_ask_waits_for_answer(env):
    driver = ChatDriver(env)
    answer = driver.ask("What is 2 plus 2?", "mock", new_chat=True, wait=True)
    assert "You said What is 2 plus 2?" in answer
    assert "several words." in answer


def test_read_chats(env):
    driver = ChatDriver(env)
    t0 = time.perf_counter()
    chats = driver.read_chats("mock", limit=3)
    took = time.perf_counter() - t0
    assert [c["title"] for c in chats][0] == "Pitch deck for investors"
    joined = " ".join(c["text"] for c in chats)
    for fact in ("brain aging costs billions", "Inflammation", "original contributions"):
        assert fact in joined
    print(f"read 3 chats in {took * 1000:.0f} ms")


def test_toolbox_runs_router_style_steps(env):
    os_adapter = NullAdapter()
    toolbox = Toolbox(os_adapter, ChatDriver(env))
    for tool, args in [
        ("open_site", {"site": "mock"}),
        ("new_chat", {"site": "mock"}),
        ("type_text", {"text": "steps work", "site": "mock"}),
        ("send", {"site": "mock"}),
    ]:
        toolbox.run(tool, args)
    out = toolbox.run("wait_for_reply", {"site": "mock"})
    assert "User: steps work" in out
    listing = toolbox.run("list_chats", {"site": "mock"})
    assert "1. Pitch deck for investors" in listing


def test_best_match_scores():
    chats = [Chat("Pitch deck for investors", "/a"), Chat("O-1 visa evidence plan", "/b")]
    assert best_match("my visa", chats)[0].path == "/b"
    assert best_match("investor pitch", chats)[0].path == "/a"
    assert best_match("quantum gravity", chats)[1] < 0.45
