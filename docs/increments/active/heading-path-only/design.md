# #966: a heading is the section of its chunks, not a chunk — design

Issue: [#966](https://github.com/kl3inIT/MemoryOS/issues/966). See the [plan](plan.md).

## Problem

`StructuredDocumentChunker` wrote every heading as a chunk of its own: the `Title:` line, the `Section:` line and the heading again, about 99 tokens and no fact. On staging about 3,271 of the benchmark corpus's 24,446 chunks (≈13%) were such chunks. BM25 normalises by length, so a heading-only chunk can rank high for a question that repeats the heading and take a top-10 slot from a passage that answers it. No design, ADR or increment chose this; it is left from the first chunker (MEM-46, one chunk per block), and `c237441d` kept headings standalone when it merged adjacent paragraphs.

## What the references do

Read 2026-11-29; the issue has the first four rows.

| Reference | Headings | Heading-only chunks | A heading with no body |
| --- | --- | --- | --- |
| Docling `HierarchicalChunker` (docling-core `3638cd7`, `docling_core/transforms/chunker/hierarchical_chunker.py:250-280`) | a heading updates `heading_by_level`; every later chunk carries the heading path as `meta.headings`; a heading pops the headings of its level and deeper (`keys_to_del = [k for k in sorted_keys if k >= level]`) | no | dropped by default; `always_emit_headings=True` (off by default) emits an empty-text chunk with only the heading path for a leaf no chunk covered (lines 256-271, 321-335) |
| Docling `HybridChunker` | merges small pieces under the same headings up to a token limit; `contextualize()` prepends the heading path | no; the RAG example also drops chunks under 40 characters | as `HierarchicalChunker` |
| Onyx `40eb240df` (`backend/onyx/indexing/chunker.py`) | only the document title is a prefix; sections fill one buffer up to the token limit | no | travels with the next text in the buffer |
| LightRAG `71ff75c` (`lightrag/chunker/paragraph_semantic.py:39-43, 1712-1745`) | `HeadingGlue`: "a section heading with no body of its own is glued forward into its first strictly-deeper child block (keeping the shallower parent heading)"; a bare chunk is "a heading-only orphan" (line 1781) to avoid | no | glued forward into a deeper child; before a sibling or a shallower heading it is "left for LevelMerge", which absorbs small blocks into same-level neighbours, so its text is kept |
| MemoryOS before | `Section:` path in every chunk, a heading flushes the paragraph buffer, **plus** a chunk per heading | yes, ≈13% | its own chunk |

## Decision

A heading is no longer a chunk. It enters the heading trail, which every later chunk carries in its `Section:` line and `headings`, as Docling carries `meta.headings`, and the text of the passage it heads (below). A heading still flushes the paragraph buffer, so a merged chunk never crosses a section (Docling's `HybridChunker` merges only under the same headings).

**The trail pops by level.** A heading removes the trail's headings of its level and deeper, as Docling does, instead of keeping as many entries as its level number. The positional rule kept the first of two level-2 headings under a document without a level-1 heading as the parent of the second; the trail is now all that carries a heading, so it has to be right.

**A heading with no body is glued forward** (LightRAG's `HeadingGlue`). A heading followed by another heading with no chunk between them stays in the trail as the parent of that heading:

- before a deeper heading this is what the trail already does;
- before a heading of the **same** level the second becomes the first one's child. LightRAG glues only into a strictly deeper child, but Docling reads every PDF section header at level 1: all 16 headings of `svc-bc-bks-2025.pdf` are level 1, so `III. Ý KIẾN VỀ TÌNH HÌNH HOẠT ĐỘNG CỦA CÔNG TY NĂM 2025` and its `1. Kết quả kinh doanh hợp nhất` are siblings, and the issue's premise that the following chunks already repeat `III.` holds only once it is glued. Dropping it, Docling's default, would take `III.`, `I.`, `II.` and `V.` out of the index altogether. The cost is where the levels are right and a section is really empty: `2.4 > 2.5` stands in the trail of `2.5`'s chunks, which keeps `2.4`'s words searchable but names a parent that is not one;
- before a **shallower** heading the bare one is closed and dropped, as Docling drops it; gluing it would make a deeper heading the parent of a shallower one, which LightRAG refuses too ("pulled backward … would invert the hierarchy"). An IMAGE between two headings is no body.

A trail of glued headings holds at most eight entries, the eight heading levels; the ninth replaces the last.

**The heading stays in the text of the passage it heads.** As first written, this change left a heading only in the `Section:` line, which `DocumentChunk.body()` drops (#984's `body` field) and a merged section keeps only for its first passage (#952), so a heading's words were neither in BM25's `body` nor in the text the model reads. Since 2026-11-30 the headings no body has followed yet open the next passage's own text, each once, in document order, as LightRAG and Haystack keep them; a table's first passage opens with them; headings with nothing after them close the document as a passage of their own (Haystack), which also covers a document of headings alone (a cover page, a picture with only a title) instead of failing with `SEARCH_INDEX_NO_TEXT`. The references and the details are in [search-ranking-consolidation](../search-ranking-consolidation/design.md#6-a-heading-in-the-passage-text).

Everything else is unchanged: the 768-token cl100k bound, the context line, table rows, provenance, located lines and the 10,000-chunk cap. `DocumentChunk.CONVENTION` moves to `structured-cl100k-768-v5` on this branch, and to `structured-cl100k-768-v6` once merged with #984, which took v5 for packed page tables ([search-ranking-consolidation](../search-ranking-consolidation/design.md)), so each environment rebuilds every Document's chunks from its stored extraction artifact (MEM-135), without OCR.

## Effect on `svc-bc-bks-2025.pdf`

Its stored staging artifact (`sha256 44094e35…`) chunks into 42 chunks under v4, the same 42 staging holds, and 26 under v5. All 16 headings were chunks of their own; every heading's text is still in a `Section:` line. Ordinals 19–30 before and the chunks covering the same blocks after are in the pull request.

## Citation locating

The regression test's Word and PDF fixtures lose their six heading chunks; every remaining passage is located as before (the five prose passages exactly, the three table rows read as labelled cells not at all). The exact share falls from 11/14 to 5/8 because the six headings were always located exactly. With the heading in its passage's text, a range of three passages holds the headings between them as the original does, so the Word section exact share rises from 0 to 1/6 and the PDF's from 0 to 1/4 (the sections still missed hold a table row); only an answer saved before its matching passage was recorded (#954) draws a range. The floors are the measured shares.

## Not in this change

The staging retrieval benchmark before and after (recall@10, nDCG@10, MRR@10, passage recall@10, paired 95% intervals, chunk counts) is a separate task; this change is not merged before it.
