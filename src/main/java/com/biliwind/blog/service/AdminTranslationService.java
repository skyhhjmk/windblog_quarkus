package com.biliwind.blog.service;

import com.biliwind.blog.common.constant.LanguageConstant;
import com.biliwind.blog.common.exception.BadRequestException;
import com.biliwind.blog.common.helper.LanguageHelper;
import com.biliwind.blog.common.helper.MarkdownParagraphHelper;
import com.biliwind.blog.common.helper.PostHelper;
import com.biliwind.blog.controller.api.admin.dto.AdminTranslationDtos.TranslatePostResult;
import com.biliwind.blog.controller.api.admin.dto.AdminTranslationDtos.TranslateSeoResult;
import com.biliwind.blog.controller.api.admin.dto.AdminTranslationDtos.TranslationItem;
import com.biliwind.blog.controller.api.admin.dto.AdminTranslationDtos.TranslationPage;
import com.biliwind.blog.context.AdminRequestContext;
import com.biliwind.blog.model.Post;
import com.biliwind.blog.model.PostRevision;
import com.biliwind.blog.model.PostStatus;
import com.biliwind.blog.model.User;
import com.biliwind.blog.model.translation.ParagraphTranslationMeta;
import com.biliwind.blog.service.ai.AiManager;
import com.biliwind.blog.service.ai.AiResult;
import com.biliwind.blog.service.ai.MarkdownTranslationGuard;
import com.biliwind.blog.service.ai.TranslationPrompt;
import com.biliwind.blog.service.edge.PostSyncedEvent;
import com.biliwind.blog.service.link.ArticleExternalLinkService;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.event.Event;
import jakarta.inject.Inject;
import jakarta.persistence.EntityManager;
import jakarta.persistence.Query;
import jakarta.transaction.Transactional;
import jakarta.ws.rs.NotFoundException;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CompletionException;

/**
 * Translation management read model and one-click translation workflow.
 * <p>
 * Translated content lives in the existing multi-language JSON columns, so the
 * public renderer, cache snapshots and Edge replication keep one source of
 * truth. Every successful write creates a normal revision and fires the same
 * post-sync event used by the editor, which refreshes Redis and reindexes ES.
 */
@ApplicationScoped
public class AdminTranslationService {

    @Inject
    com.biliwind.blog.service.settings.SettingsReader settings;

    @Inject
    EntityManager entityManager;

    @Inject
    AiManager aiManager;

    @Inject
    ArticleTranslationEngine translationEngine;

    @Inject
    MediaManagementService mediaService;

    @Inject
    TextTemplateService textTemplateService;

    @Inject
    AdminPostEventService adminPostEventService;

    @Inject
    ArticleExternalLinkService articleExternalLinkService;

    @Inject
    AuditService auditService;

    @Inject
    PostAiMetadataService postAiMetadataService;

    @Inject
    AdminRequestContext adminRequestContext;

    @Inject
    Event<PostSyncedEvent> esSyncEvent;

    @Inject
    LanguageSettingsService languageSettingsService;

