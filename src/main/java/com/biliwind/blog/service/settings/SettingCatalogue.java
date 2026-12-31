package com.biliwind.blog.service.settings;

import com.biliwind.blog.model.BlogRegion;
import com.biliwind.blog.model.SettingLevel;
import com.biliwind.blog.service.SidebarTemplateData;
import com.biliwind.blog.service.ai.CommentModerationPrompt;
import com.biliwind.blog.service.ai.TranslationPrompt;
import com.biliwind.blog.service.ai.UserProfileModerationPrompt;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.eclipse.microprofile.config.ConfigProvider;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * The single source of truth for every database-backed setting: its default,
 * schema, level and secret-ness. The old Liquibase seed INSERTs remain as
 * historical migrations, but the initializer now upserts this catalogue, so
 * migration-only keys and initializer-only keys no longer drift apart.
 */
public final class SettingCatalogue {

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final Map<SettingKey, SettingDefinition> DEFINITIONS = buildDefinitions();
    private static final Map<String, SettingDefinition> BY_KEY = indexByKey(DEFINITIONS);

    private SettingCatalogue() {
    }

    public static List<SettingDefinition> definitions() {
        return List.copyOf(DEFINITIONS.values());
    }

    public static SettingDefinition find(SettingKey key) {
        SettingDefinition definition = key == null ? null : DEFINITIONS.get(key);
        if (definition == null) {
            throw new IllegalArgumentException("Unknown setting key: " + key);
        }
        return definition;
    }

    public static SettingDefinition findByKey(String key) {
        return key == null ? null : BY_KEY.get(key);
    }

    public static boolean requiresVerification(String key) {
        SettingDefinition definition = findByKey(key);
        return definition != null && definition.requiresVerification();
    }

    public static void validate() {
        for (SettingDefinition definition : DEFINITIONS.values()) {
            JsonNode value = definition.defaultValue();
            if (value == null) {
                throw new IllegalStateException("Setting " + definition.key() + " has no default value");
            }
            if ("object".equals(definition.configType()) && !value.isObject()) {
                throw new IllegalStateException("Setting " + definition.key() + " default is not an object");
            }
            if (!"object".equals(definition.configType())) {
                continue;
            }
            JsonNode fields = definition.uiSchema().path("fields");
            if (!fields.isArray()) {
                continue;
            }
            for (JsonNode field : fields) {
                String fieldKey = field.path("key").asText("");
                if (fieldKey.isBlank() || fieldKey.contains(".")) {
                    continue;
                }
                if (!value.has(fieldKey)) {
                    throw new IllegalStateException("Setting " + definition.key()
                            + " schema field " + fieldKey + " has no default");
                }
            }
        }
    }

    private static Map<String, SettingDefinition> indexByKey(Map<SettingKey, SettingDefinition> definitions) {
        Map<String, SettingDefinition> byKey = new LinkedHashMap<>();
        for (SettingDefinition definition : definitions.values()) {
            if (byKey.put(definition.key().key(), definition) != null) {
                throw new IllegalStateException("Duplicate setting key: " + definition.key());
            }
        }
        return Map.copyOf(byKey);
    }

    private static Map<SettingKey, SettingDefinition> buildDefinitions() {
        Map<SettingKey, SettingDefinition> definitions = new LinkedHashMap<>();
        add(definitions, siteInfo());
        add(definitions, siteFooter());
        add(definitions, siteLanguage());
        add(definitions, appearance());
        add(definitions, socialLinks());
        add(definitions, sidebarLayout());
        add(definitions, featureToggles());
        add(definitions, avatar());
        add(definitions, amp());
        add(definitions, analyticsTracking());
        add(definitions, aiCommentAudit());
        add(definitions, aiUserProfileAudit());
        add(definitions, aiTranslation());
        add(definitions, aiOperationConfigs());
        add(definitions, aiTopicMcp());
        add(definitions, elasticsearch());
        add(definitions, securityNetwork());
        add(definitions, securityHttp());
        add(definitions, commentSecurity());
        add(definitions, seo());
        add(definitions, legalTerms());
        add(definitions, legalPrivacy());
        add(definitions, gamification());
        add(definitions, dailyCheckInRewards());
        add(definitions, googleAdsense());
        add(definitions, mofhHosting());
        add(definitions, wespApiEgress());
        return Map.copyOf(definitions);
    }

    private static void add(Map<SettingKey, SettingDefinition> definitions, SettingDefinition definition) {
        definitions.put(definition.key(), definition);
    }

    private static SettingDefinition siteInfo() {
        ObjectNode schema = objectSchema();
        ArrayNode fields = schema.putArray("fields");
        fields.addObject().put("key", "title").put("label", "站点标题").put("widget", "input").put("required", true);
        fields.addObject().put("key", "subtitle").put("label", "站点副标题").put("widget", "input");
        fields.addObject().put("key", "keywords").put("label", "SEO关键词").put("widget", "tag_input");
        fields.addObject().put("key", "description").put("label", "SEO描述").put("widget", "textarea");
        fields.addObject().put("key", "banner_text").put("label", "顶部横幅公告").put("widget", "input")
                .put("hint", "显示在站点顶部的横幅公告文字；留空则不显示横幅。访客可关闭，关闭状态保存在浏览器本地。");
        for (String lang : com.biliwind.blog.common.constant.LanguageConstant.SUPPORTED_LANG_ORDER) {
            String langLabel = "zh-cn".equalsIgnoreCase(lang) ? "中文" : "English";
            fields.addObject().put("key", "title_i18n." + lang).put("label", "站点标题（" + langLabel + "）")
                    .put("widget", "input").put("hint", "可选；留空时使用默认站点标题");
            fields.addObject().put("key", "subtitle_i18n." + lang).put("label", "站点副标题（" + langLabel + "）")
                    .put("widget", "input").put("hint", "可选；留空时使用默认站点副标题");
            fields.addObject().put("key", "keywords_i18n." + lang).put("label", "SEO关键词（" + langLabel + "）")
                    .put("widget", "tag_input").put("hint", "可选；留空时使用默认SEO关键词");
            fields.addObject().put("key", "description_i18n." + lang).put("label", "SEO描述（" + langLabel + "）")
                    .put("widget", "textarea").put("hint", "可选；留空时使用默认SEO描述");
            fields.addObject().put("key", "banner_text_i18n." + lang).put("label", "顶部横幅公告（" + langLabel + "）")
                    .put("widget", "input").put("hint", "可选；留空时使用默认顶部横幅公告");
        }
        fields.addObject().put("key", "author").put("label", "站点作者").put("widget", "input");
        fields.addObject().put("key", "author_url").put("label", "作者公开介绍页").put("widget", "input")
                .put("hint", "填写真实可公开访问的作者主页；仅用于作者姓名与站点作者一致的文章。");
        fields.addObject().put("key", "author_same_as").put("label", "作者身份链接").put("widget", "tag_input")
                .put("hint", "同一作者的公开社交账号或个人主页 URL，每个链接添加为一个标签。");
        fields.addObject()
                .put("key", "site_url")
                .put("label", "本站链接")
                .put("widget", "input")
                .put("required", true)
                .put("hint", "默认链接；用于友链反向链接检测，例如：https://example.com。区域未单独设置时使用此链接。");
        for (BlogRegion region : BlogRegion.values()) {
            if (region == BlogRegion.GLOBAL) {
                continue;
            }
            fields.addObject()
                    .put("key", "site_url_regions." + region.getCode())
                    .put("label", region.getDisplayName() + "本站链接")
                    .put("widget", "input")
                    .put("hint", "可选；留空时使用默认链接");
        }

        ObjectNode value = MAPPER.createObjectNode();
        value.put("title", "WindBlog");
        value.put("subtitle", "极简主义者的技术博客");
        value.putArray("keywords").add("blog").add("tech").add("quarkus");
        value.put("description", "基于 Quarkus 和 Flutter 构建的极简博客系统，支持 AI 摘要与多端同步。");
        value.put("banner_text", "");
        value.putObject("title_i18n");
        value.putObject("subtitle_i18n");
        value.putObject("keywords_i18n");
        value.putObject("description_i18n");
        value.putObject("banner_text_i18n");
        value.put("author", "BiliWind");
        value.put("author_url", "");
        value.putArray("author_same_as");
        value.put("site_url", "http://localhost:8080");
        value.putObject("site_url_regions");
        SettingDefinition definition = definition(SettingKey.SITE_INFO, value, "基础设置", schema, "网站基础信息设置");
        return withRegion(definition, RegionalKind.OBJECT_REGIONS);
    }

