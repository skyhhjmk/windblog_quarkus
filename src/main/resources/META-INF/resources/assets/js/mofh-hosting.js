(function () {
    'use strict';

    let activeAbortController = null;

    function getCookie(name) {
        const prefix = name + '=';
        const parts = document.cookie ? document.cookie.split(';') : [];
        for (let i = 0; i < parts.length; i++) {
            const item = parts[i].trim();
            if (item.startsWith(prefix)) {
                return decodeURIComponent(item.substring(prefix.length));
            }
        }
        return '';
    }

    async function ensureCsrfToken() {
        let token = getCookie('XSRF-TOKEN');
        if (token) return token;
        try {
            await fetch('/api/csrf', {method: 'GET', credentials: 'same-origin'});
            token = getCookie('XSRF-TOKEN');
        } catch (_) {}
        return token;
    }

    async function apiJson(url, options) {
        const opts = Object.assign({credentials: 'same-origin'}, options || {});
        const method = (opts.method || 'GET').toUpperCase();
        opts.headers = Object.assign({}, opts.headers || {});
        if (method !== 'GET' && method !== 'HEAD') {
            const csrf = await ensureCsrfToken();
            if (csrf) {
                opts.headers['X-XSRF-TOKEN'] = csrf;
            }
            if (opts.body && !opts.headers['Content-Type']) {
                opts.headers['Content-Type'] = 'application/json';
            }
        }
        const response = await fetch(url, opts);
        let payload = null;
        try {
            payload = await response.json();
        } catch (_) {
            payload = {success: false, message: '服务器响应格式异常'};
        }
        if (!response.ok && (!payload || payload.success !== false)) {
            payload = Object.assign({success: false, message: '请求失败 (' + response.status + ')'}, payload || {});
        }
        return {ok: response.ok, status: response.status, data: payload};
    }

    function showBanner(el, ok, message) {
        if (!el) return;
        el.classList.remove('hidden', 'border-emerald-500/40', 'bg-emerald-500/10', 'text-emerald-300',
            'border-red-500/40', 'bg-red-500/10', 'text-red-300');
        if (ok) {
            el.classList.add('border-emerald-500/40', 'bg-emerald-500/10', 'text-emerald-300');
        } else {
            el.classList.add('border-red-500/40', 'bg-red-500/10', 'text-red-300');
        }
        el.textContent = message || '';
    }

    function combineDomain(prefixInput, suffixSelect) {
        const raw = prefixInput ? prefixInput.value.trim().toLowerCase() : '';
        if (!raw) return '';
        const suffix = suffixSelect ? suffixSelect.value.trim().toLowerCase() : '';
        if (!suffix) {
            return raw;
        }
        if (raw.endsWith(suffix) || raw.includes('.')) {
            return raw;
        }
        return raw + suffix;
    }

    function generateRandomPassword(length) {
        const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
        const array = new Uint32Array(length);
        if (window.crypto && window.crypto.getRandomValues) {
            window.crypto.getRandomValues(array);
        } else {
            for (let i = 0; i < length; i++) {
                array[i] = Math.floor(Math.random() * chars.length);
            }
        }
        let out = '';
        for (let i = 0; i < length; i++) {
            out += chars[array[i] % chars.length];
        }
        return out;
    }

    function createEl(tag, className, text) {
        const el = document.createElement(tag);
        if (className) el.className = className;
        if (text !== undefined && text !== null) el.textContent = String(text);
        return el;
    }

    function statusBadgeClass(status) {
        switch (status) {
            case 'ACTIVE':
                return 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300';
            case 'SUSPENDED':
            case 'SUSPENDING':
                return 'border-amber-500/40 bg-amber-500/10 text-amber-300';
            case 'FAILED':
            case 'DELETED':
                return 'border-red-500/40 bg-red-500/10 text-red-300';
            default:
                return 'border-sky-500/40 bg-sky-500/10 text-sky-300';
        }
    }

    function submitVpanelPostLogin(vpanelUrl, vpUsername, password) {
        if (!vpanelUrl || !vpUsername || !password) return false;
        const form = document.createElement('form');
        form.method = 'POST';
        form.action = vpanelUrl.replace(/\/+$/, '') + '/login.php';
        form.target = '_blank';
        form.style.display = 'none';

        const userInput = document.createElement('input');
        userInput.type = 'hidden';
        userInput.name = 'uname';
        userInput.value = vpUsername;

        const passInput = document.createElement('input');
        passInput.type = 'hidden';
        passInput.name = 'passwd';
        passInput.value = password;

        form.appendChild(userInput);
        form.appendChild(passInput);
        document.body.appendChild(form);
        form.submit();
        document.body.removeChild(form);
        return true;
    }

    function mountHosting() {
        const root = document.getElementById('mofhHostingApp');
        if (!root) return;

        if (activeAbortController) {
            activeAbortController.abort();
        }
        activeAbortController = new AbortController();
        const signal = activeAbortController.signal;

        const isLoggedIn = root.dataset.loggedIn === 'true';
        const vpanelUrl = root.dataset.vpanelUrl || '';
        const maxAccounts = parseInt(root.dataset.maxAccounts || '3', 10);

        // Copy buttons
        root.querySelectorAll('[data-copy-text]').forEach(btn => {
            btn.addEventListener('click', async () => {
                const text = btn.dataset.copyText || '';
                if (!text || !navigator.clipboard) return;
                try {
                    await navigator.clipboard.writeText(text);
                    const original = btn.textContent;
                    btn.textContent = '已复制: ' + text;
                    setTimeout(() => {
                        btn.textContent = original;
                    }, 1200);
                } catch (_) {}
            }, {signal});
        });

        // Domain availability check
        const checkForm = document.getElementById('mofhDomainCheckForm');
        const checkPrefix = document.getElementById('mofhCheckPrefixInput');
        const checkSuffix = document.getElementById('mofhCheckSuffixSelect');
        const checkBtn = document.getElementById('mofhCheckBtn');
        const checkResult = document.getElementById('mofhCheckResult');

        if (checkForm) {
            checkForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                const domain = combineDomain(checkPrefix, checkSuffix);
                if (!domain) {
                    showBanner(checkResult, false, '请输入域名或子域名前缀');
                    return;
                }
                checkBtn.disabled = true;
                try {
                    const res = await apiJson('/api/user/mofh/check-domain', {
                        method: 'POST',
                        body: JSON.stringify({domain})
                    });
                    if (res.data && res.data.success) {
                        const available = Boolean(res.data.available);
                        showBanner(checkResult, available,
                            domain + '：' + (res.data.message || (available ? '可用' : '不可用')));
                        if (available) {
                            const createPrefix = document.getElementById('mofhCreateDomainPrefix');
                            const createSuffix = document.getElementById('mofhCreateDomainSuffix');
                            if (createPrefix && checkPrefix) createPrefix.value = checkPrefix.value.trim();
                            if (createSuffix && checkSuffix) createSuffix.value = checkSuffix.value;
                        }
                    } else {
                        showBanner(checkResult, false, (res.data && res.data.message) || '查询失败');
                    }
                } finally {
                    checkBtn.disabled = false;
                }
            }, {signal});
        }

        if (!isLoggedIn) {
            return;
        }

        // Password generator
        const genBtn = document.getElementById('mofhGeneratePasswordBtn');
        const createPwdInput = document.getElementById('mofhCreatePassword');
        if (genBtn && createPwdInput) {
            genBtn.addEventListener('click', () => {
                createPwdInput.value = generateRandomPassword(12);
            }, {signal});
        }

        const accountsList = document.getElementById('mofhAccountsList');
        const accountsFeedback = document.getElementById('mofhAccountsFeedback');
        const quotaBadge = document.getElementById('mofhQuotaBadge');
        const refreshBtn = document.getElementById('mofhRefreshAccountsBtn');

        async function loadAccounts() {
            if (!accountsList) return;
            accountsList.textContent = '正在加载主机列表…';
            const res = await apiJson('/api/user/mofh/accounts', {method: 'GET'});
            if (!res.ok || !res.data || !res.data.success) {
                accountsList.textContent = (res.data && res.data.message) || '加载主机列表失败';
                return;
            }
            const accounts = Array.isArray(res.data.data) ? res.data.data : [];
            if (quotaBadge) {
                const activeCount = accounts.filter(a => a.status !== 'FAILED' && a.status !== 'DELETED').length;
                quotaBadge.textContent = '已使用配额 ' + activeCount + ' / ' + maxAccounts;
            }
            renderAccounts(accounts);
        }

        function renderAccounts(accounts) {
            accountsList.textContent = '';
            if (!accounts.length) {
                const empty = createEl('div', 'rounded-xl border border-border/70 bg-bg/50 p-6 text-center text-xs text-meta',
                    '暂无免费主机账号，请在上方表单创建一个新的主机实例。');
                accountsList.appendChild(empty);
                return;
            }

            accounts.forEach(acc => {
                const card = createEl('article', 'rounded-xl border border-border bg-bg/50 p-5 space-y-4');

                // Top header
                const top = createEl('div', 'flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3');
                const titleBox = createEl('div', 'space-y-1');
                const titleRow = createEl('div', 'flex flex-wrap items-center gap-2');
                titleRow.appendChild(createEl('h3', 'text-base font-bold text-main', acc.label || acc.primaryDomain));
                const badge = createEl('span',
                    'px-2 py-0.5 rounded-full border text-[11px] font-mono ' + statusBadgeClass(acc.status),
                    acc.status);
                titleRow.appendChild(badge);
                titleBox.appendChild(titleRow);
                titleBox.appendChild(createEl('div', 'text-xs font-mono text-meta',
                    '主域名: ' + acc.primaryDomain + ' · MOFH ID: ' + acc.mofhUsername
                    + (acc.vpUsername ? ' · vPanel: ' + acc.vpUsername : '')));
                top.appendChild(titleBox);

                // Action buttons
                const actions = createEl('div', 'flex flex-wrap items-center gap-2');
                const credBtn = createEl('button',
                    'px-3 py-1.5 rounded-lg border border-border text-xs font-semibold text-main hover:border-accent',
                    '查看凭据 / 登录面板');
                credBtn.type = 'button';

                const syncBtn = createEl('button',
                    'px-3 py-1.5 rounded-lg border border-border text-xs font-semibold text-main hover:border-accent',
                    '同步域名');
                syncBtn.type = 'button';

                const pwdBtn = createEl('button',
                    'px-3 py-1.5 rounded-lg border border-border text-xs font-semibold text-main hover:border-accent',
                    '修改密码');
                pwdBtn.type = 'button';

                const toggleBtn = createEl('button',
                    'px-3 py-1.5 rounded-lg border text-xs font-semibold '
                    + (acc.status === 'SUSPENDED'
                        ? 'border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10'
                        : 'border-amber-500/40 text-amber-300 hover:bg-amber-500/10'),
                    acc.status === 'SUSPENDED' ? '恢复激活' : '暂停主机');
                toggleBtn.type = 'button';

                const eventsBtn = createEl('button',
                    'px-3 py-1.5 rounded-lg border border-border text-xs text-meta hover:text-main hover:border-accent',
                    '操作日志');
                eventsBtn.type = 'button';

                actions.append(credBtn, syncBtn, pwdBtn, toggleBtn, eventsBtn);
                top.appendChild(actions);
                card.appendChild(top);

                if (acc.lastApiMessage) {
                    card.appendChild(createEl('div', 'text-xs text-meta', '状态说明: ' + acc.lastApiMessage));
                }

                // Domains list
                const domainsWrap = createEl('div', 'rounded-lg border border-border/70 bg-card/60 p-3 space-y-2');
                domainsWrap.appendChild(createEl('div', 'text-[11px] font-mono uppercase tracking-wider text-meta',
                    '已绑定域名（在 VistaPanel Addon / Subdomain 添加后点“同步域名”刷新）'));
                const domainsList = createEl('div', 'flex flex-wrap gap-2');
                const domains = Array.isArray(acc.domains) ? acc.domains : [];
                if (!domains.length) {
                    domainsList.appendChild(createEl('span', 'text-xs text-meta', acc.primaryDomain));
                } else {
                    domains.forEach(d => {
                        const dText = typeof d === 'string' ? d : (d.domain || '');
                        const dStatus = typeof d === 'object' && d.status ? ' (' + d.status + ')' : '';
                        domainsList.appendChild(createEl('span',
                            'px-2.5 py-1 rounded-md border border-border bg-bg text-xs font-mono text-main',
                            dText + dStatus));
                    });
                }
                domainsWrap.appendChild(domainsList);
                card.appendChild(domainsWrap);

                // Expandable panels
                const detailPanel = createEl('div', 'hidden rounded-lg border border-border bg-card p-4 space-y-3 text-xs');
                card.appendChild(detailPanel);

                // Event handlers
                credBtn.addEventListener('click', async () => {
                    detailPanel.classList.remove('hidden');
                    detailPanel.textContent = '正在解密凭据…';
                    const res = await apiJson('/api/user/mofh/accounts/' + acc.id + '/credentials', {method: 'GET'});
                    if (!res.ok || !res.data || !res.data.success) {
                        detailPanel.textContent = (res.data && res.data.message) || '获取凭据失败';
                        return;
                    }
                    const c = res.data.data;
                    detailPanel.textContent = '';
                    const grid = createEl('div', 'grid gap-2 sm:grid-cols-2 font-mono');
                    grid.appendChild(createEl('div', '', 'VistaPanel 用户名: ' + (c.vpUsername || '待分配')));
                    grid.appendChild(createEl('div', '', '密码: ' + (c.password || '-')));
                    grid.appendChild(createEl('div', '', 'FTP 主机: ' + (c.ftpHost || '-')));
                    grid.appendChild(createEl('div', '', 'MySQL 主机: ' + (c.sqlServer || '见 VistaPanel')));
                    detailPanel.appendChild(grid);

                    if (vpanelUrl && c.vpUsername && c.password) {
                        const loginBtn = createEl('button',
                            'mt-2 px-4 py-2 rounded-lg bg-accent text-[var(--accent-foreground)] font-bold text-xs',
                            '一键登录 VistaPanel ↗');
                        loginBtn.type = 'button';
                        loginBtn.addEventListener('click', () => {
                            submitVpanelPostLogin(vpanelUrl, c.vpUsername, c.password);
                        });
                        detailPanel.appendChild(loginBtn);
                    }
                });

                syncBtn.addEventListener('click', async () => {
                    syncBtn.disabled = true;
                    try {
                        const res = await apiJson('/api/user/mofh/accounts/' + acc.id + '/domains/sync', {method: 'POST'});
                        showBanner(accountsFeedback, res.ok && res.data.success,
                            (res.data && res.data.message) || '同步完成');
                        await loadAccounts();
                    } finally {
                        syncBtn.disabled = false;
                    }
                });

                pwdBtn.addEventListener('click', () => {
                    detailPanel.classList.remove('hidden');
                    detailPanel.textContent = '';
                    const form = createEl('form', 'flex flex-wrap items-center gap-2');
                    const input = document.createElement('input');
                    input.type = 'text';
                    input.required = true;
                    input.minLength = 8;
                    input.maxLength = 15;
                    input.pattern = '[A-Za-z0-9]{8,15}';
                    input.placeholder = '输入新密码（8-15位字母数字）';
                    input.className = 'flex-1 min-w-[200px] rounded-lg border border-border bg-input-bg px-3 py-1.5 font-mono text-xs text-main';
                    const submit = createEl('button',
                        'px-3.5 py-1.5 rounded-lg bg-accent text-[var(--accent-foreground)] font-bold text-xs',
                        '确认修改');
                    submit.type = 'submit';
                    form.append(input, submit);
                    form.addEventListener('submit', async (ev) => {
                        ev.preventDefault();
                        submit.disabled = true;
                        try {
                            const res = await apiJson('/api/user/mofh/accounts/' + acc.id + '/password', {
                                method: 'POST',
                                body: JSON.stringify({newPassword: input.value.trim()})
                            });
                            showBanner(accountsFeedback, res.ok && res.data.success,
                                (res.data && res.data.message) || '操作完成');
                            if (res.ok && res.data.success) {
                                detailPanel.classList.add('hidden');
                            }
                        } finally {
                            submit.disabled = false;
                        }
                    });
                    detailPanel.appendChild(form);
                });

                toggleBtn.addEventListener('click', async () => {
                    const isSuspended = acc.status === 'SUSPENDED';
                    const endpoint = isSuspended
                        ? '/api/user/mofh/accounts/' + acc.id + '/unsuspend'
                        : '/api/user/mofh/accounts/' + acc.id + '/suspend';
                    toggleBtn.disabled = true;
                    try {
                        const res = await apiJson(endpoint, {
                            method: 'POST',
                            body: isSuspended ? undefined : JSON.stringify({reason: 'User self-suspend'})
                        });
                        showBanner(accountsFeedback, res.ok && res.data.success,
                            (res.data && res.data.message) || '状态已更新');
                        await loadAccounts();
                    } finally {
                        toggleBtn.disabled = false;
                    }
                });

                eventsBtn.addEventListener('click', async () => {
                    detailPanel.classList.remove('hidden');
                    detailPanel.textContent = '正在加载事件日志…';
                    const res = await apiJson('/api/user/mofh/accounts/' + acc.id + '/events?limit=15', {method: 'GET'});
                    if (!res.ok || !res.data || !res.data.success) {
                        detailPanel.textContent = (res.data && res.data.message) || '加载失败';
                        return;
                    }
                    const items = Array.isArray(res.data.data) ? res.data.data : [];
                    detailPanel.textContent = '';
                    if (!items.length) {
                        detailPanel.textContent = '暂无事件记录';
                        return;
                    }
                    const list = createEl('div', 'space-y-1.5 font-mono');
                    items.forEach(ev => {
                        const row = createEl('div', 'flex flex-wrap justify-between gap-2 border-b border-border/50 pb-1');
                        row.appendChild(createEl('span', 'text-main', '[' + ev.eventType + ' · ' + ev.status + '] ' + (ev.message || '')));
                        row.appendChild(createEl('span', 'text-meta', ev.createdAt ? String(ev.createdAt).replace('T', ' ').substring(0, 19) : ''));
                        list.appendChild(row);
                    });
                    detailPanel.appendChild(list);
                });

                accountsList.appendChild(card);
            });
        }

        // Create account form
        const createForm = document.getElementById('mofhCreateAccountForm');
        const createPrefix = document.getElementById('mofhCreateDomainPrefix');
        const createSuffix = document.getElementById('mofhCreateDomainSuffix');
        const createLabel = document.getElementById('mofhCreateLabel');
        const createEmail = document.getElementById('mofhCreateEmail');
        const createBtn = document.getElementById('mofhCreateSubmitBtn');
        const createFeedback = document.getElementById('mofhCreateFeedback');

        if (createForm) {
            createForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                const domain = combineDomain(createPrefix, createSuffix);
                const password = createPwdInput ? createPwdInput.value.trim() : '';
                if (!domain) {
                    showBanner(createFeedback, false, '请输入域名或子域名前缀');
                    return;
                }
                createBtn.disabled = true;
                try {
                    const res = await apiJson('/api/user/mofh/accounts', {
                        method: 'POST',
                        body: JSON.stringify({
                            domain,
                            password,
                            label: createLabel ? createLabel.value.trim() : '',
                            contactEmail: createEmail ? createEmail.value.trim() : ''
                        })
                    });
                    if (res.ok && res.data && res.data.success) {
                        showBanner(createFeedback, true, res.data.message || '主机创建成功');
                        createForm.reset();
                        await loadAccounts();
                    } else {
                        showBanner(createFeedback, false, (res.data && res.data.message) || '创建主机失败');
                    }
                } finally {
                    createBtn.disabled = false;
                }
            }, {signal});
        }

        if (refreshBtn) {
            refreshBtn.addEventListener('click', loadAccounts, {signal});
        }

        loadAccounts();
    }

    function unmountHosting() {
        if (activeAbortController) {
            activeAbortController.abort();
            activeAbortController = null;
        }
    }

    if (window.WindBlogLifecycle && typeof window.WindBlogLifecycle.register === 'function') {
        window.WindBlogLifecycle.register('mofh-hosting', {
            mount: mountHosting,
            unmount: unmountHosting
        });
    } else if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', mountHosting);
    } else {
        mountHosting();
    }
})();
