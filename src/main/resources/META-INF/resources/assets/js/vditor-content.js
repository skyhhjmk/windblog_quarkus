// /assets/js/vditor-content.js
/*
 * WindBlog — vditor-rendered article bodies (render_type = vditor).
 *
 * The fragment (blog/post.vditor.content.html) ships nothing but an empty
 * #vditor-preview carrying its markdown in a data attribute. The vendor CSS/JS,
 * the dark-mode palette (assets/css/vditor-content.css) and this bootstrap are
 * pulled in by the `vditor-content` feature in pjax-lifecycle.js, which loads
 * the vendor script first (loadScriptSequence is serial), so Vditor is defined
 * by the time this runs.
 *
 * Nothing may live inline in the fragment: PJAX rebuilds #pjax-container through
 * `container.innerHTML = …`, the Trusted Types `default` policy
 * (assets/js/windblog-dom-safety.js) drops <style>/<link>/<script> there, and a
 * script inserted that way never executes at all.
 *
 * Rendering is once per preview element, so re-mounting after a navigation
 * cannot double-render the same body.
 */
(function () {
    'use strict';

    var PREVIEW_ID = 'vditor-preview';
    var rendered = new WeakSet();

    function render() {
        var preview = document.getElementById(PREVIEW_ID);
        if (!preview || rendered.has(preview)) return;
        if (typeof window.Vditor === 'undefined') return;

        var markdown = preview.dataset.vditorMarkdown || '';
        if (!markdown) return;

        rendered.add(preview);
        window.Vditor.preview(preview, markdown, {
            cdn: '/webjars/vditor',
            mode: 'both'
        });
    }

    if (window.WindBlogLifecycle && typeof window.WindBlogLifecycle.register === 'function') {
        window.WindBlogLifecycle.register('vditor-content', {
            mount: render,
            onPage: render,
            refresh: render
        });
    } else if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', render, { once: true });
    } else {
        render();
    }
})();
