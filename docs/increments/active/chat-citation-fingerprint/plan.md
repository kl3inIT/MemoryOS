# Plan: A saved Chat citation draws only the text it cited

Design: [design.md](design.md). Issue [#1005](https://github.com/kl3inIT/MemoryOS/issues/1005). One pull request;
#1006 stacks on this branch.

## Steps

1. **Failing tests first** (one commit, before the fix):
   - `DocumentSearchServiceTest`: a rebuild under another convention with the same generation (`UNCONFIRMED`),
     a header-only change keeping the body (`CITED`), a legacy citation (`UNCONFIRMED`), a new generation
     (current generation served, `DOCUMENT_CHANGED`), access removed and a removed document (unavailable), and the
     same for a conversation file citation.
   - `DocumentChunkTest`: the fingerprint ignores the header and follows the body.
   - `SearchToolTest` / `FileReaderToolTest`: every cited passage stores its body's fingerprint.
   - `ChatSourceLegacyJsonTest`: an answer saved without fingerprints reads null; a malformed one is refused.
   - Web `chat-citation-reading.test.tsx`: each row of the table in the panel, the dialog and the excerpt.
2. **Core.** `DocumentChunk.fingerprint`, `ChatSource.Provenance.fingerprint`, `FileLocation.fingerprint`,
   `SearchTool`, `FileReaderTool`, `ChatEvidence` estimate; `CitedPassage`/`CitedDocument` in `retrieval`;
   `DocumentSearchService.citation` and `fileCitation`; `UserFileSearchService.read`.
3. **API.** `ChatCitedDocumentResponse`; `ordinal`/`fingerprint` on both Chat passage readers; refresh
   `openapi.yml` (`MEMORYOS_OPENAPI_WRITE=true :memoryos-api:test --tests '*OpenApiContractTest*'`) and
   `pnpm --dir web generate:api`.
4. **Web.** Schema, `useCitationCheck`/`citationReading`, panel, dialog note, excerpt, `useDocumentReading`
   cited windows; Vietnamese and English strings.
5. **Docs.** `docs/specs/chat.md`, `docs/tests/chat.md`, roadmap.
6. **Gates.** Touched modules' tests locally (Docker-only tests run in CI), `pnpm --dir web check`; screenshots
   of the panel and dialog in each state, desktop and phone; CI runs `./gradlew clean check`.

7. **Follow-up round (2026-11-30, issue comments and the coordinator's evidence rules).**
   - Fix the red history test (its fixture, not the parser) and prove the largest citation against the column check.
   - The hover card and the source list quote the passage the reader marks, only when `CITED`; otherwise title and
     details only (failing tests first).
   - `ChatCitedDocument.citation` declared nullable as a oneOf (failing contract test first).
   - Integration tests on real PostgreSQL and OpenSearch (`SearchRebuildIntegrationTest`) and through the API on every
     pull request (`ChatCitationApiIntegrationTest`), and the largest citation (`ChatPersistenceIntegrationTest`).
   - Browser tests of every format and case (`chat-saved-citations.spec.ts`), with the screenshots in
     [verification](verification.md).

## Acceptance

CI green on the head; an independent review; the merge only after the coordinator confirms the go-ahead for that
head, then the owner's signed-in staging test.
