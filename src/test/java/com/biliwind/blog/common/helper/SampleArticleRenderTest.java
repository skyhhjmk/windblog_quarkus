package com.biliwind.blog.common.helper;

import org.junit.jupiter.api.Test;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;
import org.jsoup.nodes.Element;

import java.nio.file.Files;
import java.nio.file.Path;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Renders docs/test-post-sample.md through the real pipeline, so the article
 * handed to authors keeps working as the renderer, the sanitizer and the themes
 * change. It is also the widest single assertion set over the protocol: every
 * construct the sample advertises is something the site must render.
 */
class SampleArticleRenderTest {

    private static final String MARKER = "## 正文（从这里开始整段复制）";

    private static Document render() throws Exception {
        String file = Files.readString(Path.of("docs/test-post-sample.md"));
        int at = file.indexOf(MARKER);
        assertTrue(at > 0, "the sample must keep its copy-from-here marker");
        return Jsoup.parseBodyFragment(MarkdownHelper.toHtml(file.substring(at + MARKER.length())));
    }

    @Test
    void sampleArticleRendersEveryAdvertisedConstruct() throws Exception {
        Document doc = render();

        // --- headings: all six levels, plus both setext forms ------------------
        for (String tag : new String[]{"h1", "h2", "h3", "h4", "h5", "h6"}) {
            assertTrue(doc.select(tag).size() >= 1, tag + " present");
        }
        assertTrue(doc.select("h1").size() >= 3, "two ATX h1 plus the setext h1");
        assertTrue(doc.select("h2").size() >= 3, "setext h2 must not become a paragraph");

        // --- inline extensions (the four that were broken until the fixes) -----
        assertTrue(doc.select("mark").size() >= 3, "==highlight==");
        assertTrue(doc.select("mark:containsOwn(文字必须保留)").size() >= 1,
                "the highlighted text must survive, not just the <mark> wrapper");
        assertTrue(doc.select("kbd:containsOwn(Ctrl+C)").size() >= 1, "[[key]] renders a <kbd>");
        assertTrue(doc.select("kbd:containsOwn(手写 kbd)").size() >= 1, "and cells keep hand-written <kbd>");
        Element progress = doc.selectFirst("progress.md-progress");
        assertTrue(progress != null, "[% n %]");
        assertEquals("45", progress.attr("value"), "progress keeps its value");
        assertEquals("100", progress.attr("max"));
        assertTrue(doc.select("span.badge").size() >= 5, "[!! status | text ] plus hand-written");
        assertTrue(doc.select("span.badge-info").size() >= 1,
                "readable status names must resolve, not just the short ones");
        assertTrue(doc.select("table mark, table kbd, table progress, table span.badge").size() >= 4,
                "inline extensions must also render inside table cells");

        // --- inline block: nesting, escapes, links ----------------------------
        assertTrue(doc.select("strong").size() >= 3, "**bold**");
        assertTrue(doc.select("em").size() >= 3, "*italic*");
        assertTrue(doc.select("code").size() >= 10, "`inline code`");
        assertTrue(doc.text().contains("*转义*"), "\\* escapes must stay literal");
        assertTrue(doc.select("a[href*=example.com]").size() >= 1, "explicit or angle-bracket link");

        // --- line breaks and rules -------------------------------------------
        assertTrue(doc.select("p:has(br)").size() >= 1, "soft break renders as <br />");
        assertTrue(doc.select("hr").size() >= 3, "---, *** and - - -");

        // --- lists ------------------------------------------------------------
        assertTrue(doc.select("ul ul ul li").size() >= 1, "three-level nesting");
        assertTrue(doc.select("ol[start]").size() >= 1, "an ordered list keeps its start number");
        assertTrue(doc.select("ol li pre").size() >= 1, "code inside a list item");
        assertTrue(doc.select("ol li blockquote").size() >= 1, "blockquote inside a list item");

        // --- tables -----------------------------------------------------------
        assertTrue(doc.select("table").size() >= 3, "basic, alignment and the wide one");
        boolean hasWideTable = false;
        for (Element table : doc.select("table")) {
            if (table.select("th").size() >= 10) {
                hasWideTable = true;
            }
        }
        assertTrue(hasWideTable, "the 10-column table must stay one table (it is the overflow check)");

        // --- code -------------------------------------------------------------
        for (String lang : new String[]{"javascript", "java", "python", "yaml", "bash"}) {
            assertTrue(doc.select("pre code.language-" + lang).size() >= 1, "fenced " + lang);
        }
        assertTrue(doc.select("pre code.language-markdown").size() >= 1, "literal-markdown fence");

        // --- quotes and callouts ----------------------------------------------
        assertTrue(doc.select("blockquote blockquote").size() >= 1, "nested blockquote");
        assertEquals(1, doc.select(".md-callout-info").size(), "info callout");
        assertEquals(1, doc.select(".md-callout-warning").size(), "warning callout");
        assertEquals(1, doc.select(".md-callout-danger").size(), "danger callout");
        assertEquals(1, doc.select(".md-callout-question").size(), "question callout");

        // --- images -----------------------------------------------------------
        assertTrue(doc.select("img").size() >= 2, "plain and titled image");
        assertTrue(doc.select("img[title]").size() >= 1, "image titles must survive sanitizing");

        // --- raw HTML passthrough vs. sanitizing -------------------------------
        assertTrue(doc.select("span.badge:containsOwn(手写 span 徽章)").size() >= 1,
                "an allowed inline tag written by hand survives");
        assertTrue(doc.select("kbd:containsOwn(手写 kbd)").size() >= 1);
        assertTrue(doc.select("script, style, iframe, svg").isEmpty(),
                "script/style/iframe/svg must be stripped");
        assertTrue(doc.select("img[onerror], *[onclick]").isEmpty(),
                "event-handler attributes must be stripped");
        assertFalse(doc.body().html().contains("alert("), "no stray handler source in the output");

        // --- content blocks: levels, groups, titles ---------------------------
        assertEquals(2, doc.select(".custom-block.block-quick").size(), "quick blocks");
        assertEquals(2, doc.select(".custom-block.block-basic").size(), "basic blocks");
        assertEquals(1, doc.select(".custom-block.block-detailed").size(), "detailed blocks");
        assertTrue(doc.select(".custom-block[data-group=基础]").size() >= 1, "group 基础");
        assertTrue(doc.select(".custom-block[data-group=进阶]").size() >= 1, "group 进阶");
        assertTrue(doc.select(".custom-block[data-title]").size() >= 3, "author titles survive");
        assertEquals(doc.select(".custom-block").size(), doc.select(".custom-block[data-block-id]").size(),
                "every custom block carries a server block id");
        // outline fallbacks: one block leads with a heading, one has neither that nor a title
        assertEquals(1, doc.select(".custom-block:has(h3)").size(), "one block leads with a heading");
        assertTrue(doc.select(".custom-block:has(h3)").attr("data-title").isEmpty(),
                "that block must have no author title, or the heading fallback is untested");
        // the fenced `::: quick` in the code section is a literal, and these counts prove it
        assertTrue(doc.select(".custom-block:containsOwn(这一段不应加粗)").isEmpty(),
                "container syntax inside a code fence must stay literal");

        // --- reference card and embeds ----------------------------------------
        assertEquals(1, doc.select(".article-reference-card").size(), "reference card");
        assertEquals("/post/article-slug", doc.selectFirst(".article-reference-card a").attr("href"));
        assertFalse(doc.selectFirst(".article-reference-card").hasClass("custom-block"),
                "cards are not filterable levels");
        assertEquals(1, doc.select(".zibll-video-container").size(), "video block");
        assertEquals(1, doc.select(".model-3d-card").size(), "3d model block");
        assertEquals(1, doc.select(".asciinema-player-card").size(), "asciinema block");

        // --- shortcodes are rewritten later by PostAccessService ----------------
        String text = doc.text();
        assertTrue(text.contains("hide-text price=5"), "hide-text kept for PostAccessService");
        assertTrue(text.contains("[/hide-attachment]"), "hide-attachment kept");
        assertTrue(text.contains("[hide-image url=\"/uploads/shot.png\"]"), "hide-image kept");
        assertTrue(text.contains("[attachment id=\"att-1\"]"), "attachment kept");
        assertTrue(text.contains("[store-item id=1]"), "store-item kept");

        System.out.println("sample: blocks quick=" + doc.select(".custom-block.block-quick").size()
                + " basic=" + doc.select(".custom-block.block-basic").size()
                + " detailed=" + doc.select(".custom-block.block-detailed").size()
                + " | headings=" + doc.select("h1,h2,h3,h4,h5,h6").size()
                + " | mark=" + doc.select("mark").size()
                + " kbd=" + doc.select("kbd").size()
                + " progress=" + doc.select("progress").size()
                + " badge=" + doc.select("span.badge").size()
                + " | tables=" + doc.select("table").size()
                + " codeLangs=" + doc.select("pre code[class]").size()
                + " callouts=" + doc.select(".md-callout-info, .md-callout-warning,"
                        + " .md-callout-danger, .md-callout-question").size()
                + " | imgs=" + doc.select("img").size()
                + " anchors=" + doc.select("a").size());
    }
}
