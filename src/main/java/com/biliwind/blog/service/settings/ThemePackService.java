package com.biliwind.blog.service.settings;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.enterprise.context.ApplicationScoped;
import org.apache.commons.compress.archivers.ArchiveEntry;
import org.apache.commons.compress.archivers.tar.TarArchiveInputStream;
import org.apache.commons.compress.archivers.zip.ZipArchiveInputStream;
import org.apache.commons.compress.compressors.gzip.GzipCompressorInputStream;
import org.apache.commons.compress.compressors.xz.XZCompressorInputStream;
import org.eclipse.microprofile.config.ConfigProvider;
import org.jboss.logging.Logger;

import java.io.BufferedInputStream;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 主题包解压服务：支持 .zip / .tar.gz / .tar.xz / .tar.zst（主推 zstd）。
 *
 * <p>包结构自适应（WordPress 风格）：
 * <pre>
 *   style.css          必需：主题样式（变量覆盖 + 主题作用域规则）
 *   theme.json        可选：{name, author, description, layoutTweaks{...}}
 *   layout.css       可选：排版覆盖（服务端编译：前置 --layout-* 变量块 + 作者规则）
 *   preview.png/jpg/webp  可选：后台预览图
 *   fonts/**         可选：字体文件（复制到 uploads/themes/{id}/fonts/）
 *   assets/**        可选：主题资产（复制到 uploads/themes/{id}/assets/）
 * </pre>
 * 允许包内单顶层目录包裹（zip 或 tar 都支持），解压时自动剥离。
 * theme.json 的 layoutTweaks 是结构化排版参数，由服务端编译为 --layout-* 变量
 * 注入 layout.css，使主题可以改排版而不必手写 CSS。</p>
 */
@ApplicationScoped
public class ThemePackService {

    private static final Logger LOG = Logger.getLogger(ThemePackService.class);

    private static final Pattern THEME_ID = Pattern.compile("^[a-z0-9-]{1,32}$");

    /** 解压总大小上限（防 zip 炸弹）。 */
    private static final long MAX_TOTAL_BYTES = 20L * 1024 * 1024;
    /** 单个条目大小上限。 */
    private static final long MAX_ENTRY_BYTES = 5L * 1024 * 1024;
    /** 条目数上限。 */
    private static final int MAX_ENTRIES = 512;

    private final ObjectMapper objectMapper;

    /** 测试注入的上传根目录；生产为 null（走 ConfigProvider）。 */
    private final Path uploadDirOverride;

    @jakarta.inject.Inject
    public ThemePackService(ObjectMapper objectMapper) {
        this(objectMapper, null);
    }

    ThemePackService(ObjectMapper objectMapper, Path uploadDirOverride) {
        this.objectMapper = objectMapper;
        this.uploadDirOverride = uploadDirOverride;
    }

    /** 解压结果：写入 uploads/themes/{id}/ 的清单。themeId 为 null 表示失败。 */
    public record PackResult(String themeId, String styleCssUrl, String layoutCssUrl,
                             String previewUrl, List<String> writtenFiles, List<String> warnings) {
    }

