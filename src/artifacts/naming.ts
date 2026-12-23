/**
 * Names, folders and platforms of a new artifact (docs/specs/artifacts/artifact-templates.md §2 – §4), and the
 * skeletons with their names filled in. Pure TypeScript, no VS Code dependency.
 */
import { findObjectProp, parseJsonAstWithErrors } from '../analyzer/json-parser';
import { INVALID_FILE_NAME } from '../analyzer/object-name';
import { detectPlatforms, PLATFORM_MARKERS, type PlatformId, type TargetPlatforms } from '../analyzer/target-platforms';
import { escapeSnippet } from '../sql/statement-generator';
import {
  ARTIFACT_CATEGORIES,
  ARTIFACT_TEMPLATES,
  type ArtifactCategory,
  type ArtifactFile,
  type ArtifactTemplate,
  type TemplateNames,
} from './templates';

// ---- the folder (§3.2, §4) ----------------------------------------------------------------------------------------

/** The text of the file `name` in the folder that `folders` leads to from the top folder; `undefined` without one. */
export type FolderReader = (folders: readonly string[], name: string) => Promise<string | undefined>;

/** A file that governs the target folder: its text, and its folder from the top folder. */
export interface GoverningFile {
  readonly folders: readonly string[];
  readonly text: string;
}

export interface FolderContext {
  /** From the top folder, which is the workspace folder, to the target folder. */
  readonly folders: readonly string[];
  /** The platforms of the nearest folder with a marker file; `[]` without one. */
  readonly platforms: readonly PlatformId[];
  readonly hdiNamespace?: GoverningFile;
  readonly hdiConfig?: GoverningFile;
}

/** Reads what the target folder and the folders above it say about a new file. */
export async function readFolderContext(folders: readonly string[], read: FolderReader): Promise<FolderContext> {
  let platforms: readonly PlatformId[] = [];
  let hdiNamespace: GoverningFile | undefined;
  let hdiConfig: GoverningFile | undefined;
  for (let depth = folders.length; depth >= 0; depth--) {
    const here = folders.slice(0, depth);
    const governing = async (name: string): Promise<GoverningFile | undefined> => {
      const text = await read(here, name);
      return text === undefined ? undefined : { folders: here, text };
    };
    hdiNamespace ??= await governing('.hdinamespace');
    hdiConfig ??= await governing('.hdiconfig');
    if (platforms.length === 0) {
      const found: string[] = [];
      for (const name of PLATFORM_MARKERS.keys()) if ((await read(here, name)) !== undefined) found.push(name);
      platforms = detectPlatforms(found);
    }
  }
  return { folders, platforms, ...(hdiNamespace ? { hdiNamespace } : {}), ...(hdiConfig ? { hdiConfig } : {}) };
}

/** The namespace of the target folder (§3.2): `''` without a `.hdinamespace`, `undefined` when it cannot be read. */
export function hdiNamespaceOf({ folders, hdiNamespace }: FolderContext): string | undefined {
  if (!hdiNamespace) return '';
  const { ast, errors } = parseJsonAstWithErrors(hdiNamespace.text);
  if (errors.length > 0 || ast?.kind !== 'object') return undefined;
  const name = findObjectProp(ast, 'name')?.value;
  if (name?.kind !== 'string') return undefined;
  const subfolder = findObjectProp(ast, 'subfolder')?.value;
  const below = subfolder?.kind === 'string' && subfolder.value === 'append' ? folders.slice(hdiNamespace.folders.length) : [];
  return [String(name.value), ...below].filter(Boolean).join('.');
}

// ---- the picker (§2) ----------------------------------------------------------------------------------------------

export interface TemplateGroup {
  readonly category: ArtifactCategory;
  /** `false`: skeletons of the other target platforms, after those of the folder's platform. */
  readonly ofFolder: boolean;
  readonly templates: readonly ArtifactTemplate[];
}

/** The skeletons for the target platform set, grouped by category, those for the platform of the folder first (§2). */
export function templateGroups(target: TargetPlatforms, folder: readonly PlatformId[]): TemplateGroup[] {
  const offered = ARTIFACT_TEMPLATES.filter((t) => t.platforms.some((p) => target.includes(p)));
  const own = folder.filter((p) => target.includes(p));
  const isOwn = (t: ArtifactTemplate): boolean => own.length === 0 || t.platforms.some((p) => own.includes(p));
  return [true, false].flatMap((ofFolder) =>
    ARTIFACT_CATEGORIES.map((category) => ({
      category,
      ofFolder,
      templates: offered.filter((t) => t.category === category && isOwn(t) === ofFolder),
    })).filter((g) => g.templates.length > 0)
  );
}

// ---- names (§3) ---------------------------------------------------------------------------------------------------

export const isClassic = (t: ArtifactTemplate): boolean => t.platforms.includes('xsc');

