/**
 * Build plug-in mapping of HDI design-time files `[XSA]` `[HDI]` `[CLOUD]` (docs/specs/diagnostics/hdi-config-rules.md):
 * `HANA-LINT-601` in a file whose suffix the governing `.hdiconfig` does not map, `HANA-LINT-602` and `HANA-LINT-603`
 * in the `.hdiconfig` itself.
 */
import { COPY_ONLY_PLUGIN, HDI_PLUGIN_NAMES, HDI_SUFFIX_PLUGINS, OTHER_SUFFIX_PLUGINS, type HdiPlugin } from './hdi-plugins';
import { findObjectProp, parseJsonAstWithErrors, type JsonAstNode, type JsonObjectNode } from './json-parser';
import type { IndexedHdiConfig, SchemaIndex } from './schema-index';
import { fileSuffix } from './suffix-migration';
import { availableOn, onlyPlatform, type TargetPlatforms } from './target-platforms';
import type { AnalyzerContext, AnalyzerDiagnostic, CodeFixSuggestion, TextEditSpan } from './types';

/** The name that the index announces when a `.hdiconfig` changes (workspace-index.md §4.4). */
export const HDI_CONFIG_NAME = '.hdiconfig';

/** The language that the index reads a `.hdiconfig` as: a file is one by its name (workspace-index.md §2.15). */
export const HDI_CONFIG_LANGUAGE = 'hdiconfig';

/** `true` for a path whose file name is `.hdiconfig`, in any letter case. */
export const isHdiConfigPath = (path: string): boolean => /(?:^|[\\/])\.hdiconfig$/i.test(path);

const isObject = (n: JsonAstNode | undefined): n is JsonObjectNode => n?.kind === 'object';

// ---- reading a .hdiconfig (§2.2) ------------------------------------------------------------------------------------

interface Mapping {
  readonly root: JsonObjectNode;
  readonly suffixes: JsonObjectNode;
  /** The keys of `suffixes` in lower case. */
  readonly keys: ReadonlySet<string>;
}

/** The mapping of a `.hdiconfig` text, or `undefined` when it is unknown. */
function readMapping(text: string): Mapping | undefined {
  const { ast, errors } = parseJsonAstWithErrors(text);
  if (errors.length > 0 || !isObject(ast ?? undefined)) return undefined;
  const root = ast as JsonObjectNode;
  const suffixes = findObjectProp(root, 'file_suffixes')?.value;
  if (!isObject(suffixes)) return undefined;
  return { root, suffixes, keys: new Set(suffixes.properties.map((p) => p.key.toLowerCase())) };
}

/** `true` when the `.hdiconfig` text `config` is known and maps no build plug-in to `suffix`, which needs one (§2.2, §2.3). */
export function leavesOutSuffix(config: string, suffix: string): boolean {
  const mapping = HDI_SUFFIX_PLUGINS.has(suffix) ? readMapping(config) : undefined;
  return mapping !== undefined && !mapping.keys.has(suffix) && !mapping.keys.has('*');
}

/** Every file below a `.hdiconfig` asks for its mapping. */
const mappings = new WeakMap<IndexedHdiConfig, { readonly mapping: Mapping | undefined }>();

function mappingOf(config: IndexedHdiConfig): Mapping | undefined {
  let known = mappings.get(config);
  if (!known) mappings.set(config, (known = { mapping: config.text === undefined ? undefined : readMapping(config.text) }));
  return known.mapping;
}

/** The nearest `.hdiconfig` at or above the folder of the file `key`, inside its workspace folder (§2.1). */
export function governingConfig(index: SchemaIndex, key: string): IndexedHdiConfig | undefined {
  const configs = index.hdiConfigs();
  if (configs.size === 0) return undefined;
  for (let folder = key; ; ) {
    const cut = Math.max(folder.lastIndexOf('/'), folder.lastIndexOf('\\'));
    if (cut <= 0) return undefined;
    folder = folder.slice(0, cut);
    const config = configs.get(folder);
    if (config) return config;
  }
}

/** The folders of a database module that the HDI Deployer reads. */
const MODULE_FOLDER = /^(?:src|cfg|lib)$/;

/** A design-time file in the container that its module fills (workspace-index.md §4.5). */
export interface ContainerPlace {
  /** The key of the folder of the module. */
  readonly container: string;
  /** Below `src/data/` or `src/access/`, which zero-downtime maintenance deploys into two schemas. */
  readonly part?: 'data' | 'access';
}

