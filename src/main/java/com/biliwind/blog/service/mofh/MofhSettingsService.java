package com.biliwind.blog.service.mofh;

import com.biliwind.blog.model.BlogRegion;
import com.biliwind.blog.service.settings.SettingKey;
import com.biliwind.blog.service.settings.SettingsReader;
import com.fasterxml.jackson.databind.JsonNode;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;

import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * 读取并校验 MyOwnFreeHost (MOFH) 主机对接配置，统一提供区域开放判定与 CSP origin 计算。
 */
@ApplicationScoped
public class MofhSettingsService {

    public static final String DEFAULT_API_BASE_URL = "https://panel.myownfreehost.net";
    public static final String DEFAULT_FTP_HOST = "ftpupload.net";
    public static final int DEFAULT_MAX_ACCOUNTS_PER_USER = 3;

    @Inject
    SettingsReader settingsReader;

    public MofhSettings current() {
        JsonNode node = settingsReader == null ? null : settingsReader.object(SettingKey.MOFH_HOSTING);
        if (node == null || node.isMissingNode() || !node.isObject()) {
            return MofhSettings.disabledDefaults();
        }
        boolean enabled = node.path("enabled").asBoolean(false);
        String apiBaseUrl = normalizeBaseUrl(node.path("api_base_url").asText(DEFAULT_API_BASE_URL));
        String apiUsername = node.path("api_username").asText("").trim();
        String apiPassword = node.path("api_password").asText("");
        String defaultPlan = node.path("default_plan").asText("").trim();
        List<String> allowedSubdomains = normalizeList(node.path("allowed_subdomains"), true);
        boolean allowCustomDomain = node.path("allow_custom_domain").asBoolean(true);
        List<String> nameservers = normalizeList(node.path("nameservers"), true);
        if (nameservers.isEmpty()) {
            nameservers = List.of("ns1.byet.org", "ns2.byet.org");
        }
        String vpanelUrl = normalizeVpanelUrl(node.path("vpanel_url").asText(""));
        String ftpHost = node.path("ftp_host").asText(DEFAULT_FTP_HOST).trim();
        if (ftpHost.isEmpty()) {
            ftpHost = DEFAULT_FTP_HOST;
        }
        String mysqlHostHint = node.path("mysql_host_hint").asText("").trim();
        int maxAccountsPerUser = Math.max(1, Math.min(50, node.path("max_accounts_per_user").asInt(DEFAULT_MAX_ACCOUNTS_PER_USER)));
        boolean requireVerifiedEmail = node.path("require_verified_email").asBoolean(true);
        String callbackSecret = node.path("callback_secret").asText("");
        String notice = node.path("notice").asText("").trim();

        return new MofhSettings(
                enabled,
                apiBaseUrl,
                apiUsername,
                apiPassword,
                defaultPlan,
                allowedSubdomains,
                allowCustomDomain,
                nameservers,
                vpanelUrl,
                ftpHost,
                mysqlHostHint,
                maxAccountsPerUser,
                requireVerifiedEmail,
                callbackSecret,
                notice
        );
    }

    /**
     * 仅对非 CN 区域开放。
     */
    public boolean isAvailableInRegion(BlogRegion region) {
        return region != BlogRegion.CN;
    }

    public boolean isPubliclyAvailable(BlogRegion region) {
        return isAvailableInRegion(region) && current().enabled();
    }

    public boolean isConfigured() {
        return current().isConfigured();
    }

    public String vpanelOrigin() {
        MofhSettings settings = current();
        if (!settings.enabled()) {
            return "";
        }
        return extractSafeHttpsOrigin(settings.vpanelUrl());
    }

    public static String extractSafeHttpsOrigin(String rawUrl) {
        if (rawUrl == null || rawUrl.isBlank()) {
            return "";
        }
        String candidate = rawUrl.trim();
        if (candidate.contains(" ") || candidate.contains("'") || candidate.contains("\"") || candidate.contains(";")) {
            return "";
        }
        try {
            URI uri = URI.create(candidate);
            if (!"https".equalsIgnoreCase(uri.getScheme())) {
                return "";
            }
            String host = uri.getHost();
            if (host == null || host.isBlank()) {
                return "";
            }
            int port = uri.getPort();
            return port > 0 ? "https://" + host.toLowerCase(Locale.ROOT) + ":" + port : "https://" + host.toLowerCase(Locale.ROOT);
        } catch (Exception ignored) {
            return "";
        }
    }

    private static String normalizeBaseUrl(String raw) {
        String value = raw == null ? "" : raw.trim();
        if (value.isEmpty()) {
            return DEFAULT_API_BASE_URL;
        }
        while (value.endsWith("/")) {
            value = value.substring(0, value.length() - 1);
        }
        return value;
    }

    private static String normalizeVpanelUrl(String raw) {
        if (raw == null || raw.isBlank()) {
            return "";
        }
        String value = raw.trim();
        while (value.endsWith("/")) {
            value = value.substring(0, value.length() - 1);
        }
        return value;
    }

    private static List<String> normalizeList(JsonNode node, boolean lowercase) {
        List<String> result = new ArrayList<>();
        if (node == null || node.isMissingNode() || node.isNull()) {
            return List.of();
        }
        if (node.isArray()) {
            for (JsonNode item : node) {
                addNormalizedItem(result, item.asText(""), lowercase);
            }
        } else if (node.isTextual()) {
            for (String part : node.asText("").split("[,\\n]")) {
                addNormalizedItem(result, part, lowercase);
            }
        }
        return List.copyOf(result);
    }

    private static void addNormalizedItem(List<String> target, String raw, boolean lowercase) {
        if (raw == null) {
            return;
        }
        String value = raw.trim();
        if (value.isEmpty()) {
            return;
        }
        if (lowercase) {
            value = value.toLowerCase(Locale.ROOT);
        }
        while (value.startsWith(".")) {
            value = value.substring(1);
        }
        while (value.endsWith(".")) {
            value = value.substring(0, value.length() - 1);
        }
        if (!value.isEmpty() && !target.contains(value)) {
            target.add(value);
        }
    }

    public record MofhSettings(
            boolean enabled,
            String apiBaseUrl,
            String apiUsername,
            String apiPassword,
            String defaultPlan,
            List<String> allowedSubdomains,
            boolean allowCustomDomain,
            List<String> nameservers,
            String vpanelUrl,
            String ftpHost,
            String mysqlHostHint,
            int maxAccountsPerUser,
            boolean requireVerifiedEmail,
            String callbackSecret,
            String notice
    ) {
        public static MofhSettings disabledDefaults() {
            return new MofhSettings(
                    false,
                    DEFAULT_API_BASE_URL,
                    "",
                    "",
                    "",
                    List.of(),
                    true,
                    List.of("ns1.byet.org", "ns2.byet.org"),
                    "",
                    DEFAULT_FTP_HOST,
                    "",
                    DEFAULT_MAX_ACCOUNTS_PER_USER,
                    true,
                    "",
                    ""
            );
        }

        public boolean isConfigured() {
            return apiBaseUrl != null && !apiBaseUrl.isBlank()
                    && apiUsername != null && !apiUsername.isBlank()
                    && apiPassword != null && !apiPassword.isBlank()
                    && defaultPlan != null && !defaultPlan.isBlank();
        }
    }
}
