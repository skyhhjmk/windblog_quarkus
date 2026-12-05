package com.biliwind.blog.service.settings;

import com.biliwind.blog.common.helper.QuteGlobalProvider;
import io.quarkus.test.junit.QuarkusTest;
import jakarta.inject.Inject;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

@QuarkusTest
class ThemeRegistryTest {

    @Inject
    ThemeRegistry registry;

    @Inject
    SettingsReader settings;

    @Test
    void builtinRegistryContainsDistinctStyledThemes() {
        List<ThemeRegistry.ThemeEntry> entries = registry.list(settings);
        assertTrue(entries.stream().anyMatch(e -> "default".equals(e.id()) && e.builtin() && "rounded".equals(e.style())),
                "default builtin rounded theme");
        assertTrue(entries.stream().anyMatch(e -> "paper".equals(e.id()) && e.builtin() && "paper".equals(e.style())),
                "paper builtin receipt theme");
        assertTrue(entries.stream().anyMatch(e -> "minecraft".equals(e.id()) && e.builtin() && "block".equals(e.style())),
                "minecraft builtin blocky theme");
        assertTrue(entries.stream().anyMatch(e -> "terminal".equals(e.id()) && e.builtin() && "terminal".equals(e.style())),
                "terminal builtin TUI theme");
        String v = QuteGlobalProvider.assetVersion();
        assertEquals("/assets/css/themes/default.css?v=" + v,
                entries.stream().filter(e -> "default".equals(e.id())).findFirst().orElseThrow().cssUrl(),
                "default is a bundle with asset version query");
        assertEquals("/assets/css/themes/paper.css?v=" + v,
                entries.stream().filter(e -> "paper".equals(e.id())).findFirst().orElseThrow().cssUrl(),
                "paper is a bundle with asset version query");
        assertEquals("/assets/css/themes/minecraft.css?v=" + v,
                entries.stream().filter(e -> "minecraft".equals(e.id())).findFirst().orElseThrow().cssUrl(),
                "minecraft is a bundle with asset version query");
        assertEquals("/assets/css/themes/terminal.css?v=" + v,
                entries.stream().filter(e -> "terminal".equals(e.id())).findFirst().orElseThrow().cssUrl(),
                "terminal is a bundle with asset version query");
    }

    @Test
    void validateActiveAcceptsKnownEnabledAndFallsBackToDefault() {
        assertEquals("default", registry.validateActive(settings, "default"));
        assertEquals("paper", registry.validateActive(settings, "paper"));
        assertEquals("minecraft", registry.validateActive(settings, "minecraft"));
        assertEquals("terminal", registry.validateActive(settings, "terminal"));
        assertEquals("default", registry.validateActive(settings, "nope"));
        assertEquals("default", registry.validateActive(settings, null));
    }

    @Test
    void appearanceDefaultContainsThemes() {
        var node = settings.object(SettingKey.APPEARANCE);
        assertNotNull(node, "appearance present");
        assertEquals("default", node.path("themes").path("activeTheme").asText());
        assertTrue(node.path("themes").path("customThemes").isArray(), "customThemes array");
    }

    @Test
    void manifestExposesPublicFieldsOnly() {
        String manifest = registry.manifestJson(settings);
        assertTrue(manifest.contains("\"activeTheme\":\"default\""), "manifest activeTheme");
        assertTrue(manifest.contains("\"builtin\":true"), "manifest builtin flag");
        assertFalse(manifest.contains("secret"), "no leaked field names");
    }

    @Test
    void manifestAndListReadNestedAppearanceThemesObject() throws Exception {
        com.fasterxml.jackson.databind.ObjectMapper mapper = new com.fasterxml.jackson.databind.ObjectMapper();
        com.fasterxml.jackson.databind.node.ObjectNode appearance = mapper.createObjectNode();
        com.fasterxml.jackson.databind.node.ObjectNode themes = appearance.putObject("themes");
        themes.put("activeTheme", "custom-dark");
        com.fasterxml.jackson.databind.node.ArrayNode customs = themes.putArray("customThemes");
        com.fasterxml.jackson.databind.node.ObjectNode custom = customs.addObject();
        custom.put("id", "custom-dark");
        custom.put("label", "Custom Dark");
        custom.put("cssUrl", "/assets/css/themes/default.css");
        custom.put("enabled", true);

        SettingsReader stubReader = new SettingsReader(null, null) {
            @Override
            public com.fasterxml.jackson.databind.JsonNode object(SettingKey key) {
                return key == SettingKey.APPEARANCE ? appearance : null;
            }
        };

        List<ThemeRegistry.ThemeEntry> entries = registry.list(stubReader);
        assertTrue(entries.stream().anyMatch(e -> "custom-dark".equals(e.id()) && e.enabled()),
                "customThemes from appearance.themes should be included");
        String manifest = registry.manifestJson(stubReader);
        assertTrue(manifest.contains("\"activeTheme\":\"custom-dark\""),
                "manifest activeTheme should read appearance.themes.activeTheme");
    }
}
