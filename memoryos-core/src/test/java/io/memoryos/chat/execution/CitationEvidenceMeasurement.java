package io.memoryos.chat.execution;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.assertNull;

import com.anthropic.errors.AnthropicServiceException;
import com.embabel.agent.api.common.ExecutingOperationContext;
import com.embabel.agent.autoconfigure.models.byok.AgentByokAutoConfiguration;
import com.embabel.agent.autoconfigure.platform.AgentPlatformAutoConfiguration;
import com.embabel.agent.core.AgentProcessRepository;
import com.sun.net.httpserver.HttpServer;
import io.memoryos.ai.ModelAccounting;
import io.memoryos.ai.ModelBinding;
import io.memoryos.ai.ModelCalls;
import io.memoryos.ai.ModelSettings;
import io.memoryos.ai.ProviderAdapter;
import io.memoryos.ai.ReasoningEffort;
import io.memoryos.ai.TokenizerProfiles;
import io.memoryos.ai.TurnFailure;
import io.memoryos.ai.TurnFailureException;
import io.memoryos.ai.anthropic.AnthropicProviderAdapter;
import io.memoryos.chat.grounding.CitationEvidence;
import io.memoryos.chat.grounding.CitationEvidenceCases;
import io.memoryos.chat.grounding.CitationEvidenceCases.Grade;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import io.micrometer.observation.ObservationRegistry;
import java.net.InetAddress;
import org.junit.jupiter.api.io.TempDir;
import org.jspecify.annotations.Nullable;
import java.time.Instant;
import java.nio.file.StandardOpenOption;
import java.net.http.HttpResponse;
import java.net.http.HttpRequest;
import java.net.http.HttpClient;
import java.net.URI;
import java.io.IOException;
import java.net.InetSocketAddress;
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
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.boot.WebApplicationType;
import org.springframework.boot.autoconfigure.ImportAutoConfiguration;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Configuration;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * #1006 measurement with a real model, run by hand only ({@code MEMORYOS_CITATION_MEASURE=1}): sends each labelled
 * case's prompt, exactly as the check builds it, to an Anthropic Messages endpoint ({@code ANTHROPIC_BASE_URL},
 * {@code ANTHROPIC_AUTH_TOKEN}, model {@code MEMORYOS_CITATION_MEASURE_MODEL}), decides with the check's own code and
 * grades every occurrence beside today's highlight. No call is made unless the gateway lists the model for the key.
 * Every request is written to {@code MEMORYOS_CITATION_MEASURE_LEDGER} before it is sent, and none is sent once the
 * ledger holds {@code MEMORYOS_CITATION_MEASURE_BUDGET} or after the first failed request: at most two at a time, never
 * retried. Raw replies, usage and grades go to {@code MEMORYOS_CITATION_MEASURE_OUT};
 * {@code MEMORYOS_CITATION_MEASURE_CASES} limits a run to the named cases.
 */
class CitationEvidenceMeasurement {
    private static final JsonMapper JSON = JsonMapper.shared();

    @Test
    void measurementUsesTheShippedMessagesRequest() throws Exception {
        var sent = new AtomicReference<String>();
        var requests = new AtomicInteger();
        var responseCode = new AtomicInteger(200);
        var server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext("/v1/messages", exchange -> {
            sent.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            requests.incrementAndGet();
            byte[] response = (responseCode.get() == 200 ? """
                    {"id":"msg_fixture","type":"message","role":"assistant","model":"claude-fixture",
                     "content":[{"type":"text","text":"fixture-reply"}],
                     "stop_reason":"end_turn","stop_sequence":null,"usage":{"input_tokens":12,"output_tokens":5}}
                    """ : """
                    {"type":"error","error":{"type":"rate_limit_error","message":"Rate limited by the fixture"}}
                    """).getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(responseCode.get(), response.length);
            try (var stream = exchange.getResponseBody()) { stream.write(response); }
        });
        server.start();
        try (var model = new MeasurementModel("http://127.0.0.1:" + server.getAddress().getPort(), "fixture", "claude-fixture")) {
            var prompt = CitationEvidenceCases.load("held-out").getFirst().prompt();
            assertEquals("fixture-reply", model.call(prompt, accounting -> {}));
            assertEquals(1, requests.get());
            var request = JSON.readTree(sent.get());
            assertEquals("claude-fixture", request.path("model").asString());
            assertEquals(2048, request.path("max_tokens").asInt());
            assertFalse(request.has("temperature"));
            assertFalse(request.has("thinking"));
            // Embabel prepends today's date to system messages in both the app and the measurement.
            String system = textOf(request.path("system"));
            assertEquals(prompt.instructions(), system.replaceFirst("^Current date: \\d{4}-\\d{2}-\\d{2}\n\n\n", ""));
            assertEquals(1, request.path("messages").size());
            assertEquals("user", request.path("messages").get(0).path("role").asString());
            assertEquals(prompt.input(), textOf(request.path("messages").path(0).path("content")));

            responseCode.set(429);
            var refused = assertThrows(RuntimeException.class, () -> model.call(prompt, accounting -> {}));
            assertEquals(429, providerFailure(refused).statusCode());
            assertEquals(2, requests.get(), "A refused request must not be repeated");
        } finally {
            server.stop(0);
        }
    }

