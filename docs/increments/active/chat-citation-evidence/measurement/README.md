# Measurement of the citation evidence check (#1006)

## Final measurement (owner's approval of 2026-12-01)

**Result: every run of every set meets the [decision rule](decision-rule.md).** There is no wrong highlight, no
source number changed to a wrong one, no lost highlight that showed the whole support today, and no missed evidence.
Every `NONE` and `SEVERAL` occurrence draws nothing.

- **Order**: The [second held-out set](../../../../../memoryos-core/src/test/resources/citation-evidence/held-out-2.json)
  (14 answers, 17 occurrences) and the decision rule were committed in `ef9084f26`, before any call. The harness got
  its call ledger, budget and stop at the first failed request in `534d560ad`, tested without a model call.
  The check's instructions now spell out the rule on results the writer drew: a calculation, total, difference,
  comparison, trend or conclusion has no evidence unless a segment states it, even when all its inputs are stated.
  That change was tuned on 5 of the 39 tuned cases only (`own-calculation`, `stated-growth`,
  `conclusion-after-figures`, `plan-vs-actual-rows`, `one-source-many-rules`; 5 calls, [tuning-1/](tuning-1/)), all as
  labelled. The request, instructions and decision code were then frozen in `4c324abd1`. All three sets ran 3 times on
  that commit ([final-2/](final-2/), 195 calls). No label was changed. No held-out case was looked at before its results.
- **Model and calls**: `claude-subscription/claude-opus-5-5`, this worker's own gateway key. The harness checked that
  `/v1/models` lists it before calling. At most 2 calls ran at a time, with no retry, no refusal and no rate limit.
  The [ledger](ledger.jsonl) has one line per request, written before it is sent. It holds **586** of the 606
  approved: 2 smoke calls, 39 pilot, 117 final, 153 attempts refused for another worker's key, 75 for the first shipped
  request, 5 for tuning and 195 for this measurement. The harness refuses any request past `MEMORYOS_CITATION_MEASURE_BUDGET`
  and sends nothing after the first failed request (`theLedgerCountsEveryRequestAcrossRunsAndRefusesPastTheBudget`,
  `theFirstFailedRequestStopsTheWholeRunWithoutARetry`). Because two calls run at a time, one request already in flight
  can still finish after a failure.
- **Not drawn per run**: tuned 19 of 85 (16 `NONE`, 3 `SEVERAL`); held-out 1, 7 of 15; held-out 2, 7 of 17. Each is
  exactly the set's `NONE` and `SEVERAL` labels.
- **Too wide**: `document-states-total` in runs 1 and 3 marked the total row and the branch rows beside it. The
  whole support is shown, with more than needed. The decision rule allows this; it is not a wrong highlight.

| Set | Today: wrong / part / too wide / only support / none | Run 1 | Run 2 | Run 3 | Missed | Moved right / wrong | Today's whole support kept / lost | NONE+SEVERAL drawn | Time median / max | Tokens in / out mean (max) |
|---|---|---|---|---|---:|---|---|---:|---|---|
| Tuned (39 answers, 85 occurrences) | 55 / 0 / 28 / 2 / 0 | 0 / 0 / 0 / 66 / 19 | 0 / 0 / 0 / 66 / 19 | 0 / 0 / 0 / 66 / 19 | 0 | 15 / 0 | 90 / 0 | 0 | 1.68 s / 7.0 s | 1,660 (2,266) / 109 (674) |
| Held-out 1 (12 answers, 15 occurrences) | 12 / 2 / 0 / 1 / 0 | 0 / 0 / 0 / 8 / 7 | 0 / 0 / 0 / 8 / 7 | 0 / 0 / 0 / 8 / 7 | 0 | 3 / 0 | 3 / 0 | 0 | 1.22 s / 2.6 s | 1,125 (1,186) / 52 (185) |
| Held-out 2 (14 answers, 17 occurrences) | 8 / 0 / 9 / 0 / 0 | 0 / 0 / 1 / 9 / 7 | 0 / 0 / 0 / 10 / 7 | 0 / 0 / 1 / 9 / 7 | 0 | 3 / 0 | 27 / 0 | 0 | 1.83 s / 5.8 s | 1,134 (1,220) / 94 (467) |


#### Tuned (39 answers, 85 occurrences) by category (3 runs together)

