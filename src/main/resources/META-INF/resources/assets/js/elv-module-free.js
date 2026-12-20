/**
 * ELV Lab — Free circuit builder (自由搭建 · 拖放元件与连线).
 *
 * A visual DC / single-phase AC schematic editor:
 *  - click a palette part and click the canvas, or drag a part onto it;
 *  - drag parts to move them; drag from a terminal circle to another terminal
 *    to add a wire; click wires/parts to select; Delete removes the selection;
 *  - select a part to edit its parameters, or click a switch on the canvas;
 *  - solutions come from Core.solveCircuitNetwork (linear DC / RMS phasor AC),
 *    with fuse clearing, lamp brightness, voltmeter/ammeter readings and
 *    phase/power readouts all computed live.
 *
 * Registered with WindBlogElvLab; no innerHTML, no external dependencies.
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

    const VIEW_W = 1080;
    const VIEW_H = 520;
    const SNAP = 20;
    const TERM_OFFSET = 68;
    const CARD_HALF_W = 58;
    const BOUNDS = { minX: 100, maxX: 980, minY: 70, maxY: 460 };
    const DEFAULTS_BY_MODE = { dc: 'series', ac: 'ac-rlc' };

    const TYPES = {
        dcSource: {
            label: '直流电源', short: '电源', prefix: 'PS', icon: 'fa-solid fa-car-battery',
            modes: ['dc'], hint: '12 V / 内阻 0.5 Ω',
            defaults: { voltage: 12, rIn: 0.5 }
        },
        acSource: {
            label: '交流电源', short: '交流源', prefix: 'AC', icon: 'fa-solid fa-plug-circle-bolt',
            modes: ['ac'], hint: '12 Vrms · 正弦',
            defaults: { voltage: 12, rIn: 0.5 }
        },
        resistor: {
            label: '电阻', short: '电阻', prefix: 'R', icon: 'fa-solid fa-wave-square',
            modes: ['dc', 'ac'], hint: '100 Ω',
            defaults: { ohm: 100 }
        },
        lamp: {
            label: '灯泡', short: '灯泡', prefix: 'HL', icon: 'fa-regular fa-lightbulb',
            modes: ['dc', 'ac'], hint: '12 V · 5 W',
            defaults: { ratedV: 12, ratedW: 5 }
        },
        switch: {
            label: '开关', short: '开关', prefix: 'S', icon: 'fa-solid fa-toggle-on',
            modes: ['dc', 'ac'], hint: '点击可通断',
            defaults: { closed: true }
        },
        fuse: {
            label: '保险丝', short: '保险丝', prefix: 'FU', icon: 'fa-solid fa-shield-halved',
            modes: ['dc', 'ac'], hint: '2 A 过流熔断',
            defaults: { ratedA: 2 }
        },
        inductor: {
            label: '电感', short: '电感', prefix: 'L', icon: 'fa-solid fa-infinity',
            modes: ['ac'], hint: '0.2 H',
            defaults: { henry: 0.2 }
        },
        capacitor: {
            label: '电容', short: '电容', prefix: 'C', icon: 'fa-solid fa-bars',
            modes: ['ac'], hint: '100 µF',
            defaults: { microfarad: 100 }
        },
        ammeter: {
            label: '电流表', short: '电流表', prefix: 'PA', icon: 'fa-solid fa-gauge',
            modes: ['dc', 'ac'], hint: '串联测电流',
            defaults: {}
        },
        voltmeter: {
            label: '电压表', short: '电压表', prefix: 'PV', icon: 'fa-solid fa-gauge-high',
            modes: ['dc', 'ac'], hint: '并联测电压',
            defaults: {}
        }
    };

    const PALETTE_ORDER = {
        dc: ['dcSource', 'switch', 'fuse', 'resistor', 'lamp', 'ammeter', 'voltmeter'],
        ac: ['acSource', 'switch', 'fuse', 'resistor', 'lamp', 'inductor', 'capacitor', 'ammeter', 'voltmeter']
    };

    const VOLTAGE_OPTIONS = [3, 5, 9, 12, 24, 36, 48];
    const LAMP_V_OPTIONS = [3, 6, 12, 24, 36, 48, 110, 220];
    const LAMP_W_OPTIONS = [0.5, 1, 2, 3, 5, 6, 10, 25, 60, 100];
    const FUSE_OPTIONS = [0.5, 1, 2, 3, 5, 10, 15, 20];
    const CAP_OPTIONS = [1, 4.7, 10, 22, 47, 100, 220, 470, 1000];
    const RESISTOR_MIN = 1;
    const RESISTOR_MAX = 2000;

    const PRESETS = {
        dc: [
            {
                id: 'series', label: '基础串联回路（12V + 开关 + 电流表 + 灯泡）',
                components: [
                    ['c1', 'dcSource', 160, 210, 'PS1', { voltage: 12, rIn: 0.5 }],
                    ['c2', 'switch', 380, 210, 'S1', { closed: true }],
                    ['c3', 'ammeter', 600, 210, 'PA1', {}],
                    ['c4', 'lamp', 820, 210, 'HL1', { ratedV: 12, ratedW: 6 }]
                ],
                wires: [['c1', 'b', 'c2', 'a'], ['c2', 'b', 'c3', 'a'], ['c3', 'b', 'c4', 'a'], ['c4', 'b', 'c1', 'a']]
            },
            {
                id: 'divider', label: '串联分压（24V + 10Ω + 20Ω）',
                components: [
                    ['c1', 'dcSource', 160, 210, 'PS1', { voltage: 24, rIn: 0.2 }],
                    ['c2', 'resistor', 420, 210, 'R1', { ohm: 10 }],
                    ['c3', 'resistor', 700, 210, 'R2', { ohm: 20 }],
                    ['c4', 'voltmeter', 700, 430, 'PV1', {}]
                ],
                wires: [['c1', 'b', 'c2', 'a'], ['c2', 'b', 'c3', 'a'], ['c3', 'b', 'c1', 'a'], ['c3', 'a', 'c4', 'a'], ['c3', 'b', 'c4', 'b']]
            },
            {
                id: 'fuse-demo', label: '保险丝保护（合上开关即过流熔断）',
                components: [
                    ['c1', 'dcSource', 160, 210, 'PS1', { voltage: 12, rIn: 0.2 }],
                    ['c2', 'fuse', 380, 210, 'FU1', { ratedA: 1 }],
                    ['c3', 'switch', 600, 210, 'S1', { closed: false }],
                    ['c4', 'resistor', 820, 210, 'R1', { ohm: 8 }]
                ],
                wires: [['c1', 'b', 'c2', 'a'], ['c2', 'b', 'c3', 'a'], ['c3', 'b', 'c4', 'a'], ['c4', 'b', 'c1', 'a']]
            },
            { id: 'blank', label: '空白画布', components: [], wires: [] }
        ],
        ac: [
            {
                id: 'ac-rlc', label: 'RLC 串联回路（12V · 100Ω · 0.2H · 20µF）',
                components: [
                    ['c1', 'acSource', 140, 230, 'AC1', { voltage: 12, rIn: 0.1 }],
                    ['c2', 'resistor', 340, 230, 'R1', { ohm: 100 }],
                    ['c3', 'inductor', 540, 230, 'L1', { henry: 0.2 }],
                    ['c4', 'capacitor', 740, 230, 'C1', { microfarad: 20 }],
                    ['c5', 'ammeter', 940, 230, 'PA1', {}]
                ],
                wires: [['c1', 'b', 'c2', 'a'], ['c2', 'b', 'c3', 'a'], ['c3', 'b', 'c4', 'a'], ['c4', 'b', 'c5', 'a'], ['c5', 'b', 'c1', 'a']]
            },
            {
                id: 'ac-lamp', label: '交流灯泡回路（12V + 开关 + 灯泡）',
                components: [
                    ['c1', 'acSource', 200, 230, 'AC1', { voltage: 12, rIn: 0.5 }],
                    ['c2', 'switch', 440, 230, 'S1', { closed: true }],
                    ['c3', 'lamp', 680, 230, 'HL1', { ratedV: 12, ratedW: 4 }]
                ],
                wires: [['c1', 'b', 'c2', 'a'], ['c2', 'b', 'c3', 'a'], ['c3', 'b', 'c1', 'a']]
            },
            { id: 'blank', label: '空白画布', components: [], wires: [] }
        ]
    };

    const NOTES = [
        {
            title: '自由搭建怎么操作',
            text: '点击上方元件卡片后在画布中点击放置，或直接把卡片拖入画布。拖动元件可移动位置（自动吸附 10×10 网格）；从元件左右两端的端子圆点按住并拖到另一个端子即可添加导线。点击元件或导线选中后，可在右侧修改参数、删除或查看读数；按 Delete / Backspace 删除选中项，Esc 取消当前放置或连线。'
        },
        {
            title: '直流求解模型',
            text: '直流模式把网络化为节点电导矩阵求解：电阻、灯泡、开关（闭合 1 mΩ）、保险丝（1 mΩ）、电流表（1 mΩ）均为线性电阻；电压表按 10 MΩ 高阻处理；电源等效为理想电压源串联内阻（默认 0.5 Ω）。灯泡电阻按额定电压与额定功率换算 R = V²/P，实际功率高于额定 110% 时提示过压。每个连通分量以电源负端为参考地；电源两端被导线直接短接时给出短路告警。'
        },
        {
            title: '交流求解模型',
            text: '交流模式为正弦稳态相量模型（默认 50 Hz，可切换 60 Hz）：电阻 Z=R；电感 Z=jωL；电容 Z=1/(jωC)，直流模式下电容视为开路、电感视为短路。电源与所有读数均为有效值（RMS），电压/电流相位随阻抗自动计算；功率为平均有功功率，无功功率以 var 显示。电压表/电流表仍按高阻/低阻接入，不改变外部电路。'
        },
        {
            title: '保险丝与导线',
            text: '保险丝在流过它的电流有效值超过额定值（默认 2 A）时熔断并保持开路，剩余网络会自动重新求解；点击熔断的保险丝或在其检查面板中点击“更换保险丝”可恢复。导线在本编辑器中视为理想零电阻，仅负责把端子合并为同一节点，因此不存在导线压降；需要模拟线阻时可串联一个电阻。'
        },
        {
            title: '边界说明',
            text: '本模式用于理解欧姆定律、串并联、分压、功率与交流阻抗，不模拟电感/电容的暂态过程、电弧、保险丝熔断时间、温度系数、电磁耦合或直流电机等非线性负载。实际工程设计与带电作业必须依据现行规范并由持证人员执行。'
        }
    ];

    const MISSION_LIST = [{ id: 'free-01', title: 'FREE-01 自由搭建（无评分）' }];

    // ---------------------------------------------------------------------
    // Formatting and geometry helpers
    // ---------------------------------------------------------------------

    function snap(value) {
        return Math.round(value / SNAP) * SNAP;
    }

    function clampX(value) {
        return Math.min(BOUNDS.maxX, Math.max(BOUNDS.minX, snap(value)));
    }

    function clampY(value) {
        return Math.min(BOUNDS.maxY, Math.max(BOUNDS.minY, snap(value)));
    }

    function fmtOhm(value) {
        const v = Number(value) || 0;
        if (v >= 1000) return fixed(v / 1000, 2) + ' kΩ';
        if (v >= 100) return fixed(v, 0) + ' Ω';
        return fixed(v, v < 10 ? 1 : 0) + ' Ω';
    }

    function fmtVolt(value) {
        const v = Math.abs(Number(value) || 0);
        if (v >= 100) return fixed(v, 0) + ' V';
        return fixed(v, v < 10 ? 2 : 1) + ' V';
    }

    function fmtAmp(value) {
        const v = Math.abs(Number(value) || 0);
        if (v >= 10) return fixed(v, 1) + ' A';
        if (v >= 1) return fixed(v, 2) + ' A';
        if (v >= 0.001) return fixed(v, 3) + ' A';
        return '0.00 A';
    }

    function fmtWatt(value) {
        const v = Number(value) || 0;
        if (Math.abs(v) >= 1000) return fixed(v / 1000, 2) + ' kW';
        if (Math.abs(v) >= 10) return fixed(v, 1) + ' W';
        return fixed(v, 2) + ' W';
    }

    function fmtVar(value) {
        const v = Number(value) || 0;
        if (Math.abs(v) >= 1000) return fixed(v / 1000, 2) + ' kvar';
        if (Math.abs(v) >= 10) return fixed(v, 1) + ' var';
        return fixed(v, 2) + ' var';
    }

    function fmtFarad(uf) {
        const v = Number(uf) || 0;
        return (v >= 10 ? fixed(v, 0) : fixed(v, 1)) + ' µF';
    }

    function typeLabel(type) {
        return TYPES[type] ? TYPES[type].label : type;
    }

    function termKey(compId, term) {
        return compId + ':' + term;
    }

    function terminalPos(comp, term) {
        const side = term === 'a' ? -1 : 1;
        return { x: comp.x + side * TERM_OFFSET, y: comp.y };
    }

    function terminalName(comp, term) {
        if (!comp) return '—';
        if (comp.type === 'dcSource') return comp.label + (term === 'b' ? ' +' : ' −');
        if (comp.type === 'acSource') return comp.label + (term === 'b' ? ' L' : ' N');
        return comp.label + (term === 'a' ? ' 左端' : ' 右端');
    }

    function lampOhm(comp) {
        const ratedV = Math.max(0.1, Number(comp.props.ratedV) || 12);
        const ratedW = Math.max(0.01, Number(comp.props.ratedW) || 5);
        return Math.max(0.1, (ratedV * ratedV) / ratedW);
    }

    // ---------------------------------------------------------------------
    // State & presets
    // ---------------------------------------------------------------------

    let state = null;
    let ui = {};
    let alive = true;
    let palDrag = null;
    let palDragCleanup = null;

    function freshFlags() {
        return { placed: false, wired: false, interacted: false };
    }

    function makeState(mode) {
        const m = mode === 'ac' ? 'ac' : 'dc';
        return {
            mode: m,
            freqHz: 50,
            components: [],
            wires: [],
            selected: null,
            armedType: null,
            blown: {},
            nextComp: 1,
            nextWire: 1,
            presetId: DEFAULTS_BY_MODE[m],
            flags: freshFlags(),
            solution: null,
            nets: null,
            warnings: [],
            drag: null,
            link: null
        };
    }

    function validCircuit(data) {
        if (!['ac', 'dc'].includes(data.mode) || ![50, 60].includes(data.freqHz) ||
            data.components.length > 128 || data.wires.length > 512 ||
            !Number.isInteger(data.nextComp) || !Number.isInteger(data.nextWire) ||
            (data.armedType !== null && !PALETTE_ORDER[data.mode].includes(data.armedType))) return false;
        const ids = new Set();
        for (const c of data.components) {
            if (!/^c[1-9]\d*$/.test(c.id) || ids.has(c.id) || Number(c.id.slice(1)) >= data.nextComp ||
                !PALETTE_ORDER[data.mode].includes(c.type) || typeof c.label !== 'string' ||
                !Number.isFinite(c.x) || !Number.isFinite(c.y) || !c.props) return false;
            if (!Object.entries(TYPES[c.type].defaults).every(([key, value]) =>
                typeof c.props[key] === typeof value && (typeof value !== 'number' || c.props[key] >= 0))) return false;
            ids.add(c.id);
        }
        const wires = new Set();
        for (const w of data.wires) {
            if (!/^w[1-9]\d*$/.test(w.id) || wires.has(w.id) || Number(w.id.slice(1)) >= data.nextWire ||
                ![w.a, w.b].every(end => ids.has(end.comp) && ['a', 'b'].includes(end.term))) return false;
            wires.add(w.id);
        }
        return true;
    }

    function nextLabel(type) {
        const def = TYPES[type];
        let max = 0;
        state.components.forEach((comp) => {
            if (comp.type !== type) return;
            const match = /^(.*?)(\d+)$/.exec(comp.label || '');
            if (match && match[1] === def.prefix) max = Math.max(max, Number(match[2]));
        });
        return def.prefix + (max + 1);
    }

    function loadPreset(mode, presetId) {
        const m = mode === 'ac' ? 'ac' : 'dc';
        const list = PRESETS[m];
        const preset = list.find((item) => item.id === presetId) || list[0];
        state.mode = m;
        state.presetId = preset.id;
        state.components = preset.components.map((item) => ({
            id: item[0], type: item[1], x: item[2], y: item[3], label: item[4],
            props: Object.assign({}, TYPES[item[1]].defaults, item[5] || {})
        }));
        state.wires = preset.wires.map((w, index) => ({
            id: 'w' + (index + 1),
            a: { comp: w[0], term: w[1] },
            b: { comp: w[2], term: w[3] }
        }));
        let maxC = 0;
        state.components.forEach((comp) => {
            const n = Number(String(comp.id).replace(/^c/, ''));
            if (Number.isFinite(n)) maxC = Math.max(maxC, n);
        });
        state.nextComp = maxC + 1;
        state.nextWire = state.wires.length + 1;
        state.selected = null;
        state.armedType = null;
        state.blown = {};
        state.flags = freshFlags();
        state.drag = null;
        state.link = null;
        state.solution = null;
        state.nets = null;
    }

    // ---------------------------------------------------------------------
    // Netlist & solver
    // ---------------------------------------------------------------------

    function findComp(id) {
        return state.components.find((comp) => comp.id === id) || null;
    }

    function findWire(id) {
        return state.wires.find((wire) => wire.id === id) || null;
    }

    function buildNets() {
        const parent = new Map();
        const ensure = (key) => { if (!parent.has(key)) parent.set(key, key); };
        state.components.forEach((comp) => {
            ensure(termKey(comp.id, 'a'));
            ensure(termKey(comp.id, 'b'));
        });
        const find = (key) => {
            let current = key;
            while (parent.get(current) !== current) current = parent.get(current);
            let walk = key;
            while (parent.get(walk) !== current) {
                const next = parent.get(walk);
                parent.set(walk, current);
                walk = next;
            }
            return current;
        };
        const union = (a, b) => {
            if (!parent.has(a) || !parent.has(b)) return;
            const ra = find(a);
            const rb = find(b);
            if (ra !== rb) parent.set(ra, rb);
        };
        state.wires.forEach((wire) => {
            const ka = termKey(wire.a.comp, wire.a.term);
            const kb = termKey(wire.b.comp, wire.b.term);
            ensure(ka);
            ensure(kb);
            union(ka, kb);
        });
        return {
            find: find,
            netName: (key) => 'n_' + find(key)
        };
    }

    function solveNow() {
        const nets = buildNets();
        const mode = state.mode;
        const blown = state.blown;
        const fuses = state.components.filter((comp) => comp.type === 'fuse');
        let solved = null;
        const newlyBlown = [];
        const maxIter = fuses.length + 2;
        for (let iter = 0; iter < maxIter; iter++) {
            const branches = state.components.map((comp) => {
                const nodeA = nets.netName(termKey(comp.id, 'a'));
                const nodeB = nets.netName(termKey(comp.id, 'b'));
                const branch = { id: comp.id, from: nodeA, to: nodeB, kind: 'resistor', value: 100 };
                if (comp.type === 'dcSource' || comp.type === 'acSource') {
                    branch.kind = 'source';
                    branch.from = nodeB; // right terminal is + / L
                    branch.to = nodeA;
                    branch.sourceV = Math.max(0, Number(comp.props.voltage) || 0);
                    branch.sourceR = Math.max(0.01, Number(comp.props.rIn) || 0.5);
                } else if (comp.type === 'resistor') {
                    branch.kind = 'resistor';
                    branch.value = Math.max(0.1, Number(comp.props.ohm) || 100);
                } else if (comp.type === 'lamp') {
                    branch.kind = 'resistor';
                    branch.value = lampOhm(comp);
                } else if (comp.type === 'switch') {
                    branch.kind = 'switch';
                    branch.closed = comp.props.closed !== false;
                } else if (comp.type === 'fuse') {
                    branch.kind = 'fuse';
                    branch.blown = !!blown[comp.id];
                } else if (comp.type === 'ammeter') {
                    branch.kind = 'ammeter';
                } else if (comp.type === 'voltmeter') {
                    branch.kind = 'voltmeter';
                } else if (comp.type === 'inductor') {
                    branch.kind = 'inductor';
                    branch.henry = Math.max(0.001, Number(comp.props.henry) || 0.2);
                } else if (comp.type === 'capacitor') {
                    branch.kind = 'capacitor';
                    branch.farad = Math.max(1e-9, (Number(comp.props.microfarad) || 100) * 1e-6);
                }
                return branch;
            });
            const result = Core.solveCircuitNetwork({ mode: mode, freqHz: state.freqHz, branches: branches });
            if (!result.ok) {
                return { ok: false, error: result.error, nets: nets, solved: null, byId: {}, newlyBlown: newlyBlown };
            }
            let blew = false;
            result.branches.forEach((rb) => {
                const comp = findComp(rb.id);
                if (!comp || comp.type !== 'fuse' || blown[comp.id] || rb.open) return;
                const ratedA = Math.max(0.01, Number(comp.props.ratedA) || 1);
                if (rb.iMag > ratedA + 1e-9) {
                    blown[comp.id] = true;
                    newlyBlown.push({ id: comp.id, label: comp.label, currentA: rb.iMag, ratedA: ratedA });
                    blew = true;
                }
            });
            solved = result;
            if (!blew) break;
        }
        const byId = {};
        if (solved) solved.branches.forEach((branch) => { byId[branch.id] = branch; });
        return { ok: Boolean(solved && solved.ok), error: solved && solved.error, nets: nets, solved: solved, byId: byId, newlyBlown: newlyBlown };
    }

    function netVoltage(nets, compId, term) {
        if (!state.solution || !state.solution.ok || !state.solution.solved || !nets) return { re: 0, im: 0 };
        const key = nets.netName(termKey(compId, term));
        const nodes = state.solution.solved.nodes || {};
        return nodes[key] || { re: 0, im: 0 };
    }

    function toneForVoltage(v) {
        if (!v) return 'dead';
        if (state.mode === 'ac') return Math.hypot(v.re, v.im) > 0.35 ? 'live' : 'dead';
        if (v.re > 0.35) return 'pos';
        if (v.re < -0.35) return 'neg';
        return 'dead';
    }

    function buildWarnings(sol) {
        const list = [];
        if (sol.solved && sol.solved.warnings) {
            sol.solved.warnings.forEach((warn) => {
                list.push({ severity: warn.severity || 'danger', text: warn.text });
            });
        }
        state.components.forEach((comp) => {
            const row = sol.byId[comp.id];
            if (comp.type === 'fuse' && state.blown[comp.id]) {
                list.push({
                    severity: 'danger',
                    text: '保险丝 ' + comp.label + ' 已熔断（额定 ' + fixed(comp.props.ratedA, 1) + ' A）：点击元件或检查面板更换'
                });
            }
            if (comp.type === 'lamp' && row) {
                const rated = Number(comp.props.ratedV) || 12;
                if (row.vMag > rated * 1.1 + 1e-6) {
                    list.push({
                        severity: 'warn',
                        text: '灯泡 ' + comp.label + ' 过压：' + fmtVolt(row.vMag) + ' 超过额定 ' + rated + ' V'
                    });
                }
            }
            if ((comp.type === 'dcSource' || comp.type === 'acSource') && row && row.iMag > 20) {
                list.push({
                    severity: 'warn',
                    text: comp.label + ' 输出电流 ' + fmtAmp(row.iMag) + '，接近短路，请检查连线'
                });
            }
        });
        return list;
    }

    function activeCurrent(sol) {
        if (!sol || !sol.ok) return false;
        return state.components.some((comp) => {
            if (comp.type === 'voltmeter') return false;
            const row = sol.byId[comp.id];
            return row && row.iMag > 0.002;
        });
    }

    // ---------------------------------------------------------------------
    // SVG geometry
    // ---------------------------------------------------------------------

    function roundedPath(points, radius) {
        const pts = [];
        points.forEach((p) => {
            const last = pts[pts.length - 1];
            if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 0.01) pts.push(p);
        });
        if (pts.length < 2) return '';
        const f = (p) => p.x.toFixed(1) + ' ' + p.y.toFixed(1);
        if (pts.length === 2) return 'M' + f(pts[0]) + ' L' + f(pts[1]);
        let d = 'M' + f(pts[0]);
        for (let i = 1; i < pts.length - 1; i++) {
            const prev = pts[i - 1];
            const cur = pts[i];
            const next = pts[i + 1];
            const v1 = { x: prev.x - cur.x, y: prev.y - cur.y };
            const v2 = { x: next.x - cur.x, y: next.y - cur.y };
            const l1 = Math.hypot(v1.x, v1.y);
            const l2 = Math.hypot(v2.x, v2.y);
            if (l1 < 0.01 || l2 < 0.01) continue;
            const r = Math.min(radius, l1 / 2, l2 / 2);
            const p1 = { x: cur.x + (v1.x / l1) * r, y: cur.y + (v1.y / l1) * r };
            const p2 = { x: cur.x + (v2.x / l2) * r, y: cur.y + (v2.y / l2) * r };
            d += ' L' + f(p1) + ' Q' + f(cur) + ' ' + f(p2);
        }
        d += ' L' + f(pts[pts.length - 1]);
        return d;
    }

    function wirePoints(wire) {
        const ca = findComp(wire.a.comp);
        const cb = findComp(wire.b.comp);
        if (!ca || !cb) return [];
        const p1 = terminalPos(ca, wire.a.term);
        const p2 = terminalPos(cb, wire.b.term);
        if (ca.id === cb.id && wire.a.term === wire.b.term) return [p1, p2];
        const out1 = wire.a.term === 'a' ? -1 : 1;
        const out2 = wire.b.term === 'a' ? -1 : 1;
        if (out1 === -out2) {
            const facing = out1 * (p2.x - p1.x) > 0;
            if (facing) {
                if (Math.abs(p1.y - p2.y) < 2 && Math.abs(p2.x - p1.x) > 46) return [p1, p2];
                const s1 = { x: p1.x + out1 * 20, y: p1.y };
                const s2 = { x: p2.x + out2 * 20, y: p2.y };
                const midY = (s1.y + s2.y) / 2;
                return [p1, s1, { x: s1.x, y: midY }, { x: s2.x, y: midY }, s2, p2];
            }
            // Terminals point away from each other: route on an outside lane.
            const laneOffset = 74;
            let laneY = Math.max(p1.y, p2.y) + laneOffset;
            if (laneY > VIEW_H - 42) laneY = Math.min(p1.y, p2.y) - laneOffset;
            if (laneY < 42) laneY = Math.max(p1.y, p2.y) + laneOffset;
            const s1x = p1.x + out1 * 24;
            const s2x = p2.x + out2 * 24;
            return [p1, { x: s1x, y: p1.y }, { x: s1x, y: laneY }, { x: s2x, y: laneY }, { x: s2x, y: p2.y }, p2];
        }
        const s1 = { x: p1.x + out1 * 20, y: p1.y };
        const s2 = { x: p2.x + out2 * 20, y: p2.y };
        if (Math.abs(s1.x - s2.x) < 2) return [p1, s1, { x: s1.x, y: s2.y }, s2, p2];
        if (Math.abs(s1.y - s2.y) < 2) return [p1, s1, { x: s2.x, y: s1.y }, s2, p2];
        const midY = (s1.y + s2.y) / 2;
        return [p1, s1, { x: s1.x, y: midY }, { x: s2.x, y: midY }, s2, p2];
    }

    function wirePathD(wire) {
        return roundedPath(wirePoints(wire), 10);
    }

    function svgPoint(evt) {
        const svg = ui.svg;
        if (!svg) return { x: 0, y: 0 };
        const ctm = svg.getScreenCTM && svg.getScreenCTM();
        if (ctm && ctm.inverse && typeof DOMPoint !== 'undefined') {
            try {
                const point = new DOMPoint(evt.clientX, evt.clientY).matrixTransform(ctm.inverse());
                return { x: point.x, y: point.y };
            } catch (_) {}
        }
        const rect = svg.getBoundingClientRect();
        return {
            x: ((evt.clientX - rect.left) / Math.max(1, rect.width)) * VIEW_W,
            y: ((evt.clientY - rect.top) / Math.max(1, rect.height)) * VIEW_H
        };
    }

    function terminalAt(point, excludeKey) {
        let best = null;
        let bestDist = 28;
        state.components.forEach((comp) => {
            ['a', 'b'].forEach((term) => {
                const key = termKey(comp.id, term);
                if (excludeKey && key === excludeKey) return;
                const pos = terminalPos(comp, term);
                const dist = Math.hypot(pos.x - point.x, pos.y - point.y);
                if (dist < bestDist) {
                    bestDist = dist;
                    best = { compId: comp.id, term: term, key: key };
                }
            });
        });
        return best;
    }

    // ---------------------------------------------------------------------
    // SVG rendering
    // ---------------------------------------------------------------------

    function symbolNodes(comp, row) {
        const nodes = [];
        const add = (...items) => items.forEach((item) => { if (item) nodes.push(item); });
        const stroke = 'elv-free-sym-main';
        if (comp.type === 'dcSource') {
            add(
                s('line', { x1: -11, y1: -11, x2: -11, y2: 11, class: stroke, 'stroke-width': 2 }),
                s('line', { x1: -5, y1: -6, x2: -5, y2: 6, class: stroke, 'stroke-width': 3.6 }),
                s('line', { x1: 2, y1: -11, x2: 2, y2: 11, class: stroke, 'stroke-width': 2 }),
                s('line', { x1: 8, y1: -6, x2: 8, y2: 6, class: stroke, 'stroke-width': 3.6 }),
                s('line', { x1: -13, y1: 0, x2: -11, y2: 0, class: stroke }),
                s('line', { x1: 8, y1: 0, x2: 13, y2: 0, class: stroke })
            );
        } else if (comp.type === 'acSource') {
            add(
                s('circle', { cx: 0, cy: 0, r: 11, class: stroke }),
                s('path', { d: 'M-7 0 C-4 -7 -1 -7 1 0 S6 7 8 0', class: stroke, 'stroke-width': 1.8 }),
                s('line', { x1: -13, y1: 0, x2: -11, y2: 0, class: stroke }),
                s('line', { x1: 11, y1: 0, x2: 13, y2: 0, class: stroke })
            );
        } else if (comp.type === 'resistor') {
            add(s('path', {
                d: 'M-13 0 H-9 L-6 -7 L-2 7 L2 -7 L6 7 L9 -7 L11 0 H13',
                class: stroke
            }));
        } else if (comp.type === 'lamp') {
            const rated = Math.max(0.01, Number(comp.props.ratedW) || 5);
            const lit = row ? Math.max(0, row.powerW) / rated : 0;
            const level = lit > 0.9 ? 'bright' : (lit > 0.35 ? 'mid' : (lit > 0.02 ? 'dim' : 'off'));
            add(
                s('circle', { cx: 0, cy: 0, r: 16, class: 'elv-free-glow', 'data-lit': level }),
                s('circle', { cx: 0, cy: 0, r: 10, class: stroke }),
                s('line', { x1: -7, y1: -7, x2: 7, y2: 7, class: stroke, 'stroke-width': 1.6 }),
                s('line', { x1: 7, y1: -7, x2: -7, y2: 7, class: stroke, 'stroke-width': 1.6 })
            );
        } else if (comp.type === 'switch') {
            const closed = comp.props.closed !== false;
            add(
                s('line', { x1: -13, y1: 0, x2: -8, y2: 0, class: stroke }),
                s('circle', { cx: -8, cy: 0, r: 2.4, class: 'elv-free-sym-dot' }),
                s('circle', { cx: 8, cy: 0, r: 2.4, class: 'elv-free-sym-dot' }),
                closed
                    ? s('line', { x1: -8, y1: 0, x2: 8, y2: 0, class: stroke, 'stroke-width': 2.4 })
                    : s('line', { x1: -8, y1: 0, x2: 5, y2: -10, class: stroke, 'stroke-width': 2.4 }),
                s('line', { x1: 8, y1: 0, x2: 13, y2: 0, class: stroke })
            );
        } else if (comp.type === 'fuse') {
            const blown = !!state.blown[comp.id];
            add(
                s('rect', { x: -12, y: -7, width: 24, height: 14, rx: 3, class: blown ? stroke + ' elv-free-sym-danger' : stroke }),
                blown
                    ? s('line', { x1: -8, y1: -5, x2: 8, y2: 5, class: 'elv-free-sym-danger', 'stroke-width': 2 })
                    : s('line', { x1: -12, y1: 0, x2: 12, y2: 0, class: stroke, 'stroke-width': 1.6 }),
                blown ? s('line', { x1: 8, y1: -5, x2: -8, y2: 5, class: 'elv-free-sym-danger', 'stroke-width': 2 }) : null,
                s('line', { x1: -13, y1: 0, x2: -12, y2: 0, class: stroke }),
                s('line', { x1: 12, y1: 0, x2: 13, y2: 0, class: stroke })
            );
        } else if (comp.type === 'ammeter' || comp.type === 'voltmeter') {
            add(
                s('circle', { cx: 0, cy: 0, r: 11, class: stroke }),
                s('text', { x: 0, y: 4, 'text-anchor': 'middle', class: 'elv-free-sym-text' }, comp.type === 'ammeter' ? 'A' : 'V'),
                s('line', { x1: -13, y1: 0, x2: -11, y2: 0, class: stroke }),
                s('line', { x1: 11, y1: 0, x2: 13, y2: 0, class: stroke })
            );
        } else if (comp.type === 'inductor') {
            add(
                s('line', { x1: -13, y1: 0, x2: -10, y2: 0, class: stroke }),
                s('path', { d: 'M-10 0 a3 5 0 0 1 6 0 a3 5 0 0 1 6 0 a3 5 0 0 1 6 0 a3 5 0 0 1 6 0', class: stroke }),
                s('line', { x1: 8, y1: 0, x2: 13, y2: 0, class: stroke })
            );
        } else if (comp.type === 'capacitor') {
            add(
                s('line', { x1: -13, y1: 0, x2: -4, y2: 0, class: stroke }),
                s('line', { x1: -4, y1: -10, x2: -4, y2: 10, class: stroke, 'stroke-width': 2.2 }),
                s('line', { x1: 4, y1: -10, x2: 4, y2: 10, class: stroke, 'stroke-width': 2.2 }),
                s('line', { x1: 4, y1: 0, x2: 13, y2: 0, class: stroke })
            );
        }
        return nodes;
    }

    function readoutFor(comp, row) {
        if (!row) return { lines: ['—', '—'], tone: 'default' };
        const open = row.open;
        if (comp.type === 'dcSource' || comp.type === 'acSource') {
            const deliveredW = -row.powerW;
            return {
                lines: [open ? '—' : 'I ' + fmtAmp(row.iMag), open ? '未接入' : 'P ' + fmtWatt(deliveredW)],
                tone: deliveredW > 0.01 ? 'ok' : 'default'
            };
        }
        if (comp.type === 'resistor') {
            return {
                lines: ['U ' + fmtVolt(row.vMag), 'I ' + fmtAmp(row.iMag)],
                tone: row.powerW > 0.01 ? 'ok' : 'default'
            };
        }
        if (comp.type === 'lamp') {
            const rated = Math.max(0.01, Number(comp.props.ratedW) || 5);
            const pct = row.powerW / rated * 100;
            const over = row.vMag > (Number(comp.props.ratedV) || 12) * 1.1 + 1e-6;
            return {
                lines: [over ? '过压！' : (pct > 1 ? '亮度 ' + fixed(Math.min(999, pct), 0) + '%' : '熄灭'), 'P ' + fmtWatt(row.powerW)],
                tone: over ? 'warn' : (pct > 1 ? 'ok' : 'default')
            };
        }
        if (comp.type === 'switch') {
            const closed = comp.props.closed !== false;
            return {
                lines: [closed ? 'I ' + fmtAmp(row.iMag) : '0.00 A', closed ? '导通' : '点击合闸'],
                tone: closed && row.iMag > 0.002 ? 'ok' : 'default'
            };
        }
        if (comp.type === 'fuse') {
            if (state.blown[comp.id]) return { lines: ['已熔断', '点击更换'], tone: 'danger' };
            return { lines: ['I ' + fmtAmp(row.iMag), '额定 ' + fixed(comp.props.ratedA, 1) + ' A'], tone: 'default' };
        }
        if (comp.type === 'ammeter') {
            return { lines: [fmtAmp(row.iMag), '串联测电流'], tone: row.iMag > 0.002 ? 'ok' : 'default' };
        }
        if (comp.type === 'voltmeter') {
            return { lines: [fmtVolt(row.vMag), '并联测电压'], tone: row.vMag > 0.35 ? 'ok' : 'default' };
        }
        if (comp.type === 'inductor') {
            const xl = 2 * Math.PI * state.freqHz * Math.max(0.001, Number(comp.props.henry) || 0.2);
            return {
                lines: ['XL ' + fmtOhm(xl), 'Q ' + fmtVar(row.reactiveVar)],
                tone: row.iMag > 0.002 ? 'ok' : 'default'
            };
        }
        if (comp.type === 'capacitor') {
            const uf = Math.max(0.001, Number(comp.props.microfarad) || 100);
            const xc = 1 / (2 * Math.PI * state.freqHz * uf * 1e-6);
            return {
                lines: ['XC ' + fmtOhm(xc), 'Q ' + fmtVar(row.reactiveVar)],
                tone: row.iMag > 0.002 ? 'ok' : 'default'
            };
        }
        return { lines: ['—', '—'], tone: 'default' };
    }

    function sourceValueText(comp) {
        const v = Number(comp.props.voltage) || 0;
        if (comp.type === 'acSource') return fixed(v, v % 1 === 0 ? 0 : 1) + ' Vrms ~';
        return fixed(v, v % 1 === 0 ? 0 : 1) + ' V';
    }

    function valueText(comp) {
        if (comp.type === 'dcSource' || comp.type === 'acSource') return sourceValueText(comp);
        if (comp.type === 'resistor') return fmtOhm(comp.props.ohm);
        if (comp.type === 'lamp') return fixed(comp.props.ratedV, 0) + 'V · ' + fixed(comp.props.ratedW, comp.props.ratedW < 1 ? 1 : 0) + 'W';
        if (comp.type === 'switch') return comp.props.closed !== false ? '合闸' : '分闸';
        if (comp.type === 'fuse') return state.blown[comp.id] ? '已熔断' : fixed(comp.props.ratedA, 1) + ' A';
        if (comp.type === 'inductor') return fixed(comp.props.henry, 2) + ' H';
        if (comp.type === 'capacitor') return fmtFarad(comp.props.microfarad);
        if (comp.type === 'ammeter') return '电流表';
        if (comp.type === 'voltmeter') return '电压表';
        return '';
    }

    function buildPart(comp) {
        const sol = state.solution;
        const row = sol && sol.byId ? sol.byId[comp.id] : null;
        const selected = state.selected && state.selected.kind === 'part' && state.selected.id === comp.id;
        const readout = readoutFor(comp, row);
        const tone = readout.tone || 'default';
        const g = s('g', {
            class: 'elv-free-part',
            'data-comp-id': comp.id,
            'data-type': comp.type,
            'data-selected': selected ? 'true' : 'false',
            'data-tone': tone,
            transform: 'translate(' + comp.x + ' ' + comp.y + ')'
        });
        const titleText = typeLabel(comp.type) + ' ' + comp.label
            + (comp.type === 'switch' ? ' · 点击开关可通断，拖动可移动' : ' · 拖动移动，点击选中')
            + (comp.type === 'fuse' && state.blown[comp.id] ? ' · 已熔断，点击可更换' : '');
        g.appendChild(s('title', {}, titleText));
        g.appendChild(s('rect', { x: -CARD_HALF_W, y: -28, width: CARD_HALF_W * 2, height: 56, rx: 10, class: 'elv-free-part-box' }));
        const symbol = s('g', { class: 'elv-free-symbol', transform: 'translate(-33 -1)' }, symbolNodes(comp, row));
        g.appendChild(symbol);
        g.appendChild(s('text', { x: -15, y: -15, class: 'elv-free-part-label' }, comp.label + ' · ' + typeLabel(comp.type)));
        g.appendChild(s('text', { x: -15, y: -1, class: 'elv-free-part-value' }, valueText(comp)));
        g.appendChild(s('text', { x: -15, y: 12, class: 'elv-free-part-readout' }, readout.lines[0]));
        g.appendChild(s('text', { x: -15, y: 23, class: 'elv-free-part-readout', 'data-tone': tone }, readout.lines[1]));
        // Terminals
        ['a', 'b'].forEach((term) => {
            const pos = terminalPos(comp, term);
            const localX = pos.x - comp.x;
            const localY = pos.y - comp.y;
            const v = netVoltage(state.nets, comp.id, term);
            const vTone = toneForVoltage(v);
            const tg = s('g', {
                class: 'elv-free-terminal',
                'data-terminal': termKey(comp.id, term),
                transform: 'translate(' + localX + ' ' + localY + ')'
            });
            tg.appendChild(s('title', {}, '端子 ' + terminalName(comp, term) + '（按住拖到另一端子添加导线）'));
            tg.appendChild(s('circle', { cx: 0, cy: 0, r: 16, class: 'elv-free-terminal-hit' }));
            tg.appendChild(s('circle', { cx: 0, cy: 0, r: 5.4, class: 'elv-free-terminal-dot', 'data-tone': vTone }));
            if (comp.type === 'dcSource' || comp.type === 'acSource') {
                const label = comp.type === 'dcSource' ? (term === 'b' ? '+' : '−') : (term === 'b' ? 'L' : 'N');
                tg.appendChild(s('text', { x: 0, y: -10, class: 'elv-free-terminal-label', 'text-anchor': 'middle' }, label));
            }
            g.appendChild(tg);
        });
        return g;
    }

    function renderScene() {
        if (!ui.wiresLayer || !ui.partsLayer) return;
        H.clear(ui.wiresLayer);
        H.clear(ui.partsLayer);
        H.clear(ui.previewLayer);
        ui.wireEls = {};
        const nets = state.solution && state.solution.nets ? state.solution.nets : null;
        state.wires.forEach((wire) => {
            const d = wirePathD(wire);
            if (!d) return;
            const ca = findComp(wire.a.comp);
            const tone = toneForVoltage(netVoltage(nets, wire.a.comp, wire.a.term));
            const selected = state.selected && state.selected.kind === 'wire' && state.selected.id === wire.id;
            const g = s('g', {
                class: 'elv-free-wire',
                'data-wire-id': wire.id,
                'data-tone': tone,
                'data-selected': selected ? 'true' : 'false'
            });
            g.appendChild(s('title', {}, '导线 ' + terminalName(ca, wire.a.term) + ' ↔ ' + terminalName(findComp(wire.b.comp), wire.b.term)));
            const hit = s('path', { d: d, class: 'elv-free-wire-hit' });
            const line = s('path', { d: d, class: 'elv-free-wire-line' });
            g.appendChild(hit);
            g.appendChild(line);
            ui.wiresLayer.appendChild(g);
            ui.wireEls[wire.id] = { hit: hit, line: line };
        });
        state.components.forEach((comp) => {
            ui.partsLayer.appendChild(buildPart(comp));
        });
    }

    function updateAllWireGeometry() {
        if (!ui.wireEls) return;
        state.wires.forEach((wire) => {
            const refs = ui.wireEls[wire.id];
            if (!refs) return;
            const d = wirePathD(wire);
            refs.hit.setAttribute('d', d);
            refs.line.setAttribute('d', d);
        });
    }

    function drawLinkPreview(point) {
        if (!ui.previewLayer) return;
        H.clear(ui.previewLayer);
        if (!state.link) return;
        const fromComp = findComp(state.link.from.comp);
        if (!fromComp) return;
        const target = state.link.target;
        let pts;
        if (target && findComp(target.compId)) {
            pts = wirePoints({ a: state.link.from, b: { comp: target.compId, term: target.term } });
        } else {
            const p1 = terminalPos(fromComp, state.link.from.term);
            const out = state.link.from.term === 'a' ? -1 : 1;
            const stub = { x: p1.x + out * 22, y: p1.y };
            pts = roundedPath([p1, stub, { x: stub.x, y: point.y }, point], 8);
            ui.previewLayer.appendChild(s('path', { d: pts, class: 'elv-free-link-preview' }));
            ui.previewLayer.appendChild(s('circle', { cx: point.x, cy: point.y, r: 4.5, class: 'elv-free-link-preview-dot' }));
            return;
        }
        ui.previewLayer.appendChild(s('path', { d: roundedPath(pts, 10), class: 'elv-free-link-preview' }));
        const end = terminalPos(findComp(target.compId), target.term);
        ui.previewLayer.appendChild(s('circle', { cx: end.x, cy: end.y, r: 6.5, class: 'elv-free-link-preview-dot' }));
    }

    function drawPlacementGhost(type, point) {
        if (!ui.previewLayer) return;
        H.clear(ui.previewLayer);
        if (!type || !TYPES[type]) return;
        const x = clampX(point.x);
        const y = clampY(point.y);
        ui.previewLayer.appendChild(s('g', { transform: 'translate(' + x + ' ' + y + ')' },
            s('rect', { x: -CARD_HALF_W, y: -28, width: CARD_HALF_W * 2, height: 56, rx: 10, class: 'elv-free-ghost-box' }),
            s('text', { x: 0, y: 4, 'text-anchor': 'middle', class: 'elv-free-ghost-text' }, '放置 ' + typeLabel(type))
        ));
    }

    function markLinkTarget(target) {
        if (!ui.partsLayer) return;
        const nodes = ui.partsLayer.querySelectorAll('.elv-free-terminal');
        nodes.forEach((node) => {
            if (target && node.getAttribute('data-terminal') === target.key) node.setAttribute('data-target', 'true');
            else node.removeAttribute('data-target');
        });
    }

    // ---------------------------------------------------------------------
    // Panels
    // ---------------------------------------------------------------------

    function inlineSelect(labelText, options, value, onChange, ariaLabel) {
        const select = h('select', {
            class: 'elv-select elv-free-inline-select',
            'aria-label': ariaLabel || labelText,
            onchange: (event) => onChange(event.target.value)
        }, options.map((opt) => h('option', { value: String(opt.value) }, opt.label)));
        select.value = String(value);
        return h('label', { class: 'elv-free-inline-field' },
            h('span', {}, labelText),
            select
        );
    }

    function renderTop() {
        if (!ui.topHost) return;
        H.clear(ui.topHost);
        const modeSeg = H.segmented([
            { value: 'dc', label: '直流', icon: 'fa-solid fa-bolt' },
            { value: 'ac', label: '交流', icon: 'fa-solid fa-wave-square' }
        ], state.mode, (val) => switchMode(val), '电路模式');
        const left = h('div', { class: 'elv-free-top-left' }, modeSeg);
        if (state.mode === 'ac') {
            left.appendChild(H.segmented([
                { value: '50', label: '50 Hz' },
                { value: '60', label: '60 Hz' }
            ], String(state.freqHz), (val) => switchFreq(Number(val)), '电源频率'));
        }
        const presetList = PRESETS[state.mode];
        const presetField = inlineSelect('示例电路', presetList.map((p) => ({ value: p.id, label: p.label })), state.presetId,
            (val) => loadPresetWithLog(state.mode, val), '示例电路');
        const counts = state.components.length + ' 元件 · ' + state.wires.length + ' 导线';
        const right = h('div', { class: 'elv-toolbar' },
            presetField,
            pill(state.mode === 'ac' ? '交流有效值 · ' + state.freqHz + ' Hz' : '直流稳态 · 节点矩阵', 'accent', 'fa-solid fa-microchip'),
            pill(counts, 'default')
        );
        ui.topHost.appendChild(h('div', { class: 'elv-module-top' }, left, right));
    }

    function renderPalette() {
        if (!ui.paletteHost) return;
        H.clear(ui.paletteHost);
        const palette = h('div', { class: 'elv-free-palette', role: 'group', 'aria-label': '元件库' });
        PALETTE_ORDER[state.mode].forEach((type) => {
            const def = TYPES[type];
            const active = state.armedType === type;
            const btn = h('button', {
                type: 'button',
                class: 'elv-free-palette-item',
                'data-part-type': type,
                'data-active': active ? 'true' : 'false',
                'aria-pressed': active ? 'true' : 'false',
                title: '点击后在画布放置「' + def.label + '」，或直接拖入画布'
            },
                h('span', { class: 'elv-free-palette-icon' }, icon(def.icon)),
                h('span', { class: 'elv-free-palette-text' },
                    h('strong', {}, def.label),
                    h('small', {}, def.hint)
                )
            );
            bindPaletteDrag(btn, type);
            palette.appendChild(btn);
        });
        const hint = h('span', { class: 'elv-free-palette-hint' },
            state.armedType
                ? '已选择「' + typeLabel(state.armedType) + '」：在画布点击放置（Esc 取消）'
                : '点击元件后在画布放置，或直接拖入画布；从端子圆点拖出导线连接'
        );
        ui.paletteHint = hint;
        ui.deleteBtn = h('button', {
            type: 'button',
            class: 'elv-btn elv-btn-sm',
            title: '删除选中的元件或导线（Delete）',
            onclick: () => deleteSelection()
        }, icon('fa-solid fa-trash-can'), '删除选中');
        const clearBtn = h('button', {
            type: 'button',
            class: 'elv-btn elv-btn-sm elv-btn-danger',
            title: '清空画布上的全部元件与导线',
            onclick: () => clearCanvas()
        }, icon('fa-solid fa-eraser'), '清空画布');
        const actions = h('div', { class: 'elv-free-actions' }, ui.deleteBtn, clearBtn);
        ui.paletteHost.appendChild(h('div', { class: 'elv-free-toolbar-row' }, palette, actions));
        ui.paletteHost.appendChild(h('div', { class: 'elv-free-palette-status' }, hint));
        updateActionButtons();
        if (ui.svg) {
            if (state.armedType) ui.svg.setAttribute('data-armed', 'true');
            else ui.svg.removeAttribute('data-armed');
        }
    }

    function updateActionButtons() {
        if (ui.deleteBtn) {
            const has = !!state.selected;
            ui.deleteBtn.disabled = !has;
        }
    }

    function renderInspector() {
        if (!ui.inspectorHost) return;
        H.clear(ui.inspectorHost);
        ui.inspectLive = null;
        const sel = state.selected;
        if (!sel) {
            ui.inspectorHost.appendChild(H.card('元件检查与参数', pill('未选中', 'default'),
                h('div', { class: 'elv-free-empty-hint' },
                    h('p', {}, '点击画布中的元件或导线即可查看读数与修改参数。'),
                    h('ul', {},
                        h('li', {}, '点击上方元件卡片，再点击画布放置；也可直接拖入。'),
                        h('li', {}, '从元件两端端子圆点按住拖到另一端子，即可添加导线。'),
                        h('li', {}, '拖动元件移动位置；点击开关可直接通断。'),
                        h('li', {}, '选中后按 Delete 删除，Esc 取消放置或连线。')
                    )
                )
            ));
            return;
        }
        if (sel.kind === 'wire') {
            const wire = findWire(sel.id);
            if (!wire) { state.selected = null; renderInspector(); return; }
            const ca = findComp(wire.a.comp);
            const cb = findComp(wire.b.comp);
            const v = netVoltage(state.solution && state.solution.nets, wire.a.comp, wire.a.term);
            const vText = state.mode === 'ac' ? fmtVolt(Math.hypot(v.re, v.im)) + '（RMS）' : fixed(v.re, 2) + ' V';
            ui.inspectorHost.appendChild(H.card('导线检查', pill('已选中导线', 'accent', 'fa-solid fa-plug'),
                H.kv('起点', terminalName(ca, wire.a.term)),
                H.kv('终点', terminalName(cb, wire.b.term)),
                H.kv('节点电位', vText),
                h('div', { class: 'elv-inline-note' }, '导线在仿真中视为理想零电阻，把两端子合并为同一节点。'),
                h('button', {
                    type: 'button', class: 'elv-btn elv-btn-sm elv-btn-danger elv-btn-block',
                    onclick: () => deleteSelection()
                }, icon('fa-solid fa-trash-can'), '删除导线')
            ));
            return;
        }
        const comp = findComp(sel.id);
        if (!comp) { state.selected = null; renderInspector(); return; }
        const def = TYPES[comp.type];
        const cardChildren = [];
        cardChildren.push(H.kv('元件', comp.label + ' · ' + def.label));
        if (comp.type === 'dcSource' || comp.type === 'acSource') {
            const voltageField = H.selectField({
                label: '电源电压（' + (comp.type === 'acSource' ? '有效值 RMS' : '直流') + '）',
                value: String(comp.props.voltage),
                options: VOLTAGE_OPTIONS.map((v) => ({ value: String(v), label: v + (comp.type === 'acSource' ? ' Vrms' : ' V') })),
                onChange: (val) => changeProp(comp, 'voltage', Number(val), '电源电压', (v) => v + (comp.type === 'acSource' ? ' Vrms' : ' V'))
            });
            const rRange = H.rangeField({
                label: '电源内阻（0.05–5 Ω）', min: 0.05, max: 5, step: 0.05, value: Number(comp.props.rIn) || 0.5,
                format: (v) => fixed(v, 2) + ' Ω',
                onInput: (v) => setPropSilent(comp, 'rIn', v)
            });
            rRange.input.addEventListener('change', () => logPropChange(comp, '电源内阻', fixed(comp.props.rIn, 2) + ' Ω'));
            cardChildren.push(voltageField.el, rRange.el);
            cardChildren.push(h('div', { class: 'elv-inline-note' }, comp.type === 'acSource'
                ? '正弦电源 ' + state.freqHz + ' Hz，网络按有效值相量求解；电感/电容的阻抗随频率变化。'
                : '电压源按 Norton 等效求解，内阻越小带载时母线电压越稳。'));
        } else if (comp.type === 'resistor') {
            const ohmRange = H.rangeField({
                label: '电阻值（' + RESISTOR_MIN + '–' + RESISTOR_MAX + ' Ω）', min: RESISTOR_MIN, max: RESISTOR_MAX, step: 1,
                value: Math.round(Number(comp.props.ohm) || 100),
                format: (v) => fmtOhm(v),
                onInput: (v) => setPropSilent(comp, 'ohm', v)
            });
            ohmRange.input.addEventListener('change', () => logPropChange(comp, '电阻值', fmtOhm(comp.props.ohm)));
            cardChildren.push(ohmRange.el);
        } else if (comp.type === 'lamp') {
            const vField = H.selectField({
                label: '灯泡额定电压', value: String(comp.props.ratedV),
                options: LAMP_V_OPTIONS.map((v) => ({ value: String(v), label: v + ' V' })),
                onChange: (val) => changeProp(comp, 'ratedV', Number(val), '额定电压', (v) => v + ' V')
            });
            const wField = H.selectField({
                label: '灯泡额定功率', value: String(comp.props.ratedW),
                options: LAMP_W_OPTIONS.map((w) => ({ value: String(w), label: w + ' W' })),
                onChange: (val) => changeProp(comp, 'ratedW', Number(val), '额定功率', (v) => v + ' W')
            });
            cardChildren.push(vField.el, wField.el,
                h('div', { class: 'elv-inline-note' }, '灯丝等效电阻 R = V²/P = ' + fmtOhm(lampOhm(comp)) + '；按实际功率与额定功率之比估算亮度。'));
        } else if (comp.type === 'switch') {
            const toggle = H.toggleField({
                label: '开关闭合（导通）', checked: comp.props.closed !== false,
                onChange: (checked) => toggleSwitch(comp, checked)
            });
            cardChildren.push(toggle.el, h('div', { class: 'elv-inline-note' }, '也可以直接在画布上点击开关本体切换通断。'));
        } else if (comp.type === 'fuse') {
            const fuseField = H.selectField({
                label: '保险丝额定电流', value: String(comp.props.ratedA),
                options: FUSE_OPTIONS.map((f) => ({ value: String(f), label: f + ' A' })),
                onChange: (val) => changeProp(comp, 'ratedA', Number(val), '额定电流', (v) => v + ' A')
            });
            cardChildren.push(fuseField.el, h('div', { class: 'elv-inline-note' }, '电流超过额定值即熔断并保持开路；更换后需重新求解。'));
        } else if (comp.type === 'inductor') {
            const lRange = H.rangeField({
                label: '电感量（0.01–2 H）', min: 0.01, max: 2, step: 0.01, value: Number(comp.props.henry) || 0.2,
                format: (v) => fixed(v, 2) + ' H',
                onInput: (v) => setPropSilent(comp, 'henry', v)
            });
            lRange.input.addEventListener('change', () => logPropChange(comp, '电感量', fixed(comp.props.henry, 2) + ' H'));
            cardChildren.push(lRange.el, h('div', { class: 'elv-inline-note' }, '感抗 XL = 2πfL，随频率升高而增大，电流滞后电压 90°。'));
        } else if (comp.type === 'capacitor') {
            const cField = H.selectField({
                label: '电容量', value: String(comp.props.microfarad),
                options: CAP_OPTIONS.map((c) => ({ value: String(c), label: fmtFarad(c) })),
                onChange: (val) => changeProp(comp, 'microfarad', Number(val), '电容量', (v) => fmtFarad(v))
            });
            cardChildren.push(cField.el, h('div', { class: 'elv-inline-note' }, '容抗 XC = 1/(2πfC)，随频率升高而减小，电流超前电压 90°。'));
        } else {
            cardChildren.push(h('div', { class: 'elv-inline-note' },
                comp.type === 'ammeter'
                    ? '电流表内阻 1 mΩ，需串联接入回路测量电流。'
                    : '电压表内阻 10 MΩ，需并联在被测元件两端测量电压。'));
        }
        cardChildren.push(h('button', {
            type: 'button', class: 'elv-btn elv-btn-sm elv-btn-danger elv-btn-block',
            onclick: () => deleteSelection()
        }, icon('fa-solid fa-trash-can'), '删除元件 ' + comp.label));
        ui.inspectLive = h('div', { class: 'elv-free-live' });
        cardChildren.push(ui.inspectLive);
        const card = H.card(comp.label + ' · ' + def.label, pill(readoutFor(comp, state.solution && state.solution.byId ? state.solution.byId[comp.id] : null).tone === 'danger' ? '已熔断' : '编辑元件', 'accent', def.icon), ...cardChildren);
        ui.inspectorHost.appendChild(card);
        updateInspectorLive();
    }

    function updateInspectorLive() {
        if (!ui.inspectLive) return;
        H.clear(ui.inspectLive);
        const sel = state.selected;
        if (!sel || sel.kind !== 'part') return;
        const comp = findComp(sel.id);
        if (!comp) return;
        const sol = state.solution;
        const row = sol && sol.byId ? sol.byId[comp.id] : null;
        const readout = readoutFor(comp, row);
        ui.inspectLive.appendChild(h('div', { class: 'elv-free-live-title' }, icon('fa-solid fa-gauge-high'), '实时读数'));
        if (!sol || !sol.ok) {
            ui.inspectLive.appendChild(H.callout('danger', sol && sol.error ? '求解失败：' + sol.error : '等待求解'));
            return;
        }
        if (!row) {
            ui.inspectLive.appendChild(H.callout('info', '当前未接入回路或没有求解结果。'));
            return;
        }
        const rows = [];
        rows.push(H.kv(state.mode === 'ac' ? '端电压（RMS）' : '端电压', fmtVolt(row.vMag)));
        rows.push(H.kv(state.mode === 'ac' ? '电流（RMS）' : '电流', fmtAmp(row.iMag)));
        const signedPower = comp.type === 'dcSource' || comp.type === 'acSource' ? -row.powerW : row.powerW;
        rows.push(H.kv((comp.type === 'dcSource' || comp.type === 'acSource') ? '输出功率' : (state.mode === 'ac' ? '有功功率' : '功率'), fmtWatt(signedPower)));
        if (state.mode === 'ac' && (comp.type === 'inductor' || comp.type === 'capacitor')) {
            rows.push(H.kv('无功功率', fmtVar(row.reactiveVar)));
        }
        if (comp.type === 'lamp') {
            const rated = Math.max(0.01, Number(comp.props.ratedW) || 5);
            rows.push(H.kv('亮度', row.vMag > (Number(comp.props.ratedV) || 12) * 1.1 + 1e-6 ? '过压（危险）' : fixed(Math.min(999, (row.powerW / rated) * 100), 0) + '%'));
        }
        if (comp.type === 'resistor') {
            rows.push(H.kv('灯丝/电阻 R', fmtOhm(comp.props.ohm)));
        }
        rows.push(H.kv('状态', readout.lines[0] + ' · ' + readout.lines[1]));
        rows.forEach((node) => ui.inspectLive.appendChild(node));
        if (comp.type === 'fuse' && state.blown[comp.id]) {
            ui.inspectLive.appendChild(h('button', {
                type: 'button', class: 'elv-btn elv-btn-sm elv-btn-primary elv-btn-block',
                onclick: () => replaceFuse(comp)
            }, icon('fa-solid fa-rotate-left'), '更换保险丝 ' + comp.label));
        }
    }

    function updateSideLive() {
        if (!ui.sideLiveHost) return;
        H.clear(ui.sideLiveHost);
        const sol = state.solution;
        const warnings = state.warnings || [];
        let sourceP = 0;
        let sourceI = 0;
        if (sol && sol.ok && sol.byId) {
            state.components.forEach((comp) => {
                if (comp.type !== 'dcSource' && comp.type !== 'acSource') return;
                const row = sol.byId[comp.id];
                if (!row) return;
                sourceP += -row.powerW;
                sourceI += row.iMag;
            });
        }
        const statusTone = !sol || !sol.ok ? 'danger' : (warnings.some((w) => w.severity === 'danger') ? 'danger' : (warnings.length ? 'warn' : (activeCurrent(sol) ? 'ok' : 'default')));
        const statusText = !sol || !sol.ok ? '求解失败' : (state.components.some((c) => c.type === 'fuse' && state.blown[c.id]) ? '保险丝熔断' : (warnings.length ? warnings.length + ' 项告警' : (activeCurrent(sol) ? '回路导通' : '未通电')));
        ui.sideLiveHost.appendChild(H.card('电路状态', H.pill(statusText, statusTone, 'fa-solid fa-wave-square'),
            H.kv('当前模式', state.mode === 'ac' ? '交流 · ' + state.freqHz + ' Hz · RMS' : '直流稳态'),
            H.kv('电源输出', state.components.some((c) => c.type === 'dcSource' || c.type === 'acSource')
                ? fmtWatt(sourceP) + ' · ' + fmtAmp(sourceI) : '尚未放置电源'),
            H.kv('元件 / 导线', state.components.length + ' / ' + state.wires.length),
            h('div', { class: 'elv-free-legend' },
                h('span', {}, h('i', { class: 'elv-free-legend-dot', 'data-tone': 'pos' }), '正电位 / 带电'),
                h('span', {}, h('i', { class: 'elv-free-legend-dot', 'data-tone': 'neg' }), '负电位'),
                h('span', {}, h('i', { class: 'elv-free-legend-dot', 'data-tone': 'dead' }), '0 V / 断开')
            ),
            warnings.length
                ? h('div', { class: 'elv-free-warning-list' }, warnings.map((w) => H.callout(w.severity === 'danger' ? 'danger' : 'warn', w.text)))
                : null,
            sol && sol.ok && !activeCurrent(sol) ? h('div', { class: 'elv-inline-note' }, '提示：把电源正负端与负载用导线连成闭合回路，或合上串联的开关，电流才会流动。') : null
        ));
    }

    function updateInstruments() {
        const sol = state.solution;
        let sourceP = 0;
        let sourceI = 0;
        let sourceV = 0;
        if (sol && sol.ok && sol.byId) {
            state.components.forEach((comp) => {
                if (comp.type !== 'dcSource' && comp.type !== 'acSource') return;
                const row = sol.byId[comp.id];
                if (!row) return;
                sourceP += -row.powerW;
                sourceI += row.iMag;
                sourceV += row.vMag;
            });
        }
        const sel = state.selected && state.selected.kind === 'part' ? findComp(state.selected.id) : null;
        const selRow = sel && sol && sol.byId ? sol.byId[sel.id] : null;
        const warnCount = (state.warnings || []).length;
        const cards = [
            H.meters([
                { label: '电源输出功率', value: fmtWatt(sourceP).replace(/ (k?W)$/, ''), unit: (fmtWatt(sourceP).match(/ (k?W)$/) || ['', 'W'])[1], icon: 'fa-solid fa-bolt', tone: sourceP > 0.01 ? 'ok' : 'default', sub: state.mode === 'ac' ? '有功功率（RMS）' : 'P = U·I' },
                { label: '电源输出电流', value: fmtAmp(sourceI).replace(/ A$/, ''), unit: 'A', icon: 'fa-solid fa-gauge', tone: sourceI > 10 ? 'warn' : (sourceI > 0.002 ? 'ok' : 'default'), sub: '合计 ' + state.components.length + ' 个元件' },
                { label: '电流表 / 电压表', value: state.components.filter((c) => c.type === 'ammeter').length + ' / ' + state.components.filter((c) => c.type === 'voltmeter').length, unit: '', icon: 'fa-solid fa-gauge-high', tone: 'default', sub: state.wires.length + ' 条导线' },
                { label: '告警', value: String(warnCount), unit: '项', icon: 'fa-solid fa-triangle-exclamation', tone: warnCount ? (state.warnings.some((w) => w.severity === 'danger') ? 'danger' : 'warn') : 'ok', sub: state.blown && Object.keys(state.blown).length ? '保险丝熔断' : '实时求解中' }
            ]),
            H.card('选中元件读数', sel ? pill(typeLabel(sel.type), 'accent', TYPES[sel.type].icon) : pill('未选中', 'default'),
                sel && selRow
                    ? h('div', {},
                        H.kv(sel.label, typeLabel(sel.type) + ' · ' + valueText(sel)),
                        H.kv('电压 / 电流', fmtVolt(selRow.vMag) + ' / ' + fmtAmp(selRow.iMag)),
                        H.kv(sel.type === 'dcSource' || sel.type === 'acSource' ? '输出功率' : '功率', fmtWatt(sel.type === 'dcSource' || sel.type === 'acSource' ? -selRow.powerW : selRow.powerW))
                    )
                    : h('div', { class: 'elv-inline-note' }, sel ? '点击画布中的元件查看读数' : '在画布中点击元件或导线查看详细信息'),
                H.kv('参考量', state.mode === 'ac' ? '有效值 RMS' : '直流瞬时值'),
                H.kv('示例电路', (PRESETS[state.mode].find((p) => p.id === state.presetId) || {}).label || '自定义')
            )
        ];
        ctx.setInstruments(cards);
    }

    let ctx = null;

    function updateMission() {
        const sol = state.solution;
        const active = activeCurrent(sol);
        const hasSource = state.components.some((comp) => comp.type === 'dcSource' || comp.type === 'acSource');
        const steps = [
            {
                label: '在画布中放置至少 2 个元件（含电源）',
                done: state.components.length >= 2 && hasSource,
                detail: state.components.length >= 2 && hasSource
                    ? '已放置 ' + state.components.length + ' 个元件'
                    : '从上方元件库选择电源、开关、电阻或灯泡，点击或拖入画布'
            },
            {
                label: '从端子拖出导线连接回路',
                done: state.wires.length >= 1,
                detail: state.wires.length >= 1 ? '已添加 ' + state.wires.length + ' 条导线' : '按住元件左右两端的端子圆点，拖到另一端子即可连线'
            },
            {
                label: '形成导通的闭合回路（出现电流）',
                done: active,
                detail: active ? '回路导通，观察灯泡亮度、电流表与节点电位' : '将电源与负载连成闭合回路，并确认开关处于合闸状态'
            },
            {
                label: '操作开关、修改参数或更换保险丝',
                done: !!state.flags.interacted,
                detail: state.flags.interacted ? '已完成一次交互操作' : '点击画布上的开关、在右侧修改元件参数或熔断后更换保险丝'
            }
        ];
        let prevDone = true;
        steps.forEach((step) => {
            step.active = !step.done && prevDone;
            prevDone = prevDone && step.done;
        });
        const allDone = steps.every((step) => step.done);
        ctx.setMission({
            code: 'FREE-01',
            title: '自由搭建（无评分）',
            objective: '在画布上自由放置直流或交流元件、手动连线并实时求解；本模式不计分，适合验证串并联、分压、功率与交流阻抗。',
            steps: steps,
            hints: [
                '刚放置的元件两端端子圆点可拖出导线；一条导线两端必须落在不同端子上。',
                '点亮灯泡：把电源、开关、灯泡首尾相连，并合上开关。',
                '尝试把电压表并联在电阻两端、电流表串联进支路，观察读数是否符合欧姆定律。',
                '交流模式下调整电感或电容，观察电流、有功功率与无功功率的变化；保险丝演示电路合闸后会过流熔断。'
            ],
            list: MISSION_LIST,
            currentId: 'free-01',
            onSelect: function () {},
            onReset: function () { loadPresetWithLog(state.mode, state.presetId); },
            status: 'active',
            score: null,
            summary: allDone
                ? '已完成基础搭建并观察到实时求解；继续尝试分压、并联、仪表测量或交流 RLC 电路。'
                : (active
                    ? '回路已导通，可继续调节元件参数或切换交流模式探索阻抗与功率。'
                    : '按步骤放置元件、连线并形成导通回路；右侧检查面板可随时修改参数。')
        });
    }

    function updateBadgesStatus() {
        const sol = state.solution;
        const warnings = state.warnings || [];
        const blown = state.components.filter((comp) => comp.type === 'fuse' && state.blown[comp.id]).length;
        const badges = [
            { text: state.mode === 'ac' ? '交流 ' + state.freqHz + ' Hz · RMS' : '直流稳态', tone: 'accent', icon: state.mode === 'ac' ? 'fa-solid fa-wave-square' : 'fa-solid fa-bolt' },
            { text: state.components.length + ' 元件 · ' + state.wires.length + ' 导线', tone: 'default', icon: 'fa-solid fa-diagram-project' }
        ];
        if (blown) badges.push({ text: blown + ' 个保险丝熔断', tone: 'danger', icon: 'fa-solid fa-triangle-exclamation' });
        else if (warnings.length) badges.push({ text: warnings.length + ' 项告警', tone: warnings.some((w) => w.severity === 'danger') ? 'danger' : 'warn', icon: 'fa-solid fa-triangle-exclamation' });
        else if (activeCurrent(sol)) badges.push({ text: '回路导通', tone: 'ok', icon: 'fa-solid fa-circle-check' });
        ctx.setBadges(badges);

        if (!sol || !sol.ok) ctx.setStatus({ text: '求解失败', tone: 'danger' });
        else if (blown) ctx.setStatus({ text: '保险丝熔断', tone: 'danger' });
        else if (warnings.some((w) => w.severity === 'danger')) ctx.setStatus({ text: '告警', tone: 'danger' });
        else if (warnings.length) ctx.setStatus({ text: '注意', tone: 'warn' });
        else if (activeCurrent(sol)) ctx.setStatus({ text: '运行中', tone: 'safe' });
        else ctx.setStatus({ text: '待接线', tone: 'idle' });
    }

    // ---------------------------------------------------------------------
    // Solver refresh
    // ---------------------------------------------------------------------

    function softRefresh() {
        if (!alive) return;
        const sol = solveNow();
        state.solution = sol;
        state.nets = sol.nets;
        if (sol.newlyBlown && sol.newlyBlown.length) {
            sol.newlyBlown.forEach((item) => {
                ctx.log('保险丝 ' + item.label + ' 熔断：电流 ' + fixed(item.currentA, 2) + ' A 超过额定 ' + fixed(item.ratedA, 1) + ' A，已开路', {
                    code: 'FREE-FUSE', level: 'danger'
                });
                ctx.toast('保险丝 ' + item.label + ' 已熔断（' + fixed(item.currentA, 2) + ' A > ' + fixed(item.ratedA, 1) + ' A）', 'danger');
            });
        }
        state.warnings = buildWarnings(sol);
        renderScene();
        updateInspectorLive();
        updateSideLive();
        updateInstruments();
        updateMission();
        updateBadgesStatus();
    }

    function fullRefresh(options) {
        const opts = options || {};
        if (opts.top) renderTop();
        if (opts.palette) renderPalette();
        if (opts.inspector) renderInspector();
        updateActionButtons();
        softRefresh();
    }

    // ---------------------------------------------------------------------
    // Mutations
    // ---------------------------------------------------------------------

    function switchMode(mode) {
        if (!mode || mode === state.mode) return;
        loadPresetWithLog(mode, DEFAULTS_BY_MODE[mode], true);
    }

    function switchFreq(freq) {
        const f = freq === 60 ? 60 : 50;
        if (state.freqHz === f) return;
        state.freqHz = f;
        state.flags.interacted = true;
        ctx.log('交流频率切换为 ' + f + ' Hz', { code: 'FREE-FREQ', level: 'info' });
        fullRefresh({ top: true, palette: false, inspector: true });
    }

    function loadPresetWithLog(mode, presetId, modeChanged) {
        const targetMode = mode === 'ac' ? 'ac' : 'dc';
        const presetName = (PRESETS[targetMode].find((p) => p.id === presetId) || PRESETS[targetMode][0]).label;
        loadPreset(targetMode, presetId);
        ctx.log((modeChanged ? '切换至' + (targetMode === 'ac' ? '交流' : '直流') + '模式并载入 ' : '载入示例电路：') + presetName, {
            code: 'FREE-PRESET', level: 'info'
        });
        fullRefresh({ top: true, palette: true, inspector: true });
    }

    function armType(type) {
        if (!TYPES[type] || !TYPES[type].modes.includes(state.mode)) return;
        state.armedType = state.armedType === type ? null : type;
        if (state.armedType) ctx.log('选择元件：' + typeLabel(type) + '（在画布中点击放置，Esc 取消）', { code: 'FREE-ARM', level: 'info' });
        renderPalette();
    }

    function makeComponentAt(type, x, y) {
        const def = TYPES[type];
        return {
            id: 'c' + (state.nextComp++),
            type: type,
            x: clampX(x),
            y: clampY(y),
            label: nextLabel(type),
            props: Object.assign({}, def.defaults)
        };
    }

    function placeAt(type, x, y) {
        if (state.components.length >= 128) return ctx.toast('单个实验最多 128 个元件', 'warn');
        const comp = makeComponentAt(type, x, y);
        state.components.push(comp);
        state.selected = { kind: 'part', id: comp.id };
        state.armedType = null;
        state.flags.placed = true;
        ctx.log('放置元件 ' + comp.label + ' · ' + typeLabel(type), { code: 'FREE-PLACE', level: 'info' });
        fullRefresh({ top: true, palette: true, inspector: true });
    }

    function select(sel) {
        const same = (state.selected && sel && state.selected.kind === sel.kind && state.selected.id === sel.id)
            || (!state.selected && !sel);
        if (same) return;
        state.selected = sel;
        renderInspector();
        updateActionButtons();
        softRefresh();
    }

    function clearSelection() {
        if (!state.selected) return;
        state.selected = null;
        renderInspector();
        updateActionButtons();
        softRefresh();
    }

    function toggleSwitch(comp, closed) {
        if (!comp || comp.type !== 'switch') return;
        comp.props.closed = Boolean(closed);
        state.flags.interacted = true;
        ctx.log('开关 ' + comp.label + (comp.props.closed ? ' 合闸' : ' 分闸'), {
            code: 'FREE-SW', level: comp.props.closed ? 'ok' : 'info'
        });
        // Sync an inspector checkbox when toggled from the canvas.
        if (state.selected && state.selected.kind === 'part' && state.selected.id === comp.id) {
            renderInspector();
        }
        softRefresh();
    }

    function replaceFuse(comp) {
        if (!comp || comp.type !== 'fuse' || !state.blown[comp.id]) return;
        delete state.blown[comp.id];
        state.flags.interacted = true;
        ctx.log('更换保险丝 ' + comp.label + '（' + fixed(comp.props.ratedA, 1) + ' A）并重新求解', { code: 'FREE-FUSE', level: 'ok' });
        ctx.toast('已更换 ' + comp.label, 'ok');
        softRefresh();
    }

    function setPropSilent(comp, key, value) {
        if (!comp) return;
        comp.props[key] = value;
        state.flags.interacted = true;
        // A fuse's rating is a physical replacement; changing it resets a blown fuse.
        if (comp.type === 'fuse' && key === 'ratedA') delete state.blown[comp.id];
        softRefresh();
    }

    function logPropChange(comp, labelText, valueText) {
        if (!comp) return;
        ctx.log(comp.label + ' ' + labelText + ' 改为 ' + valueText, { code: 'FREE-PROP', level: 'info' });
    }

    function changeProp(comp, key, value, labelText, format) {
        setPropSilent(comp, key, value);
        logPropChange(comp, labelText, format ? format(value) : String(value));
    }

    function deleteSelection() {
        if (!state.selected) return;
        const sel = state.selected;
        if (sel.kind === 'wire') {
            const wire = findWire(sel.id);
            if (wire) {
                ctx.log('删除导线：' + terminalName(findComp(wire.a.comp), wire.a.term) + ' ↔ ' + terminalName(findComp(wire.b.comp), wire.b.term), {
                    code: 'FREE-DEL', level: 'warn'
                });
                state.wires = state.wires.filter((item) => item.id !== sel.id);
            }
        } else {
            const comp = findComp(sel.id);
            if (comp) {
                ctx.log('删除元件 ' + comp.label + ' · ' + typeLabel(comp.type) + '（同时移除相连导线）', { code: 'FREE-DEL', level: 'warn' });
                state.components = state.components.filter((item) => item.id !== comp.id);
                state.wires = state.wires.filter((wire) => wire.a.comp !== comp.id && wire.b.comp !== comp.id);
                delete state.blown[comp.id];
            }
        }
        state.selected = null;
        state.armedType = null;
        fullRefresh({ top: true, palette: true, inspector: true });
    }

    function clearCanvas() {
        if (!state.components.length && !state.wires.length) {
            ctx.toast('画布已经是空的', 'info');
            return;
        }
        state.components = [];
        state.wires = [];
        state.selected = null;
        state.armedType = null;
        state.blown = {};
        state.flags = freshFlags();
        state.nextComp = 1;
        state.nextWire = 1;
        ctx.log('清空画布：移除全部元件与导线', { code: 'FREE-CLEAR', level: 'warn' });
        fullRefresh({ top: true, palette: true, inspector: true });
    }

    function addWire(from, to) {
        if (!from || !to) return;
        if (state.wires.length >= 512) return ctx.toast('单个实验最多 512 条导线', 'warn');
        const key1 = termKey(from.comp, from.term);
        const key2 = termKey(to.comp, to.term);
        if (key1 === key2) return;
        const duplicate = state.wires.some((wire) => {
            const a = termKey(wire.a.comp, wire.a.term);
            const b = termKey(wire.b.comp, wire.b.term);
            return (a === key1 && b === key2) || (a === key2 && b === key1);
        });
        if (duplicate) {
            ctx.toast('这两个端子之间已经有导线', 'warn');
            return;
        }
        const wire = {
            id: 'w' + (state.nextWire++),
            a: { comp: from.comp, term: from.term },
            b: { comp: to.comp, term: to.term }
        };
        state.wires.push(wire);
        state.flags.wired = true;
        state.selected = { kind: 'wire', id: wire.id };
        ctx.log('连接导线：' + terminalName(findComp(from.comp), from.term) + ' ↔ ' + terminalName(findComp(to.comp), to.term), {
            code: 'FREE-WIRE', level: 'info'
        });
        fullRefresh({ top: true, palette: true, inspector: true });
    }

    // ---------------------------------------------------------------------
    // Pointer interactions
    // ---------------------------------------------------------------------

    function onSvgPointerDown(evt) {
        if (evt.button != null && evt.button !== 0) return;
        if (!alive) return;
        try { if (typeof ui.svg.focus === 'function') ui.svg.focus({ preventScroll: true }); } catch (_) {}
        const point = svgPoint(evt);
        if (state.armedType) {
            const type = state.armedType;
            evt.preventDefault();
            placeAt(type, point.x, point.y);
            return;
        }
        const target = evt.target;
        const terminal = target && target.closest ? target.closest('[data-terminal]') : null;
        const wireEl = target && target.closest ? target.closest('[data-wire-id]') : null;
        const partEl = target && target.closest ? target.closest('[data-comp-id]') : null;

        if (terminal) {
            evt.preventDefault();
            const key = terminal.getAttribute('data-terminal');
            const parts = key.split(':');
            state.link = { from: { comp: parts[0], term: parts[1] }, x: point.x, y: point.y, target: null };
            state.selected = null;
            renderInspector();
            updateActionButtons();
            renderScene();
            markLinkTarget(null);
            drawLinkPreview(point);
            try { ui.svg.setPointerCapture(evt.pointerId); } catch (_) {}
            ui.svg.setAttribute('data-linking', 'true');
            return;
        }
        if (wireEl) {
            evt.preventDefault();
            const id = wireEl.getAttribute('data-wire-id');
            select({ kind: 'wire', id: id });
            return;
        }
        if (partEl) {
            evt.preventDefault();
            const id = partEl.getAttribute('data-comp-id');
            const comp = findComp(id);
            if (!comp) return;
            select({ kind: 'part', id: id });
            state.drag = {
                id: id, pointerId: evt.pointerId,
                start: point, origX: comp.x, origY: comp.y, moved: false
            };
            try { ui.svg.setPointerCapture(evt.pointerId); } catch (_) {}
            ui.svg.setAttribute('data-dragging', 'true');
            return;
        }
        // Background click: deselect.
        clearSelection();
    }

    function onSvgPointerMove(evt) {
        if (!alive) return;
        const point = svgPoint(evt);
        if (state.link) {
            const nearest = terminalAt(point, termKey(state.link.from.comp, state.link.from.term));
            state.link.target = nearest;
            state.link.x = point.x;
            state.link.y = point.y;
            markLinkTarget(nearest);
            drawLinkPreview(point);
            return;
        }
        if (state.drag) {
            const drag = state.drag;
            const comp = findComp(drag.id);
            if (!comp) { state.drag = null; return; }
            const dx = point.x - drag.start.x;
            const dy = point.y - drag.start.y;
            if (!drag.moved && Math.hypot(dx, dy) < 3) return;
            drag.moved = true;
            const nx = clampX(drag.origX + dx);
            const ny = clampY(drag.origY + dy);
            if (nx === comp.x && ny === comp.y) return;
            comp.x = nx;
            comp.y = ny;
            const el = ui.partsLayer ? ui.partsLayer.querySelector('[data-comp-id="' + comp.id + '"]') : null;
            if (el) el.setAttribute('transform', 'translate(' + comp.x + ' ' + comp.y + ')');
            updateAllWireGeometry();
            return;
        }
        if (state.armedType) {
            drawPlacementGhost(state.armedType, point);
        }
    }

    function onSvgPointerUp(evt) {
        if (!alive) return;
        const point = svgPoint(evt);
        if (state.link) {
            const link = state.link;
            const target = terminalAt(point, termKey(link.from.comp, link.from.term));
            state.link = null;
            markLinkTarget(null);
            H.clear(ui.previewLayer);
            ui.svg.removeAttribute('data-linking');
            try { ui.svg.releasePointerCapture(evt.pointerId); } catch (_) {}
            if (target) {
                addWire(link.from, { comp: target.compId, term: target.term });
            }
            return;
        }
        if (state.drag) {
            const drag = state.drag;
            state.drag = null;
            ui.svg.removeAttribute('data-dragging');
            try { ui.svg.releasePointerCapture(evt.pointerId); } catch (_) {}
            const comp = findComp(drag.id);
            if (!comp) return;
            if (!drag.moved && comp.type === 'switch') {
                toggleSwitch(comp, comp.props.closed === false);
                return;
            }
            if (!drag.moved && comp.type === 'fuse' && state.blown[comp.id]) {
                replaceFuse(comp);
                return;
            }
            if (drag.moved) ctx.log('移动元件 ' + comp.label + ' 到 (' + comp.x + ', ' + comp.y + ')', { code: 'FREE-MOVE', level: 'info' });
            softRefresh();
        }
    }

    function onSvgPointerCancel() {
        if (state.link) {
            state.link = null;
            markLinkTarget(null);
            ui.svg.removeAttribute('data-linking');
            H.clear(ui.previewLayer);
        }
        if (state.drag) state.drag = null;
        ui.svg.removeAttribute('data-dragging');
    }

    function onSvgPointerLeave() {
        if (!state.link && !state.drag && state.armedType) {
            H.clear(ui.previewLayer);
        }
    }

    function onSvgKeyDown(evt) {
        if (evt.key === 'Delete' || evt.key === 'Backspace') {
            if (state.selected) {
                evt.preventDefault();
                deleteSelection();
            } else if (state.armedType || state.link) {
                evt.preventDefault();
                state.armedType = null;
                state.link = null;
                H.clear(ui.previewLayer);
                ui.svg.removeAttribute('data-linking');
                renderPalette();
            }
        } else if (evt.key === 'Escape') {
            if (state.link || state.drag) {
                state.link = null;
                state.drag = null;
                ui.svg.removeAttribute('data-dragging');
                ui.svg.removeAttribute('data-linking');
                markLinkTarget(null);
                H.clear(ui.previewLayer);
            } else if (state.armedType) {
                state.armedType = null;
                H.clear(ui.previewLayer);
                renderPalette();
            } else if (state.selected) {
                clearSelection();
            }
        }
    }

    // Palette drag-to-canvas (pointer events) and click-to-arm.
    function bindPaletteDrag(btn, type) {
        btn.addEventListener('pointerdown', (evt) => {
            if (evt.button != null && evt.button !== 0) return;
            const startX = evt.clientX;
            const startY = evt.clientY;
            let ghost = null;
            let active = false;
            const onMove = (moveEvt) => {
                if (!active && Math.hypot(moveEvt.clientX - startX, moveEvt.clientY - startY) < 8) return;
                if (!active) {
                    active = true;
                    ghost = h('div', { class: 'elv-free-drag-ghost' }, icon(TYPES[type].icon), ' ' + TYPES[type].label);
                    document.body.appendChild(ghost);
                    if (palDrag) palDrag.moved = true;
                }
                if (ghost) {
                    ghost.style.left = moveEvt.clientX + 'px';
                    ghost.style.top = moveEvt.clientY + 'px';
                }
                moveEvt.preventDefault();
            };
            const cleanup = () => {
                window.removeEventListener('pointermove', onMove);
                window.removeEventListener('pointerup', onUp);
                window.removeEventListener('pointercancel', onCancel);
                if (ghost && ghost.parentNode) ghost.parentNode.removeChild(ghost);
                ghost = null;
                palDrag = null;
                palDragCleanup = null;
            };
            const onUp = (upEvt) => {
                const wasActive = active;
                cleanup();
                if (!wasActive) return;
                const svg = ui.svg;
                if (!svg || !alive) return;
                const rect = svg.getBoundingClientRect();
                if (upEvt.clientX < rect.left || upEvt.clientX > rect.right || upEvt.clientY < rect.top || upEvt.clientY > rect.bottom) return;
                const point = svgPoint(upEvt);
                placeAt(type, point.x, point.y);
            };
            const onCancel = cleanup;
            palDrag = { type: type, moved: false };
            palDragCleanup = cleanup;
            window.addEventListener('pointermove', onMove, { passive: false });
            window.addEventListener('pointerup', onUp);
            window.addEventListener('pointercancel', onCancel);
        });
        btn.addEventListener('click', () => {
            if (palDrag && palDrag.moved) return;
            armType(type);
        });
    }

    // ---------------------------------------------------------------------
    // Root construction & registration
    // ---------------------------------------------------------------------

    function buildRoot(root) {
        ui = {};
        ui.topHost = h('div', { class: 'elv-free-top-host' });
        ui.paletteHost = h('div', { class: 'elv-free-palette-host' });
        ui.inspectorHost = h('div', { class: 'elv-free-inspector-host' });
        ui.sideLiveHost = h('div', { class: 'elv-free-live-host' });
        const svg = s('svg', {
            class: 'elv-free-svg',
            viewBox: '0 0 ' + VIEW_W + ' ' + VIEW_H,
            preserveAspectRatio: 'xMidYMid meet',
            role: 'group',
            'aria-roledescription': '电路画布',
            tabindex: '0',
            'aria-label': '自由搭建电路画布：点击放置元件，拖动元件移动，从端子圆点拖出导线连接'
        });
        const defs = s('defs', {},
            s('pattern', { id: 'elvFreeGrid', width: 20, height: 20, patternUnits: 'userSpaceOnUse' },
                s('path', { d: 'M 20 0 L 0 0 0 20', class: 'elv-free-gridline', fill: 'none' })
            )
        );
        svg.appendChild(defs);
        svg.appendChild(s('rect', { x: 0, y: 0, width: VIEW_W, height: VIEW_H, class: 'elv-free-canvas-bg' }));
        svg.appendChild(s('rect', { x: 0, y: 0, width: VIEW_W, height: VIEW_H, class: 'elv-free-grid-fill', fill: 'url(#elvFreeGrid)' }));
        ui.wiresLayer = s('g', { class: 'elv-free-wires' });
        ui.partsLayer = s('g', { class: 'elv-free-parts' });
        ui.previewLayer = s('g', { class: 'elv-free-preview', 'pointer-events': 'none' });
        svg.appendChild(ui.wiresLayer);
        svg.appendChild(ui.partsLayer);
        svg.appendChild(ui.previewLayer);
        ui.svg = svg;
        svg.addEventListener('pointerdown', onSvgPointerDown);
        svg.addEventListener('pointermove', onSvgPointerMove);
        svg.addEventListener('pointerup', onSvgPointerUp);
        svg.addEventListener('pointercancel', onSvgPointerCancel);
        svg.addEventListener('pointerleave', onSvgPointerLeave);
        svg.addEventListener('keydown', onSvgKeyDown);

        const canvasWrap = h('div', { class: 'elv-free-canvas-wrap' }, svg);
        const canvasCard = H.card('自由搭建画布',
            h('div', { class: 'elv-free-canvas-pills' },
                pill('拖动元件 · 从端子拖线', 'accent', 'fa-solid fa-diagram-project'),
                pill('吸附 20px', 'default')
            ),
            canvasWrap,
            h('div', { class: 'elv-inline-note' }, '点击上方元件卡片再把鼠标移到画布点击放置，或直接把卡片拖入画布；按住元件左右两端的端子圆点拖到另一端子即可连线。点击开关可直接通断，选中后按 Delete 删除。')
        );
        const stage = h('div', { class: 'elv-free-stage' },
            ui.topHost,
            ui.paletteHost,
            canvasCard
        );
        const side = h('aside', { class: 'elv-free-side', 'aria-label': '元件检查与电路状态' },
            ui.inspectorHost,
            ui.sideLiveHost
        );
        root.appendChild(h('div', { class: 'elv-free-grid' }, stage, side));
    }

    Lab.registerModule({
        id: 'free',
        name: '自由搭建 · 拖放元件与连线',
        shortName: '自由搭建',
        subtitle: '元件 · 连线 · 实时求解',
        icon: 'fa-solid fa-diagram-project',
        tagline: '在自由电路画布上手动放置直流/交流电源、电阻、灯泡、开关、保险丝、电感、电容与仪表，从端子拖出导线任意连接，实时查看电压、电流、功率与熔断。',
        notes: NOTES,
        mount: function (host, context) {
            ctx = context;
            alive = true;
            palDrag = null;
            state = makeState('dc');
            const root = h('div', { class: 'elv-module elv-free-root' });
            host.appendChild(root);
            buildRoot(root);
            loadPreset('dc', 'series');
            ctx.experiment(state, {
                omit: ['solution', 'nets', 'warnings', 'drag', 'link'], variable: ['components', 'wires'],
                validate: validCircuit
            });
            ctx.setTitle('自由搭建 · 拖放元件与连线', '点击或拖入元件放置，从端子拖出导线连接；实时求解直流或交流电路。');
            ctx.setStatus({ text: '待接线', tone: 'idle' });
            if (!ctx.restoring) ctx.log('进入自由搭建：已载入基础串联回路示例，可放置元件、连线或切换示例', { code: 'FREE-BOOT', level: 'info' });
            fullRefresh({ top: true, palette: true, inspector: true });
            ctx.onEngineReady(function () { /* JS solver is authoritative; WASM linear kernels assist other modules */ });
            const stop = function () {
                alive = false;
                if (state) { state.drag = null; state.link = null; }
                if (palDragCleanup) palDragCleanup();
                palDrag = null;
            };
            ctx.onCleanup(stop);
            return { destroy: stop };
        }
    });
})();
