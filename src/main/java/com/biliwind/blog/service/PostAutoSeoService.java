package com.biliwind.blog.service;

import com.biliwind.blog.common.constant.LanguageConstant;
import com.biliwind.blog.common.exception.BadRequestException;
import com.biliwind.blog.common.helper.LanguageHelper;
import com.biliwind.blog.model.Post;
import com.biliwind.blog.model.PostStatus;
import com.biliwind.blog.service.edge.NodeRoleService;
import com.biliwind.blog.service.edge.PostSyncedEvent;
import com.biliwind.blog.service.settings.SettingKey;
import com.biliwind.blog.service.settings.SettingsReader;
import io.quarkus.narayana.jta.QuarkusTransaction;
import io.quarkus.scheduler.Scheduled;
import io.smallrye.common.annotation.Blocking;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.event.Event;
import jakarta.inject.Inject;
import jakarta.persistence.EntityManager;
import jakarta.ws.rs.NotFoundException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Generates and persists SEO metadata (title, description, keywords) for posts
 * by reusing {@link SeoAiService}. Supports single/batch admin triggers and an
 * optional scheduled poller controlled by {@code seo.auto_seo_enabled}.
 */
@ApplicationScoped
public class PostAutoSeoService {

    private static final Logger log = LoggerFactory.getLogger(PostAutoSeoService.class);
    private static final int POLL_BATCH_SIZE = 3;
    private static final Duration FAILURE_COOLDOWN = Duration.ofMinutes(15);

    @Inject
    SeoAiService seoAiService;

    @Inject
    SettingsReader settings;

    @Inject
    NodeRoleService nodeRoleService;

    @Inject
    EntityManager entityManager;

    @Inject
    AuditService auditService;

    @Inject
    AdminPostEventService adminPostEventService;

    @Inject
    Event<PostSyncedEvent> esSyncEvent;

    private final Map<Long, Instant> failureCooldowns = new ConcurrentHashMap<>();

    @Scheduled(every = "30s", identity = "auto-seo-poller",
            concurrentExecution = Scheduled.ConcurrentExecution.SKIP)
    @Blocking
    void scheduledPoll() {
        if (nodeRoleService.isEdgeNode() || !settings.flag(SettingKey.SEO, "auto_seo_enabled")) {
            return;
        }
        List<Long> candidates = findPostsMissingSeo(POLL_BATCH_SIZE);
        Instant now = Instant.now();
        for (Long postId : candidates) {
            Instant retryAfter = failureCooldowns.get(postId);
            if (retryAfter != null && now.isBefore(retryAfter)) {
                continue;
            }
            try {
                AutoSeoResult result = generateForPost(postId, null, false);
                failureCooldowns.remove(postId);
                if (result.updated()) {
                    log.info("[自动 SEO] 已生成并保存 postId={}, lang={}", postId, result.language());
                }
            } catch (Exception e) {
                failureCooldowns.put(postId, now.plus(FAILURE_COOLDOWN));
                log.warn("[自动 SEO] 生成失败，将在 {} 分钟后重试 postId={}, error={}",
                        FAILURE_COOLDOWN.toMinutes(), postId, e.getMessage());
            }
        }
    }

    public AutoSeoResult generateForPost(Long postId, String requestedLanguage, boolean overwrite) {
        PreparedPost prepared = QuarkusTransaction.requiringNew()
                .call(() -> prepare(postId, requestedLanguage, overwrite));
        if (prepared.skipped()) {
            return prepared.skippedResult();
        }
        Map<String, String> suggestion = QuarkusTransaction.requiringNew()
                .call(() -> {
                    Post post = Post.findById(prepared.postId());
                    if (post == null || post.deletedAt != null) {
                        throw new NotFoundException("文章不存在");
                    }
                    return seoAiService.suggest(post, prepared.language());
                });
        return QuarkusTransaction.requiringNew()
                .call(() -> save(prepared, suggestion, overwrite));
    }

    public AutoSeoBatchResult generateBatch(List<Long> postIds, String language, boolean overwrite) {
        if (postIds == null || postIds.isEmpty()) {
            throw new BadRequestException("请选择需要生成 SEO 的文章");
        }
        int updated = 0;
        int skipped = 0;
        int failed = 0;
        List<AutoSeoResult> items = new ArrayList<>();
        for (Long postId : postIds) {
            if (postId == null) {
                continue;
            }
            try {
                AutoSeoResult result = generateForPost(postId, language, overwrite);
                items.add(result);
                if (result.updated()) {
                    updated++;
                } else {
                    skipped++;
                }
            } catch (Exception e) {
                failed++;
                items.add(new AutoSeoResult(postId, null, language, false, false,
                        "生成失败: " + (e.getMessage() == null ? "未知错误" : e.getMessage()),
                        null, null, null));
            }
        }
        return new AutoSeoBatchResult(items.size(), updated, skipped, failed, items);
    }

    private List<Long> findPostsMissingSeo(int limit) {
        String sql = "select p.id from posts p "
                + "where p.deleted_at is null and p.status = 1 and p.published_revision_id is not null "
                + "and (p.seo_title is null or p.seo_title::text in ('{}', 'null') "
                + "  or p.seo_description is null or p.seo_description::text in ('{}', 'null') "
                + "  or p.seo_keywords is null or p.seo_keywords::text in ('{}', 'null')) "
                + "order by p.published_at desc nulls last, p.id desc limit :limit";
        @SuppressWarnings("unchecked")
        List<Number> rows = entityManager.createNativeQuery(sql)
                .setParameter("limit", limit)
                .getResultList();
        List<Long> ids = new ArrayList<>(rows.size());
        for (Number n : rows) {
            ids.add(n.longValue());
        }
        return ids;
    }

