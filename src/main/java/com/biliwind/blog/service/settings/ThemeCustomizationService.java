package com.biliwind.blog.service.settings;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.enterprise.context.ApplicationScoped;

import java.net.URI;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * 主题高自由度定制编译服务（吸收 Zibll 配色与多位置自定义思路）。
 *
 * <p>将 {@link SettingKey#APPEARANCE} 中的配色方案、布局位置、背景图、圆角覆盖、
 * 毛玻璃开关、登录弹窗配置与自定义 CSS 编译为安全的服务端首屏 CSS 与模板元数据，
 * 做到零闪烁（Zero-FOUC）渲染。</p>
 */
@ApplicationScoped
public class ThemeCustomizationService {

    private static final Pattern HEX_6 = Pattern.compile("^#[0-9a-fA-F]{6}$");
    private static final Pattern HEX_3 = Pattern.compile("^#[0-9a-fA-F]{3}$");
    private static final Pattern STYLE_CLOSE_TAG = Pattern.compile("</\\s*style", Pattern.CASE_INSENSITIVE);

    /** Zibll 风格预置主题高亮色板。key="theme" 表示跟随当前主题内置高亮色。 */
    public static final Map<String, String> ACCENT_PRESETS;

    static {
        Map<String, String> presets = new LinkedHashMap<>();
        presets.put("theme", "");
        presets.put("sky", "#0ea5e9");
        presets.put("zibll-pink", "#f04494");
        presets.put("rose", "#fd2760");
        presets.put("violet", "#ae53f3");
        presets.put("indigo", "#627bf5");
        presets.put("cyan", "#00a2e3");
        presets.put("teal", "#16b597");
        presets.put("emerald", "#36af18");
        presets.put("lime", "#8fb107");
        presets.put("amber", "#d97706");
        presets.put("orange", "#e06711");
        presets.put("crimson", "#f74735");
        ACCENT_PRESETS = Map.copyOf(presets);
    }

    public record ThemeOptions(
            String defaultThemeMode,
            String sidebarPosition,
            int layoutMaxWidth,
            String cardRadiusOverride,
            boolean backdropBlurEnabled,
            String themeTogglePosition,
            String headerStyle,
            String accentPreset,
            String accentColor,
            String darkAccentColor,
            String pageBgImage,
            String darkPageBgImage,
            boolean loginModalEnabled,
            String loginModalPosition,
            String loginModalCoverImage,
            String loginModalTitle,
            String loginModalSubtitle,
            String customCss) {
    }

    public ThemeOptions read(SettingsReader reader) {
        JsonNode appearance = reader == null ? null : reader.object(SettingKey.APPEARANCE);
        return read(appearance);
    }

    public ThemeOptions read(JsonNode appearance) {
        if (appearance == null || !appearance.isObject()) {
            return defaults();
        }
        String defaultThemeMode = pickAllowed(text(appearance, "default_theme_mode"),
                "dark", "dark", "light", "auto");
        String sidebarPosition = pickAllowed(text(appearance, "sidebar_position"),
                "right", "right", "left", "hidden");
        int layoutMaxWidth = clamp(appearance.path("layout_max_width").asInt(1400), 1080, 1920);
        String cardRadiusOverride = pickAllowed(text(appearance, "card_radius_override"),
                "theme", "theme", "0px", "6px", "12px", "16px", "24px");
        boolean backdropBlurEnabled = appearance.path("backdrop_blur_enabled").asBoolean(true);
        String themeTogglePosition = pickAllowed(text(appearance, "theme_toggle_position"),
                "header", "header", "floating", "both", "hidden");
        String headerStyle = pickAllowed(text(appearance, "header_style"),
                "default", "default", "centered", "compact");
        String accentPreset = text(appearance, "accent_preset");
        if (accentPreset == null || !ACCENT_PRESETS.containsKey(accentPreset)) {
            accentPreset = "theme";
        }
        String accentColor = normalizeHex(text(appearance, "accent_color"));
        String darkAccentColor = normalizeHex(text(appearance, "dark_accent_color"));
        String pageBgImage = sanitizeAssetUrl(text(appearance, "page_bg_image"));
        String darkPageBgImage = sanitizeAssetUrl(text(appearance, "dark_page_bg_image"));
        boolean loginModalEnabled = appearance.path("login_modal_enabled").asBoolean(true);
        String loginModalPosition = pickAllowed(text(appearance, "login_modal_position"),
                "center", "center", "left", "right");
        String loginModalCoverImage = sanitizeAssetUrl(text(appearance, "login_modal_cover_image"));
        String loginModalTitle = safeText(text(appearance, "login_modal_title"), 80);
        String loginModalSubtitle = safeText(text(appearance, "login_modal_subtitle"), 180);
        String customCss = sanitizeCss(text(appearance, "custom_css"));

        return new ThemeOptions(
                defaultThemeMode,
                sidebarPosition,
                layoutMaxWidth,
                cardRadiusOverride,
                backdropBlurEnabled,
                themeTogglePosition,
                headerStyle,
                accentPreset,
                accentColor,
                darkAccentColor,
                pageBgImage,
                darkPageBgImage,
                loginModalEnabled,
                loginModalPosition,
                loginModalCoverImage,
                loginModalTitle,
                loginModalSubtitle,
                customCss);
    }

    public static ThemeOptions defaults() {
        return new ThemeOptions(
                "dark",
                "right",
                1400,
                "theme",
                true,
                "header",
                "default",
                "theme",
                "",
                "",
                "",
                "",
                true,
                "center",
                "",
                "",
                "",
                "");
    }

    /**
     * 生成注入在主题样式表之后的高优先级 CSS 覆盖块（放在 {@code <style nonce=...>} 内）。
     */
    public String compileOverrideCss(SettingsReader reader) {
        return compileOverrideCss(read(reader));
    }

    public String compileOverrideCss(ThemeOptions opts) {
        if (opts == null) {
            return "";
        }
        StringBuilder css = new StringBuilder();

        // 1. 布局最大宽度（始终输出，确保 Tailwind max-w-1400 和主容器跟随配置）
        css.append(":root { --wb-layout-max-width: ").append(opts.layoutMaxWidth()).append("px;");
        if (!"theme".equals(opts.cardRadiusOverride())) {
            css.append(" --wb-radius-card: ").append(opts.cardRadiusOverride()).append(";")
               .append(" --wb-radius-modal: ").append(opts.cardRadiusOverride()).append(";")
               .append(" --radius-lg: ").append(opts.cardRadiusOverride()).append(";");
        }
        css.append(" }\n");

        // 2. Zibll 风格高亮主色覆盖：自定义色优先于预置色，夜间模式可独立覆盖
        String baseAccent = !opts.accentColor().isEmpty()
                ? opts.accentColor()
                : ACCENT_PRESETS.getOrDefault(opts.accentPreset(), "");
        String darkAccent = !opts.darkAccentColor().isEmpty()
                ? opts.darkAccentColor()
                : baseAccent;

        if (!baseAccent.isEmpty()) {
            css.append("html.light, :root { ").append(accentTokenBlock(baseAccent, true)).append(" }\n");
        }
        if (!darkAccent.isEmpty()) {
            css.append("html.dark { ").append(accentTokenBlock(darkAccent, false)).append(" }\n");
        }

        // 3. 卡片圆角显式覆盖（当管理员主动指定圆角而非跟随主题默认风格时）
        if (!"theme".equals(opts.cardRadiusOverride())) {
            css.append("html[data-radius-override=\"custom\"] .card,")
               .append("html[data-radius-override=\"custom\"] .zibll-sidebar-widget,")
               .append("html[data-radius-override=\"custom\"] .wb-feed-card,")
               .append("html[data-radius-override=\"custom\"] .wb-auth-modal-card { ")
               .append("border-radius: ").append(opts.cardRadiusOverride()).append(" !important; }\n");
        }

        // 4. 全局背景图（支持日间与夜间独立配置）
        if (!opts.pageBgImage().isEmpty()) {
            css.append("body { background-image: url('").append(escapeCssUrl(opts.pageBgImage()))
               .append("'); background-size: cover; background-position: center top; background-attachment: fixed; background-repeat: no-repeat; }\n");
        }
        if (!opts.darkPageBgImage().isEmpty()) {
            css.append("html.dark body { background-image: url('").append(escapeCssUrl(opts.darkPageBgImage()))
               .append("'); background-size: cover; background-position: center top; background-attachment: fixed; background-repeat: no-repeat; }\n");
        }

        // 5. 关闭毛玻璃高斯模糊（性能优化 / 偏好）
        if (!opts.backdropBlurEnabled()) {
            css.append("html[data-backdrop-blur=\"off\"] header,")
               .append("html[data-backdrop-blur=\"off\"] .wb-auth-backdrop,")
               .append("html[data-backdrop-blur=\"off\"] .backdrop-blur-md,")
               .append("html[data-backdrop-blur=\"off\"] .backdrop-blur-sm { ")
               .append("-webkit-backdrop-filter: none !important; backdrop-filter: none !important; }\n");
            css.append("html[data-backdrop-blur=\"off\"] { --glass-bg: var(--card-bg); }\n");
        }

        // 6. 管理员自定义 CSS
        if (!opts.customCss().isEmpty()) {
            css.append("/* Admin Custom CSS */\n").append(opts.customCss()).append('\n');
        }

        return css.toString();
    }

    static String accentTokenBlock(String hex, boolean lightMode) {
        int r = Integer.parseInt(hex.substring(1, 3), 16);
        int g = Integer.parseInt(hex.substring(3, 5), 16);
        int b = Integer.parseInt(hex.substring(5, 7), 16);
        // W3C 相对亮度估算，自动选择对比度最佳的前景色
        double luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255.0;
        String fg = luminance > 0.62 ? "#0b1220" : "#ffffff";
        String dimAlpha = lightMode ? "0.10" : "0.15";
        String lineAlpha = lightMode ? "0.22" : "0.28";
        String tagBgAlpha = lightMode ? "0.08" : "0.12";
        String tagBorderAlpha = lightMode ? "0.22" : "0.26";
        return "--accent: " + hex + ";"
                + " --accent-rgb: " + r + ", " + g + ", " + b + ";"
                + " --accent-channels: " + r + " " + g + " " + b + ";"
                + " --accent-dim: rgba(" + r + ", " + g + ", " + b + ", " + dimAlpha + ");"
                + " --accent-line: rgba(" + r + ", " + g + ", " + b + ", " + lineAlpha + ");"
                + " --accent-foreground: " + fg + ";"
                + " --focus-shadow-color: rgba(" + r + ", " + g + ", " + b + ", 0.35);"
                + " --tag-bg: rgba(" + r + ", " + g + ", " + b + ", " + tagBgAlpha + ");"
                + " --tag-bg-hover: rgba(" + r + ", " + g + ", " + b + ", 0.18);"
                + " --tag-text: " + hex + ";"
                + " --tag-border: rgba(" + r + ", " + g + ", " + b + ", " + tagBorderAlpha + ");";
    }

    static String normalizeHex(String raw) {
        if (raw == null) {
            return "";
        }
        String trimmed = raw.trim();
        if (trimmed.isEmpty()) {
            return "";
        }
        if (HEX_6.matcher(trimmed).matches()) {
            return trimmed.toLowerCase(Locale.ROOT);
        }
        if (HEX_3.matcher(trimmed).matches()) {
            char r = trimmed.charAt(1);
            char g = trimmed.charAt(2);
            char b = trimmed.charAt(3);
            return ("#" + r + r + g + g + b + b).toLowerCase(Locale.ROOT);
        }
        return "";
    }

    static String sanitizeAssetUrl(String raw) {
        if (raw == null) {
            return "";
        }
        String trimmed = raw.trim();
        if (trimmed.isEmpty() || trimmed.length() > 1024) {
            return "";
        }
        if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
            return trimmed;
        }
        try {
            URI uri = URI.create(trimmed);
            String scheme = uri.getScheme();
            if (uri.getHost() != null && uri.getUserInfo() == null
                    && ("https".equalsIgnoreCase(scheme) || "http".equalsIgnoreCase(scheme))) {
                return uri.toASCIIString();
            }
        } catch (IllegalArgumentException ignored) {
            return "";
        }
        return "";
    }

    static String sanitizeCss(String raw) {
        if (raw == null || raw.isBlank()) {
            return "";
        }
        String trimmed = raw.trim();
        if (trimmed.length() > 32768) {
            trimmed = trimmed.substring(0, 32768);
        }
        return STYLE_CLOSE_TAG.matcher(trimmed).replaceAll("/* blocked */");
    }

    private static String escapeCssUrl(String url) {
        return url.replace("\\", "\\\\").replace("'", "\\'").replace("\n", "").replace("\r", "");
    }

    private static String text(JsonNode node, String field) {
        JsonNode value = node.get(field);
        return value == null || value.isNull() ? null : value.asText();
    }

    private static String safeText(String raw, int maxLen) {
        if (raw == null) {
            return "";
        }
        String trimmed = raw.trim();
        return trimmed.length() <= maxLen ? trimmed : trimmed.substring(0, maxLen);
    }

    private static String pickAllowed(String raw, String fallback, String... allowed) {
        if (raw == null || raw.isBlank()) {
            return fallback;
        }
        String normalized = raw.trim().toLowerCase(Locale.ROOT);
        for (String item : allowed) {
            if (item.equals(normalized)) {
                return item;
            }
        }
        return fallback;
    }

    private static int clamp(int value, int min, int max) {
        return Math.max(min, Math.min(max, value));
    }
}
