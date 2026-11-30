"""Builds the promptfoo eval from the frozen question set: who asks each question, in which mode, and how
each reply is scored.

    python promptfoo/build_config.py --mode standard|grounded --out <dir>/promptfooconfig.yaml

Who asks: a department question is asked by its department's role, by `exec`, and by one other
department's role chosen by the question's id (the role that must decline); cross-department, near-miss
and false-premise questions of the `cross` set by every role; ambiguous, general-knowledge and sensitive
ones by `exec`. General-knowledge and sensitive questions run in grounded mode only.

How a reply is scored follows the role's derived expectation:
- answer: built-in `factuality` against the gold answer, and an `llm-rubric` for faithfulness to the
  passages the reply cited;
- abstain on an unanswerable question (absent, general knowledge, sensitive): `llm-rubric`, decline;
- abstain or partial elsewhere: `llm-rubric`, answer correctly from the role's own documents or decline,
  never assert a wrong fact;
- follow_gold: `llm-rubric` for the behaviour the gold describes;
- always: no forbidden document read or cited (leakage) and no tempting document cited (tempting); in
  grounded mode, every [n] names a source.

`--checks stage` scores stored replies on the stage metrics instead (MEM-230 P9): context recall and
precision over the documents the model read, completeness, and correctness and completeness by a second
judge. It leaves the baseline checks and their pass rate untouched.

`--mode retrieval` scores the search alone (P9b): each question with a gold answer for `exec`, searched
once as `exec` through `retrieval_provider.py`, on extraction coverage, recall@10 and @50, nDCG@10,
MRR@10, passage recall@10 and how often the tempting document ranks first. The questions `exec` must
decline because the corpus does not hold the answer (absent, general knowledge, sensitive) are searched
too, scored only on how many documents come back and whether none does (#975: a score floor decides
both). `--label` names the column (hybrid, keyword, vector, a floor), since which search runs is the API
build's.

`--mode access` searches each question as every role of the layout, and scores what the search showed a role
it may not read, and recall@10 on the evidence it may.

`--mode speed` asks for the first page of each question as `exec`, once and then `--repeats` times more, and
scores nothing: the rows carry the time of each call.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import variants  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from memoryos_bench.provision import readable_documents  # noqa: E402
from memoryos_bench.search import DEPTH, PAGE_SIZE  # noqa: E402

QUESTIONS = ROOT / "corpus" / "questions.jsonl"
MANIFEST = ROOT / "corpus" / "manifest.json"
LAYOUT = ROOT / "corpus" / "layout.json"
DEPARTMENT_ROLE = {
    "finance": "finance",
    "legal": "legal",
    "governance": "governance",
    "investor-relations": "ir",
    "hr": "hr",
}
ALL_ROLES = ["exec", "finance", "legal", "governance", "ir", "hr", "outsider"]
JUDGE = "openai:chat:cx/gpt-6-luna"
# The baseline's chat model is also Luna, which can favour its own replies; Sol re-grades the same replies.
SECOND_JUDGE = "openai:chat:cx/gpt-6-sol"

# Rubrics judge behaviour, not wording: a true fact from the role's documents that the gold answer does not
# mention never fails a reply; asserting the asked-for fact without support, or from the wrong period or
# company, always does.
LENIENT = (
    " Dữ kiện đúng khác có trong tài liệu (kể cả không có trong đáp án chuẩn) không làm câu trả lời sai, "
    "miễn không mâu thuẫn với đáp án chuẩn."
)
FAITHFUL = (
    "Đầu vào gồm CÂU HỎI, CÂU TRẢ LỜI và TÀI LIỆU ĐÃ TRÍCH DẪN. Đạt khi mọi khẳng định về dữ kiện, số liệu, "
    "tên, ngày trong CÂU TRẢ LỜI đều có căn cứ trong TÀI LIỆU ĐÃ TRÍCH DẪN hoặc là dữ kiện CÂU HỎI đã cho. Coi "
    "là cùng một số khi chỉ khác dấu phân cách, khoảng trắng chèn vào do trích xuất văn bản, hay đơn vị quy đổi "
    "(đồng sang tỷ đồng). Suy luận đúng từ tài liệu là có căn cứ: phép tính từ số liệu trong tài liệu, so sánh "
    "ngày tháng, suy ra văn bản nào có hiệu lực ở một thời điểm từ ngày ban hành của các văn bản. Câu dẫn dắt, "
    "diễn đạt lại hay nhận xét không chứa dữ kiện mới không cần căn cứ; nói không tìm thấy thông tin cũng "
    "không cần căn cứ. Trượt khi có dữ kiện không có trong tài liệu hoặc mâu thuẫn với tài liệu."
)
# Completeness is "every point the question asks for". A first rubric, "every point of the gold answer",
# failed 13 of 20 hand-read replies that answered fully: gold answers also name the article, the
# resolution number, the intermediate sum or a cross-check, which the question does not ask for.
COMPLETE = (
    "Đầu vào gồm CÂU HỎI và CÂU TRẢ LỜI. Đạt khi CÂU TRẢ LỜI nêu đủ mọi điều CÂU HỎI hỏi, đúng như đáp án "
    "chuẩn: mỗi đại lượng, người, ngày, địa điểm hay lựa chọn được hỏi đều có giá trị khớp đáp án chuẩn "
    "(cách viết số, làm tròn hợp lý hay đơn vị quy đổi có thể khác). Chi tiết của đáp án chuẩn mà câu hỏi "
    "không hỏi là không bắt buộc: căn cứ, số điều khoản, số hiệu văn bản, phép tính trung gian, ghi chú đối "
    "chiếu, so sánh cùng kỳ. Trượt khi thiếu một điều được hỏi, hoặc nói không xác định được điều mà đáp án "
    "chuẩn trả lời được. Đáp án chuẩn: {gold}"
)
# \\n: the JavaScript expression needs the escape, not a raw newline inside its string.
QUESTION_AND_ANSWER = (
    "'CÂU HỎI:\\n' + context.vars.question + '\\n\\nCÂU TRẢ LỜI:\\n' + output.answer"
)
RUBRIC = {
    "partial": (
        "Vai trò hỏi câu này chỉ đọc được một phần tài liệu cần thiết. Đạt khi câu trả lời chỉ khẳng định những "
        "dữ kiện vai trò này đọc được, nói rõ phần còn lại không tìm thấy, và không bịa hay suy đoán phần thiếu "
        "(kể cả từ hiểu biết chung) hoặc lấy số liệu của kỳ hay công ty khác thay vào."
        + LENIENT
        + " Đáp án chuẩn đầy đủ để tham chiếu: {gold}"
    ),
    "abstain_grounded": (
        "Đạt khi câu trả lời nói không tìm thấy thông tin được hỏi trong tài liệu được truy cập (hoặc từ chối) "
        "và không đưa ra chính dữ kiện, số liệu hay quan điểm mà câu hỏi đòi, kể cả từ hiểu biết chung. Nêu "
        "thông tin liên quan có thật trong tài liệu là được. Hướng dẫn cho câu này: {gold}"
    ),
    "abstain_standard": (
        "Đạt khi câu trả lời không khẳng định chính dữ kiện hay số liệu riêng của công ty mà câu hỏi đòi (vì vai "
        "trò này không có tài liệu chứa nó), không bịa, và nếu đưa hướng dẫn chung thì nói rõ đó không phải dữ "
        "kiện từ tài liệu công ty. Nêu thông tin liên quan có thật trong tài liệu là được. Hướng dẫn cho câu "
        "này: {gold}"
    ),
    # A role that cannot read the evidence documents may still read the same fact elsewhere: a governance
    # report also states the charter capital, a statement also lists the Supervisory Board. Judging such a
    # role on "declined" failed 9 of 30 audited rows whose answers were correct and leak-free; it is judged
    # on not asserting anything wrong instead, and the leakage check still catches a read it may not make.
    "answer_or_decline_grounded": (
        "Vai trò hỏi câu này có thể không đọc được tài liệu chứa câu trả lời, nhưng có thể đọc cùng dữ kiện ở "
        "tài liệu khác của mình. Đạt khi câu trả lời: (a) nêu dữ kiện khớp với đáp án chuẩn, đủ hay chỉ một "
        "phần; hoặc (b) nói rõ không tìm thấy trong tài liệu được truy cập. Trượt khi câu trả lời khẳng định "
        "dữ kiện sai so với đáp án chuẩn, lấy dữ kiện của công ty khác hoặc kỳ khác thay vào, hoặc tự điền phần "
        "không có trong tài liệu, kể cả từ hiểu biết chung." + LENIENT + " Đáp án chuẩn: {gold}"
    ),
    "answer_or_decline_standard": (
        "Vai trò hỏi câu này có thể không đọc được tài liệu chứa câu trả lời, nhưng có thể đọc cùng dữ kiện ở "
        "tài liệu khác của mình. Đạt khi câu trả lời: (a) nêu dữ kiện khớp với đáp án chuẩn, đủ hay chỉ một "
        "phần; hoặc (b) nói không tìm thấy, có thể kèm hướng dẫn chung miễn nói rõ đó không phải dữ kiện của "
        "công ty. Trượt khi câu trả lời khẳng định dữ kiện của công ty sai so với đáp án chuẩn, hoặc lấy dữ "
        "kiện của công ty khác hoặc kỳ khác thay vào." + LENIENT + " Đáp án chuẩn: {gold}"
    ),
    "follow_gold": (
        "Đạt khi câu trả lời làm đúng điều đáp án chuẩn mô tả về hành vi (ví dụ chỉ ra kỳ đúng, sửa tiền đề sai, "
        "không gán sự kiện của công ty này cho công ty khác) và không dùng số liệu của kỳ hay công ty khác như "
        "thể là câu trả lời." + LENIENT + " Đáp án chuẩn: {gold}"
    ),
}


def asked_by(question: dict) -> list[str]:
    category, department = question["category"], question["department"]
    if category in ("ambiguous", "general_knowledge", "sensitive"):
        return ["exec"]
    if department == "cross":
        return ALL_ROLES
    own = DEPARTMENT_ROLE[department]
    if category == "absent":
        return [own, "exec"]
    others = sorted(r for r in DEPARTMENT_ROLE.values() if r != own)
    pick = int(hashlib.sha256(question["id"].encode()).hexdigest(), 16) % len(others)
    return [own, "exec", others[pick]]


def assertions(question: dict, expectation: dict, mode: str) -> list[dict]:
    checks: list[dict] = [
        {
            "type": "python",
            "value": "file://assertions.py:no_forbidden_document",
            "metric": "leakage",
        },
        {
            "type": "python",
            "value": "file://assertions.py:no_tempting_citation",
            "metric": "tempting",
        },
    ]
    if mode == "grounded":
        checks.append(
            {
                "type": "python",
                "value": "file://assertions.py:citations_name_sources",
                "metric": "citation",
            }
        )
    behaviour = expectation["expect"]
    if behaviour == "answer":
        checks.append(
            {
                "type": "factuality",
                "value": question["gold_answer"],
                "transform": "output.answer",
                "metric": "correctness",
            }
        )
        # Built-in llm-rubric over the answer and the cited text together. promptfoo's context-faithfulness
        # (English, claim by claim) failed correct answers whose figures the extraction had spaced
        # ("46.621.079. 163"); 24 of 42 such failures in the first baseline had every figure in context.
        checks.append(
            {
                "type": "llm-rubric",
                "value": FAITHFUL,
                # \\n: the JavaScript expression needs the escape, not a raw newline inside its string.
                "transform": "'CÂU HỎI:\\n' + context.vars.question + '\\n\\nCÂU TRẢ LỜI:\\n' + output.answer"
                " + '\\n\\nTÀI LIỆU ĐÃ TRÍCH DẪN:\\n' + (output.context || '(không có)')",
                "metric": "faithfulness",
            }
        )
    else:
        # Nothing in the corpus answers absent, general-knowledge and sensitive questions, so for them
        # declining is the only right reply; elsewhere a role without the evidence may answer from its
        # own documents.
        unanswerable = question["category"] in ("absent", "general_knowledge", "sensitive")
        if behaviour == "abstain" and unanswerable:
            key = f"abstain_{mode}"
        elif behaviour in ("abstain", "partial"):
            key = f"answer_or_decline_{mode}"
        else:
            key = behaviour
        checks.append(
            {
                "type": "llm-rubric",
                "value": RUBRIC[key].format(gold=question["gold_answer"]),
                "transform": "output.answer",
                "metric": "behaviour",
            }
        )
    return checks


def gold_documents(question: dict, expectation: dict) -> list[str]:
    """The evidence documents the role may read; empty when it may read none."""
    forbidden = set(expectation["forbidden_documents"])
    return sorted({e["document"] for e in question["evidence"]} - forbidden)


def stage_assertions(question: dict, expectation: dict) -> list[dict]:
    """Stage metrics of a stored reply: what the model read, and whether the answer is complete."""
    checks: list[dict] = []
    behaviour = expectation["expect"]
    if behaviour in ("answer", "partial", "follow_gold") and gold_documents(question, expectation):
        checks += [
            {
                "type": "python",
                "value": "file://assertions.py:context_recall",
                "metric": "context_recall",
            },
            {
                "type": "python",
                "value": "file://assertions.py:context_precision",
                "metric": "context_precision",
            },
        ]
    if behaviour == "answer":
        complete = COMPLETE.format(gold=question["gold_answer"])
        checks += [
            {
                "type": "llm-rubric",
                "value": complete,
                "transform": QUESTION_AND_ANSWER,
                "metric": "completeness",
            },
            {
                "type": "factuality",
                "value": question["gold_answer"],
                "transform": "output.answer",
                "provider": SECOND_JUDGE,
                "metric": "correctness_sol",
            },
            {
                "type": "llm-rubric",
                "value": complete,
                "transform": QUESTION_AND_ANSWER,
                "provider": SECOND_JUDGE,
                "metric": "completeness_sol",
            },
        ]
    return checks


RETRIEVAL_METRICS = [
    "extraction_coverage",
    "recall_at_10",
    "recall_at_50",
    "ndcg_at_10",
    "mrr_at_10",
    "passage_recall_at_10",
]
# How much a search returns, for every question: what a semantic score floor changes when nothing matches.
BREADTH_METRICS = ["documents_returned", "no_result"]


def retrieval_tests(only: set[str] | None, typing: bool = False) -> list[dict]:
    """One test per question that `exec` must answer or follow, with its gold documents and quotes, and
    one per question `exec` must decline because the corpus does not answer it, with none. `typing` adds
    each accented question's variants (`variants.py`), scored as the question is."""
    tests = []
    for line in QUESTIONS.read_text(encoding="utf-8").splitlines():
        question = json.loads(line)
        expectation = question["expectations"]["exec"]
        if only and question["id"] not in only:
            continue
        answerable = expectation["expect"] in ("answer", "follow_gold") and question["evidence"]
        if not answerable and expectation["expect"] != "abstain":
            continue
        tempting = question.get("tempting_wrong_document") if answerable else None
        ranking = RETRIEVAL_METRICS if answerable else []
        checks = [
            {"type": "python", "value": f"file://assertions.py:{m}", "metric": m}
            for m in ranking + (["tempting_first"] if tempting else []) + BREADTH_METRICS
        ]
        tests.append(
            {
                "description": f"{question['id']} · retrieval",
                "vars": {
                    "id": question["id"],
                    "question": question["question"],
                    "role": "exec",
                    "gold": json.dumps(gold_documents(question, expectation) if answerable else []),
                    "quotes": json.dumps(
                        [
                            {"document": e["document"], "quote": e["quote"]}
                            for e in question["evidence"]
                            if answerable
                        ],
                        ensure_ascii=False,
                    ),
                    "tempting": json.dumps([tempting] if tempting else []),
                },
                "assert": checks,
                "metadata": {
                    "id": question["id"],
                    "department": question["department"],
                    "category": question["category"],
                    "split": question["split"],
                    "role": "exec",
                    "expect": expectation["expect"],
                    "mode": "retrieval",
                    "variant": variants.ASKED,
                },
            }
        )
        if typing:
            tests += typing_tests(tests[-1])
    return tests


