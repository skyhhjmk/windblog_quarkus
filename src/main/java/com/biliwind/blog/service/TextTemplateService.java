package com.biliwind.blog.service;

import com.biliwind.blog.common.constant.LanguageConstant;
import com.biliwind.blog.common.exception.BadRequestException;
import com.biliwind.blog.common.exception.ConflictException;
import com.biliwind.blog.common.helper.LanguageHelper;
import com.biliwind.blog.common.helper.SlugHelper;
import com.biliwind.blog.common.helper.TextTemplateSyntaxHelper;
import com.biliwind.blog.common.helper.TextTemplateSyntaxHelper.ResolvedTemplate;
import com.biliwind.blog.common.helper.TextTemplateSyntaxHelper.TemplateReference;
import com.biliwind.blog.controller.api.admin.dto.AdminTextTemplateDtos;
import com.biliwind.blog.model.Post;
import com.biliwind.blog.model.PostRevision;
import com.biliwind.blog.model.PostTextTemplate;
import com.biliwind.blog.model.PostTextTemplateId;
import com.biliwind.blog.model.TextTemplate;
import com.biliwind.blog.model.User;
import com.biliwind.blog.service.edge.DataSyncEvent;
import com.biliwind.blog.service.edge.EdgeWriteGuard;
import com.biliwind.blog.service.edge.PostSyncedEvent;
import io.quarkus.hibernate.orm.panache.PanacheQuery;
import io.quarkus.panache.common.Page;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.event.Event;
import jakarta.enterprise.event.Observes;
import jakarta.enterprise.event.TransactionPhase;
import jakarta.inject.Inject;
import jakarta.transaction.Transactional;
import jakarta.ws.rs.NotFoundException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Deque;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

@ApplicationScoped
public class TextTemplateService {

    private static final Logger log = LoggerFactory.getLogger(TextTemplateService.class);
    private static final int MAX_SLUG_LENGTH = 120;
    private static final int MAX_NAME_LENGTH = 120;
    private static final int MAX_DESCRIPTION_LENGTH = 500;

    @Inject
    MediaManagementService mediaService;

    @Inject
    EdgeWriteGuard edgeWriteGuard;

    @Inject
    Event<PostSyncedEvent> postSyncedEvent;

    @Inject
    Event<DataSyncEvent> dataSyncEvent;

    private volatile TemplateCacheSnapshot cacheSnapshot;

    public void onDataChanged(@Observes(during = TransactionPhase.AFTER_SUCCESS) DataSyncEvent event) {
        if (event != null && "TEXT_TEMPLATE".equals(event.getEntityType())) {
            invalidateCache();
        }
    }

    public void invalidateCache() {
        cacheSnapshot = null;
    }

    public String expandTemplates(String content) {
        if (!TextTemplateSyntaxHelper.containsShortcode(content)) {
            return content == null ? "" : content;
        }
        TemplateCacheSnapshot snapshot = getSnapshot();
        return TextTemplateSyntaxHelper.expand(content, ref -> resolveFromSnapshot(snapshot, ref));
    }

    public Map<String, String> expandTemplatesMap(Map<String, String> contentMap) {
        if (contentMap == null || contentMap.isEmpty()) {
            return contentMap;
        }
        Map<String, String> expanded = new LinkedHashMap<>(contentMap.size());
        for (Map.Entry<String, String> entry : contentMap.entrySet()) {
            String value = entry.getValue();
            expanded.put(entry.getKey(), value == null ? null : expandTemplates(value));
        }
        return expanded;
    }

