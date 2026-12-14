package io.memoryos.ingestion.extraction;

import io.memoryos.document.ExtractedDocument.Block;
import io.memoryos.document.ExtractedDocument.Cell;
import io.memoryos.document.ExtractedDocument.Kind;
import io.memoryos.document.ExtractedDocument.Table;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * A native Word or PowerPoint chart's cached series, which Docling reads without a model into the picture's
 * {@code meta.tabular_chart.chart_data} (msword_backend.py, mspowerpoint_backend.py at 498c1b6), become a table at the
 * picture's index and locations, so its numbers are chunked and cited like any table. A document spends one budget on
 * all its charts, all or nothing a chart, so a huge chart cannot carry the document past the artifact, text or cell
 * bounds; a chart past it, or one whose table publish would refuse, stays the empty picture it was.
 */
final class DoclingCharts {
    /** Why a chart's data stays out of the document. */
    enum Unread { OVER_BUDGET, MALFORMED }

    /** A picture block and its chart data, as Docling wrote them. */
    record Chart(int block, Table data) {}

    /** The blocks with the charts that fit as tables, and the indexes of those tables. */
    record Applied(List<Block> blocks, Set<Integer> tables) {}

    static final int MAX_CELLS = 10_000;
    static final int MAX_DATA_ROWS = 1_000;
    /** The characters of every value with its row and column labels, as a labelled table row renders them. */
    static final int MAX_LABELLED_CHARACTERS = 300_000;
    private static final Logger LOG = LoggerFactory.getLogger(DoclingCharts.class);

    private DoclingCharts() {}

    static Applied apply(List<Block> blocks, List<Chart> charts) {
        if (charts.isEmpty()) return new Applied(blocks, Set.of());
        var result = new ArrayList<>(blocks);
        var tables = new HashSet<Integer>();
        long cells = 0;
        long rows = 0;
        long characters = 0;
        for (var chart : charts) {
            var cost = cost(chart.data());
            if (cost == null) {
                unread(Unread.MALFORMED);
                continue;
            }
            if (cells + cost[0] > MAX_CELLS || rows + cost[1] > MAX_DATA_ROWS
                    || characters + cost[2] > MAX_LABELLED_CHARACTERS) {
                unread(Unread.OVER_BUDGET);
                continue;
            }
            cells += cost[0];
            rows += cost[1];
            characters += cost[2];
            var picture = result.get(chart.block());
            result.set(chart.block(), new Block(picture.index(), Kind.TABLE, "", null, picture.locations(),
                    chart.data(), null, picture.image()));
            tables.add(chart.block());
        }
        return new Applied(List.copyOf(result), Set.copyOf(tables));
    }

    /**
     * The cells, data rows and labelled characters of a well-formed chart table: a header row of series names, one
     * cell a row and column inside the declared size, and some value. Null for a table publish or the chunker would
     * refuse or read as nothing.
     */
    private static long @Nullable [] cost(Table table) {
        Integer rowCount = table.rowCount();
        Integer columnCount = table.columnCount();
        if (rowCount == null || columnCount == null || rowCount < 2 || columnCount < 1 || table.cells().isEmpty()
                || table.cells().size() > (long) rowCount * columnCount) return null;
        var seen = new HashSet<Long>();
        Map<Integer, String> columnHeaders = new HashMap<>();
        Map<Integer, String> rowLabels = new HashMap<>();
        boolean value = false;
        for (Cell cell : table.cells()) {
            if (cell.row() < 0 || cell.row() >= rowCount || cell.column() < 0 || cell.column() >= columnCount
                    || cell.rowSpan() != 1 || cell.columnSpan() != 1
                    || !seen.add((long) cell.row() * columnCount + cell.column())) return null;
            if (cell.columnHeader()) columnHeaders.put(cell.column(), cell.text().strip());
            else if (cell.rowHeader()) rowLabels.put(cell.row(), cell.text().strip());
            else if (!cell.text().isBlank()) value = true;
        }
        if (columnHeaders.isEmpty() || !value) return null;
        long characters = 0;
        var dataRows = new HashSet<Integer>();
        for (Cell cell : table.cells()) {
            if (cell.columnHeader()) continue;
            dataRows.add(cell.row());
            // The chunker labels only a cell with a value; a sparse chart's blanks render nothing.
            if (cell.text().isBlank()) continue;
            characters += cell.text().strip().length() + columnHeaders.getOrDefault(cell.column(), "").length()
                    + (cell.rowHeader() ? 0 : rowLabels.getOrDefault(cell.row(), "").length());
        }
        return new long[] {table.cells().size(), dataRows.size(), characters};
    }

    private static void unread(Unread reason) {
        LOG.atInfo().addKeyValue("event", "docling.chart.unread").addKeyValue("reason", reason.name())
                .log("A native chart's data is left out; the chart stays a picture");
    }
}
