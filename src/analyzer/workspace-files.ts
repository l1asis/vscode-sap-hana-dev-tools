/**
 * File discovery of workspace analysis (docs/specs/diagnostics/workspace-analysis.md §2): the language of a path,
 * the exclusion globs, and the folder walk. Pure TypeScript, no VS Code dependency, so a command-line analyzer can
 * reuse it with its own `DirectoryReader`.
 */

// ---------------------------------------------------------------------------
// globs (§2.3)
// ---------------------------------------------------------------------------

const REGEX_SPECIAL = /[.+^$()|\\]/;

/** `true` at a segment start: the start of the glob, after `/`, or at the start of a group alternative. */
const atSegmentStart = (glob: string, i: number): boolean => i === 0 || '/{,'.includes(glob[i - 1]);
const atSegmentEnd = (glob: string, i: number): boolean => i >= glob.length || '/},'.includes(glob[i]);

function globSource(glob: string): string {
  let out = '';
  let depth = 0;
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === '*') {
      if (glob[i + 1] === '*' && atSegmentStart(glob, i) && atSegmentEnd(glob, i + 2)) {
        if (glob[i + 2] === '/') {
          out += '(?:[^/]*/)*'; // zero or more whole segments, the `/` included
          i += 2;
        } else {
          out += '.*';
          i += 1;
        }
        continue;
      }
      while (glob[i + 1] === '*') i++;
      out += '[^/]*';
    } else if (ch === '?') {
      out += '[^/]';
    } else if (ch === '[') {
      const close = glob.indexOf(']', i + 2);
      if (close < 0) {
        out += '\\[';
        continue;
      }
      let body = glob.slice(i + 1, close);
      const negated = body[0] === '!' || body[0] === '^';
      if (negated) body = body.slice(1);
      body = body.replace(/[\\\]^]/g, (c) => `\\${c}`);
      out += negated ? `[^/${body}]` : `(?![/])[${body}]`;
      i = close;
    } else if (ch === '{') {
      depth++;
      out += '(?:';
    } else if (ch === '}' && depth > 0) {
      depth--;
      out += ')';
    } else if (ch === ',' && depth > 0) {
      out += '|';
    } else {
      out += REGEX_SPECIAL.test(ch) || ch === '{' || ch === '}' || ch === ']' ? `\\${ch}` : ch;
    }
  }
  while (depth-- > 0) out += ')';
  return out;
}

/** A matcher of a glob over `/`-separated relative paths (§2.3 syntax). */
export function compileGlob(glob: string, opts: { ignoreCase?: boolean } = {}): (path: string) => boolean {
  const re = new RegExp(`^${globSource(glob)}$`, opts.ignoreCase ? 'i' : '');
  return (path) => re.test(path);
}

// ---------------------------------------------------------------------------
// exclusions (§2.3)
// ---------------------------------------------------------------------------

/** Step 3 of §2.3: the default of `hanasql.analyze.workspace.exclude`. */
export const DEFAULT_WORKSPACE_EXCLUDE: Readonly<Record<string, boolean>> = {
  '**/node_modules': true,
  '**/.git': true,
  '**/gen': true,
  '**/mta_archives': true,
};

export interface ExcludeMatcher {
  /** The folder at `path` is not read. */
  excludesFolder(path: string): boolean;
  /** The file at `path` is skipped; `siblings` are the names in its folder (for `when`). */
  excludesFile(path: string, siblings: ReadonlySet<string>): boolean;
}

interface ExcludeRule {
  readonly matches: (path: string) => boolean;
  readonly when?: string;
}

const isAbsoluteGlob = (glob: string): boolean => glob.startsWith('/') || /^[A-Za-z]:/.test(glob);

/** Whether the folder at `path` is skipped, itself or with a folder above it, which discovery does not enter. */
export function isInExcludedFolder(exclude: ExcludeMatcher, path: string): boolean {
  for (let end = path.indexOf('/'); end >= 0; end = path.indexOf('/', end + 1)) {
    if (exclude.excludesFolder(path.slice(0, end))) return true;
  }
  return exclude.excludesFolder(path);
}

/** `gen`, `gen/` and `gen/**` name the same folder. */
function normalizeExcludeGlob(glob: string): string {
  let g = glob.trim();
  for (;;) {
    if (g.endsWith('/**')) g = g.slice(0, -3);
    else if (g.endsWith('/') && g.length > 1) g = g.slice(0, -1);
    else return g;
  }
}

