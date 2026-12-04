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
        Number, String, Math, Boolean, parseInt,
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
    assert.equal(cfg.background, '#111827');
});