    @Transactional
    public TranslationPage list(Short status, String keyword, String translationStatus,
                                String targetLanguage, int page, int pageSize) {
        String target = canonicalLanguage(normalizeLanguage(
                targetLanguage == null || targetLanguage.isBlank() ? defaultTargetLanguage() : targetLanguage,
                "targetLanguage"));
        int safePage = Math.max(1, page);
        int safePageSize = Math.max(1, Math.min(pageSize, 100));

        StringBuilder where = new StringBuilder(
                " from posts p left join post_revisions r on r.id = p.current_revision_id"
                        + " where p.deleted_at is null");
        Map<String, Object> parameters = new LinkedHashMap<>();
        if (status != null) {
            where.append(" and p.status = :status");
            parameters.put("status", status);
        }
        if (keyword != null && !keyword.isBlank()) {
            where.append(" and (lower(p.slug) like :keyword or lower(p.title::text) like :keyword)");
            parameters.put("keyword", "%" + keyword.trim().toLowerCase(Locale.ROOT) + "%");
        }
        String translatedPredicate = " (coalesce(nullif(btrim(p.title ->> :targetLanguage), ''),"
                + " nullif(btrim(p.title ->> :targetLanguageLower), ''), '') <> ''"
                + " and coalesce(nullif(btrim(r.content_markdown ->> :targetLanguage), ''),"
                + " nullif(btrim(r.content_markdown ->> :targetLanguageLower), ''), '') <> '')";
        String outdatedPredicate = " (" + translatedPredicate + " and ("
                + "coalesce(r.paragraph_translations -> :targetLanguage ->> 'outdated',"
                + " r.paragraph_translations -> :targetLanguageLower ->> 'outdated') = 'true'))";
        String strictlyTranslatedPredicate = " (" + translatedPredicate + " and not ("
                + "coalesce(r.paragraph_translations -> :targetLanguage ->> 'outdated',"
                + " r.paragraph_translations -> :targetLanguageLower ->> 'outdated') = 'true'))";

        if ("outdated".equalsIgnoreCase(translationStatus)) {
            where.append(" and").append(outdatedPredicate);
            parameters.put("targetLanguage", target);
            parameters.put("targetLanguageLower", target.toLowerCase(Locale.ROOT));
        } else if ("translated".equalsIgnoreCase(translationStatus)) {
            where.append(" and").append(strictlyTranslatedPredicate);
            parameters.put("targetLanguage", target);
            parameters.put("targetLanguageLower", target.toLowerCase(Locale.ROOT));
        } else if ("missing".equalsIgnoreCase(translationStatus)) {
            where.append(" and not").append(translatedPredicate);
            parameters.put("targetLanguage", target);
            parameters.put("targetLanguageLower", target.toLowerCase(Locale.ROOT));
        }

        Query countQuery = entityManager.createNativeQuery("select count(*)" + where);
        Query selectQuery = entityManager.createNativeQuery(
                "select p.*" + where + " order by p.updated_at desc, p.id desc", Post.class);
        bind(countQuery, parameters);
        bind(selectQuery, parameters);
        long total = ((Number) countQuery.getSingleResult()).longValue();
        selectQuery.setFirstResult((safePage - 1) * safePageSize);
        selectQuery.setMaxResults(safePageSize);
        @SuppressWarnings("unchecked")
        List<Post> posts = selectQuery.getResultList();

        List<TranslationItem> items = new ArrayList<>();
        for (Post post : posts) {
            items.add(toItem(post, target));
        }
        return new TranslationPage(items, total, safePage, safePageSize, target);
    }

    /**
     * Synchronous compatibility facade. The AI call deliberately happens
     * outside any database transaction so a slow provider cannot trigger the
     * JTA transaction reaper. New admin UI code uses the queued task API.
     */
    public TranslatePostResult translatePost(Long postId, String targetLanguage,
                                             String sourceLanguage, boolean overwrite) {
        return translatePost(postId, targetLanguage, sourceLanguage, overwrite, null);
    }

    public TranslatePostResult translatePost(Long postId, String targetLanguage,
                                             String sourceLanguage, boolean overwrite,
                                             Long operatorId) {
        return translatePost(postId, targetLanguage, sourceLanguage, overwrite, operatorId, null);
    }

    public TranslatePostResult translatePost(Long postId, String targetLanguage,
                                             String sourceLanguage, boolean overwrite,
                                             Long operatorId,
                                             ArticleTranslationEngine.ProgressListener progressListener) {
        PreparedTranslation prepared = io.quarkus.narayana.jta.QuarkusTransaction
                .requiringNew()
                .call(() -> prepareTranslation(postId, targetLanguage, sourceLanguage, overwrite));
        if (prepared.skipped()) {
            return prepared.skippedResult();
        }
        String checkpointScope = checkpointScope(prepared);
        TranslatedFields translated = translatePrepared(prepared, checkpointScope, progressListener);
        TranslatePostResult saved = io.quarkus.narayana.jta.QuarkusTransaction
                .requiringNew()
                .call(() -> saveTranslation(prepared, translated, operatorId));
        translationEngine.evictCheckpoint(checkpointScope);
        return saved;
    }

    /**
     * Translates only a post's SEO metadata fields (seoTitle, seoDescription,
     * seoKeywords) without re-translating the article body.
     */
    public TranslateSeoResult translateSeo(Long postId, String targetLanguage,
                                           String sourceLanguage, boolean overwrite) {
        return translateSeo(postId, targetLanguage, sourceLanguage, overwrite, null);
    }

    public TranslateSeoResult translateSeo(Long postId, String targetLanguage,
                                           String sourceLanguage, boolean overwrite,
                                           Long operatorId) {
        PreparedSeoTranslation prepared = io.quarkus.narayana.jta.QuarkusTransaction
                .requiringNew()
                .call(() -> prepareSeoTranslation(postId, targetLanguage, sourceLanguage, overwrite));
        if (prepared.skipped()) {
            return prepared.skippedResult();
        }
        String checkpointScope = "post:" + prepared.postId() + ":seo:"
                + prepared.targetLanguage().toLowerCase(Locale.ROOT);
        ArticleTranslationEngine.TranslationExecutionResult execution =
                translationEngine.translateFields(
                        prepared.sourceLanguage(),
                        prepared.targetLanguage(),
                        prepared.fieldsToTranslate(),
                        prepared.sourceTitle(),
                        checkpointScope,
                        null);
        AiResult aiResult = execution.aggregatedAiResult() != null
                ? execution.aggregatedAiResult() : new AiResult();
        Map<String, String> result = execution.fields() != null ? execution.fields() : Map.of();
        TranslateSeoResult saved = io.quarkus.narayana.jta.QuarkusTransaction
                .requiringNew()
                .call(() -> saveSeoTranslation(prepared, result, aiResult, operatorId));
        translationEngine.evictCheckpoint(checkpointScope);
        return saved;
    }

