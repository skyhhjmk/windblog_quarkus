// Run with: node --test scripts/elv-sim-core.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const Core = require('../src/main/resources/META-INF/resources/assets/js/elv-core.js');

const wasmPath = path.resolve(
    __dirname,
    '../src/main/resources/META-INF/resources/assets/vendor/elv-sim-wasm/elv_sim_core.wasm'
);

async function loadWasm() {
    const bytes = fs.readFileSync(wasmPath);
    const { instance } = await WebAssembly.instantiate(bytes, {});
    const exp = instance.exports;
    const memF64 = () => new Float64Array(exp.memory.buffer);
    const memU8 = () => new Uint8Array(exp.memory.buffer);

    function writeDoubles(values) {
        const bytesLen = values.length * 8;
        const ptr = exp.elv_alloc(bytesLen);
        assert.ok(ptr, 'allocation failed');
        const view = new Float64Array(exp.memory.buffer, ptr, values.length);
        view.set(values);
        return { ptr, bytesLen };
    }

    return {
        exp,
        alloc: exp.elv_alloc,
        free: exp.elv_free,
        solveLinear(n, a, b) {
            const aBuf = writeDoubles(a);
            const bBuf = writeDoubles(b);
            const xPtr = exp.elv_alloc(n * 8);
            const rc = exp.elv_solve_linear(n, aBuf.ptr, bBuf.ptr, xPtr);
            const x = rc === 0 ? Array.from(new Float64Array(exp.memory.buffer, xPtr, n)) : null;
            exp.elv_free(aBuf.ptr, aBuf.bytesLen);
            exp.elv_free(bBuf.ptr, bBuf.bytesLen);
            exp.elv_free(xPtr, n * 8);
            return { rc, x };
        },
        threePhase(connection, vLl, za, zb, zc, znRe, znIm) {
            const outPtr = exp.elv_alloc(24 * 8);
            const rc = exp.elv_three_phase(
                connection, vLl,
                za[0], za[1], zb[0], zb[1], zc[0], zc[1], znRe, znIm,
                outPtr
            );
            const flat = rc === 0 ? Array.from(new Float64Array(exp.memory.buffer, outPtr, 24)) : null;
            exp.elv_free(outPtr, 24 * 8);
            return { rc, flat };
        },
        batteryDischarge(params) {
            const maxSamples = params.maxSamples || 200;
            const outPtr = exp.elv_alloc(maxSamples * 5 * 8);
            const runtimeS = exp.elv_battery_discharge(
                params.loadW, params.vNominalPack, params.ahPack,
                params.peukertK, params.dodLimit, params.invEff,
                params.ageFactor, params.tempC, params.chemistry,
                outPtr, maxSamples
            );
            const raw = Array.from(new Float64Array(exp.memory.buffer, outPtr, maxSamples * 5));
            exp.elv_free(outPtr, maxSamples * 5 * 8);
            const samples = [];
            for (let i = 0; i < maxSamples; i++) {
                const base = i * 5;
                if (raw[base + 3] === 0 && raw[base + 4] === 0 && raw[base] === 0 && i > 0) break;
                samples.push({
                    t: raw[base],
                    v: raw[base + 1],
                    soc: raw[base + 2],
                    loadW: raw[base + 3],
                    current: raw[base + 4]
                });
            }
            return { runtimeS, samples };
        }
    };
}

function assertClose(actual, expected, tolerance, label) {
    assert.ok(
        Math.abs(actual - expected) <= tolerance,
        `${label || 'value'}: expected ${expected}, got ${actual}`
    );
}

test('WASM and JS linear solvers agree and detect singular matrices', async () => {
    const wasm = await loadWasm();
    const cases = [
        { n: 2, a: [2, 1, 1, 3], b: [5, 10] },
        { n: 3, a: [0, 1, 3, 1, 1, 2, 2, 4, 5], b: [1, 3, 8] },
        { n: 3, a: [4, -2, 1, -2, 4, -2, 1, -2, 4], b: [11, -16, 17] }
    ];
    for (const c of cases) {
        const js = Core.solveLinear(c.n, c.a, c.b);
        assert.equal(js.ok, true);
        const w = wasm.solveLinear(c.n, c.a, c.b);
        assert.equal(w.rc, 0);
        for (let i = 0; i < c.n; i++) assertClose(w.x[i], js.x[i], 1e-9, 'x[' + i + ']');
    }
    const singular = Core.solveLinear(2, [1, 2, 2, 4], [1, 2]);
    assert.equal(singular.ok, false);
    assert.equal(wasm.solveLinear(2, [1, 2, 2, 4], [1, 2]).rc, -1);
});

