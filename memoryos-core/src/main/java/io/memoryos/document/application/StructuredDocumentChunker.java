package io.memoryos.document.application;

import io.memoryos.document.DocumentChunk;
import io.memoryos.document.DocumentContentException;
import io.memoryos.document.ExtractedDocument;
import io.memoryos.document.ExtractedDocument.Block;
import io.memoryos.document.ExtractedDocument.Cell;
import io.memoryos.document.ExtractedDocument.Kind;
import io.memoryos.document.ExtractedDocument.Line;
import io.memoryos.document.ExtractedDocument.Table;
import io.memoryos.shared.Sha256;
import io.memoryos.shared.Tokenizers;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.stream.Collectors;
import org.jspecify.annotations.Nullable;
import org.springframework.ai.tokenizer.TokenCountEstimator;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;

/** Preserves structural boundaries and table labels before applying token limits. */
@Component
public final class StructuredDocumentChunker {
    public static final int MAX_TOKENS = 768;
    /** A table whose rows fit together under this bound is one chunk (Docling HybridChunker keeps a table whole). */
    static final int WHOLE_TABLE_TOKENS = MAX_TOKENS;
    /** Consecutive rows of a larger table share a chunk up to this bound, as Docling and Onyx pack them. */
    static final int ROW_GROUP_TOKENS = MAX_TOKENS;
    private static final int MAX_CHUNKS = 10_000;
    private final ObjectMapper mapper;
    private final TokenCountEstimator tokens = Tokenizers.cl100k();

    public StructuredDocumentChunker(ObjectMapper mapper) {
        this.mapper = mapper;
    }

    public List<DocumentChunk> chunk(String title, String canonicalJson) {
        ExtractedDocument document = ExtractionArtifactReader.read(mapper, canonicalJson);
        var result = new ArrayList<DocumentChunk>();
        var headings = new ArrayList<String>();
        // Adjacent text blocks share one chunk up to the token bound; reports with thousands of
        // one-line paragraphs would otherwise exhaust MAX_CHUNKS. Headings and tables flush the
        // buffer so a merged chunk never crosses a section boundary.
        var pending = new StringBuilder();
        var pendingProvenance = mapper.createArrayNode();
        // The blocks whose location the pending passage cites, and so whose located lines it carries.
        var pendingBlocks = new ArrayList<Integer>();
        Map<Integer, List<Line>> lines = document.lines().stream()
                .collect(Collectors.groupingBy(Line::block, TreeMap::new, Collectors.toList()));
        // Chat citations cap provenance at 8192 chars; keep the leading locations and drop the tail.
        int pendingProvenanceChars = 0;
        int pendingIndex = -1;
        for (Block block : document.blocks()) {
            int blockIndex = block.index();
            Kind kind = block.kind();
            String text = block.text().strip();
            if ((kind == Kind.HEADING || kind == Kind.TABLE) && !pending.isEmpty()) {
                append(result, pending.toString(), prefix(title, headings), headings, pendingIndex,
                        mergedProvenance(pendingProvenance), linesJson(pendingBlocks, lines), 0);
                pending.setLength(0);
                pendingProvenance.removeAll();
                pendingBlocks.clear();
                pendingProvenanceChars = 0;
            }
            if (kind == Kind.HEADING) {
                int level = Math.clamp(block.headingLevel() == null ? 1 : block.headingLevel(), 1, 8);
                while (headings.size() >= level) headings.removeLast();
                if (!text.isEmpty()) headings.add(text);
            }
            String prefix = prefix(title, headings);
            JsonNode location = provenance(block);
            String provenance = mapper.writeValueAsString(location);
            if (kind == Kind.TABLE && block.table() != null) {
                // A sheet names its own addressed rows; labelled tables sit under the heading trail.
                String sheet = block.sheetName() == null ? text : block.sheetName();
                String tablePrefix = block.table().hasColumnHeaders() || sheet.isBlank()
                        ? prefix : prefix(title, List.of(sheet));
                appendTable(result, block.table(), tablePrefix, headings, blockIndex, provenance, workbook(block), 0);
            } else if (kind == Kind.HEADING) {
                if (!text.isEmpty()) {
                    append(result, text, prefix, headings, blockIndex, provenance,
                            linesJson(List.of(blockIndex), lines), 0);
                }
            } else if (kind != Kind.IMAGE && !text.isEmpty()) {
                if (pending.isEmpty()) {
                    pendingIndex = blockIndex;
                } else if (tokens.estimate(prefix + pending + "\n\n" + text) > MAX_TOKENS) {
                    append(result, pending.toString(), prefix, headings, pendingIndex,
                            mergedProvenance(pendingProvenance), linesJson(pendingBlocks, lines), 0);
                    pending.setLength(0);
                    pendingProvenance.removeAll();
                    pendingBlocks.clear();
                    pendingProvenanceChars = 0;
                    pendingIndex = blockIndex;
                }
                if (!pending.isEmpty()) pending.append("\n\n");
                pending.append(text);
                if (pendingProvenanceChars < 6000) {
                    pendingProvenance.add(location);
                    pendingBlocks.add(blockIndex);
                    pendingProvenanceChars += provenance.length() + 1;
                }
            }
        }
        if (!pending.isEmpty()) {
            append(result, pending.toString(), prefix(title, headings), headings, pendingIndex,
                    mergedProvenance(pendingProvenance), linesJson(pendingBlocks, lines), 0);
        }
        if (result.isEmpty()) throw new DocumentContentException("SEARCH_INDEX_NO_TEXT", "artifact has no searchable text");
        return List.copyOf(result);
    }

