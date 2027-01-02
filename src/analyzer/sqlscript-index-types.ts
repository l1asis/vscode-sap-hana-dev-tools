/**
 * Types of database objects for the SQLScript typer `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: the table types, tables, views
 * and scalar functions of other files that a routine names, from the workspace schema index, the table types and tables
 * that the text creates itself (`text-objects.ts`), and the columns a query reads from them.
 *
 * A reference is used only when it names exactly one object of the kind asked for (through synonyms, the analyzed
 * document's own objects not counted) and the type text reads as a type; anything else stays `unknown`, and the rules
 * built on the typer stay silent (type-rules.md §1 rule 1).
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §6.4, §6.5, §8.2, §8.4. Pure TypeScript, no `vscode` import.
 */
import type { Token } from '../formatter/tokenizer';
import { CDS_LANGUAGES } from './cds-columns';
import { columnsOfObject, reliableColumns, type QuerySource, type ResultColumns } from './query-columns';
import { fullNameOf, type IndexedColumn, type IndexedObject, type IndexedObjectKind, type ObjectReference, type TableKeys } from './schema-index';
import type { CalleeSource } from './sqlscript-callees';
import type { SqlScriptSymbolTable } from './sqlscript-symbols';
import { normalizeSqlScriptName } from './sqlscript-symbols';
import { columnTypeOf, objectReference, parseSqlType, sqlColumns, type SqlColumnList, type SqlTableType, type SqlType, type SqlTypeSource } from './sqlscript-types';
import { keyStatements, type KeyStatement } from './table-changes';
import type { TableObjects, TableVariableColumns } from './table-variable-columns';
import { textObjects, type TextObjects } from './text-objects';

const isCode = (t: Token): boolean => t.type !== 'lineComment' && t.type !== 'blockComment';
const isName = (t: Token | undefined): boolean => t?.type === 'qident' || (t?.type === 'word' && !t.text.includes(':'));
const up = (t: Token | undefined): string => (t?.type === 'word' ? t.text.toUpperCase() : '');
const punct = (t: Token | undefined): string => (t?.type === 'punct' ? t.text : '');

/** Words that end the `FROM` clause of a query block. */
const FROM_END = /^(?:WHERE|GROUP|HAVING|ORDER|LIMIT|OFFSET|FOR|WITH|INTO|UNION|INTERSECT|EXCEPT|MINUS)$/;
const SET_OPERATORS = /^(?:UNION|INTERSECT|EXCEPT|MINUS)$/;
/** Words of a join before `JOIN`, left at the end of the item before it. */
const JOIN_WORDS = /^(?:INNER|LEFT|RIGHT|FULL|OUTER|CROSS)$/;

/** One table reference of a `FROM` clause. */
interface FromItem {
  /** `[<schema> .] <name>` alone, with an optional alias: the only form whose columns are read. */
  readonly ref?: ObjectReference;
  /** The normalized last name part, for a plain reference. */
  readonly name?: string;
  readonly alias?: string;
  /** The name token, for a plain reference. */
  readonly nameToken?: Token;
  /** A table variable (`:lt`): the offset where the reference starts. */
  readonly variable?: number;
}

/** A query block: `SELECT` up to its end, with its `FROM` clause. */
interface QueryBlock {
  readonly from: number;
  readonly fromEnd: number;
  readonly items: readonly FromItem[];
  /** Normalized aliases of the select list. */
  readonly aliases: ReadonlySet<string>;
  /** `ORDER` or `LIMIT` of a block after a set operator, which apply to the whole result: from here on unknown. */
  readonly unionTail: number;
}

