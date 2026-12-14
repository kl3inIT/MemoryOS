"""Window maths shared by the host-side report: no I/O."""
from __future__ import annotations

import json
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


def summarize_events(lines: list[str], start: float, end: float) -> dict[str, dict[str, int]]:
    """Per container, the OOM kills, deaths and starts in `docker events --format '{{json .}}'` lines inside the window.

    Docker clears a container's OOMKilled flag when its restart policy starts it again, so the events are the only
    record of an OOM kill that the container recovered from.
    """
    counts: dict[str, dict[str, int]] = {}
    for line in lines:
        line = line.strip()
        if not line:
            continue
        event = json.loads(line)
        if event.get("Type") != "container" or not start <= event.get("time", 0) <= end:
            continue
        kind = {"oom": "oom_kills", "die": "deaths", "start": "starts"}.get(event.get("Action"))
        if kind is None:
            continue
        name = event.get("Actor", {}).get("Attributes", {}).get("name", event.get("id", "unknown"))
        entry = counts.setdefault(name, {"oom_kills": 0, "deaths": 0, "starts": 0})
        entry[kind] += 1
    return counts
