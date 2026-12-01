package com.biliwind.blog.service.settings;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ThemeCustomizationServiceTest {

    private final ObjectMapper mapper = new ObjectMapper();
    private final ThemeCustomizationService service = new ThemeCustomizationService();

    @Test
    void defaultsAreSafeAndConsistent() {
        ThemeCustomizationService.ThemeOptions opts = service.read((com.fasterxml.jackson.databind.JsonNode) null);
        assertEquals("dark", opts.defaultThemeMode());
        assertEquals("right", opts.sidebarPosition());
        assertEquals(1400, opts.layoutMaxWidth());
        assertEquals("theme", opts.cardRadiusOverride());
        assertTrue(opts.backdropBlurEnabled());
        assertEquals("header", opts.themeTogglePosition());
        assertEquals("default", opts.headerStyle());
        assertEquals("theme", opts.accentPreset());
        assertTrue(opts.loginModalEnabled());
        assertEquals("center", opts.loginModalPosition());
    }

    @Test
    void compilesZibllStyleDualModeAccentAndLayoutOverrides() {
        ObjectNode appearance = mapper.createObjectNode();
        appearance.put("accent_preset", "zibll-pink");
        appearance.put("dark_accent_color", "#55c749");
        appearance.put("sidebar_position", "left");
        appearance.put("layout_max_width", 1280);
        appearance.put("card_radius_override", "16px");
        appearance.put("backdrop_blur_enabled", false);
        appearance.put("theme_toggle_position", "both");
        appearance.put("header_style", "centered");
        appearance.put("login_modal_position", "right");
        appearance.put("page_bg_image", "/uploads/bg-day.webp");
        appearance.put("dark_page_bg_image", "https://cdn.example.com/bg-night.webp");
        appearance.put("custom_css", ".demo { color: red; } </style><script>alert(1)</script>");

        ThemeCustomizationService.ThemeOptions opts = service.read(appearance);
        assertEquals("left", opts.sidebarPosition());
        assertEquals(1280, opts.layoutMaxWidth());
        assertEquals("16px", opts.cardRadiusOverride());
        assertFalse(opts.backdropBlurEnabled());
        assertEquals("both", opts.themeTogglePosition());
        assertEquals("centered", opts.headerStyle());
        assertEquals("right", opts.loginModalPosition());

        String css = service.compileOverrideCss(opts);
        assertTrue(css.contains("--wb-layout-max-width: 1280px;"));
        assertTrue(css.contains("--accent: #f04494;"));
        assertTrue(css.contains("--accent-channels: 240 68 148;"));
        assertTrue(css.contains("html.dark { --accent: #55c749;"));
        assertTrue(css.contains("--accent-channels: 85 199 73;"));
        assertTrue(css.contains("border-radius: 16px !important;"));
        assertTrue(css.contains("background-image: url('/uploads/bg-day.webp')"));
        assertTrue(css.contains("html.dark body { background-image: url('https://cdn.example.com/bg-night.webp')"));
        assertTrue(css.contains("backdrop-filter: none !important;"));
        assertFalse(css.toLowerCase().contains("</style"));
    }

    @Test
    void rejectsUnsafeUrlsAndInvalidHexColors() {
        ObjectNode appearance = mapper.createObjectNode();
        appearance.put("accent_color", "javascript:alert(1)");
        appearance.put("dark_accent_color", "#abc");
        appearance.put("page_bg_image", "javascript:alert(1)");
        appearance.put("login_modal_cover_image", "//evil.example/x.png");
        appearance.put("layout_max_width", 500);

        ThemeCustomizationService.ThemeOptions opts = service.read(appearance);
        assertEquals("", opts.accentColor());
        assertEquals("#aabbcc", opts.darkAccentColor());
        assertEquals("", opts.pageBgImage());
        assertEquals("", opts.loginModalCoverImage());
        assertEquals(1080, opts.layoutMaxWidth());
    }
}
