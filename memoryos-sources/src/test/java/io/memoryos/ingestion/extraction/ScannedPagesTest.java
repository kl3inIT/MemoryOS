package io.memoryos.ingestion.extraction;

import static org.junit.jupiter.api.Assertions.assertEquals;

import io.memoryos.document.ExtractedDocument.Block;
import io.memoryos.document.ExtractedDocument.BoundingBox;
import io.memoryos.document.ExtractedDocument.CoordOrigin;
import io.memoryos.document.ExtractedDocument.Kind;
import io.memoryos.document.ExtractedDocument.Line;
import io.memoryos.document.ExtractedDocument.Location;
import java.io.ByteArrayOutputStream;
import java.util.List;
import java.util.Map;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.junit.jupiter.api.Test;

/** #976: a PDF's scanned pages travel alone to the OCR reader and come back to their own pages. */
class ScannedPagesTest {
    private static final BoundingBox LINE = new BoundingBox(1, 1, 5, 2, CoordOrigin.TOPLEFT, 10.0, 10.0,
            List.of(List.of(1.0, 1.0), List.of(5.0, 1.0), List.of(5.0, 2.0), List.of(1.0, 2.0)));

    @Test
    void ocrBlocksTakeTheirPagesAmongTheTextLayersAndTheirLinesFollowThem() {
        // Pages 2 and 4 of five are scans; the text layer read a page number on page 2.
        var text = List.of(block(0, "first", 1), block(1, "7", 2), block(2, "third", 3), block(3, "fifth", 5));
        var ocr = new OcrReader.Reading(List.of(block(0, "scan two", 1), block(1, "scan four", 2)),
                List.of(new Line(1, 2, "scan four", LINE), new Line(0, 1, "scan two", LINE)),
                Map.of("parser", "paddleocr-vl"));

        var combined = ScannedPages.combine(text, List.of(2, 4), ocr);

        assertEquals(List.of("first", "scan two", "third", "scan four", "fifth"),
                combined.blocks().stream().map(Block::text).toList());
        assertEquals(List.of(1, 2, 3, 4, 5),
                combined.blocks().stream().map(b -> b.locations().getFirst().pageNo()).toList());
        assertEquals(List.of(0, 1, 2, 3, 4), combined.blocks().stream().map(Block::index).toList());
        assertEquals(List.of(3, 1), combined.lines().stream().map(Line::block).toList());
        assertEquals(List.of(4, 2), combined.lines().stream().map(Line::pageNo).toList());
    }

    @Test
    void aTextBlockThatRunsOntoAScannedPageStaysAndOneWithoutAPlaceFollowsItsNeighbour() {
        var spanning = new Block(0, Kind.PARAGRAPH, "runs on", null,
                List.of(Location.page(1, null), Location.page(2, null)), null, null, null);
        var unplaced = new Block(1, Kind.PARAGRAPH, "no place", null, List.of(), null, null, null);

        var combined = ScannedPages.combine(List.of(spanning, unplaced, block(2, "three", 3)), List.of(2), null);

        assertEquals(List.of("runs on", "no place", "three"), combined.blocks().stream().map(Block::text).toList());
        assertEquals(List.of(), combined.lines());
    }

    @Test
    void theScannedPagesKeepTheBoxAndTurnTheyInheritedFromTheirPageTree() throws Exception {
        byte[] bytes;
        try (var pdf = new PDDocument(); var out = new ByteArrayOutputStream()) {
            for (int page = 0; page < 3; page++) pdf.addPage(new PDPage(PDRectangle.A4));
            // Page 3 inherits a landscape MediaBox and a quarter turn from the page tree.
            var third = pdf.getPage(2);
            third.getCOSObject().removeItem(COSName.MEDIA_BOX);
            pdf.getPages().getCOSObject().setItem(COSName.MEDIA_BOX, new PDRectangle(842, 595).getCOSArray());
            pdf.getPages().getCOSObject().setInt(COSName.ROTATE, 90);
            pdf.save(out);
            bytes = out.toByteArray();
        }
        var scans = new ByteArrayOutputStream();
        try (var pdf = Loader.loadPDF(bytes)) {
            ScannedPages.write(pdf, List.of(1, 3), scans);
        }
        try (var part = Loader.loadPDF(scans.toByteArray())) {
            assertEquals(2, part.getNumberOfPages());
            assertEquals(PDRectangle.A4.getWidth(), part.getPage(0).getMediaBox().getWidth(), 0.01);
            assertEquals(842, part.getPage(1).getMediaBox().getWidth(), 0.01);
            assertEquals(90, part.getPage(1).getRotation());
        }
    }

    private static Block block(int index, String text, int page) {
        return new Block(index, Kind.PARAGRAPH, text, null, List.of(Location.page(page, null)), null, null, null);
    }
}
