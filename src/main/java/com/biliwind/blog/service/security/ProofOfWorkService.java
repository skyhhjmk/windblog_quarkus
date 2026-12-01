package com.biliwind.blog.service.security;

import com.biliwind.blog.service.settings.SettingKey;
import com.biliwind.blog.service.settings.SettingsReader;
import com.biliwind.captcha.NewCenturyCaptcha;
import com.biliwind.captcha.pow.PowCaptchaProvider;
import com.biliwind.captcha.pow.PowConfig;
import com.biliwind.captcha.spi.CaptchaChallenge;
import com.biliwind.captcha.spi.CaptchaIssueRequest;
import com.biliwind.captcha.spi.CaptchaVerifyRequest;
import com.biliwind.captcha.spi.CaptchaVerifyResult;
import io.quarkus.qute.RawString;
import io.quarkus.qute.TemplateExtension;
import io.quarkus.redis.datasource.RedisDataSource;
import io.quarkus.redis.datasource.value.SetArgs;
import io.quarkus.runtime.annotations.RegisterForReflection;
import io.vertx.ext.web.RoutingContext;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import jakarta.ws.rs.BadRequestException;
import jakarta.ws.rs.ServiceUnavailableException;
import org.eclipse.microprofile.config.inject.ConfigProperty;
import org.jboss.logging.Logger;

import java.lang.management.ManagementFactory;
import java.lang.management.MemoryUsage;
import java.lang.management.OperatingSystemMXBean;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.Locale;
import java.util.Optional;
import java.util.function.Supplier;

/**
 * Standalone, stateless Proof-of-Work (PoW) service shared across registration,
 * login, comments, reactions, and other public write endpoints.
 * <p>
 * Challenges are HMAC-SHA256 signed tokens carrying version, optional scope,
 * issue timestamp, TTL, and difficulty. Verification is stateless except for a
 * single-use Redis marker per solved challenge.
 * <p>
 * Difficulty scales dynamically when:
 * <ul>
 *     <li>The same IP floods endpoints, registration, login, or comments</li>
 *     <li>A suspected same actor (via header/session fingerprint or automated UA) bursts across requests</li>
 *     <li>System CPU / load average / JVM heap pressure is elevated</li>
 * </ul>
 */
@ApplicationScoped
public class ProofOfWorkService {

    private static final Logger LOG = Logger.getLogger(ProofOfWorkService.class);

    public static final String USED_KEY_PREFIX = "windblog:pow-used:";
    public static final String VERSION_V1 = "v1";
    public static final String VERSION_V2 = "v2";
    public static final int MIN_DIFFICULTY = 12;
    public static final int MAX_DIFFICULTY = 24;
    public static final int DEFAULT_DIFFICULTY = 16;
    public static final int MIN_TTL_SECONDS = 60;
    public static final int MAX_TTL_SECONDS = 1800;
    public static final int DEFAULT_TTL_SECONDS = 300;
    public static final long MAX_CLOCK_SKEW_SECONDS = 30;
    private static final String DERIVATION_DOMAIN = "windblog/comment-captcha/v1";
    private static final int STALE_UPGRADE_TOLERANCE = 4;

    private static final Duration GLOBAL_BURST_WINDOW = Duration.ofMinutes(5);
    private static final Duration FAILURE_WINDOW = Duration.ofMinutes(15);

    @Inject
    SettingsReader settings;

    @Inject
    RedisDataSource redis;

    @Inject
    SecurityRateLimitService rateLimitService;

    @Inject
    ClientIpResolver clientIpResolver;

    @ConfigProperty(name = "windblog.pow.secret")
    Optional<String> powSecret;

    @ConfigProperty(name = "windblog.comment-captcha.secret")
    Optional<String> legacyCaptchaSecret;

    @ConfigProperty(name = "security.event-hash-secret", defaultValue = "windblog-dev-event-hash-secret")
    String eventHashSecret;

    private volatile NewCenturyCaptcha captchaEngine;
    private Supplier<SystemLoadSnapshot> loadProbe = ProofOfWorkService::readSystemLoad;

