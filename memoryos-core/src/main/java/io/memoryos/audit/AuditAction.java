package io.memoryos.audit;

import java.util.HashMap;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

/**
 * What an audit event records. Values are an append-only contract, as Onyx's {@code AuditAction} is: a recorded action
 * keeps its meaning forever, so an investigation into last quarter reads the same way as one into today. Adding an
 * action is a normal change; changing or removing one is not.
 *
 * <p>Each action declares the fields its {@code details} may carry. Onyx passes a free-form {@code extra} map and
 * relies on every call site to keep secrets out of it; here a field the action did not declare is rejected, so a
 * mistake at one call site cannot put a provider key into the record.
 *
 * <p>A historical action belongs to a feature MemoryOS no longer has. Its recorded events still read, filter and export,
 * and the catalog still lists it; nothing records it again ({@link AuditRecord#of} refuses it).
 */
public enum AuditAction {
    // Authentication.
    LOGIN("auth.login", AuditEventClass.AUTHENTICATION),
    LOGIN_FAILURE("auth.login_failure", AuditEventClass.AUTHENTICATION, "reason"),
    LOGOUT("auth.logout", AuditEventClass.AUTHENTICATION, "providerSessionEnded"),
    JIT_ADMIT("auth.jit_admit", AuditEventClass.AUTHENTICATION, "issuer"),

    // Account lifecycle.
    USER_INVITE("user.invite", AuditEventClass.ACCOUNT_CHANGE, "email", "expiresAt"),
    USER_INVITE_ROTATE("user.invite_rotate", AuditEventClass.ACCOUNT_CHANGE, "email", "expiresAt"),
    USER_INVITE_REVOKE("user.invite_revoke", AuditEventClass.ACCOUNT_CHANGE, "email"),
    USER_JOIN("user.join", AuditEventClass.ACCOUNT_CHANGE, "email", "admission"),
    USER_DEACTIVATE("user.deactivate", AuditEventClass.ACCOUNT_CHANGE, "email"),
    USER_REACTIVATE("user.reactivate", AuditEventClass.ACCOUNT_CHANGE, "email"),

    // Who holds which authority.
    USER_GROUP_CHANGE("user.group_change", AuditEventClass.USER_ACCESS_MANAGEMENT, "email", "added", "removed"),

    // Group lifecycle.
    GROUP_CREATE("user_group.create", AuditEventClass.GROUP_MANAGEMENT),
    GROUP_RENAME("user_group.rename", AuditEventClass.GROUP_MANAGEMENT, "before", "after"),
    GROUP_DELETE("user_group.delete", AuditEventClass.GROUP_MANAGEMENT, "memberCount"),
    GROUP_MEMBER_CHANGE("user_group.member_change", AuditEventClass.GROUP_MANAGEMENT, "added", "removed"),
    GROUP_MANAGER_CHANGE("user_group.manager_change", AuditEventClass.GROUP_MANAGEMENT, "member", "email", "manager"),
    GROUP_PERMISSION_CHANGE("user_group.permission_change", AuditEventClass.GROUP_MANAGEMENT, "before", "after"),

