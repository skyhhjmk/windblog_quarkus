// Run with: node --test scripts/on-demand-assets.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const lifecycleSource = fs.readFileSync(
    'src/main/resources/META-INF/resources/assets/js/pjax-lifecycle.js',
    'utf8'
);
const baseHtml = fs.readFileSync(
    'src/main/resources/templates/base.html',
    'utf8'
);

function createHarness(initialSelectors = [], initialUrl = 'https://blog.example.com/') {
    const activeSelectors = new Set(initialSelectors);
    const appendedStyles = [];
    const appendedScripts = [];
    const listeners = {};

    const currentScript = {
        getAttribute(name) {
            if (name === 'data-asset-min') return '.min';
            if (name === 'data-asset-version') return '42';
            return null;
        }
    };

    const document = {
        currentScript,
        head: {
            appendChild(el) {
                appendedStyles.push(el.href);
            }
        },
        body: {
            appendChild(el) {
                appendedScripts.push(el.src);
                if (typeof el.onload === 'function') {
                    queueMicrotask(() => el.onload());
                }
            }
        },
        documentElement: {},
        createElement(tag) {
            return { tagName: tag.toUpperCase() };
        },
        querySelector(sel) {
            for (const candidate of sel.split(',').map((s) => s.trim())) {
                if (activeSelectors.has(candidate)) {
                    return { selector: candidate };
                }
            }
            return null;
        },
        getElementById(id) {
            return activeSelectors.has('#' + id) ? { id } : null;
        },
        addEventListener(type, fn) {
            listeners[type] = listeners[type] || [];
            listeners[type].push(fn);
        }
    };

    const windowObj = {
        location: { href: initialUrl, origin: 'https://blog.example.com' },
        setTimeout: () => 0,
        URL
    };

    const context = {
        window: windowObj,
        document,
        URL,
        Promise,
        Set,
        Map,
        Array,
        Object,
        Boolean,
        encodeURIComponent,
        console: { error: () => {} }
    };
    vm.createContext(context);
    vm.runInContext(lifecycleSource, context);

    return {
        lifecycle: windowObj.WindBlogLifecycle,
        appendedStyles,
        appendedScripts,
        setSelectors(list) {
            activeSelectors.clear();
            list.forEach((s) => activeSelectors.add(s));
        }
    };
}

test('base.html does not unconditionally load embed or page-specific feature assets', () => {
    const forbidden = [
        'model-3d-block',
        'video-block',
        'asciinema-block',
        'asciinema-player.min.js',
        'post-quote',
        'post-premium',
        'comment{assetMinSuffix}.js',
        'tools{assetMinSuffix}.js',
        'mofh-hosting{assetMinSuffix}.js',
        'internal-link-graph{assetMinSuffix}.js'
    ];
    for (const token of forbidden) {
        assert.equal(baseHtml.includes(token), false, `base.html should not unconditionally include ${token}`);
    }
    assert.equal(baseHtml.includes('data-asset-min="{assetMinSuffix}"'), true);
    assert.equal(baseHtml.includes('data-asset-version="{assetVersion}"'), true);
});

test('homepage without embeds loads zero embed/article/tool assets', async () => {
    const h = createHarness([], 'https://blog.example.com/');
    await h.lifecycle.ensurePageAssets(null, 'https://blog.example.com/');
    assert.deepEqual(h.appendedStyles, []);
    assert.deepEqual(h.appendedScripts, []);
});

test('plain article loads article features but never loads 3d, video, asciinema, or tools', async () => {
    const h = createHarness(
        ['#post-content-section', '#post-body-content', '#comment-section'],
        'https://blog.example.com/post/hello'
    );
    await h.lifecycle.ensurePageAssets(null, 'https://blog.example.com/post/hello');
    assert.deepEqual(h.appendedStyles, ['/assets/css/post-quote.min.css?v=42']);
    assert.equal(h.appendedScripts.includes('/assets/js/comment.min.js?v=42'), true);
    assert.equal(h.appendedScripts.includes('/assets/js/post-quote.min.js?v=42'), true);
    assert.equal(h.appendedScripts.includes('/assets/js/post-premium.min.js?v=42'), true);
    assert.equal(h.appendedScripts.some((s) => s.includes('model-3d-block')), false);
    assert.equal(h.appendedScripts.some((s) => s.includes('video-block')), false);
    assert.equal(h.appendedScripts.some((s) => s.includes('asciinema')), false);
    assert.equal(h.appendedScripts.some((s) => s.includes('tools')), false);
});