    /** 获取当前接入的新世纪验证码（New Century Captcha）可插拔引擎实例。 */
    public NewCenturyCaptcha captchaEngine() {
        NewCenturyCaptcha existing = captchaEngine;
        if (existing != null) {
            return existing;
        }
        synchronized (this) {
            if (captchaEngine != null) {
                return captchaEngine;
            }
            String secret = resolveSecret();
            PowConfig config = PowConfig.builder(secret)
                    .derivationDomain(DERIVATION_DOMAIN)
                    .difficultyBounds(MIN_DIFFICULTY, MAX_DIFFICULTY, DEFAULT_DIFFICULTY)
                    .ttlBounds(MIN_TTL_SECONDS, MAX_TTL_SECONDS, DEFAULT_TTL_SECONDS)
                    .maxClockSkewSeconds(MAX_CLOCK_SKEW_SECONDS)
                    .build();
            PowCaptchaProvider powProvider = new PowCaptchaProvider(config, this::markUsedOnce);
            captchaEngine = NewCenturyCaptcha.builder()
                    .register(powProvider)
                    .defaultProvider(PowCaptchaProvider.PROVIDER_ID)
                    .build();
            return captchaEngine;
        }
    }

    public Challenge issue() {
        return issue(Instant.now().getEpochSecond(), ttlSeconds(), DEFAULT_DIFFICULTY);
    }

    public Challenge issue(int difficulty) {
        int boundedDifficulty = clampDifficulty(difficulty);
        return issue(Instant.now().getEpochSecond(), ttlSeconds(), boundedDifficulty);
    }

    public Challenge issue(PowScene scene, int difficulty) {
        int boundedDifficulty = clampDifficulty(difficulty);
        return issue(scene, Instant.now().getEpochSecond(), ttlSeconds(), boundedDifficulty);
    }

    public Challenge issueForRequest(PowScene scene, RoutingContext context) {
        PowScene effectiveScene = scene == null ? PowScene.GENERAL : scene;
        return issueForRequest(effectiveScene, effectiveScene.defaultBaseDifficulty(), context);
    }

    public Challenge issueForRequest(PowScene scene, int baseDifficulty, RoutingContext context) {
        PowScene effectiveScene = scene == null ? PowScene.GENERAL : scene;
        ActorContext actor = resolveActor(context);
        int difficulty = computeDifficulty(effectiveScene, baseDifficulty, actor, true);
        return issue(effectiveScene, Instant.now().getEpochSecond(), ttlSeconds(), difficulty);
    }

    public Challenge issue(long issuedAtEpochSeconds, int ttlSeconds, int difficulty) {
        CaptchaChallenge issued = captchaEngine().issue(
                CaptchaIssueRequest.of(null, clampDifficulty(difficulty), ttlSeconds, issuedAtEpochSeconds));
        return new Challenge(issued.id(), issued.difficulty(), issued.expiresAt());
    }

    public Challenge issue(PowScene scene, long issuedAtEpochSeconds, int ttlSeconds, int difficulty) {
        if (scene == null) {
            return issue(issuedAtEpochSeconds, ttlSeconds, difficulty);
        }
        CaptchaChallenge issued = captchaEngine().issue(
                CaptchaIssueRequest.of(scene.scope(), clampDifficulty(difficulty), ttlSeconds, issuedAtEpochSeconds));
        return new Challenge(issued.id(), issued.difficulty(), issued.expiresAt());
    }

    public void verify(String id, String proof) {
        verify(id, proof, null);
    }

    public void verify(String id, String proof, PowScene expectedScene) {
        String scope = expectedScene == null ? null : expectedScene.scope();
        CaptchaVerifyResult result = captchaEngine().verify(CaptchaVerifyRequest.of(id, proof, scope, true));
        if (!result.valid()) {
            throw new BadRequestException(result.message());
        }
    }

    public void verifyForRequest(String id, String proof, PowScene expectedScene, RoutingContext context) {
        PowScene effectiveScene = expectedScene == null ? PowScene.GENERAL : expectedScene;
        ActorContext actor = resolveActor(context);
        CaptchaVerifyResult preCheck = captchaEngine().verify(
                CaptchaVerifyRequest.of(id, proof, effectiveScene.scope(), false));
        if (!preCheck.valid()) {
            recordFailure(effectiveScene, actor);
            throw new BadRequestException(preCheck.message());
        }

        int currentRequired = computeDifficulty(effectiveScene, effectiveScene.defaultBaseDifficulty(), actor, false);
        if (currentRequired - preCheck.difficulty() >= STALE_UPGRADE_TOLERANCE) {
            recordFailure(effectiveScene, actor);
            throw new BadRequestException("安全校验强度已升级，请刷新校验后重试");
        }

        long now = Instant.now().getEpochSecond();
        if (!markUsedOnce(id, preCheck.expiresAt() - now)) {
            recordFailure(effectiveScene, actor);
            throw new BadRequestException("安全校验已失效，请重新提交");
        }
        recordSubmission(effectiveScene, actor);
    }

