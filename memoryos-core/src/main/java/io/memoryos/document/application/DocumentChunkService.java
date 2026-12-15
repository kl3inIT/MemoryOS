package io.memoryos.document.application;

import io.memoryos.document.DocumentChunkPort;
import io.memoryos.document.DocumentChunkSet;
import io.memoryos.document.DocumentContent;
import io.memoryos.document.DocumentContentException;
import io.memoryos.document.DocumentId;
import io.memoryos.document.DocumentIndexState;
import io.memoryos.document.PassageLine;
import io.memoryos.document.persistence.JdbcDocumentChunkRepository;
import io.memoryos.shared.Sha256;
import io.memoryos.shared.TenantId;
import io.memoryos.objectstorage.ObjectKey;
import io.memoryos.objectstorage.ObjectStorage;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Service;

@Service
public class DocumentChunkService implements DocumentChunkPort {
    private final JdbcDocumentChunkRepository repository;
    private final ObjectStorage storage;
    private final StructuredDocumentChunker chunker;

    public DocumentChunkService(JdbcDocumentChunkRepository repository, ObjectStorage storage, StructuredDocumentChunker chunker) {
        this.repository = repository; this.storage = storage; this.chunker = chunker;
    }

    @Override
    public Optional<DocumentChunkSet> prepare(TenantId tenant, DocumentId document, UUID generation) {
        var existing = repository.load(tenant, document, generation);
        if (existing.isPresent()) return existing;
        var lease = repository.openReader(tenant, document, generation);
        if (lease.isEmpty()) return Optional.empty();
        var reader = lease.orElseThrow();
        try {
            if (reader.size() < 1 || reader.size() > 33_554_432) throw new IllegalStateException("artifact exceeds limit");
            final byte[] bytes;
            try (var object = storage.open(new ObjectKey(reader.objectKey()))) {
                bytes = object.inputStream().readNBytes(Math.toIntExact(reader.size()) + 1);
            }
            String hash = Sha256.hex(bytes);
            if (bytes.length != reader.size() || !hash.equals(reader.hash())) throw new IllegalStateException("artifact integrity mismatch");
            var chunks = chunker.chunk(reader.title(), new String(bytes, StandardCharsets.UTF_8));
            return repository.publish(reader, chunks)
                    ? repository.load(tenant, document, generation)
                    : Optional.empty();
        } catch (IOException failure) {
            throw new IllegalStateException("cannot read extraction artifact", failure);
        } finally {
            repository.closeReader(reader.readerId());
        }
    }

    @Override
    public Optional<String> chunkRefusal(DocumentContent content) {
        try {
            chunker.chunk(content.storedTitle(), content.structuredJson());
            return Optional.empty();
        } catch (DocumentContentException refused) {
            return Optional.of(refused.code());
        } catch (IllegalArgumentException invalid) {
            // DocumentChunk's own bounds check, past the chunker's codes.
            return Optional.of("SEARCH_INDEX_ARTIFACT_INVALID");
        }
    }

    @Override
    public boolean markSearchReady(TenantId tenant, DocumentId document, UUID generation, String identity) {
        return repository.markReady(tenant, document, generation, identity);
    }

    @Override
    public List<DocumentIndexState> scan(String identity, DocumentIndexState.@Nullable Cursor after, int limit) {
        return repository.scan(identity, after, limit);
    }

    @Override
    public Map<UUID, UUID> currentGenerations(TenantId tenant, List<UUID> documents, String readyIdentity) {
        return repository.currentGenerations(tenant, documents, readyIdentity);
    }

    @Override
    public Map<UUID, Set<UUID>> retainedGenerations(TenantId tenant, List<UUID> documents) {
        return repository.retainedGenerations(tenant, documents);
    }

    @Override
    public Optional<DocumentChunkSet> read(TenantId tenant, DocumentId document, UUID generation) {
        return repository.load(tenant, document, generation);
    }

    @Override
    public boolean isCurrent(TenantId tenant, DocumentId document, UUID generation, String identity) {
        return repository.isCurrent(tenant, document, generation, identity);
    }

    @Override
    public List<PassageLine> passageLines(TenantId tenant, DocumentId document, UUID generation, int ordinal) {
        return repository.passageLines(tenant, document, generation, ordinal);
    }

    @Override
    public void markSearchPending(TenantId tenant, DocumentId document, UUID generation, String identity) {
        repository.searchState(tenant, document, generation, null, identity);
    }

    @Override
    public void markSearchFailed(TenantId tenant, DocumentId document, UUID generation, String errorCode, String identity) {
        repository.searchState(tenant, document, generation, errorCode, identity);
    }

    @Override
    public void serve(String identity) { repository.serve(identity); }
}
