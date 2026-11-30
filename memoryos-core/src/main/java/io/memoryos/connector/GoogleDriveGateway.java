package io.memoryos.connector;

import java.time.Instant;
import java.util.Arrays;
import java.util.List;
import java.util.Objects;
import org.jspecify.annotations.NonNull;
import org.jspecify.annotations.Nullable;

public interface GoogleDriveGateway {
    Session open(Credential credential);

    interface Session extends AutoCloseable {
        FilePage listFiles(String parentId, @Nullable String pageToken);
        /** The top level of a Shared drive, listed through that drive's own corpus. */
        FilePage listDriveRoot(String driveId, @Nullable String pageToken);
        /** One page of the Shared drives the connected user belongs to, never through domain-admin access. */
        SharedDrivePage sharedDrives(@Nullable String pageToken);
        FileMetadata metadata(String fileId);
        List<Permission> permissions(String fileId);
        AcquiredContent acquire(FileMetadata file);
        /** Admin SDK {@code users.get}; a caller without Directory privileges gets ACCESS_DENIED. */
        DirectoryUser directoryUser(String email);
        /** One page of {@code groups.list} over a Workspace domain. */
        DirectoryPage groups(String domain, @Nullable String pageToken);
        /** One page of a group's active users, nested groups expanded ({@code includeDerivedMembership}). */
        MemberPage groupMembers(String groupEmail, @Nullable String pageToken);
        byte @Nullable [] rotatedRefreshToken();
        @Override void close();
    }

    /** The scopes a service account's domain-wide delegation must grant; OAuth grants carry their own. */
    List<String> SERVICE_ACCOUNT_SCOPES = List.of(
            "https://www.googleapis.com/auth/drive.readonly",
            "https://www.googleapis.com/auth/documents.readonly",
            "https://www.googleapis.com/auth/spreadsheets.readonly",
            "https://www.googleapis.com/auth/admin.directory.user.readonly",
            "https://www.googleapis.com/auth/admin.directory.group.readonly");

    sealed interface Credential extends AutoCloseable permits OAuthCredential, ServiceAccountCredential {
        @Override void close();
    }

    record OAuthCredential(String clientId, byte[] clientSecret, byte[] refreshToken) implements Credential {
        public OAuthCredential {
            Objects.requireNonNull(clientId, "clientId");
            clientSecret = Objects.requireNonNull(clientSecret, "clientSecret").clone();
            refreshToken = Objects.requireNonNull(refreshToken, "refreshToken").clone();
        }
        @Override public byte[] clientSecret() { return clientSecret.clone(); }
        @Override public byte[] refreshToken() { return refreshToken.clone(); }
        @Override public void close() { Arrays.fill(clientSecret, (byte) 0); Arrays.fill(refreshToken, (byte) 0); }
        @Override public @NonNull String toString() { return "OAuthCredential[redacted]"; }
    }

    /** A domain-wide-delegated service account acting as {@code subject}, a user of its Workspace. */
    record ServiceAccountCredential(GoogleDriveServiceAccountKey key, String subject) implements Credential {
        public ServiceAccountCredential {
            Objects.requireNonNull(key, "key");
            if (Objects.requireNonNull(subject, "subject").isBlank()) throw new IllegalArgumentException("subject must not be blank");
        }
        @Override public void close() { key.close(); }
        @Override public @NonNull String toString() { return "ServiceAccountCredential[redacted]"; }
    }

    record DirectoryUser(String primaryEmail, boolean admin, boolean suspended) {}

    /** Lower-case email addresses of one Directory page. */
    record DirectoryPage(List<String> emails, @Nullable String nextPageToken) {
        public DirectoryPage { emails = List.copyOf(emails); }
    }

    /** {@code wholeDomain} marks a page naming the whole organization (a CUSTOMER member) as a member. */
    record MemberPage(List<String> emails, boolean wholeDomain, @Nullable String nextPageToken) {
        public MemberPage { emails = List.copyOf(emails); }
    }

    record FilePage(List<FileMetadata> files, @Nullable String nextPageToken) {
        public FilePage { files = List.copyOf(files); }
    }

    record SharedDrive(String id, String name) {}

    record SharedDrivePage(List<SharedDrive> drives, @Nullable String nextPageToken) {
        public SharedDrivePage { drives = List.copyOf(drives); }
    }


    record FileMetadata(String id, String name, String mimeType, String version,
                        @Nullable String checksum, @Nullable Instant modifiedAt,
                        boolean trashed, List<String> parents, @Nullable String driveId,
                        @Nullable String shortcutTargetId) {
        public FileMetadata { parents = List.copyOf(parents); }
        public boolean folder() { return "application/vnd.google-apps.folder".equals(mimeType); }
    }

    record Permission(String id, String type, String role, @Nullable String emailAddress,
                      @Nullable String domain, @Nullable Instant expirationTime,
                      @Nullable Boolean allowFileDiscovery, @Nullable Boolean deleted,
                      @Nullable Boolean pendingOwner, List<PermissionDetail> permissionDetails,
                      @Nullable String view, @Nullable Boolean inheritedPermissionsDisabled) {
        public Permission {
            if (Objects.requireNonNull(id, "id").isBlank()
                    || Objects.requireNonNull(type, "type").isBlank()
                    || Objects.requireNonNull(role, "role").isBlank()) {
                throw new IllegalArgumentException("Permission identity, type and role must not be blank");
            }
            permissionDetails = List.copyOf(permissionDetails);
        }
        @Override public @NonNull String toString() { return "Permission[redacted]"; }
    }

    record PermissionDetail(@Nullable String permissionType, @Nullable String role,
                            @Nullable String inheritedFrom, @Nullable Boolean inherited) {
        @Override public @NonNull String toString() { return "PermissionDetail[redacted]"; }
    }

    record AcquiredContent(String filename, String mediaType, byte[] bytes,
                           SourceInputDescriptor descriptor) {
        public AcquiredContent {
            Objects.requireNonNull(bytes, "bytes");
            Objects.requireNonNull(descriptor, "descriptor");
        }
        @Override public @NonNull String toString() { return "AcquiredContent[" + bytes.length + " bytes]"; }
    }
}
