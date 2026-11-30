package io.memoryos.ingestion.extraction;

import io.memoryos.document.ExtractedDocument.Page;
import java.io.IOException;
import java.io.InterruptedIOException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.text.PDFTextStripper;

/**
 * What one PDFBox pass learns about a PDF before it is sent anywhere: its pages as displayed, and
 * whether it carries a text layer. Admission (encryption, page limit) stays with the caller that
 * loaded the document.
 *
 * @param pages the page count
 * @param frames each page's CropBox in user space and its {@code /Rotate}, one per page
 * @param scans the numbers, from 1 and ascending, of the pages whose text layer holds fewer than
 *              {@link DoclingSourceContentExtractor#MIN_FALLBACK_CHARACTERS_PER_PDF_PAGE} non-whitespace
 *              characters; empty when the density was not measured
 */
record PdfLayout(int pages, List<Frame> frames, List<Integer> scans) {
    PdfLayout {
        frames = List.copyOf(frames);
        scans = List.copyOf(scans);
    }

    /**
     * A page's CropBox as stored: lower-left corner and size in PDF user space (y up), before
     * {@code /Rotate}, which is normalized to 0, 90, 180 or 270. The viewer receives the same box as
     * the page's {@code view}.
     */
    record Frame(double x0, double y0, double width, double height, int rotation) {}

    static PdfLayout of(PDDocument pdf, boolean measureTextLayer) throws IOException {
        int pages = pdf.getNumberOfPages();
        var frames = new ArrayList<Frame>(pages);
        for (int index = 0; index < pages; index++) {
            var page = pdf.getPage(index);
            var box = page.getCropBox();
            frames.add(new Frame(box.getLowerLeftX(), box.getLowerLeftY(), box.getWidth(), box.getHeight(),
                    Math.floorMod(page.getRotation(), 360)));
        }
        return new PdfLayout(pages, frames, measureTextLayer ? scans(pdf, pages) : List.of());
    }

    /** Every page is a scan: the OCR reader reads the document whole. */
    boolean scanned() { return pages > 0 && scans.size() == pages; }

    /** Some pages carry a text layer and some do not: each is read by the reader of its kind. */
    boolean mixed() { return !scans.isEmpty() && scans.size() < pages; }

    /** The numbers, from 1 and ascending, of the pages that are not scans. */
    List<Integer> texts() {
        var scanned = new HashSet<>(scans);
        var texts = new ArrayList<Integer>(pages - scans.size());
        for (int page = 1; page <= pages; page++) if (!scanned.contains(page)) texts.add(page);
        return texts;
    }

    /** The scanned pages alone, renumbered from 1 in their order, as a document of their own is laid out. */
    PdfLayout ofScans() {
        var kept = new ArrayList<Frame>(scans.size());
        var numbers = new ArrayList<Integer>(scans.size());
        for (int page : scans) {
            kept.add(frames.get(page - 1));
            numbers.add(numbers.size() + 1);
        }
        return new PdfLayout(scans.size(), kept, numbers);
    }

    /**
     * Each page in points as a renderer draws it: width and height swapped for a page turned by
     * {@code /Rotate} 90 or 270.
     */
    List<Page> sizes() {
        var sizes = new ArrayList<Page>(frames.size());
        for (int index = 0; index < frames.size(); index++) {
            var frame = frames.get(index);
            boolean turned = frame.rotation() == 90 || frame.rotation() == 270;
            sizes.add(new Page(index + 1, turned ? frame.height() : frame.width(),
                    turned ? frame.width() : frame.height()));
        }
        return List.copyOf(sizes);
    }

    /**
     * The pages with too little text layer to be anything but a scan, a blank page or a picture. Each is read by
     * the OCR reader and every other page from its text layer, as Docling routes OCR to the parts of a page its text
     * layer does not cover and MinerU fills only the regions that have no characters. Routing the whole document by
     * its thinnest page sent a 33-page statement with one signed cover to OCR, which then replaced the text layer's
     * exact figures with its own reading (#976). Reads every page.
     */
    private static List<Integer> scans(PDDocument pdf, int pages) throws IOException {
        var stripper = new PDFTextStripper();
        var scans = new ArrayList<Integer>();
        for (int page = 1; page <= pages; page++) {
            if (Thread.currentThread().isInterrupted()) throw new InterruptedIOException("text layer measurement interrupted");
            stripper.setStartPage(page);
            stripper.setEndPage(page);
            long characters = stripper.getText(pdf).codePoints().filter(c -> !Character.isWhitespace(c)).count();
            if (characters < DoclingSourceContentExtractor.MIN_FALLBACK_CHARACTERS_PER_PDF_PAGE) scans.add(page);
        }
        return scans;
    }
}
