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
    broken = False  # grades come back without their facts
    only_first_row = False  # a batch call grades only its first row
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
                answer = part.split("Answer:\n<<<\n")[1].split("\n>>>")[0]
                ids = re.findall(r"\{(m\d+)\}", answer)
                # The answer's own words come back in wrong_why, so a test can tell which answer a grade belongs to.
                return {"marks": [{"id": i, "verdict": "needed" if i == "m1" else "redundant", "why": "x"} for i in ids],
                        "facts": [] if type(self).broken else [
                            {"id": "F1", "stated": True, "cited": True}, {"id": "F2", "stated": True, "cited": True},
                            {"id": "F3", "stated": False, "cited": False}],
                        "other_document_facts": [], "shared": [], "collected": [], "tables": [],
                        "wrong": False, "wrong_why": answer, "names_gap": None}
            rows = re.split(r"=== Row ([A-Z]) ===\n", content)
            graded = [{"row": label, **verdict(part)} for label, part in zip(rows[1::2], rows[2::2])]
            reply = verdict(content) if len(rows) == 1 else {"rows": graded[:1] if type(self).only_first_row else graded}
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
    import urllib.request
    server = ThreadingHTTPServer(("127.0.0.1", 0), _Gateway)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setenv("MEMORYOS_BENCH_GATEWAY_URL", f"http://127.0.0.1:{server.server_port}")
    monkeypatch.setenv("MEMORYOS_BENCH_GATEWAY_KEY", "test")
    # Straight to the loopback server, whatever proxy the machine's environment names.
    monkeypatch.setattr(gateway, "_opener", urllib.request.build_opener(urllib.request.ProxyHandler({})), raising=False)
    _Gateway.limited = False
    _Gateway.broken = False
    _Gateway.only_first_row = False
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
        assert not re.findall(r"\b(old|new)\b", prompt.lower())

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
    # A hand check can also overrule the grader's "wrong", either way.
    adjust.write_text(json.dumps({"rows": [{"variant": "old", "case": "vi-single-fact", "mode": "standard", "repeat": 1,
                                            "wrong": True}]}), encoding="utf-8")
    rows = {r["mode"]: r for r in report.load([answers], [grades], CASES, adjust)}
    assert rows["standard"]["m_wrong"] is True and rows["standard"]["m_wrong_grader"] is False
    assert rows["grounded"]["m_wrong"] is False


def test_two_answers_graded_in_one_call_each_get_their_own_grade(fake_gateway: type[_Gateway], tmp_path: Path) -> None:
    ledger = gateway.Ledger(tmp_path / "calls.jsonl", 400)
    old = _requests(tmp_path / "requests.json")
    answers, grades = tmp_path / "answers.jsonl", tmp_path / "grades.jsonl"
    run.run({"old": old, "new": old}, answers, model="sonnet", repeats=1, ledger=ledger, only={"vi-single-fact"})
    # Four different answers, so a grade given to the wrong row shows.
    rows = [json.loads(line) for line in answers.read_text(encoding="utf-8").splitlines()]
    for index, row in enumerate(rows):
        row["answer"] = f"Câu trả lời số {index} [1]." + " Thêm [1]." * index
    answers.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), encoding="utf-8")
    fake_gateway.seen = []
    assert grade.grade([answers], CASES, {"old": old, "new": old}, grades, model="judge", wire="openai", ledger=ledger,
                       per_call=2) == 4
    assert len(fake_gateway.seen) == 2 and ledger.count("judge") == 2
    rows = [json.loads(line) for line in grades.read_text(encoding="utf-8").splitlines()]
    assert len({r["batch"] for r in rows}) == 2
    by_key = {(r["variant"], r["mode"]): r for r in [json.loads(line) for line in answers.read_text(encoding="utf-8").splitlines()]}
    for graded in rows:
        answer = by_key[(graded["variant"], graded["mode"])]["answer"]
        assert graded["grade"]["wrong_why"] == marks.annotate(answer)[0]
        assert [m["id"] for m in graded["grade"]["marks"]] == [f"m{i + 1}" for i in range(answer.count("[1]"))]


# --- Review of PR #1010 (CodeRabbit, 2026-11-30): each test below failed before its fix. ---------------------------

def test_marks_take_only_ascii_digits_as_citation_gate_does() -> None:
    # CitationGate's Java \d is [0-9]; Python's \d on str also takes full-width digits.
    assert marks.marks("Xem [１] và [2].") == [2]
    assert marks.uncited("Chỉ có [１].", 2)