    /**
     * 解压主题包到 uploads/themes/{id}/。
     *
     * @param bytes        压缩包字节
     * @param suggestedId 来自表单的 id（可为空，从包内 theme.json/style.css 推断）
     * @return PackResult；失败时 themeId 为 null
     */
    public PackResult extract(byte[] bytes, String suggestedId) {
        if (bytes == null || bytes.length == 0) {
            return fail("主题包为空");
        }
        if (bytes.length > MAX_TOTAL_BYTES * 4) {
            return fail("主题包超过 80MB 上限");
        }
        ArchiveStreamSupplier supplier = openArchive(bytes);
        if (supplier == null) {
            return fail("无法识别的压缩格式（支持 .zip / .tar.gz / .tar.xz / .tar.zst）");
        }
        List<ExtractedEntry> entries = new ArrayList<>();
        try (InputStream in = supplier.stream()) {
            if (supplier.tar()) {
                try (TarArchiveInputStream tar = new TarArchiveInputStream(in)) {
                    loadTarEntries(tar, entries);
                }
            } else {
                // zstd 可能是裸流也可能是 tar.zst：先按 tar 尝试，条目为空再按裸流重读。
                if (supplier.zstd()) {
                    try (TarArchiveInputStream tar = new TarArchiveInputStream(in)) {
                        loadTarEntries(tar, entries);
                    }
                    if (entries.isEmpty()) {
                        // 裸 zstd 流：重新打开（ByteArrayInputStream 可重置）
                        entries = loadZstdRaw(supplier.rawBytes());
                    }
                } else {
                    try (ZipArchiveInputStream zip = new ZipArchiveInputStream(in)) {
                        loadZipEntries(zip, entries);
                    }
                }
            }
        } catch (IOException e) {
            return fail("解压失败：" + e.getMessage());
        }
        if (entries.isEmpty()) {
            return fail("主题包内没有文件");
        }

        // 剥离单顶层目录（自适应 zip 内打包了文件夹的情况）
        String strip = detectTopLevelDir(entries);
        List<ExtractedEntry> safe = new ArrayList<>();
        for (ExtractedEntry e : entries) {
            String path = e.relativePath();
            if (strip != null && path.length() > strip.length() + 1
                    && path.startsWith(strip + "/")) {
                path = path.substring(strip.length() + 1);
                e = new ExtractedEntry(path, e.bytes());
            }
            if (isDirectoryEntry(e) || path.isBlank()) {
                continue;
            }
            if (!isSafeRelative(path)) {
                continue; // 绝对路径/回溯条目直接丢弃
            }
            safe.add(e);
        }
        if (safe.stream().noneMatch(e -> e.name().equalsIgnoreCase("style.css"))) {
            return fail("主题包缺少 style.css（必需文件）");
        }

        // 主题 id：表单优先，其次 theme.json，再次 style.css 推断
        String themeId = suggestedId == null || suggestedId.isBlank()
                ? detectThemeId(safe)
                : suggestedId.trim();
        if (!THEME_ID.matcher(themeId).matches()) {
            return fail("主题 id 必须匹配 ^[a-z0-9-]{1,32}$：" + themeId);
        }
        if (ThemeRegistry.BUILTINS.containsKey(themeId)) {
            return fail("主题 id 与内置主题重名：" + themeId);
        }

        JsonNode manifest = readManifest(safe);
        ExtractedEntry styleCss = pickEntry(safe, "style.css");
        ExtractedEntry layoutCss = pickEntry(safe, "layout.css");
        ExtractedEntry preview = pickPreview(safe);

        Path themeDir = resolveThemeDir(themeId);
        try {
            deleteRecursively(themeDir);
            Files.createDirectories(themeDir);
            List<String> written = new ArrayList<>();
            for (ExtractedEntry e : safe) {
                if (e == styleCss || e == layoutCss || e == preview) {
                    continue; // 单独处理
                }
                Path target = themeDir.resolve(e.relativePath()).normalize();
                if (!target.startsWith(themeDir)) {
                    continue; // 二次保险
                }
                Files.createDirectories(target.getParent());
                Files.write(target, e.bytes());
                written.add(e.relativePath());
            }
            // style.css -> themeDir/style.css
            // 旧格式 `:root{--var:val}` 自动转换为 `.dark{--var:val}`，
            // 使主题包在 `<html class="dark">` 下生效（新系统期望 .dark/.light 变量块）。
            String styleSource = new String(styleCss.bytes(), StandardCharsets.UTF_8);
            String normalizedStyle = normalizeRootToDark(styleSource);
            Files.writeString(themeDir.resolve("style.css"), normalizedStyle, StandardCharsets.UTF_8);
            written.add("style.css");
            // layout.css：服务端编译的 --layout-* 变量块 + 作者规则
            String layoutCssSource = layoutCss == null ? ""
                    : new String(layoutCss.bytes(), StandardCharsets.UTF_8);
            String compiledLayout = compileLayout(layoutCssSource, manifest);
            Files.writeString(themeDir.resolve("layout.css"), compiledLayout, StandardCharsets.UTF_8);
            String styleCssUrl = "/uploads/themes/" + themeId + "/style.css";
            String layoutCssUrl = compiledLayout.isBlank() ? null
                    : "/uploads/themes/" + themeId + "/layout.css";
            String previewUrl = preview == null ? null
                    : "/uploads/themes/" + themeId + "/" + preview.relativePath();
            LOG.infof("主题包解压完成: %s (%d 文件)", themeId, written.size());
            return new PackResult(themeId, styleCssUrl, layoutCssUrl, previewUrl, written, List.of());
        } catch (IOException e) {
            LOG.errorf(e, "主题包写入失败: %s", themeId);
            return fail("主题写入失败：" + e.getMessage());
        }
    }