/** The types of the index for one symbol table (type-rules.md §6.4). */
export class IndexTypes implements SqlTypeSource, TableObjects {
  private readonly objects = new Map<string, IndexedObject | null>();
  private readonly lists = new Map<IndexedObject, SqlColumnList | undefined>();
  private readonly views = new Map<string, ResultColumns | undefined>();
  private code: readonly Token[] | undefined;
  private readonly indexOf = new Map<number, number>();
  /** Starts of the tokens the resolver links to a symbol, and the names of the symbols. */
  private bound: Set<number> | undefined;
  private symbolNames: Set<string> | undefined;
  /** The objects that the text creates or changes itself (§6.4). */
  private ownObjects: TextObjects | undefined;
  private keyChanges: readonly KeyStatement[] | undefined;
  /** Names that a `WITH` clause defines. */
  private ctes: Set<string> | undefined;
  private readonly blocks = new Map<number, QueryBlock | null>();
  /** The query block of each name that was asked for. */
  private readonly blockOfName = new Map<number, QueryBlock | undefined>();

  constructor(
    private readonly source: CalleeSource | undefined,
    private readonly table: SqlScriptSymbolTable,
    /** The columns of the table variables of the table (§6.5). */
    private readonly variables: () => TableVariableColumns
  ) {}

  // ---- objects -----------------------------------------------------------------------------------------------------

  /**
   * The one object `ref` names, when it is of one of `kinds`: the one that the text creates, else that of the index,
   * followed through synonyms. `undefined` when there is none, when one match is a synonym that stays unresolved, and when the matches end at different objects.
   */
  private one(ref: ObjectReference, kinds: readonly IndexedObjectKind[]): IndexedObject | undefined {
    const created = this.created(ref);
    if (created !== undefined) return created && kinds.includes(created.kind) ? created : undefined;
    const key = `${ref.schema ?? ''}\u0000${ref.name}`;
    let hit = this.objects.get(key);
    if (hit === undefined) {
      hit = null;
      const { index, file } = this.source ?? {};
      for (const o of index?.lookup(ref) ?? []) {
        if (o.file === file) continue;
        const { object, complete } = index!.follow(o);
        if (!complete || (hit && hit !== object)) {
          hit = null;
          break;
        }
        hit = object;
      }
      this.objects.set(key, hit);
    }
    return hit && kinds.includes(hit.kind) ? hit : undefined;
  }

  /**
   * The table type or table that the text itself creates with the name of `ref`: `null` when its definition is not
   * certain, `undefined` when no statement of the text creates or changes the name (§6.4). The object of another file
   * with that name may have other columns than the one the text works with.
   */
  private created(ref: ObjectReference): IndexedObject | null | undefined {
    this.ownObjects ??= textObjects(this.tokens());
    const o = this.ownObjects.get(ref.name);
    return o && o.schema !== null && ref.schema !== undefined && o.schema !== ref.schema ? null : o;
  }

  private isCreated(o: IndexedObject): boolean {
    return this.ownObjects?.get(o.name) === o;
  }

  /** The type of a variable that `ref` names: a table type, or a table that the text creates. */
  private declaredType(ref: ObjectReference): IndexedObject | undefined {
    const o = this.created(ref);
    return o?.kind === 'table' ? (o.columns?.some((c) => c.hidden) ? undefined : o) : this.one(ref, ['tableType']);
  }

  /** The columns that a query reads from `o`. */
  private resultOf(o: IndexedObject): ResultColumns | undefined {
    return this.isCreated(o) ? columnsOfObject(o, false, o.columnsComplete !== false) : this.source?.index.resultOf(o);
  }

  /**
   * The typed columns of an object. The list is known in part when the index does not hold every column, and for a CDS
   * element without `sqlType`, which may be structured and stand for several columns (type-rules.md §6.4).
   */
  private columnsOf(o: IndexedObject): SqlColumnList | undefined {
    if (this.lists.has(o)) return this.lists.get(o);
    let out: SqlColumnList | undefined;
    if (o.columns) {
      // A CDS type name (`Integer`, `Binary(n)`) must not be read as the SQL type of that name.
      const cds = CDS_LANGUAGES.has(o.language);
      const typeText = (c: IndexedColumn): string => (cds ? (c.sqlType ?? '') : c.type);
      const columns = o.columns.map((c) => {
        return { name: c.name, type: columnTypeOf(c.certainType ?? typeText(c)) };
      });
      out = {
        columns,
        ...((this.isCreated(o) ? o.columnsComplete !== false : this.source!.index.knowsEveryColumn(o)) && !o.columnsRevisable ? {} : { columnsComplete: false as const }),
        ...(o.columnsOrdered === false ? { columnsOrdered: false as const } : {}),
      };
    }
    this.lists.set(o, out);
    return out;
  }

