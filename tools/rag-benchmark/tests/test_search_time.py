import io
import json
import sys
from pathlib import Path

import pytest
from test_retrieval_provider import FakeApi

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "promptfoo"))

import build_config  # noqa: E402
import export_rows  # noqa: E402
import retrieval_provider  # noqa: E402
import search_time  # noqa: E402
import summary  # noqa: E402

from memoryos_bench import search  # noqa: E402
from memoryos_bench.api import Api  # noqa: E402

RESULTS = ROOT / "results"


class Clock:
    """Time that only moves when something takes it."""

    def __init__(self) -> None:
        self.now = 1000.0

    def take(self, seconds: float) -> None:
        self.now += seconds

    def monotonic(self) -> float:
        return self.now

    def time(self) -> float:
        return 1_700_000_000.0 + self.now


class Session:
    """A sign-in whose renewal is slow the first time."""

    def __init__(self, clock: Clock) -> None:
        self.clock, self.renewed = clock, False

    def bearer(self) -> str:
        if not self.renewed:
            self.clock.take(5.0)
            self.renewed = True
        return "token"

    def invalidate(self) -> None:
        self.renewed = False


def _clocked(monkeypatch: pytest.MonkeyPatch) -> Clock:
    clock = Clock()
    monkeypatch.setattr(search, "time", clock)
    return clock


def test_a_call_is_timed_without_the_sign_in(monkeypatch: pytest.MonkeyPatch) -> None:
    clock = _clocked(monkeypatch)
    sent = []

    def urlopen(request: object, timeout: float) -> io.BytesIO:
        sent.append(json.loads(request.data))
        clock.take(0.25)
        return io.BytesIO(json.dumps({"results": [], "hasMore": False}).encode())

    monkeypatch.setattr("urllib.request.urlopen", urlopen)
    listing = search.search(Api("https://memoryos.test", Session(clock)), "câu hỏi")
    assert sent == [{"query": "câu hỏi", "page": 0, "pageSize": 20}]
    assert listing.calls == [{"page": 0, "startedAt": 1_700_001_005.0, "seconds": 0.25}]


@pytest.fixture
def served(monkeypatch: pytest.MonkeyPatch) -> FakeApi:
    """A search whose calls take 0.4 s, then 0.1 s less for each page after the first."""
    clock = _clocked(monkeypatch)
    api = FakeApi([f"d{i}.pdf" for i in range(45)])
    answered = api.post

    def slow(path: str, body: dict) -> dict:
        clock.take(0.4 - 0.1 * body["page"])
        return answered(path, body)

    monkeypatch.setattr(api, "post", slow)
    monkeypatch.setattr(retrieval_provider, "_api", lambda role="exec": api)
    monkeypatch.setattr(retrieval_provider, "_texts", {})
    return api


def test_retrieval_rows_carry_the_first_page_s_time_and_every_call(served: FakeApi) -> None:
    variables = {"question": "q", "role": "exec", "gold": "[]"}
    output = retrieval_provider.call_api("", {}, {"vars": variables})["output"]
    assert output["seconds"] == 0.4
    assert [(c["page"], c["seconds"]) for c in output["calls"]] == [(0, 0.4), (1, 0.3), (2, 0.2)]


def test_a_denied_search_has_no_time(served: FakeApi, monkeypatch: pytest.MonkeyPatch) -> None:
    from memoryos_bench.api import ApiError

    def refused(path: str, body: dict) -> dict:
        raise ApiError("POST", path, 403, "")

    monkeypatch.setattr(served, "post", refused)
    variables = {"question": "q", "role": "outsider", "mode": "access", "gold": "[]"}
    output = retrieval_provider.call_api("", {}, {"vars": variables})["output"]
    assert output["seconds"] is None and output["calls"] == []


def test_speed_asks_the_first_page_again_and_reads_nothing_else(served: FakeApi) -> None:
    variables = {"question": "q", "role": "exec", "mode": "speed", "repeats": "2", "gold": "[]"}
    output = retrieval_provider.call_api("", {}, {"vars": variables})["output"]
    assert [s["page"] for s in served.searches] == [0, 0, 0] and served.reads == []
    assert [c["page"] for c in output["calls"]] == [0, 0, 0]
    assert output["seconds"] == 0.4 and output["ranked"] == []


def test_speed_asks_every_question_once_as_exec_with_its_repeats() -> None:
    tests = build_config.speed_tests(None, repeats=2)
    assert len(tests) == 120
    assert {t["metadata"]["mode"] for t in tests} == {"speed"}
    assert {t["vars"]["role"] for t in tests} == {"exec"}
    assert {t["vars"]["repeats"] for t in tests} == {"2"}
    # A measurement, not a verdict: nothing to pass or fail.
    assert all(t["assert"] == [] for t in tests)


