package com.biliwind.blog.controller;

import com.biliwind.blog.context.LanguageContext;
import com.biliwind.blog.service.CanonicalUrlService;
import com.biliwind.blog.service.ConfigTemplateData;
import com.biliwind.blog.service.FaviconResolverService;
import com.biliwind.blog.service.FeedService;
import io.quarkus.arc.Arc;
import io.quarkus.qute.Location;
import io.quarkus.qute.Template;
import io.quarkus.qute.TemplateInstance;
import jakarta.inject.Inject;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.Produces;
import jakarta.ws.rs.core.MediaType;
import org.eclipse.microprofile.config.inject.ConfigProperty;

@Path("/")
@io.smallrye.common.annotation.Blocking
public class FeedController {

    private static final String OPENSEARCH_MEDIA_TYPE = "application/opensearchdescription+xml; charset=UTF-8";

    @Inject
    FeedService feedService;

    @Inject
    CanonicalUrlService canonicalUrlService;

    @Inject
    LanguageContext languageContext;

    @Inject
    FaviconResolverService faviconResolverService;

    @ConfigProperty(name = "blog.title")
    String blogTitle;

    @ConfigProperty(name = "blog.description")
    String blogDescription;

    @Inject
    @Location("feeds/sitemap-index.xml")
    Template sitemapIndexTemplate;

    @Inject
    @Location("feeds/sitemap-posts.xml")
    Template sitemapPostsTemplate;

    @Inject
    @Location("feeds/sitemap-pages.xml")
    Template sitemapPagesTemplate;

    @Inject
    @Location("feeds/sitemap-categories.xml")
    Template sitemapCategoriesTemplate;

    @Inject
    @Location("feeds/sitemap-tags.xml")
    Template sitemapTagsTemplate;

    @Inject
    @Location("feeds/sitemap-links.xml")
    Template sitemapLinksTemplate;

    @Inject
    @Location("feeds/rss.xml")
    Template rssTemplate;

    @Inject
    @Location("feeds/opensearch.xml")
    Template openSearchTemplate;

    @GET
    @Path("/sitemap.xml")
    @Produces(MediaType.APPLICATION_XML)
    public TemplateInstance sitemapIndex() {
        return sitemapIndexTemplate
                .data("baseUrl", feedService.getBaseUrl())
                .data("postPages", feedService.getPostSitemapPages())
                .data("categoryPages", feedService.getCategorySitemapPages())
                .data("tagPages", feedService.getTagSitemapPages())
                .data("linkPages", feedService.getLinkSitemapPages());
    }

    @GET
    @Path("/ads.txt")
    @Produces(MediaType.TEXT_PLAIN)
    public String adsTxt() {
        String publisherId = com.biliwind.blog.service.ConfigTemplateData.googleAdsensePublisherId();
        if (publisherId.isEmpty()) return "";
        return "google.com, " + publisherId.substring("ca-".length()) + ", DIRECT, f08c47fec0942fa0\n";
    }

    @GET
    @Path("/sitemap-posts.xml")
    @Produces(MediaType.APPLICATION_XML)
    public TemplateInstance sitemapPosts() {
        return sitemapPostsTemplate
                .data("baseUrl", feedService.getBaseUrl())
                .data("items", feedService.getPostSitemapUrls(1));
    }

    @GET
    @Path("/sitemap-posts-{page}.xml")
    @Produces(MediaType.APPLICATION_XML)
    public TemplateInstance sitemapPostsPage(@jakarta.ws.rs.PathParam("page") int page) {
        return sitemapPostsTemplate.data("items", feedService.getPostSitemapUrls(page));
    }

    @GET
    @Path("/sitemap-pages.xml")
    @Produces(MediaType.APPLICATION_XML)
    public TemplateInstance sitemapPages() {
        return sitemapPagesTemplate
                .data("items", feedService.getPageSitemapUrls());
    }

    @GET
    @Path("/sitemap-categories.xml")
    @Produces(MediaType.APPLICATION_XML)
    public TemplateInstance sitemapCategories() {
        return sitemapCategoriesTemplate
                .data("baseUrl", feedService.getBaseUrl())
                .data("items", feedService.getCategorySitemapUrls());
    }

    @GET
    @Path("/sitemap-tags.xml")
    @Produces(MediaType.APPLICATION_XML)
    public TemplateInstance sitemapTags() {
        return sitemapTagsTemplate
                .data("baseUrl", feedService.getBaseUrl())
                .data("items", feedService.getTagSitemapUrls());
    }

    @GET
    @Path("/sitemap-categories-{page}.xml")
    @Produces(MediaType.APPLICATION_XML)
    public TemplateInstance sitemapCategoriesPage(@jakarta.ws.rs.PathParam("page") int page) {
        return sitemapCategoriesTemplate.data("items", feedService.getCategorySitemapUrls(page));
    }

