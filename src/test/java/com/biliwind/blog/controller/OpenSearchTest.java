package com.biliwind.blog.controller;

import com.biliwind.blog.context.LanguageContext;
import com.biliwind.blog.service.CanonicalUrlService;
import com.biliwind.blog.service.FaviconResolverService;
import io.quarkus.qute.Engine;
import io.quarkus.qute.Template;
import io.quarkus.qute.TemplateInstance;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.lang.reflect.Field;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class OpenSearchTest {

    @Test
    void opensearchEndpointRendersValidXmlWithLocalizedSearchTemplate() throws Exception {
        String templateSource = Files.readString(
                Path.of("src/main/resources/templates/feeds/opensearch.xml"),
                StandardCharsets.UTF_8);
        Engine engine = Engine.builder().addDefaults().build();
        Template template = engine.parse(templateSource);

        FeedController controller = new FeedController();
        setField(controller, "blogTitle", "WindBlog");
        setField(controller, "blogDescription", "WindBlog Description");
        setField(controller, "openSearchTemplate", template);
        setField(controller, "languageContext", new LanguageContext());
        setField(controller, "canonicalUrlService", new CanonicalUrlService() {
            @Override
            public String getBaseUrl() {
                return "https://blog.example.com";
            }

            @Override
            public String buildLocalizedPath(String path, String language) {
                return "https://blog.example.com/en-us" + path;
            }

            @Override
            public String buildPath(String path) {
                return "https://blog.example.com" + path;
            }
        });
        setField(controller, "faviconResolverService", new FaviconResolverService() {
            @Override
            public String resolveFaviconUrl() {
                return "/favicon.svg";
            }
        });

        TemplateInstance instance = controller.opensearch();
        String xml = instance.render();

        assertTrue(xml.contains("<OpenSearchDescription xmlns=\"http://a9.com/-/spec/opensearch/1.1/\">"));
        assertTrue(xml.contains("<ShortName>WindBlog</ShortName>"));
        assertTrue(xml.contains("<Description>WindBlog Description</Description>"));
        assertTrue(xml.contains("<InputEncoding>UTF-8</InputEncoding>"));
        assertTrue(xml.contains("<Image height=\"16\" width=\"16\" type=\"image/svg+xml\">https://blog.example.com/favicon.svg</Image>"));
        assertTrue(xml.contains("<Url type=\"text/html\" method=\"get\" template=\"https://blog.example.com/en-us/search?q={searchTerms}\"/>"));
    }

    @Test
    void baseTemplateDeclaresOpensearchLink() throws IOException {
        String baseHtml = Files.readString(
                Path.of("src/main/resources/templates/base.html"),
                StandardCharsets.UTF_8);

        assertTrue(baseHtml.contains("<link rel=\"search\" type=\"application/opensearchdescription+xml\""));
        assertTrue(baseHtml.contains("href=\"{languagePrefix}/opensearch.xml\""));
    }

    @Test
    void faviconMimeTypesMatchCommonExtensions() throws Exception {
        var method = FeedController.class.getDeclaredMethod("resolveFaviconMimeType", String.class);
        method.setAccessible(true);

        assertEquals("image/svg+xml", method.invoke(null, "https://example.com/favicon.svg?v=1"));
        assertEquals("image/png", method.invoke(null, "/assets/icon.png"));
        assertEquals("image/x-icon", method.invoke(null, "/favicon.ico"));
        assertEquals("image/webp", method.invoke(null, "/favicon.webp"));
        assertEquals("image/jpeg", method.invoke(null, "/favicon.jpg"));
        assertEquals("", method.invoke(null, "/favicon"));
    }

    private static void setField(Object target, String fieldName, Object value) throws Exception {
        Field field = target.getClass().getDeclaredField(fieldName);
        field.setAccessible(true);
        field.set(target, value);
    }
}
