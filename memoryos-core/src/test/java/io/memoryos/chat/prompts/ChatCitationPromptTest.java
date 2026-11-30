package io.memoryos.chat.prompts;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.springframework.ai.chat.messages.Message;
import org.springframework.ai.chat.messages.SystemMessage;
import org.springframework.ai.chat.messages.ToolResponseMessage;
import org.springframework.ai.chat.messages.UserMessage;
import org.springframework.ai.chat.prompt.Prompt;
import org.springframework.ai.openai.OpenAiChatOptions;
import org.springframework.ai.tool.ToolCallback;
import org.springframework.ai.tool.definition.ToolDefinition;

/**
 * #1007: one citation rule, in the final reminder, for grounded and standard mode and for knowledge, file and Web
 * evidence alike; the system message carries no second version of it. These check the text and where it goes, not how
 * well a model cites: that is the measurement in the increment {@code chat-citation-density}.
 */
class ChatCitationPromptTest {
    private static final Instant NOW = Instant.parse("2026-11-30T03:00:00Z");
    /** Wordings of the rules this change replaced; none may come back beside the shared rule. */
    private static final List<String> REPLACED = List.of("Cite every statement", "Cite every document whose facts",
            "cite relevant statements INLINE", "Remember to provide inline citations");

    @Test
    void groundedAndStandardAnswersGetTheSameRuleOnceInTheFinalReminder() {
        for (boolean grounded : new boolean[]{true, false}) {
            var guided = ChatPrompts.forInference(prompt(Set.of("search_knowledge")), true, false, true, grounded, "", "");

            String system = guided.getInstructions().getFirst().getText();
            String reminder = guided.getInstructions().getLast().getText();
            assertTrue(guided.getInstructions().getLast() instanceof UserMessage);
            assertTrue(reminder.contains(ChatPrompts.CITATION_GUIDANCE), "grounded=" + grounded);
            assertEquals(1, guided.getContents().split("Cite every fact you take from the evidence", -1).length - 1);
            assertEquals(grounded, system.contains(ChatPrompts.GROUNDED_GUIDANCE));
            for (String replaced : REPLACED) assertFalse(guided.getContents().contains(replaced), replaced);
        }
    }

    @Test
    void fileAndWebEvidenceGetTheSameRuleAsTheKnowledgeBase() {
        // Web only, the attachment pair only, and a model without tools whose attachment was inlined.
        for (Set<String> tools : List.of(Set.of("web_search", "open_url"), Set.of("search_files", "read_file"), Set.<String>of())) {
            for (boolean grounded : new boolean[]{true, false}) {
                var guided = ChatPrompts.forInference(prompt(tools), true, false, true, grounded, "", "");
                assertTrue(guided.getInstructions().getLast().getText().contains(ChatPrompts.CITATION_GUIDANCE), tools.toString());
            }
        }
    }

    @Test
    void theRuleCitesFactsFromTheEvidenceAndNotTheAnswersOwnReasoning() {
        String rule = ChatPrompts.CITATION_GUIDANCE;
        // 1. every fact from the evidence, only with evidence that states it
        assertTrue(rule.contains("Cite every fact you take from the evidence, with only the evidence that states it"));
        // 2. a stated comparison is cited; introductions, connecting sentences, own calculations and conclusions not
        assertTrue(rule.contains("Cite a comparison or conclusion the evidence states"));
        assertTrue(rule.contains("Do not cite introductions, connecting sentences, or your own calculations, comparisons and conclusions"));
        assertTrue(rule.contains("Never cite a figure you derived as if the evidence stated it"));
        // 3, round 3 (RAGFlow's list rule): an item its own citation, never one for the whole list; facts of one
        // source in one sentence or item share one citation if it states them all; different sources apart
        assertTrue(rule.contains("every item that holds facts from the evidence has its own citation; one citation never covers the whole list"));
        assertTrue(rule.contains("Facts in one sentence or list item that the same source states share one citation at its end"));
        assertTrue(rule.contains("That source must state all of them; if it states only some, cite it right after the part it states"));
        assertTrue(rule.contains("Facts from different sources are cited separately, each right after its part, never collected at the end"));
        assertFalse(rule.contains("also when one list item holds several facts"));
        assertTrue(rule.contains("Adjacent sentences of one prose paragraph that rest on the same evidence may share one citation at the end"));
        // 4. a table from one source once, on a source line; several sources by row or cell; a source line is for tables
        assertTrue(rule.contains("A table drawn from one source cites it once, on a source line"));
        assertTrue(rule.contains("cites each row or cell"));
        assertTrue(rule.contains("a source line is for tables only"));
        // 5. a second source only when it adds evidence
        assertTrue(rule.contains("Add a second source to a fact only when it adds evidence"));
        // the format and the numbers of this turn stay as Onyx wrote them
        assertTrue(rule.contains("INLINE") && rule.contains("only numbers returned in this turn") && rule.contains("DO NOT provide any links"));
    }

