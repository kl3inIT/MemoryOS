package io.memoryos.api;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.sun.net.httpserver.HttpServer;
import io.swagger.v3.core.util.Json;
import io.swagger.v3.core.util.Yaml;

import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest(properties = {
        "springdoc.api-docs.enabled=true",
        "spring.security.oauth2.resourceserver.jwt.issuer-uri=https://issuer.example.test",
        "spring.security.oauth2.resourceserver.jwt.jwk-set-uri=http://127.0.0.1:1/jwks",
        "memoryos.identity.audience=memoryos-api",
        "spring.security.oauth2.client.registration.memoryos.client-secret=client-secret",
        "memoryos.initial-tenant.id=10000000-0000-0000-0000-000000000024",
        "memoryos.initial-tenant.owner-subject=openapi-owner",
        "memoryos.initial-tenant.slug=openapi",
        "memoryos.initial-tenant.display-name=OpenAPI",
        "memoryos.initial-tenant.change-reference=TEST-OPENAPI-CONTRACT",
})
@AutoConfigureMockMvc(addFilters = false)
class OpenApiContractTest {

    private static final String WRITE_FLAG = "MEMORYOS_OPENAPI_WRITE";
    private static final HttpServer IDENTITY_SERVER = startIdentityServer();
    private static final String BROWSER_ISSUER =
            "http://127.0.0.1:" + IDENTITY_SERVER.getAddress().getPort();
    private static final Set<String> BROWSER_API_PATHS = Set.of(
            "/api/chat/sessions/{sessionId}/messages/{messageId}/apps/{callId}",
            "/api/chat/web",
            "/api/chat/web/connections",
            "/api/chat/web/connections/{provider}",
            "/api/chat/web/connections/{provider}/test",
            "/api/chat/web/connections/{provider}/engines",
            "/api/chat/web/selection",
            "/api/chat/system-one/types",
            "/api/chat/system-one/types/{provider}/connections",
            "/api/chat/system-one/connections",
            "/api/chat/system-one/connections/{id}",
            "/api/chat/system-one/connections/{id}/test",
            "/api/chat/system-one/tasks/{flow}",
            "/api/ocr/providers",
            "/api/ocr/connections",
            "/api/ocr/connections/{provider}",
            "/api/ocr/connections/{provider}/test",
            "/api/ocr/selection",
            "/api/chat/settings",
            "/api/chat/files",
            "/api/chat/files/policy",
            "/api/chat/files/uploads",
            "/api/chat/files/{fileId}",
            "/api/chat/files/{fileId}/text",
            "/api/chat/files/{fileId}/passages",
            "/api/chat/files/{fileId}/content",
            "/api/chat/files/{fileId}/preview",
            "/api/chat/files/{fileId}/thumbnail",
            "/api/chat/files/{fileId}/finalize",
            "/api/chat/files/{fileId}/retry",
            "/api/chat/documents/{documentId}",
            "/api/chat/document-sets",
            "/api/chat/document-sets/{documentSetId}",
            "/api/chat/document-sets/{documentSetId}/sharing",
            "/api/chat/group-options",
            "/api/chat/documents/{documentId}/original",
            "/api/chat/documents/{documentId}/spreadsheet",
            "/api/chat/images",
            "/api/chat/images/connections",
            "/api/chat/images/connections/{provider}",
            "/api/chat/images/connections/{provider}/test",
            "/api/chat/images/providers",
            "/api/chat/images/selection",
            "/api/chat/voice",
            "/api/chat/voice/connections",
            "/api/chat/voice/connections/{provider}",
            "/api/chat/voice/connections/{provider}/test",
            "/api/chat/voice/providers",
            "/api/chat/voice/selection",
            "/api/chat/voice/settings",
            "/api/chat/voice/synthesize",
            "/api/chat/voice/tickets",
            "/api/chat/image-artifacts/{artifactId}",
            "/api/chat/image-artifacts/{artifactId}/content",
            "/api/chat/library",
            "/api/chat/library/{source}/{id}/copy",
            "/api/chat/library/{source}/{id}",
            "/api/chat/library/search",
            "/api/chat/library/usage",
            "/api/chat/library/trash",
            "/api/chat/library/trash/empty",
            "/api/chat/library/{source}/{id}/restore",
            "/api/chat/library/{source}/{id}/purge",
            "/api/chat/library/archives",
            "/api/chat/library/archives/{archiveId}",
            "/api/chat/library/archives/{archiveId}/content",
            "/api/chat/library/shared",
            "/api/chat/library/documents",
            "/api/chat/library/documents/sources",
            "/api/chat/library/sources",
            "/api/chat/library/recent",
            "/api/chat/library/starred",
            "/api/chat/library/entries/{kind}/{id}/star",
            "/api/chat/library/entries/{kind}/{id}/opened",
            "/api/chat/file-artifacts/{artifactId}",
            "/api/chat/file-artifacts/{artifactId}/content",
            "/api/chat/file-artifacts/{artifactId}/preview",
            "/api/chat/file-artifacts/{artifactId}/chart",
            "/api/chat/file-artifacts/{artifactId}/pdf-preview",
            "/api/chat/interpreter",
            "/api/chat/interpreter/health",
            "/api/chat/model-default",
            "/api/chat/model-flows",
            "/api/meetings",
            "/api/meetings/{meetingId}",
            "/api/meetings/{meetingId}/notes",
            "/api/meetings/{meetingId}/speakers/{track}/{label}",
            "/api/meetings/{meetingId}/speakers/{track}/{label}/suggestion",
            "/api/meetings/{meetingId}/utterances/{utteranceId}/corrections",
            "/api/meetings/{meetingId}/end",
            "/api/meetings/{meetingId}/tickets",
            "/api/meetings/{meetingId}/bookmarks",
            "/api/meetings/{meetingId}/bookmarks/{bookmarkId}",
            "/api/meetings/{meetingId}/transcript",
            "/api/meetings/{meetingId}/corrections",
            "/api/meetings/{meetingId}/corrections/accept-all",
            "/api/meetings/{meetingId}/corrections/revert-all",
            "/api/meetings/{meetingId}/corrections/{correctionId}/accept",
            "/api/meetings/{meetingId}/corrections/{correctionId}/keep",
            "/api/meetings/{meetingId}/corrections/{correctionId}/revert",
            "/api/meetings/{meetingId}/minutes",
            "/api/meetings/{meetingId}/minutes/items",
            "/api/meetings/{meetingId}/minutes/items/{itemId}",
            "/api/meetings/{meetingId}/minutes/summary",
            "/api/meetings/{meetingId}/utterances/{utteranceId}/star",
            "/api/meetings/{meetingId}/utterances/{utteranceId}/speaker",
            "/api/meetings/{meetingId}/minutes/{itemId}",
            "/api/meetings/{meetingId}/minutes/export",
            "/api/meetings/{meetingId}/minutes/heading",
            "/api/meetings/transcribers",
            "/api/meetings/{meetingId}/recording",
            "/api/meetings/{meetingId}/recording/finalize",
            "/api/meetings/{meetingId}/recordings/{recordingId}",
            "/api/meetings/{meetingId}/shares",
            "/api/meetings/{meetingId}/library",
            "/api/ai-costs/summary",
            "/api/ai-costs/daily",
            "/api/ai-costs/breakdown",
            "/api/ai-costs/detail",
            "/api/ai-costs/mine",
            "/api/ai-costs/limits",
            "/api/ai-costs/limits/{limitId}",
            "/api/ai-costs/limits/{limitId}/recalculate",
            "/api/ai-costs/limits/mine",
            "/api/ai-costs/reports",
            "/api/audit/events",
            "/api/audit/events/{eventId}",
            "/api/audit/catalog",
            "/api/audit/export",
            "/api/ai-costs/reports/{reportId}/content",
            "/api/chat/preferences",
            "/api/chat/model-flows/{flow}",
            "/api/chat/models",
            "/api/chat/models/{modelId}",
            "/api/chat/models/{modelId}/validate",
            "/api/chat/model-personas",
            "/api/chat/personas/{personaId}/model",
            "/api/chat/personas",
            "/api/chat/personas/{personaId}",
            "/api/chat/personas/{personaId}/models",
            "/api/chat/personas/sources",
            "/api/chat/personas/administration",
            "/api/chat/personas/{personaId}/restore",
            "/api/chat/personas/{personaId}/copy",
            "/api/chat/personas/{personaId}/sharing",
            "/api/chat/personas/{personaId}/sharing/me",
            "/api/chat/personas/{personaId}/owner",
            "/api/chat/personas/{personaId}/listing",
            "/api/chat/personas/{personaId}/avatar",
            "/api/chat/persona-labels",
            "/api/chat/persona-labels/{labelId}",
            "/api/chat/persona-pins",
            "/api/chat/assistants",
            "/api/chat/persona-order",
            "/api/chat/prompt-shortcuts",
            "/api/chat/prompt-shortcuts/{shortcutId}",
            "/api/chat/prompt-shortcuts/{shortcutId}/hidden",
            "/api/chat/prompt-shortcuts/preferences",
            "/api/chat/prompt-shortcuts/public",
            "/api/chat/prompt-shortcuts/public/{shortcutId}",
            "/api/chat/projects",
            "/api/chat/projects/order",
            "/api/chat/projects/{projectId}",
            "/api/chat/projects/{projectId}/sessions",
            "/api/chat/provider-adapters",
            "/api/chat/providers",
            "/api/chat/providers/{providerId}",
            "/api/chat/providers/{providerId}/models",
            "/api/chat/providers/test",
            "/api/chat/providers/reported-models",
            "/api/chat/sessions",
            "/api/chat/sessions/search",
            "/api/chat/sessions/{sessionId}",
            "/api/chat/sessions/{sessionId}/title",
            "/api/chat/sessions/{sessionId}/reasoning",
            "/api/chat/sessions/{sessionId}/branches",
            "/api/chat/sessions/{sessionId}/archive",
            "/api/chat/sessions/{sessionId}/unarchive",
            "/api/chat/sessions/archive-all",
            "/api/chat/sessions/{sessionId}/messages/{messageId}/branch",
            "/api/chat/sessions/{sessionId}/messages/{messageId}/follow-ups",
            "/api/chat/sessions/{sessionId}/messages/{messageId}/citation-evidence",
            "/api/chat/shared/{sessionId}/messages/{messageId}/citation-evidence",
            "/api/chat/retention",
            "/api/chat/retention/preview",
            "/api/chat/memory",
            "/api/chat/memory/enabled",
            "/api/chat/history",
            "/api/chat/settings/history-visibility",
            "/api/chat/settings/grounded",
            "/api/chat/settings/follow-ups",
            "/api/chat/settings/guardrails",
            "/api/chat/history/{sessionId}",
            "/api/chat/history/export",
            "/api/chat/exports",
            "/api/chat/exports/{exportId}",
            "/api/chat/exports/{exportId}/content",
            "/api/chat/sessions/{sessionId}/branch",
            "/api/chat/sessions/{sessionId}/persona",
            "/api/chat/sessions/{sessionId}/project",
            "/api/chat/sessions/{sessionId}/sharing",
            "/api/chat/sessions/{sessionId}/settings",
            "/api/chat/sessions/{sessionId}/feedback",
            "/api/chat/shared/{sessionId}",
            "/api/chat/shared/{sessionId}/messages",
            "/api/chat/sessions/{sessionId}/messages",
            "/api/chat/sessions/{sessionId}/messages/{assistantMessageId}/cancel",
            "/api/chat/sessions/{sessionId}/messages/{assistantMessageId}/tool-calls/{toolCallId}/decision",
            "/api/chat/sessions/{sessionId}/messages/{assistantMessageId}/events",
            "/api/chat/sessions/{sessionId}/messages/{assistantMessageId}/feedback",
            "/api/chat/sessions/{sessionId}/messages/{userMessageId}/edit",
            "/api/chat/sessions/{sessionId}/messages/{userMessageId}/regenerate",
            "/api/search",
            "/api/search/documents/{documentId}",
            "/api/search/documents/{documentId}/original",
            "/api/search/documents/{documentId}/spreadsheet",
            "/api/search/documents/{documentId}/passages/{ordinal}/lines",
            "/api/search/documents/{documentId}/passages/{ordinal}/sentences",
            "/api/search/settings",
            "/api/search/settings/future",
            "/api/search/settings/future/switch",
            "/api/search/settings/past/{generationId}/restore",
            "/api/search/embedding-providers",
            "/api/search/embedding-providers/{providerId}",
            "/api/search/embedding-providers/test",
            "/api/search/embedding-models",
            "/api/identity/me",
            "/api/identity/me/language",
            "/api/identity/principals",
            "/api/identity-providers",
            "/api/identity-providers/discovery",
            "/api/identity-providers/{alias}",
            "/api/users",
            "/api/users/{actorId}/activate",
            "/api/users/{actorId}/deactivate",
            "/api/users/{actorId}/groups",
            "/api/groups",
            "/api/groups/capabilities",
            "/api/groups/{groupId}",
            "/api/groups/{groupId}/rename",
            "/api/groups/{groupId}/delete",
            "/api/groups/{groupId}/members",
            "/api/groups/{groupId}/candidates",
            "/api/groups/{groupId}/members/{actorId}/remove",
            "/api/groups/{groupId}/members/{actorId}/assign-manager",
            "/api/groups/{groupId}/members/{actorId}/remove-manager",
            "/api/groups/{groupId}/capabilities",
            "/api/groups/{groupId}/sources",
            "/api/groups/{groupId}/sources/{sourceId}/remove",
            "/api/invitations",
            "/api/invitations/current",
            "/api/invitations/{invitationId}/revoke",
            "/api/invitations/{invitationId}/rotate",
            "/api/mcp/connections",
            "/api/mcp/connections/{serverId}/api-key",
            "/api/mcp/connections/{serverId}/authorization",
            "/api/mcp/connections/{serverId}/connection",
            "/api/mcp/endpoint",
            "/api/mcp/endpoint/activity",
            "/api/mcp/endpoint/connection",
            "/api/mcp/endpoint/insights",
            "/api/mcp/endpoint/trusted-apps",
            "/api/mcp/endpoint/trusted-apps/{appId}",
            "/api/mcp/grants",
            "/api/mcp/group-options",
            "/api/mcp/servers",
            "/api/mcp/servers/{serverId}",
            "/api/mcp/servers/{serverId}/oauth/authorization",
            "/api/mcp/servers/{serverId}/oauth/clients",
            "/api/mcp/servers/{serverId}/oauth/clients/registrations",
            "/api/mcp/servers/{serverId}/oauth/clients/{clientId}",
            "/api/mcp/servers/{serverId}/oauth/connection",
            "/api/mcp/servers/{serverId}/oauth/discovery",
            "/api/mcp/servers/{serverId}/tools",
            "/api/mcp/servers/{serverId}/tools/policy",
            "/api/mcp/servers/{serverId}/tools/refresh",
            "/api/mcp/servers/{serverId}/tools/{toolId}/policy",
            "/api/source-operations/{operationId}",
            "/api/sources",
            "/api/sources/file",
            "/api/sources/page",
            "/api/sources/google-drive",
            "/api/sources/google-drive/selection-policy",
            "/api/sources/google-drive/selection-requests/{requestId}",
            "/api/sources/sharepoint",
            "/api/sources/sharepoint/selection-policy",
            "/api/sources/sharepoint/selection-requests/{requestId}",
            "/api/sources/{sourceId}/sharepoint",
            "/api/sources/{sourceId}/sharepoint/roots",
            "/api/sources/{sourceId}/sharepoint/scope",
            "/api/sources/{sourceId}/sharepoint/schedule",
            "/api/sources/{sourceId}/sharepoint/pause",
            "/api/sources/{sourceId}/sharepoint/sync",
            "/api/credentials/sharepoint",
            "/api/credentials/sharepoint/{credentialId}",
            "/api/credentials/sharepoint/{credentialId}/authentication",
            "/api/credentials/sharepoint/{credentialId}/test",
            "/api/sources/lark",
            "/api/sources/lark/credentials/{credentialId}/spaces",
            "/api/sources/lark/selection-requests/{requestId}",
            "/api/sources/{sourceId}/lark",
            "/api/sources/{sourceId}/lark/roots",
            "/api/sources/{sourceId}/lark/scope",
            "/api/sources/{sourceId}/lark/schedule",
            "/api/sources/{sourceId}/lark/pause",
            "/api/sources/{sourceId}/lark/sync",
            "/api/credentials/lark",
            "/api/credentials/lark/{credentialId}",
            "/api/credentials/lark/{credentialId}/secret",
            "/api/credentials/lark/{credentialId}/test",
            "/api/credentials/google-drive",
            "/api/credentials/google-drive/authorization",
            "/api/credentials/google-drive/service-account",
            "/api/credentials/google-drive/{credentialId}",
            "/api/credentials/google-drive/{credentialId}/browse",
            "/api/credentials/google-drive/{credentialId}/revoke",
            "/api/credentials/google-drive/{credentialId}/service-account",
            "/api/sources/{sourceId}/google-drive",
            "/api/sources/{sourceId}/google-drive/selection",
            "/api/sources/{sourceId}/google-drive/selection-tree",
            "/api/sources/{sourceId}/google-drive/selection-draft",
            "/api/sources/{sourceId}/google-drive/roots",
            "/api/sources/{sourceId}/google-drive/linked-documents/discover",
            "/api/sources/{sourceId}/google-drive/schedule",
            "/api/sources/{sourceId}/google-drive/pause",
            "/api/sources/{sourceId}/google-drive/sync",
            "/api/sources/group-options",
            "/api/sources/{sourceId}/groups",
            "/api/sources/{sourceId}",
            "/api/sources/{sourceId}/rename",
            "/api/sources/{sourceId}/access",
            "/api/sources/{sourceId}/manager",
            "/api/sources/{sourceId}/delete",
            "/api/sources/{sourceId}/pause",
            "/api/sources/{sourceId}/resume",
            "/api/sources/{sourceId}/index-attempts",
            "/api/sources/{sourceId}/runs",
            "/api/sources/{sourceId}/runs/{runId}",
            "/api/sources/{sourceId}/runs/{runId}/errors",
            "/api/sources/{sourceId}/items",
            "/api/sources/{sourceId}/uploads",
            "/api/sources/{sourceId}/uploads/{uploadId}/finalize",
            "/api/sources/{sourceId}/items/{itemId}/index-attempts",
            "/api/sources/{sourceId}/items/{itemId}/remove"
    );

