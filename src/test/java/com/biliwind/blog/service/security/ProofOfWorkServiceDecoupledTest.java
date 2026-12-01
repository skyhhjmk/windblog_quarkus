package com.biliwind.blog.service.security;

import com.biliwind.captcha.NewCenturyCaptcha;
import com.biliwind.captcha.pow.PowCaptchaProvider;
import com.biliwind.captcha.spi.CaptchaChallenge;
import com.biliwind.captcha.spi.CaptchaIssueRequest;
import com.biliwind.captcha.spi.CaptchaProvider;
import com.biliwind.captcha.spi.CaptchaVerifyRequest;
import com.biliwind.captcha.spi.CaptchaVerifyResult;
import jakarta.ws.rs.BadRequestException;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ProofOfWorkServiceDecoupledTest {

    private static final String SECRET = "decoupled-new-century-captcha-secret-0123456789";

    @Test
    void proofOfWorkServiceDelegatesToNewCenturyCaptchaFromMavenCentral() {
        ProofOfWorkService service = new ProofOfWorkService();
        service.powSecret = Optional.of(SECRET);
        service.legacyCaptchaSecret = Optional.empty();
        service.eventHashSecret = "unused";
        service.settings = null;
        service.redis = null;

        NewCenturyCaptcha engine = service.captchaEngine();
        assertEquals(PowCaptchaProvider.PROVIDER_ID, engine.defaultProviderId());
        assertTrue(engine.provider(PowCaptchaProvider.PROVIDER_ID).isPresent());

        ProofOfWorkService.Challenge challenge = service.issue(ProofOfWorkService.PowScene.LOGIN, 12);
        assertTrue(challenge.id().startsWith("v2.login."));
        assertEquals(12, challenge.difficulty());

        String proof = solve(challenge.id(), challenge.difficulty());
        assertDoesNotThrow(() -> service.verify(challenge.id(), proof, ProofOfWorkService.PowScene.LOGIN));

        assertThrows(BadRequestException.class,
                () -> service.verify(challenge.id(), proof, ProofOfWorkService.PowScene.REGISTER));
    }

    @Test
    void newCenturyCaptchaSupportsPluggableCustomProviders() {
        CaptchaProvider mockSlider = new CaptchaProvider() {
            @Override
            public String id() {
                return "slider";
            }

            @Override
            public String displayName() {
                return "Mock Slider";
            }

            @Override
            public CaptchaChallenge issue(CaptchaIssueRequest request) {
                return new CaptchaChallenge("slider", "slider-token-1", request.scope(), 1, 9999999999L, Map.of("x", 42));
            }

            @Override
            public CaptchaVerifyResult verify(CaptchaVerifyRequest request) {
                return "42".equals(request.response())
                        ? CaptchaVerifyResult.ok(request.expectedScope(), 1, 9999999999L)
                        : CaptchaVerifyResult.fail("BAD_OFFSET", "滑块位置不正确");
            }
        };

        NewCenturyCaptcha engine = NewCenturyCaptcha.builder()
                .register(mockSlider)
                .defaultProvider("slider")
                .build();

        CaptchaChallenge challenge = engine.issue(CaptchaIssueRequest.of("login", 1, 300));
        assertEquals("slider", challenge.providerId());
        assertTrue(engine.verify(CaptchaVerifyRequest.of(challenge.id(), "42", "login")).valid());
        assertFalse(engine.verify(CaptchaVerifyRequest.of(challenge.id(), "10", "login")).valid());
    }

    @Test
    void submitButtonUsesUpdatedHumanVerificationCopy() {
        String html = ProofOfWorkService.buildSubmitButtonHtml("loginBtn", "登录", "btn", null, null);
        assertTrue(html.contains("人机验证中"));
        assertFalse(html.contains("PoW 验证中"));
    }

    private static String solve(String id, int difficulty) {
        for (long nonce = 0; nonce < 5_000_000L; nonce++) {
            String proof = Long.toString(nonce);
            byte[] digest = PowCaptchaProvider.sha256((id + ":" + proof).getBytes(StandardCharsets.UTF_8));
            if (PowCaptchaProvider.hasLeadingZeroBits(digest, difficulty)) {
                return proof;
            }
        }
        throw new AssertionError("Failed to solve PoW in test budget");
    }
}
