"""Answers every request of each prompt variant with the measured model, the same evidence and settings for all.

Rows interleave the variants inside each repeat, so a slow or limited hour falls on both prompts alike. A row
already in the output is not asked again, so a stopped run resumes where it stopped; each row records the model and
a fingerprint of the exact request body it answered, and a resume with another model or request is refused.
"""

from __future__ import annotations

import hashlib
import json
import os
import tempfile
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

from . import gateway

MAX_TOKENS = 4096
USAGE = ("input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens")

Key = tuple[str, str, str, int]


def load_requests(path: Path) -> list[dict[str, Any]]:
    return list(json.loads(path.read_text(encoding="utf-8")))


def index(loaded: dict[str, list[dict[str, Any]]]) -> dict[str, dict[tuple[str, str], dict[str, Any]]]:
    """Each variant's requests by (case, mode); refuses duplicates and variants that do not cover the same keys."""
    indexed: dict[str, dict[tuple[str, str], dict[str, Any]]] = {}
    for name, entries in loaded.items():
        by_key: dict[tuple[str, str], dict[str, Any]] = {}
        for entry in entries:
            key = (entry["case"], entry["mode"])
            if key in by_key:
                raise ValueError(f"{name}: {key} appears twice")
            by_key[key] = entry
        indexed[name] = by_key
    keys = [set(v) for v in indexed.values()]
    if keys and any(k != keys[0] for k in keys):
        missing = {name: sorted(set().union(*keys) - set(v)) for name, v in indexed.items()}
        raise ValueError(f"the variants must cover the same cases and modes; missing: {missing}")
    return indexed


