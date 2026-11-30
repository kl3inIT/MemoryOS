import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "promptfoo"))

import stability  # noqa: E402

RESULTS = ROOT / "results"


def _row(question: str, documents: list[str] | None, role: str = "exec", **extra: object) -> dict:
    failed = documents is None
    row = {"id": question, "role": role, "mode": "retrieval", "failed": failed, "error": ""}
    return row | {"metrics": {}, "top10": documents or []} | extra


def _file(path: Path, rows: list[dict]) -> Path:
    path.write_text("".join(json.dumps(r) + "\n" for r in rows), encoding="utf-8")
    return path


def _compare(tmp_path: Path, first: list[dict], second: list[dict], depth: int = 10) -> object:
    a, b = _file(tmp_path / "a.jsonl", first), _file(tmp_path / "b.jsonl", second)
    return stability.compare(stability.load(a), stability.load(b), depth)


def test_two_equal_runs_change_nothing(tmp_path: Path) -> None:
    rows = [_row("q1", ["a", "b"]), _row("q2", [])]
    found = _compare(tmp_path, rows, rows)
    assert found.compared == 2 and found.changed == [] and found.missing == 0


def test_a_changed_order_other_documents_and_another_first_are_told_apart(tmp_path: Path) -> None:
    first = [_row("q1", ["a", "b", "c"]), _row("q2", ["a", "b"]), _row("q3", ["a", "b"])]
    second = [_row("q1", ["a", "c", "b"]), _row("q2", ["b", "a"]), _row("q3", ["a", "x"])]
    found = _compare(tmp_path, first, second)
    by_question = {c.question: c for c in found.changed}
    assert (by_question["q1"].rank, by_question["q1"].kind) == (2, "order")
    assert (by_question["q2"].rank, by_question["q2"].kind) == (1, "order")
    assert (by_question["q3"].rank, by_question["q3"].kind) == (2, "documents")
    assert found.first_changed == 1


def test_a_shorter_list_is_a_change(tmp_path: Path) -> None:
    found = _compare(tmp_path, [_row("q1", ["a", "b"])], [_row("q1", ["a"])])
    assert [(c.rank, c.kind) for c in found.changed] == [(2, "documents")]


def test_only_the_depth_is_compared(tmp_path: Path) -> None:
    first, second = [_row("q1", ["a", "b", "c"])], [_row("q1", ["a", "b", "x"])]
    assert _compare(tmp_path, first, second, depth=2).changed == []
    assert len(_compare(tmp_path, first, second, depth=3).changed) == 1


def test_an_error_or_a_missing_row_is_not_compared(tmp_path: Path) -> None:
    first = [_row("q1", ["a"]), _row("q2", None), _row("q3", ["a"])]
    second = [_row("q1", ["a"]), _row("q2", ["a"]), _row("q4", ["a"])]
    found = _compare(tmp_path, first, second)
    # q2 failed once; q3 and q4 are in one run each.
    assert found.compared == 1 and found.missing == 3


def test_a_question_is_compared_per_role_and_variant(tmp_path: Path) -> None:
    first = [_row("q1", ["a"]), _row("q1", ["b"], "hr"), _row("q1", ["c"], variant="typo")]
    second = [_row("q1", ["a"]), _row("q1", ["x"], "hr"), _row("q1", ["c"], variant="typo")]
    found = _compare(tmp_path, first, second)
    assert found.compared == 3
    assert [(c.question, c.role, c.variant) for c in found.changed] == [("q1", "hr", "asked")]


def test_a_metric_that_moved_is_counted_apart_from_the_ranking(tmp_path: Path) -> None:
    def scored(documents: list[str], score: float) -> dict:
        return _row("q1", documents, metrics={"ndcg_at_10": {"score": score, "pass": True}})

    moved = _compare(tmp_path, [scored(["a", "b"], 1.0)], [scored(["b", "a"], 0.63)])
    assert moved.changed[0].moved == {"ndcg_at_10": pytest.approx(-0.37)} and moved.scores == 1
    still = _compare(tmp_path, [scored(["a", "b"], 1.0)], [scored(["a", "c"], 1.0)])
    assert len(still.changed) == 1 and still.changed[0].moved == {} and still.scores == 0


def test_an_export_is_compared_to_its_full_depth(tmp_path: Path) -> None:
    def export(path: Path, documents: list[str]) -> Path:
        result = {
            "testCase": {"metadata": {"id": "q1", "role": "exec", "mode": "retrieval"}},
            "response": {"output": {"ranked": [{"document": d} for d in documents]}},
            "gradingResult": {"componentResults": []},
        }
        path.write_text(json.dumps({"results": {"results": [result]}}), encoding="utf-8")
        return path

    same = [f"d{i}" for i in range(20)]
    a = stability.load(export(tmp_path / "a.json", [*same, "x"]))
    b = stability.load(export(tmp_path / "b.json", [*same, "y"]))
    assert stability.compare(a, b, 50).changed[0].rank == 21
    # Reduced rows keep ten documents, so a pair of them is never compared deeper.
    assert stability.compare(a, b, 10).changed == []


def test_old_results_can_be_compared(tmp_path: Path) -> None:
    hybrid = stability.load(RESULTS / "retrieval-hybrid.jsonl")
    keyword = stability.load(RESULTS / "retrieval-keyword.jsonl")
    assert stability.compare(hybrid, hybrid, 10).compared == 97
    assert stability.compare(hybrid, hybrid, 10).changed == []
    assert stability.compare(hybrid, keyword, 10).changed


def test_a_chat_file_holds_no_ranking(tmp_path: Path) -> None:
    with pytest.raises(SystemExit, match="no search rows"):
        stability.load(RESULTS / "ablation-v0.jsonl")


def test_the_report_names_the_counts_and_each_changed_question(tmp_path: Path) -> None:
    first = [_row("q1", ["a", "b"]), _row("q2", ["a"])]
    second = [_row("q1", ["b", "a"]), _row("q2", ["a"])]
    lines = stability.lines(_compare(tmp_path, first, second))
    assert lines[0] == (
        "Rankings compared to depth 10: 2 rows, 1 changed (1 only in order, 0 in which documents;"
        " the first result in 1; a metric moved in 0). 0 rows could not be compared."
    )
    assert lines[-1] == "| q1 | exec | asked | 1 | a | b |  |"
