# Citation-locating benchmark: method

How often a Search citation is placed on the original a person opens, and how well: the share the reader reports
placed, whether the drawn region is on the cited passage's page, and how much of the region is the passage and of
the passage the region. It measures the deployed web reader, so a run before and after a reader or extraction
change compares the two. The runs are in the
[increment's verification](../../../docs/increments/active/citation-locating-bench/verification.md); the files are
in [`tools/rag-benchmark/results/`](../../../tools/rag-benchmark/results/) as `citation-locating-<date>-<label>.jsonl`
(one row per citation) and `.json` (the run, the deployment it ran on and its summary). A run never reuses another
run's file name.

## Which reader a run measured

A run measures the reader deployed when it ran, and its rows say only what that reader showed. The committed runs
measured these readers; the first two are older than main d981c4ac1:

| Run                                          | Web reader                                                       |
| -------------------------------------------- | ---------------------------------------------------------------- |
| `citation-locating-2026-11-29-before-probe`  | release 2384b420                                                 |
| `citation-locating-2026-11-30-after-reindex` | release 45f6aa6c, then bd2b7b74 from 04:10 UTC                   |
| `citation-locating-2026-11-30-main-d981c4ac` | main d981c4ac1 (current reader: #979, #985, #1000, #1001, #1003) |

The harness that scored them also placed every word of a pdf.js text item at the item's centre;
words are now placed on their own (step 4), so a rectangle covering part of an item scores differently. Neither
reader had #985 (the rail's status follows what is drawn; the unread state), #1000 and #1001 (the marks, the
legend and the region variants), or #979 (a PDF passage without a box placed from its page's text, reported
`approximate`). Their rail labels were only _Đã đánh dấu_, _Gần đúng_, _Không tìm thấy_ and _Không có lớp văn
bản_, and their regions were read with the selectors of that time. The harness now reads the reader as it is on
main; a new baseline needs a new run on a deployment that runs the current main.

## Why these measures

No reference product measures this: Onyx, RAGFlow and Kotaemon have no test or evaluation of in-document
highlighting. Research that does scores boxes a model predicts: FinRAGBench-V (page- and block-level citation
precision and recall), DocAttriBench (box F1), MCite-RL (IoU), BoundingDocs (answer boxes per word). MemoryOS does
not predict boxes; it maps a cited passage onto the original. FinRAGBench-V's page- and block-level precision and
recall are adopted as the headline, counted over the text a region covers rather than its pixels, because its
authors show that an area measure such as IoU is inflated by blank space.

## What a run does

1. **Who and what.** The 120 frozen questions of the RAG benchmark (`tools/rag-benchmark/corpus/questions.jsonl`)
   are asked on the Search page as the benchmark's `exec` account, which reads exactly the 61 benchmark documents
   (60 PDF, one Word file). Search only: no Chat answer and no model call beyond the search's own embedding.
2. **Opening.** For each question, each of the first 5 results is opened by its title, as a person opens it (the
   dialog with the original and the citation rail). Each of the result's cited passages is then selected on the
   rail in turn.
3. **Reading what the reader shows.** For the selected citation the harness reads, from the page:
   - the rail's placement label (`RAIL_LABELS` in `score.ts`, checked against the rail's source and the English
     catalog by `score.test.ts`): _Đã đánh dấu_ is `exact`; _Gần đúng_ `approximate` (placed with no record of where,
     or not verbatim: on a PDF, a passage found in its page's text; in a text original, a passage found only by its
     two ends, a passage that occurs more than once found under its heading, or a passage not found whose heading
     alone was marked; the rail says all of them alike, so only the format tells PDF from text apart); _Chưa định vị được từ_ `unmatched` (the region drawn, none of the question's words
     located in it); _Chỉ khoanh đoạn_ `outlined` (the region drawn, the citation holds none of the question);
     _Không tìm thấy_ and _Không có lớp văn bản_ `none`. The harness waits while the label says _Đang tìm…_ or
     _Chưa xem_ (not viewed yet); one still saying so after 20 seconds is `none`. The words are kept as `railLabel`;
   - on a PDF, after the cited pages are drawn, two sets of rectangles as fractions of their displayed page
     (`pdfRegionsIn` in `reader-dom.ts`). _Drawn_ is what a person sees of the citation: its regions filled (no
     `data-variant`) or outlined (`outline`, none of the question located in them), the sentences lit for the
     question (`pdf-citation-focus`) and the question's marks (`pdf-citation-mark`, which can lie past a lit
     sentence's end when a match runs across it). _Placed_ is every element whose `data-slot` ends in `citation-box`, whatever
     its variant: where the reader put the citation, from its recorded box or from its page's text. A `hidden`
     region is placed and drawn nowhere: it is an unseen placeholder while its page's text is being read or, that text
     read, while the OCR lines it waits for are still on their way, or a region
     holding none of the question while the question was located elsewhere in the citation (in this region's page
     text, or in another region of the citation, its page text or its OCR lines), whose sentences or lines are lit
     instead. The scores use _drawn_; the
     rows keep _placed_ as `placedPages`;
   - on a text original (Word, Markdown, text), the character ranges painted with any of the reader's citation
     highlights (`memoryos-citation`, `-passage`, `-term`, `-word`, `-outline`) in the text the dialog shows beside
     its header and rail.
