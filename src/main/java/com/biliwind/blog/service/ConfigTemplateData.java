package com.biliwind.blog.service;

import com.biliwind.blog.service.settings.SettingKey;
import com.biliwind.blog.service.settings.SettingsReader;
import com.fasterxml.jackson.databind.JsonNode;
import com.biliwind.blog.context.LanguageContext;
import com.biliwind.blog.context.RegionContext;
import com.biliwind.blog.model.BlogRegion;
import io.quarkus.arc.Arc;
import io.quarkus.qute.TemplateData;
import jakarta.enterprise.context.ApplicationScoped;

import java.net.URI;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;

@TemplateData(namespace = "config")
@ApplicationScoped
public class ConfigTemplateData {

    private static SettingsReader settings() {
        return Arc.container().instance(SettingsReader.class).get();
    }

    private static BlogRegion currentRegion() {
        try {
            RegionContext context = jakarta.enterprise.inject.spi.CDI.current()
                    .select(RegionContext.class).get();
            return context.getCurrentRegion();
        } catch (RuntimeException ignored) {
            return BlogRegion.GLOBAL;
        }
    }

    private static String regionalString(SettingKey key, String field) {
        return settings().regionalText(key, field, currentRegion());
    }

    private static String currentLanguage() {
        try {
            LanguageContext context = jakarta.enterprise.inject.spi.CDI.current()
                    .select(LanguageContext.class).get();
            return context == null ? null : context.getLang();
        } catch (RuntimeException ignored) {
            return null;
        }
    }

    private static String localizedSiteInfo(String field, String i18nField) {
        JsonNode siteInfoNode = settings().regionalObject(SettingKey.SITE_INFO, currentRegion());
        String resolved = localizedText(siteInfoNode, field, i18nField, currentLanguage());
        if (resolved != null) {
            return resolved;
        }
        return regionalString(SettingKey.SITE_INFO, field);
    }

    static String localizedText(JsonNode siteInfoNode, String field, String i18nField, String language) {
        if (siteInfoNode == null || !siteInfoNode.isObject()) {
            return null;
        }
        JsonNode override = findLocalizedNode(siteInfoNode.get(i18nField), language);
        if (override != null && override.isTextual()) {
            String value = override.asText();
            if (!value.isBlank()) {
                return value;
            }
        }
        JsonNode fallback = siteInfoNode.get(field);
        return fallback != null && fallback.isTextual() ? fallback.asText() : null;
    }

    static String localizedKeywords(JsonNode siteInfoNode, String language) {
        if (siteInfoNode == null || !siteInfoNode.isObject()) {
            return "";
        }
        JsonNode override = findLocalizedNode(siteInfoNode.get("keywords_i18n"), language);
        if (override != null) {
            String overrideText = keywordsText(override);
            if (!overrideText.isBlank()) {
                return overrideText;
            }
        }
        return keywordsText(siteInfoNode.get("keywords"));
    }

    private static JsonNode findLocalizedNode(JsonNode mapNode, String language) {
        if (mapNode == null || !mapNode.isObject() || language == null || language.isBlank()) {
            return null;
        }
        JsonNode direct = mapNode.get(language);
        if (direct != null) {
            return direct;
        }
        var names = mapNode.fieldNames();
        while (names.hasNext()) {
            String key = names.next();
            if (key != null && key.equalsIgnoreCase(language)) {
                return mapNode.get(key);
            }
        }
        return null;
    }

    public static String baseUrl() {
        try {
            PublicUrlService service = Arc.container().instance(PublicUrlService.class).get();
            if (service != null) {
                return service.getBaseUrl();
            }
        } catch (RuntimeException ignored) {
            // Unit tests and startup callers fall back to deployment settings.
        }
        return PublicUrlService.normalize(
                org.eclipse.microprofile.config.ConfigProvider.getConfig()
                        .getOptionalValue("windblog.site.public-url", String.class)
                        .orElse("http://localhost:8080"));
    }

    public static String siteTitle() {
        String value = localizedSiteInfo("title", "title_i18n");
        return value == null ? "" : value;
    }

    public static String siteNavRoot() {
        String title = siteTitle();
        return "~/" + (title == null || title.isBlank() ? "WindBlog" : title);
    }

    public static String siteTitleInitial() {
        String siteTitle = siteTitle();
        if (siteTitle == null) {
            return "W";
        }

        if (siteTitle.isBlank()) {
            return "W";
        }

        return siteTitle.substring(0, 1);
    }

    public static String siteSubtitle() {
        String value = localizedSiteInfo("subtitle", "subtitle_i18n");
        return value == null ? "" : value;
    }

    public static String siteDescription() {
        String value = localizedSiteInfo("description", "description_i18n");
        return value == null ? "" : value;
    }

