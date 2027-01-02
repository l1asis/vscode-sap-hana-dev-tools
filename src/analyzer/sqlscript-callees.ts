/**
 * The procedure a SQLScript `CALL` calls, for the rules that read its parameters `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`:
 * `HANA-LINT-410` (the arguments), `HANA-LINT-401` – `403`, `HANA-LINT-004`, `007` and `008` (the mode of the parameter that an
 * argument binds), `HANA-LINT-407` (the kind of a table variable that a call binds). The same lookup finds the function
 * of a call of a user-defined function, for `HANA-LINT-416`.
 *
 * One lookup for every rule: a procedure of the same file first, then the workspace schema index (`schema-index.ts`),
 * through synonyms. A callee that is not certain is `undefined`, and the rules stay silent on it.
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §11.2, §17.2.
 */
import type { Token } from '../formatter/tokenizer';
import { IndexTypes } from './sqlscript-index-types';
import type { IndexedObject, IndexedParameter, ObjectReference, ResultOrder, SchemaIndex } from './schema-index';
import { TableVariableColumns } from './table-variable-columns';
import { ALL_PLATFORMS, type PlatformId } from './target-platforms';
import {
  hasConditionalCompilation,
  outermostRoutine,
  type SqlScriptCall,
  type SqlScriptCallArgument,
  type SqlScriptRoutine,
  type SqlScriptSymbol,
  type SqlScriptSymbolTable,
} from './sqlscript-symbols';

/** The workspace schema index and the key of the analyzed document in it, whose own objects are not read. */
export interface CalleeSource {
  readonly index: SchemaIndex;
  readonly file?: string;
}

export type CalleeParameterMode = 'IN' | 'OUT' | 'INOUT';

export interface CalleeParameter {
  /** Normalized name. */
  readonly name: string;
  /** The name as its declaration writes it, without double quotes. */
  readonly label: string;
  readonly mode: CalleeParameterMode;
  /** `DEFAULT <value>` or `DEFAULT EMPTY`: the parameter may be left out. */
  readonly hasDefault: boolean;
  /** A parameter of a procedure of the file. */
  readonly symbol?: SqlScriptSymbol;
  /** A parameter of the index: its declared type as written. */
  readonly type?: string;
  /** A parameter of the index that the callee assigns from a sorting query (workspace-index.md §2.7). */
  readonly order?: ResultOrder;
}

export interface Callee {
  readonly parameters: readonly CalleeParameter[];
  /** The procedure of the file; absent for one of the index. */
  readonly routine?: SqlScriptRoutine;
}

const isCode = (t: Token): boolean => t.type !== 'lineComment' && t.type !== 'blockComment';
const isName = (t: Token | undefined): t is Token => t?.type === 'word' || t?.type === 'qident';
const up = (t: Token | undefined): string => (t?.type === 'word' ? t.text.toUpperCase() : '');

function normalize(t: Token): string {
  return t.type === 'qident' ? t.text.slice(1, -1).replace(/""/g, '"') : t.text.toUpperCase();
}

/** The signature of index parameters as one string, for comparing two declarations. */
function signatureKey(params: readonly IndexedParameter[]): string {
  return JSON.stringify(params.map((p) => [p.name, p.mode, p.type, p.hasDefault]));
}

/** The parameters of `lists[0]`; a parameter keeps its `order` only when every list records the same one. */
function fromIndex(lists: readonly (readonly IndexedParameter[])[]): Callee {
  const orderKey = (p: IndexedParameter | undefined): string => JSON.stringify(p?.order ?? null);
  return {
    parameters: lists[0].map((p, i) => {
      const order = p.order && lists.every((l) => orderKey(l[i]) === orderKey(p)) ? { order: p.order } : {};
      return { name: p.name, label: p.written, mode: p.mode, hasDefault: p.hasDefault, type: p.type, ...order };
    }),
  };
}

/** The callees of the calls of one symbol table (type-rules.md §11.2). */
export class Callees {
  private readonly memo = new Map<SqlScriptCall, Callee | undefined>();
  private readonly parameters = new Map<SqlScriptRoutine, SqlScriptSymbol[]>();
  private readonly repeated = new Set<SqlScriptRoutine>();
  private readonly conditional = new Map<SqlScriptRoutine, boolean>();
  private readonly aliases = new Map<SqlScriptRoutine, Map<string, ObjectReference>>();
  private argumentStarts: Map<number, SqlScriptCallArgument> | undefined;
  private code: readonly Token[] | undefined;
  private indexTypes: IndexTypes | undefined;
  private tableVariables: TableVariableColumns | undefined;

  constructor(
    readonly table: SqlScriptSymbolTable,
    private readonly source?: CalleeSource
  ) {
    for (const s of table.symbols) {
      if (s.kind !== 'parameter' || s.detail.mode === 'RETURNS') continue;
      const list = this.parameters.get(s.routine);
      if (list) list.push(s);
      else this.parameters.set(s.routine, [s]);
    }
    for (const d of table.duplicates) if (d.symbol.kind === 'parameter') this.repeated.add(d.symbol.routine);
  }

