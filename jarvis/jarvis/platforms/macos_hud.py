"""The Jarvis core as a floating macOS overlay.

A borderless, transparent NSPanel that:
  - floats above every app and on every Space, full-screen apps included
  - never takes focus (Jarvis types into the app you are using, not itself)
  - lets clicks pass straight through it
and shows ui/core.html in a WKWebView (GPU-drawn, 60 fps, about 1% CPU idle).

AppKit is main-thread only, so every update is queued onto the main run loop
with AppHelper.callAfter. Updates sent before the page has loaded wait in a
queue and are replayed when it finishes loading.
"""

from __future__ import annotations

import objc
from AppKit import (
    NSApplication,
    NSApplicationActivationPolicyAccessory,
    NSBackingStoreBuffered,
    NSColor,
    NSPanel,
    NSScreen,
    NSStatusWindowLevel,
    NSWindowCollectionBehaviorCanJoinAllSpaces,
    NSWindowCollectionBehaviorFullScreenAuxiliary,
    NSWindowCollectionBehaviorIgnoresCycle,
    NSWindowCollectionBehaviorStationary,
    NSWindowStyleMaskBorderless,
    NSWindowStyleMaskNonactivatingPanel,
)
from Foundation import NSURL, NSMakeRect, NSObject
from PyObjCTools import AppHelper
from WebKit import WKWebView, WKWebViewConfiguration

from ..hud import CORE_HTML, ScriptHUD

SIZES = {"corner": (300, 470), "center": (440, 660)}
MARGIN = 14

try:
    _NAV_PROTOCOLS = [objc.protocolNamed("WKNavigationDelegate")]
except Exception:  # older PyObjC: the informal protocol still works
    _NAV_PROTOCOLS = []


class _PageWatcher(NSObject, protocols=_NAV_PROTOCOLS):
    """Tells the HUD when core.html has loaded."""

    def webView_didFinishNavigation_(self, webview, navigation):
        callback = getattr(self, "on_loaded", None)
        if callback:
            callback()


class MacHUD(ScriptHUD):
    needs_main_loop = True

    def __init__(self, mode: str = "corner"):
        super().__init__(send=self._queue_js)
        self.mode = mode if mode in SIZES else "corner"
        self._ready = False
        self._pending: list[str] = []
        self._build()

    # -- window -------------------------------------------------------------- #

    def _frame(self):
        width, height = SIZES[self.mode]
        screen = (NSScreen.mainScreen() or NSScreen.screens()[0]).visibleFrame()
        if self.mode == "center":
            x = screen.origin.x + (screen.size.width - width) / 2
            y = screen.origin.y + (screen.size.height - height) / 2
        else:  # top-right corner, under the menu bar
            x = screen.origin.x + screen.size.width - width - MARGIN
            y = screen.origin.y + screen.size.height - height - MARGIN / 2
        return NSMakeRect(x, y, width, height)

    def _build(self) -> None:
        if not CORE_HTML.is_file():
            raise FileNotFoundError(f"missing {CORE_HTML}")
        app = NSApplication.sharedApplication()
        app.setActivationPolicy_(NSApplicationActivationPolicyAccessory)  # no Dock icon

        panel = NSPanel.alloc().initWithContentRect_styleMask_backing_defer_(
            self._frame(),
            NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel,
            NSBackingStoreBuffered,
            False,
        )
        panel.setOpaque_(False)
        panel.setBackgroundColor_(NSColor.clearColor())
        panel.setHasShadow_(False)
        panel.setLevel_(NSStatusWindowLevel)
        panel.setIgnoresMouseEvents_(True)
        panel.setHidesOnDeactivate_(False)
        panel.setCollectionBehavior_(
            NSWindowCollectionBehaviorCanJoinAllSpaces
            | NSWindowCollectionBehaviorStationary
            | NSWindowCollectionBehaviorFullScreenAuxiliary
            | NSWindowCollectionBehaviorIgnoresCycle
        )

        web = WKWebView.alloc().initWithFrame_configuration_(
            panel.contentView().bounds(), WKWebViewConfiguration.alloc().init()
        )
        web.setValue_forKey_(False, "drawsBackground")  # see-through page background
        web.setAutoresizingMask_(18)  # NSViewWidthSizable | NSViewHeightSizable
        self._watcher = _PageWatcher.alloc().init()
        self._watcher.on_loaded = self._on_loaded
        web.setNavigationDelegate_(self._watcher)
        panel.setContentView_(web)

        url = NSURL.fileURLWithPath_(str(CORE_HTML))
        web.loadFileURL_allowingReadAccessToURL_(url, url.URLByDeletingLastPathComponent())
        panel.orderFrontRegardless()
        self._panel, self._web = panel, web

    # -- JavaScript bridge ---------------------------------------------------- #

    def _queue_js(self, js: str) -> None:
        AppHelper.callAfter(self._run_js, js)

    def _run_js(self, js: str) -> None:  # main thread
        if not self._ready:
            self._pending.append(js)
            return
        self._web.evaluateJavaScript_completionHandler_(js, None)

    def _on_loaded(self) -> None:  # main thread
        self._ready = True
        pending, self._pending = self._pending, []
        for js in pending:
            self._web.evaluateJavaScript_completionHandler_(js, None)

    def close(self) -> None:
        AppHelper.callAfter(self._panel.orderOut_, None)
