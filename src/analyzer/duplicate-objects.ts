/**
 * Names that are taken `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: `HANA-LINT-801` for an object that another file of the same HDI
 * container or Classic package defines too, and for a `CREATE` of a name that the script has created already;
 * `HANA-LINT-802` for a column that a script adds to a table that has it.
 *
 * Spec: `docs/specs/diagnostics/workspace-index.md` §4.5. Pure TypeScript, no `vscode` import.
 */
import { CDS_LANGUAGES } from './cds-columns';
import { containerOf, hasBuildPlugin, isDeployed } from './hdi-config';
import { extractSchemaContent, INDEX_LANGUAGES, scriptObject } from './schema-extract';
import {
  folderIsPackage,
  foldersOf,
  fullNameOf,
  isRepositoryView,
  MODELED_VIEWS,
  quoteNamePart,
  SCRIPT_LANGUAGE,
  type IndexedColumn,
  type IndexedObject,
  type IndexedObjectKind,
  type SchemaIndex,
} from './schema-index';
import { readScript, type ScriptDefinition, type ScriptReading } from './schema-script';
import { applyTableChange } from './table-changes';
import type { AnalyzerContext, AnalyzerDiagnostic, AnalyzerOptions, DiagnosticSeverityLevel } from './types';

const finding = (ruleId: string, severity: DiagnosticSeverityLevel, message: string, start: number, end: number): AnalyzerDiagnostic => ({
  ruleId,
  category: 'lint',
  severity,
  message,
  start,
  end,
  fixes: [],
});

// ---- two files ------------------------------------------------------------------------------------------------------

const ARTIFACT_LANGUAGES: ReadonlySet<string> = new Set(INDEX_LANGUAGES.filter((l) => l !== SCRIPT_LANGUAGE));

const KIND_LABELS: Readonly<Record<IndexedObjectKind, string>> = {
  table: 'a table',
  view: 'a view',
  tableType: 'a table type',
  procedure: 'a procedure',
  function: 'a function',
  library: 'a library',
  synonym: 'a synonym',
  sequence: 'a sequence',
};

const kindOf = (o: IndexedObject): string => {
  const modeled = MODELED_VIEWS.get(o.language);
  return modeled ? `${/^[aeiou]/.test(modeled) ? 'an' : 'a'} ${modeled}` : KIND_LABELS[o.kind];
};

/** Where an object is created: two objects of one name and one place are one too many. */
interface Place {
  readonly key: string;
  readonly hdi: boolean;
  /** Two parts of a module are two schemas. */
  readonly part?: 'data' | 'access';
}

/** The place of `o`; `undefined` when the files do not say it, or when the file is not deployed. */
function placeOf(index: SchemaIndex, o: IndexedObject): Place | undefined {
  const module = hasBuildPlugin(o.path) ? containerOf(index, o.file) : undefined;
  if (module) {
    if (o.namespace === null || !isDeployed(index, o.file)) return undefined;
    return { key: JSON.stringify([module.container, o.namespace, o.schema]), hdi: true, ...(module.part ? { part: module.part } : {}) };
  }
  // an object of a package: the files of one package are in one folder
  if (o.root === '' || o.schema === null) return undefined;
  if (o.namespace !== null && !folderIsPackage(o.namespace, o.path)) return undefined;
  return { key: JSON.stringify([o.root, foldersOf(o.path), o.schema, isRepositoryView(o)]), hdi: false };
}

/** `HANA-LINT-801` in a design-time file. */
function definedTwice({ text, languageId }: AnalyzerContext, index: SchemaIndex, file: string): AnalyzerDiagnostic[] {
  // the file is not in the index yet: its own change announces its names
  const known = index.contentOf(file)?.objects[0];
  if (!known) return [];
  const { root, path } = known;
  return extractSchemaContent({ text, languageId, file, root, path }).objects.flatMap((o) => {
    const same = index.named(o.name).filter((other) => other.file !== file && other.language !== SCRIPT_LANGUAGE);
    const place = same.length > 0 ? placeOf(index, o) : undefined;
    if (!place) return [];
    const others = same.filter((other) => {
      const at = placeOf(index, other);
      return at?.key === place.key && !(at.part && place.part && at.part !== place.part);
    });
    const files = new Set(others.map((other) => other.file)).size;
    if (files === 0) return [];
    const more = files > 1 ? `, and in ${files - 1} more file${files > 2 ? 's' : ''}` : '';
    const message =
      `${quoteNamePart(fullNameOf(o, index.namespaceOf(o)))} is also defined in ${others[0].path}, as ${kindOf(others[0])}${more}. ` +
      `${place.hdi ? 'An HDI container' : 'A schema'} has one object of a name, whatever its kind.`;
    const [start, end] = o.nameEnd > o.nameStart ? [o.nameStart, o.nameEnd] : [0, /^[^\r\n]*/.exec(text)![0].length];
    return [finding('HANA-LINT-801', 'error', message, start, end)];
  });
}