    /** No location is `null`, one location is that object, and several are an array of them. */
    private JsonNode provenance(Block block) {
        var locations = block.locations();
        if (locations.isEmpty()) return mapper.nullNode();
        if (locations.size() == 1) return mapper.valueToTree(locations.getFirst());
        return mapper.valueToTree(locations);
    }

    /**
     * The located lines of the cited blocks, in block order, as {@code {page_no, text, bbox}}; null when they have
     * none. Lines past {@link DocumentChunk#MAX_LINES_JSON} are left out, the leading ones kept, as provenance does.
     */
    private @Nullable String linesJson(List<Integer> blocks, Map<Integer, List<Line>> lines) {
        var array = mapper.createArrayNode();
        int characters = 2;
        for (int block : blocks) {
            for (Line line : lines.getOrDefault(block, List.of())) {
                var node = mapper.createObjectNode();
                node.put("page_no", line.pageNo());
                node.put("text", line.text());
                node.set("bbox", mapper.valueToTree(line.bbox()));
                int size = mapper.writeValueAsString(node).length() + 1;
                if (characters + size > DocumentChunk.MAX_LINES_JSON) return array.isEmpty() ? null : mapper.writeValueAsString(array);
                array.add(node);
                characters += size;
            }
        }
        return array.isEmpty() ? null : mapper.writeValueAsString(array);
    }

    /** One block keeps its original provenance shape; merged blocks report every source location. */
    private String mergedProvenance(ArrayNode provenance) {
        if (provenance.size() == 1) return mapper.writeValueAsString(provenance.get(0));
        return mapper.writeValueAsString(provenance);
    }

    /**
     * One table branch for every provider. A table with explicit column headers reads as labelled
     * values under its row headers; any other table reads by cell address. Never guess that the
     * first row is a header.
     */
    private void appendTable(List<DocumentChunk> result, Table table, String prefix,
            List<String> headings, int blockIndex, String provenance, boolean workbook, int depth) {
        var rows = new TableRows(result, prefix, headings, blockIndex, provenance, workbook);
        if (table.hasColumnHeaders()) appendLabelledTable(rows, table);
        else appendAddressedTable(rows, table, prefix, headings, blockIndex, provenance, depth);
        rows.flush();
    }

