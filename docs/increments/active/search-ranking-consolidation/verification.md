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

**Where #969 loses on scanned documents** (`p1-release2` − `release2`, nDCG@10 per question): `governance-001` −0.50, `legal-003` −0.37, `legal-001` −0.29, `finance-011` −0.19 and three smaller ones, against `finance-003` +0.13 and `legal-009` +0.07. Corrected on 2026-11-30: `legal-003` is not lost for its heading. The heading its evidence quotes, `2.2. Phiếu Lấy Ý Kiến không hợp lệ:`, is in the returned body text of `p1-release2`; the gold document goes from rank 1 to rank 2, the release's separate heading chunks are gone, and the returned passage is longer. `legal-001` is a depth-boundary case: rank 10 (nDCG@10 0.289) in `release2` and rank 11 (0.000) in `release-after`, the same release configuration. What #969 did lose is functional, not proven to be the ranking loss: a heading lived only in the `Section:` line, which `DocumentChunk.body()` drops and a merged section keeps only for its first passage, so `governance-001`'s `6. Giới thiệu và thông qua Chương trình của Đại Hội` was in no returned section of `p1-release2`. The clauses on `content`, where `Section:` is searchable, do not recover these questions either (`governance-001` 0.43-0.50 against 1.00, `legal-003` 0.63 against 1.00 in `p1-pr980`, `p1-onyx-content`, `p1-old`).

**"Scanned is worse" depends on the baseline.** Against the same release configuration measured twice, `p1-release2`'s scanned nDCG@10 is −5.5 [−11.8, −0.3] against `release2` and −4.2 [−10.3, 0.6] against `release-after`; the two release runs differ by −1.3 [−4.0, 0.2] on scanned documents. Scanned (23 questions) is one of several strata, with no correction for comparing many, so one of the two intervals just missing zero is weak evidence.

**Chunk counts** (corpus, ELIGIBLE, current generation): v5 release 9,932 (2,609 table chunks); `p1` 6,295 (2,615); `p2` 20,806 (17,126).

**Disk.** zm reached 91% (175 G of 193 G) during the run, above OpenSearch's high watermark, and the `p2` rebuild could not create its index (`search.generation.automatic_rebuild_failed`, `SearchUnavailableException`). With the coordinator's approval the default builder's cache was pruned (`docker builder prune -f`, 15.89 GB) and the canceled #972 task's `t972b` images removed: 84% after. The probe images were removed after the restore: 84% (162 G) at the end.

**Commands.**

```
sudo bash /home/dat/.benchrank/phase1b.sh      # release2, p1 rebuild, clause sweep
sudo bash /home/dat/.benchrank/phase2b.sh release pr980   # floors (stopped at the p2 rebuild by the disk)
sudo bash /home/dat/.benchrank/phase2c.sh      # p2 after the prune, restore, release-after, Deploy staging enabled
/home/dat/.benchrank/cmp.sh <run> <baseline>   # summary.py --against, All and per layer
```

## Heading in the passage text, 2026-11-30 (retrieval only)