    @GET
    @Path("/sitemap-tags-{page}.xml")
    @Produces(MediaType.APPLICATION_XML)
    public TemplateInstance sitemapTagsPage(@jakarta.ws.rs.PathParam("page") int page) {
        return sitemapTagsTemplate.data("items", feedService.getTagSitemapUrls(page));
    }

    @GET
    @Path("/sitemap-links.xml")
    @Produces(MediaType.APPLICATION_XML)
    public TemplateInstance sitemapLinks() {
        return sitemapLinksTemplate
                .data("baseUrl", feedService.getBaseUrl())
                .data("items", feedService.getLinkSitemapUrls(1));
    }

    @GET
    @Path("/sitemap-links-{page}.xml")
    @Produces(MediaType.APPLICATION_XML)
    public TemplateInstance sitemapLinksPage(@jakarta.ws.rs.PathParam("page") int page) {
        return sitemapLinksTemplate
                .data("baseUrl", feedService.getBaseUrl())
                .data("items", feedService.getLinkSitemapUrls(page));
    }

    @GET
    @Path("/rss.xml")
    @Produces(MediaType.APPLICATION_XML)
    public TemplateInstance rss() {
        return rssTemplate
                .data("baseUrl", feedService.getBaseUrl())
                .data("blogTitle", blogTitle)
                .data("blogDescription", blogDescription)
                .data("feedLanguage", feedService.getCurrentLanguage())
                .data("feedHomeUrl", feedService.getHomeUrl())
                .data("lastBuildDate", feedService.getCurrentRfc822Date())
                .data("posts", feedService.getPublishedPosts());
    }

    @GET
    @Path("/feed")
    @Produces(MediaType.APPLICATION_XML)
    public TemplateInstance feed() {
        return rss();
    }

    @GET
    @Path("/opensearch.xml")
    @Produces(OPENSEARCH_MEDIA_TYPE)
    public TemplateInstance opensearch() {
        String shortName = firstNonBlank(
                Arc.container() != null ? ConfigTemplateData.siteTitle() : null,
                blogTitle,
                "WindBlog");
        String description = firstNonBlank(
                Arc.container() != null ? ConfigTemplateData.siteDescription() : null,
                blogDescription,
                shortName);
        String language = languageContext != null ? languageContext.getLang() : null;
        String searchTemplateUrl = canonicalUrlService.buildLocalizedPath("/search", language) + "?q={searchTerms}";
        String faviconUrl = resolveAbsoluteFaviconUrl();
        String faviconType = resolveFaviconMimeType(faviconUrl);
        return openSearchTemplate
                .data("shortName", shortName)
                .data("description", description)
                .data("searchTemplateUrl", searchTemplateUrl)
                .data("faviconUrl", faviconUrl)
                .data("faviconType", faviconType);
    }

    private String resolveAbsoluteFaviconUrl() {
        String raw = faviconResolverService != null ? faviconResolverService.resolveFaviconUrl() : "";
        String candidate = firstNonBlank(raw, "/favicon.svg");
        if (candidate.startsWith("http://") || candidate.startsWith("https://")) {
            return candidate;
        }
        return canonicalUrlService.buildPath(candidate);
    }

    private static String resolveFaviconMimeType(String url) {
        if (url == null || url.isBlank()) {
            return "";
        }
        String normalized = url.toLowerCase();
        int queryIdx = normalized.indexOf('?');
        if (queryIdx >= 0) {
            normalized = normalized.substring(0, queryIdx);
        }
        if (normalized.endsWith(".svg")) {
            return "image/svg+xml";
        }
        if (normalized.endsWith(".png")) {
            return "image/png";
        }
        if (normalized.endsWith(".ico")) {
            return "image/x-icon";
        }
        if (normalized.endsWith(".webp")) {
            return "image/webp";
        }
        if (normalized.endsWith(".jpg") || normalized.endsWith(".jpeg")) {
            return "image/jpeg";
        }
        return "";
    }

    private static String firstNonBlank(String... values) {
        for (String value : values) {
            if (value != null && !value.isBlank()) {
                return value.trim();
            }
        }
        return "";
    }

    @GET
    @Path("/robots.txt")
    @Produces(MediaType.TEXT_PLAIN)
    public String robots() {
        String baseUrl = feedService.getBaseUrl();
        StringBuilder sb = new StringBuilder();
        sb.append("User-agent: *\n")
                .append("Content-Signal: ai-train=yes, search=yes, ai-input=yes\n")
                .append("Allow: /\n")
                .append("Disallow: /admin\n")
                .append("Disallow: /api/\n")
                .append("Disallow: /q/\n")
                .append("\n")
                .append("User-agent: ia_archiver\n")
                .append("Allow: /\n")
                .append("Disallow: /admin\n")
                .append("Disallow: /api/\n")
                .append("Disallow: /q/\n")
                .append("\n")
                .append("Sitemap: ").append(baseUrl).append("/sitemap.xml\n");
        for (Integer page : feedService.getPostSitemapPages()) {
            sb.append("Sitemap: ").append(baseUrl).append("/sitemap-posts-").append(page).append(".xml\n");
        }
        return sb.toString();
    }
}
