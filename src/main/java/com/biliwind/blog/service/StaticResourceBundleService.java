package com.biliwind.blog.service;

import io.quarkus.runtime.LaunchMode;
import io.vertx.core.http.HttpMethod;
import io.vertx.ext.web.Router;
import io.vertx.ext.web.handler.FileSystemAccess;
import io.vertx.ext.web.handler.StaticHandler;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.event.Observes;
import org.eclipse.microprofile.config.ConfigProvider;
import org.eclipse.microprofile.config.inject.ConfigProperty;
import org.jboss.logging.Logger;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Properties;
import java.util.Set;
import java.util.stream.Stream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Extracts build-time compressed static resources ({@code windblog-resources.zip})
 * to a real filesystem directory on startup and serves them through Vert.x
 * {@link StaticHandler}, which uses OS {@code sendfile} zero-copy I/O.
 */
@ApplicationScoped
public class StaticResourceBundleService {

    private static final Logger LOG = Logger.getLogger(StaticResourceBundleService.class);
    private static final String BUNDLE_RESOURCE = "windblog-resources.zip";
    private static final String MANIFEST_RESOURCE = "windblog-assets.properties";
    private static final String HASH_MARKER_FILE = ".bundle-hash";
    private static final Path DEV_SOURCE_RESOURCES_DIR = Path.of("src/main/resources/META-INF/resources");

    private static final String ROOT_STATIC_FILES_REGEX =
            "^/(sw\\.js|favicon\\.png|favicon\\.svg|baidu_verify_codeva-J7gXfQgEla\\.html|app-ads\\.txt)$";

    private static volatile Path activeResourcesDir;

    @ConfigProperty(name = "windblog.static-resources.dir", defaultValue = "data/runtime-resources")
    String configuredDir;

    void registerRoutes(@Observes Router router) {
        Path extractedDir = ensureExtracted();
        boolean devMode = LaunchMode.current() == LaunchMode.DEVELOPMENT;

        if (devMode && Files.isDirectory(DEV_SOURCE_RESOURCES_DIR)) {
            mountDirectoryTree(router, DEV_SOURCE_RESOURCES_DIR, false);
            if (extractedDir != null) {
                mountSubdirectory(router, "/assets/*", extractedDir.resolve("assets"), false);
            }
            LOG.infof("Static resources mounted in dev mode from %s (sendFile enabled)", DEV_SOURCE_RESOURCES_DIR);
            return;
        }

        if (extractedDir == null) {
            LOG.warn("Static resource bundle not extracted; falling back to default classpath resource handling");
            return;
        }

        mountDirectoryTree(router, extractedDir, true);
        LOG.infof("Static resources mounted from %s (sendFile enabled)", extractedDir);
    }

    Path ensureExtracted() {
        ClassLoader cl = Thread.currentThread().getContextClassLoader();
        if (cl == null) {
            cl = StaticResourceBundleService.class.getClassLoader();
        }
        if (cl.getResource(BUNDLE_RESOURCE) == null) {
            LOG.debugf("%s not found on classpath, skipping extraction", BUNDLE_RESOURCE);
            return null;
        }

        String bundleHash = readBundleHash(cl);
        Path targetDir = resolveWritableTargetDir();
        if (targetDir == null) {
            return null;
        }

        if (isAlreadyExtracted(targetDir, bundleHash)) {
            LOG.debugf("Static resources already up to date in %s (hash=%s)", targetDir, bundleHash);
            activeResourcesDir = targetDir;
            return targetDir;
        }

        try {
            extractBundle(cl, targetDir, bundleHash);
            activeResourcesDir = targetDir;
            return targetDir;
        } catch (IOException e) {
            LOG.errorf(e, "Failed to extract %s to %s", BUNDLE_RESOURCE, targetDir);
            return null;
        }
    }