    public static String siteBannerText() {
        String value = localizedSiteInfo("banner_text", "banner_text_i18n");
        return value == null ? "" : value;
    }

    public static String siteKeywords() {
        JsonNode siteInfoNode = settings().regionalObject(SettingKey.SITE_INFO, currentRegion());
        return siteInfoNode == null ? "" : localizedKeywords(siteInfoNode, currentLanguage());
    }

    /**
     * Migration 045 seeded a comma-separated string; newer installs store an
     * array. Both shapes are valid and must render identically.
     */
    static String keywordsText(JsonNode keywords) {
        if (keywords == null) {
            return "";
        }
        if (keywords.isTextual()) {
            return keywords.asText();
        }
        if (!keywords.isArray()) {
            return "";
        }
        StringBuilder keywordsText = new StringBuilder();
        for (JsonNode keywordNode : keywords) {
            if (!keywordsText.isEmpty()) {
                keywordsText.append(", ");
            }
            keywordsText.append(keywordNode.asText());
        }
        return keywordsText.toString();
    }

    public static String copyright() {
        return regionalString(SettingKey.SITE_FOOTER, "copyright");
    }

    public static String icp() {
        return regionalString(SettingKey.SITE_FOOTER, "icp");
    }

    public static String icpUrl() {
        return safeExternalHttpUrl(regionalString(SettingKey.SITE_FOOTER, "icp_url"));
    }

    public static String publicSecurityRecord() {
        return regionalString(SettingKey.SITE_FOOTER, "public_security_record");
    }

    public static String publicSecurityRecordUrl() {
        return safeExternalHttpUrl(regionalString(SettingKey.SITE_FOOTER, "public_security_record_url"));
    }

    public static boolean footerRecordsVisible() {
        String configuredRegion = regionalString(SettingKey.SITE_FOOTER, "record_display_region");
        RegionContext regionContext = jakarta.enterprise.inject.spi.CDI.current()
                .select(RegionContext.class).get();
        return isFooterRecordsVisible(configuredRegion, regionContext.getCurrentRegion());
    }

    static boolean isFooterRecordsVisible(String configuredRegion, BlogRegion currentRegion) {
        if (configuredRegion == null || configuredRegion.isBlank()
                || "all".equalsIgnoreCase(configuredRegion.trim())) {
            return true;
        }
        if (currentRegion == null) {
            return false;
        }
        String normalizedRegion = configuredRegion.trim().toLowerCase(Locale.ROOT);
        boolean knownRegion = Arrays.stream(BlogRegion.values())
                .anyMatch(region -> region.getCode().equals(normalizedRegion));
        return knownRegion && currentRegion.getCode().equals(normalizedRegion);
    }

    static String safeExternalHttpUrl(String value) {
        if (value == null || value.isBlank()) {
            return "";
        }
        try {
            URI uri = URI.create(value.trim());
            String scheme = uri.getScheme();
            if (uri.getHost() == null || uri.getUserInfo() != null
                    || !("https".equalsIgnoreCase(scheme) || "http".equalsIgnoreCase(scheme))) {
                return "";
            }
            return uri.toASCIIString();
        } catch (IllegalArgumentException ignored) {
            return "";
        }
    }

    public static String footerHtml() {
        return regionalString(SettingKey.SITE_FOOTER, "custom_html");
    }

    public static List<RegionRuleService.SiteDomainLink> siteDomains() {
        return Arc.container().instance(RegionRuleService.class).get().siteDomains();
    }

    public static boolean analyticsTrackingEnabled() {
        return analyticsTrackingSettings().enabled();
    }

    public static String analyticsTrackingScriptUrl() {
        return analyticsTrackingSettings().scriptUrl();
    }

    public static String analyticsTrackingSiteId() {
        return analyticsTrackingSettings().siteId();
    }

    public static boolean analyticsTrackingRequireConsent() {
        return analyticsTrackingSettings().requireConsent();
    }

    public static String analyticsTrackingConsentScriptUrl() {
        AnalyticsTrackingSettings.Settings settings = analyticsTrackingSettings();
        return settings.origin().isBlank() ? "" : settings.origin() + "/consent.js";
    }

    public static boolean analyticsTrackingHeatmapsEnabled() {
        return analyticsTrackingSettings().heatmaps();
    }

    public static boolean analyticsTrackingWebVitalsEnabled() {
        return analyticsTrackingSettings().webVitals();
    }

    public static boolean analyticsTrackingFormsEnabled() {
        return analyticsTrackingSettings().forms();
    }

    public static boolean analyticsTrackingMediaEnabled() {
        return analyticsTrackingSettings().media();
    }

    public static boolean analyticsTrackingErrorsEnabled() {
        return analyticsTrackingSettings().errors();
    }

