package io.memoryos.ingestion.extraction;

import io.memoryos.document.DocumentContent;
import io.memoryos.document.ExtractionException;
import io.memoryos.document.ExtractionFailure;
import org.jspecify.annotations.Nullable;

/**
 * One OCR connection reading scans and images. Its failures stand: a scan is never handed to Docling's OCR or the
 * native reader instead, whose misread amounts would be indexed as if they were right (MEM-192).
 */
interface OcrReader extends AutoCloseable {
    /** Whether an image of this type is this reader's; a scanned PDF always is. */
    boolean readsImage(String mediaType);

    /**
     * @param layout the PDF's pages; null for an image
     * @param lines whether to also locate each text line, so Search's reader can mark the line that holds a
     *        question; only a Source document's citations are read that way. A reader that cannot locate lines
     *        reads the document without them.
     * @return the document, or null when the input holds no text at all (a photograph)
     */
    @Nullable DocumentContent read(PaddleOcrVlClient.Input input, @Nullable PdfLayout layout, String filename,
            String mediaType, long maxInput, boolean lines) throws ExtractionException;

    /** A blank result is malformed, as it is for Docling: an index entry that answers nothing is not a success. */
    default DocumentContent extract(PaddleOcrVlClient.Input input, @Nullable PdfLayout layout, String filename,
            String mediaType, long maxInput, boolean lines) throws ExtractionException {
        var content = read(input, layout, filename, mediaType, maxInput, lines);
        if (content == null) throw DocumentAssembly.failure(ExtractionFailure.MALFORMED);
        return content;
    }

    /** The connection's figure model, which also reads the pictures of the documents Docling reads; null for none. */
    default FigureReading.@Nullable FigureModel figureModel() { return null; }

    @Override void close();
}
