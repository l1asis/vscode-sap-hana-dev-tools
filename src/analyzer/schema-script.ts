/**
 * Splits an `.sql` script into its top-level statements and finds those that create a database object `[XSC]` `[XSA]`
 * `[HDI]` `[CLOUD]`, the changes of later statements that apply to its tables, and the names whose definition a later
 * statement may change otherwise (docs/specs/diagnostics/workspace-index.md §2.10). Pure TypeScript, no VS Code dependency.
 */
import type { Token } from '../formatter/tokenizer';
import { commentStatement, type CommentStatement } from './schema-comments';
import { normalizeNamePart, type IndexedColumn, type IndexedObjectKind } from './schema-index';
import { codeTokens, findTop, isName, readName, up, type NameRead } from './schema-tokens';
import { parseRoutineHeader } from './sql-header';
import { sqlFunctionBlocks } from './sql-statements';
import { findBodyEnd } from './sqlscript-symbols';
import { keyStatements, tableStatement, type TableChange, type TableStatement } from './table-changes';

/** A top-level `CREATE` of an object that the index holds. */
export interface ScriptDefinition {
  readonly kind: IndexedObjectKind;
  /** `<namespace>::<name>`, normalized. */
  readonly name: string;
  /** The whole statement in the text, with its `;`. */
  readonly start: number;
  readonly end: number;
  /** The schema of a name without one: that of the last `SET SCHEMA`, `PUBLIC` for a public synonym. */
  readonly schema?: string;
  /** The schema of the last `SET SCHEMA`, where a synonym finds a target without a schema. */
  readonly targetSchema?: string;
  /** `false`: a later statement drops the object, or `IF NOT EXISTS` may keep another one. */
  readonly certain: boolean;
  /** `IF NOT EXISTS`: another object of the name may stay. */
  readonly conditional?: true;
  /** Tables: the changes of later statements of the script, in their order (§2.10, changes in one script). */
  readonly changes?: readonly TableChange[];
  /** Tables and views: the later `COMMENT ON` statements, in their order (§2.17). */
  readonly comments?: readonly ScriptComment[];
}

/** A `COMMENT ON` for an object of the script. */
export interface ScriptComment extends Pick<CommentStatement, 'column' | 'text'> {
  /** How many of the `changes` of the table come before it. */
  readonly after: number;
}

/** A `CREATE` of a name that the script has created already, with nothing in between that may free the name (§4.5). */
export interface RepeatedDefinition {
  readonly name: NameRead;
  /** The start of the first `CREATE`. */
  readonly first: number;
}

/** Columns that a script adds to a table that no statement before is about (§4.5). */
export interface AddedColumns {
  /** The table as written; `schema` is the written one. */
  readonly table: NameRead;
  /** The schema of the last `SET SCHEMA`. */
  readonly current?: string;
  readonly columns: readonly IndexedColumn[];
}

export interface ScriptReading {
  readonly definitions: readonly ScriptDefinition[];
  /** The names of the objects whose columns or parameters an `ALTER` or `RENAME` changes, where `changes` does not say how. */
  readonly changed: readonly string[];
  /** The names of the tables that a statement gives a key that `changes` does not hold. */
  readonly keyed: readonly string[];
  readonly repeated: readonly RepeatedDefinition[];
  readonly added: readonly AddedColumns[];
  /** The starts of the statements that may create, change or drop objects unseen (§4.5). */
  readonly unseen: readonly number[];
  /** The `COMMENT ON` statements that give a comment to an object that the script has not created, with the schema of the last `SET SCHEMA`. */
  readonly comments: readonly CommentStatement[];
}

/** The first words of the statements that may create, change or drop objects without naming them. */
const UNSEEN = /^(?:DO|CALL|EXEC|EXECUTE|IMPORT|CONNECT|ROLLBACK)$/;

/** A text without one of these words creates and changes nothing. */
const DDL = /\b(?:CREATE|ALTER|RENAME|COMMENT\s+ON)\b/i;
/** The words between `CREATE` and the kind of the object. */
const MODIFIERS = /^(?:OR|REPLACE|GLOBAL|TEMPORARY|HISTORY|COLUMN|ROW|VIRTUAL|PROJECTION|PUBLIC)$/;
const KINDS: Readonly<Record<string, IndexedObjectKind>> = {
  TABLE: 'table',
  VIEW: 'view',
  TYPE: 'tableType',
  PROCEDURE: 'procedure',
  FUNCTION: 'function',
  LIBRARY: 'library',
  SYNONYM: 'synonym',
  SEQUENCE: 'sequence',
};

/**
 * The index after the statement that starts at `k`: after its `;`, or after the body of a routine without one. The `;` of
 * an `SQL FUNCTION` block in a query does not end it.
 */
function statementEnd(code: readonly Token[], k: number): number {
  const header = /^(?:CREATE|ALTER|DO|PROCEDURE|FUNCTION|LIBRARY)$/.test(up(code[k])) ? parseRoutineHeader(code, k, { inLibrary: false }) : null;
  if (header && header.beginIdx >= 0) {
    const end = Math.min(findBodyEnd(code, header.beginIdx) + 1, code.length);
    return code[end]?.text === ';' ? end + 1 : end;
  }
  const { byBegin } = sqlFunctionBlocks(code);
  let end = k;
  while (end < code.length && code[end].text !== ';') end = (byBegin.get(end)?.end ?? end) + 1;
  return Math.min(end + 1, code.length);
}

