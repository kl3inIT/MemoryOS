package io.memoryos.chat.execution;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;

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
 * grades every occurrence beside today's highlight. At most two calls at a time and {@code
 * MEMORYOS_CITATION_MEASURE_MAX_CALLS} in all; a refused or failed call is kept as a failed row, never retried. Raw
 * replies, usage and grades go to {@code MEMORYOS_CITATION_MEASURE_OUT}.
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
    @EnabledIfEnvironmentVariable(named = "MEMORYOS_CITATION_MEASURE", matches = "1")
    void measure() throws Exception {
        String base = Objects.requireNonNull(System.getenv("ANTHROPIC_BASE_URL"), "ANTHROPIC_BASE_URL");
        String token = Objects.requireNonNull(System.getenv("ANTHROPIC_AUTH_TOKEN"), "ANTHROPIC_AUTH_TOKEN");
        String model = env("MEMORYOS_CITATION_MEASURE_MODEL", "claude-subscription/claude-opus-5-5");
        int runs = Integer.parseInt(env("MEMORYOS_CITATION_MEASURE_RUNS", "1"));
        int maxCalls = Integer.parseInt(env("MEMORYOS_CITATION_MEASURE_MAX_CALLS", "120"));
        Path out = Path.of(env("MEMORYOS_CITATION_MEASURE_OUT", "build/citation-measurement"));
        var sets = List.of(env("MEMORYOS_CITATION_MEASURE_SETS", "cases").split(","));
        var calls = new AtomicInteger();
        var halted = new AtomicReference<String>();
        try (var client = new MeasurementModel(base, token, model);
             ExecutorService pool = Executors.newFixedThreadPool(2)) {
            for (String set : sets) {
                var cases = CitationEvidenceCases.load(set);
                Path target = out.resolve(set);
                Files.createDirectories(target);
                var futures = new ArrayList<Future<ObjectNode>>();
                for (int run = 1; run <= runs; run++) {
                    int number = run;
                    for (var labelled : cases)
                        futures.add(pool.submit(() -> call(client, model, labelled, number, calls, maxCalls, halted)));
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
    }

    private static ObjectNode call(MeasurementModel client, String model, CitationEvidenceCases.Case labelled, int run,
                                   AtomicInteger calls, int maxCalls, AtomicReference<String> halted) {
        var row = JSON.createObjectNode().put("case", labelled.id()).put("run", run).put("model", model);
        var prompt = labelled.prompt();
        if (halted.get() != null) return row.put("status", "not_called").put("reason", halted.get());
        if (calls.incrementAndGet() > maxCalls) return row.put("status", "not_called").put("reason", "call budget");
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
            row.put("ms", (System.nanoTime() - started) / 1_000_000).put("status", "failed")
                    .put("error", failure.getClass().getSimpleName());
            var service = providerFailure(failure);
            if (service != null) {
                int status = service.statusCode();
                row.put("http", status);
                row.put("errorReply", client.redact(service.body().convert(com.fasterxml.jackson.databind.JsonNode.class).toString()));
                if (status == 429) halted.compareAndSet(null, "rate limit");
                if (status == 401 || status == 403) halted.compareAndSet(null, "credential or model refused");
            } else if (TurnFailureException.reportedIn(failure).orElse(null) == TurnFailure.PROVIDER_RATE_LIMITED) {
                halted.compareAndSet(null, "rate limit");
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