    private PreparedSeoTranslation prepareSeoTranslation(Long postId, String targetLanguage,
                                                         String sourceLanguage, boolean overwrite) {
        Post post = postId == null ? null : Post.find("id = ?1 and deletedAt is null", postId).firstResult();
        if (post == null) {
            throw new NotFoundException("文章不存在");
        }
        String target = canonicalLanguage(normalizeLanguage(
                targetLanguage == null || targetLanguage.isBlank() ? defaultTargetLanguage() : targetLanguage,
                "targetLanguage"));
        String source = resolveSourceLanguage(post, target, sourceLanguage);
        if (target.equalsIgnoreCase(source)) {
            throw new BadRequestException("源语言和目标语言不能相同");
        }
        Map<String, String> fieldsToTranslate = new LinkedHashMap<>();
        addSeoFieldIfNeeded(fieldsToTranslate, "seoTitle", post.seoTitle, source, target, overwrite);
        addSeoFieldIfNeeded(fieldsToTranslate, "seoDescription", post.seoDescription, source, target, overwrite);
        addSeoFieldIfNeeded(fieldsToTranslate, "seoKeywords", post.seoKeywords, source, target, overwrite);
        if (fieldsToTranslate.isEmpty()) {
            boolean hasAnySource = hasNonBlank(post.seoTitle, source)
                    || hasNonBlank(post.seoDescription, source)
                    || hasNonBlank(post.seoKeywords, source);
            String msg = hasAnySource ? "该文章目标语言 SEO 字段已存在" : "源语言暂无 SEO 字段可翻译";
            TranslateSeoResult skipped = new TranslateSeoResult(post.id, post.slug, source, target,
                    false, true, msg,
                    LanguageHelper.lookupIgnoreCase(post.seoTitle, target),
                    LanguageHelper.lookupIgnoreCase(post.seoDescription, target),
                    LanguageHelper.lookupIgnoreCase(post.seoKeywords, target));
            return new PreparedSeoTranslation(post.id, post.slug, source, target, post.version,
                    null, Map.of(), true, skipped);
        }
        String sourceTitle = LanguageHelper.resolveLocalizedValue(post.title, source);
        return new PreparedSeoTranslation(post.id, post.slug, source, target, post.version,
                sourceTitle, fieldsToTranslate, false, null);
    }

    private TranslateSeoResult saveSeoTranslation(PreparedSeoTranslation prepared,
                                                  Map<String, String> translated,
                                                  AiResult aiResult,
                                                  Long operatorId) {
        Post post = Post.find("id = ?1 and deletedAt is null", prepared.postId()).firstResult();
        if (post == null) {
            throw new NotFoundException("文章不存在");
        }
        if (post.version == null || !post.version.equals(prepared.postVersion())) {
            throw new com.biliwind.blog.common.exception.ConflictException(
                    "文章在 SEO 翻译期间已被修改，请重试");
        }
        String targetKey = targetKeyForWrite(post, post.currentRevision, prepared.targetLanguage());
        Map<String, String> nextSeoTitle = copyLocalized(post.seoTitle);
        Map<String, String> nextSeoDescription = copyLocalized(post.seoDescription);
        Map<String, String> nextSeoKeywords = copyLocalized(post.seoKeywords);
        putIfPresent(nextSeoTitle, targetKey, translated.get("seoTitle"));
        putIfPresent(nextSeoDescription, targetKey, translated.get("seoDescription"));
        putIfPresent(nextSeoKeywords, targetKey, translated.get("seoKeywords"));
        post.seoTitle = nextSeoTitle.isEmpty() ? null : nextSeoTitle;
        post.seoDescription = nextSeoDescription.isEmpty() ? null : nextSeoDescription;
        post.seoKeywords = nextSeoKeywords.isEmpty() ? null : nextSeoKeywords;
        post.updatedAt = OffsetDateTime.now();

        User operator = currentOperator(operatorId);
        auditService.log("post", post.id, "ai_seo_translation_saved", null,
                Map.of("sourceLanguage", prepared.sourceLanguage(),
                        "targetLanguage", prepared.targetLanguage(),
                        "fields", prepared.fieldsToTranslate().keySet().stream().toList()),
                null, operator.id);
        postAiMetadataService.record(post.id,
                post.currentRevision == null ? null : post.currentRevision.id,
                "translate_seo", aiResult,
                post.status == PostStatus.PUBLISHED ? "PUBLISHED" : "DRAFT");
        esSyncEvent.fire(new PostSyncedEvent(post.id));
        adminPostEventService.broadcastPostUpdated(post, "AI_SEO_TRANSLATION");
        return new TranslateSeoResult(post.id, post.slug, prepared.sourceLanguage(), prepared.targetLanguage(),
                true, false, "SEO 字段已自动翻译并保存",
                LanguageHelper.lookupIgnoreCase(post.seoTitle, targetKey),
                LanguageHelper.lookupIgnoreCase(post.seoDescription, targetKey),
                LanguageHelper.lookupIgnoreCase(post.seoKeywords, targetKey));
    }

