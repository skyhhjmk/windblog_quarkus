package com.biliwind.blog.service.ai;

/** Parsing helpers shared by every provider's structured (JSON) replies. */
public final class AiJson {

    private AiJson() {
    }

    public static String clean(String raw) {
        if (raw == null) return "";
        String text = raw.trim();
        if (text.startsWith("```")) {
            text = text.replaceFirst("^```[a-zA-Z]*\\s*", "").replaceFirst("\\s*```$", "").trim();
        }
        return text;
    }

    /**
     * Extracts the outer JSON object substring after stripping Markdown code
     * fences, tolerating accidental leading or trailing prose.
     */
    public static String extractJsonObject(String raw) {
        String cleaned = clean(raw);
        if (cleaned.isEmpty()) {
            return "";
        }
        if (cleaned.startsWith("{") && cleaned.endsWith("}")) {
            return cleaned;
        }
        int start = cleaned.indexOf('{');
        int end = cleaned.lastIndexOf('}');
        if (start >= 0 && end > start) {
            return cleaned.substring(start, end + 1);
        }
        return cleaned;
    }
}
