# Citation density

Measures how Chat answers cite: redundant marks, facts from documents left uncited, marks their source does not
support, wrong answers and `uncited` refusals, for two versions of Chat's citation instructions on the same fixed
evidence ([#1007](https://github.com/kl3inIT/MemoryOS/issues/1007),
[design](../../../docs/increments/active/chat-citation-density/design.md)). It does not touch a running MemoryOS: the
requests are built by `ChatPrompts` in a core test and sent straight to the model through the Hypomnema gateway.
Python standard library only.

| Path | Holds |
| --- | --- |
| `cases.json`, `cases-round2.json`, `cases-round3.json` | each round's synthetic questions with fixed evidence and their labels; `split` `heldout` marks the cases the new text was not written against (round 3: the 6 `heldout-r3` cases) |
| `marks.py` | marks as `CitationGate` reads them, groups, the `uncited` test |
| `gateway.py` | gateway calls and the ledger: it counts every attempt under a file lock, refuses one past the cap, holds one process at a time, and after the first refused or rate-limited request records a stop that refuses every later request |
| `run.py` | the answers, both prompts interleaved inside each repeat, at most 2 at a time, resumable |
| `grade.py` | the blind grader and its rubrics (`RUBRIC`, round 3; `RUBRIC_ROUND2`); each grade carries the sha of the answer text it graded |
| `reuse.py` | copies an earlier round's answers of one prompt after checking request, evidence, repeats and ledger |
| `report.py` | the before-and-after tables and the hand-check sample |

## Run

```bash
# 1. Requests, built by the code of the checked-out commit (grounded and standard mode, final reminder included)
MEMORYOS_CITATION_BENCH_OUT=$PWD/requests.json ./gradlew :memoryos-core:test --tests '*CitationBenchRequestsTest'

# 2. Answers and grades (from tools/rag-benchmark). The key must be allowed the models; it is never printed.
export MEMORYOS_BENCH_GATEWAY_URL=https://hypomnema.vadan.app MEMORYOS_BENCH_GATEWAY_KEY=...
B=../../docs/increments/active/chat-citation-density/bench
python -m citation_density answer --variant old=$B/requests-old.json --variant new=$B/requests-new.json \
  --repeats 3 --out $B/answers.jsonl --ledger $B/calls.jsonl --cap 400
# rows left empty because tool_choice none kept the model from searching again: one more cycle, nothing new found
python -m citation_density again --variant old=$B/requests-old.json --variant new=$B/requests-new.json \
  --out $B/answers.jsonl --ledger $B/calls.jsonl --cap 400
python -m citation_density grade --answers $B/answers.jsonl --cases citation_density/cases.json \
  --variant old=$B/requests-old.json --variant new=$B/requests-new.json --out $B/grades.jsonl --ledger $B/calls.jsonl
python -m citation_density report --answers $B/answers.jsonl --grades $B/grades.jsonl --cases citation_density/cases.json
python -m citation_density sample --answers $B/answers.jsonl --grades $B/grades.jsonl --cases citation_density/cases.json --count 12
```

Round 3 (#1007, 2026-12-01), from `tools/rag-benchmark`, with `B=../../docs/increments/active/chat-citation-density/bench`
and `M=claude-subscription/claude-opus-5-5`:

```bash
python -m citation_density reuse --answers $B/round2/answers.jsonl --ledger $B/round2/calls.jsonl \
  --requests $B/round2/requests-old.json --into-requests $B/round3/requests-old.json --out $B/round3/answers.jsonl --model $M --label round2
python -m citation_density answer --variant old=$B/round3/requests-old.json --variant new=$B/round3/requests-new.json \
  --repeats 2 --out $B/round3/answers.jsonl --ledger $B/round3/calls.jsonl --cap 400 --model $M
python -m citation_density again --variant old=$B/round3/requests-old.json --variant new=$B/round3/requests-new.json \
  --out $B/round3/answers.jsonl --ledger $B/round3/calls.jsonl --cap 400 --model $M \
  --cases vi-partial vi-uncovered vi-heldout-calc-partial en-heldout-uncovered
python -m citation_density grade --answers $B/round3/answers.jsonl --cases citation_density/cases-round3.json \
  --variant old=$B/round3/requests-old.json --variant new=$B/round3/requests-new.json --out $B/round3/grades.jsonl \
  --ledger $B/round3/calls.jsonl --cap 400 --model $M --wire anthropic --per-call 2 --rubric round3
python -m citation_density report --answers $B/round3/answers.jsonl --grades $B/round3/grades.jsonl \
  --cases citation_density/cases-round3.json --repeats 2 --adjust $B/round3/hand-regrade.json
```

`answer` defaults to `claude-subscription/claude-sonnet-5-5` and `grade` to `codex-subscription/gpt-6-luna` (OpenAI
wire). The #1007 run used `--model claude-subscription/claude-opus-5-5` for both (`grade --wire anthropic`), because the
gateway refused the Task's key for Sonnet and Luna; when one model answers and grades, say so.
`report --adjust hand-regrade.json` adds the uncited facts a hand regrade found; `python -m citation_density.regrade
answers.jsonl --every --sentences` prints every list item and sentence with several labelled facts for the hand
check. A rate limit or a refused request stops the whole run and keeps the rows: the ledger then holds a stop, and
no command sends anything until a person removes it (round 3: never without the owner). A command whose calls left
cannot cover one call per planned answer, re-ask or grade batch does not start. Rows record the model and request
fingerprint, so a resume with another model or request is refused; a grade counts only for the exact answer text it
graded, and rows without a usable grade are graded again on the next run. `report` says *undetermined* when an
expected answer or grade is missing.

The request declares the turn's tools and sets `tool_choice` to `none`, so the model answers the inference being
measured instead of searching again. A model that thinks by default may then end with no text when it wanted another
search (Opus did on every partly covered and uncovered case); `again` asks those rows with tools allowed, answers
its search with no new evidence as `SearchTool` does, and moves the same final reminder after that result. `tools/rag-benchmark`'s `citation` check (each number names a source) is not this
measurement.