test('WASM and JS three-phase agree for balanced, unbalanced, open-neutral and delta', async () => {
    const wasm = await loadWasm();
    const cases = [
        {
            name: 'balanced star',
            connection: 0, vLl: 380,
            za: [10, 0], zb: [10, 0], zc: [10, 0], znRe: 0, znIm: 0
        },
        {
            name: 'unbalanced star with neutral impedance',
            connection: 0, vLl: 400,
            za: [10, 2], zb: [20, 4], zc: [40, 8], znRe: 0.05, znIm: 0.01
        },
        {
            name: 'open neutral',
            connection: 0, vLl: 380,
            za: [10, 0], zb: [20, 0], zc: [40, 0], znRe: -1, znIm: 0
        },
        {
            name: 'balanced delta',
            connection: 1, vLl: 380,
            za: [30, 3], zb: [30, 3], zc: [30, 3], znRe: 0, znIm: 0
        }
    ];
    for (const c of cases) {
        const params = {
            connection: c.connection === 1 ? 'delta' : 'star',
            vLl: c.vLl, za: c.za, zb: c.zb, zc: c.zc, zn: [c.znRe, c.znIm]
        };
        const js = Core.threePhase(params);
        const jsFlat = Core.threePhaseRaw(c.connection, c.vLl, ...c.za, ...c.zb, ...c.zc, c.znRe, c.znIm);
        const w = wasm.threePhase(c.connection, c.vLl, c.za, c.zb, c.zc, c.znRe, c.znIm);
        assert.equal(w.rc, 0, c.name);
        assert.equal(jsFlat.length, 24);
        for (let i = 0; i < 24; i++) {
            assertClose(w.flat[i], jsFlat[i], 1e-6, c.name + ' field ' + Core.THREE_PHASE_FIELDS[i]);
        }
        assert.ok(js.P > 0, c.name + ' active power should be positive');
        assert.ok(js.pf <= 1.0000001 && js.pf >= 0, c.name + ' power factor in range');
    }
});

test('three-phase balanced 380V star matches textbook values', async () => {
    const wasm = await loadWasm();
    const w = wasm.threePhase(0, 380, [10, 0], [10, 0], [10, 0], 0, 0);
    const out = Core.threePhaseFromFlat(w.flat);
    const vPhase = 380 / Math.sqrt(3);
    assertClose(Core.phaseMagnitude(out.Ia), vPhase / 10, 1e-4);
    assertClose(out.P, 3 * (vPhase * vPhase) / 10, 1e-2);
    assertClose(Core.phaseMagnitude(out.In), 0, 1e-6);
    assertClose(out.unbalance, 0, 1e-6);
});

test('WASM and JS battery discharge agree closely', async () => {
    const wasm = await loadWasm();
    const params = {
        loadW: 1000, vNominalPack: 192, ahPack: 100,
        peukertK: 1.15, dodLimit: 0.5, invEff: 0.9,
        ageFactor: 0.9, tempC: 20, chemistry: 0,
        maxSamples: 120
    };
    const js = Core.batteryDischarge(params);
    const w = wasm.batteryDischarge(params);
    assert.ok(js.runtimeS >= 8 * 3600 && js.runtimeS <= 11 * 3600, 'AGM runtime plausible: ' + js.runtimeS);
    assert.ok(Math.abs(w.runtimeS - js.runtimeS) <= 2, `runtime parity: wasm=${w.runtimeS} js=${js.runtimeS}`);
    assert.ok(js.samples.length <= 120);
    assert.equal(js.samples.length, w.samples.length);
    const last = js.samples.length - 1;
    assertClose(js.samples[0].soc, 1, 1e-9);
    assertClose(js.samples[last].soc, w.samples[last].soc, 1e-5);
    assertClose(js.samples[last].v, w.samples[last].v, 0.05);
    assert.ok(js.samples[last].soc <= 0.5 + 1e-6);
});

