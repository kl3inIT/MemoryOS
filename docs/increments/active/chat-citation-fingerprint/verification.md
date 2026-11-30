# Verification: A saved Chat citation draws only the text it cited

Issue [#1005](https://github.com/kl3inIT/MemoryOS/issues/1005), its two comments (the hover preview, the phone) and
the rule #1005, #1006 and #1011 share (owner, 2026-11-30): until #1006 shows verified evidence, a Document citation in
Chat draws nothing, jumps nowhere and quotes nothing, even when the server confirms the fingerprint. Synthetic
documents, names and figures only; staging and production were not read, written or restarted.

## Where each part is proven

| Part | Proven by | Runs on |
|---|---|---|
| The reader's comparison against a real index and chunk store, a real rebuild under another chunk convention, an edit, lost access, a removal | `SearchRebuildIntegrationTest.aSavedCitationIsComparedWithTheServedTextAfterAConventionRebuildAnEditALostAccessAndARemoval` | PostgreSQL and OpenSearch containers, CI shard `core-retrieval` (pull requests) |
| A search turn saves each passage's fingerprint and no text; the API reads the citation back after a header-only change, a rebuild, a new generation, lost access, a removal; a legacy answer loads | `ChatCitationApiIntegrationTest.aSavedCitationIsReadAgainThroughTheApi` (model, index and chunk store replaced; access resolver replaced) | PostgreSQL and Redis containers, CI shard `api-other` (pull requests; `ChatSessionApiIntegrationTest` runs on main only) |
| The largest citations fit the stored byte bound with their fingerprints | `ChatPersistenceIntegrationTest.theLargestCitationsWithFingerprintsStayUnderTheStoredByteBoundAndReadBackWhole`; history parsing in `chat-transport.test.ts` | PostgreSQL container, CI shard `core-chat`; Vitest |
| The contract (`citation` may be null) and the regenerated client | `OpenApiContractTest`, `pnpm check:api` | CI shard `api-contracts`; `frontend-check` |
| What the browser shows for each answer of the server | `chat-saved-citations.spec.ts` (91 tests), `chat.spec.ts`, `chat-citation-reading.test.tsx`, `chat-citation-selection.test.ts` | Playwright with Chromium on the fixture backend; Vitest |

What the fixture backend cannot prove: it answers the Chat readers as the API does (the served generation and the
SHA-256 of the cited body against the saved fingerprint, `CitedDocument.of`), but it is not the server. The server's
own hash and access checks are proven only by the integration tests above. No browser test runs against a real backend
before the merge; after it, the owner's signed-in staging test covers the normal flow, and it changes no permission
and deletes no document, so the integration tests are the only evidence for those cases.

## Review of `42ec3145e`

- **One check per opening.** The read checks in `chat-document-citation.spec.ts` and `chat.spec.ts` expect, for each
  opening of a citation, exactly one read naming its cited passage (the expected ordinal, from that passage's window),
  and the first window for every other read. With the reviewer's extra read injected before the assertions
  (`[from=27, ordinal=29]` for the PDF, `[from=2, ordinal=4]` in the grounded answer), the desktop, phone and grounded
  tests all fail (`pdf: one check of its cited passage`: received an extra `["29", "27"]`; grounded: an extra
  `["4", "2"]`); without it they pass.
- **Null members of a saved source.** Jackson writes a legacy citation's fingerprint, a Document citation's file
  fields and a character range's ordinal as JSON null; the contract now declares them nullable (`OpenApiContractTest`
  fails first on `ChatSource.documentId`), and the generated `zChatSource` parses a legacy Document citation and a
  legacy file citation (`chat-source-contract.test.ts`, failing first with "expected string, received null").

## The merge with #1011 (PR #1014, on main)

Main, with #1014, was merged into this branch with a merge commit. #1011's behaviour is kept: a Document
citation's selection has no match, the hover card and source list have no excerpt and no saved page, and the
expanded dialog switches views with #1011's own bar (#1005's line under the header now carries only the note).
#1014's own tests run here and pass: `chat-document-citation.test.tsx` and `chat-document-citation.spec.ts`. Their
checks that every passage read starts at the first window now leave out #1005's one read of the cited window, the
server check whose answer is not drawn; what the reader shows still starts at the first window.

## Each row of the owner's table, under the shared rule

"Nothing drawn" below: no CSS highlight range, no PDF or picture box, no `data-cited`/`data-marked` row or passage, no
"Đoạn được chọn", no *Về đoạn trích dẫn*, no rail; "at its start": the PDF on page 1 and the first paragraph or row
on screen. The hover card always shows the title and details, quotes nothing and reads no passage; the details (hover
card, the panel's header, the source list) show no page or sheet from the cited passage. Every case runs on desktop
(hover card, details, both panel tabs, both views of the expanded dialog) and on a touch phone (details, both tabs).

| Case | Expected | Seen | Evidence |
|---|---|---|---|
| Same generation, the passage's text is the cited text | Server answers `CITED`; nothing drawn, nothing jumped to, nothing quoted (shared rule) | Every format: asked with ordinal and fingerprint, opens at its start with nothing drawn, in the panel's two tabs and the dialog | `chat-saved-citations.spec.ts` `* a cited …` (desktop and phone); `SearchRebuildIntegrationTest` (CITED before the rebuild, and at the moved text's new ordinal after it); `ChatCitationApiIntegrationTest` |
| Same generation, another text at the ordinal (rebuild under another convention) | `UNCONFIRMED`; nothing drawn, no jump, no other passage marked | As expected for every format | `* a moved …`; `SearchRebuildIntegrationTest` (UNCONFIRMED after a real v2→v6 rebuild); `ChatCitationApiIntegrationTest` |
| Saved before a fingerprint was stored | `UNCONFIRMED`; as above | As above; no `fingerprint` sent; the old answer loads | `* a legacy …`; `ChatCitationApiIntegrationTest` (fingerprints removed from the stored JSON); `ChatSourceLegacyJsonTest` |
| The file has a newer generation, still readable | `DOCUMENT_CHANGED`: the current document with the note, nothing drawn | The current generation (125 tỷ đồng) opens with *Tài liệu đã thay đổi sau câu trả lời này.* in the panel and the dialog; the original and workbook are asked for the new generation only | `* a changed …`; `SearchRebuildIntegrationTest` (old text never served); `ChatCitationApiIntegrationTest` (old generation never read; `/original` for it is 404) |
| No longer readable | Unavailable, as today | Passages: *Tài liệu không còn khả dụng hoặc đã thay đổi…*; original (panel and dialog): *Không mở được bản PDF gốc…* or *Không mở được tệp gốc…*; nothing drawn | `* a denied …`; `SearchRebuildIntegrationTest`; `ChatCitationApiIntegrationTest` (another reader loses access: 404) |
| Removed | Unavailable, as today | Same | `* a removed …`; `SearchRebuildIntegrationTest` (document deleted); `ChatCitationApiIntegrationTest` |
| Header-only change keeping the body | `CITED` | CITED | `ChatCitationApiIntegrationTest` (renamed title and heading trail); `DocumentChunkTest` |
| Conversation file citation (`fileLocation.generation`/`ordinal`) | #1005's table: marked as before on `CITED`; nothing drawn when moved, saved before fingerprints, or of a changed file | As expected | `DocumentSearchServiceTest.aConversationFileCitationIsComparedAndOpensItsCurrentGeneration`, `FileReaderToolTest`, `chat-citation-reading.test.tsx`, `chat-citation-selection.test.ts` |
| Shared conversation | The same, under the viewer's own access | PDF confirmed and Word moved both unmarked on `/shared/{id}` | `a shared conversation opens …`; `ChatCitationApiIntegrationTest` (another member reads CITED, then 404 without access) |
| Versions of a regenerated answer | Each version reads its own citation | The older version's changed file shows the note, the newer one's confirmed citation none; nothing drawn in either | `each version of a regenerated answer …` |
| Fast switching, tab changes, close, reopen, reload | Nothing of another citation stays | After 1→2→1→2, no note of 1 on 2 and nothing drawn; 1 keeps its note through tab switches; closing, reopening and a reload leave nothing behind | `switching quickly between citations …` |
| Hover preview (comment) | Under the rule: title and details, no excerpt, no saved page or sheet | As expected, and no passage is read for the card | `* on desktop` hover checks; `chat-citation-reading.test.tsx` ("quotes nothing and reads nothing …") |
| Details and source list (#1011's rule, review of `013221704`) | No page or sheet from the cited passage in the hover card, the panel's header or the source list | As expected; before the fix "Trang 2" and "Trang tính Kết quả" showed | `* on desktop`, `* on a phone`, `the source list and the panel show no saved page or sheet …` (desktop and phone), `chat-citation-reading.test.tsx` |
| Phone (comment) | No hover card over the panel's tabs | Touch: a tap opens the panel with no card. Mouse: the card stayed open when its opening ran after the click (below), fixed | `on a phone with touch`, `a mouse on a narrow screen …`, `a mark's hover card stays closed …` |
| Console | No new errors | No page error in any test; only Chromium's passive-listener note on taps, which main logs too | every test (`watchErrors`) |

## The two browser tests that failed on `da29a93ce`

Both were the product's fault; both are fixed with a test that fails first.

- **"each version of a regenerated answer reads its own citation".** Playwright: `<div id="_r_4c_" … class="z-50 w-80 …
  rounded-xl … p-4 …">` from `<div data-radix-popper-content-wrapper>` subtree intercepts pointer events, on
  *Phiên bản sau*; on `c69c0e09d` the card was still open after the pointer moved away and the focus was taken off
  the mark. Reproduced here 6 of 6 by blocking the main thread 400 ms while the mark is pressed, and traced:

  ```
  5389 set 100 #144   pointerenter          (open timer)
  5539 focusin        set 100 #145          (second open timer; Radix keeps only this id)
  5548 click
  5573 focusout       set 150 #147          (#145 cleared, close timer)
  5578 pointerleave   set 150 #150          (close timer)
  5582 fire 100 #144                        (the lost open timer: the card opens)
  5790 fire 150 #147, 5792 fire 150 #150   (setOpen(false) against the state they saw: nothing changes)
  ```

  The card stays open over the answer's actions and the panel. Test `a mark's hover card stays closed once the mark
  was clicked and left, even when its opening runs late` holds the page's 100 ms timers until the mark was clicked and
  the pointer and focus left, then releases them, which forces that order on any machine: 4 of 4 fail with
  `9d4fc3b59`'s `InlineCitation`, 4 of 4 pass with the fix; `InlineCitation`
  now opens a card only while its mark is hovered or focused, and not after a click until the pointer comes back
  (`d4169bdf8`), as Radix's Tooltip ignores focus while pressed and closes on click. The version test no longer works
  around the card: it clicks the version buttons.
- **"pdf-scan-pages: a denied saved citation, on a phone".** `pageerror: Worker was destroyed`. The original is
  unavailable, the PDF reader unmounts while the shared pdf.js worker still boots, the worker is stopped and pdf.js
  rejects its readiness (`PDFWorker` `terminateEarly`), which nobody awaited; main's "source panel switches documents"
  raises it too. `pdf-reader-worker.test.tsx` failed before the fix (`5132f8b96`: `expected [ Error: Worker was
  destroyed ] to deeply equal []`); the shared worker now handles its own readiness rejection (`5b33f4122`), and the
  browser tests no longer exclude that message.

## Failing first

- Backend: `c19131162` holds the first tests alone on main's code: `:memoryos-core:compileTestJava` BUILD FAILED, 138
  errors. `ChatCitationApiIntegrationTest.aSavedCitationIsReadAgainThroughTheApi` run on main's `core` and `api` code
  against PostgreSQL 18 and Redis fails with `expected: <4543a8dc…65dd1> but was: <>` (no fingerprint saved).
- Contract: `6729afb8e` fails `OpenApiContractTest` at line 525 before `af8165175`.
- Shared rule: `9a7868d8d` fails 7 unit tests and 5 browser tests before `310ec1779` (a confirmed citation was
  marked, boxed, jumped to and quoted, and its card read a passage).
- Details: `e02387348` fails the unit test and 6 browser tests on "Trang 2" / "Trang tính Kết quả" before
  `37837ab52`.
- Hover card and PDF worker: above.
- Browser on main's `web/src` (tests and fixture from this branch, before the shared rule): 21 of 42 desktop tests
  failed, every moved, legacy and changed case of every format.

## The CI failure on `e1fef36cf`

`chat-transport.test.ts` "accepts the last supported passage and provenance size in history" spread `fixtureSource`,
which this change gave `matchingOrdinal: 3`, into a citation at ordinals 9999–9999, so the matched passage fell
outside the range and the parser rightly refused it. The fingerprints were not the cause. The case now names its
matched passage (9999) and carries a fingerprint, and two refusal cases were added. The evidence estimate counts each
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

Taken by `chat-saved-citations.spec.ts` at 1440×900 and, with touch, 390×844, at the head of this round.

### The cases, on a Word document whose cited row has a near-identical neighbour

| Case | Hover card | Original, desktop | Original, phone |
|---|---|---|---|
| Cited | ![](shots/word-cited-desktop-hover.png) | ![](shots/word-cited-desktop-original.png) | ![](shots/word-cited-phone-original.png) |
| Moved | ![](shots/word-moved-desktop-hover.png) | ![](shots/word-moved-desktop-original.png) | ![](shots/word-moved-phone-original.png) |
| Legacy | | ![](shots/word-legacy-desktop-original.png) | |
| Changed | ![](shots/word-changed-desktop-hover.png) | ![](shots/word-changed-desktop-original.png) | ![](shots/word-changed-phone-original.png) |
| Denied | ![](shots/word-denied-desktop-hover.png) | ![](shots/word-denied-desktop-original.png) | ![](shots/word-denied-phone-original.png) |
| Removed | | ![](shots/word-removed-desktop-original.png) | |

| Passages, cited | Passages, moved | Dialog, cited | Dialog, changed | Passages, phone, cited |
|---|---|---|---|---|
| ![](shots/word-cited-desktop-passages.png) | ![](shots/word-moved-desktop-passages.png) | ![](shots/word-cited-desktop-dialog.png) | ![](shots/word-changed-desktop-dialog.png) | ![](shots/word-cited-phone-passages.png) |

| Denied, passages | Denied, dialog | Removed, phone | Legacy, phone | Source list | Source list, phone |
|---|---|---|---|---|---|
| ![](shots/word-denied-desktop-passages.png) | ![](shots/word-denied-desktop-dialog.png) | ![](shots/word-removed-phone-original.png) | ![](shots/word-legacy-phone-original.png) | ![](shots/source-list-desktop.png) | ![](shots/source-list-phone.png) |

### Every format, cited and moved (desktop)

| Format | Cited | Moved |
|---|---|---|
| Text PDF | ![](shots/pdf-text-cited-desktop-original.png) | ![](shots/pdf-text-moved-desktop-original.png) |
| Scanned PDF with boxes | ![](shots/pdf-scan-boxes-cited-desktop-original.png) | ![](shots/pdf-scan-boxes-moved-desktop-original.png) |
| Scanned PDF with pages only | ![](shots/pdf-scan-pages-cited-desktop-original.png) | ![](shots/pdf-scan-pages-moved-desktop-original.png) |
| Excel (dialog) | ![](shots/excel-cited-desktop-dialog.png) | ![](shots/excel-moved-desktop-dialog.png) |
| Markdown | ![](shots/markdown-cited-desktop-original.png) | ![](shots/markdown-moved-desktop-original.png) |
| Plain text | ![](shots/text-cited-desktop-original.png) | ![](shots/text-moved-desktop-original.png) |

### Conversations

| Shared, cited | Shared, moved | Older version, changed file | After fast switching and a reload | Mouse on a phone |
|---|---|---|---|---|
| ![](shots/shared-cited-desktop.png) | ![](shots/shared-moved-desktop.png) | ![](shots/version-changed-desktop.png) | ![](shots/switching-desktop.png) | ![](shots/phone-mouse-tabs.png) |

## Not tested, and why

- A browser against a real backend before the merge: no node runs the isolated stack (coordinator decision,
  2026-11-30); the owner's staging test follows the merge.
- The real access resolver: `SourceDocumentAccessResolver` is replaced in both integration tests; access removal is the
  resolver answering no, which `DocumentSearchService` must honour before and after the read.
- A race between republishing and reading inside one index: within one index and generation the passages do not
  change; a convention rebuild writes a new index, and the verdict is computed from the passage text of the same
  response that serves it (`CitedDocument.of`), so there is no window between comparing and serving to test.
- Highlights of confirmed evidence, and two marks for one source supporting different sentences: #1006.

## Found, the same on main, left out of this change

- The side panel's workbook view marks no cited row; only the expanded dialog does (moot while nothing is drawn).
- A plain-text original in the expanded dialog, and on a phone, is not scrolled to its marked line (likewise).
- Thirteen other properties declare `null` in a type array beside an enum without it, as `citation` did.
- Flaky on main: `search.spec.ts` "opens the pages of an uploaded PDF that a MemoryOS MCP document link names" (1 of 6
  runs on main's code) and `chat.spec.ts` "recovers slow …": issue
  [#1016](https://github.com/kl3inIT/MemoryOS/issues/1016).