| Category | Occurrences per run | Today: wrong / part / too wide / only support / none | Check, 3 runs: wrong / part / too wide / only support / none |
|---|---:|---|---|
| comment-1 | 17 | 14 / 0 / 2 / 1 / 0 | 0 / 0 / 0 / 48 / 3 |
| comment-2 | 6 | 3 / 0 / 3 / 0 / 0 | 0 / 0 / 0 / 18 / 0 |
| comment-3 | 1 | 1 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 3 / 0 |
| comment-4 | 3 | 2 / 0 / 1 / 0 / 0 | 0 / 0 / 0 / 6 / 3 |
| comment-5 | 2 | 1 / 0 / 1 / 0 / 0 | 0 / 0 / 0 / 6 / 0 |
| comment-6 | 4 | 0 / 0 / 4 / 0 / 0 | 0 / 0 / 0 / 12 / 0 |
| comment-7 | 7 | 6 / 0 / 0 / 1 / 0 | 0 / 0 / 0 / 21 / 0 |
| comment-8 | 3 | 3 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 3 / 6 |
| cover-page | 3 | 2 / 0 / 1 / 0 / 0 | 0 / 0 / 0 / 9 / 0 |
| english | 3 | 2 / 0 / 0 / 1 / 0 | 0 / 0 / 0 / 6 / 3 |
| excel | 2 | 2 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 6 / 0 |
| injection | 2 | 2 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 3 / 3 |
| list-items | 3 | 2 / 0 / 1 / 0 / 0 | 0 / 0 / 0 / 9 / 0 |
| mark-position | 7 | 4 / 0 / 3 / 0 / 0 | 0 / 0 / 0 / 18 / 3 |
| markdown | 3 | 2 / 0 / 1 / 0 / 0 | 0 / 0 / 0 / 9 / 0 |
| near-identical-rows | 23 | 15 / 0 / 7 / 1 / 0 | 0 / 0 / 0 / 63 / 6 |
| negation | 5 | 3 / 0 / 1 / 1 / 0 | 0 / 0 / 0 / 9 / 6 |
| no-evidence | 7 | 7 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 3 / 18 |
| one-source-many-statements | 19 | 14 / 0 / 4 / 1 / 0 | 0 / 0 / 0 / 54 / 3 |
| own-conclusion | 15 | 12 / 0 / 3 / 0 / 0 | 0 / 0 / 0 / 33 / 12 |
| partial-support | 1 | 1 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 / 3 |
| plain-text | 2 | 0 / 0 / 2 / 0 / 0 | 0 / 0 / 0 / 6 / 0 |
| scan | 5 | 0 / 0 / 5 / 0 / 0 | 0 / 0 / 0 / 15 / 0 |
| several-rows | 3 | 1 / 0 / 2 / 0 / 0 | 0 / 0 / 0 / 9 / 0 |
| several-sources | 4 | 3 / 0 / 1 / 0 / 0 | 0 / 0 / 0 / 3 / 9 |
| standalone-vs-consolidated | 3 | 2 / 0 / 1 / 0 / 0 | 0 / 0 / 0 / 6 / 3 |
| table-cell | 5 | 3 / 0 / 2 / 0 / 0 | 0 / 0 / 0 / 15 / 0 |
| title-or-unit | 1 | 1 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 3 / 0 |
| word-rows | 12 | 9 / 0 / 2 / 1 / 0 | 0 / 0 / 0 / 33 / 3 |
| wrong-number | 12 | 7 / 0 / 5 / 0 / 0 | 0 / 0 / 0 / 30 / 6 |
| wrong-passage | 7 | 5 / 0 / 2 / 0 / 0 | 0 / 0 / 0 / 18 / 3 |
| wrong-year-or-amount | 5 | 5 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 3 / 12 |

Too wide: []. Replies wrapped in prose or a fence: 69.

#### Held-out 1 (12 answers, 15 occurrences) by category (3 runs together)

| Category | Occurrences per run | Today: wrong / part / too wide / only support / none | Check, 3 runs: wrong / part / too wide / only support / none |
|---|---:|---|---|
| list-items | 3 | 2 / 0 / 0 / 1 / 0 | 0 / 0 / 0 / 6 / 3 |
| mark-position | 3 | 2 / 0 / 0 / 1 / 0 | 0 / 0 / 0 / 6 / 3 |
| near-identical-rows | 3 | 3 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 6 / 3 |
| negation | 1 | 1 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 / 3 |
| no-evidence | 1 | 1 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 / 3 |
| own-calculation | 1 | 1 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 / 3 |
| partial-support | 2 | 1 / 1 / 0 / 0 / 0 | 0 / 0 / 0 / 3 / 3 |
| repeated-text | 2 | 2 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 3 / 3 |
| scan | 1 | 1 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 3 / 0 |
| several-rows | 1 | 0 / 1 / 0 / 0 / 0 | 0 / 0 / 0 / 3 / 0 |
| several-sources | 2 | 1 / 1 / 0 / 0 / 0 | 0 / 0 / 0 / 0 / 6 |
| wrong-number | 1 | 1 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 3 / 0 |
| wrong-year-or-amount | 3 | 3 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 6 / 3 |

