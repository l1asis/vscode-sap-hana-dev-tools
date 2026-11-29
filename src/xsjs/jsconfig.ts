/**
 * `jsconfig.json` for XSJS projects (`docs/specs/diagnostics/xsjs-language-service.md` §6.3).
 *
 * With the TypeScript 6 plugin, `include` patterns for `.xsjs` / `.xsjslib` work (the plugin adds
 * them to `extraFileExtensions`), so closed files join the project and references, rename and go
 * to definition reach across files. The plugin also adds `resources/xsjs.d.ts`, so a copied
 * `.vscode/xsjs.d.ts` would declare `$` twice: it is taken out of `include`.
 */

export const XSJS_INCLUDE_PATTERNS = ['**/*.xsjs', '**/*.xsjslib'] as const;
/** What `hanasql.installXsjsTypes` added to `include` up to 0.13. */
export const LEGACY_DECLARATION_INCLUDE = '.vscode/xsjs.d.ts';

export interface JsconfigUpdate {
  readonly jsconfig: Record<string, unknown>;
  /** Patterns added to `include`. */
  readonly added: readonly string[];
  /** `true` when `.vscode/xsjs.d.ts` was removed from `include`. */
  readonly removedLegacyDeclarations: boolean;
  /** `false` when nothing changed. */
  readonly changed: boolean;
}

/**
 * Adds the XSJS patterns to `include` and removes the legacy declaration copy. A missing file
 * (`undefined`) becomes `{ compilerOptions: { checkJs: false }, include: [...] }`; without `lib` or
 * `moduleDetection`, the plugin's defaults apply (§3).
 */
export function updateJsconfigForXsjs(existing: Record<string, unknown> | undefined): JsconfigUpdate {
  const jsconfig: Record<string, unknown> = existing ? { ...existing } : { compilerOptions: { checkJs: false } };
  const include = Array.isArray(jsconfig.include)
    ? (jsconfig.include as unknown[]).filter((x): x is string => typeof x === 'string')
    : existing
      ? []
      : ['**/*.js'];
  const removedLegacyDeclarations = include.includes(LEGACY_DECLARATION_INCLUDE);
  const kept = include.filter((p) => p !== LEGACY_DECLARATION_INCLUDE);
  const added = XSJS_INCLUDE_PATTERNS.filter((p) => !kept.includes(p));
  jsconfig.include = [...kept, ...added];
  return { jsconfig, added, removedLegacyDeclarations, changed: !existing || added.length > 0 || removedLegacyDeclarations };
}
