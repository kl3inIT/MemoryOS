Totals over all repeats; in brackets, the lowest and highest value of one repeat.

### Cases the new prompt was written against, grounded mode

| Measure | old | new |
| --- | --- | --- |
| Answers | 36 (18–18) | 36 (18–18) |
| Marks per answer | 5.11 (4.67–5.56) | 4.36 (4.33–4.39) |
| Marks repeating the group before (count) | 96 (42–54) | 72 (35–37) |
| Redundant marks (grader) | 57 (20–37) | 15 (5–10) |
| Unsupported marks (grader) | 13 (4–9) | 0 (0–0) |
| Facts from documents with no citation (grader + rule-3 hand regrade) | 7 (3–4) | 1 (0–1) |
| Required facts left out (grader) | 0 (0–0) | 0 (0–0) |
| Wrong answers (grader) | 0 (0–0) | 0 (0–0) |
| Marks naming no evidence | 0 (0–0) | 0 (0–0) |
| Input tokens per answer, one-inference rows | 3399 (3399–3399) | 3573 (3573–3573) |
| Output tokens per answer, one-inference rows | 443 (439–446) | 459 (453–466) |
| Seconds per answer (median), one-inference rows | 4.1 (4.0–4.3) | 3.8 (3.8–3.8) |
| `UNCITED` refusals on covered questions | 0 (0–0) | 0 (0–0) |
| `UNCITED` on uncovered questions (expected) | 1 (0–1) | 1 (0–1) |

### Cases the new prompt was written against, standard mode

| Measure | old | new |
| --- | --- | --- |
| Answers | 36 (18–18) | 36 (18–18) |
| Marks per answer | 4.89 (4.56–5.22) | 4.39 (4.39–4.39) |
| Marks repeating the group before (count) | 79 (37–42) | 71 (34–37) |
| Redundant marks (grader) | 63 (27–36) | 11 (5–6) |
| Unsupported marks (grader) | 6 (3–3) | 1 (0–1) |
| Facts from documents with no citation (grader + rule-3 hand regrade) | 9 (3–6) | 2 (0–2) |
| Required facts left out (grader) | 0 (0–0) | 0 (0–0) |
| Wrong answers (grader) | 0 (0–0) | 0 (0–0) |
| Marks naming no evidence | 0 (0–0) | 0 (0–0) |
| Input tokens per answer, one-inference rows | 3212 (3212–3212) | 3366 (3366–3366) |
| Output tokens per answer, one-inference rows | 519 (498–541) | 519 (497–541) |
| Seconds per answer (median), one-inference rows | 4.4 (4.4–4.6) | 4.5 (4.3–4.6) |

### Held-out cases, grounded mode

| Measure | old | new |
| --- | --- | --- |
| Answers | 12 (6–6) | 12 (6–6) |
| Marks per answer | 5.50 (5.33–5.67) | 4.75 (4.33–5.17) |
| Marks repeating the group before (count) | 32 (16–16) | 36 (16–20) |
| Redundant marks (grader) | 30 (15–15) | 9 (2–7) |
| Unsupported marks (grader) | 8 (4–4) | 0 (0–0) |
| Facts from documents with no citation (grader + rule-3 hand regrade) | 0 (0–0) | 0 (0–0) |
| Required facts left out (grader) | 0 (0–0) | 0 (0–0) |
| Wrong answers (grader) | 0 (0–0) | 0 (0–0) |
| Marks naming no evidence | 0 (0–0) | 0 (0–0) |
| Input tokens per answer, one-inference rows | 3254 (3254–3254) | 3428 (3428–3428) |
| Output tokens per answer, one-inference rows | 452 (451–452) | 444 (438–451) |
| Seconds per answer (median), one-inference rows | 4.1 (4.0–4.4) | 3.9 (3.7–3.9) |
| `UNCITED` refusals on covered questions | 0 (0–0) | 0 (0–0) |
| `UNCITED` on uncovered questions (expected) | 0 (0–0) | 1 (0–1) |

### Held-out cases, standard mode

| Measure | old | new |
| --- | --- | --- |
| Answers | 12 (6–6) | 12 (6–6) |
| Marks per answer | 4.83 (4.00–5.67) | 4.67 (4.67–4.67) |
| Marks repeating the group before (count) | 28 (13–15) | 34 (17–17) |
| Redundant marks (grader) | 24 (9–15) | 3 (0–3) |
| Unsupported marks (grader) | 5 (0–5) | 0 (0–0) |
| Facts from documents with no citation (grader + rule-3 hand regrade) | 0 (0–0) | 0 (0–0) |
| Required facts left out (grader) | 0 (0–0) | 0 (0–0) |
| Wrong answers (grader) | 0 (0–0) | 1 (0–1) |
| Marks naming no evidence | 0 (0–0) | 0 (0–0) |
| Input tokens per answer, one-inference rows | 3067 (3067–3067) | 3221 (3221–3221) |
| Output tokens per answer, one-inference rows | 511 (480–541) | 486 (484–488) |
| Seconds per answer (median), one-inference rows | 4.3 (4.3–4.8) | 4.1 (4.1–4.3) |

