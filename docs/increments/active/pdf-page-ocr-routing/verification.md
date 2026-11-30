# Verification: a PDF's scanned pages alone go to OCR

[Design](design.md) · [Plan](plan.md)

## Unit tests

P was reverted after the measurement, so this pull request changes no code and its tests went with it. While it
stood, `JAVA_TOOL_OPTIONS=-Djava.io.tmpdir=$TMPDIR ./gradlew :memoryos-sources:test --tests
'io.memoryos.ingestion.extraction.*'` passed with 206 tests, 0 failed, 4 skipped, on the branch merged with `main` at
`45f6aa6c` (commit `07e8b0a9`; the worker's `/tmp` is private, so Mockito's agent and JUnit's temporary directories
needed another one). The cases, kept in the branch history:

- `ScannedPagesTest`: Docling's blocks on the text pages' own PDF and the OCR's on the scanned pages' own PDF go back
  to pages 1 to 5 in order and are numbered again, the OCR lines follow their blocks to pages 4 and 2; a Docling
  block over two text pages keeps both, a block without a page follows the one before it; each page's size is
  Docling's for a text page and the admission pass's for a scan; a copied page keeps the MediaBox and `/Rotate` it
  inherited from its page tree.
- `PaddleOcrVlRoutingTest`: a text page and a scanned page send Docling a one-page PDF without OCR and PaddleOCR-VL a
  one-page PDF (layout, then spotting), record `parser=docling`, `ocr_parser=paddleocr-vl`, `ocr_pages=2`, and put the
  scan's blocks and lines on page 2 with its own size; a scanned cover comes before the text page Docling read as
  its page 1; a blank thin page leaves the text layer alone without `ocr_parser`; a Docling failure stands and
  PaddleOCR-VL is not called; a Chat attachment writes both pages' PDFs beside its spool, sends Docling the text
  page alone and removes both.

## Staging measurement (retrieval only)

Owner's decision of 2026-11-29: retrieval measures only, no grounded Chat run. Every staging step ran as root on zm
under `flock /home/dat/.memoryos-bench.lock`, with Deploy staging disabled while a test build ran and enabled before
the lock was released. Scripts and logs: `/home/dat/.bench976/` on zm (`measure.sh`, `abort.sh`, `measure2.sh`,
`status`, `out/`); the bench tree is `/apps/memoryos/promptfoo/bench-976`, whose corpus, client and promptfoo files
are byte-identical to `tools/rag-benchmark` at this branch (SHA-256 compared).

| Time (UTC) | Step |
| --- | --- |
| 2026-11-30 00:08 | Lock acquired after #966 and the ranking probe; release on staging `45f6aa6c` (it moved from `2384b420` at 20:45 the day before, with chunk convention v5), so P was rebuilt from `45f6aa6c` plus this branch (`888eef5c`) |
| 00:15 | `release-as-held`: retrieval on the release as staging held it (eval `eval-45w-2026-11-30T00:15:39`, 97 rows) |
| 00:18–00:38 | P's first build (Docling given the whole PDF) read the 22 again; no document finished in 20 minutes, the run was stopped (see the design) |
| 00:38–01:27 | Docling restarted to drop the stopped build's queued tasks, release switched back, the 22 read again by the release (41 minutes) |
| 01:33 | `release-reread`: retrieval on the freshly read release (eval `eval-yvZ-2026-11-30T01:33:45`) |
| 01:37–02:52 | P with Docling given the text pages alone (`07e8b0a9`, images `probe976q-45f6aa6c`) read the 22: 18 indexed; the 2024 and 2025 Savico and 2025 Haxaco annual reports failed `SOURCE_EXTRACTION_INTERNAL` after Docling was killed for memory (5 memory-cgroup kills, 01:48–01:52), the 2024 Haxaco report `SOURCE_EXTRACTION_WRITE_LIMIT`; each tried twice and kept its release reading. The readiness wait for the four was stopped by hand once the 18 were searchable |
| 02:52 | `pages`: retrieval on P (eval `eval-Wa1-2026-11-30T02:52:38`) |
| 02:53–03:42 | Release switched back, the 22 read again by it (all 22 indexed by PaddleOCR-VL) |
| 03:42 | `release-after`: retrieval (eval `eval-1CB-2026-11-30T03:42:39`) |
| 03:45 | Deploy staging enabled, lock released; the `probe976*` images and the probe env file removed afterwards |

