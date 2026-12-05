package io.memoryos.api.search;

import io.memoryos.api.security.CurrentActor;
import io.memoryos.iam.IdentityContext;
import io.memoryos.api.search.contract.DocumentSpreadsheetResponse;
import io.memoryos.api.search.contract.SearchDocumentResponse;
import io.memoryos.api.search.contract.SearchPageResponse;
import io.memoryos.api.search.contract.SearchPassageLinesResponse;
import io.memoryos.api.search.contract.SearchPassageSentencesRequest;
import io.memoryos.api.search.contract.SearchPassageSentencesResponse;
import io.memoryos.retrieval.reading.DocumentOriginalService;
import io.memoryos.retrieval.query.SearchRequest;
import io.memoryos.retrieval.DocumentSearchService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/search")
@Tag(name = "Search")
@SecurityRequirement(name = "browserSession")
@SecurityRequirement(name = "bearerAuth")
class SearchController {
    private final DocumentSearchService service;
    private final DocumentOriginalService originals;
    SearchController(DocumentSearchService service, DocumentOriginalService originals) {
        this.service = service;
        this.originals = originals;
    }

    @GetMapping(value = "/documents/{documentId}/original", produces = MediaType.APPLICATION_OCTET_STREAM_VALUE)
    @Operation(operationId = "readSearchDocumentOriginal", summary = "Read the stored original of a search result, of any media type, to show the file as it looks")
    @ApiResponse(responseCode = "200", description = "Original bytes, under the object's declared media type",
            content = @Content(mediaType = MediaType.APPLICATION_OCTET_STREAM_VALUE,
                    schema = @Schema(type = "string", format = "binary")))
    @ApiResponse(responseCode = "206", description = "Requested byte range of the original",
            content = @Content(mediaType = MediaType.APPLICATION_OCTET_STREAM_VALUE,
                    schema = @Schema(type = "string", format = "binary")))
    @ApiResponse(responseCode = "416", description = "Requested byte range starts beyond the original",
            content = @Content)
    void original(@CurrentActor IdentityContext identity,
            @PathVariable UUID documentId, @RequestParam UUID generation,
            @Parameter(description = "One byte range, for example bytes=0-1048575")
            @RequestHeader(value = HttpHeaders.RANGE, required = false) @Nullable String range,
            HttpServletResponse response) throws IOException {
        DocumentOriginalResponses.write(range, response,
                requested -> originals.searchOriginal(identity.actorId(), documentId, generation, requested));
    }

    @GetMapping("/documents/{documentId}/spreadsheet")
    @Operation(operationId = "readSearchDocumentSpreadsheet", summary = "Read the workbook original of a search result as CSV text per sheet")
    @ApiResponse(responseCode = "200", description = "Sheets in workbook order", useReturnTypeSchema = true)
    ResponseEntity<DocumentSpreadsheetResponse> spreadsheet(
            @CurrentActor IdentityContext identity,
            @PathVariable UUID documentId, @RequestParam UUID generation) {
        return ResponseEntity.ok()
                .body(DocumentSpreadsheetResponse.from(originals.searchWorkbook(identity.actorId(), documentId, generation)));
    }

    @GetMapping("/documents/{documentId}/passages/{ordinal}/lines")
    @Operation(operationId = "readSearchPassageLines",
            summary = "Read the text lines the OCR located in one passage of a search result, to mark the line that holds the question")
    SearchPassageLinesResponse passageLines(@CurrentActor IdentityContext identity, @PathVariable UUID documentId,
            @PathVariable int ordinal, @RequestParam UUID generation) {
        return SearchPassageLinesResponse.from(service.passageLines(identity.actorId(), documentId, generation, ordinal));
    }

    @PostMapping("/documents/{documentId}/passages/{ordinal}/sentences")
    @Operation(operationId = "readSearchPassageSentences",
            summary = "Read the sentences of one passage of a search result closest in meaning to the question, to mark them in a passage matched by meaning")
    SearchPassageSentencesResponse passageSentences(@CurrentActor IdentityContext identity, @PathVariable UUID documentId,
            @PathVariable int ordinal, @RequestBody SearchPassageSentencesRequest request) {
        return SearchPassageSentencesResponse.from(
                service.passageSentences(identity.actorId(), documentId, request.generation(), ordinal, request.query()));
    }

    @PostMapping
    @Operation(operationId = "searchDocuments", summary = "Search current documents with keyword and semantic retrieval")
    SearchPageResponse search(@CurrentActor IdentityContext identity,
            @RequestBody SearchRequest request) {
        return SearchPageResponse.from(service.search(identity.actorId(), request));
    }

    @GetMapping("/documents/{documentId}")
    @Operation(operationId = "getSearchDocument", summary = "Read current document passages around a search result")
    SearchDocumentResponse document(@CurrentActor IdentityContext identity, @PathVariable UUID documentId,
            @Parameter(description = "The generation a search result named; without one, the current generation, as a "
                    + "link that carries only the document opens it")
            @RequestParam(required = false) @Nullable UUID generation,
            @RequestParam(defaultValue = "0") int from) {
        var actor = identity.actorId();
        return SearchDocumentResponse.from(generation == null
                ? service.currentDocument(actor, documentId, from)
                : service.document(actor, documentId, generation, from));
    }
}
