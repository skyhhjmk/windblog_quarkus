package com.biliwind.blog.common.helper;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * MarkdownHelper 单元测试
 * 测试 Markdown 转 HTML 功能
 */
class MarkdownHelperTest {

    @Test
    void shouldConvertSimpleMarkdownToHtml() {
        String markdown = "# Hello World";
        String html = MarkdownHelper.toHtml(markdown);

        assertTrue(html.contains("<h1>"));
        assertTrue(html.contains("Hello World"));
        assertTrue(html.contains("</h1>"));
    }

    @Test
    void shouldConvertParagraphToHtml() {
        String markdown = "This is a paragraph.";
        String html = MarkdownHelper.toHtml(markdown);

        assertTrue(html.contains("<p>"));
        assertTrue(html.contains("This is a paragraph."));
        assertTrue(html.contains("</p>"));
    }

    @Test
    void shouldConvertBoldTextToHtml() {
        String markdown = "**bold text**";
        String html = MarkdownHelper.toHtml(markdown);

        assertTrue(html.contains("<strong>"));
        assertTrue(html.contains("bold text"));
        assertTrue(html.contains("</strong>"));
    }

    @Test
    void shouldConvertItalicTextToHtml() {
        String markdown = "*italic text*";
        String html = MarkdownHelper.toHtml(markdown);

        assertTrue(html.contains("<em>"));
        assertTrue(html.contains("italic text"));
        assertTrue(html.contains("</em>"));
    }

    @Test
    void shouldConvertLinkToHtml() {
        String markdown = "[link text](https://example.com)";
        String html = MarkdownHelper.toHtml(markdown);

        assertTrue(html.contains("<a "));
        assertTrue(html.contains("href=\"https://example.com\""));
        assertTrue(html.contains("link text"));
    }

    @Test
    void shouldConvertCodeBlockToHtml() {
        String markdown = "```\ncode block\n```";
        String html = MarkdownHelper.toHtml(markdown);

        assertTrue(html.contains("<pre>"));
        assertTrue(html.contains("<code>"));
    }

    @Test
    void shouldConvertInlineCodeToHtml() {
        String markdown = "`inline code`";
        String html = MarkdownHelper.toHtml(markdown);

        assertTrue(html.contains("<code>"));
        assertTrue(html.contains("inline code"));
    }

    @Test
    void shouldConvertListToHtml() {
        String markdown = "- item 1\n- item 2\n- item 3";
        String html = MarkdownHelper.toHtml(markdown);

        assertTrue(html.contains("<ul>"));
        assertTrue(html.contains("<li>"));
        assertTrue(html.contains("item 1"));
    }

    @Test
    void shouldConvertOrderedListToHtml() {
        String markdown = "1. first\n2. second\n3. third";
        String html = MarkdownHelper.toHtml(markdown);

        assertTrue(html.contains("<ol>"));
        assertTrue(html.contains("<li>"));
        assertTrue(html.contains("first"));
    }

    @Test
    void shouldRenderGfmTableWithAlignmentAndEscapedPipe() {
        String markdown = """
                | 项目 | 结论 | 备注 |
                | :--- | :---: | ---: |
                | 渲染 | 正常 | `A|B` |
                """;

        String html = MarkdownHelper.toHtml(markdown);

        assertTrue(html.contains("<table>"));
        assertTrue(html.contains("<thead>"));
        assertTrue(html.contains("align=\"center\""));
        assertTrue(html.contains("<code>A|B</code>"));
    }

    @Test
    void shouldReturnEmptyStringForNullInput() {
        String html = MarkdownHelper.toHtml(null);

        assertEquals("", html);
    }

    @Test
    void shouldReturnEmptyStringForEmptyInput() {
        String html = MarkdownHelper.toHtml("");

        assertEquals("", html);
    }

    @Test
    void shouldReturnEmptyStringForBlankInput() {
        String html = MarkdownHelper.toHtml("   \n\t  ");

        assertEquals("", html);
    }

    @Test
    void shouldConvertComplexMarkdownToHtml() {
        String markdown = """
                # Title
                
                This is a paragraph with **bold** and *italic* text.
                
                ## Section
                
                - Item 1
                - Item 2
                
                [Link](https://example.com)
                """;
        String html = MarkdownHelper.toHtml(markdown);

        assertTrue(html.contains("<h1>"));
        assertTrue(html.contains("<h2>"));
        assertTrue(html.contains("<ul>"));
        assertTrue(html.contains("<strong>"));
        assertTrue(html.contains("<em>"));
        assertTrue(html.contains("<a "));
    }

