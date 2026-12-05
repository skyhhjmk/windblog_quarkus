/**
 * WindBlog Premium Post Logic
 * Handles content unlocking, block updates, and purchase status.
 */

(function () {
    // Global variables (must be initialized before WindBlogLifecycle.register invokes mount)
    let config = {
        postRef: '',
        postPrice: 0,
        hasPurchased: false,
        authenticated: false
    };
    let buyButtonListenerBound = false;
    let repostButtonListenerBound = false;
    let repostCopyButtonListenerBound = false;
    let passwordFormListenerBound = false;
    // Block-manager state obeys the same rule as `config`: this script is loaded
    // on demand, and the lifecycle invokes mount() from inside register() when it
    // arrives after the initial mount — i.e. before any `let` further down this
    // file has been evaluated. Declaring these below the block-manager functions
    // used to throw "Cannot access 'blockPrefs' before initialization", which
    // aborted initBlockManager() before it bound a single control.
    const expandedBlockIds = new Set();
    // One preference dimension, not two. The old sidebar had a separate
    // "信息级别" list (data-name) and a "内容分组" list (data-group), with the
    // levels cascading into each other — but both answered the same question:
    // which part of the article does this block belong to. They are merged into
    // a single block *type*, which the right-hand rail both displays (one
    // coloured segment per block) and controls (clicking a segment toggles
    // every block of that type).
    let blockPrefs = {
        mode: 'hidden', // 'hidden', 'card', 'line'
        disabledTypes: {}
    };
    // Rail runtime state. Declared here with the other globals for the same TDZ
    // reason as `blockPrefs`: post-premium.js is loaded on demand, and the
    // lifecycle can invoke mount() from inside register() — i.e. before any
    // `let` further down this file has been evaluated.
    let railBlocks = [];
    let railSegments = [];
    let railObserver = null;
    let railScrollBound = false;
    let railResizeBound = false;
    let railRafPending = false;
    let railLayoutPending = false;

    // Type colour: data-name wins, data-group is the fallback, and an unusual
    // name hashes into a stable palette so two blocks of one type never get
    // different colours. The rail, the sidebar outline badges and the collapsed
    // placeholders all read this same pair of maps.
    const TYPE_COLORS = {
        'quick': '#22c55e',
        'basic': '#3b82f6',
        'detailed': '#a855f7'
    };
    const TYPE_LABELS = {
        'quick': '快速',
        'basic': '基本',
        'detailed': '详细'
    };
    const FALLBACK_PALETTE = [
        '#f59e0b', '#06b6d4', '#ec4899', '#10b981',
        '#f43f5e', '#8b5cf6', '#0ea5e9', '#eab308'
    ];
    const NEUTRAL_COLOR = '#94a3b8';
    // The three modes only differ in what happens to a block the level/group
    // filter has collapsed, so on their own they look inert: picking one changes
    // nothing on the page until something is actually collapsed. This line is
    // the button's real feedback — it states what the current mode does and how
    // many blocks it is currently acting on.
    const MODE_HINTS = {
        'hidden': '完全隐藏：被过滤的区块内容不可见，正文保持紧凑，刻度落在相邻色段之间的空隙里',
        'card': '占位卡片：被过滤的位置显示一张可点击展开的卡片',
        'line': '占位虚线：被过滤的位置显示一行虚线提示，更省纵向空间'
    };

    WindBlogLifecycle.register('post-premium', {
        mount: initPostPremium,
        unmount: teardownPostPremium
    });

    function initPostPremium() {
        initPasswordForms();
        const container = document.getElementById('post-content-section');
        if (!container) return;

        // Initialize config from data attributes
        config.postRef = container.dataset.postRef || '';
        config.postPrice = parseFloat(container.dataset.postPrice) || 0;
        config.hasPurchased = container.dataset.hasPurchased === 'true';
        config.authenticated = container.dataset.authenticated === 'true';

        initBuyButtons();
        initRepostLicenseButton();
        initCopyRepostAttributionButton();
        checkAuthorization();
        initBlockManager();
    }

    function initPasswordForms() {
        if (passwordFormListenerBound) {
            return;
        }
        passwordFormListenerBound = true;
        document.addEventListener('submit', async function (event) {
            const form = event.target.closest('form[data-password-unlock-form="true"]');
            if (!form) {
                return;
            }
            event.preventDefault();
            const submitButton = form.querySelector('button[type="submit"]');
            if (window.setLoading && submitButton) {
                window.setLoading(submitButton, true, {text: '验证中...'});
            }
            try {
                const response = await fetch(form.action, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded',
                        'X-XSRF-TOKEN': getCsrfToken()
                    },
                    body: new URLSearchParams(new FormData(form)),
                    credentials: 'same-origin'
                });
                if (response.ok && response.url) {
                    window.location.assign(response.url);
                    return;
                }
                await window.alert('密码错误或请求已失效');
            } catch (error) {
                await window.alert('验证失败，请稍后重试');
            } finally {
                if (window.setLoading && submitButton) {
                    window.setLoading(submitButton, false, {text: window.wbT('js.unlock_content', '解锁内容')});
                }
            }
        });
    }

    // Initialize purchase button event listeners (using delegation)
    function initBuyButtons() {
        if (buyButtonListenerBound) {
            return;
        }
        buyButtonListenerBound = true;
        document.addEventListener('click', async function (e) {
            const target = e.target.closest('.buy-post-btn');
            if (target) {
                e.preventDefault();
                if (target.dataset.loginRequired === 'true' && !config.authenticated) {
                    window.location.href = '/user/login?redirect='
                        + encodeURIComponent(window.location.pathname);
                    return;
                }
                const postRef = target.dataset.postRef || config.postRef;
                const pPrice = target.dataset.price || config.postPrice;
                const bId = target.dataset.blockId;

                await buyCurrentPost(postRef, pPrice, target, bId, target.dataset.loginRequired === 'true');
            }
        });
    }

    function initRepostLicenseButton() {
        if (repostButtonListenerBound) {
            return;
        }
        repostButtonListenerBound = true;

        document.addEventListener('click', async function (event) {
            const button = event.target.closest('#request-repost-license-button, #optional-repost-registration-button');
            if (!button) {
                return;
            }

            event.preventDefault();

            const optionalRegistration = button.id === 'optional-repost-registration-button';
            if (optionalRegistration) {
                const confirmed = await window.confirm(window.wbT(
                    'js.repost_optional_confirm',
                    '这是自愿登记，不是转载前置条件。是否生成可选的授权码和追踪短链？'));
                if (!confirmed) {
                    return;
                }
            }

            const targetUrl = await window.prompt(
                window.wbT('js.repost_target_prompt', '请输入转载页面 URL'), 'https://');
            if (!targetUrl) {
                return;
            }

            if (window.setLoading) {
                window.setLoading(button, true, {
                    text: optionalRegistration
                        ? window.wbT('js.repost_registering', '登记中')
                        : window.wbT('js.repost_requesting', '申请中')
                });
            }

            try {
                const response = await fetch('/api/user/repost/licenses', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Accept': 'application/json',
                        'X-XSRF-TOKEN': getCsrfToken()
                    },
                    credentials: 'same-origin',
                    body: JSON.stringify({
                        postSlug: button.dataset.postRef,
                        targetUrl: targetUrl,
                        language: document.documentElement.lang || ''
                    })
                });
                if (response.status === 401) {
                    const currentPath = window.location.pathname + window.location.search;
                    window.location.href = '/user/login?redirect=' + encodeURIComponent(currentPath);
                    return;
                }
                const responseText = await response.text();
                let result = {};
                try {
                    result = responseText ? JSON.parse(responseText) : {};
                } catch (parseError) {
                    result = {};
                }
                if (!response.ok || !result.success) {
                    const message = result.message || (optionalRegistration
                        ? window.wbT('js.repost_register_failed', '登记失败')
                        : window.wbT('js.repost_apply_failed', '申请失败'));
                    await window.alert(message);
                    return;
                }

                await window.showModal({
                    title: optionalRegistration
                        ? window.wbT('js.repost_title_optional_generated', '自愿登记已生成')
                        : window.wbT('js.repost_title_generated', '转载授权已生成'),
                    message: result.data.copy.markdown,
                    showCancel: false
                });
            } catch (error) {
                await window.alert(optionalRegistration
                    ? window.wbT('js.repost_register_failed', '登记失败，请稍后重试')
                    : window.wbT('js.repost_apply_failed', '申请失败，请稍后重试'));
            } finally {
                if (window.setLoading) {
                    window.setLoading(button, false, {
                        text: optionalRegistration
                            ? window.wbT('js.repost_register_button', '自愿登记转载')
                            : window.wbT('js.repost_request_button', '我要转载')
                    });
                }
                button.disabled = false;
                button.classList.remove('btn-loading');
                const spinner = button.querySelector('.spinner');
                if (spinner) spinner.classList.add('hidden');
            }
        });
    }

    function initCopyRepostAttributionButton() {
        if (repostCopyButtonListenerBound) {
            return;
        }
        repostCopyButtonListenerBound = true;

        document.addEventListener('click', async function (event) {
            const button = event.target.closest('#copy-repost-attribution-button');
            if (!button) {
                return;
            }
            event.preventDefault();

            const template = document.getElementById('repost-copy-template');
            const copyText = template && template.content
                ? template.content.textContent.trim()
                : '';
            if (!copyText) {
                await window.alert(window.wbT(
                    'js.repost_copy_unavailable', '转载说明暂不可用，请刷新页面后重试'));
                return;
            }

            if (window.setLoading) {
                window.setLoading(button, true, {
                    text: window.wbT('js.repost_copying', '复制中')
                });
            }
            try {
                await copyRepostText(copyText);
                window.showToast(window.wbT('js.repost_copied', '转载说明已复制'), 'success');
            } catch (error) {
                await window.alert(window.wbT(
                    'js.repost_copy_failed', '复制失败，请手动复制页面中的转载信息'));
            } finally {
                if (window.setLoading) {
                    window.setLoading(button, false, {
                        text: window.wbT('js.repost_copy_button', '复制转载说明')
                    });
                }
            }
        });
    }

    async function copyRepostText(text) {
        if (navigator.clipboard && window.isSecureContext) {
            try {
                await navigator.clipboard.writeText(text);
                return;
            } catch (error) {
                // Fall back to the legacy textarea path when clipboard permission is unavailable.
            }
        }
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        const copied = document.execCommand('copy');
        textarea.remove();
        if (!copied) {
            throw new Error('clipboard copy failed');
        }
    }

    // Check authorization status and load content if needed
    function checkAuthorization() {
        const hasButtons = document.querySelectorAll('.buy-post-btn').length > 0;

        if (hasButtons || config.postPrice > 0) {
            // The auth cookie is HttpOnly; the protected endpoint is the authority for the current user.
            loadFullPostContent();
        } else {
            // Free posts without protected blocks do not need a user-specific request.
            const hasLocalRecord = localStorage.getItem('purchased_' + config.postRef);
            if (hasLocalRecord) {
                loadFullPostContent();
            }
        }
    }

    // Purchase article or block
    async function buyCurrentPost(postRef, price, button, blockId, loginOnly) {
        if (loginOnly) {
            await loadFullPostContent(blockId);
            return;
        }
        const confirmMsg = blockId
            ? window.wbT('js.unlock_confirm', '确认解锁该内容区块吗？')
            : window.wbTf('js.unlock_purchase_price', price, '确认使用 {0} 积分购买并解锁这篇文章吗？');
        const confirmed = await window.confirm(confirmMsg);
        if (!confirmed) return;

        if (window.setLoading && button) {
            window.setLoading(button, true, {text: window.wbT('js.unlocking', '正在解锁...')});
        }

        try {
            let url = '/api/user/post/buy/' + encodeURIComponent(postRef) + '?price=' + price;
            if (blockId) url += '&blockId=' + encodeURIComponent(blockId);

            const response = await fetch(url, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Cache-Control': 'no-cache',
                    'X-XSRF-TOKEN': getCsrfToken()
                },
                credentials: 'same-origin'
            });

            const result = await response.json();
            if (result.success) {
                window.showToast(window.wbT('js.unlock_success', '解锁成功！'), 'success');
                // Success: load content after a short delay
                setTimeout(() => loadFullPostContent(blockId), 500);
            } else {
                handlePurchaseError(result);
            }
        } catch (e) {
            console.error('购买失败:', e);
            window.showToast('解锁请求失败，网络连接异常', 'error', 8000, 'WB-UI-PREMIUM-NETWORK-001');
        } finally {
            if (window.setLoading && button) {
                window.setLoading(button, false);
            }
        }
    }

    function handlePurchaseError(result) {
        if (result.message && (result.message.includes('未登录') || result.message.includes('必须登录'))) {
            window.showToast('请先登录', 'error', 8000, 'WB-UI-PREMIUM-AUTH-001');
            setTimeout(() => {
                window.location.href = '/user/login?redirect=' + encodeURIComponent(window.location.pathname);
            }, 1000);
        } else {
            window.showToast(result.message || '购买失败', 'error', 8000,
                result.errorCode || 'WB-UI-PREMIUM-PURCHASE-001');
        }
    }

    // Load full or partial content
    async function loadFullPostContent(unlockedBlockId) {
        try {
            const response = await fetch('/api/user/post/blocks/' + encodeURIComponent(config.postRef), {
                method: 'GET',
                headers: {
                    'Cache-Control': 'no-cache, no-store, must-revalidate',
                    'Pragma': 'no-cache',
                    'Expires': '0',
                    'X-XSRF-TOKEN': getCsrfToken()
                },
                credentials: 'same-origin'
            });

            if (response.status === 403 || response.status === 401) return;

            const result = await response.json();
            if (result.success && result.data) {
                const contentData = result.data;
                updateUnlockedBlocks(contentData);

                // FIXED BUG: isFullUnlock should ONLY depend on server-side hasPurchased status
                const isFullUnlock = contentData.hasPurchased;
                updatePurchaseStatus(isFullUnlock);
            }
        } catch (e) {
            console.error('加载内容失败:', e);
        }
    }

    // Update unlocked blocks in the DOM
    function updateUnlockedBlocks(contentData) {
        const renderType = contentData.renderType || 'MARKDOWN';
        const blocks = contentData.blocks || {};

        document.querySelectorAll('.buy-post-btn').forEach(btn => {
            const blockId = btn.dataset.blockId;
            if (blockId && blocks[blockId]) {
                const blockContent = blocks[blockId];
                const card = btn.closest('.buy-post-placeholder') || btn.closest('.md-region-premium-card');

                if (card) {
                    if (renderType === 'VDITOR' && typeof Vditor !== 'undefined') {
                        const tempDiv = document.createElement('div');
                        Vditor.preview(tempDiv, blockContent, {
                            mode: 'light',
                            hljs: {style: 'github'}
                        }).then(() => {
                            card.outerHTML = tempDiv.innerHTML;
                        });
                    } else {
                        card.outerHTML = blockContent;
                    }
                    return;
                }
            }

            // Restore loading state if not replaced
            if (window.setLoading) {
                window.setLoading(btn, false);
            }
        });

        syncSidebarAttachments(contentData);
    }

    // Unlock the matching right-sidebar rows in place after a block purchase or
    // a full-article purchase, using the download link from the rendered block.
    function syncSidebarAttachments(contentData) {
        const blocks = contentData.blocks || {};
        document.querySelectorAll('[data-attachment-block-id]').forEach(function (row) {
            const blockId = row.getAttribute('data-attachment-block-id');
            if (!blockId || !blocks[blockId] || row.getAttribute('data-attachment-unlocked') === 'true') {
                return;
            }

            let href = '';
            try {
                const holder = document.createElement('div');
                holder.innerHTML = blocks[blockId];
                const anchor = holder.querySelector('a[href]');
                href = anchor ? anchor.getAttribute('href') : '';
            } catch (error) {
                console.error('解析附件链接失败:', error);
            }

            row.setAttribute('data-attachment-unlocked', 'true');
            const status = row.querySelector('[data-attachment-status]');
            if (status) {
                status.className = 'text-green-500 font-bold';
                status.textContent = window.wbT('js.attachments_unlocked', '已解锁');
            }
            const action = row.querySelector('[data-attachment-action]');
            if (action && href && /^(https?:\/\/|\/)/i.test(href)) {
                const link = document.createElement('a');
                link.href = href;
                link.setAttribute('download', '');
                link.className = 'flex items-center justify-center w-full py-2 bg-accent/10 border border-accent/30 rounded-lg text-xs font-bold text-accent hover:bg-accent/20 transition-all';
                link.textContent = window.wbT('js.download_attachment', '下载附件');
                action.replaceChildren(link);
            }
        });
    }

    // Update global purchase status
    function updatePurchaseStatus(hasPurchasedFull) {
        if (!hasPurchasedFull) return;

        // Update meta indicators
        document.querySelectorAll('[data-purchase-status="true"]').forEach(el => {
            el.innerHTML = '<span class="w-2 h-2 rounded-full bg-green-500"></span> 已解锁';
        });

        // Update every sidebar badge; the hidden PJAX template duplicates the
        // visible sidebar, so querySelector would update only one copy.
        document.querySelectorAll('.sidebar-status-badge').forEach(function (badge) {
            badge.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" class="w-4 h-4 text-green-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3">' +
                '<path d="M20 6L9 17l-5-5"></path></svg>' +
                '<span class="text-green-500 font-bold">已解锁全文</span>';
        });

        // Remove all unlock buttons as everything is unlocked
        document.querySelectorAll('.buy-post-btn').forEach(btn => btn.remove());

        // Persist locally for better UX on refresh (optional but recommended)
        localStorage.setItem('purchased_' + config.postRef, 'true');
    }

    // Helpers
    function getCsrfToken() {
        const meta = document.querySelector('meta[name="csrf-token"]');
        return (meta && meta.getAttribute('content')) || getCookie('XSRF-TOKEN');
    }

    function getCookie(name) {
        const value = "; " + document.cookie;
        const parts = value.split("; " + name + "=");
        if (parts.length === 2) return parts.pop().split(';').shift();
        return null;
    }

    // --- Block Manager & Preference Controls ---
    // State (`expandedBlockIds`, `blockPrefs`) is declared with the other globals
    // at the top of this IIFE — see the note there.

    function initBlockManager() {
        // Only blocks the author declared are filterable: MdProtocolNodeRenderer
        // emits `custom-block` + data-name for those, and nothing else. Tagging
        // every top-level child here (the old behaviour) turned the article body
        // itself into a "basic" block, so the panel showed on every post, offered
        // exactly one type, and could blank the whole article.
        const section = document.getElementById('post-content-section');
        if (!section) return;

        Array.from(section.querySelectorAll('.custom-block')).forEach((child, index) => {
            if (!child.dataset.blockId) {
                child.dataset.blockId = 'block-' + index;
            }
        });

        const blocks = Array.from(section.querySelectorAll('.custom-block'));
        const widget = document.getElementById('block-manager-widget');
        if (blocks.length === 0) {
            if (widget) widget.classList.add('hidden');
            return;
        }

        loadBlockPrefs();
        railBlocks = blocks;

        // The sidebar widget is optional — the rail is the filter now, and it
        // works whether or not the visitor placed the widget.
        if (widget) {
            widget.classList.remove('hidden');
            renderBlockControls(blocks);
        }

        renderBlockRail(blocks);
        applyBlockVisibility();
        startRailTracking(blocks);
    }

    // Older sessions stored separate enabledLevels / enabledGroups maps. Only
    // `mode` survives the merge: the two lists are one dimension now, and a
    // type is enabled unless explicitly disabled.
    function loadBlockPrefs() {
        const stored = localStorage.getItem('windblog_block_prefs');
        let parsed = null;
        if (stored) {
            try {
                parsed = JSON.parse(stored);
            } catch (e) {
                console.error('解析偏好失败:', e);
            }
        }
        blockPrefs = {
            mode: (parsed && typeof parsed.mode === 'string') ? parsed.mode : 'hidden',
            disabledTypes: (parsed && parsed.disabledTypes && typeof parsed.disabledTypes === 'object')
                ? parsed.disabledTypes
                : {}
        };
    }

    function saveBlockPrefs() {
        localStorage.setItem('windblog_block_prefs', JSON.stringify(blockPrefs));
    }

    function isTypeEnabled(type) {
        return blockPrefs.disabledTypes[type] !== true;
    }

    // The rail band is the filter: one click flips the whole type, so the sidebar
    // no longer needs a checkbox per level/group. Clicking also takes back any
    // block the visitor had opened by hand first — otherwise, with the type still
    // filtered out, that block would look immune to the switch.
    function toggleType(type) {
        if (!type) return;
        const hadManual = forgetExpanded(type);
        if (!hadManual) {
            if (blockPrefs.disabledTypes[type] === true) {
                delete blockPrefs.disabledTypes[type];
            } else {
                blockPrefs.disabledTypes[type] = true;
            }
        }
        saveBlockPrefs();
        updateSelectAllButton();
        applyBlockVisibility();
    }

    // Returns true when it actually folded a hand-opened block back in.
    function forgetExpanded(type) {
        let removed = false;
        currentBlocks().forEach(block => {
            if (blockType(block) === type) {
                if (expandedBlockIds.delete(blockKey(block))) {
                    removed = true;
                }
            }
        });
        return removed;
    }

    // The sidebar "全选" button spans every type on the page.
    function setAllTypesEnabled(enabled) {
        currentBlocks().forEach(block => {
            const type = blockType(block);
            if (!type) return;
            if (enabled) {
                delete blockPrefs.disabledTypes[type];
            } else {
                blockPrefs.disabledTypes[type] = true;
            }
        });
        // Whichever way it goes, hand-opened blocks fold back in with it.
        expandedBlockIds.clear();
        saveBlockPrefs();
        updateSelectAllButton();
        applyBlockVisibility();
    }

    function updateModeHint() {
        const el = document.getElementById('pref-mode-hint');
        if (!el) return;
        const collapsed = document.querySelectorAll('.custom-block.block-hidden').length;
        const effect = collapsed > 0
            ? '（当前折叠 ' + collapsed + ' 个区块）'
            : '（当前没有区块被折叠，点击右侧标识线上的色段即可切换类型）';
        el.textContent = (MODE_HINTS[blockPrefs.mode] || '') + effect;
    }

    function renderBlockControls(blocks) {
        const modeButtons = {
            'hidden': document.getElementById('pref-mode-hidden'),
            'card': document.getElementById('pref-mode-card'),
            'line': document.getElementById('pref-mode-line')
        };
        
        Object.keys(modeButtons).forEach(m => {
            const btn = modeButtons[m];
            if (btn) {
                // Remove existing listeners by cloning and replacing
                const newBtn = btn.cloneNode(true);
                btn.parentNode.replaceChild(newBtn, btn);
                modeButtons[m] = newBtn;

                newBtn.addEventListener('click', () => {
                    Object.values(modeButtons).forEach(b => { if (b) b.classList.remove('active'); });
                    newBtn.classList.add('active');
                    blockPrefs.mode = m;
                    saveBlockPrefs();
                    applyBlockVisibility();
                });
            }
        });
        
        Object.keys(modeButtons).forEach(m => {
            const btn = modeButtons[m];
            if (btn) {
                if (m === blockPrefs.mode) {
                    btn.classList.add('active');
                } else {
                    btn.classList.remove('active');
                }
            }
        });

        // A single "全选" spans the merged dimension: the per-type switches live
        // on the rail now, so the old level/group checkbox lists are gone.
        const btnAllTypes = document.getElementById('btn-select-all-types');
        if (btnAllTypes) {
            btnAllTypes.onclick = () => {
                const anyOff = currentBlocks().some(b => !isTypeEnabled(blockType(b)));
                setAllTypesEnabled(anyOff);
            };
        }
        updateSelectAllButton();
        updateModeHint();

        renderBlockOutline(blocks);
    }

    function updateSelectAllButton() {
        const btn = document.getElementById('btn-select-all-types');
        if (!btn) return;
        const anyOff = currentBlocks().some(b => !isTypeEnabled(blockType(b)));
        btn.textContent = anyOff ? '全选' : '全不选';
    }

    // A block's type is the merged dimension: the author's data-name (the old
    // "信息级别") wins, data-group ("内容分组") is the fallback.
    function blockType(block) {
        const name = (block.dataset.name || '').trim();
        if (name) return name;
        return (block.dataset.group || '').trim();
    }

    function typeColor(type) {
        if (!type) return NEUTRAL_COLOR;
        if (TYPE_COLORS[type]) return TYPE_COLORS[type];
        let hash = 0;
        for (let i = 0; i < type.length; i++) {
            hash = (hash * 31 + type.charCodeAt(i)) >>> 0;
        }
        return FALLBACK_PALETTE[hash % FALLBACK_PALETTE.length];
    }

    function typeLabel(type) {
        if (!type) return '未分类';
        return TYPE_LABELS[type] || type;
    }

    // --- Right-hand section rail ---
    // One band per custom block, coloured by its type, with the type name repeated
    // to its right. The band is the switch: clicking it toggles the whole type.
    // The rail mirrors the page as it is *now*, so a band whose block has been
    // filtered away turns hollow and shrinks to a tick.

    function currentBlocks() {
        const section = document.getElementById('post-content-section');
        return section ? Array.from(section.querySelectorAll('.custom-block')) : [];
    }

    function blockKey(block) {
        return block.id || block.dataset.blockId || '';
    }

    function renderBlockRail(blocks) {
        const section = document.getElementById('post-content-section');
        if (!section) return;

        let track = document.getElementById('wb-rail-track');
        if (!track) {
            track = document.createElement('div');
            track.id = 'wb-rail-track';
            track.className = 'wb-rail-track';
            const rail = document.createElement('div');
            rail.id = 'wb-block-rail';
            rail.className = 'wb-block-rail';
            track.appendChild(rail);
            section.appendChild(track);
        }
        section.classList.add('has-block-rail');

        const rail = document.getElementById('wb-block-rail');
        rail.replaceChildren();
        railSegments = [];
        railBlocks = blocks;

        blocks.forEach((block, index) => {
            const type = blockType(block);
            const segment = document.createElement('button');
            segment.type = 'button';
            segment.className = 'wb-rail-segment';
            segment.style.setProperty('--wb-rail-color', typeColor(type));
            segment.dataset.type = type;
            segment.dataset.blockId = block.dataset.blockId || ('block-' + index);
            // Used as the hover tooltip on a collapsed band (see theme.css).
            segment.dataset.hint = typeLabel(type) + ' 内容已折叠，点击展开';
            segment.setAttribute('aria-label', typeLabel(type) + '：切换该类型内容的显示');

            const label = document.createElement('span');
            label.className = 'wb-rail-label';
            label.textContent = typeLabel(type);
            segment.appendChild(label);

            segment.addEventListener('click', () => toggleType(type));

            rail.appendChild(segment);
            railSegments.push(segment);
        });

        layoutBlockRail();
        watchRailLayout(section);
    }

    // Places the bands at each block's real offset in the article, so the rail
    // mirrors the post: the faint spine covers every paragraph and a colour band
    // covers exactly the text it belongs to.
    function layoutBlockRail() {
        const section = document.getElementById('post-content-section');
        const rail = document.getElementById('wb-block-rail');
        if (!section || !rail || railSegments.length === 0) return;

        // Re-resolve the blocks on every pass. Locked content is injected by
        // post-premium itself, so the nodes a band was built against can be
        // swapped out; querying fresh each time (and rebuilding when the count
        // changed) is what keeps the rail honest.
        const blocks = currentBlocks();
        if (blocks.length !== railSegments.length) {
            renderBlockRail(blocks);
            return;
        }
        railBlocks = blocks;

        const sectionTop = section.getBoundingClientRect().top;

        // Pass 1 — every band that still has real space on the page takes it:
        // visible blocks measure themselves, and card/line placeholders measure
        // too (they still occupy space). Collapsed blocks with nothing left are
        // left unresolved for pass 2.
        const slots = railSegments.map((segment, index) => {
            const block = blocks[index];
            const rect = block.getBoundingClientRect();
            const collapsed = block.classList.contains('block-hidden');

            if (!collapsed && rect.height > 1) {
                segment.classList.remove('is-hollow');
                return { top: rect.top - sectionTop, height: rect.height };
            }

            segment.classList.add('is-hollow');
            const blockId = segment.dataset.blockId;
            const placeholder = blockId
                ? section.querySelector('[data-rail-block="' + blockId + '"]')
                : null;
            if (placeholder) {
                const pr = placeholder.getBoundingClientRect();
                if (pr.height > 1) {
                    return { top: pr.top - sectionTop, height: pr.height };
                }
            }
            return null;
        });

        // Pass 2 — a collapsed block in plain hidden mode leaves a gap between its
        // neighbours. The tick is centred in that gap and SHRINKS to fit a narrow
        // one, so it never overlaps the bands on either side (a fixed-height tick
        // ran over the next band whenever the gap was smaller than itself, which
        // read as two segments stacked on top of each other).
        const TICK_MIN = 6;
        const TICK_MAX = 20;
        slots.forEach((slot, index) => {
            if (slot) return;
            let prevBottom = 0;
            let hasPrev = false;
            for (let i = index - 1; i >= 0; i--) {
                if (slots[i]) {
                    prevBottom = slots[i].top + slots[i].height;
                    hasPrev = true;
                    break;
                }
            }
            let nextTop = null;
            for (let i = index + 1; i < slots.length; i++) {
                if (slots[i]) {
                    nextTop = slots[i].top;
                    break;
                }
            }

            let height;
            let top;
            if (!hasPrev && nextTop !== null) {
                // Nothing above it: pin the tick just above the next band. Centring
                // it would drop it into the article's opening whitespace, where a
                // reader looking at the first band never sees it — it read as the
                // band having vanished.
                height = TICK_MAX;
                top = Math.max(0, nextTop - height - 6);
            } else if (nextTop === null) {
                height = TICK_MIN;
                top = prevBottom + 4;
            } else {
                const gap = nextTop - prevBottom;
                height = Math.min(TICK_MAX, Math.max(TICK_MIN, gap - 12));
                top = prevBottom + Math.max(2, (gap - height) / 2);
            }
            slots[index] = { top: top, height: height };
        });

        railSegments.forEach((segment, index) => {
            const slot = slots[index];
            segment.style.top = Math.round(slot.top) + 'px';
            segment.style.height = Math.round(slot.height) + 'px';
            // A label needs ~18px to stay legible; below that only the band shows.
            segment.classList.toggle('is-compact', slot.height < 18);
        });
    }

    function startRailTracking(blocks) {
        railBlocks = blocks;
        if (!railScrollBound) {
            railScrollBound = true;
            window.addEventListener('scroll', scheduleRailUpdate, { passive: true });
        }
        if (!railResizeBound) {
            railResizeBound = true;
            window.addEventListener('resize', scheduleRailLayout, { passive: true });
        }
        updateActiveRailSegment();
    }

    // Block heights shift after images/fonts load and after a PJAX swap, so re-map
    // the rail whenever the article body changes size.
    function watchRailLayout(section) {
        if (typeof ResizeObserver === 'undefined') return;
        if (railObserver) railObserver.disconnect();
        railObserver = new ResizeObserver(() => scheduleRailLayout());
        railObserver.observe(section);
    }

    function scheduleRailUpdate() {
        if (railRafPending) return;
        railRafPending = true;
        window.requestAnimationFrame(() => {
            railRafPending = false;
            updateActiveRailSegment();
        });
    }

    function scheduleRailLayout() {
        if (railLayoutPending) return;
        railLayoutPending = true;
        window.requestAnimationFrame(() => {
            railLayoutPending = false;
            layoutBlockRail();
            updateActiveRailSegment();
        });
    }

    // The active band is the last visible block whose top has crossed a line
    // above the viewport centre — the scroll-indicator mental model. Blocks that
    // are filtered away are skipped, and if none has been reached yet nothing is
    // highlighted (rather than always lighting the first band).
    function updateActiveRailSegment() {
        if (railSegments.length === 0) return;

        const reference = window.innerHeight * 0.35;
        let activeIndex = -1;
        railBlocks.forEach((block, index) => {
            if (block.classList.contains('block-hidden')) return;
            if (block.getBoundingClientRect().top <= reference) {
                activeIndex = index;
            }
        });

        railSegments.forEach((segment, index) => {
            segment.classList.toggle('is-active', index === activeIndex);
        });
    }

    function teardownPostPremium() {
        if (railScrollBound) {
            window.removeEventListener('scroll', scheduleRailUpdate);
            railScrollBound = false;
        }
        if (railResizeBound) {
            window.removeEventListener('resize', scheduleRailLayout);
            railResizeBound = false;
        }
        if (railObserver) {
            railObserver.disconnect();
            railObserver = null;
        }
        railRafPending = false;
        railLayoutPending = false;
        railSegments = [];
        railBlocks = [];
        expandedBlockIds.clear();
    }

    function renderBlockOutline(blocks) {
        const container = document.getElementById('block-outline-container');
        if (!container) return;

        container.replaceChildren();
        if (blocks.length === 0) {
            const empty = document.createElement('p');
            empty.className = 'text-xs text-gray-500 italic';
            empty.textContent = '无可用区块';
            container.appendChild(empty);
            return;
        }

        blocks.forEach((b, index) => {
            const blockId = b.dataset.blockId || ('block-index-' + index);
            b.id = blockId;

            const type = blockType(b);
            const group = (b.dataset.group || '').trim();

            // Author title -> first heading -> positional label. Never the raw
            // textContent: a block's markup can be a server-rendered placeholder
            // whose text is an internal marker, and that leaked into the sidebar
            // as an outline entry (e.g. "synced-preview-5381359390...").
            let title = (b.dataset.title || '').trim();
            if (!title) {
                const h = b.querySelector('h1, h2, h3, h4, h5, h6');
                title = h ? h.textContent.replace(/\s+/g, ' ').trim() : '';
            }
            if (!title) {
                title = '内容区块 #' + (index + 1);
            }

            const item = document.createElement('a');
            item.href = '#' + blockId;
            item.className = 'block-outline-item';

            const badges = document.createElement('div');
            badges.className = 'flex items-center gap-1.5 flex-wrap';

            const typeBadge = document.createElement('span');
            typeBadge.className = 'block-outline-badge';
            typeBadge.style.setProperty('--wb-rail-color', typeColor(type));
            typeBadge.textContent = typeLabel(type);
            badges.appendChild(typeBadge);

            // The group stays as a second badge only when it says something the
            // type does not — they were two filters once, so both stay legible.
            if (group && group !== type) {
                const groupBadge = document.createElement('span');
                groupBadge.className = 'block-outline-group';
                groupBadge.textContent = group;
                badges.appendChild(groupBadge);
            }

            const titleEl = document.createElement('div');
            titleEl.className = 'truncate font-bold text-[11px] mt-0.5 text-main';
            titleEl.title = title;
            titleEl.textContent = title;

            const inner = document.createElement('div');
            inner.className = 'flex flex-col gap-1 w-full min-w-0';
            inner.appendChild(badges);
            inner.appendChild(titleEl);
            item.appendChild(inner);

            item.addEventListener('click', (e) => {
                e.preventDefault();
                if (b.classList.contains('block-hidden') || b.style.display === 'none') {
                    expandedBlockIds.add(blockId);
                    applyBlockVisibility();
                }

                const targetEl = document.getElementById(blockId);
                if (targetEl) {
                    targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    targetEl.classList.add('ring-2', 'ring-accent', 'ring-offset-2', 'ring-offset-card', 'transition-shadow', 'duration-500');
                    setTimeout(() => {
                        targetEl.classList.remove('ring-2', 'ring-accent', 'ring-offset-2', 'ring-offset-card');
                    }, 2000);
                }
            });

            container.appendChild(item);
        });
    }

    function applyBlockVisibility() {
        document.querySelectorAll('.block-placeholder-card, .block-placeholder-line').forEach(el => el.remove());

        currentBlocks().forEach(block => {
            const blockId = blockKey(block);
            const type = blockType(block);

            // One dimension now: a block is hidden when its type is switched off
            // and the visitor has not expanded it by hand.
            const shouldHide = !isTypeEnabled(type) && !expandedBlockIds.has(blockId);

            if (shouldHide) {
                block.classList.add('block-hidden');
                // Never keep the block's space: a large blank where the content
                // used to be is worse than the jump it was meant to avoid. The
                // rail keeps its own position instead (see layoutBlockRail).
                block.style.display = 'none';
                block.style.visibility = '';

                if (blockPrefs.mode === 'card') {
                    createPlaceholderCard(block, blockId, type);
                } else if (blockPrefs.mode === 'line') {
                    createPlaceholderLine(block, blockId, type);
                }
            } else {
                block.style.display = '';
                block.style.visibility = '';
                block.classList.remove('block-hidden');
            }
        });

        // Every path that changes what is collapsed lands here, so the mode
        // hint always reports the current state, and the rail's bands are
        // re-placed: filtering a block out moves everything below it.
        updateModeHint();
        scheduleRailLayout();
    }

    function createPlaceholderCard(blockEl, blockId, type) {
        const card = document.createElement('div');
        card.className = 'block-placeholder-card';
        // Lets the rail measure the space this placeholder actually occupies.
        card.dataset.railBlock = blockId;

        // Fixed shell only — the type and group are author-controlled, so they
        // are written with textContent rather than interpolated into markup.
        card.innerHTML = `
            <div class="card-info">
                <div class="card-icon">
                    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                        <polyline points="4 7 4 4 20 4 20 7"></polyline>
                        <line x1="9" y1="20" x2="15" y2="20"></line>
                        <line x1="12" y1="4" x2="12" y2="20"></line>
                    </svg>
                </div>
                <div>
                    <div class="card-title"></div>
                    <div class="card-desc"></div>
                </div>
            </div>
            <button type="button" class="btn-expand"></button>
        `;

        const group = (blockEl.dataset.group || '').trim();
        const suffix = (group && group !== type) ? '（' + group + '）' : '';
        card.querySelector('.card-title').textContent = '已折叠 [' + typeLabel(type) + ']' + suffix + ' 内容';
        card.querySelector('.card-desc').textContent = '该类型内容已按阅读偏好折叠';
        card.querySelector('.btn-expand').textContent = window.wbT('js.click_to_expand', '点击展开');

        card.addEventListener('click', () => {
            expandedBlockIds.add(blockId);
            applyBlockVisibility();
        });

        blockEl.parentNode.insertBefore(card, blockEl);
    }

    function createPlaceholderLine(blockEl, blockId, type) {
        const line = document.createElement('span');
        line.className = 'block-placeholder-line';
        // Lets the rail measure the space this placeholder actually occupies.
        line.dataset.railBlock = blockId;
        line.innerHTML = `
            <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3">
                <polyline points="6 9 12 15 18 9"></polyline>
                <line x1="12" y1="3" x2="12" y2="15"></line>
            </svg>
        `;

        const text = document.createElement('span');
        text.textContent = window.wbTf('js.click_to_collapse', typeLabel(type), '点击展开折叠的 [{0}] 详细文本');
        line.appendChild(text);

        line.addEventListener('click', () => {
            expandedBlockIds.add(blockId);
            applyBlockVisibility();
        });

        blockEl.parentNode.insertBefore(line, blockEl);
    }

})();
