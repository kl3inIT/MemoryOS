package io.memoryos.ingestion.extraction;

import io.memoryos.ai.AiException;
import io.memoryos.document.ExtractedDocument.Block;
import io.memoryos.document.ExtractedDocument.Kind;
import io.memoryos.document.ExtractionException;
import io.memoryos.document.ExtractionFailure;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;
import javax.imageio.ImageIO;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.io.RandomAccessReadBuffer;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.rendering.ImageType;
import org.apache.pdfbox.rendering.PDFRenderer;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Reads a layout's chart and picture blocks with the vision model the Tenant's PaddleOCR-VL connection names (#1055):
 * PaddleOCR-VL's blocks cropped from their page as the service read it, and Docling's pictures as Docling embedded
 * them. Each is sent in one call, a block after another, never retried. A block the model reads as a chart becomes a
 * paragraph at the same position, page and box, its caption first, so it is chunked and cited like any other passage.
 * A block the model calls "not a chart", answers nothing for, refuses or fails on, or one past {@link #MAX_FIGURES},
 * stays the empty picture block it was, and the reason is logged and counted.
 */
final class FigureReading {
    /** The model's reading of one picture. */
    @FunctionalInterface
    interface FigureText {
        String read(byte[] picture, String mediaType, @Nullable String caption);
    }

    /** A connection's figure model and what names it in {@code parser_configuration}. */
    record FigureModel(String name, FigureText text) {}

    /** A picture block to read: its index, its page from 1 for the logs (0 when it has none) and its caption. */
    record Figure(int block, int page, @Nullable String caption) {}

    /** The picture of a figure as sent to the model. */
    record Picture(byte[] bytes, String mediaType) {}

    /** Each figure's picture, by its place in the list; null when it cannot be had. */
    interface Pictures extends AutoCloseable {
        @Nullable Picture picture(int at) throws IOException;
        @Override default void close() {}
    }

    /** The blocks with every figure the model read in place of its picture, and how many it read. */
    record Read(List<Block> blocks, int count) {}

    /** Why a figure block stays without text. */
    enum Unread { NOT_A_CHART, EMPTY, REFUSED, FAILED, TOO_LARGE, UNRENDERABLE, CAP }

    private static final Logger LOG = LoggerFactory.getLogger(FigureReading.class);
    /** The most figure blocks one document sends to the model; a report has a few dozen charts at most. */
    static final int MAX_FIGURES = 20;
    /** Enough for a chart's smallest label at the sizes reports print them. */
    private static final float DPI = 200;
    /** Providers refuse or resize a picture beyond a few megabytes. */
    static final int MAX_PICTURE_BYTES = 4_194_304;
    private static final Pattern KIND = Pattern.compile("(?im)^[^a-z\\n]*kind\\s*:(.*)$");

    private FigureReading() {}

    /** @param provider the event prefix of the provider's logs, such as {@code docling} */
    static Read read(List<Block> blocks, List<Figure> figures, Pictures pictures, FigureText model, String provider)
            throws ExtractionException {
        if (figures.isEmpty()) return new Read(blocks, 0);
        var result = new ArrayList<>(blocks);
        var unread = new EnumMap<Unread, Integer>(Unread.class);
        int read = 0;
        try (pictures) {
            for (int at = 0; at < figures.size(); at++) {
                var figure = figures.get(at);
                if (at >= MAX_FIGURES) {
                    skip(unread, Unread.CAP, figure, provider);
                    continue;
                }
                if (Thread.currentThread().isInterrupted()) throw DocumentAssembly.failure(ExtractionFailure.TIMEOUT);
                Picture picture;
                try {
                    picture = pictures.picture(at);
                } catch (IOException | RuntimeException unrenderable) {
                    picture = null;
                }
                if (picture == null) {
                    skip(unread, Unread.UNRENDERABLE, figure, provider);
                    continue;
                }
                if (picture.bytes().length > MAX_PICTURE_BYTES) {
                    skip(unread, Unread.TOO_LARGE, figure, provider);
                    continue;
                }
                String answer;
                try {
                    answer = model.read(picture.bytes(), picture.mediaType(), figure.caption());
                } catch (AiException refused) {
                    LOG.atWarn().addKeyValue("event", provider + ".figure.refused").addKeyValue("error_code", refused.code())
                            .log("The OCR connection's figure model cannot read a block");
                    skip(unread, Unread.REFUSED, figure, provider);
                    continue;
                } catch (RuntimeException failed) {
                    if (Thread.currentThread().isInterrupted()) throw DocumentAssembly.failure(ExtractionFailure.TIMEOUT);
                    LOG.atWarn().addKeyValue("event", provider + ".figure.failed")
                            .addKeyValue("error_type", failed.getClass().getName())
                            .log("The OCR connection's figure model did not read a block");
                    skip(unread, Unread.FAILED, figure, provider);
                    continue;
                }
                String text = answer == null ? "" : answer.strip();
                if (text.isEmpty()) {
                    skip(unread, Unread.EMPTY, figure, provider);
                    continue;
                }
                if (notAChart(text)) {
                    skip(unread, Unread.NOT_A_CHART, figure, provider);
                    continue;
                }
                var block = result.get(figure.block());
                String caption = figure.caption();
                result.set(figure.block(), Block.text(block.index(), Kind.PARAGRAPH,
                        caption == null ? text : caption + "\n" + text, block.locations()));
                read++;
            }
        }
        var log = LOG.atInfo().addKeyValue("event", provider + ".figures.read").addKeyValue("figure_count", figures.size())
                .addKeyValue("read_count", read);
        for (var reason : Unread.values()) {
            log = log.addKeyValue("unread_" + reason.name().toLowerCase(Locale.ROOT) + "_count",
                    unread.getOrDefault(reason, 0));
        }
        log.log("Figure blocks read by the figure model");
        return new Read(List.copyOf(result), read);
    }

    /** The model's own verdict on its Kind line; an answer without one is a chart only if it never says otherwise. */
    static boolean notAChart(String answer) {
        var kind = KIND.matcher(answer);
        String verdict = kind.find() ? kind.group(1) : answer;
        return verdict.toLowerCase(Locale.ROOT).contains("not a chart");
    }

    private static void skip(Map<Unread, Integer> unread, Unread reason, Figure figure, String provider) {
        unread.merge(reason, 1, Integer::sum);
        LOG.atInfo().addKeyValue("event", provider + ".figure.unread").addKeyValue("reason", reason.name())
                .addKeyValue("page", figure.page()).log("A figure block is left without text");
    }

    /**
     * PaddleOCR-VL's figures cropped from each page as the service read it: a PDF page rendered as displayed, or one
     * frame of the image. Figures come in page order, so only the page of the last one is kept rendered.
     *
     * @param input the document as sent to the service: a PDF when {@code pdf}, otherwise the image
     */
    static Pictures pageCrops(List<PaddleOcrVlDocument.Figure> figures, PaddleOcrVlClient.Input input, boolean pdf) {
        var pages = PageSource.open(input, pdf);
        return new Pictures() {
            private int renderedPage = -1;
            private @Nullable BufferedImage rendered;

            @Override public @Nullable Picture picture(int at) throws IOException {
                var figure = figures.get(at);
                if (figure.page() != renderedPage) {
                    renderedPage = figure.page();
                    rendered = pages.render(renderedPage);
                }
                return rendered == null ? null : new Picture(crop(rendered, figure), "image/png");
            }

            @Override public void close() { pages.close(); }
        };
    }

    /** The figures of a PaddleOCR-VL layout as this reader takes them. */
    static List<Figure> figures(List<PaddleOcrVlDocument.Figure> figures) {
        return figures.stream().map(figure -> new Figure(figure.block(), figure.page() + 1, figure.caption())).toList();
    }

    private static byte[] crop(BufferedImage page, PaddleOcrVlDocument.Figure figure) throws IOException {
        int left = (int) Math.floor(figure.left() * page.getWidth());
        int top = (int) Math.floor(figure.top() * page.getHeight());
        int right = Math.min(page.getWidth(), (int) Math.ceil(figure.right() * page.getWidth()));
        int bottom = Math.min(page.getHeight(), (int) Math.ceil(figure.bottom() * page.getHeight()));
        if (right - left < 1 || bottom - top < 1) throw new IOException("Empty crop");
        var bytes = new ByteArrayOutputStream(262_144);
        if (!ImageIO.write(page.getSubimage(left, top, right - left, bottom - top), "png", bytes))
            throw new IOException("No PNG writer");
        return bytes.toByteArray();
    }

    /** Each page as the service read it: a PDF page rendered as displayed, or one frame of the image. */
    private abstract static class PageSource implements AutoCloseable {
        abstract @Nullable BufferedImage render(int page);
        @Override public void close() {}

        static PageSource open(PaddleOcrVlClient.Input input, boolean pdf) {
            try {
                if (pdf) {
                    PDDocument document;
                    try (var stream = input.open()) {
                        document = Loader.loadPDF(new RandomAccessReadBuffer(stream));
                    }
                    var renderer = new PDFRenderer(document);
                    return new PageSource() {
                        @Override @Nullable BufferedImage render(int page) {
                            try {
                                return renderer.renderImageWithDPI(page, DPI, ImageType.RGB);
                            } catch (IOException | RuntimeException unreadable) {
                                return null;
                            }
                        }
                        @Override public void close() {
                            try {
                                document.close();
                            } catch (IOException ignored) {
                                // Read only; nothing was written to keep.
                            }
                        }
                    };
                }
                return new PageSource() {
                    @Override @Nullable BufferedImage render(int page) {
                        try (var stream = input.open(); var image = ImageIO.createImageInputStream(stream)) {
                            var readers = image == null ? null : ImageIO.getImageReaders(image);
                            if (readers == null || !readers.hasNext()) return null;
                            var reader = readers.next();
                            try {
                                reader.setInput(image, false, true);
                                return reader.read(page);
                            } finally {
                                reader.dispose();
                            }
                        } catch (IOException | RuntimeException unreadable) {
                            return null;
                        }
                    }
                };
            } catch (IOException | RuntimeException unreadable) {
                // The service has read this document; one PDFBox cannot open leaves its figures unread, not the document.
                return new PageSource() {
                    @Override @Nullable BufferedImage render(int page) { return null; }
                };
            }
        }
    }
}