    /**
     * Checks whether a static web resource (e.g. {@code /assets/css/themes/minecraft.css})
     * exists in the extracted runtime resources directory, dev source directory, or classpath.
     */
    public static boolean hasStaticResource(String webPath) {
        String relative = normalizeRelativeWebPath(webPath);
        if (relative == null) {
            return false;
        }
        for (Path baseDir : candidateResourceDirs()) {
            Path resolved = baseDir.resolve(relative).normalize();
            if (resolved.startsWith(baseDir) && Files.isRegularFile(resolved)) {
                return true;
            }
        }
        ClassLoader cl = Thread.currentThread().getContextClassLoader();
        if (cl == null) {
            cl = StaticResourceBundleService.class.getClassLoader();
        }
        return cl != null && cl.getResource("META-INF/resources/" + relative) != null;
    }

    /**
     * Returns existing filesystem directories matching a static web directory path
     * (e.g. {@code /assets/css/themes}) across active runtime/dev resource roots.
     */
    public static List<Path> resolveStaticDirectories(String webDirPath) {
        String relative = normalizeRelativeWebPath(webDirPath);
        if (relative == null) {
            return List.of();
        }
        List<Path> dirs = new ArrayList<>();
        for (Path baseDir : candidateResourceDirs()) {
            Path resolved = baseDir.resolve(relative).normalize();
            if (resolved.startsWith(baseDir) && Files.isDirectory(resolved)) {
                dirs.add(resolved);
            }
        }
        return dirs;
    }

    private static String normalizeRelativeWebPath(String webPath) {
        if (webPath == null || webPath.isBlank()) {
            return null;
        }
        String trimmed = webPath.trim();
        while (trimmed.startsWith("/")) {
            trimmed = trimmed.substring(1);
        }
        if (trimmed.isEmpty() || trimmed.contains("..") || trimmed.contains("\\")) {
            return null;
        }
        return trimmed;
    }

    private static List<Path> candidateResourceDirs() {
        Set<Path> dirs = new LinkedHashSet<>();
        Path active = activeResourcesDir;
        if (active != null && Files.isDirectory(active)) {
            dirs.add(active.toAbsolutePath().normalize());
        }
        String configured = "data/runtime-resources";
        try {
            configured = ConfigProvider.getConfig()
                    .getOptionalValue("windblog.static-resources.dir", String.class)
                    .orElse("data/runtime-resources");
        } catch (Exception ignored) {
            // Standalone unit tests without MicroProfile Config
        }
        if (configured != null && !configured.isBlank()) {
            Path configuredPath = Path.of(configured).toAbsolutePath().normalize();
            if (Files.isDirectory(configuredPath)) {
                dirs.add(configuredPath);
            }
        }
        Path devDir = DEV_SOURCE_RESOURCES_DIR.toAbsolutePath().normalize();
        if (Files.isDirectory(devDir)) {
            dirs.add(devDir);
        }
        return List.copyOf(dirs);
    }

    private Path resolveWritableTargetDir() {
        Path preferred = Path.of(configuredDir == null || configuredDir.isBlank()
                ? "data/runtime-resources"
                : configuredDir).toAbsolutePath().normalize();
        if (ensureWritableDirectory(preferred)) {
            return preferred;
        }
        try {
            Path fallback = Files.createTempDirectory("windblog-runtime-resources-");
            LOG.warnf("Configured static resources dir %s is not writable; using temp dir %s", preferred, fallback);
            return fallback;
        } catch (IOException e) {
            LOG.error("Failed to create fallback temp directory for static resources", e);
            return null;
        }
    }

    private static boolean ensureWritableDirectory(Path dir) {
        try {
            Files.createDirectories(dir);
            return Files.isDirectory(dir) && Files.isWritable(dir);
        } catch (IOException e) {
            return false;
        }
    }

    private static boolean isAlreadyExtracted(Path targetDir, String bundleHash) {
        if (bundleHash == null || bundleHash.isBlank()) {
            return false;
        }
        Path marker = targetDir.resolve(HASH_MARKER_FILE);
        if (!Files.isRegularFile(marker)) {
            return false;
        }
        try {
            String existing = Files.readString(marker, StandardCharsets.UTF_8).trim();
            return bundleHash.equals(existing) && Files.isDirectory(targetDir.resolve("assets"));
        } catch (IOException e) {
            return false;
        }
    }