  /** The target platforms of the index; every platform without one. */
  get platforms(): readonly PlatformId[] {
    return this.source?.index.platforms ?? ALL_PLATFORMS;
  }

  /** The types of the index for this table (type-rules.md §6.4); without the index, only those of table variables. */
  get types(): IndexTypes {
    return (this.indexTypes ??= new IndexTypes(this.source, this.table, () => this.variables));
  }

  /** The columns of the table variables of this table (type-rules.md §6.5). */
  get variables(): TableVariableColumns {
    return (this.tableVariables ??= new TableVariableColumns(this.table, this.types, this));
  }

  /** The procedure `call` calls, or for a function call the function, when it is certain. */
  of(call: SqlScriptCall): Callee | undefined {
    if (this.memo.has(call)) return this.memo.get(call);
    const callee = call.function ? this.func(call) : call.script ? this.inScript(call) : call.libraryMember ? this.member(call) : this.procedure(call);
    this.memo.set(call, callee);
    return callee;
  }

  /** The parameter a `CALL` argument binds, by its `<name> =>` or its position. */
  parameterOf(arg: SqlScriptCallArgument): CalleeParameter | undefined {
    const callee = arg.site ? this.of(arg.site) : undefined;
    if (!callee) return undefined;
    return arg.parameter !== null ? callee.parameters.find((p) => p.name === arg.parameter) : callee.parameters[arg.index];
  }

  /** The parameter that the `CALL` argument whose value starts at `offset` binds, when the callee is certain. */
  parameterAt(offset: number): CalleeParameter | undefined {
    if (!this.argumentStarts) {
      this.argumentStarts = new Map();
      for (const site of this.table.calls) {
        for (const a of site.args) {
          if (a.value.start < a.value.end) this.argumentStarts.set(a.value.start, { callee: site.callee, index: a.index, parameter: a.parameter?.name ?? null, site });
        }
      }
    }
    const arg = this.argumentStarts.get(offset);
    return arg ? this.parameterOf(arg) : undefined;
  }

  /** `true` when the routine has `##IF` / `##ifdef` conditional compilation (§9.2). */
  isConditional(routine: SqlScriptRoutine): boolean {
    let hit = this.conditional.get(routine);
    if (hit === undefined) this.conditional.set(routine, (hit = hasConditionalCompilation(this.table, routine)));
    return hit;
  }

  // ---- procedures ------------------------------------------------------------------------------------------------

  /**
   * A top-level call of a script (§11.5): the index alone, since a procedure that the script creates is never certain.
   * After `SET SCHEMA`, a name without a schema matches the objects of that schema, of `PUBLIC` and those without one.
   */
  private inScript(call: SqlScriptCall): Callee | undefined {
    const current = call.schema === null ? call.script?.schema : undefined;
    if (call.libraryMember) return this.member(call, current);
    return this.inIndex({ ...(call.schema !== null ? { schema: call.schema } : {}), name: call.callee }, 'procedure', current);
  }

  private procedure(call: SqlScriptCall): Callee | undefined {
    const named = this.table.routines.filter((r) => r.kind === 'procedure' && r.name === call.callee);
    // In a library, a member of the library comes before a procedure of the schema.
    const members = call.routine.inLibrary ? named.filter((r) => r.inLibrary) : [];
    const pool = members.length > 0 ? members : named.filter((r) => !r.inLibrary);
    if (pool.length > 0) return this.inFile(call, pool);
    return this.inIndex({ ...(call.schema !== null ? { schema: call.schema } : {}), name: call.callee }, 'procedure');
  }

  /**
   * The function of a call of a user-defined function (§17.2). In a routine, a routine of the file with the call's name
   * decides: exactly one function of the same schema. Else, and outside routines, the index; outside routines after
   * `SET SCHEMA` as in {@link inScript}.
   */
  private func(call: SqlScriptCall): Callee | undefined {
    const ref: ObjectReference = { ...(call.schema !== null ? { schema: call.schema } : {}), name: call.callee };
    if (call.script) return this.inIndex(ref, 'function', call.schema === null ? call.script.schema : undefined);
    const named = this.table.routines.filter((r) => r.name === call.callee && r.kind !== 'do' && r.kind !== 'library');
    if (named.length > 0) return this.inFile(call, named.filter((r) => r.kind === 'function' && !r.inLibrary));
    return this.inIndex(ref, 'function');
  }

  /** A procedure of the file decides when the file has one of that name: exactly one, of the same schema. */
  private inFile(call: SqlScriptCall, pool: readonly SqlScriptRoutine[]): Callee | undefined {
    const matches = pool.filter((r) => r.qualifier === call.qualifier);
    if (matches.length !== 1) return undefined;
    const routine = matches[0];
    if (!routine.parametersRead || this.repeated.has(routine) || this.isConditional(routine)) return undefined;
    const text = this.table.text;
    return {
      routine,
      parameters: (this.parameters.get(routine) ?? []).map((s) => ({
        name: s.name,
        label: text.slice(s.nameStart, s.nameEnd),
        mode: (s.detail.mode ?? 'IN') as CalleeParameterMode,
        hasDefault: s.detail.initializer !== undefined,
        symbol: s,
      })),
    };
  }

