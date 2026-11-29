/**
 * Pure part of the XSJS mode resolution (`docs/specs/diagnostics/xsjs-language-service.md` §6.1).
 * No `vscode` import, so tests can run it.
 */
export type XsjsMode = 'ts6' | 'ts7' | 'fallback';

export interface ModeInput {
  /** `hanasql.xsjs.languageService` */
  readonly languageService: unknown;
  /** `vscode.typescript-language-features` is installed and enabled. */
  readonly builtinTypeScript: boolean;
  /** The TypeScript 7 extension (`TypeScriptTeam.native-preview`) is installed and enabled. */
  readonly ts7Extension: boolean;
  /** `js/ts.experimental.useTsgo` (or `typescript.experimental.useTsgo`) is `true`. */
  readonly useTsgo: boolean;
  /** The workspace is trusted; the TypeScript 7 extension does not run in untrusted workspaces. */
  readonly trusted: boolean;
  /** `js/ts.contentMappers.enabled` (default `true`). */
  readonly contentMappers: boolean;
  /**
   * A Node.js can run the content mapper: the extension host itself, or `node` on `PATH` (§5.4
   * step 2). `true` until a check finds none.
   */
  readonly mapperRuntime: boolean;
}

/** Spec §6.1: the first matching row wins. */
export function resolveXsjsMode(input: ModeInput): XsjsMode {
  if (input.languageService === 'off') return 'fallback';
  if (input.ts7Extension && input.useTsgo && input.trusted) return input.contentMappers && input.mapperRuntime ? 'ts7' : 'fallback';
  return input.builtinTypeScript ? 'ts6' : 'fallback';
}
