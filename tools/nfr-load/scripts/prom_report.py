#!/usr/bin/env python3
"""Reads the run window from the observability Prometheus and from Docker; prints a JSON report.

Run it on the host that runs the stack, after the load test:
  prom_report.py --prometheus-url http://127.0.0.1:9090 --start 2026-01-01T10:00:00Z --end 2026-01-01T10:20:00Z

Prometheus holds only what the services push over OTLP (JVM and process metrics per `service_name`); it has no
node-exporter or cAdvisor series. Host CPU of the Java services comes from `system_cpu_usage`; state of every container comes from `docker inspect`, and OOM kills, deaths and starts inside the window from
`docker events` (inspect alone loses the OOM flag when a restart policy starts the container again).
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import urllib.parse
import urllib.request

from window import count_restarts, iso, parse_instant, started_inside, summarize, summarize_events

CPU_LIMIT = 0.80

SERIES = {
    "system_cpu": "avg by (service_name) (system_cpu_usage)",
    "process_cpu": "avg by (service_name) (process_cpu_usage)",
    "heap_used_bytes": 'sum by (service_name) (jvm_memory_used_bytes{area="heap"})',
    "heap_max_bytes": 'sum by (service_name) (jvm_memory_max_bytes{area="heap"})',
    "rss_bytes": "max by (service_name) (process_resident_memory_bytes)",
    "uptime_ms": "max by (service_name) (process_uptime_milliseconds)",
}


def query_range(base: str, expr: str, start: float, end: float, step: int) -> dict[str, list[float]]:
    params = urllib.parse.urlencode({"query": expr, "start": start, "end": end, "step": step})
    with urllib.request.urlopen(f"{base.rstrip('/')}/api/v1/query_range?{params}", timeout=30) as response:
        body = json.load(response)
    if body.get("status") != "success":
        raise RuntimeError(f"Prometheus refused {expr!r}")
    return {
        item["metric"].get("service_name", "unknown"): [float(v) for _, v in item["values"]]
        for item in body["data"]["result"]
    }


def prometheus_section(base: str, start: float, end: float, step: int) -> dict:
    data = {name: query_range(base, expr, start, end, step) for name, expr in SERIES.items()}
    services = sorted({service for series in data.values() for service in series})
    report = {}
    for service in services:
        cpu = summarize(data["system_cpu"].get(service, []))
        entry = {
            "system_cpu": cpu,
            "process_cpu": summarize(data["process_cpu"].get(service, [])),
            "heap_used_bytes": summarize(data["heap_used_bytes"].get(service, [])),
            "heap_max_bytes": summarize(data["heap_max_bytes"].get(service, [])),
            "rss_bytes": summarize(data["rss_bytes"].get(service, [])),
            "restarts_seen_by_uptime": count_restarts(data["uptime_ms"].get(service, [])),
            "samples_expected": int((end - start) // step) + 1,
        }
        entry["cpu_under_80_percent"] = None if cpu is None else cpu["avg"] < CPU_LIMIT
        report[service] = entry
    return report


def docker_section(start: float, end: float) -> list[dict]:
    ids = subprocess.run(["docker", "ps", "-aq"], check=True, capture_output=True, text=True).stdout.split()
    if not ids:
        return []
    raw = subprocess.run(["docker", "inspect", *ids], check=True, capture_output=True, text=True).stdout
    rows = []
    for item in json.loads(raw):
        state = item["State"]
        rows.append(
            {
                "name": item["Name"].lstrip("/"),
                "running": state["Running"],
                "restart_count": item.get("RestartCount", 0),
                "oom_killed": state.get("OOMKilled", False),
                "started_at": state["StartedAt"],
                "started_in_window": started_inside(state["StartedAt"], start, end),
            }
        )
    return sorted(rows, key=lambda row: row["name"])


def docker_events_section(start: float, end: float) -> dict[str, dict[str, int]]:
    """OOM kills, deaths and starts per container in the window, from the Docker daemon's event history."""
    out = subprocess.run(
        ["docker", "events", "--since", str(int(start)), "--until", str(int(end) + 1), "--filter", "type=container",
         "--filter", "event=oom", "--filter", "event=die", "--filter", "event=start", "--format", "{{json .}}"],
        check=True, capture_output=True, text=True,
    ).stdout
    return summarize_events(out.splitlines(), start, end)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--prometheus-url", required=True)
    parser.add_argument("--start", required=True, help="RFC 3339 instant or epoch seconds")
    parser.add_argument("--end", required=True)
    parser.add_argument("--step", type=int, default=15, help="seconds between samples")
    parser.add_argument("--no-docker", action="store_true", help="skip the docker inspect section")
    args = parser.parse_args()
    start, end = parse_instant(args.start), parse_instant(args.end)
    if end <= start:
        parser.error("--end must be after --start")
    report = {
        "window": {"start": iso(start), "end": iso(end), "step_seconds": args.step},
        "prometheus": prometheus_section(args.prometheus_url, start, end, args.step),
    }
    if not args.no_docker:
        report["containers"] = docker_section(start, end)
        events = docker_events_section(start, end)
        report["container_events"] = events
        report["oom_kills_in_window"] = sum(entry["oom_kills"] for entry in events.values())
    json.dump(report, sys.stdout, indent=2)
    print()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
