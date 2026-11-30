"""Calls through the Hypomnema gateway, every attempt written to a ledger that enforces the call cap.

The owner sets a limit of calls per round, retries, refusals and trial calls included, at most 2 at a time. The
ledger is the count: a call is refused once the ledger holds ``cap`` attempts for its model. The first refused or
rate-limited request writes a stop into the ledger, and from then on no request of any kind starts, in this process
or another, until a person removes the stop. One process at a time works on a ledger (``Ledger.session``); the count
and the new line are written under a file lock, so the cap also holds if two processes ever share it.
"""

from __future__ import annotations

import fcntl
import json
import os
import threading
import time
import urllib.error
import urllib.request
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any

# The opener every call uses; tests swap it for one without proxies.
_opener = urllib.request.build_opener()


class CapReached(Exception):
    """The ledger already holds the allowed number of calls for this model."""


class RateLimited(Exception):
    """The gateway answered a rate or usage limit: the whole run stops."""


class Refused(Exception):
    """The gateway or the model refused the request (a 4xx other than a rate limit, or a refusal): the run stops."""


class Stopped(Exception):
    """The ledger holds a stop written by an earlier refused or rate-limited request."""


# Any of these ends the run: no request of any kind starts after one of them.
STOPS = (CapReached, RateLimited, Refused, Stopped)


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

    def _records(self) -> list[dict[str, Any]]:
        if not self.path.exists():
            return []
        with self.path.open(encoding="utf-8") as lines:
            return [json.loads(line) for line in lines if line.strip()]

    def count(self, model: str) -> int:
        return sum(1 for record in self._records() if record.get("model") == model)

    def stopped(self) -> str | None:
        """The reason of the stop the ledger holds, if any."""
        return next((str(r["stop"]) for r in self._records() if r.get("stop")), None)

    @contextmanager
    def _locked(self) -> Iterator[Any]:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self._lock, self.path.open("a", encoding="utf-8") as out:
            fcntl.flock(out, fcntl.LOCK_EX)
            try:
                yield out
            finally:
                fcntl.flock(out, fcntl.LOCK_UN)

    def reserve(self, model: str, purpose: str) -> None:
        """Counts one attempt before it is sent; refuses it after a stop or once the cap is reached."""
        with self._locked() as out:
            reason = self.stopped()
            if reason:
                raise Stopped(f"the run was stopped earlier: {reason}")
            if self.count(model) >= self.cap:
                raise CapReached(f"{model}: {self.cap} calls already in {self.path}")
            out.write(json.dumps({"at": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "model": model,
                                  "purpose": purpose}, ensure_ascii=False) + "\n")
            out.flush()

    def stop(self, reason: str) -> None:
        with self._locked() as out:
            out.write(json.dumps({"at": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "stop": reason}, ensure_ascii=False) + "\n")
            out.flush()

    @contextmanager
    def session(self) -> Iterator[None]:
        """Holds the ledger for one command; a second process on the same ledger is refused at once."""
        lock_path = self.path.with_name(self.path.name + ".lock")
        lock_path.parent.mkdir(parents=True, exist_ok=True)
        with lock_path.open("w") as handle:
            try:
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise SystemExit(f"another process is using {self.path}") from None
            try:
                yield
            finally:
                fcntl.flock(handle, fcntl.LOCK_UN)


def endpoint() -> tuple[str, str]:
    """The gateway URL and key, always as one pair: MEMORYOS_BENCH_GATEWAY_URL and _KEY together, else the
    Anthropic variables Claude Code reads (ANTHROPIC_BASE_URL and ANTHROPIC_AUTH_TOKEN). A half-set bench pair is
    refused, so a key never goes to the other pair's URL."""
    bench = (os.environ.get("MEMORYOS_BENCH_GATEWAY_URL"), os.environ.get("MEMORYOS_BENCH_GATEWAY_KEY"))
    if any(bench):
        url, key = bench
        if not url or not key:
            raise SystemExit("Set both MEMORYOS_BENCH_GATEWAY_URL and MEMORYOS_BENCH_GATEWAY_KEY, or neither")
    else:
        url, key = os.environ.get("ANTHROPIC_BASE_URL"), os.environ.get("ANTHROPIC_AUTH_TOKEN")
        if not url or not key:
            raise SystemExit("Set MEMORYOS_BENCH_GATEWAY_URL and MEMORYOS_BENCH_GATEWAY_KEY")
    return url.rstrip("/"), key


def _object(raw: bytes | str) -> dict[str, Any] | None:
    try:
        parsed = json.loads(raw)
    except (json.JSONDecodeError, UnicodeDecodeError):
        return None
    return parsed if isinstance(parsed, dict) else None


def post(path: str, body: dict[str, Any], *, ledger: Ledger, purpose: str, timeout: float = 300) -> Reply:
    """One attempt, counted before it is sent.

    A 429, a 529 or a usage-limit error raises RateLimited, any other 4xx or a model refusal raises Refused; both
    write a stop into the ledger first. A body that is not a JSON object comes back as status 502 with an
    ``invalid_body`` error, which callers treat as a server failure (one counted retry at most).
    """
    url, key = endpoint()
    ledger.reserve(str(body["model"]), purpose)
    request = urllib.request.Request(url + path, data=json.dumps(body).encode("utf-8"), method="POST", headers={
        "Authorization": f"Bearer {key}", "content-type": "application/json", "anthropic-version": "2023-06-01"})
    started = time.monotonic()
    try:
        with _opener.open(request, timeout=timeout) as response:
            raw = response.read()
            status = response.status
    except urllib.error.HTTPError as failure:
        text = failure.read().decode("utf-8", "replace")
        if failure.code in (429, 529) or "rate_limit" in text or "usage_limit" in text:
            ledger.stop(f"{purpose}: HTTP {failure.code}")
            raise RateLimited(f"HTTP {failure.code}: {text[:300]}") from failure
        if 400 <= failure.code < 500:
            ledger.stop(f"{purpose}: HTTP {failure.code}")
            raise Refused(f"HTTP {failure.code}: {text[:300]}") from failure
        return Reply(failure.code, _object(text) or {"error": {"message": text[:500]}}, time.monotonic() - started)
    seconds = time.monotonic() - started
    parsed = _object(raw)
    if parsed is None:
        return Reply(502, {"error": {"type": "invalid_body", "http_status": status,
                                     "message": raw[:300].decode("utf-8", "replace")}}, seconds)
    if parsed.get("stop_reason") == "refusal":
        ledger.stop(f"{purpose}: refusal")
        raise Refused("the model refused the request")
    return Reply(status, parsed, seconds)
