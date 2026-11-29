package com.biliwind.blog.controller.api;

import com.biliwind.blog.common.exception.BadRequestException;
import com.biliwind.blog.common.exception.ConflictException;
import com.biliwind.blog.common.security.UserTokenVerifier;
import com.biliwind.blog.context.RegionContext;
import com.biliwind.blog.model.BlogRegion;
import com.biliwind.blog.model.MofhEvent;
import com.biliwind.blog.model.User;
import com.biliwind.blog.service.mofh.MofhApiClient.CheckAvailableResult;
import com.biliwind.blog.service.mofh.MofhHostingService;
import com.biliwind.blog.service.mofh.MofhHostingService.AccountView;
import com.biliwind.blog.service.mofh.MofhHostingService.CredentialsView;
import com.biliwind.blog.service.mofh.MofhSettingsService;
import com.biliwind.blog.service.mofh.MofhSettingsService.MofhSettings;
import com.biliwind.blog.service.security.ClientIpResolver;
import com.biliwind.blog.service.security.SecurityRateLimitService;
import io.vertx.ext.web.RoutingContext;
import jakarta.inject.Inject;
import jakarta.ws.rs.*;
import jakarta.ws.rs.core.Context;
import jakarta.ws.rs.core.Cookie;
import jakarta.ws.rs.core.HttpHeaders;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Response;

import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 前台用户 MOFH 免费主机 API（严格限制仅对非 CN 区域开放）。
 */
@Path("/api/user/mofh")
@Produces(MediaType.APPLICATION_JSON)
@Consumes(MediaType.APPLICATION_JSON)
public class UserMofhController {

    @Inject
    RegionContext regionContext;

    @Inject
    MofhSettingsService mofhSettingsService;

    @Inject
    MofhHostingService mofhHostingService;

    @Inject
    UserTokenVerifier tokenVerifier;

    @Inject
    SecurityRateLimitService securityRateLimitService;

    @Inject
    ClientIpResolver clientIpResolver;

    @Inject
    RoutingContext routingContext;

    @GET
    @Path("/config")
    public Response config(@Context HttpHeaders headers) {
        Response guard = checkRegionAndEnabled();
        if (guard != null) {
            return guard;
        }
        MofhSettings settings = mofhSettingsService.current();
        User user = resolveActiveUser(headers);
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("enabled", settings.enabled());
        data.put("configured", settings.isConfigured());
        data.put("allowedSubdomains", settings.allowedSubdomains());
        data.put("allowCustomDomain", settings.allowCustomDomain());
        data.put("nameservers", settings.nameservers());
        data.put("vpanelUrl", settings.vpanelUrl());
        data.put("ftpHost", settings.ftpHost());
        data.put("mysqlHostHint", settings.mysqlHostHint());
        data.put("maxAccountsPerUser", settings.maxAccountsPerUser());
        data.put("requireVerifiedEmail", settings.requireVerifiedEmail());
        data.put("defaultPlan", settings.defaultPlan());
        data.put("notice", settings.notice());
        data.put("loggedIn", user != null);
        data.put("emailVerified", user != null && user.emailVerifiedAt != null);
        data.put("userEmail", user != null ? user.email : "");
        return Response.ok(Map.of("success", true, "data", data)).build();
    }

    @POST
    @Path("/check-domain")
    public Response checkDomain(DomainCheckRequest request) {
        Response guard = checkRegionAndEnabled();
        if (guard != null) {
            return guard;
        }
        String clientIp = resolveClientIp();
        if (!securityRateLimitService.tryAcquire("mofh-check-domain:" + clientIp, 30, Duration.ofMinutes(1))) {
            return tooManyRequests("域名查询过于频繁，请稍后再试");
        }
        if (request == null || request.domain() == null || request.domain().isBlank()) {
            return badRequest("请输入要查询的域名");
        }
        try {
            CheckAvailableResult result = mofhHostingService.checkDomainAvailability(
                    regionContext.getCurrentRegion(), request.domain());
            return Response.ok(Map.of(
                    "success", result.success(),
                    "available", result.available(),
                    "message", result.message()
            )).build();
        } catch (RuntimeException e) {
            return mapException(e);
        }
    }

    @GET
    @Path("/accounts")
    public Response listAccounts(@Context HttpHeaders headers) {
        Response guard = checkRegionAndEnabled();
        if (guard != null) {
            return guard;
        }
        User user = resolveActiveUser(headers);
        if (user == null) {
            return unauthorized();
        }
        try {
            List<AccountView> accounts = mofhHostingService.listUserAccounts(regionContext.getCurrentRegion(), user.id);
            return Response.ok(Map.of("success", true, "data", accounts)).build();
        } catch (RuntimeException e) {
            return mapException(e);
        }
    }

