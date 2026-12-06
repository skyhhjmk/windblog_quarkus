(function () {
    'use strict';

    const FONT_STACK = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", "Source Han Sans SC", "WenQuanYi Micro Hei", system-ui, -apple-system, sans-serif';
    const MONO_STACK = '"JetBrains Mono", "Fira Code", "SFMono-Regular", Consolas, Menlo, monospace';

    const MULTI_RATIOS = {
        '16-9': { label: '16x9', width: 1280, height: 720, previewW: 640, previewH: 360 },
        '1-1': { label: '1x1', width: 1080, height: 1080, previewW: 540, previewH: 540 },
        '3-4': { label: '3x4', width: 900, height: 1200, previewW: 450, previewH: 600 },
        '9-16': { label: '9x16', width: 1080, height: 1920, previewW: 360, previewH: 640 }
    };

    const BRAND_PALETTES = {
        k8s: { bg: '#2f6ce5', arc: '#2b86e5', badge: '#1d4ed8' },
        emerald: { bg: '#047857', arc: '#10b981', badge: '#065f46' },
        crimson: { bg: '#be123c', arc: '#f43f5e', badge: '#9f1239' },
        violet: { bg: '#5b21b6', arc: '#8b5cf6', badge: '#4c1d95' },
        amber: { bg: '#c2410c', arc: '#f59e0b', badge: '#9a3412' }
    };

    const MAIN_THEMES = {
        gold: ['#fff67a', '#ffca28', '#ff9800'],
        fire: ['#ffe066', '#ff7b29', '#ef233c'],
        cyan: ['#e0faff', '#38e8ff', '#0284c7'],
        pink: ['#fbcfe8', '#e879f9', '#9333ea'],
        white: ['#ffffff', '#f4f4f5', '#cbd5e1']
    };

    const PRESETS = {
        code: {
            line1Prefix: '这',
            line1Badge: 'TM',
            line1Suffix: '是',
            badgeColor: '#ef332a',
            line2Main: '代码',
            mainTheme: 'gold',
            line3Text: '写出来的',
            line3Accent: '?',
            showCodeBg: true,
            codeSnippet: 'import bpy\n# generate procedural scene\nbird = bpy.data.objects["pelican"]\nbike = bpy.data.objects["bicycle"]\nbike.location.x = 24\nbike.keyframe_insert("location", frame=1)'
        },
        tutorial: {
            line1Prefix: '3分钟',
            line1Badge: '彻底',
            line1Suffix: '搞懂',
            badgeColor: '#0891b2',
            line2Main: 'Docker',
            mainTheme: 'cyan',
            line3Text: '底层原理',
            line3Accent: '!',
            showCodeBg: true,
            codeSnippet: 'FROM eclipse-temurin:21-jre\nWORKDIR /app\nCOPY target/app.jar ./\nEXPOSE 8080\nENTRYPOINT ["java", "-jar", "app.jar"]'
        },
        review: {
            line1Prefix: '千万',
            line1Badge: '别买',
            line1Suffix: '这种',
            badgeColor: '#ef332a',
            line2Main: '智商税',
            mainTheme: 'fire',
            line3Text: '实测拆解',
            line3Accent: '!',
            showCodeBg: false,
            codeSnippet: ''
        },
        opensource: {
            line1Prefix: '这个',
            line1Badge: '免费',
            line1Suffix: '开源',
            badgeColor: '#16a34a',
            line2Main: 'AI神器',
            mainTheme: 'gold',
            line3Text: '太好用了',
            line3Accent: '!',
            showCodeBg: true,
            codeSnippet: 'git clone https://github.com/demo/ai-tool\ncd ai-tool && pnpm install\npnpm run dev --port 3000\n# ready in 182ms'
        }
    };

    let cleanupFns = [];
    let state = null;
    let toastTimer = null;

    function defaultState() {
        return {
            style: 'viral',
            width: 1280,
            height: 720,
            line1Prefix: PRESETS.code.line1Prefix,
            line1Badge: PRESETS.code.line1Badge,
            line1Suffix: PRESETS.code.line1Suffix,
            badgeColor: PRESETS.code.badgeColor,
            badgeTilt: -7,
            line2Main: PRESETS.code.line2Main,
            mainTheme: PRESETS.code.mainTheme,
            line3Text: PRESETS.code.line3Text,
            line3Accent: PRESETS.code.line3Accent,
            bgImage: null,
            bgImageName: '',
            bgScale: 100,
            bgOffsetX: 0,
            bgOffsetY: 0,
            bgFlipX: false,
            maskOpacity: 88,
            showCodeBg: true,
            codeSnippet: PRESETS.code.codeSnippet,
            textSide: 'left',
            fontScale: 100,
            strokeScale: 100,
            // Geek Ribbon style
            ribbonTitle: 'QWEN 4',
            ribbonSub: '35B-A3B',
            ribbonStamp1: '开箱',
            ribbonStamp2: '实测',
            ribbonTagline: '有种本地AI玩家要升天的预感！',
            ribbonBgText: 'QWEN 4  35B-A3B',
            ribbonAccent: '#1d4ed8',
            // Brand Split style
            brandPalette: 'k8s',
            brandShort: 'K8s',
            brandName: 'kubernetes',
            brandHook1: '听说',
            brandHook2: '我很难？',
            // Multi-Column Versus style
            colCount: 4,
            colLogoScale: 100,
            columns: [
                { color: '#009688', label: 'REST', badge: 'API', image: null, imageSrc: '', imageName: '' },
                { color: '#ffffff', label: 'GraphQL', badge: 'GQL', image: null, imageSrc: '', imageName: '' },
                { color: '#27272a', label: 'gRPC', badge: 'RPC', image: null, imageSrc: '', imageName: '' },
                { color: '#0269b2', label: 'tRPC', badge: 'TS', image: null, imageSrc: '', imageName: '' }
            ]
        };
    }

    function bind(el, event, handler, options) {
        if (!el) return;
        el.addEventListener(event, handler, options);
        cleanupFns.push(() => el.removeEventListener(event, handler, options));
    }

    function drawRoundedRect(ctx, x, y, w, h, r) {
        const radius = Math.min(r, w / 2, h / 2);
        ctx.beginPath();
        ctx.moveTo(x + radius, y);
        ctx.arcTo(x + w, y, x + w, y + h, radius);
        ctx.arcTo(x + w, y + h, x, y + h, radius);
        ctx.arcTo(x, y + h, x, y, radius);
        ctx.arcTo(x, y, x + w, y, radius);
        ctx.closePath();
    }

    function drawDefaultBackdrop(ctx, W, H, side, isCompact, photoStageH) {
        // Warm studio slate gradient so the cover looks vivid even before uploading a photo
        const bgGrad = ctx.createLinearGradient(0, 0, W, H);
        bgGrad.addColorStop(0, '#171412');
        bgGrad.addColorStop(0.55, '#474c52');
        bgGrad.addColorStop(1, '#2d3238');
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, W, H);

        // Subtle horizontal studio slats / architectural lines on the subject area
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
        ctx.lineWidth = Math.max(2, Math.min(W, H) * 0.012);
        const slatMaxY = isCompact ? photoStageH : H;
        for (let i = 1; i <= 5; i++) {
            const y = slatMaxY * (0.16 * i + 0.06);
            ctx.beginPath();
            ctx.moveTo(0, y);
            ctx.lineTo(W, y);
            ctx.stroke();
        }

        // Ambient warm spotlight centered on the subject area
        const spotX = isCompact ? W * 0.50 : (side === 'left' ? W * 0.74 : W * 0.26);
        const spotY = isCompact ? photoStageH * 0.48 : H * 0.44;
        const spot = ctx.createRadialGradient(spotX, spotY, W * 0.03, spotX, spotY, Math.max(W, photoStageH) * 0.55);
        spot.addColorStop(0, 'rgba(251, 191, 36, 0.30)');
        spot.addColorStop(0.45, 'rgba(56, 189, 248, 0.15)');
        spot.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = spot;
        ctx.fillRect(0, 0, W, H);

        // Minimalist geometric focal badge (placeholder hint) on subject side
        const cx = isCompact ? W * 0.50 : (side === 'left' ? W * 0.75 : W * 0.25);
        const cy = isCompact ? photoStageH * 0.48 : H * 0.50;
        const r = Math.min(W, isCompact ? photoStageH : H) * 0.24;

        ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(251, 191, 36, 0.24)';
        ctx.lineWidth = 2;
        ctx.setLineDash([10, 10]);
        ctx.beginPath();
        ctx.arc(cx, cy, r * 1.24, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        // Play triangle icon in the center of the placeholder halo
        ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
        ctx.beginPath();
        ctx.moveTo(cx - r * 0.24, cy - r * 0.34);
        ctx.lineTo(cx + r * 0.40, cy);
        ctx.lineTo(cx - r * 0.24, cy + r * 0.34);
        ctx.closePath();
        ctx.fill();

        ctx.restore();
    }

    function drawUserPhoto(ctx, W, H, img, isCompact, photoStageH) {
        const iw = img.naturalWidth || img.width;
        const ih = img.naturalHeight || img.height;
        if (!iw || !ih) return;

        // In top-bottom split mode, frame the photo inside the top subject stage so the subject is never hidden under bottom text
        const stageH = isCompact ? photoStageH : H;
        const baseScale = Math.max(W / iw, stageH / ih);
        const userScale = (state.bgScale || 100) / 100;
        const drawW = iw * baseScale * userScale;
        const drawH = ih * baseScale * userScale;
        const dx = (W - drawW) / 2 + (state.bgOffsetX / 100) * W;
        const dy = (stageH - drawH) / 2 + (state.bgOffsetY / 100) * stageH;

        ctx.save();
        if (isCompact) {
            ctx.fillStyle = '#110d0b';
            ctx.fillRect(0, 0, W, H);
            ctx.beginPath();
            ctx.rect(0, 0, W, Math.min(H, stageH + H * 0.08));
            ctx.clip();
        }
        if (state.bgFlipX) {
            ctx.translate(W, 0);
            ctx.scale(-1, 1);
            ctx.drawImage(img, W - dx - drawW, dy, drawW, drawH);
        } else {
            ctx.drawImage(img, dx, dy, drawW, drawH);
        }
        ctx.restore();
    }

    function drawDirectionalMask(ctx, W, H, side, opacityPct, isCompact, photoStageH) {
        const alpha = Math.max(0, Math.min(1, opacityPct / 100));

        if (isCompact) {
            // Top-bottom split backdrop: keep top subject crisp & bright, feather smoothly into a solid dark bottom stage for text
            const featherTop = Math.max(0, photoStageH - H * 0.14);
            const solidStart = Math.min(H, photoStageH + H * 0.02);
            const bottomAlpha = Math.max(0.88, Math.min(1, 0.72 + 0.28 * alpha));

            const vGrad = ctx.createLinearGradient(0, featherTop, 0, solidStart);
            vGrad.addColorStop(0, 'rgba(17, 13, 11, 0)');
            vGrad.addColorStop(0.55, `rgba(17, 13, 11, ${(0.72 * bottomAlpha).toFixed(3)})`);
            vGrad.addColorStop(1, `rgba(17, 13, 11, ${bottomAlpha.toFixed(3)})`);
            ctx.fillStyle = vGrad;
            ctx.fillRect(0, featherTop, W, solidStart - featherTop);

            ctx.fillStyle = `rgba(17, 13, 11, ${bottomAlpha.toFixed(3)})`;
            ctx.fillRect(0, solidStart, W, H - solidStart);
            return;
        }

        if (alpha <= 0) return;

        const grad = side === 'left'
            ? ctx.createLinearGradient(0, 0, W * 0.78, 0)
            : ctx.createLinearGradient(W, 0, W * 0.22, 0);
        grad.addColorStop(0, `rgba(14, 10, 8, ${(0.96 * alpha).toFixed(3)})`);
        grad.addColorStop(0.48, `rgba(18, 13, 10, ${(0.78 * alpha).toFixed(3)})`);
        grad.addColorStop(0.78, `rgba(18, 13, 10, ${(0.28 * alpha).toFixed(3)})`);
        grad.addColorStop(1, 'rgba(18, 13, 10, 0)');

        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, H);
    }

    function drawCodeWatermark(ctx, W, H, side, snippet, isCompact, photoStageH) {
        if (!state.showCodeBg) return;
        const text = (snippet || '').trim();
        if (!text) return;

        const lines = text.split(/\r?\n/).slice(0, 10);
        const fontSize = Math.round(Math.min(W, H) * (isCompact ? 0.030 : 0.036));
        const lineHeight = fontSize * 1.75;

        ctx.save();
        const originX = isCompact ? W * 0.05 : (side === 'left' ? W * 0.025 : W * 0.54);
        const originY = isCompact ? (photoStageH + H * 0.03) : H * 0.14;
        if (isCompact) {
            ctx.beginPath();
            ctx.rect(0, photoStageH, W, H - photoStageH);
            ctx.clip();
        }
        ctx.translate(originX, originY);
        ctx.rotate((isCompact ? -2.0 : (side === 'left' ? -3.5 : 3.5)) * Math.PI / 180);
        ctx.font = `600 ${fontSize}px ${MONO_STACK}`;
        ctx.textBaseline = 'top';
        ctx.textAlign = 'left';

        const baseAlpha = isCompact ? 0.14 : 0.22;
        lines.forEach((line, idx) => {
            const fade = Math.max(0.05, baseAlpha - idx * 0.012);
            ctx.fillStyle = idx % 2 === 0
                ? `rgba(255, 196, 140, ${fade.toFixed(3)})`
                : `rgba(216, 200, 184, ${(fade * 0.82).toFixed(3)})`;
            ctx.fillText(line, 0, idx * lineHeight);
        });
        ctx.restore();
    }

    function strokeAndFillText(ctx, text, x, y, fillStyle, strokeWidth) {
        ctx.save();
        ctx.lineJoin = 'round';
        ctx.miterLimit = 2;
        ctx.lineWidth = strokeWidth;
        ctx.strokeStyle = '#09090b';
        ctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
        ctx.shadowBlur = Math.max(10, strokeWidth * 0.85);
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = Math.max(4, strokeWidth * 0.28);
        ctx.strokeText(text, x, y);

        ctx.shadowColor = 'transparent';
        ctx.fillStyle = fillStyle;
        ctx.fillText(text, x, y);
        ctx.restore();
    }

    function hexLuminance(hex) {
        const clean = (hex || '#000000').replace('#', '');
        const full = clean.length === 3
            ? clean.split('').map((c) => c + c).join('')
            : clean.padEnd(6, '0').slice(0, 6);
        const r = parseInt(full.slice(0, 2), 16) / 255;
        const g = parseInt(full.slice(2, 4), 16) / 255;
        const b = parseInt(full.slice(4, 6), 16) / 255;
        return 0.299 * r + 0.587 * g + 0.114 * b;
    }

    function fitFontSize(ctx, text, maxWidth, baseSize, minSize, fontFamily, weight) {
        let size = baseSize;
        const w = weight || '900';
        const f = fontFamily || FONT_STACK;
        while (size > minSize) {
            ctx.font = `${w} ${Math.round(size)}px ${f}`;
            if (ctx.measureText(text).width <= maxWidth) break;
            size *= 0.92;
        }
        return Math.max(minSize, Math.round(size));
    }

    function drawContainedImage(ctx, img, cx, cy, maxW, maxH) {
        const iw = img.naturalWidth || img.width;
        const ih = img.naturalHeight || img.height;
        if (!iw || !ih) return;
        const ratio = Math.min(maxW / iw, maxH / ih);
        const dw = iw * ratio;
        const dh = ih * ratio;
        ctx.drawImage(img, cx - dw / 2, cy - dh / 2, dw, dh);
    }

    function drawTriPetalEmblem(ctx, cx, cy, r, color) {
        ctx.save();
        ctx.translate(cx, cy);
        // White sticker halo
        ctx.fillStyle = '#ffffff';
        ctx.shadowColor = 'rgba(0, 0, 0, 0.22)';
        ctx.shadowBlur = r * 0.25;
        ctx.beginPath();
        ctx.arc(0, 0, r * 1.12, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowColor = 'transparent';

        // 3 interlocking geometric tech blades
        ctx.fillStyle = color || '#1d4ed8';
        for (let i = 0; i < 3; i++) {
            ctx.save();
            ctx.rotate((i * 120 - 30) * Math.PI / 180);
            drawRoundedRect(ctx, -r * 0.24, -r * 0.88, r * 0.54, r * 0.82, r * 0.16);
            ctx.fill();
            ctx.restore();
        }
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.22, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
    }

    function drawHexHelmEmblem(ctx, cx, cy, r, fillColor) {
        ctx.save();
        ctx.translate(cx, cy);
        // Heptagon shield with crisp white border
        const sides = 7;
        ctx.beginPath();
        for (let i = 0; i < sides; i++) {
            const a = (i * 2 * Math.PI) / sides - Math.PI / 2;
            const px = Math.cos(a) * r;
            const py = Math.sin(a) * r;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fillStyle = fillColor || '#2f6ce5';
        ctx.fill();
        ctx.lineWidth = Math.max(5, r * 0.085);
        ctx.strokeStyle = '#ffffff';
        ctx.lineJoin = 'round';
        ctx.stroke();

        // Inner wheel spokes
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = Math.max(4, r * 0.09);
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.44, 0, Math.PI * 2);
        ctx.stroke();
        for (let i = 0; i < sides; i++) {
            const a = (i * 2 * Math.PI) / sides - Math.PI / 2;
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(Math.cos(a) * r * 0.72, Math.sin(a) * r * 0.72);
            ctx.stroke();
        }
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.16, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
    }

    function renderGeekRibbon(ctx, W, H) {
        const isCompact = W < H * 1.15;
        const unit = isCompact ? (W / 720) : (H / 720);
        const scale = (state.fontScale || 100) / 100;

        // 1. Pitch-black base + diagonal repeating golden watermark text
        ctx.fillStyle = '#09090b';
        ctx.fillRect(0, 0, W, H);

        const bgPattern = ((state.ribbonBgText || 'QWEN 4  35B-A3B').trim() + '   ').repeat(6);
        const wmSize = Math.round(44 * unit);
        ctx.save();
        ctx.translate(W / 2, H / 2);
        ctx.rotate(12 * Math.PI / 180);
        ctx.font = `900 ${wmSize}px ${MONO_STACK}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const diag = Math.hypot(W, H);
        const stepY = wmSize * 1.48;
        for (let y = -diag / 2; y <= diag / 2; y += stepY) {
            ctx.fillStyle = 'rgba(245, 158, 11, 0.34)';
            ctx.fillText(bgPattern, (Math.round(y / stepY) % 2) * wmSize * 2, y);
        }
        ctx.restore();

        const title = state.ribbonTitle || 'QWEN 4';
        const sub = state.ribbonSub || '35B-A3B';
        const stamp1 = state.ribbonStamp1 || '开箱';
        const stamp2 = state.ribbonStamp2 || '实测';
        const tagline = state.ribbonTagline || '';
        const accent = state.ribbonAccent || '#1d4ed8';

        if (!isCompact) {
            // LANDSCAPE: White center banner + center logo + right stamp + bottom metallic tagline strip
            const bandY = H * 0.13;
            const bandH = H * 0.49;
            ctx.save();
            ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
            ctx.shadowBlur = 24 * unit;
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, bandY, W, bandH);
            ctx.restore();

            // Left title + sub
            const leftMaxW = W * 0.36;
            const titleSize = fitFontSize(ctx, title, leftMaxW, 118 * unit * scale, 36 * unit, MONO_STACK, '900');
            ctx.fillStyle = '#09090b';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.font = `900 ${titleSize}px ${MONO_STACK}`;
            ctx.fillText(title, W * 0.045, bandY + bandH * 0.40);

            if (sub) {
                const subSize = fitFontSize(ctx, sub, leftMaxW, 56 * unit * scale, 24 * unit, MONO_STACK, '800');
                ctx.font = `800 ${subSize}px ${MONO_STACK}`;
                ctx.fillStyle = '#27272a';
                ctx.fillText(sub, W * 0.052, bandY + bandH * 0.77);
            }

            // Center emblem or uploaded photo/logo
            const logoCx = W * 0.58;
            const logoCy = bandY + bandH * 0.48;
            const logoR = bandH * 0.50;
            if (state.bgImage) {
                ctx.save();
                ctx.shadowColor = 'rgba(255, 255, 255, 0.95)';
                ctx.shadowBlur = 18 * unit;
                drawContainedImage(ctx, state.bgImage, logoCx, logoCy, W * 0.28, bandH * 1.15);
                ctx.restore();
            } else {
                drawTriPetalEmblem(ctx, logoCx, logoCy, logoR, accent);
            }

            // Right stacked 2-line stamp
            const stampMaxW = W * 0.22;
            const stampSize = fitFontSize(ctx, stamp1.length >= stamp2.length ? stamp1 : stamp2, stampMaxW, 84 * unit * scale, 32 * unit, FONT_STACK, '900');
            ctx.font = `900 ${stampSize}px ${FONT_STACK}`;
            ctx.fillStyle = '#18181b';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            const stampX = W * 0.875;
            if (stamp1 && stamp2) {
                ctx.fillText(stamp1, stampX, bandY + bandH * 0.33);
                ctx.fillText(stamp2, stampX, bandY + bandH * 0.70);
            } else {
                ctx.fillText(stamp1 || stamp2, stampX, bandY + bandH * 0.50);
            }

            // Bottom metallic tagline strip
            if (tagline) {
                const stripY = H * 0.72;
                const stripH = H * 0.17;
                const stripGrad = ctx.createLinearGradient(0, stripY, 0, stripY + stripH);
                stripGrad.addColorStop(0, '#f8fafc');
                stripGrad.addColorStop(0.72, '#e2e8f0');
                stripGrad.addColorStop(1, '#94a3b8');
                ctx.fillStyle = stripGrad;
                ctx.fillRect(0, stripY, W, stripH);

                const tagSize = fitFontSize(ctx, tagline, W * 0.88, 52 * unit * scale, 22 * unit, FONT_STACK, '800');
                ctx.font = `800 ${tagSize}px ${FONT_STACK}`;
                ctx.fillStyle = '#0f172a';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(tagline, W / 2, stripY + stripH * 0.52);
            }
            return;
        }

        // VERTICAL / SQUARE: Clean centered white hero card (top logo, middle giant title+sub, stamp pill) + bottom metallic tagline strip
        const cardX = W * 0.06;
        const cardW = W * 0.88;
        const cardY = H * 0.08;
        const cardH = H * (tagline ? 0.66 : 0.82);

        ctx.save();
        ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
        ctx.shadowBlur = 30 * unit;
        drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 28 * unit);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.restore();

        // Top logo inside card
        const logoY = cardY + cardH * 0.27;
        const logoR = Math.min(cardW * 0.22, cardH * 0.20);
        if (state.bgImage) {
            drawContainedImage(ctx, state.bgImage, W / 2, logoY, cardW * 0.66, cardH * 0.36);
        } else {
            drawTriPetalEmblem(ctx, W / 2, logoY, logoR, accent);
        }

        // Giant centered title & sub
        const tSize = fitFontSize(ctx, title, cardW * 0.86, 136 * unit * scale, 42 * unit, MONO_STACK, '900');
        ctx.font = `900 ${tSize}px ${MONO_STACK}`;
        ctx.fillStyle = '#09090b';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(title, W / 2, cardY + cardH * 0.58);

        if (sub) {
            const sSize = fitFontSize(ctx, sub, cardW * 0.82, 66 * unit * scale, 26 * unit, MONO_STACK, '800');
            ctx.font = `800 ${sSize}px ${MONO_STACK}`;
            ctx.fillStyle = '#3f3f46';
            ctx.fillText(sub, W / 2, cardY + cardH * 0.72);
        }

        const stampCombined = [stamp1, stamp2].filter(Boolean).join(' · ');
        if (stampCombined) {
            const pSize = fitFontSize(ctx, stampCombined, cardW * 0.72, 54 * unit * scale, 24 * unit, FONT_STACK, '900');
            ctx.font = `900 ${pSize}px ${FONT_STACK}`;
            const pw = ctx.measureText(stampCombined).width + 56 * unit;
            const ph = pSize * 1.55;
            const py = cardY + cardH * 0.87;
            drawRoundedRect(ctx, W / 2 - pw / 2, py - ph / 2, pw, ph, 16 * unit);
            ctx.fillStyle = accent;
            ctx.fill();
            ctx.fillStyle = '#ffffff';
            ctx.fillText(stampCombined, W / 2, py + pSize * 0.04);
        }

        if (tagline) {
            const stripY = H * 0.80;
            const stripH = H * 0.13;
            const stripGrad = ctx.createLinearGradient(0, stripY, 0, stripY + stripH);
            stripGrad.addColorStop(0, '#f8fafc');
            stripGrad.addColorStop(0.72, '#e2e8f0');
            stripGrad.addColorStop(1, '#94a3b8');
            ctx.fillStyle = stripGrad;
            ctx.fillRect(0, stripY, W, stripH);

            const tagSize = fitFontSize(ctx, tagline, W * 0.90, 56 * unit * scale, 22 * unit, FONT_STACK, '800');
            ctx.font = `800 ${tagSize}px ${FONT_STACK}`;
            ctx.fillStyle = '#0f172a';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(tagline, W / 2, stripY + stripH * 0.52);
        }
    }

    function renderBrandSplit(ctx, W, H) {
        const isCompact = W < H * 1.15;
        const unit = isCompact ? (W / 720) : (H / 720);
        const scale = (state.fontScale || 100) / 100;
        const palette = BRAND_PALETTES[state.brandPalette] || BRAND_PALETTES.k8s;

        // Deep brand background
        ctx.fillStyle = palette.bg;
        ctx.fillRect(0, 0, W, H);

        const shortLabel = state.brandShort || '';
        const brandName = state.brandName || '';
        const hook1 = state.brandHook1 || '';
        const hook2 = state.brandHook2 || '';

        if (!isCompact) {
            // LANDSCAPE: Smooth lighter-brand curved arc on the left + crisp giant white 2-line hook on the right
            ctx.save();
            ctx.fillStyle = palette.arc;
            ctx.beginPath();
            ctx.arc(W * 0.04, H * 0.50, W * 0.48, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();

            const leftCx = W * 0.245;
            if (shortLabel) {
                const sSize = fitFontSize(ctx, shortLabel, W * 0.34, 42 * unit * scale, 22 * unit, FONT_STACK, '800');
                ctx.font = `800 ${sSize}px ${FONT_STACK}`;
                ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(shortLabel, leftCx, H * 0.11);
            }

            const emblemR = H * 0.29;
            if (state.bgImage) {
                drawContainedImage(ctx, state.bgImage, leftCx, H * 0.48, W * 0.34, H * 0.56);
            } else {
                drawHexHelmEmblem(ctx, leftCx, H * 0.48, emblemR, palette.badge);
            }

            if (brandName) {
                const nSize = fitFontSize(ctx, brandName, W * 0.40, 74 * unit * scale, 28 * unit, FONT_STACK, '800');
                ctx.font = `800 ${nSize}px ${FONT_STACK}`;
                ctx.fillStyle = '#ffffff';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(brandName, leftCx, H * 0.87);
            }

            // Right giant clean white hook
            const rightX = W * 0.50;
            const rightMaxW = W * 0.45;
            ctx.save();
            ctx.fillStyle = '#ffffff';
            ctx.shadowColor = 'rgba(0, 0, 0, 0.24)';
            ctx.shadowBlur = 18 * unit;
            ctx.shadowOffsetY = 6 * unit;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';

            if (hook1 && hook2) {
                const h1Size = fitFontSize(ctx, hook1, rightMaxW, 178 * unit * scale, 48 * unit, FONT_STACK, '900');
                const h2Size = fitFontSize(ctx, hook2, rightMaxW, 178 * unit * scale, 48 * unit, FONT_STACK, '900');
                const hSize = Math.min(h1Size, h2Size);
                ctx.font = `900 ${hSize}px ${FONT_STACK}`;
                ctx.fillText(hook1, rightX, H * 0.36);
                ctx.fillText(hook2, rightX, H * 0.64);
            } else if (hook1 || hook2) {
                const single = hook1 || hook2;
                const hSize = fitFontSize(ctx, single, rightMaxW, 190 * unit * scale, 52 * unit, FONT_STACK, '900');
                ctx.font = `900 ${hSize}px ${FONT_STACK}`;
                ctx.fillText(single, rightX, H * 0.50);
            }
            ctx.restore();
            return;
        }

        // VERTICAL / SQUARE: Top curved brand arc holding emblem + bottom solid brand zone holding giant white hook
        const splitY = H * 0.50;
        ctx.save();
        ctx.fillStyle = palette.arc;
        ctx.beginPath();
        ctx.arc(W * 0.50, -H * 0.14, Math.max(W * 0.88, H * 0.64), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        if (shortLabel) {
            const sSize = fitFontSize(ctx, shortLabel, W * 0.80, 48 * unit * scale, 22 * unit, FONT_STACK, '800');
            ctx.font = `800 ${sSize}px ${FONT_STACK}`;
            ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(shortLabel, W / 2, H * 0.08);
        }

        const emblemCy = splitY * 0.48;
        const emblemR = Math.min(W * 0.25, splitY * 0.32);
        if (state.bgImage) {
            drawContainedImage(ctx, state.bgImage, W / 2, emblemCy, W * 0.62, splitY * 0.56);
        } else {
            drawHexHelmEmblem(ctx, W / 2, emblemCy, emblemR, palette.badge);
        }

        if (brandName) {
            const nSize = fitFontSize(ctx, brandName, W * 0.84, 72 * unit * scale, 28 * unit, FONT_STACK, '800');
            ctx.font = `800 ${nSize}px ${FONT_STACK}`;
            ctx.fillStyle = '#ffffff';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(brandName, W / 2, splitY * 0.87);
        }

        // Bottom giant crisp white hook
        ctx.save();
        ctx.fillStyle = '#ffffff';
        ctx.shadowColor = 'rgba(0, 0, 0, 0.25)';
        ctx.shadowBlur = 18 * unit;
        ctx.shadowOffsetY = 6 * unit;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        const bottomCenterY = splitY + (H - splitY) * 0.50;
        const bottomMaxW = W * 0.88;
        if (hook1 && hook2) {
            const h1Size = fitFontSize(ctx, hook1, bottomMaxW, 185 * unit * scale, 48 * unit, FONT_STACK, '900');
            const h2Size = fitFontSize(ctx, hook2, bottomMaxW, 185 * unit * scale, 48 * unit, FONT_STACK, '900');
            const hSize = Math.min(h1Size, h2Size, (H - splitY) * 0.34);
            ctx.font = `900 ${Math.round(hSize)}px ${FONT_STACK}`;
            ctx.fillText(hook1, W / 2, bottomCenterY - hSize * 0.62);
            ctx.fillText(hook2, W / 2, bottomCenterY + hSize * 0.62);
        } else if (hook1 || hook2) {
            const single = hook1 || hook2;
            const hSize = fitFontSize(ctx, single, bottomMaxW, 200 * unit * scale, 52 * unit, FONT_STACK, '900');
            ctx.font = `900 ${hSize}px ${FONT_STACK}`;
            ctx.fillText(single, W / 2, bottomCenterY);
        }
        ctx.restore();
    }

    function drawColumnCell(ctx, item, x, y, w, h, horizontalMode) {
        const isLight = hexLuminance(item.color) > 0.68;
        const fg = isLight ? '#db2777' : '#ffffff';
        const subBg = isLight ? 'rgba(219, 39, 119, 0.12)' : 'rgba(255, 255, 255, 0.16)';

        ctx.save();
        ctx.fillStyle = item.color || '#27272a';
        ctx.fillRect(x, y, w, h);

        // Subtle depth sheen
        const sheen = ctx.createLinearGradient(x, y, x, y + h);
        sheen.addColorStop(0, 'rgba(255, 255, 255, 0.08)');
        sheen.addColorStop(0.7, 'rgba(0, 0, 0, 0)');
        sheen.addColorStop(1, 'rgba(0, 0, 0, 0.18)');
        ctx.fillStyle = sheen;
        ctx.fillRect(x, y, w, h);

        const label = item.label || '';
        const badge = item.badge || label.slice(0, 3).toUpperCase();
        const logoScale = (state.colLogoScale || 100) / 100;

        if (horizontalMode) {
            // Wide horizontal band for 9:16 mobile vertical readability: Logo/Icon left + Giant Label right
            const iconCx = x + w * 0.24;
            const iconCy = y + h * 0.50;
            const iconR = Math.min(w * 0.15, h * 0.34) * logoScale;

            if (item.image) {
                drawContainedImage(ctx, item.image, iconCx, iconCy, w * 0.34 * logoScale, h * 0.72 * logoScale);
            } else {
                ctx.fillStyle = subBg;
                ctx.beginPath();
                ctx.arc(iconCx, iconCy, iconR, 0, Math.PI * 2);
                ctx.fill();
                ctx.lineWidth = Math.max(3, iconR * 0.10);
                ctx.strokeStyle = fg;
                ctx.stroke();

                const bSize = fitFontSize(ctx, badge, iconR * 1.55, iconR * 0.72, 16, MONO_STACK, '900');
                ctx.font = `900 ${bSize}px ${MONO_STACK}`;
                ctx.fillStyle = fg;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(badge, iconCx, iconCy + bSize * 0.04);
            }

            const lSize = fitFontSize(ctx, label, w * 0.52, h * 0.36, 28, FONT_STACK, '900');
            ctx.font = `900 ${lSize}px ${FONT_STACK}`;
            ctx.fillStyle = fg;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, x + w * 0.43, y + h * 0.52);
        } else {
            // Vertical column or 2x2 tile: Logo/Icon top + Bold Label bottom
            const iconCx = x + w * 0.50;
            const iconCy = y + h * 0.39;
            const iconR = Math.min(w * 0.32, h * 0.22) * logoScale;

            if (item.image) {
                drawContainedImage(ctx, item.image, iconCx, iconCy, w * 0.78 * logoScale, h * 0.48 * logoScale);
            } else {
                ctx.fillStyle = subBg;
                ctx.beginPath();
                ctx.arc(iconCx, iconCy, iconR, 0, Math.PI * 2);
                ctx.fill();
                ctx.lineWidth = Math.max(4, iconR * 0.10);
                ctx.strokeStyle = fg;
                ctx.stroke();

                const bSize = fitFontSize(ctx, badge, iconR * 1.55, iconR * 0.72, 18, MONO_STACK, '900');
                ctx.font = `900 ${bSize}px ${MONO_STACK}`;
                ctx.fillStyle = fg;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(badge, iconCx, iconCy + bSize * 0.04);
            }

            const lSize = fitFontSize(ctx, label, w * 0.84, Math.min(w * 0.28, h * 0.14), 22, FONT_STACK, '900');
            ctx.font = `900 ${lSize}px ${FONT_STACK}`;
            ctx.fillStyle = fg;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, x + w * 0.50, y + h * 0.77);
        }
        ctx.restore();
    }

    function renderVersusColumns(ctx, W, H) {
        const count = Math.max(2, Math.min(4, Number(state.colCount) || 4));
        const items = (state.columns || []).slice(0, count);
        const isTall = H > W * 1.3;
        const isSquareOr34 = !isTall && W < H * 1.15;

        if (isTall) {
            // 9:16 mobile vertical: clean horizontal stacked rows (huge icon + label!)
            const rowH = H / count;
            items.forEach((item, i) => {
                drawColumnCell(ctx, item, 0, i * rowH, W, rowH + 1, true);
            });
            return;
        }

        if (isSquareOr34 && count === 4) {
            // 1:1 and 3:4 with 4 items: crisp 2x2 grid
            const cw = W / 2;
            const ch = H / 2;
            items.forEach((item, i) => {
                const col = i % 2;
                const row = Math.floor(i / 2);
                drawColumnCell(ctx, item, col * cw, row * ch, cw + 1, ch + 1, false);
            });
            return;
        }

        if (isSquareOr34) {
            // 1:1 and 3:4 with 2-3 items: horizontal stacked rows
            const rowH = H / count;
            items.forEach((item, i) => {
                drawColumnCell(ctx, item, 0, i * rowH, W, rowH + 1, true);
            });
            return;
        }

        // Landscape (16:9): classic vertical side-by-side comparison columns
        const colW = W / count;
        items.forEach((item, i) => {
            drawColumnCell(ctx, item, i * colW, 0, colW + 1, H, false);
        });
    }

    function renderCanvas(canvas, customW, customH) {
        if (!canvas || !state) return;
        const W = customW || state.width;
        const H = customH || state.height;
        if (canvas.width !== W || canvas.height !== H) {
            canvas.width = W;
            canvas.height = H;
        }

        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, W, H);

        if (state.style === 'ribbon') {
            renderGeekRibbon(ctx, W, H);
            return;
        }
        if (state.style === 'brand') {
            renderBrandSplit(ctx, W, H);
            return;
        }
        if (state.style === 'columns') {
            renderVersusColumns(ctx, W, H);
            return;
        }

        const isCompact = W < H * 1.15;
        const isTall = H > W * 1.3;
        const photoStageH = isCompact ? Math.round(H * (isTall ? 0.50 : (H > W ? 0.48 : 0.46))) : H;

        // 1. Background image or built-in studio backdrop
        if (state.bgImage) {
            drawUserPhoto(ctx, W, H, state.bgImage, isCompact, photoStageH);
        } else {
            drawDefaultBackdrop(ctx, W, H, state.textSide, isCompact, photoStageH);
        }

        // 2. Directional dark vignette / split backdrop for text readability
        drawDirectionalMask(ctx, W, H, state.textSide, state.maskOpacity, isCompact, photoStageH);

        // 3. Optional subtle code watermark
        drawCodeWatermark(ctx, W, H, state.textSide, state.codeSnippet, isCompact, photoStageH);

        // 4. 3-Line Impact Typography (high-readability sizing + guaranteed zero-overlap spacing)
        const unit = isCompact ? (W / 720) : (H / 720);
        const scale = (state.fontScale || 100) / 100;
        const strokeMul = (state.strokeScale || 100) / 100;
        const padX = W * (isCompact ? 0.05 : 0.055);
        const maxBlockWidth = W * (isCompact ? 0.90 : 0.65);

        // Base sizes tuned for crisp legibility even on small mobile thumbnail cards
        const baseRow1 = (isCompact ? 148 : 124) * unit * scale;
        const baseRow2 = (isCompact ? 300 : 220) * unit * scale;
        const baseRow3 = (isCompact ? 142 : 118) * unit * scale;
        const baseRow3Accent = (isCompact ? 166 : 140) * unit * scale;

        const p1 = state.line1Prefix || '';
        const b1 = state.line1Badge || '';
        const s1 = state.line1Suffix || '';
        const mainText = state.line2Main || '';
        const l3 = state.line3Text || '';
        const a3 = state.line3Accent || '';

        const hasRow1 = Boolean(p1 || b1 || s1);
        const hasRow2 = Boolean(mainText);
        const hasRow3 = Boolean(l3 || a3);

        // Measure Row 1 at base size
        const badgeFontRatio = 0.78;
        const badgePadXBase = 24 * unit * scale;
        const badgePadYBase = 16 * unit * scale;
        const gap1Base = 16 * unit * scale;

        ctx.font = `900 ${Math.round(baseRow1)}px ${FONT_STACK}`;
        const p1W0 = p1 ? ctx.measureText(p1).width : 0;
        const s1W0 = s1 ? ctx.measureText(s1).width : 0;
        ctx.font = `900 ${Math.round(baseRow1 * badgeFontRatio)}px ${FONT_STACK}`;
        const b1TextW0 = b1 ? ctx.measureText(b1).width : 0;
        const b1BoxW0 = b1 ? b1TextW0 + badgePadXBase * 2 : 0;
        const b1BoxH0 = b1 ? baseRow1 * badgeFontRatio + badgePadYBase * 2 : 0;
        const row1RawW = p1W0 + (p1 && b1 ? gap1Base : 0) + b1BoxW0 + (b1 && s1 ? gap1Base : (!b1 && p1 && s1 ? gap1Base * 0.5 : 0)) + s1W0;
        const row1FitW = row1RawW > maxBlockWidth ? maxBlockWidth / row1RawW : 1;

        // Measure Row 2 at base size
        ctx.font = `900 ${Math.round(baseRow2)}px ${FONT_STACK}`;
        const row2RawW = mainText ? ctx.measureText(mainText).width : 0;
        const row2FitW = row2RawW > maxBlockWidth ? maxBlockWidth / row2RawW : 1;

        // Measure Row 3 at base size
        ctx.font = `900 ${Math.round(baseRow3)}px ${FONT_STACK}`;
        const l3W0 = l3 ? ctx.measureText(l3).width : 0;
        ctx.font = `900 ${Math.round(baseRow3Accent)}px ${FONT_STACK}`;
        const a3W0 = a3 ? ctx.measureText(a3).width : 0;
        const gap3Base = 8 * unit * scale;
        const row3RawW = l3W0 + (l3 && a3 ? gap3Base : 0) + a3W0;
        const row3FitW = row3RawW > maxBlockWidth ? maxBlockWidth / row3RawW : 1;

        // Effective visual heights & vertical gaps (preventing any overlap)
        let effH1 = hasRow1 ? Math.max(baseRow1 * 1.02, b1BoxH0 * 1.08) * row1FitW : 0;
        let effH2 = hasRow2 ? baseRow2 * 0.98 * row2FitW : 0;
        let effH3 = hasRow3 ? Math.max(baseRow3 * 1.02, baseRow3Accent * 0.96) * row3FitW : 0;

        let vGap12 = (hasRow1 && hasRow2) ? Math.max(24 * unit, effH2 * 0.14) : 0;
        let vGap23 = (hasRow2 && hasRow3) ? Math.max(24 * unit, effH2 * 0.14) : ((hasRow1 && hasRow3 && !hasRow2) ? Math.max(28 * unit, effH1 * 0.25) : 0);

        const bottomPad = isCompact ? H * 0.05 : 0;
        const maxBlockH = isCompact ? Math.max(120, H - photoStageH - bottomPad - H * 0.03) : H * 0.84;
        const totalBlockH0 = effH1 + vGap12 + effH2 + vGap23 + effH3;
        const vFit = totalBlockH0 > maxBlockH ? maxBlockH / totalBlockH0 : 1;

        const r1Scale = row1FitW * vFit;
        const r2Scale = row2FitW * vFit;
        const r3Scale = row3FitW * vFit;

        effH1 *= vFit;
        effH2 *= vFit;
        effH3 *= vFit;
        vGap12 *= vFit;
        vGap23 *= vFit;
        const totalBlockH = effH1 + vGap12 + effH2 + vGap23 + effH3;

        // Anchor vertically: bottom half in top-bottom split mode, centered vertically in landscape mode
        const centerY = isCompact ? (photoStageH + (H - photoStageH - bottomPad) * 0.50) : (H * 0.50);
        const yTop = centerY - totalBlockH / 2;

        const yRow1 = yTop + effH1 / 2;
        const yRow2 = yTop + effH1 + vGap12 + effH2 / 2;
        const yRow3 = yTop + effH1 + vGap12 + effH2 + vGap23 + effH3 / 2;

        const isRight = !isCompact && state.textSide === 'right';

        // Stroke widths scaled proportionally so outlines stay bold & crisp
        const row1Stroke = Math.max(5, Math.round(baseRow1 * 0.145 * strokeMul));
        const row2Stroke = Math.max(7, Math.round(baseRow2 * r2Scale * 0.115 * strokeMul));
        const row3Stroke = Math.max(5, Math.round(baseRow3 * 0.145 * strokeMul));

        // --- DRAW ROW 1 ---
        if (hasRow1) {
            ctx.save();
            const r1DrawW = row1RawW * r1Scale;
            const startX = isCompact ? ((W - r1DrawW) / 2) : (isRight ? (W - padX - r1DrawW) : padX);
            ctx.translate(startX, yRow1);
            ctx.scale(r1Scale, r1Scale);

            let cursorX = 0;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';

            if (p1) {
                ctx.font = `900 ${Math.round(baseRow1)}px ${FONT_STACK}`;
                strokeAndFillText(ctx, p1, cursorX, 0, '#ffffff', row1Stroke);
                cursorX += p1W0 + (b1 ? gap1Base : (s1 ? gap1Base * 0.5 : 0));
            }

            if (b1) {
                ctx.save();
                const cx = cursorX + b1BoxW0 / 2;
                ctx.translate(cx, 0);
                ctx.rotate((state.badgeTilt || -7) * Math.PI / 180);

                const bx = -b1BoxW0 / 2;
                const by = -b1BoxH0 / 2;
                const br = Math.round(20 * unit * scale);

                ctx.save();
                ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
                ctx.shadowBlur = 20 * unit;
                ctx.shadowOffsetY = 8 * unit;
                drawRoundedRect(ctx, bx, by, b1BoxW0, b1BoxH0, br);
                ctx.fillStyle = state.badgeColor || '#ef332a';
                ctx.fill();
                ctx.restore();

                drawRoundedRect(ctx, bx, by, b1BoxW0, b1BoxH0, br);
                ctx.lineWidth = Math.max(4, Math.round(8 * unit * scale * strokeMul));
                ctx.strokeStyle = '#09090b';
                ctx.stroke();

                const badgeFontSize = Math.round(baseRow1 * badgeFontRatio);
                ctx.font = `900 ${badgeFontSize}px ${FONT_STACK}`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillStyle = '#ffffff';
                ctx.fillText(b1, 0, badgeFontSize * 0.04);
                ctx.restore();

                cursorX += b1BoxW0 + (s1 ? gap1Base : 0);
            }

            if (s1) {
                ctx.font = `900 ${Math.round(baseRow1)}px ${FONT_STACK}`;
                strokeAndFillText(ctx, s1, cursorX, 0, '#ffffff', row1Stroke);
            }
            ctx.restore();
        }

        // --- DRAW ROW 2 (Hero Gradient Keyword) ---
        if (hasRow2) {
            ctx.save();
            const row2Size = Math.round(baseRow2 * r2Scale);
            ctx.font = `900 ${row2Size}px ${FONT_STACK}`;
            ctx.textBaseline = 'middle';
            ctx.textAlign = isCompact ? 'center' : (isRight ? 'right' : 'left');

            const x2 = isCompact ? (W / 2) : (isRight ? (W - padX) : padX);
            const stops = MAIN_THEMES[state.mainTheme] || MAIN_THEMES.gold;
            const grad2 = ctx.createLinearGradient(0, yRow2 - row2Size * 0.52, 0, yRow2 + row2Size * 0.52);
            grad2.addColorStop(0, stops[0]);
            grad2.addColorStop(0.55, stops[1]);
            grad2.addColorStop(1, stops[2]);

            strokeAndFillText(ctx, mainText, x2, yRow2, grad2, row2Stroke);
            ctx.restore();
        }

        // --- DRAW ROW 3 (Bottom Line + Accent Punctuation) ---
        if (hasRow3) {
            ctx.save();
            const r3DrawW = row3RawW * r3Scale;
            const startX = isCompact ? ((W - r3DrawW) / 2) : (isRight ? (W - padX - r3DrawW) : padX);
            ctx.translate(startX, yRow3);
            ctx.scale(r3Scale, r3Scale);
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';

            let cursorX = 0;
            if (l3) {
                ctx.font = `900 ${Math.round(baseRow3)}px ${FONT_STACK}`;
                strokeAndFillText(ctx, l3, cursorX, 0, '#ffffff', row3Stroke);
                cursorX += l3W0 + (a3 ? gap3Base : 0);
            }

            if (a3) {
                ctx.save();
                ctx.translate(cursorX + a3W0 * 0.45, -baseRow3Accent * 0.04);
                ctx.rotate(4 * Math.PI / 180);
                ctx.font = `900 ${Math.round(baseRow3Accent)}px ${FONT_STACK}`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                const accentGrad = ctx.createLinearGradient(0, -baseRow3Accent * 0.5, 0, baseRow3Accent * 0.5);
                accentGrad.addColorStop(0, '#ffd166');
                accentGrad.addColorStop(1, '#ff7b00');
                strokeAndFillText(ctx, a3, 0, 0, accentGrad, row3Stroke);
                ctx.restore();
            }
            ctx.restore();
        }
    }

    function renderAllPreviews(mainCanvas) {
        renderCanvas(mainCanvas);
        document.querySelectorAll('[data-vc-ratio-canvas]').forEach((ratioCanvas) => {
            const key = ratioCanvas.dataset.vcRatioCanvas;
            const spec = MULTI_RATIOS[key];
            if (spec) {
                renderCanvas(ratioCanvas, spec.previewW, spec.previewH);
            }
        });
    }

    function downloadCanvasSpec(width, height, format, ratioLabel) {
        const offscreen = document.createElement('canvas');
        renderCanvas(offscreen, width, height);
        const link = document.createElement('a');
        const safeName = (state.line2Main || 'video-cover').replace(/[^\w\u4e00-\u9fa5-]+/g, '_');
        const ext = format === 'jpg' ? 'jpg' : 'png';
        const mime = format === 'jpg' ? 'image/jpeg' : 'image/png';
        link.download = `cover-${safeName}-${ratioLabel}-${width}x${height}.${ext}`;
        link.href = format === 'jpg' ? offscreen.toDataURL(mime, 0.92) : offscreen.toDataURL(mime);
        link.click();
        showToast(`已导出 ${ratioLabel} (${width}×${height}) ${ext.toUpperCase()}`);
    }

    function showToast(msg) {
        const el = document.getElementById('vcStatusToast');
        if (!el) return;
        el.textContent = msg;
        if (toastTimer) clearTimeout(toastTimer);
        toastTimer = setTimeout(() => {
            if (el) el.textContent = '';
        }, 2600);
    }

    function loadPhotoFile(file, onLoaded) {
        if (!file || !file.type || !file.type.startsWith('image/')) {
            showToast('请选择有效的图片文件');
            return;
        }
        const reader = new FileReader();
        reader.onload = function (ev) {
            const img = new Image();
            img.onload = function () {
                state.bgImage = img;
                state.bgImageName = file.name || '剪贴板图片';
                onLoaded();
            };
            img.src = ev.target.result;
        };
        reader.readAsDataURL(file);
    }

    function syncFormFromState() {
        const setVal = (id, val) => {
            const el = document.getElementById(id);
            if (el) el.value = val;
        };
        const setChecked = (id, val) => {
            const el = document.getElementById(id);
            if (el) el.checked = Boolean(val);
        };
        const setText = (id, val) => {
            const el = document.getElementById(id);
            if (el) el.textContent = val;
        };

        setVal('vcLine1Prefix', state.line1Prefix);
        setVal('vcLine1Badge', state.line1Badge);
        setVal('vcLine1Suffix', state.line1Suffix);
        setVal('vcLine2Main', state.line2Main);
        setVal('vcLine3Text', state.line3Text);
        setVal('vcLine3Accent', state.line3Accent);
        setVal('vcBgScale', state.bgScale);
        setVal('vcBgOffsetX', state.bgOffsetX);
        setVal('vcBgOffsetY', state.bgOffsetY);
        setVal('vcMaskOpacity', state.maskOpacity);
        setVal('vcFontScale', state.fontScale);
        setVal('vcStrokeWidth', state.strokeScale);
        setVal('vcBadgeTilt', state.badgeTilt);
        setVal('vcTextAlignSide', state.textSide);
        setVal('vcCanvasSize', `${state.width}x${state.height}`);
        setVal('vcCodeSnippet', state.codeSnippet);

        setChecked('vcShowCodeBg', state.showCodeBg);
        setChecked('vcBgFlipX', state.bgFlipX);

        setText('vcBgScaleVal', `${state.bgScale}%`);
        setText('vcBgOffsetXVal', `${state.bgOffsetX}`);
        setText('vcBgOffsetYVal', `${state.bgOffsetY}`);
        setText('vcMaskOpacityVal', `${state.maskOpacity}%`);
        setText('vcFontScaleVal', `${state.fontScale}%`);
        setText('vcStrokeWidthVal', `${state.strokeScale}%`);
        setText('vcBadgeTiltVal', `${state.badgeTilt}°`);
        setText('vcCanvasDimBadge', `${state.width} × ${state.height}`);

        // Style-specific form fields & visibility
        setVal('vcRibbonTitle', state.ribbonTitle);
        setVal('vcRibbonSub', state.ribbonSub);
        setVal('vcRibbonStamp1', state.ribbonStamp1);
        setVal('vcRibbonStamp2', state.ribbonStamp2);
        setVal('vcRibbonTagline', state.ribbonTagline);
        setVal('vcRibbonBgText', state.ribbonBgText);

        setVal('vcBrandShort', state.brandShort);
        setVal('vcBrandName', state.brandName);
        setVal('vcBrandHook1', state.brandHook1);
        setVal('vcBrandHook2', state.brandHook2);

        setVal('vcColCount', String(state.colCount));
        setVal('vcColLogoScale', state.colLogoScale);
        setText('vcColLogoScaleVal', `${state.colLogoScale}%`);
        (state.columns || []).forEach((col, idx) => {
            setVal(`vcColColor${idx}`, col.color);
            setVal(`vcColLabel${idx}`, col.label);
            setVal(`vcColBadge${idx}`, col.badge);
            const row = document.querySelector(`[data-vc-col-row="${idx}"]`);
            if (row) row.classList.toggle('hidden', idx >= state.colCount);
            const thumb = document.getElementById(`vcColThumb${idx}`);
            const icon = document.getElementById(`vcColIcon${idx}`);
            const fileLabel = document.getElementById(`vcColFileLabel${idx}`);
            const clearBtn = document.getElementById(`vcColClear${idx}`);
            if (col.image && col.imageSrc) {
                if (thumb) { thumb.src = col.imageSrc; thumb.classList.remove('hidden'); }
                if (icon) icon.classList.add('hidden');
                if (fileLabel) fileLabel.textContent = col.imageName || `第 ${idx + 1} 栏 Logo`;
                if (clearBtn) clearBtn.classList.remove('hidden');
            } else {
                if (thumb) { thumb.removeAttribute('src'); thumb.classList.add('hidden'); }
                if (icon) icon.classList.remove('hidden');
                if (fileLabel) fileLabel.textContent = `上传第 ${idx + 1} 栏上方 Logo（支持拖拽）`;
                if (clearBtn) clearBtn.classList.add('hidden');
            }
        });

        document.querySelectorAll('#vcStyleSwitcher [data-vc-style]').forEach((btn) => {
            btn.dataset.active = btn.dataset.vcStyle === state.style ? 'true' : 'false';
        });
        const formMap = {
            viral: 'vcFormViral',
            ribbon: 'vcFormRibbon',
            brand: 'vcFormBrand',
            columns: 'vcFormColumns'
        };
        Object.keys(formMap).forEach((key) => {
            const el = document.getElementById(formMap[key]);
            if (el) el.classList.toggle('hidden', key !== state.style);
        });
        const photoPanel = document.getElementById('vcPhotoPanel');
        const photoTitle = document.getElementById('vcPhotoPanelTitle');
        if (photoPanel) {
            photoPanel.classList.toggle('hidden', state.style === 'columns');
        }
        if (photoTitle) {
            if (state.style === 'ribbon') photoTitle.textContent = '中间产品 / Logo 图（可选，留空用默认图标）';
            else if (state.style === 'brand') photoTitle.textContent = '左侧品牌 Logo（可选，留空用默认图标）';
            else photoTitle.textContent = '背景底图与遮罩氛围';
        }

        document.querySelectorAll('#vcBadgeColorSwatches [data-vc-badge-color]').forEach((btn) => {
            btn.dataset.active = btn.dataset.vcBadgeColor === state.badgeColor ? 'true' : 'false';
        });
        document.querySelectorAll('#vcMainColorSwatches [data-vc-main-theme]').forEach((btn) => {
            btn.dataset.active = btn.dataset.vcMainTheme === state.mainTheme ? 'true' : 'false';
        });
        document.querySelectorAll('#vcRibbonAccentSwatches [data-vc-ribbon-accent]').forEach((btn) => {
            btn.dataset.active = btn.dataset.vcRibbonAccent === state.ribbonAccent ? 'true' : 'false';
        });
        document.querySelectorAll('#vcBrandPaletteSwatches [data-vc-brand-palette]').forEach((btn) => {
            btn.dataset.active = btn.dataset.vcBrandPalette === state.brandPalette ? 'true' : 'false';
        });

        const clearBtn = document.getElementById('vcClearBgBtn');
        const bgMeta = document.getElementById('vcBgMeta');
        if (state.bgImage) {
            if (clearBtn) clearBtn.classList.remove('hidden');
            if (bgMeta) bgMeta.textContent = `已加载：${state.bgImageName} (${state.bgImage.naturalWidth}×${state.bgImage.naturalHeight})`;
        } else {
            if (clearBtn) clearBtn.classList.add('hidden');
            if (bgMeta) bgMeta.textContent = '当前：内置示例场景 · 建议主体偏右侧构图';
        }
    }

    function mount() {
        unmount();
        const app = document.getElementById('videoCoverToolApp');
        const canvas = document.getElementById('vcPreviewCanvas');
        if (!app || !canvas) return;

        state = defaultState();
        syncFormFromState();
        renderAllPreviews(canvas);

        const redraw = () => renderAllPreviews(canvas);

        // Style switcher buttons
        document.querySelectorAll('#vcStyleSwitcher [data-vc-style]').forEach((btn) => {
            bind(btn, 'click', () => {
                state.style = btn.dataset.vcStyle || 'viral';
                syncFormFromState();
                redraw();
            });
        });

        // Text inputs
        const textBindings = [
            ['vcLine1Prefix', 'line1Prefix'],
            ['vcLine1Badge', 'line1Badge'],
            ['vcLine1Suffix', 'line1Suffix'],
            ['vcLine2Main', 'line2Main'],
            ['vcLine3Text', 'line3Text'],
            ['vcLine3Accent', 'line3Accent'],
            ['vcCodeSnippet', 'codeSnippet'],
            ['vcRibbonTitle', 'ribbonTitle'],
            ['vcRibbonSub', 'ribbonSub'],
            ['vcRibbonStamp1', 'ribbonStamp1'],
            ['vcRibbonStamp2', 'ribbonStamp2'],
            ['vcRibbonTagline', 'ribbonTagline'],
            ['vcRibbonBgText', 'ribbonBgText'],
            ['vcBrandShort', 'brandShort'],
            ['vcBrandName', 'brandName'],
            ['vcBrandHook1', 'brandHook1'],
            ['vcBrandHook2', 'brandHook2']
        ];
        textBindings.forEach(([id, key]) => {
            const el = document.getElementById(id);
            bind(el, 'input', () => {
                state[key] = el.value;
                redraw();
            });
        });

        // Ribbon accent & Brand palette swatches
        document.querySelectorAll('#vcRibbonAccentSwatches [data-vc-ribbon-accent]').forEach((btn) => {
            bind(btn, 'click', () => {
                state.ribbonAccent = btn.dataset.vcRibbonAccent;
                syncFormFromState();
                redraw();
            });
        });
        document.querySelectorAll('#vcBrandPaletteSwatches [data-vc-brand-palette]').forEach((btn) => {
            bind(btn, 'click', () => {
                state.brandPalette = btn.dataset.vcBrandPalette;
                syncFormFromState();
                redraw();
            });
        });

        // Multi-column versus controls
        const loadColumnLogo = (idx, file) => {
            if (!file || !file.type || !file.type.startsWith('image/')) {
                showToast('请选择有效的 Logo 图片文件');
                return;
            }
            const reader = new FileReader();
            reader.onload = (ev) => {
                const dataUrl = ev.target.result;
                const img = new Image();
                img.onload = () => {
                    state.columns[idx].image = img;
                    state.columns[idx].imageSrc = dataUrl;
                    state.columns[idx].imageName = file.name || `Logo ${idx + 1}`;
                    syncFormFromState();
                    redraw();
                    showToast(`已更新第 ${idx + 1} 栏上方 Logo`);
                };
                img.src = dataUrl;
            };
            reader.readAsDataURL(file);
        };

        const colCountEl = document.getElementById('vcColCount');
        bind(colCountEl, 'change', () => {
            state.colCount = Number(colCountEl.value) || 4;
            syncFormFromState();
            redraw();
        });
        const colLogoScaleEl = document.getElementById('vcColLogoScale');
        bind(colLogoScaleEl, 'input', () => {
            state.colLogoScale = Number(colLogoScaleEl.value) || 100;
            const valEl = document.getElementById('vcColLogoScaleVal');
            if (valEl) valEl.textContent = `${state.colLogoScale}%`;
            redraw();
        });
        for (let i = 0; i < 4; i++) {
            const idx = i;
            const colorEl = document.getElementById(`vcColColor${idx}`);
            const labelEl = document.getElementById(`vcColLabel${idx}`);
            const badgeEl = document.getElementById(`vcColBadge${idx}`);
            const fileEl = document.querySelector(`[data-vc-col-file="${idx}"]`);
            const dropEl = document.querySelector(`[data-vc-col-drop="${idx}"]`);
            const clearEl = document.querySelector(`[data-vc-col-clear="${idx}"]`);
            bind(colorEl, 'input', () => { state.columns[idx].color = colorEl.value; redraw(); });
            bind(labelEl, 'input', () => { state.columns[idx].label = labelEl.value; redraw(); });
            bind(badgeEl, 'input', () => { state.columns[idx].badge = badgeEl.value; redraw(); });
            bind(fileEl, 'change', () => {
                const file = fileEl.files && fileEl.files[0];
                if (file) loadColumnLogo(idx, file);
                fileEl.value = '';
            });
            bind(dropEl, 'dragover', (e) => {
                e.preventDefault();
                dropEl.classList.add('vc-dragover');
            });
            bind(dropEl, 'dragleave', () => dropEl.classList.remove('vc-dragover'));
            bind(dropEl, 'drop', (e) => {
                e.preventDefault();
                dropEl.classList.remove('vc-dragover');
                const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
                if (file) loadColumnLogo(idx, file);
            });
            bind(clearEl, 'click', () => {
                state.columns[idx].image = null;
                state.columns[idx].imageSrc = '';
                state.columns[idx].imageName = '';
                syncFormFromState();
                redraw();
                showToast(`已清除第 ${idx + 1} 栏 Logo`);
            });
        }

        // Range sliders
        const rangeBindings = [
            ['vcBgScale', 'bgScale', 'vcBgScaleVal', '%'],
            ['vcBgOffsetX', 'bgOffsetX', 'vcBgOffsetXVal', ''],
            ['vcBgOffsetY', 'bgOffsetY', 'vcBgOffsetYVal', ''],
            ['vcMaskOpacity', 'maskOpacity', 'vcMaskOpacityVal', '%'],
            ['vcFontScale', 'fontScale', 'vcFontScaleVal', '%'],
            ['vcStrokeWidth', 'strokeScale', 'vcStrokeWidthVal', '%'],
            ['vcBadgeTilt', 'badgeTilt', 'vcBadgeTiltVal', '°']
        ];
        rangeBindings.forEach(([id, key, valId, suffix]) => {
            const el = document.getElementById(id);
            const valEl = document.getElementById(valId);
            bind(el, 'input', () => {
                state[key] = Number(el.value);
                if (valEl) valEl.textContent = `${state[key]}${suffix}`;
                redraw();
            });
        });

        // Checkboxes
        const showCodeEl = document.getElementById('vcShowCodeBg');
        bind(showCodeEl, 'change', () => {
            state.showCodeBg = showCodeEl.checked;
            redraw();
        });

        const flipXEl = document.getElementById('vcBgFlipX');
        bind(flipXEl, 'change', () => {
            state.bgFlipX = flipXEl.checked;
            redraw();
        });

        // Selects
        const sizeEl = document.getElementById('vcCanvasSize');
        bind(sizeEl, 'change', () => {
            const [w, h] = sizeEl.value.split('x').map(Number);
            if (w && h) {
                state.width = w;
                state.height = h;
                const badge = document.getElementById('vcCanvasDimBadge');
                if (badge) badge.textContent = `${w} × ${h}`;
                redraw();
            }
        });

        const sideEl = document.getElementById('vcTextAlignSide');
        bind(sideEl, 'change', () => {
            state.textSide = sideEl.value;
            redraw();
        });

        // Badge color swatches
        document.querySelectorAll('#vcBadgeColorSwatches [data-vc-badge-color]').forEach((btn) => {
            bind(btn, 'click', () => {
                state.badgeColor = btn.dataset.vcBadgeColor;
                syncFormFromState();
                redraw();
            });
        });

        // Main headline theme swatches
        document.querySelectorAll('#vcMainColorSwatches [data-vc-main-theme]').forEach((btn) => {
            bind(btn, 'click', () => {
                state.mainTheme = btn.dataset.vcMainTheme;
                syncFormFromState();
                redraw();
            });
        });

        // Preset buttons
        document.querySelectorAll('[data-vc-preset]').forEach((btn) => {
            bind(btn, 'click', () => {
                const presetKey = btn.dataset.vcPreset;
                const preset = PRESETS[presetKey];
                if (!preset) return;
                Object.assign(state, preset);
                document.querySelectorAll('[data-vc-preset]').forEach((b) => {
                    b.dataset.active = b === btn ? 'true' : 'false';
                });
                syncFormFromState();
                redraw();
            });
        });

        // Reset button
        bind(document.getElementById('vcResetBtn'), 'click', () => {
            const currentBg = state.bgImage;
            const currentBgName = state.bgImageName;
            state = defaultState();
            state.bgImage = currentBg;
            state.bgImageName = currentBgName;
            syncFormFromState();
            redraw();
            showToast('已恢复默认文案与排版');
        });

        // File input & Dropzone
        const fileInput = document.getElementById('vcBgFileInput');
        const dropzone = document.getElementById('vcBgDropzone');
        bind(fileInput, 'change', () => {
            const file = fileInput.files && fileInput.files[0];
            if (file) {
                loadPhotoFile(file, () => {
                    syncFormFromState();
                    redraw();
                    showToast('底图已更新');
                });
            }
            fileInput.value = '';
        });

        bind(dropzone, 'dragover', (e) => {
            e.preventDefault();
            dropzone.classList.add('vc-dragover');
        });
        bind(dropzone, 'dragleave', () => dropzone.classList.remove('vc-dragover'));
        bind(dropzone, 'drop', (e) => {
            e.preventDefault();
            dropzone.classList.remove('vc-dragover');
            const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
            if (file) {
                loadPhotoFile(file, () => {
                    syncFormFromState();
                    redraw();
                    showToast('底图已更新');
                });
            }
        });

        // Clipboard paste support (Ctrl+V)
        bind(document, 'paste', (e) => {
            if (!document.getElementById('videoCoverToolApp')) return;
            const items = e.clipboardData && e.clipboardData.items;
            if (!items) return;
            for (let i = 0; i < items.length; i++) {
                if (items[i].type && items[i].type.startsWith('image/')) {
                    const file = items[i].getAsFile();
                    if (file) {
                        loadPhotoFile(file, () => {
                            syncFormFromState();
                            redraw();
                            showToast('已从剪贴板粘贴底图');
                        });
                        break;
                    }
                }
            }
        });

        // Clear background button
        bind(document.getElementById('vcClearBgBtn'), 'click', () => {
            state.bgImage = null;
            state.bgImageName = '';
            state.bgScale = 100;
            state.bgOffsetX = 0;
            state.bgOffsetY = 0;
            state.bgFlipX = false;
            syncFormFromState();
            redraw();
            showToast('已清除自定义底图');
        });

        // Export PNG
        bind(document.getElementById('vcDownloadPngBtn'), 'click', () => {
            redraw();
            const link = document.createElement('a');
            const safeName = (state.line2Main || 'video-cover').replace(/[^\w\u4e00-\u9fa5-]+/g, '_');
            link.download = `cover-${safeName}-${state.width}x${state.height}.png`;
            link.href = canvas.toDataURL('image/png');
            link.click();
            showToast('已导出 PNG 高清封面');
        });

        // Export JPG
        bind(document.getElementById('vcDownloadJpgBtn'), 'click', () => {
            redraw();
            const link = document.createElement('a');
            const safeName = (state.line2Main || 'video-cover').replace(/[^\w\u4e00-\u9fa5-]+/g, '_');
            link.download = `cover-${safeName}-${state.width}x${state.height}.jpg`;
            link.href = canvas.toDataURL('image/jpeg', 0.92);
            link.click();
            showToast('已导出 JPG 封面');
        });

        // Multi-ratio individual download buttons
        document.querySelectorAll('[data-vc-ratio-download]').forEach((btn) => {
            bind(btn, 'click', () => {
                const key = btn.dataset.vcRatioDownload;
                const format = btn.dataset.vcFormat || 'png';
                const spec = MULTI_RATIOS[key];
                if (!spec) return;
                downloadCanvasSpec(spec.width, spec.height, format, spec.label);
            });
        });

        // Copy image to clipboard
        bind(document.getElementById('vcCopyImgBtn'), 'click', () => {
            redraw();
            if (!navigator.clipboard || typeof ClipboardItem === 'undefined') {
                showToast('当前浏览器不支持直接复制图片，请点击下载');
                return;
            }
            canvas.toBlob((blob) => {
                if (!blob) return;
                navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
                    .then(() => showToast('已复制高清封面到剪贴板'))
                    .catch(() => showToast('复制失败，请检查剪贴板权限或直接下载'));
            }, 'image/png');
        });
    }

    function unmount() {
        cleanupFns.forEach((fn) => {
            try { fn(); } catch (_) { /* ignore */ }
        });
        cleanupFns = [];
        if (toastTimer) {
            clearTimeout(toastTimer);
            toastTimer = null;
        }
    }

    window.WindBlogVideoCover = { mount, unmount };
})();
