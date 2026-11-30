/// <reference lib="dom" />
/*
 * What the reader shows, read in the browser. Each function is handed to `page.evaluate` whole, so it uses nothing
 * from outside its own body.
 */

/**
 * A text original's rendered text, joined as the reader's locator joins it (a space between two blocks), and the
 * character ranges of it painted with any of the reader's citation highlights. The original is what the
 * dialog shows beside its header, its rail and its toolbars.
 */
export function paintedTextIn(root: Element): { raw: string; painted: [number, number][] } {
  const outside = 'header, [data-slot="citation-rail"], [data-slot="preview-toolbar"]';
  const block =
    "p, li, td, th, h1, h2, h3, h4, h5, h6, pre, blockquote, dt, dd, caption, figcaption, tr, div";
  const nodes: { node: Text; from: number }[] = [];
  let raw = "";
  let owner: Element | null | undefined;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text;
    if (text.parentElement?.closest(outside)) continue;
    const parent = text.parentElement?.closest(block);
    if (owner !== undefined && parent !== owner) raw += " ";
    owner = parent;
    nodes.push({ node: text, from: raw.length });
    raw += text.data;
  }
  const painted: [number, number][] = [];
  // The reader's highlights (`citation-highlight.ts`): the sentences holding the question, the whole passage when
  // there is no question, the whole question, a lone word, and the passage outlined when none of the question is in it.
  for (const name of [
    "memoryos-citation",
    "memoryos-citation-passage",
    "memoryos-citation-term",
    "memoryos-citation-word",
    "memoryos-citation-outline",
  ]) {
    for (const range of CSS.highlights?.get(name) ?? []) {
      if (!(range instanceof Range)) continue;
      for (const { node, from } of nodes) {
        if (!range.intersectsNode(node)) continue;
        const start = node === range.startContainer ? range.startOffset : 0;
        const end = node === range.endContainer ? range.endOffset : node.data.length;
        if (end > start) painted.push([from + start, from + end]);
      }
    }
  }
  return { raw, painted };
}

type PageRect = { page: number; left: number; top: number; right: number; bottom: number };

/**
 * What the PDF reader drew for the citation being read, and where it placed it, as fractions of their displayed page.
 *
 * `placed` is every element whose `data-slot` ends in `citation-box`, whatever its `data-variant`: where the reader put
 * the citation, from its recorded box or from its page's text. `drawn` is what a person sees of it: the regions
 * filled (no variant) or outlined (`outline`, none of the question located in them), the sentences lit for the
 * question (`pdf-citation-focus`), and the question's marks (`pdf-citation-mark`), which may lie outside any lit
 * sentence when a match runs across a sentence's end. A `hidden` region is drawn nowhere: an unseen placeholder
 * while its page's text is being read or, that read, while its OCR lines are still on their way, or a region that
 * holds none of the question while it was located elsewhere in the citation (in this region's page text, or in another
 * region of the citation, its page text or its OCR lines), whose sentences or lines are then lit instead. The reader legend's own selector, `:not([data-variant])`,
 * names the fill alone, so an outline is added to it here.
 */
export function pdfRegionsIn(root: Element): { drawn: PageRect[]; placed: PageRect[] } {
  const read = (selectors: readonly string[]) =>
    [
      ...root.querySelectorAll(
        selectors.map((selector) => `figure[data-slot="pdf-page"] ${selector}`).join(", "),
      ),
    ].flatMap((element) => {
      const figure = element.closest<HTMLElement>('figure[data-slot="pdf-page"]');
      const area = figure?.firstElementChild?.getBoundingClientRect();
      if (!figure || !area || !area.width || !area.height) return [];
      const rect = element.getBoundingClientRect();
      return [
        {
          page: Number(figure.dataset.page),
          left: (rect.left - area.left) / area.width,
          top: (rect.top - area.top) / area.height,
          right: (rect.right - area.left) / area.width,
          bottom: (rect.bottom - area.top) / area.height,
        },
      ];
    });
  return {
    drawn: read([
      '[data-slot$="citation-box"]:not([data-variant="hidden"])',
      '[data-slot="pdf-citation-focus"]',
      '[data-slot="pdf-citation-mark"]',
    ]),
    placed: read(['[data-slot$="citation-box"]']),
  };
}

/**
 * The width of each prefix of each run, `[run][i]` for its first `i` characters, measured as the reader measures a
 * mark's letters (`measure-text.ts`: a 2D canvas, the run's font family at 100px, unrounded). Run in the browser.
 */
export function prefixWidthsIn(runs: readonly { str: string; fontFamily: string }[]): number[][] {
  const context = document.createElement("canvas").getContext("2d");
  return runs.map(({ str, fontFamily }) => {
    if (!context) return Array.from({ length: str.length + 1 }, (_, index) => index);
    context.font = `100px ${fontFamily}`;
    return Array.from(
      { length: str.length + 1 },
      (_, index) => context.measureText(str.slice(0, index)).width,
    );
  });
}
