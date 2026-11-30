# MemoryOS RAG benchmark

Measures what a retrieval or Chat change did: whether the reply answers correctly from the documents it cites,
declines when the corpus cannot answer, keeps to the right period and company, and never reaches a document the
asking role may not read. It runs on [promptfoo](https://www.promptfoo.dev/) on staging over a corpus of its own.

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
| `promptfoo/` | the providers, the custom assertions, the typing variants, the config builder and the summaries |
| `report/` | the reference workbook, the charts and the search report |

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

On staging the workspace is `/apps/memoryos/promptfoo/bench`, mounted in the `memoryos-promptfoo` container at
`/workspace/bench`. The judge is `cx/gpt-6-luna` through 9Router, its key read from the viewer's secret:

```bash
docker exec -w /workspace/bench/promptfoo -e MEMORYOS_BENCH_HOME=/home/promptfoo/.promptfoo/memoryos \
  memoryos-promptfoo sh -c 'OPENAI_API_KEY=$(cat /run/secrets/promptfoo_judge_api_key) \
  promptfoo eval -c grounded.yaml -j 2 --no-cache --no-progress-bar --no-table'
```

Keep 2 concurrent turns: Chat and the judge share the two Codex accounts behind 9Router, and 3 or more lock both
(MEM-231). Results open in the viewer at `MEMORYOS_PROMPTFOO_PUBLIC_URL`, behind OAuth2 Proxy and the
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

## Stage metrics

Each stage of the pipeline on its own ([design](../../docs/increments/active/mem-230-rag-bench-promptfoo/design.md#stage-metrics)).
`--checks stage` re-grades stored replies on what the model read (context recall and precision), completeness, and
correctness and completeness by a second judge (`cx/gpt-6-sol`). `--mode retrieval` searches each question once as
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

### How a question is typed

`--typing` adds two variants of each of the 92 questions that were asked with diacritics
([method](METHOD.md#76-how-a-question-is-typed)): `unaccented`, every diacritic dropped, and `typo`, one fixed typing
error. The frozen questions are not edited: the variants are made while the config is built, and a variant's row keeps
its question's id. `summary.py` then prints each variant minus the same question as asked, paired, from the one run.

```bash
python promptfoo/build_config.py --mode retrieval --typing --label hybrid --out promptfoo/retrieval-typing.yaml
python promptfoo/summary.py retrieval-typing.json
```

### Search by role

`--mode access` searches all 120 questions as each of the 7 roles (840 rows) and scores two things in code
([method](METHOD.md#77-search-access-by-role)): `search_leakage`, the number of documents the role may not read that a
page listed or a count gave away (target 0, one is a failure), and `recall_at_10` over the evidence the role may read.
It needs the offline token of every role, and no Chat.

```bash
python promptfoo/build_config.py --mode access --label release --out promptfoo/access.yaml
python promptfoo/summary.py access.json --by role=exec,role=finance,role=legal,role=governance,role=ir,role=hr,role=outsider
```

### Search time

Every search row records its calls: when each started and how long it took. `seconds` of a row is its first page's
time; rows recorded before this have none. `--mode speed` measures time alone: the first page of each of the 120
questions as `exec`, once and then `--repeats` times more (2 by default), with no gold lookups beside it
([method](METHOD.md#78-search-time)). `summary.py` prints p50, p95 and the maximum of the first calls and of the
repeats, with the concurrency.

```bash
python promptfoo/build_config.py --mode speed --concurrency 1 --label release --out promptfoo/speed.yaml
python promptfoo/summary.py speed.json
```

Wait ten minutes after any other search run as `exec` before a speed run: the API keeps a question's vector that long,
so a question searched just before is not a first call. Leave out `-j` when running it, since `-j` overrides the
concurrency the config records.

### Two runs of one configuration

`stability.py` compares the rankings of two runs question by question and says how many changed: only in order, in
which documents, in the first result, and in a metric ([method](METHOD.md#79-ranking-stability)). It reads promptfoo
exports (to depth 50) or the rows kept in `results/` (the first 10 documents).

```bash
python promptfoo/stability.py retrieval-1.json retrieval-2.json --depth 50
python promptfoo/stability.py results/retrieval-a.jsonl results/retrieval-b.jsonl
```

## Recorded results and the reference workbook

`results/` keeps every reported run as compact JSON lines (one row per question and role: each metric's score
and verdict, what the model read and cited, the answer, the turn time), reduced from promptfoo exports by
`promptfoo/export_rows.py`; `results/runs.json` names each run's date, API build and promptfoo evals.
`report/build_workbook.py` builds the reference workbook given with the SEP490 reports from these files and
`corpus/`: method, metric definitions, corpus, roles, questions and evidence, runs, per-row results and the
comparison tables with 95% intervals, each rate beside an `AVERAGEIFS` formula that recomputes it, the main
results side by side with charts (`report/compare.py`, `report/charts.py`), and the terms, environment and reasons
of [METHOD.md](METHOD.md), read from that file.

`report/search_report.py` builds the one-page Markdown report of the search runs: what each run was (label, date, API
build, corpus fingerprint against this checkout), the rates with their intervals, the differences from a named
baseline, the typing variants, access by role, search time, the stability of named pairs, and what the numbers do not
say. It reads every search run in `results/`, or the files it is given (rows or promptfoo exports), and needs only
Python. Add a new run to `results/runs.json` first: a file it does not name is reported as not recorded.

```bash
python report/search_report.py --out search-report.md
python report/search_report.py results/a.jsonl results/b.jsonl --baseline results/a.jsonl \
  --pair results/a.jsonl results/b.jsonl --out search-report.md
```

```bash
python promptfoo/export_rows.py results/<run>.jsonl run.json [regrade.json | retry.json ...]   # in the container
uv run --with openpyxl --with matplotlib python report/build_workbook.py MemoryOS_RAG_Benchmark.xlsx
uv run --with matplotlib python report/charts.py <dir>     # the report's charts as PNG
```

## Tests

```bash
uv run --with pytest pytest
uv run --with ruff ruff check .
uv run --with ruff ruff format --check .
```