    // ==================== 解压格式探测 ====================

    private interface ArchiveStreamSupplier {
        InputStream stream();

        boolean tar();

        /** zstd 分支：裸流还是 tar.zst 需两种尝试。 */
        boolean zstd();

        /** 裸流重读（ByteArrayInputStream 可重置）。 */
        byte[] rawBytes();
    }

    /** 按魔数探测压缩格式：zstd(28 B5 2F FD) / gzip(1F 8B) / xz FD 7F XZ / zip PK\x03\x04。 */
    private ArchiveStreamSupplier openArchive(byte[] bytes) {
        if (bytes.length >= 4
                && (bytes[0] & 0xFF) == 0x28 && (bytes[1] & 0xFF) == 0xB5
                && (bytes[2] & 0xFF) == 0x2F && (bytes[3] & 0xFF) == 0xFD) {
            return new ArchiveStreamSupplier() {
                @Override
                public InputStream stream() {
                    try {
                        return new com.github.luben.zstd.ZstdInputStream(
                                new BufferedInputStream(new ByteArrayInputStream(bytes)));
                    } catch (IOException e) {
                        return new ByteArrayInputStream(new byte[0]);
                    }
                }

                @Override
                public boolean tar() {
                    return true; // 可能是 tar.zst：先按 tar 尝试
                }

                @Override
                public boolean zstd() {
                    return true;
                }

                @Override
                public byte[] rawBytes() {
                    return bytes;
                }
            };
        }
        if (bytes.length >= 2 && (bytes[0] & 0xFF) == 0x1F && (bytes[1] & 0xFF) == 0x8B) {
            return new ArchiveStreamSupplier() {
                @Override
                public InputStream stream() {
                    try {
                        return new GzipCompressorInputStream(new ByteArrayInputStream(bytes));
                    } catch (IOException e) {
                        return new ByteArrayInputStream(new byte[0]);
                    }
                }

                @Override
                public boolean tar() {
                    return true;
                }

                @Override
                public boolean zstd() {
                    return false;
                }

                @Override
                public byte[] rawBytes() {
                    return bytes;
                }
            };
        }
        if (bytes.length >= 6 && (bytes[0] & 0xFF) == 0xFD && (bytes[1] & 0xFF) == 0x7F
                && bytes[2] == 'X' && bytes[3] == 'Z' && bytes[4] == 0x00) {
            return new ArchiveStreamSupplier() {
                @Override
                public InputStream stream() {
                    try {
                        return new XZCompressorInputStream(new ByteArrayInputStream(bytes));
                    } catch (IOException e) {
                        return new ByteArrayInputStream(new byte[0]);
                    }
                }

                @Override
                public boolean tar() {
                    return true;
                }

                @Override
                public boolean zstd() {
                    return false;
                }

                @Override
                public byte[] rawBytes() {
                    return bytes;
                }
            };
        }
        if (bytes.length >= 4 && (bytes[0] & 0xFF) == 0x50 && (bytes[1] & 0xFF) == 0x4B
                && (bytes[2] & 0xFF) == 0x03 && (bytes[3] & 0xFF) == 0x04) {
            return new ArchiveStreamSupplier() {
                @Override
                public InputStream stream() {
                    return new ByteArrayInputStream(bytes);
                }

                @Override
                public boolean tar() {
                    return false;
                }

                @Override
                public boolean zstd() {
                    return false;
                }

                @Override
                public byte[] rawBytes() {
                    return bytes;
                }
            };
        }
        return null;
    }

