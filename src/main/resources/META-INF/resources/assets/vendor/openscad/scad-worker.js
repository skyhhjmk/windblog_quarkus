// /assets/vendor/openscad/scad-worker.js
// Dedicated ES module Web Worker for compiling OpenSCAD (.scad) models to binary STL
// using the self-hosted OpenSCAD WebAssembly runtime.
import { createOpenSCAD } from './openscad.js';

const IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

function formatDefineArg(entry) {
    if (!entry || typeof entry !== 'object') return null;
    const name = String(entry.name || '').trim();
    if (!IDENTIFIER_RE.test(name)) return null;

    if (entry.type === 'boolean') {
        return name + '=' + (entry.value ? 'true' : 'false');
    }
    if (entry.type === 'number') {
        const num = Number(entry.value);
        if (!Number.isFinite(num)) return null;
        return name + '=' + String(num);
    }
    if (entry.type === 'string') {
        return name + '=' + JSON.stringify(String(entry.value ?? ''));
    }
    if (entry.type === 'vector' && Array.isArray(entry.value)) {
        const nums = entry.value.map((n) => Number(n));
        if (nums.length === 0 || nums.some((n) => !Number.isFinite(n))) return null;
        return name + '=[' + nums.join(',') + ']';
    }
    return null;
}

self.onmessage = async (event) => {
    const data = event && event.data ? event.data : {};
    const id = data.id;
    const code = typeof data.code === 'string' ? data.code : '';
    const overrides = Array.isArray(data.overrides) ? data.overrides : [];

    if (!code.trim()) {
        self.postMessage({ id, ok: false, error: 'SCAD 源码为空', logs: [] });
        return;
    }

    const logs = [];
    const startedAt = Date.now();
    try {
        const scad = await createOpenSCAD({
            print: (line) => {
                if (line && logs.length < 200) logs.push(String(line));
            },
            printErr: (line) => {
                if (line && logs.length < 200) logs.push(String(line));
            }
        });
        const instance = scad.getInstance();
        instance.FS.writeFile('/input.scad', code);

        const args = ['/input.scad', '--export-format=binstl'];
        for (const entry of overrides) {
            const def = formatDefineArg(entry);
            if (def) {
                args.push('-D', def);
            }
        }
        args.push('-o', '/output.stl');

        let exitCode = 0;
        try {
            exitCode = instance.callMain(args);
        } catch (runErr) {
            // Emscripten may throw ExitStatus on non-zero exit
            if (runErr && typeof runErr.status === 'number') {
                exitCode = runErr.status;
            } else {
                throw runErr;
            }
        }

        if (exitCode !== 0) {
            const errHint = logs.find((l) => /ERROR:|Parser error/i.test(l)) || logs[logs.length - 1] || ('退出码 ' + exitCode);
            self.postMessage({
                id,
                ok: false,
                error: 'OpenSCAD 编译失败：' + errHint,
                logs
            });
            return;
        }

        let stlBytes;
        try {
            stlBytes = instance.FS.readFile('/output.stl', { encoding: 'binary' });
        } catch (readErr) {
            self.postMessage({
                id,
                ok: false,
                error: 'OpenSCAD 未生成有效的 3D 几何体（可能模型为空或仅包含 2D 图形）',
                logs
            });
            return;
        }

        if (!stlBytes || stlBytes.byteLength < 84) {
            self.postMessage({
                id,
                ok: false,
                error: '生成的 STL 数据为空或无效',
                logs
            });
            return;
        }

        // Copy into a standalone ArrayBuffer before transferring to avoid detaching Emscripten heap
        const copy = new Uint8Array(stlBytes.byteLength);
        copy.set(stlBytes);
        const stlBuffer = copy.buffer;

        self.postMessage(
            {
                id,
                ok: true,
                stlBuffer,
                logs,
                elapsedMs: Date.now() - startedAt
            },
            [stlBuffer]
        );
    } catch (err) {
        self.postMessage({
            id,
            ok: false,
            error: 'OpenSCAD 渲染异常：' + (err && err.message ? err.message : String(err)),
            logs
        });
    }
};
