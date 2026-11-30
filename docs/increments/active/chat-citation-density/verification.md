# Verification: Chat cites the facts taken from documents

## The measurement: not run

The owner's acceptance needs Sonnet's answers under the old and the new instructions on the same evidence. On
2026-11-30 the Hypomnema gateway refused this Task's key for both models of the measurement:

```text
POST /v1/messages        model claude-subscription/claude-sonnet-5-5 -> 403 {"error":{"message":"this key may not use model \"claude-subscription/claude-sonnet-5-5\"","type":"permission_error"}}
POST /v1/chat/completions model codex-subscription/gpt-6-luna        -> 403 {"error":{"message":"this key may not use model \"codex-subscription/gpt-6-luna\"","type":"permission_error","code":"model_not_allowed"}}
GET  /v1/models                                                       -> only claude-subscription/claude-opus-5-5
```

The three refused attempts are in [`bench/calls.jsonl`](bench/calls.jsonl); no Sonnet answer was written. Opus, another
key or another provider were not used, as the owner ruled. So there are no before-and-after numbers yet, no held-out
results and no examples of what improved or got worse, and the pull request stays a draft.

To run it, with a gateway key allowed `claude-subscription/claude-sonnet-5-5` and `codex-subscription/gpt-6-luna`,
from `tools/rag-benchmark` on the pull request's head:

```bash
export MEMORYOS_BENCH_GATEWAY_URL=https://hypomnema.vadan.app MEMORYOS_BENCH_GATEWAY_KEY=<key>
B=../../docs/increments/active/chat-citation-density/bench
# 216 Sonnet answers: 18 cases x 2 modes x 2 prompts x 3 repeats, at most 2 at a time; the ledger refuses call 401
python -m citation_density answer --variant old=$B/requests-old.json --variant new=$B/requests-new.json \
  --repeats 3 --out $B/answers.jsonl --ledger $B/calls.jsonl --cap 400
# 216 Luna grades, blind and in a seeded random order
python -m citation_density grade --answers $B/answers.jsonl --cases citation_density/cases.json \
  --variant old=$B/requests-old.json --variant new=$B/requests-new.json --out $B/grades.jsonl --ledger $B/calls.jsonl
python -m citation_density report --answers $B/answers.jsonl --grades $B/grades.jsonl --cases citation_density/cases.json
python -m citation_density sample --answers $B/answers.jsonl --grades $B/grades.jsonl --cases citation_density/cases.json --count 12
```

If Luna is refused but Sonnet is allowed: `--repeats 2` for `answer` (144 answers) and `grade --model
claude-subscription/claude-sonnet-5-5 --wire anthropic` (144 grades), 288 Sonnet calls with the trials, and the report
says the grader wrote the answers.

## What the requests are

- [`bench/requests-old.json`](bench/requests-old.json): built from `main`'s `ChatPrompts` by `CitationBenchRequestsTest`
  and committed (`fe2c3fa49`) before the instructions changed.
- [`bench/requests-new.json`](bench/requests-new.json): built the same way from this branch.
- Checked: the 36 pairs have the same cases, modes, sources, tools and messages; only the system message (the
  knowledge-base and grounded blocks) and the final reminder differ. The system message of a grounded request shrinks
  from 6,935 to 6,510 characters; the reminder grows from 5 lines to 7.

## Checks run (this node, 2026-11-30)

| Command | Result |
| --- | --- |
| `./gradlew compileTestJava :memoryos-core:checkRuntimeClasspathIsolation :memoryos-core:test --tests 'io.memoryos.chat.prompts.*' --tests '*CitationGateTest' --tests '*ChatModelGuardTest' --tests '*ModulithArchitectureTest' --tests '*CoreDependencyRulesTest'` | BUILD SUCCESSFUL, 59 tests, 0 failures (`ChatCitationPromptTest`, `ChatGroundedPromptTest`, `ChatGroundingPromptTest`, `CitationBenchRequestsTest`, `CitationGateTest`, `ChatModelGuardTest`, the other prompt tests and both boundary tests) |
| `MEMORYOS_CITATION_BENCH_OUT=… ./gradlew :memoryos-core:test --tests '*CitationBenchRequestsTest'` on `main`'s prompt and on this branch | wrote the two request files above |
| `python -m pytest tests/` in `tools/rag-benchmark` (pytest 9.2 from wheels) | 31 passed, 7 of them the citation-density runner, ledger cap, rate-limit stop, blind grading and report against a local fake gateway |

Left to CI: the rest of `clean check`, including `ChatSessionApiIntegrationTest` (its turn asserts the new reminder),
which needs PostgreSQL through Testcontainers; this node has no Docker access.

## Not done yet

- The Sonnet measurement and its grading, the hand-checked sample, the held-out results and the before-and-after
  tables: blocked on the key, above.
- The isolated-stack end-to-end check of the exact head (web, API, Worker, PostgreSQL, OpenSearch, stub model; the new
  instructions reaching the model in both modes, streaming answers whose marks open, `CitationGate` refusing an
  uncited grounded answer). It comes after the measurement, because the measured head is the one to check, and this
  node cannot start the containers it needs (no Docker access).
