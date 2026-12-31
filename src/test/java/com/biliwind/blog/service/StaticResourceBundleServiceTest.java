package com.biliwind.blog.service;

import io.vertx.core.Vertx;
import io.vertx.core.http.HttpServer;
import io.vertx.ext.web.Router;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Properties;
import java.util.concurrent.TimeUnit;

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
        assertTrue(Files.isRegularFile(extractedDir.resolve("app-ads.txt")));
        assertTrue(Files.isDirectory(extractedDir.resolve("assets")));
        assertEquals(bundleHash, Files.readString(extractedDir.resolve(".bundle-hash"), StandardCharsets.UTF_8).trim());

        // Second call should hit hash cache and keep existing files intact
        Path markerFile = extractedDir.resolve("assets/.keep-check");
        Files.writeString(markerFile, "cached", StandardCharsets.UTF_8);
        Path secondCall = service.ensureExtracted();
        assertEquals(extractedDir, secondCall);
        assertTrue(Files.isRegularFile(markerFile), "Matching bundle hash should skip re-extraction");

        assertTrue(StaticResourceBundleService.hasStaticResource("/assets/css/themes/default.css"));
        assertTrue(StaticResourceBundleService.hasStaticResource("/assets/css/themes/minecraft.css"));
        assertTrue(StaticResourceBundleService.hasStaticResource("/assets/css/themes/paper.css"));
        assertTrue(StaticResourceBundleService.hasStaticResource("/assets/css/themes/terminal.css"));
        assertFalse(StaticResourceBundleService.hasStaticResource("/assets/css/themes/does-not-exist.css"));
        assertFalse(StaticResourceBundleService.hasStaticResource("/assets/../../etc/passwd"));
        assertTrue(StaticResourceBundleService.resolveStaticDirectories("/assets/css/themes")
                .stream().anyMatch(dir -> dir.equals(extractedDir.resolve("assets/css/themes"))));

        com.biliwind.blog.service.settings.ThemeRegistry registry = new com.biliwind.blog.service.settings.ThemeRegistry();
        String expectedVersion = com.biliwind.blog.common.helper.QuteGlobalProvider.assetVersion();
        assertEquals("/assets/css/themes/paper.css?v=" + expectedVersion,
                registry.cssUrlFor(null, "paper"),
                "Builtin paper theme cssUrl should include global assetVersion query");
        assertEquals("/assets/css/themes/minecraft.css?v=" + expectedVersion,
                registry.cssUrlFor(null, "minecraft"),
                "Builtin minecraft theme cssUrl should include global assetVersion query");
    }

    @Test
    void servesAssetsAdminAndRootFilesWithoutPrefixStripping404() throws Exception {
        StaticResourceBundleService service = new StaticResourceBundleService();
        service.configuredDir = tempDir.toString();

        Vertx vertx = Vertx.vertx();
        HttpServer server = null;
        try {
            Router router = Router.router(vertx);
            service.registerRoutes(router);

            server = vertx.createHttpServer()
                    .requestHandler(router)
                    .listen(0, "127.0.0.1")
                    .toCompletionStage()
                    .toCompletableFuture()
                    .get(10, TimeUnit.SECONDS);

            int port = server.actualPort();
            HttpClient client = HttpClient.newBuilder()
                    .followRedirects(HttpClient.Redirect.NEVER)
                    .build();

            HttpResponse<String> themeCss = client.send(
                    HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/assets/css/theme.css")).GET().build(),
                    HttpResponse.BodyHandlers.ofString());
            assertEquals(200, themeCss.statusCode(), "/assets/css/theme.css should be served");
            assertFalse(themeCss.body().isBlank());

            HttpResponse<String> defaultThemeCss = client.send(
                    HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/assets/css/themes/default.css")).GET().build(),
                    HttpResponse.BodyHandlers.ofString());
            assertEquals(200, defaultThemeCss.statusCode(), "/assets/css/themes/default.css should be served");
            assertFalse(defaultThemeCss.body().isBlank());

            HttpResponse<String> themeManagerJs = client.send(
                    HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/assets/js/theme-manager.js")).GET().build(),
                    HttpResponse.BodyHandlers.ofString());
            assertEquals(200, themeManagerJs.statusCode(), "/assets/js/theme-manager.js should be served");

            HttpResponse<String> swJs = client.send(
                    HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/sw.js")).GET().build(),
                    HttpResponse.BodyHandlers.ofString());
            assertEquals(200, swJs.statusCode(), "/sw.js should be served");

            HttpResponse<String> faviconSvg = client.send(
                    HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/favicon.svg")).GET().build(),
                    HttpResponse.BodyHandlers.ofString());
            assertEquals(200, faviconSvg.statusCode(), "/favicon.svg should be served");

            HttpResponse<String> appAdsTxt = client.send(
                    HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/app-ads.txt")).GET().build(),
                    HttpResponse.BodyHandlers.ofString());
            assertEquals(200, appAdsTxt.statusCode(), "/app-ads.txt should be served");
            assertEquals("google.com, pub-4006222603298393, DIRECT, f08c47fec0942fa0", appAdsTxt.body().trim());

            HttpResponse<Void> adminRedirect = client.send(
                    HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/admin")).GET().build(),
                    HttpResponse.BodyHandlers.discarding());
            assertEquals(301, adminRedirect.statusCode(), "/admin should redirect to /admin/");
            assertEquals("/admin/", adminRedirect.headers().firstValue("Location").orElse(null));

            HttpResponse<Void> missingAdmin = client.send(
                    HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/admin/does-not-exist.js")).GET().build(),
                    HttpResponse.BodyHandlers.discarding());
            assertEquals(404, missingAdmin.statusCode(), "Missing admin asset should return 404 (not 405)");

            HttpResponse<Void> missingAsset = client.send(
                    HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/assets/css/does-not-exist.css")).GET().build(),
                    HttpResponse.BodyHandlers.discarding());
            assertEquals(404, missingAsset.statusCode(), "Missing asset should return 404");
        } finally {
            if (server != null) {
                server.close().toCompletionStage().toCompletableFuture().get(5, TimeUnit.SECONDS);
            }
            vertx.close().toCompletionStage().toCompletableFuture().get(5, TimeUnit.SECONDS);
        }
    }
}