/** The index of the name after the kind word at `k`, behind `IF [NOT] EXISTS`. */
const nameIndex = (code: readonly Token[], k: number): number => (up(code[k + 1]) !== 'IF' ? k + 1 : up(code[k + 2]) === 'NOT' ? k + 4 : k + 3);

/** The index of the kind word of the `CREATE` or `DROP` at `k`; `-1` for an object that the index does not hold. */
function kindIndex(code: readonly Token[], k: number): number {
  let j = k + 1;
  while (MODIFIERS.test(up(code[j]))) j++;
  return Object.hasOwn(KINDS, up(code[j])) ? j : -1;
}

/** The top-level statements of a text, as token ranges `[start, end)`: a routine, trigger or `DO` block is one. */
export function scriptStatements(code: readonly Token[]): [number, number][] {
  const out: [number, number][] = [];
  for (let k = 0, end = 0; k < code.length; k = end) {
    end = statementEnd(code, k);
    out.push([k, end]);
  }
  return out;
}

/** The names of the objects other than tables that the `ALTER` at `[k, end)` gives another definition. */
function changedBy(code: readonly Token[], k: number, end: number): string[] {
  const kind = up(code[k + 1]) === 'VIRTUAL' ? k + 2 : k + 1;
  const name = readName(code, kind + 1);
  if (!name) return [];
  const action = up(code[name.next]);
  switch (up(code[kind])) {
    case 'TABLE':
      // `ALTER VIRTUAL TABLE`; `tableStatement` reads the others
      return /^(?:ADD|ALTER|DROP)$/.test(action) ? [name.full] : [];
    case 'VIEW':
      return findTop(code, name.next, end, 'AS') >= 0 ? [name.full] : [];
    case 'PROCEDURE':
    case 'FUNCTION':
    case 'LIBRARY':
      return parseRoutineHeader(code, k, { inLibrary: false })?.isManagementForm ? [] : [name.full];
    default:
      return [];
  }
}