    private static SettingDefinition siteFooter() {
        ObjectNode schema = objectSchema();
        ArrayNode fields = schema.putArray("fields");
        fields.addObject().put("key", "copyright").put("label", "版权信息").put("widget", "input");
        fields.addObject().put("key", "icp").put("label", "ICP备案号").put("widget", "input");
        fields.addObject()
                .put("key", "icp_url")
                .put("label", "ICP备案号链接地址")
                .put("widget", "input")
                .put("hint", "可选，填写备案号点击后打开的完整网址");
        fields.addObject().put("key", "public_security_record").put("label", "公安备案号").put("widget", "input");
        fields.addObject()
                .put("key", "public_security_record_url")
                .put("label", "公安备案号链接地址")
                .put("widget", "input")
                .put("hint", "可选，填写备案号点击后打开的完整网址");
        ObjectNode recordDisplayRegionField = fields.addObject();
        recordDisplayRegionField.put("key", "record_display_region");
        recordDisplayRegionField.put("label", "备案号显示区域");
        recordDisplayRegionField.put("widget", "select");
        recordDisplayRegionField.put("hint", "仅在识别为所选区域的请求中显示备案号");
        ArrayNode recordDisplayRegionOptions = recordDisplayRegionField.putArray("options");
        recordDisplayRegionOptions.addObject().put("label", "全部区域").put("value", "all");
        for (BlogRegion region : BlogRegion.values()) {
            recordDisplayRegionOptions.addObject()
                    .put("label", region.getDisplayName())
                    .put("value", region.getCode());
        }
        fields.addObject().put("key", "custom_html").put("label", "自定义页脚HTML").put("widget", "textarea");

        ObjectNode value = MAPPER.createObjectNode();
        value.put("copyright", "© 2026 WindBlog. All rights reserved.");
        value.put("icp", "粤ICP备XXXXXXXX号");
        value.put("icp_url", "");
        value.put("public_security_record", "公网安备 XXXXXXXXXXXX号");
        value.put("public_security_record_url", "");
        value.put("record_display_region", "all");
        value.put("custom_html", "");
        SettingDefinition definition = definition(SettingKey.SITE_FOOTER, value, "基础设置", schema, "网站页脚设置");
        return withRegion(definition, RegionalKind.OBJECT_REGIONS);
    }

    private static SettingDefinition siteLanguage() {
        ObjectNode schema = objectSchema();
        ArrayNode fields = schema.putArray("fields");
        ObjectNode languageField = fields.addObject();
        languageField.put("key", "default_language").put("label", "默认语言").put("widget", "select");
        ArrayNode languageOptions = languageField.putArray("options");
        languageOptions.addObject().put("label", "简体中文").put("value", "zh-cn");
        languageOptions.addObject().put("label", "English").put("value", "en-US");
        ObjectNode value = MAPPER.createObjectNode();
        value.put("default_language", "zh-cn");
        ObjectNode regions = value.putObject("regions");
        regions.put("global", "en-US");
        regions.put("cn", "zh-cn");
        regions.put("hk", "zh-cn");
        regions.put("tw", "zh-cn");
        return withRegion(definition(SettingKey.SITE_LANGUAGE, value, "基础设置", schema,
                "多区域默认语言（global 为国际站默认，未单独配置的区域继承 global）"), RegionalKind.LANGUAGE);
    }

