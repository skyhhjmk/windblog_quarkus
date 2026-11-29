package com.biliwind.blog.service.mofh;

import com.biliwind.blog.common.exception.BadRequestException;
import com.biliwind.blog.common.exception.ConflictException;
import com.biliwind.blog.model.BlogRegion;
import com.biliwind.blog.model.MofhAccount;
import com.biliwind.blog.model.MofhEvent;
import com.biliwind.blog.model.User;
import com.biliwind.blog.repository.MofhAccountRepository;
import com.biliwind.blog.repository.MofhEventRepository;
import com.biliwind.blog.service.mofh.MofhApiClient.ActionResult;
import com.biliwind.blog.service.mofh.MofhApiClient.CheckAvailableResult;
import com.biliwind.blog.service.mofh.MofhApiClient.CreateAccountResult;
import com.biliwind.blog.service.mofh.MofhApiClient.DomainEntry;
import com.biliwind.blog.service.mofh.MofhApiClient.UserDomainsResult;
import com.biliwind.blog.service.mofh.MofhSettingsService.MofhSettings;
import com.biliwind.blog.service.storage.StorageConfigProtector;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import jakarta.transaction.Transactional;
import jakarta.ws.rs.ForbiddenException;
import jakarta.ws.rs.NotFoundException;
import jakarta.ws.rs.ServiceUnavailableException;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * MyOwnFreeHost (MOFH) 免费主机核心业务服务。
 * 前台注册、域名检查与账号管理严格限制仅对非 CN 区域开放。
 */
@ApplicationScoped
public class MofhHostingService {

    private static final String USERNAME_FIRST_CHARS = "abcdefghjkmnpqrstuvwxyz";
    private static final String USERNAME_CHARS = "abcdefghjkmnpqrstuvwxyz23456789";
    private static final Pattern HOSTNAME_LABEL = Pattern.compile("^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$");
    private static final Pattern IPV4_PATTERN = Pattern.compile("^\\d{1,3}(?:\\.\\d{1,3}){3}$");
    private static final Pattern MOFH_PASSWORD_PATTERN = Pattern.compile("^[A-Za-z0-9]{8,15}$");
    private static final SecureRandom SECURE_RANDOM = new SecureRandom();
    private static final ObjectMapper DEFAULT_MAPPER = new ObjectMapper();

    @Inject
    MofhSettingsService settingsService;

    @Inject
    MofhApiClient apiClient;

    @Inject
    MofhAccountRepository accountRepository;

    @Inject
    MofhEventRepository eventRepository;

    @Inject
    StorageConfigProtector configProtector;

    @Inject
    ObjectMapper objectMapper;

    private ObjectMapper mapper() {
        return objectMapper != null ? objectMapper : DEFAULT_MAPPER;
    }

    public void requireNonCnRegion(BlogRegion region) {
        if (!settingsService.isAvailableInRegion(region)) {
            throw new ForbiddenException("该免费主机服务仅对非 CN 区域开放");
        }
    }

    public MofhSettings requireEnabledAndConfigured(BlogRegion region) {
        requireNonCnRegion(region);
        MofhSettings settings = settingsService.current();
        if (!settings.enabled()) {
            throw new ServiceUnavailableException("免费主机服务尚未启用");
        }
        if (!settings.isConfigured()) {
            throw new ServiceUnavailableException("免费主机服务尚未完成 API 配置");
        }
        return settings;
    }

    public CheckAvailableResult checkDomainAvailability(BlogRegion region, String rawDomain) {
        MofhSettings settings = requireEnabledAndConfigured(region);
        String domain = validateAndNormalizeDomain(rawDomain, settings);
        return apiClient.checkAvailable(settings, domain);
    }

    public List<AccountView> listUserAccounts(BlogRegion region, Long userId) {
        requireNonCnRegion(region);
        List<MofhAccount> accounts = accountRepository.findByUserId(userId);
        List<AccountView> views = new ArrayList<>(accounts.size());
        for (MofhAccount account : accounts) {
            views.add(toView(account));
        }
        return views;
    }

    public List<MofhEvent> listAccountEvents(BlogRegion region, Long userId, Long accountId, int limit) {
        requireNonCnRegion(region);
        MofhAccount account = requireOwnedAccount(accountId, userId);
        return eventRepository.findRecentByAccountId(account.id, limit);
    }

