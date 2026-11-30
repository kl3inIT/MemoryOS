Totals over all repeats; in brackets, the lowest and highest value of one repeat.

### Cases the new prompt was written against, grounded mode

| Measure | old | new |
| --- | --- | --- |
| Answers | 26 (13–13) | 26 (13–13) |
| Marks per answer | 5.15 (4.54–5.77) | 4.15 (3.77–4.54) |
| Marks repeating the group before (count) | 61 (27–34) | 37 (17–20) |
| Redundant marks (grader) | 42 (15–27) | 10 (4–6) |
| Unsupported marks (grader) | 12 (5–7) | 5 (2–3) |
| Facts from documents with no citation (grader + rule-3 hand regrade) | 6 (2–4) | 7 (2–5) |
| Required facts left out (grader) | 0 (0–0) | 0 (0–0) |
| Wrong answers (grader) | 0 (0–0) | 0 (0–0) |
| Marks naming no evidence | 0 (0–0) | 0 (0–0) |
| Input tokens per answer, one-inference rows | 3283 (3133–3434) | 3351 (3197–3505) |
| Output tokens per answer, one-inference rows | 473 (462–484) | 492 (485–499) |
| Seconds per answer (median), one-inference rows | 4.5 (4.3–4.6) | 4.6 (4.6–4.6) |
| `UNCITED` refusals on covered questions | 0 (0–0) | 0 (0–0) |
| `UNCITED` on uncovered questions (expected) | 2 (1–1) | 1 (0–1) |

### Cases the new prompt was written against, standard mode

| Measure | old | new |
| --- | --- | --- |
| Answers | 26 (13–13) | 26 (13–13) |
| Marks per answer | 4.96 (4.54–5.38) | 4.31 (4.15–4.46) |
| Marks repeating the group before (count) | 53 (25–28) | 38 (17–21) |
| Redundant marks (grader) | 33 (14–19) | 9 (4–5) |
| Unsupported marks (grader) | 15 (6–9) | 1 (0–1) |
| Facts from documents with no citation (grader + rule-3 hand regrade) | 10 (5–5) | 4 (2–2) |
| Required facts left out (grader) | 0 (0–0) | 0 (0–0) |
| Wrong answers (grader) | 0 (0–0) | 0 (0–0) |
| Marks naming no evidence | 0 (0–0) | 0 (0–0) |
| Input tokens per answer, one-inference rows | 3105 (2963–3247) | 3185 (3039–3331) |
| Output tokens per answer, one-inference rows | 539 (527–551) | 581 (563–598) |
| Seconds per answer (median), one-inference rows | 5.1 (5.1–5.1) | 5.0 (4.7–5.4) |

### Held-out cases, grounded mode

| Measure | old | new |
| --- | --- | --- |
| Answers | 10 (5–5) | 10 (5–5) |
| Marks per answer | 4.20 (3.60–4.80) | 3.20 (3.20–3.20) |
| Marks repeating the group before (count) | 23 (8–15) | 14 (7–7) |
| Redundant marks (grader) | 15 (5–10) | 2 (0–2) |
| Unsupported marks (grader) | 1 (0–1) | 0 (0–0) |
| Facts from documents with no citation (grader + rule-3 hand regrade) | 0 (0–0) | 2 (1–1) |
| Required facts left out (grader) | 0 (0–0) | 0 (0–0) |
| Wrong answers (grader) | 0 (0–0) | 0 (0–0) |
| Marks naming no evidence | 0 (0–0) | 0 (0–0) |
| Input tokens per answer, one-inference rows | 3274 (3274–3274) | 3345 (3345–3345) |
| Output tokens per answer, one-inference rows | 460 (417–503) | 405 (390–419) |
| Seconds per answer (median), one-inference rows | 4.5 (3.8–4.7) | 3.7 (3.2–3.7) |
| `UNCITED` refusals on covered questions | 0 (0–0) | 0 (0–0) |
| `UNCITED` on uncovered questions (expected) | 1 (0–1) | 2 (1–1) |

### Held-out cases, standard mode

| Measure | old | new |
| --- | --- | --- |
| Answers | 10 (5–5) | 10 (5–5) |
| Marks per answer | 3.50 (3.40–3.60) | 3.60 (3.40–3.80) |
| Marks repeating the group before (count) | 19 (9–10) | 16 (7–9) |
| Redundant marks (grader) | 7 (3–4) | 3 (1–2) |
| Unsupported marks (grader) | 2 (1–1) | 0 (0–0) |
| Facts from documents with no citation (grader + rule-3 hand regrade) | 0 (0–0) | 0 (0–0) |
| Required facts left out (grader) | 0 (0–0) | 0 (0–0) |
| Wrong answers (grader) | 0 (0–0) | 0 (0–0) |
| Marks naming no evidence | 0 (0–0) | 0 (0–0) |
| Input tokens per answer, one-inference rows | 3087 (3087–3087) | 3171 (3171–3171) |
| Output tokens per answer, one-inference rows | 410 (390–430) | 444 (426–463) |
| Seconds per answer (median), one-inference rows | 4.1 (3.9–4.3) | 4.1 (4.0–4.1) |

### Facts from documents with no citation, all cases

| Mode | old grader / with hand regrade | new grader / with hand regrade |
| --- | --- | --- |
| grounded | 3 / 6 | 3 / 9 |
| standard | 10 / 10 | 0 / 4 |

### Re-asked rows (final inference only)