Too wide: []. Replies wrapped in prose or a fence: 14.

#### Held-out 2 (14 answers, 17 occurrences) by category (3 runs together)

| Category | Occurrences per run | Today: wrong / part / too wide / only support / none | Check, 3 runs: wrong / part / too wide / only support / none |
|---|---:|---|---|
| list-items | 2 | 0 / 0 / 2 / 0 / 0 | 0 / 0 / 0 / 6 / 0 |
| near-identical-rows | 2 | 1 / 0 / 1 / 0 / 0 | 0 / 0 / 2 / 1 / 3 |
| stated-calculation | 1 | 0 / 0 / 1 / 0 / 0 | 0 / 0 / 0 / 3 / 0 |
| stated-comparison | 1 | 0 / 0 / 1 / 0 / 0 | 0 / 0 / 0 / 3 / 0 |
| stated-conclusion | 1 | 0 / 0 / 1 / 0 / 0 | 0 / 0 / 0 / 3 / 0 |
| stated-total | 1 | 0 / 0 / 1 / 0 / 0 | 0 / 0 / 2 / 1 / 0 |
| stated-trend | 1 | 0 / 0 / 1 / 0 / 0 | 0 / 0 / 0 / 3 / 0 |
| supported-fact | 7 | 3 / 0 / 4 / 0 / 0 | 0 / 0 / 0 / 15 / 6 |
| writer-calculation | 2 | 2 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 / 6 |
| writer-comparison | 4 | 2 / 0 / 2 / 0 / 0 | 0 / 0 / 0 / 6 / 6 |
| writer-conclusion | 1 | 1 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 / 3 |
| writer-total | 1 | 1 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 / 3 |
| writer-trend | 1 | 1 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 / 3 |
| wrong-number | 1 | 1 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 3 / 0 |

Too wide: [('document-states-total', 1, 0), ('document-states-total', 3, 0)]. Replies wrapped in prose or a fence: 25.


Opus 5.5 does not prove the result for staging's model. V206 gives `CHAT_CITATION_CHECK` each tenant's Chat default
model, with reasoning off. The check sends no temperature and turns thinking off through the same helper path as the
other task models. A model that refuses that request, or a configuration whose own temperature or other setting the
provider refuses, fails the one call. The check then settles `FAILED`/`MODEL`: every citation of that answer opens with
nothing drawn, and the answer is unaffected. An administrator can choose another model or a reasoning level for the
task in the task-model settings. The owner's signed-in staging test covers staging's model.

## Shipped request, first round (2026-11-30; superseded by the final measurement above)

The check now sends no temperature and keeps reasoning off, as measured; the harness builds the request through
`ChatCitationChecks.request`, the shipped path (`CitationEvidenceMeasurement.measurementUsesTheShippedMessagesRequest`
checks the Messages body against a local fixture). Embabel prepends the date to the system message in both paths.
The held-out set ([`held-out.json`](../../../../../memoryos-core/src/test/resources/citation-evidence/held-out.json),
12 answers, 15 occurrences) was committed in `2da348f11`/`53ea068ec` before any call, with labels by the rules alone.
No prompt or label was changed after these calls.

- **Model**: `claude-subscription/claude-opus-5-5`, the worker's own gateway key (its `/v1/models` lists only that
  model), at most two calls at a time, no retry. No rate limit and no refused call.
- **Calls**: 75: the held-out set 3 times ([shipped-held-out/](shipped-held-out/), 36) and the 39 tuned cases once
  ([shipped-tuned/](shipped-tuned/), 39). The cap counts 158 earlier calls and 153 earlier attempts with another
  worker's key that the gateway refused within ~360 ms ([review-tuned/](review-tuned/), [review-held-out/](review-held-out/)),
  so 386 of 400 are spent. Running the tuned cases 3 times would have needed 117 and gone over the cap; the two
  missing tuned runs need the owner's approval (78 calls).

| Set | Cases / occurrences per run | Runs | Today: wrong / part / too wide / only support / not drawn | Check: wrong / part / too wide / only support / not drawn |
|---|---:|---:|---|---|
| Tuned (39) | 39 / 85 | 1 | 55 / 0 / 28 / 2 / 0 | **1** / 0 / 0 / 66 / 18 |
| Held-out | 12 / 15 | 3 (identical) | 12 / 2 / 0 / 1 / 0 | **0** / 0 / 0 / 8 / 7 (each run) |