test('battery pack sizing handles series and parallel strings', () => {
    const pack = Core.batteryPack({ chemistry: 1, series: 4, parallel: 2, blockV: 12.8, blockAh: 100 });
    assert.equal(pack.vNominalPack, 51.2);
    assert.equal(pack.ahPack, 200);
    assert.equal(pack.blocks, 8);
    assertClose(pack.kwh, 10.24, 1e-9);
});

test('dc network solves voltage drop, fuse clearing and reversed polarity', async () => {
    const wasm = await loadWasm();
    const state = {
        sourceV: 24,
        sourceR: 0.05,
        branches: [
            { id: 'router', label: '路由器', wireR: 0.2, loadW: 24, fuseA: 2 },
            { id: 'camera', label: '摄像头', wireR: 0.5, loadW: 12, fuseA: 1 },
            { id: 'heater', label: '加热器', wireR: 0.1, loadW: 180, fuseA: 5 }
        ]
    };
    const js = Core.dcNetwork(state);
    const wasmSolver = (n, a, b) => {
        const res = wasm.solveLinear(n, a, b);
        assert.equal(res.rc, 0);
        return res.x;
    };
    const viaWasm = Core.dcNetwork({ ...state, solver: wasmSolver });
    for (let i = 0; i < 3; i++) {
        assertClose(viaWasm.branches[i].nodeV, js.branches[i].nodeV, 1e-9);
        assertClose(viaWasm.source.vTerminal, js.source.vTerminal, 1e-9);
    }
    const heater = js.branches.find((b) => b.id === 'heater');
    assert.equal(heater.blown, true, '5A wire carrying ~5.6A should blow its fuse');
    assert.equal(js.branches.filter((b) => b.blown).length, 1);
    assert.ok(js.source.vTerminal < 24 && js.source.vTerminal > 23);
    assert.ok(js.warnings.some((w) => w.code === 'FUSE'));

    const reversed = Core.dcNetwork({ ...state, polarity: -1 });
    assert.ok(reversed.source.vTerminal < 0);
    assert.ok(reversed.warnings.some((w) => w.code === 'POLARITY'));
});

test('wire, breaker, RCD and earthing helpers produce realistic values', () => {
    const drop = Core.voltageDrop({ voltage: 24, currentA: 5, lengthM: 20, areaMm2: 2.5, material: 'copper', tempC: 20 });
    // R = 0.01724 * 40 / 2.5 = 0.27584 ohm -> 1.3792 V drop at 5 A
    assertClose(drop.rOhm, 0.27584, 1e-5);
    assertClose(drop.dropV, 1.3792, 1e-4);
    assertClose(drop.dropPct, (1.3792 / 24) * 100, 1e-3);

    assert.equal(Core.breakerBehavior(16, 16, 'C').state, 'ok');
    assert.equal(Core.breakerBehavior(20, 16, 'C').state, 'warm');
    assert.equal(Core.breakerBehavior(30, 16, 'C').state, 'overload');
    const magnetic = Core.breakerBehavior(100, 16, 'C');
    assert.equal(magnetic.state, 'magnetic');
    assert.equal(magnetic.tripSeconds, 0.02);

    const rcdTrip = Core.rcdBehavior(42, 30);
    assert.equal(rcdTrip.tripped, true);
    assert.ok(rcdTrip.tripTimeS > 0 && rcdTrip.tripTimeS <= 0.3);
    assert.equal(Core.rcdBehavior(20, 30).tripped, false);

    const tt = Core.earthingFault({ system: 'TT', u0: 220, ra: 20, rb: 10, hasRcd: true, rcdMa: 30, breakerA: 16 });
    assertClose(tt.faultCurrentA, 220 / 30, 1e-6);
    assert.equal(tt.breaker.state !== 'magnetic', true, 'TT fault current should not trip a C16 magnetically');
    assert.equal(tt.rcd.tripped, true);
    assert.equal(tt.clearedBy, 'rcd');
    assert.ok(tt.touchVoltageV > 50);

    const tn = Core.earthingFault({ system: 'TN-S', u0: 220, supplyZs: 0.25, r1r2: 0.8, breakerA: 16, curve: 'C' });
    assert.ok(tn.faultCurrentA > 200);
    assert.equal(tn.breaker.state, 'magnetic');
    // Touch voltage can exceed 50 V during the fault; TN-S clears it in ~20 ms.
    assert.equal(tn.touchAboveSafe, true);
    assert.equal(tn.clearedBy, 'magnetic');
    assert.equal(tn.persistentHazard, false);
});

