// Run with: node --test scripts/elv-sim-page.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const JS_DIR = path.join(ROOT, 'src/main/resources/META-INF/resources/assets/js');
const CSS_DIR = path.join(ROOT, 'src/main/resources/META-INF/resources/assets/css');
const TPL_DIR = path.join(ROOT, 'src/main/resources/templates/tools');

const MODULE_FILES = [
    'elv-module-lv.js',
    'elv-modules-net.js',
    'elv-module-rack.js',
    'elv-module-pdu.js',
    'elv-module-ups.js',
    'elv-module-dcac.js',
    'elv-module-three.js',
    'elv-module-free.js'
];

const MODULE_CSS = [
    'elv-lab.css',
    'elv-module-lv.css',
    'elv-module-dcac.css',
    'elv-module-three.css',
    'elv-module-free.css',
    'elv-module-rack.css',
    'elv-module-pdu.css',
    'elv-module-ups.css'
];

const EXPECTED_IDS = ['lv', 'network', 'rack', 'pdu', 'ups', 'dcac', 'three', 'free'];

function read(file) {
    return fs.readFileSync(file, 'utf8');
}

test('ELV page templates follow the document + PJAX fragment contract', () => {
    const doc = read(path.join(TPL_DIR, 'elv-simulator.html'));
    assert.match(doc, /\{#include "base\.html"\}/);
    assert.match(doc, /\{#content\}\{#include "tools\/elv-simulator\.content\.html"\}\{\/include\}\{\/content\}/);

    const fragment = read(path.join(TPL_DIR, 'elv-simulator.content.html'));
    assert.match(fragment, /id="pjax-content-root"/);
    assert.match(fragment, /\{#if pjaxRequest\}[\s\S]*id="pjax-head-metadata"[\s\S]*\{\/if\}/);
    assert.match(fragment, /id="elvSimulatorApp"/);
    assert.match(fragment, /data-tool-app="elv-simulator"/);
    assert.match(fragment, /id="elvModuleTabs"/);
    assert.match(fragment, /id="elvStageHost"/);
    assert.match(fragment, /id="elvMissionBar"/);
    assert.ok(fragment.includes('低压电工') && fragment.includes('三相电') && fragment.includes('UPS'),
        'static SEO content should describe the core domains');
    assert.ok(!/<style[\s>]/i.test(fragment), 'fragment must not contain inline <style>');
    assert.ok(!/<script[\s>]/i.test(fragment), 'fragment must not contain inline <script>');
    assert.ok(!/\son[a-z]+\s*=/i.test(fragment), 'fragment must not contain inline event handlers');
});

test('ELV simulator moves its title into the site header and keeps long intro in a dialog', () => {
    const base = read(path.join(ROOT, 'src/main/resources/templates/base.html'));
    assert.match(base, /id="wbHeaderToolSlot"/);
    assert.match(base, /class="wb-header-focus-home hidden"/,
        'the focus home shortcut must stay hidden on non-ELV pages (elv-lab.css is loaded on demand)');
    assert.match(base, /class="wb-header-brand-group/);

    const fragment = read(path.join(TPL_DIR, 'elv-simulator.content.html'));
    assert.match(fragment, /id="elvHeaderSource"[^>]*hidden/);
    assert.match(fragment, /id="elvIntroBtn"/);
    assert.match(fragment, /id="elvIntroDialog"/);
    assert.match(fragment, /aria-haspopup="dialog"/);
    assert.match(fragment, /八个实训模块/);
    assert.match(fragment, /<\/section>\s*<dialog id="elvIntroDialog"/,
        'intro dialog must sit outside #elvSimulatorApp so CSS zoom cannot clip the modal');
    assert.ok(fragment.indexOf('弱电仿真器使用说明') > fragment.indexOf('id="elvIntroDialog"'),
        'long intro copy belongs inside the intro dialog');

    const bootstrap = read(path.join(JS_DIR, 'elv-sim.js'));
    assert.match(bootstrap, /wbHeaderToolSlot/);
    assert.match(bootstrap, /elv-focus-mode/);
    assert.match(bootstrap, /\.animate\(/, 'focus header transition uses WAAPI FLIP');

    const free = read(path.join(JS_DIR, 'elv-module-free.js'));
    assert.match(free, /Core\.solveCircuitNetwork/);
    assert.match(free, /data-part-type/);
    assert.match(free, /data-terminal/);
    assert.match(free, /bindPaletteDrag/);
});

test('PJAX lifecycle declares the elv-lab feature with existing assets', () => {
    const lifecycle = read(path.join(JS_DIR, 'pjax-lifecycle.js'));
    assert.match(lifecycle, /name:\s*'elv-lab'/);
    assert.match(lifecycle, /#elvSimulatorApp/);

    const styleMatches = [...lifecycle.matchAll(/\{base:\s*'\/assets\/css\/(elv-[a-z-]+)',\s*ext:\s*'\.css'\}/g)]
        .map((m) => m[1]);
    assert.deepEqual(Array.from(new Set(styleMatches)).sort(), MODULE_CSS.map((f) => f.replace(/\.css$/, '')).sort());

    const elvBlock = lifecycle.slice(lifecycle.indexOf("name: 'elv-lab'"), lifecycle.indexOf("name: 'mofh-hosting'"));
    const scriptBases = [...elvBlock.matchAll(/\{base:\s*'\/assets\/js\/(elv-[a-z-]+)',\s*ext:\s*'\.js'\}/g)]
        .map((m) => m[1]);
    assert.ok(scriptBases.includes('elv-core'));
    assert.ok(scriptBases.includes('elv-wasm'));
    assert.ok(scriptBases.includes('elv-lab'));
    assert.ok(scriptBases.includes('elv-sim'));
    for (const base of scriptBases) {
        assert.ok(fs.existsSync(path.join(JS_DIR, base + '.js')), 'missing script ' + base + '.js');
    }
    for (const css of MODULE_CSS) {
        assert.ok(fs.existsSync(path.join(CSS_DIR, css)), 'missing stylesheet ' + css);
    }
    const last = scriptBases[scriptBases.length - 1];
    assert.equal(last, 'elv-sim', 'bootstrap must load after all module scripts');
});

test('ELV client scripts avoid unsafe DOM sinks and external dependencies', () => {
    const files = fs.readdirSync(JS_DIR).filter((f) => /^elv-.*\.js$/.test(f));
    assert.ok(files.length >= 8);
    for (const file of files) {
        const src = read(path.join(JS_DIR, file));
        assert.ok(!/\.innerHTML\s*=/.test(src), file + ' must not assign innerHTML');
        assert.ok(!/outerHTML\s*=/.test(src), file + ' must not assign outerHTML');
        assert.ok(!/insertAdjacentHTML\s*\(/.test(src), file + ' must not call insertAdjacentHTML');
        assert.ok(!/\bnew\s+Function\s*\(/.test(src), file + ' must not use new Function');
        assert.ok(!/\beval\s*\(/.test(src), file + ' must not call eval');
        assert.ok(!/https?:\/\/cdn\./i.test(src), file + ' must not load external CDN assets');
        assert.ok(!/document\.write\s*\(/.test(src), file + ' must not call document.write');
    }
});

test('all eight modules register in the expected order without top-level errors', () => {
    const core = require(path.join(JS_DIR, 'elv-core.js'));
    const registered = [];
    const sandbox = {
        console: { log() {}, warn() {}, error() {} },
        setTimeout,
        clearTimeout,
        document: {
            getElementById() { return null; },
            querySelector() { return null; },
            addEventListener() {},
            createElement() { return {}; },
            createElementNS() { return {}; },
            createTextNode() { return {}; }
        },
        WindBlogElvCore: core,
        WindBlogElvLab: {
            helpers: new Proxy({}, { get: (_, key) => () => ({}) }),
            registerModule(def) { registered.push(def); }
        }
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    for (const file of MODULE_FILES) {
        const code = read(path.join(JS_DIR, file));
        vm.runInContext(code, sandbox, { filename: file });
    }
    assert.deepEqual(registered.map((m) => m.id), EXPECTED_IDS);
    for (const def of registered) {
        assert.equal(typeof def.mount, 'function', def.id + ' must provide mount');
        assert.ok(def.name, def.id + ' must have a name');
        assert.ok(def.shortName, def.id + ' must have a shortName');
        assert.ok(def.icon, def.id + ' must have an icon');
        assert.ok(Array.isArray(def.notes) && def.notes.length >= 2, def.id + ' should document its assumptions');
    }
});

test('core WASM asset is vendored and small enough for on-demand loading', () => {
    const wasm = path.join(ROOT, 'src/main/resources/META-INF/resources/assets/vendor/elv-sim-wasm/elv_sim_core.wasm');
    const stat = fs.statSync(wasm);
    assert.ok(stat.size > 4096 && stat.size < 200 * 1024, 'unexpected wasm size: ' + stat.size);
    const header = fs.readFileSync(wasm).subarray(0, 4);
    assert.deepEqual(Array.from(header), [0x00, 0x61, 0x73, 0x6d]);
});

const Experiments = require(path.join(JS_DIR, 'elv-experiments.js'));

test('实验：八个模块在首次渲染前接入快照，PJAX 先加载共享逻辑', () => {
    const lifecycle = read(path.join(JS_DIR, 'pjax-lifecycle.js'));
    const start = lifecycle.indexOf("'/assets/js/elv-experiments'");
    assert.ok(start !== -1 && start < lifecycle.indexOf("'/assets/js/elv-lab'"));
    for (const file of MODULE_FILES) assert.match(read(path.join(JS_DIR, file)), /ctx\.experiment\(state/);
    const tpl = read(path.join(TPL_DIR, 'elv-simulator.content.html'));
    assert.match(tpl, /id="elvShareBtn"/);
    assert.match(tpl, /id="elvFilesBtn"/);
});

test('实验：链接与本地存档复用快照，保留中文、嵌套参数和可变长集合，不含求解缓存', async () => {
    const state = { name: 'UPS 换电', parts: [], on: false, result: null };
    const capture = Experiments.attach(state, undefined, { omit: ['result'] });
    state.parts.push({ id: 2, switch: false });
    state.result = { transient: 1 };
    const text = Experiments.pack('free', capture());
    const token = await Experiments.encode(text);
    assert.match(token, /^(?:z\.)?[A-Za-z0-9_-]+$/);
    assert.equal(await Experiments.decode(token), text);
    assert.equal(await Experiments.decode(Buffer.from(text).toString('base64url')), text);
    const target = { name: '', parts: [{}, {}], on: true, result: null };
    Experiments.attach(target, Experiments.unpack(text, 'free'), { omit: ['result'], variable: ['parts'] });
    assert.deepEqual(target, { ...state, result: null });
    assert.throws(() => Experiments.unpack(text, 'lv'));
});

test('实验：拒绝损坏、跨版本、字段形状异常或超限的数据，保持已有状态', async () => {
    await assert.rejects(Experiments.decode('invalid !'));
    await assert.rejects(Experiments.decode('a'.repeat(140000)));
    const compressed = require('node:zlib').deflateSync(Buffer.alloc(100000));
    await assert.rejects(Experiments.decode('z.' + compressed.toString('base64url')));
    assert.throws(() => Experiments.unpack('{"v":3,"id":"rack","data":{}}', 'rack'));
    assert.throws(() => Experiments.unpack('{"v":1,"id":"rack","data":{"__proto__":{}}}', 'rack'));
    const state = { id: 'a', loads: [1, 2, 3] };
    for (const saved of [{ id: 'b' }, { id: 'b', loads: [1] }, { id: 'b', loads: [1, 2, 3], unknown: true }]) {
        assert.throws(() => Experiments.attach(state, saved));
        assert.deepEqual(state, { id: 'a', loads: [1, 2, 3] });
    }
});

test('机柜：42 台设备压缩后可还原；拒绝越界、重叠、未知型号和无效风机参数', async () => {
    // 直接使用模块首次挂载时注册的校验器，无需模拟后续的布局 DOM。
    const stop = new Error('已捕获初始化状态');
    let rack, state, options;
    const sandbox = { WindBlogElvCore: require(path.join(JS_DIR, 'elv-core.js')),
        WindBlogElvLab: { helpers: {}, registerModule(def) { rack = def; } } };
    sandbox.window = sandbox;
    vm.runInNewContext(read(path.join(JS_DIR, 'elv-module-rack.js')), sandbox);
    assert.throws(() => rack.mount(null, {
        experiment(model, config) { state = model; options = config; throw stop; }
    }), err => err === stop);
    const full = { ...state, nextUid: 43, selectedTypeId: 'r660', selectedUid: 1,
        placements: Array.from({ length: 42 }, (_, i) => ({ uid: i + 1, startU: i + 1, typeId: 'r660',
            config: { single: false, load: 50, weightKg: 18, reverse: false, idleW: 110, fullW: 520, cfm: 95, staticPa: 150 }
        })) };
    const text = Experiments.pack('rack', full);
    const token = await Experiments.encode(text);
    if (globalThis.CompressionStream && globalThis.DecompressionStream) assert.ok(token.length < 1800);
    const parsed = Experiments.unpack(await Experiments.decode(token), 'rack');
    assert.equal(Experiments.attach({ ...state }, parsed, options)().placements.length, 42);
    for (const patch of [{ startU: 43 }, { startU: 2 }, { typeId: 'bad' }, { uid: 5 },
        { config: { ...parsed.placements[0].config, staticPa: 0 } }]) {
        const bad = structuredClone(parsed);
        Object.assign(bad.placements[0], patch);
        assert.throws(() => Experiments.attach({ ...state }, bad, options));
    }
});