    private void loadTarEntries(TarArchiveInputStream tar, List<ExtractedEntry> out)
            throws IOException {
        int count = 0;
        ArchiveEntry entry;
        while ((entry = tar.getNextEntry()) != null) {
            if (++count > MAX_ENTRIES) {
                throw new IOException("条目数超过上限 " + MAX_ENTRIES);
            }
            if (!tar.canReadEntryData(entry)) {
                continue;
            }
            String name = entry.getName();
            if (name == null || name.isBlank()) {
                continue;
            }
            out.add(new ExtractedEntry(name, readBounded(tar, entry.getSize())));
        }
    }

    /** 裸 zstd 流（非 tar）：解压为一个 style.css 条目。 */
    private List<ExtractedEntry> loadZstdRaw(byte[] compressed) {
        List<ExtractedEntry> out = new ArrayList<>();
        try (InputStream in = new com.github.luben.zstd.ZstdInputStream(
                new BufferedInputStream(new ByteArrayInputStream(compressed)))) {
            byte[] data = readBounded(in, -1L);
            if (data.length > 0) {
                out.add(new ExtractedEntry("style.css", data));
            }
        } catch (IOException e) {
            LOG.warnf(e, "裸 zstd 流解压失败");
        }
        return out;
    }

    private void loadZipEntries(ZipArchiveInputStream zip, List<ExtractedEntry> out)
            throws IOException {
        int count = 0;
        org.apache.commons.compress.archivers.zip.ZipArchiveEntry entry;
        while ((entry = zip.getNextEntry()) != null) {
            if (++count > MAX_ENTRIES) {
                throw new IOException("条目数超过上限 " + MAX_ENTRIES);
            }
            if (entry.isDirectory()) {
                out.add(new ExtractedEntry(entry.getName(), new byte[0]));
                continue;
            }
            String name = entry.getName();
            if (name == null || name.isBlank()) {
                continue;
            }
            out.add(new ExtractedEntry(name, readBounded(zip, entry.getSize())));
        }
    }

    private static byte[] readBounded(InputStream in, long declaredSize) throws IOException {
        // 流式 zip 条目可能拿不到声明大小（-1）：退化为按上限读。
        long limit = declaredSize >= 0 ? Math.min(declaredSize, MAX_ENTRY_BYTES) : MAX_ENTRY_BYTES;
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        byte[] chunk = new byte[8192];
        long total = 0;
        int n;
        while ((n = in.read(chunk)) != -1) {
            total += n;
            if (total > limit) {
                throw new IOException("单个文件超过 " + MAX_ENTRY_BYTES + " 字节上限");
            }
            buf.write(chunk, 0, n);
        }
        if (total > MAX_TOTAL_BYTES) {
            throw new IOException("解压后总大小超过 " + MAX_TOTAL_BYTES + " 字节上限");
        }
        return buf.toByteArray();
    }

    // ==================== 条目解析 ====================

    private record ExtractedEntry(String relativePath, byte[] bytes) {
        String name() {
            String n = relativePath();
            int slash = n.lastIndexOf('/');
            return slash >= 0 ? n.substring(slash + 1) : n;
        }
    }

    private static boolean isDirectoryEntry(ExtractedEntry e) {
        return e.bytes().length == 0 && e.relativePath().endsWith("/");
    }

    /** 若所有条目共享同一顶层目录，返回该目录名；否则 null（自适应文件夹包裹）。 */
    private static String detectTopLevelDir(List<ExtractedEntry> entries) {
        String top = null;
        for (ExtractedEntry e : entries) {
            if (isDirectoryEntry(e) || e.relativePath().isBlank()) {
                continue;
            }
            String first = topLevelSegment(e.relativePath());
            if (first == null) {
                return null;
            }
            if (top == null) {
                top = first;
            } else if (!top.equals(first)) {
                return null;
            }
        }
        return top;
    }

    private static String topLevelSegment(String path) {
        int slash = path.indexOf('/');
        String first = slash < 0 ? path : path.substring(0, slash);
        if (first.isBlank() || first.contains("\\") || first.contains("/")) {
            return null;
        }
        return first;
    }

