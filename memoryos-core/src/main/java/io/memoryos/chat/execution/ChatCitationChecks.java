package io.memoryos.chat.execution;

import io.memoryos.ai.ModelAccounting;
import io.memoryos.ai.ModelBinding;
import io.memoryos.ai.ModelCalls;
import io.memoryos.ai.ModelFlow;
import io.memoryos.ai.ModelResolver;
import io.memoryos.chat.ChatCitationEvidence;
import io.memoryos.chat.ChatModelSelector;
import io.memoryos.chat.ChatSource;
import io.memoryos.chat.grounding.CitationEvidence;
import io.memoryos.chat.grounding.CitationOccurrences;
import io.memoryos.chat.session.ChatTurnPersistence;
import io.memoryos.chat.session.persistence.JdbcChatCitationCheckRepository;
import io.memoryos.document.DocumentChunk;
import io.memoryos.retrieval.CitationState;
import io.memoryos.retrieval.DocumentSearchService;
import io.memoryos.shared.ActorId;
import io.memoryos.shared.TenantId;
import io.memoryos.usage.AiUsageFlow;
import io.memoryos.usage.AiUsageLimitException;
import io.memoryos.usage.AiUsageLimitService;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executor;
import java.util.concurrent.Semaphore;
import java.util.function.Consumer;
import java.util.stream.Collectors;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * #1006: checks, after an answer is saved, which segments of the passages its model read support each cited
 * statement. It never delays, changes or blocks the answer: the row is written just before the answer is saved, in
 * its own statement, and the check runs after the answer is saved on the turn executor, in the process that ran the turn, as {@link ChatCompactions}
 * does; one call per answer, no retry. Whatever goes wrong settles the row {@code FAILED}, which opens every
 * citation of the answer without a highlight; a row whose process died is read as failed past its deadline.
 */
public final class ChatCitationChecks implements AutoCloseable {
    private static final Logger LOG = LoggerFactory.getLogger(ChatCitationChecks.class);
    private static final Duration TIMEOUT = Duration.ofSeconds(60);
    private static final Duration REASONING_TIMEOUT = Duration.ofSeconds(120);
    /** How long a reader waits for a check before taking it as failed: the longest call, and reading the passages. */
    static final Duration DEADLINE = Duration.ofMinutes(3);
    private static final int OUTPUT_TOKENS = 2048;
    /** Extra output a task model that reasons is given for its thinking. */
    private static final int REASONING_TOKENS = 8192;
    /** How many passages one read of the Chat citation reader serves. */
    private static final int WINDOW = 20;

    private final JdbcChatCitationCheckRepository checks;
    private final ChatTurnPersistence persistence;
    private final ChatModelSelector models;
    private final @Nullable ModelCalls calls;
    private final DocumentSearchService search;
    private final @Nullable AiUsageLimitService spending;
    private final Executor executor;
    private final Semaphore running;
    private final MeterRegistry meters;
    private final Set<UUID> inFlight = ConcurrentHashMap.newKeySet();

    /** {@code concurrency} bounds the checks this process runs at once; past it, an answer's check fails at once. */
    public ChatCitationChecks(JdbcChatCitationCheckRepository checks, ChatTurnPersistence persistence,
                              ChatModelSelector models, @Nullable ModelCalls calls, DocumentSearchService search,
                              @Nullable AiUsageLimitService spending, Executor executor, int concurrency,
                              MeterRegistry meters) {
        this.checks = checks;
        this.persistence = persistence;
        this.models = models;
        this.calls = calls;
        this.search = search;
        this.spending = spending;
        this.executor = executor;
        this.running = new Semaphore(Math.max(1, concurrency));
        this.meters = meters;
    }

    /**
     * Before {@code assistant} is saved as a completed answer: writes its check as running when it cites a Document
     * source in prose, so a reader that sees the answer also sees that it is being checked. Never throws; false when
     * no check was written.
     */
    public boolean reserve(TenantId tenant, UUID assistant, String content, List<ChatSource> sources) {
        try {
            var documents = sources.stream().filter(source -> source.documentId() != null)
                    .map(ChatSource::citationId).collect(Collectors.toSet());
            if (documents.isEmpty() || CitationOccurrences.of(content).stream()
                    .noneMatch(occurrence -> documents.contains(occurrence.citationId()))) return false;
            return checks.begin(tenant, assistant, DEADLINE);
        } catch (RuntimeException failure) {
            LOG.atWarn().addKeyValue("event", "chat.citation_check.not_started").addKeyValue("message_id", assistant)
                    .addKeyValue("error_type", failure.getClass().getName()).log("Chat citation check not started");
            return false;
        }
    }

