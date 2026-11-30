package io.memoryos.api.source;

import io.memoryos.api.security.CurrentActor;
import io.memoryos.api.source.contract.AssignSourceManagerRequest;
import io.memoryos.api.source.contract.CreateFileSourceRequest;
import io.memoryos.api.source.contract.RenameSourceRequest;
import io.memoryos.api.source.contract.SourceReindexResponse;
import io.memoryos.api.source.contract.UpdateSourceAccessRequest;
import io.memoryos.api.source.contract.InitiateSourceUploadRequest;
import io.memoryos.api.source.contract.SourceItemPageResponse;
import io.memoryos.api.source.contract.SourcePageResponse;
import io.memoryos.api.source.contract.SourceOperationResponse;
import io.memoryos.api.source.contract.SourceOperationPageResponse;
import io.memoryos.api.source.contract.SourceSummaryResponse;
import io.memoryos.api.source.contract.SourceUploadAuthorizationResponse;
import io.memoryos.api.source.contract.SourceUploadReceiptResponse;
import io.memoryos.connector.SourceAccess;
import io.memoryos.connector.SourceId;
import io.memoryos.connector.SourceItemId;
import io.memoryos.connector.SourceManagementService;
import io.memoryos.connector.SourcePageQuery;
import io.memoryos.connector.SourceStatus;
import io.memoryos.connector.SourceType;
import io.memoryos.shared.ActorId;
import io.memoryos.iam.IdentityContext;
import io.memoryos.objectstorage.ObjectUploadId;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/sources")
@Tag(name = "Sources")
@SecurityRequirement(name = "browserSession")
@SecurityRequirement(name = "bearerAuth")
final class SourceController {

    private final SourceManagementService sources;

    SourceController(SourceManagementService sources) {
        this.sources = sources;
    }

    @Operation(
            operationId = "createFileSource",
            summary = "Create a Tenant-owned FILE source"
    )
    @PostMapping(value = "/file", consumes = MediaType.APPLICATION_JSON_VALUE)
    @ResponseStatus(HttpStatus.CREATED)
    SourceSummaryResponse createFileSource(
            @CurrentActor IdentityContext identityContext,
            @Valid @RequestBody CreateFileSourceRequest request
    ) {
        return SourceSummaryResponse.from(sources.createFileSource(
                identityContext.actorId(),
                request.name(),
                request.toGroupIds(),
                request.access()
        ));
    }

    @Operation(operationId = "renameSource", summary = "Rename one source")
    @PostMapping(value = "/{sourceId}/rename", consumes = MediaType.APPLICATION_JSON_VALUE)
    SourceSummaryResponse renameSource(
            @CurrentActor IdentityContext identityContext,
            @PathVariable UUID sourceId,
            @Valid @RequestBody RenameSourceRequest request
    ) {
        return SourceSummaryResponse.from(sources.renameSource(identityContext.actorId(), new SourceId(sourceId), request.name()));
    }

    @Operation(operationId = "updateSourceAccess", summary = "Update Source access; SYNC needs provider permissions")
    @PostMapping(value = "/{sourceId}/access", consumes = MediaType.APPLICATION_JSON_VALUE)
    SourceSummaryResponse updateSourceAccess(
            @CurrentActor IdentityContext identityContext,
            @PathVariable UUID sourceId,
            @Valid @RequestBody UpdateSourceAccessRequest request
    ) {
        return SourceSummaryResponse.from(sources.updateSourceAccess(identityContext.actorId(), new SourceId(sourceId), request.access()));
    }

    @Operation(
            operationId = "assignSourceManager",
            summary = "Appoint the group manager responsible for one source",
            description = "Administrator only. The appointed actor must manage at least one ordinary group and may "
                    + "then attach the source to those groups."
    )
    @PostMapping(value = "/{sourceId}/manager", consumes = MediaType.APPLICATION_JSON_VALUE)
    SourceSummaryResponse assignSourceManager(
            @CurrentActor IdentityContext identityContext,
            @PathVariable UUID sourceId,
            @Valid @RequestBody AssignSourceManagerRequest request
    ) {
        return SourceSummaryResponse.from(sources.assignSourceManager(
                identityContext.actorId(),
                new SourceId(sourceId),
                request.actorId() == null ? null : new ActorId(request.actorId())
        ));
    }

