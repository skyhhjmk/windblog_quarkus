package com.biliwind.blog.controller;

import com.biliwind.blog.common.helper.PjaxHelper;
import com.biliwind.blog.common.security.UserTokenVerifier;
import com.biliwind.blog.context.LanguageContext;
import com.biliwind.blog.context.RegionContext;
import com.biliwind.blog.model.User;
import com.biliwind.blog.service.PageRenderModel;
import com.biliwind.blog.service.PageRenderer;
import com.biliwind.blog.service.PageView;
import com.biliwind.blog.service.mofh.MofhSettingsService;
import com.biliwind.blog.service.mofh.MofhSettingsService.MofhSettings;
import jakarta.inject.Inject;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.NotFoundException;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.Produces;
import jakarta.ws.rs.core.Context;
import jakarta.ws.rs.core.Cookie;
import jakarta.ws.rs.core.HttpHeaders;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Response;

/**
 * MyOwnFreeHost (MOFH) 免费主机前台控制台页面控制器（仅对非 CN 区域开放）。
 */
@Path("/hosting")
public class HostingController {

    @Inject
    RegionContext regionContext;

    @Inject
    LanguageContext languageContext;

    @Inject
    PageRenderer pageRenderer;

    @Inject
    MofhSettingsService mofhSettingsService;

    @Inject
    UserTokenVerifier tokenVerifier;

    @GET
    @Produces(MediaType.TEXT_HTML)
    public Response hostingPage(@Context HttpHeaders headers) {
        if (!mofhSettingsService.isPubliclyAvailable(regionContext.getCurrentRegion())) {
            throw new NotFoundException("页面不存在");
        }

        MofhSettings settings = mofhSettingsService.current();
        User currentUser = resolveActiveUser(headers);
        boolean isPjax = PjaxHelper.isPjaxRequest(headers);

        PageRenderModel model = new PageRenderModel()
                .put("pjaxRequest", isPjax)
                .put("language", languageContext.getLang())
                .put("loggedIn", currentUser != null)
                .put("currentUser", currentUser)
                .put("emailVerified", currentUser != null && currentUser.emailVerifiedAt != null)
                .put("mofhConfigured", settings.isConfigured())
                .put("mofhConfig", settings)
                .put("allowedSubdomains", settings.allowedSubdomains())
                .put("nameservers", settings.nameservers());

        return Response.ok(pageRenderer.render(PageView.HOSTING, headers, model))
                .type(MediaType.TEXT_HTML_TYPE)
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .build();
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
}
