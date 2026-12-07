package com.biliwind.blog.service;

import com.biliwind.blog.common.helper.LanguageHelper;
import com.biliwind.blog.context.LanguageContext;
import com.biliwind.blog.i18n.I18n;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import com.biliwind.blog.service.settings.SettingKey;
import com.biliwind.blog.service.settings.SettingsReader;
import org.jboss.logging.Logger;
import org.jsoup.Jsoup;

import java.net.URI;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;

/** Builds public metadata only; never loads a protected revision or private author account. */
@ApplicationScoped
public class StructuredDataService {
    private static final Logger LOG = Logger.getLogger(StructuredDataService.class);

    @Inject ObjectMapper mapper;
    @Inject SettingsReader settings;
    @Inject CanonicalUrlService canonicalUrlService;
    @Inject LanguageContext languageContext;
    @Inject I18n i18n;
    @Inject com.biliwind.blog.service.og.OgImageService ogImageService;

    public record Breadcrumb(String name, String path) {}

    public record FaqItem(String question, String answer) {}

    public String home(int page, String language) {
        String home = canonicalUrlService.buildPath(localizePath("/"));
        if (page > 1) {
            String title = homePageTitle(page);
            String path = "/page/" + page;
            return collection(title, path, language, List.of(new Breadcrumb(title, path)));
        }
        ObjectNode website = node("WebSite", home + "#website");
        website.put("url", home);
        website.put("name", siteName());
        website.put("description", settings.text(SettingKey.SITE_INFO, "description"));
        website.put("inLanguage", language);
        website.putObject("publisher").put("@id", home + "#publisher");
        return graph(List.of(website, publisher()));
    }

    public String collection(String title, String path, String language, List<Breadcrumb> trail) {
        String url = canonicalUrlService.buildPath(localizePath(path));
        ObjectNode page = node("CollectionPage", url + "#webpage");
        page.put("url", url);
        page.put("name", title);
        page.put("inLanguage", language);
        page.putObject("breadcrumb").put("@id", url + "#breadcrumb");
        List<Breadcrumb> completeTrail = new ArrayList<>(trail);
        String base = canonicalUrlService.buildPath("/");
        String lastUrl = completeTrail.isEmpty() ? null
                : absoluteUrl(localizePath(completeTrail.getLast().path()), base);
        // Imported category paths may omit the current category or resolve no ancestors.
        if (!absoluteUrl(url, base).equals(lastUrl)) {
            completeTrail.add(new Breadcrumb(title, url));
        }
        return graph(List.of(page, breadcrumb(url, completeTrail)));
    }

    public String webPage(String title, String description, String path, String language, List<Breadcrumb> trail) {
        String url = canonicalUrlService.buildPath(localizePath(path));
        ObjectNode page = node("WebPage", url + "#webpage");
        page.put("url", url);
        page.put("name", title);
        if (description != null && !description.isBlank()) {
            page.put("description", description.strip());
        }
        page.put("inLanguage", language);
        page.putObject("breadcrumb").put("@id", url + "#breadcrumb");
        List<Breadcrumb> completeTrail = new ArrayList<>(trail);
        String base = canonicalUrlService.buildPath("/");
        String lastUrl = completeTrail.isEmpty() ? null
                : absoluteUrl(localizePath(completeTrail.getLast().path()), base);
        if (!absoluteUrl(url, base).equals(lastUrl)) {
            completeTrail.add(new Breadcrumb(title, url));
        }
        return graph(List.of(page, breadcrumb(url, completeTrail)));
    }

    public String toolApplication(String name, String description, String path,
                                  String language, String toolsIndexLabel) {
        return toolApplication(name, description, path, language, toolsIndexLabel,
                "DeveloperApplication", null, List.of(), List.of());
    }

