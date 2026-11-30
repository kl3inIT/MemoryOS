# Highlight legend and three marks

## Problem

A reader of an opened original could not tell why one place was dark yellow, another light, another lighter
still and a whole block faint. The viewers drew up to nine marks: the whole question, a lone word (a fill on a
scan, an underline elsewhere), the sentence holding it (about 33% on a PDF, 40% in text, 50% on a scan), the
rest of a scan citation (30%), a hint under the question's words in the other passages, a dashed outline or a
full fill for a match by meaning, and two strengths of fill for the citation being read and the others. Nothing
on screen said what any of them meant. The owner is about to present the project and the app has to explain
itself.

## Decision (owner, 2026-11-29; layout and copy from the approved sketch, option A)

Three marks, the same in every viewer (text originals, PDF, scan, picture) and on the Search card:

1. **Khớp chính xác**: the whole question, in the highlighter's darker step, as drawn before.
2. **Khớp một phần**: a word of the question found where the whole question is not, underlined without a fill.
   A scan's lone word was a fill and becomes an underline along its slab's foot.
3. **Vùng liên quan**: one light step of the highlighter for everything else that is pointed at: the sentences
   holding the question, a passage that holds none of it (a match by meaning), the rest of a scan citation's
   lines, and a passage drawn without a question (a Chat citation). The 30%, 33%, 40%, 45% and 50% strengths,
   the dashed outline and the dotted hint are gone.

The citation being read must still be told from the others without a second light strength:

- In a text original only the citation being read is drawn. The CSS Custom Highlight API cannot draw a border
  or a margin bar around a range, and a second fill strength is the level the owner removed; the previous and
  next control in the toolbar reaches the other citations, and the rail lists them.
- A PDF or a picture already draws only the citation being read (the caller passes its pages and regions). On
  a PDF page whose text holds the question the region keeps its margin bar, which shows how far the citation
  runs while only its sentences are lit; the legend explains the bar as *Đoạn đang xem*.

## Legend

- In the opened original, a *Chú thích* (Legend) button with an info icon, named in a tooltip *Ý nghĩa các màu tô vàng*, in the floating toolbar (PDF: beside the zoom; picture:
  beside zoom and turn; text formats: in the toolbar that also holds the steps, shown now for one citation
  too); on a phone only the icon shows. It opens a Radix popover, *Màu tô nghĩa là gì* (the registry `Popover`, as `HelpPopover` does) listing the three marks with a
  sample drawn by the viewer's own classes on the document's white page, and one line each.
- When it opens it reads what its own viewer has drawn, inside the nearest `[data-highlight-scope]`: the page's
  highlight registry for text, the `pdf-citation-mark`, `pdf-citation-focus`, `data-mark` and citation-box
  elements for PDF pages and pictures. It lists only the marks found; before anything is drawn it lists every
  mark the viewer can draw (only *Đoạn được trích dẫn* without a question).
- On the Search page a *Chú thích* text button with the same tooltip, beside the results heading, opens
  *Cách đọc kết quả*, which pairs each match badge with the
  card's excerpt mark: yellow fill in bold, underline, no mark. The samples use the card's own class constants.
- Keyboard and narrow screens come from the registry popover (focus moves in, Escape closes and returns the
  focus, collision padding, width capped to the viewport). Colours are the PDF highlight tokens on
  `--surface-document`, white in both themes, so the samples match the page in light and dark.

## Changed by the owner, 2026-11-30

Seen on staging, the margin bar read as a mark of its own. It is drawn nowhere any more. The region keeps its place
unseen, for the rail, and the reader is opened at the first marked word of the citation instead of its head. The
legend's *Đoạn đang xem* row is gone with it.

Where words of the question are located, they alone are marked, in every viewer: the light mark under the sentence,
the line or the cell holding them is gone, so a lone word keeps the theme's own ink with its underline. The light mark
stays for the sentences closest in meaning and for a Chat citation, and the legend says so (*Liên quan về nghĩa*
instead of *Vùng liên quan*; a page or a picture, which only outlines a match by meaning, does not list it).

## Not changed

The match rule (`markQuery`), the passage locator, the scan line narrowing (`narrowRegion` still computes line
tones; they are kept as `data-tone` for tests and no longer change the drawing), the workbook's row marks and
the Search card's marks.