    public void recordFailure(PowScene scene, RoutingContext context) {
        recordFailure(scene == null ? PowScene.GENERAL : scene, resolveActor(context));
    }

    void recordFailure(PowScene scene, ActorContext actor) {
        if (rateLimitService == null || actor == null) {
            return;
        }
        if (hasText(actor.clientIp())) {
            rateLimitService.incrementAndGet("pow:ip:fail:" + actor.clientIp(), FAILURE_WINDOW);
        }
        if (hasText(actor.actorFingerprint())) {
            rateLimitService.incrementAndGet("pow:actor:fail:" + actor.actorFingerprint(), FAILURE_WINDOW);
        }
        if (scene != null && hasText(actor.clientIp())) {
            rateLimitService.incrementAndGet("pow:ip:" + scene.scope() + ":" + actor.clientIp(), scene.burstWindow());
        }
    }

    private void recordSubmission(PowScene scene, ActorContext actor) {
        if (rateLimitService == null || actor == null) {
            return;
        }
        if (hasText(actor.clientIp())) {
            rateLimitService.incrementAndGet("pow:ip:global:" + actor.clientIp(), GLOBAL_BURST_WINDOW);
            rateLimitService.incrementAndGet("pow:ip:" + scene.scope() + ":" + actor.clientIp(), scene.burstWindow());
        }
        if (hasText(actor.actorFingerprint())) {
            rateLimitService.incrementAndGet("pow:actor:global:" + actor.actorFingerprint(), GLOBAL_BURST_WINDOW);
            rateLimitService.incrementAndGet("pow:actor:" + scene.scope() + ":" + actor.actorFingerprint(), scene.burstWindow());
        }
        if (hasText(actor.sessionFingerprint())) {
            rateLimitService.incrementAndGet("pow:session:" + scene.scope() + ":" + actor.sessionFingerprint(), scene.burstWindow());
        }
    }

    public int currentDifficulty(PowScene scene, int baseDifficulty, RoutingContext context) {
        PowScene effectiveScene = scene == null ? PowScene.GENERAL : scene;
        return computeDifficulty(effectiveScene, baseDifficulty, resolveActor(context), false);
    }

    int computeDifficulty(PowScene scene, int baseDifficulty, ActorContext actor, boolean recordAttempt) {
        int clampedBase = clampDifficulty(baseDifficulty);
        int ipBoost = computeIpBoost(scene, actor, recordAttempt);
        int actorBoost = computeActorBoost(scene, actor, recordAttempt);
        int abuseBoost = Math.min(8, Math.max(ipBoost, actorBoost) + (ipBoost > 0 && actorBoost > 0 ? 1 : 0));
        int loadBoost = computeSystemLoadBoost(loadProbe.get());
        return clampDifficulty(clampedBase + abuseBoost + loadBoost);
    }

    private int computeIpBoost(PowScene scene, ActorContext actor, boolean recordAttempt) {
        if (rateLimitService == null || actor == null || !hasText(actor.clientIp())) {
            return 0;
        }
        String ip = actor.clientIp();
        String globalKey = "pow:ip:global:" + ip;
        String sceneKey = "pow:ip:" + scene.scope() + ":" + ip;
        String failKey = "pow:ip:fail:" + ip;

        long globalCount = recordAttempt
                ? rateLimitService.incrementAndGet(globalKey, GLOBAL_BURST_WINDOW)
                : rateLimitService.currentCount(globalKey, GLOBAL_BURST_WINDOW);
        long sceneCount = recordAttempt
                ? rateLimitService.incrementAndGet(sceneKey, scene.burstWindow())
                : rateLimitService.currentCount(sceneKey, scene.burstWindow());
        long failCount = rateLimitService.currentCount(failKey, FAILURE_WINDOW);

        int globalBoost = globalCount > 60 ? 6 : (globalCount > 30 ? 4 : (globalCount > 15 ? 2 : 0));
        int sceneBoost = sceneIpBoost(scene, sceneCount);
        int failBoost = failCount > 12 ? 6 : (failCount > 6 ? 4 : (failCount > 2 ? 2 : 0));
        return Math.max(globalBoost, Math.max(sceneBoost, failBoost));
    }

