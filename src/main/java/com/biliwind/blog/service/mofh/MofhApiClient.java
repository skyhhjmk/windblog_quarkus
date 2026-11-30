package com.biliwind.blog.service.mofh;

import com.biliwind.blog.service.edge.WespApiEgressExecutor;
import com.biliwind.blog.service.edge.WespApiEgressService;
import com.biliwind.blog.service.mofh.MofhSettingsService.MofhSettings;
import com.biliwind.blog.service.security.ExternalHttpEndpointPolicy;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import org.apache.hc.client5.http.classic.methods.HttpGet;
import org.apache.hc.client5.http.classic.methods.HttpPost;
import org.apache.hc.client5.http.classic.methods.HttpUriRequestBase;
import org.apache.hc.client5.http.config.ConnectionConfig;
import org.apache.hc.client5.http.config.RequestConfig;
import org.apache.hc.client5.http.entity.UrlEncodedFormEntity;
import org.apache.hc.client5.http.impl.classic.CloseableHttpClient;
import org.apache.hc.client5.http.impl.classic.HttpClients;
import org.apache.hc.client5.http.impl.io.PoolingHttpClientConnectionManager;
import org.apache.hc.client5.http.impl.io.PoolingHttpClientConnectionManagerBuilder;
import org.apache.hc.core5.http.ClassicHttpResponse;
import org.apache.hc.core5.http.NameValuePair;
import org.apache.hc.core5.http.message.BasicNameValuePair;
import org.apache.hc.core5.util.Timeout;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;
import org.xml.sax.InputSource;

import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.StringReader;
import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * MyOwnFreeHost (MOFH) WHM XML/JSON API 客户端。
 */
@ApplicationScoped
public class MofhApiClient {

    private static final int MAX_RESPONSE_BYTES = 1024 * 1024;
    private static final Pattern VP_USERNAME_FALLBACK = Pattern.compile("<vpusername>\\s*([^<\\s]+)\\s*</vpusername>", Pattern.CASE_INSENSITIVE);
    private static final ObjectMapper DEFAULT_MAPPER = new ObjectMapper();

    @Inject
    ObjectMapper objectMapper;

    @Inject
    WespApiEgressService wespApiEgressService;

    private ObjectMapper mapper() {
        return objectMapper != null ? objectMapper : DEFAULT_MAPPER;
    }

    public CheckAvailableResult checkAvailable(MofhSettings config, String domain) {
        String url = buildApiUrl(config, "/xml-api/checkavailable.php")
                + "?api_user=" + encode(config.apiUsername())
                + "&api_key=" + encode(config.apiPassword())
                + "&domain=" + encode(domain);
        String body = executeGet(url, config);
        return parseCheckAvailableResponse(body);
    }

    public CreateAccountResult createAccount(MofhSettings config,
                                             String username,
                                             String password,
                                             String contactEmail,
                                             String domain,
                                             String plan) {
        String url = buildApiUrl(config, "/xml-api/createacct.php");
        List<NameValuePair> params = List.of(
                new BasicNameValuePair("username", username),
                new BasicNameValuePair("password", password),
                new BasicNameValuePair("contactemail", contactEmail),
                new BasicNameValuePair("domain", domain),
                new BasicNameValuePair("plan", plan)
        );
        String body = executePost(url, config, params);
        return parseCreateAccountResponse(body, mapper());
    }

    public ActionResult changePassword(MofhSettings config, String mofhUsername, String newPassword) {
        String url = buildApiUrl(config, "/xml-api/passwd.php");
        List<NameValuePair> params = List.of(
                new BasicNameValuePair("user", mofhUsername),
                new BasicNameValuePair("pass", newPassword),
                new BasicNameValuePair("enabledigest", "0")
        );
        String body = executePost(url, config, params);
        return parseActionResponse(body, mapper());
    }

