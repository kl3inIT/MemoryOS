"""Builds the one-page Markdown report of the search benchmark from result files.

    python report/search_report.py [results/<run>.jsonl | run.json ...] [--baseline FILE]
        [--pair FIRST SECOND] [--out report.md]

Without files it reads every search run in `results/`. A file is the rows `export_rows.py` writes or a
promptfoo export; what a run is (label, date, API build, corpus) comes from `results/runs.json`, and a file it
does not name is reported as not recorded. A part nobody measured in the given files is said to be missing,
never drawn empty. Only the Python standard library is used.
"""

from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Iterable
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "promptfoo"))
sys.path.insert(0, str(ROOT / "report"))

import compare  # noqa: E402
import export_rows  # noqa: E402
import search_time  # noqa: E402
import stability  # noqa: E402

from memoryos_bench.provision import fingerprint  # noqa: E402

RESULTS = ROOT / "results"
SEARCH_MODES = {"retrieval", "access", "speed"}
ROLES = ["exec", "finance", "legal", "governance", "ir", "hr", "outsider"]
RANKING = compare.RANKING | {"tempting_first": "Tempting first (lower is better)"}
CHAT = {
    "pass_all": "Rows passing every check",
    "leakage": "Without leakage",
    "correctness": "Correctness",
    "faithfulness": "Faithfulness",
    "context_recall": "Context recall",
}
LIMITS = """\
- One corpus (61 documents of two listed companies, in Vietnamese) and 120 frozen questions; not other companies' data.
- A difference whose interval includes zero is not a measured difference; several metrics are compared without a
  correction, so a result close to zero is described, not claimed.
- Ranking is the search as `exec` without the query rewrite. It is not what Chat searches for, and says nothing of the
  answer. Recall@50 is left out: a depth of 50 holds nearly the whole corpus.
- Runs on different dates can differ by embedding model, floor, index rebuild and corpus reading; a rebuild alone moves
  rankings. Only runs of one session against one index compare builds.
- Typing variants are one light slip per question, often in a common word, and only for the 92 questions asked with
  diacritics.
- A zero leakage covers these seven roles through `POST /api/search` without filters, and is read beside their recall:
  a search that answers nothing leaks nothing. Counts past depth 50 are not checked. It is not proof of access control.
- Search time is the client's view on a shared server: proxy and TLS handshake included, other staging traffic unknown.
  It is not a load test, and a failed call has no time.
- Stability is two runs of one build on one index; runs within ten minutes reuse the question's vector, so the embedding
  model's own variation is then not in it.
- The method, every definition and the full list of limits: `tools/rag-benchmark/METHOD.md`."""


def load(path: Path) -> list[dict]:
    """The rows of a result file or of a promptfoo export."""
    return compare.read_jsonl(path) if path.suffix == ".jsonl" else export_rows.rows(path)


def search_files(folder: Path) -> list[Path]:
    """The result files of a folder that hold search rows."""
    return [
        path
        for path in sorted(folder.glob("*.jsonl"))
        if any(r["mode"] in SEARCH_MODES for r in load(path))
    ]


def percent(value: compare.Rate, n: int | None = None) -> str:
    point, low, high = value
    if point is None:
        return "–"
    shown = f"{point * 100:.1f}% [{low * 100:.1f}, {high * 100:.1f}]"
    return shown if n is None else f"{shown} ({n})"


def difference(value: compare.Rate) -> str:
    """Points with the interval; bold when the interval excludes zero."""
    point, low, high = value
    if point is None:
        return "–"
    shown = f"{point * 100:+.1f} [{low * 100:+.1f}, {high * 100:+.1f}]"
    return f"**{shown}**" if low > 0 or high < 0 else shown


def table(header: Iterable[str], rows: Iterable[Iterable[object]]) -> list[str]:
    head = list(header)
    lines = [head, ["---"] * len(head), *(list(map(str, r)) for r in rows)]
    return ["| " + " | ".join(line) + " |" for line in lines]


def done(rows: Iterable[dict], mode: str, variant: str | None = "asked") -> list[dict]:
    """The rows of one mode that were completed, of one way of typing or of all."""
    return [
        r
        for r in rows
        if r["mode"] == mode
        and not export_rows.failed(r)
        and variant in (None, r.get("variant") or "asked")
    ]


def scored(rows: list[dict], metric: str) -> int:
    return sum(compare.score(r, metric) is not None for r in rows)


def runs_section(runs: dict[str, list[dict]], files: list[Path], record: dict) -> list[str]:
    known = {run["file"]: run for run in record["runs"]}
    lines = []
    for path, rows in zip(files, runs.values(), strict=True):
        run = known.get(path.name)
        corpus = run and run.get("corpusFingerprint", record["corpusFingerprint"])
        lines.append(
            [path.stem]
            + ([run["label"], run["date"], run["api"]] if run else ["not recorded"] * 3)
            + [f"`{corpus[:12]}`" if corpus else "not recorded"]
            + [len(rows), sum(export_rows.failed(r) for r in rows)]
        )
    header = ["Run", "What", "Date", "API build", "Corpus", "Rows", "Rows in error"]
    return ["## Runs", "", *table(header, lines)]


