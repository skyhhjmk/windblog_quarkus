package com.biliwind.blog.service.ai;

import com.biliwind.blog.service.edge.WespApiEgressExecutor;
import com.biliwind.blog.service.edge.WespApiEgressService;
import com.biliwind.blog.service.security.ExternalHttpEndpointPolicy;
import org.apache.hc.client5.http.DnsResolver;
import org.apache.hc.client5.http.async.methods.SimpleHttpRequest;
import org.apache.hc.client5.http.async.methods.SimpleHttpResponse;
import org.apache.hc.client5.http.async.methods.SimpleRequestProducer;
import org.apache.hc.client5.http.impl.async.CloseableHttpAsyncClient;
import org.apache.hc.client5.http.impl.async.HttpAsyncClients;
import org.apache.hc.client5.http.impl.nio.PoolingAsyncClientConnectionManagerBuilder;
import org.apache.hc.client5.http.config.ConnectionConfig;
import org.apache.hc.client5.http.config.RequestConfig;
import org.apache.hc.core5.concurrent.FutureCallback;
import org.apache.hc.core5.http.ContentType;
import org.apache.hc.core5.http.Header;
import org.apache.hc.core5.http.HttpResponse;
import org.apache.hc.core5.http.nio.entity.AbstractBinAsyncEntityConsumer;
import org.apache.hc.core5.http.nio.support.AbstractAsyncResponseConsumer;
import org.apache.hc.core5.util.Timeout;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.Authenticator;
import java.net.CookieHandler;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ProxySelector;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpHeaders;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse.BodyHandler;
import java.net.http.HttpResponse.BodySubscriber;
import java.net.http.HttpResponse.ResponseInfo;
import java.net.http.HttpResponse.BodyHandlers;
import java.net.http.HttpClient.Version;
import javax.net.ssl.SSLSession;
import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.charset.CharsetDecoder;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.TreeMap;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Flow;
import java.util.concurrent.Future;
import java.util.concurrent.Executor;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;

/**
 * Keeps the JDK HttpClient contract used by AI providers while pinning direct
 * connections to the addresses resolved immediately before the request.
 */
final class AiPinnedHttpClient {

    record StreamLinesResult(int statusCode, String errorBody) {}

    private static final int MAX_REQUEST_BODY_BYTES = 16 * 1024 * 1024;
    private static final int MAX_RESPONSE_BODY_BYTES = 8 * 1024 * 1024;
    private static final int MAX_ERROR_BODY_BYTES = 64 * 1024;

    private final HttpClient jdkClient;
    private final CloseableHttpAsyncClient apacheClient;
    private final PinnedDnsResolver dnsResolver;
    private final WespApiEgressService wespEgressService;
    private final WespApiEgressService.TargetService wespTargetService;

    private AiPinnedHttpClient(HttpClient jdkClient,
                               CloseableHttpAsyncClient apacheClient,
                               PinnedDnsResolver dnsResolver,
                               WespApiEgressService wespEgressService,
                               WespApiEgressService.TargetService wespTargetService) {
        this.jdkClient = jdkClient;
        this.apacheClient = apacheClient;
        this.dnsResolver = dnsResolver;
        this.wespEgressService = wespEgressService;
        this.wespTargetService = wespTargetService;
    }

    static AiPinnedHttpClient direct() {
        PinnedDnsResolver resolver = new PinnedDnsResolver();
        long responseTimeoutMillis = AiHttpClientHelper.getAiTimeout().toMillis();
        CloseableHttpAsyncClient client = HttpAsyncClients.custom()
                .setConnectionManager(PoolingAsyncClientConnectionManagerBuilder.create()
                        .setDnsResolver(resolver)
                        .setDefaultConnectionConfig(ConnectionConfig.custom()
                                .setConnectTimeout(Timeout.ofSeconds(60))
                                .build())
                        .build())
                .setDefaultRequestConfig(RequestConfig.custom()
                        .setResponseTimeout(Timeout.ofMilliseconds(responseTimeoutMillis))
                        .build())
                .disableRedirectHandling()
                .disableAutomaticRetries()
                .build();
        client.start();
        return new AiPinnedHttpClient(null, client, resolver, null, null);
    }

