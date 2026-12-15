package io.memoryos.document.application;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import io.memoryos.document.DocumentContent;
import io.memoryos.document.DocumentId;
import io.memoryos.document.ExtractedDocument;
import io.memoryos.document.ExtractedDocument.Block;
import io.memoryos.document.ExtractedDocument.Cell;
import io.memoryos.document.ExtractedDocument.Table;
import io.memoryos.document.persistence.JdbcDocumentChunkRepository;
import io.memoryos.shared.TenantId;
import io.memoryos.objectstorage.ObjectContent;
import io.memoryos.objectstorage.ObjectStorage;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

class DocumentChunkServiceTest {
    private static final String DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    private final JdbcDocumentChunkRepository repository = mock(JdbcDocumentChunkRepository.class);
    private final ObjectStorage storage = mock(ObjectStorage.class);
    private final DocumentChunkService service = new DocumentChunkService(
            repository, storage, new StructuredDocumentChunker(new ObjectMapper()));
    private final TenantId tenant = new TenantId(UUID.randomUUID());
    private final DocumentId document = new DocumentId(UUID.randomUUID());
    private final UUID generation = UUID.randomUUID();

    @Test
    void rejectsOversizedArtifactBeforeOpeningObjectAndReleasesReader() {
        var reader = reader("0".repeat(64), 33_554_433L);
        when(repository.load(tenant, document, generation)).thenReturn(Optional.empty());
        when(repository.openReader(tenant, document, generation)).thenReturn(Optional.of(reader));

        var failure = assertThrows(IllegalStateException.class,
                () -> service.prepare(tenant, document, generation));

        assertEquals("artifact exceeds limit", failure.getMessage());
        verify(storage, never()).open(any());
        verify(repository).closeReader(reader.readerId());
    }

    @Test
    void rejectsChecksumMismatchAndReleasesObjectAndReader() {
        byte[] bytes = "{\"schema\":\"memoryos-extraction-v1\",\"blocks\":[]}".getBytes(StandardCharsets.UTF_8);
        var reader = reader("0".repeat(64), bytes.length);
        var object = mock(ObjectContent.class);
        when(object.inputStream()).thenReturn(new ByteArrayInputStream(bytes));
        when(storage.open(any())).thenReturn(object);
        when(repository.load(tenant, document, generation)).thenReturn(Optional.empty());
        when(repository.openReader(tenant, document, generation)).thenReturn(Optional.of(reader));

        var failure = assertThrows(IllegalStateException.class,
                () -> service.prepare(tenant, document, generation));

        assertEquals("artifact integrity mismatch", failure.getMessage());
        verify(object).close();
        verify(repository).closeReader(reader.readerId());
        verify(repository, never()).publish(any(), any());
    }

    @Test
    void answersTheChunkersRefusalForTheContentUnderItsStoredTitle() {
        var mapper = new ObjectMapper();
        assertEquals(Optional.of("SEARCH_INDEX_CONTENT_LIMIT"), service.chunkRefusal(content(mapper, 9_998)));
        assertEquals(Optional.empty(), service.chunkRefusal(content(mapper, 9_996)));
        assertEquals(Optional.of("SEARCH_INDEX_ARTIFACT_INVALID"), service.chunkRefusal(new DocumentContent(DOCX, "report.docx",
                "text", Map.of(), "{\"schema\":\"unknown-v9\",\"blocks\":[]}", null)));
    }

    /** A Word table of {@code rows} rows, one passage each, and a chart table of four rows after it. */
    private static DocumentContent content(ObjectMapper mapper, int rows) {
        var blocks = List.of(Block.table(0, "", List.of(), table(rows, 1), null), Block.table(1, "", List.of(), table(4, 3), null));
        return new DocumentContent(DOCX, "report.docx", "text", Map.of(), mapper.writeValueAsString(
                new ExtractedDocument(ExtractedDocument.SCHEMA, null, blocks, List.of(), null, null)), null);
    }

    private static Table table(int rows, int columns) {
        var cells = new ArrayList<Cell>();
        for (int column = 0; column <= columns; column++) {
            cells.add(new Cell(0, column, 1, 1, true, false, "Header " + column, List.of()));
        }
        for (int row = 1; row <= rows; row++) {
            for (int column = 0; column <= columns; column++) {
                cells.add(new Cell(row, column, 1, 1, false, column == 0, row + "." + column, List.of()));
            }
        }
        return new Table(rows + 1, columns + 1, cells);
    }

    private JdbcDocumentChunkRepository.ArtifactReader reader(String hash, long size) {
        return new JdbcDocumentChunkRepository.ArtifactReader(tenant, document, generation, UUID.randomUUID(),
                UUID.randomUUID(), "extracted/test/document.json", hash, size, "Tài liệu", "application/json",
                Instant.parse("2026-09-09T00:00:00Z"));
    }
}
