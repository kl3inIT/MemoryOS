package io.memoryos.api.chat;

import io.memoryos.api.security.CurrentActor;
import io.memoryos.api.chat.contract.ChatBranchSelectionRequest;
import io.memoryos.api.chat.contract.ChatCitationEvidenceResponse;
import io.memoryos.api.chat.contract.ChatFollowUpsResponse;
import io.memoryos.api.chat.contract.ChatPersonaSelectionRequest;
import io.memoryos.api.chat.contract.ChatProjectSelectionRequest;
import io.memoryos.api.chat.contract.ChatReasoningSelectionRequest;
import io.memoryos.api.chat.contract.ChatSessionSettingsRequest;
import io.memoryos.api.chat.contract.ChatSessionTitleRequest;
import io.memoryos.api.chat.contract.ChatSessionResponse;
import io.memoryos.chat.ChatBranch;
import io.memoryos.chat.ChatCitationEvidenceService;
import io.memoryos.chat.ChatSessionService;
import io.memoryos.chat.ChatWorkspaceService;
import io.memoryos.chat.ChatTurnService;
import io.memoryos.chat.ChatPersonaService;
import io.memoryos.chat.ChatProjectService;
import io.memoryos.iam.IdentityContext;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping(value = "/api/chat/sessions/{sessionId}", produces = MediaType.APPLICATION_JSON_VALUE)
@Tag(name = "Chat")
@ApiResponse(responseCode = "400", description = "Invalid chat request")
@ApiResponse(responseCode = "403", description = "Tenant membership or CSRF requirement not met")
@ApiResponse(responseCode = "404", description = "Chat resource not accessible")
@ApiResponse(responseCode = "409", description = "Conversation is running or revision has changed")
@ApiResponse(responseCode = "401", description = "Authentication required", content = @Content)
@SecurityRequirement(name = "browserSession")
@SecurityRequirement(name = "bearerAuth")
class ChatSessionEditorController {
    private final ChatSessionService sessions;
    private final ChatTurnService turns;
    private final ChatPersonaService personas;
    private final ChatProjectService projects;
    private final ChatWorkspaceService workspace;
    private final ChatCitationEvidenceService evidence;
    ChatSessionEditorController(ChatSessionService sessions, ChatTurnService turns, ChatPersonaService personas, ChatProjectService projects,
                                ChatWorkspaceService workspace, ChatCitationEvidenceService evidence) {
        this.sessions = sessions; this.turns = turns; this.personas = personas; this.projects = projects;
        this.workspace = workspace; this.evidence = evidence;
    }
    @PutMapping("/title")
    @Operation(operationId = "renameChatSession", summary = "Rename an owned conversation")
    @ApiResponse(responseCode = "200", description = "Successful chat operation", useReturnTypeSchema = true)
    ChatSessionResponse rename(@CurrentActor IdentityContext identity,
            @PathVariable UUID sessionId, @Valid @RequestBody ChatSessionTitleRequest request) {
        return ChatSessionResponse.from(sessions.rename(identity.actorId(), sessionId, request.title()));
    }
    @DeleteMapping
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(operationId = "deleteChatSession", summary = "Delete an owned conversation and stop its active reply")
    void delete(@CurrentActor IdentityContext identity, @PathVariable UUID sessionId) {
        turns.delete(identity.actorId(), sessionId);
    }

