package com.biliwind.blog.service.ai;

import com.biliwind.blog.model.AiProviderConfig;
import com.biliwind.blog.service.edge.WespApiEgressService;
import com.biliwind.blog.service.security.ExternalHttpEndpointPolicy;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.eclipse.microprofile.config.ConfigProvider;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.io.ByteArrayOutputStream;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.ProxySelector;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Flow;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;

/**
 * AI 专用 HTTP 客户端服务类。
 * 为每个 AI 渠道供应商实例动态提供带代理/直连配置的 HttpClient。
 */
public class AiHttpClientHelper {

    private static final Logger log = LoggerFactory.getLogger(AiHttpClientHelper.class);

    // 设置连接超时与默认 AI 响应超时（默认 300 秒，避免长文翻译等慢请求超时）
    private static final Duration CONNECT_TIMEOUT = Duration.ofSeconds(60);
    private static final Duration DEFAULT_AI_TIMEOUT = Duration.ofSeconds(300);
    private static final Duration DEFAULT_STREAM_IDLE_TIMEOUT = Duration.ofSeconds(90);
    private static final Duration MIN_STREAM_IDLE_TIMEOUT = Duration.ofSeconds(10);
    private static final int MAX_NON_STREAM_RESPONSE_BYTES = 8 * 1024 * 1024;

    public static Duration getAiTimeout() {
        try {
            return ConfigProvider.getConfig()
                    .getOptionalValue("windblog.ai.timeout", Duration.class)
                    .orElse(DEFAULT_AI_TIMEOUT);
        } catch (Exception e) {
            return DEFAULT_AI_TIMEOUT;
        }
    }

    public static Duration getStreamIdleTimeout() {
        try {
            Duration configured = ConfigProvider.getConfig()
                    .getOptionalValue("windblog.ai.stream-idle-timeout", Duration.class)
                    .orElse(DEFAULT_STREAM_IDLE_TIMEOUT);
            return configured.compareTo(MIN_STREAM_IDLE_TIMEOUT) < 0
                    ? MIN_STREAM_IDLE_TIMEOUT : configured;
        } catch (Exception e) {
            return DEFAULT_STREAM_IDLE_TIMEOUT;
        }
    }

    /**
     * 汇报 AI 调用的客户端头部信息，将不同功能块汇报为独立的客户端，便于上游网关和监控识别。
     */
    public static void attachClientFeatureHeaders(HttpRequest.Builder builder, String feature) {
        if (builder == null) return;
        String normalized = (feature == null || feature.isBlank())
                ? "general" : feature.trim().toLowerCase(java.util.Locale.ROOT);
        String label = switch (normalized) {
            case "translate", "translation" -> "Translate";
            case "summarize", "summary" -> "Summarize";
            case "moderate", "moderation", "audit" -> "Moderate";
            case "topic" -> "Topic";
            case "assistant", "writing" -> "Writing";
            case "slug" -> "Slug";
            case "test" -> "Test";
            default -> Character.toUpperCase(normalized.charAt(0)) + normalized.substring(1);
        };

        builder.header("User-Agent", "WindBlog-" + label + "/1.0");
        builder.header("X-Title", "WindBlog - " + label);
        builder.header("X-Client-Feature", normalized);
    }

    // 直连客户端在每次请求前固定已验证的 DNS 地址。
    private static volatile AiPinnedHttpClient defaultClient;
    private static volatile WespApiEgressService wespApiEgressService;

    // 缓存不同代理设置的 HttpClient 实例，避免重复创建线程和连接池消耗系统资源
    private static final ConcurrentHashMap<String, AiPinnedHttpClient> clientCache = new ConcurrentHashMap<>();

    public static void setWespApiEgressService(WespApiEgressService service) {
        wespApiEgressService = service;
    }