/**
 * Merges `files.exclude`, `search.exclude` and `hanasql.analyze.workspace.exclude` shaped objects, later keys
 * replacing earlier ones, and drops the `false` entries (§2.3).
 */
export function createExcludeMatcher(settings: readonly unknown[]): ExcludeMatcher {
  const merged = new Map<string, unknown>();
  for (const setting of settings) {
    if (setting === null || typeof setting !== 'object' || Array.isArray(setting)) continue;
    for (const [key, value] of Object.entries(setting)) merged.set(key, value);
  }
  const rules: ExcludeRule[] = [];
  for (const [key, value] of merged) {
    const glob = normalizeExcludeGlob(key);
    if (!glob || isAbsoluteGlob(glob)) continue;
    if (value === true) {
      rules.push({ matches: compileGlob(glob) });
    } else if (value !== null && typeof value === 'object' && typeof (value as { when?: unknown }).when === 'string') {
      rules.push({ matches: compileGlob(glob), when: (value as { when: string }).when });
    }
  }
  return {
    excludesFolder: (path) => rules.some((r) => r.when === undefined && r.matches(path)),
    excludesFile: (path, siblings) =>
      rules.some((r) => {
        if (!r.matches(path)) return false;
        if (r.when === undefined) return true;
        const name = path.slice(path.lastIndexOf('/') + 1);
        const dot = name.lastIndexOf('.');
        const basename = dot > 0 ? name.slice(0, dot) : name;
        return siblings.has(r.when.split('$(basename)').join(basename));
      }),
  };
}

// ---------------------------------------------------------------------------
// languages (§2.2)
// ---------------------------------------------------------------------------

/** An entry of `contributes.languages` in `package.json`. */
export interface LanguageContribution {
  readonly id: string;
  readonly extensions?: readonly string[];
  readonly filenames?: readonly string[];
}

/** The analyzer language of a relative path, or `undefined` when the file is not analyzed. */
export type LanguageIndex = (path: string) => string | undefined;

interface Association {
  readonly length: number;
  readonly matches: (s: string) => boolean;
  readonly language: string;
}

export function createLanguageIndex(
  contributions: readonly LanguageContribution[],
  opts: { readonly analyzerLanguages?: readonly string[]; readonly associations?: unknown } = {}
): LanguageIndex {
  const filenames = new Map<string, string>();
  const extensions: { readonly suffix: string; readonly language: string }[] = [];
  for (const lang of contributions) {
    for (const name of lang.filenames ?? []) {
      if (!filenames.has(name.toLowerCase())) filenames.set(name.toLowerCase(), lang.id);
    }
    for (const ext of lang.extensions ?? []) extensions.push({ suffix: ext.toLowerCase(), language: lang.id });
  }
  // longest first; the stable sort keeps the contribution order between equal lengths
  extensions.sort((a, b) => b.suffix.length - a.suffix.length);

  const onPath: Association[] = [];
  const onName: Association[] = [];
  const raw = opts.associations;
  if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [glob, language] of Object.entries(raw)) {
      if (typeof language !== 'string' || !glob) continue;
      const entry = { length: glob.length, matches: compileGlob(glob, { ignoreCase: true }), language };
      (glob.includes('/') ? onPath : onName).push(entry);
    }
  }
  const byLength = (a: Association, b: Association): number => b.length - a.length;
  onPath.sort(byLength);
  onName.sort(byLength);

  const allowed = opts.analyzerLanguages ? new Set(opts.analyzerLanguages) : undefined;

  const languageOf = (path: string): string | undefined => {
    const name = path.slice(path.lastIndexOf('/') + 1);
    const associated = onPath.find((a) => a.matches(path)) ?? onName.find((a) => a.matches(name));
    if (associated) return associated.language;
    const lower = name.toLowerCase();
    return filenames.get(lower) ?? extensions.find((e) => lower.endsWith(e.suffix))?.language;
  };

  return (path) => {
    const language = languageOf(path);
    return language !== undefined && (!allowed || allowed.has(language)) ? language : undefined;
  };
}

// ---------------------------------------------------------------------------
// walk (§2.1, §2.4)
// ---------------------------------------------------------------------------