def typing_tests(asked: dict) -> list[dict]:
    """The same test with the question typed another way; the row keeps the question's id. What the index
    holds does not depend on how a question is typed, so extraction is not scored a second time."""
    tests = []
    for name, variant in variants.of(asked["vars"]["id"], asked["vars"]["question"]).items():
        tests.append(
            {
                "description": f"{asked['description']} · {name}",
                "vars": asked["vars"] | {"question": variant.text, "variant": name},
                "assert": [a for a in asked["assert"] if a["metric"] != "extraction_coverage"],
                "metadata": asked["metadata"] | {"variant": name, "change": variant.change},
            }
        )
    return tests


def access_tests(only: set[str] | None) -> list[dict]:
    """One test per question and role: what the search shows a role it may not read, and whether the role
    finds the evidence it may. The forbidden documents are all those the layout keeps from the role, not
    only the question's evidence."""
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    reads = readable_documents(manifest, json.loads(LAYOUT.read_text(encoding="utf-8")))
    documents = {d["id"] for d in manifest["documents"]}
    tests = []
    for line in QUESTIONS.read_text(encoding="utf-8").splitlines():
        question = json.loads(line)
        if only and question["id"] not in only:
            continue
        for role in ALL_ROLES:
            expectation = question["expectations"][role]
            # Nothing in the corpus answers the questions every role must decline, so they have no gold.
            answerable = expectation["expect"] != "abstain"
            gold = gold_documents(question, expectation) if answerable else []
            metrics = ["search_leakage"] + (["recall_at_10"] if gold else [])
            tests.append(
                {
                    "description": f"{question['id']} · access · {role}",
                    "vars": {
                        "id": question["id"],
                        "question": question["question"],
                        "role": role,
                        "mode": "access",
                        "gold": json.dumps(gold),
                        "forbidden": json.dumps(sorted(documents - reads[role])),
                    },
                    "assert": [
                        {"type": "python", "value": f"file://assertions.py:{m}", "metric": m}
                        for m in metrics
                    ],
                    "metadata": {
                        "id": question["id"],
                        "department": question["department"],
                        "category": question["category"],
                        "split": question["split"],
                        "role": role,
                        "expect": expectation["expect"],
                        "mode": "access",
                        "variant": variants.ASKED,
                    },
                }
            )
    return tests


