"""One benchmark question searched through `POST /api/search`, every page to a depth."""

from __future__ import annotations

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


def search(api: Api, query: str) -> Listing:
    """Pages of results until the depth is filled or the search has no more."""
    listing = Listing()
    while len(listing.results) < DEPTH:
        try:
            body = api.post(
                "/api/search",
                {"query": query, "page": len(listing.pages), "pageSize": PAGE_SIZE},
            )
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
