/**
 * ELV Lab — UPS and battery pack module.
 *
 * Two views tied to the mission system:
 *  - runtime: UPS sizing, critical load switching, battery series/parallel
 *    configuration and discharge runtime simulation via the shared engine
 *    (`engine.batteryDischarge`, Rust WASM with JS fallback).
 *  - swap: maintenance-bypass battery replacement drill with strict ordering
 *    and safety-violation handling.
 *
 * Every numeric reading is computed from live state and WindBlogElvCore /
 * WindBlogElvEngine. Registers with WindBlogElvLab.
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

    // ---------------------------------------------------------------------
    // Model constants
    // ---------------------------------------------------------------------

    const UPS_MODELS = [
        { value: '1000', label: '1 kVA / 0.9 kW', ratedVA: 1000 },
        { value: '2000', label: '2 kVA / 1.8 kW', ratedVA: 2000 },
        { value: '3000', label: '3 kVA / 2.7 kW', ratedVA: 3000 },
        { value: '5000', label: '5 kVA / 4.5 kW', ratedVA: 5000 },
        { value: '10000', label: '10 kVA / 9 kW', ratedVA: 10000 }
    ];
    const UPS_PF = 0.9;
    const INV_EFF = 0.9;
    const RUNTIME_DEBOUNCE_MS = 80;
    const MAX_SAMPLES = 160;
    const TARGET_RUNTIME_S = 2700; // 45 min mission target
    const BUS_MIN_V = 46;
    const BUS_MAX_V = 56;

    const DEVICES = [
        { id: 'switch', name: '交换机', w: 100, pf: 0.9 },
        { id: 'firewall', name: '防火墙', w: 80, pf: 0.9 },
        { id: 'storage', name: '存储', w: 600, pf: 0.95 },
        { id: 'serverA', name: '服务器A', w: 500, pf: 0.95 },
        { id: 'serverB', name: '服务器B', w: 500, pf: 0.95 }
    ];

    const BLOCK_AH_OPTIONS = [50, 100, 200];

    // Swap drill scenario (fixed 1780 W critical load, 48 V DC bus float 54 V).
    const SWAP_LOAD_W = 1780;
    const SWAP_DC_FLOAT_V = 54.0;
    const SWAP_DC_UNVERIFIED_V = 51.8;
    const SWAP_DC_VERIFIED_V = 0.4;
    const SWAP_STEP_KEYS = ['bypass', 'breakerOpen', 'verified', 'installed', 'breakerClosed', 'online', 'selfTest'];

    const NOTES = [
        {
            title: 'UPS 拓扑与 VA / W 口径',
            text: '在线双变换（Online Double Conversion）：市电 → 整流/充电 → 逆变 → 静态开关 → 负载，正常与电池模式切换时间为 0 ms；市电异常或过载时可由静态旁路（SCR）直接供电。\n本仿真 UPS 输出功率因数统一取 0.9：1 kVA = 0.9 kW、3 kVA = 2.7 kW、10 kVA = 9 kW。\n负载率取 max(有功负载 / 额定有功, 视在负载 / 额定视在) × 100%；视在负载按每台设备 W / PF 累加。建议长期运行 ≤ 80%，为扩容与电池老化留余量。'
        },
        {
            title: '过载能力（典型简化曲线）',
            text: '常见 UPS 的过载曲线大致为：105–125% 约 10 分钟后转静态旁路，125–150% 约 1 分钟，>150% 立即转旁路或关机（不同品牌差异较大，以规格书为准）。\n本仿真简化处理：>80% 告警；>100% 记为过载（约 10 min 后转静态旁路）；>125% 记为立即转静态旁路。静态旁路存在时负载由市电直供，但已失去后备电池保护，仍需按告警扩容或降载。'
        },
        {
            title: '电池组串并联规则',
            text: '串联升高标称电压：总电压 = 单只电压 × 串联数（S）；并联增加容量与放电电流：总容量 = 单只容量 × 并联数（P）；电池只数 = S × P。\n同组电池必须同品牌、同规格、同批次、同健康度；禁止不同容量、新旧混用或不同化学体系混并。\n48 V DC 母线适配范围取 46–56 V：AGM 4S = 48 V、LiFePO4 4S = 51.2 V 为匹配；2S = 24 V、5S = 60 V、8S = 96 V 等均不匹配。'
        },
        {
            title: '容量、Peukert 与放电深度',
            text: '标称容量按 C10（10 小时率）口径简化。大电流放电时，铅酸电池有效容量明显下降，用 Peukert 指数描述（AGM k ≈ 1.15–1.2）；LiFePO4 内阻小、电压平台平，k ≈ 1.05。\n可用放电深度 DoD 取：AGM 50%（保护循环寿命），LiFePO4 80%。逆变效率按 90%，故电池侧恒功率 ≈ 负载 W / 0.9。\n可用电量 ≈ 标称电压 × 有效容量 × DoD；实际续航还受端电压跌落与截止电压（0.875 × 标称电压）限制。'
        },
        {
            title: '温度、老化与内阻模型',
            text: '温度修正（Core.temperatureDerate）：AGM 低于 25°C 每降 1°C 约减容 1%，高于 25°C 每升 1°C 约增容 0.2%（上限 1.03）；LiFePO4 在 0–45°C 取 1.0。\n健康度 SOH（50–100%）按比例缩放有效容量；内阻随老化增大、随 AGM 低温升高（Core 内阻模型），导致大电流下端电压下降，甚至判别式小于零而提前崩溃。\n模型为集总参数近似，不模拟 BMS 单体均衡、单体不一致、脉冲负载、回馈电流与热失控。'
        },
        {
            title: '旁路换电安全规程',
            text: '1) 先切换至维修旁路（手动旁路），确认负载由市电直供、UPS 逆变器退出带载；\n2) 断开电池断路器 Q1，实现电池组与 DC 母线隔离；带载分断会产生直流电弧，严禁操作；\n3) 等待 5–10 分钟让 DC 母线电容放电，并实测 DC 母线 < 50 V 后才可拆装；\n4) 佩戴绝缘手套/护目镜，使用绝缘工具，执行 LOTO 上锁挂牌（禁止合闸）；\n5) 核对新电池组电压、容量与极性，反接会熔断保险丝或损坏设备；同规格整组更换，禁止新旧混用；\n6) 正确极性安装完成后闭合电池断路器，退出维修旁路恢复在线双变换，最后执行带载自检。\n直流电弧没有工频过零点，无法像交流电弧那样自然熄灭；本仿真仅用于教学演练，不可替代现场持证操作与厂家手册。'
        }
    ];

    // ---------------------------------------------------------------------
    // State factories and pure display helpers
    // ---------------------------------------------------------------------

    function createRuntimeState() {
        return {
            ratedVA: 3000,
            devices: DEVICES.map(() => true),
            chemistry: 0,
            blockAh: 50,
            series: 2,
            parallel: 1,
            age: 80,
            temp: 30
        };
    }

    function createSwapState() {
        return {
            mode: 'online',
            manualBypass: false,
            batteryBreakerClosed: true,
            dcBusVerified: false,
            packReplaced: false,
            selfTestPassed: false,
            polarity: 'correct',
            violated: false,
            violationText: '',
            violationStep: -1,
            flags: {
                bypass: false,
                breakerOpen: false,
                verified: false,
                installed: false,
                breakerClosed: false,
                online: false,
                selfTest: false
            }
        };
    }

    function runtimeDisplay(seconds) {
        const sec = Math.max(0, Number(seconds) || 0);
        if (sec >= 3600) return { value: (sec / 3600).toFixed(1), unit: '小时' };
        return { value: (sec / 60).toFixed(1), unit: '分钟' };
    }

    function modeInfo(mode) {
        if (mode === 'bypass') return { label: '维修旁路', tone: 'warn', icon: 'fa-solid fa-route' };
        if (mode === 'battery') return { label: '电池逆变', tone: 'accent', icon: 'fa-solid fa-battery-full' };
        if (mode === 'fault') return { label: '故障跳闸', tone: 'danger', icon: 'fa-solid fa-triangle-exclamation' };
        return { label: '在线双变换', tone: 'ok', icon: 'fa-solid fa-bolt' };
    }

    function swapStepDone(sw, index) {
        return Boolean(sw.flags[SWAP_STEP_KEYS[index]]);
    }

    function swapFirstUndone(sw) {
        for (let i = 0; i < SWAP_STEP_KEYS.length; i++) {
            if (!sw.flags[SWAP_STEP_KEYS[i]]) return i;
        }
        return -1;
    }

    function isSwapComplete(sw) {
        return !sw.violated && swapFirstUndone(sw) < 0;
    }

    function swapDcReading(sw) {
        if (sw.mode === 'fault') {
            return {
                v: 0,
                text: '0.0 V',
                tone: 'danger',
                stateLabel: '故障保护动作',
                sub: '故障保护动作 · 禁止继续作业'
            };
        }
        if (sw.batteryBreakerClosed) {
            return {
                v: SWAP_DC_FLOAT_V,
                text: fixed(SWAP_DC_FLOAT_V, 1) + ' V',
                tone: 'accent',
                stateLabel: '浮充带电',
                sub: '电池组接入 · 浮充电压 ' + fixed(SWAP_DC_FLOAT_V, 0) + ' V'
            };
        }
        if (sw.dcBusVerified) {
            return {
                v: SWAP_DC_VERIFIED_V,
                text: fixed(SWAP_DC_VERIFIED_V, 1) + ' V',
                tone: 'ok',
                stateLabel: '已验电 < 50 V',
                sub: '已验电 · 低于 50 V 安全阈值'
            };
        }
        return {
            v: SWAP_DC_UNVERIFIED_V,
            text: fixed(SWAP_DC_UNVERIFIED_V, 1) + ' V',
            tone: 'danger',
            stateLabel: '电容残留 · 未验电',
            sub: '电容残留电荷 · 未验电，禁止拆装'
        };
    }

    function swapFlowClass(key, sw) {
        const fault = sw.mode === 'fault';
        const online = sw.mode === 'online';
        const bypass = sw.mode === 'bypass';
        const battery = sw.mode === 'battery';
        const battLive = sw.batteryBreakerClosed;
        if (fault) return 'fault';
        switch (key) {
            case 'mainsRect': return online ? 'live' : 'idle';
            case 'rectInv': return online ? 'live' : 'idle';
            case 'invOut': return (online || battery) ? 'live' : 'idle';
            case 'outLoad': return bypass ? 'bypass' : 'live';
            case 'staticBypass': return 'idle';
            case 'mainsBypass': return bypass ? 'bypass' : 'idle';
            case 'bypassOut': return bypass ? 'bypass' : 'idle';
            case 'battBreaker': return battLive ? (battery ? 'live' : 'float') : 'idle';
            case 'breakerBus': return battLive ? (battery ? 'live' : 'float') : 'idle';
            default: return 'idle';
        }
    }

    function swapNodeState(name, sw) {
        const fault = sw.mode === 'fault';
        const online = sw.mode === 'online';
        const bypass = sw.mode === 'bypass';
        const battery = sw.mode === 'battery';
        if (fault) return 'fault';
        if (name === 'mains') return bypass ? 'bypass' : (online ? 'live' : 'idle');
        if (name === 'rect') return online ? 'live' : 'idle';
        if (name === 'inv') return (online || battery) ? 'live' : 'idle';
        if (name === 'out') return bypass ? 'bypass' : ((online || battery) ? 'live' : 'idle');
        if (name === 'load') return bypass ? 'bypass' : 'live';
        if (name === 'static') return 'idle';
        if (name === 'manual') return bypass ? 'bypass' : 'idle';
        if (name === 'batt' || name === 'breaker') {
            if (!sw.batteryBreakerClosed) return 'idle';
            return battery ? 'live' : 'float';
        }
        return 'idle';
    }

    function swapBatterySub(sw) {
        if (sw.mode === 'fault') return '故障 · 检查电池回路';
        if (!sw.batteryBreakerClosed) {
            if (sw.packReplaced) return '新电池组已就位 · 待合闸';
            if (sw.dcBusVerified) return '已隔离 · 已验电';
            return '已隔离 · 待验电';
        }
        if (sw.packReplaced) return '新电池组 · 浮充 54V';
        return '原电池组 · 浮充 54V';
    }

    function swapBreakerSub(sw) {
        if (sw.mode === 'fault') return '故障跳闸';
        if (sw.batteryBreakerClosed) return '闭合 · 已接入';
        return sw.dcBusVerified ? '断开 · 已验电' : '断开 · 待验电';
    }

    function swapRectSub(sw) {
        if (sw.mode === 'fault') return '保护动作';
        if (sw.mode === 'online') return '运行 · 浮充 54 V';
        if (sw.mode === 'battery') return '市电失电 · 停运';
        return '待机';
    }

    function swapInvSub(sw) {
        if (sw.mode === 'fault') return '保护动作';
        if (sw.mode === 'online') return '在线双变换';
        if (sw.mode === 'battery') return '电池逆变';
        return '待机（旁路中）';
    }

    function swapOutSub(sw) {
        if (sw.mode === 'fault') return '失电 / 保护';
        if (sw.mode === 'bypass') return '维修旁路直供';
        if (sw.mode === 'battery') return '电池经逆变';
        return '静态开关 STS';
    }

    function swapManualSub(sw) {
        if (sw.mode === 'fault') return '故障 / 保护动作';
        if (sw.mode === 'bypass') return '闭合 · 负载经旁路直供';
        return '断开';
    }

    // ---------------------------------------------------------------------
    // SVG builders
    // ---------------------------------------------------------------------

    function svgText(x, y, text, cls, extra) {
        return H.s('text', Object.assign({
            x: x, y: y, 'text-anchor': 'middle', class: cls, text: String(text)
        }, extra || {}));
    }

    function buildCurveSvg(calc) {
        const W = 680;
        const HH = 312;
        const L = 56;
        const R = 58;
        const T = 30;
        const B = 54;
        const pw = W - L - R;
        const ph = HH - T - B;

        function frame(children, label) {
            return H.s('svg', {
                class: 'elv-ups-curve',
                viewBox: '0 0 ' + W + ' ' + HH,
                role: 'img',
                'aria-label': label,
                preserveAspectRatio: 'xMidYMid meet'
            }, children);
        }

        if (calc.idle) {
            return frame([
                H.s('rect', { x: 1, y: 1, width: W - 2, height: HH - 2, rx: 10, class: 'elv-ups-curve-frame' }),
                svgText(W / 2, HH / 2 - 6, '待机：负载 0 W，跳过放电仿真', 'elv-ups-curve-empty'),
                svgText(W / 2, HH / 2 + 18, '投入任一关键负载后显示 SOC 与电池端电压曲线', 'elv-ups-curve-empty-sub')
            ], '放电曲线：待机，无负载');
        }

        const samples = (calc.sim && calc.sim.samples) || [];
        if (!samples.length || calc.simError) {
            return frame([
                H.s('rect', { x: 1, y: 1, width: W - 2, height: HH - 2, rx: 10, class: 'elv-ups-curve-frame' }),
                svgText(W / 2, HH / 2 - 6, '放电仿真不可用', 'elv-ups-curve-empty'),
                svgText(W / 2, HH / 2 + 18, calc.simError ? ('原因：' + calc.simError) : '无采样数据', 'elv-ups-curve-empty-sub')
            ], '放电曲线：无法计算');
        }

        const lastSample = samples[samples.length - 1];
        const firstSample = samples[0];
        const runtimeMin = Math.max(calc.runtimeS / 60, lastSample.t / 60, 0);
        const tMax = Math.max(runtimeMin, 1);

        let vMin = Infinity;
        let vMax = -Infinity;
        samples.forEach((sample) => {
            if (sample.v < vMin) vMin = sample.v;
            if (sample.v > vMax) vMax = sample.v;
        });
        if (!Number.isFinite(vMin) || !Number.isFinite(vMax)) {
            vMin = calc.pack.vNominalPack * 0.875;
            vMax = calc.pack.vNominalPack * 1.1;
        }
        const pad = Math.max((vMax - vMin) * 0.08, 0.8);
        const vLo = vMin - pad;
        const vHi = vMax + pad;

        function xOf(min) {
            const clamped = Math.max(0, Math.min(tMax, min));
            return L + (pw * clamped) / tMax;
        }
        function ySoc(soc) {
            const s = Math.max(0, Math.min(1, soc));
            return T + ph * (1 - s);
        }
        function yVolt(v) {
            const ratio = (v - vLo) / (vHi - vLo);
            return T + ph * (1 - Math.max(0, Math.min(1, ratio)));
        }

        const nodes = [];

        // Horizontal grid + left SOC ticks + right voltage ticks.
        const socTicks = [0, 25, 50, 75, 100];
        socTicks.forEach((soc) => {
            const y = ySoc(soc / 100);
            nodes.push(H.s('line', { x1: L, y1: y, x2: W - R, y2: y, class: 'elv-ups-grid' }));
            nodes.push(svgText(L - 9, y + 3.5, soc + '%', 'elv-ups-curve-tick elv-ups-tick-left'));
            const vAt = vHi - ((y - T) / ph) * (vHi - vLo);
            nodes.push(svgText(W - R + 9, y + 3.5, vAt.toFixed(1) + ' V', 'elv-ups-curve-tick elv-ups-tick-right'));
        });

        // Vertical grid + time ticks.
        const xTickCount = 4;
        for (let i = 0; i <= xTickCount; i++) {
            const tMin = (tMax * i) / xTickCount;
            const x = L + (pw * i) / xTickCount;
            nodes.push(H.s('line', { x1: x, y1: T, x2: x, y2: T + ph, class: 'elv-ups-grid' }));
            const label = tMax >= 10 ? tMin.toFixed(0) : tMin.toFixed(1);
            nodes.push(svgText(x, T + ph + 19, label, 'elv-ups-curve-tick'));
        }

        // Axes frame.
        nodes.push(H.s('line', { x1: L, y1: T + ph, x2: W - R, y2: T + ph, class: 'elv-ups-axis' }));
        nodes.push(H.s('line', { x1: L, y1: T, x2: L, y2: T + ph, class: 'elv-ups-axis' }));
        nodes.push(H.s('line', { x1: W - R, y1: T, x2: W - R, y2: T + ph, class: 'elv-ups-axis' }));

        // Top axis captions.
        nodes.push(svgText(L, T - 12, 'SOC (%)', 'elv-ups-axis-caption elv-ups-caption-soc', { 'text-anchor': 'start' }));
        nodes.push(svgText(W - R, T - 12, '电池端电压 (V)', 'elv-ups-axis-caption elv-ups-caption-v', { 'text-anchor': 'end' }));
        nodes.push(svgText(L + pw / 2, HH - 8, '时间 (min)', 'elv-ups-axis-caption', { 'text-anchor': 'middle' }));

        // DoD floor line.
        const socFloor = 1 - calc.dod;
        if (socFloor > 0.01 && socFloor < 0.99) {
            const yFloor = ySoc(socFloor);
            nodes.push(H.s('line', {
                x1: L, y1: yFloor, x2: W - R, y2: yFloor,
                class: 'elv-ups-dod-line'
            }));
            nodes.push(svgText(L + 6, yFloor - 5, 'DoD 截止 SOC ' + Math.round(socFloor * 100) + '%', 'elv-ups-dod-label', { 'text-anchor': 'start' }));
        }

        // Traces.
        const socPoints = samples.map((sample) => xOf(sample.t / 60).toFixed(2) + ',' + ySoc(sample.soc).toFixed(2)).join(' ');
        const voltPoints = samples.map((sample) => xOf(sample.t / 60).toFixed(2) + ',' + yVolt(sample.v).toFixed(2)).join(' ');
        if (samples.length > 1) {
            nodes.push(H.s('polyline', { points: socPoints, class: 'elv-ups-trace elv-ups-trace-soc' }));
            nodes.push(H.s('polyline', { points: voltPoints, class: 'elv-ups-trace elv-ups-trace-v' }));
        }
        const endX = xOf(lastSample.t / 60);
        nodes.push(H.s('circle', { cx: endX, cy: ySoc(lastSample.soc), r: 3.4, class: 'elv-ups-dot elv-ups-dot-soc' }));
        nodes.push(H.s('circle', { cx: endX, cy: yVolt(lastSample.v), r: 3.4, class: 'elv-ups-dot elv-ups-dot-v' }));

        const label = '放电曲线：时长 ' + runtimeMin.toFixed(1) + ' 分钟，SOC 从 100% 降至 '
            + Math.round(lastSample.soc * 100) + '%，端电压从 ' + firstSample.v.toFixed(1) + ' V 降至 '
            + lastSample.v.toFixed(1) + ' V';
        return frame(nodes, label);
    }

    function diagramNode(x, y, w, h, title, sub, state) {
        return H.s('g', { class: 'elv-ups-node', 'data-state': state },
            H.s('rect', { x: x, y: y, width: w, height: h, rx: 10, class: 'elv-ups-node-box' }),
            svgText(x + w / 2, y + h / 2 - 3, title, 'elv-ups-node-title'),
            svgText(x + w / 2, y + h / 2 + 14, sub, 'elv-ups-node-sub')
        );
    }

    function buildSwapDiagram(sw, dc) {
        const W = 800;
        const HH = 420;
        const nodes = [];

        // Energy flow paths.
        const paths = [
            { key: 'mainsRect', d: 'M 110 92 L 156 92' },
            { key: 'rectInv', d: 'M 296 92 L 346 92' },
            { key: 'invOut', d: 'M 478 92 L 506 92' },
            { key: 'outLoad', d: 'M 632 92 L 672 92' },
            { key: 'staticBypass', d: 'M 133 92 L 133 30 L 300 30 M 470 30 L 569 30 L 569 64' },
            { key: 'mainsBypass', d: 'M 133 92 L 133 354 L 270 354' },
            { key: 'bypassOut', d: 'M 452 354 L 569 354 L 569 120' },
            { key: 'battBreaker', d: 'M 332 229 L 358 229' },
            { key: 'breakerBus', d: 'M 412 196 L 412 120' }
        ];
        paths.forEach((path) => {
            nodes.push(H.s('path', {
                d: path.d,
                class: 'elv-ups-flow is-' + swapFlowClass(path.key, sw)
            }));
        });

        // Junctions.
        [[133, 92], [569, 64], [569, 120], [412, 120], [412, 196], [332, 229], [358, 229]].forEach((pt) => {
            nodes.push(H.s('circle', { cx: pt[0], cy: pt[1], r: 3.4, class: 'elv-ups-junction' }));
        });

        // Main conversion chain.
        nodes.push(diagramNode(20, 64, 90, 56, '市电输入', 'AC 220 V', swapNodeState('mains', sw)));
        nodes.push(diagramNode(156, 64, 140, 56, '整流 / 充电', swapRectSub(sw), swapNodeState('rect', sw)));
        nodes.push(diagramNode(346, 64, 132, 56, '逆变器', swapInvSub(sw), swapNodeState('inv', sw)));
        nodes.push(diagramNode(506, 64, 126, 56, '输出配电', swapOutSub(sw), swapNodeState('out', sw)));
        nodes.push(diagramNode(672, 64, 112, 56, '关键负载', fixed(SWAP_LOAD_W, 0) + ' W', swapNodeState('load', sw)));

        // Static bypass (top) and maintenance bypass (bottom).
        nodes.push(diagramNode(300, 10, 170, 40, '静态旁路 SCR', '待机（未触发）', swapNodeState('static', sw)));
        nodes.push(diagramNode(270, 324, 182, 60, '维修旁路（手动）', swapManualSub(sw), swapNodeState('manual', sw)));

        // Battery branch.
        nodes.push(H.s('text', { x: 140, y: 223, 'text-anchor': 'end', class: 'elv-ups-pole elv-ups-pole-pos', text: '+' }));
        nodes.push(H.s('text', { x: 140, y: 247, 'text-anchor': 'end', class: 'elv-ups-pole elv-ups-pole-neg', text: '−' }));
        nodes.push(diagramNode(150, 196, 182, 66, '电池组', swapBatterySub(sw), swapNodeState('batt', sw)));
        nodes.push(diagramNode(358, 196, 120, 66, '电池断路器 Q1', swapBreakerSub(sw), swapNodeState('breaker', sw)));

        // DC bus label.
        const dcState = sw.mode === 'fault' ? 'fault' : (sw.batteryBreakerClosed ? 'live' : (sw.dcBusVerified ? 'verified' : 'unverified'));
        nodes.push(svgText(423, 168, 'DC 母线 ' + dc.text + ' · ' + dc.stateLabel, 'elv-ups-dc-label', { 'text-anchor': 'start', 'data-state': dcState }));

        // Bottom status line.
        let footer = '负载由在线双变换持续供电（0 ms 切换）';
        let footerState = 'live';
        if (sw.mode === 'fault') {
            footer = '故障保护动作 · 须重置后重试';
            footerState = 'fault';
        } else if (sw.mode === 'bypass') {
            footer = '负载由市电经维修旁路直供 · UPS 逆变器待机';
            footerState = 'bypass';
        } else if (sw.mode === 'battery') {
            footer = '市电异常 · 电池经逆变器带载供电';
            footerState = 'battery';
        }
        nodes.push(svgText(W / 2, 406, footer, 'elv-ups-diagram-status', { 'data-state': footerState }));

        return H.s('svg', {
            class: 'elv-ups-diagram',
            viewBox: '0 0 ' + W + ' ' + HH,
            role: 'img',
            'aria-label': 'UPS 旁路换电一次接线示意图：当前模式 ' + modeInfo(sw.mode).label
                + '，DC 母线 ' + dc.text + '，电池断路器' + (sw.batteryBreakerClosed ? '闭合' : '断开')
                + '，负载 ' + fixed(SWAP_LOAD_W, 0) + ' W'
        }, nodes);
    }

    // ---------------------------------------------------------------------
    // Module registration
    // ---------------------------------------------------------------------

    Lab.registerModule({
        id: 'ups',
        name: 'UPS 与电池组 · 选型、续航与安全换电',
        shortName: 'UPS电池',
        subtitle: '续航曲线 · 电池组 · 旁路换电',
        icon: 'fa-solid fa-battery-full',
        tagline: '按 VA/W 口径选型 UPS、配置串并联电池组并查看放电曲线，再严格按规程完成维修旁路安全换电。',
        notes: NOTES,

        mount: function (host, ctx) {
            const state = {
                view: 'runtime',
                missionId: 'ups-runtime',
                runtime: createRuntimeState(),
                swap: createSwapState(),
                runtimeTrack: { loadState: null, busOk: null },
                passed: {}
            };

            const root = h('div', { class: 'elv-module elv-ups-root' });
            host.appendChild(root);

            const refs = { runtime: null, swap: null };
            let alive = true;
            let simTimer = null;

            function clearSimTimer() {
                if (simTimer) {
                    clearTimeout(simTimer);
                    simTimer = null;
                }
            }

            function scheduleRuntimeUpdate() {
                if (!alive || state.view !== 'runtime') return;
                clearSimTimer();
                simTimer = setTimeout(() => {
                    simTimer = null;
                    if (alive && state.view === 'runtime') updateRuntimeDerived();
                }, RUNTIME_DEBOUNCE_MS);
            }

            function engineBadgeMeta() {
                const eng = ctx.engine;
                if (eng && eng.isWasm) return { text: '续航核 Rust WASM', tone: 'ok', icon: 'fa-solid fa-microchip' };
                if (eng && eng.status === 'loading') return { text: '续航核 加载中', tone: 'default', icon: 'fa-solid fa-microchip' };
                return { text: '续航核 JS 回退', tone: 'warn', icon: 'fa-solid fa-microchip' };
            }

            // ---------------- Runtime computation ----------------

            function computeRuntime() {
                const r = state.runtime;
                const chemKey = r.chemistry === 1 ? 1 : 0;
                const chem = Core.UPS_CHEMISTRY_DEFAULTS[chemKey] || Core.UPS_CHEMISTRY_DEFAULTS[0];
                const pack = Core.batteryPack({
                    chemistry: chemKey,
                    series: Math.round(r.series),
                    parallel: Math.round(r.parallel),
                    blockV: chem.blockV,
                    blockAh: r.blockAh
                });

                let loadW = 0;
                let loadVA = 0;
                let onCount = 0;
                DEVICES.forEach((device, index) => {
                    if (r.devices[index]) {
                        loadW += device.w;
                        loadVA += device.w / device.pf;
                        onCount += 1;
                    }
                });

                const ratedW = r.ratedVA * UPS_PF;
                const loadPct = Math.max(loadW / ratedW, loadVA / r.ratedVA) * 100;
                let loadState = 'normal';
                let loadTone = 'ok';
                if (loadPct > 125) { loadState = 'bypass-now'; loadTone = 'danger'; }
                else if (loadPct > 100) { loadState = 'overload'; loadTone = 'danger'; }
                else if (loadPct > 80) { loadState = 'high'; loadTone = 'warn'; }

                const busOk = pack.vNominalPack >= BUS_MIN_V - 1e-9 && pack.vNominalPack <= BUS_MAX_V + 1e-9;
                const ageFactor = Core.clamp(r.age / 100, 0.3, 1.0);
                const tempC = r.temp;
                const tempDerate = Core.temperatureDerate(chemKey, tempC);
                const dod = chem.dodLimit;
                const effCapNoLoad = pack.ahPack * ageFactor * tempDerate;
                const idle = loadW <= 0;

                let sim = null;
                let simError = null;
                if (!idle) {
                    try {
                        sim = ctx.engine.batteryDischarge({
                            loadW: loadW,
                            vNominalPack: pack.vNominalPack,
                            ahPack: pack.ahPack,
                            peukertK: chem.peukertK,
                            dodLimit: dod,
                            invEff: INV_EFF,
                            ageFactor: ageFactor,
                            tempC: tempC,
                            chemistry: chemKey,
                            maxSamples: MAX_SAMPLES
                        });
                    } catch (error) {
                        simError = error && error.message ? error.message : String(error);
                    }
                }

                const capacityRefAh = sim && Number.isFinite(sim.capacityRefAh) ? sim.capacityRefAh : effCapNoLoad;
                const usableWh = pack.vNominalPack * capacityRefAh * dod;
                const samples = sim && Array.isArray(sim.samples) ? sim.samples : [];
                const first = samples.length ? samples[0] : null;
                const last = samples.length ? samples[samples.length - 1] : null;
                const runtimeS = sim && !simError ? sim.runtimeS : null;
                const runtimeOk = runtimeS != null && runtimeS >= TARGET_RUNTIME_S;

                return {
                    chemKey: chemKey,
                    chem: chem,
                    pack: pack,
                    series: Math.round(r.series),
                    parallel: Math.round(r.parallel),
                    blockV: chem.blockV,
                    blockAh: r.blockAh,
                    peukertK: chem.peukertK,
                    dod: dod,
                    tempDerate: tempDerate,
                    ageFactor: ageFactor,
                    loadW: loadW,
                    loadVA: loadVA,
                    onCount: onCount,
                    ratedW: ratedW,
                    loadPct: loadPct,
                    loadState: loadState,
                    loadTone: loadTone,
                    busOk: busOk,
                    idle: idle,
                    sim: sim,
                    simError: simError,
                    capacityRefAh: capacityRefAh,
                    usableWh: usableWh,
                    first: first,
                    last: last,
                    runtimeS: runtimeS,
                    runtimeOk: runtimeOk
                };
            }

            // ---------------- Shared UI factories ----------------

            function makeReadout(label) {
                const val = h('span', { class: 'elv-ups-ro-val' });
                return {
                    el: h('div', { class: 'elv-ups-ro' },
                        h('span', { class: 'elv-ups-ro-label' }, label),
                        val
                    ),
                    val: val
                };
            }

            function makeKv(label) {
                const val = h('span');
                return {
                    el: h('div', { class: 'elv-kv' },
                        h('span', {}, label),
                        val
                    ),
                    val: val
                };
            }

            // ---------------- Runtime rendering ----------------

            function renderRuntimeView() {
                const r = state.runtime;
                const wrap = h('div', { class: 'elv-ups-view elv-ups-runtime' });
                root.appendChild(wrap);

                const leftCol = h('div', { class: 'elv-ups-col' });
                const rightCol = h('div', { class: 'elv-ups-col' });

                // --- UPS and load card ---
                const upsSelect = H.selectField({
                    label: 'UPS 机型（输出 PF 0.9）',
                    value: String(r.ratedVA),
                    options: UPS_MODELS.map((model) => ({ value: model.value, label: model.label })),
                    onChange: (value) => {
                        const model = UPS_MODELS.find((item) => item.value === String(value));
                        if (!model) return;
                        state.runtime.ratedVA = model.ratedVA;
                        ctx.log('UPS 容量切换为 ' + model.label, { code: 'UPS-SEL', level: 'info' });
                        updateRuntimeDerived();
                    },
                    hint: '额定有功 = 视在容量 × 0.9；>80% 预警，>100% 过载，>125% 立即转静态旁路'
                });

                const deviceRows = [];
                const deviceList = h('div', { class: 'elv-ups-devices' },
                    DEVICES.map((device, index) => {
                        const stateNode = h('span', { class: 'elv-ups-device-state' }, r.devices[index] ? '在线' : '已关闭');
                        const toggle = H.toggleField({
                            label: '',
                            checked: r.devices[index],
                            onChange: (checked) => {
                                state.runtime.devices[index] = checked;
                                const rowRef = deviceRows[index];
                                if (rowRef) {
                                    rowRef.row.dataset.off = checked ? 'false' : 'true';
                                    rowRef.stateNode.textContent = checked ? '在线' : '已关闭';
                                }
                                ctx.log('关键负载 ' + device.name + (checked ? ' 已投入运行' : ' 已切断') + '（' + device.w + ' W）', {
                                    code: 'UPS-LOAD',
                                    level: checked ? 'info' : 'warn'
                                });
                                updateRuntimeDerived();
                            }
                        });
                        toggle.input.setAttribute('aria-label', device.name + ' 电源开关');
                        const row = h('div', { class: 'elv-ups-device', 'data-off': r.devices[index] ? 'false' : 'true' },
                            h('div', { class: 'elv-ups-device-main' },
                                h('span', { class: 'elv-ups-device-name' }, device.name),
                                h('span', { class: 'elv-ups-device-meta' }, device.w + ' W · PF ' + device.pf.toFixed(2))
                            ),
                            stateNode,
                            toggle.el
                        );
                        deviceRows.push({ row: row, stateNode: stateNode, toggle: toggle });
                        return row;
                    })
                );

                const loadPctNode = h('span', { class: 'elv-ups-load-pct' });
                const loadSubNode = h('span', { class: 'elv-ups-load-sub' });
                const loadFill = h('div', { class: 'elv-progress-fill' });
                const loadProgress = h('div', {
                    class: 'elv-progress',
                    role: 'progressbar',
                    'aria-valuemin': '0',
                    'aria-valuemax': '100',
                    'aria-valuenow': '0',
                    'aria-label': 'UPS 负载率'
                }, loadFill);
                const loadAlerts = h('div', { class: 'elv-ups-alerts' });
                const roW = makeReadout('有功负载');
                const roVA = makeReadout('视在负载');
                const roRated = makeReadout('额定有功');

                const upsCard = h('div', { class: 'elv-card elv-ups-card' },
                    h('div', { class: 'elv-card-title' },
                        h('span', {}, 'UPS 容量与关键负载'),
                        h('small', {}, '在线双变换 · 0 ms')
                    ),
                    upsSelect.el,
                    h('div', { class: 'elv-field' },
                        h('div', { class: 'elv-field-label' }, '关键负载（5 台，可单独投切）'),
                        deviceList
                    ),
                    h('div', { class: 'elv-ups-load-block' },
                        h('div', { class: 'elv-ups-load-head' },
                            h('span', { class: 'elv-ups-load-title' }, 'UPS 负载率'),
                            loadPctNode
                        ),
                        loadProgress,
                        loadSubNode
                    ),
                    h('div', { class: 'elv-ups-ro-grid elv-ups-ro-grid-3' }, roW.el, roVA.el, roRated.el),
                    loadAlerts
                );
                leftCol.appendChild(upsCard);

                // --- Battery configuration card ---
                const chemSelect = H.selectField({
                    label: '电池化学体系',
                    value: String(r.chemistry),
                    options: [
                        { value: '0', label: '铅酸 / AGM · k=1.15 · DoD 50%' },
                        { value: '1', label: '磷酸铁锂 LiFePO4 · k=1.05 · DoD 80%' }
                    ],
                    onChange: (value) => {
                        const key = Number(value) === 1 ? 1 : 0;
                        state.runtime.chemistry = key;
                        const chem = Core.UPS_CHEMISTRY_DEFAULTS[key];
                        ctx.log('电池化学体系切换为 ' + chem.label + '（单只 ' + chem.blockV + ' V，Peukert ' + chem.peukertK + '，DoD ' + Math.round(chem.dodLimit * 100) + '%）', {
                            code: 'UPS-BATT',
                            level: 'info'
                        });
                        updateRuntimeDerived();
                    },
                    hint: '单只标称电压随体系自动切换：AGM 12.0 V / LiFePO4 12.8 V'
                });
                const blockAhSelect = H.selectField({
                    label: '单只电池容量（C10）',
                    value: String(r.blockAh),
                    options: BLOCK_AH_OPTIONS.map((ah) => ({ value: String(ah), label: ah + ' Ah' })),
                    onChange: (value) => {
                        const ah = BLOCK_AH_OPTIONS.indexOf(Number(value)) >= 0 ? Number(value) : 100;
                        state.runtime.blockAh = ah;
                        ctx.log('单只电池容量切换为 ' + ah + ' Ah', { code: 'UPS-BATT', level: 'info' });
                        updateRuntimeDerived();
                    },
                    hint: '单只容量 × 并联路数 = 电池组总容量'
                });

                const packFormula = h('div', { class: 'elv-ups-pack-formula' });
                const packCompatHost = h('div', { class: 'elv-ups-compat' });
                const roPackV = makeReadout('标称电压');
                const roPackAh = makeReadout('标称容量');
                const roPackCount = makeReadout('串并联');

                const seriesField = H.rangeField({
                    label: '串联数量（S）',
                    min: 1, max: 20, step: 1, value: r.series,
                    format: (v) => Math.round(v) + ' S（' + Math.round(v) + ' 只串联）',
                    onInput: (v) => { state.runtime.series = Math.round(v); scheduleRuntimeUpdate(); },
                    hint: '总电压 = 单只电压 × 串联数'
                });
                const parallelField = H.rangeField({
                    label: '并联路数（P）',
                    min: 1, max: 4, step: 1, value: r.parallel,
                    format: (v) => Math.round(v) + ' P（' + Math.round(v) + ' 组并联）',
                    onInput: (v) => { state.runtime.parallel = Math.round(v); scheduleRuntimeUpdate(); },
                    hint: '总容量 = 单只容量 × 并联数'
                });
                const ageField = H.rangeField({
                    label: '电池健康度（SOH）',
                    min: 50, max: 100, step: 1, value: r.age,
                    format: (v) => Math.round(v) + ' %',
                    onInput: (v) => { state.runtime.age = Math.round(v); scheduleRuntimeUpdate(); },
                    hint: '老化会降低有效容量并增大内阻'
                });
                const tempField = H.rangeField({
                    label: '环境温度',
                    min: 0, max: 45, step: 1, value: r.temp,
                    format: (v) => Math.round(v) + ' °C',
                    onInput: (v) => { state.runtime.temp = Math.round(v); scheduleRuntimeUpdate(); },
                    hint: '温度影响有效容量与内阻（Core.temperatureDerate）'
                });

                const batteryCard = h('div', { class: 'elv-card elv-ups-card' },
                    h('div', { class: 'elv-card-title' },
                        h('span', {}, '电池组串并联配置'),
                        h('small', {}, 'Core.batteryPack')
                    ),
                    h('div', { class: 'elv-ups-select-grid' }, chemSelect.el, blockAhSelect.el),
                    packFormula,
                    packCompatHost,
                    h('div', { class: 'elv-ups-ro-grid elv-ups-ro-grid-3' }, roPackV.el, roPackAh.el, roPackCount.el),
                    h('div', { class: 'elv-ups-slider-grid' },
                        seriesField.el,
                        parallelField.el,
                        ageField.el,
                        tempField.el
                    ),
                    h('div', { class: 'elv-inline-note' }, '48 V 母线适配：46–56 V。AGM 4S = 48 V、LiFePO4 4S = 51.2 V 匹配；禁止不同规格、新旧电池混并。')
                );
                leftCol.appendChild(batteryCard);

                // --- Runtime result card ---
                const runtimePillHost = h('span', {});
                const bigValue = h('span', { class: 'elv-ups-runtime-value' });
                const bigUnit = h('span', { class: 'elv-ups-runtime-unit' });
                const bigSub = h('div', { class: 'elv-ups-runtime-sub' });
                const bigBox = h('div', { class: 'elv-ups-runtime-big', 'data-tone': 'default' },
                    h('div', { class: 'elv-ups-runtime-main' }, bigValue, bigUnit),
                    bigSub
                );

                const roEnergy = makeReadout('可用电量');
                const roCurrent = makeReadout('放电电流');
                const roStartV = makeReadout('起始端电压');
                const roEffCap = makeReadout('有效容量');

                const kvPack = makeKv('电池组配置');
                const kvChem = makeKv('化学体系 / Peukert');
                const kvTemp = makeKv('温度修正');
                const kvAge = makeKv('健康度有效容量');
                const kvEff = makeKv('逆变效率 / 模型');

                const runtimeAlerts = h('div', { class: 'elv-ups-alerts' });

                const runtimeCard = h('div', { class: 'elv-card elv-ups-card elv-ups-result-card' },
                    h('div', { class: 'elv-card-title' },
                        h('span', {}, '续航与电池组状态'),
                        runtimePillHost
                    ),
                    bigBox,
                    h('div', { class: 'elv-ups-ro-grid elv-ups-ro-grid-2' }, roEnergy.el, roCurrent.el, roStartV.el, roEffCap.el),
                    h('div', { class: 'elv-ups-kv-list' }, kvPack.el, kvChem.el, kvTemp.el, kvAge.el, kvEff.el),
                    runtimeAlerts
                );
                rightCol.appendChild(runtimeCard);

                // --- Discharge curve scope ---
                const curveHost = h('div', { class: 'elv-ups-chart-wrap' });
                const curveFoot = {
                    first: h('strong'),
                    end: h('strong'),
                    cutoff: h('strong'),
                    duration: h('strong'),
                    samples: h('strong')
                };
                const scope = h('div', { class: 'elv-scope elv-ups-scope' },
                    h('div', { class: 'elv-scope-head' },
                        h('span', { class: 'elv-scope-title' }, icon('fa-solid fa-chart-line'), '放电曲线 · SOC 与电池端电压'),
                        h('span', { class: 'elv-ups-legend' },
                            h('span', { class: 'elv-scope-legend' }, h('span', { class: 'elv-scope-swatch elv-ups-swatch-soc' }), 'SOC (%)'),
                            h('span', { class: 'elv-scope-legend' }, h('span', { class: 'elv-scope-swatch elv-ups-swatch-v' }), '电池端电压 (V)')
                        )
                    ),
                    curveHost,
                    h('div', { class: 'elv-scope-foot elv-ups-scope-foot' },
                        h('span', {}, '起始端电压 ', curveFoot.first),
                        h('span', {}, '终止端电压 ', curveFoot.end),
                        h('span', {}, '截止阈值 ', curveFoot.cutoff),
                        h('span', {}, '持续时长 ', curveFoot.duration),
                        h('span', {}, '曲线采样 ', curveFoot.samples)
                    )
                );
                rightCol.appendChild(scope);

                wrap.appendChild(leftCol);
                wrap.appendChild(rightCol);

                refs.runtime = {
                    deviceRows: deviceRows,
                    loadPctNode: loadPctNode,
                    loadSubNode: loadSubNode,
                    loadFill: loadFill,
                    loadProgress: loadProgress,
                    loadAlerts: loadAlerts,
                    roW: roW,
                    roVA: roVA,
                    roRated: roRated,
                    packFormula: packFormula,
                    packCompatHost: packCompatHost,
                    roPackV: roPackV,
                    roPackAh: roPackAh,
                    roPackCount: roPackCount,
                    runtimePillHost: runtimePillHost,
                    bigBox: bigBox,
                    bigValue: bigValue,
                    bigUnit: bigUnit,
                    bigSub: bigSub,
                    roEnergy: roEnergy,
                    roCurrent: roCurrent,
                    roStartV: roStartV,
                    roEffCap: roEffCap,
                    kvPack: kvPack,
                    kvChem: kvChem,
                    kvTemp: kvTemp,
                    kvAge: kvAge,
                    kvEff: kvEff,
                    runtimeAlerts: runtimeAlerts,
                    curveHost: curveHost,
                    curveFoot: curveFoot
                };
            }

            // ---------------- Runtime derived update ----------------

            function runtimeBigInfo(calc) {
                if (calc.idle) {
                    return {
                        value: '∞', unit: '待机',
                        sub: '负载 0 W，跳过放电仿真；投入任一关键负载后开始计算',
                        tone: 'default',
                        pillText: '待机', pillTone: 'default', pillIcon: 'fa-solid fa-pause'
                    };
                }
                if (calc.simError) {
                    return {
                        value: '—', unit: '失败',
                        sub: '放电仿真异常：' + calc.simError,
                        tone: 'danger',
                        pillText: '仿真失败', pillTone: 'danger', pillIcon: 'fa-solid fa-triangle-exclamation'
                    };
                }
                const disp = runtimeDisplay(calc.runtimeS);
                const ok = calc.runtimeS >= TARGET_RUNTIME_S;
                const tone = ok ? 'ok' : (calc.runtimeS >= 900 ? 'warn' : 'danger');
                let sub = '约 ' + H.fmtDuration(calc.runtimeS) + ' · 目标 ≥ 45 分钟';
                if (calc.sim && calc.sim.truncated) sub += ' · 已触及 48 h 仿真上限';
                return {
                    value: disp.value, unit: disp.unit, sub: sub, tone: tone,
                    pillText: ok ? '达标 ≥ 45 min' : '不足 45 min',
                    pillTone: ok ? 'ok' : 'warn',
                    pillIcon: ok ? 'fa-solid fa-circle-check' : 'fa-solid fa-hourglass-half'
                };
            }

            function updateRuntimeInstruments(calc) {
                let rtValue = '∞';
                let rtUnit = '';
                let rtSub = '待机：负载 0 W';
                let rtTone = 'default';
                if (calc.simError) {
                    rtValue = '—';
                    rtSub = '仿真失败';
                    rtTone = 'danger';
                } else if (!calc.idle) {
                    const disp = runtimeDisplay(calc.runtimeS);
                    rtValue = disp.value;
                    rtUnit = disp.unit === '小时' ? 'h' : 'min';
                    rtSub = H.fmtDuration(calc.runtimeS) + ' · 目标 ≥ 45 min';
                    rtTone = calc.runtimeS >= TARGET_RUNTIME_S ? 'ok' : (calc.runtimeS >= 900 ? 'warn' : 'danger');
                }
                const loadTone = calc.idle ? 'default' : calc.loadTone;
                ctx.setInstruments(H.meters([
                    {
                        label: '预估续航', value: rtValue, unit: rtUnit,
                        icon: 'fa-solid fa-clock', tone: rtTone, sub: rtSub
                    },
                    {
                        label: 'UPS 负载率', value: fixed(calc.loadPct, 1), unit: '%',
                        icon: 'fa-solid fa-gauge-high', tone: loadTone,
                        sub: fixed(calc.loadW, 0) + ' W / ' + fixed(calc.ratedW, 0) + ' W 额定'
                    },
                    {
                        label: '负载功率', value: fixed(calc.loadW, 0), unit: 'W',
                        icon: 'fa-solid fa-plug', tone: 'accent',
                        sub: calc.onCount + '/5 台在线 · ' + fixed(calc.loadVA, 0) + ' VA'
                    },
                    {
                        label: '电池组电压/Ah', value: fixed(calc.pack.vNominalPack, 1), unit: 'V',
                        icon: 'fa-solid fa-battery-full', tone: calc.busOk ? 'ok' : 'danger',
                        sub: calc.pack.ahPack + ' Ah · ' + calc.series + 'S' + calc.parallel + 'P' + (calc.busOk ? '' : ' · 母线不匹配')
                    },
                    {
                        label: '可用电量', value: (calc.usableWh / 1000).toFixed(2), unit: 'kWh',
                        icon: 'fa-solid fa-bolt', tone: 'accent',
                        sub: '有效容量 ' + fixed(calc.capacityRefAh, 1) + ' Ah · DoD ' + Math.round(calc.dod * 100) + '%'
                    },
                    {
                        label: '放电电流', value: calc.first ? fixed(calc.first.current, 1) : (calc.idle ? '0.0' : '—'),
                        unit: calc.first ? 'A' : '',
                        icon: 'fa-solid fa-wave-square', tone: 'default',
                        sub: calc.first ? ('端电压 ' + fixed(calc.first.v, 1) + ' V · 逆变 90%') : '待机 / 无采样'
                    }
                ]));
            }

            function updateRuntimeStatusAndBadges(calc) {
                const model = UPS_MODELS.find((item) => item.ratedVA === state.runtime.ratedVA) || UPS_MODELS[2];
                ctx.setBadges([
                    { text: 'UPS ' + model.label, tone: 'accent', icon: 'fa-solid fa-bolt' },
                    { text: '负载 ' + fixed(calc.loadPct, 1) + '%', tone: calc.idle ? 'default' : calc.loadTone, icon: 'fa-solid fa-gauge-high' },
                    { text: calc.busOk ? '48V 母线匹配' : '48V 母线不匹配', tone: calc.busOk ? 'ok' : 'danger', icon: 'fa-solid fa-battery-full' },
                    engineBadgeMeta()
                ]);
                let status;
                if (calc.simError) status = { text: '仿真失败', tone: 'danger' };
                else if (calc.loadState === 'bypass-now') status = { text: '严重过载 · 立即转静态旁路', tone: 'danger' };
                else if (calc.loadState === 'overload') status = { text: '过载 · 约 10 min 后转旁路', tone: 'danger' };
                else if (calc.loadState === 'high') status = { text: '负载偏高 · 超过 80%', tone: 'warn' };
                else if (!calc.busOk) status = { text: '48V 母线不匹配', tone: 'warn' };
                else if (calc.idle) status = { text: '待机（无负载）', tone: 'idle' };
                else status = { text: 'UPS 运行正常', tone: 'safe' };
                ctx.setStatus(status);
            }

            function logRuntimeTransitions(calc, silent) {
                const track = state.runtimeTrack || (state.runtimeTrack = { loadState: null, busOk: null });
                const pctText = fixed(calc.loadPct, 1);
                if (!silent && track.loadState != null && track.loadState !== calc.loadState) {
                    if (calc.loadState === 'bypass-now') {
                        ctx.log('UPS 严重过载：负载率 ' + pctText + '%（>125%），立即转静态旁路；负载由市电直供，失去后备续航。', { code: 'UPS-OVL', level: 'danger' });
                        ctx.toast('UPS 严重过载：>125%，立即转静态旁路', 'danger');
                    } else if (calc.loadState === 'overload') {
                        ctx.log('UPS 过载：负载率 ' + pctText + '%（100–125%），典型约 10 min 后转静态旁路。', { code: 'UPS-OVL', level: 'danger' });
                        ctx.toast('UPS 过载：100–125%，约 10 min 后转旁路', 'danger');
                    } else if (calc.loadState === 'high') {
                        ctx.log('UPS 负载率升至 ' + pctText + '%（>80% 预警），建议扩容或降载。', { code: 'UPS-OVL', level: 'warn' });
                        ctx.toast('UPS 负载超过 80%：建议扩容或降载', 'warn');
                    } else if (calc.loadState === 'normal') {
                        ctx.log('UPS 负载恢复至 ' + pctText + '%，回到正常区间。', { code: 'UPS-OVL', level: 'ok' });
                    }
                }
                if (!silent && track.busOk != null && track.busOk !== calc.busOk) {
                    if (calc.busOk) {
                        ctx.log('电池组标称电压 ' + fixed(calc.pack.vNominalPack, 1) + ' V 匹配 48V 母线（46–56 V）。', { code: 'UPS-BUS', level: 'ok' });
                    } else {
                        ctx.log('电池组标称电压 ' + fixed(calc.pack.vNominalPack, 1) + ' V 与 48V 母线不匹配（允许 46–56 V），请调整串联数或化学体系。', { code: 'UPS-BUS', level: 'warn' });
                    }
                }
                track.loadState = calc.loadState;
                track.busOk = calc.busOk;
            }

            function updateRuntimeDerived(opts) {
                if (!alive || state.view !== 'runtime' || !refs.runtime) return;
                const calc = computeRuntime();
                const R = refs.runtime;
                const silent = Boolean(opts && opts.silent);

                // Sync device rows (also covers programmatic state).
                R.deviceRows.forEach((rowRef, index) => {
                    const on = Boolean(state.runtime.devices[index]);
                    rowRef.row.dataset.off = on ? 'false' : 'true';
                    rowRef.stateNode.textContent = on ? '在线' : '已关闭';
                    if (rowRef.toggle.input.checked !== on) rowRef.toggle.input.checked = on;
                });

                // Load readouts.
                R.loadPctNode.textContent = fixed(calc.loadPct, 1) + ' %';
                R.loadPctNode.dataset.tone = calc.idle ? 'default' : calc.loadTone;
                R.loadSubNode.textContent = '有功 ' + fixed(calc.loadW, 0) + ' W · 视在 ' + fixed(calc.loadVA, 0)
                    + ' VA · 额定 ' + fixed(calc.ratedW, 0) + ' W · ' + calc.onCount + '/5 台在线';
                R.loadFill.style.width = Math.min(100, calc.loadPct).toFixed(1) + '%';
                R.loadFill.dataset.tone = calc.loadTone;
                R.loadProgress.setAttribute('aria-valuenow', String(Math.round(Math.min(100, calc.loadPct))));
                R.roW.val.textContent = fixed(calc.loadW, 0) + ' W';
                R.roVA.val.textContent = fixed(calc.loadVA, 0) + ' VA';
                R.roRated.val.textContent = fixed(calc.ratedW, 0) + ' W';

                // Load alerts.
                H.clear(R.loadAlerts);
                if (calc.idle) {
                    R.loadAlerts.appendChild(H.callout('info', '当前无负载：UPS 处于待机状态，不执行放电仿真。'));
                } else if (calc.loadState === 'bypass-now') {
                    R.loadAlerts.appendChild(H.callout('danger', '严重过载：负载率 ' + fixed(calc.loadPct, 1) + '%（>125%），UPS 立即转静态旁路；负载由市电直供但失去后备保护，请立即扩容或降载。'));
                } else if (calc.loadState === 'overload') {
                    R.loadAlerts.appendChild(H.callout('danger', '过载：负载率 ' + fixed(calc.loadPct, 1) + '%（100–125%），典型约 10 min 后转静态旁路；请更换更大容量 UPS 或降载。'));
                } else if (calc.loadState === 'high') {
                    R.loadAlerts.appendChild(H.callout('warn', '负载偏高：负载率 ' + fixed(calc.loadPct, 1) + '%（>80%），建议控制在 80% 以内以保留扩容与电池老化余量。'));
                } else {
                    R.loadAlerts.appendChild(H.callout('ok', '负载率 ' + fixed(calc.loadPct, 1) + '% ≤ 80%，运行余量正常。'));
                }

                // Battery pack readouts and compatibility.
                R.packFormula.textContent = calc.series + 'S × ' + calc.parallel + 'P · 单只 '
                    + fixed(calc.blockV, 1) + ' V / ' + calc.blockAh + ' Ah → '
                    + fixed(calc.pack.vNominalPack, 1) + ' V / ' + calc.pack.ahPack
                    + ' Ah（共 ' + calc.pack.blocks + ' 只）';
                H.clear(R.packCompatHost);
                R.packCompatHost.appendChild(H.pill(
                    calc.busOk ? '48V 母线匹配（46–56 V）' : '与 48V 母线不匹配',
                    calc.busOk ? 'ok' : 'danger',
                    calc.busOk ? 'fa-solid fa-circle-check' : 'fa-solid fa-triangle-exclamation'
                ));
                R.roPackV.val.textContent = fixed(calc.pack.vNominalPack, 1) + ' V';
                R.roPackAh.val.textContent = calc.pack.ahPack + ' Ah';
                R.roPackCount.val.textContent = calc.series + 'S × ' + calc.parallel + 'P';

                // Big runtime.
                const big = runtimeBigInfo(calc);
                R.bigValue.textContent = big.value;
                R.bigUnit.textContent = big.unit;
                R.bigSub.textContent = big.sub;
                R.bigBox.dataset.tone = big.tone;
                H.clear(R.runtimePillHost);
                R.runtimePillHost.appendChild(H.pill(big.pillText, big.pillTone, big.pillIcon));

                // Runtime readouts and key values.
                R.roEnergy.val.textContent = (calc.usableWh / 1000).toFixed(2) + ' kWh';
                R.roCurrent.val.textContent = calc.idle ? '0.0 A' : (calc.first ? fixed(calc.first.current, 1) + ' A' : '—');
                R.roStartV.val.textContent = calc.first ? fixed(calc.first.v, 1) + ' V' : '—';
                R.roEffCap.val.textContent = fixed(calc.capacityRefAh, 1) + ' Ah';

                R.kvPack.val.textContent = calc.series + 'S' + calc.parallel + 'P · ' + fixed(calc.pack.vNominalPack, 1)
                    + ' V / ' + calc.pack.ahPack + ' Ah';
                R.kvChem.val.textContent = calc.chem.label + '（k=' + fixed(calc.peukertK, 2) + '，DoD=' + Math.round(calc.dod * 100) + '%）';
                R.kvTemp.val.textContent = Math.round(state.runtime.temp) + ' °C · 容量修正 ' + fixed(calc.tempDerate * 100, 1) + '%';
                R.kvAge.val.textContent = 'SOH ' + Math.round(state.runtime.age) + '% · 有效容量 ' + fixed(calc.capacityRefAh, 1) + ' Ah';
                R.kvEff.val.textContent = '逆变 ' + Math.round(INV_EFF * 100) + '% · 恒功率放电 · 内阻/温度/老化模型';

                // Runtime alerts.
                H.clear(R.runtimeAlerts);
                if (!calc.busOk) {
                    R.runtimeAlerts.appendChild(H.callout('warn', '电池组标称电压 ' + fixed(calc.pack.vNominalPack, 1)
                        + ' V 与 48V 母线不匹配（适配 46–56 V）：请调整串联数量或化学体系（AGM 4S=48 V，LiFePO4 4S=51.2 V）。'));
                }
                if (calc.simError) {
                    R.runtimeAlerts.appendChild(H.callout('danger', '放电仿真失败：' + calc.simError));
                } else if (calc.idle) {
                    R.runtimeAlerts.appendChild(H.callout('info', '待机模式：投入至少 1 台关键负载后开始放电仿真。'));
                } else if (calc.runtimeOk) {
                    const disp = runtimeDisplay(calc.runtimeS);
                    R.runtimeAlerts.appendChild(H.callout('ok', '预估续航 ' + disp.value + ' ' + disp.unit + '，满足 ≥ 45 分钟后备要求。'));
                } else {
                    const disp = runtimeDisplay(calc.runtimeS);
                    R.runtimeAlerts.appendChild(H.callout('warn', '预估续航 ' + disp.value + ' ' + disp.unit
                        + '，低于 45 分钟要求：可增加串并联数量、提高单只容量或改用 LiFePO4 化学体系。'));
                }

                // Discharge curve.
                H.clear(R.curveHost);
                R.curveHost.appendChild(buildCurveSvg(calc));
                if (calc.sim && calc.first && calc.last) {
                    R.curveFoot.first.textContent = fixed(calc.first.v, 1) + ' V';
                    R.curveFoot.end.textContent = fixed(calc.last.v, 1) + ' V';
                    R.curveFoot.cutoff.textContent = fixed(calc.sim.cutoffV, 1) + ' V（0.875 × 标称）';
                    R.curveFoot.duration.textContent = H.fmtDuration(calc.runtimeS);
                    R.curveFoot.samples.textContent = calc.sim.samples.length + ' 点';
                } else {
                    R.curveFoot.first.textContent = '—';
                    R.curveFoot.end.textContent = '—';
                    R.curveFoot.cutoff.textContent = fixed(calc.pack.vNominalPack * 0.875, 1) + ' V';
                    R.curveFoot.duration.textContent = calc.idle ? '待机' : (calc.simError ? '—' : '待机');
                    R.curveFoot.samples.textContent = '0 点';
                }

                logRuntimeTransitions(calc, silent);
                updateRuntimeInstruments(calc);
                updateRuntimeStatusAndBadges(calc);
                updateMission(calc);
            }

            // ---------------- Swap state and actions ----------------

            function violate(text, stepIndex) {
                const sw = state.swap;
                sw.violated = true;
                sw.mode = 'fault';
                sw.violationText = text;
                sw.violationStep = typeof stepIndex === 'number' ? stepIndex : -1;
                ctx.log('安全违规：' + text + '。演练中止，进入故障状态。', { code: 'UPS-VIOLATION', level: 'danger' });
                ctx.toast('安全违规：' + text, 'danger');
                updateSwapDerived();
            }

            function blockIfStopped() {
                const sw = state.swap;
                if (sw.violated) {
                    ctx.toast('已发生安全违规，流程已中止：请重置任务后重新演练。', 'danger');
                    return true;
                }
                if (isSwapComplete(sw)) {
                    ctx.toast('换电流程已完成；如需重新演练请重置任务。', 'info');
                    return true;
                }
                return false;
            }

            function actionBypass() {
                const sw = state.swap;
                if (blockIfStopped()) return;
                if (sw.mode === 'bypass' && sw.manualBypass) {
                    ctx.toast('已处于维修旁路，无需重复切换。', 'warn');
                    return;
                }
                if (sw.mode !== 'online') {
                    violate('非在线双变换状态下切换维修旁路：UPS 状态不明', 0);
                    return;
                }
                sw.manualBypass = true;
                sw.mode = 'bypass';
                sw.flags.bypass = true;
                ctx.log('已切换至维修旁路（手动旁路闭合）：负载由市电经维修旁路直供，UPS 逆变器待机。', { code: 'UPS-BYPASS', level: 'ok' });
                ctx.toast('已切换至维修旁路：负载持续供电', 'ok');
                updateSwapDerived();
            }

            function actionOpenBreaker() {
                const sw = state.swap;
                if (blockIfStopped()) return;
                if (!sw.batteryBreakerClosed && sw.flags.breakerOpen) {
                    ctx.toast('电池断路器已断开；请等待放电并验电。', 'warn');
                    return;
                }
                if (!sw.manualBypass || sw.mode !== 'bypass') {
                    violate('带载断开电池断路器：直流电弧风险', 1);
                    return;
                }
                if (!sw.batteryBreakerClosed) {
                    ctx.toast('电池断路器已处于断开状态。', 'warn');
                    return;
                }
                sw.batteryBreakerClosed = false;
                sw.flags.breakerOpen = true;
                sw.dcBusVerified = false;
                ctx.log('已断开电池断路器 Q1：电池组与 DC 母线隔离；母线电容仍存残留电荷，须等待放电并验电。', { code: 'UPS-BATT-OPEN', level: 'warn' });
                ctx.toast('电池断路器已断开：DC 母线仍带电，须放电验电', 'warn');
                updateSwapDerived();
            }

            function actionVerify() {
                const sw = state.swap;
                if (blockIfStopped()) return;
                if (sw.batteryBreakerClosed) {
                    violate('未断开电池断路器即打开电池仓/验电：带电作业风险', 2);
                    return;
                }
                if (sw.dcBusVerified) {
                    ctx.toast('已完成放电并验电：DC 母线 < 50V。', 'ok');
                    return;
                }
                sw.dcBusVerified = true;
                sw.flags.verified = true;
                ctx.log('仿真加速：等待 5 分钟后验电，DC 母线 < 50V', { code: 'UPS-DC-VERIFY', level: 'ok' });
                ctx.toast('验电完成：DC 母线 < 50V，可进行拆装', 'ok');
                updateSwapDerived();
            }

            function setPolarity(value) {
                const sw = state.swap;
                if (blockIfStopped()) return;
                if (sw.packReplaced) {
                    ctx.toast('新电池组已安装；如需更改极性请重置任务。', 'warn');
                    return;
                }
                sw.polarity = value === 'reverse' ? 'reverse' : 'correct';
                ctx.log('待安装电池组极性选择：' + (sw.polarity === 'reverse' ? '反接（错误）' : '正确'), {
                    code: 'UPS-POL',
                    level: sw.polarity === 'reverse' ? 'warn' : 'info'
                });
                updateSwapDerived();
            }

            function actionInstall() {
                const sw = state.swap;
                if (blockIfStopped()) return;
                if (sw.packReplaced) {
                    ctx.toast('新电池组已安装；请闭合电池断路器。', 'info');
                    return;
                }
                if (sw.batteryBreakerClosed) {
                    violate('未断开电池断路器即安装电池组：带电作业与直流短路风险', 3);
                    return;
                }
                if (!sw.dcBusVerified) {
                    violate('未验电即安装电池组：DC 母线残留电压可能引发电弧/短路', 3);
                    return;
                }
                if (sw.polarity !== 'correct') {
                    violate('电池组极性反接：保险丝熔断/设备损坏', 3);
                    return;
                }
                sw.packReplaced = true;
                sw.flags.installed = true;
                ctx.log('已以正确极性安装同规格新电池组；旧电池组已移出，DC 母线仍为 < 50V 状态。', { code: 'UPS-PACK', level: 'ok' });
                ctx.toast('新电池组已按正确极性安装', 'ok');
                updateSwapDerived();
            }

            function actionCloseBreaker() {
                const sw = state.swap;
                if (blockIfStopped()) return;
                if (sw.flags.breakerClosed) {
                    ctx.toast('电池断路器已闭合；请退出维修旁路，恢复在线双变换。', 'info');
                    return;
                }
                if (!sw.packReplaced) {
                    violate('未安装新电池组即闭合电池断路器：电池组缺失/直流拉弧风险', 4);
                    return;
                }
                if (sw.batteryBreakerClosed) {
                    violate('电池断路器已处于闭合状态，流程顺序错误', 4);
                    return;
                }
                if (sw.polarity !== 'correct') {
                    violate('电池组极性反接状态下闭合断路器：短路/设备损坏', 4);
                    return;
                }
                sw.batteryBreakerClosed = true;
                sw.flags.breakerClosed = true;
                ctx.log('已闭合电池断路器 Q1：DC 母线恢复 54V 浮充，新电池组接入正常。', { code: 'UPS-BATT-CLOSE', level: 'ok' });
                ctx.toast('电池断路器已闭合', 'ok');
                updateSwapDerived();
            }

            function actionExitBypass() {
                const sw = state.swap;
                if (blockIfStopped()) return;
                if (sw.flags.online && sw.mode === 'online' && !sw.manualBypass) {
                    ctx.toast('已退出维修旁路并恢复在线双变换；请执行电池自检。', 'info');
                    return;
                }
                if (!sw.batteryBreakerClosed) {
                    violate('电池断路器未闭合即退出维修旁路：UPS 失去电池支撑/切换风险', 5);
                    return;
                }
                if (!sw.packReplaced) {
                    violate('新电池组未安装即退出维修旁路：禁止带缺失电池恢复在线', 5);
                    return;
                }
                if (!sw.manualBypass || sw.mode !== 'bypass') {
                    violate('当前不在维修旁路状态，无法执行退出维修旁路操作', 5);
                    return;
                }
                sw.manualBypass = false;
                sw.mode = 'online';
                sw.flags.online = true;
                ctx.log('已退出维修旁路（手动旁路断开），恢复在线双变换供电；1780W 负载无间断。', { code: 'UPS-ONLINE', level: 'ok' });
                ctx.toast('已恢复在线双变换供电', 'ok');
                updateSwapDerived();
            }

            function actionSelfTest() {
                const sw = state.swap;
                if (blockIfStopped()) return;
                if (sw.flags.selfTest) {
                    ctx.toast('电池自检已完成。', 'info');
                    return;
                }
                if (sw.mode !== 'online' || sw.manualBypass) {
                    violate('维修旁路或非在线状态下执行电池自检：逆变器未带载，无法确认电池带载能力', 6);
                    return;
                }
                if (!sw.batteryBreakerClosed) {
                    violate('电池断路器断开状态下执行自检：电池组未接入', 6);
                    return;
                }
                if (!sw.packReplaced || !sw.flags.online) {
                    violate('未完成换电流程即执行带载自检：不能确认电池组已正确接入', 6);
                    return;
                }
                sw.selfTestPassed = true;
                sw.flags.selfTest = true;
                ctx.log('电池自检通过：带载 1780W 模拟切换至电池，端电压与内阻响应正常，无告警。', { code: 'UPS-TEST', level: 'ok' });
                ctx.toast('电池自检通过：带载确认正常', 'ok');
                updateSwapDerived();
            }

            // ---------------- Swap rendering ----------------

            function buildPolarityControl() {
                const options = [
                    { value: 'correct', label: '正确极性' },
                    { value: 'reverse', label: '反接（错误）' }
                ];
                const buttons = options.map((option) => h('button', {
                    type: 'button',
                    class: 'elv-seg-btn',
                    'data-active': state.swap.polarity === option.value ? 'true' : 'false',
                    'aria-pressed': state.swap.polarity === option.value ? 'true' : 'false',
                    onclick: () => setPolarity(option.value)
                }, option.label));
                const el = h('div', { class: 'elv-ups-polarity' },
                    h('span', { class: 'elv-ups-polarity-label' }, '新电池组极性'),
                    h('div', { class: 'elv-seg', role: 'group', 'aria-label': '新电池组极性选择' }, buttons)
                );
                return {
                    el: el,
                    set: function (value) {
                        buttons.forEach((button, index) => {
                            const active = options[index].value === value;
                            button.setAttribute('data-active', active ? 'true' : 'false');
                            button.setAttribute('aria-pressed', active ? 'true' : 'false');
                        });
                    },
                    setDisabled: function (flag) {
                        buttons.forEach((button) => { button.disabled = Boolean(flag); });
                    }
                };
            }

            function renderSwapView() {
                const wrap = h('div', { class: 'elv-ups-view elv-ups-swap' });
                root.appendChild(wrap);

                const modePillHost = h('span', { class: 'elv-ups-pill-host' });
                const diagramHost = h('div', { class: 'elv-ups-diagram-wrap' });
                const footMode = h('strong');
                const footDc = h('strong');
                const footBreaker = h('strong');
                const footLoad = h('strong');

                const scope = h('div', { class: 'elv-scope elv-ups-scope' },
                    h('div', { class: 'elv-scope-head' },
                        h('span', { class: 'elv-scope-title' }, icon('fa-solid fa-diagram-project'), '一次接线与能量流'),
                        h('span', { class: 'elv-ups-scope-tools' },
                            modePillHost,
                            h('span', { class: 'elv-ups-legend' },
                                h('span', { class: 'elv-scope-legend' }, h('span', { class: 'elv-scope-swatch elv-ups-swatch-live' }), '正常供电'),
                                h('span', { class: 'elv-scope-legend' }, h('span', { class: 'elv-scope-swatch elv-ups-swatch-bypass' }), '维修旁路'),
                                h('span', { class: 'elv-scope-legend' }, h('span', { class: 'elv-scope-swatch elv-ups-swatch-float' }), '浮充/电池'),
                                h('span', { class: 'elv-scope-legend' }, h('span', { class: 'elv-scope-swatch elv-ups-swatch-idle' }), '断开/待机')
                            )
                        )
                    ),
                    diagramHost,
                    h('div', { class: 'elv-scope-foot elv-ups-scope-foot' },
                        h('span', {}, '运行模式 ', footMode),
                        h('span', {}, 'DC 母线 ', footDc),
                        h('span', {}, '电池断路器 ', footBreaker),
                        h('span', {}, '负载 ', footLoad)
                    )
                );
                wrap.appendChild(scope);

                wrap.appendChild(h('div', { class: 'elv-ups-loto' }, H.callout(
                    'warn',
                    'LOTO / PPE：切换维修旁路并确认负载由市电直供；断开电池断路器后上锁挂牌“禁止合闸”；等待 5–10 分钟并验电确认 DC 母线 < 50 V；佩戴绝缘手套与护目镜，使用绝缘工具。直流电弧没有工频过零点，严禁带载分断；电池极性反接会熔断保险丝或损坏设备。',
                    'fa-solid fa-shield-halved'
                )));

                const actionDefs = [
                    {
                        title: '切换至维修旁路',
                        desc: '闭合手动维修旁路，让负载由市电直供；确认输出不断电后再操作 UPS 内部回路。',
                        buttonText: '切换至维修旁路',
                        icon: 'fa-solid fa-route',
                        primary: true,
                        fn: actionBypass
                    },
                    {
                        title: '断开电池断路器',
                        desc: '在维修旁路已闭合的前提下断开 Q1；严禁带载分断，直流电弧没有过零点。',
                        buttonText: '断开电池断路器',
                        icon: 'fa-solid fa-power-off',
                        fn: actionOpenBreaker
                    },
                    {
                        title: '等待放电并验电（DC 母线 < 50V）',
                        desc: '仿真加速等待 5 分钟，让 DC 母线电容放电；实测 < 50 V 后才允许进入电池仓。',
                        buttonText: '等待放电并验电（< 50V）',
                        icon: 'fa-solid fa-gauge-high',
                        fn: actionVerify
                    },
                    {
                        title: '安装新电池组',
                        desc: '核对新电池组电压、容量与极性，同规格整组更换；使用绝缘工具，防止工具跨接正负极。',
                        buttonText: '安装新电池组',
                        icon: 'fa-solid fa-battery-full',
                        polarity: true,
                        fn: actionInstall
                    },
                    {
                        title: '闭合电池断路器',
                        desc: '确认新电池组已按正确极性就位后闭合 Q1，DC 母线恢复 54 V 浮充。',
                        buttonText: '闭合电池断路器',
                        icon: 'fa-solid fa-plug',
                        fn: actionCloseBreaker
                    },
                    {
                        title: '退出维修旁路，恢复在线双变换',
                        desc: '电池断路器已闭合后断开手动旁路，负载切回逆变器在线供电，实现 0 ms 无间断。',
                        buttonText: '退出维修旁路并恢复在线',
                        icon: 'fa-solid fa-rotate',
                        fn: actionExitBypass
                    },
                    {
                        title: '执行电池自检 / 带载确认',
                        desc: '在线双变换状态下模拟切换至电池带载 1780 W，确认新电池组接入与电压响应正常。',
                        buttonText: '执行电池自检',
                        icon: 'fa-solid fa-clipboard-check',
                        fn: actionSelfTest
                    }
                ];

                const actList = h('ol', { class: 'elv-ups-act-list' });
                const actionRefs = actionDefs.map((def, index) => {
                    const stateNode = h('span', { class: 'elv-ups-act-state' }, '待执行');
                    let polarityCtrl = null;
                    const ctlChildren = [];
                    if (def.polarity) {
                        polarityCtrl = buildPolarityControl();
                        ctlChildren.push(polarityCtrl.el);
                    }
                    const button = h('button', {
                        type: 'button',
                        class: 'elv-btn elv-btn-sm' + (def.primary ? ' elv-btn-primary' : ''),
                        onclick: def.fn
                    }, icon(def.icon), def.buttonText);
                    ctlChildren.push(button);
                    const row = h('li', {
                        class: 'elv-ups-act',
                        'data-tone': 'pending',
                        'data-done': 'false'
                    },
                        h('div', { class: 'elv-ups-act-main' },
                            h('div', { class: 'elv-ups-act-head' },
                                h('span', { class: 'elv-ups-act-num' }, '0' + (index + 1)),
                                h('strong', { class: 'elv-ups-act-title' }, def.title),
                                stateNode
                            ),
                            h('div', { class: 'elv-ups-act-desc' }, def.desc)
                        ),
                        h('div', { class: 'elv-ups-act-ctl' }, ctlChildren)
                    );
                    actList.appendChild(row);
                    return { row: row, stateNode: stateNode, button: button, polarity: polarityCtrl };
                });

                const summaryHost = h('div', { class: 'elv-ups-swap-summary' });
                const progressHost = h('span', { class: 'elv-ups-pill-host' });
                const resetBtn = h('button', {
                    type: 'button',
                    class: 'elv-btn elv-btn-ghost elv-btn-sm',
                    onclick: () => resetCurrentMission()
                }, icon('fa-solid fa-rotate-left'), '重置演练');

                const actionsCard = h('div', { class: 'elv-card elv-ups-actions' },
                    h('div', { class: 'elv-card-title' },
                        h('span', {}, '旁路换电操作台'),
                        h('span', { class: 'elv-ups-actions-tools' }, progressHost, resetBtn)
                    ),
                    summaryHost,
                    actList
                );
                wrap.appendChild(actionsCard);

                refs.swap = {
                    modePillHost: modePillHost,
                    diagramHost: diagramHost,
                    footMode: footMode,
                    footDc: footDc,
                    footBreaker: footBreaker,
                    footLoad: footLoad,
                    summaryHost: summaryHost,
                    progressHost: progressHost,
                    actionRefs: actionRefs
                };
            }

            function updateSwapInstruments(sw, info, dc) {
                const modeSub = sw.mode === 'online'
                    ? '整流 → 逆变 → 负载 · 0 ms 切换'
                    : sw.mode === 'bypass'
                        ? '市电经维修旁路直供'
                        : sw.mode === 'fault'
                            ? '故障保护动作 · 须重置'
                            : '电池经逆变带载';
                const modeTone = sw.mode === 'fault' ? 'danger' : sw.mode === 'bypass' ? 'warn' : sw.mode === 'battery' ? 'warn' : 'ok';
                let dcTone = 'accent';
                if (sw.mode === 'fault') dcTone = 'danger';
                else if (!sw.batteryBreakerClosed) dcTone = sw.dcBusVerified ? 'ok' : 'danger';
                const breakerTone = sw.mode === 'fault' ? 'danger' : (sw.batteryBreakerClosed ? 'accent' : (sw.dcBusVerified ? 'ok' : 'warn'));
                const breakerText = sw.mode === 'fault' ? '故障' : (sw.batteryBreakerClosed ? '闭合' : '断开');
                const breakerSub = sw.mode === 'fault'
                    ? 'Q1 · 保护动作'
                    : sw.batteryBreakerClosed
                        ? 'Q1 · 电池组接入 DC 母线'
                        : (sw.dcBusVerified ? 'Q1 · 已隔离并验电' : 'Q1 · 已隔离，待验电');
                ctx.setInstruments(H.meters([
                    {
                        label: '运行模式', value: info.label,
                        icon: 'fa-solid fa-arrows-split-up-and-left', tone: modeTone, sub: modeSub
                    },
                    {
                        label: 'DC 母线电压', value: fixed(dc.v, 1), unit: 'V',
                        icon: 'fa-solid fa-bolt', tone: dcTone, sub: dc.sub
                    },
                    {
                        label: '电池断路器', value: breakerText,
                        icon: 'fa-solid fa-power-off', tone: breakerTone, sub: breakerSub
                    },
                    {
                        label: '负载', value: fixed(SWAP_LOAD_W, 0), unit: 'W',
                        icon: 'fa-solid fa-plug', tone: 'accent', sub: '关键负载 · 全程不中断'
                    }
                ]));
            }

            function updateSwapStatusAndBadges(sw, info, dc, allDone) {
                const doneCount = SWAP_STEP_KEYS.filter((key) => sw.flags[key]).length;
                let dcBadge;
                if (sw.mode === 'fault') dcBadge = { text: 'DC 母线 故障', tone: 'danger' };
                else if (sw.batteryBreakerClosed) dcBadge = { text: 'DC 母线 ' + dc.text + ' 浮充', tone: 'accent' };
                else if (sw.dcBusVerified) dcBadge = { text: 'DC 母线 ' + dc.text + ' 已验电', tone: 'ok' };
                else dcBadge = { text: 'DC 母线 ' + dc.text + ' 未验电', tone: 'danger' };
                let breakerBadge;
                if (sw.mode === 'fault') breakerBadge = { text: '电池断路器 故障', tone: 'danger' };
                else if (sw.batteryBreakerClosed) breakerBadge = { text: '电池断路器 闭合', tone: 'accent' };
                else if (sw.dcBusVerified) breakerBadge = { text: '电池断路器 断开 · 已验电', tone: 'ok' };
                else breakerBadge = { text: '电池断路器 断开', tone: 'warn' };

                ctx.setBadges([
                    { text: info.label, tone: info.tone, icon: info.icon },
                    dcBadge,
                    breakerBadge,
                    { text: '换电 ' + doneCount + '/7', tone: allDone ? 'ok' : 'default', icon: 'fa-solid fa-list-check' }
                ]);

                if (sw.violated) ctx.setStatus({ text: '安全违规 · 流程中止', tone: 'danger' });
                else if (allDone) ctx.setStatus({ text: '换电完成 · 自检通过', tone: 'safe' });
                else if (sw.mode === 'bypass') ctx.setStatus({
                    text: !sw.batteryBreakerClosed && sw.dcBusVerified ? '维修旁路 · 已验电可作业' : '维修旁路运行中',
                    tone: 'warn'
                });
                else if (sw.mode === 'fault') ctx.setStatus({ text: '故障跳闸', tone: 'danger' });
                else if (sw.mode === 'battery') ctx.setStatus({ text: '电池逆变供电', tone: 'live' });
                else ctx.setStatus({ text: '在线双变换运行', tone: 'safe' });
            }

            function updateSwapDerived() {
                if (!alive || state.view !== 'swap' || !refs.swap) return;
                const sw = state.swap;
                const R = refs.swap;
                const info = modeInfo(sw.mode);
                const dc = swapDcReading(sw);
                const allDone = isSwapComplete(sw);
                const disabled = sw.violated || allDone;
                const firstUndone = swapFirstUndone(sw);

                H.clear(R.modePillHost);
                R.modePillHost.appendChild(H.pill(info.label, info.tone, info.icon));

                H.clear(R.diagramHost);
                R.diagramHost.appendChild(buildSwapDiagram(sw, dc));

                R.footMode.textContent = info.label + (sw.mode === 'bypass' ? '（手动旁路闭合）' : '');
                R.footDc.textContent = dc.text + '（' + dc.stateLabel + '）';
                R.footBreaker.textContent = sw.mode === 'fault' ? '故障跳闸' : (sw.batteryBreakerClosed ? '闭合' : '断开');
                R.footLoad.textContent = fixed(SWAP_LOAD_W, 0) + ' W · 不中断供电';

                R.actionRefs.forEach((ref, index) => {
                    const stepDone = swapStepDone(sw, index);
                    const failedHere = sw.violated && sw.violationStep === index && !stepDone;
                    const isNext = !sw.violated && !allDone && !stepDone && index === firstUndone;
                    ref.row.dataset.done = stepDone ? 'true' : 'false';
                    ref.row.dataset.tone = failedHere ? 'danger' : (stepDone ? 'ok' : (isNext ? 'active' : 'pending'));
                    ref.stateNode.textContent = failedHere ? '违规中止' : (stepDone ? '已完成' : (isNext ? '下一步' : '待执行'));
                    ref.button.disabled = disabled;
                    if (ref.polarity) {
                        ref.polarity.set(sw.polarity);
                        ref.polarity.setDisabled(disabled);
                    }
                });

                const doneCount = SWAP_STEP_KEYS.filter((key) => sw.flags[key]).length;
                H.clear(R.progressHost);
                R.progressHost.appendChild(H.pill(
                    '完成 ' + doneCount + '/7 步',
                    sw.violated ? 'danger' : (doneCount === 7 ? 'ok' : 'accent'),
                    'fa-solid fa-list-check'
                ));

                H.clear(R.summaryHost);
                if (sw.violated) {
                    R.summaryHost.appendChild(H.callout('danger', '安全违规中止：' + sw.violationText
                        + '。已进入故障状态，请点击“重置演练”或任务面板重置后重新操作。', 'fa-solid fa-triangle-exclamation'));
                } else if (allDone) {
                    R.summaryHost.appendChild(H.callout('ok', '换电流程完成：新电池组已接入并经带载自检，在线双变换恢复。', 'fa-solid fa-circle-check'));
                } else {
                    R.summaryHost.appendChild(H.callout('info', '严格按 1→7 顺序操作：先切维修旁路，再断电池断路器、验电、正确极性更换；任何跳步、带载分断或反接都会立即判定安全违规。', 'fa-solid fa-list-ol'));
                }

                updateSwapInstruments(sw, info, dc);
                updateSwapStatusAndBadges(sw, info, dc, allDone);
                updateMission();
            }

            // ---------------- Missions ----------------

            function buildRuntimeMission(calc) {
                const c = calc || computeRuntime();
                const allOn = c.onCount === DEVICES.length;
                const step1Done = allOn && c.loadPct <= 80;
                const step2Done = c.busOk;
                const step3Done = !c.idle && c.runtimeS != null && c.runtimeS >= TARGET_RUNTIME_S;

                const steps = [
                    {
                        label: '5 台关键设备全部在线，且 UPS 负载率 ≤ 80%',
                        done: step1Done,
                        active: !step1Done,
                        detail: c.onCount + '/5 台在线 · 负载率 ' + fixed(c.loadPct, 1) + '%（额定 '
                            + fixed(c.ratedW, 0) + ' W）'
                    },
                    {
                        label: '电池组标称电压匹配 48V 母线（46–56 V）',
                        done: step2Done,
                        active: step1Done && !step2Done,
                        detail: fixed(c.pack.vNominalPack, 1) + ' V（' + c.series + 'S × ' + fixed(c.blockV, 1)
                            + ' V）' + (step2Done ? ' · 匹配' : ' · 与 48V 母线不匹配')
                    },
                    {
                        label: '预估续航 ≥ 45 分钟',
                        done: step3Done,
                        active: step1Done && step2Done && !step3Done,
                        detail: c.idle
                            ? '待机：负载为 0 W，未执行仿真'
                            : (c.runtimeS != null
                                ? H.fmtDuration(c.runtimeS) + ' · 目标 ≥ 45 min'
                                : '放电仿真异常')
                    }
                ];
                const passed = steps.every((step) => step.done);
                let summary;
                if (passed) {
                    summary = '电池组配置满足 48V 母线、负载率与 45 分钟续航要求，可作为 ' + fixed(c.loadW, 0) + ' W 关键负载的后备电源方案。';
                } else {
                    const fails = [];
                    if (!step1Done) {
                        fails.push(!allOn
                            ? '关键设备未全部在线（' + c.onCount + '/5）'
                            : 'UPS 负载率 ' + fixed(c.loadPct, 1) + '% 超过 80%');
                    }
                    if (!step2Done) fails.push('电池组 ' + fixed(c.pack.vNominalPack, 1) + ' V 不匹配 48V 母线');
                    if (!step3Done) {
                        fails.push(c.idle
                            ? '无负载无法评估续航'
                            : '预估续航 ' + (c.runtimeS != null ? H.fmtDuration(c.runtimeS) : '—') + ' 低于 45 分钟');
                    }
                    summary = '尚未达标：' + fails.join('；') + '。';
                }

                return {
                    code: 'UPS-01',
                    title: '电池组配置与续航达标',
                    objective: '为 1780 W 关键负载配置 48V 等级电池组，使 UPS 负载率 ≤ 80%、续航 ≥ 45 分钟，且 5 台核心设备全部在线。',
                    steps: steps,
                    hints: [
                        '5 台关键设备总功率 1780 W；3 kVA UPS 负载率约 65.9%，换成 2 kVA 会升到约 98.9% 从而超过 80% 上限。',
                        '48V 母线适配 46–56 V：AGM 4 串 = 48 V，LiFePO4 4 串 = 51.2 V；2 串 24 V、5 串 60 V 等均不匹配。',
                        'AGM 4S2P 50Ah 与 AGM 4S1P 100Ah 等效为 48 V / 100 Ah；在 SOH 80%、30°C 下续航约 45.2 分钟，刚刚达标。',
                        '也可改用 LiFePO4（DoD 80%、Peukert 1.05）并提高容量/并联数；注意 4S1P 50Ah 在 SOH 80% 下约 43 分钟，需增加容量或健康度。'
                    ],
                    status: passed ? 'passed' : 'active',
                    score: passed ? 100 : null,
                    summary: summary
                };
            }

            function buildSwapMission() {
                const sw = state.swap;
                const stepDefs = [
                    { key: 'bypass', label: '切换至维修旁路', doneText: '负载已由维修旁路直供', pendingText: '先闭合手动维修旁路，避免负载掉电' },
                    { key: 'breakerOpen', label: '断开电池断路器', doneText: '电池组已与 DC 母线隔离', pendingText: '必须在维修旁路状态下断开，防止直流电弧' },
                    { key: 'verified', label: '等待放电并验电（DC 母线 < 50V）', doneText: 'DC 母线 < 50 V，已验电', pendingText: '等待 5–10 分钟并实测 DC 母线电压' },
                    { key: 'installed', label: '以正确极性安装新电池组', doneText: '同规格新电池组已按正确极性就位', pendingText: '核对电压、容量与极性，使用绝缘工具' },
                    { key: 'breakerClosed', label: '闭合电池断路器', doneText: '电池断路器已闭合，DC 母线恢复浮充', pendingText: '确认新电池组就位后再合闸' },
                    { key: 'online', label: '退出维修旁路，恢复在线双变换', doneText: '已退出维修旁路并恢复在线双变换', pendingText: '确认电池断路器闭合后断开手动旁路' },
                    { key: 'selfTest', label: '执行电池自检 / 带载确认', doneText: '带载自检通过，换电流程完成', pendingText: '恢复在线后执行电池带载自检' }
                ];
                const firstUndone = swapFirstUndone(sw);
                const allDone = firstUndone < 0;
                const steps = stepDefs.map((def, index) => {
                    const done = Boolean(sw.flags[def.key]);
                    let stateName = done ? 'done' : (index === firstUndone ? 'active' : 'pending');
                    let detail = done ? def.doneText : def.pendingText;
                    if (sw.violated && sw.violationStep === index && !done) {
                        stateName = 'failed';
                        detail = sw.violationText;
                    }
                    return {
                        label: def.label,
                        done: done,
                        active: stateName === 'active',
                        state: stateName,
                        detail: detail
                    };
                });

                const passed = !sw.violated && allDone;
                const failed = sw.violated;
                let summary;
                if (failed) {
                    summary = '安全违规：' + sw.violationText + '。演练已中止并置为故障状态，请重置任务后按 1→7 顺序重新操作。';
                } else if (passed) {
                    summary = '已按规程完成维修旁路切换、电池隔离、放电验电、正确极性更换、复电与带载自检，1780 W 负载全程未中断。';
                } else {
                    summary = '按 1→7 顺序执行操作；任何跳步、带载分断或反接都会触发安全违规并中止演练。';
                }

                return {
                    code: 'UPS-02',
                    title: '旁路安全换电演练',
                    objective: '在不中断 1780 W 负载的前提下，严格按“切维修旁路 → 断电池断路器 → 放电验电 → 正确极性更换 → 合闸 → 退出旁路 → 带载自检”的顺序完成 UPS 电池组更换。',
                    steps: steps,
                    hints: [
                        '第一步必须先切至维修旁路，让负载由市电直供；未切旁路就断电池断路器会触发直流电弧违规。',
                        '断开电池断路器后 DC 母线电容仍带电：必须点击“等待放电并验电”确认 < 50 V，才允许安装新电池组。',
                        '安装前在极性选择器中确认“正确极性”；选择反接后安装会熔断保险丝并损坏设备，直接判定违规。',
                        '新电池组就位后先闭合电池断路器，再退出维修旁路恢复在线双变换；最后执行电池自检完成带载确认。',
                        '全程佩戴绝缘手套与护目镜，使用绝缘工具，并执行 LOTO 上锁挂牌；任何违规后需重置任务重来。'
                    ],
                    status: failed ? 'failed' : (passed ? 'passed' : 'active'),
                    score: failed ? 0 : (passed ? 100 : null),
                    summary: summary
                };
            }

            function updateMission(calc) {
                const mission = state.missionId === 'ups-swap' ? buildSwapMission() : buildRuntimeMission(calc);
                mission.list = [
                    { id: 'ups-runtime', title: 'UPS-01 电池组配置与续航' },
                    { id: 'ups-swap', title: 'UPS-02 旁路安全换电' }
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

            // ---------------- Scenario reset / mission switch ----------------

            function resetRuntimeScenario() {
                state.runtime = createRuntimeState();
                state.runtimeTrack = { loadState: null, busOk: null };
            }

            function resetSwapScenario() {
                state.swap = createSwapState();
            }

            function resetCurrentMission() {
                const id = state.missionId;
                if (id === 'ups-swap') resetSwapScenario();
                else resetRuntimeScenario();
                delete state.passed[id];
                ctx.log('已重置任务 ' + id + '：场景恢复为初始状态', { code: 'RESET', level: 'info' });
                ctx.toast('已重置当前任务场景', 'info');
                renderAll();
            }

            function selectMission(id) {
                const target = id === 'ups-swap' ? 'ups-swap' : 'ups-runtime';
                const view = target === 'ups-swap' ? 'swap' : 'runtime';
                if (target === 'ups-swap') resetSwapScenario();
                else resetRuntimeScenario();
                delete state.passed[target];
                state.missionId = target;
                state.view = view;
                ctx.log('载入任务：' + (target === 'ups-swap' ? 'UPS-02 旁路安全换电演练' : 'UPS-01 电池组配置与续航达标') + '（已恢复初始场景）', {
                    code: 'UPS',
                    level: 'info'
                });
                renderAll();
            }

            function onViewChange(view) {
                if (view === state.view) return;
                selectMission(view === 'swap' ? 'ups-swap' : 'ups-runtime');
            }

            // ---------------- Root render ----------------

            function renderAll() {
                clearSimTimer();
                H.clear(root);
                refs.runtime = null;
                refs.swap = null;

                const tabs = H.segmented([
                    { value: 'runtime', label: '选型与续航', icon: 'fa-solid fa-battery-three-quarters' },
                    { value: 'swap', label: '旁路换电演练', icon: 'fa-solid fa-screwdriver-wrench' }
                ], state.view, onViewChange, 'UPS 子视图');

                const toolbar = state.view === 'runtime'
                    ? h('div', { class: 'elv-toolbar' },
                        pill('在线双变换 · 0 ms', 'accent', 'fa-solid fa-bolt'),
                        pill('48 V DC 母线', 'default', 'fa-solid fa-battery-full')
                    )
                    : h('div', { class: 'elv-toolbar' },
                        pill('负载全程不中断', 'accent', 'fa-solid fa-shield-halved'),
                        pill('LOTO / PPE', 'warn', 'fa-solid fa-lock')
                    );

                root.appendChild(h('div', { class: 'elv-module-top' }, tabs, toolbar));

                if (state.view === 'runtime') {
                    renderRuntimeView();
                    updateRuntimeDerived({ silent: true });
                } else {
                    renderSwapView();
                    updateSwapDerived();
                }
            }

            // ---------------- Mount ----------------

            ctx.setTitle(
                'UPS 与电池组 · 选型、续航与安全换电',
                '按 VA/W 口径选型 UPS、配置 48V 电池组并查看放电续航曲线，再严格按规程完成维修旁路安全换电。'
            );
            ctx.setBadges([
                { text: '在线双变换', tone: 'accent', icon: 'fa-solid fa-bolt' },
                { text: '48V DC 母线', tone: 'default' },
                { text: 'Peukert / DoD / 内阻模型', tone: 'default' }
            ]);
            ctx.setStatus({ text: '待机', tone: 'idle' });
            ctx.setNotes(NOTES);
            ctx.experiment(state, { omit: ['runtimeTrack'], validate: x => ['runtime', 'swap'].includes(x.view) &&
                x.missionId === 'ups-' + x.view && [0, 1].includes(x.runtime.chemistry) &&
                BLOCK_AH_OPTIONS.includes(x.runtime.blockAh) && UPS_MODELS.some(m => m.ratedVA === x.runtime.ratedVA) &&
                x.runtime.series >= 1 && x.runtime.series <= 20 && x.runtime.parallel >= 1 && x.runtime.parallel <= 4 &&
                x.runtime.devices.every(on => typeof on === 'boolean') });
            renderAll();

            ctx.onEngineReady((status) => {
                if (!alive) return;
                ctx.log('电池放电求解引擎就绪：' + (status === 'wasm' ? 'Rust WASM' : 'JS 回退'), {
                    code: 'ENGINE',
                    level: status === 'wasm' ? 'ok' : 'warn'
                });
                if (state.view === 'runtime') updateRuntimeDerived({ silent: true });
                else updateSwapDerived();
            });

            return {
                destroy: function () {
                    alive = false;
                    clearSimTimer();
                }
            };
        }
    });
})();
