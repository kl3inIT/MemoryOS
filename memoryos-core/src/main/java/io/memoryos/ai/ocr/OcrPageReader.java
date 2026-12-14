package io.memoryos.ai.ocr;

import com.embabel.common.ai.model.LlmOptions;
import io.memoryos.ai.AiException;
import io.memoryos.ai.ModelLeases;
import io.memoryos.usage.AiUsage;
import io.memoryos.usage.AiUsageFlow;
import io.memoryos.usage.AiUsageRecorder;
import java.time.Instant;
import java.util.List;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.ai.chat.messages.SystemMessage;
import org.springframework.ai.chat.messages.UserMessage;
import org.springframework.ai.chat.model.ChatResponse;
import org.springframework.ai.chat.prompt.Prompt;
import org.springframework.ai.content.Media;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.stereotype.Service;
import org.springframework.util.MimeType;

/**
 * Reads the text of one page picture with the catalog model an OCR connection names, and one chart or picture block with
 * the model a PaddleOCR-VL connection names for its figures. One call a page or block, without tools or thinking, through the provider adapter and its request policy, so every provider a model can come from reads a page
 * the same way. The call is bounded by the page's output limit and the provider read timeout; its usage is recorded
 * as {@link AiUsageFlow#OCR}.
 */
@Service
public class OcrPageReader {
    private static final Logger LOG = LoggerFactory.getLogger(OcrPageReader.class);
    /** A dense page of text and tables stays well under this; it bounds a model that would not stop. */
    static final int MAX_OUTPUT_TOKENS = 8192;
    static final String INSTRUCTIONS = """
            You transcribe one page of a scanned document. Return every piece of text on the page exactly as written, \
            in its original language and reading order, with nothing added, translated, corrected or summarized. \
            Write a table as a Markdown table and keep each number exactly as printed. Do not describe pictures, \
            logos, stamps or signatures. If the page holds no text, return nothing at all.""";
    private static final String REQUEST = "Transcribe this page.";
    /** A chart's title, series and values; it bounds a model that would not stop. */
    static final int MAX_FIGURE_OUTPUT_TOKENS = 2048;
    /** From tools/chart-eval/chart_eval/prompt.py (#1055 step 1), with the legend note the pipeline keeps. */
    static final String FIGURE_INSTRUCTIONS = """
            You are reading one cropped block of a document page. It may be a chart or some other figure.

            Answer in plain text with these parts:
            1. Kind: line chart, bar chart, pie chart, table, or "not a chart" (a photo, a diagram, an illustration).
            2. Title: the title printed on the block, or "not readable".
            3. Series: the name of each series as printed in the legend or labels.
            4. Values: for each series, each value you can read, written with its label (for example the year) and its \
            unit. Copy numbers exactly as printed, including the decimal mark.

            Rules:
            - Use only what is printed on the block. Do not estimate a value from the height of a bar, the position of \
            a point or the size of a slice.
            - For a value you cannot read, write "not readable". Never put a number in its place.
            - If the legend's colours or labels do not clearly match the marks, say so in a line starting "Note:".
            - If the block is not a chart, say so, describe it in one sentence and list no values.""";
    private static final String FIGURE_REQUEST = "Read this block.";

    private final OcrConnectionService connections;
    private final ModelLeases leases;
    private final @Nullable AiUsageRecorder usage;

    public OcrPageReader(OcrConnectionService connections, ModelLeases leases, ObjectProvider<AiUsageRecorder> usage) {
        this.connections = connections;
        this.leases = leases;
        this.usage = usage.getIfAvailable();
    }

    /**
     * The text of one page picture; empty when the model finds none.
     *
     * @throws AiException when the connection's model is gone, no longer reads images, or its provider is disabled
     * @throws RuntimeException when the provider call fails; its message may name the address and is never shown
     */
    public String read(OcrConnectionService.Connection connection, byte[] picture, String mediaType) {
        return call(connection, connections.model(connection), INSTRUCTIONS, REQUEST, MAX_OUTPUT_TOKENS, picture,
                mediaType);
    }

    /**
     * The model's reading of one cropped chart or picture block, in the plain-text shape of {@link #FIGURE_INSTRUCTIONS};
     * empty when it answers nothing. One call, never repeated here.
     *
     * @param caption the figure title printed beside the block, given to the model as context; null when there is none
     * @throws AiException when the connection names no figure model, or it is gone, no longer reads images, or its
     *         provider is disabled
     * @throws RuntimeException when the provider call fails; its message may name the address and is never shown
     */
    public String readFigure(OcrConnectionService.Connection connection, byte[] picture, String mediaType,
                             @Nullable String caption) {
        var selection = connections.figureModel(connection);
        if (selection == null) throw AiException.invalid("The OCR connection names no figure model.");
        String request = caption == null || caption.isBlank() ? FIGURE_REQUEST
                : FIGURE_REQUEST + " The caption printed beside it reads: " + caption.strip();
        return call(connection, selection, FIGURE_INSTRUCTIONS, request, MAX_FIGURE_OUTPUT_TOKENS, picture, mediaType);
    }

    private String call(OcrConnectionService.Connection connection, OcrConnectionService.ModelSelection selection,
                        String instructions, String request, int maxOutput, byte[] picture, String mediaType) {
        try (var lease = leases.lease(selection.provider(), selection.model())) {
            var binding = lease.binding();
            if (!binding.vision()) throw AiException.invalid("The model does not read images.");
            int output = binding.outputAtMost(maxOutput);
            // A figure's prompt is held to the same input budget as a page's, whatever its smaller output limit.
            int input = binding.outputAtMost(MAX_OUTPUT_TOKENS);
            var options = binding.service().convertOptions(new LlmOptions().withMaxTokens(output).withoutThinking());
            var page = UserMessage.builder().text(request)
                    .media(new Media(MimeType.valueOf(mediaType), new ByteArrayResource(picture))).build();
            ChatResponse response = binding.service().getChatModel()
                    .call(binding.policy().request(new Prompt(List.of(new SystemMessage(instructions), page), options), input));
            record(connection, selection, response);
            var result = response.getResult();
            String text = result == null ? null : result.getOutput().getText();
            return text == null ? "" : text.strip();
        }
    }

    private void record(OcrConnectionService.Connection connection, OcrConnectionService.ModelSelection selection,
                        ChatResponse response) {
        if (usage == null) return;
        try {
            var reported = response.getMetadata().getUsage();
            long input = reported.getPromptTokens() == null ? 0 : reported.getPromptTokens();
            long output = reported.getCompletionTokens() == null ? 0 : reported.getCompletionTokens();
            long cached = reported.getCacheReadInputTokens() == null ? 0 : reported.getCacheReadInputTokens();
            var pricing = selection.model().settings().pricing();
            Double cost = pricing == null ? null : ((input - cached) * pricing.inputPerMillion()
                    + cached * pricing.cachedInputRate() + output * pricing.outputPerMillion()) / 1_000_000;
            var provider = selection.provider();
            usage.record(AiUsage.tokens(connection.tenantId(), null, AiUsageFlow.OCR, provider.name(),
                    selection.model().modelName(), provider.id(), selection.model().id(), provider.dataBoundary().name(),
                    input, output, cached, cost, input + output > 0, Instant.now()));
        } catch (RuntimeException failure) {
            // The page was read; a ledger that refuses the entry must not take the reading with it.
            LOG.atWarn().addKeyValue("event", "ocr.page.usage_not_recorded")
                    .addKeyValue("error_type", failure.getClass().getName()).log("OCR page usage not recorded");
        }
    }
}