    private static SettingDefinition appearance() {
        ObjectNode schema = objectSchema();
        ArrayNode fields = schema.putArray("fields");
        fields.addObject()
                .put("key", "logo_url")
                .put("label", "站点Logo（SEO结构化数据与社交分享）")
                .put("widget", "media_picker")
                .put("hint", "用于搜索引擎结构化数据（JSON-LD Publisher Logo）及社交媒体分享默认主图（OpenGraph og:image）。支持输入链接或从媒体库选择。");
        fields.addObject()
                .put("key", "favicon_url")
                .put("label", "Favicon（默认）")
                .put("widget", "media_picker")
                .put("hint", "网站默认图标；从媒体库选择图片。页面渲染时会根据访客所在区域自动适配切换 CDN 与域名；也可在下方按区域单独指定。");
        for (BlogRegion region : BlogRegion.values()) {
            if (region == BlogRegion.GLOBAL) {
                continue;
            }
            fields.addObject()
                    .put("key", "favicon_url_regions." + region.getCode())
                    .put("label", region.getDisplayName() + " Favicon")
                    .put("widget", "media_picker")
                    .put("hint", "可选；留空时自动继承默认 Favicon 并按当前区域自动切换 CDN/域名。");
        }
        fields.addObject().put("key", "theme_color").put("label", "浏览器主题色 (theme-color)").put("widget", "input")
                .put("hint", "移动端浏览器地址栏颜色（十六进制，如 #1A1A1A）。");

        ObjectNode defaultModeField = fields.addObject();
        defaultModeField.put("key", "default_theme_mode").put("label", "默认明暗模式").put("widget", "select")
                .put("hint", "新访客首次打开站点时的默认配色模式；访客手动切换后优先记住访客偏好。");
        ArrayNode defaultModeOptions = defaultModeField.putArray("options");
        defaultModeOptions.addObject().put("label", "夜间深色模式").put("value", "dark");
        defaultModeOptions.addObject().put("label", "日间亮色模式").put("value", "light");
        defaultModeOptions.addObject().put("label", "跟随系统 / 昼夜自动").put("value", "auto");

        ObjectNode accentPresetField = fields.addObject();
        accentPresetField.put("key", "accent_preset").put("label", "全局高亮配色方案").put("widget", "select")
                .put("hint", "借鉴 Zibll 配色体系：可选择跟随当前主题原生配色，或切换为全局统一高亮色。");
        ArrayNode accentPresetOptions = accentPresetField.putArray("options");
        accentPresetOptions.addObject().put("label", "跟随当前主题内置配色").put("value", "theme");
        accentPresetOptions.addObject().put("label", "晴空蓝 (#0ea5e9)").put("value", "sky");
        accentPresetOptions.addObject().put("label", "子比洋红 (#f04494)").put("value", "zibll-pink");
        accentPresetOptions.addObject().put("label", "玫瑰红 (#fd2760)").put("value", "rose");
        accentPresetOptions.addObject().put("label", "霓虹紫 (#ae53f3)").put("value", "violet");
        accentPresetOptions.addObject().put("label", "靛蓝 (#627bf5)").put("value", "indigo");
        accentPresetOptions.addObject().put("label", "湖水青 (#00a2e3)").put("value", "cyan");
        accentPresetOptions.addObject().put("label", "翡翠绿 (#16b597)").put("value", "teal");
        accentPresetOptions.addObject().put("label", "草方块绿 (#36af18)").put("value", "emerald");
        accentPresetOptions.addObject().put("label", "青柠绿 (#8fb107)").put("value", "lime");
        accentPresetOptions.addObject().put("label", "琥珀金 (#d97706)").put("value", "amber");
        accentPresetOptions.addObject().put("label", "落日橙 (#e06711)").put("value", "orange");
        accentPresetOptions.addObject().put("label", "绯红 (#f74735)").put("value", "crimson");

        fields.addObject().put("key", "accent_color").put("label", "自定义高亮主色").put("widget", "input")
                .put("hint", "可选，填写 #RRGGBB（如 #f04494），优先级高于上方预置配色；留空则使用预置配色。");
        fields.addObject().put("key", "dark_accent_color").put("label", "夜间模式独立高亮色").put("widget", "input")
                .put("hint", "可选，单独指定夜间模式下的高亮色（#RRGGBB）；留空则沿用上方主色。");

        ObjectNode sidebarPosField = fields.addObject();
        sidebarPosField.put("key", "sidebar_position").put("label", "侧边栏位置").put("widget", "select")
                .put("hint", "控制主内容区与侧边栏的排列位置，或隐藏侧边栏以单栏阅读。");
        ArrayNode sidebarPosOptions = sidebarPosField.putArray("options");
        sidebarPosOptions.addObject().put("label", "右侧侧边栏（默认）").put("value", "right");
        sidebarPosOptions.addObject().put("label", "左侧侧边栏").put("value", "left");
        sidebarPosOptions.addObject().put("label", "隐藏侧边栏（宽屏单栏）").put("value", "hidden");

        fields.addObject().put("key", "layout_max_width").put("label", "页面最大宽度 (px)").put("widget", "number")
                .put("hint", "推荐 1200–1536px（默认 1400px，范围 1080–1920）。");

        ObjectNode radiusField = fields.addObject();
        radiusField.put("key", "card_radius_override").put("label", "卡片与弹窗圆角覆盖").put("widget", "select")
                .put("hint", "默认跟随当前主题原生造型（如默认圆角、纸带直边锯齿、Minecraft 直角方块）；也可强制统一圆角。");
        ArrayNode radiusOptions = radiusField.putArray("options");
        radiusOptions.addObject().put("label", "跟随主题原生风格（推荐）").put("value", "theme");
        radiusOptions.addObject().put("label", "直角 (0px)").put("value", "0px");
        radiusOptions.addObject().put("label", "微圆角 (6px)").put("value", "6px");
        radiusOptions.addObject().put("label", "标准圆角 (12px)").put("value", "12px");
        radiusOptions.addObject().put("label", "大圆角 (16px)").put("value", "16px");
        radiusOptions.addObject().put("label", "超大圆角 (24px)").put("value", "24px");

        ObjectNode headerStyleField = fields.addObject();
        headerStyleField.put("key", "header_style").put("label", "顶部导航栏布局").put("widget", "select")
                .put("hint", "自定义顶部导航的排列方式。");
        ArrayNode headerStyleOptions = headerStyleField.putArray("options");
        headerStyleOptions.addObject().put("label", "标准左右分布").put("value", "default");
        headerStyleOptions.addObject().put("label", "居中导航布局").put("value", "centered");
        headerStyleOptions.addObject().put("label", "紧凑轻量顶栏").put("value", "compact");

        ObjectNode togglePosField = fields.addObject();
        togglePosField.put("key", "theme_toggle_position").put("label", "明暗切换按钮位置").put("widget", "select")
                .put("hint", "自定义访客切换日间/夜间模式按钮的显示位置。");
        ArrayNode togglePosOptions = togglePosField.putArray("options");
        togglePosOptions.addObject().put("label", "顶部导航栏（默认）").put("value", "header");
        togglePosOptions.addObject().put("label", "右下角悬浮按钮").put("value", "floating");
        togglePosOptions.addObject().put("label", "导航栏 + 右下角悬浮").put("value", "both");
        togglePosOptions.addObject().put("label", "隐藏切换按钮（锁定默认模式）").put("value", "hidden");

        fields.addObject().put("key", "backdrop_blur_enabled").put("label", "启用毛玻璃高斯模糊").put("widget", "switch")
                .put("hint", "关闭后顶栏与弹窗使用纯色背景，可在低性能设备上提升渲染帧率。");

        fields.addObject().put("key", "page_bg_image").put("label", "全局背景图（日间/通用）").put("widget", "media_picker")
                .put("hint", "可选，为站点设置全局固定背景图。");
        fields.addObject().put("key", "dark_page_bg_image").put("label", "夜间模式独立背景图").put("widget", "media_picker")
                .put("hint", "可选，夜间模式下的独立背景图；留空则沿用全局背景图。");

        fields.addObject().put("key", "login_modal_enabled").put("label", "启用弹出式登录/注册窗口").put("widget", "switch")
                .put("hint", "开启后点击登录/注册将直接弹出 Zibll 风格多标签认证弹窗；关闭则跳转独立登录页。");

        ObjectNode loginPosField = fields.addObject();
        loginPosField.put("key", "login_modal_position").put("label", "登录弹窗显示位置").put("widget", "select")
                .put("hint", "控制登录弹窗在屏幕中的水平对齐位置。");
        ArrayNode loginPosOptions = loginPosField.putArray("options");
        loginPosOptions.addObject().put("label", "屏幕居中（默认）").put("value", "center");
        loginPosOptions.addObject().put("label", "靠左展示").put("value", "left");
        loginPosOptions.addObject().put("label", "靠右展示").put("value", "right");

        fields.addObject().put("key", "login_modal_cover_image").put("label", "登录弹窗侧边视觉图").put("widget", "media_picker")
                .put("hint", "可选，桌面端登录弹窗左侧展示的品牌封面图；留空则自动渲染当前主题风格渐变装饰。");
        fields.addObject().put("key", "login_modal_title").put("label", "登录弹窗欢迎标题").put("widget", "input")
                .put("hint", "可选，留空时默认显示站点标题。");
        fields.addObject().put("key", "login_modal_subtitle").put("label", "登录弹窗副标题").put("widget", "input")
                .put("hint", "可选，留空时默认显示站点副标题。");
        fields.addObject().put("key", "custom_css").put("label", "全局自定义 CSS").put("widget", "textarea")
                .put("hint", "高级自定义样式，将在主题样式之后注入页面（无需写 <style> 标签）。");

        fields.addObject()
                .put("key", "themes")
                .put("label", "主题注册表")
                .put("widget", "hidden_json")
                .put("hint", "内置主题（default/paper/minecraft/terminal）由 ThemeRegistry 提供；自定义主题可在此扩展，"
                        + "每项 {id,label,cssUrl,enabled}，cssUrl 必须同源且指向 /assets/ 或 uploads。");

        ObjectNode value = MAPPER.createObjectNode();
        value.put("logo_url", "");
        value.put("favicon_url", "");
        value.putObject("favicon_url_regions");
        value.put("theme_color", "#1A1A1A");
        value.put("default_theme_mode", "dark");
        value.put("accent_preset", "theme");
        value.put("accent_color", "");
        value.put("dark_accent_color", "");
        value.put("sidebar_position", "right");
        value.put("layout_max_width", 1400);
        value.put("card_radius_override", "theme");
        value.put("header_style", "default");
        value.put("theme_toggle_position", "header");
        value.put("backdrop_blur_enabled", true);
        value.put("page_bg_image", "");
        value.put("dark_page_bg_image", "");
        value.put("login_modal_enabled", true);
        value.put("login_modal_position", "center");
        value.put("login_modal_cover_image", "");
        value.put("login_modal_title", "");
        value.put("login_modal_subtitle", "");
        value.put("custom_css", "");
        ObjectNode themes = value.putObject("themes");
        themes.put("activeTheme", ThemeRegistry.DEFAULT);
        themes.putArray("customThemes");
        return withRegion(definition(SettingKey.APPEARANCE, value, "外观设置", schema, "外观样式与主题自由化定制设置"),
                RegionalKind.FAVICON);
    }

    private static SettingDefinition socialLinks() {
        ObjectNode schema = objectSchema();
        ArrayNode fields = schema.putArray("fields");
        fields.addObject().put("key", "github").put("label", "GitHub").put("widget", "input");
        fields.addObject().put("key", "twitter").put("label", "Twitter (X)").put("widget", "input");
        fields.addObject().put("key", "email").put("label", "联系邮箱").put("widget", "input");

        ObjectNode value = MAPPER.createObjectNode();
        value.put("github", "https://github.com");
        value.put("twitter", "");
        value.put("email", "admin@windblog.local");
        return definition(SettingKey.SOCIAL_LINKS, value, "外观设置", schema, "社交链接设置");
    }

    private static SettingDefinition sidebarLayout() {
        ObjectNode schema = objectSchema();
        schema.putArray("fields").addObject()
                .put("key", "areas")
                .put("label", "侧边栏场景布局配置")
                .put("widget", "sidebar_layout_editor")
                .put("hint", "按场景（首页、分类/标签/搜索、友链、文章详情、通用默认）拖拽排序小工具并配置参数。");
        return definition(SettingKey.SIDEBAR_LAYOUT, SidebarTemplateData.buildDefaultSidebarLayoutNode(MAPPER),
                "外观设置", schema, "侧边栏小工具布局（支持多场景独立拖拽排序、启停与参数配置）");
    }

    private static SettingDefinition featureToggles() {
        ObjectNode schema = objectSchema();
        ArrayNode fields = schema.putArray("fields");
        fields.addObject().put("key", "enable_comment").put("label", "开启评论").put("widget", "switch");
        fields.addObject().put("key", "enable_registration").put("label", "开启注册").put("widget", "switch");
        fields.addObject().put("key", "enable_user_post_submission").put("label", "允许用户投稿文章").put("widget", "switch");
        fields.addObject().put("key", "enable_ai_summary").put("label", "开启AI摘要").put("widget", "switch");

        ObjectNode value = MAPPER.createObjectNode();
        value.put("enable_comment", true);
        value.put("enable_registration", true);
        value.put("enable_user_post_submission", true);
        value.put("enable_ai_summary", true);
        return definition(SettingKey.FEATURE_TOGGLES, value, "功能设置", schema, "功能开关");
    }

