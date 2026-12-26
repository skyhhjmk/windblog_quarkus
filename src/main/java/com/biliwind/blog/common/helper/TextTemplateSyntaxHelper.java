package com.biliwind.blog.common.helper;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.function.Function;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Pure parser and expander for {@code [text-template id=1]} / {@code [text-template slug="..."]} shortcodes.
 *
 * <p>Skips fenced code blocks ({@code ```} / {@code ~~~}) and inline code spans ({@code `...`})
 * so documentation examples containing shortcodes are left intact.</p>
 */
public final class TextTemplateSyntaxHelper {

    public static final int DEFAULT_MAX_DEPTH = 5;

    private static final Pattern SHORTCODE_PATTERN =
            Pattern.compile("(?i)\\[\\s*text-template\\s+([^\\]]+?)\\s*\\]");
    private static final Pattern ATTRIBUTE_PATTERN =
            Pattern.compile("(?i)([a-zA-Z0-9_-]+)\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s\\]]+))");
    private static final Pattern FENCE_OPEN_PATTERN =
            Pattern.compile("^\\s{0,3}(`{3,}|~{3,})");

    private TextTemplateSyntaxHelper() {
    }

    public record TemplateReference(Long id, String slug) {
        public boolean isEmpty() {
            return id == null && (slug == null || slug.isBlank());
        }
    }

    public record ResolvedTemplate(Long id, String content) {
    }

    public static String canonicalShortcode(Long id) {
        if (id == null) {
            return "";
        }
        return "[text-template id=" + id + "]";
    }

    public static boolean containsShortcode(String content) {
        if (content == null || content.length() < 16) {
            return false;
        }
        return content.toLowerCase(Locale.ROOT).contains("text-template");
    }

    public static List<TemplateReference> extractReferences(String content) {
        if (!containsShortcode(content)) {
            return Collections.emptyList();
        }
        List<TemplateReference> references = new ArrayList<>();
        scan(content, reference -> {
            references.add(reference);
            return null;
        }, false);
        return references;
    }

    public static String expand(String content, Function<TemplateReference, ResolvedTemplate> resolver) {
        return expand(content, resolver, DEFAULT_MAX_DEPTH);
    }

    public static String expand(
            String content,
            Function<TemplateReference, ResolvedTemplate> resolver,
            int maxDepth
    ) {
        if (content == null || content.isEmpty() || resolver == null || !containsShortcode(content)) {
            return content == null ? "" : content;
        }
        return expandInternal(content, resolver, Math.max(0, maxDepth), 0, new LinkedHashSet<>());
    }

    private static String expandInternal(
            String content,
            Function<TemplateReference, ResolvedTemplate> resolver,
            int maxDepth,
            int depth,
            Set<Long> visitingIds
    ) {
        if (content == null || content.isEmpty() || !containsShortcode(content)) {
            return content == null ? "" : content;
        }
        if (depth >= maxDepth) {
            return stripShortcodes(content);
        }
        return scan(content, reference -> {
            ResolvedTemplate resolved = resolver.apply(reference);
            if (resolved == null || resolved.content() == null || resolved.content().isEmpty()) {
                return "";
            }
            Long templateId = resolved.id();
            if (templateId != null && visitingIds.contains(templateId)) {
                return "";
            }
            if (templateId != null) {
                visitingIds.add(templateId);
            }
            try {
                return expandInternal(resolved.content(), resolver, maxDepth, depth + 1, visitingIds);
            } finally {
                if (templateId != null) {
                    visitingIds.remove(templateId);
                }
            }
        }, true);
    }

    private static String stripShortcodes(String content) {
        return scan(content, ignored -> "", true);
    }

    private static String scan(
            String content,
            Function<TemplateReference, String> replacer,
            boolean buildOutput
    ) {
        StringBuilder out = buildOutput ? new StringBuilder(content.length()) : null;
        int len = content.length();
        int i = 0;
        boolean atLineStart = true;
        char activeFenceChar = 0;
        int activeFenceLen = 0;

        while (i < len) {
            if (atLineStart) {
                int lineEnd = content.indexOf('\n', i);
                int rawEnd = lineEnd >= 0 ? lineEnd : len;
                int afterNewline = lineEnd >= 0 ? lineEnd + 1 : len;

                if (activeFenceChar != 0) {
                    if (isClosingFence(content, i, rawEnd, activeFenceChar, activeFenceLen)) {
                        activeFenceChar = 0;
                        activeFenceLen = 0;
                    }
                    if (out != null) {
                        out.append(content, i, afterNewline);
                    }
                    i = afterNewline;
                    atLineStart = true;
                    continue;
                }

                Matcher fenceMatcher = FENCE_OPEN_PATTERN.matcher(content.substring(i, rawEnd));
                if (fenceMatcher.find()) {
                    String fence = fenceMatcher.group(1);
                    if (isValidFenceOpen(fence.charAt(0), content, i + fenceMatcher.end(), rawEnd)) {
                        activeFenceChar = fence.charAt(0);
                        activeFenceLen = fence.length();
                        if (out != null) {
                            out.append(content, i, afterNewline);
                        }
                        i = afterNewline;
                        atLineStart = true;
                        continue;
                    }
                }
            }

            char ch = content.charAt(i);
            if (ch == '\n') {
                if (out != null) {
                    out.append(ch);
                }
                i++;
                atLineStart = true;
                continue;
            }

            // Inline code span: skip matching sequence of backticks.
            if (ch == '`') {
                int tickCount = 0;
                int j = i;
                while (j < len && content.charAt(j) == '`') {
                    tickCount++;
                    j++;
                }
                int closeIndex = findClosingBackticks(content, j, tickCount);
                if (closeIndex >= 0) {
                    int spanEnd = closeIndex + tickCount;
                    if (out != null) {
                        out.append(content, i, spanEnd);
                    }
                    atLineStart = false;
                    i = spanEnd;
                    continue;
                }
                if (out != null) {
                    out.append(content, i, j);
                }
                atLineStart = false;
                i = j;
                continue;
            }

            if (ch == '[') {
                Matcher matcher = SHORTCODE_PATTERN.matcher(content);
                matcher.region(i, len);
                if (matcher.lookingAt()) {
                    TemplateReference reference = parseAttributes(matcher.group(1));
                    if (!reference.isEmpty()) {
                        String replacement = replacer.apply(reference);
                        if (out != null && replacement != null) {
                            out.append(replacement);
                        }
                        i = matcher.end();
                        atLineStart = false;
                        continue;
                    }
                }
            }

            if (out != null) {
                out.append(ch);
            }
            atLineStart = false;
            i++;
        }

        return out != null ? out.toString() : "";
    }

    private static boolean isValidFenceOpen(char fenceChar, String content, int infoStart, int lineEnd) {
        if (fenceChar != '`') {
            return true;
        }
        for (int idx = infoStart; idx < lineEnd; idx++) {
            if (content.charAt(idx) == '`') {
                return false;
            }
        }
        return true;
    }

    private static boolean isClosingFence(
            String content,
            int lineStart,
            int lineEnd,
            char fenceChar,
            int minLen
    ) {
        int idx = lineStart;
        int leadingSpaces = 0;
        while (idx < lineEnd && content.charAt(idx) == ' ' && leadingSpaces < 4) {
            leadingSpaces++;
            idx++;
        }
        if (leadingSpaces >= 4) {
            return false;
        }
        int count = 0;
        while (idx < lineEnd && content.charAt(idx) == fenceChar) {
            count++;
            idx++;
        }
        if (count < minLen) {
            return false;
        }
        while (idx < lineEnd) {
            char c = content.charAt(idx);
            if (c != ' ' && c != '\t' && c != '\r') {
                return false;
            }
            idx++;
        }
        return true;
    }

    private static int findClosingBackticks(String content, int start, int tickCount) {
        int len = content.length();
        int i = start;
        while (i < len) {
            if (content.charAt(i) == '`') {
                int count = 0;
                int runStart = i;
                while (i < len && content.charAt(i) == '`') {
                    count++;
                    i++;
                }
                if (count == tickCount) {
                    return runStart;
                }
            } else {
                i++;
            }
        }
        return -1;
    }

    private static TemplateReference parseAttributes(String rawAttrs) {
        if (rawAttrs == null || rawAttrs.isBlank()) {
            return new TemplateReference(null, null);
        }
        Long id = null;
        String slug = null;
        Matcher attrMatcher = ATTRIBUTE_PATTERN.matcher(rawAttrs);
        while (attrMatcher.find()) {
            String key = attrMatcher.group(1).toLowerCase(Locale.ROOT);
            String value = attrMatcher.group(2) != null
                    ? attrMatcher.group(2)
                    : (attrMatcher.group(3) != null ? attrMatcher.group(3) : attrMatcher.group(4));
            if (value == null) {
                continue;
            }
            String trimmed = value.trim();
            if ("id".equals(key)) {
                try {
                    long parsed = Long.parseLong(trimmed);
                    if (parsed > 0) {
                        id = parsed;
                    }
                } catch (NumberFormatException ignored) {
                    // Ignore malformed id attribute.
                }
            } else if (("slug".equals(key) || "key".equals(key)) && !trimmed.isEmpty()) {
                slug = trimmed.toLowerCase(Locale.ROOT);
            }
        }
        return new TemplateReference(id, slug);
    }
}
