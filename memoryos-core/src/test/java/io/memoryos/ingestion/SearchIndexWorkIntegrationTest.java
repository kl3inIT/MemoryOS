package io.memoryos.ingestion;

import io.memoryos.connector.SourceAclChanged;
import io.memoryos.connector.SourceMetadataChanged;
import io.memoryos.document.DocumentIndexState;
import io.memoryos.ingestion.SearchProjectionMaintenance;
import io.memoryos.shared.Sha256;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import io.memoryos.TestDatabase;
import com.zaxxer.hikari.HikariDataSource;
import io.memoryos.connector.SourceId;
import io.memoryos.document.DocumentChanged;
import io.memoryos.document.DocumentChunk;
import io.memoryos.document.DocumentContent;
import io.memoryos.document.DocumentContentException;
import io.memoryos.document.DocumentId;
import io.memoryos.document.application.DocumentChunkService;
import io.memoryos.document.application.StructuredDocumentChunker;
import io.memoryos.document.persistence.JdbcDocumentChunkRepository;
import io.memoryos.document.persistence.JdbcDocumentRepository;
import io.memoryos.document.persistence.JdbcExtractionArtifactRepository;
import io.memoryos.shared.TenantId;
import io.memoryos.ingestion.application.SearchIngestionCoordinator;
import io.memoryos.ingestion.persistence.JdbcOperationDispatchRepository;
import io.memoryos.ingestion.persistence.JdbcSearchWorkRepository;
import io.memoryos.objectstorage.ObjectContent;
import io.memoryos.objectstorage.ObjectMetadata;
import io.memoryos.objectstorage.ObjectStorage;
import io.memoryos.retrieval.indexing.SearchIndex;
import io.memoryos.retrieval.SearchUnavailableException;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.IntStream;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.junit.jupiter.Testcontainers;
import tools.jackson.databind.ObjectMapper;

// SQL is exercised against the isolated, migrated Testcontainers database.
@SuppressWarnings({"SqlResolve", "SqlNoDataSourceInspection"})
@Testcontainers
class SearchIndexWorkIntegrationTest {
    private HikariDataSource dataSource;
    private JdbcClient jdbc;
    private TransactionTemplate tx;
    private JdbcSearchWorkRepository work;
    private JdbcOperationDispatchRepository dispatch;
    private JdbcDocumentRepository documents;
    private JdbcExtractionArtifactRepository artifacts;
    private DocumentChunkService chunks;
    private JdbcDocumentChunkRepository chunkRepository;
    private TenantId tenant;
    private final SearchIndex index = mock(SearchIndex.class);
    private static final String IDENTITY = "memoryos-test-model-space";
    private static final String JSON = """
            {"schema":"memoryos-extraction-v1","blocks":[
            {"index":0,"kind":"HEADING","headingLevel":1,"text":"Nghỉ phép"},
            {"index":1,"kind":"PARAGRAPH","text":"Nhân viên có 12 ngày nghỉ phép.","provenance":[{"page_no":1}]}]}
            """;

    @BeforeEach
    void setup() throws Exception {
        dataSource = TestDatabase.freshPostgres();
        jdbc = JdbcClient.create(dataSource);
        tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        work = new JdbcSearchWorkRepository(jdbc);
        dispatch = new JdbcOperationDispatchRepository(jdbc);
        documents = new JdbcDocumentRepository(jdbc, new ObjectMapper(), event -> work.enqueue((DocumentChanged) event, IDENTITY, false));
        artifacts = new JdbcExtractionArtifactRepository(jdbc);
        var storage = mock(ObjectStorage.class);
        when(storage.open(any())).thenAnswer(_ -> new ObjectContent() {
            @Override public ObjectMetadata metadata() { throw new UnsupportedOperationException(); }
            @Override public InputStream inputStream() { return new ByteArrayInputStream(JSON.getBytes(StandardCharsets.UTF_8)); }
            @Override public void close() { }
        });
        chunkRepository = new JdbcDocumentChunkRepository(jdbc, new ObjectMapper());
        chunks = new DocumentChunkService(chunkRepository, storage, new StructuredDocumentChunker(new ObjectMapper()));
        tenant = new TenantId(UUID.randomUUID());
        jdbc.sql("INSERT INTO tenants(id,slug,display_name,status,bootstrap_reference) VALUES(:id,'search-test','Search','ACTIVE','MEM-46')")
                .param("id", tenant.value()).update();
        when(index.identity()).thenReturn(IDENTITY);
        when(index.identities()).thenReturn(List.of(IDENTITY));
    }