  typeNamed(ref: ObjectReference): SqlTableType | undefined {
    const o = this.declaredType(ref);
    if (!o) return undefined;
    return { kind: 'table', ...this.columnsOf(o) };
  }

  /**
   * Whether the one table type or table that `ref` names, as the type of a variable, sorts its rows by a search key;
   * `undefined` when it is not certain which one it names.
   */
  hasSearchKey(ref: ObjectReference): boolean | undefined {
    const o = this.one(ref, ['tableType', 'table']);
    return o && o.searchKey === true;
  }

  columns(ref: ObjectReference, source?: QuerySource): ResultColumns | undefined {
    const o = this.one(ref, ['table', 'view', 'function']);
    const result = o && this.resultOf(o);
    return result ? reliableColumns(result) : source?.call ? undefined : this.systemColumns(ref);
  }

  /**
   * What the rules rely on of the system view that `ref` names for certain: with its schema, or by a synonym for such a
   * name. A bare name may be an object that no file of the workspace declares.
   */
  private systemColumns(ref: ObjectReference): ResultColumns | undefined {
    const { index, file } = this.source ?? {};
    if (!index) return undefined;
    const key = `${ref.schema ?? ''}\u0000${ref.name}`;
    if (!this.views.has(key)) {
      const found = index.lookup(ref).filter((o) => o.file !== file);
      const views =
        found.length > 0 ? found.map((o) => index.synonymView(index.follow(o).object)) : ref.schema !== undefined ? [index.systemView(ref)] : [];
      const result = views[0]?.result;
      this.views.set(key, result && views.every((v) => v?.name === views[0]!.name) ? reliableColumns(result) : undefined);
    }
    return this.views.get(key);
  }

  /** The one table that `ref` names; not a view. */
  tableNamed(ref: ObjectReference): IndexedObject | undefined {
    return this.one(ref, ['table']);
  }

  /** The keys of the table that `ref` names (workspace-index.md §3.9); none when it is not certain which table it is. */
  uniqueKeys(ref: ObjectReference): readonly (readonly string[])[] {
    const o = this.tableNamed(ref);
    if (!o) return [];
    if (!this.isCreated(o)) return this.source!.index.uniqueKeys(o);
    const primary = o.primaryKey ?? o.columns!.filter((c) => c.key).map((c) => c.name);
    return [...(primary.length > 0 ? [primary] : []), ...(o.uniqueKeys ?? [])];
  }

  /**
   * The columns and keys of the one table that `ref` names, when every key is certain (workspace-index.md §3.9): no
   * statement of the text gives the table a key that is not among them.
   */
  tableKeys(ref: ObjectReference): TableKeys | undefined {
    const o = this.tableNamed(ref);
    if (!o?.columns) return undefined;
    const created = this.isCreated(o);
    this.keyChanges ??= keyStatements(this.tokens());
    const names = [ref.name, fullNameOf(o)];
    // the keys that the text adds to its own table are among those of the table
    if (this.keyChanges.some((c) => names.includes(c.table) && !(created && c.read))) return undefined;
    if (!created) return this.source!.index.certainKeys(o);
    if (o.columnsComplete === false) return undefined;
    const all = this.uniqueKeys(ref);
    const hasPrimary = o.columns.some((c) => c.key);
    return { columns: o.columns.map((c) => c.name), ...(hasPrimary ? { primary: all[0] } : {}), all };
  }

  tableType(ref: ObjectReference): ResultColumns | undefined {
    const o = this.declaredType(ref);
    return o && this.resultOf(o);
  }