/** What the top-level statements of a script create and change (§2.10). */
export function readScript(text: string): ScriptReading {
  const definitions: ScriptDefinition[] = [];
  const changed = new Set<string>();
  const repeated: RepeatedDefinition[] = [];
  const added: AddedColumns[] = [];
  const unseen: number[] = [];
  const comments: CommentStatement[] = [];
  if (!DDL.test(text)) return { definitions, changed: [], keyed: [], repeated, added, unseen, comments };
  const code = codeTokens(text);
  const keyed = new Set(keyStatements(code).flatMap((s) => (s.read ? [] : [s.table])));
  let schema: string | undefined;
  /** The definitions that no later statement has dropped, by name, with their schema: the written one or the current one. */
  const kept = new Map<string, { readonly at: number; readonly schema: string | undefined }[]>();
  /** The start of the first `CREATE` of a name that still has it, by name and schema (`null`: not known). */
  const taken = new Map<string, Map<string | null, number>>();
  /** The names that a statement was about. */
  const named = new Set<string>();
  /** By definition: the token range of its statement, and the changes that apply to it. */
  const ranges: [number, number][] = [];
  const changes = new Map<number, TableChange[]>();
  const commented = new Map<number, ScriptComment[]>();
  const drop = (name: string): void => {
    for (const { at } of kept.get(name) ?? []) definitions[at] = { ...definitions[at], certain: false };
    kept.delete(name);
  };
  /** Applies the statement `[k, end)` to the one table of the script that it names; `false` when there is none. */
  const apply = (statement: TableStatement, k: number): boolean => {
    const { table, change } = statement;
    const inSchema = table.schema ?? schema;
    const matches = (kept.get(table.full) ?? []).filter((e) => e.schema === inSchema);
    if (!change || matches.length !== 1 || definitions[matches[0].at].kind !== 'table') return false;
    const [{ at }] = matches;
    if (change.kind === 'renameTable') {
      if (kept.has(change.to.full)) return false;
      // a table of the name in another schema stays
      const others = kept.get(table.full)!.filter((e) => e !== matches[0]);
      if (others.length > 0) kept.set(table.full, others);
      else kept.delete(table.full);
      kept.set(change.to.full, [{ at, schema: change.to.schema ?? inSchema }]);
      if (keyed.has(table.full)) keyed.add(change.to.full);
    }
    changes.set(at, [...(changes.get(at) ?? []), change]);
    // a view created since read the columns that the table had then
    for (let i = at + 1; i < definitions.length; i++) {
      const [s, e] = ranges[i];
      if (definitions[i].kind !== 'view' || s >= k) continue;
      for (let j = s; j < e; j++) if (readName(code, j)?.full === table.full) definitions[i] = { ...definitions[i], certain: false };
    }
    return true;
  };
  const comment = ({ on, object, column, text }: CommentStatement): void => {
    const inSchema = object.schema ?? schema;
    const found = (kept.get(object.name) ?? []).filter((e) => {
      const { kind } = definitions[e.at];
      return e.schema === inSchema && (kind === 'table' ? on !== 'VIEW' : kind === 'view' && on !== 'TABLE');
    });
    for (const { at } of found) {
      const list = commented.get(at) ?? [];
      if (list.length === 0) commented.set(at, list);
      list.push({ after: changes.get(at)?.length ?? 0, column, text });
    }
    if (found.length === 0 && text !== undefined) {
      comments.push({ on, object: { ...(inSchema !== undefined ? { schema: inSchema } : {}), name: object.name }, ...(column !== undefined ? { column } : {}), text });
    }
  };
  for (let k = 0, end = 0; k < code.length; k = end) {
    end = statementEnd(code, k);
    const verb = up(code[k]);
    const setsSchema = verb === 'SET' && up(code[k + 1]) === 'SCHEMA';
    if (UNSEEN.test(verb) || (code[k].type !== 'word' && code[k].text !== ';') || (setsSchema && !isName(code[k + 2]))) {
      unseen.push(code[k].start);
      taken.clear();
    }
    if (setsSchema && isName(code[k + 2])) schema = normalizeNamePart(code[k + 2].text);
    else if (verb === 'ALTER' || verb === 'RENAME') {
      const statement = tableStatement(code, k, end);
      if (statement) {
        if (!apply(statement, k)) {
          if (statement.change?.kind === 'add' && !named.has(statement.table.full) && unseen.length === 0) {
            added.push({ table: statement.table, ...(schema !== undefined ? { current: schema } : {}), columns: statement.change.columns });
          }
          // a key added by another script or not to be applied changes no column
          if (statement.change?.kind === 'key') keyed.add(statement.table.full);
          else changed.add(statement.table.full);
          if (statement.change?.kind === 'renameTable') changed.add(statement.change.to.full);
        }
        named.add(statement.table.full);
        if (verb === 'RENAME' && up(code[k + 1]) === 'TABLE') {
          const to = statement.change?.kind === 'renameTable' ? statement.change.to.full : undefined;
          for (const name of to === undefined ? [...taken.keys()] : [statement.table.full, to]) taken.delete(name);
          if (to !== undefined) named.add(to);
        }
      } else if (verb === 'ALTER' && up(code[k + 1]) !== 'TABLE') for (const name of changedBy(code, k, end)) changed.add(name);
      else if (verb === 'RENAME' && up(code[k + 1]) === 'TABLE') {
        // a name without a readable target
        const name = readName(code, k + 2);
        if (name) changed.add(name.full);
        taken.clear();
      }
    } else if (verb === 'COMMENT') {
      const statement = commentStatement(code, k, end);
      if (statement) comment(statement);
    } else if (verb === 'DROP') {
      const at = kindIndex(code, k);
      const dropped = at >= 0 ? readName(code, nameIndex(code, at))?.full : undefined;
      if (dropped !== undefined) {
        drop(dropped);
        taken.delete(dropped);
        named.add(dropped);
      } else if (/^(?:SCHEMA|USER)$/.test(up(code[k + 1]))) {
        if (up(code[k + 1]) === 'SCHEMA') for (const name of [...kept.keys()]) drop(name);
        taken.clear();
        unseen.push(code[k].start);
      }
    } else if (verb === 'CREATE') {
      const at = kindIndex(code, k);
      const name = at >= 0 ? readName(code, nameIndex(code, at)) : null;
      // a name with `#` is a temporary table of the session
      if (!name || name.full.startsWith('#')) continue;
      const isPublic = up(code[at]) === 'SYNONYM' && up(code[at - 1]) === 'PUBLIC';
      const inSchema = isPublic ? 'PUBLIC' : schema;
      const conditional = up(code[at + 1]) === 'IF';
      const place = isPublic ? 'PUBLIC' : (name.schema ?? schema ?? null);
      const schemas = taken.get(name.full) ?? new Map<string | null, number>();
      const first = schemas.get(place);
      if (first === undefined) taken.set(name.full, schemas.set(place, code[k].start));
      else if (!conditional && up(code[k + 1]) !== 'OR') repeated.push({ name, first });
      named.add(name.full);
      kept.set(name.full, [...(kept.get(name.full) ?? []), { at: definitions.length, schema: name.schema ?? schema }]);
      ranges.push([k, end]);
      definitions.push({
        kind: KINDS[up(code[at])],
        name: name.full,
        start: code[k].start,
        end: code[end - 1].end,
        ...(inSchema !== undefined ? { schema: inSchema } : {}),
        ...(schema !== undefined ? { targetSchema: schema } : {}),
        certain: !conditional,
        ...(conditional ? { conditional } : {}),
      });
    }
  }
  return { definitions: definitions.map((d, i) => ({ ...d, ...(changes.has(i) ? { changes: changes.get(i)! } : {}), ...(commented.has(i) ? { comments: commented.get(i)! } : {}) })), changed: [...changed], keyed: [...keyed], repeated, added, unseen, comments };
}
