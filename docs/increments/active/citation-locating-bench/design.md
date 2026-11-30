# Citation-locating benchmark

## Problem

The owner approved three changes to citation highlighting on 2026-11-30: reindex the staging documents whose
passages carry a page without a box, a page-text fallback for such PDF passages, and a benchmark of how often a
citation is located on the opened original. This increment is the benchmark and its baseline; the reindex is an
operator step and the fallback is its own increment.

Search ranking does not use coordinates; only the highlight on the opened original does. Today nothing says how
often it works: `citation-locating.test.tsx` (#954) measures synthetic fixtures, not staging's originals, and no
number exists to compare the reindex and the fallback against.

## References

No reference product measures in-document highlighting. Onyx, RAGFlow and Kotaemon have no test or evaluation of
it (the task's search of their clones; a GitHub code search on 2026-11-29 for `highlight` and `bbox` under their
test paths found only RAGFlow's Playwright `conftest.py` and a MinerU parser fixture, neither of which checks a
highlight). Research does, for boxes a model predicts:

| Work | Measure | Taken |
| --- | --- | --- |
| FinRAGBench-V | Page- and block-level citation precision and recall; warns that IoU is inflated by blank space | Adopted as the headline, counted over text rather than area |
| DocAttriBench | Box F1 | Not taken: an area match |
| MCite-RL | IoU | Not taken, for FinRAGBench-V's reason |
| BoundingDocs | Answer boxes per word | Its word-level unit is the unit here |

MemoryOS does not predict boxes; it maps a cited passage onto the original, so the passage's place is found in the
original's own text and the reader's drawing is scored against it.

## Decision

A Playwright run against the deployed web app ([METHOD](../../../web/tests/citation-bench/METHOD.md)):

- It asks the RAG benchmark's 120 questions on the Search page as the benchmark's `exec` account, opens each of the
  first 5 results as a person does, selects each citation on the rail and reads back what the reader shows: the
  rail's placement label; on PDF pages, what is drawn of the citation (its filled or outlined regions and the
  sentences lit for the question) apart from where its regions are placed (every `data-slot` ending in
  `citation-box`, including a `hidden` one: the unseen placeholder while a page's text is read or its OCR lines are
  still on their way, or a region holding
  none of the question while the question was located elsewhere in the citation, in its page's text or in another of
  its regions, OCR lines included); and the ranges painted with the citation highlights in a text original.
- It scores in Node against the passage's place in the same original bytes, found by weighted word overlap
  independent of the reader's locator, and writes one row per citation and a summary per format to
  `tools/rag-benchmark/results/`.

Considered: a Vitest or Node harness that feeds staging originals and passages through the locator functions.
Rejected because the PDF citation's confidence and region are decided inside `DocumentPreviewDialog` and
`PdfView`, not in a pure function, so such a harness would copy the rule it measures; after the fallback ships it
would have to be changed to see it. The Playwright run measures whatever is deployed, so the run after the
fallback needs no change to the harness.

The account signs in without a browser: on the staging host the realm's bootstrap administrator impersonates it
through Keycloak's admin API (`tests/citation-bench/staging-session.py`), as the MEM-230 roles were signed in; no
password changes, the administrator's is sent only to the realm's Keycloak over HTTPS, and nothing is changed in the
realm.

## Scope

In: the harness, its scoring tests, the method, and the runs it could make on staging: a full run after the reindex and
before the page-text fallback, a 4-question probe from before the reindex, and a "before" estimate derived from the
full run. A full run before the reindex was planned and could not be kept ([verification](verification.md#what-could-be-measured-before-the-reindex)).

Out: the reindex (operator step, [runbook](../../runbooks/docling-extraction.md)), the PDF page-text fallback (its
own increment), Chat citations (the benchmark asks Search only, with no model call), formats the benchmark corpus
does not hold (pictures, Markdown, text, workbooks; covered by the fixture test).

## Acceptance

The harness and method are merged, and verification.md holds the runs per format; the run after the PDF page-text
fallback is added there once the fallback is on staging.