def test_the_gateway_url_and_key_come_from_one_pair(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in ("MEMORYOS_BENCH_GATEWAY_URL", "MEMORYOS_BENCH_GATEWAY_KEY", "ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("ANTHROPIC_BASE_URL", "https://a.example")
    monkeypatch.setenv("ANTHROPIC_AUTH_TOKEN", "a-key")
    assert gateway.endpoint() == ("https://a.example", "a-key")
    # Only the bench URL: the Anthropic token must not go to it.
    monkeypatch.setenv("MEMORYOS_BENCH_GATEWAY_URL", "https://bench.example")
    with pytest.raises(SystemExit):
        gateway.endpoint()
    monkeypatch.setenv("MEMORYOS_BENCH_GATEWAY_KEY", "bench-key")
    assert gateway.endpoint() == ("https://bench.example", "bench-key")
    monkeypatch.delenv("MEMORYOS_BENCH_GATEWAY_URL")
    with pytest.raises(SystemExit):
        gateway.endpoint()


def _reserve_many(path: str, cap: int, count: int) -> int:
    import time
    ledger = gateway.Ledger(Path(path), cap)
    counted = ledger.count

    def slow_count(model: str) -> int:
        # Widen the window between counting the calls and writing the new one, as a busy machine would.
        found = counted(model)
        time.sleep(0.002)
        return found

    ledger.count = slow_count  # type: ignore[method-assign]
    taken = 0
    for _ in range(count):
        try:
            ledger.reserve("m", "p")
            taken += 1
        except gateway.CapReached:
            pass
    return taken


def test_the_cap_holds_across_processes_sharing_one_ledger(tmp_path: Path) -> None:
    import multiprocessing
    path = tmp_path / "calls.jsonl"
    with multiprocessing.get_context("fork").Pool(8) as pool:
        taken = pool.starmap(_reserve_many, [(str(path), 200, 60)] * 8)
    assert sum(taken) == 200
    assert gateway.Ledger(path, 200).count("m") == 200


def test_only_one_process_runs_against_a_ledger_at_a_time(tmp_path: Path) -> None:
    ledger = gateway.Ledger(tmp_path / "calls.jsonl", 10)
    with ledger.session():
        with pytest.raises(SystemExit):
            with gateway.Ledger(tmp_path / "calls.jsonl", 10).session():
                pass
    with gateway.Ledger(tmp_path / "calls.jsonl", 10).session():
        pass


class _Scripted(BaseHTTPRequestHandler):
    """Answers each POST with the next scripted reply: (status, raw body bytes, delay seconds)."""
    script: list[tuple[int, bytes, float]] = []
    seen: list[dict] = []
    lock = threading.Lock()

    def do_POST(self) -> None:  # noqa: N802
        import time
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        with type(self).lock:
            type(self).seen.append(body)
            status, raw, delay = type(self).script.pop(0) if type(self).script else (500, b"{}", 0)
        time.sleep(delay)
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def log_message(self, *args: object) -> None:
        pass


@pytest.fixture
def scripted(monkeypatch: pytest.MonkeyPatch):
    import urllib.request
    server = ThreadingHTTPServer(("127.0.0.1", 0), _Scripted)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setenv("MEMORYOS_BENCH_GATEWAY_URL", f"http://127.0.0.1:{server.server_port}")
    monkeypatch.setenv("MEMORYOS_BENCH_GATEWAY_KEY", "test")
    monkeypatch.setattr(gateway, "_opener", urllib.request.build_opener(urllib.request.ProxyHandler({})), raising=False)
    _Scripted.script = []
    _Scripted.seen = []
    yield _Scripted
    server.shutdown()


def _ok(text: str = "14 ngày [1].") -> tuple[int, bytes, float]:
    return 200, json.dumps({"content": [{"type": "text", "text": text}], "stop_reason": "end_turn",
                            "usage": {"input_tokens": 10, "output_tokens": 5}}).encode(), 0


def test_no_request_starts_after_another_worker_was_rate_limited(scripted: type[_Scripted], tmp_path: Path) -> None:
    # Worker 1 waits for a 503; meanwhile worker 2 is rate limited. Worker 1 must not retry, nor anyone go on.
    scripted.script = [(503, b'{"error":{"message":"busy"}}', 0.6), (429, b'{"error":{"type":"rate_limit_error"}}', 0)]
    ledger = gateway.Ledger(tmp_path / "calls.jsonl", 400)
    answers = tmp_path / "answers.jsonl"
    run.run({"old": _requests(tmp_path / "requests.json")}, answers, model="m", repeats=2, ledger=ledger)
    assert len(scripted.seen) == 2
    assert ledger.stopped()
    # The stop holds for the whole run: a later command, of any kind, sends nothing either.
    scripted.script = [_ok()]
    with pytest.raises(SystemExit, match="stopped"):
        run.run({"old": _requests(tmp_path / "requests.json")}, answers, model="m", repeats=2, ledger=ledger)
    with pytest.raises(gateway.Stopped):
        gateway.post("/v1/messages", {"model": "grader"}, ledger=ledger, purpose="grade x")
    assert len(scripted.seen) == 2


def test_a_refused_request_stops_the_run_without_a_retry(scripted: type[_Scripted], tmp_path: Path) -> None:
    scripted.script = [(403, b'{"error":{"type":"permission_error","message":"model not allowed"}}', 0), _ok(), _ok()]
    ledger = gateway.Ledger(tmp_path / "calls.jsonl", 400)
    run.run({"old": _requests(tmp_path / "requests.json")}, tmp_path / "a.jsonl", model="m", repeats=1, ledger=ledger,
            concurrency=1)
    assert len(scripted.seen) == 1 and ledger.stopped() and ledger.count("m") == 1


def test_a_reply_that_is_not_a_json_object_is_counted_kept_and_retried_once(scripted: type[_Scripted], tmp_path: Path) -> None:
    scripted.script = [(200, b"<html>gateway</html>", 0), (200, b"[1, 2]", 0)]
    ledger = gateway.Ledger(tmp_path / "calls.jsonl", 400)
    answers = tmp_path / "a.jsonl"
    run.run({"old": _requests(tmp_path / "requests.json")}, answers, model="m", repeats=1, ledger=ledger,
            only={"vi-single-fact"}, concurrency=1)
    # One mode: two bad bodies, one retry; the other mode gets the default 500 twice. Nothing crashed.
    assert ledger.count("m") == 4
    rows = [json.loads(line) for line in answers.read_text(encoding="utf-8").splitlines()]
    assert [r["answer"] for r in rows] == [None, None]
    assert rows[0]["error"]["type"] == "invalid_body"


def test_a_resumed_run_refuses_rows_answered_by_another_model_or_request(fake_gateway: type[_Gateway], tmp_path: Path) -> None:
    ledger = gateway.Ledger(tmp_path / "calls.jsonl", 400)
    requests = _requests(tmp_path / "requests.json")
    answers = tmp_path / "answers.jsonl"
    run.run({"old": requests}, answers, model="model-a", repeats=1, ledger=ledger)
    with pytest.raises(ValueError, match="another model or request"):
        run.run({"old": requests}, answers, model="model-b", repeats=1, ledger=ledger)
    changed = json.loads(requests.read_text(encoding="utf-8"))
    changed[0]["request"]["system"] = "# Tools, changed"
    requests.write_text(json.dumps(changed), encoding="utf-8")
    with pytest.raises(ValueError, match="another model or request"):
        run.run({"old": requests}, answers, model="model-a", repeats=1, ledger=ledger)
    assert ledger.count("model-b") == 0


def test_both_prompts_must_cover_the_same_cases_and_modes(fake_gateway: type[_Gateway], tmp_path: Path) -> None:
    both = _requests(tmp_path / "both.json")
    one = tmp_path / "one.json"
    one.write_text(json.dumps(json.loads(both.read_text(encoding="utf-8"))[:1]), encoding="utf-8")
    ledger = gateway.Ledger(tmp_path / "calls.jsonl", 400)
    for variants in ({"old": one, "new": both}, {"old": both, "new": one}):
        with pytest.raises(ValueError, match="same cases and modes"):
            run.run(variants, tmp_path / "a.jsonl", model="m", repeats=1, ledger=ledger)
    assert not fake_gateway.seen


def _empty_then_search(tmp_path: Path, scripted: type[_Scripted]) -> tuple[Path, Path, gateway.Ledger]:
    requests = _requests(tmp_path / "requests.json")
    answers = tmp_path / "answers.jsonl"
    ledger = gateway.Ledger(tmp_path / "calls.jsonl", 400)
    scripted.script = [_ok(""), _ok("")]
    run.run({"old": requests}, answers, model="m", repeats=1, ledger=ledger, concurrency=1)
    return requests, answers, ledger


def _search() -> tuple[int, bytes, float]:
    return 200, json.dumps({"content": [{"type": "tool_use", "id": "t9", "name": "search_knowledge", "input": {"queries": ["x"]}}],
                            "stop_reason": "tool_use", "usage": {"input_tokens": 100, "output_tokens": 7}}).encode(), 0


def test_again_keeps_the_usage_of_both_calls(scripted: type[_Scripted], tmp_path: Path) -> None:
    requests, answers, ledger = _empty_then_search(tmp_path, scripted)
    scripted.script = [_search(), _ok(), _search(), _ok()]
    assert run.again({"old": requests}, answers, model="m", ledger=ledger) == 2
    row = json.loads(answers.read_text(encoding="utf-8").splitlines()[0])
    assert [c["output_tokens"] for c in row["cycle_usage"]] == [7, 5]
    assert row["output_tokens"] == 5  # the final inference, comparable with rows answered in one inference


def test_a_failed_again_keeps_the_row_for_the_next_again(scripted: type[_Scripted], tmp_path: Path) -> None:
    requests, answers, ledger = _empty_then_search(tmp_path, scripted)
    scripted.script = [_search(), (503, b'{"error":{"message":"busy"}}', 0), _search(), _search()]
    run.again({"old": requests}, answers, model="m", ledger=ledger)
    rows = [json.loads(line) for line in answers.read_text(encoding="utf-8").splitlines()]
    assert all(r["answer"] == "" and "extra_search" not in r and r["again_failed"] for r in rows)
    scripted.script = [_search(), _ok(), _search(), _ok()]
    assert run.again({"old": requests}, answers, model="m", ledger=ledger) == 2
    rows = [json.loads(line) for line in answers.read_text(encoding="utf-8").splitlines()]
    assert all(r["answer"] == "14 ngày [1]." and "extra_search" in r for r in rows)


def test_again_replaces_the_answer_file_atomically(scripted: type[_Scripted], tmp_path: Path,
                                                   monkeypatch: pytest.MonkeyPatch) -> None:
    requests, answers, ledger = _empty_then_search(tmp_path, scripted)
    before = answers.read_text(encoding="utf-8")
    scripted.script = [_search(), _ok()]

    def broken(*args: object, **kwargs: object) -> None:
        raise OSError("disk full")

    monkeypatch.setattr(run.os, "replace", broken)
    with pytest.raises(OSError):
        run.again({"old": requests}, answers, model="m", ledger=ledger)
    assert answers.read_text(encoding="utf-8") == before
    assert [p.name for p in tmp_path.iterdir() if p.name.startswith("answers")] == ["answers.jsonl"]


def _found(*ids: str) -> list[dict]:
    return [{"id": i, "source": 1} for i in ids]


def test_a_grade_with_a_wrong_structure_is_not_complete() -> None:
    case = {"labels": {"facts": [{"id": "F1"}]}}
    good = {"marks": [{"id": "m1", "verdict": "needed"}], "facts": [{"id": "F1", "stated": True, "cited": True}],
            "other_document_facts": [], "wrong": False, "names_gap": None}
    assert grade.complete(good, _found("m1"), case)
    for broken in (
        {**good, "marks": [{"id": "m1", "verdict": "needed"}, {"id": "m1", "verdict": "redundant"}]},
        {**good, "facts": [{"id": "F1"}]},
        {**good, "facts": [{"id": "F1", "stated": True, "cited": True}, {"id": "F1", "stated": False, "cited": False}]},
        {**good, "marks": None},
        {**good, "facts": "F1"},
        {**good, "wrong": "no"},
        {**good, "other_document_facts": [{"text": "x"}]},
        [good],
    ):
        assert not grade.complete(broken, _found("m1"), case)


def test_rows_without_a_usable_grade_are_graded_again(fake_gateway: type[_Gateway], tmp_path: Path) -> None:
    ledger = gateway.Ledger(tmp_path / "calls.jsonl", 400)
    old = _requests(tmp_path / "requests.json")
    answers, grades = tmp_path / "answers.jsonl", tmp_path / "grades.jsonl"
    run.run({"old": old}, answers, model="m", repeats=1, ledger=ledger)
    fake_gateway.broken = True
    grade.grade([answers], CASES, {"old": old}, grades, model="judge", wire="openai", ledger=ledger)
    assert all(json.loads(line)["grade"] is None for line in grades.read_text(encoding="utf-8").splitlines())
    fake_gateway.broken = False
    assert grade.grade([answers], CASES, {"old": old}, grades, model="judge", wire="openai", ledger=ledger) == 2
    rows = report.load([answers], [grades], CASES)
    assert all(r["grade"] for r in rows)


def test_a_partly_graded_batch_keeps_its_valid_grades_and_retries_only_the_rest(
        fake_gateway: type[_Gateway], tmp_path: Path) -> None:
    ledger = gateway.Ledger(tmp_path / "calls.jsonl", 400)
    old = _requests(tmp_path / "requests.json")
    answers, grades = tmp_path / "answers.jsonl", tmp_path / "grades.jsonl"
    run.run({"old": old}, answers, model="m", repeats=1, ledger=ledger)
    fake_gateway.seen = []
    fake_gateway.only_first_row = True  # each call grades only its first row
    grade.grade([answers], CASES, {"old": old}, grades, model="judge", wire="openai", ledger=ledger, per_call=2)
    lines = [json.loads(line) for line in grades.read_text(encoding="utf-8").splitlines()]
    assert len(fake_gateway.seen) == 2 and all(line["grade"] for line in lines) and len(lines) == 2
    # The retry asked about the missing row alone.
    assert fake_gateway.seen[1]["messages"][1]["content"].count("Mark ids to judge") == 1


def test_a_grade_belongs_to_the_answer_text_it_graded(fake_gateway: type[_Gateway], tmp_path: Path) -> None:
    ledger = gateway.Ledger(tmp_path / "calls.jsonl", 400)
    old = _requests(tmp_path / "requests.json")
    answers, grades = tmp_path / "answers.jsonl", tmp_path / "grades.jsonl"
    run.run({"old": old}, answers, model="m", repeats=1, ledger=ledger)
    grade.grade([answers], CASES, {"old": old}, grades, model="judge", wire="openai", ledger=ledger)
    rows = [json.loads(line) for line in answers.read_text(encoding="utf-8").splitlines()]
    rows[0]["answer"] = "Một câu trả lời khác [1]."
    answers.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), encoding="utf-8")
    loaded = {r["mode"]: r for r in report.load([answers], [grades], CASES)}
    assert loaded[rows[0]["mode"]]["grade"] is None and loaded[rows[1]["mode"]]["grade"]
    fake_gateway.seen = []
    assert grade.grade([answers], CASES, {"old": old}, grades, model="judge", wire="openai", ledger=ledger) == 1
    assert "Một câu trả lời khác" in json.dumps(fake_gateway.seen[0], ensure_ascii=False)


