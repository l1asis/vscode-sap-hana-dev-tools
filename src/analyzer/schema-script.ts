/**
 * Splits an `.sql` script into its top-level statements and finds those that create a database object `[XSC]` `[XSA]`
 * `[HDI]` `[CLOUD]`, and the names whose definition a later statement may change
 * (docs/specs/diagnostics/workspace-index.md §2.10). Pure TypeScript, no VS Code dependency.
 */
import type { Token } from '../formatter/tokenizer';
import { normalizeNamePart, type IndexedObjectKind } from './schema-index';
import { codeTokens, findTop, isName, readName, up } from './schema-tokens';
import { parseRoutineHeader } from './sql-header';
import { findBodyEnd } from './sqlscript-symbols';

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
}

export interface ScriptReading {
  readonly definitions: readonly ScriptDefinition[];
  /** The names of the objects whose columns or parameters an `ALTER` or `RENAME` changes. */
  readonly changed: readonly string[];
}

/** A text without one of these words creates and changes nothing. */
const DDL = /\b(?:CREATE|ALTER|RENAME)\b/i;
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
/** The parts of a table that `ADD` takes without a change of its columns. */
const CONSTRAINT = /^(?:CONSTRAINT|PRIMARY|UNIQUE|FOREIGN)$/;

/** The index after the statement that starts at `k`: after its `;`, or after the body of a routine without one. */
function statementEnd(code: readonly Token[], k: number): number {
  const header = /^(?:CREATE|ALTER|DO)$/.test(up(code[k])) ? parseRoutineHeader(code, k, { inLibrary: false }) : null;
  if (header && header.beginIdx >= 0) {
    const end = Math.min(findBodyEnd(code, header.beginIdx) + 1, code.length);
    return code[end]?.text === ';' ? end + 1 : end;
  }
  let end = k;
  while (end < code.length && code[end].text !== ';') end++;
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

/** The names that the `ALTER` or `RENAME` at `[k, end)` gives another definition. */
function changedBy(code: readonly Token[], k: number, end: number): string[] {
  const nameAt = (i: number): string[] => {
    const name = readName(code, i);
    return name ? [name.full] : [];
  };
  if (up(code[k]) === 'RENAME') {
    // `RENAME COLUMN [<schema>.]<table>.<column> TO <name>`
    if (up(code[k + 1]) === 'COLUMN') {
      const to = findTop(code, k, end, 'TO');
      const table = code[to - 3];
      return to >= k + 5 && isName(table) ? [normalizeNamePart(table.text)] : [];
    }
    const name = readName(code, k + 2);
    return name ? [name.full, ...(up(code[name.next]) === 'TO' ? nameAt(name.next + 1) : [])] : [];
  }
  const kind = up(code[k + 1]) === 'VIRTUAL' ? k + 2 : k + 1;
  const name = readName(code, kind + 1);
  if (!name) return [];
  const action = up(code[name.next]);
  switch (up(code[kind])) {
    case 'TABLE':
      return /^(?:ADD|ALTER|DROP)$/.test(action) && !(action === 'ADD' && CONSTRAINT.test(up(code[name.next + 1]))) ? [name.full] : [];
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
  if (!DDL.test(text)) return { definitions, changed: [] };
  const code = codeTokens(text);
  let schema: string | undefined;
  /** The definitions that no later statement has dropped, by name. */
  const kept = new Map<string, number[]>();
  const drop = (name: string): void => {
    for (const i of kept.get(name) ?? []) definitions[i] = { ...definitions[i], certain: false };
    kept.delete(name);
  };
  for (let k = 0, end = 0; k < code.length; k = end) {
    end = statementEnd(code, k);
    const verb = up(code[k]);
    if (verb === 'SET' && up(code[k + 1]) === 'SCHEMA' && isName(code[k + 2])) schema = normalizeNamePart(code[k + 2].text);
    else if (verb === 'ALTER' || verb === 'RENAME') for (const name of changedBy(code, k, end)) changed.add(name);
    else if (verb === 'DROP') {
      const at = kindIndex(code, k);
      const dropped = at >= 0 ? readName(code, nameIndex(code, at))?.full : undefined;
      if (dropped !== undefined) drop(dropped);
      else if (up(code[k + 1]) === 'SCHEMA') for (const name of [...kept.keys()]) drop(name);
    } else if (verb === 'CREATE') {
      const at = kindIndex(code, k);
      const name = at >= 0 ? readName(code, nameIndex(code, at)) : null;
      // a name with `#` is a temporary table of the session
      if (!name || name.full.startsWith('#')) continue;
      const isPublic = up(code[at]) === 'SYNONYM' && up(code[at - 1]) === 'PUBLIC';
      const inSchema = isPublic ? 'PUBLIC' : schema;
      kept.set(name.full, [...(kept.get(name.full) ?? []), definitions.length]);
      definitions.push({
        kind: KINDS[up(code[at])],
        name: name.full,
        start: code[k].start,
        end: code[end - 1].end,
        ...(inSchema !== undefined ? { schema: inSchema } : {}),
        ...(schema !== undefined ? { targetSchema: schema } : {}),
        certain: up(code[at + 1]) !== 'IF',
      });
    }
  }
  return { definitions, changed: [...changed] };
}
