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
import java.util.regex.Pattern;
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
    public static final int MAX_TOKENS = DocumentChunk.MAX_TOKENS;
    private static final int MAX_CHUNKS = 10_000;
    /** Heading levels run 1 to 8, so a trail of bare headings glued forward stops at eight. */
    private static final int MAX_HEADINGS = 8;
    /** Any run of whitespace, Unicode's included (no-break and ideographic spaces, line and paragraph separators). */
    private static final Pattern WHITESPACE = Pattern.compile("\\s+", Pattern.UNICODE_CHARACTER_CLASS);
    private final ObjectMapper mapper;
    private final TokenCountEstimator tokens = Tokenizers.cl100k();

    public StructuredDocumentChunker(ObjectMapper mapper) {
        this.mapper = mapper;
    }

    public List<DocumentChunk> chunk(String title, String canonicalJson) {
        ExtractedDocument document = ExtractionArtifactReader.read(mapper, canonicalJson);
        var result = new ArrayList<DocumentChunk>();
        // A heading is not a chunk of its own: it is the trail every later chunk carries in its
        // Section: line, each entry with its level. A heading no chunk has followed yet is glued
        // forward, so the next heading of its level becomes its child rather than taking its place.
        var headings = new ArrayList<String>();
        var levels = new ArrayList<Integer>();
        int bareLevel = 0;
        int chunksAtBareHeading = 0;
        // Adjacent text blocks share one chunk up to the token bound; reports with thousands of
        // one-line paragraphs would otherwise exhaust MAX_CHUNKS. Headings and tables flush the
        // buffer so a merged chunk never crosses a section boundary.
        var pending = new StringBuilder();
        // A heading also opens the text of the passage it heads, as LightRAG's HeadingGlue and Haystack's
        // keep_headers do: the buffer starts with the headings no body has followed yet, each once, in
        // document order, and only a body or a table writes them. Continuations do not repeat them.
        boolean pendingBody = false;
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
            if ((kind == Kind.HEADING || kind == Kind.TABLE) && pendingBody) {
                append(result, pending.toString(), prefix(title, headings), headings, pendingIndex,
                        mergedProvenance(pendingProvenance), linesJson(pendingBlocks, lines), 0);
                pending.setLength(0);
                pendingProvenance.removeAll();
                pendingBlocks.clear();
                pendingProvenanceChars = 0;
                pendingBody = false;
            }
            JsonNode location = provenance(block);
            String provenance = mapper.writeValueAsString(location);
            if (kind == Kind.HEADING) {
                int level = Math.clamp(block.headingLevel() == null ? 1 : block.headingLevel(), 1, 8);
                // Docling reads every PDF section header at level 1, so "III. …" and its "1. …" are
                // siblings; gluing keeps the bare one. A shallower heading still closes it.
                boolean glue = level == bareLevel && result.size() == chunksAtBareHeading;
                while (!levels.isEmpty() && (glue ? headings.size() >= MAX_HEADINGS : levels.getLast() >= level)) {
                    headings.removeLast();
                    levels.removeLast();
                }
                bareLevel = 0;
                if (!text.isEmpty()) {
                    headings.add(text);
                    levels.add(level);
                    bareLevel = level;
                    chunksAtBareHeading = result.size();
                    if (pending.isEmpty()) pendingIndex = blockIndex;
                    else pending.append("\n\n");
                    pending.append(text);
                    if (pendingProvenanceChars < 6000) {
                        // A heading without a location adds none, so its passage keeps its body's shape.
                        if (!location.isNull()) pendingProvenance.add(location);
                        pendingBlocks.add(blockIndex);
                        pendingProvenanceChars += provenance.length() + 1;
                    }
                }
            }
            String prefix = prefix(title, headings);
            if (kind == Kind.TABLE && block.table() != null) {
                // A sheet names its own addressed rows; labelled tables sit under the heading trail.
                String sheet = block.sheetName() == null ? text : block.sheetName();
                String tablePrefix = block.table().hasColumnHeaders() || sheet.isBlank()
                        ? prefix : prefix(title, List.of(sheet));
                var blocks = new ArrayList<>(pendingBlocks);
                blocks.add(blockIndex);
                var lead = pending.isEmpty() ? null
                        : new Lead(pending.toString(), pendingProvenance.deepCopy(), linesJson(blocks, lines));
                // Rows of a table on a page are cited by the table's box, so one row per passage buys no precision;
                // they are read together. A workbook or document row keeps its own passage: its row is its citation.
                var table = new TableContext(tablePrefix, headings, blockIndex, provenance,
                        block.locations().stream().anyMatch(at -> at.pageNo() != null),
                        linesJson(List.of(blockIndex), lines), lead);
                appendTable(result, block.table(), table, 0);
                // A table without a passage leaves its headings to the next one.
                if (lead != null && lead.taken) {
                    pending.setLength(0);
                    pendingProvenance.removeAll();
                    pendingBlocks.clear();
                    pendingProvenanceChars = 0;
                }
            } else if (kind != Kind.HEADING && kind != Kind.IMAGE && !text.isEmpty()) {
                if (pending.isEmpty()) {
                    pendingIndex = blockIndex;
                } else if (pendingBody && tokens.estimate(prefix + pending + "\n\n" + text) > MAX_TOKENS) {
                    append(result, pending.toString(), prefix, headings, pendingIndex,
                            mergedProvenance(pendingProvenance), linesJson(pendingBlocks, lines), 0);
                    pending.setLength(0);
                    pendingProvenance.removeAll();
                    pendingBlocks.clear();
                    pendingProvenanceChars = 0;
                    pendingIndex = blockIndex;
                }
                // Headings with a body too long to share a passage open its first part; append splits the rest.
                if (!pending.isEmpty()) pending.append("\n\n");
                pending.append(text);
                pendingBody = true;
                if (pendingProvenanceChars < 6000) {
                    pendingProvenance.add(location);
                    pendingBlocks.add(blockIndex);
                    pendingProvenanceChars += provenance.length() + 1;
                }
            }
        }
        // Headings with nothing after them close the document as a passage of their own, as Haystack's
        // MarkdownHeaderSplitter keeps trailing headers; a document of headings alone is that passage.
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
        if (provenance.isEmpty()) return mapper.writeValueAsString(mapper.nullNode());
        if (provenance.size() == 1) return mapper.writeValueAsString(provenance.get(0));
        return mapper.writeValueAsString(provenance);
    }

    /**
     * What every passage of one table shares: its header, heading trail, block and provenance. {@code grouped}
     * reads consecutive rows into one passage up to the token bound, for a table on a page; {@code lines} are the
     * OCR lines located in the table, which every passage of it carries, as every part of a split block does;
     * {@code lead} the headings the table's first passage opens with, or null.
     */
    private record TableContext(String prefix, List<String> headings, int blockIndex, String provenance,
            boolean grouped, @Nullable String lines, @Nullable Lead lead) {
        TableContext nested(String provenance) {
            return new TableContext(prefix, headings, blockIndex, provenance, grouped, lines, lead);
        }

        /** What the next passage opens with: the lead and a blank line until a passage of the table has taken it. */
        String opening() {
            return lead == null || lead.taken ? "" : lead.text + "\n\n";
        }
    }

    /**
     * Headings no body has followed, which open a table's first passage: their text, their locations, and the lines
     * of the headings and the table, which that passage carries in place of the table's alone.
     */
    private static final class Lead {
        private final String text;
        private final ArrayNode locations;
        private final @Nullable String lines;
        private boolean taken;

        private Lead(String text, ArrayNode locations, @Nullable String lines) {
            this.text = text;
            this.locations = locations;
            this.lines = lines;
        }
    }

    /** Consecutive rows read as one passage, and the first and last of them. */
    private static final class RowGroup {
        private final StringBuilder text = new StringBuilder();
        private int first = -1;
        private int last = -1;
    }

    /**
     * One table branch for every provider. A table with explicit column headers reads as labelled
     * values under its row headers; any other table reads by cell address. Never guess that the
     * first row is a header.
     */
    private void appendTable(List<DocumentChunk> result, Table table, TableContext context, int depth) {
        if (table.hasColumnHeaders()) appendLabelledTable(result, table, context);
        else appendAddressedTable(result, table, context, depth);
    }

    private void appendAddressedTable(List<DocumentChunk> result, Table table, TableContext context, int depth) {
        if (depth > 100 || table.cells().size() > 200000) throw new DocumentContentException("SEARCH_INDEX_CONTENT_LIMIT", "table exceeds bounds");
        var rows = new TreeMap<Integer, TreeMap<Integer, Cell>>();
        for (var cell : table.cells()) {
            int row = cell.row(), column = cell.column();
            if (row < 0 || row >= 1048576 || column < 0 || column >= 16384)
                throw new DocumentContentException("SEARCH_INDEX_ARTIFACT_INVALID", "invalid cell coordinates");
            if (rows.computeIfAbsent(row, ignored -> new TreeMap<>()).put(column, cell) != null)
                throw new DocumentContentException("SEARCH_INDEX_ARTIFACT_INVALID", "duplicate cell coordinates");
        }
        int part = 0;
        var group = new RowGroup();
        for (var row : rows.entrySet()) {
            var values = new ArrayList<String>();
            for (var entry : row.getValue().entrySet()) {
                var cell = entry.getValue();
                String address = columnName(entry.getKey()) + (row.getKey() + 1);
                var value = new StringBuilder(cell.text());
                // Google Docs table cells contain nested blocks, not spreadsheet values.
                for (var block : cell.blocks()) {
                    if (block.table() != null) {
                        part = flush(result, context, group, part);
                        appendTable(result, block.table(), context.nested(mapper.writeValueAsString(provenance(block))), depth + 1);
                    } else {
                        if (!value.isEmpty()) value.append('\n');
                        value.append(block.text());
                    }
                }
                if (value.toString().isBlank()) continue;
                values.add("[" + address + "] " + value);
            }
            part = appendRow(result, context, group, row.getKey(), "", values, part);
        }
        flush(result, context, group, part);
    }

    private static String columnName(int column) {
        var value = new StringBuilder();
        for (int position = column + 1; position > 0; position = (position - 1) / 26)
            value.append((char) ('A' + (position - 1) % 26));
        return value.reverse().toString();
    }

    /**
     * The header: a {@code Title:} line and, under headings, a {@code Section:} line, each one line, so that
     * {@link DocumentChunk#body} removes all of it. A title or heading of several lines is read on one, its whitespace
     * runs collapsed to a space as LightRAG's {@code _clean_heading_text} does (#997).
     */
    private String prefix(String title, List<String> headings) {
        String value = "Title: " + oneLine(title) + (headings.isEmpty() ? ""
                : "\nSection: " + headings.stream().map(StructuredDocumentChunker::oneLine).collect(Collectors.joining(" > ")));
        // Reserve most of each passage for actual content; truncate on code point boundaries.
        while (tokens.estimate(value) > 192) value = value.substring(0, value.offsetByCodePoints(0,
                Math.max(1, value.codePointCount(0, value.length()) * 3 / 4)));
        // A cut inside "Section: " would leave a line body() reads as text; the title line alone stays.
        int lineBreak = value.indexOf('\n');
        if (lineBreak >= 0 && !value.startsWith("Section: ", lineBreak + 1)) value = value.substring(0, lineBreak);
        return value + "\n";
    }

    private static String oneLine(String text) {
        return WHITESPACE.matcher(text).replaceAll(" ").strip();
    }

    private void appendLabelledTable(List<DocumentChunk> result, Table table, TableContext context) {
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
        var rows = new TreeMap<Integer, List<Cell>>();
        for (Cell cell : cells) {
            if (cell.columnHeader()) continue;
            int start = cell.row();
            long end = (long) start + cell.rowSpan();
            if (start < 0 || end <= start || end - start > 2048) throw new DocumentContentException("SEARCH_INDEX_ARTIFACT_INVALID", "invalid table row span");
            expandedCells += (int) (end - start);
            if (expandedCells > 100_000) throw new DocumentContentException("SEARCH_INDEX_CONTENT_LIMIT", "expanded table exceeds cell limit");
            for (int row = start; row < end; row++) rows.computeIfAbsent(row, _ -> new ArrayList<>()).add(cell);
        }
        int part = 0;
        var group = new RowGroup();
        for (var entry : rows.entrySet()) {
            // Each value repeats its column label; wide rows split only between cells.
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
            part = appendRow(result, context, group, entry.getKey(), rowHeader, values, part);
        }
        flush(result, context, group, part);
    }

    /**
     * One row's values. A grouped table adds the row to the passage being read, its row header as a {@code Row:}
     * line of its own; a row too large for one passage, or a row of a table that is not grouped, is its own
     * passage, split between cells, with the row header in the header of every part.
     */
    private int appendRow(List<DocumentChunk> result, TableContext context, RowGroup group, int row,
            String rowHeader, List<String> values, int part) {
        if (values.isEmpty()) return part;
        if (context.grouped()) {
            String text = (rowHeader.isBlank() ? "" : "Row: " + rowHeader + "\n") + String.join("\n", values);
            // The table's first passage also holds the headings it opens with.
            String opening = context.opening();
            if (tokens.estimate(context.prefix() + opening + text) <= MAX_TOKENS) {
                if (!group.text.isEmpty()
                        && tokens.estimate(context.prefix() + opening + group.text + "\n\n" + text) > MAX_TOKENS) {
                    part = flush(result, context, group, part);
                }
                if (!group.text.isEmpty()) group.text.append("\n\n");
                if (group.first < 0) group.first = row;
                group.text.append(text);
                group.last = row;
                return part;
            }
            part = flush(result, context, group, part);
        }
        String rowPrefix = context.prefix() + (rowHeader.isBlank() ? "" : "Row: " + rowHeader + "\n");
        String location = tableLocation(context.provenance(), row, row);
        var text = new StringBuilder();
        for (String value : values) {
            part = appendCell(result, text, value, rowPrefix, context, location, part);
        }
        if (!text.isEmpty()) part = passage(result, context, text.toString(), rowPrefix, location, part);
        return part;
    }

    /** Writes the rows read so far as one passage, which cites the first and the last of them. */
    private int flush(List<DocumentChunk> result, TableContext context, RowGroup group, int part) {
        if (group.text.isEmpty()) return part;
        part = passage(result, context, group.text.toString(), context.prefix(),
                tableLocation(context.provenance(), group.first, group.last), part);
        group.text.setLength(0);
        group.first = -1;
        group.last = -1;
        return part;
    }

    private int appendCell(List<DocumentChunk> result, StringBuilder row, String value, String prefix,
            TableContext context, String provenance, int part) {
        if (!row.isEmpty() && tokens.estimate(prefix + context.opening() + row + "\n" + value) > MAX_TOKENS) {
            part = passage(result, context, row.toString(), prefix, provenance, part);
            row.setLength(0);
        }
        if (!row.isEmpty()) row.append('\n');
        row.append(value);
        return part;
    }

    /**
     * Writes one passage of a table. The first opens with the lead's headings and cites their locations before the
     * table's, and carries their lines with the table's; a lead longer than a passage splits as any text does.
     */
    private int passage(List<DocumentChunk> result, TableContext context, String text, String prefix,
            String location, int part) {
        var lead = context.lead();
        if (lead == null || lead.taken) {
            return append(result, text, prefix, context.headings(), context.blockIndex(), location, context.lines(), part);
        }
        lead.taken = true;
        String cited = location;
        if (!lead.locations.isEmpty()) {
            var locations = lead.locations.deepCopy();
            locations.add(mapper.readTree(location));
            cited = mapper.writeValueAsString(locations);
        }
        return append(result, lead.text + "\n\n" + text, prefix, context.headings(), context.blockIndex(), cited,
                lead.lines, part);
    }

    /** A table passage wraps the table's location with the first row it reads, and its last when that differs. */
    private String tableLocation(String provenance, int first, int last) {
        var location = mapper.createObjectNode();
        location.set("source", mapper.readTree(provenance));
        location.put("tableRow", first);
        if (last > first) location.put("tableRowEnd", last);
        return mapper.writeValueAsString(location);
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