    public static boolean analyticsTrackingTagManagerEnabled() {
        return analyticsTrackingSettings().tagManager();
    }

    public static boolean analyticsTrackingExperimentsEnabled() {
        return analyticsTrackingSettings().experiments();
    }

    public static boolean analyticsTrackingPrivacyPreferencesEnabled() {
        AnalyticsTrackingSettings.Settings settings = analyticsTrackingSettings();
        return settings.privacyPreferences() && !settings.origin().isBlank() && !settings.siteId().isBlank();
    }

    public static boolean legalPrivacyAnalyticsOptOutEnabled() {
        return settings().flag(SettingKey.LEGAL_PRIVACY, "showAnalyticsOptOut")
                && analyticsTrackingPrivacyPreferencesAvailable();
    }

    public static String legalPrivacyAnalyticsOptOutUrl() {
        return analyticsTrackingPrivacyPreferencesAvailable()
                ? analyticsTrackingPrivacyPreferencesUrl()
                : "";
    }

    private static boolean analyticsTrackingPrivacyPreferencesAvailable() {
        AnalyticsTrackingSettings.Settings settings = analyticsTrackingSettings();
        return !settings.origin().isBlank() && !settings.siteId().isBlank();
    }

    public static String analyticsTrackingPrivacyPreferencesUrl() {
        AnalyticsTrackingSettings.Settings settings = analyticsTrackingSettings();
        return settings.origin().isBlank() || settings.siteId().isBlank()
                ? ""
                : settings.origin() + "/privacy/preferences?siteId=" + java.net.URLEncoder.encode(
                        settings.siteId(), java.nio.charset.StandardCharsets.UTF_8);
    }

    private static AnalyticsTrackingSettings.Settings analyticsTrackingSettings() {
        return Arc.container().instance(AnalyticsTrackingSettings.class).get().current();
    }

    public static String adsenseConfig() {
        JsonNode value = settings().object(SettingKey.GOOGLE_ADSENSE);
        return value == null ? "{}" : value.toString();
    }

    public static String googleAdsensePublisherId() {
        JsonNode value = settings().object(SettingKey.GOOGLE_ADSENSE);
        String clientId = value == null ? "" : value.path("clientId").asText("").trim();
        return clientId.matches("ca-pub-\\d{16}") ? clientId : "";
    }

    public static String siteAdsConfig() {
        try {
            AdManagementService service = Arc.container().instance(AdManagementService.class).get();
            if (service != null) {
                return service.getPublicAdPayloadJson();
            }
        } catch (Exception ignored) {
        }
        return "{\"placements\":{}}";
    }

    public static String logoUrl() {
        return settings().text(SettingKey.APPEARANCE, "logo_url");
    }

    public static String faviconUrl() {
        try {
            FaviconResolverService resolver = Arc.container().instance(FaviconResolverService.class).get();
            if (resolver != null) {
                return resolver.resolveFaviconUrl();
            }
        } catch (Exception ignored) {}
        return settings().favicon(currentRegion());
    }

    public static String themeColor() {
        return settings().text(SettingKey.APPEARANCE, "theme_color");
    }

    /**
     * 当前激活主题 id，经 ThemeRegistry 校验（未知或禁用主题回退 dark）。
     * 服务端据此渲染 <html data-theme> 与激活主题的 stylesheet link，保证首屏零闪烁。
     */
    public static String activeTheme() {
        String requested = appearanceThemes().path("activeTheme").asText("");
        try {
            com.biliwind.blog.service.settings.ThemeRegistry registry =
                    Arc.container().instance(com.biliwind.blog.service.settings.ThemeRegistry.class).get();
            if (registry != null) {
                return registry.validateActive(settings(), requested);
            }
        } catch (RuntimeException ignored) {
            // 无容器（单元测试）场景回退 default
        }
        return com.biliwind.blog.service.settings.ThemeRegistry.DEFAULT;
    }

    /**
     * 合并后的主题注册表 manifest（公开字段），供公开端点 / 前端扩展使用。
     */
    public static String themeManifest() {
        try {
            com.biliwind.blog.service.settings.ThemeRegistry registry =
                    Arc.container().instance(com.biliwind.blog.service.settings.ThemeRegistry.class).get();
            if (registry != null) {
                return registry.manifestJson(settings());
            }
        } catch (RuntimeException ignored) {
            // 无容器场景返回空注册表
        }
        return "{\"activeTheme\":\"" + com.biliwind.blog.service.settings.ThemeRegistry.DEFAULT + "\",\"themes\":[]}";
    }

