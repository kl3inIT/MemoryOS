"""Tables of the measurement: each number by mode and prompt, with its spread over repeats, held-out cases apart."""

from __future__ import annotations

import json
import random
import statistics
from collections import defaultdict
from collections.abc import Callable, Iterable
from pathlib import Path
from typing import Any

from . import marks

Row = dict[str, Any]


def load(answers: Iterable[Path], grades: Iterable[Path], cases_path: Path) -> list[Row]:
    cases = {c["id"]: c for c in json.loads(cases_path.read_text(encoding="utf-8"))["cases"]}
    graded: dict[tuple[str, str, str, int], Any] = {}
    for path in grades:
        for line in path.read_text(encoding="utf-8").splitlines():
            if line.strip():
                g = json.loads(line)
                graded[(g["variant"], g["case"], g["mode"], g["repeat"])] = g.get("grade")
    rows = []
    for path in answers:
        for line in path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            row = json.loads(line)
            if row.get("answer") is None:
                continue
            row["grade"] = graded.get((row["variant"], row["case"], row["mode"], row["repeat"]))
            row["uncovered_case"] = cases[row["case"]]["kind"] == "uncovered"
            rows.append(measure(row, cases[row["case"]]))
    return rows


def measure(row: Row, case: dict[str, Any]) -> Row:
    text = row["answer"]
    found = marks.marks(text)
    row["m_marks"] = len(found)
    # Input as the model read it: uncached, written to and read from the provider's prompt cache.
    row["m_input_tokens"] = sum(int(row.get(k) or 0) for k in ("input_tokens", "cache_read_tokens", "cache_creation_tokens"))
    row["m_repeats"] = marks.repeats_of_previous(text)
    row["m_unknown"] = sum(1 for n in found if not 1 <= n <= row["sources"])
    row["m_uncited_refusal"] = row["mode"] == "grounded" and marks.uncited(text, row["sources"])
    grade = row.get("grade")
    if grade:
        verdicts = [m.get("verdict") for m in grade.get("marks", [])]
        row["m_redundant"] = verdicts.count("redundant")
        row["m_unsupported"] = verdicts.count("unsupported")
        facts = grade.get("facts", [])
        row["m_uncited_facts"] = (sum(1 for f in facts if f.get("stated") and not f.get("cited"))
                                  + sum(1 for f in grade.get("other_document_facts", []) if not f.get("cited")))
        required = {f["id"] for f in case["labels"]["facts"] if not f.get("optional")}
        row["m_left_out"] = sum(1 for f in facts if f.get("id") in required and not f.get("stated"))
        row["m_wrong"] = bool(grade.get("wrong"))
        row["m_names_gap"] = grade.get("names_gap")
    return row


def _spread(rows: list[Row], value: Callable[[list[Row]], float], digits: int = 1) -> str:
    by_repeat: dict[int, list[Row]] = defaultdict(list)
    for row in rows:
        by_repeat[row["repeat"]].append(row)
    if not rows:
        return "-"
    overall = value(rows)
    per = [value(group) for _, group in sorted(by_repeat.items())]
    fmt = f"{{:.{digits}f}}"
    if len(per) < 2:
        return fmt.format(overall)
    return f"{fmt.format(overall)} ({fmt.format(min(per))}–{fmt.format(max(per))})"


def _total(key: str) -> Callable[[list[Row]], float]:
    return lambda rows: float(sum(int(r.get(key) or 0) for r in rows))


def _mean(key: str) -> Callable[[list[Row]], float]:
    return lambda rows: statistics.fmean(float(r.get(key) or 0) for r in rows) if rows else 0.0


def _median(key: str) -> Callable[[list[Row]], float]:
    return lambda rows: statistics.median(float(r.get(key) or 0) for r in rows) if rows else 0.0


METRICS: list[tuple[str, Callable[[list[Row]], float], int, bool]] = [
    # label, value over a set of rows, digits, needs a grade
    ("Answers", lambda rows: float(len(rows)), 0, False),
    ("Marks per answer", _mean("m_marks"), 2, False),
    ("Marks repeating the group before (count)", _total("m_repeats"), 0, False),
    ("Redundant marks (grader)", _total("m_redundant"), 0, True),
    ("Unsupported marks (grader)", _total("m_unsupported"), 0, True),
    ("Facts from documents with no citation (grader)", _total("m_uncited_facts"), 0, True),
    ("Required facts left out (grader)", _total("m_left_out"), 0, True),
    ("Wrong answers (grader)", _total("m_wrong"), 0, True),
    ("Marks naming no evidence", _total("m_unknown"), 0, False),
    ("Input tokens per answer", _mean("m_input_tokens"), 0, False),
    ("Output tokens per answer", _mean("output_tokens"), 0, False),
    ("Seconds per answer (median)", _median("seconds"), 1, False),
]


