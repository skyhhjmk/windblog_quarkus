package com.biliwind.blog.controller;

import com.biliwind.blog.model.LinkType;
import com.biliwind.blog.service.PublicCacheRefreshService.PublicLinkItem;
import org.junit.jupiter.api.Test;

import java.time.OffsetDateTime;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class NavControllerTest {

    @Test
    void toolNavigationLinkTypeIsRegistered() {
        assertEquals((short) 9, LinkType.TOOL_NAVIGATION.code());
        assertEquals("工具导航", LinkType.TOOL_NAVIGATION.getDescription());
        assertTrue(LinkType.isSupportedCode((short) 9));
        assertEquals(LinkType.TOOL_NAVIGATION, LinkType.fromCode((short) 9));
    }

    @Test
    void buildGroupsOrganizesByNavCategoryAndResolvesLinks() {
        OffsetDateTime now = OffsetDateTime.now();
        List<PublicLinkItem> items = List.of(
                new PublicLinkItem(1L, "GitHub", "https://www.github.com/explore", "https://github.com/favicon.ico",
                        "代码托管平台", (short) 1, "_blank", "", now, LinkType.TOOL_NAVIGATION, "开发工具", "tok-1", true),
                new PublicLinkItem(2L, "Raycast", "https://raycast.com", "",
                        "效率启动器", (short) 2, "_blank", "", now, LinkType.TOOL_NAVIGATION, "", "tok-2", true),
                new PublicLinkItem(3L, "Figma", "https://figma.com", "",
                        "在线协作设计", (short) 4, "_blank", "", now, LinkType.TOOL_NAVIGATION, "设计资源", "tok-3", false),
                new PublicLinkItem(4L, "MDN", "https://developer.mozilla.org", "",
                        "Web 文档", (short) 1, "_blank", "", now, LinkType.TOOL_NAVIGATION, "开发工具", "tok-4", true)
        );

        List<NavController.NavGroup> groups = NavController.buildGroups(items, "常用推荐");

        assertEquals(3, groups.size());
        assertEquals("开发工具", groups.get(0).name());
        assertEquals(2, groups.get(0).items().size());
        assertEquals("github.com", groups.get(0).items().get(0).host());
        assertEquals("https://www.github.com/explore", groups.get(0).items().get(0).href());
        assertEquals("G", groups.get(0).items().get(0).initial());

        assertEquals("设计资源", groups.get(1).name());
        assertEquals(1, groups.get(1).items().size());
        assertEquals("/link/3", groups.get(1).items().get(0).href());
        assertEquals("_self", groups.get(1).items().get(0).target());
        assertTrue(groups.get(1).items().get(0).isInternalDetail());

        assertEquals("常用推荐", groups.get(2).name());
        assertEquals(1, groups.get(2).items().size());
        assertEquals("/link/go/tok-2", groups.get(2).items().get(0).href());
        assertEquals("_blank", groups.get(2).items().get(0).target());
        assertFalse(groups.get(2).items().get(0).isInternalDetail());
    }

    @Test
    void buildGroupsReturnsEmptyForNoItems() {
        assertTrue(NavController.buildGroups(List.of(), "常用推荐").isEmpty());
    }
}
