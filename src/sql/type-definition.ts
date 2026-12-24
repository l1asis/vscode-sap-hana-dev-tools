/**
 * Go to Type Definition for SQLScript parameters, variables and `RETURNS` `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: the table
 * type, table or view that a declaration names, in the same text or in the workspace schema index.
 *
 * Spec: `docs/specs/diagnostics/sql-intellisense.md` §8.11. Pure, no `vscode` import.
 */
import { extractSchemaContent } from '../analyzer/schema-extract';
import { SCRIPT_LANGUAGE, SchemaIndex, splitFullName, type IndexedObject, type IndexedObjectKind, type ObjectReference } from '../analyzer/schema-index';
import { sqlScriptSymbolsOf } from '../analyzer/sqlscript-rename';
import { normalizeSqlScriptName, type SqlScriptSpan, type SqlScriptSymbol, type SqlScriptSymbolTable } from '../analyzer/sqlscript-symbols';
import { objectReference } from '../analyzer/sqlscript-types';
import { KEYWORDS, TYPES } from '../formatter/keywords';
import type { Token } from '../formatter/tokenizer';
import { nameLocation, type WorkspaceLocation } from './workspace-intellisense';

const TYPE_KINDS: ReadonlySet<IndexedObjectKind> = new Set(['tableType', 'table', 'view']);
/** As many synonyms as the index follows (workspace-index.md §3.3). */
const MAX_SYNONYMS = 4;

const isCode = (t: Token): boolean => t.type !== 'lineComment' && t.type !== 'blockComment';
const isName = (t: Token | undefined): t is Token => t?.type === 'qident' || (t?.type === 'word' && !t.text.includes(':'));
const up = (t: Token | undefined): string => (t?.type === 'word' ? t.text.toUpperCase() : '');

/** What a declaration writes as its type (§8.11 table). */
type DeclaredType =
  /** `TABLE (...)`, `ROW (...)`. */
  | { readonly form: 'inline' }
  /** `[TABLE | ROW] LIKE :<variable>[.<column>]`: the start of the reference. */
  | { readonly form: 'variable'; readonly start: number }
  /** A type name, or the name after `LIKE`; with `column`, that of `LIKE <name>.<column>`. */
  | { readonly form: 'name'; readonly ref: ObjectReference; readonly column?: string; readonly start: number; readonly end: number };

/** The type that the tokens of `span` write; `undefined` for a built-in type, `AUTO` and what does not read. */
function declaredType(table: SqlScriptSymbolTable, span: SqlScriptSpan): DeclaredType | undefined {
  const code = table.tokens.filter((t) => t.start >= span.start && t.end <= span.end && isCode(t));
  let k = 0;
  const shape = /^(?:TABLE|ROW)$/.test(up(code[0]));
  if (shape) {
    if (code[1]?.text === '(') return { form: 'inline' };
    k = 1;
  }
  const like = up(code[k]) === 'LIKE';
  if (shape && !like) return undefined;
  if (like) k++;
  const first = code[k];
  if (!first) return undefined;
  if (like && (first.type === 'var' || first.text === ':')) return { form: 'variable', start: first.start };
  if (!like && first.type === 'word' && code[k + 1]?.text !== '.' && (TYPES.has(up(first)) || KEYWORDS.has(up(first)))) return undefined;

  const parts: Token[] = [];
  for (; isName(code[k]); k += 2) {
    parts.push(code[k]);
    if (code[k + 1]?.text !== '.') {
      k++;
      break;
    }
  }
  if (parts.length === 0) return undefined;
  const rest = `${up(code[k])} ${up(code[k + 1])}`;
  if (k < code.length && rest !== 'NOT NULL' && rest !== 'SEARCH KEY') return undefined;
  const range = { start: parts[0].start, end: parts[parts.length - 1].end };
  const column = like && !shape ? parts.pop() : undefined;
  const ref = objectReference(parts);
  return ref ? { form: 'name', ref, ...(column ? { column: normalizeSqlScriptName(column) } : {}), ...range } : undefined;
}

class TypeDefinitions {
  private readonly table: SqlScriptSymbolTable;
  private ownIndex: SchemaIndex | undefined;

  constructor(
    private readonly text: string,
    private readonly index: SchemaIndex,
    private readonly file: string
  ) {
    this.table = sqlScriptSymbolsOf(text);
  }

