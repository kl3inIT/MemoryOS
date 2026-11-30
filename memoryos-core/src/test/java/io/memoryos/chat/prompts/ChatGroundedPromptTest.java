package io.memoryos.chat.prompts;

import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.ai.chat.messages.SystemMessage;
import org.springframework.ai.chat.messages.UserMessage;
import org.springframework.ai.chat.prompt.Prompt;

class ChatGroundedPromptTest {
    @Test
    void aGroundedInferenceIsToldToLeaveUncitedTheReplyThatTheDocumentsDoNotCoverTheQuestion() {
        var prompt = new Prompt(List.of(new UserMessage("Doanh thu quý 3 là bao nhiêu?")));

        var guided = ChatPrompts.forInference(prompt, true, false, false, true);

        assertTrue(guided.getInstructions().getFirst() instanceof SystemMessage system
                && system.getText().contains(ChatPrompts.GROUNDED_GUIDANCE));
        // MEM-317: a cited "the documents do not cover it" passes the citation gate and hides MSG-25
        assertTrue(ChatPrompts.GROUNDED_GUIDANCE.contains("do not cover it, without any citation"));
        // #1007: the grounded block carries its own short citation rule, so an inference without evidence (the first,
        // or a last cycle) still has one; the final reminder adds the full rule once evidence arrives.
        assertTrue(ChatPrompts.GROUNDED_GUIDANCE.contains("Cite each fact you take from the evidence right after it, with only the evidence that states it, also when a list item holds several facts"));
        assertTrue(ChatPrompts.CITATION_GUIDANCE.contains("with only the evidence that states it, never evidence that was merely found"));
    }
}
