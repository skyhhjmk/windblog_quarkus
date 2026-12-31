package com.biliwind.blog.service;

import com.biliwind.blog.common.exception.BadRequestException;
import com.biliwind.blog.common.helper.MarkdownParagraphHelper;
import com.biliwind.blog.service.ai.AiConcurrencyLimitException;
import com.biliwind.blog.service.ai.AiManager;
import com.biliwind.blog.service.ai.AiRateLimitException;
import com.biliwind.blog.service.ai.AiResult;
import com.biliwind.blog.service.ai.AiStreamTimeoutException;
import com.biliwind.blog.service.ai.AiTranslationTruncatedException;
import com.biliwind.blog.service.ai.MarkdownTranslationGuard;
import com.biliwind.blog.service.ai.TranslationPrompt;
import com.biliwind.blog.service.settings.SettingKey;
import com.biliwind.blog.service.settings.SettingsReader;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import org.eclipse.microprofile.config.inject.ConfigProperty;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.net.SocketTimeoutException;
import java.net.http.HttpTimeoutException;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeoutException;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Orchestrates streaming, chunked article translation designed to stay fast and
 * resilient on very long Markdown posts:
 * <ul>
 *     <li>Skips non-translatable blocks (fenced code, horizontal rules, display math,
 *     bare URLs, shortcode-only lines, filename-only images).</li>
 *     <li>Splits long documents into bounded paragraph chunks with a single-call fast
 *     path for short posts.</li>
 *     <li>Passes lightweight cross-chunk context (source/translated title and previous
 *     translated paragraph tail) to keep terminology consistent.</li>
 *     <li>Adaptively bisects batches on stream timeout, {@code finish_reason=length},
 *     or malformed JSON, including line-boundary splitting for oversized blocks.</li>
 *     <li>Repairs only offending blocks when structural checks fail.</li>
 *     <li>Checkpoints finished fields per revision so retries resume without re-calling
 *     completed chunks.</li>
 * </ul>
 */
@ApplicationScoped
public class ArticleTranslationEngine {

    private static final Logger log = LoggerFactory.getLogger(ArticleTranslationEngine.class);

    private static final Set<String> METADATA_KEYS = Set.of(
            "title", "summary", "aiSummary", "seoTitle", "seoDescription", "seoKeywords");

