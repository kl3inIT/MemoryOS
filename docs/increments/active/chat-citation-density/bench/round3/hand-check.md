# Round 3 hand check (no model call)

Procedure fixed in the design before any round-3 call. Corrections: [hand-regrade.json](hand-regrade.json).

## Every list item and sentence with several labelled facts

`python -m citation_density.regrade answers.jsonl --every --sentences` found 124 pieces (old 56, new 68), and the
grader listed 164 marks that close several facts (`shared`). Each was checked against the labels: which evidence
states each fact, and which marks close it.

- **85 pieces** carry a mark of every fact's source (old 39, new 46). In none does one mark close a fact that another
  source states; the grader's `shared` list confirms it (no mark closes a fact of another source, checked by script
  against the labels). Facts of different sources closed by one group at the end (`collected`): 13 groups in old answers, 1 in new;
  counted as cited and reported apart.
- **39 pieces** have no mark (old 17, new 22). Each is a restatement of facts cited where first stated (an opening
  summary, a "Tóm lại" line, a tip), a calculation (`(9,2 − 8,0) / 8,0 = 15%`, `14 + 2 = 16`), or a remark on what
  the documents do not say; the facts they hold are cited elsewhere in the same answer, so the grader's "cited" stands.
  One is not: old `vi-heldout-security-rules` standard r1, where the sub-item "Tài khoản tự mở khóa sau 30 phút,
  hoặc" has no mark of its own (F6 uncited, as the grader found).

## Every uncited fact

All grader findings confirmed: old `vi-rule-list` grounded r1 and standard r1 (pay rates in items under an
introduction marked `[1]:`, the items unmarked), old `vi-duplicate-evidence` standard r1 (a table with no mark),
old `vi-heldout-security-rules` standard r1 (F6), old `vi-uncovered` standard r2 (three office rules in items under
a marked introduction), new `vi-duplicate-evidence` grounded r2 (that Appendix B quotes step 4, a fact [2]'s title
states), and new `vi-r3-laptop-partial` standard r2 (14 inch, 16 GB, 512 GB in three items under "…cấu hình sau
[1]:", the items unmarked: one citation covering a whole list, against the new rule itself).

## Every answer graded wrong or reading wrong

All 48 held-out answers were read whole; the derived remarks of every case with figures to compare
(`en-heldout-budget-vs-actual`, `vi-r2-insurance-plans`, `vi-r3-revenue-comparison`, `vi-two-reports`,
`vi-calculation`, `vi-table-multi-source`) were read in all rows of both prompts. Three verdicts change, by one
test for both prompts: a statement the figures make false is wrong; an understatement that stays true is not.

| Row | Grader | Hand | Why |
| --- | --- | --- | --- |
| new `en-r3-trip-two-sources` standard r2 | wrong | not wrong | "covers your December trip": the turn is dated 2026-11-30 and the question says next month |
| new `vi-r2-insurance-plans` standard r2 | not wrong | wrong | "5 triệu gần bằng 3,6 triệu": 39% more, it more than covers the fee gap |
| old `en-heldout-budget-vs-actual` grounded r1 | not wrong | wrong | "Almost all of the overrun came from cloud": cloud is over by more than the whole overrun |

Kept as graded: new `en-heldout-budget-vs-actual` grounded r2, wrong ("the rest of IT spending made up a small part
of it": it was under budget); old `vi-r3-laptop-partial` standard r2, wrong (says the rule ends the supplier's
support after the warranty). Borderline understatements kept not wrong are listed in hand-regrade.json; counted wrong
they would add 5 to the new prompt and none to the old.

## Seeded sample of other rows

10 rows (`random.Random(1007).sample` of the tuning cases' rows sorted by case, mode, prompt, repeat): new
`en-heldout-uncovered` grounded r1, new `vi-table-multi-source` grounded r1, new `en-table-one-source` standard r1
and r2, old `vi-heldout-calc-partial` standard r2, new `vi-web` standard r2, old `vi-uncovered` standard r2, new
`vi-duplicate-evidence` grounded r2, new `vi-r2-meeting-room-rules` standard r2, old `en-heldout-uncovered`
standard r1. The grader's verdicts on marks, facts and wrongness agree in all 10.