    private static void addSeoFieldIfNeeded(Map<String, String> out, String key,
                                            Map<String, String> map, String source,
                                            String target, boolean overwrite) {
        String sourceVal = LanguageHelper.lookupIgnoreCase(map, source);
        if (sourceVal == null || sourceVal.isBlank()) {
            return;
        }
        String targetVal = LanguageHelper.lookupIgnoreCase(map, target);
        if (overwrite || targetVal == null || targetVal.isBlank()) {
            out.put(key, sourceVal);
        }
    }

    private static boolean hasNonBlank(Map<String, String> map, String lang) {
        String value = LanguageHelper.lookupIgnoreCase(map, lang);
        return value != null && !value.isBlank();
    }

    private record PreparedSeoTranslation(
            Long postId,
            String slug,
            String sourceLanguage,
            String targetLanguage,
            Integer postVersion,
            String sourceTitle,
            Map<String, String> fieldsToTranslate,
            boolean skipped,
            TranslateSeoResult skippedResult) {
    }

    private static String checkpointScope(PreparedTranslation prepared) {
        return "post:" + prepared.postId() + ":rev:" + prepared.revisionId()
                + ":" + prepared.targetLanguage().toLowerCase(Locale.ROOT);
    }

    private PreparedTranslation prepareTranslation(Long postId, String targetLanguage,
                                                   String sourceLanguage, boolean overwrite) {
        Post post = postId == null ? null : Post.find("id = ?1 and deletedAt is null", postId).firstResult();
        if (post == null) {
            throw new NotFoundException("文章不存在");
        }
        PostRevision revision = post.currentRevision;
        if (revision == null || revision.contentMarkdown == null || revision.contentMarkdown.isEmpty()) {
            throw new BadRequestException("文章暂无草稿内容");
        }

        String target = canonicalLanguage(normalizeLanguage(
                targetLanguage == null || targetLanguage.isBlank() ? defaultTargetLanguage() : targetLanguage,
                "targetLanguage"));
        boolean alreadyTranslated = hasTranslation(post, target);
        boolean published = post.status == PostStatus.PUBLISHED
                && sameRevision(post.publishedRevision, revision);
        ParagraphTranslationMeta existingMeta = null;
        if (revision.paragraphTranslations != null) {
            existingMeta = revision.paragraphTranslations.get(target);
            if (existingMeta == null) {
                for (Map.Entry<String, ParagraphTranslationMeta> entry : revision.paragraphTranslations.entrySet()) {
                    if (entry.getKey().equalsIgnoreCase(target)) {
                        existingMeta = entry.getValue();
                        break;
                    }
                }
            }
        }
        boolean isOutdated = false;
        if (alreadyTranslated) {
            if (existingMeta != null) {
                isOutdated = existingMeta.outdated();
            } else {
                String sourceContentForCheck = LanguageHelper.resolveLocalizedValue(revision.contentMarkdown, sourceLanguage);
                String targetContentForCheck = LanguageHelper.resolveLocalizedValue(revision.contentMarkdown, target);
                var sBlocks = MarkdownParagraphHelper.splitBlocks(sourceContentForCheck);
                var tBlocks = MarkdownParagraphHelper.splitBlocks(targetContentForCheck);
                isOutdated = sBlocks.size() != tBlocks.size();
            }
        }

        String source = resolveSourceLanguage(post, target, sourceLanguage);
        String sourceAiSummary = LanguageHelper.lookupIgnoreCase(post.aiSummary, source);
        boolean aiSummaryMissing = sourceAiSummary != null && !sourceAiSummary.isBlank()
                && !hasNonBlank(post.aiSummary, target);
        if (alreadyTranslated && !overwrite && !isOutdated && !aiSummaryMissing) {
            return new PreparedTranslation(post.id, post.slug, null, target,
                    revision.id, revision.revisionNumber, post.version, true,
                    "该文章已存在最新目标语言译本", published,
                    null, null, null, null, null, null, null, false, null);
        }

        String sourceKey = findLanguageKey(revision.contentMarkdown, source);
        String sourceTitle = LanguageHelper.resolveLocalizedValue(post.title, source);
        String sourceSummary = post.summary == null ? null
                : LanguageHelper.resolveLocalizedValue(post.summary, source);
        String sourceContent = sourceKey == null ? null : revision.contentMarkdown.get(sourceKey);
        String sourceSeoTitle = LanguageHelper.lookupIgnoreCase(post.seoTitle, source);
        String sourceSeoDescription = LanguageHelper.lookupIgnoreCase(post.seoDescription, source);
        String sourceSeoKeywords = LanguageHelper.lookupIgnoreCase(post.seoKeywords, source);
        if (sourceTitle == null || sourceTitle.isBlank()) {
            throw new BadRequestException("找不到源语言标题: " + source);
        }
        if (sourceContent == null || sourceContent.isBlank()) {
            throw new BadRequestException("找不到源语言正文: " + source);
        }
        if (target.equalsIgnoreCase(source)) {
            throw new BadRequestException("源语言和目标语言不能相同");
        }

        boolean translateAiSummary = sourceAiSummary != null && !sourceAiSummary.isBlank()
                && (overwrite || aiSummaryMissing);

        MarkdownParagraphHelper.IncrementalPrepResult prepResult =
                MarkdownParagraphHelper.prepareTranslationFields(
                        source, target, sourceTitle, sourceSummary == null ? "" : sourceSummary,
                        sourceContent, sourceSeoTitle, sourceSeoDescription, sourceSeoKeywords,
                        existingMeta, overwrite);

        return new PreparedTranslation(post.id, post.slug, source, target,
                revision.id, revision.revisionNumber, post.version, false, null, published,
                sourceTitle, sourceSummary == null ? "" : sourceSummary, sourceAiSummary,
                sourceContent, sourceSeoTitle, sourceSeoDescription, sourceSeoKeywords,
                translateAiSummary, prepResult);
    }

