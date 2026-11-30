package io.memoryos.chat.execution;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.embabel.agent.spi.support.springai.SpringAiLlmService;
import io.memoryos.ai.ModelAccounting;
import io.memoryos.ai.ModelBinding;
import io.memoryos.ai.ModelCalls;
import io.memoryos.ai.ModelClients;
import io.memoryos.ai.ModelFlow;
import io.memoryos.ai.ModelRequestPolicy;
import io.memoryos.ai.ModelResolver;
import io.memoryos.ai.TurnFailure;
import io.memoryos.chat.ChatCitationEvidence;
import io.memoryos.chat.ChatModelSelector;
import io.memoryos.chat.ChatSource;
import io.memoryos.chat.session.ChatTurnPersistence;
import io.memoryos.chat.session.persistence.JdbcChatCitationCheckRepository;
import io.memoryos.document.DocumentChunk;
import io.memoryos.retrieval.CitationState;
import io.memoryos.retrieval.CitedDocument;
import io.memoryos.retrieval.DocumentSearchService;
import io.memoryos.retrieval.SearchDocument;
import io.memoryos.retrieval.SearchDocumentUnavailableException;
import io.memoryos.retrieval.SearchPage;
import io.memoryos.shared.ActorId;
import io.memoryos.shared.TenantId;
import io.memoryos.shared.Tokenizers;
import io.memoryos.usage.AiUsageFlow;
import io.memoryos.usage.AiUsageLimitException;
import io.memoryos.usage.AiUsageLimitService;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.RejectedExecutionException;
import java.util.function.Consumer;
import org.junit.jupiter.api.Test;
import org.springframework.ai.chat.model.ChatModel;

class ChatCitationChecksTest {
    private static final ModelRequestPolicy POLICY = ModelRequestPolicy.hosted(Tokenizers.o200k(), p -> p);
    private static final String COVER = "Title: Báo cáo thường niên.pdf\nBÁO CÁO THƯỜNG NIÊN 2025";
    private static final String FIGURES = "Title: Báo cáo tài chính.pdf\nSection: Kết quả kinh doanh\n"
            + "Doanh thu thuần đạt 1.450 tỷ đồng. Lợi nhuận đạt 182 tỷ đồng.";
    private final JdbcChatCitationCheckRepository checks = mock(JdbcChatCitationCheckRepository.class);
    private final ChatTurnPersistence persistence = mock(ChatTurnPersistence.class);
    private final ChatModelSelector models = mock(ChatModelSelector.class);
    private final ModelCalls calls = mock(ModelCalls.class);
    private final DocumentSearchService search = mock(DocumentSearchService.class);
    private final AiUsageLimitService spending = mock(AiUsageLimitService.class);
    private final SimpleMeterRegistry meters = new SimpleMeterRegistry();
    private final ChatCitationChecks citationChecks = new ChatCitationChecks(checks, persistence, models, calls, search,
            spending, Runnable::run, 1, meters);
    private final ActorId actor = new ActorId(UUID.randomUUID());
    private final TenantId tenant = new TenantId(UUID.randomUUID());
    private final UUID session = UUID.randomUUID(), assistant = UUID.randomUUID();
    private final UUID coverId = UUID.randomUUID(), figuresId = UUID.randomUUID();
    private final UUID coverGeneration = UUID.randomUUID(), figuresGeneration = UUID.randomUUID();
    private final List<ChatSource> sources = List.of(
            ChatSource.document(1, coverId, coverGeneration, "Báo cáo thường niên.pdf", 0, 0, 0,
                    List.of(new ChatSource.Provenance(0, "[]", DocumentChunk.fingerprint(COVER)))),
            ChatSource.document(2, figuresId, figuresGeneration, "Báo cáo tài chính.pdf", 4, 4, 4,
                    List.of(new ChatSource.Provenance(4, "[]", DocumentChunk.fingerprint(FIGURES)))));
    private static final String ANSWER = "Lợi nhuận là 182 tỷ đồng [1]. Theo trang web [3].";

    private void served(UUID document, UUID generation, int ordinal, String content) {
        when(search.citation(actor, document, generation, ordinal, null)).thenReturn(new CitedDocument(
                new SearchDocument(document, generation, "t", "application/pdf",
                        List.of(new SearchPage.Passage(ordinal, content, "[]")), ordinal, 10, false), null));
    }

    /** What the turn does: reserves the check before saving the answer and starts it once the answer is saved. */
    private void check(ChatCitationChecks checker, String content, List<ChatSource> cited) {
        if (checker.reserve(tenant, assistant, content, cited)) checker.start(actor, session, assistant);
    }

