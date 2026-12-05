package com.biliwind.blog.service.settings;

import com.biliwind.blog.common.helper.QuteGlobalProvider;
import com.biliwind.blog.service.StaticResourceBundleService;
import com.fasterxml.jackson.databind.JsonNode;
import io.quarkus.arc.Arc;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import org.eclipse.microprofile.config.ConfigProvider;
import org.jboss.logging.Logger;

import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 内置主题注册表。
 *
 * <p>内置主题以 Java 常量声明（默认圆角风格、纸带票据风格、Minecraft 方块风格、终端 TUI 风格）；
 * 自定义主题存 DB（appearance.themes.customThemes）或文件扫描目录，
 * 由服务端合并生成公开 manifest，供前端按需加载 themes/{id}.css。</p>
 */
@ApplicationScoped
public class ThemeRegistry {

    private static final Logger LOG = Logger.getLogger(ThemeRegistry.class);

    public static final String DEFAULT = "default";
    public static final String PAPER = "paper";
    public static final String MINECRAFT = "minecraft";
    public static final String TERMINAL = "terminal";

    public static final Map<String, ThemeEntry> BUILTINS = buildBuiltins();

    private static Map<String, ThemeEntry> buildBuiltins() {
        Map<String, ThemeEntry> map = new LinkedHashMap<>();
        map.put(DEFAULT, new ThemeEntry(
                DEFAULT,
                "默认 · 圆角风格",
                true,
                true,
                "/assets/css/themes/default.css",
                null,
                null,
                0,
                "rounded",
                "现代柔和圆角卡片与毛玻璃层次，支持全站自定义高亮配色与布局位置"));
        map.put(PAPER, new ThemeEntry(
                PAPER,
                "纸带 · 票据风格",
                true,
                true,
                "/assets/css/themes/paper.css",
                null,
                null,
                0,
                "paper",
                "连续打印纸带、锯齿撕裂边缘与链孔文章列表，复古印刷纸张质感"));
        map.put(MINECRAFT, new ThemeEntry(
                MINECRAFT,
                "Minecraft · 方块风格",
                true,
                true,
                "/assets/css/themes/minecraft.css",
                null,
                null,
                0,
                "block",
                "像素直角方块、3D 立体斜角边框与硬朗像素阴影，沙盒体素视觉"));
        map.put(TERMINAL, new ThemeEntry(
                TERMINAL,
                "终端 · TUI 风格",
                true,
                true,
                "/assets/css/themes/terminal.css",
                null,
                null,
                0,
                "terminal",
                "全站等宽字体与 1px 硬边框构成的终端界面，配色取自 Linux 终端 ANSI 调色板"));
        return Collections.unmodifiableMap(map);
    }

    private static final String DEFAULT_ACTIVE = DEFAULT;

    /** 公开字段结构：{id,label,builtin,enabled,cssUrl,layoutCssUrl,previewUrl,version,style,description}。 */
    public record ThemeEntry(String id, String label, boolean builtin, boolean enabled,
                             String cssUrl, String layoutCssUrl, String previewUrl, long version,
                             String style, String description) {
        public ThemeEntry(String id, String label, boolean builtin, boolean enabled, String cssUrl) {
            this(id, label, builtin, enabled, cssUrl, null, null, 0, "custom", null);
        }
        public ThemeEntry(String id, String label, boolean builtin, boolean enabled,
                          String cssUrl, String layoutCssUrl, String previewUrl) {
            this(id, label, builtin, enabled, cssUrl, layoutCssUrl, previewUrl, 0, "custom", null);
        }
        public ThemeEntry(String id, String label, boolean builtin, boolean enabled,
                          String cssUrl, String layoutCssUrl, String previewUrl, long version) {
            this(id, label, builtin, enabled, cssUrl, layoutCssUrl, previewUrl, version, "custom", null);
        }
    }

    @Inject
    ThemeFileService themeFileService;

    @Inject
    ThemePackService themePackService;

    private volatile Map<String, String> scannedFiles = null;
    private static volatile long scanTimestampNanos = 0;
    private static final long SCAN_TTL_NANOS = 5_000_000_000L;