    @AfterEach
    void closeDatabase() {
        if (dataSource != null) {
            dataSource.close();
        }
    }

    @Test
    void commitPublishesDurableIntentAndWorkerOnlyMarksReadyAfterIndexSuccess() {
        DocumentId document = publish(null);
        assertEquals(1, count("search_index_operations"));
        assertEquals(0, count("document_chunks"));
        var delivery = delivery();
        try (var scheduler = Executors.newSingleThreadScheduledExecutor()) {
            var metrics = new SimpleMeterRegistry();
            var coordinator = new SearchIngestionCoordinator(work, chunks, index, tx, scheduler, metrics);
            assertEquals(IngestionCoordinator.Outcome.COMPLETED, coordinator.process(delivery));
            assertEquals(IngestionCoordinator.Outcome.SKIPPED, coordinator.process(delivery));
        }
        assertEquals(1, count("document_chunks"), "the heading opens the passage; it is not a chunk of its own");
        assertEquals("SUCCESS", jdbc.sql("SELECT status FROM search_index_operations").query(String.class).single());
        assertTrue(chunks.isCurrent(tenant, document, generation(document), IDENTITY));
        // MEM-135: readiness is recorded per index, so the document is not ready in another generation's index.
        assertEquals(generation(document), jdbc.sql("""
                SELECT generation FROM document_search_projection WHERE document_id=:document AND index_identity=:identity
                """).param("document", document.value()).param("identity", IDENTITY).query(UUID.class).single());
        assertFalse(chunks.isCurrent(tenant, document, generation(document), IDENTITY + "-future"));
        assertTrue(chunks.currentGenerations(tenant, List.of(document.value()), IDENTITY + "-future").isEmpty());
        verify(index, times(1)).index(any(), any());
        assertEquals(0, count("document_artifact_readers"));
    }

    @Test
    void rolledBackPublicationLeavesNoIntentAndReplacementFencesLateCompletion() {
        assertThrows(IllegalStateException.class, () -> tx.executeWithoutResult(_ -> {
            publish(null); throw new IllegalStateException("revoked extraction claim");
        }));
        assertEquals(0, count("documents")); assertEquals(0, count("search_index_operations"));
        var document = publish(null);
        var first = generation(document);
        doAnswer(_ -> { publish(document); return null; }).when(index).index(any(), any());
        try (var scheduler = Executors.newSingleThreadScheduledExecutor()) {
            var metrics = new SimpleMeterRegistry();
            var coordinator = new SearchIngestionCoordinator(work, chunks, index, tx, scheduler, metrics);
            assertEquals(IngestionCoordinator.Outcome.SKIPPED, coordinator.process(delivery()));
        }
        assertNotEquals(first, generation(document));
        assertFalse(chunks.isCurrent(tenant, document, first, IDENTITY));
        assertEquals(2, count("search_index_operations"));
        assertTrue(jdbc.sql("SELECT searchable_generation IS NULL FROM documents").query(Boolean.class).single());
    }