def ranking_section(runs: dict[str, list[dict]]) -> list[str]:
    lines = []
    for name, rows in runs.items():
        asked = [r for r in done(rows, "retrieval") if r["metrics"]]
        if not scored(asked, "recall_at_10"):
            continue
        cells = [percent(compare.rate(asked, m)) for m in compare.RANKING]
        tempting = percent(compare.rate(asked, "tempting_first"), scored(asked, "tempting_first"))
        lines.append([name, scored(asked, "recall_at_10"), *cells, tempting])
    if not lines:
        return []
    header = ["Run", "Questions", *compare.RANKING.values(), "Tempting first (lower is better)"]
    return ["## Ranking", "", "As `exec`, without the query rewrite.", "", *table(header, lines)]


def baseline_section(runs: dict[str, list[dict]], baseline: str | None) -> list[str]:
    if baseline is None:
        return []
    against = done(runs[baseline], "retrieval")
    lines = []
    for name, rows in runs.items():
        asked = done(rows, "retrieval")
        if name == baseline or not asked:
            continue
        pairs = {m: compare.paired(asked, against, m) for m in RANKING}
        lines.append([name, pairs["recall_at_10"][1], *(difference(d) for d, _ in pairs.values())])
    if not lines:
        return []
    return [
        f"## Difference from `{baseline}`",
        "",
        "Points, paired on the same questions; bold when the interval excludes zero.",
        "",
        *table(["Run", "Questions", *RANKING.values()], lines),
    ]


def typing_section(runs: dict[str, list[dict]]) -> list[str]:
    lines = []
    for name, rows in runs.items():
        searched = done(rows, "retrieval", variant=None)
        asked = [r for r in searched if (r.get("variant") or "asked") == "asked"]
        for variant in sorted({r.get("variant") or "asked" for r in searched} - {"asked"}):
            typed = [r for r in searched if r.get("variant") == variant]
            pairs = {m: compare.paired(typed, asked, m) for m in RANKING}
            lines.append(
                [name, variant, pairs["recall_at_10"][1]]
                + [difference(d) for d, _ in pairs.values()]
            )
    if not lines:
        return []
    return [
        "## Typed another way",
        "",
        "Points, the variant minus the same question as asked in the same run; bold when the interval excludes zero.",
        "",
        *table(["Run", "Typed", "Questions", *RANKING.values()], lines),
    ]


def access_section(runs: dict[str, list[dict]]) -> list[str]:
    lines, leaks, shown, searches = [], [], 0, 0
    for name, rows in runs.items():
        for role in ROLES:
            asked = [r for r in rows if r["mode"] == "access" and r["role"] == role]
            if not asked:
                continue
            whole = done(asked, "access")
            leakage = {id(r): int(compare.score(r, "search_leakage") or 0) for r in whole}
            leaking = [r for r in whole if leakage[id(r)]]
            shown, searches = shown + sum(leakage.values()), searches + len(whole)
            checked = sum(r["search"]["complete"] and not r["search"]["denied"] for r in whole)
            recall = percent(compare.rate(whole, "recall_at_10"), scored(whole, "recall_at_10"))
            lines.append(
                [name, role, len(whole), sum(leakage.values()), len(leaking)]
                + [f"{checked} of {len(whole)}", sum(r["search"]["denied"] for r in whole)]
                + [len(asked) - len(whole), recall]
            )
            leaks += [
                f"- `{name}`, {role}, {r['id']}: {leakage[id(r)]}"
                f" ({r['metrics']['search_leakage']['reason']})"
                for r in leaking
            ]
    if not lines:
        return []
    header = ["Run", "Role", "Searches", "Forbidden documents shown", "Searches with one"]
    header += ["Counts checked", "Denied", "Errors", "Recall@10 of what it may read"]
    return [
        "## Access by role",
        "",
        f"**{shown} forbidden document{'s' * (shown != 1)} shown in {searches} search{'es' * (searches != 1)}**"
        " (target 0). A zero is read beside the role's recall.",
        "",
        *table(header, lines),
        *([""] + leaks if leaks else []),
    ]


def time_section(runs: dict[str, list[dict]]) -> list[str]:
    # Over all the given runs at once: a run made just after another one found its vectors kept.
    first, repeat = map(set, search_time.split([r for rows in runs.values() for r in rows]))
    lines = []
    for name, rows in runs.items():
        timed = search_time.calls(rows)
        configured = sorted({str(r["concurrency"]) for r in rows if r.get("concurrency")})
        for label, kind in (("first (question embedded)", first), ("repeat (kept vector)", repeat)):
            of_kind = [c for c in timed if c in kind]
            if not of_kind:
                continue
            t = search_time.times(of_kind)
            lines.append(
                [name, label, t["n"], *(search_time.seconds(t[p]) for p in ("p50", "p95"))]
                + [f"{t['max']:.3f} s", ", ".join(configured) or "not recorded"]
                + [search_time.in_flight(timed)]
            )
    if not lines:
        return []
    header = ["Run", "Search call", "Calls", "p50", "p95", "Max"]
    header += ["Concurrency configured", "Most calls in flight"]
    return [
        "## Search time",
        "",
        "One `POST /api/search`; nearest-rank percentiles.",
        "",
        *table(header, lines),
    ]