    @Transactional
    public AdminTextTemplateDtos.TextTemplateListResult listTemplates(
            int page,
            int pageSize,
            String keyword,
            String filter
    ) {
        int safePage = Math.max(page, 1);
        int safeSize = Math.max(1, Math.min(pageSize, 100));

        StringBuilder where = new StringBuilder("deletedAt is null");
        Map<String, Object> params = new HashMap<>();

        String normalizedFilter = filter == null ? "all" : filter.trim().toLowerCase(Locale.ROOT);
        if ("referenced".equals(normalizedFilter)) {
            where.append(" and id in (select ptt.template.id from PostTextTemplate ptt join ptt.post p where p.deletedAt is null)");
        } else if ("unreferenced".equals(normalizedFilter)) {
            where.append(" and id not in (select ptt.template.id from PostTextTemplate ptt join ptt.post p where p.deletedAt is null)");
        }

        if (keyword != null && !keyword.isBlank()) {
            String like = "%" + keyword.trim().toLowerCase(Locale.ROOT) + "%";
            where.append(" and (lower(name) like :kw or lower(slug) like :kw ")
                    .append("or lower(coalesce(description, '')) like :kw or lower(content) like :kw)");
            params.put("kw", like);
        }

        PanacheQuery<TextTemplate> query = params.isEmpty()
                ? TextTemplate.find(where + " order by updatedAt desc, id desc")
                : TextTemplate.find(where + " order by updatedAt desc, id desc", params);
        long total = query.count();
        List<TextTemplate> templates = query.page(Page.of(safePage - 1, safeSize)).list();

        List<Long> templateIds = new ArrayList<>(templates.size());
        for (TextTemplate template : templates) {
            templateIds.add(template.id);
        }

        Map<Long, List<PostTextTemplate>> refsByTemplate = loadReferencesByTemplateIds(templateIds);
        Map<Long, String> userNames = loadUserNames(templates);

        List<AdminTextTemplateDtos.TextTemplateItem> items = new ArrayList<>(templates.size());
        for (TextTemplate template : templates) {
            List<PostTextTemplate> refs = refsByTemplate.getOrDefault(template.id, Collections.emptyList());
            items.add(toDto(template, refs, userNames));
        }

        long totalTemplates = TextTemplate.count("deletedAt is null");
        long referencedTemplates = ((Number) TextTemplate.getEntityManager().createQuery(
                "select count(distinct ptt.template.id) from PostTextTemplate ptt "
                        + "join ptt.template t join ptt.post p "
                        + "where t.deletedAt is null and p.deletedAt is null")
                .getSingleResult()).longValue();
        long unreferencedTemplates = Math.max(0L, totalTemplates - referencedTemplates);

        return new AdminTextTemplateDtos.TextTemplateListResult(
                items,
                total,
                safePage,
                safeSize,
                totalTemplates,
                referencedTemplates,
                unreferencedTemplates
        );
    }

    @Transactional
    public AdminTextTemplateDtos.TextTemplateItem getTemplate(Long id) {
        TextTemplate template = mustFindActiveTemplate(id);
        List<PostTextTemplate> refs = loadReferencesByTemplateIds(List.of(template.id))
                .getOrDefault(template.id, Collections.emptyList());
        Map<Long, String> userNames = loadUserNames(List.of(template));
        return toDto(template, refs, userNames);
    }

    @Transactional
    public AdminTextTemplateDtos.TextTemplateItem createTemplate(
            AdminTextTemplateDtos.TextTemplateSaveRequest request,
            Long operatorId
    ) {
        edgeWriteGuard.rejectWriteOnEdge("创建文本模板");
        ValidatedFields fields = validateRequest(request, null);

        validateNoCircularReference(null, fields.slug(), fields.content());

        TextTemplate template = new TextTemplate();
        template.name = fields.name();
        template.slug = fields.slug();
        template.description = fields.description();
        template.content = fields.content();
        template.createdBy = operatorId;
        template.updatedBy = operatorId;
        template.persistAndFlush();

        invalidateCache();
        dataSyncEvent.fire(new DataSyncEvent("TEXT_TEMPLATE", template.id, "UPSERT"));

        Map<Long, String> userNames = loadUserNames(List.of(template));
        return toDto(template, Collections.emptyList(), userNames);
    }

    @Transactional
    public AdminTextTemplateDtos.TextTemplateUpdateResult updateTemplate(
            Long id,
            AdminTextTemplateDtos.TextTemplateSaveRequest request,
            Long operatorId
    ) {
        edgeWriteGuard.rejectWriteOnEdge("更新文本模板");
        TextTemplate template = mustFindActiveTemplate(id);
        ValidatedFields fields = validateRequest(request, template.id);

        validateNoCircularReference(template.id, fields.slug(), fields.content());

        template.name = fields.name();
        template.slug = fields.slug();
        template.description = fields.description();
        template.content = fields.content();
        template.updatedBy = operatorId;
        template.updatedAt = OffsetDateTime.now(ZoneOffset.UTC);
        template.flush();

        invalidateCache();

        Set<Long> affectedTemplateIds = collectReferencingTemplateIdsTransitive(template.id);
        List<Post> affectedPosts = findActiveReferencingPosts(affectedTemplateIds);
        dataSyncEvent.fire(new DataSyncEvent("TEXT_TEMPLATE", template.id, "UPSERT"));
        propagateChangesToPosts(affectedPosts);

        List<PostTextTemplate> refs = loadReferencesByTemplateIds(List.of(template.id))
                .getOrDefault(template.id, Collections.emptyList());
        Map<Long, String> userNames = loadUserNames(List.of(template));
        return new AdminTextTemplateDtos.TextTemplateUpdateResult(
                toDto(template, refs, userNames),
                affectedPosts.size()
        );
    }