    private int computeActorBoost(PowScene scene, ActorContext actor, boolean recordAttempt) {
        if (actor == null) {
            return 0;
        }
        int uaBoost = actor.suspiciousUserAgent() ? 2 : 0;
        if (rateLimitService == null) {
            return uaBoost;
        }

        int fingerprintBoost = 0;
        if (hasText(actor.actorFingerprint())) {
            String fp = actor.actorFingerprint();
            String globalKey = "pow:actor:global:" + fp;
            String sceneKey = "pow:actor:" + scene.scope() + ":" + fp;
            String failKey = "pow:actor:fail:" + fp;

            long globalCount = recordAttempt
                    ? rateLimitService.incrementAndGet(globalKey, GLOBAL_BURST_WINDOW)
                    : rateLimitService.currentCount(globalKey, GLOBAL_BURST_WINDOW);
            long sceneCount = recordAttempt
                    ? rateLimitService.incrementAndGet(sceneKey, scene.burstWindow())
                    : rateLimitService.currentCount(sceneKey, scene.burstWindow());
            long failCount = rateLimitService.currentCount(failKey, FAILURE_WINDOW);

            int gBoost = globalCount > 100 ? 6 : (globalCount > 50 ? 4 : (globalCount > 25 ? 2 : 0));
            int sBoost = sceneActorBoost(scene, sceneCount);
            int fBoost = failCount > 15 ? 4 : (failCount > 5 ? 2 : 0);
            fingerprintBoost = Math.max(gBoost, Math.max(sBoost, fBoost));
        }

        int sessionBoost = 0;
        if (hasText(actor.sessionFingerprint())) {
            String sessionKey = "pow:session:" + scene.scope() + ":" + actor.sessionFingerprint();
            long sessionCount = recordAttempt
                    ? rateLimitService.incrementAndGet(sessionKey, scene.burstWindow())
                    : rateLimitService.currentCount(sessionKey, scene.burstWindow());
            sessionBoost = sceneSessionBoost(scene, sessionCount);
        }

        return Math.min(6, Math.max(fingerprintBoost, sessionBoost) + uaBoost);
    }

    private static int sceneIpBoost(PowScene scene, long count) {
        return switch (scene) {
            case REGISTER -> count > 8 ? 6 : (count > 4 ? 4 : (count > 2 ? 2 : 0));
            case LOGIN -> count > 20 ? 6 : (count > 10 ? 4 : (count > 5 ? 2 : 0));
            case COMMENT -> count > 25 ? 6 : (count > 12 ? 4 : (count > 5 ? 2 : 0));
            case REACTION -> count > 80 ? 6 : (count > 40 ? 4 : (count > 20 ? 2 : 0));
            case CHECK_IN -> count > 20 ? 6 : (count > 10 ? 4 : (count > 4 ? 2 : 0));
            case GENERAL -> count > 25 ? 6 : (count > 12 ? 4 : (count > 5 ? 2 : 0));
        };
    }

    private static int sceneActorBoost(PowScene scene, long count) {
        return switch (scene) {
            case REGISTER -> count > 10 ? 4 : (count > 4 ? 2 : 0);
            case LOGIN -> count > 25 ? 4 : (count > 10 ? 2 : 0);
            case COMMENT -> count > 20 ? 4 : (count > 8 ? 2 : 0);
            case REACTION -> count > 80 ? 4 : (count > 40 ? 2 : 0);
            case CHECK_IN -> count > 20 ? 4 : (count > 8 ? 2 : 0);
            case GENERAL -> count > 20 ? 4 : (count > 8 ? 2 : 0);
        };
    }

