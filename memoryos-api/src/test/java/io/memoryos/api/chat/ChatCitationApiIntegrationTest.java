package io.memoryos.api.chat;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.awaitility.Awaitility.await;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.sun.net.httpserver.HttpServer;
import io.memoryos.ai.ModelResolver;
import io.memoryos.ai.ProviderAdapter;
import io.memoryos.ai.ProviderCredentials;
import io.memoryos.ai.openai.OpenAiProviderAdapter;
import io.memoryos.api.ApiPostgresDatabase;
import io.memoryos.api.security.ActorAuthenticationToken;
import io.memoryos.connector.DocumentSourceMetadata;
import io.memoryos.connector.SourceDocumentAccessResolver;
import io.memoryos.connector.SourceSearchScope;
import io.memoryos.connector.SourceSearchService;
import io.memoryos.connector.SourceType;
import io.memoryos.document.DocumentChunk;
import io.memoryos.document.DocumentChunkPort;
import io.memoryos.document.DocumentId;
import io.memoryos.iam.IdentityContext;
import io.memoryos.objectstorage.ObjectStorage;
import io.memoryos.retrieval.SearchDocumentUnavailableException;
import io.memoryos.retrieval.SearchHit;
import io.memoryos.retrieval.SearchPage;
import io.memoryos.retrieval.opensearch.OpenSearchIndexService;
import io.memoryos.retrieval.query.SearchQuery;
import io.memoryos.retrieval.reading.SearchDocument;
import io.memoryos.shared.ActorId;
import io.memoryos.shared.TenantId;
import io.memoryos.shared.Tokenizers;
import io.swagger.v3.core.util.Json;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Pattern;
import java.util.stream.IntStream;
import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentMatchers;
import org.mockito.Mockito;
import org.springframework.ai.chat.messages.AssistantMessage;
import org.springframework.ai.chat.metadata.ChatGenerationMetadata;
import org.springframework.ai.chat.metadata.ChatResponseMetadata;
import org.springframework.ai.chat.metadata.DefaultUsage;
import org.springframework.ai.chat.model.ChatModel;
import org.springframework.ai.chat.model.ChatResponse;
import org.springframework.ai.chat.model.Generation;
import org.springframework.ai.chat.prompt.Prompt;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import reactor.core.publisher.Flux;

/**
 * #1005 through the real API, on PostgreSQL and Redis: an answer's citation is saved by the search tool with the
 * fingerprint of each cited passage's body, read back in the history, and read again by the Chat citation reader as
 * the served index changes; #1006, the answer's citation check saved and read per occurrence. The model, the OpenSearch
 * index and the chunk store are replaced; the reader's comparison
 * against a real index and chunk store is {@code SearchRebuildIntegrationTest}'s. This class runs on every pull request,
 * unlike {@link ChatSessionApiIntegrationTest}, which runs on main only.
 */
