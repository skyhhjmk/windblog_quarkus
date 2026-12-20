/** 实验快照：只持久化模块参数和操作状态，不拷贝 DOM、计时器或求解结果。 */
(function (root) {
    'use strict';
    const LIMIT = 96 * 1024;
    const BOOK = 'windblog.elvSim.v1.experiments';

    function check(ok) {
        if (!ok) throw new Error('实验数据无效或版本不兼容');
    }

    function inspect(value, depth = 0) {
        check(depth <= 10);
        if (value == null || typeof value === 'boolean') return;
        if (typeof value === 'number') return check(Number.isFinite(value) && Math.abs(value) < 1e9);
        if (typeof value === 'string') return check(value.length <= 512);
        check(typeof value === 'object' && Object.keys(value).length <= 512);
        for (const [key, child] of Object.entries(value)) {
            check(!['__proto__', 'prototype', 'constructor'].includes(key) && key.length < 64);
            inspect(child, depth + 1);
        }
    }

    // 固定长度向量、嵌套结构与默认场景对齐。可变长集合由各模块额外检查。
    function matches(base, input) {
        if (base === null) return true;
        if (Array.isArray(base)) return Array.isArray(input) && (!base.length ||
            (base.length === input.length && base.every((item, i) => matches(item, input[i]))));
        if (typeof base !== 'object') return typeof base === typeof input;
        return input !== null && typeof input === 'object' && !Array.isArray(input) &&
            Object.keys(base).every(key => Object.hasOwn(input, key) && matches(base[key], input[key]));
    }

    function attach(state, saved, { omit = [], validate = () => true, variable = [] } = {}) {
        const keys = Object.keys(state).filter(key => !omit.includes(key));
        if (saved !== undefined) {
            inspect(saved);
            check(saved && keys.length === Object.keys(saved).length && keys.every(key =>
                Object.hasOwn(saved, key) && (variable.includes(key) ? Array.isArray(saved[key]) : matches(state[key], saved[key]))));
            check(validate(saved));
            for (const key of keys) state[key] = saved[key];
        }
        return () => Object.fromEntries(keys.map(key => [key, state[key]]));
    }

    function pack(id, data) {
        inspect(data);
        const text = JSON.stringify({ v: 1, id, data });
        check(text.length <= LIMIT);
        return text;
    }
    function unpack(text, id) {
        check(typeof text === 'string' && text.length <= LIMIT);
        const snapshot = JSON.parse(text);
        check(snapshot.v === 1 && snapshot.id === id && snapshot.data && typeof snapshot.data === 'object');
        inspect(snapshot.data);
        return snapshot.data;
    }
    function toBase64(bytes) {
        check(bytes.length <= LIMIT);
        let binary = '';
        for (const byte of bytes) binary += String.fromCharCode(byte);
        return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }
    function fromBase64(token) {
        check(token.length <= LIMIT * 4 / 3 && /^[a-zA-Z0-9_-]+$/.test(token));
        const raw = atob(token.replace(/-/g, '+').replace(/_/g, '/'));
        return Uint8Array.from(raw, ch => ch.charCodeAt(0));
    }
    async function encode(text) {
        const bytes = new TextEncoder().encode(text);
        check(bytes.length <= LIMIT);
        if (root.CompressionStream && root.DecompressionStream) {
            const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
            const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
            if (compressed.length < bytes.length) return 'z.' + toBase64(compressed);
        }
        return toBase64(bytes);
    }
    async function decode(token) {
        const decoder = new TextDecoder('utf-8', { fatal: true });
        if (!token.startsWith('z.')) return decoder.decode(fromBase64(token));
        const bytes = fromBase64(token.slice(2));
        const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
        // 不先整体解压：对收到的分享链接按解压后的实际字节数设限。
        let text = '', length = 0;
        try {
            while (true) {
                const { done, value } = await reader.read();
                if (done) return text + decoder.decode();
                length += value.length;
                check(length <= LIMIT);
                text += decoder.decode(value, { stream: true });
            }
        } finally {
            await reader.cancel().catch(() => {});
        }
    }

    function mount({ host, h, bind, modules, current, capture, load, toast, preferred }) {
        const { history, location } = root;
        const path = location.pathname + location.search;
        const drafts = new Map();
        let lastHash;
        let revision = 0;
        function writeHash(id, push) {
            revision++;
            lastHash = '#tab=' + id;
            if (location.hash !== lastHash) history[push ? 'pushState' : 'replaceState'](history.state, '', path + lastHash);
        }
        function select(id, saved, push = true) {
            check(modules.has(id));
            const before = current();
            const previous = before && capture();
            if (before && before !== id) drafts.set(before, previous);
            try {
                load(id, saved);
            } catch (error) {
                // 共享链接或旧存档校验不通过时，不能丢掉正在做的实验。
                load(before || id, before ? previous : undefined);
                throw error;
            }
            if (push) writeHash(id, true);
        }
        async function route() {
            if (path !== location.pathname + location.search || lastHash === location.hash) return;
            const request = ++revision;
            lastHash = location.hash;
            const params = new URLSearchParams(lastHash.slice(1));
            const key = params.get('tab');
            const id = modules.has(key) ? key : (modules.has(preferred) ? preferred : 'lv');
            try {
                if (dialog.open) dialog.close();
                if (params.has('lab')) {
                    check(id === key);
                    const text = await decode(params.get('lab'));
                    if (request !== revision || lastHash !== location.hash) return;
                    select(id, unpack(text, id), false);
                } else if (id !== current()) select(id, drafts.get(id), false);
                if (key !== id) writeHash(id, false);
            } catch (_) {
                if (request !== revision || lastHash !== location.hash) return;
                if (!current()) load(id);
                writeHash(current(), false);
                toast('未能恢复实验，请检查链接是否完整，或使用支持解压的新版浏览器。', 'warn');
            }
        }
        bind(root, 'hashchange', route);
        bind(root, 'popstate', route);

        const dialog = h('dialog', { class: 'elv-files', 'aria-labelledby': 'elvFilesTitle' });
        host.appendChild(dialog);
        bind(dialog, 'close', () => { if (!dialog.open) dialog.replaceChildren(); });
        const button = (label, onclick, extra = {}) => h('button', { type: 'button', class: 'elv-btn', onclick, ...extra }, label);
        function open(title, ...body) {
            dialog.replaceChildren(h('div', { class: 'elv-files-head' }, h('h2', { id: 'elvFilesTitle' }, title),
                button('关闭', () => dialog.close())), ...body);
            dialog.showModal();
        }
        async function share() {
            if (!current()) return;
            const request = ++revision;
            dialog.replaceChildren();
            const url = new URL(location.href);
            url.search = '';
            try {
                const token = await encode(pack(current(), capture()));
                if (request !== revision || dialog.open) return;
                url.hash = 'tab=' + current() + '&lab=' + token;
            } catch (_) {
                if (request === revision) toast('无法生成分享链接，实验数据可能过大。', 'warn');
                return;
            }
            const text = h('textarea', { readOnly: true, rows: 3, 'aria-label': '实验链接', value: url.href, onfocus: e => e.target.select() });
            const message = h('p', { role: 'status' }, '链接包含当前实验参数和操作进度。任何拿到链接的人都能查看。');
            open('分享' + modules.get(current()).shortName + '实验', message, text, button('复制链接', async () => {
                try {
                    await root.navigator.clipboard.writeText(url.href);
                    message.textContent = '链接已复制。';
                } catch (_) {
                    text.focus();
                    text.select();
                    message.textContent = '浏览器未允许自动复制，请手动复制选中的链接。';
                }
            }));
        }
        function readBook() {
            const entries = JSON.parse(root.localStorage.getItem(BOOK) || '[]');
            check(Array.isArray(entries) && entries.every(item => item && typeof item.name === 'string' &&
                typeof item.text === 'string' && Number.isFinite(item.at) && typeof item.id === 'string'));
            return entries;
        }
        function files() {
            if (!current()) return;
            revision++;
            const name = h('input', { class: 'elv-input', maxlength: 48, 'aria-label': '实验名称',
                value: modules.get(current()).shortName + ' · ' + new Date().toLocaleString('zh-CN') });
            const feedback = h('p', { role: 'status' }, '仅保存在当前浏览器。清除网站数据会删除存档。');
            const list = h('div', { class: 'elv-files-list' });
            function update(edit) {
                try {
                    const entries = readBook();
                    if (edit) {
                        edit(entries);
                        root.localStorage.setItem(BOOK, JSON.stringify(entries));
                        feedback.textContent = '已更新本机存档。';
                    }
                    list.replaceChildren(...entries.map(entry => h('div', { class: 'elv-file' },
                        h('div', {}, h('strong', {}, entry.name), h('small', {}, (modules.get(entry.id)?.shortName || '未知模块')
                            + ' · ' + new Date(entry.at).toLocaleString('zh-CN'))),
                        button('打开', () => {
                            try {
                                select(entry.id, unpack(entry.text, entry.id));
                                dialog.close();
                                toast('已打开「' + entry.name + '」', 'ok');
                            } catch (_) { feedback.textContent = '存档无法打开，请检查版本。'; }
                        }),
                        button('删除', () => {
                            if (!root.confirm('删除本机存档「' + entry.name + '」？')) return;
                            update(items => {
                                const index = items.findIndex(item => item.at === entry.at && item.name === entry.name);
                                if (index !== -1) items.splice(index, 1);
                            });
                        }))));
                    if (!entries.length) list.appendChild(h('p', {}, '还没有本机存档。'));
                } catch (_) {
                    feedback.textContent = '无法读写存档。请检查浏览器的存储权限、可用空间或存档格式。';
                }
            }
            const save = button('保存副本', () => {
                if (!name.value.trim()) { feedback.textContent = '请填写实验名称。'; name.focus(); return; }
                update(items => items.unshift({ id: current(), name: name.value.trim(), at: Date.now(), text: pack(current(), capture()) }));
            });
            update();
            open('本机实验', h('div', { class: 'elv-files-form' }, name, save), feedback, list);
            name.select();
        }
        bind(host.querySelector('#elvShareBtn'), 'click', share);
        bind(host.querySelector('#elvFilesBtn'), 'click', files);
        route();
        return {
            select(id) {
                if (id === current() || !modules.has(id)) return;
                try { select(id, drafts.get(id)); }
                catch (_) { toast('暂存实验无法恢复，当前模块未切换。', 'warn'); }
            },
            reset() { if (current()) { load(current()); writeHash(current(), false); } },
            destroy() { revision++; if (dialog.open) dialog.close(); dialog.remove(); drafts.clear(); }
        };
    }
    const api = { attach, mount, pack, unpack, encode, decode };
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.WindBlogElvExperiments = api;
})(typeof window === 'undefined' ? globalThis : window);
