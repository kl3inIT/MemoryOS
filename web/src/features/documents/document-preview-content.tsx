import { cn } from "@/lib/utils";
import { useAppTranslation } from "@/i18n/use-app-translation";
import { useEffect, useRef, useState } from "react";
import {
  firstDrawn,
  paintCitations,
  placeCitations,
  placementStatus,
  placeQuery,
  revealRange,
  type CitationConfidence,
  type CitationPlacement,
} from "@/features/preview/paint/citation-highlight";
import {
  matchKind,
  normalizeForMatch,
  wordsExpected,
} from "@/features/preview/matching/preview-highlight";
import { Button } from "@/components/ui/button";
import type { DocumentReading } from "./document-reading";
import { passageBody, withoutColumnLabels } from "./passage";
import type { DocumentSelection } from "./document-preview-dialog";

const NO_SENTENCES: readonly string[] = [];

export function DocumentPreviewContent({
  selection,
  variant = "search",
  reading,
  meaning = NO_SENTENCES,
  hideMatches = false,
  onPlaced,
}: {
  selection: DocumentSelection;
  variant?: "search" | "chat";
  /** Shared with the original view, so both show the same match and the highlight follows the citation. */
  reading: DocumentReading;
  /** The selected passage's sentences closest in meaning to the question, for a passage holding none of it. */
  meaning?: readonly string[];
  /** The citation rail already lists the matches, so the footer does not repeat them. */
  hideMatches?: boolean;
  /** What became of the selected passage's marks, once its passages have been read or could not be. */
  onPlaced?: (found: CitationConfidence) => void;
}) {
  const ui = useAppTranslation();
  const { activeMatchIndex, activeMatch, from, detail } = reading;
  const contentRef = useRef<HTMLDivElement>(null);
  const matchingPassageRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (detail.data && from === activeMatch?.from && matchingPassageRef.current) {
      matchingPassageRef.current.scrollIntoView({ block: "center" });
    } else if (detail.data && contentRef.current) {
      contentRef.current.scrollTop = 0;
    }
  }, [activeMatch?.matchingOrdinal, activeMatch?.from, from, detail.data]);

  // The question is marked inside the selected passage, in the three marks every original draws, and the passage is
  // only outlined; it is filled only when no question was asked (Chat). A passage that holds none of the question has
  // its sentences closest in meaning marked, when there are any. A link that carries the question and no passage
  // (`/search?doc=…&q=…`) marks it in every passage shown.
  const terms = variant === "search" ? selection.terms : undefined;
  const asked = Boolean(terms?.phrase.trim());
  const [marked, setMarked] = useState(false);
  // The passages and the mark in them the reader was last taken to, so marking them again leaves them where they are.
  const revealed = useRef<{ data: unknown; match: unknown; mark: string }>(undefined);
  const report = useRef(onPlaced);
  useEffect(() => {
    report.current = onPlaced;
  }, [onPlaced]);
  const { isError } = detail;
  useEffect(() => {
    if (isError) report.current?.("none");
  }, [isError]);
  useEffect(() => {
    const root = contentRef.current;
    if (!root || !detail.data || !terms?.phrase.trim()) {
      setMarked(false);
      return undefined;
    }
    const scope = activeMatch ? "[aria-current='true'] [data-passage-body]" : "[data-passage-body]";
    const bodies = root.querySelectorAll<HTMLElement>(scope);
    // Another page of passages is shown: the selected one keeps what was found of it.
    if (activeMatch && !bodies.length && from !== activeMatch.from) {
      setMarked(false);
      return undefined;
    }
    const placements = [...bodies].map((body) =>
      placeQuery(
        body,
        terms,
        activeMatch ? meaning : undefined,
        !activeMatch || wordsExpected(activeMatch.kind),
      ),
    );
    const joined: CitationPlacement = {
      confidence: bodies.length ? "exact" : "none",
      marks: placements.flatMap((placement) => placement.marks ?? []),
      focus: placements.flatMap((placement) => placement.focus ?? []),
      meaning: placements.flatMap((placement) => placement.meaning ?? []),
    };
    const found = Boolean(joined.marks?.length);
    setMarked(found);
    const painted = found || Boolean(joined.meaning?.length);
    const release = painted ? paintCitations([joined], 0) : undefined;
    if (activeMatch) report.current?.(placementStatus(joined, activeMatch.kind));
    const first = firstDrawn(joined);
    const last = revealed.current;
    if (
      first &&
      !(
        last?.data === detail.data &&
        last?.match === activeMatch &&
        last?.mark === first.toString()
      )
    ) {
      revealed.current = { data: detail.data, match: activeMatch, mark: first.toString() };
      revealRange(first);
    }
    return release;
  }, [terms, meaning, detail.data, activeMatch, from]);
  // #1006: a Chat citation's verified evidence is a sentence or row of its passage. The passage is selected only once
  // the server confirmed its text, and only that sentence or row is marked, where it is found exactly in it.
  const evidence = activeMatch?.range ? (reading.citations[activeMatchIndex] ?? "") : undefined;
  useEffect(() => {
    const root = contentRef.current;
    if (!root || !detail.data || !evidence) return undefined;
    const body = root.querySelector<HTMLElement>("[aria-current='true'] [data-passage-body]");
    if (!body) return undefined;
    const [placement] = placeCitations(body, [evidence]);
    if (!placement?.range || placement.confidence !== "exact") return undefined;
    const release = paintCitations([placement], 0);
    // Only in the evidence's own window: a reader who paged to another one stays where they paged to.
    if (from === activeMatch?.from) revealRange(placement.range);
    return release;
  }, [evidence, detail.data, from, activeMatch?.from]);
  // A passage holding none of the question says why it was found: the title holds it, or its meaning is close.
  const titled = Boolean(
    terms?.phrase.trim() && matchKind(normalizeForMatch(selection.title), terms) !== "none",
  );

  return (
    <>
      <div
        ref={contentRef}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4 sm:px-6"
        aria-busy={detail.isPending}
      >
        {detail.isPending ? (
          <p role="status" className="py-12 text-center font-main-ui-body text-content-secondary">
            {ui("Đang tải nội dung tài liệu…")}
          </p>
        ) : detail.isError || !detail.data ? (
          <div
            role="alert"
            className="rounded-xl bg-status-danger-surface p-4 text-status-danger-content"
          >
            <p className="font-main-ui-body">
              {ui("Tài liệu không còn khả dụng hoặc đã thay đổi. Hãy tìm lại phiên bản hiện tại.")}
            </p>
          </div>
        ) : (
          <div className={cn("flex flex-col", variant !== "chat" && "gap-4")}>
            {detail.data.passages.map((passage) => {
              const isMatch =
                !!activeMatch &&
                (evidence === undefined || evidence !== "") &&
                passage.ordinal >= activeMatch.matchingOrdinal &&
                passage.ordinal <= (activeMatch.matchingEndOrdinal ?? activeMatch.matchingOrdinal);
              return (
                <article
                  key={passage.ordinal}
                  ref={
                    passage.ordinal === activeMatch?.matchingOrdinal
                      ? matchingPassageRef
                      : undefined
                  }
                  aria-current={isMatch ? "true" : undefined}
                  aria-label={isMatch ? ui("Đoạn được chọn") : undefined}
                  data-marked={isMatch && marked ? "true" : undefined}
                  className={
                    isMatch
                      ? variant === "chat"
                        ? cn(
                            "scroll-m-8 border-l-2 border-evidence-highlight-border px-4 py-3",
                            evidence === undefined && "bg-evidence-highlight-surface",
                          )
                        : cn(
                            "scroll-m-8 rounded-xl border border-evidence-highlight-border/60 p-4",
                            marked || asked
                              ? "bg-surface-base"
                              : "bg-evidence-highlight-surface/50",
                          )
                      : variant === "chat"
                        ? "px-4 py-3"
                        : "border-t border-border-subtle pt-4 first:border-0 first:pt-0"
                  }
                >
                  {isMatch && variant !== "chat" ? (
                    <p className="mb-2 font-secondary-action text-content-muted">
                      {asked && !marked && !(activeMatch?.kind && wordsExpected(activeMatch.kind))
                        ? titled
                          ? ui("Khớp tiêu đề")
                          : ui("Liên quan về nghĩa")
                        : ui("Đoạn được chọn")}
                    </p>
                  ) : null}
                  <p
                    data-passage-body=""
                    className={cn(
                      "break-words whitespace-pre-wrap text-content-primary",
                      variant === "chat" ? "text-sm leading-7" : "font-main-content-body",
                    )}
                  >
                    {withoutColumnLabels(passageBody(passage.content)).trim()}
                  </p>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {variant === "chat" && activeMatch && from !== activeMatch.from && (
        <div className="shrink-0 border-t border-border-subtle px-5 py-2">
          <Button size="sm" prominence="internal" onClick={() => reading.page(activeMatch.from)}>
            {ui("Về đoạn trích dẫn")}
          </Button>
        </div>
      )}

      {/* One footer row: match switcher (segmented, like the evidence tabs) and passage paging. */}
      {(selection.matches.length > 1 && !hideMatches) ||
      (!detail.isPending && !detail.isError && detail.data) ? (
        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border-subtle px-5 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] sm:px-6">
          {selection.matches.length > 1 && !hideMatches ? (
            <nav
              aria-label={ui("Các đoạn khớp")}
              className="inline-flex max-w-full gap-0.5 overflow-x-auto rounded-lg bg-surface-sunken p-0.5"
            >
              {selection.matches.map((match, index) => (
                <button
                  key={match.matchingOrdinal}
                  type="button"
                  aria-current={index === activeMatchIndex ? "true" : undefined}
                  className="inline-flex h-7 shrink-0 cursor-pointer items-center rounded-md px-2.5 font-secondary-action text-content-muted transition duration-150 outline-none hover:text-content-primary focus-visible:ring-3 focus-visible:ring-focus-ring/40 aria-[current]:bg-surface-base aria-[current]:text-content-primary aria-[current]:shadow-xs motion-reduce:transition-none"
                  onClick={() => reading.select(index)}
                >
                  {ui("Đoạn")} {index + 1}
                </button>
              ))}
            </nav>
          ) : (
            <span aria-hidden="true" />
          )}
          {!detail.isPending && !detail.isError && detail.data ? (
            <div className="ml-auto flex items-center gap-1.5">
              <Button
                size="sm"
                prominence="secondary"
                disabled={from === 0}
                onClick={() => reading.page(Math.max(0, from - 20))}
              >
                {ui("Phần trước")}
              </Button>
              <Button
                size="sm"
                prominence="secondary"
                disabled={!detail.data.hasMore}
                onClick={() => reading.page(from + 20)}
              >
                {ui("Phần tiếp")}
              </Button>
            </div>
          ) : null}
        </footer>
      ) : null}
    </>
  );
}
