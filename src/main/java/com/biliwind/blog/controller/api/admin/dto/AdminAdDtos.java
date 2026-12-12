package com.biliwind.blog.controller.api.admin.dto;

import java.time.OffsetDateTime;
import java.util.List;

public final class AdminAdDtos {

    private AdminAdDtos() {
    }

    public record AdResponse(
            Long id,
            String title,
            String description,
            String creativeType,
            String imageUrl,
            Long mediaId,
            String targetUrl,
            String badgeText,
            String ctaText,
            boolean openInNewTab,
            boolean enabled,
            OffsetDateTime startsAt,
            OffsetDateTime endsAt,
            String rawPromoText,
            long clickCount,
            OffsetDateTime createdAt,
            OffsetDateTime updatedAt,
            List<String> boundSlots
    ) {
    }

    public record AdUpsertRequest(
            String title,
            String description,
            String creativeType,
            String imageUrl,
            Long mediaId,
            String targetUrl,
            String badgeText,
            String ctaText,
            Boolean openInNewTab,
            Boolean enabled,
            OffsetDateTime startsAt,
            OffsetDateTime endsAt,
            String rawPromoText
    ) {
    }

    public record PlacementItemResponse(
            Long id,
            Long adId,
            int sortOrder,
            boolean enabled,
            String adTitle,
            String adCreativeType,
            String adImageUrl,
            String adTargetUrl,
            boolean adEnabled
    ) {
    }

    public record PlacementResponse(
            Long id,
            String slotKey,
            String name,
            String description,
            String pageScope,
            boolean enabled,
            String rotationMode,
            int autoplayIntervalMs,
            boolean showIndicators,
            boolean showControls,
            int maxHeight,
            String device,
            int inFeedStartIndex,
            int inFeedInterval,
            int inFeedMaxCount,
            OffsetDateTime updatedAt,
            List<PlacementItemResponse> items
    ) {
    }

    public record PlacementItemInput(
            Long adId,
            Integer sortOrder,
            Boolean enabled
    ) {
    }

    public record PlacementUpdateRequest(
            Boolean enabled,
            String rotationMode,
            Integer autoplayIntervalMs,
            Boolean showIndicators,
            Boolean showControls,
            Integer maxHeight,
            String device,
            Integer inFeedStartIndex,
            Integer inFeedInterval,
            Integer inFeedMaxCount,
            List<PlacementItemInput> items
    ) {
    }
}
