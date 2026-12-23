// /assets/js/post-cover-video.js
// Handles two video-cover behaviors under the WindBlogLifecycle contract:
// 1. Article list hover preview ([data-cover-video-src]): lazy-loads and auto-plays
//    muted looping video after brief hover intent, with a lightweight equalizer +
//    muted indicator and bottom progress hairline; resets cleanly to poster on leave.
// 2. Article detail cinema hero player ([data-post-video-hero="true"]): custom
//    overlay controls (play/pause, mute/volume, scrubber, speed menu, loop, PiP,
//    fullscreen, keyboard shortcuts) built strictly with DOM APIs (Trusted Types safe).
(function () {
    'use strict';

    const SVG_NS = 'http://www.w3.org/2000/svg';
    const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2];
    const HOVER_DELAY_MS = 120;
    const CONTROLS_HIDE_DELAY_MS = 2500;

    const hoverStates = new Map();
    const heroStates = new Map();
    let visibilityListenerBound = false;

    function prefersReducedMotion() {
        return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }

    function formatTime(seconds) {
        if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) {
            return '0:00';
        }
        const total = Math.floor(seconds);
        const hrs = Math.floor(total / 3600);
        const mins = Math.floor((total % 3600) / 60);
        const secs = total % 60;
        if (hrs > 0) {
            return hrs + ':' + String(mins).padStart(2, '0') + ':' + String(secs).padStart(2, '0');
        }
        return mins + ':' + String(secs).padStart(2, '0');
    }

    function createSvgIcon(paths, size) {
        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('width', String(size || 18));
        svg.setAttribute('height', String(size || 18));
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '2');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        svg.setAttribute('aria-hidden', 'true');
        paths.forEach((def) => {
            const el = document.createElementNS(SVG_NS, def.tag || 'path');
            Object.keys(def).forEach((k) => {
                if (k !== 'tag') el.setAttribute(k, String(def[k]));
            });
            svg.appendChild(el);
        });
        return svg;
    }

    function iconPlay() {
        return createSvgIcon([{ tag: 'path', d: 'M8 5.14v13.72a1 1 0 0 0 1.5.86l11-6.86a1 1 0 0 0 0-1.72l-11-6.86A1 1 0 0 0 8 5.14Z', fill: 'currentColor', stroke: 'none' }], 18);
    }

    function iconPause() {
        return createSvgIcon([
            { tag: 'rect', x: '6', y: '4', width: '4', height: '16', rx: '1', fill: 'currentColor', stroke: 'none' },
            { tag: 'rect', x: '14', y: '4', width: '4', height: '16', rx: '1', fill: 'currentColor', stroke: 'none' }
        ], 18);
    }

    function iconVolumeOn() {
        return createSvgIcon([
            { tag: 'polygon', points: '11 5 6 9 2 9 2 15 6 15 11 19 11 5' },
            { tag: 'path', d: 'M15.54 8.46a5 5 0 0 1 0 7.07' },
            { tag: 'path', d: 'M19.07 4.93a10 10 0 0 1 0 14.14' }
        ], 18);
    }

    function iconVolumeMute() {
        return createSvgIcon([
            { tag: 'polygon', points: '11 5 6 9 2 9 2 15 6 15 11 19 11 5' },
            { tag: 'line', x1: '22', y1: '9', x2: '16', y2: '15' },
            { tag: 'line', x1: '16', y1: '9', x2: '22', y2: '15' }
        ], 18);
    }

    function iconLoop() {
        return createSvgIcon([
            { tag: 'path', d: 'm17 2 4 4-4 4' },
            { tag: 'path', d: 'M3 11v-1a4 4 0 0 1 4-4h14' },
            { tag: 'path', d: 'm7 22-4-4 4-4' },
            { tag: 'path', d: 'M21 13v1a4 4 0 0 1-4 4H3' }
        ], 17);
    }

    function iconPip() {
        return createSvgIcon([
            { tag: 'rect', x: '2', y: '4', width: '20', height: '16', rx: '2' },
            { tag: 'rect', x: '12', y: '12', width: '7', height: '5', rx: '1', fill: 'currentColor', stroke: 'none' }
        ], 17);
    }

    function iconExpand() {
        return createSvgIcon([
            { tag: 'path', d: 'M8 3H5a2 2 0 0 0-2 2v3' },
            { tag: 'path', d: 'M21 8V5a2 2 0 0 0-2-2h-3' },
            { tag: 'path', d: 'M3 16v3a2 2 0 0 0 2 2h3' },
            { tag: 'path', d: 'M16 21h3a2 2 0 0 0 2-2v-3' }
        ], 17);
    }

    function iconCompress() {
        return createSvgIcon([
            { tag: 'path', d: 'M8 3v3a2 2 0 0 1-2 2H3' },
            { tag: 'path', d: 'M21 8h-3a2 2 0 0 1-2-2V3' },
            { tag: 'path', d: 'M3 16h3a2 2 0 0 1 2 2v3' },
            { tag: 'path', d: 'M16 21v-3a2 2 0 0 1 2-2h3' }
        ], 17);
    }

    function setButtonIcon(button, iconNode) {
        while (button.firstChild) {
            button.removeChild(button.firstChild);
        }
        button.appendChild(iconNode);
    }

    // ---- 1. List Hover Preview ----
    function stopHoverPreview(state) {
        if (!state) return;
        if (state.timer) {
            window.clearTimeout(state.timer);
            state.timer = null;
        }
        state.container.classList.remove('is-hover-loading', 'is-hover-playing');
        if (state.progressFill) {
            state.progressFill.style.width = '0%';
        }
        try {
            state.video.pause();
            if (state.video.readyState > 0) {
                state.video.currentTime = 0;
            }
        } catch (_) {}
    }

    function mountHoverPreview(container) {
        if (!container || hoverStates.has(container)) return;
        const src = (container.getAttribute('data-cover-video-src') || '').trim();
        const video = container.querySelector('video.post-list-cover-video');
        if (!src || !video) return;

        const progressFill = container.querySelector('.post-list-video-progress > span');
        const state = {
            container,
            video,
            src,
            progressFill,
            timer: null,
            active: false,
            listeners: []
        };
        hoverStates.set(container, state);

        const listen = (target, type, fn, opts) => {
            target.addEventListener(type, fn, opts);
            state.listeners.push(() => target.removeEventListener(type, fn, opts));
        };

        const start = (ev) => {
            if (ev && ev.pointerType === 'touch') return;
            if (prefersReducedMotion()) return;
            state.active = true;
            if (state.timer) window.clearTimeout(state.timer);
            state.timer = window.setTimeout(() => {
                state.timer = null;
                if (!state.active) return;
                if (!video.getAttribute('src')) {
                    video.setAttribute('src', state.src);
                }
                video.muted = true;
                video.loop = true;
                video.playsInline = true;
                container.classList.add('is-hover-loading');
                const p = video.play();
                if (p && typeof p.catch === 'function') {
                    p.catch(() => {
                        container.classList.remove('is-hover-loading', 'is-hover-playing');
                    });
                }
            }, HOVER_DELAY_MS);
        };

        const stop = () => {
            state.active = false;
            stopHoverPreview(state);
        };

        listen(container, 'pointerenter', start);
        listen(container, 'pointerleave', stop);
        listen(container, 'pointercancel', stop);

        listen(video, 'playing', () => {
            if (!state.active) {
                stopHoverPreview(state);
                return;
            }
            container.classList.remove('is-hover-loading');
            container.classList.add('is-hover-playing');
        });

        listen(video, 'timeupdate', () => {
            if (!state.active || !progressFill) return;
            const dur = video.duration;
            if (Number.isFinite(dur) && dur > 0) {
                const pct = Math.max(0, Math.min(100, (video.currentTime / dur) * 100));
                progressFill.style.width = pct.toFixed(2) + '%';
            }
        });

        listen(video, 'error', () => {
            container.classList.remove('is-hover-loading', 'is-hover-playing');
            if (progressFill) progressFill.style.width = '0%';
        });
    }

    // ---- 2. Article Detail Cinema Hero Player ----
    function mountHeroPlayer(stage) {
        if (!stage || heroStates.has(stage)) return;
        const video = stage.querySelector('video.post-video-hero-video');
        if (!video) return;

        // Upgrade from native controls to custom overlay player
        video.removeAttribute('controls');

        const labels = {
            play: stage.getAttribute('data-label-play') || '播放',
            pause: stage.getAttribute('data-label-pause') || '暂停',
            mute: stage.getAttribute('data-label-mute') || '静音',
            unmute: stage.getAttribute('data-label-unmute') || '取消静音',
            speed: stage.getAttribute('data-label-speed') || '倍速',
            loop: stage.getAttribute('data-label-loop') || '循环',
            pip: stage.getAttribute('data-label-pip') || '画中画',
            fullscreen: stage.getAttribute('data-label-fullscreen') || '全屏'
        };

        const posterEl = stage.querySelector('.post-video-hero-poster');

        // Big center play button
        const bigPlay = document.createElement('button');
        bigPlay.type = 'button';
        bigPlay.className = 'post-video-hero-bigplay';
        bigPlay.setAttribute('aria-label', labels.play);
        const bigPlayIcon = createSvgIcon([
            { tag: 'path', d: 'M8 5.14v13.72a1 1 0 0 0 1.5.86l11-6.86a1 1 0 0 0 0-1.72l-11-6.86A1 1 0 0 0 8 5.14Z', fill: 'currentColor', stroke: 'none' }
        ], 28);
        bigPlay.appendChild(bigPlayIcon);
        stage.appendChild(bigPlay);

        // Overlay bottom control bar
        const controls = document.createElement('div');
        controls.className = 'post-video-hero-controls';

        // Scrubber bar
        const progressWrap = document.createElement('div');
        progressWrap.className = 'post-video-hero-progress-wrap';
        const progressTrack = document.createElement('div');
        progressTrack.className = 'post-video-hero-progress-track';
        const progressBuffered = document.createElement('div');
        progressBuffered.className = 'post-video-hero-progress-buffered';
        const progressPlayed = document.createElement('div');
        progressPlayed.className = 'post-video-hero-progress-played';
        const scrubber = document.createElement('input');
        scrubber.type = 'range';
        scrubber.className = 'post-video-hero-scrubber';
        scrubber.min = '0';
        scrubber.max = '100';
        scrubber.step = '0.05';
        scrubber.value = '0';
        scrubber.setAttribute('aria-label', labels.play);
        progressTrack.appendChild(progressBuffered);
        progressTrack.appendChild(progressPlayed);
        progressWrap.appendChild(progressTrack);
        progressWrap.appendChild(scrubber);
        controls.appendChild(progressWrap);

        // Actions row
        const bar = document.createElement('div');
        bar.className = 'post-video-hero-bar';

        const left = document.createElement('div');
        left.className = 'post-video-hero-group';

        const playBtn = document.createElement('button');
        playBtn.type = 'button';
        playBtn.className = 'post-video-hero-btn';
        playBtn.setAttribute('aria-label', labels.play);
        playBtn.appendChild(iconPlay());

        const volumeWrap = document.createElement('div');
        volumeWrap.className = 'post-video-hero-volume';
        const muteBtn = document.createElement('button');
        muteBtn.type = 'button';
        muteBtn.className = 'post-video-hero-btn';
        muteBtn.setAttribute('aria-label', labels.mute);
        muteBtn.appendChild(iconVolumeOn());

        const volumeSlider = document.createElement('input');
        volumeSlider.type = 'range';
        volumeSlider.className = 'post-video-hero-volume-slider';
        volumeSlider.min = '0';
        volumeSlider.max = '1';
        volumeSlider.step = '0.05';
        volumeSlider.value = String(video.volume);
        volumeSlider.setAttribute('aria-label', labels.mute);
        volumeWrap.appendChild(muteBtn);
        volumeWrap.appendChild(volumeSlider);

        const timeDisplay = document.createElement('span');
        timeDisplay.className = 'post-video-hero-time';
        timeDisplay.textContent = '0:00 / 0:00';

        left.appendChild(playBtn);
        left.appendChild(volumeWrap);
        left.appendChild(timeDisplay);

        const right = document.createElement('div');
        right.className = 'post-video-hero-group';

        // Speed selector
        const speedWrap = document.createElement('div');
        speedWrap.className = 'post-video-hero-speed-wrap';
        const speedBtn = document.createElement('button');
        speedBtn.type = 'button';
        speedBtn.className = 'post-video-hero-btn post-video-hero-speed-btn';
        speedBtn.textContent = labels.speed;
        speedBtn.setAttribute('aria-label', labels.speed);
        speedBtn.setAttribute('aria-haspopup', 'true');
        speedBtn.setAttribute('aria-expanded', 'false');

        const speedMenu = document.createElement('div');
        speedMenu.className = 'post-video-hero-speed-menu';
        speedMenu.setAttribute('role', 'menu');
        const speedButtons = new Map();
        SPEED_OPTIONS.forEach((rate) => {
            const opt = document.createElement('button');
            opt.type = 'button';
            opt.className = 'post-video-hero-speed-opt' + (rate === 1 ? ' is-active' : '');
            opt.textContent = rate + 'x';
            opt.setAttribute('role', 'menuitem');
            speedButtons.set(rate, opt);
            speedMenu.appendChild(opt);
        });
        speedWrap.appendChild(speedMenu);
        speedWrap.appendChild(speedBtn);

        const loopBtn = document.createElement('button');
        loopBtn.type = 'button';
        loopBtn.className = 'post-video-hero-btn';
        loopBtn.setAttribute('aria-label', labels.loop);
        loopBtn.title = labels.loop;
        loopBtn.appendChild(iconLoop());

        const pipBtn = document.createElement('button');
        pipBtn.type = 'button';
        pipBtn.className = 'post-video-hero-btn';
        pipBtn.setAttribute('aria-label', labels.pip);
        pipBtn.title = labels.pip;
        pipBtn.appendChild(iconPip());
        if (!document.pictureInPictureEnabled || typeof video.requestPictureInPicture !== 'function') {
            pipBtn.hidden = true;
        }

        const fullscreenBtn = document.createElement('button');
        fullscreenBtn.type = 'button';
        fullscreenBtn.className = 'post-video-hero-btn';
        fullscreenBtn.setAttribute('aria-label', labels.fullscreen);
        fullscreenBtn.title = labels.fullscreen;
        fullscreenBtn.appendChild(iconExpand());

        right.appendChild(speedWrap);
        right.appendChild(loopBtn);
        right.appendChild(pipBtn);
        right.appendChild(fullscreenBtn);

        bar.appendChild(left);
        bar.appendChild(right);
        controls.appendChild(bar);
        stage.appendChild(controls);

        const state = {
            stage,
            video,
            posterEl,
            bigPlay,
            controls,
            hideTimer: null,
            isScrubbing: false,
            lastVolume: video.volume > 0 ? video.volume : 1,
            speed: 1,
            listeners: [],
            createdNodes: [bigPlay, controls]
        };
        heroStates.set(stage, state);

        const listen = (target, type, fn, opts) => {
            target.addEventListener(type, fn, opts);
            state.listeners.push(() => target.removeEventListener(type, fn, opts));
        };

        const closeSpeedMenu = () => {
            speedWrap.classList.remove('is-open');
            speedBtn.setAttribute('aria-expanded', 'false');
        };

        const clearHideTimer = () => {
            if (state.hideTimer) {
                window.clearTimeout(state.hideTimer);
                state.hideTimer = null;
            }
        };

        const scheduleHide = () => {
            clearHideTimer();
            if (video.paused || video.ended || speedWrap.classList.contains('is-open')) {
                stage.classList.remove('is-controls-hidden');
                return;
            }
            state.hideTimer = window.setTimeout(() => {
                if (!video.paused && !video.ended && !speedWrap.classList.contains('is-open')) {
                    stage.classList.add('is-controls-hidden');
                }
            }, CONTROLS_HIDE_DELAY_MS);
        };

        const revealControls = () => {
            stage.classList.remove('is-controls-hidden');
            scheduleHide();
        };

        const updatePlayUI = () => {
            const playing = !video.paused && !video.ended;
            stage.classList.toggle('is-playing', playing);
            if (playing) {
                stage.classList.add('is-started');
                setButtonIcon(playBtn, iconPause());
                playBtn.setAttribute('aria-label', labels.pause);
                scheduleHide();
            } else {
                setButtonIcon(playBtn, iconPlay());
                playBtn.setAttribute('aria-label', labels.play);
                stage.classList.remove('is-controls-hidden');
                clearHideTimer();
            }
        };

        const updateVolumeUI = () => {
            const muted = video.muted || video.volume === 0;
            setButtonIcon(muteBtn, muted ? iconVolumeMute() : iconVolumeOn());
            muteBtn.setAttribute('aria-label', muted ? labels.unmute : labels.mute);
            volumeSlider.value = muted ? '0' : String(video.volume);
        };

        const updateTimeAndProgress = () => {
            const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
            const cur = Number.isFinite(video.currentTime) ? video.currentTime : 0;
            if (!state.isScrubbing) {
                scrubber.max = String(dur || 100);
                scrubber.value = String(dur > 0 ? cur : 0);
                const pct = dur > 0 ? Math.max(0, Math.min(100, (cur / dur) * 100)) : 0;
                progressPlayed.style.width = pct.toFixed(2) + '%';
            }
            if (dur > 0 && video.buffered && video.buffered.length > 0) {
                const end = video.buffered.end(video.buffered.length - 1);
                const bPct = Math.max(0, Math.min(100, (end / dur) * 100));
                progressBuffered.style.width = bPct.toFixed(2) + '%';
            }
            timeDisplay.textContent = formatTime(cur) + ' / ' + formatTime(dur);
        };

        const updateFullscreenUI = () => {
            const isFs = document.fullscreenElement === stage;
            stage.classList.toggle('is-fullscreen', isFs);
            setButtonIcon(fullscreenBtn, isFs ? iconCompress() : iconExpand());
        };

        const togglePlay = () => {
            if (video.paused || video.ended) {
                stage.classList.add('is-started');
                const p = video.play();
                if (p && typeof p.catch === 'function') p.catch(() => {});
            } else {
                video.pause();
            }
        };

        const toggleMute = () => {
            if (video.muted || video.volume === 0) {
                video.muted = false;
                if (video.volume === 0) video.volume = state.lastVolume || 1;
            } else {
                state.lastVolume = video.volume;
                video.muted = true;
            }
        };

        const toggleFullscreen = () => {
            if (document.fullscreenElement) {
                if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
            } else if (stage.requestFullscreen) {
                stage.requestFullscreen().catch(() => {});
            } else if (video.webkitEnterFullscreen) {
                video.webkitEnterFullscreen();
            }
        };

        listen(bigPlay, 'click', (e) => {
            e.stopPropagation();
            togglePlay();
        });
        listen(playBtn, 'click', (e) => {
            e.stopPropagation();
            togglePlay();
        });
        listen(video, 'click', togglePlay);
        if (posterEl) {
            listen(posterEl, 'click', togglePlay);
        }
        listen(controls, 'click', (e) => e.stopPropagation());

        listen(muteBtn, 'click', toggleMute);
        listen(volumeSlider, 'input', () => {
            const val = parseFloat(volumeSlider.value);
            if (!Number.isFinite(val)) return;
            video.volume = Math.max(0, Math.min(1, val));
            video.muted = val === 0;
            if (val > 0) state.lastVolume = val;
        });

        listen(loopBtn, 'click', () => {
            video.loop = !video.loop;
            loopBtn.classList.toggle('is-active', video.loop);
        });

        listen(pipBtn, 'click', () => {
            if (document.pictureInPictureElement) {
                document.exitPictureInPicture().catch(() => {});
            } else if (typeof video.requestPictureInPicture === 'function') {
                video.requestPictureInPicture().catch(() => {});
            }
        });

        listen(fullscreenBtn, 'click', toggleFullscreen);
        listen(document, 'fullscreenchange', updateFullscreenUI);

        listen(speedBtn, 'click', (e) => {
            e.stopPropagation();
            const open = speedWrap.classList.toggle('is-open');
            speedBtn.setAttribute('aria-expanded', String(open));
            if (open) {
                clearHideTimer();
                stage.classList.remove('is-controls-hidden');
            } else {
                scheduleHide();
            }
        });

        speedButtons.forEach((opt, rate) => {
            listen(opt, 'click', (e) => {
                e.stopPropagation();
                state.speed = rate;
                video.playbackRate = rate;
                speedBtn.textContent = rate === 1 ? labels.speed : rate + 'x';
                speedButtons.forEach((btn, r) => btn.classList.toggle('is-active', r === rate));
                closeSpeedMenu();
                scheduleHide();
            });
        });

        listen(document, 'click', (e) => {
            if (!speedWrap.contains(e.target)) {
                closeSpeedMenu();
            }
        });

        listen(scrubber, 'input', () => {
            state.isScrubbing = true;
            const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
            const val = parseFloat(scrubber.value);
            if (Number.isFinite(val)) {
                const pct = dur > 0 ? Math.max(0, Math.min(100, (val / dur) * 100)) : 0;
                progressPlayed.style.width = pct.toFixed(2) + '%';
                timeDisplay.textContent = formatTime(val) + ' / ' + formatTime(dur);
            }
        });

        const commitSeek = () => {
            if (!state.isScrubbing) return;
            state.isScrubbing = false;
            const val = parseFloat(scrubber.value);
            if (Number.isFinite(val) && Number.isFinite(video.duration) && video.duration > 0) {
                video.currentTime = Math.max(0, Math.min(video.duration, val));
            }
        };
        listen(scrubber, 'change', commitSeek);
        listen(scrubber, 'mouseup', commitSeek);
        listen(scrubber, 'touchend', commitSeek);

        listen(video, 'play', updatePlayUI);
        listen(video, 'pause', updatePlayUI);
        listen(video, 'ended', updatePlayUI);
        listen(video, 'timeupdate', updateTimeAndProgress);
        listen(video, 'progress', updateTimeAndProgress);
        listen(video, 'loadedmetadata', updateTimeAndProgress);
        listen(video, 'volumechange', updateVolumeUI);

        listen(stage, 'pointermove', revealControls);
        listen(stage, 'pointerenter', revealControls);
        listen(stage, 'pointerleave', () => {
            if (!video.paused && !video.ended && !speedWrap.classList.contains('is-open')) {
                scheduleHide();
            }
        });
        listen(stage, 'keydown', (e) => {
            const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
            if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
            if (e.key === ' ' || e.key === 'k' || e.key === 'K') {
                e.preventDefault();
                togglePlay();
                revealControls();
            } else if (e.key === 'm' || e.key === 'M') {
                e.preventDefault();
                toggleMute();
                revealControls();
            } else if (e.key === 'f' || e.key === 'F') {
                e.preventDefault();
                toggleFullscreen();
            } else if (e.key === 'ArrowLeft') {
                e.preventDefault();
                video.currentTime = Math.max(0, (video.currentTime || 0) - 5);
                revealControls();
            } else if (e.key === 'ArrowRight') {
                e.preventDefault();
                const maxDur = Number.isFinite(video.duration) ? video.duration : Infinity;
                video.currentTime = Math.min(maxDur, (video.currentTime || 0) + 5);
                revealControls();
            }
        });

        updateVolumeUI();
        updateTimeAndProgress();
        updatePlayUI();
    }

    function onVisibilityChange() {
        if (document.hidden) {
            hoverStates.forEach((state) => {
                state.active = false;
                stopHoverPreview(state);
            });
        }
    }

    function scanAndMount(root) {
        const scope = root && typeof root.querySelectorAll === 'function' ? root : document;
        scope.querySelectorAll('[data-cover-video-src]').forEach(mountHoverPreview);
        scope.querySelectorAll('[data-post-video-hero="true"]').forEach(mountHeroPlayer);
    }

    function mount() {
        if (!visibilityListenerBound) {
            document.addEventListener('visibilitychange', onVisibilityChange);
            visibilityListenerBound = true;
        }
        scanAndMount(document.getElementById('pjax-container') || document);
    }

    function unmount() {
        hoverStates.forEach((state) => {
            state.active = false;
            stopHoverPreview(state);
            state.listeners.forEach((off) => off());
            try {
                state.video.removeAttribute('src');
                state.video.load();
            } catch (_) {}
        });
        hoverStates.clear();

        heroStates.forEach((state) => {
            if (state.hideTimer) {
                window.clearTimeout(state.hideTimer);
                state.hideTimer = null;
            }
            state.listeners.forEach((off) => off());
            if (document.pictureInPictureElement === state.video && document.exitPictureInPicture) {
                document.exitPictureInPicture().catch(() => {});
            }
            try {
                state.video.pause();
                state.video.removeAttribute('src');
                state.video.load();
            } catch (_) {}
            state.createdNodes.forEach((node) => {
                if (node && node.parentNode) node.parentNode.removeChild(node);
            });
            state.stage.classList.remove('is-playing', 'is-started', 'is-controls-hidden', 'is-fullscreen');
            state.video.setAttribute('controls', '');
        });
        heroStates.clear();
    }

    function refresh() {
        scanAndMount(document.getElementById('pjax-container') || document);
    }

    if (window.WindBlogLifecycle && typeof window.WindBlogLifecycle.register === 'function') {
        window.WindBlogLifecycle.register('post-cover-video', {
            mount: mount,
            unmount: unmount,
            refresh: refresh
        });
    } else {
        document.addEventListener('DOMContentLoaded', mount, { once: true });
    }
})();