### Decision (round-2 rule)

| Group | Gate | Old | New | Holds |
| --- | --- | --- | --- | --- |
| grounded, all cases | Facts from documents with no citation | 7 | 1 | yes |
| grounded, all cases | Unsupported marks | 21 | 0 | yes |
| grounded, all cases | Wrong answers | 0 | 0 | yes |
| grounded, all cases | `UNCITED` refusals on covered questions | 0 | 0 | yes |
| standard, all cases | Facts from documents with no citation | 9 | 2 | yes |
| standard, all cases | Unsupported marks | 11 | 1 | yes |
| standard, all cases | Wrong answers | 0 | 1 | **no** |
| grounded, held-out cases | Facts from documents with no citation | 0 | 0 | yes |
| grounded, held-out cases | Unsupported marks | 8 | 0 | yes |
| grounded, held-out cases | Wrong answers | 0 | 0 | yes |
| grounded, held-out cases | `UNCITED` refusals on covered questions | 0 | 0 | yes |
| standard, held-out cases | Facts from documents with no citation | 0 | 0 | yes |
| standard, held-out cases | Unsupported marks | 5 | 0 | yes |
| standard, held-out cases | Wrong answers | 0 | 1 | **no** |

**Decision rule does not hold.**

### Facts from documents with no citation, all cases

| Mode | old grader / with hand regrade | new grader / with hand regrade |
| --- | --- | --- |
| grounded | 7 / 7 | 1 / 1 |
| standard | 9 / 9 | 1 / 2 |

### Re-asked rows (final inference only)

| Mode | Prompt | Rows | Final inference input / output tokens (mean) | Seconds of the re-ask, one or two calls (median) | First try under `tool_choice` none, answered or empty: output tokens / seconds (mean) |
| --- | --- | --- | --- | --- | --- |
| grounded | old | 8 | 3311 / 478 | 6.3 | 180 / 2.3 |
| grounded | new | 8 | 3469 / 454 | 5.6 | 320 / 3.8 |
| standard | old | 8 | 3146 / 555 | 7.5 | 360 / 3.8 |
| standard | new | 8 | 3248 / 533 | 6.4 | 308 / 3.6 |

Cases: `en-heldout-uncovered`, `vi-heldout-calc-partial`, `vi-partial`, `vi-uncovered` (all 8 rows of each).

Headings corrected in round 3 (values unchanged): every row of these cases was re-asked, so 15 of the 32 first tries had answered and 15 re-asks were one call (the model did not search again); the old headings said "both re-ask calls" and "empty first try".

### Per case (sums over repeats)