  tableColumns(ref: ObjectReference): SqlColumnList | undefined {
    const o = this.one(ref, ['table', 'view']);
    const system = o ? undefined : this.systemColumns(ref);
    return o ? this.columnsOf(o) : system && sqlColumns(system);
  }

  functionType(ref: ObjectReference): SqlType | undefined {
    const o = this.one(ref, ['function']);
    return o?.returns ? returnType(o.returns) : undefined;
  }

  // ---- columns of a query (§8.2) -----------------------------------------------------------------------------------

  columnType(tok: Token): SqlType | undefined {
    const code = this.tokens();
    const k = this.indexOf.get(tok.start);
    if (k === undefined || !isName(tok) || this.isBound(tok)) return undefined;
    const next = punct(code[k + 1]);
    if (next === '(' || next === '.' || up(code[k - 1]) === 'AS') return undefined;
    let qualifier: string | undefined;
    let first = k;
    if (punct(code[k - 1]) === '.') {
      const q = code[k - 2];
      if (!isName(q) || punct(code[k - 3]) === '.' || this.isBound(q)) return undefined;
      qualifier = normalizeSqlScriptName(q);
      first = k - 2;
    }
    const block = this.blockAt(first);
    if (!block || (first >= block.from && first < block.fromEnd) || first >= block.unionTail) return undefined;
    const name = normalizeSqlScriptName(tok);
    let item: FromItem | undefined;
    if (qualifier === undefined) {
      if (block.items.length !== 1 || block.aliases.has(name)) return undefined;
      item = block.items[0];
    } else {
      const matches = block.items.filter((i) => (i.alias !== undefined ? i.alias === qualifier : i.name === qualifier));
      if (matches.length !== 1) return undefined;
      item = matches[0];
    }
    const type = this.itemColumns(item)?.columns.find((c) => c.name === name)?.type;
    return type && type.kind !== 'unknown' ? type : undefined;
  }

  /** The columns of an item of a `FROM` clause: a table or view of the index, or a table variable. */
  private itemColumns(item: FromItem): SqlColumnList | undefined {
    if (item.variable !== undefined) {
      const symbol = this.variables().symbolAt(item.variable);
      const result = symbol && this.variables().certain(symbol);
      return result && sqlColumns(result);
    }
    return item.ref && item.nameToken && this.isTable(item) ? this.tableColumns(item.ref) : undefined;
  }

  private tokens(): readonly Token[] {
    if (!this.code) {
      this.code = this.table.tokens.filter(isCode);
      this.code.forEach((t, i) => this.indexOf.set(t.start, i));
    }
    return this.code;
  }

  /** `true` for a token the resolver links to a symbol: a variable, not a column or table. */
  private isBound(tok: Token): boolean {
    if (!this.bound) {
      this.bound = new Set(this.table.occurrences.map((o) => o.tokenStart));
      this.symbolNames = new Set(this.table.symbols.map((s) => s.name));
    }
    return this.bound.has(tok.start);
  }

  /** `true` when a plain `FROM` reference names a database object: no symbol of the file and no `WITH` name has its name. */
  private isTable(item: FromItem): boolean {
    if (this.isBound(item.nameToken!) || this.symbolNames!.has(item.name!)) return false;
    if (item.ref!.schema !== undefined) return true;
    if (!this.ctes) {
      this.ctes = new Set();
      const code = this.tokens();
      for (let k = 1; k < code.length; k++) {
        if (!isName(code[k]) || !/^(?:WITH|,)$/.test(up(code[k - 1]) || punct(code[k - 1]))) continue;
        let j = k + 1;
        if (punct(code[j]) === '(') j = closeParen(code, j) + 1;
        if (j > 0 && up(code[j]) === 'AS' && punct(code[j + 1]) === '(') this.ctes.add(normalizeSqlScriptName(code[k]));
      }
    }
    return !this.ctes.has(item.name!);
  }

