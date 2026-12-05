package io.memoryos.retrieval;

import io.memoryos.connector.DocumentSourceMetadata;
import io.memoryos.connector.SourceCollectionScopeResolver;
import io.memoryos.connector.SourceDocumentAccessResolver;
import io.memoryos.connector.SourceSearchService;
import io.memoryos.connector.SourceSearchScope;
import io.memoryos.connector.SourceType;
import io.memoryos.document.DocumentChunk;
import io.memoryos.document.DocumentChunkPort;
import io.memoryos.document.DocumentId;
import io.memoryos.document.PassageLine;
import io.memoryos.retrieval.query.SearchFilters;
import io.memoryos.retrieval.query.SearchQuery;
import io.memoryos.retrieval.query.SearchRequest;
import io.memoryos.retrieval.query.SearchRequestException;
import io.memoryos.retrieval.reading.CitedDocument;
import io.memoryos.retrieval.reading.CitedPassage;
import io.memoryos.retrieval.reading.PassageSentences;
import io.memoryos.retrieval.reading.SearchDocument;
import io.memoryos.shared.ActorId;
import io.memoryos.iam.IamAuthorization;
import io.memoryos.iam.IamCapability;
import io.memoryos.iam.TenantAccessResolver;
import io.memoryos.shared.TenantId;
import io.memoryos.retrieval.opensearch.OpenSearchIndexService;
import io.micrometer.core.instrument.MeterRegistry;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.EnumMap;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.stream.Collectors;
import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Service;

@Service
public class DocumentSearchService {
    private static final Comparator<SearchHit> HIT_ORDER = Comparator.comparingDouble(SearchHit::score).reversed()
            .thenComparing(SearchHit::documentId).thenComparingInt(SearchHit::ordinal);

    private final TenantAccessResolver tenants;
    private final IamAuthorization authorization;
    private final SourceDocumentAccessResolver access;
    private final DocumentChunkPort documents;
    private final OpenSearchIndexService search;
    private final MeterRegistry metrics;
    private final SourceSearchService sourceSearch;
    private final SourceCollectionScopeResolver documentSets;
    private final SearchTimings timings;

    public DocumentSearchService(TenantAccessResolver tenants, IamAuthorization authorization, SourceDocumentAccessResolver access,
            DocumentChunkPort documents, OpenSearchIndexService search, MeterRegistry metrics, SourceSearchService sourceSearch,
            SourceCollectionScopeResolver documentSets, SearchTimings timings) {
        this.tenants = tenants; this.authorization = authorization; this.access = access;
        this.documents = documents; this.search = search; this.metrics = metrics;
        this.sourceSearch = sourceSearch; this.documentSets = documentSets;
        this.timings = timings;
    }