    @Operation(operationId = "listSources", summary = "List Tenant sources")
    @GetMapping
    List<SourceSummaryResponse> listSources(
            @CurrentActor IdentityContext identityContext
    ) {
        return sources.listSources(identityContext.actorId()).stream()
                .map(SourceSummaryResponse::from)
                .toList();
    }

    @Operation(
            operationId = "listSourcePage",
            summary = "List a page of Tenant sources",
            description = "Failed sources first, then indexing and pausing, then the rest by name. The counts cover "
                    + "every source the actor may read, whatever the search and filters."
    )
    @GetMapping("/page")
    SourcePageResponse listSourcePage(
            @CurrentActor IdentityContext identityContext,
            @Size(max = SourcePageQuery.MAX_SEARCH_LENGTH)
            @RequestParam(required = false) @Nullable String search,
            @RequestParam(required = false) @Nullable SourceStatus status,
            @RequestParam(required = false) @Nullable SourceType type,
            @RequestParam(required = false) @Nullable SourceAccess access,
            @Parameter(schema = @Schema(type = "integer", format = "int32", defaultValue = "0", minimum = "0"))
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @Parameter(schema = @Schema(type = "integer", format = "int32", defaultValue = "20",
                    minimum = "1", maximum = "100"))
            @RequestParam(defaultValue = "20") @Min(1) @Max(SourcePageQuery.MAX_SIZE) int size
    ) {
        return SourcePageResponse.from(sources.listSourcePage(
                identityContext.actorId(),
                new SourcePageQuery(search, status, type, access, page, size)
        ));
    }

    @Operation(operationId = "getSource", summary = "Get one source summary")
    @GetMapping("/{sourceId}")
    SourceSummaryResponse getSource(
            @CurrentActor IdentityContext identityContext,
            @PathVariable UUID sourceId
    ) {
        return SourceSummaryResponse.from(sources.getSource(identityContext.actorId(), new SourceId(sourceId)));
    }

    @Operation(operationId = "listSourceItems", summary = "List a page of current source items")
    @GetMapping("/{sourceId}/items")
    SourceItemPageResponse listItems(
            @CurrentActor IdentityContext identityContext,
            @PathVariable UUID sourceId,
            @RequestParam(required = false) @Nullable String cursor,
            @RequestParam(defaultValue = "25") @Min(1) @Max(100) int size
    ) {
        return SourceItemPageResponse.from(sources.listItems(
                identityContext.actorId(), new SourceId(sourceId), cursor, size));
    }

    @Operation(operationId = "listSourceIndexAttempts", summary = "List source indexing attempts")
    @GetMapping("/{sourceId}/index-attempts")
    SourceOperationPageResponse listIndexAttempts(
            @CurrentActor IdentityContext identityContext,
            @PathVariable UUID sourceId,
            @RequestParam(required = false) @Nullable String cursor,
            @RequestParam(defaultValue = "50") @Min(1) @Max(100) int size
    ) {
        return SourceOperationPageResponse.from(sources.listIndexAttempts(identityContext.actorId(), new SourceId(sourceId), cursor, size));
    }

    @Operation(operationId = "initiateSourceUpload", summary = "Authorize one direct FILE source upload")
    @PostMapping(value = "/{sourceId}/uploads", consumes = MediaType.APPLICATION_JSON_VALUE)
    @ResponseStatus(HttpStatus.CREATED)
    SourceUploadAuthorizationResponse initiateUpload(
            @CurrentActor IdentityContext identityContext,
            @PathVariable UUID sourceId,
            @Valid @RequestBody InitiateSourceUploadRequest request
    ) {
        return SourceUploadAuthorizationResponse.from(sources.initiateUpload(
                identityContext.actorId(),
                new SourceId(sourceId),
                request.toSpecification()
        ));
    }