    private TranslatedFields translatePrepared(
            PreparedTranslation prepared,
            String checkpointScope,
            ArticleTranslationEngine.ProgressListener progressListener) {
        Map<String, String> fields = new LinkedHashMap<>(prepared.prepResult().fieldsToTranslate());
        if (prepared.translateAiSummary() && prepared.sourceAiSummary() != null
                && !prepared.sourceAiSummary().isBlank()) {
            fields.put("aiSummary", prepared.sourceAiSummary());
        }
        ArticleTranslationEngine.TranslationExecutionResult execution =
                translationEngine.translateFields(
                        prepared.sourceLanguage(),
                        prepared.targetLanguage(),
                        fields,
                        prepared.sourceTitle(),
                        checkpointScope,
                        progressListener);
        AiResult aiResult = execution.aggregatedAiResult() != null
                ? execution.aggregatedAiResult() : new AiResult();
        Map<String, String> result = execution.fields() != null ? execution.fields() : Map.of();

        String translatedTitle = result.get("title");
        if (translatedTitle == null || translatedTitle.isBlank()) {
            translatedTitle = prepared.sourceTitle();
        }
        String translatedSummary = result.get("summary");
        if (translatedSummary == null) {
            translatedSummary = "";
        }
        String translatedAiSummary = result.get("aiSummary");
        String translatedSeoTitle = result.get("seoTitle");
        String translatedSeoDescription = result.get("seoDescription");
        String translatedSeoKeywords = result.get("seoKeywords");

        ParagraphTranslationMeta updatedMeta = MarkdownParagraphHelper.applyTranslationResult(
                prepared.sourceLanguage(),
                prepared.sourceTitle(),
                prepared.sourceSummary(),
                prepared.sourceSeoTitle(),
                prepared.sourceSeoDescription(),
                prepared.sourceSeoKeywords(),
                prepared.prepResult().sourceBlocks(),
                prepared.prepResult().currentParagraphs(),
                result
        );
        String translatedContent = MarkdownParagraphHelper.assembleMarkdown(updatedMeta.paragraphs());

        return new TranslatedFields(translatedTitle, translatedSummary, translatedAiSummary,
                translatedContent, translatedSeoTitle, translatedSeoDescription, translatedSeoKeywords,
                updatedMeta, aiResult);
    }