    public SearchPage search(ActorId actor, SearchRequest request) {
        var tenant = tenants.findActiveTenant(actor).orElseThrow(SearchDocumentUnavailableException::new);
        authorization.require(actor, IamCapability.SEARCH_READ, false);
        long started = System.nanoTime();
        String outcome = "failed";
        try {
            // One readable Source scope serves the whole request: its access tokens filter the index and its Sources
            // decide the readable origins below.
            SourceSearchScope scope;
            List<SearchHit> raw;
            if (request.documentSetIds().isEmpty()) {
                scope = timings.measure(SearchTimings.Stage.PREFETCH, () -> sourceSearch.scope(actor));
                if (!tenant.equals(scope.tenant())) throw new SearchDocumentUnavailableException();
                // Direct Search filters the index by access tokens only, not by the scope's Source IDs.
                raw = search.search(tenant, actor, request.query(), request.mediaTypes(), request.updated(), scope.accessTokens());
            } else {
                scope = timings.measure(SearchTimings.Stage.PREFETCH, () -> documentSets.narrow(actor, request.documentSetIds()));
                if (!tenant.equals(scope.tenant())) throw new SearchDocumentUnavailableException();
                raw = search.search(scope, request.query(), request.mediaTypes(), request.updated());
            }
            var hits = authorized(actor, tenant, raw);
            requireSearchAccess(actor, tenant);
            var grouped = new LinkedHashMap<UUID, List<SearchHit>>();
            hits.stream()
                    .sorted(HIT_ORDER)
                    .forEach(h -> grouped.computeIfAbsent(h.documentId(), _ -> new ArrayList<>()).add(h));
            var candidates = grouped.values().stream().map(group -> {
                var best = group.getFirst();
                return new SearchPage.Result(best.documentId(), best.generation(), best.title(), best.mediaType(),
                        best.updatedAt(), best.score(), mergeSections(group));
            }).toList();
            // Connector counts, the connector and date filters and page metadata all come from the Source mappings this
            // actor may read, so a connector the actor cannot read is neither counted nor matched. The index applied the
            // date window already; this repeats it on the readable origins, and the connector counts follow it.
            var origins = readableOrigins(scope, candidates);
            var now = Instant.now();
            var dated = request.updated() == null ? candidates
                    : matching(candidates, origins, new SearchFilters(Set.of(), null, request.updated()), now);
            var all = request.sourceTypes().isEmpty() ? dated
                    : matching(dated, origins, new SearchFilters(Set.copyOf(request.sourceTypes()), null, request.updated()), now);
            int start = Math.min(request.page() * request.pageSize(), all.size());
            int end = Math.min(start + request.pageSize(), all.size());
            var results = all.subList(start, end).stream()
                    .map(result -> result.withOrigins(origins.getOrDefault(result.documentId(), List.of()))).toList();
            outcome = "success";
            return new SearchPage(results, request.page(), end < all.size(), all.size(), search.candidateLimit(),
                    sourceFacets(dated, origins));
        } finally {
            metrics.timer("memoryos.search.query.duration", "outcome", outcome)
                    .record(System.nanoTime() - started, TimeUnit.NANOSECONDS);
        }
    }

    /** The results with a readable origin that matches every one of {@code filters} at once. */
    private static List<SearchPage.Result> matching(List<SearchPage.Result> results,
            Map<UUID, List<DocumentSourceMetadata>> origins, SearchFilters filters, Instant now) {
        return results.stream().filter(result -> origins.getOrDefault(result.documentId(), List.of()).stream()
                .anyMatch(origin -> filters.matches(origin, now))).toList();
    }

    private Map<UUID, List<DocumentSourceMetadata>> readableOrigins(SourceSearchScope scope, List<SearchPage.Result> candidates) {
        if (candidates.isEmpty()) return Map.of();
        var ids = candidates.stream().map(SearchPage.Result::documentId).toList();
        var origins = new HashMap<UUID, List<DocumentSourceMetadata>>();
        for (int offset = 0; offset < ids.size(); offset += 1000)
            origins.putAll(sourceSearch.readableMetadata(scope, ids.subList(offset, Math.min(offset + 1000, ids.size()))));
        return origins;
    }

    private static SearchPage.SourceFacets sourceFacets(List<SearchPage.Result> candidates,
            Map<UUID, List<DocumentSourceMetadata>> origins) {
        var counts = new EnumMap<SourceType, Integer>(SourceType.class);
        candidates.forEach(result -> origins.getOrDefault(result.documentId(), List.of()).stream()
                .map(DocumentSourceMetadata::type).distinct().forEach(type -> counts.merge(type, 1, Integer::sum)));
        return new SearchPage.SourceFacets(candidates.size(), counts.entrySet().stream()
                .map(entry -> new SearchPage.SourceTypeFacet(entry.getKey(), entry.getValue())).toList());
    }

    /** Caller supplies an owner-authorized file-to-document scope; never widens to organization Search. */
    public Set<UUID> readyFiles(ActorId actor, TenantId expectedTenant, Map<UUID, UUID> files) {
        if (tenants.findActiveTenant(actor).filter(expectedTenant::equals).isEmpty()) throw new SearchDocumentUnavailableException();
        return fileGenerations(expectedTenant, files).keySet();
    }

