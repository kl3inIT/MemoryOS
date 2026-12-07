import io
import json
import unittest
import urllib.error
from pathlib import Path
from unittest import mock

from interpreter_eval import runner
from interpreter_eval.sources import RUNTIMES
from interpreter_eval.trial import run

MODEL = runner.Model(base_url="https://gateway.example.test/v1", api_key="test-key", name="test/model")
EXPECTED = {"monthly": 1.0, "hourly": 2.0}
PROMPTS = {"monthly": "monthly totals", "hourly": "hourly totals"}


class FakeSandbox:
    """Runs nothing: a script that prints `ok` answers its task, any other script fails."""

    runtime = RUNTIMES["interpreter"]

    def __init__(self) -> None:
        self.runs = 0

    def run(self, code: str, sitecustomize: str, fixtures: Path) -> tuple[int, str, str]:
        self.runs += 1
        if "ok" in code:
            return 0, json.dumps({"answer": float(code.split()[-1])}), ""
        return 1, "", "Traceback\nValueError: boom"


def reply(text: str) -> io.BytesIO:
    return io.BytesIO(json.dumps({"choices": [{"message": {"content": f"```python\n{text}\n```"}}]}).encode())


def refusal(code: int) -> urllib.error.HTTPError:
    return urllib.error.HTTPError("https://gateway.example.test/v1/chat/completions", code, "no", {}, None)


def trial(opener: mock.Mock) -> tuple[object, FakeSandbox]:
    sandbox = FakeSandbox()
    with (
        mock.patch("urllib.request.urlopen", opener),
        mock.patch("time.sleep", side_effect=AssertionError("a trial never waits to retry")),
    ):
        return run(MODEL, sandbox, Path("."), "guidance", "", PROMPTS, EXPECTED), sandbox  # type: ignore[arg-type]


class TrialTest(unittest.TestCase):
    def test_runs_each_task_once_on_one_arm_and_counts_its_calls(self):
        opener = mock.Mock(side_effect=[reply("# ok 1.0"), reply("print('x')"), reply("# ok 2.0")])
        outcome, sandbox = trial(opener)

        # monthly: one call; hourly: a failed script and its one fix.
        self.assertEqual(outcome.calls, 3)
        self.assertEqual(opener.call_count, 3)
        self.assertEqual(sandbox.runs, 3)
        self.assertEqual(outcome.stopped, "")
        self.assertEqual([r["arm"] for r in outcome.results], ["trial", "trial"])
        self.assertEqual([r["final"]["correct"] for r in outcome.results], [True, True])
        self.assertFalse(outcome.results[1]["first"]["correct"])

    def test_stops_at_the_first_rate_limit_without_a_retry_or_another_task(self):
        opener = mock.Mock(side_effect=[refusal(429), reply("# ok 2.0")])
        outcome, sandbox = trial(opener)

        self.assertEqual(opener.call_count, 1)
        self.assertEqual(outcome.calls, 1)
        self.assertEqual(sandbox.runs, 0)
        self.assertEqual(outcome.results, [])
        self.assertEqual(outcome.stopped, "monthly: refused with HTTP 429")

    def test_stops_at_a_refusal_on_the_fix_call(self):
        opener = mock.Mock(side_effect=[reply("print('x')"), refusal(403), reply("# ok 2.0")])
        outcome, _ = trial(opener)

        self.assertEqual(opener.call_count, 2)
        self.assertEqual(outcome.stopped, "monthly: refused with HTTP 403")


class ModelRetryTest(unittest.TestCase):
    def test_a_run_still_retries_a_failed_call(self):
        opener = mock.Mock(side_effect=[refusal(429), reply("# ok 1.0")])
        with mock.patch("urllib.request.urlopen", opener), mock.patch("time.sleep") as sleep:
            self.assertIn("ok", MODEL.chat([{"role": "user", "content": "q"}]))
        self.assertEqual(opener.call_count, 2)
        sleep.assert_called_once_with(5)


if __name__ == "__main__":
    unittest.main()
