# Plan: Chat cites the facts taken from documents

[Design](design.md). One pull request on the branch of #1007.

1. Labelled synthetic cases with fixed evidence (`tools/rag-benchmark/citation_density/cases.json`), 13 to write
   against and 5 held out. Done.
2. `CitationBenchRequestsTest` builds every case's answer request in both modes with `ChatPrompts`; the old prompt's
   requests are written from `main` and committed with the cases before the prompt changes (`bench/requests-old.json`).
   Done.
3. `citation_density` runner, blind grader, report and hand-check sample, with a call ledger capped at 400
   calls of the measured model, and their tests (`tools/rag-benchmark/tests/test_citation_density.py`, against a local fake gateway). Done.
4. Measure the old prompt. The gateway refuses this Task's key for Sonnet and Luna (403); by owner decision Opus
   answers and grades, 2 repeats. Done (answers `df22d70eb`).
5. One shared citation rule in `ChatPrompts.CITATION_GUIDANCE`; the knowledge-base block drops its citation paragraph
   and the grounded block points to the shared rule. `bench/requests-new.json` rebuilt. Done. After review the
   grounded block carries one short sentence of the rule itself and the `open_url` reminder uses its terms; not measured.
6. Tests: both modes and file- and Web-only turns get the shared rule in the final reminder and no other citation rule;
   the grounded block keeps the uncited "not covered" reply; `CitationGate` keeps repeated marks and still refuses an
   uncited grounded answer; existing prompt tests kept or moved to where the rule now lives; through the API and
   PostgreSQL, `ChatSessionApiIntegrationTest.theCitationRuleReachesTheModelInBothModesAndTheGateStillRefusesAnUncitedGroundedAnswer`. Done.
7. Measure the new prompt with the same evidence, model, settings and repeats; grade both blind; hand-check a sample;
   write the tables into `verification.md` and the pull request. Done. After review: missing citations regraded by
   hand under rule 3; they got worse in grounded mode (6 → 9 over all cases), so the pull request is a draft.
8. Spec `docs/specs/chat.md`, matrix `docs/tests/chat.md`, roadmap row. Done.
9. Isolated-stack end-to-end check of the exact head before merging (web, API, Worker, PostgreSQL, OpenSearch, stub
   model): the new text reaches the model in both modes, answers stream and their marks open, `CitationGate` still
   refuses an uncited grounded answer. Done on `9489ee451` with a stub model ([verification](verification.md#isolated-stack-end-to-end-2026-11-30-head-9489ee451)); to be repeated on the head that is finally measured if the instructions change.

Acceptance: the measurement meets the design's decision rule, the review passes, CI is green and the MemoryOS Bot gives
its go-ahead for the exact head; then the pull request merges and this increment moves to `completed/`.

## Round 2 (2026-12-01)

1. New held-out cases, rubric rule 3 for list items, decision rule and old requests, committed before any answer
   (`fd19cdfc7`). Done.
2. Prompt: one citation per fact also inside a list item; source line for tables only; remarks on sources uncited.
   Tuned with 10 answers on round-1 cases (`f78a79eed`). Done.
3. Measurement: 192 answers, 49 again calls, 98 grade calls; 349 of the 400 approved calls (`0d814e591` answers). Done.
4. Hand check of every multi-fact list item and a sample; decision table. Done: the rule does not hold (one wrong
   answer, standard, held-out); draft until the owner decides.

## Round 3 (2026-12-01)

1. Merge `main` (`d981c4ac1`); round 2's old requests rebuild byte-identical. Done (`c0223842e`).
2. CodeRabbit's 26 threads: failing tests, then the fixes; effect on rounds 1 and 2 recorded (none). Done
   (`a2f412ff1`, `75710536a`, `ca83048d2`).
3. Round-3 rubric, decision rule, `cases-round3.json` (6 new held-out cases, F6 split, notes for the new rule), old
   requests for all 30 cases, reuse check, report fixes (re-ask headings, undetermined), committed before any call;
   pushed and CI green on that head before any call.
   Done (`04d56246c`, CI green before any call).
4. New prompt: the round-3 rule in `CITATION_GUIDANCE` and the grounded sentence (the `open_url` reminder already
   matched); tuned with 8 calls on the 24 old cases only; frozen; `bench/round3/requests-new.json`. Done (`2c94834c7`).
5. Measurement: reuse the old answers, answer, re-ask, grade every answer blind; hand check; decision table. Done:
   289 calls; the rule does not hold (standard, new held-out cases: 3 uncited facts against 0).
6. Spec, matrix, roadmap row and the pull request; full checks; CI green on the final head. The pull request stays a
   draft for the coordinator's review.
