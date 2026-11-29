package com.biliwind.blog.controller.api.admin;

import com.biliwind.blog.service.PublicUrlService;
import com.biliwind.blog.service.mofh.MofhApiClient.CheckAvailableResult;
import com.biliwind.blog.service.mofh.MofhHostingService;
import com.biliwind.blog.service.mofh.MofhHostingService.AccountView;
import com.biliwind.blog.service.mofh.MofhSettingsService;
import jakarta.inject.Inject;
import jakarta.ws.rs.*;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Response;
import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.security.SecurityRequirement;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;

import java.util.List;
import java.util.Map;

/**
 * 后台管理 MOFH 主机账号与连通性测试接口。
 */
@Path("/api/admin/mofh")
@Produces(MediaType.APPLICATION_JSON)
@Consumes(MediaType.APPLICATION_JSON)
@Tag(name = "AdminMofh")
public class AdminMofhController {

    @Inject
    MofhHostingService mofhHostingService;

    @Inject
    PublicUrlService publicUrlService;

    @Inject
    MofhSettingsService mofhSettingsService;

    @GET
    @Path("/accounts")
    @SecurityRequirement(name = "adminBearerAuth")
    @Operation(summary = "分页查询 MOFH 主机账号")
    public Response listAccounts(@QueryParam("keyword") String keyword,
                                 @QueryParam("status") String status,
                                 @QueryParam("page") @DefaultValue("0") int page,
                                 @QueryParam("size") @DefaultValue("20") int size) {
        List<AccountView> items = mofhHostingService.adminListAccounts(keyword, status, page, size);
        long total = mofhHostingService.adminCountAccounts(keyword, status);
        return Response.ok(Map.of(
                "success", true,
                "data", Map.of(
                        "items", items,
                        "total", total,
                        "page", Math.max(0, page),
                        "size", Math.max(1, Math.min(100, size))
                )
        )).build();
    }

    @GET
    @Path("/accounts/{id}")
    @SecurityRequirement(name = "adminBearerAuth")
    @Operation(summary = "查看单个 MOFH 主机账号详情")
    public Response getAccount(@PathParam("id") Long id) {
        return Response.ok(Map.of("success", true, "data", mofhHostingService.adminGetAccount(id))).build();
    }

    @POST
    @Path("/accounts/{id}/sync-domains")
    @SecurityRequirement(name = "adminBearerAuth")
    @Operation(summary = "同步指定账号绑定的域名列表")
    public Response syncDomains(@PathParam("id") Long id) {
        return Response.ok(Map.of("success", true, "data", mofhHostingService.adminSyncDomains(id))).build();
    }

    @POST
    @Path("/accounts/{id}/suspend")
    @SecurityRequirement(name = "adminBearerAuth")
    @Operation(summary = "暂停指定 MOFH 主机账号")
    public Response suspend(@PathParam("id") Long id, AdminSuspendRequest request) {
        String reason = request == null ? null : request.reason();
        return Response.ok(Map.of("success", true, "data", mofhHostingService.adminSuspend(id, reason))).build();
    }

    @POST
    @Path("/accounts/{id}/unsuspend")
    @SecurityRequirement(name = "adminBearerAuth")
    @Operation(summary = "恢复指定 MOFH 主机账号")
    public Response unsuspend(@PathParam("id") Long id) {
        return Response.ok(Map.of("success", true, "data", mofhHostingService.adminUnsuspend(id))).build();
    }

    @POST
    @Path("/test-connection")
    @SecurityRequirement(name = "adminBearerAuth")
    @Operation(summary = "测试 MOFH API 连通性")
    public Response testConnection(AdminTestRequest request) {
        CheckAvailableResult result = mofhHostingService.adminTestConnection(
                request == null ? null : request.domain());
        return Response.ok(Map.of(
                "success", result.success(),
                "available", result.available(),
                "message", result.message()
        )).build();
    }

    @GET
    @Path("/events")
    @SecurityRequirement(name = "adminBearerAuth")
    @Operation(summary = "查看近期 MOFH 审计事件")
    public Response listEvents(@QueryParam("page") @DefaultValue("0") int page,
                               @QueryParam("size") @DefaultValue("30") int size) {
        return Response.ok(Map.of("success", true, "data", mofhHostingService.adminListEvents(page, size))).build();
    }

    @GET
    @Path("/callback-info")
    @SecurityRequirement(name = "adminBearerAuth")
    @Operation(summary = "获取 MOFH Webhook 回调地址配置信息")
    public Response callbackInfo() {
        String baseUrl = publicUrlService.getBaseUrl();
        while (baseUrl.endsWith("/")) {
            baseUrl = baseUrl.substring(0, baseUrl.length() - 1);
        }
        String callbackPath = "/api/webhooks/mofh/callback";
        String callbackEndpoint = baseUrl + callbackPath;
        String callbackSecret = mofhSettingsService.current().callbackSecret();
        boolean secretConfigured = callbackSecret != null && !callbackSecret.isBlank();
        return Response.ok(Map.of(
                "success", true,
                "data", Map.of(
                        "callbackPath", callbackPath,
                        "callbackEndpoint", callbackEndpoint,
                        "callbackUrlTemplate", callbackEndpoint + "?token=<callback_secret>",
                        "callbackSecretConfigured", secretConfigured,
                        "headerName", "X-Mofh-Callback-Token",
                        "methods", List.of("POST", "GET")
                )
        )).build();
    }

    public record AdminSuspendRequest(String reason) {
    }

    public record AdminTestRequest(String domain) {
    }
}
