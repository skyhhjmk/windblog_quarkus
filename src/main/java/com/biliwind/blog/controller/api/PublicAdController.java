package com.biliwind.blog.controller.api;

import com.biliwind.blog.service.AdManagementService;
import jakarta.inject.Inject;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.PathParam;
import jakarta.ws.rs.Produces;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Response;

import java.util.Map;

@Path("/api/public/ads")
@Produces(MediaType.APPLICATION_JSON)
public class PublicAdController {

    @Inject
    AdManagementService adManagementService;

    @POST
    @Path("/{id}/click")
    public Response recordClick(@PathParam("id") Long id) {
        adManagementService.recordClick(id);
        return Response.ok(Map.of("success", true)).build();
    }
}
