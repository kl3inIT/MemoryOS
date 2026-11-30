# Search passage ranking: plan

Design: [design.md](design.md). Verification: [verification.md](verification.md).

1. Chunk convention v5: a table on a page reads its rows into passages up to the token bound, citing `tableRow` and
   `tableRowEnd`; a table passage carries the table's located lines. `StructuredDocumentChunker`, `DocumentChunk`.
   Done.
2. PaddleOCR-VL: a spotted line belongs to a table block too; `lines=spotting-v2`. `PaddleOcrVlDocument`,
   `PaddleOcrVlProperties`. Done.
3. OpenSearch: `body` mapped in a new index and written where mapped; the lexical clause on `body` with the title at
   0.1 and 0.2; an index without `body` keeps the old clause. `OpenSearchIndexService`. Done.
4. Search section `matchingContent`; `openapi.yml` and the web client. Done; `openapi.yml` was edited by hand because
   `OpenApiContractTest` needs Docker, which this machine lacks, so CI is its check.
5. Web: badge, snippet and heading from `matchingContent`. Done. A faint scan region was built and dropped when
   rebasing on [highlight-legend](../highlight-legend/design.md), whose light mark already draws a region that holds
   none of the question.
6. Specs, test matrices, runbook and roadmap. Done.
7. Staging, after merge: the v5 rebuild completes (`search.generation.rebuild_started`, then the switch); reindex the
   three financial statements so their tables gain lines; search *Báo cáo tài chính* and *Nguyên giá*; rerun the
   MEM-230 baseline and compare. Open.
8. Combined with #980 in one pull request: the body phrase at boost 1 instead of 1.5; every folded field halved for a
   question with a Vietnamese diacritic; no `minimum_should_match`; floor 0.72 with V204; the question marked in every
   reader, the `title` match kind (*Khớp tiêu đề*) read from `matchingContent`, the sentences-by-meaning API and
   `/search?doc=&q=`; a scanned table's lines kept to the rows its passage holds (`passageRows`). Done.