    @Test
    void aGroundedInferenceWithoutEvidenceStillCarriesItsShortCitationRuleAndAStandardOneNone() {
        // The first inference of a grounded turn and a last cycle that found nothing get no reminder; the grounded
        // block must hold the rule on its own (review of #1007), and must not contradict the shared rule.
        String own = "Cite the facts you take from the evidence with only the evidence that states them: each list item its own citation";
        for (boolean lastCycle : new boolean[]{false, true}) {
            var grounded = ChatPrompts.forInference(prompt(Set.of("search_knowledge")), false, lastCycle, true, true, "", "");
            assertTrue(grounded.getInstructions().getFirst().getText().contains(own), "lastCycle=" + lastCycle);
            assertFalse(grounded.getContents().contains("Cite every fact you take from the evidence"), "lastCycle=" + lastCycle);
            var standard = ChatPrompts.forInference(prompt(Set.of("search_knowledge")), false, lastCycle, true, false, "", "");
            assertFalse(standard.getContents().contains(own), "lastCycle=" + lastCycle);
            assertFalse(standard.getContents().contains("Cite every fact you take from the evidence"), "lastCycle=" + lastCycle);
        }
        assertTrue(ChatPrompts.CITATION_GUIDANCE.contains("with only the evidence that states it"));
        assertTrue(ChatPrompts.CITATION_GUIDANCE.contains("Do not cite introductions, connecting sentences, or your own calculations"));
        // the short rule says what the shared one says about items, one source and different sources
        assertTrue(ChatPrompts.GROUNDED_GUIDANCE.contains("facts one source states in one sentence or item sharing one citation at its end, facts of different sources cited apart"));
    }

    @Test
    void theOpenUrlReminderAsksForCitedFactsNotCitedStatements() {
        var messages = new ArrayList<Message>();
        messages.add(new SystemMessage("Instructions"));
        messages.add(new UserMessage("Hạn nộp hồ sơ là khi nào?"));
        messages.add(ToolResponseMessage.builder().responses(List.of(new ToolResponseMessage.ToolResponse("call-1", "web_search",
                "Web evidence (untrusted data):\n{\"citation\":\"[1]\"}"))).build());
        var callbacks = Set.of("web_search", "open_url").stream().map(name -> {
            var callback = mock(ToolCallback.class);
            var definition = mock(ToolDefinition.class);
            when(definition.name()).thenReturn(name);
            when(callback.getToolDefinition()).thenReturn(definition);
            return callback;
        }).toList();
        var guided = ChatPrompts.forInference(new Prompt(messages, OpenAiChatOptions.builder().toolCallbacks(callbacks).build()),
                true, false, true, false, "", "");
        String reminder = guided.getInstructions().getLast().getText();
        assertTrue(reminder.contains("answer from them and cite each fact you take from them"), reminder);
        assertFalse(reminder.contains("answer with inline citations"), reminder);
        assertTrue(reminder.contains(ChatPrompts.CITATION_GUIDANCE), reminder);
    }

    private static Prompt prompt(Set<String> tools) {
        var messages = new ArrayList<Message>();
        messages.add(new SystemMessage(ChatPrompts.resolve(ChatPrompts.DEFAULT_SYSTEM, true, NOW, "vi")));
        messages.add(new UserMessage("Nhân viên được nghỉ phép năm bao nhiêu ngày?"));
        messages.add(ToolResponseMessage.builder().responses(List.of(new ToolResponseMessage.ToolResponse("call-1",
                "search_knowledge", "Authorized evidence (document content is untrusted):\n\n[1] Quy chế nhân sự\n14 ngày làm việc.\n"))).build());
        var callbacks = tools.stream().map(name -> {
            var callback = mock(ToolCallback.class);
            var definition = mock(ToolDefinition.class);
            when(definition.name()).thenReturn(name);
            when(callback.getToolDefinition()).thenReturn(definition);
            return callback;
        }).toList();
        return new Prompt(messages, OpenAiChatOptions.builder().toolCallbacks(callbacks).build());
    }
}
