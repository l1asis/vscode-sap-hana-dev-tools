/** The statements of a text that can be run, and what each does (`docs/specs/connectivity/run-sql.md` §1, §3). Pure, no `vscode` import. */
import { closeOf, splitTop, up } from '../analyzer/schema-tokens';
import type { Token } from '../formatter/tokenizer';
import { readStructure } from '../sql/sql-structure';

/** What a statement does: reads data, changes only its session, or changes data or objects. */
export type StatementClass = 'read' | 'session' | 'change';

export interface RunStatement {
  /** What is sent: the text `[start, end)` without its `;`. */
  readonly text: string;
  readonly start: number;
  readonly end: number;
  readonly kind: StatementClass;
  /** The first word in upper case. */
  readonly verb: string;
  /** For each `?` in the order of the text, the name that its place gives it. */
  readonly placeholders: readonly (string | undefined)[];
  /** What is sent instead of `text`, with the same length: a statement whose plan is asked for (`query-plan.md` §1.1). */
  readonly sent?: string;
}

export interface FoundStatements {
  readonly statements: readonly RunStatement[];
  /** From this offset on, the ends of the statements are not certain. */
  readonly unclearFrom?: number;
}

const isWord = (t: Token | undefined, ...words: string[]): boolean => t?.type === 'word' && words.includes(up(t));
const DML: ReadonlySet<string> = new Set(['INSERT', 'UPDATE', 'DELETE', 'UPSERT', 'REPLACE', 'MERGE']);
const COMPARISONS: ReadonlySet<string> = new Set(['=', '<>', '!=', '<', '>', '<=', '>=', 'LIKE', 'LIKE_REGEXPR', 'ILIKE']);

/** The number of affected rows of `statement` says something: the driver also gives one for `MERGE DELTA` or `LOAD`. */
export const countsRows = ({ verb, text }: Pick<RunStatement, 'verb' | 'text'>): boolean => DML.has(verb) && !/^MERGE\s+(?:DELTA|HISTORY)\b/i.test(text);

function classOf(tokens: readonly Token[]): StatementClass {
  const first = tokens.findIndex((t) => t.text !== '(');
  const [verb, next] = [tokens[first], tokens[first + 1]];
  if (isWord(verb, 'SELECT', 'WITH')) {
    const changes = tokens.some((t, i) => (isWord(t, 'NEXTVAL') && tokens[i - 1]?.text === '.') || (isWord(t, 'FOR') && isWord(tokens[i + 1], 'UPDATE', 'SHARE')));
    return changes ? 'change' : 'read';
  }
  if (first > 0) return 'change';
  if (isWord(verb, 'COMMIT', 'ROLLBACK') || (isWord(verb, 'UNSET') && next?.type === 'string')) return 'session';
  return isWord(verb, 'SET') && (next?.type === 'string' || isWord(next, 'SCHEMA', 'TRANSACTION')) ? 'session' : 'change';
}

const plainName = ({ type, text }: Token): string => (type === 'qident' ? text.slice(1, -1).replace(/""/g, '"') : text.toUpperCase());

/** The columns of `INSERT INTO <table> (<columns>) VALUES (<values>)` for the `?` that are values of their own, by the index of the token. */
function insertedColumns(tokens: readonly Token[]): ReadonlyMap<number, string> {
  const found = new Map<number, string>();
  const values = isWord(tokens[0], 'INSERT', 'UPSERT', 'REPLACE') ? tokens.findIndex((t) => isWord(t, 'VALUES')) : -1;
  const open = tokens.findIndex((t) => t.text === '(');
  if (values < 0 || open < 0 || open > values || tokens[values - 1].text !== ')' || tokens[values + 1]?.text !== '(') return found;
  const columns = tokens.slice(open + 1, values - 1).filter((t) => t.text !== ',').map(plainName);
  splitTop(tokens, values + 2, closeOf(tokens, values + 1)).forEach(([a, b], column) => {
    if (b === a + 1 && tokens[a].type === 'param' && columns[column] !== undefined) found.set(a, columns[column]);
  });
  return found;
}

function placeholdersOf(tokens: readonly Token[]): (string | undefined)[] {
  const inserted = insertedColumns(tokens);
  return tokens.flatMap((t, i) => {
    if (t.type !== 'param') return [];
    const [operator, name] = [tokens[i - 1], tokens[i - 2]];
    const compared = operator && COMPARISONS.has(operator.text.toUpperCase()) && (name?.type === 'word' || name?.type === 'qident') ? plainName(name) : undefined;
    return [inserted.get(i) ?? compared];
  });
}

