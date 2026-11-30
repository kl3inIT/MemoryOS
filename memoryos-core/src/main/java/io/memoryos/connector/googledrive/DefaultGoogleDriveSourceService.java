package io.memoryos.connector.googledrive;

import io.memoryos.audit.AuditAction;
import io.memoryos.audit.AuditRecord;
import io.memoryos.audit.AuditTrail;
import io.memoryos.connector.CredentialId;
import io.memoryos.connector.GoogleDriveLinkReader;
import io.memoryos.connector.GoogleDriveProviderException;
import io.memoryos.connector.GoogleDriveSourceService;
import io.memoryos.connector.SourceException;
import io.memoryos.connector.SourceId;
import io.memoryos.connector.SourceOperationView;
import io.memoryos.connector.SourceStatus;
import io.memoryos.connector.googledrive.persistence.JdbcGoogleDriveSourceRepository;
import io.memoryos.connector.source.SourceAccessPolicy;
import io.memoryos.connector.sync.persistence.JdbcIndexAttemptRepository;
import io.memoryos.connector.source.persistence.JdbcSourceRepository;
import io.memoryos.connector.sync.persistence.JdbcSourceSyncRepository;
import io.memoryos.connector.googledrive.persistence.JdbcGoogleDriveSelectionRepository;
import io.memoryos.connector.googledrive.persistence.JdbcGoogleDriveCredentialRepository;
import io.memoryos.connector.SourceSelectionProcessor.Work;
import io.memoryos.connector.SourceRunTrigger;
import io.memoryos.connector.SourceType;
import java.util.Comparator;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.io.ByteArrayOutputStream;
import java.util.function.UnaryOperator;
import org.jspecify.annotations.Nullable;
import io.memoryos.shared.ActorId;
import io.memoryos.iam.Authority;
import io.memoryos.iam.IamAuthorization;
import io.memoryos.iam.IamCapability;
import io.memoryos.connector.source.persistence.JdbcSourceGroupRepository;
import io.memoryos.shared.Sha256;
import io.memoryos.shared.TenantId;
import io.memoryos.iam.GroupId;
import io.memoryos.connector.SourceAccess;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.Objects;
import java.util.regex.Pattern;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class DefaultGoogleDriveSourceService implements GoogleDriveSourceService {
    private static final Pattern DRIVE_PATH = Pattern.compile(
            "/(?:drive/(?:u/[0-9]+/)?folders|file/(?:u/[0-9]+/)?d)/([A-Za-z0-9_-]{1,256})(?:/(?:view|edit|preview))?/?");
    private static final Pattern DOCUMENT_PATH = Pattern.compile(
            "/(?:document|spreadsheets|presentation)/(?:u/[0-9]+/)?d/([A-Za-z0-9_-]{1,256})(?:/(?:edit|view|preview|copy|export|htmlview|present))?/?");
    private final IamAuthorization authorization;
    private final JdbcSourceGroupRepository sourceGroups;
    private final GoogleDriveConnectionService connections;
    private final JdbcGoogleDriveSourceRepository drive;
    private final GoogleDriveLinkReader linkReader;
    private final JdbcSourceRepository sources;
    private final JdbcSourceSyncRepository sync;
    private final JdbcIndexAttemptRepository indexing;
    private final TransactionTemplate transactions;
    private final JdbcGoogleDriveSelectionRepository selections;
    private final JdbcGoogleDriveCredentialRepository credentials;
    private final GoogleDriveSelectionPolicy policy;
    private final SourceAccessPolicy sourceAccess;
    private final GoogleDriveMetadataCache metadataCache;
    private final AuditTrail audit;

    public DefaultGoogleDriveSourceService(IamAuthorization authorization, GoogleDriveConnectionService connections,
            JdbcGoogleDriveSourceRepository drive, JdbcSourceRepository sources, JdbcSourceSyncRepository sync,
            JdbcIndexAttemptRepository indexing,
            GoogleDriveLinkReader linkReader, PlatformTransactionManager transactionManager,
            JdbcGoogleDriveSelectionRepository selections, JdbcGoogleDriveCredentialRepository credentials,
            GoogleDriveSelectionPolicy policy, JdbcSourceGroupRepository sourceGroups, SourceAccessPolicy sourceAccess,
            GoogleDriveMetadataCache metadataCache, AuditTrail audit) {
        this.audit = audit;
        this.authorization = authorization;
        this.connections = connections;
        this.drive = drive;
        this.linkReader = linkReader;
        this.sources = sources;
        this.sync = sync;
        this.indexing = indexing;
        this.transactions = new TransactionTemplate(transactionManager);
        this.selections = selections;
        this.credentials = credentials;
        this.policy = policy;
        this.sourceGroups = sourceGroups;
        this.sourceAccess = sourceAccess;
        this.metadataCache = metadataCache;
    }

    @Override
    public SelectionReceipt create(ActorId actor, UUID requestId, String name, CredentialId credentialId, ScopeMode scopeMode,
            List<String> links, List<GroupId> groupIds, @Nullable SourceAccess access) {
        if (name == null || name.isBlank() || name.strip().length() > 120)
            throw SourceException.invalid("Source name must contain 1 to 120 characters.", "invalid source name");
        Objects.requireNonNull(credentialId, "credentialId must not be null");
        Objects.requireNonNull(requestId, "requestId must not be null");
        var tenant = sourceAccess.creation(actor, SourceType.GOOGLE_DRIVE, access, groupIds).authority().tenantId();
        var ids = rootIds(scopeMode, links);
        policy.requireSize(name, links, List.of());
        return Objects.requireNonNull(transactions.execute(_ -> {
            var creation = sourceAccess.lockCreation(actor, SourceType.GOOGLE_DRIVE, access, groupIds);
            if (!tenant.equals(creation.authority().tenantId())) throw SourceException.notFound();
            var groups = creation.groupIds().stream().sorted(Comparator.comparing(group -> group.value().toString())).toList();
            var hashed = new ArrayList<>(groups.stream().map(group -> group.value().toString()).toList());
            hashed.add(creation.access().name());
            String hash = requestHash("CREATE", name, credentialId.toString(), scopeMode.name(), links, hashed);
            var credential = credentials.lock(tenant, credentialId).orElseThrow(SourceException::notFound);
            DefaultGoogleDriveAuthorizationService.requireCredentialOwner(creation.authority(), actor, credential);
            if (!credential.usable()) throw SourceException.conflict("Google connection is unavailable");
            var receipt = selections.receipt(tenant, actor, requestId, hash);
            if (receipt.isPresent()) return receipt.get();
            var source = new SourceId(UUID.randomUUID());
            var submitted = selections.submit(tenant, actor, requestId, hash, source, credentialId,
                    credential.revision(), 0, 0, scopeMode, name.strip(), ids, List.of(), policy.value(), groups, creation.access());
            record(tenant, actor, AuditAction.SOURCE_CREATE, source, name.strip(), event -> event
                    .detail("provider", SourceType.GOOGLE_DRIVE.name()).detail("access", creation.access().name())
                    .detail("groups", groups.size()));
            return submitted;
        }));
    }

    @Override
    public Configuration configuration(ActorId actor, SourceId source) {
        var tenant = readable(actor, source);
        return Objects.requireNonNull(transactions.execute(_ -> {
            requireReadLock(actor, tenant, source);
            sources.lock(tenant, source);
            if (!tenant.equals(readable(actor, source))) throw SourceException.notFound();
            return configuration(tenant, source);
        }));
    }

    private Configuration configuration(TenantId tenant, SourceId source) {
        var state = connections.state(tenant, source);
        var config = drive.configuration(tenant, source);
        return new Configuration(source, state.credentialId(), state.accountEmail(), state.status(), state.credentialRevision(),
                state.oauthClientConfigured(), state.authMethod(), config.revision(), config.syncIntervalMinutes(), config.scheduleRevision(),
                config.syncPaused(), config.scopeMode(), drive.counts(tenant, source),
                config.scopeMode() == ScopeMode.GENERAL ? 0 : config.discoveryRevision(),
                config.scopeMode() == ScopeMode.GENERAL ? null : config.discoveredAt(),
                config.scopeMode() == ScopeMode.GENERAL ? List.of() : drive.discoveryErrors(tenant, source),
                config.lastSyncedAt(), config.pending(), config.errorCode(), selections.pending(tenant, source));
    }


    @Override
    public SelectionReceipt replaceRoots(ActorId actor, UUID requestId, SourceId source, long expectedRevision,
            long expectedDiscoveryRevision, long expectedCredentialRevision, ScopeMode scopeMode,
            List<String> links, List<String> linkedDocumentIds) {
        var tenant = management(actor, source);
        Objects.requireNonNull(requestId, "requestId must not be null");
        var roots = rootIds(scopeMode, links);
        var approved = linkedIds(scopeMode, linkedDocumentIds);
        policy.requireSize("", links, linkedDocumentIds);
        String hash = requestHash("REPLACE", source.toString(),
                expectedRevision + ":" + expectedDiscoveryRevision + ":" + expectedCredentialRevision,
                scopeMode.name(), links, linkedDocumentIds);
        return Objects.requireNonNull(transactions.execute(_ -> {
            requireManagementLock(actor, tenant);
            if (!sources.lockActiveTenant(tenant) || !tenant.equals(management(actor, source))) throw SourceException.notFound();
            var receipt = selections.receipt(tenant, actor, requestId, hash);
            if (receipt.isPresent()) return receipt.get();
            var saved = snapshot(actor, tenant, source, expectedRevision);
            if (saved.configuration().discoveryRevision() != expectedDiscoveryRevision
                        || saved.credentialRevision() != expectedCredentialRevision) throw SourceException.staleConfiguration();
            if (saved.configuration().scopeMode() != scopeMode)
                throw SourceException.invalid("Google Drive scope mode is chosen when the Source is created and cannot be changed.",
                        "attempt to change creation-only Drive scope mode");
            var candidates = new HashMap<String, LinkedDocument>();
            saved.documents().forEach(document -> candidates.put(document.id(), document));
            var approvals = new ArrayList<LinkedDocument>();
            for (String id : approved) {
                var candidate = candidates.get(id);
                if (candidate == null || !candidate.selected() && (candidate.origins().isEmpty()
                        || candidate.status() != LinkedDocumentStatus.AVAILABLE
                        || saved.configuration().discoveryScopeRevision() != expectedRevision
                        || saved.configuration().discoveryCredentialRevision() != saved.credentialRevision()))
                    throw invalidLinkedSelection();
                approvals.add(candidate);
            }
            var submitted = selections.submit(tenant, actor, requestId, hash, source, saved.credentialId(), saved.credentialRevision(),
                    expectedRevision, saved.configuration().discoveryRevision(), scopeMode, null, roots, approvals, policy.value(), List.of(), null);
            record(tenant, actor, AuditAction.SOURCE_UPDATE, source, null, event -> event.detail("change", "SCOPE")
                    .detail("after", Map.of("roots", roots.size(), "linkedDocuments", approvals.size())));
            return submitted;
        }));
    }

    @Override
    public Configuration discoverLinkedDocuments(ActorId actor, SourceId source, long expectedRevision) {
        var tenant = management(actor, source);
        var saved = snapshot(actor, tenant, source, expectedRevision);
        if (saved.configuration().scopeMode() != ScopeMode.SPECIFIC)
            throw SourceException.invalid("Linked document discovery requires Specific scope.", "discovery requested for General scope");
        GoogleDriveLinkedDiscovery.Result result;
        var connection = connections.open(tenant, source);
        long credentialRevision = connection.credentialRevision();
        try (connection) {
            requireSnapshot(actor, tenant, source, saved, credentialRevision);
            result = new GoogleDriveLinkedDiscovery(connection.session(), linkReader).discover(saved.roots(), saved.documents());
        } catch (GoogleDriveProviderException exception) {
            authenticationFailed(tenant, source, credentialRevision, exception);
            throw exception;
        }
        return Objects.requireNonNull(transactions.execute(_ -> {
            checkSnapshot(actor, tenant, source, saved, credentialRevision);
            drive.saveDiscovery(tenant, source, expectedRevision, credentialRevision,
                    saved.configuration().discoveryRevision(), result.documents(), result.errors());
            return configuration(tenant, source);
        }));
    }

    private Snapshot snapshot(ActorId actor, TenantId tenant, SourceId source, long expectedRevision) {
        return Objects.requireNonNull(transactions.execute(_ -> {
            requireManagementLock(actor, tenant);
            credentials.lockSource(tenant, source).orElseThrow(SourceException::notFound);
            sources.lock(tenant, source);
            var state = connections.state(tenant, source);
            if (!connections.current(tenant, source, state.credentialRevision())) throw SourceException.conflict("Google connection is unavailable");
            if (!tenant.equals(management(actor, source))) throw SourceException.notFound();
            var config = drive.configuration(tenant, source);
            if (config.revision() != expectedRevision) throw SourceException.staleConfiguration();
            return new Snapshot(config, state.credentialId(), state.credentialRevision(),
                    drive.roots(tenant, source), drive.linkedDocuments(tenant, source));
        }));
    }

    private void requireSnapshot(ActorId actor, TenantId tenant, SourceId source, Snapshot saved, long credentialRevision) {
        transactions.executeWithoutResult(_ -> checkSnapshot(actor, tenant, source, saved, credentialRevision));
    }

    private void checkSnapshot(ActorId actor, TenantId tenant, SourceId source, Snapshot saved, long credentialRevision) {
        requireManagementLock(actor, tenant);
        credentials.lockSource(tenant, source).orElseThrow(SourceException::notFound);
        sources.lock(tenant, source);
        if (credentialRevision != saved.credentialRevision() || !connections.current(tenant, source, credentialRevision)
                || !connections.state(tenant, source).credentialId().equals(saved.credentialId()))
            throw SourceException.staleConfiguration();
        if (!tenant.equals(management(actor, source))) throw SourceException.notFound();
        var config = drive.configuration(tenant, source);
        if (config.revision() != saved.configuration().revision()
                || config.discoveryRevision() != saved.configuration().discoveryRevision()) throw SourceException.staleConfiguration();
    }

    private void authenticationFailed(TenantId tenant, SourceId source, long revision, GoogleDriveProviderException exception) {
        if (exception.requiresReconnect()) connections.authenticationFailed(tenant, source, revision);
    }

    private Set<String> linkedIds(ScopeMode scopeMode, List<String> ids) {
        if (ids == null || ids.size() > policy.value().maxLinkedDocuments() || scopeMode == ScopeMode.GENERAL && !ids.isEmpty()) throw invalidLinkedSelection();
        var distinct = new HashSet<String>();
        for (String id : ids) {
            if (id == null || !id.matches("[A-Za-z0-9_-]{1,256}") || "root".equals(id) || !distinct.add(id))
                throw invalidLinkedSelection();
        }
        return distinct;
    }

    private static SourceException invalidLinkedSelection() {
        return SourceException.invalid("Select only available documents from the current linked document discovery.",
                "invalid or unauthorized Google Drive linked document approval");
    }

    private record Snapshot(JdbcGoogleDriveSourceRepository.ConfigurationRow configuration, CredentialId credentialId,
            long credentialRevision, List<Root> roots, List<LinkedDocument> documents) {}

    @Override
    public Configuration updateSchedule(ActorId actor, SourceId source, long expectedRevision, int syncIntervalMinutes) {
        var tenant = sourceAccess.manage(actor, source).tenantId();
        if (syncIntervalMinutes < 1) {
            throw SourceException.invalid("Automatic interval must be at least 1 minute.", "invalid Drive sync interval");
        }
        return Objects.requireNonNull(transactions.execute(_ -> {
            if (!tenant.equals(sourceAccess.lockManage(actor, source).tenantId())) throw SourceException.notFound();
            drive.requireGoogle(tenant, source);
            int before = drive.configuration(tenant, source).syncIntervalMinutes();
            drive.updateSchedule(tenant, source, expectedRevision, syncIntervalMinutes);
            if (before != syncIntervalMinutes) record(tenant, actor, AuditAction.SOURCE_UPDATE, source, null, event -> event
                    .detail("change", "SCHEDULE").detail("before", before).detail("after", syncIntervalMinutes));
            return configuration(tenant, source);
        }));
    }

    @Override
    public Configuration setPaused(ActorId actor, SourceId source, long expectedRevision, boolean paused) {
        return Objects.requireNonNull(transactions.execute(_ -> {
            var tenant = sourceAccess.lockManage(actor, source).tenantId();
            drive.requireGoogle(tenant, source);
            boolean before = drive.configuration(tenant, source).syncPaused();
            drive.setPaused(tenant, source, expectedRevision, paused);
            if (before != paused) record(tenant, actor, paused ? AuditAction.SOURCE_PAUSE : AuditAction.SOURCE_RESUME,
                    source, null, event -> event);
            return configuration(tenant, source);
        }));
    }

    @Override
    public SourceOperationView synchronize(ActorId actor, SourceId source) {
        var tenant = sourceAccess.manage(actor, source).tenantId();
        return Objects.requireNonNull(transactions.execute(_ -> {
            authorization.lockAndRequire(actor, IamCapability.SOURCES_MANAGE, true);
            credentials.lockSource(tenant, source).orElseThrow(SourceException::notFound);
            if (!tenant.equals(sourceAccess.lockManage(actor, source).tenantId())) throw SourceException.notFound();
            if (sources.lock(tenant, source).status() == SourceStatus.PAUSED)
                throw SourceException.conflict("source is paused");
            var state = connections.state(tenant, source);
            if (!connections.current(tenant, source, state.credentialRevision())) throw SourceException.conflict("Google connection is unavailable");
            if (drive.roots(tenant, source).isEmpty()) throw SourceException.invalid("Select roots before synchronizing.", "Drive roots not configured");
            return sync.enqueue(tenant, source, state.credentialRevision(),
                    SourceRunTrigger.MANUAL, actor);
        }));
    }

    private TenantId management(ActorId actor, SourceId source) {
        var tenant = authorization.require(actor, IamCapability.SOURCES_MANAGE, false).tenantId();
        drive.requireGoogle(tenant, source);
        return tenant;
    }

    private TenantId management(ActorId actor) {
        return authorization.require(actor, IamCapability.SOURCES_MANAGE, true).tenantId();
    }

    private void requireManagementLock(ActorId actor, TenantId tenant) {
        var access = authorization.lockAndRequire(actor, IamCapability.SOURCES_MANAGE, false);
        if (!access.tenantId().equals(tenant)) throw SourceException.notFound();
    }

    private TenantId readable(ActorId actor, SourceId source) {
        var tenant = sourceAccess.read(actor, source).tenantId();
        drive.requireGoogle(tenant, source);
        return tenant;
    }

    private void requireReadLock(ActorId actor, TenantId tenant, SourceId source) {
        var access = authorization.lockAndRequire(actor, IamCapability.SOURCES_READ, true);
        if (!tenant.equals(access.tenantId()) || !tenant.equals(readable(actor, source))) throw SourceException.notFound();
    }

    private List<String> rootIds(ScopeMode scopeMode, List<String> links) {
        if (scopeMode == null) {
            throw SourceException.invalid("Choose General or Specific scope.", "missing Drive scope mode");
        }
        if (scopeMode == ScopeMode.GENERAL) {
            if (links == null || !links.isEmpty()) {
                throw SourceException.invalid("General scope requires an empty links array.", "invalid General Drive links");
            }
            return List.of();
        }
        if (links == null || links.isEmpty() || links.size() > policy.value().maxExplicitRootsPerSource()) {
            throw SourceException.invalid("Provide between 1 and " + policy.value().maxExplicitRootsPerSource() + " file or folder links.", "invalid root count");
        }
        var ids = links.stream().map(DefaultGoogleDriveSourceService::fileId).toList();
        if (new HashSet<>(ids).size() != ids.size()) {
            throw SourceException.invalidRootLink("Each link must identify a different file or folder.");
        }
        return ids;
    }


    static String fileId(String link) {
        if (link == null || link.length() > 2048) throw invalidLink();
        try {
            URI uri = URI.create(link.trim());
            if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getRawUserInfo() != null
                    || (uri.getPort() != -1 && uri.getPort() != 443)) throw invalidLink();
            boolean drive = "drive.google.com".equalsIgnoreCase(uri.getHost());
            boolean docs = "docs.google.com".equalsIgnoreCase(uri.getHost());
            if (!drive && !docs) throw invalidLink();
            var match = (drive ? DRIVE_PATH : DOCUMENT_PATH).matcher(uri.getRawPath());
            String id;
            if (match.matches()) {
                id = match.group(1);
            } else if (drive && "/open".equals(uri.getRawPath()) && uri.getRawQuery() != null) {
                id = null;
                for (String parameter : uri.getRawQuery().split("&")) {
                    String[] pair = parameter.split("=", 2);
                    if ("id".equals(URLDecoder.decode(pair[0], StandardCharsets.UTF_8))) {
                        if (id != null || pair.length != 2) throw invalidLink();
                        id = URLDecoder.decode(pair[1], StandardCharsets.UTF_8);
                    }
                }
            } else {
                throw invalidLink();
            }
            if (id == null || !id.matches("[A-Za-z0-9_-]{1,256}") || "root".equals(id)) throw invalidLink();
            return id;
        } catch (IllegalArgumentException exception) {
            throw invalidLink();
        }
    }

    private static SourceException invalidLink() {
        return SourceException.invalidRootLink("Paste an HTTPS Google Drive file or folder link.");
    }


    @Override
    public SelectionPolicy selectionPolicy(ActorId actor) { management(actor); return policy.value(); }

    @Override
    public int selectionRequestByteLimit() { return policy.value().maxRequestBytes(); }

    @Override
    public SelectionReceipt selectionRequest(ActorId actor, UUID requestId) {
        return selections.receipt(management(actor), actor, requestId, null).orElseThrow(SourceException::notFound);
    }

    @Override
    public SelectionDraft selectionDraft(ActorId actor, SourceId source) {
        var tenant = readable(actor, source);
        return Objects.requireNonNull(transactions.execute(_ -> {
            requireReadLock(actor, tenant, source);
            sources.lock(tenant, source);
            if (!tenant.equals(readable(actor, source))) throw SourceException.notFound();
            var config = drive.configuration(tenant, source);
            var state = connections.state(tenant, source);
            return new SelectionDraft(config.revision(), config.discoveryRevision(), state.credentialRevision(),
                    config.scopeMode() == ScopeMode.GENERAL ? List.of() : drive.roots(tenant, source).stream()
                            .map(root -> "https://drive.google.com/file/d/" + root.id() + "/view").toList(),
                    drive.approvedIds(tenant, source));
        }));
    }

    @Override
    public SelectionPage selection(ActorId actor, SourceId source, @Nullable String search,
            @Nullable SelectionKind kind, @Nullable String cursor, int size) {
        var tenant = readable(actor, source);
        return Objects.requireNonNull(transactions.execute(_ -> {
            requireReadLock(actor, tenant, source);
            sources.lock(tenant, source);
            if (!tenant.equals(readable(actor, source))) throw SourceException.notFound();
            var state = connections.state(tenant, source);
            return drive.selection(tenant, source, state.credentialRevision(), search, kind, cursor, size);
        }));
    }

    @Override
    public SelectionTreePage selectionTree(ActorId actor, SourceId source, @Nullable String parentId,
            @Nullable String cursor, int size) {
        var tenant = readable(actor, source);
        GoogleDriveSelectionTree.validate(parentId, cursor, size);
        var saved = Objects.requireNonNull(transactions.execute(_ -> {
            requireReadLock(actor, tenant, source);
            var credential = credentials.lockSource(tenant, source).orElseThrow(SourceException::notFound);
            sources.lock(tenant, source);
            if (!tenant.equals(readable(actor, source))) throw SourceException.notFound();
            return new TreeSnapshot(drive.configuration(tenant, source), connections.state(tenant, source),
                    drive.roots(tenant, source), credential.usable());
        }));
        var tree = new GoogleDriveSelectionTree(drive, metadataCache, tenant, source, saved.configuration(), saved.state(),
                saved.roots(), saved.usable(), parentId, cursor, size);
        GoogleDriveSelectionTree.Page page;
        if (tree.requiresProvider()) {
            try (var connection = connections.open(tenant, source)) {
                transactions.executeWithoutResult(_ -> checkTreeSnapshot(actor, tenant, source, saved, connection.credentialRevision()));
                page = tree.read(connection.session());
            } catch (GoogleDriveProviderException exception) {
                transactions.executeWithoutResult(_ -> checkTreeSnapshot(actor, tenant, source, saved, saved.state().credentialRevision()));
                throw exception;
            }
        } else {
            page = tree.read(null);
        }
        var result = page;
        return Objects.requireNonNull(transactions.execute(_ -> {
            checkTreeSnapshot(actor, tenant, source, saved, saved.state().credentialRevision());
            return new SelectionTreePage(saved.configuration().revision(), saved.configuration().discoveryRevision(),
                    saved.state().credentialRevision(), result.items(), result.nextCursor(), drive.counts(tenant, source));
        }));
    }

    @Override
    public BrowsePage browse(ActorId actor, CredentialId credentialId, @Nullable String parentId, @Nullable String cursor) {
        Objects.requireNonNull(credentialId, "credentialId must not be null");
        var authority = Objects.requireNonNull(transactions.execute(_ -> browseAuthority(actor, credentialId)));
        var browser = new GoogleDriveBrowser(authority.tenant(), credentialId, authority.revision(), parentId, cursor);
        GoogleDriveBrowser.Page page;
        try (var connection = connections.openCredential(authority.tenant(), credentialId)) {
            if (connection.credentialRevision() != authority.revision()) throw SourceException.conflict("Google credential changed");
            page = browser.read(connection.session());
        } catch (GoogleDriveProviderException exception) {
            if (exception.requiresReconnect())
                connections.authenticationFailedCredential(authority.tenant(), credentialId, authority.revision());
            throw exception;
        }
        var current = Objects.requireNonNull(transactions.execute(_ -> browseAuthority(actor, credentialId)));
        if (!current.equals(authority)) throw SourceException.conflict("Google credential changed while browsing");
        return new BrowsePage(authority.revision(), page.items(), page.nextCursor());
    }

    /** The authority Source creation needs over a credential: Source management, and ownership when scoped. */
    private BrowseAuthority browseAuthority(ActorId actor, CredentialId credentialId) {
        var access = authorization.lockAndRequire(actor, IamCapability.SOURCES_MANAGE, true);
        var credential = credentials.lock(access.tenantId(), credentialId).orElseThrow(SourceException::notFound);
        DefaultGoogleDriveAuthorizationService.requireCredentialOwner(access, actor, credential);
        if (!credential.usable()) throw SourceException.conflict("Google connection is unavailable");
        return new BrowseAuthority(access.tenantId(), credential.revision());
    }

    private record BrowseAuthority(TenantId tenant, long revision) {}

    private void checkTreeSnapshot(ActorId actor, TenantId tenant, SourceId source, TreeSnapshot saved, long credentialRevision) {
        requireReadLock(actor, tenant, source);
        var credential = credentials.lockSource(tenant, source).orElseThrow(SourceException::notFound);
        sources.lock(tenant, source);
        if (!tenant.equals(readable(actor, source))) throw SourceException.notFound();
        var state = connections.state(tenant, source);
        var config = drive.configuration(tenant, source);
        if (credentialRevision != saved.state().credentialRevision() || !state.equals(saved.state())
                || credential.usable() != saved.usable() || config.scopeMode() != saved.configuration().scopeMode()
                || config.revision() != saved.configuration().revision()
                || config.discoveryRevision() != saved.configuration().discoveryRevision()
                || config.discoveryScopeRevision() != saved.configuration().discoveryScopeRevision()
                || config.discoveryCredentialRevision() != saved.configuration().discoveryCredentialRevision())
            throw SourceException.staleConfiguration();
    }

    private record TreeSnapshot(JdbcGoogleDriveSourceRepository.ConfigurationRow configuration,
            GoogleDriveConnectionService.State state, List<Root> roots, boolean usable) {}

    void requireIntent(Work work, JdbcGoogleDriveSelectionRepository.Intent intent) {
        var tenant = work.tenantId();
        // Creation can attach groups: take exclusive IAM authority before any tenant/source locks.
        var authority = intent.name() != null
                ? sourceAccess.lockCreation(intent.actorId(), SourceType.GOOGLE_DRIVE, intent.access(), intent.groupIds()).authority()
                : authorization.lockAndRequire(intent.actorId(), IamCapability.SOURCES_MANAGE, false);
        if (intent.credentialId() == null || !tenant.equals(authority.tenantId()) || !sources.lockActiveTenant(tenant))
            throw SourceException.staleConfiguration();
        var credential = credentials.lock(tenant, new CredentialId(intent.credentialId())).orElseThrow(SourceException::staleConfiguration);
        DefaultGoogleDriveAuthorizationService.requireCredentialOwner(authority, intent.actorId(), credential);
        if (!credential.usable() || credential.revision() != intent.credentialRevision()) throw SourceException.staleConfiguration();
        if (intent.name() == null) {
            sources.lock(tenant, work.sourceId());
            drive.requireGoogle(tenant, work.sourceId());
            var config = drive.configuration(tenant, work.sourceId());
            if (config.revision() != intent.scopeRevision() || config.discoveryRevision() != intent.discoveryRevision()
                    || config.scopeMode() != intent.scopeMode()
                    || !connections.state(tenant, work.sourceId()).credentialId().value().equals(intent.credentialId()))
                throw SourceException.staleConfiguration();
        }
        if (!selections.current(work)) throw SourceException.staleConfiguration();
    }

    void activate(Work work, JdbcGoogleDriveSelectionRepository.Intent intent, List<Root> roots, List<LinkedDocument> approvals) {
        requireIntent(work, intent);
        var tenant = work.tenantId();
        var source = work.sourceId();
        if (intent.name() != null) {
            var creation = sourceAccess.creation(intent.actorId(), SourceType.GOOGLE_DRIVE, intent.access(), intent.groupIds());
            drive.create(tenant, source, intent.actorId(), intent.name(), new CredentialId(Objects.requireNonNull(intent.credentialId())),
                    intent.scopeMode(), roots, creation.access(),
                    creation.authority().authority() == Authority.GLOBAL ? null : intent.actorId());
            sourceGroups.replace(tenant, source, creation.groupIds());
            sync.enqueue(tenant, source, intent.credentialRevision(),
                    SourceRunTrigger.INITIAL, intent.actorId());
        } else {
            sync.supersede(tenant, source);
            drive.replace(tenant, source, intent.scopeRevision(), intent.credentialRevision(), intent.scopeMode(),
                    roots, approvals);
            indexing.cancelForSource(tenant, source);
            sources.recomputeStatus(tenant, source, false);
        }
        selections.finish(work, "SUCCEEDED", null);
    }

    /** Identifies a request by its length-prefixed parts, so a retry of the same content recovers its receipt. */
    static String requestHash(String action, String target, String authority, String mode, List<String> roots, List<String> approvals) {
        var parts = new ByteArrayOutputStream();
        for (String value : List.of(action, target, authority, mode)) hashPart(parts, value);
        hashPart(parts, Integer.toString(roots.size()));
        roots.forEach(value -> hashPart(parts, value));
        hashPart(parts, Integer.toString(approvals.size()));
        approvals.forEach(value -> hashPart(parts, value));
        return Sha256.hex(parts.toByteArray());
    }

    private static void hashPart(ByteArrayOutputStream parts, String value) {
        byte[] bytes = value.getBytes(StandardCharsets.UTF_8);
        parts.write(bytes.length >>> 24);
        parts.write(bytes.length >>> 16);
        parts.write(bytes.length >>> 8);
        parts.write(bytes.length);
        parts.writeBytes(bytes);
    }

    /** Records a Source change; Drive and SharePoint Sources are created and re-scoped by a request the Worker settles. */
    private void record(TenantId tenant, ActorId actor, AuditAction action, SourceId source, @Nullable String name,
                        UnaryOperator<AuditRecord.Builder> details) {
        String label = name != null ? name : sources.auditView(tenant, source).map(JdbcSourceRepository.AuditView::name).orElse(null);
        audit.record(details.apply(AuditRecord.of(action, tenant).actor(actor)
                .resource("SOURCE", source.value(), label)).build());
    }
}
