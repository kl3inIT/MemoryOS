import type { Box, Case, Document, Span } from "./dataset.ts";

/** Marks drawn on a text: the offsets of the characters of the document's reading text they cover. */
export type TextMarks = {
  kind: "text";
  strong: ReadonlySet<number>;
  faint: ReadonlySet<number>;
};

/** Marks drawn on pages: the rectangles they cover, in the page's own unit from its top left. */
export type PageMarks = { kind: "pages"; strong: readonly Box[]; faint: readonly Box[] };

/** What a person sees of an opened result. */
export type Observed = {
  marks: TextMarks | PageMarks;
  /** The badge, as `data-match-kind` names it, and what the rail says of the match. */
  label: string | undefined;
  status: string;
  /** A thin outline, an edged row or an edged passage is drawn. */
  outline: boolean;
  /** Bars drawn in a margin, and whole passages, rows or regions filled. */
  bars: number;
  fills: number;
};

export type Scored = {
  id: string;
  type: Case["type"];
  kind: Case["kind"];
  precision: number;
  recall: number;
  f1: number;
  /** The share of what is marked that lies outside what may be, and how much is marked. */
  over: number;
  drawn: number;
  /** There is something to mark: words, or the sentences closest in meaning. */
  asked: boolean;
  /** Nothing is filled. */
  clean: boolean;
  /** The sentence, line or cell that holds the marked words is faint; undefined when there are no words to mark. */
  faint: boolean | undefined;
  label: string | undefined;
  labelRight: boolean;
  /** The badge and the marks agree; undefined when the words cannot be placed. */
  agrees: boolean | undefined;
  status: string;
  /** The rail says the citation is marked, and whether that is true. */
  claims: boolean;
  honest: boolean;
  /** Something of the gold is drawn and the rail does not say so. */
  understated: boolean;
  /** A required outline is drawn, with nothing filled; undefined when none is required. */
  outline: boolean | undefined;
  bars: number;
  fills: number;
  /** Named pieces that are marked though they must not be. */
  forbidden: string[];
  right: boolean;
  /** The rules the case breaks. */
  broken: string[];
};

/** What the rail says of a citation it claims to have marked. */
const CLAIMS = new Set(["Đã đánh dấu", "Gần đúng"]);

/** How far a mark on a page may pass its gold box, in the page's unit: the padding the reader draws marks with. */
const PADDING = 4;

const ENOUGH = 0.95;
const LITTLE = 0.05;

/** Sizes and overlaps of the marks and the gold, in characters or in area. */
type Sizes = {
  strong: number;
  /** Of the strong marks, what is gold; of the gold, what is strongly marked; the gold. */
  strongGold: number;
  goldStrong: number;
  gold: number;
  drawn: number;
  over: number;
  /** Of everything drawn, what is a gold sentence; of the gold sentences, what is drawn; those sentences. */
  drawnNear: number;
  nearDrawn: number;
  near: number;
  faintAllowed: number;
  forbidden: string[];
};

