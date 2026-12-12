(function () {
    'use strict';

    let scriptPromise;
    let observer;
    let fillObserver;
    let generation = 0;
    let carouselTimers = [];

    const number = (value, fallback, max) => Number.isFinite(Number(value))
        ? Math.max(0, Math.min(max, Number(value))) : fallback;

    function isSafeUrl(url) {
        if (typeof url !== 'string') return false;
        const trimmed = url.trim();
        return /^https?:\/\//i.test(trimmed) || (trimmed.startsWith('/') && !trimmed.startsWith('//'));
    }

    function extractHostLabel(url) {
        try {
            return new URL(url, window.location.origin).hostname;
        } catch (_) {
            return '';
        }
    }

    function clearTimers() {
        carouselTimers.forEach(id => clearInterval(id));
        carouselTimers = [];
    }

    function trackClick(adId) {
        if (!adId) return;
        const endpoint = '/api/public/ads/' + encodeURIComponent(String(adId)) + '/click';
        try {
            if (navigator.sendBeacon) {
                navigator.sendBeacon(endpoint, '');
                return;
            }
            fetch(endpoint, { method: 'POST', keepalive: true }).catch(() => {});
        } catch (_) {}
    }

    function ensureDynamicPlacements(sitePlacements, adsenseBlocks) {
        const activeKeys = new Set(Object.keys(sitePlacements || {}));
        (adsenseBlocks || []).forEach(b => {
            if (b && b.enabled !== false && b.placement) {
                activeKeys.add(b.placement === 'sidebar' ? 'sidebar_top' : b.placement);
            }
        });

        // Base layout fallbacks (in case PJAX replaced containers)
        [
            ['content_top', '#pjax-container', true],
            ['content_bottom', '#pjax-container', false],
            ['sidebar_top', '#sidebar-container', true],
            ['sidebar_bottom', '#sidebar-container', false]
        ].forEach(([placement, selector, first]) => {
            const parent = document.querySelector(selector);
            if (!parent || parent.querySelector('[data-wb-ad-placement="' + placement + '"]')) return;
            const host = document.createElement('div');
            host.dataset.wbAdPlacement = placement;
            if (placement === 'sidebar_top') host.dataset.wbAdAlias = 'sidebar';
            if (first) parent.prepend(host);
            else parent.appendChild(host);
        });

        // Sidebar mid: insert after the 1st or 2nd widget in sidebar area
        if (activeKeys.has('sidebar_mid')) {
            const sidebarArea = document.querySelector('#sidebar-container [data-sidebar-area]');
            if (sidebarArea && !sidebarArea.querySelector('[data-wb-ad-placement="sidebar_mid"]')) {
                const widgets = Array.from(sidebarArea.children).filter(el => !el.hasAttribute('data-wb-ad-placement'));
                if (widgets.length >= 2) {
                    const host = document.createElement('div');
                    host.dataset.wbAdPlacement = 'sidebar_mid';
                    host.dataset.wbAdDynamic = 'true';
                    const targetIdx = Math.min(1, widgets.length - 1);
                    widgets[targetIdx].after(host);
                }
            }
        }

        // Post mid: insert mid-way through #post-body-content children
        if (activeKeys.has('post_mid')) {
            const postBody = document.getElementById('post-body-content');
            if (postBody && !postBody.querySelector('[data-wb-ad-placement="post_mid"]')) {
                const blocks = Array.from(postBody.children).filter(el => !el.hasAttribute('data-wb-ad-placement'));
                if (blocks.length >= 4) {
                    const host = document.createElement('div');
                    host.dataset.wbAdPlacement = 'post_mid';
                    host.dataset.wbAdDynamic = 'true';
                    host.className = 'not-prose';
                    blocks[Math.floor(blocks.length / 2) - 1].after(host);
                }
            }
        }

        // Feed in-stream: insert inside .wb-paper-feed between articles
        if (activeKeys.has('feed_in_stream')) {
            const feedConfig = (sitePlacements && sitePlacements.feed_in_stream) || {};
            const startIdx = Math.max(1, Number(feedConfig.inFeedStartIndex) || 2);
            const interval = Math.max(1, Number(feedConfig.inFeedInterval) || 3);
            const maxCount = Math.max(1, Math.min(10, Number(feedConfig.inFeedMaxCount) || 3));

            document.querySelectorAll('.wb-paper-feed').forEach(feed => {
                if (feed.querySelector('[data-wb-ad-placement="feed_in_stream"]')) return;
                const articles = Array.from(feed.querySelectorAll(':scope > article.wb-paper-item'));
                if (articles.length < startIdx) return;
                let inserted = 0;
                for (let i = startIdx - 1; i < articles.length && inserted < maxCount; i += interval) {
                    const host = document.createElement('div');
                    host.dataset.wbAdPlacement = 'feed_in_stream';
                    host.dataset.wbAdDynamic = 'true';
                    host.dataset.wbAdInfeedIndex = String(inserted);
                    articles[i].after(host);
                    inserted++;
                }
            });
        }
    }

    function buildAdSlideElement(ad, slotConfig) {
        const slide = document.createElement('div');
        slide.className = 'wb-ad-slide';

        const link = document.createElement('a');
        link.className = 'wb-ad-link';
        link.href = isSafeUrl(ad.targetUrl) ? ad.targetUrl : '#';
        if (ad.openInNewTab !== false) {
            link.target = '_blank';
            link.rel = 'noopener noreferrer sponsored nofollow';
        } else {
            link.rel = 'sponsored';
        }
        link.addEventListener('click', () => trackClick(ad.id));

        if (ad.badgeText) {
            const badge = document.createElement('span');
            badge.className = 'wb-ad-badge';
            badge.textContent = ad.badgeText;
            link.appendChild(badge);
        }

        const hasImage = ad.imageUrl && isSafeUrl(ad.imageUrl);
        const type = ad.creativeType || (hasImage ? 'IMAGE' : 'TEXT_CARD');
        const maxHeight = number(slotConfig.maxHeight, 220, 800);
        const isWideSlot = !['sidebar_top', 'sidebar_mid', 'sidebar_bottom', 'floating_corner'].includes(slotConfig.slotKey);

        if (type === 'IMAGE' && hasImage) {
            const imgWrap = document.createElement('div');
            imgWrap.className = 'wb-ad-image-wrap';
            const img = document.createElement('img');
            img.src = ad.imageUrl;
            img.alt = ad.title || '推广';
            img.loading = 'lazy';
            img.decoding = 'async';
            img.style.maxHeight = maxHeight + 'px';
            imgWrap.appendChild(img);
            link.appendChild(imgWrap);
        } else {
            const container = document.createElement('div');
            container.className = 'wb-ad-card-hybrid' + (isWideSlot ? ' wb-ad-wide' : '');

            if (hasImage && type === 'HYBRID') {
                const imgWrap = document.createElement('div');
                imgWrap.className = 'wb-ad-image-wrap';
                const img = document.createElement('img');
                img.src = ad.imageUrl;
                img.alt = ad.title || '推广';
                img.loading = 'lazy';
                img.decoding = 'async';
                img.style.maxHeight = maxHeight + 'px';
                imgWrap.appendChild(img);
                container.appendChild(imgWrap);
            }

            const body = document.createElement('div');
            body.className = 'wb-ad-card-body';

            const header = document.createElement('div');
            header.className = 'wb-ad-card-header';
            const title = document.createElement('h3');
            title.className = 'wb-ad-card-title';
            title.textContent = ad.title || '推荐';
            header.appendChild(title);
            body.appendChild(header);

            if (ad.description) {
                const desc = document.createElement('p');
                desc.className = 'wb-ad-card-desc';
                desc.textContent = ad.description;
                body.appendChild(desc);
            }

            const footer = document.createElement('div');
            footer.className = 'wb-ad-card-footer';
            const domain = document.createElement('span');
            domain.className = 'wb-ad-card-domain';
            domain.textContent = extractHostLabel(ad.targetUrl);
            footer.appendChild(domain);

            const cta = document.createElement('span');
            cta.className = 'wb-ad-cta';
            cta.textContent = (ad.ctaText || '立即查看') + ' →';
            footer.appendChild(cta);

            body.appendChild(footer);
            container.appendChild(body);
            link.appendChild(container);
        }

        slide.appendChild(link);
        return slide;
    }

    function renderSiteSlot(host, slotConfig, initialOffset) {
        if (!slotConfig || !Array.isArray(slotConfig.ads) || slotConfig.ads.length === 0) return;
        const ads = slotConfig.ads;
        const device = ['all', 'mobile', 'desktop'].includes(slotConfig.device) ? slotConfig.device : 'all';
        const mode = slotConfig.rotationMode || 'CAROUSEL';

        const wrap = document.createElement('div');
        wrap.className = 'wb-ad-slot-wrap wb-ad-slot-' + slotConfig.slotKey + ' wb-ad-' + device;
        wrap.dataset.wbSiteAdRendered = 'true';
        wrap.setAttribute('aria-label', '推广内容');

        if (mode === 'STACK') {
            const stack = document.createElement('div');
            stack.className = 'wb-ad-stack';
            ads.forEach(ad => stack.appendChild(buildAdSlideElement(ad, slotConfig)));
            wrap.appendChild(stack);
            host.appendChild(wrap);
            return;
        }

        const carousel = document.createElement('div');
        carousel.className = 'wb-ad-carousel';
        const track = document.createElement('div');
        track.className = 'wb-ad-track';

        const visibleAds = mode === 'SINGLE' ? [ads[initialOffset % ads.length]] : ads;
        let currentIndex = mode === 'SINGLE' ? 0 : (initialOffset % visibleAds.length);
        const slides = visibleAds.map((ad, idx) => {
            const el = buildAdSlideElement(ad, slotConfig);
            if (idx === currentIndex) el.classList.add('is-active');
            track.appendChild(el);
            return el;
        });
        carousel.appendChild(track);

        const dots = [];
        function goTo(nextIdx) {
            if (slides.length <= 1) return;
            slides[currentIndex].classList.remove('is-active');
            if (dots[currentIndex]) dots[currentIndex].classList.remove('is-active');
            currentIndex = (nextIdx + slides.length) % slides.length;
            slides[currentIndex].classList.add('is-active');
            if (dots[currentIndex]) dots[currentIndex].classList.add('is-active');
        }

        if (slides.length > 1 && slotConfig.showControls !== false) {
            const prevBtn = document.createElement('button');
            prevBtn.type = 'button';
            prevBtn.className = 'wb-ad-nav-btn wb-ad-nav-prev';
            prevBtn.setAttribute('aria-label', '上一条广告');
            prevBtn.textContent = '‹';
            prevBtn.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); goTo(currentIndex - 1); });

            const nextBtn = document.createElement('button');
            nextBtn.type = 'button';
            nextBtn.className = 'wb-ad-nav-btn wb-ad-nav-next';
            nextBtn.setAttribute('aria-label', '下一条广告');
            nextBtn.textContent = '›';
            nextBtn.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); goTo(currentIndex + 1); });

            carousel.appendChild(prevBtn);
            carousel.appendChild(nextBtn);
        }

        if (slides.length > 1 && slotConfig.showIndicators !== false) {
            const dotsWrap = document.createElement('div');
            dotsWrap.className = 'wb-ad-dots';
            slides.forEach((_, idx) => {
                const dot = document.createElement('button');
                dot.type = 'button';
                dot.className = 'wb-ad-dot' + (idx === currentIndex ? ' is-active' : '');
                dot.setAttribute('aria-label', '切换到第 ' + (idx + 1) + ' 条广告');
                dot.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); goTo(idx); });
                dotsWrap.appendChild(dot);
                dots.push(dot);
            });
            carousel.appendChild(dotsWrap);
        }

        if (slides.length > 1) {
            let paused = false;
            carousel.addEventListener('mouseenter', () => { paused = true; });
            carousel.addEventListener('mouseleave', () => { paused = false; });
            carousel.addEventListener('focusin', () => { paused = true; });
            carousel.addEventListener('focusout', () => { paused = false; });

            let touchStartX = null;
            carousel.addEventListener('touchstart', e => {
                if (e.touches && e.touches.length === 1) touchStartX = e.touches[0].clientX;
            }, { passive: true });
            carousel.addEventListener('touchend', e => {
                if (touchStartX === null || !e.changedTouches || !e.changedTouches.length) return;
                const dx = e.changedTouches[0].clientX - touchStartX;
                touchStartX = null;
                if (Math.abs(dx) > 40) goTo(dx < 0 ? currentIndex + 1 : currentIndex - 1);
            }, { passive: true });

            const intervalMs = Math.max(1500, Math.min(60000, Number(slotConfig.autoplayIntervalMs) || 5000));
            const timerId = setInterval(() => {
                if (!paused && carousel.isConnected && !document.hidden) {
                    goTo(currentIndex + 1);
                }
            }, intervalMs);
            carouselTimers.push(timerId);
        }

        wrap.appendChild(carousel);
        host.appendChild(wrap);
    }

    function renderFloatingCorner(slotConfig) {
        const existing = document.getElementById('wb-ad-floating-corner');
        if (existing) existing.remove();
        if (!slotConfig || !Array.isArray(slotConfig.ads) || slotConfig.ads.length === 0) return;
        try {
            if (sessionStorage.getItem('wb_ad_floating_dismissed') === '1') return;
        } catch (_) {}

        const device = ['all', 'mobile', 'desktop'].includes(slotConfig.device) ? slotConfig.device : 'desktop';
        const container = document.createElement('div');
        container.id = 'wb-ad-floating-corner';
        container.className = 'wb-ad-floating wb-ad-' + device;

        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'wb-ad-floating-close';
        closeBtn.setAttribute('aria-label', '关闭推广');
        closeBtn.textContent = '×';
        closeBtn.addEventListener('click', () => {
            container.remove();
            try { sessionStorage.setItem('wb_ad_floating_dismissed', '1'); } catch (_) {}
        });

        container.appendChild(closeBtn);
        renderSiteSlot(container, slotConfig, 0);
        document.body.appendChild(container);
    }

    function loadAdSenseScript(client) {
        if (scriptPromise) return scriptPromise;
        scriptPromise = new Promise((resolve, reject) => {
            let script = document.querySelector('script[src*="pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"]');
            if (script) { resolve(); return; }
            script = document.createElement('script');
            script.async = true;
            script.crossOrigin = 'anonymous';
            script.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=' + encodeURIComponent(client);
            script.onload = resolve;
            script.onerror = () => { script.remove(); scriptPromise = undefined; reject(new Error('AdSense unavailable')); };
            document.head.appendChild(script);
        });
        return scriptPromise;
    }

    async function renderAdSenseUnit(container, config) {
        if (container.dataset.wbAdStarted || !container.isConnected || container.offsetWidth === 0) return;
        container.dataset.wbAdStarted = 'true';
        try {
            await loadAdSenseScript(config.clientId);
            if (!container.isConnected) {
                delete container.dataset.wbAdStarted;
                return;
            }
            const ad = container.querySelector('ins');
            if (ad && !ad.hasAttribute('data-adsbygoogle-status')) {
                (window.adsbygoogle = window.adsbygoogle || []).push({});
            }
        } catch (_) {
            container.hidden = true;
        }
    }

    function initAdSense(source, token) {
        let config;
        let blocks;
        try {
            config = JSON.parse(source.dataset.wbAdsConfig || '{}');
            blocks = typeof config.blocks === 'string' ? JSON.parse(config.blocks || '[]') : (config.blocks || []);
        } catch (_) {
            return [];
        }
        if (config.enabled !== true || !/^ca-pub-\d{16}$/.test(config.clientId || '')) return [];
        if (!Array.isArray(blocks)) return [];

        if (config.autoAds === true) {
            const start = () => { if (token === generation) loadAdSenseScript(config.clientId).catch(() => {}); };
            if (config.lazyLoad !== false && 'requestIdleCallback' in window) window.requestIdleCallback(start, { timeout: 2000 });
            else setTimeout(start, config.lazyLoad === false ? 0 : 1000);
        }
        if (config.lazyLoad !== false && 'IntersectionObserver' in window) {
            observer = new IntersectionObserver(entries => entries.forEach(entry => {
                if (entry.isIntersecting && entry.target.offsetWidth > 0) {
                    observer.unobserve(entry.target);
                    renderAdSenseUnit(entry.target, config);
                }
            }), { rootMargin: number(config.rootMargin, 300, 2000) + 'px' });
        }
        if (config.collapseUnfilled !== false) {
            fillObserver = new MutationObserver(records => records.forEach(({ target }) => {
                if (target.getAttribute('data-ad-status') === 'unfilled' && target.parentElement) {
                    target.parentElement.hidden = true;
                }
            }));
        }

        return { config, blocks };
    }

    function mountAdSenseBlocks(adsenseState) {
        if (!adsenseState || !adsenseState.config || !Array.isArray(adsenseState.blocks)) return;
        const { config, blocks } = adsenseState;

        document.querySelectorAll('[data-wb-ad-placement]').forEach(host => {
            if (host.querySelector('.wb-ad-block')) return;
            const hostPlacement = host.dataset.wbAdPlacement;
            const hostAlias = host.dataset.wbAdAlias || '';
            blocks.slice(0, 20).forEach(block => {
                if (!block || block.enabled === false) return;
                const blockPlacement = block.placement === 'sidebar' ? 'sidebar_top' : block.placement;
                if (blockPlacement !== hostPlacement && block.placement !== hostAlias) return;
                if (!/^\d{1,20}$/.test(String(block.slot || ''))) return;
                if (!['auto', 'rectangle', 'horizontal', 'vertical', 'fluid', 'fixed'].includes(block.format || 'auto')) return;
                if (!['all', 'mobile', 'desktop'].includes(block.device || 'all')) return;

                const wrapper = document.createElement('div');
                wrapper.className = 'wb-ad-block wb-ad-' + (block.device || 'all');
                wrapper.style.minHeight = number(block.minHeight, 100, 1200) + 'px';
                wrapper.setAttribute('aria-label', '广告');

                const ad = document.createElement('ins');
                ad.className = 'adsbygoogle';
                ad.style.display = 'block';
                ad.dataset.adClient = config.clientId;
                ad.dataset.adSlot = String(block.slot);
                if (block.format === 'fixed') {
                    const width = number(block.width, 300, 1200);
                    const height = number(block.height, 250, 1200);
                    if (!width || !height) return;
                    ad.style.width = width + 'px';
                    ad.style.height = height + 'px';
                    wrapper.style.overflowX = 'auto';
                } else {
                    ad.dataset.adFormat = block.format || 'auto';
                    ad.dataset.fullWidthResponsive = String(block.responsive !== false);
                }
                if (block.format === 'fluid') {
                    if (typeof block.layout === 'string') ad.dataset.adLayout = block.layout;
                    if (typeof block.layoutKey === 'string') ad.dataset.adLayoutKey = block.layoutKey;
                }
                wrapper.appendChild(ad);
                host.appendChild(wrapper);
                if (fillObserver) fillObserver.observe(ad, { attributes: true, attributeFilter: ['data-ad-status'] });
            });
        });

        document.querySelectorAll('.wb-ad-block').forEach(wrapper => {
            if (wrapper.dataset.wbAdStarted) return;
            if (observer) observer.observe(wrapper);
            else renderAdSenseUnit(wrapper, config);
        });
    }

    function cleanup() {
        clearTimers();
        if (observer) observer.disconnect();
        if (fillObserver) fillObserver.disconnect();
    }

    function init() {
        const token = ++generation;
        cleanup();

        const source = document.querySelector('[data-wb-ads-config], [data-wb-site-ads]');
        if (!source) return;

        let sitePlacements = {};
        try {
            const parsed = JSON.parse(source.dataset.wbSiteAds || '{}');
            if (parsed && typeof parsed.placements === 'object' && parsed.placements !== null) {
                sitePlacements = parsed.placements;
            }
        } catch (_) {
            sitePlacements = {};
        }

        const adsenseState = initAdSense(source, token);
        ensureDynamicPlacements(sitePlacements, adsenseState ? adsenseState.blocks : []);

        // Render site custom ads & carousels
        document.querySelectorAll('[data-wb-ad-placement]').forEach(host => {
            if (host.querySelector('[data-wb-site-ad-rendered="true"]')) return;
            const slotKey = host.dataset.wbAdPlacement;
            const slotConfig = sitePlacements[slotKey];
            if (!slotConfig) return;
            const offset = Number(host.dataset.wbAdInfeedIndex || 0);
            renderSiteSlot(host, slotConfig, offset);
        });

        if (sitePlacements.floating_corner) {
            renderFloatingCorner(sitePlacements.floating_corner);
        }

        mountAdSenseBlocks(adsenseState);
    }

    WindBlogLifecycle.register('ads', {
        mount: init,
        unmount: cleanup
    });
})();
