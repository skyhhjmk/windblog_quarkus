package com.biliwind.blog.controller.api.admin;

import com.biliwind.blog.common.exception.BadRequestException;
import com.biliwind.blog.controller.api.admin.dto.AdminMediaDtos;
import com.biliwind.blog.model.Media;
import com.biliwind.blog.model.User;
import com.biliwind.blog.service.MediaManagementService;
import com.biliwind.blog.service.MediaChunkUploadService;
import com.biliwind.blog.common.security.SensitiveMessageSanitizer;
import com.biliwind.blog.service.edge.EdgeWriteGuard;
import io.smallrye.common.annotation.Blocking;
import jakarta.inject.Inject;
import jakarta.transaction.Transactional;
import jakarta.ws.rs.*;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Response;
import jakarta.ws.rs.core.Response.Status;
import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;
import org.jboss.resteasy.reactive.RestForm;
import org.jboss.resteasy.reactive.multipart.FileUpload;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.time.Duration;
import java.util.List;
import java.util.Map;

@Path("/api/admin/media")
@Produces(MediaType.APPLICATION_JSON)
@Consumes(MediaType.APPLICATION_JSON)
@Tag(name = "AdminMedia")
public class AdminMediaController {

    @Inject
    MediaManagementService mediaService;

    @Inject
    MediaChunkUploadService chunkUploadService;

    @Inject
    com.biliwind.blog.service.PostAccessService postAccessService;

    @Inject
    com.biliwind.blog.service.MediaReferenceRebuildService mediaReferenceRebuildService;

    @Inject
    com.biliwind.blog.context.AdminRequestContext adminRequestContext;

    @Inject
    jakarta.enterprise.event.Event<com.biliwind.blog.service.edge.DataSyncEvent> dataSyncEvent;

    @Inject
    com.biliwind.blog.service.RegionValidationService regionValidationService;

    @Inject
    EdgeWriteGuard edgeWriteGuard;

    @GET
    @Operation(summary = "列出媒体资源")
    public AdminMediaDtos.MediaListResult list(
            @QueryParam("page") @DefaultValue("1") int page,
            @QueryParam("pageSize") @DefaultValue("20") int pageSize,
            @QueryParam("unreferenced") @DefaultValue("false") boolean unreferenced,
            @QueryParam("failedOnly") @DefaultValue("false") boolean failedOnly,
            @QueryParam("mediaType") Short mediaType) {
        return mediaService.listMedia(page, pageSize, unreferenced, failedOnly, mediaType);
    }

    @GET
    @Path("/find")
    @Operation(summary = "根据 URL 查找媒体详情")
    public AdminMediaDtos.MediaItem find(@QueryParam("url") String url) {
        mustFindOperator();
        Media media = mediaService.findByUrl(url);
        if (media == null) {
            throw new NotFoundException("未找到匹配的媒体资源: " + url);
        }
        // 加载引用列表
        List<com.biliwind.blog.model.PostMedia> references = com.biliwind.blog.model.PostMedia.find("media.id = ?1", media.id).list();
        return mediaService.toDto(media, references);
    }

    @GET
    @Path("/{id}")
    @Operation(summary = "获取媒体详情")
    public AdminMediaDtos.MediaItem get(@PathParam("id") Long id) {
        mustFindOperator();
        Media media = Media.findById(id);
        if (media == null || media.deletedAt != null) {
            throw new NotFoundException("媒体不存在");
        }
        List<com.biliwind.blog.model.PostMedia> references = com.biliwind.blog.model.PostMedia.find("media.id = ?1", media.id).list();
        return mediaService.toDto(media, references);
    }

    @POST
    @Path("/upload")
    @Consumes(MediaType.MULTIPART_FORM_DATA)
    @Transactional
    @Operation(summary = "上传媒体文件")
    public AdminMediaDtos.MediaItem upload(@RestForm("file") FileUpload filePart) {
        edgeWriteGuard.rejectWriteOnEdge("上传媒体");
        User operator = mustFindOperator();
        if (filePart == null) {
            throw new BadRequestException("缺少 file 字段");
        }
        String fileName = filePart.fileName();
        String mimeType = filePart.contentType();
        long declaredSize = filePart.size();
        try (InputStream stream = Files.newInputStream(filePart.filePath())) {
            Media media = mediaService.storeUploadedMedia(operator, stream, fileName, mimeType, declaredSize);
            dataSyncEvent.fire(new com.biliwind.blog.service.edge.DataSyncEvent("MEDIA", media.id, "UPSERT"));
            return mediaService.toDto(media, List.of());
        } catch (IOException e) {
            throw new BadRequestException("无法读取上传内容");
        }
    }

    @POST
    @Path("/scan")
    @Transactional
    @Operation(summary = "重建媒体引用索引")
    public AdminMediaDtos.MediaScanJob scan() {
        mustFindOperator();
        com.biliwind.blog.model.MediaReferenceRebuildJob job = mediaReferenceRebuildService.start();
        return toMediaScanJob(job);
    }

