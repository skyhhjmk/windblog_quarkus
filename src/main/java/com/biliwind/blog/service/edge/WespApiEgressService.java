package com.biliwind.blog.service.edge;

import com.biliwind.blog.common.security.SensitiveMessageSanitizer;
import com.biliwind.blog.model.EdgeConnectionType;
import com.biliwind.blog.model.EdgeNode;
import com.biliwind.blog.model.SettingLevel;
import com.biliwind.blog.model.SystemSetting;
import com.biliwind.blog.model.dto.ConfigChangedEvent;
import com.biliwind.blog.service.ai.AiHttpClientHelper;
import com.biliwind.blog.service.edge.WespApiEgressExecutor.EgressHttpRequest;
import com.biliwind.blog.service.edge.WespApiEgressExecutor.EgressHttpResponse;
import com.biliwind.blog.service.settings.SettingCatalogue;
import com.biliwind.blog.service.settings.SettingDefinition;
import com.biliwind.blog.service.settings.SettingKey;
import com.biliwind.blog.service.settings.SettingsReader;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import io.quarkus.runtime.annotations.RegisterForReflection;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.event.Event;
import jakarta.inject.Inject;
import jakarta.transaction.Transactional;
import jakarta.ws.rs.BadRequestException;
import jakarta.ws.rs.NotFoundException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpHeaders;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Flow;
import java.util.concurrent.atomic.AtomicInteger;
import javax.net.ssl.SSLSession;

/**
 * Primary-side WESP API egress router. Routes configured external API calls
 * (AI, MOFH, Web Search, MCP, etc.) through one or more designated WESP edge
 * nodes with failover or round-robin selection.
 */
@ApplicationScoped
public class WespApiEgressService {

    private static final Logger LOG = LoggerFactory.getLogger(WespApiEgressService.class);
    private static final int MAX_JDK_BODY_BYTES = 16 * 1024 * 1024;
    private static final int DEFAULT_TIMEOUT_MS = 30_000;

    @Inject
    ObjectMapper mapper;
    @Inject
    SettingsReader settingsReader;
    @Inject
    NodeRoleService nodeRoleService;
    @Inject
    WespSyncService wespSyncService;
    @Inject
    WespRuntimeConfig runtimeConfig;
    @Inject
    Event<ConfigChangedEvent> configChangedEvent;

