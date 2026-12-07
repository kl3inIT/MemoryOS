"""A capped trial of the judges on stored replies: a few rows of a recorded run, re-graded with no retry.

    python promptfoo/trial.py results/baseline-v3-grounded.jsonl --rows 1 --work <dir> \\
        [--promptfoo "npx -y promptfoo@0.125.1"]

It checks that the judge endpoint (`OPENAI_BASE_URL`, `OPENAI_API_KEY`) and both judge models answer, without asking
MemoryOS: each row's stored answer and documents are replayed through `replay_provider.py` and graded on the stage
completeness check, graded once by each judge: the reference judge (`completeness`) and the second judge
(`completeness_sol`). The stage checks' other model-graded check (`correctness_sol`) is left out, so a row is two calls.
Rows run one at a time and each judge has `maxRetries: 0`. promptfoo reaches the endpoint only through a local gate
on 127.0.0.1 (`Gate`): it forwards one request at a time, counts each POST that reaches the endpoint, and refuses every
request after the first 403 or 429 without forwarding it, so no further call goes out and the trial stops with a
non-zero exit. It prints each row's verdicts and the judge calls made; the configs, the replay file and promptfoo's
outputs stay in `--work`, never in `results/`.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shlex
import subprocess
import threading
import urllib.error
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import build_config

HERE = Path(__file__).resolve().parent
MAX_ROWS = 5
MODEL_GRADED = {"llm-rubric", "factuality"}
# One model-graded check a judge: the reference judge grades completeness, the second judge the same rubric.
TRIAL_METRICS = {"completeness", "completeness_sol"}
REFUSED = (403, 429)
# How promptfoo 0.125.1 reports a refused or rate-limited judge call on the grading it could not make: "API error: 403
# Forbidden", "Rate limit exceeded: HTTP 429 Too Many Requests (code: 429)", "API call error: HttpRateLimitError: …",
# "Rate limited: 429 … after 1 attempts". The gate's own count decides; this reads the same refusal off the output.
REFUSAL = re.compile(
    r"API error: (403|429)\b|HTTP (403|429)\b|HttpRateLimitError|Rate limited: (403|429)\b|\(code: (403|429)\)"
)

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
    checks = [
        check
        for check in build_config.stage_assertions(question, question["expectations"][row["role"]])
        if check["type"] not in MODEL_GRADED or check["metric"] in TRIAL_METRICS
    ]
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


class Gate:
    """A local front for the judge endpoint, on 127.0.0.1.

    It forwards one request at a time to the endpoint and counts each POST that reaches it. After the endpoint's first
    403 or 429 it answers every request itself with 403, forwarding none, so promptfoo cannot send another call.
    """

    def __init__(self, upstream: str) -> None:
        if not upstream.startswith(("https://", "http://")):
            raise SystemExit("OPENAI_BASE_URL must be an http(s) URL")
        self.upstream = upstream.rstrip("/")
        self.forwarded = 0
        self.refused: int | None = None
        self._lock = threading.Lock()
        gate = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:  # noqa: N802 - the http.server hook
                body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
                headers = {
                    k: v
                    for k, v in self.headers.items()
                    if k.lower() in ("authorization", "content-type")
                }
                status, kind, answer = gate.forward(self.path, body, headers)
                self.send_response(status)
                self.send_header("Content-Type", kind)
                self.send_header("Content-Length", str(len(answer)))
                self.end_headers()
                self.wfile.write(answer)

            def log_message(self, *args: object) -> None:
                return

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"
        self._thread = threading.Thread(target=self.server.serve_forever, daemon=True)

    def __enter__(self) -> Gate:
        self._thread.start()
        return self

    def __exit__(self, *exc: object) -> None:
        self.server.shutdown()
        self.server.server_close()

    def forward(self, path: str, body: bytes, headers: dict[str, str]) -> tuple[int, str, bytes]:
        with self._lock:
            if self.refused is not None:
                return 403, "application/json", b'{"error": {"message": "trial stopped"}}'
            self.forwarded += 1
            request = urllib.request.Request(  # noqa: S310 - the scheme is checked above
                self.upstream + path, body, headers, method="POST"
            )
            try:
                with urllib.request.urlopen(request, timeout=600) as response:  # noqa: S310 - the operator's endpoint
                    return (
                        response.status,
                        response.headers.get("Content-Type", ""),
                        response.read(),
                    )
            except urllib.error.HTTPError as error:
                if error.code in REFUSED:
                    self.refused = error.code
                return error.code, error.headers.get("Content-Type", ""), error.read()


@dataclass
class Outcome:
    calls: int = 0
    rows: list[dict] = field(default_factory=list)
    stopped: str = ""


def grade(
    rows: list[dict], known: dict[str, dict], work: Path, evaluate: Evaluate, gate: Gate
) -> Outcome:
    """Grades the rows in turn; after the endpoint's first 403 or 429 no row is sent again."""
    outcome = Outcome()
    for number, row in enumerate(rows, 1):
        built = config(row, known[row["id"]])
        path, out = work / f"row-{number}.json", work / f"row-{number}-out.json"
        path.write_text(json.dumps(built, ensure_ascii=False), encoding="utf-8")
        evaluate(path, out)
        result = json.loads(out.read_text(encoding="utf-8"))["results"]["results"][0]
        components = (result.get("gradingResult") or {}).get("componentResults") or []
        graded = [c for c in components if (c.get("assertion") or {}).get("type") in MODEL_GRADED]
        verdicts = {(c.get("assertion") or {}).get("metric"): bool(c.get("pass")) for c in graded}
        outcome.rows.append({"row": f"{row['id']}|{row['role']}", "verdicts": verdicts})
        texts = [str(result.get("error") or "")] + [str(c.get("reason") or "") for c in graded]
        read = next((m.group(0) for m in map(REFUSAL.search, texts) if m), "")
        if gate.refused is not None or read:
            status = f"HTTP {gate.refused}" if gate.refused is not None else read
            outcome.stopped = f"row {number}: refused ({status})"
            break
    outcome.calls = gate.forwarded
    return outcome


def promptfoo(command: str, replay_file: Path, gate: Gate) -> Evaluate:
    def evaluate(path: Path, out: Path) -> None:
        arguments = [*shlex.split(command), "eval", "-c", str(path), "-o", str(out), "-j", "1"]
        arguments += ["--no-cache", "--no-progress-bar", "--no-table"]
        environment = {
            **os.environ,
            "MEMORYOS_REPLAY": str(replay_file),
            "OPENAI_BASE_URL": gate.url,
        }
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
    parser.add_argument("--rows", type=int, default=1)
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
    with Gate(os.environ["OPENAI_BASE_URL"]) as gate:
        outcome = grade(rows, known, args.work, promptfoo(args.promptfoo, replay_file, gate), gate)
    for row in outcome.rows:
        print(f"{row['row']}: {row['verdicts']}")
    print(
        json.dumps({"rows": len(outcome.rows), "calls": outcome.calls, "stopped": outcome.stopped})
    )
    if outcome.stopped:
        raise SystemExit(f"Stopped: {outcome.stopped}")


if __name__ == "__main__":
    main()
