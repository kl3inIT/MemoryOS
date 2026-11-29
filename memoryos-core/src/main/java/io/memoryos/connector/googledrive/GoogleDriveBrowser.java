package io.memoryos.connector.googledrive;

import io.memoryos.connector.CredentialId;
import io.memoryos.connector.GoogleDriveGateway;
import io.memoryos.connector.GoogleDriveGateway.FileMetadata;
import io.memoryos.connector.GoogleDriveSourceService.BrowseItem;
import io.memoryos.connector.GoogleDriveSourceService.BrowseKind;
import io.memoryos.connector.SourceException;
import io.memoryos.shared.TenantId;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import org.jspecify.annotations.Nullable;

/**
 * One level of a credential's My Drive and Shared drives, read for choosing a selection. It holds no transaction
 * and writes nothing; the service fences credential authority before and after the provider calls.
 */
final class GoogleDriveBrowser {
    private static final String SHORTCUT = "application/vnd.google-apps.shortcut";

    private final @Nullable String parentId;
    private final String prefix;
    private final @Nullable String token;

    GoogleDriveBrowser(TenantId tenant, CredentialId credential, long credentialRevision,
            @Nullable String parentId, @Nullable String cursor) {
        if (parentId != null && (!parentId.matches("[A-Za-z0-9_-]{1,256}") || "root".equals(parentId))
                || cursor != null && (cursor.isBlank() || cursor.length() > 32768))
            throw invalidPage();
        this.parentId = parentId;
        this.prefix = "browse|" + tenant + "|" + credential + "|" + credentialRevision + "|"
                + (parentId == null ? "" : parentId) + "|";
        this.token = cursor == null ? null : token(cursor);
    }

    Page read(GoogleDriveGateway.Session session) {
        if (parentId == null) return topLevel(session);
        var parent = session.metadata(parentId);
        if (!parent.folder() || parent.trashed() || parent.shortcutTargetId() != null) throw SourceException.notFound();
        var page = parent.id().equals(parent.driveId())
                ? session.listDriveRoot(parent.id(), token) : session.listFiles(parent.id(), token);
        var items = new ArrayList<BrowseItem>(page.files().size());
        for (var file : page.files()) {
            if (file.trashed() || file.shortcutTargetId() != null || SHORTCUT.equals(file.mimeType())) continue;
            if (file.folder()) items.add(new BrowseItem(file.id(), file.name(), file.mimeType(), BrowseKind.FOLDER, true, false, true));
            else {
                boolean supported = GoogleDriveLinkedDiscovery.supported(file);
                items.add(new BrowseItem(file.id(), file.name(), file.mimeType(), BrowseKind.FILE, supported, supported, false));
            }
        }
        return new Page(items, next(page.nextPageToken()));
    }

    private Page topLevel(GoogleDriveGateway.Session session) {
        var items = new ArrayList<BrowseItem>();
        if (token == null) {
            FileMetadata root = session.metadata("root");
            GoogleDriveRootValidation.requireMyDriveRoot(root);
            items.add(new BrowseItem(root.id(), root.name(), root.mimeType(), BrowseKind.MY_DRIVE, false, false, true));
        }
        var drives = session.sharedDrives(token);
        for (var drive : drives.drives())
            items.add(new BrowseItem(drive.id(), drive.name(), null, BrowseKind.SHARED_DRIVE, false, false, true));
        return new Page(items, next(drives.nextPageToken()));
    }

    private @Nullable String next(@Nullable String providerToken) {
        if (providerToken == null) return null;
        return Base64.getUrlEncoder().withoutPadding().encodeToString((prefix + providerToken).getBytes(StandardCharsets.UTF_8));
    }

    private String token(String cursor) {
        String decoded;
        try {
            decoded = new String(Base64.getUrlDecoder().decode(cursor), StandardCharsets.UTF_8);
        } catch (IllegalArgumentException exception) {
            throw invalidPage();
        }
        if (!decoded.startsWith(prefix) || decoded.length() == prefix.length()) throw invalidPage();
        return decoded.substring(prefix.length());
    }

    private static SourceException invalidPage() {
        return SourceException.invalid("Invalid browse page.", "browse cursor or parent mismatch");
    }

    record Page(List<BrowseItem> items, @Nullable String nextCursor) {
        Page { items = List.copyOf(items); }
    }
}
