package com.biliwind.blog.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;

class ConfigTemplateDataSiteInfoI18nTest {

    private static final ObjectMapper MAPPER = new ObjectMapper();

    @Test
    void prefersLocalizedOverrideAndFallsBackToDefault() {
        ObjectNode siteInfo = MAPPER.createObjectNode();
        siteInfo.put("title", "极核实验室");
        siteInfo.put("description", "默认中文描述");
        siteInfo.putArray("keywords").add("linux").add("kubernetes");

        ObjectNode titleI18n = siteInfo.putObject("title_i18n");
        titleI18n.put("en-US", "GeekCoreLab");
        titleI18n.put("zh-cn", " ");

        ObjectNode descI18n = siteInfo.putObject("description_i18n");
        descI18n.put("en-US", "Hands-on guides & privacy-first developer tools.");

        ObjectNode kwI18n = siteInfo.putObject("keywords_i18n");
        kwI18n.putArray("en-US").add("developer blog").add("online tools");

        assertEquals("GeekCoreLab",
                ConfigTemplateData.localizedText(siteInfo, "title", "title_i18n", "en-us"));
        assertEquals("极核实验室",
                ConfigTemplateData.localizedText(siteInfo, "title", "title_i18n", "zh-cn"));
        assertEquals("Hands-on guides & privacy-first developer tools.",
                ConfigTemplateData.localizedText(siteInfo, "description", "description_i18n", "en-US"));
        assertEquals("默认中文描述",
                ConfigTemplateData.localizedText(siteInfo, "description", "description_i18n", "zh-cn"));
        assertEquals("developer blog, online tools",
                ConfigTemplateData.localizedKeywords(siteInfo, "en-US"));
        assertEquals("linux, kubernetes",
                ConfigTemplateData.localizedKeywords(siteInfo, "zh-cn"));
    }
}
