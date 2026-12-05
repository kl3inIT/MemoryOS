package io.memoryos.chat;

import io.memoryos.retrieval.query.SearchFilters;
import java.util.List;
import java.util.UUID;
import java.util.regex.Pattern;
import org.jspecify.annotations.Nullable;

/**
 * Product progress and evidence of one tool call; tool arguments and raw results are not streamed.
 * A deep research agent's own steps carry the agent call as {@code parentToolCallId}; the agent call itself carries
 * its {@code tabIndex} among the agents of one orchestrator cycle, as Onyx {@code Placement} does. A completed MCP
 * call whose tool has a view carries it as {@code app} (MEM-275): the view's input and result, never the model's text.
 */
public record ChatToolEvent(String toolCallId, String toolName, Stage stage, @Nullable ChatSource source,
        @Nullable QueryPlan search, List<ReadingDocument> documents, @Nullable Long durationMs,
        @Nullable String parentToolCallId, @Nullable Integer tabIndex, @Nullable Failure failure,
        @Nullable ChatToolApp app) implements ChatActivityEvent {
    private static final Pattern NAME = Pattern.compile("[A-Za-z0-9_.-]{1,64}");
    /** Onyx runs at most three research agents per orchestrator cycle. */
    public static final int MAX_TABS = 3;

    /** STARTED, COMPLETED and FAILED apply to every tool; the other stages belong to search and Web tools. */
    public enum Stage { STARTED, SEARCHING, SELECTING, EXPANDING, SOURCE, COMPLETED, FAILED }

    /**
     * Why a FAILED step failed, when the person can act on it: reconnect, retry later, or ask an administrator;
     * or that the person declined a call that waited for them, or never answered it (MEM-253).
     * A category only; upstream bodies, endpoints and status codes never reach the stream or history.
     */
    public enum Failure { AUTHORIZATION_REQUIRED, TIMEOUT, UNAVAILABLE, DECLINED, NO_DECISION }

    public record Call(String id, String name) {
        public Call {
            if (!validId(id) || name == null || !NAME.matcher(name).matches())
                throw new IllegalArgumentException("Invalid tool call");
        }
    }

    public record QueryPlan(List<String> queries, SearchFilters filters) {
        public QueryPlan {
            queries = List.copyOf(queries);
            if (queries.isEmpty() || queries.size() > 8 || queries.stream().anyMatch(q -> q.isBlank() || q.length() > 2000)
                    || filters == null) throw new IllegalArgumentException("Invalid search plan");
        }
    }

    public record ReadingDocument(UUID documentId, UUID generation, String title, int startOrdinal, int endOrdinal) {
        public ReadingDocument {
            if (documentId == null || generation == null || title == null || title.length() > 255
                    || startOrdinal < 0 || endOrdinal < startOrdinal || endOrdinal > 9999)
                throw new IllegalArgumentException("Invalid reading document");
        }
    }

    public static ChatToolEvent started(Call call) {
        return at(call, Stage.STARTED);
    }

    /** A stage that carries nothing beyond itself. */
    public static ChatToolEvent at(Call call, Stage stage) {
        return new ChatToolEvent(call.id(), call.name(), stage, null, null, List.of(), null, null, null, null, null);
    }

    public static ChatToolEvent searching(Call call, QueryPlan search) {
        return new ChatToolEvent(call.id(), call.name(), Stage.SEARCHING, null, search, List.of(), null, null, null, null, null);
    }

    public static ChatToolEvent source(Call call, ChatSource source) {
        return new ChatToolEvent(call.id(), call.name(), Stage.SOURCE, source, null, List.of(), null, null, null, null, null);
    }

    public static ChatToolEvent reading(Call call, List<ReadingDocument> documents) {
        return new ChatToolEvent(call.id(), call.name(), Stage.EXPANDING, null, null, documents, null, null, null, null, null);
    }

    public static ChatToolEvent finished(Call call, boolean failed, @Nullable Long durationMs) {
        return finished(call, failed, durationMs, null);
    }

    /** {@code failure} is kept only on a failed step. */
    public static ChatToolEvent finished(Call call, boolean failed, @Nullable Long durationMs, @Nullable Failure failure) {
        return finished(call, failed, durationMs, failure, null);
    }

    /** As {@link #finished(Call, boolean, Long, Failure)}; {@code app} is kept only on a completed step. */
    public static ChatToolEvent finished(Call call, boolean failed, @Nullable Long durationMs, @Nullable Failure failure,
                                         @Nullable ChatToolApp app) {
        return new ChatToolEvent(call.id(), call.name(), failed ? Stage.FAILED : Stage.COMPLETED, null, null, List.of(), durationMs,
                null, null, failed ? failure : null, failed || app == null || !app.callId().equals(call.id()) ? null : app);
    }

    public Call call() {
        return new Call(toolCallId, toolName);
    }

    /** The same event without its view. */
    public ChatToolEvent withoutApp() {
        return new ChatToolEvent(toolCallId, toolName, stage, source, search, documents, durationMs, parentToolCallId,
                tabIndex, failure, null);
    }

    /** The same event as the research agent's own activity records it: without its placement or failure category. */
    public ChatToolEvent unplaced() {
        return new ChatToolEvent(toolCallId, toolName, stage, source, search, documents, durationMs, null, null, null, null);
    }

    /** The same event as a step of the research agent call {@code parent}. */
    public ChatToolEvent nested(String parent) {
        return new ChatToolEvent(toolCallId, toolName, stage, source, search, documents, durationMs, parent, null, failure, null);
    }

    /** The same event of a research agent call, placed at {@code tab} among the agents of its cycle. */
    public ChatToolEvent tab(int tab) {
        return new ChatToolEvent(toolCallId, toolName, stage, source, search, documents, durationMs, null, tab, failure, app);
    }

    public ChatToolEvent {
        documents = List.copyOf(documents);
        new Call(toolCallId, toolName);
        if (stage == null || (stage == Stage.SOURCE) == (source == null) || (stage == Stage.SEARCHING) == (search == null)
                || documents.size() > 10 || !documents.isEmpty() && stage != Stage.EXPANDING
                || durationMs != null && (durationMs < 0 || stage != Stage.COMPLETED && stage != Stage.FAILED)
                || parentToolCallId != null && (!validId(parentToolCallId) || tabIndex != null)
                || tabIndex != null && (tabIndex < 0 || tabIndex >= MAX_TABS)
                || failure != null && stage != Stage.FAILED
                || app != null && (stage != Stage.COMPLETED || !app.callId().equals(toolCallId)))
            throw new IllegalArgumentException("Invalid tool event");
    }

    static boolean validId(@Nullable String id) {
        return id != null && !id.isBlank() && id.length() <= 256;
    }
}
