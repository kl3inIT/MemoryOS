package io.memoryos.api.source;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import io.memoryos.connector.CredentialId;
import io.memoryos.connector.GoogleDriveSourceService.BrowseItem;
import io.memoryos.connector.GoogleDriveSourceService.BrowseKind;
import io.memoryos.connector.GoogleDriveSourceService.BrowsePage;
import io.memoryos.connector.SourceException;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class GoogleDriveBrowseApiTest extends SourceProviderApiTest {
    private static final UUID CREDENTIAL = UUID.fromString("5b4a3c2d-1e0f-4a9b-8c7d-6e5f4a3b2c1d");

    @Test
    void browsingReturnsOneLevelOfTheCredentialsDrive() throws Exception {
        when(googleDriveSources.browse(any(), eq(new CredentialId(CREDENTIAL)), eq("folder-1"), eq("cursor-1")))
                .thenReturn(new BrowsePage(3L, List.of(
                        new BrowseItem("child", "Contracts", "application/vnd.google-apps.folder", BrowseKind.FOLDER, true, false, true),
                        new BrowseItem("zip", "archive.zip", "application/zip", BrowseKind.FILE, false, false, false)), "cursor-2"));

        mockMvc.perform(get("/api/credentials/google-drive/{credentialId}/browse", CREDENTIAL)
                        .with(authentication(owner)).param("parentId", "folder-1").param("cursor", "cursor-1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.credentialRevision").value(3))
                .andExpect(jsonPath("$.items[0].kind").value("FOLDER"))
                .andExpect(jsonPath("$.items[0].selectable").value(true))
                .andExpect(jsonPath("$.items[1].supported").value(false))
                .andExpect(jsonPath("$.nextCursor").value("cursor-2"));
    }

    @Test
    void aCredentialTheCallerMayNotUseIsNotFound() throws Exception {
        when(googleDriveSources.browse(any(), any(), isNull(), isNull())).thenThrow(SourceException.notFound());

        mockMvc.perform(get("/api/credentials/google-drive/{credentialId}/browse", CREDENTIAL).with(authentication(owner)))
                .andExpect(status().isNotFound());
    }
}