    @Autowired
    private MockMvc mockMvc;

    @DynamicPropertySource
    static void browserProperties(DynamicPropertyRegistry registry) {
        ApiPostgresDatabase.configure(registry);
        registry.add("spring.security.oauth2.client.provider.memoryos.issuer-uri", () -> BROWSER_ISSUER);
        registry.add("memoryos.identity.keycloak.admin.server-url", () -> "http://127.0.0.1:1");
        registry.add("memoryos.identity.keycloak.admin.client-secret", () -> "test-provisioner-secret");
        registry.add(
                "memoryos.identity.keycloak.admin.action-redirect-uri",
                () -> "http://127.0.0.1/invite/activate"
        );
    }

    @AfterAll
    static void stopIdentityServer() {
        IDENTITY_SERVER.stop(0);
    }

    @Test
    void committedContractDescribesOnlyTheLiveBrowserApi() throws Exception {
        String generated = mockMvc.perform(get("/v3/api-docs/browser"))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsString();
        JsonNode actual = Json.mapper().readTree(generated);

        TreeSet<String> actualPaths = new TreeSet<>();
        actual.path("paths").fieldNames().forEachRemaining(actualPaths::add);
        assertEquals(BROWSER_API_PATHS, actualPaths);
        for (var path : BROWSER_API_PATHS) {
            for (var method : Set.of("post", "put", "patch", "delete")) {
                var operation = actual.path("paths").path(path).path(method);
                if (operation.isMissingNode()) continue;
                boolean csrf = false;
                for (var parameter : operation.path("parameters")) {
                    if (parameter.path("name").asText().equals("X-MemoryOS-CSRF")) {
                        csrf = parameter.path("required").asBoolean()
                                && parameter.path("in").asText().equals("header");
                    }
                }
                assertTrue(csrf, method + " " + path + " must document the mutation header");
            }
        }
        assertEquals("#/components/schemas/ChatModelValidationResult", actual.path("paths")
                .path("/api/chat/models/{modelId}/validate").path("post").path("responses").path("200")
                .path("content").path("application/json").path("schema").path("$ref").asText());
        var validationFields = actual.path("components").path("schemas").path("ChatModelValidationResult").path("properties");
        assertTrue(validationFields.has("reachable"));
        assertTrue(validationFields.has("failureCode"));
        assertEquals(2, validationFields.size());
        var searchSource = actual.path("components").path("schemas").path("ToolEvent")
                .path("properties").path("source");
        assertFalse(searchSource.has("$ref"), "A sibling object reference would reject null progress sources");
        assertEquals(2, searchSource.path("oneOf").size());
        assertEquals("#/components/schemas/ChatSource", searchSource.path("oneOf").get(0).path("$ref").asText());
        assertEquals("null", searchSource.path("oneOf").get(1).path("type").asText());
        for (var path : Set.of("/api/chat/models", "/api/chat/providers", "/api/chat/provider-adapters", "/api/chat/model-default")) {
            assertTrue(actual.path("paths").path(path).path("get").path("responses").path("200")
                    .path("content").path("application/json").path("schema").isObject(), path + " must generate a typed success response");
        }
        for (var path : BROWSER_API_PATHS.stream().filter(value -> value.startsWith("/api/chat/")).toList()) {
            for (var operation : actual.path("paths").path(path)) {
                for (var code : Set.of("400", "403", "404")) {
                    assertEquals("#/components/schemas/ApiProblem", operation.path("responses").path(code)
                            .path("content").path("application/problem+json").path("schema").path("$ref").textValue(), path + " " + code);
                }
            }
        }
        JsonNode revokeOperation = actual.path("paths")
                .path("/api/invitations/{invitationId}/revoke")
                .path("post");
        assertEquals("revokeInvitation", revokeOperation.path("operationId").textValue());
        assertEquals("Invitations", revokeOperation.path("tags").path(0).textValue());
        assertEquals(
                "Identity",
                actual.path("paths")
                        .path("/api/identity/me")
                        .path("get")
                        .path("tags")
                        .path(0)
                        .textValue()
        );
        assertFalse(actual.path("paths").has("/api/invitations/{invitationId}"));
        assertEquals(
                "uri-reference",
                actual.path("components")
                        .path("schemas")
                        .path("ApiProblem")
                        .path("properties")
                        .path("instance")
                        .path("format")
                        .textValue()
        );
        JsonNode tenantSchema = actual.path("components")
                .path("schemas")
                .path("CurrentIdentity")
                .path("properties")
                .path("tenant");
        assertEquals(2, tenantSchema.path("oneOf").size());
        assertEquals(
                "#/components/schemas/CurrentTenant",
                tenantSchema.path("oneOf").path(0).path("$ref").textValue()
        );
        assertEquals("null", tenantSchema.path("oneOf").path(1).path("type").textValue());

        for (String name : Set.of("SearchPage", "Result", "Section", "ChunkProvenance", "Passage", "SearchDocument", "ChatSession", "ChatMessage",
                "ProviderView", "Model", "ModelSettings", "Capabilities", "Pricing", "AvailableModel", "Descriptor",
                "TokenizerProfile", "Default", "PersonaModel", "ChatModelValidationResult", "ChatPersona", "ChatPersonaPage")) {
            JsonNode schema = actual.path("components").path("schemas").path(name);
            Set<String> fields = new TreeSet<>();
            schema.path("properties").fieldNames().forEachRemaining(fields::add);
            Set<String> required = new TreeSet<>();
            schema.path("required").forEach(value -> required.add(value.asText()));
            assertFalse(fields.isEmpty(), name);
            assertEquals(fields, required, name + " response fields must be required");
        }

        var schemas = actual.path("components").path("schemas");
        for (String field : Set.of("ModelSettings.pricing", "ModelSettingsInput.pricing", "AvailableModel.pricing",
                "Default.modelConfigurationId", "PersonaModel.modelConfigurationId", "ChatModelValidationResult.failureCode",
                "ChatPersonaPage.nextCursor", "Change.value")) {
            var parts = field.split("\\.");
            assertTrue(acceptsNull(schemas.path(parts[0]).path("properties").path(parts[1])),
                    field + " must accept an actual JSON null");
        }
        // A Chat citation reader answers null for a window that does not hold the cited passage (#1005). An enum
        // beside a type array would still reject that null, so the null is a oneOf branch, as for the other enums.
        var citation = schemas.path("ChatCitedDocument").path("properties").path("citation");
        assertEquals("null", citation.path("oneOf").path(1).path("type").asText(), "ChatCitedDocument.citation must accept null");
        assertEquals("[\"CITED\",\"UNCONFIRMED\",\"DOCUMENT_CHANGED\"]", citation.path("oneOf").path(0).path("enum").toString());
        // A saved Chat source is written with Jackson's defaults, so a member without a value arrives as JSON null: a
        // legacy citation's fingerprint (#1005), a file citation's character range, a Document citation's file fields.
        for (String field : List.of("ChatSource.documentId", "ChatSource.generation", "ChatSource.matchingOrdinal",
                "ChatSource.fileId", "ChatSource.fileLocation", "ChatSource.web", "ChatSource.mediaType",
                "ChatSource.providerUrl", "Provenance.fingerprint", "FileLocation.offset", "FileLocation.count",
                "FileLocation.generation", "FileLocation.ordinal", "FileLocation.fingerprint")) {
            var parts = field.split("\\.");
            assertTrue(acceptsNull(schemas.path(parts[0]).path("properties").path(parts[1])),
                    field + " must accept an actual JSON null");
        }
        var settingsRequired = new TreeSet<String>();
        schemas.path("ModelSettingsInput").path("required").forEach(value -> settingsRequired.add(value.asText()));
        // maxOutputTokens is optional: a provider that publishes no output limit gets no cap (Onyx).
        assertEquals(Set.of("contextWindow", "capabilities", "options", "tokenizerProfile"), settingsRequired);
        for (String requiredField : Set.of("ProviderInput.enabled", "ProviderInput.isPublic", "ModelInput.visible",
                "CapabilitiesInput.toolCalling", "CapabilitiesInput.vision", "CapabilitiesInput.reasoning",
                "PricingInput.inputPerMillion", "PricingInput.outputPerMillion")) {
            var parts = requiredField.split("\\.");
            var requiredFields = new TreeSet<String>();
            schemas.path(parts[0]).path("required").forEach(value -> requiredFields.add(value.asText()));
            assertTrue(requiredFields.contains(parts[1]), requiredField + " is rejected when omitted by the live JSON mapper");
        }
        assertEquals("listChatModelPersonas", actual.path("paths").path("/api/chat/model-personas").path("get").path("operationId").asText());
        for (var parameter : actual.path("paths").path("/api/chat/model-personas").path("get").path("parameters")) {
            if (parameter.path("name").asText().equals("limit")) {
                assertEquals("integer", parameter.path("schema").path("type").asText());
                assertEquals(25, parameter.path("schema").path("default").asInt());
                assertEquals(1, parameter.path("schema").path("minimum").asInt());
                assertEquals(100, parameter.path("schema").path("maximum").asInt());
            }
        }

        Path contract = repositoryRoot().resolve("openapi.yml");
        var fieldError = actual.path("components").path("schemas").path("ApiProblem")
                .path("properties").path("errors").path("items");
        assertEquals(4, fieldError.path("required").size());
        assertEquals(6, fieldError.path("properties").path("code").path("enum").size());
        assertFalse(fieldError.path("properties").path("params").path("additionalProperties").asBoolean());
        // The problem is closed, so every extension member a handler writes must be declared.
        var problem = actual.path("components").path("schemas").path("ApiProblem");
        assertFalse(problem.path("additionalProperties").asBoolean());
        for (String member : Set.of("code", "errors", "scope", "group", "resetsAt", "retryAfterSeconds", "usedBy")) {
            assertTrue(problem.path("properties").has(member), "ApiProblem must declare " + member);
        }
        for (String property : Set.of("personaId", "projectId")) {
            JsonNode schema = actual.path("components").path("schemas").path("CreateChatSession").path("properties").path(property);
            assertEquals("uuid", schema.path("format").textValue());
            assertEquals("[\"string\",\"null\"]", schema.path("type").toString());
        }
        if (Boolean.parseBoolean(System.getenv(WRITE_FLAG))) {
            Files.writeString(contract, Yaml.pretty(actual));
            return;
        }

        JsonNode expected = Yaml.mapper().readTree(Files.readString(contract));
        assertEquals(
                expected,
                actual,
                "openapi.yml is stale; refresh it with "
                        + "$env:MEMORYOS_OPENAPI_WRITE='true'; "
                        + ".\\gradlew.bat :memoryos-api:test --tests '*OpenApiContractTest*'"
        );
    }

