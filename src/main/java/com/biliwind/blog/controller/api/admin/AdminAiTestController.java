package com.biliwind.blog.controller.api.admin;

import com.biliwind.blog.common.security.SensitiveMessageSanitizer;
import com.biliwind.blog.controller.api.admin.dto.AiTestRequest;
import com.biliwind.blog.model.AiProviderConfig;
import com.biliwind.blog.service.ai.AiCallRequest;
import com.biliwind.blog.service.ai.AiProviderConfigService;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.smallrye.common.annotation.Blocking;
import io.smallrye.mutiny.Multi;
import jakarta.inject.Inject;
import jakarta.ws.rs.*;
import jakarta.ws.rs.core.MediaType;
import org.eclipse.microprofile.openapi.annotations.security.SecurityRequirement;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;
import org.jboss.resteasy.reactive.RestStreamElementType;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ExecutionException;

@Path("/api/admin/ai/test")
@Produces(MediaType.SERVER_SENT_EVENTS)
@Consumes(MediaType.APPLICATION_JSON)
@Tag(name = "AdminAI")
@SecurityRequirement(name = "adminBearerAuth")
@Blocking
public class AdminAiTestController {

    private static final Set<String> ALLOWED_REASONING_EFFORTS = Set.of("minimal", "low", "medium", "high");

    @Inject
    AiProviderConfigService configService;

    @Inject
    com.biliwind.blog.service.ai.AiManager aiManager;

    @Inject
    com.biliwind.blog.service.AuditService auditService;

    @Inject
    com.biliwind.blog.context.AdminRequestContext adminRequestContext;

    @Inject
    ObjectMapper objectMapper;

    @POST
    @Path("/{id}")
    @RestStreamElementType(MediaType.TEXT_PLAIN)
    public Multi<String> testStream(@PathParam("id") Long configId, AiTestRequest request) {
        if (request == null || request.prompt() == null || request.prompt().isBlank()) {
            return Multi.createFrom().item(errorEvent("提示词不能为空"));
        }

        if (request.reasoningEffort() != null && !ALLOWED_REASONING_EFFORTS.contains(request.reasoningEffort())) {
            return Multi.createFrom().item(errorEvent("不支持的思考等级: " + request.reasoningEffort()));
        }

        AiProviderConfig config = configService.getById(configId).orElse(null);
        if (config == null) {
            return Multi.createFrom().item(errorEvent("未找到对应的 AI 配置 (ID: " + configId + ")"));
        }

        long startTime = System.currentTimeMillis();
        // 捕获操作人
        Long performingUserId = adminRequestContext.getUserId();

        // 记录测试触发的起始审计日志（初步记录）
        Map<String, Object> auditMeta = new LinkedHashMap<>();
        auditMeta.put("prompt", request.prompt());
        auditMeta.put("provider", config.provider == null ? "" : config.provider);
        if (request.enableDeepThinking() != null) {
            auditMeta.put("enableDeepThinking", request.enableDeepThinking());
        }
        if (request.reasoningEffort() != null) {
            auditMeta.put("reasoningEffort", request.reasoningEffort());
        }
        auditService.log("ai_provider", String.valueOf(configId), "ai_provider_test_triggered",
                null, auditMeta);

        // 用于捕获流式输出内容以记录到审计日志
        StringBuilder outputBuffer = new StringBuilder();

        // 调用流式接口，并将所有上游异常转为结构化 SSE error 事件，避免 SSE 端点返回空体的 HTTP 500
        Multi<String> stream;
        try {
            stream = aiManager.testStream(config,
                    AiCallRequest.testStream(
                            request.prompt(), request.systemPrompt(),
                            request.imageUrls(), request.stream(),
                            request.enableDeepThinking(), request.reasoningEffort()));
        } catch (Throwable throwable) {
            return Multi.createFrom().item(errorEvent(resolveErrorMessage(throwable)));
        }

        return stream
                .onFailure().recoverWithItem(throwable -> errorEvent(resolveErrorMessage(throwable)))
                .onItem().invoke(chunk -> {
                    if (chunk != null) {
                        outputBuffer.append(chunk);
                    }
                })
                .onTermination().invoke(() -> {
                    long durationMs = System.currentTimeMillis() - startTime;
                    String finalOutput = outputBuffer.toString();

                    // 异步在线程池中记录审计日志，并显式传入 performingUserId 以避免在 Vert.x 线程中操作数据库造成阻塞以及上下文丢失
                    java.util.concurrent.CompletableFuture.runAsync(() -> {
                        try {
                            auditService.log("ai_provider", String.valueOf(configId), "ai_provider_test_completed",
                                    null, Map.of("output", finalOutput), Map.of("durationMs", durationMs), performingUserId);
                        } catch (Exception e) {
                            // 审计日志写入异常不应影响测试接口的流响应
                        }
                    });
                });
    }

    private String errorEvent(String message) {
        String safe = SensitiveMessageSanitizer.sanitize(
                (message == null || message.isBlank()) ? "测试失败，未返回具体错误原因" : message);
        try {
            return objectMapper.writeValueAsString(Map.of("type", "error", "content", safe));
        } catch (Exception ignored) {
            return "{\"type\":\"error\",\"content\":\"测试失败\"}";
        }
    }

    private String resolveErrorMessage(Throwable throwable) {
        if (throwable == null) {
            return "未知错误";
        }
        Throwable cause = throwable;
        while ((cause instanceof CompletionException || cause instanceof ExecutionException)
                && cause.getCause() != null) {
            cause = cause.getCause();
        }
        String message = cause.getMessage();
        if (message == null || message.isBlank()) {
            message = cause.getClass().getSimpleName();
        }
        return SensitiveMessageSanitizer.sanitize(message);
    }
}
