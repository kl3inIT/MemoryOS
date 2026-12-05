package io.memoryos.api.chat;

import io.memoryos.api.chat.contract.ChatCitedDocumentResponse;
import io.memoryos.api.security.CurrentActor;
import io.memoryos.api.search.DocumentOriginalResponses;
import io.memoryos.api.search.contract.DocumentSpreadsheetResponse;
import io.memoryos.iam.IdentityContext;
import io.memoryos.retrieval.reading.CitedPassage;
import io.memoryos.retrieval.reading.DocumentOriginalService;
import io.memoryos.retrieval.DocumentSearchService;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Opens organization document passages cited in a conversation; needs Tenant membership and document eligibility, not Search authority. */
@RestController
@RequestMapping(value = "/api/chat/documents", produces = MediaType.APPLICATION_JSON_VALUE)
@Tag(name = "Chat")
@ApiResponse(responseCode = "400", description = "Invalid passage window")
@ApiResponse(responseCode = "403", description = "Tenant membership or CSRF requirement not met")
@ApiResponse(responseCode = "404", description = "Document generation not readable")
@ApiResponse(responseCode = "401", description = "Authentication required", content = @Content)
@SecurityRequirement(name = "browserSession")
@SecurityRequirement(name = "bearerAuth")
class ChatDocumentController {
    private final DocumentSearchService documents;
    private final DocumentOriginalService originals;

    ChatDocumentController(DocumentSearchService documents, DocumentOriginalService originals) {
        this.documents = documents;
        this.originals = originals;
    }

    @GetMapping(value = "/{documentId}/original", produces = MediaType.APPLICATION_OCTET_STREAM_VALUE)
    @Operation(operationId = "readChatDocumentOriginal", summary = "Read the stored original of a cited document, of any media type, to show the file as it looks")
    @ApiResponse(responseCode = "200", description = "Original bytes, under the object's declared media type", content = @Content(mediaType = MediaType.APPLICATION_OCTET_STREAM_VALUE, schema = @Schema(type = "string", format = "binary")))
    @ApiResponse(responseCode = "206", description = "Requested byte range of the original", content = @Content(mediaType = MediaType.APPLICATION_OCTET_STREAM_VALUE, schema = @Schema(type = "string", format = "binary")))
    @ApiResponse(responseCode = "416", description = "Requested byte range starts beyond the original", content = @Content)
    void original(@CurrentActor IdentityContext identity,
            @PathVariable UUID documentId, @RequestParam UUID generation,
            @Parameter(description = "One byte range, for example bytes=0-1048575")
            @RequestHeader(value = HttpHeaders.RANGE, required = false) @Nullable String range,
            HttpServletResponse response) throws IOException {
        DocumentOriginalResponses.write(range, response,
                requested -> originals.citationOriginal(identity.actorId(), documentId, generation, requested));
    }

    @GetMapping("/{documentId}/spreadsheet")
    @Operation(operationId = "readChatDocumentSpreadsheet", summary = "Read the workbook original of a cited document as CSV text per sheet")
    @ApiResponse(responseCode = "200", description = "Sheets in workbook order", useReturnTypeSchema = true)
    ResponseEntity<DocumentSpreadsheetResponse> spreadsheet(@CurrentActor IdentityContext identity,
            @PathVariable UUID documentId, @RequestParam UUID generation) {
        return ResponseEntity.ok()
                .body(DocumentSpreadsheetResponse.from(originals.citationWorkbook(identity.actorId(), documentId, generation)));
    }

    @GetMapping("/{documentId}")
    @Operation(operationId = "readChatDocumentPassages", summary = "Read current document passages around a Chat citation, "
            + "and whether the cited passage still holds the cited text")
    @ApiResponse(responseCode = "200", description = "Authorized passages of the current generation", useReturnTypeSchema = true)
    ResponseEntity<ChatCitedDocumentResponse> passages(@CurrentActor IdentityContext identity,
            @PathVariable UUID documentId,
            @Parameter(description = "The generation the citation was saved with; another one being served is reported, not refused")
            @RequestParam UUID generation, @RequestParam(defaultValue = "0") int from,
            @Parameter(description = "The cited passage's ordinal, 0 to 9999")
            @RequestParam(required = false) @Nullable Integer ordinal,
            @Parameter(description = "The SHA-256 of the cited passage's body saved with the citation, 64 lowercase hex characters")
            @RequestParam(required = false) @Nullable String fingerprint) {
        return ResponseEntity.ok().body(ChatCitedDocumentResponse.from(documents.citation(identity.actorId(), documentId,
                generation, from, CitedPassage.of(ordinal, fingerprint))));
    }
}