    private static String textOf(JsonNode content) {
        return content.isArray() ? content.path(0).path("text").asString() : content.asString();
    }

    @Test
    void theLedgerCountsEveryRequestAcrossRunsAndRefusesPastTheBudget(@TempDir Path directory) throws Exception {
        Path ledger = directory.resolve("ledger.jsonl");
        Files.writeString(ledger, "{\"n\":1}\n{\"n\":2}\n", StandardCharsets.UTF_8);
        var calls = new CallLedger(ledger, 3);
        assertEquals(1, calls.left());
        assertTrue(calls.reserve("held-out", "a", 1));
        assertFalse(calls.reserve("held-out", "b", 1), "past the budget");
        assertEquals("budget", calls.halted());
        assertEquals(3, Files.readAllLines(ledger).size());
        assertEquals(0, new CallLedger(ledger, 3).left(), "a later run starts from the ledger");
    }

    @Test
    void theFirstFailedRequestStopsTheWholeRunWithoutARetry(@TempDir Path directory) throws Exception {
        var requests = new AtomicInteger();
        var server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext("/v1/messages", exchange -> {
            requests.incrementAndGet();
            byte[] response = """
                    {"type":"error","error":{"type":"invalid_request_error","message":"Refused by the fixture"}}
                    """.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(400, response.length);
            try (var stream = exchange.getResponseBody()) { stream.write(response); }
        });
        server.start();
        try (var model = new MeasurementModel("http://127.0.0.1:" + server.getAddress().getPort(), "test-key", "claude-fixture")) {
            var ledger = new CallLedger(directory.resolve("ledger.jsonl"), 10);
            var cases = CitationEvidenceCases.load("held-out").subList(0, 3);
            var first = call(model, "claude-fixture", "held-out", cases.get(0), 1, ledger);
            assertEquals("failed", first.path("status").asString());
            assertEquals(400, first.path("http").asInt());
            assertTrue(first.path("errorReply").asString().contains("Refused by the fixture"), first.toString());
            var second = call(model, "claude-fixture", "held-out", cases.get(1), 1, ledger);
            assertEquals("not_called", second.path("status").asString());
            assertEquals(1, requests.get(), "nothing is sent after the first failure, and nothing is retried");
            assertEquals(1, Files.readAllLines(directory.resolve("ledger.jsonl")).size());
        } finally {
            server.stop(0);
        }
    }