### Re-reading noise: release against itself

`release-reread` minus `release-as-held`, the same build before and after the 22 were read again, paired by question (95%
bootstrap, 10,000 resamples, seed 230):

| Metric | All 97 questions | 55 questions with evidence in the 22 |
| --- | --- | --- |
| Recall@10 | −0.8 [−3.4, 2.1] | −3.2 [−6.8, −0.5] |
| nDCG@10 | −1.7 [−3.8, 0.1] | −3.0 [−5.9, −0.6] |
| MRR@10 | −2.1 [−5.0, 0.4] | −3.2 [−7.8, 0.5] |
| Passage recall@10 | 0.2 [−1.8, 2.9] | −1.5 [−3.9, 0.0] |
| Tempting first | 0.0 [0.0, 0.0] (25) | 0.0 [0.0, 0.0] (12) |
| Extraction coverage | 0.0 [0.0, 0.0] | 0.0 [0.0, 0.0] |

Reading the 22 again with the release moved ranking on the affected questions by about 3 points, beyond its own
interval, while every evidence quote stayed found (98 of 108 in both). Before it they had last been read between
2026-10-05 and 2026-11-29, some by earlier builds, so the shift mixes PaddleOCR-VL reading a page differently with
those builds' differences. Either way a P-minus-release difference of that size is not evidence for P: P is paired
with `release-after`, the release reading the 22 after P on the same day.

`release-after` minus `release-reread`, the release reading the 22 twice on the same day: recall@10 +1.0 [0.0, 2.6],
nDCG@10 +1.7 [0.1, 3.5], MRR@10 +2.4 [0.0, 5.1], passage recall@10 +0.2 [−1.3, 1.8] on all 97; +1.8 [0.0, 4.5],
+2.8 [−0.1, 6.0], +3.9 [−0.0, 8.7], +1.3 [0.0, 3.5] on the 55.

### Page routing against the release

The table is in the [design](design.md#result). Commands, on zm in `/home/dat/.bench976`, where the exports are
`out/release1.json` (as held), `out/release2.json` (read again), `out/q.json` (page routing) and `out/release3.json`
(read again after it):

```
python3 -I ana/analyze.py /apps/memoryos/promptfoo/bench-976 docs.txt out/q.json --against out/release3.json
python3 -I ana/analyze.py /apps/memoryos/promptfoo/bench-976 docs.txt out/q.json --against out/release2.json
python3 -I ana/figures.py /apps/memoryos/promptfoo/bench-976 ana/docs18.txt ana/density.txt out/release1.json out/release2.json out/q.json out/release3.json
```

`analyze.py` pairs two exports with `summary.py`'s bootstrap on all questions and on the 55 with evidence in the 22,
and counts the evidence quotes of the 22 found in each run's indexed text; `figures.py` counts each evidence figure
of four digits or more found, digits in order, in the indexed text of its document, split by whether its page is a
text page. On the 18 documents P read: 60 of 60 figures on text pages and 66 of 66 on thin pages, in all four runs.
On the 40 questions with evidence in those 18, P minus `release-after`: recall@10 −1.2 [−6.2, 3.8],
nDCG@10 −5.2 [−11.0, 0.1], MRR@10 −8.0 [−16.8, 0.0], passage recall@10 −6.2 [−15.8, 2.2].

The per-row results are in `tools/rag-benchmark/results/retrieval-976-*.jsonl` (made by `export_rows.py`, listed in
`results/runs.json`). `report/build_workbook.py` lists the four runs and two paired differences; rebuilt from the
committed rows it gives the same means and intervals (page routing minus `release-after`: nDCG@10 −3.09 [−6.01,
−0.35], MRR@10 −4.86 [−9.40, −0.67]). Without the four names in its run lists it stops with `KeyError` on
`runs.json`'s new entries. The corpus was measured with PDFBox 3.0.8 `PDFTextStripper` page by page (`Density.java` over
the 60 PDFs downloaded from the manifest's URLs, SHA-256 checked); its per-page counts are `ana/density.txt` on zm.