    private static void extractBundle(ClassLoader cl, Path targetDir, String bundleHash) throws IOException {
        long start = System.currentTimeMillis();
        clearDirectoryContents(targetDir);
        int fileCount = 0;

        try (InputStream rawIn = cl.getResourceAsStream(BUNDLE_RESOURCE)) {
            if (rawIn == null) {
                throw new IOException("Missing classpath resource: " + BUNDLE_RESOURCE);
            }
            try (ZipInputStream zipIn = new ZipInputStream(rawIn, StandardCharsets.UTF_8)) {
                ZipEntry entry;
                while ((entry = zipIn.getNextEntry()) != null) {
                    if (entry.isDirectory()) {
                        zipIn.closeEntry();
                        continue;
                    }
                    Path resolved = targetDir.resolve(entry.getName()).normalize();
                    if (!resolved.startsWith(targetDir)) {
                        throw new IOException("Blocked zip-slip entry: " + entry.getName());
                    }
                    Files.createDirectories(resolved.getParent());
                    Files.copy(zipIn, resolved, StandardCopyOption.REPLACE_EXISTING);
                    fileCount++;
                    zipIn.closeEntry();
                }
            }
        }

        if (bundleHash != null && !bundleHash.isBlank()) {
            Files.writeString(targetDir.resolve(HASH_MARKER_FILE), bundleHash, StandardCharsets.UTF_8);
        }
        LOG.infof("Extracted %d static resource files to %s in %dms",
                fileCount, targetDir, System.currentTimeMillis() - start);
    }

    private static void clearDirectoryContents(Path dir) throws IOException {
        if (!Files.exists(dir)) {
            return;
        }
        try (Stream<Path> walk = Files.walk(dir)) {
            List<Path> paths = walk
                    .filter(p -> !p.equals(dir))
                    .sorted(Comparator.reverseOrder())
                    .toList();
            for (Path p : paths) {
                Files.deleteIfExists(p);
            }
        }
    }

    private static String readBundleHash(ClassLoader cl) {
        try (InputStream in = cl.getResourceAsStream(MANIFEST_RESOURCE)) {
            if (in == null) {
                return "";
            }
            Properties props = new Properties();
            props.load(in);
            return props.getProperty("resourcesBundleHash", "").trim();
        } catch (IOException e) {
            return "";
        }
    }

    private static StaticHandler createStaticHandler(Path rootDir, boolean production) {
        return StaticHandler.create(FileSystemAccess.ROOT, rootDir.toAbsolutePath().toString())
                .setFilesReadOnly(production)
                .setCachingEnabled(production)
                .setDirectoryListing(false)
                .setEnableFSTuning(true)
                .setEnableRangeSupport(true)
                .setIncludeHidden(false)
                .setDefaultContentEncoding("UTF-8");
    }

    private static void mountDirectoryTree(Router router, Path rootDir, boolean production) {
        mountSubdirectory(router, "/assets/*", rootDir.resolve("assets"), production);
        mountSubdirectory(router, "/admin/*", rootDir.resolve("admin"), production);

        // Regex routes keep the full request path intact in Vert.x StaticHandler (no prefix stripping).
        StaticHandler rootFileHandler = createStaticHandler(rootDir, production);
        router.routeWithRegex(ROOT_STATIC_FILES_REGEX)
                .method(HttpMethod.GET)
                .method(HttpMethod.HEAD)
                .handler(rootFileHandler);
    }

    private static void mountSubdirectory(Router router, String pattern, Path subDir, boolean production) {
        if (!Files.isDirectory(subDir)) {
            return;
        }
        StaticHandler handler = createStaticHandler(subDir, production);
        router.route(pattern)
                .method(HttpMethod.GET)
                .method(HttpMethod.HEAD)
                .handler(handler);
    }
}
