# Verification: a citation highlights only the text that supports its statement (#1006)

Design: [design.md](design.md). Measurement: [measurement/README.md](measurement/README.md).

## Environment

A Hypomnema worker without Docker (x86_64, JDK 25, Node 24). PostgreSQL 18 and Redis 6 ran locally in place of
Testcontainers, through a local patch to `TestDatabase`, `ApiPostgresDatabase` and `ChatTestRedis` that is not
committed; tests that need Docker itself (the nginx proxy test, OpenSearch) ran only in CI. The browser tests ran in
Chromium headless shell 1255 against `scripts/start-e2e-server.ts` (the fixture backend), two workers.

## Backend

| Command | Result |
|---|---|
| `./gradlew :memoryos-core:test --tests 'io.memoryos.chat.grounding.Citation*'` | `CitationSegmentsTest` 5, `CitationOccurrencesTest` 3, `CitationEvidenceTest` 12, `CitationEvidenceCasesTest` 4: pass |
| `:memoryos-core:test --tests '*ChatCitationChecksTest'` | 15 pass |
| `:memoryos-core:test --tests '*ChatPersistenceIntegrationTest'` (PostgreSQL 18) | 59 pass, including `aCitationCheckIsSettledOnceAndReadPerOccurrence` |
| `:memoryos-core:test --tests '*ModulithArchitectureTest' --tests '*CoreDependencyRulesTest'` | pass |
| `:memoryos-core:test --tests '*ChatTenantProvisioningTest' --tests '*ModelCatalogConstraintsTest' --tests '*MigrationTest*'` (`MEMORYOS_CORE_TEST_FORKS=1`) | 35 pass: one task row per `ModelFlow` including `CHAT_CITATION_CHECK` after V206 |
| `:memoryos-api:test --tests '*ChatCitationApiIntegrationTest'` (PostgreSQL + Redis) | 2 pass: #1005's round trip, and `aCitationCheckIsSavedPerOccurrenceAndReadThroughTheApi` |
| `:memoryos-api:test --tests '*ChatSessionApiIntegrationTest'` | 102 pass, 4 opt-in skipped, 1 fails locally only for want of Docker (`nginxHttpDisconnectReconnectAndStopUseIndependentExecution`) |
| `MEMORYOS_OPENAPI_WRITE=true :memoryos-api:test --tests '*OpenApiContractTest*'`, then `pnpm --dir web generate:api` | `openapi.yml` and the client regenerated; `check:api` stable |

Which CI shard runs what on a pull request: `core-chat` (`io/memoryos/chat/**`: the grounding tests,
`ChatCitationChecksTest`, `ChatPersistenceIntegrationTest`) and `api-other` (`ChatCitationApiIntegrationTest`);
`ChatSessionApiIntegrationTest` runs on main only (`api-main`).

## Web

| Command | Result |
|---|---|
| `pnpm check` (inside `web/`) | pass: generated client and routes stable, i18n, knip, lint, format, typecheck, 225 files / 1530 unit tests |
| `playwright test tests/e2e/chat-saved-citations.spec.ts` | 124 pass (11.3 min, two workers): the 7 formats × 6 #1005 cases without evidence on desktop, × 4 on a phone; the 7 formats with verified evidence, confirmed, moved, changed and denied on desktop and confirmed and moved on a phone; the 8 result-table scenarios; shared, versions, a narrow mouse, fast switching; no page error |
| `playwright test tests/e2e/chat.spec.ts tests/e2e/chat-composer-stacking.spec.ts tests/e2e/chat-sources-toolbar.spec.ts` | all pass but `keeps the new conversation mounted through server ID promotion…`, which fails the same way on #1005's head (`5b20ae84f`) on this worker, twice, so it is not this change's |

After merging #1005's `013221704` (the shared no-highlight rule landed there too; the spec was rebuilt on #1005's
version with the #1006 cases added back): `pnpm check` 226 files / 1531 tests pass; the saved-citation and grounded-chat
browser tests 117 pass, then the 53 verified-evidence ones pass after restoring the drawing helpers #1005 had dropped.

CI caught one bug the local runs had not, on head `c578ef60f`: an Excel citation with verified evidence re-rendered the
panel without end ("Maximum update depth exceeded"); fixed in `d42e7b637`, whose CI run 46485336627 was green with
every named backend test run and none skipped (`ChatPersistenceIntegrationTest` 59, `ChatCitationApiIntegrationTest`
2, `ChatCitationChecksTest` 15, the grounding tests 24, `OpenApiContractTest`).

## Real model

[measurement/README.md](measurement/README.md): `claude-subscription/claude-opus-5-5`, 39 synthetic answers, 85
occurrences, 3 runs: 0 highlights of text that does not support the statement (today 55), 0 missed evidence, 5 source
numbers changed rightly and none wrongly; ~1.2 s and ~1,480 input / ~90 output tokens per answer. 158 calls.

