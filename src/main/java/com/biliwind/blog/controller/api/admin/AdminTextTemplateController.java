package com.biliwind.blog.controller.api.admin;

import com.biliwind.blog.context.AdminRequestContext;
import com.biliwind.blog.controller.api.admin.dto.AdminTextTemplateDtos.*;
import com.biliwind.blog.service.AuditService;
import com.biliwind.blog.service.TextTemplateService;
import com.biliwind.blog.service.edge.EdgeWriteGuard;
import jakarta.inject.Inject;
import jakarta.ws.rs.*;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Response;
import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.security.SecurityRequirement;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;

import java.util.Map;

@Path("/api/admin/text-templates")
@Produces(MediaType.APPLICATION_JSON)
@Consumes(MediaType.APPLICATION_JSON)
@Tag(name = "AdminTextTemplate")
@SecurityRequirement(name = "adminBearerAuth")
public class AdminTextTemplateController {

    @Inject
    TextTemplateService textTemplateService;

    @Inject
    AdminRequestContext adminRequestContext;

    @Inject
    EdgeWriteGuard edgeWriteGuard;

    @Inject
    AuditService auditService;

    @GET
    @Operation(summary = "分页获取文本模板列表及引用统计")
    public TextTemplateListResult list(
            @QueryParam("page") @DefaultValue("1") int page,
            @QueryParam("pageSize") @DefaultValue("24") int pageSize,
            @QueryParam("keyword") String keyword,
            @QueryParam("filter") @DefaultValue("all") String filter
    ) {
        return textTemplateService.listTemplates(page, pageSize, keyword, filter);
    }

    @GET
    @Path("/{id}")
    @Operation(summary = "获取文本模板详情及引用文章列表")
    public TextTemplateItem get(@PathParam("id") Long id) {
        return textTemplateService.getTemplate(id);
    }

    @POST
    @Operation(summary = "创建文本模板")
    public Response create(TextTemplateSaveRequest request) {
        edgeWriteGuard.rejectWriteOnEdge("创建文本模板");
        TextTemplateItem created = textTemplateService.createTemplate(request, adminRequestContext.getUserId());
        auditService.log("text_template", created.id(), "create", null,
                Map.of("name", created.name(), "slug", created.slug()));
        return Response.status(Response.Status.CREATED).entity(created).build();
    }

    @PUT
    @Path("/{id}")
    @Operation(summary = "更新文本模板并同步所有引用处")
    public TextTemplateUpdateResult update(@PathParam("id") Long id, TextTemplateSaveRequest request) {
        edgeWriteGuard.rejectWriteOnEdge("更新文本模板");
        TextTemplateUpdateResult result = textTemplateService.updateTemplate(
                id, request, adminRequestContext.getUserId());
        auditService.log("text_template", id, "update", null,
                Map.of(
                        "name", result.template().name(),
                        "slug", result.template().slug(),
                        "affectedPostCount", result.affectedPostCount()
                ));
        return result;
    }

    @DELETE
    @Path("/{id}")
    @Operation(summary = "删除文本模板")
    public Response delete(
            @PathParam("id") Long id,
            @QueryParam("force") @DefaultValue("false") boolean force
    ) {
        edgeWriteGuard.rejectWriteOnEdge("删除文本模板");
        int affectedPostCount = textTemplateService.deleteTemplate(id, force, adminRequestContext.getUserId());
        auditService.log("text_template", id, "delete", null,
                Map.of("force", force, "affectedPostCount", affectedPostCount));
        return Response.ok(Map.of("success", true, "id", id, "affectedPostCount", affectedPostCount)).build();
    }

    @POST
    @Path("/scan")
    @Operation(summary = "重建所有文章的文本模板引用统计")
    public TextTemplateScanResult scan() {
        edgeWriteGuard.rejectWriteOnEdge("重建文本模板引用统计");
        TextTemplateScanResult result = textTemplateService.rebuildReferences();
        auditService.log("text_template", "all", "scan", null,
                Map.of(
                        "postsScanned", result.postsScanned(),
                        "referencesCreated", result.referencesCreated(),
                        "unreferenced", result.unreferenced()
                ));
        return result;
    }
}