    public ActionResult suspendAccount(MofhSettings config, String mofhUsername, String reason, boolean linked) {
        String url = buildApiUrl(config, "/xml-api/suspendacct.php");
        List<NameValuePair> params = new ArrayList<>();
        params.add(new BasicNameValuePair("user", mofhUsername));
        params.add(new BasicNameValuePair("reason", reason == null ? "" : reason));
        params.add(new BasicNameValuePair("linked", linked ? "1" : "0"));
        String body = executePost(url, config, params);
        return parseActionResponse(body, mapper());
    }

    public ActionResult unsuspendAccount(MofhSettings config, String mofhUsername) {
        String url = buildApiUrl(config, "/xml-api/unsuspendacct.php");
        List<NameValuePair> params = List.of(
                new BasicNameValuePair("user", mofhUsername)
        );
        String body = executePost(url, config, params);
        return parseActionResponse(body, mapper());
    }

    public UserDomainsResult getUserDomains(MofhSettings config, String vpUsername) {
        String url = buildApiUrl(config, "/xml-api/getuserdomains.php")
                + "?api_user=" + encode(config.apiUsername())
                + "&api_key=" + encode(config.apiPassword())
                + "&username=" + encode(vpUsername);
        String body = executeGet(url, config);
        return parseUserDomainsResponse(body, mapper());
    }

    public String getDomainUser(MofhSettings config, String domain) {
        String url = buildApiUrl(config, "/xml-api/getdomainuser.php")
                + "?api_user=" + encode(config.apiUsername())
                + "&api_key=" + encode(config.apiPassword())
                + "&domain=" + encode(domain);
        return executeGet(url, config);
    }

    static CheckAvailableResult parseCheckAvailableResponse(String rawBody) {
        String trimmed = rawBody == null ? "" : rawBody.trim();
        if ("1".equals(trimmed)) {
            return new CheckAvailableResult(true, true, "域名可用", trimmed);
        }
        if ("0".equals(trimmed)) {
            return new CheckAvailableResult(true, false, "域名已被占用或不可用", trimmed);
        }
        if (trimmed.isEmpty()) {
            return new CheckAvailableResult(false, false, "MOFH 返回空响应", trimmed);
        }
        return new CheckAvailableResult(false, false, trimmed, trimmed);
    }

