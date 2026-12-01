package io.memoryos.chat;

import io.memoryos.chat.session.persistence.JdbcChatCitationCheckRepository;
import io.memoryos.chat.session.persistence.JdbcChatRepository;
import io.memoryos.iam.IamAuthorization;
import io.memoryos.iam.IamCapability;
import io.memoryos.shared.ActorId;
import io.memoryos.iam.TenantAccessResolver;
import java.util.Objects;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * #1006: reads what an answer's citation check found, to whoever may read the answer: the conversation's owner, or a
 * member of its Tenant while it is shared. A message that is not a finished answer of that conversation is
 * unavailable, as every Chat route answers. A check still running past its deadline reads as failed.
 */
@Service
public class ChatCitationEvidenceService {
    private final TenantAccessResolver tenants;
    private final IamAuthorization authorization;
    private final JdbcChatRepository chats;
    private final JdbcChatCitationCheckRepository checks;

    public ChatCitationEvidenceService(TenantAccessResolver tenants, IamAuthorization authorization, JdbcChatRepository chats,
                                       JdbcChatCitationCheckRepository checks) {
        this.tenants = tenants;
        this.authorization = authorization;
        this.chats = chats;
        this.checks = checks;
    }

    /** The check of an answer in a conversation {@code actor} owns. */
    @Transactional(readOnly = true)
    public ChatCitationEvidence read(ActorId actor, UUID session, UUID message) {
        var tenant = tenants.findActiveTenant(actor).orElseThrow(ChatException::unavailable);
        chats.findOwned(tenant, actor, session, false).orElseThrow(ChatException::unavailable);
        return evidence(session, message);
    }

    /** The check of an answer in a conversation shared in {@code actor}'s Tenant. */
    @Transactional(readOnly = true)
    public ChatCitationEvidence readShared(ActorId actor, UUID session, UUID message) {
        authorization.require(actor, IamCapability.CHAT_READ, false);
        var tenant = tenants.findActiveTenant(actor).orElseThrow(ChatException::unavailable);
        chats.shared(tenant, session).orElseThrow(ChatException::unavailable);
        return evidence(session, message);
    }

    private ChatCitationEvidence evidence(UUID session, UUID message) {
        if (!checks.finishedAnswer(session, message)) throw ChatException.unavailable();
        var row = checks.find(session, message).orElse(null);
        if (row == null) return ChatCitationEvidence.NOT_CHECKED;
        return switch (row.status()) {
            case "CHECKED" -> new ChatCitationEvidence(ChatCitationEvidence.Status.CHECKED,
                    JdbcChatCitationCheckRepository.occurrences(Objects.requireNonNull(row.result())));
            case "CHECKING" -> row.expired() ? ChatCitationEvidence.FAILED : ChatCitationEvidence.CHECKING;
            default -> ChatCitationEvidence.FAILED;
        };
    }
}
