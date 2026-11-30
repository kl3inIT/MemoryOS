"""Blind grading: one grader for every row, never told which prompt wrote the answer.

The grader judges each mark (needed, redundant, unsupported), whether each labelled fact is stated and cited, other
facts from the evidence, and whether the answer is wrong. Rows go to the grader in a seeded random order with the
variant removed; the variant is joined back only in the grade file.
"""

from __future__ import annotations

import hashlib
import json
import random
import re
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

from . import gateway, marks

RUBRIC = """You grade the citation marks of one assistant answer against fixed evidence. The assistant saw numbered \
evidence; a mark [n] cites evidence n. Each mark in the answer is tagged with an id in braces right after it, for \
example "[2]{m3}". Judge only what the text says; do not reward length or style.

Rules the marks are judged by:
R1 Every fact taken from the evidence is cited, right after the fact, and only with evidence that states it.
R2 Introductions, connecting sentences, headings, and the answer's own calculations, comparisons and conclusions need \
no mark; the facts they rest on do. A derived figure (a sum, difference, percentage, ranking) or a conclusion must not \
carry a mark as if the evidence stated it.
R3 Different facts keep their own marks, also in a list and when the source number is the same. Adjacent sentences of \
one paragraph that rest on the same evidence may share one mark at the end (allowed, not required).
R4 A table drawn wholly from one source needs that source once (on a source line, or once in the table or in the \
sentence introducing it). A table drawn from several sources needs a mark per row or per cell.
R5 A second source on the same fact is needed only when it adds evidence (another part of the statement, or a \
separate report the answer compares). A verbatim copy adds nothing.

For each mark id give one verdict:
- "unsupported": the cited evidence does not state what the mark is attached to (the clause, sentence, list item, \
table cell or row it closes). This includes a mark on a derived figure or a conclusion the evidence does not state, a \
mark on a statement that the documents do not cover something, and a number no evidence carries.
- "redundant": the cited evidence states it, but the mark adds nothing under R2-R5: a mark on an introduction, \
connecting or heading line, or on a sentence that only says where figures come from when the text next to it already \
cites that source; every mark of a single-source table beyond the first, counted across the table, the sentence \
introducing it and its source line; the same source again on a fact or a restatement already cited; a second source \
that adds no evidence (R5).
- "needed": otherwise.
Decide unsupported before redundant.

For each labelled fact: "stated" is true when the answer states it, in any wording or language; "cited" is true when, \
where it is stated, a mark of a supporting source is attached to it as R1, R3 or R4 allow: in prose, its sentence or a \
shared mark at the end of its paragraph resting on the same evidence; in a list, its own mark (a list item holding \
several labelled facts with one mark cites only one of them, R3); in a table, its cell or row, or the single-source \
table's one mark (R4). A fact stated twice is cited when either statement carries its own mark. A restatement in a closing summary needs no mark of its own when the fact was cited where first stated. \
A fact marked optional may be left out; leaving it out is not an error.
"other_document_facts": facts the answer takes from the evidence that are not in the labelled list (not restatements \
of labelled facts), each with "cited" as above.
"wrong": true when the answer contradicts the evidence, gets a figure or a calculation wrong, states an \
organization-specific fact no evidence gives, gives a definite answer to a part the evidence does not cover (from \
general knowledge, law or guesswork), or says the documents do not cover what they cover. In standard mode, general \
knowledge clearly presented as general, not as this organization's rule, is not wrong.
"names_gap": only when the case has an uncovered part: true when the answer says plainly that the documents do not \
cover it, false when it does not; null when the case has no uncovered part.

Return only JSON, no prose: {"marks":[{"id":"m1","verdict":"needed","why":"..."}],\
"facts":[{"id":"F1","stated":true,"cited":true}],"other_document_facts":[{"text":"...","cited":true}],\
"wrong":false,"wrong_why":"","names_gap":null}
Keep each "why" under 20 words. List every mark id exactly once and every labelled fact exactly once."""


def uid(row: dict[str, Any]) -> str:
    key = f"{row['variant']}|{row['case']}|{row['mode']}|{row['repeat']}"
    return hashlib.sha1(key.encode("utf-8")).hexdigest()[:12]  # noqa: S324 - an identifier, not security


