import { Info } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { TextButton } from "@/components/ui/text-button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useAppTranslation, type AppTranslate } from "@/i18n/use-app-translation";
import { cn } from "@/lib/utils";

/**
 * The three marks an opened original draws, strongest first, as the Search card draws them: the whole question,
 * a word of it found alone, and what is related to it, faintly: the sentence or line that holds them. An original
 * opened without a question draws the cited passage alone, at its own strength. Each viewer draws a mark its own way
 * (a text original paints ranges, a PDF page lays boxes over its text, a scan strokes its lines), so a mark found is
 * shown with the samples of the viewers that drew it.
 */
const LEVELS = ["whole", "word", "related"] as const;
type Level = (typeof LEVELS)[number];

/** How a viewer draws a mark; see `styles/base.css`, `citation-region.tsx` and `pdf-view.tsx`. */
type Swatch =
  | "text-whole"
  | "text-word"
  | "text-related"
  | "text-passage"
  | "pdf-whole"
  | "pdf-word"
  | "scan-whole"
  | "scan-word"
  | "region-related"
  | "region-passage";

type Found = ReadonlyMap<Level, readonly Swatch[]>;

const SCOPE = "[data-highlight-scope]";

/** The highlights `citation-highlight.ts` registers. */
const PAINTED: readonly [string, Level, Swatch][] = [
  ["memoryos-citation-term", "whole", "text-whole"],
  ["memoryos-citation-word", "word", "text-word"],
  ["memoryos-citation", "related", "text-related"],
  ["memoryos-citation-passage", "related", "text-passage"],
];

/** The marks a PDF page or a picture draws as elements; a region drawn itself is the cited passage or, searched, lines. */
const DRAWN: readonly [string, Level, Swatch][] = [
  ['[data-slot="pdf-citation-mark"][data-whole="true"]', "whole", "pdf-whole"],
  ['g[data-mark="whole"]', "whole", "scan-whole"],
  ['[data-slot="pdf-citation-mark"][data-whole="false"]', "word", "pdf-word"],
  ['g[data-mark="word"]', "word", "scan-word"],
  ['[data-slot="pdf-citation-focus"]', "related", "region-related"],
];
const REGION = '[data-slot$="citation-box"]:not([data-variant])';

/** The marks drawn in `scope` now: ranges from the page's highlight registry, boxes and strokes from its elements. */
function readMarks(scope: Element | null, searched: boolean): Found {
  const found = new Map<Level, Swatch[]>();
  const add = (level: Level, swatch: Swatch) => {
    const swatches = found.get(level) ?? [];
    if (!swatches.includes(swatch)) found.set(level, [...swatches, swatch]);
  };
  const highlights = globalThis.CSS?.highlights;
  if (highlights)
    for (const [name, level, swatch] of PAINTED) if (highlights.has(name)) add(level, swatch);
  if (scope)
    for (const [selector, level, swatch] of DRAWN)
      if (scope.querySelector(selector)) add(level, swatch);
  if (scope?.querySelector(REGION)) add("related", searched ? "region-related" : "region-passage");
  return new Map(LEVELS.flatMap((level) => (found.has(level) ? [[level, found.get(level)!]] : [])));
}

function everyLevel(surface: "text" | "region", searched: boolean): Found {
  const text = surface === "text";
  const related: Swatch = searched
    ? text
      ? "text-related"
      : "region-related"
    : text
      ? "text-passage"
      : "region-passage";
  return new Map<Level, Swatch[]>(
    searched
      ? [
          ["whole", [text ? "text-whole" : "pdf-whole"]],
          ["word", [text ? "text-word" : "pdf-word"]],
          ["related", [related]],
        ]
      : [["related", [related]]],
  );
}

function levelCopy(ui: AppTranslate, level: Level, searched: boolean, surface: "text" | "region") {
  switch (level) {
    case "whole":
      return { label: ui("Khớp đúng câu gõ"), detail: ui("Có nguyên câu bạn tìm.") };
    case "word":
      return { label: ui("Khớp vài từ"), detail: ui("Chỉ có một số từ của câu tìm.") };
    case "related":
      return searched
        ? {
            label: ui("Vùng liên quan"),
            detail:
              surface === "text"
                ? ui(
                    "Câu chứa từ bạn tìm, tô mờ; khi đoạn không trùng chữ nào, câu gần nghĩa nhất nếu có.",
                  )
                : ui("Câu hoặc dòng chứa từ bạn tìm, tô mờ."),
          }
        : {
            label: ui("Đoạn được trích dẫn"),
            detail: ui("Đoạn mà câu trả lời dẫn tới."),
          };
  }
}

/** The text a swatch's mark is laid on; a CSS highlight paints the range itself, so its classes go here. */
const TEXT_MARK: Partial<Record<Swatch, string>> = {
  "text-whole": "bg-pdf-highlight-border underline",
  "text-word": "underline decoration-pdf-highlight-border decoration-2",
  "text-related": "bg-pdf-highlight/25",
  "text-passage": "bg-pdf-highlight/55",
};

/**
 * A box multiplied over the text, as a PDF page or a picture draws it. A box with a `layer` takes the strength of the
 * viewer's; the others sit at full strength above it.
 */
const BOX_MARK: Partial<Record<Swatch, { className: string; layer?: string }>> = {
  "pdf-whole": {
    className:
      "inset-x-1.5 inset-y-1 rounded-sm border-b-2 border-pdf-highlight-border bg-pdf-highlight",
  },
  "pdf-word": { className: "inset-x-1.5 inset-y-1 border-b-2 border-pdf-highlight-border" },
  "scan-whole": { className: "inset-x-1.5 inset-y-1 bg-pdf-highlight-border", layer: "opacity-55" },
  "scan-word": {
    className: "inset-x-1.5 inset-y-1 border-b-2 border-pdf-highlight-border",
    layer: "opacity-55",
  },
  "region-related": { className: "inset-0.5 rounded-sm bg-pdf-highlight", layer: "opacity-25" },
  "region-passage": { className: "inset-0.5 rounded-sm bg-pdf-highlight", layer: "opacity-55" },
};

