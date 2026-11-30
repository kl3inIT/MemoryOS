import { describe, expect, it } from "vitest";
import type { Case, Document, Span } from "./dataset.ts";
import { area, overlap, score, total, type Observed } from "./score.ts";

/** Marks made by hand on a small document, so a measure is checked against what can be counted on paper. */
const TEXT = "Phí lưu trú là 350.000 đồng. Vé máy bay hạng phổ thông.";
const document: Document = {
  title: "Quy chế",
  mediaType: "text/plain",
  text: TEXT,
  kind: "source",
  source: TEXT,
};
const span = (text: string): Span => {
  const start = TEXT.indexOf(text);
  return { start, end: start + text.length, text };
};
const SENTENCE = "Phí lưu trú là 350.000 đồng.";

const one: Case = {
  id: "one",
  type: "txt",
  kind: "exact",
  document: "quy-che",
  query: "lưu trú",
  passage: { ordinal: 0, content: "", provenanceJson: "null" },
  sentences: [],
  lines: [],
  gold: {
    label: "exact",
    status: "marked",
    strong: [span("lưu trú")],
    faint: [span(SENTENCE)],
    outline: false,
  },
  unmarked: [span("Vé máy bay")],
};

const held = (...texts: string[]) => {
  const at = new Set<number>();
  for (const text of texts) {
    const { start, end } = span(text);
    for (let index = start; index < end; index += 1)
      if (!/\s/.test(TEXT.charAt(index))) at.add(index);
  }
  return at;
};

function seen(
  strong: string[],
  faint: string[],
  says: Partial<Omit<Observed, "marks">> = {},
): Observed {
  return {
    marks: { kind: "text", strong: held(...strong), faint: held(...faint) },
    label: "exact",
    status: "Đã đánh dấu",
    outline: false,
    bars: 0,
    fills: 0,
    ...says,
  };
}

describe("marks of a text", () => {
  it("scores the words marked strongly in their faint sentence as right", () => {
    const scored = score(one, document, seen(["lưu trú"], [SENTENCE]));
    expect(scored).toMatchObject({ precision: 1, recall: 1, f1: 1, over: 0, faint: true });
    expect(scored).toMatchObject({ agrees: true, honest: true, right: true, broken: [] });
  });

  it("counts a word marked beside the question against precision, and its place against the sentence", () => {
    const scored = score(one, document, seen(["lưu trú", "Vé"], [SENTENCE]));
    // "lưu trú" is 6 characters without its space, "Vé" 2; the sentence holds 23.
    expect(scored.precision).toBeCloseTo(6 / 8);
    expect(scored.recall).toBe(1);
    expect(scored.over).toBeCloseTo(2 / 25);
    expect(scored.forbidden).toEqual(["Vé máy bay"]);
    expect(scored.broken).toEqual([
      "marks other words or sentences",
      "marks outside the sentence or line",
    ]);
  });

  it("counts half of the words marked as half of the recall, and a missing faint sentence apart", () => {
    const scored = score(one, document, seen(["lưu"], []));
    expect([scored.precision, scored.recall, scored.faint]).toEqual([1, 0.5, false]);
    expect(scored.broken).toEqual(["leaves words or sentences unmarked"]);
  });

  it("takes a filled passage as marked outside the sentence, whatever its strength", () => {
    const scored = score(one, document, seen(["lưu trú"], [TEXT], { fills: 1 }));
    expect(scored.over).toBeGreaterThan(0.4);
    expect([scored.precision, scored.fills, scored.right]).toEqual([1, 1, false]);
  });

  it("does not believe a rail that says marked when no word of the gold is", () => {
    const scored = score(one, document, seen([], [], { outline: true }));
    expect([scored.f1, scored.agrees, scored.claims, scored.honest]).toEqual([
      0,
      false,
      true,
      false,
    ]);
    expect(score(one, document, seen([], [], { status: "Chưa định vị được từ" })).honest).toBe(
      true,
    );
    expect(
      score(one, document, seen(["lưu trú"], [], { status: "Không tìm thấy" })).broken,
    ).toEqual(["does not say it is marked"]);
  });

  it("breaks a margin bar and a wrong badge each on its own", () => {
    expect(score(one, document, seen(["lưu trú"], [SENTENCE], { bars: 1 })).broken).toEqual([
      "margin bar",
    ]);
    expect(
      score(one, document, seen(["lưu trú"], [SENTENCE], { label: "partial" })).broken,
    ).toEqual(["wrong badge"]);
  });
});

