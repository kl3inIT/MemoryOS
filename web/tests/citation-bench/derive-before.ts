/*
 * The derived "before the reindex" estimate (METHOD.md, "The derived before estimate"), from the run after it:
 * `node tests/citation-bench/derive-before.ts <after run without extension> <estimate .json>`.
 * Every citation into one of the 21 reindexed PaddleOCR-VL PDFs counts as such a citation showed before; every other
 * citation is kept as measured. Our own reconstruction, not a measurement.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { summaryOf, type Row } from "./score.ts";

/** The 21 PaddleOCR-VL PDFs of the reindex list, whose every passage recorded a page without a box before it. */
const REINDEXED = [
  "e52cf12a-5779-4180-b09e-a986bad76748", // hax-bb-nq-dhdcd-2025.pdf
  "0f43da53-43cf-4951-ba30-b0afc6695982", // hax-bb-nq-dhdcd-2026.pdf
  "c9f31c58-b1ee-487b-9067-d99b7696e7e3", // hax-bcqt-6t-2026.pdf
  "939aa7a0-8201-4364-9d8e-46109de19795", // hax-bcqt-nam-2025.pdf
  "78987609-7757-4029-a747-13adde96d5b3", // hax-bctc-hn-kiemtoan-2025.pdf
  "b8a0883b-45d1-4d89-92ab-509face3eaf3", // hax-bctc-hn-q4-2025.pdf
  "a027b255-6cee-4e0e-a9db-07cd0c2d152d", // hax-bctn-2024.pdf
  "956889f2-fd7a-4e6e-863e-099ff024e80c", // hax-bctn-2025.pdf
  "e646baeb-ce56-4980-baa8-028bbf7ee89b", // hax-nq-mien-nhiem-ptgd-2025.pdf
  "beffc317-fe3a-4cd8-b9eb-d85affdd0c1f", // hax-nq-tai-bo-nhiem-tgd-2026.pdf
  "f8e07ad8-34d3-43aa-8060-521687d096e0", // hax-tb-nhansu-2025-03.pdf
  "36715c38-2152-47cf-b8f6-31f9bf87368a", // svc-bb-dhdcd-2024.pdf
  "6304c092-7c1a-462d-8feb-ae36cf6e88b5", // svc-bb-nq-dhdcd-2025.pdf
  "f4833901-dcc9-4dcc-9056-e2804453f74b", // svc-bb-nq-dhdcd-2026.pdf
  "d710f66c-eb8b-4984-b8b6-c9bff165001f", // svc-bcqt-6t-2024.pdf
  "4e23df41-9883-40d8-80ae-9f0d47931632", // svc-bctc-hn-soatxet-h1-2025.pdf
  "2b80b95a-9ce4-480b-beb6-a2d7a59adc68", // svc-nq-dhdcd-2024.pdf
  "f5ddf8cd-2487-4fa1-bb88-603c3ad8aaa4", // svc-tb-nhansu-2024-09.pdf
  "ae361ae3-b897-40bb-ba16-c6e25d3ca256", // svc-tb-nhansu-2025-05-21.pdf
  "008bb442-e1a3-4022-a313-97f580a9af44", // svc-tb-nhansu-2026-07.pdf
  "3b7c9193-5633-4fc3-992d-ae5685ca7494", // svc-tunhiem-hdqt-2024-09.pdf
];

/** A citation into a reindexed PDF as the reader showed it before: rail none, nothing drawn, nothing covered. */
function asBefore(row: Row): Row {
  if (!REINDEXED.includes(row.documentId) || !row.format.startsWith("pdf")) return row;
  const before: Row = { ...row };
  delete before.precision;
  return {
    ...before,
    confidence: "none",
    drawnPages: [],
    ...(row.truth === "found" ? { pageCorrect: false, recall: 0 } : {}),
  };
}

const [after, estimate] = process.argv.slice(2);
if (!after || !estimate)
  throw new Error("Usage: derive-before.ts <after run without extension> <estimate .json>");
const rows = readFileSync(`${after}.jsonl`, "utf8")
  .split("\n")
  .filter(Boolean)
  .map((line) => JSON.parse(line) as Row);
const derived = rows.map(asBefore);
writeFileSync(
  estimate,
  JSON.stringify(
    {
      label: "Before the reindex, derived: an estimate, not a measurement",
      derivedFrom: `${after.split("/").at(-1)}.jsonl`,
      script: "web/tests/citation-bench/derive-before.ts",
      rule: "Every citation into one of the 21 PaddleOCR-VL PDFs of the reindex list (reindexed) counts as it was before the reindex: rail none, nothing drawn, page wrong and recall 0 when its passage has a truth, no precision. Every other citation is kept as measured. The rule rests on those documents' passages having recorded page_no without bbox before the reindex (the task's SQL of 2026-11-30, and the 2026-11-29 probe for svc-bb-nq-dhdcd-2025, hax-bb-nq-dhdcd-2025 and hax-bb-nq-dhdcd-2026). It is our own reconstruction; no reference does this. It ignores that the reindex may also have changed those documents' chunks and so the Search ranking.",
      reindexed: REINDEXED,
      reindexedCitations: rows.filter((row) => REINDEXED.includes(row.documentId)).length,
      ...summaryOf(derived),
    },
    null,
    2,
  ) + "\n",
);
