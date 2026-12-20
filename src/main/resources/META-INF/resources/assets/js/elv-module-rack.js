/**
 * ELV Lab — 42U rack planning module (机柜 / 42U 上架与电热预算).
 *
 * Rack elevation placement bench: pick a device from the catalog, choose a
 * starting U (number input or click a U row), place / auto-place, select a
 * placed device to move or remove it, and watch the live U / weight / power /
 * heat budgets. All budget numbers come from WindBlogElvCore.rackBudget and
 * WindBlogElvCore.findFreeRackSlot.
 *
 * Registers itself with WindBlogElvLab; all DOM is built with H.h / H.s.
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
    const integer = H.integer;
    const pill = H.pill;

    const MISSION_ID = 'rack-01';
    const DEFAULT_TYPE_ID = 'patch';
    const RACK_OPTIONS = { heightU: 42, weightLimitKg: 800, powerLimitW: 3520, tempRiseC: 10 };
    const HEAVY_KG = 20;
    const CENTER_LIMIT_U = RACK_OPTIONS.heightU / 2; // 21U
    const CONTINUOUS_LIMIT_W = RACK_OPTIONS.powerLimitW * Core.CONTINUOUS_DERATE; // 2816W

    const CATEGORIES = [
        { id: 'network', label: '网络' },
        { id: 'compute', label: '计算' },
        { id: 'storage', label: '存储' },
        { id: 'power', label: '供电' },
        { id: 'cabling', label: '配线' },
        { id: 'management', label: '管理' },
        { id: 'cooling', label: '散热' }
    ];
    const CATEGORY_LABEL = {};
    CATEGORIES.forEach((category) => { CATEGORY_LABEL[category.id] = category.label; });

    const CATALOG = [
        {
            id: 'patch', name: '配线架', sizeU: 1, weightKg: 1.5, powerW: 0,
            category: 'cabling', requiredQty: 1,
            description: '1U 19 英寸配线架，用于水平线缆端接与跳线整理，无源设备（0W）。'
        },
        {
            id: 'switch', name: '24口交换机', sizeU: 1, weightKg: 5, powerW: 45,
            category: 'network', requiredQty: 1,
            description: '24 口接入交换机，承担终端接入与上联，典型功耗 45W。'
        },
        {
            id: 'cableMgr', name: '理线架', sizeU: 1, weightKg: 1, powerW: 0,
            category: 'cabling', requiredQty: 1,
            description: '1U 理线架，约束跳线弯曲半径并保持走线整齐，无源 0W。'
        },
        {
            id: 'firewall', name: '防火墙', sizeU: 1, weightKg: 6, powerW: 80,
            category: 'network', requiredQty: 1,
            description: '1U 边界防火墙，承担隔离与安全策略，典型功耗 80W。'
        },
        {
            id: 'server', name: '2U服务器', sizeU: 2, weightKg: 15, powerW: 350,
            category: 'compute', requiredQty: 2,
            description: '2U 机架式服务器，典型功耗 350W、重量 15kg，任务需要 2 台。'
        },
        {
            id: 'storage', name: '4U存储阵列', sizeU: 4, weightKg: 30, powerW: 600,
            category: 'storage', requiredQty: 1,
            description: '4U 存储阵列，多盘位高密度，重量 30kg，属于重设备，应下置。'
        },
        {
            id: 'ups', name: '2U UPS 3kVA', sizeU: 2, weightKg: 28, powerW: 60,
            category: 'power', requiredQty: 1,
            description: '2U 机架式 UPS（3kVA），含电池组重量 28kg，自身功耗约 60W，属于重设备，应下置。'
        },
        {
            id: 'pdu', name: '1U PDU', sizeU: 1, weightKg: 4, powerW: 0,
            category: 'power', requiredQty: 1,
            description: '1U 机架 PDU，为机柜设备分配市电；本身不计入显著功耗（0W）。'
        },
        {
            id: 'kvm', name: '1U KVM', sizeU: 1, weightKg: 4, powerW: 20,
            category: 'management', requiredQty: 0,
            description: '1U 机架 KVM，本地控制台切换，功耗约 20W，可选配。'
        },
        {
            id: 'fan', name: '1U风扇单元', sizeU: 1, weightKg: 3, powerW: 50,
            category: 'cooling', requiredQty: 0,
            description: '1U 风扇单元，辅助机柜内空气循环，功耗约 50W，可选配。'
        },
        {
            id: 'blank', name: '1U盲板', sizeU: 1, weightKg: 0.5, powerW: 0,
            category: 'cabling', requiredQty: 0,
            description: '1U 盲板，封闭空 U 位防止冷热气流短路，无源 0W，可选配。'
        }
    ];

    // 品牌只标识机型。括号中的配置、整机功耗和风机曲线均为教学假设，不是厂商实测。
    const MODELS = [
        // 标识、任务类别、机型、配置、U、kg、空闲 W、满载 W、自由风量 CFM、堵转静压 Pa
        ['r760', 'server', 'Dell PowerEdge R760', '双路 Xeon · 256 GB · 8 SSD', 2, 26, 155, 720, 145, 125],
        ['r660', 'server', 'Dell PowerEdge R660', '双路 Xeon · 128 GB · 4 SSD', 1, 18, 110, 520, 95, 150],
        ['dl380', 'server', 'HPE ProLiant DL380 Gen11', '双路 Xeon · 512 GB · 8 SSD', 2, 25, 160, 780, 150, 130],
        ['sr650', 'server', 'Lenovo ThinkSystem SR650 V3', '双路 Xeon · 256 GB · 4 SSD', 2, 23, 135, 630, 135, 115],
        ['r4900', 'server', 'H3C UniServer R4900 G5', '双路 Xeon · 128 GB · 8 HDD', 2, 24, 145, 570, 115, 105],
        ['c9300', 'switch', 'Cisco Catalyst C9300-24T', '24 × 1G · 非 PoE', 1, 7, 62, 105, 38, 65],
        ['s5735', 'switch', '华为 CloudEngine S5735-L24T4X-A1', '24 × 1G · 4 × 10G 上联', 1, 3, 18, 36, 16, 40],
        ['fg100f', 'firewall', 'Fortinet FortiGate 100F', '双电源 · 10G 上联', 1, 4, 23, 45, 19, 50],
        ['rs4021', 'storage', 'Synology RS4021xs+', '16 × 12 TB HDD · 16 GB', 3, 28, 90, 200, 62, 65],
        ['smt3000', 'ups', 'APC Smart-UPS SMT3000RMI2U', '3 kVA · 仅计 UPS 自身损耗', 2, 44, 32, 145, 52, 60]
    ].map(([id, role, name, description, sizeU, weightKg, idleW, fullW, cfm, staticPa]) => {
        const category = CATALOG.find(t => t.id === role).category;
        return { id, role, name, description, sizeU, weightKg, idleW, fullW, cfm, staticPa,
            powerW: Math.round((idleW + fullW) / 2), category, requiredQty: 0 };
    });
    // 单路配置用于对照同一机箱的热负荷；风机曲线沿用机箱值，可再单独调整。
    const SERVER_PROFILES = {
        r760: ['单路 Xeon · 128 GB · 4 SSD', 100, 390],
        r660: ['单路 Xeon · 64 GB · 2 SSD', 78, 290],
        dl380: ['单路 Xeon · 256 GB · 4 SSD', 105, 430],
        sr650: ['单路 Xeon · 128 GB · 2 SSD', 85, 345],
        r4900: ['单路 Xeon · 64 GB · 4 HDD', 98, 315]
    };
    const CLIMATE = { supplyC: 22, returnC: 34, openingPct: 65, pressurePa: 0, blanking: false, seconds: 0 };
    const ENV_FIELDS = [
        ['supplyC', '冷通道 °C', 10, 40], ['returnC', '热通道 °C', 15, 55],
        ['openingPct', '门板开孔率 %', 20, 100], ['pressurePa', '冷侧增压 Pa', -5, 10]
    ];
    const DEVICE_FIELDS = [
        ['load', '负载 %', 0, 100], ['weightKg', '整机重量 kg', 1, 200, 0.1],
        ['idleW', '空闲 W', 1, 5000], ['fullW', '满载 W', 1, 5000],
        ['cfm', '自由风量 CFM', 1, 800], ['staticPa', '堵转静压 Pa', 10, 600]
    ];
    function newPlacement(type, startU, uid) {
        const entry = { uid, typeId: type.id, startU };
        if (type.powerW > 0) {
            entry.config = { single: false, load: 50, weightKg: type.weightKg, reverse: false,
                idleW: type.idleW || Math.ceil(type.powerW / 2), fullW: type.fullW || Math.floor(type.powerW * 1.5),
                cfm: type.cfm || (type.id === 'fan' ? 160 : Math.max(10, Math.round(type.powerW / 5))),
                staticPa: type.staticPa || 80 };
        }
        return entry;
    }
    function configured(placement) {
        const type = typeById(placement.typeId);
        const c = placement.config;
        if (!c) return type;
        return {
            ...type, weightKg: c.weightKg, cfm: c.cfm, staticPa: c.staticPa, reverse: c.reverse,
            description: c.single ? SERVER_PROFILES[type.id][0] : type.description,
            powerW: Math.round(c.idleW + (c.fullW - c.idleW) * c.load / 100)
        };
    }
    function validRack(state) {
        const inRange = (obj, fields) => fields.every(([key, , min, max]) => Number.isFinite(obj[key]) && obj[key] >= min && obj[key] <= max);
        if (state.missionId !== MISSION_ID || !typeById(state.selectedTypeId) || !inRange(state.climate, ENV_FIELDS) ||
            ![0, 30, 120, 600, 1800].includes(state.climate.seconds) || typeof state.climate.blanking !== 'boolean' ||
            !Number.isSafeInteger(state.nextUid) || state.nextUid < 1 || state.placements.length > 42) return false;
        const used = new Set(), ids = new Set();
        for (const p of state.placements) {
            const type = typeById(p.typeId);
            if (!type || !Number.isInteger(p.uid) || p.uid < 1 || p.uid >= state.nextUid || ids.has(p.uid) ||
                !Number.isInteger(p.startU) || p.startU < 1 || p.startU + type.sizeU > 43) return false;
            ids.add(p.uid);
            if (type.powerW ? (!p.config || !inRange(p.config, DEVICE_FIELDS) || p.config.idleW > p.config.fullW ||
                typeof p.config.single !== 'boolean' || (p.config.single && !SERVER_PROFILES[type.id]) ||
                typeof p.config.reverse !== 'boolean') : p.config != null) return false;
            for (let i = p.startU; i < p.startU + type.sizeU; i++) {
                if (used.has(i)) return false;
                used.add(i);
            }
        }
        return state.selectedUid == null || ids.has(state.selectedUid);
    }

    const TYPE_BY_ID = Object.create(null);
    CATALOG.concat(MODELS).forEach((type) => {
        type.categoryLabel = CATEGORY_LABEL[type.category] || type.category;
        TYPE_BY_ID[type.id] = type;
    });
    const REQUIRED_TYPES = CATALOG.filter((type) => type.requiredQty > 0);
    const REQUIRED_TOTAL = REQUIRED_TYPES.reduce((sum, type) => sum + type.requiredQty, 0);
    const REQUIRED_POWER_W = REQUIRED_TYPES.reduce((sum, type) => sum + type.powerW * type.requiredQty, 0);
    const REQUIRED_WEIGHT_KG = REQUIRED_TYPES.reduce((sum, type) => sum + type.weightKg * type.requiredQty, 0);
    const REQUIRED_U = REQUIRED_TYPES.reduce((sum, type) => sum + type.sizeU * type.requiredQty, 0);

    function typeById(id) {
        return typeof id === 'string' ? TYPE_BY_ID[id] || null : null;
    }

    function rangeText(startU, sizeU) {
        return sizeU <= 1 ? 'U' + startU : 'U' + startU + '–U' + (startU + sizeU - 1);
    }

    function centerText(center) {
        return Number.isInteger(center) ? 'U' + center : 'U' + center.toFixed(1);
    }

    function keyOfError(entry) {
        return typeof entry === 'string' ? entry : (entry && entry.text ? entry.text : String(entry));
    }

    function overloadOf(budget) {
        return budget.totalWeightKg > RACK_OPTIONS.weightLimitKg + 1e-9
            || budget.totalPowerW > RACK_OPTIONS.powerLimitW + 1e-9;
    }

    function overloadReason(budget) {
        const parts = [];
        if (budget.totalWeightKg > RACK_OPTIONS.weightLimitKg + 1e-9) {
            parts.push('总重 ' + fixed(budget.totalWeightKg, 1) + 'kg 超过 ' + RACK_OPTIONS.weightLimitKg + 'kg');
        }
        if (budget.totalPowerW > RACK_OPTIONS.powerLimitW + 1e-9) {
            parts.push('总功耗 ' + integer(budget.totalPowerW) + 'W 超过 ' + RACK_OPTIONS.powerLimitW + 'W');
        }
        return parts.join('；') || '机柜超出硬上限';
    }

    const NOTES = [
        {
            title: '机柜与 U 位标准',
            text: '采用 EIA-310 19 英寸 42U 机柜，1U = 44.45 mm；U1 位于机柜底部，U42 位于顶部。\n本仿真假定整柜静载上限 800 kg、单路市电供电预算 3520 W（约 16 A / 220 V）。\n80% 连续负载规则（3520 W × 0.8 = 2816 W）是常见 NEC 与设备厂商实践，并非通用 IEC / GB 强制值，实际项目以产品规格书与当地规范为准。'
        },
        {
            title: '承重与重心布置',
            text: '重设备（本实验按 ≥ 20 kg 判断）应安装在机柜下半部，使其几何中心 U 位（起始 U + (占用 U 数 − 1) / 2）≤ 21U。\n重心偏高会增加机柜倾覆与导轨变形风险；本模块只核算静态重量与上下半部重量分布，不计算地震、动载与楼板承重。'
        },
        {
            title: '电热换算口径',
            text: '显热负荷 BTU/h = 设备总功耗 W × 3.412。\n所需风量 CFM = 1.755 × W / ΔT（°C），按 10°C 进回风温差、充分混合模型估算。\n所需风量只是预算。模拟读数另由 84 节点压力与能量平衡求得，含线性风机曲线、纵向混合与空位回流。门板导通系数按开孔率平方缩放。空 U 全封为理想密封，不占扩展位。'
        },
        {
            title: '模型边界与后续扩展',
            text: '负载在空闲至满载间线性插值，按全部转成显热处理。只模拟前后风道，不含侧风、变速控制及三维 CFD。27°C 仅为练习目标。\n双路 A/B 馈电、2N 冗余、PDU 分路计量、机柜级消防与门禁未建模；可结合 PDU / UPS / 电池组模块继续演练。'
        }
    ];

    Lab.registerModule({
        id: 'rack',
        name: '机柜规划 · 42U 上架与风热模拟',
        shortName: '机柜',
        subtitle: '42U 上架 · 承重 · 散热',
        icon: 'fa-solid fa-server',
        tagline: '在 42U 19 英寸机柜中完成设备上架：核算 U 位占用、静载重量、重设备重心、80% 连续供电与散热风量。',
        notes: NOTES,

        mount: function (host, ctx) {
            const state = {
                placements: [],
                selectedTypeId: DEFAULT_TYPE_ID,
                selectedUid: null,
                startU: 1,
                nextUid: 1,
                missionId: MISSION_ID,
                climate: { ...CLIMATE },
                heatView: false,
                missionPassed: false
            };
            ctx.experiment(state, { validate: validRack });
            let alive = true;
            const heatStrips = [];
            const heatRows = h('tbody', {});
            const heatDetail = h('div', { class: 'elv-inline-note elv-heat-detail' });
            const thermalSummary = h('div', { class: 'elv-rack-summary', 'aria-live': 'polite' });
            let modelSelect;

            const root = h('div', { class: 'elv-module elv-rack-root' });
            host.appendChild(root);

            let startUInput = null;
            let targetNoteEl = null;
            let overlayEl = null;
            let rackHeadSmall = null;
            let emptyHintEl = null;
            let sideEl = null;
            let rowEls = [];
            const rightDots = {};
            const typeNodes = {};

            // -------------------------------------------------------------
            // Pure state queries
            // -------------------------------------------------------------

            function countByType() {
                const counts = {};
                state.placements.forEach((placement) => {
                    const role = typeById(placement.typeId).role;
                    if (role) counts[role] = (counts[role] || 0) + 1;
                    counts[placement.typeId] = (counts[placement.typeId] || 0) + 1;
                });
                return counts;
            }

            function selectedPlacement() {
                return state.placements.find((placement) => placement.uid === state.selectedUid) || null;
            }

            function placementsForCore() {
                return state.placements.map((placement) => {
                    const type = configured(placement);
                    return {
                        uid: placement.uid,
                        typeId: placement.typeId,
                        startU: placement.startU,
                        sizeU: type ? type.sizeU : 1,
                        weightKg: type ? type.weightKg : 0,
                        powerW: type ? type.powerW : 0,
                        cfm: type.cfm, staticPa: type.staticPa, reverse: type.reverse,
                        name: type ? type.name : placement.typeId
                    };
                });
            }

            function computeBudget() {
                return Core.rackBudget(placementsForCore(), RACK_OPTIONS);
            }

            function geometryErrors() {
                const errors = [];
                const usedU = new Map();
                state.placements.forEach((placement) => {
                    const type = configured(placement);
                    const sizeU = type ? type.sizeU : 1;
                    const startU = Math.round(Number(placement.startU));
                    const label = type ? type.name : placement.typeId;
                    if (!Number.isFinite(startU) || startU < 1 || startU + sizeU - 1 > RACK_OPTIONS.heightU) {
                        errors.push(label + ' 超出机柜 U 位范围 (1-' + RACK_OPTIONS.heightU + 'U)');
                        return;
                    }
                    let overlap = false;
                    for (let u = startU; u < startU + sizeU; u++) {
                        if (usedU.has(u)) overlap = true;
                    }
                    if (overlap) {
                        errors.push(label + ' 与已上架设备 U 位冲突');
                        return;
                    }
                    for (let u = startU; u < startU + sizeU; u++) usedU.set(u, placement.uid);
                });
                return errors;
            }

            function slotPayload() {
                return state.placements.map((placement) => {
                    const type = configured(placement);
                    return { startU: placement.startU, sizeU: type ? type.sizeU : 1 };
                });
            }

            function defaultStartU(typeId) {
                const type = typeById(typeId);
                if (!type) return 1;
                const slot = Core.findFreeRackSlot(slotPayload(), type.sizeU, RACK_OPTIONS.heightU);
                return slot == null ? 1 : slot;
            }

            function validateSlot(typeId, startU, excludeUid) {
                const type = typeById(typeId);
                if (!type) return { ok: false, reason: '未选择设备类型' };
                if (startU == null || !Number.isFinite(startU)) {
                    return { ok: false, reason: '请输入起始 U 位（1–' + RACK_OPTIONS.heightU + '）' };
                }
                if (!Number.isInteger(startU)) {
                    return { ok: false, reason: '起始 U 位必须为 1–' + RACK_OPTIONS.heightU + ' 的整数' };
                }
                if (startU < 1) return { ok: false, reason: '起始 U 位不能小于 1U' };
                const endU = startU + type.sizeU - 1;
                if (endU > RACK_OPTIONS.heightU) {
                    return {
                        ok: false,
                        reason: type.name + ' 占 ' + type.sizeU + 'U，从 U' + startU + ' 开始将超出机柜顶部 U' + RACK_OPTIONS.heightU
                    };
                }
                for (let i = 0; i < state.placements.length; i++) {
                    const other = state.placements[i];
                    if (excludeUid != null && other.uid === excludeUid) continue;
                    const otherType = typeById(other.typeId);
                    const otherSize = otherType ? otherType.sizeU : 1;
                    const otherEnd = other.startU + otherSize - 1;
                    if (startU <= otherEnd && endU >= other.startU) {
                        const lo = Math.max(startU, other.startU);
                        const hi = Math.min(endU, otherEnd);
                        const overlapText = lo === hi ? 'U' + lo : 'U' + lo + '–U' + hi;
                        return {
                            ok: false,
                            reason: overlapText + ' 与已上架「' + (otherType ? otherType.name : other.typeId) + '」（' + rangeText(other.startU, otherSize) + '）冲突'
                        };
                    }
                }
                return { ok: true, endU: endU };
            }

            // -------------------------------------------------------------
            // Static DOM builders
            // -------------------------------------------------------------

            function numericFields(obj, fields, change) {
                return h('div', { class: 'elv-rack-fields' }, fields.map(([key, label, min, max, step = 1]) =>
                    h('label', {}, label, h('input', { type: 'number', class: 'elv-input', value: obj[key], min, max, step,
                        'data-param': key, onchange: event => {
                            const input = event.target;
                            const value = input.valueAsNumber;
                            if (!Number.isFinite(value) || !input.validity.valid ||
                                (key === 'idleW' && value > obj.fullW) || (key === 'fullW' && value < obj.idleW)) {
                                input.value = obj[key];
                                ctx.toast('请输入 ' + min + '–' + max + ' 的有效值，满载功耗不能低于空闲功耗', 'warn');
                                return;
                            }
                            obj[key] = value;
                            change();
                        } }))));
            }

            function buildClimate() {
                const env = state.climate;
                return H.card('风道与热模拟', h('small', {}, '前门 → 设备 → 后门'),
                    numericFields(env, ENV_FIELDS, refresh),
                    h('div', { class: 'elv-rack-options' },
                        h('label', {}, h('input', { type: 'checkbox', checked: env.blanking, id: 'elvSealGaps',
                            onchange: e => { env.blanking = e.target.checked; refresh(); } }), ' 空 U 位全封盲板'),
                        h('label', {}, '开机后 ', h('select', { class: 'elv-select', value: env.seconds, id: 'elvRackTime',
                            onchange: e => { env.seconds = Number(e.target.value); refresh(); } },
                            [[30, '30 秒'], [120, '2 分钟'], [600, '10 分钟'], [1800, '30 分钟'], [0, '稳态']]
                                .map(([value, label]) => h('option', { value }, label))))),
                    thermalSummary,
                    h('div', { class: 'elv-inline-note' }, '按每 U 的前后风道求解。时间从整柜等于冷通道温度算起；不是芯片温度或三维 CFD。'));
            }

            function showThermal(result) {
                const { rows, hottest, gapReturnCfm, supplyCfm } = result;
                H.clear(thermalSummary);
                const summary = hottest ? '最高进风 ' + fixed(hottest.inletC, 1) + ' °C · U' + hottest.u + ' ' + hottest.item.name : '尚未安装发热设备';
                thermalSummary.appendChild(h('strong', {}, summary));
                thermalSummary.appendChild(h('span', {}, '前门净送风 ' + fixed(supplyCfm, 1) + ' CFM　空位回流 ' + fixed(gapReturnCfm, 1) + ' CFM'));
                if (rows.some(r => Math.max(r.frontC, r.rearC) > 70)) {
                    thermalSummary.appendChild(H.callout('danger', '预测温度超过 70°C，已超出模型适用范围。未模拟限频和过热关机，请改善风道或减载。'));
                } else if (hottest && hottest.inletC > 27) {
                    thermalSummary.appendChild(H.callout('warn', '进风超过本实验的 27°C 目标。可试封盲板、检查进排风方向或提高冷侧压力。'));
                }
                const level = temp => temp < 22 ? 0 : temp < 27 ? 1 : temp < 32 ? 2 : temp < 40 ? 3 : 4;
                H.clear(heatRows);
                for (const row of rows.slice().reverse()) {
                    const { u, item, frontC, rearC, cfm, deltaPa } = row;
                    const name = item ? item.name : state.climate.blanking ? '封闭' : '空位';
                    const direction = Math.abs(cfm) < 0.005 ? '—' : cfm > 0 ? '→' : '←';
                    const label = 'U' + u + ' ' + name + '，前 ' + fixed(frontC, 1) + '°C，后 ' + fixed(rearC, 1)
                        + '°C，前→后 ' + fixed(cfm, 2) + ' CFM，前后压差 ' + fixed(deltaPa, 2) + ' Pa';
                    const inspect = () => { heatDetail.textContent = label; };
                    const strip = heatStrips[u];
                    strip.title = label;
                    strip.firstChild.dataset.heat = level(frontC);
                    strip.lastChild.dataset.heat = level(rearC);
                    strip.children[1].textContent = direction;
                    rowEls[u].title = label;
                    const cell = value => h('td', {}, h('i', { 'data-heat': level(value) }), fixed(value, 1));
                    heatRows.appendChild(h('tr', { 'data-u': u, title: label, onpointerenter: inspect, onclick: inspect },
                        h('th', { scope: 'row' }, h('button', { type: 'button', onfocus: inspect, 'aria-label': label,
                            onclick: () => { if (item) selectPlacement(item.uid); else onRowActivate(u); } }, 'U' + u, h('span', {}, ' ' + name))),
                        cell(frontC), h('td', {}, direction + ' ' + fixed(Math.abs(cfm), 1)), cell(rearC)));
                }
                heatDetail.textContent = '指向一行查看压差，点击 U 位选择设备或位置。';
            }

            function buildHeatView() {
                const table = h('table', { class: 'elv-rack-readings', 'aria-label': '模拟温度与风向，右箭头表示前进后出，左箭头表示后进前出' },
                    h('thead', {}, h('tr', {}, ['位置 / 设备', '前 °C', '风量 CFM', '后 °C'].map(t => h('th', { scope: 'col' }, t)))), heatRows);
                return h('div', { class: 'elv-rack-heat-view', hidden: !state.heatView },
                    heatDetail, h('div', { class: 'elv-rack-heat-scroll' }, table));
            }

            function buildConfig(placement) {
                const config = placement.config;
                if (!config) return null;
                const type = typeById(placement.typeId);
                const variant = SERVER_PROFILES[type.id];
                const profile = variant && H.selectField({ label: '硬件预设（会重设功耗）', value: config.single ? '1' : '2',
                    options: [{ value: '2', label: type.description }, { value: '1', label: variant[0] }],
                    onChange: value => {
                        config.single = value === '1';
                        config.idleW = config.single ? variant[1] : type.idleW;
                        config.fullW = config.single ? variant[2] : type.fullW;
                        refresh();
                        focusSelector('.elv-rack-config select');
                    } });
                return h('div', { class: 'elv-rack-config' }, profile && profile.el,
                    numericFields(config, DEVICE_FIELDS, () => refresh(true)),
                    h('label', {}, h('input', { type: 'checkbox', checked: config.reverse, id: 'elvRackReverse',
                        onchange: event => { config.reverse = event.target.checked; refresh(true); } }), ' 反向安装（后进前出）'));
            }

            function buildPalette() {
                const wrap = h('div', { class: 'elv-rack-palette', role: 'group', 'aria-label': '设备目录' });
                CATALOG.forEach((type) => {
                    const countEl = h('span', { class: 'elv-rack-type-count' }, '');
                    const button = h('button', {
                        type: 'button',
                        class: 'elv-rack-type',
                        'data-category': type.category,
                        'data-type-id': type.id,
                        'data-selected': type.id === state.selectedTypeId ? 'true' : 'false',
                        'aria-pressed': type.id === state.selectedTypeId ? 'true' : 'false',
                        'aria-label': type.name + '，' + type.sizeU + 'U，' + type.weightKg + 'kg，' + type.powerW + 'W'
                            + (type.requiredQty > 0 ? '，任务必需 ' + type.requiredQty + ' 台' : '，可选'),
                        onclick: () => selectType(type.id)
                    },
                        h('span', { class: 'elv-rack-type-head' },
                            h('span', { class: 'elv-rack-cat-swatch', 'data-category': type.category, 'aria-hidden': 'true' }),
                            h('span', { class: 'elv-rack-type-name' }, type.name),
                            countEl
                        ),
                        h('span', { class: 'elv-rack-type-meta' },
                            type.sizeU + 'U · ' + type.weightKg + 'kg · ' + type.powerW + 'W · ' + (type.requiredQty > 0 ? '必需' : '可选')
                        )
                    );
                    typeNodes[type.id] = { button: button, countEl: countEl };
                    wrap.appendChild(button);
                });
                return wrap;
            }

            function buildCatalogCard() {
                const palette = buildPalette();
                startUInput = h('input', {
                    class: 'elv-input',
                    type: 'number',
                    min: 1,
                    max: RACK_OPTIONS.heightU,
                    step: 1,
                    value: String(state.startU),
                    id: 'elvRackStartU',
                    'aria-label': '起始 U 位（1 到 ' + RACK_OPTIONS.heightU + '）'
                });
                startUInput.value = String(state.startU);
                startUInput.addEventListener('input', onStartInput);
                startUInput.addEventListener('change', onStartChange);

                const startField = h('div', { class: 'elv-rack-start-field' },
                    h('label', { for: 'elvRackStartU' }, '起始 U 位（1–' + RACK_OPTIONS.heightU + '）'),
                    startUInput
                );
                const placeBtn = h('button', {
                    type: 'button',
                    class: 'elv-btn elv-btn-primary',
                    onclick: placeFromControls
                }, icon('fa-solid fa-plus'), '上架到此 U 位');
                const autoBtn = h('button', {
                    type: 'button',
                    class: 'elv-btn',
                    onclick: autoPlace
                }, icon('fa-solid fa-wand-magic-sparkles'), '自动上架');
                const clearBtn = h('button', {
                    type: 'button',
                    class: 'elv-btn elv-btn-ghost',
                    onclick: clearRack
                }, icon('fa-solid fa-eraser'), '清空机柜');

                targetNoteEl = h('div', { class: 'elv-callout elv-rack-target-note', 'data-tone': 'info', 'aria-live': 'polite' });

                modelSelect = h('select', { class: 'elv-select', id: 'elvModel', 'aria-label': '选择设备型号',
                    onchange: event => selectType(event.target.value) },
                    [MODELS, CATALOG].map((types, index) => h('optgroup', { label: index ? '通用设备' : '品牌型号' },
                        types.map(t => h('option', { value: t.id }, t.name + ' · ' + t.sizeU + 'U')))));
                const demoBtn = h('button', { type: 'button', class: 'elv-btn elv-btn-sm', onclick: () => {
                    if (state.placements.length && !window.confirm('用示例替换当前机柜？未保存的布局将丢失。')) return;
                    state.placements = [['smt3000', 1], ['rs4021', 4], ['r760', 10], ['dl380', 12], ['c9300', 40]]
                        .map(([id, u]) => newPlacement(typeById(id), u, state.nextUid++));
                    state.selectedUid = state.placements[2].uid;
                    state.selectedTypeId = 'r760';
                    state.startU = defaultStartU('r760');
                    startUInput.value = state.startU;
                    refresh();
                    ctx.log('载入五台设备的示例机柜', { code: 'RACK-DEMO', level: 'info' });
                } }, '载入示例机柜');
                return H.card('设备上架', demoBtn,
                    h('div', { class: 'elv-rack-controls' }, h('label', { class: 'elv-model-field' }, '设备型号', modelSelect), startField,
                        placeBtn, autoBtn, clearBtn), targetNoteEl,
                    h('details', {}, h('summary', {}, '通用设备与任务清单'), palette),
                    h('div', { class: 'elv-inline-note' }, '品牌机型为示例配置，重量、功耗、风量及静压并非厂商实测。上架后可在检查器按实测值修改。'));

            }

            function buildScale(side) {
                const column = h('div', { class: 'elv-rack-scale elv-rack-scale-' + side, 'aria-hidden': 'true' });
                for (let u = RACK_OPTIONS.heightU; u >= 1; u--) {
                    const label = h('span', {}, 'U' + u);
                    if (side === 'right') {
                        const dot = h('span', { class: 'elv-rack-occ-dot', 'data-occupied': 'false' });
                        rightDots[u] = dot;
                        const strip = h('span', { class: 'elv-rack-strip' }, h('i', {}), h('b', {}), h('i', {}));
                        heatStrips[u] = strip;
                        column.appendChild(h('div', { class: 'elv-rack-u' }, dot, strip));
                    } else {
                        column.appendChild(h('div', { class: 'elv-rack-u', 'data-major': u % 5 === 0 ? 'true' : 'false' }, label));
                    }
                }
                return column;
            }

            function buildRows() {
                const wrap = h('div', { class: 'elv-rack-rows' });
                rowEls = new Array(RACK_OPTIONS.heightU + 1).fill(null);
                for (let u = RACK_OPTIONS.heightU; u >= 1; u--) {
                    const row = h('button', {
                        type: 'button',
                        class: 'elv-rack-row',
                        'data-u': String(u),
                        'data-start': 'false',
                        'data-target': 'none',
                        'aria-pressed': 'false',
                        'aria-label': 'U' + u,
                        onclick: () => onRowActivate(u)
                    });
                    rowEls[u] = row;
                    wrap.appendChild(row);
                }
                return wrap;
            }

            function buildStage() {
                const rowsEl = buildRows();
                overlayEl = h('div', { class: 'elv-rack-overlay' });
                emptyHintEl = h('div', { class: 'elv-rack-empty' },
                    icon('fa-solid fa-server'),
                    h('span', {}, '选择设备型号和起始 U 位，或载入示例机柜')
                );
                return h('div', {
                    class: 'elv-rack-stage',
                    role: 'group',
                    'aria-label': 'RACK-01 ' + RACK_OPTIONS.heightU + 'U 立面，U' + RACK_OPTIONS.heightU + ' 在顶部，U1 在底部'
                }, rowsEl, overlayEl, emptyHintEl);
            }

            function buildLegend() {
                const items = CATEGORIES.map((category) => h('span', { class: 'elv-rack-legend-item' },
                    h('span', { class: 'elv-rack-cat-swatch', 'data-category': category.id, 'aria-hidden': 'true' }),
                    category.label
                ));
                return h('div', { class: 'elv-rack-legend' },
                    items,
                    h('span', { class: 'elv-rack-legend-sep', 'aria-hidden': 'true' }),
                    h('span', { class: 'elv-rack-legend-item' },
                        h('span', { class: 'elv-rack-occ-dot', 'data-occupied': 'true', 'aria-hidden': 'true' }), '已占用'),
                    h('span', { class: 'elv-rack-legend-item' },
                        h('span', { class: 'elv-rack-occ-dot', 'data-occupied': 'false', 'aria-hidden': 'true' }), '空闲'),
                    h('span', { class: 'elv-rack-legend-item' },
                        h('span', { class: 'elv-rack-target-sample', 'aria-hidden': 'true' }), '上架目标预览')
                );
            }

            function buildRackCard() {
                rackHeadSmall = h('small', {}, '');
                const frame = h('div', { class: 'elv-rack-frame' },
                    h('div', { class: 'elv-rack-frame-head' },
                        h('span', { class: 'elv-rack-frame-name' }, 'RACK-01 · 19 英寸 ' + RACK_OPTIONS.heightU + 'U 机柜'),
                        h('span', {}, '前门 → 后门')
                    ),
                    h('div', { class: 'elv-rack-body' },
                        buildScale('left'),
                        buildStage(),
                        buildScale('right')
                    )
                );
                const face = h('div', { hidden: state.heatView }, frame, buildLegend());
                const heat = buildHeatView();
                const view = H.selectField({ label: '显示', value: state.heatView ? 'heat' : 'face',
                    options: [{ value: 'face', label: '42U 机柜立面' }, { value: 'heat', label: '风向与温度' }],
                    onChange: value => {
                        state.heatView = value === 'heat';
                        face.hidden = state.heatView;
                        heat.hidden = !state.heatView;
                    } });
                const legend = h('div', { class: 'elv-rack-heat-key' }, '模拟 °C ', ['<22', '22–27', '27–32', '32–40', '≥40'].map((label, index) =>
                    h('span', {}, h('i', { 'data-heat': index }), label)));
                return H.card(view.select, rackHeadSmall, legend, face, heat,
                    h('div', { class: 'elv-inline-note' }, '点击空 U 位设置起点，点击设备调整配置、移动或移除。'));
            }

            // -------------------------------------------------------------
            // Actions
            // -------------------------------------------------------------

            function focusSelector(selector) {
                if (!alive || !root || typeof root.querySelector !== 'function') return;
                try {
                    const node = root.querySelector(selector);
                    if (node && typeof node.focus === 'function') node.focus();
                } catch (_) {
                    // Focus restoration is best-effort only.
                }
            }

            function logBudgetDelta(before, after) {
                const beforeErrors = new Set((before.errors || []).map(keyOfError));
                const afterErrors = new Set((after.errors || []).map(keyOfError));
                (after.errors || []).forEach((entry) => {
                    const key = keyOfError(entry);
                    if (!beforeErrors.has(key)) {
                        ctx.log('预算错误：' + key, { code: 'RACK-ERR', level: 'danger' });
                    }
                });
                (before.errors || []).forEach((entry) => {
                    const key = keyOfError(entry);
                    if (!afterErrors.has(key)) {
                        ctx.log('预算错误已解除：' + key, { code: 'RACK-OK', level: 'ok' });
                    }
                });
                const beforeWarnings = new Set((before.warnings || []).map(keyOfError));
                const afterWarnings = new Set((after.warnings || []).map(keyOfError));
                (after.warnings || []).forEach((warning) => {
                    const key = keyOfError(warning);
                    if (!beforeWarnings.has(key)) {
                        ctx.log('预算告警：' + key, { code: 'RACK-' + (warning.code || 'WARN'), level: 'warn' });
                    }
                });
                (before.warnings || []).forEach((warning) => {
                    const key = keyOfError(warning);
                    if (!afterWarnings.has(key)) {
                        ctx.log('预算告警已解除：' + key, { code: 'RACK-OK', level: 'ok' });
                    }
                });
                const beforeOver = overloadOf(before);
                const afterOver = overloadOf(after);
                if (!beforeOver && afterOver) {
                    ctx.log('机柜超限：' + overloadReason(after), { code: 'RACK-OVL', level: 'danger' });
                    ctx.toast('机柜超限，属于不安全上架：请移除超限设备或重置任务', 'danger');
                } else if (beforeOver && !afterOver) {
                    ctx.log('机柜超限状态解除', { code: 'RACK-OK', level: 'ok' });
                }
            }

            function selectType(typeId) {
                const type = typeById(typeId);
                if (!type) return;
                state.selectedTypeId = typeId;
                state.selectedUid = null;
                const slot = defaultStartU(typeId);
                state.startU = slot;
                if (startUInput) startUInput.value = String(slot);
                refresh();
            }

            function onRowActivate(u) {
                state.startU = u;
                if (startUInput) startUInput.value = String(u);
                refresh();
            }

            function onStartInput() {
                const raw = startUInput ? startUInput.value.trim() : '';
                if (raw === '') {
                    state.startU = null;
                    refresh();
                    return;
                }
                const value = Number(raw);
                state.startU = Number.isFinite(value) ? value : null;
                refresh();
            }

            function onStartChange() {
                let value = Number(startUInput ? startUInput.value : state.startU);
                if (!Number.isFinite(value)) {
                    value = state.startU != null && Number.isFinite(state.startU) ? state.startU : 1;
                }
                value = Math.round(value);
                value = Math.max(1, Math.min(RACK_OPTIONS.heightU, value));
                state.startU = value;
                if (startUInput) startUInput.value = String(value);
                refresh();
            }

            function applyPlace(typeId, startU, code) {
                const type = typeById(typeId);
                if (!type) return false;
                const check = validateSlot(typeId, startU, null);
                if (!check.ok) {
                    const prefix = code === 'RACK-AUTO' ? '自动上架失败：' : '上架失败：';
                    ctx.log(prefix + check.reason, { code: 'RACK-ERR', level: 'warn' });
                    ctx.toast(prefix + check.reason, 'warn');
                    return false;
                }
                const before = computeBudget();
                const uid = state.nextUid++;
                state.placements.push(newPlacement(type, startU, uid));
                state.selectedUid = uid;
                const nextStart = defaultStartU(typeId);
                state.startU = nextStart;
                if (startUInput) startUInput.value = String(nextStart);
                const after = computeBudget();
                ctx.log((code === 'RACK-AUTO' ? '自动上架：' : '上架：') + type.name
                    + ' → ' + rangeText(startU, type.sizeU) + '（' + type.weightKg + 'kg / ' + type.powerW + 'W）',
                    { code: code || 'RACK-PUT', level: 'info' });
                logBudgetDelta(before, after);
                refresh();
                return true;
            }

            function placeFromControls() {
                applyPlace(state.selectedTypeId, state.startU, 'RACK-PUT');
            }

            function autoPlace() {
                const type = typeById(state.selectedTypeId);
                if (!type) return;
                const slot = Core.findFreeRackSlot(slotPayload(), type.sizeU, RACK_OPTIONS.heightU);
                if (slot == null) {
                    ctx.log('自动上架失败：机柜内没有连续 ' + type.sizeU + 'U 空位可放置「' + type.name + '」', { code: 'RACK-ERR', level: 'warn' });
                    ctx.toast('未找到连续 ' + type.sizeU + 'U 空位', 'warn');
                    return;
                }
                applyPlace(type.id, slot, 'RACK-AUTO');
            }

            function selectPlacement(uid) {
                const placement = state.placements.find((item) => item.uid === uid);
                if (!placement) return;
                state.selectedUid = uid;
                refresh();
                if (window.matchMedia('(max-width: 1179px)').matches) {
                    sideEl.scrollIntoView({ block: 'start' });
                } else if (state.heatView) {
                    focusSelector('.elv-rack-readings tr[data-u="' + placement.startU + '"] button');
                } else focusSelector('.elv-rack-item[data-rack-item="' + uid + '"]');
            }

            function moveSelected(delta) {
                const placement = selectedPlacement();
                if (!placement) return;
                const type = configured(placement);
                const target = placement.startU + delta;
                const check = validateSlot(placement.typeId, target, placement.uid);
                if (!check.ok) {
                    const action = delta > 0 ? '上移' : '下移';
                    ctx.log(action + ' 1U 失败：' + check.reason, { code: 'RACK-ERR', level: 'warn' });
                    ctx.toast(action + ' 1U 失败：' + check.reason, 'warn');
                    return;
                }
                const before = computeBudget();
                const oldStart = placement.startU;
                placement.startU = target;
                const after = computeBudget();
                ctx.log((delta > 0 ? '上移 1U：' : '下移 1U：') + type.name + ' '
                    + rangeText(oldStart, type.sizeU) + ' → ' + rangeText(target, type.sizeU),
                    { code: 'RACK-MOVE', level: 'info' });
                logBudgetDelta(before, after);
                refresh();
                focusSelector('[data-rack-act="' + (delta > 0 ? 'up' : 'down') + '"][data-uid="' + placement.uid + '"]');
            }

            function removePlacement(uid) {
                const index = state.placements.findIndex((item) => item.uid === uid);
                if (index < 0) return;
                const placement = state.placements[index];
                const type = configured(placement);
                const before = computeBudget();
                state.placements.splice(index, 1);
                if (state.selectedUid === uid) state.selectedUid = null;
                state.selectedTypeId = placement.typeId;
                const nextStart = defaultStartU(placement.typeId);
                state.startU = nextStart;
                if (startUInput) startUInput.value = String(nextStart);
                const after = computeBudget();
                ctx.log('移除：' + type.name + '（原 ' + rangeText(placement.startU, type.sizeU) + '）',
                    { code: 'RACK-RMV', level: 'info' });
                logBudgetDelta(before, after);
                refresh();
                focusSelector('.elv-rack-type[data-type-id="' + type.id + '"]');
            }

            function clearRack() {
                if (!state.placements.length) {
                    ctx.toast('机柜已经为空', 'info');
                    return;
                }
                if (!window.confirm('确定清空机柜中的全部设备？')) return;
                const before = computeBudget();
                const count = state.placements.length;
                state.placements = [];
                state.selectedUid = null;
                const nextStart = defaultStartU(state.selectedTypeId);
                state.startU = nextStart;
                if (startUInput) startUInput.value = String(nextStart);
                const after = computeBudget();
                ctx.log('清空机柜：移除全部 ' + count + ' 台设备', { code: 'RACK-CLR', level: 'info' });
                logBudgetDelta(before, after);
                refresh();
            }

            function resetMission() {
                state.placements = [];
                state.selectedTypeId = DEFAULT_TYPE_ID;
                state.selectedUid = null;
                state.nextUid = 1;
                state.startU = 1;
                state.missionPassed = false;
                if (startUInput) startUInput.value = '1';
                ctx.log('已重置任务 RACK-01：清空机柜并恢复初始选择', { code: 'RESET', level: 'info' });
                refresh();
            }

            function selectMission(id) {
                if (id !== MISSION_ID) return;
                state.missionId = MISSION_ID;
                ctx.log('载入任务：RACK-01 标准 42U 业务机柜上架', { code: 'RACK', level: 'info' });
                refresh();
            }

            // -------------------------------------------------------------
            // Mission
            // -------------------------------------------------------------

            function buildMission(budget, geomErrs) {
                const counts = countByType();
                const missing = [];
                let requiredPlaced = 0;
                REQUIRED_TYPES.forEach((type) => {
                    const have = counts[type.id] || 0;
                    requiredPlaced += Math.min(have, type.requiredQty);
                    const need = type.requiredQty - have;
                    if (need > 0) missing.push(type.name + (type.requiredQty > 1 ? ' ×' + need : ''));
                });
                const step1Done = missing.length === 0;
                const step1Detail = step1Done
                    ? REQUIRED_TYPES.length + ' 类 ' + REQUIRED_TOTAL + ' 台必需设备已全部上架'
                    : '已上架必需 ' + requiredPlaced + '/' + REQUIRED_TOTAL + ' 台；缺：' + missing.join('、');

                const hasPlacements = state.placements.length > 0;
                const geomOk = hasPlacements && geomErrs.length === 0;
                const step2Detail = !hasPlacements
                    ? '尚未上架设备'
                    : (geomErrs.length === 0
                        ? state.placements.length + ' 台设备 U 位合法、无重叠'
                        : geomErrs[0]);

                const heavyItems = state.placements.map((placement) => {
                    const type = configured(placement);
                    return {
                        name: type.name,
                        weightKg: type.weightKg,
                        center: placement.startU + (type.sizeU - 1) / 2
                    };
                }).filter((item) => item.weightKg >= HEAVY_KG);
                const weightOk = budget.totalWeightKg <= RACK_OPTIONS.weightLimitKg + 1e-9;
                const heavyBad = heavyItems.filter((item) => item.center > CENTER_LIMIT_U);
                const step3Done = weightOk && heavyItems.length > 0 && heavyBad.length === 0;
                let step3Detail;
                if (!weightOk) {
                    step3Detail = '总重 ' + fixed(budget.totalWeightKg, 1) + ' kg 超过 ' + RACK_OPTIONS.weightLimitKg + ' kg';
                } else if (heavyItems.length === 0) {
                    step3Detail = '重设备（≥' + HEAVY_KG + 'kg：存储阵列、UPS）尚未上架；上架后中心须 ≤ ' + CENTER_LIMIT_U + 'U';
                } else if (heavyBad.length) {
                    step3Detail = heavyBad.map((item) => item.name + ' 中心 ' + centerText(item.center)).join('、')
                        + ' 位于上半部（要求 ≤ ' + CENTER_LIMIT_U + 'U）';
                } else {
                    step3Detail = '总重 ' + fixed(budget.totalWeightKg, 1) + ' kg ≤ ' + RACK_OPTIONS.weightLimitKg
                        + ' kg；重设备中心均 ≤ ' + CENTER_LIMIT_U + 'U';
                }

                const step4Done = budget.totalPowerW <= CONTINUOUS_LIMIT_W + 1e-9;
                const step4Detail = step4Done
                    ? '总功耗 ' + integer(budget.totalPowerW) + ' W ≤ ' + integer(CONTINUOUS_LIMIT_W) + ' W（80% 连续负载）'
                    : '总功耗 ' + integer(budget.totalPowerW) + ' W 超过 ' + integer(CONTINUOUS_LIMIT_W) + ' W（80% 连续负载线）';

                const step5Done = budget.freeU >= 2;
                const step5Detail = step5Done
                    ? '已用 ' + budget.usedU + 'U，剩余 ' + budget.freeU + 'U（≥ 2U）'
                    : '已用 ' + budget.usedU + 'U，仅剩 ' + budget.freeU + 'U（需预留 ≥ 2U）';

                const overWeight = !weightOk;
                const overPowerHard = budget.totalPowerW > RACK_OPTIONS.powerLimitW + 1e-9;
                const failed = overWeight || overPowerHard || geomErrs.length > 0;
                const steps = [
                    {
                        label: '必需设备全部上架（' + REQUIRED_TYPES.length + ' 类 ' + REQUIRED_TOTAL + ' 台）',
                        done: step1Done,
                        active: !step1Done && !failed,
                        detail: step1Detail
                    },
                    {
                        label: 'U 位无冲突且在 1–' + RACK_OPTIONS.heightU + 'U 内',
                        done: geomOk,
                        active: hasPlacements && !geomOk && !failed,
                        detail: step2Detail,
                        state: geomErrs.length > 0 ? 'failed' : undefined
                    },
                    {
                        label: '总重 ≤ ' + RACK_OPTIONS.weightLimitKg + 'kg 且重设备（≥' + HEAVY_KG + 'kg）位于下半部（中心 ≤ ' + CENTER_LIMIT_U + 'U）',
                        done: step3Done,
                        active: !step3Done && !failed,
                        detail: step3Detail,
                        state: overWeight ? 'failed' : undefined
                    },
                    {
                        label: '总功耗 ≤ ' + Math.round(CONTINUOUS_LIMIT_W) + 'W（80% 连续负载）',
                        done: step4Done,
                        active: !step4Done && !failed,
                        detail: step4Detail,
                        state: overPowerHard ? 'failed' : undefined
                    },
                    {
                        label: '预留 ≥ 2U 扩展空间',
                        done: step5Done,
                        active: !step5Done && !failed,
                        detail: step5Detail
                    }
                ];
                const allDone = steps.every((step) => step.done);
                const status = failed ? 'failed' : (allDone ? 'passed' : 'active');
                const score = failed ? 0 : (allDone ? 100 : null);
                const doneCount = steps.filter((step) => step.done).length;
                const summary = failed
                    ? '存在超限上架（超重或总功耗超过 ' + RACK_OPTIONS.powerLimitW + ' W 硬上限），属于不安全状态：请移除超限设备，或重置任务重新规划。'
                    : allDone
                        ? '必需设备、U 位、承重重心、80% 连续功耗与扩展空间约束全部满足，上架任务通过；风热告警需另行核对。'
                        : '当前完成 ' + doneCount + '/' + steps.length + ' 步；全部步骤达成后自动判定通过并计 100 分。';

                if (status === 'passed' && !state.missionPassed) {
                    state.missionPassed = true;
                    ctx.log('任务完成：RACK-01 标准 42U 业务机柜上架（100 分）', { code: 'PASS', level: 'ok' });
                    ctx.toast('任务完成：RACK-01 标准 42U 业务机柜上架', 'ok');
                } else if (status !== 'passed' && state.missionPassed) {
                    state.missionPassed = false;
                }

                const storageKg = typeById('storage').weightKg;
                const upsKg = typeById('ups').weightKg;
                return {
                    list: [{ id: MISSION_ID, title: 'RACK-01 标准 42U 业务机柜上架' }],
                    currentId: state.missionId,
                    title: 'RACK-01 标准 42U 业务机柜上架',
                    code: 'RACK-01',
                    objective: '在 ' + RACK_OPTIONS.heightU + 'U 机柜中完成 ' + REQUIRED_TYPES.length + ' 类 ' + REQUIRED_TOTAL
                        + ' 台必需设备的上架：U 位合法无冲突，总重不超过 ' + RACK_OPTIONS.weightLimitKg
                        + ' kg 且重设备中心位于下半部（≤ ' + CENTER_LIMIT_U + 'U），总功耗不超过 '
                        + integer(CONTINUOUS_LIMIT_W) + ' W（80% 连续负载），并预留至少 2U 扩展空间。',
                    steps: steps,
                    hints: [
                        '重设备下置：存储阵列（' + storageKg + 'kg）与 UPS（' + upsKg + 'kg）应位于下半部；几何中心 U 位 = 起始 U + (U 数 − 1) / 2，须 ≤ '
                            + CENTER_LIMIT_U + 'U（U1 为底部）。通用配置默认总重 ' + fixed(REQUIRED_WEIGHT_KG, 1) + ' kg，远低于 ' + RACK_OPTIONS.weightLimitKg + ' kg 上限。',
                        '快捷上架：选中设备后点击「自动上架」，系统从 U1 向上寻找连续空位；也可点击机柜立面任意 U 行设置起始 U 位。',
                        '调整重设备：点击机柜中的设备块，在检查器使用「上移 1U / 下移 1U」；若重设备位于上半部，向下移动直到中心 ≤ ' + CENTER_LIMIT_U + 'U。',
                        '功耗核算：通用配置默认功耗合计 ' + integer(REQUIRED_POWER_W) + ' W，低于 80% 连续负载线 ' + integer(CONTINUOUS_LIMIT_W)
                            + ' W；加装可选设备后仍需 ≤ ' + integer(CONTINUOUS_LIMIT_W) + ' W 才能通过，超过 ' + RACK_OPTIONS.powerLimitW
                            + ' W 硬上限会判定为不安全超载。',
                        '扩展空间：通用配置共占 ' + REQUIRED_U + 'U，完成后至少保留 2U 空位；可通过「清空机柜」或重置任务重新规划。'
                    ],
                    status: status,
                    score: score,
                    summary: summary,
                    onSelect: selectMission,
                    onReset: resetMission
                };
            }

            // -------------------------------------------------------------
            // Rendering (in place; no static control is rebuilt)
            // -------------------------------------------------------------

            function updatePaletteInfo(counts) {
                modelSelect.value = state.selectedTypeId;
                CATALOG.forEach((type) => {
                    const node = typeNodes[type.id];
                    if (!node) return;
                    const selected = type.id === state.selectedTypeId;
                    node.button.setAttribute('data-selected', selected ? 'true' : 'false');
                    node.button.setAttribute('aria-pressed', selected ? 'true' : 'false');
                    const placed = counts[type.id] || 0;
                    let label;
                    if (type.requiredQty > 0) {
                        label = placed >= type.requiredQty
                            ? '已齐 ' + placed + '/' + type.requiredQty
                            : placed + '/' + type.requiredQty + ' 必需';
                    } else {
                        label = placed > 0 ? '已装 ×' + placed : '可选';
                    }
                    node.countEl.textContent = label;
                    node.countEl.dataset.done = (type.requiredQty > 0 && placed >= type.requiredQty) ? 'true' : 'false';
                });
            }

            function updateTargetNote() {
                if (!targetNoteEl) return;
                H.clear(targetNoteEl);
                const type = typeById(state.selectedTypeId);
                let tone = 'info';
                let iconName = 'fa-solid fa-hand-pointer';
                let text;
                if (!type) {
                    text = '请先在设备目录中选择一种设备。';
                } else {
                    const check = validateSlot(type.id, state.startU, null);
                    if (check.ok) {
                        const center = state.startU + (type.sizeU - 1) / 2;
                        text = type.name + (type.role ? ' · ' + type.description : '') + ' → ' + rangeText(state.startU, type.sizeU)
                            + '（中心 ' + centerText(center) + '，' + type.weightKg + 'kg / ' + type.powerW
                            + 'W）。点击「上架到此 U 位」确认。';
                    } else {
                        tone = 'warn';
                        iconName = 'fa-solid fa-triangle-exclamation';
                        text = '当前起始 U 位不可用：' + check.reason;
                    }
                }
                targetNoteEl.setAttribute('data-tone', tone);
                targetNoteEl.appendChild(icon(iconName));
                targetNoteEl.appendChild(h('div', {}, text));
            }

            function updateRackRows(budget) {
                if (!rowEls.length) return;
                const type = typeById(state.selectedTypeId);
                const startU = state.startU;
                const startIsInt = startU != null && Number.isInteger(startU);
                const check = startIsInt && type ? validateSlot(state.selectedTypeId, startU, null) : { ok: false };
                const targetValid = Boolean(check.ok);
                const targetEnd = startIsInt && type
                    ? Math.min(RACK_OPTIONS.heightU, startU + type.sizeU - 1)
                    : null;
                for (let u = 1; u <= RACK_OPTIONS.heightU; u++) {
                    const row = rowEls[u];
                    if (!row) continue;
                    const inTarget = startIsInt && targetEnd != null && u >= startU && u <= targetEnd;
                    const isStart = startIsInt && u === startU;
                    const occupied = budget.occupancy[u - 1];
                    row.setAttribute('data-target', inTarget ? (targetValid ? 'true' : 'invalid') : 'none');
                    row.setAttribute('data-start', isStart ? 'true' : 'false');
                    row.setAttribute('aria-pressed', isStart ? 'true' : 'false');
                    row.setAttribute('aria-label', 'U' + u + '，'
                        + (occupied ? '已占用：' + occupied.name + '（' + rangeText(occupied.startU, occupied.sizeU) + '）' : '空闲')
                        + '，点击设为上架起始 U 位');
                    const dot = rightDots[u];
                    if (dot) dot.setAttribute('data-occupied', occupied ? 'true' : 'false');
                }
            }

            function renderOverlay() {
                if (!overlayEl) return;
                H.clear(overlayEl);
                const heightU = RACK_OPTIONS.heightU;
                state.placements.forEach((placement) => {
                    const type = configured(placement);
                    if (!type) return;
                    const endU = placement.startU + type.sizeU - 1;
                    const topRows = heightU - endU;
                    const topPct = (topRows / heightU) * 100;
                    const heightPct = (type.sizeU / heightU) * 100;
                    const selected = state.selectedUid === placement.uid;
                    const centerU = placement.startU + (type.sizeU - 1) / 2;
                    const isHeavy = type.weightKg >= HEAVY_KG;
                    const range = rangeText(placement.startU, type.sizeU);
                    const label = type.name + ' · ' + range + ' · ' + type.powerW + 'W';
                    const title = label + ' · ' + type.weightKg + 'kg · 中心 ' + centerText(centerU)
                        + (isHeavy ? '（重设备）' : '') + ' · ' + type.categoryLabel;
                    const children = type.sizeU === 1
                        ? [h('span', { class: 'elv-rack-item-line' },
                            h('strong', {}, type.name), ' ' + range + ' · ' + type.powerW + 'W')]
                        : [
                            h('span', { class: 'elv-rack-item-line' }, h('strong', {}, type.name)),
                            h('span', { class: 'elv-rack-item-meta' },
                                range + ' · ' + type.powerW + 'W · ' + type.weightKg + 'kg' + (isHeavy ? ' · 重' : ''))
                        ];
                    overlayEl.appendChild(h('button', {
                        type: 'button',
                        class: 'elv-rack-item',
                        'data-category': type.category,
                        'data-rack-item': String(placement.uid),
                        'data-uid': String(placement.uid),
                        'data-size': String(type.sizeU),
                        'data-selected': selected ? 'true' : 'false',
                        'data-heavy': isHeavy ? 'true' : 'false',
                        'aria-pressed': selected ? 'true' : 'false',
                        'aria-label': label + '，' + type.weightKg + 'kg，中心 ' + centerText(centerU)
                            + (isHeavy ? '，重设备' : '') + (selected ? '，已选中' : '，点击选中'),
                        title: title,
                        style: { top: topPct + '%', height: heightPct + '%' },
                        onclick: (event) => {
                            if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
                            selectPlacement(placement.uid);
                        }
                    }, children));
                });
            }

            function updateRackChrome(budget) {
                if (rackHeadSmall) {
                    rackHeadSmall.textContent = '已用 ' + budget.usedU + 'U · 空闲 ' + budget.freeU + 'U';
                }
                if (emptyHintEl) emptyHintEl.classList.toggle('elv-hidden', state.placements.length > 0);
            }

            function buildBarBlock(opts) {
                const pct = Math.max(0, Math.min(100, Number.isFinite(opts.pct) ? opts.pct : 0));
                const fill = h('div', { class: 'elv-progress-fill' });
                fill.style.width = pct + '%';
                if (opts.tone && opts.tone !== 'default') fill.dataset.tone = opts.tone;
                const progress = h('div', {
                    class: 'elv-progress',
                    role: 'progressbar',
                    'aria-valuemin': '0',
                    'aria-valuemax': '100',
                    'aria-valuenow': String(Math.round(pct)),
                    'aria-label': opts.label + '使用率'
                }, fill);
                const hasMarker = opts.markerPct != null;
                const track = h('div', { class: 'elv-rack-bar-track', 'data-marker': hasMarker ? 'true' : 'false' },
                    progress,
                    hasMarker ? h('span', {
                        class: 'elv-rack-marker',
                        style: { left: opts.markerPct + '%' },
                        'aria-hidden': 'true'
                    }) : null,
                    hasMarker && opts.markerLabel ? h('span', {
                        class: 'elv-rack-marker-label',
                        style: { left: opts.markerPct + '%' },
                        'aria-hidden': 'true'
                    }, opts.markerLabel) : null
                );
                return h('div', { class: 'elv-rack-bar-block' },
                    h('div', { class: 'elv-rack-bar-head' },
                        h('span', {}, opts.label),
                        h('strong', {}, opts.valueText)
                    ),
                    track,
                    opts.sub ? h('div', { class: 'elv-inline-note' }, opts.sub) : null
                );
            }

            function buildBudgetCard(budget) {
                const heightU = RACK_OPTIONS.heightU;
                const limitW = RACK_OPTIONS.powerLimitW;
                const limitKg = RACK_OPTIONS.weightLimitKg;
                const usedPct = (budget.usedU / heightU) * 100;
                const weightPct = (budget.totalWeightKg / limitKg) * 100;
                const powerPct = budget.powerPct;
                const overWeight = budget.totalWeightKg > limitKg + 1e-9;
                const overPower = budget.totalPowerW > limitW + 1e-9;
                const overCont = budget.totalPowerW > CONTINUOUS_LIMIT_W + 1e-9;
                const uTone = budget.usedU > heightU ? 'danger' : (budget.freeU < 2 ? 'warn' : 'ok');
                const weightTone = overWeight ? 'danger' : (budget.totalWeightKg > limitKg * 0.8 ? 'warn' : 'ok');
                const powerTone = overPower ? 'danger' : (overCont ? 'warn' : 'ok');
                const headroom = CONTINUOUS_LIMIT_W - budget.totalPowerW;
                const powerSub = headroom >= -1e-9
                    ? '80% 连续负载线 ' + integer(CONTINUOUS_LIMIT_W) + ' W：距连续线余量 ' + fixed(Math.max(0, headroom), 0) + ' W'
                    : '80% 连续负载线 ' + integer(CONTINUOUS_LIMIT_W) + ' W：已超出 ' + fixed(-headroom, 0) + ' W';

                const blocks = [
                    buildBarBlock({
                        label: 'U 位占用',
                        valueText: budget.usedU + ' U / ' + heightU + ' U（' + fixed(usedPct, 0) + '%）',
                        pct: usedPct,
                        tone: uTone,
                        sub: '空闲 ' + budget.freeU + ' U' + (budget.freeU < 2 ? ' · 不足 2U 扩展余量' : ' · 扩展余量 ≥ 2U')
                    }),
                    buildBarBlock({
                        label: '总重量',
                        valueText: fixed(budget.totalWeightKg, 1) + ' kg / ' + limitKg + ' kg（' + fixed(weightPct, 1) + '%）',
                        pct: weightPct,
                        tone: weightTone,
                        sub: '静载上限 ' + limitKg + ' kg · 上半部重量 ' + fixed(budget.topHalfWeightKg, 1) + ' kg'
                    }),
                    buildBarBlock({
                        label: '总功耗',
                        valueText: fixed(budget.totalPowerW, 0) + ' W / ' + limitW + ' W（' + fixed(powerPct, 1) + '%）',
                        pct: powerPct,
                        tone: powerTone,
                        markerPct: Core.CONTINUOUS_DERATE * 100,
                        markerLabel: '80% 连续线',
                        sub: powerSub
                    })
                ];

                const heat = h('div', { class: 'elv-rack-heat' },
                    h('div', { class: 'elv-rack-stat' },
                        h('span', { class: 'elv-rack-stat-label' }, '显热负荷'),
                        h('span', { class: 'elv-rack-stat-value' }, integer(budget.btuH), h('small', {}, ' BTU/h')),
                        h('span', { class: 'elv-rack-stat-sub' }, 'W × 3.412')
                    ),
                    h('div', { class: 'elv-rack-stat' },
                        h('span', { class: 'elv-rack-stat-label' }, '所需风量 · ΔT ' + RACK_OPTIONS.tempRiseC + '°C'),
                        h('span', { class: 'elv-rack-stat-value' }, fixed(budget.requiredCfm, 1), h('small', {}, ' CFM')),
                        h('span', { class: 'elv-rack-stat-sub' }, '1.755 × W / ΔT')
                    )
                );

                return H.card('电热与容量预算', null,
                    blocks[0], blocks[1], blocks[2], heat,
                    h('div', { class: 'elv-inline-note' },
                        '所需风量是按 ΔT = ' + RACK_OPTIONS.tempRiseC + '°C 估算的预算值。实际模拟风量、回流和热点见「风向与温度」。')
                );
            }

            function collectAdvisories(budget) {
                const list = [];
                state.placements.forEach((placement) => {
                    const type = configured(placement);
                    if (!type || type.weightKg < HEAVY_KG) return;
                    const center = placement.startU + (type.sizeU - 1) / 2;
                    if (center > CENTER_LIMIT_U) {
                        list.push({
                            severity: 'warn',
                            code: 'RACK-HEAVY',
                            text: '重设备「' + type.name + '」（' + type.weightKg + 'kg）中心位于 ' + centerText(center)
                                + '，处于上半部；建议下置，使中心 ≤ ' + CENTER_LIMIT_U + 'U'
                        });
                    }
                });
                if (state.placements.length > 0 && budget.freeU < 2) {
                    list.push({
                        severity: 'warn',
                        code: 'RACK-SPACE',
                        text: '剩余扩展空间仅 ' + budget.freeU + 'U，建议预留 ≥ 2U 扩展位'
                    });
                }
                return list;
            }

            function buildWarningsCard(budget, advisories) {
                const rows = [];
                (budget.errors || []).forEach((message) => rows.push({ severity: 'danger', text: keyOfError(message) }));
                (budget.warnings || []).forEach((warning) => rows.push({
                    severity: warning.severity === 'danger' ? 'danger' : 'warn',
                    text: warning.text
                }));
                advisories.forEach((item) => rows.push({ severity: item.severity === 'danger' ? 'danger' : 'warn', text: item.text }));

                const count = rows.length;
                const tone = count === 0 ? 'ok' : (rows.some(row => row.severity === 'danger') ? 'danger' : 'warn');
                const body = count
                    ? h('div', { class: 'elv-rack-warnings' },
                        rows.map((row) => H.callout(row.severity === 'danger' ? 'danger' : 'warn', row.text)))
                    : H.callout('ok', state.placements.length
                        ? 'U 位、承重、供电、重心与扩展空间检查全部通过。'
                        : '尚未上架设备：选择设备类型与起始 U 位后开始规划。');

                return H.card('告警与约束', pill(count ? count + ' 项' : '无告警', tone), body,
                    h('div', { class: 'elv-inline-note' },
                        '硬上限：承重 ' + RACK_OPTIONS.weightLimitKg + ' kg · 供电 ' + RACK_OPTIONS.powerLimitW
                        + ' W；软上限：80% 连续负载 ' + integer(CONTINUOUS_LIMIT_W) + ' W。')
                );
            }

            function buildInspector(thermal) {
                const placement = selectedPlacement();
                if (placement) {
                    const type = configured(placement);
                    const center = placement.startU + (type.sizeU - 1) / 2;
                    const isHeavy = type.weightKg >= HEAVY_KG;
                    const lower = center <= CENTER_LIMIT_U;
                    let positionText = lower ? '位于下半部' : '位于上半部';
                    if (isHeavy) {
                        positionText = lower ? '重设备 · 位于下半部（合格）' : '重设备 · 位于上半部（建议下置）';
                    }
                    const rows = thermal.rows.filter(row => row.item && row.item.uid === placement.uid);
                    const flow = rows.reduce((sum, row) => sum + row.cfm, 0);
                    const peak = key => fixed(Math.max(...rows.map(row => row[key])), 1);
                    return H.card('检查器 · 已上架设备', pill(type.categoryLabel, 'accent'),
                        h('div', { class: 'elv-rack-insp-head' },
                            h('span', { class: 'elv-rack-cat-swatch', 'data-category': type.category, 'aria-hidden': 'true' }),
                            h('span', { class: 'elv-rack-insp-name' }, type.name),
                            h('span', { class: 'elv-rack-insp-range' }, rangeText(placement.startU, type.sizeU))
                        ),
                        h('div', { class: 'elv-inline-note' }, type.description),
                        H.kv('占用 U 位', rangeText(placement.startU, type.sizeU) + '（' + type.sizeU + 'U）'),
                        H.kv('中心 U 位', centerText(center)),
                        H.kv('重量 / 功耗', type.weightKg + ' kg / ' + type.powerW + ' W'),
                        H.kv('位置判定', positionText),
                        placement.config && H.kv('设备风量', (flow < 0 ? '后→前 ' : '前→后 ') + fixed(Math.abs(flow), 1) + ' CFM'),
                        placement.config && H.kv('进 / 排风侧最高温', peak('inletC') + ' / ' + peak('outletC') + ' °C'),
                        buildConfig(placement),
                        h('div', { class: 'elv-rack-insp-actions' },
                            h('button', {
                                type: 'button',
                                class: 'elv-btn elv-btn-sm',
                                'data-rack-act': 'up',
                                'data-uid': String(placement.uid),
                                onclick: () => moveSelected(1)
                            }, icon('fa-solid fa-arrow-up'), '上移 1U'),
                            h('button', {
                                type: 'button',
                                class: 'elv-btn elv-btn-sm',
                                'data-rack-act': 'down',
                                'data-uid': String(placement.uid),
                                onclick: () => moveSelected(-1)
                            }, icon('fa-solid fa-arrow-down'), '下移 1U'),
                            h('button', {
                                type: 'button',
                                class: 'elv-btn elv-btn-sm elv-btn-danger',
                                'data-rack-act': 'remove',
                                'data-uid': String(placement.uid),
                                onclick: () => removePlacement(placement.uid)
                            }, icon('fa-solid fa-trash-can'), '移除')
                        ),
                        h('div', { class: 'elv-inline-note' },
                            '上移 1U = 起始 U 位 +1（靠近顶部 U' + RACK_OPTIONS.heightU + '）；下移 1U = 起始 U 位 −1。'
                            + (isHeavy ? '重设备（≥' + HEAVY_KG + 'kg）中心应 ≤ ' + CENTER_LIMIT_U + 'U。' : ''))
                    );
                }

                const type = typeById(state.selectedTypeId);
                if (!type) {
                    return H.card('检查器 · 待上架设备', null,
                        h('div', { class: 'elv-empty' }, '未选择设备'));
                }
                const check = validateSlot(type.id, state.startU, null);
                const counts = countByType();
                const placedCount = counts[type.role || type.id] || 0;
                const center = state.startU != null && Number.isFinite(state.startU)
                    ? state.startU + (type.sizeU - 1) / 2
                    : null;
                const required = typeById(type.role || type.id);
                const reqText = required.requiredQty > 0
                    ? required.name + ' ×' + required.requiredQty + '（已上架 ' + placedCount + '）'
                    : '可选（已上架 ' + placedCount + '）';
                return H.card('检查器 · 待上架设备', pill(type.categoryLabel, 'accent'),
                    h('div', { class: 'elv-rack-insp-head' },
                        h('span', { class: 'elv-rack-cat-swatch', 'data-category': type.category, 'aria-hidden': 'true' }),
                        h('span', { class: 'elv-rack-insp-name' }, type.name),
                        h('span', { class: 'elv-rack-insp-range' }, check.ok ? rangeText(state.startU, type.sizeU) : '待定')
                    ),
                    h('div', { class: 'elv-inline-note' }, type.description),
                    H.kv('类别', type.categoryLabel),
                    H.kv('尺寸 / 重量', type.sizeU + 'U / ' + type.weightKg + ' kg'),
                    H.kv('功耗', type.powerW + ' W'),
                    H.kv('中心 U 位', check.ok ? centerText(center) : (center != null && Number.isFinite(center) ? centerText(center) : '—')),
                    H.kv('任务需求', reqText),
                    check.ok
                        ? H.callout('info', '目标 ' + rangeText(state.startU, type.sizeU) + ' 可用：点击「上架到此 U 位」完成上架。')
                        : H.callout('warn', check.reason),
                    h('div', { class: 'elv-inline-note' },
                        '点击机柜立面任意 U 行可设置起始 U 位，或使用「自动上架」。')
                );
            }

            function updateSideCards(budget, advisories, thermal, keepEditor) {
                // 数字输入失焦时不能移除正在操作的控件，否则下一次点击或 Tab 会丢失。
                const inspector = buildInspector(thermal);
                if (keepEditor) {
                    const old = sideEl.firstChild;
                    const values = inspector.querySelectorAll('.elv-kv');
                    old.querySelectorAll('.elv-kv').forEach((kv, i) => kv.replaceWith(values[i]));
                    while (sideEl.lastChild !== old) sideEl.lastChild.remove();
                } else sideEl.replaceChildren(inspector);
                sideEl.appendChild(buildBudgetCard(budget));
                sideEl.appendChild(buildWarningsCard(budget, advisories));
            }

            function updateInstruments(budget, thermal) {
                const limitW = RACK_OPTIONS.powerLimitW;
                const limitKg = RACK_OPTIONS.weightLimitKg;
                const overWeight = budget.totalWeightKg > limitKg + 1e-9;
                const overPower = budget.totalPowerW > limitW + 1e-9;
                const overCont = budget.totalPowerW > CONTINUOUS_LIMIT_W + 1e-9;
                ctx.setInstruments(H.meters([
                    { label: '最高进风', value: thermal.hottest ? fixed(thermal.hottest.inletC, 1) : '—', unit: '°C',
                        tone: thermal.hottest && thermal.hottest.inletC > 27 ? 'warn' : 'default',
                        sub: thermal.hottest ? 'U' + thermal.hottest.u + ' · 目标 ≤ 27°C' : '无发热设备' },
                    { label: '空位回流', value: fixed(thermal.gapReturnCfm, 1), unit: 'CFM', sub: '后门侧 → 前门侧' },
                    {
                        label: 'U 位占用',
                        value: String(budget.usedU),
                        unit: 'U',
                        icon: 'fa-solid fa-server',
                        tone: budget.freeU < 2 ? 'warn' : 'accent',
                        sub: '空闲 ' + budget.freeU + ' U / ' + RACK_OPTIONS.heightU + ' U'
                    },
                    {
                        label: '总重量',
                        value: fixed(budget.totalWeightKg, 1),
                        unit: 'kg',
                        icon: 'fa-solid fa-weight-hanging',
                        tone: overWeight ? 'danger' : (budget.totalWeightKg > limitKg * 0.8 ? 'warn' : (budget.totalWeightKg > 0 ? 'ok' : 'default')),
                        sub: '上限 ' + limitKg + ' kg'
                    },
                    {
                        label: '总功耗',
                        value: integer(budget.totalPowerW),
                        unit: 'W',
                        icon: 'fa-solid fa-bolt',
                        tone: overPower ? 'danger' : (overCont ? 'warn' : (budget.totalPowerW > 0 ? 'ok' : 'default')),
                        sub: '上限 ' + limitW + ' W · 连续 ' + integer(CONTINUOUS_LIMIT_W) + ' W'
                    },
                    {
                        label: '散热负荷',
                        value: integer(budget.btuH),
                        unit: 'BTU/h',
                        icon: 'fa-solid fa-temperature-high',
                        tone: 'default',
                        sub: '= 功耗 × 3.412'
                    },
                    {
                        label: '所需风量',
                        value: fixed(budget.requiredCfm, 1),
                        unit: 'CFM',
                        icon: 'fa-solid fa-fan',
                        tone: 'default',
                        sub: 'ΔT = ' + RACK_OPTIONS.tempRiseC + ' °C · 充分混合'
                    }
                ]));
            }

            function updateStatusAndBadges(budget, advisories, geomErrs) {
                const limitW = RACK_OPTIONS.powerLimitW;
                const limitKg = RACK_OPTIONS.weightLimitKg;
                const overPower = budget.totalPowerW > limitW + 1e-9;
                const overWeight = budget.totalWeightKg > limitKg + 1e-9;
                const overCont = budget.totalPowerW > CONTINUOUS_LIMIT_W + 1e-9;
                const hasErrors = (budget.errors || []).length > 0 || geomErrs.length > 0;
                const hasWarn = (budget.warnings || []).length > 0 || advisories.length > 0;
                const powerTone = overPower ? 'danger' : (overCont ? 'warn' : 'ok');
                const weightTone = overWeight ? 'danger' : (budget.totalWeightKg > limitKg * 0.8 ? 'warn' : 'ok');

                ctx.setBadges([
                    { text: 'EIA-310 · ' + RACK_OPTIONS.heightU + 'U', tone: 'accent', icon: 'fa-solid fa-server' },
                    {
                        text: '占用 ' + budget.usedU + '/' + RACK_OPTIONS.heightU + 'U',
                        tone: budget.freeU < 2 ? 'warn' : 'default',
                        icon: 'fa-solid fa-layer-group'
                    },
                    { text: '总重 ' + fixed(budget.totalWeightKg, 1) + ' kg', tone: weightTone, icon: 'fa-solid fa-weight-hanging' },
                    { text: '功耗 ' + integer(budget.totalPowerW) + ' W', tone: powerTone, icon: 'fa-solid fa-bolt' },
                    { text: '散热 ' + integer(budget.btuH) + ' BTU/h', tone: 'default', icon: 'fa-solid fa-temperature-high' }
                ]);

                let status;
                if (overPower || overWeight || hasErrors) status = { text: '机柜超限', tone: 'danger' };
                else if (advisories.some(item => item.severity === 'danger')) status = { text: '风道过热', tone: 'danger' };
                else if (hasWarn) status = { text: '存在告警', tone: 'warn' };
                else if (!state.placements.length) status = { text: '待上架', tone: 'idle' };
                else status = { text: '预算合规', tone: 'safe' };
                ctx.setStatus(status);
            }

            function refresh(keepEditor = false) {
                if (!alive) return;
                const budget = computeBudget();
                const geomErrs = geometryErrors();
                const counts = countByType();
                const advisories = collectAdvisories(budget);
                const thermal = Core.rackThermal(budget, state.climate, ctx.engine.solveLinear);
                showThermal(thermal);
                if (thermal.rows.some(row => Math.max(row.frontC, row.rearC) > 70)) {
                    advisories.push({ severity: 'danger', text: '风道温度超出模型适用范围，请降低负载或改善散热。' });
                }
                if (thermal.hottest && thermal.hottest.inletC > 27) advisories.push({ severity: 'warn',
                    text: 'U' + thermal.hottest.u + ' 进风 ' + fixed(thermal.hottest.inletC, 1) + ' °C，超过 27°C 实验目标。' });
                updatePaletteInfo(counts);
                updateTargetNote();
                updateRackRows(budget);
                renderOverlay();
                updateRackChrome(budget);
                updateSideCards(budget, advisories, thermal, keepEditor);
                updateInstruments(budget, thermal);
                updateStatusAndBadges(budget, advisories, geomErrs);
                ctx.setMission(buildMission(budget, geomErrs));
            }

            // -------------------------------------------------------------
            // Mount
            // -------------------------------------------------------------

            root.appendChild(buildCatalogCard());
            root.appendChild(buildClimate());

            const split = h('div', { class: 'elv-split' });
            sideEl = h('div', { class: 'elv-rack-side' });
            split.appendChild(buildRackCard());
            split.appendChild(sideEl);
            root.appendChild(split);

            ctx.setTitle('机柜规划 · 42U 上架与风热模拟', '选择品牌型号上架，切换「风向与温度」检查每个 U 位。');
            ctx.setBadges([{ text: 'EIA-310 · ' + RACK_OPTIONS.heightU + 'U', tone: 'accent', icon: 'fa-solid fa-server' }]);
            ctx.setStatus({ text: '待上架', tone: 'idle' });
            ctx.setNotes(NOTES);
            ctx.onEngineReady((status) => {
                ctx.log('物理引擎就绪：' + (status === 'wasm' ? 'Rust WASM 核心' : 'JS 回退核心')
                    + '；机柜预算由共享 Core.rackBudget / findFreeRackSlot 核算', {
                    code: 'ENGINE',
                    level: status === 'wasm' ? 'ok' : 'warn'
                });
            });

            refresh();

            return {
                destroy() {
                    alive = false;
                }
            };
        }
    });
})();