/** The characters of a file or folder of an HDI container. */
const HDI_FILE_NAME = /^[A-Za-z0-9!#%&'()+,\-.;=@[\]^_`{}~]+$/;
const CDS_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const CLASSIC_ROLE_NAME = /^[A-Za-z_][A-Za-z0-9_-]*$/;

/** The most characters of a name in the catalog, its namespace included. */
export const MAX_OBJECT_NAME = 127;

/** The name in what the user typed: without spaces around it and without the suffix of the file. */
export function objectNameOf(template: ArtifactTemplate, typed: string): string {
  const name = typed.trim();
  const suffix = [template.file, template.companion].map((f) => f && `.${f.suffix}`).find((s) => s && name.toLowerCase().endsWith(s));
  return suffix ? name.slice(0, -suffix.length) : name;
}

/** Why `name` cannot name a new artifact, or `undefined` (§3.1). `namespace` is `undefined` when it is not known. */
export function nameProblem(template: ArtifactTemplate, name: string, namespace: string | undefined): string | undefined {
  if (!name) return 'Type a name.';
  if (name.includes('::')) return 'Type the name without its namespace.';
  if (INVALID_FILE_NAME.test(name)) return 'A file name cannot have this character or end in a space or a period.';
  if (!isClassic(template) && !HDI_FILE_NAME.test(name)) {
    return "HDI allows letters without accents, digits and ! # % & ' ( ) + , - . ; = @ [ ] ^ _ ` { } ~ in a file name.";
  }
  if (template.naming === 'cds' && !CDS_NAME.test(name)) return 'A CDS name has letters without accents, digits and _, and does not start with a digit.';
  if (template.id === 'xsc-role' && !CLASSIC_ROLE_NAME.test(name)) return 'A role name has letters without accents, digits, _ and -, and starts with a letter or _.';
  const full = namespace ? `${namespace}::${name}` : name;
  if (template.naming !== 'file' && full.length > MAX_OBJECT_NAME) return `"${full}" is longer than ${MAX_OBJECT_NAME} characters.`;
  return undefined;
}

/** The name of a file of the skeleton: `<name>.<suffix>`, or `.<suffix>` for a file with a fixed name. */
export const artifactFileName = (template: ArtifactTemplate, file: ArtifactFile, name: string): string =>
  template.naming === 'fixed' ? `.${file.suffix}` : `${name}.${file.suffix}`;

// ---- skeletons with names (§3.3, §5) ------------------------------------------------------------------------------

/** `acme.app` as a CDS file writes it: a part that is no CDS name in quotes. */
const cdsPath = (namespace: string): string =>
  namespace
    .split('.')
    .filter(Boolean)
    .map((part) => (CDS_NAME.test(part) ? part : `"${part.replace(/"/g, '""')}"`))
    .join('.');

/** What tab stop 1 says for an XS Classic package that is not known. */
const UNKNOWN_PACKAGE = '${1:my.pkg}';

/** The names of a skeleton. `namespace` and `object` are snippet source already. */
const templateNames = (namespace: string, cdsNamespace: string, object: string): TemplateNames => {
  const prefix = namespace ? `${namespace}::` : '';
  return {
    object,
    full: `${prefix}${object}`,
    cdsNamespace,
    repositoryFile: (name) => `${namespace}:${name}`,
    other: (stop, name) => `${prefix}\${${stop}:${name}}`,
  };
};

/**
 * The snippet of a new `file` of `template` for the object `name` in `namespace`. An XS Classic object needs a package:
 * without one (`''`), the package is the first tab stop.
 */
export function artifactSnippet(template: ArtifactTemplate, file: ArtifactFile, name: string, namespace: string): string {
  const literal = (text: string): string => escapeSnippet(file.json ? JSON.stringify(text).slice(1, -1) : text.replace(/"/g, '""'));
  const unknown = isClassic(template) && !namespace;
  const names = unknown
    ? templateNames(UNKNOWN_PACKAGE, UNKNOWN_PACKAGE, literal(name))
    : templateNames(literal(namespace), escapeSnippet(cdsPath(namespace)), literal(name));
  return `${file.body(names).join('\n')}\n`;
}

const TAB_STOP = /\\([$}\\])|\$\{\d+:((?:\\.|[^\\}])*)\}|\$\{\d+\|((?:\\.|[^\\,|])*)(?:\\.|[^\\|])*\|\}/g;

/** The text that `snippet` inserts when every tab stop keeps its default. */
export function snippetText(snippet: string): string {
  return snippet.replace(TAB_STOP, (_m, escaped: string | undefined, value: string | undefined, choice: string | undefined) =>
    escaped ?? (value ?? choice ?? '').replace(/\\(.)/g, '$1')
  );
}

interface StaticSnippet {
  readonly scope: string;
  readonly prefix: string;
  readonly description: string;
  readonly body: readonly string[];
}

/** The content of `snippets/artifacts.code-snippets` (§5). */
export function staticSnippets(): Record<string, StaticSnippet> {
  const out: Record<string, StaticSnippet> = {};
  for (const t of ARTIFACT_TEMPLATES) {
    const s = t.snippet;
    if (!s) continue;
    const namespace = isClassic(t) ? UNKNOWN_PACKAGE : '';
    out[s.title] = {
      scope: (s.scope ?? [t.file.suffix]).join(','),
      prefix: s.prefix,
      description: s.description,
      body: (s.body ?? t.file.body)(templateNames(namespace, namespace, `\${2:${s.name}}`)),
    };
  }
  return out;
}
