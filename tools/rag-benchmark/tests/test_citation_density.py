import json
import re
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

from citation_density import gateway, grade, marks, report, run

ROOT = Path(__file__).resolve().parents[3]
CASES = ROOT / "tools/rag-benchmark/citation_density/cases.json"


def _requests(path: Path) -> Path:
    """One case in both modes, shaped as CitationBenchRequestsTest writes it."""
    entries = []
    for mode in ("grounded", "standard"):
        entries.append({
            "case": "vi-single-fact", "mode": mode, "split": "tune", "kind": "single_fact", "lang": "vi",
            "sources": [{"n": 1, "kind": "document", "title": "Quy chế", "text": "14 ngày; +1 ngày mỗi 5 năm"},
                        {"n": 2, "kind": "document", "title": "Công tác phí", "text": "350.000 đồng"}],
            "request": {"system": "# Tools", "tools": [{"name": "search_knowledge", "input_schema": {"type": "object"}}],
                        "messages": [{"role": "user", "content": [{"type": "text", "text": "Bao nhiêu ngày?"}]},
                                     {"role": "assistant", "content": [{"type": "tool_use", "id": "t", "name": "search_knowledge", "input": {}}]},
                                     {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "t", "content": "[1] Quy chế"},
                                                                  {"type": "text", "text": "<system-reminder>\ncite\n</system-reminder>"}]}]}})
    path.write_text(json.dumps(entries, ensure_ascii=False), encoding="utf-8")
    return path


def test_marks_follow_the_citation_gate_pattern_and_group_side_by_side_marks() -> None:
    text = "Năm 2024 là 8,0 tỷ [1]. Năm 2025 là 9,2 tỷ [2], [1] và [3][4]. Tổng [99999] [123456]"
    assert marks.marks(text) == [1, 2, 1, 3, 4, 99999]
    assert marks.groups(text) == [(1,), (2, 1), (3, 4), (99999,)]


def test_a_group_repeating_the_one_before_is_counted_whatever_its_order() -> None:
    assert marks.repeats_of_previous("A [2]. B [2]. C [1][2]. D [2][1]. E [3]") == 2


def test_a_grounded_answer_without_a_registered_mark_is_the_uncited_refusal() -> None:
    assert marks.uncited("Tài liệu không đề cập.", 2)
    assert marks.uncited("Xem [3].", 2)
    assert not marks.uncited("14 ngày [1].", 2)


def test_annotation_tags_every_mark_in_order() -> None:
    tagged, found = marks.annotate("A [1]. B [2][1].")
    assert tagged == "A [1]{m1}. B [2]{m2}[1]{m3}."
    assert [m["source"] for m in found] == [1, 2, 1]


def test_the_ledger_refuses_a_call_past_the_cap(tmp_path: Path) -> None:
    ledger = gateway.Ledger(tmp_path / "calls.jsonl", 2)
    ledger.reserve("m", "a")
    ledger.reserve("other", "b")
    ledger.reserve("m", "c")
    with pytest.raises(gateway.CapReached):
        ledger.reserve("m", "d")
    assert ledger.count("other") == 1