    @PostMapping("/title")
    @Operation(operationId = "generateChatTitle", summary = "Generate a short owned conversation title once, preserving manual renames")
    @ApiResponse(responseCode = "200", description = "Current title, including fallback when naming is unavailable", useReturnTypeSchema = true)
    ChatSessionResponse generateTitle(@CurrentActor IdentityContext identity, @PathVariable UUID sessionId) {
        turns.generateTitle(identity.actorId(), sessionId);
        return ChatSessionResponse.from(sessions.get(identity.actorId(), sessionId));
    }
    @PostMapping("/messages/{messageId}/follow-ups")
    @Operation(operationId = "suggestChatFollowUps", summary = "Suggest questions to ask after the latest answer of an owned conversation, when the Tenant offers them")
    @ApiResponse(responseCode = "200", description = "Up to three questions; empty when the answer gets none", useReturnTypeSchema = true)
    ChatFollowUpsResponse suggestFollowUps(@CurrentActor IdentityContext identity, @PathVariable UUID sessionId,
            @PathVariable UUID messageId) {
        return new ChatFollowUpsResponse(turns.suggestFollowUps(identity.actorId(), sessionId, messageId));
    }
    @GetMapping("/messages/{messageId}/citation-evidence")
    @Operation(operationId = "readChatCitationEvidence", summary = "Read which passages support each citation of an answer in an owned conversation")
    @ApiResponse(responseCode = "200", description = "The answer's citation check; CHECKING is read again until it settles", useReturnTypeSchema = true)
    ChatCitationEvidenceResponse citationEvidence(@CurrentActor IdentityContext identity, @PathVariable UUID sessionId,
            @PathVariable UUID messageId) {
        return ChatCitationEvidenceResponse.from(evidence.read(identity.actorId(), sessionId, messageId));
    }
    @GetMapping("/branches")
    @Operation(operationId = "getChatBranches", summary = "Read version relationships in an owned conversation")
    @ApiResponse(responseCode = "200", description = "Successful chat operation", useReturnTypeSchema = true)
    List<ChatBranch> branches(@CurrentActor IdentityContext identity, @PathVariable UUID sessionId) {
        return sessions.branches(identity.actorId(), sessionId);
    }
    @PutMapping("/branch")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(operationId = "selectChatBranch", summary = "Select a message version without generating a reply")
    void branch(@CurrentActor IdentityContext identity,
            @PathVariable UUID sessionId, @Valid @RequestBody ChatBranchSelectionRequest request) {
        sessions.selectBranch(identity.actorId(), sessionId, request.messageId(), request.expectedChildId());
    }
    @PutMapping("/persona")
    @Operation(operationId = "selectChatPersona", summary = "Choose an authorized assistant for subsequent turns")
    @ApiResponse(responseCode = "200", description = "Successful chat operation", useReturnTypeSchema = true)
    ChatSessionResponse persona(@CurrentActor IdentityContext identity,
            @PathVariable UUID sessionId, @Valid @RequestBody ChatPersonaSelectionRequest request) {
        return ChatSessionResponse.from(personas.select(identity.actorId(), sessionId, request.personaId()));
    }
    @PutMapping("/project")
    @Operation(operationId = "moveChatProject", summary = "Move an owned conversation into or out of an owned project")
    @ApiResponse(responseCode = "200", description = "Successful chat operation", useReturnTypeSchema = true)
    ChatSessionResponse project(@CurrentActor IdentityContext identity,
            @PathVariable UUID sessionId, @RequestBody ChatProjectSelectionRequest request) {
        return ChatSessionResponse.from(projects.move(identity.actorId(), sessionId, request.projectId()));
    }
    @PutMapping("/reasoning")
    @Operation(operationId = "pinChatReasoningEffort",
            summary = "Pin how much this conversation's model should think, or clear the choice")
    @ApiResponse(responseCode = "200", description = "Successful chat operation", useReturnTypeSchema = true)
    ChatSessionResponse reasoning(@CurrentActor IdentityContext identity,
            @PathVariable UUID sessionId, @RequestBody ChatReasoningSelectionRequest request) {
        return ChatSessionResponse.from(sessions.pinReasoningEffort(identity.actorId(), sessionId, request.reasoningEffort()));
    }

    @PutMapping("/settings")
    @Operation(operationId = "configureChatSession", summary = "Atomically change assistant and project for subsequent turns")
    @ApiResponse(responseCode = "200", description = "Updated conversation settings", useReturnTypeSchema = true)
    ChatSessionResponse configure(@CurrentActor IdentityContext identity,
            @PathVariable UUID sessionId, @Valid @RequestBody ChatSessionSettingsRequest request) {
        return ChatSessionResponse.from(workspace.configure(identity.actorId(), sessionId, request.personaId(), request.projectId()));
    }
}