    /**
     * 合并内置 + DB 自定义 + 文件系统扫描主题，仅输出公开字段。
     * 扫描结果缓存；文件主题 builtin=false 但 fileBacked=true（cssUrl 非空且非 DB 来源）。
     */
    public List<ThemeEntry> list(SettingsReader reader) {
        List<ThemeEntry> merged = new ArrayList<>();
        for (ThemeEntry builtin : BUILTINS.values()) {
            merged.add(new ThemeEntry(
                    builtin.id(), builtin.label(), builtin.builtin(), builtin.enabled(),
                    versionToUrl(builtin.cssUrl()),
                    versionToUrl(builtin.layoutCssUrl()),
                    versionToUrl(builtin.previewUrl()),
                    builtin.version(), builtin.style(), builtin.description()));
        }
        JsonNode themes = appearanceThemes(reader);
        JsonNode customs = themes == null ? null : themes.get("customThemes");
        if (customs != null && customs.isArray()) {
            for (JsonNode node : customs) {
                if (node == null || node.isNull()) {
                    continue;
                }
                String id = text(node, "id");
                if (id == null || id.isBlank() || BUILTINS.containsKey(id)) {
                    continue; // 未知或覆盖内置主题 id 的条目直接丢弃
                }
                merged.add(new ThemeEntry(id, text(node, "label"), false,
                        node.path("enabled").asBoolean(true),
                        versionToUrl(text(node, "cssUrl"))));
            }
        }
        // 文件系统扫描（内置 themes/ 目录 + 上传目录）：发现即登记为 enabled。
        for (Map.Entry<String, String> file : scannedFileThemes().entrySet()) {
            String id = file.getKey();
            if (BUILTINS.containsKey(id) || containsId(merged, id)) {
                continue;
            }
            merged.add(new ThemeEntry(id, humanize(id), false, true,
                    versionToUrl(file.getValue()),
                    layoutCssUrlFor(id), previewUrlFor(id)));
        }
        return merged;
    }

    /**
     * 目录型主题的排版样式表：uploads/themes/{id}/layout.css 存在时返回
     * /uploads/themes/{id}/layout.css。缺失返回 null（主题退回纯 CSS）。
     */
    private String layoutCssUrlFor(String id) {
        String base = "/uploads/themes/" + id;
        if (fileExists(base + "/layout.css")) {
            return versionToUrl(base + "/layout.css");
        }
        return null;
    }

    /** 目录型主题的预览图：uploads/themes/{id}/preview.* 存在时返回 URL。 */
    private String previewUrlFor(String id) {
        String base = "/uploads/themes/" + id;
        for (String ext : new String[]{"png", "jpg", "jpeg", "webp", "gif"}) {
            if (fileExists(base + "/preview." + ext)) {
                return versionToUrl(base + "/preview." + ext);
            }
        }
        return null;
    }

    /**
     * 给主题资源 URL 追加版本号（?v=…）以绕过浏览器与 CDN 缓存：
     * - /assets/ 内置资源追加全局构建版本号（QuteGlobalProvider.assetVersion()）；
     * - /uploads/ 上传主题追加文件 mtime 毫秒时间戳。
     */
    private String versionToUrl(String url) {
        if (url == null || url.isBlank()) {
            return url;
        }
        if (url.startsWith("/assets/")) {
            if (url.contains("?v=") || url.contains("&v=")) {
                return url;
            }
            String version = QuteGlobalProvider.assetVersion();
            if (version == null || version.isBlank()) {
                return url;
            }
            return url + (url.contains("?") ? "&" : "?") + "v=" + version;
        }
        if (!url.startsWith("/uploads/")) {
            return url;
        }
        try {
            java.nio.file.Path path = uploadsPath(url);
            if (path == null || !Files.isRegularFile(path)) {
                return url;
            }
            long lastModified = Files.getLastModifiedTime(path).toMillis();
            if (lastModified <= 0) {
                return url;
            }
            return url + (url.contains("?") ? "&" : "?") + "v=" + lastModified;
        } catch (Exception e) {
            return url;
        }
    }

