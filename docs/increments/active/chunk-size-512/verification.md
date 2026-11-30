# A 512-token chunk limit against 768 — verification

See the [design](design.md) and the [plan](plan.md).

## Result

**Recommendation: keep 768.** The rule fixed before measuring is not met.

The 512 candidate has higher point estimates on three rank metrics: recall@10 +2.7, nDCG@10 +2.8 and MRR@10 +3.3. None of its overall intervals is entirely above zero against the first two release runs. The closest is nDCG@10, +2.8 [−0.4, 6.1].

Nothing is measured below zero overall or in any stratum's nDCG@10. Mixed-document passage recall@10 is lower, −6.6 [−14.2, 0.6], and the share of the depth filled with distinct documents falls by 1.9 points [−2.5, −1.2].

Against the restored release, nDCG@10 (+3.6 [0.3, 7.2]) and recall@10 (+3.3 [0.3, 6.9]) are above zero. The restored release itself sits 0.8 nDCG@10 below the first two runs after its rebuild, so the result is close.

This is a recommendation only. The product limit is unchanged, and no other variant was tried.

## Setup

- **Corpus and questions.** 61 documents (fingerprint `6f95c22c…`, all searchable at every run) and 120 questions: 97 that `exec` must answer and 23 it must decline.
- **Search configuration.** `text-embedding-3-large` at the served floor 0.65.
- **Benchmark.** `tools/rag-benchmark` from `abdd61b7`, `build_config.py --mode retrieval`, promptfoo in `memoryos-promptfoo`, 2 at a time. No Chat run.
- **Release.** `main` `abdd61b7` (#1001), served by staging since its Deploy staging run of 10:16 UTC:
  - images `ghcr.io/kl3init/memoryos-api@sha256:1800b381…` and `ghcr.io/kl3init/memoryos-worker@sha256:d60e2e33…`;
  - convention `structured-cl100k-768-v6`.
- **Candidate.** Built on zm from a local test commit, `30fc9589` on `abdd61b7`, never pushed:
  - images `memoryos-api:chunk512` (`sha256:f97c261a…`) and `memoryos-worker:chunk512` (`sha256:f5d3753c…`);
  - removed after the session.

  Its whole diff:

```diff
--- a/memoryos-core/src/main/java/io/memoryos/document/DocumentChunk.java
+++ b/memoryos-core/src/main/java/io/memoryos/document/DocumentChunk.java
-    public static final String CONVENTION = "structured-cl100k-768-v6";
+    public static final String CONVENTION = "structured-cl100k-512-v6";
     /** The most cl100k tokens one passage holds. */
-    public static final int MAX_TOKENS = 768;
+    public static final int MAX_TOKENS = 512;
--- a/memoryos-core/src/main/java/io/memoryos/chat/tools/ChatSearchProperties.java
+++ b/memoryos-core/src/main/java/io/memoryos/chat/tools/ChatSearchProperties.java
-import io.memoryos.document.DocumentChunk;
-    static final int SELECTION_TOKENS = 25 * DocumentChunk.MAX_TOKENS * 2;
+    static final int SELECTION_TOKENS = 25 * 768 * 2; // #974 test build: the release value, not the 512 limit
```

**Session.** One holder of `flock /home/dat/.memoryos-bench.lock` from 10:34:27 to 11:06:10 UTC, with Deploy staging disabled throughout:

- **Before measuring**, every check passed:
  - no Deploy staging run was queued or in progress;
  - staging served `origin/main` `abdd61b7`, both containers healthy;
  - there was no live index attempt, source sync, search index operation or `FUTURE` generation.
- **During the session**, before each switch and each run, the script checked that Deploy staging was still disabled and that the containers were the ones it had started. Nobody enabled it again and no deploy changed a container (no incident recorded).
- **Order:**
  1. The release twice.
  2. The candidate twice, after its one re-index (10:44:13–10:51:10 UTC; every eligible document searchable on `structured-cl100k-512-v6`, 148 of 148).
  3. The release restored and its index rebuilt (10:56:47–11:02:41 UTC; 149 of 149 eligible documents searchable on `structured-cl100k-768-v6`), then measured once.
- **After measuring:** Deploy staging enabled, the candidate images removed, the lock released.
- **Main** was `abdd61b7` at the start and at the end, so no deploy was skipped.
- **Disk:** 75% before the build, 78% before the candidate's re-index and 78% before the release's rebuild.

**Created during the measurement** (10:38:27–11:06:05 UTC): 1 document and 1 index attempt (`SUCCEEDED`). It was a 7-chunk PDF uploaded at 11:00:48, during the release's rebuild, after the candidate's runs and before `release3`. It is not a benchmark document: the corpus fingerprint was unchanged and the 61 documents kept their chunk counts.

## Tests on the test build

These ran on the candidate's working tree, `abdd61b7` plus the diff above, on a worker. Command:

```
./gradlew :memoryos-core:test --tests '*StructuredDocumentChunkerTest' --tests '*ExtractionArtifactReaderTest' --tests '*CitationFixtureChunksTest' --tests '*DocumentChunkServiceTest' --tests '*ChatSearchPropertiesTest' :memoryos-sources:test --tests '*LarkCitationChunksTest'
```

**Result: 58 tests, 57 passed and 1 failed.** The one failure expects 768.

| Class | Tests | Result |
| --- | --- | --- |
| `StructuredDocumentChunkerTest` | 36 | pass; five tests check every chunk `<= StructuredDocumentChunker.MAX_TOKENS` (512 here) |
| `ExtractionArtifactReaderTest` | 16 | pass |
| `DocumentChunkServiceTest` | 2 | pass |
| `ChatSearchPropertiesTest` | 2 | pass; the selection budget is still 38,400 |
| `LarkCitationChunksTest` (sources) | 1 | pass; its fixture is unchanged at 512 |
| `CitationFixtureChunksTest` | 1 | **fails: `chunks.json is stale`.** The committed fixture was written at 768. |

I regenerated the fixture at 512 (`MEMORYOS_CITATION_FIXTURES_WRITE=true`), compared it with the committed one, and restored the committed one.

- **What changed.** Only the `markdown` and `text` fixtures changed. Each is one long Markdown or plain-text paragraph run, and each is still two chunks; only the split point moved:
  - `markdown`: 1,644 + 142 characters → 1,096 + 690;
  - `text`: 1,625 + 107 → 1,078 + 654.
- **Same text.** Their bodies joined are the same text.
- **Within 512.** Every chunk is at most 512 tokens: `DocumentChunk`'s constructor rejects a `tokenCount` above `MAX_TOKENS`, and the write run passed.
- **Unchanged.** `docx`, `pdf` and `xlsx` are unchanged.

On staging, the largest candidate chunk is 512 tokens (`max(token_count)`, table below).

## Runs

The evals are in promptfoo. The exports are gzipped in the promptfoo volume under `/home/promptfoo/.promptfoo/b974/`, and the scripts, logs and chunk dumps are in `/home/dat/.bench974/` on zm.

| Run | Build, index | Eval | Recall@10 | nDCG@10 | MRR@10 | Passage recall@10 | Tempting first |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `release1` | release `abdd61b7`, 768 | `eval-9M3-2026-11-30T10:38:37` | 84.1% [78.1, 89.7] | 61.0% [54.7, 67.3] | 57.1% [49.5, 64.9] | 62.9% [54.6, 71.2] | 4.0% [0.0, 12.0] |
| `release2` | the same | `eval-UPb-2026-11-30T10:41:42` | identical to `release1` on every row | | | | |
| `candidate1` | test build `30fc9589`, 512 | `eval-JQB-2026-11-30T10:51:18` | 86.9% [81.3, 91.9] | 63.8% [57.5, 70.2] | 60.5% [52.7, 68.5] | 61.1% [52.9, 69.2] | 4.0% [0.0, 12.0] |
| `candidate2` | the same | `eval-RR0-2026-11-30T10:54:18` | identical to `candidate1` on every row | | | | |
| `release3` | release restored, 768 rebuilt | `eval-eZJ-2026-11-30T11:02:48` | 83.6% [77.3, 89.4] | 60.2% [53.9, 66.5] | 56.1% [48.4, 64.0] | 62.4% [54.0, 70.6] | 4.0% [0.0, 12.0] |

In every run, `no_result` is 0%. `documents_returned` is 86.5% for the candidate against 88.4% (`release1`) and 88.5% (`release3`).

## Paired differences

Points; 95% bootstrap intervals; **bold** marks an interval that excludes zero. Many metrics and strata are compared with no correction for multiple comparisons. Since `release1` = `release2` and `candidate1` = `candidate2`, each comparison against those runs is one row.

| Comparison | Stratum (n) | Recall@10 | nDCG@10 | MRR@10 | Passage recall@10 | Tempting first (n) |
| --- | --- | --- | --- | --- | --- | --- |
| `release2` − `release1` (noise) | every stratum | 0.0 | 0.0 | 0.0 | 0.0 | 0.0 |
| `release3` − `release1` (noise across a 768 rebuild) | All (97) | −0.5 [−3.1, 1.5] | −0.8 [−2.5, 0.7] | −1.0 [−3.0, 0.8] | −0.5 [−3.1, 1.5] | 0.0 (25) |
| | text (43) | −2.3 [−7.0, 0.0] | −2.3 [−5.8, 1.1] | −2.2 [−6.7, 1.9] | +1.2 [0.0, 3.5] | 0.0 (11) |
| | mixed (31) | +1.6 [0.0, 4.8] | +0.5 [−0.3, 1.7] | −0.2 [−0.5, 0.0] | 0.0 | 0.0 (9) |
| | scanned (23) | 0.0 | 0.0 | 0.0 | −4.3 [−13.0, 0.0] | 0.0 (5) |
| candidate − `release1` (= − `release2`) | All (97) | +2.7 [−1.4, 6.9] | +2.8 [−0.4, 6.1] | +3.3 [−1.2, 8.2] | −1.8 [−6.0, 2.3] | 0.0 (25) |
| | text (43) | 0.0 [−7.0, 7.0] | +3.1 [−2.3, 8.9] | +3.6 [−3.8, 11.3] | −0.9 [−7.2, 4.4] | 0.0 (11) |
| | mixed (31) | +3.8 [−2.2, 10.2] | +2.7 [−2.8, 8.8] | +4.2 [−4.5, 14.0] | −6.6 [−14.2, 0.6] | 0.0 (9) |
| | scanned (23) | +6.5 [0.0, 17.4] | +2.3 [−2.0, 7.4] | +1.5 [−3.0, 7.3] | +2.9 [−4.3, 13.0] | 0.0 (5) |
| candidate − `release3` | All (97) | **+3.3 [0.3, 6.9]** | **+3.6 [0.3, 7.2]** | +4.4 [−0.4, 9.5] | −1.3 [−5.9, 3.5] | 0.0 (25) |
| | text (43) | +2.3 [0.0, 7.0] | +5.4 [−0.5, 11.6] | +5.9 [−2.3, 14.4] | −2.0 [−8.9, 3.5] | 0.0 (11) |
| | mixed (31) | +2.2 [−3.2, 7.5] | +2.2 [−2.9, 7.7] | +4.4 [−4.4, 14.2] | −6.6 [−14.2, 0.6] | 0.0 (9) |
| | scanned (23) | +6.5 [0.0, 17.4] | +2.3 [−2.0, 7.4] | +1.5 [−3.0, 7.3] | +7.2 [−2.9, 20.3] | 0.0 (5) |

`documents_returned` (all 120 questions): candidate − `release1` −1.9 [−2.5, −1.2]; candidate − `release3` −1.9 [−2.6, −1.4]. With shorter chunks, the 50 results hold fewer distinct documents.

**Repeat runs are identical, but a 768 rebuild is not.** `release1` and `release2` are identical, and so are `candidate1` and `candidate2`. `release3`, the same build after a rebuild, differs on 12 questions:

- nDCG@10 lower on `governance-004`, `hr-001` (−0.369 each), `finance-015` (−0.315), `investor-relations-004`, `investor-relations-002`, `finance-001` and `hr-011`;
- nDCG@10 higher on `investor-relations-006` (+0.369), `cross-001` (+0.177), `cross-018` and `investor-relations-009`;
- passage recall@10 lower on `legal-001` (−1.0).

A rebuild re-embeds every chunk, so this is the noise any re-indexed build carries: about 1 nDCG@10 point overall and 2 in the text stratum. The candidate carries it too.

## The decision rule

| Condition, against `release1` and `release2` | Result |
| --- | --- |
| The tests pass, apart from expectations of 768 | Holds: the only failure is the citation fixture written at 768 |
| At least one overall metric of recall@10, nDCG@10, MRR@10 or passage recall@10 has an interval entirely above zero | **Fails:** recall@10 +2.7 [−1.4, 6.9], nDCG@10 +2.8 [−0.4, 6.1], MRR@10 +3.3 [−1.2, 8.2], passage recall@10 −1.8 [−6.0, 2.3] |
| None of these four has an overall interval entirely below zero | Holds |
| The nDCG@10 interval of no stratum is entirely below zero | Holds: text +3.1 [−2.3, 8.9], mixed +2.7 [−2.8, 8.8], scanned +2.3 [−2.0, 7.4] |

**So keep 768.** The 512 candidate has no measured gain over the first two release runs, and no measured loss.

Against the restored `release3`, two overall intervals are above zero: recall@10 +3.3 [0.3, 6.9] and nDCG@10 +3.6 [0.3, 7.2]. That is about the 0.8-point drop of `release3` itself, so the rule's comparison and the restored comparison fall on either side of zero. Read the gain as possible but not shown.

## Mixed questions (31)

Per question, candidate − `release1`; `release2` gives the same.

- **nDCG@10:** 20 changed.
  - Down: `governance-011` −0.307, `cross-023` −0.226, `cross-005` −0.193, `legal-010` −0.071, `governance-017` −0.056, `hr-011` −0.052, `hr-015` −0.047, `cross-004` −0.043, `cross-007` −0.043, `cross-038` −0.027, `cross-013` −0.019, `governance-012` −0.019.
  - Up: `governance-015` +0.053, `cross-039` +0.069, `cross-022` +0.148, `cross-008` +0.199, `finance-012` +0.208, `cross-040` +0.307, `cross-002` +0.454, `cross-001` +0.511.
- **MRR@10:**
  - Down: `cross-023` and `governance-011` −0.500, `cross-005` −0.125, `legal-010` −0.075, `cross-038`, `hr-011` and `hr-015` −0.050, `cross-013` and `governance-012` −0.033.
  - Up: `governance-015` +0.075, `cross-039` +0.133, `cross-008` and `finance-012` +0.500, `cross-001` +0.667, `cross-002` +0.857.
- **Passage recall@10:**
  - Down: `cross-004`, `cross-008`, `hr-009` and `hr-015` −0.500, `finance-012` −0.400, `hr-011` −0.333.
  - Up: `governance-011` +0.200, `cross-040` +0.500.

  So `cross-008` and `finance-012` rank their gold document first but return fewer of its expected passages.

Against `release3`, the mixed nDCG@10 changes are the same except two: `cross-001` is +0.334, since `release3` moved it up, and `hr-011` is −0.025.

**The eight questions named in #974.** These were chosen because they moved in the v5-to-v6 comparison, so they describe that effect and are not evidence on their own. This session has no v5 build: it does not show that 512 restores v5, nor that chunk length caused the earlier drop.

For each question below:

- "Ranks" are those of its gold documents in the ranked list; a rank above 10 is outside the scored depth.
- "Above" lists the documents ranked above the first gold one.
- Unless the release cells say otherwise, `release1`, `release2` and `release3` give the same result.

| Question | Gold | Release: ranks, above | Candidate: ranks, above |
| --- | --- | --- | --- |
| `cross-005` | `svc-bctc-hn-q2-2026`, `svc-tb-nhansu-2026-07` | 8, 19; `svc-bctc-hn-soatxet-h1-2026`, `svc-bcqt-6t-2026`, `svc-bctc-hn-q1-2025`, `hax-bctn-2025`, `svc-bctc-rieng-kiemtoan-2025`, `svc-quyche-cbtt-2024`, `hax-bctc-hn-q4-2025` | 12, 34 (nDCG@10 0); the same, less `svc-quyche-cbtt-2024`, plus `svc-bctn-2024`, `svc-bctn-2025`, `svc-bctc-rieng-q1-2026`, `svc-bctc-hn-soatxet-h1-2025`, `hax-bctc-hn-kiemtoan-2025` |
| `governance-010` | `svc-bb-nq-dhdcd-2026` | 2; `svc-bb-dhdcd-2024` | 2; `svc-bb-dhdcd-2024` (unchanged) |
| `cross-001` | `svc-bb-nq-dhdcd-2026`, `svc-totrinh-loinhuan-2025` | 3, 11 (`release3`: 3, 10); `hax-bb-nq-dhdcd-2025`, `svc-bb-nq-dhdcd-2025` | 1, 7; none |
| `cross-013` | `svc-bb-nq-dhdcd-2026`, `svc-tb-nhansu-2026-06` | 5, 11; `svc-bcqt-6t-2026`, `svc-bcqt-nam-2024`, `svc-bcqt-6t-2025`, `svc-bb-dhdcd-2024` | 6, 12; the same plus `svc-bcqt-6t-2024` |
| `finance-012` | `svc-bctc-hn-q2-2026`, `svc-bctc-hn-soatxet-h1-2026` | 2, 5; `hax-bctn-2025` | 1, 6; none |
| `cross-008` | `svc-dieule-lan15-2025`, `svc-tb-nhansu-2026-07` | 2, 4; `svc-tb-nhansu-2024-09` | 1, 5; none |
| `legal-010` | `svc-nq-gdlq-2026` | 5; `svc-nq-dhdcd-lyk-2024-10`, `svc-quyche-baucu-duthao-2024`, `svc-quyche-qtnb-2021`, `svc-quyche-cbtt-2024` | 8; the same plus `hax-dieule-lan22-2023`, `svc-dieule-lan14-2025`, `svc-bcqt-6t-2026` |
| `cross-007` | `svc-bcqt-6t-2025`, `svc-dieule-lan14-2025` | 1, 3; none | 1, 4; none |

At 512, three of the seven that fell from v5 to v6 rank their first gold document first (`cross-001`, `finance-012`, `cross-008`), and three rank it lower than the release (`cross-005`, `cross-013`, `legal-010`). In each case, the documents that move above are of the same kinds as the gold ones, from other periods or companies: financial statements and annual reports (`cross-005`), governance reports (`cross-013`), and charters and a governance report (`legal-010`). `governance-010` is unchanged.

Over all 97 questions, the candidate changes at least one of the four metrics on 58 questions, against 12 for the rebuilt release.

## Chunks

Every current chunk of the 61 benchmark documents, read from `document_chunks` while each build served, by the document's text layer:

- **Tokens:** the stored `token_count`. It equals `tiktoken` `cl100k_base` on every chunk: 6,331 of 6,331 and 8,349 of 8,349.
- **Header:** what `DocumentChunk.body()` removes, the `Title:` line and a `Section:` line.
- **Header share:** the mean over chunks of header tokens ÷ chunk tokens; in brackets, header tokens ÷ all tokens.

| Build | Layer | Chunks (tables) | Mean tokens | p95 | Max | Mean header tokens | Header share |
| --- | --- | --- | --- | --- | --- | --- | --- |
| release, 768 (`release1`; `release3` the same) | all | 6,331 (2,618) | 434 | 755 | 768 | 87.1 | 26.7% (20.1%) |
| | text | 2,879 (1,252) | 435 | 755 | 768 | 81.8 | 25.4% (18.8%) |
| | mixed | 232 (82) | 376 | 740 | 766 | 86.3 | 31.0% (23.0%) |
| | scanned | 3,220 (1,284) | 438 | 756 | 768 | 92.0 | 27.6% (21.0%) |
| candidate, 512 | all | 8,349 (3,847) | 352 | 507 | 512 | 89.1 | 29.4% (25.3%) |
| | text | 3,802 (1,846) | 351 | 507 | 512 | 83.5 | 28.0% (23.8%) |
| | mixed | 285 (106) | 324 | 504 | 512 | 88.2 | 33.1% (27.2%) |
| | scanned | 4,262 (1,895) | 356 | 507 | 512 | 94.2 | 30.5% (26.5%) |

The 192-token header bound is unchanged, so at 512 a quarter of all chunk tokens are header (25.3%, up from 20.1%). Across all of staging, the 148 documents went from 14,899 chunks at 768 to 18,113 at 512.

## OpenAI embeddings

From `ai_usage` for `text-embedding-3-large`, from just before the first run (10:38:27 UTC) to just after the last (11:06:05):

| Flow | Calls | Input tokens |
| --- | --- | --- |
| `EMBEDDING_INDEXING` | 1,217 | 10,018,219 |
| `EMBEDDING_QUERY` | 516 | 17,524 |

The indexing tokens cover:

- the 512 re-index;
- the 768 rebuild;
- the document uploaded at 11:00, whose 7 chunks hold 1,300 tokens.

`ai_usage` holds no price for this model: `cost_usd` is 0, and every call is in `unknown_cost_calls`. At OpenAI's list price of $0.13 per 1M tokens, that is about **$1.30**: $1.302 for indexing and $0.002 for queries. This is within the approved 2 USD, and nothing was re-indexed twice.

## Commands

On zm, as the node's user, through `node_exec`:

```
sudo setsid nohup bash /home/dat/.bench974/wrap.sh >> /home/dat/.bench974/run.log 2>&1 &   # the whole session (retries under the lock, up to two hours)
bash /home/dat/.bench974/analyze.sh > /home/dat/.bench974/analyze.out                     # read-only: cmp.sh, perq.py, rank.py, hdr.py
```

The analysis tools `perq.py` and `rank.py` are in `/apps/memoryos/promptfoo/bench-974-tools/`. `hdr.py` (header share) uses a `tiktoken` wheel unpacked under `/home/dat/.bench974/site`.
