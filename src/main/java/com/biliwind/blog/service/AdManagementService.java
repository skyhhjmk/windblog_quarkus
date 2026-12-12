package com.biliwind.blog.service;

import com.biliwind.blog.controller.api.admin.dto.AdminAdDtos.*;
import com.biliwind.blog.model.Ad;
import com.biliwind.blog.model.AdPlacement;
import com.biliwind.blog.model.AdPlacementItem;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import jakarta.transaction.Transactional;
import jakarta.ws.rs.BadRequestException;
import jakarta.ws.rs.NotFoundException;
import org.jboss.logging.Logger;

import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicReference;

@ApplicationScoped
public class AdManagementService {

    private static final Logger LOG = Logger.getLogger(AdManagementService.class);

    private static final Set<String> VALID_CREATIVE_TYPES = Set.of("IMAGE", "TEXT_CARD", "HYBRID");
    private static final Set<String> VALID_ROTATION_MODES = Set.of("CAROUSEL", "SINGLE", "STACK");
    private static final Set<String> VALID_DEVICES = Set.of("all", "desktop", "mobile");

    private static final List<String> SLOT_ORDER = List.of(
            "header_banner",
            "content_top",
            "feed_in_stream",
            "post_top",
            "post_mid",
            "post_bottom",
            "comments_top",
            "content_bottom",
            "sidebar_top",
            "sidebar_mid",
            "sidebar_bottom",
            "footer_top",
            "floating_corner"
    );

    private static final long CACHE_TTL_MS = 15_000L;

    @Inject
    ObjectMapper objectMapper;

    private final AtomicReference<CachedPayload> publicPayloadCache = new AtomicReference<>();

    private record CachedPayload(String json, long expiresAtMs) {
    }

    public void invalidatePublicCache() {
        publicPayloadCache.set(null);
    }

    public List<AdResponse> listAds(String keyword, Boolean enabled, String creativeType) {
        StringBuilder hql = new StringBuilder("deletedAt is null");
        Map<String, Object> params = new HashMap<>();
        if (enabled != null) {
            hql.append(" and enabled = :enabled");
            params.put("enabled", enabled);
        }
        if (creativeType != null && !creativeType.isBlank()) {
            hql.append(" and creativeType = :creativeType");
            params.put("creativeType", creativeType.trim().toUpperCase(Locale.ROOT));
        }
        if (keyword != null && !keyword.isBlank()) {
            hql.append(" and (lower(title) like :kw or lower(coalesce(description, '')) like :kw or lower(targetUrl) like :kw)");
            params.put("kw", "%" + keyword.trim().toLowerCase(Locale.ROOT) + "%");
        }
        hql.append(" order by createdAt desc, id desc");
        List<Ad> ads = Ad.find(hql.toString(), params).list();

        Map<Long, String> placementSlotById = new HashMap<>();
        List<AdPlacement> placements = AdPlacement.listAll();
        for (AdPlacement placement : placements) {
            placementSlotById.put(placement.id, placement.slotKey);
        }

        Map<Long, List<String>> boundSlotsByAdId = new HashMap<>();
        List<AdPlacementItem> bindings = AdPlacementItem.list("enabled = true");
        for (AdPlacementItem binding : bindings) {
            String slotKey = placementSlotById.get(binding.placementId);
            if (slotKey != null) {
                boundSlotsByAdId.computeIfAbsent(binding.adId, ignored -> new ArrayList<>()).add(slotKey);
            }
        }

        return ads.stream()
                .map(ad -> toAdResponse(ad, boundSlotsByAdId.getOrDefault(ad.id, List.of())))
                .toList();
    }

    @Transactional
    public AdResponse createAd(AdUpsertRequest request) {
        if (request == null) {
            throw new BadRequestException("请求体不能为空");
        }
        Ad ad = new Ad();
        applyAdFields(ad, request);
        ad.persist();
        invalidatePublicCache();
        return toAdResponse(ad, List.of());
    }

    @Transactional
    public AdResponse updateAd(Long id, AdUpsertRequest request) {
        if (request == null) {
            throw new BadRequestException("请求体不能为空");
        }
        Ad ad = Ad.find("id = ?1 and deletedAt is null", id).firstResult();
        if (ad == null) {
            throw new NotFoundException("广告不存在");
        }
        applyAdFields(ad, request);
        invalidatePublicCache();
        return toAdResponse(ad, findBoundSlotsForAd(ad.id));
    }