/** The container that the file `key` is deployed into; `undefined` without a `.hdiconfig` at or above it. */
export function containerOf(index: { hdiConfigs(): { readonly size: number; has(folder: string): boolean } }, key: string): ContainerPlace | undefined {
  const configs = index.hdiConfigs();
  if (configs.size === 0) return undefined;
  const parts = key.split(/[\\/]/);
  const folderAt = (n: number): string => key.slice(0, parts.slice(0, n).join('/').length);
  let topmost = 0;
  let module = 0;
  for (let n = parts.length - 1; n > 0; n--) {
    if (!configs.has(folderAt(n))) continue;
    topmost = n;
    if (MODULE_FOLDER.test(parts[n - 1])) module = n - 1;
  }
  const depth = module || topmost;
  if (depth === 0) return undefined;
  const below = parts.slice(depth, -1);
  const part = /^(?:src|cfg)$/.test(below[0] ?? '') && (below[1] === 'data' || below[1] === 'access') ? below[1] : undefined;
  return { container: folderAt(depth), ...(part ? { part } : {}) };
}

/** `true` when the `.hdiconfig` of the file `key` is known and maps its suffix to a build plug-in that creates objects. */
export function isDeployed(index: SchemaIndex, key: string): boolean {
  const suffix = suffixOf(key);
  const config = suffix === undefined ? undefined : governingConfig(index, key);
  const mapping = config && mappingOf(config);
  if (!mapping) return false;
  const entry = (name: string): JsonAstNode | undefined => mapping.suffixes.properties.find((p) => p.key.toLowerCase() === name)?.value;
  const value = entry(suffix!) ?? entry('*');
  const plugin = isObject(value) ? findObjectProp(value, 'plugin_name')?.value : undefined;
  return value !== undefined && !(plugin?.kind === 'string' && plugin.value === COPY_ONLY_PLUGIN);
}

// ---- the QuickFix (§3.1) --------------------------------------------------------------------------------------------

/** The version a new entry needs in a file that gives each entry its own, else `undefined`. */
function entryVersion({ root, suffixes }: Mapping): string | undefined {
  if (findObjectProp(root, 'plugin_version') || suffixes.properties.length === 0) return undefined;
  const count = new Map<string, number>();
  let best: string | undefined;
  for (const { value } of suffixes.properties) {
    const version = isObject(value) ? findObjectProp(value, 'plugin_version')?.value : undefined;
    if (version?.kind !== 'string') return undefined;
    const v = String(version.value);
    count.set(v, (count.get(v) ?? 0) + 1);
  }
  for (const [v, n] of count) if (best === undefined || n >= count.get(best)!) best = v;
  return best;
}

const indentAt = (text: string, offset: number): string => /^[ \t]*/.exec(text.slice(text.lastIndexOf('\n', offset - 1) + 1, offset))![0];

/** The edits that add `suffix` to the mapping of `text`. */
function addSuffixEdits(text: string, mapping: Mapping, suffix: string, plugin: string): TextEditSpan[] {
  const version = entryVersion(mapping);
  const entry = `"${suffix}": { "plugin_name": "${plugin}"${version === undefined ? '' : `, "plugin_version": ${JSON.stringify(version)}`} }`;
  const { suffixes } = mapping;
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const last = suffixes.properties[suffixes.properties.length - 1];
  if (!last) {
    const indent = indentAt(text, suffixes.start);
    const unit = /^[ \t]+/m.exec(text)?.[0] ?? '  ';
    // a comment between the braces stays, before the entry
    const inner = text.slice(suffixes.start + 1, suffixes.end - 1).trimEnd();
    return [{ start: suffixes.start + 1 + inner.length, end: suffixes.end - 1, newText: `${eol}${indent}${unit}${entry}${eol}${indent}` }];
  }
  if (!text.slice(suffixes.start, suffixes.end).includes('\n')) return [{ start: last.entryEnd, end: last.entryEnd, newText: `, ${entry}` }];
  const added = `${eol}${indentAt(text, last.entryStart)}${entry}`;
  // a comment that ends the line of the last entry stays with it
  const comment = /^[ \t]*(?:\/\/[^\r\n]*|\/\*[^\r\n]*?\*\/)(?=[ \t]*\r?\n)/.exec(text.slice(last.entryEnd, suffixes.end));
  if (!comment) return [{ start: last.entryEnd, end: last.entryEnd, newText: `,${added}` }];
  const after = last.entryEnd + comment[0].length;
  return [
    { start: last.entryEnd, end: last.entryEnd, newText: ',' },
    { start: after, end: after, newText: added },
  ];
}

// ---- the rules ------------------------------------------------------------------------------------------------------

