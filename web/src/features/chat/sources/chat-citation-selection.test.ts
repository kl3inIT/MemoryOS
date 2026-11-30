import { describe, expect, it } from "vitest";
import { readSourceLocation } from "@/features/documents/source-provenance";
import { citationReading, citationSelection, citedPassage } from "./chat-citation-selection";
import { sourceSchema } from "./chat-evidence";

// A 2-page text PDF whose whole text is the window of five passages Chat gave the model (ordinals 3–7); search
// matched passage 5. Each passage records the region of its own block.
const box = (page: number, top: number) =>
  JSON.stringify({
    page_no: page,
    bbox: { l: 72, t: top, r: 520, b: top - 40, coord_origin: "BOTTOMLEFT" },
  });
const window = [
  { ordinal: 3, provenanceJson: box(1, 760) },
  { ordinal: 4, provenanceJson: box(1, 600) },
  { ordinal: 5, provenanceJson: box(1, 440) },
  { ordinal: 6, provenanceJson: box(2, 760) },
  { ordinal: 7, provenanceJson: box(2, 600) },
];

function source(matchingOrdinal?: number) {
  return sourceSchema.parse({
    citationId: 1,
    documentId: "4f7f8a4e-8f43-4a8e-9b1f-0d6a1c2b3e4f",
    generation: "5a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
    fileId: null,
    fileLocation: null,
    web: null,
    title: "quy-che-cong-tac-phi.pdf",
    startOrdinal: 3,
    endOrdinal: 7,
    ...(matchingOrdinal === undefined ? {} : { matchingOrdinal }),
    provenance: window,
    mediaType: "application/pdf",
    sourceTypes: ["FILE"],
    providerUrl: null,
  });
}

function cited(matchingOrdinal?: number) {
  const match = citationSelection(source(matchingOrdinal)).matches[0]!;
  const drawn = readSourceLocation(match.provenance ?? []);
  return {
    range: [match.matchingOrdinal, match.matchingEndOrdinal],
    pages: drawn.pages,
    boxes: drawn.boxes.map((region) => `${region.page}:${region.top}`),
  };
}

describe("a Chat citation's original", () => {
  it("draws only the passage search matched, as Search does, not the window the model read", () => {
    const drawn = cited(5);
    console.info("Chat citation of window 3–7 matching 5 draws", JSON.stringify(drawn));
    expect(drawn).toEqual({ range: [5, 5], pages: [1], boxes: ["1:440"] });
  });

  it("spans the whole cited range for an answer saved before the match was recorded", () => {
    const drawn = cited();
    console.info("Saved citation of window 3–7 without a match draws", JSON.stringify(drawn));
    expect(drawn).toEqual({
      range: [3, 7],
      pages: [1, 2],
      boxes: ["1:760", "1:600", "1:440", "2:760", "2:600"],
    });
  });

  it("refuses a match outside the cited range", () => {
    expect(() => cited(8)).toThrow();
  });
});

describe("what a saved citation opens once the server has answered (#1005)", () => {
  const current = "6b2c3d4e-5f60-4b7c-9d8e-0f1a2b3c4d5e";

  it("draws nothing of a Document citation even when the server confirmed its text, without verified evidence (#1006)", () => {
    // A confirmed citation is served at the generation it was saved with.
    const saved = "5a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
    const opened = citationReading(source(5), "CITED", saved);
    expect(opened.generation).toBe(saved);
    expect(opened.matches).toEqual([]);
  });

  it("draws a conversation file's passage only when the server confirmed its text", () => {
    const file = sourceSchema.parse({
      citationId: 1,
      fileId: "7c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f",
      fileLocation: {
        offset: null,
        count: null,
        generation: "5a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
        ordinal: 4,
        fingerprint: "a".repeat(64),
      },
      title: "bao-cao.txt",
      documentId: null,
      generation: null,
      startOrdinal: 0,
      endOrdinal: 0,
      provenance: [],
      mediaType: "text/plain",
    });
    expect(citationReading(file, "CITED", file.fileLocation!.generation!).matches).toHaveLength(1);
    expect(citationReading(file, "UNCONFIRMED", file.fileLocation!.generation!).matches).toEqual(
      [],
    );
  });

  it("gives the original no page, box, row or text when the text is not confirmed", () => {
    for (const saved of [source(5), source()]) {
      const opened = citationReading(saved, "UNCONFIRMED", saved.generation!);
      expect(opened.matches).toEqual([]);
      expect(readSourceLocation(opened.matches[0]?.provenance ?? [])).toMatchObject({
        pages: [],
        boxes: [],
      });
    }
  });

  it("opens the generation the server serves when the file changed", () => {
    const opened = citationReading(source(5), "DOCUMENT_CHANGED", current);
    expect(opened.generation).toBe(current);
    expect(opened.matches).toEqual([]);
  });

  it("names the matched passage with its saved fingerprint, and a legacy one without", () => {
    const fingerprint = "a".repeat(64);
    const printed = sourceSchema.parse({
      ...source(5),
      provenance: window.map((chunk) => ({ ...chunk, fingerprint })),
    });
    expect(citedPassage(printed)).toEqual({ ordinal: 5, fingerprint });
    expect(citedPassage(source(5))).toEqual({ ordinal: 5 });
    expect(citedPassage(source())).toEqual({ ordinal: 3 });
  });
});
