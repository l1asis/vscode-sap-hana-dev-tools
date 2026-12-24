/**
 * Extension side of the TypeScript 7 content mapper (`docs/specs/diagnostics/xsjs-language-service.md` §5.3).
 *
 * When the TypeScript 7 extension serves JavaScript (`js/ts.experimental.useTsgo`) and an XSJS
 * document is open, registers the mapper for `.xsjs` / `.xsjslib`, a `textDocument/diagnostic`
 * middleware for the strict-mode filter of §3.1, and a `textDocument/completion` middleware that
 * drops DOM-only globals (R3, §5.4 step 4). `hanasql.xsjs.languageService: off` removes the
 * registration. Settings changes register again.
 */
import { currentTargetPlatforms, onDidChangeTargetPlatforms } from '../analyzer/platform-tracker';
import { watchWorkspaceFiles } from '../analyzer/vscode-file-events';
import { execFile } from 'child_process';
import * as vscode from 'vscode';
import { resolveDialect } from '../ts-plugin/dialect';
import { dropsStrictModeErrors } from '../ts-plugin/rules';
import { setMapperRuntimeAvailable } from './mode';
import { pluginConfigFromSettings } from './ts-plugin-host';
import {
  TS7_EXTENSION_ID,
  clearProjectLibCache,
  contentMapperContribution,
  isXsjsUriPath,
  mapperRuntime,
  projectSetsLib,
  withoutDomGlobals,
  withoutStrictModeErrors,
} from './ts7-contribution';

interface Ts7Api {
  registerContentMappers(contributorId: string, contributions: readonly unknown[]): vscode.Disposable;
  registerLspMiddleware(
    method: 'textDocument/diagnostic' | 'textDocument/completion',
    transformer: (result: unknown, context: { params: { textDocument: { uri: string } } }) => unknown
  ): vscode.Disposable;
}

const XSJS_LANGUAGE_IDS = new Set(['xsjs', 'xsjslib']);

function useTsgo(): boolean {
  const jsts = vscode.workspace.getConfiguration('js/ts').get<boolean>('experimental.useTsgo');
  const legacy = vscode.workspace.getConfiguration('typescript').get<boolean>('experimental.useTsgo');
  return (jsts ?? legacy) === true;
}

function currentConfig() {
  const cfg = vscode.workspace.getConfiguration('hanasql');
  return pluginConfigFromSettings(cfg.get('xsjs.languageService'), currentTargetPlatforms(), cfg.get('xsjs.dialect'));
}

async function ts7Api(): Promise<Ts7Api | undefined> {
  const ext = vscode.extensions.getExtension<Ts7Api | undefined>(TS7_EXTENSION_ID);
  if (!ext) return undefined;
  try {
    return (ext.isActive ? ext.exports : await ext.activate()) ?? undefined;
  } catch {
    return undefined;
  }
}

let nodeCheck: Promise<boolean> | undefined;

/** `true` when `node --version` runs from `PATH`; checked once per session. */
function nodeOnPath(): Promise<boolean> {
  nodeCheck ??= new Promise((resolve) => {
    execFile('node', ['--version'], { timeout: 5000, windowsHide: true }, (err) => resolve(!err));
  });
  return nodeCheck;
}

let warned = false;

function warnNoNodeOnce(): void {
  if (warned) return;
  warned = true;
  void vscode.window.showWarningMessage(
    'SAP HANA XSJS: TypeScript 7 runs the XSJS content mapper with Node.js, but `node` is not on PATH. ' +
      "This extension's own XSJS completion, hover and syntax checks serve .xsjs / .xsjslib files instead."
  );
}

export function registerXsjsContentMapper(context: vscode.ExtensionContext): vscode.Disposable {
  let registration: vscode.Disposable | undefined;
  let started = false;

  let generation = 0;

  const register = async (): Promise<void> => {
    started = true;
    const mine = ++generation;
    registration?.dispose();
    registration = undefined;
    const config = currentConfig();
    if (!config.enabled || !useTsgo()) return;
    const api = await ts7Api();
    if (!api || mine !== generation) return;
    const runtime = mapperRuntime({ execPath: process.execPath, electron: process.versions.electron, runAsNode: process.env.ELECTRON_RUN_AS_NODE });
    const runnable = !runtime.needsPathNode || (await nodeOnPath());
    if (mine !== generation) return;
    setMapperRuntimeAvailable(runnable);
    if (!runnable) {
      warnNoNodeOnce();
      return;
    }
    const plain = contentMapperContribution({ extensionPath: context.extensionPath, config, command: runtime.command });
    const contribution = {
      ...plain,
      inferredProjectContribution: {
        ...plain.inferredProjectContribution,
        manifest: { ...plain.inferredProjectContribution.manifest, cwd: vscode.Uri.file(plain.inferredProjectContribution.manifest.cwd) },
      },
    };
    const mappers = api.registerContentMappers(context.extension.id, [contribution]);
    const middleware = api.registerLspMiddleware('textDocument/diagnostic', (result, { params }) => {
      const uri = vscode.Uri.parse(params.textDocument.uri);
      if (!isXsjsUriPath(uri.path)) return result;
      const doc = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
      if (!doc) return result;
      const config = currentConfig();
      const dialect = resolveDialect(doc.uri.scheme === 'file' ? doc.uri.fsPath : '', config.dialect);
      return dropsStrictModeErrors(config, doc.getText(), dialect) ? withoutStrictModeErrors(result) : result;
    });
    const completion = api.registerLspMiddleware('textDocument/completion', (result, { params }) => {
      const uri = vscode.Uri.parse(params.textDocument.uri);
      if (!isXsjsUriPath(uri.path)) return result;
      return projectSetsLib(uri.scheme === 'file' ? uri.fsPath : '') ? result : withoutDomGlobals(result);
    });
    registration = vscode.Disposable.from(mappers, middleware, completion);
  };

  const startFor = (doc: vscode.TextDocument): void => {
    if (!started && XSJS_LANGUAGE_IDS.has(doc.languageId)) void register();
  };
  vscode.workspace.textDocuments.forEach(startFor);

  return vscode.Disposable.from(
    vscode.workspace.onDidOpenTextDocument(startFor),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (!started) return;
      if (
        e.affectsConfiguration('hanasql.xsjs.languageService') ||
        e.affectsConfiguration('hanasql.xsjs.dialect') ||
        e.affectsConfiguration('js/ts.experimental.useTsgo') ||
        e.affectsConfiguration('typescript.experimental.useTsgo')
      ) {
        void register();
      }
    }),
    onDidChangeTargetPlatforms(() => {
      if (started) void register();
    }),
    // a folder comes or goes without an event for the files in it; the next completion reads the nearest file again
    watchWorkspaceFiles({
      created: clearProjectLibCache,
      changed: (uri) => {
        if (/\/(?:ts|js)config\.json$/i.test(uri.path)) clearProjectLibCache();
      },
      deleted: clearProjectLibCache,
    }),
    { dispose: () => registration?.dispose() }
  );
}