    public String toolApplication(String name, String description, String path,
                                  String language, String toolsIndexLabel,
                                  String applicationCategory, String keywords,
                                  List<String> featureList, List<FaqItem> faqs) {
        String url = canonicalUrlService.buildPath(localizePath(path));
        ObjectNode app = node("WebApplication", url + "#webapp");
        app.put("url", url);
        app.put("name", name);
        app.put("description", description == null ? "" : description);
        app.put("inLanguage", language);
        app.put("applicationCategory",
                (applicationCategory == null || applicationCategory.isBlank()) ? "DeveloperApplication" : applicationCategory);
        app.put("operatingSystem", "All");
        app.put("browserRequirements", "Requires JavaScript. Modern HTML5 browser.");
        app.put("isAccessibleForFree", true);
        if (keywords != null && !keywords.isBlank()) {
            app.put("keywords", keywords);
        }
        if (featureList != null && !featureList.isEmpty()) {
            ArrayNode features = app.putArray("featureList");
            for (String feature : featureList) {
                if (feature != null && !feature.isBlank()) {
                    features.add(feature);
                }
            }
        }
        ObjectNode offers = app.putObject("offers");
        offers.put("@type", "Offer");
        offers.put("price", "0");
        offers.put("priceCurrency", "USD");
        ObjectNode pub = publisher();
        app.putObject("publisher").put("@id", pub.path("@id").asText());

        List<Breadcrumb> trail = List.of(
                new Breadcrumb(toolsIndexLabel, "/tools"),
                new Breadcrumb(name, path)
        );
        List<ObjectNode> nodes = new ArrayList<>();
        nodes.add(app);
        nodes.add(pub);
        nodes.add(breadcrumb(url, trail));
        if (faqs != null && !faqs.isEmpty()) {
            ObjectNode faqPage = node("FAQPage", url + "#faq");
            faqPage.put("url", url);
            faqPage.put("inLanguage", language);
            ArrayNode mainEntity = faqPage.putArray("mainEntity");
            for (FaqItem item : faqs) {
                if (item == null || item.question() == null || item.question().isBlank()
                        || item.answer() == null || item.answer().isBlank()) {
                    continue;
                }
                ObjectNode question = mapper.createObjectNode();
                question.put("@type", "Question");
                question.put("name", item.question());
                ObjectNode answer = question.putObject("acceptedAnswer");
                answer.put("@type", "Answer");
                answer.put("text", item.answer());
                mainEntity.add(question);
            }
            if (!mainEntity.isEmpty()) {
                nodes.add(faqPage);
            }
        }
        return graph(nodes);
    }

