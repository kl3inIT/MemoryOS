package io.memoryos.ai;

/** A task that may use its own Tenant model instead of the conversation model (Onyx {@code LLMModelFlowType}). */
public enum ModelFlow {
    CHAT_NAMING,
    /**
     * The guardrail check before a grounded or guarded answer: small talk, a question or a blocked topic. It must
     * return a structured verdict, so it may use a model that does so reliably while the conversation model answers.
     */
    CHAT_GUARDRAIL,
    /** MEM-268: the summary that stands in for a long conversation's earlier turns, written after an answer. */
    CHAT_COMPACTION,
    /** MEM-280: the Agent Builder, which edits an assistant through tools, so its model must call them. */
    AGENT_BUILDER,
    /** Summary, decisions and action items for a recorded meeting. */
    MEETING_MINUTES,
    /** Proposals for the stretches of a transcript the speech provider was unsure of. */
    MEETING_CORRECTION,
    /**
     * #1006: after an answer, which segments of the passages the model read support each cited statement, so a
     * citation highlights only its evidence.
     */
    CHAT_CITATION_CHECK;

    /** Whether the task is a typed decision a System One connection can answer instead of a language model. */
    public boolean classifies() {
        return this == CHAT_GUARDRAIL;
    }

    /** Whether the task works through tool calls, so a model that cannot call tools is refused for it. */
    public boolean callsTools() {
        return this == AGENT_BUILDER;
    }

    /**
     * How hard the task's model thinks until an administrator picks a level: the minutes reason, because without it
     * their extraction was uneven; the helper tasks stay fast with thinking off.
     */
    public ReasoningEffort defaultEffort() {
        return this == MEETING_MINUTES ? ReasoningEffort.MEDIUM : ReasoningEffort.OFF;
    }
}
