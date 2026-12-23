package com.biliwind.blog.service;

import com.biliwind.blog.model.User;
import com.biliwind.blog.service.settings.SettingCatalogue;
import com.biliwind.blog.service.settings.SettingDefinition;
import com.biliwind.blog.service.settings.SettingKey;
import com.biliwind.blog.service.settings.SettingsReader;
import com.fasterxml.jackson.databind.JsonNode;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Resolves user and comment avatars using Cravatar and WeAvatar with automatic
 * client-side failover and CSP origin discovery.
 */
@ApplicationScoped
public class AvatarService {

    public static final String DEFAULT_AVATAR_URL = "/assets/img/avatar-default.svg";
    public static final String DEFAULT_CRAVATAR_BASE_URL = "https://cravatar.com/avatar";
    public static final String DEFAULT_WEAVATAR_BASE_URL = "https://weavatar.com/avatar";

    private static final String PROVIDER_CRAVATAR = "cravatar";
    private static final String PROVIDER_WEAVATAR = "weavatar";
    private static final String PROVIDER_NONE = "none";

    private static final String HASH_MD5 = "md5";
    private static final String HASH_SHA256 = "sha256";

    private static final Set<String> ALLOWED_DEFAULT_STYLES = Set.of(
            "mp", "identicon", "monsterid", "wavatar", "retro", "robohash", "blank", "404"
    );
    private static final Set<String> ALLOWED_RATINGS = Set.of("g", "pg", "r", "x");
    private static final int MIN_SIZE = 32;
    private static final int MAX_SIZE = 512;
    private static final int DEFAULT_SIZE = 128;

    @Inject
    SettingsReader settings;

    public record ResolvedAvatar(String primaryUrl, String fallbackUrl) {
    }

    public record SettingsSnapshot(
            boolean enabled,
            String primaryProvider,
            String fallbackProvider,
            String cravatarBaseUrl,
            String weavatarBaseUrl,
            String hashAlgorithm,
            String defaultStyle,
            String rating,
            int size,
            boolean applyToRegisteredUsers,
            boolean applyToComments
    ) {
    }

    public SettingsSnapshot current() {
        JsonNode node = settings == null ? null : settings.object(SettingKey.AVATAR);
        return fromNode(node);
    }

    public static SettingsSnapshot fromNode(JsonNode node) {
        SettingDefinition definition = SettingCatalogue.find(SettingKey.AVATAR);
        boolean enabled = readBoolean(node, definition, "enabled");
        String primaryProvider = normalizePrimaryProvider(readText(node, definition, "primary_provider"));
        String fallbackProvider = normalizeFallbackProvider(readText(node, definition, "fallback_provider"));
        String cravatarBaseUrl = sanitizeBaseUrl(readText(node, definition, "cravatar_base_url"), DEFAULT_CRAVATAR_BASE_URL);
        String weavatarBaseUrl = sanitizeBaseUrl(readText(node, definition, "weavatar_base_url"), DEFAULT_WEAVATAR_BASE_URL);
        String hashAlgorithm = normalizeHashAlgorithm(readText(node, definition, "hash_algorithm"));
        String defaultStyle = normalizeDefaultStyle(readText(node, definition, "default_style"));
        String rating = normalizeRating(readText(node, definition, "rating"));
        int size = clampSize(readInt(node, definition, "size"));
        boolean applyToRegisteredUsers = readBoolean(node, definition, "apply_to_registered_users");
        boolean applyToComments = readBoolean(node, definition, "apply_to_comments");

        return new SettingsSnapshot(
                enabled,
                primaryProvider,
                fallbackProvider,
                cravatarBaseUrl,
                weavatarBaseUrl,
                hashAlgorithm,
                defaultStyle,
                rating,
                size,
                applyToRegisteredUsers,
                applyToComments
        );
    }

    public ResolvedAvatar resolveUserAvatar(User user) {
        if (user != null && user.avatar != null && !user.avatar.isBlank()) {
            return new ResolvedAvatar(user.avatar.trim(), DEFAULT_AVATAR_URL);
        }
        SettingsSnapshot snapshot = current();
        if (!snapshot.enabled() || !snapshot.applyToRegisteredUsers()
                || user == null || user.email == null || user.email.isBlank()) {
            return new ResolvedAvatar(DEFAULT_AVATAR_URL, DEFAULT_AVATAR_URL);
        }
        return resolveByEmail(user.email, snapshot);
    }

