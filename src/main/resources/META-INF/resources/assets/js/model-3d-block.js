// /assets/js/model-3d-block.js
// WindBlog Interactive 3D Model Viewer (GLB / GLTF / OBJ / STL / 3MF / SCAD)
// Upgrades :::model-3d / :::scad placeholder cards (data-model-3d="true") into a WebGL
// Three.js viewport with OrbitControls, studio lighting, theme sync, animation
// playback, wireframe toggle, camera reset, fullscreen, optional OpenSCAD
// parameter customizer (via on-demand Web Worker WASM), and PJAX cleanup.
(function () {
    'use strict';

    const VENDOR_BUNDLE_URL = '/assets/vendor/three/windblog-three-bundle.min.js';
    const OPENSCAD_WORKER_URL = '/assets/vendor/openscad/scad-worker.js';
    const SCAD_MAX_SOURCE_BYTES = 2 * 1024 * 1024;
    const SCAD_RENDER_TIMEOUT_MS = 45000;
    const SCAD_DEBOUNCE_MS = 320;
    const activeInstances = new Map();
    let vendorLoadPromise = null;
    let themeObserver = null;
    let bodyMutationObserver = null;

    function isLightThemeActive() {
        return document.documentElement.classList.contains('light');
    }

    function detectModelFormat(src) {
        if (!src || typeof src !== 'string') return 'unknown';
        let clean = src.trim();
        const hashIdx = clean.indexOf('#');
        if (hashIdx >= 0) clean = clean.slice(0, hashIdx);
        const queryIdx = clean.indexOf('?');
        if (queryIdx >= 0) clean = clean.slice(0, queryIdx);
        const dotIdx = clean.lastIndexOf('.');
        if (dotIdx < 0) return 'unknown';
        const ext = clean.slice(dotIdx + 1).toLowerCase();
        if (ext === 'glb' || ext === 'gltf' || ext === 'obj' || ext === 'stl' || ext === '3mf' || ext === 'scad') {
            return ext;
        }
        return 'unknown';
    }

    function clampHeight(raw) {
        const parsed = parseInt(String(raw ?? ''), 10);
        if (!Number.isFinite(parsed)) return 440;
        return Math.max(220, Math.min(900, parsed));
    }

    function resolveStageBackground(bgConfig, lightMode) {
        const raw = String(bgConfig || 'auto').trim().toLowerCase();
        if (raw === 'transparent') return null;
        if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/.test(raw)) return raw;
        return lightMode ? '#f1f5f9' : '#0f172a';
    }

    function parseModelConfig(cardEl) {
        const ds = cardEl.dataset || {};
        const src = (ds.src || '').trim();
        return {
            src,
            format: detectModelFormat(src),
            title: (ds.title || '3D Model').trim() || '3D Model',
            poster: (ds.poster || '').trim(),
            height: clampHeight(ds.height),
            autoRotate: (ds.autoRotate || 'true').toLowerCase() === 'true',
            cameraControls: (ds.cameraControls || 'true').toLowerCase() === 'true',
            wireframe: (ds.wireframe || 'false').toLowerCase() === 'true',
            customizable: (ds.customizable || 'false').toLowerCase() === 'true',
            background: (ds.background || 'auto').trim().toLowerCase()
        };
    }

    function inferNumericStep(minVal, maxVal, defaultVal) {
        const samples = [minVal, maxVal, defaultVal].filter((v) => typeof v === 'number' && Number.isFinite(v));
        let maxDecimals = 0;
        for (const s of samples) {
            const str = String(s);
            const dot = str.indexOf('.');
            if (dot >= 0) {
                maxDecimals = Math.max(maxDecimals, str.length - dot - 1);
            }
        }
        if (maxDecimals > 0) {
            return Number((1 / Math.pow(10, Math.min(maxDecimals, 4))).toFixed(4));
        }
        if (typeof minVal === 'number' && typeof maxVal === 'number' && Math.abs(maxVal - minVal) <= 2) {
            return 0.1;
        }
        return 1;
    }

    function parseScadBracketAnnotation(rawComment, valueType) {
        if (!rawComment) return null;
        const match = rawComment.match(/\[([^\]]+)\]/);
        if (!match) return null;
        const inner = match[1].trim();
        if (!inner) return null;

        // Comma-separated options: [round, square] or [1:Draft, 2:Fine]
        if (inner.includes(',')) {
            const options = [];
            const parts = inner.split(',');
            for (const part of parts) {
                const token = part.trim();
                if (!token) continue;
                const colonIdx = token.indexOf(':');
                let rawVal = token;
                let label = token;
                if (colonIdx > 0) {
                    rawVal = token.slice(0, colonIdx).trim();
                    label = token.slice(colonIdx + 1).trim() || rawVal;
                }
                if (valueType === 'number') {
                    const num = Number(rawVal);
                    if (!Number.isFinite(num)) return null;
                    options.push({ value: num, label });
                } else {
                    const unquoted = rawVal.replace(/^["']|["']$/g, '');
                    options.push({ value: unquoted, label: label.replace(/^["']|["']$/g, '') });
                }
            }
            if (options.length > 0) {
                return { kind: 'enum', options };
            }
            return null;
        }

        // Colon-separated numeric range: [min:max] or [min:step:max]
        if (inner.includes(':')) {
            const parts = inner.split(':').map((p) => p.trim());
            if (parts.length === 2) {
                const min = Number(parts[0]);
                const max = Number(parts[1]);
                if (Number.isFinite(min) && Number.isFinite(max) && max > min) {
                    return { kind: 'range', min, max, step: null };
                }
            } else if (parts.length === 3) {
                const min = Number(parts[0]);
                const step = Number(parts[1]);
                const max = Number(parts[2]);
                if (Number.isFinite(min) && Number.isFinite(step) && step > 0 && Number.isFinite(max) && max > min) {
                    return { kind: 'range', min, step, max };
                }
            }
            return null;
        }

        // Single numeric value: [max] for number or [maxLen] for string
        const singleNum = Number(inner);
        if (Number.isFinite(singleNum) && singleNum > 0) {
            if (valueType === 'string') {
                return { kind: 'maxLength', maxLength: Math.floor(singleNum) };
            }
            if (valueType === 'number' || valueType === 'vector') {
                return { kind: 'range', min: 0, max: singleNum, step: null };
            }
        }
        return null;
    }

    function parseScadParameters(source) {
        if (!source || typeof source !== 'string') {
            return { groups: [], params: [] };
        }
        const lines = source.replace(/\r\n?/g, '\n').split('\n');
        const params = [];
        const seenNames = new Set();
        let currentGroup = '参数';
        let hidden = false;
        let pendingComment = '';
        let inBlockComment = false;
        let braceDepth = 0;

        for (let i = 0; i < lines.length; i++) {
            const rawLine = lines[i];
            const trimmed = rawLine.trim();

            if (inBlockComment) {
                const endIdx = trimmed.indexOf('*/');
                if (endIdx >= 0) {
                    inBlockComment = false;
                }
                continue;
            }

            if (!trimmed) {
                pendingComment = '';
                continue;
            }

            // Section header: /* [Tab Name] */ or /* [Hidden] */
            const tabMatch = trimmed.match(/^\/\*\s*\[([^\]]+)\]\s*\*\/$/);
            if (tabMatch) {
                const tabName = tabMatch[1].trim();
                if (tabName.toLowerCase() === 'hidden') {
                    hidden = true;
                } else {
                    hidden = false;
                    currentGroup = tabName || '参数';
                }
                pendingComment = '';
                continue;
            }

            if (trimmed.startsWith('/*')) {
                if (!trimmed.includes('*/')) {
                    inBlockComment = true;
                }
                pendingComment = '';
                continue;
            }

            if (trimmed.startsWith('//')) {
                const text = trimmed.slice(2).trim();
                if (text) {
                    pendingComment = pendingComment ? (pendingComment + ' ' + text) : text;
                }
                continue;
            }

            // Stop scanning customizer parameters once top-level module/function begins
            if (braceDepth === 0 && /^(module|function)\s+[A-Za-z_]/.test(trimmed)) {
                break;
            }

            // Track brace depth for non-assignment blocks
            const openBraces = (trimmed.match(/\{/g) || []).length;
            const closeBraces = (trimmed.match(/\}/g) || []).length;

            if (braceDepth === 0 && !hidden) {
                const assignMatch = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+?)\s*;\s*(?:\/\/\s*(.*))?$/);
                if (assignMatch) {
                    const name = assignMatch[1];
                    const rawValue = assignMatch[2].trim();
                    const inlineComment = (assignMatch[3] || '').trim();

                    if (!seenNames.has(name)) {
                        let param = null;
                        if (rawValue === 'true' || rawValue === 'false') {
                            param = {
                                name,
                                label: pendingComment || name.replace(/_/g, ' '),
                                description: pendingComment || '',
                                group: currentGroup,
                                type: 'boolean',
                                defaultValue: rawValue === 'true'
                            };
                        } else if (/^-?\d+(?:\.\d+)?$/.test(rawValue)) {
                            const numVal = Number(rawValue);
                            if (Number.isFinite(numVal)) {
                                const ann = parseScadBracketAnnotation(inlineComment, 'number');
                                param = {
                                    name,
                                    label: pendingComment || name.replace(/_/g, ' '),
                                    description: pendingComment || '',
                                    group: currentGroup,
                                    type: 'number',
                                    defaultValue: numVal,
                                    min: ann && ann.kind === 'range' ? ann.min : null,
                                    max: ann && ann.kind === 'range' ? ann.max : null,
                                    step: ann && ann.kind === 'range'
                                        ? (ann.step || inferNumericStep(ann.min, ann.max, numVal))
                                        : inferNumericStep(null, null, numVal),
                                    options: ann && ann.kind === 'enum' ? ann.options : null
                                };
                            }
                        } else if (/^"(?:[^"\\]|\\.)*"$/.test(rawValue)) {
                            let strVal = '';
                            try {
                                strVal = JSON.parse(rawValue);
                            } catch (_) {
                                strVal = rawValue.slice(1, -1);
                            }
                            const ann = parseScadBracketAnnotation(inlineComment, 'string');
                            param = {
                                name,
                                label: pendingComment || name.replace(/_/g, ' '),
                                description: pendingComment || '',
                                group: currentGroup,
                                type: 'string',
                                defaultValue: strVal,
                                maxLength: ann && ann.kind === 'maxLength' ? ann.maxLength : null,
                                options: ann && ann.kind === 'enum' ? ann.options : null
                            };
                        } else {
                            const vecMatch = rawValue.match(/^\[\s*(-?\d+(?:\.\d+)?(?:\s*,\s*-?\d+(?:\.\d+)?){0,3})\s*\]$/);
                            if (vecMatch) {
                                const nums = vecMatch[1].split(',').map((s) => Number(s.trim()));
                                if (nums.length > 0 && nums.every((n) => Number.isFinite(n))) {
                                    const ann = parseScadBracketAnnotation(inlineComment, 'vector');
                                    param = {
                                        name,
                                        label: pendingComment || name.replace(/_/g, ' '),
                                        description: pendingComment || '',
                                        group: currentGroup,
                                        type: 'vector',
                                        defaultValue: nums,
                                        min: ann && ann.kind === 'range' ? ann.min : null,
                                        max: ann && ann.kind === 'range' ? ann.max : null,
                                        step: ann && ann.kind === 'range'
                                            ? (ann.step || inferNumericStep(ann.min, ann.max, nums[0]))
                                            : inferNumericStep(null, null, nums[0])
                                    };
                                }
                            }
                        }

                        if (param) {
                            seenNames.add(name);
                            params.push(param);
                        }
                    }
                    pendingComment = '';
                } else {
                    pendingComment = '';
                }
            } else {
                pendingComment = '';
            }

            braceDepth = Math.max(0, braceDepth + openBraces - closeBraces);
        }

        const groupMap = new Map();
        for (const p of params) {
            if (!groupMap.has(p.group)) {
                groupMap.set(p.group, { name: p.group, params: [] });
            }
            groupMap.get(p.group).params.push(p);
        }
        return {
            groups: Array.from(groupMap.values()),
            params
        };
    }

    function buildScadOverrides(params, valuesMap) {
        if (!Array.isArray(params) || !valuesMap) return [];
        const overrides = [];
        for (const p of params) {
            if (!(p.name in valuesMap)) continue;
            const val = valuesMap[p.name];
            if (p.type === 'number') {
                const n = Number(val);
                if (Number.isFinite(n)) {
                    overrides.push({ name: p.name, type: 'number', value: n });
                }
            } else if (p.type === 'boolean') {
                overrides.push({ name: p.name, type: 'boolean', value: Boolean(val) });
            } else if (p.type === 'string') {
                overrides.push({ name: p.name, type: 'string', value: String(val ?? '') });
            } else if (p.type === 'vector' && Array.isArray(val)) {
                const nums = val.map((n) => Number(n));
                if (nums.length > 0 && nums.every((n) => Number.isFinite(n))) {
                    overrides.push({ name: p.name, type: 'vector', value: nums });
                }
            }
        }
        return overrides;
    }

    function ensureThreeBundle() {
        if (window.WindBlogThree && window.WindBlogThree.THREE) {
            return Promise.resolve(window.WindBlogThree);
        }
        if (vendorLoadPromise) {
            return vendorLoadPromise;
        }
        vendorLoadPromise = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = VENDOR_BUNDLE_URL;
            script.async = true;
            script.onload = () => {
                if (window.WindBlogThree && window.WindBlogThree.THREE) {
                    resolve(window.WindBlogThree);
                } else {
                    vendorLoadPromise = null;
                    reject(new Error('Three.js 渲染引擎初始化失败'));
                }
            };
            script.onerror = () => {
                vendorLoadPromise = null;
                reject(new Error('无法加载 3D 渲染引擎资源'));
            };
            document.head.appendChild(script);
        });
        return vendorLoadPromise;
    }

    function buildScaffold(cardEl, config) {
        cardEl.innerHTML = '';

        const header = document.createElement('div');
        header.className = 'wb-model3d-header';

        const titleGroup = document.createElement('div');
        titleGroup.className = 'wb-model3d-title-group';

        const badge = document.createElement('span');
        badge.className = 'wb-model3d-badge';
        const formatLabel = config.format === 'unknown' ? '3D' : ('3D · ' + config.format.toUpperCase());
        badge.innerHTML = '<i class="fa-solid fa-cube" aria-hidden="true"></i>';
        const badgeText = document.createElement('span');
        badgeText.textContent = formatLabel;
        badge.appendChild(badgeText);

        const titleSpan = document.createElement('span');
        titleSpan.className = 'wb-model3d-title';
        titleSpan.textContent = config.title;
        titleSpan.title = config.title;

        titleGroup.appendChild(badge);
        titleGroup.appendChild(titleSpan);

        const actions = document.createElement('div');
        actions.className = 'wb-model3d-actions';

        const animSelect = document.createElement('select');
        animSelect.className = 'wb-model3d-anim-select';
        animSelect.setAttribute('aria-label', '选择模型动画');
        animSelect.style.display = 'none';

        const animPlayBtn = document.createElement('button');
        animPlayBtn.type = 'button';
        animPlayBtn.className = 'wb-model3d-btn is-active';
        animPlayBtn.title = '播放 / 暂停动画';
        animPlayBtn.setAttribute('aria-label', '播放或暂停动画');
        animPlayBtn.innerHTML = '<i class="fa-solid fa-pause" aria-hidden="true"></i>';
        animPlayBtn.style.display = 'none';

        let customizeBtn = null;
        if (config.format === 'scad' && config.customizable) {
            customizeBtn = document.createElement('button');
            customizeBtn.type = 'button';
            customizeBtn.className = 'wb-model3d-btn';
            customizeBtn.title = '展开 / 收起参数定制面板';
            customizeBtn.setAttribute('aria-label', '展开或收起参数定制面板');
            customizeBtn.setAttribute('aria-expanded', 'false');
            customizeBtn.innerHTML = '<i class="fa-solid fa-sliders" aria-hidden="true"></i><span class="wb-model3d-btn-label">定制</span>';
        }

        let exportStlBtn = null;
        if (config.format === 'scad') {
            exportStlBtn = document.createElement('button');
            exportStlBtn.type = 'button';
            exportStlBtn.className = 'wb-model3d-btn';
            exportStlBtn.title = '导出当前模型为 STL';
            exportStlBtn.setAttribute('aria-label', '导出当前模型为 STL');
            exportStlBtn.disabled = true;
            exportStlBtn.innerHTML = '<i class="fa-solid fa-file-export" aria-hidden="true"></i><span class="wb-model3d-btn-label">STL</span>';
        }

        const rotateBtn = document.createElement('button');
        rotateBtn.type = 'button';
        rotateBtn.className = 'wb-model3d-btn' + (config.autoRotate ? ' is-active' : '');
        rotateBtn.title = '自动旋转';
        rotateBtn.setAttribute('aria-label', '切换自动旋转');
        rotateBtn.innerHTML = '<i class="fa-solid fa-rotate" aria-hidden="true"></i><span class="wb-model3d-btn-label">旋转</span>';

        const wireframeBtn = document.createElement('button');
        wireframeBtn.type = 'button';
        wireframeBtn.className = 'wb-model3d-btn' + (config.wireframe ? ' is-active' : '');
        wireframeBtn.title = '线框模式';
        wireframeBtn.setAttribute('aria-label', '切换线框模式');
        wireframeBtn.innerHTML = '<i class="fa-solid fa-border-all" aria-hidden="true"></i><span class="wb-model3d-btn-label">线框</span>';

        const resetBtn = document.createElement('button');
        resetBtn.type = 'button';
        resetBtn.className = 'wb-model3d-btn';
        resetBtn.title = '重置视角';
        resetBtn.setAttribute('aria-label', '重置视角');
        resetBtn.innerHTML = '<i class="fa-solid fa-crosshairs" aria-hidden="true"></i>';

        const fullscreenBtn = document.createElement('button');
        fullscreenBtn.type = 'button';
        fullscreenBtn.className = 'wb-model3d-btn';
        fullscreenBtn.title = '全屏查看';
        fullscreenBtn.setAttribute('aria-label', '全屏查看');
        fullscreenBtn.innerHTML = '<i class="fa-solid fa-expand" aria-hidden="true"></i>';

        const downloadLink = document.createElement('a');
        downloadLink.className = 'wb-model3d-btn';
        downloadLink.href = config.src;
        downloadLink.target = '_blank';
        downloadLink.rel = 'noopener noreferrer';
        downloadLink.download = '';
        downloadLink.title = config.format === 'scad' ? '下载 SCAD 源码文件' : '下载模型原文件';
        downloadLink.setAttribute('aria-label', downloadLink.title);
        downloadLink.innerHTML = '<i class="fa-solid fa-download" aria-hidden="true"></i>';

        actions.appendChild(animSelect);
        actions.appendChild(animPlayBtn);
        if (customizeBtn) actions.appendChild(customizeBtn);
        if (exportStlBtn) actions.appendChild(exportStlBtn);
        actions.appendChild(rotateBtn);
        actions.appendChild(wireframeBtn);
        actions.appendChild(resetBtn);
        actions.appendChild(fullscreenBtn);
        actions.appendChild(downloadLink);

        header.appendChild(titleGroup);
        header.appendChild(actions);

        const stage = document.createElement('div');
        stage.className = 'wb-model3d-stage';
        stage.style.height = config.height + 'px';

        const canvasHost = document.createElement('div');
        canvasHost.className = 'wb-model3d-canvas-host';
        stage.appendChild(canvasHost);

        const overlay = document.createElement('div');
        overlay.className = 'wb-model3d-overlay is-hidden';
        const spinner = document.createElement('div');
        spinner.className = 'wb-model3d-spinner';
        const statusText = document.createElement('div');
        statusText.className = 'wb-model3d-status-text';
        statusText.textContent = '正在加载 3D 模型...';
        const progressTrack = document.createElement('div');
        progressTrack.className = 'wb-model3d-progress-track';
        const progressFill = document.createElement('div');
        progressFill.className = 'wb-model3d-progress-fill';
        progressTrack.appendChild(progressFill);
        const retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.className = 'wb-model3d-btn';
        retryBtn.textContent = '重试加载';
        retryBtn.style.display = 'none';
        overlay.appendChild(spinner);
        overlay.appendChild(statusText);
        overlay.appendChild(progressTrack);
        overlay.appendChild(retryBtn);
        stage.appendChild(overlay);

        let posterEl = null;
        if (config.poster) {
            posterEl = document.createElement('div');
            posterEl.className = 'wb-model3d-poster';
            posterEl.style.backgroundImage = 'url("' + config.poster.replace(/"/g, '\\"') + '")';
            const cta = document.createElement('button');
            cta.type = 'button';
            cta.className = 'wb-model3d-poster-cta';
            cta.innerHTML = '<i class="fa-solid fa-cube" aria-hidden="true"></i><span>点击加载 3D 模型</span>';
            posterEl.appendChild(cta);
            stage.appendChild(posterEl);
        }

        const hint = document.createElement('div');
        hint.className = 'wb-model3d-hint';
        hint.textContent = config.cameraControls
            ? '拖拽旋转 · 滚轮缩放 · 右键平移'
            : '3D 模型预览';
        stage.appendChild(hint);

        const compilingBadge = document.createElement('div');
        compilingBadge.className = 'wb-model3d-compiling is-hidden';
        compilingBadge.innerHTML = '<span class="wb-model3d-mini-spinner" aria-hidden="true"></span><span>正在编译 SCAD...</span>';
        stage.appendChild(compilingBadge);

        cardEl.appendChild(header);
        cardEl.appendChild(stage);

        let customizerPanel = null;
        let customizerStatus = null;
        let customizerResetBtn = null;
        let customizerBody = null;
        if (config.format === 'scad' && config.customizable) {
            customizerPanel = document.createElement('div');
            customizerPanel.className = 'wb-scad-customizer is-collapsed';

            const panelHeader = document.createElement('div');
            panelHeader.className = 'wb-scad-customizer-header';

            const panelTitle = document.createElement('div');
            panelTitle.className = 'wb-scad-customizer-title';
            panelTitle.innerHTML = '<i class="fa-solid fa-sliders" aria-hidden="true"></i><span>参数定制</span>';

            customizerStatus = document.createElement('span');
            customizerStatus.className = 'wb-scad-customizer-status';
            customizerStatus.textContent = '';

            const panelTitleWrap = document.createElement('div');
            panelTitleWrap.className = 'wb-scad-customizer-title-wrap';
            panelTitleWrap.appendChild(panelTitle);
            panelTitleWrap.appendChild(customizerStatus);

            customizerResetBtn = document.createElement('button');
            customizerResetBtn.type = 'button';
            customizerResetBtn.className = 'wb-model3d-btn';
            customizerResetBtn.title = '恢复所有默认参数';
            customizerResetBtn.textContent = '重置参数';

            panelHeader.appendChild(panelTitleWrap);
            panelHeader.appendChild(customizerResetBtn);

            customizerBody = document.createElement('div');
            customizerBody.className = 'wb-scad-customizer-body';

            customizerPanel.appendChild(panelHeader);
            customizerPanel.appendChild(customizerBody);
            cardEl.appendChild(customizerPanel);
        }

        return {
            header,
            stage,
            canvasHost,
            overlay,
            spinner,
            statusText,
            progressTrack,
            progressFill,
            retryBtn,
            posterEl,
            animSelect,
            animPlayBtn,
            customizeBtn,
            exportStlBtn,
            compilingBadge,
            customizerPanel,
            customizerStatus,
            customizerResetBtn,
            customizerBody,
            rotateBtn,
            wireframeBtn,
            resetBtn,
            fullscreenBtn
        };
    }

    function applyWireframeToObject(root, enabled) {
        if (!root) return;
        root.traverse((obj) => {
            if (!obj.isMesh || !obj.material) return;
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            mats.forEach((mat) => {
                if ('wireframe' in mat) {
                    mat.wireframe = Boolean(enabled);
                }
            });
        });
    }

    function disposeObject3D(root) {
        if (!root) return;
        root.traverse((obj) => {
            if (obj.geometry && typeof obj.geometry.dispose === 'function') {
                obj.geometry.dispose();
            }
            if (obj.material) {
                const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
                mats.forEach((mat) => {
                    Object.keys(mat).forEach((key) => {
                        const val = mat[key];
                        if (val && typeof val === 'object' && typeof val.dispose === 'function') {
                            val.dispose();
                        }
                    });
                    if (typeof mat.dispose === 'function') {
                        mat.dispose();
                    }
                });
            }
        });
    }

    function showLoading(state, text, progressPct) {
        const { overlay, spinner, statusText, progressTrack, progressFill, retryBtn } = state.ui;
        overlay.classList.remove('is-hidden');
        spinner.style.display = '';
        retryBtn.style.display = 'none';
        statusText.textContent = text || '正在加载 3D 模型...';
        if (typeof progressPct === 'number' && Number.isFinite(progressPct)) {
            progressTrack.style.display = '';
            progressFill.style.width = Math.max(0, Math.min(100, progressPct)) + '%';
        } else {
            progressTrack.style.display = 'none';
        }
    }

    function showError(state, message) {
        const { overlay, spinner, statusText, progressTrack, retryBtn } = state.ui;
        overlay.classList.remove('is-hidden');
        spinner.style.display = 'none';
        progressTrack.style.display = 'none';
        statusText.textContent = message || '3D 模型加载失败';
        retryBtn.style.display = '';
    }

    function hideOverlay(state) {
        state.ui.overlay.classList.add('is-hidden');
    }

    function updateSceneBackground(state) {
        if (!state.scene || !state.three) return;
        const hex = resolveStageBackground(state.config.background, isLightThemeActive());
        if (hex) {
            state.scene.background = new state.three.THREE.Color(hex);
        } else {
            state.scene.background = null;
        }
    }

    function fitCameraToModel(state) {
        if (!state.modelRoot || !state.camera || !state.controls || !state.three) return;
        const { THREE } = state.three;
        const box = new THREE.Box3().setFromObject(state.modelRoot);
        if (box.isEmpty()) return;

        const size = box.getSize(new THREE.Vector3());
        const center = box.getCenter(new THREE.Vector3());
        const maxDim = Math.max(size.x, size.y, size.z, 0.001);

        // Normalize model to a comfortable unit radius (~2.2 units) centered at origin
        if (!state.normalized) {
            const scaleFactor = 2.2 / maxDim;
            state.modelRoot.scale.multiplyScalar(scaleFactor);
            state.modelRoot.position.sub(center.multiplyScalar(scaleFactor));
            state.normalized = true;
        }

        const normBox = new THREE.Box3().setFromObject(state.modelRoot);
        const normSize = normBox.getSize(new THREE.Vector3());
        const normCenter = normBox.getCenter(new THREE.Vector3());
        const radius = Math.max(normSize.length() * 0.5, 0.5);
        const fovRad = (state.camera.fov * Math.PI) / 180;
        const dist = (radius / Math.sin(fovRad / 2)) * 1.15;

        state.camera.near = Math.max(0.01, dist / 100);
        state.camera.far = Math.max(100, dist * 20);
        state.camera.position.set(
            normCenter.x + dist * 0.62,
            normCenter.y + dist * 0.42,
            normCenter.z + dist * 0.78
        );
        state.camera.updateProjectionMatrix();

        state.controls.target.copy(normCenter);
        state.controls.minDistance = radius * 0.55;
        state.controls.maxDistance = radius * 8;
        state.controls.update();

        state.initialCameraPos = state.camera.position.clone();
        state.initialTarget = normCenter.clone();
    }

    function setupAnimations(state, clips) {
        if (!clips || clips.length === 0 || !state.modelRoot || !state.three) return;
        const { THREE } = state.three;
        state.mixer = new THREE.AnimationMixer(state.modelRoot);
        state.clips = clips;
        state.animPlaying = true;

        const { animSelect, animPlayBtn } = state.ui;
        animSelect.innerHTML = '';
        clips.forEach((clip, idx) => {
            const opt = document.createElement('option');
            opt.value = String(idx);
            opt.textContent = clip.name || ('动画 #' + (idx + 1));
            animSelect.appendChild(opt);
        });
        animSelect.style.display = clips.length > 1 ? '' : 'none';
        animPlayBtn.style.display = '';

        const playClipAt = (index) => {
            if (!state.mixer || !state.clips[index]) return;
            state.mixer.stopAllAction();
            state.activeAction = state.mixer.clipAction(state.clips[index]);
            state.activeAction.reset().play();
            state.activeAction.paused = !state.animPlaying;
        };

        animSelect.onchange = () => {
            playClipAt(parseInt(animSelect.value, 10) || 0);
        };
        animPlayBtn.onclick = () => {
            state.animPlaying = !state.animPlaying;
            if (state.activeAction) {
                state.activeAction.paused = !state.animPlaying;
            }
            animPlayBtn.classList.toggle('is-active', state.animPlaying);
            animPlayBtn.innerHTML = state.animPlaying
                ? '<i class="fa-solid fa-pause" aria-hidden="true"></i>'
                : '<i class="fa-solid fa-play" aria-hidden="true"></i>';
        };

        playClipAt(0);
    }

    async function startViewer(state) {
        if (state.disposed || state.started) return;
        state.started = true;

        if (state.ui.posterEl) {
            state.ui.posterEl.remove();
            state.ui.posterEl = null;
        }
        showLoading(state, '正在加载 3D 渲染引擎...');

        let bundle;
        try {
            bundle = await ensureThreeBundle();
        } catch (err) {
            state.started = false;
            showError(state, err && err.message ? err.message : '3D 渲染引擎加载失败');
            return;
        }
        if (state.disposed) return;

        state.three = bundle;
        const { THREE, OrbitControls, GLTFLoader, OBJLoader, STLLoader, ThreeMFLoader, RoomEnvironment } = bundle;

        let renderer;
        try {
            renderer = new THREE.WebGLRenderer({
                antialias: true,
                alpha: state.config.background === 'transparent',
                powerPreference: 'high-performance'
            });
        } catch (err) {
            state.started = false;
            showError(state, '当前浏览器不支持 WebGL 渲染');
            return;
        }

        const host = state.ui.canvasHost;
        const width = Math.max(host.clientWidth || 320, 1);
        const height = Math.max(host.clientHeight || state.config.height, 1);
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(width, height, false);
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.05;
        if ('outputColorSpace' in renderer && THREE.SRGBColorSpace) {
            renderer.outputColorSpace = THREE.SRGBColorSpace;
        }
        host.innerHTML = '';
        host.appendChild(renderer.domElement);

        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(45, width / height, 0.05, 500);
        camera.position.set(2.5, 1.8, 3.2);

        // Studio environment & three-point lighting
        const pmrem = new THREE.PMREMGenerator(renderer);
        const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
        scene.environment = envTex;

        const hemiLight = new THREE.HemisphereLight(0xffffff, 0x475569, 0.65);
        scene.add(hemiLight);
        const keyLight = new THREE.DirectionalLight(0xffffff, 1.15);
        keyLight.position.set(5, 8, 6);
        scene.add(keyLight);
        const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.45);
        rimLight.position.set(-5, 3, -5);
        scene.add(rimLight);

        const controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true;
        controls.dampingFactor = 0.06;
        controls.enabled = state.config.cameraControls;
        controls.autoRotate = state.autoRotate;
        controls.autoRotateSpeed = 1.4;

        controls.addEventListener('start', () => {
            state.cardEl.classList.add('is-interacting');
        });

        state.renderer = renderer;
        state.scene = scene;
        state.camera = camera;
        state.controls = controls;
        state.pmrem = pmrem;
        state.envTex = envTex;
        state.clock = new THREE.Clock();

        updateSceneBackground(state);

        // Resize handling
        const handleResize = () => {
            if (state.disposed || !state.renderer || !state.camera) return;
            const w = Math.max(host.clientWidth || 1, 1);
            const h = Math.max(host.clientHeight || 1, 1);
            state.camera.aspect = w / h;
            state.camera.updateProjectionMatrix();
            state.renderer.setSize(w, h, false);
        };
        if (typeof ResizeObserver === 'function') {
            state.resizeObserver = new ResizeObserver(handleResize);
            state.resizeObserver.observe(host);
        } else {
            window.addEventListener('resize', handleResize);
            state.windowResizeHandler = handleResize;
        }

        // Load model according to format
        showLoading(state, '正在下载 3D 模型...', 0);
        const onProgress = (evt) => {
            if (state.disposed) return;
            if (evt && evt.lengthComputable && evt.total > 0) {
                const pct = Math.round((evt.loaded / evt.total) * 100);
                showLoading(state, '正在下载 3D 模型 (' + pct + '%)...', pct);
            }
        };
        const onLoadSuccess = (rootObject, animations) => {
            if (state.disposed) {
                disposeObject3D(rootObject);
                return;
            }
            state.modelRoot = rootObject;
            scene.add(rootObject);
            applyWireframeToObject(rootObject, state.wireframe);
            fitCameraToModel(state);
            setupAnimations(state, animations);
            hideOverlay(state);
        };
        const onLoadError = (err) => {
            if (state.disposed) return;
            console.error('[model-3d-block] Failed to load 3D model:', state.config.src, err);
            showError(state, '3D 模型加载失败，请检查文件地址或尝试直接下载');
        };

        const fmt = state.config.format;
        try {
            if (fmt === 'obj') {
                const loader = new OBJLoader();
                loader.load(
                    state.config.src,
                    (obj) => {
                        obj.traverse((child) => {
                            if (child.isMesh && !child.material) {
                                child.material = new THREE.MeshStandardMaterial({
                                    color: 0xcbd5e1,
                                    roughness: 0.45,
                                    metalness: 0.15
                                });
                            }
                        });
                        onLoadSuccess(obj, []);
                    },
                    onProgress,
                    onLoadError
                );
            } else if (fmt === 'stl') {
                const loader = new STLLoader();
                loader.load(
                    state.config.src,
                    (geometry) => {
                        geometry.computeVertexNormals();
                        const material = new THREE.MeshStandardMaterial({
                            color: 0x94a3b8,
                            roughness: 0.38,
                            metalness: 0.25
                        });
                        const mesh = new THREE.Mesh(geometry, material);
                        const group = new THREE.Group();
                        group.add(mesh);
                        onLoadSuccess(group, []);
                    },
                    onProgress,
                    onLoadError
                );
            } else if (fmt === '3mf') {
                const loader = new ThreeMFLoader();
                loader.load(
                    state.config.src,
                    (object) => {
                        // 3MF files use Z-up coordinates; rotate to match Three.js Y-up stage.
                        object.rotation.x = -Math.PI / 2;
                        object.traverse((child) => {
                            if (child.isMesh) {
                                if (child.geometry && !child.geometry.attributes.normal) {
                                    child.geometry.computeVertexNormals();
                                }
                                if (!child.material) {
                                    child.material = new THREE.MeshStandardMaterial({
                                        color: 0x94a3b8,
                                        roughness: 0.4,
                                        metalness: 0.2
                                    });
                                }
                            }
                        });
                        const group = new THREE.Group();
                        group.add(object);
                        onLoadSuccess(group, []);
                    },
                    onProgress,
                    onLoadError
                );
            } else if (fmt === 'scad') {
                startScadLoader(state, STLLoader, THREE, onLoadSuccess, onLoadError);
            } else {
                // Default to GLTFLoader (.glb / .gltf / extensionless URLs serving glTF)
                const loader = new GLTFLoader();
                loader.load(
                    state.config.src,
                    (gltf) => {
                        onLoadSuccess(gltf.scene || gltf.scenes[0], gltf.animations || []);
                    },
                    onProgress,
                    onLoadError
                );
            }
        } catch (err) {
            onLoadError(err);
        }

        // Animation loop
        const animate = () => {
            if (state.disposed) return;
            state.rafId = requestAnimationFrame(animate);
            const delta = state.clock.getDelta();
            if (state.mixer && state.animPlaying) {
                state.mixer.update(delta);
            }
            controls.update();
            renderer.render(scene, camera);
        };
        animate();
    }

    function setCustomizerOpen(state, open) {
        if (!state.ui.customizerPanel || !state.ui.customizeBtn) return;
        state.customizerOpen = Boolean(open);
        state.ui.customizerPanel.classList.toggle('is-collapsed', !state.customizerOpen);
        state.ui.customizeBtn.classList.toggle('is-active', state.customizerOpen);
        state.ui.customizeBtn.setAttribute('aria-expanded', state.customizerOpen ? 'true' : 'false');
    }

    function setScadStatus(state, text, isError) {
        if (!state.ui.customizerStatus) return;
        state.ui.customizerStatus.textContent = text || '';
        state.ui.customizerStatus.classList.toggle('is-error', Boolean(isError));
    }

    function ensureScadWorker(state) {
        if (state.scadWorker) return state.scadWorker;
        if (typeof Worker !== 'function') {
            throw new Error('当前浏览器不支持 Web Worker，无法编译 SCAD 模型');
        }
        const worker = new Worker(OPENSCAD_WORKER_URL, { type: 'module' });
        state.scadWorker = worker;
        return worker;
    }

    function terminateScadWorker(state) {
        if (state.scadTimeoutTimer) {
            clearTimeout(state.scadTimeoutTimer);
            state.scadTimeoutTimer = null;
        }
        if (state.scadWorker) {
            try {
                state.scadWorker.terminate();
            } catch (_) {
                // ignore
            }
            state.scadWorker = null;
        }
    }

    function buildScadMeshGroup(stlBuffer, STLLoader, THREE) {
        const loader = new STLLoader();
        const geometry = loader.parse(stlBuffer);
        geometry.computeVertexNormals();
        const material = new THREE.MeshStandardMaterial({
            color: 0x94a3b8,
            roughness: 0.38,
            metalness: 0.25
        });
        const mesh = new THREE.Mesh(geometry, material);
        // OpenSCAD uses Z-up coordinates; rotate to match Three.js Y-up stage.
        mesh.rotation.x = -Math.PI / 2;
        const group = new THREE.Group();
        group.add(mesh);
        return group;
    }

    function replaceScadModelInScene(state, group) {
        if (!state.scene || !state.three) {
            disposeObject3D(group);
            return;
        }
        const { THREE } = state.three;
        if (state.modelRoot) {
            state.scene.remove(state.modelRoot);
            disposeObject3D(state.modelRoot);
            state.modelRoot = null;
        }
        const box = new THREE.Box3().setFromObject(group);
        if (!box.isEmpty()) {
            const size = box.getSize(new THREE.Vector3());
            const center = box.getCenter(new THREE.Vector3());
            const maxDim = Math.max(size.x, size.y, size.z, 0.001);
            const scaleFactor = 2.2 / maxDim;
            group.scale.multiplyScalar(scaleFactor);
            group.position.sub(center.multiplyScalar(scaleFactor));
        }
        state.modelRoot = group;
        state.normalized = true;
        state.scene.add(group);
        applyWireframeToObject(group, state.wireframe);
    }

    function compileScadModel(state, isInitial) {
        if (state.disposed || !state.scadSource) return;
        const renderId = ++state.scadRenderId;
        const overrides = state.config.customizable
            ? buildScadOverrides(state.scadParams, state.scadValues)
            : [];

        if (isInitial) {
            showLoading(state, '正在编译 OpenSCAD 模型...');
        } else {
            state.ui.compilingBadge.classList.remove('is-hidden');
            setScadStatus(state, '正在重新编译...', false);
        }

        let worker;
        try {
            worker = ensureScadWorker(state);
        } catch (err) {
            state.ui.compilingBadge.classList.add('is-hidden');
            if (isInitial && state.scadOnError) {
                state.scadOnError(err);
            } else {
                setScadStatus(state, err && err.message ? err.message : '编译环境不可用', true);
            }
            return;
        }

        if (state.scadTimeoutTimer) {
            clearTimeout(state.scadTimeoutTimer);
        }
        state.scadTimeoutTimer = setTimeout(() => {
            if (state.disposed || renderId !== state.scadRenderId) return;
            terminateScadWorker(state);
            state.ui.compilingBadge.classList.add('is-hidden');
            const msg = 'OpenSCAD 编译超时，请降低细分精度或简化参数后重试';
            if (isInitial) {
                showError(state, msg);
            } else {
                setScadStatus(state, msg, true);
            }
        }, SCAD_RENDER_TIMEOUT_MS);

        worker.onmessage = (event) => {
            const msg = event && event.data ? event.data : {};
            if (state.disposed || msg.id !== state.scadRenderId) return;
            if (state.scadTimeoutTimer) {
                clearTimeout(state.scadTimeoutTimer);
                state.scadTimeoutTimer = null;
            }
            state.ui.compilingBadge.classList.add('is-hidden');

            if (!msg.ok || !msg.stlBuffer) {
                const errText = msg.error || 'OpenSCAD 模型编译失败';
                if (isInitial) {
                    showError(state, errText);
                } else {
                    setScadStatus(state, errText, true);
                }
                return;
            }

            try {
                state.lastScadStlBuffer = msg.stlBuffer;
                if (state.ui.exportStlBtn) {
                    state.ui.exportStlBtn.disabled = false;
                }
                const group = buildScadMeshGroup(msg.stlBuffer, state.scadSTLLoader, state.scadTHREE);
                if (isInitial && state.scadOnSuccess) {
                    state.scadOnSuccess(group, []);
                } else {
                    replaceScadModelInScene(state, group);
                }
                const ms = typeof msg.elapsedMs === 'number' ? msg.elapsedMs : 0;
                setScadStatus(state, ms > 0 ? ('已更新 (' + ms + 'ms)') : '已更新', false);
            } catch (parseErr) {
                console.error('[model-3d-block] Failed to parse compiled SCAD STL:', parseErr);
                if (isInitial) {
                    showError(state, '无法解析编译后的 STL 模型');
                } else {
                    setScadStatus(state, 'STL 解析失败', true);
                }
            }
        };

        worker.onerror = (err) => {
            if (state.disposed || renderId !== state.scadRenderId) return;
            terminateScadWorker(state);
            state.ui.compilingBadge.classList.add('is-hidden');
            const errText = 'OpenSCAD 渲染引擎启动失败：' + (err && err.message ? err.message : 'Worker 错误');
            if (isInitial) {
                showError(state, errText);
            } else {
                setScadStatus(state, errText, true);
            }
        };

        worker.postMessage({
            id: renderId,
            code: state.scadSource,
            overrides
        });
    }

    function scheduleScadRecompile(state) {
        if (state.scadDebounceTimer) {
            clearTimeout(state.scadDebounceTimer);
        }
        state.scadDebounceTimer = setTimeout(() => {
            state.scadDebounceTimer = null;
            compileScadModel(state, false);
        }, SCAD_DEBOUNCE_MS);
    }

    function buildCustomizerControl(state, param) {
        const field = document.createElement('div');
        field.className = 'wb-scad-field';

        const topRow = document.createElement('div');
        topRow.className = 'wb-scad-field-top';

        const labelEl = document.createElement('label');
        labelEl.className = 'wb-scad-field-label';
        labelEl.textContent = param.label;
        labelEl.title = param.name + (param.description ? (' — ' + param.description) : '');
        topRow.appendChild(labelEl);

        const nameCode = document.createElement('code');
        nameCode.className = 'wb-scad-field-var';
        nameCode.textContent = param.name;
        topRow.appendChild(nameCode);

        field.appendChild(topRow);

        const currentVal = state.scadValues[param.name];

        if (param.type === 'boolean') {
            const toggleWrap = document.createElement('label');
            toggleWrap.className = 'wb-scad-toggle';
            const input = document.createElement('input');
            input.type = 'checkbox';
            input.checked = Boolean(currentVal);
            const statusSpan = document.createElement('span');
            statusSpan.textContent = input.checked ? '开启 (true)' : '关闭 (false)';
            input.addEventListener('change', () => {
                state.scadValues[param.name] = input.checked;
                statusSpan.textContent = input.checked ? '开启 (true)' : '关闭 (false)';
                scheduleScadRecompile(state);
            });
            toggleWrap.appendChild(input);
            toggleWrap.appendChild(statusSpan);
            field.appendChild(toggleWrap);
        } else if (param.options && param.options.length > 0) {
            const select = document.createElement('select');
            select.className = 'wb-scad-input';
            param.options.forEach((opt) => {
                const optEl = document.createElement('option');
                optEl.value = String(opt.value);
                optEl.textContent = opt.label;
                if (String(opt.value) === String(currentVal)) {
                    optEl.selected = true;
                }
                select.appendChild(optEl);
            });
            select.addEventListener('change', () => {
                state.scadValues[param.name] = param.type === 'number' ? Number(select.value) : select.value;
                scheduleScadRecompile(state);
            });
            field.appendChild(select);
        } else if (param.type === 'number') {
            const row = document.createElement('div');
            row.className = 'wb-scad-number-row';

            const numInput = document.createElement('input');
            numInput.type = 'number';
            numInput.className = 'wb-scad-input wb-scad-number-input';
            numInput.value = String(currentVal);
            if (param.step) numInput.step = String(param.step);
            if (param.min !== null) numInput.min = String(param.min);
            if (param.max !== null) numInput.max = String(param.max);

            if (param.min !== null && param.max !== null) {
                const rangeInput = document.createElement('input');
                rangeInput.type = 'range';
                rangeInput.className = 'wb-scad-range';
                rangeInput.min = String(param.min);
                rangeInput.max = String(param.max);
                rangeInput.step = String(param.step || 1);
                rangeInput.value = String(currentVal);

                rangeInput.addEventListener('input', () => {
                    const n = Number(rangeInput.value);
                    if (Number.isFinite(n)) {
                        numInput.value = String(n);
                        state.scadValues[param.name] = n;
                        scheduleScadRecompile(state);
                    }
                });
                numInput.addEventListener('input', () => {
                    const n = Number(numInput.value);
                    if (Number.isFinite(n)) {
                        rangeInput.value = String(Math.max(param.min, Math.min(param.max, n)));
                        state.scadValues[param.name] = n;
                        scheduleScadRecompile(state);
                    }
                });
                row.appendChild(rangeInput);
            } else {
                numInput.addEventListener('input', () => {
                    const n = Number(numInput.value);
                    if (Number.isFinite(n)) {
                        state.scadValues[param.name] = n;
                        scheduleScadRecompile(state);
                    }
                });
            }

            row.appendChild(numInput);
            field.appendChild(row);
        } else if (param.type === 'string') {
            const textInput = document.createElement('input');
            textInput.type = 'text';
            textInput.className = 'wb-scad-input';
            textInput.value = String(currentVal ?? '');
            if (param.maxLength) textInput.maxLength = param.maxLength;
            textInput.addEventListener('input', () => {
                state.scadValues[param.name] = textInput.value;
                scheduleScadRecompile(state);
            });
            field.appendChild(textInput);
        } else if (param.type === 'vector' && Array.isArray(currentVal)) {
            const vecRow = document.createElement('div');
            vecRow.className = 'wb-scad-vector-row';
            const axisLabels = ['X', 'Y', 'Z', 'W'];
            currentVal.forEach((v, idx) => {
                const cell = document.createElement('div');
                cell.className = 'wb-scad-vector-cell';
                const axis = document.createElement('span');
                axis.className = 'wb-scad-vector-axis';
                axis.textContent = axisLabels[idx] || String(idx);
                const input = document.createElement('input');
                input.type = 'number';
                input.className = 'wb-scad-input';
                input.value = String(v);
                if (param.step) input.step = String(param.step);
                if (param.min !== null) input.min = String(param.min);
                if (param.max !== null) input.max = String(param.max);
                input.addEventListener('input', () => {
                    const n = Number(input.value);
                    if (Number.isFinite(n)) {
                        const next = state.scadValues[param.name].slice();
                        next[idx] = n;
                        state.scadValues[param.name] = next;
                        scheduleScadRecompile(state);
                    }
                });
                cell.appendChild(axis);
                cell.appendChild(input);
                vecRow.appendChild(cell);
            });
            field.appendChild(vecRow);
        }

        return field;
    }

    function renderCustomizerPanel(state) {
        if (!state.ui.customizerBody) return;
        const body = state.ui.customizerBody;
        body.innerHTML = '';

        if (!state.scadGroups || state.scadGroups.length === 0 || state.scadParams.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'wb-scad-customizer-empty';
            empty.textContent = '当前 SCAD 文件未声明顶层可定制参数。';
            body.appendChild(empty);
            return;
        }

        const showGroupHeaders = state.scadGroups.length > 1 || state.scadGroups[0].name !== '参数';
        state.scadGroups.forEach((group) => {
            const section = document.createElement('div');
            section.className = 'wb-scad-group';
            if (showGroupHeaders) {
                const title = document.createElement('div');
                title.className = 'wb-scad-group-title';
                title.textContent = group.name;
                section.appendChild(title);
            }
            const grid = document.createElement('div');
            grid.className = 'wb-scad-grid';
            group.params.forEach((param) => {
                grid.appendChild(buildCustomizerControl(state, param));
            });
            section.appendChild(grid);
            body.appendChild(section);
        });
    }

    async function startScadLoader(state, STLLoader, THREE, onLoadSuccess, onLoadError) {
        state.scadSTLLoader = STLLoader;
        state.scadTHREE = THREE;
        state.scadOnSuccess = onLoadSuccess;
        state.scadOnError = onLoadError;

        showLoading(state, '正在下载 SCAD 模型源码...');
        try {
            const resp = await fetch(state.config.src, { credentials: 'same-origin' });
            if (!resp.ok) {
                throw new Error('下载 SCAD 文件失败 (HTTP ' + resp.status + ')');
            }
            const sourceText = await resp.text();
            if (state.disposed) return;
            if (sourceText.length > SCAD_MAX_SOURCE_BYTES) {
                throw new Error('SCAD 文件体积超过浏览器预览限制 (2 MB)');
            }
            state.scadSource = sourceText;

            if (state.config.customizable) {
                const parsed = parseScadParameters(sourceText);
                state.scadGroups = parsed.groups;
                state.scadParams = parsed.params;
                state.scadValues = {};
                parsed.params.forEach((p) => {
                    state.scadValues[p.name] = Array.isArray(p.defaultValue) ? p.defaultValue.slice() : p.defaultValue;
                });
                renderCustomizerPanel(state);
                if (parsed.params.length > 0) {
                    setCustomizerOpen(state, true);
                }
            }

            compileScadModel(state, true);
        } catch (err) {
            if (state.disposed) return;
            showError(state, err && err.message ? err.message : 'SCAD 模型加载失败');
        }
    }

    function bindUiEvents(state) {
        const {
            rotateBtn, wireframeBtn, resetBtn, fullscreenBtn, retryBtn, posterEl,
            customizeBtn, exportStlBtn, customizerResetBtn
        } = state.ui;

        if (customizeBtn) {
            customizeBtn.addEventListener('click', () => {
                setCustomizerOpen(state, !state.customizerOpen);
            });
        }

        if (exportStlBtn) {
            exportStlBtn.addEventListener('click', () => {
                if (!state.lastScadStlBuffer) return;
                const blob = new Blob([state.lastScadStlBuffer], { type: 'model/stl' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                const baseName = (state.config.title || 'model')
                    .replace(/\.scad$/i, '')
                    .replace(/[^a-zA-Z0-9\u4e00-\u9fa5._-]+/g, '_')
                    .replace(/^_+|_+$/g, '') || 'model';
                a.href = url;
                a.download = baseName + '.stl';
                document.body.appendChild(a);
                a.click();
                a.remove();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
            });
        }

        if (customizerResetBtn) {
            customizerResetBtn.addEventListener('click', () => {
                if (!state.scadParams || state.scadParams.length === 0) return;
                state.scadValues = {};
                state.scadParams.forEach((p) => {
                    state.scadValues[p.name] = Array.isArray(p.defaultValue) ? p.defaultValue.slice() : p.defaultValue;
                });
                renderCustomizerPanel(state);
                compileScadModel(state, false);
            });
        }

        rotateBtn.addEventListener('click', () => {
            state.autoRotate = !state.autoRotate;
            rotateBtn.classList.toggle('is-active', state.autoRotate);
            if (state.controls) {
                state.controls.autoRotate = state.autoRotate;
            }
        });

        wireframeBtn.addEventListener('click', () => {
            state.wireframe = !state.wireframe;
            wireframeBtn.classList.toggle('is-active', state.wireframe);
            applyWireframeToObject(state.modelRoot, state.wireframe);
        });

        resetBtn.addEventListener('click', () => {
            if (state.camera && state.controls && state.initialCameraPos && state.initialTarget) {
                state.camera.position.copy(state.initialCameraPos);
                state.controls.target.copy(state.initialTarget);
                state.controls.update();
            } else {
                fitCameraToModel(state);
            }
        });

        const updateFullscreenIcon = () => {
            const active = document.fullscreenElement === state.cardEl;
            state.cardEl.classList.toggle('is-fullscreen', active);
            fullscreenBtn.innerHTML = active
                ? '<i class="fa-solid fa-compress" aria-hidden="true"></i>'
                : '<i class="fa-solid fa-expand" aria-hidden="true"></i>';
        };
        state.fullscreenChangeHandler = updateFullscreenIcon;
        document.addEventListener('fullscreenchange', updateFullscreenIcon);

        fullscreenBtn.addEventListener('click', () => {
            if (document.fullscreenElement === state.cardEl) {
                if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
            } else if (state.cardEl.requestFullscreen) {
                state.cardEl.requestFullscreen().catch(() => {});
            }
        });

        retryBtn.addEventListener('click', () => {
            disposeRendererResources(state);
            state.started = false;
            state.normalized = false;
            startViewer(state);
        });

        if (posterEl) {
            posterEl.addEventListener('click', () => {
                startViewer(state);
            });
        }
    }

    function disposeRendererResources(state) {
        if (state.scadDebounceTimer) {
            clearTimeout(state.scadDebounceTimer);
            state.scadDebounceTimer = null;
        }
        terminateScadWorker(state);
        state.lastScadStlBuffer = null;
        if (state.rafId) {
            cancelAnimationFrame(state.rafId);
            state.rafId = null;
        }
        if (state.resizeObserver) {
            state.resizeObserver.disconnect();
            state.resizeObserver = null;
        }
        if (state.windowResizeHandler) {
            window.removeEventListener('resize', state.windowResizeHandler);
            state.windowResizeHandler = null;
        }
        if (state.mixer) {
            state.mixer.stopAllAction();
            state.mixer = null;
        }
        if (state.modelRoot) {
            disposeObject3D(state.modelRoot);
            state.modelRoot = null;
        }
        if (state.controls && typeof state.controls.dispose === 'function') {
            state.controls.dispose();
            state.controls = null;
        }
        if (state.envTex && typeof state.envTex.dispose === 'function') {
            state.envTex.dispose();
            state.envTex = null;
        }
        if (state.pmrem && typeof state.pmrem.dispose === 'function') {
            state.pmrem.dispose();
            state.pmrem = null;
        }
        if (state.renderer) {
            state.renderer.dispose();
            state.renderer = null;
        }
        state.scene = null;
        state.camera = null;
    }

    function disposeCard(cardEl) {
        const state = activeInstances.get(cardEl);
        if (!state) return;
        state.disposed = true;
        if (state.intersectionObserver) {
            state.intersectionObserver.disconnect();
            state.intersectionObserver = null;
        }
        if (state.fullscreenChangeHandler) {
            document.removeEventListener('fullscreenchange', state.fullscreenChangeHandler);
            state.fullscreenChangeHandler = null;
        }
        disposeRendererResources(state);
        activeInstances.delete(cardEl);
    }

    function mountCard(cardEl) {
        if (!cardEl || activeInstances.has(cardEl)) return;
        const config = parseModelConfig(cardEl);
        if (!config.src) return;

        const ui = buildScaffold(cardEl, config);
        const state = {
            cardEl,
            config,
            ui,
            autoRotate: config.autoRotate,
            wireframe: config.wireframe,
            started: false,
            normalized: false,
            disposed: false,
            animPlaying: true,
            rafId: null,
            three: null,
            renderer: null,
            scene: null,
            camera: null,
            controls: null,
            modelRoot: null,
            mixer: null,
            clips: [],
            activeAction: null,
            pmrem: null,
            envTex: null,
            clock: null,
            resizeObserver: null,
            intersectionObserver: null,
            windowResizeHandler: null,
            fullscreenChangeHandler: null,
            initialCameraPos: null,
            initialTarget: null,
            customizerOpen: false,
            scadSource: null,
            scadGroups: [],
            scadParams: [],
            scadValues: {},
            scadWorker: null,
            scadRenderId: 0,
            scadDebounceTimer: null,
            scadTimeoutTimer: null,
            lastScadStlBuffer: null,
            scadSTLLoader: null,
            scadTHREE: null,
            scadOnSuccess: null,
            scadOnError: null
        };
        activeInstances.set(cardEl, state);
        bindUiEvents(state);

        // If poster is configured, wait for user click to conserve bandwidth/GPU;
        // otherwise lazy-mount when card scrolls near viewport.
        if (!config.poster) {
            if (typeof IntersectionObserver === 'function') {
                const io = new IntersectionObserver((entries) => {
                    if (entries.some((e) => e.isIntersecting)) {
                        io.disconnect();
                        state.intersectionObserver = null;
                        startViewer(state);
                    }
                }, { rootMargin: '240px 0px' });
                state.intersectionObserver = io;
                io.observe(cardEl);
            } else {
                startViewer(state);
            }
        }
    }

    function cleanupDetached() {
        for (const cardEl of Array.from(activeInstances.keys())) {
            if (!document.contains(cardEl)) {
                disposeCard(cardEl);
            }
        }
    }

    function mountAll(root) {
        cleanupDetached();
        const container = root && typeof root.querySelectorAll === 'function' ? root : document;
        const cards = container.querySelectorAll('[data-model-3d="true"]');
        cards.forEach(mountCard);
    }

    function unmountAll() {
        for (const cardEl of Array.from(activeInstances.keys())) {
            disposeCard(cardEl);
        }
    }

    function ensureThemeObserver() {
        if (themeObserver || typeof MutationObserver !== 'function') return;
        themeObserver = new MutationObserver(() => {
            activeInstances.forEach((state) => updateSceneBackground(state));
        });
        themeObserver.observe(document.documentElement, {
            attributes: true,
            attributeFilter: ['class']
        });
    }

    function ensureBodyObserver() {
        if (bodyMutationObserver || typeof MutationObserver !== 'function') return;
        bodyMutationObserver = new MutationObserver((mutations) => {
            let found = false;
            for (const m of mutations) {
                for (const node of m.addedNodes) {
                    if (node.nodeType !== 1) continue;
                    if (node.matches && node.matches('[data-model-3d="true"]')) {
                        found = true;
                        break;
                    }
                    if (node.querySelector && node.querySelector('[data-model-3d="true"]')) {
                        found = true;
                        break;
                    }
                }
                if (found) break;
            }
            if (found) {
                mountAll(document);
            } else {
                cleanupDetached();
            }
        });
        const target = document.getElementById('pjax-container') || document.body;
        if (target) {
            bodyMutationObserver.observe(target, { childList: true, subtree: true });
        }
    }

    function mount(ctx) {
        ensureThemeObserver();
        ensureBodyObserver();
        mountAll(ctx && ctx.container ? ctx.container : document);
    }

    function unmount() {
        if (bodyMutationObserver) {
            bodyMutationObserver.disconnect();
            bodyMutationObserver = null;
        }
        if (themeObserver) {
            themeObserver.disconnect();
            themeObserver = null;
        }
        unmountAll();
    }

    function refresh() {
        mountAll(document);
    }

    if (window.WindBlogLifecycle && typeof window.WindBlogLifecycle.register === 'function') {
        window.WindBlogLifecycle.register('model-3d-block', {
            mount: mount,
            unmount: unmount,
            refresh: refresh
        });
    } else if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => mount(), { once: true });
    } else {
        mount();
    }

    window.WindBlogModel3D = { mountAll, unmountAll };
})();
