package com.biliwind.blog.filter;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class SeoRedirectFilterTest {

    @Test
    void detectsCommonApexDomainsAndSkipsSubdomainsAndLocals() {
        assertTrue(SeoRedirectFilter.isApexDomain("geekcorelab.com"));
        assertTrue(SeoRedirectFilter.isApexDomain("GEEKCORELAB.COM"));
        assertTrue(SeoRedirectFilter.isApexDomain("example.com.cn"));
        assertTrue(SeoRedirectFilter.isApexDomain("example.co.uk"));

        assertFalse(SeoRedirectFilter.isApexDomain("www.geekcorelab.com"));
        assertFalse(SeoRedirectFilter.isApexDomain("admin.geekcorelab.com"));
        assertFalse(SeoRedirectFilter.isApexDomain("seeray-lens.geekcorelab.cn"));
        assertFalse(SeoRedirectFilter.isApexDomain("localhost"));
        assertFalse(SeoRedirectFilter.isApexDomain("127.0.0.1"));
        assertFalse(SeoRedirectFilter.isApexDomain("[::1]"));
        assertFalse(SeoRedirectFilter.isApexDomain(""));
        assertFalse(SeoRedirectFilter.isApexDomain(null));
    }
}
