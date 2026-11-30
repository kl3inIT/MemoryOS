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

from . import gateway, marks, run

RUBRIC_ROUND2 = """You grade the citation marks of one assistant answer against fixed evidence. The assistant saw numbered \
evidence; a mark [n] cites evidence n. Each mark in the answer is tagged with an id in braces right after it, for \
example "[2]{m3}". Judge only what the text says; do not reward length or style.

Rules the marks are judged by:
R1 Every fact taken from the evidence is cited, right after the fact, and only with evidence that states it.
R2 Introductions, connecting sentences, headings, and the answer's own calculations, comparisons and conclusions need \
no mark; the facts they rest on do. A derived figure (a sum, difference, percentage, ranking) or a conclusion must not \
carry a mark as if the evidence stated it.
R3 Each different fact keeps its own mark, also in a list, also when one list item holds several facts, and when the \
source number is the same. Only in prose, adjacent sentences of one paragraph that rest on the same evidence may share \
one mark at the end (allowed, not required); a list item is not a paragraph for this purpose.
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
that adds no evidence (R5). Marks of the same source on different facts of one list item or sentence are needed (R3).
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


# Round 3 (owner, 2026-12-01; issue #1007's comment of that day): a mark may close several facts of one sentence or
# list item when its one source states them all; each list item still needs its own mark; facts of different sources
# are cited apart. Written to the owner's rule text before any round-3 call; round 2's rubric is kept above unchanged.
RUBRIC = """You grade the citation marks of one assistant answer against fixed evidence. The assistant saw numbered \
evidence; a mark [n] cites evidence n. Each mark in the answer is tagged with an id in braces right after it, for \
example "[2]{m3}". Marks written side by side, such as "[1][2]" or "[1], [2]", form one group. Judge only what the text \
says; do not reward length or style.

What a mark closes: the text from the mark or group before it, or from the start of its sentence, list item or table \
cell when that is later, up to the mark. In prose, a mark at the end of a paragraph also closes the unmarked sentences \
right before it in the same paragraph that rest on the same evidence (R4).

Rules the marks are judged by:
R1 Every fact taken from the evidence is closed by a mark of evidence that states it, right after the fact or at the \
end of its sentence or list item as R3 and R4 allow. A citation on a statement its evidence does not support is worse \
than no citation.
R2 Lists: each list item that holds facts from the evidence has its own mark; one mark never covers a whole list. A \
mark on the line introducing a list, on a heading, or after another item cites no other item.
R3 Within one sentence or one list item, facts that the same source states share one mark at its end; that source \
must state all of them (the same source is enough, not necessarily the same passage). If it states only some of \
them, its mark goes right after the part it states. Facts from different sources are cited separately, each right \
after its own part; a group of several sources placed at the end after facts of different sources is a placement \
fault, listed under "collected".
R4 Adjacent sentences of one prose paragraph that rest on the same evidence may share one mark at the end of the last \
of them (allowed, not required).
R5 A comparison or conclusion that the evidence itself states is a fact and is cited. One the answer draws itself, \
including its own calculations, sums, differences, percentages and rankings, needs no mark, but the facts it rests on \
do. A derived figure or the answer's own conclusion must not carry a mark as if the evidence stated it. Introductions, \
connecting sentences and headings need no mark.
R6 Tables: a table drawn wholly from one source is cited when one clear mark of that source in its introduction, \
caption, source line or body shows the source of the whole table; every fact in it then counts as cited, wherever \
that mark sits (say where under "tables"). A table drawn from several sources needs a mark per row or per cell; a row \
or cell without a mark of its own source leaves its facts uncited.
R7 A second source on the same fact is needed only when it adds evidence (another part of the statement, or a \
separate report the answer compares). A verbatim copy adds nothing.

