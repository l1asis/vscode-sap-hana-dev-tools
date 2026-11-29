#!/usr/bin/env node
/**
 * Builds the TypeScript server plugin package `ts-plugin/` (docs/specs/diagnostics/xsjs-language-service.md §4).
 *
 * VS Code loads a plugin by name from the extension's `node_modules`, so the root `package.json`
 * depends on `file:./ts-plugin`. This script copies the compiled plugin and the modules it needs
 * from `out/src/` into `ts-plugin/dist/`, keeping their relative paths. The plugin reads the
 * extension's own `resources/xsjs.d.ts`, so no copy is made.
 *
 * The plugin runs inside tsserver: it may require only the files listed here and Node.js built-ins.
 * The build fails when a copied file requires anything else.
 *
 * Run after `tsc -p ./` (part of `npm run compile`).
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'out', 'src');
const DIST = path.join(ROOT, 'ts-plugin', 'dist');

/** Compiled modules of the plugin, relative to `out/src/`. */
const MODULES = [
  'ts-plugin/index.js', // TypeScript 6 server plugin (§4)
  'ts-plugin/rules.js',
  'ts-plugin/content-mapper.js', // TypeScript 7 content mapper process (§5)
  'ts-plugin/mapper.js',
  'ts-plugin/dialect.js', // §7.2
  'xsjs/js-view.js',
];
const BUILTINS = new Set(['fs', 'path']);

function requiresOf(code) {
  return [...code.matchAll(/\brequire\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1]);
}

function main() {
  fs.rmSync(DIST, { recursive: true, force: true });
  const shipped = new Set(MODULES.map((m) => m.replace(/\.js$/, '')));
  const problems = [];

  for (const rel of MODULES) {
    const from = path.join(OUT, rel);
    if (!fs.existsSync(from)) {
      problems.push(`${rel}: not compiled (run tsc -p ./ first)`);
      continue;
    }
    const code = fs.readFileSync(from, 'utf8');
    for (const spec of requiresOf(code)) {
      if (BUILTINS.has(spec)) continue;
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec));
      if (!spec.startsWith('.') || !shipped.has(target)) problems.push(`${rel}: requires '${spec}', which the plugin does not ship`);
    }
    const to = path.join(DIST, rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, code);
  }

  if (problems.length) {
    console.error(`build-ts-plugin: ${problems.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`build-ts-plugin: ${MODULES.length} modules -> ts-plugin/dist/`);
}

main();