    private static SettingDefinition avatar() {
        ObjectNode schema = objectSchema();
        ArrayNode fields = schema.putArray("fields");
        fields.addObject()
                .put("key", "enabled")
                .put("label", "启用 Cravatar / WeAvatar 自动头像")
                .put("widget", "switch");
        ObjectNode primaryProviderField = fields.addObject();
        primaryProviderField.put("key", "primary_provider")
                .put("label", "主头像源")
                .put("widget", "select");
        ArrayNode primaryOptions = primaryProviderField.putArray("options");
        primaryOptions.addObject().put("label", "Cravatar").put("value", "cravatar");
        primaryOptions.addObject().put("label", "WeAvatar").put("value", "weavatar");

        ObjectNode fallbackProviderField = fields.addObject();
        fallbackProviderField.put("key", "fallback_provider")
                .put("label", "备用头像源")
                .put("widget", "select")
                .put("hint", "主源加载失败时自动切换到备用源");
        ArrayNode fallbackOptions = fallbackProviderField.putArray("options");
        fallbackOptions.addObject().put("label", "WeAvatar").put("value", "weavatar");
        fallbackOptions.addObject().put("label", "Cravatar").put("value", "cravatar");
        fallbackOptions.addObject().put("label", "无（回退本地默认头像）").put("value", "none");

        fields.addObject()
                .put("key", "cravatar_base_url")
                .put("label", "Cravatar 地址")
                .put("widget", "input")
                .put("hint", "可填 https://cravatar.cn/avatar 等镜像地址");
        fields.addObject()
                .put("key", "weavatar_base_url")
                .put("label", "WeAvatar 地址")
                .put("widget", "input");

        ObjectNode hashField = fields.addObject();
        hashField.put("key", "hash_algorithm")
                .put("label", "邮箱哈希算法")
                .put("widget", "select");
        ArrayNode hashOptions = hashField.putArray("options");
        hashOptions.addObject().put("label", "MD5（兼容 QQ 邮箱与传统 Gravatar）").put("value", "md5");
        hashOptions.addObject().put("label", "SHA-256（现代标准，隐私性更高）").put("value", "sha256");

        ObjectNode defaultStyleField = fields.addObject();
        defaultStyleField.put("key", "default_style")
                .put("label", "无头像时的默认样式 (d)")
                .put("widget", "select");
        ArrayNode defaultStyleOptions = defaultStyleField.putArray("options");
        for (String style : List.of("mp", "identicon", "monsterid", "wavatar", "retro", "robohash", "blank", "404")) {
            defaultStyleOptions.addObject().put("label", style).put("value", style);
        }

        ObjectNode ratingField = fields.addObject();
        ratingField.put("key", "rating")
                .put("label", "头像分级 (r)")
                .put("widget", "select");
        ArrayNode ratingOptions = ratingField.putArray("options");
        for (String rating : List.of("g", "pg", "r", "x")) {
            ratingOptions.addObject().put("label", rating).put("value", rating);
        }

        fields.addObject()
                .put("key", "size")
                .put("label", "头像尺寸 (s)")
                .put("widget", "number")
                .put("min", 32)
                .put("max", 512)
                .put("hint", "范围 32–512");
        fields.addObject()
                .put("key", "apply_to_registered_users")
                .put("label", "应用于未上传自定义头像的注册用户")
                .put("widget", "switch");
        fields.addObject()
                .put("key", "apply_to_comments")
                .put("label", "应用于评论区用户（注册用户与填写邮箱的访客）")
                .put("widget", "switch");

        ObjectNode value = MAPPER.createObjectNode();
        value.put("enabled", true);
        value.put("primary_provider", "cravatar");
        value.put("fallback_provider", "weavatar");
        value.put("cravatar_base_url", "https://cravatar.com/avatar");
        value.put("weavatar_base_url", "https://weavatar.com/avatar");
        value.put("hash_algorithm", "md5");
        value.put("default_style", "mp");
        value.put("rating", "g");
        value.put("size", 128);
        value.put("apply_to_registered_users", true);
        value.put("apply_to_comments", true);
        return definition(SettingKey.AVATAR, value, "功能设置", schema, "Cravatar 与 WeAvatar 自动头像设置");
    }

    private static SettingDefinition amp() {
        ObjectNode schema = objectSchema();
        schema.putArray("fields").addObject()
                .put("key", "enabled")
                .put("label", "启用 AMP 页面")
                .put("widget", "switch")
                .put("hint", "关闭后不生成 AMP 页面，也不在文章页提供 AMP 链接；保存后立即生效。");
        ObjectNode value = MAPPER.createObjectNode();
        value.put("enabled", staticBoolean("windblog.amp.enabled", true));
        return definition(SettingKey.AMP, value, "功能设置", schema, "AMP 页面功能设置");
    }

    private static SettingDefinition analyticsTracking() {
        ObjectNode schema = objectSchema();
        ArrayNode fields = schema.putArray("fields");
        fields.addObject().put("key", "enabled").put("label", "启用访问分析").put("widget", "switch")
                .put("hint", "关闭后不向第三方分析服务加载脚本或发送访问事件。");
        fields.addObject().put("key", "scriptUrl").put("label", "追踪脚本 URL").put("widget", "input")
                .put("hint", "HTTPS 地址；本地开发可使用 http://localhost:8080/tracker.js。");
        fields.addObject().put("key", "siteId").put("label", "Lens 站点 ID").put("widget", "input")
                .put("hint", "从 SeeRay Lens 的站点集成页面复制 data-site-id 值。");
        fields.addObject().put("key", "requireConsent").put("label", "要求访客同意").put("widget", "switch")
                .put("hint", "与 SeeRay Lens 站点的需要同意策略保持一致；开启后访客选择前不会发送分析数据，并显示接受/拒绝弹窗。");
        fields.addObject().put("key", "heatmaps").put("label", "启用行为热图").put("widget", "switch")
                .put("hint", "仅发送 Lens 已配置采样的页面行为热图；关闭后不加载热图采集器。");
        fields.addObject().put("key", "webVitals").put("label", "启用 Web Vitals").put("widget", "switch")
                .put("hint", "发送当前页面的 LCP、INP、CLS 指标，不读取页面文本或表单值。");
        fields.addObject().put("key", "forms").put("label", "启用表单分析").put("widget", "switch")
                .put("hint", "仅统计显式标记 data-seeray-form 的表单；不会发送字段名、标签或输入值。");
        fields.addObject().put("key", "media").put("label", "启用媒体分析").put("widget", "switch")
                .put("hint", "仅统计显式标记 data-seeray-media 的音视频播放进度，不发送媒体地址或内容。");
        fields.addObject().put("key", "errors").put("label", "启用浏览器错误分析").put("widget", "switch")
                .put("hint", "发送 Lens 脱敏后的浏览器错误摘要；不发送完整堆栈、页面标题或访客标识。");
        fields.addObject().put("key", "tagManager").put("label", "启用 Tag Manager").put("widget", "switch")
                .put("hint", "加载 Lens 中为本站发布的标签容器；仅执行已发布且符合触发条件的标签。");
        fields.addObject().put("key", "experiments").put("label", "启用 A/B 实验").put("widget", "switch")
                .put("hint", "加载 Lens 实验定义；页面通过 data-seeray-experiment 标记申请变体。");
        fields.addObject().put("key", "privacyPreferences").put("label", "显示隐私偏好入口").put("widget", "switch")
                .put("hint", "在页脚提供 Lens 隐私偏好中心入口，允许访客随时修改同意选择。");
        ObjectNode value = MAPPER.createObjectNode();
        value.put("enabled", false);
        value.put("scriptUrl", "");
        value.put("siteId", "");
        value.put("requireConsent", false);
        value.put("heatmaps", true);
        value.put("webVitals", false);
        value.put("forms", false);
        value.put("media", false);
        value.put("errors", false);
        value.put("tagManager", false);
        value.put("experiments", false);
        value.put("privacyPreferences", true);
        value.putObject("regions");
        return withRegion(definition(SettingKey.ANALYTICS_TRACKING, value, "访问分析", schema,
                "由数据库管理的 SeeRay Lens 追踪配置；保存后自动更新页面 CSP。"), RegionalKind.OBJECT_REGIONS);
    }

    private static SettingDefinition aiCommentAudit() {
        ObjectNode schema = objectSchema();
        ArrayNode fields = schema.putArray("fields");
        fields.addObject().put("key", "prompt").put("label", "AI 审核提示词").put("widget", "textarea").put("required", true);
        fields.addObject().put("key", "autoAudit").put("label", "自动 AI 审核").put("widget", "switch");
        fields.addObject().put("key", "allowAutoDecision").put("label", "允许 AI 自动通过或拒绝").put("widget", "switch");
        ObjectNode value = MAPPER.createObjectNode();
        value.put("prompt", CommentModerationPrompt.DEFAULT_PROMPT);
        value.put("autoAudit", true);
        value.put("allowAutoDecision", false);
        return definition(SettingKey.AI_COMMENT_AUDIT, value, "功能设置", schema, "AI 评论审核设置");
    }