    private Map<UUID, UUID> fileGenerations(TenantId tenant, Map<UUID, UUID> files) {
        if (files.size() > 4020) throw new SearchRequestException();
        var ids = files.values().stream().distinct().toList();
        var result = new HashMap<UUID, UUID>();
        for (int offset = 0; offset < ids.size(); offset += 1000)
            result.putAll(documents.currentGenerations(tenant, ids.subList(offset, Math.min(offset + 1000, ids.size())), search.identity()));
        return Map.copyOf(result);
    }

    public List<SearchHit> searchFiles(ActorId actor, TenantId expectedTenant, Map<UUID, UUID> files, String query) {
        var tenant = tenants.findActiveTenant(actor).orElseThrow(SearchDocumentUnavailableException::new);
        if (!tenant.equals(expectedTenant)) throw new SearchDocumentUnavailableException();
        if (query == null || query.isBlank() || query.length() > 2000 || files.size() > 4020) throw new SearchRequestException();
        if (files.isEmpty()) return List.of();
        var generations = fileGenerations(tenant, files);
        var hits = search.searchFiles(tenant, actor, query, generations, files);
        var current = fileGenerations(tenant, files);
        return hits.stream().filter(hit -> hit.generation().equals(current.get(hit.documentId()))).limit(20).toList();
    }

    /**
     * Private reader of a conversation file cited at {@code generation}: the caller supplies freshly owner-authorized
     * file mappings. Serves the file's current generation, never an older one, and says what it holds of {@code
     * cited} (see {@link CitedDocument}).
     */
    public CitedDocument fileDocument(ActorId actor, TenantId tenant, Map<UUID, UUID> files, UUID document, UUID generation,
                                      int from, @Nullable CitedPassage cited) {
        if (from < 0 || from > 9999) throw new SearchRequestException();
        if (tenants.findActiveTenant(actor).filter(tenant::equals).isEmpty()) throw new SearchDocumentUnavailableException();
        var served = fileGenerations(tenant, files).get(document);
        if (served == null) throw new SearchDocumentUnavailableException();
        var result = search.document(tenant, document, served, from, 20);
        if (!served.equals(fileGenerations(tenant, files).get(document))) throw new SearchDocumentUnavailableException();
        return CitedDocument.of(result, generation, cited);
    }

    private static List<SearchPage.Section> mergeSections(List<SearchHit> rankedHits) {
        // Callers have already filtered current generations and grouped hits by document.
        // Keep the best occurrence if an indexed chunk appears more than once.
        var ordered = new TreeMap<Integer, SearchHit>();
        rankedHits.forEach(hit -> ordered.putIfAbsent(hit.ordinal(), hit));
        var sections = new ArrayList<SearchPage.Section>();
        var adjacent = new ArrayList<SearchHit>();
        for (var hit : ordered.values()) {
            if (!adjacent.isEmpty() && hit.ordinal() != adjacent.getLast().ordinal() + 1) {
                sections.add(section(adjacent));
                adjacent.clear();
            }
            adjacent.add(hit);
        }
        if (!adjacent.isEmpty()) sections.add(section(adjacent));
        return sections.stream()
                .sorted(Comparator.comparingDouble(SearchPage.Section::score).reversed()
                        .thenComparingInt(SearchPage.Section::matchingOrdinal))
                .limit(3).toList();
    }

    private static SearchPage.Section section(List<SearchHit> chunks) {
        var best = chunks.stream().min(HIT_ORDER).orElseThrow();
        // Every chunk opens with the chunker's header. Inside one passage only the first keeps it: a later header
        // would sit mid-text where the original has none, and the citation could not be located in the preview.
        String content = chunks.getFirst().content() + chunks.stream().skip(1)
                .map(hit -> "\n" + DocumentChunk.body(hit.content())).collect(Collectors.joining());
        return new SearchPage.Section(chunks.getFirst().ordinal(), chunks.getLast().ordinal(), best.ordinal(),
                best.score(), content, best.content(),
                chunks.stream().map(hit -> new SearchPage.ChunkProvenance(hit.ordinal(), hit.provenanceJson())).toList());
    }