test('rack budget catches overlap, overload and heat', () => {
    const placements = [
        { id: 'ups', name: 'UPS', startU: 1, sizeU: 2, weightKg: 28, powerW: 60 },
        { id: 'pdu', name: 'PDU', startU: 3, sizeU: 1, weightKg: 4, powerW: 0 },
        { id: 'srv1', name: '服务器 1', startU: 10, sizeU: 4, weightKg: 28, powerW: 800 },
        { id: 'srv2', name: '服务器 2', startU: 14, sizeU: 4, weightKg: 28, powerW: 800 },
        { id: 'srv3', name: '服务器 3', startU: 18, sizeU: 4, weightKg: 28, powerW: 800 },
        { id: 'srv4', name: '服务器 4', startU: 22, sizeU: 4, weightKg: 28, powerW: 800 }
    ];
    const budget = Core.rackBudget(placements, { heightU: 42, weightLimitKg: 800, powerLimitW: 3000, tempRiseC: 10 });
    assert.equal(budget.usedU, 19);
    assert.equal(budget.freeU, 23);
    assert.match(budget.errors[0], /功耗|供电容量/);
    assert.ok(budget.btuH > 10000);
    assert.ok(budget.requiredCfm > 300);

    const conflict = Core.rackBudget([
        { name: 'A', startU: 5, sizeU: 2, weightKg: 10, powerW: 100 },
        { name: 'B', startU: 6, sizeU: 1, weightKg: 5, powerW: 100 }
    ]);
    assert.ok(conflict.errors.some((e) => e.includes('冲突')));
    assert.equal(Core.findFreeRackSlot([{ startU: 1, sizeU: 2 }], 2, 42), 3);
});

test('PDU phase loads, neutral current and overload are computed', () => {
    const balanced = Core.pduLoads({
        type: '3p32',
        outlets: [
            { on: true, deviceW: 2000, pf: 1, phase: 0 },
            { on: true, deviceW: 2000, pf: 1, phase: 1 },
            { on: true, deviceW: 2000, pf: 1, phase: 2 }
        ]
    });
    assert.equal(balanced.phases, 3);
    balanced.phaseLoads.forEach((ph) => {
        assertClose(ph.currentA, 2000 / 220, 1e-6);
        assert.ok(ph.state === 'ok');
    });
    assertClose(balanced.neutralA, 0, 1e-6);
    assert.equal(balanced.state, 'ok');

    const unbalanced = Core.pduLoads({
        type: '3p32',
        outlets: [
            { on: true, deviceW: 6000, pf: 1, phase: 0 },
            { on: true, deviceW: 1000, pf: 1, phase: 1 }
        ]
    });
    assert.ok(unbalanced.neutralA > 5);
    assert.equal(unbalanced.phaseLoads[0].state, 'warn');
    assert.equal(unbalanced.phaseLoads[0].w, 6000);

    const overloaded = Core.pduLoads({
        type: '1p16',
        outlets: [{ on: true, deviceW: 3800, pf: 1 }]
    });
    assert.equal(overloaded.state, 'trip');
    assert.ok(overloaded.loadPct > 100);
});

