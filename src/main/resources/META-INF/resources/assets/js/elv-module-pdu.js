/**
 * ELV Lab — PDU distribution module.
 *
 * Simulates a 12-outlet rack PDU: single-phase 16A / 32A and three-phase 32A
 * (220V per phase). Every reading (phase current, load %, neutral current,
 * current unbalance, outlet current) comes from WindBlogElvCore.pduLoads and
 * live module state. Three guided missions cover phase balancing, single-phase
 * overload recovery, and a free sandbox.
 *
 * Registers itself with WindBlogElvLab.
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

    const OUTLET_COUNT = 12;
    const OUTLET_LIMIT_A = 10; // IEC 60320 C13 outlet limit
    const UNBALANCE_LIMIT = 10; // percent, engineering target
    const NEUTRAL_PF = 0.95; // Core.pduLoads neutral vector assumption
    const VOLTAGE = 220;

    // Local device presets (name, active power W, power factor).
    const PRESETS = {
        empty: { id: 'empty', label: '空', w: 0, pf: 1 },
        switch: { id: 'switch', label: '交换机', w: 45, pf: 0.9 },
        router: { id: 'router', label: '路由器', w: 60, pf: 0.9 },
        kvm: { id: 'kvm', label: 'KVM', w: 30, pf: 0.9 },
        server: { id: 'server', label: '服务器', w: 350, pf: 0.95 },
        storage: { id: 'storage', label: '存储', w: 600, pf: 0.95 },
        gpu: { id: 'gpu', label: 'GPU服务器', w: 1200, pf: 0.97 }
    };
    const DEVICE_ORDER = ['empty', 'switch', 'router', 'kvm', 'server', 'storage', 'gpu'];

    // PDU-01: 6× GPU + 4× storage + 2× servers, initial phases from the brief.
    const BALANCE_DEVICES = [
        'gpu', 'gpu', 'gpu', 'gpu', 'gpu', 'gpu',
        'storage', 'storage', 'storage', 'storage',
        'server', 'server'
    ];
    const BALANCE_PHASES = [0, 0, 1, 1, 0, 1, 0, 0, 1, 1, 0, 0];
    const BALANCE_NAMES = [
        'GPU-1', 'GPU-2', 'GPU-3', 'GPU-4', 'GPU-5', 'GPU-6',
        '存储-1', '存储-2', '存储-3', '存储-4',
        '服务器-1', '服务器-2'
    ];

    // PDU-02: 5 fixed devices on a single-phase 16A PDU.
    const OVERLOAD_DEVICES = ['gpu', 'gpu', 'storage', 'server', 'switch'];
    const OVERLOAD_NAMES = ['GPU-1', 'GPU-2', '存储', '服务器', '交换机'];
    const OVERLOAD_CRITICAL = [2, 3, 4];

    // PDU-03 sandbox defaults: a modestly unbalanced three-phase rack.
    const SANDBOX_PRESET = [
        'gpu', 'gpu', 'storage', 'storage', 'server', 'server',
        'switch', 'router', 'kvm', 'empty', 'empty', 'empty'
    ];
    const SANDBOX_PHASES = [0, 1, 2, 0, 1, 2, 0, 1, 2, 0, 0, 0];
    const SANDBOX_ON = [true, true, true, true, true, true, true, true, true, false, false, false];

    const MISSIONS = {
        'pdu-balance': { id: 'pdu-balance', code: 'PDU-01', title: '三相 PDU 负载均衡' },
        'pdu-overload': { id: 'pdu-overload', code: 'PDU-02', title: '单相 PDU 过载处置' },
        'pdu-sandbox': { id: 'pdu-sandbox', code: 'PDU-03', title: '自由配置实验' }
    };
    const MISSION_LIST = [
        { id: 'pdu-balance', title: 'PDU-01 三相负载均衡' },
        { id: 'pdu-overload', title: 'PDU-02 单相过载处置' },
        { id: 'pdu-sandbox', title: 'PDU-03 自由配置' }
    ];

    const NOTES = [
        {
            title: '80% 连续负载规则',
            text: '本模块以 80% 额定电流作为“接近上限”告警线、100% 额定作为跳闸线。80% 连续负载余量常见于 NEC 约定、UPS/PDU 厂商安装建议与机房设计实践，但并非所有 IEC/GB 场景都强制要求同一比例；实际允许连续运行电流取决于断路器脱扣曲线、环境温度、海拔、机柜内温升与线缆载流量。对长时间满载运行，应按设备规格书与项目规范重新核算余量。'
        },
        {
            title: '三相 PDU 与相别分配',
            text: '三相 32A PDU（3p32）通常由 380V 三相输入分接为 L1/L2/L3 三路相线，每相相对中性线（N）为 220V，单相出口按机身标识固定或可切换归属相别。把 GPU、存储等大功率设备均匀分配到三相可降低各相电流与中性线电流，减少局部发热与压降。本模块允许在三相任务与沙盒中调整每个插座的相别；真实 PDU 的出口相别多为硬件固定，采购与上架前需按机柜负载表规划。界面采用高对比相色（L1 琥珀 / L2 青 / L3 紫）便于区分；实际导线色标以 IEC 60446 / GB 规范为准：L1 棕、L2 黑、L3 灰、N 蓝、PE 黄绿。'
        },
        {
            title: '出口限值与连接方式',
            text: 'IEC 60320 C13 插座额定 10A，C19 插座额定 16A；32A 输入 PDU 也可能全部采用 C13 出口。因此即使相断路器未跳闸，单个出口电流超过 10A 仍需告警并改用 C19 出口或分散负载。本模块对每个通电插座单独校核 10A 限值；当前内置设备预设最大 1200W（约 5.62A），若后续接入更大功率负载该告警会生效。模型不模拟 C13/C19 端子温升、插头接触电阻、线缆压接质量与插排串接（daisy-chain）等现场风险。'
        },
        {
            title: '中性线电流与计算方法',
            text: '三相中性线电流由 Core.pduLoads 按三相矢量合成计算，简化假设三相均为线性负载且功率因数统一取 0.95、三相电压对称 120°、稳态正弦。实际设备 PF 与相位略有差异，且开关电源的 3 次谐波会在中性线叠加，因此真实中性线电流可能高于本估算值。电流不平衡度按各相电流计算：平均电流 avg = (I1+I2+I3)/3，最大偏差 maxDev = max|I−avg|，不平衡度 = maxDev ÷ avg × 100%；单相 PDU 记为 0%。每相电流由该相设备视在功率之和 ÷ 220V 得到。'
        },
        {
            title: '稳态模型边界与验证建议',
            text: '各相保护按独立断路器简化：相电流 > 100% 额定判为跳闸，> 80% 额定判为告警；不模拟反时限热脱扣曲线、温度降额、电子脱扣、出口级保险、上电浪涌（inrush）、UPS 切换瞬态与负载启动冲击。稳态分配不含线路阻抗、压降与发热耦合，也不模拟机柜 PDU 的级联/串接。真实送电前应使用钳形电流表与带计量功能的 PDU（逐口/逐相电流、电压、功率）核对负载，并结合断路器规格与现场规范验证；本工具仅用于教学演练与方案预演。'
        }
    ];

    function pad2(value) {
        return String(value).padStart(2, '0');
    }

    function makeOutlets(devices, phases, onFlags) {
        const list = [];
        for (let i = 0; i < OUTLET_COUNT; i++) {
            const presetId = devices[i] || 'empty';
            const phase = phases && phases[i] != null ? phases[i] : 0;
            const on = onFlags ? Boolean(onFlags[i]) : presetId !== 'empty';
            list.push({ on, presetId, phase });
        }
        return list;
    }

    function buildScenario(missionId) {
        if (missionId === 'pdu-overload') {
            return { pduType: '1p16', outlets: makeOutlets(OVERLOAD_DEVICES, null, null) };
        }
        if (missionId === 'pdu-sandbox') {
            return { pduType: '3p32', outlets: makeOutlets(SANDBOX_PRESET, SANDBOX_PHASES, SANDBOX_ON) };
        }
        return { pduType: '3p32', outlets: makeOutlets(BALANCE_DEVICES, BALANCE_PHASES, null) };
    }

    Lab.registerModule({
        id: 'pdu',
        name: 'PDU 配电 · 单相/三相负载与相平衡',
        shortName: 'PDU',
        subtitle: '单/三相 · 相平衡 · 过载',
        icon: 'fa-solid fa-plug',
        tagline: '在 16A/32A 单相与 32A 三相 PDU 上逐口开关与分配相别，实时核算相电流、中性线电流与不平衡度，演练 80% 连续负载与过载处置。',
        notes: NOTES,

        mount: function (host, ctx) {
            const state = {
                missionId: 'pdu-balance',
                pduType: '3p32',
                outlets: [],
                violations: [],
                passed: {},
                lastResultState: null
            };

            const root = h('div', { class: 'elv-module elv-pdu-root' });
            host.appendChild(root);
            let alive = true;
            let renderTimer = null;

            // Select/checkbox/button changes can fire on blur; rebuild the stage
            // on the next tick instead of synchronously removing focused nodes.
            function scheduleRender() {
                if (!alive || renderTimer) return;
                renderTimer = setTimeout(function () {
                    renderTimer = null;
                    if (alive) renderAll();
                }, 0);
            }

            // -------------------------------------------------------------
            // Scenario / mission state
            // -------------------------------------------------------------

            function resetScenarioFor(missionId) {
                const scenario = buildScenario(missionId);
                state.pduType = scenario.pduType;
                state.outlets = scenario.outlets;
                state.violations = [];
                state.lastResultState = null;
                state.passed[missionId] = false;
            }

            function resetCurrentMission() {
                const meta = MISSIONS[state.missionId] || MISSIONS['pdu-balance'];
                resetScenarioFor(state.missionId);
                ctx.log('已重置任务 ' + meta.code + ' · ' + meta.title, { code: 'RESET', level: 'info' });
                scheduleRender();
            }

            function selectMission(id) {
                if (!MISSIONS[id]) return;
                state.missionId = id;
                resetScenarioFor(id);
                ctx.log('载入任务：' + MISSIONS[id].code + ' ' + MISSIONS[id].title, { code: 'PDU', level: 'info' });
                scheduleRender();
            }

            function outletDisplayName(index, outlet) {
                if (state.missionId === 'pdu-balance' && BALANCE_NAMES[index]) return BALANCE_NAMES[index];
                if (state.missionId === 'pdu-overload' && OVERLOAD_NAMES[index]) return OVERLOAD_NAMES[index];
                const preset = PRESETS[outlet.presetId] || PRESETS.empty;
                return preset.label;
            }

            function isCriticalOutlet(index) {
                return state.missionId === 'pdu-overload' && OVERLOAD_CRITICAL.indexOf(index) >= 0;
            }

            function isPowerLocked(index) {
                if (state.violations.length) return true;
                if (state.missionId === 'pdu-balance') return true;
                if (state.missionId === 'pdu-overload') return index >= OVERLOAD_DEVICES.length;
                const outlet = state.outlets[index];
                return !outlet || outlet.presetId === 'empty';
            }

            function powerLockReason(index) {
                if (state.violations.length) return '安全违规后已锁定，请重置当前任务';
                if (state.missionId === 'pdu-balance') return '任务要求 12 台设备保持在线';
                if (state.missionId === 'pdu-overload' && index >= OVERLOAD_DEVICES.length) return '任务场景固定，该插座未配置设备';
                const outlet = state.outlets[index];
                if (outlet && outlet.presetId === 'empty') return '请先选择设备';
                return '';
            }

            function isPhaseEditable() {
                if (state.violations.length) return false;
                const spec = Core.PDU_TYPES[state.pduType];
                if (!spec || spec.phases !== 3) return false;
                return state.missionId === 'pdu-sandbox' || state.missionId === 'pdu-balance';
            }

            // -------------------------------------------------------------
            // Actions
            // -------------------------------------------------------------

            function onTypeChange(value) {
                if (state.missionId !== 'pdu-sandbox' || state.violations.length) return;
                const spec = Core.PDU_TYPES[value];
                if (!spec || value === state.pduType) return;
                state.pduType = value;
                ctx.log('PDU 型号切换为 ' + spec.label + '（' + spec.phases + ' 相 · ' + spec.ratedA + 'A · ' + spec.voltage + 'V）', { code: 'PDU-TYPE', level: 'info' });
                scheduleRender();
            }

            function onPowerToggle(index) {
                if (state.violations.length) return;
                if (isPowerLocked(index)) return;
                const outlet = state.outlets[index];
                if (!outlet) return;
                const preset = PRESETS[outlet.presetId] || PRESETS.empty;
                if (preset.id === 'empty') return;
                outlet.on = !outlet.on;
                const name = outletDisplayName(index, outlet);
                if (!outlet.on && isCriticalOutlet(index)) {
                    ctx.log('插座 #' + pad2(index + 1) + ' 关键设备 ' + name + ' 断电', { code: 'PDU-CRIT', level: 'warn' });
                    ctx.toast('关键设备 ' + name + ' 已断电：任务要求保持在线', 'warn');
                } else {
                    ctx.log('插座 #' + pad2(index + 1) + ' ' + name + (outlet.on ? ' 通电' : ' 断电'), { code: 'PDU-OUT', level: 'info' });
                }
                scheduleRender();
            }

            function onDeviceChange(index, value) {
                if (state.missionId !== 'pdu-sandbox' || state.violations.length) return;
                if (!PRESETS[value]) return;
                const outlet = state.outlets[index];
                if (!outlet || outlet.presetId === value) return;
                const previous = outlet.presetId;
                const preset = PRESETS[value];
                outlet.presetId = value;
                if (value === 'empty') {
                    outlet.on = false;
                } else if (previous === 'empty') {
                    outlet.on = true;
                }
                const powerText = preset.w > 0 ? '（' + preset.w + 'W · PF ' + fixed(preset.pf, 2) + '）' : '';
                ctx.log('插座 #' + pad2(index + 1) + ' 配置为 ' + preset.label + powerText + (outlet.on ? ' · 通电' : ' · 断电'), { code: 'PDU-DEV', level: 'info' });
                scheduleRender();
            }

            function onPhaseChange(index, value) {
                if (!isPhaseEditable()) return;
                const outlet = state.outlets[index];
                if (!outlet) return;
                const next = Math.max(0, Math.min(2, Math.round(Number(value) || 0)));
                if (outlet.phase === next) return;
                const previous = outlet.phase;
                outlet.phase = next;
                const name = outletDisplayName(index, outlet);
                ctx.log('插座 #' + pad2(index + 1) + ' ' + name + ' 相别由 L' + (previous + 1) + ' 改为 L' + (next + 1), { code: 'PDU-PHASE', level: 'info' });
                scheduleRender();
            }

            // -------------------------------------------------------------
            // Physics / warnings
            // -------------------------------------------------------------

            function computeUnbalance(result) {
                if (!result || result.phases !== 3) return { pct: 0, avgA: 0, maxDevA: 0 };
                const currents = result.phaseLoads.map(function (phase) { return phase.currentA; });
                const avgA = currents.reduce(function (sum, value) { return sum + value; }, 0) / currents.length;
                if (avgA <= 1e-9) return { pct: 0, avgA: avgA, maxDevA: 0 };
                const maxDevA = Math.max.apply(null, currents.map(function (value) { return Math.abs(value - avgA); }));
                return { pct: (100 * maxDevA) / avgA, avgA: avgA, maxDevA: maxDevA };
            }

            function buildWarnings(result, unbalancePct, spec) {
                const warnings = [];
                const limit80 = spec.ratedA * 0.8;
                result.phaseLoads.forEach(function (phase) {
                    if (phase.state === 'trip') {
                        warnings.push({
                            code: 'PDU-TRIP',
                            severity: 'danger',
                            text: '相 ' + phase.label + ' 过载：' + fixed(phase.currentA, 2) + ' A 超过 ' + spec.ratedA + ' A 额定（' + fixed(phase.loadPct, 1) + '%），断路器跳闸'
                        });
                    } else if (phase.state === 'warn') {
                        warnings.push({
                            code: 'PDU-80',
                            severity: 'warn',
                            text: '相 ' + phase.label + ' 接近 80% 连续上限：' + fixed(phase.currentA, 2) + ' A / ' + fixed(limit80, 1) + ' A（' + fixed(phase.loadPct, 1) + '% 额定）'
                        });
                    }
                });
                result.perOutlet.forEach(function (outlet, index) {
                    if (outlet.on && outlet.deviceW > 0 && outlet.currentA > OUTLET_LIMIT_A + 1e-9) {
                        warnings.push({
                            code: 'PDU-C13',
                            severity: 'warn',
                            outletIndex: index,
                            text: '插座 #' + pad2(index + 1) + ' ' + outletDisplayName(index, state.outlets[index]) + ' 电流 ' + fixed(outlet.currentA, 2) + ' A 超过 IEC C13 出口 10A 限值，应改用 C19 16A 出口或分散负载'
                        });
                    }
                });
                if (result.phases === 3 && unbalancePct > UNBALANCE_LIMIT + 1e-9) {
                    warnings.push({
                        code: 'PDU-UNBAL',
                        severity: 'warn',
                        text: '三相电流不平衡度 ' + fixed(unbalancePct, 1) + '% 超过 10% 目标，中性线电流可能升高，建议调整相别'
                    });
                }
                return warnings;
            }

            function computeAll() {
                const spec = Core.PDU_TYPES[state.pduType] || Core.PDU_TYPES['1p16'];
                const outlets = state.outlets.map(function (outlet) {
                    const preset = PRESETS[outlet.presetId] || PRESETS.empty;
                    return { on: outlet.on, deviceW: preset.w, pf: preset.pf, phase: outlet.phase };
                });
                const result = Core.pduLoads({ type: spec.id, outlets: outlets, voltage: VOLTAGE });
                const unbalance = computeUnbalance(result);
                const warnings = buildWarnings(result, unbalance.pct, spec);
                return { spec: spec, result: result, unbalance: unbalance, warnings: warnings };
            }

            // -------------------------------------------------------------
            // Logging & protection transitions
            // -------------------------------------------------------------

            function recordViolation(code, text) {
                const key = code + ':' + text;
                if (state.violations.some(function (item) { return (item.code + ':' + item.text) === key; })) return;
                state.violations.push({ code: code, text: text });
                ctx.log('安全违规：' + text + '。操作已锁定，需重置当前任务。', { code: code, level: 'danger' });
                ctx.toast('安全违规：' + text, 'danger');
            }

            function handleProtectionEvents(spec, result) {
                const prev = state.lastResultState;
                const worst = result.phaseLoads.reduce(function (best, phase) {
                    return phase.currentA > best.currentA ? phase : best;
                }, result.phaseLoads[0]);

                if (prev === 'trip' && result.state !== 'trip') {
                    if (result.state === 'warn') {
                        ctx.log('过载跳闸已解除，但 ' + worst.label + ' 相仍超过 80% 连续上限：' + fixed(worst.currentA, 2) + ' A（' + fixed(worst.loadPct, 1) + '% 额定）', { code: 'PDU-80', level: 'warn' });
                    } else {
                        ctx.log('过载跳闸已解除：' + worst.label + ' 相 ' + fixed(worst.currentA, 2) + ' A（' + fixed(worst.loadPct, 1) + '% 额定）', { code: 'PDU-CLR', level: 'ok' });
                    }
                }

                if (result.state === 'trip' && prev !== 'trip') {
                    if (prev == null) {
                        ctx.log('场景初始：' + result.label + ' 过载跳闸（' + worst.label + ' 相 ' + fixed(worst.currentA, 2) + ' A > ' + spec.ratedA + ' A 额定）', { code: 'PDU-OVL', level: 'danger' });
                    } else {
                        ctx.log('PDU 过载跳闸：' + worst.label + ' 相 ' + fixed(worst.currentA, 2) + ' A 超过 ' + spec.ratedA + ' A 额定（' + fixed(worst.loadPct, 1) + '%）', { code: 'PDU-TRIP', level: 'danger' });
                        ctx.toast('PDU 过载跳闸：' + worst.label + ' 相 ' + fixed(worst.currentA, 2) + ' A', 'danger');
                        if (state.missionId === 'pdu-balance' || state.missionId === 'pdu-overload') {
                            recordViolation('PDU-UNSAFE', '相 ' + worst.label + ' 过载跳闸（' + fixed(worst.currentA, 2) + ' A / ' + spec.ratedA + ' A 额定）');
                        }
                    }
                }
                state.lastResultState = result.state;
            }

            // -------------------------------------------------------------
            // Rendering
            // -------------------------------------------------------------

            function renderHead(spec, locked) {
                const meta = MISSIONS[state.missionId] || MISSIONS['pdu-balance'];
                const isSandbox = state.missionId === 'pdu-sandbox';
                let typeControl;
                if (isSandbox && !locked) {
                    typeControl = H.segmented([
                        { value: '1p16', label: '单相 16A', icon: 'fa-solid fa-plug' },
                        { value: '1p32', label: '单相 32A', icon: 'fa-solid fa-plug' },
                        { value: '3p32', label: '三相 32A', icon: 'fa-solid fa-bolt' }
                    ], state.pduType, onTypeChange, 'PDU 型号选择');
                } else {
                    typeControl = pill('型号锁定 · ' + spec.label, 'default', 'fa-solid fa-lock');
                }
                const actions = h('div', { class: 'elv-toolbar elv-pdu-top-actions' },
                    pill(meta.code + ' · ' + meta.title, 'accent', 'fa-solid fa-list-check'),
                    pill('C13 出口 ' + OUTLET_LIMIT_A + 'A', 'default'),
                    h('button', { type: 'button', class: 'elv-btn elv-btn-ghost elv-btn-sm', onclick: resetCurrentMission },
                        icon('fa-solid fa-rotate-left'), '重置场景')
                );
                const top = h('div', { class: 'elv-module-top elv-pdu-top' }, typeControl, actions);
                let tip = null;
                if (!locked) {
                    let text;
                    if (state.missionId === 'pdu-balance') {
                        text = '任务约束：12 台设备型号与通断状态已锁定，仅可调整相别；目标三相电流不平衡度 ≤ 10%，且每相 ≤ 25.6A（80% 额定）。';
                    } else if (state.missionId === 'pdu-overload') {
                        text = '故障场景：仅前 5 个插座可切换通断，设备型号固定；保持存储 / 服务器 / 交换机在线，并将总电流降至 ≤ 12.8A（80% 额定）。';
                    } else {
                        text = '自由配置：可切换 PDU 型号、设备与相别；观察相电流、负载率、中性线电流与不平衡度对 80% / 100% 阈值的响应。';
                    }
                    tip = h('div', { class: 'elv-pdu-tip' }, H.callout('info', text));
                }
                return h('div', { class: 'elv-pdu-head' }, top, tip);
            }

            function renderSummary(spec, result, metrics, activeCount) {
                const rows = result.phaseLoads.map(function (phase) {
                    const tone = phase.state === 'trip' ? 'danger' : phase.state === 'warn' ? 'warn' : 'ok';
                    const stateText = phase.state === 'trip' ? '过载跳闸' : phase.state === 'warn' ? '接近 80%' : '正常';
                    const phaseAttr = result.phases === 3 ? String(phase.index) : 'single';
                    const widthPct = Math.max(0, Math.min(100, phase.loadPct));
                    const fill = h('div', { class: 'elv-pdu-bar-fill', 'data-tone': tone });
                    fill.style.width = widthPct + '%';
                    const bar = h('div', {
                        class: 'elv-pdu-bar',
                        role: 'progressbar',
                        'aria-valuemin': '0',
                        'aria-valuemax': '100',
                        'aria-valuenow': String(Math.round(widthPct)),
                        'aria-valuetext': phase.label + ' 相 ' + fixed(phase.loadPct, 1) + '% 额定，' + fixed(phase.currentA, 2) + ' A',
                        'aria-label': phase.label + ' 相负载率'
                    },
                        fill,
                        h('span', { class: 'elv-pdu-bar-mark', 'data-at': '80', 'aria-hidden': 'true' }),
                        h('span', { class: 'elv-pdu-bar-mark', 'data-at': '100', 'aria-hidden': 'true' })
                    );
                    const axis = h('div', { class: 'elv-pdu-bar-axis', 'aria-hidden': 'true' },
                        h('span', {}, '0'),
                        h('span', { class: 'elv-pdu-scale-80' }, '80%'),
                        h('span', { class: 'elv-pdu-scale-100' }, '100%')
                    );
                    return h('div', { class: 'elv-pdu-phase-row', 'data-phase': phaseAttr, 'data-tone': tone },
                        h('div', { class: 'elv-pdu-phase-head' },
                            h('span', { class: 'elv-pdu-phase-tag', 'data-phase': phaseAttr }, result.phases === 3 ? phase.label : 'L · 单相'),
                            h('span', { class: 'elv-pdu-phase-read' },
                                h('strong', { class: 'elv-pdu-phase-amps' }, fixed(phase.currentA, 2) + ' A'),
                                h('small', { class: 'elv-pdu-phase-watts' }, H.integer(phase.w) + ' W · ' + H.integer(phase.va) + ' VA')
                            ),
                            pill(stateText, tone),
                            h('span', { class: 'elv-pdu-phase-pct' }, fixed(phase.loadPct, 1) + '%')
                        ),
                        h('div', { class: 'elv-pdu-bar-wrap' }, bar, axis)
                    );
                });

                function stat(label, value, tone) {
                    return h('div', { class: 'elv-pdu-stat', 'data-tone': tone || 'default' },
                        h('span', { class: 'elv-pdu-stat-label' }, label),
                        h('span', { class: 'elv-pdu-stat-value' }, value)
                    );
                }

                const unbalanceTone = result.phases === 3 && metrics.pct > UNBALANCE_LIMIT + 1e-9 ? 'warn' : 'default';
                const stats = h('div', { class: 'elv-pdu-stats' },
                    stat('总有功 P', H.integer(result.totalW) + ' W'),
                    stat('总视在 S', fixed(result.totalVa, 1) + ' VA'),
                    stat('中性线电流', result.phases === 3 ? fixed(result.neutralA, 2) + ' A' : '—'),
                    stat('不平衡度', result.phases === 3 ? fixed(metrics.pct, 1) + ' %' : '0.0 %', unbalanceTone),
                    stat('在线插座', activeCount + ' / ' + OUTLET_COUNT)
                );
                const note = result.phases === 3
                    ? '中性线电流由 Core 按三相矢量合成（假设各相 PF 0.95）；不平衡度 = max|I − 平均I| ÷ 平均I × 100%，目标 ≤ 10%。刻度 80% 为连续负载告警线，100% 为额定跳闸线。'
                    : '单相 PDU 无三相中性线矢量与不平衡度问题；额定 ' + result.ratedA + ' A，80% 连续上限 ' + fixed(result.ratedA * 0.8, 1) + ' A，超过 100% 额定即跳闸。';
                return h('div', { class: 'elv-card elv-pdu-summary' },
                    h('div', { class: 'elv-card-title' },
                        h('span', {}, icon('fa-solid fa-wave-square'), ' 相负载与连续上限'),
                        pill('额定 ' + spec.ratedA + 'A/相 · ' + result.voltage + 'V', 'default')
                    ),
                    h('div', { class: 'elv-pdu-phase-rows' }, rows),
                    stats,
                    h('div', { class: 'elv-inline-note' }, note)
                );
            }

            function renderOutlet(index, spec, result, warnings, locked) {
                const outlet = state.outlets[index];
                const preset = PRESETS[outlet.presetId] || PRESETS.empty;
                const eff = result.perOutlet[index] || { on: false, deviceW: 0, pf: preset.pf, phase: 0, currentA: 0, va: 0 };
                const isSandbox = state.missionId === 'pdu-sandbox';
                const isOverload = state.missionId === 'pdu-overload';
                const deviceLocked = !isSandbox || locked;
                const phaseEditable = isPhaseEditable();
                const outletWarn = warnings.find(function (item) {
                    return item.code === 'PDU-C13' && item.outletIndex === index;
                });
                const powered = outlet.on && preset.w > 0;
                const phaseAttr = spec.phases === 3 ? String(eff.phase) : 'single';
                const name = outletDisplayName(index, outlet);
                const powerLocked = isPowerLocked(index);
                const lockReason = powerLockReason(index);
                const powerTitle = powerLocked ? (lockReason || '已锁定') : '点击切换插座电源';

                const powerBtn = h('button', {
                    type: 'button',
                    class: 'elv-pdu-power',
                    'data-on': powered ? 'true' : 'false',
                    'data-locked': powerLocked ? 'true' : 'false',
                    'aria-pressed': outlet.on ? 'true' : 'false',
                    disabled: powerLocked,
                    title: powerTitle,
                    'aria-label': '插座 ' + pad2(index + 1) + ' ' + name + ' 电源，当前' + (outlet.on ? '通电' : '断电') + (powerLocked ? '，' + powerTitle : '，点击切换'),
                    onclick: function () { onPowerToggle(index); }
                }, H.led(powered ? 'ok' : 'off'), h('span', {}, outlet.on ? 'ON' : 'OFF'));

                const top = h('div', { class: 'elv-pdu-outlet-top' },
                    h('span', { class: 'elv-pdu-outlet-id' }, '#' + pad2(index + 1)),
                    h('span', { class: 'elv-pdu-socket-face', 'aria-hidden': 'true' }),
                    powerBtn
                );

                let deviceBlock;
                if (deviceLocked) {
                    let role = null;
                    if (isOverload && index < OVERLOAD_NAMES.length) {
                        const critical = isCriticalOutlet(index);
                        role = h('span', { class: 'elv-pdu-role', 'data-role': critical ? 'critical' : 'noncritical' }, critical ? '关键' : '非关键');
                    }
                    const sub = preset.id === 'empty'
                        ? (isOverload ? '场景未配置' : '未接设备')
                        : (preset.label + ' · ' + preset.w + 'W · PF ' + fixed(preset.pf, 2));
                    deviceBlock = h('div', { class: 'elv-pdu-device elv-pdu-device-static' },
                        h('div', { class: 'elv-pdu-device-name-row' },
                            h('span', { class: 'elv-pdu-device-name', title: name + (preset.id === 'empty' ? '' : ' · ' + preset.label) }, name),
                            role
                        ),
                        h('span', { class: 'elv-pdu-device-sub' }, sub)
                    );
                } else {
                    const select = h('select', {
                        class: 'elv-select elv-pdu-device-select',
                        'aria-label': '插座 ' + pad2(index + 1) + ' 设备选择',
                        onchange: function (event) { onDeviceChange(index, event.target.value); }
                    }, DEVICE_ORDER.map(function (id) {
                        const item = PRESETS[id];
                        return h('option', { value: id, selected: id === outlet.presetId }, id === 'empty' ? '空' : item.label);
                    }));
                    select.value = outlet.presetId;
                    deviceBlock = h('div', { class: 'elv-pdu-device' },
                        select,
                        h('span', { class: 'elv-pdu-device-sub' }, preset.id === 'empty' ? '未接设备' : (preset.w + 'W · PF ' + fixed(preset.pf, 2)))
                    );
                }

                const read = h('div', { class: 'elv-pdu-outlet-read' },
                    h('span', { class: 'elv-pdu-outlet-amps' }, fixed(eff.currentA, 2), h('small', {}, ' A')),
                    h('span', { class: 'elv-pdu-outlet-va' }, fixed(eff.va, 0) + ' VA')
                );

                let phaseControl;
                if (spec.phases === 3) {
                    if (phaseEditable) {
                        const phaseSelect = h('select', {
                            class: 'elv-select elv-pdu-phase-select',
                            'data-phase': String(outlet.phase),
                            'aria-label': '插座 ' + pad2(index + 1) + ' 相别选择',
                            onchange: function (event) { onPhaseChange(index, event.target.value); }
                        }, [0, 1, 2].map(function (p) {
                            return h('option', { value: String(p), selected: p === outlet.phase }, 'L' + (p + 1));
                        }));
                        phaseSelect.value = String(outlet.phase);
                        phaseControl = h('div', { class: 'elv-pdu-outlet-foot' },
                            h('span', { class: 'elv-pdu-outlet-foot-label' }, '相别'),
                            phaseSelect
                        );
                    } else {
                        phaseControl = h('div', { class: 'elv-pdu-outlet-foot' },
                            h('span', { class: 'elv-pdu-outlet-foot-label' }, '相别'),
                            h('span', { class: 'elv-pdu-phase-badge', 'data-phase': String(outlet.phase) }, 'L' + (outlet.phase + 1))
                        );
                    }
                } else {
                    phaseControl = h('div', { class: 'elv-pdu-outlet-foot' },
                        h('span', { class: 'elv-pdu-outlet-foot-label' }, '回路'),
                        h('span', { class: 'elv-pdu-phase-badge', 'data-phase': 'single' }, 'L · 单相')
                    );
                }

                const warnNode = outletWarn
                    ? h('div', { class: 'elv-pdu-outlet-warn' },
                        pill('>10A · C13', 'danger', 'fa-solid fa-triangle-exclamation'),
                        h('span', {}, '出口过流 ' + fixed(eff.currentA, 2) + 'A')
                    )
                    : null;

                return h('div', {
                    class: 'elv-pdu-outlet',
                    'data-state': powered ? 'on' : 'off',
                    'data-phase': phaseAttr,
                    'data-warn': outletWarn ? 'true' : 'false'
                }, top, deviceBlock, read, phaseControl, warnNode);
            }

            function renderOutlets(spec, result, warnings, locked) {
                const activeCount = result.perOutlet.filter(function (outlet) { return outlet.on && outlet.deviceW > 0; }).length;
                const legendItems = [];
                if (spec.phases === 3) {
                    [0, 1, 2].forEach(function (idx) {
                        legendItems.push(h('span', { class: 'elv-pdu-legend-item', 'data-phase': String(idx) },
                            h('span', { class: 'elv-pdu-legend-dot', 'aria-hidden': 'true' }),
                            'L' + (idx + 1)
                        ));
                    });
                    legendItems.push(h('span', { class: 'elv-pdu-legend-note' }, '每相 220V · 80% 上限 ' + fixed(spec.ratedA * 0.8, 1) + 'A · 额定 ' + spec.ratedA + 'A'));
                } else {
                    legendItems.push(h('span', { class: 'elv-pdu-legend-item', 'data-phase': 'single' },
                        h('span', { class: 'elv-pdu-legend-dot', 'aria-hidden': 'true' }),
                        'L · 单相 220V'
                    ));
                    legendItems.push(h('span', { class: 'elv-pdu-legend-note' }, '80% 上限 ' + fixed(spec.ratedA * 0.8, 1) + 'A · 额定 ' + spec.ratedA + 'A'));
                }
                const cards = state.outlets.map(function (_, index) {
                    return renderOutlet(index, spec, result, warnings, locked);
                });
                return h('div', { class: 'elv-card elv-pdu-strip' },
                    h('div', { class: 'elv-card-title' },
                        h('span', {}, icon('fa-solid fa-plug'), ' PDU 输出条 · 12 × IEC C13'),
                        pill('在线 ' + activeCount + ' / ' + OUTLET_COUNT, activeCount > 0 ? 'accent' : 'default')
                    ),
                    h('div', { class: 'elv-pdu-legend' }, legendItems),
                    h('div', { class: 'elv-pdu-outlets' }, cards),
                    h('div', { class: 'elv-inline-note' }, '逐口电流 = 设备视在功率 ÷ 220V；任一出口超过 10A 将触发 C13 出口限值告警（即使相断路器未跳闸）。')
                );
            }

            function renderWarnings(spec, result, warnings) {
                const anyTrip = result.state === 'trip';
                const card = h('div', { class: 'elv-card elv-pdu-warnings' });
                card.appendChild(h('div', { class: 'elv-card-title' },
                    h('span', {}, icon('fa-solid fa-triangle-exclamation'), ' 告警与保护'),
                    pill(warnings.length ? warnings.length + ' 项告警' : '无告警', anyTrip ? 'danger' : warnings.length ? 'warn' : 'ok')
                ));

                if (state.violations.length) {
                    state.violations.forEach(function (violation) {
                        card.appendChild(h('div', { class: 'elv-callout elv-pdu-violation', 'data-tone': 'danger' },
                            icon('fa-solid fa-triangle-exclamation'),
                            h('div', { class: 'elv-pdu-violation-body' },
                                h('strong', {}, '安全违规 · 已锁定操作'),
                                h('p', {}, violation.text + '。需重置当前任务后才能继续操作。'),
                                h('button', { type: 'button', class: 'elv-btn elv-btn-danger elv-btn-sm', onclick: resetCurrentMission },
                                    icon('fa-solid fa-rotate-left'), '重置当前任务')
                            )
                        ));
                    });
                }

                if (warnings.length) {
                    const list = h('div', { class: 'elv-warning-list' }, warnings.map(function (item) {
                        return H.callout(item.severity === 'danger' ? 'danger' : 'warn',
                            h('span', {}, h('strong', {}, item.code + ' · '), item.text));
                    }));
                    card.appendChild(list);
                } else if (!state.violations.length) {
                    if (result.totalW <= 0) {
                        card.appendChild(H.callout('info', '当前无有功负载：为插座配置设备并通电后，将实时计算相电流、负载率与告警。'));
                    } else {
                        card.appendChild(H.callout('ok', '各相电流、出口电流与三相不平衡度均在限值内。'));
                    }
                }
                card.appendChild(h('div', { class: 'elv-inline-note' }, '判据：相电流 > 100% 额定 → 跳闸；> 80% 额定 → 连续负载告警；任一插座 > 10A → C13 出口限值告警；三相不平衡度 > 10% → 相平衡告警。'));
                return card;
            }

            // -------------------------------------------------------------
            // Side instruments / status / mission
            // -------------------------------------------------------------

            function statusInfo(result, metrics, warnings) {
                const c13 = warnings.some(function (item) { return item.code === 'PDU-C13'; });
                if (result.state === 'trip') return { text: '过载跳闸', tone: 'danger' };
                if (result.state === 'warn') return { text: '接近 80%', tone: 'warn' };
                if (c13 || (result.phases === 3 && metrics.pct > UNBALANCE_LIMIT + 1e-9)) return { text: '告警', tone: 'warn' };
                return { text: '正常', tone: 'safe' };
            }

            function updateInstruments(spec, result, metrics, warnings, activeCount) {
                const worst = result.phaseLoads.reduce(function (best, phase) {
                    return phase.loadPct > best.loadPct ? phase : best;
                }, result.phaseLoads[0]);
                const worstTone = worst.state === 'trip' ? 'danger' : worst.state === 'warn' ? 'warn' : 'ok';
                const trip = result.state === 'trip';
                const warnTone = trip ? 'danger' : warnings.length ? 'warn' : 'ok';
                const neutral3 = result.phases === 3;

                const meters = H.meters([
                    {
                        label: '总有功功率',
                        value: H.integer(result.totalW),
                        unit: 'W',
                        icon: 'fa-solid fa-bolt',
                        tone: trip ? 'danger' : 'accent',
                        sub: neutral3 ? '三相总有功' : '单相总有功'
                    },
                    {
                        label: '总视在功率',
                        value: fixed(result.totalVa, 1),
                        unit: 'VA',
                        icon: 'fa-solid fa-wave-square',
                        sub: '综合 PF ' + (result.totalVa > 1e-9 ? fixed(result.totalW / result.totalVa, 2) : '—')
                    },
                    {
                        label: '最重相电流',
                        value: fixed(worst.currentA, 2),
                        unit: 'A',
                        icon: 'fa-solid fa-gauge-high',
                        tone: worstTone,
                        sub: (neutral3 ? worst.label + ' 相' : '单相') + ' · ' + fixed(worst.loadPct, 1) + '% 额定'
                    },
                    {
                        label: '负载率（最重相）',
                        value: fixed(worst.loadPct, 1),
                        unit: '%',
                        icon: 'fa-solid fa-percent',
                        tone: worstTone,
                        sub: '额定 ' + result.ratedA + 'A · 80% 上限 ' + fixed(result.ratedA * 0.8, 1) + 'A'
                    },
                    {
                        label: '中性线电流',
                        value: neutral3 ? fixed(result.neutralA, 2) : '—',
                        unit: neutral3 ? 'A' : '',
                        icon: 'fa-solid fa-wave-square',
                        tone: neutral3 && result.neutralA > result.ratedA * 0.8 ? 'warn' : 'default',
                        sub: neutral3 ? '矢量合成 · 假设 PF 0.95' : '单相 PDU 不适用'
                    },
                    {
                        label: '电流不平衡度',
                        value: neutral3 ? fixed(metrics.pct, 1) : '0.0',
                        unit: '%',
                        icon: 'fa-solid fa-scale-balanced',
                        tone: neutral3 ? (metrics.pct > UNBALANCE_LIMIT + 1e-9 ? 'warn' : 'ok') : 'default',
                        sub: neutral3 ? 'max|I−avg|/avg · 目标 ≤10%' : '单相记为 0'
                    },
                    {
                        label: '在线插座',
                        value: String(activeCount),
                        unit: '位',
                        icon: 'fa-solid fa-plug',
                        tone: activeCount > 0 ? 'accent' : 'default',
                        sub: '通电设备 / 12 个插座'
                    },
                    {
                        label: '告警项',
                        value: String(warnings.length),
                        unit: '项',
                        icon: 'fa-solid fa-triangle-exclamation',
                        tone: warnTone,
                        sub: '过载 / 出口 / 不平衡'
                    }
                ]);

                const stateTone = trip ? 'danger' : result.state === 'warn' ? 'warn' : 'ok';
                const stateText = trip ? '过载跳闸' : result.state === 'warn' ? '接近 80%' : '正常';
                const card = H.card('PDU 额定与算法口径', pill(stateText, stateTone),
                    H.kv('PDU 型号', result.label + ' · ' + result.type),
                    H.kv('额定电流', result.ratedA + ' A / ' + (neutral3 ? '相' : '相（单相）')),
                    H.kv('相电压', result.voltage + ' V'),
                    H.kv('80% 连续上限', fixed(result.ratedA * 0.8, 1) + ' A / 相'),
                    H.kv('最大视在容量', H.integer(result.maxW) + ' VA'),
                    H.kv('连续视在容量（80%）', H.integer(result.continuousLimitW) + ' VA'),
                    H.kv('中性线算法', neutral3 ? '矢量合成 · PF 0.95' : '单相不适用'),
                    h('div', { class: 'elv-inline-note' }, '每相状态由 Core.pduLoads 判定：>80% 额定告警，>100% 额定跳闸；三相时最重相决定 PDU 状态。')
                );
                ctx.setInstruments([meters, card]);
            }

            function buildBalanceMission(spec, result, metrics) {
                const expectedOk = state.outlets.every(function (outlet, index) {
                    return outlet.presetId === BALANCE_DEVICES[index];
                });
                const onlineCount = state.outlets.filter(function (outlet, index) {
                    return outlet.on && outlet.presetId === BALANCE_DEVICES[index];
                }).length;
                const allOnline = expectedOk && onlineCount === OUTLET_COUNT;
                const unbalanceOk = metrics.pct <= UNBALANCE_LIMIT + 1e-6;
                const maxAllowedA = spec.ratedA * 0.8;
                const worst = result.phaseLoads.reduce(function (best, phase) {
                    return phase.loadPct > best.loadPct ? phase : best;
                }, result.phaseLoads[0]);
                const phaseOk = result.phaseLoads.every(function (phase) {
                    return phase.loadPct <= 80 + 1e-6;
                }) && result.state !== 'trip';
                const steps = [
                    {
                        label: '保持 12 台设备在线且型号不变',
                        done: allOnline,
                        active: !allOnline,
                        detail: allOnline
                            ? '12 / 12 在线 · 6×GPU服务器 + 4×存储 + 2×服务器'
                            : '在线 ' + onlineCount + ' / 12' + (expectedOk ? '' : '，存在设备型号变化')
                    },
                    {
                        label: '三相电流不平衡度 ≤ 10%',
                        done: unbalanceOk,
                        active: allOnline && !unbalanceOk,
                        detail: '当前 ' + fixed(metrics.pct, 1) + '% · 平均 ' + fixed(metrics.avgA, 2) + ' A / 最大偏差 ' + fixed(metrics.maxDevA, 2) + ' A'
                    },
                    {
                        label: '每相负载 ≤ 80% 额定（' + fixed(maxAllowedA, 1) + 'A）且无过载',
                        done: phaseOk,
                        active: allOnline && unbalanceOk && !phaseOk,
                        detail: '最重相 ' + worst.label + ' ' + fixed(worst.currentA, 2) + ' A / ' + fixed(maxAllowedA, 1) + ' A（' + fixed(worst.loadPct, 1) + '% 额定）' + (phaseOk ? '，无过载' : '，超过 80% 上限')
                    }
                ];
                const passed = steps.every(function (step) { return step.done; });
                const failed = state.violations.length > 0;
                const worstText = worst.label + ' ' + fixed(worst.currentA, 2) + ' A';
                return {
                    code: 'PDU-01',
                    title: '三相 PDU 负载均衡',
                    objective: 'PDU-01 为三相 32A PDU，12 台设备已全部上电但相别分配失衡：在不改变设备型号、不关断设备的前提下调整相别，使三相电流不平衡度 ≤ 10%，且每相不超过 80% 额定（25.6A）。',
                    steps: steps,
                    hints: [
                        '总负载约 10.3kW，理想每相约 3.43kW；可先让每相各分 2 台 GPU 服务器（2.4kW）。',
                        '初始 L1 约 5.5kW、L2 约 4.8kW、L3 为 0；把部分 GPU、存储与服务器移到 L3 及较轻的相。',
                        '一种可行分配：每相 2 台 GPU；L1/L2 各配 1 台存储 + 1 台服务器，L3 配 2 台存储，约 3.35 / 3.35 / 3.60kW。',
                        '只用相别下拉框调整；设备型号与通断状态在本任务中被锁定。'
                    ],
                    status: failed ? 'failed' : passed ? 'passed' : 'active',
                    score: passed ? 100 : null,
                    summary: failed
                        ? '分配相别时触发了过载跳闸（' + worstText + '），属于不安全操作，需重置任务后重新开始。'
                        : passed
                            ? '三相负载已均衡：不平衡度 ' + fixed(metrics.pct, 1) + '%，最重相 ' + worstText + '（' + fixed(worst.loadPct, 1) + '% 额定），12 台设备全部在线。'
                            : '当前不平衡度 ' + fixed(metrics.pct, 1) + '%，最重相 ' + worstText + '；请继续调整相别，使不平衡度 ≤ 10% 且每相 ≤ 25.6A。'
                };
            }

            function buildOverloadMission(spec, result, warnings) {
                const expectedOk = state.outlets.every(function (outlet, index) {
                    if (index >= OVERLOAD_DEVICES.length) return outlet.presetId === 'empty';
                    return outlet.presetId === OVERLOAD_DEVICES[index];
                });
                const criticalOff = OVERLOAD_CRITICAL.filter(function (index) {
                    const outlet = state.outlets[index];
                    return !outlet || !outlet.on || outlet.presetId !== OVERLOAD_DEVICES[index];
                });
                const criticalOk = expectedOk && criticalOff.length === 0;
                const currentA = result.phaseLoads[0].currentA;
                const totalOk = currentA <= 12.8 + 1e-6;
                const c13 = warnings.some(function (item) { return item.code === 'PDU-C13'; });
                const overloaded = result.state === 'trip' || result.state === 'warn' || c13;
                const cleanOk = !overloaded;
                let cleanDetail;
                if (result.state === 'trip') cleanDetail = 'PDU 仍处于过载跳闸状态（' + fixed(currentA, 2) + ' A > 16 A）';
                else if (result.state === 'warn') cleanDetail = '仍超过 80% 连续负载阈值（' + fixed(currentA, 2) + ' A > 12.8 A）';
                else if (c13) cleanDetail = '存在插座电流 > 10A 的 C13 出口告警';
                else cleanDetail = '无过载、跳闸与出口限值告警';
                const steps = [
                    {
                        label: '关键设备保持在线（存储 / 服务器 / 交换机）',
                        done: criticalOk,
                        active: !criticalOk,
                        detail: criticalOk
                            ? '存储 / 服务器 / 交换机均在线'
                            : (criticalOff.length
                                ? '离线或异常：' + criticalOff.map(function (index) { return OVERLOAD_NAMES[index]; }).join('、')
                                : '设备型号被改动')
                    },
                    {
                        label: '总电流 ≤ 12.8 A（80% 额定）',
                        done: totalOk,
                        active: criticalOk && !totalOk,
                        detail: '当前 ' + fixed(currentA, 2) + ' A / 12.8 A（80% × 16A）'
                    },
                    {
                        label: '无过载 / 跳闸告警',
                        done: cleanOk,
                        active: criticalOk && totalOk && !cleanOk,
                        detail: cleanDetail
                    }
                ];
                const passed = steps.every(function (step) { return step.done; });
                const failed = state.violations.length > 0;
                return {
                    code: 'PDU-02',
                    title: '单相 PDU 过载处置',
                    objective: '单相 16A PDU 初始即过载跳闸：在保持存储、服务器、交换机等关键设备在线的前提下，关闭非关键 GPU 或削减负载，使总电流降至 12.8A（80% 额定）以下并解除过载告警。',
                    steps: steps,
                    hints: [
                        '初始总负载 3,395W ≈ 16.02A，已超过 16A 额定导致跳闸；需至少削减约 3.3A。',
                        '两台 GPU 服务器为非关键负载：关闭任意一台后总电流约 10.40A，低于 12.8A。',
                        '存储、服务器、交换机为关键设备，不可断电；它们合计仅约 1,050VA（4.77A）。',
                        '若恢复后再次合上全部 GPU 导致跳闸，将判定为不安全操作并锁定，需重置任务。'
                    ],
                    status: failed ? 'failed' : passed ? 'passed' : 'active',
                    score: passed ? 100 : null,
                    summary: failed
                        ? '恢复过程中再次触发过载跳闸，属于不安全重载操作；请重置任务，先关闭非关键 GPU 再操作。'
                        : passed
                            ? '已保持关键设备在线，总电流降至 ' + fixed(currentA, 2) + ' A（≤ 12.8 A），过载跳闸已解除。'
                            : '当前总电流 ' + fixed(currentA, 2) + ' A，额定 16A；需降至 ≤ 12.8A（80%）并保持关键设备在线。'
                };
            }

            function buildSandboxMission() {
                return {
                    code: 'PDU-03',
                    title: '自由配置实验',
                    objective: '自由实验：在 1p16 / 1p32 / 3p32 PDU 上任意配置设备、开关插座与调整相别，观察总功率、相电流、中性线电流、不平衡度以及 80% / 100% 阈值响应。',
                    steps: [
                        {
                            label: '自由演练模式（不评分）',
                            done: false,
                            active: true,
                            detail: '切换型号、设备与相别，观察相负载、告警与跳闸行为。'
                        }
                    ],
                    hints: [
                        '保持默认负载切换到单相 16A（1p16），总电流约 21.02A，可直接观察过载跳闸。',
                        '把多台设备集中到 L1，观察不平衡度与中性线电流如何升高。',
                        '将设备分散到 L1/L2/L3，或关闭大功率设备，观察负载率与不平衡度下降。',
                        '自由配置不判定得分；可用“重置场景”恢复默认 3p32 配置。'
                    ],
                    status: 'active',
                    score: null,
                    summary: '自由配置模式不判定得分；所有读数与告警均由当前状态实时计算，可随时切换任务或重置场景。'
                };
            }

            function updateMission(spec, result, metrics, warnings) {
                let mission;
                if (state.missionId === 'pdu-overload') mission = buildOverloadMission(spec, result, warnings);
                else if (state.missionId === 'pdu-sandbox') mission = buildSandboxMission();
                else mission = buildBalanceMission(spec, result, metrics);

                mission.list = MISSION_LIST.map(function (item) { return { id: item.id, title: item.title }; });
                mission.currentId = state.missionId;
                mission.onSelect = selectMission;
                mission.onReset = resetCurrentMission;

                if (mission.status === 'passed') {
                    if (!state.passed[state.missionId]) {
                        state.passed[state.missionId] = true;
                        ctx.log('任务完成：' + mission.code + ' ' + mission.title + '（100 分）', { code: 'PASS', level: 'ok' });
                        ctx.toast('任务完成：' + mission.title, 'ok');
                    }
                } else if (state.passed[state.missionId]) {
                    state.passed[state.missionId] = false;
                }
                ctx.setMission(mission);
            }

            function updateChrome(spec, result, metrics, warnings, activeCount) {
                const info = statusInfo(result, metrics, warnings);
                ctx.setStatus({ text: info.text, tone: info.tone });
                const badges = [
                    { text: spec.label, tone: 'accent', icon: 'fa-solid fa-plug' },
                    {
                        text: spec.phases === 3
                            ? '三相 · 3 × ' + spec.ratedA + 'A · 220V/相'
                            : '单相 · ' + spec.ratedA + 'A · 220V',
                        tone: 'default',
                        icon: 'fa-solid fa-bolt'
                    },
                    { text: '在线 ' + activeCount + ' / ' + OUTLET_COUNT, tone: 'default', icon: 'fa-solid fa-server' }
                ];
                if (warnings.length) {
                    badges.push({
                        text: warnings.length + ' 项告警',
                        tone: result.state === 'trip' ? 'danger' : 'warn',
                        icon: 'fa-solid fa-triangle-exclamation'
                    });
                }
                ctx.setBadges(badges);
            }

            function renderAll() {
                if (renderTimer) {
                    clearTimeout(renderTimer);
                    renderTimer = null;
                }
                if (!alive) return;
                const computed = computeAll();
                const spec = computed.spec;
                const result = computed.result;
                const metrics = computed.unbalance;
                const warnings = computed.warnings;
                handleProtectionEvents(spec, result);
                const locked = state.violations.length > 0;
                const activeCount = result.perOutlet.filter(function (outlet) {
                    return outlet.on && outlet.deviceW > 0;
                }).length;

                updateChrome(spec, result, metrics, warnings, activeCount);
                H.clear(root);
                root.appendChild(renderHead(spec, locked));
                root.appendChild(renderSummary(spec, result, metrics, activeCount));
                root.appendChild(renderWarnings(spec, result, warnings));
                root.appendChild(renderOutlets(spec, result, warnings, locked));
                updateInstruments(spec, result, metrics, warnings, activeCount);
                updateMission(spec, result, metrics, warnings);
            }

            // -------------------------------------------------------------
            // Mount
            // -------------------------------------------------------------

            ctx.setTitle('PDU 配电 · 单相/三相负载与相平衡', '单相/三相 PDU 逐口配电：查看相电流、80% 连续余量、中性线电流与不平衡度，处理过载跳闸。');
            ctx.setNotes(NOTES);
            ctx.setStatus({ text: '待机', tone: 'idle' });
            ctx.onEngineReady(function (status) {
                ctx.log('物理引擎就绪：' + (status === 'wasm' ? 'Rust WASM' : 'JS 回退') + ' · PDU 负载由 Core.pduLoads 计算', { code: 'ENGINE', level: status === 'wasm' ? 'ok' : 'warn' });
            });

            resetScenarioFor(state.missionId);
            ctx.experiment(state, { validate: x => Object.hasOwn(MISSIONS, x.missionId) &&
                Object.hasOwn(Core.PDU_TYPES, x.pduType) && x.outlets.every(o =>
                    typeof o.on === 'boolean' && DEVICE_ORDER.includes(o.presetId) && [0, 1, 2].includes(o.phase)) });
            renderAll();

            return {
                destroy: function () {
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
