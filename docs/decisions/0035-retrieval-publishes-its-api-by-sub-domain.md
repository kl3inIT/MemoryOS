# 35. Retrieval publishes its API by sub-domain

Date: 2026-12-05

## Status

Accepted by the owner on 2026-12-05; implementation started the same day with the package moves of Search. Amends
[ADR 0015](0015-capability-module-map.md#layout-inside-a-module) for `retrieval` only: its rule that
`@NamedInterface` marks only a deliberate extra surface, and its note that the deployables' boundary is held by
review rather than a test.

## Context

Search had grown one flat package per side. The `retrieval` root held 26 types: the search facade and its result
values, the request values, the stored-original reader, the passage and citation values, the Source document shelf
and the index write port. `retrieval.settings` mixed the embedding provider catalogue with the generation lifecycle,
and `SearchProperties`, which every internal package reads, sat in `retrieval.opensearch`. In `api`,
`api/search/contract` held the search page and document contracts beside the settings, generation, provider and
rebuild contracts. In `chat`, the `search_knowledge` tool sat among the other agent tools.

ADR 0015 makes a module's root package its published API and its subpackages internal. Splitting the root into
subpackages therefore either makes them internal, which no consumer can then use, or publishes them.

## Decision

- **The `retrieval` root stays the unnamed published interface**: the search facade (`DocumentSearchService`), what a
  search returns (`SearchHit`, `SearchSection`, `SearchResults`, `SearchPage`, `SearchTimings`), `SearchTasks`, the
  unavailability exceptions and `RetrievalWorkerComponents`.
- **Four named interfaces publish the rest by sub-domain**, each a package whose `package-info` carries
  `@NamedInterface` and `@NullMarked`, as `ai.systemone` does:
  - `retrieval :: query` (`retrieval.query`): what a caller asks (`SearchRequest`, `SearchQuery`, `SearchFilters`,
    `SearchRequestException`);
  - `retrieval :: reading` (`retrieval.reading`): one document behind a hit (`DocumentOriginalService`,
    `SearchDocument`, `PassageSentences`, `CitedDocument`, `CitedPassage`, `CitationState`);
  - `retrieval :: shelf` (`retrieval.shelf`): the browse of readable Source documents without a term
    (`DocumentShelfService` and its values), used by `library`;
  - `retrieval :: indexing` (`retrieval.indexing`): the write port `SearchIndex`, used by `ingestion`.
- **Consumers name the surfaces they use.** `chat` depends on `retrieval`, `retrieval::query` and
  `retrieval::reading`; `library` on `retrieval`, `retrieval::reading` and `retrieval::shelf`; `ingestion` only on
  `retrieval::indexing`.
- **The internal packages split by concern.** `retrieval.config` is a leaf holding `SearchProperties`;
  `retrieval.embedding` and the flat `retrieval.opensearch` adapter are unchanged; `retrieval.settings` keeps the
  generation lifecycle, with the embedding provider catalogue in `retrieval.settings.provider` and the repository in
  `retrieval.settings.persistence`.
- **The deployables follow the same split.** `api/searchsettings` (controller) and `api/searchsettings/contract` are a
  sibling feature of `api/search`, in the flat pattern of `groups` and `identityprovider`; the routes stay under
  `/api/search/settings`. Chat's tool moves to `chat.tools.search`.
- **Tests guard what Modulith cannot see.** Modulith verifies only `core`, so:
  - `ApiDependencyRulesTest` (`memoryos-api`) lets the API depend on `retrieval` only through the root, `query`,
    `reading` and `shelf`, plus `retrieval.settings..`, which `SearchSettingsController` and its contracts use until
    a published administration facade replaces it;
  - `WorkerDependencyRulesTest` lets the Worker depend on `retrieval` only through the root, plus
    `settings.SearchSettingsService`, which `ControlPlaneConfiguration` uses;
  - `RetrievalRulesTest` keeps `retrieval.config` a leaf inside the module.
- The move changes no behavior: classes, bean names, configuration keys, routes, SQL and the OpenAPI document are
  unchanged; only package names, imports, the visibility a cross-package call needs and the rules above change.

## Consequences

- Each folder holds one concern and at most about a dozen files; a consumer's `allowedDependencies` say which part of
  Search it uses, and `ingestion` can no longer reach the read side.
- Types and members used across the new packages became public: the two-argument `SearchRequestException`
  constructor, `CitedDocument.of` and `SandboxDocuments.FILE_ASSOCIATED_GUIDANCE`. Inside a closed module, or a
  feature package of one, that is still internal, as ADR 0015 already allowed for connector's persistence helpers.
- A new published Search type goes into the surface it belongs to; a new named interface needs a new decision.
- `document` keeps its flat root; splitting it is a module-wide decision for a later ADR.
- Documents of completed increments name the paths of their time and are not rewritten.
