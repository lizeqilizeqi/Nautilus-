"""
Thread-safe activity log for long-running backtests.
The UI polls GET /api/nautilus/backtest/progress while the worker thread runs run_backtest / demo / sweep.
"""

from __future__ import annotations

import threading
from datetime import datetime, timezone
from typing import Any, List

_lock = threading.RLock()
_lines: List[str] = []
_milestone_percent: int = 0
_milestone_phase: str = "idle"
_engine_busy: bool = False


def clear() -> None:
    global _milestone_percent, _milestone_phase, _engine_busy
    with _lock:
        _lines.clear()
        _milestone_percent = 0
        _milestone_phase = "idle"
        _engine_busy = False


def set_milestone(percent: int, phase: str) -> None:
    """Coarse 0–100 progress and a machine-readable phase key for the UI."""
    global _milestone_percent, _milestone_phase
    pct = max(0, min(100, int(percent)))
    with _lock:
        _milestone_percent = pct
        _milestone_phase = phase


def set_engine_busy(busy: bool) -> None:
    """True while BacktestEngine.run() is executing (no finer-grained %)."""
    global _engine_busy
    with _lock:
        _engine_busy = busy


def append(message: str) -> None:
    ts = datetime.now(timezone.utc).strftime("%H:%M:%S")
    line = f"[{ts} UTC] {message}"
    with _lock:
        _lines.append(line)
        if len(_lines) > 800:
            del _lines[:-600]


def snapshot() -> List[str]:
    with _lock:
        return list(_lines)


def progress_snapshot() -> dict[str, Any]:
    with _lock:
        return {
            "lines": list(_lines),
            "percent": _milestone_percent,
            "phase": _milestone_phase,
            "engine_busy": _engine_busy,
        }