    @Transactional
    public int deleteTemplate(Long id, boolean force, Long operatorId) {
        edgeWriteGuard.rejectWriteOnEdge("删除文本模板");
        TextTemplate template = mustFindActiveTemplate(id);

        List<PostTextTemplate> directRefs = loadReferencesByTemplateIds(List.of(template.id))
                .getOrDefault(template.id, Collections.emptyList());
        if (!force && !directRefs.isEmpty()) {
            throw new ConflictException(
                    "该模板正被 " + directRefs.size() + " 篇文章引用，请先解除引用或确认强制删除"
            );
        }

        Set<Long> affectedTemplateIds = collectReferencingTemplateIdsTransitive(template.id);
        List<Post> affectedPosts = findActiveReferencingPosts(affectedTemplateIds);

        template.deletedAt = OffsetDateTime.now(ZoneOffset.UTC);
        template.updatedBy = operatorId;
        template.updatedAt = OffsetDateTime.now(ZoneOffset.UTC);
        PostTextTemplate.delete("template.id = ?1", template.id);
        template.flush();

        invalidateCache();
        dataSyncEvent.fire(new DataSyncEvent("TEXT_TEMPLATE", template.id, "DELETE"));
        propagateChangesToPosts(affectedPosts);
        return affectedPosts.size();
    }

    @Transactional
    public void syncPostReferences(Post post, Map<String, String> contentMap) {
        if (post == null || post.id == null) {
            return;
        }
        PostTextTemplate.delete("post.id = ?1", post.id);
        if (post.deletedAt != null || contentMap == null || contentMap.isEmpty()) {
            return;
        }

        TemplateIndex index = loadActiveTemplateIndex();
        if (index.byId().isEmpty()) {
            return;
        }

        Map<Long, Integer> counts = countTemplateReferences(contentMap, index);
        for (Map.Entry<Long, Integer> entry : counts.entrySet()) {
            TextTemplate template = index.byId().get(entry.getKey());
            if (template == null) {
                continue;
            }
            persistReference(post, template, entry.getValue());
        }
    }

    @Transactional
    public void removePostReferences(Long postId) {
        if (postId == null) {
            return;
        }
        PostTextTemplate.delete("post.id = ?1", postId);
    }

    @Transactional
    public AdminTextTemplateDtos.TextTemplateScanResult rebuildReferences() {
        edgeWriteGuard.rejectWriteOnEdge("重建文本模板引用统计");
        PostTextTemplate.deleteAll();

        TemplateIndex index = loadActiveTemplateIndex();
        List<Post> posts = Post.list("deletedAt is null");

        long postsScanned = 0L;
        long referencesCreated = 0L;
        Set<Long> referencedTemplateIds = new HashSet<>();

        for (Post post : posts) {
            PostRevision revision = post.currentRevision;
            if (revision == null || revision.contentMarkdown == null || revision.contentMarkdown.isEmpty()) {
                continue;
            }
            postsScanned++;
            Map<Long, Integer> counts = countTemplateReferences(revision.contentMarkdown, index);
            for (Map.Entry<Long, Integer> entry : counts.entrySet()) {
                TextTemplate template = index.byId().get(entry.getKey());
                if (template == null) {
                    continue;
                }
                persistReference(post, template, entry.getValue());
                referencesCreated++;
                referencedTemplateIds.add(template.id);
            }
        }

        long unreferenced = Math.max(0L, index.byId().size() - referencedTemplateIds.size());
        return new AdminTextTemplateDtos.TextTemplateScanResult(postsScanned, referencesCreated, unreferenced);
    }

