package com.biliwind.blog.controller;

import com.biliwind.blog.common.helper.PjaxHelper;
import com.biliwind.blog.context.LanguageContext;
import com.biliwind.blog.context.RegionContext;
import com.biliwind.blog.i18n.I18n;
import com.biliwind.blog.model.BlogRegion;
import com.biliwind.blog.model.Link;
import com.biliwind.blog.model.LinkType;
import com.biliwind.blog.service.PageRenderModel;
import com.biliwind.blog.service.PageRenderer;
import com.biliwind.blog.service.PageView;
import com.biliwind.blog.service.PublicCacheRefreshService;
import com.biliwind.blog.service.PublicCacheRefreshService.PublicLinkItem;
import com.biliwind.blog.service.StructuredDataService;
import com.biliwind.blog.service.link.LinkMonitorPolicy;
import io.quarkus.qute.Location;
import io.quarkus.qute.Template;
import io.quarkus.qute.TemplateInstance;
import jakarta.inject.Inject;
import jakarta.transaction.Transactional;
import jakarta.ws.rs.*;
import jakarta.ws.rs.core.Context;
import jakarta.ws.rs.core.HttpHeaders;
import jakarta.ws.rs.core.MediaType;

import java.util.List;

/**
 * Link page for PJAX testing.
 */
@Path("/link")
@io.smallrye.common.annotation.Blocking
public class LinkController {

    @Inject
    PageRenderer pageRenderer;

        @Inject
        LanguageContext languageContext;

    @Inject
    RegionContext regionContext;

    @Inject
    @Location("system/go.html")
    Template goTemplate;

    @Inject
    com.biliwind.blog.service.link.LinkPublicTokenService linkPublicTokenService;

    @Inject
    PublicCacheRefreshService publicCacheRefreshService;

    @Inject
    StructuredDataService structuredDataService;

    @Inject
    I18n i18n;

        @GET
        @Produces(MediaType.TEXT_HTML)
        public TemplateInstance index(
                        @Context HttpHeaders httpHeaders,
                        @QueryParam("type") String type) {
                return render(httpHeaders, type);
        }

    @GET
    @Path("/apply")
    @Produces(MediaType.TEXT_HTML)
    public TemplateInstance application(@Context HttpHeaders httpHeaders) {
        return pageRenderer.render(PageView.LINK_APPLY, httpHeaders, new PageRenderModel()
                .put("pjaxRequest", PjaxHelper.isPjaxRequest(httpHeaders))
                .put("pageTitle", i18n.t("link.apply_page.title"))
                .put("language", languageContext.getLang()));
    }

        private TemplateInstance render(HttpHeaders httpHeaders, String type) {
                BlogRegion region = regionContext.getCurrentRegion() == null
                        ? BlogRegion.GLOBAL : regionContext.getCurrentRegion();
                List<PublicLinkItem> eligibleLinks =
                        publicCacheRefreshService.findPublicLinks(region.getCode()).stream()
                                .filter(item -> item.type() != LinkType.TOOL_NAVIGATION)
                                .toList();
                List<PublicLinkItem> links;
            if (type == null || type.isBlank() || type.equalsIgnoreCase("All")) {
                links = eligibleLinks;
                } else {
                        LinkType linkType = parseLinkType(type);
                if (linkType != null && linkType != LinkType.EXTERNAL_ARTICLE && linkType != LinkType.TOOL_NAVIGATION) {
                                links = eligibleLinks.stream()
                                        .filter(item -> item.type() == linkType)
                                        .toList();
                        } else {
                    links = eligibleLinks;
                        }
                }

            // 只获取当前数据库中已存在的链接分类，且排除文章外部链接
            List<LinkType> activeTypes = eligibleLinks.stream()
                    .map(PublicLinkItem::type)
                    .distinct()
                    .toList();
                
            String lang = languageContext.getLang();
            String linkTitle = i18n.t("link.title");
            String jsonLd = structuredDataService.collection(
                    linkTitle,
                    "/link",
                    lang,
                    List.of(new StructuredDataService.Breadcrumb(linkTitle, "/link")));

                return pageRenderer.render(PageView.LINK, httpHeaders, new PageRenderModel()
                        .put("pjaxRequest", PjaxHelper.isPjaxRequest(httpHeaders))
                        .put("pageTitle", linkTitle)
                        .put("language", lang)
                        .put("jsonLd", jsonLd)
                        .put("linkTypes", activeTypes)
                        .put("currentType", type)
                        .put("links", links));
        }
        
