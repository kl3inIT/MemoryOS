import { normalizeForMatch } from "@/features/preview/matching/preview-highlight";

/** A word of a text: where it stands in it, composed and case folded, and that without its diacritics. */
export type Word = { start: number; end: number; text: string; folded: string };

/** A text's words. */
export function words(text: string): Word[] {
  return read(text, /[\p{L}\p{M}\p{N}]+/gu);
}

/** A text's words, a number or a code with its groups as one ("1.234.567", "VI.6"): part of it is not it. */
export function tokens(text: string): Word[] {
  return read(text, /[\p{L}\p{M}\p{N}]+(?:[.,]\p{N}+)*/gu);
}

function read(text: string, pattern: RegExp): Word[] {
  return Array.from(text.matchAll(pattern), (found) => {
    const word = normalizeForMatch(found[0]).text;
    return {
      start: found.index,
      end: found.index + found[0].length,
      text: word,
      folded: fold(word),
    };
  });
}

/** A normalized text without its diacritics, `đ` read as `d`. */
function fold(text: string) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d");
}

/** Past this many pairs of words the texts are not aligned: a block's every line against a whole passage is far less. */
const MAX_PAIRS = 4_000_000;

/** What an aligned pair is worth: a word read the same, one that differs by its diacritics, and one beside the last. */
const SAME = 4;
const UNACCENTED = 3;
const BESIDE = 2;

/** How many other words of its run have to be the passage's for a pair to be certain. */
const MIN_AROUND = 3;

/** How many words in a row may be misread by their letters between two that were not. */
const MAX_MISREAD = 2;

/**
 * Which word of `read` (a passage, as its layout reading gives it) each word of `heard` (the OCR's lines of it, in
 * their order) is, by index; `undefined` where it is not certain. The two are aligned in order without their
 * diacritics, over words either of them adds or leaves out. A pair is certain only inside a run: its neighbour is
 * aligned beside it, and at least `MIN_AROUND` other words of the run, over at most one word added or left out at a
 * time, are the passage's. Between two such words, as many words as the passage has there may be misread by a letter
 * or two; a word with a digit never is.
 */
export function alignWords(
  heard: readonly Word[],
  read: readonly Word[],
): readonly (number | undefined)[] {
  const pairs = misreadBetween(heard, read, longestAlignment(heard, read));
  const certain = heard.map((): number | undefined => undefined);
  let from = 0;
  for (let at = 1; at <= pairs.length; at += 1) {
    const last = pairs[at - 1]!;
    const next = pairs[at];
    if (next && next.heard - last.heard <= 2 && next.read - last.read <= 2) continue;
    const run = pairs.slice(from, at);
    from = at;
    const exact = run.filter((pair) => !pair.misread).length;
    for (const [index, pair] of run.entries()) {
      const beside = (other: Pair | undefined) =>
        other !== undefined &&
        Math.abs(other.heard - pair.heard) === 1 &&
        Math.abs(other.read - pair.read) === 1;
      const around = exact - (pair.misread ? 0 : 1);
      if (around >= MIN_AROUND && (beside(run[index - 1]) || beside(run[index + 1])))
        certain[pair.heard] = pair.read;
    }
  }
  return certain;
}

type Pair = { heard: number; read: number; misread?: boolean };

/** The alignment in order worth most, of words that are the same without their diacritics. */
function longestAlignment(heard: readonly Word[], read: readonly Word[]): Pair[] {
  const [rows, columns] = [heard.length, read.length];
  if (!rows || !columns || rows * columns > MAX_PAIRS) return [];
  const width = columns + 1;
  // For each cell: 1 when its best alignment ends with this pair, 2 when it leaves out the heard word, 3 the read one;
  // and whether the pair follows the one before it in both texts.
  const best = new Uint8Array((rows + 1) * width);
  const follows = new Uint8Array((rows + 1) * width);
  let open = new Int32Array(width);
  let paired = new Int32Array(width).fill(-1);
  for (let row = 1; row <= rows; row += 1) {
    const nextOpen = new Int32Array(width);
    const nextPaired = new Int32Array(width).fill(-1);
    const word = heard[row - 1]!;
    for (let column = 1; column <= columns; column += 1) {
      const other = read[column - 1]!;
      const cell = row * width + column;
      if (word.folded === other.folded) {
        const before = paired[column - 1]!;
        const beside = before >= 0 && before + BESIDE >= open[column - 1]!;
        follows[cell] = beside ? 1 : 0;
        nextPaired[column] =
          (word.text === other.text ? SAME : UNACCENTED) +
          (beside ? before + BESIDE : open[column - 1]!);
      }
      const [pair, up, left] = [nextPaired[column]!, open[column]!, nextOpen[column - 1]!];
      const most = Math.max(pair, up, left);
      nextOpen[column] = most;
      best[cell] = most === pair ? 1 : most === up ? 2 : 3;
    }
    open = nextOpen;
    paired = nextPaired;
  }
  const pairs: Pair[] = [];
  let [row, column] = [rows, columns];
  let forced = false;
  while (row > 0 && column > 0) {
    const cell = row * width + column;
    const step = forced ? 1 : best[cell];
    if (step === 1) {
      pairs.push({ heard: row - 1, read: column - 1 });
      forced = follows[cell] === 1;
      row -= 1;
      column -= 1;
    } else if (step === 2) row -= 1;
    else column -= 1;
  }
  return pairs.reverse();
}

/** The pairs, with the words misread by their letters between two of them that stand as far apart in both texts. */
function misreadBetween(
  heard: readonly Word[],
  read: readonly Word[],
  pairs: readonly Pair[],
): Pair[] {
  return pairs.flatMap((pair, index): Pair[] => {
    const next = pairs[index + 1];
    const between = next ? next.heard - pair.heard - 1 : 0;
    if (!next || !between || between > MAX_MISREAD || next.read - pair.read - 1 !== between)
      return [pair];
    const words = Array.from({ length: between }, (_, step) => ({
      heard: pair.heard + 1 + step,
      read: pair.read + 1 + step,
      misread: true,
    }));
    return words.every((word) => misread(heard[word.heard]!.folded, read[word.read]!.folded))
      ? [pair, ...words]
      : [pair];
  });
}

/** Whether a word may be another misread by a letter, or by two in a word of five or more; never with a digit. */
function misread(heard: string, read: string) {
  if (/\d/.test(heard) || /\d/.test(read)) return false;
  const length = Math.max(heard.length, read.length);
  return length >= 3 && distance(heard, read) <= (length >= 5 ? 2 : 1);
}

/** How many letters have to be changed, added or left out to make one word the other. */
function distance(one: string, other: string) {
  let last = Array.from({ length: other.length + 1 }, (_, index) => index);
  for (let row = 1; row <= one.length; row += 1) {
    const next = [row];
    for (let column = 1; column <= other.length; column += 1)
      next.push(
        Math.min(
          last[column]! + 1,
          next[column - 1]! + 1,
          last[column - 1]! + (one[row - 1] === other[column - 1] ? 0 : 1),
        ),
      );
    last = next;
  }
  return last[other.length]!;
}