  /** The query block whose `SELECT` the token at `k` belongs to: the nearest `SELECT` of its level or a level outside. */
  private blockAt(k: number): QueryBlock | undefined {
    const known = this.blockOfName;
    if (!known.has(k)) known.set(k, this.findBlock(k));
    return known.get(k);
  }

  private findBlock(k: number): QueryBlock | undefined {
    const code = this.tokens();
    let depth = 0;
    for (let j = k - 1; j >= 0; j--) {
      // a name before it on the same level belongs to the same query
      if (depth === 0 && this.blockOfName.has(j)) return this.blockOfName.get(j);
      const x = punct(code[j]);
      if (x === ')' || x === ']') depth++;
      else if (x === '(' || x === '[') {
        if (depth > 0) depth--;
      } else if (depth === 0) {
        if (x === ';') return undefined;
        const w = up(code[j]);
        if (w === 'BEGIN') return undefined;
        if (w === 'SELECT') return this.block(j);
      }
    }
    return undefined;
  }

  private block(select: number): QueryBlock | undefined {
    let hit = this.blocks.get(select);
    if (hit === undefined) {
      hit = this.readBlock(select) ?? null;
      this.blocks.set(select, hit);
    }
    return hit ?? undefined;
  }

  private readBlock(select: number): QueryBlock | undefined {
    const code = this.tokens();
    let from = -1;
    let fromEnd = -1;
    let into = -1;
    let end = code.length;
    let unionTail = Infinity;
    const afterSetOperator = SET_OPERATORS.test(up(code[select - 1])) || (/^(?:ALL|DISTINCT)$/.test(up(code[select - 1])) && SET_OPERATORS.test(up(code[select - 2])));
    const itemEnds: number[] = [];
    let depth = 0;
    for (let j = select + 1; j < code.length; j++) {
      const x = punct(code[j]);
      if (x === '(' || x === '[') depth++;
      else if (x === ')' || x === ']') {
        if (depth === 0) {
          end = j;
          break;
        }
        depth--;
      } else if (depth === 0) {
        if (x === ';') {
          end = j;
          break;
        }
        const w = up(code[j]);
        if (SET_OPERATORS.test(w)) {
          end = j;
          break;
        }
        if (from < 0) {
          if (w === 'FROM') {
            from = j;
            if (into < 0) itemEnds.push(j);
          } else if (w === 'INTO' && into < 0) {
            into = j;
            itemEnds.push(j);
          } else if (x === ',' && into < 0) itemEnds.push(j);
        } else if (fromEnd < 0 && FROM_END.test(w)) fromEnd = j;
        if (afterSetOperator && (w === 'ORDER' || w === 'LIMIT') && unionTail === Infinity) unionTail = j;
      }
    }
    if (from < 0) return undefined;
    if (fromEnd < 0 || fromEnd > end) fromEnd = end;
    // Select list aliases: `<expr> [AS] <alias>`, a name after `AS` or after the end of an operand.
    const aliases = new Set<string>();
    let start = select + 1;
    if (/^(?:DISTINCT|ALL)$/.test(up(code[start]))) start++;
    if (up(code[start]) === 'TOP') start += 2;
    for (const stop of itemEnds) {
      const last = code[stop - 1];
      const prev = code[stop - 2];
      const afterOperand = up(prev) === 'AS' || isName(prev) || prev?.type === 'number' || prev?.type === 'string' || punct(prev) === ')';
      if (stop - start >= 2 && isName(last) && afterOperand) aliases.add(normalizeSqlScriptName(last));
      start = stop + 1;
    }
    return { from, fromEnd, items: this.fromItems(from + 1, fromEnd), aliases, unionTail };
  }