    private static int sceneSessionBoost(PowScene scene, long count) {
        return switch (scene) {
            case REGISTER -> count > 6 ? 4 : (count > 3 ? 2 : 0);
            case LOGIN -> count > 16 ? 4 : (count > 8 ? 2 : 0);
            case COMMENT -> count > 12 ? 4 : (count > 6 ? 2 : 0);
            case REACTION -> count > 60 ? 4 : (count > 30 ? 2 : 0);
            case CHECK_IN -> count > 10 ? 4 : (count > 5 ? 2 : 0);
            case GENERAL -> count > 15 ? 4 : (count > 7 ? 2 : 0);
        };
    }

    static int computeSystemLoadBoost(SystemLoadSnapshot snapshot) {
        if (snapshot == null) {
            return 0;
        }
        int cpus = Math.max(1, snapshot.availableProcessors());
        double loadRatio = snapshot.systemLoadAverage() >= 0.0
                ? snapshot.systemLoadAverage() / cpus
                : -1.0;
        double cpuLoad = snapshot.cpuLoad();
        double heapRatio = snapshot.heapUsageRatio();

        if (loadRatio >= 2.0 || cpuLoad >= 0.97) {
            return 6;
        }
        if (loadRatio >= 1.2 || cpuLoad >= 0.90 || heapRatio >= 0.92) {
            return 4;
        }
        if (loadRatio >= 0.8 || cpuLoad >= 0.75 || heapRatio >= 0.85) {
            return 2;
        }
        return 0;
    }

    static SystemLoadSnapshot readSystemLoad() {
        OperatingSystemMXBean osBean = ManagementFactory.getOperatingSystemMXBean();
        int cpus = Math.max(1, osBean.getAvailableProcessors());
        double loadAvg = osBean.getSystemLoadAverage();
        double cpuLoad = -1.0;
        if (osBean instanceof com.sun.management.OperatingSystemMXBean sunOsBean) {
            double systemCpu = sunOsBean.getCpuLoad();
            if (systemCpu >= 0.0) {
                cpuLoad = systemCpu;
            } else {
                double processCpu = sunOsBean.getProcessCpuLoad();
                if (processCpu >= 0.0) {
                    cpuLoad = processCpu;
                }
            }
        }
        MemoryUsage heap = ManagementFactory.getMemoryMXBean().getHeapMemoryUsage();
        double heapRatio = heap.getMax() > 0 ? (double) heap.getUsed() / heap.getMax() : 0.0;
        return new SystemLoadSnapshot(loadAvg, cpus, cpuLoad, heapRatio);
    }

    ActorContext resolveActor(RoutingContext context) {
        String ip = "unknown";
        if (clientIpResolver != null && context != null) {
            ip = clientIpResolver.resolve(context).clientIp();
        }
        if (context == null || context.request() == null) {
            return new ActorContext(ip, null, null, false);
        }
        String ua = safeHeader(context, "User-Agent");
        String lang = safeHeader(context, "Accept-Language");
        String secChUa = safeHeader(context, "Sec-CH-UA");
        String secChPlatform = safeHeader(context, "Sec-CH-UA-Platform");

        String rawActor = (ua + "|" + lang + "|" + secChUa + "|" + secChPlatform).toLowerCase(Locale.ROOT);
        String actorFp = rawActor.equals("|||") ? "anon" : shortHash(rawActor);

        String sessionToken = null;
        if (context.request().getCookie("XSRF-TOKEN") != null) {
            sessionToken = context.request().getCookie("XSRF-TOKEN").getValue();
        } else if (context.request().getCookie("user_token") != null) {
            sessionToken = context.request().getCookie("user_token").getValue();
        }
        String sessionFp = hasText(sessionToken) ? shortHash(sessionToken) : null;
        return new ActorContext(ip, actorFp, sessionFp, isSuspiciousUserAgent(ua));
    }

    static boolean isSuspiciousUserAgent(String userAgent) {
        if (userAgent == null || userAgent.isBlank()) {
            return true;
        }
        String lower = userAgent.toLowerCase(Locale.ROOT);
        return lower.contains("curl/")
                || lower.contains("wget/")
                || lower.contains("python-requests")
                || lower.contains("python-urllib")
                || lower.contains("aiohttp")
                || lower.contains("httpx")
                || lower.contains("go-http-client")
                || lower.contains("okhttp")
                || lower.contains("libwww-perl")
                || lower.contains("headlesschrome");
    }