test('article with 3D model loads model-3d CSS and JS on demand and deduplicates on PJAX revisit', async () => {
    const h = createHarness(['[data-model-3d="true"]'], 'https://blog.example.com/post/robot');
    await h.lifecycle.ensurePageAssets(null, 'https://blog.example.com/post/robot');
    assert.deepEqual(h.appendedStyles, ['/assets/css/model-3d-block.min.css?v=42']);
    assert.deepEqual(h.appendedScripts, ['/assets/js/model-3d-block.min.js?v=42']);

    // Re-navigating via PJAX must not inject duplicate tags
    await h.lifecycle.ensurePageAssets(null, 'https://blog.example.com/post/robot-2');
    assert.equal(h.appendedStyles.length, 1);
    assert.equal(h.appendedScripts.length, 1);
});

test('article with asciinema loads vendor script before asciinema-block in sequence', async () => {
    const h = createHarness(['[data-asciinema-player="true"]'], 'https://blog.example.com/post/cli');
    await h.lifecycle.ensurePageAssets(null, 'https://blog.example.com/post/cli');
    assert.deepEqual(h.appendedStyles, ['/assets/css/asciinema-block.min.css?v=42']);
    assert.deepEqual(h.appendedScripts, [
        '/assets/vendor/asciinema-player/asciinema-player.min.js',
        '/assets/js/asciinema-block.min.js?v=42'
    ]);
});

test('article with video loads only video-block.js', async () => {
    const h = createHarness(['[data-video-player="true"]'], 'https://blog.example.com/post/demo');
    await h.lifecycle.ensurePageAssets(null, 'https://blog.example.com/post/demo');
    assert.deepEqual(h.appendedStyles, []);
    assert.deepEqual(h.appendedScripts, ['/assets/js/video-block.min.js?v=42']);
});

test('PJAX round-trip mounts on-demand script on arrival, unmounts on leave, and remounts on revisit without re-downloading', async () => {
    const events = [];
    const activeSelectors = new Set();
    const appendedScripts = [];
    const scriptElements = new Set();

    const document = {
        currentScript: {
            getAttribute(name) {
                if (name === 'data-asset-min') return '.min';
                if (name === 'data-asset-version') return '99';
                return null;
            }
        },
        head: { appendChild() {} },
        body: {
            appendChild(el) {
                el.parentNode = document.body;
                scriptElements.add(el);
                appendedScripts.push(el.src);
                queueMicrotask(() => {
                    if (el.src.includes('model-3d-block')) {
                        windowObj.WindBlogLifecycle.register('model-3d-block', {
                            mount: (ctx) => events.push('mount:' + ctx.url),
                            unmount: (ctx) => events.push('unmount:' + ctx.url)
                        });
                    }
                    if (typeof el.onload === 'function') el.onload();
                });
            },
            removeChild(el) {
                scriptElements.delete(el);
            }
        },
        documentElement: {},
        createElement(tag) {
            return { tagName: tag.toUpperCase() };
        },
        querySelector(sel) {
            if (sel.startsWith('script[src="')) {
                const src = sel.slice('script[src="'.length, -2);
                for (const el of scriptElements) {
                    if (el.src === src) return el;
                }
                return null;
            }
            for (const candidate of sel.split(',').map((s) => s.trim())) {
                if (activeSelectors.has(candidate)) return { selector: candidate };
            }
            return null;
        },
        getElementById() { return null; },
        addEventListener() {}
    };

    const windowObj = {
        location: { href: 'https://blog.example.com/', origin: 'https://blog.example.com' },
        setTimeout: () => 0,
        URL
    };

    const context = {
        window: windowObj,
        document,
        URL,
        Promise,
        Set,
        Map,
        Array,
        Object,
        Boolean,
        encodeURIComponent,
        console: { error: () => {} }
    };
    vm.createContext(context);
    vm.runInContext(lifecycleSource, context);

    const lc = windowObj.WindBlogLifecycle;

    // 1. Initial homepage mount (no 3D model)
    lc.mountPage({ url: 'https://blog.example.com/', initial: true });
    await Promise.resolve();
    assert.deepEqual(appendedScripts, []);
    assert.deepEqual(events, []);

    // 2. PJAX -> Article 1 with 3D model
    lc.beginNavigation({ url: 'https://blog.example.com/post/p1' });
    activeSelectors.add('[data-model-3d="true"]');
    lc.mountPage({ url: 'https://blog.example.com/post/p1' });
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(appendedScripts, ['/assets/js/model-3d-block.min.js?v=99']);
    assert.deepEqual(events, ['mount:https://blog.example.com/post/p1']);

    // 3. PJAX -> Back to homepage (unmounts old, remounts cleanly on new page)
    lc.beginNavigation({ url: 'https://blog.example.com/' });
    activeSelectors.clear();
    lc.mountPage({ url: 'https://blog.example.com/' });
    assert.deepEqual(events, [
        'mount:https://blog.example.com/post/p1',
        'unmount:https://blog.example.com/',
        'mount:https://blog.example.com/'
    ]);

    // 4. PJAX -> Article 2 with 3D model (reuses loaded script, no duplicate download)
    lc.beginNavigation({ url: 'https://blog.example.com/post/p2' });
    activeSelectors.add('[data-model-3d="true"]');
    lc.mountPage({ url: 'https://blog.example.com/post/p2' });
    assert.equal(appendedScripts.length, 1);
    assert.equal(events[events.length - 1], 'mount:https://blog.example.com/post/p2');
});