    private TranslatePostResult saveTranslation(PreparedTranslation prepared,
                                                TranslatedFields translated, Long operatorId) {
        Post post = Post.find("id = ?1 and deletedAt is null", prepared.postId()).firstResult();
        if (post == null) {
            throw new NotFoundException("文章不存在");
        }
        PostRevision revision = post.currentRevision;
        if (revision == null || revision.id == null
                || !revision.id.equals(prepared.revisionId())
                || post.version == null || !post.version.equals(prepared.postVersion())) {
            throw new com.biliwind.blog.common.exception.ConflictException(
                    "文章在翻译期间已被修改，请重试");
        }

        String targetKey = targetKeyForWrite(post, revision, prepared.targetLanguage());
        Map<String, String> nextTitle = new LinkedHashMap<>(post.title == null ? Map.of() : post.title);
        nextTitle.put(targetKey, translated.title());
        Map<String, String> nextSummary = new LinkedHashMap<>(post.summary == null ? Map.of() : post.summary);
        if (!translated.summary().isBlank()) {
            nextSummary.put(targetKey, translated.summary());
        }
        Map<String, String> nextAiSummary = copyLocalized(post.aiSummary);
        putIfPresent(nextAiSummary, targetKey, translated.aiSummary());
        Map<String, String> nextContent = new LinkedHashMap<>(revision.contentMarkdown);
        nextContent.put(targetKey, translated.contentMarkdown());
        nextContent = PostHelper.injectBlockIds(nextContent);
        Map<String, String> nextSeoTitle = copyLocalized(post.seoTitle);
        putIfPresent(nextSeoTitle, targetKey, translated.seoTitle());
        Map<String, String> nextSeoDescription = copyLocalized(post.seoDescription);
        putIfPresent(nextSeoDescription, targetKey, translated.seoDescription());
        Map<String, String> nextSeoKeywords = copyLocalized(post.seoKeywords);
        putIfPresent(nextSeoKeywords, targetKey, translated.seoKeywords());

        User operator = currentOperator(operatorId);
        PostRevision nextRevision = new PostRevision();
        nextRevision.post = post;
        nextRevision.title = nextTitle;
        nextRevision.contentMarkdown = nextContent;

        Map<String, ParagraphTranslationMeta> nextTranslations = new LinkedHashMap<>();
        if (revision.paragraphTranslations != null) {
            nextTranslations.putAll(revision.paragraphTranslations);
        }
        nextTranslations.put(targetKey, translated.updatedMeta());
        nextRevision.paragraphTranslations = nextTranslations;

        nextRevision.editorType = revision.editorType;
        nextRevision.revisionNumber = nextRevisionNumber(post.id);
        nextRevision.createdBy = operator;
        nextRevision.createdAt = OffsetDateTime.now();
        nextRevision.persist();

        boolean publishNow = post.status == PostStatus.PUBLISHED
                && sameRevision(post.publishedRevision, revision);
        post.currentRevision = nextRevision;
        if (publishNow) {
            post.publishedRevision = nextRevision;
        }
        post.title = nextTitle;
        post.summary = nextSummary;
        post.aiSummary = nextAiSummary.isEmpty() ? null : nextAiSummary;
        post.seoTitle = nextSeoTitle.isEmpty() ? null : nextSeoTitle;
        post.seoDescription = nextSeoDescription.isEmpty() ? null : nextSeoDescription;
        post.seoKeywords = nextSeoKeywords.isEmpty() ? null : nextSeoKeywords;
        post.updatedAt = OffsetDateTime.now();

        mediaService.syncPostReferences(post, nextContent);
        textTemplateService.syncPostReferences(post, nextContent);
        articleExternalLinkService.syncMarkdownLinks(post, nextContent);
        auditService.log("post", post.id, "ai_translation_saved", null,
                Map.of("sourceLanguage", prepared.sourceLanguage(),
                        "targetLanguage", prepared.targetLanguage(),
                        "revisionNumber", nextRevision.revisionNumber, "published", publishNow),
                null, operator.id);
        postAiMetadataService.record(post.id, nextRevision.id, "translate", translated.aiResult(),
                publishNow ? "PUBLISHED" : "DRAFT");
        esSyncEvent.fire(new PostSyncedEvent(post.id));
        adminPostEventService.broadcastPostUpdated(post, "AI_TRANSLATION");

        return new TranslatePostResult(post.id, post.slug, prepared.sourceLanguage(),
                prepared.targetLanguage(), true, false, publishNow,
                nextRevision.revisionNumber, "翻译完成",
                translated.title(), translated.summary(), translated.contentMarkdown());
    }

