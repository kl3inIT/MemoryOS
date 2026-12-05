import type { AvailableModel, ChatSource } from "../../src/lib/hey-api/types.gen.ts";
export const fixtureModels: AvailableModel[] = [
  {
    id: "10000000-0000-4000-8000-000000000001",
    providerId: "20000000-0000-4000-8000-000000000001",
    providerName: "OpenAI",
    modelName: "gpt-5-mini",
    displayName: "GPT-5 mini",
    isDefault: true,
    capabilities: {
      streaming: true,
      toolCalling: true,
      vision: false,
      reasoning: true,
      structuredOutput: false,
    },
    contextWindow: 32000,
    maxOutputTokens: 4096,
    pricing: null,
  },
  {
    id: "10000000-0000-4000-8000-000000000002",
    providerId: "20000000-0000-4000-8000-000000000002",
    providerName: "Office inference",
    modelName: "Qwen3.5-9B",
    displayName: "Qwen3.5 9B",
    isDefault: false,
    capabilities: {
      streaming: true,
      toolCalling: true,
      vision: false,
      reasoning: false,
      structuredOutput: false,
    },
    contextWindow: 32000,
    maxOutputTokens: 4096,
    pricing: null,
  },
];
/** Stand-ins for the SHA-256 of each cited passage's body, as the server saved them with the citation. */
export const fixtureFingerprints: Record<number, string> = { 3: "3".repeat(64), 4: "4".repeat(64) };

export const fixtureSource: ChatSource = {
  citationId: 1,
  documentId: "30000000-0000-4000-8000-000000000001",
  generation: "40000000-0000-4000-8000-000000000001",
  title: "Employee handbook",
  startOrdinal: 3,
  endOrdinal: 4,
  matchingOrdinal: 3,
  provenance: [
    {
      ordinal: 3,
      provenanceJson:
        '[{"page_no":1,"bbox":{"l":72,"t":694,"r":341,"b":675,"coord_origin":"BOTTOMLEFT"}}]',
      fingerprint: fixtureFingerprints[3],
    },
    {
      ordinal: 4,
      provenanceJson:
        '[{"page_no":1,"bbox":{"l":72,"t":634,"r":349,"b":615,"coord_origin":"BOTTOMLEFT"}}]',
      fingerprint: fixtureFingerprints[4],
    },
  ],
  mediaType: "application/pdf",
  sourceTypes: ["GOOGLE_DRIVE"],
  providerUrl: "https://drive.google.com/open?id=1AbCdEfGhIjKlMnOp",
};
