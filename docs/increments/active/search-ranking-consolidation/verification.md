# Search ranking consolidation — verification

See the [design](design.md) and the [plan](plan.md).

## Staging measurement, 2026-11-29 (retrieval only)

**Setup.** Staging on `zm`, the benchmark corpus (61 documents, fingerprint `6f95c22c…`, all searchable at every run), 120 questions (97 that `exec` must answer, 23 it must decline), `text-embedding-3-large` at the served floor 0.65, `tools/rag-benchmark` `build_config.py --mode retrieval` with this branch's two tool changes, promptfoo in `memoryos-promptfoo`, 2 at a time. No grounded Chat run. Every step held `flock /home/dat/.memoryos-bench.lock` (22:16–00:07 UTC) with Deploy staging disabled; the release was restored (`45f6aa6c`, PRESENT `structured-cl100k-768-v5`, both containers healthy) and Deploy staging enabled before the lock was released. The probe image (`main` 45f6aa6c + #969 + variants by environment, never merged) was built on zm from a local commit that was never pushed (its diff against `main` is `/home/dat/.benchrank/probe2.patch` on zm) and removed afterwards.

**Not clean.** Staging re-extracted 83 documents with PaddleOCR between 21:06 and about 22:27 UTC after #984's deploy (its `lines=spotting-v2`), and a few ingestions still ran until about 22:35; the corpus text can differ slightly between runs. The same configuration measured twice is the noise floor: release against release 10 minutes apart, nDCG@10 +0.7 [0.0, 1.8], MRR@10 +1.3 [−0.0, 3.2]; `p1` release clause against itself, nDCG@10 −0.1 [−1.0, 0.6]. Differences of that size are noise.

**Runs** (eval ids in promptfoo; exports, gzipped, in the promptfoo volume under `/home/promptfoo/.promptfoo/brank/` on zm; scripts and logs in `/home/dat/.benchrank/`):

