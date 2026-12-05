package io.memoryos.chat.grounding;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;

/**
 * #1006: the {@code [n]} marks of an answer, in order, found as the browser finds them ({@code remarkCitations}): in
 * prose, not inside a fenced code block, an inline code span or the text of a link. The browser compares the numbers
 * it found with these and uses no evidence for an answer where they differ, so a rule the two read differently costs
 * a highlight, never a wrong one.
 */
public final class CitationOccurrences {
    private static final Pattern MARK = Pattern.compile("\\[(\\d{1,5})]");
    private static final Pattern FENCE = Pattern.compile("^ {0,3}(`{3,}|~{3,})");

    /** One mark: its place among all the answer's marks, the number written, and where it ends in the answer. */
    public record Occurrence(int index, int citationId, int start, int end) {}

    private CitationOccurrences() {}

    public static List<Occurrence> of(String answer) {
        var found = new ArrayList<Occurrence>();
        String fence = null;
        int offset = 0;
        for (String line : answer.split("\n", -1)) {
            var opening = FENCE.matcher(line);
            if (fence != null) {
                if (opening.find() && opening.group(1).charAt(0) == fence.charAt(0)
                        && opening.group(1).length() >= fence.length() && line.strip().equals(opening.group(1)))
                    fence = null;
            } else if (opening.find()) {
                fence = opening.group(1);
            } else {
                prose(line, offset, found);
            }
            offset += line.length() + 1;
        }
        return List.copyOf(found);
    }

    private static void prose(String line, int offset, List<Occurrence> found) {
        var code = codeSpans(line);
        var matcher = MARK.matcher(line);
        while (matcher.find()) {
            int at = matcher.start();
            if (code.stream().anyMatch(span -> at >= span[0] && at < span[1])) continue;
            // "[1](url)" is a link whose text is 1, not a mark.
            if (matcher.end() < line.length() && line.charAt(matcher.end()) == '(') continue;
            int id;
            try { id = Integer.parseInt(matcher.group(1)); }
            catch (NumberFormatException overflow) { continue; }
            if (id < 1) continue;
            found.add(new Occurrence(found.size(), id, offset + at, offset + matcher.end()));
        }
    }

    /** The inline code spans of a line: a run of backticks up to the next run of the same length. */
    private static List<int[]> codeSpans(String line) {
        var spans = new ArrayList<int[]>();
        int at = 0;
        while (at < line.length()) {
            if (line.charAt(at) != '`') { at++; continue; }
            int run = at;
            while (run < line.length() && line.charAt(run) == '`') run++;
            String ticks = line.substring(at, run);
            int close = line.indexOf(ticks, run);
            while (close >= 0 && close + ticks.length() < line.length() && line.charAt(close + ticks.length()) == '`')
                close = line.indexOf(ticks, close + ticks.length() + 1);
            if (close < 0) { at = run; continue; }
            spans.add(new int[] {at, close + ticks.length()});
            at = close + ticks.length();
        }
        return spans;
    }
}