    @Operation(operationId = "finalizeSourceUpload", summary = "Verify and adopt one direct FILE source upload")
    @PostMapping("/{sourceId}/uploads/{uploadId}/finalize")
    @ResponseStatus(HttpStatus.ACCEPTED)
    SourceUploadReceiptResponse finalizeUpload(
            @CurrentActor IdentityContext identityContext,
            @PathVariable UUID sourceId,
            @PathVariable UUID uploadId
    ) {
        return SourceUploadReceiptResponse.from(sources.finalizeUpload(
                identityContext.actorId(),
                new SourceId(sourceId),
                new ObjectUploadId(uploadId)
        ));
    }

    @Operation(operationId = "reindexSourceItem", summary = "Reindex one source item")
    @PostMapping("/{sourceId}/items/{itemId}/index-attempts")
    @ResponseStatus(HttpStatus.ACCEPTED)
    SourceOperationResponse reindex(
            @CurrentActor IdentityContext identityContext,
            @PathVariable UUID sourceId,
            @PathVariable UUID itemId
    ) {
        return SourceOperationResponse.from(sources.reindex(
                identityContext.actorId(),
                new SourceId(sourceId),
                new SourceItemId(itemId)
        ));
    }

    @Operation(operationId = "reindexSource", summary = "Reindex every current file of one source from stored content")
    @PostMapping("/{sourceId}/index-attempts")
    @ResponseStatus(HttpStatus.ACCEPTED)
    SourceReindexResponse reindexSource(
            @CurrentActor IdentityContext identityContext,
            @PathVariable UUID sourceId
    ) {
        return SourceReindexResponse.from(sources.reindexSource(identityContext.actorId(), new SourceId(sourceId)));
    }

    @Operation(operationId = "pauseSource", summary = "Pause new sync and indexing work for one source")
    @PostMapping("/{sourceId}/pause")
    @ResponseStatus(HttpStatus.OK)
    SourceSummaryResponse pauseSource(
            @CurrentActor IdentityContext identityContext,
            @PathVariable UUID sourceId
    ) {
        return SourceSummaryResponse.from(sources.pauseSource(identityContext.actorId(), new SourceId(sourceId)));
    }

    @Operation(operationId = "resumeSource", summary = "Resume sync and indexing work for one paused source")
    @PostMapping("/{sourceId}/resume")
    @ResponseStatus(HttpStatus.OK)
    SourceSummaryResponse resumeSource(
            @CurrentActor IdentityContext identityContext,
            @PathVariable UUID sourceId
    ) {
        return SourceSummaryResponse.from(sources.resumeSource(identityContext.actorId(), new SourceId(sourceId)));
    }

    @Operation(operationId = "removeSourceItem", summary = "Start durable source item removal")
    @PostMapping("/{sourceId}/items/{itemId}/remove")
    @ResponseStatus(HttpStatus.ACCEPTED)
    SourceOperationResponse removeItem(
            @CurrentActor IdentityContext identityContext,
            @PathVariable UUID sourceId,
            @PathVariable UUID itemId
    ) {
        return SourceOperationResponse.from(sources.removeItem(
                identityContext.actorId(),
                new SourceId(sourceId),
                new SourceItemId(itemId)
        ));
    }

    @Operation(operationId = "deleteSource", summary = "Start durable source deletion")
    @PostMapping("/{sourceId}/delete")
    @ResponseStatus(HttpStatus.ACCEPTED)
    SourceOperationResponse deleteSource(
            @CurrentActor IdentityContext identityContext,
            @PathVariable UUID sourceId
    ) {
        return SourceOperationResponse.from(sources.deleteSource(identityContext.actorId(), new SourceId(sourceId)));
    }
}