    private static final Pattern FENCED_CODE_ONLY = Pattern.compile(
            "^(`{3,}|~{3,})[^\\n]*\\n[\\s\\S]*\\n\\1\\s*$");
    private static final Pattern HORIZONTAL_RULE = Pattern.compile("^([-*_])(?:\\s*\\1){2,}$");
    private static final Pattern DISPLAY_MATH_ONLY = Pattern.compile("^\\$\\$[\\s\\S]*\\$\\$$");
    private static final Pattern BARE_URL_ONLY = Pattern.compile("^https?://\\S+$");
    private static final Pattern SHORTCODE_ONLY = Pattern.compile(
            "^\\[\\s*(?:store-item|text-template)\\b[^\\]]*\\]$", Pattern.CASE_INSENSITIVE);
    private static final Pattern IMAGE_ONLY = Pattern.compile("^!\\[([^\\]]*)\\]\\([^)]+\\)$");
    private static final Pattern FILENAME_ALT = Pattern.compile(
            "^[\\w.\\-/ ]+\\.(?:png|jpe?g|webp|gif|svg|avif|bmp|ico|heic|heif|tiff?)$",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern HAS_PROSE_LETTER = Pattern.compile("[\\p{IsHan}\\p{IsHiragana}\\p{IsKatakana}\\p{IsHangul}a-zA-Z]");

    private static final int PREVIOUS_TAIL_CHARS = 200;
    private static final int MIN_SPLITTABLE_FIELD_CHARS = 400;
    private static final int MAX_CHECKPOINT_SCOPES = 512;
    private static final Duration CHECKPOINT_TTL = Duration.ofMinutes(30);

    @Inject
    AiManager aiManager;

    @Inject
    SettingsReader settings;

    @ConfigProperty(name = "windblog.ai.translation.chunk-max-chars", defaultValue = "3500")
    int chunkMaxChars = 3500;

    @ConfigProperty(name = "windblog.ai.translation.chunk-max-fields", defaultValue = "12")
    int chunkMaxFields = 12;

    @ConfigProperty(name = "windblog.ai.translation.max-split-depth", defaultValue = "5")
    int maxSplitDepth = 5;

    @ConfigProperty(name = "windblog.ai.translation.oversized-field-chars", defaultValue = "4500")
    int oversizedFieldChars = 4500;

    private final TranslationCheckpointCache checkpointCache =
            new TranslationCheckpointCache(MAX_CHECKPOINT_SCOPES, CHECKPOINT_TTL);

    @FunctionalInterface
    public interface ProgressListener {
        void onProgress(int completedChunks, int totalChunks,
                        int completedFields, int totalFields, String message);
    }

    public record ChunkPlan(
            List<Map<String, String>> chunks,
            Map<String, String> passthroughFields) {
    }

    public record TranslationExecutionResult(
            Map<String, String> fields,
            AiResult aggregatedAiResult,
            int totalChunks,
            int skippedNonTranslatableBlocks,
            int cacheHits) {
    }

    private record OversizedSplit(String first, String separator, String second) {
    }

    public void evictCheckpoint(String checkpointScope) {
        checkpointCache.evict(checkpointScope);
    }

    public TranslationExecutionResult translateFields(
            String sourceLanguage,
            String targetLanguage,
            Map<String, String> fields,
            String sourceTitleHint,
            String checkpointScope,
            ProgressListener progressListener) {
        if (fields == null || fields.isEmpty()) {
            return new TranslationExecutionResult(Map.of(), new AiResult(), 0, 0, 0);
        }

        int effectiveMaxChars = Math.max(200, chunkMaxChars);
        int effectiveMaxFields = Math.max(1, chunkMaxFields);
        ChunkPlan plan = planChunks(fields, effectiveMaxChars, effectiveMaxFields);

        Map<String, String> mergedFields = new LinkedHashMap<>(plan.passthroughFields());
        AiResult aggregated = new AiResult();
        int totalChunks = plan.chunks().size();
        int totalTranslatableFields = plan.chunks().stream().mapToInt(Map::size).sum();
        int completedFields = 0;
        int cacheHits = 0;

        String basePrompt = resolveBasePrompt();
        String sourceTitle = (sourceTitleHint != null && !sourceTitleHint.isBlank())
                ? sourceTitleHint : fields.getOrDefault("title", "");
        String translatedTitle = "";
        String previousTail = "";

        for (int chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
            Map<String, String> chunk = plan.chunks().get(chunkIndex);
            Map<String, String> uncached = new LinkedHashMap<>();

            for (Map.Entry<String, String> entry : chunk.entrySet()) {
                String key = entry.getKey();
                String sourceValue = entry.getValue() == null ? "" : entry.getValue();
                String cached = checkpointCache.get(checkpointScope, key, sourceValue);
                if (cached != null) {
                    mergedFields.put(key, cached);
                    cacheHits++;
                    completedFields++;
                } else {
                    uncached.put(key, sourceValue);
                }
            }

            if (uncached.isEmpty()) {
                if (translatedTitle.isBlank()) {
                    translatedTitle = nonBlankOrEmpty(mergedFields.get("title"));
                }
                previousTail = lastParagraphTail(chunk, mergedFields, previousTail);
                notifyProgress(progressListener, chunkIndex + 1, totalChunks,
                        completedFields, totalTranslatableFields,
                        "已复用缓存分段 " + (chunkIndex + 1) + "/" + totalChunks);
                continue;
            }

            notifyProgress(progressListener, chunkIndex, totalChunks,
                    completedFields, totalTranslatableFields,
                    totalChunks > 1
                            ? "正在流式翻译分段 " + (chunkIndex + 1) + "/" + totalChunks + "..."
                            : "正在流式翻译...");

            String contextNote = (totalChunks > 1 && chunkIndex > 0)
                    ? buildContextNote(sourceTitle, translatedTitle, previousTail)
                    : "";

            Map<String, String> chunkResult = translateBatchWithAdaptiveSplit(
                    sourceLanguage, targetLanguage, uncached, basePrompt, contextNote,
                    checkpointScope, aggregated, 0);

            mergedFields.putAll(chunkResult);
            completedFields += uncached.size();

            if (translatedTitle.isBlank()) {
                translatedTitle = nonBlankOrEmpty(mergedFields.get("title"));
            }
            previousTail = lastParagraphTail(chunk, mergedFields, previousTail);

            notifyProgress(progressListener, chunkIndex + 1, totalChunks,
                    completedFields, totalTranslatableFields,
                    totalChunks > 1
                            ? "已完成分段 " + (chunkIndex + 1) + "/" + totalChunks
                            : "翻译完成");
        }

        return new TranslationExecutionResult(
                mergedFields,
                aggregated,
                totalChunks,
                plan.passthroughFields().size(),
                cacheHits);
    }

    public TranslationExecutionResult translateMarkdownDocument(
            String sourceLanguage,
            String targetLanguage,
            String title,
            String summary,
            String contentMarkdown,
            String seoTitle,
            String seoDescription,
            String seoKeywords,
            String checkpointScope,
            ProgressListener progressListener) {
        Map<String, String> fields = new LinkedHashMap<>();
        fields.put("title", title == null ? "" : title);
        fields.put("summary", summary == null ? "" : summary);
        if (seoTitle != null && !seoTitle.isBlank()) {
            fields.put("seoTitle", seoTitle);
        }
        if (seoDescription != null && !seoDescription.isBlank()) {
            fields.put("seoDescription", seoDescription);
        }
        if (seoKeywords != null && !seoKeywords.isBlank()) {
            fields.put("seoKeywords", seoKeywords);
        }

        List<MarkdownParagraphHelper.SourceBlock> blocks =
                MarkdownParagraphHelper.splitBlocks(contentMarkdown);
        for (int i = 0; i < blocks.size(); i++) {
            fields.put("p_" + i, blocks.get(i).rawText());
        }

        TranslationExecutionResult rawResult = translateFields(
                sourceLanguage, targetLanguage, fields, title, checkpointScope, progressListener);

        Map<String, String> assembled = new LinkedHashMap<>();
        assembled.put("title", rawResult.fields().getOrDefault("title", title == null ? "" : title));
        assembled.put("summary", rawResult.fields().getOrDefault("summary", ""));
        if (rawResult.fields().containsKey("seoTitle")) {
            assembled.put("seoTitle", rawResult.fields().get("seoTitle"));
        }
        if (rawResult.fields().containsKey("seoDescription")) {
            assembled.put("seoDescription", rawResult.fields().get("seoDescription"));
        }
        if (rawResult.fields().containsKey("seoKeywords")) {
            assembled.put("seoKeywords", rawResult.fields().get("seoKeywords"));
        }

        if (blocks.isEmpty()) {
            assembled.put("contentMarkdown", contentMarkdown == null ? "" : contentMarkdown);
        } else {
            StringBuilder md = new StringBuilder();
            for (int i = 0; i < blocks.size(); i++) {
                if (i > 0) {
                    md.append("\n\n");
                }
                String translatedBlock = rawResult.fields().get("p_" + i);
                md.append((translatedBlock == null || translatedBlock.isBlank())
                        ? blocks.get(i).rawText()
                        : translatedBlock.trim());
            }
            assembled.put("contentMarkdown", md.toString());
        }

        return new TranslationExecutionResult(
                assembled,
                rawResult.aggregatedAiResult(),
                rawResult.totalChunks(),
                rawResult.skippedNonTranslatableBlocks(),
                rawResult.cacheHits());
    }

    private Map<String, String> translateBatchWithAdaptiveSplit(
            String sourceLanguage,
            String targetLanguage,
            Map<String, String> batch,
            String basePrompt,
            String contextNote,
            String checkpointScope,
            AiResult aggregated,
            int splitDepth) {
        if (batch.isEmpty()) {
            return Map.of();
        }
        String effectivePrompt = contextNote.isEmpty() ? basePrompt : basePrompt + contextNote;

        try {
            AiResult result = aiManager.translate(sourceLanguage, targetLanguage, batch, effectivePrompt)
                    .toCompletableFuture()
                    .join();
            if (result == null || result.contents == null) {
                throw new AiTranslationTruncatedException("AI 未返回翻译结果");
            }
            mergeAiResult(aggregated, result);

            Map<String, String> translated = new LinkedHashMap<>();
            for (Map.Entry<String, String> entry : batch.entrySet()) {
                String value = result.contents.getOrDefault(entry.getKey(), "");
                translated.put(entry.getKey(), value);
            }

            repairParagraphIssues(sourceLanguage, targetLanguage, batch, translated,
                    basePrompt, contextNote, aggregated);

            for (Map.Entry<String, String> entry : batch.entrySet()) {
                String key = entry.getKey();
                checkpointCache.put(checkpointScope, key, entry.getValue(), translated.get(key));
            }
            return translated;
        } catch (Throwable error) {
            Throwable cause = unwrapCause(error);
            if (cause instanceof AiRateLimitException rateLimit) {
                throw rateLimit;
            }
            if (cause instanceof AiConcurrencyLimitException concurrency) {
                throw concurrency;
            }

            if (isSplittableError(cause) && splitDepth < Math.max(1, maxSplitDepth)) {
                if (batch.size() > 1) {
                    log.warn("[流式翻译] 分段（{} 项）触发 {}，自适应二分重试（depth={}）",
                            batch.size(), cause.getClass().getSimpleName(), splitDepth + 1);
                    List<Map.Entry<String, String>> entries = new ArrayList<>(batch.entrySet());
                    int mid = entries.size() / 2;
                    Map<String, String> firstHalf = toOrderedMap(entries.subList(0, mid));
                    Map<String, String> secondHalf = toOrderedMap(entries.subList(mid, entries.size()));
                    Map<String, String> combined = new LinkedHashMap<>();
                    combined.putAll(translateBatchWithAdaptiveSplit(
                            sourceLanguage, targetLanguage, firstHalf, basePrompt, contextNote,
                            checkpointScope, aggregated, splitDepth + 1));
                    combined.putAll(translateBatchWithAdaptiveSplit(
                            sourceLanguage, targetLanguage, secondHalf, basePrompt, contextNote,
                            checkpointScope, aggregated, splitDepth + 1));
                    return combined;
                }

                Map.Entry<String, String> single = batch.entrySet().iterator().next();
                String key = single.getKey();
                String sourceText = single.getValue();
                OversizedSplit split = splitOversizedFieldWithSeparator(sourceText);
                if (split != null) {
                    log.warn("[流式翻译] 超大单段 {}（{} 字符）触发 {}，按行边界切分重试（depth={}）",
                            key, sourceText.length(), cause.getClass().getSimpleName(), splitDepth + 1);
                    Map<String, String> leftOut = translateBatchWithAdaptiveSplit(
                            sourceLanguage, targetLanguage, Map.of(key, split.first()),
                            basePrompt, contextNote, null, aggregated, splitDepth + 1);
                    Map<String, String> rightOut = translateBatchWithAdaptiveSplit(
                            sourceLanguage, targetLanguage, Map.of(key, split.second()),
                            basePrompt, contextNote, null, aggregated, splitDepth + 1);
                    String joined = nonBlankOrEmpty(leftOut.get(key))
                            + split.separator()
                            + nonBlankOrEmpty(rightOut.get(key));
                    checkpointCache.put(checkpointScope, key, sourceText, joined);
                    Map<String, String> singleResult = new LinkedHashMap<>();
                    singleResult.put(key, joined);
                    return singleResult;
                }
            }

            if (cause instanceof BadRequestException badRequest) {
                throw badRequest;
            }
            throw new BadRequestException("AI 翻译失败: " + safeMessage(cause));
        }
    }

    private void repairParagraphIssues(
            String sourceLanguage,
            String targetLanguage,
            Map<String, String> sourceBatch,
            Map<String, String> translatedBatch,
            String basePrompt,
            String contextNote,
            AiResult aggregated) {
        for (Map.Entry<String, String> entry : sourceBatch.entrySet()) {
            String key = entry.getKey();
            if (!key.startsWith("p_")) {
                continue;
            }
            String source = entry.getValue();
            String translated = translatedBatch.get(key);
            List<String> issues = verifyParagraphStructure(source, translated);
            if (issues.isEmpty()) {
                continue;
            }
            log.info("[流式翻译] 段落 {} 结构校验发现问题（{}），执行单段定向修复",
                    key, String.join("；", issues));
            String repairPrompt = basePrompt
                    + (contextNote.isEmpty() ? "" : contextNote)
                    + "\n上一次译文未通过结构校验：" + String.join("；", issues)
                    + "。请仅修正结构问题并重新输出完整 JSON。\n";
            try {
                AiResult repair = aiManager.translate(
                                sourceLanguage, targetLanguage, Map.of(key, source), repairPrompt)
                        .toCompletableFuture()
                        .join();
                if (repair == null || repair.contents == null) {
                    continue;
                }
                mergeAiResult(aggregated, repair);
                String repairedText = repair.contents.get(key);
                if (repairedText == null || repairedText.isBlank()) {
                    continue;
                }
                List<String> repairIssues = verifyParagraphStructure(source, repairedText);
                if (repairIssues.size() < issues.size() || repairIssues.isEmpty()) {
                    translatedBatch.put(key, repairedText);
                }
            } catch (Throwable error) {
                Throwable cause = unwrapCause(error);
                if (cause instanceof AiRateLimitException rateLimit) {
                    throw rateLimit;
                }
                if (cause instanceof AiConcurrencyLimitException concurrency) {
                    throw concurrency;
                }
                log.warn("[流式翻译] 段落 {} 定向修复失败，保留原译文: {}", key, safeMessage(cause));
            }
        }
    }

    public static boolean isNonTranslatableBlock(String rawText) {
        if (rawText == null || rawText.isBlank()) {
            return true;
        }
        String trimmed = rawText.trim();
        if (FENCED_CODE_ONLY.matcher(trimmed).matches()) {
            return true;
        }
        if (HORIZONTAL_RULE.matcher(trimmed).matches()) {
            return true;
        }
        if (DISPLAY_MATH_ONLY.matcher(trimmed).matches()) {
            return true;
        }
        if (BARE_URL_ONLY.matcher(trimmed).matches()) {
            return true;
        }
        if (SHORTCODE_ONLY.matcher(trimmed).matches()) {
            return true;
        }
        Matcher imageMatcher = IMAGE_ONLY.matcher(trimmed);
        if (imageMatcher.matches()) {
            String alt = imageMatcher.group(1) == null ? "" : imageMatcher.group(1).trim();
            if (alt.isEmpty() || FILENAME_ALT.matcher(alt).matches()) {
                return true;
            }
        }
        return false;
    }

    public static ChunkPlan planChunks(Map<String, String> fields, int maxChars, int maxFields) {
        if (fields == null || fields.isEmpty()) {
            return new ChunkPlan(List.of(), Map.of());
        }
        int safeMaxChars = Math.max(1, maxChars);
        int safeMaxFields = Math.max(1, maxFields);

        Map<String, String> passthrough = new LinkedHashMap<>();
        List<Map.Entry<String, String>> ordered = new ArrayList<>();

        for (Map.Entry<String, String> entry : fields.entrySet()) {
            if (METADATA_KEYS.contains(entry.getKey())) {
                ordered.add(entry);
            }
        }
        for (Map.Entry<String, String> entry : fields.entrySet()) {
            String key = entry.getKey();
            if (METADATA_KEYS.contains(key)) {
                continue;
            }
            String value = entry.getValue() == null ? "" : entry.getValue();
            if (isNonTranslatableBlock(value)) {
                passthrough.put(key, value);
            } else {
                ordered.add(entry);
            }
        }

        List<Map<String, String>> chunks = new ArrayList<>();
        Map<String, String> current = new LinkedHashMap<>();
        int currentChars = 0;

        for (Map.Entry<String, String> entry : ordered) {
            String key = entry.getKey();
            String value = entry.getValue() == null ? "" : entry.getValue();
            int len = value.length();

            if (!current.isEmpty()
                    && (current.size() >= safeMaxFields || currentChars + len > safeMaxChars)) {
                chunks.add(current);
                current = new LinkedHashMap<>();
                currentChars = 0;
            }

            current.put(key, value);
            currentChars += len;

            if (len > safeMaxChars) {
                chunks.add(current);
                current = new LinkedHashMap<>();
                currentChars = 0;
            }
        }

        if (!current.isEmpty()) {
            chunks.add(current);
        }

        return new ChunkPlan(chunks, passthrough);
    }

    public static List<String> splitOversizedField(String text) {
        OversizedSplit split = splitOversizedFieldWithSeparator(text);
        if (split == null) {
            return text == null ? List.of() : List.of(text);
        }
        return List.of(split.first(), split.second());
    }

    private static OversizedSplit splitOversizedFieldWithSeparator(String text) {
        if (text == null || text.length() <= MIN_SPLITTABLE_FIELD_CHARS || !text.contains("\n")) {
            return null;
        }
        int midpoint = text.length() / 2;
        int bestSplit = findBestSplitOutsideFences(text, midpoint, true);
        String separator = "\n\n";
        if (bestSplit < 0) {
            bestSplit = findBestSplitOutsideFences(text, midpoint, false);
            separator = "\n";
        }
        if (bestSplit <= 0 || bestSplit + separator.length() >= text.length()) {
            return null;
        }
        String first = text.substring(0, bestSplit);
        String second = text.substring(bestSplit + separator.length());
        if (first.isBlank() || second.isBlank()) {
            return null;
        }
        return new OversizedSplit(first, separator, second);
    }

    private static int findBestSplitOutsideFences(String text, int midpoint, boolean blankLineOnly) {
        int bestIndex = -1;
        int bestDistance = Integer.MAX_VALUE;
        boolean inFence = false;
        String fenceMarker = null;

        int pos = 0;
        int len = text.length();
        while (pos < len) {
            int lineEnd = text.indexOf('\n', pos);
            if (lineEnd < 0) {
                break;
            }
            String line = text.substring(pos, lineEnd);
            String trimmed = line.trim();
            if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
                String marker = trimmed.substring(0, 3);
                if (!inFence) {
                    inFence = true;
                    fenceMarker = marker;
                } else if (marker.equals(fenceMarker)) {
                    inFence = false;
                    fenceMarker = null;
                }
            }
            if (!inFence) {
                if (blankLineOnly) {
                    if (lineEnd + 1 < len && text.charAt(lineEnd + 1) == '\n') {
                        int distance = Math.abs(lineEnd - midpoint);
                        if (distance < bestDistance) {
                            bestDistance = distance;
                            bestIndex = lineEnd;
                        }
                    }
                } else {
                    int distance = Math.abs(lineEnd - midpoint);
                    if (distance < bestDistance) {
                        bestDistance = distance;
                        bestIndex = lineEnd;
                    }
                }
            }
            pos = lineEnd + 1;
        }
        return bestIndex;
    }

