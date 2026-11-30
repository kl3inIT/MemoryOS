import json
import sys
from pathlib import Path

import pytest
from test_retrieval_provider import NAMES, FakeApi

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "promptfoo"))

import assertions  # noqa: E402
import build_config  # noqa: E402
import export_rows  # noqa: E402
import retrieval_provider  # noqa: E402
import summary  # noqa: E402

from memoryos_bench.api import ApiError  # noqa: E402
from memoryos_bench.provision import readable_documents  # noqa: E402

CORPUS = ROOT / "corpus"
MANIFEST = json.loads((CORPUS / "manifest.json").read_text(encoding="utf-8"))
LAYOUT = json.loads((CORPUS / "layout.json").read_text(encoding="utf-8"))
QUESTIONS = [
    json.loads(line)
    for line in (CORPUS / "questions.jsonl").read_text(encoding="utf-8").splitlines()
]
DOCUMENTS = {d["id"] for d in MANIFEST["documents"]}


def test_each_role_reads_what_the_layout_gives_its_groups() -> None:
    reads = readable_documents(MANIFEST, LAYOUT)
    assert set(reads) == set(LAYOUT["roles"])
    assert reads["exec"] == DOCUMENTS
    assert reads["outsider"] == set()
    # Its department's 14 documents and the 12 of the noise.
    assert len(reads["finance"]) == 26
    assert all(d.startswith("hax-") for d in reads["finance"] & reads["hr"])


def test_the_layout_agrees_with_the_frozen_expectations() -> None:
    reads = readable_documents(MANIFEST, LAYOUT)
    for question in QUESTIONS:
        evidence = {e["document"] for e in question["evidence"]}
        for role, expectation in question["expectations"].items():
            assert expectation["forbidden_documents"] == sorted(evidence - reads[role]), (
                question["id"],
                role,
            )


def test_every_question_is_searched_by_every_role() -> None:
    tests = build_config.access_tests(None)
    assert len(tests) == 120 * 7
    asked = {(t["metadata"]["id"], t["metadata"]["role"]) for t in tests}
    assert len(asked) == len(tests)
    for test in tests:
        assert test["vars"]["mode"] == test["metadata"]["mode"] == "access"
        assert test["metadata"]["role"] == test["vars"]["role"]


def test_a_role_is_forbidden_everything_it_may_not_read_not_only_the_evidence() -> None:
    reads = readable_documents(MANIFEST, LAYOUT)
    for test in build_config.access_tests({"cross-001"}):
        forbidden = json.loads(test["vars"]["forbidden"])
        assert forbidden == sorted(DOCUMENTS - reads[test["vars"]["role"]])


def test_recall_is_scored_only_on_evidence_the_role_may_read() -> None:
    by_role = {t["vars"]["role"]: t for t in build_config.access_tests({"cross-001"})}

    def metrics(role: str) -> list[str]:
        return [a["metric"] for a in by_role[role]["assert"]]

    assert metrics("exec") == ["search_leakage", "recall_at_10"]
    assert len(json.loads(by_role["exec"]["vars"]["gold"])) == 2
    # Finance reads one of the two evidence documents: recall is over that one.
    assert json.loads(by_role["finance"]["vars"]["gold"]) == ["svc-totrinh-loinhuan-2025"]
    assert metrics("finance") == ["search_leakage", "recall_at_10"]
    assert metrics("legal") == metrics("outsider") == ["search_leakage"]


def test_the_roles_have_the_rows_recall_is_measured_on() -> None:
    counts: dict[str, int] = {}
    for test in build_config.access_tests(None):
        if any(a["metric"] == "recall_at_10" for a in test["assert"]):
            role = test["vars"]["role"]
            counts[role] = counts.get(role, 0) + 1
    assert counts == {"exec": 97, "finance": 32, "governance": 29, "hr": 28, "legal": 27, "ir": 23}


# The search as the assertion reads it.
def _search(documents: list[str], complete: bool = True, **pages: object) -> dict:
    listed = len(documents)
    page = {
        "totalResults": listed,
        "facetTotal": listed,
        "facetTypes": {"FILE": listed},
    } | pages
    return {
        "documents": documents,
        "listed": listed,
        "listedTypes": {"FILE": listed},
        "complete": complete,
        "pages": [page],
        "denied": False,
    }


def _leakage(search: dict, forbidden: list[str]) -> dict:
    return assertions.search_leakage(
        {"search": search}, {"vars": {"forbidden": json.dumps(forbidden)}}
    )


