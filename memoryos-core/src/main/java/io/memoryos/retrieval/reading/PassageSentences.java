package io.memoryos.retrieval.reading;

import io.memoryos.retrieval.SearchUnavailableException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.function.Function;

/**
 * The sentences of a passage closest in meaning to the question, for a passage that holds none of the question's
 * words: the reader marks them lightly instead of filling the whole passage. A sentence counts when the cosine
 * similarity of its embedding to the question's is at least {@link #MINIMUM_SIMILARITY}; at most
 * {@link #MOST_SENTENCES} are kept, the closest first, and answered in reading order.
 */
public final class PassageSentences {
    /** Cosine similarity a sentence needs to be marked; above the index's semantic floor (0.44), as one sentence says less than its passage. */
    public static final double MINIMUM_SIMILARITY = 0.5;
    /** How many sentences are marked at most. */
    public static final int MOST_SENTENCES = 2;
    /** How many sentences of one passage are embedded at most, so one request costs a bounded embedding call. */
    static final int MAX_SENTENCES = 24;
    /** A sentence shorter than this many characters says too little to be marked by meaning. */
    static final int MIN_SENTENCE = 12;
    /** A sentence longer than this is cut before embedding. */
    static final int MAX_SENTENCE = 1000;

    /** One sentence of the passage body, as offsets into it: {@code body.substring(start, end)} is {@code text}. */
    public record Sentence(int start, int end, String text) { }

    private PassageSentences() { }

    /** The sentences of {@code body}: ended by . ! ? … or ; before a space, or by a line break; blank ones dropped. */
    static List<Sentence> split(String body) {
        var sentences = new ArrayList<Sentence>();
        int start = 0;
        for (int index = 0; index <= body.length() && sentences.size() < MAX_SENTENCES; index++) {
            boolean end = index == body.length() || body.charAt(index) == '\n'
                    || (".!?…;".indexOf(body.charAt(index)) >= 0
                        && (index + 1 == body.length() || Character.isWhitespace(body.charAt(index + 1))));
            if (!end) continue;
            int to = index < body.length() && body.charAt(index) != '\n' ? index + 1 : index;
            add(sentences, body, start, to);
            start = index + 1;
        }
        return sentences;
    }

    private static void add(List<Sentence> sentences, String body, int from, int to) {
        while (from < to && Character.isWhitespace(body.charAt(from))) from++;
        while (to > from && Character.isWhitespace(body.charAt(to - 1))) to--;
        if (to - from < MIN_SENTENCE) return;
        sentences.add(new Sentence(from, to, body.substring(from, to)));
    }

    /**
     * The sentences of {@code body} at least {@link #MINIMUM_SIMILARITY} close to the question, given the cosine
     * similarity of each sentence text (cut to {@link #MAX_SENTENCE}) to it; nothing is embedded for a passage
     * without a sentence.
     */
    public static List<Sentence> closest(String body, Function<List<String>, List<Double>> similarities) {
        var sentences = split(body);
        if (sentences.isEmpty()) return List.of();
        var scores = similarities.apply(sentences.stream()
                .map(sentence -> sentence.text().length() > MAX_SENTENCE ? sentence.text().substring(0, MAX_SENTENCE) : sentence.text())
                .toList());
        if (scores.size() != sentences.size()) throw new SearchUnavailableException();
        var kept = new ArrayList<Integer>();
        for (int index = 0; index < sentences.size(); index++) {
            if (scores.get(index) >= MINIMUM_SIMILARITY) kept.add(index);
        }
        return kept.stream().sorted(Comparator.comparingDouble((Integer index) -> scores.get(index)).reversed())
                .limit(MOST_SENTENCES).sorted().map(sentences::get).toList();
    }

    /** Cosine similarity of two vectors of one model; zero for a zero vector. */
    public static double cosine(float[] a, float[] b) {
        if (a.length != b.length) throw new SearchUnavailableException();
        double dot = 0, left = 0, right = 0;
        for (int index = 0; index < a.length; index++) {
            dot += (double) a[index] * b[index];
            left += (double) a[index] * a[index];
            right += (double) b[index] * b[index];
        }
        return left == 0 || right == 0 ? 0 : dot / Math.sqrt(left * right);
    }
}