    public static List<String> verifyParagraphStructure(String source, String translated) {
        List<String> issues = new ArrayList<>(MarkdownTranslationGuard.verify(source, translated));
        if (source != null) {
            String trimmed = source.trim();
            if (trimmed.length() <= 32 || !HAS_PROSE_LETTER.matcher(trimmed).find()) {
                issues.remove("译文与原文相同");
            }
        }
        return issues;
    }

    static boolean isSplittableError(Throwable cause) {
        if (cause == null) {
            return false;
        }
        if (cause instanceof AiStreamTimeoutException
                || cause instanceof AiTranslationTruncatedException
                || cause instanceof TimeoutException
                || cause instanceof HttpTimeoutException
                || cause instanceof SocketTimeoutException) {
            return true;
        }
        String message = cause.getMessage();
        if (message == null || message.isBlank()) {
            return false;
        }
        String lower = message.toLowerCase(Locale.ROOT);
        return lower.contains("timeout")
                || lower.contains("timed out")
                || lower.contains("超时")
                || lower.contains("截断")
                || lower.contains("truncated")
                || lower.contains("解析 ai 翻译响应失败")
                || lower.contains("缺少字段");
    }

    private String resolveBasePrompt() {
        if (settings != null) {
            try {
                String configured = settings.textNonBlank(SettingKey.AI_TRANSLATION, "prompt");
                if (configured != null && !configured.isBlank()) {
                    return configured;
                }
            } catch (Exception ignored) {
                // Fall back to default prompt when running outside full settings bootstrap.
            }
        }
        return TranslationPrompt.DEFAULT_PROMPT;
    }