test('PoE budget and cable drop match 802.3 class expectations', () => {
    const at = Core.poePortBudget({ classId: 'at', lengthM: 100, awg: 24 });
    assert.equal(at.feasible, true);
    assert.equal(at.pseAllocW, 30);
    assert.ok(at.pseActualW < 30 && at.pseActualW > 25.5);
    assert.ok(at.vPd > 44 && at.vPd < 53);
    assertClose(at.loopR, 8.4, 1e-6);

    const over = Core.poeBudget({
        switchBudgetW: 60,
        ports: [
            { active: true, classId: 'at', lengthM: 50, awg: 24 },
            { active: true, classId: 'bt3', lengthM: 50, awg: 24 }
        ]
    });
    assert.equal(over.exceeded, true);
    assert.ok(over.warnings.some((w) => w.code === 'POE-BUDGET'));

    const longCable = Core.poePortBudget({ classId: 'bt4', lengthM: 120, awg: 26 });
    assert.equal(longCable.lengthOk, false);
});

test('T568B cable analyzer passes correct straight cable and explains faults', () => {
    const good = Core.analyzeCable({ endB: Core.t568Standard('B') });
    assert.equal(good.passed, true);
    assert.equal(good.straight, true);
    assert.equal(good.pins.every((p) => p.status === 'ok'), true);

    const crossover = Core.analyzeCable({ endB: Core.t568Standard('A') });
    assert.equal(crossover.crossover, true);
    assert.equal(crossover.passed, false);
    assert.ok(crossover.issues.some((i) => i.includes('交叉线')));

    const swapped = Core.t568Standard('B');
    [swapped[0], swapped[1]] = [swapped[1], swapped[0]];
    const swappedResult = Core.analyzeCable({ endB: swapped });
    assert.equal(swappedResult.passed, false);
    assert.ok(swappedResult.pins.some((p) => p.status === 'wrong' || p.status === 'swap'));

    const open = Core.t568Standard('B');
    open[5] = null;
    const openResult = Core.analyzeCable({ endB: open });
    assert.equal(openResult.passed, false);
    assert.equal(openResult.counts.open, 1);
});

test('AC waveform generator produces expected peak and phase lag', () => {
    const wave = Core.waveformSamples({ vRms: 220, freqHz: 50, cycles: 1, points: 101, currentRms: 10, pf: 0.5 });
    assertClose(wave.vPeak, 220 * Math.SQRT2, 1e-9);
    assertClose(Math.max(...wave.v), wave.vPeak, 0.01);
    const quarter = 25; // 90 degrees at 101 points per cycle
    assertClose(wave.v[quarter], wave.vPeak, 0.01);
    // Current lags voltage by 60 degrees (pf 0.5): negative at zero crossing,
    // still positive but below peak when voltage peaks.
    assert.ok(wave.i[0] < 0, 'lagging current starts negative');
    assert.ok(wave.i[quarter] > 0 && wave.i[quarter] < wave.iPeak, 'lagging current peaks 60 degrees later');
    assertClose(wave.i[42], wave.iPeak, 0.05);
});

