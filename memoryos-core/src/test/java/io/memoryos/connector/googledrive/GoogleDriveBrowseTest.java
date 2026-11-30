package io.memoryos.connector.googledrive;

import static org.junit.jupiter.api.Assertions.*;

import com.zaxxer.hikari.HikariDataSource;
import io.memoryos.TestDatabase;
import io.memoryos.connector.GoogleDriveGateway;
import io.memoryos.connector.GoogleDriveGateway.FileMetadata;
import io.memoryos.connector.GoogleDriveGateway.FilePage;
import io.memoryos.connector.GoogleDriveGateway.SharedDrive;
import io.memoryos.connector.GoogleDriveGateway.SharedDrivePage;
import io.memoryos.connector.GoogleDriveProviderException;
import io.memoryos.connector.GoogleDriveSourceService.BrowseItem;
import io.memoryos.connector.GoogleDriveSourceService.BrowseKind;
import io.memoryos.connector.SourceException;
import io.memoryos.shared.ActorId;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.testcontainers.junit.jupiter.Testcontainers;

@Testcontainers(disabledWithoutDocker = true)
class GoogleDriveBrowseTest {
    private HikariDataSource dataSource;

    private GoogleDriveSelectionOperationTest.Fixture fixture() throws Exception {
        dataSource = TestDatabase.freshPostgres();
        var fixture = new GoogleDriveSelectionOperationTest.Fixture(dataSource);
        fixture.files.put("root", folder("my-drive", null, List.of()));
        return fixture;
    }

    @AfterEach
    void closeDatabase() {
        if (dataSource != null) dataSource.close();
    }

    @Test
    void topLevelListsMyDriveThenSharedDrives() throws Exception {
        var fixture = fixture();
        fixture.drives.put("", new SharedDrivePage(List.of(new SharedDrive("drive-1", "Finance")), "next"));
        fixture.drives.put("next", new SharedDrivePage(List.of(new SharedDrive("drive-2", "Handbook")), null));
        var first = fixture.service.browse(fixture.owner, fixture.credential, null, null);
        assertEquals(List.of(
                new BrowseItem("my-drive", "my-drive", "application/vnd.google-apps.folder", BrowseKind.MY_DRIVE, false, false, true),
                new BrowseItem("drive-1", "Finance", null, BrowseKind.SHARED_DRIVE, false, false, true)), first.items());
        assertNotNull(first.nextCursor());
        var second = fixture.service.browse(fixture.owner, fixture.credential, null, first.nextCursor());
        assertEquals(List.of("drive-2"), second.items().stream().map(BrowseItem::id).toList());
        assertNull(second.nextCursor());

        fixture.drives.put("", new SharedDrivePage(List.of(), null));
        var personal = fixture.service.browse(fixture.owner, fixture.credential, null, null);
        assertEquals(List.of(BrowseKind.MY_DRIVE), personal.items().stream().map(BrowseItem::kind).toList());
        assertNull(personal.nextCursor());
    }

    @Test
    void aFolderListsChildrenWithoutTrashOrShortcutsAndMarksUnsupportedFiles() throws Exception {
        var fixture = fixture();
        fixture.files.put("folder", folder("folder", null, List.of("my-drive")));
        fixture.pages.put("folder|", new FilePage(List.of(
                folder("child", null, List.of("folder")),
                file("notes", "text/plain", false, null),
                file("archive", "application/zip", false, null),
                file("trashed", "text/plain", true, null),
                file("shortcut", "application/vnd.google-apps.shortcut", false, "target")), null));
        var page = fixture.service.browse(fixture.owner, fixture.credential, "folder", null);
        assertEquals(List.of(
                new BrowseItem("child", "child", "application/vnd.google-apps.folder", BrowseKind.FOLDER, true, false, true),
                new BrowseItem("notes", "notes", "text/plain", BrowseKind.FILE, true, true, false),
                new BrowseItem("archive", "archive", "application/zip", BrowseKind.FILE, false, false, false)), page.items());
    }

    @Test
    void aSharedDriveListsItsTopLevelThroughTheDriveCorpus() throws Exception {
        var fixture = fixture();
        fixture.files.put("drive-1", folder("drive-1", "drive-1", List.of()));
        fixture.pages.put("drive:drive-1|", new FilePage(List.of(file("plan", "text/plain", false, null)), null));
        var page = fixture.service.browse(fixture.owner, fixture.credential, "drive-1", null);
        assertEquals(List.of("plan"), page.items().stream().map(BrowseItem::id).toList());
        assertTrue(fixture.listedParents.isEmpty());
    }

    @Test
    void aTrashedOrFileParentIsNotFound() throws Exception {
        var fixture = fixture();
        fixture.files.put("notes", file("notes", "text/plain", false, null));
        assertThrows(SourceException.class, () -> fixture.service.browse(fixture.owner, fixture.credential, "notes", null));
    }

