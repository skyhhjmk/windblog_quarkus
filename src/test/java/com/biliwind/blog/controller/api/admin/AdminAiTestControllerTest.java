package com.biliwind.blog.controller.api.admin;

import com.biliwind.blog.context.AdminRequestContext;
import com.biliwind.blog.controller.api.admin.dto.AiTestRequest;
import com.biliwind.blog.model.AiConfigType;
import com.biliwind.blog.model.AiProviderConfig;
import com.biliwind.blog.service.AuditService;
import com.biliwind.blog.service.ai.AiCallRequest;
import com.biliwind.blog.service.ai.AiManager;
import com.biliwind.blog.service.ai.AiProviderConfigService;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.smallrye.mutiny.Multi;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.CompletionException;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class AdminAiTestControllerTest {

    private final ObjectMapper objectMapper = new ObjectMapper();
    private AdminAiTestController controller;
    private AiProviderConfig existingConfig;
    private AtomicReference<AiCallRequest> capturedRequest;
    private Multi<String> nextStream;

    @BeforeEach
    void setUp() {
        capturedRequest = new AtomicReference<>();
        existingConfig = new AiProviderConfig();
        existingConfig.id = 7L;
        existingConfig.type = AiConfigType.PROVIDER;
        existingConfig.name = "test-provider";
        existingConfig.provider = "OPENAI";
        existingConfig.enabled = true;

        controller = new AdminAiTestController();
        controller.objectMapper = objectMapper;
        controller.configService = new AiProviderConfigService() {
            @Override
            public Optional<AiProviderConfig> getById(Long id) {
                return Long.valueOf(7L).equals(id) ? Optional.of(existingConfig) : Optional.empty();
            }
        };
        controller.aiManager = new AiManager() {
            @Override
            public Multi<String> testStream(AiProviderConfig config, AiCallRequest request) {
                capturedRequest.set(request);
                return nextStream;
            }
        };
        controller.auditService = new AuditService() {
            @Override
            public void log(String entityType, Object entityId, String action,
                            Object oldValue, Object newValue) {
            }

            @Override
            public void log(String entityType, Object entityId, String action,
                            Object oldValue, Object newValue,
                            Map<String, Object> extInfo, Long userId) {
            }
        };
        controller.adminRequestContext = new AdminRequestContext() {
            @Override
            public Long getUserId() {
                return 1L;
            }
        };
    }

    @Test
    void returnsErrorEventWhenPromptBlank() throws Exception {
        List<String> events = controller.testStream(7L, new AiTestRequest("  ", null, true, "high", List.of(), true))
                .collect().asList().await().indefinitely();

        assertEquals(1, events.size());
        JsonNode node = objectMapper.readTree(events.get(0));
        assertEquals("error", node.path("type").asText());
        assertTrue(node.path("content").asText().contains("提示词不能为空"));
    }

    @Test
    void returnsErrorEventWhenReasoningEffortUnsupported() throws Exception {
        List<String> events = controller.testStream(7L, new AiTestRequest("hi", null, true, "ultra", List.of(), true))
                .collect().asList().await().indefinitely();

        assertEquals(1, events.size());
        JsonNode node = objectMapper.readTree(events.get(0));
        assertEquals("error", node.path("type").asText());
        assertTrue(node.path("content").asText().contains("不支持的思考等级"));
    }

    @Test
    void returnsErrorEventWhenConfigNotFound() throws Exception {
        List<String> events = controller.testStream(999L, new AiTestRequest("hi", null, false, null, List.of(), true))
                .collect().asList().await().indefinitely();

        assertEquals(1, events.size());
        JsonNode node = objectMapper.readTree(events.get(0));
        assertEquals("error", node.path("type").asText());
        assertTrue(node.path("content").asText().contains("999"));
    }

    @Test
    void convertsUpstreamMultiFailureIntoErrorEvent() throws Exception {
        nextStream = Multi.createFrom().failure(
                new CompletionException(new RuntimeException("上游模型返回 429 Too Many Requests")));

        List<String> events = controller.testStream(7L, new AiTestRequest("hi", null, true, "medium", List.of(), true))
                .collect().asList().await().indefinitely();

        assertEquals(1, events.size());
        JsonNode node = objectMapper.readTree(events.get(0));
        assertEquals("error", node.path("type").asText());
        assertTrue(node.path("content").asText().contains("429 Too Many Requests"));
    }

    @Test
    void forwardsDeepThinkingAndReasoningEffortToAiManager() throws Exception {
        nextStream = Multi.createFrom().items(
                "{\"type\":\"reasoning\",\"content\":\"step 1\"}",
                "{\"type\":\"content\",\"content\":\"answer\"}");

        List<String> events = controller.testStream(7L,
                        new AiTestRequest("solve 1+1", "be concise", true, "HIGH", List.of(), true))
                .collect().asList().await().indefinitely();

        assertEquals(2, events.size());
        AiCallRequest sent = capturedRequest.get();
        assertEquals(Boolean.TRUE, sent.enableDeepThinking());
        assertEquals("high", sent.reasoningEffort());
        assertEquals("solve 1+1", sent.prompt());
        assertEquals("be concise", sent.systemPrompt());
    }
}
