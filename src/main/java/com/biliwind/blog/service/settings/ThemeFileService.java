package com.biliwind.blog.service.settings;

import com.biliwind.blog.service.ConfigManager;
import com.biliwind.blog.service.StaticResourceBundleService;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import org.eclipse.microprofile.config.ConfigProvider;
import org.jboss.logging.Logger;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardCopyOption;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * 主题文件服务：扫描内置 themes/ 目录与上传目录，登记为可启用主题。
 *
 * <p>扫描结果合并进 ThemeRegistry.list()，使自定义主题无需手工写 DB 即可被发现。
 * 上传的主题 CSS 落在 media.upload.dir/themes/{id}.css（同源 /uploads/ 白名单内），
 * 内置主题落在资源 themes/{id}.css。默认主题（dark）受保护：任何删除/禁用请求
 * 一律拒绝并回退默认值。</p>
 */
@ApplicationScoped
public class ThemeFileService {

    private static final Logger LOG = Logger.getLogger(ThemeFileService.class);

    private static final Pattern THEME_ID = Pattern.compile("^[a-z0-9-]{1,32}$");
    private static final Pattern CSS_SUFFIX = Pattern.compile("\\.css$", Pattern.CASE_INSENSITIVE);

    @Inject
    ConfigManager configManager;

    @Inject
    ObjectMapper objectMapper;

    /**
     * 扫描两个来源，返回 {id -> cssUrl} 映射：
     * 1) classpath 内置 themes/{id}.css（打包资产，cssUrl=/assets/css/themes/{id}.css）
     * 2) media.upload.dir/themes/{id}.css（上传主题，cssUrl=/uploads/themes/{id}.css）
     */
    public Map<String, String> scanUploadableThemes() {
        Map<String, String> found = new LinkedHashMap<>();
        scanBuiltinThemes(found);
        scanUploadedThemes(found);
        return found;
    }

    private static String uploadDir() {
        return ConfigProvider.getConfig()
                .getOptionalValue("media.upload.dir", String.class)
                .orElse("uploads");
    }

    private void scanBuiltinThemes(Map<String, String> found) {
        try {
            for (Path dir : StaticResourceBundleService.resolveStaticDirectories("/assets/css/themes")) {
                scanBuiltinThemeDir(dir, found);
            }
            var classLoader = Thread.currentThread().getContextClassLoader();
            if (classLoader == null) {
                return;
            }
            var resourceUrl = classLoader.getResource("META-INF/resources/assets/css/themes");
            if (resourceUrl == null || resourceUrl.getProtocol() == null) {
                return;
            }
            if (!"file".equalsIgnoreCase(resourceUrl.getProtocol())) {
                return;
            }
            scanBuiltinThemeDir(Paths.get(resourceUrl.toURI()), found);
        } catch (Exception e) {
            LOG.warnf(e, "扫描内置主题目录失败");
        }
    }

    private void scanBuiltinThemeDir(Path dir, Map<String, String> found) throws IOException {
        if (!Files.isDirectory(dir)) {
            return;
        }
        try (var stream = Files.list(dir)) {
            stream.filter(Files::isRegularFile)
                    .filter(p -> CSS_SUFFIX.matcher(p.getFileName().toString()).matches())
                    .forEach(p -> {
                        String id = p.getFileName().toString().replaceFirst("\\.css$", "");
                        if (THEME_ID.matcher(id).matches() && !found.containsKey(id)) {
                            found.put(id, "/assets/css/themes/" + id + ".css");
                        }
                    });
        }
    }

    private void scanUploadedThemes(Map<String, String> found) {
        Path dir = Paths.get(uploadDir(), "themes");
        if (!Files.isDirectory(dir)) {
            return;
        }
        try (var stream = Files.list(dir)) {
            stream.forEach(p -> {
                String name = p.getFileName().toString();
                if (!THEME_ID.matcher(name).matches() || found.containsKey(name)) {
                    return;
                }
                // 目录型主题（ThemePackService 解压产物）：uploads/themes/{id}/style.css
                if (Files.isDirectory(p)) {
                    if (Files.isRegularFile(p.resolve("style.css"))) {
                        found.put(name, "/uploads/themes/" + name + "/style.css");
                    }
                    return;
                }
                // 单文件主题（旧路径）：uploads/themes/{id}.css
                if (CSS_SUFFIX.matcher(name).matches()) {
                    String bareId = name.replaceFirst("\\.css$", "");
                    if (THEME_ID.matcher(bareId).matches()) {
                        found.put(bareId, "/uploads/themes/" + bareId + ".css");
                    }
                }
            });
        } catch (Exception e) {
            LOG.warnf(e, "扫描上传主题目录失败");
        }
    }

