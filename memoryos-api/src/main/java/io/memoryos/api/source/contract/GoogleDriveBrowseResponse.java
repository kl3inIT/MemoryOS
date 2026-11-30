package io.memoryos.api.source.contract;

import io.memoryos.connector.GoogleDriveSourceService.BrowseKind;
import io.memoryos.connector.GoogleDriveSourceService.BrowsePage;
import io.swagger.v3.oas.annotations.media.Schema;
import java.util.List;
import org.jspecify.annotations.Nullable;

@Schema(name = "GoogleDriveBrowseResponse", additionalProperties = Schema.AdditionalPropertiesValue.FALSE)
public record GoogleDriveBrowseResponse(
        @Schema(requiredMode = Schema.RequiredMode.REQUIRED) long credentialRevision,
        @Schema(requiredMode = Schema.RequiredMode.REQUIRED) List<Item> items,
        @Schema(requiredMode = Schema.RequiredMode.REQUIRED, nullable = true) @Nullable String nextCursor) {
    public static GoogleDriveBrowseResponse from(BrowsePage value) {
        return new GoogleDriveBrowseResponse(value.credentialRevision(), value.items().stream()
                .map(item -> new Item(item.id(), item.name(), item.mimeType(), item.kind(), item.selectable(),
                        item.supported(), item.expandable())).toList(), value.nextCursor());
    }

    @Schema(name = "GoogleDriveBrowseItemResponse", additionalProperties = Schema.AdditionalPropertiesValue.FALSE)
    public record Item(
            @Schema(requiredMode = Schema.RequiredMode.REQUIRED) String id,
            @Schema(requiredMode = Schema.RequiredMode.REQUIRED) String name,
            @Schema(requiredMode = Schema.RequiredMode.REQUIRED, nullable = true) @Nullable String mimeType,
            @Schema(requiredMode = Schema.RequiredMode.REQUIRED) BrowseKind kind,
            @Schema(requiredMode = Schema.RequiredMode.REQUIRED) boolean selectable,
            @Schema(requiredMode = Schema.RequiredMode.REQUIRED) boolean supported,
            @Schema(requiredMode = Schema.RequiredMode.REQUIRED) boolean expandable) {}
}