    static CreateAccountResult parseCreateAccountResponse(String rawBody, ObjectMapper mapper) {
        String trimmed = rawBody == null ? "" : rawBody.trim();
        if (trimmed.isEmpty()) {
            return new CreateAccountResult(false, null, "MOFH 返回空响应", trimmed);
        }
        if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
            return parseCreateAccountJson(trimmed, mapper);
        }
        if (trimmed.startsWith("<")) {
            return parseCreateAccountXml(trimmed);
        }
        return new CreateAccountResult(false, extractVpUsernameFallback(trimmed), trimmed, trimmed);
    }

    static ActionResult parseActionResponse(String rawBody, ObjectMapper mapper) {
        String trimmed = rawBody == null ? "" : rawBody.trim();
        if (trimmed.isEmpty()) {
            return new ActionResult(false, "MOFH 返回空响应", trimmed);
        }
        if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
            JsonNode root = readJson(trimmed, mapper);
            if (root != null) {
                JsonNode target = firstResultNode(root);
                if (target != null) {
                    int status = target.path("status").asInt(0);
                    String msg = target.path("statusmsg").asText(target.path("rawout").asText(""));
                    if (status == 1) {
                        return new ActionResult(true, msg.isBlank() ? "操作成功" : msg.trim(), trimmed);
                    }
                    return new ActionResult(false, msg.isBlank() ? "操作失败" : msg.trim(), trimmed);
                }
            }
        }
        if (trimmed.startsWith("<")) {
            Document doc = parseSecureXml(trimmed);
            if (doc != null) {
                String statusText = firstTagText(doc, "status");
                String statusMsg = firstTagText(doc, "statusmsg");
                boolean ok = "1".equals(statusText);
                String message = statusMsg != null && !statusMsg.isBlank()
                        ? statusMsg.trim()
                        : (ok ? "操作成功" : "MOFH 接口返回失败");
                return new ActionResult(ok, message, trimmed);
            }
        }
        return new ActionResult(false, trimmed, trimmed);
    }

    static UserDomainsResult parseUserDomainsResponse(String rawBody, ObjectMapper mapper) {
        String trimmed = rawBody == null ? "" : rawBody.trim();
        if (trimmed.isEmpty() || "null".equalsIgnoreCase(trimmed)) {
            return new UserDomainsResult(true, List.of(), "暂无绑定域名", trimmed);
        }
        if (trimmed.startsWith("[")) {
            JsonNode root = readJson(trimmed, mapper);
            if (root != null && root.isArray()) {
                List<DomainEntry> entries = new ArrayList<>();
                for (JsonNode item : root) {
                    if (item.isArray() && item.size() >= 2) {
                        String status = item.get(0).asText("");
                        String domain = item.get(1).asText("");
                        if (!domain.isBlank()) {
                            entries.add(new DomainEntry(domain.trim().toLowerCase(Locale.ROOT), status.trim()));
                        }
                    } else if (item.isObject()) {
                        String domain = item.path("domain").asText("");
                        String status = item.path("status").asText("ACTIVE");
                        if (!domain.isBlank()) {
                            entries.add(new DomainEntry(domain.trim().toLowerCase(Locale.ROOT), status.trim()));
                        }
                    } else if (item.isTextual() && !item.asText("").isBlank()) {
                        entries.add(new DomainEntry(item.asText("").trim().toLowerCase(Locale.ROOT), "ACTIVE"));
                    }
                }
                return new UserDomainsResult(true, List.copyOf(entries), "同步成功", trimmed);
            }
        }
        return new UserDomainsResult(false, List.of(), trimmed, trimmed);
    }

    private static CreateAccountResult parseCreateAccountJson(String trimmed, ObjectMapper mapper) {
        JsonNode root = readJson(trimmed, mapper);
        if (root == null) {
            return new CreateAccountResult(false, extractVpUsernameFallback(trimmed), "无法解析 MOFH JSON 响应", trimmed);
        }
        JsonNode target = firstResultNode(root);
        if (target == null) {
            return new CreateAccountResult(false, extractVpUsernameFallback(trimmed), "MOFH JSON 响应缺少 result 字段", trimmed);
        }
        int status = target.path("status").asInt(0);
        String msg = target.path("statusmsg").asText("");
        String vpUsername = target.path("options").path("vpusername").asText("");
        if (vpUsername.isBlank()) {
            vpUsername = extractVpUsernameFallback(trimmed);
        }
        return new CreateAccountResult(status == 1, emptyToNull(vpUsername),
                msg.isBlank() ? (status == 1 ? "账号创建请求已受理" : "账号创建失败") : msg.trim(), trimmed);
    }

    private static CreateAccountResult parseCreateAccountXml(String trimmed) {
        Document doc = parseSecureXml(trimmed);
        if (doc == null) {
            return new CreateAccountResult(false, extractVpUsernameFallback(trimmed), "无法解析 MOFH XML 响应", trimmed);
        }
        String statusText = firstTagText(doc, "status");
        String statusMsg = firstTagText(doc, "statusmsg");
        String vpUsername = firstTagText(doc, "vpusername");
        if (vpUsername == null || vpUsername.isBlank()) {
            vpUsername = extractVpUsernameFallback(trimmed);
        }
        boolean ok = "1".equals(statusText);
        String message = statusMsg != null && !statusMsg.isBlank()
                ? statusMsg.trim()
                : (ok ? "账号创建请求已受理" : "账号创建失败");
        return new CreateAccountResult(ok, emptyToNull(vpUsername), message, trimmed);
    }

    private static JsonNode firstResultNode(JsonNode root) {
        JsonNode result = root.path("result");
        if (result.isArray() && !result.isEmpty()) {
            return result.get(0);
        }
        if (result.isObject()) {
            return result;
        }
        if (root.isObject() && root.has("status")) {
            return root;
        }
        return null;
    }

    private static JsonNode readJson(String trimmed, ObjectMapper mapper) {
        try {
            return mapper.readTree(trimmed);
        } catch (Exception ignored) {
            return null;
        }
    }

    private static Document parseSecureXml(String xml) {
        try {
            DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
            factory.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
            factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
            factory.setFeature("http://xml.org/sax/features/external-general-entities", false);
            factory.setFeature("http://xml.org/sax/features/external-parameter-entities", false);
            factory.setFeature("http://apache.org/xml/features/nonvalidating/load-external-dtd", false);
            factory.setXIncludeAware(false);
            factory.setExpandEntityReferences(false);
            var builder = factory.newDocumentBuilder();
            return builder.parse(new InputSource(new StringReader(xml)));
        } catch (Exception ignored) {
            return null;
        }
    }

    private static String firstTagText(Document doc, String tagName) {
        NodeList list = doc.getElementsByTagName(tagName);
        if (list == null || list.getLength() == 0) {
            return null;
        }
        var node = list.item(0);
        if (node instanceof Element el) {
            return el.getTextContent();
        }
        return node.getTextContent();
    }

    private static String extractVpUsernameFallback(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        Matcher matcher = VP_USERNAME_FALLBACK.matcher(raw);
        if (matcher.find()) {
            return matcher.group(1).trim();
        }
        return null;
    }

    private static String emptyToNull(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }

    private String executeGet(String url, MofhSettings config) {
        URI uri = validateSyntaxOnly(url);
        if (wespApiEgressService != null
                && wespApiEgressService.isRouteEnabled(WespApiEgressService.TargetService.MOFH)) {
            java.util.Map<String, List<String>> headers = buildAuthHeaders(config, false);
            var egressResp = wespApiEgressService.tryExecute(
                    WespApiEgressService.TargetService.MOFH,
                    new WespApiEgressExecutor.EgressHttpRequest(
                            WespApiEgressService.TargetService.MOFH.key(),
                            "GET",
                            uri.toString(),
                            headers,
                            new byte[0],
                            30_000,
                            MAX_RESPONSE_BYTES
                    )
            );
            if (egressResp.isPresent()) {
                return new String(egressResp.get().body(), StandardCharsets.UTF_8);
            }
        }
        ExternalHttpEndpointPolicy.requirePublicAddresses(uri.getHost());
        HttpGet request = new HttpGet(uri);
        return executeRequest(uri, request, config);
    }

    private String executePost(String url, MofhSettings config, List<NameValuePair> params) {
        URI uri = validateSyntaxOnly(url);
        UrlEncodedFormEntity entity = new UrlEncodedFormEntity(params, StandardCharsets.UTF_8);
        if (wespApiEgressService != null
                && wespApiEgressService.isRouteEnabled(WespApiEgressService.TargetService.MOFH)) {
            byte[] bodyBytes = readEntityBytes(entity);
            java.util.Map<String, List<String>> headers = buildAuthHeaders(config, true);
            var egressResp = wespApiEgressService.tryExecute(
                    WespApiEgressService.TargetService.MOFH,
                    new WespApiEgressExecutor.EgressHttpRequest(
                            WespApiEgressService.TargetService.MOFH.key(),
                            "POST",
                            uri.toString(),
                            headers,
                            bodyBytes,
                            30_000,
                            MAX_RESPONSE_BYTES
                    )
            );
            if (egressResp.isPresent()) {
                return new String(egressResp.get().body(), StandardCharsets.UTF_8);
            }
        }
        ExternalHttpEndpointPolicy.requirePublicAddresses(uri.getHost());
        HttpPost request = new HttpPost(uri);
        request.setEntity(entity);
        return executeRequest(uri, request, config);
    }

    private URI validateSyntaxOnly(String url) {
        URI uri = URI.create(url);
        ExternalHttpEndpointPolicy.validateHttpUri(uri, "MOFH API 地址");
        return uri;
    }

    private static java.util.Map<String, List<String>> buildAuthHeaders(MofhSettings config, boolean formPost) {
        String credentials = config.apiUsername() + ":" + config.apiPassword();
        String encodedAuth = Base64.getEncoder().encodeToString(credentials.getBytes(StandardCharsets.UTF_8));
        java.util.Map<String, List<String>> headers = new java.util.LinkedHashMap<>();
        headers.put("Authorization", List.of("Basic " + encodedAuth));
        headers.put("User-Agent", List.of("WindBlog-MOFH-Client/1.0"));
        if (formPost) {
            headers.put("Content-Type", List.of("application/x-www-form-urlencoded; charset=UTF-8"));
        }
        return headers;
    }

    private static byte[] readEntityBytes(UrlEncodedFormEntity entity) {
        try (ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            entity.writeTo(out);
            return out.toByteArray();
        } catch (IOException e) {
            throw new IllegalStateException("编码 MOFH 表单请求体失败", e);
        }
    }

    private String executeRequest(URI uri, HttpUriRequestBase request, MofhSettings config) {
        String credentials = config.apiUsername() + ":" + config.apiPassword();
        String encodedAuth = Base64.getEncoder().encodeToString(credentials.getBytes(StandardCharsets.UTF_8));
        request.setHeader("Authorization", "Basic " + encodedAuth);
        request.setHeader("User-Agent", "WindBlog-MOFH-Client/1.0");

        PoolingHttpClientConnectionManager connectionManager = PoolingHttpClientConnectionManagerBuilder.create()
                .setDefaultConnectionConfig(ConnectionConfig.custom()
                        .setConnectTimeout(Timeout.ofSeconds(10))
                        .build())
                .build();
        RequestConfig requestConfig = RequestConfig.custom()
                .setResponseTimeout(Timeout.ofSeconds(30))
                .setRedirectsEnabled(false)
                .build();

        try (CloseableHttpClient client = HttpClients.custom()
                .setConnectionManager(connectionManager)
                .setDefaultRequestConfig(requestConfig)
                .disableRedirectHandling()
                .build()) {
            return client.execute(request, response -> readBody(response));
        } catch (IOException e) {
            throw new IllegalStateException("MOFH API 请求失败：" + e.getMessage(), e);
        } finally {
            connectionManager.close();
        }
    }

    private String readBody(ClassicHttpResponse response) throws IOException {
        if (response.getEntity() == null) {
            return "";
        }
        try (InputStream in = response.getEntity().getContent();
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            int total = 0;
            int read;
            while ((read = in.read(buffer)) != -1) {
                total += read;
                if (total > MAX_RESPONSE_BYTES) {
                    throw new IOException("MOFH API 响应体过大");
                }
                out.write(buffer, 0, read);
            }
            return out.toString(StandardCharsets.UTF_8);
        }
    }

    private static String buildApiUrl(MofhSettings config, String path) {
        String base = config.apiBaseUrl();
        while (base.endsWith("/")) {
            base = base.substring(0, base.length() - 1);
        }
        return base + path;
    }

    private static String encode(String value) {
        return URLEncoder.encode(value == null ? "" : value, StandardCharsets.UTF_8);
    }

    public record CheckAvailableResult(boolean success, boolean available, String message, String raw) {
    }

    public record CreateAccountResult(boolean success, String vpUsername, String message, String raw) {
    }

    public record ActionResult(boolean success, String message, String raw) {
    }

    public record DomainEntry(String domain, String status) {
    }

    public record UserDomainsResult(boolean success, List<DomainEntry> domains, String message, String raw) {
    }
}