    /** /uploads/... URL -> media.upload.dir 下的物理路径。 */
    private static java.nio.file.Path uploadsPath(String url) {
        String dir = ConfigProvider.getConfig()
                .getOptionalValue("media.upload.dir", String.class)
                .orElse("uploads");
        String relative = url.startsWith("/uploads/") ? url.substring("/uploads/".length()) : url;
        return java.nio.file.Paths.get(dir, relative);
    }

    private static boolean containsId(List<ThemeEntry> entries, String id) {
        for (ThemeEntry entry : entries) {
            if (entry.id().equals(id)) {
                return true;
            }
        }
        return false;
    }

    /**
     * 校验激活主题：必须是已知且 enabled 的主题，否则回退 dark。
     * 文件主题还需 cssUrl 指向的文件真实存在——缺失/损坏的主题自动回退默认，
     * 满足"主题出错/无对应页面时自动回退到默认主题"。
     */
    public String validateActive(SettingsReader reader, String requested) {
        String candidate = requested == null ? DEFAULT_ACTIVE : requested.trim();
        for (ThemeEntry entry : list(reader)) {
            if (entry.id().equals(candidate) && entry.enabled()) {
                if (entry.cssUrl() != null && !fileExists(entry.cssUrl())) {
                    LOG.debugf("激活主题 %s 的样式文件缺失，回退默认主题 %s", candidate, DEFAULT_ACTIVE);
                    return DEFAULT_ACTIVE;
                }
                return candidate;
            }
        }
        return DEFAULT_ACTIVE;
    }

    /** 公开 manifest JSON（供公开端点 / 前端扩展使用）。 */
    public String manifestJson(SettingsReader reader) {
        List<ThemeEntry> entries = list(reader);
        StringBuilder json = new StringBuilder("{");
        json.append("\"activeTheme\":\"").append(escape(validateActive(reader, activeTheme(reader)))).append("\",");
        json.append("\"themes\":[");
        for (int i = 0; i < entries.size(); i++) {
            ThemeEntry entry = entries.get(i);
            if (i > 0) {
                json.append(',');
            }
            json.append('{')
                    .append("\"id\":\"").append(escape(entry.id())).append('"')
                    .append(",\"label\":\"").append(escape(entry.label() == null ? entry.id() : entry.label())).append('"')
                    .append(",\"builtin\":").append(entry.builtin())
                    .append(",\"enabled\":").append(entry.enabled())
                    .append(",\"cssUrl\":").append(entry.cssUrl() == null ? "null" : '"' + escape(entry.cssUrl()) + '"')
                    .append(",\"layoutCssUrl\":").append(entry.layoutCssUrl() == null ? "null" : '"' + escape(entry.layoutCssUrl()) + '"')
                    .append(",\"previewUrl\":").append(entry.previewUrl() == null ? "null" : '"' + escape(entry.previewUrl()) + '"')
                    .append(",\"version\":").append(entry.version())
                    .append(",\"style\":\"").append(escape(entry.style() == null ? "custom" : entry.style())).append('"')
                    .append(",\"description\":").append(entry.description() == null ? "null" : '"' + escape(entry.description()) + '"')
                    .append('}');
        }
        json.append("]}");
        return json.toString();
    }

    private static String activeTheme(SettingsReader reader) {
        JsonNode themes = appearanceThemes(reader);
        return themes == null ? DEFAULT_ACTIVE : themes.path("activeTheme").asText(DEFAULT_ACTIVE);
    }

    private static JsonNode appearanceThemes(SettingsReader reader) {
        try {
            JsonNode appearance = reader.object(SettingKey.APPEARANCE);
            if (appearance == null || !appearance.isObject()) {
                return null;
            }
            JsonNode themes = appearance.get("themes");
            return themes != null && themes.isObject() ? themes : null;
        } catch (RuntimeException ignored) {
            return null;
        }
    }

    private static String text(JsonNode node, String field) {
        JsonNode value = node.get(field);
        return value == null || value.isNull() ? null : value.asText();
    }

