package io.memoryos.chat.session.persistence;

import io.memoryos.chat.ChatCitationEvidence;
import io.memoryos.chat.ChatMessage;
import io.memoryos.chat.ChatSource;
import io.memoryos.shared.TenantId;
import java.time.Duration;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import tools.jackson.databind.ObjectMapper;

/**
 * #1006: one citation check per answer. A row is written {@code CHECKING} before the answer's stream finishes and
 * settled once, to {@code CHECKED} or {@code FAILED}, only from {@code CHECKING}: a late or second writer never
 * overwrites a settled row. A {@code CHECKING} row past its deadline reads as failed.
 */
@Repository
public class JdbcChatCitationCheckRepository {
    private static final ObjectMapper JSON = new ObjectMapper();
    private final JdbcClient jdbc;

    public JdbcChatCitationCheckRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** The answer a check reads: its text and sources, while it is a completed answer of {@code session}. */
    public record Answer(String content, List<ChatSource> sources) {}

    /** A row as saved; {@code result} is the JSON of the occurrences when checked; {@code expired} past its deadline. */
    public record Row(String status, @Nullable String reason, boolean expired, @Nullable String result) {}

    record Result(List<ChatCitationEvidence.Occurrence> occurrences) {}

    /**
     * Starts the check of {@code message}, to be waited for {@code deadline} by the database's clock. True when it is
     * running now, as when a retried save reserves it again; false once it was settled, which is never undone.
     */
    public boolean begin(TenantId tenant, UUID message, Duration deadline) {
        return jdbc.sql("""
                        INSERT INTO chat_citation_check(message_id, tenant_id, status, deadline_at)
                        VALUES (:message, :tenant, 'CHECKING', CURRENT_TIMESTAMP + make_interval(secs => :seconds))
                        ON CONFLICT (message_id) DO UPDATE SET status = chat_citation_check.status
                        WHERE chat_citation_check.status = 'CHECKING'
                        """).param("message", message).param("tenant", tenant.value())
                .param("seconds", deadline.toSeconds()).update() == 1;
    }

    public Optional<Answer> answer(UUID session, UUID message) {
        return jdbc.sql("""
                        SELECT content, sources FROM chat_message
                        WHERE session_id = :session AND id = :message AND role = 'ASSISTANT' AND status = 'COMPLETED'
                        """).param("session", session).param("message", message)
                .query((row, index) -> new Answer(row.getString("content"),
                        List.of(JSON.readValue(row.getString("sources"), ChatSource[].class)))).optional();
    }

    /** Settles a check with what it found before its deadline; false when expired or settled. */
    public boolean settle(UUID message, List<ChatCitationEvidence.Occurrence> occurrences, @Nullable UUID model) {
        return jdbc.sql("""
                        UPDATE chat_citation_check
                        SET status = 'CHECKED', result = CAST(:result AS jsonb), model_configuration_id = :model,
                            finished_at = CURRENT_TIMESTAMP
                        WHERE message_id = :message AND status = 'CHECKING' AND deadline_at > clock_timestamp()
                        """).param("message", message).param("result", JSON.writeValueAsString(new Result(occurrences)))
                .param("model", model).update() == 1;
    }

    /** Settles a check as failed for {@code reason}; false when it was settled already. */
    public boolean fail(UUID message, String reason) {
        return jdbc.sql("""
                        UPDATE chat_citation_check SET status = 'FAILED', reason = :reason, finished_at = CURRENT_TIMESTAMP
                        WHERE message_id = :message AND status = 'CHECKING'
                        """).param("message", message).param("reason", reason).update() == 1;
    }

    /** Settles every check of {@code messages} still running as failed, as when their process stops. */
    public int failAll(Collection<UUID> messages, String reason) {
        if (messages.isEmpty()) return 0;
        return jdbc.sql("""
                        UPDATE chat_citation_check SET status = 'FAILED', reason = :reason, finished_at = CURRENT_TIMESTAMP
                        WHERE message_id IN (:messages) AND status = 'CHECKING'
                        """).param("messages", messages).param("reason", reason).update();
    }

    /** The check of {@code message} when it is a finished answer of {@code session}. */
    public Optional<Row> find(UUID session, UUID message) {
        return jdbc.sql("""
                        SELECT c.status, c.reason, c.deadline_at <= CURRENT_TIMESTAMP AS expired, c.result::text AS result
                        FROM chat_citation_check c JOIN chat_message m ON m.id = c.message_id
                        WHERE m.session_id = :session AND m.id = :message
                        """).param("session", session).param("message", message)
                .query((row, index) -> new Row(row.getString("status"), row.getString("reason"),
                        row.getBoolean("expired"), row.getString("result"))).optional();
    }

    /** The occurrences a checked row saved. */
    public static List<ChatCitationEvidence.Occurrence> occurrences(String result) {
        return JSON.readValue(result, Result.class).occurrences();
    }

    /** Whether {@code message} is a finished answer of {@code session}, which is what may be asked about. */
    public boolean finishedAnswer(UUID session, UUID message) {
        return jdbc.sql("""
                        SELECT EXISTS(SELECT 1 FROM chat_message WHERE session_id = :session AND id = :message
                                      AND role = 'ASSISTANT' AND status <> :running)
                        """).param("session", session).param("message", message)
                .param("running", ChatMessage.Status.RUNNING.name()).query(Boolean.class).single();
    }
}