    @Test
    void replacementKeepsThePreviousGenerationSearchableUntilTheNewOneIsReady() {
        var document = publish(null);
        try (var scheduler = Executors.newSingleThreadScheduledExecutor()) {
            var coordinator = new SearchIngestionCoordinator(work, chunks, index, tx, scheduler, new SimpleMeterRegistry());
            assertEquals(IngestionCoordinator.Outcome.COMPLETED, coordinator.process(delivery()));
            var served = generation(document);
            publish(document);
            var replacement = generation(document);
            assertTrue(chunks.isCurrent(tenant, document, served, IDENTITY), "Publishing a replacement must not hide the served generation");
            assertEquals(Map.of(document.value(), served), chunks.currentGenerations(tenant, List.of(document.value()), IDENTITY));
            assertEquals(Map.of(document.value(), Set.of(served, replacement)), chunks.retainedGenerations(tenant, List.of(document.value())));

            var source = mapToFileSource(document);
            tx.executeWithoutResult(_ -> work.enqueueSourceAccess(tenant, source, IDENTITY));
            assertEquals(served, jdbc.sql("SELECT generation FROM search_index_operations WHERE action='ACCESS'").query(UUID.class).single(),
                    "Access changes during a rewrite refresh the generation still being served");
            jdbc.sql("UPDATE search_index_operations SET next_dispatch_at=CURRENT_TIMESTAMP + INTERVAL '1' HOUR WHERE action='ACCESS'").update();

            var attempts = new AtomicInteger();
            doAnswer(_ -> {
                assertTrue(chunks.isCurrent(tenant, document, served, IDENTITY), "A claimed rewrite must keep serving the previous generation");
                if (attempts.getAndIncrement() == 0) throw new SearchUnavailableException();
                return null;
            }).when(index).index(any(), any());
            assertEquals(IngestionCoordinator.Outcome.FAILED, coordinator.process(delivery()));
            assertTrue(chunks.isCurrent(tenant, document, served, IDENTITY), "A failed rewrite must keep serving the previous generation");
            assertEquals("SEARCH_INDEX_FAILED", jdbc.sql("SELECT search_error_code FROM documents").query(String.class).single());

            jdbc.sql("UPDATE search_index_operations SET next_dispatch_at=CURRENT_TIMESTAMP - INTERVAL '1' SECOND WHERE action='INDEX' AND generation=:generation")
                    .param("generation", replacement).update();
            assertEquals(IngestionCoordinator.Outcome.COMPLETED, coordinator.process(delivery()));
            assertTrue(chunks.isCurrent(tenant, document, replacement, IDENTITY));
            assertFalse(chunks.isCurrent(tenant, document, served, IDENTITY));
            assertEquals(Map.of(document.value(), Set.of(replacement)), chunks.retainedGenerations(tenant, List.of(document.value())));
        }
        verify(index, times(2)).purgeObsolete(tenant, document, IDENTITY);
    }

    @Test
    void providerFailureRetainsRetryAndAnExpiredClaimCannotComplete() {
        var document = publish(null);
        doThrow(new SearchUnavailableException()).when(index).index(any(), any());
        try (var scheduler = Executors.newSingleThreadScheduledExecutor()) {
            var metrics = new SimpleMeterRegistry();
            var coordinator = new SearchIngestionCoordinator(work, chunks, index, tx, scheduler, metrics);
            assertEquals(IngestionCoordinator.Outcome.FAILED, coordinator.process(delivery()));
        }
        assertEquals("NOT_STARTED", jdbc.sql("SELECT status FROM search_index_operations").query(String.class).single());
        assertFalse(chunks.isCurrent(tenant, document, generation(document), IDENTITY));
        jdbc.sql("UPDATE search_index_operations SET next_dispatch_at=CURRENT_TIMESTAMP - INTERVAL '1' SECOND WHERE document_id=:document")
                .param("document", document.value()).update();
        var first = tx.execute(_ -> work.claim(delivery()).orElseThrow());
        jdbc.sql("UPDATE search_index_operations SET lease_expires_at=CURRENT_TIMESTAMP - INTERVAL '1' SECOND, next_dispatch_at=CURRENT_TIMESTAMP - INTERVAL '1' SECOND WHERE document_id=:document")
                .param("document", document.value()).update();
        var second = tx.execute(_ -> work.claim(delivery()).orElseThrow());
        assertNotEquals(first.token(), second.token());
        assertFalse(work.finish(first, "SUCCESS", null));
        assertTrue(work.finish(second, "SUCCESS", null));
    }