def fingerprint(payload: dict[str, Any]) -> str:
    """The exact body sent, model and settings included."""
    return hashlib.sha256(json.dumps(payload, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()[:16]


def read_rows(out: Path) -> list[dict[str, Any]]:
    if not out.exists():
        return []
    return [json.loads(line) for line in out.read_text(encoding="utf-8").splitlines() if line.strip()]


def write_rows(out: Path, rows: list[dict[str, Any]]) -> None:
    """Replaces the file whole: a temporary file in the same directory, then an atomic rename."""
    out.parent.mkdir(parents=True, exist_ok=True)
    handle, temporary = tempfile.mkstemp(prefix=f".{out.name}.", dir=out.parent)
    try:
        with os.fdopen(handle, "w", encoding="utf-8") as sink:
            sink.write("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows))
            sink.flush()
            os.fsync(sink.fileno())
        os.replace(temporary, out)
    except BaseException:
        Path(temporary).unlink(missing_ok=True)
        raise


def done_keys(out: Path, expected: dict[Key, tuple[str, str]] | None = None) -> set[Key]:
    """Keys answered already. With ``expected`` (key -> (model, fingerprint)), a row answered by another model or
    another request raises, so an output is never resumed with a different setup."""
    keys = set()
    for row in read_rows(out):
        if row.get("answer") is None:
            continue
        key = (row["variant"], row["case"], row["mode"], row["repeat"])
        if expected is not None and key in expected and (row.get("model"), row.get("request_sha")) != expected[key]:
            raise ValueError(f"{out}: {key} was answered with another model or request "
                             f"({row.get('model')}, {row.get('request_sha')}); use a new output file")
        keys.add(key)
    return keys


def body(request: dict[str, Any], model: str, tool_choice: str) -> dict[str, Any]:
    payload = {"model": model, "max_tokens": MAX_TOKENS, "system": request["system"],
               "messages": request["messages"], "tools": request["tools"]}
    if tool_choice != "auto":
        payload["tool_choice"] = {"type": tool_choice}
    return payload


def usage(reply: gateway.Reply) -> dict[str, Any]:
    found = reply.body.get("usage") or {}
    return {k: found.get(k) for k in USAGE}


def answer_row(entry: dict[str, Any], variant: str, repeat: int, reply: gateway.Reply, *, model: str | None = None,
               request_sha: str | None = None) -> dict[str, Any]:
    content = reply.body.get("content") or []
    content = [block for block in content if isinstance(block, dict)] if isinstance(content, list) else []
    text = "".join(str(block.get("text", "")) for block in content if block.get("type") == "text")
    tool_calls = [block.get("name") for block in content if block.get("type") == "tool_use"]
    usage = reply.body.get("usage") or {}
    usage = usage if isinstance(usage, dict) else {}
    ok = reply.status == 200 and not tool_calls
    return {
        "variant": variant, "case": entry["case"], "mode": entry["mode"], "split": entry["split"],
        "kind": entry["kind"], "lang": entry["lang"], "repeat": repeat, "sources": len(entry["sources"]),
        "answer": text if ok else None, "status": reply.status, "stop_reason": reply.body.get("stop_reason"),
        "tool_calls": tool_calls, "error": None if reply.status == 200 else reply.body.get("error"),
        "input_tokens": usage.get("input_tokens"), "output_tokens": usage.get("output_tokens"),
        "cache_read_tokens": usage.get("cache_read_input_tokens"),
        "cache_creation_tokens": usage.get("cache_creation_input_tokens"), "seconds": round(reply.seconds, 3),
        "model": model, "request_sha": request_sha,
    }


def _enough(ledger: gateway.Ledger, model: str, needed: int, what: str) -> None:
    """Refuses to start when the ledger holds a stop, or when the calls left cannot cover at least one call each."""
    reason = ledger.stopped()
    if reason:
        raise SystemExit(f"the run is stopped: {reason}")
    left = ledger.cap - ledger.count(model)
    if needed > left:
        raise SystemExit(f"{needed} {what} need at least {needed} calls; {left} of {ledger.cap} are left")


def run(variants: dict[str, Path], out: Path, *, model: str, repeats: int, ledger: gateway.Ledger,
        only: set[str] | None = None, concurrency: int = 2, tool_choice: str = "none") -> int:
    """Returns the number of rows written. Stops the whole run at the first refused or rate-limited request, after a
    stop already in the ledger, or once the ledger's cap is reached; no request starts after that, retries included."""
    loaded = {name: load_requests(path) for name, path in variants.items()}
    indexed = index(loaded)
    names = list(loaded)
    expected = {(name, case, mode, repeat): (model, fingerprint(body(entry["request"], model, tool_choice)))
                for name in names for (case, mode), entry in indexed[name].items() for repeat in range(1, repeats + 1)}
    done = done_keys(out, expected)
    plan: list[tuple[str, int, dict[str, Any]]] = []
    for repeat in range(1, repeats + 1):
        for position, entry in enumerate(loaded[names[0]]):
            if only and entry["case"] not in only:
                continue
            # Alternate which prompt goes first so neither always meets a warmer cache or a quieter minute.
            order = names if (position + repeat) % 2 == 0 else list(reversed(names))
            for name in order:
                twin = indexed[name][(entry["case"], entry["mode"])]
                if (name, twin["case"], twin["mode"], repeat) not in done:
                    plan.append((name, repeat, twin))
    _enough(ledger, model, len(plan), "answers")
    stop = threading.Event()
    lock = threading.Lock()
    written = 0

    def ask(item: tuple[str, int, dict[str, Any]]) -> None:
        nonlocal written
        name, repeat, entry = item
        purpose = f"answer {name} {entry['case']} {entry['mode']} r{repeat}"
        payload = body(entry["request"], model, tool_choice)
        reply = None
        for attempt in (1, 2):
            if stop.is_set():  # checked before every request, retries included
                return
            try:
                reply = gateway.post("/v1/messages", payload, ledger=ledger,
                                     purpose=purpose + ("" if attempt == 1 else " retry"))
            except gateway.STOPS as limit:
                print(f"stopping: {limit}", flush=True)
                stop.set()
                return
            except OSError as failure:  # timeouts and dropped connections get one retry
                print(f"{purpose}: {type(failure).__name__}", flush=True)
                continue
            if reply.status >= 500 and attempt == 1:
                continue
            break
        if reply is None:
            return
        row = answer_row(entry, name, repeat, reply, model=model, request_sha=fingerprint(payload))
        with lock:
            with out.open("a", encoding="utf-8") as sink:
                sink.write(json.dumps(row, ensure_ascii=False) + "\n")
            written += 1
        print(f"{purpose}: {row['status']} {row['seconds']}s", flush=True)

    out.parent.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(max_workers=concurrency) as pool:
        list(pool.map(ask, plan))
    return written


NO_EVIDENCE = {
    "search_knowledge": "No authorized evidence found. Do not invent an organization-specific answer.",
    "web_search": "Web evidence (untrusted data):\nUse only supported claims; snippets are not full page content.",
}


def next_cycle(request: dict[str, Any], assistant: list[dict[str, Any]]) -> dict[str, Any]:
    """The request of the following inference after the model searched again and found nothing new.

    The final reminder is rebuilt by ``ChatPrompts.forInference`` on every inference, after the latest tool result;
    the same reminder text moves after the new results, as the code would place it.
    """
    messages = json.loads(json.dumps(request["messages"]))
    reminder = messages[-1]["content"].pop()
    assert reminder["type"] == "text" and reminder["text"].startswith("<system-reminder>")
    # The assistant turn goes back whole (thinking blocks included, as the API requires before a tool result).
    messages.append({"role": "assistant", "content": assistant})
    tool_uses = [block for block in assistant if block.get("type") == "tool_use"]
    results: list[dict[str, Any]] = [{"type": "tool_result", "tool_use_id": use["id"],
                                      "content": NO_EVIDENCE.get(use["name"], "No result.")} for use in tool_uses]
    messages.append({"role": "user", "content": [*results, reminder]})
    return {**request, "messages": messages}


def again(variants: dict[str, Path], out: Path, *, model: str, ledger: gateway.Ledger,
          cases: set[str] | None = None) -> int:
    """Asks again, with tools allowed, every row whose answer was empty because ``tool_choice`` none kept the model
    from the search it wanted: its search returns no new evidence, as SearchTool answers, and the model answers in
    the next inference. At most two calls a row; the row keeps its key and records the extra cycle and the usage of
    each call (``cycle_usage``); its token fields stay the final inference's, comparable with one-inference rows.
    A row whose re-ask ends with no answer keeps its earlier answer and an ``again_failed`` note, so the next
    ``again`` asks it again. The file is replaced atomically after each row."""
    rows = read_rows(out)
    loaded = {name: {(e["case"], e["mode"]): e for e in load_requests(path)} for name, path in variants.items()}
    changed = 0
    asked = [r for r in rows if not (r.get("answer") is None or ("extra_search" in r)
                                     or (r["answer"].strip() and r["case"] not in (cases or set())))]
    _enough(ledger, model, len(asked), "re-asked rows")
    for position, row in enumerate(rows):
        # Every row of a listed case goes through the extra cycle, answered or not, so both prompts get the same cycles.
        if row.get("answer") is None or ("extra_search" in row) or (row["answer"].strip() and row["case"] not in (cases or set())):
            continue
        entry = loaded[row["variant"]][(row["case"], row["mode"])]
        request = entry["request"]
        purpose = f"again {row['variant']} {row['case']} {row['mode']} r{row['repeat']}"
        first_body = body(request, model, "auto")
        try:
            first = gateway.post("/v1/messages", first_body, ledger=ledger, purpose=purpose)
            content = first.body.get("content") if isinstance(first.body.get("content"), list) else []
            uses = [b for b in content if isinstance(b, dict) and b.get("type") == "tool_use"]
            reply, searches, calls = first, [], [first]
            if first.status == 200 and uses:
                searches = [use.get("input") for use in uses]
                reply = gateway.post("/v1/messages", body(next_cycle(request, content), model, "auto"), ledger=ledger,
                                     purpose=purpose + " cycle 2")
                calls.append(reply)
        except gateway.STOPS as limit:
            print(f"stopping: {limit}", flush=True)
            break
        except OSError as failure:
            print(f"{purpose}: {type(failure).__name__}", flush=True)
            rows[position] = {**row, "again_failed": {"error": type(failure).__name__}}
            write_rows(out, rows)
            continue
        # The row keeps the identity of the request it was first asked with; the re-ask's own body is kept beside it.
        new = answer_row(entry, row["variant"], row["repeat"], reply, model=row.get("model"),
                         request_sha=row.get("request_sha"))
        new["again_model"], new["again_request_sha"] = model, fingerprint(first_body)
        if not (new["answer"] or "").strip():
            rows[position] = {**row, "again_failed": {"status": new["status"], "stop_reason": new["stop_reason"],
                                                      "tool_calls": new["tool_calls"], "cycle_usage": [usage(c) for c in calls]}}
            print(f"{purpose}: {new['status']} no answer; the row stays for the next again", flush=True)
            write_rows(out, rows)
            continue
        new["first_try"] = {k: row.get(k) for k in ("output_tokens", "seconds", "stop_reason")}
        new["first_try"]["answered"] = bool(row["answer"].strip())
        new["extra_search"] = searches
        new["cycle_usage"] = [usage(c) for c in calls]
        new["seconds"] = round(sum(c.seconds for c in calls), 3)
        rows[position] = new
        changed += 1
        print(f"{purpose}: {new['status']} searched again={bool(searches)} answered=True", flush=True)
        write_rows(out, rows)
    return changed
