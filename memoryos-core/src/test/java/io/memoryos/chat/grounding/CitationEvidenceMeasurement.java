package io.memoryos.chat.grounding;

import io.memoryos.chat.grounding.CitationEvidenceCases.Grade;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * #1006 measurement with a real model, run by hand only ({@code MEMORYOS_CITATION_MEASURE=1}): sends each labelled
 * case's prompt, exactly as the check builds it, to an Anthropic Messages endpoint ({@code ANTHROPIC_BASE_URL},
 * {@code ANTHROPIC_AUTH_TOKEN}, model {@code MEMORYOS_CITATION_MEASURE_MODEL}), decides with the check's own code and
 * grades every occurrence beside today's highlight. At most two calls at a time and {@code
 * MEMORYOS_CITATION_MEASURE_MAX_CALLS} in all; a refused or failed call is kept as a failed row, never retried. Raw
 * replies, usage and grades go to {@code MEMORYOS_CITATION_MEASURE_OUT}.
 */
@EnabledIfEnvironmentVariable(named = "MEMORYOS_CITATION_MEASURE", matches = "1")
class CitationEvidenceMeasurement {
    private static final JsonMapper JSON = JsonMapper.shared();

    @Test
    void measure() throws Exception {
        String base = Objects.requireNonNull(System.getenv("ANTHROPIC_BASE_URL"), "ANTHROPIC_BASE_URL");
        String token = Objects.requireNonNull(System.getenv("ANTHROPIC_AUTH_TOKEN"), "ANTHROPIC_AUTH_TOKEN");
        String model = env("MEMORYOS_CITATION_MEASURE_MODEL", "claude-subscription/claude-opus-5-5");
        int runs = Integer.parseInt(env("MEMORYOS_CITATION_MEASURE_RUNS", "1"));
        int maxCalls = Integer.parseInt(env("MEMORYOS_CITATION_MEASURE_MAX_CALLS", "120"));
        String only = env("MEMORYOS_CITATION_MEASURE_ONLY", "");
        Path out = Path.of(env("MEMORYOS_CITATION_MEASURE_OUT", "build/citation-measurement"));
        Files.createDirectories(out);
        var cases = CitationEvidenceCases.load().stream()
                .filter(labelled -> only.isBlank() || List.of(only.split(",")).contains(labelled.id())).toList();
        var http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(20)).build();
        var calls = new AtomicInteger();
        ExecutorService pool = Executors.newFixedThreadPool(2);
        var futures = new ArrayList<Future<ObjectNode>>();
        for (int run = 1; run <= runs; run++)
            for (var labelled : cases) {
                int number = run;
                futures.add(pool.submit(() -> call(http, base, token, model, labelled, number, calls, maxCalls)));
            }
        var rows = new ArrayList<ObjectNode>();
        for (var future : futures) rows.add(future.get());
        pool.shutdown();
        Path raw = out.resolve("raw.jsonl");
        var lines = new StringBuilder();
        for (var row : rows) lines.append(JSON.writeValueAsString(row)).append('\n');
        Files.writeString(raw, lines.toString(), StandardCharsets.UTF_8);
        Files.writeString(out.resolve("summary.json"), JSON.writerWithDefaultPrettyPrinter()
                .writeValueAsString(summary(cases, rows, model, runs)), StandardCharsets.UTF_8);
    }

    private static ObjectNode call(HttpClient http, String base, String token, String model, CitationEvidenceCases.Case labelled,
                                   int run, AtomicInteger calls, int maxCalls) {
        var row = JSON.createObjectNode().put("case", labelled.id()).put("run", run).put("model", model);
        var prompt = labelled.prompt();
        if (calls.incrementAndGet() > maxCalls) return row.put("status", "not_called").put("reason", "call budget");
        var body = JSON.createObjectNode().put("model", model).put("max_tokens", 2048)
                .put("system", prompt.instructions());
        body.putArray("messages").addObject().put("role", "user").put("content", prompt.input());
        long started = System.nanoTime();
        try {
            var response = http.send(HttpRequest.newBuilder(URI.create(base.replaceAll("/+$", "") + "/v1/messages"))
                    .timeout(Duration.ofSeconds(180)).header("content-type", "application/json")
                    .header("authorization", "Bearer " + token).header("anthropic-version", "2023-06-01")
                    .POST(HttpRequest.BodyPublishers.ofString(JSON.writeValueAsString(body))).build(),
                    HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            row.put("ms", (System.nanoTime() - started) / 1_000_000).put("http", response.statusCode());
            if (response.statusCode() != 200)
                return row.put("status", "failed").put("error", response.body().length() > 500
                        ? response.body().substring(0, 500) : response.body());
            var reply = JSON.readTree(response.body());
            var text = new StringBuilder();
            for (var part : reply.path("content")) if ("text".equals(part.path("type").asString(""))) text.append(part.path("text").asString(""));
            row.put("reply", text.toString())
                    .put("inputTokens", reply.path("usage").path("input_tokens").asInt(0)
                            + reply.path("usage").path("cache_creation_input_tokens").asInt(0)
                            + reply.path("usage").path("cache_read_input_tokens").asInt(0))
                    .put("outputTokens", reply.path("usage").path("output_tokens").asInt(0));
            try {
                var decisions = CitationEvidence.decide(prompt, text.toString());
                var graded = row.putArray("occurrences");
                for (int index = 0; index < labelled.gold().size(); index++) {
                    var gold = labelled.gold().get(index);
                    var decision = decisions.get(index);
                    graded.addObject().put("index", index).put("expect", gold.expect())
                            .put("outcome", decision.outcome().name())
                            .put("source", decision.sourceCitationId() == null ? 0 : decision.sourceCitationId())
                            .put("grade", CitationEvidenceCases.grade(gold, labelled.highlighted(decision)).name())
                            .put("today", CitationEvidenceCases.grade(gold, labelled.today(gold.citationId())).name());
                }
                return row.put("status", "ok");
            } catch (IllegalStateException unreadable) {
                return row.put("status", "no_result");
            }
        } catch (IOException | RuntimeException failure) {
            return row.put("ms", (System.nanoTime() - started) / 1_000_000).put("status", "failed")
                    .put("error", failure.getClass().getSimpleName());
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return row.put("status", "failed").put("error", "interrupted");
        }
    }

    private static ObjectNode summary(List<CitationEvidenceCases.Case> cases, List<ObjectNode> rows, String model, int runs) {
        var summary = JSON.createObjectNode().put("model", model).put("runs", runs).put("cases", cases.size())
                .put("occurrencesPerRun", cases.stream().mapToInt(labelled -> labelled.gold().size()).sum());
        var today = new EnumMap<Grade, Integer>(Grade.class);
        for (var labelled : cases)
            for (var gold : labelled.gold())
                today.merge(CitationEvidenceCases.grade(gold, labelled.today(gold.citationId())), 1, Integer::sum);
        var todayNode = summary.putObject("today");
        today.forEach((grade, count) -> todayNode.put(grade.name(), count));
        for (int run = 1; run <= runs; run++) {
            int number = run;
            var grades = new EnumMap<Grade, Integer>(Grade.class);
            Map<String, Integer> counts = new LinkedHashMap<>();
            long ms = 0, input = 0, output = 0;
            int ok = 0;
            for (var row : rows) {
                if (row.path("run").asInt() != number) continue;
                counts.merge("calls_" + row.path("status").asString(), 1, Integer::sum);
                if (!"ok".equals(row.path("status").asString())) continue;
                ok++;
                ms += row.path("ms").asLong();
                input += row.path("inputTokens").asLong();
                output += row.path("outputTokens").asLong();
                for (var occurrence : row.path("occurrences")) {
                    grades.merge(Grade.valueOf(occurrence.path("grade").asString()), 1, Integer::sum);
                    String expect = occurrence.path("expect").asString(), outcome = occurrence.path("outcome").asString();
                    boolean evidence = expect.equals("SUPPORTED") || expect.equals("MOVED");
                    if (evidence && occurrence.path("grade").asString().equals("NO_HIGHLIGHT")) counts.merge("missed", 1, Integer::sum);
                    if (outcome.equals("MOVED"))
                        counts.merge(expect.equals("MOVED") ? "moved_right" : "moved_wrong", 1, Integer::sum);
                    if (expect.equals("MOVED") && !outcome.equals("MOVED")) counts.merge("moved_missed", 1, Integer::sum);
                    counts.merge("outcome_" + expect + "_as_" + outcome, 1, Integer::sum);
                }
            }
            var node = summary.putObject("run" + number);
            grades.forEach((grade, count) -> node.put(grade.name(), count));
            counts.forEach(node::put);
            node.put("mean_ms", ok == 0 ? 0 : ms / ok).put("mean_input_tokens", ok == 0 ? 0 : input / ok)
                    .put("mean_output_tokens", ok == 0 ? 0 : output / ok);
        }
        return summary;
    }

    private static String env(String name, String fallback) {
        String value = System.getenv(name);
        return value == null || value.isBlank() ? fallback : value;
    }
}