@SpringBootTest(properties = {
        "memoryos.chat.catalog.encryption-key=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
        "memoryos.mcp.credential-encryption-key=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
        "memoryos.mcp.redirect-uri=http://127.0.0.1:8080/login/oauth2/code/mcp",
        "spring.security.oauth2.resourceserver.jwt.issuer-uri=https://issuer.example.test",
        "spring.security.oauth2.resourceserver.jwt.jwk-set-uri=http://127.0.0.1:1/jwks",
        "memoryos.identity.audience=memoryos-api",
        "spring.security.oauth2.client.registration.memoryos.client-secret=client-secret",
        "memoryos.initial-tenant.id=10000000-0000-0000-0000-000000000024",
        "memoryos.initial-tenant.owner-subject=chat-owner",
        "memoryos.initial-tenant.slug=chat",
        "memoryos.initial-tenant.display-name=Chat",
        "memoryos.initial-tenant.change-reference=MEM-1005-TEST",
})
@AutoConfigureMockMvc
@SuppressWarnings({"SqlResolve", "SqlNoDataSourceInspection"})
class ChatCitationApiIntegrationTest {
    private static final HttpServer IDENTITY_SERVER = startIdentityServer();
    private static final String BROWSER_ISSUER = "http://127.0.0.1:" + IDENTITY_SERVER.getAddress().getPort();
    private static final UUID TENANT = UUID.fromString("10000000-0000-0000-0000-000000000024");
    @Autowired private MockMvc mockMvc;
    @Autowired private JdbcClient jdbc;
    @Autowired private ProviderCredentials credentials;
    /** The model behind every catalog binding here: the stubbed adapter builds each one on it. */
    @MockitoBean private ChatModel model;
    @MockitoSpyBean private OpenAiProviderAdapter providerAdapter;
    @MockitoBean private OpenSearchIndexService searchIndex;
    @MockitoBean private DocumentChunkPort chunks;
    @MockitoBean private SourceDocumentAccessResolver sourceAccess;
    @MockitoBean private SourceSearchService sourceSearch;
    @MockitoBean private ObjectStorage fileStorage;
    private final UUID searchSource = UUID.randomUUID();
    private ActorAuthenticationToken actor;
    private ActorAuthenticationToken other;

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        ApiPostgresDatabase.configure(registry);
        ChatTestRedis.configure(registry);
        registry.add("spring.security.oauth2.client.provider.memoryos.issuer-uri", () -> BROWSER_ISSUER);
        registry.add("memoryos.identity.keycloak.admin.server-url", () -> "http://127.0.0.1:1");
        registry.add("memoryos.identity.keycloak.admin.client-secret", () -> "test-provisioner-secret");
        registry.add("memoryos.identity.keycloak.admin.action-redirect-uri", () -> "http://127.0.0.1/invite/activate");
    }

    @AfterAll
    static void stopIdentityServer() { IDENTITY_SERVER.stop(0); }

    @BeforeEach
    @SuppressWarnings("resource") // Mockito records a factory call; the runtime cache owns the actual client.
    void actors() {
        Mockito.doReturn(false).when(providerAdapter).listsModels();
        when(sourceSearch.scope(any())).thenAnswer(call -> new SourceSearchScope(new TenantId(TENANT), call.getArgument(0),
                Map.of(searchSource, SourceType.FILE)));
        doAnswer(call -> new ProviderAdapter.Client(OpenAiProviderAdapter.binding(
                call.getArgument(1), call.getArgument(2), model, Tokenizers.o200k()), () -> {}))
                .when(providerAdapter).create(any(), any(), any(), any());
        catalogFixture();
        actor = actor();
        other = actor();
    }

    /** The model the Tenant's Chat default names in this class. */
    private static final String DEFAULT_MODEL = "gpt-6-luna";

    /**
     * The Chat default an administrator adds first: a public OpenAI provider with a key, and one model that every task
     * names. The catalog starts empty (MEM-211), so the first test to find no default adds it, and later tests see
     * whatever the earlier ones left, as they did when the deployment seeded it.
     */
    private void catalogFixture() {
        boolean unset = jdbc.sql("SELECT model_configuration_id IS NULL FROM chat_model_default WHERE tenant_id = :tenant")
                .param("tenant", TENANT).query(Boolean.class).single();
        if (!unset) return;
        UUID provider = UUID.randomUUID(), chatModel = UUID.randomUUID();
        String credential = credentials.update(TENANT, provider, null,
                new ProviderCredentials.Change(ProviderCredentials.Action.REPLACE, "test-only-model-is-mocked"));
        jdbc.sql("""
                INSERT INTO llm_provider(id, tenant_id, name, adapter_type, base_url, enabled, is_public, credential, revision, data_boundary)
                VALUES (:id, :tenant, 'OpenAI', 'openai', 'https://api.openai.com/v1', TRUE, TRUE, :credential, 1, 'EXTERNAL')
                """).param("id", provider).param("tenant", TENANT).param("credential", credential).update();
        var known = Objects.requireNonNull(ModelResolver.findKnown(DEFAULT_MODEL, providerAdapter.knownModels()));
        var settings = Json.mapper().createObjectNode().put("contextWindow", known.contextWindow())
                .put("maxOutputTokens", known.maxOutputTokens()).put("tokenizerProfile", "openai-o200k-v1");
        settings.putObject("capabilities").put("streaming", true).put("toolCalling", known.capabilities().toolCalling())
                .put("vision", known.capabilities().vision()).put("reasoning", known.capabilities().reasoning())
                .put("structuredOutput", known.capabilities().structuredOutput());
        settings.putObject("options").put("maxCompletionTokens", known.capabilities().reasoning());
        var pricing = settings.putObject("pricing").put("inputPerMillion", known.pricing().inputPerMillion())
                .put("outputPerMillion", known.pricing().outputPerMillion());
        if (known.pricing().cachedInputPerMillion() != null)
            pricing.put("cachedInputPerMillion", known.pricing().cachedInputPerMillion());
        jdbc.sql("""
                INSERT INTO model_configuration(id, tenant_id, provider_id, model_name, display_name, visible, settings, revision)
                VALUES (:id, :tenant, :provider, :name, :name, TRUE, CAST(:settings AS jsonb), 1)
                """).param("id", chatModel).param("tenant", TENANT).param("provider", provider).param("name", DEFAULT_MODEL)
                .param("settings", settings.toString()).update();
        jdbc.sql("UPDATE chat_model_default SET model_configuration_id = :model, revision = revision + 1 WHERE tenant_id = :tenant")
                .param("model", chatModel).param("tenant", TENANT).update();
        jdbc.sql("UPDATE model_flow_default SET model_configuration_id = :model WHERE tenant_id = :tenant AND model_configuration_id IS NULL")
                .param("model", chatModel).param("tenant", TENANT).update();
    }

    /** What the index serves of the cited document. */
    private record Served(String identity, UUID generation, List<String> passages, boolean removed) { }

    /**
     * #1005, through the real API: an answer's citation is saved by the search tool with the fingerprint of each cited
     * passage's body, read back in the history, and read again by the citation reader after the header changes, the
     * index is rebuilt under another chunk convention, the file gets a new generation, access is removed and the
     * document is removed; an answer saved before fingerprints still loads and is never drawn.
     */
    @Test
    void aSavedCitationIsReadAgainThroughTheApi() throws Exception {
        var document = UUID.randomUUID();
        var first = UUID.randomUUID();
        String overview = "Title: Báo cáo mẫu\nSection: Tổng quan\n\nTổng quan báo cáo năm 2026.";
        String revenue = "Title: Báo cáo mẫu\nSection: Doanh thu\n\nDoanh thu thuần năm 2026 đạt 120 tỷ đồng.";
        String income = "Title: Báo cáo mẫu\nSection: Thu nhập tài chính\n\nThu nhập tài chính năm 2026 đạt 8 tỷ đồng.";
        var served = new AtomicReference<>(new Served("index-v5", first, List.of(overview, revenue, income), false));
        var readers = ConcurrentHashMap.<ActorId>newKeySet();
        readers.add(actor.getPrincipal().actorId());
        readers.add(other.getPrincipal().actorId());
        when(searchIndex.identity()).thenAnswer(_ -> served.get().identity());
        when(searchIndex.batch(any(), any(), any(), any())).thenAnswer(call -> call.<List<SearchQuery>>getArgument(1).stream()
                .map(query -> query.text().equals("revenue") ? List.of(new SearchHit(document, first, 1, "Báo cáo mẫu", "text/plain",
                        revenue, "[]", Instant.EPOCH, .9)) : List.<SearchHit>of()).toList());
        when(searchIndex.document(any(), any(), any(), ArgumentMatchers.anyInt(), ArgumentMatchers.anyInt())).thenAnswer(call -> {
            var now = served.get();
            UUID generation = call.getArgument(2);
            int from = call.getArgument(3), limit = call.getArgument(4);
            if (now.removed() || !now.generation().equals(generation)) throw new SearchDocumentUnavailableException();
            int start = Math.min(from, now.passages().size()), end = Math.min(from + limit, now.passages().size());
            return new SearchDocument(document, generation, "Báo cáo mẫu", "text/plain", IntStream.range(start, end)
                    .mapToObj(ordinal -> new SearchPage.Passage(ordinal, now.passages().get(ordinal), "[]")).toList(),
                    start, now.passages().size(), end < now.passages().size());
        });
        when(chunks.currentGenerations(any(), any(), any())).thenAnswer(_ -> served.get().removed()
                ? Map.of() : Map.of(document, served.get().generation()));
        when(chunks.isCurrent(any(), any(), any(), any())).thenAnswer(call -> !served.get().removed()
                && call.<DocumentId>getArgument(1).value().equals(document) && served.get().generation().equals(call.getArgument(2)));
        when(sourceAccess.canRead(any(), any())).thenAnswer(call -> readers.contains(call.<ActorId>getArgument(0)));
        when(sourceSearch.readableMetadata(any(), any())).thenReturn(Map.of(document, List.of(new DocumentSourceMetadata(
                searchSource, UUID.randomUUID(), SourceType.FILE, Instant.EPOCH, Instant.EPOCH, List.of()))));
        when(model.call(any(Prompt.class))).thenAnswer(call -> {
            String text = call.<Prompt>getArgument(0).getContents();
            if (text.contains("provide a standalone query")) return response("{\"query\":\"revenue\"}", "stop", 7);
            if (text.contains("provide a set of keyword only queries")) return response("{\"queries\":[]}", "stop", 7);
            if (text.contains("You scope an internal search to a time filter")) return response("{\"field\":\"updated\",\"start\":null,\"end\":null}", "stop", 7);
            return response("{\"sections\":[1]}", "stop", 7);
        });
        var calls = new AtomicInteger();
        when(model.stream(any(Prompt.class))).thenAnswer(_ -> calls.incrementAndGet() == 1
                ? Flux.just(toolCalls(new AssistantMessage.ToolCall("search-1", "function", "search_knowledge", "{\"queries\":[\"revenue\"]}")))
                : Flux.just(response("Doanh thu thuần năm 2026 đạt 120 tỷ đồng [1].", "stop", 12)));
        var session = create();
        String id = send(session, UUID.randomUUID().toString()).path("assistantMessageId").asText();
        awaitOutcome(id, "COMPLETED");
        // #1006: the answer's citation check reads the cited passages again; it settles before the index changes.
        await().atMost(Duration.ofSeconds(30)).until(() -> !"CHECKING".equals(
                evidence(actor, session.path("id").asText(), id).path("status").asText()));

        // The answer keeps the fingerprint of each cited passage's body, never its text.
        var source = history(session).get(1).path("sources").get(0);
        assertEquals(document.toString(), source.path("documentId").asText());
        assertEquals(1, source.path("matchingOrdinal").asInt());
        String fingerprint = null;
        for (var passage : source.path("provenance")) {
            String body = DocumentChunk.body(List.of(overview, revenue, income).get(passage.path("ordinal").asInt()));
            assertEquals(HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(body.getBytes(UTF_8))),
                    passage.path("fingerprint").asText());
            if (passage.path("ordinal").asInt() == 1) fingerprint = passage.path("fingerprint").asText();
        }
        assertNotNull(fingerprint, "The matched passage is among the cited ones");
        String sources = jdbc.sql("SELECT sources::text FROM chat_message WHERE id = :id").param("id", UUID.fromString(id))
                .query(String.class).single();
        assertFalse(sources.contains("120 tỷ đồng"), "The conversation keeps no document text");

        String doc = document.toString();
        assertEquals("CITED", citation(actor, doc, first, 1, fingerprint).path("citation").asText());
        // A shared or branched conversation's reader reads the same citation under their own access.
        assertEquals("CITED", citation(other, doc, first, 1, fingerprint).path("citation").asText());
        assertEquals("UNCONFIRMED", citation(actor, doc, first, 1, null).path("citation").asText(),
                "A citation without a fingerprint is never drawn");

        // A renamed document or another heading trail keeps the cited body.
        served.set(new Served("index-v5", first, List.of(overview,
                "Title: Báo cáo mẫu đã đổi tên\nSection: Kết quả kinh doanh\n\nDoanh thu thuần năm 2026 đạt 120 tỷ đồng.", income), false));
        assertEquals("CITED", citation(actor, doc, first, 1, fingerprint).path("citation").asText());

        // A rebuild under another chunk convention numbers the same generation's passages again.
        served.set(new Served("index-v6", first, List.of(revenue, income), false));
        var rebuilt = citation(actor, doc, first, 1, fingerprint);
        assertEquals("UNCONFIRMED", rebuilt.path("citation").asText());
        assertEquals(first.toString(), rebuilt.path("generation").asText());
        assertEquals(income, rebuilt.path("passages").get(1).path("content").asText());
        assertEquals("CITED", citation(actor, doc, first, 0, fingerprint).path("citation").asText(), "The text moved, unchanged");

        // An answer saved before fingerprints existed still loads, with none.
        var legacy = Json.mapper().readTree(sources);
        for (var saved : legacy) for (var passage : saved.path("provenance")) ((ObjectNode) passage).remove("fingerprint");
        jdbc.sql("UPDATE chat_message SET sources = CAST(:sources AS jsonb) WHERE id = :id").param("sources", legacy.toString())
                .param("id", UUID.fromString(id)).update();
        var old = history(session).get(1).path("sources").get(0);
        assertEquals(source.path("provenance").size(), old.path("provenance").size());
        for (var passage : old.path("provenance")) assertTrue(passage.path("fingerprint").isNull() || passage.path("fingerprint").isMissingNode());

        // The file changes: the current generation opens, never the one saved; the original stays strict on it.
        var second = UUID.randomUUID();
        served.set(new Served("index-v6", second, List.of("Title: Báo cáo mẫu\nSection: Doanh thu\n\nDoanh thu thuần năm 2026 đạt 125 tỷ đồng."), false));
        Mockito.clearInvocations(searchIndex);
        var changed = citation(actor, doc, first, 1, fingerprint);
        assertEquals("DOCUMENT_CHANGED", changed.path("citation").asText());
        assertEquals(second.toString(), changed.path("generation").asText());
        assertTrue(changed.path("passages").get(0).path("content").asText().contains("125 tỷ đồng"));
        verify(searchIndex, never()).document(any(), any(), ArgumentMatchers.eq(first), ArgumentMatchers.anyInt(), ArgumentMatchers.anyInt());
        mockMvc.perform(get("/api/chat/documents/" + doc + "/original").param("generation", first.toString()).with(authentication(actor)))
                .andExpect(status().isNotFound());

        // A reader who lost access, and then everyone once the document is removed, opens nothing.
        readers.remove(other.getPrincipal().actorId());
        mockMvc.perform(citationRequest(other, doc, first, 1, fingerprint)).andExpect(status().isNotFound());
        assertEquals("DOCUMENT_CHANGED", citation(actor, doc, first, 1, fingerprint).path("citation").asText());
        served.set(new Served("index-v6", second, List.of(), true));
        mockMvc.perform(citationRequest(actor, doc, first, 1, fingerprint)).andExpect(status().isNotFound());
        mockMvc.perform(citationRequest(actor, doc, second, 0, null)).andExpect(status().isNotFound());
        assertEquals(2, history(session).size(), "The conversation still loads");
    }

    private MockHttpServletRequestBuilder citationRequest(ActorAuthenticationToken reader, String document, UUID generation,
                                                          int ordinal, @Nullable String fingerprint) {
        var request = get("/api/chat/documents/" + document).param("generation", generation.toString())
                .param("from", String.valueOf(Math.max(0, ordinal - 2))).param("ordinal", String.valueOf(ordinal))
                .with(authentication(reader));
        return fingerprint == null ? request : request.param("fingerprint", fingerprint);
    }

    /**
     * #1006, through the real API and PostgreSQL: after an answer the citation check reads the passages the model read
     * again, asks the citation-check task model once, and saves what supports each [n] occurrence; the owner and a
     * reader of the shared conversation read it per occurrence, never document text. A failed check, one lost with its
     * process and one still within its deadline read as such, and the segment's passage is read again through the
     * #1005 reader, which stops confirming it after a rebuild.
     */
    @Test
    void aCitationCheckIsSavedPerOccurrenceAndReadThroughTheApi() throws Exception {
        var document = UUID.randomUUID();
        var generation = UUID.randomUUID();
        String overview = "Title: Báo cáo mẫu\nSection: Tổng quan\n\nTổng quan báo cáo năm 2026.";
        String revenue = "Title: Báo cáo mẫu\nSection: Doanh thu\n\nDoanh thu thuần năm 2026 đạt 120 tỷ đồng.";
        String income = "Title: Báo cáo mẫu\nSection: Thu nhập tài chính\n\nThu nhập tài chính năm 2026 đạt 8 tỷ đồng.";
        var passages = new AtomicReference<>(List.of(overview, revenue, income));
        var identity = new AtomicReference<>("index-v5");
        when(searchIndex.identity()).thenAnswer(_ -> identity.get());
        when(searchIndex.batch(any(), any(), any(), any())).thenAnswer(call -> call.<List<SearchQuery>>getArgument(1).stream()
                .map(query -> query.text().equals("revenue") ? List.of(new SearchHit(document, generation, 1, "Báo cáo mẫu", "text/plain",
                        revenue, "[]", Instant.EPOCH, .9)) : List.<SearchHit>of()).toList());
        when(searchIndex.document(any(), any(), any(), ArgumentMatchers.anyInt(), ArgumentMatchers.anyInt())).thenAnswer(call -> {
            var now = passages.get();
            int from = call.getArgument(3), limit = call.getArgument(4);
            int start = Math.min(from, now.size()), end = Math.min(from + limit, now.size());
            return new SearchDocument(document, generation, "Báo cáo mẫu", "text/plain", IntStream.range(start, end)
                    .mapToObj(ordinal -> new SearchPage.Passage(ordinal, now.get(ordinal), "[]")).toList(), start, now.size(), end < now.size());
        });
        when(chunks.currentGenerations(any(), any(), any())).thenReturn(Map.of(document, generation));
        when(chunks.isCurrent(any(), any(), any(), any())).thenReturn(true);
        var canRead = new AtomicBoolean(true);
        when(sourceAccess.canRead(any(), any())).thenAnswer(_ -> canRead.get());
        when(sourceSearch.readableMetadata(any(), any())).thenReturn(Map.of(document, List.of(new DocumentSourceMetadata(
                searchSource, UUID.randomUUID(), SourceType.FILE, Instant.EPOCH, Instant.EPOCH, List.of()))));
        var checked = new CopyOnWriteArrayList<String>();
        var failCheck = new AtomicBoolean();
        when(model.call(any(Prompt.class))).thenAnswer(call -> {
            String text = call.<Prompt>getArgument(0).getContents();
            if (text.contains("provide a standalone query")) return response("{\"query\":\"revenue\"}", "stop", 7);
            if (text.contains("provide a set of keyword only queries")) return response("{\"queries\":[]}", "stop", 7);
            if (text.contains("You scope an internal search to a time filter")) return response("{\"field\":\"updated\",\"start\":null,\"end\":null}", "stop", 7);
            if (text.contains("check the citations of an answer")) {
                checked.add(text);
                if (failCheck.get()) throw new IllegalStateException("provider down");
                var ids = Pattern.compile("(s\\d+): (Doanh thu thuần|Thu nhập tài chính)").matcher(text);
                var found = new LinkedHashMap<String, String>();
                while (ids.find()) found.put(ids.group(2), ids.group(1));
                return response("{\"c1\": [\"" + found.get("Doanh thu thuần") + "\"], \"c2\": [\"" + found.get("Thu nhập tài chính")
                        + "\"], \"c3\": []}", "stop", 9);
            }
            return response("{\"sections\":[1]}", "stop", 7);
        });
        String answer = "Doanh thu thuần năm 2026 đạt 120 tỷ đồng [1]. Thu nhập tài chính là 8 tỷ đồng [1]. "
                + "Lợi nhuận tăng 30% [1]. Xem thêm `[1]` và [2].";
        var streams = new AtomicInteger();
        when(model.stream(any(Prompt.class))).thenAnswer(_ -> streams.incrementAndGet() % 2 == 1
                ? Flux.just(toolCalls(new AssistantMessage.ToolCall("search-" + streams.get(), "function", "search_knowledge", "{\"queries\":[\"revenue\"]}")))
                : Flux.just(response(answer, "stop", 12)));
        long usageBefore = checkUsage();
        var session = create();
        String sessionId = session.path("id").asText();
        String id = send(session, UUID.randomUUID().toString()).path("assistantMessageId").asText();
        awaitOutcome(id, "COMPLETED");
        await().atMost(Duration.ofSeconds(30)).until(() -> !"CHECKING".equals(evidence(actor, sessionId, id).path("status").asText()));

        var evidence = evidence(actor, sessionId, id);
        assertEquals("CHECKED", evidence.path("status").asText(), evidence.toString());
        var occurrences = evidence.path("occurrences");
        assertEquals(4, occurrences.size(), "Every mark in prose, the one in code left out");
        var bodies = List.of(overview, revenue, income);
        var first = occurrences.get(0);
        assertEquals(0, first.path("index").asInt());
        assertEquals("SUPPORTED", first.path("outcome").asText());
        assertEquals(1, first.path("sourceCitationId").asInt());
        var segment = first.path("segments").get(0);
        assertEquals(1, segment.path("ordinal").asInt());
        assertEquals("SENTENCE", segment.path("kind").asText());
        String body = DocumentChunk.body(revenue);
        assertEquals("Doanh thu thuần năm 2026 đạt 120 tỷ đồng.", body.substring(segment.path("start").asInt(), segment.path("end").asInt()));
        assertEquals(DocumentChunk.fingerprint(bodies.get(1)), segment.path("fingerprint").asText());
        assertEquals(2, occurrences.get(1).path("segments").get(0).path("ordinal").asInt(), "Another sentence for the second mark");
        assertEquals("NONE", occurrences.get(2).path("outcome").asText(), "A figure no passage states");
        assertTrue(occurrences.get(2).path("segments").isEmpty());
        assertEquals("UNCHECKED", occurrences.get(3).path("outcome").asText(), "[2] names no source");
        assertEquals(1, checked.size(), "One call per answer");
        assertTrue(checked.getFirst().contains("[1]{c1}") && !checked.getFirst().contains("Title: Báo cáo mẫu"), checked.getFirst());
        String stored = jdbc.sql("SELECT result::text FROM chat_citation_check WHERE message_id = :id").param("id", UUID.fromString(id))
                .query(String.class).single();
        assertFalse(stored.contains("120 tỷ đồng") || stored.contains("Doanh thu"), "The check keeps no document text");
        assertEquals(usageBefore + 1, checkUsage(), "The check's call is recorded as its own flow");

        // Another member reads it only through the shared conversation, and no longer once sharing ends.
        mockMvc.perform(get("/api/chat/sessions/" + sessionId + "/messages/" + id + "/citation-evidence").with(authentication(other)))
                .andExpect(status().isNotFound());
        mockMvc.perform(get("/api/chat/shared/" + sessionId + "/messages/" + id + "/citation-evidence").with(authentication(other)))
                .andExpect(status().isNotFound());
        mockMvc.perform(put("/api/chat/sessions/" + sessionId + "/sharing").with(authentication(actor)).with(csrf()).header("X-MemoryOS-CSRF", "1")
                .contentType(MediaType.APPLICATION_JSON).content("{\"enabled\":true,\"revision\":0}")).andExpect(status().isOk());
        var shared = Json.mapper().readTree(mockMvc.perform(get("/api/chat/shared/" + sessionId + "/messages/" + id + "/citation-evidence")
                .with(authentication(other))).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertEquals(evidence, shared);
        mockMvc.perform(get("/api/chat/shared/" + sessionId + "/messages/" + UUID.randomUUID() + "/citation-evidence")
                .with(authentication(other))).andExpect(status().isNotFound());
        mockMvc.perform(put("/api/chat/sessions/" + sessionId + "/sharing").with(authentication(actor)).with(csrf()).header("X-MemoryOS-CSRF", "1")
                .contentType(MediaType.APPLICATION_JSON).content("{\"enabled\":false,\"revision\":1}")).andExpect(status().isOk());
        mockMvc.perform(get("/api/chat/shared/" + sessionId + "/messages/" + id + "/citation-evidence").with(authentication(other)))
                .andExpect(status().isNotFound());

        // The segment is read again through the #1005 reader with its passage's fingerprint: confirmed now, and not
        // after a rebuild numbers the passages again, so the browser draws nothing.
        String fingerprint = segment.path("fingerprint").asText();
        assertEquals("CITED", citation(actor, document.toString(), generation, 1, fingerprint).path("citation").asText());
        identity.set("index-v6");
        passages.set(List.of(revenue, income));
        assertEquals("UNCONFIRMED", citation(actor, document.toString(), generation, 1, fingerprint).path("citation").asText());
        identity.set("index-v5");
        passages.set(List.of(overview, revenue, income));

        // A check whose call fails settles FAILED; the answer is untouched.
        failCheck.set(true);
        var second = create();
        String failed = send(second, UUID.randomUUID().toString()).path("assistantMessageId").asText();
        awaitOutcome(failed, "COMPLETED");
        await().atMost(Duration.ofSeconds(30)).until(() -> "FAILED".equals(evidence(actor, second.path("id").asText(), failed).path("status").asText()));
        assertEquals(answer, history(second).get(1).path("content").asText());
        assertEquals("MODEL", jdbc.sql("SELECT reason FROM chat_citation_check WHERE message_id = :id").param("id", UUID.fromString(failed))
                .query(String.class).single());

        // A check lost with its process stays CHECKING only until its deadline, then reads as failed.
        jdbc.sql("DELETE FROM chat_citation_check WHERE message_id = :id").param("id", UUID.fromString(failed)).update();
        jdbc.sql("INSERT INTO chat_citation_check(message_id, tenant_id, status, deadline_at) VALUES (:id, :tenant, 'CHECKING', CURRENT_TIMESTAMP + interval '1 minute')")
                .param("id", UUID.fromString(failed)).param("tenant", TENANT).update();
        assertEquals("CHECKING", evidence(actor, second.path("id").asText(), failed).path("status").asText());
        jdbc.sql("UPDATE chat_citation_check SET deadline_at = CURRENT_TIMESTAMP - interval '1 second' WHERE message_id = :id")
                .param("id", UUID.fromString(failed)).update();
        assertEquals("FAILED", evidence(actor, second.path("id").asText(), failed).path("status").asText());

        // Search uses bulk authorization. The post-answer check must recheck the asker's individual access before
        // sending passages to its model. A document that cannot be read leaves the completed answer untouched.
        failCheck.set(false);
        canRead.set(false);
        int modelCalls = checked.size();
        var unreadable = create();
        String unreadableSession = unreadable.path("id").asText();
        String unreadableId = send(unreadable, UUID.randomUUID().toString()).path("assistantMessageId").asText();
        awaitOutcome(unreadableId, "COMPLETED");
        await().atMost(Duration.ofSeconds(30)).until(() ->
                "FAILED".equals(evidence(actor, unreadableSession, unreadableId).path("status").asText()));
        assertEquals("UNREADABLE", jdbc.sql("SELECT reason FROM chat_citation_check WHERE message_id = :id")
                .param("id", UUID.fromString(unreadableId)).query(String.class).single());
        assertEquals(modelCalls, checked.size());
        assertEquals(answer, history(unreadable).get(1).path("content").asText());

        // An answer with no check, such as one saved before this change, is not checked; a question is not an answer.
        jdbc.sql("DELETE FROM chat_citation_check WHERE message_id = :id").param("id", UUID.fromString(failed)).update();
        assertEquals("NOT_CHECKED", evidence(actor, second.path("id").asText(), failed).path("status").asText());
        String question = history(second).get(0).path("id").asText();
        mockMvc.perform(get("/api/chat/sessions/" + second.path("id").asText() + "/messages/" + question + "/citation-evidence")
                .with(authentication(actor))).andExpect(status().isNotFound());
        // A message of another conversation is unavailable through this one.
        mockMvc.perform(get("/api/chat/sessions/" + sessionId + "/messages/" + failed + "/citation-evidence")
                .with(authentication(actor))).andExpect(status().isNotFound());
        verify(chunks, never()).read(any(), any(), any());
    }

    private long checkUsage() {
        return jdbc.sql("SELECT count(*) FROM ai_usage WHERE tenant_id = :tenant AND flow = 'CHAT_CITATION_CHECK'")
                .param("tenant", TENANT).query(Long.class).single();
    }

    private JsonNode evidence(ActorAuthenticationToken reader, String session, String message) throws Exception {
        return Json.mapper().readTree(mockMvc.perform(get("/api/chat/sessions/" + session + "/messages/" + message + "/citation-evidence")
                .with(authentication(reader))).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    private JsonNode citation(ActorAuthenticationToken reader, String document, UUID generation, int ordinal,
                              @Nullable String fingerprint) throws Exception {
        return Json.mapper().readTree(mockMvc.perform(citationRequest(reader, document, generation, ordinal, fingerprint))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    private ActorAuthenticationToken actor() {
        UUID id = UUID.randomUUID();
        jdbc.sql("INSERT INTO actors(id) VALUES (:id)").param("id", id).update();
        jdbc.sql("INSERT INTO tenant_memberships(tenant_id, actor_id, role, status) VALUES (:tenant, :actor, 'MEMBER', 'ACTIVE')")
                .param("tenant", TENANT).param("actor", id).update();
        // Invitation and JIT admission add the Basic edge; Chat capabilities derive from it.
        jdbc.sql("INSERT INTO iam_group_memberships(tenant_id,group_id,actor_id) SELECT tenant_id,id,:actor FROM iam_groups WHERE tenant_id=:tenant AND system_key='BASIC'")
                .param("tenant", TENANT).param("actor", id).update();
        return new ActorAuthenticationToken(new IdentityContext(new ActorId(id)));
    }

    private JsonNode create() throws Exception {
        return Json.mapper().readTree(mockMvc.perform(post("/api/chat/sessions").with(authentication(actor)).with(csrf())
                        .header("X-MemoryOS-CSRF", "1").contentType(MediaType.APPLICATION_JSON).content("{\"title\":\"Citations\"}"))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());
    }

    private JsonNode send(JsonNode session, String request) throws Exception {
        var body = Json.mapper().createObjectNode().put("parentMessageId", session.path("rootMessageId").asText())
                .put("clientRequestId", request).put("text", "Question");
        return Json.mapper().readTree(mockMvc.perform(post("/api/chat/sessions/" + session.path("id").asText() + "/messages")
                .with(authentication(actor)).with(csrf()).header("X-MemoryOS-CSRF", "1").contentType(MediaType.APPLICATION_JSON)
                .content(body.toString())).andExpect(status().isAccepted()).andReturn().getResponse().getContentAsString());
    }

    private JsonNode history(JsonNode session) throws Exception {
        return Json.mapper().readTree(mockMvc.perform(get("/api/chat/sessions/" + session.path("id").asText() + "/messages")
                .with(authentication(actor))).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    private void awaitOutcome(String id, String expected) {
        await().atMost(Duration.ofSeconds(10)).untilAsserted(() -> assertEquals(expected,
                jdbc.sql("SELECT status FROM chat_message WHERE id = :id").param("id", UUID.fromString(id)).query(String.class).single()));
    }

    private static ChatResponse response(String text, String reason, int tokens) {
        return new ChatResponse(List.of(new Generation(new AssistantMessage(text),
                ChatGenerationMetadata.builder().finishReason(reason).build())),
                ChatResponseMetadata.builder().usage(new DefaultUsage(tokens, tokens)).build());
    }

    private static ChatResponse toolCalls(AssistantMessage.ToolCall... calls) {
        return new ChatResponse(List.of(new Generation(AssistantMessage.builder().content("").toolCalls(List.of(calls)).build(),
                ChatGenerationMetadata.builder().finishReason("tool_calls").build())),
                ChatResponseMetadata.builder().usage(new DefaultUsage(12, 12)).build());
    }

    private static HttpServer startIdentityServer() {
        try {
            var server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
            server.createContext("/.well-known/openid-configuration", exchange -> {
                String issuer = "http://127.0.0.1:" + server.getAddress().getPort();
                byte[] body = """
                        {"issuer":"%s","authorization_endpoint":"%s/authorize","token_endpoint":"%s/token","jwks_uri":"%s/jwks",
                         "userinfo_endpoint":"%s/userinfo","subject_types_supported":["public"],
                         "id_token_signing_alg_values_supported":["RS256"]}
                        """.formatted(issuer, issuer, issuer, issuer, issuer).getBytes(UTF_8);
                exchange.getResponseHeaders().add("Content-Type", "application/json");
                exchange.sendResponseHeaders(200, body.length);
                try (var response = exchange.getResponseBody()) { response.write(body); }
            });
            server.start();
            return server;
        } catch (Exception exception) {
            throw new IllegalStateException("Could not start local identity server", exception);
        }
    }
}
