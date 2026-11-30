"""promptfoo provider for the search alone: one search as the test's role, no Chat, no query rewrite.

Retrieval asks as `exec` and returns the ranked documents to depth 50, the section texts of the first 10, and
the full indexed text of the question's gold documents, so the assertions can score ranking and extraction
from the same reply. Access asks as each role and returns the ranking without any text, with every document
the pages listed and what they counted. Speed asks for the first page alone, several times. Every row carries
the time of its calls. Which search runs (hybrid, or keyword or vector alone on the probe build) is the API's,
not the provider's.
"""

from __future__ import annotations

import json
import os
import sys
import threading
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from memoryos_bench.api import Api  # noqa: E402
from memoryos_bench.auth import RoleSession, TokenStore  # noqa: E402
from memoryos_bench.chat import manifest_id  # noqa: E402
from memoryos_bench.search import (  # noqa: E402
    DEPTH,
    PAGE_SIZE,
    Listing,
    first_page,
    search,
)

ORIGIN = os.environ.get("MEMORYOS_ORIGIN", "https://memoryos.72-62-193-33.nip.io")
HOME = Path(os.environ.get("MEMORYOS_BENCH_HOME", Path.home() / ".memoryos-bench"))
ROLE = "exec"
PASSAGE_DEPTH = 10
MANIFEST = Path(__file__).resolve().parent.parent / "corpus" / "manifest.json"

_lock = threading.Lock()
_sessions: dict[str, RoleSession] = {}
_texts: dict[str, str] = {}


def _api(role: str = ROLE) -> Api:
    with _lock:
        if role not in _sessions:
            _sessions[role] = RoleSession(TokenStore(HOME / "tokens.json"), role)
        return Api(ORIGIN, _sessions[role])


def ranked(listing: Listing, passages: int = PASSAGE_DEPTH) -> list[dict]:
    """The readable documents in search order, to DEPTH, the first with their section texts: passage recall
    reads those of the first 10 documents, and the rest would fill the export."""
    return [
        {
            "document": manifest_id(r["title"]),
            "sections": [s["content"] for s in r["sections"]] if rank <= passages else [],
        }
        for rank, r in enumerate(listing.results[:DEPTH], 1)
    ]


def indexed_text(api: Api, document: str) -> str:
    """Every passage of a manifest document as the index holds it, found by its file name."""
    with _lock:
        if document in _texts:
            return _texts[document]
    names = {d["id"]: d["fileName"] for d in json.loads(MANIFEST.read_text("utf-8"))["documents"]}
    hit, page = None, 0
    while hit is None:
        body = api.post(
            "/api/search", {"query": names[document], "page": page, "pageSize": PAGE_SIZE}
        )
        hit = next((r for r in body["results"] if manifest_id(r["title"]) == document), None)
        if not body.get("hasMore") or (page + 1) * PAGE_SIZE >= DEPTH:
            break
        page += 1
    if hit is None:
        raise LookupError(f"{document} is not searchable as {ROLE}")
    passages, cursor = [], 0
    while True:
        page = api.get(
            f"/api/chat/documents/{hit['documentId']}",
            generation=hit["generation"],
            **{"from": cursor},
        )
        passages += [p["content"] for p in page["passages"]]
        if not page.get("hasMore") or not page["passages"]:
            break
        cursor = page["passages"][-1]["ordinal"] + 1
    text = "\n".join(passages)
    with _lock:
        _texts[document] = text
    return text


def timed(listing: Listing) -> dict:
    """What a person waits for, the first page of a question, and every call behind the row."""
    return {
        "seconds": listing.calls[0]["seconds"] if listing.calls else None,
        "calls": listing.calls,
    }


def call_api(prompt: str, options: dict, context: dict) -> dict:
    variables = context.get("vars", {})
    access = variables.get("mode") == "access"
    try:
        api = _api(variables.get("role", ROLE))
        if variables.get("mode") == "speed":
            listing = first_page(api, variables["question"], int(variables["repeats"]))
            return {"output": {"ranked": []} | timed(listing)}
        # A typing variant and an access row are scored on ranking only: the question's own retrieval row
        # reads the indexed text.
        gold = [] if access or variables.get("variant") else json.loads(variables["gold"])
        texts, missing = {}, []
        for document in gold:
            # A gold document the name search cannot find is not in the index: its quotes count as lost,
            # and the ranking of the row is still scored.
            try:
                texts[document] = indexed_text(api, document)
            except LookupError:
                missing.append(document)
        listing = search(api, variables["question"])
        if listing.denied and not access:
            raise PermissionError(f"search denied to {variables.get('role', ROLE)}")
        return {
            "output": {
                "ranked": ranked(listing, 0 if access else PASSAGE_DEPTH),
                "goldText": texts,
                "missingGold": missing,
            }
            | timed(listing)
            | ({"search": listing.record()} if access else {})
        }
    except Exception as error:
        return {"error": f"{type(error).__name__}: {error}"[:500]}
