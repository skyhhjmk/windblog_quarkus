// Run with: node --test scripts/pjax-navigation.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('src/main/resources/META-INF/resources/assets/js/main.js', 'utf8');
const navigation = source.slice(source.indexOf('        async function loadByPjax('), source.indexOf('        function extractPjaxHtml('));

function harness(fetch) {
    const events = [], commits = [], failures = [], history = [], analytics = [];
    const container = { innerHTML: 'original', style: {}, getAnimations: () => [] };
    const context = {
        URL, AbortController, console: { warn() {} },
        CustomEvent: class { constructor(type) { this.type = type; } },
        window: {
            location: { href: 'http://localhost/', origin: 'http://localhost' },
            history: { state: {}, replaceState: (state, _, url) => history.push(url) },
            matchMedia: () => ({ matches: true }),
            wbT: (key, fallback) => fallback
        },
        document: {
            title: 'Original', head: { querySelectorAll: () => [] },
            getElementById: () => container,
            dispatchEvent: event => events.push(event.type)
        },
        activePjaxController: null, activeTransitionItems: [],
        displayedUrl: 'http://localhost/', displayedHistoryState: {},
        getCurrentScrollPosition: () => ({ left: 0, top: 100 }),
        getHistoryScrollPosition: () => ({ left: 0, top: 0 }),
        replaceCurrentHistoryState: fields => Object.assign(context.window.history.state, fields || {}),
        isArticleDetailUrl: () => false, rememberArticleListUrl: () => '',
        cleanupArticleTransitionItems() {}, scrollToPositionInstantly() {},
        showProgress() {}, hideProgress() {},
        closeGithubSearchModal() {}, clearInPageHighlights() {},
        cleanupPaginationGoAnimation() {},
        WindBlogLifecycle: { beginNavigation() {}, mountPage() {} },
        fallbackToFullPage: url => failures.push({ url }),
        extractPjaxHtml: html => { if (html === 'invalid') throw Error('Invalid fragment'); return html; },
        hasArticleTransitionSource: () => false, logArticleTransitionMode() {},
        analyticsBeginNavigation: () => analytics.push('begin'),
        analyticsCancelNavigation: () => analytics.push('cancel'),
        updatePjaxContainerState: (_, html, url) => {
            container.innerHTML = html;
            commits.push(url);
            context.window.location.href = url;
        },
        finalizePjaxLoad: () => events.push('complete'), fetch
    };
    vm.createContext(context);
    vm.runInContext(navigation, context);
    return { context, container, commits, events, failures, history, analytics };
}

const response = (url, html = 'new', type = 'text/html') => ({
    ok: true, url, headers: { get: () => type }, text: async () => html
});

test('failed navigation automatically falls back to the target document', async () => {
    const h = harness(async () => { throw Error('offline'); });
    await h.context.loadByPjax('http://localhost/tag', true, '');
    assert.equal(h.container.innerHTML, 'original');
    assert.deepEqual(h.failures, [{ url: 'http://localhost/tag' }]);
    assert.equal(h.commits.length, 0);
});

test('full-page fallback reloads the current URL and assigns a different target', () => {
    const calls = [];
    const context = {
        URL, navigationStatus: {},
        window: {
            wbT: (key, fallback) => fallback,
            location: {
                href: 'http://localhost/tag',
                reload: () => calls.push('reload'),
                assign: url => calls.push(url)
            }
        }
    };
    const start = source.indexOf('        function fallbackToFullPage(');
    const end = source.indexOf('        function showProgress()', start);
    vm.runInNewContext(source.slice(start, end), context);
    context.fallbackToFullPage('/tag');
    context.fallbackToFullPage('/next');
    assert.deepEqual(calls, ['reload', '/next']);
    assert.equal(context.navigationStatus.hidden, false);
});

test('missing PJAX container automatically opens the target document', async () => {
    const h = harness(async () => { throw Error('must not fetch'); });
    h.context.document.getElementById = () => null;
    await h.context.loadByPjax('http://localhost/tag', true, '');
    assert.deepEqual(h.failures, [{ url: 'http://localhost/tag' }]);
});