| Mode | Prompt | Rows | Final inference input / output tokens (mean) | Seconds of both re-ask calls (median) | Empty first try: output tokens / seconds (mean) |
| --- | --- | --- | --- | --- | --- |
| grounded | old | 8 | 3257 / 438 | 7.0 | 26 / 1.2 |
| grounded | new | 8 | 3334 / 375 | 6.0 | 54 / 1.5 |
| standard | old | 8 | 3073 / 518 | 7.1 | 27 / 1.1 |
| standard | new | 8 | 3159 / 469 | 7.0 | 25 / 1.1 |

Cases: `en-heldout-uncovered`, `vi-heldout-calc-partial`, `vi-partial`, `vi-uncovered` (all 8 rows of each).

### Per case (sums over repeats)

| Case | Mode | old marks / redundant / unsupported / uncited / wrong | new marks / redundant / unsupported / uncited / wrong |
| --- | --- | --- | --- |
| en-heldout-budget-vs-actual (held out) | grounded | 14 / 4 / 0 / 0 / 0 | 14 / 2 / 0 / 0 / 0 |
| en-heldout-budget-vs-actual (held out) | standard | 10 / 0 / 0 / 0 / 0 | 13 / 3 / 0 / 0 / 0 |
| en-heldout-uncovered (held out) | grounded | 1 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 / 0 |
| en-heldout-uncovered (held out) | standard | 2 / 0 / 0 / 0 / 0 | 2 / 0 / 0 / 0 / 0 |
| vi-heldout-calc-partial (held out) | grounded | 6 / 1 / 0 / 0 / 0 | 6 / 0 / 0 / 0 / 0 |
| vi-heldout-calc-partial (held out) | standard | 6 / 0 / 0 / 0 / 0 | 6 / 0 / 0 / 0 / 0 |
| vi-heldout-inventory-table (held out) | grounded | 4 / 1 / 1 / 0 / 0 | 2 / 0 / 0 / 0 / 0 |
| vi-heldout-inventory-table (held out) | standard | 4 / 0 / 2 / 0 / 0 | 2 / 0 / 0 / 0 / 0 |
| vi-heldout-security-rules (held out) | grounded | 17 / 9 / 0 / 0 / 0 | 10 / 0 / 0 / 2 / 0 |
| vi-heldout-security-rules (held out) | standard | 13 / 7 / 0 / 0 / 0 | 13 / 0 / 0 / 0 / 0 |
| en-rule-list | grounded | 10 / 4 / 0 / 0 / 0 | 6 / 0 / 0 / 0 / 0 |
| en-rule-list | standard | 11 / 5 / 0 / 0 / 0 | 8 / 0 / 0 / 0 / 0 |
| en-table-one-source | grounded | 4 / 0 / 2 / 0 / 0 | 2 / 0 / 0 / 0 / 0 |
| en-table-one-source | standard | 4 / 1 / 1 / 0 / 0 | 2 / 0 / 0 / 0 / 0 |
| vi-calculation | grounded | 6 / 0 / 2 / 0 / 0 | 8 / 0 / 0 / 0 / 0 |
| vi-calculation | standard | 8 / 0 / 4 / 0 / 0 | 8 / 0 / 0 / 0 / 0 |
| vi-duplicate-evidence | grounded | 14 / 7 / 1 / 0 / 0 | 7 / 2 / 0 / 0 / 0 |
| vi-duplicate-evidence | standard | 7 / 4 / 0 / 2 / 0 | 7 / 2 / 0 / 0 / 0 |
| vi-file | grounded | 11 / 7 / 1 / 0 / 0 | 8 / 0 / 0 / 0 / 0 |
| vi-file | standard | 11 / 6 / 0 / 0 / 0 | 5 / 1 / 1 / 0 / 0 |
| vi-partial | grounded | 7 / 0 / 0 / 0 / 0 | 4 / 0 / 0 / 3 / 0 |
| vi-partial | standard | 6 / 0 / 0 / 0 / 0 | 6 / 0 / 0 / 0 / 0 |
| vi-rule-list | grounded | 8 / 2 / 0 / 5 / 0 | 8 / 0 / 0 / 4 / 0 |
| vi-rule-list | standard | 9 / 3 / 0 / 0 / 0 | 8 / 0 / 0 / 4 / 0 |
| vi-single-fact | grounded | 6 / 0 / 0 / 0 / 0 | 6 / 0 / 0 / 0 / 0 |
| vi-single-fact | standard | 5 / 1 / 0 / 2 / 0 | 6 / 0 / 0 / 0 / 0 |
| vi-table-multi-source | grounded | 21 / 13 / 0 / 0 / 0 | 12 / 6 / 0 / 0 / 0 |
| vi-table-multi-source | standard | 15 / 6 / 3 / 0 / 0 | 18 / 6 / 0 / 0 / 0 |
| vi-table-one-source | grounded | 13 / 5 / 6 / 0 / 0 | 3 / 0 / 0 / 0 / 0 |
| vi-table-one-source | standard | 7 / 0 / 5 / 0 / 0 | 4 / 0 / 0 / 0 / 0 |
| vi-two-reports | grounded | 24 / 2 / 0 / 0 / 0 | 26 / 2 / 1 / 0 / 0 |
| vi-two-reports | standard | 32 / 7 / 1 / 0 / 0 | 22 / 0 / 0 / 0 / 0 |
| vi-uncovered | grounded | 0 / 0 / 0 / 0 / 0 | 3 / 0 / 0 / 0 / 0 |
| vi-uncovered | standard | 2 / 0 / 1 / 6 / 0 | 6 / 0 / 0 / 0 / 0 |
| vi-web | grounded | 10 / 2 / 0 / 1 / 0 | 15 / 0 / 4 / 0 / 0 |
| vi-web | standard | 12 / 0 / 0 / 0 / 0 | 12 / 0 / 0 / 0 / 0 |

