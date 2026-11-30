import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "promptfoo"))

import retrieval_provider  # noqa: E402

NAMES = {
    d["id"]: d["fileName"]
    for d in json.loads((ROOT / "corpus" / "manifest.json").read_text(encoding="utf-8"))[
        "documents"
    ]
}


class FakeApi:
    """The search API over a fixed ranking, without a network."""

    def __init__(self, titles: list[str]) -> None:
        self.titles = titles
        self.searches: list[dict] = []
        self.reads: list[str] = []

    def sign_in(self) -> None:
        return None

    def post(self, path: str, body: dict) -> dict:
        assert path == "/api/search"
        self.searches.append(body)
        start = body["page"] * body["pageSize"]
        listed = self.titles[start : start + body["pageSize"]]
        return {
            "results": [
                {
                    "documentId": f"id-{title}",
                    "generation": "g",
                    "title": title,
                    "sections": [{"content": f"text of {title}"}],
                    "sourceTypes": ["FILE"],
                }
                for title in listed
            ],
            "page": body["page"],
            "hasMore": start + len(listed) < len(self.titles),
            "totalResults": len(self.titles),
            "sourceFacets": {
                "total": len(self.titles),
                "types": [{"type": "FILE", "count": len(self.titles)}],
            },
        }

    def get(self, path: str, **query: object) -> dict:
        self.reads.append(path)
        return {"passages": [{"ordinal": 0, "content": "the indexed text"}], "hasMore": False}


@pytest.fixture
def served(monkeypatch: pytest.MonkeyPatch) -> dict[str, FakeApi]:
    """The API each role is signed in to; a role without one was not signed in."""
    apis = {"exec": FakeApi([NAMES["svc-bctn-2025"], NAMES["hax-bctn-2025"]])}
    monkeypatch.setattr(retrieval_provider, "_api", lambda role="exec": apis[role])
    monkeypatch.setattr(retrieval_provider, "_texts", {})
    return apis


def _call(**variables: object) -> dict:
    return retrieval_provider.call_api("", {}, {"vars": {"question": "q", **variables}})


def test_a_question_as_asked_reads_the_indexed_text_of_its_gold(
    served: dict[str, FakeApi],
) -> None:
    output = _call(gold=json.dumps(["svc-bctn-2025"]))["output"]
    assert [r["document"] for r in output["ranked"]] == ["svc-bctn-2025", "hax-bctn-2025"]
    assert output["goldText"] == {"svc-bctn-2025": "the indexed text"}


def test_a_typing_variant_only_searches(served: dict[str, FakeApi]) -> None:
    output = _call(gold=json.dumps(["svc-bctn-2025"]), variant="unaccented")["output"]
    assert [r["document"] for r in output["ranked"]] == ["svc-bctn-2025", "hax-bctn-2025"]
    assert output["goldText"] == {}
    assert [s["query"] for s in served["exec"].searches] == ["q"]
    assert served["exec"].reads == []


def test_sections_are_kept_for_the_documents_passage_recall_reads(
    served: dict[str, FakeApi],
) -> None:
    served["exec"].titles = [f"d{i}.pdf" for i in range(45)]
    ranked = _call(gold="[]")["output"]["ranked"]
    assert len(ranked) == 45
    assert all(r["sections"] for r in ranked[:10])
    assert not any(r["sections"] for r in ranked[10:])