    public String article(PublicCacheRefreshService.PublicPostSnapshot snapshot, String title,
                          String description, String canonicalUrl, String language, String publicHtml) {
        ObjectNode article = node("BlogPosting", canonicalUrl + "#article");
        article.put("headline", title);
        article.put("description", description == null ? "" : description);
        article.put("url", canonicalUrl);
        article.put("inLanguage", language);
        article.putObject("mainEntityOfPage").put("@type", "WebPage").put("@id", canonicalUrl);
        if (snapshot.publishedAt() != null) article.put("datePublished", snapshot.publishedAt().toString());
        if (snapshot.updatedAt() != null) article.put("dateModified", snapshot.updatedAt().toString());
        String name = snapshot.authorName();
        if (name != null && !name.isBlank() && !"Unknown".equals(name)) {
            ObjectNode author = article.putObject("author");
            author.put("@type", "Person");
            author.put("name", name.trim());
            // Site-owner links must not be assigned to guest or AI authors.
            if (name.trim().equals(settings.text(SettingKey.SITE_INFO, "author").trim())) {
                String url = absoluteUrl(settings.text(SettingKey.SITE_INFO, "author_url"), canonicalUrl);
                if (url != null) author.put("url", url);
                JsonNode info = settings.object(SettingKey.SITE_INFO);
                JsonNode links = info == null ? null : info.get("author_same_as");
                if (links != null && links.isArray()) {
                    ArrayNode sameAs = mapper.createArrayNode();
                    for (JsonNode link : links) {
                        String resolved = absoluteUrl(link.asText(), canonicalUrl);
                        if (resolved != null) sameAs.add(resolved);
                    }
                    if (!sameAs.isEmpty()) author.set("sameAs", sameAs);
                }
            }
        }
        List<String> images = imageUrls(publicHtml, canonicalUrl);
        if (!images.isEmpty()) {
            ArrayNode array = article.putArray("image");
            images.forEach(array::add);
        } else if (ogImageService != null && ogImageService.isEnabled()
                && snapshot.visibility() == 0 && snapshot.slug() != null && !snapshot.slug().isBlank()) {
            String encodedSlug = java.net.URLEncoder.encode(snapshot.slug(), java.nio.charset.StandardCharsets.UTF_8)
                    .replace("+", "%20");
            article.putArray("image").add(
                    canonicalUrlService.buildLocalizedPath("/og/post/" + encodedSlug + ".png", language));
        } else {
            String fallbackLogo = publisherLogoUrl();
            if (fallbackLogo != null) {
                article.putArray("image").add(fallbackLogo);
            }
        }
        String section = LanguageHelper.resolveLocalizedValue(snapshot.categoryName(), language);
        if (section != null && !section.isBlank()) {
            article.put("articleSection", section.strip());
        }
        String seoKeywords = LanguageHelper.lookupIgnoreCase(snapshot.seoKeywords(), language);
        if (seoKeywords != null && !seoKeywords.isBlank()) {
            article.put("keywords", seoKeywords.strip());
        } else if (snapshot.tags() != null && !snapshot.tags().isEmpty()) {
            List<String> tagNames = new ArrayList<>();
            for (var tag : snapshot.tags()) {
                String tagName = LanguageHelper.resolveLocalizedValue(tag.name(), language);
                if (tagName != null && !tagName.isBlank()) {
                    tagNames.add(tagName.strip());
                }
            }
            if (!tagNames.isEmpty()) {
                article.put("keywords", String.join(", ", tagNames));
            }
        }
        ObjectNode publisher = publisher();
        article.putObject("publisher").put("@id", publisher.path("@id").asText());
        boolean paid = snapshot.postPrice() > 0;
        article.put("isAccessibleForFree", !paid);
        if (paid) {
            article.putObject("hasPart").put("@type", "WebPageElement")
                    .put("isAccessibleForFree", false).put("cssSelector", ".post-paywall");
        }
        List<Breadcrumb> trail = new ArrayList<>();
        if (snapshot.categorySlug() != null && !snapshot.categorySlug().isBlank()) {
            String category = LanguageHelper.resolveLocalizedValue(snapshot.categoryName(), language);
            trail.add(new Breadcrumb(category == null || category.isBlank() ? snapshot.categorySlug() : category,
                    localizePath("/category/" + snapshot.categorySlug())));
        }
        trail.add(new Breadcrumb(title, canonicalUrl));

        List<ObjectNode> entities = new ArrayList<>();
        entities.add(article);
        entities.add(publisher);
        entities.add(breadcrumb(canonicalUrl, trail));

        if (snapshot.articleMode() == com.biliwind.blog.model.ArticleMode.RESOURCE && snapshot.resourceMeta() != null) {
            ObjectNode software = node("SoftwareApplication", canonicalUrl + "#software");
            software.put("name", title);
            software.put("description", description == null ? "" : description);
            software.put("inLanguage", language);
            software.put("applicationCategory", "UtilitiesApplication");
            software.put("isAccessibleForFree", !paid);
            if (!paid) {
                ObjectNode offers = software.putObject("offers");
                offers.put("@type", "Offer");
                offers.put("price", "0");
                offers.put("priceCurrency", "USD");
            }
            if (snapshot.resourceMeta().version() != null && !snapshot.resourceMeta().version().isBlank()) {
                software.put("softwareVersion", snapshot.resourceMeta().version());
            }
            if (snapshot.resourceMeta().fileSize() != null && !snapshot.resourceMeta().fileSize().isBlank()) {
                software.put("fileSize", snapshot.resourceMeta().fileSize());
            }
            if (snapshot.resourceMeta().platforms() != null && !snapshot.resourceMeta().platforms().isEmpty()) {
                software.put("operatingSystem", String.join(", ", snapshot.resourceMeta().platforms()));
            }
            if (snapshot.resourceMeta().officialUrl() != null && !snapshot.resourceMeta().officialUrl().isBlank()) {
                software.put("url", snapshot.resourceMeta().officialUrl());
            } else {
                software.put("url", canonicalUrl);
            }
            entities.add(software);
        }

        return graph(entities);
    }

    private ObjectNode publisher() {
        String home = canonicalUrlService.buildPath(localizePath("/"));
        ObjectNode publisher = node("Organization", home + "#publisher");
        publisher.put("name", siteName());
        publisher.put("url", home);
        String logo = publisherLogoUrl();
        if (logo != null) publisher.putObject("logo").put("@type", "ImageObject").put("url", logo);
        return publisher;
    }

