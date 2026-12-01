# Plan: A Chat citation highlights only the text that supports its statement

Design: [design.md](design.md). Issue [#1006](https://github.com/kl3inIT/MemoryOS/issues/1006). One pull request,
stacked on #1005's branch (`hyp/tsk_ircz6luy26oo7nnolzmzfio4k4`, PR #1009), a draft until #1005 has merged and passed
its staging check; then rebased onto `main` by a merge commit.

## Steps

1. **Design and labelled cases first** (one commit each, before any implementation): this design, and
   `memoryos-core/src/test/resources/citation-evidence/cases.json` with its scoring.
2. **Failing tests** (before the code they test):
   - `CitationSegmentsTest`: sentences, list items and table rows with exact offsets.
   - `CitationOccurrencesTest`: marks in prose only, as `remarkCitations` finds them.
   - `CitationEvidenceTest`: one test per row of the issue's result table (`SUPPORTED`, `MOVED`, `SEVERAL` for
     several sources and for an ambiguous other source, `NONE`, `UNCHECKED`), unknown ids rejected, a passage that
     tries to close its block, the limits.
   - `ChatCitationChecksTest`: the row is inserted before the stream finishes, a failure or timeout settles it,
     the limit makes no call, usage is recorded, a stopped answer starts nothing.
   - `ChatCitationCheckPersistenceIntegrationTest` (PostgreSQL): saved and read per occurrence; a settled row is not
     overwritten by a late or second writer; past the deadline reads `FAILED`; a deleted message removes the row.
   - `ChatSessionApiIntegrationTest`: both endpoints, owner and shared, `404` for another conversation.
   - Web: occurrence numbering, the opening for each outcome and status, exact-only placement, the quote, the hover
     card; Playwright scenarios for the browser-testing note.
3. **Core**: `ModelFlow.CHAT_CITATION_CHECK`, `AiUsageFlow.CHAT_CITATION_CHECK`, V206, segments, occurrences, the
   check, `ChatCitationChecks`, persistence, the read service.
4. **API**: the two endpoints and their contract records; `openapi.yml` and the Hey API client regenerated.
5. **Web**: evidence query, per-occurrence marks and panel state, exact-only placement, quote, hover card, task model
   label; Vietnamese and English strings.
6. **Measurement** with `claude-subscription/claude-opus-5-5` (owner, 2026-11-30): at most 2 calls at a time and 400
   in all; raw results in `measurement/`.
7. **Docs**: `docs/specs/chat.md`, `docs/specs/chat-models.md`, `docs/specs/ai-usage.md`, `docs/tests/chat.md`,
   `docs/roadmap.md`, `verification.md`.
8. **Gates**: the touched modules' tests locally (Docker-only ones run in CI), `pnpm --dir web check`, Playwright
   locally; CI runs `./gradlew clean check`.

## Acceptance

Fewer wrong highlights than today on the labelled cases, none unexplained, missed evidence reported; an independent
review; CI green; merged only after the coordinator's go-ahead on the exact head.

## Independent review follow-up

- [x] Freeze the new held-out labels before sending any model request.
- [x] Commit regressions for split saved text, an expired settlement, and a brace in reply prose.
- [x] Merge #1005 at `42ec3145e`, including #1011's unmarked reader and #1003's table placement.
- Retest desktop and phone, run backend checks, and measure tuned and held-out cases with the shipped request.
- Record exact-head pull-request CI evidence. Keep PR #1015 a draft while #1005 and review are pending.
