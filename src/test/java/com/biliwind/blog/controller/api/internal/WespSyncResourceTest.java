package com.biliwind.blog.controller.api.internal;

import com.biliwind.blog.service.edge.WespApiEgressExecutor;
import com.biliwind.blog.service.edge.WespSyncService;
import com.biliwind.blog.service.edge.NodeRoleService;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.io.OutputStream;
import java.lang.reflect.Field;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class WespSyncResourceTest {
    private WespSyncResource resource;
    private WespApiEgressExecutor egressExecutor;

    @BeforeEach
    void setUp() throws Exception {
        resource = new WespSyncResource();
        Field field = WespSyncResource.class.getDeclaredField("sync");
        field.setAccessible(true);
        field.set(resource, new FakeWespSyncService());

        Field mapperField = WespSyncResource.class.getDeclaredField("mapper");
        mapperField.setAccessible(true);
        mapperField.set(resource, new ObjectMapper());

        Field roleField = WespSyncResource.class.getDeclaredField("nodeRoleService");
        roleField.setAccessible(true);
        roleField.set(resource, new NodeRoleService() {
            @Override public String getNodeId() { return "edge-test-1"; }
        });

        egressExecutor = new WespApiEgressExecutor();
        Field execRoleField = WespApiEgressExecutor.class.getDeclaredField("nodeRoleService");
        execRoleField.setAccessible(true);
        execRoleField.set(egressExecutor, new NodeRoleService() {
            @Override public String getNodeId() { return "edge-test-1"; }
        });
        Field egressField = WespSyncResource.class.getDeclaredField("apiEgressExecutor");
        egressField.setAccessible(true);
        egressField.set(resource, egressExecutor);
    }

    @Test
    void rejectsMissingOrInvalidAuthenticationBeforeReadingBatch() {
        ResponseAssertions.assertStatus(401, resource.batch(
                UUID.randomUUID().toString(), "{}", null, "peer", UUID.randomUUID().toString()));
    }

    @Test
    void acceptsAuthenticatedBatchAndPreservesCreatedResponse() {
        String requestId = UUID.randomUUID().toString();
        String batchId = UUID.randomUUID().toString();
        ResponseAssertions.assertStatus(201, resource.batch(batchId, "{}", "Bearer test-token", "peer", requestId));
    }

    @Test
    void rejectsNonUuidRequestId() {
        ResponseAssertions.assertStatus(400, resource.changes("0", "1", "Bearer test-token", "peer", "bad-id"));
    }

    @Test
    void egressHealthRequiresAuthAndReturnsLimitsWhenEnabled() {
        ResponseAssertions.assertStatus(401, resource.egressHealth(null, "peer", UUID.randomUUID().toString()));
        jakarta.ws.rs.core.Response ok = resource.egressHealth("Bearer test-token", "peer", UUID.randomUUID().toString());
        try {
            assertEquals(200, ok.getStatus());
            @SuppressWarnings("unchecked")
            Map<String, Object> entity = (Map<String, Object>) ok.getEntity();
            assertEquals(true, entity.get("enabled"));
            assertEquals("edge-test-1", entity.get("node_id"));
        } finally {
            ok.close();
        }
    }

    @Test
    void egressHttpRequiresBodyHashAndExecutesWhenValid() throws Exception {
        String requestId = UUID.randomUUID().toString();
        ResponseAssertions.assertStatus(400, resource.egressHttp("{}", "Bearer test-token", "peer", requestId));

        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/echo", exchange -> {
            byte[] resp = "hello-egress".getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, resp.length);
            try (OutputStream out = exchange.getResponseBody()) {
                out.write(resp);
            }
        });
        server.start();
        try {
            Field allowPrivate = WespApiEgressExecutor.class.getDeclaredField("allowPrivateTargets");
            allowPrivate.setAccessible(true);
            allowPrivate.set(egressExecutor, true);

            String payload = new ObjectMapper().writeValueAsString(Map.of(
                    "target_service", "ai",
                    "method", "GET",
                    "url", "http://127.0.0.1:" + server.getAddress().getPort() + "/echo"
            ));
            String sha256 = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(payload.getBytes(StandardCharsets.UTF_8)));

            Field headersField = WespSyncResource.class.getDeclaredField("requestHeaders");
            headersField.setAccessible(true);
            jakarta.ws.rs.core.HttpHeaders mockHeaders = (jakarta.ws.rs.core.HttpHeaders) java.lang.reflect.Proxy.newProxyInstance(
                    WespSyncResourceTest.class.getClassLoader(),
                    new Class<?>[]{jakarta.ws.rs.core.HttpHeaders.class},
                    (proxy, method, args) -> "getHeaderString".equals(method.getName()) && args != null
                            && "X-WESP-Body-SHA256".equals(args[0]) ? sha256 : null
            );
            headersField.set(resource, mockHeaders);

            jakarta.ws.rs.core.Response ok = resource.egressHttp(payload, "Bearer test-token", "peer", UUID.randomUUID().toString());
            try {
                assertEquals(200, ok.getStatus());
                com.fasterxml.jackson.databind.JsonNode node = (com.fasterxml.jackson.databind.JsonNode) ok.getEntity();
                assertEquals(200, node.path("status").asInt());
                assertEquals("edge-test-1", node.path("egress_node_id").asText());
                String decoded = new String(Base64.getDecoder().decode(node.path("body").asText()), StandardCharsets.UTF_8);
                assertTrue(decoded.contains("hello-egress"));
            } finally {
                ok.close();
            }
        } finally {
            server.stop(0);
        }
    }

    private static final class ResponseAssertions {
        private static void assertStatus(int expected, jakarta.ws.rs.core.Response response) {
            try {
                assertEquals(expected, response.getStatus());
            } finally {
                response.close();
            }
        }
    }

    private static final class FakeWespSyncService extends WespSyncService {
        @Override public boolean isEnabled() { return true; }
        @Override public boolean isAuthorized(String authorization, String nodeId, String body) {
            return "Bearer test-token".equals(authorization);
        }
        @Override public Map<String, Object> receiveBatch(String expectedBatchId, String body) {
            return Map.of("batch_id", expectedBatchId, "results", List.of(), "status", "RECEIVED");
        }
    }
}
