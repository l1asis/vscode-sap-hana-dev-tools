/** Which data an activation or a deployment takes away without a warning of SAP HANA (`docs/specs/connectivity/git-changes.md` §4.3). */
import { extractSchemaObjects } from '../analyzer/schema-extract';
import type { IndexedObject } from '../analyzer/schema-index';

/** A file of a request. */
export interface ChangedContent {
  /** The path in the container, or the one in the repository with its packages as folders. */
  readonly path: string;
  readonly languageId: string;
  /** The version in the database; missing without one. */
  readonly before?: Uint8Array;
  /** The new version; missing for a file that is removed. */
  readonly after?: Uint8Array;
}

export interface LostData {
  readonly tables: readonly string[];
  /** As `<table>.<column>`. */
  readonly columns: readonly string[];
}

/** The languages whose files define tables with data. A virtual table has none of its own. */
const TABLES: ReadonlySet<string> = new Set(['hdbtable', 'hdbmigrationtable', 'hdbdropcreatetable', 'hdbcds', 'hdbdd']);
/** The languages with exactly one table in a file. */
const ONE_TABLE: ReadonlySet<string> = new Set(['hdbtable', 'hdbmigrationtable', 'hdbdropcreatetable']);

export const hasTables = (languageId: string | undefined): languageId is string => languageId !== undefined && TABLES.has(languageId);

interface Table {
  readonly name: string;
  readonly languageId: string;
  /** Missing when the file does not list all of them. */
  readonly columns?: readonly string[];
}

const nameOf = ({ namespace, name }: IndexedObject, path: string): string => {
  // a classic file does not write its package
  const place = namespace ?? path.split('/').slice(0, -1).join('.');
  return place ? `${place}::${name}` : name;
};

function tablesOf({ path, languageId }: ChangedContent, content: Uint8Array | undefined): Table[] {
  if (!content || !hasTables(languageId)) return [];
  const found = extractSchemaObjects({ text: new TextDecoder().decode(content), languageId, file: path, path }).filter(({ kind }) => kind === 'table');
  return found.map((table) => ({
    name: nameOf(table, path),
    languageId,
    ...(table.columns && table.columnsComplete !== false ? { columns: table.columns.map(({ name }) => name) } : {}),
  }));
}

/** What is lost when all files of a request get their new versions at once. */
export function lostData(files: readonly ChangedContent[]): LostData {
  const after = new Map(files.flatMap((file) => tablesOf(file, file.after)).map((table) => [table.name, table]));
  const tables = new Set<string>();
  const columns = new Set<string>();
  for (const file of files) {
    const before = tablesOf(file, file.before);
    // the file has a table that cannot be read
    if (!before.length && file.before && !file.after && ONE_TABLE.has(file.languageId)) tables.add(file.path);
    for (const { name, columns: had } of before) {
      const now = after.get(name);
      if (!now || now.languageId === 'hdbdropcreatetable') tables.add(name);
      else if (had && now.columns) for (const column of had) if (!now.columns.includes(column)) columns.add(`${name}.${column}`);
    }
  }
  return { tables: [...tables].sort(), columns: [...columns].sort() };
}
