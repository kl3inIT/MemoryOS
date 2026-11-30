"""Answers every request of each prompt variant with the measured model, the same evidence and settings for all.

Rows interleave the variants inside each repeat, so a slow or limited hour falls on both prompts alike. A row
already in the output is not asked again, so a run stopped by a rate limit resumes where it stopped.
"""

from __future__ import annotations

import json
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

from . import gateway

MAX_TOKENS = 4096


def load_requests(path: Path) -> list[dict[str, Any]]:
    return list(json.loads(path.read_text(encoding="utf-8")))


def done_keys(out: Path) -> set[tuple[str, str, str, int]]:
    if not out.exists():
        return set()
    keys = set()
    for line in out.read_text(encoding="utf-8").splitlines():
        if line.strip():
            row = json.loads(line)
            if row.get("answer") is not None:
                keys.add((row["variant"], row["case"], row["mode"], row["repeat"]))
    return keys


def body(request: dict[str, Any], model: str, tool_choice: str) -> dict[str, Any]:
    payload = {"model": model, "max_tokens": MAX_TOKENS, "system": request["system"],
               "messages": request["messages"], "tools": request["tools"]}
    if tool_choice != "auto":
        payload["tool_choice"] = {"type": tool_choice}
    return payload


def answer_row(entry: dict[str, Any], variant: str, repeat: int, reply: gateway.Reply) -> dict[str, Any]:
    content = reply.body.get("content") or []
    text = "".join(block.get("text", "") for block in content if block.get("type") == "text")
    tool_calls = [block.get("name") for block in content if block.get("type") == "tool_use"]
    usage = reply.body.get("usage") or {}
    ok = reply.status == 200 and not tool_calls
    return {
        "variant": variant, "case": entry["case"], "mode": entry["mode"], "split": entry["split"],
        "kind": entry["kind"], "lang": entry["lang"], "repeat": repeat, "sources": len(entry["sources"]),
        "answer": text if ok else None, "status": reply.status, "stop_reason": reply.body.get("stop_reason"),
        "tool_calls": tool_calls, "error": None if reply.status == 200 else reply.body.get("error"),
        "input_tokens": usage.get("input_tokens"), "output_tokens": usage.get("output_tokens"),
        "cache_read_tokens": usage.get("cache_read_input_tokens"),
        "cache_creation_tokens": usage.get("cache_creation_input_tokens"), "seconds": round(reply.seconds, 3),
    }


def run(variants: dict[str, Path], out: Path, *, model: str, repeats: int, ledger: gateway.Ledger,
        only: set[str] | None = None, concurrency: int = 2, tool_choice: str = "none") -> int:
    """Returns the number of rows written. Stops at the first rate limit or once the ledger's cap is reached."""
    loaded = {name: load_requests(path) for name, path in variants.items()}
    done = done_keys(out)
    plan: list[tuple[str, int, dict[str, Any]]] = []
    for repeat in range(1, repeats + 1):
        names = list(loaded)
        for index, entry in enumerate(loaded[names[0]]):
            if only and entry["case"] not in only:
                continue
            # Alternate which prompt goes first so neither always meets a warmer cache or a quieter minute.
            order = names if (index + repeat) % 2 == 0 else list(reversed(names))
            for name in order:
                twin = next(e for e in loaded[name] if e["case"] == entry["case"] and e["mode"] == entry["mode"])
                if (name, twin["case"], twin["mode"], repeat) not in done:
                    plan.append((name, repeat, twin))
    stop = threading.Event()
    lock = threading.Lock()
    written = 0

    def ask(item: tuple[str, int, dict[str, Any]]) -> None:
        nonlocal written
        name, repeat, entry = item
        if stop.is_set():
            return
        purpose = f"answer {name} {entry['case']} {entry['mode']} r{repeat}"
        for attempt in (1, 2):
            try:
                reply = gateway.post("/v1/messages", body(entry["request"], model, tool_choice),
                                     ledger=ledger, purpose=purpose + ("" if attempt == 1 else " retry"))
            except (gateway.RateLimited, gateway.CapReached) as limit:
                print(f"stopping: {limit}", flush=True)
                stop.set()
                return
            except OSError as failure:  # timeouts and dropped connections get one retry
                if attempt == 2:
                    print(f"{purpose}: {type(failure).__name__}", flush=True)
                    return
                continue
            if reply.status >= 500 and attempt == 1:
                continue
            break
        row = answer_row(entry, name, repeat, reply)
        with lock:
            with out.open("a", encoding="utf-8") as sink:
                sink.write(json.dumps(row, ensure_ascii=False) + "\n")
            written += 1
        print(f"{purpose}: {row['status']} {row['seconds']}s", flush=True)

    out.parent.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(max_workers=concurrency) as pool:
        list(pool.map(ask, plan))
    return written
