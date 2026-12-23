#!/usr/bin/env node
/**
 * Writes `snippets/artifacts.code-snippets` from the skeletons of `src/artifacts/templates.ts`
 * (docs/specs/artifacts/artifact-templates.md §5). Runs on the compiled sources: `npm run build:snippets`.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const { staticSnippets } = require(path.join(ROOT, 'out', 'src', 'artifacts', 'naming.js'));

const target = path.join(ROOT, 'snippets', 'artifacts.code-snippets');
fs.writeFileSync(target, `${JSON.stringify(staticSnippets(), null, 2)}\n`);
console.log(`wrote ${path.relative(ROOT, target)}`);