    @Test
    void aCursorIsBoundToItsParentAndCredentialRevision() throws Exception {
        var fixture = fixture();
        fixture.files.put("a", folder("a", null, List.of("my-drive")));
        fixture.files.put("b", folder("b", null, List.of("my-drive")));
        fixture.pages.put("a|", new FilePage(List.of(file("one", "text/plain", false, null)), "a-next"));
        var page = fixture.service.browse(fixture.owner, fixture.credential, "a", null);
        assertEquals("SOURCE_INVALID_REQUEST", assertThrows(SourceException.class,
                () -> fixture.service.browse(fixture.owner, fixture.credential, "b", page.nextCursor())).code());
        fixture.jdbc.sql("UPDATE credentials SET credential_revision = credential_revision + 1 WHERE id = :id")
                .param("id", fixture.credential.value()).update();
        assertThrows(SourceException.class,
                () -> fixture.service.browse(fixture.owner, fixture.credential, "a", page.nextCursor()));
    }

    @Test
    void boundsAreChecked() throws Exception {
        var fixture = fixture();
        assertEquals("SOURCE_INVALID_REQUEST", assertThrows(SourceException.class,
                () -> fixture.service.browse(fixture.owner, fixture.credential, null, " ")).code());
        for (String parent : new String[]{"root", "bad/id", ""})
            assertEquals("SOURCE_INVALID_REQUEST", assertThrows(SourceException.class,
                    () -> fixture.service.browse(fixture.owner, fixture.credential, parent, null)).code());
        assertEquals(0, fixture.calls);
    }

    @Test
    void aScopedManagerCannotBrowseAnotherOwnersCredential() throws Exception {
        var fixture = fixture();
        var actor = new ActorId(UUID.randomUUID());
        var group = UUID.randomUUID();
        fixture.jdbc.sql("INSERT INTO actors(id) VALUES(:actor)").param("actor", actor.value()).update();
        fixture.jdbc.sql("INSERT INTO tenant_memberships(tenant_id,actor_id,role,status) VALUES(:tenant,:actor,'MEMBER','ACTIVE')")
                .param("tenant", fixture.tenant.value()).param("actor", actor.value()).update();
        fixture.jdbc.sql("INSERT INTO iam_groups(tenant_id,id,name) VALUES(:tenant,:group,'Scoped')")
                .param("tenant", fixture.tenant.value()).param("group", group).update();
        fixture.jdbc.sql("INSERT INTO iam_group_memberships(tenant_id,group_id,actor_id,is_manager) VALUES(:tenant,:group,:actor,TRUE)")
                .param("tenant", fixture.tenant.value()).param("group", group).param("actor", actor.value()).update();
        assertEquals("SOURCE_NOT_FOUND", assertThrows(SourceException.class,
                () -> fixture.service.browse(actor, fixture.credential, null, null)).code());
        assertEquals(0, fixture.calls);
    }

    @Test
    void aCredentialRevokedDuringTheReadReturnsNoPage() throws Exception {
        var fixture = fixture();
        fixture.drives.put("", new SharedDrivePage(List.of(), null));
        fixture.afterProviderRead = () -> fixture.jdbc.sql("UPDATE credentials SET credential_revision = credential_revision + 1 WHERE id = :id")
                .param("id", fixture.credential.value()).update();
        assertThrows(SourceException.class, () -> fixture.service.browse(fixture.owner, fixture.credential, null, null));
    }

    @Test
    void anAuthenticationFailureMarksTheCredentialAndLaterBrowsingIsRefusedWithoutGoogle() throws Exception {
        var fixture = fixture();
        fixture.drives.put("", new SharedDrivePage(List.of(), null));
        fixture.afterProviderRead = () -> {
            throw new GoogleDriveProviderException(GoogleDriveProviderException.Failure.AUTHENTICATION);
        };
        assertThrows(GoogleDriveProviderException.class,
                () -> fixture.service.browse(fixture.owner, fixture.credential, null, null));
        assertEquals("NEEDS_REAUTHORIZATION", fixture.jdbc.sql(
                "SELECT connection_status FROM google_drive_credentials WHERE credential_id = :id")
                .param("id", fixture.credential.value()).query(String.class).single());

        int calls = fixture.calls;
        fixture.afterProviderRead = () -> { };
        assertEquals("SOURCE_CONFLICT", assertThrows(SourceException.class,
                () -> fixture.service.browse(fixture.owner, fixture.credential, null, null)).code());
        assertEquals(calls, fixture.calls);
    }

    @Test
    void browsingWritesNothing() throws Exception {
        var fixture = fixture();
        fixture.drives.put("", new SharedDrivePage(List.of(new SharedDrive("drive-1", "Finance")), null));
        String counts = """
                SELECT (SELECT count(*) FROM source_selection_operations) || '/'
                    || (SELECT count(*) FROM connector_credential_pairs) || '/'
                    || (SELECT count(*) FROM google_drive_selection_entries) || '/'
                    || (SELECT credential_revision FROM credentials)
                """;
        String before = fixture.jdbc.sql(counts).query(String.class).single();
        fixture.service.browse(fixture.owner, fixture.credential, null, null);
        assertEquals(before, fixture.jdbc.sql(counts).query(String.class).single());
    }

    private static FileMetadata folder(String id, String driveId, List<String> parents) {
        return new FileMetadata(id, id, "application/vnd.google-apps.folder", "1", null, null, false, parents, driveId, null);
    }

    private static FileMetadata file(String id, String mimeType, boolean trashed, String shortcutTarget) {
        return new FileMetadata(id, id, mimeType, "1", null, null, trashed, List.of("folder"), null, shortcutTarget);
    }
}