    @Transactional
    public AccountView createAccount(BlogRegion region,
                                     Long userId,
                                     String rawDomain,
                                     String password,
                                     String label,
                                     String requestedEmail) {
        MofhSettings settings = requireEnabledAndConfigured(region);
        User user = User.findById(userId);
        if (user == null || user.status == 0) {
            throw new ForbiddenException("当前用户不可用");
        }
        if (settings.requireVerifiedEmail() && user.emailVerifiedAt == null) {
            throw new BadRequestException("请先在个人中心完成邮箱验证后再注册免费主机");
        }

        long activeCount = accountRepository.countActiveByUserId(userId);
        if (activeCount >= settings.maxAccountsPerUser()) {
            throw new ConflictException("已达到单用户最大主机数量限制（" + settings.maxAccountsPerUser() + " 个）");
        }

        String domain = validateAndNormalizeDomain(rawDomain, settings);
        validateMofhPassword(password);

        String contactEmail = (requestedEmail != null && !requestedEmail.isBlank())
                ? requestedEmail.trim()
                : user.email;
        if (contactEmail == null || !contactEmail.contains("@") || contactEmail.length() > 255) {
            throw new BadRequestException("联系邮箱格式无效");
        }

        CheckAvailableResult availability = apiClient.checkAvailable(settings, domain);
        if (availability.success() && !availability.available()) {
            throw new ConflictException("域名 " + domain + " 已被占用或不可用");
        }

        String mofhUsername = generateUniqueMofhUsername();
        String plan = settings.defaultPlan();

        CreateAccountResult apiResult = apiClient.createAccount(
                settings, mofhUsername, password, contactEmail, domain, plan);

        if (!apiResult.success()) {
            recordEvent(null, userId, mofhUsername, "CREATE", "FAILED", apiResult.message(),
                    Map.of("domain", domain, "plan", plan));
            throw new BadRequestException("MOFH 创建主机失败：" + apiResult.message());
        }

        MofhAccount account = new MofhAccount();
        account.userId = userId;
        account.mofhUsername = mofhUsername;
        account.vpUsername = apiResult.vpUsername();
        account.label = sanitizeLabel(label, domain);
        account.primaryDomain = domain;
        account.planName = plan;
        account.contactEmail = contactEmail;
        account.status = (apiResult.vpUsername() != null && !apiResult.vpUsername().isBlank())
                ? "ACTIVE"
                : "PENDING";
        account.encryptedPassword = encryptPassword(password);
        account.domainsCache = List.of(Map.of("domain", domain, "status", "PRIMARY"));
        account.domainsSyncedAt = OffsetDateTime.now();
        account.lastApiMessage = apiResult.message();
        accountRepository.persist(account);

        recordEvent(account.id, userId, mofhUsername, "CREATE", account.status, apiResult.message(),
                Map.of("domain", domain, "plan", plan,
                        "vpUsername", account.vpUsername == null ? "" : account.vpUsername));

        return toView(account);
    }

    public CredentialsView revealCredentials(BlogRegion region, Long userId, Long accountId) {
        requireNonCnRegion(region);
        MofhAccount account = requireOwnedAccount(accountId, userId);
        MofhSettings settings = settingsService.current();
        String password = decryptPassword(account.encryptedPassword);
        return new CredentialsView(
                account.id,
                account.mofhUsername,
                account.vpUsername,
                password,
                settings.vpanelUrl(),
                settings.ftpHost(),
                account.sqlServer != null && !account.sqlServer.isBlank()
                        ? account.sqlServer
                        : settings.mysqlHostHint(),
                account.mainDomainIp
        );
    }

    @Transactional
    public AccountView changePassword(BlogRegion region, Long userId, Long accountId, String newPassword) {
        MofhSettings settings = requireEnabledAndConfigured(region);
        MofhAccount account = requireOwnedAccount(accountId, userId);
        if ("SUSPENDED".equals(account.status)) {
            throw new BadRequestException("已暂停的主机无法修改密码，请先恢复激活");
        }
        validateMofhPassword(newPassword);

        ActionResult result = apiClient.changePassword(settings, account.mofhUsername, newPassword);
        if (!result.success()) {
            recordEvent(account.id, userId, account.mofhUsername, "PASSWORD_CHANGE", "FAILED", result.message(), Map.of());
            throw new BadRequestException("修改主机密码失败：" + result.message());
        }

        account.encryptedPassword = encryptPassword(newPassword);
        account.lastApiMessage = result.message();
        accountRepository.persist(account);
        recordEvent(account.id, userId, account.mofhUsername, "PASSWORD_CHANGE", "SUCCESS", result.message(), Map.of());
        return toView(account);
    }

