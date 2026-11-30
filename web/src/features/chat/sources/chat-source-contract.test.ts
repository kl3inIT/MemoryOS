import { describe, expect, it } from "vitest";
import { zChatSource } from "@/lib/hey-api/zod.gen";

// What the API sends for saved sources: Jackson writes every member, so a member without a value is JSON null. The
// generated schema must take them as they are, legacy citations included (#1005).
describe("the generated schema of a saved Chat source", () => {
  it("parses a Document citation saved before fingerprints, whose passages' fingerprint is null", () => {
    const legacy = {
      citationId: 1,
      documentId: "4f7f8a4e-8f43-4a8e-9b1f-0d6a1c2b3e4f",
      generation: "5a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
      title: "bao-cao.pdf",
      startOrdinal: 3,
      endOrdinal: 4,
      matchingOrdinal: null,
      provenance: [
        { ordinal: 3, provenanceJson: "[]", fingerprint: null },
        { ordinal: 4, provenanceJson: "[]", fingerprint: null },
      ],
      fileId: null,
      fileLocation: null,
      web: null,
      mediaType: null,
      sourceTypes: [],
      providerUrl: null,
    };
    expect(zChatSource.parse(legacy).provenance.map((passage) => passage.fingerprint)).toEqual([
      null,
      null,
    ]);
  });

  it("parses a conversation file citation of an indexed passage saved before fingerprints", () => {
    const file = {
      citationId: 2,
      documentId: null,
      generation: null,
      title: "ghi-chu.txt",
      startOrdinal: 0,
      endOrdinal: 0,
      matchingOrdinal: null,
      provenance: [],
      fileId: "7c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f",
      fileLocation: {
        offset: null,
        count: null,
        generation: "5a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
        ordinal: 4,
        fingerprint: null,
      },
      web: null,
      mediaType: "text/plain",
      sourceTypes: [],
      providerUrl: null,
    };
    expect(zChatSource.parse(file).fileLocation?.fingerprint).toBeNull();
  });
});