    static AiPinnedHttpClient jdk(HttpClient client) {
        return new AiPinnedHttpClient(client, null, null, null, null);
    }

    static AiPinnedHttpClient wespEgress(WespApiEgressService service,
                                         WespApiEgressService.TargetService targetService) {
        return new AiPinnedHttpClient(null, null, null, service, targetService);
    }

    boolean isDirect() {
        return apacheClient != null;
    }

    <T> CompletableFuture<java.net.http.HttpResponse<T>> sendAsync(
            HttpRequest request, BodyHandler<T> bodyHandler) {
        if (jdkClient != null) {
            return jdkClient.sendAsync(request, bodyHandler);
        }
        if (wespEgressService != null) {
            return sendViaWespEgress(request, bodyHandler);
        }

        try {
            URI uri = ExternalHttpEndpointPolicy.validateHttpUri(request.uri(), "AI endpoint");
            InetAddress[] addresses = ExternalHttpEndpointPolicy.resolveAddresses(uri.getHost());
            dnsResolver.pin(uri.getHost(), addresses);
            SimpleHttpRequest apacheRequest = toApacheRequest(request);
            CompletableFuture<java.net.http.HttpResponse<T>> result = new CompletableFuture<>();
            Future<SimpleHttpResponse> requestFuture = apacheClient.execute(
                    SimpleRequestProducer.create(apacheRequest),
                    new LimitedResponseConsumer(MAX_RESPONSE_BODY_BYTES),
                    new FutureCallback<>() {
                        @Override
                        public void completed(SimpleHttpResponse response) {
                            try {
                                result.complete(adaptResponse(request, bodyHandler, response));
                            } catch (RuntimeException exception) {
                                result.completeExceptionally(exception);
                            }
                        }

                        @Override
                        public void failed(Exception exception) {
                            result.completeExceptionally(exception);
                        }

                        @Override
                        public void cancelled() {
                            result.cancel(false);
                        }
                    });
            result.whenComplete((value, error) -> {
                if (result.isCancelled()) {
                    requestFuture.cancel(true);
                }
            });
            return result;
        } catch (Exception exception) {
            return CompletableFuture.failedFuture(exception);
        }
    }

    CompletableFuture<StreamLinesResult> sendStreamLines(
            HttpRequest request, Consumer<String> onLine) {
        Consumer<String> lineSink = onLine == null ? ignored -> {} : onLine;
        if (jdkClient != null) {
            try {
                AiHttpClientHelper.validateRequest(request);
            } catch (Exception exception) {
                return CompletableFuture.failedFuture(exception);
            }
            return jdkClient.sendAsync(request, BodyHandlers.ofLines())
                    .thenApplyAsync(response -> consumeLineStream(response, lineSink));
        }
        if (wespEgressService != null) {
            return sendViaWespEgress(request, BodyHandlers.ofLines())
                    .thenApplyAsync(response -> consumeLineStream(response, lineSink));
        }

        try {
            URI uri = ExternalHttpEndpointPolicy.validateHttpUri(request.uri(), "AI endpoint");
            InetAddress[] addresses = ExternalHttpEndpointPolicy.resolveAddresses(uri.getHost());
            dnsResolver.pin(uri.getHost(), addresses);
            SimpleHttpRequest apacheRequest = toApacheRequest(request);
            CompletableFuture<StreamLinesResult> result = new CompletableFuture<>();
            Future<StreamLinesResult> requestFuture = apacheClient.execute(
                    SimpleRequestProducer.create(apacheRequest),
                    new ProgressiveLineResponseConsumer(MAX_RESPONSE_BODY_BYTES, MAX_ERROR_BODY_BYTES, lineSink),
                    new FutureCallback<>() {
                        @Override
                        public void completed(StreamLinesResult streamResult) {
                            result.complete(streamResult);
                        }

                        @Override
                        public void failed(Exception exception) {
                            result.completeExceptionally(exception);
                        }

                        @Override
                        public void cancelled() {
                            result.cancel(false);
                        }
                    });
            result.whenComplete((value, error) -> {
                if (result.isCancelled()) {
                    requestFuture.cancel(true);
                }
            });
            return result;
        } catch (Exception exception) {
            return CompletableFuture.failedFuture(exception);
        }
    }

