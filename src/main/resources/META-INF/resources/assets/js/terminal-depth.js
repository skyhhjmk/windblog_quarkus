// /assets/js/terminal-depth.js
/*
 * WindBlog — Terminal theme depth backdrop.
 *
 * Two decorative planes sit behind the content, inside a fixed, clipped,
 * negative-z-index container this module builds only while the Terminal theme
 * is active, motion is allowed and the perf tier is above `minimal`. Nothing
 * inside #pjax-container is transformed, so card bounding boxes stay untouched
 * for the PJAX shared-element (FLIP) transition.
 *
 * The planes are terminal furniture rather than pattern: the far plane is the
 * character-cell grid the page sits on (nearly static — it is the reference
 * you read motion against), and the near plane is a few ghost lines left in
 * the scrollback drifting past at ~5x that rate. Both are far below text
 * contrast on purpose: this theme's job is scanability, so the depth cue has
 * to be felt at the edge of vision, not read.
 *
 *   far   ratio 0.06   period 360px (= 20 rows of 18px cells)
 *   near  ratio 0.28   period 480px   ghost cursor + ghost lines
 *
 * To turn the effect off entirely, drop the PLANES entries down to just the
 * far plane (or load no script at all — the backdrop simply never exists).
 */
(function () {
    'use strict';

    var ROOT = document.documentElement;
    if (!ROOT || ROOT.dataset.theme !== 'terminal') {
        return;
    }

    var ACTIVE_CLASS = 'wb-term-depth-active';
    var CONTAINER_CLASS = 'wb-term-depth';
    var LAYER_CLASS = 'wb-term-depth-layer';

    /*
     * One entry per plane. `period` is both the plane's vertical repeat
     * distance and the modulo used when translating it — keeping them equal is
     * what makes the loop seamless. `items` are the shapes drawn inside one
     * period, repeated every `period` px; `x` is any horizontal CSS position,
     * `y` is px, `w` optionally sets a shape's width.
     */
    var PLANES = [
        { depth: 'far', period: 360, speed: 0.06 },
        {
            depth: 'near',
            period: 480,
            speed: 0.28,
            items: [
                // A ghost command line: block cursor plus the line it typed.
                { cls: 'wb-term-depth-cursor', x: '4%', y: 160 },
                { cls: 'wb-term-depth-line', x: '4.8%', y: 160, w: '168px' },
                { cls: 'wb-term-depth-line', x: '22%', y: 262, w: '96px' },
                { cls: 'wb-term-depth-line', x: '68%', y: 96, w: '132px' },
                { cls: 'wb-term-depth-cursor', x: '84%', y: 372 },
                { cls: 'wb-term-depth-line', x: '84.8%', y: 372, w: '72px' }
            ]
        }
    ];

    var reducedMotionMedia = window.matchMedia
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;

    var active = false;
    var navigating = false;
    var rafId = 0;
    var container = null;
    var planes = [];

    function getPerfTier() {
        if (window.WindBlogPerf && typeof window.WindBlogPerf.getTier === 'function') {
            return window.WindBlogPerf.getTier();
        }
        return ROOT.dataset.perfTier || 'minimal';
    }

    function isReducedMotion() {
        return Boolean(reducedMotionMedia && reducedMotionMedia.matches);
    }

    function shouldEnable() {
        return ROOT.dataset.theme === 'terminal'
            && !isReducedMotion()
            && getPerfTier() !== 'minimal';
    }

    function positiveMod(value, mod) {
        return ((value % mod) + mod) % mod;
    }

    function appendItems(plane, layer) {
        if (!plane.items) return;
        var viewport = window.innerHeight || 800;
        var reach = viewport + plane.period;
        for (var i = 0; i < plane.items.length; i++) {
            var spec = plane.items[i];
            for (var y = spec.y; y <= reach; y += plane.period) {
                var item = document.createElement('div');
                item.className = spec.cls;
                item.style.top = y + 'px';
                if (spec.x) item.style.left = spec.x;
                if (spec.w) item.style.width = spec.w;
                layer.appendChild(item);
            }
        }
    }

    function buildBackdrop() {
        container = document.createElement('div');
        container.className = CONTAINER_CLASS;
        container.setAttribute('aria-hidden', 'true');
        planes = [];
        for (var i = 0; i < PLANES.length; i++) {
            var plane = PLANES[i];
            var layer = document.createElement('div');
            layer.className = LAYER_CLASS;
            layer.setAttribute('data-depth', plane.depth);
            layer.style.setProperty('--wb-term-depth-period', plane.period + 'px');
            appendItems(plane, layer);
            container.appendChild(layer);
            planes.push({ el: layer, period: plane.period, speed: plane.speed });
        }
        document.body.appendChild(container);
    }

    /* Item count depends on viewport height, so a resize re-fills the layers. */
    function refillBackdrop() {
        if (!container) return;
        for (var i = 0; i < planes.length; i++) {
            var layer = planes[i].el;
            while (layer.firstChild) {
                layer.removeChild(layer.firstChild);
            }
            appendItems(PLANES[i], layer);
        }
    }

    function renderFrame() {
        rafId = 0;
        if (!active || navigating) return;

        var scrollY = window.scrollY || window.pageYOffset || 0;
        for (var i = 0; i < planes.length; i++) {
            var plane = planes[i];
            var offset = Math.round(-positiveMod(scrollY * plane.speed, plane.period));
            plane.el.style.transform = 'translate3d(0, ' + offset + 'px, 0)';
        }
    }

    function scheduleFrame() {
        if (!active || navigating || rafId) return;
        rafId = window.requestAnimationFrame(renderFrame);
    }

    function onScroll() {
        if (!active || navigating) return;
        scheduleFrame();
    }

    function onResize() {
        if (!active) return;
        refillBackdrop();
        scheduleFrame();
    }

    function enable() {
        if (active) return;
        active = true;
        ROOT.classList.add(ACTIVE_CLASS);
        buildBackdrop();
        window.addEventListener('scroll', onScroll, { passive: true });
        window.addEventListener('resize', onResize, { passive: true });
        scheduleFrame();
    }

    function disable() {
        if (!active) return;
        active = false;
        if (rafId) {
            window.cancelAnimationFrame(rafId);
            rafId = 0;
        }
        window.removeEventListener('scroll', onScroll);
        window.removeEventListener('resize', onResize);
        if (container && container.parentNode) {
            container.parentNode.removeChild(container);
        }
        container = null;
        planes = [];
        ROOT.classList.remove(ACTIVE_CLASS);
    }

    function syncEnabledState() {
        if (shouldEnable()) {
            enable();
        } else {
            disable();
        }
    }

    function mountDocument() {
        syncEnabledState();
        window.addEventListener('windblog:perf-tier-change', syncEnabledState);
        if (reducedMotionMedia && typeof reducedMotionMedia.addEventListener === 'function') {
            reducedMotionMedia.addEventListener('change', syncEnabledState);
        }
    }

    function onPageMounted() {
        navigating = false;
        if (!active) {
            syncEnabledState();
            return;
        }
        scheduleFrame();
    }

    function onNavigationStart() {
        navigating = true;
        if (rafId) {
            window.cancelAnimationFrame(rafId);
            rafId = 0;
        }
    }

    if (window.WindBlogLifecycle && typeof window.WindBlogLifecycle.register === 'function') {
        window.WindBlogLifecycle.register('terminal-depth', {
            persistent: true,
            mount: mountDocument,
            onPage: onPageMounted,
            unmount: onNavigationStart,
            refresh: onPageMounted
        });
    } else if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', mountDocument, { once: true });
    } else {
        mountDocument();
    }
})();
