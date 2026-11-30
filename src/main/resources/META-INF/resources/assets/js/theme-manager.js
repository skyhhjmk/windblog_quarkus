/*
 * WindBlog Theme Mode Manager — visitor dark/light toggle within the active theme.
 *
 * Model:
 *  - The active theme is chosen server-side (admin picks it; the rendered
 *    document carries data-theme and the theme's <link>). Visitors cannot
 *    switch themes — WordPress-style.
 *  - Each theme bundle (themes/{id}.css) carries its own .dark and .light
 *    variable blocks. The visitor toggle flips the .dark/.light class on
 *    <html> — a pure class toggle, no sheet loading, no network. The sheet
 *    never leaves the DOM; both modes are already parsed.
 *  - The visitor's mode preference is stored in localStorage and applied
 *    before first paint via the inline block in theme-bootstrap.html.
 *
 * PJAX: state lives on documentElement / document.head, PJAX only swaps
 * #pjax-container, so a toggle survives navigation and the module is a
 * window singleton that is never re-executed.
 */
(function () {
    'use strict';

    var ROOT = document.documentElement;
    var STORAGE_KEY = 'wb_theme_mode';
    var LEGACY_STORAGE_KEY = 'theme';
    var TRANSITION_CLASS = 'theme-transitioning';
    var TRANSITION_MS = 260;

    var listeners = Object.create(null);
    var transitionTimer = null;
    var reducedMotion = window.matchMedia
        ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
        : false;

    function prefersMinimal() {
        var tier = ROOT.dataset.perfTier;
        return tier === 'minimal' || reducedMotion;
    }

    function isLight() {
        return ROOT.classList.contains('light');
    }

    function setMode(light, options) {
        var opts = options || {};
        var wasLight = isLight();
        if (wasLight === light && !opts.force) {
            return Promise.resolve(light ? 'light' : 'dark');
        }

        startTransition();
        if (light) {
            ROOT.classList.add('light');
            ROOT.classList.remove('dark');
        } else {
            ROOT.classList.add('dark');
            ROOT.classList.remove('light');
        }
        syncMeta(light);
        syncToggleIcons(light);

        if (!opts.skipPersist) {
            try {
                localStorage.setItem(STORAGE_KEY, light ? 'light' : 'dark');
                localStorage.setItem(LEGACY_STORAGE_KEY, light ? 'light' : 'dark');
            } catch (e) { /* storage unavailable: session-only mode */ }
        }
        emit(wasLight ? 'light' : 'dark', light ? 'light' : 'dark');
        return Promise.resolve(light ? 'light' : 'dark');
    }

    function startTransition() {
        if (prefersMinimal()) return;
        ROOT.classList.add(TRANSITION_CLASS);
        window.clearTimeout(transitionTimer);
        transitionTimer = window.setTimeout(function () {
            ROOT.classList.remove(TRANSITION_CLASS);
        }, TRANSITION_MS);
    }

    function syncMeta(light) {
        var colorScheme = document.getElementById('color-scheme-meta');
        if (colorScheme) colorScheme.setAttribute('content', light ? 'light' : 'dark');
        var themeColor = document.querySelector('meta[name="theme-color"]');
        if (themeColor) {
            var bg = window.getComputedStyle(ROOT).getPropertyValue('--bg').trim();
            if (bg) themeColor.setAttribute('content', bg);
        }
    }

    function syncToggleIcons(isLight) {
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

    function restore() {
        var stored = null;
        try {
            stored = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY);
        } catch (e) { stored = null; }
        if (stored === 'light' || stored === 'dark') return stored;
        // No stored preference: honour the server-rendered default. The shell
        // already carries class="dark" (or light) and the inline bootstrap block
        // painted the matching variables, so an unknown mode must NOT force a
        // class flip here — that would fight the server-rendered state.
        var data = ROOT.dataset.themeMode;
        if (data === 'light' || data === 'dark') return data;
        return null;
    }

    function applyInitial() {
        var mode = restore();
        if (mode === 'light') {
            ROOT.classList.add('light');
            ROOT.classList.remove('dark');
        } else if (mode === 'dark') {
            ROOT.classList.add('dark');
            ROOT.classList.remove('light');
        }
        // mode === null: server-rendered class stands; only reconcile meta/icons.
        syncMeta(mode === 'light');
        syncToggleIcons(mode === 'light');
    }

    function bindToggles() {
        var toggles = document.querySelectorAll('.theme-toggle');
        for (var i = 0; i < toggles.length; i++) {
            if (toggles[i].getAttribute('data-wb-bound')) continue;
            toggles[i].setAttribute('data-wb-bound', '1');
            toggles[i].addEventListener('click', function () {
                setMode(!isLight());
            });
        }
    }

    /*
     * PJAX re-bind: PJAX swaps #pjax-container and re-runs scripts in the
     * fragment, so toggle buttons inserted after DOMContentLoaded need a
     * binding pass. The idempotent data-wb-bound guard makes re-binding
     * cheap and never double-attaches.
     */
    function observePjax() {
        var container = document.getElementById('pjax-container');
        if (!container || typeof MutationObserver === 'undefined') return;
        var observer = new MutationObserver(function () {
            bindToggles();
        });
        observer.observe(container, { childList: true, subtree: true });
    }

    var WindBlogTheme = {
        setMode: setMode,
        isLight: isLight,
        restore: restore,
        on: function (name, callback) {
            if (!listeners[name]) listeners[name] = [];
            listeners[name].push(callback);
            return function () {
                var arr = listeners[name];
                if (!arr) return;
                var idx = arr.indexOf(callback);
                if (idx !== -1) arr.splice(idx, 1);
            };
        },
        syncToggleIcons: syncToggleIcons
    };

    window.WindBlogTheme = WindBlogTheme;
    window.WBTheme = WindBlogTheme;

    // Deferred boot: the class and inline variables are already painted by
    // the server-side bootstrap, so this only reconciles state for late arrivals.
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function () {
            applyInitial();
            bindToggles();
            observePjax();
        });
    } else {
        applyInitial();
        bindToggles();
        observePjax();
    }
})();
