package io.memoryos.chat.execution;

import io.memoryos.ai.TurnFailureException;
import io.memoryos.ai.ModelRequestPolicy;
import io.memoryos.ai.ModelAdmissionLedger;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.RETURNS_DEEP_STUBS;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.embabel.agent.core.AgentProcess;
import com.embabel.agent.core.Budget;
import com.embabel.agent.core.EarlyTermination;
import com.embabel.common.ai.model.LlmMetadata;
import io.memoryos.shared.Tokenizers;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.BeforeEach;
import org.mockito.Mockito;
import org.springframework.ai.chat.messages.AssistantMessage;
import org.springframework.ai.chat.messages.Message;
import org.springframework.ai.chat.messages.ToolResponseMessage;
import org.springframework.ai.chat.messages.UserMessage;
import org.springframework.ai.content.Media;
import org.springframework.ai.chat.metadata.ChatGenerationMetadata;
import org.springframework.ai.chat.metadata.ChatResponseMetadata;
import org.springframework.ai.chat.metadata.DefaultUsage;
import org.springframework.ai.chat.model.ChatModel;
import org.springframework.ai.chat.model.ChatResponse;
import org.springframework.ai.chat.model.Generation;
import org.springframework.ai.chat.prompt.Prompt;
import org.springframework.ai.openai.OpenAiChatOptions;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.util.MimeTypeUtils;
import reactor.core.publisher.Flux;

class ChatModelGuardTest {
    private final ChatModel provider = mock(ChatModel.class);
    private final AgentProcess process = mock(AgentProcess.class);
    private final Budget budget = mock(Budget.class, RETURNS_DEEP_STUBS);
    private final ModelRequestPolicy policy = ModelRequestPolicy.hosted(Tokenizers.cl100k(), p -> p);
    private final ChatModelGuard guard = new ChatModelGuard(provider, process, mock(LlmMetadata.class), budget, 1, () -> {}, policy, 32000,
            request -> new Prompt(request.getInstructions(), assertInstanceOf(OpenAiChatOptions.class, request.getOptions()).mutate()
                    .toolCallbacks(List.of()).toolChoice(null).build()));
    private final Prompt prompt = new Prompt("Question", OpenAiChatOptions.builder().model("gpt-5-mini").toolChoice("auto").build());

    @BeforeEach
    void allowInference() {
        when(budget.earlyTerminationPolicy().shouldTerminate(process)).thenReturn(null);
        when(budget.getTokens()).thenReturn(100000);
        when(budget.getCost()).thenReturn(100.0);
    }