    /** Search reader: requires SEARCH_READ plus current document eligibility. */
    public SearchDocument document(ActorId actor, UUID id, UUID generation, int from) {
        return read(actor, IamCapability.SEARCH_READ, id, generation, from);
    }

    /**
     * Search reader for the text lines the OCR located in the blocks one passage cites, so the reader of a scan can mark
     * the line that holds the question. Same authority as {@link #document}: SEARCH_READ, a readable Document and the
     * generation it serves. A passage without located lines answers none.
     */
    public List<PassageLine> passageLines(ActorId actor, UUID id, UUID generation, int ordinal) {
        if (ordinal < 0 || ordinal > 9999) throw new SearchRequestException();
        var tenant = tenants.findActiveTenant(actor).orElseThrow(SearchDocumentUnavailableException::new);
        authorization.require(actor, IamCapability.SEARCH_READ, false);
        requireDocumentAccess(actor, tenant, id, generation);
        return documents.passageLines(tenant, new DocumentId(id), generation, ordinal);
    }

    /**
     * Search reader for the sentences of one passage closest in meaning to the question, for a passage matched by
     * meaning that holds none of its words. Same authority as {@link #passageLines}: SEARCH_READ, a readable
     * Document and the generation it serves. Offsets are into the passage body, its title and section lines
     * removed; a passage with no sentence close enough answers none.
     */
    public List<PassageSentences.Sentence> passageSentences(ActorId actor, UUID id, UUID generation, int ordinal, String query) {
        String question = query.strip();
        if (ordinal < 0 || ordinal > 9999 || question.isEmpty() || question.length() > 1000) throw new SearchRequestException();
        var tenant = tenants.findActiveTenant(actor).orElseThrow(SearchDocumentUnavailableException::new);
        authorization.require(actor, IamCapability.SEARCH_READ, false);
        requireDocumentAccess(actor, tenant, id, generation);
        var passages = search.document(tenant, id, generation, ordinal, 1).passages();
        if (passages.isEmpty()) throw new SearchDocumentUnavailableException();
        String body = DocumentChunk.body(passages.getFirst().content());
        return PassageSentences.closest(body, sentences -> search.similarities(tenant, actor, question, sentences));
    }

    /**
     * MEM-114 reader for a caller that holds only a Document id: the Document's current generation, under the same
     * checks as {@link #document}. A Document without a ready generation is as unavailable as one the actor may not read.
     */
    public SearchDocument currentDocument(ActorId actor, UUID id, int from) {
        var tenant = tenants.findActiveTenant(actor).orElseThrow(SearchDocumentUnavailableException::new);
        var generation = documents.currentGenerations(tenant, List.of(id), search.identity()).get(id);
        if (generation == null) throw new SearchDocumentUnavailableException();
        return document(actor, id, generation, from);
    }

    /** Where the actor opens the Document in its provider, from the Source mappings they may read; empty for uploads. */
    public Optional<String> providerUrl(ActorId actor, UUID id) {
        tenants.findActiveTenant(actor).orElseThrow(SearchDocumentUnavailableException::new);
        authorization.require(actor, IamCapability.SEARCH_READ, false);
        var origins = sourceSearch.readableMetadata(sourceSearch.scope(actor), List.of(id)).getOrDefault(id, List.of());
        return Optional.ofNullable(DocumentSourceMetadata.providerUrl(origins));
    }

    /**
     * Chat citation reader: Basic access (active membership) plus current document eligibility; no capability token.
     * A citation of an older generation opens the generation served now, under the same checks, never the old one;
     * the answer says what the window holds of {@code cited} (see {@link CitedDocument}).
     */
    public CitedDocument citation(ActorId actor, UUID id, UUID generation, int from, @Nullable CitedPassage cited) {
        if (from < 0 || from > 9999) throw new SearchRequestException();
        var tenant = tenants.findActiveTenant(actor).orElseThrow(SearchDocumentUnavailableException::new);
        var served = documents.currentGenerations(tenant, List.of(id), search.identity()).get(id);
        if (served == null) throw new SearchDocumentUnavailableException();
        return CitedDocument.of(read(actor, null, id, served, from), generation, cited);
    }

