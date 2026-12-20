package com.biliwind.blog.controller.api.admin.dto;

import java.util.List;
import java.util.Locale;

public record AiTestRequest(String prompt, String systemPrompt, Boolean enableDeepThinking,
                            String reasoningEffort, List<String> imageUrls, boolean stream) {
    public AiTestRequest {
        if (reasoningEffort != null) {
            String trimmed = reasoningEffort.trim().toLowerCase(Locale.ROOT);
            reasoningEffort = trimmed.isEmpty() ? null : trimmed;
        }
    }
}