    private PreparedPost prepare(Long postId, String requestedLanguage, boolean overwrite) {
        Post post = postId == null ? null : Post.find("id = ?1 and deletedAt is null", postId).firstResult();
        if (post == null) {
            throw new NotFoundException("文章不存在");
        }
        if (post.publishedRevision == null) {
            throw new BadRequestException("文章尚无已发布版本");
        }
        String language = resolveLanguage(post, requestedLanguage);
        boolean missing = hasMissingSeo(post.seoTitle, post.seoDescription, post.seoKeywords, language);
        if (!overwrite && !missing) {
            AutoSeoResult skipped = new AutoSeoResult(
                    post.id, post.slug, language, false, true, "该语言 SEO 信息已完整",
                    LanguageHelper.lookupIgnoreCase(post.seoTitle, language),
                    LanguageHelper.lookupIgnoreCase(post.seoDescription, language),
                    LanguageHelper.lookupIgnoreCase(post.seoKeywords, language));
            return new PreparedPost(post.id, post.slug, language, post.version, true, skipped);
        }
        return new PreparedPost(post.id, post.slug, language, post.version, false, null);
    }

    private AutoSeoResult save(PreparedPost prepared, Map<String, String> suggestion, boolean overwrite) {
        Post post = Post.find("id = ?1 and deletedAt is null", prepared.postId()).firstResult();
        if (post == null) {
            throw new NotFoundException("文章不存在");
        }
        String language = prepared.language();
        Map<String, String> nextTitle = copyMap(post.seoTitle);
        Map<String, String> nextDesc = copyMap(post.seoDescription);
        Map<String, String> nextKeywords = copyMap(post.seoKeywords);
        applyField(nextTitle, language, suggestion.get("title"), overwrite);
        applyField(nextDesc, language, suggestion.get("description"), overwrite);
        applyField(nextKeywords, language, suggestion.get("keywords"), overwrite);
        post.seoTitle = nextTitle.isEmpty() ? null : nextTitle;
        post.seoDescription = nextDesc.isEmpty() ? null : nextDesc;
        post.seoKeywords = nextKeywords.isEmpty() ? null : nextKeywords;
        post.updatedAt = OffsetDateTime.now();

        auditService.log("post", post.id, "ai_auto_seo_saved", null,
                Map.of("language", language, "overwrite", overwrite));
        esSyncEvent.fire(new PostSyncedEvent(post.id));
        if (post.status == PostStatus.PUBLISHED) {
            adminPostEventService.broadcastPostUpdated(post, "AI_AUTO_SEO");
        }
        return new AutoSeoResult(
                post.id, post.slug, language, true, false, "SEO 信息已自动生成并保存",
                LanguageHelper.lookupIgnoreCase(post.seoTitle, language),
                LanguageHelper.lookupIgnoreCase(post.seoDescription, language),
                LanguageHelper.lookupIgnoreCase(post.seoKeywords, language));
    }

    static boolean hasMissingSeo(Map<String, String> title,
                                 Map<String, String> description,
                                 Map<String, String> keywords,
                                 String language) {
        return isBlank(LanguageHelper.lookupIgnoreCase(title, language))
                || isBlank(LanguageHelper.lookupIgnoreCase(description, language))
                || isBlank(LanguageHelper.lookupIgnoreCase(keywords, language));
    }

    static void applyField(Map<String, String> target, String language, String value, boolean overwrite) {
        if (isBlank(value)) {
            return;
        }
        String existingKey = findKeyIgnoreCase(target, language);
        String key = existingKey != null ? existingKey : language;
        if (overwrite || isBlank(target.get(key))) {
            target.put(key, value.trim());
        }
    }

    private static String resolveLanguage(Post post, String requestedLanguage) {
        if (requestedLanguage != null && !requestedLanguage.isBlank()) {
            String normalized = LanguageHelper.normalizeToSupportedLang(requestedLanguage);
            if (normalized == null) {
                throw new BadRequestException("不支持的语言");
            }
            return normalized;
        }
        for (String lang : LanguageConstant.SUPPORTED_LANG_ORDER) {
            if (!isBlank(LanguageHelper.lookupIgnoreCase(post.title, lang))) {
                return lang;
            }
        }
        return LanguageConstant.DEFAULT_LANG;
    }

    private static Map<String, String> copyMap(Map<String, String> source) {
        return new LinkedHashMap<>(source == null ? Map.of() : source);
    }

    private static String findKeyIgnoreCase(Map<String, String> map, String key) {
        for (String candidate : map.keySet()) {
            if (candidate != null && candidate.equalsIgnoreCase(key)) {
                return candidate;
            }
        }
        return null;
    }

    private static boolean isBlank(String value) {
        return value == null || value.isBlank();
    }

    private record PreparedPost(
            Long postId,
            String slug,
            String language,
            Integer version,
            boolean skipped,
            AutoSeoResult skippedResult) {
    }

    public record AutoSeoResult(
            Long postId,
            String slug,
            String language,
            boolean updated,
            boolean skipped,
            String message,
            String seoTitle,
            String seoDescription,
            String seoKeywords) {
    }

    public record AutoSeoBatchResult(
            int total,
            int updated,
            int skipped,
            int failed,
            List<AutoSeoResult> items) {
    }
}