    private static String buildContextNote(String sourceTitle, String translatedTitle,
                                           String previousTail) {
        StringBuilder note = new StringBuilder();
        note.append("\n上下文参考（仅用于保持术语与语气一致，不要在输出 JSON 中包含这些参考内容）：\n");
        if (sourceTitle != null && !sourceTitle.isBlank()) {
            note.append("- 文章原标题：").append(sourceTitle.trim()).append('\n');
        }
        if (translatedTitle != null && !translatedTitle.isBlank()) {
            note.append("- 文章译标题：").append(translatedTitle.trim()).append('\n');
        }
        if (previousTail != null && !previousTail.isBlank()) {
            note.append("- 上一段译文末尾：").append(previousTail.trim()).append('\n');
        }
        note.append("输入：\n");
        return note.toString();
    }

    private static String lastParagraphTail(Map<String, String> chunk,
                                            Map<String, String> mergedFields,
                                            String fallback) {
        String tail = fallback;
        for (String key : chunk.keySet()) {
            if (!key.startsWith("p_")) {
                continue;
            }
            String value = mergedFields.get(key);
            if (value == null || value.isBlank()) {
                continue;
            }
            String trimmed = value.trim();
            tail = trimmed.length() <= PREVIOUS_TAIL_CHARS
                    ? trimmed
                    : trimmed.substring(trimmed.length() - PREVIOUS_TAIL_CHARS);
        }
        return tail;
    }