    private static String escape(String value) {
        if (value == null) {
            return "";
        }
        StringBuilder out = new StringBuilder(value.length());
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            switch (c) {
                case '"' -> out.append("\\\"");
                case '\\' -> out.append("\\\\");
                case '\n' -> out.append("\\n");
                case '\r' -> out.append("\\r");
                case '\t' -> out.append("\\t");
                default -> {
                    if (c < 0x20) {
                        out.append(String.format("\\u%04x", (int) c));
                    } else {
                        out.append(c);
                    }
                }
            }
        }
        return out.toString();
    }

    private static String humanize(String id) {
        StringBuilder label = new StringBuilder(id.length());
        boolean upper = false;
        for (int i = 0; i < id.length(); i++) {
            char c = id.charAt(i);
            if (c == '-') {
                upper = true;
                continue;
            }
            if (upper) {
                label.append(Character.toUpperCase(c));
                upper = false;
            } else {
                label.append(c);
            }
        }
        return label.toString();
    }

    /**
     * 文件系统扫描结果（内置 themes/ 目录 + 上传目录），5 秒 TTL 缓存。
     * admin 删除/上传后调用 invalidateScan() 强制刷新。
     */
    private Map<String, String> scannedFileThemes() {
        Map<String, String> snapshot = scannedFiles;
        long now = System.nanoTime();
        if (snapshot != null && (scanTimestampNanos + SCAN_TTL_NANOS) > now) {
            return snapshot;
        }
        synchronized (this) {
            if (scannedFiles != null && (scanTimestampNanos + SCAN_TTL_NANOS) > System.nanoTime()) {
                return scannedFiles;
            }
            Map<String, String> fresh = themeFileService == null
                    ? Map.of()
                    : themeFileService.scanUploadableThemes();
            scannedFiles = fresh;
            scanTimestampNanos = System.nanoTime();
            return fresh;
        }
    }

    /** admin 上传/删除主题后调用，使下一次 list() 重新扫描。 */
    public void invalidateScan() {
        scannedFiles = null;
    }

    /**
     * cssUrl 是否指向真实存在的文件：/assets/ 走已解压的运行时资源目录与 classpath 资源，
     * /uploads/ 走 media.upload.dir。cssUrl 为 null（dark :root 常驻）视为存在。
     */
    private static boolean fileExists(String cssUrl) {
        if (cssUrl == null || cssUrl.isBlank()) {
            return true;
        }
        try {
            String pathOnly = cssUrl.split("[?#]", 2)[0]; // 剥离 ?v= 版本号
            if (pathOnly.startsWith("/assets/")) {
                return StaticResourceBundleService.hasStaticResource(pathOnly);
            }
            if (pathOnly.startsWith("/uploads/")) {
                String dir = ConfigProvider.getConfig()
                        .getOptionalValue("media.upload.dir", String.class)
                        .orElse("uploads");
                Path path = Paths.get(dir, pathOnly.substring("/uploads/".length()));
                return Files.isRegularFile(path);
            }
            return false;
        } catch (Exception e) {
            LOG.warnf(e, "主题文件存在性检查失败: %s", cssUrl);
            return false;
        }
    }

    /** 测试与无容器场景下的直连入口。 */
    public static ThemeRegistry injected() {
        return Arc.container().instance(ThemeRegistry.class).get();
    }

    /**
     * 返回指定主题的 CSS 样式表 URL（供模板 <link> 使用）。
     * 从注册表获取 cssUrl，而非硬编码 /assets/css/themes/{id}.css，
     * 使上传主题（/uploads/themes/{id}/style.css）也能正确加载。
     * 主题不存在或 cssUrl 为空时返回 null。
     */
    public String cssUrlFor(SettingsReader reader, String themeId) {
        if (themeId == null || themeId.isBlank()) {
            return null;
        }
        for (ThemeEntry entry : list(reader)) {
            if (entry.id().equals(themeId)) {
                return entry.cssUrl();
            }
        }
        return null;
    }

    /**
     * 返回指定主题的排版样式表 URL（如上传主题包的 layout.css）。
     */
    public String layoutCssUrlFor(SettingsReader reader, String themeId) {
        if (themeId == null || themeId.isBlank()) {
            return null;
        }
        for (ThemeEntry entry : list(reader)) {
            if (entry.id().equals(themeId)) {
                return entry.layoutCssUrl();
            }
        }
        return null;
    }
}
