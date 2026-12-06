(function () {
    'use strict';

    function toHttpUrl(value) {
        try {
            const parsed = new URL(String(value || ''), window.location.href);
            return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : '';
        } catch (_) {
            return '';
        }
    }

    function initFaviconFallbacks(root) {
        const imgs = root.querySelectorAll('img[data-nav-favicon="true"]');
        imgs.forEach((img) => {
            if (img.dataset.fallbackBound === 'true') return;
            img.dataset.fallbackBound = 'true';
            const showFallback = () => {
                img.classList.add('hidden');
                const monogram = img.parentElement && img.parentElement.querySelector('[data-nav-monogram="true"]');
                if (monogram) {
                    monogram.classList.remove('hidden');
                    monogram.classList.add('flex');
                }
            };
            img.addEventListener('error', showFallback);
            if (img.complete && img.naturalWidth === 0) {
                showFallback();
            }
        });
    }

    function initModalCards(root) {
        const cards = root.querySelectorAll('a[data-nav-card="true"]');
        cards.forEach((card) => {
            if (card.dataset.navModalBound === 'true') return;
            card.dataset.navModalBound = 'true';
            const redirectType = parseInt(card.dataset.navRedirectType || '1', 10);
            if (redirectType !== 3) return;

            card.addEventListener('click', (event) => {
                event.preventDefault();
                if (typeof window.showModal !== 'function') {
                    const safeUrl = toHttpUrl(card.dataset.navUrl);
                    if (safeUrl) window.open(safeUrl, '_blank', 'noopener,noreferrer');
                    return;
                }
                const name = card.dataset.navName || '';
                const url = card.dataset.navUrl || '';
                const icon = card.dataset.navIcon || '';
                const description = card.dataset.navDescription || '';

                window.showModal({
                    title: name || '链接详情',
                    renderContent: (container) => {
                        const wrapper = document.createElement('div');
                        wrapper.className = 'text-center py-4';
                        const safeIconUrl = toHttpUrl(icon);
                        if (safeIconUrl) {
                            const image = document.createElement('img');
                            image.src = safeIconUrl;
                            image.alt = name;
                            image.className = 'w-14 h-14 rounded-xl border border-border mx-auto mb-3 object-contain p-1 bg-input-bg';
                            wrapper.appendChild(image);
                        }
                        const heading = document.createElement('h3');
                        heading.className = 'text-lg font-bold text-main mb-1';
                        heading.textContent = name;
                        wrapper.appendChild(heading);

                        const urlText = document.createElement('p');
                        urlText.className = 'text-xs font-mono text-accent mb-4 break-all';
                        urlText.textContent = url;
                        wrapper.appendChild(urlText);

                        const descBox = document.createElement('div');
                        descBox.className = 'p-4 bg-white/5 rounded-lg border border-border text-left text-sm text-body leading-relaxed mb-5';
                        descBox.textContent = description || '';
                        wrapper.appendChild(descBox);

                        const safeUrl = toHttpUrl(url);
                        const visit = document.createElement('a');
                        visit.href = safeUrl || '#';
                        visit.target = '_blank';
                        visit.rel = 'noopener noreferrer';
                        visit.className = 'btn-action-primary px-8 py-2.5 inline-flex items-center gap-2';
                        visit.textContent = '立即访问';
                        if (!safeUrl) {
                            visit.setAttribute('aria-disabled', 'true');
                            visit.classList.add('pointer-events-none', 'opacity-50');
                        }
                        wrapper.appendChild(visit);
                        container.appendChild(wrapper);
                    },
                    showCancel: true
                });
            });
        });
    }

    function initNavPage() {
        const app = document.getElementById('toolNavApp');
        if (!app) return;

        initFaviconFallbacks(app);
        initModalCards(app);

        const searchInput = document.getElementById('toolNavSearchInput');
        const clearBtn = document.getElementById('toolNavSearchClear');
        const pillsContainer = document.getElementById('toolNavCategoryPills');
        const sections = Array.from(app.querySelectorAll('.nav-group-section'));
        const emptyState = document.getElementById('toolNavEmptySearch');
        const visibleCountEl = document.getElementById('toolNavVisibleCount');

        let activeGroup = 'ALL';

        function applyFilters() {
            const keyword = (searchInput ? searchInput.value : '').trim().toLowerCase();
            if (clearBtn) {
                clearBtn.classList.toggle('hidden', keyword.length === 0);
            }

            let totalVisible = 0;
            sections.forEach((section) => {
                const groupKey = section.dataset.navGroup || '';
                const groupMatches = activeGroup === 'ALL' || activeGroup === groupKey;
                const cards = Array.from(section.querySelectorAll('a[data-nav-card="true"]'));
                let sectionVisible = 0;

                cards.forEach((card) => {
                    const haystack = (card.dataset.navSearch || '').toLowerCase();
                    const matches = groupMatches && (!keyword || haystack.includes(keyword));
                    card.classList.toggle('hidden', !matches);
                    if (matches) {
                        sectionVisible++;
                    }
                });

                section.classList.toggle('hidden', sectionVisible === 0);
                const countBadge = section.querySelector('.nav-group-count');
                if (countBadge) {
                    countBadge.textContent = String(sectionVisible);
                }
                totalVisible += sectionVisible;
            });

            if (visibleCountEl) {
                visibleCountEl.textContent = String(totalVisible);
            }
            if (emptyState) {
                emptyState.classList.toggle('hidden', totalVisible > 0);
            }
        }

        if (searchInput && searchInput.dataset.bound !== 'true') {
            searchInput.dataset.bound = 'true';
            searchInput.addEventListener('input', applyFilters);
        }

        if (clearBtn && clearBtn.dataset.bound !== 'true') {
            clearBtn.dataset.bound = 'true';
            clearBtn.addEventListener('click', () => {
                if (searchInput) {
                    searchInput.value = '';
                    searchInput.focus();
                }
                applyFilters();
            });
        }

        if (pillsContainer && pillsContainer.dataset.bound !== 'true') {
            pillsContainer.dataset.bound = 'true';
            const pills = Array.from(pillsContainer.querySelectorAll('.nav-category-pill'));
            pills.forEach((pill) => {
                pill.addEventListener('click', () => {
                    activeGroup = pill.dataset.navFilter || 'ALL';
                    pills.forEach((btn) => {
                        const isActive = btn === pill;
                        btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
                        btn.classList.toggle('bg-accent', isActive);
                        btn.classList.toggle('text-[var(--accent-foreground)]', isActive);
                        btn.classList.toggle('font-bold', isActive);
                        btn.classList.toggle('border-accent', isActive);

                        btn.classList.toggle('bg-card', !isActive);
                        btn.classList.toggle('text-body', !isActive);
                        btn.classList.toggle('border-border', !isActive);
                    });
                    applyFilters();
                });
            });
        }
    }

    if (window.WindBlogLifecycle && typeof window.WindBlogLifecycle.register === 'function') {
        window.WindBlogLifecycle.register('nav-page', {
            mount: initNavPage
        });
    } else if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initNavPage);
    } else {
        initNavPage();
    }
})();
