package com.biliwind.blog.service.settings;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.apache.commons.compress.archivers.tar.TarArchiveEntry;
import org.apache.commons.compress.archivers.tar.TarArchiveOutputStream;
import org.apache.commons.compress.compressors.gzip.GzipCompressorOutputStream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Theme pack extraction: zip / tar.gz / tar.zst format detection, top-level
 * directory stripping, style.css requirement, and layoutTweaks compilation.
 * Plain unit test — no Quarkus container needed.
 */
class ThemePackServiceTest {

    @TempDir
    Path tempDir;

    private ThemePackService service;

    private Path uploads() {
        return tempDir.resolve("uploads");
    }

    /** 主题目录：uploads/themes/{id}。 */
    private Path themePath(String id) {
        return uploads().resolve("themes/" + id);
    }

    @org.junit.jupiter.api.BeforeEach
    void setUp() {
        service = new ThemePackService(new ObjectMapper(), uploads());
    }

    private static byte[] css() {
        return """
                /* Theme Name: Forest */
                :root{--bg:#0f1a12}
                """.getBytes(StandardCharsets.UTF_8);
    }

    private static byte[] manifest() {
        return """
                {
                  "name": "Forest",
                  "layoutTweaks": {
                    "contentMaxWidth": "680px",
                    "lineHeight": "1.9",
                    "paragraphSpacing": "1.25em",
                    "headingScale": "1.3",
                    "unknownParam": "x"
                  }
                }
                """.getBytes(StandardCharsets.UTF_8);
    }

    @Test
    void compileLayoutPrependsServerVariablesAndKeepsAuthorRules() {
        String compiled = service.compileLayout(
                "#post-content-section p{margin:0}", readTree(manifest()));
        assertTrue(compiled.startsWith(":root{"), "server variables first");
        assertTrue(compiled.contains("--layout-content-max-width:680px"), "max width");
        assertTrue(compiled.contains("--layout-line-height:1.9"), "line height");
        assertTrue(compiled.contains("--layout-heading-scale:1.3"), "heading scale");
        assertTrue(compiled.contains("#post-content-section p{margin:0}"),
                "author rules kept");
        assertTrue(compiled.contains("忽略未知排版参数：unknownParam"), "unknown param warned");
    }

    @Test
    void compileLayoutRejectsOutOfRangeNumbers() {
        byte[] bad = """
                {"layoutTweaks":{"lineHeight":"999","fontScale":"abc"}}
                """.getBytes(StandardCharsets.UTF_8);
        String compiled = service.compileLayout("", readTree(bad));
        // 变量块（:root{...}）内不应出现被拒参数；warning 文本里会提到参数名。
        String rootBlock = compiled.substring(0, compiled.indexOf('}') + 1);
        assertFalse(rootBlock.contains("--layout-line-height"), "out-of-range dropped");
        assertFalse(rootBlock.contains("--layout-font-scale"), "non-numeric dropped");
        assertTrue(compiled.contains("超出范围"), "range warning recorded");
        assertTrue(compiled.contains("不是数字"), "numeric warning recorded");
    }

    @Test
    void compileLayoutWithoutManifestKeepsAuthorCss() {
        assertEquals("body{color:red}",
                service.compileLayout("body{color:red}", null), "passthrough");
    }

