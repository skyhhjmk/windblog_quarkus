package com.biliwind.blog.service.edge;

import com.biliwind.blog.model.EdgeConnectionType;
import com.biliwind.blog.model.EdgeNode;
import com.biliwind.blog.service.edge.WespApiEgressExecutor.EgressHttpRequest;
import com.biliwind.blog.service.edge.WespApiEgressExecutor.EgressHttpResponse;
import com.biliwind.blog.service.edge.WespApiEgressService.SelectionStrategy;
import com.biliwind.blog.service.edge.WespApiEgressService.ServiceRouteConfig;
import com.biliwind.blog.service.edge.WespApiEgressService.TargetService;
import com.biliwind.blog.service.edge.WespApiEgressService.WespApiEgressException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpHeaders;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import javax.net.ssl.SSLSession;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class WespApiEgressServiceTest {

    private static final ObjectMapper MAPPER = new ObjectMapper();

    @Test
    void failoverSkipsFailingNodeAndSucceedsOnSecondNode() {
        List<String> calledHosts = new ArrayList<>();
        StubWespApiEgressService service = new StubWespApiEgressService(
                new ServiceRouteConfig(true, List.of("edge-1", "edge-2"), SelectionStrategy.FAILOVER, false),
                Map.of("edge-1", wespNode("edge-1", "https://edge1.example.com"),
                        "edge-2", wespNode("edge-2", "https://edge2.example.com")),
                request -> {
                    calledHosts.add(request.uri().getHost());
                    if ("edge1.example.com".equals(request.uri().getHost())) {
                        throw new IOException("connection refused");
                    }
                    return jsonOkResponse(request, 200, "ok-from-edge2", "edge-2");
                }
        );

        Optional<EgressHttpResponse> result = service.tryExecute(
                TargetService.AI,
                new EgressHttpRequest("ai", "POST", "https://api.openai.com/v1/chat", Map.of(), new byte[0], 5000, 65536)
        );
        assertTrue(result.isPresent());
        assertEquals(200, result.get().status());
        assertEquals("edge-2", result.get().egressNodeId());
        assertEquals("ok-from-edge2", new String(result.get().body(), StandardCharsets.UTF_8));
        assertEquals(List.of("edge1.example.com", "edge2.example.com"), calledHosts);
    }

    @Test
    void roundRobinDistributesRequestsAcrossHealthyNodes() {
        List<String> usedNodes = new ArrayList<>();
        StubWespApiEgressService service = new StubWespApiEgressService(
                new ServiceRouteConfig(true, List.of("edge-1", "edge-2"), SelectionStrategy.ROUND_ROBIN, false),
                Map.of("edge-1", wespNode("edge-1", "https://edge1.example.com"),
                        "edge-2", wespNode("edge-2", "https://edge2.example.com")),
                request -> {
                    String nodeId = "edge1.example.com".equals(request.uri().getHost()) ? "edge-1" : "edge-2";
                    usedNodes.add(nodeId);
                    return jsonOkResponse(request, 200, "ok", nodeId);
                }
        );

        service.tryExecute(TargetService.MOFH, new EgressHttpRequest("mofh", "GET", "https://panel.myownfreehost.net", Map.of(), null, 5000, 65536));
        service.tryExecute(TargetService.MOFH, new EgressHttpRequest("mofh", "GET", "https://panel.myownfreehost.net", Map.of(), null, 5000, 65536));
        assertEquals(List.of("edge-1", "edge-2"), usedNodes);
    }

    @Test
    void returnsUpstream4xxWithoutFailingOverToAnotherNode() {
        List<String> calledHosts = new ArrayList<>();
        StubWespApiEgressService service = new StubWespApiEgressService(
                new ServiceRouteConfig(true, List.of("edge-1", "edge-2"), SelectionStrategy.FAILOVER, false),
                Map.of("edge-1", wespNode("edge-1", "https://edge1.example.com"),
                        "edge-2", wespNode("edge-2", "https://edge2.example.com")),
                request -> {
                    calledHosts.add(request.uri().getHost());
                    return jsonOkResponse(request, 429, "rate-limited", "edge-1");
                }
        );

        Optional<EgressHttpResponse> result = service.tryExecute(
                TargetService.AI,
                new EgressHttpRequest("ai", "POST", "https://api.openai.com/v1/chat", Map.of(), new byte[0], 5000, 65536)
        );
        assertTrue(result.isPresent());
        assertEquals(429, result.get().status());
        assertEquals("rate-limited", new String(result.get().body(), StandardCharsets.UTF_8));
        assertEquals(List.of("edge1.example.com"), calledHosts);
    }

    @Test
    void throwsWhenAllNodesFailAndFallbackDisabled() {
        StubWespApiEgressService service = new StubWespApiEgressService(
                new ServiceRouteConfig(true, List.of("edge-1"), SelectionStrategy.FAILOVER, false),
                Map.of("edge-1", wespNode("edge-1", "https://edge1.example.com")),
                request -> simpleResponse(request, 502, "{}")
        );

        assertThrows(WespApiEgressException.class, () -> service.tryExecute(
                TargetService.AI,
                new EgressHttpRequest("ai", "GET", "https://api.openai.com/v1/models", Map.of(), null, 5000, 65536)
        ));
    }

    @Test
    void returnsEmptyWhenAllNodesFailAndFallbackEnabled() {
        StubWespApiEgressService service = new StubWespApiEgressService(
                new ServiceRouteConfig(true, List.of("edge-1"), SelectionStrategy.FAILOVER, true),
                Map.of("edge-1", wespNode("edge-1", "https://edge1.example.com")),
                request -> simpleResponse(request, 503, "{}")
        );

        Optional<EgressHttpResponse> result = service.tryExecute(
                TargetService.AI,
                new EgressHttpRequest("ai", "GET", "https://api.openai.com/v1/models", Map.of(), null, 5000, 65536)
        );
        assertTrue(result.isEmpty());
    }

    @Test
    void mergesCaseInsensitiveDuplicateHeadersWhenBuildingJdkHeaders() {
        Map<String, List<String>> raw = new LinkedHashMap<>();
        raw.put("Vary", List.of("Origin"));
        raw.put("vary", List.of("Accept-Encoding"));

        HttpHeaders headers = WespApiEgressService.toJdkHeaders(raw);
        assertEquals(List.of("Origin", "Accept-Encoding"), headers.allValues("Vary"));
    }

    private static EdgeNode wespNode(String nodeId, String apiUrl) {
        EdgeNode node = new EdgeNode();
        node.nodeId = nodeId;
        node.name = nodeId;
        node.connectionType = EdgeConnectionType.WESP;
        node.isEnabled = true;
        node.apiUrl = apiUrl;
        return node;
    }

    private static HttpResponse<String> jsonOkResponse(HttpRequest request, int upstreamStatus, String body, String nodeId) throws Exception {
        String json = MAPPER.writeValueAsString(Map.of(
                "status", upstreamStatus,
                "headers", Map.of("Content-Type", List.of("text/plain")),
                "body", Base64.getEncoder().encodeToString(body.getBytes(StandardCharsets.UTF_8)),
                "egress_node_id", nodeId,
                "duration_ms", 12
        ));
        return simpleResponse(request, 200, json);
    }

    private static HttpResponse<String> simpleResponse(HttpRequest request, int status, String body) {
        return new HttpResponse<>() {
            @Override public int statusCode() { return status; }
            @Override public HttpRequest request() { return request; }
            @Override public Optional<HttpResponse<String>> previousResponse() { return Optional.empty(); }
            @Override public HttpHeaders headers() { return HttpHeaders.of(Map.of(), (k, v) -> true); }
            @Override public String body() { return body; }
            @Override public Optional<SSLSession> sslSession() { return Optional.empty(); }
            @Override public URI uri() { return request.uri(); }
            @Override public HttpClient.Version version() { return HttpClient.Version.HTTP_1_1; }
        };
    }

    @FunctionalInterface
    interface HttpExchangeStub {
        HttpResponse<String> handle(HttpRequest request) throws Exception;
    }

    private static final class StubWespApiEgressService extends WespApiEgressService {
        private final ServiceRouteConfig route;
        private final Map<String, EdgeNode> nodes;
        private final HttpExchangeStub stub;

        private StubWespApiEgressService(ServiceRouteConfig route,
                                         Map<String, EdgeNode> nodes,
                                         HttpExchangeStub stub) {
            this.route = route;
            this.nodes = nodes;
            this.stub = stub;
            this.mapper = MAPPER;
            this.nodeRoleService = new NodeRoleService() {
                @Override public boolean isPrimaryNode() { return true; }
                @Override public String getNodeId() { return "primary-1"; }
            };
            this.wespSyncService = new WespSyncService() {
                @Override public boolean isEnabled() { return true; }
                @Override public String bootstrapAuthToken() { return "test-wesp-shared-secret-token-123456"; }
            };
        }

        @Override
        public ServiceRouteConfig getRoute(TargetService service) {
            return route;
        }

        @Override
        protected EdgeNode findNodeById(String nodeId) {
            return nodes.get(nodeId);
        }

        @Override
        protected HttpResponse<String> sendHttp(HttpRequest request) throws Exception {
            return stub.handle(request);
        }
    }
}
