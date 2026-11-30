package io.memoryos.ingestion.extraction;

import io.memoryos.document.ExtractedDocument.Block;
import io.memoryos.document.ExtractedDocument.Line;
import io.memoryos.document.ExtractedDocument.Location;
import io.memoryos.document.ExtractedDocument.Page;
import java.io.IOException;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.jspecify.annotations.Nullable;

/**
 * A PDF whose text pages are read from their text layer and whose scanned pages by the OCR reader (#976): each kind
 * of page is copied into a PDF of its own for its reader, and both readers' blocks are put back on their pages.
 */
final class ScannedPages {
    private ScannedPages() {}

    /**
     * Writes the given pages of {@code source} as a PDF of their own, in their order. Each copy carries its CropBox,
     * MediaBox, resources and {@code /Rotate} itself, since a page that inherited them from its page tree would lose
     * them in another tree; PDFBox's {@code Splitter.processPage} copies the same four for the same reason.
     *
     * @param pages page numbers from 1
     */
    static void write(PDDocument source, List<Integer> pages, OutputStream out) throws IOException {
        try (var part = new PDDocument()) {
            for (int number : pages) {
                var page = source.getPage(number - 1);
                var copy = part.importPage(page);
                copy.setCropBox(page.getCropBox());
                copy.setMediaBox(page.getMediaBox());
                copy.setResources(page.getResources());
                copy.setRotation(page.getRotation());
            }
            part.save(out);
        }
    }

    /** The blocks of both readers in page order, numbered again, and the OCR's lines given to their new blocks. */
    record Combined(List<Block> blocks, List<Line> lines) {}

    /**
     * @param text Docling's blocks on the text pages' own PDF, page {@code k} being {@code texts.get(k - 1)}
     * @param texts the text page numbers, from 1 and ascending
     * @param scans the scanned page numbers, from 1 and ascending
     * @param ocr the OCR reader's blocks and lines on the scanned pages' own PDF, page {@code k} being
     *        {@code scans.get(k - 1)}; null when those pages hold no text
     */
    static Combined combine(List<Block> text, List<Integer> texts, List<Integer> scans, OcrReader.@Nullable Reading ocr) {
        var placed = new ArrayList<Placed>(text.size() + (ocr == null ? 0 : ocr.blocks().size()));
        place(text, texts, false, placed);
        if (ocr != null) place(ocr.blocks(), scans, true, placed);
        placed.sort(Comparator.comparingInt(Placed::page).thenComparingInt(Placed::order));
        var blocks = new ArrayList<Block>(placed.size());
        Map<Integer, Integer> renumbered = new HashMap<>();
        for (Placed item : placed) {
            var block = item.block();
            if (item.scanned()) renumbered.put(block.index(), blocks.size());
            blocks.add(new Block(blocks.size(), block.kind(), block.text(), block.headingLevel(), block.locations(),
                    block.table(), block.sheetName(), block.image()));
        }
        var lines = new ArrayList<Line>();
        if (ocr != null) {
            for (Line line : ocr.lines()) {
                Integer block = renumbered.get(line.block());
                if (block == null || line.pageNo() > scans.size()) continue;
                lines.add(new Line(block, scans.get(line.pageNo() - 1), line.text(), line.bbox()));
            }
        }
        return new Combined(blocks, lines);
    }

    /**
     * Each page's size: Docling's for the text pages it read, as it does for a text PDF, and the admission pass's for
     * the scanned pages, as the OCR reader's document has.
     *
     * @param docling Docling's pages of the text pages' own PDF
     * @param sizes every page of the document, from {@link PdfLayout#sizes()}
     */
    static List<Page> pages(List<Page> docling, List<Integer> texts, List<Page> sizes) {
        var result = new ArrayList<>(sizes);
        for (Page page : docling) {
            if (page.pageNo() < 1 || page.pageNo() > texts.size()) continue;
            int number = texts.get(page.pageNo() - 1);
            result.set(number - 1, new Page(number, page.width(), page.height()));
        }
        return result;
    }

    /** A block keeps its reader's order; one without a page follows the block before it. */
    private static void place(List<Block> read, List<Integer> numbers, boolean scanned, List<Placed> placed) {
        int page = numbers.isEmpty() ? 1 : numbers.getFirst();
        for (Block block : read) {
            var locations = block.locations().stream().map(l -> onPage(l, numbers)).toList();
            Integer first = locations.stream().map(Location::pageNo).filter(p -> p != null).min(Integer::compare)
                    .orElse(null);
            if (first != null) page = first;
            placed.add(new Placed(page, placed.size(), new Block(block.index(), block.kind(), block.text(),
                    block.headingLevel(), locations, block.table(), block.sheetName(), block.image()), scanned));
        }
    }

    /** {@code scanned} is whether the block came from the OCR reader, whose line numbers name its own blocks. */
    private record Placed(int page, int order, Block block, boolean scanned) {}

    private static Location onPage(Location location, List<Integer> numbers) {
        Integer page = location.pageNo();
        if (page == null || page < 1 || page > numbers.size()) return location;
        return new Location(numbers.get(page - 1), location.bbox(), location.sheetIndex(), location.sheetName(),
                location.visibility(), location.tabId(), location.section(), location.startIndex(), location.endIndex());
    }
}