4. **Where the passage really is.** The passage is the matched chunk's stored text without the `Title:` and
   `Section:` lines, the text the reader is given. The original's words come from the same bytes the reader
   displays: a PDF read by pdf.js in Node, its text items taken through each page's displayed viewport (so a page
   turned by `/Rotate` is in the frame the reader draws its framed boxes in), each word placed at the centre of its
   whole extent along its item's own direction of writing (the item's baseline from its full transform, or, for a
   vertical font, down its glyphs), the item's advance shared among its characters by their widths as the reader's
   `measure-text.ts` measures them in the browser; a word split across two items spans both, and a lit sentence
   covers exactly its own words. A word whose item's matrix gives no direction is not placed, left out of its
   citation's precision and recall and counted as `unplacedWords`, rather than guessed. A text original's words come
   from the dialog's text. The passage's place is the window a quarter longer
   than the passage, over the original's words in reading order across pages, that holds most of the passage's
   words as a multiset, each word weighted by how few pages hold it (`ln(1 + pages / pages holding it)`; a word the
   text never holds weighs as a word on every page). Numbers keep their separators, so `122.292.000` is one word. The
   passage is found when the window holds at least 60% of the passage's weight; its words are the window's words the
   passage holds, the window trimmed of words at its ends the passage does not need. This is independent of the
   reader's locator, so a change to the locator cannot move its own yardstick.