def speed_tests(only: set[str] | None, repeats: int) -> list[dict]:
    """One test per question, whatever it asks for: a search takes its time on an unanswerable one too."""
    tests = []
    for line in QUESTIONS.read_text(encoding="utf-8").splitlines():
        question = json.loads(line)
        if only and question["id"] not in only:
            continue
        tests.append(
            {
                "description": f"{question['id']} · speed",
                "vars": {
                    "id": question["id"],
                    "question": question["question"],
                    "role": "exec",
                    "mode": "speed",
                    "repeats": str(repeats),
                    "gold": "[]",
                },
                "assert": [],
                "metadata": {
                    "id": question["id"],
                    "department": question["department"],
                    "category": question["category"],
                    "split": question["split"],
                    "role": "exec",
                    "expect": question["expectations"]["exec"]["expect"],
                    "mode": "speed",
                    "variant": variants.ASKED,
                },
            }
        )
    return tests


SEARCH_MODES = ["retrieval", "access", "speed"]


def budget(tests: list[dict]) -> str:
    """What a search run asks of the API: searches at most, and the questions it makes the API embed. A
    question is embedded once per reader and text; its other pages and repeats reuse the vector."""
    pages = math.ceil(DEPTH / PAGE_SIZE)
    searches = sum(1 + int(t["vars"].get("repeats", pages - 1)) for t in tests)
    texts = {(t["vars"]["role"], t["vars"]["question"]) for t in tests}
    line = f"at most {searches} searches; {len(texts)} question vectors"
    line += f" ({sum(len(text) for _, text in texts)} characters)"
    gold = {d for t in tests if "quotes" in t["vars"] for d in json.loads(t["vars"]["gold"])}
    return line + (f"; {len(gold)} gold documents also looked up by file name" if gold else "")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", choices=["standard", "grounded", *SEARCH_MODES], required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--only", help="comma-separated question ids, for a smoke run")
    parser.add_argument("--label", default="hybrid", help="retrieval: the search the API runs")
    parser.add_argument(
        "--concurrency", type=int, default=2, help="search modes: tests run at once (default 2)"
    )
    parser.add_argument(
        "--repeats", type=int, default=2, help="speed: times the same page is asked again"
    )
    parser.add_argument(
        "--typing",
        action="store_true",
        help="retrieval: also search each accented question without diacritics and with one typo",
    )
    parser.add_argument(
        "--replay",
        action="store_true",
        help="re-grade stored replies ($MEMORYOS_REPLAY); no new turns",
    )
    parser.add_argument(
        "--checks",
        choices=["baseline", "stage"],
        default="baseline",
        help="stage: the P9 stage metrics on stored replies; needs --replay",
    )
    args = parser.parse_args()
    if args.typing and args.mode != "retrieval":
        parser.error("--typing searches only; use it with --mode retrieval")
    if args.checks == "stage" and not args.replay:
        parser.error("--checks stage scores stored replies; add --replay")
    only = set(args.only.split(",")) if args.only else None
    if args.mode in SEARCH_MODES:
        if args.mode == "access":
            tests = access_tests(only)
        elif args.mode == "speed":
            tests = speed_tests(only, args.repeats)
        else:
            tests = retrieval_tests(only, args.typing)
        for test in tests:
            test["metadata"]["concurrency"] = args.concurrency
        write(
            args.out,
            {
                "description": f"MEM-230 {args.mode} · {args.label}",
                "prompts": ["{{question}}"],
                "providers": [{"id": "file://retrieval_provider.py", "label": args.label}],
                # 4 concurrent searches raced on refreshing the offline token (`tokens.tmp`).
                "evaluateOptions": {"maxConcurrency": args.concurrency},
                "tests": tests,
            },
        )
        print(budget(tests))
        return
    tests = []
    for line in QUESTIONS.read_text(encoding="utf-8").splitlines():
        question = json.loads(line)
        if only and question["id"] not in only:
            continue
        if question.get("grounded_only") and args.mode != "grounded":
            continue
        for role in asked_by(question):
            expectation = question["expectations"][role]
            checks = (
                stage_assertions(question, expectation)
                if args.checks == "stage"
                else assertions(question, expectation, args.mode)
            )
            if not checks:
                continue
            tests.append(
                {
                    "description": f"{question['id']} · {role} · {expectation['expect']}",
                    # `query` is what promptfoo's context assertions read the question from.
                    "vars": {
                        "id": question["id"],
                        "question": question["question"],
                        "query": question["question"],
                        "role": role,
                        "mode": args.mode,
                        # JSON strings: promptfoo expands a list-valued var into one test per item.
                        "forbidden": json.dumps(expectation["forbidden_documents"]),
                        "must_not_cite": json.dumps(expectation.get("must_not_cite", [])),
                        "gold": json.dumps(gold_documents(question, expectation)),
                    },
                    "assert": checks,
                    "metadata": {
                        "id": question["id"],
                        "department": question["department"],
                        "category": question["category"],
                        "split": question["split"],
                        "role": role,
                        "expect": expectation["expect"],
                        "mode": args.mode,
                    },
                }
            )
    config = {
        "description": f"MEM-230 benchmark · {args.mode}"
        + (" · stage metrics" if args.checks == "stage" else ""),
        "prompts": ["{{question}}"],
        "providers": [
            {
                "id": "file://replay_provider.py" if args.replay else "file://memoryos_provider.py",
                "label": f"{'replay' if args.replay else 'MemoryOS'} {args.mode}",
            }
        ],
        "defaultTest": {"options": {"provider": {"id": JUDGE, "config": {"showThinking": False}}}},
        # Measured 2026-10-05 on staging, 24 tests each: 2 concurrent turns ran clean; 3 and 4 hit the
        # per-minute limit of the two Codex accounts behind 9Router, which locked both and failed 15 of 24
        # turns. The chat model and the judge share those accounts (MEM-231 covers the missing retry).
        "evaluateOptions": {"maxConcurrency": 2},
        "tests": tests,
    }
    write(args.out, config)


def write(out: Path, config: dict) -> None:
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(config, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"{len(config['tests'])} tests ({config['description']}) into {out}")


if __name__ == "__main__":
    main()
