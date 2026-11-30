import hashlib
import json
import re
import sys
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "promptfoo"))

import build_config  # noqa: E402
import export_rows  # noqa: E402
import summary  # noqa: E402
import variants  # noqa: E402

QUESTIONS = [
    json.loads(line)
    for line in (ROOT / "corpus" / "questions.jsonl").read_text(encoding="utf-8").splitlines()
]
ACCENTED = [q for q in QUESTIONS if variants.accented(q["question"])]


def test_the_frozen_questions_are_not_edited() -> None:
    texts = "\n".join(f"{q['id']}|{q['question']}" for q in QUESTIONS)
    assert len(QUESTIONS) == 120
    assert (
        hashlib.sha256(texts.encode("utf-8")).hexdigest()
        == "86f8e230e91b6c824d64fe56fded20108327869d531c272fa450b21c89ddd2d4"
    )


def test_unaccented_drops_every_mark_and_keeps_case_figures_and_punctuation() -> None:
    assert (
        variants.unaccented("ĐHĐCĐ 2026 có duyệt Đợt 1, tỷ lệ 5% (đồng)?")
        == "DHDCD 2026 co duyet Dot 1, ty le 5% (dong)?"
    )
    # A decomposed question loses the same marks as a composed one.
    assert variants.unaccented(unicodedata.normalize("NFD", "Lợi nhuận")) == "Loi nhuan"


def test_a_question_typed_without_marks_has_no_variant() -> None:
    assert not variants.accented("tong tai san cuoi ky cua Savico la bao nhieu")
    assert variants.of("x", "tong tai san cuoi ky cua Savico la bao nhieu") == {}


def test_every_accented_question_has_both_variants() -> None:
    assert len(ACCENTED) == 92
    for question in ACCENTED:
        made = variants.of(question["id"], question["question"])
        assert set(made) == {"unaccented", "typo"}, question["id"]
        assert made["unaccented"].text == variants.unaccented(question["question"])
        assert not variants.accented(made["unaccented"].text)


def _kind(old: str, new: str) -> str | None:
    if len(new) == len(old) - 1 and any(old[:i] + old[i + 1 :] == new for i in range(len(old))):
        return "drop"
    if len(new) == len(old) + 1 and any(
        new[:i] + new[i + 1 :] == old and new[i] == new[i - 1] for i in range(1, len(new))
    ):
        return "repeat"
    swaps = (old[:i] + old[i + 1] + old[i] + old[i + 2 :] for i in range(len(old) - 1))
    return "swap" if old != new and new in swaps else None


def test_a_typo_is_one_edit_in_one_plain_word() -> None:
    kinds = set()
    for question in ACCENTED:
        typo = variants.of(question["id"], question["question"])["typo"]
        before, after = question["question"].split(" "), typo.text.split(" ")
        assert len(before) == len(after), question["id"]
        changed = [(a, b) for a, b in zip(before, after, strict=True) if a != b]
        assert len(changed) == 1, question["id"]
        old, new = (w.strip(".,?!;:()") for w in changed[0])
        # Never a figure, a code or an abbreviation: those hold digits, capitals or no vowel.
        assert old.isalpha() and old == old.lower() and len(old) >= 3, (question["id"], old)
        assert re.search("[aeiouy]", variants.unaccented(old)), (question["id"], old)
        assert new[0] == old[0], (question["id"], old, new)
        kind = _kind(old, new)
        assert kind, (question["id"], old, new)
        assert typo.change == f"{kind}: {old} → {new}"
        kinds.add(kind)
    assert kinds == {"drop", "swap", "repeat"}


def test_the_variants_are_the_same_on_every_machine() -> None:
    text = "\n".join(
        f"{q['id']}|{name}|{v.text}"
        for q in ACCENTED
        for name, v in sorted(variants.of(q["id"], q["question"]).items())
    )
    assert (
        hashlib.sha256(text.encode("utf-8")).hexdigest()
        == "b58afbe48391f17232a916fda0e8b756c92b33099d9b3eb6f91adc4143f9d5ee"
    )


