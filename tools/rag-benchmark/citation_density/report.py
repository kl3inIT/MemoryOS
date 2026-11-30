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
from .grade import answer_sha

Row = dict[str, Any]


def load(answers: Iterable[Path], grades: Iterable[Path], cases_path: Path, adjust: Path | None = None) -> list[Row]:
    """Answers joined with their grade; ``adjust`` is a hand regrade that adds uncited facts the grader missed."""
    cases = {c["id"]: c for c in json.loads(cases_path.read_text(encoding="utf-8"))["cases"]}
    extra: dict[tuple[str, str, str, int], int] = {}
    wrong: dict[tuple[str, str, str, int], bool] = {}
    if adjust is not None:
        for item in json.loads(adjust.read_text(encoding="utf-8"))["rows"]:
            key = (item["variant"], item["case"], item["mode"], item["repeat"])
            # "uncited": facts the grader called cited that the hand check finds uncited; "cited": the reverse.
            extra[key] = len(item.get("uncited", [])) - len(item.get("cited", []))
            # "wrong": the hand check's verdict where it differs from the grader's.
            if item.get("wrong") is not None:
                wrong[key] = bool(item["wrong"])
    # Usable grades by key and the answer text they graded. Grades written before answer_sha existed (rounds 1
    # and 2) carry none and are matched by key alone, as they were then.
    graded: dict[tuple[str, str, str, int], list[tuple[str | None, Any]]] = defaultdict(list)
    for path in grades:
        for line in path.read_text(encoding="utf-8").splitlines():
            if line.strip():
                g = json.loads(line)
                if g.get("grade") is not None:
                    graded[(g["variant"], g["case"], g["mode"], g["repeat"])].append((g.get("answer_sha"), g["grade"]))
    rows = []
    for path in answers:
        for line in path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            row = json.loads(line)
            if row.get("answer") is None:
                continue
            sha = answer_sha(row["answer"])
            matching = [g for s, g in graded.get((row["variant"], row["case"], row["mode"], row["repeat"]), [])
                        if s is None or s == sha]
            row["grade"] = matching[-1] if matching else None
            row["uncovered_case"] = cases[row["case"]]["kind"] == "uncovered"
            measured = measure(row, cases[row["case"]])
            key = (row["variant"], row["case"], row["mode"], row["repeat"])
            if measured.get("grade") and key in extra:
                measured["m_uncited_facts_grader"] = measured["m_uncited_facts"]
                measured["m_uncited_facts"] += extra[key]
            if measured.get("grade") and key in wrong:
                measured["m_wrong_grader"] = measured["m_wrong"]
                measured["m_wrong"] = wrong[key]
            rows.append(measured)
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
        # Round-3 grades only: marks closing several facts, groups collected at the end, where tables are cited.
        if "shared" in grade:
            shared = [s for s in grade.get("shared") or [] if isinstance(s, dict)]
            row["m_shared_items"] = sum(1 for s in shared if s.get("where") == "list_item")
            row["m_shared_sentences"] = sum(1 for s in shared if s.get("where") in ("sentence", "paragraph"))
            row["m_collected"] = len(grade.get("collected") or [])
            tables = [t for t in grade.get("tables") or [] if isinstance(t, dict)]
            one = [t for t in tables if len(t.get("sources") or []) <= 1]
            row["m_tables"] = len(tables)
            row["m_tables_one_source_off_source_line"] = sum(1 for t in one if t.get("cited_by") not in ("source_line", "none"))
            row["m_tables_uncited"] = sum(1 for t in tables if t.get("cited_by") == "none")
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


def _one_inference(value: Callable[[list[Row]], float]) -> Callable[[list[Row]], float]:
    """Over rows answered in one inference: a re-asked row kept only its final inference's usage."""
    return lambda rows: value([r for r in rows if "extra_search" not in r])


