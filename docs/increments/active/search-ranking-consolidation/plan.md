# Search ranking consolidation — plan

See the [design](design.md) and the [verification](verification.md). Issues #971, #972, #975 and #966; pull requests #969 (in first), #980, #981 and #984 (merged on 2026-11-29 while this ran).

## Steps

- [x] Read #969, #980, #981, the #972 and #975 bot branches, and the references they cite (Onyx `0794d920` read for this increment: `opensearch/search.py`, `chunk_content_enrichment.py`, `indexing/chunker.py`).
- [x] Branch on #969 and on #978 (the spec's Tuning values table, docs only); take the two `tools/rag-benchmark` changes of the bot branches: paired differences per stratum (#972, `27898f374`) and the unanswerable questions' breadth measures (#975, `2e5f24d62`).
- [x] First probe on main `720f98bd` + #969: built, never measured, because #984 merged meanwhile and became the release.
- [x] Merge `main` (#984): #984's packed page tables and #969's headings together as chunk convention `structured-cl100k-768-v6`; citation fixtures regenerated.
- [x] Second probe (never merged): `main` `45f6aa6c` + #969, clause, floor and table layout chosen by environment.
- [x] Staging, retrieval only, under the bench lock: the release twice; `p1` (packed) with seven clauses and the release clause again; floors 0.55, 0.60, 0.70, 0.72, 0.75; `p2` (a row a chunk) with two clauses; the release restored and measured; Deploy staging enabled.
- [x] Decision: no change to the query or the floors; ship #969 as v6 (see the design).
- [x] Documents: Search and Document specs (Tuning values), test matrices, roadmap, #969's increment.
- [x] 2026-11-30, the coordinator's review of the saved runs: #969 as built left a heading only in the `Section:` line, out of `body` and of merged sections (a functional defect); the `legal-003` explanation in the verification was wrong and is corrected; the scanned loss is reported against both release runs.
- [x] The heading opens the text of the passage it heads, a table's first passage too, trailing headings one last passage (design §6, from LightRAG and Haystack, read at their commits); still convention v6, which no shared environment ever served as a release. Tests at the chunker, the reader of recorded v2 chunks and the merged Search section; citation fixtures regenerated.
- [x] Merge `main` (`f0cc6366`, then `bd2b7b74` for #992's test fix).
- [x] Staging, one lock session (04:58–05:40 UTC): the release twice, the candidate twice after one re-index, the release restored and measured; Deploy staging enabled before the lock was released. Result under the rule fixed beforehand: mixed (scanned nDCG@10 −6.8 [−12.6, −2.1] and −6.4 [−11.8, −2.0]); no further variant tried.
- [x] 2026-11-30, [#997](https://github.com/kl3inIT/MemoryOS/issues/997): merge `main` (`23555a73`, #983's `DocumentChunk.MAX_TOKENS` kept beside v6); failing tests first, then every title and heading of the header on one line (LightRAG's `_clean_heading_text`), a cut inside `Section:` keeping the title line; citation fixtures regenerated, unchanged (no multi-line heading in them). No staging step: the owner decides whether to measure again.
- [x] 2026-11-30, the owner asked for one more measurement after #997 (coarse, retrieval only, no other variant): one lock session (06:21–07:00 UTC), `c4ea6579` against the release `23555a73` (`main`, already merged here) run twice, the candidate twice after one re-index, the release restored and measured. Result under the unchanged rule: merge recommended (scanned nDCG@10 +3.0 [−2.3, 9.5]; overall nDCG@10 −0.6 [−3.8, 2.7]); the mixed stratum is below zero (nDCG@10 −4.8 [−9.7, −0.2]). `main` moved to `faf5ca42` (#985) during the session; its Deploy staging run stopped at preflight, so staging still serves `23555a73`.
- [ ] Owner decision, weighing the mixed stratum; review and merge; then move this increment and [heading-path-only](../heading-path-only/design.md) to `completed/`.

## Staging rules

Every staging step held `flock /home/dat/.memoryos-bench.lock` (a `benchrank.hold` holder), ran with Deploy staging disabled, and ended with the release restored from `deployments/current.*` before the lock was released. Scripts: `/home/dat/.benchrank/{lib,phase0,phase1b,phase2b,phase2c}.sh` on zm. The 2026-11-30 session: `/home/dat/.benchhead/{lib,run,cmp,analyze}.sh`, with `headabs.py` and `perq.py` in `/apps/memoryos/promptfoo/bench-head-tools/`. The second session of 2026-11-30: `/home/dat/.benchhead2/{lib,run,cmp,analyze}.sh` and `dump.py`, with `perq.py`, `rank.py` and `heading.py` in `/apps/memoryos/promptfoo/bench-head2-tools/`.