/** A URI path with its Windows drive letter in lower case (`/C:/x` -> `/c:/x`), the form VS Code reports. */
const lowerDriveLetter = (path: string): string =>
  path.replace(/^\/([A-Za-z]):/, (_, drive: string) => `/${drive.toLowerCase()}:`);

/**
 * The path of URI path `path` relative to the folder at URI path `folder`, `/` separated (§2.1): `''` for the folder
 * itself, `undefined` outside it. A Windows drive letter matches in either case.
 */
export function relativeUriPath(folder: string, path: string): string | undefined {
  const base = lowerDriveLetter(folder).replace(/\/+$/, '');
  const target = lowerDriveLetter(path);
  if (target === base) return '';
  return target.startsWith(`${base}/`) ? target.slice(base.length + 1) : undefined;
}

/** `other` covers links to folders, which the walk does not follow, and everything that is neither file nor folder. */
export type EntryKind = 'file' | 'directory' | 'other';

/** Reads one folder, given relative to the root (`''` is the root). May throw for an unreadable folder. */
export interface DirectoryReader {
  readDirectory(path: string): Promise<ReadonlyArray<readonly [name: string, kind: EntryKind]>>;
}

export interface DiscoveredFile {
  /** Relative to the root, `/` separated. */
  readonly path: string;
  readonly languageId: string;
}

export interface DiscoverOptions {
  readonly languageOf: LanguageIndex;
  readonly exclude: ExcludeMatcher;
  /** The most files to return (§2.4). */
  readonly maxFiles: number;
  /** A folder below the root to start from; it is read even when an exclusion matches it. */
  readonly start?: string;
  readonly isCancelled?: () => boolean;
}

export interface DiscoveryResult {
  readonly files: DiscoveredFile[];
  /** A further analyzable file exists beyond `maxFiles`. */
  readonly limitReached: boolean;
  readonly cancelled: boolean;
}

const byCodePoint = (a: readonly [string, EntryKind], b: readonly [string, EntryKind]): number =>
  a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;

/** Depth-first walk in code point order (§2.1). */
export async function discoverFiles(reader: DirectoryReader, opts: DiscoverOptions): Promise<DiscoveryResult> {
  const files: DiscoveredFile[] = [];
  let limitReached = false;
  let cancelled = false;

  const walk = async (dir: string): Promise<boolean> => {
    if (opts.isCancelled?.()) {
      cancelled = true;
      return false;
    }
    let entries: ReadonlyArray<readonly [string, EntryKind]>;
    try {
      entries = [...(await reader.readDirectory(dir))].sort(byCodePoint);
    } catch {
      return true; // unreadable folder: skipped
    }
    const siblings = new Set(entries.map((e) => e[0]));
    for (const [name, kind] of entries) {
      const path = dir ? `${dir}/${name}` : name;
      if (kind === 'directory') {
        if (opts.exclude.excludesFolder(path)) continue;
        if (!(await walk(path))) return false;
      } else if (kind === 'file') {
        const languageId = opts.languageOf(path);
        if (languageId === undefined || opts.exclude.excludesFile(path, siblings)) continue;
        if (files.length >= opts.maxFiles) {
          limitReached = true;
          return false;
        }
        files.push({ path, languageId });
      }
    }
    return true;
  };

  await walk(opts.start ? opts.start.replace(/^\/+|\/+$/g, '') : '');
  return { files, limitReached, cancelled };
}

// ---------------------------------------------------------------------------
// reading (§2.4, §3)
// ---------------------------------------------------------------------------

/** Files larger than this are not analyzed (§2.4). */
export const WORKSPACE_MAX_FILE_BYTES = 5 * 1024 * 1024;

const BINARY_PROBE_BYTES = 8 * 1024;

export type SkipReason = 'larger than 5 MiB' | 'binary' | 'unreadable' | 'analyzer error';

/** The text of a file as UTF-8 without a byte order mark, or why it is not analyzed. */
export function decodeFileText(bytes: Uint8Array): { readonly text: string } | { readonly skip: SkipReason } {
  if (bytes.byteLength > WORKSPACE_MAX_FILE_BYTES) return { skip: 'larger than 5 MiB' };
  const probe = Math.min(bytes.byteLength, BINARY_PROBE_BYTES);
  for (let i = 0; i < probe; i++) if (bytes[i] === 0) return { skip: 'binary' };
  return { text: new TextDecoder('utf-8').decode(bytes) };
}
