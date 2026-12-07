import json
import os
import shutil
import subprocess
import sys
import threading
import urllib.error
import urllib.request
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "promptfoo"))

import build_config  # noqa: E402
import trial  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
RESULTS = ROOT / "results" / "baseline-v3-grounded.jsonl"
# The real promptfoo for the end-to-end checks: `MEMORYOS_TRIAL_PROMPTFOO` (such as
# "npx -y promptfoo@0.125.1") or `promptfoo` on the PATH; without either they are skipped.
PROMPTFOO = os.environ.get("MEMORYOS_TRIAL_PROMPTFOO") or shutil.which("promptfoo")
VERDICT = json.dumps({"pass": True, "score": 1, "reason": "ok"})


def stored(count: int) -> list[dict]:
    rows = [json.loads(line) for line in RESULTS.read_text(encoding="utf-8").splitlines()]
    return trial.pick(rows, count, trial.questions())


def output(reason: str = "ok", error: str = "") -> dict:
    components = [
        {
            "assertion": {"type": "llm-rubric", "metric": "completeness"},
            "pass": True,
            "reason": "ok",
        },
        {
            "assertion": {"type": "llm-rubric", "metric": "completeness_sol"},
            "pass": True,
            "reason": "ok",
        },
        {
            "assertion": {"type": "python", "metric": "context_recall"},
            "pass": True,
            "reason": "read 1/1",
        },
    ]
    return {
        "results": {
            "results": [{"error": error, "gradingResult": {"componentResults": components}}]
        }
    }


def test_picks_stored_answered_rows_that_both_judges_grade() -> None:
    rows = stored(5)
    assert len(rows) == 5
    assert all(row["expect"] == "answer" and not row["error"] for row in rows)


def test_each_row_is_one_test_with_no_retry_for_either_judge_and_one_call_at_a_time(
    tmp_path: Path,
) -> None:
    row = stored(1)[0]
    built = trial.config(row, trial.questions()[row["id"]])

    assert built["evaluateOptions"] == {"maxConcurrency": 1}
    assert built["defaultTest"]["options"]["provider"]["id"] == build_config.JUDGE
    assert built["defaultTest"]["options"]["provider"]["config"]["maxRetries"] == 0
    [test] = built["tests"]
    assert (test["vars"]["id"], test["vars"]["role"]) == (row["id"], row["role"])
    graded = {
        c["metric"]: c.get("provider") for c in test["assert"] if c["type"] in trial.MODEL_GRADED
    }
    # Each judge model once: the reference judge by default, the second judge named on its check.
    assert graded == {
        "completeness": None,
        "completeness_sol": trial.no_retry(build_config.SECOND_JUDGE),
    }
    files = [c["value"] for c in test["assert"] if c["value"].startswith("file://")]
    files.append(built["providers"][0]["id"])
    assert all(f.startswith("file:///") and Path(f[7:].split(":")[0]).exists() for f in files)


def test_replays_the_stored_answer_and_documents() -> None:
    row = stored(1)[0]
    replies = trial.replay([row])
    assert replies == {
        f"{row['id']}|{row['role']}": {
            "answer": row["answer"],
            "readDocuments": row["readDocuments"],
            "citedDocuments": row["citedDocuments"],
        }
    }


class Endpoint:
    """A fake judge endpoint on 127.0.0.1: answers each POST with one status, counting them."""

    def __init__(self, status: int) -> None:
        endpoint = self
        self.status = status
        self.posts = 0

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:  # noqa: N802 - the http.server hook
                self.rfile.read(int(self.headers.get("Content-Length") or 0))
                endpoint.posts += 1
                if endpoint.status == 200:
                    body = {"choices": [{"message": {"role": "assistant", "content": VERDICT}}]}
                    body |= {"usage": {"prompt_tokens": 1, "completion_tokens": 1}}
                else:
                    code = "rate_limit_exceeded" if endpoint.status == 429 else "forbidden"
                    body = {"error": {"message": "no", "type": code, "code": code}}
                answer = json.dumps(body).encode()
                self.send_response(endpoint.status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(answer)))
                self.end_headers()
                self.wfile.write(answer)

            def log_message(self, *args: object) -> None:
                return

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}/v1"


@pytest.fixture
def endpoint(request: pytest.FixtureRequest) -> Iterator[Endpoint]:
    server = Endpoint(request.param)
    thread = threading.Thread(target=server.server.serve_forever, daemon=True)
    thread.start()
    yield server
    server.server.shutdown()
    server.server.server_close()


