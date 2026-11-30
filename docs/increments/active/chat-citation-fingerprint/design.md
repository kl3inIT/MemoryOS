# A saved Chat citation draws only the text it cited

Issue [#1005](https://github.com/kl3inIT/MemoryOS/issues/1005). Follows
[#954](../chat-citation-matching/design.md), which made a Document citation record the passage search matched
(`matchingOrdinal`). The supporting-evidence check of [#1006](https://github.com/kl3inIT/MemoryOS/issues/1006)
is the next increment and builds on the per-passage fingerprint below.

## Problem

A `ChatSource` saves a Document's id, its content `generation` and passage ordinals. The readers find the cited
passage again by ordinal alone:

1. **The wrong passage is drawn.** `JdbcDocumentChunkRepository.publish` deletes a document's chunks and numbers
   them again; a new chunk convention (`DocumentChunk.CONVENTION`) builds a new search index whose ordinals differ,
   while the document's `generation` (its content) is unchanged. `DocumentChunkPort.isCurrent` accepts the old
   citation, and the reader draws whatever passage now has the saved ordinal.
2. **The citation does not open.** When the file gets a new generation, `DocumentSearchService.requireDocumentAccess`
   and `DocumentOriginalService.requireReadable` refuse the saved one for the passages, the original and the
   workbook, although the person may still read the document.

## Decision (owner, 2026-11-30)

Where the cited text cannot be established, open the document and draw **nothing**.

| Case | What opens |
|---|---|
| Same generation, and the passage's text is the cited text | As today |
| Same generation, but the text at the ordinal differs | The document, with no highlight, no jump to a saved page, row or box, and no other passage marked as the evidence |
| Saved before a fingerprint was stored | Same as above |
| The file has a newer generation and the person can still read the document | The current document, with a short note that it has changed since the answer, and no highlight |
| The person can no longer read the document, or it was removed | Unavailable, as today |

## References

Read in their source code (from the issue):

| Product | What a saved citation holds | What opening it shows |
|---|---|---|
| RAGFlow `70ed4c9` (`internal/service/chat_pipeline.go` `chunksFormat`; `web/src/utils/document-util.ts`) | A copy of the chunk's text and its positions | Highlights are built from the copied positions, so renumbering cannot move them |
| Dify `59878ed` (`api/core/rag/retrieval/dataset_retrieval.py`; `web/.../chat/citation/popup.tsx`) | A copy of the segment's text, with its id; some paths also keep its position and `index_node_hash` | The popup shows the copied text and links to the document |
| Onyx `40eb240df` (`backend/onyx/db/models.py` `SearchDoc`; `web/src/lib/search/utils.ts`) | Document id, chunk index, link and a short excerpt, without the full content | When there is a link, opens the document's link in a new tab; that path does not use the chunk index |

None of these three looks up a passage by a saved ordinal alone to highlight it. MemoryOS keeps its rule of not
copying document text into a conversation (`ChatSource`: historical evidence does not grant access to current
content), so it stores a fingerprint instead of RAGFlow's and Dify's copy; Dify's `index_node_hash` is the
closest precedent for keeping a hash of the segment. Onyx is the reference for opening the document without a
highlight. The note that the document has changed is our own addition; it was not found in the code read.

## Design

### The fingerprint

`DocumentChunk.fingerprint(content)` is the lowercase hex SHA-256 of the passage **body**
(`DocumentChunk.body`, the `Title:`/`Section:` header removed, UTF-8), so a renamed document or a changed
heading trail keeps the fingerprint of an unchanged text. It lives in `document`, which both `chat` (writes it)
and `retrieval` (compares it) already depend on.

- A Document citation stores one per passage of its window: `ChatSource.Provenance` gains a nullable
  `fingerprint` beside `ordinal` and `provenanceJson`. `SearchTool.appendEvidence` computes it from the passage
  text the model read, which is the served index's text. Keeping it per passage, not only for
  `matchingOrdinal`, is what #1006 needs to check the other passages of the window.
- A conversation file citation at an indexed passage (`fileLocation.generation`/`ordinal`) is renumbered by the
  same rebuild, so `ChatSource.FileLocation` gains a nullable `fingerprint` on its passage form;
  `FileReaderTool.search_files` computes it from the hit's text. A character-range location carries none.
- It is a hash, not the text: the conversation cannot show the passage after access to the document is removed.
  `ChatEvidence`'s byte estimate counts it (64 bytes per passage; a provenance entry is up to 8 KiB already).
- Persistence: `chat_message.sources` is JSON read with Jackson; a missing member reads as null, so answers saved
  before this change read with no migration (`ChatSourceLegacyJsonTest`).

### Comparing on the server, in the read that serves the passage

The Chat passage readers take the cited passage and answer what it is now:

- `GET /api/chat/documents/{documentId}?generation=&from=&ordinal=&fingerprint=` and
  `GET /api/chat/files/{fileId}/passages?generation=&from=&ordinal=&fingerprint=` both answer
  `ChatCitedDocument`: the `SearchDocument` members plus `citation`, one of
  - `CITED`: the served generation is the cited one, the window holds `ordinal`, and the fingerprint of that
    passage's body equals `fingerprint`;
  - `UNCONFIRMED`: same generation and the window holds `ordinal`, but the fingerprint differs or none was given
    (a legacy citation);
  - `DOCUMENT_CHANGED`: the generation served is not the cited one;
  - null: no `ordinal` asked, or a window of the cited generation that does not hold it (a page of the reader).
- **The current generation is served.** These readers no longer refuse a generation that is not current: they
  read the document's served generation (`currentGenerations` under the search identity), then go through the
  same checks as today on that generation: active Tenant membership, `access.canRead` (for a file, the owner's
  file mapping) and `isCurrent`, before and after the index read. An old generation is never served, and a
  document the person can no longer read, or one removed, stays unavailable.
- **No race with republishing.** The verdict is computed from the passage text in the same index response that
  serves it, so no republish can fall between the comparison and the text the reader draws. A convention
  rebuild writes a new index (a new search identity) and the reader reads whichever is served; within one index
  and generation the passages do not change. The original and workbook readers stay strict on the generation:
  the browser asks them for the generation the passage reader answered, so a generation that changes between
  the two reads makes the original unavailable rather than drawing a saved box on a new file.
- `fingerprint` must be 64 lowercase hex characters and `ordinal` 0–9999, else 400.

### The browser

`useCitationCheck(source)` (chat) reads the cited window (`max(0, ordinal − 2)`, the window the reader opens on)
with the citation's `ordinal` (`fileLocation.ordinal ?? matchingOrdinal ?? startOrdinal`) and that passage's
fingerprint, and `citationReading` builds the reader's selection from the answer:

- `CITED`: the selection of #954 (`citationSelection`), unchanged; while #1006 is not merged the matching
  passage is drawn as today.
- `UNCONFIRMED`: the selection without matches: the passages open at the start, no passage is marked, the
  original gets no page, box, row, text or heading to draw, and the dialog shows no rail; since the rail held the
  dialog's switch between the original and the passages, a row under the dialog's header holds it instead.
- `DOCUMENT_CHANGED`: the same, on the generation the server answered, with the note *Tài liệu đã thay đổi sau
  câu trả lời này.* above the reader (panel and dialog).
- Pending: the reader's loading state; unavailable: the reader's unavailable state, as today.

The passage windows `useDocumentReading` reads for a cited selection carry the same `ordinal` and `fingerprint`,
so they are the same query as the check and share its latest answer, and a cited text is taken from a window
only when that window's answer is `CITED`.

### The hover preview (issue comment, 2026-11-30)

The hover card and the source list (every `SourceExcerpt`) follow the reader's rule: they read the same check and
quote the passage the reader marks (the cited ordinal, not `startOrdinal` as before), and only when it is `CITED`.
Otherwise the card keeps the document's title and details with no excerpt; a newer file shows the note instead. The
quote rule (`border-evidence-highlight-border`) is drawn on quoted text only, not on the note or the attachment
labels. The owner's touch check on staging did not reproduce the covered tabs on a phone; a tap opens the panel with
no hover card, and a mouse click closes the card before the panel opens (`InlineCitation`); both are kept as browser
tests.

### The contract

`ChatCitedDocument.citation` is null for a window that does not hold the cited passage or when none is named. A type
array beside an enum still rejects that null, so it is declared, as `OpenApiConfiguration` declares the other nullable
enums, as a oneOf of the enum and null, and the regenerated client types it nullable.

### Readers of saved citations

| Reader | Where | Changed |
|---|---|---|
| Side panel passages and original tabs | `ChatDocumentEvidence`, `EvidenceViewSwitch`, `DocumentPreviewContent` | Yes, through `citationReading` |
| Expanded dialog (original with PDF byte ranges, Word/Markdown/text locating, workbook rows, rail) | `DocumentPreviewDialog` from `ChatSourcePanel` | Yes: selection from `citationReading`, generation answered, note |
| Original bytes and workbook | `GET /api/chat/documents/{id}/original` and `/spreadsheet` | No: strict generation, asked for the answered one |
| Hover card and source list excerpt | `SourceExcerpt` in `ChatCitation` and `ChatSourceRow` | Yes |
| Conversation file passages | `GET /api/chat/files/{fileId}/passages`, the same panel and dialog | Yes |
| Shared conversations and branches | `ChatSharedPage` and branch versions render `ChatThread` → `ChatSources` → `ChatSourcePanel` | Covered by the above |
| History transcript (administration) | `chat-history-dialog.tsx` | Shows no citation reader |
| `run_python` staging of cited documents | `SandboxDocuments` (current original by id) | No: not a saved citation |

The source header keeps the citation's saved meta (`Nguồn 1 · PDF · Google Drive · Trang 1`): it describes the
evidence as it was cited, like `mediaType` and `providerUrl`, and moves nothing.

## Out of scope

The supporting-evidence check (#1006); chunk convention, index rebuilds and retrieval are unchanged.

Found while testing, the same on main, and left alone here:

- The side panel's workbook view marks no cited row; only the expanded dialog does (`EvidenceViewSwitch` passes no
  `rows`).
- A plain-text original in the expanded dialog, and on a phone, is not scrolled to its marked line; Markdown is.
- Thirteen other response and request properties declare a type array with `null` beside an enum without it, like
  `citation` did (for example `ToolEvent.failure`, `ChatLibraryEntry.category`).