    private SearchDocument read(ActorId actor, IamCapability capability, UUID id, UUID generation, int from) {
        if (from < 0 || from > 9999) throw new SearchRequestException();
        var tenant = tenants.findActiveTenant(actor).orElseThrow(SearchDocumentUnavailableException::new);
        if (capability != null) authorization.require(actor, capability, false);
        requireDocumentAccess(actor, tenant, id, generation);
        var result = search.document(tenant, id, generation, from, 20);
        if (capability != null) requireSearchAccess(actor, tenant, capability);
        requireDocumentAccess(actor, tenant, id, generation);
        return result;
    }

    private void requireSearchAccess(ActorId actor, TenantId tenant) {
        requireSearchAccess(actor, tenant, IamCapability.SEARCH_READ);
    }

    private void requireSearchAccess(ActorId actor, TenantId tenant, IamCapability capability) {
        if (tenants.findActiveTenant(actor).filter(tenant::equals).isEmpty()) throw new SearchDocumentUnavailableException();
        authorization.require(actor, capability, false);
    }

    private void requireDocumentAccess(ActorId actor, TenantId tenant, UUID id, UUID generation) {
        var document = new DocumentId(id);
        if (tenants.findActiveTenant(actor).filter(tenant::equals).isEmpty()
                || !access.canRead(actor, document)
                || !documents.isCurrent(tenant, document, generation, search.identity()))
            throw new SearchDocumentUnavailableException();
    }

    private List<SearchHit> authorized(ActorId actor, TenantId tenant, List<SearchHit> hits) {
        var ids = hits.stream().map(SearchHit::documentId).distinct().toList();
        var current = documents.currentGenerations(tenant, ids, search.identity());
        var eligible = access.readableDocuments(actor, ids);
        return hits.stream().filter(h -> h.generation().equals(current.get(h.documentId()))
                && eligible.contains(h.documentId())).sorted(HIT_ORDER).toList();
    }

    /** Rank authorization-filtered chunks from bounded queries; no LLM is used by Retrieval. */
    public SourceSearchScope scope(ActorId actor) { return timings.measure(SearchTimings.Stage.PREFETCH, () -> sourceSearch.scope(actor)); }

    public SearchResults ranked(SourceSearchScope scope, List<SearchQuery> queries, SearchFilters filters, Runnable checkActive) {
        if (queries.isEmpty() || queries.size() > 8) throw new SearchRequestException();
        var tenant = scope.tenant();
        if (tenants.findActiveTenant(scope.actor()).filter(tenant::equals).isEmpty()) throw new SearchDocumentUnavailableException();
        if (scope.sources().isEmpty()) return new SearchResults(scope, List.of());
        var batches = search.batch(scope, queries, filters, checkActive);
        checkActive.run();
        if (tenants.findActiveTenant(scope.actor()).filter(tenant::equals).isEmpty()) throw new SearchDocumentUnavailableException();
        var ids = batches.stream().flatMap(List::stream).map(SearchHit::documentId).distinct().toList();
        var current = new HashMap<UUID, UUID>();
        var metadata = new HashMap<UUID, List<DocumentSourceMetadata>>();
        for (int offset = 0; offset < ids.size(); offset += 1000) {
            checkActive.run();
            var batch = ids.subList(offset, Math.min(offset + 1000, ids.size()));
            current.putAll(timings.measure(SearchTimings.Stage.AUTHORIZATION, () -> documents.currentGenerations(tenant, batch, search.identity())));
            timings.measure(SearchTimings.Stage.AUTHORIZATION, () -> sourceSearch.readableMetadata(scope, batch)).forEach((id, origins) ->
                    metadata.put(id, origins.stream().filter(filters::matches).toList()));
        }
        var representatives = new LinkedHashMap<String, SearchHit>();
        long fusionStarted = System.nanoTime();
        var scores = new HashMap<String, Double>();
        var firstRank = new HashMap<String, Integer>();
        var firstQuery = new HashMap<String, Integer>();
        for (int queryIndex = 0; queryIndex < queries.size(); queryIndex++) {
            var query = queries.get(queryIndex);
            checkActive.run();
            var hits = batches.get(queryIndex).stream().filter(h -> h.generation().equals(current.get(h.documentId()))
                    && !metadata.getOrDefault(h.documentId(), List.of()).isEmpty())
                    .map(h -> h.withOrigins(metadata.get(h.documentId()))).toList();
            var seen = new HashSet<String>();
            int rank = 0;
            for (var hit : hits) {
                String key = hit.documentId() + ":" + hit.generation() + ":" + hit.ordinal();
                if (!seen.add(key)) continue;
                representatives.putIfAbsent(key, hit);
                scores.merge(key, query.weight() / (50 + ++rank), Double::sum);
                firstRank.putIfAbsent(key, rank);
                firstQuery.putIfAbsent(key, queryIndex);
            }
        }
        var ranked = representatives.entrySet().stream().sorted(Comparator
                .<Map.Entry<String, SearchHit>>comparingDouble(e -> scores.get(e.getKey())).reversed()
                .thenComparingInt(e -> firstRank.get(e.getKey())).thenComparingInt(e -> firstQuery.get(e.getKey())))
                .map(entry -> {
            var hit = entry.getValue();
            return hit.withScore(scores.get(entry.getKey()));
        }).toList();
        metrics.timer("memoryos.search.stage.duration", "stage", "fusion", "outcome", "success")
                .record(System.nanoTime() - fusionStarted, TimeUnit.NANOSECONDS);
        return new SearchResults(scope, ranked);
    }