    private void propagateChangesToPosts(List<Post> affectedPosts) {
        for (Post post : affectedPosts) {
            if (post == null || post.id == null || post.deletedAt != null) {
                continue;
            }
            if (post.currentRevision != null) {
                try {
                    syncPostReferences(post, post.currentRevision.contentMarkdown);
                } catch (RuntimeException e) {
                    log.warn("同步受影响文章的模板引用失败: postId={}", post.id, e);
                }
                try {
                    mediaService.syncPostReferences(post, post.currentRevision.contentMarkdown);
                } catch (RuntimeException e) {
                    log.warn("同步受影响文章的媒体引用失败: postId={}", post.id, e);
                }
            }
            postSyncedEvent.fire(new PostSyncedEvent(post.id));
        }
    }

    private Map<Long, Integer> countTemplateReferences(Map<String, String> contentMap, TemplateIndex index) {
        Map<Long, Integer> counts = new LinkedHashMap<>();
        for (String value : contentMap.values()) {
            if (!TextTemplateSyntaxHelper.containsShortcode(value)) {
                continue;
            }
            accumulateReferences(value, index, counts, new LinkedHashSet<>(), 0);
        }
        return counts;
    }

    private void accumulateReferences(
            String content,
            TemplateIndex index,
            Map<Long, Integer> counts,
            Set<Long> visiting,
            int depth
    ) {
        if (depth >= TextTemplateSyntaxHelper.DEFAULT_MAX_DEPTH || !TextTemplateSyntaxHelper.containsShortcode(content)) {
            return;
        }
        List<TemplateReference> refs = TextTemplateSyntaxHelper.extractReferences(content);
        for (TemplateReference ref : refs) {
            TextTemplate template = resolveEntity(index, ref);
            if (template == null || template.id == null) {
                continue;
            }
            counts.merge(template.id, 1, Integer::sum);
            if (visiting.add(template.id)) {
                try {
                    accumulateReferences(template.content, index, counts, visiting, depth + 1);
                } finally {
                    visiting.remove(template.id);
                }
            }
        }
    }

    private Set<Long> collectReferencingTemplateIdsTransitive(Long rootTemplateId) {
        Set<Long> affected = new LinkedHashSet<>();
        affected.add(rootTemplateId);

        List<TextTemplate> activeTemplates = TextTemplate.list("deletedAt is null");
        Map<Long, TextTemplate> byId = new HashMap<>();
        Map<String, TextTemplate> bySlug = new HashMap<>();
        for (TextTemplate t : activeTemplates) {
            byId.put(t.id, t);
            if (t.slug != null && !t.slug.isBlank()) {
                bySlug.put(t.slug.toLowerCase(Locale.ROOT), t);
            }
        }

        // Map childTemplateId -> parent template IDs that reference it.
        Map<Long, Set<Long>> reverseDeps = new HashMap<>();
        for (TextTemplate parent : activeTemplates) {
            for (TemplateReference ref : TextTemplateSyntaxHelper.extractReferences(parent.content)) {
                TextTemplate child = ref.id() != null
                        ? byId.get(ref.id())
                        : (ref.slug() != null ? bySlug.get(ref.slug().toLowerCase(Locale.ROOT)) : null);
                if (child != null && child.id != null) {
                    reverseDeps.computeIfAbsent(child.id, ignored -> new HashSet<>()).add(parent.id);
                }
            }
        }

        Deque<Long> queue = new ArrayDeque<>();
        queue.add(rootTemplateId);
        while (!queue.isEmpty()) {
            Long current = queue.poll();
            Set<Long> parents = reverseDeps.get(current);
            if (parents == null) {
                continue;
            }
            for (Long parentId : parents) {
                if (affected.add(parentId)) {
                    queue.add(parentId);
                }
            }
        }
        return affected;
    }

    private List<Post> findActiveReferencingPosts(Set<Long> templateIds) {
        if (templateIds == null || templateIds.isEmpty()) {
            return Collections.emptyList();
        }
        List<PostTextTemplate> rows = PostTextTemplate.find(
                "select ptt from PostTextTemplate ptt join fetch ptt.post p "
                        + "where ptt.template.id in ?1 and p.deletedAt is null",
                templateIds
        ).list();
        Map<Long, Post> distinct = new LinkedHashMap<>();
        for (PostTextTemplate row : rows) {
            if (row.post != null && row.post.id != null) {
                distinct.putIfAbsent(row.post.id, row.post);
            }
        }
        return new ArrayList<>(distinct.values());
    }

