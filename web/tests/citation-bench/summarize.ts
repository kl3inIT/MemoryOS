/*
 * Recomputes a run's summary from its rows, for a scoring change that needs no new run:
 * `node tests/citation-bench/summarize.ts ../tools/rag-benchmark/results/citation-locating-<date>-<label>`.
 * The `.json` keeps everything else it records (the run, the deployment it ran on, its errors).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { summaryOf, type Row } from "./score.ts";

const prefix = process.argv[2];
if (!prefix) throw new Error("Usage: summarize.ts <results file without extension>");
const rows = readFileSync(`${prefix}.jsonl`, "utf8")
  .split("\n")
  .filter(Boolean)
  .map((line) => JSON.parse(line) as Row);
const run = JSON.parse(readFileSync(`${prefix}.json`, "utf8")) as Record<string, unknown>;
writeFileSync(`${prefix}.json`, JSON.stringify({ ...run, ...summaryOf(rows) }, null, 2) + "\n");
