#!/usr/bin/env python3
"""Samples whole-host CPU and per-container memory while the load test runs; stop it with Ctrl-C.

Prometheus has no host or container series, so this is the source of P-07's host CPU average and of memory per
container. It reads /proc/stat and `docker stats`, and writes one CSV row per container per sample.

  host_sample.py --out /path/to/host.csv [--interval 15]
Summarise afterwards with: host_sample.py --summarize /path/to/host.csv --start <run start> --end <run end>
"""
from __future__ import annotations

import argparse
import csv
import json
import subprocess
import time
from collections import defaultdict

from window import cpu_busy_fraction, parse_instant, summarize

UNITS = {"B": 1, "KiB": 1024, "MiB": 1024**2, "GiB": 1024**3, "TiB": 1024**4}


def read_cpu() -> list[int]:
    with open("/proc/stat") as stat:
        return [int(field) for field in stat.readline().split()[1:]]


def parse_bytes(text: str) -> float:
    number = text.strip().split(" / ")[0]
    for unit in sorted(UNITS, key=len, reverse=True):
        if number.endswith(unit):
            return float(number[: -len(unit)]) * UNITS[unit]
    raise ValueError(f"unknown size {number!r}")


def sample(out: str, interval: int) -> None:
    previous = read_cpu()
    with open(out, "a", newline="") as handle:
        writer = csv.writer(handle)
        if handle.tell() == 0:
            writer.writerow(["epoch", "host_cpu_busy", "container", "mem_bytes", "container_cpu_percent"])
        while True:
            time.sleep(interval)
            current = read_cpu()
            busy = cpu_busy_fraction(previous, current)
            previous = current
            stats = subprocess.run(
                ["docker", "stats", "--no-stream", "--format", "{{json .}}"],
                check=True, capture_output=True, text=True,
            ).stdout.splitlines()
            now = int(time.time())
            for line in stats:
                row = json.loads(line)
                writer.writerow([now, f"{busy:.4f}", row["Name"], int(parse_bytes(row["MemUsage"])), row["CPUPerc"].rstrip("%")])
            handle.flush()


def summarize_file(path: str, start: float | None = None, end: float | None = None) -> dict:
    """Host CPU and memory per container; with start and end, only the samples taken inside that window."""
    host, memory = [], defaultdict(list)
    seen = set()
    with open(path, newline="") as handle:
        for row in csv.DictReader(handle):
            epoch = float(row["epoch"])
            if (start is not None and epoch < start) or (end is not None and epoch > end):
                continue
            if row["epoch"] not in seen:
                seen.add(row["epoch"])
                host.append(float(row["host_cpu_busy"]))
            memory[row["container"]].append(float(row["mem_bytes"]))
    return {
        "host_cpu_busy": summarize(host),
        "host_cpu_under_80_percent": bool(host) and sum(host) / len(host) < 0.8,
        "container_mem_bytes": {name: summarize(values) for name, values in sorted(memory.items())},
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out")
    parser.add_argument("--interval", type=int, default=15)
    parser.add_argument("--summarize")
    parser.add_argument("--start", help="with --summarize: first instant of the run window (RFC 3339 or epoch seconds)")
    parser.add_argument("--end", help="with --summarize: last instant of the run window")
    args = parser.parse_args()
    if args.summarize:
        if not (args.start and args.end):
            parser.error("--summarize needs --start and --end, so samples outside the run do not count")
        print(json.dumps(summarize_file(args.summarize, parse_instant(args.start), parse_instant(args.end)), indent=2))
    elif args.out:
        try:
            sample(args.out, args.interval)
        except KeyboardInterrupt:
            pass
    else:
        parser.error("give --out or --summarize")


if __name__ == "__main__":
    main()
