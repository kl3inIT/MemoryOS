"""One benchmark question searched through `POST /api/search`, every page to a depth."""

from __future__ import annotations

import time
from collections import Counter
from dataclasses import dataclass, field

from memoryos_bench.api import Api, ApiError
from memoryos_bench.chat import manifest_id

DEPTH = 50
PAGE_SIZE = 20


@dataclass
class Listing:
    """The results of one question, in search order, with what each page counted."""

    results: list[dict] = field(default_factory=list)
    pages: list[dict] = field(default_factory=list)
    # When each call started and how long it took, in the order they were made.
    calls: list[dict] = field(default_factory=list)
    # The last page said there is no more: every readable candidate is in `results`.
    complete: bool = False
    # The API refused the search itself; the role reads nothing through it.
    denied: bool = False

    def record(self) -> dict:
        """For the access check: every document listed, past the depth too, and the counts."""
        first_of = {r["documentId"]: r for r in self.results}
        types = Counter(t for r in first_of.values() for t in set(r.get("sourceTypes") or []))
        return {
            "documents": [manifest_id(r["title"]) for r in self.results],
            "listed": len(first_of),
            "listedTypes": dict(types),
            "complete": self.complete,
            "pages": self.pages,
            "denied": self.denied,
        }


def first_page(api: Api, query: str, repeats: int) -> Listing:
    """The first page alone, asked once and then `repeats` times more, for its time."""
    listing = Listing()
    for _ in range(1 + repeats):
        _page(api, query, 0, listing)
    return listing


def _page(api: Api, query: str, page: int, listing: Listing) -> dict:
    """One page, its call timed from sending the request to reading the answer. Every call opens
    its own connection, so the time holds the TLS handshake."""
    api.sign_in()
    at, started = time.time(), time.monotonic()
    body = api.post("/api/search", {"query": query, "page": page, "pageSize": PAGE_SIZE})
    seconds = time.monotonic() - started
    listing.calls.append({"page": page, "startedAt": round(at, 3), "seconds": round(seconds, 3)})
    return body


def search(api: Api, query: str) -> Listing:
    """Pages of results until the depth is filled or the search has no more."""
    listing = Listing()
    while len(listing.results) < DEPTH:
        try:
            body = _page(api, query, len(listing.pages), listing)
        except ApiError as error:
            # Refused after a first page: what that page listed must not be dropped as denied.
            if error.status != 403 or listing.pages:
                raise
            listing.denied = True
            break
        listing.results += body["results"]
        listing.pages.append(_counts(body))
        if not body.get("hasMore"):
            listing.complete = True
            break
    return listing


def _counts(body: dict) -> dict:
    """What a page says it counted; None where the API does not say."""
    facets = body.get("sourceFacets")
    return {
        "totalResults": body.get("totalResults"),
        "facetTotal": facets["total"] if facets else None,
        "facetTypes": {f["type"]: f["count"] for f in facets["types"]} if facets else None,
    }
