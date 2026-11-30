"""Reuse of an earlier round's answers of one prompt, checked before any call of the new round.

Round 3 reuses the old prompt's round-2 answers on the 24 cases both rounds share (owner, 2026-12-01). A row is
reused only when, for its case and mode, the earlier request and evidence equal the new round's exactly, every repeat
of both modes is there with a non-empty answer, and the earlier ledger shows the answer call (and, for a re-asked row,
the re-ask) made with the stated model. Each reused row gets the model, the new round's request fingerprint and split,
and ``reused_from``, so ``run`` resumes past it and refuses a mismatch.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from . import run


def check_and_copy(*, source_answers: Path, source_ledger: Path, source_requests: Path, target_requests: Path,
                   out: Path, variant: str, model: str, repeats: int, label: str) -> int:
    """Writes the reusable rows to ``out`` (which must not exist) and returns their number; raises on any mismatch."""
    if out.exists():
        raise SystemExit(f"{out} exists; reuse writes a new answer file")
    before = {(e["case"], e["mode"]): e for e in run.load_requests(source_requests)}
    after = {(e["case"], e["mode"]): e for e in run.load_requests(target_requests)}
    shared = sorted(set(before) & set(after))
    problems: list[str] = []
    for key in shared:
        if before[key]["request"] != after[key]["request"] or before[key]["sources"] != after[key]["sources"]:
            problems.append(f"{key}: request or evidence differs")
    calls = [json.loads(line) for line in source_ledger.read_text(encoding="utf-8").splitlines() if line.strip()]
    purposes: dict[str, set[str]] = {}
    for call in calls:
        if "purpose" in call:
            purposes.setdefault(call["purpose"], set()).add(str(call.get("model")))
    rows: dict[tuple[str, str, int], dict[str, Any]] = {}
    for line in source_answers.read_text(encoding="utf-8").splitlines():
        if line.strip():
            row = json.loads(line)
            if row["variant"] == variant:
                key = (row["case"], row["mode"], row["repeat"])
                if key in rows:
                    problems.append(f"{key}: answered twice")
                rows[key] = row
    copied = []
    for case, mode in shared:
        for repeat in range(1, repeats + 1):
            row = rows.get((case, mode, repeat))
            if row is None or not (row.get("answer") or "").strip() or row.get("status") != 200:
                problems.append(f"{(case, mode, repeat)}: no answer to reuse")
                continue
            asked = f"answer {variant} {case} {mode} r{repeat}"
            if purposes.get(asked) != {model}:
                problems.append(f"{asked}: the ledger shows {sorted(purposes.get(asked, set()))}, not {model}")
            if "extra_search" in row and purposes.get(f"again {variant} {case} {mode} r{repeat}") != {model}:
                problems.append(f"again {variant} {case} {mode} r{repeat}: not in the ledger with {model}")
            entry = after[(case, mode)]
            copied.append({**row, "split": entry["split"], "model": model,
                           "request_sha": run.fingerprint(run.body(entry["request"], model, "none")), "reused_from": label})
    if problems:
        raise SystemExit("reuse refused:\n" + "\n".join(problems))
    run.write_rows(out, copied)
    return len(copied)