## Remaining risk

- No browser test runs against a real backend before the merge; the fixture backend answers the evidence route as
  the contract says (`ChatCitationEvidenceResponse`, regenerated client, `OpenApiContractTest`), so it proves what
  the browser draws for each answer, not the server's check, storage or access rules, which the integration tests
  above prove. After the merge, the owner's signed-in staging test covers the normal flow on staging's own task model.
- The measurement used Opus 5.5 on a set written by the implementer; staging's model may miss evidence.
- A check runs in the process that ran the turn; a process that dies leaves a `CHECKING` row that reads failed after
  three minutes, so those citations open unmarked.

## Browser cases

Fixture backend; each row is an automated test in `chat-saved-citations.spec.ts` unless named otherwise.

| Case | Expected | Seen | Screenshot |
|---|---|---|---|
| Word, evidence in the cited source (near-identical rows) | Only that row | The South row only, not North or Central; the hover card quotes the row; the passages tab selects the row's passage | ![](shots/word-cited-desktop-evidence-original.png) ![](shots/word-cited-desktop-evidence-hover.png) ![](shots/word-cited-desktop-evidence-passages.png) ![](shots/word-cited-desktop-evidence-dialog.png) ![](shots/word-cited-phone-evidence-original.png) ![](shots/word-cited-phone-evidence-passages.png) |
| Text PDF, evidence in the cited source | Only that line, by its characters | One box on page 2 over the sentence, not the recorded region | ![](shots/pdf-text-cited-desktop-evidence-original.png) ![](shots/pdf-text-cited-desktop-evidence-dialog.png) ![](shots/pdf-text-cited-phone-evidence-original.png) |
| Scanned PDF with and without recorded regions | Not placed: quote, nothing drawn | *Bằng chứng* and the sentence above the scan; no box; the dialog's rail lists it | ![](shots/pdf-scan-boxes-cited-desktop-evidence-original.png) ![](shots/pdf-scan-boxes-cited-desktop-evidence-dialog.png) ![](shots/pdf-scan-pages-cited-desktop-evidence-original.png) ![](shots/pdf-scan-boxes-cited-phone-evidence-original.png) |
| Excel row | The recorded row | The cited row in the panel and the dialog | ![](shots/excel-cited-desktop-evidence-original.png) ![](shots/excel-cited-desktop-evidence-dialog.png) ![](shots/excel-cited-phone-evidence-original.png) |
| Markdown, plain text | Only that sentence | Only the revenue sentence, not the income one | ![](shots/markdown-cited-desktop-evidence-original.png) ![](shots/markdown-cited-phone-evidence-original.png) ![](shots/text-cited-desktop-evidence-original.png) |
| Evidence whose passage changed (rebuild) or whose file changed | No highlight, no jump, no quote; the note when the file changed | Start of the document, nothing drawn | ![](shots/word-moved-desktop-evidence-original.png) ![](shots/word-moved-phone-evidence-original.png) ![](shots/word-changed-desktop-evidence-original.png) |
| Access removed | Unavailable | Unavailable | ![](shots/word-denied-desktop-evidence-passages.png) |
| Evidence only in one other source | The other source opens with its evidence; the answer keeps `[1]` | Chip shows source 2; hover and panel say *Câu trả lời ghi là nguồn 1*; the South row drawn | ![](shots/evidence-moved-desktop-hover.png) ![](shots/evidence-moved-desktop-original.png) ![](shots/evidence-moved-desktop-passages.png) |
| Several sources; none found | `[n]` kept, no highlight, nothing said about the answer | Unmarked from the start; hover title and details only | ![](shots/evidence-several-desktop.png) ![](shots/evidence-none-desktop.png) |
| Still checking, then settled, no reload | Unmarked with *Đang tìm bằng chứng…*, then the sentence | As expected; reads stop once settled | ![](shots/evidence-checking-desktop.png) ![](shots/evidence-settled-desktop.png) |
| Failed, not checked (older answer) | No highlight | Unmarked (`a check that is failed…`, `…not checked…`) | |
| Two marks of one source | Each its own sentence | First mark: revenue only; second: income only | ![](shots/evidence-two-marks-first-desktop.png) ![](shots/evidence-two-marks-second-desktop.png) |
| Marks the browser numbers differently from the server | Nothing drawn | Unmarked | |
| Without evidence (#1005's cases, #1011's rule) | Nothing marked, no jump, no excerpt | Unmarked; the hover card has title and details only | ![](shots/word-cited-desktop-original.png) ![](shots/word-cited-desktop-hover.png) ![](shots/word-cited-phone-original.png) |
| Shared conversation; versions of a regenerated answer | The evidence of each answer | Drawn for the confirmed one, unmarked for the moved one | ![](shots/shared-cited-desktop.png) ![](shots/shared-moved-desktop.png) ![](shots/version-moved-desktop.png) |
| Fast switching, tabs, close, reopen, reload | No earlier highlight | None | ![](shots/switching-desktop.png) |

Not tested in the browser, and why: the server's check, storage and access (proven by the integration tests above);
a real Docling extraction of each format (the fixtures are synthetic originals); a scan with OCR line positions drawn
at line level (the check does not draw on scans: it quotes, as the issue allows); CSV originals (not in the issue's
format list; their row placement is unchanged).

## Independent review follow-up

The #1005 merge brought in `42ec3145e` (including #1011 and #1003). The split-answer regression tests were
committed in `271a56464` before their fix. Before the fix, Vitest received index 0 for the second mark.
Chromium on desktop showed the South row in the West occurrence's hover card. On the phone, the original jumped
to that row instead of opening at the start. After the fix, the South occurrence selects and draws its own row.
The West occurrence opens both views with no marked text, selected passage or jump. The desktop hover card shows
no excerpt for it.

| Scenario | Desktop | Touch phone (390 × 844) |
|---|---|---|
| South occurrence, original and passages | [Original](shots/split-marks-desktop-supported.png), [passages](shots/split-marks-desktop-supported-passages.png) | [Original](shots/split-marks-phone-supported.png), [passages](shots/split-marks-phone-supported-passages.png) |
| West occurrence, original and passages | [Original](shots/split-marks-desktop-none.png), [passages](shots/split-marks-desktop-none-passages.png) | [Original](shots/split-marks-phone-none.png), [passages](shots/split-marks-phone-none-passages.png) |
| West occurrence, hover | [Hover](shots/split-marks-desktop-hover.png) | Touch opens the panel |

The PostgreSQL regression failed at `assertFalse(otherReplica.settle(...))` before the guard and passed with it.
The reply-parser regression failed with a brace in prose before its JSON fence and passed with the revised reader.
The offline Anthropic Messages fixture checks the exact call path and observes one HTTP request per check, no
temperature or thinking field in the fixture configuration, and preservation of a 429 response for the runner.
IDE semantic inspection was unavailable on this worker. The nearest backend checks use local PostgreSQL 18 and
Redis 6 in place of Testcontainers. The temporary fixture changes are excluded from the branch.

See [measurement](measurement/README.md#shipped-request-independent-review-round-2026-11-30) for the shipped
request on Opus 5.5: the held-out set 3 times (0 wrong, 0 missed of 15 occurrences per run) and the 39 tuned cases
once (1 wrong highlight of 85, explained case by case; today 55), 75 calls. The 153 earlier refused attempts are kept.

## Merge of #1005's review round (`96563cadd`)

#1005 now asserts one check of the cited passage per opening. Its grounded-chat browser case here has verified
evidence, which is drawn only from a window the server answers `CITED`. The hover card, the opening and the return to
the evidence after paging away each read that window once, so `chat.spec.ts` expects three such reads before the reload
and one after. Unverified citations keep #1005's single check (`chat-document-citation.spec.ts`). After the merge:
`pnpm check` passed with 231 files and 1,567 tests. `chat-saved-citations`, `chat-document-citation` and `chat.spec.ts`
ran in Chromium with one worker: 188 passed, and the one #1005 assertion above failed before this change and passed
after it. `OpenApiContractTest` passed against local PostgreSQL. `ChatCitationApiIntegrationTest` needs Docker for Redis
and was left to CI.

## Merge of main and the final measurement (2026-12-01)

#1005 merged into main as `d981c4ac1`. The pull request's base moved to main, and main was merged in `aa33dae05`
without conflicts or content changes. [Measurement results](measurement/README.md#final-measurement-owners-approval-of-2026-12-01)
are in the README.

The reads in `chat.spec.ts` "grounds prose citations…". The occurrence has verified evidence at passage 3 of the saved
generation. Before the reload, the test makes exactly these reads naming a passage (`ordinal=3`, `from=1`, with the
fingerprint):

1. The hover card quotes the evidence from a window the server answers `CITED`, and asserts one read at that point.
2. The opening reads it again, because the reader takes evidence only from a confirmed window and `passageWindow`
   (`staleTime: 0`, `gcTime: 0`) reads again on each opening.
3. *Về đoạn trích dẫn*, after *Phần trước* paged to `from=0`, reads it once more: the window was dropped while paging,
   and drawing evidence needs it confirmed again.

Switching between *Tệp gốc* and *Đoạn trích* adds no read. The assertion compares the exact list, so a fourth read
fails it. Checked by adding one `fetch` of the same URL before the reload: the test failed with
`Expected - 0, Received + 4` (one extra `["3","1"]`). After the reload, the opening makes exactly one read.
