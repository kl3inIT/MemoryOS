package io.memoryos.connector;

import io.memoryos.shared.ActorId;
import io.memoryos.iam.GroupId;
import io.memoryos.iam.GroupIdentity;
import io.memoryos.iam.GroupIdentityPage;
import io.memoryos.objectstorage.ObjectUploadAuthorization;
import io.memoryos.objectstorage.ObjectUploadId;
import io.memoryos.objectstorage.ObjectUploadSpecification;

import java.util.Collection;
import java.util.List;

import org.jspecify.annotations.Nullable;

public interface SourceManagementService {

    SourceSummary createFileSource(ActorId actorId, String name, Collection<GroupId> groupIds, @Nullable SourceAccess access);

    SourceSummary renameSource(ActorId actorId, SourceId sourceId, String name);

    SourceSummary updateSourceAccess(ActorId actorId, SourceId sourceId, SourceAccess access);

    List<SourceSummary> listSources(ActorId actorId);

    SourcePage listSourcePage(ActorId actorId, SourcePageQuery query);

    SourceSummary getSource(ActorId actorId, SourceId sourceId);

    SourceItemPage listItems(ActorId actorId, SourceId sourceId, @Nullable String cursor, int size);

    SourceOperationPage listIndexAttempts(ActorId actorId, SourceId sourceId, @Nullable String cursor, int limit);

    List<GroupIdentity> listSourceGroups(ActorId actorId, SourceId sourceId);

    void replaceSourceGroups(ActorId actorId, SourceId sourceId, Collection<GroupId> groupIds);

    GroupIdentityPage listSourceGroupOptions(
            ActorId actorId,
            @Nullable String search,
            int page,
            int size
    );

    GroupSources listGroupSources(ActorId actorId, GroupId groupId);

    void removeGroupSource(ActorId actorId, GroupId groupId, SourceId sourceId);

    SourceSummary assignSourceManager(ActorId actorId, SourceId sourceId, @Nullable ActorId managerActorId);

    ObjectUploadAuthorization initiateUpload(
            ActorId actorId,
            SourceId sourceId,
            ObjectUploadSpecification specification
    );

    SourceUploadReceipt finalizeUpload(ActorId actorId, SourceId sourceId, ObjectUploadId uploadId);

    SourceOperationView reindex(ActorId actorId, SourceId sourceId, SourceItemId itemId);

    /**
     * Queues indexing again, from stored content, for every current file of a Source that {@link #reindex} would
     * accept and that has no queued or running indexing.
     */
    SourceReindexResult reindexSource(ActorId actorId, SourceId sourceId);

    SourceSummary pauseSource(ActorId actorId, SourceId sourceId);

    SourceSummary resumeSource(ActorId actorId, SourceId sourceId);

    SourceOperationView removeItem(ActorId actorId, SourceId sourceId, SourceItemId itemId);

    SourceOperationView deleteSource(ActorId actorId, SourceId sourceId);

    SourceOperationView getOperation(ActorId actorId, SourceOperationId operationId);
}
