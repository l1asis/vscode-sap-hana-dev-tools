#!/usr/bin/env node
/**
 * Bundles the layout of the database diagram (docs/specs/diagnostics/database-diagram.md §4.2) for its webview:
 * `src/diagram/layout.ts` with the layered engine of `@mermaid-js/core`, as one classic script that sets
 * `globalThis.databaseDiagramLayout`. The page loads it, and its worker runs the same text.
 *
 * `@mermaid-js/core` ships ES modules only, so the extension cannot load it as it is; the bundle carries the
 * engine's license notice. Run after `tsc -p ./` (part of `npm run compile`).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'out', 'src', 'diagram', 'webview', 'layout-bundle.js');
const CORE = path.join(ROOT, 'node_modules', '@mermaid-js', 'core');

const { version } = JSON.parse(fs.readFileSync(path.join(CORE, 'package.json'), 'utf8'));
const license = fs.readFileSync(path.join(CORE, 'LICENSE'), 'utf8').trim();

const entry = `
import { layered, pxProfile } from '@mermaid-js/core/layout';
import { corners, fittedView, legsPath, nearestBox, zoomedView } from './src/diagram/drawing';
import { traceColumn } from './src/diagram/lineage';
import { anchoredView, boxFrames, columnPort, computeLayout, pickBoxes, startLayoutWorker, type EngineMetrics, type LayoutInput, type LayeredEngine, type LayoutModule } from './src/diagram/layout';
const layout = (input: LayoutInput) => computeLayout(layered as unknown as LayeredEngine, input, pxProfile.engine as unknown as EngineMetrics);
const module: LayoutModule = { layout, boxFrames, pickBoxes, anchoredView, columnPort, corners, legsPath, fittedView, zoomedView, nearestBox, traceColumn, startWorker: () => startLayoutWorker(layout) };
(globalThis as unknown as { databaseDiagramLayout: LayoutModule }).databaseDiagramLayout = module;
`;

esbuild.buildSync({
  stdin: { contents: entry, resolveDir: ROOT, loader: 'ts', sourcefile: 'layout-entry.ts' },
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  legalComments: 'none',
  banner: { js: `/*!\n * The layered layout engine of @mermaid-js/core ${version}.\n *\n${license.replace(/^/gm, ' * ').replace(/ +$/gm, '')}\n */` },
  outfile: OUT,
  logLevel: 'warning',
});
