package com.biliwind.blog.controller.api.admin.dto;

import io.quarkus.runtime.annotations.RegisterForReflection;

import java.time.OffsetDateTime;
import java.util.List;

public final class AdminTextTemplateDtos {

    private AdminTextTemplateDtos() {
    }

    @RegisterForReflection
    public record TextTemplateReferenceItem(
            Long postId,
            String postSlug,
            String postTitle,
            String postStatus,
            int occurrenceCount,
            OffsetDateTime referencedAt
    ) {
    }

    @RegisterForReflection
    public record TextTemplateItem(
            Long id,
            String name,
            String slug,
            String description,
            String content,
            Long createdBy,
            String createdByName,
            Long updatedBy,
            String updatedByName,
            OffsetDateTime createdAt,
            OffsetDateTime updatedAt,
            boolean referenced,
            int referenceCount,
            int totalOccurrences,
            List<TextTemplateReferenceItem> references
    ) {
    }

    @RegisterForReflection
    public record TextTemplateListResult(
            List<TextTemplateItem> items,
            long total,
            int page,
            int pageSize,
            long totalTemplates,
            long referencedTemplates,
            long unreferencedTemplates
    ) {
    }

    @RegisterForReflection
    public record TextTemplateSaveRequest(
            String name,
            String slug,
            String description,
            String content
    ) {
    }

    @RegisterForReflection
    public record TextTemplateUpdateResult(
            TextTemplateItem template,
            int affectedPostCount
    ) {
    }

    @RegisterForReflection
    public record TextTemplateScanResult(
            long postsScanned,
            long referencesCreated,
            long unreferenced
    ) {
    }
}
