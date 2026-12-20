/**
 * ELV Lab bootstrap.
 *
 * Loaded last in the elv-lab feature chain, after the engine, UI framework
 * and all domain modules. Registers the PJAX lifecycle feature that mounts
 * `WindBlogElvLab.mountApp()` on `#elvSimulatorApp` and tears it down cleanly
 * when navigating away.
 *
 * On mount the simulator's own header (title, toolbox links, engine badge and
 * the 介绍 button) is physically moved into the site header slot. The site
 * header switches to a clean, full-width focus layout and FLIP-animates the
 * brand/nav from their first rect to the last one; leaving reverses it.
 */
(function () {
    'use strict';

    const FOCUS_CLASS = 'elv-focus-mode';
    let headerState = null;
    let introCleanup = null;

    function getRoot() {
        return document.getElementById('elvSimulatorApp');
    }

    function prefersReducedMotion() {
        try {
            return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
        } catch (_) {
            return false;
        }
    }

    function playFlip(el, firstRect, duration, fade) {
        if (!el || !firstRect || typeof el.animate !== 'function') return;
        const last = el.getBoundingClientRect();
        const dx = firstRect.left - last.left;
        const dy = firstRect.top - last.top;
        if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && !fade) return;
        const from = { transform: 'translate3d(' + dx.toFixed(2) + 'px, ' + dy.toFixed(2) + 'px, 0)' };
        const to = { transform: 'translate3d(0, 0, 0)' };
        if (fade) {
            from.opacity = 0;
            to.opacity = 1;
        }
        try {
            el.animate([from, to], {
                duration: duration || 380,
                easing: 'cubic-bezier(0.22, 1, 0.36, 1)'
            });
        } catch (_) {
            // Animation failures must never block navigation or mounting.
        }
    }

    function focusTargets() {
        return [
            document.querySelector('.wb-header-brand-group'),
            document.querySelector('body > header .wb-desktop-nav'),
            document.querySelector('body > header .wb-header-mobile-controls')
        ];
    }

    function bindIntro(rootEl, header) {
        const dialog = rootEl.querySelector('#elvIntroDialog') || document.getElementById('elvIntroDialog');
        const trigger = header.querySelector('#elvIntroBtn');
        if (!dialog || !trigger) return function () {};
        const closeBtn = dialog.querySelector('#elvIntroClose');
        const open = function (event) {
            if (event) event.preventDefault();
            try {
                if (typeof dialog.showModal === 'function') {
                    if (!dialog.open) dialog.showModal();
                } else {
                    dialog.setAttribute('open', '');
                }
            } catch (_) {
                dialog.setAttribute('open', '');
            }
        };
        const close = function () {
            try {
                if (typeof dialog.close === 'function') dialog.close();
                else dialog.removeAttribute('open');
            } catch (_) {
                dialog.removeAttribute('open');
            }
        };
        const onBackdrop = function (event) {
            if (event.target === dialog) close();
        };
        trigger.addEventListener('click', open);
        if (closeBtn) closeBtn.addEventListener('click', close);
        dialog.addEventListener('click', onBackdrop);
        return function cleanup() {
            trigger.removeEventListener('click', open);
            if (closeBtn) closeBtn.removeEventListener('click', close);
            dialog.removeEventListener('click', onBackdrop);
            close();
        };
    }

    function enterFocusHeader(rootEl) {
        if (headerState) return;
        const header = rootEl.querySelector('#elvHeaderSource');
        const slot = document.getElementById('wbHeaderToolSlot');
        if (!header || !slot) return;
        const targets = focusTargets().filter(function (el) {
            return el && el.getBoundingClientRect().width > 0;
        });
        const firstRects = targets.map(function (el) { return el.getBoundingClientRect(); });
        const reduced = prefersReducedMotion();
        const placeholder = { parent: header.parentNode, next: header.nextSibling };
        // Measure the toolbox header in its original workbench position so the
        // move into the site header is a real First/Last/Invert/Play FLIP.
        header.hidden = false;
        const headerFirst = header.getBoundingClientRect();
        slot.hidden = false;
        slot.appendChild(header);
        document.body.classList.add(FOCUS_CLASS);

        if (!reduced) {
            targets.forEach(function (el, index) { playFlip(el, firstRects[index], 380); });
            playFlip(header, headerFirst, 420, true);
            try {
                const home = document.querySelector('.wb-header-focus-home');
                if (home && typeof home.animate === 'function') {
                    home.animate([
                        { opacity: 0, transform: 'translate3d(-8px, 0, 0)' },
                        { opacity: 1, transform: 'translate3d(0, 0, 0)' }
                    ], { duration: 260, delay: 90, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'backwards' });
                }
            } catch (_) {}
        }

        introCleanup = bindIntro(rootEl, header);
        headerState = { header: header, slot: slot, placeholder: placeholder, rootEl: rootEl };
    }

    function exitFocusHeader() {
        if (!headerState) return;
        const state = headerState;
        headerState = null;
        const header = state.header;
        if (introCleanup) {
            try { introCleanup(); } catch (_) {}
            introCleanup = null;
        }
        const targets = focusTargets().filter(function (el) {
            return el && el.getBoundingClientRect().width > 0;
        });
        const firstRects = targets.map(function (el) { return el.getBoundingClientRect(); });
        header.hidden = true;
        const placeholder = state.placeholder || {};
        if (placeholder.parent && placeholder.parent.isConnected) {
            if (placeholder.next && placeholder.next.parentNode === placeholder.parent) {
                placeholder.parent.insertBefore(header, placeholder.next);
            } else {
                placeholder.parent.appendChild(header);
            }
        } else if (header.parentNode) {
            header.parentNode.removeChild(header);
        }
        state.slot.hidden = true;
        document.body.classList.remove(FOCUS_CLASS);
        if (!prefersReducedMotion()) {
            targets.forEach(function (el, index) { playFlip(el, firstRects[index], 320); });
        }
    }

    function mount() {
        const rootEl = getRoot();
        if (!rootEl) return;
        if (rootEl.__elvLabController) return;
        const lab = window.WindBlogElvLab;
        if (!lab || typeof lab.mountApp !== 'function') {
            console.error('[ELV Lab] framework not loaded; cannot mount');
            return;
        }
        enterFocusHeader(rootEl);
        if (typeof window.WindBlogElvEngine === 'object' && typeof window.WindBlogElvEngine.init === 'function') {
            window.WindBlogElvEngine.init().catch(function () {});
        }
        lab.mountApp(rootEl);
    }

    function unmount() {
        const rootEl = getRoot();
        const controller = rootEl && rootEl.__elvLabController;
        if (controller && typeof controller.unmount === 'function') {
            controller.unmount();
        }
        exitFocusHeader();
    }

    if (window.WindBlogLifecycle && typeof window.WindBlogLifecycle.register === 'function') {
        window.WindBlogLifecycle.register('tool-elv-simulator', { mount: mount, unmount: unmount });
    } else if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', mount, { once: true });
    } else {
        mount();
    }

    window.WindBlogElvSimulator = { mount: mount, unmount: unmount };
})();
