/**
 * ELV Lab — Network engineer module.
 *
 * Two interactive views:
 *  - T568B termination bench with pin-level editing and a wiremap tester.
 *  - PoE switch budget planner (802.3af/at/bt, 100 m channel, cable drop).
 *
 * Registers itself with WindBlogElvLab; all calculations come from
 * WindBlogElvCore (no hard-coded results).
 */
(function () {
    'use strict';

    const Lab = window.WindBlogElvLab;
    const Core = window.WindBlogElvCore;
    if (!Lab || !Core) return;

    const H = Lab.helpers;
    const h = H.h;
    const icon = H.icon;
    const fixed = H.fixed;
    const pill = H.pill;

    const FAULT_PRESETS = {
        swap36: { label: '3/6 线对反接（故障）', endB: ['wo', 'o', 'g', 'b', 'wb', 'wg', 'wbr', 'br'] },
        swap12: { label: '1/2 线序交换（故障）', endB: ['o', 'wo', 'wg', 'b', 'wb', 'g', 'wbr', 'br'] },
        open5: { label: '5 脚开路（故障）', endB: ['wo', 'o', 'wg', 'b', null, 'g', 'wbr', 'br'] },
        t568b: { label: '标准 T568B', endB: Core.t568Standard('B') },
        t568a: { label: 'T568A（交叉线）', endB: Core.t568Standard('A') }
    };

    const SWITCH_MODELS = [
        { value: '370', label: '24 口 PoE 交换机 · 370W 预算', budgetW: 370 },
        { value: '740', label: '48 口 PoE 交换机 · 740W 预算', budgetW: 740 }
    ];

    const POE_MISSION_PORTS = [
        { name: '办公区 AP-1', classId: 'bt3', lengthM: 90, awg: 24, active: true },
        { name: '会议室 AP-2', classId: 'bt3', lengthM: 95, awg: 24, active: true },
        { name: '走廊 AP-3', classId: 'bt3', lengthM: 80, awg: 24, active: true },
        { name: '大厅 AP-4', classId: 'bt3', lengthM: 100, awg: 24, active: true },
        { name: '车间 AP-5', classId: 'bt3', lengthM: 120, awg: 24, active: true },
        { name: '仓库 AP-6', classId: 'bt3', lengthM: 85, awg: 23, active: true },
        { name: '门禁控制器', classId: 'at', lengthM: 60, awg: 24, active: true },
        { name: '主入口摄像头', classId: 'at', lengthM: 70, awg: 24, active: true },
        { name: '访客终端', classId: 'af', lengthM: 45, awg: 24, active: true }
    ];

    const FAULT_PIN_LABELS = {
        ok: '正常',
        open: '开路',
        wrong: '错线',
        swap: '反接',
        cross: '错位',
        short: '短路'
    };

    function statusTone(status) {
        if (status === 'ok') return 'ok';
        if (status === 'open' || status === 'short') return 'danger';
        return 'warn';
    }

    function colorName(id) {
        return id && Core.WIRE_INFO[id] ? Core.WIRE_INFO[id].name : '未压线';
    }

    function wireChip(id, opts) {
        const options = opts || {};
        const info = id ? Core.WIRE_INFO[id] : null;
        return h('span', { class: 'elv-wire-chip' + (options.selected ? ' is-selected' : '') },
            info ? H.swatch(info.color, info) : h('span', { class: 'elv-swatch elv-swatch-empty' }),
            h('span', {}, info ? info.name : '空')
        );
    }

    function deepCopyPorts(ports) {
        return ports.map((port) => Object.assign({}, port));
    }

    Lab.registerModule({
        id: 'network',
        name: '网工 · T568B 端接与 PoE 供电规划',
        shortName: '网工',
        subtitle: 'T568B · PoE · 线序测试',
        icon: 'fa-solid fa-network-wired',
        tagline: '逐针压接水晶头、用虚拟测线仪定位线序故障，并在 100m 信道与 PoE 预算内完成交换机供电规划。',
        notes: [
            {
                title: 'T568A / T568B 线序',
                text: 'T568B（引脚 1→8）：白橙、橙、白绿、蓝、白蓝、绿、白棕、棕。\nT568A：白绿、绿、白橙、蓝、白蓝、橙、白棕、棕。\n线对（TIA/EIA-568）：蓝 4-5、橙 1-2、绿 3-6、棕 7-8；3 与 6 必须属于同一对双绞线。\n直通线两端同为 T568B（或同为 T568A）；交叉线一端 A 一端 B（交换 1-2 与 3-6）。现代千兆口普遍支持 Auto-MDI/X，但工程交付仍应统一线序并做线号与认证测试。'
            },
            {
                title: 'PoE 标准与预算口径',
                text: '802.3af Type 1：PSE 15.4W / PD 12.95W，2 对线。\n802.3at Type 2：PSE 30W / PD 25.5W，2 对线。\n802.3bt Type 3：PSE 60W / PD 51W，4 对线。\n802.3bt Type 4：PSE 90W / PD 71.3W，4 对线。\n交换机 PoE 预算按端口 Class 的 PSE 最大分配功率累加，再预留 80% 余量更稳妥。'
            },
            {
                title: '100m 信道与线缆压降',
                text: '双绞线信道总长上限 100m（永久链路 90m + 跳线 10m）。\n模型取 24AWG 铜导体约 0.084 Ω/m、23AWG 约 0.067 Ω/m，PSE 标称 53V。\naf/at 使用 2 对线（一对正、一对负，每对两根并联），环路电阻约为单根导体 100m 电阻；bt 使用 4 对线，环路电阻减半。\nPD 端实际功率与线缆压降按恒功率二次方程求解；线损过大时 PD 端可能无法获得标称功率。'
            },
            {
                title: '模型边界与认证测试',
                text: '本测线仪只做逻辑线序（通断/错线/反接/交叉）判断，不测量插入损耗、NEXT、回波损耗、时延偏离等 Cat5e/Cat6 认证指标；真实工程需使用认证级线缆测试仪。\nPoE 计算忽略 PD 的 LLDP 分级协商、浪涌/启动冲击与供电线对选择（Alternative A/B）；实际以交换机与设备规格书为准。'
            }
        ],

        mount: function (host, ctx) {
            const state = {
                view: 't568',
                missionId: 'net-t568',
                endB: FAULT_PRESETS.swap36.endB.slice(),
                selectedPin: null,
                selectedWire: null,
                tester: null,
                testedOnce: false,
                testsRun: 0,
                poeBudgetW: 370,
                poePorts: deepCopyPorts(POE_MISSION_PORTS),
                passed: {}
            };
            const root = h('div', { class: 'elv-module' });
            host.appendChild(root);
            let alive = true;
            let renderTimer = null;

            // Form controls (select/checkbox/number) fire change on blur; rebuilding
            // the DOM synchronously inside that handler removes the focused node
            // mid-blur. Defer those renders one tick.
            function scheduleRender() {
                if (!alive || renderTimer) return;
                renderTimer = setTimeout(() => {
                    renderTimer = null;
                    if (alive) renderAll();
                }, 0);
            }

            function switchView(view, missionId) {
                state.view = view;
                state.missionId = missionId || (view === 't568' ? 'net-t568' : 'net-poe');
                ctx.log('切换至「' + (view === 't568' ? '水晶头 T568B' : 'PoE 供电预算') + '」视图', { code: 'NET', level: 'info' });
                renderAll();
            }

            // ---------------- T568 actions ----------------

            function placeWire(color, pinIndex) {
                const from = state.endB.indexOf(color);
                if (from === pinIndex) return false;
                if (from >= 0) {
                    const replaced = state.endB[pinIndex];
                    state.endB[pinIndex] = color;
                    state.endB[from] = replaced;
                } else {
                    state.endB[pinIndex] = color;
                }
                return true;
            }

            function onPinClick(pinIndex) {
                if (state.selectedWire) {
                    const color = state.selectedWire;
                    if (placeWire(color, pinIndex)) {
                        ctx.log('将 ' + colorName(color) + ' 压入第 ' + (pinIndex + 1) + ' 脚', { code: 'NET-PIN', level: 'info' });
                    }
                    state.selectedWire = null;
                    state.selectedPin = null;
                    state.tester = null;
                    renderAll();
                    return;
                }
                if (state.selectedPin == null) {
                    if (state.endB[pinIndex] == null) {
                        ctx.toast('该脚为空：请先在下方选择一种线色，再点击针脚压接。', 'warn');
                        return;
                    }
                    state.selectedPin = pinIndex;
                    renderAll();
                    return;
                }
                if (state.selectedPin === pinIndex) {
                    state.selectedPin = null;
                    renderAll();
                    return;
                }
                const a = state.selectedPin;
                const b = pinIndex;
                const tmp = state.endB[a];
                state.endB[a] = state.endB[b];
                state.endB[b] = tmp;
                state.selectedPin = null;
                state.tester = null;
                ctx.log('交换第 ' + (a + 1) + ' 脚与第 ' + (b + 1) + ' 脚线序', { code: 'NET-SWAP', level: 'info' });
                renderAll();
            }

            function onPaletteClick(color) {
                state.selectedWire = state.selectedWire === color ? null : color;
                state.selectedPin = null;
                renderAll();
            }

            function runTester() {
                const result = Core.analyzeCable({ endB: state.endB, reference: 'B' });
                state.tester = result;
                state.testedOnce = true;
                state.testsRun += 1;
                if (result.passed) {
                    ctx.log('测线仪：8 针全通，直通 T568B 判定通过', { code: 'NET-PASS', level: 'ok' });
                    ctx.toast('测线仪通过：T568B 直通线序正确', 'ok');
                } else if (result.crossover) {
                    ctx.log('测线仪：检测到 T568A ↔ T568B 交叉线（1↔3、2↔6）', { code: 'NET-CROSS', level: 'warn' });
                    ctx.toast('检测到交叉线：本任务要求 T568B 直通线', 'warn');
                } else {
                    const bad = result.pins.filter((pin) => pin.status !== 'ok').map((pin) => '#' + pin.pin + ' ' + FAULT_PIN_LABELS[pin.status]).join('、');
                    ctx.log('测线仪未通过：' + bad, { code: 'NET-FAIL', level: 'warn' });
                    ctx.toast('测线仪未通过：' + bad, 'warn');
                }
                renderAll();
            }

            function applyPreset(key) {
                const preset = FAULT_PRESETS[key] || FAULT_PRESETS.t568b;
                state.endB = preset.endB.slice();
                state.selectedPin = null;
                state.selectedWire = null;
                state.tester = null;
                state.testedOnce = false;
                ctx.log('载入预设：' + preset.label, { code: 'NET-PRESET', level: 'info' });
                scheduleRender();
            }

            // ---------------- PoE actions ----------------

            function poeResult() {
                return Core.poeBudget({
                    switchBudgetW: state.poeBudgetW,
                    ports: state.poePorts.map((port) => ({
                        active: port.active,
                        classId: port.classId,
                        lengthM: port.lengthM,
                        awg: port.awg
                    }))
                });
            }

            function updatePort(index, patch, logText) {
                const port = state.poePorts[index];
                if (!port) return;
                Object.assign(port, patch);
                if (logText) ctx.log(logText, { code: 'POE', level: 'info' });
                scheduleRender();
            }

            function changeBudget(value) {
                const model = SWITCH_MODELS.find((item) => item.value === String(value));
                state.poeBudgetW = model ? model.budgetW : 370;
                ctx.log('交换机 PoE 预算切换为 ' + state.poeBudgetW + 'W', { code: 'POE', level: 'info' });
                scheduleRender();
            }

            // ---------------- Mission ----------------

            function t568Mission() {
                const standardB = Core.matchT568Standard(state.endB) === 'B';
                const tester = state.tester;
                const steps = [
                    {
                        label: '运行测线仪定位故障',
                        done: state.testedOnce,
                        active: !state.testedOnce,
                        detail: state.testedOnce ? '已完成线序扫描' : '先测试再动手修改，避免盲目返工'
                    },
                    {
                        label: '按 T568B 修正 B 端线序',
                        done: standardB,
                        active: state.testedOnce && !standardB,
                        detail: standardB ? 'B 端 8 针符合 T568B' : '可选中线色后点击针脚，或依次点击两针交换'
                    },
                    {
                        label: '重新测试并确认 8 针全通',
                        done: Boolean(tester && tester.passed),
                        active: standardB && !(tester && tester.passed),
                        detail: tester && tester.passed ? '直通 T568B 线序通过' : '修改线序后测试结果会自动失效，需要重新测试'
                    }
                ];
                const passed = steps.every((step) => step.done);
                return {
                    code: 'NET-01',
                    title: '水晶头返工与测线',
                    objective: 'A 端为标准 T568B，B 端疑似线对压错：先用测线仪定位，再修正 B 端并重新测试通过。',
                    steps,
                    hints: [
                        'T568B：1 白橙、2 橙、3 白绿、4 蓝、5 白蓝、6 绿、7 白棕、8 棕。',
                        '点击 3 号针脚后再点击 6 号针脚即可交换两脚；也可以从线色板选线后点击针脚。',
                        '3 与 6 必须是一对双绞线；测线仪通过后任务即完成。'
                    ],
                    status: passed ? 'passed' : 'active',
                    score: passed ? 100 : null,
                    summary: passed
                        ? '已按 T568B 标准完成返工并通过测线仪，符合 3-6 线对与直通线序要求。'
                        : '当前 B 端尚未通过 T568B 验证。'
                };
            }

            function poeMission() {
                const result = poeResult();
                const classesMatch = state.poePorts.every((port, index) =>
                    POE_MISSION_PORTS[index] && port.classId === POE_MISSION_PORTS[index].classId);
                const allActive = state.poePorts.every((port) => port.active);
                const allLengthsOk = state.poePorts.every((port) => port.lengthM <= 100 && port.lengthM > 0);
                const budgetOk = state.poeBudgetW >= 740 && !result.exceeded;
                const warningsClean = !result.exceeded && !result.warnings.some((w) => w.code === 'POE-BUDGET' || w.code === 'POE-DROP' || w.code === 'CABLE-LENGTH');
                const steps = [
                    {
                        label: '选择 740W 交换机并核对总预算',
                        done: budgetOk,
                        active: !budgetOk,
                        detail: budgetOk ? '预算 ' + result.totalAllocW.toFixed(1) + 'W / 740W' : '当前 ' + result.totalAllocW.toFixed(1) + 'W 超过 ' + state.poeBudgetW + 'W'
                    },
                    {
                        label: '修复超长链路（所有线缆 ≤ 100m）',
                        done: allLengthsOk,
                        active: !allLengthsOk,
                        detail: allLengthsOk ? '全部链路满足 100m 信道限制' : '存在超过 100m 的链路，需缩短或改走光纤/中继'
                    },
                    {
                        label: '保持全部设备在线且 Class 不降级',
                        done: allActive && classesMatch,
                        active: !(allActive && classesMatch),
                        detail: allActive ? (classesMatch ? '9 台设备按额定 Class 供电' : '不可通过降低 Class 来凑预算') : '不可简单断电，需保证设备全部在线'
                    },
                    {
                        label: '预算与线损均无告警',
                        done: warningsClean,
                        active: !warningsClean,
                        detail: result.warnings.length ? result.warnings[0].text : '预算与线缆压降检查通过'
                    }
                ];
                const passed = steps.every((step) => step.done);
                return {
                    code: 'NET-02',
                    title: 'PoE 智能供电规划',
                    objective: '9 台 AP/摄像头/门禁需要全部在线供电：选对交换机预算、修复超长链路，且不能靠断电或降级 Class 凑数。',
                    steps,
                    hints: [
                        '5 台 bt3 AP 每台按 60W 预算、3 台 at 与 1 台 af，总预算约 405W，370W 交换机不够。',
                        '把长度超过 100m 的链路改到 100m 以内再观察是否还有线损告警。',
                        '所有 9 台设备必须保持启用，Class 必须与设备额定值一致。'
                    ],
                    status: passed ? 'passed' : 'active',
                    score: passed ? 100 : null,
                    summary: passed
                        ? 'PoE 预算、信道长度与设备等级全部满足要求，9 台设备可稳定上线。'
                        : '仍有约束未满足，请检查预算、线长、在线状态与设备 Class。'
                };
            }

            function resetCurrentMission() {
                if (state.missionId === 'net-t568') {
                    state.endB = FAULT_PRESETS.swap36.endB.slice();
                    state.selectedPin = null;
                    state.selectedWire = null;
                    state.tester = null;
                    state.testedOnce = false;
                    state.testsRun = 0;
                } else {
                    state.poeBudgetW = 370;
                    state.poePorts = deepCopyPorts(POE_MISSION_PORTS);
                }
                delete state.passed[state.missionId];
                ctx.log('已重置任务 ' + state.missionId, { code: 'RESET', level: 'info' });
                renderAll();
            }

            function selectMission(id) {
                state.missionId = id;
                state.view = id === 'net-poe' ? 'poe' : 't568';
                ctx.log('载入任务：' + (id === 'net-poe' ? 'PoE 智能供电规划' : '水晶头返工与测线'), { code: 'NET', level: 'info' });
                renderAll();
            }

            function updateMission() {
                const mission = state.missionId === 'net-poe' ? poeMission() : t568Mission();
                mission.list = [
                    { id: 'net-t568', title: 'NET-01 水晶头返工' },
                    { id: 'net-poe', title: 'NET-02 PoE 供电规划' }
                ];
                mission.currentId = state.missionId;
                mission.onSelect = selectMission;
                mission.onReset = resetCurrentMission;
                if (mission.status === 'passed' && !state.passed[state.missionId]) {
                    state.passed[state.missionId] = true;
                    ctx.log('任务完成：' + mission.code + ' ' + mission.title + '（100 分）', { code: 'PASS', level: 'ok' });
                    ctx.toast('任务完成：' + mission.title, 'ok');
                }
                ctx.setMission(mission);
            }

            // ---------------- T568 rendering ----------------

            function renderConnector(interactive) {
                const endA = Core.t568Standard('B');
                const pins = interactive ? state.endB : endA;
                const result = interactive ? state.tester : null;
                const wrap = h('div', { class: 'elv-rj45' + (interactive ? '' : ' elv-rj45-fixed') },
                    h('div', { class: 'elv-rj45-head' },
                        h('span', {}, interactive ? 'B 端 · 交互压接' : 'A 端 · 已端接 T568B'),
                        h('span', { class: 'elv-rj45-hint' }, interactive ? '点击针脚选择 / 交换' : '参考端')
                    ),
                    h('div', { class: 'elv-rj45-pins' },
                        Array.from({ length: 8 }, (_, index) => {
                            const colorId = pins[index];
                            const info = colorId ? Core.WIRE_INFO[colorId] : null;
                            const pinResult = result ? result.pins[index] : null;
                            const selected = interactive && state.selectedPin === index;
                            const tone = pinResult ? statusTone(pinResult.status) : (selected ? 'accent' : 'off');
                            const classes = 'elv-rj45-pin' + (selected ? ' is-selected' : '') + (pinResult ? ' is-tested' : '');
                            const children = [
                                h('span', { class: 'elv-rj45-num' }, String(index + 1)),
                                h('span', { class: 'elv-rj45-swatch' },
                                    info ? h('span', { class: 'elv-rj45-wire' + (info.stripe ? ' is-stripe' : ''), style: { backgroundColor: info.color } }) : h('span', { class: 'elv-rj45-wire is-empty' })
                                ),
                                h('span', { class: 'elv-rj45-name' }, info ? info.name : '空'),
                                h('span', { class: 'elv-led', 'data-tone': tone, 'aria-hidden': 'true' })
                            ];
                            if (interactive) {
                                return h('button', {
                                    type: 'button',
                                    class: classes,
                                    'aria-label': '第 ' + (index + 1) + ' 脚，当前 ' + (info ? info.name : '空'),
                                    'aria-pressed': selected ? 'true' : 'false',
                                    onclick: () => onPinClick(index)
                                }, children);
                            }
                            return h('div', { class: classes }, children);
                        })
                    )
                );
                return wrap;
            }

            function renderT568Left() {
                const presetKey = Object.keys(FAULT_PRESETS).find((key) =>
                    FAULT_PRESETS[key].endB.length === state.endB.length
                    && FAULT_PRESETS[key].endB.every((color, index) => color === state.endB[index]));
                const presetSelect = H.selectField({
                    label: '故障预设 / 快捷场景',
                    value: presetKey || '',
                    options: Object.keys(FAULT_PRESETS).map((key) => ({ value: key, label: FAULT_PRESETS[key].label }))
                        .concat(presetKey ? [] : [{ value: '', label: '自定义 / 已修改' }]),
                    onChange: (value) => { if (value) applyPreset(value); }
                });
                const palette = h('div', { class: 'elv-palette' },
                    Core.WIRE_ORDER.map((colorId) => {
                        const info = Core.WIRE_INFO[colorId];
                        const used = state.endB.indexOf(colorId) >= 0;
                        const selected = state.selectedWire === colorId;
                        return h('button', {
                            type: 'button',
                            class: 'elv-pick',
                            'data-selected': selected ? 'true' : 'false',
                            'data-used': used ? 'true' : 'false',
                            'aria-pressed': selected ? 'true' : 'false',
                            title: '选择 ' + info.name + ' 线色',
                            onclick: () => onPaletteClick(colorId)
                        }, H.swatch(info.color, info), h('span', {}, info.name));
                    })
                );
                const statusTip = state.selectedWire
                    ? '已选择「' + colorName(state.selectedWire) + '」：点击 B 端任意针脚压入（若该线已在其他针脚，则两脚交换）。'
                    : state.selectedPin != null
                        ? '已选中第 ' + (state.selectedPin + 1) + ' 脚：再点击另一针脚可交换线序。'
                        : '从线色板选择线色后点击针脚压接，或依次点击两个针脚交换线序。';
                return h('div', { class: 'elv-card' },
                    h('div', { class: 'elv-card-title' }, h('span', {}, '端接台'), h('small', {}, 'T568B 直通线')),
                    renderConnector(false),
                    h('div', { class: 'elv-rj45-arrow' }, icon('fa-solid fa-arrow-down-long'), h('span', {}, '线缆 8 芯 · 3-6 为同一线对')),
                    renderConnector(true),
                    h('div', { class: 'elv-field' },
                        h('div', { class: 'elv-field-label' }, '线色板（T568B 八色）'),
                        palette
                    ),
                    h('div', { class: 'elv-callout', 'data-tone': 'info' }, icon('fa-solid fa-hand-pointer'), h('div', {}, statusTip)),
                    h('div', { class: 'elv-toolbar' },
                        h('button', { type: 'button', class: 'elv-btn elv-btn-primary', onclick: runTester }, icon('fa-solid fa-wave-square'), '运行测线仪'),
                        presetSelect.el,
                        h('button', {
                            type: 'button',
                            class: 'elv-btn elv-btn-ghost',
                            onclick: () => {
                                state.endB = new Array(8).fill(null);
                                state.tester = null;
                                state.selectedPin = null;
                                state.selectedWire = null;
                                ctx.log('清空 B 端线序，开始自由端接', { code: 'NET-CLEAR', level: 'info' });
                                renderAll();
                            }
                        }, icon('fa-solid fa-eraser'), '清空 B 端')
                    ),
                    h('div', { class: 'elv-inline-note' }, '提示：标准 T568B 为 白橙 / 橙 / 白绿 / 蓝 / 白蓝 / 绿 / 白棕 / 棕。修改任意线序后，上次测试结果会自动失效。')
                );
            }

            function renderT568Right() {
                const result = state.tester;
                let summary;
                if (!result) {
                    summary = H.callout('info', '尚未测试。压接或修正完成后，点击“运行测线仪”检查 8 针通断与线序。');
                } else if (result.passed) {
                    summary = H.callout('ok', '8 针全通，线序为标准 T568B 直通线，可用于千兆链路。');
                } else if (result.crossover) {
                    summary = H.callout('warn', '检测到 T568A ↔ T568B 交叉线（1↔3、2↔6）。旧设备直连可能可用，但本任务要求两端 T568B 直通。');
                } else {
                    const parts = [];
                    if (result.counts.open) parts.push(result.counts.open + ' 针开路');
                    if (result.counts.short) parts.push(result.counts.short + ' 针短路');
                    if (result.counts.wrong) parts.push(result.counts.wrong + ' 针错线/反接');
                    if (result.counts.cross) parts.push(result.counts.cross + ' 针错位');
                    summary = H.callout('danger', '测线失败：检测到 ' + (parts.join('、') || '线序错误') + '。请对照下表逐针修正后重新测试。');
                }

                const pinRows = result
                    ? h('div', { class: 'elv-tester-pins' },
                        result.pins.map((pin) => {
                            const info = Core.WIRE_INFO[pin.expected];
                            const actual = pin.actual ? Core.WIRE_INFO[pin.actual] : null;
                            return h('div', { class: 'elv-tester-row', 'data-tone': statusTone(pin.status) },
                                h('span', { class: 'elv-tester-pin' }, '#' + pin.pin),
                                h('span', { class: 'elv-tester-wire' }, H.swatch(info.color, info), info.name),
                                h('span', { class: 'elv-tester-arrow' }, '→'),
                                h('span', { class: 'elv-tester-wire' }, actual ? [H.swatch(actual.color, actual), actual.name] : '空'),
                                pill(FAULT_PIN_LABELS[pin.status] || pin.status, statusTone(pin.status))
                            );
                        })
                    )
                    : h('div', { class: 'elv-empty' }, icon('fa-solid fa-plug', 'text-lg'), h('span', {}, '等待测线结果'));

                const refTable = h('table', { class: 'elv-table' },
                    h('thead', {}, h('tr', {}, h('th', {}, '脚位'), h('th', {}, 'T568B'), h('th', {}, 'T568A'))),
                    h('tbody', {}, Array.from({ length: 8 }, (_, index) => {
                        const b = Core.WIRE_INFO[Core.T568_PINOUT.B[index]];
                        const a = Core.WIRE_INFO[Core.T568_PINOUT.A[index]];
                        const actual = state.endB[index];
                        const rowTone = result && result.pins[index].status !== 'ok' ? 'warn' : 'default';
                        return h('tr', { 'data-tone': rowTone },
                            h('td', {}, String(index + 1)),
                            h('td', {}, h('span', { class: 'elv-ref-wire' }, H.swatch(b.color, b), b.name, actual === b.id ? ' ✓' : '')),
                            h('td', {}, h('span', { class: 'elv-ref-wire' }, H.swatch(a.color, a), a.name, actual === a.id ? ' ✓' : ''))
                        );
                    }))
                );

                return h('div', { class: 'elv-card' },
                    h('div', { class: 'elv-card-title' }, h('span', {}, '测线仪与线序速查'), h('small', {}, result ? '已测试 ' + state.testsRun + ' 次' : '待测试')),
                    summary,
                    pinRows,
                    h('div', { class: 'elv-table-wrap' }, refTable),
                    h('div', { class: 'elv-inline-note' }, '线序判断基于逻辑连通性；真实链路认证还需验证衰减、串扰与时延等指标。')
                );
            }

            // ---------------- PoE rendering ----------------

            function renderPoe() {
                const result = poeResult();
                const usedPct = Math.min(100, result.usedPct);
                const barTone = result.exceeded ? 'danger' : result.usedPct > 80 ? 'warn' : 'ok';
                const fill = h('div', { class: 'elv-progress-fill' });
                fill.style.width = usedPct + '%';
                fill.dataset.tone = barTone;

                const budgetSelect = H.selectField({
                    label: 'PoE 交换机预算',
                    value: String(state.poeBudgetW),
                    options: SWITCH_MODELS.map((model) => ({ value: model.value, label: model.label })),
                    onChange: changeBudget,
                    hint: '总预算按端口 Class 的 PSE 最大分配功率累加'
                });

                const rows = state.poePorts.map((port, index) => {
                    const portResult = result.ports[index] && result.ports[index].budget;
                    const isMissionPort = Boolean(POE_MISSION_PORTS[index]);
                    const expectedClass = isMissionPort ? POE_MISSION_PORTS[index].classId : null;
                    const classWarn = isMissionPort && port.classId !== expectedClass;
                    const lengthWarn = port.lengthM > 100;
                    let rowTone = 'default';
                    if (!port.active || !portResult || !portResult.feasible || classWarn || lengthWarn) rowTone = lengthWarn || (portResult && !portResult.feasible) ? 'danger' : 'warn';
                    else if (portResult.pseAllocW >= 60) rowTone = 'default';

                    const classOptions = Object.keys(Core.POE_CLASSES).map((id) => ({
                        value: id,
                        label: Core.POE_CLASSES[id].label + ' · ' + Core.POE_CLASSES[id].pseW + 'W'
                    }));
                    const classSelect = h('select', {
                        class: 'elv-select elv-table-select',
                        'aria-label': port.name + ' 供电等级',
                        onchange: (event) => updatePort(index, { classId: event.target.value }, port.name + ' Class 改为 ' + event.target.value.toUpperCase())
                    }, classOptions.map((opt) => h('option', { value: opt.value, selected: opt.value === port.classId }, opt.label)));
                    classSelect.value = port.classId;

                    const lengthInput = h('input', {
                        class: 'elv-input elv-table-input',
                        type: 'number',
                        min: 1,
                        max: 150,
                        step: 5,
                        value: port.lengthM,
                        'aria-label': port.name + ' 线缆长度（米）',
                        onchange: (event) => {
                            const value = Math.max(1, Math.min(150, Math.round(Number(event.target.value) || 1)));
                            updatePort(index, { lengthM: value }, port.name + ' 线缆长度设为 ' + value + 'm');
                        }
                    });
                    const awgSelect = h('select', {
                        class: 'elv-select elv-table-select',
                        'aria-label': port.name + ' 线规',
                        onchange: (event) => updatePort(index, { awg: Number(event.target.value) }, port.name + ' 线规改为 ' + event.target.value + 'AWG')
                    }, [24, 23].map((awg) => h('option', { value: String(awg), selected: Number(port.awg) === awg }, awg + 'AWG')));
                    awgSelect.value = String(port.awg);

                    const activeCheck = h('input', {
                        type: 'checkbox',
                        class: 'elv-checkbox',
                        checked: port.active,
                        'aria-label': port.name + ' 启用供电',
                        onchange: (event) => updatePort(index, { active: event.target.checked }, port.name + (event.target.checked ? ' 启用' : ' 停用'))
                    });

                    let statusCell;
                    if (!port.active) {
                        statusCell = pill('未启用', 'default');
                    } else if (!portResult) {
                        statusCell = pill('无数据', 'default');
                    } else if (!portResult.lengthOk) {
                        statusCell = pill('>100m', 'danger');
                    } else if (!portResult.feasible) {
                        statusCell = pill('线损过大', 'danger');
                    } else if (classWarn) {
                        statusCell = pill('Class 不符', 'warn');
                    } else if (portResult.pdDeliveredW < portResult.pdTargetW - 0.1) {
                        statusCell = pill('PD 不足', 'warn');
                    } else {
                        statusCell = pill('正常', 'ok');
                    }

                    return h('tr', { 'data-tone': rowTone === 'default' ? 'default' : rowTone },
                        h('td', {}, String(index + 1)),
                        h('td', {}, h('span', { class: 'elv-poe-name' }, port.name, isMissionPort ? h('small', {}, '必保') : null)),
                        h('td', {}, classSelect),
                        h('td', {}, h('div', { class: 'elv-poe-length' }, lengthInput, h('span', {}, 'm'))),
                        h('td', {}, awgSelect),
                        h('td', {}, activeCheck),
                        h('td', {}, portResult && port.active ? fixed(portResult.pseAllocW, 1) + ' W' : '—'),
                        h('td', {}, portResult && port.active && portResult.feasible ? fixed(portResult.pdDeliveredW, 1) + ' W' : '—'),
                        h('td', {}, portResult && port.active && portResult.vPd != null ? fixed(portResult.vPd, 1) + ' V' : '—'),
                        h('td', {}, statusCell)
                    );
                });

                const warningNodes = result.warnings.length
                    ? h('div', { class: 'elv-warning-list' }, result.warnings.map((warn) => H.callout(warn.severity === 'danger' ? 'danger' : 'warn', warn.text)))
                    : H.callout('ok', '当前 PoE 预算、线缆长度与线损检查全部通过。');

                const summary = h('div', { class: 'elv-card' },
                    h('div', { class: 'elv-toolbar' },
                        budgetSelect.el,
                        h('div', { class: 'elv-toolbar-spacer' }),
                        pill('总分配 ' + fixed(result.totalAllocW, 1) + ' W / ' + result.switchBudgetW + ' W', result.exceeded ? 'danger' : result.usedPct > 80 ? 'warn' : 'ok', 'fa-solid fa-bolt'),
                        pill('余量 ' + fixed(result.headroomW, 1) + ' W', result.headroomW < 0 ? 'danger' : 'accent')
                    ),
                    h('div', { class: 'elv-progress', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(result.usedPct)), 'aria-label': 'PoE 预算使用率' }, fill),
                    h('div', { class: 'elv-inline-note' }, '已分配 ' + fixed(result.totalAllocW, 1) + 'W（' + fixed(result.usedPct, 1) + '%）· 估算实际 PSE 输入 ' + fixed(result.totalActualW, 1) + 'W · 线损 ' + fixed(result.totalLossW, 1) + 'W · 在线端口 ' + result.activePorts + '/' + state.poePorts.length),
                    warningNodes
                );

                const table = h('div', { class: 'elv-card' },
                    h('div', { class: 'elv-card-title' }, h('span', {}, '端口供电规划'), h('small', {}, '修改后实时重算')),
                    h('div', { class: 'elv-table-wrap' },
                        h('table', { class: 'elv-table elv-poe-table' },
                            h('thead', {}, h('tr', {},
                                h('th', {}, '#'), h('th', {}, '设备'), h('th', {}, 'PoE Class'),
                                h('th', {}, '长度'), h('th', {}, '线规'), h('th', {}, '启用'),
                                h('th', {}, 'PSE 分配'), h('th', {}, 'PD 可用'), h('th', {}, 'PD 电压'), h('th', {}, '状态')
                            )),
                            h('tbody', {}, rows)
                        )
                    ),
                    h('div', { class: 'elv-inline-note' }, '线缆信道上限 100m；bt 使用 4 对线，af/at 使用 2 对线。线损按 53V PSE、24AWG≈0.084Ω/m、23AWG≈0.067Ω/m 估算。')
                );

                return h('div', { class: 'elv-poe-view' }, summary, table);
            }

            // ---------------- Instruments ----------------

            function updateInstruments() {
                if (state.view === 't568') {
                    const result = state.tester;
                    const badPins = result ? result.pins.filter((pin) => pin.status !== 'ok').length : null;
                    const standard = state.endB.every(Boolean)
                        ? (Core.matchT568Standard(state.endB) || '非标准')
                        : '缺线';
                    const linkType = result ? (result.passed ? '直通 T568B' : result.crossover ? 'A/B 交叉' : '故障') : '—';
                    ctx.setInstruments(H.meters([
                        {
                            label: '测线状态',
                            value: !result ? '未测试' : result.passed ? '通过' : '未通过',
                            icon: 'fa-solid fa-wave-square',
                            tone: !result ? 'default' : result.passed ? 'ok' : 'danger',
                            sub: result ? '已测试 ' + state.testsRun + ' 次' : '点击运行测线仪'
                        },
                        {
                            label: '异常针脚',
                            value: badPins == null ? '—' : String(badPins),
                            unit: badPins == null ? '' : '针',
                            icon: 'fa-solid fa-triangle-exclamation',
                            tone: badPins == null ? 'default' : badPins === 0 ? 'ok' : 'warn',
                            sub: result ? (badPins === 0 ? '8 针全通' : '对照线序速查逐针排查') : '等待测试'
                        },
                        {
                            label: 'B 端线序',
                            value: standard,
                            icon: 'fa-solid fa-plug',
                            tone: standard === 'B' ? 'ok' : standard === '缺线' ? 'warn' : 'warn',
                            sub: '目标：T568B'
                        },
                        {
                            label: '链路类型',
                            value: linkType,
                            icon: 'fa-solid fa-network-wired',
                            tone: result && result.passed ? 'ok' : result && result.crossover ? 'warn' : 'default',
                            sub: result && result.crossover ? '1↔3 / 2↔6 交叉' : '直通线判据'
                        }
                    ]));
                    return;
                }
                const result = poeResult();
                const pdTotal = result.ports.reduce((sum, row) => sum + (row.budget && row.active ? row.budget.pdDeliveredW || 0 : 0), 0);
                const warnCount = result.warnings.length;
                ctx.setInstruments([
                    H.meters([
                        {
                            label: 'PoE 预算使用',
                            value: fixed(result.totalAllocW, 1),
                            unit: 'W',
                            icon: 'fa-solid fa-bolt',
                            tone: result.exceeded ? 'danger' : result.usedPct > 80 ? 'warn' : 'ok',
                            sub: fixed(result.usedPct, 1) + '% / ' + result.switchBudgetW + 'W'
                        },
                        {
                            label: '剩余预算',
                            value: fixed(result.headroomW, 1),
                            unit: 'W',
                            icon: 'fa-solid fa-gauge-high',
                            tone: result.headroomW < 0 ? 'danger' : result.headroomW < result.switchBudgetW * 0.2 ? 'warn' : 'ok',
                            sub: '建议预留 ≥ 20%'
                        },
                        {
                            label: '估算 PSE 输入',
                            value: fixed(result.totalActualW, 1),
                            unit: 'W',
                            icon: 'fa-solid fa-plug',
                            sub: '线损 ' + fixed(result.totalLossW, 1) + ' W'
                        },
                        {
                            label: 'PD 端可用合计',
                            value: fixed(pdTotal, 1),
                            unit: 'W',
                            icon: 'fa-solid fa-network-wired',
                            tone: 'accent',
                            sub: '在线端口 ' + result.activePorts + '/' + state.poePorts.length
                        }
                    ]),
                    H.card('告警与约束', pill(warnCount ? warnCount + ' 项告警' : '无告警', warnCount ? 'warn' : 'ok'),
                        h('div', { class: 'elv-inline-note' },
                            result.exceeded
                                ? '总预算分配超过交换机 PoE 上限，请更换更高预算机型或调整供电方案。'
                                : warnCount
                                    ? '请逐项处理告警；关键设备不建议长时间超过 80% 预算运行。'
                                    : '预算、100m 信道与 PD 压降均在允许范围内。'),
                        H.kv('总预算', result.switchBudgetW + ' W'),
                        H.kv('PSE 分配', fixed(result.totalAllocW, 1) + ' W'),
                        H.kv('PD 电压范围', '42.5 – 57 V (at/bt)')
                    )
                ]);
            }

            // ---------------- Root render ----------------

            function renderAll() {
                if (renderTimer) {
                    clearTimeout(renderTimer);
                    renderTimer = null;
                }
                H.clear(root);
                const tabs = H.segmented([
                    { value: 't568', label: '水晶头 T568B', icon: 'fa-solid fa-plug' },
                    { value: 'poe', label: 'PoE 供电预算', icon: 'fa-solid fa-bolt' }
                ], state.view, (value) => switchView(value), '网工子视图');
                root.appendChild(h('div', { class: 'elv-module-top' },
                    tabs,
                    h('div', { class: 'elv-toolbar' },
                        pill(state.view === 't568' ? 'TIA/EIA-568 · 8 针线序' : 'IEEE 802.3af/at/bt', 'accent', 'fa-solid fa-network-wired'),
                        pill('纯本地计算', 'ok', 'fa-solid fa-shield-halved')
                    )
                ));
                if (state.view === 't568') {
                    root.appendChild(h('div', { class: 'elv-split' }, renderT568Left(), renderT568Right()));
                    const result = state.tester;
                    if (!result) ctx.setStatus({ text: '待测试', tone: 'idle' });
                    else if (result.passed) ctx.setStatus({ text: '测线通过', tone: 'safe' });
                    else ctx.setStatus({ text: '测线异常', tone: 'warn' });
                } else {
                    root.appendChild(renderPoe());
                    const result = poeResult();
                    if (result.exceeded) ctx.setStatus({ text: 'PoE 预算超限', tone: 'danger' });
                    else if (result.warnings.length) ctx.setStatus({ text: '存在告警', tone: 'warn' });
                    else ctx.setStatus({ text: 'PoE 供电正常', tone: 'safe' });
                }
                updateInstruments();
                updateMission();
            }

            ctx.setTitle('网工 · T568B 端接与 PoE 供电规划', '逐针压接水晶头、用虚拟测线仪定位故障，并完成 100m 信道与 PoE 预算规划。');
            ctx.setBadges([
                { text: 'T568A/B', tone: 'accent' },
                { text: 'PoE 802.3af/at/bt', tone: 'default' },
                { text: '100m 信道', tone: 'default' }
            ]);
            ctx.setStatus({ text: '待机', tone: 'idle' });
            ctx.onEngineReady((status) => {
                ctx.log('物理引擎就绪：' + (status === 'wasm' ? 'Rust WASM' : 'JS 回退'), { code: 'ENGINE', level: status === 'wasm' ? 'ok' : 'warn' });
            });
            ctx.experiment(state, { variable: ['endB'], validate: x => ['t568', 'poe'].includes(x.view) &&
                x.missionId === (x.view === 'poe' ? 'net-poe' : 'net-t568') &&
                (x.selectedPin == null || (Number.isInteger(x.selectedPin) && x.selectedPin >= 0 && x.selectedPin < 8)) &&
                (x.selectedWire == null || Object.hasOwn(Core.WIRE_INFO, x.selectedWire)) &&
                x.endB.length === 8 && x.endB.every(id => id === null || Object.hasOwn(Core.WIRE_INFO, id)) &&
                x.poePorts.every(port => Object.hasOwn(Core.POE_CLASSES, port.classId) && port.lengthM >= 1 &&
                    port.lengthM <= 150 && [23, 24].includes(port.awg)) });
            if (state.tester) state.tester = Core.analyzeCable({ endB: state.endB, reference: 'B' });
            renderAll();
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
