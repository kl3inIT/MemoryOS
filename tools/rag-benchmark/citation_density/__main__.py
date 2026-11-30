"""python -m citation_density {answer,again,grade,reuse,report,sample} — see README.md."""

from __future__ import annotations

import argparse
from pathlib import Path

from . import gateway, grade, report, reuse, run

SONNET = "claude-subscription/claude-sonnet-5-5"
GRADER = "codex-subscription/gpt-6-luna"


def _positive(value: str) -> int:
    number = int(value)
    if number < 1:
        raise argparse.ArgumentTypeError("must be at least 1")
    return number


def _variants(values: list[str]) -> dict[str, Path]:
    pairs = dict(value.split("=", 1) for value in values)
    return {name: Path(path) for name, path in pairs.items()}


def main() -> None:
    parser = argparse.ArgumentParser(prog="citation_density")
    sub = parser.add_subparsers(dest="command", required=True)

    answer = sub.add_parser("answer", help="ask the measured model every request of each variant")
    answer.add_argument("--variant", action="append", required=True, help="name=requests.json, e.g. old=requests-old.json")
    answer.add_argument("--out", type=Path, required=True)
    answer.add_argument("--repeats", type=int, default=3)
    answer.add_argument("--model", default=SONNET)
    answer.add_argument("--only", nargs="*", help="case ids")
    answer.add_argument("--tool-choice", default="none", choices=["none", "auto"])
    answer.add_argument("--ledger", type=Path, required=True)
    answer.add_argument("--cap", type=int, default=400, help="calls allowed for the model, counted in the ledger")

    retry = sub.add_parser("again", help="ask again, with tools allowed, the rows whose answer came back empty")
    retry.add_argument("--variant", action="append", required=True)
    retry.add_argument("--out", type=Path, required=True)
    retry.add_argument("--model", default=SONNET)
    retry.add_argument("--ledger", type=Path, required=True)
    retry.add_argument("--cap", type=int, default=400)
    retry.add_argument("--cases", nargs="*", help="ask every row of these cases again, answered or not")

    judge = sub.add_parser("grade", help="grade every answer blind with one grader")
    judge.add_argument("--answers", type=Path, nargs="+", required=True)
    judge.add_argument("--variant", action="append", required=True, help="name=requests.json (for the evidence)")
    judge.add_argument("--cases", type=Path, required=True)
    judge.add_argument("--out", type=Path, required=True)
    judge.add_argument("--model", default=GRADER)
    judge.add_argument("--wire", default="openai", choices=["openai", "anthropic"])
    judge.add_argument("--ledger", type=Path, required=True)
    judge.add_argument("--cap", type=int, default=400)
    judge.add_argument("--rubric", default="round3", choices=sorted(grade.RUBRICS))
    judge.add_argument("--per-call", type=_positive, default=1, help="answers graded in one call, in a seeded random order")

    reuse_cmd = sub.add_parser("reuse", help="copy an earlier round's answers of one prompt after checking them")
    reuse_cmd.add_argument("--answers", type=Path, required=True)
    reuse_cmd.add_argument("--ledger", type=Path, required=True, help="the earlier round's ledger")
    reuse_cmd.add_argument("--requests", type=Path, required=True, help="the earlier round's requests of the prompt")
    reuse_cmd.add_argument("--into-requests", type=Path, required=True, help="this round's requests of the same prompt")
    reuse_cmd.add_argument("--out", type=Path, required=True)
    reuse_cmd.add_argument("--variant", default="old")
    reuse_cmd.add_argument("--model", required=True)
    reuse_cmd.add_argument("--repeats", type=_positive, default=2)
    reuse_cmd.add_argument("--label", required=True, help="such as round2")

    tables = sub.add_parser("report", help="print the before-and-after tables")
    tables.add_argument("--answers", type=Path, nargs="+", required=True)
    tables.add_argument("--grades", type=Path, nargs="*", default=[])
    tables.add_argument("--cases", type=Path, required=True)
    tables.add_argument("--variants", nargs="+", default=["old", "new"])
    tables.add_argument("--adjust", type=Path, help="hand regrade adding uncited facts (hand-regrade.json)")
    tables.add_argument("--repeats", type=_positive, default=2, help="repeats the decision expects for every case and mode")

    hand = sub.add_parser("sample", help="print a seeded sample of graded rows for a hand check")
    hand.add_argument("--answers", type=Path, nargs="+", required=True)
    hand.add_argument("--grades", type=Path, nargs="+", required=True)
    hand.add_argument("--cases", type=Path, required=True)
    hand.add_argument("--count", type=int, default=12)

    args = parser.parse_args()
    if args.command in ("answer", "again", "grade"):
        ledger = gateway.Ledger(args.ledger, args.cap)
        with ledger.session():  # one process at a time on a ledger
            if args.command == "answer":
                written = run.run(_variants(args.variant), args.out, model=args.model, repeats=args.repeats,
                                  ledger=ledger, only=set(args.only or []) or None, tool_choice=args.tool_choice)
                print(f"{written} rows written to {args.out}")
            elif args.command == "again":
                changed = run.again(_variants(args.variant), args.out, model=args.model, ledger=ledger,
                                    cases=set(args.cases or []))
                print(f"{changed} rows asked again in {args.out}")
            else:
                written = grade.grade(args.answers, args.cases, _variants(args.variant), args.out, model=args.model,
                                      wire=args.wire, ledger=ledger, per_call=args.per_call, rubric=args.rubric)
                print(f"{written} usable grades written to {args.out}")
        reason = ledger.stopped()
        if reason:
            raise SystemExit(f"the run is stopped: {reason}")
    elif args.command == "reuse":
        copied = reuse.check_and_copy(source_answers=args.answers, source_ledger=args.ledger, source_requests=args.requests,
                                      target_requests=args.into_requests, out=args.out, variant=args.variant,
                                      model=args.model, repeats=args.repeats, label=args.label)
        print(f"{copied} rows reused into {args.out}")
    elif args.command == "report":
        print(report.report(report.load(args.answers, args.grades, args.cases, args.adjust), args.variants,
                            expected=report.expected(args.cases, args.repeats)))
    else:
        print(report.sample(report.load(args.answers, args.grades, args.cases), args.count))


if __name__ == "__main__":
    main()