    // AI configuration.
    PROVIDER_CREATE("llm_provider.create", AuditEventClass.API_ACTIVITY, "adapter", "dataBoundary"),
    PROVIDER_UPDATE("llm_provider.update", AuditEventClass.API_ACTIVITY, "before", "after", "credentialChange"),
    PROVIDER_DELETE("llm_provider.delete", AuditEventClass.API_ACTIVITY, "adapter"),
    MODEL_CREATE("model.create", AuditEventClass.API_ACTIVITY, "provider"),
    MODEL_UPDATE("model.update", AuditEventClass.API_ACTIVITY, "provider"),
    MODEL_DELETE("model.delete", AuditEventClass.API_ACTIVITY, "provider"),
    MODEL_DEFAULT_CHANGE("model_default.change", AuditEventClass.API_ACTIVITY, "before", "after"),
    MODEL_FLOW_CHANGE("model_flow.change", AuditEventClass.API_ACTIVITY, "flow", "before", "after"),
    WEB_CONNECTION_CHANGE("web_connection.change", AuditEventClass.API_ACTIVITY, "change", "credentialChange"),
    VOICE_CONNECTION_CHANGE("voice_connection.change", AuditEventClass.API_ACTIVITY, "change", "credentialChange"),
    IMAGE_CONNECTION_CHANGE("image_connection.change", AuditEventClass.API_ACTIVITY, "change", "credentialChange"),
    SYSTEM_ONE_CONNECTION_CHANGE("system_one_connection.change", AuditEventClass.API_ACTIVITY, "change", "credentialChange"),
    OCR_CONNECTION_CHANGE("ocr_connection.change", AuditEventClass.API_ACTIVITY, "change", "credentialChange"),
    INTERPRETER_CHANGE("interpreter.change", AuditEventClass.API_ACTIVITY, "enabled"),
    CHAT_SETTINGS_CHANGE("chat_settings.change", AuditEventClass.API_ACTIVITY, "deepResearchEnabled", "chatHistoryVisibility",
            "groundedAnswers", "groundedAllowWeb", "guardrailTopics", "blockedPhrases", "followUpSuggestions"),
    /** MEM-195: a question stopped by a sensitive topic or a blocked phrase; the question itself is not recorded. */
    CHAT_GUARDRAIL_BLOCK("chat_guardrail.block", AuditEventClass.API_ACTIVITY, "rule", "topic", "agent", "session"),
    MCP_SERVER_CREATE("mcp_server.create", AuditEventClass.API_ACTIVITY, "after"),
    MCP_SERVER_UPDATE("mcp_server.update", AuditEventClass.API_ACTIVITY, "before", "after", "credentialChange"),
    MCP_SERVER_DELETE("mcp_server.delete", AuditEventClass.API_ACTIVITY, "url"),
    MCP_TOOL_CHANGE("mcp_tool.change", AuditEventClass.API_ACTIVITY, "tools", "enabled", "policy", "risk"),
    MCP_OAUTH_CLIENT_CHANGE("mcp_oauth_client.change", AuditEventClass.API_ACTIVITY, "change", "client", "issuer"),
    MCP_CONNECTION_CHANGE("mcp_connection.change", AuditEventClass.API_ACTIVITY, "change"),
    /** MEM-114: the per-Tenant switch of the MemoryOS MCP endpoint. Calls through the endpoint are not recorded. */
    MCP_ENDPOINT_CHANGE("mcp_endpoint.change", AuditEventClass.API_ACTIVITY, "enabled"),
    /**
     * MEM-207: an app trusted to connect to the MemoryOS MCP endpoint was added, switched on or off, or removed. The
     * endpoint's own calls are in its activity log, not the audit trail.
     */
    MCP_TRUSTED_APP_CHANGE("mcp_trusted_app.change", AuditEventClass.API_ACTIVITY, "change", "hosts"),
    IDENTITY_PROVIDER_CREATE("identity_provider.create", AuditEventClass.API_ACTIVITY, "after"),
    IDENTITY_PROVIDER_UPDATE("identity_provider.update", AuditEventClass.API_ACTIVITY, "before", "after"),
    IDENTITY_PROVIDER_DELETE("identity_provider.delete", AuditEventClass.API_ACTIVITY, "alias"),

    // Sources and the credentials that reach them.
    SOURCE_CREATE("source.create", AuditEventClass.API_ACTIVITY, "provider", "access", "groups"),
    SOURCE_UPDATE("source.update", AuditEventClass.API_ACTIVITY, "change", "before", "after"),
    SOURCE_DELETE("source.delete", AuditEventClass.API_ACTIVITY, "provider"),
    SOURCE_ACCESS_CHANGE("source.access_change", AuditEventClass.API_ACTIVITY, "before", "after"),
    SOURCE_MANAGER_CHANGE("source.manager_change", AuditEventClass.API_ACTIVITY, "before", "after"),
    SOURCE_GROUP_CHANGE("source.group_change", AuditEventClass.API_ACTIVITY, "added", "removed"),
    SOURCE_PAUSE("source.pause", AuditEventClass.API_ACTIVITY),
    SOURCE_RESUME("source.resume", AuditEventClass.API_ACTIVITY),
    SOURCE_ITEM_REMOVE("source.item_remove", AuditEventClass.API_ACTIVITY, "item"),
    SOURCE_REINDEX("source.reindex", AuditEventClass.API_ACTIVITY, "queued", "already_queued", "skipped"),
    CREDENTIAL_CREATE("credential.create", AuditEventClass.API_ACTIVITY, "provider", "authentication"),
    CREDENTIAL_UPDATE("credential.update", AuditEventClass.API_ACTIVITY, "provider", "change"),
    CREDENTIAL_DELETE("credential.delete", AuditEventClass.API_ACTIVITY, "provider"),

