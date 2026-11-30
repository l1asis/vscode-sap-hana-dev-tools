/**
 * Pure rules of the TypeScript 6 server plugin (`docs/specs/diagnostics/xsjs-language-service.md` §3, §4).
 * Shipped inside the plugin package (`scripts/build-ts-plugin.js`): imports only `../xsjs/js-view` and `./dialect`.
 */
import { hasUseStrictDirective, type XsjsDialect } from '../xsjs/js-view';
import { readDialectSetting, type XsjsDialectSetting } from './dialect';

/** Plugin name in `package.json` `contributes.typescriptServerPlugins` and of `ts-plugin/package.json`. */
export const PLUGIN_NAME = 'sap-hana-xsjs-ts-plugin';

/** Configuration the extension sends with `configurePlugin` (spec §4.3 step 4, §6.1). */
export interface XsjsPluginConfig {
  /** `false` when `hanasql.xsjs.languageService` is `off`: XSJS files get no TypeScript results. */
  readonly enabled: boolean;
  /** The resolved target platform set (`sql-intellisense.md` §11): `xsc`, `hdi`, `cloud`, `xsa` read as `hdi`. */
  readonly targetPlatforms: readonly string[];
  /** `hanasql.xsjs.dialect`: resolved per file with `resolveDialect` (§7.2). */
  readonly dialect: XsjsDialectSetting;
}

export const DEFAULT_CONFIG: XsjsPluginConfig = { enabled: true, targetPlatforms: ['xsc', 'hdi', 'cloud'], dialect: 'auto' };

/** Merges a `configurePlugin` payload over the defaults, ignoring fields of the wrong type. */
export function readConfig(raw: unknown): XsjsPluginConfig {
  const r = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    enabled: typeof r.enabled === 'boolean' ? r.enabled : DEFAULT_CONFIG.enabled,
    targetPlatforms: readPlatforms(r.targetPlatforms),
    dialect: readDialectSetting(r.dialect),
  };
}

/** A `targetPlatforms` payload: its known values, or every platform when none is known. */
function readPlatforms(raw: unknown): readonly string[] {
  const known = Array.isArray(raw)
    ? DEFAULT_CONFIG.targetPlatforms.filter((p) => raw.includes(p) || (p === 'hdi' && raw.includes('xsa')))
    : [];
  return known.length > 0 ? known : DEFAULT_CONFIG.targetPlatforms;
}

/**
 * TypeScript codes of errors that only strict-mode code has (spec §3.1): misuse of `eval` /
 * `arguments` (1100, 1215), `with` (1101), `delete <identifier>` (1102), legacy octal literals and
 * escapes (1121, 1487), leading-zero decimals (1489), strict reserved words (1212, 1214) and
 * block-level functions for ES5 (1250, 1252). Class bodies are strict on every runtime, so their
 * variants (1210, 1213, 1251) are not listed.
 */
export const STRICT_MODE_ONLY_CODES: ReadonlySet<number> = new Set([
  1100, 1101, 1102, 1121, 1212, 1214, 1215, 1250, 1252, 1487, 1489,
]);

/** Spec §3.2 R3: ES built-ins only, per dialect (TypeScript `lib` file names). */
export function libFor(dialect: XsjsDialect): string[] {
  return [dialect === 'async-xsjs' ? 'lib.es2023.d.ts' : 'lib.es2018.d.ts'];
}

/**
 * Spec §3.1: strict-mode-only errors are dropped when the file runs on `@sap/xsjs` only
 * (no `xsc` in the target platform set, `xsjs` dialect of the file) and has no `'use strict'` of its own.
 */
export function dropsStrictModeErrors(config: XsjsPluginConfig, text: string, dialect: XsjsDialect): boolean {
  const onNodeOnly = !config.targetPlatforms.includes('xsc');
  return onNodeOnly && dialect === 'xsjs' && !hasUseStrictDirective(text);
}