test('a stale response cannot overwrite a newer navigation or finish its progress', async () => {
    let release;
    const h = harness(url => url.endsWith('/old') ? new Promise(resolve => { release = resolve; }) : Promise.resolve(response(url)));
    const old = h.context.loadByPjax('http://localhost/old', true, '');
    await h.context.loadByPjax('http://localhost/new', true, '');
    release(response('http://localhost/old'));
    await old;
    assert.deepEqual(h.commits, ['http://localhost/new']);
    assert.equal(h.events.filter(event => event === 'complete').length, 1);
    assert.equal(h.failures.length, 0);
});

test('HTTP errors, invalid content and foreign redirects never replace the page', async () => {
    for (const result of [{ ok: false, status: 500 }, response('http://localhost/tag', 'invalid'), response('http://localhost/feed', '{}', 'application/json'), response('https://elsewhere.test/')]) {
        const h = harness(async () => result);
        await h.context.loadByPjax('http://localhost/tag', true, '');
        assert.equal(h.container.innerHTML, 'original');
        assert.equal(h.failures.length, 1);
        assert.equal(h.commits.length, 0);
    }
});

test('animation rejection does not turn a successful navigation into a failure', async () => {
    const h = harness(async url => response(url));
    h.context.window.matchMedia = () => ({ matches: false });
    h.container.animate = () => ({ finished: Promise.reject(Error('cancelled')) });
    await h.context.loadByPjax('http://localhost/tag', true, '');
    assert.deepEqual(h.commits, ['http://localhost/tag']);
    assert.equal(h.failures.length, 0);
    assert.equal(h.events.filter(event => event === 'complete').length, 1);
});

test('a validated PJAX replacement begins exactly one manual analytics lifecycle', async () => {
    const h = harness(async url => response(url));
    await h.context.loadByPjax('http://localhost/tag', true, '');
    assert.deepEqual(h.analytics, ['begin']);
});

test('a replacement failure cancels the manual analytics lifecycle', async () => {
    const h = harness(async url => response(url));
    h.context.updatePjaxContainerState = () => { throw Error('replacement failed'); };
    await h.context.loadByPjax('http://localhost/tag', true, '');
    assert.deepEqual(h.analytics, ['begin', 'cancel']);
    assert.equal(h.container.innerHTML, 'original');
});

test('same-address clicks are intercepted, while modifier clicks keep native behavior', () => {
    const start = source.indexOf("        document.addEventListener('click', (event) => {\n            if (event.defaultPrevented)");
    const end = source.indexOf("        window.addEventListener('popstate'", start);
    let handler, prevented = 0, navigations = 0;
    const anchor = { href: 'http://localhost/', matches: () => false };
    const context = {
        URL,
        document: { addEventListener: (_, listener) => { handler = listener; } },
        window: { location: { href: 'http://localhost/', pathname: '/', search: '' }, history: { state: {} } },
        canUsePjax: () => true,
        getArticleListReturnUrl: () => '',
        isArticleDetailUrl: () => false,
        areSameInternalUrls: () => false,
        switchLanguage() {},
        loadByPjax: () => { navigations++; }
    };
    vm.runInNewContext(source.slice(start, end), context);
    const event = {
        button: 0,
        target: { closest: selector => selector === 'a' ? anchor : null },
        preventDefault: () => { prevented++; },
        stopPropagation: () => {}
    };
    handler(event);
    assert.equal(prevented, 1);
    assert.equal(navigations, 0);
    handler({ ...event, ctrlKey: true });
    assert.equal(prevented, 1);
});

