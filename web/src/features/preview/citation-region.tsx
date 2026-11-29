import { useId, type CSSProperties, type RefObject } from "react";
import type { PlacedOutline } from "./pdf-pages";
import type { LineTone, QuestionMark } from "./scan-line-marks";

/**
 * One cited region on a page or a picture, inside the viewer's multiplying highlight layer. A region with an
 * outline is drawn in the block's own shape, so a tilted line or a curved heading is marked where its text is
 * rather than by the upright box around it; one without stays the rounded box. Both keep the slot, the label
 * and the scroll target, so the rail and the tests find the same element either way. Once the viewer has read
 * the ink inside the outline, `lines` replaces it with one highlighter stroke per text line: filled without an
 * edge, so it reads as a marker rather than a traced shape, and cut to the outline, which stays the boundary.
 * When the question was found in the scan's lines, `marks` draws the question itself over its line: the whole
 * question in the highlighter's darker step, a word of it alone underlined. Every stroke, whatever its `tones`, is
 * the one light step, so a region reads in the same three marks as a text original.
 */
export function CitationRegion({
  slot,
  label,
  style,
  outline,
  lines,
  tones,
  marks,
  tone,
  regionRef,
  variant = "fill",
}: {
  slot: string;
  label: string;
  /** The placed rectangle: the box, which bounds the outline. */
  style: CSSProperties;
  /** The outline as fractions of the placed rectangle. */
  outline?: PlacedOutline;
  /** One band per text line, as fractions of the placed rectangle; drawn instead of the outline. */
  lines?: readonly PlacedOutline[];
  /** Which of `lines` hold the question; recorded for the reader's tools, drawn alike. */
  tones?: readonly LineTone[];
  /** The question inside the lines, as fractions of the placed rectangle; drawn over them. */
  marks?: readonly QuestionMark[];
  /** Whether the whole region holds none of the question, when it draws no line; drawn alike. */
  tone?: LineTone;
  regionRef?: RefObject<Element | null>;
  /**
   * How the region is drawn. `fill` marks the whole region, as recorded or because its text holds none of the
   * question (a match by meaning). A searched region whose own text holds the question is a `bar` in its left
   * margin, which shows where the citation being read runs while only its sentences are lit; `pending` takes the
   * region's place unseen while its text is read, so the reader is still scrolled to it; `outline` is a thin edge
   * without a fill, for a region whose page has text but holds none of the question anywhere.
   */
  variant?: "fill" | "bar" | "pending" | "outline";
}) {
  // An id the clip path can be named by: useId's own may hold characters a url() reference does not.
  const clip = `citation-clip-${useId().replace(/[^\w-]/g, "")}`;
  const ref = regionRef
    ? (node: Element | null) => {
        regionRef.current = node;
      }
    : undefined;
  if (variant !== "fill") {
    return (
      <span
        ref={ref}
        role={variant === "pending" ? undefined : "img"}
        aria-label={variant === "pending" ? undefined : label}
        data-slot={slot}
        data-variant={variant}
        className="absolute scroll-m-12"
        style={style}
      >
        {variant === "bar" ? (
          <span className="absolute inset-y-0.5 -left-2 w-0.75 rounded-full bg-pdf-highlight-border" />
        ) : variant === "outline" ? (
          <span className="absolute inset-0 rounded-sm ring-1 ring-pdf-highlight-border" />
        ) : null}
      </span>
    );
  }
  const stroked = Boolean(lines?.length);
  const shapes = lines?.length ? lines : outline?.length ? [outline] : [];
  if (!shapes.length) {
    return (
      <span
        ref={ref}
        role="img"
        aria-label={label}
        data-slot={slot}
        data-tone={tone}
        className="absolute scroll-m-12 rounded-sm bg-pdf-highlight ring-1 ring-pdf-highlight-border/80"
        style={style}
      />
    );
  }
  return (
    <svg
      ref={ref}
      role="img"
      aria-label={label}
      data-slot={slot}
      data-shape={lines?.length ? "lines" : "outline"}
      data-tone={tone}
      className="absolute scroll-m-12 overflow-visible"
      style={style}
      viewBox="0 0 1 1"
      preserveAspectRatio="none"
    >
      <defs>
        {stroked && outline ? (
          <clipPath id={clip}>
            <polygon points={points(outline)} />
          </clipPath>
        ) : null}
        {marks?.map((mark, index) =>
          mark.band ? (
            <clipPath key={index} id={`${clip}-mark-${index}`}>
              <polygon points={points(mark.slab)} />
            </clipPath>
          ) : null,
        )}
      </defs>
      <g clipPath={stroked && outline ? `url(#${clip})` : undefined}>
        {shapes.map((shape, index) =>
          stroked ? (
            <polygon
              key={index}
              data-band=""
              data-tone={tones?.[index]}
              points={points(shape)}
              className="fill-pdf-highlight"
            />
          ) : (
            <polygon
              key={index}
              points={points(shape)}
              className="fill-pdf-highlight stroke-pdf-highlight-border/80"
              strokeWidth={1}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          ),
        )}
        {marks?.map((mark, index) => (
          <g key={index} data-mark={mark.whole ? "whole" : "word"}>
            {/*
              The whole question takes the highlighter's darker step, as a text original's term does; along a
              stroke it follows the stroke, which an arched line needs. A lone word is only underlined, as on the
              Search card, and so is the whole question on a quadrilateral drawn without a stroke.
            */}
            {mark.whole ? (
              <polygon
                points={points(mark.band ?? mark.slab)}
                clipPath={mark.band ? `url(#${clip}-mark-${index})` : undefined}
                className="fill-pdf-highlight-border"
              />
            ) : null}
            {mark.band && mark.whole ? null : (
              <polyline
                points={points([mark.slab[3] ?? mark.slab[0]!, mark.slab[2] ?? mark.slab[1]!])}
                className="fill-none stroke-pdf-highlight-border"
                strokeWidth={2}
                vectorEffect="non-scaling-stroke"
              />
            )}
          </g>
        ))}
      </g>
    </svg>
  );
}

const points = (shape: PlacedOutline) => shape.map(([x, y]) => `${x},${y}`).join(" ");
