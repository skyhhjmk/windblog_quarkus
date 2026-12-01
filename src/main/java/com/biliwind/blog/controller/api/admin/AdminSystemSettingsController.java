package com.biliwind.blog.controller.api.admin;

import com.biliwind.blog.context.AdminRequestContext;
import com.biliwind.blog.model.SystemSetting;
import com.biliwind.blog.model.SystemSettingHistory;
import com.biliwind.blog.model.AiProviderConfig;
import com.biliwind.blog.controller.api.admin.dto.SystemSettingView;
import com.biliwind.blog.model.dto.ConfigChangedEvent;
import com.biliwind.blog.service.settings.SettingCatalogue;
import com.biliwind.blog.service.settings.SettingKey;
import com.biliwind.blog.service.settings.SettingsReader;
import com.biliwind.blog.service.SafeModeWatchdog;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.enterprise.event.Event;
import jakarta.inject.Inject;
import jakarta.transaction.Transactional;
import io.vertx.ext.web.RoutingContext;
import jakarta.ws.rs.*;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Response;
import io.quarkus.panache.common.Page;
import io.quarkus.hibernate.orm.panache.PanacheQuery;
import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.security.SecurityRequirement;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.ArrayList;
import java.io.InputStream;

@Path("/api/admin/settings")
@Produces(MediaType.APPLICATION_JSON)
@Consumes(MediaType.APPLICATION_JSON)
@Tag(name = "AdminSettings", description = "系统设置中心")
public class AdminSystemSettingsController {

    @Inject
    AdminRequestContext adminRequestContext;

    @Inject
    Event<ConfigChangedEvent> configChangedEvent;

    @Inject
    SafeModeWatchdog watchdog;

    @Inject
    ObjectMapper mapper;

    @Inject
    SettingsReader settings;

    @Inject
    com.biliwind.blog.service.AuditService auditService;

    @Inject
    Event<com.biliwind.blog.service.edge.DataSyncEvent> dataSyncEvent;

    @Inject
    com.biliwind.blog.service.security.ClientIpResolver clientIpResolver;

    @Inject
    com.biliwind.blog.service.ai.AiProviderConfigService aiProviderConfigService;

    @Inject
    com.biliwind.blog.service.settings.ThemeRegistry themeRegistry;

    @Inject
    com.biliwind.blog.service.settings.ThemeFileService themeFileService;

    @Inject
    com.biliwind.blog.service.settings.ThemePackService themePackService;

    @Inject
    com.biliwind.blog.service.StaticHtmlCacheService staticHtmlCacheService;

    @Inject
    RoutingContext routingContext;

    @GET
    @SecurityRequirement(name = "adminBearerAuth")
    @Operation(summary = "获取所有设置项")
    @Transactional
    public Response getAllSettings(@QueryParam("group") String group,
                                   @QueryParam("page") @DefaultValue("1") int page,
                                   @QueryParam("pageSize") @DefaultValue("50") int pageSize) {
        int safePage = Math.max(1, page);
        int safePageSize = Math.max(1, Math.min(pageSize, 100));
        PanacheQuery<SystemSetting> query;
        if (group != null && !group.isEmpty()) {
            query = SystemSetting.find("groupName", group);
        } else {
            query = SystemSetting.findAll();
        }
        long total = query.count();
        List<SystemSetting> settings = query.page(Page.of(safePage - 1, safePageSize)).list();
        List<SystemSettingView> views = new ArrayList<>();
        for (SystemSetting setting : settings) {
            views.add(toView(setting));
        }
        return Response.ok(Map.of("success", true, "data", views,
                "page", safePage, "pageSize", safePageSize, "total", total)).build();
    }

    @GET
    @Path("/{key}")
    @SecurityRequirement(name = "adminBearerAuth")
    @Operation(summary = "根据Key获取设置项")
    @Transactional
    public Response getSettingByKey(@PathParam("key") String key) {
        SystemSetting setting = SystemSetting.findByKey(key);
        if (setting == null) {
            return Response.status(Response.Status.NOT_FOUND)
                    .entity(Map.of("success", false, "message", "配置项不存在")).build();
        }
        return Response.ok(Map.of("success", true, "data", toView(setting))).build();
    }

