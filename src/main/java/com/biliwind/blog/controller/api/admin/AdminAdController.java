package com.biliwind.blog.controller.api.admin;

import com.biliwind.blog.controller.api.admin.dto.AdminAdDtos.*;
import com.biliwind.blog.service.AdManagementService;
import com.biliwind.blog.service.AuditService;
import com.biliwind.blog.service.edge.EdgeWriteGuard;
import jakarta.inject.Inject;
import jakarta.ws.rs.*;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Response;
import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.security.SecurityRequirement;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;

import java.util.List;
import java.util.Map;

@Path("/api/admin/ads")
@Produces(MediaType.APPLICATION_JSON)
@Consumes(MediaType.APPLICATION_JSON)
@Tag(name = "AdminAds")
@SecurityRequirement(name = "adminBearerAuth")
public class AdminAdController {

    @Inject
    AdManagementService adManagementService;

    @Inject
    EdgeWriteGuard edgeWriteGuard;

    @Inject
    AuditService auditService;

    @GET
    @Operation(summary = "获取广告素材列表")
    public List<AdResponse> listAds(
            @QueryParam("keyword") String keyword,
            @QueryParam("enabled") Boolean enabled,
            @QueryParam("creativeType") String creativeType) {
        return adManagementService.listAds(keyword, enabled, creativeType);
    }

    @POST
    @Operation(summary = "创建广告素材")
    public Response createAd(AdUpsertRequest request) {
        edgeWriteGuard.rejectWriteOnEdge("创建广告");
        AdResponse created = adManagementService.createAd(request);
        auditService.log("ad", created.id(), "create", null, Map.of("title", created.title()));
        return Response.status(Response.Status.CREATED).entity(created).build();
    }

    @PUT
    @Path("/{id}")
    @Operation(summary = "更新广告素材")
    public AdResponse updateAd(@PathParam("id") Long id, AdUpsertRequest request) {
        edgeWriteGuard.rejectWriteOnEdge("更新广告");
        AdResponse updated = adManagementService.updateAd(id, request);
        auditService.log("ad", id, "update", null, Map.of("title", updated.title()));
        return updated;
    }

    @DELETE
    @Path("/{id}")
    @Operation(summary = "删除广告素材")
    public Response deleteAd(@PathParam("id") Long id) {
        edgeWriteGuard.rejectWriteOnEdge("删除广告");
        adManagementService.deleteAd(id);
        auditService.log("ad", id, "delete", null, null);
        return Response.ok(Map.of("success", true)).build();
    }

    @GET
    @Path("/placements")
    @Operation(summary = "获取全站广告投放位置配置")
    public List<PlacementResponse> listPlacements() {
        return adManagementService.listPlacements();
    }

    @PUT
    @Path("/placements/{slotKey}")
    @Operation(summary = "更新广告投放位置配置与绑定广告")
    public PlacementResponse updatePlacement(@PathParam("slotKey") String slotKey, PlacementUpdateRequest request) {
        edgeWriteGuard.rejectWriteOnEdge("更新广告投放位置");
        PlacementResponse updated = adManagementService.updatePlacement(slotKey, request);
        auditService.log("ad_placement", slotKey, "update", null,
                Map.of("enabled", updated.enabled(), "itemCount", updated.items().size()));
        return updated;
    }
}
