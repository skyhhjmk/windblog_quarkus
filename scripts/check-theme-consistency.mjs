#!/usr/bin/env node
/*
 * Theme consistency gate (run alongside minify-assets / pack-resources).
 *
 * 1. theme.css must not carry any theme colour selector — themes are
 *    bundles (themes/{id}.css) that override the shared tokens; theme.css
 *    keeps only shared tokens, layout defaults, and theme-agnostic rules.
 * 2. The builtin default.css bundle must declare matching .dark and .light
 *    variable key sets (no missing, no extra) — the two modes can never
 *    drift apart inside one theme.
 * 3. The inline first-paint variables in fragments/theme-bootstrap.html
 *    must match the active mode's values key-for-key.
 * Exits non-zero on any drift.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const projectRoot = process.cwd();
const cssDir = join(projectRoot, 'src/main/resources/META-INF/resources/assets/css');
const tplDir = join(projectRoot, 'src/main/resources/templates');

function blockVars(css, selectorName, occurrence = 0) {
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
const defaultCss = readFileSync(join(cssDir, 'themes/default.css'), 'utf8');
const bootstrap = readFileSync(join(tplDir, 'fragments/theme-bootstrap.html'), 'utf8');

const failures = [];

// 1. theme.css carries no theme selectors.
for (const sel of [/\.light\b/, /\.dark\b/]) {
    if (sel.test(themeCss)) {
        failures.push(`theme.css still contains a theme selector (${sel})`);
    }
}

// 2. key-set parity: .dark and .light inside the default bundle must match.
const darkVars = blockVars(defaultCss, '.dark {', 0);
const lightVars = blockVars(defaultCss, '.light {', 0);
for (const key of darkVars.keys()) {
    if (!lightVars.has(key)) failures.push(`.light is missing .dark key ${key}`);
}
for (const key of lightVars.keys()) {
    if (!darkVars.has(key)) failures.push(`.dark is missing .light key ${key}`);
}

// 3. inline bootstrap block matches the bundle's dark values key-for-key.
let inlineVars = new Map();
const inlineMatch = bootstrap.match(/:root\s*\{([^}]*)\}/s);
if (!inlineMatch) {
    failures.push('theme-bootstrap.html inline :root block not found');
} else {
    for (const line of inlineMatch[1].split('\n')) {
        const m = line.match(/^\s*(--[\w-]+)\s*:\s*(.+?);\s*$/);
        if (m) inlineVars.set(m[1], m[2].trim());
    }
    for (const [key, value] of inlineVars) {
        if (darkVars.get(key) !== value) {
            failures.push(`inline bootstrap ${key}=${value} != themes/default.css ${darkVars.get(key)}`);
        }
    }
}

if (failures.length) {
    console.error('Theme consistency check failed:');
    for (const f of failures) console.error('  - ' + f);
    process.exit(1);
}
console.log(`Theme consistency OK (${inlineVars.size} inline vars, ${lightVars.size} light vars, ${darkVars.size} dark vars)`);