    @Test
    void shouldConvertBlockquoteToHtml() {
        String markdown = "> This is a quote";
        String html = MarkdownHelper.toHtml(markdown);

        assertTrue(html.contains("<blockquote>"));
        assertTrue(html.contains("This is a quote"));
    }

    @Test
    void shouldConvertHorizontalRuleToHtml() {
        String markdown = "---";
        String html = MarkdownHelper.toHtml(markdown);

        assertTrue(html.contains("<hr"));
    }

    @Test
    void shouldConvertCustomContainerWithAttributesToHtml() {
        String markdown = "::: detailed {group=踩坑, title=\"深度分析\"}\n踩坑记录在这里\n::: /detailed";
        String html = MarkdownHelper.toHtml(markdown);

        assertTrue(html.contains("class=\"custom-block block-detailed\""));
        assertTrue(html.contains("data-name=\"detailed\""));
        assertTrue(html.contains("data-group=\"踩坑\""));
        assertTrue(html.contains("data-title=\"深度分析\""));
        assertTrue(html.contains("data-block-id=\"block-"));
        assertTrue(html.contains("踩坑记录在这里"));
    }

    @Test
    void shouldRenderArticleReferenceCardWithPortableInternalLink() {
        String html = MarkdownHelper.toHtml("::: article\n[相关文章](/post/reference-target)\n\n可选的介绍文字\n::: /article");
        var doc = org.jsoup.Jsoup.parseBodyFragment(html);
        var card = doc.selectFirst(".article-reference-card");
        assertTrue(card != null);
        assertEquals("/post/reference-target", card.selectFirst("a").attr("href"));
        assertEquals("相关文章", card.selectFirst("a").text());
        assertTrue(card.text().contains("可选的介绍文字"));
        org.junit.jupiter.api.Assertions.assertFalse(card.hasClass("custom-block"));
    }

    @Test
    void shouldKeepFollowingProseAndAdjacentCardsOutsideReference() {
        String html = MarkdownHelper.toHtml("before\n\n::: article\n[First](/post/first)\n::: /article\n\nafter\n\n::: article\n[Second](/post/second)\n::: /article\n\nlast");
        var doc = org.jsoup.Jsoup.parseBodyFragment(html);
        var cards = doc.select(".article-reference-card");
        assertEquals(2, cards.size());
        assertEquals("First", cards.get(0).text());
        assertEquals("Second", cards.get(1).text());
        assertEquals("after", cards.get(0).nextElementSibling().text());
        assertEquals("last", cards.get(1).nextElementSibling().text());
    }

    @Test
    void shouldKeepContainerEndMarkerInsideCodeFenceLiteral() {
        String html = MarkdownHelper.toHtml("::: article\n[Title](/post/title)\n\n```text\n::: /article\n```\n\ninside\n::: /article\n\noutside");
        var card = org.jsoup.Jsoup.parseBodyFragment(html).selectFirst(".article-reference-card");
        assertTrue(card != null);
        assertEquals("::: /article", card.selectFirst("code").text());
        assertTrue(card.text().contains("inside"));
        assertEquals("outside", card.nextElementSibling().text());
    }

    @Test
    void shouldKeepReferenceSyntaxLiteralInsideCodeFenceAndSanitizeReferenceLinks() {
        String fenced = MarkdownHelper.toHtml("```markdown\n::: article\n[标题](/post/example)\n::: /article\n```");
        assertTrue(org.jsoup.Jsoup.parseBodyFragment(fenced).select(".article-reference-card").isEmpty());
        String unsafe = MarkdownHelper.toHtml("::: article\n[坏链接](javascript:alert(1))\n<script>alert(1)</script>\n::: /article");
        var card = org.jsoup.Jsoup.parseBodyFragment(unsafe).selectFirst(".article-reference-card");
        assertTrue(card != null);
        assertTrue(card.select("a[href],script").isEmpty());
    }

    @Test
    void shouldRemoveMarkdownHtmlScriptStyleSvgAndUnsafeImagePayloads() {
        String markdown = "<script>alert(1)</script><div style=\"background:url(https://evil.example)\">text</div>\n\n"
                + "<svg onload=alert(1)><path /></svg>\n\n"
                + "![x](data:image/svg+xml;base64,AAAA)\n\n"
                + "[bad](javascript:alert(1))";

        String html = MarkdownHelper.toHtml(markdown);

        org.junit.jupiter.api.Assertions.assertFalse(html.contains("<script"));
        org.junit.jupiter.api.Assertions.assertFalse(html.contains("style="));
        org.junit.jupiter.api.Assertions.assertFalse(html.contains("onload"));
        org.junit.jupiter.api.Assertions.assertFalse(html.contains("data:image"));
        org.junit.jupiter.api.Assertions.assertFalse(html.contains("javascript:"));
        org.junit.jupiter.api.Assertions.assertFalse(html.contains("evil.example"));
    }