def test_the_configured_concurrency_is_in_the_config_and_on_every_row(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    for mode in ("retrieval", "access", "speed"):
        out = tmp_path / f"{mode}.yaml"
        argv = ["x", "--mode", mode, "--only", "cross-001", "--concurrency", "1", "--out", str(out)]
        monkeypatch.setattr(sys, "argv", argv)
        build_config.main()
        config = json.loads(out.read_text(encoding="utf-8"))
        assert config["evaluateOptions"] == {"maxConcurrency": 1}
        assert {t["metadata"]["concurrency"] for t in config["tests"]} == {1}


def test_the_builder_says_what_a_run_asks_for() -> None:
    speed = build_config.budget(build_config.speed_tests(None, repeats=2))
    assert speed.startswith("at most 360 searches; 120 question vectors (")
    # Three pages reach depth 50; a role is another reader, so its questions are embedded again.
    access = build_config.budget(build_config.access_tests(None))
    assert access.startswith("at most 2520 searches; 840 question vectors (")
    # 120 questions and their 184 variants, and the gold documents read once by name.
    typing = build_config.budget(build_config.retrieval_tests(None, typing=True))
    assert typing.startswith("at most 912 searches; 304 question vectors (")
    assert typing.endswith("gold documents also looked up by file name")


def _row(question: str, *starts: tuple[float, float], **extra: object) -> dict:
    calls = [{"page": 0, "startedAt": at, "seconds": s} for at, s in starts]
    return {"id": question, "role": "exec", "variant": "asked", "calls": calls} | extra


def test_a_call_is_first_when_no_vector_of_its_question_was_kept() -> None:
    rows = [_row("q1", (0.0, 0.9), (1.0, 0.2), (601.0, 0.8), (602.0, 0.3)), _row("q2", (2.0, 0.7))]
    first, repeat = search_time.split(rows)
    # The vector embedded at 0 is kept to 600 s: the call at 601 embeds again.
    assert sorted(c.seconds for c in first) == [0.7, 0.8, 0.9]
    assert sorted(c.seconds for c in repeat) == [0.2, 0.3]


def test_the_vector_is_kept_per_reader_and_per_text() -> None:
    rows = [
        _row("q1", (0.0, 0.9)),
        _row("q1", (1.0, 0.8), role="hr"),
        _row("q1", (2.0, 0.7), variant="unaccented"),
    ]
    first, repeat = search_time.split(rows)
    assert len(first) == 3 and repeat == []


def test_a_second_run_within_ten_minutes_is_not_a_first_call() -> None:
    run1, run2 = [_row("q1", (0.0, 0.9))], [_row("q1", (300.0, 0.2))]
    first, repeat = search_time.split(run1 + run2)
    assert [c.seconds for c in first] == [0.9] and [c.seconds for c in repeat] == [0.2]


def test_observed_concurrency_is_the_most_calls_in_flight_at_once() -> None:
    apart = [_row("q1", (0.0, 1.0)), _row("q2", (1.0, 1.0))]
    assert search_time.in_flight(search_time.calls(apart)) == 1
    together = [_row("q1", (0.0, 1.0)), _row("q2", (0.5, 1.0)), _row("q3", (0.9, 1.0))]
    assert search_time.in_flight(search_time.calls(together)) == 3
    assert search_time.in_flight([]) == 0


def test_times_are_nearest_rank_percentiles_and_the_maximum() -> None:
    calls = search_time.calls([_row(f"q{n}", (float(n), float(n))) for n in range(1, 21)])
    times = search_time.times(calls)
    assert times["n"] == 20 and times["max"] == 20.0
    assert times["p50"][0] == 10.0 and times["p95"][0] == 19.0
    assert times["p50"][1] <= 10.0 <= times["p50"][2]
    assert search_time.times([])["n"] == 0


def test_the_report_lines_say_what_each_number_is() -> None:
    lines = search_time.lines([_row("q1", (0.0, 0.9), (1.0, 0.2), concurrency=2)])
    assert lines[0] == "| Search call | Calls | p50 | p95 | Max |"
    assert lines[2].startswith("| first (question embedded) | 1 | 0.900 s [0.900, 0.900] |")
    assert lines[3].startswith("| repeat (kept vector) | 1 | 0.200 s [0.200, 0.200] |")
    assert lines[-1] == "Concurrency: configured 2, most calls in flight 1."


def test_old_results_hold_no_call_and_read_as_before() -> None:
    for path in sorted(RESULTS.glob("*.jsonl")):
        rows = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]
        assert search_time.calls(rows) == []
        assert search_time.lines(rows) == []


def test_exported_rows_keep_the_time_only_where_it_was_measured(tmp_path: Path) -> None:
    export = tmp_path / "run.json"
    calls = [{"page": 0, "startedAt": 5.0, "seconds": 0.4}]
    results = [
        {
            "testCase": {
                "metadata": {"id": "q1", "role": "exec", "mode": "retrieval", "concurrency": 2}
            },
            "response": {"output": {"ranked": [], "seconds": 0.4, "calls": calls}},
            "gradingResult": {"componentResults": []},
        },
        {
            "testCase": {"metadata": {"id": "q2", "role": "exec", "mode": "standard"}},
            "response": {"output": {"answer": "a", "seconds": 31.0}},
            "gradingResult": {"componentResults": []},
        },
    ]
    export.write_text(json.dumps({"results": {"results": results}}), encoding="utf-8")
    searched, asked = export_rows.rows(export)
    assert searched["seconds"] == 0.4 and searched["calls"] == calls
    assert searched["concurrency"] == 2
    assert asked["seconds"] == 31.0 and "calls" not in asked and "concurrency" not in asked

    rows = summary.load(export, {})
    timed, turn = ([r] for r in rows)
    assert summary.latency(timed) == search_time.lines(timed)
    assert summary.latency(turn)[0].startswith("Turn time p50: 31.0 s [")
