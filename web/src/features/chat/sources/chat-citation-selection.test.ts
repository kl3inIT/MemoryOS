import { describe, expect, it } from "vitest";
import { citationSelection } from "./chat-citation-selection";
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

describe("a Chat citation of a document (#1011)", () => {
  it.each([5, undefined])(
    "keeps its saved match (%s) and provenance but gives the reader nothing to draw",
    (matchingOrdinal) => {
      const saved = source(matchingOrdinal);
      expect(saved.matchingOrdinal).toBe(matchingOrdinal);
      expect(saved.provenance).toEqual(window);
      expect(citationSelection(saved)).toEqual({
        documentId: "4f7f8a4e-8f43-4a8e-9b1f-0d6a1c2b3e4f",
        generation: "5a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
        title: "quy-che-cong-tac-phi.pdf",
        mediaType: "application/pdf",
        sourceTypes: ["FILE"],
        providerUrl: null,
        matches: [],
        activeMatchIndex: 0,
      });
    },
  );

  it("refuses a match outside the cited range", () => {
    expect(() => source(8)).toThrow();
  });
});
