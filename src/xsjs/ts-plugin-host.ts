/**
 * Extension side of the TypeScript 6 server plugin (`docs/specs/diagnostics/xsjs-language-service.md` §4.3, §6.1).
 *
 * VS Code's TypeScript extension does not activate for `xsjs` / `xsjslib` documents on its own:
 * once such a document is open, this module activates it and sends the plugin its configuration
 * through the extension's public API (`getAPI(0).configurePlugin`). Settings changes are sent again.
 */
import * as vscode from 'vscode';
import { currentTargetPlatforms, onDidChangeTargetPlatforms } from '../analyzer/platform-tracker';
import { platformSet, type TargetPlatforms } from '../analyzer/target-platforms';
import { readDialectSetting } from '../ts-plugin/dialect';
import { PLUGIN_NAME, type XsjsPluginConfig } from '../ts-plugin/rules';

const TS_EXTENSION_ID = 'vscode.typescript-language-features';
const XSJS_LANGUAGE_IDS = new Set(['xsjs', 'xsjslib']);

interface TypeScriptApi {
  configurePlugin(pluginId: string, configuration: unknown): void;
}

/** Plugin configuration from `hanasql.xsjs.languageService`, the target platform set and `hanasql.xsjs.dialect`. */
export function pluginConfigFromSettings(
  languageService: unknown,
  targetPlatforms: TargetPlatforms | undefined,
  dialect?: unknown
): XsjsPluginConfig {
  return {
    enabled: languageService !== 'off',
    targetPlatforms: platformSet(targetPlatforms),
    dialect: readDialectSetting(dialect),
  };
}

function currentConfig(): XsjsPluginConfig {
  const cfg = vscode.workspace.getConfiguration('hanasql');
  return pluginConfigFromSettings(cfg.get('xsjs.languageService'), currentTargetPlatforms(), cfg.get('xsjs.dialect'));
}

async function typeScriptApi(): Promise<TypeScriptApi | undefined> {
  const ext = vscode.extensions.getExtension<{ getAPI?(version: 0): TypeScriptApi | undefined }>(TS_EXTENSION_ID);
  if (!ext) return undefined;
  try {
    const exports = ext.isActive ? ext.exports : await ext.activate();
    return exports?.getAPI?.(0);
  } catch {
    return undefined; // disabled, or replaced by the TypeScript 7 extension (spec §5)
  }
}

export function registerXsjsTypeScriptPlugin(): vscode.Disposable {
  let started = false;
  const send = async (): Promise<void> => {
    started = true;
    (await typeScriptApi())?.configurePlugin(PLUGIN_NAME, currentConfig());
  };
  const startFor = (doc: vscode.TextDocument): void => {
    if (!started && XSJS_LANGUAGE_IDS.has(doc.languageId)) void send();
  };

  vscode.workspace.textDocuments.forEach(startFor);
  return vscode.Disposable.from(
    vscode.workspace.onDidOpenTextDocument(startFor),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (!started) return;
      if (
        e.affectsConfiguration('hanasql.xsjs.languageService') ||
        e.affectsConfiguration('hanasql.xsjs.dialect')
      ) {
        void send();
      }
    }),
    onDidChangeTargetPlatforms(() => {
      if (started) void send();
    })
  );
}
