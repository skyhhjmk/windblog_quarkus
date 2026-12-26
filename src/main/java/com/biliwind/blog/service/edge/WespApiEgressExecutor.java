package com.biliwind.blog.service.edge;

import com.biliwind.blog.service.security.ExternalHttpEndpointPolicy;
import io.quarkus.runtime.annotations.RegisterForReflection;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import org.apache.hc.client5.http.DnsResolver;
import org.apache.hc.client5.http.classic.methods.HttpUriRequestBase;
import org.apache.hc.client5.http.config.ConnectionConfig;
import org.apache.hc.client5.http.config.RequestConfig;
import org.apache.hc.client5.http.impl.classic.CloseableHttpClient;
import org.apache.hc.client5.http.impl.classic.HttpClients;
import org.apache.hc.client5.http.impl.io.PoolingHttpClientConnectionManager;
import org.apache.hc.client5.http.impl.io.PoolingHttpClientConnectionManagerBuilder;
import org.apache.hc.core5.http.ClassicHttpResponse;
import org.apache.hc.core5.http.ContentType;
import org.apache.hc.core5.http.Header;
import org.apache.hc.core5.http.io.entity.ByteArrayEntity;
import org.apache.hc.core5.util.Timeout;
import org.eclipse.microprofile.config.inject.ConfigProperty;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.URI;
import java.net.UnknownHostException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Executes outbound external API requests on a WESP egress node on behalf of
 * the primary node. Enforces SSRF public-address validation, DNS pinning,
 * hop-loop prevention, and request/response size bounds.
 */
@ApplicationScoped
public class WespApiEgressExecutor {

    private static final Set<String> ALLOWED_METHODS = Set.of("GET", "HEAD", "POST", "PUT", "PATCH", "DELETE");
    private static final Set<String> HOP_BY_HOP_HEADERS = Set.of(
            "host", "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
            "te", "trailer", "transfer-encoding", "upgrade", "content-length"
    );
    private static final int DEFAULT_TIMEOUT_MS = 30_000;
    private static final int MIN_TIMEOUT_MS = 1_000;
    private static final int MIN_RESPONSE_BYTES = 1_024;
    private static final int MAX_HEADER_COUNT = 128;
    private static final int MAX_HEADER_VALUE_LENGTH = 8_192;

    @Inject
    NodeRoleService nodeRoleService;

    @ConfigProperty(name = "windblog.wesp.api-egress.enabled", defaultValue = "true")
    boolean enabled = true;

    @ConfigProperty(name = "windblog.wesp.api-egress.max-request-bytes", defaultValue = "10485760")
    int maxRequestBytes = 10_485_760;

    @ConfigProperty(name = "windblog.wesp.api-egress.max-response-bytes", defaultValue = "10485760")
    int maxResponseBytes = 10_485_760;

    @ConfigProperty(name = "windblog.wesp.api-egress.max-timeout-seconds", defaultValue = "300")
    int maxTimeoutSeconds = 300;

    @ConfigProperty(name = "windblog.wesp.api-egress.allow-private-targets", defaultValue = "false")
    boolean allowPrivateTargets = false;

    public boolean isEnabled() {
        return enabled;
    }

    public int maxRequestBytes() {
        return maxRequestBytes;
    }

    public int maxResponseBytes() {
        return maxResponseBytes;
    }

    public int maxTimeoutSeconds() {
        return maxTimeoutSeconds;
    }

