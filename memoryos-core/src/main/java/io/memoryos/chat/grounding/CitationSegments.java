package io.memoryos.chat.grounding;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;

/**
 * #1006: a passage body cut into the pieces a citation can be supported by, each with its exact offsets into the body,
 * so the check names them by id and code, not the model, takes their text. A table row as the chunker writes it (an
 * optional {@code Row:} line and {@code Label: value} lines, rows apart by a blank line) is one {@link Kind#ROW}; any
 * other block is cut into {@link Kind#SENTENCE}s, ended by {@code . ! ? … ;} before whitespace or by a line break. A
 * period after a short number at the start of a sentence ({@code 1.}, {@code Điều 2.}) numbers it rather than ending it.
 */
public final class CitationSegments {
    /** A labelled cell line of a table row, as {@code StructuredDocumentChunker} writes it. */
    private static final Pattern LABELLED = Pattern.compile("^[^:\\n]{1,120}: \\S.*$");
    /** A number of at most three digits that may number a list item, an article or a clause. */
    private static final Pattern ORDINAL = Pattern.compile("\\d{1,3}");

    public enum Kind { SENTENCE, ROW }

    /** {@code body.substring(start, end)} is {@code text}. */
    public record Segment(int start, int end, String text, Kind kind) {}

    private CitationSegments() {}

    public static List<Segment> of(String body) {
        var segments = new ArrayList<Segment>();
        int index = 0;
        while (index < body.length()) {
            int blank = blankLine(body, index);
            int end = blank < 0 ? body.length() : blank;
            block(body, index, end, segments);
            index = blank < 0 ? body.length() : skipBlank(body, blank);
        }
        return List.copyOf(segments);
    }

    /** The start of the next blank line at or after {@code from}, or -1. */
    private static int blankLine(String body, int from) {
        for (int at = body.indexOf('\n', from); at >= 0; at = body.indexOf('\n', at + 1)) {
            int next = at + 1;
            while (next < body.length() && body.charAt(next) != '\n' && Character.isWhitespace(body.charAt(next))) next++;
            if (next < body.length() && body.charAt(next) == '\n') return at;
        }
        return -1;
    }

    private static int skipBlank(String body, int at) {
        while (at < body.length() && Character.isWhitespace(body.charAt(at))) at++;
        return at;
    }

    private static void block(String body, int from, int to, List<Segment> segments) {
        var lines = body.substring(from, to).lines().map(String::strip).filter(line -> !line.isEmpty()).toList();
        if (lines.isEmpty()) return;
        boolean row = lines.stream().allMatch(line -> line.startsWith("Row: ") || LABELLED.matcher(line).matches())
                && lines.stream().anyMatch(line -> !line.startsWith("Row: "));
        if (row) {
            add(body, from, to, Kind.ROW, segments);
            return;
        }
        int start = from;
        for (int at = from; at <= to; at++) {
            boolean end = at == to || body.charAt(at) == '\n';
            if (!end && ".!?…;".indexOf(body.charAt(at)) >= 0
                    && (at + 1 == to || Character.isWhitespace(body.charAt(at + 1)))
                    && !numbering(body, start, at)) {
                add(body, start, at + 1, Kind.SENTENCE, segments);
                start = at + 1;
                continue;
            }
            if (end) {
                add(body, start, at, Kind.SENTENCE, segments);
                start = at + 1;
            }
        }
    }

    /** Whether the period at {@code at} follows a short number that is the first or second word of its sentence. */
    private static boolean numbering(String body, int start, int at) {
        if (body.charAt(at) != '.') return false;
        var words = body.substring(start, at).strip().split("\\s+");
        return words.length <= 2 && ORDINAL.matcher(words[words.length - 1]).matches();
    }

    private static void add(String body, int from, int to, Kind kind, List<Segment> segments) {
        while (from < to && Character.isWhitespace(body.charAt(from))) from++;
        while (to > from && Character.isWhitespace(body.charAt(to - 1))) to--;
        if (to <= from) return;
        String text = body.substring(from, to);
        if (text.codePoints().noneMatch(Character::isLetterOrDigit)) return;
        segments.add(new Segment(from, to, text, kind));
    }
}