    private static void mergeAiResult(AiResult target, AiResult part) {
        if (target == null || part == null) {
            return;
        }
        target.addUsage(part.inputTokens, part.outputTokens, part.totalTokens);
        if ((target.provider == null || target.provider.isBlank())
                && part.provider != null && !part.provider.isBlank()) {
            target.provider = part.provider;
        }
        if ((target.modelId == null || target.modelId.isBlank())
                && part.modelId != null && !part.modelId.isBlank()) {
            target.modelId = part.modelId;
        }
    }

    private static Map<String, String> toOrderedMap(List<Map.Entry<String, String>> entries) {
        Map<String, String> map = new LinkedHashMap<>();
        for (Map.Entry<String, String> entry : entries) {
            map.put(entry.getKey(), entry.getValue());
        }
        return map;
    }

    private static void notifyProgress(ProgressListener listener,
                                       int completedChunks, int totalChunks,
                                       int completedFields, int totalFields,
                                       String message) {
        if (listener == null) {
            return;
        }
        try {
            listener.onProgress(completedChunks, totalChunks, completedFields, totalFields, message);
        } catch (Exception ignored) {
            // Progress reporting must not break translation execution.
        }
    }

    private static String nonBlankOrEmpty(String value) {
        return value == null ? "" : value;
    }

