/**
 * TypeScript 6 server plugin for `.xsjs` / `.xsjslib` (`docs/specs/diagnostics/xsjs-language-service.md` §4).
 *
 * VS Code opens documents of the plugin's languages (`contributes.typescriptServerPlugins[].languages`)
 * in tsserver. This plugin makes tsserver treat them as JavaScript (R1), gives every file its own
 * scope (R2), removes the DOM globals (R3), and adds `xsjs.d.ts` or, for the `async-xsjs`
 * dialect, `async-xsjs.d.ts` to the project (R4, §7.2).
 *
 * It runs inside tsserver: it may import only Node.js built-ins and `../xsjs/js-view`, and it uses
 * the `typescript` module tsserver passes in. `scripts/build-ts-plugin.js` copies the compiled
 * files into `ts-plugin/dist/`.
 */
import * as fs from 'fs';
import * as path from 'path';
import type * as TS from 'typescript-6';
import { isXsjsFileName, toJavaScriptView } from '../xsjs/js-view';
import { resolveDialect } from './dialect';
import {
  DEFAULT_CONFIG,
  STRICT_MODE_ONLY_CODES,
  dropsStrictModeErrors,
  libFor,
  readConfig,
  type XsjsPluginConfig,
} from './rules';

type Ts = typeof TS;
type Server = typeof TS.server;

/**
 * The extension's `resources/xsjs.d.ts`, found from the plugin's own folder: four levels up in the
 * VSIX (`node_modules/<plugin>/dist/ts-plugin/`), three in the repository (`ts-plugin/dist/ts-plugin/`,
 * which Node.js reaches through the `file:` link), or `out/src/ts-plugin/`.
 */