    @Test
    @EnabledIfEnvironmentVariable(named = "MEMORYOS_CITATION_MEASURE", matches = "1")
    void measure() throws Exception {
        String base = Objects.requireNonNull(System.getenv("ANTHROPIC_BASE_URL"), "ANTHROPIC_BASE_URL");
        String token = Objects.requireNonNull(System.getenv("ANTHROPIC_AUTH_TOKEN"), "ANTHROPIC_AUTH_TOKEN");
        String model = env("MEMORYOS_CITATION_MEASURE_MODEL", "claude-subscription/claude-opus-5-5");
        int runs = Integer.parseInt(env("MEMORYOS_CITATION_MEASURE_RUNS", "1"));
        Path ledgerFile = Path.of(Objects.requireNonNull(System.getenv("MEMORYOS_CITATION_MEASURE_LEDGER"),
                "MEMORYOS_CITATION_MEASURE_LEDGER"));
        int budget = Integer.parseInt(Objects.requireNonNull(System.getenv("MEMORYOS_CITATION_MEASURE_BUDGET"),
                "MEMORYOS_CITATION_MEASURE_BUDGET"));
        Path out = Path.of(env("MEMORYOS_CITATION_MEASURE_OUT", "build/citation-measurement"));
        var sets = List.of(env("MEMORYOS_CITATION_MEASURE_SETS", "cases").split(","));
        var only = List.of(env("MEMORYOS_CITATION_MEASURE_CASES", "").split(",")).stream()
                .filter(id -> !id.isBlank()).toList();
        assertModelListed(base, token, model);
        var ledger = new CallLedger(ledgerFile, budget);
        var planned = 0;
        var chosen = new LinkedHashMap<String, List<CitationEvidenceCases.Case>>();
        for (String set : sets) {
            var cases = CitationEvidenceCases.load(set).stream()
                    .filter(labelled -> only.isEmpty() || only.contains(labelled.id())).toList();
            chosen.put(set, cases);
            planned += cases.size() * runs;
        }
        if (planned > ledger.left())
            throw new IllegalStateException("The plan needs " + planned + " calls and " + ledger.left() + " are left");
        try (var client = new MeasurementModel(base, token, model);
             ExecutorService pool = Executors.newFixedThreadPool(2)) {
            for (var entry : chosen.entrySet()) {
                String set = entry.getKey();
                var cases = entry.getValue();
                Path target = out.resolve(set);
                Files.createDirectories(target);
                var futures = new ArrayList<Future<ObjectNode>>();
                for (int run = 1; run <= runs; run++) {
                    int number = run;
                    for (var labelled : cases)
                        futures.add(pool.submit(() -> call(client, model, set, labelled, number, ledger)));
                }
                var rows = new ArrayList<ObjectNode>();
                try (var writer = Files.newBufferedWriter(target.resolve("raw.jsonl"), StandardCharsets.UTF_8)) {
                    for (var future : futures) {
                        var row = future.get();
                        rows.add(row);
                        writer.write(JSON.writeValueAsString(row));
                        writer.newLine();
                        writer.flush();
                    }
                }
                Files.writeString(target.resolve("summary.json"), JSON.writerWithDefaultPrettyPrinter()
                        .writeValueAsString(summary(cases, rows, model, runs)), StandardCharsets.UTF_8);
            }
        }
        assertNull(ledger.halted(), "The run stopped: " + ledger.halted());
    }

    /** No call is made unless the gateway lists the model for this key. */
    private static void assertModelListed(String base, String token, String model) throws Exception {
        try (var http = HttpClient.newHttpClient()) {
            var response = http.send(HttpRequest.newBuilder(URI.create(base.replaceAll("/+$", "") + "/v1/models"))
                    .header("Authorization", "Bearer " + token).header("x-api-key", token).GET().build(),
                    HttpResponse.BodyHandlers.ofString());
            assertEquals(200, response.statusCode(), "model listing");
            var listed = new ArrayList<String>();
            for (var entry : JSON.readTree(response.body()).path("data")) listed.add(entry.path("id").asString());
            assertTrue(listed.contains(model), "The gateway does not list " + model + " for this key: " + listed);
        }
    }

    /**
     * Every request of every measurement, one line each, written before it is sent: a later run starts from what the
     * ledger holds, and no request is sent past {@code budget} or after the first failed one ({@link #halt}).
     */
    static final class CallLedger {
        private final Path file;
        private final int budget;
        private int used;
        private @Nullable String halted;

        CallLedger(Path file, int budget) throws IOException {
            this.file = file;
            this.budget = budget;
            this.used = Files.exists(file) ? (int) Files.readAllLines(file, StandardCharsets.UTF_8).stream()
                    .filter(line -> !line.isBlank()).count() : 0;
        }

        synchronized int left() { return Math.max(0, budget - used); }

        synchronized @Nullable String halted() { return halted; }

        synchronized void halt(String reason) { if (halted == null) halted = reason; }

        /** Records one request about to be sent; false, sending nothing, once halted or past the budget. */
        synchronized boolean reserve(String set, String labelled, int run) throws IOException {
            if (halted != null) return false;
            if (used >= budget) {
                halted = "budget";
                return false;
            }
            used++;
            var line = JSON.createObjectNode().put("n", used).put("at", Instant.now().toString()).put("set", set)
                    .put("case", labelled).put("run", run);
            Files.writeString(file, JSON.writeValueAsString(line) + "\n", StandardCharsets.UTF_8,
                    StandardOpenOption.CREATE, StandardOpenOption.APPEND);
            return true;
        }
    }