  /** The items of the `FROM` clause `[start, end)`, split at top-level `,` and `JOIN`; a join's `ON` condition skipped. */
  private fromItems(start: number, end: number): FromItem[] {
    const code = this.tokens();
    const items: FromItem[] = [];
    let current: Token[] = [];
    let inOn = false;
    let depth = 0;
    const flush = (): void => {
      while (current.length > 0 && JOIN_WORDS.test(up(current[current.length - 1]))) current.pop();
      if (current.length > 0) items.push(fromItem(current));
      current = [];
      inOn = false;
    };
    for (let j = start; j < end; j++) {
      const t = code[j];
      const x = punct(t);
      if (depth === 0 && (x === ',' || up(t) === 'JOIN')) {
        flush();
        continue;
      }
      if (x === '(' || x === '[') depth++;
      else if (x === ')' || x === ']') depth--;
      if (depth === 0 && up(t) === 'ON') inOn = true;
      if (!inOn) current.push(t);
    }
    flush();
    return items;
  }
}

/** One `FROM` item: `[<schema> .] <name> [[AS] <alias>]`, `:<table variable>` with an alias, or anything else with only its alias. */
function fromItem(tokens: readonly Token[]): FromItem {
  const colon = tokens[0]?.text === ':' && tokens[1]?.type === 'qident';
  if (tokens[0]?.type === 'var' || colon) {
    const at = colon ? 1 : 0;
    const rest = tokens.slice(at + (up(tokens[at + 1]) === 'AS' ? 2 : 1));
    if (rest.length > 1 || (rest.length === 1 && !isName(rest[0]))) return {};
    return { variable: tokens[0].start, name: normalizeSqlScriptName(tokens[at]), ...(rest.length === 1 ? { alias: normalizeSqlScriptName(rest[0]) } : {}) };
  }
  let k = 0;
  let dangling = false;
  const parts: Token[] = [];
  while (isName(tokens[k])) {
    parts.push(tokens[k]);
    dangling = punct(tokens[k + 1]) === '.';
    k += dangling ? 2 : 1;
    if (!dangling) break;
  }
  let alias: string | undefined;
  let rest = tokens.slice(k);
  if (up(rest[0]) === 'AS') rest = rest.slice(1);
  if (rest.length === 1 && isName(rest[0])) alias = normalizeSqlScriptName(rest[0]);
  const plain = parts.length > 0 && !dangling && (rest.length === 0 || alias !== undefined);
  const ref = plain ? objectReference(parts) : undefined;
  if (ref) return { ref, name: ref.name, nameToken: parts[parts.length - 1], ...(alias !== undefined ? { alias } : {}) };
  // A table variable, a subquery or a table function: its alias still names it.
  const last = tokens[tokens.length - 1];
  const before = tokens[tokens.length - 2];
  const named = tokens.length >= 2 && isName(last) && (up(before) === 'AS' || punct(before) === ')' || before.type === 'var');
  return named ? { alias: normalizeSqlScriptName(last) } : {};
}

/** Index of the `)` that closes the `(` at `open`, or `-1`. */
function closeParen(code: readonly Token[], open: number): number {
  let depth = 0;
  for (let k = open; k < code.length; k++) {
    const x = punct(code[k]);
    if (x === '(' || x === '[') depth++;
    else if ((x === ')' || x === ']') && --depth === 0) return k;
  }
  return -1;
}

/**
 * The type of a call of a scalar function from its `returns` text (workspace-index.md §2.3): `<type>` or
 * `<name> <type>`, one return value of a built-in scalar or array type. A table function and several return values
 * are `undefined`.
 */
function returnType(returns: string): SqlType | undefined {
  if (/^TABLE$/i.test(returns)) return undefined;
  const scalar = (t: SqlType): SqlType | undefined => ((t.kind === 'scalar' && t.name) || t.kind === 'array' ? t : undefined);
  const direct = scalar(parseSqlType(returns));
  if (direct) return direct;
  let depth = 0;
  for (const ch of returns) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === ',' && depth === 0) return undefined;
  }
  const m = /^\s*("(?:[^"]|"")*"|[^\s"]+)\s+([\s\S]+)$/.exec(returns);
  return m ? scalar(parseSqlType(m[2])) : undefined;
}
