package com.biliwind.blog.service;

import com.biliwind.blog.common.security.PasswordHasher;
import com.biliwind.blog.model.Post;
import com.biliwind.blog.model.PostRenderType;
import com.biliwind.blog.model.PostRevision;
import com.biliwind.blog.model.PostStatus;
import com.biliwind.blog.model.StoreItem;
import com.biliwind.blog.model.User;
import com.biliwind.blog.model.UserPurchaseRecord;
import io.quarkus.test.junit.QuarkusTest;
import jakarta.inject.Inject;
import jakarta.transaction.Transactional;
import org.junit.jupiter.api.function.Executable;
import org.junit.jupiter.api.Test;

import java.time.OffsetDateTime;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * PostAccessService 单元测试
 * 测试文章访问服务
 */
@QuarkusTest
class PostAccessServiceTest {

    @Inject
    PostAccessService postAccessService;

    @Inject
    PasswordHasher passwordHasher;

    @Inject
    WalletService walletService;

    @Test
    void shouldReturnTrueForPrivatePost() {
        Post post = new Post();
        post.visibility = 1;

        assertTrue(postAccessService.isPrivate(post));
    }

    @Test
    void shouldReturnFalseForPublicPost() {
        Post post = new Post();
        post.visibility = 0;

        assertFalse(postAccessService.isPrivate(post));
    }

    @Test
    void shouldReturnFalseForPasswordProtectedPost() {
        Post post = new Post();
        post.visibility = 2;

        assertFalse(postAccessService.isPrivate(post));
    }

    @Test
    void shouldReturnTrueForPasswordProtectedPost() {
        Post post = new Post();
        post.visibility = 2;

        assertTrue(postAccessService.isPasswordProtected(post));
    }

    @Test
    void shouldReturnFalseForPublicPostWhenCheckingPasswordProtection() {
        Post post = new Post();
        post.visibility = 0;

        assertFalse(postAccessService.isPasswordProtected(post));
    }

    @Test
    void shouldReturnFalseForPrivatePostWhenCheckingPasswordProtection() {
        Post post = new Post();
        post.visibility = 1;

        assertFalse(postAccessService.isPasswordProtected(post));
    }

    @Test
    void shouldVerifyCorrectPassword() {
        Post post = new Post();
        post.password = passwordHasher.hash("secret123");

        assertTrue(postAccessService.verifyPassword(post, "secret123"));
    }

    @Test
    void shouldRejectOldPlainTextPasswordAfterMigrationBoundary() {
        Post post = new Post();
        post.password = "secret123";

        assertFalse(postAccessService.verifyPassword(post, "secret123"));
    }

    @Test
    void shouldNotVerifyIncorrectPassword() {
        Post post = new Post();
        post.password = passwordHasher.hash("secret123");

        assertFalse(postAccessService.verifyPassword(post, "wrongpassword"));
    }

    @Test
    void shouldNotVerifyPasswordWhenSubmittedPasswordIsNull() {
        Post post = new Post();
        post.password = "secret123";

        assertFalse(postAccessService.verifyPassword(post, null));
    }

    @Test
    void shouldRejectPasswordWhenProtectedPostHashIsMissing() {
        Post post = new Post();
        post.password = null;

        assertFalse(postAccessService.verifyPassword(post, null));
    }

    @Test
    void shouldNotVerifyPasswordWhenPostPasswordIsNullButSubmittedIsNot() {
        Post post = new Post();
        post.password = null;

        assertFalse(postAccessService.verifyPassword(post, "somepassword"));
    }

    @Test
    void shouldVerifyEmptyPasswordWhenBothAreEmpty() {
        Post post = new Post();
        post.password = "";

        assertFalse(postAccessService.verifyPassword(post, ""));
    }

    @Test
    void shouldKeepPasswordProtectedContentOutOfPreview() {
        String secretContent = "password-only-content-" + UUID.randomUUID();

        String preview = postAccessService.getPreviewOnlyContent(
                secretContent, 0, true, 123L, 0L, null);

        assertFalse(preview.contains(secretContent));
    }

    @Test
    @Transactional
    void shouldRejectLowerClientPriceAndRecordServerBlockPrice() {
        User user = createTestUser();
        walletService.addPoints(user.id, 1000L, "TEST", "测试充值");
        Post post = createPaidBlockPost(user);

        Executable lowerPricePurchase = new Executable() {
            @Override
            public void execute() {
                postAccessService.buyPost(user.id, post.id, 1L, "vip-block");
            }
        };
        assertThrows(jakarta.ws.rs.BadRequestException.class, lowerPricePurchase);
        assertFalse(postAccessService.hasPurchasedBlock(user.id, post.id, "vip-block"));

        postAccessService.buyPost(user.id, post.id, 100L, "vip-block");

        assertTrue(postAccessService.hasPurchasedBlock(user.id, post.id, "vip-block"));
        UserPurchaseRecord record = UserPurchaseRecord.find(
                "userId = ?1 and targetType = 'POST' and targetId = ?2 and targetBlockId = ?3",
                user.id,
                post.id,
                "vip-block"
        ).firstResult();
        assertEquals(100L, record.pointsPaid);
    }

