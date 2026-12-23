package com.biliwind.blog.service;

import com.biliwind.blog.model.User;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class AvatarServiceTest {

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final String TEST_EMAIL = "  Test@Example.COM  ";
    // echo -n "test@example.com" | md5sum
    private static final String EXPECTED_MD5 = "55502f40dc8b7c769880b10874abc9d0";
    // echo -n "test@example.com" | sha256sum
    private static final String EXPECTED_SHA256 = "973dfe463ec85785f5f95af5ba3906eedb2d931c24e69824a89ea65dba4e813b";

    @Test
    void resolvesDefaultCravatarAndWeAvatarUrlsWithMd5() {
        AvatarService service = serviceWith(AvatarService.fromNode(null));
        User user = userWith("user@example.com", null);
        user.email = TEST_EMAIL;

        AvatarService.ResolvedAvatar resolved = service.resolveUserAvatar(user);
        assertEquals("https://cravatar.com/avatar/" + EXPECTED_MD5 + "?s=128&d=mp&r=g", resolved.primaryUrl());
        assertEquals("https://weavatar.com/avatar/" + EXPECTED_MD5 + "?s=128&d=mp&r=g", resolved.fallbackUrl());
    }

    @Test
    void supportsSha256AndSwappedPrimaryFallbackProviders() {
        ObjectNode node = MAPPER.createObjectNode()
                .put("primary_provider", "weavatar")
                .put("fallback_provider", "cravatar")
                .put("hash_algorithm", "sha256")
                .put("cravatar_base_url", "https://cravatar.cn/avatar/")
                .put("default_style", "identicon")
                .put("rating", "pg")
                .put("size", 96);
        AvatarService service = serviceWith(AvatarService.fromNode(node));

        AvatarService.ResolvedAvatar resolved = service.resolveCommentAvatar(null, TEST_EMAIL);
        assertEquals("https://weavatar.com/avatar/" + EXPECTED_SHA256 + "?s=96&d=identicon&r=pg", resolved.primaryUrl());
        assertEquals("https://cravatar.cn/avatar/" + EXPECTED_SHA256 + "?s=96&d=identicon&r=pg", resolved.fallbackUrl());
        assertEquals(List.of("https://weavatar.com", "https://cravatar.cn"), service.cspImageOrigins());
    }

    @Test
    void fallsBackToLocalDefaultWhenFallbackIsNoneOrMatchesPrimary() {
        ObjectNode noneNode = MAPPER.createObjectNode()
                .put("primary_provider", "cravatar")
                .put("fallback_provider", "none");
        AvatarService noneService = serviceWith(AvatarService.fromNode(noneNode));
        AvatarService.ResolvedAvatar noneResolved = noneService.resolveCommentAvatar(null, TEST_EMAIL);
        assertEquals("https://cravatar.com/avatar/" + EXPECTED_MD5 + "?s=128&d=mp&r=g", noneResolved.primaryUrl());
        assertEquals(AvatarService.DEFAULT_AVATAR_URL, noneResolved.fallbackUrl());
        assertEquals(List.of("https://cravatar.com"), noneService.cspImageOrigins());

        ObjectNode sameNode = MAPPER.createObjectNode()
                .put("primary_provider", "weavatar")
                .put("fallback_provider", "weavatar");
        AvatarService sameService = serviceWith(AvatarService.fromNode(sameNode));
        AvatarService.ResolvedAvatar sameResolved = sameService.resolveCommentAvatar(null, TEST_EMAIL);
        assertEquals("https://weavatar.com/avatar/" + EXPECTED_MD5 + "?s=128&d=mp&r=g", sameResolved.primaryUrl());
        assertEquals(AvatarService.DEFAULT_AVATAR_URL, sameResolved.fallbackUrl());
        assertEquals(List.of("https://weavatar.com"), sameService.cspImageOrigins());
    }

    @Test
    void customUserAvatarTakesPrecedenceForUserAndComment() {
        AvatarService service = serviceWith(AvatarService.fromNode(null));
        User user = userWith("test@example.com", "/user/avatars/custom.png");

        AvatarService.ResolvedAvatar userResolved = service.resolveUserAvatar(user);
        assertEquals("/user/avatars/custom.png", userResolved.primaryUrl());
        assertEquals(AvatarService.DEFAULT_AVATAR_URL, userResolved.fallbackUrl());

        AvatarService.ResolvedAvatar commentResolved = service.resolveCommentAvatar(user, "other@example.com");
        assertEquals("/user/avatars/custom.png", commentResolved.primaryUrl());
        assertEquals(AvatarService.DEFAULT_AVATAR_URL, commentResolved.fallbackUrl());
    }

    @Test
    void handlesGuestBlankEmailAndFeatureToggles() {
        AvatarService defaultService = serviceWith(AvatarService.fromNode(null));
        AvatarService.ResolvedAvatar blankGuest = defaultService.resolveCommentAvatar(null, "   ");
        assertEquals(AvatarService.DEFAULT_AVATAR_URL, blankGuest.primaryUrl());
        assertEquals(AvatarService.DEFAULT_AVATAR_URL, blankGuest.fallbackUrl());

        ObjectNode disabledNode = MAPPER.createObjectNode().put("enabled", false);
        AvatarService disabledService = serviceWith(AvatarService.fromNode(disabledNode));
        assertEquals(AvatarService.DEFAULT_AVATAR_URL,
                disabledService.resolveUserAvatar(userWith("test@example.com", null)).primaryUrl());
        assertEquals(AvatarService.DEFAULT_AVATAR_URL,
                disabledService.resolveCommentAvatar(null, "test@example.com").primaryUrl());
        assertTrue(disabledService.cspImageOrigins().isEmpty());

        ObjectNode userOffNode = MAPPER.createObjectNode().put("apply_to_registered_users", false);
        AvatarService userOffService = serviceWith(AvatarService.fromNode(userOffNode));
        assertEquals(AvatarService.DEFAULT_AVATAR_URL,
                userOffService.resolveUserAvatar(userWith("test@example.com", null)).primaryUrl());
        assertEquals("https://cravatar.com/avatar/" + EXPECTED_MD5 + "?s=128&d=mp&r=g",
                userOffService.resolveCommentAvatar(null, "test@example.com").primaryUrl());

        ObjectNode commentOffNode = MAPPER.createObjectNode().put("apply_to_comments", false);
        AvatarService commentOffService = serviceWith(AvatarService.fromNode(commentOffNode));
        assertEquals("https://cravatar.com/avatar/" + EXPECTED_MD5 + "?s=128&d=mp&r=g",
                commentOffService.resolveUserAvatar(userWith("test@example.com", null)).primaryUrl());
        assertEquals(AvatarService.DEFAULT_AVATAR_URL,
                commentOffService.resolveCommentAvatar(null, "test@example.com").primaryUrl());
    }

    @Test
    void sanitizesInvalidBaseUrlsAndClampsParameters() {
        ObjectNode node = MAPPER.createObjectNode()
                .put("cravatar_base_url", "http://insecure.example/avatar")
                .put("weavatar_base_url", "https://user:pass@evil.example/avatar?foo=bar")
                .put("default_style", "invalid-style")
                .put("rating", "zzz")
                .put("size", 9999);
        AvatarService service = serviceWith(AvatarService.fromNode(node));

        AvatarService.ResolvedAvatar resolved = service.resolveCommentAvatar(null, TEST_EMAIL);
        assertEquals("https://cravatar.com/avatar/" + EXPECTED_MD5 + "?s=512&d=mp&r=g", resolved.primaryUrl());
        assertEquals("https://weavatar.com/avatar/" + EXPECTED_MD5 + "?s=512&d=mp&r=g", resolved.fallbackUrl());
    }

    private static AvatarService serviceWith(AvatarService.SettingsSnapshot snapshot) {
        return new AvatarService() {
            @Override
            public SettingsSnapshot current() {
                return snapshot;
            }
        };
    }

    private static User userWith(String email, String avatar) {
        User user = new User();
        user.email = email;
        user.avatar = avatar;
        return user;
    }
}