export function score(one: Case, document: Document, seen: Observed): Scored {
  const { gold } = one;
  const sizes =
    seen.marks.kind === "text" ? textSizes(one, document, seen.marks) : pageSizes(one, seen.marks);
  const words = gold.strong.length > 0;
  const asked = words || gold.faint.length > 0;
  const clean = sizes.drawn === 0;
  const share = (part: number, whole: number) => (whole > 0 ? Math.min(1, part / whole) : 0);
  const precision = words
    ? share(sizes.strongGold, sizes.strong)
    : asked
      ? share(sizes.drawnNear, sizes.drawn)
      : Number(clean);
  const recall = words
    ? share(sizes.goldStrong, sizes.gold)
    : asked
      ? share(sizes.nearDrawn, sizes.near)
      : Number(clean);
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  const over = share(sizes.over, sizes.drawn);
  const hit = words ? sizes.goldStrong > 0 : asked && sizes.nearDrawn > 0;
  const claims = CLAIMS.has(seen.status);
  const honest = !claims || hit;
  const understated = hit && !claims;
  const promises = seen.label === "exact" || seen.label === "partial";
  const agrees =
    one.kind === "cannot be located" ? undefined : promises ? words && hit : sizes.strong === 0;
  const labelRight = seen.label === gold.label;
  const outline = gold.outline ? seen.outline && clean : undefined;
  const broken = [
    ...(asked && precision < ENOUGH && !clean ? ["marks other words or sentences"] : []),
    ...(asked && recall < ENOUGH ? ["leaves words or sentences unmarked"] : []),
    ...(!asked && !clean ? ["marks where there is nothing to mark"] : []),
    ...(over > LITTLE ? ["marks outside the sentence or line"] : []),
    ...(labelRight ? [] : ["wrong badge"]),
    ...(agrees === false ? ["badge and marks disagree"] : []),
    ...(honest ? [] : ["says marked, and it is not"]),
    ...(gold.status === "marked" && understated ? ["does not say it is marked"] : []),
    ...(outline === false && clean ? ["no outline"] : []),
    ...(seen.bars ? ["margin bar"] : []),
  ];
  return {
    id: one.id,
    type: one.type,
    kind: one.kind,
    precision,
    recall,
    f1,
    over,
    drawn: sizes.drawn,
    asked,
    clean,
    faint: words ? sizes.faintAllowed > 0 : undefined,
    label: seen.label,
    labelRight,
    agrees,
    status: seen.status,
    claims,
    honest,
    understated,
    outline,
    bars: seen.bars,
    fills: seen.fills,
    forbidden: sizes.forbidden,
    right: !broken.length,
    broken,
  };
}

/** The characters of a span that are not white space. */
function characters(document: Document, spans: readonly Span[]): Set<number> {
  const held = new Set<number>();
  for (const { start, end } of spans)
    for (let at = start; at < end; at += 1) if (!/\s/.test(document.text.charAt(at))) held.add(at);
  return held;
}

function textSizes(one: Case, document: Document, marks: TextMarks): Sizes {
  const { gold } = one;
  const words = characters(document, gold.strong);
  const allowed = characters(document, [...gold.strong, ...gold.faint]);
  const near = gold.strong.length ? new Set<number>() : characters(document, gold.faint);
  const drawn = new Set([...marks.strong, ...marks.faint]);
  const shared = (one_: ReadonlySet<number>, other: ReadonlySet<number>) =>
    [...one_].filter((at) => other.has(at)).length;
  return {
    strong: marks.strong.size,
    strongGold: shared(marks.strong, words),
    goldStrong: shared(words, marks.strong),
    gold: words.size,
    drawn: drawn.size,
    over: drawn.size - shared(drawn, allowed),
    drawnNear: shared(drawn, near),
    nearDrawn: shared(near, drawn),
    near: near.size,
    faintAllowed: shared(marks.faint, allowed),
    forbidden: one.unmarked
      .filter((span) => {
        const held = [...characters(document, [span])];
        return held.some((at) => marks.strong.has(at) || (marks.faint.has(at) && !allowed.has(at)));
      })
      .map((span) => span.text),
  };
}

function pageSizes(one: Case, marks: PageMarks): Sizes {
  const { gold } = one;
  const boxes = (spans: readonly Span[]) => spans.flatMap((span) => span.boxes ?? []);
  const words = boxes(gold.strong);
  const allowed = [...words, ...boxes(gold.faint)];
  const near = gold.strong.length ? [] : boxes(gold.faint);
  const drawn = [...marks.strong, ...marks.faint];
  const padded = allowed.map(pad);
  return {
    strong: area(marks.strong),
    strongGold: overlap(marks.strong, words.map(pad)),
    goldStrong: overlap(words, marks.strong),
    gold: area(words),
    drawn: area(drawn),
    over: area(drawn) - overlap(drawn, padded),
    drawnNear: overlap(drawn, near.map(pad)),
    nearDrawn: overlap(near, drawn),
    near: area(near),
    faintAllowed: overlap(marks.faint, allowed),
    // A neighbour's padding may touch a piece: it is marked when a fifth of it is.
    forbidden: one.unmarked
      .filter((span) => {
        const held = span.boxes ?? [];
        const least = area(held) / 5;
        const outside = area(held) - overlap(held, padded);
        return (
          overlap(held, marks.strong) > least ||
          (outside > least && overlap(held, marks.faint) > least)
        );
      })
      .map((span) => span.text),
  };
}

