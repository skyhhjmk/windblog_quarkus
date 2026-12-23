// /assets/js/user.js
(function () {
    'use strict';

    function analyticsFormResult(formId, successful) {
        window.WindBlogAnalytics?.trackFormResult(formId, successful === true);
    }

    // Lens hashes this opaque site-scoped identifier and only sends it after
    // the visitor has granted analytics consent. Never pass the username or
    // email address to the tracker.
    function syncAnalyticsIdentity(profile) {
        const tracker = window.SeeRay;
        if (!tracker || typeof tracker.setUserId !== 'function') return;
        const id = profile?.success && profile.data?.id;
        tracker.setUserId(id == null ? null : String(id));
    }


    const DEFAULT_AVATAR_URL = '/assets/img/avatar-default.svg';

    function bindAvatarFallback() {
        if (window.__windblogAvatarFallbackBound) return;
        window.__windblogAvatarFallbackBound = true;
        document.addEventListener('error', (event) => {
            const img = event.target;
            if (!img || img.tagName !== 'IMG') return;
            if (img.dataset.avatarFallbackDone === '1') return;
            const fallback = img.dataset.avatarFallback;
            if (fallback && img.dataset.avatarFallbackTried !== '1') {
                img.dataset.avatarFallbackTried = '1';
                img.dataset.avatarFallback = '';
                img.src = fallback;
                return;
            }
            const currentSrc = img.getAttribute('src') || '';
            if (currentSrc !== DEFAULT_AVATAR_URL && img.dataset.avatarFallbackTried === '1') {
                img.dataset.avatarFallbackDone = '1';
                img.src = DEFAULT_AVATAR_URL;
            }
        }, true);
    }

    function applyAvatarImage(img, src, fallback) {
        if (!img) return;
        img.referrerPolicy = 'no-referrer';
        img.dataset.avatarFallback = fallback || DEFAULT_AVATAR_URL;
        delete img.dataset.avatarFallbackTried;
        delete img.dataset.avatarFallbackDone;
        img.src = src || DEFAULT_AVATAR_URL;
    }

    bindAvatarFallback();

    let lastUserStatusData = null;

    function applyUserStatus(data) {
        const loggedOutNodes = document.querySelectorAll('#userNotLoggedIn, [data-mobile-user-logged-out]');
        const loggedInNodes = document.querySelectorAll('#userLoggedIn, [data-mobile-user-logged-in]');
        const userNickname = document.getElementById('userNickname');
        const mobileNicknames = document.querySelectorAll('[data-mobile-user-nickname]');
        const zibllAvatar = document.getElementById('zibll-login-avatar');
        const zibllName = document.getElementById('zibll-login-name');
        const sidebarScope = document.getElementById('sidebar-container') || document;
        const cardAvatars = sidebarScope.querySelectorAll('#zibll-card-avatar');
        const cardGreetings = sidebarScope.querySelectorAll('#zibll-card-greeting');
        const cardLoggedOuts = sidebarScope.querySelectorAll('#zibll-card-logged-out');
        const cardLoggedIns = sidebarScope.querySelectorAll('#zibll-card-logged-in');

        const ok = Boolean(data && data.success && data.data);
        if (ok) {
            loggedOutNodes.forEach(node => {
                node.classList.add('hidden');
                node.style.display = 'none';
            });
            loggedInNodes.forEach(node => {
                node.classList.remove('hidden');
                node.style.display = '';
            });
            if (userNickname) userNickname.textContent = data.data.username || 'User';
            mobileNicknames.forEach(node => node.textContent = data.data.username || 'User');
            const avatar = data.data.avatar || data.data.avatarUrl || DEFAULT_AVATAR_URL;
            const avatarFallback = data.data.avatarFallback || DEFAULT_AVATAR_URL;
            if (zibllAvatar) {
                zibllAvatar.classList.remove('hidden');
                const img = zibllAvatar.querySelector('img');
                if (img) applyAvatarImage(img, avatar, avatarFallback);
            }
            if (zibllName) {
                zibllName.textContent = data.data.username || 'User';
            }
            const displayName = data.data.username || 'User';
            cardAvatars.forEach(node => applyAvatarImage(node, avatar, avatarFallback));
            cardGreetings.forEach(node => { node.textContent = displayName; });
            cardLoggedOuts.forEach(node => node.classList.add('hidden'));
            cardLoggedIns.forEach(node => node.classList.remove('hidden'));
        } else {
            loggedOutNodes.forEach(node => {
                node.classList.remove('hidden');
                node.style.display = '';
            });
            loggedInNodes.forEach(node => {
                node.classList.add('hidden');
                node.style.display = 'none';
            });
            if (zibllAvatar) zibllAvatar.classList.add('hidden');
            if (zibllName) zibllName.textContent = window.wbT('common.login', '登录');
            cardAvatars.forEach(node => applyAvatarImage(node, DEFAULT_AVATAR_URL, DEFAULT_AVATAR_URL));
            cardGreetings.forEach(node => { node.textContent = window.wbT('sidebar.user_card_greeting', 'HI！请登录'); });
            cardLoggedOuts.forEach(node => node.classList.remove('hidden'));
            cardLoggedIns.forEach(node => node.classList.add('hidden'));
        }
    }

    function checkUserStatus() {
        fetch('/user/api/profile', {cache: 'no-store', credentials: 'same-origin'})
            .then(r => r.json())
            .then(data => {
                const path = window.location.pathname.replace(/\/+$/, '') || '/';
                if (data && data.success && data.data &&
                    (path === '/user/login' || path === '/user/register')) {
                    window.location.replace('/user/center');
                    return;
                }

                lastUserStatusData = data;
                syncAnalyticsIdentity(data);
                applyUserStatus(data);
            })
            .catch(() => {
                console.warn('User Status API failed');
            });
    }

    async function showConfirm(title, message, onConfirm) {
        const result = await window.showModal({
            title: title,
            message: message,
            showCancel: true
        });
        if (result && onConfirm) {
            onConfirm();
        }
    }

    function bindLogout() {
        const logoutLink = document.getElementById('logoutLink');
        const logoutBtn = document.getElementById('logoutBtn');
        const mobileLogoutLinks = document.querySelectorAll('[data-mobile-logout]');

        const doLogout = (e) => {
            if (e) e.preventDefault();
            lastUserStatusData = null;
            syncAnalyticsIdentity({success: false});
            const targetBtn = e.currentTarget;
            showConfirm(window.i18n.logout_title || 'Logout', window.i18n.logout_confirm || 'Are you sure you want to logout?', () => {
                window.setLoading(targetBtn, true);
                fetch('/user/api/logout', {
                    method: 'POST',
                    headers: {
                        'X-XSRF-TOKEN': window.getCsrfToken()
                    }
                }).then(() => {
                    window.location.href = '/';
                }).catch(() => {
                    window.location.href = '/';
                });
            });
        };

        if (logoutLink) {
            logoutLink.onclick = doLogout;
        }

        if (logoutBtn) {
            logoutBtn.onclick = doLogout;
        }
        mobileLogoutLinks.forEach(link => {
            link.onclick = doLogout;
        });
    }

    function createFormPowManager(action, statusElement, submitBtn) {
        if (!window.WindBlogPow || typeof window.WindBlogPow.createChallengeManager !== 'function') {
            return null;
        }
        return window.WindBlogPow.createChallengeManager({
            challengeUrl: '/user/api/pow/challenge?action=' + encodeURIComponent(action),
            button: submitBtn,
            onStatus: (state) => {
                if (!statusElement) return;
                if (state === 'preparing') {
                    statusElement.textContent = window.wbT
                        ? window.wbT('js.pow_preparing', '正在准备安全校验...')
                        : '正在准备安全校验...';
                } else if (state === 'ready') {
                    statusElement.textContent = window.wbT
                        ? window.wbT('js.pow_ready', '安全校验已就绪')
                        : '安全校验已就绪';
                } else if (state === 'error') {
                    statusElement.textContent = window.wbT
                        ? window.wbT('js.pow_failed', '安全校验准备失败，提交时将重试')
                        : '安全校验准备失败，提交时将重试';
                }
            }
        });
    }

    let authModalGlobalBound = false;

    function bindAuthModal() {
        const modal = document.getElementById('wbAuthModal');
        if (!modal) return;

        const tabs = Array.from(modal.querySelectorAll('[data-auth-tab]'));
        const panels = Array.from(modal.querySelectorAll('[data-auth-panel]'));
        const loginForm = document.getElementById('modalLoginForm');
        const registerForm = document.getElementById('modalRegisterForm');
        const forgotForm = document.getElementById('modalForgotForm');

        const setActiveTab = (tabName) => {
            const target = panels.some(p => p.dataset.authPanel === tabName) ? tabName : 'login';
            tabs.forEach(tab => {
                const active = tab.dataset.authTab === target;
                tab.classList.toggle('is-active', active);
                tab.setAttribute('aria-selected', active ? 'true' : 'false');
            });
            panels.forEach(panel => {
                panel.classList.toggle('hidden', panel.dataset.authPanel !== target);
            });
            const activePanel = panels.find(p => p.dataset.authPanel === target);
            const firstInput = activePanel?.querySelector('input:not([type="hidden"])');
            if (firstInput) {
                window.setTimeout(() => firstInput.focus(), 40);
            }
        };

        const closeModal = () => {
            modal.classList.remove('is-open');
            modal.setAttribute('aria-hidden', 'true');
            document.body.style.overflow = '';
        };

        const openModal = (tabName) => {
            const dropdown = document.getElementById('userDropdown');
            const userBtn = document.getElementById('userMenuBtn');
            if (dropdown && !dropdown.classList.contains('hidden')) {
                dropdown.classList.add('hidden');
                if (userBtn) userBtn.setAttribute('aria-expanded', 'false');
            }
            const mobileDrawerCloseBtn = document.getElementById('mobileDrawerCloseBtn');
            const mobileMenu = document.getElementById('mobileMenu');
            if (mobileMenu && mobileMenu.getAttribute('aria-hidden') === 'false' && mobileDrawerCloseBtn) {
                mobileDrawerCloseBtn.click();
            }
            setActiveTab(tabName || 'login');
            modal.classList.add('is-open');
            modal.setAttribute('aria-hidden', 'false');
            document.body.style.overflow = 'hidden';
        };

        window.openAuthModal = openModal;
        window.closeAuthModal = closeModal;

        if (!authModalGlobalBound) {
            authModalGlobalBound = true;

            document.addEventListener('click', (e) => {
                const trigger = e.target.closest('[data-auth-modal-trigger]');
                if (!trigger) return;
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                const enabled = document.documentElement.dataset.loginModalEnabled !== 'false';
                if (!enabled || !document.getElementById('wbAuthModal')) return;
                const path = window.location.pathname.replace(/\/+$/, '');
                if (path.endsWith('/user/login') || path.endsWith('/user/register')) return;
                e.preventDefault();
                e.stopPropagation();
                e.stopImmediatePropagation();
                openModal(trigger.dataset.authModalTrigger || 'login');
            }, true);

            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape' && modal.classList.contains('is-open')) {
                    closeModal();
                }
            });
        }

        if (modal.dataset.wbBound === '1') return;
        modal.dataset.wbBound = '1';

        modal.querySelectorAll('[data-auth-modal-close]').forEach(el => {
            el.addEventListener('click', closeModal);
        });
        tabs.forEach(tab => {
            tab.addEventListener('click', () => setActiveTab(tab.dataset.authTab));
        });
        modal.querySelectorAll('[data-auth-switch]').forEach(btn => {
            btn.addEventListener('click', () => setActiveTab(btn.dataset.authSwitch));
        });

        if (loginForm) {
            const errEl = document.getElementById('modalLoginError');
            const statusEl = document.getElementById('modalLoginPowStatus');
            const submitBtn = loginForm.querySelector('button[type="submit"]');
            const powManager = createFormPowManager('login', statusEl, submitBtn);
            if (powManager) {
                loginForm.addEventListener('focusin', () => powManager.ensure().catch(() => {}), { passive: true });
            }
            loginForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                if (errEl) errEl.classList.add('hidden');
                window.setLoading(submitBtn, true);
                const formData = new URLSearchParams();
                loginForm.querySelectorAll('input[name]').forEach(input => {
                    if (input.type !== 'checkbox' || input.checked) {
                        formData.append(input.name, input.value);
                    }
                });
                formData.set('redirect', window.location.pathname + window.location.search);
                try {
                    if (powManager) {
                        const proof = await powManager.acquire();
                        formData.set('challengeId', proof.challengeId);
                        formData.set('powNonce', proof.powNonce);
                    }
                    const res = await fetch('/user/api/login', {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/x-www-form-urlencoded',
                            'X-XSRF-TOKEN': window.getCsrfToken()
                        },
                        body: formData.toString()
                    });
                    const result = await res.json();
                    if (result.success) {
                        analyticsFormResult('login', true);
                        window.showToast(result.message || window.wbT('login_success', '登录成功'), 'success');
                        closeModal();
                        checkUserStatus();
                        window.setTimeout(() => window.location.reload(), 650);
                        return;
                    }
                    analyticsFormResult('login', false);
                    if (powManager) powManager.invalidate();
                    if (errEl) {
                        errEl.textContent = result.message || window.wbT('login_failed', '登录失败');
                        errEl.classList.remove('hidden');
                    }
                } catch (err) {
                    if (powManager) powManager.invalidate();
                    if (errEl) {
                        errEl.textContent = window.wbT('network_error', '网络错误，请稍后重试');
                        errEl.classList.remove('hidden');
                    }
                } finally {
                    window.setLoading(submitBtn, false);
                }
            });
        }

        if (registerForm) {
            const errEl = document.getElementById('modalRegisterError');
            const statusEl = document.getElementById('modalRegisterPowStatus');
            const submitBtn = registerForm.querySelector('button[type="submit"]');
            const powManager = createFormPowManager('register', statusEl, submitBtn);
            if (powManager) {
                registerForm.addEventListener('focusin', () => powManager.ensure().catch(() => {}), { passive: true });
            }
            registerForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                if (errEl) errEl.classList.add('hidden');
                const pwd = registerForm.querySelector('input[name="password"]')?.value || '';
                const confirm = registerForm.querySelector('input[name="confirmPassword"]')?.value || '';
                if (pwd !== confirm) {
                    if (errEl) {
                        errEl.textContent = window.wbT('password_mismatch', '两次输入的密码不一致');
                        errEl.classList.remove('hidden');
                    }
                    return;
                }
                window.setLoading(submitBtn, true);
                const formData = new URLSearchParams();
                registerForm.querySelectorAll('input[name]').forEach(input => {
                    if (input.type !== 'checkbox' || input.checked) {
                        formData.append(input.name, input.value);
                    }
                });
                formData.set('redirect', window.location.pathname + window.location.search);
                try {
                    if (powManager) {
                        const proof = await powManager.acquire();
                        formData.set('challengeId', proof.challengeId);
                        formData.set('powNonce', proof.powNonce);
                    }
                    const res = await fetch('/user/api/register', {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/x-www-form-urlencoded',
                            'X-XSRF-TOKEN': window.getCsrfToken()
                        },
                        body: formData.toString()
                    });
                    const result = await res.json();
                    if (result.success) {
                        analyticsFormResult('register', true);
                        window.showToast(result.message || window.wbT('register_success', '注册成功'), 'success');
                        closeModal();
                        checkUserStatus();
                        window.setTimeout(() => window.location.reload(), 800);
                        return;
                    }
                    analyticsFormResult('register', false);
                    if (powManager) powManager.invalidate();
                    if (errEl) {
                        errEl.textContent = result.message || window.wbT('register_failed', '注册失败');
                        errEl.classList.remove('hidden');
                    }
                } catch (err) {
                    if (powManager) powManager.invalidate();
                    if (errEl) {
                        errEl.textContent = window.wbT('network_error', '网络错误，请稍后重试');
                        errEl.classList.remove('hidden');
                    }
                } finally {
                    window.setLoading(submitBtn, false);
                }
            });
        }

        if (forgotForm) {
            const msgEl = document.getElementById('modalForgotMessage');
            const errEl = document.getElementById('modalForgotError');
            const submitBtn = forgotForm.querySelector('button[type="submit"]');
            forgotForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                if (msgEl) msgEl.classList.add('hidden');
                if (errEl) errEl.classList.add('hidden');
                window.setLoading(submitBtn, true);
                const formData = new URLSearchParams();
                forgotForm.querySelectorAll('input[name]').forEach(input => {
                    formData.append(input.name, input.value);
                });
                try {
                    const res = await fetch('/user/api/forgot-password', {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/x-www-form-urlencoded',
                            'X-XSRF-TOKEN': window.getCsrfToken()
                        },
                        body: formData.toString()
                    });
                    const result = await res.json();
                    if (result.success) {
                        if (msgEl) {
                            msgEl.textContent = result.message || window.wbT('reset_email_sent', '重置邮件已发送，请查收邮箱');
                            msgEl.classList.remove('hidden');
                        }
                    } else if (errEl) {
                        errEl.textContent = result.message || window.wbT('request_failed', '请求失败，请稍后重试');
                        errEl.classList.remove('hidden');
                    }
                } catch (err) {
                    if (errEl) {
                        errEl.textContent = window.wbT('network_error', '网络错误，请稍后重试');
                        errEl.classList.remove('hidden');
                    }
                } finally {
                    window.setLoading(submitBtn, false);
                }
            });
        }
    }

    function bindLoginForm() {
        const form = document.getElementById('loginForm');
        const errorDiv = document.getElementById('errorMessage');
        const statusDiv = document.getElementById('loginPowStatus');
        const submitBtn = form?.querySelector('button[type="submit"]');

        if (!form) return;

        const powManager = createFormPowManager('login', statusDiv, submitBtn);
        if (powManager) {
            powManager.ensure().catch(() => {});
            form.addEventListener('focusin', () => powManager.ensure().catch(() => {}), { passive: true });
        }

        form.onsubmit = async function (e) {
            e.preventDefault();
            e.stopPropagation();

            if (errorDiv) errorDiv.classList.add('hidden');
            
            // Loading state
            window.setLoading(submitBtn, true);

            // 将表单数据转换为 URLSearchParams
            const formData = new URLSearchParams();
            const inputs = form.querySelectorAll('input[name]');
            inputs.forEach(input => {
                if (input.type !== 'checkbox' || input.checked) {
                    formData.append(input.name, input.value);
                }
            });

            let isRedirecting = false;
            try {
                if (powManager) {
                    const proof = await powManager.acquire();
                    formData.set('challengeId', proof.challengeId);
                    formData.set('powNonce', proof.powNonce);
                }

                const response = await fetch('/user/api/login', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded',
                        'X-XSRF-TOKEN': window.getCsrfToken()
                    },
                    body: formData.toString()
                });

                const result = await response.json();

                if (result.success) {
                    analyticsFormResult('login', true);
                    isRedirecting = true;
                    window.showToast(result.message || window.i18n.login_success || 'Login successful', 'success');
                    setTimeout(() => {
                        window.location.href = result.redirect || '/';
                    }, 1000);
                } else {
                    analyticsFormResult('login', false);
                    if (powManager) powManager.refresh().catch(() => {});
                    const message = result.message || window.i18n.login_failed || '登录失败';
                    window.showToast(message, 'error', 8000, result.errorCode || 'WB-UI-AUTH-LOGIN-001');
                    if (errorDiv) {
                        errorDiv.textContent = window.formatErrorMessage
                            ? window.formatErrorMessage(message, result.errorCode || 'WB-UI-AUTH-LOGIN-001')
                            : message;
                        errorDiv.classList.remove('hidden');
                    }
                }
            } catch (err) {
                analyticsFormResult('login', false);
                if (powManager) powManager.refresh().catch(() => {});
                const message = (err && err.message && err.message !== 'Failed to fetch')
                    ? err.message
                    : (window.i18n.network_error || '登录请求失败，网络连接异常');
                window.showToast(message, 'error', 8000, 'WB-UI-AUTH-LOGIN-002');
                if (errorDiv) {
                    errorDiv.textContent = window.formatErrorMessage
                        ? window.formatErrorMessage(message, 'WB-UI-AUTH-LOGIN-002')
                        : message;
                    errorDiv.classList.remove('hidden');
                }
            } finally {
                // Reset loading state ONLY if NOT redirecting
                window.setLoading(submitBtn, false, { stayDisabled: isRedirecting });
            }

            return false;
        };
    }

    function bindSubscriptions() {
        const form = document.getElementById('subscriptionForm');
        if (!form || form.dataset.bound === 'true') return;
        form.dataset.bound = 'true';
        const articleUpdates = document.getElementById('subscribeArticleUpdates');
        const promotions = document.getElementById('subscribePromotions');
        const hint = document.getElementById('subscriptionVerificationHint');
        const saveButton = form.querySelector('button[type="submit"]');
        fetch('/user/api/subscriptions')
            .then(response => response.json())
            .then(result => {
                if (!result.success) throw new Error(result.message || '订阅偏好加载失败');
                articleUpdates.checked = result.data.subscribeArticleUpdates === true;
                promotions.checked = result.data.subscribePromotions === true;
                if (result.data.emailVerified !== true) {
                    articleUpdates.disabled = true;
                    promotions.disabled = true;
                    if (saveButton) saveButton.disabled = true;
                    hint.textContent = '请先完成邮箱验证后再管理订阅。';
                    const resendBtn = document.getElementById('resendVerificationInCenterBtn');
                    if (resendBtn) {
                        resendBtn.classList.remove('hidden');
                        if (resendBtn.dataset.bound !== 'true') {
                            resendBtn.dataset.bound = 'true';
                            resendBtn.onclick = async () => {
                                const email = resendBtn.dataset.userEmail || document.querySelector('[data-user-email]')?.textContent?.trim() || '';
                                if (!email) {
                                    window.showToast?.('未找到当前账号邮箱', 'error');
                                    return;
                                }
                                window.setLoading(resendBtn, true, {text: '发送中...'});
                                try {
                                    const res = await fetch('/user/api/resend-verification', {
                                        method: 'POST',
                                        headers: {
                                            'Content-Type': 'application/x-www-form-urlencoded',
                                            'X-XSRF-TOKEN': window.getCsrfToken()
                                        },
                                        body: new URLSearchParams({email}).toString()
                                    });
                                    const data = await res.json();
                                    window.showToast?.(data.message || '验证邮件已发送', data.success ? 'success' : 'error');
                                } catch (_) {
                                    window.showToast?.('发送验证邮件失败，请稍后重试', 'error');
                                } finally {
                                    window.setLoading(resendBtn, false);
                                }
                            };
                        }
                    }
                }
            })
            .catch(error => {
                hint.textContent = window.formatErrorMessage
                    ? window.formatErrorMessage(error.message || '订阅偏好加载失败，请刷新重试。',
                        window.getErrorCode?.(error.message, 'WB-UI-USER-SUBSCRIPTIONS-LOAD-001'))
                    : (error.message || '订阅偏好加载失败，请刷新重试。');
                hint.classList.add('text-red-400');
            });
        form.onsubmit = async function (event) {
            event.preventDefault();
            window.setLoading(saveButton, true, {text: '保存中...'});
            try {
                const response = await fetch('/user/api/subscriptions', {
                    method: 'POST',
                    headers: {'Content-Type': 'application/json', 'X-XSRF-TOKEN': window.getCsrfToken()},
                    body: JSON.stringify({
                        subscribeArticleUpdates: articleUpdates.checked,
                        subscribePromotions: promotions.checked
                    })
                });
                const result = await response.json();
                if (!response.ok || !result.success) throw new Error(result.message || '订阅偏好保存失败');
                analyticsFormResult('subscription-preferences', true);
                window.showToast('订阅偏好已保存', 'success');
            } catch (error) {
                analyticsFormResult('subscription-preferences', false);
                window.showToast(error.message || '订阅偏好保存失败，请稍后重试', 'error', 8000,
                    'WB-UI-USER-SUBSCRIPTIONS-001');
            } finally {
                window.setLoading(saveButton, false);
            }
        };
    }

    function bindRepostLicenses() {
        const list = document.getElementById('repostLicenseList');
        if (!list || list.dataset.bound === 'true') return;
        list.dataset.bound = 'true';
        const notice = document.getElementById('repostBanNotice');
        const feedback = document.getElementById('repostLicenseFeedback');
        const refresh = document.getElementById('repostLicenseRefresh');
        const lang = document.documentElement.lang || '';
        const label = (key, fallback) => window.wbT('js.' + key, fallback);
        const colon = /^en/i.test(lang) ? ': ' : '：';
        let busy = false;

        const showFeedback = (message, error = false) => {
            if (!feedback) return;
            feedback.textContent = message || '';
            feedback.classList.toggle('hidden', !message);
            feedback.classList.toggle('border-red-500/40', error);
            feedback.classList.toggle('text-red-400', error);
            feedback.classList.toggle('border-green-500/40', !error);
            feedback.classList.toggle('text-green-400', !error);
        };

        const redirectToLogin = () => {
            const target = window.location.pathname + window.location.search;
            window.location.href = '/user/login?redirect=' + encodeURIComponent(target);
        };

        const makeField = (name, value) => {
            if (value === null || value === undefined || value === '') return null;
            const row = document.createElement('p');
            row.className = 'break-all text-gray-500';
            const key = document.createElement('span');
            key.className = 'text-gray-400';
            key.textContent = name + colon;
            row.appendChild(key);
            row.appendChild(document.createTextNode(String(value)));
            return row;
        };

        const makeButton = (text, className, handler) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = className;
            button.textContent = text;
            button.addEventListener('click', handler);
            return button;
        };

        const copyText = async (text) => {
            if (navigator.clipboard && window.isSecureContext) {
                await navigator.clipboard.writeText(text);
                return;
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
            if (!copied) throw new Error('clipboard copy failed');
        };

        const copyAttribution = async (item) => {
            if (busy) return;
            busy = true;
            try {
                const response = await fetch(
                    '/api/user/repost/licenses/' + encodeURIComponent(item.id) +
                    '/copy?lang=' + encodeURIComponent(lang),
                    {headers: {'Accept': 'application/json'}, credentials: 'same-origin'}
                );
                if (response.status === 401) {
                    redirectToLogin();
                    return;
                }
                const result = await response.json();
                if (!response.ok || !result.success) {
                    throw new Error(result.message || label('user_repost_copy_failed', '获取转载说明失败'));
                }
                const markdown = result.data?.markdown || result.data?.copy?.markdown || '';
                if (!markdown) throw new Error(label('user_repost_copy_failed', '获取转载说明失败'));
                await window.showModal({
                    title: label('user_repost_copy_title', '转载说明'),
                    message: markdown,
                    showCancel: false
                });
                try {
                    await copyText(markdown);
                    showFeedback(label('user_repost_copied', '转载说明已复制'));
                } catch (copyError) {
                    showFeedback(label('user_repost_copy_manual', '复制失败，请手动复制上面的转载说明'), true);
                }
            } catch (error) {
                showFeedback(error.message || label('user_repost_copy_failed', '获取转载说明失败'), true);
            } finally {
                busy = false;
            }
        };

        const editLicense = async (item) => {
            const nextUrl = await window.showModal({
                title: label('user_repost_edit', '修改转载地址'),
                message: label('user_repost_edit_prompt', '请输入新的转载页面 URL'),
                type: 'prompt',
                defaultValue: item.targetUrl || 'https://',
                showCancel: true
            });
            if (typeof nextUrl !== 'string' || !nextUrl.trim() || nextUrl.trim() === item.targetUrl) return;
            if (busy) return;
            busy = true;
            try {
                const response = await fetch('/api/user/repost/licenses/' + encodeURIComponent(item.id), {
                    method: 'PUT',
                    headers: {
                        'Content-Type': 'application/json',
                        'Accept': 'application/json',
                        'X-XSRF-TOKEN': window.getCsrfToken()
                    },
                    credentials: 'same-origin',
                    body: JSON.stringify({targetUrl: nextUrl.trim(), language: lang})
                });
                if (response.status === 401) {
                    redirectToLogin();
                    return;
                }
                const result = await response.json();
                if (!response.ok || !result.success) {
                    throw new Error(result.message || label('user_repost_edit_failed', '修改失败'));
                }
                showFeedback(label('user_repost_edit_success', '转载地址已更新'));
                await load();
            } catch (error) {
                showFeedback(error.message || label('user_repost_edit_failed', '修改失败'), true);
            } finally {
                busy = false;
            }
        };

        const revokeLicense = async (item) => {
            if (busy) return;
            const confirmed = await window.showModal({
                title: label('user_repost_revoke', '撤销授权'),
                message: label('user_repost_revoke_confirm', '确定撤销该转载授权吗？撤销后相关链接将失效。'),
                showCancel: true
            });
            if (!confirmed) return;
            busy = true;
            try {
                const response = await fetch(
                    '/api/user/repost/licenses/' + encodeURIComponent(item.id) +
                    '/revoke?lang=' + encodeURIComponent(lang),
                    {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            'Accept': 'application/json',
                            'X-XSRF-TOKEN': window.getCsrfToken()
                        },
                        credentials: 'same-origin',
                        body: JSON.stringify({})
                    }
                );
                if (response.status === 401) {
                    redirectToLogin();
                    return;
                }
                const result = await response.json();
                if (!response.ok || !result.success) {
                    throw new Error(result.message || label('user_repost_revoke_failed', '撤销失败'));
                }
                showFeedback(label('user_repost_revoke_success', '已撤销授权'));
                await load();
            } catch (error) {
                showFeedback(error.message || label('user_repost_revoke_failed', '撤销失败'), true);
            } finally {
                busy = false;
            }
        };

        const renderItem = (item) => {
            const card = document.createElement('div');
            card.className = 'space-y-2 rounded-xl border border-[var(--border)] bg-[var(--bg)]/40 p-4';

            const head = document.createElement('div');
            head.className = 'flex flex-wrap items-center gap-2';
            const link = document.createElement('a');
            link.href = '/post/' + encodeURIComponent(item.postSlug || '');
            link.className = 'font-bold text-main hover:underline';
            link.textContent = item.postTitle || item.postSlug || label('user_repost_no_article', '文章已不可用');
            head.appendChild(link);

            const status = document.createElement('span');
            status.className = item.status === 1
                ? 'rounded-full border border-green-500/40 bg-green-500/10 px-2 py-0.5 text-xs text-green-400'
                : 'rounded-full border border-gray-500/40 bg-gray-500/10 px-2 py-0.5 text-xs text-gray-400';
            status.textContent = item.status === 1
                ? label('user_repost_active', '有效')
                : label('user_repost_revoked', '已撤销');
            head.appendChild(status);
            card.appendChild(head);

            const code = document.createElement('p');
            code.className = 'font-mono text-xs text-gray-400';
            code.textContent = label('user_repost_code', '授权码') + colon + (item.code || '');
            card.appendChild(code);

            [
                makeField(label('user_repost_target', '转载页面'), item.targetUrl),
                makeField(label('user_repost_domain', '授权域名'), item.allowedDomain),
                makeField(label('user_repost_created', '创建时间'), item.createdAt ? (window.formatWindBlogTimestamp ? window.formatWindBlogTimestamp(item.createdAt) : new Date(item.createdAt).toLocaleString(document.documentElement.lang || 'zh-CN')) : ''),
                makeField(label('user_repost_original_visits', '原文访问'), item.originalClicks ?? 0),
                makeField(label('user_repost_go_clicks', '商业链接点击'), item.goClicks ?? 0)
            ].forEach(node => { if (node) card.appendChild(node); });

            const actions = document.createElement('div');
            actions.className = 'flex flex-wrap gap-2 pt-1';
            if (item.status === 1) {
                actions.appendChild(makeButton(
                    label('user_repost_edit', '修改转载地址'),
                    'rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs hover:border-[var(--accent)]',
                    () => editLicense(item)
                ));
                actions.appendChild(makeButton(
                    label('user_repost_copy', '查看/复制转载说明'),
                    'rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-bold text-[var(--accent-foreground)]',
                    () => copyAttribution(item)
                ));
                actions.appendChild(makeButton(
                    label('user_repost_revoke', '撤销授权'),
                    'rounded-lg border border-red-500/40 px-3 py-1.5 text-xs text-red-400 hover:bg-red-500/10',
                    () => revokeLicense(item)
                ));
            }
            if (actions.children.length > 0) card.appendChild(actions);
            return card;
        };

        const render = (data) => {
            list.replaceChildren();
            if (notice) {
                if (data.repostBanned) {
                    notice.textContent = label('user_repost_banned_notice', '当前账号已被限制转载权限。') +
                        (data.repostBanReason ? ' ' + data.repostBanReason : '');
                    notice.classList.remove('hidden');
                } else {
                    notice.classList.add('hidden');
                }
            }
            const items = Array.isArray(data.items) ? data.items : [];
            if (items.length === 0) {
                const empty = document.createElement('p');
                empty.className = 'text-gray-500';
                empty.textContent = label('user_repost_empty', '暂无转载授权');
                list.appendChild(empty);
                return;
            }
            items.forEach(item => list.appendChild(renderItem(item)));
        };

        const load = async () => {
            list.textContent = label('user_repost_loading', '正在加载转载授权…');
            try {
                const response = await fetch(
                    '/api/user/repost/licenses?page=1&pageSize=100&lang=' + encodeURIComponent(lang),
                    {headers: {'Accept': 'application/json'}, credentials: 'same-origin'}
                );
                if (response.status === 401) {
                    redirectToLogin();
                    return;
                }
                const result = await response.json();
                if (!response.ok || !result.success) {
                    throw new Error(result.message || label('user_repost_load_failed', '转载授权加载失败'));
                }
                render(result.data || {});
            } catch (error) {
                list.textContent = '';
                showFeedback(error.message || label('user_repost_load_failed', '转载授权加载失败'), true);
            }
        };

        if (refresh && refresh.dataset.bound !== 'true') {
            refresh.dataset.bound = 'true';
            refresh.addEventListener('click', load);
        }
        load();
    }

    function bindUserTabs() {
        const tabs = Array.from(document.querySelectorAll('[data-user-tab]'));
        const panels = Array.from(document.querySelectorAll('[data-user-tab-panel]'));
        if (!tabs.length || !panels.length) return;

        const available = new Set(tabs.map(tab => tab.dataset.userTab));
        const activate = (requested, updateHash) => {
            const tab = available.has(requested) ? requested : 'overview';
            tabs.forEach(button => {
                const selected = button.dataset.userTab === tab;
                button.setAttribute('aria-selected', String(selected));
                button.classList.toggle('is-active', selected);
            });
            panels.forEach(panel => {
                panel.classList.toggle('hidden', panel.dataset.userTabPanel !== tab);
            });
            if (updateHash) {
                const url = new URL(window.location.href);
                url.hash = 'user-tab-' + tab;
                window.history.replaceState(window.history.state, '', url.href);
            }
        };

        tabs.forEach(button => {
            if (button.dataset.bound === 'true') return;
            button.dataset.bound = 'true';
            button.onclick = () => activate(button.dataset.userTab, true);
        });
        document.querySelectorAll('[data-user-tab-target]').forEach(link => {
            if (link.dataset.bound === 'true') return;
            link.dataset.bound = 'true';
            link.onclick = (event) => {
                event.preventDefault();
                const target = link.dataset.userTabTarget;
                activate(target, true);
                document.getElementById('user-tab-' + target)?.scrollIntoView({behavior: 'smooth', block: 'start'});
            };
        });

        const hash = window.location.hash.replace(/^#/, '');
        activate(hash.startsWith('user-tab-') ? hash.substring('user-tab-'.length) : 'overview', false);
    }

    function bindAccountSettings() {
        const emailForm = document.getElementById('changeEmailForm');
        const passwordForm = document.getElementById('changePasswordForm');

        if (emailForm && emailForm.dataset.bound !== 'true') {
            emailForm.dataset.bound = 'true';
            emailForm.onsubmit = async (event) => {
                event.preventDefault();
                const button = emailForm.querySelector('button[type="submit"]');
                window.setLoading(button, true, {text: '发送中...'});
                try {
                    const response = await fetch('/user/api/account/email', {
                        method: 'POST',
                        headers: {'Content-Type': 'application/json', 'X-XSRF-TOKEN': window.getCsrfToken()},
                        body: JSON.stringify({
                            currentPassword: document.getElementById('changeEmailCurrentPassword')?.value || '',
                            newEmail: document.getElementById('changeEmailNewEmail')?.value || ''
                        })
                    });
                    const result = await response.json();
                    if (!response.ok || !result.success) throw new Error(result.message || '邮箱换绑失败');
                    document.querySelectorAll('[data-user-email]').forEach(node => node.textContent = result.email || '');
                    emailForm.reset();
                    analyticsFormResult('change-email', true);
                    window.showToast(result.message || '验证邮件已发送', 'success');
                } catch (error) {
                    analyticsFormResult('change-email', false);
                    window.showToast(error.message || '邮箱换绑失败，请稍后重试', 'error', 8000,
                        'WB-UI-USER-EMAIL-001');
                } finally {
                    window.setLoading(button, false);
                }
            };
        }

        if (passwordForm && passwordForm.dataset.bound !== 'true') {
            passwordForm.dataset.bound = 'true';
            passwordForm.onsubmit = async (event) => {
                event.preventDefault();
                const button = passwordForm.querySelector('button[type="submit"]');
                window.setLoading(button, true, {text: '保存中...'});
                try {
                    const response = await fetch('/user/api/account/password', {
                        method: 'POST',
                        headers: {'Content-Type': 'application/json', 'X-XSRF-TOKEN': window.getCsrfToken()},
                        body: JSON.stringify({
                            currentPassword: document.getElementById('changePasswordCurrent')?.value || '',
                            newPassword: document.getElementById('changePasswordNew')?.value || '',
                            confirmPassword: document.getElementById('changePasswordConfirm')?.value || ''
                        })
                    });
                    const result = await response.json();
                    if (!response.ok || !result.success) throw new Error(result.message || '密码修改失败');
                    passwordForm.reset();
                    analyticsFormResult('change-password', true);
                    window.showToast(result.message || '密码修改成功', 'success');
                } catch (error) {
                    analyticsFormResult('change-password', false);
                    window.showToast(error.message || '密码修改失败，请稍后重试', 'error', 8000,
                        'WB-UI-USER-PASSWORD-001');
                } finally {
                    window.setLoading(button, false);
                }
            };
        }
    }

    function bindFavoriteButton() {
        const button = document.getElementById('favoritePostBtn');
        if (!button || button.dataset.bound === 'true') return;
        button.dataset.bound = 'true';
        const slug = button.dataset.postSlug;
        const label = button.querySelector('[data-favorite-label]');
        const icon = button.querySelector('span[aria-hidden="true"]');
        if (!slug) return;

        const setState = (favorited) => {
            button.setAttribute('aria-pressed', String(favorited));
            button.classList.toggle('bg-accent/10', favorited);
            if (label) label.textContent = favorited ? '已收藏' : '收藏文章';
            if (icon) icon.textContent = favorited ? '★' : '☆';
        };

        fetch('/api/user/favorites/post/' + encodeURIComponent(slug) + '/status')
            .then(response => response.ok ? response.json() : null)
            .then(result => {
                if (result && result.success) setState(result.favorited === true);
            })
            .catch(() => {});

        button.onclick = async function () {
            if (button.disabled) return;
            const favorited = button.getAttribute('aria-pressed') === 'true';
            button.disabled = true;
            try {
                const response = await fetch('/api/user/favorites/post/' + encodeURIComponent(slug), {
                    method: favorited ? 'DELETE' : 'POST',
                    headers: {'X-XSRF-TOKEN': window.getCsrfToken()}
                });
                const result = await response.json();
                if (response.status === 401) {
                    const redirect = window.location.pathname + window.location.search + window.location.hash;
                    window.location.href = '/user/login?redirect=' + encodeURIComponent(redirect);
                    return;
                }
                if (!response.ok || !result.success) throw new Error(result.message || '收藏操作失败');
                setState(result.favorited === true);
                window.showToast(result.favorited ? '已加入收藏' : '已取消收藏', 'success');
            } catch (error) {
                window.showToast(error.message || '收藏操作失败，请稍后重试', 'error', 8000,
                    'WB-UI-USER-FAVORITE-001');
            } finally {
                button.disabled = false;
            }
        };
    }

    function bindUserPosts() {
        const form = document.getElementById('userPostForm');
        const list = document.getElementById('userPostList');
        if (!form || !list || form.dataset.bound === 'true') return;
        form.dataset.bound = 'true';
        const idInput = document.getElementById('userPostId');
        const titleInput = document.getElementById('userPostTitle');
        const slugInput = document.getElementById('userPostSlug');
        const summaryInput = document.getElementById('userPostSummary');
        const contentInput = document.getElementById('userPostContent');
        const saveButton = document.getElementById('saveUserPost');
        const submitButton = document.getElementById('submitUserPost');
        const resetButton = document.getElementById('resetUserPost');
        const feedback = document.getElementById('userPostFeedback');

        const showFeedback = (message, error, errorCode = 'WB-UI-USER-POST-001') => {
            if (!feedback) return;
            feedback.textContent = error && window.formatErrorMessage
                ? window.formatErrorMessage(message || '用户文章操作失败', errorCode)
                : (message || '');
            feedback.classList.remove('hidden', 'border-green-500/30', 'text-green-400', 'border-red-500/30', 'text-red-400');
            feedback.classList.add(error ? 'border-red-500/30' : 'border-green-500/30');
            feedback.classList.add(error ? 'text-red-400' : 'text-green-400');
        };

        const resetForm = () => {
            idInput.value = '';
            titleInput.value = '';
            slugInput.value = '';
            summaryInput.value = '';
            contentInput.value = '';
            showFeedback('', false);
            if (feedback) feedback.classList.add('hidden');
        };

        const statusName = (status) => ({0: '草稿', 1: '已发布', 2: '已归档', 3: '待审核'}[status] || '未知状态');

        const loadPosts = async () => {
            try {
                const response = await fetch('/user/api/posts');
                const result = await response.json();
                if (!response.ok) throw new Error(result.message || '投稿列表加载失败');
                list.replaceChildren();
                if (!result.length) {
                    list.textContent = '还没有投稿，先写下第一篇文章吧。';
                    return;
                }
                result.forEach((post) => {
                    const item = document.createElement('button');
                    item.type = 'button';
                    item.className = 'w-full text-left rounded border border-[var(--border)] px-3 py-3 hover:border-[var(--accent)] transition-colors';
                    const title = document.createElement('div');
                    title.className = 'font-medium';
                    title.textContent = post.title || post.slug;
                    const meta = document.createElement('div');
                    meta.className = 'mt-1 text-xs text-gray-500';
                    meta.textContent = statusName(post.status) + ' · ' + (post.reviewNote || '点击编辑');
                    item.append(title, meta);
                    item.onclick = async () => {
                        try {
                            const detailResponse = await fetch('/user/api/posts/' + post.id);
                            const detail = await detailResponse.json();
                            if (!detailResponse.ok) throw new Error(detail.message || '投稿加载失败');
                            idInput.value = detail.id;
                            titleInput.value = detail.title || '';
                            slugInput.value = detail.slug || '';
                            summaryInput.value = detail.summary || '';
                            contentInput.value = detail.contentMarkdown || '';
                            showFeedback(detail.statusName === 'DRAFT' ? '已载入草稿' : '已载入文章；待审核或已发布文章不能直接保存', false);
                        } catch (error) {
                            showFeedback(error.message || '投稿加载失败', true, 'WB-UI-USER-POST-LOAD-001');
                        }
                    };
                    list.appendChild(item);
                });
            } catch (error) {
                list.textContent = window.formatErrorMessage
                    ? window.formatErrorMessage(error.message || '投稿列表加载失败，请刷新重试。',
                        window.getErrorCode?.(error.message, 'WB-UI-USER-POST-LIST-001'))
                    : (error.message || '投稿列表加载失败，请刷新重试。');
            }
        };

        const payload = () => ({
            title: titleInput.value.trim(),
            slug: slugInput.value.trim(),
            summary: summaryInput.value.trim(),
            contentMarkdown: contentInput.value
        });

        const saveDraft = async (notify) => {
            const id = idInput.value;
            const method = id ? 'PUT' : 'POST';
            const endpoint = id ? '/user/api/posts/' + id : '/user/api/posts';
            const response = await fetch(endpoint, {
                method,
                headers: {'Content-Type': 'application/json', 'X-XSRF-TOKEN': window.getCsrfToken()},
                body: JSON.stringify(payload())
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.message || '草稿保存失败');
            idInput.value = result.id;
            slugInput.value = result.slug || slugInput.value;
            if (notify) window.showToast('草稿已保存', 'success');
            await loadPosts();
            return result;
        };

        form.onsubmit = async (event) => {
            event.preventDefault();
            window.setLoading(saveButton, true, {text: '保存中...'});
            try {
                await saveDraft(true);
                analyticsFormResult('user-post-editor', true);
                showFeedback('草稿已保存，可以继续编辑或提交审核。', false);
            } catch (error) {
                analyticsFormResult('user-post-editor', false);
                showFeedback(error.message || '草稿保存失败', true, 'WB-UI-USER-POST-SAVE-001');
            } finally {
                window.setLoading(saveButton, false);
            }
        };

        submitButton.onclick = async () => {
            window.setLoading(submitButton, true, {text: '提交中...'});
            try {
                if (!idInput.value) await saveDraft(false);
                const response = await fetch('/user/api/posts/' + idInput.value + '/submit', {
                    method: 'POST', headers: {'X-XSRF-TOKEN': window.getCsrfToken()}
                });
                const result = await response.json();
                if (!response.ok) throw new Error(result.message || '提交审核失败');
                analyticsFormResult('user-post-editor', true);
                window.showToast('文章已提交审核', 'success');
                showFeedback('已提交审核，审核结果会通过站内通知告知你。', false);
                await loadPosts();
            } catch (error) {
                analyticsFormResult('user-post-editor', false);
                showFeedback(error.message || '提交审核失败', true, 'WB-UI-USER-POST-REVIEW-001');
            } finally {
                window.setLoading(submitButton, false);
            }
        };

        resetButton.onclick = resetForm;
        loadPosts();
    }

    function bindFavoriteList() {
        const list = document.getElementById('favoritePostsList');
        if (!list || list.dataset.bound === 'true') return;
        list.dataset.bound = 'true';
        fetch('/api/user/favorites?page=1&pageSize=50')
            .then(response => response.json().then(result => ({response, result})))
            .then(({response, result}) => {
                if (!response.ok || !result.success) throw new Error(result.message || '收藏加载失败');
                list.replaceChildren();
                if (!result.data || !result.data.length) {
                    list.textContent = '还没有收藏文章。';
                    return;
                }
                result.data.forEach((post) => {
                    const link = document.createElement('a');
                    link.href = '/post/' + encodeURIComponent(post.slug);
                    link.className = 'block rounded border border-[var(--border)] px-3 py-3 hover:border-[var(--accent)] transition-colors';
                    link.textContent = post.title || post.slug;
                    list.appendChild(link);
                });
            })
            .catch(error => {
                list.textContent = window.formatErrorMessage
                    ? window.formatErrorMessage(error.message || '收藏加载失败，请刷新重试。',
                        window.getErrorCode?.(error.message, 'WB-UI-USER-FAVORITES-LOAD-001'))
                    : (error.message || '收藏加载失败，请刷新重试。');
            });
    }

    function bindUserNotifications() {
        const list = document.getElementById('userNotificationsList');
        const unreadCount = document.getElementById('notificationUnreadCount');
        const readAllButton = document.getElementById('markAllNotificationsRead');
        if (!list || list.dataset.bound === 'true') return;
        list.dataset.bound = 'true';

        const load = () => fetch('/user/api/notifications?page=1&pageSize=50')
            .then(response => response.json().then(result => ({response, result})))
            .then(({response, result}) => {
                if (!response.ok || !result.success) throw new Error(result.message || '通知加载失败');
                unreadCount.textContent = result.unread ? '(' + result.unread + ' 未读)' : '';
                list.replaceChildren();
                if (!result.data || !result.data.length) {
                    list.textContent = '暂无通知。';
                    return;
                }
                result.data.forEach((notification) => {
                    const item = document.createElement('div');
                    item.className = 'rounded border px-3 py-3 cursor-pointer hover:border-[var(--accent)] transition-colors ' + (notification.readAt ? 'border-[var(--border)]' : 'border-[var(--accent)]/50');
                    const title = document.createElement('div');
                    title.className = 'font-medium text-[var(--text)]';
                    title.textContent = notification.title;
                    const body = document.createElement('div');
                    body.className = 'mt-1 text-gray-400';
                    body.textContent = notification.body;
                    item.append(title, body);
                    item.onclick = async () => {
                        await fetch('/user/api/notifications/' + notification.id + '/read', {method: 'POST', headers: {'X-XSRF-TOKEN': window.getCsrfToken()}});
                        if (notification.targetUrl && notification.targetUrl.startsWith('/')) window.location.href = notification.targetUrl;
                        else await load();
                    };
                    list.appendChild(item);
                });
            })
            .catch(error => {
                list.textContent = window.formatErrorMessage
                    ? window.formatErrorMessage(error.message || '通知加载失败，请刷新重试。',
                        window.getErrorCode?.(error.message, 'WB-UI-USER-NOTIFICATIONS-LOAD-001'))
                    : (error.message || '通知加载失败，请刷新重试。');
            });

        if (readAllButton) {
            readAllButton.onclick = async () => {
                await fetch('/user/api/notifications/read-all', {method: 'POST', headers: {'X-XSRF-TOKEN': window.getCsrfToken()}});
                await load();
            };
        }
        load();
    }

    function bindRegisterForm() {
        const form = document.getElementById('registerForm');
        const errorDiv = document.getElementById('errorMessage');
        const statusDiv = document.getElementById('registerPowStatus');
        const password = document.getElementById('password');
        const confirmPassword = document.getElementById('confirmPassword');
        const submitBtn = document.getElementById('registerSubmit');

        if (!form) return;

        const powManager = createFormPowManager('register', statusDiv, submitBtn);
        if (powManager) {
            powManager.ensure().catch(() => {});
            form.addEventListener('focusin', () => powManager.ensure().catch(() => {}), { passive: true });
        }

        form.onsubmit = async function (e) {
            e.preventDefault();
            e.stopPropagation();

            if (errorDiv) errorDiv.classList.add('hidden');

            if (password && confirmPassword && password.value !== confirmPassword.value) {
                const msg = window.i18n.password_mismatch || 'Passwords do not match';
                window.showToast(msg, 'error', 8000, 'WB-AUTH-REGISTER-003');
                if (errorDiv) {
                    errorDiv.textContent = window.formatErrorMessage
                        ? window.formatErrorMessage(msg, 'WB-AUTH-REGISTER-003')
                        : msg;
                    errorDiv.classList.remove('hidden');
                }
                return false;
            }

            // Loading state
            window.setLoading(submitBtn, true);

            // 将表单数据转换为 URLSearchParams
            const formData = new URLSearchParams();
            const inputs = form.querySelectorAll('input[name]');
            inputs.forEach(input => {
                if (input.type !== 'checkbox' || input.checked) {
                    formData.append(input.name, input.value);
                }
            });

            let isRedirecting = false;
            try {
                if (powManager) {
                    const proof = await powManager.acquire();
                    formData.set('challengeId', proof.challengeId);
                    formData.set('powNonce', proof.powNonce);
                }

                const response = await fetch('/user/api/register', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded',
                        'X-XSRF-TOKEN': window.getCsrfToken()
                    },
                    body: formData.toString()
                });

                const result = await response.json();

                if (result.success) {
                    analyticsFormResult('register', true);
                    isRedirecting = true;
                    window.showToast(result.message || window.i18n.register_success || 'Registration successful', 'success');
                    // 延迟跳转，让用户看到成功提示
                    setTimeout(() => {
                        window.location.href = result.redirect || '/';
                    }, 1500);
                } else {
                    analyticsFormResult('register', false);
                    if (powManager) powManager.refresh().catch(() => {});
                    const message = result.message || window.i18n.register_failed || '注册失败';
                    window.showToast(message, 'error', 8000, result.errorCode || 'WB-UI-AUTH-REGISTER-001');
                    if (errorDiv) {
                        errorDiv.textContent = window.formatErrorMessage
                            ? window.formatErrorMessage(message, result.errorCode || 'WB-UI-AUTH-REGISTER-001')
                            : message;
                        errorDiv.classList.remove('hidden');
                    }
                }
            } catch (err) {
                analyticsFormResult('register', false);
                if (powManager) powManager.refresh().catch(() => {});
                const message = (err && err.message && err.message !== 'Failed to fetch')
                    ? err.message
                    : (window.i18n.network_error || '注册请求失败，网络连接异常');
                window.showToast(message, 'error', 8000, 'WB-UI-AUTH-REGISTER-009');
                if (errorDiv) {
                    errorDiv.textContent = window.formatErrorMessage
                        ? window.formatErrorMessage(message, 'WB-UI-AUTH-REGISTER-009')
                        : message;
                    errorDiv.classList.remove('hidden');
                }
            } finally {
                // Reset loading state if not redirecting (failed)
                window.setLoading(submitBtn, false, { stayDisabled: isRedirecting });
            }

            return false;
        };
    }

    // --- 用户中心钱包与积分记录逻辑 ---
    var walletCurrentPage = 1;
    var walletPageSize = 10;
    var walletTotalItems = 0;

    async function loadTransactions(page) {
        var list = document.getElementById('transactions-list');
        if (!list) return;

        list.innerHTML = '<div class="flex flex-col items-center justify-center py-20 gap-4"><span class="spinner w-8 h-8 text-accent"></span><p class="text-sm text-meta animate-pulse">正在获取数据...</p></div>';

        try {
            var response = await fetch('/api/user/wallet/transactions?page=' + page + '&pageSize=' + walletPageSize);
            var result = await response.json();

            if (result.success && result.data && result.data.length > 0) {
                walletTotalItems = result.total || 0;
                list.innerHTML = result.data.map(function (t) {
                    var amountColor = t.changeAmount > 0 ? '#10b981' : '#ef4444';
                    var amountBg = t.changeAmount > 0 ? 'rgba(16,185,129,0.1)' : 'rgba(239,68,68,0.1)';
                    var prefix = t.changeAmount > 0 ? '+' : '';
                    var desc = escapeHtml(t.description || t.bizType);
                    var dateStr = window.formatWindBlogTimestamp ? window.formatWindBlogTimestamp(t.createdAt) : new Date(t.createdAt).toLocaleString(document.documentElement.lang || 'zh-CN');

                    return '<div class="group flex justify-between items-center p-4 border border-border/50 bg-bg/20 hover:bg-bg/40 hover:border-accent/30 rounded-xl transition-all duration-300">' +
                        '<div class="flex items-center gap-4">' +
                        '<div class="w-10 h-10 rounded-full flex items-center justify-center font-bold wallet-amount-icon" data-wallet-background="' + amountBg + '" data-wallet-color="' + amountColor + '">' +
                        (t.changeAmount > 0 ? '↑' : '↓') +
                        '</div>' +
                        '<div>' +
                        '<div class="font-bold text-main group-hover:text-accent transition-colors">' + desc + '</div>' +
                        '<div class="text-[11px] text-meta mt-0.5 font-mono">' + escapeHtml(dateStr) + '</div>' +
                        '</div>' +
                        '</div>' +
                        '<div class="text-right">' +
                        '<div class="font-black text-xl tracking-tight wallet-amount-value" data-wallet-color="' + amountColor + '">' + prefix + escapeHtml(t.changeAmount) + '</div>' +
                        '<div class="text-[10px] text-meta font-mono tracking-tighter mt-0.5 opacity-60">BALANCE: ' + escapeHtml(t.balanceAfter) + '</div>' +
                        '</div>' +
                        '</div>';
                }).join('');
                applyWalletColors(list);

                updateWalletPagination();
            } else {
                list.innerHTML = '<div class="text-center py-20"><div class="text-6xl mb-4 opacity-10">∅</div><p class="text-meta font-medium">暂无积分变动记录</p></div>';
                updateWalletPagination();
            }
        } catch (e) {
            const message = window.formatErrorMessage
                ? window.formatErrorMessage('积分记录加载失败，请检查网络连接', 'WB-UI-USER-WALLET-LOAD-001')
                : '积分记录加载失败，请检查网络连接';
            const errorText = document.createElement('p');
            errorText.className = 'text-red-400 text-sm';
            errorText.textContent = message;
            list.replaceChildren();
            const errorContainer = document.createElement('div');
            errorContainer.className = 'text-center py-20';
            const errorIcon = document.createElement('div');
            errorIcon.className = 'text-red-400/20 text-6xl mb-4';
            errorIcon.textContent = '!';
            errorContainer.append(errorIcon, errorText);
            list.appendChild(errorContainer);
        }
    }

    function escapeHtml(value) {
        return String(value == null ? '' : value).replace(/[&<>"']/g, function (character) {
            var entities = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'};
            return entities[character];
        });
    }

    function safeColor(value) {
        var color = String(value || '').trim();
        if (/^#[0-9a-fA-F]{3,8}$/.test(color)) {
            return color;
        }
        return 'var(--accent)';
    }

    function applyWalletColors(container) {
        container.querySelectorAll('[data-wallet-background]').forEach(function (element) {
            element.style.backgroundColor = safeColor(element.dataset.walletBackground);
            element.style.color = safeColor(element.dataset.walletColor);
        });
        container.querySelectorAll('[data-wallet-color]').forEach(function (element) {
            element.style.color = safeColor(element.dataset.walletColor);
        });
    }

    function applyDynamicPublicStyles() {
        document.querySelectorAll('.exp-progress-bar[data-exp-percent]').forEach(function (element) {
            var percent = Number.parseFloat(element.dataset.expPercent);
            if (!Number.isFinite(percent)) {
                percent = 0;
            }
            percent = Math.max(0, Math.min(100, percent));
            element.style.width = percent + '%';
        });
        document.querySelectorAll('[data-backpack-item]').forEach(function (element) {
            element.style.setProperty('--backpack-rarity', safeColor(element.dataset.itemRarity));
        });
    }

    function updateWalletPagination() {
        var prev = document.getElementById('prevPage');
        var next = document.getElementById('nextPage');
        var info = document.getElementById('pageInfo');
        var totalPages = Math.ceil(walletTotalItems / walletPageSize) || 1;

        if (prev) prev.disabled = (walletCurrentPage <= 1);
        if (next) next.disabled = (walletCurrentPage >= totalPages);
        if (info) info.textContent = 'PAGE ' + walletCurrentPage + ' / ' + totalPages;

        var dots = document.getElementById('pageDots');
        if (dots) {
            dots.innerHTML = '';
            for (var i = 1; i <= Math.min(totalPages, 5); i++) {
                var dot = document.createElement('div');
                dot.className = 'w-1 h-1 rounded-full ' + (i === walletCurrentPage ? 'bg-accent w-3' : 'bg-border');
                dot.style.transition = 'all 0.3s ease';
                dots.appendChild(dot);
            }
        }
    }

    function bindUserWallet() {
        var checkInBtn = document.getElementById('checkInBtn');
        var showHistoryBtn = document.getElementById('showHistoryBtn');
        var historyModal = document.getElementById('historyModal');

        if (checkInBtn && checkInBtn.dataset.bound !== 'true') {
            checkInBtn.dataset.bound = 'true';
            var checkInStatusEl = document.getElementById('checkInPowStatus');
            var checkInPowManager = (window.WindBlogPow && typeof window.WindBlogPow.createChallengeManager === 'function')
                ? window.WindBlogPow.createChallengeManager({
                    challengeUrl: '/api/user/wallet/check-in/challenge',
                    button: checkInBtn,
                    onStatus: function (state) {
                        if (!checkInStatusEl) return;
                        if (state === 'preparing') {
                            checkInStatusEl.textContent = window.wbT
                                ? window.wbT('js.pow_preparing', '正在准备安全校验...')
                                : '正在准备安全校验...';
                        } else if (state === 'ready') {
                            checkInStatusEl.textContent = window.wbT
                                ? window.wbT('js.pow_ready', '安全校验已就绪')
                                : '安全校验已就绪';
                        } else if (state === 'error') {
                            checkInStatusEl.textContent = window.wbT
                                ? window.wbT('js.pow_failed', '安全校验准备失败，点击按钮重试')
                                : '安全校验准备失败，点击按钮重试';
                        }
                    }
                })
                : null;

            if (checkInPowManager) {
                checkInPowManager.ensure().catch(function () {});
            }

            checkInBtn.onclick = async function () {
                if (checkInBtn.disabled) return;
                if (checkInPowManager) {
                    var ctrl = checkInPowManager.getButtonController();
                    if (ctrl && ctrl.getState() === 'error') {
                        return;
                    }
                }

                window.setLoading(checkInBtn, true, {text: '签到中...'});
                var checkedIn = false;

                try {
                    var payload = {};
                    if (checkInPowManager) {
                        var proof = await checkInPowManager.acquire();
                        payload.challengeId = proof.challengeId;
                        payload.powNonce = proof.powNonce;
                    }

                    var response = await fetch('/api/user/wallet/check-in', {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            'X-XSRF-TOKEN': window.getCsrfToken()
                        },
                        body: JSON.stringify(payload)
                    });
                    var result = await response.json();

                    if (response.ok && result.success) {
                        checkedIn = true;
                        if (checkInPowManager) {
                            var btnCtrl = checkInPowManager.getButtonController();
                            if (btnCtrl) btnCtrl.destroy();
                        }
                        window.showToast('签到成功！获得积分奖励', 'success');
                        var balanceEl = document.getElementById('userPointsBalance');
                        if (balanceEl && result.newBalance !== undefined) {
                            balanceEl.textContent = result.newBalance;
                        }
                        delete checkInBtn.dataset.powVisualButton;
                        delete checkInBtn.dataset.powState;
                        checkInBtn.className = 'inline-flex cursor-not-allowed items-center gap-2 rounded-lg border border-gray-500/30 bg-gray-500/20 px-5 py-2.5 text-sm text-gray-500';
                        checkInBtn.innerHTML = '✓ 今日已签到';
                        checkInBtn.disabled = true;
                    } else {
                        window.showToast(result.message || '签到失败', 'error', 8000,
                            result.errorCode || 'WB-UI-USER-CHECKIN-001');
                    }
                } catch (e) {
                    var message = (e && e.message && e.message !== 'Failed to fetch')
                        ? e.message
                        : '签到请求失败，网络连接异常';
                    window.showToast(message, 'error', 8000, 'WB-UI-USER-CHECKIN-002');
                } finally {
                    if (!checkedIn) {
                        window.setLoading(checkInBtn, false);
                        if (checkInPowManager) {
                            checkInPowManager.refresh().catch(function () {});
                        }
                    }
                }
            };
        }

        if (showHistoryBtn && historyModal) {
            var overlay = historyModal.querySelector('.modal-overlay');
            var closeBtn = historyModal.querySelector('.modal-close');

            showHistoryBtn.onclick = function () {
                historyModal.classList.remove('hidden');
                void historyModal.offsetWidth;
                historyModal.classList.add('show');
                document.body.style.overflow = 'hidden';
                walletCurrentPage = 1;
                loadTransactions(1);
            };

            var close = function () {
                historyModal.classList.remove('show');
                setTimeout(function () {
                    if (!historyModal.classList.contains('show')) {
                        historyModal.classList.add('hidden');
                    }
                }, 300);
                document.body.style.overflow = '';
            };

            if (overlay) overlay.onclick = close;
            if (closeBtn) closeBtn.onclick = close;
        }

        var prevBtn = document.getElementById('prevPage');
        var nextBtn = document.getElementById('nextPage');
        if (prevBtn) {
            prevBtn.onclick = function () {
                if (walletCurrentPage > 1) {
                    walletCurrentPage--;
                    loadTransactions(walletCurrentPage);
                }
            };
        }
        if (nextBtn) {
            nextBtn.onclick = function () {
                if (walletCurrentPage * walletPageSize < walletTotalItems) {
                    walletCurrentPage++;
                    loadTransactions(walletCurrentPage);
                }
            };
        }

        if (window.location.hash === '#points-history' && showHistoryBtn) {
            showHistoryBtn.click();
        }

        // 背包物品详情
        window.showItemDetails = function (id, name, desc, rarity, type) {
            var modal = document.getElementById('itemModal');
            if (!modal) return;
            var nameEl = document.getElementById('itemModalName');
            var typeEl = document.getElementById('itemModalType');
            var descEl = document.getElementById('itemModalDesc');

            if (nameEl) {
                nameEl.textContent = name;
                nameEl.style.color = rarity;
            }
            if (typeEl) typeEl.textContent = type;
            if (descEl) descEl.textContent = desc || '无详细描述';

            modal.classList.remove('hidden');
            void modal.offsetWidth;
            var container = modal.querySelector('.item-modal-container');
            if (container) {
                container.style.transform = 'translate(-50%, -50%) scale(1)';
                container.style.opacity = '1';
            }

            var closeItem = function () {
                if (container) {
                    container.style.transform = 'translate(-50%, -50%) scale(0.95)';
                    container.style.opacity = '0';
                }
                setTimeout(function () {
                    modal.classList.add('hidden');
                }, 300);
            };

            var itemOverlay = modal.querySelector('.item-modal-overlay');
            var itemClose = modal.querySelector('.item-modal-close');
            if (itemOverlay) itemOverlay.onclick = closeItem;
            if (itemClose) itemClose.onclick = closeItem;

            var useBtn = document.getElementById('itemModalUseBtn');
            if (useBtn) {
                useBtn.disabled = false;
                useBtn.onclick = async function () {
                    if (!id) return;
                    window.setLoading(useBtn, true, {text: '使用中...'});
                    try {
                        const key = (window.crypto && window.crypto.randomUUID)
                            ? window.crypto.randomUUID()
                            : ('use-' + Date.now() + '-' + Math.random().toString(36).slice(2));
                        const res = await fetch('/api/user/inventory/items/' + encodeURIComponent(id) + '/use', {
                            method: 'POST',
                            headers: {
                                'Content-Type': 'application/json',
                                'Idempotency-Key': key,
                                'X-XSRF-TOKEN': window.getCsrfToken()
                            },
                            body: '{}'
                        });
                        const data = await res.json();
                        if (!res.ok || !data.success) {
                            throw new Error(data.message || '使用物品失败');
                        }
                        window.showToast?.(data.message || '物品已使用', 'success');
                        closeItem();
                        document.getElementById('inventoryRefresh')?.click();
                    } catch (err) {
                        window.showToast?.(err.message || '使用物品失败', 'error');
                    } finally {
                        window.setLoading(useBtn, false);
                    }
                };
            }
        };
    }

    function bindPurchasedPosts() {
        const listEl = document.getElementById('purchasedPostsList');
        if (!listEl || listEl.dataset.bound === 'true') return;
        listEl.dataset.bound = 'true';
        fetch('/api/user/purchased-posts', {headers: {'Accept': 'application/json'}})
            .then(r => r.json())
            .then(result => {
                if (!result.success) throw new Error(result.message || '加载失败');
                const items = Array.isArray(result.data) ? result.data : [];
                if (items.length === 0) {
                    listEl.innerHTML = '<p class="text-sm text-gray-500">暂无已购文章或解锁记录。</p>';
                    return;
                }
                listEl.replaceChildren();
                items.forEach(item => {
                    const card = document.createElement('a');
                    card.href = '/posts/' + encodeURIComponent(item.slug);
                    card.className = 'flex items-center justify-between gap-4 rounded-xl border border-[var(--border)] bg-[var(--bg)]/60 p-4 transition-colors hover:border-[var(--accent)]';
                    const left = document.createElement('div');
                    left.className = 'min-w-0';
                    const title = document.createElement('div');
                    title.className = 'truncate font-semibold text-main';
                    title.textContent = item.title || item.slug;
                    const meta = document.createElement('div');
                    meta.className = 'mt-1 text-xs text-gray-500';
                    const scope = item.blockId ? ('解锁区块 ' + item.blockId) : '全文解锁';
                    meta.textContent = `${scope} · ${item.pointsPaid || 0} 积分`;
                    left.append(title, meta);
                    const arrow = document.createElement('span');
                    arrow.className = 'shrink-0 text-xs text-[var(--accent)]';
                    arrow.textContent = '阅读 →';
                    card.append(left, arrow);
                    listEl.appendChild(card);
                });
            })
            .catch(err => {
                listEl.textContent = err.message || '加载已购文章失败，请刷新重试。';
                listEl.classList.add('text-red-400');
            });
    }

    async function compressAvatarFile(file) {
        const MAX_BYTES = 2 * 1024 * 1024;
        if (!file || !file.type || !file.type.startsWith('image/')) {
            throw new Error('请选择有效的图片文件');
        }
        let bitmap = null;
        let objectUrl = null;
        try {
            if (typeof createImageBitmap === 'function') {
                bitmap = await createImageBitmap(file);
            } else {
                objectUrl = URL.createObjectURL(file);
                bitmap = await new Promise((resolve, reject) => {
                    const img = new Image();
                    img.onload = () => resolve(img);
                    img.onerror = () => reject(new Error('图片解码失败'));
                    img.src = objectUrl;
                });
            }
            const srcWidth = bitmap.width || bitmap.naturalWidth;
            const srcHeight = bitmap.height || bitmap.naturalHeight;
            if (!srcWidth || !srcHeight) {
                throw new Error('无法读取图片尺寸');
            }

            const steps = [
                {maxDim: 1024, quality: 0.85, mime: 'image/webp'},
                {maxDim: 1024, quality: 0.72, mime: 'image/webp'},
                {maxDim: 800, quality: 0.62, mime: 'image/webp'},
                {maxDim: 640, quality: 0.50, mime: 'image/jpeg'},
                {maxDim: 512, quality: 0.40, mime: 'image/jpeg'},
                {maxDim: 384, quality: 0.35, mime: 'image/jpeg'}
            ];

            for (const step of steps) {
                const scale = Math.min(1, step.maxDim / Math.max(srcWidth, srcHeight));
                const width = Math.max(1, Math.round(srcWidth * scale));
                const height = Math.max(1, Math.round(srcHeight * scale));
                const canvas = document.createElement('canvas');
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');
                if (!ctx) {
                    throw new Error('浏览器不支持 Canvas 压缩');
                }
                ctx.drawImage(bitmap, 0, 0, width, height);
                const blob = await new Promise(resolve => canvas.toBlob(resolve, step.mime, step.quality));
                if (blob && blob.size > 0 && blob.size <= MAX_BYTES) {
                    return blob;
                }
            }
            throw new Error('头像过大：多次压缩后仍超过 2 MiB，请更换更小的图片');
        } finally {
            if (objectUrl) URL.revokeObjectURL(objectUrl);
            if (bitmap && typeof bitmap.close === 'function') bitmap.close();
        }
    }

    function bindProfileEditor() {
        const form = document.getElementById('profileEditForm');
        if (!form || form.dataset.bound === 'true') return;
        form.dataset.bound = 'true';

        const nicknameInput = document.getElementById('profileNickname');
        const bioInput = document.getElementById('profileBio');
        const avatarInput = document.getElementById('profileAvatarInput');
        const avatarHint = document.getElementById('profileAvatarHint');
        const previewBox = document.getElementById('profileAvatarPreviewBox');
        const feedback = document.getElementById('profileEditFeedback');
        const banner = document.getElementById('profileReviewBanner');
        const submitBtn = document.getElementById('saveProfileReviewBtn');

        let compressedBlob = null;
        let avatarError = null;

        const showFeedback = (msg, isError) => {
            if (!feedback) return;
            feedback.textContent = msg;
            feedback.classList.remove('hidden', 'border-red-500/40', 'text-red-400', 'border-emerald-500/40', 'text-emerald-400');
            feedback.classList.add(isError ? 'border-red-500/40' : 'border-emerald-500/40', isError ? 'text-red-400' : 'text-emerald-400');
        };

        const loadReviewStatus = () => {
            fetch('/user/api/profile/review', {cache: 'no-store'})
                .then(r => r.json())
                .then(result => {
                    if (!banner || !result.success || !result.data || !result.data.status) return;
                    const d = result.data;
                    banner.classList.remove('hidden', 'border-amber-500/40', 'bg-amber-500/10', 'text-amber-300',
                        'border-red-500/40', 'bg-red-500/10', 'text-red-300',
                        'border-emerald-500/40', 'bg-emerald-500/10', 'text-emerald-300');
                    banner.replaceChildren();
                    if (d.status === 'PENDING') {
                        banner.classList.add('border-amber-500/40', 'bg-amber-500/10', 'text-amber-300');
                        const title = document.createElement('p');
                        title.className = 'font-semibold';
                        title.textContent = '您有正在审核中的资料变更（全站当前仍展示旧资料）：';
                        banner.appendChild(title);
                        const detail = document.createElement('p');
                        detail.className = 'mt-1 text-xs opacity-90';
                        detail.textContent = `拟修改昵称：${d.newNickname || '(未设置)'} · AI 状态：${d.aiStatus || 'PENDING'}`;
                        banner.appendChild(detail);
                        if (d.hasPendingAvatar) {
                            const wrap = document.createElement('div');
                            wrap.className = 'mt-2 flex items-center gap-2 text-xs';
                            const img = document.createElement('img');
                            img.src = '/user/api/profile/pending-avatar?t=' + Date.now();
                            img.alt = '待审核头像';
                            img.className = 'h-10 w-10 rounded-lg object-cover border border-amber-500/40';
                            wrap.append(img, document.createTextNode('待审核头像预览（仅本人与管理员可见）'));
                            banner.appendChild(wrap);
                        }
                    } else if (d.status === 'REJECTED') {
                        banner.classList.add('border-red-500/40', 'bg-red-500/10', 'text-red-300');
                        banner.textContent = `最近一次资料修改未通过审核：${d.reviewNote || d.aiReason || '请调整后重新提交'}`;
                    } else {
                        banner.classList.add('hidden');
                    }
                })
                .catch(() => {});
        };

        loadReviewStatus();

        if (avatarInput) {
            avatarInput.addEventListener('change', async () => {
                const file = avatarInput.files && avatarInput.files[0];
                compressedBlob = null;
                avatarError = null;
                if (!file) return;
                if (avatarHint) {
                    avatarHint.textContent = '正在压缩头像…';
                    avatarHint.classList.remove('text-red-400');
                }
                try {
                    const blob = await compressAvatarFile(file);
                    compressedBlob = blob;
                    const kb = (blob.size / 1024).toFixed(1);
                    if (avatarHint) {
                        avatarHint.textContent = `压缩成功（${kb} KiB，符合 2 MiB 限制），提交后进入审核。`;
                    }
                    if (previewBox) {
                        const url = URL.createObjectURL(blob);
                        previewBox.innerHTML = '';
                        const img = document.createElement('img');
                        img.src = url;
                        img.alt = '新头像预览';
                        img.className = 'h-full w-full object-cover';
                        previewBox.appendChild(img);
                    }
                } catch (err) {
                    avatarError = err.message || '头像过大或压缩失败';
                    if (avatarHint) {
                        avatarHint.textContent = avatarError;
                        avatarHint.classList.add('text-red-400');
                    }
                    window.showToast?.(avatarError, 'error');
                }
            });
        }

        form.onsubmit = async (event) => {
            event.preventDefault();
            if (avatarError) {
                showFeedback(avatarError, true);
                return;
            }
            window.setLoading(submitBtn, true, {text: '提交中...'});
            try {
                const fd = new FormData();
                fd.append('nickname', nicknameInput ? nicknameInput.value : '');
                fd.append('bio', bioInput ? bioInput.value : '');
                if (compressedBlob) {
                    const ext = compressedBlob.type === 'image/jpeg' ? 'jpg' : 'webp';
                    fd.append('avatar', compressedBlob, `avatar.${ext}`);
                }
                const res = await fetch('/user/api/profile/review', {
                    method: 'POST',
                    headers: {'X-XSRF-TOKEN': window.getCsrfToken()},
                    body: fd
                });
                const result = await res.json();
                if (!res.ok || !result.success) {
                    throw new Error(result.message || '提交资料审核失败');
                }
                showFeedback(result.message || '资料修改已提交审核', false);
                window.showToast?.(result.message || '资料修改已提交审核', 'success');
                compressedBlob = null;
                if (avatarInput) avatarInput.value = '';
                loadReviewStatus();
            } catch (err) {
                showFeedback(err.message || '提交资料审核失败', true);
                window.showToast?.(err.message || '提交资料审核失败', 'error');
            } finally {
                window.setLoading(submitBtn, false);
            }
        };
    }

    function init() {
        if (lastUserStatusData) {
            applyUserStatus(lastUserStatusData);
        }
        checkUserStatus();
        bindLogout();
        bindAuthModal();
        bindLoginForm();
        bindRegisterForm();
        bindForgotPasswordForm();
        bindResendVerificationForm();
        bindResetPasswordForm();
        bindUserWallet();
        bindBackpackItems();
        bindInventoryBoard();
        bindRepostLicenses();
        bindUserTabs();
        bindSubscriptions();
        bindAccountSettings();
        bindProfileEditor();
        bindPurchasedPosts();
        bindFavoriteButton();
        bindUserPosts();
        bindFavoriteList();
        bindUserNotifications();
        applyDynamicPublicStyles();
    }

    function bindForgotPasswordForm() {
        const form = document.getElementById('forgotPasswordForm');
        const message = document.getElementById('forgotPasswordMessage');
        if (!form) return;

        form.onsubmit = async function (event) {
            event.preventDefault();
            const button = form.querySelector('button[type="submit"]');
            window.setLoading(button, true);
            try {
                const response = await fetch('/user/api/forgot-password', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded',
                        'X-XSRF-TOKEN': window.getCsrfToken()
                    },
                    body: new URLSearchParams(new FormData(form)).toString()
                });
                const result = await response.json();
                if (message) {
                    message.textContent = result.message || '请求已提交';
                    message.classList.remove('hidden');
                }
                analyticsFormResult('forgot-password', result.success === true);
                window.showToast(result.message || '请求已提交', result.success ? 'success' : 'error',
                    result.success ? 3000 : 8000, result.errorCode || 'WB-UI-AUTH-FORGOT-001');
            } catch (_) {
                analyticsFormResult('forgot-password', false);
                window.showToast(window.i18n.network_error || '找回密码请求失败，网络连接异常', 'error', 8000,
                    'WB-UI-AUTH-FORGOT-002');
            } finally {
                window.setLoading(button, false);
            }
        };
    }

    function bindResetPasswordForm() {
        const form = document.getElementById('resetPasswordForm');
        const message = document.getElementById('resetPasswordMessage');
        if (!form) return;

        form.onsubmit = async function (event) {
            event.preventDefault();
            const password = form.querySelector('[name="password"]');
            const confirmPassword = form.querySelector('[name="confirmPassword"]');
            if (password && confirmPassword && password.value !== confirmPassword.value) {
                if (message) {
                    message.textContent = window.i18n.password_mismatch || '两次输入的密码不一致';
                    message.classList.remove('hidden');
                }
                return;
            }
            const button = form.querySelector('button[type="submit"]');
            window.setLoading(button, true);
            try {
                const response = await fetch('/user/api/reset-password', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded',
                        'X-XSRF-TOKEN': window.getCsrfToken()
                    },
                    body: new URLSearchParams(new FormData(form)).toString()
                });
                const result = await response.json();
                if (!result.success) throw new Error(result.message || '密码重置失败');
                analyticsFormResult('reset-password', true);
                window.showToast(result.message || '密码已重置', 'success');
                window.setTimeout(() => {
                    window.location.href = result.redirect || '/user/login';
                }, 800);
            } catch (error) {
                analyticsFormResult('reset-password', false);
                if (message) {
                    message.textContent = window.formatErrorMessage
                        ? window.formatErrorMessage(error.message || '密码重置失败',
                            window.getErrorCode?.(error.message, 'WB-UI-AUTH-RESET-001'))
                        : (error.message || '密码重置失败');
                    message.classList.remove('hidden');
                }
                window.showToast(error.message || '密码重置失败', 'error', 8000,
                    window.getErrorCode?.(error.message, 'WB-UI-AUTH-RESET-001'));
            } finally {
                window.setLoading(button, false);
            }
        };
    }

    function bindResendVerificationForm() {
        const form = document.getElementById('resendVerificationForm');
        if (!form) return;
        form.onsubmit = async function (event) {
            event.preventDefault();
            const button = form.querySelector('button[type="submit"]');
            window.setLoading(button, true);
            try {
                const response = await fetch('/user/api/resend-verification', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded',
                        'X-XSRF-TOKEN': window.getCsrfToken()
                    },
                    body: new URLSearchParams(new FormData(form)).toString()
                });
                const result = await response.json();
                analyticsFormResult('resend-verification', result.success === true);
                window.showToast(result.message || '请求已提交', result.success ? 'success' : 'error',
                    result.success ? 3000 : 8000, result.errorCode || 'WB-UI-AUTH-RESEND-001');
            } catch (_) {
                analyticsFormResult('resend-verification', false);
                window.showToast(window.i18n.network_error || '验证邮件请求失败，网络连接异常', 'error', 8000,
                    'WB-UI-AUTH-RESEND-002');
            } finally {
                window.setLoading(button, false);
            }
        };
    }

    function renderInventoryBoard(snapshot) {
        const board = document.getElementById('userInventoryGrid');
        const capacity = document.getElementById('inventoryCapacity');
        const nestedSection = document.getElementById('nestedInventoryItems');
        const nestedList = document.getElementById('nestedInventoryList');
        if (!board) return;

        const root = (snapshot.containers || []).find(container => !container.parentItemUuid);
        const columns = root?.columns || 10;
        const rows = root?.rows || 10;
        const items = snapshot.items || [];
        const rootItems = items.filter(item => item.containerId === root?.id || item.containerId == null);
        const nestedItems = items.filter(item => item.containerId != null && item.containerId !== root?.id);
        board.style.setProperty('--inventory-columns', columns);
        board.style.setProperty('--inventory-rows', rows);
        board.replaceChildren();

        rootItems.forEach(item => {
            const width = item.rotation ? item.height : item.width;
            const height = item.rotation ? item.width : item.height;
            const metadata = item.metadata || {};
            const element = document.createElement('button');
            element.type = 'button';
            element.className = 'inventory-item';
            element.draggable = true;
            element.style.gridColumn = `${Number(item.x) + 1} / span ${width}`;
            element.style.gridRow = `${Number(item.y) + 1} / span ${height}`;
            element.style.setProperty('--backpack-rarity', safeColor(metadata.rarity));
            element.dataset.inventoryUuid = item.instanceUuid;
            element.dataset.inventoryItem = 'true';
            element.setAttribute('aria-label', `${metadata.name || item.itemCode}, ${width}乘${height}格，数量${item.quantity}`);
            element.title = `${metadata.name || item.itemCode} · ${width}×${height} 格 · ×${item.quantity}`;
            const name = document.createElement('span');
            name.className = 'inventory-item-name';
            name.textContent = metadata.name || item.itemCode;
            const size = document.createElement('span');
            size.className = 'inventory-item-size';
            size.textContent = `${width}×${height}`;
            element.append(name, size);
            if (item.quantity > 1) {
                const quantity = document.createElement('span');
                quantity.className = 'inventory-item-quantity';
                quantity.textContent = `×${item.quantity}`;
                element.appendChild(quantity);
            }
            element.addEventListener('dragstart', event => {
                event.dataTransfer?.setData('text/plain', item.instanceUuid);
                if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
            });
            element.addEventListener('click', () => {
                if (typeof window.showItemDetails === 'function') {
                    window.showItemDetails(item.instanceUuid, metadata.name || item.itemCode,
                        metadata.description || '', safeColor(metadata.rarity), metadata.type || '');
                }
            });
            board.appendChild(element);
        });

        if (nestedSection && nestedList) {
            nestedList.replaceChildren();
            nestedItems.forEach(item => {
                const metadata = item.metadata || {};
                const element = document.createElement('button');
                element.type = 'button';
                element.className = 'inventory-nested-item';
                element.draggable = true;
                element.dataset.inventoryUuid = item.instanceUuid;
                element.dataset.inventoryItem = 'true';
                element.textContent = `${metadata.name || item.itemCode} · ${item.width}×${item.height} · ×${item.quantity}`;
                element.addEventListener('dragstart', event => {
                    event.dataTransfer?.setData('text/plain', item.instanceUuid);
                    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
                });
                nestedList.appendChild(element);
            });
            nestedSection.classList.toggle('hidden', nestedItems.length === 0);
        }
        if (capacity) capacity.textContent = `${rootItems.length} 件物品 · ${columns}×${rows} 格`;
    }

    function bindInventoryBoard() {
        const board = document.getElementById('userInventoryGrid');
        if (!board || board.dataset.bound === 'true') return;
        board.dataset.bound = 'true';
        const feedback = document.getElementById('inventoryFeedback');
        const refresh = document.getElementById('inventoryRefresh');
        let snapshot = null;
        let busy = false;

        const showFeedback = (message, error = false, errorCode = 'WB-UI-USER-INVENTORY-001') => {
            if (!feedback) return;
            feedback.textContent = error && window.formatErrorMessage
                ? window.formatErrorMessage(message || '仓库操作失败', errorCode)
                : message;
            feedback.classList.remove('hidden', 'border-red-500/40', 'text-red-400', 'border-green-500/40', 'text-green-400');
            feedback.classList.add(error ? 'border-red-500/40' : 'border-green-500/40', error ? 'text-red-400' : 'text-green-400');
        };
        const clearFeedback = () => {
            if (!feedback) return;
            feedback.textContent = '';
            feedback.classList.add('hidden');
        };
        const load = async () => {
            if (busy) return;
            try {
                const response = await fetch('/api/user/inventory', {headers: {'Accept': 'application/json'}});
                if (!response.ok) throw new Error(response.status === 401 ? '登录状态已过期' : '仓库加载失败');
                snapshot = await response.json();
                renderInventoryBoard(snapshot);
                if (feedback) feedback.classList.add('hidden');
            } catch (error) {
                showFeedback(error.message || '仓库加载失败，请刷新重试', true, 'WB-UI-USER-INVENTORY-LOAD-001');
            }
        };
        const dropAt = async (event) => {
            const uuid = event.dataTransfer?.getData('text/plain');
            const dragged = snapshot?.items?.find(item => item.instanceUuid === uuid);
            if (!dragged || busy || !snapshot) return;
            const bounds = board.getBoundingClientRect();
            const columns = Number(board.style.getPropertyValue('--inventory-columns')) || 10;
            const rows = Number(board.style.getPropertyValue('--inventory-rows')) || 10;
            const cell = (bounds.width - 2) / columns;
            const width = dragged.rotation ? dragged.height : dragged.width;
            const height = dragged.rotation ? dragged.width : dragged.height;
            const x = Math.max(0, Math.min(columns - width, Math.floor((event.clientX - bounds.left) / cell)));
            const y = Math.max(0, Math.min(rows - height, Math.floor((event.clientY - bounds.top) / cell)));
            const root = (snapshot.containers || []).find(container => !container.parentItemUuid);
            const original = snapshot;
            const nextItems = snapshot.items.map(item => item.instanceUuid === uuid
                ? {...item, x, y, containerId: root?.id ?? null, parentInstanceUuid: null}
                : item);
            const next = {...snapshot, items: nextItems};
            const operationId = crypto.randomUUID();
            busy = true;
            board.classList.add('is-saving');
            try {
                const response = await fetch('/api/user/inventory', {
                    method: 'PUT',
                    headers: {'Content-Type': 'application/json', 'Accept': 'application/json', 'X-XSRF-TOKEN': window.getCsrfToken(), 'Idempotency-Key': operationId},
                    body: JSON.stringify({baseRevision: snapshot.revision, operationId, snapshot: next})
                });
                const result = await response.json();
                if (!response.ok) throw new Error(result.message || '无法移动物品，请检查空间是否重叠');
                snapshot = result;
                renderInventoryBoard(snapshot);
                clearFeedback();
            } catch (error) {
                snapshot = original;
                renderInventoryBoard(snapshot);
                showFeedback(error.message || '保存位置失败，请重试', true, 'WB-UI-USER-INVENTORY-SAVE-001');
                if (error.message?.includes('版本已变化')) await load();
            } finally {
                busy = false;
                board.classList.remove('is-saving');
            }
        };

        board.addEventListener('dragover', event => event.preventDefault());
        board.addEventListener('drop', event => { event.preventDefault(); dropAt(event); });
        if (refresh && refresh.dataset.bound !== 'true') {
            refresh.dataset.bound = 'true';
            refresh.addEventListener('click', load);
        }
        load();
    }

    function bindBackpackItems() {
        document.querySelectorAll('[data-backpack-item]').forEach((item) => {
            item.onclick = () => window.showItemDetails(
                item.dataset.itemId,
                item.dataset.itemName,
                item.dataset.itemDescription,
                item.dataset.itemRarity,
                item.dataset.itemType
            );
        });
    }

    WindBlogLifecycle.register('user-account', {
        mount: init,
        refresh: () => {
            if (lastUserStatusData) {
                applyUserStatus(lastUserStatusData);
            }
        }
    });

    window.addEventListener('pageshow', (event) => {
        if (event.persisted) checkUserStatus();
    });
})();
``
