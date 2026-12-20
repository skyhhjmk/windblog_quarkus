/**
 * ELV Lab engine loader.
 *
 * Bridges the Rust WASM physics core (`elv_sim_core.wasm`) with a transparent
 * pure-JS fallback (`WindBlogElvCore`). Modules only ever call this object, so
 * a failed/blocked WASM fetch never breaks the bench.
 *
 * Exposes `window.WindBlogElvEngine` (or `module.exports` under Node).
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory(root);
    } else {
        root.WindBlogElvEngine = factory(root);
    }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
    'use strict';

    const Core = root.WindBlogElvCore;
    if (!Core) {
        throw new Error('WindBlogElvEngine requires WindBlogElvCore to be loaded first');
    }

    const DEFAULT_WASM_PATH = '/assets/vendor/elv-sim-wasm/elv_sim_core.wasm';

    function resolveAssetVersion() {
        try {
            const meta = root.document && root.document.querySelector
                ? root.document.querySelector('meta[name="windblog-asset-version"]')
                : null;
            return meta && meta.content ? meta.content.trim() : '';
        } catch (_) {
            return '';
        }
    }

    function resolveWasmUrl(explicitUrl) {
        if (explicitUrl) return explicitUrl;
        const version = resolveAssetVersion();
        return version
            ? DEFAULT_WASM_PATH + '?v=' + encodeURIComponent(version)
            : DEFAULT_WASM_PATH;
    }

    let wasmExports = null;
    let status = 'idle'; // idle | loading | wasm | fallback
    let loadPromise = null;
    const readyListeners = new Set();

    function notifyReady() {
        readyListeners.forEach((listener) => {
            try {
                listener(status);
            } catch (error) {
                console.error('[ELV Engine] ready listener failed', error);
            }
        });
    }

    function createWasmBindings(exp) {
        function allocDoubles(values) {
            const bytes = Math.max(8, values.length * 8);
            const ptr = exp.elv_alloc(bytes);
            if (!ptr) throw new Error('WASM allocation failed');
            const view = new Float64Array(exp.memory.buffer, ptr, values.length);
            view.set(values);
            return { ptr, bytes };
        }

        return {
            solveLinear(n, flatA, flatB) {
                if (!Number.isInteger(n) || n <= 0 || n > 4096) {
                    return { ok: false, error: 'invalid-size' };
                }
                if (!flatA || !flatB || flatA.length < n * n || flatB.length < n) {
                    return { ok: false, error: 'invalid-buffer' };
                }
                const a = allocDoubles(Array.from(flatA.slice(0, n * n)));
                const b = allocDoubles(Array.from(flatB.slice(0, n)));
                const xPtr = exp.elv_alloc(n * 8);
                let result;
                try {
                    const rc = exp.elv_solve_linear(n, a.ptr, b.ptr, xPtr);
                    if (rc === 0) {
                        const x = Array.from(new Float64Array(exp.memory.buffer, xPtr, n));
                        result = { ok: true, x };
                    } else {
                        result = { ok: false, error: rc === -2 ? 'invalid' : 'singular' };
                    }
                } finally {
                    exp.elv_free(a.ptr, a.bytes);
                    exp.elv_free(b.ptr, b.bytes);
                    exp.elv_free(xPtr, n * 8);
                }
                return result;
            },

            threePhase(params) {
                const p = params || {};
                const connection = p.connection === 'delta' ? 1 : 0;
                const za = p.za || [0, 0];
                const zb = p.zb || [0, 0];
                const zc = p.zc || [0, 0];
                const zn = p.zn || [0, 0];
                if (!Number.isFinite(p.vLl) || p.vLl <= 0) {
                    throw new Error('threePhase: invalid parameters');
                }
                const outPtr = exp.elv_alloc(Core.THREE_PHASE_OUT_LEN * 8);
                try {
                    const rc = exp.elv_three_phase(
                        connection, p.vLl,
                        za[0], za[1], zb[0], zb[1], zc[0], zc[1], zn[0], zn[1],
                        outPtr
                    );
                    if (rc !== 0) throw new Error('threePhase: WASM solver rejected inputs');
                    const flat = Array.from(
                        new Float64Array(exp.memory.buffer, outPtr, Core.THREE_PHASE_OUT_LEN)
                    );
                    return Core.threePhaseFromFlat(flat);
                } finally {
                    exp.elv_free(outPtr, Core.THREE_PHASE_OUT_LEN * 8);
                }
            },

            batteryDischarge(params) {
                const p = params || {};
                const loadW = Number(p.loadW);
                const vNominalPack = Number(p.vNominalPack);
                const ahPack = Number(p.ahPack);
                if (!Number.isFinite(loadW) || !Number.isFinite(vNominalPack) || !Number.isFinite(ahPack)
                    || vNominalPack <= 0 || ahPack <= 0) {
                    throw new Error('batteryDischarge: invalid parameters');
                }
                if (loadW <= 0) throw new Error('batteryDischarge: load must be positive');
                const chemistry = p.chemistry === 1 ? 1 : 0;
                const peukertK = p.peukertK == null ? 1.15 : Number(p.peukertK);
                const dodLimit = p.dodLimit == null ? 0.5 : Number(p.dodLimit);
                const invEff = p.invEff == null ? 0.9 : Number(p.invEff);
                const ageFactor = p.ageFactor == null ? 1.0 : Number(p.ageFactor);
                const tempC = Number.isFinite(p.tempC) ? Number(p.tempC) : 25;
                const maxSamples = Number.isInteger(p.maxSamples) && p.maxSamples >= 0 ? p.maxSamples : 200;
                const sampleCount = maxSamples;
                const bytes = Math.max(8, sampleCount * Core.BATTERY_SAMPLE_STRIDE * 8);
                const outPtr = exp.elv_alloc(bytes);
                try {
                    if (sampleCount > 0) {
                        const outView = new Float64Array(exp.memory.buffer, outPtr, sampleCount * 5);
                        outView.fill(Number.NaN);
                    }
                    const runtimeS = exp.elv_battery_discharge(
                        loadW, vNominalPack, ahPack, peukertK, dodLimit, invEff, ageFactor,
                        tempC, chemistry, outPtr, sampleCount
                    );
                    if (runtimeS === -1) throw new Error('batteryDischarge: invalid parameters');
                    if (runtimeS === -2) throw new Error('batteryDischarge: load must be positive');
                    const raw = sampleCount > 0
                        ? new Float64Array(exp.memory.buffer, outPtr, sampleCount * 5)
                        : null;
                    const samples = [];
                    if (raw) {
                        for (let i = 0; i < sampleCount; i++) {
                            const base = i * 5;
                            if (!Number.isFinite(raw[base])) break;
                            samples.push({
                                t: raw[base], v: raw[base + 1], soc: raw[base + 2],
                                loadW: raw[base + 3], current: raw[base + 4]
                            });
                        }
                    }
                    const eff = Core.clamp(invEff, 0.5, 1.0);
                    const age = Core.clamp(ageFactor, 0.3, 1.0);
                    const dod = Core.clamp(dodLimit, 0.05, 0.98);
                    const capacityRefAh = ahPack * age * Core.temperatureDerate(chemistry, tempC);
                    return {
                        runtimeS,
                        samples,
                        capacityRefAh,
                        cutoffV: vNominalPack * 0.875,
                        usableWh: vNominalPack * capacityRefAh * dod,
                        truncated: runtimeS >= Core.BATTERY_MAX_RUNTIME_S,
                        invEff: eff
                    };
                } finally {
                    exp.elv_free(outPtr, bytes);
                }
            }
        };
    }

    function init(url) {
        if (loadPromise) return loadPromise;
        status = 'loading';
        loadPromise = (async () => {
            try {
                if (typeof WebAssembly === 'undefined' || typeof fetch !== 'function') {
                    throw new Error('WebAssembly or fetch unavailable');
                }
                const response = await fetch(resolveWasmUrl(url));
                if (!response.ok) throw new Error('HTTP ' + response.status);
                let instance;
                if (typeof WebAssembly.instantiateStreaming === 'function') {
                    try {
                        ({ instance } = await WebAssembly.instantiateStreaming(response.clone(), {}));
                    } catch (_) {
                        const buffer = await response.arrayBuffer();
                        ({ instance } = await WebAssembly.instantiate(buffer, {}));
                    }
                } else {
                    const buffer = await response.arrayBuffer();
                    ({ instance } = await WebAssembly.instantiate(buffer, {}));
                }
                const exp = instance.exports;
                if (!exp || typeof exp.elv_three_phase !== 'function'
                    || typeof exp.elv_battery_discharge !== 'function'
                    || typeof exp.elv_solve_linear !== 'function') {
                    throw new Error('unexpected WASM exports');
                }
                wasmExports = exp;
                status = 'wasm';
            } catch (error) {
                console.warn('[ELV Engine] Rust WASM unavailable, using JS fallback:', error);
                wasmExports = null;
                status = 'fallback';
            }
            notifyReady();
            return engine;
        })();
        return loadPromise;
    }

    const engine = {
        get status() {
            return status;
        },
        get isWasm() {
            return status === 'wasm' && wasmExports != null;
        },
        init,
        onReady(listener) {
            if (typeof listener !== 'function') return function () {};
            if (status === 'wasm' || status === 'fallback') {
                listener(status);
                return function () {};
            }
            readyListeners.add(listener);
            return function () {
                readyListeners.delete(listener);
            };
        },
        solveLinear(n, a, b) {
            if (engine.isWasm) return createWasmBindings(wasmExports).solveLinear(n, a, b);
            return Core.solveLinear(n, a, b);
        },
        threePhase(params) {
            if (engine.isWasm) return createWasmBindings(wasmExports).threePhase(params);
            return Core.threePhase(params);
        },
        batteryDischarge(params) {
            if (engine.isWasm) return createWasmBindings(wasmExports).batteryDischarge(params);
            return Core.batteryDischarge(params);
        }
    };

    // Avoid constructing bindings on every call: cache once per instance.
    let cachedBindings = null;
    const rawSolveLinear = engine.solveLinear;
    const rawThreePhase = engine.threePhase;
    const rawBatteryDischarge = engine.batteryDischarge;
    engine.solveLinear = function (n, a, b) {
        if (status === 'wasm' && wasmExports) {
            if (!cachedBindings) cachedBindings = createWasmBindings(wasmExports);
            return cachedBindings.solveLinear(n, a, b);
        }
        return rawSolveLinear(n, a, b);
    };
    engine.threePhase = function (params) {
        if (status === 'wasm' && wasmExports) {
            if (!cachedBindings) cachedBindings = createWasmBindings(wasmExports);
            return cachedBindings.threePhase(params);
        }
        return rawThreePhase(params);
    };
    engine.batteryDischarge = function (params) {
        if (status === 'wasm' && wasmExports) {
            if (!cachedBindings) cachedBindings = createWasmBindings(wasmExports);
            return cachedBindings.batteryDischarge(params);
        }
        return rawBatteryDischarge(params);
    };

    return engine;
});