    private void appendAddressedTable(TableRows rows, Table table, String prefix,
            List<String> headings, int blockIndex, String provenance, int depth) {
        if (depth > 100 || table.cells().size() > 200000) throw new DocumentContentException("SEARCH_INDEX_CONTENT_LIMIT", "table exceeds bounds");
        var cellsByRow = new TreeMap<Integer, TreeMap<Integer, Cell>>();
        for (var cell : table.cells()) {
            int row = cell.row(), column = cell.column();
            if (row < 0 || row >= 1048576 || column < 0 || column >= 16384)
                throw new DocumentContentException("SEARCH_INDEX_ARTIFACT_INVALID", "invalid cell coordinates");
            if (cellsByRow.computeIfAbsent(row, ignored -> new TreeMap<>()).put(column, cell) != null)
                throw new DocumentContentException("SEARCH_INDEX_ARTIFACT_INVALID", "duplicate cell coordinates");
        }
        for (var row : cellsByRow.entrySet()) {
            var values = new ArrayList<String>();
            for (var entry : row.getValue().entrySet()) {
                var cell = entry.getValue();
                String address = columnName(entry.getKey()) + (row.getKey() + 1);
                var value = new StringBuilder(cell.text());
                // Google Docs table cells contain nested blocks, not spreadsheet values.
                for (var block : cell.blocks()) {
                    if (block.table() != null) {
                        // The rows before a nested table keep their place ahead of its chunks.
                        rows.flush();
                        appendTable(rows.result, block.table(), prefix, headings, blockIndex,
                                mapper.writeValueAsString(provenance(block)), false, depth + 1);
                    } else {
                        if (!value.isEmpty()) value.append('\n');
                        value.append(block.text());
                    }
                }
                if (value.toString().isBlank()) continue;
                values.add("[" + address + "] " + value);
            }
            rows.add("", values, row.getKey());
        }
    }

    private static String columnName(int column) {
        var value = new StringBuilder();
        for (int position = column + 1; position > 0; position = (position - 1) / 26)
            value.append((char) ('A' + (position - 1) % 26));
        return value.reverse().toString();
    }

    private String prefix(String title, List<String> headings) {
        String value = "Title: " + title.strip() + (headings.isEmpty() ? "" : "\nSection: " + String.join(" > ", headings));
        // Reserve most of each passage for actual content; truncate on code point boundaries.
        while (tokens.estimate(value) > 192) value = value.substring(0, value.offsetByCodePoints(0,
                Math.max(1, value.codePointCount(0, value.length()) * 3 / 4)));
        return value + "\n";
    }

    private void appendLabelledTable(TableRows rows, Table table) {
        var cells = new ArrayList<>(table.cells());
        if (cells.size() > 100_000) throw new DocumentContentException("SEARCH_INDEX_CONTENT_LIMIT", "table exceeds cell limit");
        cells.sort(Comparator.comparingInt(Cell::row).thenComparingInt(Cell::column));
        var headers = new TreeMap<Integer, List<String>>();
        int expandedCells = 0;
        for (Cell cell : cells) {
            if (!cell.columnHeader()) continue;
            int start = cell.column();
            long end = (long) start + cell.columnSpan();
            if (start < 0 || end <= start || end - start > 2048) throw new DocumentContentException("SEARCH_INDEX_ARTIFACT_INVALID", "invalid table span");
            expandedCells += (int) (end - start);
            if (expandedCells > 100_000) throw new DocumentContentException("SEARCH_INDEX_CONTENT_LIMIT", "expanded table exceeds cell limit");
            // A blank header cell adds nothing to a stacked label; a column with none reads "Column N".
            if (cell.text().isBlank()) continue;
            for (int column = start; column < end; column++) {
                headers.computeIfAbsent(column, _ -> new ArrayList<>()).add(cell.text());
            }
        }
        var cellsByRow = new TreeMap<Integer, List<Cell>>();
        for (Cell cell : cells) {
            if (cell.columnHeader()) continue;
            int start = cell.row();
            long end = (long) start + cell.rowSpan();
            if (start < 0 || end <= start || end - start > 2048) throw new DocumentContentException("SEARCH_INDEX_ARTIFACT_INVALID", "invalid table row span");
            expandedCells += (int) (end - start);
            if (expandedCells > 100_000) throw new DocumentContentException("SEARCH_INDEX_CONTENT_LIMIT", "expanded table exceeds cell limit");
            for (int row = start; row < end; row++) cellsByRow.computeIfAbsent(row, _ -> new ArrayList<>()).add(cell);
        }
        for (var entry : cellsByRow.entrySet()) {
            // Each value repeats its column label, so a row reads alone wherever its chunk starts.
            String rowHeader = entry.getValue().stream().filter(Cell::rowHeader)
                    .map(Cell::text).reduce((a, b) -> a + " / " + b).orElse("");
            var values = new ArrayList<String>();
            for (Cell cell : entry.getValue()) {
                // As in addressed mode, an empty cell has no value to label.
                if (cell.text().isBlank()) continue;
                int column = cell.column();
                String label = String.join(" / ", headers.getOrDefault(column, List.of("Column " + (column + 1))));
                values.add(label + ": " + cell.text());
            }
            rows.add(rowHeader.isBlank() ? "" : "Row: " + rowHeader + "\n", values, entry.getKey());
        }
    }