test('general circuit network solves DC series, parallel and open branches', () => {
    const nodes = { p: 'p', g: 'g', r2: 'r2' };
    // Series: 12 V source (0.5 Ω) -> 10 Ω load
    const series = Core.solveCircuitNetwork({
        mode: 'dc',
        branches: [
            { id: 'src', kind: 'source', from: nodes.p, to: nodes.g, sourceV: 12, sourceR: 0.5 },
            { id: 'r1', kind: 'resistor', from: nodes.p, to: nodes.g, value: 10 }
        ]
    });
    assert.equal(series.ok, true);
    assertClose(series.nodes.p.re, 12 * 10 / 10.5, 1e-6);
    const src = series.branches.find((b) => b.id === 'src');
    const r1 = series.branches.find((b) => b.id === 'r1');
    assertClose(src.iMag, 12 / 10.5, 1e-6);
    assertClose(src.powerW, -(12 * 10 / 10.5) * (12 / 10.5), 1e-6);
    assertClose(r1.powerW, (12 / 10.5) * (12 / 10.5) * 10, 1e-6);

    // Parallel with a switch: open switch adds no current, closed adds branch.
    const baseBranches = [
        { id: 'src', kind: 'source', from: 'p', to: 'g', sourceV: 12, sourceR: 0.1 },
        { id: 'r1', kind: 'resistor', from: 'p', to: 'g', value: 10 },
        { id: 'r2', kind: 'resistor', from: 'p', to: 'g', value: 20 }
    ];
    const openSw = Core.solveCircuitNetwork({
        mode: 'dc',
        branches: baseBranches.concat([{ id: 'sw', kind: 'switch', from: 'p', to: 'r3', closed: false }, { id: 'r3', kind: 'resistor', from: 'r3', to: 'g', value: 20 }])
    });
    const closedSw = Core.solveCircuitNetwork({
        mode: 'dc',
        branches: baseBranches.concat([{ id: 'sw', kind: 'switch', from: 'p', to: 'r3', closed: true }, { id: 'r3', kind: 'resistor', from: 'r3', to: 'g', value: 20 }])
    });
    assertClose(openSw.nodes.r3.re, 0, 1e-9);
    assert.ok(closedSw.nodes.p.re < openSw.nodes.p.re, 'extra parallel load pulls the bus down');
    assert.ok(closedSw.branches.find((b) => b.id === 'r3').iMag > 0.5);

    // Blown fuse (open branch) cuts the load; disconnected networks stay at 0 V.
    const blown = Core.solveCircuitNetwork({
        mode: 'dc',
        branches: [
            { id: 'src', kind: 'source', from: 'p', to: 'g', sourceV: 12, sourceR: 0.1 },
            { id: 'f1', kind: 'fuse', from: 'p', to: 'load', blown: true },
            { id: 'r', kind: 'resistor', from: 'load', to: 'g', value: 10 },
            { id: 'orphan', kind: 'resistor', from: 'a', to: 'b', value: 5 }
        ]
    });
    assert.equal(blown.ok, true);
    assertClose(blown.branches.find((b) => b.id === 'r').iMag, 0, 1e-9);
    assertClose(blown.nodes.a.re, 0, 1e-6);

    // Directly shorted source reports a short-circuit warning.
    const shorted = Core.solveCircuitNetwork({
        mode: 'dc',
        branches: [{ id: 'src', kind: 'source', from: 'p', to: 'p', sourceV: 12, sourceR: 0.5 }]
    });
    assert.ok(shorted.warnings.some((w) => w.code === 'SOURCE-SHORT'));
    assertClose(shorted.branches[0].iMag, 24, 1e-9);
});

test('general circuit network solves single-phase AC with parallel RC', () => {
    const result = Core.solveCircuitNetwork({
        mode: 'ac',
        freqHz: 50,
        branches: [
            { id: 'src', kind: 'source', from: 'p', to: 'g', sourceV: 12, sourceR: 0.01 },
            { id: 'r', kind: 'resistor', from: 'p', to: 'g', value: 100 },
            { id: 'c', kind: 'capacitor', from: 'p', to: 'g', farad: 10e-6 }
        ]
    });
    assert.equal(result.ok, true);
    const omega = 2 * Math.PI * 50;
    const xc = 1 / (omega * 10e-6);
    const y = { re: 1 / 100, im: 1 / xc }; // capacitor admittance is +jωC
    const g = { re: 1 / 0.01, im: 0 };
    const denom = { re: g.re + y.re, im: g.im + y.im };
    const vp = Core.solveLinear(2, [denom.re, -denom.im, denom.im, denom.re], [12 / 0.01, 0]);
    assert.equal(vp.ok, true);
    const expectedV = { re: vp.x[0], im: vp.x[1] };
    const actual = result.nodes.p;
    assertClose(actual.re, expectedV.re, 1e-6);
    assertClose(actual.im, expectedV.im, 1e-6);
    const rc = result.branches.find((b) => b.id === 'c');
    // Capacitive load: current through C leads the node voltage by 90°.
    const ic = { re: rc.i.re, im: rc.i.im };
    const vc = result.nodes.p;
    const cross = vc.re * ic.im - vc.im * ic.re;
    assert.ok(cross > 0, 'capacitor current leads voltage');

    // Series R-L-C: verify magnitude against the closed-form impedance.
    const series = Core.solveCircuitNetwork({
        mode: 'ac',
        freqHz: 50,
        branches: [
            { id: 'src', kind: 'source', from: 'p', to: 'g', sourceV: 10, sourceR: 0.001 },
            { id: 'r', kind: 'resistor', from: 'p', to: 'a', value: 100 },
            { id: 'l', kind: 'inductor', from: 'a', to: 'b', henry: 0.2 },
            { id: 'c', kind: 'capacitor', from: 'b', to: 'g', farad: 20e-6 }
        ]
    });
    const xl = omega * 0.2;
    const xc2 = 1 / (omega * 20e-6);
    const expectedZ = Math.sqrt(100.001 * 100.001 + (xl - xc2) * (xl - xc2));
    assertClose(series.branches.find((b) => b.id === 'r').iMag, 10 / expectedZ, 1e-5);
});