**These numbers are from the build of `0fe827f6`, before the [#997](https://github.com/kl3inIT/MemoryOS/issues/997) fix below, so they do not describe the current head**; the fix changes the content of every chunk under a multi-line heading, and it was not measured.

The fix for the defect above ([design §6](design.md#6-a-heading-in-the-passage-text)) measured against the release under the decision rule fixed before measuring: recommend merging if the functional tests pass, no overall metric's interval is entirely below zero against either release run, and the scanned nDCG@10 interval includes zero against both; otherwise it is mixed and no further variant is tried.

**Setup.** As above (61 documents, fingerprint `6f95c22c…`, 120 questions, `text-embedding-3-large` at 0.65, `build_config.py --mode retrieval` from this branch, promptfoo 2 at a time), no Chat run. `main` had moved to `bd2b7b74` (#991 web, #992 test only), which staging served (Deploy staging deployed it 04:04–04:12 UTC); the old runs above are not the baseline. One lock session, `flock /home/dat/.memoryos-bench.lock` held 04:58–05:40 UTC with Deploy staging disabled: the release twice, the candidate (this branch at `0fe827f6`, built on zm, convention `structured-cl100k-768-v6`, one re-index) twice, the release restored (PRESENT v5, 9,927 chunks, both containers healthy on `bd2b7b74`) and measured once, Deploy staging enabled, the candidate images removed, then the lock released. The corpus was stable: the release measured twice gave identical rows, as did the candidate. Scripts, logs and `analyze.out` in `/home/dat/.benchhead/` on zm; exports, gzipped, in `/home/promptfoo/.promptfoo/bhead/`.

| Run | Build | Eval | Recall@10 | nDCG@10 | MRR@10 | Passage recall@10 | Chunks (tables), mean tokens |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `release1` | release `bd2b7b74`, v5 (heading chunks) | `eval-RNs-2026-11-30T05:05:56` | 84.2% [78.0, 90.0] | 61.0% [54.8, 67.1] | 58.3% [50.7, 65.9] | 57.1% [48.9, 65.3] | 9,927 (2,605), 302 |
| `release2` | the same | `eval-sP6-2026-11-30T05:09:16` | identical to `release1` on every row | | | | |
| `candidate1` | this branch, v6 (heading in the passage text) | `eval-oG0-2026-11-30T05:20:47` | 83.4% [77.1, 89.3] | 59.0% [52.9, 65.1] | 55.2% [47.7, 63.0] | 63.3% [54.9, 71.6] | 6,332 (2,619), 435 |
| `candidate2` | the same | `eval-OcK-2026-11-30T05:24:30` | identical to `candidate1` on every row | | | | |
| `release3` | release restored, v5 rebuilt | `eval-4Tt-2026-11-30T05:36:56` | 83.7% [77.5, 89.5] | 61.2% [55.0, 67.5] | 58.9% [51.1, 66.7] | 56.0% [47.9, 64.4] | 9,927 (2,605), 302 |

Tempting first is 4.0% (1 of 25) and `no_result` 0% in every run; `documents_returned` is 87.1% for the candidate against 86.1% (+1.1 [0.5, 1.6]).

**Paired differences** (`candidate1` and `candidate2` are identical, so one row each; release-to-release rows are the noise):

| Comparison | Stratum (n) | Recall@10 | nDCG@10 | MRR@10 | Passage recall@10 |
| --- | --- | --- | --- | --- | --- |
| `release2` − `release1` (noise) | every stratum | 0.0 | 0.0 | 0.0 | 0.0 |
| `release3` − `release1` (noise, across a v5 rebuild) | All (97) | −0.5 [−3.1, 1.5] | +0.3 [−0.9, 1.6] | +0.7 [−0.9, 2.6] | −1.0 [−3.1, 0.0] |
| | scanned (23) | −2.2 [−13.0, 6.5] | −0.4 [−3.7, 2.3] | 0.0 [−1.3, 1.3] | −4.3 [−13.0, 0.0] |
| candidate − `release1` (= − `release2`) | All (97) | −0.8 [−4.9, 3.1] | −1.9 [−5.3, 1.5] | −3.1 [−7.5, 1.3] | **+6.2 [1.8, 10.6]** |
| | text (43) | 0.0 [−7.0, 7.0] | +1.4 [−4.5, 7.3] | +1.7 [−5.2, 8.7] | **+6.7 [0.8, 13.7]** |
| | mixed (31) | +0.8 [−4.0, 5.6] | −2.9 [−8.0, 1.6] | −5.9 [−13.6, 1.5] | **+8.7 [2.9, 15.6]** |
| | scanned (23) | −4.3 [−13.0, 0.0] | **−6.8 [−12.6, −2.1]** | **−8.3 [−15.7, −2.2]** | +1.8 [−9.8, 11.2] |
| candidate − `release3` | All (97) | −0.3 [−3.9, 3.4] | −2.2 [−5.5, 1.1] | −3.7 [−8.1, 0.5] | **+7.2 [3.7, 11.3]** |
| | text (43) | 0.0 [−7.0, 7.0] | +1.3 [−4.3, 7.0] | +1.8 [−4.4, 8.6] | **+6.7 [0.8, 13.7]** |
| | mixed (31) | +0.8 [−4.0, 5.6] | −4.0 [−9.1, 0.7] | **−8.1 [−16.2, −0.3]** | **+8.7 [2.9, 15.6]** |
| | scanned (23) | −2.2 [−6.5, 0.0] | **−6.4 [−11.8, −2.0]** | **−8.3 [−15.6, −2.4]** | **+6.2 [1.1, 12.3]** |

Bold: the interval excludes zero. Scanned is one of several strata, with no correction for comparing many.

**Scanned questions that moved** (nDCG@10, candidate − `release1`; no scanned question gained): `governance-001`, `hr-003` and `legal-003` −0.369 each, the gold document from rank 1 to rank 2 behind a sibling of its kind (`svc-nq-dhdcd-2023` before `svc-bb-dhdcd-2024`, `svc-tb-nhansu-2026-07` before `svc-tb-nhansu-2024-09`, `svc-nq-dhdcd-lyk-2024-10` before `svc-quyche-baucu-duthao-2024`); `legal-001` −0.289, rank 10 to 11, the depth boundary on which `release3` also lands (rank 11, so it does not count against `release3`); `finance-003` −0.069, `legal-016` −0.046, `legal-009` −0.044, `legal-007` −0.010. Against `release3`, `finance-011` −0.177 comes in instead of `legal-001`.

**A heading of the gold document absent from the merged text** (`headabs.py` over the exports: every returned section of a gold document in the top 10 whose `Section:` line names a heading, absent when that last heading's text is not in the section's text below its header):

| Build | All | text | mixed | scanned |
| --- | --- | --- | --- | --- |
| release (`release1`, `release2`) | 246/344 (71.5%) | 125/148 (84.5%) | 82/120 (68.3%) | 39/76 (51.3%) |
| release (`release3`) | 247/344 (71.8%) | 125/148 (84.5%) | 81/120 (67.5%) | 41/76 (53.9%) |
| candidate (`candidate1`, `candidate2`) | 153/319 (48.0%) | 77/144 (53.5%) | 47/108 (43.5%) | 29/67 (43.3%) |
| `p1-release2` of 2026-11-29, heading in `Section:` only (other `main`, for reference) | 260/310 (83.9%) | 126/145 (86.9%) | 80/101 (79.2%) | 54/64 (84.4%) |

A section that starts at a continuation passage holds no heading by design, which is most of what remains for the candidate.

**Decision rule: mixed.** The functional tests pass and no overall interval is entirely below zero against any release run (nDCG@10 −1.9 [−5.3, 1.5] and −2.2 [−5.5, 1.1]; passage recall@10 rises, +6.2 [1.8, 10.6] and +7.2 [3.7, 11.3]), but the scanned nDCG@10 interval excludes zero against both (−6.8 [−12.6, −2.1], −6.4 [−11.8, −2.0]). So no merge is recommended on these numbers and no further variant was tried. The fix does not recover the scanned loss of `p1`: it is three questions whose gold document drops from rank 1 to 2 behind a sibling document of its kind, and these numbers do not say why.

```
sudo flock -w 86400 /home/dat/.memoryos-bench.lock bash /home/dat/.benchhead/run.sh   # the whole session
bash /home/dat/.benchhead/analyze.sh                                                 # read-only: cmp.sh, perq.py, headabs.py
```

## A multi-line heading leaked into the passage body ([#997](https://github.com/kl3inIT/MemoryOS/issues/997)), 2026-11-30

**The leak is confirmed; its effect on ranking is not proven.** `prefix` joined the headings of the `Section:` path as written, and `DocumentChunk.body()` removes only one line after `Title:`, so the later lines of a multi-line heading stayed in the body: in BM25's `body` field (#984) and as text in merged sections. The issue's read-only count on staging (release `bd2b7b74`, v5): 5,333 of the benchmark corpus's 9,927 chunks (45 of 61 documents) sit under a heading with a line break, 1,343 of 10,029 elsewhere (16 of 87); the count may overstate a little, since a header cut before the break leaks nothing. For the three scanned questions that `0fe827f6` moved from rank 1 to 2, the expected document of `governance-001` (0 of 68 chunks) and `legal-003` (0 of 20) has no such chunk while the document ranked above it does (91 of 95, 19 of 19), which fits the leak; `hr-003` does not, since both its documents have them (24 of 24, 40 of 46). On v5 the best-matching chunk of each expected document has body text, and the two leading documents are within 0.009, 0.041 and 0.017 of each other. So the leak may explain part of the scanned loss measured above, and nothing here shows that it does.

**Fix (on this branch, after `0fe827f6`).** The title and each heading of the `Section:` path are read on one line, whitespace runs collapsed, as LightRAG `71ff75c` `_clean_heading_text` does; a cut to the 192-token bound inside `Section:` keeps the title line alone. The body keeps the heading as the document has it, and `headings_json` keeps the extracted headings. Convention v6, still unreleased.

**Checks.**
- **The tests fail on the code before the fix.** Committed first (`d03def3c`, `49c74fa9`). On that code, 4 of `StructuredDocumentChunkerTest` and `DocumentSearchServiceTest.aSectionMergedUnderAMultiLineHeadingHoldsNoneOfItsHeader` fail. Example: with a 20-word title, the body of the first passage began `Tổng quan > Mục 1\nHoạt động\n` before the heading text.
- **The guard is tested.** With the `Section:` guard removed, the truncation case (title of 328 characters, heading of 471) fails on `Title: …\nSection:`.
- **With the fix, these pass:**
  - `:memoryos-core:test` for `StructuredDocumentChunkerTest` (35), `ExtractionArtifactReaderTest` (16), `CitationFixtureChunksTest`, `DocumentChunkServiceTest`, `DocumentSearchServiceTest` (37), `PassageSentencesTest`, `KeywordQueryTest`, `ChatSearchPropertiesTest`, `ModulithArchitectureTest` and `CoreDependencyRulesTest`.
  - `:memoryos-core:check -x test`.
  - `:memoryos-sources:test` (323).
- **Citation fixtures.** Regenerated with `MEMORYOS_CITATION_FIXTURES_WRITE=true`; they came out unchanged, since none of their headings has a line break.
- **Staging.** No staging step was taken.

## Local checks

See the pull request for the final list: `:memoryos-core:test` for the chunker, extraction-artifact, citation-fixture and keyword-query classes, the module boundary tests, `pnpm --dir web check` (citation-locating floors), and `uv run --extra dev pytest` in `tools/rag-benchmark`.

2026-11-30, the heading fix: the new tests were committed first (`51445656`) and fail on the code before the fix, 13 in `StructuredDocumentChunkerTest`, `DocumentSearchServiceTest.aSectionMergedAcrossAHeadingKeepsTheHeading` and 6 in `ExtractionArtifactReaderTest`; with the fix `:memoryos-core:test` for `StructuredDocumentChunkerTest` (31), `ExtractionArtifactReaderTest` (16), `CitationFixtureChunksTest`, `DocumentChunkServiceTest`, `DocumentSearchServiceTest` (36), `PassageSentencesTest`, `KeywordQueryTest`, `ModulithArchitectureTest` and `CoreDependencyRulesTest` pass, as do `:memoryos-core:check -x test`, `:memoryos-sources:test` (320) and `pnpm check` in `web/` (1,232 tests). The citation-locating test places every passage it placed before; a section of three passages across a heading is now exact once in the Word original (0 → 1/6) and once in the PDF (0 → 1/4), so those floors rise.