def judge(url: str) -> int:
    """One judge call as promptfoo sends it; the status that came back."""
    request = urllib.request.Request(  # noqa: S310 - the local gate
        url + "/chat/completions",
        json.dumps({"model": "m", "messages": []}).encode(),
        {"Content-Type": "application/json", "Authorization": "Bearer test-key"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=10) as response:  # noqa: S310
            return int(response.status)
    except urllib.error.HTTPError as error:
        return error.code


class Judges:
    """Stands in for promptfoo: one gate call per model-graded check, then the output."""

    def __init__(self, gate: trial.Gate) -> None:
        self.gate = gate
        self.rows = 0
        self.statuses: list[int] = []

    def __call__(self, path: Path, out: Path) -> None:
        self.rows += 1
        [test] = json.loads(path.read_text(encoding="utf-8"))["tests"]
        graded = [c for c in test["assert"] if c["type"] in trial.MODEL_GRADED]
        self.statuses += [judge(self.gate.url) for _ in graded]
        out.write_text(json.dumps(output()), encoding="utf-8")


@pytest.mark.parametrize("endpoint", [200], indirect=True)
def test_the_gate_forwards_and_counts_every_call_while_none_is_refused(
    tmp_path: Path, endpoint: Endpoint
) -> None:
    with trial.Gate(endpoint.url) as gate:
        fake = Judges(gate)
        outcome = trial.grade(stored(1), trial.questions(), tmp_path, fake, gate)

    # One row: one call to each judge model.
    assert (outcome.calls, endpoint.posts, fake.rows, outcome.stopped) == (2, 2, 1, "")
    assert outcome.rows[0]["verdicts"] == {"completeness": True, "completeness_sol": True}


@pytest.mark.parametrize("endpoint", [403, 429], indirect=True)
def test_the_gate_forwards_nothing_after_the_first_refusal(
    tmp_path: Path, endpoint: Endpoint
) -> None:
    with trial.Gate(endpoint.url) as gate:
        fake = Judges(gate)
        outcome = trial.grade(stored(3), trial.questions(), tmp_path, fake, gate)

    # The row's other call is answered by the gate; the endpoint sees one POST.
    assert endpoint.posts == 1
    assert fake.statuses == [endpoint.status, 403]
    assert (outcome.calls, fake.rows) == (1, 1)
    assert outcome.stopped == f"row 1: refused (HTTP {endpoint.status})"


@pytest.mark.parametrize(
    "text",
    [
        "API error: 403 Forbidden",
        "Rate limit exceeded: HTTP 429 Too Many Requests (code: 429)",
        "Rate limit exceeded: HTTP 429 Too Many Requests (code: rate_limit_exceeded)",
        "API call error: HttpRateLimitError: Rate limit exceeded",
        "Rate limited: 429 Too Many Requests after 1 attempts",
    ],
)
def test_reads_promptfoos_refusal_forms(text: str) -> None:
    assert trial.REFUSAL.search(text)


def test_a_number_in_a_judge_reason_is_not_a_refusal() -> None:
    assert not trial.REFUSAL.search("Tổng 429 tỷ đồng khớp đáp án; 403 cổ đông dự họp.")


def run_trial(tmp_path: Path, url: str) -> subprocess.CompletedProcess[str]:
    environment = {
        **os.environ,
        "OPENAI_BASE_URL": url,
        "OPENAI_API_KEY": "test-key",
        "PROMPTFOO_CONFIG_DIR": str(tmp_path / "promptfoo-home"),
        "PROMPTFOO_DISABLE_TELEMETRY": "1",
        "PROMPTFOO_DISABLE_UPDATE": "1",
        "PROMPTFOO_DISABLE_REMOTE_GENERATION": "true",
    }
    command = [sys.executable, str(ROOT / "promptfoo" / "trial.py"), str(RESULTS)]
    command += ["--rows", "1", "--work", str(tmp_path / "work"), "--promptfoo"]
    command.append(str(PROMPTFOO))
    return subprocess.run(  # noqa: S603 - this repository's script and the operator's promptfoo
        command, env=environment, capture_output=True, text=True, timeout=600, check=False
    )


def summary(run: subprocess.CompletedProcess[str]) -> dict:
    return json.loads(next(line for line in run.stdout.splitlines() if line.startswith("{")))


@pytest.mark.skipif(not PROMPTFOO, reason="needs promptfoo: set MEMORYOS_TRIAL_PROMPTFOO")
@pytest.mark.parametrize("endpoint", [403, 429], indirect=True)
def test_real_promptfoo_sends_one_post_and_fails_on_a_refusal(
    tmp_path: Path, endpoint: Endpoint
) -> None:
    run = run_trial(tmp_path, endpoint.url)

    assert endpoint.posts == 1, run.stdout + run.stderr
    assert run.returncode != 0
    assert summary(run)["calls"] == 1
    assert summary(run)["stopped"] == f"row 1: refused (HTTP {endpoint.status})"


@pytest.mark.skipif(not PROMPTFOO, reason="needs promptfoo: set MEMORYOS_TRIAL_PROMPTFOO")
@pytest.mark.parametrize("endpoint", [200], indirect=True)
def test_real_promptfoo_calls_each_judge_once_a_row(tmp_path: Path, endpoint: Endpoint) -> None:
    run = run_trial(tmp_path, endpoint.url)

    assert run.returncode == 0, run.stdout + run.stderr
    assert endpoint.posts == 2
    assert summary(run) == {"rows": 1, "calls": 2, "stopped": ""}