| Set | Missed evidence (`SUPPORTED`/`MOVED`, nothing drawn) | Source number changed, right / wrong | Today's correct highlights kept / lost | Added time per answer, median / max | Tokens in / out, mean (max) |
|---|---:|---:|---:|---|---|
| Tuned | 0 | 5 / 0 | 2 / 0 | 1.46 s / 7.1 s | 1,493 (2,099) / 100 (744) |
| Held-out | 0 of 24 | 1 / 0 per run | 3 / 0 (1 per run) | 1.01 s / 3.4 s | 958 (1,019) / 38 (186) |

Outcomes as labelled: tuned 84 of 85 (`SUPPORTED` 61, `MOVED` 5, `SEVERAL` 3, `NONE` 15 of 16); held-out 15 of 15 in
each run (`SUPPORTED` 7, `MOVED` 1, `SEVERAL` 2, `NONE` 5). Nothing is drawn for the held-out set's negation, wrong
year or amount, own calculation, partial support, no-evidence and two-source cases, as labelled. 21 tuned and 13
held-out replies wrapped their JSON in prose or a fence; the parser read all of them.

**The one wrong highlight**: `plan-vs-actual-rows`, third mark, "lower than the plan [1]". Its label is `NONE` (the
writer's comparison of two rows, amended after the pilot; comment case 8). This run marked the actual and the plan
rows (`s3`, `s4`) and its reply said "a strict reading of the comparison rule would leave c3 empty". The earlier
request left it empty in all 3 runs. What is drawn is the two figures the comparison uses, not text that contradicts
it, but by the rules it is a wrong highlight. The prompt was not changed for it (held-out rule).

By category, new request (today's tuned numbers are in the original table below):

| Category | Tuned, 1 run: wrong / part / too wide / only support / not drawn | Held-out, 3 runs: wrong / part / too wide / only support / not drawn |
|---|---|---|
| comment-1 one source, many statements | 0 / 0 / 0 / 16 / 1 | |
| comment-2 same wrong row | 0 / 0 / 0 / 6 / 0 | |
| comment-3 title instead of figures | 0 / 0 / 0 / 1 / 0 | |
| comment-4 standalone vs consolidated | 0 / 0 / 0 / 2 / 1 | |
| comment-5 support over several rows | 0 / 0 / 0 / 2 / 0 | |
| comment-6 scans | 0 / 0 / 0 / 4 / 0 | |
| comment-7 Word rows | 0 / 0 / 0 / 7 / 0 | |
| comment-8 own calculation or conclusion | 0 / 0 / 0 / 1 / 2 | |
| near-identical rows | 1 / 0 / 0 / 21 / 1 | 0 / 0 / 0 / 6 / 3 |
| wrong number | 0 / 0 / 0 / 10 / 2 | 0 / 0 / 0 / 3 / 0 |
| several sources | 0 / 0 / 0 / 1 / 3 | 0 / 0 / 0 / 0 / 6 |
| partial support | 0 / 0 / 0 / 0 / 1 | 0 / 0 / 0 / 3 / 3 |
| own calculation / conclusion | 0 / 0 / 0 / 11 / 4 | 0 / 0 / 0 / 0 / 3 |
| repeated text | | 0 / 0 / 0 / 3 / 3 |
| list items | 0 / 0 / 0 / 3 / 0 | 0 / 0 / 0 / 6 / 3 |
| mark position | 0 / 0 / 0 / 6 / 1 | 0 / 0 / 0 / 6 / 3 |
| negation | 0 / 0 / 0 / 3 / 2 | 0 / 0 / 0 / 0 / 3 |
| wrong year or amount | 0 / 0 / 0 / 1 / 4 | 0 / 0 / 0 / 6 / 3 |
| no evidence | 0 / 0 / 0 / 1 / 6 | 0 / 0 / 0 / 0 / 3 |
| scan | 0 / 0 / 0 / 5 / 0 | 0 / 0 / 0 / 3 / 0 |
| several rows | 0 / 0 / 0 / 3 / 0 | 0 / 0 / 0 / 3 / 0 |

An occurrence counts in each of its case's categories. Scan grades concern the evidence decision; they do not prove
placement in the original. **Opus 5.5 does not prove the result for staging's model**: staging may run another
`CHAT_CITATION_CHECK` model (by default its Chat model), which the owner's signed-in staging test covers.

To rerun (needs the owner's approval beyond 400 calls):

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