    public EgressHttpResponse execute(EgressHttpRequest request) {
        if (!enabled) {
            throw new EgressPolicyException(503, "EGRESS_DISABLED", false, "WESP API 出口功能未启用");
        }
        if (request == null || request.method() == null || request.url() == null || request.url().isBlank()) {
            throw new EgressPolicyException(400, "INVALID_EGRESS_REQUEST", false, "出口请求参数无效");
        }

        String method = request.method().trim().toUpperCase(Locale.ROOT);
        if (!ALLOWED_METHODS.contains(method)) {
            throw new EgressPolicyException(400, "INVALID_EGRESS_METHOD", false, "不支持的 HTTP 方法: " + method);
        }

        URI uri;
        try {
            uri = URI.create(request.url().trim());
            ExternalHttpEndpointPolicy.validateHttpUri(uri, "WESP API 出口目标地址");
        } catch (IllegalArgumentException exception) {
            throw new EgressPolicyException(400, "INVALID_EGRESS_URL", false, exception.getMessage());
        }

        String path = uri.getPath();
        if (path != null && (path.equals("/sync") || path.startsWith("/sync/v1"))) {
            throw new EgressPolicyException(400, "EGRESS_TARGET_FORBIDDEN", false, "禁止通过 API 出口访问 WESP 内部同步路径");
        }

        if (request.headers() != null) {
            for (String headerName : request.headers().keySet()) {
                if (headerName != null && "x-wesp-egress-hop".equalsIgnoreCase(headerName.trim())) {
                    throw new EgressPolicyException(400, "EGRESS_LOOP_DETECTED", false, "检测到 WESP API 出口循环请求");
                }
            }
        }

        byte[] body = request.body() == null ? new byte[0] : request.body();
        if (body.length > maxRequestBytes) {
            throw new EgressPolicyException(413, "EGRESS_BODY_TOO_LARGE", false, "出口请求体超过限制");
        }

        InetAddress[] addresses = resolveAndValidateTargetAddresses(uri.getHost());

        int effectiveTimeoutMs = clampTimeoutMs(request.timeoutMs());
        int effectiveMaxResponseBytes = clampMaxResponseBytes(request.maxResponseBytes());

        PoolingHttpClientConnectionManager connectionManager = PoolingHttpClientConnectionManagerBuilder.create()
                .setDnsResolver(new PinnedTargetDnsResolver(uri.getHost(), addresses))
                .setDefaultConnectionConfig(ConnectionConfig.custom()
                        .setConnectTimeout(Timeout.ofMilliseconds(Math.min(15_000, effectiveTimeoutMs)))
                        .build())
                .build();
        RequestConfig requestConfig = RequestConfig.custom()
                .setResponseTimeout(Timeout.ofMilliseconds(effectiveTimeoutMs))
                .setRedirectsEnabled(false)
                .build();

        long startNanos = System.nanoTime();
        try (CloseableHttpClient client = HttpClients.custom()
                .setConnectionManager(connectionManager)
                .setDefaultRequestConfig(requestConfig)
                .disableRedirectHandling()
                .disableAutomaticRetries()
                .build()) {
            HttpUriRequestBase httpRequest = new HttpUriRequestBase(method, uri);
            String contentTypeHeader = applyRequestHeaders(httpRequest, request.headers());
            httpRequest.setHeader("X-WESP-Egress-Hop", "1");
            if (body.length > 0) {
                ContentType contentType = parseContentType(contentTypeHeader);
                httpRequest.setEntity(new ByteArrayEntity(body, contentType));
            }

            return client.execute(httpRequest, response -> {
                Map<String, List<String>> responseHeaders = collectResponseHeaders(response.getHeaders());
                byte[] responseBody = readLimitedBody(response, effectiveMaxResponseBytes);
                long durationMs = (System.nanoTime() - startNanos) / 1_000_000L;
                String egressNodeId = nodeRoleService == null ? "unknown" : nodeRoleService.getNodeId();
                return new EgressHttpResponse(response.getCode(), responseHeaders, responseBody, egressNodeId, durationMs);
            });
        } catch (EgressPolicyException exception) {
            throw exception;
        } catch (IOException exception) {
            throw new EgressUpstreamException("EGRESS_UPSTREAM_FAILED", "上游外部 API 请求失败: " + exception.getMessage(), exception);
        } catch (Exception exception) {
            throw new EgressUpstreamException("EGRESS_UPSTREAM_FAILED", "上游外部 API 执行异常: " + exception.getMessage(), exception);
        } finally {
            connectionManager.close();
        }
    }

    private InetAddress[] resolveAndValidateTargetAddresses(String host) {
        InetAddress[] addresses;
        try {
            addresses = ExternalHttpEndpointPolicy.resolveAddresses(host);
        } catch (IllegalArgumentException exception) {
            throw new EgressPolicyException(400, "EGRESS_DNS_FAILED", true, exception.getMessage());
        }
        if (!allowPrivateTargets) {
            for (InetAddress address : addresses) {
                if (!ExternalHttpEndpointPolicy.isPublicAddress(address)) {
                    throw new EgressPolicyException(400, "EGRESS_TARGET_FORBIDDEN", false, "不允许通过 WESP 出口访问非公网地址");
                }
            }
        }
        return addresses;
    }

    private int clampTimeoutMs(int requestedTimeoutMs) {
        int maxMs = Math.max(MIN_TIMEOUT_MS, maxTimeoutSeconds * 1000);
        if (requestedTimeoutMs <= 0) {
            return Math.min(DEFAULT_TIMEOUT_MS, maxMs);
        }
        return Math.max(MIN_TIMEOUT_MS, Math.min(requestedTimeoutMs, maxMs));
    }

    private int clampMaxResponseBytes(int requestedMaxBytes) {
        int configuredMax = Math.max(MIN_RESPONSE_BYTES, maxResponseBytes);
        if (requestedMaxBytes <= 0) {
            return configuredMax;
        }
        return Math.max(MIN_RESPONSE_BYTES, Math.min(requestedMaxBytes, configuredMax));
    }