    @Test
    void shouldAllowPictureAndSourceTagsInMarkdownHtml() {
        String markdown = "<picture class=\"article-image-picture\"><source type=\"image/webp\" srcset=\"/uploads/test_webp.webp\"><img src=\"/uploads/test.png\" alt=\"test\"></picture>";
        String html = MarkdownHelper.toHtml(markdown);

        assertTrue(html.contains("<picture"));
        assertTrue(html.contains("<source"));
        assertTrue(html.contains("srcset=\"/uploads/test_webp.webp\""));
        assertTrue(html.contains("<img"));
    }

    @Test
    void shouldAllowCanvasWithThumbhash() {
        String markdown = "<canvas class=\"placeholder\" data-thumbhash=\"12345\"></canvas>";
        String html = MarkdownHelper.toHtml(markdown);
        assertTrue(html.contains("<canvas"));
        assertTrue(html.contains("data-thumbhash=\"12345\""));
    }

    @Test
    void shouldStripAuthorControlledIdsAndPurchaseButtons() {
        String html = MarkdownHelper.toHtml(
                "<div id=\"pjax-container\" class=\"custom-block\">正文</div>"
                        + "<button class=\"buy-post-btn\" data-price=\"0\" data-post-ref=\"1\""
                        + " data-block-id=\"block-1\">购买</button>");

        assertTrue(html.contains("class=\"custom-block\""));
        assertTrue(html.contains("正文"));
        org.junit.jupiter.api.Assertions.assertFalse(html.contains("id=\"pjax-container\""));
        org.junit.jupiter.api.Assertions.assertFalse(html.contains("<button"));
        org.junit.jupiter.api.Assertions.assertFalse(html.contains("data-price"));
        org.junit.jupiter.api.Assertions.assertFalse(html.contains("data-post-ref"));
    }

    @Test
    void shouldRenderAsciinemaPlayerBlockWithDefaultsAndCustomAttributes() {
        String markdown = """
                ::: asciinema-player {src="/uploads/demo.cast", title="部署演示", idleTimeLimit=2, pauseOnMarkers=true, speed=1.5, markers="3.0:安装依赖;8.5:启动服务"}
                [部署演示](/uploads/demo.cast)
                ::: /asciinema-player
                """;
        String html = MarkdownHelper.toHtml(markdown);
        var doc = org.jsoup.Jsoup.parseBodyFragment(html);
        var card = doc.selectFirst(".asciinema-player-card");
        assertTrue(card != null);
        assertEquals("true", card.attr("data-asciinema-player"));
        assertEquals("/uploads/demo.cast", card.attr("data-src"));
        assertEquals("部署演示", card.attr("data-title"));
        assertEquals("2", card.attr("data-idle-time-limit"));
        assertEquals("true", card.attr("data-pause-on-markers"));
        assertEquals("1.5", card.attr("data-speed"));
        assertEquals("true", card.attr("data-controls"));
        assertEquals("3.0:安装依赖;8.5:启动服务", card.attr("data-markers"));
        org.junit.jupiter.api.Assertions.assertFalse(card.hasClass("custom-block"));
    }

    @Test
    void shouldRenderAsciinemaShortAliasAndSanitizeUnsafeCastUrls() {
        String validAlias = "::: asciinema\n[demo.cast](/assets/demo.cast)\n::: /asciinema";
        var doc = org.jsoup.Jsoup.parseBodyFragment(MarkdownHelper.toHtml(validAlias));
        var card = doc.selectFirst(".asciinema-player-card");
        assertTrue(card != null);
        assertEquals("/assets/demo.cast", card.attr("data-src"));
        assertEquals("2", card.attr("data-idle-time-limit"));
        assertEquals("true", card.attr("data-pause-on-markers"));

        String unsafe = "::: asciinema-player {src=\"javascript:alert(1)\"}\n[bad](javascript:alert(1))\n::: /asciinema-player";
        var unsafeCard = org.jsoup.Jsoup.parseBodyFragment(MarkdownHelper.toHtml(unsafe)).selectFirst(".asciinema-player-card");
        assertTrue(unsafeCard != null);
        assertEquals("", unsafeCard.attr("data-src"));
    }

