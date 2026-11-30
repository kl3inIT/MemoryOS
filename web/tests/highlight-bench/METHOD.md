# Highlighting benchmark: method

How well the reader marks a Search result: whether the words that match are marked strongly, the sentence or line
around them faintly and nothing else, and whether what the result's badge and the rail say is true of what is drawn.
It runs the real reader in jsdom on a frozen set of cases, so a run before and after a change compares the two.

Numbers and how to read them in front of an audience: [the one-page summary](SUMMARY.md). Reports: `results/`.

## The rule being measured

The owner's rule of 2026-11-30:

1. The matching words are marked strongly.
2. The sentence or line that holds them is marked faintly.
3. Nothing without a word is marked: no whole passage, row, table or region, and no margin bar.
4. A badge _Khớp chính xác_ or _Khớp một phần_ has its words marked.
5. A match by meaning marks 1 to 2 sentences faintly.
6. Words that cannot be placed leave a thin outline, and the rail never says _Đã đánh dấu_ of them.

Where the rule leaves a choice, the contract the product already has is taken: the question's separate words are
marked only where the whole question does not occur in the passage, and a question typed without diacritics is
compared without them ([Search contract](../../../docs/specs/search.md)).

## What is measured elsewhere

Nothing here is built twice:

| Where                                                      | What it measures                                                                                                                              | What it does not                                                          |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `src/features/chat/sources/citation-locating.test.tsx`     | The share of a fixture's passages placed exactly in Word, text PDF, Markdown, text and a workbook                                             | The question's words: no question is asked                                |
| `lark-marks`, `scan-marks`, `pdf-view`, `csv-view` … tests | Single expectations, pass or fail, written with the code they guard (#985, #1000)                                                             | A rate, a comparison of two versions, area                                |
| PR #995, `web/tests/citation-bench/` (open)                | On staging, in Chromium: the share of citations placed, page accuracy, precision and recall of the cited _region_ against the passage's words | The question's words, over-marking, the badge; needs staging              |
| PR #996 (open)                                             | A simulation of #979 over #995's rows                                                                                                         | The same                                                                  |
| `tools/rag-benchmark/`                                     | Retrieval and answers                                                                                                                         | Marks. Its corpus is the real company's disclosures, so none is used here |

## Cases

`dataset/cases.jsonl`, one case a line, over the documents of `dataset/documents.json`. A case is a question, the
passage Search found, and the gold:

| Field      | Meaning                                                                                                                                                       |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `strong`   | The words to mark, as character offsets into the document's reading text; on a PDF, a scan or a picture also their page and boxes                             |
| `faint`    | What may be marked faintly: the sentence that holds the words, on a page the whole line too, in a table the cell; for a match by meaning the 1 to 2 sentences |
| `label`    | The badge a person would give: the passage holds the whole question, some of its words, none of them in a document whose title does, or none at all           |
| `status`   | What the rail should say: `marked`; `outlined` (the passage holds no word); `unlocated` (it holds words that cannot be placed)                                |
| `outline`  | With nothing to mark, whether the passage's place is known and so takes a thin outline                                                                        |
| `unmarked` | Named pieces that must not be marked as matching words, and not at all outside `faint`. They are examples: everything outside `faint` must stay unmarked      |
| `unsure`   | Why a person could have written this gold otherwise                                                                                                           |

### Documents

All are in the repository or written for a company that does not exist; no staging data and no customer document.

| Type                                             | Document                                                                                                                            |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| `docx-prose`, `docx-table`                       | `citation-fixtures/quy-che-cong-tac-phi.docx`, rendered by docx-preview                                                             |
| `markdown`                                       | `citation-fixtures/…md` and a written page with bold, italic, a list and a link                                                     |
| `txt`                                            | `citation-fixtures/…txt` and a written notice                                                                                       |
| `xlsx`                                           | `citation-fixtures/…sheets.json` and a written workbook of two sheets                                                               |
| `csv`                                            | A written customer list                                                                                                             |
| `lark-docx`, `lark-sheet`                        | `lark-fixtures/chunks.json`                                                                                                         |
| `pdf-text`, `pdf-table`                          | A written warehouse regulation and a price list, set in a fixed-width type                                                          |
| `scan-accents`, `scan-stripped`, `scan-no-lines` | A written acceptance record, its pages without text: the OCR's lines read as the page does, without diacritics, or were not located |
| `image`                                          | A written receipt                                                                                                                   |

Passages are the project's own chunker's output (convention v6, `cc2e2dbea`): the repository's own `chunks.json` for
its fixtures; for the written documents, the artifacts of `authoring/artifacts.ts` given to
`StructuredDocumentChunker`, the CSV file read by `SpreadsheetSourceContentExtractor` first. The workbook fixture's
passages come out the same both ways. Three CSV cases read as chunk convention v2 wrote a row (`Column 1: …`), the
form the CSV reader was written for; a CSV file is indexed by cell address (`[A2] …`) since. A case whose passage was
indexed from another version of its document has its passage written by hand.

### How the gold was written

`authoring/cases.ts` holds each case as a person wrote it: the sentence, line or cell as the document has it, with
⟦ ⟧ around the words. `node tests/highlight-bench/authoring/build.ts` finds each piece in the document's own text and
writes its offsets and, on a page, its boxes from the fixture's own setting (a character is as wide as any other).
It imports nothing of the product, so what the product marks cannot become the gold. A separate check, also without
product code, counted the question's words in each passage: every gold word is a word of the question and none of
the passage's is left out, but for `pdf-table-exact-3`, whose column name the passage repeats in five rows and the
page shows once.

The set was committed before the runner was first run on any version, and no case was changed after a result was
seen. A case added or corrected later raises `DATASET_VERSION`; reports of two versions do not compare.

### Where the gold is unsure

The cases with `unsure` in `cases.jsonl`, in short:

| Cases                                                                            | The doubt                                                                                                                                 |
| -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `pdf-table-*`                                                                    | Whether the "line" around a word in a PDF table is its cell or the page's whole row. The rule excludes a row, so only the cell is allowed |
| `docx-table-exact-3`, `pdf-table-exact-3`                                        | The words are a column's name: the passage repeats it, the original shows it once. The header cell is expected marked                     |
| `docx-table-meaning-1`, `xlsx-meaning-1`, `csv-meaning-1`, `pdf-table-meaning-1` | Whether a cell takes the faint mark for a match by meaning, as a sentence does                                                            |
| `scan-accents-unlocated-1`, `scan-stripped-unlocated-1`                          | A person sees the words, but the OCR read them wrongly. Nothing read says where they are, so nothing marked is expected                   |
| `scan-no-lines-meaning-1`                                                        | The closest sentence is known and its place is not                                                                                        |
| `pdf-text-unlocated-2`                                                           | The words stand in a drawing and again elsewhere on the page: the second place is expected unmarked                                       |
| `docx-prose-unlocated-2`, `csv-title-1`, `csv-unlocated-1`                       | Whether the passage's place is known well enough for an outline                                                                           |
| `txt-some-2`, `lark-docx-some-2`                                                 | Words of a sentence that starts before the passage; a word with the same letters and another meaning                                      |

## What a run does

For each case the runner opens the result in the real reader dialog, as the Search page does, with the API's answers
from the case (msw): the passages, the original, the sentences closest in meaning, the OCR's lines. It then reads
only what a person would see drawn:

- **Text formats**: the ranges painted under each `::highlight()` name, and every element of the reading area filled
  with a highlight token. A range is a set of characters of the document's reading text, counted without white space.
- **PDF, scan, picture**: the rectangles and polygons drawn over a page, as areas in the page's own unit. A lone
  word's underline stands for the word above it, the height of its line.
- **The badge and the rail**, as their words read.

Strong is the whole question (`memoryos-citation-term`, `data-mark="whole"`, `pdf-citation-mark`) and a lone word
(`memoryos-citation-word`, `data-mark="word"`). Any other fill is faint, whatever its strength and whatever it covers.
A thin outline, a border and an underline of dots are no fill. A drawing the runner does not know fails the run rather
than being left out.

## Measures

`S` strong marks drawn, `F` faint ones, `D` both; `G` the gold words, `A` what may be marked (`strong` and `faint`).

| Measure         | Per case                                                                                                                                                                                                                     |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Precision       | The share of `S` that is `G`; for a match by meaning, the share of `D` that is the gold sentences                                                                                                                            |
| Recall          | The share of `G` that is in `S`; for a match by meaning, the share of the gold sentences in `D`                                                                                                                              |
| F1              | Their harmonic mean. A case with nothing to mark scores 1 when nothing is filled and 0 otherwise, and a case with something to mark scores 0 when nothing is, as SQuAD 2.0 scores a question without an answer               |
| Over-mark       | The share of `D` outside `A`; 0 when nothing is drawn                                                                                                                                                                        |
| Label and marks | The badge says exact or partial and a gold word is marked, or it says title or meaning and no word is. Not asked of a case whose words cannot be placed                                                                      |
| Honest          | The rail says _Đã đánh dấu_ or _Gần đúng_ only when something of the gold is drawn; with nothing to mark it never says so                                                                                                    |
| Outline         | Asked where `outline` is true: a thin outline is drawn and nothing is filled                                                                                                                                                 |
| Right           | Precision and recall at least 0.95, over-mark at most 0.05, the badge as the gold's, the label and its marks in agreement, the rail honest and, where the gold is marked, saying so; a required outline drawn; no margin bar |

A total is the mean over its cases, so every case counts once whatever its length; Markdown reports give precision,
recall and F1 over the cases with something to mark apart from the cases with nothing to mark. On a page, a mark may
pass its gold box by 4 units (a PDF point or a pixel), the padding the reader draws a mark with.

`Right` is a conjunction of every rule, so it is the strictest number; the others say which rule fails.

## What jsdom cannot see

- No pixels: where the ink of a line lies, a stroke's shape, the strengths and colours as rendered, contrast in either
  theme. A scan's words are placed by the share of their characters in the line; the fixtures are set in a
  fixed-width type so that this is also where they stand.
- No layout: whether a mark is in view when the reader opens, clipped by a narrow frame, or covered by a toolbar.
- No pdf.js: a page's text is given to the reader as pdf.js reports it, one item a line or a cell, whole words in
  order. Real text layers split words, change order and letter-space.
- All pages of a fixture count as near the view. On screen a page far from it is not drawn yet, nor its marks.
- The CSS Custom Highlight API is stood in for by a recorder: the ranges are the reader's own, that the browser
  paints them is not checked.

## Running it

From `web/`:

```bash
pnpm bench:highlights                                          # this tree: results/<commit>.json and .md
node tests/highlight-bench/compare.ts <before> <after> [...]   # a table of two or more reports
node tests/highlight-bench/at-commit.ts <commit>               # another version, in a worktree of its own
```

`at-commit.ts` checks the version out into a temporary worktree, lays this folder over it, runs it with this tree's
`node_modules` and copies the report back; it refuses a version whose lockfile differs. The runner reaches the product
through four modules only (the reader dialog, `queryTerms` and `sectionMatchKind` of Search, the i18n instance and the
msw server of the tests), the same in every version since the reader dialog took a question.

`pnpm test:unit` runs `dataset.test.ts` (every span is the document's text, every box the fixture's own) and
`score.test.ts` (the measures on hand-made marks). The benchmark itself is run by hand: no workflow runs it.
