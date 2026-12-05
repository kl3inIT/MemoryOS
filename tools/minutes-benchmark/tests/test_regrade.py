import io
import json
import sys
import urllib.error
from pathlib import Path
from unittest import mock

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "promptfoo"))

import regrade  # noqa: E402

LINES = [{"n": 1, "speaker": "MIC/1", "text": "Để em gửi path spec của bucket"}]
SPEAKERS = [{"track": "MIC", "label": "1", "name": None}]


def rows(tmp_path: Path, count: int) -> list[dict]:
    key = tmp_path / "key.json"
    key.write_text(json.dumps({"decisions": [], "actions": [{"text": "Gửi path spec", "line": 1, "owner": None}]}))
    output = {"lines": LINES, "speakers": SPEAKERS, "decisions": [], "actions": [{"text": "Gửi spec", "line": 1}]}
    return [{"vars": {"key": str(key)}, "response": {"output": json.dumps(output)}} for _ in range(count)]


def answer() -> io.BytesIO:
    content = json.dumps({"matches": {"W1": {"key": "K1", "why": "same"}}})
    return io.BytesIO(json.dumps({"choices": [{"message": {"content": content}}]}).encode())


def refusal(code: int) -> urllib.error.HTTPError:
    return urllib.error.HTTPError("https://gateway.example.test/v1/chat/completions", code, "no", {}, None)  # type: ignore[arg-type]


@pytest.fixture(autouse=True)
def gateway_without_waits(monkeypatch):
    monkeypatch.setenv("OPENAI_BASE_URL", "https://gateway.example.test/v1")
    monkeypatch.setattr("time.sleep", mock.Mock(side_effect=AssertionError("a trial never waits to retry")))


def test_a_trial_scores_at_most_five_rows_one_call_each(tmp_path, monkeypatch):
    opener = mock.Mock(side_effect=lambda *a, **k: answer())
    monkeypatch.setattr("urllib.request.urlopen", opener)

    scored, calls, stopped = regrade.trial(rows(tmp_path, 7))

    assert (len(scored), calls, opener.call_count, stopped) == (5, 5, 5, "")
    assert all(row["namedScores"]["action_recall"] == 1.0 for row in scored)


@pytest.mark.parametrize("code", [403, 429])
def test_a_trial_stops_at_the_first_refusal_without_a_retry_or_another_row(tmp_path, monkeypatch, code):
    opener = mock.Mock(side_effect=[answer(), refusal(code), answer()])
    monkeypatch.setattr("urllib.request.urlopen", opener)

    scored, calls, stopped = regrade.trial(rows(tmp_path, 3))

    assert (len(scored), calls, opener.call_count) == (1, 2, 2)
    assert stopped == f"row 2: refused with HTTP {code}"
    # The run's own retries come back after the trial.
    assert regrade.assertions.RETRY_WAITS == (35, 70, 300)


def test_a_run_marks_a_refused_row_failed_and_goes_on(tmp_path, monkeypatch):
    monkeypatch.setattr(regrade.assertions, "RETRY_WAITS", ())
    monkeypatch.setattr("urllib.request.urlopen", mock.Mock(side_effect=refusal(429)))

    row = regrade.regrade(rows(tmp_path, 1)[0])

    assert row["error"].startswith("regrade failed: HTTPError")
    assert row["gradingResult"] is None
