"""A capped trial of the judges on stored replies: a few rows of a recorded run, re-graded with no retry.

    python promptfoo/trial.py results/baseline-v3-grounded.jsonl --rows 2 --work <dir> \\
        [--promptfoo "npx -y promptfoo@0.125.1"]

It checks that the judge endpoint (`OPENAI_BASE_URL`, `OPENAI_API_KEY`) and both judge models answer, without asking
MemoryOS: each row's stored answer and documents are replayed through `replay_provider.py` and graded on the stage
checks, which call the reference judge once (completeness) and the second judge twice (correctness and completeness).
Rows run one at a time, each judge with `maxRetries: 0`, and the first row a judge refused (403) or rate-limited (429)
ends the trial before another row is sent. It prints each row's verdicts and the judge calls made; the configs, the
replay file and promptfoo's outputs stay in `--work`, never in `results/`.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shlex
import subprocess
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

import build_config

HERE = Path(__file__).resolve().parent
MAX_ROWS = 5
MODEL_GRADED = {"llm-rubric", "factuality"}
# How promptfoo 0.125.1 reports a refused or rate-limited judge call on the grading it could not make.
REFUSAL = re.compile(r"API error: (403|429)\b|HttpRateLimitError|Rate limited\b.*\b(403|429)\b")

Evaluate = Callable[[Path, Path], None]


def questions() -> dict[str, dict]:
    lines = build_config.QUESTIONS.read_text(encoding="utf-8").splitlines()
    return {q["id"]: q for q in map(json.loads, lines)}


def pick(rows: list[dict], count: int, known: dict[str, dict]) -> list[dict]:
    """The first answered rows that the stage checks grade with both judges."""
    picked = []
    for row in rows:
        question = known.get(row["id"])
        if row.get("error") or row.get("expect") != "answer" or question is None:
            continue
        checks = build_config.stage_assertions(question, question["expectations"][row["role"]])
        if {c.get("provider") for c in checks if c["type"] in MODEL_GRADED} >= {
            None,
            build_config.SECOND_JUDGE,
        }:
            picked.append(row)
        if len(picked) == count:
            break
    return picked


def no_retry(provider: str) -> dict:
    return {"id": provider, "config": {"showThinking": False, "maxRetries": 0}}


def absolute(reference: str) -> str:
    """A `file://` reference made absolute, since the config is written outside this directory."""
    if reference.startswith("file://") and not reference.startswith("file:///"):
        return "file://" + str(HERE / reference.removeprefix("file://"))
    return reference


def config(row: dict, question: dict) -> dict:
    """One row's stage re-grade: the reply replayed, every judge without retry, one call at a time."""
    checks = build_config.stage_assertions(question, question["expectations"][row["role"]])
    for check in checks:
        check["value"] = absolute(check["value"])
        if check.get("provider") == build_config.SECOND_JUDGE:
            check["provider"] = no_retry(build_config.SECOND_JUDGE)
    return {
        "description": f"judge trial · {row['id']} · {row['role']}",
        "prompts": ["{{question}}"],
        "providers": [{"id": absolute("file://replay_provider.py"), "label": "replay trial"}],
        "defaultTest": {"options": {"provider": no_retry(build_config.JUDGE)}},
        "evaluateOptions": {"maxConcurrency": 1},
        "tests": [build_config.test_case(question, row["role"], row["mode"], checks)],
    }


def replay(rows: list[dict]) -> dict:
    """The stored replies in the form `replay_provider.py` returns them."""
    keys = ("answer", "readDocuments", "citedDocuments")
    return {f"{row['id']}|{row['role']}": {k: row.get(k) for k in keys} for row in rows}


@dataclass
class Outcome:
    calls: int = 0
    rows: list[dict] = field(default_factory=list)
    stopped: str = ""


def grade(rows: list[dict], known: dict[str, dict], work: Path, evaluate: Evaluate) -> Outcome:
    """Grades the rows in turn; a judge's 403 or 429 on a row stops the trial before the next."""
    outcome = Outcome()
    for number, row in enumerate(rows, 1):
        built = config(row, known[row["id"]])
        path, out = work / f"row-{number}.json", work / f"row-{number}-out.json"
        path.write_text(json.dumps(built, ensure_ascii=False), encoding="utf-8")
        evaluate(path, out)
        result = json.loads(out.read_text(encoding="utf-8"))["results"]["results"][0]
        components = (result.get("gradingResult") or {}).get("componentResults") or []
        graded = [c for c in components if (c.get("assertion") or {}).get("type") in MODEL_GRADED]
        # With no retry, every model-graded check is one judge request.
        outcome.calls += len(graded)
        verdicts = {(c.get("assertion") or {}).get("metric"): bool(c.get("pass")) for c in graded}
        outcome.rows.append({"row": f"{row['id']}|{row['role']}", "verdicts": verdicts})
        texts = [str(result.get("error") or "")] + [str(c.get("reason") or "") for c in graded]
        refused = next((REFUSAL.search(text) for text in texts if REFUSAL.search(text)), None)
        if refused:
            outcome.stopped = f"row {number}: refused ({refused.group(0)})"
            break
    return outcome


def promptfoo(command: str, replay_file: Path) -> Evaluate:
    def evaluate(path: Path, out: Path) -> None:
        arguments = [*shlex.split(command), "eval", "-c", str(path), "-o", str(out), "-j", "1"]
        arguments += ["--no-cache", "--no-progress-bar", "--no-table"]
        environment = {**os.environ, "MEMORYOS_REPLAY": str(replay_file)}
        # promptfoo exits non-zero when a check fails; the output file is read either way.
        subprocess.run(arguments, env=environment, check=False)  # noqa: S603 - the operator's command
        if not out.exists():
            raise SystemExit(f"promptfoo wrote no output for {path}")

    return evaluate


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("results", type=Path, help="a recorded run under results/")
    parser.add_argument("--rows", type=int, default=2)
    parser.add_argument("--work", type=Path, required=True, help="where configs and outputs go")
    parser.add_argument("--promptfoo", default="promptfoo", help="the command that runs promptfoo")
    args = parser.parse_args()
    if not 1 <= args.rows <= MAX_ROWS:
        parser.error(f"a trial grades 1 to {MAX_ROWS} rows")
    if not os.environ.get("OPENAI_BASE_URL") or not os.environ.get("OPENAI_API_KEY"):
        parser.error("set OPENAI_BASE_URL and OPENAI_API_KEY for the judges")
    known = questions()
    lines = args.results.read_text(encoding="utf-8").splitlines()
    rows = pick([json.loads(line) for line in lines], args.rows, known)
    args.work.mkdir(parents=True, exist_ok=True)
    replay_file = args.work / "replay.json"
    replay_file.write_text(json.dumps(replay(rows), ensure_ascii=False), encoding="utf-8")
    outcome = grade(rows, known, args.work, promptfoo(args.promptfoo, replay_file))
    for row in outcome.rows:
        print(f"{row['row']}: {row['verdicts']}")
    print(
        json.dumps({"rows": len(outcome.rows), "calls": outcome.calls, "stopped": outcome.stopped})
    )
    if outcome.stopped:
        raise SystemExit(f"Stopped: {outcome.stopped}")


if __name__ == "__main__":
    main()
