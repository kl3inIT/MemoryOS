# Chat cites the facts taken from documents, not every sentence

[#1007](https://github.com/kl3inIT/MemoryOS/issues/1007). Owner decision of 2026-11-30 on the rules. The measurement
was to use Sonnet graded by Luna; the gateway refused this Task's key for both, and the owner then chose Opus for
answers and grading (2026-11-30, "cứ làm đi opus cũng đc").

## Problem

Chat answers carry more citation marks than a reader needs. On staging, 24 cited answers of one evening held 123
marks, about 5 an answer or one every 37 words, and 57 times a mark or group of marks repeated the one just before it.
That is not 57 mistakes, since one source can support different facts, but some are plainly redundant: a table whose
value cells all carry the same mark with the sentences above and below citing it again, or a sentence that only says
where the table's figures come from beside text that already cites that source. A second source on a fact is redundant
only when it adds nothing; one document cited after each of several different rules is not redundant (that every mark
opens the same passage is #1006, another Run).

## What the model is told today

Read in the code on `main` (`0dc6e1780`) and in the requests the measurement builds from it
([`bench/requests-old.json`](bench/requests-old.json)):

- The final reminder of every inference after evidence arrived, both modes, knowledge, files and Web alike
  (`ChatPrompts.java:41-46`, `:365`): Onyx's `CITATION_GUIDANCE`, "cite relevant statements INLINE", then "Remember to
  provide inline citations for the supplied evidence."
- The knowledge-base block, whenever `search_knowledge` is callable, both modes (`ChatPrompts.java:81-82`): "Cite every
  document whose facts appear in the answer, and cite no document whose facts do not appear: a citation on a statement
  its document does not support is worse than no citation."
- Grounded mode only (`ChatPrompts.java:323-332`): "Cite every statement with its inline citation. Cite only evidence
  that supports the statement it follows, never evidence that was merely found." "Every statement" also covers
  connecting sentences, calculations and conclusions.

So a grounded answer reads three citation rules in three wordings, a standard one two. They do not contradict each
other outright, but "every statement" asks for the marks the issue counts as redundant.

Found while building the requests: the knowledge-base block is in the system message twice, once from
`ChatPrompts.resolve` (`ChatTurnPersistence.java:302`) and once from `forInference`'s tool guidance
(`ChatPrompts.java:208`). It is not a citation instruction and stays as it is here; with this change neither copy
carries a citation rule any longer.

## References

Read in their source code (issue #1007):

| Product | Rule |
|---|---|
| RAGFlow `70ed4c9` (`internal/rag/prompts/citation_prompt.md`) | Cite data, dates, comparisons and other claims that need checking. Do not cite transitions, introductions or the model's own analysis. Cite each item in a list; at most 4 citations per sentence |
| Onyx `40eb240df` (`backend/onyx/prompts/chat_prompts.py`, `chat/citation_processor.py`) | "Cite relevant statements INLINE". Its processor skips repeated citation *records*, but keeps the repeated marks in the answer |
| Dust `3a1e97b` (`front/lib/api/assistant/citations.ts`) | Cite all the information used from documents, as close to it as possible |
| kotaemon `9ad3e4e` (`indices/qa/citation_qa_inline.py`) | Try to add a number after each fact or statement, with no limit on how many |

Rules 1 and 2 and the list rule (a citation per list element, never one for the whole list) follow RAGFlow; keeping
repeated marks matches Onyx. RAGFlow does **not** ask for a citation on each fact inside one element: its own example
puts one `[ID:45]` after two market shares in one sentence (`citation_prompt.md:49`), and "each citation supports the
ENTIRE sentence" (`:124`). Rounds 1 and 2's "each fact inside one list item keeps its own mark" was this project's
own stricter rule, not RAGFlow's; round 3 replaces it (below). The shared mark in a paragraph, the single citation of
a one-source table and the rule for a second source are our own choices; they were not found in the rules above.
RAGFlow's file was reread at `70ed4c9` for this design: "What MUST Be Cited" (quantitative data, temporal claims,
comparisons; item 9, "cite EACH element" of a list, `:24-27`) and "What Should NOT Be Cited" (transitional phrases,
general introductions, "your own analysis or synthesis").

## Rules (owner decision, 2026-11-30)

1. Cite every fact taken from a document, right after the fact, and only with evidence that supports it.
2. Do not cite introductions, connecting sentences, or the model's own calculations and conclusions. The facts they are
   based on still need a citation. Never mark a derived figure as if a document stated it.
3. Different facts keep their own marks, including in a list, even when the number is the same. Within one paragraph,
   adjacent sentences supported by the same evidence can share one mark at the end.
4. When one source supports a whole table, cite it once, on a source line. When the sources differ, cite by row or by
   cell.
5. Add another source only when it adds evidence, such as another part of the statement or a separate report that the
   answer compares.
6. Code does not remove repeated marks: two `[1]` can support different facts. `CitationGate` does not change.

## Design

One citation rule, in one place: the final reminder's `CITATION_GUIDANCE`. It is the only citation text every answer
with evidence receives, in grounded and standard mode, whether the evidence came from the knowledge base, an attached
file or the Web (`ChatPrompts.forInference`, `hasEvidence`), and it is where Onyx keeps its own. The other two places
stop restating it:

- The knowledge-base block drops its citation paragraph; its "worse than no citation" clause, the MEM-141 lesson, moves
  into the shared rule.
- The grounded block keeps what is grounded-only (only the documents, the uncited "not covered" reply of MEM-317, the
  partial answer) and replaces "cite every statement" with one short sentence of the shared rule, so that an
  inference without evidence (the first of a grounded turn, or a last cycle that found nothing) still has a citation
  rule; it was a pointer to the final reminder in the measured version (review of the pull request).
- The `open_url` reminder after a Web search said "answer with inline citations to the returned evidence"; it now
  says "answer from them and cite each fact you take from them", in the shared rule's terms.

Old and new text:

| Where | Old | New |
| --- | --- | --- |
| Final reminder, both modes | CRITICAL: If referencing supplied files or knowledge from searches, cite relevant statements INLINE using the format [1], [2], [3], etc. to reference the numbered evidence supplied in context or returned by tools. DO NOT provide any links following the citations. Cite inline as opposed to leaving all citations until the very end of the response. Use only numbers returned in this turn. Remember to provide inline citations for the supplied evidence. | The shared rule below |
| Knowledge-base block, both modes | Cite every document whose facts appear in the answer, and cite no document whose facts do not appear: a citation on a statement its document does not support is worse than no citation. | (removed; the clause is in the shared rule) |
| Grounded block | Cite every statement with its inline citation. Cite only evidence that supports the statement it follows, never evidence that was merely found. | Cite each fact you take from the evidence right after it, with only the evidence that states it; leave introductions, connecting sentences and your own calculations uncited. (Measured version: "Cite the facts you take from the evidence as the citation rules of the final reminder say.") |
| `open_url` reminder (Web) | If the snippets are sufficient, answer with inline citations to the returned evidence. | If the snippets are sufficient, answer from them and cite each fact you take from them. |

The shared rule (`ChatPrompts.CITATION_GUIDANCE`):

```text
CRITICAL: cite the numbered evidence supplied in context or returned by tools INLINE, as [1] or [1][2], using only numbers returned in this turn. DO NOT provide any links following the citations, and do not leave citations until the end of the response.
- Cite every fact you take from the evidence right after it, with only the evidence that states it, never evidence that was merely found. A citation on a statement its evidence does not support is worse than no citation.
- Do not cite introductions, connecting sentences, or your own calculations and conclusions; cite the facts they rest on. Never cite a figure you derived as if the evidence stated it.
- Different facts keep their own citations, also in a list and when the number is the same. Adjacent sentences of one paragraph that rest on the same evidence may share one citation at the end.
- A table drawn from one source cites it once, on a source line; a table drawn from several sources cites each row or cell.
- Add a second source to a fact only when it adds evidence, such as another part of the statement or a separate report you compare.
```

The format line keeps Onyx's wording (INLINE, no links, numbers of this turn); "never evidence that was merely found"
and "worse than no citation" come from the grounded and knowledge-base blocks it replaces (MEM-195, MEM-141).

What does not change: `CitationGate` (a grounded answer is still held until its first valid mark and refused as
`uncited` without one; repeated marks pass through), retrieval, highlighting, saved citations, the reader, and Deep
Research, whose agents skip `ChatPrompts.forInference` (`ModelGuard.java:279-280`, `researchPrompts`) and drop the
conversation's system message (`ResearchExecutor.java:149`).

One consequence to watch, not a change of the gate: a grounded answer whose only mark is a table's source line under
the table is held until that line, so the table appears at once rather than streaming. The rule does not say where the
source line goes.

## Measurement

Prompt assertions and stub-model tests check only the text and the flow; citation quality needs a real model.

- **Cases.** [`tools/rag-benchmark/citation_density/cases.json`](../../../../tools/rag-benchmark/citation_density/cases.json):
  18 synthetic questions with fixed evidence (Contoso and Fabrikam are fictitious, figures invented): a single fact, a
  list of different rules from one document, a table from one source and one from several, a calculation, a
  comparison of two reports, duplicate evidence, a partly covered and an uncovered question, an attached file and Web
  results; 13 Vietnamese, 5 English. Each case labels the facts the evidence states with the numbers that support them,
  what an answer may derive, the uncovered part and verbatim duplicates. 13 cases are the ones the new text was written
  against; 5 are held out and reported apart: `vi-heldout-security-rules`, `vi-heldout-inventory-table`,
  `en-heldout-budget-vs-actual`, `vi-heldout-calc-partial`, `en-heldout-uncovered`. The labels were written from the
  evidence before any answer was seen.
- **Requests.** `CitationBenchRequestsTest` builds every case in grounded and standard mode with the code itself:
  `ChatPrompts.resolve` and `withUserInformation` for the default instructions, the evidence as `SearchTool`,
  `WebTools` and an inlined attachment write it, numbered in registration order, then `ChatPrompts.forInference` for
  the answer inference with its final reminder. The old prompt's 36 requests were written from `main` and committed
  before the prompt changed ([`bench/requests-old.json`](bench/requests-old.json)); the new ones are
  [`bench/requests-new.json`](bench/requests-new.json).
- **Answers.** `python -m citation_density answer` sends each request to `claude-subscription/claude-opus-5-5` (the
  run; the planned model was Sonnet, refused by the gateway) through the Hypomnema gateway, both prompts with the same
  evidence, model and settings (4,096 output tokens, tools declared, `tool_choice` none so the model answers this
  inference), the prompts interleaved inside each repeat, at most 2 calls at a time. Every attempt, retries and trials
  included, goes to a ledger that refuses the call after the 400th call of the model; a rate limit stops the run and
  keeps the rows. Rows left empty because the model wanted another search are asked again with one more search cycle
  (`again`).
- **Grading.** `python -m citation_density grade` sends every answer, in a seeded random order and without the prompt
  that wrote it, to one grader: Opus in the run (the planned Luna was refused), so the grader wrote the answers it
  grades. It returns a verdict per mark (needed, redundant, unsupported) under
  the six rules, whether each labelled fact is stated and cited, other facts taken from the evidence and whether they
  are cited, and whether the answer is wrong. A seeded sample is checked by hand (`sample`).
- **Numbers**, by mode, old against new, tuned and held-out cases apart, each with its spread over repeats: redundant
  marks; facts from documents with no citation; marks whose source does not support them; wrong answers; `uncited`
  refusals (grounded, computed as `CitationGate` decides: no mark naming registered evidence), apart for covered and
  uncovered questions; marks per answer; marks repeating the group before (the issue's staging count); input and output
  tokens; seconds. `tools/rag-benchmark`'s `citation` check only tests that each number names a source and is not this
  measurement.
- **Budget.** 400 calls of the measured model, trials and retries included: 2 repeats (144 answers + 144 grades) when
  one model answers and grades.
- **Decision rule, fixed before any run.** Recommend merging only if, in each mode, on tuned and on held-out cases,
  redundant marks fall and none of missing citations, unsupported marks, wrong answers or `uncited` refusals on covered
  questions rises by more than one row per repeat; otherwise, or if the spread makes it unclear, the pull request stays
  a draft.

## Status of the measurement

Run on 2026-11-30 with Opus, by owner decision, after the gateway refused this Task's key for Sonnet and Luna:
Opus wrote and graded every answer, 2 repeats (365 Opus calls of the 400 allowed); 2 repeats is the most that fits,
since 3 would need 432 calls. After review the missing citations were regraded by hand under rule 3 (no new model
call); with that regrade, missing citations got worse in grounded mode and the pull request is a draft. Results, method changes (the
empty answers asked again with one more search cycle) and the decision are in [verification.md](verification.md#the-measurement-opus-2026-11-30).
Opus graded its own answers and staging runs Sonnet, so the effect on Sonnet is not measured.

## Round 2 (owner, 2026-12-01: "lâu thế cứ làm theo kế hoạch đi")

Round 1 did not pass: under rule 3 the new prompt's answers joined several facts of one document in one list item with
one mark ("4 giờ/ngày, 40 giờ/tháng và 200 giờ/năm [1]"), so grounded answers left more facts uncited (6 → 9, held out
0 → 2); its rubric had counted one mark on a list item as citing every fact in it. Round 1's results stay in
[`bench/`](bench/) and [verification.md](verification.md#the-measurement-opus-2026-11-30-corrected-after-review).

Fixed before any round-2 answer, in this commit:

- **Cases** ([`cases-round2.json`](../../../../tools/rag-benchmark/citation_density/cases-round2.json)): the 18 round-1
  cases, all now usable for tuning (round-1 held-out ones marked `origin: heldout-r1`), and **6 new held-out cases**
  that no tuning sees: `vi-r2-meeting-room-rules`, `en-r2-card-limits` (lists whose source sentences hold several
  facts), `vi-r2-insurance-plans` (two documents compared), `vi-r2-maintenance-partial` (partly covered),
  `en-r2-uncovered-relocation` (uncovered), `vi-r2-file-offboarding` (attached file, a list item with two facts).
  Partly covered and uncovered cases carry a second search that finds nothing, the cycle Opus asked for in round 1,
  so both prompts get the same cycles and no `again` call is planned.
- **Rubric** (`grade.RUBRIC`, R3): each different fact keeps its own mark, also when one list item holds several facts;
  only prose may share one mark across adjacent sentences of a paragraph resting on the same evidence; a list item is
  not a paragraph for this purpose.
- **Decision rule** (owner, matches the issue): in each mode over all 24 cases, and separately on the 6 new held-out
  cases, none of missing citations, unsupported marks, wrong answers and `uncited` refusals on covered questions may
  be higher for the new prompt than for the old. No allowance. `report.decision` computes it. Redundant marks are the
  aim but not a gate. A worse or unclear result stays a draft.
- **Grading**: blind, one rubric, two answers a call in a seeded random order (pairs mix cases and prompts; the batch
  note tells the grader to grade each on its own), to fit the call limit. Every list item with two or more labelled
  facts is read by hand (`python -m citation_density.regrade answers.jsonl --every`), plus a seeded sample of the rest;
  corrections go to `bench/round2/hand-regrade.json`.
- **Old prompt**: `bench/round2/requests-old.json`, built by `main`'s `ChatPrompts` (`0dc6e1780`, CITATION_GUIDANCE
  made package-visible only so the tests compile) from `cases-round2.json`.
- **Calls** (limit: 400 more Opus calls, ledger `bench/round2/calls.jsonl`): tuning on round-1 cases ≤ 30 answers,
  ungraded and read by hand; measurement 24 cases × 2 modes × 2 prompts × 2 repeats = 192 answers; grades 96 calls;
  the rest (≥ 80) for trials, retries and an `again` if an answer still comes back empty. The new prompt is measured
  exactly as committed; a change after the measurement voids it.

Round 2 result (2026-12-01): every citation gate improves or holds in both modes and on the new held-out cases, but one
new-prompt answer on a new held-out case is wrong (a derived remark), so the rule does not hold and the pull request
stays a draft: [verification](verification.md#round-2-opus-2026-12-01).

## Round 3 (owner, 2026-12-01: "như rag flow hơp lý hơn và tại sao lại cần chặt hơn?", then "ok làm đi")

The owner replaced rule 3 with RAGFlow's list rule and approved at most 400 more Opus calls. Rounds 1 and 2 stay as
recorded, round 2's wrong answer included; round 3 must pass by itself. The rule and its reasons are in the
coordinator's comment on #1007 (2026-11-30 22:45Z).

### The rule (replaces rule 3)

1. Each item of a list that holds facts from the evidence has its own citation; one citation never covers a whole
   list (RAGFlow `citation_prompt.md:24-27`).
2. Facts in the same sentence or list item that the same source states share one citation at its end. That source
   must support all of them; if it supports only some, the citation goes right after the part it supports. The same
   source is enough, not necessarily the same passage (RAGFlow `:49`, `:124`).
3. Facts from different sources are cited separately, each right after its part, never collected at the end.
4. Adjacent sentences of one prose paragraph on the same evidence may share one citation at the end. The table rules
   and the second-source rule stay. These are this project's own choices, not RAGFlow's.
5. A comparison or conclusion the source states is cited; one the writer draws, including its own calculations, is
   not, but the facts it rests on are. A derived figure is never cited as if a source stated it.

Unchanged: one shared rule for both modes, the grounded text and the `open_url` reminder matching it; repeated marks
are never removed by code; `CitationGate` and the Deep Research prompts do not change.

### Fixed before any round-3 model call (this commit)

- **Review fixes first.** CodeRabbit's 26 threads on `fd19cdfc7` were checked against the head; the real ones were
  fixed with failing tests first (`a2f412ff1`, `75710536a`); none changes a round-1 or round-2 result
  ([coderabbit-effect.md](coderabbit-effect.md)). The call limit and the stop are enforced in code: the ledger refuses
  the call past the cap and, after the first refused (4xx, model refusal) or rate-limited (429, 529, usage limit)
  request, any request of any kind, in any process; a command does not start when the calls left cannot cover one
  call per planned answer, re-ask or grade batch.
- **Cases** ([`cases-round3.json`](../../../../tools/rag-benchmark/citation_density/cases-round3.json)): the 24 round-2
  cases, all open to tuning and **no longer held out**, and **6 new held-out cases** labelled from the evidence and
  the rule alone, which no tuning sees: `vi-r3-shift-allowance` (one list item with several facts of one source),
  `en-r3-trip-two-sources` (one item with facts from two sources), `vi-r3-laptop-partial` (an unsupported fact, a
  replacement period, beside a supported one, the warranty), `en-r3-licence-steps` (a list that must not share one
  citation), `vi-r3-revenue-comparison` (a comparison the report states and one the writer draws), and
  `en-r3-office-desks-table` (a one-source table and a prose paragraph from another source); 3 Vietnamese, 3 English.
  For this round only: F6 of `vi-heldout-security-rules` (two unlock ways under one label) is split into F6 and F7;
  the pet question's note (`vi-uncovered`) says what each mode expects; the labeller's notes that asked for a mark per
  fact inside one item, or a source line for every one-source table, now say what the round-3 rule says (the
  case file's `changes` lists them). `cases.json` and `cases-round2.json` are not changed.
- **Rubric** (`grade.RUBRIC`; round 2's is kept as `RUBRIC_ROUND2`): what a mark closes (from the mark before it, or
  the start of its sentence, item or cell; in prose also the unmarked sentences before it in its paragraph on the same
  evidence); a list item without its own mark leaves its facts uncited; one mark may close several facts of one
  sentence or item when its source states them all, and a mark whose source states only some of what it closes is
  unsupported, the rest uncited; facts of different sources collected in one group at the end count as cited but the
  group is reported (`collected`); a further mark of the same source inside one sentence or item before its last
  mark is redundant; a stated comparison is a fact, a drawn one is not. Tables: a one-source table is cited by one
  clear mark of that source in its introduction, caption, source line or body, and where that mark sits is reported
  apart (`tables`), not counted as a missing citation; a several-source table needs a mark per row or cell. The
  grader also lists each mark that closes several facts (`shared`), so every such list item and sentence is found for
  the hand check.
- **Decision rule, no allowance** (`report.decision`): in each mode, over all 30 cases and separately on the 6 new
  held-out cases, none of missing citations, unsupported marks, wrong answers and `UNCITED` refusals on covered
  questions may be higher for the new prompt than for the old. A missing answer or grade of either prompt, or an
  empty group, makes the rule *undetermined*, which keeps the pull request a draft like a failure. Fewer redundant
  marks is the aim and not a pass. Also reported: redundant marks, marks per answer, list items and sentences whose one
  mark closes several facts, collected groups, where one-source tables are cited, tokens, seconds. No regrade after
  the results are seen; no exception without the owner.

### How round 3 is measured

- **Old prompt** = `main`'s `ChatPrompts` (`0dc6e1780`, unchanged on `main` through `d981c4ac1`): round 2's old
  requests rebuild byte-identical on the merged head, and `bench/round3/requests-old.json` holds them for all 30 cases.
  Its committed round-2 answers on the 24 shared cases (96 rows, 16 of them with the extra search cycle) are reused
  after `python -m citation_density reuse` checked that each case's request and evidence equal round 3's, every
  repeat of both modes has an answer, and round 2's ledger shows each answer and re-ask made with Opus. They were made
  in an earlier session (2026-12-01, round 2), so on those cases the prompts were not run side by side.
- **New prompt**: tuned only on the 24 old cases, then frozen; `bench/round3/requests-new.json` is built from exactly
  the measured text. On the 6 new cases both prompts answer, interleaved, 2 repeats, both modes (48 answers); on the
  24 cases the new prompt answers alone with the same repeats and settings (96 answers), and the four cases whose rows
  round 2 re-asked (`vi-partial`, `vi-uncovered`, `vi-heldout-calc-partial`, `en-heldout-uncovered`) get the same
  extra cycle (`again --cases`). If rows of a new case come back empty, every row of that case, both prompts, gets
  the extra cycle the same way.
- **Grading**: every round-3 answer and every reused old answer is graded again, blind and mixed (two a call, seeded
  order), with the round-3 rubric; no earlier grade is used. Every list item or sentence with several facts
  (`regrade --every --sentences` and the grader's `shared`), every answer that looks wrong and a seeded sample of
  the rest are read by hand; corrections go to `bench/round3/hand-regrade.json`.
- **Calls** (ledger `bench/round3/calls.jsonl`, cap 400, Opus `claude-subscription/claude-opus-5-5`, at most 2 at a
  time; separate from #1006's limit): tuning ≤ 12; answers 144; re-asks about 25 (at most 32); grades 120 calls for 240
  answers plus retries; about 300 expected. Every request counts, refusals and retries included.
- **Caveats**: Opus answers and grades its own answers; staging runs Sonnet, so the effect on Sonnet is not
  measured.

Round 3 result (2026-12-01): the rule does not hold. On the 6 new held-out cases in standard mode the new prompt
leaves 3 facts uncited and the old one none (one answer puts one citation over a three-item list); every other gate
holds, and redundant and unsupported marks fall sharply. The pull request stays a draft:
[verification](verification.md#round-3-opus-2026-12-01).
