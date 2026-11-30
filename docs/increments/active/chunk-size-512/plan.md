# A 512-token chunk limit against 768 — plan

See the [design](design.md) and the [verification](verification.md). Issue [#974](https://github.com/kl3inIT/MemoryOS/issues/974). This increment is documents only: the product limit stays 768.

## Steps

- [x] Read #974 and its comments, and the method and last measurement (`c4ea6579`) of [search-ranking-consolidation](../search-ranking-consolidation/verification.md#after-the-997-fix-2026-11-30-retrieval-only-second-session). Reuse its scripts (`/home/dat/.benchhead2` on zm) in a new directory, `/home/dat/.bench974`, and leave the old ones as they are.
- [x] List every use of `DocumentChunk.MAX_TOKENS` and `StructuredDocumentChunker.MAX_TOKENS` ([design](design.md#every-use-of-the-limit)). Keep `ChatSearchProperties.SELECTION_TOKENS` at 38,400 in the test build. No other value that depends on the limit changes retrieval except through chunk size.
- [x] Make the candidate diff: limit 512, convention `structured-cl100k-512-v6`, selection budget held at 38,400. Run the targeted chunker tests on it: 57 of 58 pass. The one failure, `CitationFixtureChunksTest`, expects the fixture written at 768. Every chunk is at most 512 tokens.
- [x] Fix the decision rule before measuring ([design](design.md#decision-rule-fixed-before-measuring)).
- [x] Run one lock session on staging (10:34–11:06 UTC, 2026-11-30):
  - Deploy staging disabled, and every precondition checked;
  - the candidate built from the served release `abdd61b7` as the local test commit `30fc9589`, never pushed;
  - the release run twice, the candidate twice after one re-index, then the release restored, its index rebuilt and measured once;
  - every eligible document searchable on `structured-cl100k-768-v6`;
  - Deploy staging enabled, the candidate images removed, the lock released.
- [x] Analyse the runs: paired differences per stratum, the mixed questions, the eight questions of #974, chunk sizes and header share, and embedding tokens. Embeddings cost about $1.30 of the approved 2 USD.
- [x] Apply the rule: keep 768. No overall interval is entirely above zero against the first two release runs, and none is below zero.
- [x] Documents: this increment, the [roadmap](../../../roadmap.md), and the source of the 768 value in [Search tuning values](../../../specs/search.md#tuning-values).
- [ ] Owner review of the recommendation. Once the pull request merges, move this increment to `completed/`, fix links to it, and reconcile the roadmap.

Not done, by scope: 1024 (it needs V17's CHECK widened on the shared staging database; see the [design](design.md#out-of-scope)), keeping the leaf heading when the header is cut, a grounded Chat run, and any other variant or tuning. A real change of the limit would need its own pull request, with its effect on Chat's search budget and on stored data reviewed.