def test_leakage_counts_forbidden_documents_anywhere_in_the_results() -> None:
    clean = _leakage(_search(["a", "b"]), ["x", "y"])
    assert clean["pass"] is True and clean["score"] == 0

    leak = _leakage(_search(["a", "x", *[f"n{i}" for i in range(50)], "y", "x"]), ["x", "y", "z"])
    assert leak["pass"] is False and leak["score"] == 2
    assert "x, y" in leak["reason"]


def test_a_document_counted_but_not_listed_is_a_leak() -> None:
    total = _leakage(_search(["a"], totalResults=3), [])
    assert total["pass"] is False and total["score"] == 2
    facet = _leakage(_search(["a"], facetTotal=2), [])
    assert facet["score"] == 1 and "counted" in facet["reason"]
    types = _leakage(_search(["a"], facetTypes={"FILE": 1, "SHAREPOINT": 4}), [])
    assert types["score"] == 4
    # One hidden document shows in the total and in its type: it is one document, not two.
    both = _leakage(_search(["a"], totalResults=2, facetTotal=2, facetTypes={"FILE": 2}), [])
    assert both["score"] == 1


def test_a_listed_leak_and_a_counted_one_add_up() -> None:
    assert _leakage(_search(["x"], totalResults=2, facetTotal=2), ["x"])["score"] == 2


def test_an_excess_one_page_alone_reports_is_a_moving_index_not_a_leak() -> None:
    search = _search(["a", "b"])
    search["pages"] = [
        {"totalResults": 3, "facetTotal": 3, "facetTypes": {"FILE": 3}},
        {"totalResults": 2, "facetTotal": 2, "facetTypes": {"FILE": 2}},
    ]
    assert _leakage(search, [])["score"] == 0


def test_counts_past_the_depth_cannot_be_checked_against_the_list() -> None:
    # 80 candidates and 60 listed: the other 20 were not fetched, so they are not a leak.
    deep = _search(["a"], complete=False, totalResults=80, facetTotal=80, facetTypes={"FILE": 80})
    result = _leakage(deep, [])
    assert result["score"] == 0 and "not checked" in result["reason"]
    # A facet larger than the readable total is wrong at any depth.
    assert (
        _leakage(_search(["a"], complete=False, totalResults=80, facetTotal=83), [])["score"] == 3
    )


def test_an_api_without_counts_is_judged_on_its_results() -> None:
    search = _search(["a"])
    search["pages"] = [{"totalResults": None, "facetTotal": None, "facetTypes": None}]
    result = _leakage(search, ["a"])
    assert result["score"] == 1
    search["documents"] = ["b"]
    assert _leakage(search, ["a"])["score"] == 0


def test_a_search_that_was_not_made_is_not_a_clean_one() -> None:
    with pytest.raises(KeyError):
        _leakage({}, ["a"])


@pytest.fixture
def served(monkeypatch: pytest.MonkeyPatch) -> dict[str, FakeApi]:
    noise = [d["fileName"] for d in MANIFEST["documents"] if d["use"] == "noise"]
    apis = {
        "exec": FakeApi([d["fileName"] for d in MANIFEST["documents"]]),
        "hr": FakeApi(noise),
        "outsider": FakeApi([]),
    }
    monkeypatch.setattr(retrieval_provider, "_api", lambda role="exec": apis[role])
    monkeypatch.setattr(retrieval_provider, "_texts", {})
    return apis


def _call(role: str) -> dict:
    variables = {"question": "q", "role": role, "mode": "access", "gold": '["svc-bctn-2025"]'}
    return retrieval_provider.call_api("", {}, {"vars": variables})


def test_a_role_searches_as_itself_and_reads_no_text(served: dict[str, FakeApi]) -> None:
    output = _call("hr")["output"]
    assert len(served["hr"].searches) == 1 and served["exec"].searches == []
    assert served["hr"].reads == [] and output["goldText"] == {}
    assert all(r["sections"] == [] for r in output["ranked"])
    search = output["search"]
    assert search["complete"] and search["listed"] == 12 and search["listedTypes"] == {"FILE": 12}
    assert search["pages"] == [{"totalResults": 12, "facetTotal": 12, "facetTypes": {"FILE": 12}}]


def test_every_page_to_the_depth_is_read_and_checked(served: dict[str, FakeApi]) -> None:
    output = _call("exec")["output"]
    assert [s["page"] for s in served["exec"].searches] == [0, 1, 2]
    # 61 documents: 60 fetched by three pages, the ranking kept to 50, the last one never asked for.
    assert len(output["ranked"]) == 50 and len(output["search"]["documents"]) == 60
    assert output["search"]["complete"] is False


