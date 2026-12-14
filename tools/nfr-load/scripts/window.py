"""Window maths shared by the host-side report: no I/O."""
from __future__ import annotations

from datetime import datetime, timezone


def parse_instant(text: str) -> float:
    """Epoch seconds from an RFC 3339 instant (`Z` or an offset) or a plain epoch number."""
    try:
        return float(text)
    except ValueError:
        pass
    parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        raise ValueError(f"instant {text!r} has no time zone")
    return parsed.timestamp()


def summarize(values: list[float]) -> dict[str, float] | None:
    if not values:
        return None
    return {"avg": sum(values) / len(values), "max": max(values), "min": min(values), "samples": len(values)}


def count_restarts(uptimes_ms: list[float]) -> int:
    """A process restarts when its uptime goes down between two samples."""
    return sum(1 for before, after in zip(uptimes_ms, uptimes_ms[1:]) if after < before)


def started_inside(started_at: str, start: float, end: float) -> bool:
    """Whether a container (re)started within [start, end]; `started_at` is Docker's RFC 3339 time with nanoseconds."""
    if started_at.startswith("0001-"):
        return False
    head, _, rest = started_at.partition(".")
    if rest:
        zone = rest.lstrip("0123456789")
        started_at = head + zone
    return start <= parse_instant(started_at) <= end


def iso(epoch: float) -> str:
    return datetime.fromtimestamp(epoch, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def cpu_busy_fraction(before: list[int], after: list[int]) -> float:
    """Busy share between two `cpu` lines of /proc/stat (user nice system idle iowait irq softirq steal ...)."""
    idle = (after[3] + after[4]) - (before[3] + before[4])
    total = sum(after[:8]) - sum(before[:8])
    return 0.0 if total <= 0 else 1 - idle / total
