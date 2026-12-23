package com.biliwind.blog.common.helper;

import com.biliwind.blog.model.CoverMeta;
import com.biliwind.blog.model.Media;
import com.biliwind.blog.model.Post;
import com.biliwind.blog.model.PostMedia;
import com.biliwind.blog.service.PublicMediaUrlPolicy;

import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Resolves the list-card cover for a post.
 *
 * <p>The explicit featured-image association ({@code post_media.usage_type = 1})
 * wins. Posts without one fall back to the first image referenced by the
 * published article body, so imports and older posts still get a thumbnail.</p>
 */
public final class PostCoverImageHelper {

    private static final Set<String> PREFERRED_MEDIA_METADATA_KEYS =
            new LinkedHashSet<>(List.of("thumbnailUrl", "webpUrl", "previewUrl", "coverUrl"));

    private static final Pattern FENCED_CODE = Pattern.compile(
            "(?:```|~~~)[\\s\\S]*?(?:```|~~~)");
    private static final Pattern INLINE_CODE = Pattern.compile("`+[^`]*`+");
    private static final Pattern HIDDEN_BLOCK = Pattern.compile(
            "\\[\\s*hide-(?:text|attachment)\\b[^\\]]*][\\s\\S]*?\\[/\\s*hide-(?:text|attachment)\\s*]",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern HTML_IMAGE = Pattern.compile(
            "<img\\b[^>]*?\\bsrc\\s*=\\s*[\"']([^\"']+)[\"']",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern MARKDOWN_IMAGE = Pattern.compile(
            "!\\[[^\\]]*]\\(\\s*<?([^\\s)>]+)>?");
    private static final Pattern HTML_ENTITY = Pattern.compile("&(?:amp|#38);", Pattern.CASE_INSENSITIVE);

    private PostCoverImageHelper() {
    }

    public record CoverImageInfo(String url, String thumbhash) {
        public static final CoverImageInfo EMPTY = new CoverImageInfo(null, null);
    }

    /**
     * Resolved cover metadata supporting both image covers and video covers (with optional poster).
     */
    public record CoverInfo(String type, String imageUrl, String videoUrl, String thumbhash) {
        public static final CoverInfo EMPTY = new CoverInfo(null, null, null, null);

        public boolean isVideo() {
            return "video".equals(type) && videoUrl != null && !videoUrl.isBlank();
        }

        public boolean hasCover() {
            return isVideo() || (imageUrl != null && !imageUrl.isBlank());
        }
    }

    /**
     * Resolves featured-image infos (URL and ThumbHash) for a batch of posts in one query.
     */
    public static Map<Long, CoverImageInfo> findFeaturedImageInfos(Collection<Long> postIds) {
        if (postIds == null || postIds.isEmpty()) {
            return Map.of();
        }
        List<PostMedia> references = PostMedia.find(
                "select pm from PostMedia pm join fetch pm.media media "
                        + "where pm.post.id in ?1 and pm.usageType = 1 and media.deletedAt is null "
                        + "order by pm.position asc, pm.createdAt asc",
                new ArrayList<>(postIds)).list();
        Map<Long, CoverImageInfo> result = new LinkedHashMap<>();
        for (PostMedia reference : references) {
            Long postId = reference.id == null ? null : reference.id.postId;
            if (postId == null || result.containsKey(postId)) {
                continue;
            }
            String url = mediaImageUrl(reference.media);
            if (url != null) {
                result.put(postId, new CoverImageInfo(url, mediaThumbhash(reference.media)));
            }
        }
        return result;
    }

    /**
     * Resolves featured-image URLs for a batch of posts in one query.
     * The result is keyed by post id and only contains posts with a usable image.
     */
    public static Map<Long, String> findFeaturedImageUrls(Collection<Long> postIds) {
        Map<Long, CoverImageInfo> infos = findFeaturedImageInfos(postIds);
        Map<Long, String> result = new LinkedHashMap<>();
        infos.forEach((k, v) -> result.put(k, v.url()));
        return result;
    }

    /**
     * Returns the explicit featured image when present, otherwise the first
     * image in the localized article body.
     */
    public static String resolveCoverImage(Post post, String language, String featuredImageUrl) {
        CoverImageInfo featuredInfo = featuredImageUrl != null ? new CoverImageInfo(featuredImageUrl, null) : null;
        return resolveCoverImageInfo(post, language, featuredInfo).url();
    }

    /**
     * Resolves both cover image URL and ThumbHash for a post.
     */
    public static CoverImageInfo resolveCoverImageInfo(Post post, String language, CoverImageInfo featuredInfo) {
        CoverInfo info = resolveCoverInfo(post, language, featuredInfo);
        if (info.imageUrl() == null || info.imageUrl().isBlank()) {
            return CoverImageInfo.EMPTY;
        }
        return new CoverImageInfo(info.imageUrl(), info.thumbhash());
    }

    /**
     * Resolves full cover information (image or video + poster) for a post.
     */
    public static CoverInfo resolveCoverInfo(Post post, String language, CoverImageInfo featuredInfo) {
        Map<String, String> localizedContent = (post == null || post.publishedRevision == null)
                ? null : post.publishedRevision.contentMarkdown;
        CoverMeta coverMeta = post == null ? null : post.coverMeta;
        return resolveCoverInfo(coverMeta, localizedContent, language, featuredInfo);
    }

    /**
     * Resolves full cover information with priority:
     * 1. Manual video cover (poster from coverMeta, or extracted media metadata coverUrl)
     * 2. Manual image cover
     * 3. Explicit featured-image association (post_media.usage_type = 1)
     * 4. First usable image in the localized article body
     */
    public static CoverInfo resolveCoverInfo(CoverMeta coverMeta,
                                             Map<String, String> localizedContent,
                                             String language,
                                             CoverImageInfo featuredInfo) {
        if (coverMeta != null && coverMeta.isVideo()) {
            String videoUrl = usableMediaUrl(coverMeta.videoUrl());
            if (videoUrl != null) {
                String posterUrl = resolveVideoPosterUrl(coverMeta, videoUrl);
                String th = posterUrl != null ? safeResolveThumbhashForUrl(posterUrl) : null;
                return new CoverInfo("video", posterUrl, videoUrl, th);
            }
        }
        if (coverMeta != null && coverMeta.isImage()) {
            String imageUrl = usableUrl(coverMeta.imageUrl());
            if (imageUrl != null) {
                String th = safeResolveThumbhashForUrl(imageUrl);
                return new CoverInfo("image", imageUrl, null, th);
            }
        }
        if (featuredInfo != null && featuredInfo.url() != null && !featuredInfo.url().isBlank()) {
            String th = (featuredInfo.thumbhash() != null && !featuredInfo.thumbhash().isBlank())
                    ? featuredInfo.thumbhash()
                    : safeResolveThumbhashForUrl(featuredInfo.url());
            return new CoverInfo("image", featuredInfo.url(), null, th);
        }
        if (localizedContent == null || localizedContent.isEmpty()) {
            return CoverInfo.EMPTY;
        }
        String firstUrl = firstImageUrl(localizedContent, language);
        if (firstUrl == null || firstUrl.isBlank()) {
            return CoverInfo.EMPTY;
        }
        String th = safeResolveThumbhashForUrl(firstUrl);
        return new CoverInfo("image", firstUrl, null, th);
    }

    private static String resolveVideoPosterUrl(CoverMeta coverMeta, String videoUrl) {
        String explicitPoster = usableUrl(coverMeta.posterUrl());
        if (explicitPoster != null) {
            return explicitPoster;
        }
        if (coverMeta.mediaId() != null) {
            try {
                Media media = Media.findById(coverMeta.mediaId());
                String extracted = extractVideoCoverFromMedia(media);
                if (extracted != null) {
                    return extracted;
                }
            } catch (RuntimeException ignored) {
                // Unit tests without an active persistence context skip DB lookup.
            }
        }
        String storageKey = extractUploadStorageKey(videoUrl);
        if (storageKey != null) {
            try {
                Media media = Media.<Media>find("storageKey = ?1 and deletedAt is null", storageKey).firstResult();
                String extracted = extractVideoCoverFromMedia(media);
                if (extracted != null) {
                    return extracted;
                }
            } catch (RuntimeException ignored) {
                // Unit tests without an active persistence context skip DB lookup.
            }
        }
        return null;
    }

    private static String extractVideoCoverFromMedia(Media media) {
        if (media == null || media.deletedAt != null || media.metadata == null) {
            return null;
        }
        Object value = media.metadata.get("coverUrl");
        if (value instanceof String text) {
            return usableUrl(text);
        }
        return null;
    }

    private static String extractUploadStorageKey(String url) {
        if (url == null || url.isBlank()) {
            return null;
        }
        String path = url.trim();
        try {
            java.net.URI uri = java.net.URI.create(path);
            if (uri.isAbsolute() && uri.getPath() != null) {
                path = uri.getPath();
            }
        } catch (Exception ignored) {
        }
        if (path.startsWith("/uploads/")) {
            String key = path.substring("/uploads/".length());
            if (!key.isBlank() && !key.contains("/")) {
                return key;
            }
        }
        return null;
    }

    private static String safeResolveThumbhashForUrl(String url) {
        try {
            return resolveThumbhashForUrl(url);
        } catch (RuntimeException ignored) {
            return null;
        }
    }

    /**
     * Finds the first renderable image in a localized Markdown body. The
     * preferred language is tried first; another translation is used only when
     * it contributes an image the preferred language lacks.
     */
    public static String firstImageUrl(Map<String, String> localizedContent, String language) {
        if (localizedContent == null || localizedContent.isEmpty()) {
            return null;
        }
        Set<String> candidates = new LinkedHashSet<>();
        String normalizedLanguage = LanguageHelper.normalizeToSupportedLang(language);
        if (normalizedLanguage != null) {
            candidates.add(normalizedLanguage);
        } else if (language != null && !language.isBlank()) {
            candidates.add(language);
        }
        candidates.add("zh-cn");
        candidates.add("en-us");
        candidates.addAll(localizedContent.keySet());

        Set<String> seen = new LinkedHashSet<>();
        for (String candidate : candidates) {
            if (candidate == null || !seen.add(candidate.toLowerCase())) {
                continue;
            }
            String content = LanguageHelper.lookupIgnoreCase(localizedContent, candidate);
            String url = firstImageUrl(content);
            if (url != null) {
                return url;
            }
        }
        return null;
    }

    /**
     * Finds the first renderable image URL in a Markdown/HTML fragment,
     * ignoring images inside hidden content and code samples.
     */
    public static String firstImageUrl(String markdown) {
        if (markdown == null || markdown.isBlank()) {
            return null;
        }
        String content = HIDDEN_BLOCK.matcher(markdown).replaceAll("");
        content = FENCED_CODE.matcher(content).replaceAll("");
        content = INLINE_CODE.matcher(content).replaceAll("");

        int markdownIndex = -1;
        String markdownUrl = null;
        Matcher markdownMatcher = MARKDOWN_IMAGE.matcher(content);
        while (markdownMatcher.find()) {
            String candidate = usableUrl(markdownMatcher.group(1));
            if (candidate != null) {
                markdownIndex = markdownMatcher.start();
                markdownUrl = candidate;
                break;
            }
        }

        int htmlIndex = -1;
        String htmlUrl = null;
        Matcher htmlMatcher = HTML_IMAGE.matcher(content);
        while (htmlMatcher.find()) {
            String candidate = usableUrl(htmlMatcher.group(1));
            if (candidate != null) {
                htmlIndex = htmlMatcher.start();
                htmlUrl = candidate;
                break;
            }
        }

        if (htmlUrl == null) {
            return markdownUrl;
        }
        if (markdownUrl == null) {
            return htmlUrl;
        }
        return markdownIndex <= htmlIndex ? markdownUrl : htmlUrl;
    }

    private static String mediaImageUrl(Media media) {
        if (media == null || media.mediaType != 0 || media.deletedAt != null) {
            return null;
        }
        if (media.metadata != null) {
            for (String key : PREFERRED_MEDIA_METADATA_KEYS) {
                Object value = media.metadata.get(key);
                if (value instanceof String text) {
                    String candidate = usableUrl(text);
                    if (candidate != null) {
                        return candidate;
                    }
                }
            }
        }
        return usableUrl(media.url);
    }

    public static String mediaThumbhash(Media media) {
        if (media == null || media.mediaType != 0 || media.deletedAt != null) {
            return null;
        }
        if (media.thumbhash != null && !media.thumbhash.isBlank()) {
            return media.thumbhash.trim();
        }
        if (media.metadata != null) {
            Object value = media.metadata.get("thumbhash");
            if (value instanceof String text && !text.isBlank()) {
                return text.trim();
            }
        }
        return null;
    }

    public static String resolveThumbhashForUrl(String url) {
        if (url == null || url.isBlank()) {
            return null;
        }
        String path = url.trim();
        try {
            java.net.URI uri = java.net.URI.create(path);
            if (uri.isAbsolute() && uri.getPath() != null) {
                path = uri.getPath();
            }
        } catch (Exception ignored) {
        }
        if (path.startsWith("/uploads/")) {
            String storageKey = path.substring("/uploads/".length());
            if (!storageKey.isBlank() && !storageKey.contains("/")) {
                int webpIdx = storageKey.indexOf("_webp.");
                int placeholderIdx = storageKey.indexOf("_placeholder.");
                String prefix = storageKey;
                if (webpIdx > 0) {
                    prefix = storageKey.substring(0, webpIdx);
                } else if (placeholderIdx > 0) {
                    prefix = storageKey.substring(0, placeholderIdx);
                }
                Media media = Media.<Media>find("storageKey = ?1 or storageKey like ?2",
                        storageKey, prefix + ".%").firstResult();
                return mediaThumbhash(media);
            }
        }
        return null;
    }

    private static String usableUrl(String raw) {
        if (raw == null) {
            return null;
        }
        String candidate = HTML_ENTITY.matcher(raw.trim()).replaceAll("&");
        if (candidate.isBlank() || !PublicMediaUrlPolicy.isAllowedImageSource(candidate)) {
            return null;
        }
        return candidate;
    }

    private static String usableMediaUrl(String raw) {
        if (raw == null) {
            return null;
        }
        String candidate = HTML_ENTITY.matcher(raw.trim()).replaceAll("&");
        if (candidate.isBlank() || !PublicMediaUrlPolicy.isAllowedMediaSource(candidate)) {
            return null;
        }
        return candidate;
    }
}