    private static StreamLinesResult consumeLineStream(
            java.net.http.HttpResponse<java.util.stream.Stream<String>> response,
            Consumer<String> onLine) {
        int statusCode = response.statusCode();
        AtomicInteger responseBytes = new AtomicInteger();
        if (statusCode >= 400) {
            StringBuilder errorBuilder = new StringBuilder();
            try (java.util.stream.Stream<String> lines = response.body()) {
                lines.forEach(line -> {
                    AiHttpClientHelper.consumeStreamingResponseBudget(responseBytes, line);
                    if (errorBuilder.length() < MAX_ERROR_BODY_BYTES) {
                        int remaining = MAX_ERROR_BODY_BYTES - errorBuilder.length();
                        if (line.length() <= remaining) {
                            errorBuilder.append(line).append('\n');
                        } else {
                            errorBuilder.append(line, 0, remaining);
                        }
                    }
                });
            }
            return new StreamLinesResult(statusCode, errorBuilder.toString().trim());
        }
        try (java.util.stream.Stream<String> lines = response.body()) {
            lines.forEach(line -> {
                AiHttpClientHelper.consumeStreamingResponseBudget(responseBytes, line);
                onLine.accept(line);
            });
        }
        return new StreamLinesResult(statusCode, "");
    }

    static SimpleHttpRequest toApacheRequest(HttpRequest request) {
        SimpleHttpRequest apacheRequest = SimpleHttpRequest.create(request.method(), request.uri());
        if (request.timeout().isPresent()) {
            apacheRequest.setConfig(RequestConfig.custom()
                    .setResponseTimeout(Timeout.ofMilliseconds(request.timeout().get().toMillis()))
                    .build());
        }
        for (Map.Entry<String, List<String>> entry : request.headers().map().entrySet()) {
            if ("host".equalsIgnoreCase(entry.getKey())
                    || "content-length".equalsIgnoreCase(entry.getKey())
                    || "transfer-encoding".equalsIgnoreCase(entry.getKey())) {
                continue;
            }
            for (String value : entry.getValue()) {
                apacheRequest.addHeader(entry.getKey(), value);
            }
        }
        Optional<HttpRequest.BodyPublisher> bodyPublisher = request.bodyPublisher();
        if (bodyPublisher.isPresent()) {
            byte[] body = collectBody(bodyPublisher.get());
            ContentType contentType = contentType(request.headers().firstValue("Content-Type").orElse(null));
            apacheRequest.setBody(body, contentType);
        }
        return apacheRequest;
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
                if (remaining > MAX_REQUEST_BODY_BYTES - output.size()) {
                    subscription.cancel();
                    body.completeExceptionally(new IllegalArgumentException("AI 请求体超过限制"));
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

    private static ContentType contentType(String value) {
        if (value == null || value.isBlank()) {
            return ContentType.APPLICATION_OCTET_STREAM;
        }
        try {
            return ContentType.parse(value);
        } catch (RuntimeException exception) {
            return ContentType.APPLICATION_OCTET_STREAM;
        }
    }

    private <T> CompletableFuture<java.net.http.HttpResponse<T>> sendViaWespEgress(
            HttpRequest request, BodyHandler<T> bodyHandler) {
        int timeoutMs = request.timeout()
                .map(d -> (int) Math.min(Integer.MAX_VALUE, d.toMillis()))
                .orElse((int) Math.min(Integer.MAX_VALUE, AiHttpClientHelper.getAiTimeout().toMillis()));
        return CompletableFuture.supplyAsync(() -> {
            URI uri = ExternalHttpEndpointPolicy.validateHttpUri(request.uri(), "AI endpoint");
            byte[] body = request.bodyPublisher().map(AiPinnedHttpClient::collectBody).orElse(new byte[0]);
            WespApiEgressExecutor.EgressHttpRequest egressRequest = new WespApiEgressExecutor.EgressHttpRequest(
                    wespTargetService.key(),
                    request.method(),
                    uri.toString(),
                    request.headers().map(),
                    body,
                    timeoutMs,
                    MAX_RESPONSE_BODY_BYTES
            );
            Optional<WespApiEgressExecutor.EgressHttpResponse> egressResponse =
                    wespEgressService.tryExecute(wespTargetService, egressRequest);
            if (egressResponse.isEmpty()) {
                return AiHttpClientHelper.getDefaultClient().sendAsync(request, bodyHandler).join();
            }
            return adaptEgressResponse(request, bodyHandler, egressResponse.get());
        });
    }

    private static <T> java.net.http.HttpResponse<T> adaptEgressResponse(
            HttpRequest request,
            BodyHandler<T> bodyHandler,
            WespApiEgressExecutor.EgressHttpResponse response) {
        HttpHeaders httpHeaders = toJdkHeaders(response.headers());
        ResponseInfo info = new ResponseInfo() {
            @Override
            public int statusCode() {
                return response.status();
            }

            @Override
            public HttpHeaders headers() {
                return httpHeaders;
            }

            @Override
            public Version version() {
                return Version.HTTP_1_1;
            }
        };
        BodySubscriber<T> subscriber = bodyHandler.apply(info);
        subscriber.onSubscribe(new SingleBufferSubscription());
        byte[] body = response.body();
        if (body != null && body.length > 0) {
            subscriber.onNext(List.of(ByteBuffer.wrap(body)));
        }
        subscriber.onComplete();
        T value = subscriber.getBody().toCompletableFuture().join();
        return new JdkEgressHttpResponse<>(request, response.status(), httpHeaders, value);
    }

    private static final class JdkEgressHttpResponse<T> implements java.net.http.HttpResponse<T> {
        private final HttpRequest request;
        private final int status;
        private final HttpHeaders headers;
        private final T body;

        private JdkEgressHttpResponse(HttpRequest request, int status, HttpHeaders headers, T body) {
            this.request = request;
            this.status = status;
            this.headers = headers;
            this.body = body;
        }

        @Override
        public int statusCode() {
            return status;
        }

        @Override
        public HttpRequest request() {
            return request;
        }

        @Override
        public Optional<java.net.http.HttpResponse<T>> previousResponse() {
            return Optional.empty();
        }

        @Override
        public HttpHeaders headers() {
            return headers;
        }

        @Override
        public T body() {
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
        public Version version() {
            return Version.HTTP_1_1;
        }
    }

    static <T> java.net.http.HttpResponse<T> adaptResponse(
            HttpRequest request, BodyHandler<T> bodyHandler, SimpleHttpResponse response) {
        HttpHeaders httpHeaders = toJdkHeaders(response.getHeaders());
        ResponseInfo info = new ResponseInfo() {
            @Override
            public int statusCode() {
                return response.getCode();
            }

            @Override
            public HttpHeaders headers() {
                return httpHeaders;
            }

            @Override
            public Version version() {
                return Version.HTTP_1_1;
            }
        };
        BodySubscriber<T> subscriber = bodyHandler.apply(info);
        subscriber.onSubscribe(new SingleBufferSubscription());
        byte[] body = response.getBodyBytes();
        if (body != null && body.length > 0) {
            subscriber.onNext(List.of(ByteBuffer.wrap(body)));
        }
        subscriber.onComplete();
        T value = subscriber.getBody().toCompletableFuture().join();
        return new JdkHttpResponse<>(request, response, httpHeaders, value);
    }

    static HttpHeaders toJdkHeaders(Header[] headers) {
        Map<String, List<String>> normalized = new TreeMap<>(String.CASE_INSENSITIVE_ORDER);
        if (headers != null) {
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
                normalized.computeIfAbsent(trimmedName, ignored -> new ArrayList<>()).add(value);
            }
        }
        return HttpHeaders.of(normalized, (name, value) -> true);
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

    private static final class SingleBufferSubscription implements Flow.Subscription {
        @Override
        public void request(long count) {
        }

        @Override
        public void cancel() {
        }
    }

    private static final class JdkHttpResponse<T> implements java.net.http.HttpResponse<T> {
        private final HttpRequest request;
        private final SimpleHttpResponse response;
        private final HttpHeaders headers;
        private final T body;

        private JdkHttpResponse(HttpRequest request, SimpleHttpResponse response,
                                HttpHeaders headers, T body) {
            this.request = request;
            this.response = response;
            this.headers = headers;
            this.body = body;
        }

        @Override
        public int statusCode() {
            return response.getCode();
        }

        @Override
        public HttpRequest request() {
            return request;
        }

        @Override
        public Optional<java.net.http.HttpResponse<T>> previousResponse() {
            return Optional.empty();
        }

        @Override
        public HttpHeaders headers() {
            return headers;
        }

        @Override
        public T body() {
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
        public Version version() {
            return Version.HTTP_1_1;
        }
    }

    private static final class LimitedResponseConsumer
            extends AbstractAsyncResponseConsumer<SimpleHttpResponse, byte[]> {
        private LimitedResponseConsumer(int maxBytes) {
            super(new LimitedEntityConsumer(maxBytes));
        }

        @Override
        protected SimpleHttpResponse buildResult(HttpResponse response, byte[] body,
                                                  ContentType contentType) {
            SimpleHttpResponse result = SimpleHttpResponse.copy(response);
            result.setBody(body == null ? new byte[0] : body,
                    contentType == null ? ContentType.APPLICATION_OCTET_STREAM : contentType);
            return result;
        }

        @Override
        public void informationResponse(HttpResponse response,
                                         org.apache.hc.core5.http.protocol.HttpContext context) {
        }
    }

    private static final class LimitedEntityConsumer
            extends AbstractBinAsyncEntityConsumer<byte[]> {
        private final int maxBytes;
        private final ByteArrayOutputStream output = new ByteArrayOutputStream();

        private LimitedEntityConsumer(int maxBytes) {
            this.maxBytes = maxBytes;
        }

        @Override
        protected void streamStart(ContentType contentType) {
        }

        @Override
        protected void data(ByteBuffer source, boolean endOfStream) throws IOException {
            if (source.remaining() > maxBytes - output.size()) {
                throw new IOException("AI 响应内容超过限制");
            }
            byte[] bytes = new byte[source.remaining()];
            source.get(bytes);
            output.write(bytes);
        }

        @Override
        protected byte[] generateContent() {
            return output.toByteArray();
        }

        @Override
        protected int capacityIncrement() {
            return 8192;
        }

        @Override
        public void releaseResources() {
            output.reset();
        }
    }

    static final class ProgressiveLineResponseConsumer
            implements org.apache.hc.core5.http.nio.AsyncResponseConsumer<StreamLinesResult> {
        private final ProgressiveLineEntityConsumer entityConsumer;
        private int statusCode = 200;

        ProgressiveLineResponseConsumer(int maxBytes, int maxErrorBytes, Consumer<String> onLine) {
            this.entityConsumer = new ProgressiveLineEntityConsumer(maxBytes, maxErrorBytes, onLine);
        }

        @Override
        public void consumeResponse(
                HttpResponse response,
                org.apache.hc.core5.http.EntityDetails entityDetails,
                org.apache.hc.core5.http.protocol.HttpContext context,
                FutureCallback<StreamLinesResult> resultCallback)
                throws org.apache.hc.core5.http.HttpException, IOException {
            this.statusCode = response.getCode();
            this.entityConsumer.setStatusCode(this.statusCode);
            if (entityDetails == null) {
                if (resultCallback != null) {
                    resultCallback.completed(new StreamLinesResult(this.statusCode, ""));
                }
                return;
            }
            this.entityConsumer.streamStart(entityDetails, resultCallback);
        }

        @Override
        public void informationResponse(
                HttpResponse response,
                org.apache.hc.core5.http.protocol.HttpContext context) {
        }

        @Override
        public void failed(Exception cause) {
            entityConsumer.failed(cause);
        }

        @Override
        public void updateCapacity(org.apache.hc.core5.http.nio.CapacityChannel capacityChannel)
                throws IOException {
            entityConsumer.updateCapacity(capacityChannel);
        }

        @Override
        public void consume(ByteBuffer src) throws IOException {
            entityConsumer.consume(src);
        }

        @Override
        public void streamEnd(List<? extends Header> trailers)
                throws org.apache.hc.core5.http.HttpException, IOException {
            entityConsumer.streamEnd(trailers);
        }

        @Override
        public void releaseResources() {
            entityConsumer.releaseResources();
        }
    }

    static final class ProgressiveLineEntityConsumer
            extends AbstractBinAsyncEntityConsumer<StreamLinesResult> {
        private final int maxBytes;
        private final int maxErrorBytes;
        private final Consumer<String> onLine;
        private final CharsetDecoder decoder = StandardCharsets.UTF_8.newDecoder()
                .onMalformedInput(CodingErrorAction.REPLACE)
                .onUnmappableCharacter(CodingErrorAction.REPLACE);
        private final CharBuffer charBuffer = CharBuffer.allocate(4096);
        private final StringBuilder lineBuffer = new StringBuilder();
        private final ByteArrayOutputStream errorBuffer = new ByteArrayOutputStream();
        private int receivedBytes;
        private int statusCode = 200;

        ProgressiveLineEntityConsumer(int maxBytes, int maxErrorBytes, Consumer<String> onLine) {
            this.maxBytes = maxBytes;
            this.maxErrorBytes = maxErrorBytes;
            this.onLine = onLine == null ? ignored -> {} : onLine;
        }

        void setStatusCode(int statusCode) {
            this.statusCode = statusCode;
        }

        @Override
        protected void streamStart(ContentType contentType) {
        }

        @Override
        protected void data(ByteBuffer source, boolean endOfStream) throws IOException {
            int remaining = source.remaining();
            if (remaining > maxBytes - receivedBytes) {
                throw new IOException("AI 流响应内容超过限制");
            }
            receivedBytes += remaining;

            if (statusCode >= 400) {
                int space = maxErrorBytes - errorBuffer.size();
                if (space > 0 && remaining > 0) {
                    int toCopy = Math.min(space, remaining);
                    byte[] bytes = new byte[toCopy];
                    source.get(bytes);
                    errorBuffer.write(bytes);
                }
                source.position(source.limit());
                return;
            }

            while (source.hasRemaining() || endOfStream) {
                charBuffer.clear();
                var coderResult = decoder.decode(source, charBuffer, endOfStream);
                charBuffer.flip();
                drainDecodedChars(charBuffer);
                if (coderResult.isUnderflow()) {
                    break;
                }
                if (coderResult.isOverflow()) {
                    continue;
                }
                coderResult.throwException();
            }

            if (endOfStream) {
                while (true) {
                    charBuffer.clear();
                    var flushResult = decoder.flush(charBuffer);
                    charBuffer.flip();
                    drainDecodedChars(charBuffer);
                    if (flushResult.isUnderflow()) {
                        break;
                    }
                    if (flushResult.isOverflow()) {
                        continue;
                    }
                    flushResult.throwException();
                }
                if (!lineBuffer.isEmpty()) {
                    emitLine();
                }
            }
        }

        private void drainDecodedChars(CharBuffer chars) {
            while (chars.hasRemaining()) {
                char c = chars.get();
                if (c == '\n') {
                    emitLine();
                } else {
                    lineBuffer.append(c);
                }
            }
        }

        private void emitLine() {
            int len = lineBuffer.length();
            if (len > 0 && lineBuffer.charAt(len - 1) == '\r') {
                lineBuffer.setLength(len - 1);
            }
            String line = lineBuffer.toString();
            lineBuffer.setLength(0);
            onLine.accept(line);
        }

        @Override
        protected StreamLinesResult generateContent() {
            String errorBody = statusCode >= 400
                    ? errorBuffer.toString(StandardCharsets.UTF_8).trim()
                    : "";
            return new StreamLinesResult(statusCode, errorBody);
        }

        @Override
        protected int capacityIncrement() {
            return 8192;
        }

        @Override
        public void releaseResources() {
            lineBuffer.setLength(0);
            errorBuffer.reset();
            decoder.reset();
        }
    }

    static final class PinnedDnsResolver implements DnsResolver {
        private final ConcurrentHashMap<String, InetAddress[]> pinnedAddresses = new ConcurrentHashMap<>();

        void pin(String host, InetAddress[] addresses) {
            pinnedAddresses.put(host.toLowerCase(), addresses.clone());
        }

        @Override
        public InetAddress[] resolve(String host) {
            InetAddress[] addresses = pinnedAddresses.get(host.toLowerCase());
            if (addresses == null) {
                addresses = ExternalHttpEndpointPolicy.resolveAddresses(host);
                pinnedAddresses.put(host.toLowerCase(), addresses.clone());
            }
            return addresses.clone();
        }

        @Override
        public String resolveCanonicalHostname(String host) {
            return host;
        }
    }
}
