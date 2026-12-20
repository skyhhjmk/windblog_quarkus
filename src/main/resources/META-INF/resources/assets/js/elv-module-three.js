/**
 * ELV Lab — Three-phase module (三相电 · 相量、断零与负载均衡).
 *
 * Star-connected single-phase loads on a 380 V / 220 V 50 Hz four-wire
 * source with a main 4P breaker, a configurable neutral (ideal / 1 Ω / open)
 * and per-phase phase-loss simulation. Phasors, neutral current, phase
 * voltages and drifting star-point voltage come from the shared
 * WindBlogElvEngine (Rust WASM with JS fallback) via `threePhase`.
 *
 * Registered with WindBlogElvLab; no hard-coded readings.
 */
(function () {
    'use strict';

    const Lab = window.WindBlogElvLab;
    const Core = window.WindBlogElvCore;
    if (!Lab || !Core) return;

    const H = Lab.helpers;
    const h = H.h;
    const s = H.s;
    const icon = H.icon;
    const fixed = H.fixed;

    const V_LL = 380;
    const V_PHASE = V_LL / Math.sqrt(3);
    const FREQ = 50;
    const NEUTRAL_HIGH_A = 16;
    const PHASE_KEYS = ['a', 'b', 'c'];
    const PHASE_LABELS = { a: 'A', b: 'B', c: 'C' };
    const PHASE_NAMES = { a: 'L1 / A 相', b: 'L2 / B 相', c: 'L3 / C 相' };
    const PHASE_CLASS = { a: 'elv-three-c-l1', b: 'elv-three-c-l2', c: 'elv-three-c-l3' };
    const PHASE_TEXT = { a: 'elv-three-t-l1', b: 'elv-three-t-l2', c: 'elv-three-t-l3' };
    const VECTOR_CLASS = ['elv-three-c-l1', 'elv-three-c-l2', 'elv-three-c-l3'];
    const SCOPE_COLORS = ['#e8a05a', '#8ea3bd', '#dbe4ee'];

    const PF_OPTIONS = [
        { value: '0.80', label: '0.80（感性）' },
        { value: '0.85', label: '0.85（感性）' },
        { value: '0.90', label: '0.90（感性）' },
        { value: '0.95', label: '0.95（感性）' },
        { value: '1.00', label: '1.00（阻性）' }
    ];

    const NEUTRAL_OPTIONS = [
        { value: 'ideal', label: '完好' },
        { value: '1ohm', label: '1Ω' },
        { value: 'open', label: '断零' }
    ];

    const DIAG_OPTIONS = [
        { value: '', label: '请选择诊断结论…' },
        { value: 'normal', label: '正常' },
        { value: 'phase-loss', label: '缺相' },
        { value: 'neutral', label: '中性线断线' },
        { value: 'reverse', label: '相序接反' }
    ];

    const DIAG_LABELS = {
        normal: '正常',
        'phase-loss': '缺相',
        neutral: '中性线断线',
        reverse: '相序接反'
    };

    const SCENARIOS = {
        'three-balance': {
            loads: [3000, 1200, 2000], pf: 0.9, neutral: 'ideal',
            phaseLoss: { a: false, b: false, c: false }, reverse: false, mainOpen: false
        },
        'three-neutral': {
            loads: [3200, 1000, 1800], pf: 0.9, neutral: 'open',
            phaseLoss: { a: false, b: false, c: false }, reverse: false, mainOpen: false
        },
        'three-sandbox': {
            loads: [2500, 2000, 1500], pf: 0.9, neutral: 'ideal',
            phaseLoss: { a: false, b: false, c: false }, reverse: false, mainOpen: false
        }
    };

    const MISSION_LIST = [
        { id: 'three-balance', title: 'THREE-01 三相负载均衡' },
        { id: 'three-neutral', title: 'THREE-02 中性线断线诊断' },
        { id: 'three-sandbox', title: '自由实验（无评分）' }
    ];

    const MISSION_TITLES = {
        'three-balance': '三相负载均衡',
        'three-neutral': '中性线断线诊断与隔离',
        'three-sandbox': '自由实验（无评分）'
    };

    // ---------------------------------------------------------------------
    // Numeric helpers (all physical results come from Core / engine)
    // ---------------------------------------------------------------------

    function mag(p) {
        const re = p && Number.isFinite(p.re) ? p.re : 0;
        const im = p && Number.isFinite(p.im) ? p.im : 0;
        return Math.sqrt(re * re + im * im);
    }

    function angleDeg(p) {
        const re = p && Number.isFinite(p.re) ? p.re : 0;
        const im = p && Number.isFinite(p.im) ? p.im : 0;
        return Core.rad2deg(Math.atan2(im, re));
    }

    function zeroPhasor() {
        return { re: 0, im: 0 };
    }

    function emptyResult(error) {
        return {
            mainOpen: true,
            Ia: zeroPhasor(), Ib: zeroPhasor(), Ic: zeroPhasor(), In: zeroPhasor(),
            Pa: 0, Qa: 0, Pb: 0, Qb: 0, Pc: 0, Qc: 0,
            P: 0, Q: 0, S: 0, pf: 0, unbalance: 0,
            Vn: zeroPhasor(), Va: 0, Vb: 0, Vc: 0,
            sequence: 'ABC', error: error || null
        };
    }

    /**
     * Solves the star circuit through the shared engine. Phase loss / 0 W are
     * open circuits ([1e12, 0]); neutral is ideal [0,0], 1 Ω [1,0] or open
     * [-1,0]. Reverse sequence swaps zb/zc into the solver, then maps the
     * returned phases back so physical A/B/C carry reversed angles.
     */
    function computeState(engine, state) {
        if (state.mainOpen) {
            const out = emptyResult(null);
            out.sequence = state.reverse ? 'ACB' : 'ABC';
            return out;
        }
        const lost = state.phaseLoss || {};
        const imp = (watts, isLost) => (isLost || !(watts > 0))
            ? [1e12, 0]
            : Core.loadToImpedance(V_PHASE, watts, state.pf);
        const za = imp(state.loads[0], lost.a);
        const zb = imp(state.loads[1], lost.b);
        const zc = imp(state.loads[2], lost.c);
        const zn = state.neutral === 'open' ? [-1, 0] : (state.neutral === '1ohm' ? [1, 0] : [0, 0]);
        let raw = null;
        let error = null;
        try {
            raw = engine.threePhase({
                connection: 'star',
                vLl: V_LL,
                za: za,
                zb: state.reverse ? zc : zb,
                zc: state.reverse ? zb : zc,
                zn: zn
            });
        } catch (err) {
            error = err && err.message ? err.message : 'threePhase 求解失败';
        }
        if (!raw) {
            const zero = emptyResult(error || 'threePhase 求解失败');
            zero.mainOpen = false;
            zero.sequence = state.reverse ? 'ACB' : 'ABC';
            return zero;
        }
        const res = Object.assign({}, raw, {
            mainOpen: false,
            sequence: state.reverse ? 'ACB' : 'ABC',
            error: null
        });
        if (state.reverse) {
            res.Ib = raw.Ic;
            res.Ic = raw.Ib;
            res.Pb = raw.Pc;
            res.Qb = raw.Qc;
            res.Pc = raw.Pb;
            res.Qc = raw.Qb;
            res.Vb = raw.Vc;
            res.Vc = raw.Vb;
        }
        return res;
    }

    /** Derives magnitudes, warnings and protection indicators from a solve. */
    function analyze(res, state) {
        const mainOpen = !!res.mainOpen;
        const Ia = mag(res.Ia);
        const Ib = mag(res.Ib);
        const Ic = mag(res.Ic);
        const InMag = mag(res.In);
        const VnMag = mag(res.Vn);
        const currents = [Ia, Ib, Ic];
        const volts = [res.Va, res.Vb, res.Vc];
        const maxV = Math.max(volts[0], volts[1], volts[2]);
        const minV = Math.min(volts[0], volts[1], volts[2]);
        const maxI = Math.max(Ia, Ib, Ic);
        const avgI = (Ia + Ib + Ic) / 3;
        const unbalance = mainOpen ? 0 : res.unbalance;
        const phaseLost = PHASE_KEYS.filter((key) => state.phaseLoss && state.phaseLoss[key]);
        const neutralOpen = state.neutral === 'open';
        const neutralOhm = state.neutral === '1ohm';
        const outside = !mainOpen && (maxV > 242 || minV < 198);
        const over253 = !mainOpen && maxV > 253;
        const under198 = !mainOpen && minV < 198;
        const voltsNormal = !mainOpen && volts.every((v) => v >= 198 && v <= 242);
        const starDanger = !mainOpen && neutralOpen && (unbalance > 10 || VnMag > 22 || outside);
        const neutralHigh = InMag > NEUTRAL_HIGH_A;
        const warnings = [];

        if (!mainOpen) {
            phaseLost.forEach((key) => {
                const idx = PHASE_KEYS.indexOf(key);
                warnings.push({
                    severity: 'warn',
                    code: 'PHASE-LOSS',
                    text: '缺相运行：L' + (idx + 1) + '（' + PHASE_LABELS[key] + ' 相）开路，该相电流为 0，其余两相负载与电压重新分配'
                });
            });
            if (neutralOpen) {
                if (starDanger) {
                    warnings.push({
                        severity: 'danger',
                        code: 'NEUTRAL-DRIFT',
                        text: '断零危险：中性线断开且三相不平衡，星点漂移 |Vn| = ' + fixed(VnMag, 1)
                            + ' V，负载电压 ' + fixed(volts[0], 0) + ' / ' + fixed(volts[1], 0) + ' / ' + fixed(volts[2], 0)
                            + ' V；轻载相可能接近 380 V 过压'
                    });
                } else {
                    warnings.push({
                        severity: 'warn',
                        code: 'NEUTRAL-OPEN',
                        text: '中性线断开：当前三相接近平衡，星点暂未明显漂移；任一负载变化都会引起星点漂移与过/欠压'
                    });
                }
            } else if (neutralOhm && VnMag > 5) {
                warnings.push({
                    severity: 'warn',
                    code: 'NEUTRAL-Z',
                    text: '中性线 1Ω 阻抗：In = ' + fixed(InMag, 2) + ' A 在中性点产生 Vn = ' + fixed(VnMag, 2) + ' V 压降'
                });
            }
            volts.forEach((v, idx) => {
                const label = PHASE_LABELS[PHASE_KEYS[idx]];
                if (v > 253) {
                    warnings.push({
                        severity: 'danger',
                        code: 'OVER-V',
                        text: '过电压：' + label + ' 相电压 ' + fixed(v, 1) + ' V（>253V，超出 220V ±15%），单相设备可能过热烧毁'
                    });
                } else if (v > 242) {
                    warnings.push({
                        severity: 'warn',
                        code: 'HIGH-V',
                        text: '电压偏高：' + label + ' 相电压 ' + fixed(v, 1) + ' V（高于 242V，超出 220V ±10%）'
                    });
                }
                if (v < 198) {
                    warnings.push({
                        severity: 'warn',
                        code: 'LOW-V',
                        text: '欠电压：' + label + ' 相电压 ' + fixed(v, 1) + ' V（低于 198V，超出 220V ±10%）'
                    });
                }
            });
            if (unbalance > 10) {
                warnings.push({
                    severity: 'warn',
                    code: 'UNBALANCE',
                    text: '三相电流不平衡度 ' + fixed(unbalance, 1) + '%（>10%）：中性线电流增大，重载相与中性线存在过热风险'
                });
            }
            if (neutralHigh) {
                warnings.push({
                    severity: 'warn',
                    code: 'NEUTRAL-I',
                    text: '中性线电流偏高：In = ' + fixed(InMag, 2) + ' A（>' + NEUTRAL_HIGH_A + 'A），请核算中性线截面与端子容量'
                });
            }
            if (state.reverse) {
                warnings.push({
                    severity: 'warn',
                    code: 'SEQ-REV',
                    text: '相序接反（ACB 逆序）：三相电机将反转，泵、风机、压缩机等设备可能损坏'
                });
            }
        }

        return {
            Ia, Ib, Ic, InMag, VnMag, currents, volts,
            avgI, maxI, maxV, minV, unbalance,
            phaseLost, neutralOpen, neutralOhm,
            outside, over253, under198, voltsNormal, starDanger, neutralHigh, warnings
        };
    }

    // ---------------------------------------------------------------------
    // SVG helpers
    // ---------------------------------------------------------------------

    function txt(x, y, content, cls, attrs) {
        return s('text', Object.assign({ x: x, y: y, class: cls || 'elv-three-t-meta' }, attrs || {}), String(content));
    }

    function svgArrow(x1, y1, x2, y2, colorCls, width, opts) {
        const o = opts || {};
        const dx = x2 - x1;
        const dy = y2 - y1;
        const len = Math.sqrt(dx * dx + dy * dy);
        if (len < 0.6) {
            return s('circle', { cx: x1, cy: y1, r: 2.4, class: 'elv-three-vec-dot ' + colorCls });
        }
        const ux = dx / len;
        const uy = dy / len;
        const head = Math.min(o.head || 8, len * 0.5);
        const bx = x2 - ux * head;
        const by = y2 - uy * head;
        const hw = head * 0.42;
        const px = -uy;
        const py = ux;
        const pts = [x2, y2, bx + px * hw, by + py * hw, bx - px * hw, by - py * hw]
            .map((n) => n.toFixed(2)).join(' ');
        return s('g', { class: 'elv-three-vec ' + colorCls },
            s('line', {
                x1: x1, y1: y1, x2: bx, y2: by,
                class: 'elv-three-vec-line',
                'stroke-width': width || 2.4,
                'stroke-dasharray': o.dash || null
            }),
            s('polygon', { points: pts, class: 'elv-three-vec-head' })
        );
    }

    // ---------------------------------------------------------------------
    // One-line diagram (SVG)
    // ---------------------------------------------------------------------

    function buildDiagramSvg(res, an, state) {
        const svg = s('svg', {
            class: 'elv-three-svg elv-three-diagram-svg',
            viewBox: '0 0 760 320',
            role: 'img',
            'aria-label': '一次系统图：三相电源经主断路器向星形三相负载供电，中性线连接星点，PE 保护接地'
        });
        const add = (...nodes) => { nodes.forEach((n) => { if (n) svg.appendChild(n); }); };
        const ys = { a: 68, b: 112, c: 156, n: 218, pe: 272 };
        const mainOpen = !!state.mainOpen;
        const neutralOpen = state.neutral === 'open';
        const neutralOhm = state.neutral === '1ohm';
        const currents = [an.Ia, an.Ib, an.Ic];
        const volts = [res.Va, res.Vb, res.Vc];
        const powers = [res.Pa, res.Pb, res.Pc];
        const reacts = [res.Qa, res.Qb, res.Qc];

        // --- Source block ---
        add(s('rect', { x: 16, y: 34, width: 78, height: 256, rx: 10, class: 'elv-three-node' }));
        add(txt(55, 55, '三相电源', 'elv-three-t-main', { 'text-anchor': 'middle', 'font-size': 11, 'font-weight': 700 }));
        add(txt(55, 71, '380 / 220 V', 'elv-three-t-body', { 'text-anchor': 'middle', 'font-size': 9 }));
        add(txt(55, 85, '50 Hz · TN-S', 'elv-three-t-meta', { 'text-anchor': 'middle', 'font-size': 8.5 }));
        add(txt(55, 250, '中性点', 'elv-three-t-meta', { 'text-anchor': 'middle', 'font-size': 8 }));
        add(txt(55, 264, '直接接地', 'elv-three-t-meta', { 'text-anchor': 'middle', 'font-size': 8 }));

        // --- Source-side wires, breaker poles, outgoing wires ---
        PHASE_KEYS.forEach((key, idx) => {
            const y = ys[key];
            const lost = !!state.phaseLoss[key];
            const liveOut = !mainOpen;
            const starSideLive = !mainOpen && !lost;
            // Incoming (always energized from source)
            add(s('line', { x1: 94, y1: y, x2: 176, y2: y, class: 'elv-three-wire ' + PHASE_CLASS[key] }));
            add(txt(102, y - 5, 'L' + (idx + 1), PHASE_TEXT[key], { 'font-size': 9, 'font-weight': 700 }));
            // Terminals + blade
            add(s('circle', { cx: 176, cy: y, r: 3, class: 'elv-three-terminal ' + PHASE_CLASS[key] }));
            add(s('circle', { cx: 204, cy: y, r: 3, class: 'elv-three-terminal ' + PHASE_CLASS[key] }));
            if (mainOpen) {
                add(s('line', { x1: 176, y1: y, x2: 197, y2: y - 14, class: 'elv-three-wire ' + PHASE_CLASS[key], 'stroke-width': 2.2 }));
            } else {
                add(s('line', { x1: 176, y1: y, x2: 204, y2: y, class: 'elv-three-wire ' + PHASE_CLASS[key], 'stroke-width': 2.2 }));
            }
            // Breaker -> load block (energized whenever breaker is closed)
            add(s('line', {
                x1: 204, y1: y, x2: 300, y2: y,
                class: 'elv-three-wire ' + (liveOut ? PHASE_CLASS[key] : 'elv-three-wire-dead')
            }));
            // Load block
            const loadState = mainOpen ? 'dead' : (lost ? 'lost' : (state.loads[idx] <= 0 ? 'idle' : 'live'));
            add(s('rect', {
                x: 300, y: y - 21, width: 152, height: 42, rx: 7,
                class: 'elv-three-load', 'data-phase': key, 'data-state': loadState
            }));
            add(txt(310, y - 9, PHASE_NAMES[key] + '负载', 'elv-three-t-main', { 'font-size': 10, 'font-weight': 700 }));
            add(txt(444, y - 9, lost ? '缺相' : (state.loads[idx] <= 0 ? '空载' : fixed(state.loads[idx], 0) + ' W'),
                lost ? 'elv-three-t-danger' : 'elv-three-t-body', { 'text-anchor': 'end', 'font-size': 9 }));
            add(txt(310, y + 3, lost
                ? 'I = 0.00 A（开路）'
                : 'I = ' + fixed(currents[idx], 2) + ' A   U = ' + fixed(volts[idx], 1) + ' V',
                'elv-three-t-body', { 'font-size': 8.2 }));
            add(txt(310, y + 15, mainOpen
                ? '主断路器分闸 · 负载侧无电'
                : 'P ' + fixed(powers[idx], 0) + ' W · Q ' + fixed(reacts[idx], 0) + ' var',
                'elv-three-t-meta', { 'font-size': 8 }));
            // Load -> star point
            if (key === 'a') {
                add(s('polyline', {
                    points: '452,' + y + ' 520,' + y + ' 560,112',
                    class: 'elv-three-wire ' + (starSideLive ? PHASE_CLASS[key] : 'elv-three-wire-dead')
                }));
            } else if (key === 'b') {
                add(s('line', {
                    x1: 452, y1: y, x2: 560, y2: 112,
                    class: 'elv-three-wire ' + (starSideLive ? PHASE_CLASS[key] : 'elv-three-wire-dead')
                }));
            } else {
                add(s('polyline', {
                    points: '452,' + y + ' 520,' + y + ' 560,112',
                    class: 'elv-three-wire ' + (starSideLive ? PHASE_CLASS[key] : 'elv-three-wire-dead')
                }));
            }
        });

        // --- Neutral pole (inside breaker box) ---
        add(s('line', { x1: 94, y1: ys.n, x2: 176, y2: ys.n, class: 'elv-three-wire elv-three-c-n' }));
        add(txt(102, ys.n - 5, 'N', 'elv-three-t-n', { 'font-size': 9, 'font-weight': 700 }));
        add(s('circle', { cx: 176, cy: ys.n, r: 3, class: 'elv-three-terminal elv-three-c-n' }));
        add(s('circle', { cx: 204, cy: ys.n, r: 3, class: 'elv-three-terminal elv-three-c-n' }));
        if (mainOpen) {
            add(s('line', { x1: 176, y1: ys.n, x2: 197, y2: ys.n - 14, class: 'elv-three-wire elv-three-c-n', 'stroke-width': 2.2 }));
        } else {
            add(s('line', { x1: 176, y1: ys.n, x2: 204, y2: ys.n, class: 'elv-three-wire elv-three-c-n', 'stroke-width': 2.2 }));
        }

        // --- Main breaker enclosure ---
        add(s('rect', {
            x: 164, y: 44, width: 62, height: 190, rx: 8,
            class: 'elv-three-breaker', 'data-state': mainOpen ? 'open' : 'closed'
        }));
        add(txt(195, 32, 'QF 主断路器', 'elv-three-t-main', { 'text-anchor': 'middle', 'font-size': 9.5, 'font-weight': 700 }));
        add(txt(195, 250, mainOpen ? '分闸 · 已隔离' : '合闸', mainOpen ? 'elv-three-t-danger' : 'elv-three-t-ok',
            { 'text-anchor': 'middle', 'font-size': 9.5, 'font-weight': 700 }));

        // --- Neutral path ---
        const neutralLabelX = 390;
        const inLabel = mainOpen
            ? 'In = 0.00 A'
            : (neutralOpen ? 'In = 0（断开）' : 'In = ' + fixed(an.InMag, 2) + ' A');
        if (neutralOhm) {
            add(s('line', {
                x1: 204, y1: ys.n, x2: 474, y2: ys.n,
                class: 'elv-three-wire ' + (mainOpen ? 'elv-three-wire-dead' : 'elv-three-c-n')
            }));
            add(s('rect', { x: 474, y: 208, width: 36, height: 20, rx: 3, class: 'elv-three-node' }));
            add(txt(492, 222, '1Ω', 'elv-three-t-main', { 'text-anchor': 'middle', 'font-size': 9, 'font-weight': 700 }));
            add(s('line', {
                x1: 510, y1: ys.n, x2: 560, y2: ys.n,
                class: 'elv-three-wire ' + (mainOpen ? 'elv-three-wire-dead' : 'elv-three-c-n')
            }));
            add(s('line', {
                x1: 560, y1: ys.n, x2: 560, y2: 118,
                class: 'elv-three-wire ' + (mainOpen ? 'elv-three-wire-dead' : 'elv-three-c-n')
            }));
        } else if (neutralOpen) {
            add(s('line', {
                x1: 204, y1: ys.n, x2: 474, y2: ys.n,
                class: 'elv-three-wire ' + (mainOpen ? 'elv-three-wire-dead' : 'elv-three-c-n')
            }));
            add(s('circle', { cx: 474, cy: ys.n, r: 3, class: 'elv-three-terminal elv-three-c-danger' }));
            add(s('circle', { cx: 512, cy: ys.n, r: 3, class: 'elv-three-terminal elv-three-c-danger' }));
            add(s('line', { x1: 486, y1: 210, x2: 500, y2: 226, class: 'elv-three-wire elv-three-c-danger elv-three-wire-thin' }));
            add(s('line', { x1: 500, y1: 210, x2: 486, y2: 226, class: 'elv-three-wire elv-three-c-danger elv-three-wire-thin' }));
            add(s('line', {
                x1: 512, y1: ys.n, x2: 560, y2: ys.n,
                class: 'elv-three-wire ' + (mainOpen ? 'elv-three-wire-dead' : 'elv-three-c-danger elv-three-wire-float')
            }));
            add(s('line', {
                x1: 560, y1: ys.n, x2: 560, y2: 118,
                class: 'elv-three-wire ' + (mainOpen ? 'elv-three-wire-dead' : 'elv-three-c-danger elv-three-wire-float')
            }));
            add(txt(493, 241, '中性线断开', 'elv-three-t-danger', { 'text-anchor': 'middle', 'font-size': 9, 'font-weight': 700 }));
        } else {
            add(s('line', {
                x1: 204, y1: ys.n, x2: 560, y2: ys.n,
                class: 'elv-three-wire ' + (mainOpen ? 'elv-three-wire-dead' : 'elv-three-c-n')
            }));
            add(s('line', {
                x1: 560, y1: ys.n, x2: 560, y2: 118,
                class: 'elv-three-wire ' + (mainOpen ? 'elv-three-wire-dead' : 'elv-three-c-n')
            }));
        }
        add(txt(neutralLabelX, 205, inLabel,
            mainOpen ? 'elv-three-t-meta' : (neutralOpen ? 'elv-three-t-danger' : 'elv-three-t-n'),
            { 'text-anchor': 'middle', 'font-size': 9, 'font-weight': 700 }));

        // --- Star point ---
        const starState = mainOpen ? 'dead' : (neutralOpen ? 'float' : 'solid');
        add(s('circle', { cx: 560, cy: 112, r: 5, class: 'elv-three-star', 'data-state': starState }));
        add(txt(574, 105, '星点 N′', 'elv-three-t-main', { 'font-size': 10, 'font-weight': 700 }));
        add(txt(574, 119, 'Vn = ' + fixed(an.VnMag, 1) + ' V',
            !mainOpen && neutralOpen ? 'elv-three-t-danger' : 'elv-three-t-meta',
            { 'font-size': 9 }));

        // --- Phase sequence tester ---
        const seqState = mainOpen ? 'open' : (state.reverse ? 'reverse' : 'normal');
        add(s('rect', { x: 604, y: 22, width: 140, height: 62, rx: 8, class: 'elv-three-tester', 'data-state': seqState }));
        add(txt(674, 37, '相序表', 'elv-three-t-meta', { 'text-anchor': 'middle', 'font-size': 8.5 }));
        add(txt(674, 54, mainOpen ? '无信号' : (state.reverse ? 'ACB 逆序' : 'ABC 正序'),
            mainOpen ? 'elv-three-t-meta' : (state.reverse ? 'elv-three-t-warn' : 'elv-three-t-ok'),
            { 'text-anchor': 'middle', 'font-size': 11, 'font-weight': 700 }));
        [634, 674, 714].forEach((cx, idx) => {
            const key = PHASE_KEYS[idx];
            add(s('circle', {
                cx: cx, cy: 69, r: 3.6,
                class: 'elv-three-dot ' + PHASE_CLASS[key],
                opacity: mainOpen ? 0.28 : 1
            }));
        });

        // --- PE protective earth ---
        add(s('line', { x1: 94, y1: ys.pe, x2: 680, y2: ys.pe, class: 'elv-three-wire elv-three-c-pe' }));
        add(s('line', { x1: 680, y1: ys.pe, x2: 680, y2: 282, class: 'elv-three-wire elv-three-c-pe elv-three-wire-thin' }));
        add(s('line', { x1: 668, y1: 282, x2: 692, y2: 282, class: 'elv-three-wire elv-three-c-pe elv-three-wire-thin' }));
        add(s('line', { x1: 672, y1: 286, x2: 688, y2: 286, class: 'elv-three-wire elv-three-c-pe elv-three-wire-thin' }));
        add(s('line', { x1: 676, y1: 290, x2: 684, y2: 290, class: 'elv-three-wire elv-three-c-pe elv-three-wire-thin' }));
        add(txt(102, ys.pe - 6, 'PE', 'elv-three-t-ok', { 'font-size': 9, 'font-weight': 700 }));
        add(txt(664, ys.pe - 6, '保护接地（不经主断路器）', 'elv-three-t-meta', { 'text-anchor': 'end', 'font-size': 8.5 }));

        // --- Interactive hotspots (wired in renderDiagram) ---
        addHit({ x: 164, y: 44, width: 62, height: 190, rx: 8 }, 'main', null,
            '切换主断路器', '点击切换 QF 主断路器（当前' + (mainOpen ? '分闸' : '合闸') + '）');
        PHASE_KEYS.forEach((key, idx) => {
            const y = ys[key];
            addHit({ x: 300, y: y - 21, width: 152, height: 42, rx: 7 }, 'phase', key,
                'L' + (idx + 1) + ' 相负载', '点击模拟/恢复 L' + (idx + 1) + ' 缺相（当前负载 ' + fixed(state.loads[idx], 0) + ' W' + (state.phaseLoss[key] ? '，已缺相' : '') + '）');
        });
        addHit({ x: 590, y: 196, width: 150, height: 42, rx: 7 }, 'neutral', null,
            '切换中性线状态', '点击循环切换中性线：完好 → 1Ω → 断零（当前 ' + (neutralOpen ? '断零' : (neutralOhm ? '1Ω' : '完好')) + '）');
        addHit({ x: 604, y: 22, width: 140, height: 62, rx: 8 }, 'reverse', null,
            '切换相序 ACB/ABC', '点击切换相序（当前' + (state.reverse ? 'ACB 逆序' : 'ABC 正序') + '）');

        function addHit(rectAttrs, action, phase, label, hint) {
            const attrs = Object.assign({
                class: 'elv-three-hit',
                'data-three-action': action,
                role: 'button',
                tabindex: '0',
                'aria-label': label
            }, rectAttrs);
            if (phase) attrs['data-phase'] = phase;
            const hit = s('rect', attrs);
            hit.appendChild(s('title', {}, hint + '（点击或按 Enter 操作）'));
            add(hit);
        }

        return svg;
    }

    // ---------------------------------------------------------------------
    // Phasor diagram (SVG): source voltages + Vn | load currents + In
    // ---------------------------------------------------------------------

    function buildPhasorSvg(res, an, state) {
        const svg = s('svg', {
            class: 'elv-three-svg elv-three-phasor-svg',
            viewBox: '0 0 520 264',
            role: 'img',
            'aria-label': '相量图：左侧为源相电压与中性点漂移 Vn，右侧为三相电流与中性线电流 In；悬停或聚焦箭头查看幅值与相角'
        });
        const add = (...nodes) => { nodes.forEach((n) => { if (n) svg.appendChild(n); }); };
        const readout = txt(260, 258, '悬停或聚焦相量箭头查看幅值与相角', 'elv-three-phasor-readout', {
            'text-anchor': 'middle', 'font-size': 8.5
        });
        const defaultReadout = '悬停或聚焦相量箭头查看幅值与相角';
        const interactiveVec = (g, label, detail) => {
            g.setAttribute('tabindex', '0');
            g.setAttribute('role', 'img');
            g.setAttribute('aria-label', label + '：' + detail);
            g.setAttribute('class', (g.getAttribute('class') || '') + ' elv-three-vec-interactive');
            g.appendChild(s('title', {}, label + '：' + detail));
            const show = () => {
                readout.textContent = label + '：' + detail;
                readout.setAttribute('data-active', 'true');
                g.setAttribute('data-active', 'true');
            };
            const hide = () => {
                readout.textContent = defaultReadout;
                readout.removeAttribute('data-active');
                g.removeAttribute('data-active');
            };
            g.addEventListener('pointerenter', show);
            g.addEventListener('pointerleave', hide);
            g.addEventListener('focus', show);
            g.addEventListener('blur', hide);
            return g;
        };
        const R = 76;
        const cy = 126;
        const vx = 130;
        const ix = 390;
        const mainOpen = !!res.mainOpen;
        const neutralOpen = state.neutral === 'open';

        add(txt(vx, 15, '电压相量（源相电压 · Vn 漂移）', 'elv-three-t-body', { 'text-anchor': 'middle', 'font-size': 10.5, 'font-weight': 700 }));
        add(txt(ix, 15, '电流相量（负载电流 · In）', 'elv-three-t-body', { 'text-anchor': 'middle', 'font-size': 10.5, 'font-weight': 700 }));

        function guides(cx, withAngles) {
            add(s('circle', { cx: cx, cy: cy, r: R, class: 'elv-three-ring' }));
            add(s('circle', { cx: cx, cy: cy, r: R / 2, class: 'elv-three-ring-inner' }));
            [0, -120, 120].forEach((deg) => {
                const rad = Core.deg2rad(deg);
                add(s('line', {
                    x1: cx, y1: cy,
                    x2: cx + Math.cos(rad) * R,
                    y2: cy - Math.sin(rad) * R,
                    class: 'elv-three-axis', 'stroke-dasharray': '3 4'
                }));
            });
            add(s('circle', { cx: cx, cy: cy, r: 3.2, class: 'elv-three-origin' }));
            if (withAngles) {
                [[0, '0°'], [-120, '−120°'], [120, '+120°']].forEach(([deg, label]) => {
                    const rad = Core.deg2rad(deg);
                    const lx = cx + Math.cos(rad) * (R + 13);
                    const ly = cy - Math.sin(rad) * (R + 13) + 3;
                    add(txt(lx, ly, label, 'elv-three-t-meta', { 'text-anchor': 'middle', 'font-size': 8 }));
                });
            }
        }
        guides(vx, true);
        guides(ix, false);

        // --- Voltage vectors ---
        const vScale = R / 250;
        const vLen = V_PHASE * vScale;
        const srcAngles = state.reverse ? [0, 120, -120] : [0, -120, 120];
        const vNames = ['Va', 'Vb', 'Vc'];
        for (let i = 0; i < 3; i++) {
            const rad = Core.deg2rad(srcAngles[i]);
            const tipX = vx + Math.cos(rad) * vLen;
            const tipY = cy - Math.sin(rad) * vLen;
            add(interactiveVec(svgArrow(vx, cy, tipX, tipY, VECTOR_CLASS[i], 2.6, { head: 8 }),
                vNames[i], fixed(V_PHASE, 1) + ' V · 相角 ' + (state.reverse ? [0, 120, -120][i] : [0, -120, 120][i]) + '°'));
            const lr = vLen + 16;
            const lx = vx + Math.cos(rad) * lr;
            const ly = cy - Math.sin(rad) * lr;
            const c = Math.cos(rad);
            const anchor = c > 0.25 ? 'start' : (c < -0.25 ? 'end' : 'middle');
            add(txt(lx, ly + 3, vNames[i], 'elv-three-t-main', { 'text-anchor': anchor, 'font-size': 11, 'font-weight': 700 }));
            add(txt(lx, ly + 14, fixed(V_PHASE, 1) + ' V', 'elv-three-t-meta', { 'text-anchor': anchor, 'font-size': 8.5 }));
        }

        // --- Neutral displacement Vn (from source neutral to load star point) ---
        if (!mainOpen && an.VnMag > 0.5) {
            const ang = Math.atan2(res.Vn.im, res.Vn.re);
            const len = Math.min(R * 1.05, an.VnMag * vScale);
            const tipX = vx + Math.cos(ang) * len;
            const tipY = cy - Math.sin(ang) * len;
            add(interactiveVec(svgArrow(vx, cy, tipX, tipY, 'elv-three-c-n', 2.2, { head: 7, dash: '5 3' }),
                'Vn', fixed(an.VnMag, 1) + ' V · 中性点漂移'));
            add(s('circle', { cx: tipX, cy: tipY, r: 3.2, class: 'elv-three-vec-dot elv-three-c-n' }));
            const lr = Math.max(len + 14, 24);
            const lx = vx + Math.cos(ang) * lr;
            const ly = cy - Math.sin(ang) * lr;
            const c = Math.cos(ang);
            const anchor = c > 0.25 ? 'start' : (c < -0.25 ? 'end' : 'middle');
            add(txt(lx, ly + 3, 'Vn', 'elv-three-t-n', { 'text-anchor': anchor, 'font-size': 10, 'font-weight': 700 }));
            add(txt(lx, ly + 13, fixed(an.VnMag, 1) + ' V', 'elv-three-t-meta', { 'text-anchor': anchor, 'font-size': 8 }));
        }
        add(txt(vx, 240,
            mainOpen ? '主断路器分闸：源相电压仍为 220 V，Vn = 0 V' : '|Vn| = ' + fixed(an.VnMag, 1) + ' V（中性点漂移）',
            mainOpen ? 'elv-three-t-meta' : (an.starDanger ? 'elv-three-t-danger' : 'elv-three-t-body'),
            { 'text-anchor': 'middle', 'font-size': 8.5 }));

        // --- Current vectors ---
        const fullScale = Math.max(5, Math.ceil(Math.max(an.Ia, an.Ib, an.Ic, an.InMag, 0.001) / 5) * 5);
        const iScale = R / fullScale;
        const iNames = ['Ia', 'Ib', 'Ic'];
        const ivectors = [res.Ia, res.Ib, res.Ic];
        const imags = [an.Ia, an.Ib, an.Ic];
        let anyCurrent = false;

        if (!mainOpen) {
            for (let i = 0; i < 3; i++) {
                if (imags[i] <= 0.05) continue;
                anyCurrent = true;
                const ang = Math.atan2(ivectors[i].im, ivectors[i].re);
                const len = Math.min(R * 1.02, Math.max(2, imags[i] * iScale));
                const tipX = ix + Math.cos(ang) * len;
                const tipY = cy - Math.sin(ang) * len;
                add(interactiveVec(svgArrow(ix, cy, tipX, tipY, VECTOR_CLASS[i], 2.4, { head: 8 }),
                    iNames[i], fixed(imags[i], 2) + ' A · 相角 ' + fixed(Core.rad2deg ? Core.rad2deg(ang) : (ang * 180 / Math.PI), 1) + '°'));
                const lr = Math.max(len + 14, 24);
                const lx = ix + Math.cos(ang) * lr;
                const ly = cy - Math.sin(ang) * lr;
                const c = Math.cos(ang);
                const anchor = c > 0.25 ? 'start' : (c < -0.25 ? 'end' : 'middle');
                add(txt(lx, ly + 3, iNames[i], 'elv-three-t-main', { 'text-anchor': anchor, 'font-size': 10.5, 'font-weight': 700 }));
                add(txt(lx, ly + 13, fixed(imags[i], 2) + ' A', 'elv-three-t-meta', { 'text-anchor': anchor, 'font-size': 8 }));
            }
            if (!neutralOpen && an.InMag > 0.05) {
                const ang = Math.atan2(res.In.im, res.In.re);
                const len = Math.min(R * 1.02, Math.max(2, an.InMag * iScale));
                const tipX = ix + Math.cos(ang) * len;
                const tipY = cy - Math.sin(ang) * len;
                add(interactiveVec(svgArrow(ix, cy, tipX, tipY, 'elv-three-c-n', 2.2, { head: 7, dash: '5 3' }),
                    'In', fixed(an.InMag, 2) + ' A · 相角 ' + fixed(ang * 180 / Math.PI, 1) + '°'));
                const lr = Math.max(len + 14, 24);
                const lx = ix + Math.cos(ang) * lr;
                const ly = cy - Math.sin(ang) * lr;
                const c = Math.cos(ang);
                const anchor = c > 0.25 ? 'start' : (c < -0.25 ? 'end' : 'middle');
                add(txt(lx, ly + 3, 'In', 'elv-three-t-n', { 'text-anchor': anchor, 'font-size': 10, 'font-weight': 700 }));
                add(txt(lx, ly + 13, fixed(an.InMag, 2) + ' A', 'elv-three-t-meta', { 'text-anchor': anchor, 'font-size': 8 }));
            }
        }
        if (mainOpen || !anyCurrent) {
            add(txt(ix, cy + 4, mainOpen ? '主断路器分闸 · 无电流' : '三相均无负载电流', 'elv-three-t-meta',
                { 'text-anchor': 'middle', 'font-size': 9.5 }));
        }
        add(txt(ix, 240,
            mainOpen ? '主断路器分闸：I = 0 A'
                : (neutralOpen ? '中性线断开：In = 0 A（无通路）· 满量程 ' + fullScale + ' A'
                    : '满量程 ' + fullScale + ' A · In = ' + fixed(an.InMag, 2) + ' A'),
            neutralOpen && !mainOpen ? 'elv-three-t-danger' : 'elv-three-t-body',
            { 'text-anchor': 'middle', 'font-size': 8.5 }));
        add(readout);

        return svg;
    }

    // ---------------------------------------------------------------------
    // Waveform scope (SVG on the dark .elv-scope screen)
    // ---------------------------------------------------------------------

    function buildScopeSvg(res, an, state) {
        const plot = { x: 48, y: 16, w: 458, h: 168 };
        const mainOpen = !!res.mainOpen;
        const mags = mainOpen ? [0, 0, 0] : [res.Va, res.Vb, res.Vc];
        const angles = state.reverse ? [0, 120, -120] : [0, -120, 120];
        const samples = mags.map((v, i) => Core.waveformSamples({
            vRms: Math.max(0, v),
            freqHz: FREQ,
            cycles: 2,
            points: 161,
            phaseDeg: angles[i]
        }));
        let maxPeak = 1;
        samples.forEach((smp) => {
            smp.v.forEach((v) => { if (Math.abs(v) > maxPeak) maxPeak = Math.abs(v); });
        });
        const fullScale = Math.max(350, Math.ceil(maxPeak / 50) * 50);
        const midY = plot.y + plot.h / 2;
        const totalT = 2 / FREQ;
        const yOf = (v) => midY - (v / fullScale) * (plot.h / 2);
        const xOf = (t) => plot.x + (Math.max(0, Math.min(totalT, t)) / totalT) * plot.w;

        const svg = s('svg', {
            viewBox: '0 0 520 224',
            role: 'img',
            'aria-label': '示波器：两个周期 50Hz 三相相电压波形，满量程正负 ' + fullScale + ' V'
        });
        const add = (...nodes) => { nodes.forEach((n) => { if (n) svg.appendChild(n); }); };

        add(s('rect', { x: plot.x, y: plot.y, width: plot.w, height: plot.h, class: 'elv-three-scope-frame' }));

        [-fullScale, -fullScale / 2, 0, fullScale / 2, fullScale].forEach((v) => {
            const y = yOf(v);
            add(s('line', {
                x1: plot.x, y1: y, x2: plot.x + plot.w, y2: y,
                class: v === 0 ? 'elv-three-scope-zero' : 'elv-three-scope-grid'
            }));
            add(txt(plot.x - 6, y + 3, String(v), v === 0 ? 'elv-three-scope-bright' : 'elv-three-scope-text',
                { 'text-anchor': 'end', 'font-size': 8.5 }));
        });

        for (let ms = 0; ms <= 40; ms += 5) {
            const x = plot.x + (ms / 40) * plot.w;
            add(s('line', { x1: x, y1: plot.y, x2: x, y2: plot.y + plot.h, class: 'elv-three-scope-grid' }));
            if (ms % 10 === 0) {
                add(txt(x, plot.y + plot.h + 13, String(ms), 'elv-three-scope-text',
                    { 'text-anchor': 'middle', 'font-size': 8.5 }));
            }
        }
        add(txt(plot.x + plot.w, plot.y + plot.h + 25, 't / ms', 'elv-three-scope-text',
            { 'text-anchor': 'end', 'font-size': 8 }));
        add(txt(10, plot.y + 9, 'V', 'elv-three-scope-text', { 'text-anchor': 'start', 'font-size': 8.5 }));

        samples.forEach((smp, idx) => {
            const pts = smp.t.map((t, k) => xOf(t).toFixed(1) + ',' + yOf(smp.v[k]).toFixed(1)).join(' ');
            add(s('polyline', { points: pts, class: 'elv-three-wave elv-three-wave-l' + (idx + 1) }));
        });

        if (mainOpen) {
            add(txt(plot.x + plot.w / 2, midY - 10, '主断路器分闸：三相电压为 0（水平零线）', 'elv-three-scope-warn',
                { 'text-anchor': 'middle', 'font-size': 10 }));
        } else if (state.reverse) {
            add(txt(plot.x + plot.w - 6, plot.y + 13, '相序 ACB：L2 / L3 相位互换', 'elv-three-scope-warn',
                { 'text-anchor': 'end', 'font-size': 8.5 }));
        }

        // Hover / keyboard cursor readout
        const cursorLine = s('line', {
            x1: plot.x, y1: plot.y, x2: plot.x, y2: plot.y + plot.h,
            class: 'elv-three-scope-cursor-line'
        });
        const cursorDots = PHASE_KEYS.map((key, idx) => s('circle', {
            r: 3.4, cx: plot.x, cy: midY, class: 'elv-three-scope-cursor-dot elv-three-cursor-l' + (idx + 1)
        }));
        const tipBg = s('rect', { x: plot.x + 6, y: plot.y + 6, width: 312, height: 20, rx: 5, class: 'elv-three-scope-tip-bg' });
        const tipText = s('text', { x: plot.x + 13, y: plot.y + 19.5, class: 'elv-three-scope-tip-text' }, '');
        const cursorLayer = s('g', { class: 'elv-three-scope-cursor-layer', visibility: 'hidden', 'pointer-events': 'none' },
            cursorLine, ...cursorDots, tipBg, tipText);
        add(cursorLayer);
        svg.setAttribute('tabindex', '0');
        svg.setAttribute('class', 'elv-three-scope-interactive');
        svg.setAttribute('aria-label', '示波器：两个周期 50Hz 三相相电压波形，满量程正负 ' + fullScale + ' V；悬停或聚焦后用左右方向键查看任意时刻读数');
        const totalPoints = samples[0].t.length;
        let cursorIndex = -1;
        const hideCursor = () => {
            cursorLayer.setAttribute('visibility', 'hidden');
            cursorIndex = -1;
        };
        const showCursor = (k) => {
            const idx = Math.max(0, Math.min(totalPoints - 1, k));
            cursorIndex = idx;
            const t = samples[0].t[idx] || 0;
            const x = xOf(t);
            cursorLine.setAttribute('x1', x);
            cursorLine.setAttribute('x2', x);
            const parts = [];
            samples.forEach((smp, i) => {
                const val = smp.v[idx];
                cursorDots[i].setAttribute('cx', x);
                cursorDots[i].setAttribute('cy', yOf(val));
                parts.push('L' + (i + 1) + ' ' + (val < 0 ? '−' : '+') + fixed(Math.abs(val), 1) + ' V');
            });
            tipText.textContent = 't ' + fixed(t * 1000, 1) + ' ms · ' + parts.join(' · ');
            cursorLayer.setAttribute('visibility', 'visible');
        };
        const svgPoint = (evt) => {
            const ctm = svg.getScreenCTM && svg.getScreenCTM();
            if (ctm && ctm.inverse && typeof DOMPoint !== 'undefined') {
                try {
                    const pt = new DOMPoint(evt.clientX, evt.clientY).matrixTransform(ctm.inverse());
                    return { x: pt.x, y: pt.y };
                } catch (_) {}
            }
            const rect = svg.getBoundingClientRect();
            return { x: ((evt.clientX - rect.left) / Math.max(1, rect.width)) * 520, y: ((evt.clientY - rect.top) / Math.max(1, rect.height)) * 224 };
        };
        const pointToIndex = (p) => {
            if (p.x < plot.x || p.x > plot.x + plot.w || p.y < plot.y || p.y > plot.y + plot.h) return -1;
            return Math.round(((p.x - plot.x) / plot.w) * (totalPoints - 1));
        };
        svg.addEventListener('pointermove', (evt) => {
            const idx = pointToIndex(svgPoint(evt));
            if (idx < 0) hideCursor(); else showCursor(idx);
        });
        svg.addEventListener('pointerleave', hideCursor);
        svg.addEventListener('pointerdown', (evt) => {
            const idx = pointToIndex(svgPoint(evt));
            if (idx < 0) return;
            try { svg.focus({ preventScroll: true }); } catch (_) {}
            showCursor(idx);
        });
        svg.addEventListener('keydown', (evt) => {
            if (evt.key === 'ArrowLeft' || evt.key === 'ArrowRight') {
                evt.preventDefault();
                const base = cursorIndex < 0 ? Math.floor((totalPoints - 1) / 2) : cursorIndex;
                showCursor(base + (evt.key === 'ArrowRight' ? 1 : -1) * (evt.shiftKey ? 10 : 1));
            } else if (evt.key === 'Home') {
                evt.preventDefault();
                showCursor(0);
            } else if (evt.key === 'End') {
                evt.preventDefault();
                showCursor(totalPoints - 1);
            } else if (evt.key === 'Escape') {
                hideCursor();
            }
        });
        svg.addEventListener('blur', hideCursor);

        return { svg: svg, fullScale: fullScale, mags: mags };
    }

    // ---------------------------------------------------------------------
    // Small UI builders shared by the module body
    // ---------------------------------------------------------------------

    function makeSegmented(items, active, onChange, ariaLabel) {
        const buttons = (items || []).map((item) => h('button', {
            type: 'button',
            class: 'elv-seg-btn',
            'data-value': item.value,
            'data-active': item.value === active ? 'true' : 'false',
            'aria-pressed': item.value === active ? 'true' : 'false',
            onclick: () => onChange && onChange(item.value)
        }, item.label));
        const el = h('div', { class: 'elv-seg', role: 'group', 'aria-label': ariaLabel || '选项' }, buttons);
        return {
            el: el,
            setValue(value) {
                buttons.forEach((btn) => {
                    const on = btn.getAttribute('data-value') === value;
                    btn.setAttribute('data-active', on ? 'true' : 'false');
                    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
                });
            }
        };
    }

    /** Marks the first incomplete step active; keeps procedural order clear. */
    function sequenceActive(steps) {
        let prevDone = true;
        return steps.map((step) => {
            const active = !step.done && prevDone;
            prevDone = prevDone && step.done;
            return Object.assign({}, step, { active: active });
        });
    }

    function legendItem(swClass, label) {
        return h('span', { class: 'elv-three-legend-item' },
            h('span', { class: 'elv-three-swatch ' + swClass }),
            label
        );
    }

    const NOTES = [
        {
            title: '星形（Y）与三角形（Δ）接线',
            text: '本实验台建模的是星形（Y）连接负载 + 中性线，对应 TN-S 系统末端常见的三相四线 + PE 供电：线电压 U_L = √3 × 相电压 U_ph，380V 线电压对应约 220V 相电压，每相负载承受火线对中性点的电压。\n三角形（Δ）负载没有中性点，每相绕组直接承受线电压，线电流为相电流的 √3 倍，无法量测中性线电流；本实验台不模拟 Δ 接线、电机绕组与启动过程。'
        },
        {
            title: '三相功率、中性线电流与不平衡度',
            text: '对称三相：P = √3 × U_L × I_L × cosφ，Q = √3 × U_L × I_L × sinφ，S = 3 × U_ph × I_ph。不平衡时各相按复功率 S = U × I* 分别计算后求和，再得到总 P、Q、S 与等效功率因数。\n中性线电流是三相电流的相量和：I_N = I_A + I_B + I_C；三相完全平衡时 I_N = 0。本台的不平衡度取“最大电流偏差 / 平均电流 × 100%”，用于教学对比，工程上电压不平衡度应按 GB/T 15543 另行核算。'
        },
        {
            title: '中性线断线与星点漂移（断零）',
            text: '中性线完好时，负载星点被中性线钳位在电源中性点（约 0V），各相负载电压约为 220V。中性线断开后星点悬空：三相不平衡负载相当于串联分压，星点电位 Vn 发生漂移；阻抗大（负载轻）的一相承受过电压，极端情况下接近线电压 380V，重载相则欠压，单相设备可能烧毁。\n中性线严禁装设熔断器或开关；检修中性线必须先断开相线电源并验电，本台任务 THREE-02 即按“诊断 → 分闸隔离 → 修复 → 恢复送电”流程演练。'
        },
        {
            title: '缺相运行与相序',
            text: '缺相：熔断器熔断、断路器一极断开或断线导致某相开路，该相电流为 0。Y 接且中性线完好时其余两相电压基本不变；无中性线或中性线也断开时，其余两相电压会重新分配，可能过压或欠压。三相电机缺相运行会因负序电流而过热烧毁。\n相序：ABC 正序与 ACB 逆序只交换 L2/L3 的相角（120° 间隔不变）。逆序时三相异步电机反转，可能损坏泵、风机、压缩机等对转向敏感的设备；合闸后相序表应显示 ABC 正序。'
        },
        {
            title: '电压偏差与标准参考',
            text: 'GB/T 12325 规定 220V 单相供电电压允许偏差为标称电压的 +7% / −10%（约 205–235V）；本台为便于训练，以 198–242V（约 ±10%）作为正常范围，超出即告警，>253V（约 +15%）标为严重过压。\nGB/T 15543 对三相电压不平衡度有明确限值（公共连接点一般 ≤2%，短时 ≤4%）；本台 5% / 10% 的不平衡度与 16A 中性线电流阈值仅为训练提示，实际工程应按标准、设备允许值与导线截面校核。'
        },
        {
            title: '模型假设与边界',
            text: '三相电源视为理想对称 380V / 50Hz（内阻为 0）；负载为线性恒阻抗 R-L，由每相有功功率与功率因数按 220V 额定相电压换算（默认 cosφ = 0.9 感性），不模拟谐波、电机机械特性、合闸涌流与暂态过程；中性线 1Ω 与断零为集总参数近似。\n计算用于教学演练与操作流程训练，不能替代工程设计、整定计算与持证电工现场作业；真实作业须遵守 GB/T 16895、GB 50169 等规范并执行停电、验电、接地、挂牌上锁程序。'
        }
    ];

    // ---------------------------------------------------------------------
    // Module registration
    // ---------------------------------------------------------------------

    Lab.registerModule({
        id: 'three',
        name: '三相电 · 相量、断零与负载均衡',
        shortName: '三相电',
        subtitle: '相量 · 不平衡 · 断零 · 缺相',
        icon: 'fa-solid fa-bolt',
        tagline: '在 380V/220V 星形四线系统中分配单相负载，实时观察相量、中性线电流、星点漂移、缺相与反相序，并完成断零故障的诊断与隔离。',
        notes: NOTES,

        mount: function (host, ctx) {
            const state = {
                missionId: 'three-balance',
                loads: [0, 0, 0],
                pf: 0.9,
                neutral: 'ideal',
                phaseLoss: { a: false, b: false, c: false },
                reverse: false,
                mainOpen: false,
                diagChoice: '',
                diagConfirmed: false,
                diagError: '',
                neutralRepaired: false,
                isolated: false,
                violated: false,
                explored: { phaseLoss: false, neutralOpen: false, reverse: false },
                passed: {},
                result: null,
                analysis: null,
                lastError: null
            };
            const root = h('div', { class: 'elv-module elv-three-root' });
            host.appendChild(root);
            let alive = true;
            let renderTimer = null;
            const ui = {};

            // ---------------- Scenario / state mutations ----------------

            function applyScenario(id) {
                const key = SCENARIOS[id] ? id : 'three-sandbox';
                const sc = SCENARIOS[key];
                state.missionId = key;
                state.loads = sc.loads.slice();
                state.pf = sc.pf;
                state.neutral = sc.neutral;
                state.phaseLoss = { a: !!sc.phaseLoss.a, b: !!sc.phaseLoss.b, c: !!sc.phaseLoss.c };
                state.reverse = !!sc.reverse;
                state.mainOpen = !!sc.mainOpen;
                state.diagChoice = '';
                state.diagConfirmed = false;
                state.diagError = '';
                state.neutralRepaired = false;
                state.isolated = false;
                state.violated = false;
                state.explored = { phaseLoss: false, neutralOpen: false, reverse: false };
                state.result = null;
                state.analysis = null;
                state.lastError = null;
            }

            function setMain(open) {
                if (state.mainOpen === open) return;
                state.mainOpen = open;
                if (open) {
                    state.isolated = true;
                    ctx.log('主断路器分闸：负载侧断电隔离，相电压与电流降为 0', { code: '3P-MAIN', level: 'info' });
                } else if (state.neutral === 'open') {
                    ctx.log('主断路器合闸：中性线仍处于断开状态，带电运行存在断零过压风险', { code: '3P-MAIN', level: 'danger' });
                    ctx.toast('主断路器合闸，但中性线仍断开', 'warn');
                } else if (state.phaseLoss.a || state.phaseLoss.b || state.phaseLoss.c) {
                    ctx.log('主断路器合闸：存在缺相运行工况', { code: '3P-MAIN', level: 'warn' });
                } else {
                    ctx.log('主断路器合闸：负载侧带电运行', { code: '3P-MAIN', level: 'ok' });
                }
                refresh();
            }

            function setNeutral(mode) {
                if (state.neutral === mode) return;
                state.neutral = mode;
                if (mode === 'open') {
                    state.explored.neutralOpen = true;
                    ctx.log('中性线切换为断零（开路）：星点失去中性线钳位，不平衡负载将产生星点漂移与过/欠压', {
                        code: '3P-NEUTRAL', level: state.mainOpen ? 'warn' : 'danger'
                    });
                    ctx.toast('中性线已断开：三相不平衡时星点将漂移', 'warn');
                } else if (mode === '1ohm') {
                    ctx.log('中性线切换为 1Ω 阻抗模型：中性线电流将产生中性点压降', { code: '3P-NEUTRAL', level: 'info' });
                } else {
                    ctx.log('中性线恢复为理想 0Ω', { code: '3P-NEUTRAL', level: 'info' });
                }
                refresh();
            }

            function setPhaseLoss(key, lost) {
                if (state.missionId === 'three-neutral') return;
                if (state.phaseLoss[key] === lost) return;
                state.phaseLoss[key] = lost;
                const idx = PHASE_KEYS.indexOf(key);
                const name = 'L' + (idx + 1) + '（' + PHASE_LABELS[key] + ' 相）';
                if (lost) {
                    state.explored.phaseLoss = true;
                    ctx.log('模拟 ' + name + ' 缺相：该相负载支路开路，电流为 0', {
                        code: '3P-PHASE', level: state.mainOpen ? 'info' : 'warn'
                    });
                } else {
                    ctx.log(name + ' 恢复供电', { code: '3P-PHASE', level: 'info' });
                }
                refresh();
            }

            function setReverse(on) {
                if (state.missionId === 'three-neutral') return;
                if (state.reverse === on) return;
                state.reverse = on;
                if (on) {
                    state.explored.reverse = true;
                    ctx.log('相序切换为 ACB 逆序：L2/L3 相角互换，三相电机将反转', { code: '3P-SEQ', level: 'warn' });
                } else {
                    ctx.log('相序恢复为 ABC 正序', { code: '3P-SEQ', level: 'info' });
                }
                refresh();
            }

            function setPf(value) {
                if (state.missionId === 'three-neutral') return;
                const pf = Number(value);
                if (!Number.isFinite(pf) || pf === state.pf) return;
                state.pf = pf;
                ctx.log('功率因数设定改为 ' + pf.toFixed(2) + (pf >= 1 ? '（阻性）' : '（感性滞后）'), { code: '3P-PF', level: 'info' });
                refresh();
            }

            function confirmDiagnosis() {
                if (state.missionId !== 'three-neutral' || state.diagConfirmed) return;
                const choice = state.diagChoice;
                if (!choice) {
                    ctx.toast('请先选择故障类型', 'warn');
                    return;
                }
                const live = computeState(ctx.engine, state);
                const an = analyze(live, state);
                const mainOpen = !!state.mainOpen;
                const vt = fixed(an.volts[0], 0) + ' / ' + fixed(an.volts[1], 0) + ' / ' + fixed(an.volts[2], 0) + ' V';
                if (choice === 'neutral') {
                    state.diagConfirmed = true;
                    state.diagError = '';
                    ctx.log('诊断确认：中性线断线 — 三相均有电流（' + fixed(an.Ia, 1) + ' / ' + fixed(an.Ib, 1) + ' / ' + fixed(an.Ic, 1)
                        + ' A）但中性线电流≈0，相电压 ' + vt + '，中性点漂移 |Vn| = ' + fixed(an.VnMag, 1) + ' V', {
                        code: '3P-DIAG', level: 'ok'
                    });
                    ctx.toast('诊断正确：中性线断线', 'ok');
                } else {
                    let hint;
                    if (mainOpen) {
                        hint = '当前主断路器处于分闸状态，读数被隔离；可结合隔离前观察到的特征判断：三相均有电流而中性线电流≈0、相电压明显不对称且中性点漂移，指向中性线断线。';
                    } else if (choice === 'normal') {
                        hint = '三相电压为 ' + vt + '，明显不对称且中性点漂移 |Vn| = ' + fixed(an.VnMag, 1) + ' V，不属于正常状态；请重点检查中性线。';
                    } else if (choice === 'phase-loss') {
                        hint = '缺相时故障相电流应为 0；当前三相电流分别为 ' + fixed(an.Ia, 1) + ' / ' + fixed(an.Ib, 1) + ' / ' + fixed(an.Ic, 1) + ' A，均有电流，可排除缺相。';
                    } else {
                        hint = '相序接反只会互换 L2/L3 的相位，三相电压有效值仍应接近 220 V；当前相电压为 ' + vt + ' 且伴随中性点漂移，不符合相序接反特征。';
                    }
                    state.diagError = hint;
                    ctx.log('诊断错误（' + (DIAG_LABELS[choice] || choice) + '）：' + hint, { code: '3P-DIAG', level: 'warn' });
                    ctx.toast('诊断不正确，请重新判断', 'warn');
                }
                refresh();
            }

            function repairNeutral() {
                if (state.missionId !== 'three-neutral' || state.neutralRepaired) return;
                if (!state.mainOpen) {
                    state.violated = true;
                    ctx.log('安全违规：主断路器未分闸即尝试检修中性线，任务判定未通过，请重置后重试', { code: '3P-VIOLATION', level: 'danger' });
                    ctx.toast('违规：未断电隔离即检修中性线', 'danger');
                    refresh();
                    return;
                }
                state.neutral = 'ideal';
                state.mainOpen = false;
                state.isolated = true;
                state.neutralRepaired = true;
                ctx.log('中性线检修完成（恢复 0Ω 中性线）并合闸恢复供电', { code: '3P-REPAIR', level: 'ok' });
                ctx.toast('中性线已修复，供电已恢复', 'ok');
                refresh();
            }

            // ---------------- Mission builders ----------------

            function buildBalanceMission(res, an) {
                const closed = !state.mainOpen && !state.violated;
                const done1 = closed && res.P >= 6000 - 0.5;
                const done2 = closed && res.P > 0.5 && res.unbalance <= 5 + 1e-9;
                const done3 = closed && res.P > 0.5 && an.InMag <= 1 + 1e-9;
                const steps = sequenceActive([
                    {
                        label: '总负载 ≥ 6000 W',
                        done: done1,
                        detail: done1 ? '总有功 ' + fixed(res.P, 0) + ' W，满足 ≥ 6000 W'
                            : (state.mainOpen ? '主断路器分闸，负载侧无电；请先合闸' : '当前总有功 ' + fixed(res.P, 0) + ' W，目标 ≥ 6000 W')
                    },
                    {
                        label: '三相电流不平衡度 ≤ 5%',
                        done: done2,
                        detail: done2 ? '当前不平衡度 ' + fixed(res.unbalance, 1) + '%，满足 ≤ 5%'
                            : (state.mainOpen ? '主断路器分闸，无电流读数' : '当前不平衡度 ' + fixed(res.unbalance, 1) + '%，目标 ≤ 5%')
                    },
                    {
                        label: '中性线电流 ≤ 1 A',
                        done: done3,
                        detail: done3 ? '当前 In = ' + fixed(an.InMag, 2) + ' A，满足 ≤ 1 A'
                            : (state.mainOpen ? '主断路器分闸，无电流读数' : '当前 In = ' + fixed(an.InMag, 2) + ' A，目标 ≤ 1 A')
                    }
                ]);
                const passed = !state.violated && done1 && done2 && done3;
                const failed = !!state.violated;
                return {
                    code: 'THREE-01',
                    title: '三相负载均衡',
                    objective: '重新分配 L1/L2/L3 单相负载（保持主断路器合闸），使总有功 ≥ 6000 W、三相电流不平衡度 ≤ 5%、中性线电流 ≤ 1 A。',
                    steps: steps,
                    hints: [
                        '按 I ≈ P / (220 × cosφ) 估算：每相约 2000 W 时电流约 10 A，总功率正好 6000 W。',
                        '三相负载越接近相等，中性线电流与不平衡度越小；例如 2100 / 2000 / 2000 W 时 In 约 0.5 A。',
                        '主断路器分闸时负载侧无电，所有读数归零，需合闸后再判定。',
                        '断开中性线会让星点失去钳位，请保持中性线完好，通过重新分配负载来降低不平衡度。'
                    ],
                    status: failed ? 'failed' : (passed ? 'passed' : 'active'),
                    score: failed ? 0 : (passed ? 100 : null),
                    summary: failed ? '存在安全违规，任务未通过，请重置后重试。'
                        : passed ? '三相负载已均衡：总功率、电流不平衡度与中性线电流均满足要求，星点无明显漂移。'
                            : '调整 L1/L2/L3 单相负载，使三项指标全部达标；当前仍有未满足项。'
                };
            }

            function buildNeutralMission(res, an) {
                const diagnosed = !!state.diagConfirmed;
                const isolated = !!state.isolated || !!state.mainOpen;
                const restored = !!state.neutralRepaired && !state.mainOpen;
                const voltsOk = restored && an.voltsNormal;
                const voltsText = fixed(res.Va, 1) + ' / ' + fixed(res.Vb, 1) + ' / ' + fixed(res.Vc, 1) + ' V';
                const steps = sequenceActive([
                    {
                        label: '根据相电压与中性点漂移判断故障类型并确认',
                        done: diagnosed,
                        detail: diagnosed ? '已确认：中性线断线' : (state.diagError || '观察三相电压不对称、中性点漂移与中性线电流，在下方选择故障类型后确认')
                    },
                    {
                        label: '断开上级电源隔离',
                        done: isolated,
                        detail: isolated
                            ? (state.mainOpen ? '主断路器分闸中，负载侧无电，可安全检修' : '已完成断电隔离操作，修复后供电已恢复')
                            : '先分闸隔离，严禁带电拆检中性线'
                    },
                    {
                        label: '修复中性线并恢复供电',
                        done: restored,
                        detail: restored ? '中性线已恢复为 0Ω 并合闸供电'
                            : (state.neutralRepaired && state.mainOpen ? '中性线已修复，请合闸恢复供电'
                                : (state.mainOpen ? '已隔离：点击“修复中性线”，修复后自动恢复供电' : '需先断开主断路器，修复按钮解锁后才可执行'))
                    },
                    {
                        label: '三相电压恢复正常范围 198–242 V',
                        done: voltsOk,
                        detail: voltsOk ? '三相电压 ' + voltsText + '，均在 198–242 V'
                            : (state.mainOpen ? '负载侧已隔离，电压为 0 V；请修复并恢复供电' : '当前 ' + voltsText + '，目标 198–242 V')
                    }
                ]);
                const passed = !state.violated && diagnosed && isolated && restored && voltsOk;
                const failed = !!state.violated;
                return {
                    code: 'THREE-02',
                    title: '中性线断线诊断与隔离',
                    objective: '现场出现异常：判断故障类型并确认，按“诊断 → 分闸隔离 → 修复中性线 → 恢复送电”流程处理，使三相电压回到 198–242 V 正常范围。',
                    steps: steps,
                    hints: [
                        '先看读数：三相都有电流，但中性线电流几乎为 0；三相电压一相偏低、一相偏高，星点 N′ 明显漂移。',
                        '缺相时故障相电流为 0；相序接反只交换相位，不会让三相电压有效值相差近百伏。',
                        '确认诊断后先断开主断路器隔离，再点击“修复中性线”；修复会自动合闸恢复供电。',
                        '合闸状态下禁止检修中性线：修复按钮只有在主断路器分闸后才解锁。'
                    ],
                    status: failed ? 'failed' : (passed ? 'passed' : 'active'),
                    score: failed ? 0 : (passed ? 100 : null),
                    summary: failed ? '存在安全违规，任务未通过，请重置后重试。'
                        : passed ? '已按规程完成中性线断线诊断、断电隔离与修复，三相电压恢复至 198–242 V 正常范围。'
                            : '按步骤完成诊断、隔离、修复与送电验证；当前仍有未完成项。'
                };
            }

            function buildSandboxMission() {
                const ex = state.explored;
                const steps = sequenceActive([
                    {
                        label: '模拟缺相运行',
                        done: !!ex.phaseLoss,
                        detail: ex.phaseLoss ? '已观察缺相时电流与电压重新分配' : '勾选 L1/L2/L3 任一相“缺相”，观察其余两相电压与电流'
                    },
                    {
                        label: '断开中性线观察星点漂移',
                        done: !!ex.neutralOpen,
                        detail: ex.neutralOpen ? '已观察断零时 Vn 漂移与过/欠压' : '将中性线切换为“断零”，配合不平衡负载观察星点漂移'
                    },
                    {
                        label: '切换反相序观察相序表与相量',
                        done: !!ex.reverse,
                        detail: ex.reverse ? '已观察 ACB 逆序下相量角度与相序表' : '打开“反相序（ACB）”，对比 L2/L3 相角与示波器相位'
                    }
                ]);
                const allTrials = ex.phaseLoss && ex.neutralOpen && ex.reverse;
                return {
                    code: 'LAB',
                    title: '自由实验（无评分）',
                    objective: '自由调整三相负载、缺相、断零与反相序，探索相量、中性线电流、星点漂移与波形变化；本任务不计分。',
                    steps: steps,
                    hints: [
                        '勾选缺相后，对比中性线完好与断零两种情况下其余两相电压的差异。',
                        '断零时把最轻的一相负载继续调小，观察该相电压逼近线电压 380 V 的过程。',
                        '打开反相序，对比相量图中 L2/L3 的方向、相序表读数与示波器相位。'
                    ],
                    status: 'active',
                    score: null,
                    summary: allTrials
                        ? '三项典型工况均已体验；可继续组合断零 + 轻载相过压、缺相 + 断零等工况观察告警与相量变化。'
                        : '自由实验无评分：建议依次体验缺相、断零与反相序，并对比相量图、示波器与告警差异。'
                };
            }

            function updateMission(res, an) {
                let mission;
                if (state.missionId === 'three-neutral') mission = buildNeutralMission(res, an);
                else if (state.missionId === 'three-sandbox') mission = buildSandboxMission();
                else mission = buildBalanceMission(res, an);
                mission.list = MISSION_LIST;
                mission.currentId = state.missionId;
                mission.onSelect = selectMission;
                mission.onReset = resetCurrentMission;
                if (mission.status === 'passed' && !state.passed[state.missionId]) {
                    state.passed[state.missionId] = true;
                    ctx.log('任务完成：' + mission.code + ' ' + mission.title + '（100 分）', { code: '3P-PASS', level: 'ok' });
                    ctx.toast('任务完成：' + mission.title, 'ok');
                }
                ctx.setMission(mission);
            }

            function selectMission(id) {
                if (!SCENARIOS[id]) return;
                applyScenario(id);
                delete state.passed[id];
                ctx.log('切换任务：' + (MISSION_TITLES[id] || id), { code: '3P-MISSION', level: 'info' });
                rebuildControls();
                refresh();
            }

            function resetCurrentMission() {
                applyScenario(state.missionId);
                delete state.passed[state.missionId];
                ctx.log('已重置任务：' + (MISSION_TITLES[state.missionId] || state.missionId), { code: 'RESET', level: 'info' });
                rebuildControls();
                refresh();
            }

            // ---------------- Controls (built once per mission; synced in place) ----------------

            function rebuildControls() {
                if (!ui.controlsHost) return;
                H.clear(ui.controlsHost);
                ui.sliders = [];
                ui.phaseInputs = {};
                ui.neutralSeg = null;
                ui.reverseToggle = null;
                ui.mainToggle = null;
                ui.pfSelect = null;
                ui.diagSelect = null;
                ui.confirmBtn = null;
                ui.repairBtn = null;
                ui.repairHint = null;
                ui.diagMsgHost = null;

                const locked = state.missionId === 'three-neutral';

                // Load sliders: range inputs update in place; never rebuild them on input.
                const sliders = PHASE_KEYS.map((key, idx) => {
                    const rf = H.rangeField({
                        label: 'L' + (idx + 1) + ' / ' + PHASE_LABELS[key] + ' 相负载',
                        min: 0,
                        max: 4000,
                        step: 100,
                        value: state.loads[idx],
                        unit: 'W',
                        format: (v) => H.integer(v) + ' W',
                        hint: locked ? '诊断任务中负载已锁定，保持故障特征不变'
                            : (state.phaseLoss[key] ? '该相已设为缺相（开路），取消缺相后恢复可调' : '阻性有功功率，按功率因数换算为 R-L 恒阻抗'),
                        onInput: (v) => {
                            if (locked || state.phaseLoss[key]) return;
                            state.loads[idx] = v;
                            refresh();
                        }
                    });
                    rf.setDisabled(locked || !!state.phaseLoss[key]);
                    ui.sliders.push({ rf: rf, key: key });
                    return rf.el;
                });
                const loadCard = H.card(
                    locked ? '单相负载（任务锁定）' : '单相负载设定',
                    locked ? H.pill('只读', 'default', 'fa-solid fa-lock') : H.pill('0–4000 W / 相', 'accent', 'fa-solid fa-sliders'),
                    h('div', { class: 'elv-three-sliders' }, sliders),
                    locked
                        ? H.kv('功率因数 cosφ', state.pf.toFixed(2) + '（感性）')
                        : null
                );

                if (locked) {
                    // ---- Mission 2: diagnosis + isolation/repair + locked loads ----
                    const diagField = H.selectField({
                        label: '故障类型判断',
                        value: state.diagChoice,
                        options: DIAG_OPTIONS,
                        onChange: (val) => {
                            if (state.diagConfirmed) return;
                            state.diagChoice = val;
                            state.diagError = '';
                            refresh();
                        },
                        hint: '结合三相电压、中性点漂移、相电流与中性线电流判断'
                    });
                    ui.diagSelect = diagField.select;
                    ui.confirmBtn = h('button', {
                        type: 'button', class: 'elv-btn elv-btn-primary elv-btn-block',
                        onclick: confirmDiagnosis
                    }, icon('fa-solid fa-clipboard-check'), '确认诊断');
                    ui.diagMsgHost = h('div', { class: 'elv-three-diag-msg' });
                    const diagCard = H.card('故障诊断', H.pill('步骤 1', state.diagConfirmed ? 'ok' : 'accent'),
                        diagField.el,
                        ui.confirmBtn,
                        ui.diagMsgHost,
                        h('div', { class: 'elv-inline-note' }, '本任务隐藏中性线、缺相与相序控制并锁定负载，故障不可直接修改；请按规程诊断、隔离、修复。')
                    );

                    const mainToggle = H.toggleField({
                        label: '主断路器合闸',
                        checked: !state.mainOpen,
                        onChange: (checked) => setMain(!checked)
                    });
                    ui.mainToggle = mainToggle.input;
                    ui.repairBtn = h('button', {
                        type: 'button', class: 'elv-btn elv-btn-danger elv-btn-block',
                        onclick: repairNeutral
                    }, icon('fa-solid fa-screwdriver-wrench'), '修复中性线');
                    ui.repairHint = h('div', { class: 'elv-three-action-hint' });
                    const safetyCard = H.card('隔离与修复', H.pill('步骤 2–3', state.neutralRepaired ? 'ok' : state.mainOpen ? 'warn' : 'accent'),
                        mainToggle.el,
                        ui.repairBtn,
                        ui.repairHint,
                        h('div', { class: 'elv-inline-note' }, '主断路器分闸后负载侧无电，修复按钮才解锁；修复动作会恢复理想中性线并自动合闸送电。')
                    );

                    ui.controlsHost.appendChild(diagCard);
                    ui.controlsHost.appendChild(safetyCard);
                    ui.controlsHost.appendChild(loadCard);
                    return;
                }

                // ---- Mission 1 / sandbox: full controls ----
                const pfField = H.selectField({
                    label: '功率因数 cosφ',
                    value: state.pf.toFixed(2),
                    options: PF_OPTIONS,
                    onChange: (val) => setPf(val),
                    hint: '感性负载电流滞后电压；用于把每相有功功率换算为 R-L 阻抗'
                });
                ui.pfSelect = pfField.select;

                const neutralSeg = makeSegmented(NEUTRAL_OPTIONS, state.neutral, (val) => setNeutral(val), '中性线状态');
                ui.neutralSeg = neutralSeg;

                const checks = PHASE_KEYS.map((key, idx) => {
                    const input = h('input', {
                        type: 'checkbox',
                        class: 'elv-checkbox',
                        checked: !!state.phaseLoss[key],
                        'aria-label': 'L' + (idx + 1) + ' 相缺相（开路）',
                        onchange: (event) => setPhaseLoss(key, event.target.checked)
                    });
                    ui.phaseInputs[key] = input;
                    return h('label', { class: 'elv-three-check' },
                        input,
                        h('span', { class: 'elv-three-check-dot', 'data-phase': key }),
                        h('span', {}, 'L' + (idx + 1) + ' 缺相')
                    );
                });

                const reverseToggle = H.toggleField({
                    label: '反相序（ACB 逆序）',
                    checked: !!state.reverse,
                    onChange: (checked) => setReverse(checked)
                });
                ui.reverseToggle = reverseToggle.input;

                const mainToggle = H.toggleField({
                    label: '主断路器合闸',
                    checked: !state.mainOpen,
                    onChange: (checked) => setMain(!checked)
                });
                ui.mainToggle = mainToggle.input;

                const runCard = H.card('运行工况', H.pill('实时求解', 'accent', 'fa-solid fa-microchip'),
                    H.field('中性线状态', neutralSeg.el, '完好 = 0Ω；1Ω = 线阻/接触电阻模型；断零 = 中性线开路'),
                    pfField.el,
                    H.field('缺相模拟（断开对应相负载支路）', h('div', { class: 'elv-three-checks' }, checks),
                        '缺相会改变其余两相电压；中性线断开时需特别警惕轻载相过压'),
                    h('div', { class: 'elv-three-switches' }, reverseToggle.el, mainToggle.el),
                    h('div', { class: 'elv-inline-note' }, '反相序开关把 L2/L3 交换后送入求解器并映射回物理相，相序表、相量图与示波器同步显示 ACB 逆序。')
                );

                ui.controlsHost.appendChild(loadCard);
                ui.controlsHost.appendChild(runCard);
            }

            function syncControls() {
                if (ui.mainToggle) ui.mainToggle.checked = !state.mainOpen;
                if (ui.neutralSeg) ui.neutralSeg.setValue(state.neutral);
                if (ui.reverseToggle) ui.reverseToggle.checked = !!state.reverse;
                if (ui.phaseInputs) {
                    PHASE_KEYS.forEach((key) => {
                        if (ui.phaseInputs[key]) ui.phaseInputs[key].checked = !!state.phaseLoss[key];
                    });
                }
                if (ui.pfSelect) ui.pfSelect.value = state.pf.toFixed(2);
                if (ui.sliders && ui.sliders.length) {
                    const locked = state.missionId === 'three-neutral';
                    ui.sliders.forEach((entry) => {
                        entry.rf.setDisabled(locked || !!state.phaseLoss[entry.key]);
                    });
                }
                if (ui.diagSelect) {
                    ui.diagSelect.value = state.diagChoice;
                    ui.diagSelect.disabled = !!state.diagConfirmed;
                }
                if (ui.confirmBtn) ui.confirmBtn.disabled = !!state.diagConfirmed || !state.diagChoice;
                if (ui.repairBtn) ui.repairBtn.disabled = !state.mainOpen || !!state.neutralRepaired;
                if (ui.repairHint) {
                    ui.repairHint.textContent = state.neutralRepaired
                        ? (state.mainOpen ? '中性线已修复；请合闸恢复供电。' : '中性线已修复并恢复供电。')
                        : (state.mainOpen ? '已分闸隔离：可执行修复，修复后自动合闸恢复供电。' : '请先断开主断路器（合闸状态禁止检修中性线）。');
                }
                if (ui.diagMsgHost) {
                    H.clear(ui.diagMsgHost);
                    if (state.diagConfirmed) {
                        ui.diagMsgHost.appendChild(H.callout('ok', '诊断正确：中性线断线。诊断结论已锁定，下一步断开主断路器隔离。'));
                    } else if (state.diagError) {
                        ui.diagMsgHost.appendChild(H.callout('warn', state.diagError));
                    } else {
                        ui.diagMsgHost.appendChild(H.callout('info', '观察三相电压不对称、中性点漂移与中性线电流，选择故障类型后点击“确认诊断”。'));
                    }
                }
            }

            // ---------------- Rendering (dynamic regions only) ----------------

            function renderDiagram(res, an) {
                H.clear(ui.diagramHost);
                const svg = buildDiagramSvg(res, an, state);
                const activateHit = (hit) => {
                    if (!hit) return;
                    const action = hit.getAttribute('data-three-action');
                    const phase = hit.getAttribute('data-phase');
                    const refocus = () => {
                        try {
                            const selector = '[data-three-action="' + action + '"]' + (phase ? '[data-phase="' + phase + '"]' : '');
                            const next = ui.diagramHost ? ui.diagramHost.querySelector(selector) : null;
                            if (next && typeof next.focus === 'function') next.focus({ preventScroll: true });
                        } catch (_) {}
                    };
                    if (action === 'main') {
                        setMain(!state.mainOpen);
                        refocus();
                    } else if (action === 'phase') {
                        if (state.missionId === 'three-neutral') {
                            ctx.toast('断零诊断任务中已锁定缺相设置，请按任务流程诊断并检修', 'warn');
                            return;
                        }
                        setPhaseLoss(phase, !state.phaseLoss[phase]);
                        refocus();
                    } else if (action === 'reverse') {
                        if (state.missionId === 'three-neutral') {
                            ctx.toast('断零诊断任务中已锁定相序设置，请按任务流程诊断并检修', 'warn');
                            return;
                        }
                        setReverse(!state.reverse);
                        refocus();
                    } else if (action === 'neutral') {
                        if (state.missionId === 'three-neutral') {
                            ctx.toast('当前任务中请通过诊断与“修复中性线”流程处理，不能直接切换', 'warn');
                            return;
                        }
                        const order = ['ideal', '1ohm', 'open'];
                        const next = order[(order.indexOf(state.neutral) + 1) % order.length];
                        setNeutral(next);
                        refocus();
                    }
                };
                svg.addEventListener('click', (evt) => {
                    const hit = evt.target && evt.target.closest ? evt.target.closest('[data-three-action]') : null;
                    if (hit) activateHit(hit);
                });
                svg.addEventListener('keydown', (evt) => {
                    if (evt.key !== 'Enter' && evt.key !== ' ') return;
                    const hit = evt.target && evt.target.closest ? evt.target.closest('[data-three-action]') : null;
                    if (!hit) return;
                    evt.preventDefault();
                    activateHit(hit);
                });
                ui.diagramHost.appendChild(svg);
            }

            function renderPhasor(res, an) {
                H.clear(ui.phasorHost);
                ui.phasorHost.appendChild(buildPhasorSvg(res, an, state));
            }

            function renderScope(res, an) {
                H.clear(ui.scopeBody);
                const out = buildScopeSvg(res, an, state);
                ui.scopeBody.appendChild(out.svg);
                ui.scopeMeta.textContent = '2 周期 · 50Hz · 满量程 ±' + out.fullScale + ' V';
                H.clear(ui.scopeFoot);
                PHASE_KEYS.forEach((key, idx) => {
                    const v = [res.Va, res.Vb, res.Vc][idx];
                    ui.scopeFoot.appendChild(h('span', { class: 'elv-scope-legend' },
                        h('span', { class: 'elv-scope-swatch', style: { backgroundColor: SCOPE_COLORS[idx] } }),
                        'L' + (idx + 1) + (state.phaseLoss[key] ? '（缺相）' : '') + ' ' + fixed(v, 1) + ' V'
                    ));
                });
                ui.scopeFoot.appendChild(h('span', { class: 'elv-scope-legend' },
                    res.mainOpen ? '主断路器分闸：水平零线' : (state.reverse ? '相序 ACB' : '相序 ABC')
                ));
            }

            function phaseVerdict(res, key, idx) {
                if (res.mainOpen) return { text: '已隔离', tone: 'default' };
                if (state.phaseLoss[key]) return { text: '缺相', tone: 'danger' };
                if (state.loads[idx] <= 0) return { text: '空载', tone: 'default' };
                const v = [res.Va, res.Vb, res.Vc][idx];
                if (v > 253) return { text: '过压', tone: 'danger' };
                if (v > 242) return { text: '偏高', tone: 'warn' };
                if (v < 198) return { text: '欠压', tone: 'warn' };
                return { text: '正常', tone: 'ok' };
            }

            function neutralVerdict(res, an) {
                if (res.mainOpen) return { text: '已隔离', tone: 'default' };
                if (an.neutralOpen) return an.starDanger ? { text: '断零危险', tone: 'danger' } : { text: '中性线断开', tone: 'warn' };
                if (an.neutralOhm) return an.VnMag > 11 ? { text: '压降偏大', tone: 'warn' } : { text: '1Ω 模型', tone: 'ok' };
                if (an.neutralHigh) return { text: '电流偏高', tone: 'warn' };
                return { text: '正常', tone: 'ok' };
            }

            function statCell(label, value, tone) {
                return h('div', { class: 'elv-three-stat', 'data-tone': tone || 'default' },
                    h('span', {}, label),
                    h('strong', {}, value)
                );
            }

            function renderTable(res, an) {
                const mainOpen = !!res.mainOpen;
                const uTone = mainOpen ? 'default' : (an.unbalance > 10 ? 'danger' : (an.unbalance > 5 ? 'warn' : 'ok'));
                const vnTone = mainOpen ? 'default' : (an.starDanger ? 'danger' : (an.VnMag > 22 ? 'warn' : 'ok'));
                const seqValue = mainOpen ? '无信号' : (state.reverse ? 'ACB 逆序' : 'ABC 正序');
                const seqTone = mainOpen ? 'default' : (state.reverse ? 'warn' : 'ok');
                H.clear(ui.stripHost);
                ui.stripHost.appendChild(h('div', { class: 'elv-three-strip' },
                    statCell('总有功 P', mainOpen ? '0 W' : H.integer(res.P) + ' W', mainOpen ? 'default' : 'accent'),
                    statCell('总无功 Q', mainOpen ? '0 var' : H.integer(res.Q) + ' var'),
                    statCell('总视在 S', mainOpen ? '0 VA' : H.integer(res.S) + ' VA'),
                    statCell('功率因数', mainOpen || res.P <= 0.5 ? '—' : fixed(res.pf, 2)),
                    statCell('电流不平衡度', fixed(an.unbalance, 1) + ' %', uTone),
                    statCell('中性点漂移 |Vn|', fixed(an.VnMag, 1) + ' V', vnTone),
                    statCell('相序表', seqValue, seqTone)
                ));

                const rows = PHASE_KEYS.map((key, idx) => {
                    const lost = !!state.phaseLoss[key];
                    const v = [res.Va, res.Vb, res.Vc][idx];
                    const cur = an.currents[idx];
                    const p = [res.Pa, res.Pb, res.Pc][idx];
                    const q = [res.Qa, res.Qb, res.Qc][idx];
                    const verdict = phaseVerdict(res, key, idx);
                    const trTone = verdict.tone === 'danger' ? 'danger' : (verdict.tone === 'warn' ? 'warn' : 'default');
                    return h('tr', { 'data-tone': trTone },
                        h('td', {}, h('span', { class: 'elv-three-phase-cell' },
                            h('span', { class: 'elv-three-phase-dot elv-three-sw-' + key }),
                            PHASE_NAMES[key]
                        )),
                        h('td', {}, lost ? '缺相（开路）' : H.integer(state.loads[idx]) + ' W'),
                        h('td', {}, mainOpen ? '0.00 A' : fixed(cur, 2) + ' A'),
                        h('td', {}, mainOpen ? '0.0 V' : fixed(v, 1) + ' V'),
                        h('td', {}, mainOpen ? '—' : H.integer(p) + ' W'),
                        h('td', {}, mainOpen ? '—' : H.integer(q) + ' var'),
                        h('td', {}, H.pill(verdict.text, verdict.tone))
                    );
                });
                const nv = neutralVerdict(res, an);
                rows.push(h('tr', { 'data-tone': nv.tone === 'danger' ? 'danger' : (nv.tone === 'warn' ? 'warn' : 'default') },
                    h('td', {}, h('span', { class: 'elv-three-phase-cell' },
                        h('span', { class: 'elv-three-phase-dot elv-three-sw-n' }),
                        '中性线 N'
                    )),
                    h('td', {}, state.neutral === 'open' ? '断零（开路）' : (state.neutral === '1ohm' ? '1 Ω' : '理想 0 Ω')),
                    h('td', {}, fixed(an.InMag, 2) + ' A'),
                    h('td', {}, 'Vn ' + fixed(an.VnMag, 1) + ' V'),
                    h('td', {}, '—'),
                    h('td', {}, '—'),
                    h('td', {}, H.pill(nv.text, nv.tone))
                ));

                H.clear(ui.tableHost);
                ui.tableHost.appendChild(h('table', { class: 'elv-table' },
                    h('thead', {}, h('tr', {},
                        h('th', {}, '相别'), h('th', {}, '设定负载'), h('th', {}, '电流'),
                        h('th', {}, '电压 / 漂移'), h('th', {}, '有功 P'), h('th', {}, '无功 Q'), h('th', {}, '判定')
                    )),
                    h('tbody', {}, rows)
                ));
            }

            function renderWarnings(res, an) {
                H.clear(ui.warningsHost);
                const dangerCount = an.warnings.filter((w) => w.severity === 'danger').length;
                const tone = an.warnings.length ? (dangerCount ? 'danger' : 'warn') : 'ok';
                const text = an.warnings.length ? an.warnings.length + ' 项告警' : '无告警';
                const body = [];
                if (res.error) body.push(H.callout('danger', '求解器异常：' + res.error));
                if (res.mainOpen) body.push(H.callout('info', '主断路器已分闸：负载侧无电，读数归零；合闸后恢复三相计算。'));
                if (an.warnings.length) {
                    body.push(h('div', { class: 'elv-warning-list' },
                        an.warnings.map((w) => H.callout(w.severity === 'danger' ? 'danger' : 'warn', w.text))
                    ));
                } else if (!res.error) {
                    body.push(H.callout('ok', res.mainOpen ? '隔离状态正常，负载侧无电。' : '三相电压、电流不平衡度、中性线电流与相序均在允许范围内。'));
                }
                ui.warningsHost.appendChild(H.card('告警与保护', H.pill(text, tone),
                    ...body,
                    h('div', { class: 'elv-inline-note' }, '正常电压范围 198–242 V（220 V ±10%）；>253 V 判为严重过压；不平衡度 >10%、中性线电流 >16 A 触发告警。')
                ));
            }

            function updateInstruments(res, an) {
                const mainOpen = !!res.mainOpen;
                const vTone = (v, key) => {
                    if (mainOpen) return 'default';
                    if (v > 253) return 'danger';
                    if (v > 242 || v < 198) return 'warn';
                    return state.phaseLoss[key] ? 'warn' : 'ok';
                };
                const vSub = (key) => mainOpen ? '负载侧已隔离'
                    : (state.phaseLoss[key] ? '缺相 · 开路端电压' : '198–242 V 正常 · 额定 220 V');
                const iTone = (key) => mainOpen ? 'default' : (state.phaseLoss[key] ? 'warn' : 'default');
                const iSub = (key) => mainOpen ? '负载侧已隔离'
                    : (state.phaseLoss[key] ? '缺相 / 开路' : '感性滞后 cosφ ' + state.pf.toFixed(2));
                const neutralTone = mainOpen ? 'default'
                    : (an.neutralOpen ? (an.starDanger ? 'danger' : 'warn') : (an.neutralHigh ? 'danger' : 'accent'));
                const neutralSub = mainOpen ? '负载侧已隔离'
                    : (an.neutralOpen ? '中性线断开，无电流通路' : '最大相电流 ' + fixed(an.maxI, 2) + ' A');
                const summaryTone = mainOpen ? 'default' : (an.starDanger ? 'danger' : (an.warnings.length ? 'warn' : 'ok'));
                const summaryText = mainOpen ? '已隔离' : (an.starDanger ? '断零危险' : (an.warnings.length ? '存在告警' : '运行正常'));

                ctx.setInstruments([
                    H.meters([
                        { label: 'A 相电流 Ia', value: fixed(an.Ia, 2), unit: 'A', icon: 'fa-solid fa-bolt', tone: iTone('a'), sub: iSub('a') },
                        { label: 'B 相电流 Ib', value: fixed(an.Ib, 2), unit: 'A', icon: 'fa-solid fa-bolt', tone: iTone('b'), sub: iSub('b') },
                        { label: 'C 相电流 Ic', value: fixed(an.Ic, 2), unit: 'A', icon: 'fa-solid fa-bolt', tone: iTone('c'), sub: iSub('c') },
                        { label: '中性线电流 In', value: fixed(an.InMag, 2), unit: 'A', icon: 'fa-solid fa-plug', tone: neutralTone, sub: neutralSub },
                        { label: 'A 相电压 Ua', value: fixed(res.Va, 1), unit: 'V', icon: 'fa-solid fa-wave-square', tone: vTone(res.Va, 'a'), sub: vSub('a') },
                        { label: 'B 相电压 Ub', value: fixed(res.Vb, 1), unit: 'V', icon: 'fa-solid fa-wave-square', tone: vTone(res.Vb, 'b'), sub: vSub('b') },
                        { label: 'C 相电压 Uc', value: fixed(res.Vc, 1), unit: 'V', icon: 'fa-solid fa-wave-square', tone: vTone(res.Vc, 'c'), sub: vSub('c') },
                        { label: '总有功 P', value: fixed(res.P / 1000, 2), unit: 'kW', icon: 'fa-solid fa-gauge-high', tone: mainOpen ? 'default' : 'accent', sub: H.integer(res.P) + ' W' },
                        { label: '总视在 S', value: fixed(res.S / 1000, 2), unit: 'kVA', icon: 'fa-solid fa-gauge-high', tone: mainOpen ? 'default' : 'default', sub: 'Q ' + H.integer(res.Q) + ' var' },
                        { label: '功率因数 PF', value: mainOpen || res.P <= 0.5 ? '—' : fixed(res.pf, 2), unit: '', icon: 'fa-solid fa-percent', tone: mainOpen ? 'default' : 'ok', sub: '设定 cosφ ' + state.pf.toFixed(2) },
                        { label: '电流不平衡度', value: fixed(an.unbalance, 1), unit: '%', icon: 'fa-solid fa-chart-column', tone: mainOpen ? 'default' : (an.unbalance > 10 ? 'danger' : (an.unbalance > 5 ? 'warn' : 'ok')), sub: '均衡目标 ≤5% · 告警 >10%' },
                        { label: '中性点漂移 Vn', value: fixed(an.VnMag, 1), unit: 'V', icon: 'fa-solid fa-location-dot', tone: mainOpen ? 'default' : (an.starDanger ? 'danger' : (an.VnMag > 22 ? 'warn' : 'ok')), sub: an.neutralOpen ? '中性线断开：星点悬空' : (an.neutralOhm ? '中性线 1Ω 压降' : '理想中性线：Vn = 0') }
                    ]),
                    H.card('运行摘要', H.pill(summaryText, summaryTone),
                        H.kv('相序表', mainOpen ? '无信号' : (state.reverse ? 'ACB 逆序' : 'ABC 正序')),
                        H.kv('主断路器', mainOpen ? '分闸（已隔离）' : '合闸'),
                        H.kv('中性线状态', state.neutral === 'open' ? '断零（开路）' : (state.neutral === '1ohm' ? '1 Ω 阻抗' : '理想 0 Ω')),
                        H.kv('负载设定合计', H.integer(state.loads.reduce((a, b) => a + b, 0)) + ' W'),
                        H.kv('实测总有功', H.integer(res.P) + ' W'),
                        H.kv('告警数量', an.warnings.length + ' 项')
                    )
                ]);
            }

            function updateSeqChip(res) {
                if (!ui.seqChip) return;
                H.clear(ui.seqChip);
                const text = res.mainOpen ? '无信号' : (state.reverse ? 'ACB 逆序' : 'ABC 正序');
                ui.seqChip.setAttribute('data-tone', res.mainOpen ? 'default' : (state.reverse ? 'warn' : 'ok'));
                ui.seqChip.appendChild(icon('fa-solid fa-arrows-rotate'));
                ui.seqChip.appendChild(document.createTextNode('相序表 ' + text));
            }

            function updateBadges(res, an) {
                const neutralText = state.neutral === 'open' ? '中性线断开' : (state.neutral === '1ohm' ? '中性线 1Ω' : '中性线完好');
                const neutralTone = state.neutral === 'open' ? (an.starDanger ? 'danger' : 'warn') : (state.neutral === '1ohm' ? 'warn' : 'ok');
                const badges = [
                    { text: res.mainOpen ? '主断路器分闸' : '主断路器合闸', tone: res.mainOpen ? 'warn' : 'ok', icon: 'fa-solid fa-power-off' },
                    { text: '相序表 ' + (res.mainOpen ? '无信号' : (state.reverse ? 'ACB 逆序' : 'ABC 正序')), tone: res.mainOpen ? 'default' : (state.reverse ? 'warn' : 'ok'), icon: 'fa-solid fa-arrows-rotate' },
                    { text: neutralText, tone: neutralTone, icon: 'fa-solid fa-plug' },
                    { text: '不平衡度 ' + fixed(an.unbalance, 1) + '%', tone: res.mainOpen ? 'default' : (an.unbalance > 10 ? 'danger' : (an.unbalance > 5 ? 'warn' : 'ok')) }
                ];
                if (an.phaseLost.length) {
                    badges.push({ text: '缺相 ' + an.phaseLost.map((k) => PHASE_LABELS[k]).join('/'), tone: 'danger', icon: 'fa-solid fa-triangle-exclamation' });
                }
                ctx.setBadges(badges);
            }

            function updateStatus(res, an) {
                if (res.mainOpen) ctx.setStatus({ text: '已隔离', tone: 'idle' });
                else if (an.starDanger) ctx.setStatus({ text: '断零危险', tone: 'danger' });
                else if (an.phaseLost.length) ctx.setStatus({ text: '缺相', tone: 'warn' });
                else if (an.warnings.length) ctx.setStatus({ text: '警告', tone: 'warn' });
                else ctx.setStatus({ text: '正常', tone: 'safe' });
            }

            function refresh() {
                if (!alive) return;
                const res = computeState(ctx.engine, state);
                if (res.error && state.lastError !== res.error) {
                    state.lastError = res.error;
                    ctx.log('三相求解异常：' + res.error, { code: '3P-ERR', level: 'danger' });
                } else if (!res.error) {
                    state.lastError = null;
                }
                const an = analyze(res, state);
                state.result = res;
                state.analysis = an;
                renderDiagram(res, an);
                renderPhasor(res, an);
                renderScope(res, an);
                renderTable(res, an);
                renderWarnings(res, an);
                updateInstruments(res, an);
                updateSeqChip(res);
                updateBadges(res, an);
                syncControls();
                updateStatus(res, an);
                updateMission(res, an);
            }

            // ---------------- Shell ----------------

            function buildShell() {
                H.clear(root);
                ui.seqChip = h('span', { class: 'elv-three-seq-chip', 'data-tone': 'default' });

                const top = h('div', { class: 'elv-module-top' },
                    h('div', { class: 'elv-toolbar' },
                        H.pill('380V / 220V · 50Hz · 星形 + 中性线', 'accent', 'fa-solid fa-bolt'),
                        H.pill('R-L 恒阻抗负载 · 相量法', 'default', 'fa-solid fa-chart-line'),
                        H.pill('TN-S · PE 保护接地', 'default', 'fa-solid fa-shield-halved')
                    ),
                    h('div', { class: 'elv-inline-note' }, '相量、中性线电流、星点漂移与负载电压由求解器实时计算')
                );

                const diagramCard = H.card('一次系统图 · 星形负载与中性线', ui.seqChip,
                    h('div', { class: 'elv-three-svg-wrap' }, ui.diagramHost = h('div', { class: 'elv-three-svg-host' }))
                );

                ui.stripHost = h('div', {});
                ui.tableHost = h('div', { class: 'elv-table-wrap' });
                const tableCard = H.card('负载明细与计算结果', H.pill('实时计算', 'ok', 'fa-solid fa-rotate'),
                    ui.stripHost,
                    ui.tableHost,
                    h('div', { class: 'elv-inline-note' }, '负载按额定 220V 相电压与设定 cosφ 换算为恒阻抗；总功率、电流不平衡度与中性点漂移均取自当前求解结果。')
                );

                const stage = h('div', { class: 'elv-three-stage' }, diagramCard, tableCard);
                ui.controlsHost = h('div', { class: 'elv-three-controls' });
                ui.warningsHost = h('div', { class: 'elv-three-warnings' });
                const side = h('div', { class: 'elv-three-side' }, ui.controlsHost, ui.warningsHost);
                const grid = h('div', { class: 'elv-three-grid' }, stage, side);

                ui.phasorHost = h('div', { class: 'elv-three-svg-wrap' });
                const phasorLegend = h('div', { class: 'elv-three-legend' },
                    legendItem('elv-three-sw-l1', 'A 相 / L1（棕）'),
                    legendItem('elv-three-sw-l2', 'B 相 / L2（灰蓝）'),
                    legendItem('elv-three-sw-l3', 'C 相 / L3（灰）'),
                    legendItem('elv-three-sw-n', '中性线 N / Vn 漂移')
                );
                const phasorCard = H.card('相量图 · 电压与电流', H.pill('120° 导引', 'default'),
                    ui.phasorHost,
                    phasorLegend,
                    h('div', { class: 'elv-inline-note' }, '左图：源相电压（约 220V）与中性点漂移 Vn；右图：各相电流与中性线电流 In，按最大电流自动缩放；反相序时 B/C 相角互换。')
                );

                ui.scopeMeta = h('span', {});
                ui.scopeBody = h('div', { class: 'elv-three-scope-body' });
                ui.scopeFoot = h('div', { class: 'elv-scope-foot elv-three-scope-foot' });
                const scope = h('div', { class: 'elv-scope elv-three-scope' },
                    h('div', { class: 'elv-scope-head' },
                        h('span', { class: 'elv-scope-title' }, icon('fa-solid fa-wave-square'), 'CH1–CH3 · 相电压波形'),
                        ui.scopeMeta
                    ),
                    ui.scopeBody,
                    ui.scopeFoot
                );
                const scopeCard = H.card('示波器 · 三相相电压', H.pill('2 周期', 'default'), scope);
                const charts = h('div', { class: 'elv-three-charts' }, phasorCard, scopeCard);

                root.appendChild(top);
                root.appendChild(grid);
                root.appendChild(charts);
            }

            // ---------------- Mount ----------------

            ctx.setTitle('三相电 · 相量、断零与负载均衡', '星形负载 + 中性线：实时求解相量、中性线断线、缺相、反相序与负载均衡。');
            ctx.setNotes(NOTES);
            ctx.setStatus({ text: '待机', tone: 'idle' });

            applyScenario('three-balance');
            ctx.experiment(state, { omit: ['result', 'analysis', 'lastError'], validate: x =>
                Object.hasOwn(SCENARIOS, x.missionId) && ['ideal', '1ohm', 'open'].includes(x.neutral) &&
                x.pf > 0 && x.pf <= 1 && x.loads.every(w => Number.isFinite(w) && w >= 0 && w <= 4000) });
            buildShell();
            rebuildControls();
            refresh();
            if (!ctx.restoring) ctx.log('载入任务场景：THREE-01 三相负载均衡', { code: '3P-MISSION', level: 'info' });

            ctx.onEngineReady((status) => {
                ctx.log('物理引擎就绪：' + (status === 'wasm' ? 'Rust WASM' : 'JS 回退'), {
                    code: 'ENGINE', level: status === 'wasm' ? 'ok' : 'warn'
                });
                if (alive && ui.controlsHost) refresh();
            });

            ctx.onCleanup(() => {
                alive = false;
                if (renderTimer) {
                    clearTimeout(renderTimer);
                    renderTimer = null;
                }
            });

            return {
                destroy() {
                    alive = false;
                    if (renderTimer) {
                        clearTimeout(renderTimer);
                        renderTimer = null;
                    }
                }
            };
        }
    });
})();