    private static String safeHeader(RoutingContext context, String name) {
        String value = context.request().getHeader(name);
        return value == null ? "" : value.trim();
    }

    private static String shortHash(String input) {
        byte[] digest = PowCaptchaProvider.sha256(input.getBytes(StandardCharsets.UTF_8));
        StringBuilder sb = new StringBuilder(16);
        for (int i = 0; i < 8; i++) {
            sb.append(String.format("%02x", digest[i] & 0xff));
        }
        return sb.toString();
    }

    private boolean markUsedOnce(String id, long remainingSeconds) {
        if (redis == null || remainingSeconds <= 0) {
            return true;
        }
        String key = USED_KEY_PREFIX + encode(PowCaptchaProvider.sha256(id.getBytes(StandardCharsets.UTF_8)));
        try {
            return redis.value(String.class)
                    .setAndChanged(key, "1", new SetArgs().nx().ex(remainingSeconds));
        } catch (Exception exception) {
            LOG.debugf("新世纪验证码单次使用标记不可用，降级放行: %s", exception.getMessage());
            return true;
        }
    }

    public static boolean hasLeadingZeroBits(byte[] digest, int bits) {
        return PowCaptchaProvider.hasLeadingZeroBits(digest, bits);
    }

    public static int clampDifficulty(int difficulty) {
        return Math.max(MIN_DIFFICULTY, Math.min(MAX_DIFFICULTY, difficulty));
    }

    public int ttlSeconds() {
        int value = settings == null ? DEFAULT_TTL_SECONDS
                : settings.number(SettingKey.COMMENT_SECURITY, "challenge_ttl_seconds");
        return Math.max(MIN_TTL_SECONDS, Math.min(MAX_TTL_SECONDS, value));
    }

    void setLoadProbe(Supplier<SystemLoadSnapshot> loadProbe) {
        this.loadProbe = loadProbe == null ? ProofOfWorkService::readSystemLoad : loadProbe;
    }

    private String resolveSecret() {
        String base = firstValidSecret(powSecret, legacyCaptchaSecret);
        if (base.isEmpty()) {
            base = eventHashSecret == null ? "" : eventHashSecret;
        }
        if (base.isEmpty()) {
            throw new ServiceUnavailableException("安全校验暂时不可用，请稍后重试");
        }
        return base;
    }

    private String firstValidSecret(Optional<String> primary, Optional<String> secondary) {
        String p = primary == null ? "" : primary.map(String::trim).orElse("");
        if (p.length() >= 32) {
            return p;
        }
        if (!p.isEmpty()) {
            LOG.warn("WINDBLOG_POW_SECRET 长度不足 32，已尝试回退密钥");
        }
        String s = secondary == null ? "" : secondary.map(String::trim).orElse("");
        if (s.length() >= 32) {
            return s;
        }
        if (!s.isEmpty()) {
            LOG.warn("WINDBLOG_COMMENT_CAPTCHA_SECRET 长度不足 32，已回退到 SECURITY_EVENT_HASH_SECRET 派生签名密钥");
        }
        return "";
    }