    private void validateNoCircularReference(Long selfId, String selfSlug, String newContent) {
        if (!TextTemplateSyntaxHelper.containsShortcode(newContent)) {
            return;
        }
        List<TextTemplate> activeTemplates = TextTemplate.list("deletedAt is null");
        Map<Long, TemplateSnapshot> byId = new HashMap<>();
        Map<String, TemplateSnapshot> bySlug = new HashMap<>();
        for (TextTemplate t : activeTemplates) {
            if (selfId != null && selfId.equals(t.id)) {
                continue;
            }
            TemplateSnapshot snap = new TemplateSnapshot(t.id, t.slug, t.content);
            byId.put(t.id, snap);
            if (t.slug != null && !t.slug.isBlank()) {
                bySlug.put(t.slug.toLowerCase(Locale.ROOT), snap);
            }
        }

        String normalizedSelfSlug = selfSlug == null ? null : selfSlug.toLowerCase(Locale.ROOT);
        long sentinelId = selfId != null ? selfId : -1L;
        TemplateSnapshot selfSnap = new TemplateSnapshot(sentinelId, normalizedSelfSlug, newContent);
        byId.put(sentinelId, selfSnap);
        if (normalizedSelfSlug != null && !normalizedSelfSlug.isBlank()) {
            bySlug.put(normalizedSelfSlug, selfSnap);
        }

        if (hasCycleFrom(sentinelId, newContent, byId, bySlug, new HashSet<>())) {
            throw new BadRequestException("模板内容存在循环引用，请移除循环嵌套后再保存");
        }
    }

    private boolean hasCycleFrom(
            long targetSelfId,
            String content,
            Map<Long, TemplateSnapshot> byId,
            Map<String, TemplateSnapshot> bySlug,
            Set<Long> visiting
    ) {
        if (!TextTemplateSyntaxHelper.containsShortcode(content)) {
            return false;
        }
        for (TemplateReference ref : TextTemplateSyntaxHelper.extractReferences(content)) {
            TemplateSnapshot next = ref.id() != null
                    ? byId.get(ref.id())
                    : (ref.slug() != null ? bySlug.get(ref.slug().toLowerCase(Locale.ROOT)) : null);
            if (next == null) {
                continue;
            }
            if (next.id() == targetSelfId) {
                return true;
            }
            if (visiting.add(next.id())) {
                try {
                    if (hasCycleFrom(targetSelfId, next.content(), byId, bySlug, visiting)) {
                        return true;
                    }
                } finally {
                    visiting.remove(next.id());
                }
            }
        }
        return false;
    }

    private ValidatedFields validateRequest(
            AdminTextTemplateDtos.TextTemplateSaveRequest request,
            Long excludeId
    ) {
        if (request == null) {
            throw new BadRequestException("缺少模板参数");
        }
        String name = request.name() == null ? "" : request.name().trim();
        if (name.isEmpty()) {
            throw new BadRequestException("模板名称不能为空");
        }
        if (name.length() > MAX_NAME_LENGTH) {
            throw new BadRequestException("模板名称不能超过 " + MAX_NAME_LENGTH + " 个字符");
        }

        String content = request.content() == null ? "" : request.content();
        if (content.trim().isEmpty()) {
            throw new BadRequestException("模板内容不能为空");
        }

        String description = request.description() == null ? null : request.description().trim();
        if (description != null && description.isEmpty()) {
            description = null;
        }
        if (description != null && description.length() > MAX_DESCRIPTION_LENGTH) {
            throw new BadRequestException("模板描述不能超过 " + MAX_DESCRIPTION_LENGTH + " 个字符");
        }

        boolean explicitSlug = request.slug() != null && !request.slug().trim().isEmpty();
        String slug;
        if (explicitSlug) {
            slug = normalizeSlug(request.slug().trim());
            if (slug.isEmpty()) {
                throw new BadRequestException("模板标识只能包含字母、数字、连字符或下划线");
            }
            if (slugExists(slug, excludeId)) {
                throw new ConflictException("模板标识 slug 已存在");
            }
        } else {
            String base = normalizeSlug(SlugHelper.slugify(name));
            if (base.isEmpty()) {
                base = "tpl-" + UUID.randomUUID().toString().replace("-", "").substring(0, 8);
            }
            slug = ensureUniqueSlug(base, excludeId);
        }

        return new ValidatedFields(name, slug, description, content);
    }