    @POST
    @Path("/upload/session")
    @Operation(summary = "创建媒体分片上传会话")
    public AdminMediaDtos.MediaUploadSession initiateChunkUpload(
        AdminMediaDtos.MediaUploadSessionRequest request) {
        User operator = mustFindOperator();
        edgeWriteGuard.rejectWriteOnEdge("创建媒体分片上传");
        if (request == null) {
            throw new BadRequestException("缺少分片上传参数");
        }
        MediaChunkUploadService.Session session = chunkUploadService.initiate(
                operator, request.fileName(), request.mimeType(), request.totalSize());
        return toUploadSession(session);
    }

    @GET
    @Path("/upload/session/{uploadId}")
    @Operation(summary = "获取媒体分片上传状态")
    public AdminMediaDtos.MediaUploadSession uploadStatus(@PathParam("uploadId") String uploadId) {
        MediaChunkUploadService.Session session = chunkUploadService.status(mustFindOperator(), uploadId);
        return toUploadSession(session);
    }

    @PUT
    @Path("/upload/session/{uploadId}/chunk/{chunkIndex}")
    @Consumes(MediaType.APPLICATION_OCTET_STREAM)
    @Operation(summary = "上传一个媒体分片")
    public AdminMediaDtos.MediaUploadSession uploadChunk(
            @PathParam("uploadId") String uploadId,
            @PathParam("chunkIndex") int chunkIndex,
            @HeaderParam("X-Chunk-Sha256") String chunkSha256,
            InputStream input) {
        edgeWriteGuard.rejectWriteOnEdge("上传媒体分片");
        MediaChunkUploadService.Session session = chunkUploadService.writeChunk(
                mustFindOperator(), uploadId, chunkIndex, input, chunkSha256);
        return toUploadSession(session);
    }

    @POST
    @Path("/upload/session/{uploadId}/complete")
    @Blocking
    @Transactional
    @Operation(summary = "完成媒体分片上传")
    public AdminMediaDtos.MediaItem completeChunkUpload(@PathParam("uploadId") String uploadId) {
        edgeWriteGuard.rejectWriteOnEdge("完成媒体分片上传");
        User operator = mustFindOperator();
        Media media = chunkUploadService.complete(operator, uploadId);
        dataSyncEvent.fire(new com.biliwind.blog.service.edge.DataSyncEvent("MEDIA", media.id, "UPSERT"));
        return mediaService.toDto(media, List.of());
    }

    private AdminMediaDtos.MediaUploadSession toUploadSession(MediaChunkUploadService.Session session) {
        return new AdminMediaDtos.MediaUploadSession(
                session.uploadId(), session.chunkSize(), session.chunkCount(),
                session.totalSize(), session.uploadedChunks());
    }

    @GET
    @Path("/scan/{jobId}")
    @Operation(summary = "获取媒体引用重建任务状态")
    public AdminMediaDtos.MediaScanJob scanStatus(@PathParam("jobId") Long jobId) {
        mustFindOperator();
        com.biliwind.blog.model.MediaReferenceRebuildJob job = mediaReferenceRebuildService.find(jobId);
        if (job == null) {
            throw new NotFoundException("媒体引用重建任务不存在");
        }
        return toMediaScanJob(job);
    }

    private AdminMediaDtos.MediaScanJob toMediaScanJob(
            com.biliwind.blog.model.MediaReferenceRebuildJob job) {
        return new AdminMediaDtos.MediaScanJob(job.id, job.status, job.postsScanned,
                job.referencesCreated, job.unreferencedMedia, job.lastError, job.createdAt, job.updatedAt);
    }

    @POST
    @Path("/{id}/retry")
    @Transactional
    @Operation(summary = "重试导入失败的媒体")
    public AdminMediaDtos.MediaItem retry(@PathParam("id") Long id) {
        mustFindOperator();
        try {
            Media media = mediaService.retryImport(id);
            return mediaService.toDto(media, List.of());
        } catch (IOException e) {
            throw new BadRequestException("重试失败: "
                    + SensitiveMessageSanitizer.sanitize(e.getMessage()));
        }
    }

    @POST
    @Path("/{id}/virus-scan")
    @Operation(summary = "扫描媒体文件病毒")
    public AdminMediaDtos.MediaItem virusScan(@PathParam("id") Long id) {
        edgeWriteGuard.rejectWriteOnEdge("手动扫描媒体病毒");
        mustFindOperator();
        Media media = mediaService.scanVirus(id);
        if (media == null) {
            throw new NotFoundException("媒体不存在");
        }
        dataSyncEvent.fire(new com.biliwind.blog.service.edge.DataSyncEvent("MEDIA", media.id, "UPSERT"));
        List<com.biliwind.blog.model.PostMedia> references =
                com.biliwind.blog.model.PostMedia.find("media.id = ?1", media.id).list();
        return mediaService.toDto(media, references);
    }