test('injectSidebar removes hidden #pjax-sidebar-html template to avoid duplicate sidebar IDs', () => {
    const start = source.indexOf('        function injectSidebar() {');
    const end = source.indexOf('        function finalizePjaxLoad(', start);
    let removed = 0;
    let refreshed = 0;
    const template = {
        innerHTML: '<div id="zibll-card-logged-out"></div>',
        remove() { removed += 1; }
    };
    const container = { innerHTML: '<div>old sidebar</div>' };
    const context = {
        document: {
            querySelector: selector => selector === '#pjax-sidebar-html' ? template : null,
            getElementById: id => id === 'sidebar-container' ? container : null
        },
        WindBlogLifecycle: {
            refresh() { refreshed += 1; }
        }
    };
    vm.runInNewContext(source.slice(start, end), context);
    context.injectSidebar();
    assert.equal(removed, 1);
    assert.equal(container.innerHTML, '<div id="zibll-card-logged-out"></div>');
    assert.equal(refreshed, 1);

    // Even when sidebar HTML matches existing content, the hidden template is still removed.
    context.injectSidebar();
    assert.equal(removed, 2);
    assert.equal(refreshed, 1);
});

test('user status updates visible #sidebar-container user card and re-applies after PJAX sidebar refresh', async () => {
    const userSource = fs.readFileSync('src/main/resources/META-INF/resources/assets/js/user.js', 'utf8');
    const start = userSource.indexOf('    let lastUserStatusData = null;');
    const end = userSource.indexOf('    async function showConfirm(', start);
    const makeClassList = (initial = []) => {
        const set = new Set(initial);
        return {
            add: cls => set.add(cls),
            remove: cls => set.delete(cls),
            contains: cls => set.has(cls)
        };
    };
    const sidebarCard = {
        avatar: { src: '/assets/img/avatar-default.svg' },
        greeting: { textContent: 'HI！请登录' },
        loggedOut: { classList: makeClassList() },
        loggedIn: { classList: makeClassList(['hidden']) }
    };
    const hiddenDuplicateCard = {
        avatar: { src: '/assets/img/avatar-default.svg' },
        greeting: { textContent: 'HI！请登录' },
        loggedOut: { classList: makeClassList() },
        loggedIn: { classList: makeClassList(['hidden']) }
    };
    const sidebarContainer = {
        querySelectorAll(selector) {
            if (selector === '#zibll-card-avatar') return [sidebarCard.avatar];
            if (selector === '#zibll-card-greeting') return [sidebarCard.greeting];
            if (selector === '#zibll-card-logged-out') return [sidebarCard.loggedOut];
            if (selector === '#zibll-card-logged-in') return [sidebarCard.loggedIn];
            return [];
        }
    };
    const context = {
        console: { warn() {} },
        window: {
            location: { pathname: '/', replace() {} },
            wbT: (_, fallback) => fallback
        },
        document: {
            querySelectorAll: () => [],
            getElementById(id) {
                if (id === 'sidebar-container') return sidebarContainer;
                // Simulate a hidden duplicate appearing earlier in DOM order
                if (id === 'zibll-card-avatar') return hiddenDuplicateCard.avatar;
                if (id === 'zibll-card-greeting') return hiddenDuplicateCard.greeting;
                if (id === 'zibll-card-logged-out') return hiddenDuplicateCard.loggedOut;
                if (id === 'zibll-card-logged-in') return hiddenDuplicateCard.loggedIn;
                return null;
            }
        },
        syncAnalyticsIdentity() {},
        fetch: async () => ({
            json: async () => ({
                success: true,
                data: { id: 1, username: 'alice', avatarUrl: '/uploads/alice.png' }
            })
        })
    };
    vm.createContext(context);
    vm.runInContext(userSource.slice(start, end), context);
    context.checkUserStatus();
    await new Promise(resolve => setImmediate(resolve));

    assert.equal(sidebarCard.avatar.src, '/uploads/alice.png');
    assert.equal(sidebarCard.greeting.textContent, 'alice');
    assert.equal(sidebarCard.loggedOut.classList.contains('hidden'), true);
    assert.equal(sidebarCard.loggedIn.classList.contains('hidden'), false);
    assert.equal(hiddenDuplicateCard.loggedOut.classList.contains('hidden'), false);
});