  at(offset: number): WorkspaceLocation[] {
    const { occurrences, symbols, routines, tokens } = this.table;
    const occurrence = occurrences.find((o) => offset >= o.tokenStart && offset <= o.end);
    if (occurrence) return occurrence.kind === 'definite' ? this.ofSymbol(occurrence.symbol) : [];
    /** The target of the type name under the cursor; `undefined` when the cursor is not in `span`. */
    const named = (span: SqlScriptSpan | undefined): WorkspaceLocation[] | undefined => {
      if (!span || offset < span.start || offset > span.end) return undefined;
      const type = declaredType(this.table, span);
      return type?.form === 'name' && offset >= type.start && offset <= type.end ? this.ofName(type) : [];
    };
    for (const { kind, detail } of symbols) {
      const found = kind === 'cursor' ? undefined : named(detail.type);
      if (found) return found;
    }
    for (const { returns } of routines) {
      if (!returns) continue;
      const found = named(returns);
      if (found) return found;
      const word = tokens.filter((t) => isCode(t) && t.end <= returns.start).pop();
      if (word && offset >= word.start && offset <= word.end) {
        const type = declaredType(this.table, returns);
        return type?.form === 'name' ? this.ofName(type) : [];
      }
    }
    return [];
  }

  /** `like`: the symbol is the variable of a `LIKE :<variable>`, so its declaration stands for a type without a name. */
  private ofSymbol(symbol: SqlScriptSymbol, like = false): WorkspaceLocation[] {
    const declaration = [{ start: symbol.start, end: symbol.end }];
    if (symbol.kind === 'cursor' || symbol.kind === 'table-variable') return like ? declaration : [];
    const type = symbol.detail.type && declaredType(this.table, symbol.detail.type);
    if (!type) return [];
    if (type.form === 'inline') return declaration;
    if (type.form === 'name') return this.ofName(type);
    const read = this.table.occurrences.find((o) => o.tokenStart === type.start)?.symbol;
    // a variable is declared after the one its type reads, so the steps end
    return read && read.start < symbol.start ? this.ofSymbol(read, true) : [];
  }

  private ofName({ ref, column }: { readonly ref: ObjectReference; readonly column?: string }): WorkspaceLocation[] {
    const objects = [...new Set(this.objects(ref))];
    if (objects.length === 0 && column === undefined) return this.cdsTypes(ref);
    return objects.map((o) => {
      const c = column === undefined ? undefined : o.columns?.find((x) => x.name === column);
      const place = c?.nameStart !== undefined && c.nameEnd !== undefined ? { file: o.file, start: c.nameStart, end: c.nameEnd } : nameLocation(o);
      return place.file === this.file ? { start: place.start, end: place.end } : place;
    });
  }

  /** The objects that the text creates, read as those of a script. */
  private own(): SchemaIndex {
    if (!this.ownIndex) {
      this.ownIndex = new SchemaIndex();
      this.ownIndex.set(this.file, extractSchemaContent({ text: this.text, languageId: SCRIPT_LANGUAGE, file: this.file, root: '', path: '' }));
    }
    return this.ownIndex;
  }

  /** The table types, tables and views that `ref` leads to, through synonyms; a synonym that stays unresolved itself. */
  private objects(ref: ObjectReference, synonyms = 0, from?: IndexedObject): IndexedObject[] {
    // `from`: the synonym whose target `ref` is
    const takes = (o: IndexedObject): boolean => TYPE_KINDS.has(o.kind) || (o.kind === 'synonym' && !(from && this.index.sharesTarget(o, from)));
    const own = this.own().lookup(ref).filter(takes);
    // the index may hold an older state of this file
    const found = own.length > 0 ? own : this.index.lookup(ref).filter((o) => takes(o) && o.file !== this.file);
    return found.flatMap((o) => {
      if (o.kind !== 'synonym') return [o];
      const target = synonyms < MAX_SYNONYMS ? this.index.localTarget(o) : undefined;
      const next = target ? this.objects(target, synonyms + 1, o) : [];
      return next.length > 0 ? next : [o];
    });
  }

  /** The CDS types with the name of `ref`: those that create no table type are no objects (workspace-index.md §1.4). */
  private cdsTypes(ref: ObjectReference): WorkspaceLocation[] {
    const { namespace, name } = splitFullName(ref.name);
    return this.index
      .keys()
      .flatMap((key) => this.index.contentOf(key)?.types ?? [])
      .filter((t) => t.name === name && t.namespace === namespace)
      .map((t) => ({ file: t.file, start: t.nameStart, end: t.nameEnd }));
  }
}

/**
 * Where the type of the parameter, variable or `RETURNS` under `offset` is defined (§8.11). `file`: the key of the text
 * in `index`; a location in the text itself has no `file`.
 */
export function findTypeDefinitions(text: string, offset: number, index: SchemaIndex, file: string): WorkspaceLocation[] {
  return new TypeDefinitions(text, index, file).at(offset);
}
