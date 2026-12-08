package com.biliwind.blog.controller;

import com.biliwind.blog.common.helper.LanguageHelper;
import com.biliwind.blog.common.helper.PjaxHelper;
import com.biliwind.blog.common.helper.RegionVisibility;
import com.biliwind.blog.context.LanguageContext;
import com.biliwind.blog.context.PageIdentityContext;
import com.biliwind.blog.context.RegionContext;
import com.biliwind.blog.i18n.I18n;
import com.biliwind.blog.model.BlogRegion;
import com.biliwind.blog.model.Post;
import com.biliwind.blog.model.PostStatus;
import com.biliwind.blog.service.CanonicalUrlService;
import com.biliwind.blog.service.ConfigTemplateData;
import com.biliwind.blog.service.PageCachePolicy;
import com.biliwind.blog.service.PageIdentityService;
import com.biliwind.blog.service.PageRenderModel;
import com.biliwind.blog.service.PageRenderer;
import com.biliwind.blog.service.PageView;
import com.biliwind.blog.service.StructuredDataService;
import io.quarkus.panache.common.Page;
import io.quarkus.qute.TemplateData;
import io.quarkus.runtime.annotations.RegisterForReflection;
import jakarta.inject.Inject;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.Produces;
import jakarta.ws.rs.core.Context;
import jakarta.ws.rs.core.EntityTag;
import jakarta.ws.rs.core.HttpHeaders;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Request;
import jakarta.ws.rs.core.Response;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Full-site HTML archive page listing all public indexable articles grouped by year.
 * Gives web archivers (such as Wayback Machine) and crawlers a single one-hop
 * discovery index for every published post URL.
 */
@Path("/archives")
@io.smallrye.common.annotation.Blocking
public class ArchiveController {

    private static final int MAX_ARCHIVE_POSTS = 5000;

    @Inject
    PageRenderer pageRenderer;

    @Inject
    LanguageContext languageContext;

    @Inject
    RegionContext regionContext;

    @Inject
    CanonicalUrlService canonicalUrlService;

    @Inject
    PageIdentityService pageIdentityService;

    @Inject
    PageIdentityContext pageIdentityContext;

    @Inject
    StructuredDataService structuredDataService;

    @Inject
    I18n i18n;

    @GET
    @Produces(MediaType.TEXT_HTML)
    public Response archives(@Context HttpHeaders httpHeaders,
                             @Context Request request) {
        String language = languageContext.getLang();
        BlogRegion region = regionContext.getCurrentRegion();
        boolean pjaxRequest = PjaxHelper.isPjaxRequest(httpHeaders);

        pageIdentityContext.set(pageIdentityService.page("/archives", language));

        RegionVisibility.PositionalFilter regionFilter = RegionVisibility.jpqlFilter(2, region);
        List<Post> posts = Post.find(
                        "status = ?1 and deletedAt is null and visibility = 0 and publishedRevision is not null "
                                + "and id not in (select policy.postId from SeoPostPolicy policy where policy.noindex = true) "
                                + "and " + regionFilter.fragment()
                                + " order by publishedAt desc nulls last, createdAt desc, id desc",
                        PostStatus.PUBLISHED, regionFilter.regionPattern())
                .page(Page.ofSize(MAX_ARCHIVE_POSTS))
                .list();

        String defaultLang = canonicalUrlService.getDefaultLanguage();
        Map<String, List<ArchivePostItem>> grouped = new LinkedHashMap<>();
        for (Post post : posts) {
            if (post.publishedRevision == null || post.slug == null || post.slug.isBlank()) {
                continue;
            }
            String title = LanguageHelper.resolveLocalizedValue(post.publishedRevision.title, language);
            if (title == null || title.isBlank()) {
                title = post.slug;
            }
            String contentLanguage = LanguageHelper.resolveLocalizedLanguage(post.publishedRevision.title, language);
            String plainPath = "/post/" + encodeSlug(post.slug);
            String localizedHref = LanguageHelper.localizedPath(plainPath, contentLanguage, defaultLang);

            OffsetDateTime date = post.publishedAt != null ? post.publishedAt : post.createdAt;
            String year = date != null ? String.valueOf(date.getYear()) : i18n.t("archive.unknown_year");
            String dateIso = date != null ? date.toLocalDate().toString() : "";

            String categoryName = "";
            String categoryUrl = "";
            if (post.category != null && post.category.slug != null && !post.category.slug.isBlank()) {
                categoryName = LanguageHelper.resolveLocalizedValue(post.category.name, language);
                if (categoryName == null || categoryName.isBlank()) {
                    categoryName = post.category.slug;
                }
                categoryUrl = LanguageHelper.localizedPath(
                        "/category/" + encodeSlug(post.category.slug), language, defaultLang);
            }

            grouped.computeIfAbsent(year, ignored -> new ArrayList<>())
                    .add(new ArchivePostItem(post.slug, title, localizedHref, dateIso, categoryName, categoryUrl));
        }

        List<ArchiveYearGroup> yearGroups = grouped.entrySet().stream()
                .map(entry -> new ArchiveYearGroup(entry.getKey(), entry.getValue().size(), entry.getValue()))
                .toList();

        int totalPosts = yearGroups.stream().mapToInt(ArchiveYearGroup::count).sum();
        String pageTitle = i18n.t("archive.title");
        String pageDescription = i18n.t("archive.description");

        PageRenderModel model = new PageRenderModel()
                .put("language", language)
                .put("pjaxRequest", pjaxRequest)
                .put("pageTitle", pageTitle)
                .put("pageDescription", pageDescription)
                .put("navPath", ConfigTemplateData.siteNavRoot() + " / archives")
                .put("jsonLd", structuredDataService.collection(pageTitle, "/archives", language,
                        List.of(new StructuredDataService.Breadcrumb(pageTitle, "/archives"))))
                .put("totalPosts", totalPosts)
                .put("yearGroups", yearGroups)
                .put("pageIdentity", pageIdentityContext.get())
                .put("siteConfig", pageIdentityService.environmentFingerprint())
                .put("region", region.getCode())
                .put("requestLanguage", language);

        EntityTag etag = model.validator();
        Response.ResponseBuilder precondition = request.evaluatePreconditions(etag);
        if (precondition != null) {
            return PageCachePolicy.publicDocument(precondition, etag).build();
        }

        String renderedHtml = pageRenderer.render(PageView.ARCHIVE, httpHeaders, model).render();
        return PageCachePolicy.publicDocument(Response.ok(renderedHtml)
                        .type(MediaType.TEXT_HTML_TYPE.withCharset("UTF-8")), etag)
                .build();
    }

    private static String encodeSlug(String slug) {
        return URLEncoder.encode(slug, StandardCharsets.UTF_8).replace("+", "%20");
    }

    @TemplateData
    @RegisterForReflection
    public record ArchivePostItem(
            String slug,
            String title,
            String url,
            String dateIso,
            String categoryName,
            String categoryUrl
    ) {}

    @TemplateData
    @RegisterForReflection
    public record ArchiveYearGroup(
            String year,
            int count,
            List<ArchivePostItem> posts
    ) {}
}