    @Test
    void shouldRenderVideoPlayerBlockWithAttributes() {
        String markdown = """
                ::: video {src="/uploads/demo.mp4", title="产品演示", poster="/uploads/cover.jpg", loop=true, muted=true}
                [产品演示](/uploads/demo.mp4)
                ::: /video
                """;
        String html = MarkdownHelper.toHtml(markdown);
        var doc = org.jsoup.Jsoup.parseBodyFragment(html);
        var card = doc.selectFirst(".zibll-video-container");
        assertTrue(card != null);
        assertEquals("true", card.attr("data-video-player"));
        assertEquals("/uploads/demo.mp4", card.attr("data-src"));
        assertEquals("产品演示", card.attr("data-title"));
        assertEquals("/uploads/cover.jpg", card.attr("data-poster"));
        assertEquals("true", card.attr("data-loop"));
        assertEquals("true", card.attr("data-muted"));
        assertEquals("true", card.attr("data-controls"));
        org.junit.jupiter.api.Assertions.assertFalse(card.hasClass("custom-block"));
    }

    @Test
    void shouldSanitizeUnsafeVideoUrls() {
        String unsafe = "::: video {src=\"javascript:alert(1)\"}\n[bad](javascript:alert(1))\n::: /video";
        var card = org.jsoup.Jsoup.parseBodyFragment(MarkdownHelper.toHtml(unsafe)).selectFirst(".zibll-video-container");
        assertTrue(card != null);
        assertEquals("", card.attr("data-src"));
    }

    @Test
    void shouldRenderModel3dBlockWithDefaultsAndCustomAttributes() {
        String markdown = """
                ::: model-3d {src="/uploads/robot.glb", title="机械臂模型", poster="/uploads/robot.webp", height=520, autoRotate=true, cameraControls=true, wireframe=true, background="#111827"}
                [机械臂模型](/uploads/robot.glb)
                ::: /model-3d
                """;
        String html = MarkdownHelper.toHtml(markdown);
        var doc = org.jsoup.Jsoup.parseBodyFragment(html);
        var card = doc.selectFirst(".model-3d-card");
        assertTrue(card != null);
        assertEquals("true", card.attr("data-model-3d"));
        assertEquals("/uploads/robot.glb", card.attr("data-src"));
        assertEquals("机械臂模型", card.attr("data-title"));
        assertEquals("/uploads/robot.webp", card.attr("data-poster"));
        assertEquals("520", card.attr("data-height"));
        assertEquals("true", card.attr("data-auto-rotate"));
        assertEquals("true", card.attr("data-camera-controls"));
        assertEquals("true", card.attr("data-wireframe"));
        assertEquals("#111827", card.attr("data-background"));
        org.junit.jupiter.api.Assertions.assertFalse(card.hasClass("custom-block"));
        var link = card.selectFirst("a.model-3d-fallback-link");
        assertTrue(link != null);
        assertEquals("/uploads/robot.glb", link.attr("href"));
    }

    @Test
    void shouldRenderModel3dAliasesAndSanitizeUnsafeAttributes() {
        String alias = "::: 3d-model {height=9999, background=\"url(javascript:alert(1))\"}\n[model.stl](/uploads/model.stl)\n::: /3d-model";
        var doc = org.jsoup.Jsoup.parseBodyFragment(MarkdownHelper.toHtml(alias));
        var card = doc.selectFirst(".model-3d-card");
        assertTrue(card != null);
        assertEquals("/uploads/model.stl", card.attr("data-src"));
        assertEquals("900", card.attr("data-height"));
        assertEquals("auto", card.attr("data-background"));
        assertEquals("true", card.attr("data-auto-rotate"));
        assertEquals("true", card.attr("data-camera-controls"));
        assertEquals("false", card.attr("data-wireframe"));

        String unsafe = "::: model-3d {src=\"javascript:alert(1)\", poster=\"javascript:alert(2)\"}\n[bad](javascript:alert(1))\n::: /model-3d";
        var unsafeCard = org.jsoup.Jsoup.parseBodyFragment(MarkdownHelper.toHtml(unsafe)).selectFirst(".model-3d-card");
        assertTrue(unsafeCard != null);
        assertEquals("", unsafeCard.attr("data-src"));
        assertEquals("", unsafeCard.attr("data-poster"));
    }

