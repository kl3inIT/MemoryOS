package io.memoryos.ingestion.extraction;

import ai.docling.serve.api.convert.request.options.ConvertDocumentOptions;
import ai.docling.serve.api.convert.request.options.ImageRefMode;
import ai.docling.serve.api.convert.request.options.OcrEngine;
import ai.docling.serve.api.convert.request.options.OutputFormat;
import ai.docling.serve.api.convert.request.options.TableFormerMode;
import java.net.URI;
import java.time.Duration;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import org.jspecify.annotations.NonNull;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.ConstructorBinding;

@ConfigurationProperties("memoryos.extraction.docling")
public record DoclingProperties(URI endpoint, String engineRevision, Duration timeout, int maxPages,
                                OcrEngine ocrEngine, List<String> ocrLanguages, boolean forceOcr, String apiKey) {
    @ConstructorBinding
    public DoclingProperties {
        apiKey = apiKey == null ? "" : apiKey;
        if (apiKey.length() > 4096) throw new IllegalArgumentException("invalid Docling API key header value");
        for (int i = 0; i < apiKey.length(); i++) {
            char character = apiKey.charAt(i);
            if ((character < 0x20 && character != '\t') || character == 0x7f || character > 0xff) {
                throw new IllegalArgumentException("invalid Docling API key header value");
            }
        }
        endpoint = endpoint == null ? URI.create("http://localhost:5001") : endpoint;
        engineRevision = engineRevision == null
                ? "sha256:7a480a1604fa3b42efeddc7db9527690d9f9bc903226136013e2bfe6b1a4dfb0" : engineRevision;
        timeout = timeout == null ? Duration.ofMinutes(5) : timeout;
        maxPages = maxPages == 0 ? 200 : maxPages;
        ocrEngine = ocrEngine == null ? OcrEngine.EASYOCR : ocrEngine;
        if (ocrEngine != OcrEngine.EASYOCR && ocrEngine != OcrEngine.RAPIDOCR && ocrEngine != OcrEngine.TESSERACT) {
            throw new IllegalArgumentException("unsupported Docling OCR engine");
        }
        if (ocrLanguages == null || ocrLanguages.isEmpty()) {
            ocrLanguages = switch (ocrEngine) {
                case TESSERACT -> List.of("vie", "eng");
                case RAPIDOCR -> List.of("vi");
                default -> List.of("vi", "en");
            };
        }
        if (ocrLanguages.size() > 16) throw new IllegalArgumentException("invalid Docling OCR languages");
        for (String language : ocrLanguages) {
            if (language == null || !language.matches("[A-Za-z0-9_-]{1,32}")) {
                throw new IllegalArgumentException("invalid Docling OCR language");
            }
        }
        ocrLanguages = List.copyOf(ocrLanguages);
        if (!Set.of("http", "https").contains(endpoint.getScheme())
                || endpoint.getHost() == null || endpoint.getUserInfo() != null
                || endpoint.getQuery() != null || endpoint.getFragment() != null
                || timeout.isNegative() || timeout.isZero() || timeout.compareTo(Duration.ofHours(1)) > 0
                || maxPages < 1 || maxPages > 200 || engineRevision.isBlank() || engineRevision.length() > 200) {
            throw new IllegalArgumentException("invalid Docling extraction configuration");
        }
    }

    public DoclingProperties(URI endpoint, String engineRevision, Duration timeout, int maxPages) {
        this(endpoint, engineRevision, timeout, maxPages, null, null, false, null);
    }

    /**
     * @param ocr false when PaddleOCR-VL reads the scans: Docling then reads text layers only, and
     *            the configured engine, languages and force flag are not sent as if they applied
     */
    ConvertDocumentOptions options(boolean ocr) {
        var options = ConvertDocumentOptions.builder().toFormat(OutputFormat.JSON).doOcr(ocr);
        if (ocr) options.forceOcr(forceOcr).ocrEngine(ocrEngine).ocrLang(ocrLanguages);
        return options.doTableStructure(true).tableMode(TableFormerMode.ACCURATE)
                .includeImages(true).imageExportMode(ImageRefMode.EMBEDDED)
                .documentTimeout(timeout).abortOnError(false).build();
    }

    String parserConfiguration(long maxInput, boolean ocr) {
        return "memoryos-extraction-v2;docling-java=0.6.5;engine=" + engineRevision
                + (ocr ? ";ocr=" + ocrEngine.name().toLowerCase(Locale.ROOT) + ":" + String.join(",", ocrLanguages)
                        + ";force=" + forceOcr : ";ocr=none")
                + ";tables=accurate;images=embedded;maxPages=" + maxPages
                + ";timeoutSeconds=" + timeout.toSeconds() + ";maxInput=" + maxInput
                + ";maxOutput=33554432;native=tika-4.0.0"
                + ";tableText=sparse-offsets-v1;financialChecks=cash-flow-income-v2;layers=body,notes;furniture=footnotes;charts=native-v1";
    }

    @Override public @NonNull String toString() { return "DoclingProperties[redacted]"; }
}