    @Transactional
    public AccountView suspendAccount(BlogRegion region, Long userId, Long accountId, String reason) {
        MofhSettings settings = requireEnabledAndConfigured(region);
        MofhAccount account = requireOwnedAccount(accountId, userId);
        String normalizedReason = (reason == null || reason.isBlank()) ? "User requested suspension" : reason.trim();
        return executeSuspend(settings, account, userId, normalizedReason);
    }

    @Transactional
    public AccountView unsuspendAccount(BlogRegion region, Long userId, Long accountId) {
        MofhSettings settings = requireEnabledAndConfigured(region);
        MofhAccount account = requireOwnedAccount(accountId, userId);
        return executeUnsuspend(settings, account, userId);
    }

    @Transactional
    public AccountView syncUserDomains(BlogRegion region, Long userId, Long accountId) {
        MofhSettings settings = requireEnabledAndConfigured(region);
        MofhAccount account = requireOwnedAccount(accountId, userId);
        return executeSyncDomains(settings, account, userId);
    }

    // ==================== 管理端方法（不受访客区域限制） ====================

    public List<AccountView> adminListAccounts(String keyword, String status, int page, int size) {
        List<MofhAccount> accounts = accountRepository.searchAdmin(keyword, status, page, size);
        List<AccountView> result = new ArrayList<>(accounts.size());
        for (MofhAccount account : accounts) {
            result.add(toView(account));
        }
        return result;
    }

    public long adminCountAccounts(String keyword, String status) {
        return accountRepository.countAdmin(keyword, status);
    }

    public AccountView adminGetAccount(Long accountId) {
        MofhAccount account = accountRepository.findById(accountId);
        if (account == null) {
            throw new NotFoundException("未找到主机账号");
        }
        return toView(account);
    }

    @Transactional
    public AccountView adminSuspend(Long accountId, String reason) {
        MofhSettings settings = requireAdminConfigured();
        MofhAccount account = accountRepository.findById(accountId);
        if (account == null) {
            throw new NotFoundException("未找到主机账号");
        }
        String normalizedReason = (reason == null || reason.isBlank()) ? "Admin suspended" : reason.trim();
        return executeSuspend(settings, account, account.userId, normalizedReason);
    }

    @Transactional
    public AccountView adminUnsuspend(Long accountId) {
        MofhSettings settings = requireAdminConfigured();
        MofhAccount account = accountRepository.findById(accountId);
        if (account == null) {
            throw new NotFoundException("未找到主机账号");
        }
        return executeUnsuspend(settings, account, account.userId);
    }

    @Transactional
    public AccountView adminSyncDomains(Long accountId) {
        MofhSettings settings = requireAdminConfigured();
        MofhAccount account = accountRepository.findById(accountId);
        if (account == null) {
            throw new NotFoundException("未找到主机账号");
        }
        return executeSyncDomains(settings, account, account.userId);
    }

    public CheckAvailableResult adminTestConnection(String testDomain) {
        MofhSettings settings = requireAdminConfigured();
        String domain = (testDomain == null || testDomain.isBlank())
                ? "windblog-connectivity-check.com"
                : testDomain.trim().toLowerCase(Locale.ROOT);
        return apiClient.checkAvailable(settings, domain);
    }

    public List<MofhEvent> adminListEvents(int page, int size) {
        return eventRepository.findRecentAll(page, size);
    }

    // ==================== Webhook 回调处理 ====================