const rackServer = { startU: 4, sizeU: 2, powerW: 600, weightKg: 26, cfm: 95, staticPa: 120 };

test('机柜：空柜等温无流；单 U 密封柜符合串联风阻解析解', () => {
    const empty = Core.rackThermal(Core.rackBudget([]), { supplyC: 20, returnC: 20 });
    assert.equal(empty.hottest, null);
    for (const row of empty.rows) {
        assertClose(row.frontC, 20, 1e-8);
        assertClose(row.rearC, 20, 1e-8);
        assertClose(row.cfm, 0, 1e-8);
    }
    const one = Core.rackBudget([{ ...rackServer, sizeU: 1, startU: 1 }], { heightU: 1 });
    const result = Core.rackThermal(one);
    const flow = rackServer.cfm / (1 + 2 * rackServer.cfm / (4 * rackServer.staticPa));
    assertClose(result.supplyCfm, flow, 1e-8);
    assertClose(result.rows[0].deltaPa, -2 * flow / 4, 1e-8);
    assertClose(result.heatOutW, 600, 1e-8);
});

test('机柜：盲板、风扇方向、送风压力和门板阻力改变风道并满足稳态守恒', () => {
    const budget = Core.rackBudget([rackServer]);
    const open = Core.rackThermal(budget);
    const closed = Core.rackThermal(budget, { blanking: true });
    const pressure = Core.rackThermal(budget, { pressurePa: 4 });
    const restricted = Core.rackThermal(budget, { openingPct: 40 });
    const reverse = Core.rackThermal(Core.rackBudget([{ ...rackServer, reverse: true }]));
    assert.equal(open.rows.length, 42);
    assert.ok(open.gapReturnCfm > 0);
    assert.equal(closed.gapReturnCfm, 0);
    assertClose(closed.hottest.inletC, 22, 1e-8);
    assert.ok(pressure.gapReturnCfm < open.gapReturnCfm);
    assert.ok(pressure.hottest.inletC < open.hottest.inletC);
    assert.ok(restricted.hottest.inletC > open.hottest.inletC);
    assert.ok(reverse.hottest.cfm < 0 && reverse.supplyCfm < 0);
    assert.equal(reverse.hottest.inletC, reverse.hottest.rearC);
    for (const result of [open, closed, pressure, restricted, reverse]) {
        assertClose(result.heatOutW, 600, 1e-7);
        assertClose(result.rows.reduce((q, row) => q + row.cfm, 0), result.supplyCfm, 1e-7);
    }
});

test('机柜：开机升温有热惯性，Rust WASM 与 JS 逐 U 一致', async () => {
    const wasm = await loadWasm();
    const budget = Core.rackBudget([rackServer, { ...rackServer, startU: 36, reverse: true }]);
    const warm = Core.rackThermal(budget, { seconds: 120 });
    const initial = Core.rackThermal(budget, { seconds: 30 });
    const steady = Core.rackThermal(budget);
    assert.ok(warm.hottest.outletC > initial.hottest.outletC);
    assert.ok(warm.hottest.outletC < steady.hottest.outletC);
    assertClose(steady.heatOutW, 1200, 1e-7);
    const native = Core.rackThermal(budget, { seconds: 120 }, (n, a, b) => {
        const { rc, x } = wasm.solveLinear(n, a, b);
        return { ok: rc === 0, x };
    });
    warm.rows.forEach((row, i) => {
        for (const field of ['frontC', 'rearC', 'cfm', 'deltaPa']) assertClose(native.rows[i][field], row[field], 1e-7);
    });
});
