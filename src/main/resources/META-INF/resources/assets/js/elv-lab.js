/**
 * ELV Lab UI framework.
 *
 * Owns the bench shell lifecycle: module tabs, mission bar/panel, instrument
 * panel, event log, notes, transport/status, theme hooks and per-module
 * cleanup. Domain modules call `WindBlogElvLab.registerModule(def)` and get a
 * context (`ctx`) with DOM helpers plus `setInstruments`, `setMission`,
 * `setNotes`, `log`, `setStatus`, `onCleanup`, `onThemeChange`, `storage`.
 *
 * All DOM is built with createElement/createElementNS/textContent — never
 * innerHTML — so the site's Trusted Types policy cannot strip SVG attributes.
 */
(function (root) {
    'use strict';

    if (!root || !root.document) return;

    const SVG_NS = 'http://www.w3.org/2000/svg';
    const SVG_TAGS = new Set([
        'svg', 'g', 'path', 'line', 'polyline', 'polygon', 'rect', 'circle',
        'ellipse', 'text', 'tspan', 'defs', 'use', 'marker', 'pattern', 'symbol',
        'lineargradient', 'radialgradient', 'stop', 'clippath', 'mask', 'image',
        'foreignobject', 'title'
    ]);
    const STORAGE_PREFIX = 'windblog.elvSim.v1.';
    const MAX_LOG_ENTRIES = 240;

    // ---------------------------------------------------------------------
    // DOM builders (Trusted-Types-safe; no innerHTML)
    // ---------------------------------------------------------------------

    function appendChild(parent, child, svgMode) {
        if (child == null || child === false || child === true) return;
        if (Array.isArray(child)) {
            child.forEach((item) => appendChild(parent, item, svgMode));
            return;
        }
        if (typeof child === 'object' && child.nodeType) {
            parent.appendChild(child);
            return;
        }
        parent.appendChild(root.document.createTextNode(String(child)));
    }

    function build(tag, attrs, children, svgMode) {
        const name = String(tag);
        const isSvg = svgMode || SVG_TAGS.has(name.toLowerCase());
        const el = isSvg
            ? root.document.createElementNS(SVG_NS, name)
            : root.document.createElement(name);
        const a = attrs || {};
        Object.keys(a).forEach((key) => {
            const value = a[key];
            if (value == null || value === false) return;
            if (key === 'class') {
                el.setAttribute('class', value);
                return;
            }
            if (key === 'style') {
                if (typeof value === 'string') {
                    el.style.cssText = value;
                } else if (value && typeof value === 'object') {
                    Object.keys(value).forEach((prop) => {
                        el.style[prop] = value[prop];
                    });
                }
                return;
            }
            if (key === 'dataset') {
                Object.keys(value).forEach((prop) => {
                    el.dataset[prop] = value[prop];
                });
                return;
            }
            if (key === 'text') {
                el.textContent = value;
                return;
            }
            if (key.length > 2 && key.slice(0, 2) === 'on' && typeof value === 'function') {
                el.addEventListener(key.slice(2).toLowerCase(), value);
                return;
            }
            if (value === true) {
                el.setAttribute(key, '');
                return;
            }
            el.setAttribute(key, String(value));
        });
        appendChild(el, children, isSvg);
        if (!isSvg && a) {
            if ('value' in a && a.value != null && ('value' in el)) {
                try { el.value = a.value; } catch (_) {}
            }
            if ('checked' in a && ('checked' in el)) el.checked = Boolean(a.checked);
            if ('disabled' in a && ('disabled' in el)) el.disabled = Boolean(a.disabled);
        }
        return el;
    }

    /** Builds HTML (or <svg> when the tag is svg). */
    function h(tag, attrs, ...children) {
        return build(tag, attrs, children, false);
    }

    /** Builds SVG elements explicitly (children inherit SVG namespace). */
    function s(tag, attrs, ...children) {
        return build(tag, attrs, children, true);
    }

    function clear(el) {
        if (!el) return;
        while (el.firstChild) el.removeChild(el.firstChild);
    }

    function icon(name, extraClass) {
        return h('i', { class: (name || 'fa-solid fa-circle') + (extraClass ? ' ' + extraClass : ''), 'aria-hidden': 'true' });
    }

    // ---------------------------------------------------------------------
    // Formatting helpers
    // ---------------------------------------------------------------------

    function fixed(value, digits) {
        const d = digits == null ? 2 : digits;
        if (!Number.isFinite(Number(value))) return '—';
        return Number(value).toFixed(d);
    }

    function integer(value) {
        if (!Number.isFinite(Number(value))) return '—';
        return Math.round(Number(value)).toLocaleString('zh-CN');
    }

    function fmtPower(watts) {
        const w = Number(watts);
        if (!Number.isFinite(w)) return '—';
        if (Math.abs(w) >= 1000) return (w / 1000).toFixed(2) + ' kW';
        return w.toFixed(0) + ' W';
    }

    function fmtEnergy(wh) {
        const v = Number(wh);
        if (!Number.isFinite(v)) return '—';
        if (Math.abs(v) >= 1000) return (v / 1000).toFixed(2) + ' kWh';
        return v.toFixed(0) + ' Wh';
    }

    function fmtDuration(seconds) {
        const sec = Math.max(0, Number(seconds) || 0);
        if (sec < 60) return Math.round(sec) + ' s';
        if (sec < 3600) {
            const m = Math.floor(sec / 60);
            const s = Math.round(sec % 60);
            return m + ' min' + (s ? ' ' + s + ' s' : '');
        }
        const hours = Math.floor(sec / 3600);
        const mins = Math.round((sec % 3600) / 60);
        return hours + ' h' + (mins ? ' ' + mins + ' min' : '');
    }

    function timestamp(date) {
        const d = date || new Date();
        const pad = (n) => String(n).padStart(2, '0');
        return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
    }

    function escapeLabel(value) {
        return String(value == null ? '' : value);
    }

    // ---------------------------------------------------------------------
    // Reusable UI factories
    // ---------------------------------------------------------------------

    function pill(text, tone, iconName) {
        return h('span', { class: 'elv-chip', 'data-tone': tone || 'default' }, iconName ? icon(iconName) : null, text);
    }

    function led(tone) {
        return h('span', { class: 'elv-led', 'data-tone': tone || 'off', 'aria-hidden': 'true' });
    }

    function callout(tone, text, iconName) {
        const icons = { info: 'fa-solid fa-circle-info', ok: 'fa-solid fa-circle-check', warn: 'fa-solid fa-triangle-exclamation', danger: 'fa-solid fa-triangle-exclamation' };
        return h('div', { class: 'elv-callout', 'data-tone': tone || 'info' },
            icon(iconName || icons[tone || 'info'] || icons.info),
            h('div', {}, text)
        );
    }

    function meterCard(item) {
        return h('div', { class: 'elv-meter', 'data-tone': item.tone || 'default' },
            h('div', { class: 'elv-meter-label' }, item.icon ? icon(item.icon) : null, item.label),
            h('div', { class: 'elv-meter-value' },
                h('span', {}, item.value),
                item.unit ? h('span', { class: 'elv-meter-unit' }, item.unit) : null
            ),
            item.sub ? h('div', { class: 'elv-meter-sub' }, item.sub) : null
        );
    }

    function meters(items) {
        return h('div', { class: 'elv-meters' }, (items || []).map(meterCard));
    }

    function card(title, titleRight, ...children) {
        return h('div', { class: 'elv-card' },
            title ? h('div', { class: 'elv-card-title' }, h('span', {}, title), titleRight || null) : null,
            ...children
        );
    }

    function kv(label, value) {
        return h('div', { class: 'elv-kv' }, h('span', {}, label), h('span', {}, value));
    }

    function field(label, control, hint) {
        return h('div', { class: 'elv-field' },
            h('label', {}, label),
            control,
            hint ? h('div', { class: 'elv-field-hint' }, hint) : null
        );
    }

    function selectField(opts) {
        const options = (opts.options || []).map((option) =>
            h('option', { value: option.value, selected: String(option.value) === String(opts.value) }, option.label)
        );
        const select = h('select', { class: 'elv-select', 'aria-label': opts.label, onchange: (event) => opts.onChange && opts.onChange(event.target.value, event) }, options);
        select.value = String(opts.value);
        return {
            el: field(opts.label, select, opts.hint),
            select
        };
    }

    function rangeField(opts) {
        const format = typeof opts.format === 'function'
            ? opts.format
            : (v) => String(v) + (opts.unit ? ' ' + opts.unit : '');
        const valueEl = h('span', { class: 'elv-field-value' }, format(opts.value));
        const input = h('input', {
            class: 'elv-range',
            type: 'range',
            min: opts.min,
            max: opts.max,
            step: opts.step == null ? 1 : opts.step,
            value: opts.value,
            'aria-label': opts.label
        });
        input.value = String(opts.value);
        input.addEventListener('input', () => {
            const v = Number(input.value);
            valueEl.textContent = format(v);
            if (opts.onInput) opts.onInput(v);
        });
        const head = h('div', { class: 'elv-field-head' }, h('label', {}, opts.label), valueEl);
        return {
            el: h('div', { class: 'elv-field' }, head, input, opts.hint ? h('div', { class: 'elv-field-hint' }, opts.hint) : null),
            input,
            valueEl,
            setValue(v) {
                input.value = String(v);
                valueEl.textContent = format(v);
            },
            setDisabled(flag) {
                input.disabled = Boolean(flag);
            }
        };
    }

    function toggleField(opts) {
        const input = h('input', { type: 'checkbox', checked: Boolean(opts.checked), disabled: Boolean(opts.disabled) });
        input.addEventListener('change', () => opts.onChange && opts.onChange(input.checked));
        const el = h('label', { class: 'elv-switch' },
            input,
            h('span', { class: 'elv-switch-track', 'aria-hidden': 'true' }),
            opts.label ? h('span', {}, opts.label) : null
        );
        return { el, input };
    }

    function segmented(items, active, onChange, ariaLabel) {
        return h('div', { class: 'elv-seg', role: 'group', 'aria-label': ariaLabel || '视图切换' },
            (items || []).map((item) => h('button', {
                type: 'button',
                class: 'elv-seg-btn',
                'data-active': item.value === active ? 'true' : 'false',
                'aria-pressed': item.value === active ? 'true' : 'false',
                onclick: () => onChange && onChange(item.value)
            }, item.icon ? icon(item.icon) : null, item.label))
        );
    }

    function swatch(colorId, info) {
        const sw = h('span', { class: 'elv-swatch' + (info && info.stripe ? ' elv-swatch-stripe' : ''), style: { backgroundColor: colorId || (info && info.color) || '#64748b' } });
        return sw;
    }

    // ---------------------------------------------------------------------
    // Module registry
    // ---------------------------------------------------------------------

    const modules = new Map();

    function registerModule(def) {
        if (!def || !def.id || typeof def.mount !== 'function') {
            throw new Error('registerModule requires {id, mount}');
        }
        modules.set(def.id, def);
    }

    function getModules() {
        return Array.from(modules.values());
    }

    // ---------------------------------------------------------------------
    // App mount
    // ---------------------------------------------------------------------

    function mountApp(rootEl) {
        if (!rootEl) return null;
        if (rootEl.__elvLabController && typeof rootEl.__elvLabController.unmount === 'function') {
            try { rootEl.__elvLabController.unmount(); } catch (_) {}
        }
        const engine = root.WindBlogElvEngine || null;
        const core = root.WindBlogElvCore || null;
        if (!core || !engine) {
            rootEl.appendChild(h('div', { class: 'elv-noscript' }, '仿真引擎未加载：请确认页面资源加载完整后重试。'));
            return null;
        }

        const el = {
            moduleTabs: rootEl.querySelector('#elvModuleTabs'),
            missionBar: rootEl.querySelector('#elvMissionBar'),
            stageTitle: rootEl.querySelector('#elvStageTitle'),
            stageSubtitle: rootEl.querySelector('#elvStageSubtitle'),
            stageBadges: rootEl.querySelector('#elvStageBadges'),
            stageHost: rootEl.querySelector('#elvStageHost'),
            sideTabs: rootEl.querySelector('#elvSideTabs'),
            panels: {
                meters: rootEl.querySelector('#elvPanelMeters'),
                mission: rootEl.querySelector('#elvPanelMission'),
                log: rootEl.querySelector('#elvPanelLog'),
                notes: rootEl.querySelector('#elvPanelNotes')
            },
            engineBadge: rootEl.querySelector('#elvEngineBadge') || (root.document && root.document.getElementById ? root.document.getElementById('elvEngineBadge') : null),
            statusBadge: rootEl.querySelector('#elvStatusBadge'),
            statusText: rootEl.querySelector('#elvStatusText'),
            resetBtn: rootEl.querySelector('#elvResetBtn'),
            helpBtn: rootEl.querySelector('#elvHelpBtn')
        };
        if (!el.moduleTabs || !el.stageHost || !el.panels.meters) {
            return null;
        }

        const state = {
            mounted: true,
            currentId: null,
            instance: null,
            context: null,
            cleanups: [],
            themeCallbacks: [],
            frameworkCleanups: [],
            sideTab: 'meters',
            log: [],
            mission: null,
            notes: [],
            toastHost: null,
            toastTimers: new Set()
        };

        function bind(target, type, handler) {
            if (!target) return;
            target.addEventListener(type, handler);
            state.frameworkCleanups.push(() => {
                try { target.removeEventListener(type, handler); } catch (_) {}
            });
        }

        // --- engine badge & ready listeners --------------------------------
        function updateEngineBadge(status) {
            const badge = el.engineBadge;
            if (!badge) return;
            const text = badge.querySelector('span');
            const glyph = badge.querySelector('i');
            let label = '物理引擎加载中…';
            let tone = 'loading';
            if (status === 'wasm') {
                label = 'Rust WASM 物理引擎';
                tone = 'wasm';
            } else if (status === 'fallback') {
                label = 'JS 回退引擎';
                tone = 'fallback';
            }
            badge.dataset.tone = tone;
            if (glyph) glyph.className = status === 'loading' ? 'fa-solid fa-circle-notch fa-spin' : 'fa-solid fa-microchip';
            if (text) text.textContent = label;
        }

        updateEngineBadge(engine.status);
        const engineReadyUnsub = engine.onReady((status) => updateEngineBadge(status));
        state.frameworkCleanups.push(engineReadyUnsub);
        engine.init().catch(() => {});

        // --- side tabs -----------------------------------------------------
        function setSideTab(name) {
            state.sideTab = name;
            if (el.sideTabs) {
                Array.from(el.sideTabs.querySelectorAll('[data-elv-side-tab]')).forEach((btn) => {
                    const key = btn.getAttribute('data-elv-side-tab');
                    const selected = key === name;
                    btn.tabIndex = selected ? 0 : -1;
                    btn.id = 'elvTab-' + key;
                    btn.setAttribute('aria-controls', el.panels[key].id);
                    el.panels[key].setAttribute('aria-labelledby', btn.id);
                    el.panels[key].tabIndex = 0;
                    btn.setAttribute('aria-selected', selected ? 'true' : 'false');
                    btn.setAttribute('data-active', selected ? 'true' : 'false');
                });
            }
            Object.keys(el.panels).forEach((key) => {
                const panel = el.panels[key];
                if (!panel) return;
                panel.classList.toggle('elv-hidden', key !== name);
            });
            if (name === 'log') scrollLogToBottom();
        }
        function openSideTab(name) {
            setSideTab(name);
            const tab = el.sideTabs.querySelector('[aria-selected="true"]');
            tab.focus({ preventScroll: true });
            if (root.matchMedia('(max-width: 1099px)').matches) {
                el.sideTabs.scrollIntoView({ block: 'start' });
            }
        }
        const back = rootEl.querySelector('#elvReturnBtn');
        if (back) bind(back, 'click', () => {
            const stage = rootEl.querySelector('#elvStage');
            stage.focus({ preventScroll: true });
            stage.scrollIntoView({ block: 'start' });
        });
        if (el.sideTabs) {
            bind(el.sideTabs, 'click', (event) => {
                const btn = event.target.closest ? event.target.closest('[data-elv-side-tab]') : null;
                if (!btn) return;
                setSideTab(btn.getAttribute('data-elv-side-tab'));
            });
        }

        // --- optional per-module event hooks -------------------------------
        const themeHandler = () => {
            const callbacks = state.themeCallbacks.slice();
            callbacks.forEach((cb) => {
                try { cb(); } catch (error) { console.error('[ELV Lab] theme callback failed', error); }
            });
        };
        root.addEventListener('windblog:theme-change', themeHandler);
        state.frameworkCleanups.push(() => root.removeEventListener('windblog:theme-change', themeHandler));

        // --- status / badges / title ---------------------------------------
        function setStatus(status) {
            const data = status || {};
            const tone = data.tone || 'idle';
            if (el.statusBadge) el.statusBadge.dataset.tone = tone;
            if (el.statusText) el.statusText.textContent = data.text || '待机';
        }

        function setTitle(title, subtitle) {
            if (el.stageTitle) el.stageTitle.textContent = title || '';
            if (el.stageSubtitle) el.stageSubtitle.textContent = subtitle || '';
            if (el.stageSubtitle) el.stageSubtitle.classList.toggle('elv-hidden', !subtitle);
        }

        function setBadges(list) {
            if (!el.stageBadges) return;
            clear(el.stageBadges);
            (list || []).forEach((badge) => {
                if (!badge) return;
                if (badge.nodeType) {
                    el.stageBadges.appendChild(badge);
                    return;
                }
                el.stageBadges.appendChild(pill(typeof badge === 'string' ? badge : badge.text, badge.tone, badge.icon));
            });
        }

        // --- instruments ---------------------------------------------------
        function setInstruments(nodes) {
            const panel = el.panels.meters;
            if (!panel) return;
            clear(panel);
            if (nodes == null) {
                panel.appendChild(h('div', { class: 'elv-empty' }, '暂无读数'));
                return;
            }
            const list = Array.isArray(nodes) ? nodes : [nodes];
            list.forEach((node) => {
                if (node == null) return;
                if (node.nodeType) panel.appendChild(node);
                else panel.appendChild(h('div', { class: 'elv-inline-note' }, String(node)));
            });
        }

        // --- mission rendering ---------------------------------------------
        function deriveStepState(step) {
            if (step.state) return step.state;
            if (step.done) return 'done';
            if (step.active) return 'active';
            return 'pending';
        }

        function missionProgress(mission) {
            const steps = mission.steps || [];
            const done = steps.filter((step) => deriveStepState(step) === 'done').length;
            const total = steps.length;
            return { done, total, pct: total ? Math.round((done / total) * 100) : 0 };
        }

        function missionStatusLabel(status) {
            if (status === 'passed') return '已完成';
            if (status === 'failed') return '未通过';
            if (status === 'active') return '进行中';
            return '待开始';
        }

        function renderMissionBar() {
            const bar = el.missionBar;
            if (!bar) return;
            clear(bar);
            const mission = state.mission;
            if (!mission) {
                bar.appendChild(h('span', { class: 'elv-mission-placeholder' }, '自由探索模式：直接操作仿真台，或从任务面板查看演练目标'));
                return;
            }
            const progress = missionProgress(mission);
            const status = mission.status || 'active';
            bar.appendChild(h('span', { class: 'elv-mb-code' }, mission.code || 'MISSION'));
            bar.appendChild(h('span', { class: 'elv-mb-title' }, mission.title || '演练任务'));
            const step = status === 'active' && (mission.steps || []).find(item => deriveStepState(item) === 'active');
            const instruction = step && (step.label || step.text);
            bar.appendChild(h('span', { class: 'elv-mb-objective', title: mission.objective || '' },
                instruction ? '下一步：' + instruction : mission.objective || ''));
            const fill = h('div', { class: 'elv-mb-progress-fill' });
            fill.style.width = progress.pct + '%';
            if (status === 'passed') fill.dataset.tone = 'ok';
            else if (status === 'failed') fill.dataset.tone = 'danger';
            bar.appendChild(h('div', { class: 'elv-mb-progress', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(progress.pct), 'aria-label': '任务步骤进度' }, fill));
            const scoreText = mission.score != null ? fixed(mission.score, 0) + ' 分' : (progress.done + '/' + (progress.total || 0) + ' 步');
            bar.appendChild(h('span', { class: 'elv-mb-score', 'data-status': status },
                icon(status === 'passed' ? 'fa-solid fa-circle-check' : status === 'failed' ? 'fa-solid fa-triangle-exclamation' : 'fa-solid fa-list-check'),
                h('span', {}, status === 'passed' ? '通过 · ' + scoreText : status === 'failed' ? '未通过 · ' + scoreText : scoreText)
            ));
            bar.appendChild(h('button', {
                type: 'button',
                class: 'elv-mb-hint',
                onclick: () => openSideTab('mission')
            }, '任务详情 ›'));
        }

        function renderMissionPanel() {
            const panel = el.panels.mission;
            if (!panel) return;
            clear(panel);
            const mission = state.mission;
            if (!mission) {
                panel.appendChild(h('div', { class: 'elv-empty' },
                    icon('fa-solid fa-compass', 'text-lg'),
                    h('span', {}, '当前模块暂无演练任务'),
                    h('span', { class: 'elv-inline-note' }, '可以直接在仿真台上自由操作，仪表会实时反馈计算结果。')
                ));
                return;
            }

            if (Array.isArray(mission.list) && mission.list.length > 1) {
                const switcher = h('div', { class: 'elv-side-block' },
                    h('div', { class: 'elv-side-block-title' }, icon('fa-solid fa-list-check'), '演练任务'),
                    h('div', { class: 'elv-mission-switcher' },
                        mission.list.map((item) => h('button', {
                            type: 'button',
                            class: 'elv-mission-choice',
                            'data-active': item.id === mission.currentId ? 'true' : 'false',
                            'aria-pressed': item.id === mission.currentId ? 'true' : 'false',
                            onclick: () => mission.onSelect && mission.onSelect(item.id)
                        }, item.title))
                    )
                );
                panel.appendChild(switcher);
            }

            const progress = missionProgress(mission);
            const status = mission.status || 'active';
            const scoreText = mission.score != null ? fixed(mission.score, 0) + ' 分' : (progress.done + ' / ' + (progress.total || 0) + ' 步');

            panel.appendChild(h('div', { class: 'elv-side-block' },
                h('div', { class: 'elv-card-title' },
                    h('span', {}, (mission.code || 'MISSION') + ' · ' + (mission.title || '演练任务')),
                    h('small', {}, missionStatusLabel(status))
                ),
                mission.objective ? h('p', { class: 'elv-mission-objective' }, mission.objective) : null,
                h('div', { class: 'elv-progress' },
                    (() => {
                        const fill = h('div', { class: 'elv-progress-fill' });
                        fill.style.width = progress.pct + '%';
                        if (status === 'passed') fill.dataset.tone = 'ok';
                        else if (status === 'failed') fill.dataset.tone = 'danger';
                        return fill;
                    })()
                )
            ));

            if (Array.isArray(mission.steps) && mission.steps.length) {
                const list = h('ol', { class: 'elv-step-list' });
                mission.steps.forEach((step, index) => {
                    const stepState = deriveStepState(step);
                    const stepIcon = stepState === 'done'
                        ? icon('fa-solid fa-check')
                        : stepState === 'failed'
                            ? icon('fa-solid fa-xmark')
                            : stepState === 'active'
                                ? icon('fa-solid fa-arrow-right')
                                : String(index + 1);
                    list.appendChild(h('li', { class: 'elv-step', 'data-state': stepState },
                        h('span', { class: 'elv-step-icon', 'aria-hidden': 'true' }, stepIcon),
                        h('div', { class: 'elv-step-main' },
                            h('span', {}, step.label || step.text || ('步骤 ' + (index + 1))),
                            step.detail ? h('span', { class: 'elv-step-detail' }, step.detail) : null
                        )
                    ));
                });
                panel.appendChild(h('div', { class: 'elv-side-block' },
                    h('div', { class: 'elv-side-block-title' }, icon('fa-solid fa-shoe-prints'), '操作步骤'),
                    list
                ));
            }

            if (Array.isArray(mission.hints) && mission.hints.length) {
                const hints = h('details', { class: 'elv-hints' },
                    h('summary', {}, '操作提示（' + mission.hints.length + '）'),
                    h('ul', {}, mission.hints.map((hint) => h('li', {}, hint)))
                );
                panel.appendChild(h('div', { class: 'elv-side-block' }, hints));
            }

            const summaryText = mission.summary || (status === 'passed'
                ? '任务完成，操作顺序与安全约束均符合要求。'
                : status === 'failed'
                    ? '存在安全违规或未满足约束，可重置后重试。'
                    : '按步骤完成操作后，系统会自动判定并计分。');
            panel.appendChild(h('div', { class: 'elv-score-summary', 'data-status': status },
                h('span', {}, status === 'passed' ? '评分 · ' + scoreText : status === 'failed' ? '评分 · ' + scoreText : '当前得分 · ' + scoreText),
                h('span', {}, missionStatusLabel(status))
            ));
            panel.appendChild(h('div', { class: 'elv-inline-note' }, summaryText));
            panel.appendChild(h('button', {
                type: 'button',
                class: 'elv-btn elv-btn-sm',
                onclick: () => {
                    if (typeof mission.onReset === 'function') mission.onReset();
                    else experiments.reset();
                }
            }, icon('fa-solid fa-rotate-left'), '重置当前任务'));
        }

        function setMission(data) {
            state.mission = data || null;
            renderMissionBar();
            renderMissionPanel();
        }

        // --- notes ---------------------------------------------------------
        function setNotes(items) {
            state.notes = Array.isArray(items) ? items : (items ? [items] : []);
            renderNotes();
        }

        function renderNotes() {
            const panel = el.panels.notes;
            if (!panel) return;
            clear(panel);
            if (!state.notes.length) {
                panel.appendChild(h('div', { class: 'elv-empty' }, '本模块暂无额外说明'));
                return;
            }
            state.notes.forEach((item) => {
                if (item == null) return;
                if (item.nodeType) {
                    panel.appendChild(item);
                    return;
                }
                if (typeof item === 'string') {
                    panel.appendChild(h('p', { class: 'elv-inline-note' }, item));
                    return;
                }
                panel.appendChild(h('div', { class: 'elv-note-section' },
                    item.title ? h('h4', {}, item.title) : null,
                    h('p', {}, item.text || '')
                ));
            });
        }

        // --- log -----------------------------------------------------------
        function scrollLogToBottom() {
            const list = el.panels.log ? el.panels.log.querySelector('.elv-log-list') : null;
            if (list) list.scrollTop = list.scrollHeight;
        }

        function renderLog() {
            const panel = el.panels.log;
            if (!panel) return;
            clear(panel);
            const head = h('div', { class: 'elv-log-head' },
                h('span', {}, icon('fa-solid fa-terminal'), ' 操作记录'),
                h('span', {}, state.log.length + ' 条')
            );
            const list = h('ol', { class: 'elv-log-list', role: 'log', 'aria-live': 'polite', 'aria-label': '操作记录' });
            if (!state.log.length) {
                list.appendChild(h('li', { class: 'elv-log-empty' }, '尚无操作记录'));
            } else {
                state.log.forEach((entry) => {
                    list.appendChild(h('li', { class: 'elv-log-entry', 'data-level': entry.level || 'info' },
                        h('span', { class: 'elv-log-time' }, entry.timeLabel || '--:--:--'),
                        entry.code ? h('span', { class: 'elv-log-code' }, entry.code) : null,
                        h('span', {}, entry.text || '')
                    ));
                });
            }
            panel.appendChild(h('div', { class: 'elv-log-screen' }, head, list));
            if (state.sideTab === 'log') {
                list.scrollTop = list.scrollHeight;
            }
        }

        function log(textOrObj, opts) {
            let entry;
            if (textOrObj && typeof textOrObj === 'object') {
                entry = Object.assign({}, textOrObj);
            } else if (typeof opts === 'string') {
                entry = { text: textOrObj, level: opts };
            } else {
                entry = Object.assign({ text: textOrObj }, opts || {});
            }
            const now = new Date();
            entry.timeLabel = timestamp(now);
            entry.level = entry.level || 'info';
            state.log.push(entry);
            if (state.log.length > MAX_LOG_ENTRIES) state.log.splice(0, state.log.length - MAX_LOG_ENTRIES);
            renderLog();
        }

        // --- toast ---------------------------------------------------------
        function toast(text, tone) {
            if (!state.toastHost) {
                state.toastHost = h('div', { class: 'elv-toast-host', 'aria-live': 'polite' });
                rootEl.appendChild(state.toastHost);
            }
            const node = h('div', { class: 'elv-toast', 'data-tone': tone || 'info' }, text);
            state.toastHost.appendChild(node);
            const timer = root.setTimeout(() => {
                state.toastTimers.delete(timer);
                if (node.parentNode) node.parentNode.removeChild(node);
            }, 2800);
            state.toastTimers.add(timer);
        }

        // --- storage -------------------------------------------------------
        const storage = {
            get(key, fallback) {
                try {
                    const raw = root.localStorage.getItem(STORAGE_PREFIX + key);
                    return raw == null ? fallback : JSON.parse(raw);
                } catch (_) {
                    return fallback;
                }
            },
            set(key, value) {
                try {
                    root.localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
                } catch (_) {
                    // Storage may be blocked in private mode; the lab still works.
                }
            }
        };

        // --- module context ------------------------------------------------
        function makeContext(def, saved) {
            return {
                moduleId: def.id,
                restoring: saved !== undefined,
                experiment(model, options) {
                    this.capture = root.WindBlogElvExperiments.attach(model, saved, options);
                },
                helpers,
                core,
                engine,
                root: rootEl,
                setTitle,
                setBadges,
                setStatus,
                setInstruments,
                setMission,
                setNotes,
                log,
                toast,
                setSideTab,
                resetModule: () => experiments.reset(),
                storage,
                onCleanup(fn) {
                    if (typeof fn === 'function') state.cleanups.push(fn);
                },
                onThemeChange(fn) {
                    if (typeof fn === 'function') state.themeCallbacks.push(fn);
                },
                onEngineReady(fn) {
                    if (typeof fn !== 'function') return function () {};
                    const unsub = engine.onReady(fn);
                    if (typeof unsub === 'function') state.cleanups.push(unsub);
                    return unsub;
                }
            };
        }

        function unmountCurrentModule() {
            if (state.instance && typeof state.instance.destroy === 'function') {
                try { state.instance.destroy(); } catch (error) { console.error('[ELV Lab] module destroy failed', error); }
            }
            if (state.instance && typeof state.instance.onThemeChange === 'function') {
                // Optional instance hook is called via context callbacks; nothing else to do.
            }
            const cleanups = state.cleanups.slice().reverse();
            state.cleanups = [];
            state.themeCallbacks = [];
            cleanups.forEach((fn) => {
                try { fn(); } catch (error) { console.error('[ELV Lab] module cleanup failed', error); }
            });
            state.instance = null;
            state.context = null;
        }

        function updateModuleTabSelection() {
            if (!el.moduleTabs) return;
            Array.from(el.moduleTabs.querySelectorAll('[data-module-id]')).forEach((btn) => {
                const selected = btn.getAttribute('data-module-id') === state.currentId;
                btn.setAttribute('aria-selected', selected ? 'true' : 'false');
                btn.setAttribute('data-active', selected ? 'true' : 'false');
                btn.tabIndex = selected ? 0 : -1;
            });
        }

        function loadModule(id, saved) {
            const def = modules.get(id) || getModules()[0];
            if (!def) {
                clear(el.stageHost);
                el.stageHost.appendChild(h('div', { class: 'elv-empty' }, '未注册任何仿真模块'));
                return;
            }
            unmountCurrentModule();
            state.currentId = def.id;
            updateModuleTabSelection();

            setStatus({ text: '待机', tone: 'idle' });
            setTitle(def.name || def.id, def.tagline || '');
            setBadges([]);
            setMission(null);
            setNotes(def.notes || []);
            setInstruments(h('div', { class: 'elv-empty' }, '等待模块初始化…'));
            state.log = [];
            renderLog();
            clear(el.stageHost);

            const context = makeContext(def, saved);
            state.context = context;
            log('进入模块：' + (def.name || def.id) + ' · 物理引擎：' + (engine.isWasm ? 'Rust WASM' : (engine.status === 'loading' ? '加载中' : 'JS 回退')), { code: 'BOOT', level: 'info' });

            try {
                state.instance = def.mount(el.stageHost, context) || null;
            } catch (error) {
                if (saved !== undefined) throw error;
                console.error('[ELV Lab] module mount failed', error);
                clear(el.stageHost);
                el.stageHost.appendChild(h('div', { class: 'elv-empty' },
                    icon('fa-solid fa-triangle-exclamation', 'text-lg'),
                    h('span', {}, '模块初始化失败：' + (error && error.message ? error.message : error))
                ));
                log('模块初始化失败：' + (error && error.message ? error.message : error), { code: 'ERR', level: 'danger' });
            }
            storage.set('lastModule', def.id);
        }

        // --- build module tabs ---------------------------------------------
        clear(el.moduleTabs);
        getModules().forEach((def) => {
            const tab = h('button', {
                type: 'button',
                class: 'elv-module-tab',
                role: 'tab',
                'aria-selected': 'false',
                'data-module-id': def.id,
                title: def.name || def.id,
                onclick: () => {
                    experiments.select(def.id);
                }
            },
                icon(def.icon || 'fa-solid fa-bolt'),
                h('span', { class: 'elv-module-tab-text' },
                    h('strong', {}, def.shortName || def.name || def.id)
                )
            );
            el.moduleTabs.appendChild(tab);
        });
        // 方向键只移动焦点，按回车或空格后才切换，避免清空演练。
        [el.moduleTabs, el.sideTabs].forEach(list => {
            if (!list) return;
            bind(list, 'keydown', event => {
                const tabs = Array.from(list.querySelectorAll('[role="tab"]'));
                const index = tabs.indexOf(event.target);
                if (index < 0) return;
                let next;
                switch (event.key) {
                    case 'ArrowRight': next = (index + 1) % tabs.length; break;
                    case 'ArrowLeft': next = (index + tabs.length - 1) % tabs.length; break;
                    case 'Home': next = 0; break;
                    case 'End': next = tabs.length - 1; break;
                    default: return;
                }
                event.preventDefault();
                tabs[next].focus();
            });
        });

        // --- transport bindings --------------------------------------------
        if (el.resetBtn) {
            bind(el.resetBtn, 'click', () => {
                if (state.currentId) {
                    log('用户重置当前模块', { code: 'RESET', level: 'info' });
                    experiments.reset();
                }
            });
        }
        if (el.helpBtn) {
            bind(el.helpBtn, 'click', () => openSideTab('notes'));
        }

        // --- initial render --------------------------------------------------
        setSideTab('meters');
        renderLog();
        renderNotes();
        const experiments = root.WindBlogElvExperiments.mount({
            host: rootEl, h, bind, modules, toast,
            preferred: storage.get('lastModule', 'lv'),
            current: () => state.currentId,
            capture: () => state.context.capture(),
            load: loadModule
        });

        const controller = {
            get currentModuleId() { return state.currentId; },
            switchModule: experiments.select,
            setSideTab,
            unmount() {
                if (!state.mounted) return;
                state.mounted = false;
                experiments.destroy();
                unmountCurrentModule();
                state.frameworkCleanups.splice(0).reverse().forEach((fn) => {
                    try { fn(); } catch (_) {}
                });
                state.toastTimers.forEach((timer) => root.clearTimeout(timer));
                state.toastTimers.clear();
                if (state.toastHost && state.toastHost.parentNode) {
                    state.toastHost.parentNode.removeChild(state.toastHost);
                }
                state.toastHost = null;
                if (el.moduleTabs) clear(el.moduleTabs);
                if (el.stageHost) clear(el.stageHost);
                if (el.missionBar) clear(el.missionBar);
                if (el.stageBadges) clear(el.stageBadges);
                Object.keys(el.panels).forEach((key) => {
                    if (el.panels[key]) clear(el.panels[key]);
                });
                if (rootEl.__elvLabController === controller) rootEl.__elvLabController = null;
            }
        };
        rootEl.__elvLabController = controller;
        return controller;
    }

    const helpers = {
        h, s, svg: s, clear, icon,
        fixed, integer, fmtPower, fmtEnergy, fmtDuration, timestamp, escapeLabel,
        pill, led, callout, meterCard, meters, card, kv, field, selectField,
        rangeField, toggleField, segmented, swatch
    };

    root.WindBlogElvLab = {
        registerModule,
        getModules,
        helpers,
        mountApp
    };
})(typeof window !== 'undefined' ? window : this);
