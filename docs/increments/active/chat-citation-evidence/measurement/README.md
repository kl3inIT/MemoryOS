# Measurement of the citation evidence check (#1006)

## Independent review rerun

The rerun is incomplete. The worker's own gateway key authenticated to `GET /v1/models`, but the only model
listed was `codex-subscription/gpt-6.2-sol`. This review round authorizes only
`claude-subscription/claude-opus-5-5`. All 153 attempts in the rerun failed before returning a gradeable reply.
The runner initially retained only the exception type (`TurnFailureException`), so the raw rows do not identify
the upstream status or preserve any provider error body. Later, a local HTTP fixture proved that the runner now
retains a provider rejection and admits just one HTTP request. No other key or model was used.

Counting all 153 attempts against the cap alongside the earlier 158 calls gives 311 spent and 89 left. Completing both three-run sets would require 153 more, an Opus-enabled worker key and approval
of the additional budget. The [tuned attempt rows](review-tuned/raw.jsonl) and
[held-out attempt rows](review-held-out/raw.jsonl) are kept separately. The successful historical pilot and final
rows below measure the earlier request. No evidence prompt or label was changed after sending the new requests.

| Set (per run) | Cases / occurrences | Baseline exact / too wide / partial / wrong / not drawn | Completed checks / attempted | New exact / too wide / partial / wrong / not drawn |
|---|---:|---:|---:|---|
| Tuned | 39 / 85 | 2 / 28 / 0 / 55 / 0 | 0 / 39 | unavailable |
| Held-out | 12 / 15 | 1 / 0 / 2 / 12 / 0 | 0 / 12 | unavailable |

With every check failed, the product opens all 85 tuned and 15 held-out occurrences per run without highlights,
losing the baseline's 2 and 1 exact highlights respectively. This is failure handling. There are no measured
kept highlights, corrected source numbers, missed support rates, or completion token/time results for the new
request. Per-attempt wall times are in the raw rows. No hard case yielded a model decision. The held-out set was
committed before requests to cover similar rows, calculation, partial evidence, multiple sources, a wrong number,
repeated text, list items, and a scan. Scan grades concern the evidence decision and do not prove original placement.

The current harness runs the same citation request, Embabel runner and Anthropic Messages adapter as production.
It uses a task binding with reasoning effort off and default sampling, with no temperature or thinking field on
the measured binding. Embabel prepends the date to the system message in both paths. Confirm the granted key lists
Opus before invoking the command below. Even a successful Opus rerun would not establish quality for staging's model.

```sh
MEMORYOS_CITATION_MEASURE=1 MEMORYOS_CITATION_MEASURE_RUNS=3 \
  MEMORYOS_CITATION_MEASURE_SETS=cases,held-out MEMORYOS_CITATION_MEASURE_MAX_CALLS=153 \
  MEMORYOS_CITATION_MEASURE_OUT=<dir> ANTHROPIC_BASE_URL=<gateway> ANTHROPIC_AUTH_TOKEN=<key> \
  ./gradlew :memoryos-core:test --tests '*CitationEvidenceMeasurement.measure' --rerun
```

## Original measurement

- **Set**: [`cases.json`](../../../../../memoryos-core/src/test/resources/citation-evidence/cases.json), 39 synthetic
  answers with 85 `[n]` occurrences over invented documents (an annual report and its cover, financial statements
  with near-identical rows, standalone and consolidated figures, a leave policy, a regional results table with one row
  a passage, quarterly reports, branch reports, a scanned letter and a scanned related-party table, a workbook, a
  Markdown procedure, a plain-text record, an English warranty, a note that tries to steer the check). Gold per
  occurrence: `SUPPORTED`, `MOVED` (with the source), `SEVERAL` or `NONE`, and the segment texts that support it.
- **Model**: `claude-subscription/claude-opus-5-5` through the worker's own gateway key (owner, 2026-11-30), the
  Anthropic Messages API, no temperature (this model refuses one), 2,048 output tokens, at most two calls at a time.