    @POST
    @Path("/accounts")
    public Response createAccount(CreateAccountRequest request, @Context HttpHeaders headers) {
        Response guard = checkRegionAndEnabled();
        if (guard != null) {
            return guard;
        }
        User user = resolveActiveUser(headers);
        if (user == null) {
            return unauthorized();
        }
        String clientIp = resolveClientIp();
        if (!securityRateLimitService.tryAcquire("mofh-create-user:" + user.id, 5, Duration.ofHours(1))
                || !securityRateLimitService.tryAcquire("mofh-create-ip:" + clientIp, 10, Duration.ofHours(1))) {
            return tooManyRequests("创建主机请求过于频繁，请稍后再试");
        }
        if (request == null) {
            return badRequest("请求参数不能为空");
        }
        try {
            AccountView view = mofhHostingService.createAccount(
                    regionContext.getCurrentRegion(),
                    user.id,
                    request.domain(),
                    request.password(),
                    request.label(),
                    request.contactEmail()
            );
            return Response.status(Response.Status.CREATED)
                    .entity(Map.of("success", true, "data", view, "message", "免费主机账号创建成功"))
                    .build();
        } catch (RuntimeException e) {
            return mapException(e);
        }
    }

    @GET
    @Path("/accounts/{id}/credentials")
    public Response revealCredentials(@PathParam("id") Long id, @Context HttpHeaders headers) {
        Response guard = checkRegionAndEnabled();
        if (guard != null) {
            return guard;
        }
        User user = resolveActiveUser(headers);
        if (user == null) {
            return unauthorized();
        }
        try {
            CredentialsView credentials = mofhHostingService.revealCredentials(
                    regionContext.getCurrentRegion(), user.id, id);
            return Response.ok(Map.of("success", true, "data", credentials)).build();
        } catch (RuntimeException e) {
            return mapException(e);
        }
    }

    @POST
    @Path("/accounts/{id}/password")
    public Response changePassword(@PathParam("id") Long id,
                                   ChangePasswordRequest request,
                                   @Context HttpHeaders headers) {
        Response guard = checkRegionAndEnabled();
        if (guard != null) {
            return guard;
        }
        User user = resolveActiveUser(headers);
        if (user == null) {
            return unauthorized();
        }
        if (!securityRateLimitService.tryAcquire("mofh-passwd-user:" + user.id, 10, Duration.ofMinutes(15))) {
            return tooManyRequests("修改密码过于频繁，请稍后再试");
        }
        if (request == null || request.newPassword() == null) {
            return badRequest("请输入新密码");
        }
        try {
            AccountView updated = mofhHostingService.changePassword(
                    regionContext.getCurrentRegion(), user.id, id, request.newPassword());
            return Response.ok(Map.of("success", true, "data", updated, "message", "主机密码已更新")).build();
        } catch (RuntimeException e) {
            return mapException(e);
        }
    }

    @POST
    @Path("/accounts/{id}/suspend")
    public Response suspendAccount(@PathParam("id") Long id,
                                   SuspendRequest request,
                                   @Context HttpHeaders headers) {
        Response guard = checkRegionAndEnabled();
        if (guard != null) {
            return guard;
        }
        User user = resolveActiveUser(headers);
        if (user == null) {
            return unauthorized();
        }
        if (!securityRateLimitService.tryAcquire("mofh-state-user:" + user.id, 10, Duration.ofMinutes(10))) {
            return tooManyRequests("操作过于频繁，请稍后再试");
        }
        try {
            AccountView updated = mofhHostingService.suspendAccount(
                    regionContext.getCurrentRegion(), user.id, id, request == null ? null : request.reason());
            return Response.ok(Map.of("success", true, "data", updated, "message", "主机已暂停")).build();
        } catch (RuntimeException e) {
            return mapException(e);
        }
    }

    @POST
    @Path("/accounts/{id}/unsuspend")
    public Response unsuspendAccount(@PathParam("id") Long id, @Context HttpHeaders headers) {
        Response guard = checkRegionAndEnabled();
        if (guard != null) {
            return guard;
        }
        User user = resolveActiveUser(headers);
        if (user == null) {
            return unauthorized();
        }
        if (!securityRateLimitService.tryAcquire("mofh-state-user:" + user.id, 10, Duration.ofMinutes(10))) {
            return tooManyRequests("操作过于频繁，请稍后再试");
        }
        try {
            AccountView updated = mofhHostingService.unsuspendAccount(
                    regionContext.getCurrentRegion(), user.id, id);
            return Response.ok(Map.of("success", true, "data", updated, "message", "主机已恢复激活")).build();
        } catch (RuntimeException e) {
            return mapException(e);
        }
    }