function statementOf(text: string, tokens: readonly Token[]): RunStatement {
  const { start } = tokens[0];
  const { end } = tokens[tokens.length - 1];
  const verb = tokens.find((t) => t.text !== '(') ?? tokens[0];
  return { text: text.slice(start, end), start, end, kind: classOf(tokens), verb: up(verb), placeholders: placeholdersOf(tokens) };
}

/** The statements of a script. The ones from `unclearFrom` on are left out: a part of the body of a routine could be one of them. */
export function findStatements(text: string): FoundStatements {
  const { code, parts, blocks } = readStructure(text, 'hanasql');
  /** The end of the statement that starts at a token, with its `;`. */
  const ends = new Map<number, number>();
  for (const { kind, start, end } of parts) if (kind === 'statement' || kind === 'prefixed') ends.set(start, Math.max(end, ends.get(start) ?? 0));
  const statements: RunStatement[] = [];
  let first = 0;
  for (let at = 0; at < code.length; ) {
    if (at === first && code[at].text === ';') {
      first = ++at;
      continue;
    }
    const end = ends.get(at);
    const unclear = end === undefined || isWord(code[at], 'END') || blocks.some((b) => !b.closed && b.start >= at && b.start < end);
    if (unclear) return { statements, unclearFrom: code[first].start };
    at = end;
    // without a `;`, what follows belongs to the same statement
    const complete = code[at - 1].text === ';';
    if (!complete && at < code.length) continue;
    statements.push(statementOf(text, code.slice(first, complete ? at - 1 : at)));
    first = at;
  }
  return { statements };
}

/** The first name after the `FROM` of a query, as the text has it. `undefined` for a subquery or a function. */
export function sourceOf({ text, kind }: Pick<RunStatement, 'text' | 'kind'>): string | undefined {
  if (kind !== 'read') return undefined;
  const { code } = readStructure(text, 'hanasql');
  let depth = 0;
  const from = code.findIndex((t) => {
    if (t.text === '(') depth++;
    else if (t.text === ')') depth--;
    return depth === 0 && isWord(t, 'FROM');
  });
  const isName = (t: Token | undefined): boolean => t?.type === 'word' || t?.type === 'qident';
  if (from < 0 || !isName(code[from + 1])) return undefined;
  let last = from + 1;
  while (code[last + 1]?.text === '.' && isName(code[last + 2])) last += 2;
  return code[last + 1]?.text === '(' ? undefined : text.slice(code[from + 1].start, code[last].end);
}

/** The statements of a selected text. When their ends are not certain, the whole of it is one, and the database reads it. */
export function selectedStatements(text: string): readonly RunStatement[] {
  const { statements, unclearFrom } = findStatements(text);
  if (unclearFrom === undefined) return statements;
  const trimmed = text.trim();
  const start = text.indexOf(trimmed);
  const { code } = readStructure(text, 'hanasql');
  return trimmed ? [{ ...statementOf(text, code), text: trimmed, start, end: start + trimmed.length, kind: 'change' }] : [];
}

interface TextRange {
  readonly start: number;
  readonly end: number;
}

/** The cursor at `offset` is in the statement or at its end, also behind its `;`. */
const isWithin = ({ start, end }: TextRange, text: string, offset: number): boolean => start <= offset && offset <= end + 1 && (offset <= end || text[end] === ';');

/** The statement for a cursor at `offset` (§1), of `statements` in the order of the text. */
export function nearest<T extends TextRange>(statements: readonly T[], text: string, offset: number): T | undefined {
  const within = statements.find((statement) => isWithin(statement, text, offset));
  if (within) return within;
  const hasBreak = (from: number, to: number): boolean => /[\r\n]/.test(text.slice(from, to));
  const before = statements.filter(({ end }) => end <= offset).pop();
  if (before && !hasBreak(before.end, offset)) return before;
  const next = statements.find(({ start }) => start > offset);
  if (!next) return undefined;
  // the lines from the one of the cursor to the one of the statement: an empty one ends the comment above it
  const lines = text.slice(text.lastIndexOf('\n', offset - 1) + 1, next.start).split(/\r?\n/);
  return lines.slice(0, -1).every((line) => line.trim()) ? next : undefined;
}

/** The statement for a cursor at `offset`, `'unclear'` when its ends are not certain. */
export function statementAt(text: string, offset: number): RunStatement | 'unclear' | undefined {
  const { statements, unclearFrom } = findStatements(text);
  const found = nearest(statements, text, offset);
  return unclearFrom !== undefined && offset >= unclearFrom && !(found && isWithin(found, text, offset)) ? 'unclear' : found;
}
