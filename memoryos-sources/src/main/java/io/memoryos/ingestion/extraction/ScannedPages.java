package io.memoryos.ingestion.extraction;

import io.memoryos.document.ExtractedDocument.Block;
import io.memoryos.document.ExtractedDocument.Line;
import io.memoryos.document.ExtractedDocument.Location;
import java.io.IOException;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.jspecify.annotations.Nullable;

/**
 * A PDF whose text pages are read from their text layer and whose scanned pages by the OCR reader (#976): the scanned
 * pages are copied into a PDF of their own for the OCR reader, and its blocks are put back on their pages among the
 * text layer's.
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
     * @param text the text layer's blocks of the whole document; a block that lies only on scanned pages is the
     *        text layer's reading of a scan's margin and is dropped
     * @param scans the scanned page numbers, from 1 and ascending
     * @param ocr the OCR reader's blocks and lines on the scanned pages' own PDF, page {@code k} being
     *        {@code scans.get(k - 1)}; null when those pages hold no text
     */
    static Combined combine(List<Block> text, List<Integer> scans, OcrReader.@Nullable Reading ocr) {
        var scanned = new HashSet<>(scans);
        var placed = new ArrayList<Placed>(text.size() + (ocr == null ? 0 : ocr.blocks().size()));
        int page = 1;
        for (Block block : text) {
            Integer first = firstPage(block.locations());
            if (first != null && block.locations().stream().allMatch(l -> l.pageNo() == null || scanned.contains(l.pageNo()))) {
                continue;
            }
            if (first != null) page = first;
            placed.add(new Placed(page, placed.size(), block, false));
        }
        if (ocr != null) {
            page = scans.getFirst();
            for (Block block : ocr.blocks()) {
                var locations = block.locations().stream().map(l -> onPage(l, scans)).toList();
                Integer first = firstPage(locations);
                if (first != null) page = first;
                placed.add(new Placed(page, placed.size(), new Block(block.index(), block.kind(), block.text(),
                        block.headingLevel(), locations, block.table(), block.sheetName(), block.image()), true));
            }
        }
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

    /** {@code scanned} is whether the block came from the OCR reader, whose line numbers name its own blocks. */
    private record Placed(int page, int order, Block block, boolean scanned) {}

    private static @Nullable Integer firstPage(List<Location> locations) {
        return locations.stream().map(Location::pageNo).filter(p -> p != null).min(Integer::compare).orElse(null);
    }

    private static Location onPage(Location location, List<Integer> scans) {
        Integer page = location.pageNo();
        if (page == null || page < 1 || page > scans.size()) return location;
        return new Location(scans.get(page - 1), location.bbox(), location.sheetIndex(), location.sheetName(),
                location.visibility(), location.tabId(), location.section(), location.startIndex(), location.endIndex());
    }
}