    /**
     * A workbook's rows stay one per chunk: the reader marks a cited sheet row by its number, and a chunk names one.
     * A workbook block names its sheet, or its location does.
     */
    private static boolean workbook(Block block) {
        return block.sheetName() != null || block.locations().stream().anyMatch(location -> location.sheetIndex() != null);
    }

    /**
     * The rows of one table on their way into chunks. A table that fits {@link #WHOLE_TABLE_TOKENS} is one chunk;
     * a larger one packs consecutive whole rows up to {@link #ROW_GROUP_TOKENS}, so a figure keeps the rows around
     * it. Every row keeps its own location: one row is {@code {source, tableRow}} as before, several are an array of
     * them. A row too wide for a chunk of its own splits between cells, each part under its {@code Row:} line.
     */
    private final class TableRows {
        private final List<DocumentChunk> result;
        private final String prefix;
        private final List<String> headings;
        private final int blockIndex;
        private final String provenance;
        private final boolean workbook;
        private final List<String> texts = new ArrayList<>();
        private final List<Integer> numbers = new ArrayList<>();
        private final List<String> headers = new ArrayList<>();
        private final List<List<String>> values = new ArrayList<>();
        private int part;

        TableRows(List<DocumentChunk> result, String prefix, List<String> headings, int blockIndex,
                String provenance, boolean workbook) {
            this.result = result;
            this.prefix = prefix;
            this.headings = headings;
            this.blockIndex = blockIndex;
            this.provenance = provenance;
            this.workbook = workbook;
        }

        void add(String header, List<String> rowValues, int row) {
            if (rowValues.isEmpty()) return;
            texts.add(header + String.join("\n", rowValues));
            headers.add(header);
            values.add(rowValues);
            numbers.add(row);
        }

        /** Writes the rows added since the last flush. */
        void flush() {
            if (texts.isEmpty()) return;
            if (!workbook && texts.size() > 1 && tokens.estimate(prefix + String.join("\n\n", texts)) <= WHOLE_TABLE_TOKENS) {
                write(0, texts.size());
            } else {
                int from = 0;
                for (int row = 0; row < texts.size(); row++) {
                    boolean fits = !workbook && row > from && tokens.estimate(
                            prefix + String.join("\n\n", texts.subList(from, row + 1))) <= ROW_GROUP_TOKENS;
                    if (fits) continue;
                    if (row > from) write(from, row);
                    from = row;
                }
                write(from, texts.size());
            }
            texts.clear();
            numbers.clear();
            headers.clear();
            values.clear();
        }

        private void write(int from, int to) {
            if (to - from == 1) {
                writeRow(from);
                return;
            }
            var locations = mapper.createArrayNode();
            int characters = 2;
            for (int row = from; row < to; row++) {
                String location = tableLocation(provenance, numbers.get(row));
                // Chat citations cap provenance at 8192 chars; keep the leading rows, as merged text blocks do.
                if (characters + location.length() + 1 > 6000) break;
                locations.add(mapper.readTree(location));
                characters += location.length() + 1;
            }
            part = append(result, String.join("\n\n", texts.subList(from, to)), prefix, headings, blockIndex,
                    mapper.writeValueAsString(locations), part);
        }

