package com.biliwind.blog.common.helper;

import com.biliwind.blog.model.CoverMeta;
import org.junit.jupiter.api.Test;

import java.util.LinkedHashMap;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

class PostCoverImageHelperTest {

    @Test
    void shouldUseTheFirstMarkdownImage() {
        String markdown = "Intro text\n\n![cover](/uploads/a.webp)\n\n![later](/uploads/b.webp)";
        assertEquals("/uploads/a.webp", PostCoverImageHelper.firstImageUrl(markdown));
    }

    @Test
    void shouldRespectDocumentOrderAcrossMarkdownAndHtmlImages() {
        String htmlFirst = "<img src=\"/uploads/html.webp\">\n![md](/uploads/md.webp)";
        String markdownFirst = "![md](/uploads/md.webp)\n<img src=\"/uploads/html.webp\">";

        assertEquals("/uploads/html.webp", PostCoverImageHelper.firstImageUrl(htmlFirst));
        assertEquals("/uploads/md.webp", PostCoverImageHelper.firstImageUrl(markdownFirst));
    }

    @Test
    void shouldIgnoreHiddenBlocksCodeAndDisallowedHosts() {
        String markdown = "[hide-text id=\"1\"]![secret](/uploads/secret.webp)[/hide-text]\n"
                + "```\n![code](/uploads/code.webp)\n```\n"
                + "`![inline](/uploads/inline.webp)`\n"
                + "![remote](https://evil.example/cover.webp)\n"
                + "![real](/uploads/real.webp)";

        assertEquals("/uploads/real.webp", PostCoverImageHelper.firstImageUrl(markdown));
    }

    @Test
    void shouldFallBackToAnotherTranslationWhenPreferredLanguageHasNoImage() {
        Map<String, String> content = new LinkedHashMap<>();
        content.put("zh-cn", "只有文字，没有图片。");
        content.put("en-us", "Text only here too.\n\n![cover](/uploads/en-cover.webp)");

        assertEquals("/uploads/en-cover.webp",
                PostCoverImageHelper.firstImageUrl(content, "zh-cn"));
    }

    @Test
    void shouldReturnNullWhenNoRenderableImageExists() {
        assertNull(PostCoverImageHelper.firstImageUrl((String) null));
        assertNull(PostCoverImageHelper.firstImageUrl("plain text only"));
        assertNull(PostCoverImageHelper.firstImageUrl(Map.of(), "zh-cn"));
    }

    @Test
    void shouldResolveCoverImageInfoWithFallback() {
        PostCoverImageHelper.CoverImageInfo info =
                new PostCoverImageHelper.CoverImageInfo("/uploads/a.webp", "someThumbHash");
        PostCoverImageHelper.CoverImageInfo resolved =
                PostCoverImageHelper.resolveCoverImageInfo(null, "zh-cn", info);
        assertEquals("/uploads/a.webp", resolved.url());
        assertEquals("someThumbHash", resolved.thumbhash());
    }

    @Test
    void shouldPreferManualImageCoverOverFeaturedAndBodyImages() {
        CoverMeta meta = new CoverMeta("image", "/uploads/manual.webp", null, null, 1L, null);
        PostCoverImageHelper.CoverImageInfo featured =
                new PostCoverImageHelper.CoverImageInfo("/uploads/featured.webp", "th");
        Map<String, String> content = Map.of("zh-cn", "![body](/uploads/body.webp)");

        PostCoverImageHelper.CoverInfo resolved =
                PostCoverImageHelper.resolveCoverInfo(meta, content, "zh-cn", featured);

        assertEquals("image", resolved.type());
        assertEquals("/uploads/manual.webp", resolved.imageUrl());
        assertNull(resolved.videoUrl());
        assertFalse(resolved.isVideo());
        assertTrue(resolved.hasCover());
    }

    @Test
    void shouldResolveManualVideoCoverWithAndWithoutPoster() {
        CoverMeta withPoster = new CoverMeta(
                "video", null, "/uploads/demo.mp4", "/uploads/poster.jpg", null, null);
        PostCoverImageHelper.CoverInfo resolvedWithPoster =
                PostCoverImageHelper.resolveCoverInfo(withPoster, Map.of(), "zh-cn", null);

        assertEquals("video", resolvedWithPoster.type());
        assertEquals("/uploads/demo.mp4", resolvedWithPoster.videoUrl());
        assertEquals("/uploads/poster.jpg", resolvedWithPoster.imageUrl());
        assertTrue(resolvedWithPoster.isVideo());
        assertTrue(resolvedWithPoster.hasCover());

        CoverMeta withoutPoster = new CoverMeta(
                "video", null, "/uploads/demo.mp4", null, null, null);
        PostCoverImageHelper.CoverInfo resolvedWithoutPoster =
                PostCoverImageHelper.resolveCoverInfo(withoutPoster, Map.of(), "zh-cn", null);

        assertEquals("video", resolvedWithoutPoster.type());
        assertEquals("/uploads/demo.mp4", resolvedWithoutPoster.videoUrl());
        assertNull(resolvedWithoutPoster.imageUrl());
        assertTrue(resolvedWithoutPoster.isVideo());
        assertTrue(resolvedWithoutPoster.hasCover());
    }

    @Test
    void shouldFallbackToBodyImageWhenCoverIsAutoOrDisallowedHost() {
        Map<String, String> content = Map.of("zh-cn", "![body](/uploads/body.webp)");

        CoverMeta autoMeta = new CoverMeta("auto", null, null, null, null, null);
        PostCoverImageHelper.CoverInfo autoResolved =
                PostCoverImageHelper.resolveCoverInfo(autoMeta, content, "zh-cn", null);
        assertEquals("image", autoResolved.type());
        assertEquals("/uploads/body.webp", autoResolved.imageUrl());

        CoverMeta evilVideo = new CoverMeta(
                "video", null, "https://evil.example/a.mp4", "https://evil.example/p.jpg", null, null);
        PostCoverImageHelper.CoverInfo evilResolved =
                PostCoverImageHelper.resolveCoverInfo(evilVideo, content, "zh-cn", null);
        assertEquals("image", evilResolved.type());
        assertEquals("/uploads/body.webp", evilResolved.imageUrl());
        assertFalse(evilResolved.isVideo());
    }
}
