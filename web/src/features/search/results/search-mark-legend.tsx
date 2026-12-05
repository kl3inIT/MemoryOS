import { MatchKindBadge } from "@/features/documents/match-kind-badge";
import { LegendPopover, LegendRow } from "@/features/preview/legend/highlight-legend";
import { useAppTranslation } from "@/i18n/use-app-translation";
import { cn } from "@/lib/utils";

/** How a result's excerpt marks the whole question; the legend's sample is drawn with the same classes. */
export const PHRASE_MARK =
  "rounded-sm bg-pdf-highlight box-decoration-clone px-0.5 font-semibold text-content-document";

/** How a result's excerpt marks a word of the question found alone. */
export const WORD_MARK =
  "bg-transparent font-medium text-content-primary underline decoration-evidence-highlight-border decoration-2 underline-offset-3";

/**
 * How to read a result: each match badge with the mark its excerpt carries. The whole question is filled, a lone
 * word underlined, and a match by meaning has nothing to mark on the card; the opened original lightly marks its
 * sentences closest in meaning.
 */
export function SearchMarkLegend() {
  const ui = useAppTranslation();
  const sample = (className?: string) => (
    <span aria-hidden="true" className="font-secondary-body text-content-secondary">
      <mark className={cn(className ?? "bg-transparent text-content-secondary")}>
        {ui("chữ mẫu")}
      </mark>
    </span>
  );
  return (
    <LegendPopover
      trigger="text"
      label={ui("Chú thích")}
      tooltip={ui("Ý nghĩa các màu tô vàng")}
      title={ui("Cách đọc kết quả")}
      notes={[ui("Kết quả chỉ gồm tài liệu bạn được phép xem.")]}
    >
      <LegendRow
        sample={sample(PHRASE_MARK)}
        label={<MatchKindBadge kind="exact" />}
        detail={ui("Tài liệu có nguyên câu bạn tìm.")}
      />
      <LegendRow
        sample={sample(WORD_MARK)}
        label={<MatchKindBadge kind="partial" />}
        detail={ui("Chỉ có một số từ, được gạch chân.")}
      />
      <LegendRow
        sample={sample()}
        label={<MatchKindBadge kind="none" />}
        detail={ui(
          "Không trùng chữ nhưng cùng ý; khi mở tài liệu, câu gần nghĩa nhất được tô nhạt.",
        )}
      />
    </LegendPopover>
  );
}
