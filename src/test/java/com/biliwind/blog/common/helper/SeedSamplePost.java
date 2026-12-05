package com.biliwind.blog.common.helper;

import com.biliwind.blog.model.Post;
import com.biliwind.blog.model.PostRenderType;
import com.biliwind.blog.model.PostRevision;
import com.biliwind.blog.model.PostStatus;
import com.biliwind.blog.model.User;
import com.biliwind.blog.service.PublicCacheRefreshService;
import com.biliwind.blog.service.StaticHtmlCacheService;
import io.quarkus.narayana.jta.QuarkusTransaction;
import io.quarkus.test.junit.QuarkusTest;
import jakarta.inject.Inject;
import org.junit.jupiter.api.Test;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Seeds docs/test-post-sample.md into the configured database as a published
 * post, so the sample article can be reviewed in a running environment instead
 * of pasted by hand.
 *
 * <p>Deliberately NOT named {@code *Test}: it writes to whatever database the
 * suite is pointed at, so it must never run as part of {@code mvnw test}. Run it
 * explicitly against the environment you want to seed:</p>
 *
 * <pre>
 * POSTGRES_PORT=55432 POSTGRES_HOST_PORT=55432 bash mvnw -o -Dtest=SeedSamplePost test
 * </pre>
 *
 * <p>Re-running replaces the same slug, so it is idempotent.</p>
 */
@QuarkusTest
class SeedSamplePost {

    private static final String MARKER = "## 正文（从这里开始整段复制）";
    private static final String SLUG = "renderer-visual-selfcheck";
    private static final String LANGUAGE = "zh-cn";

    @Inject
    PublicCacheRefreshService publicCacheRefreshService;

    @Inject
    StaticHtmlCacheService staticHtmlCacheService;

    @Test
    void seed() throws Exception {
        String file = Files.readString(Path.of("docs/test-post-sample.md"));
        int at = file.indexOf(MARKER);
        assertTrue(at > 0, "sample must keep its copy-from-here marker");
        String body = file.substring(at + MARKER.length()).trim();

        User author = pickAuthor();
        Long postId = QuarkusTransaction.requiringNew().call(() -> {
            Post.delete("slug = ?1", SLUG);
            return createPost(author, body);
        });

        // Same pair the app runs on PostSyncedEvent: refreshPostCaches clears the
        // list/meta caches, invalidateAll drops the cached HTML (without it the
        // home page keeps serving a listing that predates the new post).
        publicCacheRefreshService.refreshPostCaches(postId);
        staticHtmlCacheService.invalidateAll();
        System.out.println("SEEDED slug=" + SLUG + " id=" + postId + " author=" + author.username
                + " chars=" + body.length());
        System.out.println("SEEDED url check: /post/" + SLUG);
    }

    /**
     * The site owner is the earliest account, and admin-role lookups otherwise
     * pick up test fixtures (translation-worker-admin-…) that would end up in the
     * article's byline.
     */
    private User pickAuthor() {
        List<User> earliest = User.find("order by id").page(0, 1).list();
        assertTrue(!earliest.isEmpty(), "the target database must have at least one user to author the post");
        return earliest.get(0);
    }

    private Long createPost(User author, String body) {
        OffsetDateTime now = OffsetDateTime.now();

        Post post = new Post();
        post.slug = SLUG;
        post.title = Map.of(LANGUAGE, "渲染器与视觉效果自检（测试文章）");
        post.status = PostStatus.PUBLISHED;
        post.visibility = 0;
        post.renderType = PostRenderType.MARKDOWN;
        post.user = author;
        post.publishedAt = now;
        post.createdAt = now;
        post.updatedAt = now;
        post.extraInfo = Map.of("points_price", 0, "free_lines", 0);
        post.persist();

        PostRevision revision = new PostRevision();
        revision.post = post;
        revision.title = post.title;
        revision.contentMarkdown = Map.of(LANGUAGE, body);
        revision.editorType = 6;
        revision.revisionNumber = 1;
        revision.createdBy = author;
        revision.createdAt = now;
        revision.publicPreviewRendered = false;
        revision.persist();

        post.currentRevision = revision;
        post.publishedRevision = revision;
        return post.id;
    }
}
