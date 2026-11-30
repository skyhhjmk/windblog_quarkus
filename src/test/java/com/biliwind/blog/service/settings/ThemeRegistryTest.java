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
    void builtinRegistryContainsDarkAndLight() {
        List<ThemeRegistry.ThemeEntry> entries = registry.list(settings);
        assertTrue(entries.stream().anyMatch(e -> "dark".equals(e.id()) && e.builtin()), "dark builtin");
        assertTrue(entries.stream().anyMatch(e -> "light".equals(e.id()) && e.builtin()), "light builtin");
        assertTrue(entries.stream().noneMatch(e -> e.cssUrl() != null && "dark".equals(e.id())),
                "dark has no extra sheet");
        assertEquals("/assets/css/themes/light.css",
                entries.stream().filter(e -> "light".equals(e.id())).findFirst().orElseThrow().cssUrl());
    }

    @Test
    void validateActiveAcceptsKnownEnabledAndFallsBackToDark() {
        assertEquals("dark", registry.validateActive(settings, "dark"));
        assertEquals("light", registry.validateActive(settings, "light"));
        assertEquals("dark", registry.validateActive(settings, "nope"));
        assertEquals("dark", registry.validateActive(settings, null));
    }

    @Test
    void appearanceDefaultContainsThemes() {
        var node = settings.object(SettingKey.APPEARANCE);
        assertNotNull(node, "appearance present");
        assertEquals("dark", node.path("themes").path("activeTheme").asText());
        assertTrue(node.path("themes").path("customThemes").isArray(), "customThemes array");
    }

    @Test
    void manifestExposesPublicFieldsOnly() {
        String manifest = registry.manifestJson(settings);
        assertTrue(manifest.contains("\"activeTheme\":\"dark\""), "manifest activeTheme");
        assertTrue(manifest.contains("\"builtin\":true"), "manifest builtin flag");
        assertFalse(manifest.contains("secret"), "no leaked field names");
    }
}
