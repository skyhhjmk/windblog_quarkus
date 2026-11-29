package com.biliwind.blog.controller.api;

import com.biliwind.blog.service.mofh.MofhHostingService;
import com.biliwind.blog.service.mofh.MofhHostingService.CallbackResult;
import jakarta.inject.Inject;
import jakarta.ws.rs.*;
import jakarta.ws.rs.core.Context;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.MultivaluedMap;
import jakarta.ws.rs.core.Response;
import jakarta.ws.rs.core.UriInfo;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * MyOwnFreeHost (MOFH) 异步 Webhook 回调接收端点。
 */
@Path("/api/webhooks/mofh")
@Produces(MediaType.APPLICATION_JSON)
public class MofhCallbackController {

    @Inject
    MofhHostingService mofhHostingService;

    @POST
    @Path("/callback")
    @Consumes(MediaType.APPLICATION_FORM_URLENCODED)
    public Response handlePostCallback(@QueryParam("token") String queryToken,
                                       @HeaderParam("X-Mofh-Callback-Token") String headerToken,
                                       MultivaluedMap<String, String> formParams,
                                       @Context UriInfo uriInfo) {
        Map<String, String> merged = new LinkedHashMap<>();
        if (uriInfo != null) {
            copyFirstValues(uriInfo.getQueryParameters(), merged);
        }
        if (formParams != null) {
            copyFirstValues(formParams, merged);
        }
        String token = firstNonBlank(headerToken, queryToken, merged.get("token"));
        try {
            CallbackResult result = mofhHostingService.handleCallback(token, merged);
            return Response.ok(Map.of(
                    "success", result.accepted(),
                    "matched", result.matchedAccount(),
                    "status", result.status() == null ? "" : result.status()
            )).build();
        } catch (ForbiddenException e) {
            return Response.status(Response.Status.FORBIDDEN)
                    .entity(Map.of("success", false, "message", e.getMessage()))
                    .build();
        }
    }

    @GET
    @Path("/callback")
    public Response handleGetCallback(@QueryParam("token") String queryToken,
                                      @HeaderParam("X-Mofh-Callback-Token") String headerToken,
                                      @Context UriInfo uriInfo) {
        Map<String, String> merged = new LinkedHashMap<>();
        if (uriInfo != null) {
            copyFirstValues(uriInfo.getQueryParameters(), merged);
        }
        String token = firstNonBlank(headerToken, queryToken, merged.get("token"));
        try {
            CallbackResult result = mofhHostingService.handleCallback(token, merged);
            return Response.ok(Map.of(
                    "success", result.accepted(),
                    "matched", result.matchedAccount(),
                    "status", result.status() == null ? "" : result.status()
            )).build();
        } catch (ForbiddenException e) {
            return Response.status(Response.Status.FORBIDDEN)
                    .entity(Map.of("success", false, "message", e.getMessage()))
                    .build();
        }
    }

    private static void copyFirstValues(MultivaluedMap<String, String> source, Map<String, String> target) {
        if (source == null) {
            return;
        }
        for (Map.Entry<String, List<String>> entry : source.entrySet()) {
            if (entry.getValue() != null && !entry.getValue().isEmpty()) {
                target.put(entry.getKey(), entry.getValue().get(0));
            }
        }
    }

    private static String firstNonBlank(String... values) {
        for (String value : values) {
            if (value != null && !value.isBlank()) {
                return value.trim();
            }
        }
        return null;
    }
}
