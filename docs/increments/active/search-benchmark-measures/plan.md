# What the Search benchmark did not measure — plan

See the [design](design.md). Code, tests and documents only; the runs wait for the owner.

## Steps

- [x] Typing variants: `promptfoo/variants.py`, `--mode retrieval --typing`, paired tables in `summary.py`; a test pins the 120 question texts and the 184 variants by digest.
- [x] Search by role: `--mode access`, `search_leakage` and recall@10 of the role, `memoryos_bench/search.py`, `readable_documents` checked against the frozen expectations.
- [x] Search time: `seconds` and `calls` on the search rows, `--mode speed`, `--concurrency`, `promptfoo/search_time.py`; every old file in `results/` read as before.
- [x] Ranking stability: `promptfoo/stability.py`.
- [x] Report: `report/search_report.py`; the stages run end to end in a test against a local HTTP server that plays Keycloak and the API.
- [x] README and METHOD.
- [ ] Owner decides who runs it and when; the results go to `results/`, `results/runs.json` and [docs/tests/search.md](../../../tests/search.md).
- [ ] After the runs and the merge, move this increment to `completed/` and reconcile the roadmap.

## How to run it

Run inside one session of the shared bench lock on the staging host, with no deploy during it, from a copy of this branch's `tools/rag-benchmark` in `/apps/memoryos/promptfoo/bench` (new files: `memoryos_bench/search.py`, `promptfoo/variants.py`, `promptfoo/search_time.py`, `promptfoo/stability.py`, `report/search_report.py`). No judge and no Chat model is called, so no judge key is given.

```bash
python -m memoryos_bench check       # 61 documents searchable, before anything else
python promptfoo/build_config.py --mode speed --concurrency 1 --label release --out promptfoo/speed.yaml
python promptfoo/build_config.py --mode retrieval --typing --label release --out promptfoo/retrieval-typing.yaml
python promptfoo/build_config.py --mode access --label release --out promptfoo/access.yaml

run() { docker exec -w /workspace/bench/promptfoo -e MEMORYOS_BENCH_HOME=/home/promptfoo/.promptfoo/memoryos \
  memoryos-promptfoo promptfoo eval -c "$1" --no-cache --no-progress-bar --no-table; }
run speed.yaml               # first, or ten minutes after any other search as exec
run retrieval-typing.yaml    # ten minutes after the speed run
run retrieval-typing.yaml    # again for stability, ten minutes after the first ended
run access.yaml

# inside the container, for each eval
promptfoo export eval <eval id> -o /home/promptfoo/.promptfoo/<run>.json
python promptfoo/export_rows.py results/<run>.jsonl /home/promptfoo/.promptfoo/<run>.json
# then, with the run added to results/runs.json
python report/search_report.py results/<speed>.jsonl results/<typing-1>.jsonl results/<typing-2>.jsonl \
  results/<access>.jsonl --pair results/<typing-1>.jsonl results/<typing-2>.jsonl --out search-report.md
```

Without `-j`: it would override the concurrency the config records. Rows that end in an error are asked again with `promptfoo eval ... --filter-errors-only <eval id>` and merged by `export_rows.py`, as before.

## What a run asks for

Printed by `build_config.py`; tokens counted with `cl100k_base` over the distinct question texts of each config. At OpenAI's 0.13 USD per million tokens for `text-embedding-3-large`, the price behind the 1.30 USD of [chunk-size-512](../chunk-size-512/verification.md).

| Run | Rows | Searches, at most | Question vectors | Tokens | Embedding cost |
| --- | --- | --- | --- | --- | --- |
| `speed` (`--repeats 2`) | 120 | 360 | 120 | 4,952 | under 0.001 USD |
| `retrieval --typing`, each time | 304 | 912, and the 46 gold documents looked up by file name and read | 304, and the file names | 12,291 | under 0.002 USD |
| `access` | 840 | 2,520 | 840 (a role is another reader) | 34,664 | under 0.005 USD |

The second typing run within ten minutes of the first would embed nothing; ten minutes later it embeds again.

## Accounts

| Run | Offline tokens in `$MEMORYOS_BENCH_HOME/tokens.json` |
| --- | --- |
| `check` | `owner` |
| `speed`, `retrieval` | `exec` |
| `access` | `exec`, `finance`, `legal`, `governance`, `ir`, `hr`, `outsider` |

A role that has not signed in gives error rows, never a clean search. Signing in is `python -m memoryos_bench login --role …` by the person who holds the account.