  /**
   * The objects of the index that `ref` names, followed through synonyms: `undefined` when there is none, when one is
   * a synonym that stays unresolved or an object of another kind.
   */
  private targets(ref: ObjectReference, kind: IndexedObject['kind'], current?: string): IndexedObject[] | undefined {
    const source = this.source;
    if (!source) return undefined;
    const inSchema = (o: IndexedObject): boolean => current === undefined || o.schema === null || o.schema === current || o.schema === 'PUBLIC';
    const found = source.index.lookup(ref).filter((o) => o.file !== source.file && inSchema(o));
    if (found.length === 0) return undefined;
    const out: IndexedObject[] = [];
    for (const o of found) {
      const { object, complete } = source.index.follow(o);
      if (!complete || object.kind !== kind) return undefined;
      if (!out.includes(object)) out.push(object);
    }
    return out;
  }

  /** A procedure or function of the index: every object the reference matches has the same parameter list, read in full. */
  private inIndex(ref: ObjectReference, kind: 'procedure' | 'function', current?: string): Callee | undefined {
    const objects = this.targets(ref, kind, current);
    if (!objects) return undefined;
    const lists: (readonly IndexedParameter[])[] = [];
    for (const o of objects) {
      if (o.parametersComplete === false) return undefined;
      lists.push(o.parameters ?? []);
    }
    return sameSignature(lists);
  }

  // ---- library members -------------------------------------------------------------------------------------------

  /** `<library | alias>:<member>(...)`: a `PUBLIC` member procedure of a library of the index; `current` as in {@link inScript}. */
  private member(call: SqlScriptCall, current?: string): Callee | undefined {
    if (call.library === null || call.routine.inLibrary) return undefined;
    const alias = call.schema === null ? this.aliasesOf(outermostRoutine(this.table, call.routine)).get(call.library) : undefined;
    const ref: ObjectReference = alias ?? { ...(call.schema !== null ? { schema: call.schema } : {}), name: call.library };
    // A library of the file itself is not in the index.
    if (this.table.libraries.includes(ref.name)) return undefined;
    const libraries = this.targets(ref, 'library', current);
    if (!libraries) return undefined;
    const lists: (readonly IndexedParameter[])[] = [];
    for (const lib of libraries) {
      const found = (lib.members ?? []).filter((m) => m.name === call.callee);
      if (found.length !== 1) return undefined;
      const m = found[0];
      if (m.kind !== 'procedure' || m.access === 'PRIVATE' || m.parametersComplete === false) return undefined;
      lists.push(m.parameters);
    }
    return sameSignature(lists);
  }

  /** `USING <library> AS <alias>;` statements of a routine: alias -> library reference. */
  private aliasesOf(routine: SqlScriptRoutine): Map<string, ObjectReference> {
    let out = this.aliases.get(routine);
    if (out) return out;
    out = new Map();
    this.aliases.set(routine, out);
    const code = (this.code ??= this.table.tokens.filter(isCode));
    for (let k = 1; k < code.length; k++) {
      const t = code[k];
      if (t.start < routine.bodyStart || t.start >= routine.end) continue;
      const prev = code[k - 1];
      if (up(t) !== 'USING' || !(prev.text === ';' || up(prev) === 'BEGIN')) continue;
      const parts: Token[] = [];
      let j = k + 1;
      while (isName(code[j])) {
        parts.push(code[j]);
        if (code[j + 1]?.text !== '.') break;
        j += 2;
      }
      const asIdx = k + 1 + parts.length * 2 - 1;
      if (parts.length === 0 || up(code[asIdx]) !== 'AS' || !isName(code[asIdx + 1]) || code[asIdx + 2]?.text !== ';') continue;
      const name = normalize(parts[parts.length - 1]);
      const schema = parts.length > 1 ? normalize(parts[parts.length - 2]) : undefined;
      out.set(normalize(code[asIdx + 1]), { ...(schema !== undefined ? { schema } : {}), name });
    }
    return out;
  }
}

/** The one parameter list of `lists`, or `undefined` when they differ. */
function sameSignature(lists: readonly (readonly IndexedParameter[])[]): Callee | undefined {
  if (lists.length === 0) return undefined;
  const key = signatureKey(lists[0]);
  return lists.every((l) => signatureKey(l) === key) ? fromIndex(lists) : undefined;
}

const MEMO = new WeakMap<SqlScriptSymbolTable, { source?: CalleeSource; version: number; callees: Callees }>();

/**
 * The callees of `table`, shared by the rules of one analysis: kept while the table, the index, its version and the
 * analyzed document stay the same.
 */
export function calleesOf(table: SqlScriptSymbolTable, source?: CalleeSource): Callees {
  const version = source?.index.version ?? -1;
  const hit = MEMO.get(table);
  if (hit && hit.source?.index === source?.index && hit.source?.file === source?.file && hit.version === version) return hit.callees;
  const callees = new Callees(table, source);
  MEMO.set(table, { ...(source ? { source } : {}), version, callees });
  return callees;
}
