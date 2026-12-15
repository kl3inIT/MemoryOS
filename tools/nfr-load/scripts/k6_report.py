#!/usr/bin/env python3
"""Prints, from k6's `--summary-export` JSON, one row per request kind: requests, throughput, p50/p95/p99 and error rate.

Usage: k6_report.py <summary.json>
Latency is `http_req_duration{kind:...}` (a chat row is the time to the end of each call, a stream included).
The error rate is `errors{kind:...}`: every API call that answered 4xx/5xx or not at all, and for chat also each
message send that was not 202 and each stream that did not end COMPLETED, so it counts samples, not requests.
"""
from __future__ import annotations

import json
import sys

HEADER = ("kind", "requests", "req/s", "p50 ms", "p95 ms", "p99 ms", "error rate")


def rows(metrics: dict) -> list[tuple]:
    kinds = sorted({name[len("http_reqs{kind:"):-1] for name in metrics if name.startswith("http_reqs{kind:")})
    out = []
    for kind in kinds:
        reqs = metrics[f"http_reqs{{kind:{kind}}}"]
        if not reqs.get("count"):
            continue
        latency = metrics.get(f"http_req_duration{{kind:{kind}}}", {})
        errs = metrics.get(f"errors{{kind:{kind}}}", {})
        out.append((kind, int(reqs["count"]), reqs.get("rate", 0.0), latency.get("med"), latency.get("p(95)"), latency.get("p(99)"), errs.get("value")))
    total = metrics.get("http_reqs")
    if total:
        out.append(("all", int(total["count"]), total.get("rate", 0.0), None, None, None, metrics.get("errors", {}).get("value")))
    return out


def fmt(value, kind: str) -> str:
    if value is None:
        return "-"
    if kind == "rate":
        return f"{value * 100:.2f}%"
    return f"{value:.1f}" if kind == "float" else str(value)


def render(metrics: dict) -> str:
    lines = [HEADER]
    for kind, count, rate, p50, p95, p99, err in rows(metrics):
        lines.append((kind, str(count), fmt(rate, "float"), fmt(p50, "float"), fmt(p95, "float"), fmt(p99, "float"), fmt(err, "rate")))
    widths = [max(len(line[i]) for line in lines) for i in range(len(HEADER))]
    return "\n".join("  ".join(cell.rjust(widths[i]) if i else cell.ljust(widths[i]) for i, cell in enumerate(line)) for line in lines)


def main() -> int:
    if len(sys.argv) != 2:
        print(__doc__, file=sys.stderr)
        return 2
    with open(sys.argv[1]) as handle:
        print(render(json.load(handle)["metrics"]))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