    /**
     * 当前激活主题的 CSS 样式表 URL（供模板 <link> 使用）。
     * 从 ThemeRegistry 注册表获取 cssUrl，而非硬编码 /assets/css/themes/{id}.css，
     * 使上传主题（/uploads/themes/{id}/style.css）也能正确加载。
     * 默认主题或 cssUrl 为空时返回 null（模板回退到 theme.css 内置变量）。
     */
    public static String activeThemeCssUrl() {
        String active = activeTheme();
        try {
            com.biliwind.blog.service.settings.ThemeRegistry registry =
                    Arc.container().instance(com.biliwind.blog.service.settings.ThemeRegistry.class).get();
            if (registry != null) {
                return registry.cssUrlFor(settings(), active);
            }
        } catch (RuntimeException ignored) {
            // 无容器场景回退 null
        }
        return null;
    }

    public static String activeThemeLayoutCssUrl() {
        String active = activeTheme();
        try {
            com.biliwind.blog.service.settings.ThemeRegistry registry =
                    Arc.container().instance(com.biliwind.blog.service.settings.ThemeRegistry.class).get();
            if (registry != null) {
                return registry.layoutCssUrlFor(settings(), active);
            }
        } catch (RuntimeException ignored) {
            // 无容器场景回退 null
        }
        return null;
    }

    private static com.biliwind.blog.service.settings.ThemeCustomizationService.ThemeOptions themeOptions() {
        try {
            com.biliwind.blog.service.settings.ThemeCustomizationService service =
                    Arc.container().instance(com.biliwind.blog.service.settings.ThemeCustomizationService.class).get();
            if (service != null) {
                return service.read(settings());
            }
        } catch (RuntimeException ignored) {
            // 无容器场景回退默认配置
        }
        return com.biliwind.blog.service.settings.ThemeCustomizationService.defaults();
    }

    public static String themeCustomizationCss() {
        try {
            com.biliwind.blog.service.settings.ThemeCustomizationService service =
                    Arc.container().instance(com.biliwind.blog.service.settings.ThemeCustomizationService.class).get();
            if (service != null) {
                return service.compileOverrideCss(settings());
            }
        } catch (RuntimeException ignored) {
            // 无容器场景返回空
        }
        return "";
    }

    public static String defaultThemeMode() {
        return themeOptions().defaultThemeMode();
    }

    public static String initialHtmlThemeClass() {
        return "light".equals(themeOptions().defaultThemeMode()) ? "light" : "dark";
    }

    public static String sidebarPosition() {
        return themeOptions().sidebarPosition();
    }

    public static String cardRadiusOverrideMode() {
        return "theme".equals(themeOptions().cardRadiusOverride()) ? "theme" : "custom";
    }

    public static String headerStyle() {
        return themeOptions().headerStyle();
    }

    public static String themeTogglePosition() {
        return themeOptions().themeTogglePosition();
    }

    public static boolean showHeaderThemeToggle() {
        String pos = themeOptions().themeTogglePosition();
        return "header".equals(pos) || "both".equals(pos);
    }

    public static boolean showFloatingThemeToggle() {
        String pos = themeOptions().themeTogglePosition();
        return "floating".equals(pos) || "both".equals(pos);
    }

    public static String backdropBlurState() {
        return themeOptions().backdropBlurEnabled() ? "on" : "off";
    }

    public static boolean loginModalEnabled() {
        return themeOptions().loginModalEnabled();
    }

    public static String loginModalPosition() {
        return themeOptions().loginModalPosition();
    }

    public static String loginModalCoverImage() {
        return themeOptions().loginModalCoverImage();
    }

    public static String loginModalTitle() {
        String custom = themeOptions().loginModalTitle();
        return custom.isEmpty() ? siteTitle() : custom;
    }

    public static String loginModalSubtitle() {
        String custom = themeOptions().loginModalSubtitle();
        return custom.isEmpty() ? siteSubtitle() : custom;
    }

    private static com.fasterxml.jackson.databind.JsonNode appearanceThemes() {
        com.fasterxml.jackson.databind.JsonNode value = settings().object(SettingKey.APPEARANCE);
        return value == null ? com.fasterxml.jackson.databind.node.MissingNode.getInstance() : value.path("themes");
    }

    public static String social(String platform) {
        return settings().text(SettingKey.SOCIAL_LINKS, platform);
    }

    public static boolean toggle(String key) {
        return settings().flag(SettingKey.FEATURE_TOGGLES, key);
    }
    public static String googleSiteVerification() {
        return settings().text(SettingKey.SEO, "google_site_verification");
    }
    public static boolean internalLinkGraphEnabled() {
        return settings().flag(SettingKey.SEO, "internal_link_graph_enabled");
    }

    public static boolean mofhHostingVisible() {
        if (currentRegion() == BlogRegion.CN) {
            return false;
        }
        return settings().flag(SettingKey.MOFH_HOSTING, "enabled");
    }
}