| Case | Mode | old marks / redundant / unsupported / uncited / wrong | new marks / redundant / unsupported / uncited / wrong |
| --- | --- | --- | --- |
| en-r2-card-limits (held out) | grounded | 10 / 8 / 0 / 0 / 0 | 10 / 0 / 0 / 0 / 0 |
| en-r2-card-limits (held out) | standard | 11 / 9 / 0 / 0 / 0 | 10 / 0 / 0 / 0 / 0 |
| en-r2-uncovered-relocation (held out) | grounded | 2 / 0 / 0 / 0 / 0 | 3 / 0 / 0 / 0 / 0 |
| en-r2-uncovered-relocation (held out) | standard | 2 / 0 / 0 / 0 / 0 | 4 / 0 / 0 / 0 / 0 |
| vi-r2-file-offboarding (held out) | grounded | 10 / 8 / 0 / 0 / 0 | 13 / 8 / 0 / 0 / 0 |
| vi-r2-file-offboarding (held out) | standard | 8 / 6 / 0 / 0 / 0 | 12 / 3 / 0 / 0 / 0 |
| vi-r2-insurance-plans (held out) | grounded | 30 / 8 / 8 / 0 / 0 | 15 / 1 / 0 / 0 / 0 |
| vi-r2-insurance-plans (held out) | standard | 22 / 3 / 5 / 0 / 0 | 14 / 0 / 0 / 0 / 1 |
| vi-r2-maintenance-partial (held out) | grounded | 4 / 0 / 0 / 0 / 0 | 6 / 0 / 0 / 0 / 0 |
| vi-r2-maintenance-partial (held out) | standard | 5 / 0 / 0 / 0 / 0 | 6 / 0 / 0 / 0 / 0 |
| vi-r2-meeting-room-rules (held out) | grounded | 10 / 6 / 0 / 0 / 0 | 10 / 0 / 0 / 0 / 0 |
| vi-r2-meeting-room-rules (held out) | standard | 10 / 6 / 0 / 0 / 0 | 10 / 0 / 0 / 0 / 0 |
| en-heldout-budget-vs-actual | grounded | 14 / 4 / 0 / 0 / 0 | 14 / 4 / 0 / 0 / 0 |
| en-heldout-budget-vs-actual | standard | 12 / 2 / 0 / 0 / 0 | 12 / 2 / 0 / 0 / 0 |
| en-heldout-uncovered | grounded | 2 / 0 / 0 / 0 / 0 | 2 / 0 / 0 / 0 / 0 |
| en-heldout-uncovered | standard | 2 / 0 / 0 / 0 / 0 | 6 / 0 / 0 / 0 / 0 |
| en-rule-list | grounded | 10 / 4 / 0 / 0 / 0 | 8 / 0 / 0 / 0 / 0 |
| en-rule-list | standard | 11 / 5 / 0 / 0 / 0 | 10 / 0 / 0 / 0 / 0 |
| en-table-one-source | grounded | 4 / 1 / 1 / 0 / 0 | 2 / 0 / 0 / 0 / 0 |
| en-table-one-source | standard | 3 / 0 / 1 / 0 / 0 | 2 / 0 / 0 / 0 / 0 |
| vi-calculation | grounded | 7 / 1 / 2 / 0 / 0 | 8 / 0 / 0 / 0 / 0 |
| vi-calculation | standard | 8 / 1 / 1 / 0 / 0 | 6 / 0 / 0 / 1 / 0 |
| vi-duplicate-evidence | grounded | 9 / 4 / 0 / 0 / 0 | 6 / 2 / 0 / 0 / 0 |
| vi-duplicate-evidence | standard | 7 / 2 / 0 / 2 / 0 | 6 / 2 / 0 / 1 / 0 |
| vi-file | grounded | 12 / 7 / 1 / 0 / 0 | 13 / 3 / 0 / 0 / 0 |
| vi-file | standard | 12 / 6 / 2 / 0 / 0 | 6 / 0 / 0 / 0 / 0 |
| vi-heldout-calc-partial | grounded | 6 / 0 / 0 / 0 / 0 | 6 / 0 / 0 / 1 / 0 |
| vi-heldout-calc-partial | standard | 6 / 1 / 0 / 0 / 0 | 6 / 0 / 0 / 0 / 0 |
| vi-heldout-inventory-table | grounded | 11 / 8 / 1 / 0 / 0 | 2 / 0 / 0 / 0 / 0 |
| vi-heldout-inventory-table | standard | 7 / 4 / 1 / 0 / 0 | 2 / 0 / 0 / 0 / 0 |
| vi-heldout-security-rules | grounded | 18 / 9 / 0 / 0 / 0 | 14 / 0 / 0 / 0 / 0 |
| vi-heldout-security-rules | standard | 12 / 6 / 0 / 0 / 0 | 14 / 0 / 0 / 0 / 0 |
| vi-partial | grounded | 6 / 0 / 0 / 0 / 0 | 8 / 0 / 0 / 0 / 0 |
| vi-partial | standard | 7 / 5 / 0 / 0 / 0 | 8 / 0 / 0 / 0 / 0 |
| vi-rule-list | grounded | 9 / 0 / 1 / 6 / 0 | 12 / 0 / 0 / 0 / 0 |
| vi-rule-list | standard | 11 / 3 / 0 / 3 / 0 | 13 / 0 / 1 / 0 / 0 |
| vi-single-fact | grounded | 6 / 0 / 0 / 0 / 0 | 7 / 0 / 0 / 0 / 0 |
| vi-single-fact | standard | 7 / 1 / 0 / 0 / 0 | 6 / 0 / 0 / 0 / 0 |
| vi-table-multi-source | grounded | 19 / 12 / 0 / 0 / 0 | 13 / 6 / 0 / 0 / 0 |
| vi-table-multi-source | standard | 13 / 6 / 0 / 0 / 0 | 18 / 6 / 0 / 0 / 0 |
| vi-table-one-source | grounded | 14 / 5 / 7 / 0 / 0 | 2 / 0 / 0 / 0 / 0 |
| vi-table-one-source | standard | 6 / 3 / 1 / 0 / 0 | 4 / 0 / 0 / 0 / 0 |
| vi-two-reports | grounded | 22 / 0 / 0 / 0 / 0 | 22 / 0 / 0 / 0 / 0 |
| vi-two-reports | standard | 38 / 16 / 0 / 0 / 0 | 22 / 0 / 0 / 0 / 0 |
| vi-uncovered | grounded | 3 / 0 / 0 / 0 / 0 | 6 / 0 / 0 / 0 / 0 |
| vi-uncovered | standard | 4 / 1 / 0 / 3 / 0 | 6 / 0 / 0 / 0 / 0 |
| vi-web | grounded | 12 / 2 / 0 / 1 / 0 | 12 / 0 / 0 / 0 / 0 |
| vi-web | standard | 10 / 1 / 0 / 1 / 0 | 11 / 1 / 0 / 0 / 0 |