def _decided(rows: list[dict]) -> str:
    return report.decision(rows, expected={("c", "grounded", 1), ("c", "standard", 1)})


def test_the_decision_is_undetermined_when_an_answer_or_a_grade_is_missing() -> None:
    def row(variant: str, mode: str, wrong: int, graded: bool = True) -> dict:
        return {"variant": variant, "case": "c", "mode": mode, "repeat": 1, "split": "heldout", "uncovered_case": False,
                "grade": {"x": 1} if graded else None, "m_wrong": wrong, "m_uncited_facts": 0, "m_unsupported": 0,
                "m_uncited_refusal": False}
    full = [row(v, m, 0) for v in ("old", "new") for m in ("grounded", "standard")]
    assert "**Decision rule holds.**" in _decided(full)
    # The new prompt's wrong answer is ungraded: 1 -> 0 must not read as a pass.
    partial = [row("old", "grounded", 1), row("new", "grounded", 1, graded=False)] + full[2:]
    assert "undetermined" in _decided(partial)
    assert "undetermined" in _decided([r for r in full if not (r["variant"] == "new" and r["mode"] == "standard")])
    assert "undetermined" in report.decision([], expected={("c", "grounded", 1)})


def test_per_call_below_one_is_refused(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    from citation_density import __main__ as cli
    for value in ("0", "-1"):
        monkeypatch.setattr("sys.argv", ["citation_density", "grade", "--answers", "a", "--variant", "old=r",
                                         "--cases", "c", "--out", "o", "--ledger", str(tmp_path / "l"), "--per-call", value])
        with pytest.raises(SystemExit) as stopped:
            cli.main()
        assert stopped.value.code == 2


def test_a_run_whose_calls_left_cannot_cover_it_does_not_start(fake_gateway: type[_Gateway], tmp_path: Path) -> None:
    ledger = gateway.Ledger(tmp_path / "calls.jsonl", 3)
    with pytest.raises(SystemExit, match="4 answers need at least 4 calls; 3 of 3 are left"):
        run.run({"old": _requests(tmp_path / "requests.json")}, tmp_path / "a.jsonl", model="m", repeats=2, ledger=ledger)
    assert not fake_gateway.seen and ledger.count("m") == 0


def test_reuse_copies_an_earlier_rounds_rows_only_when_request_model_and_ledger_match(tmp_path: Path) -> None:
    from citation_density import reuse
    before = _requests(tmp_path / "before.json")
    after = tmp_path / "after.json"
    entries = json.loads(before.read_text(encoding="utf-8"))
    after.write_text(json.dumps([{**e, "split": "tune"} for e in entries]), encoding="utf-8")
    answers, ledger = tmp_path / "answers.jsonl", tmp_path / "calls.jsonl"
    rows = [{"variant": "old", "case": "vi-single-fact", "mode": m, "repeat": 1, "answer": "14 ngày [1].", "status": 200,
             "split": "heldout"} for m in ("grounded", "standard")]
    answers.write_text("".join(json.dumps(r) + "\n" for r in rows), encoding="utf-8")
    ledger.write_text("".join(json.dumps({"model": "opus", "purpose": f"answer old vi-single-fact {m} r1"}) + "\n"
                              for m in ("grounded", "standard")), encoding="utf-8")
    args = {"source_answers": answers, "source_ledger": ledger, "source_requests": before, "target_requests": after,
            "variant": "old", "repeats": 1, "label": "round2"}
    with pytest.raises(SystemExit, match="not opus-b"):
        reuse.check_and_copy(**args, out=tmp_path / "x.jsonl", model="opus-b")
    changed = [{**e, "request": {**e["request"], "system": "other"}} for e in entries]
    after.write_text(json.dumps(changed), encoding="utf-8")
    with pytest.raises(SystemExit, match="request or evidence differs"):
        reuse.check_and_copy(**args, out=tmp_path / "x.jsonl", model="opus")
    after.write_text(json.dumps([{**e, "split": "tune"} for e in entries]), encoding="utf-8")
    out = tmp_path / "reused.jsonl"
    assert reuse.check_and_copy(**args, out=out, model="opus") == 2
    copied = [json.loads(line) for line in out.read_text(encoding="utf-8").splitlines()]
    assert {r["split"] for r in copied} == {"tune"} and {r["reused_from"] for r in copied} == {"round2"}
    # A run resumes past the reused rows (same model and request) and asks nothing.
    assert run.done_keys(out, {("old", r["case"], r["mode"], 1): ("opus", r["request_sha"]) for r in copied}) == {
        ("old", "vi-single-fact", "grounded", 1), ("old", "vi-single-fact", "standard", 1)}


def test_a_round_3_grade_needs_its_shared_collected_and_tables_lists() -> None:
    case = {"labels": {"facts": [{"id": "F1"}]}}
    good = {"marks": [{"id": "m1", "verdict": "needed"}], "facts": [{"id": "F1", "stated": True, "cited": True}],
            "other_document_facts": [], "shared": [{"mark": "m1", "where": "list_item", "facts": ["F1", "x"]}],
            "collected": [], "tables": [{"sources": [1], "cited_by": "introduction"}], "wrong": False, "names_gap": None}
    assert grade.complete(good, _found("m1"), case, "round3")
    assert not grade.complete({**good, "tables": None}, _found("m1"), case, "round3")
    assert not grade.complete({**good, "tables": [{"sources": [1], "cited_by": "footnote"}]}, _found("m1"), case, "round3")
    assert not grade.complete({**good, "shared": [{"mark": "m1", "where": "table"}]}, _found("m1"), case, "round3")
    # Round 2's grades never had these lists.
    assert grade.complete({k: v for k, v in good.items() if k not in ("shared", "collected", "tables")}, _found("m1"), case)
    rows = report.measure({"answer": "A [1].", "sources": 1, "mode": "grounded", "grade": good}, case)
    assert rows["m_shared_items"] == 1 and rows["m_tables_one_source_off_source_line"] == 1