    private record PreparedTranslation(Long postId, String slug, String sourceLanguage,
                                       String targetLanguage, Long revisionId, int revisionNumber,
                                       Integer postVersion,
                                       boolean skipped, String skipMessage, boolean published,
                                       String sourceTitle, String sourceSummary, String sourceAiSummary,
                                       String sourceContent,
                                       String sourceSeoTitle, String sourceSeoDescription,
                                       String sourceSeoKeywords,
                                       boolean translateAiSummary,
                                       MarkdownParagraphHelper.IncrementalPrepResult prepResult) {
        TranslatePostResult skippedResult() {
            return new TranslatePostResult(postId, slug, null, targetLanguage, false, true,
                    published, revisionNumber, skipMessage, null, null, null);
        }
    }

    private record TranslatedFields(String title, String summary, String aiSummary,
                                    String contentMarkdown,
                                    String seoTitle, String seoDescription, String seoKeywords,
                                    ParagraphTranslationMeta updatedMeta,
                                    AiResult aiResult) {
    }

    private static void putIfPresent(Map<String, String> target, String key, String value) {
        if (value != null && !value.isBlank()) {
            target.put(key, value.trim());
        }
    }

    private static Map<String, String> copyLocalized(Map<String, String> values) {
        return new LinkedHashMap<>(values == null ? Map.of() : values);
    }

    private AiResult requestTranslation(String source, String target, Map<String, String> fields) {
        return requestTranslation(source, target, fields, List.of());
    }

    private AiResult requestTranslation(String source, String target, Map<String, String> fields,
                                        List<String> previousIssues) {
        String promptTemplate = previousIssues.isEmpty() ? null
                : TranslationPrompt.DEFAULT_PROMPT + "\n上一次译文未通过结构校验："
                + String.join("；", previousIssues) + "。请仅修正结构问题并重新输出完整 JSON。\n";
        try {
            AiResult result = aiManager.translate(source, target, fields, promptTemplate)
                    .toCompletableFuture()
                    .join();
            if (result == null) {
                throw new BadRequestException("AI 未返回翻译结果");
            }
            return result;
        } catch (CompletionException exception) {
            Throwable cause = exception.getCause() == null ? exception : exception.getCause();
            if (cause instanceof com.biliwind.blog.service.ai.AiRateLimitException rateLimit) {
                throw rateLimit;
            }
            if (cause instanceof com.biliwind.blog.service.ai.AiConcurrencyLimitException concurrency) {
                throw concurrency;
            }
            throw new BadRequestException("AI 翻译失败: " + safeMessage(cause));
        }
    }

    private TranslationItem toItem(Post post, String target) {
        PostRevision revision = post.currentRevision;
        Map<String, String> content = revision == null || revision.contentMarkdown == null
                ? Map.of() : revision.contentMarkdown;
        Set<String> languages = new LinkedHashSet<>();
        addLanguages(languages, post.title);
        addLanguages(languages, post.summary);
        addLanguages(languages, content);
        List<String> sorted = new ArrayList<>(languages);
        sorted.sort(String::compareTo);
        String source = resolveSourceLanguage(post, target, null);

        boolean translated = hasTranslation(post, target);
        ParagraphTranslationMeta meta = null;
        if (revision != null && revision.paragraphTranslations != null) {
            meta = revision.paragraphTranslations.get(target);
            if (meta == null) {
                for (Map.Entry<String, ParagraphTranslationMeta> entry : revision.paragraphTranslations.entrySet()) {
                    if (entry.getKey().equalsIgnoreCase(target)) {
                        meta = entry.getValue();
                        break;
                    }
                }
            }
        }
        boolean outdated = meta != null && meta.outdated();
        int outdatedParagraphs = meta != null ? meta.outdatedParagraphs() : 0;
        int totalParagraphs = meta != null ? meta.totalParagraphs() : 0;

        return new TranslationItem(post.id, post.slug, post.title,
                post.status == null ? PostStatus.DRAFT.getCode() : post.status.getCode(),
                post.publishedRevision != null,
                sameRevision(post.publishedRevision, revision),
                revision == null ? 0 : revision.revisionNumber,
                sorted, source, translated, outdated, outdatedParagraphs, totalParagraphs,
                post.publishedAt, post.updatedAt);
    }

    private void addLanguages(Set<String> languages, Map<String, String> values) {
        if (values == null) {
            return;
        }
        for (Map.Entry<String, String> entry : values.entrySet()) {
            if (entry.getKey() != null && entry.getValue() != null && !entry.getValue().isBlank()) {
                languages.add(entry.getKey());
            }
        }
    }

    private boolean hasTranslation(Post post, String target) {
        String title = LanguageHelper.lookupIgnoreCase(post.title, target);
        String content = post.currentRevision == null ? null
                : LanguageHelper.lookupIgnoreCase(post.currentRevision.contentMarkdown, target);
        return title != null && !title.isBlank() && content != null && !content.isBlank();
    }