| Run | Build, index | Eval | Recall@10 | nDCG@10 | MRR@10 | Passage recall@10 | Tempting first | Chunks |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `v4-b` | release `2384b420` (title^2, a row a chunk, heading chunks), v4, from the #966 measurement | `eval-75r-2026-11-29T20:01:22` | 85.7% [80.1, 91.2] | 61.2% [55.4, 67.1] | 58.0% [50.5, 65.6] | 49.3% [41.3, 57.4] | 8.0% | |
| `release2` | release `45f6aa6c` (#984), v5 | `eval-hpB-2026-11-29T22:28:10` | 84.7% [78.7, 90.4] | 61.2% [55.1, 67.2] | 58.4% [51.0, 66.0] | 57.6% [49.6, 65.6] | 4.0% | 9,932 |
| `p1-release` | probe, #984 clause, packed page tables + #969 headings (`p1`) | `eval-dsz-2026-11-29T22:39:43` | 83.1% [76.6, 89.0] | 60.7% [54.4, 67.0] | 58.0% [50.3, 65.9] | 60.0% [51.9, 68.2] | 4.0% | 6,295 |
| `p1-release2` | the same, 26 min later | `eval-m5g-2026-11-29T23:05:34` | 82.9% [76.4, 89.0] | 60.6% [54.2, 66.9] | 57.5% [49.7, 65.2] | 59.5% [51.3, 67.7] | 4.0% | |
| `p1-old` | `title^2` on `content` | `eval-QM1-2026-11-29T22:43:03` | 81.8% [75.6, 87.6] | 61.1% [54.8, 67.4] | 59.5% [52.0, 67.2] | 60.5% [51.7, 69.1] | 4.0% | |
| `p1-onyx-body` | #981 as opened (phrase 1.5, no halving) | `eval-o3I-2026-11-29T22:46:08` | 81.6% [75.3, 87.6] | 60.0% [53.6, 66.3] | 57.7% [50.1, 65.4] | 58.8% [50.7, 67.1] | 4.0% | |
| `p1-onyx-body-accent` | phrase 1.5 with halving | `eval-x8Q-2026-11-29T22:49:22` | 82.9% [76.4, 89.0] | 60.6% [54.2, 66.9] | 57.5% [49.7, 65.2] | 59.7% [51.6, 68.0] | 4.0% | |
| `p1-p984-noaccent` | #984 without halving | `eval-WhA-2026-11-29T22:52:39` | 81.6% [75.3, 87.6] | 60.0% [53.6, 66.3] | 57.7% [50.1, 65.4] | 58.8% [50.7, 67.1] | 4.0% | |
| `p1-onyx-content` | Onyx's clause on `content` | `eval-O3g-2026-11-29T22:55:45` | 81.3% [75.1, 87.3] | 61.4% [55.0, 67.7] | 60.7% [53.1, 68.5] | 58.6% [49.9, 67.3] | 4.0% | |
| `p1-pr980` | #980's clause | `eval-zIb-2026-11-29T22:59:03` | 85.7% [80.2, 90.8] | 62.2% [56.2, 68.1] | 59.9% [52.4, 67.7] | 62.9% [54.5, 71.2] | 4.0% | |
| `p1-body-only` | #984 without the title clauses | `eval-1dd-2026-11-29T23:02:25` | 81.4% [74.7, 87.6] | 59.6% [53.0, 66.1] | 56.9% [49.1, 64.7] | 59.0% [50.8, 67.4] | 4.0% | |
| `p1-release-f0.55` | floor 0.55 | `eval-YLU-2026-11-29T23:08:59` | 82.9% [76.4, 89.0] | 60.6% [54.2, 66.9] | 57.5% [49.7, 65.2] | 59.7% [51.6, 68.0] | 4.0% | |
| `p1-release-f0.60` | floor 0.60 | `eval-ojs-2026-11-29T23:12:22` | 82.9% [76.4, 89.0] | 60.6% [54.2, 66.9] | 57.5% [49.7, 65.2] | 59.7% [51.6, 68.0] | 4.0% | |
| `p1-release-f0.70` | floor 0.70 | `eval-Tzq-2026-11-29T23:15:43` | 82.9% [76.4, 89.0] | 60.8% [54.3, 67.1] | 57.8% [50.2, 65.6] | 59.7% [51.6, 68.0] | 4.0% | |
| `p1-release-f0.72` | floor 0.72 | `eval-3gE-2026-11-29T23:19:04` | 83.9% [77.5, 89.8] | 61.0% [54.6, 67.2] | 57.5% [49.9, 65.3] | 59.4% [51.4, 67.5] | 4.0% | |
| `p1-release-f0.75` | floor 0.75 | `eval-9QY-2026-11-29T23:22:31` | 80.7% [73.9, 87.0] | 57.7% [51.2, 64.2] | 53.9% [46.2, 61.7] | 56.0% [47.9, 64.2] | 4.0% | |
| `p2-release` | #984 clause, one chunk a table row + #969 headings (`p2`) | `eval-LEU-2026-11-29T23:49:43` | 82.8% [76.5, 88.8] | 56.9% [50.8, 63.0] | 52.6% [45.3, 60.2] | 56.8% [48.5, 65.2] | 4.0% | 20,806 |
| `p2-pr980` | #980's clause on `p2` | `eval-mxI-2026-11-29T23:53:03` | 86.3% [80.6, 91.6] | 60.6% [55.0, 66.5] | 57.2% [49.9, 64.9] | 57.5% [49.2, 66.0] | 4.0% | |
| `release-after` | release restored, v5 rebuilt | `eval-yxt-2026-11-30T00:05:09` | 83.9% [77.7, 89.8] | 62.0% [55.7, 68.2] | 59.6% [51.8, 67.4] | 56.2% [48.0, 64.5] | 4.0% | 9,932 |

`release` (`eval-UCO-2026-11-29T22:19:52`) ran while the re-extraction was still finishing; `release2` is its pair. `no_result` is 0% over the 23 unanswerable questions in every run.

**Paired differences** (run minus baseline, all 97 or 25 questions, and the strata that cross zero):

| Comparison | Recall@10 | nDCG@10 | MRR@10 | Passage recall@10 | Note |
| --- | --- | --- | --- | --- | --- |
| `p1-release2` − `release2` (#969 on #984) | −1.8 [−5.3, 1.4] | −0.5 [−3.7, 2.8] | −1.0 [−5.6, 3.7] | +1.9 [−2.9, 6.6] | scanned nDCG@10 −5.5 [−11.8, −0.3] (n=23) |
| `p1-release` − `v4-b` (this branch against the old release) | −2.7 [−6.5, 0.9] | −0.5 [−4.5, 3.6] | −0.0 [−5.5, 5.6] | **+10.7 [4.9, 16.7]** | scanned nDCG@10 −8.6 [−17.0, −0.7] |
| `release2` − `v4-b` (#984 against the old release) | −1.0 [−5.7, 3.1] | −0.1 [−3.7, 3.6] | +0.4 [−4.3, 5.3] | **+8.3 [2.6, 14.0]** | |
| `p1-old` − `p1-release` | −1.3 [−6.4, 3.6] | +0.3 [−3.4, 4.1] | +1.6 [−3.2, 6.3] | +0.5 [−4.3, 5.4] | |
| `p1-onyx-body` − `p1-release` | −1.5 [−4.6, 1.1] | −0.8 [−2.9, 1.3] | −0.2 [−3.2, 2.8] | −1.2 [−2.9, 0.3] | identical to `p1-p984-noaccent` on every question |
| `p1-onyx-content` − `p1-release` | −1.8 [−7.1, 3.3] | +0.7 [−3.2, 4.6] | +2.8 [−2.4, 8.0] | −1.4 [−5.8, 3.0] | mixed MRR@10 +11.3 [1.0, 22.2] (n=31) |
| `p1-pr980` − `p1-release` | +2.6 [−2.1, 7.6] | +1.4 [−2.0, 4.9] | +2.0 [−2.5, 6.7] | +2.9 [−1.3, 7.6] | |
| `p1-body-only` − `p1-release` | −1.7 [−4.6, 0.3] | **−1.2 [−2.4, −0.0]** | −1.0 [−2.9, 0.7] | −1.0 [−2.7, 0.3] | |
| `p1-release-f0.55` − `p1-release2` | 0.0 | −0.0 [−0.1, 0.0] | −0.0 [−0.1, 0.0] | +0.3 [0.0, 0.8] | 0.60 gives the same rows |
| `p1-release-f0.70` − `p1-release2` | 0.0 | +0.1 [−0.2, 0.5] | +0.3 [0.0, 0.9] | +0.3 [0.0, 0.8] | |
| `p1-release-f0.72` − `p1-release2` | +1.0 [0.0, 3.1] | +0.3 [−0.9, 1.8] | +0.0 [−1.7, 1.9] | −0.1 [−2.6, 2.7] | |
| `p1-release-f0.75` − `p1-release2` | −2.2 [−5.8, 0.9] | **−3.0 [−5.9, −0.2]** | **−3.6 [−7.4, −0.1]** | **−3.5 [−7.3, −0.3]** | |
| `p2-release` − `p1-release2` (one chunk a row against packed) | −0.1 [−4.0, 3.9] | **−3.7 [−6.9, −0.6]** | **−4.8 [−9.0, −0.9]** | −2.7 [−7.9, 2.5] | documents returned −7.1 [−8.3, −5.9] |
| `p2-pr980` − `p2-release` | +3.4 [−1.2, 8.2] | **+3.7 [0.6, 7.1]** | **+4.5 [0.5, 9.1]** | +0.8 [−2.9, 4.4] | |
| `release-after` − `release2` | −0.8 [−3.1, 0.8] | +0.8 [−0.5, 2.3] | +1.2 [−0.4, 3.2] | −1.4 [−4.5, 1.0] | restore check |

Bold: the interval excludes zero. Tempting first is 4.0% (1 of 25) in every probe run with no paired difference.

**Where #969 loses on scanned documents** (`p1-release2` − `release2`, nDCG@10 per question): `governance-001` −0.50, `legal-003` −0.37, `legal-001` −0.29, `finance-011` −0.19 and three smaller ones, against `finance-003` +0.13 and `legal-009` +0.07. One of `legal-003`'s evidence quotes is a heading (`2.2. Phiếu Lấy Ý Kiến không hợp lệ:`); without its own chunk a heading lives only in the `Section:` line, which the `body` clause does not match. That is a likely cause for such questions; it was not checked chunk by chunk.

**Chunk counts** (corpus, ELIGIBLE, current generation): v5 release 9,932 (2,609 table chunks); `p1` 6,295 (2,615); `p2` 20,806 (17,126).

**Disk.** zm reached 91% (175 G of 193 G) during the run, above OpenSearch's high watermark, and the `p2` rebuild could not create its index (`search.generation.automatic_rebuild_failed`, `SearchUnavailableException`). With the coordinator's approval the default builder's cache was pruned (`docker builder prune -f`, 15.89 GB) and the canceled #972 task's `t972b` images removed: 84% after. The probe images were removed after the restore: 84% (162 G) at the end.

**Commands.**

```
sudo bash /home/dat/.benchrank/phase1b.sh      # release2, p1 rebuild, clause sweep
sudo bash /home/dat/.benchrank/phase2b.sh release pr980   # floors (stopped at the p2 rebuild by the disk)
sudo bash /home/dat/.benchrank/phase2c.sh      # p2 after the prune, restore, release-after, Deploy staging enabled
/home/dat/.benchrank/cmp.sh <run> <baseline>   # summary.py --against, All and per layer
```

## Local checks

See the pull request for the final list: `:memoryos-core:test` for the chunker, extraction-artifact, citation-fixture and keyword-query classes, the module boundary tests, `pnpm --dir web check` (citation-locating floors), and `uv run --extra dev pytest` in `tools/rag-benchmark`.