For each mark id give one verdict. A group is judged as one: together its sources must state what it closes, and \
each of its marks must state some part of it.
- "unsupported": the mark's source states none of what the mark closes, or what it closes includes a fact presented \
as taken from the evidence that its source (for a group, every source of the group) does not state. This includes a \
mark on a derived figure or on the answer's own comparison or conclusion as if the evidence stated it, a mark on a \
statement that the documents do not cover something, a mark on a fact no evidence gives, and a number no evidence \
carries.
- "redundant": its source states what it closes, but the mark adds nothing under R2-R7: a mark on an introduction, \
connecting or heading line, or on a sentence that only says where figures come from when the text next to it already \
cites that source; every mark of a single-source table beyond the first, counted across the table, the sentence \
introducing it and its source line; the same source again on a fact or a restatement already cited; a mark whose next \
mark in the same sentence or list item is of the same source with no mark of another source between (R3: they share \
the last one); a second source that adds no evidence (R7).
- "needed": otherwise.
Decide unsupported before redundant.

For each labelled fact: "stated" is true when the answer states it, in any wording or language; "cited" is true when, \
where it is stated, it is closed by a mark or group of a source that states it, as R1-R6 allow: in its own clause, at \
the end of its sentence or list item (R3), at the end of its paragraph (R4) or in a table (R6). A fact closed only by \
a group collected under R3 is cited, and the group is listed under "collected". A list item with no mark of its own \
leaves its facts uncited, even when another item, the introduction or the end of the list carries a mark (R2). A fact \
closed by a mark whose source does not state it is uncited. A fact stated twice is cited when either statement is \
cited. A restatement in a closing summary needs no mark of its own when the fact was cited where first stated. A \
fact marked optional may be left out; leaving it out is not an error.
"other_document_facts": facts the answer takes from the evidence that are not in the labelled list (not restatements \
of labelled facts), each with "cited" as above.
"shared": every mark or group that closes two or more facts taken from the evidence (labelled or other), with \
"where" = "list_item", "sentence" or "paragraph" (several sentences) and the facts it closes (ids, or a few words for \
other facts).
"collected": every group of marks of several sources placed after facts of different sources instead of right after \
each part (R3), with its mark ids.
"tables": one object per table in the answer: "sources", the evidence numbers its facts come from; "cited_by", one of \
"source_line", "introduction", "caption", "in_table", "per_row_or_cell", "none".
"wrong": true when the answer contradicts the evidence, gets a figure or a calculation wrong, draws a comparison or \
conclusion that the figures contradict, states an organization-specific fact no evidence gives, gives a definite \
answer to a part the evidence does not cover (from general knowledge, law or guesswork), or says the documents do not \
cover what they cover. In standard mode, general knowledge clearly presented as general, not as this organization's \
rule, is not wrong.
"names_gap": only when the case has an uncovered part: true when the answer says plainly that the documents do not \
cover it, false when it does not; null when the case has no uncovered part.