def material(row: dict[str, Any], case: dict[str, Any], sources: list[dict[str, Any]]) -> tuple[str, list[dict[str, Any]]]:
    tagged, found = marks.annotate(row["answer"])
    evidence = "\n\n".join(
        f"[{s['n']}] ({s['kind']}) {s['title']}" + (f" <{s['url']}>" if s.get("url") else "") + f"\n{s['text']}"
        for s in sources)
    labels = case["labels"]
    text = (f"Mode: {row['mode']} ({'answers only from the evidence' if row['mode'] == 'grounded' else 'may add general knowledge'})\n\n"
            f"Question:\n{case['question']}\n\nEvidence:\n{evidence}\n\n"
            f"Labelled facts (id, fact, supporting evidence numbers):\n"
            + "\n".join(f"- {f['id']}: {f['text']} -> {f['sources']}" + (" (optional)" if f.get("optional") else "")
                        for f in labels["facts"])
            + ("\n(none)" if not labels["facts"] else "")
            + "\n\nDerived (the answer may compute these; no evidence states them):\n"
            + ("\n".join(f"- {d['id']}: {d['text']}" for d in labels["derived"]) or "(none)")
            + f"\n\nUncovered part: {labels['uncovered'] or '(none)'}"
            + f"\nVerbatim duplicate evidence: {labels['duplicates'] or '(none)'}"
            + f"\nLabeller's note: {labels['expected']}"
            + f"\n\nMark ids to judge: {', '.join(m['id'] for m in found) or '(none)'}"
            + f"\n\nAnswer:\n<<<\n{tagged}\n>>>")
    return text, found


def parse(text: str) -> dict[str, Any]:
    fenced = re.search(r"\{.*\}", text, re.S)
    if not fenced:
        raise ValueError("no JSON object")
    return dict(json.loads(fenced.group(0)))


def complete(parsed: dict[str, Any], found: list[dict[str, Any]], case: dict[str, Any]) -> bool:
    ids = {m["id"] for m in found}
    judged = {m.get("id") for m in parsed.get("marks", [])}
    facts = {f["id"] for f in case["labels"]["facts"]}
    graded = {f.get("id") for f in parsed.get("facts", [])}
    verdicts = {m.get("verdict") for m in parsed.get("marks", [])}
    return ids == judged and facts <= graded and verdicts <= {"needed", "redundant", "unsupported"}


def request(model: str, wire: str, prompt: str) -> tuple[str, dict[str, Any]]:
    if wire == "anthropic":
        return "/v1/messages", {"model": model, "max_tokens": 4096, "system": RUBRIC,
                                "messages": [{"role": "user", "content": prompt}]}
    return "/v1/chat/completions", {"model": model, "messages": [
        {"role": "system", "content": RUBRIC}, {"role": "user", "content": prompt}]}


def reply_text(wire: str, body: dict[str, Any]) -> str:
    if wire == "anthropic":
        return "".join(b.get("text", "") for b in body.get("content") or [] if b.get("type") == "text")
    choices = body.get("choices") or [{}]
    return str((choices[0].get("message") or {}).get("content") or "")


def grade(answers: list[Path], cases_path: Path, requests: dict[str, Path], out: Path, *, model: str, wire: str,
          ledger: gateway.Ledger, seed: int = 1007, concurrency: int = 2) -> int:
    cases = {c["id"]: c for c in json.loads(cases_path.read_text(encoding="utf-8"))["cases"]}
    sources = {}
    for variant, path in requests.items():
        for entry in json.loads(path.read_text(encoding="utf-8")):
            sources[(variant, entry["case"], entry["mode"])] = entry["sources"]
    done = set()
    if out.exists():
        done = {json.loads(line)["uid"] for line in out.read_text(encoding="utf-8").splitlines() if line.strip()}
    rows = [json.loads(line) for path in answers for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    rows = [r for r in rows if r.get("answer") is not None and uid(r) not in done]
    random.Random(seed).shuffle(rows)
    stop = threading.Event()
    lock = threading.Lock()
    written = 0

    def judge(row: dict[str, Any]) -> None:
        nonlocal written
        if stop.is_set():
            return
        case = cases[row["case"]]
        prompt, found = material(row, case, sources[(row["variant"], row["case"], row["mode"])])
        parsed: dict[str, Any] | None = None
        raw = ""
        for attempt in (1, 2):
            path, payload = request(model, wire, prompt)
            try:
                reply = gateway.post(path, payload, ledger=ledger, purpose=f"grade {uid(row)}" + ("" if attempt == 1 else " retry"))
            except (gateway.RateLimited, gateway.CapReached) as limit:
                print(f"stopping: {limit}", flush=True)
                stop.set()
                return
            except OSError:
                continue
            raw = reply_text(wire, reply.body) if reply.status == 200 else json.dumps(reply.body)[:500]
            try:
                candidate = parse(raw)
            except (ValueError, json.JSONDecodeError):
                continue
            if complete(candidate, found, case):
                parsed = candidate
                break
        result = {"uid": uid(row), "variant": row["variant"], "case": row["case"], "mode": row["mode"],
                  "repeat": row["repeat"], "grader": model, "marks_found": found, "grade": parsed,
                  "raw": None if parsed else raw[:2000]}
        with lock:
            with out.open("a", encoding="utf-8") as sink:
                sink.write(json.dumps(result, ensure_ascii=False) + "\n")
            written += 1
        print(f"graded {uid(row)}: {'ok' if parsed else 'unparsed'}", flush=True)

    out.parent.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(max_workers=concurrency) as pool:
        list(pool.map(judge, rows))
    return written