    private String normalizeSlug(String raw) {
        if (raw == null || raw.isBlank()) {
            return "";
        }
        String cleaned = raw.trim()
                .toLowerCase(Locale.ROOT)
                .replaceAll("[^a-z0-9_-]+", "-")
                .replaceAll("^-+|-+$", "");
        if (cleaned.length() > MAX_SLUG_LENGTH) {
            cleaned = cleaned.substring(0, MAX_SLUG_LENGTH).replaceAll("-+$", "");
        }
        return cleaned;
    }

    private String ensureUniqueSlug(String base, Long excludeId) {
        if (!slugExists(base, excludeId)) {
            return base;
        }
        for (int suffix = 2; suffix < 1000; suffix++) {
            String tail = "-" + suffix;
            int maxBase = Math.max(1, MAX_SLUG_LENGTH - tail.length());
            String candidate = (base.length() > maxBase ? base.substring(0, maxBase) : base) + tail;
            if (!slugExists(candidate, excludeId)) {
                return candidate;
            }
        }
        return "tpl-" + UUID.randomUUID().toString().replace("-", "").substring(0, 8);
    }

    private boolean slugExists(String slug, Long excludeId) {
        if (excludeId == null) {
            return TextTemplate.count("deletedAt is null and slug = ?1", slug) > 0;
        }
        return TextTemplate.count("deletedAt is null and slug = ?1 and id <> ?2", slug, excludeId) > 0;
    }

    private TextTemplate mustFindActiveTemplate(Long id) {
        if (id == null) {
            throw new NotFoundException("文本模板不存在");
        }
        TextTemplate template = TextTemplate.find("id = ?1 and deletedAt is null", id).firstResult();
        if (template == null) {
            throw new NotFoundException("文本模板不存在");
        }
        return template;
    }

    private void persistReference(Post post, TextTemplate template, int occurrenceCount) {
        PostTextTemplate entry = new PostTextTemplate();
        entry.id = new PostTextTemplateId(post.id, template.id);
        entry.post = post;
        entry.template = template;
        entry.occurrenceCount = Math.max(1, occurrenceCount);
        entry.persist();
    }

    private Map<Long, List<PostTextTemplate>> loadReferencesByTemplateIds(List<Long> templateIds) {
        if (templateIds == null || templateIds.isEmpty()) {
            return Collections.emptyMap();
        }
        List<PostTextTemplate> rows = PostTextTemplate.find(
                "select ptt from PostTextTemplate ptt join fetch ptt.post p "
                        + "where ptt.template.id in ?1 and p.deletedAt is null "
                        + "order by ptt.updatedAt desc",
                templateIds
        ).list();
        Map<Long, List<PostTextTemplate>> grouped = new HashMap<>();
        for (PostTextTemplate row : rows) {
            if (row.template != null && row.template.id != null) {
                grouped.computeIfAbsent(row.template.id, ignored -> new ArrayList<>()).add(row);
            }
        }
        return grouped;
    }

    private Map<Long, String> loadUserNames(List<TextTemplate> templates) {
        Set<Long> userIds = new HashSet<>();
        for (TextTemplate template : templates) {
            if (template.createdBy != null) {
                userIds.add(template.createdBy);
            }
            if (template.updatedBy != null) {
                userIds.add(template.updatedBy);
            }
        }
        if (userIds.isEmpty()) {
            return Collections.emptyMap();
        }
        List<User> users = User.list("id in ?1", userIds);
        Map<Long, String> names = new HashMap<>(users.size());
        for (User user : users) {
            String display = (user.nickname != null && !user.nickname.isBlank())
                    ? user.nickname
                    : user.username;
            names.put(user.id, display == null ? "" : display);
        }
        return names;
    }

