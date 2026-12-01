package io.memoryos.chat.grounding;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.memoryos.chat.grounding.CitationEvidenceCases.Grade;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;

/**
 * The labelled set is consistent with the code that reads it: every mark it labels is an occurrence the check finds,
 * every support text is a segment of the source it names, and the labels given as a model's reply decide to the
 * labelled outcome. This checks the labels and the decision rules, not the quality of any model.
 */
class CitationEvidenceCasesTest {
    private final List<CitationEvidenceCases.Case> tuned = CitationEvidenceCases.load();
    private final List<CitationEvidenceCases.Case> cases = Stream.of(tuned.stream(),
            CitationEvidenceCases.load("held-out").stream(), CitationEvidenceCases.load("held-out-2").stream())
            .flatMap(set -> set).toList();

    @Test
    void everyLabelledMarkIsAnOccurrenceInOrder() {
        for (var labelled : cases) {
            var found = CitationOccurrences.of(labelled.answer()).stream().map(CitationOccurrences.Occurrence::citationId).toList();
            assertEquals(labelled.gold().stream().map(CitationEvidenceCases.Gold::citationId).toList(), found, labelled.id());
        }
    }

    @Test
    void everySupportTextIsASegmentOfItsSource() {
        for (var labelled : cases) {
            for (var gold : labelled.gold()) {
                var segments = labelled.sources().stream()
                        .filter(source -> gold.source() == null || gold.expect().equals("SEVERAL") || source.citationId() == gold.source())
                        .flatMap(source -> source.passages().stream())
                        .flatMap(passage -> CitationSegments.of(passage.body()).stream())
                        .map(segment -> CitationEvidenceCases.normalized(segment.text())).collect(Collectors.toSet());
                var all = labelled.sources().stream().flatMap(source -> source.passages().stream())
                        .flatMap(passage -> CitationSegments.of(passage.body()).stream())
                        .map(segment -> CitationEvidenceCases.normalized(segment.text())).collect(Collectors.toSet());
                for (var alternative : gold.support())
                    for (var text : alternative)
                        assertTrue(all.contains(text) && (alternative == gold.support().getFirst() ? segments.contains(text) : true),
                                labelled.id() + ": not a segment: " + text);
                for (var text : gold.acceptable()) assertTrue(all.contains(text), labelled.id() + ": not a segment: " + text);
                if (gold.expect().equals("SUPPORTED") || gold.expect().equals("MOVED"))
                    assertTrue(!gold.support().isEmpty() && gold.source() != null, labelled.id());
                if (gold.expect().equals("MOVED")) assertTrue(gold.source() != gold.citationId(), labelled.id());
            }
        }
    }

    @Test
    void theLabelsAsAReplyDecideToTheLabelledOutcomeAndGradeAsTheSupport() {
        for (var labelled : cases) {
            var prompt = labelled.prompt();
            var decisions = CitationEvidence.decide(prompt, CitationEvidenceCases.oracleReply(labelled, prompt));
            for (int index = 0; index < labelled.gold().size(); index++) {
                var gold = labelled.gold().get(index);
                var decision = decisions.get(index);
                assertEquals(gold.expect(), decision.outcome().name(), labelled.id() + " occurrence " + index);
                if (gold.expect().equals("MOVED")) assertEquals(gold.source(), decision.sourceCitationId(), labelled.id());
                var grade = CitationEvidenceCases.grade(gold, labelled.highlighted(decision));
                assertEquals(Set.of("SUPPORTED", "MOVED").contains(gold.expect()) ? Grade.ONLY_SUPPORT : Grade.NO_HIGHLIGHT,
                        grade, labelled.id() + " occurrence " + index);
            }
        }
    }

    @Test
    void theSetCoversEveryCategoryTheIssueAsksFor() {
        var categories = tuned.stream().flatMap(labelled -> labelled.categories().stream()).collect(Collectors.toSet());
        for (String wanted : List.of("cover-page", "near-identical-rows", "wrong-year-or-amount", "negation",
                "several-sources", "mark-position", "scan", "no-evidence", "injection", "comment-1", "comment-2",
                "comment-3", "comment-4", "comment-5", "comment-6", "comment-7", "comment-8"))
            assertTrue(categories.contains(wanted), wanted);
        var formats = tuned.stream().flatMap(labelled -> labelled.formats().values().stream()).collect(Collectors.toSet());
        assertTrue(formats.containsAll(Set.of("pdf", "scan", "docx", "xlsx", "markdown", "text")), formats.toString());
    }
}
