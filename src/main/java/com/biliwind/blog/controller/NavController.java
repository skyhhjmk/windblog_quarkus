package com.biliwind.blog.controller;

import com.biliwind.blog.common.helper.PjaxHelper;
import com.biliwind.blog.context.LanguageContext;
import com.biliwind.blog.context.RegionContext;
import com.biliwind.blog.i18n.I18n;
import com.biliwind.blog.model.BlogRegion;
import com.biliwind.blog.model.LinkType;
import com.biliwind.blog.service.PageRenderModel;
import com.biliwind.blog.service.PageRenderer;
import com.biliwind.blog.service.PageView;
import com.biliwind.blog.service.PublicCacheRefreshService;
import com.biliwind.blog.service.PublicCacheRefreshService.PublicLinkItem;
import com.biliwind.blog.service.StructuredDataService;
import io.quarkus.qute.TemplateInstance;
import io.quarkus.runtime.annotations.RegisterForReflection;
import jakarta.inject.Inject;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.Produces;
import jakarta.ws.rs.core.Context;
import jakarta.ws.rs.core.HttpHeaders;
import jakarta.ws.rs.core.MediaType;

import java.net.URI;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * 链接导航页面：专门展示「工具导航」类别的链接。
 */
@Path("/nav")
@io.smallrye.common.annotation.Blocking
public class NavController {

    @Inject
    PageRenderer pageRenderer;

    @Inject
    LanguageContext languageContext;

    @Inject
    RegionContext regionContext;

    @Inject
    PublicCacheRefreshService publicCacheRefreshService;

    @Inject
    StructuredDataService structuredDataService;

    @Inject
    I18n i18n;

    @GET
    @Produces(MediaType.TEXT_HTML)
    public TemplateInstance index(@Context HttpHeaders httpHeaders) {
        BlogRegion region = regionContext.getCurrentRegion() == null
                ? BlogRegion.GLOBAL : regionContext.getCurrentRegion();
        List<PublicLinkItem> navLinks = publicCacheRefreshService.findPublicLinks(region.getCode()).stream()
                .filter(item -> item.type() == LinkType.TOOL_NAVIGATION)
                .toList();

        String defaultGroupName = i18n.t("nav.default_group");
        List<NavGroup> groups = buildGroups(navLinks, defaultGroupName);

        String lang = languageContext.getLang();
        String navTitle = i18n.t("nav.title");
        String jsonLd = structuredDataService.collection(
                navTitle,
                "/nav",
                lang,
                List.of(new StructuredDataService.Breadcrumb(navTitle, "/nav")));

        return pageRenderer.render(PageView.NAV, httpHeaders, new PageRenderModel()
                .put("pjaxRequest", PjaxHelper.isPjaxRequest(httpHeaders))
                .put("pageTitle", navTitle)
                .put("language", lang)
                .put("jsonLd", jsonLd)
                .put("navGroups", groups)
                .put("totalCount", navLinks.size()));
    }

    static List<NavGroup> buildGroups(List<PublicLinkItem> items, String defaultGroupName) {
        if (items == null || items.isEmpty()) {
            return List.of();
        }
        String fallbackGroup = (defaultGroupName == null || defaultGroupName.isBlank())
                ? "常用推荐" : defaultGroupName.trim();
        Map<String, List<NavLinkView>> grouped = new LinkedHashMap<>();
        List<NavLinkView> uncategorized = new ArrayList<>();

        for (PublicLinkItem item : items) {
            String rawGroup = item.navCategory() == null ? "" : item.navCategory().trim();
            if (rawGroup.isEmpty()) {
                uncategorized.add(toView(item, fallbackGroup));
            } else {
                grouped.computeIfAbsent(rawGroup, ignored -> new ArrayList<>())
                        .add(toView(item, rawGroup));
            }
        }
        if (!uncategorized.isEmpty()) {
            grouped.computeIfAbsent(fallbackGroup, ignored -> new ArrayList<>())
                    .addAll(uncategorized);
        }

        List<NavGroup> result = new ArrayList<>(grouped.size());
        int index = 0;
        for (Map.Entry<String, List<NavLinkView>> entry : grouped.entrySet()) {
            index++;
            result.add(new NavGroup("nav-group-" + index, entry.getKey(), List.copyOf(entry.getValue())));
        }
        return List.copyOf(result);
    }

    private static NavLinkView toView(PublicLinkItem item, String groupName) {
        String name = item.name() == null ? "" : item.name().trim();
        String url = item.url() == null ? "" : item.url().trim();
        short redirectType = item.redirectType();
        boolean isInternalDetail = redirectType == 4 && item.id() != null;
        String href;
        if (isInternalDetail) {
            href = "/link/" + item.id();
        } else if (redirectType == 2 && item.publicToken() != null && !item.publicToken().isBlank()) {
            href = "/link/go/" + item.publicToken();
        } else {
            href = url;
        }
        String target;
        if (isInternalDetail) {
            target = "_self";
        } else if (item.target() != null && !item.target().isBlank()) {
            target = item.target().trim();
        } else {
            target = "_blank";
        }

        return new NavLinkView(
                item.id() == null ? 0L : item.id(),
                name,
                url,
                href,
                target,
                isInternalDetail,
                item.icon() == null ? "" : item.icon().trim(),
                extractInitial(name, url),
                item.description() == null ? "" : item.description().trim(),
                extractHost(url),
                item.showUrl(),
                groupName,
                item.publicMonitorLabel() == null ? "" : item.publicMonitorLabel().trim(),
                redirectType);
    }

    static String extractHost(String url) {
        if (url == null || url.isBlank()) {
            return "";
        }
        try {
            URI uri = URI.create(url.trim());
            String host = uri.getHost();
            if (host == null || host.isBlank()) {
                return "";
            }
            return host.startsWith("www.") ? host.substring(4) : host;
        } catch (Exception ignored) {
            return "";
        }
    }

    static String extractInitial(String name, String url) {
        if (name != null && !name.isBlank()) {
            int codePoint = name.trim().codePointAt(0);
            return new String(Character.toChars(codePoint)).toUpperCase(Locale.ROOT);
        }
        String host = extractHost(url);
        if (!host.isEmpty()) {
            return host.substring(0, 1).toUpperCase(Locale.ROOT);
        }
        return "#";
    }

    @RegisterForReflection
    public record NavGroup(String key, String name, List<NavLinkView> items) {
    }

    @RegisterForReflection
    public record NavLinkView(
            long id,
            String name,
            String url,
            String href,
            String target,
            boolean isInternalDetail,
            String icon,
            String initial,
            String description,
            String host,
            boolean showUrl,
            String groupName,
            String publicMonitorLabel,
            short redirectType) {
    }
}
