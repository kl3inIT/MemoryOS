let measuring: CanvasRenderingContext2D | null | undefined;

/** A text's width set in a font family, so a mark covers its letters rather than a share of their number. */
export function measureText(text: string, fontFamily: string): number {
  measuring ??= document.createElement("canvas").getContext("2d");
  if (!measuring) return text.length;
  measuring.font = `100px ${fontFamily}`;
  return measuring.measureText(text).width;
}

/** A scanned line's text, whose font is not known: a printed document's, as most scans are, has serifs. */
export const measurePrinted = (text: string) => measureText(text, "serif");
