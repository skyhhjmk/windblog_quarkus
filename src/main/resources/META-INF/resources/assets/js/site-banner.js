// /assets/js/site-banner.js
// WindBlog top announcement banner (Zibll-style).
// Handles dismiss-with-persistence: once a visitor closes the banner, the
// dismissal is stored in localStorage keyed by the banner text so a changed
// announcement re-appears. Re-evaluated on every PJAX mount.
(function () {
    'use strict';

    function storageKey(bannerEl) {
        const base = bannerEl.dataset.bannerDismissKey || 'wb_banner_dismissed';
        // Hash the text so editing the announcement invalidates old dismissals.
        const text = (bannerEl.querySelector('.banner-text')?.textContent || '').trim();
        let hash = 0;
        for (let i = 0; i < text.length; i++) {
            hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
        }
        return base + ':' + hash;
    }

    function isDismissed(bannerEl) {
        try {
            return localStorage.getItem(storageKey(bannerEl)) === '1';
        } catch (_) {
            return false;
        }
    }

    function dismiss(bannerEl) {
        try {
            localStorage.setItem(storageKey(bannerEl), '1');
        } catch (_) {
            // Private mode / storage disabled: hide for this page view only.
        }
        bannerEl.classList.add('is-dismissed');
        bannerEl.setAttribute('hidden', '');
        bannerEl.style.display = 'none';
    }

    function mount() {
        const bannerEl = document.getElementById('site-top-banner');
        if (!bannerEl) return;

        if (isDismissed(bannerEl)) {
            bannerEl.classList.add('is-dismissed');
            bannerEl.setAttribute('hidden', '');
            bannerEl.style.display = 'none';
            return;
        }

        bannerEl.classList.remove('is-dismissed');
        bannerEl.removeAttribute('hidden');
        bannerEl.style.display = '';

        const closeBtn = bannerEl.querySelector('[data-banner-close]');
        if (closeBtn && !closeBtn.dataset.bannerBound) {
            closeBtn.dataset.bannerBound = 'true';
            closeBtn.addEventListener('click', function (event) {
                event.preventDefault();
                dismiss(bannerEl);
            });
        }
    }

    if (window.WindBlogLifecycle && typeof window.WindBlogLifecycle.register === 'function') {
        window.WindBlogLifecycle.register('site-banner', {
            mount: mount,
            refresh: mount
        });
    } else {
        document.addEventListener('DOMContentLoaded', mount, { once: true });
    }
})();