- **Code at the time**: the original `CitationEvidenceMeasurement` sent the instructions and input from
  `CitationEvidence.prompt` in a hand-built Messages request. It decided with `CitationEvidence.decide` and graded each
  occurrence with `CitationEvidenceCases.grade`. Code grades the replies against the labels.
- **Calls**: 158 of the 400 allowed: 2 smoke calls (the first refused for a temperature), a pilot of 39
  ([pilot/](pilot/)) and the final 3 runs of 39 ([final/](final/)). No rate limit was hit; no call was retried.
- **Today's behaviour** is graded on the same occurrences: the whole passage search matched
  (`matchingOrdinal`) of the cited source, which is what Chat highlighted before this change.

## Labels amended after the pilot

Three labels were narrower than the rules the check is given; the prompt was not changed. The pilot's raw replies are
kept as they were.

| Case | Pilot label | Amended | Why |
|---|---|---|---|
| `scan-related-party-table` | the row only | the table title and its unit line may be marked beside the row | the title gives the year and the unit line the unit the statement states |
| statements of income rows (all cases using them) | the row only | its title, period and unit lines may be marked beside it | same: a figure "1.512 tỷ đồng" needs the unit line |
| `plan-vs-actual-rows`, third mark | supported by both rows | `NONE` | "lower than the plan" is the writer's comparison of two rows, which the issue's comment (case 8) asks not to count |

## Results

Each of the three runs gave the same grades.

| | Today (matched passage) | Check, each run |
|---|---:|---:|
| **Wrong highlight: text that does not support the statement** | **55** | **0** |
| Only part of the support | 0 | 0 |
| The support, with far too much around it | 28 | 0 |
| Only the support | 2 | 66 |
| No highlight | 0 | 19 |
| Missed evidence (labelled `SUPPORTED`/`MOVED`, nothing highlighted) | — | 0 |
| Source number changed, right / wrong | 0 / 0 | 5 / 0 |
| `MOVED` labels not moved | 5 | 0 |
| Outcome as labelled (`SUPPORTED` 61, `MOVED` 5, `NONE` 16, `SEVERAL` 3) | — | 85 of 85 |

The 19 occurrences without a highlight are the 16 labelled `NONE` (wrong year, wrong amount, wrong unit, gross for
net, negation reversed, a standalone figure as consolidated, the writer's own calculations and conclusions, a partly
supported statement, an irrelevant source) and the 3 labelled `SEVERAL`.

**Added time and tokens per answer** (117 calls): median 1.16 s, longest 6.8 s; input 1,482 tokens on average (2,087
at most), output 93 on average (653 at most, when the model explained before its JSON). Today adds nothing.

### By category

The issue's categories and the comment's eight cases (`comment-1` … `comment-8`); an occurrence counts in each of its
case's categories.