    /** A null branch of a oneOf (references, enums) or {@code null} in an inline type array (scalars). */
    private static boolean acceptsNull(JsonNode property) {
        var variants = property.path("oneOf");
        if (variants.size() == 2) return variants.path(1).path("type").asText().equals("null");
        for (var type : property.path("type")) {
            if (type.asText().equals("null")) return true;
        }
        return false;
    }

    private static Path repositoryRoot() {
        Path candidate = Path.of("").toAbsolutePath();
        while (candidate != null && !Files.exists(candidate.resolve("settings.gradle.kts"))) {
            candidate = candidate.getParent();
        }
        if (candidate == null) {
            throw new IllegalStateException("Could not locate the repository root from the test working directory");
        }
        return candidate;
    }

    private static HttpServer startIdentityServer() {
        try {
            var server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
            server.createContext("/.well-known/openid-configuration", exchange -> {
                String issuer = "http://127.0.0.1:" + server.getAddress().getPort();
                byte[] body = """
                        {
                          "issuer": "%s",
                          "authorization_endpoint": "%s/authorize",
                          "token_endpoint": "%s/token",
                          "jwks_uri": "%s/jwks",
                          "userinfo_endpoint": "%s/userinfo",
                          "subject_types_supported": ["public"],
                          "id_token_signing_alg_values_supported": ["RS256"]
                        }
                        """.formatted(issuer, issuer, issuer, issuer, issuer).getBytes(UTF_8);
                exchange.getResponseHeaders().add("Content-Type", "application/json");
                exchange.sendResponseHeaders(200, body.length);
                try (var responseBody = exchange.getResponseBody()) {
                    responseBody.write(body);
                }
            });
            server.start();
            return server;
        } catch (IOException exception) {
            throw new IllegalStateException("Could not start test identity server", exception);
        }
    }
}