    private static ObjectNode call(MeasurementModel client, String model, String set, CitationEvidenceCases.Case labelled,
                                   int run, CallLedger ledger) throws IOException {
        var row = JSON.createObjectNode().put("case", labelled.id()).put("run", run).put("model", model);
        var prompt = labelled.prompt();
        if (!ledger.reserve(set, labelled.id(), run))
            return row.put("status", "not_called").put("reason", Objects.requireNonNullElse(ledger.halted(), "budget"));
        long started = System.nanoTime();
        try {
            String reply = client.call(prompt, usage -> {
                if (usage.input() != null) row.put("inputTokens", usage.input().longValue());
                if (usage.output() != null) row.put("outputTokens", usage.output().longValue());
            });
            row.put("ms", (System.nanoTime() - started) / 1_000_000).put("http", 200).put("reply", reply);
            try {
                var decisions = CitationEvidence.decide(prompt, reply);
                var graded = row.putArray("occurrences");
                for (int index = 0; index < labelled.gold().size(); index++) {
                    var gold = labelled.gold().get(index);
                    var decision = decisions.get(index);
                    graded.addObject().put("index", index).put("expect", gold.expect())
                            .put("outcome", decision.outcome().name())
                            .put("source", decision.sourceCitationId() == null ? 0 : decision.sourceCitationId())
                            .put("expectedSource", gold.source() == null ? gold.citationId() : gold.source())
                            .put("grade", CitationEvidenceCases.grade(gold, labelled.highlighted(decision)).name())
                            .put("today", CitationEvidenceCases.grade(gold, labelled.today(gold.citationId())).name());
                }
                return row.put("status", "ok");
            } catch (IllegalStateException unreadable) {
                return row.put("status", "no_result");
            }
        } catch (RuntimeException failure) {
            // Any failed request, a refusal, a rate limit or a timeout, stops the whole run: nothing is retried.
            ledger.halt("failed request");
            row.put("ms", (System.nanoTime() - started) / 1_000_000).put("status", "failed")
                    .put("error", failure.getClass().getSimpleName());
            var service = providerFailure(failure);
            if (service != null) {
                row.put("http", service.statusCode());
                row.put("errorReply", client.redact(service.body().convert(com.fasterxml.jackson.databind.JsonNode.class).toString()));
            } else if (TurnFailureException.reportedIn(failure).orElse(null) == TurnFailure.PROVIDER_RATE_LIMITED) {
                row.put("http", 429);
            }
            return row;
        }
    }

    private static AnthropicServiceException providerFailure(Throwable failure) {
        for (Throwable cause = failure; cause != null; cause = cause.getCause())
            if (cause instanceof AnthropicServiceException service) return service;
        return null;
    }

    @Configuration(proxyBeanMethods = false)
    @ImportAutoConfiguration({AgentPlatformAutoConfiguration.class, AgentByokAutoConfiguration.class})
    static class Platform {}

    /** Real Embabel, model admission and Anthropic adapter. Only model configuration and connection are fixtures. */
    private static final class MeasurementModel implements AutoCloseable {
        private final ConfigurableApplicationContext context;
        private final ProviderAdapter.Client client;
        private final ModelCalls calls;
        private final String token;

        MeasurementModel(String base, String token, String model) {
            this.token = token;
            context = new SpringApplicationBuilder(Platform.class).web(WebApplicationType.NONE)
                    .properties("spring.main.banner-mode=off", "embabel.models.default-llm=setup-required",
                            "logging.level.Embabel=OFF", "logging.level.com.embabel=OFF")
                    .run();
            try {
                calls = new ModelCalls(context.getBeanProvider(ExecutingOperationContext.class),
                        context.getBean(AgentProcessRepository.class), 1.0, 200_000, 2);
                var settings = new ModelSettings(200_000, 32_000,
                        new ModelSettings.Capabilities(true, false, false, false, false),
                        Map.of(), null, TokenizerProfiles.HOSTED);
                client = new AnthropicProviderAdapter(ObservationRegistry.NOOP, new SimpleMeterRegistry()).create(
                        new ProviderAdapter.Connection(base, token), model, settings,
                        ProviderAdapter.Timeouts.forChat(Duration.ofSeconds(60)));
            } catch (RuntimeException | Error failure) {
                context.close();
                throw failure;
            }
        }

        String call(CitationEvidence.Prompt prompt, Consumer<ModelAccounting> accounting) {
            ModelBinding binding = client.binding().forTask(ReasoningEffort.OFF);
            return ChatCitationChecks.request(calls, binding, prompt, accounting);
        }

        String redact(String body) {
            return body.replace(token, "[REDACTED]");
        }

        @Override public void close() {
            try { client.close(); }
            finally { context.close(); }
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
                        counts.merge(expect.equals("MOVED") && occurrence.path("source").asInt() == occurrence.path("expectedSource").asInt()
                                ? "moved_right" : "moved_wrong", 1, Integer::sum);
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
