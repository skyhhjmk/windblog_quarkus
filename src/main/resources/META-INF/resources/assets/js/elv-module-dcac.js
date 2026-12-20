/**
 * ELV Lab — AC/DC module (交直流 · 直流配电、示波器与整流滤波).
 *
 * Views:
 *  - 24V DC distribution: Norton source + fused resistive branches solved by
 *    the shared linear solver (WASM when available), with live schematic.
 *  - AC waveform: sinusoidal steady-state voltage/current scope and P/Q/S.
 *  - Rectifier & filter: half/full-wave ideal diodes with RC filtering and
 *    ripple-factor analysis.
 *
 * Registers itself with WindBlogElvLab; all readings are computed live from
 * state via WindBlogElvCore and the shared engine.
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
    const pill = H.pill;
    const MISSION_LIST = [
        { id: 'dc-01', title: 'DC-01 24V 直流配电调试' },
        { id: 'ac-01', title: 'AC-01 整流滤波与纹波达标' },
        { id: 'ac-sandbox', title: '自由实验（无评分）' }
    ];
    const AREA_OPTIONS = [0.5, 0.75, 1, 1.5, 2.5, 4];
    const FUSE_OPTIONS = [1, 2, 3, 5, 10, 15];
    const CAP_OPTIONS = [100, 470, 1000];
    const BRANCH_META = [
        { id: 'a', code: 'A', name: '路由器/交换机', loads: [12, 24] },
        { id: 'b', code: 'B', name: '监控摄像头', loads: [6, 12] },
        { id: 'c', code: 'C', name: '加热器', loads: [60, 120, 180, 240] }
    ];
    const NOTES = [
        {
            title: '模型口径',
            text: '直流网络为线性电阻网络 + Norton 等效电源（电动势 E、内阻 0.05 Ω），不含电感、电容与暂态过程；保险丝在支路电流超过额定值时视为熔断（开路），随后对剩余网络重新求解。\n交流部分为正弦稳态模型：电压与电流同频，电流按滞后功率因数 PF 滞后 φ = arccos(PF) 角；示波器显示两个周期，CH1/CH2 按各自峰值归一化。\n整流部分采用理想二极管（无正向压降）与恒定电阻负载，滤波电容按稳态峰值预充电，忽略上电暂态、电容 ESR/ESL、变压器漏感与铁损。'
        },
        {
            title: '直流配电与保护',
            text: '导线电阻按铜芯 20℃ 电阻率 0.01724 Ω·mm²/m、双芯往返（2 根导体）计算；载流量取自本仿真台的截面-载流对照表（0.5→4 A、0.75→6 A、1→10 A、1.5→14 A、2.5→20 A、4→26 A）。\n直流配电建议线路压降不超过标称电压的 5%；保险丝用于保护导线而非负载，更换额定值前应确认导线载流量足够。\n反接电源极性并带动负载会使负载端出现负压，属于安全违规；本模块在 DC-01 任务中直接判定失败并要求重置。'
        },
        {
            title: '交流功率与波形',
            text: '正弦量关系：Vpk = √2·Vrms，Ipk = √2·Irms；视在功率 S = Vrms·Irms，有功 P = S·cosφ，无功 Q = S·sinφ（感性负载为正值、电流滞后电压）。\n功率因数 0.50–1.00 对应滞后角约 60.0°–0°，PF = 1 时电压与电流同相，Q = 0。\n频率预设 50 Hz / 60 Hz；波形图横轴为两个周期，纵轴两通道各自按峰值缩放到同一高度，每格刻度在示波器读数中给出。'
        },
        {
            title: '整流滤波与纹波',
            text: '半波整流输出 vRect = max(0, v)，全波整流输出 vRect = |v|；输入为 220 Vrms / 50 Hz 正弦，峰值约 311 V。\n滤波电容在 vRect > vC 时充电至 vRect，否则按 vC·exp(−Δt/(R·C)) 放电；τ = R·C。\n输出平均电压 Vavg 与有效值 VrmsOut 由 2 周期 240 点采样统计得到，纹波系数 = √(VrmsOut² − Vavg²) / Vavg，纹波峰峰值 = 输出最大值 − 最小值。\n目标为纹波系数 < 10%：100 Ω 负载下需全波整流并启用 470 µF / 1000 µF 电容；100 µF 即使在 200 Ω 负载下仍略高于 10%，不能单靠增大负载电阻达标。'
        },
        {
            title: '边界说明',
            text: '本模块仅用于电工与配电教学演练：默认理想电源、理想开关/保险丝、理想二极管与集中参数模型，不替代实际电气设计、线缆认证或仪器测量。真实工程需依据现场电压等级、导线敷设方式、环境温度、标准规范与实测结果进行校验。'
        }
    ];
    // ---------------------------------------------------------------------
    // Small formatting & scenario helpers
    // ---------------------------------------------------------------------
    const fmtW = (watts) => { const v = Number(watts) || 0; return Math.abs(v) >= 1000 ? fixed(v / 1000, 2) + ' kW' : fixed(v, 1) + ' W'; };
    const fmtVar = (vars) => { const v = Number(vars) || 0; return Math.abs(v) >= 1000 ? fixed(v / 1000, 2) + ' kvar' : fixed(v, 1) + ' var'; };
    const fmtVA = (va) => { const v = Number(va) || 0; return Math.abs(v) >= 1000 ? fixed(v / 1000, 2) + ' kVA' : fixed(v, 1) + ' VA'; };
    const fmtMs = (ms) => (Math.abs(ms) < 0.05 ? '0' : fixed(ms, 1) + ' ms');
    function dcDefaults() {
        return {
            sourceV: 24, polarity: 1,
            branches: [
                { id: 'a', code: 'A', name: '路由器/交换机', closed: true, lengthM: 15, areaMm2: 2.5, fuseA: 2, loadW: 24 },
                { id: 'b', code: 'B', name: '监控摄像头', closed: true, lengthM: 80, areaMm2: 0.5, fuseA: 1, loadW: 12 },
                { id: 'c', code: 'C', name: '加热器', closed: true, lengthM: 5, areaMm2: 2.5, fuseA: 5, loadW: 180 }
            ]
        };
    }
    function acDefaults() {
        return { wave: { vRms: 220, iRms: 5, pf: 0.85, freqHz: 50 }, rect: { mode: 'half', filterOn: false, capUf: 100, loadR: 100 } };
    }
    const metaForBranch = (id) => BRANCH_META.find((m) => m.id === id) || BRANCH_META[0];
    const mItem = (label, value, unit, iconName, tone, sub) => ({ label: label, value: value, unit: unit, icon: iconName, tone: tone, sub: sub });
    // ---------------------------------------------------------------------
    // Solvers (pure functions around WindBlogElvCore)
    // ---------------------------------------------------------------------
    function solveDc(dcState, solver) {
        const sourceV = Number(dcState.sourceV);
        const branches = dcState.branches.map((b) => ({
            id: b.id, label: b.code + ' ' + b.name, closed: b.closed,
            wireR: Core.wireResistance({ lengthM: b.lengthM, areaMm2: b.areaMm2, material: 'copper', conductors: 2 }),
            loadW: b.loadW, fuseA: b.fuseA, ampacityA: Core.ampacityFor(b.areaMm2).ampacity
        }));
        const result = Core.dcNetwork({ sourceV: sourceV, sourceR: 0.05, polarity: dcState.polarity, branches: branches, solver: solver });
        const rows = result.branches.map((r) => {
            const meta = dcState.branches.find((b) => b.id === r.id) || {};
            const dropPct = sourceV > 0 ? (Math.abs(r.dropV) / sourceV) * 100 : 0;
            const overloaded = r.closed && !r.blown && Math.abs(r.currentA) > r.ampacityA + 1e-9;
            return Object.assign({}, r, { code: meta.code || '', name: meta.name || r.label, lengthM: meta.lengthM, areaMm2: meta.areaMm2, dropPct: dropPct, overloaded: overloaded });
        });
        const blownCount = rows.filter((r) => r.blown).length;
        const closedCount = rows.filter((r) => r.closed).length;
        const activeCount = rows.filter((r) => r.closed && !r.blown).length;
        const allClosed = rows.length > 0 && rows.every((r) => r.closed);
        const allSound = allClosed && blownCount === 0 && result.warnings.length === 0 && dcState.polarity === 1
            && rows.every((r) => r.dropPct <= 5 + 1e-9 && Math.abs(r.currentA) <= r.ampacityA + 1e-9);
        return { result: result, rows: rows, blownCount: blownCount, closedCount: closedCount, activeCount: activeCount, allClosed: allClosed, allSound: allSound };
    }
    function solveRectifier(rectState) {
        const samples = Core.waveformSamples({ vRms: 220, freqHz: 50, cycles: 2, points: 240 });
        const vPeak = samples.vPeak;
        const fullWave = rectState.mode === 'full';
        const vRect = samples.v.map((v) => (fullWave ? Math.abs(v) : Math.max(0, v)));
        const tau = rectState.loadR * rectState.capUf * 1e-6;
        let output = vRect;
        if (rectState.filterOn) {
            let capV = vPeak;
            output = [];
            for (let k = 0; k < samples.t.length; k++) {
                const dt = k === 0 ? 0 : samples.t[k] - samples.t[k - 1];
                if (vRect[k] > capV) capV = vRect[k];
                else capV *= Math.exp(-dt / tau);
                output.push(capV);
            }
        }
        let sum = 0;
        let sumSq = 0;
        let minOut = Infinity;
        let maxOut = -Infinity;
        for (let k = 0; k < output.length; k++) {
            const v = output[k];
            sum += v;
            sumSq += v * v;
            if (v < minOut) minOut = v;
            if (v > maxOut) maxOut = v;
        }
        const n = output.length;
        const Vavg = n ? sum / n : 0;
        const VrmsOut = n ? Math.sqrt(sumSq / n) : 0;
        const ripplePkPk = maxOut - minOut;
        const rippleFactor = Vavg > 1e-9 ? Math.sqrt(Math.max(0, VrmsOut * VrmsOut - Vavg * Vavg)) / Vavg : 0;
        return {
            samples: samples, vPeak: vPeak, vRect: vRect, output: output, tau: tau,
            Vavg: Vavg, VrmsOut: VrmsOut, ripplePkPk: ripplePkPk, rippleFactor: rippleFactor,
            minOut: minOut, maxOut: maxOut, mode: rectState.mode, filterOn: rectState.filterOn,
            capUf: rectState.capUf, loadR: rectState.loadR
        };
    }
    // ---------------------------------------------------------------------
    // SVG builders — DC schematic
    // ---------------------------------------------------------------------
    const svgLine = (x1, y1, x2, y2, cls, extra) => s('line', Object.assign({ x1: x1, y1: y1, x2: x2, y2: y2, class: cls }, extra || {}));
    const svgText = (x, y, text, cls, extra) => s('text', Object.assign({ x: x, y: y, class: cls }, extra || {}), text);
    function buildSchematicSvg(dc, dcState) {
        const polRev = dcState.polarity < 0;
        const busV = dc.result.source.vTerminal;
        const srcState = polRev ? 'danger' : 'live';
        const svg = s('svg', {
            viewBox: '0 0 760 332',
            class: 'elv-dcac-schematic',
            role: 'img',
            'aria-label': '直流配电原理图：直流电源、正负母线、三路隔离开关与保险丝、负载及回路'
        });
        svg.appendChild(s('rect', { x: 4, y: 4, width: 752, height: 324, rx: 14, class: 'elv-dcac-sheet' }));
        // Source block
        svg.appendChild(s('rect', { x: 18, y: 104, width: 118, height: 132, rx: 10, class: 'elv-dcac-source', 'data-polarity': polRev ? 'reverse' : 'normal' }));
        svg.appendChild(svgText(77, 123, '直流电源', 'elv-dcac-t-meta', { 'text-anchor': 'middle', 'font-size': 9 }));
        svg.appendChild(svgText(77, 151, Number(dcState.sourceV) + ' V', 'elv-dcac-t-main', { 'text-anchor': 'middle', 'font-size': 21, 'font-weight': 700 }));
        svg.appendChild(svgText(77, 169, '内阻 0.05 Ω', 'elv-dcac-t-meta', { 'text-anchor': 'middle', 'font-size': 8.5 }));
        svg.appendChild(svgText(77, 191, polRev ? '极性反接' : '极性正常', polRev ? 'elv-dcac-t-danger' : 'elv-dcac-t-ok', { 'text-anchor': 'middle', 'font-size': 9.5, 'font-weight': 700 }));
        svg.appendChild(svgText(77, 213, polRev ? '母线负压供电' : '母线正压供电', 'elv-dcac-t-meta', { 'text-anchor': 'middle', 'font-size': 8.5 }));
        svg.appendChild(svgText(124, 149, polRev ? '−' : '+', polRev ? 'elv-dcac-t-danger' : 'elv-dcac-t-live', { 'text-anchor': 'middle', 'font-size': 14, 'font-weight': 700 }));
        svg.appendChild(svgText(124, 216, polRev ? '+' : '−', polRev ? 'elv-dcac-t-danger' : 'elv-dcac-t-live', { 'text-anchor': 'middle', 'font-size': 14, 'font-weight': 700 }));
        // Positive / negative bus rails
        svg.appendChild(s('path', { d: 'M136 140 H160 V46 H736', class: 'elv-dcac-wire elv-dcac-rail', 'data-state': srcState }));
        svg.appendChild(s('path', { d: 'M136 204 H160 V304 H736', class: 'elv-dcac-wire elv-dcac-rail', 'data-state': srcState }));
        svg.appendChild(svgText(166, 34, '直流母线 ' + (polRev ? '−' : '+') + ' ' + fixed(Math.abs(busV), 2) + ' V', 'elv-dcac-t-body', { 'font-size': 9.5, 'font-weight': 700 }));
        svg.appendChild(svgText(166, 322, '回路返回 ' + (polRev ? '+' : '−') + '（0 V 参考）', 'elv-dcac-t-meta', { 'font-size': 9 }));
        const colX = [286, 456, 626];
        dc.rows.forEach((row, index) => {
            const x = colX[index] != null ? colX[index] : 286 + index * 170;
            const closed = !!row.closed;
            const blown = !!row.blown;
            const live = closed && !blown;
            const flowState = polRev ? 'danger' : 'live';
            const upState = closed ? flowState : 'dead';
            const downState = live ? flowState : 'dead';
            // Top rail -> switch
            svg.appendChild(svgLine(x, 46, x, 64, 'elv-dcac-wire', { 'data-state': upState }));
            svg.appendChild(s('circle', { cx: x, cy: 64, r: 2.6, class: 'elv-dcac-contact', 'data-state': upState }));
            svg.appendChild(s('circle', { cx: x, cy: 80, r: 2.6, class: 'elv-dcac-contact', 'data-state': closed ? flowState : 'dead' }));
            if (closed) svg.appendChild(svgLine(x, 64, x, 80, 'elv-dcac-wire', { 'data-state': flowState }));
            else svg.appendChild(svgLine(x, 64, x + 10, 72, 'elv-dcac-wire', { 'data-state': 'dead' }));
            // Switch -> fuse
            svg.appendChild(svgLine(x, 80, x, 92, 'elv-dcac-wire', { 'data-state': upState }));
            const fuseState = blown ? 'blown' : (closed ? flowState : 'dead');
            svg.appendChild(s('rect', { x: x - 23, y: 92, width: 46, height: 16, rx: 3, class: 'elv-dcac-fuse', 'data-state': fuseState }));
            if (blown) {
                svg.appendChild(svgLine(x - 13, 95, x + 13, 105, 'elv-dcac-fuse-x'));
                svg.appendChild(svgLine(x + 13, 95, x - 13, 105, 'elv-dcac-fuse-x'));
            } else {
                svg.appendChild(svgLine(x, 92, x, 108, 'elv-dcac-wire', { 'data-state': upState }));
            }
            svg.appendChild(svgText(x + 28, 103, (blown ? '熔断 ' : '') + row.fuseA + ' A', blown ? 'elv-dcac-t-danger' : 'elv-dcac-t-body', { 'font-size': 8.5, 'font-weight': blown ? 700 : 500 }));
            // Fuse -> load
            svg.appendChild(svgLine(x, 108, x, 142, 'elv-dcac-wire', { 'data-state': downState }));
            svg.appendChild(svgText(x, 133, row.lengthM + ' m · ' + row.areaMm2 + ' mm²', 'elv-dcac-t-meta elv-dcac-wire-label', { 'text-anchor': 'middle', 'font-size': 8.2 }));
            // Load block
            const loadState = blown ? 'blown' : (live ? flowState : 'dead');
            svg.appendChild(s('rect', { x: x - 62, y: 142, width: 124, height: 62, rx: 9, class: 'elv-dcac-load', 'data-state': loadState }));
            const lampState = blown ? 'danger' : (live ? ((row.overloaded || row.dropPct > 5) ? 'warn' : 'ok') : 'off');
            svg.appendChild(s('circle', { cx: x - 48, cy: 156, r: 3.4, class: 'elv-dcac-lamp', 'data-state': lampState }));
            svg.appendChild(svgText(x + 4, 162, row.code + ' · ' + row.name, 'elv-dcac-t-main', { 'text-anchor': 'middle', 'font-size': 10.2, 'font-weight': 700 }));
            svg.appendChild(svgText(x, 178, '负载 ' + row.loadW + ' W', 'elv-dcac-t-body', { 'text-anchor': 'middle', 'font-size': 8.8 }));
            svg.appendChild(svgText(x, 192, '等效 R ' + fixed(row.loadR, 2) + ' Ω', 'elv-dcac-t-meta', { 'text-anchor': 'middle', 'font-size': 8.2 }));
            // Load -> bottom rail
            svg.appendChild(svgLine(x, 204, x, 304, 'elv-dcac-wire', { 'data-state': downState }));
            // Branch readings (offset to the right of the return wire)
            if (live) {
                svg.appendChild(svgText(x + 8, 224, '端电压 ' + fixed(row.nodeV, 2) + ' V', 'elv-dcac-t-main', { 'font-size': 9 }));
                const dropCls = (row.dropPct > 5 || row.overloaded) ? 'elv-dcac-t-warn' : 'elv-dcac-t-ok';
                svg.appendChild(svgText(x + 8, 240, '压降 ' + fixed(Math.abs(row.dropV), 2) + ' V · ' + fixed(row.dropPct, 1) + '%', dropCls, { 'font-size': 9, 'font-weight': 600 }));
                const curCls = row.overloaded ? 'elv-dcac-t-danger' : 'elv-dcac-t-body';
                svg.appendChild(svgText(x + 8, 256, 'I ' + fixed(Math.abs(row.currentA), 2) + ' A · 载流 ' + row.ampacityA + ' A', curCls, { 'font-size': 8.4 }));
            } else if (blown) {
                svg.appendChild(svgText(x + 8, 224, '熔断 · 输出 0 V', 'elv-dcac-t-danger', { 'font-size': 9, 'font-weight': 700 }));
                svg.appendChild(svgText(x + 8, 240, '保险丝 ' + row.fuseA + ' A 已动作', 'elv-dcac-t-danger', { 'font-size': 8.4 }));
                svg.appendChild(svgText(x + 8, 256, 'I 0.00 A', 'elv-dcac-t-meta', { 'font-size': 8.4 }));
            } else {
                svg.appendChild(svgText(x + 8, 224, '支路断开 · 0 V', 'elv-dcac-t-meta', { 'font-size': 9 }));
                svg.appendChild(svgText(x + 8, 240, '开关处于分闸位置', 'elv-dcac-t-meta', { 'font-size': 8.4 }));
                svg.appendChild(svgText(x + 8, 256, 'I 0.00 A', 'elv-dcac-t-meta', { 'font-size': 8.4 }));
            }
            // Interactive hotspots (wired in refreshDC). Stable aria-labels let focus be restored after re-render.
            const addHit = (rectAttrs, action, label, hint) => {
                const hit = s('rect', Object.assign({
                    class: 'elv-dcac-svg-hit',
                    'data-branch-action': action,
                    'data-branch': row.id,
                    role: 'button',
                    tabindex: '0',
                    'aria-label': label
                }, rectAttrs));
                hit.appendChild(s('title', {}, hint + '（点击或按 Enter 操作）'));
                svg.appendChild(hit);
            };
            addHit({ x: x - 18, y: 56, width: 44, height: 32, rx: 5 }, 'switch',
                row.code + ' 支路开关',
                '点击切换 ' + row.code + ' ' + row.name + ' 支路开关（当前' + (closed ? '闭合' : '断开') + '）');
            addHit({ x: x - 27, y: 88, width: 96, height: 24, rx: 5 }, 'fuse',
                row.code + ' 支路保险丝',
                '点击查看 ' + row.code + ' 支路保险丝（' + row.fuseA + ' A' + (blown ? '，已熔断' : '') + '）');
            addHit({ x: x - 62, y: 142, width: 124, height: 62, rx: 9 }, 'load',
                row.code + ' 支路负载预设',
                '点击切换 ' + row.code + ' ' + row.name + ' 负载功率（当前 ' + row.loadW + ' W）');
        });
        return svg;
    }

    // ---------------------------------------------------------------------
    // Oscilloscope hover / keyboard readout
    // ---------------------------------------------------------------------
    function scopePointInSvg(svg, evt, W, H) {
        const ctm = svg.getScreenCTM && svg.getScreenCTM();
        if (ctm && ctm.inverse && typeof DOMPoint !== 'undefined') {
            try {
                const pt = new DOMPoint(evt.clientX, evt.clientY).matrixTransform(ctm.inverse());
                return { x: pt.x, y: pt.y };
            } catch (_) {}
        }
        const rect = svg.getBoundingClientRect();
        return {
            x: ((evt.clientX - rect.left) / Math.max(1, rect.width)) * W,
            y: ((evt.clientY - rect.top) / Math.max(1, rect.height)) * H
        };
    }

    function signed(value, digits) {
        const v = Number(value) || 0;
        return (v < 0 ? '−' : '+') + fixed(Math.abs(v), digits);
    }

    function attachScopeHover(svg, opts) {
        const plot = opts.plot;
        const n = opts.n;
        if (!n || n < 2) return;
        const line = s('line', {
            x1: plot.x, y1: plot.y, x2: plot.x, y2: plot.y + plot.h,
            class: 'elv-dcac-scope-cursor-line'
        });
        const dots = opts.lines.map((item) => s('circle', {
            r: 3.6, cx: plot.x, cy: plot.y, class: 'elv-dcac-scope-cursor-dot', 'data-ch': item.key
        }));
        const tipBg = s('rect', { x: plot.x + 8, y: plot.y + 8, width: 292, height: 21, rx: 5, class: 'elv-dcac-scope-tip-bg' });
        const tipText = s('text', { x: plot.x + 16, y: plot.y + 22.5, class: 'elv-dcac-scope-tip-text' }, '');
        const layer = s('g', { class: 'elv-dcac-scope-cursor-layer', visibility: 'hidden', 'pointer-events': 'none' },
            line, ...dots, tipBg, tipText);
        svg.appendChild(layer);
        let current = -1;
        const hide = () => {
            layer.setAttribute('visibility', 'hidden');
            current = -1;
        };
        const show = (index) => {
            const i = Math.max(0, Math.min(n - 1, index));
            current = i;
            const x = plot.x + plot.w * (i / (n - 1));
            line.setAttribute('x1', x);
            line.setAttribute('x2', x);
            opts.lines.forEach((item, idx) => {
                const y = opts.yOf(item, item.values[i]);
                dots[idx].setAttribute('cx', x);
                dots[idx].setAttribute('cy', y);
            });
            tipText.textContent = opts.readout(i);
            layer.setAttribute('visibility', 'visible');
        };
        const hideIfOutside = (p) => {
            if (!p || p.x < plot.x || p.x > plot.x + plot.w || p.y < plot.y || p.y > plot.y + plot.h) {
                hide();
                return true;
            }
            return false;
        };
        svg.addEventListener('pointermove', (evt) => {
            const p = scopePointInSvg(svg, evt, opts.W, opts.H);
            if (hideIfOutside(p)) return;
            const frac = Math.max(0, Math.min(1, (p.x - plot.x) / plot.w));
            show(Math.round(frac * (n - 1)));
        });
        svg.addEventListener('pointerleave', hide);
        svg.addEventListener('pointerdown', (evt) => {
            const p = scopePointInSvg(svg, evt, opts.W, opts.H);
            if (hideIfOutside(p)) return;
            try { svg.focus({ preventScroll: true }); } catch (_) {}
            const frac = Math.max(0, Math.min(1, (p.x - plot.x) / plot.w));
            show(Math.round(frac * (n - 1)));
        });
        svg.addEventListener('keydown', (evt) => {
            if (evt.key === 'ArrowLeft' || evt.key === 'ArrowRight') {
                evt.preventDefault();
                const base = current < 0 ? Math.floor((n - 1) / 2) : current;
                const step = (evt.key === 'ArrowRight' ? 1 : -1) * (evt.shiftKey ? 10 : 1);
                show(base + step);
            } else if (evt.key === 'Home') {
                evt.preventDefault();
                show(0);
            } else if (evt.key === 'End') {
                evt.preventDefault();
                show(n - 1);
            } else if (evt.key === 'Escape') {
                hide();
            }
        });
        svg.addEventListener('blur', hide);
    }
    // ---------------------------------------------------------------------
    // SVG builders — oscilloscope traces
    // ---------------------------------------------------------------------
    function appendScopeGrid(svg, plot, y0) {
        const cols = 8;
        const rows = 8;
        for (let c = 0; c <= cols; c++) {
            const x = plot.x + (plot.w * c) / cols;
            svg.appendChild(s('line', { x1: x, y1: plot.y, x2: x, y2: plot.y + plot.h, class: 'elv-dcac-scope-grid' }));
        }
        for (let r = 0; r <= rows; r++) {
            const y = plot.y + (plot.h * r) / rows;
            const isZero = Math.abs(y - y0) < 0.5;
            svg.appendChild(s('line', { x1: plot.x, y1: y, x2: plot.x + plot.w, y2: y, class: isZero ? 'elv-dcac-zero' : 'elv-dcac-scope-grid' }));
        }
    }
    function timeLabels(totalT) {
        const out = [];
        for (let k = 0; k <= 8; k += 2) {
            out.push({ frac: k / 8, text: fmtMs(((totalT * k) / 8) * 1000) });
        }
        return out;
    }
    function buildWaveScopeSvg(w, power, st) {
        const W = 680;
        const Hgt = 300;
        const plot = { x: 54, y: 22, w: 610, h: 240 };
        const y0 = plot.y + plot.h / 2;
        const amp = 120;
        const vPeak = Math.max(1e-9, w.vPeak || 1);
        const iPeak = Math.max(1e-9, w.iPeak || 1);
        const totalT = (w.period || 0.02) * 2;
        const svg = s('svg', {
            viewBox: '0 0 ' + W + ' ' + Hgt,
            class: 'elv-dcac-scope-svg',
            role: 'img',
            'aria-label': '双通道示波器：两个周期交流电压与电流波形，电压峰值 ' + fixed(w.vPeak, 1) + ' V，电流峰值 ' + fixed(w.iPeak, 1) + ' A'
        });
        svg.appendChild(s('rect', { x: plot.x, y: plot.y, width: plot.w, height: plot.h, class: 'elv-dcac-scope-frame' }));
        appendScopeGrid(svg, plot, y0);
        // Vertical channel annotations (each channel normalised to its own peak)
        svg.appendChild(svgText(48, 34, '+' + fixed(w.vPeak, 0) + ' V', 'elv-dcac-t-v', { 'text-anchor': 'end', 'font-size': 8.5 }));
        svg.appendChild(svgText(48, 46, '+' + fixed(w.iPeak, 1) + ' A', 'elv-dcac-t-i', { 'text-anchor': 'end', 'font-size': 8.5 }));
        svg.appendChild(svgText(48, y0 + 3, '0', 'elv-dcac-t-body', { 'text-anchor': 'end', 'font-size': 8.5 }));
        svg.appendChild(svgText(48, 244, '−' + fixed(w.vPeak, 0) + ' V', 'elv-dcac-t-v', { 'text-anchor': 'end', 'font-size': 8.5 }));
        svg.appendChild(svgText(48, 256, '−' + fixed(w.iPeak, 1) + ' A', 'elv-dcac-t-i', { 'text-anchor': 'end', 'font-size': 8.5 }));
        // Time axis
        timeLabels(totalT).forEach((tick) => {
            const x = plot.x + plot.w * tick.frac;
            const anchor = tick.frac === 0 ? 'start' : (tick.frac === 1 ? 'end' : 'middle');
            svg.appendChild(svgText(x, plot.y + plot.h + 16, tick.text, 'elv-dcac-t-meta', { 'text-anchor': anchor, 'font-size': 8.5 }));
        });
        svg.appendChild(svgText(plot.x + plot.w, plot.y + plot.h + 30, 't / ms · 2 周期', 'elv-dcac-t-meta', { 'text-anchor': 'end', 'font-size': 8 }));
        // Traces
        const n = w.t.length;
        const vPts = [];
        const iPts = [];
        for (let k = 0; k < n; k++) {
            const x = plot.x + (plot.w * k) / (n - 1);
            const yv = y0 - (w.v[k] / vPeak) * amp;
            vPts.push(x.toFixed(1) + ',' + yv.toFixed(1));
            if (w.i) {
                const yi = y0 - (w.i[k] / iPeak) * amp;
                iPts.push(x.toFixed(1) + ',' + yi.toFixed(1));
            }
        }
        svg.appendChild(s('polyline', { points: vPts.join(' '), class: 'elv-dcac-trace elv-dcac-trace-v' }));
        if (iPts.length) svg.appendChild(s('polyline', { points: iPts.join(' '), class: 'elv-dcac-trace elv-dcac-trace-i' }));
        svg.setAttribute('tabindex', '0');
        svg.setAttribute('class', 'elv-dcac-scope-svg elv-dcac-scope-interactive');
        svg.setAttribute('aria-label', '双通道示波器：两个周期交流电压与电流波形；悬停或聚焦后用左右方向键查看任意时刻读数');
        const lines = [{ key: 'v', values: w.v }];
        if (w.i) lines.push({ key: 'i', values: w.i });
        attachScopeHover(svg, {
            plot: plot, W: W, H: Hgt, n: n, lines: lines,
            yOf: (item, val) => y0 - (val / (item.key === 'v' ? vPeak : iPeak)) * amp,
            readout: (index) => {
                const tMs = (w.t[index] || 0) * 1000;
                let text = 't ' + fixed(tMs, 1) + ' ms · CH1 ' + signed(w.v[index], 1) + ' V';
                if (w.i) text += ' · CH2 ' + signed(w.i[index], 2) + ' A';
                return text;
            }
        });
        return svg;
    }
    function buildRectScopeSvg(rect, st) {
        const W = 680;
        const Hgt = 300;
        const plot = { x: 54, y: 22, w: 610, h: 240 };
        const y0 = plot.y + plot.h / 2;
        const fullScale = 350;
        const yOf = (v) => y0 - (v / fullScale) * (plot.h / 2);
        const w = rect.samples;
        const totalT = (w.period || 0.02) * 2;
        const svg = s('svg', {
            viewBox: '0 0 ' + W + ' ' + Hgt,
            class: 'elv-dcac-scope-svg',
            role: 'img',
            'aria-label': '整流滤波示波器：输入 220 Vrms 正弦波与' + (st.mode === 'full' ? '全波' : '半波') + '整流' + (st.filterOn ? '电容滤波' : '未滤波') + '输出波形'
        });
        svg.appendChild(s('rect', { x: plot.x, y: plot.y, width: plot.w, height: plot.h, class: 'elv-dcac-scope-frame' }));
        appendScopeGrid(svg, plot, y0);
        // Voltage axis labels (±350 V full scale, 87.5 V per division)
        [0, 2, 4, 6, 8].forEach((row) => {
            const val = fullScale * (1 - row / 4);
            const y = plot.y + (plot.h * row) / 8;
            const label = val === 0 ? '0' : (val > 0 ? '+' : '−') + Math.abs(val) + ' V';
            svg.appendChild(svgText(48, y + 3, label, row === 4 ? 'elv-dcac-t-body' : 'elv-dcac-t-meta', { 'text-anchor': 'end', 'font-size': 8.5 }));
        });
        timeLabels(totalT).forEach((tick) => {
            const x = plot.x + plot.w * tick.frac;
            const anchor = tick.frac === 0 ? 'start' : (tick.frac === 1 ? 'end' : 'middle');
            svg.appendChild(svgText(x, plot.y + plot.h + 16, tick.text, 'elv-dcac-t-meta', { 'text-anchor': anchor, 'font-size': 8.5 }));
        });
        svg.appendChild(svgText(plot.x + plot.w, plot.y + plot.h + 30, 't / ms · 2 周期', 'elv-dcac-t-meta', { 'text-anchor': 'end', 'font-size': 8 }));
        const n = w.t.length;
        const inPts = [];
        const outPts = [];
        for (let k = 0; k < n; k++) {
            const x = plot.x + (plot.w * k) / (n - 1);
            inPts.push(x.toFixed(1) + ',' + yOf(w.v[k]).toFixed(1));
            outPts.push(x.toFixed(1) + ',' + yOf(rect.output[k]).toFixed(1));
        }
        svg.appendChild(s('polyline', { points: inPts.join(' '), class: 'elv-dcac-trace elv-dcac-trace-in' }));
        svg.appendChild(s('polyline', { points: outPts.join(' '), class: 'elv-dcac-trace elv-dcac-trace-out' }));
        svg.setAttribute('tabindex', '0');
        svg.setAttribute('class', 'elv-dcac-scope-svg elv-dcac-scope-interactive');
        svg.setAttribute('aria-label', '整流滤波示波器：输入正弦与整流输出波形；悬停或聚焦后用左右方向键查看任意时刻读数');
        attachScopeHover(svg, {
            plot: plot, W: W, H: Hgt, n: n,
            lines: [{ key: 'in', values: w.v }, { key: 'out', values: rect.output }],
            yOf: (item, val) => yOf(val),
            readout: (index) => 't ' + fixed((w.t[index] || 0) * 1000, 1) + ' ms · 输入 ' + signed(w.v[index], 1)
                + ' V · 输出 ' + signed(rect.output[index], 1) + ' V'
        });
        return svg;
    }
    function waveScopeNode(w, power, st) {
        const head = h('div', { class: 'elv-scope-head' },
            h('span', { class: 'elv-scope-title' }, icon('fa-solid fa-wave-square'), '双通道示波器 · 电压 / 电流'),
            h('span', { class: 'elv-dcac-scope-meta' }, st.freqHz + ' Hz · 2 周期 · ' + fixed(((w.period || 0.02) * 2) * 1000, 1) + ' ms'));
        const foot = h('div', { class: 'elv-scope-foot elv-dcac-scope-foot' },
            h('span', { class: 'elv-scope-legend' }, h('span', { class: 'elv-dcac-swatch-line', 'data-ch': 'v' }), 'CH1 电压 ', h('strong', {}, fixed(st.vRms, 0) + ' Vrms · ' + fixed(w.vPeak, 1) + ' Vpk')),
            h('span', { class: 'elv-scope-legend' }, h('span', { class: 'elv-dcac-swatch-line', 'data-ch': 'i' }), 'CH2 电流 ', h('strong', {}, fixed(st.iRms, 1) + ' Arms · ' + fixed(w.iPeak, 1) + ' Apk')),
            h('span', { class: 'elv-scope-legend' }, '滞后 ', h('strong', {}, fixed(power.angleDeg, 1) + '°')),
            h('span', { class: 'elv-scope-legend' }, '刻度 ', h('strong', {}, fixed(w.vPeak / 4, 1) + ' V/格 · ' + fixed(w.iPeak / 4, 2) + ' A/格')));
        return h('div', { class: 'elv-scope elv-dcac-scope' }, head, h('div', { class: 'elv-dcac-scope-body' }, buildWaveScopeSvg(w, power, st)), foot);
    }
    function rectScopeNode(rect, st) {
        const modeText = st.mode === 'full' ? '全波整流' : '半波整流';
        const filterText = st.filterOn ? '电容滤波 ' + st.capUf + ' µF' : '未滤波';
        const head = h('div', { class: 'elv-scope-head' },
            h('span', { class: 'elv-scope-title' }, icon('fa-solid fa-wave-square'), '示波器 · 输入交流 / 整流输出'),
            h('span', { class: 'elv-dcac-scope-meta' }, modeText + ' · ' + filterText + ' · 220 Vrms / 50 Hz'));
        const foot = h('div', { class: 'elv-scope-foot elv-dcac-scope-foot' },
            h('span', { class: 'elv-scope-legend' }, h('span', { class: 'elv-dcac-swatch-line', 'data-ch': 'in' }), '输入正弦 ', h('strong', {}, '311.1 Vpk')),
            h('span', { class: 'elv-scope-legend' }, h('span', { class: 'elv-dcac-swatch-line', 'data-ch': 'out' }), '输出 ', h('strong', {}, modeText + ' · ' + filterText)),
            h('span', { class: 'elv-scope-legend' }, 'Vavg ', h('strong', {}, fixed(rect.Vavg, 1) + ' V')),
            h('span', { class: 'elv-scope-legend' }, '纹波系数 ', h('strong', {}, fixed(rect.rippleFactor * 100, 2) + '%')));
        return h('div', { class: 'elv-scope elv-dcac-scope' }, head, h('div', { class: 'elv-dcac-scope-body' }, buildRectScopeSvg(rect, st)), foot);
    }
    // ---------------------------------------------------------------------
    // Module registration
    // ---------------------------------------------------------------------
    Lab.registerModule({
        id: 'dcac',
        name: '交直流电路 · 直流配电与示波器',
        shortName: '交直流',
        subtitle: '直流配电 · 示波器 · 整流',
        icon: 'fa-solid fa-wave-square',
        tagline: '调试 24V 直流配电的压降与熔断保护，在双通道示波器上观察交流电压电流相位，并分析整流滤波后的纹波系数。',
        notes: NOTES,
        mount: function (host, ctx) {
            const state = {
                view: 'dc',
                subView: 'wave',
                missionId: 'dc-01',
                dc: dcDefaults(),
                ac: acDefaults(),
                failure: false,
                passLogged: {},
                failLogged: {},
                lastBlown: {},
                dcInitialized: false,
                dcResult: null,
                rectResult: null,
                waveResult: null,
                explore: { waveAdjusted: false, modeChanged: false, filterUsed: false }
            };
            const root = h('div', { class: 'elv-module elv-dcac-root' });
            host.appendChild(root);
            let alive = true;
            let renderTimer = null;
            let ui = { branchPills: {} };
            // Form controls fire change on blur/select; defer full re-render one tick
            // so the focused/active node is not removed during its own event.
            function scheduleRender() {
                if (!alive || renderTimer) return;
                renderTimer = setTimeout(() => {
                    renderTimer = null;
                    if (alive) renderAll();
                }, 0);
            }
            function cancelScheduledRender() {
                if (renderTimer) {
                    clearTimeout(renderTimer);
                    renderTimer = null;
                }
            }
            const wasmSolver = (n, a, b) => {
                const res = ctx.engine.solveLinear(n, a, b);
                if (!res || !res.ok) throw new Error((res && res.error) || 'solveLinear failed');
                return res.x;
            };
            function findBranch(id) {
                return state.dc.branches.find((b) => b.id === id) || null;
            }
            // ---------------- Scenarios ----------------
            function applyScenario(id) {
                cancelScheduledRender();
                const missionId = id || state.missionId;
                state.missionId = missionId;
                delete state.passLogged[missionId];
                delete state.failLogged[missionId];
                state.failure = false;
                state.lastBlown = {};
                state.dcInitialized = false;
                state.dcResult = null;
                state.rectResult = null;
                state.waveResult = null;
                state.explore = { waveAdjusted: false, modeChanged: false, filterUsed: false };
                state.dc = dcDefaults();
                state.ac = acDefaults();
                if (missionId === 'dc-01') { state.view = 'dc'; }
                else { state.view = 'ac'; state.subView = missionId === 'ac-01' ? 'rect' : 'wave'; }
            }
            function selectMission(id) {
                if (id !== 'dc-01' && id !== 'ac-01' && id !== 'ac-sandbox') return;
                applyScenario(id);
                ctx.log('切换任务：' + id, { code: 'DCAC-MISSION', level: 'info' });
                renderAll();
            }
            function resetCurrentMission() {
                applyScenario(state.missionId);
                ctx.log('已重置任务场景：' + state.missionId, { code: 'RESET', level: 'info' });
                renderAll();
            }
            // ---------------- Navigation & control handlers ----------------
            function missionForView(view, sub) {
                if (view === 'dc') return 'dc-01';
                return sub === 'rect' ? 'ac-01' : 'ac-sandbox';
            }
            function adoptMissionForView() {
                const target = missionForView(state.view, state.subView);
                if (target !== state.missionId) {
                    state.missionId = target;
                    delete state.passLogged[target];
                    delete state.failLogged[target];
                    state.failure = false;
                }
            }
            function switchView(view) {
                if (state.view === view) return;
                state.view = view;
                adoptMissionForView();
                ctx.log('切换至「' + (view === 'dc' ? '24V 直流配电' : '交流波形与整流') + '」', { code: 'VIEW', level: 'info' });
                renderAll();
            }
            function switchSubView(sub) {
                if (state.subView === sub) return;
                state.subView = sub;
                if (state.view === 'ac') adoptMissionForView();
                ctx.log('切换至「' + (sub === 'wave' ? '交流波形' : '整流滤波') + '」', { code: 'VIEW', level: 'info' });
                renderAll();
            }
            function onSourceV(val) {
                const v = Number(val);
                if (state.dc.sourceV === v) return;
                state.dc.sourceV = v; ctx.log('母线电压切换为 ' + v + ' V', { code: 'DC-SRC', level: 'info' });
                scheduleRender();
            }
            function onPolarity(val) {
                const p = Number(val) === -1 ? -1 : 1;
                if (state.dc.polarity === p) return;
                state.dc.polarity = p;
                ctx.log(p < 0 ? '电源极性切换为反接' : '电源极性恢复正常', { code: 'POLARITY', level: p < 0 ? 'danger' : 'ok' });
                scheduleRender();
            }
            function branchChange(id, apply, message, code, level) {
                const b = findBranch(id);
                if (!b) return;
                apply(b);
                ctx.log(b.code + ' 支路' + message(b), { code: code, level: level || 'info' });
                scheduleRender();
            }
            function onBranchClosed(id, checked) { branchChange(id, (b) => { b.closed = Boolean(checked); }, (b) => (b.closed ? '闭合' : '断开'), 'DC-SW', checked ? 'info' : 'warn'); }
            function onBranchLoad(id, loadW) { branchChange(id, (b) => { b.loadW = loadW; }, () => '负载预设改为 ' + loadW + ' W', 'DC-LOAD'); }
            function onBranchArea(id, areaMm2) { branchChange(id, (b) => { b.areaMm2 = areaMm2; }, () => '导线截面改为 ' + areaMm2 + ' mm²（载流 ' + Core.ampacityFor(areaMm2).ampacity + ' A）', 'DC-WIRE'); }
            function onBranchFuse(id, fuseA) { branchChange(id, (b) => { b.fuseA = fuseA; }, () => '保险丝更换为 ' + fuseA + ' A', 'DC-FUSE'); }
            function onWaveVrms(val) {
                const v = Number(val);
                if (state.ac.wave.vRms === v) return;
                state.ac.wave.vRms = v; state.explore.waveAdjusted = true;
                ctx.log('电压有效值设为 ' + v + ' V', { code: 'AC-WAVE', level: 'info' });
                scheduleRender();
            }
            function onWaveFreq(val) {
                const v = Number(val);
                if (state.ac.wave.freqHz === v) return;
                state.ac.wave.freqHz = v;
                state.explore.waveAdjusted = true;
                ctx.log('频率切换为 ' + v + ' Hz', { code: 'AC-WAVE', level: 'info' });
                scheduleRender();
            }
            function onRectMode(mode) {
                if (state.ac.rect.mode === mode) return;
                state.ac.rect.mode = mode;
                state.explore.modeChanged = true;
                ctx.log('整流方式切换为' + (mode === 'full' ? '全波整流' : '半波整流'), { code: 'AC-MODE', level: 'info' });
                scheduleRender();
            }
            function onRectFilter(checked) {
                state.ac.rect.filterOn = Boolean(checked);
                if (state.ac.rect.filterOn) state.explore.filterUsed = true;
                ctx.log(state.ac.rect.filterOn ? '滤波电容已启用（' + state.ac.rect.capUf + ' µF）' : '滤波电容已关闭', { code: 'FILTER', level: state.ac.rect.filterOn ? 'ok' : 'warn' });
                scheduleRender();
            }
            function onRectCap(capUf) {
                state.ac.rect.capUf = capUf;
                ctx.log('滤波电容改为 ' + capUf + ' µF', { code: 'AC-RECT', level: 'info' });
                scheduleRender();
            }
            // ---------------- Mission builders ----------------
            function branchStatus(row) {
                if (!row.closed) return { text: '断开', tone: 'default' };
                if (row.blown) return { text: '熔断', tone: 'danger' };
                if (state.dc.polarity < 0) return { text: '极性反接', tone: 'danger' };
                if (row.overloaded) return { text: '导线过载', tone: 'danger' };
                if (row.dropPct > 5) return { text: row.dropPct > 10 ? '压降 >10%' : '压降 >5%', tone: 'warn' };
                return { text: '正常', tone: 'ok' };
            }
            function buildDcMission(dc) {
                const cam = dc.rows.find((r) => r.code === 'B') || null;
                const heater = dc.rows.find((r) => r.code === 'C') || null;
                const failed = !!state.failure;
                const camOk = Boolean(cam && cam.closed && !cam.blown && cam.dropPct <= 5 + 1e-9);
                const heaterOk = Boolean(heater && heater.closed && !heater.blown && !heater.overloaded);
                const voltageOk = state.dc.sourceV === 24;
                const allOk = Boolean(dc.allSound) && voltageOk;
                const camDetail = !cam ? '等待求解'
                    : cam.blown ? '保险丝熔断（' + cam.fuseA + ' A），摄像头失电'
                        : !cam.closed ? '支路断开：请闭合摄像头支路'
                            : cam.dropPct > 5 ? '当前压降 ' + fixed(cam.dropPct, 1) + '%（' + fixed(Math.abs(cam.dropV), 2) + ' V）：缩短线长、增大线径或恢复 24 V 母线'
                                : '压降 ' + fixed(cam.dropPct, 2) + '%（' + fixed(Math.abs(cam.dropV), 2) + ' V），端电压 ' + fixed(Math.abs(cam.nodeV), 2) + ' V' + (cam.overloaded ? '；导线过载' : '');
                const heaterDetail = !heater ? '等待求解'
                    : heater.blown ? '电流超过 ' + heater.fuseA + ' A 额定，保险丝已熔断：更换更大额定保险丝或降低负载'
                        : !heater.closed ? '支路断开：请闭合加热器支路'
                            : heater.overloaded ? '电流 ' + fixed(Math.abs(heater.currentA), 2) + ' A 超过导线载流量 ' + heater.ampacityA + ' A：增大线径或降低负载'
                                : '电流 ' + fixed(Math.abs(heater.currentA), 2) + ' A ≤ ' + heater.ampacityA + ' A，保险丝 ' + heater.fuseA + ' A 完好';
                const steps = [
                    { label: '摄像头支路压降 ≤ 5%', done: camOk, detail: camDetail },
                    { label: '加热器支路不熔断且导线不过载', done: heaterOk, detail: heaterDetail },
                    { label: '24V 母线：三条支路正常供电且无告警', done: allOk, detail: !voltageOk ? 'DC-01 为 24V 直流配电任务：请把电源电压切回 24 V（当前 ' + state.dc.sourceV + ' V）' : (allOk ? '三路闭合、24 V 母线、保护完好、无告警且压降均在 5% 内' : (dc.allClosed ? '仍需消除告警、压降或导线过载问题' : '需闭合全部三条支路并消除告警')) }
                ];
                let status = 'active';
                let score = null;
                if (failed) { status = 'failed'; score = 0; }
                else if (steps.every((step) => step.done)) { status = 'passed'; score = 100; }
                if (status === 'active') {
                    const activeIndex = steps.findIndex((step) => !step.done);
                    if (activeIndex >= 0) steps[activeIndex].active = true;
                }
                return {
                    code: 'DC-01', title: '24V 直流配电调试',
                    objective: '24V 直流配电柜带路由器、摄像头与加热器三路负载：消除摄像头支路压降超限与加热器熔断，使全部支路安全运行。',
                    steps: steps,
                    hints: [
                        '摄像头支路 80 m / 0.5 mm² 电阻过大：增大导线截面（如 2.5 mm²）或缩短线长，把压降降到 5% 以内。',
                        '加热器 180 W 在 24 V 下电流超过 7 A，5 A 保险丝会熔断：可更换 10 A 保险丝（2.5 mm² 导线载流 20 A）或降低加热器功率档位。',
                        '全部支路闭合、保险丝完好、无告警，且每条支路压降 ≤ 5%、电流不超过导线载流量时任务通过；DC-01 固定为 24V 母线，切到 12V/48V 不会通过。',
                        '电源极性反接且支路带电属于安全违规，任务直接判失败并需要重置后重试。'
                    ],
                    status: status, score: score,
                    summary: failed
                        ? '安全违规：电源极性反接且支路带电，可能损坏负载设备；请重置任务后重新调试。'
                        : status === 'passed'
                            ? '三路负载压降均 ≤ 5%、导线不过载、保险丝完好且无告警，24V 直流配电调试完成。'
                            : '根据支路端电压、电流与压降读数调整线长、线径、保险丝或负载，使电流、压降和保护均在允许范围内。'
                };
            }
            function buildAcMission(rect) {
                const st = state.ac.rect;
                const full = st.mode === 'full';
                const filtered = !!st.filterOn;
                const loadOk = Math.abs(st.loadR - 100) < 1e-6;
                const ripplePct = rect.rippleFactor * 100;
                const rippleOk = filtered && rect.rippleFactor < 0.10 && loadOk;
                const steps = [
                    { label: '选择全波整流', done: full, detail: full ? '已选择全波桥式整流，正负半周均被利用' : '当前为半波整流：只利用正半周，输出脉动较大' },
                    { label: '启用滤波电容', done: filtered, detail: filtered ? '滤波电容 ' + st.capUf + ' µF · τ = R·C = ' + fixed(rect.tau, 4) + ' s' : '滤波未启用：输出随整流波形脉动' },
                    { label: '100 Ω 负载输出纹波系数 < 10%', done: rippleOk, detail: !loadOk ? '请把负载电阻保持在 100 Ω（当前 ' + fixed(st.loadR, 0) + ' Ω）；本任务按 100 Ω 标定' : (filtered ? '当前纹波系数 ' + fixed(ripplePct, 2) + '%' + (rippleOk ? '，满足目标' : '，高于 10%：可增大电容至 470 µF / 1000 µF') : '需先启用滤波电容') }
                ];
                const passed = steps.every((step) => step.done);
                if (!passed) {
                    const activeIndex = steps.findIndex((step) => !step.done);
                    if (activeIndex >= 0) steps[activeIndex].active = true;
                }
                return {
                    code: 'AC-01', title: '整流滤波与纹波达标',
                    objective: '将半波整流改为全波整流并加入滤波电容，使 100 Ω 负载上的输出纹波系数降到 10% 以下。',
                    steps: steps,
                    hints: [
                        '先把整流方式从半波切到全波，利用输入正负两个半周。',
                        '开启滤波电容后输出被抬升到接近峰值；100 µF 在 100 Ω 负载下纹波系数仍高于 10%。',
                        '将电容换到 470 µF 或 1000 µF（负载保持 100 Ω），即可把纹波系数降到 10% 以下；100 µF 即使把负载增到 200 Ω 仍略高于 10%。'
                    ],
                    status: passed ? 'passed' : 'active', score: passed ? 100 : null,
                    summary: passed
                        ? '全波整流 + ' + st.capUf + ' µF 电容滤波后纹波系数 ' + fixed(ripplePct, 2) + '%，满足 < 10% 目标。'
                        : '按步骤切换全波整流、启用滤波电容，并比较不同容值与负载下的纹波系数。'
                };
            }
            function buildSandboxMission() {
                const ex = state.explore;
                const steps = [
                    { label: '在交流波形视图调节电压、电流或功率因数', done: !!ex.waveAdjusted, detail: ex.waveAdjusted ? '已观察参数变化对波形与 P/Q/S 的影响' : '切换到交流波形视图，调节 Vrms、Irms 或 PF' },
                    { label: '切换半波 / 全波整流方式', done: !!ex.modeChanged, detail: ex.modeChanged ? '已对比半波与全波输出差异' : '在整流滤波视图切换半波/全波整流' },
                    { label: '启用滤波电容并比较纹波变化', done: !!ex.filterUsed, detail: ex.filterUsed ? '已开启滤波电容并观察纹波系数变化' : '在整流滤波视图打开「启用滤波电容」' }
                ];
                const allDone = ex.waveAdjusted && ex.modeChanged && ex.filterUsed;
                return {
                    code: 'LAB', title: '自由实验（无评分）',
                    objective: '自由操作直流配电、交流波形与整流滤波全部控件，探索压降、保险丝、相位与纹波之间的关系；本任务不计分。',
                    steps: steps,
                    hints: [
                        '交流波形视图中把 PF 从 1.00 调到 0.50，观察电流滞后角与无功功率 Q 的变化。',
                        '整流视图中对比 100 µF 与 1000 µF 滤波电容在 100 Ω 负载下的纹波系数。',
                        '直流视图中尝试不同线径、线长、保险丝与负载组合，观察压降、载流量与熔断判定。'
                    ],
                    status: 'active', score: null,
                    summary: allDone
                        ? '三项典型工况均已体验；可继续尝试不同电压、电容与负载组合，观察读数与波形变化。'
                        : '自由实验无评分：可依次体验交流波形调节、半波/全波切换与电容滤波，并随时切换到直流配电台探索。'
                };
            }
            function updateMission() {
                let mission;
                if (state.missionId === 'dc-01') {
                    const dc = state.dcResult || solveDc(state.dc, wasmSolver);
                    state.dcResult = dc;
                    mission = buildDcMission(dc);
                } else if (state.missionId === 'ac-01') {
                    const rect = state.rectResult || solveRectifier(state.ac.rect);
                    state.rectResult = rect;
                    mission = buildAcMission(rect);
                } else mission = buildSandboxMission();
                mission.list = MISSION_LIST;
                mission.currentId = state.missionId;
                mission.onSelect = selectMission;
                mission.onReset = resetCurrentMission;
                if (mission.status === 'passed' && !state.passLogged[state.missionId]) {
                    state.passLogged[state.missionId] = true;
                    ctx.log('任务完成：' + mission.code + ' ' + mission.title + '（100 分）', { code: 'DCAC-PASS', level: 'ok' });
                    ctx.toast('任务完成：' + mission.title, 'ok');
                }
                if (mission.status === 'failed' && !state.failLogged[state.missionId]) {
                    state.failLogged[state.missionId] = true;
                    ctx.log('安全违规：电源极性反接且支路带电，任务判定失败（0 分），请重置任务。', { code: 'SAFETY', level: 'danger' });
                    ctx.toast('安全违规：极性反接带电，任务失败，请重置', 'danger');
                }
                ctx.setMission(mission);
            }
            // ---------------- DC view rendering & refresh ----------------
            function buildDcTable(dc) {
                const columns = ['支路', '状态', '负载', '端电压', '电流', '功率', '压降', '载流量', '保险丝'];
                const head = h('thead', {}, h('tr', {}, columns.map((col) => h('th', {}, col))));
                const rows = dc.rows.map((row) => {
                    const bs = branchStatus(row);
                    const live = row.closed && !row.blown;
                    const tone = (bs.tone === 'danger' || bs.tone === 'warn') ? bs.tone : null;
                    return h('tr', { 'data-tone': tone },
                        h('td', {}, h('span', { class: 'elv-dcac-branch-name' }, row.code + ' · ' + row.name, h('small', {}, row.lengthM + ' m · ' + row.areaMm2 + ' mm²'))),
                        h('td', {}, pill(bs.text, bs.tone)),
                        h('td', {}, row.loadW + ' W'),
                        h('td', {}, fixed(live ? row.nodeV : 0, 2) + ' V'),
                        h('td', {}, fixed(live ? row.currentA : 0, 2) + ' A'),
                        h('td', {}, fixed(live ? row.powerW : 0, 1) + ' W'),
                        h('td', {}, live ? fixed(Math.abs(row.dropV), 2) + ' V (' + fixed(row.dropPct, 1) + '%)' : '—'),
                        h('td', {}, row.ampacityA + ' A'),
                        h('td', {}, row.fuseA + ' A · ' + (row.blown ? '熔断' : (row.closed ? '完好' : '断开')))
                    );
                });
                return h('div', { class: 'elv-table-wrap' }, h('table', { class: 'elv-table elv-dcac-table' }, head, h('tbody', {}, rows)));
            }
            function buildBranchCard(b) {
                const meta = metaForBranch(b.id);
                const statusPill = pill('检查中', 'default');
                ui.branchPills[b.id] = statusPill;
                const closedToggle = H.toggleField({ label: '支路闭合', checked: b.closed, onChange: (checked) => onBranchClosed(b.id, checked) });
                const loadField = H.selectField({
                    label: b.code + ' 负载功率预设', value: String(b.loadW),
                    options: meta.loads.map((w) => ({ value: String(w), label: w + ' W' })),
                    onChange: (val) => onBranchLoad(b.id, Number(val)), hint: '按当前母线电压折算等效电阻'
                });
                const areaField = H.selectField({
                    label: b.code + ' 导线截面', value: String(b.areaMm2),
                    options: AREA_OPTIONS.map((a) => ({ value: String(a), label: a + ' mm² · 载流 ' + Core.ampacityFor(a).ampacity + ' A' })),
                    onChange: (val) => onBranchArea(b.id, Number(val))
                });
                const fuseField = H.selectField({
                    label: b.code + ' 保险丝额定', value: String(b.fuseA),
                    options: FUSE_OPTIONS.map((f) => ({ value: String(f), label: f + ' A' })),
                    onChange: (val) => onBranchFuse(b.id, Number(val)), hint: '超过额定即熔断（保护导线）'
                });
                let numInput = null;
                const lenRange = H.rangeField({
                    label: '线缆长度（1–150 m）', min: 1, max: 150, step: 1, value: b.lengthM,
                    format: (v) => v + ' m',
                    onInput: (v) => {
                        b.lengthM = v;
                        if (numInput) numInput.value = String(v);
                        refreshDC();
                    }
                });
                lenRange.input.addEventListener('change', () => {
                    ctx.log(b.code + ' 支路线长设为 ' + b.lengthM + ' m', { code: 'DC-WIRE', level: 'info' });
                });
                numInput = h('input', {
                    type: 'number', class: 'elv-input elv-dcac-num', min: 1, max: 150, step: 1, value: b.lengthM,
                    'aria-label': b.code + ' 支路线长（米）',
                    onchange: (event) => {
                        const raw = Number(event.target.value);
                        const v = Number.isFinite(raw) ? Math.max(1, Math.min(150, Math.round(raw))) : b.lengthM;
                        b.lengthM = v;
                        event.target.value = String(v);
                        ctx.log(b.code + ' 支路线长设为 ' + v + ' m', { code: 'DC-WIRE', level: 'info' });
                        scheduleRender();
                    }
                });
                const lenWrap = h('div', { class: 'elv-dcac-len' }, lenRange.el,
                    h('div', { class: 'elv-dcac-len-num' }, numInput, h('span', {}, 'm')));
                return H.card('支路 ' + b.code + ' · ' + b.name, statusPill, closedToggle.el, loadField.el, lenWrap, areaField.el, fuseField.el);
            }
            function renderDcView() {
                const stage = h('div', { class: 'elv-dcac-stage' });
                const legendItem = (kind, text) => h('span', { class: 'elv-dcac-legend-item' }, h('span', { class: 'elv-dcac-swatch', 'data-kind': kind }), text);
                ui.schematicHost = h('div', { class: 'elv-dcac-svg-wrap' });
                const legend = h('div', { class: 'elv-dcac-legend' }, legendItem('live', '带电导线'), legendItem('dead', '未带电 / 断开'), legendItem('danger', '熔断 / 极性反接'));
                const schematicCard = H.card('直流配电原理图', pill('实时求解', 'accent', 'fa-solid fa-microchip'), ui.schematicHost, legend,
                    h('div', { class: 'elv-inline-note' }, '电源采用 Norton 等效（电动势 E + 0.05 Ω 内阻）；每条支路经隔离开关、保险丝与双芯铜线接至负载，保险丝熔断后自动重新求解剩余网络。'));
                ui.tableHost = h('div', { class: 'elv-dcac-table-host' });
                const tableCard = H.card('支路读数', pill('压降建议 ≤ 5%', 'default'), ui.tableHost,
                    h('div', { class: 'elv-inline-note' }, '压降百分比按标称母线电压计算；负载等效电阻按预设功率与当前母线电压换算，电压反接时电压与电流读数为负。'));
                ui.warningsHost = h('div', { class: 'elv-dcac-warnings' });
                stage.appendChild(schematicCard);
                stage.appendChild(tableCard);
                stage.appendChild(H.card('保护与告警', null, ui.warningsHost));
                const side = h('div', { class: 'elv-dcac-side' });
                const sourceSeg = H.segmented([{ value: '12', label: '12 V' }, { value: '24', label: '24 V' }, { value: '48', label: '48 V' }],
                    String(state.dc.sourceV), (val) => onSourceV(val), '电源电压');
                const polaritySeg = H.segmented([{ value: '1', label: '极性正常' }, { value: '-1', label: '极性反接' }],
                    String(state.dc.polarity), (val) => onPolarity(val), '电源极性');
                side.appendChild(H.card('直流电源与母线', pill('24V 直流配电', 'accent', 'fa-solid fa-bolt'),
                    H.field('电源电压', sourceSeg, '12 / 24 / 48 V 母线预设'),
                    H.field('电源极性', polaritySeg, '反接并带载视为安全违规，需重置任务'),
                    h('div', { class: 'elv-inline-note' }, '内阻 0.05 Ω；修改电压、极性或任意支路后按当前配置重新求解。')));
                state.dc.branches.forEach((b) => side.appendChild(buildBranchCard(b)));
                return h('div', { class: 'elv-dcac-grid' }, stage, side);
            }
            function refreshDC() {
                if (!alive || state.view !== 'dc') return;
                let dc;
                try {
                    dc = solveDc(state.dc, wasmSolver);
                } catch (error) {
                    const msg = error && error.message ? error.message : '未知错误';
                    ctx.log('直流网络求解失败：' + msg, { code: 'SOLVER', level: 'danger' });
                    if (ui.warningsHost) {
                        H.clear(ui.warningsHost);
                        ui.warningsHost.appendChild(H.callout('danger', '直流网络求解失败：' + msg));
                    }
                    return;
                }
                state.dcResult = dc;
                if (state.missionId === 'dc-01' && !state.failure && state.dc.polarity < 0 && dc.closedCount > 0) {
                    state.failure = true;
                }
                const firstRun = !state.dcInitialized;
                dc.rows.forEach((row) => {
                    const was = !!state.lastBlown[row.id];
                    if (row.blown && !was) {
                        ctx.log('保险丝熔断：' + row.code + ' ' + row.name + '（额定 ' + row.fuseA + ' A，支路电流超限）', { code: 'FUSE', level: 'danger' });
                        if (!firstRun) ctx.toast(row.code + ' 支路保险丝熔断（' + row.fuseA + ' A）', 'danger');
                    } else if (!row.blown && was && row.closed) {
                        ctx.log('保险丝已更换，支路恢复：' + row.code + ' ' + row.name + '（' + row.fuseA + ' A）', { code: 'FUSE', level: 'ok' });
                    }
                    // Opening a branch does not magically replace a blown fuse; remember it until the branch is closed again or the rating changes.
                    state.lastBlown[row.id] = row.blown || (!row.closed && was);
                });
                state.dcInitialized = true;
                const allWarnings = dc.result.warnings.slice();
                dc.rows.forEach((row) => {
                    if (row.closed && !row.blown && row.dropPct > 5 + 1e-9 && row.dropPct <= 10 + 1e-9) {
                        allWarnings.push({ code: 'DROP-ADVISORY', severity: 'warn', text: row.code + ' ' + row.name + ' 线路压降 ' + fixed(row.dropPct, 1) + '%（超过 5% 建议值）' });
                    }
                });
                if (ui.schematicHost) {
                    H.clear(ui.schematicHost);
                    const schematicSvg = buildSchematicSvg(dc, state.dc);
                    const activateHit = (hit) => {
                        if (!hit) return;
                        const row = dc.rows.find((r) => r.id === hit.getAttribute('data-branch'));
                        if (!row) return;
                        const action = hit.getAttribute('data-branch-action');
                        if (action === 'switch') {
                            onBranchClosed(row.id, !row.closed);
                        } else if (action === 'load') {
                            const preset = metaForBranch(row.id).loads;
                            const idx = preset.indexOf(row.loadW);
                            const next = preset[(idx + 1) % preset.length];
                            onBranchLoad(row.id, next);
                        } else if (action === 'fuse') {
                            if (row.blown) {
                                ctx.log(row.code + ' 支路保险丝 ' + row.fuseA + ' A 已熔断：请在支路控件中更换保险丝额定值或排除过流后恢复', { code: 'FUSE', level: 'danger' });
                                ctx.toast(row.code + ' 支路保险丝已熔断：调整负载/线径或更换保险丝额定值', 'warn');
                            } else {
                                ctx.log(row.code + ' 支路保险丝 ' + row.fuseA + ' A 完好，当前支路电流 ' + fixed(Math.abs(row.currentA), 2) + ' A', { code: 'DC-FUSE', level: 'info' });
                            }
                        }
                    };
                    schematicSvg.addEventListener('click', (evt) => {
                        const hit = evt.target && evt.target.closest ? evt.target.closest('[data-branch-action]') : null;
                        if (hit) activateHit(hit);
                    });
                    schematicSvg.addEventListener('keydown', (evt) => {
                        if (evt.key !== 'Enter' && evt.key !== ' ') return;
                        const hit = evt.target && evt.target.closest ? evt.target.closest('[data-branch-action]') : null;
                        if (!hit) return;
                        evt.preventDefault();
                        activateHit(hit);
                    });
                    ui.schematicHost.appendChild(schematicSvg);
                }
                if (ui.tableHost) {
                    H.clear(ui.tableHost);
                    ui.tableHost.appendChild(buildDcTable(dc));
                }
                dc.rows.forEach((row) => {
                    const p = ui.branchPills[row.id];
                    if (p) {
                        const bs = branchStatus(row);
                        p.textContent = bs.text;
                        p.dataset.tone = bs.tone;
                    }
                });
                if (ui.warningsHost) {
                    H.clear(ui.warningsHost);
                    if (state.failure) {
                        ui.warningsHost.appendChild(H.callout('danger', '安全违规：电源极性反接且至少一条支路带电，负载端承受负压。任务判定失败（0 分），请重置任务后重新调试。'));
                        ui.warningsHost.appendChild(h('button', { type: 'button', class: 'elv-btn elv-btn-sm', onclick: resetCurrentMission }, icon('fa-solid fa-rotate-left'), '重置任务'));
                    }
                    allWarnings.forEach((warn) => {
                        ui.warningsHost.appendChild(H.callout(warn.severity === 'danger' ? 'danger' : 'warn', warn.text));
                    });
                    if (!allWarnings.length && !state.failure) {
                        const okNode = dc.closedCount === 0
                            ? H.callout('info', '所有支路已断开，母线与电源待机。')
                            : dc.allSound
                                ? H.callout('ok', '三路负载均在 5% 压降与导线载流量范围内，保护未动作，直流配电正常。')
                                : H.callout('info', '当前无保护告警；请确认三条支路全部闭合且每条支路压降 ≤ 5% 以完成调试。');
                        ui.warningsHost.appendChild(okNode);
                    }
                }
                const busV = dc.result.source.vTerminal;
                const srcI = dc.result.source.currentA;
                const totalW = dc.result.totalPowerW;
                const reversed = state.dc.polarity < 0;
                const busTone = (state.failure || reversed) ? 'danger' : (Math.abs(busV) < state.dc.sourceV * 0.9 ? 'warn' : 'ok');
                ctx.setInstruments([
                    H.meters([
                        mItem('母线电压', fixed(busV, 2), 'V', 'fa-solid fa-bolt', busTone, '电动势 ' + fixed(dc.result.source.emf, 2) + ' V · 内阻 0.05 Ω'),
                        mItem('总电流', fixed(Math.abs(srcI), 2), 'A', 'fa-solid fa-plug', reversed ? 'danger' : 'accent', (reversed ? '反向，' : '') + '在线支路 ' + dc.activeCount + ' / ' + dc.rows.length),
                        mItem('总功率', fixed(totalW, 1), 'W', 'fa-solid fa-gauge-high', 'default', '负载实际消耗'),
                        mItem('熔断支路', String(dc.blownCount), '路', 'fa-solid fa-triangle-exclamation', dc.blownCount ? 'danger' : 'ok', dc.blownCount ? '保护动作，支路失电' : '全部保险丝完好')
                    ]),
                    H.card('计算口径', pill(ctx.engine.isWasm ? 'Rust WASM' : 'JS 回退', 'accent', 'fa-solid fa-microchip'),
                        H.kv('电路模型', 'Norton 等效 + 线性电阻'), H.kv('导线模型', '铜芯 20℃ · 双线回路'),
                        H.kv('母线压降', fixed(Math.abs(state.dc.sourceV) - Math.abs(busV), 2) + ' V'), H.kv('负载总有功', fmtW(totalW)))
                ]);
                let statusObj;
                if (state.failure) statusObj = { text: '安全违规：极性反接带电', tone: 'danger' };
                else if (reversed) statusObj = { text: dc.closedCount > 0 ? '电源极性反接 · 负载带电' : '电源极性反接（未带载）', tone: 'danger' };
                else if (dc.blownCount > 0) statusObj = { text: '保险丝熔断 ' + dc.blownCount + ' 路', tone: 'danger' };
                else if (allWarnings.length > 0) statusObj = { text: '存在 ' + allWarnings.length + ' 项告警', tone: 'warn' };
                else if (dc.activeCount === 0) statusObj = { text: '支路全部断开 · 待机', tone: 'idle' };
                else if (dc.allSound) statusObj = { text: '直流配电正常', tone: 'safe' };
                else statusObj = { text: '带载运行', tone: 'live' };
                ctx.setStatus(statusObj);
                ctx.setBadges([
                    { text: state.dc.sourceV + ' V 直流', tone: 'accent', icon: 'fa-solid fa-bolt' },
                    { text: reversed ? '极性反接' : '极性正常', tone: reversed ? 'danger' : 'ok' },
                    { text: dc.blownCount ? dc.blownCount + ' 路熔断' : '保险丝完好', tone: dc.blownCount ? 'danger' : 'ok' }
                ]);
                updateMission();
            }
            // ---------------- AC waveform view rendering & refresh ----------------
            function renderWaveView() {
                const stage = h('div', { class: 'elv-dcac-stage' });
                ui.waveScopeHost = h('div', { class: 'elv-dcac-scope-host' });
                const scopeCard = H.card('示波器 · 交流电压与电流', pill('CH1 电压 · CH2 电流', 'accent', 'fa-solid fa-wave-square'),
                    ui.waveScopeHost,
                    h('div', { class: 'elv-inline-note' }, '双通道按各自峰值归一化叠加显示，零线共用；电流按滞后功率因数 φ = arccos(PF) 滞后电压。每格刻度与有效值/峰值见示波器页脚与仪表栏。'));
                ui.waveReadoutHost = h('div', { class: 'elv-dcac-readout' });
                const readoutCard = H.card('测量读数', pill('正弦稳态', 'default'), ui.waveReadoutHost);
                stage.appendChild(scopeCard);
                stage.appendChild(readoutCard);
                const side = h('div', { class: 'elv-dcac-side' });
                const vField = H.selectField({
                    label: '电压有效值 Vrms', value: String(state.ac.wave.vRms),
                    options: [{ value: '220', label: '220 V' }, { value: '230', label: '230 V' }, { value: '110', label: '110 V' }],
                    onChange: (val) => onWaveVrms(Number(val)), hint: '单相工频电源预设'
                });
                const fField = H.selectField({
                    label: '频率', value: String(state.ac.wave.freqHz),
                    options: [{ value: '50', label: '50 Hz' }, { value: '60', label: '60 Hz' }],
                    onChange: (val) => onWaveFreq(Number(val)), hint: '决定周期与示波器时基'
                });
                const iRange = H.rangeField({
                    label: '电流有效值 Irms', min: 1, max: 20, step: 0.5, value: state.ac.wave.iRms, unit: 'A',
                    format: (v) => fixed(v, 1) + ' A',
                    onInput: (v) => { state.ac.wave.iRms = v; state.explore.waveAdjusted = true; refreshWave(); },
                    hint: '1–20 A，用于 S / P / Q 计算'
                });
                iRange.input.addEventListener('change', () => {
                    ctx.log('交流电流 Irms 设为 ' + fixed(state.ac.wave.iRms, 1) + ' A', { code: 'AC-WAVE', level: 'info' });
                });
                const pfRange = H.rangeField({
                    label: '功率因数 PF（滞后）', min: 0.5, max: 1.0, step: 0.01, value: state.ac.wave.pf,
                    format: (v) => fixed(v, 2),
                    onInput: (v) => { state.ac.wave.pf = Math.round(v * 100) / 100; state.explore.waveAdjusted = true; refreshWave(); },
                    hint: '0.50–1.00，滞后角 φ = arccos(PF)'
                });
                pfRange.input.addEventListener('change', () => {
                    ctx.log('功率因数设为 ' + fixed(state.ac.wave.pf, 2) + '（滞后）', { code: 'AC-WAVE', level: 'info' });
                });
                side.appendChild(H.card('波形参数', pill('实时计算', 'accent', 'fa-solid fa-sliders'), vField.el, fField.el, iRange.el, pfRange.el,
                    h('div', { class: 'elv-inline-note' }, '保持正弦稳态：电压与电流同频，电流滞后电压 φ 角；滑动 Irms / PF 时示波器、功率表与读数即时更新。')));
                return h('div', { class: 'elv-dcac-grid' }, stage, side);
            }
            function refreshWave() {
                if (!alive) return;
                const st = state.ac.wave;
                const power = Core.acPower({ vRms: st.vRms, iRms: st.iRms, pf: st.pf });
                const w = Core.waveformSamples({ vRms: st.vRms, freqHz: st.freqHz, cycles: 2, points: 240, currentRms: st.iRms, pf: st.pf });
                state.waveResult = { power: power, w: w };
                if (ui.waveScopeHost) {
                    H.clear(ui.waveScopeHost);
                    ui.waveScopeHost.appendChild(waveScopeNode(w, power, st));
                }
                if (ui.waveReadoutHost) {
                    H.clear(ui.waveReadoutHost);
                    const items = [
                        ['电压有效值 Vrms', fixed(st.vRms, 0) + ' V'], ['电压峰值 Vpeak', fixed(w.vPeak, 1) + ' V'],
                        ['电流有效值 Irms', fixed(st.iRms, 1) + ' A'], ['电流峰值 Ipeak', fixed(w.iPeak, 1) + ' A'],
                        ['有功功率 P', fmtW(power.p)], ['无功功率 Q', fmtVar(power.q)], ['视在功率 S', fmtVA(power.s)],
                        ['功率因数 PF', fixed(power.pf, 2) + '（滞后）'], ['相位角 φ', fixed(power.angleDeg, 1) + '°'],
                        ['频率 / 周期', st.freqHz + ' Hz / ' + fixed(1000 / st.freqHz, 2) + ' ms']
                    ];
                    ui.waveReadoutHost.appendChild(h('div', { class: 'elv-dcac-kv-grid' }, items.map((item) => H.kv(item[0], item[1]))));
                }
                const p = power.p;
                const q = power.q;
                const sa = power.s;
                ctx.setInstruments([
                    H.meters([
                        mItem('有功功率 P', p >= 1000 ? fixed(p / 1000, 2) : fixed(p, 1), p >= 1000 ? 'kW' : 'W', 'fa-solid fa-bolt', 'accent', 'P = S · cosφ'),
                        mItem('无功功率 Q', q >= 1000 ? fixed(q / 1000, 2) : fixed(q, 1), q >= 1000 ? 'kvar' : 'var', 'fa-solid fa-arrows-rotate', 'default', '感性无功（电流滞后）'),
                        mItem('视在功率 S', sa >= 1000 ? fixed(sa / 1000, 2) : fixed(sa, 1), sa >= 1000 ? 'kVA' : 'VA', 'fa-solid fa-gauge-high', 'default', 'S = Vrms · Irms'),
                        mItem('功率因数 PF', fixed(power.pf, 2), '', 'fa-solid fa-percent', power.pf >= 0.9 ? 'ok' : 'accent', '滞后 ' + fixed(power.angleDeg, 1) + '°'),
                        mItem('相位角 φ', fixed(power.angleDeg, 1), '°', 'fa-solid fa-wave-square', 'accent', power.angleDeg > 0.05 ? '电流滞后电压' : '电压电流同相')
                    ]),
                    H.card('波形摘要', pill('2 周期 · 240 点', 'default'),
                        H.kv('CH1 电压峰值', fixed(w.vPeak, 1) + ' V'), H.kv('CH2 电流峰值', fixed(w.iPeak, 1) + ' A'),
                        H.kv('电压刻度', fixed(w.vPeak / 4, 1) + ' V/格'), H.kv('电流刻度', fixed(w.iPeak / 4, 2) + ' A/格'),
                        H.kv('功率三角', 'P ' + fmtW(power.p) + ' · Q ' + fmtVar(power.q)))
                ]);
                ctx.setBadges([
                    { text: st.vRms + ' V · ' + st.freqHz + ' Hz', tone: 'accent', icon: 'fa-solid fa-bolt' },
                    { text: fixed(st.iRms, 1) + ' A', tone: 'default' },
                    { text: 'PF ' + fixed(st.pf, 2), tone: power.pf >= 0.9 ? 'ok' : 'default' },
                    { text: power.angleDeg > 0.05 ? '滞后 ' + fixed(power.angleDeg, 1) + '°' : '同相', tone: power.angleDeg > 0.05 ? 'warn' : 'ok' }
                ]);
                ctx.setStatus({ text: power.angleDeg > 0.05 ? '交流稳态 · 电流滞后 ' + fixed(power.angleDeg, 1) + '°' : '交流稳态 · 电压电流同相', tone: 'live' });
                updateMission();
            }
            // ---------------- Rectifier view rendering & refresh ----------------
            function renderRectView() {
                const stage = h('div', { class: 'elv-dcac-stage' });
                ui.rectScopeHost = h('div', { class: 'elv-dcac-scope-host' });
                const scopeCard = H.card('示波器 · 整流输入与输出', pill('输入正弦 · 输出整流', 'accent', 'fa-solid fa-wave-square'),
                    ui.rectScopeHost,
                    h('div', { class: 'elv-inline-note' }, '输入交流正弦以灰色虚线显示；输出为理想二极管整流并叠加电容滤波后的电压。电容按稳态峰值预充电（忽略上电暂态），纵轴满量程 ±350 V，每格 87.5 V。'));
                ui.rectReadoutHost = h('div', { class: 'elv-dcac-readout' });
                const readoutCard = H.card('输出读数', pill('纹波目标 < 10%', 'default'), ui.rectReadoutHost);
                ui.rectWarningsHost = h('div', { class: 'elv-dcac-warnings' });
                const warningCard = H.card('判定与提示', null, ui.rectWarningsHost);
                stage.appendChild(scopeCard);
                stage.appendChild(readoutCard);
                stage.appendChild(warningCard);
                const side = h('div', { class: 'elv-dcac-side' });
                const modeSeg = H.segmented([{ value: 'half', label: '半波整流' }, { value: 'full', label: '全波整流' }],
                    state.ac.rect.mode, (val) => onRectMode(val), '整流方式');
                const filterToggle = H.toggleField({ label: '启用滤波电容', checked: state.ac.rect.filterOn, onChange: (checked) => onRectFilter(checked) });
                const capField = H.selectField({
                    label: '滤波电容 C', value: String(state.ac.rect.capUf),
                    options: CAP_OPTIONS.map((c) => ({ value: String(c), label: c + ' µF' })),
                    onChange: (val) => onRectCap(Number(val)), hint: '100 / 470 / 1000 µF 档位'
                });
                const rRange = H.rangeField({
                    label: '负载电阻 R', min: 50, max: 200, step: 10, value: state.ac.rect.loadR, unit: 'Ω',
                    format: (v) => fixed(v, 0) + ' Ω',
                    onInput: (v) => { state.ac.rect.loadR = v; refreshRect(); },
                    hint: '50–200 Ω，时间常数 τ = R·C'
                });
                rRange.input.addEventListener('change', () => {
                    ctx.log('负载电阻设为 ' + fixed(state.ac.rect.loadR, 0) + ' Ω', { code: 'AC-RECT', level: 'info' });
                });
                side.appendChild(H.card('整流与滤波参数', pill('理想二极管', 'accent', 'fa-solid fa-bolt'),
                    H.field('整流方式', modeSeg, '半波仅用正半周；全波利用正负半周'), filterToggle.el, capField.el, rRange.el,
                    h('div', { class: 'elv-inline-note' }, '输入固定为 220 Vrms / 50 Hz；理想二极管无正向压降，电容与负载构成 RC 放电回路。')
                ));
                return h('div', { class: 'elv-dcac-grid' }, stage, side);
            }
            function refreshRect() {
                if (!alive) return;
                const st = state.ac.rect;
                const rect = solveRectifier(st);
                state.rectResult = rect;
                const pct = rect.rippleFactor * 100;
                const rippleOk = rect.filterOn && rect.rippleFactor < 0.10;
                if (ui.rectScopeHost) {
                    H.clear(ui.rectScopeHost);
                    ui.rectScopeHost.appendChild(rectScopeNode(rect, st));
                }
                if (ui.rectReadoutHost) {
                    H.clear(ui.rectReadoutHost);
                    const items = [
                        ['整流方式', st.mode === 'full' ? '全波整流（桥式）' : '半波整流'],
                        ['滤波电容', st.filterOn ? st.capUf + ' µF（已接入）' : '未接入（' + st.capUf + ' µF 待机）'],
                        ['负载电阻 R', fixed(st.loadR, 0) + ' Ω'], ['时间常数 τ = R·C', fixed(rect.tau, 4) + ' s'],
                        ['输出平均电压 Vavg', fixed(rect.Vavg, 1) + ' V'], ['输出有效值 VrmsOut', fixed(rect.VrmsOut, 1) + ' V'],
                        ['纹波峰峰值', fixed(rect.ripplePkPk, 1) + ' V'], ['纹波系数', fixed(pct, 2) + ' %'],
                        ['输入峰值', fixed(rect.vPeak, 1) + ' V（220 Vrms / 50 Hz）'], ['输出范围', fixed(rect.minOut, 1) + ' – ' + fixed(rect.maxOut, 1) + ' V']
                    ];
                    ui.rectReadoutHost.appendChild(h('div', { class: 'elv-dcac-kv-grid' }, items.map((item) => H.kv(item[0], item[1]))));
                }
                if (ui.rectWarningsHost) {
                    H.clear(ui.rectWarningsHost);
                    let msg;
                    if (!st.filterOn) msg = H.callout('info', '滤波电容未接入：输出为脉动直流，纹波系数 ' + fixed(pct, 2) + '%。');
                    else if (rect.rippleFactor >= 0.10) msg = H.callout('warn', '纹波系数 ' + fixed(pct, 2) + '% 高于 10% 目标：增大滤波电容或负载电阻可降低纹波。');
                    else msg = H.callout('ok', '纹波系数 ' + fixed(pct, 2) + '% 低于 10%，滤波达标。');
                    ui.rectWarningsHost.appendChild(msg);
                    if (st.mode === 'half') {
                        ui.rectWarningsHost.appendChild(H.callout('info', '半波整流仅利用正半周：输出平均电压较低、脉动更大；切换全波整流可提升平均值并降低纹波。'));
                    }
                }
                ctx.setInstruments([
                    H.meters([
                        mItem('输出平均电压', fixed(rect.Vavg, 1), 'V', 'fa-solid fa-bolt', rippleOk ? 'ok' : 'accent', 'Vavg · 理想二极管无压降'),
                        mItem('纹波峰峰值', fixed(rect.ripplePkPk, 1), 'V', 'fa-solid fa-wave-square', 'default', '最大值 − 最小值'),
                        mItem('纹波系数', fixed(pct, 2), '%', 'fa-solid fa-percent', rippleOk ? 'ok' : 'warn', '目标 < 10%'),
                        mItem('工作模式', st.mode === 'full' ? '全波' : '半波', '', 'fa-solid fa-bolt', 'accent', st.filterOn ? '电容滤波 ' + st.capUf + ' µF' : '未滤波（脉动直流）')
                    ]),
                    H.card('滤波参数', pill('τ = R·C', 'default'),
                        H.kv('输入电源', '220 Vrms / 50 Hz'), H.kv('输入峰值', fixed(rect.vPeak, 1) + ' V'),
                        H.kv('输出有效值', fixed(rect.VrmsOut, 1) + ' V'), H.kv('负载电阻', fixed(st.loadR, 0) + ' Ω'),
                        H.kv('滤波电容', st.capUf + ' µF'), H.kv('时间常数 τ', fixed(rect.tau, 4) + ' s'))
                ]);
                let statusObj;
                if (!st.filterOn) statusObj = { text: '未滤波 · 纹波 ' + fixed(pct, 2) + '%', tone: 'warn' };
                else if (rippleOk) statusObj = { text: '滤波输出 · 纹波 ' + fixed(pct, 2) + '%', tone: 'safe' };
                else statusObj = { text: '纹波偏高 ' + fixed(pct, 2) + '%', tone: 'warn' };
                ctx.setStatus(statusObj);
                ctx.setBadges([
                    { text: st.mode === 'full' ? '全波整流' : '半波整流', tone: 'accent', icon: 'fa-solid fa-bolt' },
                    { text: st.filterOn ? '电容滤波 ' + st.capUf + ' µF' : '滤波关闭', tone: st.filterOn ? 'ok' : 'default' },
                    { text: '纹波系数 ' + fixed(pct, 2) + '%', tone: rect.rippleFactor < 0.10 ? 'ok' : 'warn' }
                ]);
                updateMission();
            }
            // ---------------- Root render & lifecycle ----------------
            function renderTopBar() {
                const outer = H.segmented([{ value: 'dc', label: '24V 直流配电', icon: 'fa-solid fa-bolt' }, { value: 'ac', label: '交流波形与整流', icon: 'fa-solid fa-wave-square' }],
                    state.view, (val) => switchView(val), '主视图');
                const inner = state.view === 'ac'
                    ? H.segmented([{ value: 'wave', label: '交流波形', icon: 'fa-solid fa-chart-line' }, { value: 'rect', label: '整流滤波', icon: 'fa-solid fa-gauge-high' }],
                        state.subView, (val) => switchSubView(val), '交流子视图')
                    : null;
                let pills;
                if (state.view === 'dc') {
                    pills = [pill('线性电阻网络 · Norton 等效', 'accent', 'fa-solid fa-microchip'), pill('铜芯 20℃ · 压降 ≤ 5%', 'default')];
                } else if (state.subView === 'wave') {
                    pills = [pill('正弦稳态 · 滞后 PF', 'accent', 'fa-solid fa-wave-square'), pill('50 / 60 Hz · 双通道', 'default')];
                } else {
                    pills = [pill('理想二极管 · RC 滤波', 'accent', 'fa-solid fa-bolt'), pill('纹波目标 < 10%', 'default')];
                }
                return h('div', { class: 'elv-module-top' },
                    h('div', { class: 'elv-dcac-top-left' }, outer, inner),
                    h('div', { class: 'elv-toolbar' }, pills));
            }
            function refreshCurrent() {
                if (!alive) return;
                if (state.view === 'dc') refreshDC();
                else if (state.subView === 'wave') refreshWave();
                else refreshRect();
            }
            function captureFocusState() {
                const doc = root.ownerDocument;
                const a = doc && doc.activeElement;
                if (!a || !root.contains(a)) return null;
                const labelEl = a.closest ? a.closest('label') : null;
                const aria = a.getAttribute ? (a.getAttribute('aria-label') || '') : '';
                const text = (a.textContent || '').trim();
                const labelText = labelEl ? labelEl.textContent.trim() : '';
                const sameAria = aria ? Array.from(root.querySelectorAll('[aria-label]')).filter((e) => e.getAttribute('aria-label') === aria) : [];
                const sameText = a.tagName === 'BUTTON' && text ? Array.from(root.querySelectorAll('button')).filter((e) => (e.textContent || '').trim() === text) : [];
                const sameLabel = labelText ? Array.from(root.querySelectorAll('input, button')).filter((e) => {
                    const l = e.closest ? e.closest('label') : null;
                    return l && l.textContent.trim() === labelText;
                }) : [];
                return {
                    tag: a.tagName,
                    aria,
                    text,
                    labelText,
                    ariaIndex: sameAria.indexOf(a),
                    textIndex: sameText.indexOf(a),
                    labelIndex: sameLabel.indexOf(a)
                };
            }
            function restoreFocusState(sig) {
                if (!sig) return;
                const pick = (list, index) => (list.length ? (list[index] >= 0 && list[index] < list.length ? list[index] : list[0]) : null);
                let target = null;
                if (sig.aria) {
                    const same = Array.from(root.querySelectorAll('[aria-label]')).filter((e) => e.getAttribute('aria-label') === sig.aria);
                    target = pick(same, sig.ariaIndex);
                }
                if (!target && sig.labelText) {
                    const same = Array.from(root.querySelectorAll('input, button')).filter((e) => {
                        const label = e.closest ? e.closest('label') : null;
                        return label && label.textContent.trim() === sig.labelText;
                    });
                    target = pick(same, sig.labelIndex);
                }
                if (!target && sig.tag === 'BUTTON' && sig.text) {
                    const same = Array.from(root.querySelectorAll('button')).filter((e) => (e.textContent || '').trim() === sig.text);
                    target = pick(same, sig.textIndex);
                }
                if (target && typeof target.focus === 'function') {
                    try { target.focus({ preventScroll: true }); } catch (_) { target.focus(); }
                }
            }
            function renderAll() {
                if (!alive) return;
                const focusSig = captureFocusState();
                cancelScheduledRender();
                H.clear(root);
                ui = { branchPills: {} };
                root.appendChild(renderTopBar());
                if (state.view === 'dc') { root.appendChild(renderDcView()); refreshDC(); }
                else if (state.subView === 'wave') { root.appendChild(renderWaveView()); refreshWave(); }
                else { root.appendChild(renderRectView()); refreshRect(); }
                restoreFocusState(focusSig);
            }
            const stop = () => { alive = false; cancelScheduledRender(); };
            ctx.setTitle('交直流电路 · 直流配电与示波器', '24V 直流配电调试、交流波形与功率测量、整流滤波纹波分析。');
            ctx.setStatus({ text: '待机', tone: 'idle' });
            applyScenario('dc-01');
            ctx.experiment(state, { omit: ['dcResult', 'rectResult', 'waveResult'], validate: x =>
                ['ac', 'dc'].includes(x.view) && ['wave', 'rect'].includes(x.subView) &&
                x.missionId === missionForView(x.view, x.subView) && [50, 60].includes(x.ac.wave.freqHz) &&
                [12, 24, 48].includes(x.dc.sourceV) && [-1, 1].includes(x.dc.polarity) &&
                x.dc.branches.every((branch, i) => branch.id === state.dc.branches[i].id &&
                    branch.lengthM >= 1 && branch.lengthM <= 150 && AREA_OPTIONS.includes(branch.areaMm2) &&
                    FUSE_OPTIONS.includes(branch.fuseA) && BRANCH_META[i].loads.includes(branch.loadW)) });
            if (!ctx.restoring) ctx.log('载入任务场景：DC-01 24V 直流配电调试', { code: 'DCAC-MISSION', level: 'info' });
            renderAll();
            ctx.onEngineReady((status) => {
                ctx.log('物理引擎就绪：' + (status === 'wasm' ? 'Rust WASM' : 'JS 回退'), { code: 'ENGINE', level: status === 'wasm' ? 'ok' : 'warn' });
                refreshCurrent();
            });
            ctx.onCleanup(stop);
            return { destroy: stop };
        }
    });
})();
