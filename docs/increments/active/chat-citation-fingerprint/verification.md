# Verification: A saved Chat citation draws only the text it cited

Issue [#1005](https://github.com/kl3inIT/MemoryOS/issues/1005) and its two comments (the hover preview, the phone).
Synthetic documents, names and figures only; staging and production were not read, written or restarted.

## Where each part is proven

| Part | Proven by | Runs on |
|---|---|---|
| The reader's comparison against a real index and chunk store, a real rebuild under another chunk convention, an edit, lost access, a removal | `SearchRebuildIntegrationTest.aSavedCitationIsComparedWithTheServedTextAfterAConventionRebuildAnEditALostAccessAndARemoval` | PostgreSQL and OpenSearch containers, CI shard `core-retrieval` |
| A search turn saves each passage's fingerprint and no text; the API reads the citation back after a header-only change, a rebuild, a new generation, lost access, a removal; a legacy answer loads | `ChatCitationApiIntegrationTest.aSavedCitationIsReadAgainThroughTheApi` (model, index and chunk store replaced; access resolver replaced) | PostgreSQL and Redis containers, CI shard `api-other` (every pull request) |
| The largest citations fit the stored byte bound with their fingerprints | `ChatPersistenceIntegrationTest.theLargestCitationsWithFingerprintsStayUnderTheStoredByteBoundAndReadBackWhole`; history parsing in `chat-transport.test.ts` | PostgreSQL container, CI shard `core-chat`; Vitest |
| The contract (`citation` may be null) and the regenerated client | `OpenApiContractTest`, `pnpm check:api` | CI shard `api-contracts`; `frontend-check` |
| What the browser draws for each answer of the server | `chat-saved-citations.spec.ts` (74 tests), `chat.spec.ts`, `chat-citation-reading.test.tsx` | Playwright with Chromium on the fixture backend; Vitest |

What the fixture backend cannot prove: it answers the Chat readers as the API does (the served generation and the
SHA-256 of the cited body against the saved fingerprint, `CitedDocument.of`), but it is not the server. The server's
own hash and access checks are proven only by the integration tests above. No browser test runs against a real backend
before the merge; after it, the owner's signed-in staging test covers the normal flow, and it changes no permission
and deletes no document, so the integration tests are the only evidence for those cases.

## Each row of the owner's table

| Case | Expected | Seen | Evidence |
|---|---|---|---|
| Same generation, the passage's text is the cited text | As today: the matched passage marked, drawn and jumped to | Every format draws only the cited passage: one PDF box on page 2, the South row of near-identical Word rows (not the North or Central one), the Excel row in the dialog, the Markdown and text line; the hover card quotes only that passage's body | `chat-saved-citations.spec.ts` `* a cited …`; `SearchRebuildIntegrationTest` (CITED before the rebuild, and at the moved text's new ordinal after it); `ChatCitationApiIntegrationTest` |
| Same generation, another text at the ordinal (rebuild under another convention) | The document from its start, nothing marked, no jump, no other passage marked | Every format opens at its start (PDF page 1, first paragraph or row on screen), no CSS highlight, box, marked row or passage, no *Về đoạn trích dẫn*, no rail; the hover card has title and details only | `* a moved …` (desktop, dialog, phone); `SearchRebuildIntegrationTest` (UNCONFIRMED after a real v2→v6 rebuild); `ChatCitationApiIntegrationTest` |
| Saved before a fingerprint was stored | Same as above | Same as above; no `fingerprint` sent; the old answer loads | `* a legacy …`; `ChatCitationApiIntegrationTest` (fingerprints removed from the stored JSON); `ChatSourceLegacyJsonTest` |
| The file has a newer generation, still readable | The current document, the note, nothing drawn | The current generation (125 tỷ đồng) opens with *Tài liệu đã thay đổi sau câu trả lời này.* in the panel, the dialog and the hover card; nothing drawn; the original and workbook are asked for the new generation only | `* a changed …`; `SearchRebuildIntegrationTest` (DOCUMENT_CHANGED, old text never served); `ChatCitationApiIntegrationTest` (old generation never read; `/original` for it is 404) |
| No longer readable | Unavailable, as today | *Tài liệu không còn khả dụng hoặc đã thay đổi…* in the panel, *Nguồn không còn khả dụng hoặc đã thay đổi.* in the card, nothing drawn | `* a denied …`; `SearchRebuildIntegrationTest`; `ChatCitationApiIntegrationTest` (another reader loses access: 404) |
| Removed | Unavailable, as today | Same | `* a removed …`; `SearchRebuildIntegrationTest` (document deleted); `ChatCitationApiIntegrationTest` |
| Header-only change keeping the body | Still cited | CITED | `ChatCitationApiIntegrationTest` (renamed title and heading trail); `DocumentChunkTest` |
| Conversation file citation (`fileLocation.generation`/`ordinal`) | The same rules | The same | `DocumentSearchServiceTest.aConversationFileCitationIsComparedAndOpensItsCurrentGeneration`, `FileReaderToolTest`, `chat-citation-reading.test.tsx` |
| Shared conversation | The same rules, under the viewer's own access | PDF cited drawn, Word moved unmarked on `/shared/{id}` | `a shared conversation draws …`; `ChatCitationApiIntegrationTest` (another member reads CITED, then 404 without access) |
| Versions of a regenerated answer | Each version reads its own citation | The older version's moved citation opens unmarked, the newer one's draws | `each version of a regenerated answer …` |
| Fast switching, tab changes, close, reopen, reload | No earlier mark stays | After 1→2→1→2, nothing of 1 is drawn; 1 draws only itself through tab switches; closing, reopening and a reload leave nothing behind | `switching quickly between citations …` |
| Hover preview (comment) | The passage the reader marks, only when confirmed; otherwise title and details | As expected; on main the card quoted the window from `startOrdinal`, the neighbour row included | `* on desktop` hover checks; `chat-citation-reading.test.tsx` |
| Phone (comment) | Touch opens the panel without a hover card over the tabs | Tap opens the panel with no card; tabs tap; a mouse click on a 390 px screen closes the card before the panel opens | `on a phone with touch`, `a mouse on a narrow screen …` |
| Console | No new errors | No new page error in any test. Two are raised on main too and are excluded by name: Chromium's passive-listener note on taps, and pdf.js's `Worker was destroyed` when a PDF reader unmounts mid-load (main's "source panel switches documents" raises it) | every test (`watchErrors`) |

## Failing first

- Backend: `test(chat): a saved citation draws only text the server confirms (#1005)` (`c19131162`) holds the first
  tests alone on main's code: `:memoryos-core:compileTestJava` BUILD FAILED, 138 errors. The later round trip
  `ChatCitationApiIntegrationTest.aSavedCitationIsReadAgainThroughTheApi` was run on main's code (main's `core` and
  `api` sources in place) against PostgreSQL 18 and Redis: it fails with
  `expected: <4543a8dc…65dd1> but was: <>` (no fingerprint saved).
- Contract: `test(api): a Chat citation reader's null verdict is part of its contract` fails at its parent:
  `OpenApiContractTest` line 525.
- Web: `chat-citation-reading.test.tsx` failed 8 of 12 on main; the preview tests `shows no excerpt …` (2) and the
  `Section:` check failed at their parents before their fixes.
- Browser: `chat-saved-citations.spec.ts` on main's `web/src` (tests and fixture from this branch): 21 of 42 desktop
  tests fail, exactly the moved, legacy and changed case of every format, at the hover card (it quotes the passage now
  at the window start, or lacks the note); the cited, denied and removed cases pass, as today.

## The CI failure on `e1fef36cf`

`chat-transport.test.ts` "accepts the last supported passage and provenance size in history" spread `fixtureSource`,
which this change gave `matchingOrdinal: 3`, into a citation at ordinals 9999–9999, so the matched passage fell
outside the range and the parser rightly refused it. The fingerprints were not the cause. The case now names its
matched passage (9999) and carries a fingerprint, so it is the largest valid citation, and two refusal cases were added
(a matched passage outside the range, a malformed fingerprint). On the server, the evidence estimate counts each
fingerprint; `ChatPersistenceIntegrationTest` fills a turn to the estimate's bound with escaped provenance and titles
and stores it under the 1 MiB check, and fails if the estimate ignores fingerprints (checked by removing that term).

## The conversation-switching browser test

`chat.spec.ts` "keeps the new conversation mounted through server ID promotion and resets only when switching", run
with the same command on main (`8501fbcb9`) and on this branch (`af8165175`) on this node:

```
corepack pnpm exec playwright test -c playwright.tmp-local.config.ts tests/e2e/chat.spec.ts \
  -g "keeps the new conversation mounted" --workers=1
```

Both fail the same way: `expect(page.getByText("Hello 👋", { exact: true })).toHaveCount(2)`, received 1 (main line
253, branch line 271, the same assertion). CI's browser shards pass it on both.

## Screenshots

Taken by `chat-saved-citations.spec.ts` at 1440×900 and, with touch, 390×844.

### The cases, on a Word document whose cited row has a near-identical neighbour

| Case | Hover card | Original, desktop | Original, phone |
|---|---|---|---|
| Cited | ![](shots/word-cited-desktop-hover.png) | ![](shots/word-cited-desktop-original.png) | ![](shots/word-cited-phone-original.png) |
| Moved | ![](shots/word-moved-desktop-hover.png) | ![](shots/word-moved-desktop-original.png) | ![](shots/word-moved-phone-original.png) |
| Legacy | | ![](shots/word-legacy-desktop-original.png) | |
| Changed | ![](shots/word-changed-desktop-hover.png) | ![](shots/word-changed-desktop-original.png) | ![](shots/word-changed-phone-original.png) |
| Denied | ![](shots/word-denied-desktop-hover.png) | ![](shots/word-denied-desktop-original.png) | ![](shots/word-denied-phone-original.png) |
| Removed | | ![](shots/word-removed-desktop-original.png) | |

| Passages, cited | Passages, moved | Dialog, cited | Dialog, changed | Passages, phone, moved |
|---|---|---|---|---|
| ![](shots/word-cited-desktop-passages.png) | ![](shots/word-moved-desktop-passages.png) | ![](shots/word-cited-desktop-dialog.png) | ![](shots/word-changed-desktop-dialog.png) | ![](shots/word-moved-phone-passages.png) |

### Every format, cited and moved (desktop)

| Format | Cited | Moved |
|---|---|---|
| Text PDF | ![](shots/pdf-text-cited-desktop-original.png) | ![](shots/pdf-text-moved-desktop-original.png) |
| Scanned PDF with boxes | ![](shots/pdf-scan-boxes-cited-desktop-original.png) | ![](shots/pdf-scan-boxes-moved-desktop-original.png) |
| Scanned PDF with pages only | ![](shots/pdf-scan-pages-cited-desktop-original.png) | ![](shots/pdf-scan-pages-moved-desktop-original.png) |
| Excel (dialog; the panel marks no row, as on main) | ![](shots/excel-cited-desktop-dialog.png) | ![](shots/excel-moved-desktop-dialog.png) |
| Markdown | ![](shots/markdown-cited-desktop-original.png) | ![](shots/markdown-moved-desktop-original.png) |
| Plain text | ![](shots/text-cited-desktop-original.png) | ![](shots/text-moved-desktop-original.png) |

### Conversations

| Shared, cited | Shared, moved | Older version, moved | After fast switching and a reload | Mouse on a phone |
|---|---|---|---|---|
| ![](shots/shared-cited-desktop.png) | ![](shots/shared-moved-desktop.png) | ![](shots/version-moved-desktop.png) | ![](shots/switching-desktop.png) | ![](shots/phone-mouse-tabs.png) |

## Not tested, and why

- A browser against a real backend before the merge: no node runs the isolated stack (coordinator decision,
  2026-11-30); the owner's staging test follows the merge.
- The real access resolver: `SourceDocumentAccessResolver` is replaced in both integration tests; access removal is the
  resolver answering no, which `DocumentSearchService` must honour before and after the read.
- A race between republishing and reading inside one index: within one index and generation the passages do not
  change; a convention rebuild writes a new index, and the verdict is computed from the passage text of the same
  response that serves it (`CitedDocument.of`), so there is no window between comparing and serving to test.
- The supporting-evidence check and two marks for one source supporting different sentences: #1006.

## Found, the same on main, left out of this change

- The side panel's workbook view marks no cited row; only the expanded dialog does.
- A plain-text original in the expanded dialog, and on a phone, is not scrolled to its marked line (Markdown is).
- Thirteen other properties declare `null` in a type array beside an enum without it, as `citation` did.
- `chat.spec.ts` "recovers slow with one inference …" failed once under two workers on this node and passed alone.
- pdf.js rejects a pending load with `Worker was destroyed`, unhandled, when the shared reader worker stops as a PDF
  reader unmounts mid-load (`pdf-reader-worker.ts`); main's "source panel switches documents" test raises it too.