    @Transactional
    public CallbackResult handleCallback(String token, Map<String, String> params) {
        MofhSettings settings = settingsService.current();
        if (!verifyCallbackToken(settings.callbackSecret(), token)) {
            throw new ForbiddenException("MOFH 回调密钥校验失败");
        }
        String username = firstNonBlank(params, "username", "user");
        String vpUsername = firstNonBlank(params, "vpusername", "vp_username", "vpanel_username");
        String rawStatus = firstNonBlank(params, "status", "action", "event");
        String comments = firstNonBlank(params, "comments", "reason", "statusmsg", "message");
        String sqlServer = firstNonBlank(params, "sqlserver", "sql_server", "mysql_server");
        String mainIp = firstNonBlank(params, "maindomainip", "main_domain_ip", "ip");

        MofhAccount account = null;
        if (vpUsername != null) {
            account = accountRepository.findByVpUsername(vpUsername);
        }
        if (account == null && username != null) {
            account = accountRepository.findByMofhUsername(username);
            if (account == null) {
                account = accountRepository.findByVpUsername(username);
            }
        }

        String normalizedStatus = normalizeCallbackStatus(rawStatus, comments);
        if (account != null) {
            if (vpUsername != null && !vpUsername.isBlank()) {
                account.vpUsername = vpUsername;
            }
            if (normalizedStatus != null) {
                account.status = normalizedStatus;
            }
            if (comments != null) {
                account.statusReason = comments;
                account.lastApiMessage = comments;
            }
            if (sqlServer != null) {
                account.sqlServer = sqlServer;
            }
            if (mainIp != null) {
                account.mainDomainIp = mainIp;
            }
            accountRepository.persist(account);
        }

        Map<String, Object> safePayload = new LinkedHashMap<>();
        if (username != null) safePayload.put("username", username);
        if (vpUsername != null) safePayload.put("vpUsername", vpUsername);
        if (rawStatus != null) safePayload.put("rawStatus", rawStatus);
        if (sqlServer != null) safePayload.put("sqlServer", sqlServer);
        if (mainIp != null) safePayload.put("mainDomainIp", mainIp);

        recordEvent(account == null ? null : account.id,
                account == null ? null : account.userId,
                account != null ? account.mofhUsername : (vpUsername != null ? vpUsername : username),
                "CALLBACK",
                normalizedStatus != null ? normalizedStatus : "RECEIVED",
                comments == null ? "MOFH callback received" : comments,
                safePayload);

        return new CallbackResult(true, account != null, normalizedStatus);
    }

    static boolean verifyCallbackToken(String configuredSecret, String providedToken) {
        if (configuredSecret == null || configuredSecret.isBlank()) {
            return false;
        }
        if (providedToken == null || providedToken.isBlank()) {
            return false;
        }
        return MessageDigest.isEqual(
                configuredSecret.trim().getBytes(StandardCharsets.UTF_8),
                providedToken.trim().getBytes(StandardCharsets.UTF_8));
    }

    static String validateAndNormalizeDomain(String rawDomain, MofhSettings settings) {
        if (rawDomain == null || rawDomain.isBlank()) {
            throw new BadRequestException("域名不能为空");
        }
        String domain = rawDomain.trim().toLowerCase(Locale.ROOT);
        while (domain.endsWith(".")) {
            domain = domain.substring(0, domain.length() - 1);
        }
        if (domain.isEmpty() || domain.length() > 253) {
            throw new BadRequestException("域名长度无效");
        }
        if (IPV4_PATTERN.matcher(domain).matches()) {
            throw new BadRequestException("不支持使用 IP 地址作为域名");
        }
        String[] labels = domain.split("\\.", -1);
        if (labels.length < 2) {
            throw new BadRequestException("请输入完整的域名（例如 mysite.example.com）");
        }
        for (String label : labels) {
            if (!HOSTNAME_LABEL.matcher(label).matches()) {
                throw new BadRequestException("域名包含无效字符或格式错误：" + domain);
            }
        }
        String tld = labels[labels.length - 1];
        if (tld.length() < 2 || tld.chars().allMatch(Character::isDigit)) {
            throw new BadRequestException("顶级域名格式无效");
        }

        if (settings != null && settings.allowedSubdomains() != null) {
            for (String allowedRoot : settings.allowedSubdomains()) {
                if (allowedRoot == null || allowedRoot.isBlank()) {
                    continue;
                }
                String suffix = "." + allowedRoot.toLowerCase(Locale.ROOT);
                if (domain.endsWith(suffix)) {
                    String prefix = domain.substring(0, domain.length() - suffix.length());
                    if (prefix.isEmpty() || prefix.contains(".") || !HOSTNAME_LABEL.matcher(prefix).matches()) {
                        throw new BadRequestException("免费二级域名前缀只能包含单级字母、数字或连字符");
                    }
                    return domain;
                }
            }
        }

        if (settings != null && !settings.allowCustomDomain()) {
            throw new BadRequestException("当前仅允许使用平台提供的免费二级域名后缀");
        }
        return domain;
    }

