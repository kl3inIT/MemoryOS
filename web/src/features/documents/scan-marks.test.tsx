import { screen, waitFor } from "@testing-library/react";
import { useEffect, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "@/i18n/index";
import { layOutPage, openResult } from "@/test/search-reader";

// jsdom runs neither pdf.js nor its worker: a scan of twenty pages opens, and no page of it holds text.
vi.mock("react-pdf", () => ({
  Document: ({
    children,
    onLoadSuccess,
  }: {
    children?: ReactNode;
    onLoadSuccess?: (document: { numPages: number }) => void;
  }) => {
    useEffect(() => onLoadSuccess?.({ numPages: 20 }), [onLoadSuccess]);
    return children;
  },
  Page: ({
    onLoadSuccess,
    onRenderSuccess,
  }: {
    onLoadSuccess?: (page: unknown) => void;
    onRenderSuccess?: () => void;
  }) => {
    useEffect(() => {
      onLoadSuccess?.({
        view: [0, 0, 600, 800],
        rotate: 0,
        getTextContent: () => Promise.resolve({ items: [], styles: {} }),
        getViewport: () => ({ transform: [1, 0, 0, -1, 0, 800], width: 600 }),
      });
      onRenderSuccess?.();
    }, [onLoadSuccess, onRenderSuccess]);
    return <canvas />;
  },
  pdfjs: { version: "0", PDFDataRangeTransport: class {} },
}));
vi.mock("@/features/preview/readers/pdf/loading/pdf-reader-worker", () => ({
  useReaderWorker: () => ({}),
}));

let takeBack: () => void;
beforeEach(async () => {
  await i18n.changeLanguage("vi");
  takeBack = layOutPage();
});
afterEach(() => {
  takeBack();
  vi.unstubAllGlobals();
});

/** The passage of the owner's report: one sentence on page 14, under the heading the question may be about. */
const TITLE = "Báo cáo tài chính (bản scan).pdf";
const passage = {
  ordinal: 3,
  content: [
    `Title: ${TITLE}`,
    "Section: 4. Chu kỳ sản xuất kinh doanh thông thường",
    "",
    "Chu kỳ hoạt động của Công ty thường không quá 12 tháng.",
  ].join("\n"),
  provenanceJson: JSON.stringify([
    { page_no: 14, bbox: { l: 60, t: 100, r: 540, b: 130, coord_origin: "TOPLEFT" } },
  ]),
};
/** The same sentence as the OCR's line reading gives it, its diacritics dropped. */
const line = {
  pageNo: 14,
  text: "Chu ky hoat dong cua Cong ty thuong khong qua 12 thang.",
  coordOrigin: "TOPLEFT",
  frameWidth: null,
  frameHeight: null,
  points: [
    [62, 104],
    [538, 104],
    [538, 126],
    [62, 126],
  ],
};

async function open(query: string, lines: readonly unknown[] = [line]) {
  const reader = openResult({
    title: TITLE,
    mediaType: "application/pdf",
    passages: [passage],
    query,
    matched: [3],
    original: () => new Blob(["%PDF-"], { type: "application/pdf" }),
    lines,
  });
  const region = () => reader.dialog.querySelector<HTMLElement>('[data-slot="pdf-citation-box"]');
  // The readers' code is a chunk of its own, loaded when the original is first shown.
  await waitFor(() => expect(region()).not.toBeNull(), { timeout: 20_000 });
  return {
    ...reader,
    region,
    filled: () =>
      reader.dialog.querySelectorAll(
        '[data-slot="pdf-citation-box"].bg-pdf-highlight, [data-slot="pdf-citation-box"] .fill-pdf-highlight',
      ),
    /** The shares of the line the marks of the question take. */
    marks: (kind: "whole" | "word") =>
      [...reader.dialog.querySelectorAll(`[data-mark="${kind}"] polyline`)].map((mark) =>
        mark
          .getAttribute("points")!
          .split(" ")
          .map((point) => Number(point.split(",")[0])),
      ),
  };
}

/** Where a word of the OCR's line starts and ends, as the mark's share of the region (60 to 540, drawn 2 px wider). */
function shares(word: string) {
  const at = line.text.indexOf(word);
  const width = 480 * 0.6 + 4;
  const place = (index: number) => ((62 + (476 * index) / line.text.length - 60) * 0.6 + 2) / width;
  return [place(at), place(at + word.length)];
}

describe("a scanned PDF opened from Search", () => {
  it("marks exactly the words a partial match holds, in the line the OCR read without diacritics", async () => {
    const reader = await open("chu kỳ thanh toán của Công ty");

    expect(reader.label()).toBe("partial");
    await waitFor(() => expect(reader.status()).toBe("Đã đánh dấu"));
    const marks = reader.marks("word");
    const words = ["Chu", "ky", "cua", "Cong", "ty"];
    expect(marks).toHaveLength(words.length);
    words.forEach((word, index) => {
      const [start, end] = shares(word);
      expect(marks[index]![0]).toBeCloseTo(start!, 2);
      expect(marks[index]![1]).toBeCloseTo(end!, 2);
    });
    // The line alone takes the light mark.
    expect(reader.filled()).toHaveLength(1);
  }, 30_000);

  it("marks the whole question of an exact match", async () => {
    const reader = await open("không quá 12 tháng");
    expect(reader.label()).toBe("exact");
    await waitFor(() => expect(reader.status()).toBe("Đã đánh dấu"));
    expect(reader.marks("whole")).toHaveLength(1);
  }, 30_000);

  it.each([
    ["with their diacritics", "Chu kỳ hoạt động của Công ty thường không quá 12 tháng."],
    ["without them", line.text],
  ])(
    "marks no other word that differs only by its diacritics, in lines read %s",
    async (_, text) => {
      // The passage holds "chu" and "kỳ", and "quá", not "quả".
      const reader = await open("kết quả chu kỳ", [{ ...line, text }]);

      expect(reader.label()).toBe("partial");
      await waitFor(() => expect(reader.status()).toBe("Đã đánh dấu"));
      expect(reader.marks("word")).toHaveLength(2);
    },
    30_000,
  );

  it("marks a word the OCR misread by a diacritic, at the place of the passage that holds it", async () => {
    const reader = await open("không quá 12 tháng", [
      { ...line, text: "Chu kỳ hoạt động của Công ty thường không quả 12 tháng." },
    ]);

    expect(reader.label()).toBe("exact");
    await waitFor(() => expect(reader.status()).toBe("Đã đánh dấu"));
    expect(reader.marks("whole")).toHaveLength(1);
    expect(reader.marks("word")).toHaveLength(0);
  }, 30_000);

  it("says the words are not located when its lines hold only words that differ by their diacritics", async () => {
    const reader = await open("chu kỳ", [{ ...line, text: "Chủ kỷ niệm" }]);

    expect(reader.label()).toBe("exact");
    await waitFor(() => expect(reader.status()).toBe("Chưa định vị được từ"));
    expect(reader.region()).toHaveAttribute("data-variant", "outline");
    expect([reader.marks("whole"), reader.marks("word")]).toEqual([[], []]);
  }, 30_000);

  it.each([
    ["only in the heading", "sản xuất kinh doanh", "none"],
    ["only in the title", "báo cáo tài chính", "title"],
    ["nowhere, so it was found by its meaning", "vay ngân hàng", "none"],
  ])(
    "does not call a match whose question lies %s partial, and only outlines it",
    async (_, query, kind) => {
      const reader = await open(query);

      expect(reader.label()).toBe(kind);
      await waitFor(() => expect(reader.status()).toBe("Chỉ khoanh đoạn"));
      expect(reader.region()).toHaveAttribute("data-variant", "outline");
      expect(reader.filled()).toHaveLength(0);
    },
    30_000,
  );

  it("says the words are not located, and fills nothing, when the scan has no located lines", async () => {
    const reader = await open("chu kỳ hoạt động", []);

    expect(reader.label()).toBe("exact");
    await waitFor(() => expect(reader.status()).toBe("Chưa định vị được từ"));
    expect(reader.region()).toHaveAttribute("data-variant", "outline");
    expect(reader.filled()).toHaveLength(0);
    expect(screen.queryByText("Đã đánh dấu")).toBeNull();
  }, 30_000);
});
