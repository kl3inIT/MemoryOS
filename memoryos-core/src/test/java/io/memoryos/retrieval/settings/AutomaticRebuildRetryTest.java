package io.memoryos.retrieval.settings;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doNothing;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import io.memoryos.document.DocumentChunk;
import io.memoryos.document.DocumentChunkPort;
import io.memoryos.iam.IamAuthorization;
import io.memoryos.iam.TenantAccessResolver;
import io.memoryos.retrieval.SearchUnavailableException;
import io.memoryos.retrieval.config.SearchProperties;
import io.memoryos.retrieval.opensearch.OpenSearchIndexService;
import io.memoryos.retrieval.settings.persistence.JdbcSearchSettingsRepository;
import io.memoryos.retrieval.settings.provider.EmbeddingProbe;
import io.memoryos.retrieval.settings.provider.EmbeddingProvider;
import io.memoryos.retrieval.settings.provider.EmbeddingProviderCredentials;
import io.memoryos.shared.TenantId;
import java.io.IOException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import java.util.stream.Collectors;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.slf4j.LoggerFactory;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.SimpleTransactionStatus;

/**
 * The automatic rebuild for a new chunk convention, when its start fails: it is tried again after a doubling wait
 * of at most 15 minutes, each failure is logged at WARN with its cause, and nothing more is tried once it started or
 * another process started it.
 */
class AutomaticRebuildRetryTest {
    private final UUID tenant = UUID.randomUUID();
    private final UUID provider = UUID.randomUUID();
    private final AtomicReference<Instant> now = new AtomicReference<>(Instant.parse("2026-11-30T03:00:00Z"));
    private final JdbcSearchSettingsRepository repository = mock(JdbcSearchSettingsRepository.class);
    private final OpenSearchIndexService index = mock(OpenSearchIndexService.class);
    private final ListAppender<ILoggingEvent> logs = new ListAppender<>();
    private final Logger logger = (Logger) LoggerFactory.getLogger(SearchSettingsService.class);
    private Level level;
    private SearchSettingsService settings;

    @BeforeEach
    void setUp() {
        var transactions = mock(PlatformTransactionManager.class);
        when(transactions.getTransaction(any())).thenReturn(new SimpleTransactionStatus());
        var tenants = mock(TenantAccessResolver.class);
        when(tenants.operatingTenant()).thenReturn(Optional.of(new TenantId(tenant)));
        var properties = mock(SearchProperties.class);
        when(properties.indexPrefix()).thenReturn("memoryos-test");
        // PRESENT was built by a release with an older chunk convention.
        when(repository.present(tenant)).thenReturn(Optional.of(new SearchGeneration(UUID.randomUUID(), tenant, provider,
                "embedding-model", 768, "", "", 0.5, "structured-cl100k-768-v2", "memoryos-test-present",
                SearchGeneration.Status.PRESENT, false, now.get(), now.get(), null)));
        when(repository.future(tenant)).thenReturn(Optional.empty());
        when(repository.provider(tenant, provider)).thenReturn(Optional.of(mock(EmbeddingProvider.class)));
        settings = new SearchSettingsService(repository, mock(SearchGenerations.class), index, mock(DocumentChunkPort.class),
                mock(IamAuthorization.class), tenants, mock(EmbeddingProviderCredentials.class), mock(EmbeddingProbe.class),
                properties, transactions, new Clock() {
                    @Override public ZoneOffset getZone() { return ZoneOffset.UTC; }
                    @Override public Clock withZone(ZoneId zone) { return this; }
                    @Override public Instant instant() { return now.get(); }
                });
        level = logger.getLevel();
        logger.setLevel(Level.DEBUG);
        logs.start();
        logger.addAppender(logs);
    }

    @AfterEach
    void tearDown() {
        logger.detachAppender(logs);
        logger.setLevel(level);
    }

