package io.memoryos.ingestion.extraction;

import io.memoryos.document.DocumentContent;
import io.memoryos.document.ExtractedDocument.Block;
import io.memoryos.document.ExtractedDocument.Line;
import io.memoryos.document.ExtractionException;
import io.memoryos.document.ExtractionFailure;
import java.util.List;
import java.util.Map;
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

    /**
     * What a reader read from a PDF's pages before it is published, so another reader's pages can join it.
     *
     * @param blocks located on the pages of the PDF it was given, from 1
     * @param metadata the reader's {@code parser} and {@code parser_configuration}
     */
    record Reading(List<Block> blocks, List<Line> lines, Map<String, String> metadata) {
        public Reading {
            blocks = List.copyOf(blocks);
            lines = List.copyOf(lines);
            metadata = Map.copyOf(metadata);
        }
    }

    /**
     * Reads a PDF's pages without publishing them.
     *
     * @return what was read, or null when the pages hold no text at all
     */
    @Nullable Reading readPages(PaddleOcrVlClient.Input input, PdfLayout layout, long maxInput, boolean lines)
            throws ExtractionException;

    /** A blank result is malformed, as it is for Docling: an index entry that answers nothing is not a success. */
    default DocumentContent extract(PaddleOcrVlClient.Input input, @Nullable PdfLayout layout, String filename,
            String mediaType, long maxInput, boolean lines) throws ExtractionException {
        var content = read(input, layout, filename, mediaType, maxInput, lines);
        if (content == null) throw DocumentAssembly.failure(ExtractionFailure.MALFORMED);
        return content;
    }

    @Override void close();
}
