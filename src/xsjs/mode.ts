/**
 * Which backend serves `.xsjs` / `.xsjslib` files (`docs/specs/diagnostics/xsjs-language-service.md` §6.1).
 *
 * `ts6`: VS Code's TypeScript 6 service with our server plugin (§4). `ts7`: the TypeScript 7
 * extension with our content mapper (§5). `fallback`: neither, so this extension's own XSJS
 * completion, hover, signature help and `HANA-SYN-030`..`034` run.
 */
import * as vscode from 'vscode';
import { TS7_EXTENSION_ID } from './ts7-contribution';

export { resolveXsjsMode, type ModeInput, type XsjsMode } from './mode-rules';
import { resolveXsjsMode, type ModeInput, type XsjsMode } from './mode-rules';

const BUILTIN_TS_ID = 'vscode.typescript-language-features';

function readModeInput(): ModeInput {
  const jsts = vscode.workspace.getConfiguration('js/ts');
  const tsgo = jsts.get<boolean>('experimental.useTsgo') ?? vscode.workspace.getConfiguration('typescript').get<boolean>('experimental.useTsgo');
  return {
    languageService: vscode.workspace.getConfiguration('hanasql').get('xsjs.languageService'),
    builtinTypeScript: vscode.extensions.getExtension(BUILTIN_TS_ID) !== undefined,
    ts7Extension: vscode.extensions.getExtension(TS7_EXTENSION_ID) !== undefined,
    useTsgo: tsgo === true,
    trusted: vscode.workspace.isTrusted,
    contentMappers: jsts.get<boolean>('contentMappers.enabled') !== false,
    mapperRuntime,
  };
}

let current: XsjsMode = 'fallback';
let mapperRuntime = true;
let update: (() => void) | undefined;
const emitter = new vscode.EventEmitter<XsjsMode>();

/** Records whether a Node.js can run the content mapper (§5.4 step 2); `ts7-mapper-host.ts` checks. */
export function setMapperRuntimeAvailable(available: boolean): void {
  if (available === mapperRuntime) return;
  mapperRuntime = available;
  update?.();
}

/** The mode now; `fallback` until `registerXsjsModeTracker` runs. */
export function currentXsjsMode(): XsjsMode {
  return current;
}

/** Fires when the mode changes. */
export const onDidChangeXsjsMode = emitter.event;

/** Starts tracking the inputs of §6.1. */
export function registerXsjsModeTracker(): vscode.Disposable {
  const refresh = (): void => {
    const next = resolveXsjsMode(readModeInput());
    if (next === current) return;
    current = next;
    emitter.fire(next);
  };
  update = refresh;
  current = resolveXsjsMode(readModeInput());
  return vscode.Disposable.from(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (
        e.affectsConfiguration('hanasql.xsjs.languageService') ||
        e.affectsConfiguration('js/ts.experimental.useTsgo') ||
        e.affectsConfiguration('typescript.experimental.useTsgo') ||
        e.affectsConfiguration('js/ts.contentMappers.enabled')
      ) {
        refresh();
      }
    }),
    vscode.extensions.onDidChange(refresh),
    vscode.workspace.onDidGrantWorkspaceTrust(refresh)
  );
}
