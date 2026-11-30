"""Calls through the Hypomnema gateway, every attempt written to a ledger that enforces the call cap.

The owner's limit for this measurement is 400 Sonnet calls in all, retries and trial calls included, at most 2 at a
time. The ledger is the count: a call is refused once the ledger holds ``cap`` attempts for its model.
"""

from __future__ import annotations

import json
import os
import threading
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Any


class CapReached(Exception):
    """The ledger already holds the allowed number of calls for this model."""


class RateLimited(Exception):
    """The gateway answered a rate or usage limit: the run stops and keeps its rows."""


@dataclass
class Reply:
    status: int
    body: dict[str, Any]
    seconds: float


class Ledger:
    def __init__(self, path: Path, cap: int) -> None:
        self.path = path
        self.cap = cap
        self._lock = threading.Lock()

    def count(self, model: str) -> int:
        if not self.path.exists():
            return 0
        with self.path.open(encoding="utf-8") as lines:
            return sum(1 for line in lines if line.strip() and json.loads(line).get("model") == model)

    def reserve(self, model: str, purpose: str) -> None:
        with self._lock:
            if self.count(model) >= self.cap:
                raise CapReached(f"{model}: {self.cap} calls already in {self.path}")
            self.path.parent.mkdir(parents=True, exist_ok=True)
            with self.path.open("a", encoding="utf-8") as out:
                out.write(json.dumps({"at": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "model": model,
                                      "purpose": purpose}, ensure_ascii=False) + "\n")


def endpoint() -> tuple[str, str]:
    """The gateway URL and key: MEMORYOS_BENCH_GATEWAY_URL/_KEY, else the Anthropic variables Claude Code reads."""
    url = os.environ.get("MEMORYOS_BENCH_GATEWAY_URL") or os.environ.get("ANTHROPIC_BASE_URL")
    key = os.environ.get("MEMORYOS_BENCH_GATEWAY_KEY") or os.environ.get("ANTHROPIC_AUTH_TOKEN")
    if not url or not key:
        raise SystemExit("Set MEMORYOS_BENCH_GATEWAY_URL and MEMORYOS_BENCH_GATEWAY_KEY")
    return url.rstrip("/"), key


def post(path: str, body: dict[str, Any], *, ledger: Ledger, purpose: str, timeout: float = 300) -> Reply:
    """One attempt, counted before it is sent. A 429 or a usage-limit error raises RateLimited."""
    url, key = endpoint()
    ledger.reserve(str(body["model"]), purpose)
    request = urllib.request.Request(url + path, data=json.dumps(body).encode("utf-8"), method="POST", headers={
        "Authorization": f"Bearer {key}", "content-type": "application/json", "anthropic-version": "2023-06-01"})
    started = time.monotonic()
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:  # noqa: S310 - the configured gateway
            return Reply(response.status, json.loads(response.read()), time.monotonic() - started)
    except urllib.error.HTTPError as failure:
        raw = failure.read().decode("utf-8", "replace")
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError:
            parsed = {"error": {"message": raw[:500]}}
        if failure.code == 429 or "rate_limit" in raw or "usage_limit" in raw:
            raise RateLimited(f"HTTP {failure.code}: {raw[:300]}") from failure
        return Reply(failure.code, parsed, time.monotonic() - started)