    public ResolvedAvatar resolveCommentAvatar(User user, String guestEmail) {
        if (user != null && user.avatar != null && !user.avatar.isBlank()) {
            return new ResolvedAvatar(user.avatar.trim(), DEFAULT_AVATAR_URL);
        }
        String email = user != null ? user.email : guestEmail;
        SettingsSnapshot snapshot = current();
        if (!snapshot.enabled() || !snapshot.applyToComments()
                || email == null || email.isBlank()) {
            return new ResolvedAvatar(DEFAULT_AVATAR_URL, DEFAULT_AVATAR_URL);
        }
        return resolveByEmail(email, snapshot);
    }

    public List<String> cspImageOrigins() {
        SettingsSnapshot snapshot = current();
        if (!snapshot.enabled()) {
            return List.of();
        }
        Set<String> origins = new LinkedHashSet<>();
        addOrigin(origins, baseUrlForProvider(snapshot.primaryProvider(), snapshot));
        if (!PROVIDER_NONE.equals(snapshot.fallbackProvider())) {
            addOrigin(origins, baseUrlForProvider(snapshot.fallbackProvider(), snapshot));
        }
        return new ArrayList<>(origins);
    }

    private ResolvedAvatar resolveByEmail(String rawEmail, SettingsSnapshot snapshot) {
        String hash = hashEmail(rawEmail, snapshot.hashAlgorithm());
        String primaryBase = baseUrlForProvider(snapshot.primaryProvider(), snapshot);
        String primaryUrl = buildAvatarUrl(primaryBase, hash, snapshot);
        String fallbackUrl = DEFAULT_AVATAR_URL;
        if (!PROVIDER_NONE.equals(snapshot.fallbackProvider())
                && !snapshot.fallbackProvider().equals(snapshot.primaryProvider())) {
            String fallbackBase = baseUrlForProvider(snapshot.fallbackProvider(), snapshot);
            fallbackUrl = buildAvatarUrl(fallbackBase, hash, snapshot);
        }
        return new ResolvedAvatar(primaryUrl, fallbackUrl);
    }

    private static String baseUrlForProvider(String provider, SettingsSnapshot snapshot) {
        return PROVIDER_WEAVATAR.equals(provider) ? snapshot.weavatarBaseUrl() : snapshot.cravatarBaseUrl();
    }

    private static String buildAvatarUrl(String baseUrl, String hash, SettingsSnapshot snapshot) {
        return baseUrl + "/" + hash
                + "?s=" + snapshot.size()
                + "&d=" + snapshot.defaultStyle()
                + "&r=" + snapshot.rating();
    }

    static String hashEmail(String rawEmail, String algorithm) {
        String normalized = rawEmail.trim().toLowerCase(Locale.ROOT);
        String jcaAlgorithm = HASH_SHA256.equalsIgnoreCase(algorithm) ? "SHA-256" : "MD5";
        try {
            MessageDigest digest = MessageDigest.getInstance(jcaAlgorithm);
            byte[] bytes = digest.digest(normalized.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(bytes);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("Unsupported hash algorithm: " + jcaAlgorithm, e);
        }
    }

    static String sanitizeBaseUrl(String candidate, String fallback) {
        if (candidate == null || candidate.isBlank()) {
            return fallback;
        }
        String trimmed = candidate.trim();
        while (trimmed.endsWith("/")) {
            trimmed = trimmed.substring(0, trimmed.length() - 1);
        }
        try {
            URI uri = URI.create(trimmed);
            if (!"https".equalsIgnoreCase(uri.getScheme())) {
                return fallback;
            }
            if (uri.getHost() == null || uri.getHost().isBlank()) {
                return fallback;
            }
            if (uri.getUserInfo() != null || uri.getQuery() != null || uri.getFragment() != null) {
                return fallback;
            }
            return trimmed;
        } catch (IllegalArgumentException e) {
            return fallback;
        }
    }

    private static void addOrigin(Set<String> origins, String baseUrl) {
        try {
            URI uri = URI.create(baseUrl);
            if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null || uri.getHost().isBlank()) {
                return;
            }
            String origin = uri.getPort() > 0 && uri.getPort() != 443
                    ? "https://" + uri.getHost() + ":" + uri.getPort()
                    : "https://" + uri.getHost();
            origins.add(origin);
        } catch (IllegalArgumentException ignored) {
            // Skip invalid origins.
        }
    }

