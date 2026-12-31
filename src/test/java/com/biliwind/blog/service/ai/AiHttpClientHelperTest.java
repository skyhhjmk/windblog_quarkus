package com.biliwind.blog.service.ai;

import org.apache.hc.client5.http.async.methods.SimpleHttpRequest;
import org.apache.hc.client5.http.async.methods.SimpleHttpResponse;
import org.apache.hc.core5.http.ContentType;
import org.junit.jupiter.api.Test;

import java.net.URI;
import java.net.InetAddress;
import java.net.http.HttpClient;
import java.net.http.HttpHeaders;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Flow;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class AiHttpClientHelperTest {

    @Test
    void shouldKeepResolvedAiAddressesPinnedPerHost() throws Exception {
        AiPinnedHttpClient.PinnedDnsResolver resolver = new AiPinnedHttpClient.PinnedDnsResolver();
        InetAddress address = InetAddress.getByAddress(
                "example.com", new byte[]{93, (byte) 184, (byte) 216, 34});
        InetAddress otherAddress = InetAddress.getByName("127.0.0.1");

        resolver.pin("example.com", new InetAddress[]{address});
        resolver.pin("other.example", new InetAddress[]{otherAddress});

        assertArrayEquals(new InetAddress[]{address}, resolver.resolve("example.com"));
        assertArrayEquals(new InetAddress[]{otherAddress}, resolver.resolve("other.example"));
    }

    @Test
    void shouldAllowPrivateAiAddressWhenPinning() throws Exception {
        AiPinnedHttpClient.PinnedDnsResolver resolver = new AiPinnedHttpClient.PinnedDnsResolver();
        InetAddress privateAddress = InetAddress.getByName("127.0.0.1");

        resolver.pin("example.com", new InetAddress[]{privateAddress});

        assertArrayEquals(new InetAddress[]{privateAddress}, resolver.resolve("example.com"));
    }

    @Test
    void shouldRejectNonHttpAiRequest() {
        assertThrows(IllegalArgumentException.class, () -> HttpRequest.newBuilder()
                .uri(URI.create("file:///etc/passwd"))
                .GET()
                .build());
    }

    @Test
    void shouldRejectCredentialBearingAiRequests() {
        HttpRequest credentialBearingRequest = HttpRequest.newBuilder()
                .uri(URI.create("https://user:password@example.com/api"))
                .GET()
                .build();
        assertThrows(IllegalArgumentException.class, () -> AiHttpClientHelper.sendAsync(
                HttpClient.newHttpClient(), credentialBearingRequest, HttpResponse.BodyHandlers.ofString()));
    }

    @Test
    void shouldBoundNonStreamingAiResponseBody() {
        HttpResponse.BodySubscriber<String> subscriber = AiHttpClientHelper
                .boundedStringBodyHandler(4).apply(null);
        AtomicBoolean cancelled = new AtomicBoolean();
        subscriber.onSubscribe(new Flow.Subscription() {
            @Override
            public void request(long count) {
            }

            @Override
            public void cancel() {
                cancelled.set(true);
            }
        });
        subscriber.onNext(List.of(ByteBuffer.wrap("12345".getBytes(StandardCharsets.UTF_8))));

        assertThrows(java.util.concurrent.CompletionException.class,
                () -> subscriber.getBody().toCompletableFuture().join());
        assertTrue(cancelled.get());
    }

    @Test
    void shouldDecodeBoundedNonStreamingAiResponseBody() {
        HttpResponse.BodySubscriber<String> subscriber = AiHttpClientHelper
                .boundedStringBodyHandler(4).apply(null);
        subscriber.onSubscribe(new Flow.Subscription() {
            @Override
            public void request(long count) {
            }

            @Override
            public void cancel() {
            }
        });
        subscriber.onNext(List.of(ByteBuffer.wrap("ok".getBytes(StandardCharsets.UTF_8))));
        subscriber.onComplete();

        assertEquals("ok", subscriber.getBody().toCompletableFuture().join());
    }

    @Test
    void shouldRejectStreamingResponseAfterBudgetIsExceeded() {
        AtomicInteger byteCounter = new AtomicInteger(8 * 1024 * 1024);

        assertThrows(IllegalArgumentException.class,
                () -> AiHttpClientHelper.consumeStreamingResponseBudget(byteCounter, "x"));
    }

    @Test
    void shouldProvideDefaultAiTimeoutOfAtLeastFiveMinutes() {
        Duration timeout = AiHttpClientHelper.getAiTimeout();
        assertNotNull(timeout);
        assertTrue(timeout.toSeconds() >= 300, "AI 超时应当至少为 300 秒以防慢请求超时报错");
    }

    @Test
    void shouldPropagateRequestTimeoutToApacheRequestConfig() {
        HttpRequest requestWithTimeout = HttpRequest.newBuilder()
                .uri(URI.create("https://example.com/api"))
                .timeout(Duration.ofSeconds(180))
                .GET()
                .build();
        SimpleHttpRequest apacheRequest = AiPinnedHttpClient.toApacheRequest(requestWithTimeout);
        assertNotNull(apacheRequest.getConfig());
        assertNotNull(apacheRequest.getConfig().getResponseTimeout());
        assertEquals(180_000L, apacheRequest.getConfig().getResponseTimeout().toMilliseconds());
    }

    @Test
    void shouldAttachClientFeatureHeaders() {
        HttpRequest.Builder builder = HttpRequest.newBuilder().uri(URI.create("https://example.com/api"));
        AiHttpClientHelper.attachClientFeatureHeaders(builder, "translate");
        HttpRequest req = builder.GET().build();
        assertEquals("WindBlog-Translate/1.0", req.headers().firstValue("User-Agent").orElse(null));
        assertEquals("WindBlog - Translate", req.headers().firstValue("X-Title").orElse(null));
        assertEquals("translate", req.headers().firstValue("X-Client-Feature").orElse(null));

        builder = HttpRequest.newBuilder().uri(URI.create("https://example.com/api"));
        AiHttpClientHelper.attachClientFeatureHeaders(builder, "summarize");
        req = builder.GET().build();
        assertEquals("WindBlog-Summarize/1.0", req.headers().firstValue("User-Agent").orElse(null));

        builder = HttpRequest.newBuilder().uri(URI.create("https://example.com/api"));
        AiHttpClientHelper.attachClientFeatureHeaders(builder, "moderate");
        req = builder.GET().build();
        assertEquals("WindBlog-Moderate/1.0", req.headers().firstValue("User-Agent").orElse(null));

        builder = HttpRequest.newBuilder().uri(URI.create("https://example.com/api"));
        AiHttpClientHelper.attachClientFeatureHeaders(builder, null);
        req = builder.GET().build();
        assertEquals("WindBlog-General/1.0", req.headers().firstValue("User-Agent").orElse(null));
    }

    @Test
    void shouldMergeCaseInsensitiveDuplicateResponseHeadersInAdaptResponse() {
        HttpRequest request = HttpRequest.newBuilder(URI.create("https://example.com/v1/chat/completions"))
                .GET()
                .build();
        SimpleHttpResponse apacheResponse = SimpleHttpResponse.create(
                200, "{\"ok\":true}".getBytes(StandardCharsets.UTF_8), ContentType.APPLICATION_JSON);
        apacheResponse.addHeader("Vary", "Origin");
        apacheResponse.addHeader("vary", "Accept-Encoding");

        HttpResponse<String> adapted = AiPinnedHttpClient.adaptResponse(
                request, AiHttpClientHelper.boundedStringBodyHandler(), apacheResponse);

        assertEquals(200, adapted.statusCode());
        assertEquals(List.of("Origin", "Accept-Encoding"), adapted.headers().allValues("vary"));
        assertEquals("{\"ok\":true}", adapted.body());
    }

    @Test
    void shouldMergeCaseInsensitiveDuplicateHeadersAndSkipNullOrBlankEntries() {
        Map<String, List<String>> raw = new LinkedHashMap<>();
        raw.put("Vary", List.of("Origin"));
        raw.put("vary", Arrays.asList("Accept-Encoding", null));
        raw.put("  ", List.of("ignored"));
        raw.put(null, List.of("ignored"));
        raw.put("X-Empty", null);

        HttpHeaders headers = AiPinnedHttpClient.toJdkHeaders(raw);

        assertEquals(List.of("Origin", "Accept-Encoding"), headers.allValues("Vary"));
        assertTrue(headers.firstValue("X-Empty").isEmpty());
        assertEquals(1, headers.map().size());
    }

    @Test
    void shouldExtractJsonObjectFromFencedAndProseWrappedResponses() {
        assertEquals("{\"title\":\"ok\"}",
                AiJson.extractJsonObject("```json\n{\"title\":\"ok\"}\n```"));
        assertEquals("{\"title\":\"ok\"}",
                AiJson.extractJsonObject("Here is the result:\n{\"title\":\"ok\"}\nDone."));
        assertEquals("", AiJson.extractJsonObject("   "));
    }

    @Test
    void shouldDecodeProgressiveUtf8StreamLinesAcrossSplitMultiByteCharacters() throws Exception {
        java.util.List<String> lines = new java.util.ArrayList<>();
        AiPinnedHttpClient.ProgressiveLineEntityConsumer consumer =
                new AiPinnedHttpClient.ProgressiveLineEntityConsumer(1024, 256, lines::add);
        consumer.setStatusCode(200);

        byte[] full = "data: {\"content\":\"你好\"}\r\ndata: {\"content\":\"世界\"}".getBytes(StandardCharsets.UTF_8);
        // Split right inside a 3-byte UTF-8 sequence of '你'
        int split = 18;
        consumer.data(ByteBuffer.wrap(full, 0, split), false);
        assertEquals(0, lines.size(), "Incomplete line must not emit before newline");

        consumer.data(ByteBuffer.wrap(full, split, full.length - split), true);
        assertEquals(List.of("data: {\"content\":\"你好\"}", "data: {\"content\":\"世界\"}"), lines);
    }

    @Test
    void shouldCaptureErrorBodyWithoutCallingLineConsumerForHttpErrors() throws Exception {
        java.util.List<String> lines = new java.util.ArrayList<>();
        AiPinnedHttpClient.ProgressiveLineEntityConsumer consumer =
                new AiPinnedHttpClient.ProgressiveLineEntityConsumer(1024, 64, lines::add);
        consumer.setStatusCode(429);

        byte[] err = "{\"error\":\"rate limit\"}".getBytes(StandardCharsets.UTF_8);
        consumer.data(ByteBuffer.wrap(err), true);
        AiPinnedHttpClient.StreamLinesResult result = consumer.generateContent();

        assertEquals(429, result.statusCode());
        assertEquals("{\"error\":\"rate limit\"}", result.errorBody());
        assertTrue(lines.isEmpty());
    }
}