    /**
     * Reads a bounded window around an already ranked section of the result. It performs no authorization of its
     * own: callers must pass the sections through {@link #authorizedSections} after their last IO and before any
     * passage or metadata leaves the call.
     */
    public List<SearchPage.Passage> window(SearchResults results, SearchSection section, int neighbors) {
        if (!results.contains(section) || neighbors < 0 || neighbors > 5) throw new SearchRequestException();
        var hit = section.anchor();
        var passages = new TreeMap<Integer, SearchPage.Passage>();
        section.passages().forEach(p -> passages.put(p.ordinal(), p));
        if (neighbors > 0) {
            int start = Math.max(0, section.start() - neighbors);
            if (start < section.start()) {
                search.document(results.scope().tenant(), hit.documentId(), hit.generation(), start,
                        section.start() - start).passages().forEach(p -> passages.put(p.ordinal(), p));
            }
            if (section.end() < 9999) {
                search.document(results.scope().tenant(), hit.documentId(), hit.generation(), section.end() + 1, neighbors)
                        .passages().forEach(p -> passages.put(p.ordinal(), p));
            }
        }
        return List.copyOf(passages.values());
    }

    /**
     * One batched recheck of current resource authority for the given sections, in their order. Sections whose
     * document is no longer current, readable, or readable through every origin they carry are dropped; an actor
     * who lost the result's Tenant keeps none.
     */
    public List<SearchSection> authorizedSections(SearchResults results, List<SearchSection> sections) {
        if (sections.size() > 100 || sections.stream().anyMatch(section -> !results.contains(section))) throw new SearchRequestException();
        if (sections.isEmpty()) return List.of();
        var scope = results.scope();
        if (tenants.findActiveTenant(scope.actor()).filter(scope.tenant()::equals).isEmpty()) return List.of();
        var ids = sections.stream().map(section -> section.anchor().documentId()).distinct().toList();
        var current = timings.measure(SearchTimings.Stage.AUTHORIZATION, () -> documents.currentGenerations(scope.tenant(), ids, search.identity()));
        var readable = timings.measure(SearchTimings.Stage.AUTHORIZATION, () -> sourceSearch.readableMetadata(scope, ids));
        return sections.stream().filter(section -> {
            var hit = section.anchor();
            var origins = readable.getOrDefault(hit.documentId(), List.of());
            // A still-public mapping must not authorize returning metadata from a now-private origin.
            return hit.generation().equals(current.get(hit.documentId())) && !origins.isEmpty() && origins.containsAll(hit.origins());
        }).toList();
    }
}
