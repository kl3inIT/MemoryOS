"""Scores stored minutes again after a change to the scoring alone, without having MemoryOS write them again.

    python3 regrade.py run.json regraded.json      # in the container, with OPENAI_API_KEY set for the judge
    python3 regrade.py run.json trial.json --trial # the first 5 rows, one judge call at a time, no retry

`run.json` is a promptfoo export; the output keeps its rows and replaces each grading, so `summary.py` reads it.
`--trial` checks the judge endpoint and model: rows are scored in turn with no retry, the first 403 or 429 stops it
before another call, and it prints the calls made and each row's scores.
"""

from __future__ import annotations

import argparse
import json
import urllib.error
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import assertions

# Two at a time, as the runs: the judge shares the Codex accounts with the model that writes the minutes.
WORKERS = 2
TRIAL_ROWS = 5
REFUSED = (403, 429)


def regrade(row: dict, stop_on_refusal: bool = False) -> dict:
    """One row scored again; a row with no minutes, or one the judge could not score, is marked failed.
    With `stop_on_refusal`, a 403 or 429 from the judge is raised instead, to end a trial."""
    output = (row.get("response") or {}).get("output")
    if row.get("error") or not output:
        return row
    try:
        output = json.loads(output) if isinstance(output, str) else output
        result = assertions.score(output, {"vars": row["vars"]})
    except Exception as failure:  # noqa: BLE001 - one row's failure must not lose the others
        if stop_on_refusal and isinstance(failure, urllib.error.HTTPError) and failure.code in REFUSED:
            raise
        row["error"] = f"regrade failed: {type(failure).__name__}: {failure}"
        row["gradingResult"] = None
        return row
    row["gradingResult"] = {**result, "componentResults": [result]}
    row["namedScores"] = result["namedScores"]
    return row


def trial(rows: list[dict]) -> tuple[list[dict], int, str]:
    """The first rows scored in turn with no retry: the scored rows, the judge calls made, and why it stopped."""
    calls = 0
    judge = assertions._judge

    def counted(prompt: str) -> dict:
        nonlocal calls
        calls += 1
        return judge(prompt)

    scored: list[dict] = []
    waits = assertions.RETRY_WAITS
    assertions._judge, assertions.RETRY_WAITS = counted, ()
    try:
        for row in rows[:TRIAL_ROWS]:
            try:
                scored.append(regrade(row, stop_on_refusal=True))
            except urllib.error.HTTPError as refusal:
                return scored, calls, f"row {len(scored) + 1}: refused with HTTP {refusal.code}"
    finally:
        assertions._judge, assertions.RETRY_WAITS = judge, waits
    return scored, calls, ""


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("run", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--trial", action="store_true", help=f"the first {TRIAL_ROWS} rows, no retry")
    args = parser.parse_args()
    data = json.loads(args.run.read_text(encoding="utf-8"))
    rows = data["results"]["results"]
    if args.trial:
        scored, calls, stopped = trial(rows)
        for number, row in enumerate(scored, 1):
            print(f"row {number}: {row.get('error') or row.get('namedScores')}")
        print(json.dumps({"model": assertions.JUDGE_MODEL, "rows": len(scored), "calls": calls, "stopped": stopped}))
        data["results"]["results"] = scored
        args.out.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        if stopped:
            raise SystemExit(f"Stopped: {stopped}")
        return
    with ThreadPoolExecutor(WORKERS) as pool:
        data["results"]["results"] = list(pool.map(regrade, rows))
    args.out.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    print(f"{len(rows)} rows regraded -> {args.out}")


if __name__ == "__main__":
    main()