    @Transactional
    public void deleteAd(Long id) {
        Ad ad = Ad.find("id = ?1 and deletedAt is null", id).firstResult();
        if (ad == null) {
            throw new NotFoundException("广告不存在");
        }
        ad.deletedAt = OffsetDateTime.now(ZoneOffset.UTC);
        ad.enabled = false;
        AdPlacementItem.delete("adId", id);
        invalidatePublicCache();
    }

    public List<PlacementResponse> listPlacements() {
        List<AdPlacement> placements = AdPlacement.listAll();
        placements.sort(Comparator.comparingInt(p -> {
            int idx = SLOT_ORDER.indexOf(p.slotKey);
            return idx >= 0 ? idx : Integer.MAX_VALUE;
        }));

        List<AdPlacementItem> allItems = AdPlacementItem.list("order by sortOrder asc, id asc");
        Map<Long, List<AdPlacementItem>> itemsByPlacement = new HashMap<>();
        Set<Long> adIds = new LinkedHashSet<>();
        for (AdPlacementItem item : allItems) {
            itemsByPlacement.computeIfAbsent(item.placementId, ignored -> new ArrayList<>()).add(item);
            adIds.add(item.adId);
        }

        Map<Long, Ad> adsById = new HashMap<>();
        if (!adIds.isEmpty()) {
            List<Ad> ads = Ad.list("id in ?1 and deletedAt is null", adIds);
            for (Ad ad : ads) {
                adsById.put(ad.id, ad);
            }
        }

        List<PlacementResponse> responses = new ArrayList<>(placements.size());
        for (AdPlacement placement : placements) {
            responses.add(toPlacementResponse(
                    placement,
                    itemsByPlacement.getOrDefault(placement.id, List.of()),
                    adsById
            ));
        }
        return responses;
    }

    @Transactional
    public PlacementResponse updatePlacement(String slotKey, PlacementUpdateRequest request) {
        if (request == null) {
            throw new BadRequestException("请求体不能为空");
        }
        AdPlacement placement = AdPlacement.findBySlotKey(slotKey);
        if (placement == null) {
            throw new NotFoundException("广告位不存在: " + slotKey);
        }
        if (request.enabled() != null) {
            placement.enabled = request.enabled();
        }
        if (request.rotationMode() != null && !request.rotationMode().isBlank()) {
            String mode = request.rotationMode().trim().toUpperCase(Locale.ROOT);
            if (!VALID_ROTATION_MODES.contains(mode)) {
                throw new BadRequestException("不支持的轮播模式: " + mode);
            }
            placement.rotationMode = mode;
        }
        if (request.autoplayIntervalMs() != null) {
            placement.autoplayIntervalMs = Math.max(1500, Math.min(60000, request.autoplayIntervalMs()));
        }
        if (request.showIndicators() != null) {
            placement.showIndicators = request.showIndicators();
        }
        if (request.showControls() != null) {
            placement.showControls = request.showControls();
        }
        if (request.maxHeight() != null) {
            placement.maxHeight = Math.max(60, Math.min(800, request.maxHeight()));
        }
        if (request.device() != null && !request.device().isBlank()) {
            String dev = request.device().trim().toLowerCase(Locale.ROOT);
            if (!VALID_DEVICES.contains(dev)) {
                throw new BadRequestException("不支持的设备范围: " + dev);
            }
            placement.device = dev;
        }
        if (request.inFeedStartIndex() != null) {
            placement.inFeedStartIndex = Math.max(1, Math.min(20, request.inFeedStartIndex()));
        }
        if (request.inFeedInterval() != null) {
            placement.inFeedInterval = Math.max(1, Math.min(20, request.inFeedInterval()));
        }
        if (request.inFeedMaxCount() != null) {
            placement.inFeedMaxCount = Math.max(1, Math.min(10, request.inFeedMaxCount()));
        }

        if (request.items() != null) {
            AdPlacementItem.delete("placementId", placement.id);
            AdPlacementItem.flush();

            Map<Long, PlacementItemInput> deduped = new LinkedHashMap<>();
            for (PlacementItemInput input : request.items()) {
                if (input != null && input.adId() != null) {
                    deduped.putIfAbsent(input.adId(), input);
                }
            }
            int order = 0;
            for (PlacementItemInput input : deduped.values()) {
                Ad ad = Ad.find("id = ?1 and deletedAt is null", input.adId()).firstResult();
                if (ad == null) {
                    continue;
                }
                AdPlacementItem item = new AdPlacementItem();
                item.placementId = placement.id;
                item.adId = ad.id;
                item.sortOrder = input.sortOrder() != null ? input.sortOrder() : order;
                item.enabled = input.enabled() == null || input.enabled();
                item.persist();
                order++;
            }
        }

        invalidatePublicCache();

        List<AdPlacementItem> boundItems = AdPlacementItem.list("placementId = ?1 order by sortOrder asc, id asc", placement.id);
        Map<Long, Ad> adsById = new HashMap<>();
        if (!boundItems.isEmpty()) {
            List<Long> ids = boundItems.stream().map(i -> i.adId).toList();
            for (Ad ad : Ad.<Ad>list("id in ?1 and deletedAt is null", ids)) {
                adsById.put(ad.id, ad);
            }
        }
        return toPlacementResponse(placement, boundItems, adsById);
    }