    private String resolveSourceLanguage(Post post, String target, String requested) {
        if (requested != null && !requested.isBlank()) {
            String normalized = canonicalLanguage(normalizeLanguage(requested, "sourceLanguage"));
            if (!normalized.equalsIgnoreCase(target)) {
                return normalized;
            }
            throw new BadRequestException("源语言和目标语言不能相同");
        }
        String siteDefault = canonicalLanguage(languageSettingsService.defaultLanguage(null));
        String siteDefaultTitle = LanguageHelper.lookupIgnoreCase(post.title, siteDefault);
        String siteDefaultContent = post.currentRevision == null ? null
                : LanguageHelper.lookupIgnoreCase(post.currentRevision.contentMarkdown, siteDefault);
        if (!siteDefault.equalsIgnoreCase(target)
                && siteDefaultTitle != null && !siteDefaultTitle.isBlank()
                && siteDefaultContent != null && !siteDefaultContent.isBlank()) {
            return siteDefault;
        }
        Set<String> candidates = new LinkedHashSet<>();
        addLanguages(candidates, post.title);
        if (post.currentRevision != null) {
            addLanguages(candidates, post.currentRevision.contentMarkdown);
        }
        return candidates.stream()
                .filter(language -> !language.equalsIgnoreCase(target))
                .findFirst()
                .map(this::canonicalLanguage)
                .orElse(LanguageConstant.DEFAULT_LANG);
    }

    private String targetKeyForWrite(Post post, PostRevision revision, String target) {
        for (String key : languageKeys(post.title)) {
            if (key.equalsIgnoreCase(target)) {
                return key;
            }
        }
        if (revision != null && revision.contentMarkdown != null) {
            for (String key : revision.contentMarkdown.keySet()) {
                if (key != null && key.equalsIgnoreCase(target)) {
                    return key;
                }
            }
        }
        return target;
    }

    private Set<String> languageKeys(Map<String, String> values) {
        return values == null ? Set.of() : values.keySet();
    }

    private String findLanguageKey(Map<String, String> values, String language) {
        if (values == null) {
            return null;
        }
        for (String key : values.keySet()) {
            if (key != null && key.equalsIgnoreCase(language)) {
                return key;
            }
        }
        return null;
    }

    private String required(AiResult result, String field) {
        String value = result == null || result.contents == null ? null : result.contents.get(field);
        if (value == null || value.isBlank()) {
            throw new BadRequestException("AI 翻译结果缺少字段: " + field);
        }
        return value;
    }

    private String optional(AiResult result, String field) {
        String value = result == null || result.contents == null ? null : result.contents.get(field);
        return value == null ? "" : value;
    }

    public String defaultTargetLanguage() {
        return settings.textNonBlank(
                com.biliwind.blog.service.settings.SettingKey.AI_TRANSLATION, "defaultTargetLanguage").trim();
    }

    private String normalizeLanguage(String language, String field) {
        if (language == null || language.isBlank()) {
            throw new BadRequestException(field + " 不能为空");
        }
        String normalized = language.trim().replace('_', '-').toLowerCase(Locale.ROOT);
        if (!normalized.matches("^[a-z]{2,8}(?:-[a-z0-9]{2,8})*$")) {
            throw new BadRequestException(field + " 必须是有效的语言代码");
        }
        return normalized;
    }

    private String canonicalLanguage(String language) {
        String supported = LanguageHelper.normalizeToSupportedLang(language);
        return supported == null ? language : supported;
    }

    private boolean sameRevision(PostRevision left, PostRevision right) {
        return left != null && right != null && left.id != null && left.id.equals(right.id);
    }

    private int nextRevisionNumber(Long postId) {
        PostRevision latest = PostRevision.find("post.id = ?1 order by revisionNumber desc", postId).firstResult();
        return latest == null ? 1 : latest.revisionNumber + 1;
    }

    private User currentOperator(Long operatorId) {
        Long userId = operatorId != null ? operatorId : adminRequestContext.getUserId();
        User user = userId == null ? null
                : User.find("id = ?1 and status = 1 and deletedAt is null", userId).firstResult();
        if (user == null) {
            user = User.find("roleName = ?1 and status = 1 and deletedAt is null order by id asc", "ADMIN").firstResult();
            if (user == null) {
                user = User.find("status = 1 and deletedAt is null order by id asc").firstResult();
            }
        }
        if (user == null) {
            throw new BadRequestException("当前管理员不存在或已禁用");
        }
        return user;
    }

    private void bind(Query query, Map<String, Object> parameters) {
        parameters.forEach(query::setParameter);
    }

    private String safeMessage(Throwable error) {
        String message = error == null ? null : error.getMessage();
        if (message == null || message.isBlank()) {
            return "未知错误";
        }
        return message.length() > 300 ? message.substring(0, 300) : message;
    }
}