/** What to say about a plug-in that no target platform has, else `undefined`. */
function unavailable({ plugin, platforms }: HdiPlugin, target: TargetPlatforms | undefined): string | undefined {
  if (availableOn(platforms, target)) return undefined;
  return platforms.includes('CLOUD') ? `${plugin} is available on SAP HANA Cloud only.` : `${plugin} is not available on SAP HANA Cloud.`;
}

const warning = (ruleId: string, message: string, start: number, end: number, fixes: readonly CodeFixSuggestion[] = []): AnalyzerDiagnostic => ({
  ruleId,
  category: 'lint',
  severity: 'warning',
  message,
  start,
  end,
  fixes,
});

const suffixOf = (filePath: string | undefined): string | undefined => fileSuffix(filePath)?.slice(1);

/** Whether a file of this path is checked against its `.hdiconfig`. */
export const hasBuildPlugin = (filePath: string | undefined): boolean => HDI_SUFFIX_PLUGINS.has(suffixOf(filePath) ?? '');

/** `HANA-LINT-601` (§3.1). */
function unmappedSuffix({ text, filePath, options }: AnalyzerContext): AnalyzerDiagnostic[] {
  const suffix = suffixOf(filePath);
  const known = suffix === undefined ? undefined : HDI_SUFFIX_PLUGINS.get(suffix);
  const index = options?.schemaIndex;
  const key = options?.schemaIndexFile;
  if (!suffix || !known || !index?.complete || key === undefined || options?.schemaIndexCovers === false) return [];
  const config = governingConfig(index, key);
  const mapping = config && mappingOf(config);
  if (!config || !mapping || mapping.keys.has(suffix) || mapping.keys.has('*')) return [];

  const line = /^[^\r\n]*/.exec(text)![0].length;
  const missing = unavailable(known, options?.targetPlatforms);
  const message = `No build plug-in for '.${suffix}': ${config.path} does not map the suffix, so the file cannot be deployed.`;
  if (missing) return [warning('HANA-LINT-601', `${message} ${missing}`, 0, line)];
  return [
    warning('HANA-LINT-601', message, 0, line, [
      {
        title: `Map "${suffix}" to ${known.plugin} in ${config.path}`,
        kind: 'quickfix',
        isPreferred: true,
        edits: addSuffixEdits(config.text!, mapping, suffix, known.plugin),
        inFile: { file: config.file, text: config.text! },
      },
    ]),
  ];
}

/** `HANA-LINT-602` and `HANA-LINT-603` (§3.2, §3.3). */
function wrongPlugins({ text, options }: AnalyzerContext): AnalyzerDiagnostic[] {
  const root = parseJsonAstWithErrors(text).ast ?? undefined;
  const suffixes = isObject(root) ? findObjectProp(root, 'file_suffixes')?.value : undefined;
  if (!isObject(suffixes)) return [];
  const out: AnalyzerDiagnostic[] = [];
  for (const { key, value } of suffixes.properties) {
    const suffix = key.toLowerCase();
    const known = HDI_SUFFIX_PLUGINS.get(suffix);
    const node = isObject(value) ? findObjectProp(value, 'plugin_name')?.value : undefined;
    if (!known || node?.kind !== 'string') continue;
    const name = String(node.value);
    const own = suffix.startsWith('hdb');
    if (name === known.plugin) {
      const missing = own ? unavailable(known, options?.targetPlatforms) : undefined;
      if (missing) out.push(warning('HANA-LINT-603', missing, node.start, node.end));
      continue;
    }
    if (name === COPY_ONLY_PLUGIN || name === OTHER_SUFFIX_PLUGINS.get(suffix)) continue;
    if (!own && (!name.startsWith('com.sap.hana.di.') || HDI_PLUGIN_NAMES.has(name))) continue;
    out.push(
      warning('HANA-LINT-602', `The build plug-in of "${key}" is ${known.plugin}, not ${name}.`, node.start, node.end, [
        {
          title: `Change to ${known.plugin}`,
          kind: 'quickfix',
          isPreferred: true,
          edits: [{ start: node.start, end: node.end, newText: JSON.stringify(known.plugin) }],
        },
      ])
    );
  }
  return out;
}

/** The rules of hdi-config-rules.md on one document. */
export function analyzeHdiConfig(ctx: AnalyzerContext): AnalyzerDiagnostic[] {
  // with the other lint rules (`hanasql.analyze.syntax`)
  if (ctx.options?.syntax === false || onlyPlatform(ctx.options?.targetPlatforms, 'xsc')) return [];
  return ctx.languageId === HDI_CONFIG_LANGUAGE ? wrongPlugins(ctx) : unmappedSuffix(ctx);
}