def table(rows: list[Row], split: str, mode: str, variants: list[str]) -> str:
    chosen = [r for r in rows if r["split"] == split and r["mode"] == mode]
    lines = [f"| Measure | {' | '.join(variants)} |", "| --- |" + " --- |" * len(variants)]
    for label, value, digits, graded in METRICS:
        cells = []
        for variant in variants:
            subset = [r for r in chosen if r["variant"] == variant and (not graded or r.get("grade"))]
            cells.append(_spread(subset, value, digits))
        lines.append(f"| {label} | {' | '.join(cells)} |")
    if mode == "grounded":
        for label, uncovered in (("`UNCITED` refusals on covered questions", False),
                                 ("`UNCITED` on uncovered questions (expected)", True)):
            cells = [_spread([r for r in chosen if r["variant"] == v and r["uncovered_case"] == uncovered],
                             _total("m_uncited_refusal"), 0) for v in variants]
            lines.append(f"| {label} | {' | '.join(cells)} |")
    ungraded = sum(1 for r in chosen if not r.get("grade"))
    if ungraded:
        lines.append(f"\n{ungraded} answers have no usable grade and are left out of the grader's rows.")
    return "\n".join(lines)


def per_case(rows: list[Row], variants: list[str]) -> str:
    lines = ["| Case | Mode | " + " | ".join(f"{v} marks / redundant / unsupported / uncited / wrong" for v in variants) + " |",
             "| --- | --- |" + " --- |" * len(variants)]
    keys = sorted({(r["split"], r["case"], r["mode"]) for r in rows})
    for split, case, mode in keys:
        cells = []
        for variant in variants:
            subset = [r for r in rows if (r["case"], r["mode"], r["variant"]) == (case, mode, variant)]
            g = [r for r in subset if r.get("grade")]
            cells.append(" / ".join([
                f"{sum(r['m_marks'] for r in subset)}", f"{sum(r.get('m_redundant', 0) for r in g)}",
                f"{sum(r.get('m_unsupported', 0) for r in g)}", f"{sum(r.get('m_uncited_facts', 0) for r in g)}",
                f"{sum(1 for r in g if r.get('m_wrong'))}"]))
        lines.append(f"| {case}{' (held out)' if split == 'heldout' else ''} | {mode} | {' | '.join(cells)} |")
    return "\n".join(lines)


def report(rows: list[Row], variants: list[str]) -> str:
    parts = ["Totals over all repeats; in brackets, the lowest and highest value of one repeat.\n"]
    for split, title in (("tune", "Cases the new prompt was written against"), ("heldout", "Held-out cases")):
        for mode in ("grounded", "standard"):
            parts.append(f"### {title}, {mode} mode\n\n{table(rows, split, mode, variants)}\n")
    parts.append("### Per case (sums over repeats)\n\n" + per_case(rows, variants) + "\n")
    return "\n".join(parts)


def sample(rows: list[Row], count: int, seed: int = 7) -> str:
    """Rows for a hand check, the variant hidden behind the row's position."""
    graded = sorted((r for r in rows if r.get("grade")), key=lambda r: (r["case"], r["mode"], r["variant"], r["repeat"]))
    picked = random.Random(seed).sample(graded, min(count, len(graded)))
    out = []
    for index, row in enumerate(picked, 1):
        tagged, _ = marks.annotate(row["answer"])
        verdicts = "\n".join(f"- {m['id']}: {m.get('verdict')} ({m.get('why', '')})" for m in row["grade"].get("marks", []))
        facts = ", ".join(f"{f['id']} stated={f.get('stated')} cited={f.get('cited')}" for f in row["grade"].get("facts", []))
        out.append(f"## Sample {index}: {row['case']}, {row['mode']}\n\n```text\n{tagged}\n```\n\nGrader:\n{verdicts or '- (no marks)'}\n\n"
                   f"Facts: {facts or '(none)'}; other facts: {row['grade'].get('other_document_facts')}; "
                   f"wrong={row['grade'].get('wrong')} {row['grade'].get('wrong_why', '')}\n\nHand check: \n")
    return "\n".join(out)
