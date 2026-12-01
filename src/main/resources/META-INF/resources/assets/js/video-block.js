// /assets/js/video-block.js
// WindBlog Zibll-style video player.
// Upgrades :::video placeholder cards (data-video-player) into a real <video>
// element wrapped in a ticket-style container with a title bar and a custom
// control bar (play/pause, progress, time, mute, speed, loop, fullscreen).
// Mirrors the asciinema-block lifecycle so PJAX navigation re-mounts players.
(function () {
    'use strict';

    const SPEED_OPTIONS = [0.5, 1, 1.5, 2];
    const activeInstances = new Map();
    let bodyMutationObserver = null;

    function formatTime(seconds) {
        if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) {
            return '0:00';
        }
        const total = Math.floor(seconds);
        const mins = Math.floor(total / 60);
        const secs = total % 60;
        return mins + ':' + String(secs).padStart(2, '0');
    }

    function isLightThemeActive() {
        return document.documentElement.classList.contains('light');
    }

    function buildScaffold(cardEl, config) {
        cardEl.innerHTML = '';

        // Title bar
        const titleBar = document.createElement('div');
        titleBar.className = 'zibll-video-title-bar';
        const titleSpan = document.createElement('span');
        titleSpan.className = 'video-title';
        titleSpan.textContent = config.title || 'Video';
        const sourceSpan = document.createElement('span');
        sourceSpan.className = 'video-source';
        sourceSpan.textContent = 'VIDEO';
        titleBar.appendChild(titleSpan);
        titleBar.appendChild(sourceSpan);

        // Stage + video element
        const stage = document.createElement('div');
        stage.className = 'zibll-video-stage';
        const video = document.createElement('video');
        video.className = 'zibll-video-el';
        video.src = config.src;
        video.preload = 'metadata';
        video.playsInline = true;
        if (config.poster) video.poster = config.poster;
        if (config.loop) video.loop = true;
        if (config.muted) video.muted = true;
        stage.appendChild(video);

        // Big center play overlay
        const bigPlay = document.createElement('button');
        bigPlay.type = 'button';
        bigPlay.className = 'zibll-video-bigplay';
        bigPlay.setAttribute('aria-label', '播放');
        bigPlay.innerHTML = '<i class="fa-solid fa-play"></i>';
        stage.appendChild(bigPlay);

        // Control bar
        const controls = document.createElement('div');
        controls.className = 'zibll-video-controls';
        controls.innerHTML = `
            <div class="zibll-video-progress-row">
                <span class="zibll-video-time zibll-video-time-current">0:00</span>
                <input type="range" class="zibll-video-scrubber" min="0" max="100" step="0.05" value="0" aria-label="播放进度" />
                <span class="zibll-video-time zibll-video-time-total">0:00</span>
            </div>
            <div class="zibll-video-actions-row">
                <div class="zibll-video-left">
                    <button type="button" class="zibll-video-btn zibll-video-btn-play" aria-label="播放或暂停">
                        <i class="fa-solid fa-play"></i>
                    </button>
                    <button type="button" class="zibll-video-btn zibll-video-btn-mute" aria-label="静音">
                        <i class="fa-solid fa-volume-high"></i>
                    </button>
                    <button type="button" class="zibll-video-btn zibll-video-btn-loop" aria-label="循环播放" title="循环播放">
                        <i class="fa-solid fa-repeat"></i>
                    </button>
                </div>
                <div class="zibll-video-right">
                    <div class="zibll-video-speed-group" role="group" aria-label="倍速控制"></div>
                    <button type="button" class="zibll-video-btn zibll-video-btn-fullscreen" aria-label="全屏">
                        <i class="fa-solid fa-expand"></i>
                    </button>
                </div>
            </div>
        `;

        cardEl.appendChild(titleBar);
        cardEl.appendChild(stage);
        cardEl.appendChild(controls);

        return {
            titleBar,
            stage,
            video,
            bigPlay,
            controls,
            scrubber: controls.querySelector('.zibll-video-scrubber'),
            currentTime: controls.querySelector('.zibll-video-time-current'),
            totalTime: controls.querySelector('.zibll-video-time-total'),
            playBtn: controls.querySelector('.zibll-video-btn-play'),
            playIcon: controls.querySelector('.zibll-video-btn-play i'),
            muteBtn: controls.querySelector('.zibll-video-btn-mute'),
            muteIcon: controls.querySelector('.zibll-video-btn-mute i'),
            loopBtn: controls.querySelector('.zibll-video-btn-loop'),
            speedGroup: controls.querySelector('.zibll-video-speed-group'),
            fullscreenBtn: controls.querySelector('.zibll-video-btn-fullscreen')
        };
    }

    function mountVideoCard(cardEl) {
        if (!cardEl || activeInstances.has(cardEl)) return;
        const src = (cardEl.dataset.src || '').trim();
        if (!src) return;

        const config = {
            src,
            title: cardEl.dataset.title || 'Video',
            poster: (cardEl.dataset.poster || '').trim(),
            autoplay: (cardEl.dataset.autoplay || 'false').toLowerCase() === 'true',
            loop: (cardEl.dataset.loop || 'false').toLowerCase() === 'true',
            muted: (cardEl.dataset.muted || 'false').toLowerCase() === 'true'
        };

        const ui = buildScaffold(cardEl, config);
        const state = {
            cardEl,
            config,
            ui,
            speed: 1,
            isScrubbing: false,
            disposed: false
        };
        activeInstances.set(cardEl, state);

        renderSpeedButtons(state);
        bindEvents(state);
        updateLoopUI(state);
        updateMuteUI(state);

        if (config.autoplay) {
            const p = ui.video.play();
            if (p && typeof p.catch === 'function') p.catch(() => {});
        }
    }

    function renderSpeedButtons(state) {
        const { speedGroup } = state.ui;
        if (!speedGroup) return;
        speedGroup.innerHTML = '';
        SPEED_OPTIONS.forEach(spd => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'zibll-video-speed-btn' + (Math.abs(spd - state.speed) < 0.01 ? ' is-active' : '');
            btn.textContent = spd + 'x';
            btn.addEventListener('click', () => {
                state.speed = spd;
                state.ui.video.playbackRate = spd;
                renderSpeedButtons(state);
            });
            speedGroup.appendChild(btn);
        });
    }

    function updatePlayUI(state) {
        const { video, playIcon, bigPlay } = state.ui;
        const playing = !video.paused && !video.ended;
        if (playIcon) playIcon.className = playing ? 'fa-solid fa-pause' : 'fa-solid fa-play';
        if (bigPlay) bigPlay.classList.toggle('is-hidden', playing);
        state.cardEl.classList.toggle('is-playing', playing);
    }

    function updateMuteUI(state) {
        const { video, muteIcon } = state.ui;
        if (muteIcon) muteIcon.className = video.muted ? 'fa-solid fa-volume-xmark' : 'fa-solid fa-volume-high';
    }

    function updateLoopUI(state) {
        const { video, loopBtn } = state.ui;
        if (loopBtn) loopBtn.classList.toggle('is-active', video.loop);
    }

    function updateProgressUI(state) {
        const { video, scrubber, currentTime, totalTime } = state.ui;
        const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
        if (!state.isScrubbing && scrubber) {
            scrubber.max = String(dur || 100);
            scrubber.value = String(video.currentTime || 0);
        }
        if (currentTime) currentTime.textContent = formatTime(video.currentTime);
        if (totalTime) totalTime.textContent = formatTime(dur);
    }

    function bindEvents(state) {
        const { video, playBtn, bigPlay, muteBtn, loopBtn, fullscreenBtn, scrubber, stage } = state.ui;

        const togglePlay = () => {
            if (video.paused || video.ended) {
                const p = video.play();
                if (p && typeof p.catch === 'function') p.catch(() => {});
            } else {
                video.pause();
            }
        };

        if (playBtn) playBtn.addEventListener('click', togglePlay);
        if (bigPlay) bigPlay.addEventListener('click', togglePlay);
        video.addEventListener('click', togglePlay);

        video.addEventListener('play', () => updatePlayUI(state));
        video.addEventListener('pause', () => updatePlayUI(state));
        video.addEventListener('ended', () => updatePlayUI(state));
        video.addEventListener('timeupdate', () => updateProgressUI(state));
        video.addEventListener('loadedmetadata', () => updateProgressUI(state));
        video.addEventListener('volumechange', () => updateMuteUI(state));

        if (muteBtn) {
            muteBtn.addEventListener('click', () => {
                video.muted = !video.muted;
            });
        }

        if (loopBtn) {
            loopBtn.addEventListener('click', () => {
                video.loop = !video.loop;
                updateLoopUI(state);
            });
        }

        if (fullscreenBtn) {
            fullscreenBtn.addEventListener('click', () => {
                if (document.fullscreenElement) {
                    document.exitFullscreen?.();
                } else if (stage.requestFullscreen) {
                    stage.requestFullscreen();
                } else if (video.webkitEnterFullscreen) {
                    video.webkitEnterFullscreen();
                }
            });
        }

        if (scrubber) {
            scrubber.addEventListener('input', () => {
                state.isScrubbing = true;
                const val = parseFloat(scrubber.value);
                if (Number.isFinite(val) && state.ui.currentTime) {
                    state.ui.currentTime.textContent = formatTime(val);
                }
            });
            const commit = () => {
                if (!state.isScrubbing) return;
                state.isScrubbing = false;
                const val = parseFloat(scrubber.value);
                if (Number.isFinite(val)) video.currentTime = val;
            };
            scrubber.addEventListener('change', commit);
            scrubber.addEventListener('mouseup', commit);
            scrubber.addEventListener('touchend', commit);
        }
    }

    function scanAndMountAll(root) {
        const scope = root && typeof root.querySelectorAll === 'function' ? root : document;
        scope.querySelectorAll('.zibll-video-container[data-video-player="true"]').forEach(card => {
            mountVideoCard(card);
        });
    }

    function observeDynamicPostContent() {
        if (bodyMutationObserver) {
            bodyMutationObserver.disconnect();
            bodyMutationObserver = null;
        }
        const postSection = document.getElementById('post-content-section');
        if (!postSection) return;
        bodyMutationObserver = new MutationObserver(() => scanAndMountAll(postSection));
        bodyMutationObserver.observe(postSection, { childList: true, subtree: true });
    }

    function mount() {
        scanAndMountAll(document);
        observeDynamicPostContent();
    }

    function unmount() {
        if (bodyMutationObserver) {
            bodyMutationObserver.disconnect();
            bodyMutationObserver = null;
        }
        activeInstances.forEach(state => {
            state.disposed = true;
            try {
                state.ui.video.pause();
                state.ui.video.removeAttribute('src');
                state.ui.video.load();
            } catch (_) {}
        });
        activeInstances.clear();
    }

    function refresh() {
        scanAndMountAll(document);
    }

    if (window.WindBlogLifecycle && typeof window.WindBlogLifecycle.register === 'function') {
        window.WindBlogLifecycle.register('video-block', {
            mount: mount,
            unmount: unmount,
            refresh: refresh
        });
    } else {
        document.addEventListener('DOMContentLoaded', mount, { once: true });
    }
})();