    @Transactional
    public void recordClick(Long adId) {
        if (adId == null || adId <= 0) {
            return;
        }
        Ad.update("clickCount = clickCount + 1 where id = ?1 and deletedAt is null", adId);
    }

    public String getPublicAdPayloadJson() {
        long nowMs = System.currentTimeMillis();
        CachedPayload cached = publicPayloadCache.get();
        if (cached != null && nowMs < cached.expiresAtMs()) {
            return cached.json();
        }
        try {
            String json = buildPublicAdPayloadJson();
            publicPayloadCache.set(new CachedPayload(json, nowMs + CACHE_TTL_MS));
            return json;
        } catch (Exception e) {
            LOG.warnf(e, "Failed to build public ad payload");
            return "{\"placements\":{}}";
        }
    }

    private String buildPublicAdPayloadJson() throws Exception {
        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
        List<AdPlacement> placements = AdPlacement.list("enabled = true");
        List<AdPlacementItem> items = AdPlacementItem.list("enabled = true order by sortOrder asc, id asc");

        Map<Long, List<AdPlacementItem>> itemsByPlacement = new HashMap<>();
        Set<Long> adIds = new LinkedHashSet<>();
        for (AdPlacementItem item : items) {
            itemsByPlacement.computeIfAbsent(item.placementId, ignored -> new ArrayList<>()).add(item);
            adIds.add(item.adId);
        }

        Map<Long, Ad> activeAdsById = new HashMap<>();
        if (!adIds.isEmpty()) {
            for (Ad ad : Ad.<Ad>list("id in ?1 and enabled = true and deletedAt is null", adIds)) {
                if (ad.isActiveAt(now)) {
                    activeAdsById.put(ad.id, ad);
                }
            }
        }

        ObjectNode root = objectMapper.createObjectNode();
        ObjectNode placementsNode = root.putObject("placements");

        for (AdPlacement placement : placements) {
            List<AdPlacementItem> bound = itemsByPlacement.get(placement.id);
            if (bound == null || bound.isEmpty()) {
                continue;
            }
            ArrayNode adsArray = objectMapper.createArrayNode();
            for (AdPlacementItem binding : bound) {
                Ad ad = activeAdsById.get(binding.adId);
                if (ad == null) {
                    continue;
                }
                ObjectNode adNode = adsArray.addObject();
                adNode.put("id", ad.id);
                adNode.put("title", ad.title);
                if (ad.description != null && !ad.description.isBlank()) {
                    adNode.put("description", ad.description);
                }
                adNode.put("creativeType", ad.creativeType);
                if (ad.imageUrl != null && !ad.imageUrl.isBlank()) {
                    adNode.put("imageUrl", ad.imageUrl);
                }
                adNode.put("targetUrl", ad.targetUrl);
                if (ad.badgeText != null && !ad.badgeText.isBlank()) {
                    adNode.put("badgeText", ad.badgeText);
                }
                if (ad.ctaText != null && !ad.ctaText.isBlank()) {
                    adNode.put("ctaText", ad.ctaText);
                }
                adNode.put("openInNewTab", ad.openInNewTab);
            }
            if (adsArray.isEmpty()) {
                continue;
            }
            ObjectNode slotNode = placementsNode.putObject(placement.slotKey);
            slotNode.put("slotKey", placement.slotKey);
            slotNode.put("rotationMode", placement.rotationMode);
            slotNode.put("autoplayIntervalMs", placement.autoplayIntervalMs);
            slotNode.put("showIndicators", placement.showIndicators);
            slotNode.put("showControls", placement.showControls);
            slotNode.put("maxHeight", placement.maxHeight);
            slotNode.put("device", placement.device);
            slotNode.put("inFeedStartIndex", placement.inFeedStartIndex);
            slotNode.put("inFeedInterval", placement.inFeedInterval);
            slotNode.put("inFeedMaxCount", placement.inFeedMaxCount);
            slotNode.set("ads", adsArray);
        }
        return objectMapper.writeValueAsString(root);
    }