    private static SettingDefinition aiUserProfileAudit() {
        ObjectNode schema = objectSchema();
        ArrayNode fields = schema.putArray("fields");
        fields.addObject().put("key", "prompt").put("label", "资料文本审核提示词").put("widget", "textarea").put("required", true);
        fields.addObject().put("key", "avatarPrompt").put("label", "头像多模态审核提示词").put("widget", "textarea").put("required", true);
        fields.addObject().put("key", "autoAudit").put("label", "自动 AI 审核").put("widget", "switch");
        fields.addObject().put("key", "allowAutoDecision").put("label", "允许 AI 自动通过或拒绝").put("widget", "switch");
        ObjectNode value = MAPPER.createObjectNode();
        value.put("prompt", UserProfileModerationPrompt.DEFAULT_TEXT_PROMPT);
        value.put("avatarPrompt", UserProfileModerationPrompt.DEFAULT_AVATAR_PROMPT);
        value.put("autoAudit", true);
        value.put("allowAutoDecision", false);
        return definition(SettingKey.AI_USER_PROFILE_AUDIT, value, "功能设置", schema, "AI 用户资料（昵称、简介、头像）审核设置");
    }

    private static SettingDefinition aiTranslation() {
        ObjectNode schema = objectSchema();
        ArrayNode fields = schema.putArray("fields");
        fields.addObject().put("key", "prompt").put("label", "AI 翻译提示词")
                .put("widget", "textarea").put("required", true);
        fields.addObject().put("key", "defaultTargetLanguage").put("label", "默认目标语言")
                .put("widget", "input").put("hint", "例如 en-US；翻译管理页会以此作为默认目标语言。");
        ObjectNode value = MAPPER.createObjectNode();
        value.put("prompt", TranslationPrompt.DEFAULT_PROMPT);
        value.put("defaultTargetLanguage", "en-US");
        return definition(SettingKey.AI_TRANSLATION, value, "功能设置", schema,
                "文章翻译提示词与默认目标语言。提示词会用于所有支持翻译的 AI 提供商和轮询组。");
    }

    private static SettingDefinition aiOperationConfigs() {
        ObjectNode schema = objectSchema();
        ArrayNode fields = schema.putArray("fields");
        for (String[] operation : new String[][]{
                {"moderate", "评论审核 AI 配置"},
                {"profile_audit", "用户资料文本审核 AI 配置"},
                {"avatar_audit", "用户头像多模态审核 AI 配置"},
                {"summarize", "AI 摘要配置"},
                {"translate", "AI 翻译配置"},
                {"assistant", "写作助手 AI 配置"},
                {"topic", "话题功能 AI 配置"},
                {"slug", "Slug 翻译/生成 AI 配置"}
        }) {
            ObjectNode field = fields.addObject();
            field.put("key", operation[0]);
            field.put("label", operation[1]);
            field.put("widget", "select");
            field.put("hint", "topic".equals(operation[0])
                    ? "选择单个提供商或轮询组；留空时自动选择。话题生成、话题池和草稿回写全部由 AI API 完成。"
                    : ("slug".equals(operation[0])
                            ? "选择单个提供商或轮询组；留空时自动沿用翻译配置或自动选择。"
                            : "选择单个提供商或轮询组；留空时自动选择"));
            field.putArray("options");
        }
        ObjectNode value = MAPPER.createObjectNode();
        value.put("moderate", "");
        value.put("profile_audit", "");
        value.put("avatar_audit", "");
        value.put("summarize", "");
        value.put("translate", "");
        value.put("assistant", "");
        value.put("topic", "");
        value.put("slug", "");
        return definition(SettingKey.AI_OPERATION_CONFIGS, value, "功能设置", schema,
                "分别指定 AI 评论审核、摘要、翻译、话题和 Slug 生成功能使用的提供商或轮询组。");
    }

    private static SettingDefinition aiTopicMcp() {
        ObjectNode schema = objectSchema();
        ArrayNode fields = schema.putArray("fields");
        fields.addObject()
                .put("key", "toolsEnabled")
                .put("label", "启用 AI 工具与 MCP")
                .put("widget", "switch")
                .put("section", "内置工具");
        fields.addObject()
                .put("key", "maxToolRounds")
                .put("label", "单次写作最大工具调用轮次")
                .put("widget", "number")
                .put("hint", "默认 8，范围 1-12")
                .put("section", "内置工具");
        ArrayNode searchOptions = fields.addObject()
                .put("key", "webSearchProvider")
                .put("label", "Web 搜索引擎")
                .put("widget", "select")
                .put("section", "Web 搜索")
                .putArray("options");
        searchOptions.addObject().put("value", "AUTO").put("label", "自动（优先 SearXNG / Tavily / Serper，回退 DuckDuckGo）");
        searchOptions.addObject().put("value", "DUCKDUCKGO").put("label", "DuckDuckGo（免密钥）");
        searchOptions.addObject().put("value", "SEARXNG").put("label", "SearXNG（自建实例）");
        searchOptions.addObject().put("value", "TAVILY").put("label", "Tavily Search API");
        searchOptions.addObject().put("value", "SERPER").put("label", "Serper (Google Search API)");
        fields.addObject()
                .put("key", "searxngUrl")
                .put("label", "SearXNG 地址")
                .put("widget", "input")
                .put("hint", "例如：https://search.example.com")
                .put("section", "Web 搜索");
        fields.addObject()
                .put("key", "tavilyApiKey")
                .put("label", "Tavily API Key")
                .put("widget", "secret")
                .put("section", "Web 搜索");
        fields.addObject()
                .put("key", "serperApiKey")
                .put("label", "Serper API Key")
                .put("widget", "secret")
                .put("section", "Web 搜索");
        fields.addObject()
                .put("key", "mcpServersJson")
                .put("label", "外部 MCP 服务列表 (JSON)")
                .put("widget", "textarea")
                .put("hint", "[{\"name\":\"my-mcp\",\"url\":\"https://mcp.example.com/mcp\",\"apiKey\":\"\",\"enabled\":true}]")
                .put("section", "外部 MCP");

        ObjectNode value = MAPPER.createObjectNode();
        value.put("toolsEnabled", true);
        value.put("maxToolRounds", 8);
        value.put("webSearchProvider", "AUTO");
        value.put("searxngUrl", "");
        value.put("tavilyApiKey", "");
        value.put("serperApiKey", "");
        value.put("mcpServersJson", "[]");
        return definition(SettingKey.AI_TOPIC_MCP, value, "话题 AI 工具与 MCP", schema,
                "配置话题写作与一句话生成时可供 AI 调用的 Web 搜索、图片转存媒体库与外部 MCP 服务。",
                SettingLevel.CRITICAL, false, Set.of("tavilyApiKey", "serperApiKey"), RegionalKind.NONE);
    }

    private static SettingDefinition elasticsearch() {
        ObjectNode schema = objectSchema();
        ArrayNode fields = schema.putArray("fields");
        fields.addObject()
                .put("key", "enabled")
                .put("label", "启用 Elasticsearch")
                .put("widget", "switch")
                .put("section", "基础设置");
        fields.addObject()
                .put("key", "hosts")
                .put("label", "连接地址")
                .put("widget", "input")
                .put("required", true)
                .put("section", "基础设置")
                .put("hint", "例如：http://elasticsearch:9200");
        fields.addObject().put("key", "username").put("label", "用户名").put("widget", "input").put("section", "基础设置");
        fields.addObject().put("key", "password").put("label", "密码").put("widget", "password").put("section", "基础设置");
        fields.addObject()
                .put("key", "timeout_seconds")
                .put("label", "连接超时（秒）")
                .put("widget", "number")
                .put("section", "基础设置");
        ObjectNode analyzerField = fields.addObject();
        analyzerField.put("key", "analyzer");
        analyzerField.put("label", "分词器");
        analyzerField.put("widget", "select");
        analyzerField.put("section", "基础设置");
        ArrayNode analyzerOptions = analyzerField.putArray("options");
        analyzerOptions.addObject().put("label", "IK 最大词粒度").put("value", "ik_max_word");
        analyzerOptions.addObject().put("label", "IK 智能分词").put("value", "ik_smart");
        analyzerOptions.addObject().put("label", "标准分词器").put("value", "standard");
        fields.addObject().put("key", "synonyms").put("label", "同义词规则").put("widget", "synonym_cards").put("section", "同义词");

        ObjectNode value = MAPPER.createObjectNode();
        value.put("enabled", true);
        value.put("hosts", staticString("elasticsearch.hosts", "http://127.0.0.1:9200"));
        value.put("username", staticString("elasticsearch.username", ""));
        value.put("password", staticString("elasticsearch.password", ""));
        value.put("timeout_seconds", staticInt("elasticsearch.health-check.timeout-seconds", 5));
        value.put("analyzer", "ik_max_word");
        value.putArray("synonyms");
        return definition(SettingKey.ELASTICSEARCH, value, "Elasticsearch", schema,
                "Elasticsearch 搜索、分词与同义词设置", SettingLevel.CRITICAL,
                false, Set.of("password"), RegionalKind.NONE);
    }