    @POST
    @Path("/accounts/{id}/domains/sync")
    public Response syncDomains(@PathParam("id") Long id, @Context HttpHeaders headers) {
        Response guard = checkRegionAndEnabled();
        if (guard != null) {
            return guard;
        }
        User user = resolveActiveUser(headers);
        if (user == null) {
            return unauthorized();
        }
        if (!securityRateLimitService.tryAcquire("mofh-sync-user:" + user.id, 15, Duration.ofMinutes(5))) {
            return tooManyRequests("域名同步过于频繁，请稍后再试");
        }
        try {
            AccountView updated = mofhHostingService.syncUserDomains(
                    regionContext.getCurrentRegion(), user.id, id);
            return Response.ok(Map.of("success", true, "data", updated, "message", "域名列表已同步")).build();
        } catch (RuntimeException e) {
            return mapException(e);
        }
    }

    @GET
    @Path("/accounts/{id}/events")
    public Response accountEvents(@PathParam("id") Long id,
                                  @QueryParam("limit") @DefaultValue("20") int limit,
                                  @Context HttpHeaders headers) {
        Response guard = checkRegionAndEnabled();
        if (guard != null) {
            return guard;
        }
        User user = resolveActiveUser(headers);
        if (user == null) {
            return unauthorized();
        }
        try {
            List<MofhEvent> events = mofhHostingService.listAccountEvents(
                    regionContext.getCurrentRegion(), user.id, id, limit);
            return Response.ok(Map.of("success", true, "data", events)).build();
        } catch (RuntimeException e) {
            return mapException(e);
        }
    }

    private Response checkRegionAndEnabled() {
        if (regionContext.getCurrentRegion() == BlogRegion.CN) {
            return Response.status(Response.Status.FORBIDDEN)
                    .entity(Map.of("success", false, "message", "该免费主机服务仅对非 CN 区域开放"))
                    .build();
        }
        if (!mofhSettingsService.current().enabled()) {
            return Response.status(Response.Status.SERVICE_UNAVAILABLE)
                    .entity(Map.of("success", false, "message", "免费主机服务暂未开启"))
                    .build();
        }
        return null;
    }

    private User resolveActiveUser(HttpHeaders headers) {
        if (headers == null) {
            return null;
        }
        Cookie cookie = headers.getCookies().get("user_token");
        if (cookie == null || cookie.getValue() == null || cookie.getValue().isBlank()) {
            return null;
        }
        UserTokenVerifier.VerifiedToken verified = tokenVerifier.verify(cookie.getValue());
        if (verified == null) {
            return null;
        }
        User user = User.find("id = ?1 and deletedAt is null", verified.uid()).firstResult();
        return (user != null && user.status == 1) ? user : null;
    }

    private String resolveClientIp() {
        if (routingContext == null || clientIpResolver == null) {
            return "unknown";
        }
        return clientIpResolver.resolve(routingContext).clientIp();
    }

    private Response mapException(RuntimeException exception) {
        if (exception instanceof ForbiddenException) {
            return Response.status(Response.Status.FORBIDDEN)
                    .entity(Map.of("success", false, "message", exception.getMessage()))
                    .build();
        }
        if (exception instanceof NotFoundException) {
            return Response.status(Response.Status.NOT_FOUND)
                    .entity(Map.of("success", false, "message", exception.getMessage()))
                    .build();
        }
        if (exception instanceof ConflictException) {
            return Response.status(Response.Status.CONFLICT)
                    .entity(Map.of("success", false, "message", exception.getMessage()))
                    .build();
        }
        if (exception instanceof BadRequestException || exception instanceof IllegalArgumentException) {
            return badRequest(exception.getMessage());
        }
        if (exception instanceof ServiceUnavailableException) {
            return Response.status(Response.Status.SERVICE_UNAVAILABLE)
                    .entity(Map.of("success", false, "message", exception.getMessage()))
                    .build();
        }
        return Response.serverError()
                .entity(Map.of("success", false, "message", "MOFH 服务请求失败，请稍后重试"))
                .build();
    }

    private Response unauthorized() {
        return Response.status(Response.Status.UNAUTHORIZED)
                .entity(Map.of("success", false, "message", "请先登录后再操作"))
                .build();
    }

    private Response badRequest(String message) {
        return Response.status(Response.Status.BAD_REQUEST)
                .entity(Map.of("success", false, "message", message == null ? "请求参数错误" : message))
                .build();
    }

    private Response tooManyRequests(String message) {
        return Response.status(429)
                .entity(Map.of("success", false, "message", message))
                .build();
    }

    public record DomainCheckRequest(String domain) {
    }

    public record CreateAccountRequest(String domain, String password, String label, String contactEmail) {
    }

    public record ChangePasswordRequest(String newPassword) {
    }

    public record SuspendRequest(String reason) {
    }
}
