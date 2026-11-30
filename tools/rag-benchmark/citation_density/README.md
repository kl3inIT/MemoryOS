# Citation density

Measures how Chat answers cite: redundant marks, facts from documents left uncited, marks their source does not
support, wrong answers and `uncited` refusals, for two versions of Chat's citation instructions on the same fixed
evidence ([#1007](https://github.com/kl3inIT/MemoryOS/issues/1007),
[design](../../../docs/increments/active/chat-citation-density/design.md)). It does not touch a running MemoryOS: the
requests are built by `ChatPrompts` in a core test and sent straight to the model through the Hypomnema gateway.
Python standard library only.

| Path | Holds |
| --- | --- |
| `cases.json` | the synthetic questions with fixed evidence and their labels; `split` `heldout` marks the cases the new text was not written against |
| `marks.py` | marks as `CitationGate` reads them, groups, the `uncited` test |
| `gateway.py` | gateway calls and the ledger that counts every attempt and refuses one past the cap |
| `run.py` | the answers, both prompts interleaved inside each repeat, at most 2 at a time, resumable |
| `grade.py` | the blind grader and its rubric |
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

`answer` defaults to `claude-subscription/claude-sonnet-5-5` and `grade` to `codex-subscription/gpt-6-luna` (OpenAI
wire). The #1007 run used `--model claude-subscription/claude-opus-5-5` for both (`grade --wire anthropic`), because the
gateway refused the Task's key for Sonnet and Luna; when one model answers and grades, say so.
`report --adjust hand-regrade.json` adds the uncited facts a hand regrade found; `python -m citation_density.regrade
answers.jsonl` prints the list items a rule-3 regrade must read. A rate limit stops either command and keeps
the rows; running it again continues.

The request declares the turn's tools and sets `tool_choice` to `none`, so the model answers the inference being
measured instead of searching again. A model that thinks by default may then end with no text when it wanted another
search (Opus did on every partly covered and uncovered case); `again` asks those rows with tools allowed, answers
its search with no new evidence as `SearchTool` does, and moves the same final reminder after that result. `tools/rag-benchmark`'s `citation` check (each number names a source) is not this
measurement.
