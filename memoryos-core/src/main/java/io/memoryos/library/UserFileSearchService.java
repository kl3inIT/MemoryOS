package io.memoryos.library;

import io.memoryos.library.persistence.JdbcUserFileRepository;
import io.memoryos.retrieval.reading.CitedDocument;
import io.memoryos.retrieval.reading.CitedPassage;
import io.memoryos.shared.ActorId;
import io.memoryos.iam.TenantAccessResolver;
import io.memoryos.shared.TenantId;
import io.memoryos.retrieval.DocumentSearchService;
import io.memoryos.retrieval.SearchHit;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Service;

@Service
public class UserFileSearchService {
    private final JdbcUserFileRepository files;
    private final FileAttachments attachments;
    private final TenantAccessResolver tenants;
    private final DocumentSearchService search;
    public UserFileSearchService(JdbcUserFileRepository files, FileAttachments attachments, TenantAccessResolver tenants,
                                 DocumentSearchService search) {
        this.files = files; this.attachments = attachments; this.tenants = tenants; this.search = search;
    }
    public record FileHit(UUID fileId, SearchHit passage) {}
    public Set<UUID> ready(ActorId actor, Set<UUID> allowed) {
        var tenant = tenants.findActiveTenant(actor).orElseThrow(LibraryException::unavailable);
        var scope = documents(tenant, actor, allowed);
        var readyDocuments = search.readyFiles(actor, tenant, scope);
        authorize(actor, tenant);
        if (readyDocuments.isEmpty()) return Set.of();
        return documents(tenant, actor, candidates(scope, readyDocuments)).entrySet().stream()
                .filter(entry -> readyDocuments.contains(entry.getValue())).map(Map.Entry::getKey)
                .collect(Collectors.toUnmodifiableSet());
    }
    public List<FileHit> search(ActorId actor, TenantId tenant, Set<UUID> allowed, String query) {
        authorize(actor, tenant);
        if (allowed.size() > 4020) throw LibraryException.invalid("Too many files in search scope.");
        var scope = documents(tenant, actor, allowed);
        var hits = search.searchFiles(actor, tenant, scope, query);
        authorize(actor, tenant);
        if (hits.isEmpty()) return List.of();
        var current = documents(tenant, actor, candidates(scope, hits.stream().map(SearchHit::documentId)
                .collect(Collectors.toUnmodifiableSet())));
        // Files by their document, built once, so each hit is a lookup rather than a scan of every readable file.
        var filesByDocument = current.entrySet().stream().collect(Collectors.groupingBy(Map.Entry::getValue,
                Collectors.mapping(Map.Entry::getKey, Collectors.toList())));
        return hits.stream().flatMap(hit -> filesByDocument.getOrDefault(hit.documentId(), List.of()).stream()
                .map(file -> new FileHit(file, hit))).toList();
    }
    /**
     * The files of {@code scope} whose document is among {@code found}. The search runs outside a transaction, so its
     * result is checked again against what is readable afterwards; that re-check reads only the files the search
     * returned, and is skipped when it returned nothing.
     */
    private static Set<UUID> candidates(Map<UUID, UUID> scope, Set<UUID> found) {
        return scope.entrySet().stream().filter(entry -> found.contains(entry.getValue())).map(Map.Entry::getKey)
                .collect(Collectors.toUnmodifiableSet());
    }

    /** The indexed document of each readable file among {@code ids}, agent grants included. */
    private Map<UUID, UUID> documents(TenantId tenant, ActorId actor, Set<UUID> ids) {
        return files.documents(tenant, actor, ids, attachments.readableThroughAgents(tenant, actor, ids));
    }

    private void authorize(ActorId actor, TenantId tenant) {
        if (tenants.findActiveTenant(actor).filter(tenant::equals).isEmpty()) throw LibraryException.unavailable();
    }

    /** The file's passages cited at {@code generation}, of its current generation (see {@link DocumentSearchService#fileDocument}). */
    public CitedDocument read(ActorId actor, UUID file, UUID generation, int from, @Nullable CitedPassage cited) {
        var tenant = tenants.findActiveTenant(actor).orElseThrow(LibraryException::unavailable);
        var scope = documents(tenant, actor, Set.of(file));
        var document = scope.get(file);
        if (document == null) throw LibraryException.unavailable();
        var result = search.fileDocument(actor, tenant, scope, document, generation, from, cited);
        authorize(actor, tenant);
        if (!document.equals(documents(tenant, actor, Set.of(file)).get(file))) throw LibraryException.unavailable();
        return result;
    }
}