    private User createTestUser() {
        String suffix = UUID.randomUUID().toString();
        User user = new User();
        user.username = "buyer-" + suffix;
        user.email = "buyer-" + suffix + "@example.com";
        user.password = passwordHasher.hash("password123");
        user.status = 1;
        user.persist();
        return user;
    }

    private Post createPaidBlockPost(User user) {
        OffsetDateTime now = OffsetDateTime.now();
        Post post = new Post();
        post.slug = "paid-post-" + UUID.randomUUID();
        post.title = Map.of("zh-cn", "付费文章");
        post.status = PostStatus.PUBLISHED;
        post.visibility = 0;
        post.renderType = PostRenderType.MARKDOWN;
        post.user = user;
        post.createdAt = now;
        post.updatedAt = now;
        post.persist();

        PostRevision revision = new PostRevision();
        revision.post = post;
        revision.title = post.title;
        revision.contentMarkdown = Map.of("zh-cn", "[hide-text id=vip-block price=100]secret[/hide-text]");
        revision.editorType = 6;
        revision.revisionNumber = 1;
        revision.createdBy = user;
        revision.createdAt = now;
        revision.persist();

        post.currentRevision = revision;
        post.publishedRevision = revision;
        return post;
    }

    @Test
    @Transactional
    void shouldReturnFreeBlocksWithoutPurchase() {
        User user = createTestUser();
        OffsetDateTime now = OffsetDateTime.now();
        Post post = new Post();
        post.slug = "free-block-post-" + UUID.randomUUID();
        post.title = Map.of("zh-cn", "免费文章");
        post.status = PostStatus.PUBLISHED;
        post.visibility = 0;
        post.renderType = PostRenderType.MARKDOWN;
        post.user = user;
        post.createdAt = now;
        post.updatedAt = now;
        post.persist();

        PostRevision revision = new PostRevision();
        revision.post = post;
        revision.title = post.title;
        revision.contentMarkdown = Map.of("zh-cn", "[hide-text id=free-block price=0]free content[/hide-text] [hide-text id=paid-block price=10]paid content[/hide-text]");
        revision.editorType = 6;
        revision.revisionNumber = 1;
        revision.createdBy = user;
        revision.createdAt = now;
        revision.persist();

        post.currentRevision = revision;
        post.publishedRevision = revision;

        User reader = createTestUser();
        
        java.util.Map<String, String> unlocked = postAccessService.getUnlockedBlocks(
                "[hide-text id=free-block price=0]free content[/hide-text] [hide-text id=paid-block price=10]paid content[/hide-text]",
                -1L, false, post.id, 10L, reader.id
        );

        assertTrue(unlocked.containsKey("free-block"));
        assertTrue(unlocked.get("free-block").contains("free content"));
        assertTrue(unlocked.get("free-block").contains("hide-block-shell"));
        assertTrue(unlocked.get("free-block").contains("已解锁"));
        assertFalse(unlocked.containsKey("paid-block"));
    }

    @Test
    @Transactional
    void unlockedBlockShellRendersNestedMarkdown() {
        User user = createTestUser();
        OffsetDateTime now = OffsetDateTime.now();
        Post post = new Post();
        post.slug = "shell-post-" + UUID.randomUUID();
        post.title = Map.of("zh-cn", "外壳测试");
        post.status = PostStatus.PUBLISHED;
        post.visibility = 0;
        post.renderType = PostRenderType.MARKDOWN;
        post.user = user;
        post.createdAt = now;
        post.updatedAt = now;
        post.persist();

        PostRevision revision = new PostRevision();
        revision.post = post;
        revision.title = post.title;
        revision.contentMarkdown = Map.of("zh-cn",
                "[hide-text id=shell-block show=\"解锁说明\"]**bold** content[/hide-text]");
        revision.editorType = 6;
        revision.revisionNumber = 1;
        revision.createdBy = user;
        revision.createdAt = now;
        revision.persist();
        post.currentRevision = revision;
        post.publishedRevision = revision;

        String preview = postAccessService.getPreviewOnlyContent(
                revision.contentMarkdown.get("zh-cn"), 0, false, post.id, 0L, null);
        String html = com.biliwind.blog.common.helper.MarkdownHelper.toHtml(preview);
        org.jsoup.nodes.Document document = org.jsoup.Jsoup.parseBodyFragment(html);
        org.jsoup.nodes.Element shell = document.selectFirst(".hide-block-shell");
        org.jsoup.nodes.Element header = shell == null ? null : shell.selectFirst(".hide-block-header");
        org.junit.jupiter.api.Assertions.assertNotNull(shell);
        org.junit.jupiter.api.Assertions.assertNotNull(header);
        org.junit.jupiter.api.Assertions.assertNotNull(shell.selectFirst("strong"));
        assertTrue(header.text().contains("解锁说明"));
        assertTrue(header.text().contains("已解锁"));
    }