def reused(first: list[dict], second: list[dict]) -> str:
    """How many of the second run's questions found a vector the first run had embedded."""
    later = {(c.question, c.role, c.variant): c for c in reversed(search_time.calls(second))}
    if not later or not search_time.calls(first):
        return (
            "The start times were not recorded, so whether the second run reused vectors is unknown"
        )
    kept = set(search_time.split([*first, *second])[1])
    return f"{sum(c in kept for c in later.values())} of {len(later)}"


def stability_section(pairs: Iterable[tuple[Path, Path]]) -> list[str]:
    lines = []
    for a, b in pairs:
        found = stability.compare(stability.load(a), stability.load(b), stability.ROW_DEPTH)
        note = reused(load(a), load(b))
        if note[0].isdigit():
            note += f" questions of `{b.stem}` reused a vector of `{a.stem}`"
        lines.append(f"- `{a.stem}` and `{b.stem}`: {stability.headline(found)} {note}.")
    return ["## Stability", "", *lines] if lines else []


def chat_section(runs: dict[str, list[dict]]) -> list[str]:
    lines = []
    for name, rows in runs.items():
        chat = [r for r in rows if r["mode"] not in SEARCH_MODES]
        if chat:
            lines.append([name, len(chat), *(percent(compare.rate(chat, m)) for m in CHAT)])
    return ["## Chat runs", "", *table(["Run", "Rows", *CHAT.values()], lines)] if lines else []


def build(
    files: list[Path],
    baseline: Path | None = None,
    pairs: Iterable[tuple[Path, Path]] = (),
    runs_json: Path = RESULTS / "runs.json",
) -> list[str]:
    runs = {path.stem: load(path) for path in files}
    if len(runs) < len(files):
        names = [path.stem for path in files]
        twice = next(name for name in names if names.count(name) > 1)
        raise SystemExit(f"two files are named {twice}: the report tells runs apart by file name")
    if baseline is not None and baseline.stem not in runs:
        raise SystemExit(f"--baseline {baseline.stem} is not one of the given files")
    record = json.loads(runs_json.read_text(encoding="utf-8"))
    corpus = ROOT / "corpus"
    here = fingerprint(
        *(
            json.loads((corpus / f"{name}.json").read_text(encoding="utf-8"))
            for name in ("manifest", "layout")
        )
    )
    recorded = record["corpusFingerprint"]
    same = (
        "the same as this checkout"
        if recorded == here
        else f"DIFFERENT from this checkout (`{here}`): the runs are not comparable with it"
    )
    parts = {
        "typing variants": typing_section(runs),
        "access by role": access_section(runs),
        "search time": time_section(runs),
        "stability (no `--pair`)": stability_section(pairs),
    }
    sections = [
        runs_section(runs, files, record),
        ranking_section(runs),
        baseline_section(runs, baseline and baseline.stem),
        *parts.values(),
        chat_section(runs),
    ]
    missing = [name for name, lines in parts.items() if not lines]
    out = [
        "# Search benchmark report",
        "",
        f"- Corpus fingerprint recorded with the runs: `{recorded}`, {same}.",
        f"- Question set: {record['questionSet']}.",
        "- Intervals are 95% bootstrap intervals over questions (10,000 resamples, seed 230).",
    ]
    if missing:
        out += ["", f"Not measured in these files: {'; '.join(missing)}."]
    for lines in sections:
        out += ["", *lines] if lines else []
    return out + ["", "## What these numbers do not say", "", *LIMITS.splitlines()]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("files", type=Path, nargs="*", help="default: the search runs in results/")
    parser.add_argument("--baseline", type=Path, help="the run the others are compared with")
    parser.add_argument(
        "--pair",
        type=Path,
        nargs=2,
        action="append",
        default=[],
        metavar=("FIRST", "SECOND"),
        help="two runs of one configuration, for stability; may be given more than once",
    )
    parser.add_argument("--runs-json", type=Path, default=RESULTS / "runs.json")
    parser.add_argument("--out", type=Path, help="default: the console")
    args = parser.parse_args()
    report = build(
        args.files or search_files(RESULTS),
        args.baseline,
        [tuple(pair) for pair in args.pair],
        args.runs_json,
    )
    text = "\n".join(report) + "\n"
    if args.out:
        args.out.write_text(text, encoding="utf-8")
        print(f"{len(report)} lines into {args.out}")
    else:
        # A label can hold Vietnamese; a Windows console would fail on it.
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        print(text, end="")


if __name__ == "__main__":
    main()