    private static String normalizePrimaryProvider(String value) {
        if (value == null) {
            return PROVIDER_CRAVATAR;
        }
        String lower = value.trim().toLowerCase(Locale.ROOT);
        return PROVIDER_WEAVATAR.equals(lower) ? PROVIDER_WEAVATAR : PROVIDER_CRAVATAR;
    }

    private static String normalizeFallbackProvider(String value) {
        if (value == null) {
            return PROVIDER_WEAVATAR;
        }
        String lower = value.trim().toLowerCase(Locale.ROOT);
        if (PROVIDER_CRAVATAR.equals(lower) || PROVIDER_WEAVATAR.equals(lower) || PROVIDER_NONE.equals(lower)) {
            return lower;
        }
        return PROVIDER_WEAVATAR;
    }

    private static String normalizeHashAlgorithm(String value) {
        if (value == null) {
            return HASH_MD5;
        }
        String lower = value.trim().toLowerCase(Locale.ROOT);
        return HASH_SHA256.equals(lower) ? HASH_SHA256 : HASH_MD5;
    }

    private static String normalizeDefaultStyle(String value) {
        if (value == null) {
            return "mp";
        }
        String lower = value.trim().toLowerCase(Locale.ROOT);
        return ALLOWED_DEFAULT_STYLES.contains(lower) ? lower : "mp";
    }

    private static String normalizeRating(String value) {
        if (value == null) {
            return "g";
        }
        String lower = value.trim().toLowerCase(Locale.ROOT);
        return ALLOWED_RATINGS.contains(lower) ? lower : "g";
    }

    private static int clampSize(int value) {
        if (value < MIN_SIZE) {
            return MIN_SIZE;
        }
        if (value > MAX_SIZE) {
            return MAX_SIZE;
        }
        return value;
    }

    private static boolean readBoolean(JsonNode node, SettingDefinition definition, String field) {
        JsonNode fieldNode = node != null && node.isObject() ? node.get(field) : null;
        if (fieldNode != null) {
            if (fieldNode.isBoolean()) {
                return fieldNode.asBoolean();
            }
            if (fieldNode.isTextual()) {
                String text = fieldNode.asText().trim();
                if ("true".equalsIgnoreCase(text)) {
                    return true;
                }
                if ("false".equalsIgnoreCase(text)) {
                    return false;
                }
            }
        }
        JsonNode fallback = definition.defaultField(field);
        return fallback != null && fallback.isBoolean() && fallback.asBoolean();
    }

    private static String readText(JsonNode node, SettingDefinition definition, String field) {
        JsonNode fieldNode = node != null && node.isObject() ? node.get(field) : null;
        if (fieldNode != null && fieldNode.isTextual()) {
            return fieldNode.asText();
        }
        JsonNode fallback = definition.defaultField(field);
        return fallback != null && fallback.isTextual() ? fallback.asText() : "";
    }

    private static int readInt(JsonNode node, SettingDefinition definition, String field) {
        JsonNode fieldNode = node != null && node.isObject() ? node.get(field) : null;
        if (fieldNode != null) {
            if (fieldNode.isNumber()) {
                return fieldNode.asInt();
            }
            if (fieldNode.isTextual()) {
                try {
                    return Integer.parseInt(fieldNode.asText().trim());
                } catch (NumberFormatException ignored) {
                    // Fall through to default.
                }
            }
        }
        JsonNode fallback = definition.defaultField(field);
        return fallback != null && fallback.isNumber() ? fallback.asInt() : DEFAULT_SIZE;
    }
}