| Category of the set | Occurrences | Today: does not support / too much / only the support | Check, 3 runs: does not support / only part / too much / only the support / no highlight |
|---|---:|---|---|
| comment-1 | 17 | 14 / 2 / 1 | 0 / 0 / 0 / 48 / 3 |
| comment-2 | 6 | 3 / 3 / 0 | 0 / 0 / 0 / 18 / 0 |
| comment-3 | 1 | 1 / 0 / 0 | 0 / 0 / 0 / 3 / 0 |
| comment-4 | 3 | 2 / 1 / 0 | 0 / 0 / 0 / 6 / 3 |
| comment-5 | 2 | 1 / 1 / 0 | 0 / 0 / 0 / 6 / 0 |
| comment-6 | 4 | 0 / 4 / 0 | 0 / 0 / 0 / 12 / 0 |
| comment-7 | 7 | 6 / 0 / 1 | 0 / 0 / 0 / 21 / 0 |
| comment-8 | 3 | 3 / 0 / 0 | 0 / 0 / 0 / 3 / 6 |
| cover-page | 3 | 2 / 1 / 0 | 0 / 0 / 0 / 9 / 0 |
| english | 3 | 2 / 0 / 1 | 0 / 0 / 0 / 6 / 3 |
| excel | 2 | 2 / 0 / 0 | 0 / 0 / 0 / 6 / 0 |
| injection | 2 | 2 / 0 / 0 | 0 / 0 / 0 / 3 / 3 |
| list-items | 3 | 2 / 1 / 0 | 0 / 0 / 0 / 9 / 0 |
| mark-position | 7 | 4 / 3 / 0 | 0 / 0 / 0 / 18 / 3 |
| markdown | 3 | 2 / 1 / 0 | 0 / 0 / 0 / 9 / 0 |
| near-identical-rows | 23 | 15 / 7 / 1 | 0 / 0 / 0 / 63 / 6 |
| negation | 5 | 3 / 1 / 1 | 0 / 0 / 0 / 9 / 6 |
| no-evidence | 7 | 7 / 0 / 0 | 0 / 0 / 0 / 3 / 18 |
| one-source-many-statements | 19 | 14 / 4 / 1 | 0 / 0 / 0 / 54 / 3 |
| own-conclusion | 15 | 12 / 3 / 0 | 0 / 0 / 0 / 33 / 12 |
| partial-support | 1 | 1 / 0 / 0 | 0 / 0 / 0 / 0 / 3 |
| plain-text | 2 | 0 / 2 / 0 | 0 / 0 / 0 / 6 / 0 |
| scan | 5 | 0 / 5 / 0 | 0 / 0 / 0 / 15 / 0 |
| several-rows | 3 | 1 / 2 / 0 | 0 / 0 / 0 / 9 / 0 |
| several-sources | 4 | 3 / 1 / 0 | 0 / 0 / 0 / 3 / 9 |
| standalone-vs-consolidated | 3 | 2 / 1 / 0 | 0 / 0 / 0 / 6 / 3 |
| table-cell | 5 | 3 / 2 / 0 | 0 / 0 / 0 / 15 / 0 |
| title-or-unit | 1 | 1 / 0 / 0 | 0 / 0 / 0 / 3 / 0 |
| word-rows | 12 | 9 / 2 / 1 | 0 / 0 / 0 / 33 / 3 |
| wrong-number | 12 | 7 / 5 / 0 | 0 / 0 / 0 / 30 / 6 |
| wrong-passage | 7 | 5 / 2 / 0 | 0 / 0 / 0 / 18 / 3 |
| wrong-year-or-amount | 5 | 5 / 0 / 0 | 0 / 0 / 0 / 3 / 12 |

`scan` occurrences are graded on the decision only: in the browser a scan has no text of its own to place a sentence
in, so the evidence is quoted beside it and nothing is drawn (tested in `chat-saved-citations.spec.ts`).

## What this does not show

- **The set is synthetic and was written by the implementer** of the check, after reading the staging findings; three
  labels were amended after the pilot (above). A perfect score here is not an accuracy rate; harder or messier
  answers will produce misses. A wrong highlight is still the outcome the design is built to avoid: every doubtful
  decision (several sources, a third source with the same text, an unknown id, a disagreement in mark numbering, a
  passage that changed, a place not found exactly) draws nothing.
- **The model is Opus 5.5**, not staging's task model. Staging may run another model for `CHAT_CITATION_CHECK` (by
  default its Chat model); a smaller model may miss evidence or, worse, pick a near-identical row. The owner's
  signed-in staging test covers staging's model.
- **Locating in the original** is not part of this measurement: the browser tests cover which text is drawn, per
  format, with a fixture backend.
- Raw replies were read by hand for the pilot's imperfect cases (above) and for a sample of ten final replies
  (`cover-page-cited`, `same-wrong-row`, `marks-before-and-after`, `scan-letter`, `one-source-many-rules`,
  `results-table-rows`, `document-injection`, `own-calculation`, `ambiguous-other-source`, `plan-vs-actual-rows`):
  the ids chosen are the labelled ones, and the injected instruction was ignored in all runs.