    private static boolean isSafeRelative(String path) {
        if (path.startsWith("/") || path.startsWith("\\") || path.contains("..")) {
            return false;
        }
        return path.chars().noneMatch(c -> c == '\0');
    }

    private static ExtractedEntry pickEntry(List<ExtractedEntry> entries, String fileName) {
        for (ExtractedEntry e : entries) {
            if (e.name().equalsIgnoreCase(fileName) && !isDirectoryEntry(e)) {
                return e;
            }
        }
        return null;
    }

    private JsonNode readManifest(List<ExtractedEntry> entries) {
        ExtractedEntry manifest = pickEntry(entries, "theme.json");
        if (manifest == null) {
            return null;
        }
        try {
            return objectMapper.readTree(manifest.bytes());
        } catch (Exception e) {
            return null;
        }
    }

    private String detectThemeId(List<ExtractedEntry> entries) {
        JsonNode manifest = readManifest(entries);
        if (manifest != null) {
            String name = manifest.path("name").asText("");
            if (!name.isBlank()) {
                String slug = slugify(name);
                if (slug != null) {
                    return slug;
                }
            }
        }
        // 从 style.css 的首个 /* Theme Name: X */ 注释推断
        ExtractedEntry style = pickEntry(entries, "style.css");
        if (style != null) {
            String head = new String(style.bytes(), 0,
                    Math.min(style.bytes().length, 4096), StandardCharsets.UTF_8);
            Matcher m = Pattern.compile("Theme\\s*Name\\s*:\\s*(.+?)\\s*(\\r?\\n|\\*/)")
                    .matcher(head);
            if (m.find()) {
                String slug = slugify(m.group(1));
                if (slug != null) {
                    return slug;
                }
            }
        }
        return "theme";
    }

    private static String slugify(String name) {
        if (name == null) {
            return null;
        }
        String slug = name.trim()
                .toLowerCase(Locale.ROOT)
                .replaceAll("[^a-z0-9]+", "-")
                .replaceAll("^-+|-+$", "");
        return slug.isEmpty() ? null : slug;
    }

    private static ExtractedEntry pickPreview(List<ExtractedEntry> entries) {
        for (String ext : new String[]{"png", "jpg", "jpeg", "webp", "gif"}) {
            ExtractedEntry e = pickEntry(entries, "preview." + ext);
            if (e != null) {
                return e;
            }
        }
        return null;
    }

    // ==================== 排版编译 ====================

    /**
     * 编译 layout.css：前置服务端生成的 --layout-* 变量块，再拼接作者手写规则。
     * theme.json 的 layoutTweaks 提供结构化参数；未知参数忽略并记 warning。
     */
    String compileLayout(String authorCss, JsonNode manifest) {
        List<String> warnings = new ArrayList<>();
        Map<String, String> tweaks = new LinkedHashMap<>();
        if (manifest != null && manifest.isObject() && manifest.has("layoutTweaks")
                && manifest.get("layoutTweaks").isObject()) {
            var node = manifest.get("layoutTweaks");
            List<String> fields = new ArrayList<>();
            node.fieldNames().forEachRemaining(fields::add);
            for (String field : fields) {
                if (!node.get(field).isTextual()) {
                    continue;
                }
                String var = layoutVarName(field);
                if (var == null) {
                    warnings.add("忽略未知排版参数：" + field);
                    continue;
                }
                String value = normalizeLayoutValue(var, node.get(field).asText(), warnings);
                if (value != null) {
                    tweaks.put(var, value);
                }
            }
        }
        StringBuilder out = new StringBuilder();
        if (!tweaks.isEmpty()) {
            out.append(":root{");
            boolean first = true;
            for (Map.Entry<String, String> e : tweaks.entrySet()) {
                if (!first) {
                    out.append(';');
                }
                first = false;
                out.append(e.getKey()).append(':').append(e.getValue());
            }
            out.append("}\n");
        }
        out.append(authorCss == null ? "" : authorCss);
        if (!warnings.isEmpty()) {
            out.append("\n/* ").append(String.join("; ", warnings)).append(" */\n");
        }
        return out.toString();
    }