    public static AiPinnedHttpClient getClient(AiProviderConfig config, ObjectMapper objectMapper) {
        validateConfiguredEndpoint(config);
        // 如果配置为空或无扩展配置，优先检查 WESP API 出口路由，否则降级使用直连 client
        if (config == null) {
            AiPinnedHttpClient wespClient = wespEgressClientIfEnabled();
            return wespClient != null ? wespClient : getDefaultClient();
        }
        if (config.config == null || config.config.isBlank()) {
            AiPinnedHttpClient wespClient = wespEgressClientIfEnabled();
            return wespClient != null ? wespClient : directClient(config);
        }

        try {
            JsonNode root = objectMapper.readTree(config.config);

            boolean proxyEnabled = false;
            if (root.has("proxy_enabled")) {
                proxyEnabled = root.get("proxy_enabled").asBoolean();
            }

            if (proxyEnabled == false) {
                AiPinnedHttpClient wespClient = wespEgressClientIfEnabled();
                return wespClient != null ? wespClient : directClient(config);
            }

            String proxyType = "HTTP";
            if (root.has("proxy_type")) {
                proxyType = root.get("proxy_type").asText();
            }

            String proxyHost = "";
            if (root.has("proxy_host")) {
                proxyHost = root.get("proxy_host").asText();
            }

            int proxyPort = 0;
            if (root.has("proxy_port")) {
                proxyPort = root.get("proxy_port").asInt();
            }

            // 过滤空的主机或无效端口，降级为直连客户端
            if (proxyHost.isBlank()) {
                return directClient(config);
            }
            if (proxyPort <= 0) {
                return directClient(config);
            }

            String cacheKey = proxyType + ":" + proxyHost + ":" + proxyPort;
            AiPinnedHttpClient cached = clientCache.get(cacheKey);
            if (cached != null) {
                return cached;
            }

            HttpClient.Builder builder = HttpClient.newBuilder()
                    .connectTimeout(CONNECT_TIMEOUT)
                    .followRedirects(HttpClient.Redirect.NEVER);

            if ("HTTP".equalsIgnoreCase(proxyType)) {
                builder.proxy(ProxySelector.of(new InetSocketAddress(proxyHost, proxyPort)));
            } else if ("SOCKS5".equalsIgnoreCase(proxyType) || "SOCKS".equalsIgnoreCase(proxyType)) {
                // Java 的 HttpClient 对 SOCKS5 代理的支持是通过自定义 ProxySelector 返回 SOCKS 类型的 Proxy 对象来实现的
                java.net.Proxy proxy = new java.net.Proxy(java.net.Proxy.Type.SOCKS, new InetSocketAddress(proxyHost, proxyPort));
                builder.proxy(new ProxySelector() {
                    @Override
                    public java.util.List<java.net.Proxy> select(java.net.URI uri) {
                        return java.util.List.of(proxy);
                    }

                    @Override
                    public void connectFailed(java.net.URI uri, java.net.SocketAddress sa, java.io.IOException ioe) {
                        log.error("SOCKS 代理连接失败: " + sa, ioe);
                    }
                });
            } else {
                builder.proxy(ProxySelector.getDefault());
            }

            AiPinnedHttpClient newClient = AiPinnedHttpClient.jdk(builder.build());
            AiPinnedHttpClient existing = clientCache.putIfAbsent(cacheKey, newClient);
            if (existing != null) {
                return existing;
            }
            return newClient;
        } catch (Exception e) {
            log.error("解析 AI 代理配置异常，降级使用默认直连客户端", e);
            return directClient(config);
        }
    }

    public static <T> CompletableFuture<HttpResponse<T>> sendAsync(
            AiPinnedHttpClient client,
            HttpRequest request,
            HttpResponse.BodyHandler<T> bodyHandler) {
        if (!client.isDirect()) {
            validateRequest(request);
        }
        return client.sendAsync(request, bodyHandler);
    }

    static CompletableFuture<AiPinnedHttpClient.StreamLinesResult> sendStreamLines(
            AiPinnedHttpClient client,
            HttpRequest request,
            Consumer<String> onLine) {
        if (!client.isDirect()) {
            validateRequest(request);
        }
        return client.sendStreamLines(request, onLine);
    }

    /** 保留测试和旧调用方使用 JDK 客户端时的输入校验契约。 */
    public static <T> CompletableFuture<HttpResponse<T>> sendAsync(
            HttpClient client,
            HttpRequest request,
            HttpResponse.BodyHandler<T> bodyHandler) {
        validateRequest(request);
        return client.sendAsync(request, bodyHandler);
    }

    private static AiPinnedHttpClient wespEgressClientIfEnabled() {
        WespApiEgressService service = wespApiEgressService;
        if (service != null && service.isRouteEnabled(WespApiEgressService.TargetService.AI)) {
            return AiPinnedHttpClient.wespEgress(service, WespApiEgressService.TargetService.AI);
        }
        return null;
    }

