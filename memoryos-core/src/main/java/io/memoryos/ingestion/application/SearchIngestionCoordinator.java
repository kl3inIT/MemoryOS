package io.memoryos.ingestion.application;

import io.memoryos.document.DocumentChunkPort;
import io.memoryos.document.DocumentContentException;
import io.memoryos.ingestion.IngestionCoordinator;
import io.memoryos.ingestion.OperationDelivery;
import io.memoryos.ingestion.persistence.JdbcSearchWorkRepository;
import io.memoryos.retrieval.indexing.SearchIndex;
import io.micrometer.core.instrument.MeterRegistry;
import java.util.Objects;
import java.util.Optional;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.slf4j.LoggerFactory;
import org.springframework.transaction.support.TransactionTemplate;

public final class SearchIngestionCoordinator implements IngestionCoordinator {
    private final JdbcSearchWorkRepository work;
    private final DocumentChunkPort documents;
    private final SearchIndex index;
    private final TransactionTemplate transactions;
    private final ScheduledExecutorService scheduler;
    private final MeterRegistry metrics;

    public SearchIngestionCoordinator(JdbcSearchWorkRepository work, DocumentChunkPort documents, SearchIndex index,
            TransactionTemplate transactions, ScheduledExecutorService scheduler, MeterRegistry metrics) {
        this.work = work; this.documents = documents; this.index = index;
        this.transactions = transactions; this.scheduler = scheduler; this.metrics = metrics;
    }

    @Override
    public Outcome process(OperationDelivery delivery) {
        var active = index.identities();
        var claimed = Objects.requireNonNull(transactions.execute(_ -> {
            var value = work.claim(delivery);
            if (value.isPresent() && !active.contains(value.orElseThrow().identity())) {
                // The index was replaced, cancelled or cleaned up since this work was queued.
                work.finish(value.orElseThrow(), "CANCELLED", "SEARCH_OBSOLETE");
                return Optional.<JdbcSearchWorkRepository.Claim>empty();
            }
            // Only a content rewrite hides the document, and only in the index being rewritten.
            value.filter(JdbcSearchWorkRepository.Claim::index).ifPresent(c ->
                    documents.markSearchPending(c.tenantId(), c.documentId(), c.generation(), c.identity()));
            return value;
        }), "Search claim transaction returned no outcome");
        if (claimed.isEmpty()) return Outcome.SKIPPED;
        var claim = claimed.orElseThrow();
        String identity = claim.identity();
        var lost = new AtomicBoolean(false);
        var lease = scheduler.scheduleAtFixedRate(() -> {
            try { if (!work.renew(claim)) lost.set(true); }
            catch (RuntimeException failure) { lost.set(true); }
        }, 30, 30, TimeUnit.SECONDS);
        long start = System.nanoTime();
        String result = "failed";
        try {
            if (claim.removed()) index.delete(claim.tenantId(), claim.documentId(), identity);
            else if (claim.access()) {
                if (!documents.isCurrent(claim.tenantId(), claim.documentId(), claim.generation(), identity)) {
                    // A pending content rewrite reads access itself; retry briefly, then leave drift to projection repair.
                    boolean retry = claim.attempts() < 3;
                    work.finish(claim, retry ? "NOT_STARTED" : "CANCELLED", retry ? null : "SEARCH_OBSOLETE");
                    result = "obsolete";
                    return Outcome.SKIPPED;
                }
                if (lost.get()) return Outcome.SKIPPED;
                index.updateAccess(claim.tenantId(), claim.documentId(), claim.generation(), identity);
            } else {
                var chunks = documents.prepare(claim.tenantId(), claim.documentId(), claim.generation());
                if (chunks.isEmpty()) {
                    work.finish(claim, "CANCELLED", "SEARCH_OBSOLETE");
                    result = "obsolete";
                    return Outcome.SKIPPED;
                }
                if (lost.get()) return Outcome.SKIPPED;
                index.index(chunks.orElseThrow(), identity);
            }
            if (lost.get()) return Outcome.SKIPPED;
            boolean completed = Boolean.TRUE.equals(transactions.execute(status -> {
                if (!work.finish(claim, "SUCCESS", null)) return false;
                if (claim.index() && !documents.markSearchReady(claim.tenantId(), claim.documentId(), claim.generation(), identity)) {
                    status.setRollbackOnly();
                    return false;
                }
                return true;
            }));
            result = completed ? "success" : "obsolete";
            if (completed && claim.index()) purgePreviousGeneration(claim);
            return completed ? Outcome.COMPLETED : Outcome.SKIPPED;
        } catch (RuntimeException failure) {
            // Content rejections never heal on retry: finish FAILED at once with the specific code.
            boolean permanent = failure instanceof DocumentContentException;
            String errorCode = permanent ? ((DocumentContentException) failure).code() : JdbcSearchWorkRepository.RETRYABLE_FAILURE;
            boolean finished = Boolean.TRUE.equals(transactions.execute(_ -> {
                if (!work.finish(claim, !permanent && claim.attempts() < 3 ? "NOT_STARTED" : "FAILED", errorCode)) return false;
                if (claim.index()) documents.markSearchFailed(claim.tenantId(), claim.documentId(), claim.generation(), errorCode, identity);
                return true;
            }));
            if (!finished) {
                // The claim was taken away, as cancelling a rebuild does while its index is deleted: not a document failure.
                result = "obsolete";
                LoggerFactory.getLogger(getClass()).atInfo().addKeyValue("event", "search.index.obsolete")
                        .addKeyValue("error_type", failure.getClass().getName())
                        .addKeyValue("identity", identity)
                        .log("Search work lost its claim while failing; nothing is recorded against the document");
                return Outcome.SKIPPED;
            }
            LoggerFactory.getLogger(getClass()).atWarn().addKeyValue("event", "search.index.failed")
                    .addKeyValue("error_type", failure.getClass().getName())
                    .addKeyValue("error_code", errorCode)
                    .addKeyValue("identity", identity)
                    .log("Search indexing failed; durable retry retained");
            return Outcome.FAILED;
        } finally {
            lease.cancel(false);
            metrics.timer("memoryos.search.index.duration", "outcome", result).record(System.nanoTime() - start, TimeUnit.NANOSECONDS);
        }
    }

    // The replaced generation stopped being served when readiness committed; a failed cleanup is left to the sweep.
    private void purgePreviousGeneration(JdbcSearchWorkRepository.Claim claim) {
        try {
            index.purgeObsolete(claim.tenantId(), claim.documentId(), claim.identity());
        } catch (RuntimeException failure) {
            LoggerFactory.getLogger(getClass()).atWarn().addKeyValue("event", "search.index.purge_failed")
                    .addKeyValue("error_type", failure.getClass().getName())
                    .log("Previous search generation cleanup failed; stale sweep retained");
        }
    }
}