    private static SettingDefinition securityNetwork() {
        ObjectNode schema = objectSchema();
        ArrayNode fields = schema.putArray("fields");
        fields.addObject().put("key", "trusted_proxy_cidrs").put("label", "可信代理 CIDR").put("widget", "textarea").put("required", true);
        fields.addObject().put("key", "client_ip_header").put("label", "客户端 IP 请求头").put("widget", "input").put("required", true)
                .put("hint", "支持任意自定义请求头，例如 X-Forwarded-For、Forwarded、X-Real-IP、EO-Connecting-IP（EdgeOne）、CF-Connecting-IP（Cloudflare）。多值头按逗号分隔，可带端口。名称不合法时回退为 X-Forwarded-For。");
        ObjectNode sourceField = fields.addObject();
        sourceField.put("key", "client_ip_source");
        sourceField.put("label", "客户端 IP 获取方式");
        sourceField.put("widget", "select");
        sourceField.put("required", true);
        sourceField.put("hint", "自动：直连来源在可信代理 CIDR 内时读取请求头；网络连接：始终使用 TCP 连接地址；HTTP 头：始终读取请求头，仅在源站只接受可信代理回源时使用，否则请求头可被伪造。读取请求头时从右向左跳过可信代理 CIDR 内的地址，取第一个不可信地址作为访客 IP，因此 CDN 回源地址需加入可信 CIDR，或改用 CDN 提供的单值头。");
        ArrayNode sourceOptions = sourceField.putArray("options");
        sourceOptions.addObject().put("label", "自动（可信代理时读请求头）").put("value", "auto");
        sourceOptions.addObject().put("label", "仅网络连接地址").put("value", "network");
        sourceOptions.addObject().put("label", "仅 HTTP 请求头").put("value", "header");
        ObjectNode value = MAPPER.createObjectNode();
        value.put("trusted_proxy_cidrs", "10.0.0.0/8,172.16.0.0/12,192.168.0.0/16");
        value.put("client_ip_header", "X-Forwarded-For");
        value.put("client_ip_source", "auto");
        return definition(SettingKey.SECURITY_NETWORK, value, "安全设置", schema,
                "可信代理与客户端 IP 解析设置", SettingLevel.CRITICAL);
    }