    private static AiPinnedHttpClient directClient(AiProviderConfig config) {
        String host = "";
        if (config != null && config.endpoint != null && !config.endpoint.isBlank()) {
            host = URI.create(config.endpoint.trim()).getHost();
        }
        String cacheKey = "direct:" + (host == null ? "" : host.toLowerCase());
        AiPinnedHttpClient cached = clientCache.get(cacheKey);
        if (cached != null) {
            return cached;
        }
        AiPinnedHttpClient created = AiPinnedHttpClient.direct();
        AiPinnedHttpClient existing = clientCache.putIfAbsent(cacheKey, created);
        return existing == null ? created : existing;
    }

    static AiPinnedHttpClient getDefaultClient() {
        AiPinnedHttpClient cached = defaultClient;
        if (cached != null) {
            return cached;
        }
        synchronized (AiHttpClientHelper.class) {
            cached = defaultClient;
            if (cached == null) {
                cached = AiPinnedHttpClient.direct();
                defaultClient = cached;
            }
            return cached;
        }
    }

    static HttpResponse.BodyHandler<String> boundedStringBodyHandler() {
        return boundedStringBodyHandler(MAX_NON_STREAM_RESPONSE_BYTES);
    }

    static void consumeStreamingResponseBudget(AtomicInteger byteCounter, String line) {
        if (byteCounter == null) {
            throw new IllegalArgumentException("AI 流响应计数器无效");
        }
        int lineBytes = line == null ? 0 : line.getBytes(StandardCharsets.UTF_8).length;
        while (true) {
            int currentBytes = byteCounter.get();
            if (lineBytes > MAX_NON_STREAM_RESPONSE_BYTES - currentBytes) {
                throw new IllegalArgumentException("AI 流响应内容超过限制");
            }
            if (byteCounter.compareAndSet(currentBytes, currentBytes + lineBytes)) {
                return;
            }
        }
    }

    static HttpResponse.BodyHandler<String> boundedStringBodyHandler(int maxBytes) {
        if (maxBytes <= 0 || maxBytes > 64 * 1024 * 1024) {
            throw new IllegalArgumentException("AI 响应大小限制无效");
        }
        return responseInfo -> HttpResponse.BodySubscribers.mapping(
                new BoundedByteArraySubscriber(maxBytes),
                bytes -> new String(bytes, StandardCharsets.UTF_8));
    }

    static void validateRequest(HttpRequest request) {
        if (request == null || request.uri() == null) {
            throw new IllegalArgumentException("AI 请求地址不能为空");
        }
        ExternalHttpEndpointPolicy.validateHttpUri(request.uri(), "AI endpoint");
    }

    private static void validateConfiguredEndpoint(AiProviderConfig config) {
        if (config == null || config.endpoint == null || config.endpoint.isBlank()) {
            return;
        }
        URI uri;
        try {
            uri = URI.create(config.endpoint.trim());
        } catch (Exception exception) {
            throw new IllegalArgumentException("AI endpoint 格式无效");
        }
        ExternalHttpEndpointPolicy.validateHttpUri(uri, "AI endpoint");
    }

    private static final class BoundedByteArraySubscriber
            implements HttpResponse.BodySubscriber<byte[]> {

        private final int maxBytes;
        private final ByteArrayOutputStream output = new ByteArrayOutputStream();
        private final CompletableFuture<byte[]> body = new CompletableFuture<>();
        private int receivedBytes;
        private Flow.Subscription subscription;

        private BoundedByteArraySubscriber(int maxBytes) {
            this.maxBytes = maxBytes;
        }

        @Override
        public java.util.concurrent.CompletionStage<byte[]> getBody() {
            return body;
        }

        @Override
        public void onSubscribe(Flow.Subscription subscription) {
            if (subscription == null) {
                body.completeExceptionally(new IllegalArgumentException("AI 响应订阅无效"));
                return;
            }
            this.subscription = subscription;
            subscription.request(1);
        }

        @Override
        public void onNext(List<ByteBuffer> buffers) {
            if (body.isDone()) {
                return;
            }
            try {
                for (ByteBuffer buffer : buffers) {
                    int remaining = buffer.remaining();
                    if (remaining > maxBytes - receivedBytes) {
                        throw new IllegalArgumentException("AI 响应内容超过限制");
                    }
                    byte[] bytes = new byte[remaining];
                    buffer.get(bytes);
                    output.write(bytes, 0, bytes.length);
                    receivedBytes = receivedBytes + remaining;
                }
                subscription.request(1);
            } catch (RuntimeException exception) {
                subscription.cancel();
                body.completeExceptionally(exception);
            }
        }

        @Override
        public void onError(Throwable throwable) {
            body.completeExceptionally(throwable);
        }

        @Override
        public void onComplete() {
            body.complete(output.toByteArray());
        }
    }
}