    @Test
    void aPassagesLocatedLinesAreStoredBesideItsProvenanceAndReadBackByOrdinal() {
        var document = publish(null);
        var generation = generation(document);
        var reader = tx.execute(_ -> chunkRepository.openReader(tenant, document, generation).orElseThrow());
        String lines = "[{\"page_no\":2,\"text\":\"Nghỉ phép năm\",\"bbox\":{\"l\":10.0,\"t\":20.0,\"r\":110.0,"
                + "\"b\":40.0,\"coord_origin\":\"TOPLEFT\",\"frame_width\":400.0,\"frame_height\":300.0,"
                + "\"polygon\":[[10.0,20.0],[110.0,20.0],[110.0,40.0],[10.0,40.0]]}},{\"text\":\"không có khung\"}]";
        var chunks = List.of(
                new DocumentChunk(0, "Nghỉ phép năm", List.of(), 0, 0, "{\"page_no\":2}", Sha256.hex("Nghỉ phép năm"), 5,
                        lines),
                new DocumentChunk(1, "Phụ lục", List.of(), 1, 0, "{\"page_no\":3}", Sha256.hex("Phụ lục"), 3),
                new DocumentChunk(2, "Hỏng", List.of(), 2, 0, "{\"page_no\":4}", Sha256.hex("Hỏng"), 2, "[{\"text\":"));
        try {
            assertEquals(Boolean.TRUE, tx.execute(_ -> chunkRepository.publish(reader, chunks)));
            assertEquals(chunks, chunkRepository.load(tenant, document, generation).orElseThrow().chunks());

            var read = chunkRepository.passageLines(tenant, document, generation, 0);
            assertEquals(1, read.size(), "an entry without a box marks nothing");
            assertEquals(2, read.getFirst().pageNo());
            assertEquals("Nghỉ phép năm", read.getFirst().text());
            assertEquals(4, Objects.requireNonNull(read.getFirst().bbox().polygon()).size());
            assertEquals(400.0, read.getFirst().bbox().frameWidth());
            assertEquals(List.of(), chunkRepository.passageLines(tenant, document, generation, 1));
            assertEquals(List.of(), chunkRepository.passageLines(tenant, document, generation, 2), "unreadable lines mark nothing");
            assertEquals(List.of(), chunkRepository.passageLines(tenant, document, generation, 3));
            assertEquals(List.of(), chunkRepository.passageLines(tenant, document, UUID.randomUUID(), 0));
        } finally {
            chunkRepository.closeReader(reader.readerId());
        }
    }

    @Test
    void publishesMultipleChunkBatchesAndRollsBackReplacementWhenALaterBatchFails() {
        var document = publish(null);
        var generation = generation(document);
        var reader = tx.execute(_ -> chunkRepository.openReader(tenant, document, generation).orElseThrow());
        var expected = IntStream.range(0, 259).mapToObj(ordinal -> {
            String text = "Dòng " + ordinal + ": 'nghỉ phép'; \"nội dung\" ? :value";
            return new DocumentChunk(ordinal, text, List.of("Quy định", "Mục " + ordinal), ordinal, 0,
                    "[{\"page_no\":1}]", Sha256.hex(text), 30);
        }).toList();
        try {
            assertEquals(Boolean.TRUE, tx.execute(_ -> chunkRepository.publish(reader, expected)));
            assertEquals(expected, chunkRepository.load(tenant, document, generation).orElseThrow().chunks());

            var invalidReplacement = new ArrayList<>(expected);
            invalidReplacement.set(128, expected.getFirst());
            assertThrows(DataIntegrityViolationException.class,
                    () -> tx.execute(_ -> chunkRepository.publish(reader, invalidReplacement)));

            // The failed second statement must roll back the first statement and the initial DELETE.
            assertEquals(expected, chunkRepository.load(tenant, document, generation).orElseThrow().chunks());
            assertEquals(259, jdbc.sql("SELECT chunk_count FROM documents WHERE id=:id")
                    .param("id", document.value()).query(Integer.class).single());
        } finally {
            chunkRepository.closeReader(reader.readerId());
        }
    }

