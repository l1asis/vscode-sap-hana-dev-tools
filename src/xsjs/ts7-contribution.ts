/**
 * Pure parts of the TypeScript 7 integration (`docs/specs/diagnostics/xsjs-language-service.md` §5.3):
 * the content mapper contribution the extension registers, and the strict-mode filter applied to
 * `textDocument/diagnostic` results. No `vscode` import, so tests can run it.
 */
import * as fs from 'fs';
import * as path from 'path';
import { parseJsonAst, type JsonAstNode } from '../analyzer/json-parser';
import { PLUGIN_NAME, STRICT_MODE_ONLY_CODES, type XsjsPluginConfig } from '../ts-plugin/rules';
import { DOM_ONLY_GLOBALS } from './dom-globals';

/** Marketplace id of the TypeScript 7 VS Code extension. */
export const TS7_EXTENSION_ID = 'TypeScriptTeam.native-preview';
export const XSJS_EXTENSIONS = ['.xsjs', '.xsjslib'] as const;

/** The extension host process, as `mapperRuntime` needs it. */
export interface HostProcess {
  readonly execPath: string;
  /** `process.versions.electron`: set in the desktop extension host, unset in VS Code Server. */
  readonly electron: string | undefined;
  /** `process.env.ELECTRON_RUN_AS_NODE`. */
  readonly runAsNode: string | undefined;
}

/**
 * The program that runs the mapper script (§5.4 step 2). The TypeScript 7 extension starts its
 * server with the extension host's environment, and the server starts the mapper without changing
 * it. So `process.execPath` runs the script when the host is Node.js: VS Code Server, or an
 * Electron host with `ELECTRON_RUN_AS_NODE`. The desktop extension host is an Electron utility
 * process without that variable, where `node` from `PATH` must run it (`needsPathNode`).
 */
export function mapperRuntime(host: HostProcess): { readonly command: string; readonly needsPathNode: boolean } {
  return host.electron === undefined || host.runAsNode !== undefined
    ? { command: host.execPath, needsPathNode: false }
    : { command: 'node', needsPathNode: true };
}

export interface ContributionInput {
  readonly extensionPath: string;
  readonly config: XsjsPluginConfig;
  /** `mapperRuntime(…).command`. */
  readonly command: string;
}

export interface PlainContentMapperContribution {
  readonly extensions: readonly string[];
  readonly inferredProjectContribution: {
    readonly options: { readonly dialect: string; readonly declarationFile: string };
    readonly manifest: {
      readonly name: string;
      readonly version: string;
      readonly exec: readonly string[];
      /** Converted to a `file` URI by the caller. */
      readonly cwd: string;
      readonly compilerOptions: readonly string[];
    };
  };
}

/**
 * The contribution for `registerContentMappers`: `.xsjs` / `.xsjslib`, served by the mapper process
 * of the plugin package and run by `input.command` (`mapperRuntime`).
 */
export function contentMapperContribution(input: ContributionInput): PlainContentMapperContribution {
  const packageDir = path.join(input.extensionPath, 'node_modules', PLUGIN_NAME);
  const script = path.join(packageDir, 'dist', 'ts-plugin', 'content-mapper.js');
  return {
    extensions: XSJS_EXTENSIONS,
    inferredProjectContribution: {
      options: { dialect: input.config.dialect, declarationFile: path.join(input.extensionPath, 'resources', 'xsjs.d.ts') },
      manifest: {
        name: PLUGIN_NAME,
        version: '1.0.0',
        exec: [input.command, script],
        cwd: packageDir,
        compilerOptions: [],
      },
    },
  };
}

/** `true` for a document URI path of an XSJS file. */
export function isXsjsUriPath(uriPath: string): boolean {
  const lower = uriPath.toLowerCase();
  return XSJS_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

interface ReportLike {
  kind?: string;
  items?: { code?: number | string }[];
  relatedDocuments?: Record<string, ReportLike>;
}

/**
 * Drops the strict-mode-only codes (§3.1) from a `textDocument/diagnostic` report. Returns the
 * report unchanged when nothing is dropped; `unchanged` reports carry no items.
 */
export function withoutStrictModeErrors<T>(report: T): T {
  const r = report as unknown as ReportLike | null;
  if (!r || !Array.isArray(r.items)) return report;
  const items = r.items.filter((d) => !(typeof d.code === 'number' && STRICT_MODE_ONLY_CODES.has(d.code)));
  return items.length === r.items.length ? report : ({ ...r, items } as unknown as T);
}

/** `sortText` TypeScript gives globals and keywords in a completion list (members get `"11"`). */
export const GLOBALS_SORT_TEXT = '15';

interface CompletionItemLike {
  label?: unknown;
  sortText?: string;
}

/**
 * Drops the DOM-only globals (R3, §5.4 step 4) from a `textDocument/completion` result: items
 * whose label is in `DOM_ONLY_GLOBALS` and whose `sortText` marks a global. A member that happens
 * to be named `document` keeps its item. Returns the result unchanged when nothing is dropped.
 */
export function withoutDomGlobals<T>(result: T): T {
  const keep = (item: CompletionItemLike): boolean =>
    !(item.sortText === GLOBALS_SORT_TEXT && typeof item.label === 'string' && DOM_ONLY_GLOBALS.has(item.label));
  if (Array.isArray(result)) {
    const items = (result as CompletionItemLike[]).filter(keep);
    return items.length === result.length ? result : (items as unknown as T);
  }
  const list = result as unknown as { items?: CompletionItemLike[] } | null;
  if (!list || !Array.isArray(list.items)) return result;
  const items = list.items.filter(keep);
  return items.length === list.items.length ? result : ({ ...list, items } as unknown as T);
}

function property(node: JsonAstNode | null, key: string): JsonAstNode | undefined {
  return node?.kind === 'object' ? node.properties.find((p) => p.key === key)?.value : undefined;
}

/** `true` when a `tsconfig.json` / `jsconfig.json` text (JSONC) sets `compilerOptions.lib`. */
export function configSetsLib(text: string): boolean {
  return property(property(parseJsonAst(text), 'compilerOptions') ?? null, 'lib') !== undefined;
}

export type ReadConfig = (file: string) => string | undefined;

const readConfigFromDisk: ReadConfig = (file) => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
};

const configCache = new Map<string, boolean>();

/** Forgets cached folder results (a `tsconfig.json` / `jsconfig.json` changed, or a file or folder came or went). */
export function clearProjectLibCache(): void {
  configCache.clear();
}

/**
 * Whether the project of `fileName` sets `lib`, judged by the nearest `tsconfig.json` (then
 * `jsconfig.json`) above the file, the file TypeScript looks for first. Its `extends` chain is not
 * followed. A file without a path, or without a config file above it, is in an inferred project.
 */
export function projectSetsLib(fileName: string, read: ReadConfig = readConfigFromDisk, cache: Map<string, boolean> = configCache): boolean {
  if (!path.isAbsolute(fileName)) return false;
  const visited: string[] = [];
  let dir = path.dirname(path.resolve(fileName));
  let result = false;
  for (;;) {
    const cached = cache.get(dir);
    if (cached !== undefined) {
      result = cached;
      break;
    }
    visited.push(dir);
    const text = read(path.join(dir, 'tsconfig.json')) ?? read(path.join(dir, 'jsconfig.json'));
    if (text !== undefined) {
      result = configSetsLib(text);
      break;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  for (const d of visited) cache.set(d, result);
  return result;
}