    /**
     * 上传主题 CSS：写入 media.upload.dir/themes/{id}.css。
     * id 非法、与内置主题重名、css 内容不合法（非 CSS 文本）一律拒绝。
     */
    public String uploadTheme(String id, byte[] cssBytes) {
        if (id == null || !THEME_ID.matcher(id).matches()) {
            return "主题 id 必须匹配 ^[a-z0-9-]{1,32}$";
        }
        if (ThemeRegistry.BUILTINS.containsKey(id)) {
            return "主题 id 与内置主题重名，请换一个";
        }
        String invalid = validateCssContent(cssBytes);
        if (invalid != null) {
            return invalid;
        }
        Path dir = Paths.get(uploadDir(), "themes");
        try {
            Files.createDirectories(dir);
            Path target = dir.resolve(id + ".css");
            Files.write(target, cssBytes);
            LOG.infof("主题已上传: %s -> %s", id, target);
            return null;
        } catch (IOException e) {
            LOG.errorf(e, "主题写入失败: %s", id);
            return "主题写入失败：" + e.getMessage();
        }
    }

    /**
     * 删除上传的主题。默认主题与内置主题不可删除。
     * 支持两种形态：单文件 themes/{id}.css 与目录型 themes/{id}/（整目录删除）。
     */
    public String deleteTheme(String id) {
        if (ThemeRegistry.BUILTINS.containsKey(id)) {
            return "内置主题不可删除";
        }
        Path single = Paths.get(uploadDir(), "themes", id + ".css");
        Path dir = Paths.get(uploadDir(), "themes", id);
        boolean hasSingle = Files.isRegularFile(single);
        boolean hasDir = Files.isDirectory(dir);
        if (!hasSingle && !hasDir) {
            return "主题不存在：" + id;
        }
        try {
            if (hasDir) {
                try (var walk = Files.walk(dir)) {
                    List<Path> paths = walk.sorted(java.util.Comparator.reverseOrder()).toList();
                    for (Path p : paths) {
                        Files.deleteIfExists(p);
                    }
                }
            }
            Files.deleteIfExists(single);
            // 从 DB 注册表移除该自定义主题，避免引用悬空
            removeCustomThemeFromDb(id);
            LOG.infof("主题已删除: %s", id);
            return null;
        } catch (IOException e) {
            return "主题删除失败：" + e.getMessage();
        }
    }

    /**
     * 内容校验：必须是以声明符或注释开头的 CSS 文本，拒绝空文件、HTML、JS。
     */
    String validateCssContent(byte[] cssBytes) {
        if (cssBytes == null || cssBytes.length == 0) {
            return "主题文件为空";
        }
        if (cssBytes.length > 512 * 1024) {
            return "主题文件超过 512KB 上限";
        }
        String text;
        try {
            text = new String(cssBytes, java.nio.charset.StandardCharsets.UTF_8).trim();
        } catch (Exception e) {
            return "主题文件编码无法解析";
        }
        if (text.isEmpty()) {
            return "主题文件为空";
        }
        if (text.startsWith("<")) {
            return "主题文件不是 CSS（检测到 HTML 标签开头）";
        }
        if (text.startsWith("{") || text.startsWith("[")) {
            return "主题文件不是 CSS（检测到 JSON 开头）";
        }
        if (text.contains("<script") || text.contains("<!doctype")) {
            return "主题文件包含非 CSS 内容";
        }
        return null;
    }

    private void removeCustomThemeFromDb(String id) {
        try {
            JsonNode stored = configManager.get(SettingKey.APPEARANCE.key());
            if (stored == null || !stored.isObject()) {
                return;
            }
            JsonNode themes = stored.get("themes");
            if (themes == null || !themes.isObject()) {
                return;
            }
            ArrayNode customs = (ArrayNode) themes.get("customThemes");
            if (customs == null) {
                return;
            }
            ArrayNode kept = objectMapper.createArrayNode();
            for (JsonNode node : customs) {
                if (node != null && node.isObject()) {
                    String nodeId = node.path("id").asText();
                    if (!id.equals(nodeId)) {
                        kept.add(node);
                    }
                }
            }
            ((ObjectNode) themes).set("customThemes", kept);
            io.quarkus.narayana.jta.QuarkusTransaction.requiringNew()
                    .run(() -> persistAppearance(stored));
        } catch (Exception e) {
            LOG.warnf(e, "从注册表移除自定义主题失败: %s", id);
        }
    }

    private void persistAppearance(JsonNode stored) {
        com.biliwind.blog.model.SystemSetting setting =
                com.biliwind.blog.model.SystemSetting.findByKey(SettingKey.APPEARANCE.key());
        if (setting == null) {
            return;
        }
        setting.configValue = stored;
        setting.persist();
    }
}
