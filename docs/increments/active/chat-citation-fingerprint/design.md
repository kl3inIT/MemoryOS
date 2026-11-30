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

**The rule #1005, #1006 and #1011 share (owner, 2026-11-30).** #1011 (PR #1014) is on main and merged into this
branch with a merge commit; its selection without a match, its dialog toggle and its details without a page are
kept, and #1005 adds the server's answer, the current version with its note and the conversation-file rule on top. From #1011's merge until #1006 merges, a Document
citation in Chat draws nothing, jumps nowhere and shows no excerpt, even when the server confirms the fingerprint.
So the first row, "As today", now means no highlight either; #1005 keeps its fingerprints, its server check, its
answer, the current version with its note and its tests of those. Only #1006 brings highlights back, for verified
evidence. Whichever of #1005 and #1011 merges first, the result is the same: neither draws a Document citation.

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

- Any answer for a Document citation (`CITED` included, under the shared rule): the selection without matches, of
  the generation the server answered. The passages open at the start, no passage is marked, the original gets no
  page, box, row, text or heading to draw, and the dialog shows no rail; #1011's own bar above the reader switches
  the dialog between the original and the passages (merged from main with #1014).
- `DOCUMENT_CHANGED` adds the note *Tài liệu đã thay đổi sau câu trả lời này.* above the reader (panel and dialog).
- A conversation file citation (`fileLocation` at an indexed passage) keeps #954's selection on `CITED`, and none
  otherwise (`drawsPassage`): #1005's own table applies to it, so a file citation saved before fingerprints, moved or
  of a changed file draws nothing (coordinator's reading, 2026-12-01: #1011's "conversation-file citations do not
  change" describes what #1011 itself changes).
- The details (hover card, the panel's header, the source list) show the title, type and provider and no page or
  sheet read from the citation's provenance (#1011: no page or location from the matched passage or its window); the
  provenance stays stored and in the API.
- Pending: the reader's loading state; unavailable: the reader's unavailable state, as today.

The check (`useCitationCheck`) is its own read of the cited window; a reader that draws nothing reads its windows from
the start without naming the passage.

### The hover preview (issue comment, 2026-11-30)

The issue's comment asks the card and the source list (every `SourceExcerpt`) to follow the reader's rule. Under the
shared rule the reader marks nothing, so a Document citation's card and source row show its title and details and no
excerpt, and nothing is read to build one; Web excerpts and the attachment labels are unchanged.

### A hover card that stayed open (comment's phone section; `each version …` on `da29a93ce`)

On `da29a93ce` the browser test `each version of a regenerated answer reads its own citation` failed because a
citation's hover card covered *Phiên bản sau* (Playwright: "`<div id=_r_4c_ … rounded-xl … p-4>` from
`[data-radix-popper-content-wrapper]` subtree intercepts pointer events"), and on `c69c0e09d` the card was still there
after the pointer moved away and the focus was taken off the mark. Reproduced here 6 of 6 by blocking the main thread
for 400 ms while the mark is pressed, and traced (timers of 100 and 150 ms and the mark's events): pointer enter sets
open timer #144; the mark's focus on press sets #145 and Radix keeps only that id; the click, the focus leaving
(#145 cleared, close #147) and the pointer leaving (close #150) all come before #144 runs, late, and opens the card;
#147 and #150 then call Radix's `setOpen(false)` with the state they saw when set (closed), which changes nothing. The
card stays open over the answer's actions and the panel: the product's fault, the one the issue's phone section
describes with a mouse. `InlineCitation` now opens its card only while the mark is hovered or focused, and not after
a click until the pointer comes back, as Radix's Tooltip ignores focus while pressed and closes on click
(`@radix-ui/react-tooltip` `TooltipTrigger`: `onPointerDown`, `onFocus`, `onClick`). Touch was checked too: a tap opens
the panel with no card. The regression test holds the page's 100 ms timers (Radix's openings) until the mark was
clicked and the pointer and focus left, then releases them, so the late opening happens on any machine: it fails 4 of
4 with `9d4fc3b59`'s `InlineCitation` and passes with the fix.

### A page error when a PDF reader closes early (`pdf-scan-pages: a denied …, on a phone` on `da29a93ce`)

The test failed on `pageerror: Worker was destroyed`. `pdf-reader-worker.ts` starts the shared pdf.js worker when the
first reader mounts; when the original is unavailable the reader unmounts while the worker still boots, the worker
is stopped, and pdf.js rejects its readiness (`PDFWorker` `terminateEarly`: `#capability.reject(new Error("Worker
was destroyed"))`), which nobody awaited: an unhandled rejection, also raised by main's "source panel switches
documents" test. The product's fault: the shared worker now handles its own readiness rejection; a reader that loads
a document still reads failures from its own loading task.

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
| Hover card and source list excerpt | `SourceExcerpt` in `ChatCitation` and `ChatSourceRow`; the card in `InlineCitation` | Yes: no excerpt for a Document citation; the card opens only while its mark is hovered or focused |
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
