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

## Isolated stack, end to end (2026-11-30, head `9489ee451`)

A stack of its own on this node, without Docker and without any staging or production service: PostgreSQL 18
(fresh cluster, port 55491), Redis 7.0 (56491), MinIO RELEASE.2025-04-22 taken from the repository's pinned image
(59591, its own bucket), OpenSearch 3.8.0 single node (59291, index prefix `bench1007`), Keycloak 26.8.1 in dev mode
(58491, a throwaway realm `memoryos`, clients and user `bench-owner`), the API and Worker boot jars built from
`9489ee451` (`ChatPrompts.class` in the jar carries the new rule), the web on Vite (58080), and a stub
OpenAI-compatible model with stub embeddings (57491) that logs every request it receives. The stub calls
`search_knowledge` first, then streams an answer with `[1]` marks, or without any mark when the question starts with
`UNCITED`. One synthetic document (the `vi-single-fact` passage) was uploaded to a FILE Source and indexed by the
Worker (Tika extraction, stub embeddings, OpenSearch). Headless Chromium signed in through Keycloak and asked in the
real web app, desktop 1440x900 and phone 390x844.

| Check | Result | Evidence |
| --- | --- | --- |
| The new instructions reach the model, grounded mode | The answer inference after the search carries the grounded block with "Cite the facts you take from the evidence as the citation rules of the final reminder say." and the final `<system-reminder>` with the shared rule; none of the replaced wordings is in the request | [`e2e/grounded-request.json`](e2e/grounded-request.json) |
| The new instructions reach the model, standard mode | Same final reminder; no grounded block; no replaced wording | [`e2e/standard-request.json`](e2e/standard-request.json) |
| The answer streams | Grounded: the screenshot taken while the stub streamed shows the first sentence and its mark, the Stop button active; standard the same | `e2e/grounded-cited-streaming.png`, `e2e/standard-cited-streaming.png` (and `-phone`) |
| Its marks open | Clicking mark 1 opens the source panel on the cited passage, with the hover card | `e2e/grounded-cited-mark-open.png`, `e2e/standard-cited-mark-open.png` (and `-phone`) |
| Repeated marks stay | Both `[1]` of the stub's answer are shown | `e2e/*-cited-answer.png` |
| `CitationGate` refuses an uncited grounded answer | The stub's answer without a mark is replaced by "Tài liệu của tổ chức chưa có thông tin để trả lời câu hỏi này."; the stored message has `refusal_reason = uncited` | `e2e/grounded-uncited-answer.png` (and `-phone`); `select refusal_reason from chat_message` |

![Grounded answer streaming](e2e/grounded-cited-streaming.png)
![Grounded mark opened](e2e/grounded-cited-mark-open.png)
![Grounded uncited answer refused](e2e/grounded-uncited-answer.png)
![Standard mark opened, phone](e2e/standard-cited-mark-open-phone.png)

Setup faults met on the way, all of the local stack, none of the change: Tika needs the Worker run from its extracted
layout with `MEMORYOS_EXTRACTION_CLASSPATH`, as the image does; OpenSearch's k-NN needs its native library path; a
seeded minimum semantic score of 0 is refused by OpenSearch (`[knn] requires minScore to be greater than 0`), so the
first grounded turn ended as `no_evidence` until the score was set to 0.01.

Not tested end to end, and why: an attached-file citation and a Web citation (no Web search provider on an isolated
stack; both are in `ChatCitationPromptTest` and in the measured cases); Deep Research (unchanged and outside the
change); the real model's citation quality (the measurement, blocked above).

## Not done yet

- The Sonnet measurement and its grading, the hand-checked sample, the held-out results and the before-and-after
  tables: blocked on the key, above.
