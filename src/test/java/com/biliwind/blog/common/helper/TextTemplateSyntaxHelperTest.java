package com.biliwind.blog.common.helper;

import com.biliwind.blog.common.helper.TextTemplateSyntaxHelper.ResolvedTemplate;
import com.biliwind.blog.common.helper.TextTemplateSyntaxHelper.TemplateReference;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class TextTemplateSyntaxHelperTest {

    @Test
    void parsesIdSlugAndKeyAttributesCaseInsensitively() {
        String source = """
                A [text-template id=1]
                B [TEXT-TEMPLATE slug="footer-note"]
                C [text-template key='disclaimer']
                D [text-template slug=plain-slug]
                """;
        List<TemplateReference> refs = TextTemplateSyntaxHelper.extractReferences(source);
        assertEquals(4, refs.size());
        assertEquals(new TemplateReference(1L, null), refs.get(0));
        assertEquals(new TemplateReference(null, "footer-note"), refs.get(1));
        assertEquals(new TemplateReference(null, "disclaimer"), refs.get(2));
        assertEquals(new TemplateReference(null, "plain-slug"), refs.get(3));
    }

    @Test
    void skipsFencedCodeBlocksAndInlineCodeSpans() {
        String source = """
                Inline `[text-template id=1]` stay.
                Double ``[text-template slug="a"]`` stay.

                ```markdown
                [text-template id=2]
                ```

                ~~~text
                [text-template id=3]
                ~~~

                Real [text-template id=4] here.
                """;
        List<TemplateReference> refs = TextTemplateSyntaxHelper.extractReferences(source);
        assertEquals(List.of(new TemplateReference(4L, null)), refs);

        String expanded = TextTemplateSyntaxHelper.expand(source, ref -> {
            if (Long.valueOf(4L).equals(ref.id())) {
                return new ResolvedTemplate(4L, "EXPANDED");
            }
            return new ResolvedTemplate(ref.id(), "SHOULD_NOT_EXPAND");
        });
        assertTrue(expanded.contains("`[text-template id=1]`"));
        assertTrue(expanded.contains("``[text-template slug=\"a\"]``"));
        assertTrue(expanded.contains("[text-template id=2]"));
        assertTrue(expanded.contains("[text-template id=3]"));
        assertTrue(expanded.contains("Real EXPANDED here."));
        assertFalse(expanded.contains("SHOULD_NOT_EXPAND"));
    }

    @Test
    void expandsNestedTemplatesAndStopsCyclesAndDepthLimit() {
        Map<Long, String> templates = Map.ofEntries(
                Map.entry(1L, "Outer([text-template id=2])"),
                Map.entry(2L, "Inner"),
                Map.entry(10L, "A([text-template id=11])"),
                Map.entry(11L, "B([text-template id=10])"),
                Map.entry(20L, "D([text-template id=21])"),
                Map.entry(21L, "D([text-template id=22])"),
                Map.entry(22L, "D([text-template id=23])"),
                Map.entry(23L, "D([text-template id=24])"),
                Map.entry(24L, "D([text-template id=25])"),
                Map.entry(25L, "D([text-template id=26])"),
                Map.entry(26L, "TOO_DEEP")
        );

        String nested = TextTemplateSyntaxHelper.expand(
                "Start [text-template id=1] [text-template id=999]",
                ref -> templates.containsKey(ref.id())
                        ? new ResolvedTemplate(ref.id(), templates.get(ref.id()))
                        : null
        );
        assertEquals("Start Outer(Inner) ", nested);

        String cycled = TextTemplateSyntaxHelper.expand(
                "[text-template id=10]",
                ref -> templates.containsKey(ref.id())
                        ? new ResolvedTemplate(ref.id(), templates.get(ref.id()))
                        : null
        );
        assertEquals("A(B())", cycled);

        String deep = TextTemplateSyntaxHelper.expand(
                "[text-template id=20]",
                ref -> templates.containsKey(ref.id())
                        ? new ResolvedTemplate(ref.id(), templates.get(ref.id()))
                        : null,
                3
        );
        assertFalse(deep.contains("TOO_DEEP"));
        assertFalse(deep.contains("[text-template"));
    }
}