    @PUT
    @Path("/{key}")
    @Transactional
    @SecurityRequirement(name = "adminBearerAuth")
    @Operation(summary = "更新配置项（触发热更新与Watchdog）")
    public Response updateSetting(@PathParam("key") String key, Map<String, Object> body) {
        SystemSetting setting = SystemSetting.findByKey(key);
        if (setting == null) {
            return Response.status(Response.Status.NOT_FOUND)
                    .entity(Map.of("success", false, "message", "配置项不存在")).build();
        }

        if (setting.isFrozen) {
            return Response.status(Response.Status.CONFLICT)
                    .entity(Map.of("success", false, "message", "配置项处于验证锁定期，请先确认或回滚")).build();
        }

        Object configValueObj = body.get("configValue");
        if (configValueObj == null) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(Map.of("success", false, "message", "configValue 不能为空")).build();
        }

        JsonNode newValue = mapper.valueToTree(configValueObj);
        newValue = settings.mergeSecretValues(SettingKey.fromKey(setting.configKey), setting.configValue, newValue);

        // appearance.themes 校验：activeTheme 必须是已知且启用的主题；
        // customThemes 的 id 限格式、cssUrl 必须同源白名单、enabled 布尔。不合规 400。
        if (SettingKey.APPEARANCE.key().equals(setting.configKey)) {
            String invalid = validateThemes(newValue);
            if (invalid != null) {
                return Response.status(Response.Status.BAD_REQUEST)
                        .entity(Map.of("success", false, "message", invalid)).build();
            }
        }
        Object reasonObj = body.get("reason");
        String reason = null;
        if (reasonObj != null) {
            if (reasonObj instanceof String) {
                reason = (String) reasonObj;
            } else {
                reason = reasonObj.toString();
            }
        }

        // 保存历史
        SystemSettingHistory history = new SystemSettingHistory();
        history.settingId = setting.id;
        history.configKey = setting.configKey;
        history.configValue = setting.configValue;
        history.version = setting.version;
        history.operatorId = adminRequestContext.getUserId();
        history.changeReason = reason;
        history.persist();

        // 更新当前
        setting.configValue = newValue;
        setting.version += 1;
        boolean requiresVerification = SettingCatalogue.requiresVerification(setting.configKey);
        setting.isFrozen = requiresVerification;
        setting.persist();
        dataSyncEvent.fire(new com.biliwind.blog.service.edge.DataSyncEvent("SYSTEM_SETTING", setting.id, "UPSERT"));

        // 触发热更新
        configChangedEvent.fire(new ConfigChangedEvent(key, newValue));

        if (requiresVerification) {
            // 启动 Watchdog (3分钟后验证)
            watchdog.watch(key, 3);
        }

        auditService.log("system_setting", String.valueOf(setting.id), "update",
                sanitizeForAudit(key, setting.configValue),
                sanitizeForAudit(key, newValue));