function findDeclarationFile(): string | undefined {
  let dir = __dirname;
  for (let i = 0; i < 6; i++) {
    const candidate = path.join(dir, 'resources', 'xsjs.d.ts');
    if (fs.existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return undefined;
}

const XSJS_EXTENSIONS = ['.xsjs', '.xsjslib'];

function init(modules: { typescript: Ts }): TS.server.PluginModule {
  const ts = modules.typescript;
  const server: Server = ts.server;
  let config: XsjsPluginConfig = DEFAULT_CONFIG;
  const projects = new Set<TS.server.Project>();
  const found = findDeclarationFile();
  const declarationFile = found ? server.toNormalizedPath(found) : undefined;
  // §7.2: the variant with Promise results, next to it (absent in older builds)
  const asyncFound = found && path.join(path.dirname(found), 'async-xsjs.d.ts');
  const asyncDeclarationFile = asyncFound && fs.existsSync(asyncFound) ? server.toNormalizedPath(asyncFound) : declarationFile;
  const reloadedServices = new WeakSet<TS.server.ProjectService>();

  /** False for a closed project: tsserver still asks for its settings, but it has no root files any more (§4.2). */
  const hasXsjsRoot = (project: TS.server.Project): boolean =>
    !project.isClosed() && project.getRootFiles().some(isXsjsFileName);
  /** R3, §7.2 per project: `async-xsjs` when any XSJS root file is an async-xsjs module. */
  const isAsyncProject = (project: TS.server.Project): boolean =>
    project.getRootFiles().some((f) => isXsjsFileName(f) && resolveDialect(f, config.dialect) === 'async-xsjs');
  /** The one declaration file of a project with an XSJS root file (R4). */
  const declarationsFor = (project: TS.server.Project): TS.server.NormalizedPath | undefined =>
    !hasXsjsRoot(project) ? undefined : isAsyncProject(project) ? asyncDeclarationFile : declarationFile;

  /** Spec §4.3 step 2: `.xsjs` / `.xsjslib` count for `jsconfig.json` / `tsconfig.json` `include`. */
  function ensureExtraFileExtensions(project: TS.server.Project): void {
    const service = project.projectService;
    const hostConfiguration = (service as unknown as { hostConfiguration: { extraFileExtensions?: TS.FileExtensionInfo[] } })
      .hostConfiguration;
    const current = hostConfiguration.extraFileExtensions ?? [];
    const missing = XSJS_EXTENSIONS.filter((ext) => !current.some((e) => e.extension === ext));
    if (missing.length === 0) return;
    hostConfiguration.extraFileExtensions = [
      ...current,
      ...missing.map((extension) => ({ extension, isMixedContent: false, scriptKind: ts.ScriptKind.JS })),
    ];
    // A configured project read its file list before the extensions existed: read it again once.
    if (project.projectKind === server.ProjectKind.Configured && !reloadedServices.has(service)) {
      reloadedServices.add(service);
      setTimeout(() => service.reloadProjects(), 0);
    }
  }

  function decorateHost(project: TS.server.Project, host: TS.LanguageServiceHost): void {
    // R4: tsserver attaches external files to the project but leaves them out of the program,
    // so the declaration file is also added to the program's root files.
    const getScriptFileNames = host.getScriptFileNames.bind(host);
    host.getScriptFileNames = () => {
      const names = getScriptFileNames();
      const declarations = declarationsFor(project);
      if (!declarations || names.includes(declarations)) return names;
      return [...names, declarations];
    };

    // R1: JavaScript, whatever VS Code sent as script kind.
    const getScriptKind = host.getScriptKind?.bind(host);
    host.getScriptKind = (fileName) =>
      isXsjsFileName(fileName) ? ts.ScriptKind.JS : getScriptKind ? getScriptKind(fileName) : ts.ScriptKind.Unknown;

    // §2: the JavaScript view (identical to the source until a dialect adds a transform).
    const getScriptSnapshot = host.getScriptSnapshot.bind(host);
    host.getScriptSnapshot = (fileName) => {
      const snapshot = getScriptSnapshot(fileName);
      if (!snapshot || !isXsjsFileName(fileName)) return snapshot;
      const view = toJavaScriptView(snapshot.getText(0, snapshot.getLength()), resolveDialect(fileName, config.dialect));
      return view.edits.length === 0 ? snapshot : ts.ScriptSnapshot.fromString(view.text);
    };

    // R2, R3: only for projects with an XSJS file, and only where the project sets nothing itself.
    const getCompilationSettings = host.getCompilationSettings.bind(host);
    let cache: { base: TS.CompilerOptions; async: boolean; result: TS.CompilerOptions } | undefined;
    host.getCompilationSettings = () => {
      const base = getCompilationSettings();
      if (!hasXsjsRoot(project)) return base;
      const async = isAsyncProject(project);
      if (cache && cache.base === base && cache.async === async) return cache.result;
      const result: TS.CompilerOptions = { ...base };
      if (result.moduleDetection === undefined) result.moduleDetection = ts.ModuleDetectionKind.Force;
      if (result.lib === undefined) result.lib = libFor(async ? 'async-xsjs' : 'xsjs');
      if (result.allowJs === undefined) result.allowJs = true;
      cache = { base, async, result };
      return result;
    };
  }

  function decorateService(project: TS.server.Project, inner: TS.LanguageService): TS.LanguageService {
    const proxy = Object.create(null) as TS.LanguageService;
    for (const key of Object.keys(inner) as Array<keyof TS.LanguageService>) {
      const member = inner[key];
      (proxy as unknown as Record<string, unknown>)[key] =
        typeof member === 'function' ? (member as (...a: unknown[]) => unknown).bind(inner) : member;
    }

    const off = (fileName: string): boolean => !config.enabled && isXsjsFileName(fileName);
    const sourceText = (fileName: string): string => {
      const snapshot = project.getScriptSnapshot(fileName);
      return snapshot ? snapshot.getText(0, snapshot.getLength()) : '';
    };
    const filterDiagnostics = <D extends TS.Diagnostic>(fileName: string, diagnostics: D[]): D[] => {
      if (!isXsjsFileName(fileName)) return diagnostics;
      if (!dropsStrictModeErrors(config, sourceText(fileName), resolveDialect(fileName, config.dialect))) return diagnostics;
      return diagnostics.filter((d) => !STRICT_MODE_ONLY_CODES.has(d.code));
    };

    proxy.getSyntacticDiagnostics = (f) => (off(f) ? [] : filterDiagnostics(f, inner.getSyntacticDiagnostics(f)));
    proxy.getSemanticDiagnostics = (f) => (off(f) ? [] : filterDiagnostics(f, inner.getSemanticDiagnostics(f)));
    proxy.getSuggestionDiagnostics = (f) => (off(f) ? [] : inner.getSuggestionDiagnostics(f));

    // `hanasql.xsjs.languageService: off`: no results for XSJS files (spec §6.1).
    const none = <K extends keyof TS.LanguageService>(key: K, empty: unknown): void => {
      const original = inner[key] as unknown as (fileName: string, ...rest: unknown[]) => unknown;
      (proxy as unknown as Record<string, unknown>)[key] = (fileName: string, ...rest: unknown[]) =>
        off(fileName) ? empty : original.call(inner, fileName, ...rest);
    };
    none('getCompletionsAtPosition', {
      isGlobalCompletion: false, isMemberCompletion: false, isNewIdentifierLocation: false, entries: [],
    } satisfies TS.CompletionInfo);
    for (const key of [
      'getCompletionEntryDetails', 'getQuickInfoAtPosition', 'getSignatureHelpItems',
      'getDefinitionAtPosition', 'getDefinitionAndBoundSpan', 'getTypeDefinitionAtPosition',
      'getImplementationAtPosition', 'getReferencesAtPosition', 'findReferences', 'findRenameLocations',
      'getDocumentHighlights',
    ] as const) {
      none(key, undefined);
    }
    for (const key of ['getCodeFixesAtPosition', 'getApplicableRefactors', 'provideInlayHints'] as const) none(key, []);
    none('getRenameInfo', { canRename: false, localizedErrorMessage: 'The XSJS language service is off.' });
    return proxy;
  }

  return {
    create(info) {
      projects.add(info.project);
      ensureExtraFileExtensions(info.project);
      decorateHost(info.project, info.languageServiceHost);
      return decorateService(info.project, info.languageService);
    },
    // R4: the `$` / XSUnit declarations, without a setup command.
    getExternalFiles(project) {
      const declarations = declarationsFor(project);
      return declarations ? [declarations] : [];
    },
    onConfigurationChanged(next: unknown) {
      config = readConfig(next);
      for (const project of projects) {
        if (project.isClosed()) {
          projects.delete(project);
          continue;
        }
        (project as unknown as { markAsDirty(): void }).markAsDirty();
        project.refreshDiagnostics();
      }
    },
  };
}

export = init;
