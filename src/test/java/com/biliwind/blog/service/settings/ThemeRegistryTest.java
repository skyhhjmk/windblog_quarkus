package com.biliwind.blog.service.settings;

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
    void builtinRegistryContainsDefaultTheme() {
        List<ThemeRegistry.ThemeEntry> entries = registry.list(settings);
        assertTrue(entries.stream().anyMatch(e -> "default".equals(e.id()) && e.builtin()), "default builtin");
        assertEquals("/assets/css/themes/default.css",
                entries.stream().filter(e -> "default".equals(e.id())).findFirst().orElseThrow().cssUrl(),
                "default is a bundle");
    }

    @Test
    void validateActiveAcceptsKnownEnabledAndFallsBackToDefault() {
        assertEquals("default", registry.validateActive(settings, "default"));
        assertEquals("default", registry.validateActive(settings, "forest"));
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
}