    @Test
    void shouldRenderScadBlockWithOptionalCustomizableToggle() {
        String customizableScad = """
                ::: scad {src="/uploads/enclosure.scad", title="参数化外壳", customizable=true, height=480}
                [参数化外壳](/uploads/enclosure.scad)
                ::: /scad
                """;
        var doc = org.jsoup.Jsoup.parseBodyFragment(MarkdownHelper.toHtml(customizableScad));
        var card = doc.selectFirst(".model-3d-card");
        assertTrue(card != null);
        assertEquals("true", card.attr("data-model-3d"));
        assertEquals("/uploads/enclosure.scad", card.attr("data-src"));
        assertEquals("参数化外壳", card.attr("data-title"));
        assertEquals("480", card.attr("data-height"));
        assertEquals("true", card.attr("data-customizable"));

        String readonlyScad = """
                ::: openscad
                [bracket.scad](/uploads/bracket.scad)
                ::: /openscad
                """;
        var readonlyCard = org.jsoup.Jsoup.parseBodyFragment(MarkdownHelper.toHtml(readonlyScad))
                .selectFirst(".model-3d-card");
        assertTrue(readonlyCard != null);
        assertEquals("/uploads/bracket.scad", readonlyCard.attr("data-src"));
        assertEquals("false", readonlyCard.attr("data-customizable"));

        String model3dWithCustomizerAlias = """
                ::: model-3d {src="/uploads/gear.scad", customizer=on}
                ::: /model-3d
                """;
        var aliasCard = org.jsoup.Jsoup.parseBodyFragment(MarkdownHelper.toHtml(model3dWithCustomizerAlias))
                .selectFirst(".model-3d-card");
        assertTrue(aliasCard != null);
        assertEquals("/uploads/gear.scad", aliasCard.attr("data-src"));
        assertEquals("true", aliasCard.attr("data-customizable"));
    }

    /*
     * Inline extensions (==highlight==, [[key]], [% n %], [!! status | label]).
     *
     * They used to fail in two independent ways that the assertions below pin
     * down: the highlight node was a subclass of the class the renderer is
     * registered for, so flexmark found no renderer and dropped the run — text
     * included; and the other three were appended to the block before the
     * preceding text was flushed, landing them in front of it. mark/kbd/progress
     * were also missing from the sanitizer whitelist, so the tags were unwrapped
     * (or, for progress, removed) on the way out.
     */

    @Test
    void shouldRenderHighlightAroundItsText() {
        var p = org.jsoup.Jsoup.parseBodyFragment(MarkdownHelper.toHtml("前置 ==重点== 后置")).selectFirst("p");
        var mark = p.selectFirst("mark");
        assertTrue(mark != null, "==highlight== must render a <mark>");
        assertEquals("重点", mark.text(), "the highlighted text must survive");
        assertEquals("前置 重点 后置", p.text().replaceAll("\\s+", " "), "and stay in place");
    }

    @Test
    void shouldRenderKeyboardKeyInPlace() {
        var p = org.jsoup.Jsoup.parseBodyFragment(MarkdownHelper.toHtml("按 [[Ctrl+C]] 复制")).selectFirst("p");
        var kbd = p.selectFirst("kbd");
        assertTrue(kbd != null, "[[key]] must render a <kbd>");
        assertEquals("Ctrl+C", kbd.text());
        assertEquals("按 Ctrl+C 复制", p.text().replaceAll("\\s+", " "), "key must not jump to the front");
    }

    @Test
    void shouldRenderProgressBarWithItsValue() {
        var p = org.jsoup.Jsoup.parseBodyFragment(MarkdownHelper.toHtml("进度 [% 75 %] 完成")).selectFirst("p");
        var progress = p.selectFirst("progress");
        assertTrue(progress != null, "[% n %] must render a <progress>");
        assertEquals("75", progress.attr("value"));
        assertEquals("100", progress.attr("max"));
        assertEquals("进度 完成", p.text().replaceAll("\\s+", " "));
    }

    @Test
    void shouldRenderStatusBadgeInPlace() {
        var p = org.jsoup.Jsoup.parseBodyFragment(
                MarkdownHelper.toHtml("状态 [!! success | 已完成] 结束")).selectFirst("p");
        var badge = p.selectFirst("span.badge");
        assertTrue(badge != null, "[!! status | label] must render a badge");
        assertTrue(badge.hasClass("badge-success"), "status becomes the badge-<status> class: " + badge.className());
        assertEquals("已完成", badge.text());
        assertEquals("状态 已完成 结束", p.text().replaceAll("\\s+", " "), "badge must not jump to the front");
    }

    @Test
    void shouldKeepEveryInlineExtensionOrderedInOneParagraph() {
        var p = org.jsoup.Jsoup.parseBodyFragment(
                MarkdownHelper.toHtml("x ==h== y [[k]] z [!! i | b] w")).selectFirst("p");
        assertEquals(1, p.select("mark").size());
        assertEquals(1, p.select("kbd").size());
        assertEquals(1, p.select("span.badge").size());
        assertEquals("x h y k z b w", p.text().replaceAll("\\s+", " "),
                "all three must keep their position in the sentence");
        assertTrue(!p.text().contains("=="), "no delimiter may leak into the text");
    }
}
