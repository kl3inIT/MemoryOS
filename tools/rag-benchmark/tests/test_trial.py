import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "promptfoo"))

import build_config  # noqa: E402
import trial  # noqa: E402

RESULTS = Path(__file__).resolve().parent.parent / "results" / "baseline-v3-grounded.jsonl"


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
            "assertion": {"type": "factuality", "metric": "correctness_sol"},
            "pass": False,
            "reason": reason,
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


class FakePromptfoo:
    """Writes the given outputs in turn instead of running promptfoo; records each config."""

    def __init__(self, outputs: list[dict]) -> None:
        self.outputs = outputs
        self.configs: list[dict] = []

    def __call__(self, path: Path, out: Path) -> None:
        self.configs.append(json.loads(path.read_text(encoding="utf-8")))
        out.write_text(json.dumps(self.outputs[len(self.configs) - 1]), encoding="utf-8")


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
    second = [c["provider"] for c in test["assert"] if isinstance(c.get("provider"), dict)]
    assert second and all(p == trial.no_retry(build_config.SECOND_JUDGE) for p in second)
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


def test_grades_rows_in_turn_and_counts_one_call_per_judged_check(tmp_path: Path) -> None:
    fake = FakePromptfoo([output(), output()])
    outcome = trial.grade(stored(2), trial.questions(), tmp_path, fake)

    assert (outcome.calls, len(fake.configs), outcome.stopped) == (6, 2, "")
    assert outcome.rows[0]["verdicts"] == {
        "completeness": True,
        "correctness_sol": False,
        "completeness_sol": True,
    }


@pytest.mark.parametrize(
    ("reason", "error"),
    [
        ("API error: 429 Too Many Requests\n{}", ""),
        ("API error: 403 Forbidden\n{}", ""),
        ("", "API call error: HttpRateLimitError: Rate limited"),
    ],
)
def test_stops_at_the_first_refused_row_before_sending_another(
    tmp_path: Path, reason: str, error: str
) -> None:
    fake = FakePromptfoo([output(reason, error), output(), output()])
    outcome = trial.grade(stored(3), trial.questions(), tmp_path, fake)

    assert len(fake.configs) == 1
    assert outcome.calls == 3
    assert outcome.stopped.startswith("row 1: refused")


def test_a_number_in_a_judge_reason_is_not_a_refusal(tmp_path: Path) -> None:
    fake = FakePromptfoo([output("Tổng 429 tỷ đồng khớp đáp án; 403 cổ đông dự họp.")])
    outcome = trial.grade(stored(1), trial.questions(), tmp_path, fake)
    assert outcome.stopped == ""