    private static String encode(byte[] value) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(value);
    }

    /**
     * Generates a Qute-ready visual PoW submit button template.
     *
     * @param id       optional button DOM id
     * @param label    button label shown once PoW completes and transitions to clickable state
     * @param cssClass additional CSS classes for the button
     * @return unescaped HTML fragment for Qute templates
     */
    @TemplateExtension(namespace = "pow")
    public static RawString submitButton(String id, String label, String cssClass) {
        return submitButton(id, label, cssClass, null, null);
    }

    /**
     * Generates a Qute-ready visual PoW submit button template with optional tracking and extra attributes.
     *
     * @param id         optional button DOM id
     * @param label      button label shown once PoW completes and transitions to clickable state
     * @param cssClass   additional CSS classes for the button
     * @param seerayGoal optional {@code data-seeray-goal} attribute value
     * @param extraAttrs optional extra HTML attributes (e.g. {@code data-shortcut="enter" aria-keyshortcuts="Enter"})
     * @return unescaped HTML fragment for Qute templates
     */
    @TemplateExtension(namespace = "pow")
    public static RawString submitButton(String id, String label, String cssClass, String seerayGoal, String extraAttrs) {
        return new RawString(buildSubmitButtonHtml(id, label, cssClass, seerayGoal, extraAttrs));
    }

    /**
     * Generates a Qute-ready visual PoW action button ({@code type="button"}) for non-form actions such as check-in.
     */
    @TemplateExtension(namespace = "pow")
    public static RawString actionButton(String id, String label, String cssClass) {
        return new RawString(buildButtonHtml("button", id, label, cssClass, null, null));
    }

    public static String buildSubmitButtonHtml(String id, String label, String cssClass, String seerayGoal, String extraAttrs) {
        return buildButtonHtml("submit", id, label, cssClass, seerayGoal, extraAttrs);
    }

    public static String buildButtonHtml(String buttonType, String id, String label, String cssClass, String seerayGoal, String extraAttrs) {
        String safeType = hasText(buttonType) ? escapeHtml(buttonType.trim()) : "submit";
        String safeLabel = escapeHtml(hasText(label) ? label : "提交");
        String combinedClass = hasText(cssClass)
                ? "pow-submit-btn " + cssClass.trim()
                : "pow-submit-btn";

        StringBuilder html = new StringBuilder(256);
        html.append("<button type=\"").append(safeType).append("\"");
        if (hasText(id)) {
            html.append(" id=\"").append(escapeHtml(id.trim())).append("\"");
        }
        if (hasText(seerayGoal)) {
            html.append(" data-seeray-goal=\"").append(escapeHtml(seerayGoal.trim())).append("\"");
        }
        if (hasText(extraAttrs)) {
            html.append(' ').append(extraAttrs.trim());
        }
        html.append(" class=\"").append(escapeHtml(combinedClass)).append("\"");
        html.append(" data-pow-visual-button=\"true\" data-pow-state=\"idle\" disabled>");
        html.append("<span class=\"pow-btn-progress\" aria-hidden=\"true\"></span>");
        html.append("<span class=\"pow-btn-visual\" aria-live=\"polite\">");
        html.append("<span class=\"pow-btn-badge\">人机验证中</span>");
        html.append("<span class=\"pow-btn-difficulty hidden\"></span>");
        html.append("<span class=\"pow-btn-hash\">00000000…0000</span>");
        html.append("</span>");
        html.append("<span class=\"btn-text\">").append(safeLabel).append("</span>");
        html.append("<span class=\"spinner hidden\"></span>");
        html.append("</button>");
        return html.toString();
    }

    private static String escapeHtml(String value) {
        if (value == null || value.isEmpty()) {
            return "";
        }
        StringBuilder out = new StringBuilder(value.length() + 8);
        for (int i = 0; i < value.length(); i++) {
            char ch = value.charAt(i);
            switch (ch) {
                case '&' -> out.append("&amp;");
                case '<' -> out.append("&lt;");
                case '>' -> out.append("&gt;");
                case '"' -> out.append("&quot;");
                case '\'' -> out.append("&#39;");
                default -> out.append(ch);
            }
        }
        return out.toString();
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }

    @RegisterForReflection
    public record Challenge(String id, int difficulty, long expiresAt) {
    }

    public record SystemLoadSnapshot(double systemLoadAverage, int availableProcessors,
                                     double cpuLoad, double heapUsageRatio) {
    }

    public record ActorContext(String clientIp, String actorFingerprint,
                               String sessionFingerprint, boolean suspiciousUserAgent) {
    }

    public enum PowScene {
        REGISTER("register", 16, Duration.ofHours(1)),
        LOGIN("login", 14, Duration.ofMinutes(15)),
        COMMENT("comment", 16, Duration.ofMinutes(10)),
        REACTION("reaction", 12, Duration.ofMinutes(5)),
        CHECK_IN("check_in", 16, Duration.ofMinutes(15)),
        GENERAL("general", 16, Duration.ofMinutes(10));

        private final String scope;
        private final int defaultBaseDifficulty;
        private final Duration burstWindow;

        PowScene(String scope, int defaultBaseDifficulty, Duration burstWindow) {
            this.scope = scope;
            this.defaultBaseDifficulty = defaultBaseDifficulty;
            this.burstWindow = burstWindow;
        }

        public String scope() {
            return scope;
        }

        public int defaultBaseDifficulty() {
            return defaultBaseDifficulty;
        }

        public Duration burstWindow() {
            return burstWindow;
        }
    }
}