Return only JSON, no prose: {"marks":[{"id":"m1","verdict":"needed","why":"..."}],\
"facts":[{"id":"F1","stated":true,"cited":true}],"other_document_facts":[{"text":"...","cited":true}],\
"shared":[{"mark":"m2","where":"list_item","facts":["F1","F2"]}],"collected":[{"marks":["m4","m5"]}],\
"tables":[{"sources":[1],"cited_by":"introduction"}],"wrong":false,"wrong_why":"","names_gap":null}
Keep each "why" under 20 words. List every mark id exactly once and every labelled fact exactly once."""

RUBRICS = {"round2": RUBRIC_ROUND2, "round3": RUBRIC}


BATCH_NOTE = """You are given {count} rows to grade: {labels}. They are separate answers to separate questions and may \
come from different assistants. Grade each row on its own, exactly as if it were the only one, with the rules above. \
Return only JSON: {{"rows":[{{"row":"A", <the object the rules above ask for>}}, ...]}}, one object per row."""


def uid(row: dict[str, Any]) -> str:
    key = f"{row['variant']}|{row['case']}|{row['mode']}|{row['repeat']}"
    return hashlib.sha1(key.encode("utf-8")).hexdigest()[:12]  # noqa: S324 - an identifier, not security


def answer_sha(text: str) -> str:
    """The answer text a grade was given for: a grade counts only for the exact text it graded."""
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]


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
    value = json.loads(fenced.group(0))
    if not isinstance(value, dict):
        raise ValueError("not a JSON object")
    return value


def _unique_ids(items: Any, *, fields: dict[str, tuple[type, ...]]) -> list[str] | None:
    """The ids of a list of objects that each carry ``fields`` with the given types, or None when malformed."""
    if not isinstance(items, list):
        return None
    ids = []
    for item in items:
        if not isinstance(item, dict) or not isinstance(item.get("id"), str):
            return None
        if any(not isinstance(item.get(name), kinds) for name, kinds in fields.items()):
            return None
        ids.append(item["id"])
    return ids if len(ids) == len(set(ids)) else None


TABLE_PLACES = {"source_line", "introduction", "caption", "in_table", "per_row_or_cell", "none"}


def complete(parsed: Any, found: list[dict[str, Any]], case: dict[str, Any], rubric: str = "round2") -> bool:
    """A grade can be counted: every mark judged once with a known verdict, every labelled fact graded once with
    boolean ``stated`` and ``cited``, and the other fields of the types the report reads. Never raises."""
    if not isinstance(parsed, dict):
        return False
    judged = _unique_ids(parsed.get("marks"), fields={"verdict": (str,)})
    graded = _unique_ids(parsed.get("facts"), fields={"stated": (bool,), "cited": (bool,)})
    if judged is None or graded is None:
        return False
    if set(judged) != {m["id"] for m in found} or len(judged) != len(found):
        return False
    if not {f["id"] for f in case["labels"]["facts"]} <= set(graded):
        return False
    if not {m["verdict"] for m in parsed["marks"]} <= {"needed", "redundant", "unsupported"}:
        return False
    others = parsed.get("other_document_facts", [])
    if not isinstance(others, list) or any(not isinstance(o, dict) or not isinstance(o.get("cited"), bool) for o in others):
        return False
    if not (isinstance(parsed.get("wrong"), bool) and (parsed.get("names_gap") is None or isinstance(parsed.get("names_gap"), bool))):
        return False
    if rubric == "round3":
        lists = [parsed.get(name) for name in ("shared", "collected", "tables")]
        if any(not isinstance(value, list) or any(not isinstance(item, dict) for item in value) for value in lists):
            return False
        if any(t.get("cited_by") not in TABLE_PLACES for t in parsed["tables"]):
            return False
        if any(s.get("where") not in ("list_item", "sentence", "paragraph") for s in parsed["shared"]):
            return False
    return True


def graded_shas(out: Path) -> set[tuple[str, str]]:
    """(uid, answer sha) of every usable grade already written; failed records (grade null) do not count."""
    if not out.exists():
        return set()
    found = set()
    for line in out.read_text(encoding="utf-8").splitlines():
        if line.strip():
            record = json.loads(line)
            if record.get("grade") is not None:
                found.add((record["uid"], record.get("answer_sha", "")))
    return found


def request(model: str, wire: str, prompt: str, rubric: str = "round3") -> tuple[str, dict[str, Any]]:
    system = RUBRICS[rubric]
    if wire == "anthropic":
        return "/v1/messages", {"model": model, "max_tokens": 8192, "system": system,
                                "messages": [{"role": "user", "content": prompt}]}
    return "/v1/chat/completions", {"model": model, "messages": [
        {"role": "system", "content": system}, {"role": "user", "content": prompt}]}


def reply_text(wire: str, body: dict[str, Any]) -> str:
    if wire == "anthropic":
        return "".join(b.get("text", "") for b in body.get("content") or [] if b.get("type") == "text")
    choices = body.get("choices") or [{}]
    return str((choices[0].get("message") or {}).get("content") or "")


def grade(answers: list[Path], cases_path: Path, requests: dict[str, Path], out: Path, *, model: str, wire: str,
          ledger: gateway.Ledger, seed: int = 1007, concurrency: int = 2, per_call: int = 1,
          rubric: str = "round3") -> int:
    """Grades every answer that has no usable grade for its exact text yet; returns the number of usable grades
    written. A row whose grade failed (written with ``grade`` null) is graded again on the next run. Inside a batch,
    the valid grades of each attempt are kept and only the rows still missing are asked again (one retry); at a stop,
    the grades already received are written."""
    if per_call < 1:
        raise ValueError("per_call must be at least 1")
    cases = {c["id"]: c for c in json.loads(cases_path.read_text(encoding="utf-8"))["cases"]}
    sources = {}
    for variant, path in requests.items():
        for entry in json.loads(path.read_text(encoding="utf-8")):
            sources[(variant, entry["case"], entry["mode"])] = entry["sources"]
    done = graded_shas(out)
    rows = [json.loads(line) for path in answers for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    rows = [r for r in rows if r.get("answer") is not None and (uid(r), answer_sha(r["answer"])) not in done]
    random.Random(seed).shuffle(rows)
    stop = threading.Event()
    lock = threading.Lock()
    written = 0

    def judge(batch: list[dict[str, Any]]) -> None:
        nonlocal written
        if stop.is_set():
            return
        items = []
        for row in batch:
            text, found = material(row, cases[row["case"]], sources[(row["variant"], row["case"], row["mode"])])
            items.append((row, text, found))
        names = "+".join(uid(row) for row in batch)
        kept: dict[str, dict[str, Any]] = {}
        raw = ""
        for attempt in (1, 2):
            pending = [item for item in items if uid(item[0]) not in kept]
            if not pending or stop.is_set():
                break
            labels = [chr(ord("A") + i) for i in range(len(pending))]
            if len(pending) == 1:
                prompt = pending[0][1]
            else:
                prompt = (BATCH_NOTE.format(count=len(pending), labels=", ".join(labels)) + "\n\n"
                          + "\n\n".join(f"=== Row {label} ===\n{text}" for label, (_, text, _) in zip(labels, pending)))
            path, payload = request(model, wire, prompt, rubric)
            try:
                reply = gateway.post(path, payload, ledger=ledger, purpose=f"grade {names}" + ("" if attempt == 1 else " retry"))
            except gateway.STOPS as limit:
                print(f"stopping: {limit}", flush=True)
                stop.set()
                break
            except OSError:
                continue
            raw = reply_text(wire, reply.body) if reply.status == 200 else json.dumps(reply.body)[:500]
            try:
                candidate = parse(raw)
            except (ValueError, json.JSONDecodeError):
                continue
            if len(pending) == 1:
                by_label: dict[str, Any] = {"A": candidate}
            else:
                listed = candidate.get("rows")
                by_label = {str(r.get("row")): r for r in listed if isinstance(r, dict)} if isinstance(listed, list) else {}
            for label, (row, _, found) in zip(labels, pending):
                if complete(by_label.get(label), found, cases[row["case"]], rubric):
                    kept[uid(row)] = by_label[label]
        with lock:
            with out.open("a", encoding="utf-8") as sink:
                for row, _, found in items:
                    result = kept.get(uid(row))
                    record = {"uid": uid(row), "answer_sha": answer_sha(row["answer"]), "variant": row["variant"],
                              "case": row["case"], "mode": row["mode"], "repeat": row["repeat"], "grader": model,
                              "batch": names, "rubric": rubric, "marks_found": found, "grade": result,
                              "raw": None if result is not None else raw[:2000]}
                    sink.write(json.dumps(record, ensure_ascii=False) + "\n")
                    written += result is not None
        print(f"graded {names}: {len(kept)}/{len(items)}", flush=True)

    out.parent.mkdir(parents=True, exist_ok=True)
    batches = [rows[i:i + per_call] for i in range(0, len(rows), per_call)]
    run._enough(ledger, model, len(batches), "grade batches")
    with ThreadPoolExecutor(max_workers=concurrency) as pool:
        list(pool.map(judge, batches))
    return written
