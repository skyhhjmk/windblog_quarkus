package com.biliwind.blog.service;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Properties;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

class StaticResourceBundleServiceTest {

    @TempDir
    Path tempDir;

    @Test
    void extractsPackagedZipBundleToTargetDirectoryAndCachesByHash() throws IOException {
        Path bundle = Path.of("target/classes/windblog-resources.zip");
        Path manifest = Path.of("target/classes/windblog-assets.properties");
        assertTrue(Files.isRegularFile(bundle), "pack-resources.mjs should create target/classes/windblog-resources.zip");
        assertTrue(Files.isRegularFile(manifest), "windblog-assets.properties should exist");
        assertFalse(Files.exists(Path.of("target/classes/META-INF/resources")),
                "Uncompressed META-INF/resources should be removed from target/classes after packing");

        Properties props = new Properties();
        try (var in = Files.newInputStream(manifest)) {
            props.load(in);
        }
        String bundleHash = props.getProperty("resourcesBundleHash");
        assertNotNull(bundleHash);
        assertFalse(bundleHash.isBlank());

        StaticResourceBundleService service = new StaticResourceBundleService();
        service.configuredDir = tempDir.toString();

        Path extractedDir = service.ensureExtracted();
        assertNotNull(extractedDir);
        assertTrue(Files.isRegularFile(extractedDir.resolve("favicon.svg")));
        assertTrue(Files.isRegularFile(extractedDir.resolve("sw.js")));
        assertTrue(Files.isDirectory(extractedDir.resolve("assets")));
        assertEquals(bundleHash, Files.readString(extractedDir.resolve(".bundle-hash"), StandardCharsets.UTF_8).trim());

        // Second call should hit hash cache and keep existing files intact
        Path markerFile = extractedDir.resolve("assets/.keep-check");
        Files.writeString(markerFile, "cached", StandardCharsets.UTF_8);
        Path secondCall = service.ensureExtracted();
        assertEquals(extractedDir, secondCall);
        assertTrue(Files.isRegularFile(markerFile), "Matching bundle hash should skip re-extraction");
    }
}