    public String publisherLogoUrl() {
        String configured = settings.text(SettingKey.APPEARANCE, "logo_url");
        // Older settings seed this path even though the application ships no such asset.
        if ("/logo.png".equals(configured.trim())
                && StructuredDataService.class.getResource("/META-INF/resources/logo.png") == null) {
            return null;
        }
        return absoluteUrl(configured, canonicalUrlService.buildPath("/"));
    }

    private String siteName() {
        return settings.text(SettingKey.SITE_INFO, "title");
    }

    private ObjectNode node(String type, String id) {
        return mapper.createObjectNode().put("@type", type).put("@id", id);
    }

    private ObjectNode breadcrumb(String pageUrl, List<Breadcrumb> trail) {
        ObjectNode breadcrumb = node("BreadcrumbList", pageUrl + "#breadcrumb");
        ArrayNode items = breadcrumb.putArray("itemListElement");
        addBreadcrumb(items, homeLabel(), canonicalUrlService.buildPath(localizePath("/")));
        for (Breadcrumb item : trail) {
            String url = absoluteUrl(localizePath(item.path()), canonicalUrlService.buildPath("/"));
            if (url != null) addBreadcrumb(items, item.name(), url);
        }
        return breadcrumb;
    }

    /**
     * Applies the current language prefix so JSON-LD URLs match the page
     * canonical, including structured data rendered for a non-default
     * language. Absolute URLs are kept as-is.
     */
    private String localizePath(String path) {
        if (path == null || path.isBlank()) {
            return path;
        }
        if (path.startsWith("http://") || path.startsWith("https://")) {
            return path;
        }
        try {
            LanguageContext context = languageContext;
            if (context == null) {
                return path;
            }
            String defaultLanguage = canonicalUrlService == null ? null : canonicalUrlService.getDefaultLanguage();
            if (defaultLanguage == null) {
                defaultLanguage = context.getDefaultLang();
            }
            return LanguageHelper.localizedPath(
                    LanguageHelper.stripLanguagePrefix(path), context.getLang(), defaultLanguage);
        } catch (RuntimeException exception) {
            // Outside a request (for example a manually constructed test).
            return path;
        }
    }

    private String homeLabel() {
        try {
            if (i18n != null) {
                return i18n.t("structured.home");
            }
        } catch (RuntimeException ignored) {
            // Fall back to the English label outside a request.
        }
        return "Home";
    }

    private String homePageTitle(int page) {
        try {
            if (i18n != null) {
                return i18n.format("structured.home_page", page);
            }
        } catch (RuntimeException ignored) {
            // Fall back to the English label outside a request.
        }
        return "Home - Page " + page;
    }

    private void addBreadcrumb(ArrayNode items, String name, String url) {
        int position = items.size() + 1;
        items.addObject().put("@type", "ListItem").put("position", position)
                .put("name", name).put("item", url);
    }

    public static List<String> imageUrls(String html, String pageUrl) {
        LinkedHashSet<String> images = new LinkedHashSet<>();
        for (var image : Jsoup.parseBodyFragment(html == null ? "" : html).select("img[src], amp-img[src]")) {
            String url = absoluteUrl(image.attr("src"), pageUrl);
            if (url != null) images.add(url);
            if (images.size() == 3) break;
        }
        return List.copyOf(images);
    }

    public static String absoluteUrl(String value, String base) {
        if (value == null || value.isBlank()) return null;
        try {
            URI uri = URI.create(base).resolve(value.trim());
            if (!("http".equalsIgnoreCase(uri.getScheme()) || "https".equalsIgnoreCase(uri.getScheme()))
                    || uri.getHost() == null || uri.getUserInfo() != null) return null;
            return uri.toASCIIString();
        } catch (IllegalArgumentException exception) {
            return null;
        }
    }

    private String graph(List<ObjectNode> nodes) {
        ObjectNode root = mapper.createObjectNode().put("@context", "https://schema.org");
        ArrayNode graph = root.putArray("@graph");
        nodes.forEach(graph::add);
        try {
            return scriptSafeJson(mapper.writeValueAsString(root));
        } catch (JsonProcessingException exception) {
            LOG.error("Unable to serialize SEO structured data", exception);
            return null;
        }
    }

    static String scriptSafeJson(String json) {
        // JSON escaping preserves values while preventing the HTML parser from closing script.
        return json.replace("&", "\\u0026").replace("<", "\\u003c").replace(">", "\\u003e")
                .replace("\u2028", "\\u2028").replace("\u2029", "\\u2029");
    }
}