        String message = requiresVerification ? "配置已更新，进入3分钟验证期" : "配置已更新";
        return Response.ok(Map.of("success", true, "message", message, "data", toView(setting))).build();
    }

    @POST
    @Path("/{key}/confirm")
    @Transactional
    @SecurityRequirement(name = "adminBearerAuth")
    @Operation(summary = "人工确认配置有效，解除锁定")
    public Response confirmSetting(@PathParam("key") String key) {
        SystemSetting setting = SystemSetting.findByKey(key);
        if (setting == null) {
            return Response.status(Response.Status.NOT_FOUND)
                    .entity(Map.of("success", false, "message", "配置项不存在")).build();
        }
        setting.isFrozen = false;
        setting.persist();
        dataSyncEvent.fire(new com.biliwind.blog.service.edge.DataSyncEvent("SYSTEM_SETTING", setting.id, "UPSERT"));
        auditService.log("system_setting", String.valueOf(setting.id), "confirm", null, Map.of("key", key));
        return Response.ok(Map.of("success", true, "message", "配置已确认")).build();
    }

    @POST
    @Path("/{key}/rollback")
    @Transactional
    @SecurityRequirement(name = "adminBearerAuth")
    @Operation(summary = "手动回滚到上一个版本")
    public Response rollbackSetting(@PathParam("key") String key) {
        SystemSetting setting = SystemSetting.findByKey(key);
        if (setting == null) {
            return Response.status(Response.Status.NOT_FOUND)
                    .entity(Map.of("success", false, "message", "配置项不存在")).build();
        }
        watchdog.rollback(setting);
        auditService.log("system_setting", String.valueOf(setting.id), "rollback", null, Map.of("key", key));
        return Response.ok(Map.of("success", true, "message", "已执行回滚")).build();
    }

    @GET
    @Path("/{key}/history")
    @SecurityRequirement(name = "adminBearerAuth")
    @Operation(summary = "获取配置变更历史")
    @Transactional
    public Response getHistory(@PathParam("key") String key,
                               @QueryParam("page") @DefaultValue("1") int page,
                               @QueryParam("pageSize") @DefaultValue("50") int pageSize) {
        int safePage = Math.max(1, page);
        int safePageSize = Math.max(1, Math.min(pageSize, 100));
        PanacheQuery<SystemSettingHistory> query = SystemSettingHistory.find(
                "configKey = ?1 order by createdAt desc", key);
        long total = query.count();
        List<SystemSettingHistory> history = query.page(Page.of(safePage - 1, safePageSize)).list();
        List<Map<String, Object>> safeHistory = new ArrayList<>();
        for (SystemSettingHistory item : history) {
            Map<String, Object> safeItem = new HashMap<>();
            safeItem.put("id", item.id);
            safeItem.put("configKey", item.configKey);
            safeItem.put("configValue", settings.masked(SettingKey.fromKey(item.configKey), item.configValue));
            safeItem.put("version", item.version);
            safeItem.put("operatorId", item.operatorId);
            safeItem.put("changeReason", item.changeReason);
            safeItem.put("createdAt", item.createdAt);
            safeHistory.add(safeItem);
        }
        return Response.ok(Map.of("success", true, "data", safeHistory,
                "page", safePage, "pageSize", safePageSize, "total", total)).build();
    }

    @POST
    @Path("/apply-audit-value")
    @Transactional
    @SecurityRequirement(name = "adminBearerAuth")
    @Operation(summary = "从审计日志应用值（回滚/重用）")
    public Response applyAuditValue(Map<String, Object> body) {
        String key = (String) body.get("key");
        Object valueObj = body.get("value");
        if (key == null || valueObj == null) {
            throw new BadRequestException("Key and value are required");
        }

        SystemSetting setting = SystemSetting.findByKey(key);
        if (setting == null) {
            throw new NotFoundException("Setting not found");
        }

        if (setting.isFrozen) {
            throw new WebApplicationException("Setting is currently frozen", Response.Status.CONFLICT);
        }

        JsonNode newValue = settings.mergeSecretValues(SettingKey.fromKey(setting.configKey), setting.configValue, mapper.valueToTree(valueObj));

        // 记录历史
        SystemSettingHistory history = new SystemSettingHistory();
        history.settingId = setting.id;
        history.configKey = setting.configKey;
        history.configValue = setting.configValue;
        history.version = setting.version;
        history.operatorId = adminRequestContext.getUserId();
        history.changeReason = "Rollback/Apply from audit log";
        history.persist();

        // 更新
        setting.configValue = newValue;
        setting.version += 1;
        boolean requiresVerification = SettingCatalogue.requiresVerification(setting.configKey);
        setting.isFrozen = requiresVerification;
        setting.persist();
        dataSyncEvent.fire(new com.biliwind.blog.service.edge.DataSyncEvent("SYSTEM_SETTING", setting.id, "UPSERT"));

        // 触发热更新和 Watchdog
        configChangedEvent.fire(new ConfigChangedEvent(key, newValue));
        if (requiresVerification) {
            watchdog.watch(key, 3);
        }

        auditService.log("system_setting", String.valueOf(setting.id), "audit_apply",
                Map.of("key", key, "value", settings.masked(SettingKey.fromKey(key), history.configValue), "version", history.version),
                Map.of("key", key, "value", settings.masked(SettingKey.fromKey(key), newValue), "version", setting.version));

        String message = requiresVerification ? "已应用配置并进入验证期" : "已应用配置";
        return Response.ok(Map.of("success", true, "message", message)).build();
    }

    @GET
    @Path("/client-ip/inspect")
    @SecurityRequirement(name = "adminBearerAuth")
    @Operation(summary = "查看当前客户端 IP 解析结果")
    @Transactional
    public Response inspectClientIp() {
        com.biliwind.blog.service.security.ClientIpResolver.ClientIpResolution resolution = clientIpResolver.resolve(routingContext);
        return Response.ok(Map.of("success", true, "data", resolution)).build();
    }

    @POST
    @Path("/client-ip/simulate")
    @SecurityRequirement(name = "adminBearerAuth")
    @Operation(summary = "模拟客户端 IP 请求头解析")
    public Response simulateClientIp(Map<String, String> request) {
        String remoteIp = request.get("remoteIp");
        String headerValue = request.get("headerValue");
        com.biliwind.blog.service.security.ClientIpResolver.ClientIpResolution resolution = clientIpResolver.resolve(remoteIp, headerValue);
        return Response.ok(Map.of("success", true, "data", resolution)).build();
    }
    /**
     *appearance.themes 校验：activeTheme 必须通过 ThemeRegistry 校验（未知/禁用回退 dark 由
     * registry 兜底，但显式提交非法值时直接 400，避免静默写坏注册表）；
     * customThemes 的 id 限 ^[a-z0-9-]{1,32}$，cssUrl 必须同源 http(s) 且路径在 /assets/ 或
     * uploads 白名单内，enabled 必须布尔。返回 null 表示通过，否则为错误消息。
     */
    String validateThemes(JsonNode value) {
        JsonNode themes = value == null ? null : value.get("themes");
        if (themes == null || themes.isNull()) {
            return null; // mergeMissingObjectFields 会在读取侧补默认
        }
        if (!themes.isObject()) {
            return "themes 必须是 JSON 对象";
        }
        JsonNode active = themes.get("activeTheme");
        if (active != null && !active.isNull()) {
            if (!active.isTextual() || active.asText().isBlank()) {
                return "themes.activeTheme 必须是非空字符串";
            }
            com.biliwind.blog.service.settings.ThemeRegistry registry =
                    themeRegistry != null ? themeRegistry : com.biliwind.blog.service.settings.ThemeRegistry.injected();
            if (registry != null && registry.list(settings).stream()
                    .noneMatch(entry -> entry.id().equals(active.asText().trim()) && entry.enabled())) {
                return "themes.activeTheme 不是已知或已启用的主题：" + active.asText();
            }
        }
        JsonNode customs = themes.get("customThemes");
        if (customs == null || customs.isNull() || !customs.isArray()) {
            return null;
        }
        for (JsonNode node : customs) {
            if (node == null || node.isNull()) continue;
            JsonNode idNode = node.get("id");
            if (idNode == null || !idNode.isTextual()
                    || !idNode.asText().matches("^[a-z0-9-]{1,32}$")) {
                return "customThemes[].id 必须匹配 ^[a-z0-9-]{1,32}$";
            }
            JsonNode urlNode = node.get("cssUrl");
            if (urlNode != null && !urlNode.isNull()) {
                if (!urlNode.isTextual()) return "customThemes[].cssUrl 必须是字符串";
                String message = validateSameOriginAssetUrl(urlNode.asText());
                if (message != null) return "customThemes[].cssUrl " + message;
            }
            JsonNode enabledNode = node.get("enabled");
            if (enabledNode != null && !enabledNode.isNull() && !enabledNode.isBoolean()) {
                return "customThemes[].enabled 必须是布尔值";
            }
        }
        return null;
    }

    private String validateSameOriginAssetUrl(String raw) {
        try {
            java.net.URI uri = java.net.URI.create(raw.trim());
            String scheme = uri.getScheme();
            String host = uri.getHost();
            if (host == null || uri.getUserInfo() != null
                    || !("https".equalsIgnoreCase(scheme) || "http".equalsIgnoreCase(scheme))) {
                return "必须是 http(s) URL";
            }
            String path = uri.getPath() == null ? "" : uri.getPath();
            if (!path.startsWith("/assets/") && !path.startsWith("/uploads/")) {
                return "路径必须在 /assets/ 或 /uploads/ 白名单内";
            }
            return null;
        } catch (IllegalArgumentException e) {
            return "格式非法：" + e.getMessage();
        }
    }

    // ==================== 主题管理（Theme Registry） ====================

    @GET
    @Path("/themes")
    @SecurityRequirement(name = "adminBearerAuth")
    @Operation(summary = "列出可用主题（内置 + DB 自定义 + 文件系统扫描）")
    public Response listThemes() {
        List<com.biliwind.blog.service.settings.ThemeRegistry.ThemeEntry> entries = themeRegistry.list(settings);
        String active = themeRegistry.validateActive(settings, activeThemeFromDb());
        List<Map<String, Object>> data = new ArrayList<>();
        for (com.biliwind.blog.service.settings.ThemeRegistry.ThemeEntry entry : entries) {
            Map<String, Object> row = new HashMap<>();
            row.put("id", entry.id());
            row.put("label", entry.label() == null ? entry.id() : entry.label());
            row.put("builtin", entry.builtin());
            row.put("enabled", entry.enabled());
            row.put("cssUrl", entry.cssUrl());
            row.put("layoutCssUrl", entry.layoutCssUrl());
            row.put("previewUrl", entry.previewUrl());
            row.put("style", entry.style() == null ? "custom" : entry.style());
            row.put("description", entry.description() == null ? "" : entry.description());
            row.put("isDefault", com.biliwind.blog.service.settings.ThemeRegistry.DEFAULT.equalsIgnoreCase(entry.id()));
            row.put("active", entry.id().equals(active));
            data.add(row);
        }
        return Response.ok(Map.of("success", true, "activeTheme", active, "data", data)).build();
    }

    @POST
    @Path("/themes/scan")
    @SecurityRequirement(name = "adminBearerAuth")
    @Operation(summary = "强制重新扫描主题文件系统并刷新注册表")
    public Response scanThemes() {
        themeRegistry.invalidateScan();
        List<com.biliwind.blog.service.settings.ThemeRegistry.ThemeEntry> entries = themeRegistry.list(settings);
        String active = themeRegistry.validateActive(settings, activeThemeFromDb());
        List<Map<String, Object>> data = new ArrayList<>();
        for (com.biliwind.blog.service.settings.ThemeRegistry.ThemeEntry e : entries) {
            Map<String, Object> row = new HashMap<>();
            row.put("id", e.id());
            row.put("label", e.label() == null ? e.id() : e.label());
            row.put("builtin", e.builtin());
            row.put("enabled", e.enabled());
            row.put("cssUrl", e.cssUrl() == null ? "" : e.cssUrl());
            row.put("layoutCssUrl", e.layoutCssUrl() == null ? "" : e.layoutCssUrl());
            row.put("previewUrl", e.previewUrl() == null ? "" : e.previewUrl());
            row.put("style", e.style() == null ? "custom" : e.style());
            row.put("description", e.description() == null ? "" : e.description());
            row.put("isDefault", com.biliwind.blog.service.settings.ThemeRegistry.DEFAULT.equalsIgnoreCase(e.id()));
            row.put("active", e.id().equals(active));
            data.add(row);
        }
        return Response.ok(Map.of("success", true, "activeTheme", active, "count", entries.size(), "data", data)).build();
    }

    @POST
    @Path("/themes/upload")
    @Consumes(MediaType.MULTIPART_FORM_DATA)
    @SecurityRequirement(name = "adminBearerAuth")
    @Operation(summary = "上传主题（CSS 文件或 zip/tar.gz/tar.xz/tar.zst 主题包，自适应目录包裹）")
    public Response uploadTheme(@FormParam("id") String id,
                                @FormParam("file") InputStream fileStream,
                                @FormParam("filename") String filename) {
        if (id == null || id.isBlank()) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(Map.of("success", false, "message", "缺少主题 id")).build();
        }
        byte[] bytes;
        try {
            bytes = fileStream.readAllBytes();
        } catch (Exception e) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(Map.of("success", false, "message", "文件读取失败")).build();
        }
        String name = filename == null || filename.isBlank() ? "upload" : filename;
        themeRegistry.invalidateScan();
        if (isThemePack(name)) {
            com.biliwind.blog.service.settings.ThemePackService.PackResult result =
                    themePackService.extract(bytes, id.trim());
            if (result.themeId() == null) {
                String message = result.warnings().isEmpty() ? "主题包解压失败" : result.warnings().get(0);
                return Response.status(Response.Status.BAD_REQUEST)
                        .entity(Map.of("success", false, "message", message)).build();
            }
            auditService.log("system_setting", "appearance", "theme_upload", null,
                    Map.of("themeId", result.themeId(), "pack", name));
            if (staticHtmlCacheService != null) {
                staticHtmlCacheService.invalidateAll();
            }
            return Response.ok(Map.of("success", true, "message", "主题包已解压并生效",
                    "data", Map.of("themeId", result.themeId(),
                            "styleCssUrl", result.styleCssUrl(),
                            "layoutCssUrl", result.layoutCssUrl() == null ? "" : result.layoutCssUrl(),
                            "previewUrl", result.previewUrl() == null ? "" : result.previewUrl(),
                            "files", result.writtenFiles()))).build();
        }
        // 裸 CSS 文件（旧路径）：写入 uploads/themes/{id}.css
        String invalid = themeFileService.uploadTheme(id.trim(), bytes);
        if (invalid != null) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(Map.of("success", false, "message", invalid)).build();
        }
        auditService.log("system_setting", "appearance", "theme_upload", null,
                Map.of("themeId", id.trim()));
        if (staticHtmlCacheService != null) {
            staticHtmlCacheService.invalidateAll();
        }
        return Response.ok(Map.of("success", true, "message", "主题已上传并生效")).build();
    }

    private static boolean isThemePack(String filename) {
        String lower = filename.toLowerCase();
        return lower.endsWith(".zip") || lower.endsWith(".tar.gz") || lower.endsWith(".tgz")
                || lower.endsWith(".tar.xz") || lower.endsWith(".tar.zst") || lower.endsWith(".tzst");
    }

    @DELETE
    @Path("/themes/{id}")
    @SecurityRequirement(name = "adminBearerAuth")
    @Operation(summary = "删除主题（默认主题与内置主题不可删除）")
    public Response deleteTheme(@PathParam("id") String id) {
        String invalid = themeFileService.deleteTheme(id);
        if (invalid != null) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(Map.of("success", false, "message", invalid)).build();
        }
        themeRegistry.invalidateScan();
        if (staticHtmlCacheService != null) {
            staticHtmlCacheService.invalidateAll();
        }
        auditService.log("system_setting", "appearance", "theme_delete", null,
                Map.of("themeId", id));
        return Response.ok(Map.of("success", true, "message", "主题已删除")).build();
    }

    @POST
    @Path("/themes/{id}/activate")
    @SecurityRequirement(name = "adminBearerAuth")
    @Operation(summary = "激活主题（未知/禁用/文件缺失自动回退默认主题）")
    @Transactional
    public Response activateTheme(@PathParam("id") String id) {
        String resolved = themeRegistry.validateActive(settings, id);
        if (com.biliwind.blog.service.settings.ThemeRegistry.DEFAULT.equals(resolved)
                && id != null && !com.biliwind.blog.service.settings.ThemeRegistry.DEFAULT.equalsIgnoreCase(id.trim())) {
            return Response.status(Response.Status.BAD_REQUEST)
                    .entity(Map.of("success", false, "message",
                            "主题不存在、已禁用或样式文件缺失，无法激活")).build();
        }
        SystemSetting setting = SystemSetting.findByKey(SettingKey.APPEARANCE.key());
        if (setting == null) {
            return Response.status(Response.Status.NOT_FOUND).build();
        }
        ObjectNode updatedConfig = setting.configValue != null && setting.configValue.isObject()
                ? ((ObjectNode) setting.configValue).deepCopy()
                : mapper.createObjectNode();
        JsonNode existingThemes = updatedConfig.get("themes");
        ObjectNode themesNode;
        if (existingThemes != null && existingThemes.isObject()) {
            themesNode = (ObjectNode) existingThemes;
        } else {
            themesNode = updatedConfig.putObject("themes");
            themesNode.putArray("customThemes");
        }
        themesNode.put("activeTheme", resolved);
        setting.configValue = updatedConfig;
        setting.version += 1;
        setting.persist();
        dataSyncEvent.fire(new com.biliwind.blog.service.edge.DataSyncEvent("SYSTEM_SETTING", setting.id, "UPSERT"));
        configChangedEvent.fire(new ConfigChangedEvent(SettingKey.APPEARANCE.key(), updatedConfig));
        auditService.log("system_setting", String.valueOf(setting.id), "theme_activate", null,
                Map.of("activeTheme", resolved));
        return Response.ok(Map.of("success", true, "message", "主题已激活",
                "data", Map.of("activeTheme", resolved))).build();
    }

    private String activeThemeFromDb() {
        JsonNode value = settings.object(SettingKey.APPEARANCE);
        JsonNode themes = value == null ? null : value.get("themes");
        return themes == null ? com.biliwind.blog.service.settings.ThemeRegistry.DEFAULT
                : themes.path("activeTheme").asText(com.biliwind.blog.service.settings.ThemeRegistry.DEFAULT);
    }

    private Map<String, Object> sanitizeForAudit(String key, JsonNode value) {
        Map<String, Object> result = new HashMap<>();
        result.put("key", key);
        result.put("version", value.has("version") ? value.get("version").asInt() : null);
        result.put("value", settings.masked(SettingKey.fromKey(key), value));
        return result;
    }

    SystemSettingView toView(SystemSetting setting) {
        SettingKey settingKey = SettingKey.fromKey(setting.configKey);
        boolean secret = settings.containsSecret(settingKey, setting.configValue);
        JsonNode uiSchema = setting.uiSchema;
        if (SettingKey.AI_OPERATION_CONFIGS == settingKey && uiSchema != null && uiSchema.isObject()) {
            ObjectNode dynamicSchema = ((ObjectNode) uiSchema).deepCopy();
            JsonNode fields = dynamicSchema.path("fields");
            if (fields.isArray()) {
                for (JsonNode fieldNode : fields) {
                    if (!(fieldNode instanceof ObjectNode field)) continue;
                    String operation = field.path("key").asText();
                    com.fasterxml.jackson.databind.node.ArrayNode options = mapper.createArrayNode();
                    ObjectNode automatic = options.addObject();
                    automatic.put("value", "");
                    automatic.put("label", "自动选择");
                    for (AiProviderConfig config : aiProviderConfigService.listAll()) {
                        if (!config.enabled || !aiConfigAllows(config, operation)) continue;
                        ObjectNode option = options.addObject();
                        option.put("value", config.id.toString());
                        option.put("label", config.name + "（"
                                + (config.type == null ? "PROVIDER" : config.type.name())
                                + " / " + config.provider + "）");
                    }
                    field.set("options", options);
                }
            }
            uiSchema = dynamicSchema;
        }
        return new SystemSettingView(setting.id, setting.configKey,
                settings.masked(settingKey, setting.configValue), setting.configType,
                setting.groupName, uiSchema, setting.description, setting.version,
                setting.isFrozen, secret, setting.settingLevel, SettingCatalogue.requiresVerification(setting.configKey),
                setting.createdAt, setting.updatedAt);
    }

    private boolean aiConfigAllows(AiProviderConfig config, String operation) {
        if (config.config == null || config.config.isBlank()) return true;
        try {
            JsonNode value = mapper.readTree(config.config);
            JsonNode operations = value.get("operations");
            if (operations == null) return true;
            if (operations.isArray()) {
                for (JsonNode item : operations) {
                    if (operation.equalsIgnoreCase(item.asText())) return true;
                }
                return false;
            }
            if (operations.isTextual()) return operation.equalsIgnoreCase(operations.asText());
            return true;
        } catch (Exception ignored) {
            return true;
        }
    }

}
