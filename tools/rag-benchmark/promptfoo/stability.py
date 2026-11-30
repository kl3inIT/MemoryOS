"""Compares the rankings of two runs of the same configuration, question by question.

    python promptfoo/stability.py first.json second.json [--depth 50]

Each run is a promptfoo export, or the rows `export_rows.py` reduced it to, which keep the first ten
documents. A change between two runs of one build on one index is noise of the search itself, so it bounds
what a difference between two builds can mean.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import NamedTuple

sys.path.insert(0, str(Path(__file__).resolve().parent))

import export_rows  # noqa: E402

ROW_DEPTH = 10
# The metrics a ranking decides; extraction and leakage are not among them.
METRICS = (
    "recall_at_10",
    "recall_at_50",
    "ndcg_at_10",
    "mrr_at_10",
    "passage_recall_at_10",
    "tempting_first",
)

Key = tuple[str, str, str]


class Ranking(NamedTuple):
    """One row's documents in order, to the depth its file keeps; None when the row ended in an error."""

    documents: list[str] | None
    depth: int | None
    metrics: dict[str, float]


class Change(NamedTuple):
    question: str
    role: str
    variant: str
    rank: int
    kind: str
    first: str
    second: str
    moved: dict[str, float]


class Comparison(NamedTuple):
    depth: int
    compared: int
    missing: int
    changed: list[Change]

    @property
    def first_changed(self) -> int:
        return sum(c.rank == 1 for c in self.changed)

    @property
    def scores(self) -> int:
        return sum(bool(c.moved) for c in self.changed)


def load(path: Path) -> dict[Key, Ranking]:
    """The search rows of a file by question, role and variant."""
    if path.suffix == ".jsonl":
        rows = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line]
        depth, documents = ROW_DEPTH, [r["top10"] for r in rows]
    else:
        rows, depth = export_rows.rows(path), None
        results = json.loads(path.read_text(encoding="utf-8"))["results"]["results"]
        outputs = [(r.get("response") or {}).get("output") for r in results]
        documents = [
            [d["document"] for d in (o.get("ranked") or [])] if isinstance(o, dict) else []
            for o in outputs
        ]
    found = {
        (row["id"], row["role"], row.get("variant") or "asked"): Ranking(
            None if export_rows.failed(row) else listed,
            depth,
            {m: row["metrics"][m]["score"] for m in METRICS if m in row["metrics"]},
        )
        for row, listed in zip(rows, documents, strict=True)
        if row["mode"] in ("retrieval", "access")
    }
    if not found:
        raise SystemExit(f"{path.name}: no search rows to compare")
    return found


def compare(first: dict[Key, Ranking], second: dict[Key, Ranking], depth: int) -> Comparison:
    """The rows both runs completed whose documents differ within the depth both files keep."""
    kept = [r.depth for r in (*first.values(), *second.values()) if r.depth is not None]
    depth = min([depth, *kept])
    changed, compared = [], 0
    keys = first.keys() | second.keys()
    for key in sorted(keys):
        a, b = first.get(key), second.get(key)
        if a is None or b is None or a.documents is None or b.documents is None:
            continue
        compared += 1
        one, two = a.documents[:depth], b.documents[:depth]
        if one == two:
            continue
        length = max(len(one), len(two))
        pairs = zip(one + [""] * (length - len(one)), two + [""] * (length - len(two)), strict=True)
        rank, (was, now) = next((i, p) for i, p in enumerate(pairs, 1) if p[0] != p[1])
        moved = {
            m: round(b.metrics[m] - a.metrics[m], 4)
            for m in a.metrics
            if m in b.metrics and b.metrics[m] != a.metrics[m]
        }
        kind = "order" if sorted(one) == sorted(two) else "documents"
        changed.append(Change(*key, rank, kind, was, now, moved))
    return Comparison(depth, compared, len(keys) - compared, changed)


def headline(found: Comparison) -> str:
    order = sum(c.kind == "order" for c in found.changed)
    return (
        f"Rankings compared to depth {found.depth}: {found.compared} rows, {len(found.changed)} changed"
        f" ({order} only in order, {len(found.changed) - order} in which documents; the first result in"
        f" {found.first_changed}; a metric moved in {found.scores}). {found.missing} rows could not be"
        " compared."
    )


def lines(found: Comparison) -> list[str]:
    """The counts, then every changed row with where its two rankings part."""
    out = [headline(found)]
    if found.changed:
        out += [
            "",
            "| Question | Role | Typed | First difference at rank | First run | Second run | Metrics moved |",
            "| --- | --- | --- | --- | --- | --- | --- |",
        ]
    for c in found.changed:
        moved = ", ".join(f"{m} {delta:+.3f}" for m, delta in c.moved.items())
        out.append(
            f"| {c.question} | {c.role} | {c.variant} | {c.rank} | {c.first or '–'} |"
            f" {c.second or '–'} | {moved} |"
        )
    return out


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("first", type=Path)
    parser.add_argument("second", type=Path)
    parser.add_argument("--depth", type=int, default=10, help="documents compared (default 10)")
    args = parser.parse_args()
    print("\n".join(lines(compare(load(args.first), load(args.second), args.depth))))


if __name__ == "__main__":
    # Question ids are ASCII, but a title on a row may not be: a Windows console would fail on it.
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    main()
