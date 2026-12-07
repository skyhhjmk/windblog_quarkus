// Run with: node --test scripts/model-3d-block.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('src/main/resources/META-INF/resources/assets/js/model-3d-block.js', 'utf8');

function loadHelpers() {
    const start = source.indexOf('    function isLightThemeActive()');
    const end = source.indexOf('    function ensureThreeBundle()');
    const snippet = source.slice(start, end);
    const documentElement = {
        classes: new Set(),
        classList: {
            contains(cls) { return documentElement.classes.has(cls); },
            add(cls) { documentElement.classes.add(cls); },
            remove(cls) { documentElement.classes.delete(cls); }
        }
    };
    const context = {
        Number, String, Math, Boolean, Array, Map, Set, JSON, parseInt,
        document: { documentElement }
    };
    vm.createContext(context);
    vm.runInContext(snippet, context);
    return { context, documentElement };
}

test('detects supported 3D model formats ignoring query and hash parameters', () => {
    const { context } = loadHelpers();
    assert.equal(context.detectModelFormat('/uploads/robot.glb'), 'glb');
    assert.equal(context.detectModelFormat('https://example.com/scene.GLTF?v=2#mesh'), 'gltf');
    assert.equal(context.detectModelFormat('/uploads/part.obj?download=1'), 'obj');
    assert.equal(context.detectModelFormat('/uploads/bracket.stl'), 'stl');
    assert.equal(context.detectModelFormat('/uploads/print-plate.3MF?v=1'), '3mf');
    assert.equal(context.detectModelFormat('/uploads/enclosure.scad?v=3'), 'scad');
    assert.equal(context.detectModelFormat('/uploads/readme.pdf'), 'unknown');
    assert.equal(context.detectModelFormat(''), 'unknown');
});

test('clamps viewport height within safe bounds', () => {
    const { context } = loadHelpers();
    assert.equal(context.clampHeight(''), 440);
    assert.equal(context.clampHeight('100'), 220);
    assert.equal(context.clampHeight('520'), 520);
    assert.equal(context.clampHeight('2000'), 900);
});

test('resolves stage background according to theme, transparent, or explicit hex', () => {
    const { context } = loadHelpers();
    assert.equal(context.resolveStageBackground('auto', false), '#0f172a');
    assert.equal(context.resolveStageBackground('auto', true), '#f1f5f9');
    assert.equal(context.resolveStageBackground('transparent', false), null);
    assert.equal(context.resolveStageBackground('#1e293b', true), '#1e293b');
    assert.equal(context.resolveStageBackground('invalid-color', false), '#0f172a');
});

test('parses model-3d card dataset with sensible defaults', () => {
    const { context } = loadHelpers();
    const cfg = JSON.parse(JSON.stringify(context.parseModelConfig({
        dataset: {
            src: '/uploads/drone.glb',
            title: '四旋翼无人机',
            height: '500',
            autoRotate: 'false',
            cameraControls: 'true',
            wireframe: 'true',
            background: '#111827'
        }
    })));
    assert.equal(cfg.src, '/uploads/drone.glb');
    assert.equal(cfg.format, 'glb');
    assert.equal(cfg.title, '四旋翼无人机');
    assert.equal(cfg.height, 500);
    assert.equal(cfg.autoRotate, false);
    assert.equal(cfg.cameraControls, true);
    assert.equal(cfg.wireframe, true);
    assert.equal(cfg.customizable, false);
    assert.equal(cfg.background, '#111827');

    const scadCfg = JSON.parse(JSON.stringify(context.parseModelConfig({
        dataset: {
            src: '/uploads/box.scad',
            customizable: 'true'
        }
    })));
    assert.equal(scadCfg.format, 'scad');
    assert.equal(scadCfg.customizable, true);
});

test('parses OpenSCAD Customizer parameters, sections, ranges, enums, vectors, and hidden vars', () => {
    const { context } = loadHelpers();
    const scadSource = `
/* [Dimensions] */
// 外壳宽度 (mm)
width = 40; // [20:100]
// 壁厚
wall = 2.5; // [1:0.5:8]
size_vec = [10, 20, 30]; // [5:50]

/* [Style] */
// 形状风格
shape = "round"; // [round, square, hex]
// 精度等级
quality = 2; // [1:Draft, 2:Normal, 3:Fine]
// 带顶盖
with_lid = true;
// 标签文字
label = "WindBlog"; // [16]
derived_val = width * 2;

/* [Hidden] */
internal_tol = 0.2;

module enclosure() {
    not_a_param = 99;
    cube([width, width, 10]);
}
`;
    const parsed = JSON.parse(JSON.stringify(context.parseScadParameters(scadSource)));
    assert.equal(parsed.groups.length, 2);
    assert.equal(parsed.groups[0].name, 'Dimensions');
    assert.equal(parsed.groups[1].name, 'Style');
    assert.equal(parsed.params.length, 7);

    const byName = Object.fromEntries(parsed.params.map((p) => [p.name, p]));
    assert.equal(byName.width.type, 'number');
    assert.equal(byName.width.min, 20);
    assert.equal(byName.width.max, 100);
    assert.equal(byName.width.label, '外壳宽度 (mm)');

    assert.equal(byName.wall.step, 0.5);
    assert.deepEqual(byName.size_vec.defaultValue, [10, 20, 30]);
    assert.equal(byName.shape.options.length, 3);
    assert.equal(byName.quality.options[2].label, 'Fine');
    assert.equal(byName.quality.options[2].value, 3);
    assert.equal(byName.with_lid.type, 'boolean');
    assert.equal(byName.with_lid.defaultValue, true);
    assert.equal(byName.label.maxLength, 16);

    assert.equal(byName.derived_val, undefined);
    assert.equal(byName.internal_tol, undefined);
    assert.equal(byName.not_a_param, undefined);

    const overrides = JSON.parse(JSON.stringify(context.buildScadOverrides(parsed.params, {
        width: 60,
        with_lid: false,
        label: 'Hi',
        size_vec: [12, 24, 36]
    })));
    assert.equal(overrides.length, 4);
    assert.deepEqual(overrides.find((o) => o.name === 'width'), { name: 'width', type: 'number', value: 60 });
    assert.deepEqual(overrides.find((o) => o.name === 'with_lid'), { name: 'with_lid', type: 'boolean', value: false });
    assert.deepEqual(overrides.find((o) => o.name === 'size_vec'), { name: 'size_vec', type: 'vector', value: [12, 24, 36] });
});

test('vendored OpenSCAD WASM compiles a parametric .scad file with -D overrides to binary STL', async () => {
    const path = require('node:path');
    const { pathToFileURL } = require('node:url');
    const openscadUrl = pathToFileURL(path.resolve('src/main/resources/META-INF/resources/assets/vendor/openscad/openscad.js')).href;
    const { createOpenSCAD } = await import(openscadUrl);
    const scad = await createOpenSCAD({ print: () => {}, printErr: () => {} });
    const inst = scad.getInstance();
    inst.FS.writeFile('/input.scad', 'size = 15;\ncube([size, size, size], center=true);');
    const rc = inst.callMain(['/input.scad', '--export-format=binstl', '-D', 'size=25', '-o', '/output.stl']);
    assert.equal(rc, 0);
    const stl = inst.FS.readFile('/output.stl', { encoding: 'binary' });
    assert.ok(stl.byteLength >= 84, 'binary STL must contain at least header + triangle count');
});
