# What the Search benchmark did not measure — design

See the [plan](plan.md). The benchmark itself is [MEM-230](../mem-230-rag-bench-promptfoo/design.md); its method is [METHOD.md](../../../../tools/rag-benchmark/METHOD.md).

## Problem

`tools/rag-benchmark --mode retrieval` scores one search per question, as `exec`, as the question was written: recall, nDCG, MRR, passage recall, tempting first and breadth. It could not answer five questions:

1. What does typing without diacritics, or with an error, cost? The search halves its accent-folded keyword fields for an accented question ([search.md](../../../specs/search.md)), and nothing measured the two ways of typing on the same questions.
2. Does the search itself show a role a document it may not read? Leakage was checked on what a Chat reply read or cited, not on the results and counts of `POST /api/search`.
3. How long does a search take? Retrieval rows recorded `seconds: null`.
4. How much does one build's ranking change between two runs? This was worked out by hand for each measurement ([chunk-size-512](../chunk-size-512/verification.md)).
5. Where is the result, readable, with its build, its intervals and its limits? The workbook needs `openpyxl` and fixed run names.

Citation locating is measured by #995 and #996 and is not touched here.

## Decisions

| Part | Decision | Not taken |
| --- | --- | --- |
| Typing | Two variants a question, made by code while the config is built, only for the 92 questions asked with diacritics; the row keeps the question's id, and the result is variant minus the question as asked in the same run, with `summary.py`'s paired bootstrap | New frozen questions (another question, so the difference would hold it too); random errors per run (no two runs compare); editing `questions.jsonl` (frozen) |
| Typo | One letter missing, changed over or doubled, in one lowercase word with a vowel, chosen by a hash of seed 230 and the question id; never in a figure, code, name or abbreviation | `random`: its choices may differ between Python versions, and the promptfoo image is on another one than the tests |
| Access | Every question as each of the 7 roles; `search_leakage` counts every forbidden document of the manifest on every page to depth 50, and every document `totalResults` or `sourceFacets` counts without listing it; target 0; recall@10 only over evidence the role may read | The question's own forbidden evidence only (`no_forbidden_document` of the Chat stage): another forbidden document would be missed |
| Counts | Compared with the list only when the last page was reached, and only when every page reports the excess | Reading past depth 50: it would add pages for a list of which the ranking is not used |
| Refusal | A 403 on the first page is recorded as denied; any other failure is an error row | Counting a failed search as zero leakage |
| Time | Each call timed in the client around the request, after the token renewal, with its start time; first and repeated calls told apart from the start times, because the API keeps a question's vector ten minutes per reader and text | Assuming the first call of a run is the first: a run made just after another is not |
| Speed run | Its own mode, the first page once and then `--repeats` more times, with no gold lookups beside it | Timing only the retrieval rows: their gold lookups run beside the timed calls |
| Concurrency | The configured number on every row, and the most calls in flight computed from the start times | The configured number alone |
| Stability | Rankings compared as lists per question, role and variant, with the metrics that moved beside them | The two runs' rates: changes in both directions cancel out |
| Report | One Markdown page from the files given, standard library only; runs named by `runs.json`; a part nobody measured is said to be missing | A chart or a second workbook |

No dependency is added. The promptfoo image runs the standard library only, and everything that runs in it keeps to that.

## Out of scope

- **No run.** Nothing here was run on staging, and no figure of a new run is recorded. The owner decides who runs it.
- Chat: no variant and no new Chat mode, since each row would be a paid turn.
- Filters, Document Sets, the document reader and original endpoints, Auto Sync access, and a membership that changes during a search.
- A load test.
