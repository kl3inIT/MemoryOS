import { useId, type CSSProperties, type RefObject } from "react";
import type { PlacedOutline } from "@/features/preview/geometry/pdf-pages";
import type { QuestionMark } from "./scan-line-marks";

/** The strength of the lines holding the question inside the viewer's 55% layer: 25% of the highlighter. */
const FAINT = 0.45;

/**
 * One cited region on a page or a picture, inside the viewer's multiplying highlight layer. A region with an
 * outline is drawn in the block's own shape, so a tilted line or a curved heading is marked where its text is
 * rather than by the upright box around it; one without stays the rounded box. Both keep the slot, the label
 * and the scroll target, so the rail and the tests find the same element either way. Once the viewer has read
 * the ink inside the outline, `lines` replaces it with one highlighter stroke per text line: filled without an
 * edge, so it reads as a marker rather than a traced shape, and cut to the outline, which stays the boundary.
 * When the question was found in the scan's lines, `lines` are only those that hold it, faint, and `marks` draws the
 * question itself over them: the whole question in the highlighter's darker step, a word of it alone underlined. Every
 * stroke is the one faint step, so a region reads in the same three marks as a text original.
 */
export function CitationRegion({
  slot,
  label,
  style,
  outline,
  lines,
  marks,
  regionRef,
  markRef,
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
  /** The question inside the lines, as fractions of the placed rectangle; drawn over them. */
  marks?: readonly QuestionMark[];
  regionRef?: RefObject<Element | null>;
  /** Where the region's first mark is drawn. */
  markRef?: RefObject<Element | null>;
  /**
   * How the region is drawn. `fill` marks the whole region as recorded, when no question was asked, or the lines of
   * it that hold the question. With a question a region is otherwise never filled: `hidden` only takes its place, so
   * the reader can be scrolled to it, while its text is read or when the citation's words are located, in its own
   * text or in another region of it; `outline` is a thin edge without a fill, when none of the citation's words is
   * located.
   */
  variant?: "fill" | "hidden" | "outline";
}) {
  const faint = Boolean(marks?.length);
  // An id the clip path can be named by: useId's own may hold characters a url() reference does not.
  const clip = `citation-clip-${useId().replace(/[^\w-]/g, "")}`;
  const hold = (held: RefObject<Element | null> | undefined) =>
    held
      ? (node: Element | null) => {
          held.current = node;
        }
      : undefined;
  const ref = hold(regionRef);
  if (variant !== "fill") {
    return (
      <span
        ref={ref}
        role={variant === "hidden" ? undefined : "img"}
        aria-label={variant === "hidden" ? undefined : label}
        data-slot={slot}
        data-variant={variant}
        className="absolute scroll-m-12"
        style={style}
      >
        {variant === "outline" && outline?.length ? (
          <svg
            className="absolute inset-0 size-full overflow-visible"
            viewBox="0 0 1 1"
            preserveAspectRatio="none"
          >
            <polygon
              points={points(outline)}
              className="fill-none stroke-pdf-highlight-border"
              strokeWidth={1}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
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
        {/* One group, so lines that touch stay one faint step where they overlap. */}
        <g data-faint={faint ? "" : undefined} opacity={faint ? FAINT : undefined}>
          {shapes.map((shape, index) =>
            stroked ? (
              <polygon
                key={index}
                data-band=""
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
        </g>
        {marks?.map((mark, index) => (
          <g
            key={index}
            ref={index === 0 ? hold(markRef) : undefined}
            data-mark={mark.whole ? "whole" : "word"}
          >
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