METRICS: list[tuple[str, Callable[[list[Row]], float], int, bool]] = [
    # label, value over a set of rows, digits, needs a grade
    ("Answers", lambda rows: float(len(rows)), 0, False),
    ("Marks per answer", _mean("m_marks"), 2, False),
    ("Marks repeating the group before (count)", _total("m_repeats"), 0, False),
    ("Redundant marks (grader)", _total("m_redundant"), 0, True),
    ("Unsupported marks (grader)", _total("m_unsupported"), 0, True),
    ("Facts from documents with no citation (grader + rule-3 hand regrade)", _total("m_uncited_facts"), 0, True),
    ("Required facts left out (grader)", _total("m_left_out"), 0, True),
    ("Wrong answers (grader + hand check)", _total("m_wrong"), 0, True),
    ("Marks naming no evidence", _total("m_unknown"), 0, False),
    ("List items whose one mark closes several facts (grader)", _total("m_shared_items"), 0, True),
    ("Sentences or paragraphs whose one mark closes several facts (grader)", _total("m_shared_sentences"), 0, True),
    ("Groups of several sources collected at the end (grader)", _total("m_collected"), 0, True),
    ("One-source tables cited elsewhere than a source line (grader)", _total("m_tables_one_source_off_source_line"), 0, True),
    ("Tables with no citation (grader)", _total("m_tables_uncited"), 0, True),
    ("Input tokens per answer, one-inference rows", _one_inference(_mean("m_input_tokens")), 0, False),
    ("Output tokens per answer, one-inference rows", _one_inference(_mean("output_tokens")), 0, False),
    ("Seconds per answer (median), one-inference rows", _one_inference(_median("seconds")), 1, False),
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


def expected(cases_path: Path, repeats: int) -> set[tuple[str, str, int]]:
    """Every (case, mode, repeat) a full measurement of the cases file holds."""
    cases = json.loads(cases_path.read_text(encoding="utf-8"))["cases"]
    return {(c["id"], mode, repeat) for c in cases for mode in ("grounded", "standard") for repeat in range(1, repeats + 1)}


def report(rows: list[Row], variants: list[str], expected: set[tuple[str, str, int]] | None = None) -> str:
    parts = ["Totals over all repeats; in brackets, the lowest and highest value of one repeat.\n"]
    for split, title in (("tune", "Cases open to tuning"), ("heldout", "Held-out cases")):
        for mode in ("grounded", "standard"):
            parts.append(f"### {title}, {mode} mode\n\n{table(rows, split, mode, variants)}\n")
    if set(variants) == {"old", "new"}:
        parts.append("### Decision (no allowance)\n\n" + decision(rows, expected=expected) + "\n")
    parts.append("### Facts from documents with no citation, all cases\n\n" + uncited_overall(rows, variants) + "\n")
    parts.append("### Re-asked rows (final inference only)\n\n" + reasked(rows, variants) + "\n")
    parts.append("### Per case (sums over repeats)\n\n" + per_case(rows, variants) + "\n")
    return "\n".join(parts)


GATES = [("Facts from documents with no citation", "m_uncited_facts"), ("Unsupported marks", "m_unsupported"),
         ("Wrong answers", "m_wrong"), ("`UNCITED` refusals on covered questions", "m_uncited_refusal_covered")]


def decision(rows: list[Row], old: str = "old", new: str = "new", *,
             expected: set[tuple[str, str, int]] | None = None) -> str:
    """The rule (owner, rounds 2 and 3): in each mode over all cases, and separately on the held-out cases, none of
    the gates may be higher for the new prompt than for the old. No allowance.

    ``expected`` is every (case, mode, repeat) the measurement must hold. A gate is "undetermined", and so is the
    rule, when an expected answer of either prompt or its grade is missing, or a group is empty: missing data never
    reads as a pass.
    """
    for row in rows:
        row["m_uncited_refusal_covered"] = bool(row.get("m_uncited_refusal")) and not row["uncovered_case"]
    if expected is None:
        expected = {(r["case"], r["mode"], r["repeat"]) for r in rows}
    present = {(r["variant"], r["case"], r["mode"], r["repeat"]): r for r in rows}
    lines = ["| Group | Gate | Old | New | Holds |", "| --- | --- | --- | --- | --- |"]
    verdicts = []
    split_of = {r["case"]: r["split"] for r in rows}
    for scope, keep in (("all cases", lambda case: True), ("held-out cases", lambda case: split_of.get(case) == "heldout")):
        for mode in ("grounded", "standard"):
            wanted = [(c, m, n) for c, m, n in expected if m == mode and keep(c)]
            for label, key in GATES:
                graded = key != "m_uncited_refusal_covered"
                if mode == "standard" and not graded:
                    continue
                missing = [(v, *k) for k in wanted for v in (old, new)
                           if (v, *k) not in present or (graded and not present[(v, *k)].get("grade"))]
                o = sum(int(present[(old, *k)].get(key) or 0) for k in wanted if (old, *k) in present)
                n = sum(int(present[(new, *k)].get(key) or 0) for k in wanted if (new, *k) in present)
                if missing or not wanted:
                    verdict = f"undetermined ({len(missing)} answers or grades missing)" if wanted else "undetermined (no rows)"
                else:
                    verdict = "yes" if n <= o else "**no**"
                verdicts.append(verdict)
                lines.append(f"| {mode}, {scope} | {label} | {o} | {n} | {verdict} |")
    if not verdicts or any(v.startswith("undetermined") for v in verdicts):
        lines.append("\n**Decision rule undetermined: answers or grades are missing.**")
    else:
        lines.append(f"\n**Decision rule {'holds' if all(v == 'yes' for v in verdicts) else 'does not hold'}.**")
    return "\n".join(lines)


def uncited_overall(rows: list[Row], variants: list[str]) -> str:
    """The issue's "missing citations must not get worse", by mode over every case, grader alone and with the regrade."""
    lines = ["| Mode | " + " | ".join(f"{v} grader / with hand regrade" for v in variants) + " |",
             "| --- |" + " --- |" * len(variants)]
    for mode in ("grounded", "standard"):
        cells = []
        for variant in variants:
            graded = [r for r in rows if r["mode"] == mode and r["variant"] == variant and r.get("grade")]
            grader = sum(int(r.get("m_uncited_facts_grader", r.get("m_uncited_facts")) or 0) for r in graded)
            cells.append(f"{grader} / {sum(int(r.get('m_uncited_facts') or 0) for r in graded)}")
        lines.append(f"| {mode} | {' | '.join(cells)} |")
    return "\n".join(lines)


def reasked(rows: list[Row], variants: list[str]) -> str:
    """Rows answered after one more search cycle (``again``). Their token fields are the final inference's, as in
    rounds 1 and 2; rows re-asked since the review fix also keep each call's usage (``cycle_usage``). ``seconds`` is
    the re-ask's one or two calls. Every row of a listed case is re-asked, so its first try may have answered."""
    lines = ["| Mode | Prompt | Rows | Final inference input / output tokens (mean) | Both re-ask calls input / output tokens (mean, rows that kept them) | Seconds of the re-ask, one or two calls (median) | First try under tool_choice none: answered / output tokens / seconds (mean) |",
             "| --- | --- | --- | --- | --- | --- | --- |"]
    for mode in ("grounded", "standard"):
        for variant in variants:
            chosen = [r for r in rows if r["mode"] == mode and r["variant"] == variant and "extra_search" in r]
            if not chosen:
                continue
            first = [r.get("first_try") or {} for r in chosen]
            kept = [r for r in chosen if r.get("cycle_usage")]
            both = "-"
            if kept:
                both_in = statistics.fmean(sum(int(c.get(k) or 0) for c in r["cycle_usage"] for k in ("input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens")) for r in kept)
                both_out = statistics.fmean(sum(int(c.get("output_tokens") or 0) for c in r["cycle_usage"]) for r in kept)
                both = f"{both_in:.0f} / {both_out:.0f} ({len(kept)})"
            lines.append(f"| {mode} | {variant} | {len(chosen)} | {_mean('m_input_tokens')(chosen):.0f} / {_mean('output_tokens')(chosen):.0f} | {both} | "
                         f"{_median('seconds')(chosen):.1f} | {sum(1 for f in first if f.get('answered'))} / "
                         f"{statistics.fmean(float(f.get('output_tokens') or 0) for f in first):.0f} / "
                         f"{statistics.fmean(float(f.get('seconds') or 0) for f in first):.1f} |")
    counts = defaultdict(int)
    for r in rows:
        if "extra_search" in r:
            counts[r["case"]] += 1
    return "\n".join(lines) + "\n\nCases (re-asked rows): " + ", ".join(f"`{c}` ({n})" for c, n in sorted(counts.items())) + "."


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