    private static Throwable unwrapCause(Throwable error) {
        Throwable cause = error;
        while ((cause instanceof CompletionException || cause instanceof ExecutionException)
                && cause.getCause() != null) {
            cause = cause.getCause();
        }
        return cause;
    }

    private static String safeMessage(Throwable error) {
        String message = error == null ? null : error.getMessage();
        if (message == null || message.isBlank()) {
            return "未知错误";
        }
        return message.length() > 300 ? message.substring(0, 300) : message;
    }

    static final class TranslationCheckpointCache {
        private final int maxScopes;
        private final Duration ttl;
        private final Map<String, ScopeEntry> scopes;

        TranslationCheckpointCache(int maxScopes, Duration ttl) {
            this.maxScopes = Math.max(1, maxScopes);
            this.ttl = ttl;
            this.scopes = Collections.synchronizedMap(
                    new LinkedHashMap<>(16, 0.75f, true) {
                        @Override
                        protected boolean removeEldestEntry(Map.Entry<String, ScopeEntry> eldest) {
                            return size() > TranslationCheckpointCache.this.maxScopes;
                        }
                    });
        }

        String get(String scope, String fieldKey, String sourceValue) {
            if (scope == null || scope.isBlank() || fieldKey == null) {
                return null;
            }
            synchronized (scopes) {
                ScopeEntry entry = scopes.get(scope);
                if (entry == null) {
                    return null;
                }
                if (entry.isExpired(ttl)) {
                    scopes.remove(scope);
                    return null;
                }
                return entry.values.get(cacheKey(fieldKey, sourceValue));
            }
        }

        void put(String scope, String fieldKey, String sourceValue, String translatedValue) {
            if (scope == null || scope.isBlank() || fieldKey == null || translatedValue == null) {
                return;
            }
            synchronized (scopes) {
                ScopeEntry entry = scopes.get(scope);
                if (entry == null || entry.isExpired(ttl)) {
                    entry = new ScopeEntry();
                    scopes.put(scope, entry);
                }
                entry.touch();
                entry.values.put(cacheKey(fieldKey, sourceValue), translatedValue);
            }
        }

        void evict(String scope) {
            if (scope == null || scope.isBlank()) {
                return;
            }
            synchronized (scopes) {
                scopes.remove(scope);
            }
        }

        private static String cacheKey(String fieldKey, String sourceValue) {
            return fieldKey + ":" + MarkdownParagraphHelper.hash(sourceValue);
        }

        private static final class ScopeEntry {
            final Map<String, String> values = new LinkedHashMap<>();
            Instant updatedAt = Instant.now();

            void touch() {
                updatedAt = Instant.now();
            }

            boolean isExpired(Duration ttl) {
                return Duration.between(updatedAt, Instant.now()).compareTo(ttl) > 0;
            }
        }
    }
}