    private UUID checkModel() {
        var binding = ModelBinding.builder(new SpringAiLlmService("check-model", "fixture", mock(ChatModel.class)),
                p -> p, POLICY, 32000, 4096, false, false).build();
        var lease = mock(ModelClients.Lease.class);
        when(lease.binding()).thenReturn(binding);
        UUID id = UUID.randomUUID();
        when(models.resolveFlow(actor, session, ModelFlow.CHAT_CITATION_CHECK)).thenReturn(new ModelResolver.Resolved(id, null, lease));
        return id;
    }

    private void readable() {
        when(checks.begin(eq(tenant), eq(assistant), any())).thenReturn(true);
        when(checks.answer(session, assistant)).thenReturn(Optional.of(new JdbcChatCitationCheckRepository.Answer(ANSWER, sources)));
        served(coverId, coverGeneration, 0, COVER);
        served(figuresId, figuresGeneration, 4, FIGURES);
    }

    @SuppressWarnings("unchecked")
    private void replies(String reply) {
        when(calls.generateObject(any(), anyString(), anyString(), eq(String.class), any(), anyInt(), any()))
                .thenAnswer(invocation -> {
                    ((Consumer<ModelAccounting>) invocation.getArgument(6)).accept(ModelAccounting.NONE);
                    return reply;
                });
    }

    @Test
    void aCheckedAnswerSavesEachOccurrenceWithItsSegmentsAndRecordsItsUsage() {
        readable();
        var model = checkModel();
        replies("{\"c1\": [\"s3\"]}");
        when(checks.settle(eq(assistant), any(), eq(model))).thenReturn(true);

        check(citationChecks, ANSWER, sources);

        verify(checks).begin(tenant, assistant, ChatCitationChecks.DEADLINE);
        verify(checks).settle(eq(assistant), argThat(occurrences -> {
            var moved = occurrences.getFirst();
            var segment = moved.segments().getFirst();
            String body = DocumentChunk.body(FIGURES);
            return occurrences.size() == 2 && moved.outcome() == ChatCitationEvidence.Outcome.MOVED
                    && moved.sourceCitationId() == 2 && segment.ordinal() == 4
                    && segment.fingerprint().equals(DocumentChunk.fingerprint(FIGURES))
                    && body.substring(segment.start(), segment.end()).equals("Lợi nhuận đạt 182 tỷ đồng.")
                    && occurrences.get(1).outcome() == ChatCitationEvidence.Outcome.UNCHECKED;
        }), eq(model));
        verify(persistence).recordUsage(argThat(usage -> usage.flow() == AiUsageFlow.CHAT_CITATION_CHECK && usage.actor().equals(actor)));
        assertEquals(1.0, meters.counter("memoryos.chat.citation_check.runs", "outcome", "checked").count());
    }

    @Test
    void theModelIsGivenTheSectionTheDocumentIsReadUnder() {
        readable();
        checkModel();
        replies("{\"c1\": []}");
        check(citationChecks, ANSWER, sources);
        verify(calls).generateObject(any(), anyString(), argThat(input -> input.contains("<passage section=\"Kết quả kinh doanh\">")
                && input.contains("[1]{c1}") && !input.contains("Title: ")), eq(String.class), any(), anyInt(), any());
    }

    @Test
    void anAnswerWithoutADocumentCitationInProseStartsNoCheck() {
        check(citationChecks, "Không trích dẫn. `[1]` [3]", sources);
        check(citationChecks, "Theo web [1].",
                List.of(ChatSource.web(1, "Web", new ChatSource.WebLocation("https://example.test", "x", Instant.EPOCH))));
        verifyNoInteractions(checks, calls, search);
    }

    @Test
    void aFailedOrTimedOutCallSettlesTheCheckFailed() {
        readable();
        checkModel();
        when(calls.generateObject(any(), anyString(), anyString(), eq(String.class), any(), anyInt(), any()))
                .thenThrow(TurnFailure.DEADLINE.exception());
        check(citationChecks, ANSWER, sources);
        verify(checks).fail(assistant, "MODEL");
        verify(checks, never()).settle(any(), any(), any());
    }

    @Test
    void anUnavailableTaskModelFailsWithoutMakingACall() {
        readable();
        when(models.resolveFlow(actor, session, ModelFlow.CHAT_CITATION_CHECK))
                .thenThrow(TurnFailure.MODEL_UNAVAILABLE.exception());
        check(citationChecks, ANSWER, sources);
        verify(checks).fail(assistant, "MODEL");
        verify(checks, never()).settle(any(), any(), any());
        verifyNoInteractions(calls);
    }

