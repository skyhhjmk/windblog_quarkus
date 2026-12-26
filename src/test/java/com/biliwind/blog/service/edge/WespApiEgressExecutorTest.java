package com.biliwind.blog.service.edge;

import com.biliwind.blog.service.edge.WespApiEgressExecutor.EgressHttpRequest;
import com.biliwind.blog.service.edge.WespApiEgressExecutor.EgressHttpResponse;
import com.biliwind.blog.service.edge.WespApiEgressExecutor.EgressPolicyException;
import com.sun.net.httpserver.HttpServer;
import org.apache.hc.core5.http.Header;
import org.apache.hc.core5.http.message.BasicHeader;
import org.junit.jupiter.api.Test;

import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class WespApiEgressExecutorTest {

    @Test
    void rejectsWhenDisabled() {
        WespApiEgressExecutor executor = new WespApiEgressExecutor();
        executor.enabled = false;
        EgressPolicyException ex = assertThrows(EgressPolicyException.class, () ->
                executor.execute(new EgressHttpRequest("ai", "GET", "https://api.example.com/v1", Map.of(), null, 5000, 1024)));
        assertEquals(503, ex.statusCode);
        assertEquals("EGRESS_DISABLED", ex.code);
    }

    @Test
    void rejectsPrivateAndLoopbackTargetsByDefault() {
        WespApiEgressExecutor executor = new WespApiEgressExecutor();
        executor.allowPrivateTargets = false;
        EgressPolicyException ex = assertThrows(EgressPolicyException.class, () ->
                executor.execute(new EgressHttpRequest("ai", "GET", "http://127.0.0.1:8080/test", Map.of(), null, 5000, 1024)));
        assertEquals(400, ex.statusCode);
        assertEquals("EGRESS_TARGET_FORBIDDEN", ex.code);
    }

    @Test
    void rejectsSyncInternalPathAndEgressLoopHeader() {
        WespApiEgressExecutor executor = new WespApiEgressExecutor();
        executor.allowPrivateTargets = true;

        EgressPolicyException syncEx = assertThrows(EgressPolicyException.class, () ->
                executor.execute(new EgressHttpRequest("ai", "POST", "http://127.0.0.1:8080/sync/v1/egress/http", Map.of(), null, 5000, 1024)));
        assertEquals("EGRESS_TARGET_FORBIDDEN", syncEx.code);

        EgressPolicyException loopEx = assertThrows(EgressPolicyException.class, () ->
                executor.execute(new EgressHttpRequest("ai", "GET", "http://127.0.0.1:8080/api/test",
                        Map.of("X-WESP-Egress-Hop", List.of("1")), null, 5000, 1024)));
        assertEquals("EGRESS_LOOP_DETECTED", loopEx.code);
    }

    @Test
    void rejectsOversizedRequestBody() {
        WespApiEgressExecutor executor = new WespApiEgressExecutor();
        executor.maxRequestBytes = 10;
        EgressPolicyException ex = assertThrows(EgressPolicyException.class, () ->
                executor.execute(new EgressHttpRequest("ai", "POST", "https://api.example.com/v1",
                        Map.of(), "0123456789abcdef".getBytes(StandardCharsets.UTF_8), 5000, 4096)));
        assertEquals(413, ex.statusCode);
        assertEquals("EGRESS_BODY_TOO_LARGE", ex.code);
    }

    @Test
    void executesLocalHttpServerAndStripsHopByHopHeaders() throws Exception {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/chat", exchange -> {
            String hop = exchange.getRequestHeaders().getFirst("X-WESP-Egress-Hop");
            String custom = exchange.getRequestHeaders().getFirst("X-Custom");
            byte[] reqBody = exchange.getRequestBody().readAllBytes();
            String resp = "method=" + exchange.getRequestMethod()
                    + ";hop=" + hop
                    + ";custom=" + custom
                    + ";body=" + new String(reqBody, StandardCharsets.UTF_8);
            byte[] respBytes = resp.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("X-Upstream", "ok");
            exchange.getResponseHeaders().add("Connection", "close");
            exchange.sendResponseHeaders(201, respBytes.length);
            try (OutputStream out = exchange.getResponseBody()) {
                out.write(respBytes);
            }
        });
        server.start();
        try {
            WespApiEgressExecutor executor = new WespApiEgressExecutor();
            executor.allowPrivateTargets = true;
            executor.nodeRoleService = new NodeRoleService() {
                @Override
                public String getNodeId() {
                    return "edge-sg-1";
                }
            };
            String url = "http://127.0.0.1:" + server.getAddress().getPort() + "/v1/chat?foo=bar";
            EgressHttpResponse response = executor.execute(new EgressHttpRequest(
                    "ai",
                    "POST",
                    url,
                    Map.of("X-Custom", List.of("hello"), "Host", List.of("spoofed.local")),
                    "ping".getBytes(StandardCharsets.UTF_8),
                    5000,
                    65536
            ));
            assertEquals(201, response.status());
            assertEquals("edge-sg-1", response.egressNodeId());
            assertEquals("method=POST;hop=1;custom=hello;body=ping",
                    new String(response.body(), StandardCharsets.UTF_8));
            assertTrue(response.headers().keySet().stream().anyMatch(k -> k.equalsIgnoreCase("X-Upstream")));
            assertTrue(response.headers().keySet().stream().noneMatch(k -> k.equalsIgnoreCase("Connection")));
            assertTrue(response.headers().keySet().stream().noneMatch(k -> k.equalsIgnoreCase("Transfer-Encoding")));
        } finally {
            server.stop(0);
        }
    }

    @Test
    void rejectsOversizedResponseBody() throws Exception {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/big", exchange -> {
            byte[] respBytes = new byte[4096];
            exchange.sendResponseHeaders(200, respBytes.length);
            try (OutputStream out = exchange.getResponseBody()) {
                out.write(respBytes);
            }
        });
        server.start();
        try {
            WespApiEgressExecutor executor = new WespApiEgressExecutor();
            executor.allowPrivateTargets = true;
            String url = "http://127.0.0.1:" + server.getAddress().getPort() + "/big";
            EgressPolicyException ex = assertThrows(EgressPolicyException.class, () ->
                    executor.execute(new EgressHttpRequest("ai", "GET", url, Map.of(), null, 5000, 1024)));
            assertEquals(502, ex.statusCode);
            assertEquals("EGRESS_RESPONSE_TOO_LARGE", ex.code);
        } finally {
            server.stop(0);
        }
    }

    @Test
    void mergesCaseInsensitiveDuplicateResponseHeadersAndStripsHopByHop() {
        WespApiEgressExecutor executor = new WespApiEgressExecutor();
        Map<String, List<String>> headers = executor.collectResponseHeaders(new Header[]{
                new BasicHeader("Vary", "Origin"),
                new BasicHeader("vary", "Accept-Encoding"),
                new BasicHeader("Connection", "keep-alive")
        });

        assertEquals(1, headers.size());
        assertEquals(List.of("Origin", "Accept-Encoding"), headers.get("Vary"));
        assertFalse(headers.containsKey("vary"));
        assertFalse(headers.containsKey("Connection"));
    }
}
