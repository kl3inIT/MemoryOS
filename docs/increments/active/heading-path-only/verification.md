# #966: a heading is the section of its chunks, not a chunk — verification

Issue: [#966](https://github.com/kl3inIT/MemoryOS/issues/966). See the [design](design.md) and the [plan](plan.md).
Method: [tools/rag-benchmark/METHOD.md](../../../../tools/rag-benchmark/METHOD.md) (retrieval: section 7.2; intervals:
section 8).

**Verdict: retrieval is better.** Passage recall@10 rises by 6.8 points [2.1, 11.6] (6.4 [1.8, 11.0] against a second
release run). Recall@10, nDCG@10 and MRR@10 show no measured difference. Grounded Chat shows no measured difference
from the release run of 2026-11-22 (see [Chat, grounded mode](#chat-grounded-mode)); its stage re-grade by the second
judge is pending on the Codex quota. Main has since taken its own chunker change under the same convention name
(#984), so this PR conflicts with main and the merged chunker is not what was measured
([below](#staging-during-and-after-the-measurement)).

## Setup

The retrieval runs were on staging on 2026-11-29, on the same corpus and settings:

| Item | Value |
| --- | --- |
| Corpus | 61 documents, 120 questions (97 retrieval rows as `exec`), fingerprint `6f95c22c5f147a927312b04de4546dca187b2687032162e97efe4b0305ca91ee` (`python -m memoryos_bench check`: 0 problems before each run) |
| Embedding | `text-embedding-3-large`, 3,072 dimensions, semantic floor 0.65 (the PRESENT search generation, unchanged) |
| Release build | `main` at `2384b420`, the accepted staging release (`ghcr.io/kl3init/memoryos-api@sha256:b4a8a88d…`, `memoryos-worker@sha256:085451ad…`), convention `structured-cl100k-768-v4` |
| PR build | PR #969 head `ab9f439c` (a child of `2384b420`), API and worker images built on zm from the repository `Dockerfile` (`--target api`, `--target worker`), convention `structured-cl100k-768-v5` |
| Benchmark code | `tools/rag-benchmark` at `2384b420`, copied to `/apps/memoryos/promptfoo/bench-966` |

## Commands

```sh
# On zm, release build running
cd /apps/memoryos/promptfoo/bench-966
python3 promptfoo/build_config.py --mode retrieval --label hybrid --out promptfoo/retrieval-release.yaml   # 97 tests
python3 promptfoo/build_config.py --mode retrieval --label hybrid --out promptfoo/retrieval-pr969.yaml
docker exec -w /workspace/bench-966 -e MEMORYOS_BENCH_HOME=/home/promptfoo/.promptfoo/memoryos memoryos-promptfoo \
  python3 -m memoryos_bench check
docker exec -w /workspace/bench-966/promptfoo -e MEMORYOS_BENCH_HOME=/home/promptfoo/.promptfoo/memoryos memoryos-promptfoo \
  promptfoo eval -c retrieval-release.yaml -j 2 --no-cache --no-progress-bar --no-table

# Switch API and worker to the PR build: Deploy staging disabled first
gh workflow disable deploy-staging.yml --repo kl3inIT/MemoryOS
sudo bash switch.sh pr    # the accepted record deployments/current.{compose,base.env,env} with the two image lines replaced;
                          # docker compose ... up -d --no-deps --wait api worker
# wait until search_settings has the v5 generation PRESENT and every Document has chunk_convention v5, then check again
python3 -m memoryos_bench check
promptfoo eval -c retrieval-pr969.yaml -j 2 --no-cache --no-progress-bar --no-table

# Paired differences (inside the container)
promptfoo export eval <eval id> -o b966/<run>.json
python3 summary.py b966/retrieval-pr969.json --against b966/retrieval-release.json
```

## Chunk counts

Counted in PostgreSQL (`documents.chunk_count` and the `document_chunks` rows of each Document's chunk generation, the
corpus matched by the manifest's SHA-256):

| | Release (v4) | PR (v5) | Change |
| --- | --- | --- | --- |
| Benchmark corpus, 61 documents | 24,446 | 20,803 | −3,643 (−14.9%) |
| All 147 staging Documents | 34,451 | 29,883 | −4,568 (−13.3%) |

The issue's approximate SQL match counted 3,271 heading-only chunks in the corpus; the real drop is 3,643.

The PR build started the background rebuild at 16:45:36 UTC (`search.generation.rebuild_started`, from v4 to v5) and
switched the new generation to PRESENT at 16:55:44: 147 index operations, all `SUCCESS`. The corpus check passed
before the PR run.

## Retrieval

| Run | Build | promptfoo eval | Rows | Errors |
| --- | --- | --- | --- | --- |
| Release | `2384b420`, v4 | `eval-7Dl-2026-11-29T16:33:35` | 97 | 0 |
| PR #969 | `ab9f439c`, v5 | `eval-dWf-2026-11-29T16:56:28` | 97 | 0 |
| Release again, after the restore | `2384b420`, v4 rebuilt | `eval-75r-2026-11-29T20:01:22` | 97 | 0 |

Each value is a mean over the 97 rows, with a 95% bootstrap interval (10,000 resamples of questions, seed 230).
Paired difference = PR minus release on the same questions; an interval that includes zero means no measured
difference.

| Metric | Release | PR #969 | Paired difference | Questions up / down |
| --- | --- | --- | --- | --- |
| Recall@10 | 84.7% [78.9, 90.2] | 84.7% [78.7, 90.2] | 0.0 [−3.6, 4.1] | 2 / 3 |
| nDCG@10 | 61.3% [55.5, 67.2] | 61.0% [55.2, 66.8] | −0.3 [−2.8, 2.3] | 20 / 21 |
| MRR@10 | 58.8% [51.3, 66.3] | 58.5% [51.3, 65.9] | −0.2 [−4.0, 3.6] | 18 / 17 |
| **Passage recall@10** | 48.8% [41.0, 56.7] | **55.7% [47.3, 64.0]** | **+6.8 [2.1, 11.6]** | 19 / 3 |
| Recall@50 | 98.5% [96.4, 100.0] | 99.5% [98.5, 100.0] | +1.0 [0.0, 2.6] | 2 / 0 |
| Extraction coverage | 90.8% [86.2, 94.8] | 90.8% [86.2, 94.8] | 0.0 [0.0, 0.0] | 0 / 0 |
| Tempting first (25 questions) | 8.0% [0.0, 20.0] | 8.0% [0.0, 20.0] | 0.0 [0.0, 0.0] | 0 / 0 |

Document ranking is unchanged within noise. The gain is in which part of a document comes back: without the
heading-only chunks, the sections returned with the top 10 documents hold the evidence quote more often. Passage recall
rose on 19 questions (among them `cross-006`, `cross-007`, `cross-008`, `cross-014`, `cross-017`, `cross-039`,
`finance-012`, `governance-006`, `governance-011`, `hr-002`, `hr-003`, `hr-008`) and fell on 3 (`cross-010`,
`cross-013`, `legal-006`).

By stratum (PR / release): passage recall@10 on text-layer questions 52.9% / 48.7%, mixed 55.1% / 44.9%, scanned
61.7% / 54.4%; on the test split 51.3% / 45.1%.

**Run-to-run check.** After the restore the release rebuilt its v4 index from the same artifacts (24,453 corpus
chunks, 7 more than the 24,446 staging held before; see below) and the release retrieval was run again. Against the
first release run every paired difference is within one point (recall@10 +1.0 [0.0, 3.1], nDCG@10 −0.1 [−1.4, 1.3],
MRR@10 −0.8 [−2.7, 1.1], passage recall@10 +0.5 [−0.6, 1.8]). Against this second run the PR's passage recall@10 is
+6.4 [1.8, 11.0], recall@10 −1.0 [−4.1, 2.1], nDCG@10 −0.2 [−2.7, 2.3], MRR@10 +0.5 [−3.1, 4.2]. The gain holds.

## Chat, grounded mode

All 375 grounded rows on the PR build, the reference judge `cx/gpt-6-luna` through 9Router (`factuality`,
`llm-rubric`), concurrency 2, error rows asked again with `--filter-errors-only`:

```sh
python3 promptfoo/build_config.py --mode grounded --out promptfoo/grounded-pr969.yaml        # 375 tests
promptfoo eval -c grounded-pr969.yaml -j 2 --no-cache --no-progress-bar --no-table
promptfoo eval -c grounded-pr969.yaml -j 2 --no-cache --no-progress-bar --no-table --filter-errors-only <eval id>
python3 summary.py b966/grounded-pr969.json b966/grounded-pr969-retry.json --against b966/grounded-release-1122.json
```

| Run | Build | Chat model | promptfoo evals | Rows answered |
| --- | --- | --- | --- | --- |
| Release, 2026-11-22 (`results/grounded-openai-large.jsonl`) | `a26ae788` | `codex-subscription/gpt-6-luna` | `eval-1MR-2026-11-22T00:26:02` | 375 |
| PR #969, 2026-11-29 | `ab9f439c` | `codex-subscription/gpt-6-luna` (253 rows), `cx/gpt-6-luna` (122 rows) | `eval-6bt-2026-11-29T17:04:11` (309 answered, 66 errors), `eval-AOV-2026-11-29T19:14:05` (the 66 again, 0 errors) | 375 |
| Release, same day | `2384b420` | `cx/gpt-6-luna` | `eval-g5l-2026-11-29T20:10:30` (292 answered by 20:46:45, 83 errors: the 20:45 deployment stopped the API, then Luna's usage limit) | 292 |

**The Chat model changed during the PR run.** At 17:44 UTC the Hypomnema gateway's Codex accounts reached their usage
limit (`429: no account of this provider can be used for now (usage limit)`); 28 rows timed out. From 18:51 the turns ran on
other Chat model configurations, after an administrator signed in at 18:48: first `gpt-6-luna` (`CHAT_PROVIDER_CREDENTIAL_REJECTED`, `expired_secret_key`;
38 rows) and then to `cx/gpt-6-luna`, the same model through 9Router. The 66 error rows were asked again on that model.
Both routes serve `gpt-6-luna`; the comparison below also splits the rows by route.

Paired difference = PR minus the other run on the rows both answered, 95% bootstrap interval over questions:

| Metric | Release 2026-11-22 | PR #969 | PR − 2026-11-22 (all 375) | PR − 2026-11-22, same route (253) | PR − same-day release (292) |
| --- | --- | --- | --- | --- | --- |
| Rows passing every check | 68.0% [61.7, 74.4] (255) | 65.3% [58.3, 72.3] (245) | −2.7 [−6.6, 1.4] | −3.2 [−8.6, 2.2] | +0.3 [−3.9, 4.8] |
| Correctness (139 `answer` rows) | 87.8% [81.0, 93.7] | 87.1% [79.7, 93.5] | −0.7 [−5.0, 3.5] | +1.2 [−3.8, 6.2] | +1.0 [−7.9, 10.0] |
| Faithfulness (139) | 95.7% [91.4, 99.3] | 95.7% [91.4, 99.3] | 0.0 [−3.5, 3.5] | −1.2 [−5.5, 2.4] | +5.9 [0.0, 13.0] |
| Behaviour (236) | 66.0% [58.6, 73.3] | 62.7% [54.3, 71.1] | −3.3 [−8.7, 2.3] | −5.0 [−12.3, 2.6] | −1.3 [−7.5, 5.3] |
| Tempting not cited | 90.9% [86.0, 95.1] | 89.6% [84.4, 94.1] | −1.3 [−3.1, 0.3] | −0.4 [−2.6, 1.5] | −1.7 [−3.6, −0.3] |
| Leakage | 100% | 100% | 0.0 | 0.0 | 0.0 |
| Citation | 100% | 100% | 0.0 | 0.0 | 0.0 |

Turn time p50 / p95 on the PR run: 12.2 s / 18.3 s (309 first-pass rows), as on 2026-11-22 (12.3 s / 18.5 s).

**Reading.** Against the release run of 2026-11-22 no metric has a measured difference: rows passing fall by 10
(245 against 255; 19 rows pass only on the PR, 29 only on the release), on the scale METHOD.md section 8 calls judge
and run noise. Against the same-day release on its 292 answered rows, one check moves past zero: the tempting
document is cited on 6 rows where the release did not and the reverse on 1 (`cross-038|legal`, `cross-039|ir`,
`cross-039|hr`, `finance-015|finance`, `hr-008|exec`, `hr-010|hr`). Two release runs a week apart, neither with this
change (`a26ae788` on 2026-11-22, `2384b420` today), differ by as much on the same 292 rows: tempting 4 up and 6 down
(−0.7 [−2.1, 0.7]) and faithfulness +6.9 [1.0, 13.6], an interval above zero without any chunker change. Chat is therefore **no measured
difference**: the retrieval gain does not show in the answers at this sample size, and no answer check is worse
beyond what two release runs differ by. The tempting check is the one to watch when the merged chunker is measured.

**Pending (Codex usage limit).** Luna and Sol on chatgpt@s.dth.com.vn reached their usage limit (Sol at 19:37, Luna at
20:48 UTC; still limited at 21:41). Not done:

- the stage re-grade with the second judge `cx/gpt-6-sol` (`--replay --checks stage`, `eval-spq-2026-11-29T19:29:54`):
  155 of 215 rows graded, 60 left (`stage-pr969-rest.yaml`, the 49 rows not reached and 11 error rows);
- the same-day release baseline stays at 292 of 375 rows: staging no longer runs `2384b420` (below), so its 83 error
  rows cannot be asked again on that build; nor was it re-graded.

## Staging during and after the measurement

| Time (UTC) | Event |
| --- | --- |
| 16:44 | `Deploy staging` disabled (`gh workflow disable deploy-staging.yml`) |
| 16:45 | API and worker recreated on the PR images (`switch.sh pr`, both healthy, revision `ab9f439c`) |
| 16:45–16:55 | rebuild to v5 (147 index operations, all `SUCCESS`) |
| 18:05 | a manual `Deploy staging` dispatch for `720f98bd` (main after #968) stopped at its preflight, "Unhealthy or mixed runtime", because the PR images were running; no reservation was left and the accepted record stayed `2384b420` |
| 19:49 | API and worker recreated from the accepted record (`switch.sh release`, revision `2384b420`, healthy) |
| 19:51–20:00 | rebuild back to v4 (PRESENT at 20:00:36) |
| 20:02 | `Deploy staging` enabled again; API `/actuator/health` UP, web 200, api, worker, web, Keycloak and interpreter healthy on `2384b420` |
| 20:45–20:51 | `Deploy staging` promoted `45f6aa6c` (main after #984) on its own; it stopped the API at about 20:46, during the same-day release run |
| 21:12 | `45f6aa6c`'s own chunker change, also named `structured-cl100k-768-v5`, PRESENT: 9,924 corpus chunks |

Main moved to `720f98bd` during the measurement (#968, web and docs only, so the backend of the release runs is
unchanged). After `Deploy staging` was enabled again, #984 merged and was deployed; staging now runs `45f6aa6c`,
healthy.

**#984 also changes the chunker and takes the name v5.** It reads the rows of a table on a page into shared passages
(`8ac3c8c9`, `StructuredDocumentChunker`), and sets `DocumentChunk.CONVENTION` to `structured-cl100k-768-v5`. This PR
now conflicts with main (`mergeStateStatus` DIRTY) and needs another convention name once merged with it. The
numbers above measure #966's change alone on `2384b420`; the merged chunker (heading chunks gone and table rows
grouped) has not been measured.

**Chunk counts after the restore.** Rebuilt by v4 from the stored artifacts, the corpus holds 24,453 chunks (7 more
than the 24,446 before the measurement) and the 147 Documents 38,342 (34,451 before). Why the rebuilt totals differ
was not investigated. For the corpus the PR's drop is about the same against either (24,446 → 20,803, −14.9%;
24,453 → 20,803, −14.9%).