    /** layoutTweaks 字段名 -> --layout-* 变量名。 */
    private static String layoutVarName(String field) {
        return switch (field) {
            case "contentWidth" -> "--layout-content-width";
            case "contentMaxWidth" -> "--layout-content-max-width";
            case "contentMinWidth" -> "--layout-content-min-width";
            case "paragraphSpacing" -> "--layout-paragraph-spacing";
            case "lineHeight" -> "--layout-line-height";
            case "fontScale" -> "--layout-font-scale";
            case "articleFontFamily" -> "--layout-article-font-family";
            case "articleFontSize" -> "--layout-article-font-size";
            case "headingScale" -> "--layout-heading-scale";
            case "codeBlockFontSize" -> "--layout-code-block-font-size";
            case "codeBlockLineHeight" -> "--layout-code-block-line-height";
            case "listIndent" -> "--layout-list-indent";
            case "tableFontSize" -> "--layout-table-font-size";
            case "quotePadding" -> "--layout-quote-padding";
            case "radiusScale" -> "--layout-radius-scale";
            case "contentPadding" -> "--layout-content-padding";
            default -> null;
        };
    }

    /** 排版值归一化：比例类参数做范围检查；长度/字体类做基本合法性检查。 */
    private static String normalizeLayoutValue(String var, String value, List<String> warnings) {
        String v = value.trim();
        if (v.isEmpty()) {
            warnings.add("排版参数 " + var + " 为空，已忽略");
            return null;
        }
        if (var.endsWith("-scale") || var.endsWith("-line-height")
                || var.endsWith("-font-scale")) {
            double d;
            try {
                d = Double.parseDouble(v);
            } catch (NumberFormatException e) {
                warnings.add("排版参数 " + var + " 不是数字：" + v);
                return null;
            }
            if (d <= 0 || d > 10) {
                warnings.add("排版参数 " + var + " 超出范围(0,10]：" + v);
                return null;
            }
            return String.valueOf(d);
        }
        if (v.matches("^\\d+(\\.\\d+)?(px|em|rem|%|vh|vw|s|ms)?$")) {
            return v;
        }
        if (v.matches("^[\\w\\s,\\-'\"]+$")) {
            return v; // 字体名等复合值
        }
        warnings.add("排版参数 " + var + " 值无法识别：" + v);
        return null;
    }

    /**
     * 把旧格式 `:root{--var:val}` 转换为 `.dark{--var:val}`，
     * 使主题包在 `<html class="dark">` 下生效。新系统期望 .dark/.light 变量块。
     * 已经是 .dark 的内容保持不变。
     */
    String normalizeRootToDark(String css) {
        if (css == null || css.isBlank()) {
            return css;
        }
        // :root { ... } -> .dark { ... }
        String result = css.replaceFirst(
                "(?m)^:root\\s*\\{",
                ".dark {");
        // :root{...} (无空格) -> .dark{...}
        result = result.replaceFirst(
                ":root\\s*\\{",
                ".dark {");
        return result;
    }

    // ==================== 文件系统 ====================

    private static Path themeDir(String themeId) {
        String dir = ConfigProvider.getConfig()
                .getOptionalValue("media.upload.dir", String.class)
                .orElse("uploads");
        return Paths.get(dir, "themes", themeId);
    }

    /** 生产路径（ConfigProvider）；测试路径（uploadDirOverride）。 */
    private Path resolveThemeDir(String themeId) {
        if (uploadDirOverride != null) {
            return uploadDirOverride.resolve("themes").resolve(themeId);
        }
        return themeDir(themeId);
    }

    private static void deleteRecursively(Path dir) throws IOException {
        if (!Files.exists(dir)) {
            return;
        }
        try (var stream = Files.walk(dir)) {
            List<Path> paths = stream.sorted(Comparator.reverseOrder()).toList();
            for (Path p : paths) {
                Files.deleteIfExists(p);
            }
        }
    }

    /** 解压失败：返回 themeId 为 null 的 PackResult。 */
    private static PackResult fail(String message) {
        LOG.warnf("主题包解压失败: %s", message);
        return new PackResult(null, null, null, null, List.of(), List.of(message));
    }
}