/** The names of the objects that a design-time file defines, as the index announces them (§4.4). */
export function definedNames(text: string, languageId: string, filePath = ''): string[] {
  if (!ARTIFACT_LANGUAGES.has(languageId)) return [];
  return extractSchemaContent({ text, languageId, file: '', path: filePath.replace(/\\/g, '/') }).objects.map((o) => o.name);
}

// ---- scripts --------------------------------------------------------------------------------------------------------

const lineOf = (text: string, offset: number): number => text.slice(0, offset).split('\n').length;

const hasColumn = (table: string, column: IndexedColumn, where: string): AnalyzerDiagnostic =>
  finding('HANA-LINT-802', 'warning', `${table} has the column ${quoteNamePart(column.name)} already (${where}), so this statement fails.`, column.nameStart!, column.nameEnd!);

/** The columns that later statements add to the table of `d` although it has them. */
function addedTwice(text: string, d: ScriptDefinition, unseen: readonly number[]): AnalyzerDiagnostic[] {
  let table = d.kind === 'table' && d.changes && !d.conditional ? scriptObject(text, d, { file: '', root: '', path: '', language: SCRIPT_LANGUAGE }) : undefined;
  const hiddenFrom = unseen.find((at) => at > d.start) ?? Infinity;
  const out: AnalyzerDiagnostic[] = [];
  for (const change of d.changes ?? []) {
    if (!table) break;
    if (change.kind === 'add') {
      const { columns = [] } = table;
      const name = quoteNamePart(fullNameOf(table));
      const taken = change.columns.flatMap((c) => {
        const first = columns.find((x) => x.name === c.name);
        return first ? [{ c, first }] : [];
      });
      if (change.columns[0].nameStart! > hiddenFrom) break;
      out.push(...taken.map(({ c, first }) => hasColumn(name, c, `line ${lineOf(text, first.nameStart ?? d.start)}`)));
      // the statement fails, so the table stays as it is
      if (taken.length > 0) continue;
    }
    table = applyTableChange(table, change) ?? undefined;
  }
  return out;
}

/** The columns that the script adds to tables of artifacts although they have them. */
function addedToArtifacts({ added }: ScriptReading, index: SchemaIndex): AnalyzerDiagnostic[] {
  return added.flatMap(({ table, current, columns }) => {
    const found = index.lookup({ name: table.full, ...(table.schema !== undefined ? { schema: table.schema } : {}) });
    const certain = (o: IndexedObject): boolean =>
      o.kind === 'table' && o.language !== SCRIPT_LANGUAGE && o.language !== 'hdbvirtualtable' && (table.schema !== undefined || current === undefined || o.schema === null || o.schema === current);
    if (found.length === 0 || !found.every(certain)) return [];
    const has = (o: IndexedObject, name: string): boolean => o.columns?.some((c) => c.name === name && !(CDS_LANGUAGES.has(o.language) && c.sqlType === undefined)) ?? false;
    return columns.filter((c) => found.every((o) => has(o, c.name))).map((c) => hasColumn(quoteNamePart(table.full), c, found[0].path));
  });
}

function analyzeScript(text: string, index: SchemaIndex | undefined): AnalyzerDiagnostic[] {
  const script = readScript(text);
  const repeated = script.repeated.map(({ name, first }) =>
    finding(
      'HANA-LINT-801',
      'warning',
      `${quoteNamePart(name.full)} is created in line ${lineOf(text, first)} of this script already, so this statement fails when the script runs as a whole.`,
      name.start,
      name.end
    )
  );
  return [...repeated, ...script.definitions.flatMap((d) => addedTwice(text, d, script.unseen)), ...(index ? addedToArtifacts(script, index) : [])];
}

/** `HANA-LINT-801` and `HANA-LINT-802` of one document. */
export function analyzeDuplicateObjects(ctx: AnalyzerContext): AnalyzerDiagnostic[] {
  const { syntax, schemaIndex: index, schemaIndexFile: file, schemaIndexCovers: covers }: Partial<AnalyzerOptions> = ctx.options ?? {};
  if (syntax === false) return [];
  if (ctx.languageId === SCRIPT_LANGUAGE || ctx.languageId === 'sql') return analyzeScript(ctx.text, index);
  if (!index || file === undefined || covers === false || !ARTIFACT_LANGUAGES.has(ctx.languageId)) return [];
  return definedTwice(ctx, index, file);
}
