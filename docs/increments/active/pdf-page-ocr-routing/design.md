# PDF routing by page: measured, not adopted

[Plan](plan.md) · [Verification](verification.md) · [#976](https://github.com/kl3inIT/MemoryOS/issues/976)

## Problem

With an OCR reader configured, `PdfLayout` counts the text layer page by page and stops at the first page under
100 non-whitespace characters; one such page sends the whole PDF to the OCR reader
([MEM-192](../../completed/mem-192-ocr-gpu/design.md)). The 100 is the MEM-191 threshold that refuses a thin Tika
result; using it to route a whole document was never decided or measured. A text report with one signed cover or one
scanned appendix is read by OCR end to end, so the text layer's exact figures can be replaced by OCR's reading of the
rendered page, which can misread digits (the [Docling fallback alert](../docling-fallback-alert/design.md#text-pdfs-stay-with-docling-measured-2026-10-01)
measurement found 6 wrong numbers in 659).

## The benchmark corpus (counted 2026-11-29)

The 60 PDFs of the [RAG benchmark](../../../../tools/rag-benchmark/METHOD.md) were downloaded from their publishers
(SHA-256 checked against `corpus/manifest.json`) and their text layer measured with PDFBox 3.0.8's `PDFTextStripper`
page by page, as `PdfLayout` does: 12 have every page at or above 100 characters, 26 every page below, and **22 have
both**, so the release sends all 22 to OCR whole. Twelve of them are text documents in the manifest (every page has a
text layer; the thin pages are covers, signature and blank pages): six quarterly statements, both annual reports, two
Haxaco annual reports, the 2025 governance report and a personnel notice. 58 of the 120 questions have evidence in the
22, 69 quotes on pages above the threshold (read by OCR today, by the text layer with page routing) and 45 on thin
pages (read by OCR either way).

| PDF | Manifest layer | Pages | Thin pages | Mean characters a page | MinerU `auto` | Evidence quotes on text / thin pages |
| --- | --- | --- | --- | --- | --- | --- |
| `hax-bb-nq-dhdcd-2026` | scanned | 83 | 82 | 15 | ocr | 0 / 0 |
| `hax-bctn-2024` | text | 64 | 20 | 1195 | txt | 0 / 0 |
| `hax-bctn-2025` | text | 66 | 20 | 1303 | txt | 1 / 0 |
| `svc-bb-nq-dhdcd-2026` | mixed | 17 | 13 | 294 | txt | 0 / 10 |
| `svc-bcqt-nam-2024` | mixed | 32 | 13 | 486 | txt | 1 / 0 |
| `svc-bcqt-nam-2025` | text | 39 | 2 | 874 | txt | 0 / 0 |
| `svc-bctc-hn-q1-2025` | text | 34 | 4 | 1582 | txt | 5 / 0 |
| `svc-bctc-hn-q1-2026` | text | 28 | 1 | 1844 | txt | 4 / 0 |
| `svc-bctc-hn-q2-2025` | text | 33 | 1 | 1665 | txt | 0 / 0 |
| `svc-bctc-hn-q2-2026` | text | 31 | 1 | 1777 | txt | 11 / 0 |
| `svc-bctc-hn-q3-2025` | text | 36 | 1 | 1598 | txt | 5 / 0 |
| `svc-bctc-hn-q4-2025` | text | 33 | 1 | 1673 | txt | 0 / 0 |
| `svc-bctc-hn-soatxet-h1-2025` | scanned | 67 | 65 | 25 | ocr | 0 / 2 |
| `svc-bctc-hn-soatxet-h1-2026` | scanned | 76 | 72 | 54 | txt | 0 / 4 |
| `svc-bctn-2024` | text | 67 | 10 | 2506 | txt | 11 / 0 |
| `svc-bctn-2025` | text | 71 | 10 | 2659 | txt | 14 / 0 |
| `svc-nq-gdlq-2026` | mixed | 4 | 2 | 432 | txt | 3 / 7 |
| `svc-tb-nhansu-2024-07` | text | 11 | 5 | 1085 | txt | 0 / 3 |
| `svc-tb-nhansu-2025-05-21` | mixed | 14 | 10 | 313 | txt | 2 / 2 |
| `svc-tb-nhansu-2026-07` | mixed | 13 | 6 | 593 | txt | 8 / 9 |
| `svc-tb-nhansu-ktt-2025-03` | mixed | 8 | 4 | 444 | txt | 0 / 8 |
| `svc-tunhiem-hdqt-2024-09` | mixed | 3 | 2 | 197 | txt | 4 / 0 |

"MinerU `auto`" applies MinerU's document rule (below) to the mean over all pages; MinerU itself samples up to ten
pages at random, so a borderline document such as `svc-bctc-hn-soatxet-h1-2026` (54) can go either way.

## References

| Reference | What it does with a PDF that has text pages and scanned pages | Code read |
| --- | --- | --- |
| Docling | Per page: OCR runs only on the layout regions that no PDF text cell covers (`OcrMode.DEFAULT` = `PDF_AWARE_LAYOUT_REGIONS`); full-page OCR only when forced or when the page's text layer is broken | `docling/models/base_ocr_model.py:253-287`, `docling/datamodel/pipeline_options.py:108-123` at `01f7db40` |
| MinerU 2.7.6 (`auto`) | Per document: up to ten random pages are sampled; under 50 non-whitespace characters a page on average, garbled characters, or images covering 80% of the pages make the document `ocr`, otherwise `txt`. In `txt` mode a text span the text layer does not fill is cropped and OCR'd, so a scanned page of a text document is still read | `mineru/utils/pdf_classify.py:17-53,179-205`, `mineru/utils/span_pre_proc.py:185-209` at `mineru-2.7.6-released` |
| LightRAG | Leaves it to the parser: MinerU with `local_parse_method: "auto"`, or Docling with `force_ocr` defaulting to true (every page OCR'd, text layer ignored) | `lightrag/api/lightrag_server.py:572-573,3022` at `f8fcac3b` |
| Onyx | No OCR | |

## Options

| Option | Rule | Reference |
| --- | --- | --- |
| R, release | Any page under 100 characters sends the whole PDF to OCR | None for the rule; LightRAG's Docling default (force OCR) treats every PDF this way |
| P, page routing | Pages under 100 characters go to the OCR reader as a PDF of their own and the other pages to Docling, without OCR, as a PDF of their own; each reader's blocks go back to their pages | Docling's per-page OCR of what the text layer does not cover; MinerU's `txt` mode, which OCRs only the spans without characters |

P's first build gave Docling the whole document and dropped what it read on the thin pages. Docling reads about 25 s
a page on staging's 4 CPUs (the [Docling fallback alert](../docling-fallback-alert/design.md#text-pdfs-stay-with-docling-measured-2026-10-01)
measurement), so that cost the scanned pages too: 830 pages for the 22 instead of 485, one Docling worker taking
them in turn, and a request queued behind two long reports would have passed the worker's 60-minute deadline. The
run was stopped after 20 minutes, before any document finished, and the measured P sends Docling only the text
pages (commit `07e8b0a9`). Docling's layout and table models read each page on its own, so this changes the cost
and not what a text page yields.

MinerU's document rule is not a third measured option: on a `txt` document it OCRs what the text layer lacks, which
is P, and on an `ocr` document it reads everything by OCR, which is R. On this corpus it would pick P for 20 of the
22 and R for two scan-heavy documents (82 of 83 and 65 of 67 pages thin), with the reviewed 2026 half-year statement
(72 of 76 thin, mean 54) on either side by its sample; on those three P and R differ only on the one to four text
pages. A document-average rule without MinerU's span OCR (text layer only below the
average) is not what MinerU does and would drop the scanned pages of a text report, so it is not an option either.

## Measurement

Retrieval only, as the owner decided on 2026-11-29 (no grounded Chat run): `tools/rag-benchmark` retrieval config,
97 questions asked as `exec` without the rewrite, recall@10, nDCG@10, MRR@10, passage recall@10, tempting first and
extraction coverage, paired by question with 95% bootstrap intervals (10,000 resamples, seed 230, METHOD.md section 8).
Only the 22 documents change between R and P, so only they are read again. P is built from the release commit with
this change applied, so the pair differs only by the option. The release reads the 22 again before P and again after
it, both measured on the same day; the reading after P is its pair, and the two release readings give the noise of
reading again.

## Result

Measured on staging on 2026-11-30 with the release `45f6aa6c` and P built from it (commit `07e8b0a9`); the runs, eval
ids and times are in the [verification](verification.md#staging-measurement-retrieval-only). Means over the 97
retrieval questions, in percent:

| Run | Recall@10 | nDCG@10 | MRR@10 | Passage recall@10 | Tempting first (25) | Extraction coverage |
| --- | --- | --- | --- | --- | --- | --- |
| Release as staging held it | 83.9 | 62.0 | 59.6 | 56.2 | 4.0 | 91.1 |
| Release, the 22 read again (before P) | 83.2 | 60.2 | 57.6 | 56.3 | 4.0 | 91.1 |
| P, page routing | 83.7 | 58.8 | 55.0 | 54.0 | 4.0 | 91.1 |
| Release, the 22 read again (after P) | 84.2 | 61.9 | 59.9 | 56.6 | 4.0 | 91.1 |

P minus the release, paired by question, 95% bootstrap interval (10,000 resamples, seed 230), in points:

| Metric | Against the reading after P, all 97 | Same, 55 questions with evidence in the 22 | Against the reading before P, all 97 |
| --- | --- | --- | --- |
| Recall@10 | −0.5 [−2.6, 1.5] | −0.9 [−4.5, 2.7] | 0.5 [−1.5, 2.6] |
| nDCG@10 | −3.1 [−6.0, −0.4] | −4.4 [−8.9, −0.4] | −1.4 [−3.5, 0.7] |
| MRR@10 | −4.9 [−9.4, −0.7] | −6.7 [−13.4, −0.8] | −2.5 [−5.7, 0.5] |
| Passage recall@10 | −2.5 [−6.5, 0.9] | −4.5 [−11.5, 1.6] | −2.3 [−6.3, 1.0] |
| Tempting first | 0.0 [0.0, 0.0] | 0.0 [0.0, 0.0] | 0.0 [0.0, 0.0] |
| Extraction coverage | 0.0 [0.0, 0.0] | 0.0 [0.0, 0.0] | 0.0 [0.0, 0.0] |

The release read twice moved by up to 2.4 points against itself (nDCG@10 +1.7 [0.1, 3.5], MRR@10 +2.4 [0.0, 5.1]
after minus before), so a difference of that size is the re-reading's noise. P is not better on any measure; against
the reading after it, it ranks the evidence lower beyond that noise, and against the reading before it no difference
is measured. Every evidence quote found in one run is found in the others (98 of the 108 in the 22), and every
evidence figure of four digits or more is found verbatim under both routings: 60 of 60 on text pages and 66 of 66
on thin pages of the 18 documents P read. The risk #976 names, OCR misreading a figure the text layer states
exactly, does not occur on this corpus's evidence.

P could not read four of the twelve text reports it would take from OCR. Staging's Docling, limited to 4 GiB, was
killed for memory while it read the 2024 and 2025 Savico annual reports and the 2025 Haxaco one (57, 61 and 46 text
pages; the kernel logged five `docling-serve` memory-cgroup kills between 01:48 and 01:52 UTC), and each lost its Docling task to the restart
(`SOURCE_EXTRACTION_INTERNAL`); the 2024 Haxaco report (44 text pages) failed with `SOURCE_EXTRACTION_WRITE_LIMIT`.
Each was tried twice. The release reads
all four by OCR. P's numbers above keep the release's reading of those four, so they measure P on the 18 it read.
Reading the 22 took 71 minutes with P against about 41 to 60 for the release, mostly Docling's CPU time.

## Decision

Keep the release's routing: a PDF with any page under 100 characters goes to the OCR reader whole. Page routing is
not better beyond noise on any retrieval measure, is worse on ranking against the same day's reading, finds no figure
the release misses, and would make documents fail on the Docling staging runs. The code of P is reverted in this
pull request (its commits stay in the branch history: `888eef5c`, `07e8b0a9`). The question can be opened again if a
corpus shows OCR misreading evidence the text layer holds, with Docling given the memory a 60-page report needs.
