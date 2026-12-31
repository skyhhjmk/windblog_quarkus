package com.biliwind.blog.service;

import org.junit.jupiter.api.Test;

import java.util.LinkedHashMap;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class PostAutoSeoServiceTest {

    @Test
    void detectsMissingSeoFieldsCaseInsensitively() {
        assertTrue(PostAutoSeoService.hasMissingSeo(
                Map.of("zh-cn", "标题"),
                Map.of("zh-cn", "描述"),
                Map.of(),
                "zh-CN"));

        assertFalse(PostAutoSeoService.hasMissingSeo(
                Map.of("en-us", "Title"),
                Map.of("en-US", "Description"),
                Map.of("EN-US", "k1, k2"),
                "en-US"));
    }

    @Test
    void appliesFieldsWithoutOverwritingExistingValuesUnlessRequested() {
        Map<String, String> target = new LinkedHashMap<>();
        target.put("zh-cn", "已有标题");

        PostAutoSeoService.applyField(target, "zh-CN", "新标题", false);
        assertEquals("已有标题", target.get("zh-cn"));

        PostAutoSeoService.applyField(target, "zh-CN", "新标题", true);
        assertEquals("新标题", target.get("zh-cn"));
        assertEquals(1, target.size());

        PostAutoSeoService.applyField(target, "en-US", "English Title", false);
        assertEquals("English Title", target.get("en-US"));
    }
}