    @Test
    void concurrentHelpersReserveBudgetBeforeIoAndReleaseOnlyReportedAllowance() throws Exception {
        when(budget.getTokens()).thenReturn(300);
        guard.outputLimit(200);
        guard.synchronousLimit(2);
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        when(provider.call(any(Prompt.class))).thenAnswer(_ -> {
            entered.countDown(); assertTrue(release.await(3, TimeUnit.SECONDS));
            return response("{}", "stop", 7);
        });
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = executor.submit(() -> guard.call(prompt));
            try {
                assertTrue(entered.await(3, TimeUnit.SECONDS));
                assertEquals("CHAT_BUDGET_EXCEEDED", assertThrows(TurnFailureException.class, () -> guard.call(prompt)).code());
                verify(provider).call(any(Prompt.class));
            } finally { release.countDown(); }
            first.get(3, TimeUnit.SECONDS);
        }
        // The rejected call spent neither a model invocation nor its allowance.
        guard.call(prompt);
        verify(provider, Mockito.times(2)).call(any(Prompt.class));
        verify(process, never()).recordLlmInvocation(any());
    }

    @Test
    void lengthIsTerminalAndKnownUsageIsRecordedOnceWithToolsOff() {
        when(provider.stream(any(Prompt.class))).thenAnswer(call -> {
            assertTrue(call.<Prompt>getArgument(0).getContents().contains("no longer have any tool calls available"));
            var options = assertInstanceOf(OpenAiChatOptions.class, call.<Prompt>getArgument(0).getOptions());
            assertNotNull(options);
            assertEquals(List.of(), options.getToolCallbacks());
            assertNull(options.getToolChoice());
            return Flux.just(response("Partial but terminal", "length", 12));
        });
        var result = guard.stream(prompt).blockLast();
        assertNotNull(result);
        var generation = result.getResult();
        assertNotNull(generation);
        assertEquals("Partial but terminal", generation.getOutput().getText());
        assertTrue(guard.usageKnown());
        verify(process).recordLlmInvocation(any());
        assertEquals("CHAT_CYCLE_LIMIT", assertThrows(TurnFailureException.class, () -> guard.stream(prompt).blockLast()).code());
        assertTrue(guard.usageKnown());
        verify(provider).stream(any(Prompt.class));
    }

    @Test
    void citationReminderTracksAvailableEvidenceWithoutMutatingConversationMessages() {
        var evidence = new AtomicBoolean();
        var twoCycles = new ChatModelGuard(provider, process, mock(LlmMetadata.class), budget, 3, () -> {}, policy, 32000, request -> request);
        twoCycles.evidenceAvailable(evidence::get);
        var calls = new AtomicInteger();
        when(provider.stream(any(Prompt.class))).thenAnswer(call -> {
            Prompt sent = call.getArgument(0);
            assertEquals(calls.incrementAndGet() > 1, sent.getContents().contains("cite the numbered evidence supplied in context or returned by tools INLINE"));
            return Flux.just(response("Answer", "stop", 12));
        });
        twoCycles.stream(prompt).blockLast();
        evidence.set(true);
        twoCycles.stream(prompt).blockLast();
        assertEquals(1, prompt.getInstructions().size());
        assertEquals("Question", prompt.getContents());
    }

    @Test
    void theProviderReceivesTheSharedCitationRuleInBothModesAndTheGroundedBlockOnlyInGroundedMode() {
        // #1007: what the provider is sent, through the guard a Chat turn uses, not ChatPrompts called directly.
        for (boolean grounded : new boolean[]{true, false}) {
            var turn = new ChatModelGuard(provider, process, mock(LlmMetadata.class), budget, 3, () -> {}, policy, 32000, request -> request);
            turn.evidenceAvailable(() -> true);
            turn.grounded(grounded);
            var sent = new AtomicReference<Prompt>();
            when(provider.stream(any(Prompt.class))).thenAnswer(call -> {
                sent.set(call.getArgument(0));
                return Flux.just(response("Annual leave is twelve days [1]. Unused days expire on 31 March [1].", "stop", 12));
            });
            turn.stream(prompt).blockLast();
            String reminder = sent.get().getInstructions().getLast().getText();
            assertNotNull(reminder);
            assertTrue(reminder.contains("Cite every fact you take from the evidence, with only the evidence that states it"), reminder);
            assertTrue(reminder.contains("A table drawn from one source cites it once, on a source line"), reminder);
            assertEquals(grounded, sent.get().getContents().contains("# Answer only from the organization's documents"));
            assertFalse(sent.get().getContents().contains("Cite every statement"));
            assertFalse(sent.get().getContents().contains("Remember to provide inline citations"));
        }
    }

    @Test
    void missingTerminalMetadataFailsAndUnknownUsageIsNotFabricated() {
        when(provider.stream(any(Prompt.class))).thenReturn(Flux.just(response("Partial", "", 0)));
        assertEquals("CHAT_INCOMPLETE_RESPONSE", assertThrows(TurnFailureException.class,
                () -> guard.stream(prompt).blockLast()).code());
        assertFalse(guard.usageKnown());
        verify(process, never()).recordLlmInvocation(any());
    }

    @Test
    void usageReceivedBeforeProviderFailureIsStillRecorded() {
        when(provider.stream(any(Prompt.class))).thenReturn(Flux.concat(Flux.just(response("Partial", "", 12)),
                Flux.error(new IllegalStateException("provider failed"))));
        assertThrows(IllegalStateException.class, () -> guard.stream(prompt).blockLast());
        assertTrue(guard.usageKnown());
        verify(process).recordLlmInvocation(any());
    }

    @Test
    void synchronousUsageCompletenessIsTrackedButOnlyNativeCallerRecordsIt() {
        when(provider.call(any(Prompt.class))).thenReturn(response("{}", "stop", 7));
        guard.call(prompt);
        verify(process, never()).recordLlmInvocation(any());
        when(provider.stream(any(Prompt.class))).thenReturn(Flux.just(response("Answer", "stop", 12)));
        guard.stream(prompt).blockLast();
        assertTrue(guard.usageKnown());
        verify(process).recordLlmInvocation(any());
    }

    @Test
    void workMadeOnlyOfSynchronousCallsIsKnownOnceTheyReported() {
        // The guardrail check, meeting minutes and transcript corrections never stream: their usage was always recorded
        // as unknown because known usage required a streamed call.
        when(provider.call(any(Prompt.class))).thenReturn(response("{}", "stop", 7));
        guard.call(prompt);
        assertTrue(guard.usageKnown());
        assertTrue(guard.usageReported());
    }

    @Test
    void aSynchronousCallWithoutUsageIsNeitherKnownNorReported() {
        when(provider.call(any(Prompt.class))).thenReturn(response("{}", "stop", 0));
        guard.call(prompt);
        assertFalse(guard.usageKnown());
        assertFalse(guard.usageReported());
    }

    @Test
    void unknownTypedUsageKeepsWholeTurnAccountingUnknownAndBudgetStopsAllInference() {
        when(provider.call(any(Prompt.class))).thenReturn(response("{}", "stop", 0));
        guard.call(prompt);
        when(provider.stream(any(Prompt.class))).thenReturn(Flux.just(response("Answer", "stop", 12)));
        guard.stream(prompt).blockLast();
        assertFalse(guard.usageKnown());
        when(budget.earlyTerminationPolicy().shouldTerminate(process)).thenReturn(mock(EarlyTermination.class));
        assertEquals("CHAT_BUDGET_EXCEEDED", assertThrows(TurnFailureException.class, guard::checkActive).code());
        assertThrows(IllegalStateException.class, () -> guard.call(prompt));
        assertThrows(IllegalStateException.class, () -> guard.stream(prompt).blockLast());
        verify(provider).call(any(Prompt.class));
        verify(provider).stream(any(Prompt.class));
    }

    @Test
    void toolResponseContentCountsAgainstContextBeforeProviderInference() {
        var guarded = new ChatModelGuard(provider, process, mock(LlmMetadata.class), budget, 1, () -> {}, policy, 128, p -> p);
        var response = ToolResponseMessage.builder().responses(List.of(new ToolResponseMessage.ToolResponse(
                "tool-1", "search_knowledge", "private document ".repeat(1000)))).build();
        var request = new Prompt(List.of(response), prompt.getOptions());
        assertEquals("CHAT_CONTEXT_LIMIT", assertThrows(TurnFailureException.class, () -> guarded.stream(request).blockLast()).code());
        verify(provider, never()).stream(any(Prompt.class));
    }

    @Test
    void imageInputsCannotReachProviderUsingOnlyTheirTextBudget() {
        var media = new Media(MimeTypeUtils.IMAGE_PNG,
                new ByteArrayResource(new byte[]{1, 2, 3}));
        var message = UserMessage.builder().text("Inspect").media(List.of(media)).build();
        var guarded = new ChatModelGuard(provider, process, mock(LlmMetadata.class), budget, 3, () -> {},
                policy, ChatTurnSetup.IMAGE_INPUT_TOKENS - 1, p -> p);
        var request = new Prompt(List.of(message), prompt.getOptions());
        assertEquals("CHAT_CONTEXT_LIMIT", assertThrows(TurnFailureException.class, () -> guarded.stream(request).blockLast()).code());
        assertEquals("CHAT_CONTEXT_LIMIT", assertThrows(TurnFailureException.class, () -> guarded.call(request)).code());
        verify(provider, never()).stream(any(Prompt.class));
        verify(provider, never()).call(any(Prompt.class));
    }

    @Test
    void budgetPolicyRejectsExpandedContinuationBeforeAnotherProviderCall() {
        var tokens = Tokenizers.o200k();
        var policy = ModelRequestPolicy.hosted(tokens, p -> p);
        var guarded = new ChatModelGuard(provider, process, mock(LlmMetadata.class), budget, 3, () -> {},
                policy, 64, p -> p);
        when(provider.stream(any(Prompt.class))).thenReturn(Flux.just(response("first", "stop", 12)));
        assertEquals("first", guarded.stream(prompt).blockLast().getResult().getOutput().getText());
        assertEquals("CHAT_CONTEXT_LIMIT", assertThrows(TurnFailureException.class,
                () -> guarded.stream(new Prompt("Expanded tool result ".repeat(200))).blockLast()).code());
        assertTrue(guarded.usageKnown(), "A local rejection must not erase usage from completed native calls");
        verify(provider).stream(any(Prompt.class));
    }

    @Test
    void researchPromptsReachTheProviderUnchangedWithTheirToolChoiceAndOnlyTheCycleBound() {
        var research = new ChatModelGuard(provider, process, mock(LlmMetadata.class), budget, 2, () -> {}, policy, 32000,
                request -> { throw new AssertionError("Research guards never rewrite the final request"); });
        research.researchPrompts();
        research.evidenceAvailable(() -> true);
        research.toolChoice(request -> new Prompt(request.getInstructions(),
                assertInstanceOf(OpenAiChatOptions.class, request.getOptions()).mutate().toolChoice("required").build()));
        var sent = new CopyOnWriteArrayList<Prompt>();
        when(provider.stream(any(Prompt.class))).thenAnswer(call -> {
            sent.add(call.getArgument(0));
            var report = AssistantMessage.builder().content("")
                    .toolCalls(List.of(new AssistantMessage.ToolCall("call_1", "function", "generate_report", "{}"))).build();
            return Flux.just(new ChatResponse(List.of(new Generation(report, ChatGenerationMetadata.builder().finishReason("tool_calls").build())),
                    ChatResponseMetadata.builder().usage(new DefaultUsage(12, 12)).build()));
        });
        research.stream(prompt).blockLast();
        // The loop, not the guard, forces the report: a tool call on the last admitted cycle is not an error.
        research.stream(prompt).blockLast();
        assertEquals("CHAT_CYCLE_LIMIT", assertThrows(TurnFailureException.class, () -> research.stream(prompt).blockLast()).code());
        assertEquals(2, sent.size());
        for (var request : sent) {
            assertEquals(List.of("Question"), request.getInstructions().stream().map(Message::getText).toList(),
                    "No Chat tool guidance, citation or last-cycle reminder");
            assertEquals("required", assertInstanceOf(OpenAiChatOptions.class, request.getOptions()).getToolChoice());
        }
    }

    @Test
    void guardsSharingALedgerAdmitAgainstOneTurnBudget() {
        when(budget.getTokens()).thenReturn(300);
        var ledger = new ModelAdmissionLedger();
        var first = new ChatModelGuard(provider, process, mock(LlmMetadata.class), budget, 3, () -> {}, policy, 32000, p -> p, ledger);
        var second = new ChatModelGuard(provider, process, mock(LlmMetadata.class), budget, 3, () -> {}, policy, 32000, p -> p, ledger);
        var separate = new ChatModelGuard(provider, process, mock(LlmMetadata.class), budget, 3, () -> {}, policy, 32000, p -> p);
        first.outputLimit(200);
        second.outputLimit(200);
        separate.outputLimit(200);
        when(provider.stream(any(Prompt.class))).thenReturn(Flux.never(), Flux.just(response("own ledger", "stop", 12)));
        var running = first.stream(prompt).subscribe();
        try {
            assertEquals("CHAT_BUDGET_EXCEEDED", assertThrows(TurnFailureException.class, () -> second.stream(prompt).blockLast()).code(),
                    "A parallel research agent cannot spend the allowance another agent already reserved");
            assertEquals("own ledger", separate.stream(prompt).blockLast().getResult().getOutput().getText());
        } finally { running.dispose(); }
    }

    private ChatResponse response(String text, String reason, int tokens) {
        return new ChatResponse(List.of(new Generation(new AssistantMessage(text),
                ChatGenerationMetadata.builder().finishReason(reason).build())),
                ChatResponseMetadata.builder().usage(new DefaultUsage(tokens, tokens)).build());
    }
}
