// /assets/js/pjax-lifecycle.js
// The single owner of the browser-side page lifecycle. PJAX replaces
// #pjax-container without re-running scripts, so any feature that binds to page
// markup has to mount again after a navigation, while document-level bindings
// must not be repeated. Registering here removes that bookkeeping from every
// feature: the router drives beginNavigation()/mountPage() and the registry
// guarantees one mount per navigation.
//
// Page-scoped features (the default) mount once per navigation and are
// unmounted when the next navigation starts. Document-scoped features
// (`persistent: true`) mount once for the lifetime of the document, receive
// onPage() after every navigation, and still receive unmount() when one starts.
//
// mountPage() runs synchronously after the container swap and before the
// shared-element transition measures its targets (assets/js/main.js), which is
// why features that insert content above an article title must do so in mount().
(function () {
    'use strict';

    const features = new Map();
    let navigatorFn = null;
    let phase = 'idle';
    let generation = 0;
    let pageContext = Object.freeze({url: window.location.href, initial: true, generation: 0});
    let initialMounted = false;

    const loadedStyles = new Set();
    const loadedScripts = new Set();
    const pendingScripts = new Map();
    let dynamicContentObserver = null;
    let observedPostSection = null;

    function readAssetConfig() {
        const current = document.currentScript
            || document.querySelector('script[data-asset-min][data-asset-version]');
        return {
            minSuffix: current ? (current.getAttribute('data-asset-min') || '') : '',
            version: current ? (current.getAttribute('data-asset-version') || '') : ''
        };
    }

    const assetConfig = readAssetConfig();

    function resolveAssetUrl(entry) {
        if (entry.raw) {
            return entry.raw;
        }
        const suffix = assetConfig.minSuffix || '';
        const revision = entry.base.startsWith('/assets/js/elv-') || entry.base.startsWith('/assets/css/elv-') ? '-elv2' : '';
        const version = assetConfig.version ? ('?v=' + encodeURIComponent(assetConfig.version + revision)) : '';
        return entry.base + suffix + entry.ext + version;
    }

    const FEATURE_ASSETS = [
        {
            name: 'model-3d',
            match: (root) => Boolean(root.querySelector('[data-model-3d="true"]')),
            styles: [{base: '/assets/css/model-3d-block', ext: '.css'}],
            scripts: [{base: '/assets/js/model-3d-block', ext: '.js'}]
        },
        {
            name: 'video-block',
            match: (root) => Boolean(root.querySelector('[data-video-player="true"]')),
            styles: [],
            scripts: [{base: '/assets/js/video-block', ext: '.js'}]
        },
        {
            name: 'post-cover-video',
            match: (root) => Boolean(root.querySelector('[data-cover-video-src], [data-post-video-hero="true"]')),
            styles: [],
            scripts: [{base: '/assets/js/post-cover-video', ext: '.js'}]
        },
        {
            name: 'asciinema-block',
            match: (root) => Boolean(root.querySelector('[data-asciinema-player="true"]')),
            styles: [{base: '/assets/css/asciinema-block', ext: '.css'}],
            scripts: [
                {raw: '/assets/vendor/asciinema-player/asciinema-player.min.js'},
                {base: '/assets/js/asciinema-block', ext: '.js'}
            ]
        },
        {
            name: 'internal-link-graph',
            match: (root) => Boolean(root.querySelector('[data-internal-link-graph]')),
            styles: [],
            scripts: [{base: '/assets/js/internal-link-graph', ext: '.js'}]
        },
        {
            name: 'article-images',
            match: (root) => Boolean(root.querySelector(
                'canvas[data-thumbhash], .prose img[src], .post-list-cover-img[src], .post-header-cover-img[src], .post-video-hero-poster[src]'
            )),
            styles: [],
            scripts: [{base: '/assets/js/article-images', ext: '.js'}]
        },
        {
            name: 'article-lightbox',
            match: (root) => Boolean(root.querySelector(
                '#post-content-section img, #post-content-section [data-block-id]'
            )),
            styles: [],
            scripts: [{base: '/assets/js/article-lightbox', ext: '.js'}]
        },
        {
            // [[key]] key caps, [!! status | text] badges and [% n %] bars carry
            // their own canonical look (assets/css/md-inline.css) instead of theme
            // tokens, so a theme switch never repaints them; the script adds the
            // key-cap click/press/copy behaviour.
            name: 'md-inline',
            match: (root) => Boolean(root.querySelector(
                '#post-content-section kbd, #post-content-section span.badge,'
                + ' #post-content-section progress'
            )),
            styles: [{base: '/assets/css/md-inline', ext: '.css'}],
            scripts: [{base: '/assets/js/md-inline', ext: '.js'}]
        },
        {
            name: 'comment',
            match: (root) => Boolean(root.querySelector('#comment-section')),
            styles: [],
            scripts: [{base: '/assets/js/comment', ext: '.js'}]
        },
        {
            name: 'post-quote',
            match: (root) => Boolean(root.querySelector('#post-body-content')),
            styles: [{base: '/assets/css/post-quote', ext: '.css'}],
            scripts: [{base: '/assets/js/post-quote', ext: '.js'}]
        },
        {
            // The fragment ships only an empty #vditor-preview with its markdown
            // in a data attribute; vendor CSS/JS, the dark-mode palette and the
            // bootstrap arrive here because PJAX rebuilds #pjax-container with
            // innerHTML, and the Trusted Types default policy drops inline
            // <style>/<link>/<script> on that path.
            name: 'vditor-content',
            match: (root) => Boolean(root.querySelector('.vditor-reset[data-vditor-markdown]')),
            styles: [
                {raw: '/webjars/vditor/dist/index.css'},
                {base: '/assets/css/vditor-content', ext: '.css'}
            ],
            scripts: [
                {raw: '/webjars/vditor/dist/index.min.js'},
                {base: '/assets/js/vditor-content', ext: '.js'}
            ]
        },
        {
            name: 'post-premium',
            match: (root) => Boolean(root.querySelector(
                '#post-content-section, form[data-password-unlock-form="true"]'
            )),
            styles: [],
            scripts: [{base: '/assets/js/post-premium', ext: '.js'}]
        },
        {
            name: 'article-modes',
            match: (root) => Boolean(root.querySelector(
                '#tutorial-tracker-widget, .btn-copy-checksum, .btn-copy-code, .btn-unlock-resource'
            )),
            styles: [],
            scripts: [{base: '/assets/js/article-modes', ext: '.js'}]
        },
        {
            name: 'link',
            match: (root) => Boolean(root.querySelector(
                '#linkGrepSelect, #linkApplicationForm, .link-card'
            )),
            styles: [],
            scripts: [{base: '/assets/js/link', ext: '.js'}]
        },
        {
            name: 'nav',
            match: (root) => Boolean(root.querySelector('#toolNavApp')),
            styles: [],
            scripts: [{base: '/assets/js/nav', ext: '.js'}]
        },
        {
            name: 'tools',
            match: (root, url) => {
                try {
                    const pathname = new URL(url || window.location.href, window.location.origin).pathname;
                    if (pathname === '/tools' || pathname.startsWith('/tools/')) {
                        return true;
                    }
                } catch (_) {
                    // Fallback to DOM check
                }
                return Boolean(root.querySelector(
                    '#subnetCalculatorApp, #regexTesterApp, #hashCalculatorApp, #jsonDiffApp, '
                    + '#webSerialApp, #fileTransferApp, #imageGeneratorApp, #imageConverterApp, #videoCoverToolApp, '
                    + '[data-tool-app], [data-tool-suite]'
                ));
            },
            styles: [{base: '/assets/css/tools', ext: '.css'}],
            scripts: [{base: '/assets/js/tools', ext: '.js'}]
        },
        {
            // ELV / low-voltage operations simulator. Its own stylesheet and
            // plain scripts are loaded sequentially only when the app root is
            // present, so language-prefixed /tools/elv-simulator URLs match via
            // the DOM selector too. The last script registers the lifecycle
            // feature after every module script has executed.
            name: 'elv-lab',
            match: (root) => Boolean(root.querySelector('#elvSimulatorApp')),
            styles: [
                {base: '/assets/css/elv-lab', ext: '.css'},
                {base: '/assets/css/elv-module-lv', ext: '.css'},
                {base: '/assets/css/elv-module-dcac', ext: '.css'},
                {base: '/assets/css/elv-module-three', ext: '.css'},
                {base: '/assets/css/elv-module-rack', ext: '.css'},
                {base: '/assets/css/elv-module-pdu', ext: '.css'},
                {base: '/assets/css/elv-module-ups', ext: '.css'},
                {base: '/assets/css/elv-module-free', ext: '.css'}
            ],
            scripts: [
                {base: '/assets/js/elv-core', ext: '.js'},
                {base: '/assets/js/elv-wasm', ext: '.js'},
                {base: '/assets/js/elv-experiments', ext: '.js'},
                {base: '/assets/js/elv-lab', ext: '.js'},
                {base: '/assets/js/elv-module-lv', ext: '.js'},
                {base: '/assets/js/elv-modules-net', ext: '.js'},
                {base: '/assets/js/elv-module-rack', ext: '.js'},
                {base: '/assets/js/elv-module-pdu', ext: '.js'},
                {base: '/assets/js/elv-module-ups', ext: '.js'},
                {base: '/assets/js/elv-module-dcac', ext: '.js'},
                {base: '/assets/js/elv-module-three', ext: '.js'},
                {base: '/assets/js/elv-module-free', ext: '.js'},
                {base: '/assets/js/elv-sim', ext: '.js'}
            ]
        },
        {
            name: 'mofh-hosting',
            match: (root) => Boolean(root.querySelector('#mofhHostingApp')),
            styles: [],
            scripts: [{base: '/assets/js/mofh-hosting', ext: '.js'}]
        }
    ];

    function ensureStyle(href) {
        if (loadedStyles.has(href)) return;
        const existing = document.querySelector('link[rel="stylesheet"][href="' + href + '"]');
        if (existing) {
            loadedStyles.add(href);
            return;
        }
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = href;
        loadedStyles.add(href);
        if (document.head) {
            document.head.appendChild(link);
        }
    }

    function ensureScript(src) {
        if (loadedScripts.has(src)) {
            return Promise.resolve();
        }
        if (pendingScripts.has(src)) {
            return pendingScripts.get(src);
        }
        const existing = document.querySelector('script[src="' + src + '"]');
        if (existing) {
            loadedScripts.add(src);
            return Promise.resolve();
        }
        const promise = new Promise((resolve) => {
            const script = document.createElement('script');
            script.src = src;
            script.async = false;
            script.onload = () => {
                loadedScripts.add(src);
                pendingScripts.delete(src);
                resolve();
            };
            script.onerror = (err) => {
                pendingScripts.delete(src);
                if (script.parentNode) {
                    script.parentNode.removeChild(script);
                }
                console.error('[WindBlogLifecycle] Failed to load on-demand script:', src, err);
                resolve();
            };
            (document.body || document.head || document.documentElement).appendChild(script);
        });
        pendingScripts.set(src, promise);
        return promise;
    }

    function loadScriptSequence(entries) {
        return entries.reduce(
            (chain, entry) => chain.then(() => ensureScript(resolveAssetUrl(entry))),
            Promise.resolve()
        );
    }

    function ensurePageAssets(root, url) {
        const scope = root && typeof root.querySelector === 'function' ? root : document;
        const pageUrl = url || (pageContext && pageContext.url) || window.location.href;
        const tasks = [];
        FEATURE_ASSETS.forEach((asset) => {
            try {
                if (!asset.match(scope, pageUrl)) return;
                asset.styles.forEach((entry) => ensureStyle(resolveAssetUrl(entry)));
                if (asset.scripts.length > 0) {
                    tasks.push(loadScriptSequence(asset.scripts));
                }
            } catch (error) {
                console.error('[WindBlogLifecycle] Asset check failed for "' + asset.name + '"', error);
            }
        });
        return Promise.all(tasks);
    }

    function watchDynamicPostContent() {
        const postSection = document.getElementById('post-content-section');
        if (postSection === observedPostSection) return;
        if (dynamicContentObserver) {
            dynamicContentObserver.disconnect();
            dynamicContentObserver = null;
        }
        observedPostSection = postSection;
        if (!postSection || typeof MutationObserver !== 'function') return;
        let scheduled = false;
        dynamicContentObserver = new MutationObserver(() => {
            if (scheduled || phase !== 'mounted') return;
            scheduled = true;
            Promise.resolve().then(() => {
                scheduled = false;
                if (phase !== 'mounted' || observedPostSection !== postSection) return;
                ensurePageAssets(postSection, pageContext.url).then(() => {
                    if (phase !== 'mounted' || observedPostSection !== postSection) return;
                    features.forEach(feature => {
                        if (feature.mounted && typeof feature.refresh === 'function') {
                            invoke(feature, 'refresh', pageContext);
                        }
                    });
                });
            });
        });
        dynamicContentObserver.observe(postSection, {childList: true, subtree: true});
    }

    function makeContext(url, initial) {
        return Object.freeze({
            url: url || window.location.href,
            initial: Boolean(initial),
            generation: generation
        });
    }

    function invoke(feature, hook, context) {
        const callback = feature[hook];
        if (typeof callback !== 'function') return true;
        try {
            callback(context);
            return true;
        } catch (error) {
            console.error('[WindBlogLifecycle] ' + hook + ' failed for "' + feature.name + '"', error);
            return false;
        }
    }

    function mountRegisteredFeatures() {
        features.forEach(feature => {
            if (feature.mounted) return;
            feature.mounted = invoke(feature, 'mount', pageContext);
        });
        features.forEach(feature => {
            if (feature.persistent && feature.mounted) {
                invoke(feature, 'onPage', pageContext);
            }
        });
    }

    function register(name, definition) {
        const options = definition || {};
        const feature = {
            name: name,
            mount: options.mount,
            unmount: options.unmount,
            onPage: options.onPage,
            refresh: options.refresh,
            persistent: options.persistent === true,
            mounted: false
        };
        features.set(name, feature);
        // A script that arrives after the initial mount must not miss the
        // current page.
        if (phase === 'mounted') {
            feature.mounted = invoke(feature, 'mount', pageContext);
            if (feature.persistent && feature.mounted) {
                invoke(feature, 'onPage', pageContext);
            }
        }
        return function unregister() {
            if (features.get(name) !== feature) return;
            if (feature.mounted) invoke(feature, 'unmount', pageContext);
            features.delete(name);
        };
    }

    function beginNavigation(context) {
        if (phase === 'navigating') return;
        phase = 'navigating';
        generation += 1;
        if (dynamicContentObserver) {
            dynamicContentObserver.disconnect();
            dynamicContentObserver = null;
            observedPostSection = null;
        }
        pageContext = makeContext(context && context.url, false);
        Array.from(features.values()).reverse().forEach(feature => {
            if (!feature.mounted) return;
            invoke(feature, 'unmount', pageContext);
            if (!feature.persistent) feature.mounted = false;
        });
    }

    function mountPage(context) {
        if (phase === 'mounted') return;
        const options = context || {};
        pageContext = makeContext(options.url, options.initial);
        phase = 'mounted';
        mountRegisteredFeatures();
        ensurePageAssets(document, pageContext.url);
        watchDynamicPostContent();
    }

    function refresh() {
        if (phase !== 'mounted') return;
        ensurePageAssets(document, pageContext.url);
        features.forEach(feature => {
            if (feature.mounted && typeof feature.refresh === 'function') {
                invoke(feature, 'refresh', pageContext);
            }
        });
    }

    function setNavigator(fn) {
        navigatorFn = typeof fn === 'function' ? fn : null;
    }

    function navigate(url, options) {
        if (navigatorFn) return navigatorFn(url, options);
        window.location.assign(url);
        return Promise.resolve();
    }

    function scheduleInitialMount() {
        const mountInitial = () => {
            if (initialMounted) return;
            initialMounted = true;
            if (phase !== 'idle') return;
            mountPage({url: window.location.href, initial: true});
        };
        // Deferred scripts all execute before DOMContentLoaded, so this waits
        // for every feature to register. The timeout covers documents where
        // this script is injected after DOMContentLoaded.
        document.addEventListener('DOMContentLoaded', mountInitial, {once: true});
        window.setTimeout(mountInitial, 0);
    }

    window.WindBlogLifecycle = Object.freeze({
        register: register,
        beginNavigation: beginNavigation,
        mountPage: mountPage,
        refresh: refresh,
        ensurePageAssets: ensurePageAssets,
        setNavigator: setNavigator,
        navigate: navigate
    });

    scheduleInitialMount();
})();