def test_retrieval_tests_add_variants_only_when_asked() -> None:
    plain = build_config.retrieval_tests(None)
    assert len(plain) == 120
    assert {t["metadata"]["variant"] for t in plain} == {"asked"}
    both = build_config.retrieval_tests(None, typing=True)
    assert len(both) == 120 + 2 * 92
    assert [t for t in both if t["metadata"]["variant"] == "asked"] == plain


def test_a_variant_row_keeps_its_question_id_gold_and_quotes() -> None:
    tests = build_config.retrieval_tests({"finance-009"}, typing=True)
    by_variant = {t["metadata"]["variant"]: t for t in tests}
    asked, folded = by_variant["asked"], by_variant["unaccented"]
    assert set(by_variant) == {"asked", "unaccented", "typo"}
    assert folded["metadata"]["id"] == folded["vars"]["id"] == "finance-009"
    assert folded["vars"]["question"] == variants.unaccented(asked["vars"]["question"])
    assert folded["metadata"]["change"] == "every diacritic dropped"
    assert folded["vars"]["gold"] == asked["vars"]["gold"]
    assert folded["vars"]["quotes"] == asked["vars"]["quotes"]
    # How a question is typed cannot change what the index holds, so extraction is not scored again.
    metrics = [a["metric"] for a in folded["assert"]]
    assert "extraction_coverage" not in metrics and "ndcg_at_10" in metrics


def _result(question: str, variant: str | None, score: float) -> dict:
    metadata = {"id": question, "role": "exec", "mode": "retrieval"}
    if variant:
        metadata["variant"] = variant
    return {
        "testCase": {"metadata": metadata},
        "response": {"output": {"ranked": [{"document": "a", "sections": []}]}},
        "gradingResult": {
            "componentResults": [
                {"assertion": {"metric": "recall_at_10"}, "score": score, "pass": True}
            ]
        },
        "success": True,
    }


def _export(path: Path, results: list[dict]) -> Path:
    path.write_text(json.dumps({"results": {"results": results}}), encoding="utf-8")
    return path


def test_rows_of_one_question_are_kept_apart_by_variant(tmp_path: Path) -> None:
    path = _export(
        tmp_path / "run.json",
        [_result("q1", None, 1.0), _result("q1", "unaccented", 0.0), _result("q1", "typo", 0.5)],
    )
    rows = export_rows.merge([export_rows.rows(path)])
    assert [r["variant"] for r in rows] == ["asked", "unaccented", "typo"]
    loaded = summary.merged([summary.load(path, {})])
    assert [r["variant"] for r in loaded] == ["asked", "unaccented", "typo"]


def test_a_variant_is_compared_with_its_own_question(tmp_path: Path) -> None:
    path = _export(
        tmp_path / "run.json",
        [
            _result("q1", "asked", 1.0),
            _result("q2", "asked", 1.0),
            _result("q3", "asked", 0.0),
            _result("q1", "unaccented", 0.0),
            _result("q2", "unaccented", 1.0),
        ],
    )
    lines = summary.typing_tables(summary.load(path, {}), [])
    assert lines[0] == "Typed `unaccented`, minus the same question as asked:"
    # q1 falls from 1 to 0, q2 is equal; q3 has no variant and takes no part.
    assert any(line.startswith("| recall_at_10 | -50.0% [") and "(n=2)" in line for line in lines)


def test_a_plain_run_prints_no_typing_table(tmp_path: Path) -> None:
    path = _export(tmp_path / "run.json", [_result("q1", None, 1.0)])
    assert summary.typing_tables(summary.load(path, {}), []) == []


def test_paired_runs_compare_the_same_variant() -> None:
    def row(variant: str, score: float) -> dict:
        return {"id": "q1", "role": "exec", "variant": variant, "scores": {"recall": score}}

    lines = summary.paired(
        [row("asked", 1.0), row("typo", 0.0)], [row("asked", 0.0), row("typo", 0.0)]
    )
    # (1 - 0) for the asked rows and (0 - 0) for the typo rows.
    assert lines[2].startswith("| recall | 50.0% [")