test('failed on-demand script removes tag and retries cleanly on next PJAX navigation', async () => {
    const activeSelectors = new Set(['[data-video-player="true"]']);
    const scriptElements = new Set();
    let attempts = 0;

    const document = {
        currentScript: {
            getAttribute(name) {
                if (name === 'data-asset-min') return '';
                if (name === 'data-asset-version') return '1';
                return null;
            }
        },
        head: { appendChild() {} },
        body: {
            appendChild(el) {
                el.parentNode = document.body;
                scriptElements.add(el);
                attempts += 1;
                queueMicrotask(() => {
                    if (attempts === 1) {
                        if (typeof el.onerror === 'function') el.onerror(new Error('network blip'));
                    } else {
                        if (typeof el.onload === 'function') el.onload();
                    }
                });
            },
            removeChild(el) {
                scriptElements.delete(el);
            }
        },
        documentElement: {},
        createElement(tag) {
            return { tagName: tag.toUpperCase() };
        },
        querySelector(sel) {
            if (sel.startsWith('script[src="')) {
                const src = sel.slice('script[src="'.length, -2);
                for (const el of scriptElements) {
                    if (el.src === src) return el;
                }
                return null;
            }
            for (const candidate of sel.split(',').map((s) => s.trim())) {
                if (activeSelectors.has(candidate)) return { selector: candidate };
            }
            return null;
        },
        getElementById() { return null; },
        addEventListener() {}
    };

    const windowObj = {
        location: { href: 'https://blog.example.com/post/v1', origin: 'https://blog.example.com' },
        setTimeout: () => 0,
        URL
    };

    const context = {
        window: windowObj,
        document,
        URL,
        Promise,
        Set,
        Map,
        Array,
        Object,
        Boolean,
        encodeURIComponent,
        console: { error: () => {} }
    };
    vm.createContext(context);
    vm.runInContext(lifecycleSource, context);

    // First attempt fails -> script tag is removed
    await windowObj.WindBlogLifecycle.ensurePageAssets(null, 'https://blog.example.com/post/v1');
    assert.equal(attempts, 1);
    assert.equal(scriptElements.size, 0);

    // Next PJAX navigation retries and succeeds
    await windowObj.WindBlogLifecycle.ensurePageAssets(null, 'https://blog.example.com/post/v2');
    assert.equal(attempts, 2);
    assert.equal(scriptElements.size, 1);
});
