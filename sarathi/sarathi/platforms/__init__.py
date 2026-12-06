from __future__ import annotations

import platform

from .base import NullAdapter, OSAdapter


def get_adapter(dry_run: bool = False) -> OSAdapter:
    if dry_run:
        return NullAdapter()
    system = platform.system()
    if system == "Darwin":
        from .macos import MacOSAdapter

        return MacOSAdapter()
    if system == "Windows":
        from .windows import WindowsAdapter

        return WindowsAdapter()
    return NullAdapter()


__all__ = ["get_adapter", "OSAdapter", "NullAdapter"]