    private AdminTextTemplateDtos.TextTemplateItem toDto(
            TextTemplate template,
            List<PostTextTemplate> refs,
            Map<Long, String> userNames
    ) {
        List<AdminTextTemplateDtos.TextTemplateReferenceItem> referenceItems = new ArrayList<>(refs.size());
        int totalOccurrences = 0;
        for (PostTextTemplate ref : refs) {
            Post post = ref.post;
            if (post == null) {
                continue;
            }
            int occ = Math.max(1, ref.occurrenceCount);
            totalOccurrences += occ;
            String postTitle = LanguageHelper.resolveLocalizedValue(post.title, LanguageConstant.DEFAULT_LANG);
            if (postTitle == null || postTitle.isBlank()) {
                postTitle = post.slug == null ? ("#" + post.id) : post.slug;
            }
            referenceItems.add(new AdminTextTemplateDtos.TextTemplateReferenceItem(
                    post.id,
                    post.slug == null ? "" : post.slug,
                    postTitle,
                    post.status == null ? "DRAFT" : post.status.name(),
                    occ,
                    ref.updatedAt != null ? ref.updatedAt : ref.createdAt
            ));
        }

        return new AdminTextTemplateDtos.TextTemplateItem(
                template.id,
                template.name,
                template.slug,
                template.description,
                template.content,
                template.createdBy,
                template.createdBy == null ? null : userNames.get(template.createdBy),
                template.updatedBy,
                template.updatedBy == null ? null : userNames.get(template.updatedBy),
                template.createdAt,
                template.updatedAt,
                !referenceItems.isEmpty(),
                referenceItems.size(),
                totalOccurrences,
                referenceItems
        );
    }

    private TemplateIndex loadActiveTemplateIndex() {
        List<TextTemplate> active = TextTemplate.list("deletedAt is null");
        Map<Long, TextTemplate> byId = new LinkedHashMap<>(active.size());
        Map<String, TextTemplate> bySlug = new HashMap<>(active.size());
        for (TextTemplate template : active) {
            byId.put(template.id, template);
            if (template.slug != null && !template.slug.isBlank()) {
                bySlug.put(template.slug.toLowerCase(Locale.ROOT), template);
            }
        }
        return new TemplateIndex(byId, bySlug);
    }

    private TextTemplate resolveEntity(TemplateIndex index, TemplateReference ref) {
        if (ref == null) {
            return null;
        }
        if (ref.id() != null) {
            return index.byId().get(ref.id());
        }
        if (ref.slug() != null && !ref.slug().isBlank()) {
            return index.bySlug().get(ref.slug().toLowerCase(Locale.ROOT));
        }
        return null;
    }

    private TemplateCacheSnapshot getSnapshot() {
        TemplateCacheSnapshot current = cacheSnapshot;
        if (current != null) {
            return current;
        }
        synchronized (this) {
            current = cacheSnapshot;
            if (current != null) {
                return current;
            }
            try {
                List<TextTemplate> active = TextTemplate.list("deletedAt is null");
                Map<Long, TemplateSnapshot> byId = new HashMap<>(active.size());
                Map<String, TemplateSnapshot> bySlug = new HashMap<>(active.size());
                for (TextTemplate template : active) {
                    TemplateSnapshot snap = new TemplateSnapshot(template.id, template.slug, template.content);
                    byId.put(template.id, snap);
                    if (template.slug != null && !template.slug.isBlank()) {
                        bySlug.put(template.slug.toLowerCase(Locale.ROOT), snap);
                    }
                }
                TemplateCacheSnapshot loaded = new TemplateCacheSnapshot(
                        Collections.unmodifiableMap(byId),
                        Collections.unmodifiableMap(bySlug)
                );
                cacheSnapshot = loaded;
                return loaded;
            } catch (RuntimeException e) {
                log.debug("无法加载文本模板缓存（可能处于无数据库会话上下文）", e);
                return TemplateCacheSnapshot.EMPTY;
            }
        }
    }

    private ResolvedTemplate resolveFromSnapshot(TemplateCacheSnapshot snapshot, TemplateReference ref) {
        if (snapshot == null || ref == null) {
            return null;
        }
        TemplateSnapshot found = ref.id() != null
                ? snapshot.byId().get(ref.id())
                : (ref.slug() != null ? snapshot.bySlug().get(ref.slug().toLowerCase(Locale.ROOT)) : null);
        if (found == null) {
            return null;
        }
        return new ResolvedTemplate(found.id(), found.content());
    }

    private record ValidatedFields(String name, String slug, String description, String content) {
    }

    private record TemplateSnapshot(Long id, String slug, String content) {
    }

    private record TemplateCacheSnapshot(
            Map<Long, TemplateSnapshot> byId,
            Map<String, TemplateSnapshot> bySlug
    ) {
        private static final TemplateCacheSnapshot EMPTY =
                new TemplateCacheSnapshot(Collections.emptyMap(), Collections.emptyMap());
    }

    private record TemplateIndex(
            Map<Long, TextTemplate> byId,
            Map<String, TextTemplate> bySlug
    ) {
    }
}
