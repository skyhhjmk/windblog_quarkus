package com.biliwind.blog.model;

import io.quarkus.runtime.annotations.RegisterForReflection;

import java.util.Locale;

/**
 * 手动设置的文章封面配置
 */
@RegisterForReflection
public record CoverMeta(
        String type,
        String imageUrl,
        String videoUrl,
        String posterUrl,
        Long mediaId,
        Long posterMediaId
) {
    public String normalizedType() {
        if (type == null || type.isBlank()) {
            return "auto";
        }
        String lower = type.trim().toLowerCase(Locale.ROOT);
        if ("image".equals(lower) || "video".equals(lower)) {
            return lower;
        }
        return "auto";
    }

    public boolean isImage() {
        return "image".equals(normalizedType());
    }

    public boolean isVideo() {
        return "video".equals(normalizedType());
    }

    public boolean isManual() {
        return isImage() || isVideo();
    }
}