    @POST
    @Path("/batch-retry")
    @Operation(summary = "批量重试导入失败的媒体")
    public AdminMediaDtos.BatchRetryResult batchRetry() {
        mustFindOperator();
        return mediaService.batchRetryFailedImports();
    }

    @PATCH
    @Path("/{id}")
    @Transactional
    @Operation(summary = "更新媒体设置")
    public AdminMediaDtos.MediaItem update(@PathParam("id") Long id, AdminMediaDtos.MediaUpdateRequest request) {
        edgeWriteGuard.rejectWriteOnEdge("更新媒体");
        mustFindOperator();
        Media media = Media.findById(id);
        if (media == null) {
            throw new NotFoundException("媒体不存在");
        }
        boolean syncPolicyChanged = false;
        if (request.visibilityRegions() != null) {
            media.visibilityRegions = regionValidationService.validateAndFilterRegions(request.visibilityRegions());
            syncPolicyChanged = true;
        }
        if (request.hiddenRegions() != null) {
            media.hiddenRegions = regionValidationService.validateAndFilterRegions(request.hiddenRegions());
            syncPolicyChanged = true;
        }
        if (request.syncStorageClasses() != null) {
            media.syncStorageClasses = validateStorageClassNames(request.syncStorageClasses());
            syncPolicyChanged = true;
        }
        if (request.skipStorageClasses() != null) {
            media.skipStorageClasses = validateStorageClassNames(request.skipStorageClasses());
            syncPolicyChanged = true;
        }
        if (!storageService.hasNormalPlacement(media)) {
            throw new WebApplicationException("媒体必须保留至少一个合规的普通副本落点",
                    Response.Status.CONFLICT);
        }
        media.persist();
        if (syncPolicyChanged) {
            storageService.initializeStorageClassesForMedia(media.id);
            storageService.scheduleSyncForMedia(media.id);
        }
        dataSyncEvent.fire(new com.biliwind.blog.service.edge.DataSyncEvent("MEDIA", media.id, "UPSERT"));
        return mediaService.toDto(media, List.of());
    }

    @POST
    @Path("/{id}/original-download-ticket")
    @Transactional
    @Operation(summary = "签发受保护原图的一次性下载票据")
    public Map<String, Object> issueOriginalDownloadTicket(@PathParam("id") Long id) {
        User operator = mustFindOperator();
        Media media = Media.find("id = ?1 and deletedAt is null", id).firstResult();
        if (media == null) {
            throw new NotFoundException("媒体不存在");
        }
        com.biliwind.blog.model.PostMedia protectedReference = null;
        List<com.biliwind.blog.model.PostMedia> references =
                com.biliwind.blog.model.PostMedia.find(
                        "select relation from PostMedia relation join fetch relation.post "
                                + "where relation.media.id = ?1", id).list();
        for (com.biliwind.blog.model.PostMedia reference : references) {
            if (postAccessService.isProtectedMediaReference(reference)) {
                protectedReference = reference;
                break;
            }
        }
        if (protectedReference == null || protectedReference.post == null) {
            throw new NotFoundException("该媒体没有受保护原图引用");
        }
        com.biliwind.blog.service.ContentAccessTicketService.IssuedTicket ticket =
                contentAccessTicketService.issueAdminMediaDownloadTicket(
                        media.id, protectedReference.post.id, operator.id, Duration.ofMinutes(2));
        return Map.of(
                "downloadPath", "/api/admin/media/download/" + ticket.token(),
                "expiresAt", ticket.expiresAt());
    }


    private User mustFindOperator() {
        Long userId = adminRequestContext.getUserId();
        if (userId == null) {
            throw unauthorized();
        }
        User user = User.find("id = ?1 and status = 1 and deletedAt is null", userId).firstResult();
        if (user == null) {
            throw unauthorized();
        }
        return user;
    }

    private WebApplicationException unauthorized() {
        return new WebApplicationException(Response.status(Status.UNAUTHORIZED)
                .type(MediaType.APPLICATION_JSON_TYPE)
                .entity(Map.of("success", false, "message", "需要登录后操作"))
                .build());
    }

    @Inject
    com.biliwind.blog.service.storage.StorageService storageService;

    @Inject
    com.biliwind.blog.service.ContentAccessTicketService contentAccessTicketService;

    private List<String> validateStorageClassNames(List<String> storageClassNames) {
        java.util.ArrayList<String> validNames = new java.util.ArrayList<>();
        if (storageClassNames == null) {
            return validNames;
        }
        List<com.biliwind.blog.model.StorageClassEntity> storageClasses = storageService.getAllStorageClassEntities();
        for (String requestedName : storageClassNames) {
            if (requestedName == null || requestedName.isBlank()) {
                continue;
            }
            String trimmedName = requestedName.trim();
            for (com.biliwind.blog.model.StorageClassEntity storageClass : storageClasses) {
                if (trimmedName.equals(storageClass.name)) {
                    validNames.add(trimmedName);
                    break;
                }
            }
        }
        return validNames;
    }
}
