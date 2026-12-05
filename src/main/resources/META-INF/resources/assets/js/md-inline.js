// /assets/js/md-inline.js
/*
 * WindBlog — canonical Markdown inline decorations: the interactive half.
 *
 * The stylesheet (assets/css/md-inline.css) gives [[key]] caps, [!! status | text]
 * badges and [% n %] bars one fixed, theme-independent look. This script only
 * adds behaviour to the key caps: wrap each <kbd> in a real button (so it is
 * focusable and Enter/Space activate it), play a press when it is activated, and
 * copy the key name to the clipboard as the confirmation.
 *
 * Everything is idempotent and re-armed per navigation: content is replaced by
 * PJAX, and locked blocks are injected later by post-premium.js, so the same
 * MutationObserver approach article-lightbox.js uses is applied to
 * #post-content-section.
 */
(function () {
    'use strict';

    var CONTENT_ID = 'post-content-section';
    var KEYCAP_CLASS = 'wb-md-keycap';
    var PRESS_MS = 140;
    var COPIED_MS = 900;

    var observedBody = null;
    var observer = null;
    var pressTimers = new WeakMap();
    var copiedTimers = new WeakMap();

    function articleBody() {
        return document.getElementById(CONTENT_ID);
    }

    function keyName(kbd) {
        return kbd.textContent.replace(/\s+/g, ' ').trim();
    }

    function decorate(kbd) {
        if (!kbd || !kbd.parentNode) return;
        var parent = kbd.parentElement;
        if (parent && parent.classList.contains(KEYCAP_CLASS)) return;
        // A <button> inside an <a> is invalid; leave those key caps inert.
        if (kbd.closest('a')) return;

        var name = keyName(kbd);
        var button = document.createElement('button');
        button.type = 'button';
        button.className = KEYCAP_CLASS;
        if (name) {
            button.setAttribute('aria-label', name + '（点击复制）');
            button.title = '点击复制：' + name;
        }
        kbd.parentNode.insertBefore(button, kbd);
        button.appendChild(kbd);
        button.addEventListener('click', function () { activate(button, name); });
    }

    function activate(button, name) {
        clear(button, pressTimers);
        button.classList.add('is-pressed');
        pressTimers.set(button, window.setTimeout(function () {
            button.classList.remove('is-pressed');
        }, PRESS_MS));

        if (!name || !window.navigator.clipboard || !navigator.clipboard.writeText) return;
        navigator.clipboard.writeText(name).then(function () {
            clear(button, copiedTimers);
            button.classList.add('is-copied');
            copiedTimers.set(button, window.setTimeout(function () {
                button.classList.remove('is-copied');
            }, COPIED_MS));
        }).catch(function () {
            // Clipboard refused (permissions, insecure context): the press on its
            // own is the whole effect, so there is nothing to report.
        });
    }

    function clear(button, store) {
        var timer = store.get(button);
        if (timer) {
            window.clearTimeout(timer);
            store.delete(button);
        }
    }

    function decorateTree(root) {
        if (!root) return;
        if (root.nodeType === 1 && root.tagName === 'KBD') {
            decorate(root);
            return;
        }
        if (root.querySelectorAll) {
            root.querySelectorAll('kbd').forEach(decorate);
        }
    }

    function watchArticleBody() {
        var body = articleBody();
        if (body !== observedBody) {
            if (observer) {
                observer.disconnect();
            }
            observedBody = body;
            if (body && window.MutationObserver) {
                observer = observer || new MutationObserver(function (records) {
                    records.forEach(function (record) {
                        record.addedNodes.forEach(function (node) {
                            if (node.nodeType === 1) {
                                decorateTree(node);
                            }
                        });
                    });
                });
                observer.observe(body, { childList: true, subtree: true });
            }
        }
        decorateTree(body);
    }

    function stopWatching() {
        if (observer) {
            observer.disconnect();
            observer = null;
        }
        observedBody = null;
    }

    if (window.WindBlogLifecycle && typeof window.WindBlogLifecycle.register === 'function') {
        // persistent: PJAX swaps #post-content-section, so onPage has to re-arm
        // the observer against the new element (mount only runs once).
        window.WindBlogLifecycle.register('md-inline', {
            persistent: true,
            mount: watchArticleBody,
            onPage: watchArticleBody,
            refresh: watchArticleBody,
            unmount: stopWatching
        });
    } else if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', watchArticleBody, { once: true });
    } else {
        watchArticleBody();
    }
})();