    @Test
    void sourceAccessChangeRefreshesIndexedAccessInPlaceWithoutHidingOrRewritingContent() {
        var document = publish(null);
        try (var scheduler = Executors.newSingleThreadScheduledExecutor()) {
            var coordinator = new SearchIngestionCoordinator(work, chunks, index, tx, scheduler, new SimpleMeterRegistry());
            assertEquals(IngestionCoordinator.Outcome.COMPLETED, coordinator.process(delivery()));
            var source = mapToFileSource(document);
            tx.executeWithoutResult(_ -> work.enqueueSourceAccess(tenant, source, IDENTITY));
            tx.executeWithoutResult(_ -> work.enqueueSourceAccess(tenant, source, IDENTITY));
            assertEquals(1, jdbc.sql("SELECT COUNT(*) FROM search_index_operations WHERE action='ACCESS' AND status='NOT_STARTED'")
                    .query(Integer.class).single(), "Repeated changes collapse into one pending refresh");
            assertEquals(IngestionCoordinator.Outcome.COMPLETED, coordinator.process(delivery()));
        }
        verify(index).updateAccess(tenant, document, generation(document), IDENTITY);
        verify(index, times(1)).index(any(), any());
        assertTrue(chunks.isCurrent(tenant, document, generation(document), IDENTITY), "An access refresh must not hide the document");
        assertEquals("SUCCESS", jdbc.sql("SELECT status FROM search_index_operations WHERE action='ACCESS'").query(String.class).single());
    }

    @Test
    void accessRefreshWaitsForAPendingContentRewriteInsteadOfWritingStaleFields() {
        var document = publish(null);
        jdbc.sql("UPDATE search_index_operations SET next_dispatch_at=CURRENT_TIMESTAMP + INTERVAL '1' HOUR WHERE action='INDEX'").update();
        jdbc.sql("""
                INSERT INTO search_index_operations(id,tenant_id,document_id,generation,action,index_identity,next_dispatch_at)
                VALUES (:id,:tenant,:document,:generation,'ACCESS',:identity,CURRENT_TIMESTAMP - INTERVAL '1' MINUTE)
                """).param("id", UUID.randomUUID()).param("tenant", tenant.value()).param("document", document.value())
                .param("generation", generation(document)).param("identity", IDENTITY).update();
        try (var scheduler = Executors.newSingleThreadScheduledExecutor()) {
            var coordinator = new SearchIngestionCoordinator(work, chunks, index, tx, scheduler, new SimpleMeterRegistry());
            assertEquals(IngestionCoordinator.Outcome.SKIPPED, coordinator.process(delivery()));
        }
        verify(index, times(0)).updateAccess(any(), any(), any(), any());
        assertEquals("NOT_STARTED", jdbc.sql("SELECT status FROM search_index_operations WHERE action='ACCESS'").query(String.class).single());
    }