    static void validateMofhPassword(String password) {
        if (password == null || !MOFH_PASSWORD_PATTERN.matcher(password).matches()) {
            throw new BadRequestException("主机密码必须为 8-15 位纯字母或数字（不支持特殊符号）");
        }
    }

    static String normalizeCallbackStatus(String rawStatus, String comments) {
        String combined = ((rawStatus == null ? "" : rawStatus) + " " + (comments == null ? "" : comments))
                .trim().toLowerCase(Locale.ROOT);
        if (combined.isEmpty()) {
            return null;
        }
        if (combined.contains("unsuspend") || combined.contains("reactivat") || combined.equals("active")
                || combined.equals("activated") || combined.equals("1")) {
            return "ACTIVE";
        }
        if (combined.contains("suspend")) {
            return "SUSPENDED";
        }
        if (combined.contains("delete") || combined.contains("terminat") || combined.contains("remov")) {
            return "DELETED";
        }
        if (combined.contains("fail") || combined.contains("error")) {
            return "FAILED";
        }
        if (combined.contains("activ") || combined.contains("creat")) {
            return "ACTIVE";
        }
        return null;
    }

    private AccountView executeSuspend(MofhSettings settings, MofhAccount account, Long actorUserId, String reason) {
        ActionResult result = apiClient.suspendAccount(settings, account.mofhUsername, reason, false);
        if (!result.success()) {
            recordEvent(account.id, actorUserId, account.mofhUsername, "SUSPEND", "FAILED", result.message(), Map.of());
            throw new BadRequestException("暂停主机失败：" + result.message());
        }
        account.status = "SUSPENDED";
        account.statusReason = reason;
        account.lastApiMessage = result.message();
        accountRepository.persist(account);
        recordEvent(account.id, actorUserId, account.mofhUsername, "SUSPEND", "SUSPENDED", result.message(),
                Map.of("reason", reason));
        return toView(account);
    }

    private AccountView executeUnsuspend(MofhSettings settings, MofhAccount account, Long actorUserId) {
        ActionResult result = apiClient.unsuspendAccount(settings, account.mofhUsername);
        if (!result.success()) {
            recordEvent(account.id, actorUserId, account.mofhUsername, "UNSUSPEND", "FAILED", result.message(), Map.of());
            throw new BadRequestException("恢复主机失败：" + result.message());
        }
        account.status = "ACTIVE";
        account.statusReason = null;
        account.lastApiMessage = result.message();
        accountRepository.persist(account);
        recordEvent(account.id, actorUserId, account.mofhUsername, "UNSUSPEND", "ACTIVE", result.message(), Map.of());
        return toView(account);
    }

    private AccountView executeSyncDomains(MofhSettings settings, MofhAccount account, Long actorUserId) {
        if (account.vpUsername == null || account.vpUsername.isBlank()) {
            throw new BadRequestException("当前账号尚未分配 VistaPanel 用户名，暂无法同步域名列表");
        }
        UserDomainsResult result = apiClient.getUserDomains(settings, account.vpUsername);
        if (!result.success()) {
            recordEvent(account.id, actorUserId, account.mofhUsername, "SYNC_DOMAINS", "FAILED", result.message(), Map.of());
            throw new BadRequestException("同步域名失败：" + result.message());
        }
        List<Map<String, Object>> domains = new ArrayList<>();
        for (DomainEntry entry : result.domains()) {
            domains.add(Map.of(
                    "domain", entry.domain(),
                    "status", entry.status().isBlank() ? "ACTIVE" : entry.status()
            ));
        }
        if (domains.isEmpty() && account.primaryDomain != null && !account.primaryDomain.isBlank()) {
            domains.add(Map.of("domain", account.primaryDomain, "status", "PRIMARY"));
        }
        account.domainsCache = domains;
        account.domainsSyncedAt = OffsetDateTime.now();
        account.lastApiMessage = result.message();
        accountRepository.persist(account);
        recordEvent(account.id, actorUserId, account.mofhUsername, "SYNC_DOMAINS", "SUCCESS",
                "已同步 " + domains.size() + " 个域名", Map.of("count", domains.size()));
        return toView(account);
    }