    @Test
    @Transactional
    void inlineShortcodesAcceptSingleAndDoubleQuotedAttributes() {
        StoreItem item = new StoreItem();
        item.itemCode = "test-inline-" + UUID.randomUUID();
        item.name = "单测商品";
        item.price = 5L;
        item.description = "单测描述";
        item.persist();

        String content = String.join("\n\n",
                "[hide-image url='/uploads/a.png']",
                "[hide-image url=\"/uploads/b.png\"]",
                "[attachment id='att-1']",
                "[attachment id=\"att-2\"]",
                "[store-item id='" + item.id + "']",
                "[store-item id=\"" + item.id + "\"]");

        String html = postAccessService.filterHiddenContent(content, 0L, true, null, 0L, null);

        assertTrue(html.contains("付费图片已隐藏"), html);
        assertTrue(html.contains("专属附件已隐藏"), html);
        assertTrue(html.contains("单测商品"), html);
        assertFalse(html.contains("[hide-image"), html);
        assertFalse(html.contains("[attachment"), html);
        assertFalse(html.contains("[store-item"), html);
    }

    @Test
    @Transactional
    void processStoreItemsAcceptsSingleQuotedAttributes() {
        StoreItem item = new StoreItem();
        item.itemCode = "test-legacy-" + UUID.randomUUID();
        item.name = "旧版商品";
        item.price = 3L;
        item.description = "旧版描述";
        item.persist();

        String processed = postAccessService.processStoreItems(String.join("\n\n",
                "[store-item id='" + item.id + "']",
                "[store-item id=\"" + item.id + "\"]",
                "[hide-image url='/uploads/legacy.png']",
                "[attachment id='legacy-att']"));

        assertTrue(processed.contains("旧版商品"), processed);
        assertTrue(processed.contains("付费图片已隐藏"), processed);
        assertTrue(processed.contains("专属附件已隐藏"), processed);
        assertFalse(processed.contains("[store-item"), processed);
        assertFalse(processed.contains("[hide-image"), processed);
        assertFalse(processed.contains("[attachment"), processed);
    }

    @Test
    @Transactional
    void hideBlockAttributesAcceptSingleQuotes() {
        String content = "[hide-text id='single-quoted' price='0' show='单引号标题']单引号正文[/hide-text]";

        String html = postAccessService.filterHiddenContent(content, 0L, true, null, 0L, null);

        assertTrue(html.contains("单引号标题"), html);
        assertTrue(html.contains("单引号正文"), html);
    }

    // Locked blocks must render as the same amber shell the admin editor preview
    // uses (Material amber #FFC107), not the legacy premium card markup.
    @Test
    void lockedTextBlockRendersThePreviewShell() {
        String html = postAccessService.filterHiddenContent(
                "[hide-text id='locked-text' price=5 show='隐藏的核心参数']机密正文[/hide-text]",
                0L, false, null, 0L, null);

        assertTrue(html.contains("hide-block-shell"), html);
        assertTrue(html.contains("buy-post-placeholder"), html);
        assertTrue(html.contains("bg-[#ffc107]/80"), html);
        assertTrue(html.contains("隐藏的核心参数"), html);
        assertTrue(html.contains("buy-post-btn"), html);
        assertFalse(html.contains("md-region-premium-card"), html);
        assertFalse(html.contains("机密正文"), html);
    }

    @Test
    void lockedAttachmentBlockRendersThePreviewShell() {
        String html = postAccessService.filterHiddenContent(
                "[hide-attachment id='locked-att' price=10 show='源码包']下载地址[/hide-attachment]",
                0L, false, null, 0L, null);

        assertTrue(html.contains("hide-block-shell"), html);
        assertTrue(html.contains("buy-post-placeholder"), html);
        assertTrue(html.contains("bg-[#ffc107]/80"), html);
        assertTrue(html.contains("源码包"), html);
        assertTrue(html.contains("buy-post-btn"), html);
        assertFalse(html.contains("md-region"), html);
    }
}