    @Test
    void reconcileScanPagesEveryDocumentOnceInTenantAndDocumentOrderAcrossTenants() {
        var other = new TenantId(UUID.randomUUID());
        // A deployment holds one Tenant; the scan must not rely on it.
        jdbc.sql("ALTER TABLE tenants DROP CONSTRAINT IF EXISTS uq_tenants_deployment_slot").update();
        jdbc.sql("INSERT INTO tenants(id,slug,display_name,status,bootstrap_reference) VALUES(:id,'search-other','Other','ACTIVE','MEM-46')")
                .param("id", other.value()).update();
        for (int i = 0; i < 3; i++) { publish(null); publish(other, null); }
        // PostgreSQL's uuid order, not Java's signed UUID comparison, is the order the cursor follows.
        var expected = jdbc.sql("SELECT tenant_id,id FROM documents ORDER BY tenant_id,id")
                .query((rs, _) -> rs.getObject("tenant_id", UUID.class) + "/" + rs.getObject("id", UUID.class)).list();
        var seen = new ArrayList<String>();
        boolean crossedTenants = false;
        DocumentIndexState.Cursor cursor = null;
        for (int page = 0; page < 10; page++) {
            var states = chunks.scan(IDENTITY, cursor, 2);
            if (states.isEmpty()) break;
            crossedTenants |= states.stream().map(state -> state.tenantId()).distinct().count() > 1;
            states.forEach(state -> seen.add(state.tenantId().value() + "/" + state.documentId().value()));
            cursor = states.getLast().cursor();
        }
        assertEquals(6, expected.size());
        assertEquals(expected, seen, "Every document exactly once, in (Tenant, Document) order");
        assertTrue(crossedTenants, "A page that ends inside one Tenant continues into the next");
        assertEquals(expected.subList(0, 2), chunks.scan(IDENTITY, null, 2).stream()
                .map(state -> state.tenantId().value() + "/" + state.documentId().value()).toList(), "A null cursor starts a new pass");
    }

    @Test
    void reconcileRepairsAccessDriftOfACompleteGenerationWithoutHidingIt() {
        var document = publish(null);
        try (var scheduler = Executors.newSingleThreadScheduledExecutor()) {
            var coordinator = new SearchIngestionCoordinator(work, chunks, index, tx, scheduler, new SimpleMeterRegistry());
            assertEquals(IngestionCoordinator.Outcome.COMPLETED, coordinator.process(delivery()));
        }
        var maintenance = new SearchProjectionMaintenance(chunks, work, index,
                new DataSourceTransactionManager(dataSource), 64);
        when(index.inspect(any(), any())).thenAnswer(call -> projections(call.getArgument(0), SearchIndex.Projection.STALE_FIELDS));
        maintenance.reconcile();
        assertTrue(chunks.isCurrent(tenant, document, generation(document), IDENTITY), "Access-only drift must keep the document searchable");
        assertEquals("NOT_STARTED", jdbc.sql("SELECT status FROM search_index_operations WHERE action='ACCESS'").query(String.class).single());
        assertEquals("SUCCESS", jdbc.sql("SELECT status FROM search_index_operations WHERE action='INDEX'").query(String.class).single());

        Mockito.doAnswer(call -> projections(call.getArgument(0), SearchIndex.Projection.INCOMPLETE)).when(index).inspect(any(), any());
        maintenance.reconcile();
        assertFalse(chunks.isCurrent(tenant, document, generation(document), IDENTITY), "Missing chunks still require a full rewrite");
        assertEquals("NOT_STARTED", jdbc.sql("SELECT status FROM search_index_operations WHERE action='INDEX'").query(String.class).single());
    }