class _Gateway(BaseHTTPRequestHandler):
    answer = "Nhân viên chính thức được nghỉ 14 ngày [1]. Thêm 1 ngày mỗi 5 năm [1]."
    limited = False
    seen: list[dict] = []

    def do_POST(self) -> None:  # noqa: N802 - http.server's name
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        type(self).seen.append(body)
        if type(self).limited:
            self._send(429, {"error": {"type": "rate_limit_error", "message": "limited"}})
        elif self.path == "/v1/messages":
            self._send(200, {"content": [{"type": "text", "text": type(self).answer}], "stop_reason": "end_turn",
                             "usage": {"input_tokens": 100, "output_tokens": 20}})
        else:
            content = body["messages"][1]["content"]

            def verdict(part: str) -> dict:
                ids = re.findall(r"\{(m\d+)\}", part.split("Answer:\n<<<")[1])
                return {"marks": [{"id": i, "verdict": "needed" if i == "m1" else "redundant", "why": "x"} for i in ids],
                        "facts": [{"id": "F1", "stated": True, "cited": True}, {"id": "F2", "stated": True, "cited": True},
                                  {"id": "F3", "stated": False, "cited": False}],
                        "other_document_facts": [], "wrong": False, "wrong_why": "", "names_gap": None}
            rows = re.split(r"=== Row ([A-Z]) ===\n", content)
            reply = verdict(content) if len(rows) == 1 else \
                {"rows": [{"row": label, **verdict(part)} for label, part in zip(rows[1::2], rows[2::2])]}
            self._send(200, {"choices": [{"message": {"content": "```json\n" + json.dumps(reply) + "\n```"}}]})

    def _send(self, status: int, payload: dict) -> None:
        data = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args: object) -> None:
        pass


@pytest.fixture
def fake_gateway(monkeypatch: pytest.MonkeyPatch):
    server = ThreadingHTTPServer(("127.0.0.1", 0), _Gateway)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setenv("MEMORYOS_BENCH_GATEWAY_URL", f"http://127.0.0.1:{server.server_port}")
    monkeypatch.setenv("MEMORYOS_BENCH_GATEWAY_KEY", "test")
    _Gateway.limited = False
    _Gateway.seen = []
    yield _Gateway
    server.shutdown()


def test_answer_grade_and_report_run_end_to_end_without_telling_the_grader_the_prompt(
        fake_gateway: type[_Gateway], tmp_path: Path) -> None:
    ledger = gateway.Ledger(tmp_path / "calls.jsonl", 400)
    old = _requests(tmp_path / "requests.json")
    answers = tmp_path / "answers.jsonl"
    written = run.run({"old": old, "new": old}, answers, model="sonnet", repeats=2, ledger=ledger,
                      only={"vi-single-fact"})
    assert written == 8  # 2 modes x 2 variants x 2 repeats
    sent = fake_gateway.seen[0]
    assert sent["tool_choice"] == {"type": "none"} and sent["max_tokens"] == run.MAX_TOKENS
    assert sent["messages"][-1]["content"][-1]["text"].startswith("<system-reminder>")
    # A resumed run asks nothing already answered.
    assert run.run({"old": old, "new": old}, answers, model="sonnet", repeats=2, ledger=ledger,
                   only={"vi-single-fact"}) == 0

    grades = tmp_path / "grades.jsonl"
    fake_gateway.seen = []
    assert grade.grade([answers], CASES, {"old": old, "new": old}, grades, model="judge", wire="openai",
                       ledger=ledger) == 8
    for body in fake_gateway.seen:
        prompt = json.dumps(body)
        assert "old" not in re.findall(r"\b(old|new)\b", prompt.lower())

    rows = report.load([answers], [grades], CASES)
    assert {r["m_redundant"] for r in rows} == {1}
    text = report.report(rows, ["old", "new"])
    assert "| Marks per answer | 2.00 (2.00–2.00) | 2.00 (2.00–2.00) |" in text
    assert "| Redundant marks (grader) | 2 (1–1) | 2 (1–1) |" in text
    assert ledger.count("sonnet") == 8 and ledger.count("judge") == 8


def test_a_rate_limit_stops_the_run_and_keeps_the_rows_already_written(
        fake_gateway: type[_Gateway], tmp_path: Path) -> None:
    fake_gateway.limited = True
    answers = tmp_path / "answers.jsonl"
    written = run.run({"old": _requests(tmp_path / "requests.json")}, answers, model="sonnet", repeats=1, ledger=gateway.Ledger(tmp_path / "l", 400),
                      only={"vi-single-fact"}, concurrency=1)
    assert written == 0
    assert len(fake_gateway.seen) == 1