    private static SettingDefinition securityHttp() {
        ObjectNode schema = objectSchema();
        ArrayNode fields = schema.putArray("fields");
        fields.addObject()
                .put("key", "hsts_enabled")
                .put("label", "启用 HSTS (Strict-Transport-Security)")
                .put("widget", "switch")
                .put("section", "安全响应头")
                .put("hint", "仅在全站 HTTPS 环境下开启，指示浏览器强制通过 HTTPS 访问。");
        fields.addObject()
                .put("key", "csp_enabled")
                .put("label", "启用 Content-Security-Policy (CSP)")
                .put("widget", "switch")
                .put("section", "安全响应头")
                .put("hint", "结合页面一次性 nonce 与 frame-ancestors 'none' 防止 XSS 与点击劫持。");
        fields.addObject()
                .put("key", "csp_enforce")
                .put("label", "强制执行 CSP 策略")
                .put("widget", "switch")
                .put("section", "安全响应头")
                .put("hint", "开启时发送 Content-Security-Policy 强制拦截；关闭时降级为 Content-Security-Policy-Report-Only 仅观察。");
        fields.addObject()
                .put("key", "csp_trusted_types_enabled")
                .put("label", "启用 Trusted Types")
                .put("widget", "switch")
                .put("section", "安全响应头")
                .put("hint", "在 CSP 中附加 require-trusted-types-for 'script'，进一步防御 DOM XSS。");
        fields.addObject()
                .put("key", "csp_img_sources")
                .put("label", "CSP 额外图片来源 (img-src)")
                .put("widget", "input")
                .put("section", "安全响应头")
                .put("hint", "多个来源用英文逗号分隔，仅支持 https:// 或本地开发地址，例如 https://cdn.example.com；留空表示仅允许本站、data: 与 blob:。");
        fields.addObject()
                .put("key", "csp_connect_sources")
                .put("label", "CSP 额外连接来源 (connect-src)")
                .put("widget", "input")
                .put("section", "安全响应头")
                .put("hint", "多个来源用英文逗号分隔，仅支持 https:// 或本地开发地址；留空表示仅允许本站及已启用的分析/广告源。");
        ObjectNode xfoField = fields.addObject();
        xfoField.put("key", "x_frame_options")
                .put("label", "点击劫持防护 (X-Frame-Options)")
                .put("widget", "select")
                .put("section", "安全响应头")
                .put("hint", "控制页面是否允许被 iframe 嵌入，与 CSP frame-ancestors 配合生效。");
        ArrayNode xfoOptions = xfoField.putArray("options");
        xfoOptions.addObject().put("label", "DENY（禁止所有嵌入，推荐）").put("value", "DENY");
        xfoOptions.addObject().put("label", "SAMEORIGIN（仅允许同源嵌入）").put("value", "SAMEORIGIN");
        xfoOptions.addObject().put("label", "关闭（不发送）").put("value", "DISABLED");
        fields.addObject()
                .put("key", "x_content_type_options_nosniff")
                .put("label", "禁止 MIME 嗅探 (X-Content-Type-Options: nosniff)")
                .put("widget", "switch")
                .put("section", "安全响应头");
        ObjectNode referrerField = fields.addObject();
        referrerField.put("key", "referrer_policy")
                .put("label", "引用来源策略 (Referrer-Policy)")
                .put("widget", "select")
                .put("section", "安全响应头");
        ArrayNode referrerOptions = referrerField.putArray("options");
        referrerOptions.addObject().put("label", "strict-origin-when-cross-origin（推荐）").put("value", "strict-origin-when-cross-origin");
        referrerOptions.addObject().put("label", "no-referrer（完全不发送）").put("value", "no-referrer");
        referrerOptions.addObject().put("label", "same-origin（仅同源发送）").put("value", "same-origin");
        referrerOptions.addObject().put("label", "strict-origin（仅发送源站）").put("value", "strict-origin");
        referrerOptions.addObject().put("label", "关闭（不发送）").put("value", "DISABLED");
        fields.addObject()
                .put("key", "permissions_policy")
                .put("label", "浏览器权限策略 (Permissions-Policy)")
                .put("widget", "input")
                .put("section", "安全响应头")
                .put("hint", "限制浏览器敏感硬件/API 权限；留空则不发送该响应头。");
        ObjectNode healthModeField = fields.addObject();
        healthModeField.put("key", "health_public_mode")
                .put("label", "公网 /q/health* 访问模式")
                .put("widget", "select")
                .put("section", "健康检查端点")
                .put("hint", "控制非内网客户端访问 /q/health、/q/health/ready、/q/health/live 等管理端点时的返回内容。");
        ArrayNode healthModeOptions = healthModeField.putArray("options");
        healthModeOptions.addObject().put("label", "仅返回汇总状态 {\"status\":\"UP\"}（推荐）").put("value", "summary");
        healthModeOptions.addObject().put("label", "仅允许内网/本机访问（公网返回 404）").put("value", "private_only");
        healthModeOptions.addObject().put("label", "返回完整健康详情（仅排障临时开启）").put("value", "detailed");
        fields.addObject()
                .put("key", "health_detailed_cidrs")
                .put("label", "允许查看完整健康详情的网段 (CIDR)")
                .put("widget", "textarea")
                .put("section", "健康检查端点")
                .put("hint", "逗号或换行分隔；匹配网段内的本机/内网探针可直接获取完整 checks 详情，经反向代理透传的公网请求将按上方公网模式处理。");

        String initialImgSources = staticString("security.headers.csp.img-sources", "");
        if ("none".equalsIgnoreCase(initialImgSources.trim())) {
            initialImgSources = "";
        }
        String initialConnectSources = staticString("security.headers.csp.connect-sources", "");
        if ("none".equalsIgnoreCase(initialConnectSources.trim())) {
            initialConnectSources = "";
        }
        ObjectNode value = MAPPER.createObjectNode();
        value.put("hsts_enabled", staticBoolean("security.headers.hsts.enabled", false));
        value.put("csp_enabled", true);
        value.put("csp_enforce", staticBoolean("security.headers.csp.enforce", true));
        value.put("csp_trusted_types_enabled", staticBoolean("security.headers.csp.trusted-types.enabled", false));
        value.put("csp_img_sources", initialImgSources);
        value.put("csp_connect_sources", initialConnectSources);
        value.put("x_frame_options", "DENY");
        value.put("x_content_type_options_nosniff", true);
        value.put("referrer_policy", "strict-origin-when-cross-origin");
        value.put("permissions_policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
        value.put("health_public_mode", "summary");
        value.put("health_detailed_cidrs", "127.0.0.0/8,::1/128,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16");
        return definition(SettingKey.SECURITY_HTTP, value, "安全设置", schema,
                "HTTP 安全响应头（CSP、点击劫持、HSTS 等）与 /q/health 健康检查暴露控制，修改后立即生效。",
                SettingLevel.CRITICAL);
    }

    private static SettingDefinition commentSecurity() {
        ObjectNode schema = objectSchema();
        ArrayNode fields = schema.putArray("fields");
        ObjectNode difficultyField = fields.addObject();
        difficultyField.put("key", "pow_difficulty");
        difficultyField.put("label", "评论工作量证明难度（前导零位数）");
        difficultyField.put("widget", "number");
        difficultyField.put("required", true);
        difficultyField.put("hint", "每增加 1 位，客户端计算量翻倍；建议 14-18，16 约等于普通手机 0.5-1 秒。");
        fields.addObject().put("key", "challenge_ttl_seconds").put("label", "评论验证有效期（秒）").put("widget", "number").put("required", true);
        ObjectNode value = MAPPER.createObjectNode();
        value.put("pow_difficulty", 16);
        value.put("challenge_ttl_seconds", 300);
        return definition(SettingKey.COMMENT_SECURITY, value, "安全设置", schema,
                "评论无感工作量证明验证设置", SettingLevel.CRITICAL);
    }

    private static SettingDefinition seo() {
        ObjectNode schema = objectSchema();
        ArrayNode fields = schema.putArray("fields");
        fields.addObject().put("key", "google_site_verification").put("widget", "input").put("label", "Google Search Console 验证码");
        fields.addObject().put("key", "index_enabled").put("widget", "switch").put("label", "允许搜索引擎收录公开页面");
        fields.addObject().put("key", "follow_enabled").put("widget", "switch").put("label", "允许跟踪页面链接");
        fields.addObject().put("key", "internal_link_graph_enabled").put("widget", "switch").put("label", "启用内部链接图")
                .put("hint", "前台显示当前文章的直接引用关系；后台支持递归分析。");
        fields.addObject().put("key", "dynamic_og_enabled").put("widget", "switch").put("label", "启用动态 OG 分享图")
                .put("hint", "当文章正文未包含图片时，自动使用 /og/post/{slug}.png 作为 OpenGraph 与 Twitter 预览图。");
        fields.addObject().put("key", "llms_txt_enabled").put("widget", "switch").put("label", "启用 /llms.txt 与 Markdown 端点")
                .put("hint", "公开 /llms.txt、/llms-full.txt 与 /post/{slug}.md，便于 AI 搜索引擎与编程助手索引和引用。");
        fields.addObject().put("key", "indexnow_enabled").put("widget", "switch").put("label", "启用 IndexNow 实时收录推送")
                .put("hint", "文章发布或更新后自动向 IndexNow（Bing / Yandex 等）推送 URL。");
        fields.addObject().put("key", "indexnow_key").put("widget", "input").put("label", "IndexNow API Key")
                .put("hint", "8-128 位字母、数字或连字符；配置后将在 /{key}.txt 自动提供验证文件。");
        fields.addObject().put("key", "redirect_apex_to_www").put("widget", "switch").put("label", "根域名自动 301 跳转至 www")
                .put("hint", "开启后，访问根域名（如 example.com）会自动 301 跳转到 www 子域名（如 www.example.com），避免重复收录。");
        fields.addObject().put("key", "auto_seo_enabled").put("widget", "switch").put("label", "自动生成文章 SEO 信息")
                .put("hint", "开启后，后台会定期为已发布但缺少 SEO 标题、描述或关键词的文章自动调用 AI 生成并保存。");
        ObjectNode value = MAPPER.createObjectNode();
        value.put("google_site_verification", "");
        value.put("index_enabled", true);
        value.put("follow_enabled", true);
        value.put("internal_link_graph_enabled", false);
        value.put("dynamic_og_enabled", true);
        value.put("llms_txt_enabled", true);
        value.put("indexnow_enabled", false);
        value.put("indexnow_key", "");
        value.put("redirect_apex_to_www", false);
        value.put("auto_seo_enabled", false);
        return definition(SettingKey.SEO, value, "seo", schema, "SEO 收录控制与站点验证");
    }

    private static SettingDefinition legalTerms() {
        ObjectNode schema = objectSchema();
        schema.putArray("fields").addObject()
                .put("key", "html")
                .put("label", "用户协议内容（HTML）")
                .put("widget", "textarea")
                .put("required", true);
        ObjectNode value = MAPPER.createObjectNode();
        value.put("html", DEFAULT_TERMS);
        return definition(SettingKey.LEGAL_TERMS, value, "legal", schema, "公共用户协议内容");
    }

    private static SettingDefinition legalPrivacy() {
        ObjectNode schema = objectSchema();
        ArrayNode fields = schema.putArray("fields");
        fields.addObject().put("key", "html").put("label", "隐私政策内容（HTML）").put("widget", "textarea").put("required", true);
        fields.addObject().put("key", "showAnalyticsOptOut").put("label", "显示统计退出表单").put("widget", "switch")
                .put("hint", "在首页隐私政策页面显示选择退出表单，访客可让当前浏览器停止发送 SeeRay Lens 统计数据。");
        ObjectNode value = MAPPER.createObjectNode();
        value.put("html", DEFAULT_PRIVACY);
        value.put("showAnalyticsOptOut", false);
        return definition(SettingKey.LEGAL_PRIVACY, value, "legal", schema, "公共隐私政策内容");
    }

    private static SettingDefinition gamification() {
        ObjectNode schema = objectSchema();
        ArrayNode fields = schema.putArray("fields");
        fields.addObject().put("key", "level_up_reward").put("label", "升级奖励积分").put("widget", "number");
        fields.addObject().put("key", "comment_exp_reward").put("label", "评论经验奖励").put("widget", "number");
        fields.addObject().put("key", "checkin_exp_reward").put("label", "签到经验奖励").put("widget", "number");
        fields.addObject().put("key", "post_exp_reward").put("label", "投稿经验奖励").put("widget", "number");
        fields.addObject().put("key", "like_exp_reward").put("label", "点赞经验奖励").put("widget", "number");
        ObjectNode value = MAPPER.createObjectNode();
        value.put("level_up_reward", 50);
        value.put("comment_exp_reward", 10);
        value.put("checkin_exp_reward", 10);
        value.put("post_exp_reward", 10);
        value.put("like_exp_reward", 10);
        return definition(SettingKey.GAMIFICATION, value, "功能设置", schema, "等级与行为经验奖励设置");
    }

    private static SettingDefinition dailyCheckInRewards() {
        ObjectNode schema = objectSchema();
        ArrayNode fields = schema.putArray("fields");
        fields.addObject().put("key", "points").put("label", "积分奖励").put("widget", "input").put("required", true);
        fields.addObject().put("key", "experience").put("label", "经验奖励").put("widget", "input");
        ObjectNode value = MAPPER.createObjectNode();
        value.put("points", 10);
        value.putArray("items");
        value.put("experience", 5);
        return definition(SettingKey.DAILY_CHECK_IN_REWARDS, value, "wallet", schema, "每日签到基础奖励配置");
    }

    private static SettingDefinition googleAdsense() {
        ObjectNode schema = objectSchema();
        ArrayNode fields = schema.putArray("fields");
        fields.addObject().put("key", "enabled").put("label", "启用 Google AdSense").put("widget", "switch");
        fields.addObject().put("key", "clientId").put("label", "发布商 ID").put("widget", "input");
        fields.addObject().put("key", "autoAds").put("label", "启用自动广告（AdSense 控制台配置）").put("widget", "switch");
        fields.addObject().put("key", "lazyLoad").put("label", "广告块懒加载").put("widget", "switch");
        fields.addObject().put("key", "rootMargin").put("label", "进入视口前预加载距离（像素，0–2000）").put("widget", "number");
        fields.addObject().put("key", "collapseUnfilled").put("label", "折叠未填充广告").put("widget", "switch");
        fields.addObject().put("key", "blocks").put("label", "广告块 JSON 数组").put("widget", "textarea")
                .put("hint", "Google AdSense 手动广告块已移至「运营管理 → 广告管理」可视化配置。支持位置：header_banner、content_top、feed_in_stream、post_top、post_mid、post_bottom、comments_top、content_bottom、sidebar_top（兼容 sidebar）、sidebar_mid、sidebar_bottom、footer_top。");
        ObjectNode value = MAPPER.createObjectNode();
        value.put("enabled", false);
        value.put("clientId", "ca-pub-4006222603298393");
        value.put("autoAds", false);
        value.put("lazyLoad", true);
        value.put("rootMargin", 300);
        value.put("collapseUnfilled", true);
        value.put("blocks", "[]");
        return definition(SettingKey.GOOGLE_ADSENSE, value, "advertising", schema, "Google AdSense 发布商与全局基础设置（投放与广告块请在「运营管理 → 广告管理」配置）");
    }

    private static SettingDefinition mofhHosting() {
        ObjectNode schema = objectSchema();
        ArrayNode fields = schema.putArray("fields");
        fields.addObject().put("key", "enabled").put("label", "启用 MyOwnFreeHost 免费主机服务").put("widget", "switch")
                .put("hint", "开启后仅对非 CN 区域（global/us/eu/jp/hk/tw）开放注册与管理功能。");
        fields.addObject().put("key", "api_base_url").put("label", "MOFH API 基础地址").put("widget", "input")
                .put("hint", "默认：https://panel.myownfreehost.net");
        fields.addObject().put("key", "api_username").put("label", "API 用户名").put("widget", "input");
        fields.addObject().put("key", "api_password").put("label", "API 密码").put("widget", "password");
        fields.addObject().put("key", "default_plan").put("label", "默认主机套餐名称").put("widget", "input")
                .put("hint", "与 MOFH Reseller Panel 中配置的套餐名称保持一致（通常为小写）。");
        fields.addObject().put("key", "allowed_subdomains").put("label", "允许的免费二级域名后缀").put("widget", "tag_input")
                .put("hint", "例如：example.com；用户可注册 xxx.example.com。");
        fields.addObject().put("key", "allow_custom_domain").put("label", "允许绑定自有域名").put("widget", "switch");
        fields.addObject().put("key", "nameservers").put("label", "DNS Nameservers").put("widget", "tag_input")
                .put("hint", "展示给用户用于将自有域名 NS 指向您的 MOFH 节点。");
        fields.addObject().put("key", "vpanel_url").put("label", "VistaPanel 控制面板地址").put("widget", "input")
                .put("hint", "例如：https://cpanel.yourdomain.com；用于一键跳转/表单登录控制面板。");
        fields.addObject().put("key", "ftp_host").put("label", "FTP 服务器地址").put("widget", "input");
        fields.addObject().put("key", "mysql_host_hint").put("label", "MySQL 主机提示").put("widget", "input")
                .put("hint", "例如：sqlXXX.byetcluster.com（可在 VistaPanel 查看实际节点）。");
        fields.addObject().put("key", "max_accounts_per_user").put("label", "单用户最大主机数量").put("widget", "number");
        fields.addObject().put("key", "require_verified_email").put("label", "注册主机要求已验证邮箱").put("widget", "switch");
        fields.addObject().put("key", "callback_secret").put("label", "Webhook 回调密钥").put("widget", "password")
                .put("hint", "在 MOFH 回调 URL 上附带 ?token=密钥，或通过 X-Mofh-Callback-Token 请求头校验。");
        fields.addObject().put("key", "notice").put("label", "前台公告说明").put("widget", "textarea");

        ObjectNode value = MAPPER.createObjectNode();
        value.put("enabled", false);
        value.put("api_base_url", "https://panel.myownfreehost.net");
        value.put("api_username", "");
        value.put("api_password", "");
        value.put("default_plan", "");
        value.putArray("allowed_subdomains");
        value.put("allow_custom_domain", true);
        ArrayNode ns = value.putArray("nameservers");
        ns.add("ns1.byet.org");
        ns.add("ns2.byet.org");
        value.put("vpanel_url", "");
        value.put("ftp_host", "ftpupload.net");
        value.put("mysql_host_hint", "");
        value.put("max_accounts_per_user", 3);
        value.put("require_verified_email", true);
        value.put("callback_secret", "");
        value.put("notice", "");

        return definition(SettingKey.MOFH_HOSTING, value, "hosting", schema,
                "MyOwnFreeHost (MOFH) 免费主机 API 对接配置（仅对非 CN 区域开放）",
                SettingLevel.CRITICAL, false, Set.of("api_password", "callback_secret"), RegionalKind.NONE);
    }

    private static SettingDefinition wespApiEgress() {
        ObjectNode schema = objectSchema();
        ArrayNode fields = schema.putArray("fields");
        fields.addObject().put("key", "routes").put("label", "WESP API 出口路由").put("widget", "json")
                .put("hint", "按外部 API 服务配置出口 WESP 节点列表、策略（FAILOVER/ROUND_ROBIN）与回退策略。");

        ObjectNode value = MAPPER.createObjectNode();
        value.putObject("routes");

        return definition(SettingKey.WESP_API_EGRESS, value, "network", schema,
                "WESP 节点 API 出口代理路由配置（可为 AI、MOFH 等外部 API 指定一个或多个 WESP 出口节点）",
                SettingLevel.CRITICAL);
    }

    private static SettingDefinition definition(SettingKey key, JsonNode defaultValue, String group,
                                                JsonNode uiSchema, String description) {
        return definition(key, defaultValue, group, uiSchema, description, SettingLevel.NORMAL,
                false, Set.of(), RegionalKind.NONE);
    }

    private static SettingDefinition definition(SettingKey key, JsonNode defaultValue, String group,
                                                JsonNode uiSchema, String description, SettingLevel level) {
        return definition(key, defaultValue, group, uiSchema, description, level,
                false, Set.of(), RegionalKind.NONE);
    }

    private static SettingDefinition definition(SettingKey key, JsonNode defaultValue, String group,
                                                JsonNode uiSchema, String description, SettingLevel level,
                                                boolean secret, Set<String> secretFields,
                                                RegionalKind regionalKind) {
        return new SettingDefinition(key, defaultValue, "object", group, uiSchema, description, level,
                secret, new LinkedHashSet<>(secretFields), regionalKind);
    }

    private static SettingDefinition withRegion(SettingDefinition definition, RegionalKind regionalKind) {
        return new SettingDefinition(definition.key(), definition.defaultValue(), definition.configType(),
                definition.group(), definition.uiSchema(), definition.description(), definition.level(),
                definition.secret(), definition.secretFields(), regionalKind);
    }

    private static ObjectNode objectSchema() {
        ObjectNode schema = MAPPER.createObjectNode();
        schema.put("type", "object");
        return schema;
    }

    private static String staticString(String name, String defaultValue) {
        try {
            return ConfigProvider.getConfig().getOptionalValue(name, String.class).orElse(defaultValue);
        } catch (RuntimeException ignored) {
            return defaultValue;
        }
    }

    private static boolean staticBoolean(String name, boolean defaultValue) {
        try {
            return ConfigProvider.getConfig().getOptionalValue(name, Boolean.class).orElse(defaultValue);
        } catch (RuntimeException ignored) {
            return defaultValue;
        }
    }

    private static int staticInt(String name, int defaultValue) {
        try {
            return ConfigProvider.getConfig().getOptionalValue(name, Integer.class).orElse(defaultValue);
        } catch (RuntimeException ignored) {
            return defaultValue;
        }
    }

    private static final String DEFAULT_TERMS = "<h1>用户协议</h1><p>欢迎使用 WindBlog。注册和使用本站服务即表示您同意遵守本协议以及适用的法律法规。</p><h2>账号</h2><p>您应提供真实、准确的注册信息并妥善保管账号凭据。不得冒用他人身份或利用本站从事违法活动。</p><h2>内容</h2><p>您对自行发布的内容负责，不得发布侵犯他人权利、恶意程序或违反法律法规的内容。我们可能依法处理违规内容。</p><h2>服务变更</h2><p>在必要时我们会调整功能或维护服务，并尽量提前告知重大变化。</p>";
    private static final String DEFAULT_PRIVACY = "<h1>隐私政策</h1><p>我们只在提供账号、评论、订阅和安全功能所必需的范围内处理个人信息。</p><h2>收集的信息</h2><p>注册时会保存用户名、邮箱和密码哈希。密码重置令牌只保存哈希值，并在使用或过期后失效。</p><h2>邮件</h2><p>邮箱验证、密码重置和您主动订阅的通知会通过站点配置的邮件服务发送。我们不会在页面或日志中展示密码和令牌。</p><h2>您的权利</h2><p>如需更正或删除账号信息，请通过站点公布的联系方式联系管理员。</p>";
}