    // Historical: the Tenant's chat bots (MEM-246, MEM-263), removed with ADR 0032.
    CHANNEL_CREATE("channel.create", AuditEventClass.API_ACTIVITY, Era.HISTORICAL, "provider", "app"),
    CHANNEL_UPDATE("channel.update", AuditEventClass.API_ACTIVITY, Era.HISTORICAL, "change", "group"),
    CHANNEL_DELETE("channel.delete", AuditEventClass.API_ACTIVITY, Era.HISTORICAL, "provider"),
    /** A member linked their account on a bot's platform (MEM-263); the record names the member and the bot only. */
    CHANNEL_ACCOUNT_LINK("channel.account_link", AuditEventClass.ACCOUNT_CHANGE, Era.HISTORICAL),
    /** A member removed the link of their account on a bot's platform. */
    CHANNEL_ACCOUNT_UNLINK("channel.account_unlink", AuditEventClass.ACCOUNT_CHANGE, Era.HISTORICAL),

    // What a Tenant may spend on AI (MEM-123).
    AI_LIMIT_CREATE("ai_limit.create", AuditEventClass.API_ACTIVITY, "scope", "group", "after"),
    AI_LIMIT_UPDATE("ai_limit.update", AuditEventClass.API_ACTIVITY, "scope", "group", "before", "after"),
    AI_LIMIT_DELETE("ai_limit.delete", AuditEventClass.API_ACTIVITY, "scope", "group", "before"),
    /** A manager started a limit's count again from now at 0; the period set aside and what had been used in it. */
    AI_LIMIT_RECALCULATE("ai_limit.recalculate", AuditEventClass.API_ACTIVITY, "scope", "group", "before", "after"),

    // Reading other people's questions (MEM-125); Onyx records nothing here.
    CHAT_HISTORY_READ("chat_history.read", AuditEventClass.API_ACTIVITY, "person", "email", "messages"),
    CHAT_HISTORY_EXPORT("chat_history.export", AuditEventClass.API_ACTIVITY, "from", "to", "rows"),

    /**
     * Listening to a meeting's kept audio, by its owner or a reader it is shared with: the recording and its track,
     * at most once per person and recording every ten minutes, since one play reads the file in several ranges.
     */
    MEETING_AUDIO_READ("meeting_audio.read", AuditEventClass.API_ACTIVITY, "recording", "track"),

    // The audit stream's own reads that leave the system, and refused authority.
    AUDIT_EXPORT("audit.export", AuditEventClass.API_ACTIVITY, "from", "to", "rows"),
    PERMISSION_DENIED("permission.denied", AuditEventClass.API_ACTIVITY, "capability", "scope");

    private static final Map<String, AuditAction> BY_VALUE = buildIndex();

    private enum Era { CURRENT, HISTORICAL }

    private final String value;
    private final AuditEventClass eventClass;
    private final Era era;
    private final Set<String> fields;

    AuditAction(String value, AuditEventClass eventClass, String... fields) {
        this(value, eventClass, Era.CURRENT, fields);
    }

    AuditAction(String value, AuditEventClass eventClass, Era era, String... fields) {
        this.value = value;
        this.eventClass = eventClass;
        this.era = era;
        this.fields = Set.of(fields);
    }

    public String value() { return value; }

    public AuditEventClass eventClass() { return eventClass; }

    /** Whether the action belongs to a removed feature: its events are kept and read, and none is recorded any more. */
    public boolean historical() { return era == Era.HISTORICAL; }

    /** The only keys this action's {@code details} may carry. */
    public Set<String> fields() { return fields; }

    /** A stored event's action, or empty when a row predates it; a reader never fails over an unknown value. */
    public static Optional<AuditAction> of(String value) {
        return Optional.ofNullable(BY_VALUE.get(value));
    }

    private static Map<String, AuditAction> buildIndex() {
        var index = new HashMap<String, AuditAction>();
        for (AuditAction action : values()) {
            if (index.put(action.value, action) != null)
                throw new IllegalStateException("Duplicate audit action " + action.value);
        }
        return Map.copyOf(index);
    }
}
