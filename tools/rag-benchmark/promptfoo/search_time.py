"""How long `POST /api/search` takes, from the calls the search rows recorded.

A call is the first of its question when the API held no vector for it and had to ask the embedding model;
otherwise it is a repeat. The API keeps the vector of a question for ten minutes after embedding it, per
reader and exact text (`OpenSearchIndexService.QUERY_VECTOR_TTL`), so which call is which follows from when
each one started. Only the calls in the given rows are known: a question the same account searched outside
them within ten minutes, or an API restart, is not.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable
from typing import NamedTuple

import summary

KEPT_SECONDS = 600.0


class Call(NamedTuple):
    question: str
    role: str
    variant: str
    started: float
    seconds: float


def calls(rows: Iterable[dict]) -> list[Call]:
    """Every timed call of the rows, in the order they started; none in rows recorded before timing."""
    found = [
        Call(
            str(row["id"]),
            str(row["role"]),
            str(row.get("variant") or summary.ASKED),
            float(call["startedAt"]),
            float(call["seconds"]),
        )
        for row in rows
        for call in row.get("calls") or []
    ]
    return sorted(found, key=lambda c: c.started)


def split(rows: Iterable[dict]) -> tuple[list[Call], list[Call]]:
    """The calls that embedded their question, and those that found its vector kept."""
    first, repeat = [], []
    embedded: dict[tuple[str, str, str], float] = {}
    for call in calls(rows):
        key = (call.question, call.role, call.variant)
        if key in embedded and call.started - embedded[key] < KEPT_SECONDS:
            repeat.append(call)
        else:
            embedded[key] = call.started
            first.append(call)
    return first, repeat


def in_flight(timed: list[Call]) -> int:
    """The most calls that were being answered at one moment."""
    moments = [(c.started, 1) for c in timed] + [(c.started + c.seconds, -1) for c in timed]
    most = now = 0
    # A call that ends when another starts does not overlap it: the ends sort first.
    for _, change in sorted(moments):
        now += change
        most = max(most, now)
    return most


def times(timed: list[Call]) -> dict:
    """p50 and p95 with their intervals, and the longest call; percentiles are nearest-rank."""
    clusters: dict[str, list[float]] = defaultdict(list)
    for call in timed:
        clusters[call.question].append(call.seconds)
    return {
        "n": len(timed),
        "p50": summary.bootstrap(clusters, summary.percentile(0.5)),
        "p95": summary.bootstrap(clusters, summary.percentile(0.95)),
        "max": max((c.seconds for c in timed), default=None),
    }


def _seconds(value: tuple) -> str:
    point, low, high = value
    return f"{point:.3f} s [{low:.3f}, {high:.3f}]"


def lines(rows: list[dict]) -> list[str]:
    """The time of the search calls as a Markdown table; nothing for rows without one."""
    first, repeat = split(rows)
    if not first:
        return []
    out = ["| Search call | Calls | p50 | p95 | Max |", "| --- | --- | --- | --- | --- |"]
    for label, timed in (("first (question embedded)", first), ("repeat (kept vector)", repeat)):
        if timed:
            t = times(timed)
            out.append(
                f"| {label} | {t['n']} | {_seconds(t['p50'])} | {_seconds(t['p95'])} |"
                f" {t['max']:.3f} s |"
            )
    configured = sorted({str(r["concurrency"]) for r in rows if r.get("concurrency")})
    return out + [
        "",
        f"Concurrency: configured {', '.join(configured) or 'not recorded'},"
        f" most calls in flight {in_flight(first + repeat)}.",
    ]