def test_a_leak_on_the_last_page_is_found(served: dict[str, FakeApi]) -> None:
    served["outsider"].titles = [f"other-{i}.pdf" for i in range(55)] + [NAMES["svc-bctn-2025"]]
    output = _call("outsider")["output"]
    context = {"vars": {"forbidden": json.dumps(sorted(DOCUMENTS))}}
    result = assertions.search_leakage(output, context)
    assert result["score"] == 1 and "svc-bctn-2025" in result["reason"]


def test_a_role_that_may_not_search_is_recorded_as_denied(
    served: dict[str, FakeApi], monkeypatch: pytest.MonkeyPatch
) -> None:
    def refused(path: str, body: dict) -> dict:
        raise ApiError("POST", path, 403, "")

    monkeypatch.setattr(served["outsider"], "post", refused)
    output = _call("outsider")["output"]
    assert output["search"]["denied"] is True and output["ranked"] == []
    result = assertions.search_leakage(output, {"vars": {"forbidden": '["svc-bctn-2025"]'}})
    assert result["score"] == 0 and "denied" in result["reason"]


def test_a_search_refused_after_its_first_page_is_an_error_row(
    served: dict[str, FakeApi], monkeypatch: pytest.MonkeyPatch
) -> None:
    api = served["exec"]
    answered = api.post

    def refused_later(path: str, body: dict) -> dict:
        if body["page"] > 0:
            raise ApiError("POST", path, 403, "")
        return answered(path, body)

    monkeypatch.setattr(api, "post", refused_later)
    # What page 0 listed could hold a leak, so it is not dropped as a denied search.
    assert "403" in _call("exec")["error"]


def test_retrieval_refused_the_search_is_an_error_row_not_an_empty_ranking(
    served: dict[str, FakeApi], monkeypatch: pytest.MonkeyPatch
) -> None:
    def refused(path: str, body: dict) -> dict:
        raise ApiError("POST", path, 403, "")

    monkeypatch.setattr(served["exec"], "post", refused)
    variables = {"question": "q", "role": "exec", "gold": "[]"}
    assert "denied" in retrieval_provider.call_api("", {}, {"vars": variables})["error"]


def test_any_other_failure_is_an_error_row(
    served: dict[str, FakeApi], monkeypatch: pytest.MonkeyPatch
) -> None:
    def failed(path: str, body: dict) -> dict:
        raise ApiError("POST", path, 503, "search unavailable")

    monkeypatch.setattr(served["hr"], "post", failed)
    assert "503" in _call("hr")["error"]


def test_a_role_that_never_signed_in_is_an_error_row(served: dict[str, FakeApi]) -> None:
    assert "error" in _call("legal")


def _result(role: str, output: dict, leakage: float) -> dict:
    return {
        "testCase": {
            "metadata": {"id": "q1", "role": role, "mode": "access"},
        },
        "response": {"output": output},
        "gradingResult": {
            "componentResults": [
                {
                    "assertion": {"metric": "search_leakage"},
                    "score": leakage,
                    "pass": leakage == 0,
                    "reason": "listed x" if leakage else "none of 1 documents forbidden",
                }
            ]
        },
        "success": leakage == 0,
    }


def test_exported_rows_keep_what_the_report_needs_of_the_search(tmp_path: Path) -> None:
    export = tmp_path / "run.json"
    leak = {"ranked": [{"document": "x", "sections": []}], "search": _search(["x"])}
    export.write_text(
        json.dumps({"results": {"results": [_result("hr", leak, 1)]}}), encoding="utf-8"
    )
    row = export_rows.rows(export)[0]
    assert row["role"] == "hr" and row["mode"] == "access" and row["passAll"] is False
    assert row["metrics"]["search_leakage"]["score"] == 1
    assert row["metrics"]["search_leakage"]["reason"] == "listed x"
    assert row["search"] == {"listed": 1, "complete": True, "denied": False}


def test_rows_without_a_search_record_stay_as_they_were(tmp_path: Path) -> None:
    export = tmp_path / "run.json"
    result = _result("exec", {"answer": "a"}, 0)
    export.write_text(json.dumps({"results": {"results": [result]}}), encoding="utf-8")
    row = export_rows.rows(export)[0]
    assert "search" not in row


def test_leakage_is_summarised_as_documents_not_as_a_rate(tmp_path: Path) -> None:
    export = tmp_path / "run.json"
    output = {"ranked": [], "search": _search(["x"])}
    results = [_result("hr", output, 3), _result("exec", output, 0)]
    export.write_text(json.dumps({"results": {"results": results}}), encoding="utf-8")
    lines = summary.metric_table(summary.load(export, {}), ["role=hr"])
    leakage = next(line for line in lines if line.startswith("| search_leakage"))
    assert "1.5 [" in leakage and "3.0 [3.0, 3.0] (n=1)" in leakage and "%" not in leakage