    private String applyRequestHeaders(HttpUriRequestBase httpRequest, Map<String, List<String>> headers) {
        if (headers == null || headers.isEmpty()) {
            return null;
        }
        String contentTypeHeader = null;
        int count = 0;
        for (Map.Entry<String, List<String>> entry : headers.entrySet()) {
            String name = entry.getKey();
            if (name == null || name.isBlank()) {
                continue;
            }
            String trimmedName = name.trim();
            if (HOP_BY_HOP_HEADERS.contains(trimmedName.toLowerCase(Locale.ROOT))) {
                continue;
            }
            List<String> values = entry.getValue();
            if (values == null) {
                continue;
            }
            for (String value : values) {
                if (value == null) {
                    continue;
                }
                if (value.length() > MAX_HEADER_VALUE_LENGTH) {
                    throw new EgressPolicyException(400, "INVALID_EGRESS_HEADERS", false, "出口请求头值过长");
                }
                if (++count > MAX_HEADER_COUNT) {
                    throw new EgressPolicyException(400, "INVALID_EGRESS_HEADERS", false, "出口请求头数量过多");
                }
                httpRequest.addHeader(trimmedName, value);
                if ("content-type".equalsIgnoreCase(trimmedName) && contentTypeHeader == null) {
                    contentTypeHeader = value;
                }
            }
        }
        return contentTypeHeader;
    }

    Map<String, List<String>> collectResponseHeaders(Header[] headers) {
        Map<String, List<String>> result = new LinkedHashMap<>();
        if (headers == null) {
            return result;
        }
        Map<String, String> canonicalNames = new LinkedHashMap<>();
        for (Header header : headers) {
            if (header == null) {
                continue;
            }
            String name = header.getName();
            String value = header.getValue();
            if (name == null || value == null) {
                continue;
            }
            String trimmedName = name.trim();
            if (trimmedName.isEmpty()) {
                continue;
            }
            String lower = trimmedName.toLowerCase(Locale.ROOT);
            if (HOP_BY_HOP_HEADERS.contains(lower)) {
                continue;
            }
            String key = canonicalNames.computeIfAbsent(lower, ignored -> trimmedName);
            result.computeIfAbsent(key, ignored -> new ArrayList<>()).add(value);
        }
        return result;
    }

    private byte[] readLimitedBody(ClassicHttpResponse response, int limitBytes) throws IOException {
        if (response.getEntity() == null) {
            return new byte[0];
        }
        long declared = response.getEntity().getContentLength();
        if (declared > limitBytes) {
            throw new EgressPolicyException(502, "EGRESS_RESPONSE_TOO_LARGE", false, "上游外部 API 响应体超过限制");
        }
        try (InputStream input = response.getEntity().getContent();
             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int total = 0;
            int read;
            while ((read = input.read(buffer)) != -1) {
                if (read == 0) {
                    continue;
                }
                if (read > limitBytes - total) {
                    throw new EgressPolicyException(502, "EGRESS_RESPONSE_TOO_LARGE", false, "上游外部 API 响应体超过限制");
                }
                output.write(buffer, 0, read);
                total += read;
            }
            return output.toByteArray();
        }
    }

    private static ContentType parseContentType(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        try {
            return ContentType.parse(value);
        } catch (RuntimeException ignored) {
            return null;
        }
    }

    private static final class PinnedTargetDnsResolver implements DnsResolver {
        private final String expectedHost;
        private final InetAddress[] addresses;

        private PinnedTargetDnsResolver(String expectedHost, InetAddress[] addresses) {
            this.expectedHost = expectedHost;
            this.addresses = addresses;
        }

        @Override
        public InetAddress[] resolve(String host) throws UnknownHostException {
            if (host != null && host.equalsIgnoreCase(expectedHost)) {
                return addresses;
            }
            throw new UnknownHostException("Unexpected host during pinned egress execution: " + host);
        }

        @Override
        public String resolveCanonicalHostname(String host) throws UnknownHostException {
            if (host != null && host.equalsIgnoreCase(expectedHost)) {
                return addresses[0].getCanonicalHostName();
            }
            throw new UnknownHostException("Unexpected host during pinned egress execution: " + host);
        }
    }

    @RegisterForReflection
    public record EgressHttpRequest(
            String targetService,
            String method,
            String url,
            Map<String, List<String>> headers,
            byte[] body,
            int timeoutMs,
            int maxResponseBytes
    ) {
    }

    @RegisterForReflection
    public record EgressHttpResponse(
            int status,
            Map<String, List<String>> headers,
            byte[] body,
            String egressNodeId,
            long durationMs
    ) {
    }

    public static final class EgressPolicyException extends RuntimeException {
        public final int statusCode;
        public final String code;
        public final boolean retryable;

        public EgressPolicyException(int statusCode, String code, boolean retryable, String message) {
            super(message);
            this.statusCode = statusCode;
            this.code = code;
            this.retryable = retryable;
        }
    }

    public static final class EgressUpstreamException extends RuntimeException {
        public final String code;

        public EgressUpstreamException(String code, String message, Throwable cause) {
            super(message, cause);
            this.code = code;
        }
    }
}