    @Test
    void repairAndRebuildLeaveAContentRejectionFailedButRetryAnOldRetryableFailure() {
        publish(null);
        doThrow(new DocumentContentException("SEARCH_INDEX_CONTENT_LIMIT", "document exceeds chunk limit"))
                .when(index).index(any(), any());
        try (var scheduler = Executors.newSingleThreadScheduledExecutor()) {
            var coordinator = new SearchIngestionCoordinator(work, chunks, index, tx, scheduler, new SimpleMeterRegistry());
            assertEquals(IngestionCoordinator.Outcome.FAILED, coordinator.process(delivery()));
        }
        jdbc.sql("UPDATE search_index_operations SET completed_at=CURRENT_TIMESTAMP - INTERVAL '1' HOUR").update();
        var maintenance = new SearchProjectionMaintenance(chunks, work, index, new DataSourceTransactionManager(dataSource), 64);
        maintenance.reconcile();
        assertEquals("FAILED", jdbc.sql("SELECT status FROM search_index_operations").query(String.class).single(),
                "Repair must not retry content that fails the same way every time");
        assertEquals("SEARCH_INDEX_CONTENT_LIMIT", jdbc.sql("SELECT search_error_code FROM documents").query(String.class).single());

        // The same rejection in an index being rebuilt is not queued again either.
        jdbc.sql("UPDATE search_index_operations SET index_identity=:future").param("future", IDENTITY + "-future").update();
        assertEquals(0, work.enqueueRebuild(IDENTITY + "-future", 64));

        jdbc.sql("UPDATE search_index_operations SET index_identity=:identity, error_code='SEARCH_INDEX_FAILED'")
                .param("identity", IDENTITY).update();
        maintenance.reconcile();
        assertEquals("NOT_STARTED", jdbc.sql("SELECT status FROM search_index_operations").query(String.class).single(),
                "A failure that may heal is still retried after 15 minutes");
    }

    @Test
    void autoSyncPermissionChangeRefreshesTheChangedDocumentsOfASyncSourceOnly() {
        var document = publish(null);
        try (var scheduler = Executors.newSingleThreadScheduledExecutor()) {
            var coordinator = new SearchIngestionCoordinator(work, chunks, index, tx, scheduler, new SimpleMeterRegistry());
            assertEquals(IngestionCoordinator.Outcome.COMPLETED, coordinator.process(delivery()));
            var source = mapToFileSource(document);
            var maintenance = new SearchProjectionMaintenance(chunks, work, index,
                    new DataSourceTransactionManager(dataSource), 64);
            var changed = new SourceAclChanged(tenant, source, "file", List.of(document), 2);
            tx.executeWithoutResult(_ -> maintenance.aclChanged(changed));
            assertEquals(0, count("search_index_operations WHERE action='ACCESS'"), "A Private Source ignores provider permissions");

            jdbc.sql("UPDATE connectors SET connector_type='GOOGLE_DRIVE' WHERE id=:id").param("id", source.value()).update();
            jdbc.sql("UPDATE connector_credential_pairs SET access_type='SYNC' WHERE id=:id").param("id", source.value()).update();
            tx.executeWithoutResult(_ -> maintenance.aclChanged(changed));
            tx.executeWithoutResult(_ -> maintenance.aclChanged(changed));
            tx.executeWithoutResult(_ -> maintenance.aclChanged(new SourceAclChanged(tenant, source,
                    "unmapped", List.of(), 1)));
            assertEquals(1, count("search_index_operations WHERE action='ACCESS' AND status='NOT_STARTED'"),
                    "Repeated permission changes collapse into one pending refresh");
            assertEquals(IngestionCoordinator.Outcome.COMPLETED, coordinator.process(delivery()));
        }
        verify(index).updateAccess(tenant, document, generation(document), IDENTITY);
        verify(index, times(1)).index(any(), any());
        assertTrue(chunks.isCurrent(tenant, document, generation(document), IDENTITY), "A permission refresh must not hide the document");
    }

    @Test
    void newProviderDatesRefreshTheSearchFieldsOfTheDocumentsWhateverTheAccessMode() {
        var document = publish(null);
        try (var scheduler = Executors.newSingleThreadScheduledExecutor()) {
            var coordinator = new SearchIngestionCoordinator(work, chunks, index, tx, scheduler, new SimpleMeterRegistry());
            assertEquals(IngestionCoordinator.Outcome.COMPLETED, coordinator.process(delivery()));
            var source = mapToFileSource(document);
            var maintenance = new SearchProjectionMaintenance(chunks, work, index,
                    new DataSourceTransactionManager(dataSource), 64);
            var changed = new SourceMetadataChanged(tenant, source, List.of(document));
            tx.executeWithoutResult(_ -> maintenance.metadataChanged(changed));
            tx.executeWithoutResult(_ -> maintenance.metadataChanged(changed));
            assertEquals(1, count("search_index_operations WHERE action='ACCESS' AND status='NOT_STARTED'"),
                    "A Private Source's documents follow new dates, and repeated changes collapse into one refresh");
            assertEquals(IngestionCoordinator.Outcome.COMPLETED, coordinator.process(delivery()));
        }
        verify(index).updateAccess(tenant, document, generation(document), IDENTITY);
        verify(index, times(1)).index(any(), any());
        assertTrue(chunks.isCurrent(tenant, document, generation(document), IDENTITY), "A field refresh must not hide the document");
    }