    @Test
    void aReplyWithoutAResultSettlesTheCheckFailed() {
        readable();
        checkModel();
        replies("Không rõ.");
        check(citationChecks, ANSWER, sources);
        verify(checks).fail(assistant, "MODEL");
    }

    @Test
    void aPassageThatIsNoLongerTheTextTheModelReadFailsTheWholeCheckWithoutACall() {
        readable();
        served(figuresId, figuresGeneration, 4, "Title: Báo cáo tài chính.pdf\nMột văn bản khác ở cùng vị trí.");
        check(citationChecks, ANSWER, sources);
        verify(checks).fail(assistant, "UNREADABLE");
        verifyNoInteractions(calls);
    }

    @Test
    void aDocumentTheAskerCanNoLongerReadFailsTheCheck() {
        readable();
        when(search.citation(actor, coverId, coverGeneration, 0, null)).thenThrow(new SearchDocumentUnavailableException());
        check(citationChecks, ANSWER, sources);
        verify(checks).fail(assistant, "UNREADABLE");
        verifyNoInteractions(calls);
    }

    @Test
    void aDocumentWithANewerVersionFailsTheCheck() {
        readable();
        when(search.citation(actor, coverId, coverGeneration, 0, null)).thenReturn(new CitedDocument(
                new SearchDocument(coverId, UUID.randomUUID(), "t", "application/pdf",
                        List.of(new SearchPage.Passage(0, COVER, "[]")), 0, 1, false), CitationState.DOCUMENT_CHANGED));
        check(citationChecks, ANSWER, sources);
        verify(checks).fail(assistant, "UNREADABLE");
        verifyNoInteractions(calls);
    }

    @Test
    void aSpentBudgetMakesNoCall() {
        readable();
        doThrow(mock(AiUsageLimitException.class)).when(spending).enforce(actor);
        check(citationChecks, ANSWER, sources);
        verify(checks).fail(assistant, "BUDGET");
        verifyNoInteractions(calls);
    }

    @Test
    void aCheckPastItsBoundsIsRefusedWithoutACall() {
        readable();
        String longAnswer = "x".repeat(30_000) + " [1]";
        when(checks.answer(session, assistant)).thenReturn(Optional.of(new JdbcChatCitationCheckRepository.Answer(longAnswer, sources)));
        check(citationChecks, longAnswer, sources);
        verify(checks).fail(assistant, "LIMIT");
        verifyNoInteractions(calls);
    }

    @Test
    void aFullProcessOrARefusedExecutorFailsTheCheckAtOnce() {
        when(checks.begin(eq(tenant), eq(assistant), any())).thenReturn(true);
        var refusing = new ChatCitationChecks(checks, persistence, models, calls, search, spending,
                task -> { throw new RejectedExecutionException(); }, 1, meters);
        check(refusing, ANSWER, sources);
        verify(checks).fail(assistant, "REFUSED");
        verify(checks, never()).settle(any(), any(), any());
        verifyNoInteractions(calls);
    }

    @Test
    void anExistingCheckIsNotStartedTwice() {
        when(checks.begin(eq(tenant), eq(assistant), any())).thenReturn(false);
        check(citationChecks, ANSWER, sources);
        verify(checks, never()).answer(any(), any());
        verifyNoInteractions(calls);
    }

    @Test
    void aRowThatCannotBeWrittenLeavesTheAnswerAlone() {
        doThrow(new IllegalStateException("database down")).when(checks).begin(any(), any(), any());
        check(citationChecks, ANSWER, sources);
        verifyNoInteractions(calls, search);
    }

    @Test
    void anAnswerSavedAsAnythingButCompletedIsNotChecked() {
        when(checks.begin(eq(tenant), eq(assistant), any())).thenReturn(true);
        assertTrue(citationChecks.reserve(tenant, assistant, ANSWER, sources));
        citationChecks.abandon(assistant);
        verify(checks).fail(assistant, "UNREADABLE");
        verifyNoInteractions(calls, search);
    }

    @Test
    void closingSettlesTheChecksStillRunning() {
        when(checks.begin(eq(tenant), eq(assistant), any())).thenReturn(true);
        var held = new ArrayList<Runnable>();
        var holding = new ChatCitationChecks(checks, persistence, models, calls, search, spending, held::add, 1, meters);
        check(holding, ANSWER, sources);
        holding.close();
        verify(checks).failAll(List.of(assistant), "INTERRUPTED");
        assertEquals(Duration.ofMinutes(3), ChatCitationChecks.DEADLINE);
    }
}