    private void applyAdFields(Ad ad, AdUpsertRequest request) {
        String title = trimToNull(request.title());
        if (title == null) {
            throw new BadRequestException("广告标题不能为空");
        }
        if (title.length() > 200) {
            title = title.substring(0, 200);
        }
        String targetUrl = trimToNull(request.targetUrl());
        if (targetUrl == null || !isSafeUrl(targetUrl)) {
            throw new BadRequestException("请提供有效的推广目标链接（http://、https:// 或站内路径）");
        }
        String imageUrl = trimToNull(request.imageUrl());
        if (imageUrl != null && !isSafeUrl(imageUrl)) {
            throw new BadRequestException("请提供有效的图片链接");
        }
        String creativeType = request.creativeType() == null || request.creativeType().isBlank()
                ? (imageUrl != null ? "IMAGE" : "TEXT_CARD")
                : request.creativeType().trim().toUpperCase(Locale.ROOT);
        if (!VALID_CREATIVE_TYPES.contains(creativeType)) {
            throw new BadRequestException("不支持的广告素材类型: " + creativeType);
        }

        ad.title = title;
        ad.description = trimToNull(request.description());
        ad.creativeType = creativeType;
        ad.imageUrl = imageUrl;
        ad.mediaId = request.mediaId();
        ad.targetUrl = targetUrl;
        String badge = trimToNull(request.badgeText());
        ad.badgeText = badge == null ? "推广" : (badge.length() > 40 ? badge.substring(0, 40) : badge);
        String cta = trimToNull(request.ctaText());
        ad.ctaText = cta == null ? null : (cta.length() > 60 ? cta.substring(0, 60) : cta);
        ad.openInNewTab = request.openInNewTab() == null || request.openInNewTab();
        ad.enabled = request.enabled() == null || request.enabled();
        ad.startsAt = request.startsAt();
        ad.endsAt = request.endsAt();
        ad.rawPromoText = trimToNull(request.rawPromoText());
    }

    private boolean isSafeUrl(String url) {
        String lower = url.toLowerCase(Locale.ROOT);
        return lower.startsWith("https://")
                || lower.startsWith("http://")
                || (lower.startsWith("/") && !lower.startsWith("//"));
    }

    private String trimToNull(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    private List<String> findBoundSlotsForAd(Long adId) {
        List<AdPlacementItem> items = AdPlacementItem.list("adId = ?1 and enabled = true", adId);
        if (items.isEmpty()) {
            return List.of();
        }
        List<Long> placementIds = items.stream().map(i -> i.placementId).toList();
        List<AdPlacement> placements = AdPlacement.list("id in ?1", placementIds);
        return placements.stream().map(p -> p.slotKey).toList();
    }

    private AdResponse toAdResponse(Ad ad, List<String> boundSlots) {
        return new AdResponse(
                ad.id,
                ad.title,
                ad.description,
                ad.creativeType,
                ad.imageUrl,
                ad.mediaId,
                ad.targetUrl,
                ad.badgeText,
                ad.ctaText,
                ad.openInNewTab,
                ad.enabled,
                ad.startsAt,
                ad.endsAt,
                ad.rawPromoText,
                ad.clickCount,
                ad.createdAt,
                ad.updatedAt,
                boundSlots
        );
    }

    private PlacementResponse toPlacementResponse(
            AdPlacement placement,
            List<AdPlacementItem> items,
            Map<Long, Ad> adsById) {
        List<PlacementItemResponse> itemResponses = new ArrayList<>();
        for (AdPlacementItem item : items) {
            Ad ad = adsById.get(item.adId);
            if (ad == null) {
                continue;
            }
            itemResponses.add(new PlacementItemResponse(
                    item.id,
                    item.adId,
                    item.sortOrder,
                    item.enabled,
                    ad.title,
                    ad.creativeType,
                    ad.imageUrl,
                    ad.targetUrl,
                    ad.enabled
            ));
        }
        return new PlacementResponse(
                placement.id,
                placement.slotKey,
                placement.name,
                placement.description,
                placement.pageScope,
                placement.enabled,
                placement.rotationMode,
                placement.autoplayIntervalMs,
                placement.showIndicators,
                placement.showControls,
                placement.maxHeight,
                placement.device,
                placement.inFeedStartIndex,
                placement.inFeedInterval,
                placement.inFeedMaxCount,
                placement.updatedAt,
                itemResponses
        );
    }
}