    private final HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(10))
            .followRedirects(HttpClient.Redirect.NEVER)
            .build();

    private final ConcurrentHashMap<TargetService, AtomicInteger> roundRobinCounters = new ConcurrentHashMap<>();

    @PostConstruct
    void registerBridge() {
        AiHttpClientHelper.setWespApiEgressService(this);
    }

    @PreDestroy
    void unregisterBridge() {
        AiHttpClientHelper.setWespApiEgressService(null);
    }

    public boolean isRouteEnabled(TargetService service) {
        if (service == null) {
            return false;
        }
        if (nodeRoleService == null || !nodeRoleService.isPrimaryNode()) {
            return false;
        }
        if (wespSyncService == null || !wespSyncService.isEnabled()) {
            return false;
        }
        ServiceRouteConfig route = getRoute(service);
        return route.enabled() && !route.nodeIds().isEmpty();
    }

    public ServiceRouteConfig getRoute(TargetService service) {
        if (service == null || settingsReader == null) {
            return ServiceRouteConfig.disabledDefault();
        }
        JsonNode root = settingsReader.object(SettingKey.WESP_API_EGRESS);
        JsonNode routesNode = root == null ? null : root.path("routes");
        if (routesNode == null || !routesNode.isObject()) {
            return ServiceRouteConfig.disabledDefault();
        }
        return parseRouteConfig(routesNode.get(service.key()));
    }

    public Optional<EgressHttpResponse> tryExecute(TargetService service, EgressHttpRequest request) {
        if (service == null || request == null || !isRouteEnabled(service)) {
            return Optional.empty();
        }
        ServiceRouteConfig route = getRoute(service);
        List<NodeEndpoint> candidates = selectCandidates(service, route);
        if (candidates.isEmpty()) {
            return handleAllFailed(service, route, "没有可用的在线/已启用 WESP 出口节点");
        }

        String authToken = wespSyncService.bootstrapAuthToken();
        if (authToken == null || authToken.isBlank()) {
            return handleAllFailed(service, route, "当前主节点未配置有效的 WESP 认证令牌");
        }

        String primaryNodeId = nodeRoleService.getNodeId();
        String lastFailure = null;
        for (NodeEndpoint candidate : candidates) {
            try {
                EgressHttpResponse response = sendToEgressNode(candidate, service, request, authToken, primaryNodeId);
                return Optional.of(response);
            } catch (Exception exception) {
                lastFailure = SensitiveMessageSanitizer.sanitize(exception.getMessage());
                LOG.warn("WESP API 出口节点 {} 执行 {} 请求失败: {}", candidate.nodeId(), service.key(), lastFailure);
            }
        }
        return handleAllFailed(service, route, lastFailure == null ? "所有出口节点请求失败" : lastFailure);
    }

    public Optional<HttpResponse<String>> tryExecuteJdkString(TargetService service,
                                                               HttpRequest request,
                                                               int maxResponseBytes) {
        if (service == null || request == null || request.uri() == null || !isRouteEnabled(service)) {
            return Optional.empty();
        }
        byte[] body = request.bodyPublisher().map(WespApiEgressService::collectBody).orElse(new byte[0]);
        int timeoutMs = request.timeout().map(d -> (int) Math.min(Integer.MAX_VALUE, d.toMillis())).orElse(DEFAULT_TIMEOUT_MS);
        EgressHttpRequest egressRequest = new EgressHttpRequest(
                service.key(),
                request.method(),
                request.uri().toString(),
                request.headers().map(),
                body,
                timeoutMs,
                maxResponseBytes
        );
        Optional<EgressHttpResponse> response = tryExecute(service, egressRequest);
        return response.map(res -> new EgressJdkStringResponse(request, res));
    }

    public EgressConfigView getConfigView() {
        JsonNode root = settingsReader == null ? null : settingsReader.object(SettingKey.WESP_API_EGRESS);
        JsonNode routesNode = root == null ? null : root.path("routes");
        Map<String, ServiceRouteConfig> routes = new LinkedHashMap<>();
        for (TargetService service : TargetService.values()) {
            routes.put(service.key(), parseRouteConfig(routesNode == null ? null : routesNode.get(service.key())));
        }
        List<ServiceDescriptor> services = java.util.Arrays.stream(TargetService.values())
                .map(s -> new ServiceDescriptor(s.key(), s.label(), s.description()))
                .toList();
        List<AvailableNodeView> availableNodes = listAvailableWespNodes();
        return new EgressConfigView(services, routes, availableNodes);
    }

    @Transactional
    public EgressConfigView saveRoutes(Map<String, ServiceRouteConfig> requestedRoutes) {
        ObjectMapper objectMapper = mapper();
        ObjectNode root = objectMapper.createObjectNode();
        ObjectNode routesNode = root.putObject("routes");

        if (requestedRoutes != null) {
            for (Map.Entry<String, ServiceRouteConfig> entry : requestedRoutes.entrySet()) {
                TargetService service = TargetService.fromKey(entry.getKey());
                if (service == null) {
                    throw new BadRequestException("未知的外部 API 服务标识: " + entry.getKey());
                }
                ServiceRouteConfig config = entry.getValue() == null
                        ? ServiceRouteConfig.disabledDefault()
                        : sanitizeAndValidateRoute(entry.getValue());
                ObjectNode item = routesNode.putObject(service.key());
                item.put("enabled", config.enabled());
                ArrayNode nodeIdsArray = item.putArray("nodeIds");
                for (String nodeId : config.nodeIds()) {
                    nodeIdsArray.add(nodeId);
                }
                item.put("strategy", config.strategy().name());
                item.put("fallbackToDirect", config.fallbackToDirect());
            }
        }

        SystemSetting setting = SystemSetting.findByKey(SettingKey.WESP_API_EGRESS.key());
        if (setting == null) {
            SettingDefinition definition = SettingCatalogue.find(SettingKey.WESP_API_EGRESS);
            setting = new SystemSetting();
            setting.configKey = SettingKey.WESP_API_EGRESS.key();
            setting.configType = "json";
            setting.groupName = definition != null ? definition.group() : "network";
            setting.uiSchema = definition != null ? definition.uiSchema() : objectMapper.createObjectNode();
            setting.description = definition != null ? definition.description() : "WESP API 出口代理路由配置";
            setting.settingLevel = definition != null ? definition.level().name() : SettingLevel.CRITICAL.name();
            setting.version = 1;
        } else {
            setting.version = (setting.version == null ? 1 : setting.version) + 1;
        }
        setting.configValue = root;
        setting.persist();

        if (configChangedEvent != null) {
            configChangedEvent.fire(new ConfigChangedEvent(SettingKey.WESP_API_EGRESS.key(), root));
        }
        return getConfigView();
    }

    public EgressProbeResult probeNode(String nodeId) {
        if (nodeId == null || nodeId.isBlank()) {
            throw new BadRequestException("nodeId 不能为空");
        }
        EdgeNode node = EdgeNode.findByNodeId(nodeId.trim());
        if (node == null) {
            throw new NotFoundException("节点不存在: " + nodeId);
        }
        if (node.connectionType != EdgeConnectionType.WESP) {
            throw new BadRequestException("节点 " + nodeId + " 不是 WESP 类型节点");
        }
        String baseUrl = resolveNodeBaseUrl(node);
        if (baseUrl == null) {
            return new EgressProbeResult(false, false, node.nodeId, 0L, 0, 0, 0,
                    "节点未配置可访问的 WESP API 地址");
        }
        String authToken = wespSyncService == null ? "" : wespSyncService.bootstrapAuthToken();
        if (authToken == null || authToken.isBlank()) {
            return new EgressProbeResult(false, false, node.nodeId, 0L, 0, 0, 0,
                    "当前主节点未配置有效的 WESP 认证令牌");
        }

        long startNanos = System.nanoTime();
        try {
            HttpRequest request = HttpRequest.newBuilder(URI.create(baseUrl + "/sync/v1/egress/health"))
                    .timeout(Duration.ofSeconds(10))
                    .header("Authorization", "Bearer " + authToken)
                    .header("X-WESP-Node-Id", nodeRoleService == null ? "primary" : nodeRoleService.getNodeId())
                    .header("X-WESP-Request-Id", UUID.randomUUID().toString())
                    .header("Accept", "application/json")
                    .GET()
                    .build();
            HttpResponse<String> response = sendHttp(request);
            long latencyMs = (System.nanoTime() - startNanos) / 1_000_000L;
            if (response.statusCode() == 200) {
                JsonNode json = mapper().readTree(response.body());
                boolean enabled = json.path("enabled").asBoolean(false);
                int maxReq = json.path("max_request_bytes").asInt(0);
                int maxResp = json.path("max_response_bytes").asInt(0);
                int maxTimeout = json.path("max_timeout_seconds").asInt(0);
                return new EgressProbeResult(true, enabled, node.nodeId, latencyMs,
                        maxReq, maxResp, maxTimeout,
                        enabled ? "WESP API 出口可用" : "节点可达但未启用 API 出口");
            }
            return new EgressProbeResult(false, false, node.nodeId, latencyMs, 0, 0, 0,
                    "探测失败，HTTP " + response.statusCode());
        } catch (Exception exception) {
            long latencyMs = (System.nanoTime() - startNanos) / 1_000_000L;
            return new EgressProbeResult(false, false, node.nodeId, latencyMs, 0, 0, 0,
                    "无法连接节点: " + SensitiveMessageSanitizer.sanitize(exception.getMessage()));
        }
    }

    protected HttpResponse<String> sendHttp(HttpRequest request) throws Exception {
        return httpClient.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
    }

    protected List<EdgeNode> loadAllNodes() {
        return EdgeNode.listAll();
    }

    protected EdgeNode findNodeById(String nodeId) {
        return EdgeNode.findByNodeId(nodeId);
    }

    private EgressHttpResponse sendToEgressNode(NodeEndpoint candidate,
                                                TargetService service,
                                                EgressHttpRequest request,
                                                String authToken,
                                                String primaryNodeId) throws Exception {
        ObjectMapper objectMapper = mapper();
        ObjectNode envelope = objectMapper.createObjectNode();
        envelope.put("target_service", service.key());
        envelope.put("method", request.method());
        envelope.put("url", request.url());
        ObjectNode headersNode = envelope.putObject("headers");
        if (request.headers() != null) {
            request.headers().forEach((key, values) -> {
                if (key == null || key.isBlank() || values == null || values.isEmpty()) {
                    return;
                }
                ArrayNode arr = headersNode.putArray(key);
                for (String value : values) {
                    if (value != null) {
                        arr.add(value);
                    }
                }
            });
        }
        envelope.put("body", Base64.getEncoder().encodeToString(
                request.body() == null ? new byte[0] : request.body()));
        if (request.timeoutMs() > 0) {
            envelope.put("timeout_ms", request.timeoutMs());
        }
        if (request.maxResponseBytes() > 0) {
            envelope.put("max_response_bytes", request.maxResponseBytes());
        }

        String payload = objectMapper.writeValueAsString(envelope);
        String bodySha256 = sha256(payload);
        long timeoutMs = Math.max(15_000L, (request.timeoutMs() > 0 ? request.timeoutMs() : DEFAULT_TIMEOUT_MS) + 10_000L);

        HttpRequest httpRequest = HttpRequest.newBuilder(URI.create(candidate.baseUrl() + "/sync/v1/egress/http"))
                .timeout(Duration.ofMillis(timeoutMs))
                .header("Authorization", "Bearer " + authToken)
                .header("X-WESP-Node-Id", primaryNodeId)
                .header("X-WESP-Request-Id", UUID.randomUUID().toString())
                .header("X-WESP-Body-SHA256", bodySha256)
                .header("Content-Type", "application/json")
                .header("Accept", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(payload, StandardCharsets.UTF_8))
                .build();

        HttpResponse<String> response = sendHttp(httpRequest);
        if (response.statusCode() != 200) {
            throw new IllegalStateException("HTTP " + response.statusCode() + " from WESP egress node");
        }
        JsonNode result = objectMapper.readTree(response.body());
        int upstreamStatus = result.path("status").asInt(502);
        Map<String, List<String>> responseHeaders = new LinkedHashMap<>();
        JsonNode responseHeadersNode = result.get("headers");
        if (responseHeadersNode != null && responseHeadersNode.isObject()) {
            responseHeadersNode.properties().forEach(entry -> {
                List<String> values = new ArrayList<>();
                if (entry.getValue().isArray()) {
                    entry.getValue().forEach(item -> {
                        if (item.isTextual()) {
                            values.add(item.asText());
                        }
                    });
                } else if (entry.getValue().isTextual()) {
                    values.add(entry.getValue().asText());
                }
                if (!values.isEmpty()) {
                    responseHeaders.put(entry.getKey(), values);
                }
            });
        }
        String encodedBody = result.path("body").asText("");
        byte[] responseBody = encodedBody.isBlank() ? new byte[0] : Base64.getDecoder().decode(encodedBody);
        String egressNodeId = result.path("egress_node_id").asText(candidate.nodeId());
        long durationMs = result.path("duration_ms").asLong(0L);
        return new EgressHttpResponse(upstreamStatus, responseHeaders, responseBody, egressNodeId, durationMs);
    }

    private Optional<EgressHttpResponse> handleAllFailed(TargetService service,
                                                         ServiceRouteConfig route,
                                                         String reason) {
        if (route.fallbackToDirect()) {
            LOG.warn("WESP API 出口代理失败（{}），已回退为主节点直连: {}", service.key(), reason);
            return Optional.empty();
        }
        throw new WespApiEgressException("WESP API 出口代理失败（" + service.key() + "）：" + reason);
    }

    private List<NodeEndpoint> selectCandidates(TargetService service, ServiceRouteConfig route) {
        List<NodeEndpoint> available = new ArrayList<>();
        for (String nodeId : route.nodeIds()) {
            EdgeNode node = findNodeById(nodeId);
            if (node == null || node.connectionType != EdgeConnectionType.WESP || !Boolean.TRUE.equals(node.isEnabled)) {
                continue;
            }
            String baseUrl = resolveNodeBaseUrl(node);
            if (baseUrl != null) {
                available.add(new NodeEndpoint(node.nodeId, baseUrl));
            }
        }
        if (available.size() <= 1 || route.strategy() != SelectionStrategy.ROUND_ROBIN) {
            return available;
        }
        int start = Math.floorMod(
                roundRobinCounters.computeIfAbsent(service, ignored -> new AtomicInteger()).getAndIncrement(),
                available.size()
        );
        List<NodeEndpoint> rotated = new ArrayList<>(available.size());
        for (int i = 0; i < available.size(); i++) {
            rotated.add(available.get((start + i) % available.size()));
        }
        return rotated;
    }

    private List<AvailableNodeView> listAvailableWespNodes() {
        List<AvailableNodeView> result = new ArrayList<>();
        for (EdgeNode node : loadAllNodes()) {
            if (node.connectionType != EdgeConnectionType.WESP) {
                continue;
            }
            String baseUrl = resolveNodeBaseUrl(node);
            result.add(new AvailableNodeView(
                    node.nodeId,
                    node.name,
                    node.region == null ? "GLOBAL" : node.region.name(),
                    node.status,
                    Boolean.TRUE.equals(node.isEnabled),
                    baseUrl != null
            ));
        }
        return result;
    }

    String resolveNodeBaseUrl(EdgeNode node) {
        if (node == null) {
            return null;
        }
        if (node.metrics != null) {
            String reachable = normalizeHttpUrl(node.metrics.get("reachableUrl"));
            if (reachable != null) {
                return reachable;
            }
        }
        String apiUrl = normalizeHttpUrl(node.apiUrl);
        if (apiUrl != null) {
            return apiUrl;
        }
        String externalUrl = normalizeHttpUrl(node.externalUrl);
        if (externalUrl != null) {
            return externalUrl;
        }
        if (runtimeConfig != null
                && runtimeConfig.peerNodeId().filter(id -> id.equals(node.nodeId)).isPresent()) {
            return normalizeHttpUrl(runtimeConfig.peerUrl().orElse(null));
        }
        return null;
    }

    private ServiceRouteConfig sanitizeAndValidateRoute(ServiceRouteConfig input) {
        Set<String> uniqueNodeIds = new LinkedHashSet<>();
        if (input.nodeIds() != null) {
            for (String rawId : input.nodeIds()) {
                if (rawId == null || rawId.isBlank()) {
                    continue;
                }
                String nodeId = rawId.trim();
                EdgeNode node = findNodeById(nodeId);
                if (node == null) {
                    throw new BadRequestException("指定的出口节点不存在: " + nodeId);
                }
                if (node.connectionType != EdgeConnectionType.WESP) {
                    throw new BadRequestException("节点 " + nodeId + " 不是 WESP 类型节点");
                }
                uniqueNodeIds.add(nodeId);
            }
        }
        if (input.enabled() && uniqueNodeIds.isEmpty()) {
            throw new BadRequestException("启用 WESP API 出口时至少需要选择一个 WESP 节点");
        }
        SelectionStrategy strategy = input.strategy() == null ? SelectionStrategy.FAILOVER : input.strategy();
        return new ServiceRouteConfig(input.enabled(), List.copyOf(uniqueNodeIds), strategy, input.fallbackToDirect());
    }

    private static ServiceRouteConfig parseRouteConfig(JsonNode node) {
        if (node == null || node.isMissingNode() || !node.isObject()) {
            return ServiceRouteConfig.disabledDefault();
        }
        boolean enabled = node.path("enabled").asBoolean(false);
        List<String> nodeIds = new ArrayList<>();
        JsonNode idsNode = node.path("nodeIds");
        if (!idsNode.isArray()) {
            idsNode = node.path("node_ids");
        }
        if (idsNode.isArray()) {
            for (JsonNode item : idsNode) {
                if (item != null && item.isTextual() && !item.asText().isBlank()) {
                    nodeIds.add(item.asText().trim());
                }
            }
        }
        SelectionStrategy strategy = SelectionStrategy.fromString(node.path("strategy").asText("FAILOVER"));
        boolean fallbackToDirect = node.has("fallbackToDirect")
                ? node.path("fallbackToDirect").asBoolean(false)
                : node.path("fallback_to_direct").asBoolean(false);
        return new ServiceRouteConfig(enabled, List.copyOf(nodeIds), strategy, fallbackToDirect);
    }

    private static String normalizeHttpUrl(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        String trimmed = raw.trim().replaceAll("/+$", "");
        if (!trimmed.startsWith("http://") && !trimmed.startsWith("https://")) {
            return null;
        }
        try {
            URI uri = URI.create(trimmed);
            if (uri.getHost() == null || uri.getHost().isBlank()) {
                return null;
            }
            return trimmed;
        } catch (IllegalArgumentException ignored) {
            return null;
        }
    }

    private ObjectMapper mapper() {
        return mapper == null ? new ObjectMapper() : mapper;
    }

    private static String sha256(String value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception exception) {
            throw new IllegalStateException("SHA-256 unavailable", exception);
        }
    }

    private static byte[] collectBody(HttpRequest.BodyPublisher publisher) {
        CompletableFuture<byte[]> body = new CompletableFuture<>();
        publisher.subscribe(new Flow.Subscriber<>() {
            private final ByteArrayOutputStream output = new ByteArrayOutputStream();
            private Flow.Subscription subscription;

            @Override
            public void onSubscribe(Flow.Subscription subscription) {
                this.subscription = subscription;
                subscription.request(Long.MAX_VALUE);
            }

            @Override
            public void onNext(ByteBuffer buffer) {
                if (body.isDone()) {
                    return;
                }
                int remaining = buffer.remaining();
                if (remaining > MAX_JDK_BODY_BYTES - output.size()) {
                    subscription.cancel();
                    body.completeExceptionally(new IllegalArgumentException("WESP 出口请求体超过限制"));
                    return;
                }
                byte[] bytes = new byte[remaining];
                buffer.get(bytes);
                output.writeBytes(bytes);
            }

            @Override
            public void onError(Throwable throwable) {
                body.completeExceptionally(throwable);
            }

            @Override
            public void onComplete() {
                body.complete(output.toByteArray());
            }
        });
        return body.join();
    }

    private record NodeEndpoint(String nodeId, String baseUrl) {
    }

    @RegisterForReflection
    public enum TargetService {
        AI("ai", "AI 模型接口", "OpenAI / Ollama 等 AI 模型推理与测试请求"),
        MOFH("mofh", "MOFH 免费主机接口", "MyOwnFreeHost WHM/XML-API 请求"),
        WEB_SEARCH("web_search", "AI 联网搜索", "AI 工具发起的搜索引擎 API 请求"),
        MCP("mcp", "AI MCP 远程工具", "AI 调用的远程 MCP HTTP 工具服务器"),
        GOOGLE_SEARCH_CONSOLE("google_search_console", "Google Search Console", "Google OAuth 与 Search Console API"),
        INDEXNOW("indexnow", "IndexNow 推送", "IndexNow 搜索引擎即时收录推送"),
        IP_LOCATION("ip_location", "IP 归属地查询", "外部 IP 地理位置查询接口");

        private final String key;
        private final String label;
        private final String description;

        TargetService(String key, String label, String description) {
            this.key = key;
            this.label = label;
            this.description = description;
        }

        public String key() {
            return key;
        }

        public String label() {
            return label;
        }

        public String description() {
            return description;
        }

        public static TargetService fromKey(String key) {
            if (key == null || key.isBlank()) {
                return null;
            }
            String normalized = key.trim().toLowerCase(Locale.ROOT);
            for (TargetService service : values()) {
                if (service.key.equals(normalized)) {
                    return service;
                }
            }
            return null;
        }
    }

    @RegisterForReflection
    public enum SelectionStrategy {
        FAILOVER,
        ROUND_ROBIN;

        public static SelectionStrategy fromString(String value) {
            if (value == null || value.isBlank()) {
                return FAILOVER;
            }
            try {
                return valueOf(value.trim().toUpperCase(Locale.ROOT));
            } catch (IllegalArgumentException ignored) {
                return FAILOVER;
            }
        }
    }

    @RegisterForReflection
    public record ServiceRouteConfig(
            boolean enabled,
            List<String> nodeIds,
            SelectionStrategy strategy,
            boolean fallbackToDirect
    ) {
        public static ServiceRouteConfig disabledDefault() {
            return new ServiceRouteConfig(false, List.of(), SelectionStrategy.FAILOVER, false);
        }
    }

    @RegisterForReflection
    public record ServiceDescriptor(String key, String label, String description) {
    }

    @RegisterForReflection
    public record AvailableNodeView(
            String nodeId,
            String name,
            String region,
            String status,
            boolean enabled,
            boolean reachable
    ) {
    }

    @RegisterForReflection
    public record EgressConfigView(
            List<ServiceDescriptor> services,
            Map<String, ServiceRouteConfig> routes,
            List<AvailableNodeView> availableNodes
    ) {
    }

    @RegisterForReflection
    public record EgressProbeResult(
            boolean reachable,
            boolean enabled,
            String nodeId,
            long latencyMs,
            int maxRequestBytes,
            int maxResponseBytes,
            int maxTimeoutSeconds,
            String message
    ) {
    }

    public static final class WespApiEgressException extends IllegalStateException {
        public WespApiEgressException(String message) {
            super(message);
        }
    }

    static HttpHeaders toJdkHeaders(Map<String, List<String>> headers) {
        Map<String, List<String>> normalized = new TreeMap<>(String.CASE_INSENSITIVE_ORDER);
        if (headers != null) {
            for (Map.Entry<String, List<String>> entry : headers.entrySet()) {
                String name = entry.getKey();
                List<String> values = entry.getValue();
                if (name == null || values == null || values.isEmpty()) {
                    continue;
                }
                String trimmedName = name.trim();
                if (trimmedName.isEmpty()) {
                    continue;
                }
                for (String value : values) {
                    if (value != null) {
                        normalized.computeIfAbsent(trimmedName, ignored -> new ArrayList<>()).add(value);
                    }
                }
            }
        }
        return HttpHeaders.of(normalized, (name, value) -> true);
    }

    private static final class EgressJdkStringResponse implements HttpResponse<String> {
        private final HttpRequest request;
        private final EgressHttpResponse response;
        private final HttpHeaders headers;
        private final String body;

        private EgressJdkStringResponse(HttpRequest request, EgressHttpResponse response) {
            this.request = request;
            this.response = response;
            this.headers = toJdkHeaders(response.headers());
            this.body = response.body() == null ? "" : new String(response.body(), StandardCharsets.UTF_8);
        }

        @Override
        public int statusCode() {
            return response.status();
        }

        @Override
        public HttpRequest request() {
            return request;
        }

        @Override
        public Optional<HttpResponse<String>> previousResponse() {
            return Optional.empty();
        }

        @Override
        public HttpHeaders headers() {
            return headers;
        }

        @Override
        public String body() {
            return body;
        }

        @Override
        public Optional<SSLSession> sslSession() {
            return Optional.empty();
        }

        @Override
        public URI uri() {
            return request.uri();
        }

        @Override
        public HttpClient.Version version() {
            return HttpClient.Version.HTTP_1_1;
        }
    }
}
