import { describe, expect, it } from "vitest";
import { boxesOf, PDF, PICTURE, type Setting as LaidOut } from "./authoring/layout.ts";
import { isPaged, KINDS, readCases, readDocuments, TYPES, type Span } from "./dataset.ts";

const cases = readCases();
const documents = readDocuments();
const within = (inner: Span, outer: Span) => inner.start >= outer.start && inner.end <= outer.end;

describe("the frozen cases", () => {
  it("names each case once, with a type and a kind it knows", () => {
    expect(new Set(cases.map(({ id }) => id)).size).toBe(cases.length);
    for (const one of cases) {
      expect(TYPES).toContain(one.type);
      expect(KINDS).toContain(one.kind);
      expect(documents[one.document], one.id).toBeDefined();
    }
  });

  it.each(cases.map((one) => [one.id, one] as const))("%s is the document's own text", (_, one) => {
    const document = documents[one.document]!;
    const { strong, faint, label, status, outline } = one.gold;
    for (const span of [...strong, ...faint, ...one.unmarked]) {
      expect(document.text.slice(span.start, span.end)).toBe(span.text);
      if (document.kind === "pages" || document.kind === "picture") {
        const setting = {
          ...document.setting,
          type: document.kind === "pages" ? PDF : PICTURE,
        } as unknown as LaidOut;
        expect(span.boxes).toEqual(boxesOf(setting, span.start, span.end));
      }
    }
    for (const span of [...strong, ...faint, ...one.unmarked])
      expect(Boolean(span.boxes?.length)).toBe(isPaged(document));
    // Words stand inside what may be faint, and no named piece is a word to mark.
    for (const word of strong) {
      expect(faint.some((span) => within(word, span))).toBe(true);
      expect(one.unmarked.some((span) => within(word, span))).toBe(false);
    }
    expect(one.passage.content.startsWith(`Title: ${document.title}\n`)).toBe(true);
    // What is expected follows from what there is to mark.
    if (strong.length) expect(["exact", "partial"]).toContain(label);
    if (strong.length || faint.length) expect([status, outline]).toEqual(["marked", false]);
    else expect(status).toBe(label === "exact" || label === "partial" ? "unlocated" : "outlined");
    if (one.kind === "cannot be located") expect(status).toBe("unlocated");
    if (one.kind === "title only") expect(label).toBe("title");
  });
});
