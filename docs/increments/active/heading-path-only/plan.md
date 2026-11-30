# #966: a heading is the section of its chunks, not a chunk — plan

Issue: [#966](https://github.com/kl3inIT/MemoryOS/issues/966). See the [design](design.md).

## Steps

- [x] `StructuredDocumentChunker`: no chunk for a heading; the trail pops by level; a bare heading is glued forward into the next heading of its level or deeper, at most eight entries; a document of headings alone keeps its last heading.
- [x] `DocumentChunk.CONVENTION` = `structured-cl100k-768-v5`; `structured-cl100k-768-v6` after the merge with #984 ([search-ranking-consolidation](../search-ranking-consolidation/design.md)).
- [x] Tests: `StructuredDocumentChunkerTest` (the new cases and the ones that relied on a heading chunk), `ExtractionArtifactReaderTest` (the recorded v2 chunks without their heading chunks), `SearchIndexWorkIntegrationTest` (one chunk).
- [x] Citation fixtures regenerated with `CitationFixtureChunksTest` (`MEMORYOS_CITATION_FIXTURES_WRITE=true`); `citation-locating.test.tsx` floors set to the new shares.
- [x] Documents: document and search specs, document and search test matrices, roadmap row.
- [x] Staging retrieval benchmark before and after, with chunk counts: on top of #984, 2026-11-29 ([search-ranking-consolidation verification](../search-ranking-consolidation/verification.md)). No measured difference overall, scanned-document nDCG@10 −5.5 [−11.8, −0.3], chunks 9,932 → 6,295.
- [x] 2026-11-30: the heading opens the text of the passage it heads, a table's first passage too, and trailing headings close the document as a passage of their own ([search-ranking-consolidation](../search-ranking-consolidation/design.md#6-a-heading-in-the-passage-text)); tests, `ExtractionArtifactReaderTest`'s fold of the recorded heading chunks and the citation fixtures follow.
- [ ] Merge (through the search-ranking-consolidation pull request, which resolves the convention clash with #984).

## Verification

- `:memoryos-core:test` for `StructuredDocumentChunkerTest`, `ExtractionArtifactReaderTest`, `CitationFixtureChunksTest`, `DocumentChunkServiceTest`; `:memoryos-sources:test`.
- `pnpm --dir web check`.
- `clean check` in CI, which also runs the PostgreSQL tests (`SearchIndexWorkIntegrationTest`, `ExtractionArtifactLifecycleTest`, `SearchRebuildIntegrationTest`).

## Status

- 2026-11-29: implemented. `svc-bc-bks-2025.pdf`'s stored staging artifact chunks into 42 chunks under v4 (as staging holds) and 26 under v5.
