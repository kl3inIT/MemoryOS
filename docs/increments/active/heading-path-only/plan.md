# #966: a heading is the section of its chunks, not a chunk — plan

Issue: [#966](https://github.com/kl3inIT/MemoryOS/issues/966). See the [design](design.md).

## Steps

- [x] `StructuredDocumentChunker`: no chunk for a heading; the trail pops by level; a bare heading is glued forward into the next heading of its level or deeper, at most eight entries; a document of headings alone keeps its last heading.
- [x] `DocumentChunk.CONVENTION` = `structured-cl100k-768-v5`.
- [x] Tests: `StructuredDocumentChunkerTest` (the new cases and the ones that relied on a heading chunk), `ExtractionArtifactReaderTest` (the recorded v2 chunks without their heading chunks), `SearchIndexWorkIntegrationTest` (one chunk).
- [x] Citation fixtures regenerated with `CitationFixtureChunksTest` (`MEMORYOS_CITATION_FIXTURES_WRITE=true`); `citation-locating.test.tsx` floors set to the new shares.
- [x] Documents: document and search specs, document and search test matrices, roadmap row.
- [x] Staging retrieval benchmark before and after, with chunk counts, and grounded Chat ([verification](verification.md)): retrieval better, Chat no measured difference; the second judge's stage re-grade is pending.
- [ ] Merge with main: #984 also changed `StructuredDocumentChunker` and took `structured-cl100k-768-v5`.

## Verification

- `:memoryos-core:test` for `StructuredDocumentChunkerTest`, `ExtractionArtifactReaderTest`, `CitationFixtureChunksTest`, `DocumentChunkServiceTest`; `:memoryos-sources:test`.
- `pnpm --dir web check`.
- `clean check` in CI, which also runs the PostgreSQL tests (`SearchIndexWorkIntegrationTest`, `ExtractionArtifactLifecycleTest`, `SearchRebuildIntegrationTest`).

## Status

- 2026-11-29: implemented. `svc-bc-bks-2025.pdf`'s stored staging artifact chunks into 42 chunks under v4 (as staging holds) and 26 under v5.
- 2026-11-29: measured on staging against release `2384b420`: corpus 24,446 → 20,803 chunks; passage recall@10 +6.8 points [2.1, 11.6], recall@10, nDCG@10, MRR@10 and grounded Chat no measured difference ([verification](verification.md)).
