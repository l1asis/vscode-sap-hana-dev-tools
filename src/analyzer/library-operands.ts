/**
 * The library members in the operands of a SQL text (`syntax-rules.md` `HANA-SYN-024` *Name Suffixes*): the clause
 * parser and the token checks read each as one name. Pure TypeScript, no `vscode` import.
 */
import { libraryMembers, type LibraryMember } from '../formatter/library-members';
import type { Token } from '../formatter/tokenizer';
import { normalizeNamePart } from './schema-index';
import { closeOf, codeTokens, columnDefinitions } from './schema-tokens';
import { readSqlNames, type SqlNames } from './sql-names';
import { sqlScriptSymbolsOf } from './sqlscript-rename';

/** The names of one statement. */
interface StatementNames {
  /** The last names of the tables that it reads or writes. */
  readonly tables: ReadonlySet<string>;
  readonly aliases: ReadonlySet<string>;
  /** The columns that it uses at other places than before a `:`, and those of the tables that the text creates. */
  readonly columns: ReadonlySet<string>;
}

/** What the text says about the names in it. Reads the text when it is asked, and each statement once. */
class KnownNames {
  private code: readonly Token[] = [];
  /** The index of each token by its offset. */
  private indexOf: ReadonlyMap<number, number> | undefined;
  private names: SqlNames | undefined;
  /** The columns of the tables that the text creates: `CREATE TABLE t (n INTEGER); SELECT n :v FROM t;`. */
  private readonly created = new Map<string, string[]>();
  /** By the index of each statement's first token. */
  private readonly statements = new Map<number, StatementNames>();
  /** The index of the first token of the statement around each token. */
  private readonly starts: number[] = [];
  private symbols: ReadonlySet<number> | undefined;
  private tablesByStart: ReadonlyMap<number, string> | undefined;

  constructor(private readonly text: string) {}

  /** The name at the offset `start` is a symbol of its routine that is visible there. */
  isSymbol(start: number): boolean {
    this.symbols ??= new Set(sqlScriptSymbolsOf(this.text).occurrences.map((o) => o.tokenStart));
    return this.symbols.has(start);
  }

  /** The name at the offset `start`, with the qualifier before it, is a column of its statement. */
  isColumn(start: number): boolean {
    const at = (this.indexOf ??= this.read()).get(start);
    if (at === undefined) return false;
    const { code } = this;
    const { tables, aliases, columns } = this.statementAt(at);
    if (code[at - 1]?.text !== '.') return columns.has(normalizeNamePart(code[at].text));
    const qualifier = normalizeNamePart(code[at - 2].text);
    return tables.has(qualifier) || aliases.has(qualifier);
  }

  private read(): ReadonlyMap<number, number> {
    const code = codeTokens(this.text);
    this.code = code;
    this.names = readSqlNames(code);
    let first = 0;
    code.forEach((t, k) => {
      this.starts.push(first);
      if (t.text === ';') first = k + 1;
      if (this.names!.names.get(t.start) === 'definition' && code[k + 1]?.text === '(') {
        this.created.set(normalizeNamePart(t.text), columnDefinitions(code, k + 1, closeOf(code, k + 1)).map((c) => c.name));
      }
    });
    return new Map(code.map((t, k) => [t.start, k]));
  }

  private statementAt(at: number): StatementNames {
    const first = this.starts[at];
    const known = this.statements.get(first);
    if (known) return known;
    const { code } = this;
    const names = this.names!.names;
    const relations = this.relations();
    const members = libraryMembers(code);
    const tables = new Set<string>();
    const aliases = new Set<string>();
    const columns = new Set<string>();
    for (let k = first; k < code.length && code[k].text !== ';'; k++) {
      const role = names.get(code[k].start);
      const name = normalizeNamePart(code[k].text);
      const table = relations.get(code[k].start);
      if (table !== undefined) {
        tables.add(table);
        for (const column of this.created.get(table) ?? []) columns.add(column);
      }
      if (role === 'alias') aliases.add(name);
      else if (role === 'column' && !members.has(k)) columns.add(name);
    }
    const found = { tables, aliases, columns };
    this.statements.set(first, found);
    return found;
  }

  /** The last name of each table by the offset of its first token. */
  private relations(): ReadonlyMap<number, string> {
    return (this.tablesByStart ??= new Map(
      this.names!.objects.filter((o) => o.role === 'relation').map((o) => [o.tokens[0].start, normalizeNamePart(o.tokens[o.tokens.length - 1].text)])
    ));
  }
}

/**
 * `code`, the tokens of `text` without comments, with each library member of an operand as one word: `lib: v`, `lib :v`,
 * `"lib":v` and `s.lib:v` read as `lib:v`. A name with blanks before its `:` that is a variable or a column keeps its
 * tokens, so the missing operator or `,` after it is found.
 */
export function mergeLibraryMembers(text: string, code: readonly Token[]): Token[] {
  const members = libraryMembers(code);
  if (members.size === 0) return [...code];
  const known = new KnownNames(text);
  const merges = ({ start, library, colon, member, statement }: LibraryMember): boolean => {
    // the statement walker reads a member that starts a statement; after `THEN` and `ELSE` it may be the value of a `CASE`
    if (statement && (code[member + 1].text !== '(' || !/^(?:THEN|ELSE)$/i.test(code[start - 1]?.text ?? ''))) return false;
    const glued = code[library].end === code[colon].start && (member === colon || code[colon].end === code[member].start);
    // `lib:v`, a word and its suffix: the parser tells it from the cursor attribute `c:ISCLOSED`
    if (glued && start === library && member === colon && code[library].type === 'word') return false;
    return glued || statement || !(known.isSymbol(code[library].start) || known.isColumn(code[library].start));
  };
  const out: Token[] = [];
  for (let k = 0; k < code.length; k++) {
    const found = members.get(k);
    if (!found || !merges(found)) {
      out.push(code[k]);
      continue;
    }
    const member = code[found.member];
    out.push({ ...code[k], type: 'word', text: `${code[k].text}:${member.type === 'var' ? member.text.slice(1) : member.text}`, end: member.end });
    k = found.member;
  }
  return out;
}