    @Test
    void aStartTheSearchClusterRefusedIsTriedAgainAfterADoublingWaitUntilItStarts() {
        // The search cluster cannot be reached while the release deploys.
        doThrow(new SearchUnavailableException(new IOException("refused"))).when(index).createIndex(any());

        settings.rebuildForChunkConvention();
        assertEquals(List.of(Map.of("event", "search.generation.automatic_rebuild_failed",
                "error_type", SearchUnavailableException.class.getName(), "cause_type", IOException.class.getName(),
                "error_code", "SEARCH_UNAVAILABLE", "attempt", "1", "retry_in_seconds", "30")), warnings());
        assertFalse(settings.retryAutomaticRebuild(), "Nothing is tried before the wait has passed");

        now.set(now.get().plusSeconds(30));
        assertTrue(settings.retryAutomaticRebuild());
        now.set(now.get().plusSeconds(59));
        assertFalse(settings.retryAutomaticRebuild(), "The second failure waits twice as long");
        now.set(now.get().plusSeconds(1));
        assertTrue(settings.retryAutomaticRebuild());
        assertEquals(List.of("30", "60", "120"),
                warnings().stream().map(warning -> warning.get("retry_in_seconds")).toList());
        verify(index, times(3)).createIndex(any());

        // The cluster answers again: the next try starts the rebuild, and nothing more is owed.
        doNothing().when(index).createIndex(any());
        now.set(now.get().plusSeconds(120));
        assertTrue(settings.retryAutomaticRebuild());
        var inserted = ArgumentCaptor.forClass(SearchGeneration.class);
        verify(repository, times(4)).insertGeneration(inserted.capture());
        var started = inserted.getValue();
        assertTrue(started.automatic());
        assertEquals(SearchGeneration.Status.FUTURE, started.status());
        assertEquals(DocumentChunk.CONVENTION, started.chunkConvention());
        assertEquals("embedding-model", started.model());
        now.set(now.get().plus(Duration.ofHours(1)));
        assertFalse(settings.retryAutomaticRebuild());
        verify(index, times(4)).createIndex(any());
        assertEquals(3, warnings().size());
    }

    @Test
    void aStartAnotherProcessWonIsNotAFailureAndIsNotTriedAgain() {
        // The check finds no FUTURE; by the time this process holds the Tenant lock the other process inserted it.
        when(repository.future(tenant)).thenReturn(Optional.empty(), Optional.of(automaticFuture()));

        settings.rebuildForChunkConvention();
        assertTrue(warnings().isEmpty());
        assertTrue(logs.list.stream().anyMatch(event -> event.getLevel() == Level.DEBUG
                && "search.generation.rebuild_exists".equals(values(event).get("event"))));
        now.set(now.get().plus(Duration.ofHours(1)));
        assertFalse(settings.retryAutomaticRebuild());
        verify(index, times(0)).createIndex(any());
    }

    @Test
    void aRebuildCancelledWhileThisProcessStillOwesATryIsStartedAgain() {
        doThrow(new SearchUnavailableException(new IOException("refused"))).when(index).createIndex(any());
        settings.rebuildForChunkConvention();

        // Another process starts the rebuild and an administrator cancels it before this process's wait has passed, so
        // this process never sees the FUTURE.
        doNothing().when(index).createIndex(any());
        now.set(now.get().plusSeconds(30));
        assertTrue(settings.retryAutomaticRebuild());
        verify(index, times(2)).createIndex(any());
        assertEquals(1, warnings().size());
    }

    @Test
    void aTryThatFindsTheRebuildRunningIsTheLastSoCancellingItLaterHoldsUntilARestart() {
        doThrow(new SearchUnavailableException(new IOException("refused"))).when(index).createIndex(any());
        settings.rebuildForChunkConvention();

        when(repository.future(tenant)).thenReturn(Optional.of(automaticFuture()));
        now.set(now.get().plusSeconds(30));
        assertTrue(settings.retryAutomaticRebuild(), "The try that finds another process's rebuild running");

        when(repository.future(tenant)).thenReturn(Optional.empty());
        now.set(now.get().plus(Duration.ofHours(1)));
        assertFalse(settings.retryAutomaticRebuild());
        verify(index, times(1)).createIndex(any());

        // A restarted process starts it again.
        doNothing().when(index).createIndex(any());
        settings.rebuildForChunkConvention();
        verify(index, times(2)).createIndex(any());
    }

    @Test
    void theWaitDoublesFromThirtySecondsAndNeverExceedsFifteenMinutes() {
        assertEquals(List.of(30L, 60L, 120L, 240L, 480L, 900L, 900L, 900L),
                List.of(1, 2, 3, 4, 5, 6, 7, 1000).stream()
                        .map(failures -> SearchSettingsService.automaticRetryWait(failures).toSeconds()).toList());
    }

    private SearchGeneration automaticFuture() {
        return new SearchGeneration(UUID.randomUUID(), tenant, provider, "embedding-model", 768, "", "", 0.5,
                DocumentChunk.CONVENTION, "memoryos-test-future", SearchGeneration.Status.FUTURE, true, now.get(), null, null);
    }

    private List<Map<String, String>> warnings() {
        return logs.list.stream().filter(event -> event.getLevel() == Level.WARN).map(AutomaticRebuildRetryTest::values)
                .toList();
    }

    private static Map<String, String> values(ILoggingEvent event) {
        var pairs = event.getKeyValuePairs();
        return pairs == null ? Map.of() : pairs.stream()
                .collect(Collectors.toMap(pair -> pair.key, pair -> String.valueOf(pair.value)));
    }
}
