/*
 * WindBlog Theme Manager — hot-load / hot-unload theme stylesheets.
 *
 * Model:
 *  - theme.css is the resident baseline (dark :root defaults + every
 *    theme-agnostic component rule). The manager never touches that link.
 *  - themes/{id}.css holds only variable overrides + theme-scoped rules.
 *    Only the ACTIVE theme's link is rendered into the document; every other
 *    theme never enters the DOM, the network, or the CSSOM. That is what keeps
 *    unused themes at zero performance cost — they are not hidden, they are absent.
 *  - Switching loads the target sheet first, then removes the previous one,
 *    so there is never an intermediate unstyled state.
 *
 * Dual-track attributes (kept for one release so the six JS call sites that
 * read `.light` keep working): `html[data-theme="<id>"]` is the primary switch,
 * `.light` is mirrored by the manager while id === 'light'.
 *
 * PJAX: state lives on documentElement / document.head, PJAX only swaps
 * #pjax-container, so a switch survives navigation and the module is a
 * window singleton that is never re-executed.
 */
(function () {
    'use strict';

    var ROOT = document.documentElement;
    var STORAGE_KEY = 'wb_active_theme';
    var LEGACY_STORAGE_KEY = 'theme';
    var BASELINE_HREF_PREFIX = '/assets/css/theme';
    var THEME_ATTR = 'data-wb-theme';
    var TRANSITION_CLASS = 'theme-transitioning';
    var TRANSITION_MS = 260;
    var REGISTRY_ATTR = 'data-wb-registry';

    var registry = null;
    var loaded = Object.create(null);   // themeId -> Promise<link>
    var refcounts = Object.create(null);// themeId -> number of consumers
    var activeTheme = null;
    var listeners = Object.create(null);
    var transitionTimer = null;
    var reducedMotion = window.matchMedia
        ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
        : false;

    function readRegistry() {
        if (registry) return registry;
        var raw = window.__wbThemeRegistry;
        if (!raw || typeof raw !== 'object') {
            registry = { activeTheme: 'dark', themes: [] };
            return registry;
        }
        registry = raw;
        if (!registry.themes || !registry.themes.length) registry.themes = [];
        return registry;
    }

    function themeIds() {
        var list = readRegistry().themes;
        var ids = [];
        for (var i = 0; i < list.length; i++) {
            if (list[i] && list[i].id) ids.push(list[i].id);
        }
        return ids;
    }

    function builtinIds() {
        var out = [];
        var list = readRegistry().themes;
        for (var i = 0; i < list.length; i++) {
            if (list[i] && list[i].builtin) out.push(list[i].id);
        }
        return out;
    }

    function isKnown(id) {
        return themeIds().indexOf(id) !== -1;
    }

    function prefersMinimal() {
        var tier = ROOT.dataset.perfTier;
        return tier === 'minimal' || reducedMotion;
    }

    function assetSuffix() {
        var meta = document.querySelector('meta[name="windblog-asset-minified"]');
        return meta && meta.getAttribute('content') === 'true' ? '.min' : '';
    }

    function versionToken() {
        var meta = document.querySelector('meta[name="windblog-asset-version"]');
        return meta ? meta.getAttribute('content') : '';
    }

    function themeHref(id) {
        var entry = null;
        var list = readRegistry().themes;
        for (var i = 0; i < list.length; i++) {
            if (list[i] && list[i].id === id) { entry = list[i]; break; }
        }
        if (entry && entry.cssUrl) return entry.cssUrl;
        return '/assets/css/themes/' + encodeURIComponent(id) + assetSuffix() + '.css?v=' + versionToken();
    }

    function isThemeLink(node) {
        return node && node.nodeType === 1 &&
            node.tagName === 'LINK' &&
            node.getAttribute(THEME_ATTR) &&
            node.getAttribute('rel') === 'stylesheet';
    }

    function activeThemeLink(id) {
        var links = document.head
            ? document.head.querySelectorAll('link[' + THEME_ATTR + ']')
            : [];
        for (var i = 0; i < links.length; i++) {
            if (links[i].getAttribute(THEME_ATTR) === id) return links[i];
        }
        return null;
    }

    function acquire(id) {
        refcounts[id] = (refcounts[id] || 0) + 1;
    }

    function release(id) {
        if (!refcounts[id]) return;
        refcounts[id] -= 1;
        if (refcounts[id] <= 0) {
            refcounts[id] = 0;
            unloadTheme(id);
        }
    }

    /*
     * Hot load: build the <link> for a theme and resolve once the browser has
     * applied it. A sheet already in the document resolves immediately, so a
     * repeat switch costs nothing. Fetch failures fall back to attribute-only
     * switching so a missing sheet degrades to baseline colours instead of
     * leaving the page stuck on the previous theme.
     */
    function loadTheme(id) {
        if (!isKnown(id)) return Promise.reject(new Error('unknown theme: ' + id));
        if (id === 'dark') {
            // dark variables live in theme.css :root; no extra sheet to load.
            return Promise.resolve(null);
        }
        if (loaded[id]) return loaded[id];

        var existing = activeThemeLink(id);
        if (existing) {
            loaded[id] = Promise.resolve(existing);
            return loaded[id];
        }

        var link = document.createElement('link');
        link.rel = 'stylesheet';
        link.setAttribute(THEME_ATTR, id);
        link.href = themeHref(id);

        var promise = new Promise(function (resolve) {
            var settled = false;
            var poll = null;
            function finish(node) {
                if (settled) return;
                settled = true;
                if (poll) window.clearInterval(poll);
                loaded[id] = Promise.resolve(node || link);
                resolve(node || link);
            }
            link.onload = function () { finish(link); };
            link.onerror = function () {
                // Drop the broken node so a later retry starts clean.
                if (link.parentNode) link.parentNode.removeChild(link);
                loaded[id] = null;
                finish(null);
            };
            // Some engines fire neither event for cached sheets; poll the
            // sheet rules once as a backstop. Cleared in finish().
            var tries = 0;
            poll = window.setInterval(function () {
                if (settled) return;
                if (link.sheet || tries > 40) { finish(link); return; }
                tries += 1;
            }, 25);
        });

        (document.head || document.documentElement).appendChild(link);
        loaded[id] = promise;
        return promise;
    }

    /*
     * Hot unload: physically remove the link node. Never use link.disabled —
     * a disabled sheet still occupies CSSOM memory. Only the owner removes its
     * own node, and only once its reference count reaches zero.
     */
    function unloadTheme(id) {
        if (id === 'dark') return;
        var node = activeThemeLink(id);
        if (!node) return;
        if (node.parentNode) node.parentNode.removeChild(node);
        if (loaded[id]) loaded[id] = null;
    }

    function mirrorLegacyClass(id) {
        if (id === 'light') ROOT.classList.add('light');
        else ROOT.classList.remove('light');
    }

    function syncMeta(id) {
        var colorScheme = document.getElementById('color-scheme-meta');
        if (colorScheme) colorScheme.setAttribute('content', id === 'light' ? 'light' : 'dark');
        var themeColor = document.querySelector('meta[name="theme-color"]');
        if (themeColor) {
            var bg = window.getComputedStyle(ROOT).getPropertyValue('--bg').trim();
            if (bg) themeColor.setAttribute('content', bg);
        }
    }

    function syncToggleIcons(isLight) {
        syncToggleIconsImpl(isLight === undefined ? getCurrent() === 'light' : isLight);
    }

    function syncToggleIconsImpl(isLight) {
        var darkIcons = document.querySelectorAll('.theme-icon-dark');
        var lightIcons = document.querySelectorAll('.theme-icon-light');
        for (var i = 0; i < darkIcons.length; i++) {
            if (isLight) darkIcons[i].classList.add('hidden');
            else darkIcons[i].classList.remove('hidden');
        }
        for (var j = 0; j < lightIcons.length; j++) {
            if (isLight) lightIcons[j].classList.remove('hidden');
            else lightIcons[j].classList.add('hidden');
        }
    }

    function startTransition() {
        if (prefersMinimal()) return;
        ROOT.classList.add(TRANSITION_CLASS);
        window.clearTimeout(transitionTimer);
        transitionTimer = window.setTimeout(function () {
            ROOT.classList.remove(TRANSITION_CLASS);
        }, TRANSITION_MS);
    }

    function emit(fromId, toId) {
        var event = new CustomEvent('windblog:theme-change', {
            detail: { from: fromId, to: toId }
        });
        window.dispatchEvent(event);
        var handlers = listeners['themechange'];
        if (handlers) {
            for (var i = 0; i < handlers.length; i++) {
                try { handlers[i]({ from: fromId, to: toId }); } catch (e) { /* isolated */ }
            }
        }
    }

    /*
     * Load target -> apply -> unload previous. Loading first guarantees the
     * new variables are already parsed when the old sheet is removed, so the
     * page never passes through an unstyled intermediate state.
     */
    function switchTheme(toId, options) {
        var fromId = activeTheme;
        if (!isKnown(toId)) toId = 'dark';
        // activeTheme===null before boot: reconcile from the server-rendered
        // attribute so the server-rendered link is released, not orphaned.
        if (fromId === null) fromId = getCurrent();
        if (fromId === toId) return Promise.resolve(toId);

        var opts = options || {};
        var prepared = loadTheme(toId);
        return Promise.resolve(prepared).then(function (node) {
            // A failed sheet (onerror / poll exhaustion without link.sheet)
            // resolves with null: keep the previous theme's attribute and state
            // so the document never claims a theme its stylesheet cannot paint.
            if (!node && toId !== 'dark') {
                return fromId || 'dark';
            }
            startTransition();
            ROOT.dataset.theme = toId;
            mirrorLegacyClass(toId);
            syncMeta(toId);
            syncToggleIcons(toId === 'light');
            activeTheme = toId;

            if (!opts.skipRelease && fromId && fromId !== 'dark') {
                release(fromId);
            }
            if (!opts.skipPersist) {
                try {
                    localStorage.setItem(STORAGE_KEY, toId);
                    localStorage.setItem(LEGACY_STORAGE_KEY, toId);
                } catch (e) { /* storage unavailable: session-only theme */ }
            }
            emit(fromId, toId);
            return toId;
        });
    }

    function getCurrent() {
        if (activeTheme) return activeTheme;
        var data = ROOT.dataset.theme;
        if (data && isKnown(data)) return data;
        return readRegistry().activeTheme || 'dark';
    }

    function list() {
        var out = [];
        var entries = readRegistry().themes;
        for (var i = 0; i < entries.length; i++) {
            var e = entries[i];
            out.push({
                id: e.id,
                label: e.label || e.id,
                builtin: !!e.builtin,
                enabled: e.enabled !== false,
                cssUrl: e.cssUrl || null
            });
        }
        return out;
    }

    function on(name, callback) {
        if (!listeners[name]) listeners[name] = [];
        listeners[name].push(callback);
        return function () {
            var arr = listeners[name];
            if (!arr) return;
            var idx = arr.indexOf(callback);
            if (idx !== -1) arr.splice(idx, 1);
        };
    }

    /*
     * First paint: the server-rendered document already carries data-theme and,
     * for light, an inline variable block, so this is a fallback for fragments
     * rendered without it. Must run before the theme sheets apply.
     */
    function applyInitial(id) {
        if (!isKnown(id)) id = 'dark';
        ROOT.dataset.theme = id;
        mirrorLegacyClass(id);
        activeTheme = id;
        acquire(id);
        syncMeta(id);
        syncToggleIcons(id === 'light');
    }

    function restore() {
        var stored = null;
        try { stored = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY); }
        catch (e) { stored = null; }
        if (stored && isKnown(stored)) return stored;
        var data = ROOT.dataset.theme;
        if (data && isKnown(data)) return data;
        return readRegistry().activeTheme || 'dark';
    }

    function bindToggles() {
        var toggles = document.querySelectorAll('.theme-toggle');
        for (var i = 0; i < toggles.length; i++) {
            toggles[i].addEventListener('click', function () {
                var next = (getCurrent() === 'light') ? 'dark' : 'light';
                switchTheme(next);
            });
        }
    }

    var WindBlogTheme = {
        loadTheme: loadTheme,
        unloadTheme: unloadTheme,
        switchTheme: switchTheme,
        getCurrent: getCurrent,
        list: list,
        on: on,
        applyInitial: applyInitial,
        restore: restore,
        bindToggles: bindToggles,
        syncToggleIcons: syncToggleIcons
    };

    window.WindBlogTheme = WindBlogTheme;
    window.WBTheme = WindBlogTheme;

    // Deferred boot: the attribute and inline variables are already painted by
    // the server-side bootstrap, so this only reconciles state for late arrivals.
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function () {
            applyInitial(restore());
            bindToggles();
        });
    } else {
        applyInitial(restore());
        bindToggles();
    }
})();
