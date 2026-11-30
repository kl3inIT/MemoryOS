# Highlighting benchmark

## Problem

The marks of an opened Search result (tô vàng) changed three times in November (#985, #1000 and the work before them).
Each change came with tests of its own cases, written with the code they guard. None of them says how well the reader
marks as a whole, whether a change made it better, or which format is weakest, and the thesis defence needs that as
numbers anyone can run again.

## What exists

[METHOD.md](../../../../web/tests/highlight-bench/METHOD.md#what-is-measured-elsewhere) lists what already measures the
reader. #995 measures on staging where the cited region lies against the passage's words; nothing measures the
question's words, what is marked beside them, or whether the badge and the rail say what is drawn.

## Decisions

- **The real reader, in jsdom.** A case is opened in `DocumentPreviewDialog` with the API's answers from msw, as
  `src/test/search-reader.tsx` opens one, and only what is drawn is read: ranges of the highlight registry, filled
  elements, rectangles and polygons, the badge and the rail. Nothing of the marking code is called by the runner, so a
  version whose code is organised otherwise is measured the same way. Playwright was not taken: it needs a server or
  mocked routes for 130 cases and a browser build for every version compared, and #995 already measures in Chromium.
- **Gold from the document.** The cases are marked by hand on the document's text; the builder that turns them into
  offsets and boxes imports nothing of the product. Passages are the project's own chunker's output, so a case starts
  from what Search really returns. A fixed-width type makes a word's box follow from its place in its line.
- **No text of the real corpus.** `tools/rag-benchmark` asks about a real company's disclosures, so its questions and
  passages are not used.
- **Frozen first.** The set is committed before the first run and the order shows in the history. A later change of a
  case raises the version, and reports of two versions do not compare.
- **Measures.** Precision, recall and F1 by characters in text formats and by area on pages; over-marking; agreement of
  the badge and the marks; honesty of *Đã đánh dấu*. A total is the mean over cases. A case without anything to mark
  scores by SQuAD 2.0's rule for a question without an answer, which keeps "mark nothing" and "mark everything" both
  from scoring well.
- **No CI job.** It is run by hand. The unit suite checks the set and the measures.

## Not in scope

Fixing what the benchmark shows, a browser run, staging, and the Search card's own excerpt.