5. **Scores per citation**, over citations whose passage was found:
   - _page accuracy_: something is drawn on a page that holds the passage's words (nothing drawn counts as wrong);
   - _precision_: of the words inside the drawn rectangles (a PDF word counts when its centre is inside, as the
     reader's own marking decides), the share that are the passage's; only when something with words was drawn;
   - _recall_: of the passage's words, the share inside the drawn regions; nothing drawn counts 0.

A summary gives, per format and overall, the citations and distinct passages (document id and ordinal), the share
`exact`, `approximate`, `unmatched`, `outlined`, `none`, the share with something drawn (over the citations whose
drawing is read: not a picture's, a workbook's or a passages-only file's), and, over citations with a found passage,
the mean page accuracy, precision and recall with their counts. Citations into a scanned page, a picture or a workbook are
left out of those three even when the passage's words are found elsewhere in the original: the page they cite has
no text to measure the drawing against.

## Formats

| Format                     | Meaning                                                                                                                                                            |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pdf-text`                 | A PDF citation whose first recorded page has a text layer in pdf.js                                                                                                |
| `pdf-scan`                 | A PDF citation whose first recorded page has no text layer: only the rail's shares and the drawn share are measured, even when its words are found on another page |
| `pdf-no-page`              | A PDF citation whose provenance records no page (a Tika fallback), wherever its words are found                                                                    |
| `docx`, `markdown`, `text` | Text originals, located by the reader in their rendered text                                                                                                       |
| `image`, `xlsx-csv`        | Pictures and workbooks: the rail's shares only                                                                                                                     |
| `download-only`            | A file Search opens in its passages (a legacy Word file, a presentation): the rail's shares only                                                                   |

The benchmark corpus holds PDFs and one Word file only. Pictures, Markdown, text and workbooks never reach `exec`'s
Search, so their rows are absent; their locator is covered by the fixture test
`web/src/features/chat/sources/citation-locating.test.tsx`.

## Reading the numbers

- A table row's provenance is its whole table's box, so the region of a row citation is the table and its
  precision is low by construction.
- In a text original that holds the question, the reader paints the sentences holding it, not the whole passage, so
  recall there is the share of the passage those sentences cover.
- A passage is not found in a PDF's text when the page has no text layer, when its text layer is in a legacy
  Vietnamese font encoding pdf.js reads as other characters, when the chunk came from OCR and differs from the text
  layer, or when a table's text runs column by column so a row's words are not near each other. Such citations count
  in the rail's shares and the drawn share but not in page accuracy, precision or recall; the summary's `withTruth`
  says how many remain.
- A result's passages and the Search ranking come from the running API: compare runs on the same corpus fingerprint
  and chunk convention (the `.json` names the build), and read a difference of a few citations as ranking noise.
- A release can replace the API mid-run and rebuild every Document's chunks.
  Note the API, worker and web images (and their start times) and the Documents' `chunk_convention` before and after
  a run; a run during which they changed is run again from the start. One exception: a deploy mid-run whose changes
  neither place nor rank a citation (read its commits) and during which no Document changed (none has a newer
  `updated_at` than the run's start, the chunk convention is the same) keeps the run, and the `.json` records the
  deploy, its commits and why it was kept. A result that fails (an error page, a page that did not draw in time) is
  opened once more; one that fails twice is listed in the `.json`'s `errors`.

## The derived "before" estimate

The reindex of the 21 PaddleOCR-VL PDFs happened before a full run could be kept, so the "before" of that change is
also given as an estimate derived from the run after it (`citation-locating-2026-11-30-before-derived.json`): every
citation into one of those documents counts as the reader showed such a citation before (rail `none`, nothing
drawn, page wrong and recall 0 when its passage has a truth, no precision), and every other citation as measured.
It rests on those passages having recorded a page without a box, and ignores that the reindex may have changed their
chunks and the ranking. It is our own reconstruction, not a measurement; no reference does it. The documents and
the rule are in `derive-before.ts`, which writes the estimate:
`node tests/citation-bench/derive-before.ts <after run without extension> <estimate .json>`. A scoring change that needs
no new run recomputes a run's summary from its rows with `node tests/citation-bench/summarize.ts <run without
extension>`. The committed summaries stay as measured: the after-reindex `.json` and the derived estimate were
written by `summarize.ts`, `derive-before.ts` and `score.ts` as of commit 05340fc1 (the rail's three statuses,
scan rows out of the text measures, every row in the drawn share). Today's `summarize` adds the `unmatched` and
`outlined` shares and the `unplacedWords` count and leaves rail-only rows out of the drawn share, so it does not
reproduce those files byte for byte; on their rows (no `unmatched`, `outlined`, rail-only or unplaced row) it gives
the same numbers.

## Running it

From `web/`, against a running MemoryOS whose Keycloak session for the benchmark account is in a Playwright storage
state. Sign the account in without a browser: copy `tests/citation-bench/keycloak-session.py` to the deployment's
application host and run it there with `MEMORYOS_BENCH_KEYCLOAK_ORIGIN` set to that deployment's Keycloak origin;
the realm's bootstrap administrator impersonates the account (no password changes, and it is sent only to that
HTTPS origin); `<subject>` is the account's Keycloak user id (the subject in `external_identity_bindings` of the
`Benchmark - Điều hành` Group's member). Bring the printed state to the machine that runs the benchmark, readable
by you only, and delete it after the run.

A run reads the deployment it is pointed at and changes nothing there, but it is only comparable when nothing
else changes under it: before and after, check that the API, worker and web run the images
`/apps/memoryos/deployments/current.env` names and that no Document is being indexed or re-extracted; record the
image digests and start and end times in the run's `.json`, and do not deploy during the run.

```bash
MEMORYOS_BENCH_KEYCLOAK_ORIGIN=https://<keycloak host> \
python3 keycloak-session.py <subject> > state.json   # on the application host
MEMORYOS_BENCH_ORIGIN=https://<application host> MEMORYOS_BENCH_STATE=state.json \
MEMORYOS_BENCH_OUT=../tools/rag-benchmark/results/citation-locating-<label> \
MEMORYOS_BENCH_LABEL="<what this run is>" MEMORYOS_BENCH_BUILD="<web and api builds>" \
pnpm bench:citations
```

`MEMORYOS_BENCH_ORIGIN` (the deployment under test; no default) and `MEMORYOS_BENCH_STATE` are required.
`MEMORYOS_BENCH_TOP` (results per question, 5),
`MEMORYOS_BENCH_ONLY` (question ids, comma separated), `MEMORYOS_BENCH_CACHE` (where originals are kept between
runs) and `MEMORYOS_BENCH_CHROMIUM` (a Chromium to launch) are optional. A run cut short is finished with
`MEMORYOS_BENCH_RESUME=1`: the questions already in the results file are kept and not asked again. A full run takes
one to two hours and downloads the 61 originals (about 430 MB) once. `pnpm bench:citations score` runs the scoring's
own tests alone, without a server.
