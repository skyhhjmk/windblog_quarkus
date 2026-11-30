#!/usr/bin/env node
/*
 * Theme consistency gate (run alongside minify-assets / pack-resources).
 *
 * 1. theme.css must no longer carry any `.light` selector — light is theme-owned.
 * 2. themes/light.css `.light` variable keys must exactly match theme.css `:root`
 *    keys (no missing, no extra), so the two sheets can never drift apart.
 * 3. The inline first-paint variables in fragments/theme-bootstrap.html must
 *    match themes/light.css values key-for-key (design-drift risk #1: a mismatch
 *    would cause a first-paint jump).
 * Exits non-zero on any drift.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const projectRoot = process.cwd();
const cssDir = join(projectRoot, 'src/main/resources/META-INF/resources/assets/css');
const tplDir = join(projectRoot, 'src/main/resources/templates');

function blockVars(css, selectorName, occurrence = 0) {
    // Match "selector {" without escaping the literal braces we need to find.
    const re = new RegExp(escapeRe(selectorName.replace(/[{}]/g, '')) + '\\s*\\{([\\s\\S]*?)\\}', 'gm');
    const vars = new Map();
    let match;
    let seen = 0;
    while ((match = re.exec(css)) !== null) {
        if (seen++ < occurrence) continue;
        for (const line of match[1].split('\n')) {
            const m = line.match(/^\s*(--[\w-]+)\s*:\s*(.+?);\s*$/);
            if (m) vars.set(m[1], m[2].trim());
        }
        break;
    }
    if (seen <= occurrence) throw new Error(`selector not found: ${selectorName}`);
    return vars;
}

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

const themeCss = readFileSync(join(cssDir, 'theme.css'), 'utf8');
const lightCss = readFileSync(join(cssDir, 'themes/light.css'), 'utf8');
const bootstrap = readFileSync(join(tplDir, 'fragments/theme-bootstrap.html'), 'utf8');

const failures = [];

// 1. theme.css carries no theme selectors.
if (/\.light\b/.test(themeCss)) {
    failures.push('theme.css still contains a .light selector');
}

// 2. key-set parity: every THEME-COLOUR key in :root must exist in .light with an
// explicit override; shared tokens (radius/font) are intentionally not overridden
// by light, so they are excluded from the required set.
const SHARED_TOKENS = new Set(['--radius-sm', '--radius-md', '--radius-lg', '--radius-xl', '--font-sans', '--font-mono']);
const rootVars = blockVars(themeCss, ':root {');
const lightVars = blockVars(lightCss, '.light {', 1);
const dataThemeVars = blockVars(lightCss, 'html[data-theme="light"] {', 0);
for (const key of rootVars.keys()) {
    if (SHARED_TOKENS.has(key)) continue;
    if (!lightVars.has(key)) failures.push(`.light is missing :root key ${key}`);
}
for (const key of lightVars.keys()) {
    if (!rootVars.has(key)) failures.push(`.light has unknown key ${key}`);
}
for (const key of lightVars.keys()) {
    if (dataThemeVars.get(key) !== lightVars.get(key)) {
        failures.push(`html[data-theme="light"] value for ${key} differs from .light`);
    }
}

// 3. inline bootstrap block matches themes/light.css values.
let inlineVars = new Map();
const inlineMatch = bootstrap.match(/\.light\s*\{([^}]*)\}/s);
if (!inlineMatch) {
    failures.push('theme-bootstrap.html inline .light block not found');
} else {
    for (const line of inlineMatch[1].split('\n')) {
        const m = line.match(/^\s*(--[\w-]+)\s*:\s*(.+?);\s*$/);
        if (m) inlineVars.set(m[1], m[2].trim());
    }
    for (const [key, value] of inlineVars) {
        if (lightVars.get(key) !== value) {
            failures.push(`inline bootstrap ${key}=${value} != themes/light.css ${lightVars.get(key)}`);
        }
        if (!rootVars.has(key)) failures.push(`inline bootstrap introduces unknown key ${key}`);
    }
}

if (failures.length) {
    console.error('Theme consistency check failed:');
    for (const f of failures) console.error('  - ' + f);
    process.exit(1);
}
console.log(`Theme consistency OK (${inlineVars.size} inline vars, ${lightVars.size} light vars, ${rootVars.size} root vars)`);