    private SourceId mapToFileSource(DocumentId document) {
        UUID source = UUID.randomUUID(), item = UUID.randomUUID();
        for (String sql : List.of(
                "INSERT INTO credentials(id,tenant_id,name,credential_kind,status) VALUES(:source,:tenant,'Files','NO_AUTH','ACTIVE')",
                "INSERT INTO connectors(id,tenant_id,name,connector_type,status) VALUES(:source,:tenant,'Files','FILE','ACTIVE')",
                "INSERT INTO connector_credential_pairs(id,tenant_id,connector_id,credential_id,access_type,status) VALUES(:source,:tenant,:source,:source,'PRIVATE','ACTIVE')",
                "INSERT INTO connector_items(id,tenant_id,connector_id,content_sha256,status) VALUES(:item,:tenant,:source,REPEAT('b',64),'INDEXED')",
                """
                INSERT INTO documents_by_connector_credential_pair(tenant_id,connector_id,connector_credential_pair_id,document_id,connector_item_id,retrieval_eligible)
                VALUES(:tenant,:source,:source,:document,:item,TRUE)""")) {
            var statement = jdbc.sql(sql).param("tenant", tenant.value()).param("source", source);
            if (sql.contains(":item")) statement = statement.param("item", item);
            if (sql.contains(":document")) statement = statement.param("document", document.value());
            statement.update();
        }
        return new SourceId(source);
    }

    @Test
    void removalRetainsDeleteWorkAfterDocumentAndChunksAreGone() {
        var document = publish(null);
        tx.executeWithoutResult(_ -> documents.removeUnreferenced(tenant, List.of(document)));
        assertEquals(0, count("documents"));
        assertEquals(1, jdbc.sql("SELECT COUNT(*) FROM search_index_operations WHERE action='DELETE'").query(Integer.class).single());
    }

    private DocumentId publish(DocumentId existing) { return publish(tenant, existing); }

    private DocumentId publish(TenantId tenant, DocumentId existing) {
        UUID artifact = UUID.randomUUID();
        artifacts.stage(tenant, artifact, "extracted/" + artifact, Sha256.hex(JSON), JSON.getBytes(StandardCharsets.UTF_8).length);
        artifacts.finishWrite(tenant, artifact);
        return tx.execute(_ -> documents.publish(tenant, existing,
                new DocumentContent("text/plain", "HR-2026", "Nghỉ phép", Map.of(), JSON, artifact), "a".repeat(64)));
    }
    private OperationDelivery delivery() {
        return tx.execute(_ -> {
            var claim = dispatch.claim(OperationWorkload.SEARCH, 1).getFirst();
            dispatch.recordPublished(claim, "1000-0", Duration.ofMinutes(2));
            return claim.delivery();
        });
    }
    private UUID generation(DocumentId document) {
        return jdbc.sql("SELECT content_generation FROM documents WHERE id=:id").param("id", document.value()).query(UUID.class).single();
    }
    private static Map<DocumentId, SearchIndex.Projection> projections(List<DocumentIndexState> page,
            SearchIndex.Projection projection) {
        var result = new HashMap<DocumentId, SearchIndex.Projection>();
        page.forEach(state -> result.put(state.documentId(), projection));
        return result;
    }
    private int count(String table) { return jdbc.sql("SELECT COUNT(*) FROM " + table).query(Integer.class).single(); }
}
