package io.memoryos.chat.grounding;

import io.memoryos.chat.grounding.CitationEvidence.Decision;
import io.memoryos.chat.grounding.CitationEvidence.Outcome;
import io.memoryos.shared.Sha256;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The labelled synthetic cases of #1006 ({@code citation-evidence/cases.json}) and how an occurrence's highlight is
 * graded against them. A highlight is the set of segments drawn; today's is the whole passage search matched, the
 * check's the segments it decided. Grades are the categories of the issue's browser baseline: only the support, the
 * support with too much around it, only part of it, text that does not support the statement, or no highlight.
 */
public final class CitationEvidenceCases {
    public enum Grade { ONLY_SUPPORT, TOO_MUCH, PART, UNSUPPORTED, NO_HIGHLIGHT }

    public record Gold(int citationId, String expect, Integer source, List<Set<String>> support, Set<String> acceptable, String note) {}

    public record Case(String id, List<String> categories, String answer, List<CitationEvidence.Source> sources,
                Map<Integer, Integer> matching, Map<Integer, String> formats, List<Gold> gold) {
        /** The prompt the check would send for this answer. */
        public CitationEvidence.Prompt prompt() {
            return CitationEvidence.prompt(answer, sources).orElseThrow();
        }

        /** Every segment text of the passage search matched in {@code citationId}: what is highlighted today. */
        public Set<String> today(int citationId) {
            var source = sources.stream().filter(candidate -> candidate.citationId() == citationId).findFirst().orElseThrow();
            int ordinal = matching.get(citationId);
            return source.passages().stream().filter(passage -> passage.ordinal() == ordinal)
                    .flatMap(passage -> CitationSegments.of(passage.body()).stream())
                    .map(segment -> normalized(segment.text())).collect(Collectors.toSet());
        }

        /** The segment texts a decision highlights, taken from the passage by its offsets. */
        public Set<String> highlighted(Decision decision) {
            if (decision.outcome() != Outcome.SUPPORTED && decision.outcome() != Outcome.MOVED) return Set.of();
            var source = sources.stream().filter(candidate -> candidate.citationId() == decision.sourceCitationId())
                    .findFirst().orElseThrow();
            return decision.segments().stream().map(evidence -> normalized(source.passages().stream()
                    .filter(passage -> passage.ordinal() == evidence.ordinal()).findFirst().orElseThrow()
                    .body().substring(evidence.start(), evidence.end()))).collect(Collectors.toSet());
        }
    }

    private CitationEvidenceCases() {}

    static List<Case> load() {
        return load("cases");
    }

    public static List<Case> load(String set) {
        try (InputStream in = CitationEvidenceCases.class.getResourceAsStream("/citation-evidence/" + set + ".json")) {
            if (in == null) throw new IllegalArgumentException("Unknown citation case set: " + set);
            var root = JsonMapper.shared().readTree(in);
            var cases = new ArrayList<Case>();
            for (var node : root.get("cases")) cases.add(read(node));
            return cases;
        } catch (IOException failure) {
            throw new UncheckedIOException(failure);
        }
    }

    private static Case read(JsonNode node) {
        var sources = new ArrayList<CitationEvidence.Source>();
        var matching = new LinkedHashMap<Integer, Integer>();
        var formats = new LinkedHashMap<Integer, String>();
        for (var source : node.get("sources")) {
            int id = source.get("citationId").asInt();
            var passages = new ArrayList<CitationEvidence.Passage>();
            for (var passage : source.get("passages")) {
                String body = passage.get("body").asString();
                String section = passage.get("section").asString();
                passages.add(new CitationEvidence.Passage(passage.get("ordinal").asInt(), Sha256.hex(body),
                        section.isBlank() ? null : section, body));
            }
            sources.add(new CitationEvidence.Source(id, source.get("title").asString(), passages));
            matching.put(id, source.get("matchingOrdinal").asInt());
            formats.put(id, source.get("format").asString());
        }
        var gold = new ArrayList<Gold>();
        for (var occurrence : node.get("occurrences")) {
            var support = new ArrayList<Set<String>>();
            for (var alternative : occurrence.get("support")) {
                var set = new HashSet<String>();
                for (var text : alternative) set.add(normalized(text.asString()));
                support.add(set);
            }
            var acceptable = new HashSet<String>();
            if (occurrence.has("acceptable")) for (var text : occurrence.get("acceptable")) acceptable.add(normalized(text.asString()));
            gold.add(new Gold(occurrence.get("citationId").asInt(), occurrence.get("expect").asString(),
                    occurrence.has("source") ? occurrence.get("source").asInt() : null, support, acceptable,
                    occurrence.has("note") ? occurrence.get("note").asString() : ""));
        }
        var categories = new ArrayList<String>();
        for (var category : node.get("categories")) categories.add(category.asString());
        return new Case(node.get("id").asString(), categories, node.get("answer").asString(), sources, matching, formats, gold);
    }

    /** What {@code highlighted} is, for an occurrence labelled {@code gold}. */
    public static Grade grade(Gold gold, Set<String> highlighted) {
        if (highlighted.isEmpty()) return Grade.NO_HIGHLIGHT;
        var support = gold.support().stream().flatMap(Set::stream).collect(Collectors.toSet());
        boolean overlaps = highlighted.stream().anyMatch(support::contains);
        return switch (gold.expect()) {
            case "NONE" -> Grade.UNSUPPORTED;
            case "SEVERAL" -> support.containsAll(highlighted) ? Grade.PART : Grade.UNSUPPORTED;
            default -> {
                boolean whole = gold.support().stream().anyMatch(highlighted::containsAll);
                var allowed = new HashSet<>(support);
                allowed.addAll(gold.acceptable());
                if (whole) yield allowed.containsAll(highlighted) ? Grade.ONLY_SUPPORT : Grade.TOO_MUCH;
                yield overlaps ? Grade.PART : Grade.UNSUPPORTED;
            }
        };
    }

    /** A reply that names, for each asked occurrence, the segments of its first gold support: the labels as a model. */
    static String oracleReply(Case labelled, CitationEvidence.Prompt prompt) {
        var reply = new StringBuilder("{");
        var tags = new LinkedHashMap<Integer, String>();
        prompt.asked().forEach((tag, occurrence) -> tags.put(occurrence.index(), tag));
        for (int index = 0; index < labelled.gold().size(); index++) {
            var gold = labelled.gold().get(index);
            String tag = tags.get(index);
            if (tag == null) continue;
            var ids = new ArrayList<String>();
            if (!gold.expect().equals("NONE") && !gold.support().isEmpty()) {
                var wanted = gold.support().getFirst();
                for (var item : prompt.items().values())
                    if (wanted.contains(normalized(item.segment().text()))
                            && (gold.source() == null || gold.source() == item.citationId()
                                || gold.expect().equals("SEVERAL"))
                            && ids.stream().noneMatch(id -> normalized(prompt.items().get(id).segment().text())
                                    .equals(normalized(item.segment().text()))))
                        ids.add(item.id());
            }
            if (reply.length() > 1) reply.append(", ");
            reply.append('"').append(tag).append("\": [")
                    .append(ids.stream().map(id -> '"' + id + '"').collect(Collectors.joining(", "))).append(']');
        }
        return reply.append('}').toString();
    }

    static String normalized(String text) {
        return text.toLowerCase(Locale.ROOT).replaceAll("\\s+", " ").strip();
    }
}