    private MofhSettings requireAdminConfigured() {
        MofhSettings settings = settingsService.current();
        if (!settings.isConfigured()) {
            throw new BadRequestException("MOFH API 尚未完成配置（请检查 api_base_url / api_username / api_password / default_plan）");
        }
        return settings;
    }

    private MofhAccount requireOwnedAccount(Long accountId, Long userId) {
        MofhAccount account = accountRepository.findByIdAndUserId(accountId, userId);
        if (account == null) {
            throw new NotFoundException("未找到对应主机账号");
        }
        return account;
    }

    private String generateUniqueMofhUsername() {
        for (int attempt = 0; attempt < 20; attempt++) {
            StringBuilder sb = new StringBuilder(8);
            sb.append(USERNAME_FIRST_CHARS.charAt(SECURE_RANDOM.nextInt(USERNAME_FIRST_CHARS.length())));
            for (int i = 1; i < 8; i++) {
                sb.append(USERNAME_CHARS.charAt(SECURE_RANDOM.nextInt(USERNAME_CHARS.length())));
            }
            String candidate = sb.toString();
            if (accountRepository.findByMofhUsername(candidate) == null) {
                return candidate;
            }
        }
        throw new IllegalStateException("无法生成唯一的 MOFH 用户名");
    }

    private String encryptPassword(String rawPassword) {
        ObjectNode node = mapper().createObjectNode();
        node.put("password", rawPassword);
        return configProtector.protectForStorage(node.toString());
    }

    private String decryptPassword(String encryptedJson) {
        if (encryptedJson == null || encryptedJson.isBlank()) {
            return "";
        }
        try {
            String revealed = configProtector.revealForRuntime(encryptedJson);
            JsonNode node = mapper().readTree(revealed);
            return node.path("password").asText("");
        } catch (Exception e) {
            throw new IllegalStateException("无法解密主机凭据", e);
        }
    }

    private void recordEvent(Long accountId,
                             Long userId,
                             String mofhUsername,
                             String eventType,
                             String status,
                             String message,
                             Map<String, Object> payload) {
        MofhEvent event = new MofhEvent();
        event.accountId = accountId;
        event.userId = userId;
        event.mofhUsername = mofhUsername;
        event.eventType = eventType;
        event.status = status;
        event.message = message;
        event.payload = payload;
        eventRepository.persist(event);
    }

    private AccountView toView(MofhAccount account) {
        MofhSettings settings = settingsService.current();
        return new AccountView(
                account.id,
                account.userId,
                account.mofhUsername,
                account.vpUsername,
                account.label,
                account.primaryDomain,
                account.planName,
                account.contactEmail,
                account.status,
                account.sqlServer != null && !account.sqlServer.isBlank()
                        ? account.sqlServer
                        : settings.mysqlHostHint(),
                account.mainDomainIp,
                account.domainsCache == null ? List.of() : account.domainsCache,
                account.domainsSyncedAt,
                account.statusReason,
                account.lastApiMessage,
                account.createdAt,
                account.updatedAt
        );
    }

    private static String sanitizeLabel(String label, String fallback) {
        if (label == null || label.isBlank()) {
            return fallback;
        }
        String trimmed = label.trim();
        return trimmed.length() > 100 ? trimmed.substring(0, 100) : trimmed;
    }

    private static String firstNonBlank(Map<String, String> params, String... keys) {
        if (params == null) {
            return null;
        }
        for (String key : keys) {
            String value = params.get(key);
            if (value != null && !value.isBlank()) {
                return value.trim();
            }
        }
        return null;
    }

    public record AccountView(
            Long id,
            Long userId,
            String mofhUsername,
            String vpUsername,
            String label,
            String primaryDomain,
            String planName,
            String contactEmail,
            String status,
            String sqlServer,
            String mainDomainIp,
            List<Map<String, Object>> domains,
            OffsetDateTime domainsSyncedAt,
            String statusReason,
            String lastApiMessage,
            OffsetDateTime createdAt,
            OffsetDateTime updatedAt
    ) {
    }

    public record CredentialsView(
            Long accountId,
            String mofhUsername,
            String vpUsername,
            String password,
            String vpanelUrl,
            String ftpHost,
            String sqlServer,
            String mainDomainIp
    ) {
    }

    public record CallbackResult(boolean accepted, boolean matchedAccount, String status) {
    }
}