        /** One row alone; a row wider than a chunk splits only between cells, each part under its Row line. */
        private void writeRow(int row) {
            String rowPrefix = prefix + headers.get(row);
            String location = tableLocation(provenance, numbers.get(row));
            var text = new StringBuilder();
            for (String value : values.get(row)) {
                part = appendCell(result, text, value, rowPrefix, headings, blockIndex, location, part);
            }
            if (!text.isEmpty()) part = append(result, text.toString(), rowPrefix, headings, blockIndex, location, part);
        }
    }

    private int appendCell(List<DocumentChunk> result, StringBuilder row, String value, String prefix,
            List<String> headings, int blockIndex, String provenance, int part) {
        if (!row.isEmpty() && tokens.estimate(prefix + row + "\n" + value) > MAX_TOKENS) {
            part = append(result, row.toString(), prefix, headings, blockIndex, provenance, part);
            row.setLength(0);
        }
        if (!row.isEmpty()) row.append('\n');
        row.append(value);
        return part;
    }

    private String tableLocation(String provenance, int row) {
        var location = mapper.createObjectNode();
        location.set("source", mapper.readTree(provenance));
        location.put("tableRow", row);
        return mapper.writeValueAsString(location);
    }

    private int append(List<DocumentChunk> result, String text, String prefix, List<String> headings,
            int blockIndex, String provenance, int part) {
        return append(result, text, prefix, headings, blockIndex, provenance, null, part);
    }

    /** @param lines the cited blocks' located lines; every part of a split block carries all of them */
    private int append(List<DocumentChunk> result, String text, String prefix, List<String> headings,
            int blockIndex, String provenance, @Nullable String lines, int part) {
        int offset = 0;
        // Very large row headers must obey the same bound as section context.
        if (tokens.estimate(prefix) > 256) prefix = prefix("", List.of(prefix));
        while (offset < text.length()) {
            while (offset < text.length() && Character.isWhitespace(text.codePointAt(offset))) {
                offset += Character.charCount(text.codePointAt(offset));
            }
            if (offset == text.length()) break;
            // Tokenize a bounded lookahead, never the entire shrinking remainder of a large block.
            int windowEnd = Math.min(text.length(), offset + MAX_TOKENS * 12);
            if (windowEnd < text.length() && Character.isHighSurrogate(text.charAt(windowEnd - 1))) windowEnd--;
            String window = text.substring(offset, windowEnd);
            int end = boundedEnd(prefix, window);
            String passage = prefix + window.substring(0, end).strip();
            if (result.size() >= MAX_CHUNKS) throw new DocumentContentException("SEARCH_INDEX_CONTENT_LIMIT", "document exceeds chunk limit");
            result.add(new DocumentChunk(result.size(), passage, headings, blockIndex, part++, provenance,
                    Sha256.hex(passage), tokens.estimate(passage), lines));
            offset += end;
        }
        return part;
    }

    private int boundedEnd(String prefix, String text) {
        if (tokens.estimate(prefix + text) <= MAX_TOKENS) return text.length();
        int low = 1;
        int high = text.codePointCount(0, text.length());
        while (low < high) {
            int mid = (low + high + 1) / 2;
            int end = text.offsetByCodePoints(0, mid);
            if (tokens.estimate(prefix + text.substring(0, end)) <= MAX_TOKENS) low = mid;
            else high = mid - 1;
        }
        int end = text.offsetByCodePoints(0, low);
        int boundary = Math.max(text.lastIndexOf('\n', end - 1), text.lastIndexOf(' ', end - 1));
        if (boundary > end / 2) end = boundary;
        if (tokens.estimate(prefix + text.substring(0, end)) > MAX_TOKENS) throw new DocumentContentException("SEARCH_INDEX_ARTIFACT_INVALID", "unbounded chunk");
        return end;
    }
}
