package com.biliwind.blog.service.mofh;

import com.biliwind.blog.common.exception.BadRequestException;
import com.biliwind.blog.model.BlogRegion;
import com.biliwind.blog.service.mofh.MofhSettingsService.MofhSettings;
import jakarta.ws.rs.ForbiddenException;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class MofhHostingServiceTest {

    @Test
    void regionGuardAllowsOnlyNonCnRegions() {
        MofhSettingsService settingsService = new MofhSettingsService();
        MofhHostingService hostingService = new MofhHostingService();
        hostingService.settingsService = settingsService;

        assertThrows(ForbiddenException.class, () -> hostingService.requireNonCnRegion(BlogRegion.CN));
        assertDoesNotThrow(() -> hostingService.requireNonCnRegion(BlogRegion.GLOBAL));
        assertDoesNotThrow(() -> hostingService.requireNonCnRegion(BlogRegion.US));
        assertDoesNotThrow(() -> hostingService.requireNonCnRegion(BlogRegion.EU));
        assertDoesNotThrow(() -> hostingService.requireNonCnRegion(BlogRegion.JP));
        assertDoesNotThrow(() -> hostingService.requireNonCnRegion(BlogRegion.HK));
        assertDoesNotThrow(() -> hostingService.requireNonCnRegion(BlogRegion.TW));
    }

    @Test
    void domainValidationEnforcesSubdomainAndCustomDomainRules() {
        MofhSettings subdomainOnly = new MofhSettings(
                true, MofhSettingsService.DEFAULT_API_BASE_URL, "u", "p", "free",
                List.of("freehost.example"), false, List.of("ns1.byet.org"),
                "https://cpanel.freehost.example", "ftpupload.net", "", 3, true, "sec", ""
        );

        assertEquals("myblog.freehost.example",
                MofhHostingService.validateAndNormalizeDomain("  MyBlog.FreeHost.Example. ", subdomainOnly));
        assertThrows(BadRequestException.class,
                () -> MofhHostingService.validateAndNormalizeDomain("a.b.freehost.example", subdomainOnly));
        assertThrows(BadRequestException.class,
                () -> MofhHostingService.validateAndNormalizeDomain("custom.com", subdomainOnly));

        MofhSettings customAllowed = new MofhSettings(
                true, MofhSettingsService.DEFAULT_API_BASE_URL, "u", "p", "free",
                List.of("freehost.example"), true, List.of("ns1.byet.org"),
                "https://cpanel.freehost.example", "ftpupload.net", "", 3, true, "sec", ""
        );
        assertEquals("custom.com",
                MofhHostingService.validateAndNormalizeDomain("Custom.COM", customAllowed));
        assertThrows(BadRequestException.class,
                () -> MofhHostingService.validateAndNormalizeDomain("192.168.1.1", customAllowed));
        assertThrows(BadRequestException.class,
                () -> MofhHostingService.validateAndNormalizeDomain("localhost", customAllowed));
    }

    @Test
    void passwordValidationRequires8To15AlphanumericChars() {
        assertDoesNotThrow(() -> MofhHostingService.validateMofhPassword("Abc12345"));
        assertDoesNotThrow(() -> MofhHostingService.validateMofhPassword("A1b2C3d4E5f6G7h"));
        assertThrows(BadRequestException.class, () -> MofhHostingService.validateMofhPassword("short1"));
        assertThrows(BadRequestException.class, () -> MofhHostingService.validateMofhPassword("TooLongPassword123"));
        assertThrows(BadRequestException.class, () -> MofhHostingService.validateMofhPassword("Abc1234!"));
    }

    @Test
    void callbackSecretUsesConstantTimeCheckAndFailsClosed() {
        assertFalse(MofhHostingService.verifyCallbackToken("", "any"));
        assertFalse(MofhHostingService.verifyCallbackToken(null, "any"));
        assertFalse(MofhHostingService.verifyCallbackToken("my-secret", ""));
        assertFalse(MofhHostingService.verifyCallbackToken("my-secret", "wrong"));
        assertTrue(MofhHostingService.verifyCallbackToken("my-secret", "my-secret"));
    }

    @Test
    void callbackStatusNormalizationMapsCommonMofhStates() {
        assertEquals("ACTIVE", MofhHostingService.normalizeCallbackStatus("ACTIVATED", null));
        assertEquals("SUSPENDED", MofhHostingService.normalizeCallbackStatus("SUSPENDED", "Quota exceeded"));
        assertEquals("ACTIVE", MofhHostingService.normalizeCallbackStatus("UNSUSPENDED", null));
        assertEquals("DELETED", MofhHostingService.normalizeCallbackStatus("DELETED", null));
    }

    @Test
    void vpanelOriginExtractionRejectsUnsafeOrNonHttpsUrls() {
        assertEquals("https://cpanel.example.com",
                MofhSettingsService.extractSafeHttpsOrigin("https://cpanel.example.com/login.php"));
        assertEquals("https://cpanel.example.com:8443",
                MofhSettingsService.extractSafeHttpsOrigin("https://cpanel.example.com:8443/"));
        assertEquals("",
                MofhSettingsService.extractSafeHttpsOrigin("http://cpanel.example.com"));
        assertEquals("",
                MofhSettingsService.extractSafeHttpsOrigin("https://cpanel.example.com; 'unsafe-inline'"));
    }
}
