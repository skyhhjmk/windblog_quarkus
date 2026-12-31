package com.biliwind.blog.filter;

import com.biliwind.blog.common.helper.LanguageHelper;
import com.biliwind.blog.service.SeoManagementService;
import com.biliwind.blog.service.settings.SettingKey;
import com.biliwind.blog.service.settings.SettingsReader;
import io.smallrye.mutiny.Uni;
import io.smallrye.mutiny.infrastructure.Infrastructure;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import jakarta.ws.rs.container.ContainerRequestContext;
import jakarta.ws.rs.core.Response;
import org.jboss.resteasy.reactive.server.ServerRequestFilter;

import java.net.URI;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

@ApplicationScoped
public class SeoRedirectFilter {
    private static final Pattern IPV4_PATTERN = Pattern.compile("^\\d{1,3}(\\.\\d{1,3}){3}$");
    private static final Set<String> TWO_LEVEL_PUBLIC_SUFFIXES = Set.of(
            "com.cn", "net.cn", "org.cn", "gov.cn", "edu.cn", "ac.cn",
            "co.uk", "org.uk", "gov.uk", "ac.uk",
            "co.jp", "ne.jp", "or.jp",
            "com.hk", "com.tw", "com.au", "com.sg", "co.kr"
    );

    @Inject SeoManagementService seo;
    @Inject SettingsReader settings;

    @ServerRequestFilter(preMatching = true)
    public Uni<Response> filter(ContainerRequestContext request) {
        if (!"GET".equals(request.getMethod()) && !"HEAD".equals(request.getMethod())) return Uni.createFrom().nullItem();
        String path = request.getUriInfo().getRequestUri().getPath();
        if (path.startsWith("/api/") || path.startsWith("/q/")) return Uni.createFrom().nullItem();
        URI apexRedirect = resolveApexToWwwRedirect(request, path);
        if (apexRedirect != null) {
            return Uni.createFrom().item(Response.status(Response.Status.MOVED_PERMANENTLY)
                    .location(apexRedirect)
                    .header("Cache-Control", "no-store")
                    .build());
        }
        if (path.startsWith("/assets/")
                || path.startsWith("/uploads/") || path.equals("/sw.js")
                || path.equals("/manifest.webmanifest") || path.equals("/opensearch.xml")) return Uni.createFrom().nullItem();
        return Uni.createFrom().item(() -> {
            SeoManagementService.RedirectResolution resolution = seo.resolveRedirect(path);
            if (resolution == null) return (Response) null;
            String target = preserveLanguage(path, resolution.target(), request);
            return Response.status(resolution.status()).location(URI.create(target))
                    .header("Cache-Control", "no-store").build();
        }).runSubscriptionOn(Infrastructure.getDefaultWorkerPool());
    }

    private URI resolveApexToWwwRedirect(ContainerRequestContext request, String path) {
        if (settings == null || !isApexRedirectEnabled()) {
            return null;
        }
        String rawHost = firstHeaderValue(request.getHeaderString("X-Forwarded-Host"));
        if (rawHost == null || rawHost.isBlank()) {
            rawHost = firstHeaderValue(request.getHeaderString("Host"));
        }
        if (rawHost == null || rawHost.isBlank()) {
            rawHost = request.getUriInfo().getRequestUri().getHost();
        }
        String host = stripPort(rawHost);
        if (!isApexDomain(host)) {
            return null;
        }
        String scheme = resolveScheme(request);
        String targetHost = "www." + host;
        String rawPath = request.getUriInfo().getRequestUri().getRawPath();
        if (rawPath == null || rawPath.isEmpty()) {
            rawPath = path == null || path.isEmpty() ? "/" : path;
        }
        String lang = request.getHeaderString(LanguageRouteFilter.LANG_HEADER);
        String defaultLang = request.getHeaderString(LanguageRouteFilter.DEFAULT_LANG_HEADER);
        if (lang != null && defaultLang != null) {
            rawPath = LanguageHelper.localizedPath(LanguageHelper.stripLanguagePrefix(rawPath), lang, defaultLang);
        }
        String rawQuery = request.getUriInfo().getRequestUri().getRawQuery();
        String location = scheme + "://" + targetHost + rawPath
                + (rawQuery != null && !rawQuery.isEmpty() ? "?" + rawQuery : "");
        try {
            return URI.create(location);
        } catch (IllegalArgumentException ignored) {
            return null;
        }
    }

    private boolean isApexRedirectEnabled() {
        var raw = settings.localRaw(SettingKey.SEO);
        if (raw == null || !raw.isObject() || !raw.has("redirect_apex_to_www")) {
            return false;
        }
        var node = raw.get("redirect_apex_to_www");
        if (node.isBoolean()) {
            return node.asBoolean();
        }
        return node.isTextual() && "true".equalsIgnoreCase(node.asText().trim());
    }

    static boolean isApexDomain(String host) {
        if (host == null || host.isBlank()) {
            return false;
        }
        String normalized = host.trim().toLowerCase(Locale.ROOT);
        if (normalized.equals("localhost") || normalized.startsWith("www.")
                || normalized.contains(":") || normalized.contains("[")
                || IPV4_PATTERN.matcher(normalized).matches()) {
            return false;
        }
        String[] labels = normalized.split("\\.");
        if (labels.length == 2) {
            return !labels[0].isEmpty() && !labels[1].isEmpty();
        }
        if (labels.length == 3) {
            String suffix = labels[1] + "." + labels[2];
            return !labels[0].isEmpty() && TWO_LEVEL_PUBLIC_SUFFIXES.contains(suffix);
        }
        return false;
    }

    private static String stripPort(String hostHeader) {
        if (hostHeader == null) {
            return "";
        }
        String trimmed = hostHeader.trim();
        if (trimmed.startsWith("[")) {
            return trimmed;
        }
        int colon = trimmed.indexOf(':');
        return colon >= 0 ? trimmed.substring(0, colon) : trimmed;
    }

    private static String firstHeaderValue(String header) {
        if (header == null || header.isBlank()) {
            return null;
        }
        int comma = header.indexOf(',');
        return (comma >= 0 ? header.substring(0, comma) : header).trim();
    }

    private static String resolveScheme(ContainerRequestContext request) {
        String forwardedProto = firstHeaderValue(request.getHeaderString("X-Forwarded-Proto"));
        if (forwardedProto != null) {
            String normalized = forwardedProto.toLowerCase(Locale.ROOT);
            if ("https".equals(normalized) || "http".equals(normalized)) {
                return normalized;
            }
        }
        String uriScheme = request.getUriInfo().getRequestUri().getScheme();
        if (uriScheme != null) {
            String normalized = uriScheme.toLowerCase(Locale.ROOT);
            if ("https".equals(normalized) || "http".equals(normalized)) {
                return normalized;
            }
        }
        return "https";
    }

    /**
     * The language route filter strips the prefix before RESTEasy sees the
     * request. Re-apply it to article redirect targets so an old English URL
     * lands on the English article instead of the region default.
     */
    private String preserveLanguage(String source, String target, ContainerRequestContext request) {
        if (!(source.startsWith("/post/") || source.startsWith("/amp/post/"))) {
            return target;
        }
        if (target.startsWith("http://") || target.startsWith("https://")) {
            return target;
        }
        String lang = request.getHeaderString(LanguageRouteFilter.LANG_HEADER);
        String defaultLang = request.getHeaderString(LanguageRouteFilter.DEFAULT_LANG_HEADER);
        if (lang == null || defaultLang == null) {
            return target;
        }
        return LanguageHelper.localizedPath(LanguageHelper.stripLanguagePrefix(target), lang, defaultLang);
    }
}
