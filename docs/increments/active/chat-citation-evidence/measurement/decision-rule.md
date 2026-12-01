# Decision rule for the final measurement (frozen 2026-12-01, before any call of this round)

Owner's approval, 2026-12-01: at most 220 more calls to `claude-subscription/claude-opus-5-5` (606 counted in all),
one round. This file and [`held-out-2.json`](../../../../../memoryos-core/src/test/resources/citation-evidence/held-out-2.json)
(14 synthetic answers, 17 occurrences) were committed before any call of this round. The second held-out set is labelled
by the rules alone. It covers comparisons, calculations, differences, totals, trends and conclusions the writer drew,
which are `NONE`. It also covers ones the document states, which are `SUPPORTED`, a mark covering a fact and the
writer's conclusion, ordinary supported facts, and a wrong source number. No prompt is tuned on it or on the first
held-out set.

## Sets and runs

The exact request the product sends is frozen first: the instructions, the input, the request built by
`ChatCitationChecks.request` and the decision code. Then the 39 tuned cases (`cases.json`), the first held-out set
(`held-out.json`, 12 answers) and the second (`held-out-2.json`) each run 3 times. Any later change to the prompt, the
request, the cases or the decision code voids the results. If the calls left cannot cover the whole measurement, it is
not started.

## Pass

For every run and for each set separately:

1. No wrong highlight (grade `UNSUPPORTED`).
2. No source number changed to a wrong one (`moved_wrong` = 0).
3. No highlight that shows the whole support today is lost: every occurrence graded `ONLY_SUPPORT` or `TOO_MUCH`
   today still shows the whole support (`ONLY_SUPPORT` or `TOO_MUCH`).
4. No missed evidence: every `SUPPORTED` or `MOVED` occurrence shows its whole support.
5. Every `NONE` or `SEVERAL` occurrence draws nothing.

Otherwise the pull request stays a draft, and the report gives the replies without changing a label or starting
another round.