    @Test
    void zipPackWithWrappedDirectoryExtractsToThemeDir() throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(out)) {
            zip.putNextEntry(new ZipEntry("forest/"));
            zip.closeEntry();
            zip.putNextEntry(new ZipEntry("forest/style.css"));
            zip.write(css());
            zip.closeEntry();
            zip.putNextEntry(new ZipEntry("forest/theme.json"));
            zip.write(manifest());
            zip.closeEntry();
        }
        ThemePackService.PackResult result = service.extract(out.toByteArray(), "forest");
        assertNotNull(result.themeId(), "extraction succeeded");
        assertEquals("forest", result.themeId());
        assertTrue(Files.isRegularFile(themePath("forest/style.css")),
                "style.css written");
        assertTrue(Files.isRegularFile(themePath("forest/layout.css")),
                "layout.css written");
        String layout = Files.readString(themePath("forest/layout.css"));
        assertTrue(layout.contains("--layout-line-height:1.9"),
                "tweaks compiled into layout.css");
        assertNotNull(result.layoutCssUrl());
    }

    @Test
    void zipPackWithoutDirectoryInfersIdFromStyleCssComment() throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(out)) {
            zip.putNextEntry(new ZipEntry("style.css"));
            zip.write(css());
            zip.closeEntry();
        }
        ThemePackService.PackResult result = service.extract(out.toByteArray(), null);
        assertEquals("forest", result.themeId(), "id slugified from Theme Name comment");
        assertTrue(Files.isRegularFile(themePath("forest/style.css")));
    }

    @Test
    void zipPackInfersIdFromThemeJsonName() throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(out)) {
            zip.putNextEntry(new ZipEntry("style.css"));
            zip.write(css());
            zip.closeEntry();
            zip.putNextEntry(new ZipEntry("theme.json"));
            zip.write(manifest());
            zip.closeEntry();
        }
        ThemePackService.PackResult result = service.extract(out.toByteArray(), null);
        assertEquals("forest", result.themeId(), "id slugified from theme.json name");
    }

    @Test
    void tarGzPackExtracts() throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (TarArchiveOutputStream tar = new TarArchiveOutputStream(
                new GzipCompressorOutputStream(out))) {
            addTarEntry(tar, "ocean/style.css", css());
            addTarEntry(tar, "ocean/layout.css",
                    "#post-contentSection{max-width:100%}".getBytes(StandardCharsets.UTF_8));
        }
        ThemePackService.PackResult result = service.extract(out.toByteArray(), "ocean");
        assertNotNull(result.themeId());
        assertEquals("ocean", result.themeId());
        assertTrue(Files.isRegularFile(themePath("ocean/style.css")));
        assertTrue(Files.isRegularFile(themePath("ocean/layout.css")));
    }

    @Test
    void tarZstPackExtracts() throws Exception {
        ByteArrayOutputStream raw = new ByteArrayOutputStream();
        try (TarArchiveOutputStream tar = new TarArchiveOutputStream(raw)) {
            addTarEntry(tar, "desert/style.css", css());
        }
        ByteArrayOutputStream zst = new ByteArrayOutputStream();
        try (com.github.luben.zstd.ZstdOutputStream z =
                     new com.github.luben.zstd.ZstdOutputStream(zst)) {
            z.write(raw.toByteArray());
        }

        ThemePackService.PackResult result = service.extract(zst.toByteArray(), "desert");
        assertNotNull(result.themeId(), "zstd stream accepted");
        assertEquals("desert", result.themeId());
        assertTrue(Files.isRegularFile(themePath("desert/style.css")));
    }

    @Test
    void packWithoutStyleCssIsRejected() throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(out)) {
            zip.putNextEntry(new ZipEntry("readme.txt"));
            zip.write("hello".getBytes(StandardCharsets.UTF_8));
            zip.closeEntry();
        }
        ThemePackService.PackResult result = service.extract(out.toByteArray(), "nope");
        assertNull(result.themeId(), "missing style.css rejected");
        assertTrue(result.warnings().stream().anyMatch(w -> w.contains("style.css")),
                "warning explains the failure");
    }

    @Test
    void traversalEntriesAreDropped() throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(out)) {
            zip.putNextEntry(new ZipEntry("../evil.css"));
            zip.write(css());
            zip.closeEntry();
            zip.putNextEntry(new ZipEntry("good/style.css"));
            zip.write(css());
            zip.closeEntry();
        }
        ThemePackService.PackResult result = service.extract(out.toByteArray(), "safe");
        assertNotNull(result.themeId());
        assertFalse(Files.exists(tempDir.resolve("../evil.css")), "traversal dropped");
        assertTrue(Files.isRegularFile(themePath("safe/style.css")));
    }

    private com.fasterxml.jackson.databind.JsonNode readTree(byte[] json) {
        try {
            return new ObjectMapper().readTree(json);
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }

    private void addTarEntry(TarArchiveOutputStream tar, String name, byte[] data)
            throws Exception {
        TarArchiveEntry entry = new TarArchiveEntry(name);
        entry.setSize(data.length);
        tar.putArchiveEntry(entry);
        tar.write(data);
        tar.closeArchiveEntry();
    }
}
