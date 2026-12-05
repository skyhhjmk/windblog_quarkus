/*
 * Trusted Types boundary for the small amount of legacy DOM templating kept by
 * the public client. Server-rendered article HTML is already sanitized; this
 * policy is a second client-side boundary for API/PJAX and UI fragments.
 */
(function () {
    'use strict';

    var policyNonce = document.currentScript && document.currentScript.nonce;
    if (policyNonce) {
        var nativeCreateElement = document.createElement.bind(document);
        document.createElement = function (tagName, options) {
            var element = nativeCreateElement(tagName, options);
            if (String(tagName).toLowerCase() === 'style') {
                element.setAttribute('nonce', policyNonce);
            }
            return element;
        };
        if (typeof document.createElementNS === 'function') {
            var nativeCreateElementNS = document.createElementNS.bind(document);
            document.createElementNS = function (namespaceURI, qualifiedName, options) {
                var element = nativeCreateElementNS(namespaceURI, qualifiedName, options);
                if (String(qualifiedName).toLowerCase() === 'style') {
                    element.setAttribute('nonce', policyNonce);
                }
                return element;
            };
        }
    }

    var allowedElements = new Set([
        'a', 'article', 'b', 'blockquote', 'br', 'button', 'caption', 'code', 'col', 'colgroup',
        'dd', 'del', 'div', 'dl', 'dt', 'em', 'fieldset', 'figcaption', 'figure', 'footer',
        'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'i', 'img', 'input',
        'kbd', 'label', 'li', 'line', 'main', 'mark', 'nav', 'ol', 'option', 'p', 'path',
        'polyline', 'polygon', 'pre', 'rect', 'section', 'select', 'small', 'span', 'strong',
        'sub', 'sup', 'svg', 'table', 'circle',
        'tbody', 'td', 'textarea', 'tfoot', 'th', 'thead', 'tr', 'u', 'ul', 'video',
        'template', 'time', 'aside', 'details', 'summary', 'picture', 'source',
        // Canvas/progress are drawing and text-level elements with no script surface,
        // and CJK/UGC prose uses them ([% n %] bars, thumbhash placeholders).
        'canvas', 'progress',
        // SVG grouping and referencing elements. SolidJS-based widgets (the asciinema
        // player) build their UI from a <template> whose innerHTML goes through this
        // policy; dropping the group/reference nodes left the runtime reading
        // nextSibling off a missing node and the player threw before it could mount.
        // None of these execute script; <use> is pinned to local #refs below.
        'g', 'defs', 'use', 'text', 'tspan', 'ellipse', 'mask', 'pattern',
        'clippath', 'lineargradient', 'radialgradient', 'stop'
    ]);
    var allowedAttributes = new Set([
        'alt', 'aria-controls', 'aria-current', 'aria-describedby', 'aria-hidden', 'aria-label',
        'aria-selected', 'checked', 'class', 'cols', 'colspan', 'data-group', 'data-level',
        'data-name', 'data-post-id', 'data-price', 'data-title', 'data-type', 'data-url',
        'disabled', 'download', 'fill', 'for', 'height', 'href', 'id', 'loading', 'max', 'maxlength',
        'method', 'min', 'name', 'placeholder', 'points', 'rel', 'required', 'role', 'selected', 'action',
        'size', 'spellcheck', 'step', 'stroke', 'stroke-linecap', 'stroke-linejoin', 'stroke-width',
        'target', 'title', 'type', 'value', 'viewbox', 'width', 'x', 'x1', 'x2', 'y', 'y1', 'y2',
        'src', 'datetime', 'open', 'controls', 'preload', 'autocomplete', 'inputmode', 'pattern', 'aria-live',
        'poster', 'playsinline', 'loop', 'muted',
        // SVG geometry/paint: `d` was missing, so every <path> survived innerHTML as an
        // empty element — it only ever looked right when the server rendered it.
        'd', 'cx', 'cy', 'r', 'rx', 'ry', 'transform', 'fill-opacity', 'stroke-opacity',
        'gradientunits', 'gradienttransform', 'spreadmethod', 'offset', 'stop-color', 'stop-opacity',
        'preserveaspectratio', 'marker-start', 'marker-mid', 'marker-end'
    ]);

    function isSafeUrl(value) {
        var normalized = String(value || '').replace(/[\u0000-\u0020\u007f]/g, '').toLowerCase();
        if (normalized === '' || normalized.charAt(0) === '#') {
            return true;
        }
        if (normalized.charAt(0) === '/') {
            return normalized.charAt(1) !== '/';
        }
        return normalized.indexOf('https://') === 0
            || normalized.indexOf('http://') === 0
            || normalized.indexOf('mailto:') === 0;
    }

    // DOMParser may invoke the default Trusted Types policy while the
    // sanitizer is already running. Returning a real TrustedHTML value for
    // that nested call prevents the browser from re-entering the policy.
    var rawHtmlPolicy = null;
    if (window.trustedTypes && typeof window.trustedTypes.createPolicy === 'function') {
        try {
            rawHtmlPolicy = window.trustedTypes.createPolicy('windblog-raw-html', {
                createHTML: function (value) {
                    return String(value || '');
                }
            });
        } catch (error) {
            rawHtmlPolicy = null;
        }
    }

    function sanitizeHtml(value) {
        var rawHtml = String(value || '');
        // The private raw policy is used only for inert parsing, never insertion.
        var parseInput = rawHtmlPolicy ? rawHtmlPolicy.createHTML(rawHtml) : rawHtml;
        var parsed = new DOMParser().parseFromString(parseInput, 'text/html');
        function sanitizeTree(root) {
            var elements = Array.from(root.querySelectorAll('*'));
            elements.forEach(function (element) {
                var tagName = element.tagName.toLowerCase();
                if (tagName === 'script' && element.getAttribute('type') === 'application/ld+json') {
                    try {
                        JSON.parse(element.textContent);
                        Array.from(element.attributes).forEach(function (attribute) {
                            if (attribute.name !== 'type') element.removeAttribute(attribute.name);
                        });
                        return;
                    } catch (error) {
                        element.remove();
                        return;
                    }
                }
                if (!allowedElements.has(tagName)) {
                    element.remove();
                    return;
                }

                Array.from(element.attributes).forEach(function (attribute) {
                    var name = attribute.name.toLowerCase();
                    var attributeValue = attribute.value;
                    if (name.indexOf('on') === 0 || name === 'style' || name === 'srcdoc'
                        || (!allowedAttributes.has(name) && name.indexOf('data-') !== 0 && name.indexOf('aria-') !== 0)) {
                        element.removeAttribute(attribute.name);
                        return;
                    }
                    // <use> may only point at a fragment inside this same document
                    // (#icon). A remote href would pull an attacker-controlled SVG
                    // into the page.
                    if (tagName === 'use' && name === 'href'
                        && String(attributeValue).trim().charAt(0) !== '#') {
                        element.removeAttribute(attribute.name);
                        return;
                    }
                    if ((name === 'href' || name === 'src' || name === 'action') && !isSafeUrl(attributeValue)) {
                        element.removeAttribute(attribute.name);
                    }
                });
                if (tagName === 'template') sanitizeTree(element.content);
            });
        }
        sanitizeTree(parsed.body);
        return parsed.body.innerHTML;
    }

    window.WindBlogDomSafety = {
        sanitizeHtml: sanitizeHtml
    };

    if (!window.trustedTypes || window.windblogTrustedTypesPolicy) {
        return;
    }

    function sanitizeScriptUrl(value) {
        var url = new URL(String(value || ''), window.location.href);
        if (url.origin === window.location.origin) {
            return url.href;
        }
        if (url.origin === 'https://pagead2.googlesyndication.com'
            && url.pathname === '/pagead/js/adsbygoogle.js') {
            return url.href;
        }
        var analyticsScript = document.querySelector('script[data-site-id][src]');
        if (analyticsScript && analyticsScript.src) {
            try {
                var analyticsOrigin = new URL(analyticsScript.src, window.location.href).origin;
                if (url.origin === analyticsOrigin) {
                    return url.href;
                }
            } catch (ignored) {}
        }
        throw new TypeError('Only same-origin or allowlisted dynamic script URLs are allowed');
    }

    try {
        window.windblogTrustedTypesPolicy = window.trustedTypes.createPolicy('default', {
            createHTML: sanitizeHtml,
            createScriptURL: sanitizeScriptUrl
        });
    } catch (error) {
        // A duplicate policy can occur during PJAX navigation; the CSP still
        // protects script execution and the first policy remains authoritative.
        window.windblogTrustedTypesPolicy = null;
    }
})();