const pad = ({ page, l, t, r, b }: Box): Box => ({
  page,
  l: l - PADDING,
  t: t - PADDING,
  r: r + PADDING,
  b: b + PADDING,
});

/** The area the rectangles cover together. */
export const area = (boxes: readonly Box[]) => covered(boxes, boxes);

/** The area two sets of rectangles share. */
export const overlap = (boxes: readonly Box[], others: readonly Box[]) => covered(boxes, others);

function covered(boxes: readonly Box[], others: readonly Box[]): number {
  let total = 0;
  for (const page of new Set(boxes.map((box) => box.page))) {
    const here = boxes.filter((box) => box.page === page);
    const there = others.filter((box) => box.page === page);
    const all = [...here, ...there];
    const edges = (read: (box: Box) => number[]) =>
      [...new Set(all.flatMap(read))].sort((one, other) => one - other);
    const xs = edges((box) => [box.l, box.r]);
    const ys = edges((box) => [box.t, box.b]);
    const holds = (set: readonly Box[], x: number, y: number) =>
      set.some((box) => x > box.l && x < box.r && y > box.t && y < box.b);
    for (let column = 1; column < xs.length; column += 1)
      for (let row = 1; row < ys.length; row += 1) {
        const x = (xs[column - 1]! + xs[column]!) / 2;
        const y = (ys[row - 1]! + ys[row]!) / 2;
        if (holds(here, x, y) && holds(there, x, y))
          total += (xs[column]! - xs[column - 1]!) * (ys[row]! - ys[row - 1]!);
      }
  }
  return total;
}

/** The means over some cases, and how many each is over. */
export type Total = {
  cases: number;
  right: number;
  /** Over the cases with something to mark. */
  asked: { cases: number; precision: number; recall: number; f1: number };
  /** Over the cases with nothing to mark. */
  empty: { cases: number; clean: number };
  f1: number;
  over: number;
  /** Of the cases each is asked of. */
  faint: Rate;
  label: Rate;
  agrees: Rate;
  honest: Rate;
  outline: Rate;
  understated: number;
  bars: number;
  fills: number;
};

type Rate = { cases: number; share: number };

export function total(cases: readonly Scored[]): Total {
  const mean = (values: readonly number[]) =>
    values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
  const rate = (values: readonly (boolean | undefined)[]): Rate => {
    const asked = values.filter((value) => value !== undefined);
    return { cases: asked.length, share: mean(asked.map(Number)) };
  };
  const asked = cases.filter((one) => one.asked);
  const empty = cases.filter((one) => !one.asked);
  return {
    cases: cases.length,
    right: cases.filter((one) => one.right).length,
    asked: {
      cases: asked.length,
      precision: mean(asked.map((one) => one.precision)),
      recall: mean(asked.map((one) => one.recall)),
      f1: mean(asked.map((one) => one.f1)),
    },
    empty: { cases: empty.length, clean: mean(empty.map((one) => Number(one.clean))) },
    f1: mean(cases.map((one) => one.f1)),
    over: mean(cases.map((one) => one.over)),
    faint: rate(cases.map((one) => one.faint)),
    label: rate(cases.map((one) => one.labelRight)),
    agrees: rate(cases.map((one) => one.agrees)),
    honest: rate(cases.map((one) => one.honest)),
    outline: rate(cases.map((one) => one.outline)),
    understated: cases.filter((one) => one.understated).length,
    bars: cases.filter((one) => one.bars > 0).length,
    fills: cases.filter((one) => one.fills > 0).length,
  };
}
