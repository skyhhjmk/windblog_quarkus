/**
 * ELV Lab shared physics & domain engine (pure JavaScript).
 *
 * This module is both the JS fallback for the Rust WASM core
 * (`assets/vendor/elv-sim-wasm/elv_sim_core.wasm`) and the home of the
 * electrical/network/facility calculations that run directly in JS.
 *
 * Loaded as a classic script in the browser (`window.WindBlogElvCore`) and
 * required by Node tests (`require('../src/.../elv-core.js')`).
 *
 * The three numeric kernels (`solveLinear`, `threePhase`, `batteryDischarge`)
 * intentionally mirror `rust-wasm/elv-sim-core/src/lib.rs` formula-for-formula
 * so that the WASM path and the fallback agree within floating-point tolerance.
 * See `scripts/elv-sim-core.test.cjs` for the parity checks.
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.WindBlogElvCore = factory();
    }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    // ---------------------------------------------------------------------
    // Constants
    // ---------------------------------------------------------------------

    const THREE_PHASE_FIELDS = [
        'Ia_re', 'Ia_im', 'Ib_re', 'Ib_im', 'Ic_re', 'Ic_im', 'In_re', 'In_im',
        'Pa', 'Qa', 'Pb', 'Qb', 'Pc', 'Qc',
        'P', 'Q', 'S', 'pf', 'unbalance',
        'Vn_re', 'Vn_im', 'Va', 'Vb', 'Vc'
    ];

    const THREE_PHASE_OUT_LEN = THREE_PHASE_FIELDS.length;
    const BATTERY_SAMPLE_STRIDE = 5;
    const BATTERY_DT = 1.0;
    const BATTERY_MAX_STEPS = 172800; // 48 h cap
    const BATTERY_MAX_RUNTIME_S = 172800;

    const TOUCH_VOLTAGE_LIMIT_AC = 50; // V (simplified dry-condition reference)
    const CONTINUOUS_DERATE = 0.8; // 80 % continuous-load rule for breakers/PDUs

    const WIRE_AMPACITY_MM2 = [
        { area: 0.5, ampacity: 4 },
        { area: 0.75, ampacity: 6 },
        { area: 1.0, ampacity: 10 },
        { area: 1.5, ampacity: 14 },
        { area: 2.5, ampacity: 20 },
        { area: 4.0, ampacity: 26 },
        { area: 6.0, ampacity: 34 },
        { area: 10.0, ampacity: 46 }
    ];

    const CONDUCTORS = {
        copper: { rho20: 0.01724, alpha: 0.00393, label: '铜' },
        aluminum: { rho20: 0.0282, alpha: 0.00403, label: '铝' }
    };

    const POE_CLASSES = {
        af: {
            id: 'af', label: '802.3af (PoE)', shortLabel: 'af',
            pseW: 15.4, pdW: 12.95, pairs: 2, maxPortW: 15.4
        },
        at: {
            id: 'at', label: '802.3at (PoE+)', shortLabel: 'at',
            pseW: 30, pdW: 25.5, pairs: 2, maxPortW: 30
        },
        bt3: {
            id: 'bt3', label: '802.3bt Type 3 (PoE++)', shortLabel: 'bt3',
            pseW: 60, pdW: 51, pairs: 4, maxPortW: 60
        },
        bt4: {
            id: 'bt4', label: '802.3bt Type 4 (PoE++)', shortLabel: 'bt4',
            pseW: 90, pdW: 71.3, pairs: 4, maxPortW: 90
        }
    };

    const AWG_OHM_PER_M = { 22: 0.053, 23: 0.067, 24: 0.084, 26: 0.137 };

    // T568 pin orders (pin 1 -> pin 8)
    const T568_PINOUT = {
        B: ['wo', 'o', 'wg', 'b', 'wb', 'g', 'wbr', 'br'],
        A: ['wg', 'g', 'wo', 'b', 'wb', 'o', 'wbr', 'br']
    };

    const WIRE_INFO = {
        // TIA/EIA-568 pair numbering: 1 = blue (4-5), 2 = orange (1-2),
        // 3 = green (3-6), 4 = brown (7-8).
        wo: { id: 'wo', name: '白橙', pair: 2, color: '#f59e0b', stripe: true },
        o: { id: 'o', name: '橙', pair: 2, color: '#f97316', stripe: false },
        wg: { id: 'wg', name: '白绿', pair: 3, color: '#10b981', stripe: true },
        g: { id: 'g', name: '绿', pair: 3, color: '#16a34a', stripe: false },
        b: { id: 'b', name: '蓝', pair: 1, color: '#3b82f6', stripe: false },
        wb: { id: 'wb', name: '白蓝', pair: 1, color: '#60a5fa', stripe: true },
        wbr: { id: 'wbr', name: '白棕', pair: 4, color: '#b45309', stripe: true },
        br: { id: 'br', name: '棕', pair: 4, color: '#92400e', stripe: false }
    };

    const WIRE_ORDER = ['wo', 'o', 'wg', 'g', 'b', 'wb', 'wbr', 'br'];

    // Which pins belong to each T568 pair (0-based indexes).
    const PAIR_PINS_B = { 1: [3, 4], 2: [0, 1], 3: [2, 5], 4: [6, 7] };

    // ---------------------------------------------------------------------
    // Small numeric helpers
    // ---------------------------------------------------------------------

    function clamp(value, low, high) {
        if (!Number.isFinite(value)) return (low + high) * 0.5;
        return Math.min(high, Math.max(low, value));
    }

    function clampUnit(value, low, high) {
        return clamp(value, low, high);
    }

    function isFiniteNumber(value) {
        return typeof value === 'number' && Number.isFinite(value);
    }

    function deg2rad(deg) {
        return (deg * Math.PI) / 180;
    }

    function rad2deg(rad) {
        return (rad * 180) / Math.PI;
    }

    function round(value, digits) {
        const factor = Math.pow(10, digits == null ? 2 : digits);
        return Math.round(value * factor) / factor;
    }

    // ---------------------------------------------------------------------
    // Dense linear solver (Gaussian elimination with partial pivoting)
    // Mirrors `elv_solve_linear` in Rust.
    // ---------------------------------------------------------------------

    /**
     * Solves A x = b for a dense row-major n x n matrix.
     * Returns { ok: true, x } or { ok: false, error }.
     */
    function solveLinear(n, a, b) {
        if (!Number.isInteger(n) || n <= 0 || n > 4096) {
            return { ok: false, error: 'invalid-size' };
        }
        if (!a || !b || a.length < n * n || b.length < n) {
            return { ok: false, error: 'invalid-buffer' };
        }
        const m = new Float64Array(n * n);
        const rhs = new Float64Array(n);
        let scale = 0;
        for (let i = 0; i < n * n; i++) {
            const value = Number(a[i]);
            if (!Number.isFinite(value)) return { ok: false, error: 'non-finite' };
            m[i] = value;
            const abs = Math.abs(value);
            if (abs > scale) scale = abs;
        }
        for (let i = 0; i < n; i++) {
            const value = Number(b[i]);
            if (!Number.isFinite(value)) return { ok: false, error: 'non-finite' };
            rhs[i] = value;
        }
        const eps = 1e-12 * Math.max(scale, 1);

        for (let col = 0; col < n; col++) {
            let pivotRow = col;
            let pivotAbs = Math.abs(m[col * n + col]);
            for (let row = col + 1; row < n; row++) {
                const candidate = Math.abs(m[row * n + col]);
                if (candidate > pivotAbs) {
                    pivotAbs = candidate;
                    pivotRow = row;
                }
            }
            if (pivotAbs <= eps || !Number.isFinite(pivotAbs)) {
                return { ok: false, error: 'singular' };
            }
            if (pivotRow !== col) {
                for (let k = col; k < n; k++) {
                    const tmp = m[col * n + k];
                    m[col * n + k] = m[pivotRow * n + k];
                    m[pivotRow * n + k] = tmp;
                }
                const tmpB = rhs[col];
                rhs[col] = rhs[pivotRow];
                rhs[pivotRow] = tmpB;
            }
            const pivot = m[col * n + col];
            for (let row = col + 1; row < n; row++) {
                const factor = m[row * n + col] / pivot;
                if (factor === 0) continue;
                m[row * n + col] = 0;
                for (let k = col + 1; k < n; k++) {
                    m[row * n + k] -= factor * m[col * n + k];
                }
                rhs[row] -= factor * rhs[col];
            }
        }

        const x = new Float64Array(n);
        for (let row = n - 1; row >= 0; row--) {
            let sum = rhs[row];
            for (let k = row + 1; k < n; k++) {
                sum -= m[row * n + k] * x[k];
            }
            const diagonal = m[row * n + row];
            if (Math.abs(diagonal) <= eps) return { ok: false, error: 'singular' };
            x[row] = sum / diagonal;
        }
        for (let i = 0; i < n; i++) {
            if (!Number.isFinite(x[i])) return { ok: false, error: 'non-finite' };
        }
        return { ok: true, x: Array.from(x) };
    }

    // ---------------------------------------------------------------------
    // Complex helpers and three-phase solver
    // Mirrors `elv_three_phase` in Rust.
    // ---------------------------------------------------------------------

    const C = {
        add: (a, b) => ({ re: a.re + b.re, im: a.im + b.im }),
        sub: (a, b) => ({ re: a.re - b.re, im: a.im - b.im }),
        mul: (a, b) => ({
            re: a.re * b.re - a.im * b.im,
            im: a.re * b.im + a.im * b.re
        }),
        scale: (a, s) => ({ re: a.re * s, im: a.im * s }),
        conj: (a) => ({ re: a.re, im: -a.im }),
        normSq: (a) => a.re * a.re + a.im * a.im,
        abs: (a) => Math.sqrt(a.re * a.re + a.im * a.im),
        fromPolar: (magnitude, angleRad) => ({
            re: magnitude * Math.cos(angleRad),
            im: magnitude * Math.sin(angleRad)
        }),
        div: (a, b) => {
            const denom = b.re * b.re + b.im * b.im;
            if (denom < 1e-18 || !Number.isFinite(denom)) return { re: 0, im: 0 };
            return {
                re: (a.re * b.re + a.im * b.im) / denom,
                im: (a.im * b.re - a.re * b.im) / denom
            };
        }
    };

    function safeImpedance(re, im) {
        if (!Number.isFinite(re) || !Number.isFinite(im)) return { re: 1e6, im: 0 };
        const z = { re, im };
        const magnitude = C.abs(z);
        if (magnitude < 1e-6) {
            if (magnitude < 1e-12) return { re: 1e-6, im: 0 };
            return C.scale(z, 1e-6 / magnitude);
        }
        return z;
    }

    function sourcePhaseVoltages(vLl) {
        const vPhase = vLl / Math.sqrt(3);
        return [
            C.fromPolar(vPhase, 0),
            C.fromPolar(vPhase, deg2rad(-120)),
            C.fromPolar(vPhase, deg2rad(120))
        ];
    }

    function phasePower(voltage, current) {
        const s = C.mul(voltage, C.conj(current));
        return { p: s.re, q: s.im };
    }

    function currentUnbalance(currents) {
        const mags = currents.map((c) => C.abs(c));
        const avg = (mags[0] + mags[1] + mags[2]) / 3;
        if (avg <= 1e-9) return 0;
        const maxDev = Math.max(...mags.map((m) => Math.abs(m - avg)));
        return (100 * maxDev) / avg;
    }

    function starCircuitRaw(vLl, za, zb, zc, znRe, znIm) {
        const sources = sourcePhaseVoltages(vLl);
        const one = { re: 1, im: 0 };
        const ya = C.div(one, za);
        const yb = C.div(one, zb);
        const yc = C.div(one, zc);
        const ySum = C.add(C.add(ya, yb), yc);
        const numerator = C.add(C.add(C.mul(ya, sources[0]), C.mul(yb, sources[1])), C.mul(yc, sources[2]));

        const neutralOpen = znRe < 0;
        const neutralIdeal = !neutralOpen && C.abs({ re: znRe, im: znIm }) < 1e-9;
        let vn;
        if (neutralIdeal) {
            vn = { re: 0, im: 0 };
        } else if (neutralOpen) {
            vn = C.div(numerator, ySum);
        } else {
            const zn = { re: znRe, im: znIm };
            const yN = C.div(one, zn);
            vn = C.div(numerator, C.add(ySum, yN));
        }

        const vA = C.sub(sources[0], vn);
        const vB = C.sub(sources[1], vn);
        const vC = C.sub(sources[2], vn);
        const iA = C.mul(ya, vA);
        const iB = C.mul(yb, vB);
        const iC = C.mul(yc, vC);
        const iN = C.add(C.add(iA, iB), iC);

        const pa = phasePower(vA, iA);
        const pb = phasePower(vB, iB);
        const pc = phasePower(vC, iC);
        const pTotal = pa.p + pb.p + pc.p;
        const qTotal = pa.q + pb.q + pc.q;
        const sTotal = Math.sqrt(pTotal * pTotal + qTotal * qTotal);
        const pf = sTotal > 1e-9 ? pTotal / sTotal : 0;
        const unbalance = currentUnbalance([iA, iB, iC]);

        return [
            iA.re, iA.im, iB.re, iB.im, iC.re, iC.im, iN.re, iN.im,
            pa.p, pa.q, pb.p, pb.q, pc.p, pc.q,
            pTotal, qTotal, sTotal, pf, unbalance,
            vn.re, vn.im,
            C.abs(vA), C.abs(vB), C.abs(vC)
        ];
    }

    function deltaCircuitRaw(vLl, zAb, zBc, zCa) {
        const sources = sourcePhaseVoltages(vLl);
        const eAb = C.sub(sources[0], sources[1]);
        const eBc = C.sub(sources[1], sources[2]);
        const eCa = C.sub(sources[2], sources[0]);

        const iAb = C.div(eAb, zAb);
        const iBc = C.div(eBc, zBc);
        const iCa = C.div(eCa, zCa);

        const iA = C.sub(iAb, iCa);
        const iB = C.sub(iBc, iAb);
        const iC = C.sub(iCa, iBc);

        const pAb = phasePower(eAb, iAb);
        const pBc = phasePower(eBc, iBc);
        const pCa = phasePower(eCa, iCa);

        const pTotal = pAb.p + pBc.p + pCa.p;
        const qTotal = pAb.q + pBc.q + pCa.q;
        const sTotal = Math.sqrt(pTotal * pTotal + qTotal * qTotal);
        const pf = sTotal > 1e-9 ? pTotal / sTotal : 0;
        const unbalance = currentUnbalance([iA, iB, iC]);

        return [
            iA.re, iA.im, iB.re, iB.im, iC.re, iC.im, 0, 0,
            pAb.p, pAb.q, pBc.p, pBc.q, pCa.p, pCa.q,
            pTotal, qTotal, sTotal, pf, unbalance,
            0, 0,
            C.abs(eAb), C.abs(eBc), C.abs(eCa)
        ];
    }

    function threePhaseFromFlat(flat) {
        if (!flat || flat.length < THREE_PHASE_OUT_LEN) {
            throw new Error('three-phase output buffer is too short');
        }
        return {
            Ia: { re: flat[0], im: flat[1] },
            Ib: { re: flat[2], im: flat[3] },
            Ic: { re: flat[4], im: flat[5] },
            In: { re: flat[6], im: flat[7] },
            Pa: flat[8], Qa: flat[9],
            Pb: flat[10], Qb: flat[11],
            Pc: flat[12], Qc: flat[13],
            P: flat[14], Q: flat[15], S: flat[16],
            pf: flat[17], unbalance: flat[18],
            Vn: { re: flat[19], im: flat[20] },
            Va: flat[21], Vb: flat[22], Vc: flat[23]
        };
    }

    function threePhaseRaw(connection, vLl, zaRe, zaIm, zbRe, zbIm, zcRe, zcIm, znRe, znIm) {
        if (!Number.isFinite(vLl) || vLl <= 0) return null;
        const za = safeImpedance(zaRe, zaIm);
        const zb = safeImpedance(zbRe, zbIm);
        const zc = safeImpedance(zcRe, zcIm);
        const flat = connection === 1 || connection === 'delta'
            ? deltaCircuitRaw(vLl, za, zb, zc)
            : starCircuitRaw(vLl, za, zb, zc, znRe, znIm);
        if (flat.some((v) => !Number.isFinite(v))) return null;
        return flat;
    }

    /**
     * Three-phase network helper.
     * @param {object} params {connection:'star'|'delta', vLl, za:[re,im], zb, zc, zn:[re,im]}
     */
    function threePhase(params) {
        const p = params || {};
        const connection = p.connection === 'delta' ? 1 : 0;
        const za = p.za || [0, 0];
        const zb = p.zb || [0, 0];
        const zc = p.zc || [0, 0];
        const zn = p.zn || [0, 0];
        const flat = threePhaseRaw(
            connection, p.vLl,
            za[0], za[1], zb[0], zb[1], zc[0], zc[1], zn[0], zn[1]
        );
        if (!flat) throw new Error('threePhase: invalid parameters');
        return threePhaseFromFlat(flat);
    }

    /**
     * Converts a single-phase load (real power + power factor) into the load
     * impedance at phase voltage `vPhase`. Positive reactance for inductive.
     */
    function loadToImpedance(vPhase, powerW, pf, inductive) {
        if (!Number.isFinite(powerW) || powerW <= 0 || !Number.isFinite(vPhase) || vPhase <= 0) {
            return [1e9, 0];
        }
        const powerFactor = clamp(pf == null ? 1 : pf, 0.05, 1);
        const sinPhi = Math.sqrt(Math.max(0, 1 - powerFactor * powerFactor));
        const apparent = powerW / powerFactor;
        const base = (vPhase * vPhase) / apparent;
        const sign = inductive === false ? -1 : 1;
        return [base * powerFactor, base * sinPhi * sign];
    }

    function phaseMagnitude(phasor) {
        return Math.sqrt(phasor.re * phasor.re + phasor.im * phasor.im);
    }

    function phaseAngleDeg(phasor) {
        return rad2deg(Math.atan2(phasor.im, phasor.re));
    }

    function threePhaseFromLoads(params) {
        const p = params || {};
        const vLl = p.vLl || 380;
        const vPhase = vLl / Math.sqrt(3);
        const loads = p.loads || [{ p: 0, pf: 0.9 }, { p: 0, pf: 0.9 }, { p: 0, pf: 0.9 }];
        const connection = p.connection || 'star';
        const impedances = loads.map((load) => {
            if (!load || load.open) return [1e12, 0];
            return loadToImpedance(vPhase, load.p || 0, load.pf == null ? 0.9 : load.pf, load.inductive !== false);
        });
        let zn = [0, 0];
        if (p.neutralOpen) zn = [-1, 0];
        else if (p.neutralR != null) zn = [p.neutralR, 0];
        return threePhase({
            connection,
            vLl,
            za: impedances[0],
            zb: impedances[1],
            zc: impedances[2],
            zn
        });
    }

    /**
     * Greedy LPT assignment of loads to N phases; returns per-phase sums and
     * the original-index -> phase mapping (0-based).
     */
    function balancePhases(loads, phaseCount) {
        const n = phaseCount || 3;
        const items = (loads || []).map((value, index) => ({ index, value: Math.max(0, Number(value) || 0) }));
        items.sort((a, b) => b.value - a.value || a.index - b.index);
        const perPhase = new Array(n).fill(0);
        const assignments = new Array(items.length).fill(0);
        for (const item of items) {
            let target = 0;
            for (let p = 1; p < n; p++) {
                if (perPhase[p] < perPhase[target]) target = p;
            }
            assignments[item.index] = target;
            perPhase[target] += item.value;
        }
        const total = perPhase.reduce((a, b) => a + b, 0);
        const avg = total / n;
        const maxDev = Math.max(...perPhase.map((v) => Math.abs(v - avg)));
        return {
            assignments,
            perPhase,
            total,
            average: avg,
            maxDeviation: maxDev,
            unbalancePct: avg > 1e-9 ? (100 * maxDev) / avg : 0
        };
    }

    /**
     * Neutral current for 3 phase loads (W) assuming identical PF/voltage and
     * 120 degree phase spacing.
     */
    function neutralCurrentFromPhaseLoads(phaseWatts, vPhase, pf) {
        const v = vPhase || 220;
        const powerFactor = clamp(pf == null ? 0.95 : pf, 0.1, 1);
        const angles = [0, -120, 120];
        let re = 0;
        let im = 0;
        for (let i = 0; i < 3; i++) {
            const watts = Math.max(0, Number(phaseWatts[i]) || 0);
            const amps = watts / (v * powerFactor);
            re += amps * Math.cos(deg2rad(angles[i]));
            im += amps * Math.sin(deg2rad(angles[i]));
        }
        return Math.sqrt(re * re + im * im);
    }

    // ---------------------------------------------------------------------
    // Battery / UPS discharge kernel
    // Mirrors `elv_battery_discharge` in Rust.
    // ---------------------------------------------------------------------

    const CHEM_LEAD_ACID = 0;
    const CHEM_LIFEPO4 = 1;

    function ocvFactor(chemistry, soc) {
        const s = clamp(soc, 0, 1);
        if (chemistry === CHEM_LIFEPO4) {
            if (s >= 0.9) return 1.016 + ((s - 0.9) / 0.1) * (1.064 - 1.016);
            if (s >= 0.2) return 1.016;
            return 0.906 + (s / 0.2) * (1.016 - 0.906);
        }
        return 0.9167 + 0.1583 * s;
    }

    function temperatureDerate(chemistry, tempC) {
        const temp = Number.isFinite(tempC) ? tempC : 25;
        if (chemistry === CHEM_LIFEPO4) {
            if (temp < 0) return clamp(1 + 0.02 * temp, 0.5, 1.0);
            if (temp > 45) return clamp(1 - 0.004 * (temp - 45), 0.8, 1.0);
            return 1.0;
        }
        if (temp < 25) return clamp(1 - 0.01 * (25 - temp), 0.55, 1.0);
        return clamp(1 + 0.002 * (temp - 25), 1.0, 1.03);
    }

    function packInternalResistance(chemistry, vNominalPack, ahPack, ageFactor, tempC) {
        const capacityScale = 100 / Math.max(ahPack, 1);
        const agingScale = 1 / Math.max(ageFactor, 0.3);
        if (chemistry === CHEM_LIFEPO4) {
            return 0.006 * (vNominalPack / 12.8) * capacityScale * agingScale;
        }
        const temp = Number.isFinite(tempC) ? tempC : 25;
        const cold = 1 + 0.004 * Math.max(25 - temp, 0);
        return 0.012 * (vNominalPack / 12) * capacityScale * agingScale * cold;
    }

    /**
     * Simulates a constant-power discharge of a UPS battery pack.
     *
     * @param {object} params
     * @param {number} params.loadW inverter AC output load in W
     * @param {number} params.vNominalPack nominal pack voltage
     * @param {number} params.ahPack rated pack capacity (parallel strings included)
     * @param {number} [params.peukertK=1.15] Peukert exponent
     * @param {number} [params.dodLimit=0.5] usable depth of discharge
     * @param {number} [params.invEff=0.9] inverter efficiency
     * @param {number} [params.ageFactor=1] capacity retention
     * @param {number} [params.tempC=25] ambient temperature
     * @param {number} [params.chemistry=0] 0 = lead-acid/AGM, 1 = LiFePO4
     * @param {number} [params.maxSamples=200] curve samples to return
     * @returns {{runtimeS:number, samples:Array, capacityRefAh:number,
     *   cutoffV:number, usableWh:number, truncated:boolean}}
     */
    function batteryDischarge(params) {
        const p = params || {};
        const loadW = Number(p.loadW);
        const vNominalPack = Number(p.vNominalPack);
        const ahPack = Number(p.ahPack);
        if (!Number.isFinite(loadW) || !Number.isFinite(vNominalPack) || !Number.isFinite(ahPack)
            || vNominalPack <= 0 || ahPack <= 0) {
            throw new Error('batteryDischarge: invalid parameters');
        }
        if (loadW <= 0) throw new Error('batteryDischarge: load must be positive');

        const chemistry = p.chemistry === 1 ? CHEM_LIFEPO4 : CHEM_LEAD_ACID;
        const peukert = clampUnit(p.peukertK == null ? 1.15 : p.peukertK, 1.0, 1.6);
        const dod = clampUnit(p.dodLimit == null ? 0.5 : p.dodLimit, 0.05, 0.98);
        const efficiency = clampUnit(p.invEff == null ? 0.9 : p.invEff, 0.5, 1.0);
        const age = clampUnit(p.ageFactor == null ? 1.0 : p.ageFactor, 0.3, 1.0);
        const temp = Number.isFinite(p.tempC) ? Number(p.tempC) : 25;
        const maxSamples = Number.isInteger(p.maxSamples) && p.maxSamples >= 0 ? p.maxSamples : 200;

        const capacityRef = ahPack * age * temperatureDerate(chemistry, temp);
        const iRef = Math.max(capacityRef / 10, 1e-9);
        const pBattery = loadW / efficiency;
        const cutoffV = vNominalPack * 0.875;
        const socFloor = 1 - dod;

        const allSamples = [];
        let soc = 1.0;
        let timeS = 0.0;
        let runtimeS = 0.0;

        for (let step = 0; step <= BATTERY_MAX_STEPS; step++) {
            const ocv = vNominalPack * ocvFactor(chemistry, soc);
            const resistance = packInternalResistance(chemistry, vNominalPack, ahPack, age, temp);
            let current = 0;
            let terminalVoltage = 0;
            let collapsed = false;
            if (resistance > 1e-12) {
                const discriminant = ocv * ocv - 4 * resistance * pBattery;
                if (discriminant < 0) {
                    collapsed = true;
                } else {
                    current = (ocv - Math.sqrt(discriminant)) / (2 * resistance);
                    terminalVoltage = ocv - current * resistance;
                }
            } else {
                current = pBattery / Math.max(ocv, 1e-9);
                terminalVoltage = ocv;
            }

            const storeDue = step === 0 || timeS < 120 || step % 30 === 0;
            if (storeDue) {
                allSamples.push([timeS, terminalVoltage, soc, loadW, current]);
            }

            const exhausted = collapsed || soc <= socFloor || terminalVoltage <= cutoffV;
            if (exhausted || step === BATTERY_MAX_STEPS) {
                const last = allSamples[allSamples.length - 1];
                if (!last || last[0] !== timeS) {
                    allSamples.push([timeS, terminalVoltage, soc, loadW, current]);
                }
                runtimeS = timeS;
                break;
            }

            let peukertFactor = 1.0;
            if (peukert > 1.0 && current > 0) {
                peukertFactor = clamp(Math.pow(current / iRef, peukert - 1.0), 1e-6, 25.0);
            }
            const deltaSoc = (current * BATTERY_DT / (capacityRef * 3600)) * peukertFactor;
            soc = Math.max(0, soc - deltaSoc);
            timeS += BATTERY_DT;
            runtimeS = timeS;
        }

        let samples = [];
        if (maxSamples > 0) {
            const total = allSamples.length;
            const writeCount = Math.min(total, maxSamples);
            for (let index = 0; index < writeCount; index++) {
                const sourceIndex = writeCount === 1
                    ? total - 1
                    : Math.floor((index * (total - 1)) / (writeCount - 1));
                const s = allSamples[sourceIndex];
                samples.push({
                    t: s[0], v: s[1], soc: s[2], loadW: s[3], current: s[4]
                });
            }
        }

        return {
            runtimeS: Math.max(0, Math.round(runtimeS)),
            samples,
            capacityRefAh: capacityRef,
            cutoffV,
            usableWh: vNominalPack * capacityRef * dod,
            truncated: runtimeS >= BATTERY_MAX_RUNTIME_S
        };
    }

    /**
     * Builds a series/parallel battery pack spec from 12 V / 12.8 V blocks.
     */
    function batteryPack(params) {
        const p = params || {};
        const chemistry = p.chemistry === 1 ? CHEM_LIFEPO4 : CHEM_LEAD_ACID;
        const blockV = Number(p.blockV) || (chemistry === CHEM_LIFEPO4 ? 12.8 : 12);
        const blockAh = Number(p.blockAh) || 100;
        const series = Math.max(1, Math.round(Number(p.series) || 1));
        const parallel = Math.max(1, Math.round(Number(p.parallel) || 1));
        const vNominal = blockV * series;
        const ahPack = blockAh * parallel;
        return {
            chemistry,
            blockV,
            blockAh,
            series,
            parallel,
            blocks: series * parallel,
            vNominalPack: vNominal,
            ahPack,
            grossWh: vNominal * ahPack,
            kwh: (vNominal * ahPack) / 1000
        };
    }

    const UPS_CHEMISTRY_DEFAULTS = {
        0: { label: '铅酸 / AGM', peukertK: 1.15, dodLimit: 0.5, blockV: 12, blockAh: 100 },
        1: { label: '磷酸铁锂 LiFePO4', peukertK: 1.05, dodLimit: 0.8, blockV: 12.8, blockAh: 100 }
    };

    // ---------------------------------------------------------------------
    // DC distribution network (Norton source + resistive branches)
    // ---------------------------------------------------------------------

    function defaultLinearSolver(n, a, b) {
        const result = solveLinear(n, a, b);
        if (!result.ok) throw new Error('linear solver failed: ' + result.error);
        return result.x;
    }

    /**
     * Solves a DC distribution bench:
     *   ideal source E with series resistance Rs -> bus -> fused wires -> loads.
     * Switches/fuses are simulated as open circuits; a fuse that sees more
     * than its rating in a closed branch blows and the network is re-solved.
     *
     * @param {object} state
     * @param {number} state.sourceV battery nominal voltage
     * @param {number} [state.sourceR=0.05] source internal + feeder resistance
     * @param {number} [state.polarity=1] 1 normal, -1 reversed
     * @param {Array} state.branches [{id, label, closed, wireR, loadR, loadW, fuseA, ampacityA}]
     * @param {function} [state.solver] optional (n,a,b)=>x for the WASM path
     */
    function dcNetwork(state) {
        const s = state || {};
        const sourceV = Number.isFinite(s.sourceV) ? s.sourceV : 24;
        const polarity = s.polarity === -1 ? -1 : 1;
        const sourceR = Math.max(1e-6, Number.isFinite(s.sourceR) ? s.sourceR : 0.05);
        const emf = sourceV * polarity;
        const solver = typeof s.solver === 'function' ? s.solver : defaultLinearSolver;
        const branches = (s.branches || []).map((b, index) => {
            const wireR = Math.max(0, Number.isFinite(b.wireR) ? b.wireR : 0.1);
            let loadR = Number(b.loadR);
            const explicitLoadW = Number.isFinite(b.loadW) ? Math.max(0, b.loadW) : null;
            if (!Number.isFinite(loadR)) {
                const loadW = explicitLoadW != null ? explicitLoadW : 0;
                loadR = loadW > 0 ? (sourceV * sourceV) / loadW : 1e12;
            }
            const effectiveLoadW = explicitLoadW != null
                ? explicitLoadW
                : (loadR < 1e11 ? (sourceV * sourceV) / loadR : 0);
            return {
                id: b.id || ('branch-' + index),
                label: b.label || b.id || ('支路 ' + (index + 1)),
                closed: b.closed !== false,
                blown: false,
                wireR,
                loadR: Math.max(1e-3, loadR),
                loadW: effectiveLoadW,
                fuseA: Number.isFinite(b.fuseA) ? b.fuseA : Infinity,
                ampacityA: Number.isFinite(b.ampacityA) ? b.ampacityA : Infinity
            };
        });

        let active = branches.filter((b) => b.closed && !b.blown);
        let solution = null;
        let guard = 0;
        while (guard++ <= branches.length + 1) {
            // node 0 = bus+, nodes 1..k = load points of active branches
            const nodeCount = 1 + active.length;
            const g = new Array(nodeCount * nodeCount).fill(0);
            const rhs = new Array(nodeCount).fill(0);
            const addG = (i, j, value) => {
                g[i * nodeCount + j] += value;
            };
            // Norton equivalent of the source at the bus node (index 0)
            addG(0, 0, 1 / sourceR);
            rhs[0] += emf / sourceR;

            active.forEach((branch, idx) => {
                const node = idx + 1;
                const gWire = branch.wireR > 1e-9 ? 1 / branch.wireR : 1e9;
                addG(0, 0, gWire);
                addG(node, node, gWire);
                addG(0, node, -gWire);
                addG(node, 0, -gWire);
                addG(node, node, 1 / branch.loadR);
            });

            const x = solver(nodeCount, g, rhs);
            const busV = x[0];
            const results = branches.map((branch) => {
                if (!branch.closed) {
                    return { ...branch, nodeV: 0, currentA: 0, loadCurrentA: 0, powerW: 0, dropV: 0 };
                }
                if (branch.blown) {
                    return { ...branch, nodeV: 0, currentA: 0, loadCurrentA: 0, powerW: 0, dropV: 0 };
                }
                const activeIndex = active.indexOf(branch);
                const node = activeIndex + 1;
                const nodeV = x[node];
                const currentA = (busV - nodeV) / Math.max(branch.wireR, 1e-9);
                const loadCurrentA = nodeV / branch.loadR;
                return {
                    ...branch,
                    nodeV,
                    currentA,
                    loadCurrentA,
                    powerW: nodeV * loadCurrentA,
                    dropV: busV - nodeV
                };
            });

            const blownBranch = results.find((r) => r.closed && !r.blown && Math.abs(r.currentA) > r.fuseA);
            solution = { busV, results };
            if (!blownBranch) break;
            const target = branches.find((b) => b.id === blownBranch.id);
            if (!target) break;
            target.blown = true;
            active = branches.filter((b) => b.closed && !b.blown);
        }

        const sourceCurrentA = (emf - solution.busV) / sourceR;
        const totalPowerW = solution.results.reduce((sum, r) => sum + (r.powerW || 0), 0);
        const warnings = [];
        if (polarity < 0) warnings.push({ code: 'POLARITY', severity: 'danger', text: '电源极性反接：负载端电压为负' });
        solution.results.forEach((r) => {
            if (r.blown) warnings.push({ code: 'FUSE', severity: 'danger', text: r.label + ' 保险丝熔断（' + r.fuseA + 'A）' });
            if (r.closed && !r.blown && Number.isFinite(r.ampacityA) && Math.abs(r.currentA) > r.ampacityA) {
                warnings.push({ code: 'WIRE-OVERLOAD', severity: 'warn', text: r.label + ' 导线过载（' + r.currentA.toFixed(2) + 'A > ' + r.ampacityA + 'A）' });
            }
            if (r.closed && !r.blown && Math.abs(r.dropV) > Math.abs(emf) * 0.1) {
                warnings.push({ code: 'LOW-VOLTAGE', severity: 'warn', text: r.label + ' 线路压降超过 10%' });
            }
        });

        return {
            source: {
                emf,
                vTerminal: solution.busV,
                currentA: sourceCurrentA,
                powerW: solution.busV * sourceCurrentA
            },
            branches: solution.results,
            totalPowerW,
            warnings
        };
    }

    // ---------------------------------------------------------------------
    // General linear circuit network solver (free builder)
    // ---------------------------------------------------------------------

    /**
     * Solves an arbitrary linear DC or single-phase AC network described by
     * named nodes and two-terminal branches. Wires are expected to be merged
     * into node names by the caller. Each connected component is grounded at
     * a reference node (preferring a voltage source's negative terminal).
     *
     * Branch kinds: `source` (sourceV RMS, sourceR, sourceAngleDeg),
     * `resistor` / `lamp` (value Ω), `switch` (closed), `fuse` / `ammeter` /
     * `voltmeter`, `inductor` (henry) and `capacitor` (farad, AC only).
     * Set `open: true` to omit a branch (e.g. a blown fuse).
     *
     * Currents are signed from `from` to `to` through the element; negative
     * source current therefore means power delivered into the network.
     * Complex values use RMS phasors in AC mode.
     */
    function solveCircuitNetwork(spec) {
        const input = spec || {};
        const mode = input.mode === 'ac' ? 'ac' : 'dc';
        const freqHz = Math.max(0.01, Number.isFinite(input.freqHz) ? input.freqHz : 50);
        const omega = 2 * Math.PI * freqHz;
        const raw = Array.isArray(input.branches) ? input.branches : [];
        const nodeSet = new Set();
        const branches = raw.map((item, index) => {
            const b = item || {};
            const id = b.id != null ? String(b.id) : ('b' + index);
            const from = b.from != null ? String(b.from) : (id + ':a');
            const to = b.to != null ? String(b.to) : (id + ':b');
            nodeSet.add(from);
            nodeSet.add(to);
            const kind = b.kind || 'resistor';
            const isSource = kind === 'source' || kind === 'dcSource' || kind === 'acSource';
            let open = !!b.open;
            let z = { re: 1, im: 0 };
            let sourceE = { re: 0, im: 0 };
            let sourceR = 0;
            if (kind === 'switch') {
                if (b.closed === false) open = true;
                else z = { re: 1e-3, im: 0 };
            } else if (kind === 'fuse') {
                if (b.blown === true) open = true;
                else z = { re: 1e-3, im: 0 };
            } else if (kind === 'ammeter') {
                z = { re: 1e-3, im: 0 };
            } else if (kind === 'voltmeter') {
                z = { re: 1e7, im: 0 };
            } else if (kind === 'inductor') {
                const henry = Math.max(0, Number.isFinite(b.henry) ? b.henry : 0.1);
                z = mode === 'ac' ? { re: 1e-3, im: omega * henry } : { re: 1e-3, im: 0 };
            } else if (kind === 'capacitor') {
                const farad = Number.isFinite(b.farad) ? b.farad : 0;
                if (mode === 'dc' || farad <= 0) open = true;
                else z = { re: 1e-3, im: -1 / (omega * farad) };
            } else if (isSource) {
                sourceR = Math.max(0.01, Number.isFinite(b.sourceR) ? b.sourceR : 0.5);
                z = { re: sourceR, im: 0 };
                const volts = Number.isFinite(b.sourceV) ? b.sourceV : 12;
                const angle = deg2rad(Number.isFinite(b.sourceAngleDeg) ? b.sourceAngleDeg : 0);
                sourceE = mode === 'ac'
                    ? { re: volts * Math.cos(angle), im: volts * Math.sin(angle) }
                    : { re: volts, im: 0 };
            } else {
                const resistance = Number.isFinite(b.resistance)
                    ? b.resistance
                    : (Number.isFinite(b.value) ? b.value : 100);
                z = { re: Math.max(1e-5, resistance), im: 0 };
            }
            const y = open ? { re: 0, im: 0 } : C.div({ re: 1, im: 0 }, z);
            return { id, kind, from, to, open, z, y, isSource, sourceE, sourceR };
        });

        const names = Array.from(nodeSet);
        const parent = new Map();
        names.forEach((name) => parent.set(name, name));
        const find = (name) => {
            let current = name;
            while (parent.get(current) !== current) current = parent.get(current);
            let walk = name;
            while (parent.get(walk) !== current) {
                const next = parent.get(walk);
                parent.set(walk, current);
                walk = next;
            }
            return current;
        };
        const union = (a, b) => {
            const ra = find(a);
            const rb = find(b);
            if (ra !== rb) parent.set(ra, rb);
        };
        branches.forEach((branch) => {
            if (!branch.open && branch.from !== branch.to) union(branch.from, branch.to);
        });
        const groups = new Map();
        names.forEach((name) => {
            const root = find(name);
            if (!groups.has(root)) groups.set(root, []);
            groups.get(root).push(name);
        });
        const refs = new Map();
        groups.forEach((members, root) => {
            let ref = members[0];
            const source = branches.find((branch) => !branch.open && branch.isSource && find(branch.from) === root);
            if (source) ref = source.to;
            refs.set(root, ref);
        });
        const indexOf = new Map();
        let unknownCount = 0;
        names.forEach((name) => {
            if (refs.get(find(name)) !== name) indexOf.set(name, unknownCount++);
        });
        const size = mode === 'ac' ? unknownCount * 2 : unknownCount;
        const matrix = new Float64Array(size * size);
        const rhs = new Float64Array(size);

        const addDiag = (i, re, im) => {
            if (mode === 'dc') {
                matrix[i * size + i] += re;
                return;
            }
            matrix[i * size + i] += re;
            matrix[i * size + (unknownCount + i)] += -im;
            matrix[(unknownCount + i) * size + i] += im;
            matrix[(unknownCount + i) * size + (unknownCount + i)] += re;
        };
        const addOff = (i, j, re, im) => {
            if (mode === 'dc') {
                matrix[i * size + j] += re;
                return;
            }
            matrix[i * size + j] += re;
            matrix[i * size + (unknownCount + j)] += -im;
            matrix[(unknownCount + i) * size + j] += im;
            matrix[(unknownCount + i) * size + (unknownCount + j)] += re;
        };
        const stamp = (y, i, j) => {
            if (i >= 0) addDiag(i, y.re, y.im);
            if (j >= 0) addDiag(j, y.re, y.im);
            if (i >= 0 && j >= 0) {
                addOff(i, j, -y.re, -y.im);
                addOff(j, i, -y.re, -y.im);
            }
        };
        const inject = (name, current, sign) => {
            const i = indexOf.has(name) ? indexOf.get(name) : -1;
            if (i < 0) return;
            const re = sign * current.re;
            const im = sign * current.im;
            if (mode === 'dc') {
                rhs[i] += re;
            } else {
                rhs[i] += re;
                rhs[unknownCount + i] += im;
            }
        };

        for (let i = 0; i < unknownCount; i++) addDiag(i, 1e-9, 0);

        branches.forEach((branch) => {
            if (branch.open) return;
            const i = indexOf.has(branch.from) ? indexOf.get(branch.from) : -1;
            const j = indexOf.has(branch.to) ? indexOf.get(branch.to) : -1;
            if (branch.from !== branch.to) stamp(branch.y, i, j);
            if (branch.isSource) {
                const norton = C.mul(branch.sourceE, branch.y);
                inject(branch.from, norton, 1);
                inject(branch.to, norton, -1);
            }
        });

        let solution = [];
        if (size > 0) {
            const solved = solveLinear(size, matrix, rhs);
            if (!solved.ok) {
                return { ok: false, error: solved.error, mode, nodes: {}, branches: [], warnings: [] };
            }
            solution = solved.x;
        }
        const nodeVoltages = {};
        names.forEach((name) => {
            const i = indexOf.has(name) ? indexOf.get(name) : -1;
            if (i < 0) {
                nodeVoltages[name] = { re: 0, im: 0 };
            } else if (mode === 'ac') {
                nodeVoltages[name] = { re: solution[i], im: solution[unknownCount + i] };
            } else {
                nodeVoltages[name] = { re: solution[i], im: 0 };
            }
        });

        const warnings = [];
        const results = branches.map((branch) => {
            const va = nodeVoltages[branch.from] || { re: 0, im: 0 };
            const vb = nodeVoltages[branch.to] || { re: 0, im: 0 };
            const vd = C.sub(va, vb);
            let current = { re: 0, im: 0 };
            if (!branch.open) {
                if (branch.isSource) {
                    current = C.div(C.sub(vd, branch.sourceE), { re: branch.sourceR, im: 0 });
                    if (branch.from === branch.to) {
                        warnings.push({
                            code: 'SOURCE-SHORT',
                            severity: 'danger',
                            branchId: branch.id,
                            text: '电源两端被导线直接短接（短路电流约 ' + C.abs(current).toFixed(2) + ' A）'
                        });
                    }
                } else {
                    current = C.div(vd, branch.z);
                }
            }
            const power = C.mul(vd, C.conj(current));
            return {
                id: branch.id,
                kind: branch.kind,
                open: branch.open,
                v: vd,
                i: current,
                vMag: C.abs(vd),
                iMag: C.abs(current),
                powerW: power.re,
                reactiveVar: power.im
            };
        });

        return {
            ok: true,
            mode,
            freqHz,
            nodes: nodeVoltages,
            branches: results,
            warnings
        };
    }

    // ---------------------------------------------------------------------
    // AC / low-voltage safety helpers
    // ---------------------------------------------------------------------

    function wireResistance(params) {
        const p = params || {};
        const material = CONDUCTORS[p.material] || CONDUCTORS.copper;
        const tempC = Number.isFinite(p.tempC) ? p.tempC : 20;
        const lengthM = Math.max(0, Number(p.lengthM) || 0);
        const areaMm2 = Math.max(1e-6, Number(p.areaMm2) || 1.5);
        const conductors = Number.isFinite(p.conductors) ? p.conductors : 2;
        const rho = material.rho20 * (1 + material.alpha * (tempC - 20));
        return (rho * lengthM * conductors) / areaMm2;
    }

    function voltageDrop(params) {
        const p = params || {};
        const rOhm = wireResistance(p);
        const currentA = Math.max(0, Number(p.currentA) || 0);
        const voltage = Math.max(1e-6, Number(p.voltage) || 220);
        const dropV = rOhm * currentA;
        return {
            rOhm,
            dropV,
            dropPct: (dropV / voltage) * 100,
            endV: voltage - dropV,
            powerLossW: currentA * currentA * rOhm
        };
    }

    function ampacityFor(areaMm2) {
        let best = WIRE_AMPACITY_MM2[0];
        for (const row of WIRE_AMPACITY_MM2) {
            if (areaMm2 >= row.area - 1e-9) best = row;
        }
        return best;
    }

    /**
     * Simplified thermal-magnetic breaker behaviour (IEC 60898 style).
     * B: 3-5 In magnetic, C: 5-10 In, D: 10-20 In.
     */
    function breakerBehavior(currentA, ratingA, curve) {
        const current = Math.max(0, Number(currentA) || 0);
        const rating = Math.max(0.1, Number(ratingA) || 16);
        const type = curve === 'B' || curve === 'D' ? curve : 'C';
        const magneticMin = { B: 3, C: 5, D: 10 }[type];
        const ratio = current / rating;
        let state = 'ok';
        let tripSeconds = null;
        if (ratio >= magneticMin) {
            state = 'magnetic';
            tripSeconds = 0.02;
        } else if (ratio > 1.45) {
            state = 'overload';
            tripSeconds = Math.max(0.1, 60 / Math.pow(ratio / 1.45, 2));
        } else if (ratio > 1.13) {
            state = 'warm';
        }
        return {
            currentA: current,
            ratingA: rating,
            curve: type,
            ratio,
            loadPct: ratio * 100,
            state,
            tripSeconds,
            magneticThresholdA: magneticMin * rating,
            continuousLimitA: rating * CONTINUOUS_DERATE
        };
    }

    /**
     * Residual-current device helper. Trips at >= rated residual current.
     */
    function rcdBehavior(residualMa, ratedMa) {
        const residual = Math.max(0, Number(residualMa) || 0);
        const rated = Math.max(1, Number(ratedMa) || 30);
        let state = 'ok';
        let tripped = false;
        let tripTimeS = null;
        if (residual >= rated) {
            state = 'trip';
            tripped = true;
            tripTimeS = Math.max(0.02, Math.min(0.3, 0.3 * (rated / residual)));
        } else if (residual >= rated * 0.5) {
            state = 'near';
        }
        return { residualMa: residual, ratedMa: rated, state, tripped, tripTimeS };
    }

    /**
     * Simplified fault-loop / touch-voltage model for TN-S, TN-C-S and TT.
     * Outputs are approximations for teaching, not a substitute for a loop
     * impedance tester or licensed design.
     */
    function earthingFault(params) {
        const p = params || {};
        const system = p.system === 'TT' || p.system === 'TN-C-S' ? p.system : 'TN-S';
        const u0 = Number.isFinite(p.u0) ? p.u0 : 220;
        const supplyZs = Math.max(0, Number.isFinite(p.supplyZs) ? p.supplyZs : 0.25);
        const r1r2 = Math.max(0, Number.isFinite(p.r1r2) ? p.r1r2 : 0.8);
        const rPe = Math.max(0, Number.isFinite(p.rPe) ? p.rPe : r1r2 * 0.5);
        const ra = Math.max(0.1, Number.isFinite(p.ra) ? p.ra : 20);
        const rb = Math.max(0.1, Number.isFinite(p.rb) ? p.rb : 10);
        const breakerA = Number.isFinite(p.breakerA) ? p.breakerA : 16;
        const curve = p.curve || 'C';
        const hasRcd = p.hasRcd !== false;
        const rcdMa = Number.isFinite(p.rcdMa) ? p.rcdMa : 30;

        const isTT = system === 'TT';
        const zs = isTT ? ra + rb : supplyZs + r1r2;
        const faultCurrentA = u0 / zs;
        const touchVoltageV = isTT ? faultCurrentA * ra : faultCurrentA * rPe;
        const breaker = breakerBehavior(faultCurrentA, breakerA, curve);
        const rcd = hasRcd ? rcdBehavior(faultCurrentA * 1000, rcdMa) : null;
        const breakerTripS = (breaker.state === 'magnetic' || breaker.state === 'overload')
            ? breaker.tripSeconds
            : null;
        const breakerClears = breakerTripS != null;
        const rcdClears = Boolean(rcd && rcd.tripped);
        let clearedBy = 'none';
        if (breakerTripS != null && (!rcdClears || breakerTripS <= rcd.tripTimeS)) {
            clearedBy = breaker.state === 'magnetic' ? 'magnetic' : 'thermal';
        } else if (rcdClears) {
            clearedBy = 'rcd';
        }
        const touchAboveSafe = touchVoltageV > TOUCH_VOLTAGE_LIMIT_AC;
        return {
            system, u0, zs, faultCurrentA, touchVoltageV,
            breaker, rcd, clearedBy, touchAboveSafe,
            touchLimitV: TOUCH_VOLTAGE_LIMIT_AC,
            rcdRequired: isTT,
            persistentHazard: touchAboveSafe && !breakerClears && !rcdClears
        };
    }

    function acPower(params) {
        const p = params || {};
        const vRms = Math.max(0, Number(p.vRms) || 0);
        const iRms = Math.max(0, Number(p.iRms) || 0);
        const pf = clamp(p.pf == null ? 1 : Number(p.pf), 0, 1);
        const s = vRms * iRms;
        const active = s * pf;
        const q = s * Math.sqrt(Math.max(0, 1 - pf * pf));
        return {
            s, p: active, q, pf,
            angleDeg: rad2deg(Math.acos(pf)),
            apparentVa: s
        };
    }

    /**
     * Generates one or more cycles of a sine wave for oscilloscope rendering.
     */
    function waveformSamples(params) {
        const p = params || {};
        const vrms = Number.isFinite(p.vRms) ? p.vRms : 220;
        const freq = Math.max(0.1, Number.isFinite(p.freqHz) ? p.freqHz : 50);
        const cycles = Math.max(0.25, Number.isFinite(p.cycles) ? p.cycles : 1);
        const points = Math.max(16, Math.min(2000, Number.isInteger(p.points) ? p.points : 200));
        const phaseDeg = Number.isFinite(p.phaseDeg) ? p.phaseDeg : 0;
        const pf = clamp(p.pf == null ? 1 : p.pf, 0, 1);
        const currentRms = Number.isFinite(p.currentRms) ? p.currentRms : null;
        const vPeak = vrms * Math.SQRT2;
        const iPeak = currentRms != null ? currentRms * Math.SQRT2 : null;
        const lag = rad2deg(Math.acos(pf));
        const t = [];
        const v = [];
        const i = [];
        const period = 1 / freq;
        const total = cycles * period;
        for (let k = 0; k < points; k++) {
            const time = (total * k) / (points - 1);
            const theta = 2 * Math.PI * freq * time + deg2rad(phaseDeg);
            const voltage = vPeak * Math.sin(theta);
            t.push(time);
            v.push(voltage);
            if (iPeak != null) {
                i.push(iPeak * Math.sin(theta - deg2rad(lag)));
            }
        }
        return { t, v, i: i.length ? i : null, vPeak, iPeak, period };
    }

    // ---------------------------------------------------------------------
    // Rack / PDU budgets
    // ---------------------------------------------------------------------

    function rackBudget(placements, options) {
        const opts = options || {};
        const heightU = Math.max(1, Math.round(Number(opts.heightU) || 42));
        const weightLimitKg = Number.isFinite(opts.weightLimitKg) ? opts.weightLimitKg : 800;
        const powerLimitW = Number.isFinite(opts.powerLimitW) ? opts.powerLimitW : 3520;
        const tempRiseC = Math.max(1, Number.isFinite(opts.tempRiseC) ? opts.tempRiseC : 10);
        const occupied = new Array(heightU).fill(null);
        const errors = [];
        const warnings = [];
        let totalWeightKg = 0;
        let topHalfWeightKg = 0;
        let totalPowerW = 0;
        let usedU = 0;
        let highPowerCount = 0;

        (placements || []).forEach((item, index) => {
            const startU = Math.round(Number(item.startU));
            const sizeU = Math.max(1, Math.round(Number(item.sizeU) || 1));
            const label = item.name || item.id || ('设备 ' + (index + 1));
            if (!Number.isFinite(startU) || startU < 1 || startU + sizeU - 1 > heightU) {
                errors.push(label + ' 超出机柜 U 位范围 (1-' + heightU + 'U)');
                return;
            }
            let overlap = false;
            for (let u = startU; u < startU + sizeU; u++) {
                if (occupied[u - 1] != null) overlap = true;
            }
            if (overlap) {
                errors.push(label + ' 与已上架设备 U 位冲突');
                return;
            }
            for (let u = startU; u < startU + sizeU; u++) occupied[u - 1] = item;
            usedU += sizeU;
            const weight = Math.max(0, Number(item.weightKg) || 0);
            const power = Math.max(0, Number(item.powerW) || 0);
            totalWeightKg += weight;
            totalPowerW += power;
            const centerU = startU + (sizeU - 1) / 2;
            if (centerU > heightU / 2) topHalfWeightKg += weight;
            if (power >= 500) highPowerCount++;
        });

        if (totalWeightKg > weightLimitKg) {
            errors.push('总重量 ' + round(totalWeightKg, 1) + 'kg 超过机柜承重 ' + weightLimitKg + 'kg');
        }
        if (topHalfWeightKg > totalWeightKg * 0.5 && totalWeightKg > 0) {
            warnings.push({ code: 'CG', severity: 'warn', text: '上半部重量超过总重 50%，重心偏高，建议重设备下置' });
        }
        if (totalPowerW > powerLimitW) {
            errors.push('总功耗 ' + Math.round(totalPowerW) + 'W 超过供电容量 ' + powerLimitW + 'W');
        } else if (totalPowerW > powerLimitW * CONTINUOUS_DERATE) {
            warnings.push({ code: 'POWER-80', severity: 'warn', text: '总功耗已超过供电容量 80%，建议预留冗余' });
        }
        const btuH = totalPowerW * 3.412;
        const requiredCfm = (1.755 * totalPowerW) / tempRiseC;
        const freeU = heightU - usedU;
        return {
            heightU, usedU, freeU,
            occupancy: occupied,
            totalWeightKg,
            topHalfWeightKg,
            totalPowerW,
            powerPct: powerLimitW > 0 ? (totalPowerW / powerLimitW) * 100 : 0,
            btuH,
            requiredCfm,
            tempRiseC,
            highPowerCount,
            errors,
            warnings,
            weightOk: totalWeightKg <= weightLimitKg,
            powerOk: totalPowerW <= powerLimitW,
            fits: errors.length === 0
        };
    }

    /**
     * 每 U 两个风道节点。压力使用工作点附近的线性阻力，温度按实际流向做
     * 迎风能量平衡。流量单位 CFM，压力 Pa，热导 W/K，热容 J/K。
     */
    function rackThermal(budget, settings = {}, linearSolver = solveLinear) {
        const { supplyC = 22, returnC = 34, pressurePa = 0, openingPct = 65,
            blanking = false, seconds = 0 } = settings;
        const height = budget.heightU;
        const n = 2 * height;
        const cold = n, hot = n + 1;
        const boundaries = [pressurePa, 0];
        const ambient = [supplyC, returnC];
        const links = [];
        const across = [];
        const a = new Float64Array(n * n);
        const b = new Float64Array(n);
        const cp = 1 / 1.755; // ρ × cp × 0.000471947 m³/s 每 CFM
        const capacity = new Float64Array(n).fill(18);
        const door = 4 * Math.pow(openingPct / 65, 2);

        // 从 i 指向 j 的有符号流量 q = g × (Pi − Pj) + q0。
        function branch(i, j, g, q0 = 0) {
            const link = { i, j, g, q0 };
            links.push(link);
            a[i * n + i] += g;
            b[i] -= q0;
            if (j < n) {
                a[i * n + j] -= g;
                a[j * n + j] += g;
                a[j * n + i] -= g;
                b[j] += q0;
            } else b[i] += g * boundaries[j - n];
            return link;
        }
        budget.occupancy.forEach((item, k) => {
            const f = 2 * k, r = f + 1;
            branch(f, cold, door);
            branch(r, hot, door);
            if (k) {
                branch(f - 2, f, 32);
                branch(r - 2, r, 32);
            }
            if (item && item.powerW > 0) {
                const flow = (item.cfm || Math.max(10, item.powerW / 5)) / item.sizeU;
                // 风机特性简化为自由风量和堵转静压两点间的直线。
                across.push(branch(f, r, flow / (item.staticPa || 80), item.reverse ? -flow : flow));
            } else {
                across.push(branch(f, r, item || blanking ? 0 : 8));
            }
        });
        function solve() {
            const result = linearSolver(n, a, b);
            if (!result.ok) throw new Error('机柜风热方程未收敛');
            return result.x;
        }
        const pressure = solve().concat(boundaries);
        a.fill(0);
        b.fill(0);
        // 同时保留纵向湍流混合和机柜向外界的微小换热，零净流量时仍能导热。
        function exchange(i, j, conductance) {
            a[i * n + i] += conductance;
            if (j < n) a[i * n + j] -= conductance;
            else b[i] += conductance * ambient[j - n];
        }
        for (const link of links) {
            const { i, j, g, q0 } = link;
            const q = link.q = g * (pressure[i] - pressure[j]) + q0;
            link.mix = j >= n ? 0.12 : (j - i === 2 ? 3 : 0);
            exchange(i, j, link.mix + cp * Math.max(0, -q));
            if (j < n) exchange(j, i, link.mix + cp * Math.max(0, q));
        }
        budget.occupancy.forEach((item, k) => {
            if (!item || !item.powerW) return;
            const outlet = 2 * k + (across[k].q >= 0 ? 1 : 0);
            b[outlet] += item.powerW / item.sizeU;
            capacity[outlet] += 450 * (item.weightKg || 0) / item.sizeU;
        });
        let temp;
        if (seconds > 0) {
            // 从所有节点等于送风温度的初始条件出发，隐式欧拉积分。
            const steps = 24;
            const source = b.slice();
            temp = new Array(n).fill(supplyC);
            const inertia = capacity.map(c => c * steps / seconds);
            for (let i = 0; i < n; i++) a[i * n + i] += inertia[i];
            for (let t = 0; t < steps; t++) {
                for (let i = 0; i < n; i++) b[i] = source[i] + inertia[i] * temp[i];
                temp = solve();
            }
        } else temp = solve();

        let gapReturnCfm = 0, supplyCfm = 0, heatOutW = 0;
        for (const { i, j, q, mix } of links) {
            if (j < n) continue;
            if (j === cold) supplyCfm -= q;
            const outside = ambient[j - n];
            heatOutW += cp * q * ((q > 0 ? temp[i] : outside) - supplyC) + mix * (temp[i] - outside);
        }
        let hottest = null;
        const rows = across.map(({ i, j, q }, k) => {
            const item = budget.occupancy[k];
            if (!item && q < 0) gapReturnCfm -= q;
            const row = { u: k + 1, item, cfm: q, frontC: temp[i], rearC: temp[j],
                inletC: temp[q < 0 ? j : i], outletC: temp[q < 0 ? i : j],
                deltaPa: pressure[i] - pressure[j] };
            if (item && item.powerW > 0 && (!hottest || row.inletC > hottest.inletC)) hottest = row;
            return row;
        });
        return { rows, hottest, gapReturnCfm, supplyCfm, heatOutW };
    }

    function findFreeRackSlot(placements, sizeU, heightU) {
        const height = Math.max(1, Math.round(heightU || 42));
        const need = Math.max(1, Math.round(sizeU || 1));
        const occupied = new Array(height).fill(false);
        (placements || []).forEach((item) => {
            const start = Math.round(item.startU);
            const size = Math.max(1, Math.round(item.sizeU || 1));
            for (let u = start; u < start + size; u++) {
                if (u >= 1 && u <= height) occupied[u - 1] = true;
            }
        });
        for (let start = 1; start + need - 1 <= height; start++) {
            let free = true;
            for (let u = start; u < start + need; u++) {
                if (occupied[u - 1]) { free = false; break; }
            }
            if (free) return start;
        }
        return null;
    }

    const PDU_TYPES = {
        '1p16': { id: '1p16', label: '单相 16A PDU', phases: 1, ratedA: 16, voltage: 220 },
        '1p32': { id: '1p32', label: '单相 32A PDU', phases: 1, ratedA: 32, voltage: 220 },
        '3p32': { id: '3p32', label: '三相 32A PDU', phases: 3, ratedA: 32, voltage: 220 }
    };

    function pduLoads(params) {
        const p = params || {};
        const spec = PDU_TYPES[p.type] || PDU_TYPES['1p16'];
        const voltage = Number.isFinite(p.voltage) ? p.voltage : spec.voltage;
        const outlets = p.outlets || [];
        const phaseW = new Array(spec.phases).fill(0);
        const phaseVa = new Array(spec.phases).fill(0);
        const perOutlet = [];
        let totalW = 0;
        let totalVa = 0;

        outlets.forEach((outlet, index) => {
            const on = outlet.on !== false;
            const watts = on ? Math.max(0, Number(outlet.deviceW) || 0) : 0;
            const pf = clamp(outlet.pf == null ? 0.95 : Number(outlet.pf), 0.5, 1);
            const va = watts / pf;
            const phase = spec.phases === 1 ? 0 : clamp(Math.round(Number(outlet.phase) || 0), 0, 2);
            phaseW[phase] += watts;
            phaseVa[phase] += va;
            totalW += watts;
            totalVa += va;
            const currentA = va / voltage;
            perOutlet.push({
                id: outlet.id != null ? outlet.id : index + 1,
                on,
                deviceW: watts,
                pf,
                phase,
                currentA,
                va
            });
        });

        const phases = [];
        for (let i = 0; i < spec.phases; i++) {
            const currentA = phaseVa[i] / voltage;
            const loadPct = (currentA / spec.ratedA) * 100;
            let state = 'ok';
            if (currentA > spec.ratedA) state = 'trip';
            else if (currentA > spec.ratedA * CONTINUOUS_DERATE) state = 'warn';
            phases.push({
                index: i,
                label: spec.phases === 3 ? ('L' + (i + 1)) : 'L',
                w: phaseW[i],
                va: phaseVa[i],
                currentA,
                loadPct,
                state
            });
        }

        const neutralA = spec.phases === 3
            ? neutralCurrentFromPhaseLoads(phaseW, voltage, 0.95)
            : 0;
        const worstPhase = phases.reduce((a, b) => (b.loadPct > a.loadPct ? b : a), phases[0]);
        const anyTrip = phases.some((ph) => ph.state === 'trip');
        const anyWarn = phases.some((ph) => ph.state === 'warn');
        return {
            type: spec.id,
            label: spec.label,
            phases: spec.phases,
            ratedA: spec.ratedA,
            voltage,
            phaseLoads: phases,
            neutralA,
            totalW,
            totalVa,
            loadPct: worstPhase ? worstPhase.loadPct : 0,
            state: anyTrip ? 'trip' : (anyWarn ? 'warn' : 'ok'),
            continuousLimitW: spec.ratedA * voltage * CONTINUOUS_DERATE * spec.phases,
            maxW: spec.ratedA * voltage * spec.phases,
            perOutlet
        };
    }

    // ---------------------------------------------------------------------
    // PoE + structured cabling
    // ---------------------------------------------------------------------

    function poePortBudget(params) {
        const p = params || {};
        const spec = POE_CLASSES[p.classId] || POE_CLASSES.at;
        const lengthM = Math.max(0, Number.isFinite(p.lengthM) ? Number(p.lengthM) : 100);
        const awg = AWG_OHM_PER_M[p.awg] ? Number(p.awg) : 24;
        const rPerM = AWG_OHM_PER_M[awg];
        const vPse = Number.isFinite(p.pseVoltage) ? p.pseVoltage : 53;
        // af/at use 2 active pairs (one +, one -), each pair is two parallel
        // conductors, so the loop resistance equals one conductor's resistance.
        // bt uses all 4 pairs, halving the loop resistance.
        const loopR = spec.pairs === 4 ? (lengthM * rPerM) / 2 : lengthM * rPerM;
        const targetPdW = spec.pdW;
        const disc = vPse * vPse - 4 * loopR * targetPdW;
        const lengthOk = lengthM <= 100 + 1e-9;
        if (disc < 0) {
            const maxDeliverableW = (vPse * vPse) / (4 * loopR);
            return {
                classId: spec.id, label: spec.label, pseAllocW: spec.pseW,
                pseActualW: null, pdTargetW: targetPdW, pdDeliveredW: maxDeliverableW,
                lossW: null, currentA: null, vPd: null, loopR, lengthM, awg,
                lengthOk, feasible: false
            };
        }
        let currentA;
        if (loopR > 1e-9) {
            currentA = (vPse - Math.sqrt(disc)) / (2 * loopR);
        } else {
            currentA = targetPdW / vPse;
        }
        const vPd = vPse - currentA * loopR;
        const pseActualW = vPse * currentA;
        const lossW = currentA * currentA * loopR;
        return {
            classId: spec.id, label: spec.label,
            pseAllocW: spec.pseW,
            pseActualW,
            pdTargetW: targetPdW,
            pdDeliveredW: vPd * currentA,
            lossW,
            currentA,
            vPd,
            loopR,
            lengthM,
            awg,
            lengthOk,
            feasible: true
        };
    }

    function poeBudget(params) {
        const p = params || {};
        const switchBudgetW = Math.max(0, Number.isFinite(p.switchBudgetW) ? p.switchBudgetW : 370);
        const ports = (p.ports || []).map((port, index) => {
            if (port.active === false) return { port: index + 1, active: false, budget: null };
            return {
                port: index + 1,
                active: true,
                budget: poePortBudget(port)
            };
        });
        const active = ports.filter((row) => row.active && row.budget);
        const totalAllocW = active.reduce((sum, row) => sum + row.budget.pseAllocW, 0);
        const totalActualW = active.reduce((sum, row) => sum + (row.budget.pseActualW || 0), 0);
        const warnings = [];
        active.forEach((row) => {
            if (!row.budget.lengthOk) {
                warnings.push({ code: 'CABLE-LENGTH', severity: 'warn', text: '端口 ' + row.port + ' 线缆长度 ' + row.budget.lengthM + 'm 超过 100m 限制' });
            }
            if (!row.budget.feasible) {
                warnings.push({ code: 'POE-DROP', severity: 'danger', text: '端口 ' + row.port + ' 线损过大，无法达到 ' + row.budget.pdTargetW + 'W' });
            }
        });
        const exceeded = totalAllocW > switchBudgetW + 1e-6;
        if (exceeded) {
            warnings.push({ code: 'POE-BUDGET', severity: 'danger', text: 'PoE 总预算超限：' + round(totalAllocW, 1) + 'W / ' + switchBudgetW + 'W' });
        } else if (totalAllocW > switchBudgetW * CONTINUOUS_DERATE) {
            warnings.push({ code: 'POE-80', severity: 'warn', text: 'PoE 预算使用超过 80%，建议预留余量' });
        }
        return {
            switchBudgetW,
            ports,
            activePorts: active.length,
            totalAllocW,
            totalActualW,
            totalLossW: active.reduce((sum, row) => sum + (row.budget.lossW || 0), 0),
            headroomW: switchBudgetW - totalAllocW,
            usedPct: switchBudgetW > 0 ? (totalAllocW / switchBudgetW) * 100 : 0,
            exceeded,
            warnings
        };
    }

    function t568Standard(name) {
        return (T568_PINOUT[name === 'A' ? 'A' : 'B'] || T568_PINOUT.B).slice();
    }

    function matchT568Standard(pins) {
        if (!pins || pins.length !== 8) return null;
        if (pins.every((c, i) => c === T568_PINOUT.B[i])) return 'B';
        if (pins.every((c, i) => c === T568_PINOUT.A[i])) return 'A';
        return null;
    }

    /**
     * Analyzes a straight-through patch cord (end A fixed by reference, end B
     * wired by the learner). Default reference is T568B.
     *
     * Returns pin LEDs, color mapping, and detected fault classes.
     */
    function analyzeCable(params) {
        const p = params || {};
        const referenceName = p.reference === 'A' ? 'A' : 'B';
        const reference = T568_PINOUT[referenceName].slice();
        const endA = Array.isArray(p.endA) ? p.endA.slice(0, 8) : reference.slice();
        const endB = Array.isArray(p.endB) ? p.endB.slice(0, 8) : new Array(8).fill(null);
        while (endA.length < 8) endA.push(null);
        while (endB.length < 8) endB.push(null);

        const endAStandard = matchT568Standard(endA);
        const endBStandard = matchT568Standard(endB);
        const pins = [];
        const issues = [];
        const seenB = new Map();
        endB.forEach((color, index) => {
            if (!color) return;
            if (seenB.has(color)) {
                issues.push('第 ' + (index + 1) + ' 脚重复线色 ' + (WIRE_INFO[color] ? WIRE_INFO[color].name : color) + '（短路）');
            } else {
                seenB.set(color, index);
            }
        });

        const endAPositions = new Map();
        endA.forEach((color, index) => {
            if (color && !endAPositions.has(color)) endAPositions.set(color, index);
        });

        const mapping = new Array(8).fill(null);
        reference.forEach((expected, pinIndex) => {
            const actual = endB[pinIndex];
            let status = 'ok';
            let detail = '';
            if (!actual) {
                status = 'open';
                detail = '开路（未压线）';
            } else if (actual === expected) {
                const aPos = endAPositions.get(actual);
                if (aPos == null) {
                    status = 'open';
                    detail = 'A 端缺少该线色';
                } else {
                    mapping[pinIndex] = aPos;
                    if (aPos !== pinIndex) {
                        status = 'cross';
                        detail = 'A 端第 ' + (aPos + 1) + ' 脚连到 B 端第 ' + (pinIndex + 1) + ' 脚';
                    }
                }
            } else {
                const actualPos = endB.indexOf(actual);
                const aPos = endAPositions.get(actual);
                const samePair = WIRE_INFO[actual] && WIRE_INFO[expected]
                    && WIRE_INFO[actual].pair === WIRE_INFO[expected].pair;
                if (actualPos !== pinIndex && endB.filter((c) => c === actual).length > 1) {
                    status = 'short';
                    detail = '线色重复（短路）';
                } else if (actualPos === pinIndex && samePair) {
                    status = 'swap';
                    detail = '同一线对内部反接';
                } else if (aPos != null) {
                    mapping[pinIndex] = aPos;
                    status = 'wrong';
                    detail = '应为 ' + WIRE_INFO[expected].name + '，实际为 ' + WIRE_INFO[actual].name;
                } else {
                    status = 'wrong';
                    detail = '应为 ' + WIRE_INFO[expected].name + '，实际为 ' + WIRE_INFO[actual].name;
                }
            }
            pins.push({
                pin: pinIndex + 1,
                expected,
                actual,
                status,
                detail
            });
        });

        const straight = pins.every((pin) => pin.status === 'ok') && endAStandard === referenceName;
        const crossover = endAStandard === 'B' && endBStandard === 'A';
        if (crossover) {
            issues.push('检测到 T568A ↔ T568B 交叉线（1↔3、2↔6）');
        }
        const missing = pins.filter((pin) => pin.status === 'open').length;
        const wrong = pins.filter((pin) => pin.status === 'wrong' || pin.status === 'swap').length;
        const cross = pins.filter((pin) => pin.status === 'cross').length;
        const short = pins.filter((pin) => pin.status === 'short').length;

        return {
            reference: referenceName,
            endAStandard,
            endBStandard,
            pins,
            mapping,
            straight,
            crossover,
            passed: straight && endBStandard === referenceName,
            counts: { open: missing, wrong, cross, short },
            issues
        };
    }

    function poePortsDefaults() {
        return [
            { active: true, classId: 'af', lengthM: 80, awg: 24 },
            { active: true, classId: 'at', lengthM: 90, awg: 24 },
            { active: true, classId: 'bt3', lengthM: 100, awg: 23 },
            { active: true, classId: 'af', lengthM: 100, awg: 24 }
        ];
    }

    // ---------------------------------------------------------------------
    // Public API
    // ---------------------------------------------------------------------

    return {
        // constants
        THREE_PHASE_FIELDS,
        THREE_PHASE_OUT_LEN,
        BATTERY_SAMPLE_STRIDE,
        BATTERY_MAX_STEPS,
        BATTERY_MAX_RUNTIME_S,
        TOUCH_VOLTAGE_LIMIT_AC,
        CONTINUOUS_DERATE,
        WIRE_AMPACITY_MM2,
        CONDUCTORS,
        POE_CLASSES,
        AWG_OHM_PER_M,
        T568_PINOUT,
        WIRE_INFO,
        WIRE_ORDER,
        PAIR_PINS_B,
        PDU_TYPES,
        UPS_CHEMISTRY_DEFAULTS,
        CHEM_LEAD_ACID,
        CHEM_LIFEPO4,

        // numeric helpers
        clamp,
        deg2rad,
        rad2deg,
        round,
        solveLinear,
        threePhaseRaw,
        threePhaseFromFlat,
        threePhase,
        loadToImpedance,
        threePhaseFromLoads,
        balancePhases,
        neutralCurrentFromPhaseLoads,
        phaseMagnitude,
        phaseAngleDeg,
        batteryDischarge,
        batteryPack,
        ocvFactor,
        temperatureDerate,
        packInternalResistance,

        // DC / AC / safety
        dcNetwork,
        solveCircuitNetwork,
        wireResistance,
        voltageDrop,
        ampacityFor,
        breakerBehavior,
        rcdBehavior,
        earthingFault,
        acPower,
        waveformSamples,

        // rack / PDU
        rackBudget,
        rackThermal,
        findFreeRackSlot,
        pduLoads,

        // PoE / cabling
        poePortBudget,
        poeBudget,
        poePortsDefaults,
        t568Standard,
        matchT568Standard,
        analyzeCable
    };
});