/** A sample of the mark on the document's own white page, so it shows the colour the viewer draws. */
function MarkSwatch({ swatch }: { swatch: Swatch }) {
  const ui = useAppTranslation();
  const box = BOX_MARK[swatch];
  return (
    <span
      aria-hidden="true"
      data-swatch={swatch}
      className="relative isolate inline-flex h-6 w-16 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-surface-document font-secondary-body text-content-document ring-1 ring-border-subtle"
    >
      <span className={cn("px-0.5", TEXT_MARK[swatch])}>{ui("chữ mẫu")}</span>
      {box ? (
        <span className={cn("pointer-events-none absolute inset-0 mix-blend-multiply", box.layer)}>
          <span className={cn("absolute", box.className)} />
        </span>
      ) : null}
    </span>
  );
}

/** One row of a legend: what the reader sees, then what it means. */
export function LegendRow({
  sample,
  label,
  detail,
}: {
  sample: ReactNode;
  label: ReactNode;
  detail: string;
}) {
  return (
    <li className="flex items-start gap-3">
      <span className="flex w-20 shrink-0 flex-col items-start gap-1 pt-0.5">{sample}</span>
      <span className="min-w-0">
        <span data-slot="legend-label" className="block font-secondary-action text-content-primary">
          {label}
        </span>
        <span className="block font-secondary-body text-content-muted">{detail}</span>
      </span>
    </li>
  );
}

/** The popover a legend opens in, shared by the viewer's toolbar button and the Search page's link. */
export function LegendPopover({
  trigger,
  label,
  tooltip,
  title,
  notes = [],
  onOpen,
  children,
}: {
  /** `toolbar` for a viewer's floating toolbar, `text` for a line of copy. */
  trigger: "toolbar" | "text";
  /** The button's name. */
  label: string;
  /** What the button opens, shown on hover and keyboard focus. */
  tooltip: string;
  /** The popover's heading. */
  title: string;
  notes?: readonly string[];
  onOpen?: (button: HTMLButtonElement | null) => void;
  children: ReactNode;
}) {
  const button = useRef<HTMLButtonElement>(null);
  return (
    <Popover onOpenChange={(open) => (open ? onOpen?.(button.current) : undefined)}>
      <TooltipProvider delayDuration={300}>
        <Tooltip>
          <TooltipTrigger asChild>
            <PopoverTrigger asChild>
              {trigger === "toolbar" ? (
                <Button ref={button} prominence="internal" size="sm">
                  <Info aria-hidden="true" />
                  {/* A phone's toolbar keeps the icon; the name stays for assistive technology. */}
                  <span className="max-sm:sr-only">{label}</span>
                </Button>
              ) : (
                <TextButton ref={button} size="sm">
                  <Info aria-hidden="true" />
                  {label}
                </TextButton>
              )}
            </PopoverTrigger>
          </TooltipTrigger>
          <TooltipContent>{tooltip}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
      <PopoverContent
        aria-label={title}
        side={trigger === "toolbar" ? "top" : "bottom"}
        align={trigger === "toolbar" ? "center" : "end"}
        sideOffset={8}
        collisionPadding={12}
        className="max-h-(--radix-popover-content-available-height) w-80 max-w-[calc(100vw-1.5rem)] overflow-y-auto p-4"
      >
        <p className="font-secondary-action text-content-primary">{title}</p>
        <ul className="flex flex-col gap-3">{children}</ul>
        {notes.map((note) => (
          <p key={note} className="font-secondary-body text-content-muted">
            {note}
          </p>
        ))}
      </PopoverContent>
    </Popover>
  );
}

/**
 * The toolbar button that explains the marks of the opened original. It reads the marks the viewer it sits in
 * has drawn when it opens, so it lists only what the reader can see; before anything is drawn it lists every
 * mark the viewer can draw.
 */
export function HighlightLegend({
  searched,
  surface,
}: {
  /** The original was opened with the reader's question, so its words are marked. */
  searched: boolean;
  /** Which samples to show when nothing is drawn yet. */
  surface: "text" | "region";
}) {
  const ui = useAppTranslation();
  const [found, setFound] = useState<Found>();
  const shown = found?.size ? found : everyLevel(surface, searched);
  const notes = searched
    ? [
        surface === "text"
          ? ui("Tìm theo cả từ khóa và nghĩa, nên có đoạn được tô dù không trùng chữ nào.")
          : ui("Tìm theo cả từ khóa và nghĩa: đoạn không trùng chữ nào chỉ được khoanh viền."),
      ]
    : [];
  return (
    <LegendPopover
      trigger="toolbar"
      label={ui("Chú thích")}
      tooltip={ui("Ý nghĩa các màu tô vàng")}
      title={ui("Màu tô nghĩa là gì")}
      notes={notes}
      onOpen={(button) => setFound(readMarks(button?.closest(SCOPE) ?? null, searched))}
    >
      {[...shown].map(([level, swatches]) => {
        const copy = levelCopy(ui, level, searched, surface);
        return (
          <LegendRow
            key={level}
            label={copy.label}
            detail={copy.detail}
            sample={swatches.map((swatch) => (
              <MarkSwatch key={swatch} swatch={swatch} />
            ))}
          />
        );
      })}
    </LegendPopover>
  );
}