    /** After the answer was saved completed: runs the check {@link #reserve} wrote, off the answer's path. Never throws. */
    public void start(ActorId actor, UUID session, UUID assistant) {
        if (calls == null || !running.tryAcquire()) {
            fail(assistant, "REFUSED");
            return;
        }
        inFlight.add(assistant);
        try {
            executor.execute(() -> {
                try { check(actor, session, assistant); }
                finally {
                    inFlight.remove(assistant);
                    running.release();
                }
            });
        } catch (RuntimeException rejected) {
            inFlight.remove(assistant);
            running.release();
            fail(assistant, "REFUSED");
        }
    }

    /** The answer a check was reserved for was not saved completed: it is not checked. Never throws. */
    public void abandon(UUID assistant) {
        fail(assistant, "UNREADABLE");
    }

    void check(ActorId actor, UUID session, UUID assistant) {
        String outcome;
        try {
            outcome = run(actor, session, assistant);
        } catch (CitationEvidence.LimitException limit) {
            outcome = fail(assistant, "LIMIT");
        } catch (RuntimeException failure) {
            LOG.atWarn().addKeyValue("event", "chat.citation_check.failed").addKeyValue("message_id", assistant)
                    .addKeyValue("error_type", failure.getClass().getName())
                    .log("Chat citation check failed; the citations open without a highlight");
            outcome = fail(assistant, "MODEL");
        }
        Counter.builder("memoryos.chat.citation_check.runs").description("Citation evidence checks, by outcome")
                .tag("outcome", outcome).register(meters).increment();
    }

    private String run(ActorId actor, UUID session, UUID assistant) {
        var answer = checks.answer(session, assistant).orElse(null);
        if (answer == null) return fail(assistant, "UNREADABLE");
        var sources = new ArrayList<CitationEvidence.Source>();
        for (var source : answer.sources()) {
            if (source.documentId() == null) continue;
            var read = read(actor, source);
            if (read.isEmpty()) return fail(assistant, "UNREADABLE");
            sources.add(read.get());
        }
        var prompt = CitationEvidence.prompt(answer.content(), sources).orElse(null);
        if (prompt == null) {
            checks.settle(assistant, List.of(), null);
            return "nothing";
        }
        if (spending != null) {
            try { spending.enforce(actor); }
            catch (AiUsageLimitException refused) { return fail(assistant, "BUDGET"); }
        }
        try (var selected = models.resolveFlow(actor, session, ModelFlow.CHAT_CITATION_CHECK)) {
            var binding = selected.binding();
            if (binding.policy().tokens().estimate(prompt.instructions() + prompt.input()) > binding.inputLimit(output(binding)))
                return fail(assistant, "LIMIT");
            String reply = request(calls, binding, prompt, accounting -> record(actor, selected, accounting));
            List<CitationEvidence.Decision> decisions;
            try { decisions = CitationEvidence.decide(prompt, reply); }
            catch (IllegalStateException unreadable) { return fail(assistant, "MODEL"); }
            return checks.settle(assistant, decisions.stream().map(ChatCitationChecks::occurrence).toList(),
                    selected.modelConfigurationId()) ? "checked" : "not_settled";
        }
    }

    static String request(ModelCalls calls, ModelBinding binding, CitationEvidence.Prompt prompt,
                          Consumer<ModelAccounting> accounting) {
        return calls.generateObject(binding, prompt.instructions(), prompt.input(), String.class,
                binding.reasons() ? REASONING_TIMEOUT : TIMEOUT, output(binding), accounting);
    }

    private static int output(ModelBinding binding) {
        return binding.outputAtMost(OUTPUT_TOKENS + (binding.reasons() ? REASONING_TOKENS : 0));
    }

