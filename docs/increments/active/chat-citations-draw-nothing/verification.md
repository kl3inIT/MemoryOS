# Verification: A Chat document citation draws nothing

Issue [#1011](https://github.com/kl3inIT/MemoryOS/issues/1011). All data is synthetic. Environment: a Linux worker,
Node 24, Chromium headless shell 1255 through a private Playwright config extending `web/playwright.config.ts`
(private port, `reuseExistingServer: false`), the repository's fixture backend (`scripts/start-e2e-server.ts`).
Nothing was run against staging or production.

## Commands and results

| Command | Result |
| --- | --- |
| `pnpm exec vitest run src/features/chat/sources/chat-document-citation.test.tsx` on the test commit (code of `main`) | 12 failed, 1 passed: the panel read windows from 18/20 instead of 0 (no first passage), the PDF drew `pdf-citation-box`, the list and hover card showed `Trang 2` and the excerpt |
| Same file with the fix | 11 passed |
| `pnpm exec playwright test tests/e2e/chat-document-citation.spec.ts` with `web/src` of `main` (`8501fbcb9`) checked out over the fix | 11 of 11 failed: `Trang 2` in the details, the *Chú thích* legend, PDF region boxes (4 and 6), excerpt in the hover card and list |
| Same spec with the fix | 11 of 11 passed |
| `chat-document-citation.spec.ts`, `search.spec.ts`, `chat.spec.ts`, `library-hub.spec.ts` (2 workers) | 64 passed, 1 failed: `chat.spec.ts` "keeps the new conversation mounted" (composer remount, no citation); it passed 3 of 3 alone (`--repeat-each 3 --workers 1`), and failed the same way under 3 parallel workers before the `pdf-view` change; CI runs one worker |
| Earlier run adding `chat-workspace`, `chat-composer-stacking`, `chat-sources-toolbar`, `chat-research` (3 workers) | 76 passed, 3 failed: the composer-remount case above, `chat-workspace` "creates a project draft … without remounting" (same family; passed alone) and the grounded citation case, which caught the PDF reader's "Về đoạn trích dẫn" with no cited page; fixed in `pdf-view.tsx` and then passed |
| `pnpm --dir web check` (API and route stability, i18n audit, Oxlint, oxfmt, `tsc -b`, Vitest) | exit 0; 224 files, 1499 tests passed |
| `pnpm exec knip` | no findings |

## Review round (2026-11-30)

| Command | Result |
| --- | --- |
| `vitest run src/features/documents/document-preview-dialog.test.tsx` with `main`'s dialog | the new Chat case fails (Chat shows "…selected match highlighted"), the Search case passes |
| same, with the fix (the line is hidden for a Chat dialog with no match only) | 4 passed |
| `pnpm --dir web check` | exit 0; 224 files, 1501 tests |
| `chat-document-citation`, `search`, `library-hub`, `chat` specs (2 workers) | 64 passed, 1 failed: the composer-remount case of `chat.spec.ts`, which passed when rerun alone |

## Second review round (2026-11-30)

The "Về đoạn trích dẫn" guard was global (`pages.length > 0`) and also removed main's button from an uncited Search,
`/search?doc=` or Library PDF. It is now an `uncited` flag only the Chat reader passes.

| Command | Result |
| --- | --- |
| `vitest run src/features/preview/pdf-view.test.tsx -t "no cited page"` on 90a02ccf8 (test only, global guard) | Search/Library case failed (no button on page 2), Chat case passed |
| same with the Chat-only flag | both passed |
| `pnpm --dir web check` | exit 0; 224 files, 1503 tests |
| `chat-document-citation`, `search`, `library-hub` specs, one worker | 35 passed |

## Browser cases

Screenshots are in [`e2e/`](e2e/), taken by `chat-document-citation.spec.ts`. Each "nothing marked" check asserts no
`pdf-citation-*` or `image-citation-*` element, no `data-cited` or `data-marked` row or passage, no
`article[aria-current]`, no citation rail, no `bg-evidence-highlight-surface`, no *Chú thích* legend, no *Về đoạn trích
dẫn*, no match status text, and zero ranges in `CSS.highlights`; "at start" asserts nothing scrolled (a PDF's first
page aligned at the top) and a PDF counter of 1.

| Case | Expected | Seen | Screenshots |
| --- | --- | --- | --- |
| Text PDF (matched passage on page 2), panel, both tabs | Opens on the original, page 1, no region; passages from the start; details without a page | As expected; passage windows only `from=0` | `desktop-pdf-original`, `desktop-pdf-passages`, `phone-pdf-original`, `phone-pdf-passages` |
| Scanned PDF with saved regions on page 2, saved without `matchingOrdinal` | Page 1, no region or line mark | As expected | `*-scan-original`, `*-scan-passages` |
| Word with a table (matched passage a table row) | Original at its start, no painted text or row | As expected | `*-docx-original`, `*-docx-passages` |
| Excel (matched row 2) | First sheet, no `data-cited` row | As expected | `*-xlsx-original`, `*-xlsx-passages` |
| Markdown (no `matchingOrdinal`), text | Open on passages from the start; original unpainted | As expected | `*-markdown-*`, `*-text-*` |
| Hover card (desktop) | Title and `Nguồn n · type · Google Drive`, no excerpt, no page, no passage request | As expected; 0 passage reads after hovering all six and opening the list | `desktop-hover-card` |
| Source list (desktop, phone) | Title and details only | As expected; 0 passage reads | `desktop-source-list`, `phone-source-list` |
| Quick switching (chip, then next ×3 and previous without waiting), tabs ×3, close and reopen, reload | Nothing left marked, each at its start | As expected | `*-switched`, `*-reloaded` |
| Shared conversation (`/shared/{id}`) | Same as owned | As expected (scan, Markdown) | `*-shared-scan`, `*-shared-markdown` |
| Branched conversation (answer menu › *Tách sang hội thoại mới*) | Same as owned | As expected (text PDF, text) | `*-branched-pdf`, `*-branched-text` |
| Expanded dialog (desktop): PDF, Word, Excel | No rail or status; original at start; *Toàn bộ đoạn trích* and *Tệp gốc* toggle both views | As expected | `desktop-dialog-*` |
| Before (code of `main`) | — | Page 2 with regions, `Trang 2`, legend, excerpt | `before-desktop-pdf`, `before-phone-pdf`, `before-desktop-dialog`, `before-desktop-hover` |
| Search, Web, conversation files | Unchanged | `search.spec.ts` all passed; jsdom: Web and file excerpts kept, a file citation keeps its passage | — |

## What the fixture backend cannot prove

- Real extraction, OCR, chunking and indexing: passages are the committed citation fixtures' chunker output, and the
  scanned PDF is a generated picture-only file with hand-written regions.
- Real authorization, generation checks and the stored originals of MinIO: the browser routes answer as the API
  contract says (`SearchDocument`, `DocumentSpreadsheet`, ranged originals), but no server checks access.
- The real branch copy (`POST …/messages/{messageId}/branch`): the fixture copies the selected path as the spec says;
  the server's own copy is covered by its integration tests, not here.
- Real devices: the phone case is Chromium at 390×844, not a touch device. On it, as on `main`, the focused chip's
  hover card stays open over the sheet after a tap (seen in the phone shots); this change does not touch it.
- Answers saved in production: the six sources cover with and without `matchingOrdinal`, not every saved shape.

## Not tested

- Images cited in Chat (a picture original): the issue lists none and the fixtures have none; the same empty selection
  gives the image view no regions.
- Staging: out of this task's bounds (public repository, no deploy).