describe("a match by meaning", () => {
  const meaning: Case = {
    ...one,
    kind: "meaning only",
    gold: { ...one.gold, label: "none", strong: [] },
  };
  const says = { label: "none" };

  it("is right when its sentence is faint and no word is marked", () => {
    const scored = score(meaning, document, seen([], [SENTENCE], says));
    expect(scored).toMatchObject({ precision: 1, recall: 1, agrees: true, honest: true });
    expect([scored.right, scored.faint]).toEqual([true, undefined]);
  });

  it("loses its recall when it is only outlined", () => {
    const outlined = { ...says, status: "Chỉ khoanh đoạn", outline: true };
    const scored = score(meaning, document, seen([], [], outlined));
    expect([scored.recall, scored.honest, scored.right]).toEqual([0, true, false]);
  });

  it("disagrees with a word marked strongly", () => {
    expect(score(meaning, document, seen(["lưu trú"], [], says)).agrees).toBe(false);
  });
});

describe("a case with nothing to mark", () => {
  const nothing: Case = {
    ...one,
    kind: "cannot be located",
    gold: { label: "exact", status: "unlocated", strong: [], faint: [], outline: true },
  };
  const outlined = { status: "Chưa định vị được từ", outline: true };

  it("is right when it is outlined and nothing is filled", () => {
    const scored = score(nothing, document, seen([], [], outlined));
    expect(scored).toMatchObject({ precision: 1, recall: 1, f1: 1, clean: true, outline: true });
    expect([scored.agrees, scored.right]).toEqual([undefined, true]);
  });

  it("scores nothing with any fill, and is dishonest when the rail says marked", () => {
    const scored = score(nothing, document, seen([], [SENTENCE]));
    expect([scored.f1, scored.over, scored.honest, scored.outline]).toEqual([0, 1, false, false]);
  });

  it("misses a required outline and no other", () => {
    expect(score(nothing, document, seen([], [], { status: "Không tìm thấy" })).broken).toEqual([
      "no outline",
    ]);
    const unplaced = { ...nothing, gold: { ...nothing.gold, outline: false } };
    expect(score(unplaced, document, seen([], [], { status: "Không tìm thấy" })).right).toBe(true);
  });
});

describe("marks of a page", () => {
  const box = (l: number, t: number, r: number, b: number, page = 1) => ({ page, l, t, r, b });

  it("counts what rectangles cover together once, and only on their own page", () => {
    expect(area([box(0, 0, 10, 10), box(5, 0, 15, 10)])).toBe(150);
    expect(overlap([box(0, 0, 10, 10)], [box(5, 5, 20, 20), box(6, 6, 20, 20)])).toBe(25);
    expect(overlap([box(0, 0, 10, 10)], [box(0, 0, 10, 10, 2)])).toBe(0);
  });

  const paged: Case = {
    ...one,
    type: "pdf-text",
    gold: {
      ...one.gold,
      strong: [{ ...span("lưu trú"), boxes: [box(100, 50, 142, 60)] }],
      faint: [{ ...span(SENTENCE), boxes: [box(60, 50, 228, 60)] }],
    },
    unmarked: [{ ...span("Vé máy bay"), boxes: [box(60, 66, 120, 76)] }],
  };
  const pages = (strong: Observed["marks"] & { kind: "pages" }) => ({
    ...seen([], []),
    marks: strong,
  });

  it("allows a mark the padding it is drawn with and no more", () => {
    const marks = {
      kind: "pages" as const,
      strong: [box(98, 48, 144, 62)],
      faint: [box(57, 47, 231, 63)],
    };
    expect(score(paged, document, pages(marks))).toMatchObject({ right: true, over: 0 });
    const line = { ...marks, strong: [box(60, 48, 228, 62)] };
    const scored = score(paged, document, pages(line));
    expect(scored.precision).toBeCloseTo(50 / 168);
    expect(scored.recall).toBe(1);
  });

  it("names a piece that must stay unmarked when a region over it is filled", () => {
    const marks = {
      kind: "pages" as const,
      strong: [box(100, 50, 142, 60)],
      faint: [box(60, 40, 540, 120)],
    };
    const scored = score(paged, document, pages(marks));
    expect(scored.forbidden).toEqual(["Vé máy bay"]);
    expect(scored.over).toBeGreaterThan(0.8);
  });
});

it("means over the cases, each of them once, and a rate only over those it is asked of", () => {
  const right = score(one, document, seen(["lưu trú"], [SENTENCE]));
  const missed = score(one, document, seen([], [], { status: "Không tìm thấy" }));
  const nothing = score(
    {
      ...one,
      kind: "cannot be located",
      gold: { label: "exact", status: "unlocated", strong: [], faint: [], outline: false },
    },
    document,
    seen([], [], { status: "Không tìm thấy" }),
  );
  expect(total([right, missed, nothing])).toMatchObject({
    cases: 3,
    right: 2,
    asked: { cases: 2, precision: 0.5, recall: 0.5, f1: 0.5 },
    empty: { cases: 1, clean: 1 },
    agrees: { cases: 2, share: 0.5 },
    honest: { cases: 3, share: 1 },
    outline: { cases: 0 },
  });
});
