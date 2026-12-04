// /assets/js/model-3d-block.js
// WindBlog Interactive 3D Model Viewer (GLB / GLTF / OBJ / STL)
// Upgrades :::model-3d placeholder cards (data-model-3d="true") into a WebGL
// Three.js viewport with OrbitControls, studio lighting, theme sync, animation
// playback, wireframe toggle, camera reset, fullscreen, and PJAX cleanup.
(function () {
    'use strict';

    const VENDOR_BUNDLE_URL = '/assets/vendor/three/windblog-three-bundle.min.js';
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
        if (ext === 'glb' || ext === 'gltf' || ext === 'obj' || ext === 'stl' || ext === '3mf') {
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
            background: (ds.background || 'auto').trim().toLowerCase()
        };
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
        downloadLink.title = '下载模型原文件';
        downloadLink.setAttribute('aria-label', '下载模型原文件');
        downloadLink.innerHTML = '<i class="fa-solid fa-download" aria-hidden="true"></i>';

        actions.appendChild(animSelect);
        actions.appendChild(animPlayBtn);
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

        cardEl.appendChild(header);
        cardEl.appendChild(stage);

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

    function bindUiEvents(state) {
        const { rotateBtn, wireframeBtn, resetBtn, fullscreenBtn, retryBtn, posterEl } = state.ui;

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
            initialTarget: null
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