    /**
     * Every passage of a Document source's window, read again through the Chat citation reader as the person who
     * asked, so access is checked again; empty when any passage is no longer the text the model read.
     */
    private Optional<CitationEvidence.Source> read(ActorId actor, ChatSource source) {
        var passages = new ArrayList<CitationEvidence.Passage>();
        try {
            int from = source.startOrdinal();
            var wanted = source.provenance();
            int next = 0;
            while (next < wanted.size()) {
                var window = search.citation(actor, source.documentId(), source.generation(), from, null);
                if (window.citation() == CitationState.DOCUMENT_CHANGED) return Optional.empty();
                var served = window.document().passages();
                while (next < wanted.size()) {
                    var cited = wanted.get(next);
                    var passage = served.stream().filter(candidate -> candidate.ordinal() == cited.ordinal()).findFirst().orElse(null);
                    if (passage == null) break;
                    if (cited.fingerprint() == null || !cited.fingerprint().equals(DocumentChunk.fingerprint(passage.content())))
                        return Optional.empty();
                    passages.add(new CitationEvidence.Passage(cited.ordinal(), cited.fingerprint(), section(passage.content()),
                            DocumentChunk.body(passage.content())));
                    next++;
                }
                if (next < wanted.size()) {
                    int ordinal = wanted.get(next).ordinal();
                    if (ordinal < from + WINDOW && !served.isEmpty() && served.getLast().ordinal() >= ordinal) return Optional.empty();
                    if (ordinal <= from) return Optional.empty();
                    from = ordinal;
                }
            }
        } catch (RuntimeException unavailable) {
            return Optional.empty();
        }
        return Optional.of(new CitationEvidence.Source(source.citationId(), source.title(), passages));
    }

    /** The heading trail of a passage, from the {@code Section:} line the chunker writes under its title. */
    private static @Nullable String section(String content) {
        if (!content.startsWith("Title: ")) return null;
        int lineBreak = content.indexOf('\n');
        if (lineBreak < 0 || !content.startsWith("Section: ", lineBreak + 1)) return null;
        int end = content.indexOf('\n', lineBreak + 1);
        return content.substring(lineBreak + 1 + "Section: ".length(), end < 0 ? content.length() : end).strip();
    }

    private static ChatCitationEvidence.Occurrence occurrence(CitationEvidence.Decision decision) {
        return new ChatCitationEvidence.Occurrence(decision.index(), decision.citationId(),
                ChatCitationEvidence.Outcome.valueOf(decision.outcome().name()), decision.sourceCitationId(),
                decision.segments().stream().map(segment -> new ChatCitationEvidence.Segment(segment.ordinal(),
                        segment.fingerprint(), segment.start(), segment.end(),
                        ChatCitationEvidence.Kind.valueOf(segment.kind().name()))).toList());
    }

    private String fail(UUID assistant, String reason) {
        try {
            checks.fail(assistant, reason);
        } catch (RuntimeException failure) {
            LOG.atWarn().addKeyValue("event", "chat.citation_check.not_settled").addKeyValue("message_id", assistant)
                    .addKeyValue("error_type", failure.getClass().getName())
                    .log("Chat citation check not settled; it reads as failed past its deadline");
        }
        return reason.toLowerCase(Locale.ROOT);
    }

    private void record(ActorId actor, ModelResolver.Resolved selected, ModelAccounting accounting) {
        try {
            persistence.recordUsage(new ChatTurnPersistence.Usage(null, actor, AiUsageFlow.CHAT_CITATION_CHECK,
                    selected.modelConfigurationId(), selected.provenance(), selected.binding().service().getName(), accounting));
        } catch (RuntimeException failure) {
            LOG.atWarn().addKeyValue("event", "chat.citation_check.usage_not_recorded")
                    .addKeyValue("error_type", failure.getClass().getName()).log("Chat citation check usage not recorded");
        }
    }

    /** Settles the checks this process still runs as failed, so none waits for its deadline after a shutdown. */
    @Override
    public void close() {
        try {
            checks.failAll(List.copyOf(inFlight), "INTERRUPTED");
        } catch (RuntimeException failure) {
            LOG.atWarn().addKeyValue("event", "chat.citation_check.not_settled")
                    .addKeyValue("error_type", failure.getClass().getName())
                    .log("Chat citation checks not settled at shutdown; they read as failed past their deadline");
        }
    }
}
