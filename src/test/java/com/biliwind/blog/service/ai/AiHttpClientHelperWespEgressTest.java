package com.biliwind.blog.service.ai;

import com.biliwind.blog.model.AiProviderConfig;
import com.biliwind.blog.service.edge.WespApiEgressExecutor.EgressHttpRequest;
import com.biliwind.blog.service.edge.WespApiEgressExecutor.EgressHttpResponse;
import com.biliwind.blog.service.edge.WespApiEgressService;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

import java.net.URI;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class AiHttpClientHelperWespEgressTest {

    private static final ObjectMapper MAPPER = new ObjectMapper();

    @AfterEach
    void tearDown() {
        AiHttpClientHelper.setWespApiEgressService(null);
    }

    @Test
    void routesAiRequestsThroughWespEgressForBothBufferedAndStreamingHandlers() throws Exception {
        AtomicReference<EgressHttpRequest> captured = new AtomicReference<>();
        WespApiEgressService stubService = new WespApiEgressService() {
            @Override
            public boolean isRouteEnabled(TargetService service) {
                return service == TargetService.AI;
            }

            @Override
            public Optional<EgressHttpResponse> tryExecute(TargetService service, EgressHttpRequest request) {
                captured.set(request);
                byte[] body = "data: {\"choices\":[{\"delta\":{\"content\":\"hi\"}}]}\n\ndata: [DONE]\n"
                        .getBytes(StandardCharsets.UTF_8);
                return Optional.of(new EgressHttpResponse(200, Map.of("Content-Type", List.of("text/event-stream")), body, "edge-1", 10));
            }
        };
        AiHttpClientHelper.setWespApiEgressService(stubService);

        AiProviderConfig config = new AiProviderConfig();
        config.provider = "OPENAI";
        config.endpoint = "https://unresolvable.openai.invalid/v1";

        AiPinnedHttpClient client = AiHttpClientHelper.getClient(config, MAPPER);
        assertFalse(client.isDirect());

        HttpRequest request = HttpRequest.newBuilder(URI.create("https://unresolvable.openai.invalid/v1/chat/completions"))
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString("{\"model\":\"gpt-4o\"}", StandardCharsets.UTF_8))
                .build();

        HttpResponse<String> buffered = AiHttpClientHelper.sendAsync(
                client, request, AiHttpClientHelper.boundedStringBodyHandler()).join();
        assertEquals(200, buffered.statusCode());
        assertTrue(buffered.body().contains("[DONE]"));
        assertEquals("ai", captured.get().targetService());
        assertEquals("POST", captured.get().method());

        HttpResponse<java.util.stream.Stream<String>> streamed = AiHttpClientHelper.sendAsync(
                client, request, HttpResponse.BodyHandlers.ofLines()).join();
        List<String> lines = streamed.body().toList();
        assertEquals(3, lines.size());
        assertEquals("data: [DONE]", lines.get(2));
    }

    @Test
    void explicitProviderProxyTakesPrecedenceOverWespEgress() {
        WespApiEgressService stubService = new WespApiEgressService() {
            @Override
            public boolean isRouteEnabled(TargetService service) {
                return true;
            }
        };
        AiHttpClientHelper.setWespApiEgressService(stubService);

        AiProviderConfig config = new AiProviderConfig();
        config.provider = "OPENAI";
        config.endpoint = "https://api.openai.com/v1";
        config.config = "{\"proxy_enabled\":true,\"proxy_type\":\"HTTP\",\"proxy_host\":\"127.0.0.1\",\"proxy_port\":7890}";

        AiPinnedHttpClient client = AiHttpClientHelper.getClient(config, MAPPER);
        assertFalse(client.isDirect());
    }

    @Test
    void mergesCaseInsensitiveDuplicateHeadersFromWespEgressResponse() {
        Map<String, List<String>> responseHeaders = new LinkedHashMap<>();
        responseHeaders.put("Vary", List.of("Origin"));
        responseHeaders.put("vary", List.of("Accept-Encoding"));
        responseHeaders.put("Content-Type", List.of("application/json"));
        WespApiEgressService stubService = new WespApiEgressService() {
            @Override
            public boolean isRouteEnabled(TargetService service) {
                return service == TargetService.AI;
            }

            @Override
            public Optional<EgressHttpResponse> tryExecute(TargetService service, EgressHttpRequest request) {
                byte[] body = "{\"ok\":true}".getBytes(StandardCharsets.UTF_8);
                return Optional.of(new EgressHttpResponse(200, responseHeaders, body, "edge-1", 5));
            }
        };
        AiHttpClientHelper.setWespApiEgressService(stubService);

        AiProviderConfig config = new AiProviderConfig();
        config.provider = "OPENAI";
        config.endpoint = "https://unresolvable.openai.invalid/v1";

        AiPinnedHttpClient client = AiHttpClientHelper.getClient(config, MAPPER);
        HttpRequest request = HttpRequest.newBuilder(URI.create("https://unresolvable.openai.invalid/v1/chat/completions"))
                .GET()
                .build();

        HttpResponse<String> response = AiHttpClientHelper.sendAsync(
                client, request, AiHttpClientHelper.boundedStringBodyHandler()).join();
        assertEquals(200, response.statusCode());
        assertEquals(List.of("Origin", "Accept-Encoding"), response.headers().allValues("vary"));
        assertEquals("{\"ok\":true}", response.body());
    }
}
