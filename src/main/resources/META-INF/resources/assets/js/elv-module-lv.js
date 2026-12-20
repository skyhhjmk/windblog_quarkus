/**
 * ELV Lab — Low-voltage electrician module (低压电工 · 配电箱安全操作与验电).
 *
 * 220 V / 50 Hz single-phase distribution board:
 *   incoming L/N/PE -> main 2P C32 -> RCD 2P 30 mA -> L/N/PE busbars ->
 *   C16 socket (600 W, fault target) / C10 lighting (120 W) / C20 AC (1800 W).
 *
 * Protection, earthing-fault and RCD behaviour come from WindBlogElvCore
 * (breakerBehavior, rcdBehavior, earthingFault). All readings are computed
 * live from local state; nothing is hard-coded.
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

    const V = 220;
    const RCD_RATED_MA = 30;
    const MAIN_RATING = 32;

    const BRANCHES = [
        { key: 'socket', name: '插座', cls: 'C16', ratingA: 16, curve: 'C', loadW: 600, pf: 0.95 },
        { key: 'light', name: '照明', cls: 'C10', ratingA: 10, curve: 'C', loadW: 120, pf: 0.95 },
        { key: 'ac', name: '空调', cls: 'C20', ratingA: 20, curve: 'C', loadW: 1800, pf: 0.85 }
    ];

    const TPS = [
        { id: 'inL', label: '进线 L', short: 'L', phase: 'l', group: 'incoming' },
        { id: 'inN', label: '进线 N', short: 'N', phase: 'n', group: 'incoming' },
        { id: 'inPE', label: '进线 PE', short: 'PE', phase: 'pe', group: 'incoming' },
        { id: 'skL', label: '插座 L', short: 'L', phase: 'l', group: 'socket' },
        { id: 'skN', label: '插座 N', short: 'N', phase: 'n', group: 'socket' },
        { id: 'skPE', label: '插座 PE', short: 'PE', phase: 'pe', group: 'socket' }
    ];
    const TP_MAP = {};
    TPS.forEach((tp) => { TP_MAP[tp.id] = tp; });

    const FAULT_OPTIONS = [
        { value: 'none', label: '无故障（正常）' },
        { value: 'leak30', label: '漏电 30 mA（插座回路）' },
        { value: 'leak120', label: '漏电 120 mA（插座回路）' },
        { value: 'short', label: '短路 ~500 A（插座回路）' },
        { value: 'overload', label: '过载 ~24 A（插座回路）' },
        { value: 'reverse', label: 'L/N 反接（插座）' },
        { value: 'openNeutral', label: '中性线断开 / 断零（插座回路）' },
        { value: 'openPe', label: 'PE 保护线断开（插座）' }
    ];

    const FAULT_LABELS = {
        none: '无故障', leak30: '漏电 30 mA', leak120: '漏电 120 mA', short: '短路 ~500 A',
        overload: '过载 ~24 A', reverse: 'L/N 反接', openNeutral: '中性线断开（断零）', openPe: 'PE 断开'
    };

    const DIAG_OPTIONS = [
        { value: '', label: '请选择故障类型…' },
        { value: 'none', label: '正常' },
        { value: 'leak', label: '漏电（剩余电流动作）' },
        { value: 'reverse', label: 'L-N 反接' },
        { value: 'openNeutral', label: '中性线断开（断零）' },
        { value: 'openPe', label: 'PE 断开' }
    ];

    const DIAG_LABELS = {
        none: '正常', leak: '漏电', reverse: 'L-N 反接', openNeutral: '中性线断开（断零）', openPe: 'PE 断开'
    };

    const EARTH_OPTIONS = [
        { value: 'TN-S', label: 'TN-S（PE 与 N 全程分开）' },
        { value: 'TN-C-S', label: 'TN-C-S（前端 PEN，后端分开）' },
        { value: 'TT', label: 'TT（设备独立接地，依赖 RCD）' }
    ];

    const MISSION_LIST = [
        { id: 'lv-replace', title: 'LV-01 带载更换插座（安全操作闭环）' },
        { id: 'lv-diag', title: 'LV-02 断零故障诊断与隔离' },
        { id: 'lv-sandbox', title: '自由实验（无评分）' }
    ];

    const MISSION_TITLES = {
        'lv-replace': '带载更换插座（安全操作闭环）',
        'lv-diag': '断零故障诊断与隔离',
        'lv-sandbox': '自由实验（无评分）'
    };

    const CLEAR_LABELS = {
        magnetic: '瞬时磁脱扣',
        thermal: '热脱扣',
        rcd: 'RCD 剩余电流动作',
        none: '无保护动作'
    };

    const NOTES = [
        {
            title: 'LOTO 停电作业顺序',
            text: '停电 → 隔离（分断上级电源，必要时分断插座支路）→ 挂牌上锁（LOTO，专人保管钥匙）→ 验电（电压档分别测量相线与中性线、相线与保护线，均接近 0 V）→ 放电与确认 → 作业 → 拆除接地/短接线与工具清点 → 解锁拆牌 → 送电 → 试验（RCD 试验按钮）。任何一步缺失都可能构成安全违规。'
        },
        {
            title: 'RCD 的保护范围',
            text: '30 mA RCD 只对剩余电流（漏电、人身电击）动作，不保护过载与短路。过载由断路器热脱扣（C 曲线约 1.45 In 以上延时动作），短路由电磁脱扣（C 曲线 5–10 In）切除。RCD 每月应按试验按钮确认跳闸；PE 线断开时漏电没有返回路径，RCD 不会动作，外壳反而可能带电。'
        },
        {
            title: '接地系统与 TT',
            text: 'TN-S / TN-C-S 依靠 PE 将故障电流送回电源中性点，形成低阻抗回路，由断路器或 RCD 切除。TT 系统设备独立接地，单相接地故障电流受接地电阻限制（本模型 Ra=20 Ω、Rb=10 Ω，Id 仅约 7.3 A），断路器通常无法瞬时动作，必须依靠 RCD 保护；RCD 未投入时接地故障将持续存在。'
        },
        {
            title: '接触电压限值',
            text: '交流干燥环境安全接触电压限值一般取 50 V，潮湿/狭窄环境取 25 V。即使保护最终能动作，动作前的预期接触电压仍可能短时超过限值，因此应缩短动作时间并优先采用 RCD + 可靠 PE。'
        },
        {
            title: '模型边界',
            text: '本仿真为简化稳态模型：忽略电弧、灼伤与电弧闪光，不模拟线路阻抗压降、谐波、电容泄漏和断路器真实热记忆；接地故障分析采用教材常用集中参数（Zs = 电源阻抗 + 回路阻抗）。实际作业与设计必须依据现行 GB/T、IEC 标准及现场检测结果，并由持证人员执行。'
        }
    ];

    const SVG_W = 940;
    const SVG_H = 560;
    const BRANCH_X = [500, 650, 800];

    function tpLabel(id) {
        return TP_MAP[id] ? TP_MAP[id].label : '—';
    }

    function pairKey(a, b) {
        return [a, b].sort().join('|');
    }

    function tripInfoForFault(fault) {
        if (fault === 'short') return Core.breakerBehavior(500, BRANCHES[0].ratingA, BRANCHES[0].curve);
        if (fault === 'overload') return Core.breakerBehavior(24, BRANCHES[0].ratingA, BRANCHES[0].curve);
        return null;
    }

    // ---------------------------------------------------------------------
    // Electrical model (pure, derived from local state + Core)
    // ---------------------------------------------------------------------

    function computeCircuit(state) {
        const fault = state.fault;
        const upstreamLive = !!state.mainClosed && !!state.rcdClosed;
        const branchClosed = state.branchClosed.slice();
        const branchTripped = state.branchTripped.slice();
        const branchLive = BRANCHES.map((b, i) => upstreamLive && branchClosed[i] && !branchTripped[i]);

        const currents = [0, 0, 0];
        if (branchLive[0]) {
            if (fault === 'short') currents[0] = 500;
            else if (fault === 'overload') currents[0] = 24;
            else if (fault === 'openNeutral') currents[0] = 0;
            else if (state.loads[0]) currents[0] = BRANCHES[0].loadW / (V * BRANCHES[0].pf);
        }
        for (let i = 1; i < BRANCHES.length; i += 1) {
            if (branchLive[i] && state.loads[i]) currents[i] = BRANCHES[i].loadW / (V * BRANCHES[i].pf);
        }
        const totalCurrentA = currents[0] + currents[1] + currents[2];

        let residualMa = 0;
        let residualNote = '正常';
        if (fault === 'leak30' || fault === 'leak120') {
            const target = fault === 'leak30' ? 30 : 120;
            if (state.mainClosed && (state.rcdClosed || state.rcdTripped) && branchClosed[0] && !branchTripped[0]) {
                residualMa = target;
                residualNote = state.rcdTripped ? 'RCD 已动作切除' : 'RCD 监测中';
            } else if (branchTripped[0]) {
                residualNote = '支路已脱扣';
            } else {
                residualNote = '回路已隔离';
            }
        } else if (fault === 'openPe') {
            residualNote = 'PE 断开 · 无返回路径';
        }

        const volts = { inL: V, inN: 0, inPE: 0, skL: 0, skN: 0, skPE: 0 };
        if (branchLive[0]) {
            if (fault === 'reverse') {
                volts.skL = 0; volts.skN = V; volts.skPE = 0;
            } else if (fault === 'openNeutral') {
                volts.skL = V; volts.skN = V; volts.skPE = 0;
            } else if (fault === 'openPe') {
                volts.skL = V; volts.skN = 0; volts.skPE = V;
            } else {
                volts.skL = V; volts.skN = 0; volts.skPE = 0;
            }
        }

        const earth = Core.earthingFault({
            system: state.earthing, u0: V, supplyZs: 0.25, r1r2: 0.8, rPe: 0.4,
            ra: 20, rb: 10, breakerA: BRANCHES[0].ratingA, curve: BRANCHES[0].curve,
            rcdMa: RCD_RATED_MA, hasRcd: !!state.rcdClosed
        });

        const live0 = branchLive[0];
        let hazard = { active: false, tone: 'ok', text: '回路状态正常', short: '回路正常' };
        if (live0 && fault === 'openPe') {
            hazard = {
                active: true, tone: 'danger', short: 'PE 断线 · 外壳带电',
                text: 'PE 保护线断开：插座 PE 端子（设备外壳）对地约 ' + fixed(volts.skPE, 0) + ' V，漏电没有返回路径，RCD 不会动作'
            };
        } else if (live0 && fault === 'reverse') {
            hazard = {
                active: true, tone: 'danger', short: 'L/N 反接 · N 端带电',
                text: '插座 L/N 反接：L 端子对地 ' + fixed(volts.skL, 0) + ' V，N 端子对地 ' + fixed(volts.skN, 0) + ' V，单极开关与保护逻辑失效'
            };
        } else if (live0 && fault === 'openNeutral') {
            hazard = {
                active: true, tone: 'danger', short: '断零 · N 端悬空带电',
                text: '中性线断开（断零）：插座 N 端子经负载被拉高至约 ' + fixed(volts.skN, 0) + ' V，L-N 测量接近 0 V，属于断零虚电'
            };
        } else if (fault === 'leak30' || fault === 'leak120') {
            if (state.rcdTripped) {
                hazard = {
                    active: true, tone: 'warn', short: 'RCD 已动作 · 漏电切除',
                    text: 'RCD 已检测到 ' + fixed(residualMa, 0) + ' mA 剩余电流并跳闸切除下游回路'
                };
            } else if (live0 && earth.persistentHazard) {
                hazard = {
                    active: true, tone: 'danger', short: '漏电保护拒动',
                    text: '回路存在 ' + fixed(residualMa, 0) + ' mA 剩余电流，但当前接地形式（' + earth.system + '）下保护拒动：预期接触电压 '
                        + fixed(earth.touchVoltageV, 1) + ' V 超过 ' + fixed(earth.touchLimitV, 0) + ' V 限值'
                };
            }
        } else if (branchTripped[0] && (fault === 'short' || fault === 'overload')) {
            const ti = tripInfoForFault(fault);
            hazard = {
                active: true, tone: 'warn', short: 'C16 已脱扣',
                text: '插座支路 C16 已' + (ti && ti.state === 'magnetic' ? '电磁脱扣（约 0.02 s）' : '热脱扣（约 ' + fixed(ti ? ti.tripSeconds : 0, 1) + ' s）') + '切除故障'
            };
        }

        const earthFaultActive = live0 && (fault === 'leak30' || fault === 'leak120' || fault === 'openPe');
        let touch;
        if (live0 && fault === 'openPe') {
            touch = { value: volts.skPE, tone: 'danger', sub: 'PE 断开 · 设备外壳带电' };
        } else {
            const limit = fixed(earth.touchLimitV, 0);
            touch = {
                value: earth.touchVoltageV,
                tone: earthFaultActive ? (earth.persistentHazard ? 'danger' : (earth.touchAboveSafe ? 'warn' : 'ok')) : 'default',
                sub: earthFaultActive
                    ? (earth.persistentHazard ? '保护不动作 · 超过 ' + limit + ' V 限值'
                        : (earth.touchAboveSafe ? '保护动作前超过 ' + limit + ' V 限值' : '低于 ' + limit + ' V 限值'))
                    : '假设 L-PE 金属性故障时预期 · 限值 ' + limit + ' V'
            };
        }

        return {
            upstreamLive, branchLive, currents, totalCurrentA, residualMa, residualNote,
            volts, earth, hazard, touch,
            socketVoltage: Math.abs(volts.skL - volts.skN),
            socketLpe: Math.abs(volts.skL - volts.skPE)
        };
    }

    Lab.registerModule({
        id: 'lv',
        name: '低压电工 · 配电箱安全操作与验电',
        shortName: '低压电工',
        subtitle: '配电箱 · LOTO · 验电',
        icon: 'fa-solid fa-shield-halved',
        tagline: '在 220V 单相配电箱上完成断电、验电、挂牌上锁、插座更换与 RCD 试验，并观察漏电、短路、过载、反接与断零故障。',
        notes: NOTES,

        mount: function (host, ctx) {
            const state = {
                missionId: 'lv-replace',
                mainClosed: true,
                rcdClosed: true,
                rcdTripped: false,
                branchClosed: [true, true, true],
                branchTripped: [false, false, false],
                loads: [true, true, true],
                fault: 'none',
                earthing: 'TN-S',
                loto: false,
                socketReplaced: false,
                rcdTestObserved: false,
                probes: { a: null, b: null },
                meterMode: 'acv',
                lastReading: null,
                socketReadings: { ln: null, lpe: null },
                measuredHistory: { ln: false, lpe: false },
                diagEnergized: { ln: null, lpe: null },
                verifyDone: false,
                violations: 0,
                violated: false,
                diagChoice: '',
                diagnosed: false,
                diagError: '',
                diagMsg: '',
                flags: {
                    branchOpened: false,
                    lotoApplied: false,
                    restoredOnce: false,
                    rcdTestAfterRestore: false,
                    rcdResetDone: false
                },
                passed: {}
            };

            const root = h('div', { class: 'elv-module elv-lv-root' });
            host.appendChild(root);
            let alive = true;
            let renderTimer = null;
            const ui = {};

            function scheduleRefresh() {
                if (!alive || renderTimer) return;
                renderTimer = setTimeout(() => {
                    renderTimer = null;
                    if (alive) refresh();
                }, 0);
            }

            function clearSocketReadings() {
                state.socketReadings.ln = null;
                state.socketReadings.lpe = null;
                state.lastReading = null;
            }

            function circuitChanged() {
                clearSocketReadings();
                // Re-energizing or changing the circuit invalidates a dead-check that has
                // not yet been used for the socket replacement; after the work item is
                // done the verified-dead record stays as part of the mission history.
                if (!state.socketReplaced) state.verifyDone = false;
            }

            // ---------------- Protection evaluation ----------------

            function evaluateProtection() {
                let guard = 0;
                let changed = true;
                while (changed && guard < 8) {
                    changed = false;
                    guard += 1;
                    // Leakage on the socket branch trips the upstream RCD (unless PE is open).
                    if (state.mainClosed && state.rcdClosed && state.branchClosed[0] && !state.branchTripped[0]
                        && (state.fault === 'leak30' || state.fault === 'leak120')) {
                        const residual = state.fault === 'leak30' ? 30 : 120;
                        const rcd = Core.rcdBehavior(residual, RCD_RATED_MA);
                        if (rcd.tripped) {
                            state.rcdClosed = false;
                            state.rcdTripped = true;
                            changed = true;
                            ctx.log('漏电故障：插座回路剩余电流 ' + fixed(residual, 0) + ' mA ≥ ' + RCD_RATED_MA
                                + ' mA，RCD 动作跳闸（约 ' + fixed(rcd.tripTimeS, 2) + ' s），下游全部断电', {
                                code: 'LV-RCD', level: 'danger'
                            });
                        }
                    }
                    // Short-circuit / overload on the socket branch trips C16.
                    if (state.mainClosed && state.rcdClosed && state.branchClosed[0] && !state.branchTripped[0]
                        && (state.fault === 'short' || state.fault === 'overload')) {
                        const info = tripInfoForFault(state.fault);
                        if (info && (info.state === 'magnetic' || info.state === 'overload')) {
                            state.branchClosed[0] = false;
                            state.branchTripped[0] = true;
                            changed = true;
                            if (info.state === 'magnetic') {
                                ctx.log('插座回路短路：故障电流约 ' + fixed(info.currentA, 0) + ' A（' + fixed(info.ratio, 1)
                                    + '×In），C16 电磁瞬时脱扣（约 ' + fixed(info.tripSeconds, 2) + ' s）；RCD 不响应 L-N 短路', {
                                    code: 'LV-MCB', level: 'danger'
                                });
                            } else {
                                ctx.log('插座回路过载：监测电流约 ' + fixed(info.currentA, 0) + ' A（' + fixed(info.ratio, 2)
                                    + '×In），C16 热脱扣（模型估算约 ' + fixed(info.tripSeconds, 0) + ' s）；RCD 不保护过载', {
                                    code: 'LV-MCB', level: 'warn'
                                });
                            }
                        }
                    }
                }
            }

            // ---------------- User actions ----------------

            function toggleMain() {
                if (state.mainClosed) {
                    state.mainClosed = false;
                    circuitChanged();
                    ctx.log('主断路器 2P C32 分闸：负载侧停电隔离', { code: 'LV-MAIN', level: 'info' });
                    refresh();
                    return;
                }
                if (state.loto) {
                    ctx.log('LOTO 挂牌上锁期间禁止合闸主断路器：请先按流程解锁拆牌', { code: 'LV-LOTO', level: 'warn' });
                    ctx.toast('已挂牌上锁，禁止合闸：请先拆除 LOTO', 'warn');
                    refresh();
                    return;
                }
                state.mainClosed = true;
                circuitChanged();
                ctx.log('主断路器 2P C32 合闸送电', { code: 'LV-MAIN', level: state.rcdTripped ? 'warn' : 'ok' });
                if (state.socketReplaced && !state.loto) state.flags.restoredOnce = true;
                evaluateProtection();
                refresh();
            }

            function toggleRcd() {
                if (state.rcdTripped) {
                    state.rcdTripped = false;
                    state.rcdClosed = true;
                    ctx.log('RCD 复位合闸（30 mA 剩余电流保护投入）', { code: 'LV-RCD', level: 'info' });
                    evaluateProtection();
                    if (state.rcdClosed && !state.rcdTripped && state.mainClosed && state.rcdTestObserved
                        && state.flags.rcdTestAfterRestore) {
                        state.flags.rcdResetDone = true;
                    }
                    refresh();
                    return;
                }
                state.rcdClosed = !state.rcdClosed;
                circuitChanged();
                ctx.log(state.rcdClosed ? 'RCD 合闸投入' : 'RCD 手动分闸：下游全部断电', {
                    code: 'LV-RCD', level: state.rcdClosed ? 'info' : 'warn'
                });
                evaluateProtection();
                refresh();
            }

            function toggleBranch(idx) {
                const b = BRANCHES[idx];
                if (state.branchTripped[idx]) {
                    state.branchTripped[idx] = false;
                    state.branchClosed[idx] = true;
                    ctx.log(b.cls + ' ' + b.name + '支路复位合闸', { code: 'LV-BR', level: 'info' });
                    evaluateProtection();
                    refresh();
                    return;
                }
                state.branchClosed[idx] = !state.branchClosed[idx];
                if (idx === 0 && !state.branchClosed[0]) state.flags.branchOpened = true;
                circuitChanged();
                ctx.log(b.cls + ' ' + b.name + '支路' + (state.branchClosed[idx] ? '合闸' : '分闸'), {
                    code: 'LV-BR', level: state.branchClosed[idx] ? 'info' : 'ok'
                });
                evaluateProtection();
                refresh();
            }

            function pressRcdTest() {
                if (!state.mainClosed || !state.rcdClosed) {
                    ctx.log('RCD 试验按钮无效：需主断路器与 RCD 均处于合闸通电状态（跳闸后请先复位）', {
                        code: 'LV-TEST', level: 'warn'
                    });
                    ctx.toast('RCD 试验需在通电且 RCD 合闸时进行', 'warn');
                    refresh();
                    return;
                }
                const rcd = Core.rcdBehavior(RCD_RATED_MA, RCD_RATED_MA);
                state.rcdTestObserved = true;
                state.flags.rcdTestAfterRestore = state.flags.restoredOnce || state.missionId !== 'lv-replace';
                state.rcdClosed = false;
                state.rcdTripped = true;
                state.flags.rcdResetDone = false;
                circuitChanged();
                ctx.log('按下 RCD 试验按钮：注入 30 mA 试验剩余电流，RCD 应动作跳闸（模型 ' + fixed(rcd.tripTimeS, 2) + ' s）', {
                    code: 'LV-TEST', level: 'ok'
                });
                ctx.toast('RCD 试验动作：已跳闸切断下游电源', 'ok');
                evaluateProtection();
                refresh();
            }

            function setLoad(idx, checked) {
                state.loads[idx] = !!checked;
                circuitChanged();
                const b = BRANCHES[idx];
                ctx.log(b.name + '负载开关' + (checked ? '合上（' + b.loadW + ' W）' : '断开'), { code: 'LV-LOAD', level: 'info' });
                scheduleRefresh();
            }

            function toggleLoto() {
                if (!state.loto) {
                    if (state.mainClosed) {
                        ctx.log('LOTO 拒绝：必须先断开主断路器，确认负载侧无电后才能挂牌上锁', { code: 'LV-LOTO', level: 'warn' });
                        ctx.toast('请先断开主断路器，再挂牌上锁', 'warn');
                        refresh();
                        return;
                    }
                    state.loto = true;
                    state.flags.lotoApplied = true;
                    ctx.log('已挂牌上锁（LOTO）：主断路器被锁定在分闸位置，禁止合闸', { code: 'LV-LOTO', level: 'ok' });
                    ctx.toast('已挂牌上锁（LOTO）', 'ok');
                    refresh();
                    return;
                }
                state.loto = false;
                ctx.log('已拆除 LOTO 警示牌与锁具', { code: 'LV-LOTO', level: 'info' });
                refresh();
            }

            function registerViolation(reason, detail) {
                state.violations += 1;
                ctx.log('安全违规：' + reason + (detail ? '（' + detail + '）' : ''), { code: 'LV-VIOLATION', level: 'danger' });
                ctx.toast('安全违规：' + reason, 'danger');
                if (state.missionId !== 'lv-sandbox') {
                    state.violated = true;
                    delete state.passed[state.missionId];
                }
            }

            function replaceSocket() {
                if (state.socketReplaced) {
                    ctx.log('插座已更换完成，无需重复操作', { code: 'LV-WORK', level: 'info' });
                    refresh();
                    return;
                }
                const reads = state.socketReadings;
                const dead = reads.ln != null && reads.lpe != null && reads.ln < 1 && reads.lpe < 1;
                const safe = !state.mainClosed && state.loto && !state.branchClosed[0] && !state.branchTripped[0] && dead;
                if (!safe) {
                    const missing = [];
                    if (state.mainClosed) missing.push('上级电源未断开');
                    if (!state.loto) missing.push('未挂牌上锁');
                    if (state.branchClosed[0] || state.branchTripped[0]) missing.push('插座支路未处于分闸状态');
                    if (!dead) missing.push('未完成插座 L-N 与 L-PE 验电且读数 <1 V');
                    registerViolation('未满足断电、LOTO 与验电条件即更换插座', missing.join('；'));
                    refresh();
                    return;
                }
                state.socketReplaced = true;
                ctx.log('插座更换完成（已确认隔离、LOTO 与 L-N / L-PE 验电均 <1 V）', { code: 'LV-WORK', level: 'ok' });
                ctx.toast('插座已更换，可按流程解锁送电', 'ok');
                refresh();
            }

            // ---------------- Meter / test points ----------------

            function voltageAt(id) {
                const c = computeCircuit(state);
                return c.volts[id] != null ? c.volts[id] : 0;
            }

            function checkVerifyDone() {
                const r = state.socketReadings;
                if (!state.mainClosed && r.ln != null && r.lpe != null && r.ln < 1 && r.lpe < 1) {
                    state.verifyDone = true;
                }
            }

            function finishMeasurement() {
                const a = state.probes.a;
                const b = state.probes.b;
                const va = voltageAt(a);
                const vb = voltageAt(b);
                const value = Math.abs(va - vb);
                state.lastReading = { a, b, value };
                const key = pairKey(a, b);
                if (key === 'skL|skN') {
                    state.socketReadings.ln = value;
                    state.measuredHistory.ln = true;
                    if (state.mainClosed) state.diagEnergized.ln = value;
                } else if (key === 'skL|skPE') {
                    state.socketReadings.lpe = value;
                    state.measuredHistory.lpe = true;
                    if (state.mainClosed) state.diagEnergized.lpe = value;
                }
                checkVerifyDone();
                ctx.log('电压档测量：表笔 A=' + tpLabel(a) + '，表笔 B=' + tpLabel(b) + ' → '
                    + fixed(value, 1) + ' V（' + tpLabel(a) + ' ' + fixed(va, 1) + ' V / ' + tpLabel(b) + ' ' + fixed(vb, 1) + ' V）', {
                    code: 'LV-MEAS', level: value < 1 ? 'ok' : 'info'
                });
                refresh();
            }

            function selectTestPoint(id) {
                if (!TP_MAP[id]) return;
                const p = state.probes;
                if (p.a == null) {
                    p.a = id;
                    p.b = null;
                    state.lastReading = null;
                    ctx.log('表笔 A 接入 ' + tpLabel(id), { code: 'LV-PROBE', level: 'info' });
                    refresh();
                    return;
                }
                if (p.b == null) {
                    if (id === p.a) {
                        p.a = null;
                        p.b = null;
                        ctx.log('取消表笔 A（' + tpLabel(id) + '）', { code: 'LV-PROBE', level: 'info' });
                        refresh();
                        return;
                    }
                    p.b = id;
                    finishMeasurement();
                    return;
                }
                p.a = id;
                p.b = null;
                state.lastReading = null;
                ctx.log('开始新测量：表笔 A 改接 ' + tpLabel(id), { code: 'LV-PROBE', level: 'info' });
                refresh();
            }

            function clearProbes() {
                state.probes.a = null;
                state.probes.b = null;
                state.lastReading = null;
                ctx.log('清除表笔', { code: 'LV-PROBE', level: 'info' });
                refresh();
            }

            // ---------------- Mission helpers ----------------

            function isFaultHidden() {
                return state.missionId !== 'lv-sandbox';
            }

            function applyScenario(id) {
                const key = MISSION_TITLES[id] ? id : 'lv-replace';
                state.missionId = key;
                state.mainClosed = true;
                state.rcdClosed = true;
                state.rcdTripped = false;
                state.branchClosed = [true, true, true];
                state.branchTripped = [false, false, false];
                state.loads = [true, true, true];
                state.fault = 'none';
                state.earthing = 'TN-S';
                state.loto = false;
                state.socketReplaced = false;
                state.rcdTestObserved = false;
                state.probes = { a: null, b: null };
                state.meterMode = 'acv';
                state.lastReading = null;
                state.socketReadings = { ln: null, lpe: null };
                state.measuredHistory = { ln: false, lpe: false };
                state.diagEnergized = { ln: null, lpe: null };
                state.verifyDone = false;
                state.violations = 0;
                state.violated = false;
                state.diagChoice = '';
                state.diagnosed = false;
                state.diagError = '';
                state.diagMsg = '';
                state.flags = {
                    branchOpened: false, lotoApplied: false, restoredOnce: false,
                    rcdTestAfterRestore: false, rcdResetDone: false
                };
                if (key === 'lv-diag') {
                    // Fault is present but hidden from the controls; learner must diagnose it.
                    state.fault = 'openNeutral';
                    state.mainClosed = true;
                    state.rcdClosed = true;
                    state.branchClosed = [true, true, true];
                    state.loads = [true, true, true];
                }
            }

            function selectMission(id) {
                if (!MISSION_TITLES[id]) return;
                applyScenario(id);
                delete state.passed[id];
                ctx.log('切换任务：' + MISSION_LIST.filter((m) => m.id === id).map((m) => m.title).join(''), { code: 'LV-MISSION', level: 'info' });
                rebuildControls();
                refresh();
            }

            function resetCurrentMission() {
                applyScenario(state.missionId);
                delete state.passed[state.missionId];
                ctx.log('已重置任务：' + MISSION_TITLES[state.missionId], { code: 'RESET', level: 'info' });
                rebuildControls();
                refresh();
            }

            function confirmDiagnosis() {
                if (state.missionId !== 'lv-diag' || state.diagnosed) return;
                const choice = state.diagChoice;
                if (!choice) {
                    ctx.log('请先选择故障类型再确认诊断', { code: 'LV-DIAG', level: 'warn' });
                    ctx.toast('请先选择故障类型', 'warn');
                    refresh();
                    return;
                }
                if (choice === 'openNeutral') {
                    const ev = state.diagEnergized;
                    const lnOk = ev.ln != null && ev.ln < 1;
                    const lpeOk = ev.lpe != null && ev.lpe >= 198 && ev.lpe <= 242;
                    if (!lnOk || !lpeOk) {
                        let hint;
                        if (ev.ln == null || ev.lpe == null) {
                            hint = '确认断零前需先在主断路器合闸、回路带电时测量插座 L-N 与 L-PE 两组电压：断零应表现为 L-N ≈ 0 V 且 L-PE ≈ 220 V（N-PE ≈ 220 V）。';
                        } else if (!lnOk) {
                            hint = '实测插座 L-N 为 ' + fixed(ev.ln, 1) + ' V，与断零（L-N ≈ 0 V）不符，请复核测量点与表笔。';
                        } else {
                            hint = '实测插座 L-PE 为 ' + fixed(ev.lpe, 1) + ' V，与断零时应有的约 220 V 不符；停电后测量为 0 V 不能作为断零依据。';
                        }
                        state.diagError = hint;
                        state.diagMsg = hint;
                        ctx.log('诊断证据不足：' + hint, { code: 'LV-DIAG', level: 'warn' });
                        ctx.toast('请先在带电台测量并核对 L-N 与 L-PE 读数', 'warn');
                        refresh();
                        return;
                    }
                    state.diagnosed = true;
                    state.diagError = '';
                    const lnTxt = fixed(ev.ln, 1) + ' V';
                    const lpeTxt = fixed(ev.lpe, 1) + ' V';
                    state.diagMsg = '诊断正确：中性线断开（断零）。实测插座 L-N ≈ ' + lnTxt + '、L-PE ≈ ' + lpeTxt + '，N 端子经负载被拉高。';
                    ctx.log('诊断正确：中性线断开（断零）— 实测插座 L-N ' + lnTxt + '、L-PE ' + lpeTxt + '，属于断零虚电', { code: 'LV-DIAG', level: 'ok' });
                    ctx.toast('诊断正确：中性线断开（断零）', 'ok');
                } else {
                    let hint;
                    if (choice === 'none') {
                        hint = '插座 L-N 接近 0 V，不能维持 220 V 负载供电，不属于正常状态；请复核 L-N 与 L-PE 读数。';
                    } else if (choice === 'leak') {
                        hint = '漏电故障应触发 30 mA RCD 跳闸并切断下游电源；当前 RCD 仍合闸，没有漏电动作特征。';
                    } else if (choice === 'reverse') {
                        hint = 'L-N 反接时 L-N 仍约 220 V，而 L-PE 接近 0 V、N-PE 约 220 V；请对比 L-PE 与 L-N 的读数。';
                    } else if (choice === 'openPe') {
                        hint = 'PE 断开时 L-N 应仍约 220 V，且外壳可能带电而 RCD 不动作；当前 L-N 接近 0 V，不符合。';
                    } else {
                        hint = '请结合插座 L-N 与 L-PE 的电压读数重新判断。';
                    }
                    state.diagError = hint;
                    state.diagMsg = hint;
                    ctx.log('诊断错误（' + (DIAG_LABELS[choice] || choice) + '）：' + hint, { code: 'LV-DIAG', level: 'warn' });
                    ctx.toast('诊断不正确，请结合读数重新判断', 'warn');
                }
                refresh();
            }

            // ---------------- Mission builders ----------------

            function baseMission(code, title, objective, steps, hints) {
                return {
                    code, title, objective, steps, hints,
                    list: MISSION_LIST,
                    currentId: state.missionId,
                    onSelect: selectMission,
                    onReset: resetCurrentMission
                };
            }

            function buildReplaceMission() {
                const f = state.flags;
                const done = [
                    !!f.branchOpened || !state.branchClosed[0] || state.branchTripped[0],
                    !!f.lotoApplied,
                    !!state.verifyDone,
                    !!state.socketReplaced,
                    !!f.restoredOnce,
                    !!state.rcdTestObserved && !!f.rcdTestAfterRestore,
                    !!f.rcdResetDone && state.mainClosed && state.rcdClosed && !state.rcdTripped
                        && state.loads[0] && state.loads[1] && state.loads[2]
                ];
                const readsText = 'L-N ' + (state.socketReadings.ln != null ? fixed(state.socketReadings.ln, 1) + ' V' : '未测')
                    + '，L-PE ' + (state.socketReadings.lpe != null ? fixed(state.socketReadings.lpe, 1) + ' V' : '未测');
                const details = [
                    done[0] ? '插座支路 C16 已分闸' : '合上/分闸控制：先断开插座支路 C16',
                    done[1] ? '主断路器已断开并完成挂牌上锁' : (state.mainClosed ? '主断路器仍合闸：先分闸再挂牌上锁' : '主断路器已分闸，请完成 LOTO 挂牌上锁'),
                    done[2] ? (state.socketReadings.ln != null && state.socketReadings.lpe != null
                        ? '插座验电合格：' + readsText + '（均 <1 V）'
                        : '已完成隔离后插座验电（工作状态变化后读数已刷新）')
                        : '断开主断路器并上锁后，用电压档分别测量插座 L-N 与 L-PE，读数均需 <1 V',
                    done[3] ? '插座已更换（隔离、LOTO 与验电条件均满足）' : '满足隔离、LOTO 与验电条件后点击“更换插座”；未验电即作业将判违规',
                    done[4] ? '已拆除 LOTO，主断路器恢复送电' : (state.loto ? '拆除 LOTO 后合上主断路器恢复送电' : '确认作业完成，拆除 LOTO 并合闸送电'),
                    done[5] ? 'RCD 试验按钮已动作并跳闸（30 mA）' : '恢复送电后按下 RCD 试验按钮，确认 RCD 跳闸',
                    done[6] ? 'RCD 已复位，三路负载恢复供电' : '复位 RCD，并确保三路负载开关均在合位'
                ];
                const labels = [
                    '断开插座支路断路器',
                    '断开上级电源并挂牌上锁',
                    '验电：插座 L-N 与 L-PE 均接近 0V',
                    '更换插座（未验电作业违规）',
                    '拆除 LOTO 并恢复送电',
                    '按下 RCD 试验按钮确认跳闸',
                    '复位 RCD 并恢复负载供电'
                ];
                let allPrev = true;
                const steps = labels.map((label, i) => {
                    const step = { label, done: done[i], active: !done[i] && allPrev, detail: details[i] };
                    if (!done[i]) allPrev = false;
                    return step;
                });
                const passed = !state.violated && done.every(Boolean);
                const failed = !!state.violated;
                const m = baseMission(
                    'LV-01', '带载更换插座（安全操作闭环）',
                    '按“断开插座支路 → 断开上级电源并挂牌上锁 → 验电 → 更换插座 → 拆除 LOTO 恢复送电 → RCD 试验 → 复位 RCD 恢复负载”完成闭环；任何安全违规直接判未通过。',
                    steps,
                    [
                        '先分断插座支路 C16，再断开主断路器；主断路器分闸后才允许挂牌上锁（LOTO）。',
                        '上锁后主断路器拒绝合闸；必须按流程先拆除 LOTO 再送电。',
                        '验电必须使用电压档，分别测量插座 L-N 与插座 L-PE，两个读数均 <1 V 才算无电；测量前请确保已完成隔离与 LOTO。',
                        '未满足“主断路器分闸 + LOTO + 插座支路分闸 + L-N / L-PE 均 <1 V”就点击“更换插座”，会直接记安全违规，任务判 0 分，需重置后重试。',
                        '恢复送电后按 RCD 试验按钮（注入 30 mA），确认跳闸后复位 RCD，并保持三路负载开关合位恢复供电。'
                    ]
                );
                m.status = failed ? 'failed' : (passed || state.passed['lv-replace'] ? 'passed' : 'active');
                m.score = failed ? 0 : (m.status === 'passed' ? 100 : null);
                m.summary = failed
                    ? '存在安全违规（如未验电或未隔离即作业），任务判 0 分：请重置任务，按步骤重新完成断电、LOTO、验电、更换与复电。'
                    : (m.status === 'passed'
                        ? '安全操作闭环完成：断电隔离、挂牌上锁、验电、更换、复电与 RCD 试验均符合要求。'
                        : '按步骤完成安全操作闭环：带电作业或未验电更换将直接判 0 分。');
                return m;
            }

            function buildDiagMission() {
                const mh = state.measuredHistory;
                const measuredBoth = mh.ln && mh.lpe;
                const done = [
                    measuredBoth,
                    !!state.diagnosed,
                    !!state.diagnosed && !state.mainClosed
                ];
                const labels = [
                    '用电压档测量插座端子电压（至少 L-N 与 L-PE 两次）',
                    '选择故障类型并确认诊断',
                    '断开上级电源隔离'
                ];
                let readsInfo = '插座 L-N ' + (mh.ln ? '已测' : '未测') + ' · 插座 L-PE ' + (mh.lpe ? '已测' : '未测');
                if (mh.ln && state.lastReading == null && state.socketReadings.ln != null) {
                    readsInfo += '（当前 L-N ' + fixed(state.socketReadings.ln, 1) + ' V）';
                }
                const ev = state.diagEnergized;
                const details = [
                    done[0] ? '已完成插座 L-N 与 L-PE 两次电压测量：' + readsInfo
                        : '依次点击两个测试点（第一次为表笔 A，第二次为表笔 B）；至少完成插座 L-N 与插座 L-PE 两组测量',
                    done[1] ? '已确认故障类型：中性线断开（断零）· 带电实测 L-N ' + (ev.ln != null ? fixed(ev.ln, 1) : '—') + ' V、L-PE ' + (ev.lpe != null ? fixed(ev.lpe, 1) : '—') + ' V'
                        : (state.diagError || '先在带电台测量 L-N 与 L-PE，再结合读数判断故障类型并点击“确认诊断”'),
                    done[2] ? '主断路器已分闸，上级电源已隔离'
                        : (state.diagnosed ? '故障已确认：请断开主断路器隔离上级电源' : '确认故障后断开主断路器隔离上级电源')
                ];
                let allPrev = true;
                const steps = labels.map((label, i) => {
                    const step = { label, done: done[i], active: !done[i] && allPrev, detail: details[i] };
                    if (!done[i]) allPrev = false;
                    return step;
                });
                const passed = !state.violated && done.every(Boolean);
                const failed = !!state.violated;
                const m = baseMission(
                    'LV-02', '断零故障诊断与隔离',
                    '配电箱带故障运行且故障原因未知：用电压档测量插座端子电压，判断故障类型并确认，然后断开上级电源隔离。',
                    steps,
                    [
                        '先断开故障隔离思路：主断路器与 RCD 均合闸、负载可运行时，重点测量插座 L-N、L-PE 与 N-PE 的电压关系。',
                        '插座 L-N ≈ 0 V 而 L-PE ≈ 220 V、N-PE ≈ 220 V：相线经负载把断开的 N 端子拉高，属于“断零虚电”。',
                        '若 L-PE ≈ 0 V 而 N-PE ≈ 220 V，则为 L/N 反接；若 RCD 已跳闸，则考虑漏电；若 L-N 仍约 220 V 且 PE 悬空，则考虑 PE 断开。',
                        '诊断错误不会推进步骤，但可重新测量与选择；确认故障后断开主断路器完成隔离。'
                    ]
                );
                m.status = failed ? 'failed' : (passed || state.passed['lv-diag'] ? 'passed' : 'active');
                m.score = failed ? 0 : (m.status === 'passed' ? 100 : null);
                m.summary = failed
                    ? '存在安全违规，任务判 0 分：请重置后重试。'
                    : (m.status === 'passed'
                        ? '诊断与隔离完成：正确识别中性线断开（断零），并已断开上级电源。'
                        : '通过测量插座 L-N、L-PE 读数判断故障类型，确认后断开主断路器隔离。');
                return m;
            }

            function buildSandboxMission(c) {
                const isolated = !state.mainClosed && state.loto;
                const safePolarity = !c.hazard.active || c.hazard.tone !== 'danger';
                const steps = [
                    {
                        label: '电源隔离与 LOTO',
                        done: isolated,
                        detail: isolated ? '主断路器已分闸并挂牌上锁'
                            : (state.loto ? '已挂牌上锁，但主断路器仍合闸' : (state.mainClosed ? '主断路器合闸运行' : '主断路器已分闸，尚未挂牌上锁'))
                    },
                    {
                        label: '插座支路验电',
                        done: !!state.verifyDone,
                        detail: state.verifyDone ? '已完成隔离后插座 L-N 与 L-PE 验电（<1 V）' : '隔离并上锁后测量插座 L-N 与 L-PE，验证无电'
                    },
                    {
                        label: '无带电危险工况',
                        done: !c.hazard.active || c.hazard.tone === 'ok',
                        detail: c.hazard.active ? c.hazard.text : '当前无漏电、反接、断零或 PE 断线危险'
                    },
                    {
                        label: '接地保护配合（假设 L-PE 故障）',
                        done: !c.earth.persistentHazard,
                        detail: c.earth.persistentHazard
                            ? '假设发生 L-PE 金属性接地故障：当前接地形式（' + c.earth.system + '）保护拒动，预期接触电压 ' + fixed(c.earth.touchVoltageV, 1) + ' V'
                            : '假设 L-PE 故障时保护切除方式：' + CLEAR_LABELS[c.earth.clearedBy] + '；预期接触电压 ' + fixed(c.earth.touchVoltageV, 1) + ' V'
                    }
                ];
                const m = baseMission(
                    'LV-SANDBOX', '自由实验（无评分）',
                    '所有控制均开放：可注入漏电、短路、过载、L/N 反接、断零与 PE 断线故障，并切换 TN-S / TN-C-S / TT 接地形式观察保护与接触电压变化。',
                    steps,
                    [
                        '注入漏电故障观察 RCD 30 mA 动作；注入短路或过载观察 C16 磁脱扣 / 热脱扣，RCD 不响应。',
                        'L/N 反接时插座 L-PE ≈ 0 V、N-PE ≈ 220 V；断零时 L-N ≈ 0 V、L-PE ≈ 220 V；PE 断线时外壳带电但 RCD 不动作。',
                        '将接地形式切换为 TT 并手动分闸 RCD，观察接地故障时断路器不动作、接触电压超过 50 V 的持续危险。',
                        '可继续练习隔离、LOTO、验电与插座更换；本模式不评分。'
                    ]
                );
                m.status = 'active';
                m.score = null;
                m.summary = '自由实验无评分：当前' + (state.mainClosed ? (state.rcdClosed ? '带电运行' : 'RCD 分闸') : '已分闸')
                    + (state.loto ? ' · LOTO 已上锁' : '') + (state.socketReplaced ? ' · 插座已更换' : '')
                    + '；' + (c.hazard.active ? c.hazard.short : '回路状态正常') + '。';
                return m;
            }

            function buildMission(c) {
                if (state.missionId === 'lv-diag') return buildDiagMission();
                if (state.missionId === 'lv-sandbox') return buildSandboxMission(c);
                return buildReplaceMission();
            }

            function setFault(val) {
                if (!FAULT_LABELS[val]) return;
                state.fault = val;
                circuitChanged();
                ctx.log('故障注入切换为：' + FAULT_LABELS[val], { code: 'LV-FAULT', level: val === 'none' ? 'info' : 'warn' });
                evaluateProtection();
                scheduleRefresh();
            }

            function setPillEl(el, text, tone, iconName) {
                if (!el) return;
                H.clear(el);
                el.setAttribute('data-tone', tone || 'default');
                if (iconName) el.appendChild(icon(iconName));
                el.appendChild(document.createTextNode(text));
            }

            // ---------------- SVG distribution board ----------------

            function pathD(pts) {
                return pts.map((p, i) => (i ? 'L' : 'M') + p[0] + ' ' + p[1]).join(' ');
            }

            function wire(pts, cls) {
                return s('path', { d: pathD(pts), class: 'elv-lv-wire ' + cls });
            }

            function peWire(pts, danger) {
                const d = pathD(pts);
                if (danger) return s('path', { d, class: 'elv-lv-wire elv-lv-c-danger elv-lv-wire-open' });
                return s('g', {},
                    s('path', { d, class: 'elv-lv-wire elv-lv-c-pe' }),
                    s('path', { d, class: 'elv-lv-wire elv-lv-wire-pe-dash' })
                );
            }

            function probeOf(id) {
                if (state.probes.a === id) return 'a';
                if (state.probes.b === id) return 'b';
                return null;
            }

            function bindActivate(el, label, onActivate, hint) {
                el.setAttribute('tabindex', '0');
                el.setAttribute('role', 'button');
                el.setAttribute('aria-label', label);
                const cls = el.getAttribute('class') || '';
                if (cls.split(/\s+/).indexOf('elv-lv-hit') < 0) el.setAttribute('class', (cls + ' elv-lv-hit').trim());
                const run = (evt) => {
                    if (evt) {
                        evt.preventDefault();
                        evt.stopPropagation();
                    }
                    onActivate();
                };
                el.addEventListener('click', run);
                el.addEventListener('keydown', (evt) => {
                    if (evt.key === 'Enter' || evt.key === ' ') run(evt);
                });
                if (hint) el.appendChild(s('title', {}, hint + '（点击或按 Enter 操作）'));
                return el;
            }

            function tpMarker(tp, x, y, colorClass) {
                const selected = probeOf(tp.id);
                const kids = [];
                if (selected === 'a') kids.push(s('circle', { r: 16, class: 'elv-lv-probe-ring elv-lv-ring-a' }));
                if (selected === 'b') kids.push(s('circle', { r: 16, class: 'elv-lv-probe-ring elv-lv-ring-b' }));
                kids.push(s('circle', { r: 11, class: 'elv-lv-tp-circle ' + colorClass }));
                kids.push(s('text', { class: 'elv-lv-tp-text', 'text-anchor': 'middle', y: 4 }, tp.short));
                if (selected) kids.push(s('text', { class: 'elv-lv-probe-tag', x: 0, y: -20, 'text-anchor': 'middle' }, selected.toUpperCase()));
                const g = s('g', { class: 'elv-lv-tp-marker ' + colorClass, transform: 'translate(' + x + ' ' + y + ')' }, kids);
                const label = '测试点 ' + tp.short + '（' + tp.label + '）';
                return bindActivate(g, label, () => selectTestPoint(tp.id), '点击选择表笔 ' + label + '（上方按钮也可切换）');
            }

            function renderMainBreaker() {
                const live = state.mainClosed;
                const cL = live ? 'elv-lv-c-l' : 'elv-lv-c-dead';
                const cN = live ? 'elv-lv-c-n' : 'elv-lv-c-dead';
                const g = s('g', { class: 'elv-lv-breaker', 'data-state': live ? 'closed' : 'open' },
                    s('rect', { x: 120, y: 36, width: 84, height: 150, rx: 10, class: 'elv-lv-breaker-box' }),
                    s('rect', { x: 134, y: 56, width: 20, height: 40, rx: 4, class: 'elv-lv-pole ' + cL }),
                    s('rect', { x: 166, y: 56, width: 20, height: 40, rx: 4, class: 'elv-lv-pole ' + cN }),
                    s('line', { x1: 138, y1: 110, x2: 182, y2: live ? 110 : 100, class: 'elv-lv-lever', 'data-state': live ? 'closed' : 'open' }),
                    s('text', { x: 162, y: 132, 'text-anchor': 'middle', class: 'elv-lv-t-body elv-lv-breaker-label' }, '主断路器'),
                    s('text', { x: 162, y: 148, 'text-anchor': 'middle', class: 'elv-lv-t-meta elv-lv-breaker-spec' }, '2P C32')
                );
                return bindActivate(g, '主断路器 2P C32（' + (live ? '合闸' : '分闸') + '）', toggleMain,
                    '点击切换主断路器 ' + (live ? '分闸' : '合闸'));
            }

            function renderRcd() {
                const live = state.rcdClosed;
                const stateKey = state.rcdTripped ? 'tripped' : (live ? 'closed' : 'open');
                const cL = live ? 'elv-lv-c-l' : 'elv-lv-c-dead';
                const cN = live ? 'elv-lv-c-n' : 'elv-lv-c-dead';
                const testRect = s('rect', { x: 280, y: 122, width: 52, height: 26, rx: 6, class: 'elv-lv-rcd-test', 'data-state': stateKey });
                const testText = s('text', { x: 306, y: 139, 'text-anchor': 'middle', class: 'elv-lv-rcd-test-text' }, 'T 试验');
                const testG = bindActivate(s('g', { class: 'elv-lv-rcd-test-hit' }, testRect, testText),
                    'RCD 试验按钮 T（注入 30 mA 试验漏电）', pressRcdTest, '点击按下 RCD 试验按钮（需通电且 RCD 合闸）');
                const g = s('g', { class: 'elv-lv-breaker', 'data-state': stateKey },
                    s('rect', { x: 252, y: 36, width: 108, height: 150, rx: 10, class: 'elv-lv-breaker-box' }),
                    s('rect', { x: 266, y: 56, width: 20, height: 40, rx: 4, class: 'elv-lv-pole ' + cL }),
                    s('rect', { x: 294, y: 56, width: 20, height: 40, rx: 4, class: 'elv-lv-pole ' + cN }),
                    testG,
                    s('text', { x: 306, y: 113, 'text-anchor': 'middle', class: 'elv-lv-t-body elv-lv-breaker-label' }, 'RCD 2P'),
                    s('text', { x: 306, y: 170, 'text-anchor': 'middle', class: 'elv-lv-t-meta elv-lv-breaker-spec' }, '30 mA')
                );
                return bindActivate(g, 'RCD 2P 30mA（' + (state.rcdTripped ? '已动作跳闸，点击复位' : (live ? '合闸' : '分闸')) + '）', toggleRcd,
                    '点击切换 RCD ' + (state.rcdTripped ? '复位合闸' : (live ? '分闸' : '合闸')));
            }

            function renderBranchBreaker(cx, idx, c) {
                const b = BRANCHES[idx];
                const tripped = state.branchTripped[idx];
                const closed = state.branchClosed[idx] && !tripped;
                const poleLive = c.upstreamLive && closed;
                const cL = poleLive ? 'elv-lv-c-l' : 'elv-lv-c-dead';
                const cN = poleLive ? 'elv-lv-c-n' : 'elv-lv-c-dead';
                const stateKey = tripped ? 'tripped' : (closed ? 'closed' : 'open');
                const g = s('g', { class: 'elv-lv-breaker', 'data-state': stateKey },
                    s('rect', { x: cx - 40, y: 250, width: 80, height: 80, rx: 8, class: 'elv-lv-breaker-box' }),
                    s('rect', { x: cx - 26, y: 260, width: 20, height: 34, rx: 4, class: 'elv-lv-pole ' + cL }),
                    s('rect', { x: cx + 6, y: 260, width: 20, height: 34, rx: 4, class: 'elv-lv-pole ' + cN }),
                    s('line', { x1: cx - 24, y1: 306, x2: cx + 24, y2: tripped ? 296 : (closed ? 306 : 292), class: 'elv-lv-lever', 'data-state': stateKey }),
                    s('text', { x: cx, y: 322, 'text-anchor': 'middle', class: 'elv-lv-t-body elv-lv-breaker-label' }, b.cls + ' ' + b.name)
                );
                const status = tripped ? '已脱扣，点击复位' : (closed ? '合闸，点击分闸' : '分闸，点击合闸');
                return bindActivate(g, b.cls + ' ' + b.name + '支路断路器（' + status + '）', () => toggleBranch(idx),
                    '点击切换 ' + b.cls + ' ' + b.name + ' 支路断路器');
            }

            function renderLock() {
                if (!state.loto) return null;
                return s('g', { class: 'elv-lv-lock' },
                    s('path', { d: 'M216 64 V55 a8 8 0 0 1 16 0 V64', class: 'elv-lv-lock-shackle' }),
                    s('rect', { x: 212, y: 64, width: 24, height: 20, rx: 3, class: 'elv-lv-lock-body' }),
                    s('text', { x: 224, y: 78, 'text-anchor': 'middle', class: 'elv-lv-lock-text' }, '锁'),
                    s('text', { x: 224, y: 100, 'text-anchor': 'middle', class: 'elv-lv-lock-label' }, 'LOTO')
                );
            }

            function loadStateFor(idx, c) {
                if (state.branchTripped[idx]) return 'tripped';
                if (c.branchLive[idx] && state.loads[idx]) return 'live';
                if (c.branchLive[idx] && !state.loads[idx]) return 'idle';
                return 'dead';
            }

            function loadStateText(idx, c) {
                if (state.branchTripped[idx]) return '已脱扣';
                if (c.branchLive[idx] && !state.loads[idx]) return '开关断开';
                if (c.branchLive[idx]) return '带电运行';
                return '已断电';
            }

            function renderLoad(cx, idx, c) {
                const b = BRANCHES[idx];
                const st = loadStateFor(idx, c);
                const kids = [
                    s('rect', { x: cx - 52, y: 390, width: 104, height: 96, rx: 10, class: 'elv-lv-load', 'data-state': st, 'data-idx': idx }),
                    s('text', { x: cx, y: 408, 'text-anchor': 'middle', class: 'elv-lv-t-main elv-lv-load-title' }, b.name),
                    s('text', { x: cx, y: 421, 'text-anchor': 'middle', class: 'elv-lv-t-meta elv-lv-load-spec' }, b.loadW + ' W · cosφ ' + b.pf.toFixed(2))
                ];
                if (idx === 0) {
                    kids.push(s('g', { class: 'elv-lv-load-glyph', 'data-state': st },
                        s('rect', { x: cx - 17, y: 431, width: 34, height: 24, rx: 5, class: 'elv-lv-glyph-line' }),
                        s('line', { x1: cx - 8, y1: 438, x2: cx - 8, y2: 447, class: 'elv-lv-glyph-line' }),
                        s('line', { x1: cx + 8, y1: 438, x2: cx + 8, y2: 447, class: 'elv-lv-glyph-line' }),
                        s('circle', { cx: cx, cy: 448, r: 2.2, class: 'elv-lv-glyph-dot' })
                    ));
                } else if (idx === 1) {
                    kids.push(s('g', { class: 'elv-lv-load-glyph', 'data-state': st },
                        s('circle', { cx: cx, cy: 443, r: 11, class: 'elv-lv-glyph-line' }),
                        s('line', { x1: cx - 5, y1: 451, x2: cx + 4, y2: 435, class: 'elv-lv-glyph-line' }),
                        s('line', { x1: cx - 9, y1: 448, x2: cx + 9, y2: 439, class: 'elv-lv-glyph-line' })
                    ));
                } else {
                    kids.push(s('g', { class: 'elv-lv-load-glyph', 'data-state': st },
                        s('rect', { x: cx - 19, y: 431, width: 38, height: 24, rx: 5, class: 'elv-lv-glyph-line' }),
                        s('line', { x1: cx - 11, y1: 438, x2: cx + 11, y2: 438, class: 'elv-lv-glyph-line' }),
                        s('line', { x1: cx - 11, y1: 444, x2: cx + 11, y2: 444, class: 'elv-lv-glyph-line' }),
                        s('line', { x1: cx - 11, y1: 450, x2: cx + 11, y2: 450, class: 'elv-lv-glyph-line' })
                    ));
                }
                kids.push(s('text', { x: cx, y: 476, 'text-anchor': 'middle', class: 'elv-lv-load-state elv-lv-load-state-' + st }, loadStateText(idx, c)));
                if (idx === 0 && state.socketReplaced) {
                    kids.push(s('text', { x: cx, y: 381, 'text-anchor': 'middle', class: 'elv-lv-t-ok elv-lv-load-note' }, '已更换'));
                }
                const g = s('g', {}, kids);
                const loadOn = !!state.loads[idx];
                return bindActivate(g, b.name + '负载开关（' + (loadOn ? '合上' : '断开') + '）', () => setLoad(idx, !loadOn),
                    '点击切换 ' + b.name + ' 负载开关 ' + (loadOn ? '断开' : '合上'));
            }

            function bannerInfo(c) {
                if (state.missionId === 'lv-diag') {
                    if (state.diagnosed) {
                        return state.mainClosed
                            ? { text: '故障已识别 · 请断开上级电源', tone: 'warn' }
                            : { text: '故障已识别 · 上游已隔离', tone: 'ok' };
                    }
                    return state.mainClosed
                        ? { text: '回路带电运行 · 待测量诊断', tone: 'info' }
                        : { text: '主断路器已分闸 · 待诊断', tone: 'warn' };
                }
                if (state.missionId === 'lv-sandbox' && c.hazard.active) {
                    return { text: c.hazard.short, tone: c.hazard.tone };
                }
                if (state.loto) return { text: 'LOTO 已上锁 · 上游已隔离', tone: 'ok' };
                if (!state.mainClosed) return { text: '主断路器已分闸', tone: 'warn' };
                if (state.rcdTripped) return { text: 'RCD 已动作 · 下游断电', tone: 'warn' };
                if (state.branchTripped.some(Boolean)) return { text: '支路断路器已脱扣', tone: 'warn' };
                return { text: '回路正常运行', tone: 'ok' };
            }

            function renderSvg(c) {
                if (!ui.svgHost) return;
                H.clear(ui.svgHost);
                const faults = state.fault;
                const live0 = c.branchLive[0];
                const mainWire = state.mainClosed ? null : 'elv-lv-c-dead';
                const busWire = c.upstreamLive ? null : 'elv-lv-c-dead';
                const g = s('g', {});

                // PE path runs below the switching devices and forms the PE busbar.
                g.appendChild(peWire([[66, 160], [66, 200], [900, 200]], false));

                // Incoming -> main -> RCD -> busbars (L / N).
                g.appendChild(wire([[66, 66], [120, 66]], 'elv-lv-c-l'));
                g.appendChild(wire([[66, 106], [120, 106]], 'elv-lv-c-n'));
                g.appendChild(wire([[204, 66], [252, 66]], mainWire || 'elv-lv-c-l'));
                g.appendChild(wire([[204, 106], [252, 106]], mainWire || 'elv-lv-c-n'));
                g.appendChild(wire([[360, 66], [400, 66]], busWire || 'elv-lv-c-l'));
                g.appendChild(wire([[360, 106], [400, 106]], busWire || 'elv-lv-c-n'));
                g.appendChild(wire([[400, 66], [900, 66]], busWire || 'elv-lv-c-l'));
                g.appendChild(wire([[400, 106], [900, 106]], busWire || 'elv-lv-c-n'));

                // Branch feeders and loads.
                BRANCH_X.forEach((cx, idx) => {
                    const up = c.upstreamLive ? null : 'elv-lv-c-dead';
                    const brLive = c.branchLive[idx];
                    const dead = brLive ? null : 'elv-lv-c-dead';
                    g.appendChild(wire([[cx - 16, 66], [cx - 16, 250]], up || 'elv-lv-c-l'));
                    g.appendChild(wire([[cx + 16, 106], [cx + 16, 250]], up || 'elv-lv-c-n'));
                    g.appendChild(wire([[cx - 16, 330], [cx - 16, 390]], dead || 'elv-lv-c-l'));
                    g.appendChild(wire([[cx + 16, 330], [cx + 16, 390]], dead || 'elv-lv-c-n'));
                    const peDanger = idx === 0 && faults === 'openPe' && live0;
                    g.appendChild(peWire([[cx + 52, 200], [cx + 52, 430]], peDanger));
                    g.appendChild(renderBranchBreaker(cx, idx, c));
                    g.appendChild(renderLoad(cx, idx, c));
                });

                g.appendChild(renderMainBreaker());
                g.appendChild(renderRcd());
                const lock = renderLock();
                if (lock) g.appendChild(lock);

                // Test point markers.
                g.appendChild(tpMarker(TP_MAP.inL, 54, 66, 'elv-lv-c-l'));
                g.appendChild(tpMarker(TP_MAP.inN, 54, 106, 'elv-lv-c-n'));
                g.appendChild(tpMarker(TP_MAP.inPE, 54, 160, 'elv-lv-c-pe'));
                const skLiveL = live0 ? 'elv-lv-c-l' : 'elv-lv-c-dead';
                const skLiveN = live0 ? 'elv-lv-c-n' : 'elv-lv-c-dead';
                const skLivePe = (live0 && faults === 'openPe') ? 'elv-lv-c-danger' : 'elv-lv-c-pe';
                g.appendChild(tpMarker(TP_MAP.skL, BRANCH_X[0] - 16, 360, skLiveL));
                g.appendChild(tpMarker(TP_MAP.skN, BRANCH_X[0] + 16, 360, skLiveN));
                g.appendChild(tpMarker(TP_MAP.skPE, BRANCH_X[0] + 52, 360, skLivePe));

                // Labels.
                g.appendChild(s('text', { x: 16, y: 26, class: 'elv-lv-t-meta elv-lv-svg-title' }, '进线 220V / 50Hz'));
                g.appendChild(s('text', { x: 406, y: 57, class: 'elv-lv-t-meta elv-lv-svg-small' }, 'L 母线'));
                g.appendChild(s('text', { x: 406, y: 98, class: 'elv-lv-t-meta elv-lv-svg-small' }, 'N 母线'));
                g.appendChild(s('text', { x: 406, y: 192, class: 'elv-lv-t-meta elv-lv-svg-small' }, 'PE 母线'));

                // Hazard marker (sandbox shows injected fault hazards).
                if (state.missionId === 'lv-sandbox' && c.hazard.active) {
                    const hzCls = c.hazard.tone === 'warn' ? 'elv-lv-c-warn' : 'elv-lv-c-danger';
                    g.appendChild(s('g', { class: 'elv-lv-hazard-marker ' + hzCls, transform: 'translate(426 424)' },
                        s('path', { d: 'M0 -14 L15 11 H-15 Z', class: 'elv-lv-hazard-tri' }),
                        s('text', { x: 0, y: 7, 'text-anchor': 'middle', class: 'elv-lv-hazard-text' }, '!')
                    ));
                }

                // Status / hazard banner.
                const bn = bannerInfo(c);
                g.appendChild(s('g', { class: 'elv-lv-banner', 'data-tone': bn.tone },
                    s('rect', { x: 536, y: 8, width: 376, height: 28, rx: 14, class: 'elv-lv-banner-bg' }),
                    s('text', { x: 724, y: 26, 'text-anchor': 'middle', class: 'elv-lv-banner-text' }, bn.text)
                ));

                // Legend.
                g.appendChild(s('text', { x: 16, y: 516, class: 'elv-lv-t-meta elv-lv-svg-small' }, '图例'));
                g.appendChild(wire([[20, 536], [46, 536]], 'elv-lv-c-l'));
                g.appendChild(s('text', { x: 52, y: 540, class: 'elv-lv-t-body elv-lv-legend-text' }, 'L 相线（棕）'));
                g.appendChild(wire([[148, 536], [174, 536]], 'elv-lv-c-n'));
                g.appendChild(s('text', { x: 180, y: 540, class: 'elv-lv-t-body elv-lv-legend-text' }, 'N 中性线（蓝）'));
                g.appendChild(peWire([[276, 536], [302, 536]], false));
                g.appendChild(s('text', { x: 308, y: 540, class: 'elv-lv-t-body elv-lv-legend-text' }, 'PE 保护线（黄绿）'));
                g.appendChild(wire([[404, 536], [430, 536]], 'elv-lv-c-dead'));
                g.appendChild(s('text', { x: 436, y: 540, class: 'elv-lv-t-body elv-lv-legend-text' }, '不带电（灰）'));
                g.appendChild(s('g', { transform: 'translate(544 536)' },
                    s('circle', { r: 8, class: 'elv-lv-tp-circle elv-lv-c-l' }),
                    s('text', { class: 'elv-lv-tp-text', 'text-anchor': 'middle', y: 3 }, 'L')
                ));
                g.appendChild(s('text', { x: 558, y: 540, class: 'elv-lv-t-body elv-lv-legend-text' }, '测试点（由下方按钮选择表笔）'));
                g.appendChild(s('text', { x: 744, y: 540, class: 'elv-lv-t-meta elv-lv-legend-text' }, 'RCD 只保护漏电，不保护过载/短路'));

                const svg = s('svg', {
                    class: 'elv-lv-svg', viewBox: '0 0 ' + SVG_W + ' ' + SVG_H,
                    role: 'img', 'aria-label': '220V 单相配电箱一次回路示意图：进线 L/N/PE、主断路器 C32、RCD 30mA、母线、三路分支与负载'
                }, g);
                ui.svgHost.appendChild(svg);
            }

            // ---------------- Multimeter & controls ----------------

            function updateMeter() {
                if (!ui.probeA) return;
                ui.probeA.textContent = state.probes.a ? tpLabel(state.probes.a) : '—';
                ui.probeB.textContent = state.probes.b ? tpLabel(state.probes.b) : '—';
                if (state.lastReading) {
                    ui.readingValue.textContent = fixed(state.lastReading.value, 1);
                    ui.readingMeta.textContent = '表笔 A=' + tpLabel(state.lastReading.a) + ' · 表笔 B=' + tpLabel(state.lastReading.b) + ' · |V_A − V_B|';
                } else if (state.probes.a) {
                    ui.readingValue.textContent = '—';
                    ui.readingMeta.textContent = '表笔 A 已接 ' + tpLabel(state.probes.a) + '，请选择表笔 B 测试点';
                } else {
                    ui.readingValue.textContent = '—';
                    ui.readingMeta.textContent = '交流电压档 · 依次点击两个测试点：先表笔 A，再表笔 B';
                }
                const r = state.socketReadings;
                ui.socketReadout.textContent = '插座验电记录：L-N ' + (r.ln != null ? fixed(r.ln, 1) + ' V' : '未测')
                    + ' · L-PE ' + (r.lpe != null ? fixed(r.lpe, 1) + ' V' : '未测');
                TPS.forEach((tp) => {
                    const btn = ui.tpButtons[tp.id];
                    if (btn) {
                        const sel = probeOf(tp.id);
                        btn.setAttribute('data-selected', sel || 'none');
                        btn.setAttribute('aria-pressed', sel ? 'true' : 'false');
                    }
                    const badge = ui.tpBadges[tp.id];
                    if (badge) badge.textContent = probeOf(tp.id) ? probeOf(tp.id).toUpperCase() : '';
                });
            }

            function renderProtection(c) {
                if (!ui.protectionHost) return;
                H.clear(ui.protectionHost);

                const mainB = Core.breakerBehavior(c.totalCurrentA, MAIN_RATING, 'C');
                const mainText = state.mainClosed
                    ? '合闸 · 总电流 ' + fixed(c.totalCurrentA, 2) + ' A · 负载率 ' + fixed(mainB.loadPct, 1) + '%'
                    : '分闸（负载侧已隔离）';

                let sockText;
                if (state.branchTripped[0]) {
                    const ti = tripInfoForFault(state.fault);
                    if (ti) {
                        sockText = '已脱扣 · ' + (ti.state === 'magnetic' ? '电磁瞬时脱扣' : '热脱扣')
                            + '（动作电流 ' + fixed(ti.currentA, 0) + ' A，约 ' + fixed(ti.tripSeconds, 2) + ' s）';
                    } else {
                        sockText = '已脱扣';
                    }
                } else if (state.branchClosed[0]) {
                    const b0 = Core.breakerBehavior(c.currents[0], BRANCHES[0].ratingA, 'C');
                    sockText = '合闸 · ' + fixed(c.currents[0], 2) + ' A · 负载率 ' + fixed(b0.loadPct, 1) + '%';
                } else {
                    sockText = '分闸';
                }

                const branchText = (idx) => {
                    if (state.branchTripped[idx]) return '已脱扣';
                    if (!state.branchClosed[idx]) return '分闸';
                    const b = Core.breakerBehavior(c.currents[idx], BRANCHES[idx].ratingA, 'C');
                    return '合闸 · ' + fixed(c.currents[idx], 2) + ' A · 负载率 ' + fixed(b.loadPct, 1) + '%';
                };

                let rcdText;
                if (state.rcdTripped) {
                    const cause = (state.fault === 'leak30' || state.fault === 'leak120')
                        ? '漏电 ' + fixed(c.residualMa, 0) + ' mA' : '试验按钮 30 mA';
                    rcdText = '已跳闸（' + cause + '）';
                } else if (state.rcdClosed) {
                    rcdText = '合闸待命 · 剩余电流 ' + fixed(c.residualMa, 0) + ' mA';
                } else {
                    rcdText = '手动分闸';
                }

                const rows = [
                    H.kv('主断路器 2P C32', mainText),
                    H.kv('RCD 2P 30 mA', rcdText),
                    H.kv('插座支路 C16', sockText),
                    H.kv('照明支路 C10', branchText(1)),
                    H.kv('空调支路 C20', branchText(2))
                ];
                if (state.missionId === 'lv-sandbox' && (state.fault === 'short' || state.fault === 'overload')) {
                    const ti = tripInfoForFault(state.fault);
                    if (ti) {
                        rows.push(H.kv('故障动作分析', state.fault === 'short'
                            ? '~500 A → ' + fixed(ti.ratio, 1) + '×In，超过 C 曲线磁脱扣阈值 5×In（80 A），动作约 ' + fixed(ti.tripSeconds, 2) + ' s；RCD 不响应 L-N 短路'
                            : '24 A → ' + fixed(ti.ratio, 2) + '×In，超过 1.45×In 热脱扣门槛，估算约 ' + fixed(ti.tripSeconds, 0) + ' s 动作；RCD 不保护过载'));
                    }
                }
                const pillTone = state.rcdTripped || state.branchTripped.some(Boolean) ? 'warn' : 'ok';
                const pillText = state.rcdTripped ? 'RCD 已动作'
                    : (state.branchTripped.some(Boolean) ? '支路已脱扣' : '保护待命');
                ui.protectionHost.appendChild(H.card('保护配合分析', H.pill(pillText, pillTone, 'fa-solid fa-shield-halved'),
                    ...rows,
                    h('div', { class: 'elv-inline-note' }, 'C 曲线：磁脱扣 5–10×In，热脱扣 1.45×In 以上延时；RCD 30 mA 只切除剩余电流，不保护过载与短路。计算取自 Core.breakerBehavior / rcdBehavior。')
                ));
            }

            function renderEarthing(c) {
                if (!ui.earthingHost) return;
                H.clear(ui.earthingHost);
                if (state.fault === 'openPe') {
                    ui.earthingHost.appendChild(H.card('接地故障分析 · PE 断开',
                        H.pill('PE 断线 · 回路开路', 'danger', 'fa-solid fa-triangle-exclamation'),
                        H.kv('接地形式', state.earthing),
                        H.kv('故障回路阻抗 Zs', '开路（∞）'),
                        H.kv('单相接地故障电流 Id', '≈ 0 A（无 PE 返回路径）'),
                        H.kv('预期接触电压 Ut', '外壳电位悬空，取决于负载与杂散电容'),
                        H.kv('断路器 C16 评估', '无故障电流返回，不动作'),
                        H.kv('RCD 30 mA 评估', '无剩余电流返回路径，可能拒动'),
                        H.callout('danger', 'PE 保护线断开：接地故障回路开路，断路器与 RCD 都无法获得故障电流返回路径；设备外壳可能带电，必须先恢复 PE 连续性。'),
                        h('div', { class: 'elv-inline-note' }, '当前注入故障为 PE 断开，故不套用完整接地回路的理论 Zs / Id 数值。')
                    ));
                    return;
                }
                const e = c.earth;
                const breakerText = e.breakerTripS != null
                    ? (e.breaker.state === 'magnetic' ? '瞬时磁脱扣' : '热脱扣') + '（约 ' + fixed(e.breakerTripS, 2) + ' s）'
                    : '不动作（' + fixed(e.faultCurrentA, 1) + ' A = ' + fixed(e.breaker.ratio, 2) + '×In）';
                const rcdText = e.rcd
                    ? (e.rcd.tripped ? '动作（30 mA，约 ' + fixed(e.rcd.tripTimeS, 2) + ' s）' : '不动作')
                    : '未投入（RCD 分闸/跳闸）';
                let calloutTone = 'ok';
                let calloutText;
                if (e.persistentHazard) {
                    calloutTone = 'danger';
                    calloutText = '存在持续危险：预期接触电压 ' + fixed(e.touchVoltageV, 1) + ' V 超过 ' + fixed(e.touchLimitV, 0)
                        + ' V 限值，且断路器与 RCD 均不动作（' + e.system + ' 回路阻抗 ' + fixed(e.zs, 2) + ' Ω，故障电流仅 ' + fixed(e.faultCurrentA, 1) + ' A）';
                } else if (e.touchAboveSafe) {
                    calloutTone = 'warn';
                    const clearTime = e.clearedBy === 'rcd' ? (e.rcd ? e.rcd.tripTimeS : 0) : (e.breakerTripS != null ? e.breakerTripS : 0);
                    calloutText = '预期接触电压 ' + fixed(e.touchVoltageV, 1) + ' V 高于 ' + fixed(e.touchLimitV, 0) + ' V 限值，但保护在约 '
                        + fixed(clearTime, 2) + ' s 内切除（' + CLEAR_LABELS[e.clearedBy] + '），无持续危险';
                } else {
                    calloutText = '预期接触电压 ' + fixed(e.touchVoltageV, 1) + ' V 低于 ' + fixed(e.touchLimitV, 0) + ' V 限值';
                }
                const pillText = e.persistentHazard ? '拒动 · 持续危险' : '可由 ' + CLEAR_LABELS[e.clearedBy] + ' 切除';
                ui.earthingHost.appendChild(H.card('接地故障分析（假设 L-PE 金属性故障）· ' + e.system,
                    H.pill(pillText, e.persistentHazard ? 'danger' : 'ok', 'fa-solid fa-plug'),
                    H.kv('接地形式', e.system),
                    H.kv('故障回路阻抗 Zs', fixed(e.zs, 2) + ' Ω'),
                    H.kv('单相接地故障电流 Id', fixed(e.faultCurrentA, 1) + ' A'),
                    H.kv('预期接触电压 Ut', fixed(e.touchVoltageV, 1) + ' V'),
                    H.kv('断路器 C16 评估', breakerText),
                    H.kv('RCD 30 mA 评估', rcdText),
                    H.kv('保护切除方式', CLEAR_LABELS[e.clearedBy]),
                    H.kv('接触电压限值', 'AC 50 V（干燥）/ 25 V（潮湿）'),
                    H.callout(calloutTone, calloutText),
                    h('div', { class: 'elv-inline-note' }, '由 Core.earthingFault 按“假设 L-PE 金属性接地故障”计算：TN 系统 Zs = 电源阻抗 + 回路阻抗；TT 系统 Zs = Ra + Rb；hasRcd 取当前 RCD 合闸状态。该分析用于比较接地形式，不等同于当前注入故障（如漏电 30 mA）的实测电流。')
                ));
            }

            function updateBadges(c) {
                const badges = [
                    { text: state.mainClosed ? '主断路器合闸' : '主断路器分闸', tone: state.mainClosed ? 'ok' : 'warn', icon: 'fa-solid fa-power-off' },
                    {
                        text: state.rcdTripped ? 'RCD 已跳闸' : (state.rcdClosed ? 'RCD 合闸' : 'RCD 分闸'),
                        tone: state.rcdTripped ? 'danger' : (state.rcdClosed ? 'ok' : 'warn'), icon: 'fa-solid fa-shield-halved'
                    },
                    { text: state.loto ? 'LOTO 已上锁' : '未上锁', tone: state.loto ? 'accent' : 'default', icon: 'fa-solid fa-lock' },
                    { text: '接地 ' + state.earthing, tone: 'default', icon: 'fa-solid fa-plug' }
                ];
                if (state.missionId === 'lv-sandbox') {
                    if (state.fault !== 'none') {
                        badges.push({ text: '故障 ' + FAULT_LABELS[state.fault], tone: c.hazard.tone === 'danger' ? 'danger' : 'warn', icon: 'fa-solid fa-flask' });
                    }
                    if (c.hazard.active) badges.push({ text: c.hazard.short, tone: c.hazard.tone, icon: 'fa-solid fa-triangle-exclamation' });
                }
                if (state.socketReplaced) badges.push({ text: '插座已更换', tone: 'ok', icon: 'fa-solid fa-check' });
                if (state.violated) badges.push({ text: '安全违规', tone: 'danger', icon: 'fa-solid fa-triangle-exclamation' });
                ctx.setBadges(badges);
            }

            function updateStatus(c) {
                let st;
                if (state.violated) st = { text: '安全违规 · 需重置', tone: 'danger' };
                else if (state.passed[state.missionId]) st = { text: '任务完成', tone: 'safe' };
                else if (state.rcdTripped) st = { text: 'RCD 已动作', tone: 'warn' };
                else if (state.branchTripped.some(Boolean)) st = { text: '支路脱扣', tone: 'warn' };
                else if (state.loto) st = { text: '挂牌上锁 · 已隔离', tone: 'safe' };
                else if (!state.mainClosed) st = { text: '主断路器分闸', tone: 'idle' };
                else if (state.missionId === 'lv-sandbox' && c.hazard.active && c.hazard.tone === 'danger') st = { text: '危险工况', tone: 'danger' };
                else if (state.missionId === 'lv-diag' && state.diagnosed) st = { text: '故障已识别 · 待隔离', tone: 'warn' };
                else st = { text: '带电运行', tone: 'safe' };
                ctx.setStatus(st);
            }

            function updateInstruments(c) {
                const rcdStateText = state.rcdTripped ? '已跳闸' : (state.rcdClosed ? '合闸' : '分闸');
                const rcdTone = state.rcdTripped ? 'danger' : (state.rcdClosed ? 'ok' : 'warn');
                const anyTrip = state.branchTripped.some(Boolean);
                const anyOpen = state.branchClosed.some((v) => !v);
                const shortState = (i) => state.branchTripped[i] ? '脱扣' : (state.branchClosed[i] ? '合' : '分');
                const live0 = c.branchLive[0];
                const socketTone = !live0 ? 'default'
                    : (c.hazard.tone === 'danger' ? 'danger'
                        : ((Math.abs(c.socketVoltage - V) > 20 || c.socketLpe < 180) ? 'warn' : 'ok'));
                const runningW = BRANCHES.reduce((sum, b, i) => sum + (c.branchLive[i] && state.loads[i] ? b.loadW : 0), 0);
                ctx.setInstruments([
                    H.meters([
                        {
                            label: '插座电压 L-N', value: fixed(c.socketVoltage, 1), unit: 'V', icon: 'fa-solid fa-wave-square',
                            tone: socketTone, sub: 'L-PE ' + fixed(c.socketLpe, 1) + ' V · N-PE ' + fixed(Math.abs(c.volts.skN - c.volts.skPE), 1) + ' V'
                        },
                        {
                            label: '插座支路电流', value: fixed(c.currents[0], 2), unit: 'A', icon: 'fa-solid fa-bolt',
                            tone: state.branchTripped[0] ? 'danger' : (c.currents[0] > 16 ? 'danger' : (live0 ? 'accent' : 'default')),
                            sub: '照明 ' + fixed(c.currents[1], 2) + ' A · 空调 ' + fixed(c.currents[2], 2) + ' A'
                        },
                        {
                            label: '剩余电流', value: fixed(c.residualMa, 0), unit: 'mA', icon: 'fa-solid fa-circle-notch',
                            tone: c.residualMa >= 30 ? 'danger' : (state.fault === 'openPe' ? 'warn' : 'ok'), sub: c.residualNote
                        },
                        { label: 'RCD 状态', value: rcdStateText, unit: '', icon: 'fa-solid fa-shield-halved', tone: rcdTone, sub: '2P · 额定剩余动作电流 30 mA' },
                        {
                            label: '主断路器', value: state.mainClosed ? '合闸' : '分闸', unit: '', icon: 'fa-solid fa-power-off',
                            tone: state.mainClosed ? 'ok' : 'warn', sub: state.loto ? 'LOTO 已上锁 · 禁止合闸' : '2P C32 · 总电流 ' + fixed(c.totalCurrentA, 2) + ' A'
                        },
                        {
                            label: '支路断路器', value: anyTrip ? state.branchTripped.filter(Boolean).length + ' 路脱扣' : state.branchClosed.filter(Boolean).length + ' / 3 合闸',
                            unit: '', icon: 'fa-solid fa-toggle-on', tone: anyTrip ? 'danger' : (anyOpen ? 'warn' : 'ok'),
                            sub: '插座 ' + shortState(0) + ' · 照明 ' + shortState(1) + ' · 空调 ' + shortState(2)
                        },
                        {
                            label: '接触电压', value: fixed(c.touch.value, 1), unit: 'V', icon: 'fa-solid fa-bolt', tone: c.touch.tone, sub: c.touch.sub
                        },
                        {
                            label: '总电流', value: fixed(c.totalCurrentA, 2), unit: 'A', icon: 'fa-solid fa-gauge-high',
                            tone: state.mainClosed ? 'default' : 'default', sub: '运行负载 ' + H.integer(runningW) + ' W · 总额定 2520 W'
                        }
                    ])
                ]);
            }

            function updateMission(c) {
                const m = buildMission(c);
                if (m.status === 'passed' && !state.passed[state.missionId]) {
                    state.passed[state.missionId] = true;
                    ctx.log('任务完成：' + m.code + ' ' + m.title + '（100 分）', { code: 'LV-PASS', level: 'ok' });
                    ctx.toast('任务完成：' + m.title, 'ok');
                }
                ctx.setMission(m);
            }

            // ---------------- Controls (built per mission, synced in place) ----------------

            function makeDeviceRow(name, spec, onclick, iconName) {
                const span = h('span', {}, '—');
                const btn = h('button', { type: 'button', class: 'elv-btn elv-btn-sm elv-lv-act', onclick },
                    icon(iconName || 'fa-solid fa-power-off'), span);
                const stateEl = h('span', { class: 'elv-lv-state' }, '—');
                const el = h('div', { class: 'elv-lv-device' },
                    h('div', { class: 'elv-lv-device-info' },
                        h('div', { class: 'elv-lv-device-name' }, name),
                        h('div', { class: 'elv-lv-device-spec' }, spec)
                    ),
                    h('div', { class: 'elv-lv-device-actions' }, stateEl, btn)
                );
                return { el, state: stateEl, btn, span };
            }

            function rebuildControls() {
                if (!ui.controlsHost) return;
                H.clear(ui.controlsHost);
                ui.breakerRows = null;
                ui.loadToggles = [];
                ui.lotoBtn = null;
                ui.replaceBtn = null;
                ui.checkListHost = null;
                ui.earthField = null;
                ui.earthSelect = null;
                ui.faultField = null;
                ui.faultSelect = null;
                ui.diagField = null;
                ui.diagSelect = null;
                ui.diagBtn = null;
                ui.diagMsgHost = null;
                ui.testBtn = null;

                const mainRow = makeDeviceRow('主断路器 2P C32', '上级电源隔离 · LOTO 锁定对象', toggleMain, 'fa-solid fa-power-off');
                const rcdRow = makeDeviceRow('RCD 2P 30 mA', '剩余电流保护 · 不保护过载/短路', toggleRcd, 'fa-solid fa-shield-halved');
                const brRows = BRANCHES.map((b, idx) => makeDeviceRow(
                    b.cls + ' ' + b.name + '支路',
                    b.loadW + ' W · cosφ ' + b.pf.toFixed(2),
                    () => toggleBranch(idx),
                    'fa-solid fa-toggle-on'
                ));
                ui.breakerRows = { main: mainRow, rcd: rcdRow, branch: brRows };
                ui.testBtn = h('button', {
                    type: 'button', class: 'elv-btn elv-btn-primary elv-btn-block elv-lv-test-btn', onclick: pressRcdTest
                }, icon('fa-solid fa-circle-play'), '按下 RCD 试验按钮（注入 30 mA）');
                const breakCard = H.card('断路器与 RCD 操作', H.pill('2P C32 + 30 mA', 'accent', 'fa-solid fa-sliders'),
                    mainRow.el, rcdRow.el, brRows.map((r) => r.el), ui.testBtn,
                    h('div', { class: 'elv-inline-note' }, '点击按钮分闸/合闸；脱扣后按钮显示“复位合闸”。LOTO 上锁期间主断路器拒绝合闸；RCD 试验按钮仅在通电且 RCD 合闸时有效。')
                );

                ui.lotoState = H.pill('未上锁', 'default');
                ui.lotoSpan = h('span', {}, '挂牌上锁（LOTO）');
                ui.lotoBtn = h('button', {
                    type: 'button', class: 'elv-btn elv-btn-sm elv-btn-primary elv-lv-wide', onclick: toggleLoto
                }, icon('fa-solid fa-lock'), ui.lotoSpan);
                ui.replaceState = H.pill('待更换', 'default');
                ui.replaceSpan = h('span', {}, '更换插座');
                ui.replaceBtn = h('button', {
                    type: 'button', class: 'elv-btn elv-btn-sm elv-btn-danger elv-lv-wide', onclick: replaceSocket
                }, icon('fa-solid fa-screwdriver-wrench'), ui.replaceSpan);
                ui.checkListHost = h('div', { class: 'elv-lv-check-list' });
                const workCard = H.card('隔离、LOTO 与插座更换', H.pill('安全闭环', 'warn', 'fa-solid fa-shield-halved'),
                    h('div', { class: 'elv-lv-work-row' }, h('span', { class: 'elv-lv-row-label' }, 'LOTO 挂牌上锁'), ui.lotoState),
                    ui.lotoBtn,
                    h('div', { class: 'elv-lv-work-row' }, h('span', { class: 'elv-lv-row-label' }, '插座作业'), ui.replaceState),
                    ui.replaceBtn,
                    h('div', { class: 'elv-lv-check-title' }, '更换前安全核对'),
                    ui.checkListHost,
                    h('div', { class: 'elv-inline-note' }, '更换插座前须同时满足：主断路器分闸、LOTO 上锁、插座支路分闸、插座 L-N 与 L-PE 验电均 <1 V；否则记安全违规。')
                );

                ui.loadToggles = BRANCHES.map((b, idx) => H.toggleField({
                    label: b.name + ' · ' + b.loadW + ' W（cosφ ' + b.pf.toFixed(2) + '）',
                    checked: state.loads[idx],
                    onChange: (checked) => setLoad(idx, checked)
                }));
                const loadCard = H.card('负载开关', H.pill('三路出线', 'default', 'fa-solid fa-plug'),
                    h('div', { class: 'elv-lv-stack' }, ui.loadToggles.map((tf) => tf.el)),
                    h('div', { class: 'elv-inline-note' }, '按额定 220 V 与功率因数换算电流：I = P / (220 × cosφ)。插座约 2.87 A · 照明约 0.57 A · 空调约 9.63 A。')
                );

                ui.earthField = H.selectField({
                    label: '接地系统（TN-S / TN-C-S / TT）',
                    value: state.earthing,
                    options: EARTH_OPTIONS,
                    onChange: (val) => {
                        state.earthing = val;
                        ctx.log('接地系统切换为 ' + val, { code: 'LV-EARTH', level: 'info' });
                        scheduleRefresh();
                    },
                    hint: '影响单相接地故障电流、预期接触电压与保护切除方式'
                });
                ui.earthSelect = ui.earthField.select;
                if (!isFaultHidden()) {
                    ui.faultField = H.selectField({
                        label: '故障注入（插座支路）',
                        value: state.fault,
                        options: FAULT_OPTIONS,
                        onChange: (val) => setFault(val),
                        hint: '漏电由 RCD 切除；短路 / 过载由 C16 切除；PE 断开时漏电无返回路径'
                    });
                    ui.faultSelect = ui.faultField.select;
                }
                const paramCard = H.card('接地与故障参数',
                    H.pill(isFaultHidden() ? '任务模式 · 故障隐藏' : '自由注入', isFaultHidden() ? 'default' : 'warn',
                        isFaultHidden() ? 'fa-solid fa-lock' : 'fa-solid fa-flask'),
                    ui.earthField.el,
                    ui.faultField ? ui.faultField.el : null,
                    h('div', { class: 'elv-inline-note' }, isFaultHidden()
                        ? '任务模式下隐藏故障注入控件；接地系统可切换用于对照接地故障分析。'
                        : '故障注入后立即由保护模型判定 RCD 与断路器动作。')
                );

                let diagCard = null;
                if (state.missionId === 'lv-diag') {
                    ui.diagField = H.selectField({
                        label: '故障类型判断',
                        value: state.diagChoice,
                        options: DIAG_OPTIONS,
                        onChange: (val) => {
                            state.diagChoice = val;
                            state.diagError = '';
                            state.diagMsg = '';
                            scheduleRefresh();
                        },
                        hint: '结合插座 L-N、L-PE 与 N-PE 的测量读数判断'
                    });
                    ui.diagSelect = ui.diagField.select;
                    ui.diagBtn = h('button', {
                        type: 'button', class: 'elv-btn elv-btn-primary elv-btn-block', onclick: confirmDiagnosis
                    }, icon('fa-solid fa-clipboard-check'), '确认诊断');
                    ui.diagMsgHost = h('div', { class: 'elv-lv-diag-msg' });
                    diagCard = H.card('故障诊断', H.pill('步骤 2', 'accent', 'fa-solid fa-stethoscope'),
                        ui.diagField.el, ui.diagBtn, ui.diagMsgHost,
                        h('div', { class: 'elv-inline-note' }, '选错不会推进步骤，可重新测量后再次确认；确认后断开主断路器隔离。')
                    );
                }

                ui.controlsHost.appendChild(breakCard);
                ui.controlsHost.appendChild(workCard);
                ui.controlsHost.appendChild(loadCard);
                ui.controlsHost.appendChild(paramCard);
                if (diagCard) ui.controlsHost.appendChild(diagCard);
            }

            function syncControls(c) {
                if (!ui.breakerRows) return;
                const rows = ui.breakerRows;
                const upd = (row, text, tone, btnLabel) => {
                    if (!row) return;
                    row.state.textContent = text;
                    row.state.setAttribute('data-tone', tone || 'default');
                    row.span.textContent = btnLabel;
                };
                upd(rows.main, state.mainClosed ? '合闸' : '分闸', state.mainClosed ? 'ok' : 'warn', state.mainClosed ? '分闸' : '合闸');
                if (state.rcdTripped) upd(rows.rcd, '已跳闸', 'danger', '复位合闸');
                else if (state.rcdClosed) upd(rows.rcd, '合闸', 'ok', '分闸');
                else upd(rows.rcd, '分闸', 'warn', '合闸');
                rows.branch.forEach((row, idx) => {
                    if (state.branchTripped[idx]) upd(row, '已脱扣', 'danger', '复位合闸');
                    else if (state.branchClosed[idx]) upd(row, '合闸', c.upstreamLive ? 'ok' : 'default', '分闸');
                    else upd(row, '分闸', 'warn', '合闸');
                });
                if (ui.testBtn) ui.testBtn.setAttribute('data-ready', state.mainClosed && state.rcdClosed ? 'true' : 'false');

                ui.loadToggles.forEach((tf, idx) => {
                    if (tf && tf.input) tf.input.checked = !!state.loads[idx];
                });

                ui.lotoSpan.textContent = state.loto ? '拆除 LOTO' : '挂牌上锁（LOTO）';
                ui.lotoBtn.className = 'elv-btn elv-btn-sm elv-lv-wide ' + (state.loto ? 'elv-btn-danger' : 'elv-btn-primary');
                setPillEl(ui.lotoState, state.loto ? '已上锁' : '未上锁', state.loto ? 'ok' : 'default', state.loto ? 'fa-solid fa-lock' : null);
                ui.replaceBtn.disabled = !!state.socketReplaced;
                ui.replaceSpan.textContent = state.socketReplaced ? '插座已更换' : '更换插座';
                setPillEl(ui.replaceState, state.socketReplaced ? '已更换' : '待更换', state.socketReplaced ? 'ok' : 'default', null);

                const r = state.socketReadings;
                const checks = [
                    { ok: !state.branchClosed[0] && !state.branchTripped[0], label: '插座支路 C16 分闸' },
                    { ok: !state.mainClosed, label: '主断路器分闸' },
                    { ok: !!state.loto, label: 'LOTO 已挂牌上锁' },
                    { ok: r.ln != null && r.ln < 1, label: '插座 L-N 验电 <1V' + (r.ln != null ? '（' + fixed(r.ln, 1) + ' V）' : '（未测）') },
                    { ok: r.lpe != null && r.lpe < 1, label: '插座 L-PE 验电 <1V' + (r.lpe != null ? '（' + fixed(r.lpe, 1) + ' V）' : '（未测）') }
                ];
                H.clear(ui.checkListHost);
                checks.forEach((item) => {
                    ui.checkListHost.appendChild(h('div', { class: 'elv-lv-check', 'data-ok': item.ok ? 'true' : 'false' },
                        H.led(item.ok ? 'ok' : 'off'), h('span', {}, item.label)
                    ));
                });

                if (ui.earthSelect) ui.earthSelect.value = state.earthing;
                if (ui.faultSelect) ui.faultSelect.value = state.fault;
                if (ui.diagSelect) {
                    ui.diagSelect.value = state.diagChoice;
                    ui.diagSelect.disabled = !!state.diagnosed;
                    ui.diagBtn.disabled = !!state.diagnosed;
                    H.clear(ui.diagMsgHost);
                    if (state.diagError) ui.diagMsgHost.appendChild(H.callout('warn', state.diagError));
                    else if (state.diagMsg) ui.diagMsgHost.appendChild(H.callout('ok', state.diagMsg));
                }
            }

            // ---------------- Shell ----------------

            function buildShell() {
                H.clear(root);
                const top = h('div', { class: 'elv-module-top' },
                    h('div', { class: 'elv-toolbar' },
                        H.pill('220V / 50Hz · 单相', 'accent', 'fa-solid fa-bolt'),
                        H.pill('主开关 2P C32 + RCD 30mA', 'default', 'fa-solid fa-shield-halved'),
                        H.pill('插座 C16 · 照明 C10 · 空调 C20', 'default', 'fa-solid fa-list')
                    ),
                    h('div', { class: 'elv-inline-note' }, '电压、电流、剩余电流与保护动作均由本地模型实时计算')
                );

                ui.svgHost = h('div', { class: 'elv-lv-svg-host' });
                const boardCard = H.card('配电箱一次回路图', ui.boardChip = H.pill('220V / 50Hz', 'accent', 'fa-solid fa-bolt'),
                    h('div', { class: 'elv-lv-svg-wrap' }, ui.svgHost),
                    h('div', { class: 'elv-inline-note' }, 'L 棕 / N 蓝 / PE 黄绿；不带电导线为灰色虚线。图中圆点为测试点位置，在下方万用表面板选择表笔 A/B。')
                );

                ui.tpButtons = {};
                ui.tpBadges = {};
                const makeTpBtn = (tp) => {
                    const badge = h('span', { class: 'elv-lv-tp-badge' }, '');
                    ui.tpBadges[tp.id] = badge;
                    const btn = h('button', {
                        type: 'button', class: 'elv-lv-tp-btn', 'data-tp': tp.id, 'data-selected': 'none', 'aria-pressed': 'false',
                        onclick: () => selectTestPoint(tp.id)
                    },
                        h('span', { class: 'elv-lv-dot elv-lv-dot-' + tp.phase }),
                        h('span', { class: 'elv-lv-tp-label' }, tp.label),
                        badge
                    );
                    ui.tpButtons[tp.id] = btn;
                    return btn;
                };

                const meterCard = H.card('数字万用表 · 交流电压档', H.pill('ACV 600V', 'accent', 'fa-solid fa-wave-square'),
                    h('div', { class: 'elv-lv-meter' },
                        h('div', { class: 'elv-lv-meter-display' },
                            h('div', { class: 'elv-lv-meter-mode' }, 'AC ~ V · 真有效值'),
                            h('div', { class: 'elv-lv-reading' },
                                ui.readingValue = h('span', { class: 'elv-lv-reading-value' }, '—'),
                                ui.readingUnit = h('span', { class: 'elv-lv-reading-unit' }, 'V')
                            ),
                            ui.readingMeta = h('div', { class: 'elv-lv-reading-meta' }, '交流电压档 · 依次点击两个测试点：先表笔 A，再表笔 B')
                        ),
                        h('div', { class: 'elv-lv-probes' },
                            h('div', { class: 'elv-lv-probe-row' },
                                h('span', { class: 'elv-lv-probe-tag elv-lv-probe-tag-a' }, 'A'),
                                h('span', { class: 'elv-lv-probe-name' }, '表笔 A'),
                                ui.probeA = h('strong', { class: 'elv-lv-probe-val' }, '—')
                            ),
                            h('div', { class: 'elv-lv-probe-row' },
                                h('span', { class: 'elv-lv-probe-tag elv-lv-probe-tag-b' }, 'B'),
                                h('span', { class: 'elv-lv-probe-name' }, '表笔 B'),
                                ui.probeB = h('strong', { class: 'elv-lv-probe-val' }, '—')
                            ),
                            ui.socketReadout = h('div', { class: 'elv-lv-readout-summary' }, '插座验电记录：L-N 未测 · L-PE 未测')
                        )
                    ),
                    h('div', { class: 'elv-lv-tp-groups' },
                        h('div', { class: 'elv-lv-tp-group' },
                            h('div', { class: 'elv-lv-tp-title' }, '进线侧（电源端）'),
                            h('div', { class: 'elv-lv-tp-grid' }, TPS.filter((tp) => tp.group === 'incoming').map(makeTpBtn))
                        ),
                        h('div', { class: 'elv-lv-tp-group' },
                            h('div', { class: 'elv-lv-tp-title' }, '插座支路（负载侧）'),
                            h('div', { class: 'elv-lv-tp-grid' }, TPS.filter((tp) => tp.group === 'socket').map(makeTpBtn))
                        )
                    ),
                    h('div', { class: 'elv-lv-meter-actions' },
                        h('button', { type: 'button', class: 'elv-btn elv-btn-sm', onclick: clearProbes },
                            icon('fa-solid fa-eraser'), '清除表笔'),
                        h('span', { class: 'elv-inline-note' }, '读数 = |V_A − V_B|；完成一组后点击新测试点即可开始下一组测量。')
                    )
                );

                ui.controlsHost = h('div', { class: 'elv-lv-controls' });
                ui.protectionHost = h('div', { class: 'elv-lv-analysis-card' });
                ui.earthingHost = h('div', { class: 'elv-lv-analysis-card' });
                const mainCol = h('div', { class: 'elv-lv-main' }, boardCard, meterCard);
                const grid = h('div', { class: 'elv-lv-grid' }, mainCol, ui.controlsHost);
                const analysis = h('div', { class: 'elv-lv-analysis' }, ui.protectionHost, ui.earthingHost);

                root.appendChild(top);
                root.appendChild(grid);
                root.appendChild(analysis);
            }

            function refresh() {
                if (!alive) return;
                evaluateProtection();
                const c = computeCircuit(state);
                renderSvg(c);
                updateMeter();
                renderProtection(c);
                renderEarthing(c);
                updateBadges(c);
                updateStatus(c);
                updateInstruments(c);
                syncControls(c);
                updateMission(c);
            }

            // ---------------- Mount ----------------

            ctx.setTitle('低压电工 · 配电箱安全操作与验电', '220V 单相配电箱：C32 主开关 + 30mA RCD + 三路出线；演练断电、验电、LOTO、更换与复电。');
            ctx.setNotes(NOTES);
            ctx.setStatus({ text: '待机', tone: 'idle' });

            applyScenario('lv-replace');
            ctx.experiment(state, { validate: x => Object.hasOwn(MISSION_TITLES, x.missionId) &&
                FAULT_OPTIONS.some(o => o.value === x.fault) && EARTH_OPTIONS.some(o => o.value === x.earthing) &&
                [...x.loads, ...x.branchClosed, ...x.branchTripped].every(v => typeof v === 'boolean') });
            buildShell();
            rebuildControls();
            refresh();
            if (!ctx.restoring) ctx.log('载入任务场景：LV-01 带载更换插座（安全操作闭环）', { code: 'LV-MISSION', level: 'info' });

            ctx.onEngineReady((status) => {
                ctx.log('物理引擎就绪：' + (status === 'wasm' ? 'Rust WASM' : 'JS 回退'), {
                    code: 'ENGINE', level: status === 'wasm' ? 'ok' : 'warn'
                });
                if (alive) refresh();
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