def test_the_next_cycle_moves_the_same_reminder_after_the_search_that_found_nothing(tmp_path: Path) -> None:
    request = json.loads(_requests(tmp_path / "requests.json").read_text(encoding="utf-8"))[0]["request"]
    assistant = [{"type": "thinking", "thinking": "", "signature": "s"},
                 {"type": "tool_use", "id": "t2", "name": "search_knowledge", "input": {"queries": ["phụ cấp"]}}]
    following = run.next_cycle(request, assistant)
    assert following["messages"][-2] == {"role": "assistant", "content": assistant}
    last = following["messages"][-1]["content"]
    assert last[0] == {"type": "tool_result", "tool_use_id": "t2", "content": run.NO_EVIDENCE["search_knowledge"]}
    assert last[-1]["text"].startswith("<system-reminder>")
    # The earlier turn no longer carries the reminder, and the original request is left as it was.
    assert all(block.get("type") != "text" for block in following["messages"][2]["content"])
    assert request["messages"][-1]["content"][-1]["text"].startswith("<system-reminder>")


def test_a_list_item_holding_two_labelled_facts_with_one_mark_is_a_rule_3_candidate() -> None:
    from citation_density import regrade
    row = {"variant": "new", "case": "vi-heldout-security-rules", "mode": "grounded", "repeat": 1,
           "answer": "- Mật khẩu dài ít nhất 12 ký tự, có chữ hoa và chữ số [1].\n- Đổi sau mỗi 90 ngày [1].\n"
                     "Mật khẩu dài 12 ký tự, có chữ hoa [1]."}
    found = regrade.candidates([row])
    assert len(found) == 1 and "facts=['F1', 'F2']|marks=1" in found[0]


def test_the_hand_regrade_adds_uncited_facts_to_the_graded_row(fake_gateway: type[_Gateway], tmp_path: Path) -> None:
    ledger = gateway.Ledger(tmp_path / "calls.jsonl", 400)
    old = _requests(tmp_path / "requests.json")
    answers, grades = tmp_path / "answers.jsonl", tmp_path / "grades.jsonl"
    run.run({"old": old}, answers, model="sonnet", repeats=1, ledger=ledger, only={"vi-single-fact"})
    grade.grade([answers], CASES, {"old": old}, grades, model="judge", wire="openai", ledger=ledger)
    adjust = tmp_path / "hand-regrade.json"
    adjust.write_text(json.dumps({"rows": [{"variant": "old", "case": "vi-single-fact", "mode": "grounded", "repeat": 1,
                                            "uncited": ["F2"]}]}), encoding="utf-8")
    rows = {r["mode"]: r for r in report.load([answers], [grades], CASES, adjust)}
    assert rows["grounded"]["m_uncited_facts"] == 1 and rows["grounded"]["m_uncited_facts_grader"] == 0
    assert rows["standard"]["m_uncited_facts"] == 0
    assert "| grounded | 0 / 1 |" in report.uncited_overall(list(rows.values()), ["old"])


def test_two_answers_graded_in_one_call_each_get_their_own_grade(fake_gateway: type[_Gateway], tmp_path: Path) -> None:
    ledger = gateway.Ledger(tmp_path / "calls.jsonl", 400)
    old = _requests(tmp_path / "requests.json")
    answers, grades = tmp_path / "answers.jsonl", tmp_path / "grades.jsonl"
    run.run({"old": old, "new": old}, answers, model="sonnet", repeats=1, ledger=ledger, only={"vi-single-fact"})
    fake_gateway.seen = []
    assert grade.grade([answers], CASES, {"old": old, "new": old}, grades, model="judge", wire="openai", ledger=ledger,
                       per_call=2) == 4
    assert len(fake_gateway.seen) == 2 and ledger.count("judge") == 2
    rows = [json.loads(line) for line in grades.read_text(encoding="utf-8").splitlines()]
    assert all(r["grade"] and r["grade"]["marks"][0]["id"] == "m1" for r in rows)
    assert len({r["batch"] for r in rows}) == 2