        private LinkType parseLinkType(String type) {
            if (type == null || type.isBlank()) {
                return null;
            }
            // Try by enum name
            try {
                return LinkType.valueOf(type);
            } catch (IllegalArgumentException e) {
                // Fallback: search by code or legacy names
                if ("friend_links".equals(type)) {
                    return LinkType.FRIENDLY_LINK;
                } else if ("other_links".equals(type)) {
                    return LinkType.OTHER;
                }

                // Try parsing as code
                try {
                    short code = Short.parseShort(type);
                    return LinkType.fromCode(code);
                } catch (Exception ex) {
                    return null;
                }
            }
        }

    @GET
    @Path("/{id}")
    @Produces(MediaType.TEXT_HTML)
    public TemplateInstance detail(
            @Context HttpHeaders httpHeaders,
            @PathParam("id") Long id) {
        Link linkEntity = Link.findById(id);
        if (linkEntity == null || linkEntity.status != 1
                || !LinkMonitorPolicy.isVisibleOnPublicPage(linkEntity)
                || !LinkMonitorPolicy.isVisibleInRegion(linkEntity,
                regionContext.getCurrentRegion() == null ? BlogRegion.GLOBAL : regionContext.getCurrentRegion())) {
            throw new WebApplicationException(404);
        }

        String pageTitle = linkEntity.seoTitle;
        if (pageTitle == null || pageTitle.isBlank()) {
            pageTitle = linkEntity.name + " - " + i18n.t("link.detail.suffix");
        }

        String lang = languageContext.getLang();
        String linkTitle = i18n.t("link.title");
        String detailPath = "/link/" + linkEntity.id;
        String detailName = (linkEntity.name != null && !linkEntity.name.isBlank()) ? linkEntity.name : pageTitle;
        String jsonLd = structuredDataService.webPage(
                pageTitle,
                linkEntity.seoDescription,
                detailPath,
                lang,
                List.of(
                        new StructuredDataService.Breadcrumb(linkTitle, "/link"),
                        new StructuredDataService.Breadcrumb(detailName, detailPath)));

        return pageRenderer.render(PageView.LINK_DETAIL, httpHeaders, new PageRenderModel()
                .put("pjaxRequest", PjaxHelper.isPjaxRequest(httpHeaders))
                .put("pageTitle", pageTitle)
                .put("language", lang)
                .put("jsonLd", jsonLd)
                .put("seoTitle", linkEntity.seoTitle)
                .put("pageKeywords", linkEntity.seoKeywords)
                .put("pageDescription", linkEntity.seoDescription)
                .put("link", linkEntity));
    }

    @GET
    @Path("/go/{publicToken}")
    @Produces(MediaType.TEXT_HTML)
    @Transactional
    public TemplateInstance go(@PathParam("publicToken") String publicToken) {
        Link linkEntity = linkPublicTokenService.findByPublicToken(publicToken);
        if (linkEntity == null) {
            throw new WebApplicationException(404);
        }

        if (linkEntity.status != 1 || !LinkMonitorPolicy.isVisibleOnPublicPage(linkEntity)
                || !LinkMonitorPolicy.isVisibleInRegion(linkEntity,
                regionContext.getCurrentRegion() == null ? BlogRegion.GLOBAL : regionContext.getCurrentRegion())) {
            throw new WebApplicationException(404);
        }

        // 如果是直接跳转类型，则执行 302
        if (linkEntity.redirectType == 1) {
            throw new RedirectionException(jakarta.ws.rs.core.Response.Status.SEE_OTHER, java.net.URI.create(linkEntity.url));
        }

        String linkName = linkEntity.name;
        if (linkName == null || linkName.isBlank()) {
            linkName = i18n.t("link.go.default_site");
        }

        // 默认显示中间页
        return goTemplate
                .data("pageTitle", i18n.t("link.go.title_prefix") + " " + linkName)
                .data("language", languageContext.getLang())
                .data("targetUrl", linkEntity.url)
                .data("linkName", linkEntity.name);
    }

}
