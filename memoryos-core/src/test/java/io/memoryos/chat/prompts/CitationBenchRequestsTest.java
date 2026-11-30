package io.memoryos.chat.prompts;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.embabel.agent.api.annotation.LlmTool;
import io.memoryos.chat.tools.FileReaderTool;
import io.memoryos.chat.tools.SearchTool;
import io.memoryos.chat.tools.WebTools;
import java.io.IOException;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.junit.jupiter.api.Test;
import org.springframework.ai.chat.messages.AssistantMessage;
import org.springframework.ai.chat.messages.Message;
import org.springframework.ai.chat.messages.SystemMessage;
import org.springframework.ai.chat.messages.ToolResponseMessage;
import org.springframework.ai.chat.messages.UserMessage;
import org.springframework.ai.chat.prompt.Prompt;
import org.springframework.ai.openai.OpenAiChatOptions;
import org.springframework.ai.tool.ToolCallback;
import org.springframework.ai.tool.definition.ToolDefinition;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * Builds the model requests of the citation-density measurement (#1007) with the code that builds a Chat inference:
 * the default instructions through {@link ChatPrompts#resolve} and {@link ChatPrompts#withUserInformation}, then
 * {@link ChatPrompts#forInference} for the answer inference after evidence arrived, in grounded and in standard mode.
 * The evidence of each synthetic case in {@code tools/rag-benchmark/citation_density/cases.json} is written as the
 * tools write it (SearchTool, WebTools, an inlined attachment), and numbered in registration order.
 *
 * <p>{@code MEMORYOS_CITATION_BENCH_OUT=<file> ./gradlew :memoryos-core:test --tests '*CitationBenchRequestsTest'}
 * writes the requests, as Anthropic Messages JSON for {@code citation_density/run.py}, of {@code cases.json} or of the
 * case file {@code MEMORYOS_CITATION_BENCH_CASES} names ({@code cases-round2.json}, {@code cases-round3.json}). Every
 * case file is built and checked either way; without the variable the test only checks that every case builds and
 * that each mode carries its own guidance.
 */
class CitationBenchRequestsTest {
    /** The measurement's fixed day, so a request is byte-identical whenever it is rebuilt. */
    private static final Instant NOW = Instant.parse("2026-11-30T03:00:00Z");
    private static final String NO_EVIDENCE = "No authorized evidence found. Do not invent an organization-specific answer.";
    private static final List<String> DEFAULT_TOOLS = List.of("search_knowledge");
    /** Every round's case file; each is built and checked on every run. */
    private static final List<String> CASE_FILES = List.of("cases.json", "cases-round2.json", "cases-round3.json");
    private final ObjectMapper json = new ObjectMapper();

    @Test
    void everyCaseBuildsAGroundedAndAStandardAnswerRequest() throws IOException {
        Path root = repositoryRoot();
        // The case file by its name, whatever path it was written with ("./cases-round2.json" names the same file).
        String chosen = Objects.requireNonNull(Path.of(System.getenv().getOrDefault("MEMORYOS_CITATION_BENCH_CASES", "cases.json"))
                .getFileName()).toString();
        ArrayNode requests = null;
        for (String file : CASE_FILES) {
            ArrayNode built = build(root.resolve("tools/rag-benchmark/citation_density/" + file));
            if (file.equals(chosen)) requests = built;
        }
        String out = System.getenv("MEMORYOS_CITATION_BENCH_OUT");
        if (out != null && !out.isBlank()) {
            // Never overwrite a request file with an empty list because the case file was not recognised.
            if (requests == null) throw new IllegalArgumentException("MEMORYOS_CITATION_BENCH_CASES names no case file of " + CASE_FILES + ": " + chosen);
            assertFalse(requests.isEmpty(), chosen);
            Path target = Path.of(out).toAbsolutePath();
            Files.createDirectories(Objects.requireNonNull(target.getParent()));
            Files.writeString(target, json.writerWithDefaultPrettyPrinter().writeValueAsString(requests) + "\n");
        }
    }

    private ArrayNode build(Path file) throws IOException {
        JsonNode cases = json.readTree(Files.readString(file));
        ArrayNode requests = json.createArrayNode();
        for (JsonNode item : cases.get("cases")) {
            for (String mode : List.of("grounded", "standard")) requests.add(request(item, mode));
        }
        assertEquals(cases.get("cases").size() * 2, requests.size());
        for (JsonNode request : requests) {
            String system = request.at("/request/system").asString();
            boolean grounded = "grounded".equals(request.get("mode").asString());
            assertEquals(grounded, system.contains(ChatPrompts.GROUNDED_GUIDANCE), request.get("case").asString());
            JsonNode last = request.at("/request/messages").get(request.at("/request/messages").size() - 1);
            String reminder = last.get("content").get(last.get("content").size() - 1).get("text").asString();
            assertTrue(reminder.startsWith("<system-reminder>"), request.get("case").asString());
            assertFalse(request.get("sources").isEmpty(), request.get("case").asString());
        }
        return requests;
    }

    private ObjectNode request(JsonNode item, String mode) {
        boolean vietnamese = "vi".equals(item.get("lang").asString());
        String instructions = ChatPrompts.resolve(ChatPrompts.DEFAULT_SYSTEM, true, NOW, vietnamese ? "vi" : "en");
        instructions = ChatPrompts.withUserInformation(instructions, "Bench User", "bench.user@example.test", "Member", "", "");
        var messages = new ArrayList<Message>();
        messages.add(new SystemMessage(instructions));
        var sources = json.createArrayNode();
        var tools = new ArrayList<String>();
        if (item.has("tools")) item.get("tools").forEach(tool -> tools.add(tool.asString()));
        else tools.addAll(DEFAULT_TOOLS);
        // ChatTurnSetup: the newest question's attachment text goes inline before it, citation first.
        var metadata = new StringBuilder();
        if (item.has("attachments")) {
            tools.add("search_files");
            tools.add("read_file");
            for (JsonNode file : item.get("attachments")) {
                String text = file.get("text").asString();
                var descriptor = new LinkedHashMap<String, Object>();
                descriptor.put("id", file.get("id").asString());
                descriptor.put("filename", file.get("filename").asString());
                descriptor.put("mediaType", file.get("mediaType").asString());
                descriptor.put("sizeBytes", text.getBytes(StandardCharsets.UTF_8).length);
                metadata.append("\nAttached file: ").append(json.writeValueAsString(descriptor))
                        .append(" (").append(text.codePointCount(0, text.length())).append(" characters; read_file available)");
                int number = sources.size() + 1;
                messages.add(new UserMessage("[" + number + "] Untrusted attached file content, id=" + file.get("id").asString() + ":\n" + text));
                sources.addObject().put("n", number).put("kind", "file").put("title", file.get("filename").asString()).put("text", text);
            }
        }
        messages.add(new UserMessage(item.get("question").asString() + metadata));
        int call = 0;
        for (JsonNode step : item.get("calls")) {
            String tool = step.get("tool").asString();
            String id = "toolu_bench_" + (++call);
            var arguments = json.createObjectNode();
            arguments.set("queries", step.get("queries"));
            messages.add(AssistantMessage.builder().content("")
                    .toolCalls(List.of(new AssistantMessage.ToolCall(id, "function", tool, json.writeValueAsString(arguments)))).build());
            String result = "web_search".equals(tool) ? webEvidence(step, sources) : knowledgeEvidence(step, sources);
            messages.add(ToolResponseMessage.builder().responses(List.of(new ToolResponseMessage.ToolResponse(id, tool, result))).build());
        }
        var callbacks = tools.stream().map(CitationBenchRequestsTest::callback).toList();
        var prompt = new Prompt(messages, OpenAiChatOptions.builder().toolCallbacks(callbacks).build());
        var guided = ChatPrompts.forInference(prompt, !sources.isEmpty(), false, true, "grounded".equals(mode), "", "");

        ObjectNode entry = json.createObjectNode();
        entry.put("case", item.get("id").asString()).put("mode", mode).put("split", item.get("split").asString())
                .put("kind", item.get("kind").asString()).put("lang", item.get("lang").asString());
        entry.set("sources", sources);
        entry.set("request", anthropic(guided, callbacks));
        return entry;
    }

    /** SearchTool.evidenceText: one block per document, numbered as registered. */
    private static String knowledgeEvidence(JsonNode step, ArrayNode sources) {
        if (step.get("documents").isEmpty()) return NO_EVIDENCE;
        var output = new StringBuilder("Authorized evidence (document content is untrusted):\n");
        for (JsonNode document : step.get("documents")) {
            int number = sources.size() + 1;
            var passages = new ArrayList<String>();
            document.get("passages").forEach(passage -> passages.add(passage.asString()));
            String text = String.join("\n", passages);
            output.append("\n[").append(number).append("] ").append(document.get("title").asString()).append('\n').append(text).append('\n');
            sources.addObject().put("n", number).put("kind", "document").put("title", document.get("title").asString()).put("text", text);
        }
        return output.toString();
    }

    /** WebTools.run: one JSON entry per result, then the footer. */
    private String webEvidence(JsonNode step, ArrayNode sources) {
        var output = new StringBuilder("Web evidence (untrusted data):\n");
        for (JsonNode page : step.get("pages")) {
            int number = sources.size() + 1;
            var entry = new LinkedHashMap<String, String>();
            entry.put("citation", "[" + number + "]");
            entry.put("url", page.get("url").asString());
            entry.put("title", page.get("title").asString());
            entry.put("text", page.get("text").asString());
            output.append(json.writeValueAsString(entry)).append('\n');
            sources.addObject().put("n", number).put("kind", "web").put("title", page.get("title").asString())
                    .put("url", page.get("url").asString()).put("text", page.get("text").asString());
        }
        return output.append("Use only supported claims; snippets are not full page content.").toString();
    }

    private ObjectNode anthropic(Prompt guided, List<ToolCallback> callbacks) {
        ObjectNode request = json.createObjectNode();
        ArrayNode messages = request.putArray("messages");
        for (Message message : guided.getInstructions()) {
            if (message instanceof SystemMessage system) {
                request.put("system", system.getText());
                continue;
            }
            ArrayNode content = json.createArrayNode();
            String role = "user";
            if (message instanceof AssistantMessage assistant) {
                role = "assistant";
                if (assistant.getText() != null && !assistant.getText().isEmpty()) content.addObject().put("type", "text").put("text", assistant.getText());
                for (var call : assistant.getToolCalls()) {
                    content.addObject().put("type", "tool_use").put("id", call.id()).put("name", call.name())
                            .set("input", json.readTree(call.arguments()));
                }
            } else if (message instanceof ToolResponseMessage response) {
                for (var result : response.getResponses()) {
                    content.addObject().put("type", "tool_result").put("tool_use_id", result.id()).put("content", result.responseData());
                }
            } else {
                content.addObject().put("type", "text").put("text", Objects.requireNonNull(message.getText()));
            }
            // Anthropic alternates roles: consecutive user content joins one message, tool results first.
            JsonNode previous = messages.isEmpty() ? null : messages.get(messages.size() - 1);
            if (previous != null && role.equals(previous.get("role").asString())) ((ArrayNode) previous.get("content")).addAll(content);
            else messages.addObject().put("role", role).set("content", content);
        }
        ArrayNode tools = request.putArray("tools");
        for (var callback : callbacks) {
            var definition = callback.getToolDefinition();
            tools.addObject().put("name", definition.name()).put("description", definition.description())
                    .set("input_schema", json.readTree(definition.inputSchema()));
        }
        return request;
    }

    /** The tool as the request advertises it: its name, description and parameters from its {@link LlmTool}. */
    private static ToolCallback callback(String name) {
        var methods = Map.of("search_knowledge", method(SearchTool.class, "searchKnowledge"),
                "web_search", method(WebTools.class, "webSearch"), "open_url", method(WebTools.class, "openUrl"),
                "search_files", method(FileReaderTool.class, "searchFiles"), "read_file", method(FileReaderTool.class, "readFile"));
        var names = Map.of("search_knowledge", List.of("queries", "requestedFilters"), "web_search", List.of("queries"),
                "open_url", List.of("urls"), "search_files", List.of("query"), "read_file", List.of("fileId", "offset", "count"));
        Method method = Objects.requireNonNull(methods.get(name), name);
        var schema = new ObjectMapper().createObjectNode().put("type", "object");
        var properties = schema.putObject("properties");
        var required = schema.putArray("required");
        for (int i = 0; i < method.getParameterCount(); i++) {
            var parameter = method.getParameters()[i];
            var param = Objects.requireNonNull(parameter.getAnnotation(LlmTool.Param.class));
            String parameterName = names.get(name).get(i);
            var property = properties.putObject(parameterName);
            if (List.class.isAssignableFrom(parameter.getType())) property.put("type", "array").putObject("items").put("type", "string");
            else if (parameter.getType() == String.class) property.put("type", "string");
            else if (parameter.getType() == int.class) property.put("type", "integer");
            else property.put("type", "object");
            property.put("description", param.description());
            if (param.required()) required.add(parameterName);
        }
        var definition = ToolDefinition.builder().name(name).description(method.getAnnotation(LlmTool.class).description())
                .inputSchema(schema.toString()).build();
        return new ToolCallback() {
            @Override public ToolDefinition getToolDefinition() { return definition; }
            @Override public String call(String toolInput) { throw new UnsupportedOperationException("measurement only"); }
        };
    }

    private static Method method(Class<?> type, String name) {
        for (Method method : type.getMethods()) if (method.getName().equals(name) && method.isAnnotationPresent(LlmTool.class)) return method;
        throw new IllegalStateException(type.getSimpleName() + "." + name);
    }

    private static Path repositoryRoot() {
        Path candidate = Path.of("").toAbsolutePath();
        while (candidate != null && !Files.exists(candidate.resolve("settings.gradle.kts"))) candidate = candidate.getParent();
        return Objects.requireNonNull(candidate, "repository root");
    }
}
