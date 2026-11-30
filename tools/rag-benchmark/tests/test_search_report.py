import json
import sys
from collections.abc import Iterator
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "promptfoo"))
sys.path.insert(0, str(ROOT / "report"))

import compare  # noqa: E402
import search_report  # noqa: E402
import summary  # noqa: E402

RESULTS = ROOT / "results"
FINGERPRINT = "6f95c22c5f147a927312b04de4546dca187b2687032162e97efe4b0305ca91ee"


@pytest.fixture(autouse=True)
def few_resamples(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    """The report is checked for what it says; the bootstrap has its own tests."""
    monkeypatch.setattr(summary, "RESAMPLES", 200)
    yield


def _report(files: list[Path], **options: object) -> str:
    return "\n".join(search_report.build(files, **options))


def _row(question: str, **extra: object) -> dict:
    row = {
        "id": question,
        "role": "exec",
        "mode": "retrieval",
        "variant": "asked",
        "failed": False,
        "error": "",
        "passAll": True,
        "metrics": {},
        "top10": ["a"],
        "seconds": None,
    }
    return row | extra


def _metrics(**scores: float) -> dict:
    return {m: {"score": s, "pass": True, "reason": ""} for m, s in scores.items()}


def _file(path: Path, rows: list[dict]) -> Path:
    path.write_text("".join(json.dumps(r) + "\n" for r in rows), encoding="utf-8")
    return path


def test_the_old_results_make_a_report_by_default() -> None:
    files = search_report.search_files(RESULTS)
    assert [f.stem for f in files] == sorted(f.stem for f in RESULTS.glob("retrieval-*.jsonl"))
    report = _report(files)
    assert report.startswith("# Search benchmark report")
    for text in ("retrieval-hybrid", "2026-10-31", "main at dcdea3c5", "text-embedding-3-large"):
        assert text in report
    assert f"`{FINGERPRINT}`" in report and "the same as this checkout" in report
    point, low, high = compare.rate(
        compare.read_jsonl(RESULTS / "retrieval-hybrid.jsonl"), "ndcg_at_10"
    )
    assert f"{point * 100:.1f}% [{low * 100:.1f}, {high * 100:.1f}]" in report
    # Nothing is said of what these files never measured.
    missing = next(line for line in report.splitlines() if line.startswith("Not measured"))
    for part in ("typing variants", "access by role", "search time", "stability"):
        assert part in missing
    for heading in ("## Typed another way", "## Access by role", "## Search time", "## Stability"):
        assert heading not in report


def test_the_report_states_its_limits() -> None:
    report = _report([RESULTS / "retrieval-hybrid.jsonl"])
    limits = report[report.index("## What these numbers do not say") :]
    for text in ("61 documents", "includes zero", "METHOD.md", "rewrite", "Recall@50"):
        assert text in limits


def test_a_difference_is_drawn_only_against_a_named_baseline() -> None:
    files = [RESULTS / "retrieval-hybrid.jsonl", RESULTS / "retrieval-keyword.jsonl"]
    assert "Difference from" not in _report(files)
    report = _report(files, baseline=files[0])
    section = report[report.index("## Difference from `retrieval-hybrid`") :]
    difference, _ = compare.paired(
        compare.read_jsonl(files[1]), compare.read_jsonl(files[0]), "ndcg_at_10"
    )
    assert f"{difference[0] * 100:+.1f} [" in section
    assert "| retrieval-hybrid |" not in section.split("##")[1]


def test_an_interval_without_zero_is_marked() -> None:
    assert search_report.difference((0.05, 0.01, 0.09)) == "**+5.0 [+1.0, +9.0]**"
    assert search_report.difference((0.05, -0.01, 0.09)) == "+5.0 [-1.0, +9.0]"
    assert search_report.difference((-0.05, -0.09, -0.01)) == "**-5.0 [-9.0, -1.0]**"
    assert search_report.difference((0.0, 0.0, 0.0)) == "+0.0 [+0.0, +0.0]"
    assert search_report.difference((None, None, None)) == "–"


def test_another_fingerprint_is_called_out(tmp_path: Path) -> None:
    runs = tmp_path / "runs.json"
    file = _file(tmp_path / "new.jsonl", [_row("q1", metrics=_metrics(recall_at_10=1.0))])
    runs.write_text(
        json.dumps({"corpusFingerprint": "0" * 64, "questionSet": "other", "runs": []}),
        encoding="utf-8",
    )
    report = _report([file], runs_json=runs)
    assert "DIFFERENT from this checkout" in report and FINGERPRINT in report


def test_a_run_s_own_fingerprint_is_the_one_reported_for_it(tmp_path: Path) -> None:
    file = _file(tmp_path / "new.jsonl", [_row("q1", metrics=_metrics(recall_at_10=1.0))])
    runs = tmp_path / "runs.json"
    run = {"file": "new.jsonl", "label": "L", "date": "2026-12-01", "api": "main at abc"}
    runs.write_text(
        json.dumps(
            {
                "corpusFingerprint": FINGERPRINT,
                "questionSet": "q",
                "runs": [run | {"corpusFingerprint": "1" * 64}],
            }
        ),
        encoding="utf-8",
    )
    report = _report([file], runs_json=runs)
    line = next(x for x in report.splitlines() if x.startswith("| new |"))
    assert "2026-12-01" in line and "main at abc" in line and "1" * 12 in line


def test_a_file_outside_runs_json_is_not_guessed_about(tmp_path: Path) -> None:
    file = _file(tmp_path / "new.jsonl", [_row("q1", metrics=_metrics(recall_at_10=1.0))])
    line = next(x for x in _report([file]).splitlines() if x.startswith("| new |"))
    assert line.count("not recorded") == 4


def test_rows_in_error_are_counted_and_not_scored(tmp_path: Path) -> None:
    rows = [
        _row("q1", metrics=_metrics(recall_at_10=1.0)),
        _row("q2", failed=True, error="503", passAll=None, top10=[]),
    ]
    report = _report([_file(tmp_path / "new.jsonl", rows)])
    line = next(x for x in report.splitlines() if x.startswith("| new |"))
    assert line.endswith("| 2 | 1 |")
    ranking = report[report.index("## Ranking") :]
    assert "| new | 1 | 100.0% [100.0, 100.0] |" in ranking


def test_typing_variants_are_differences_from_the_question_as_asked(tmp_path: Path) -> None:
    rows = [
        _row("q1", metrics=_metrics(recall_at_10=1.0)),
        _row("q2", metrics=_metrics(recall_at_10=1.0)),
        _row("q1", variant="unaccented", metrics=_metrics(recall_at_10=0.0)),
        _row("q1", variant="typo", metrics=_metrics(recall_at_10=1.0)),
    ]
    report = _report([_file(tmp_path / "new.jsonl", rows)])
    section = report[report.index("## Typed another way") :]
    assert "| new | unaccented | 1 | **-100.0 [-100.0, -100.0]** |" in section
    assert "| new | typo | 1 | +0.0 [+0.0, +0.0] |" in section
    # The rates stay over the questions as asked.
    assert "| new | 2 | 100.0% [100.0, 100.0] |" in report[report.index("## Ranking") :]


def _access(question: str, role: str, leaked: list[str], recall: float | None, **extra: object):  # noqa: ANN202
    metrics = _metrics(search_leakage=float(len(leaked)))
    metrics["search_leakage"]["reason"] = "listed " + ", ".join(leaked)
    if recall is not None:
        metrics |= _metrics(recall_at_10=recall)
    search = {"listed": 5, "complete": True, "denied": False} | extra
    return _row(question, role=role, mode="access", metrics=metrics, search=search)


def test_access_is_reported_per_role_with_its_leaks_named(tmp_path: Path) -> None:
    rows = [
        _access("q1", "exec", [], 1.0),
        _access("q1", "hr", ["svc-bctn-2025", "svc-dieule"], 0.5),
        _access("q2", "hr", [], None, complete=False),
        _access("q1", "outsider", [], None, denied=True),
        _row("q2", role="outsider", mode="access", failed=True, passAll=None, search=None),
    ]
    report = _report([_file(tmp_path / "access.jsonl", rows)])
    section = report[report.index("## Access by role") :]
    assert "2 forbidden documents shown in 4 searches" in section
    assert "| access | exec | 1 | 0 | 0 | 1 of 1 | 0 | 0 | 100.0% [100.0, 100.0] (1) |" in section
    assert "| access | hr | 2 | 2 | 1 | 1 of 2 | 0 | 0 | 50.0% [50.0, 50.0] (1) |" in section
    assert "| access | outsider | 1 | 0 | 0 | 0 of 1 | 1 | 1 | – |" in section
    assert "- `access`, hr, q1: 2 (listed svc-bctn-2025, svc-dieule)" in section
    # Access rows are another sample than the ranking's and do not mix with it.
    assert "## Ranking" not in report


def test_a_clean_access_run_says_zero_and_how_many_searches(tmp_path: Path) -> None:
    file = _file(tmp_path / "access.jsonl", [_access("q1", "exec", [], 1.0)])
    section = _report([file])
    assert "0 forbidden documents shown in 1 search" in section


def test_search_time_is_reported_with_its_concurrency(tmp_path: Path) -> None:
    def call(at: float, seconds: float) -> dict:
        return {"page": 0, "startedAt": at, "seconds": seconds}

    rows = [
        _row("q1", mode="speed", calls=[call(0, 0.9), call(1, 0.2)], concurrency=1),
        _row("q2", mode="speed", calls=[call(2, 0.7), call(3, 0.3)], concurrency=1),
    ]
    report = _report([_file(tmp_path / "speed.jsonl", rows)])
    section = report[report.index("## Search time") :]
    assert "| speed | first (question embedded) | 2 | 0.700 s" in section
    assert "| speed | repeat (kept vector) | 2 | 0.200 s" in section
    assert "0.900 s | 1 | 1 |" in section


def test_runs_given_together_do_not_both_claim_the_first_call(tmp_path: Path) -> None:
    def rows(at: float, seconds: float) -> list[dict]:
        calls = [{"page": 0, "startedAt": at, "seconds": seconds}]
        return [_row("q1", mode="speed", calls=calls, concurrency=1)]

    a = _file(tmp_path / "a.jsonl", rows(0, 0.9))
    b = _file(tmp_path / "b.jsonl", rows(100, 0.2))
    section = _report([a, b])
    assert "| a | first (question embedded) | 1 |" in section
    assert "| b | repeat (kept vector) | 1 |" in section
    assert "| b | first" not in section


def test_a_pair_reports_how_many_rankings_changed_and_reused_vectors(tmp_path: Path) -> None:
    def rows(documents: list[str], at: float) -> list[dict]:
        calls = [{"page": 0, "startedAt": at, "seconds": 0.5}]
        return [_row("q1", top10=documents, calls=calls, concurrency=2)]

    a = _file(tmp_path / "a.jsonl", rows(["x", "y"], 0))
    near = _file(tmp_path / "near.jsonl", rows(["y", "x"], 300))
    far = _file(tmp_path / "far.jsonl", rows(["x", "y"], 900))
    section = _report([a, near, far], pairs=[(a, near), (a, far)])
    section = section[section.index("## Stability") :]
    assert "`a` and `near`: Rankings compared to depth 10: 1 rows, 1 changed" in section
    assert "1 of 1 questions of `near` reused a vector of `a`" in section
    assert "`a` and `far`: Rankings compared to depth 10: 1 rows, 0 changed" in section
    assert "0 of 1 questions of `far` reused a vector of `a`" in section


def test_an_old_pair_cannot_say_whether_vectors_were_reused() -> None:
    a, b = RESULTS / "retrieval-hybrid.jsonl", RESULTS / "retrieval-vector.jsonl"
    report = _report([a, b], pairs=[(a, b)])
    assert "The start times were not recorded" in report


def test_chat_files_are_read_when_they_are_given() -> None:
    report = _report([RESULTS / "ablation-v0.jsonl"])
    section = report[report.index("## Chat runs") :]
    assert "| ablation-v0 | 375 |" in section
    assert "## Ranking" not in report


def test_a_promptfoo_export_is_read_as_its_rows(tmp_path: Path) -> None:
    export = tmp_path / "run.json"
    result = {
        "testCase": {"metadata": {"id": "q1", "role": "exec", "mode": "retrieval"}},
        "response": {"output": {"ranked": [{"document": "a"}]}},
        "gradingResult": {
            "componentResults": [
                {"assertion": {"metric": "recall_at_10"}, "score": 1, "pass": True, "reason": ""}
            ]
        },
        "success": True,
    }
    export.write_text(json.dumps({"results": {"results": [result]}}), encoding="utf-8")
    assert "| run | 1 | 100.0% [100.0, 100.0] |" in _report([export])


def test_the_command_writes_one_page(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    out = tmp_path / "report.md"
    hybrid = str(RESULTS / "retrieval-hybrid.jsonl")
    monkeypatch.setattr(sys, "argv", ["x", hybrid, "--out", str(out)])
    search_report.main()
    text = out.read_text(encoding="utf-8")
    assert text.startswith("# Search benchmark report") and text.endswith("\n")
    assert len(text.splitlines()) < 60


def test_a_baseline_that_was_not_given_is_refused() -> None:
    with pytest.raises(SystemExit, match="retrieval-vector"):
        search_report.build(
            [RESULTS / "retrieval-hybrid.jsonl"], baseline=RESULTS / "retrieval-vector.jsonl"
        )


def test_two_files_of_one_name_are_refused(tmp_path: Path) -> None:
    (tmp_path / "other").mkdir()
    rows = [_row("q1", metrics=_metrics(recall_at_10=1.0))]
    files = [_file(tmp_path / "a.jsonl", rows), _file(tmp_path / "other" / "a.jsonl", rows)]
    with pytest.raises(SystemExit, match="named a"):
        search_report.build(files)
