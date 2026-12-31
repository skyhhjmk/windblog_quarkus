package com.biliwind.blog.service;

import com.biliwind.blog.service.ai.AiManager;
import com.biliwind.blog.service.ai.AiRateLimitException;
import com.biliwind.blog.service.ai.AiResult;
import com.biliwind.blog.service.ai.AiStreamTimeoutException;
import com.biliwind.blog.service.ai.AiTranslationTruncatedException;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ArticleTranslationEngineTest {

    @Test
    void detectsNonTranslatableBlocksAndKeepsProseAndDescriptiveImages() {
        assertTrue(ArticleTranslationEngine.isNonTranslatableBlock("```java\nint x = 1;\n```"));
        assertTrue(ArticleTranslationEngine.isNonTranslatableBlock("~~~\necho hi\n~~~"));
        assertTrue(ArticleTranslationEngine.isNonTranslatableBlock("---"));
        assertTrue(ArticleTranslationEngine.isNonTranslatableBlock("$$\na^2 + b^2 = c^2\n$$"));
        assertTrue(ArticleTranslationEngine.isNonTranslatableBlock("https://example.com/docs"));
        assertTrue(ArticleTranslationEngine.isNonTranslatableBlock("[store-item id=42]"));
        assertTrue(ArticleTranslationEngine.isNonTranslatableBlock("[text-template slug=\"cta\"]"));
        assertTrue(ArticleTranslationEngine.isNonTranslatableBlock("![](/uploads/a.png)"));
        assertTrue(ArticleTranslationEngine.isNonTranslatableBlock("![screenshot-1.png](/uploads/a.png)"));

        assertFalse(ArticleTranslationEngine.isNonTranslatableBlock("![系统架构流程图](/uploads/arch.png)"));
        assertFalse(ArticleTranslationEngine.isNonTranslatableBlock("这是一段需要翻译的正文。"));
        assertFalse(ArticleTranslationEngine.isNonTranslatableBlock("## 部署指南"));
    }

    @Test
    void packsShortArticleIntoSingleChunkAndSplitsLongArticleWithContext() {
        Map<String, String> shortFields = new LinkedHashMap<>();
        shortFields.put("title", "短文标题");
        shortFields.put("p_0", "短文第一段");
        shortFields.put("p_1", "```bash\necho hi\n```");

        ArticleTranslationEngine.ChunkPlan shortPlan =
                ArticleTranslationEngine.planChunks(shortFields, 3500, 12);
        assertEquals(1, shortPlan.chunks().size());
        assertEquals(1, shortPlan.passthroughFields().size());
        assertTrue(shortPlan.passthroughFields().containsKey("p_1"));

        Map<String, String> longFields = new LinkedHashMap<>();
        longFields.put("title", "长文标题");
        for (int i = 0; i < 6; i++) {
            longFields.put("p_" + i, "段落" + i + "：" + "内容".repeat(40));
        }

        List<String> prompts = new ArrayList<>();
        ArticleTranslationEngine engine = engineWith(new AiManager() {
            @Override
            public CompletionStage<AiResult> translate(String src, String dst,
                                                       Map<String, String> fields,
                                                       String promptTemplate) {
                prompts.add(promptTemplate == null ? "" : promptTemplate);
                AiResult result = new AiResult();
                fields.forEach((k, v) -> result.contents.put(k, "EN(" + k + "): " + v));
                result.addUsage(10, 20, 30);
                return CompletableFuture.completedFuture(result);
            }
        });
        engine.chunkMaxChars = 220;
        engine.chunkMaxFields = 3;

        List<String> progressMessages = new ArrayList<>();
        ArticleTranslationEngine.TranslationExecutionResult out = engine.translateFields(
                "zh-cn", "en-US", longFields, "长文标题", "scope-long",
                (doneChunks, totalChunks, doneFields, totalFields, msg) -> progressMessages.add(msg));

        assertTrue(out.totalChunks() >= 3);
        assertTrue(prompts.size() >= 3);
        assertTrue(prompts.get(1).contains("文章原标题：长文标题"));
        assertTrue(prompts.get(1).contains("文章译标题：EN(title): 长文标题"));
        assertTrue(prompts.get(1).contains("上一段译文末尾："));
        assertEquals(out.totalChunks() * 30, out.aggregatedAiResult().totalTokens);
        assertFalse(progressMessages.isEmpty());
    }

    @Test
    void adaptivelyBisectsBatchOnTimeoutOrTruncation() {
        Map<String, String> fields = new LinkedHashMap<>();
        fields.put("p_0", "第一段内容。");
        fields.put("p_1", "第二段内容。");
        fields.put("p_2", "第三段内容。");
        fields.put("p_3", "第四段内容。");

        List<Integer> callSizes = new ArrayList<>();
        ArticleTranslationEngine engine = engineWith(new AiManager() {
            @Override
            public CompletionStage<AiResult> translate(String src, String dst,
                                                       Map<String, String> batch,
                                                       String promptTemplate) {
                callSizes.add(batch.size());
                if (batch.size() == 4) {
                    return CompletableFuture.failedFuture(new AiStreamTimeoutException("stream idle"));
                }
                if (batch.size() == 2 && batch.containsKey("p_2")) {
                    return CompletableFuture.failedFuture(new AiTranslationTruncatedException("length"));
                }
                AiResult result = new AiResult();
                batch.forEach((k, v) -> result.contents.put(k, "Translated " + k));
                return CompletableFuture.completedFuture(result);
            }
        });

        ArticleTranslationEngine.TranslationExecutionResult out = engine.translateFields(
                "zh-cn", "en-US", fields, null, null, null);

        assertEquals("Translated p_0", out.fields().get("p_0"));
        assertEquals("Translated p_1", out.fields().get("p_1"));
        assertEquals("Translated p_2", out.fields().get("p_2"));
        assertEquals("Translated p_3", out.fields().get("p_3"));
        assertEquals(List.of(4, 2, 2, 1, 1), callSizes);
    }

    @Test
    void splitsOversizedSingleFieldAlongLineBoundaryWhenTruncated() {
        StringBuilder oversized = new StringBuilder();
        for (int i = 0; i < 80; i++) {
            oversized.append("第 ").append(i).append(" 行说明文本，")
                    .append("用于模拟单段超长内容的翻译截断重试，确保触发行边界切分。").append("\n\n");
        }
        String block = oversized.toString().trim();

        AtomicInteger calls = new AtomicInteger();
        ArticleTranslationEngine engine = engineWith(new AiManager() {
            @Override
            public CompletionStage<AiResult> translate(String src, String dst,
                                                       Map<String, String> batch,
                                                       String promptTemplate) {
                int n = calls.incrementAndGet();
                String text = batch.get("p_0");
                if (text.length() > 1500) {
                    return CompletableFuture.failedFuture(new AiTranslationTruncatedException("truncated"));
                }
                AiResult result = new AiResult();
                result.contents.put("p_0", "PART-" + n + ":" + text.length());
                return CompletableFuture.completedFuture(result);
            }
        });

        ArticleTranslationEngine.TranslationExecutionResult out = engine.translateFields(
                "zh-cn", "en-US", Map.of("p_0", block), null, null, null);

        assertTrue(calls.get() >= 3);
        assertTrue(out.fields().get("p_0").contains("\n\n"));
        assertTrue(out.fields().get("p_0").startsWith("PART-"));
    }

    @Test
    void doesNotBisectOnRateLimitAndResumesFromCheckpointCache() {
        Map<String, String> fields = new LinkedHashMap<>();
        fields.put("p_0", "第一段内容需要缓存。");
        fields.put("p_1", "第二段内容在第一次限流。");

        AtomicInteger p0Calls = new AtomicInteger();
        AtomicInteger p1Calls = new AtomicInteger();
        ArticleTranslationEngine engine = engineWith(new AiManager() {
            @Override
            public CompletionStage<AiResult> translate(String src, String dst,
                                                       Map<String, String> batch,
                                                       String promptTemplate) {
                if (batch.containsKey("p_0")) {
                    p0Calls.incrementAndGet();
                }
                if (batch.containsKey("p_1")) {
                    if (p1Calls.incrementAndGet() == 1) {
                        return CompletableFuture.failedFuture(new AiRateLimitException("provider", 30));
                    }
                }
                AiResult result = new AiResult();
                batch.forEach((k, v) -> result.contents.put(k, "Cached EN " + k));
                return CompletableFuture.completedFuture(result);
            }
        });
        engine.chunkMaxFields = 1;

        assertThrows(AiRateLimitException.class, () ->
                engine.translateFields("zh-cn", "en-US", fields, null, "post:9:rev:1:en-us", null));
        assertEquals(1, p0Calls.get());
        assertEquals(1, p1Calls.get());

        // Retry with the same checkpointScope: p_0 comes from cache, only p_1 is called.
        ArticleTranslationEngine.TranslationExecutionResult retried =
                engine.translateFields("zh-cn", "en-US", fields, null, "post:9:rev:1:en-us", null);
        assertEquals(1, p0Calls.get(), "已完成分段应从 checkpoint 复用");
        assertEquals(2, p1Calls.get());
        assertEquals(1, retried.cacheHits());
        assertEquals("Cached EN p_0", retried.fields().get("p_0"));
        assertEquals("Cached EN p_1", retried.fields().get("p_1"));

        engine.evictCheckpoint("post:9:rev:1:en-us");
    }

    @Test
    void performsTargetedRepairOnlyForStructurallyBrokenBlock() {
        Map<String, String> fields = new LinkedHashMap<>();
        fields.put("p_0", "访问 [文档](https://example.com/docs) 获取帮助。");
        fields.put("p_1", "这一段结构完全正常。");

        List<Map<String, String>> calls = new ArrayList<>();
        ArticleTranslationEngine engine = engineWith(new AiManager() {
            @Override
            public CompletionStage<AiResult> translate(String src, String dst,
                                                       Map<String, String> batch,
                                                       String promptTemplate) {
                calls.add(new LinkedHashMap<>(batch));
                AiResult result = new AiResult();
                if (batch.size() == 2) {
                    // Drop URL in p_0; p_1 is valid.
                    result.contents.put("p_0", "Visit docs for help.");
                    result.contents.put("p_1", "This paragraph is completely fine.");
                } else {
                    result.contents.put("p_0", "Visit [docs](https://example.com/docs) for help.");
                }
                return CompletableFuture.completedFuture(result);
            }
        });

        ArticleTranslationEngine.TranslationExecutionResult out = engine.translateFields(
                "zh-cn", "en-US", fields, null, null, null);

        assertEquals(2, calls.size());
        assertEquals(1, calls.get(1).size());
        assertTrue(calls.get(1).containsKey("p_0"));
        assertEquals("Visit [docs](https://example.com/docs) for help.", out.fields().get("p_0"));
        assertEquals("This paragraph is completely fine.", out.fields().get("p_1"));
    }

    private static ArticleTranslationEngine engineWith(AiManager manager) {
        ArticleTranslationEngine engine = new ArticleTranslationEngine();
        engine.aiManager = manager;
        return engine;
    }
}
