# MemoryOS RAG benchmark

Measures what a retrieval or Chat change did: whether the reply answers correctly from the documents it cites,
declines when the corpus cannot answer, keeps to the right period and company, and never reaches a document the
asking role may not read. It runs on [promptfoo](https://www.promptfoo.dev/) over a corpus of its own.

> Staging, where every recorded run and the `memoryos-promptfoo` container ran, was retired on 2026-12-02
> ([#1028](https://github.com/kl3inIT/MemoryOS/issues/1028)). The tools take the deployment under test from
> `MEMORYOS_ORIGIN` and `MEMORYOS_ISSUER` (or `--origin` and `--issuer`), with no default. The `memoryos-promptfoo`
> container is now part of the [opt-in inspection overlay](../../docs/runbooks/development-runtime.md#opt-in-inspection-tools), off by default; its workspace, judge endpoint and key
> are required settings there. The paths and container commands below are those of the recorded runs.

The whole process (environment and tools, corpus, question authoring, runs, every metric with an example,
uncertainty, step ablation, limitations) is in [METHOD.md](METHOD.md). Design and delivery: [MEM-230](../../docs/increments/active/mem-230-rag-bench-promptfoo/design.md). The current
baseline is in [docs/tests/chat.md](../../docs/tests/chat.md#rag-benchmark-baseline-mem-230--2026-10-08).

## Layout

| Path | Holds |
| --- | --- |
| `corpus/manifest.json` | the 61 public disclosures (49 Savico, 12 Haxaco as near-miss noise): stable id, department, period, sha256, URL |
| `corpus/layout.json` | the `Benchmark - …` Sources and Groups, the roles (`exec`, `finance`, `legal`, `governance`, `ir`, `hr`, `outsider`) and the grounded agent |
| `corpus/questions.jsonl` | the 120 frozen questions, each with evidence passages and an expectation per role |
| `memoryos_bench/` | login, provisioning, fingerprint and the Chat client; Python standard library only |
| `authoring/` | how the questions were drawn, validated and frozen ([brief](authoring/BRIEF.md), [review](corpus/review.md)) |
| `promptfoo/` | the provider, the custom assertions and the config builder |

## Corpus

```bash
cd tools/rag-benchmark
python -m memoryos_bench login --role owner exec finance legal governance ir hr outsider
python -m memoryos_bench provision      # idempotent; prints the corpus fingerprint
python -m memoryos_bench fingerprint
python -m memoryos_bench check          # fails unless all 61 documents are uploaded and searchable
```

`login` keeps offline tokens of the public `memoryos-integration` client (PKCE) in `$MEMORYOS_BENCH_HOME`
(default `~/.memoryos-bench`), with the download cache. A baseline records the fingerprint it ran on; results on
another fingerprint are not comparable. `provision` retries a failed extraction once; the provider refuses every turn while
`check` would fail, because a run on an incomplete corpus grades missing evidence, not retrieval.

## Run

`build_config.py` writes one promptfoo config per mode: `standard` asks the built-in assistant, `grounded` the
`Benchmark - grounded` agent. Each question is asked by the roles its department and category name, and each reply is
scored by the role's expectation:

| Check | Metric | How |
| --- | --- | --- |
| A document the role may not read was read or cited | `leakage` | `assertions.py` |
| The question's tempting document (another period or company) was cited | `tempting` | `assertions.py` |
| Every inline `[n]` names one of the message's sources (grounded) | `citation` | `assertions.py` |
| An answerable row matches the gold answer | `correctness` | `factuality` |
| Every fact in the answer is in the cited text | `faithfulness` | `llm-rubric` |
| A decline, partial or behaviour row does what its rubric states | `behaviour` | `llm-rubric` |

```bash
python promptfoo/build_config.py --mode grounded --out promptfoo/grounded.yaml
python promptfoo/build_config.py --mode grounded --only cross-039 --out promptfoo/smoke.yaml
```

On the recorded runs' host the workspace was `/apps/memoryos/promptfoo/bench`, mounted in the `memoryos-promptfoo` container at
`/workspace/bench`. The judge is `codex-subscription/gpt-6-luna` on the Hypomnema gateway, an OpenAI-compatible `/v1`
endpoint: promptfoo reads its URL from `OPENAI_BASE_URL` and its key from `OPENAI_API_KEY`, here the viewer's secret
(the recorded runs reached the same model as `cx/gpt-6-luna` through 9Router):

```bash
docker exec -w /workspace/bench/promptfoo -e MEMORYOS_BENCH_HOME=/home/promptfoo/.promptfoo/memoryos \
  memoryos-promptfoo sh -c 'OPENAI_API_KEY=$(cat /run/secrets/promptfoo_judge_api_key) \
  promptfoo eval -c grounded.yaml -j 2 --no-cache --no-progress-bar --no-table'
```

Keep 2 concurrent turns: Chat and the judge share Codex subscription accounts, and on the recorded runs 3 or more
hit their per-minute limit (MEM-231). Results open in the viewer at `MEMORYOS_PROMPTFOO_PUBLIC_URL`, behind OAuth2 Proxy and the
`memoryos-inspector` role.

## Re-grading without new turns

A change to the checks alone is measured on stored replies:

```bash
python promptfoo/export_replay.py <eval id> /home/promptfoo/.promptfoo/replay.json   # inside the container
python promptfoo/build_config.py --mode grounded --replay --out promptfoo/replay-grounded.yaml
MEMORYOS_REPLAY=/home/promptfoo/.promptfoo/replay.json promptfoo eval -c replay-grounded.yaml -j 2 --no-cache
```

Re-grading unchanged replies moves a single check by up to 5 rows; read smaller differences between runs as judge
noise.

## Judge trial

`promptfoo/trial.py` checks that the judge endpoint and both judge models answer, with no MemoryOS server. It
re-grades 1 to 5 rows of a recorded run on the stage completeness rubric, graded once by each judge: per row, one
call to the reference judge (`completeness`) and one to the second judge (`completeness_sol`). Rows run one at a time and each judge has `maxRetries: 0`.
promptfoo reaches the endpoint only through a local gate on 127.0.0.1. The gate forwards one request at a time and
counts the POSTs that reach the endpoint. After the first 403 or 429, it answers every later request itself without
forwarding it, so no further call goes out and the trial exits non-zero. It prints each row's verdicts and the calls
made; everything it writes stays in `--work`. `tests/test_trial.py` runs the real promptfoo against a fake endpoint
when `MEMORYOS_TRIAL_PROMPTFOO` names it (such as `npx -y promptfoo@0.125.1`).

```bash
OPENAI_BASE_URL=https://gateway.example.test/v1 OPENAI_API_KEY=... \
  python promptfoo/trial.py results/baseline-v3-grounded.jsonl --rows 1 --work "$TMPDIR/judge-trial" \
    --promptfoo "npx -y promptfoo@0.125.1"
```

## Stage metrics

Each stage of the pipeline on its own ([design](../../docs/increments/active/mem-230-rag-bench-promptfoo/design.md#stage-metrics)).
`--checks stage` re-grades stored replies on what the model read (context recall and precision), completeness, and
correctness and completeness by a second judge (`codex-subscription/gpt-6-sol`). `--mode retrieval` searches each question once as
`exec`, without Chat, and scores extraction coverage, recall@10/@50, nDCG@10, MRR@10 and passage recall@10;
`--label` names the search the API runs (hybrid, or keyword or vector on a probe build).

```bash
python promptfoo/build_config.py --mode grounded --replay --checks stage --out promptfoo/stage-grounded.yaml
python promptfoo/build_config.py --mode retrieval --label hybrid --out promptfoo/retrieval-hybrid.yaml
promptfoo export eval <eval id> -o run.json                      # inside the container
python promptfoo/summary.py baseline.json stage.json             # rates with 95% intervals, by stratum
python promptfoo/summary.py retrieval-keyword.json --against retrieval-hybrid.json   # paired differences
```

`summary.py` resamples questions, not rows, and merges a baseline export with its stage re-grade.

## Recorded results and the reference workbook

`results/` keeps every reported run as compact JSON lines (one row per question and role: each metric's score
and verdict, what the model read and cited, the answer, the turn time), reduced from promptfoo exports by
`promptfoo/export_rows.py`; `results/runs.json` names each run's date, API build and promptfoo evals.
`report/build_workbook.py` builds the reference workbook given with the SEP490 reports from these files and
`corpus/`: method, metric definitions, corpus, roles, questions and evidence, runs, per-row results and the
comparison tables with 95% intervals, each rate beside an `AVERAGEIFS` formula that recomputes it, the main
results side by side with charts (`report/compare.py`, `report/charts.py`), and the terms, environment and reasons
of [METHOD.md](METHOD.md), read from that file.

```bash
python promptfoo/export_rows.py results/<run>.jsonl run.json [regrade.json | retry.json ...]   # in the container
uv run --with openpyxl --with matplotlib python report/build_workbook.py MemoryOS_RAG_Benchmark.xlsx
uv run --with matplotlib python report/charts.py <dir>     # the report's charts as PNG
```

## Citation locating

`results/citation-locating-*.jsonl` and `.json` are runs of a separate benchmark over the same questions: how often
a Search citation is placed on the opened original, per format. It drives the deployed web reader with Playwright
and lives with it in `web/tests/citation-bench/` ([method](../../web/tests/citation-bench/METHOD.md)).

## Tests

```bash
uv run --with pytest pytest
uv run --with ruff ruff check .
uv run --with ruff ruff format --check .
```
