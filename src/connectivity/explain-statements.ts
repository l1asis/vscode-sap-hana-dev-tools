/** The statements of a text that have a plan, and how those of SQLScript are sent (`docs/specs/connectivity/query-plan.md` §1). Pure, no `vscode` import. */
import { closeOf, up } from '../analyzer/schema-tokens';
import type { Token } from '../formatter/tokenizer';
import { readStructure } from '../sql/sql-structure';
import { nearest, statementAt, type RunStatement } from './run-statements';

/** The languages whose files have a body with statements. */
const BODY_LANGUAGES: ReadonlySet<string> = new Set(['hdbprocedure', 'hdbfunction', 'hdbtablefunction', 'hdbscalarfunction', 'hdblibrary']);
const LANGUAGE = 'hanasql';

/** The first words of the statements that have a plan. */
const WITH_PLAN: ReadonlySet<string> = new Set(['SELECT', 'WITH', 'INSERT', 'UPDATE', 'DELETE', 'UPSERT', 'REPLACE', 'MERGE']);
const QUERY: ReadonlySet<string> = new Set(['SELECT', 'WITH']);
/** A name right after one of these is a table. */
const BEFORE_TABLE: ReadonlySet<string> = new Set(['JOIN', 'INTO', 'UPDATE', 'USING']);
/** The words that end the way back from a `,` to the `FROM` of its list. */
const OTHER_LISTS: ReadonlySet<string> = new Set(['SELECT', 'WHERE', 'BY', 'SET', 'VALUES', 'HAVING', 'LIMIT']);

/** The most characters of a statement in a message. */
const QUOTED = 60;

/** What to explain, or why there is nothing. */
export interface ToExplain {
  readonly statements: readonly RunStatement[];
  /** Why the others have no plan, in the order of the text. */
  readonly problems: readonly string[];
}

const isWord = (t: Token | undefined, ...words: string[]): boolean => t?.type === 'word' && words.includes(up(t));
const isName = (t: Token | undefined): boolean => t?.type === 'word' || t?.type === 'qident';

/** The index of the first token from `from` on, outside of parentheses, that `is` takes. */
function findOutside(tokens: readonly Token[], from: number, is: (t: Token, at: number) => boolean): number {
  for (let i = from; i < tokens.length; i++) {
    if (is(tokens[i], i)) return i;
    if (tokens[i].text === '(') i = Math.max(i, closeOf(tokens, i));
  }
  return -1;
}

/** The first word of the statement from `at` on, behind its parentheses. */
function verbAt(tokens: readonly Token[], at: number): string {
  const verb = tokens.slice(at).find(({ text }) => text !== '(');
  return verb?.type === 'word' ? up(verb) : '';
}

const hasPlan = (tokens: readonly Token[], at: number): boolean => WITH_PLAN.has(verbAt(tokens, at)) && !(isWord(tokens[at], 'MERGE') && isWord(tokens[at + 1], 'DELTA', 'HISTORY'));

/** The first line of a statement, for a message. */
function quoted(text: string, tokens: readonly Token[]): string {
  const [line] = text.slice(tokens[0].start, tokens[tokens.length - 1].end).split(/\r\n|\r|\n/, 1);
  return line.length > QUOTED ? `${line.slice(0, QUOTED)}\u2026` : line;
}

/** Where the part of a statement starts that has a plan (§1, §1.1), or why there is none. */
function startOf(text: string, tokens: readonly Token[]): number | string {
  const noPlan = `"${quoted(text, tokens)}" has no plan. Queries, INSERT, UPDATE, DELETE, UPSERT, REPLACE and MERGE INTO have one.`;
  if (isWord(tokens[0], 'EXPLAIN')) {
    const at = findOutside(tokens, 1, (t) => isWord(t, 'FOR')) + 1;
    if (at && isWord(tokens[at], 'SQL') && isWord(tokens[at + 1], 'PLAN')) return at;
    return at && hasPlan(tokens, at) ? at : noPlan;
  }
  if (hasPlan(tokens, 0)) return 0;
  const isAssignment = (t: Token): boolean => t.text === '=' || t.text === ':=';
  let from = -1;
  if (isWord(tokens[0], 'RETURN')) from = 1;
  else if (isWord(tokens[0], 'DECLARE')) from = findOutside(tokens, 1, (t) => isAssignment(t) || isWord(t, 'FOR')) + 1;
  else {
    // `lt`, `:lt` or `lt[1]`
    const name = tokens[0]?.text === ':' ? 1 : 0;
    const end = tokens[name + 1]?.text === '[' ? closeOfIndex(tokens, name + 1) + 1 : name + 1;
    if (tokens[end] && isAssignment(tokens[end])) from = end + 1;
  }
  if (from > 0 && QUERY.has(verbAt(tokens, from))) return from;
  const verb = verbAt(tokens, 0);
  return verb === 'CALL' || verb === 'DO'
    ? `SAP HANA gives no estimates for ${verb}. Explain the queries of the body instead: put the cursor into one.`
    : noPlan;
}

/** The index of the `]` that closes the `[` at `open`, or `-1`. */
function closeOfIndex(tokens: readonly Token[], open: number): number {
  let depth = 0;
  for (let i = open; i < tokens.length; i++) {
    if (tokens[i].text === '[') depth++;
    else if (tokens[i].text === ']' && --depth === 0) return i;
  }
  return -1;
}

/** The index behind a variable that starts at `at`, with its field and its index: `:row.field`, `:array[1]`. */
function endOfVariable(tokens: readonly Token[], at: number): number {
  let end = tokens[at].text === ':' ? at + 2 : at + 1;
  for (;;) {
    if (tokens[end]?.text === '.' && isName(tokens[end + 1])) end += 2;
    else if (tokens[end]?.text === '[' && closeOfIndex(tokens, end) > 0) end = closeOfIndex(tokens, end) + 1;
    else return end;
  }
}

/** A variable at `at` stands for a table: after `FROM` and the like, also later in the list of the `FROM`. */
function isTable(tokens: readonly Token[], at: number): boolean {
  const before = tokens[at - 1];
  if (isWord(before, ...BEFORE_TABLE)) return true;
  if (!isWord(before, 'FROM') && before?.text !== ',') return false;
  let depth = 0;
  let isList = false;
  for (let i = at - 1; i >= 0; i--) {
    const t = tokens[i];
    if (t.text === ')') depth++;
    else if (t.text === '(' && depth-- === 0) return false;
    if (depth || t.type !== 'word') continue;
    // `TRIM(' ' FROM :x)` has no SELECT
    if (isList && isWord(t, 'SELECT', 'DELETE')) return true;
    if (isWord(t, 'FROM')) isList = true;
    else if (!isList && OTHER_LISTS.has(up(t))) return false;
  }
  return false;
}

/** `text` with the variables as `?`, without `INTO`, and with every character at its place. */
function withoutVariables(text: string, tokens: readonly Token[]): { readonly sent: string } | { readonly problem: string } {
  const offset = tokens[0].start;
  let sent = text;
  const replace = (from: number, to: number, by: string): void => {
    const [start, end] = [tokens[from].start - offset, tokens[to - 1].end - offset];
    sent = sent.slice(0, start) + by + sent.slice(start + by.length, end).replace(/[^\r\n]/g, ' ') + sent.slice(end);
  };
  const into = QUERY.has(verbAt(tokens, 0)) ? findOutside(tokens, 0, (t) => isWord(t, 'INTO')) : -1;
  const intoEnd = into < 0 ? -1 : findOutside(tokens, into, (t) => isWord(t, 'FROM'));
  if (into >= 0) replace(isWord(tokens[into - 1], 'COLLECT') ? into - 2 : into, intoEnd < 0 ? tokens.length : intoEnd, '');
  for (let i = 0; i < tokens.length; i++) {
    if (i === into) i = intoEnd;
    if (i < 0) break;
    const { type, text: word, end } = tokens[i];
    const isQuoted = word === ':' && tokens[i + 1]?.type === 'qident' && tokens[i + 1].start === end;
    if (type !== 'var' && type !== 'sysvar' && !isQuoted) continue;
    if (isTable(tokens, i)) {
      const name = isQuoted ? `:${tokens[i + 1].text}` : word;
      return { problem: `${name} is a table variable, which has its rows only while the routine runs. Explain the query that fills it, or one without it.` };
    }
    const next = endOfVariable(tokens, i);
    replace(i, next, '?');
    i = next - 1;
  }
  return { sent };
}

/** The statement of `tokens` as it is explained. */
function explained(text: string, tokens: readonly Token[]): RunStatement | string {
  const from = startOf(text, tokens);
  if (typeof from === 'string') return from;
  const part = tokens.slice(from);
  const { start } = part[0];
  const { end } = part[part.length - 1];
  const own = text.slice(start, end);
  const read = withoutVariables(own, part);
  // it reads nothing and changes nothing, so nobody has to be asked, and `?` needs no value
  return 'problem' in read ? read.problem : { text: own, start, end, kind: 'read', verb: verbAt(part, 0), placeholders: [], sent: read.sent };
}

/** A statement that is sent has a `?`, whose value the database does not know. */
export const hasUnknowns = (sql: string): boolean => readStructure(sql, LANGUAGE).code.some(({ type }) => type === 'param');

/** Whether a file of the language has statements to explain without a selection. */
export const hasStatements = (languageId: string): boolean => languageId === LANGUAGE || BODY_LANGUAGES.has(languageId);

const only = (found: RunStatement | string): ToExplain => (typeof found === 'string' ? { statements: [], problems: [found] } : { statements: [found], problems: [] });

/** What to explain for a cursor at `offset`. */
export function explainAt(text: string, offset: number, languageId: string): ToExplain {
  const { code, simple } = readStructure(text, languageId);
  const tokensOf = ({ start, end }: { readonly start: number; readonly end: number }): Token[] => code.filter((t) => t.start >= start && t.end <= end);
  // the same statement that would run
  const outer = languageId === LANGUAGE ? statementAt(text, offset) : undefined;
  const whole = typeof outer === 'object' ? explained(text, tokensOf(outer)) : undefined;
  if (typeof whole === 'object') return only(whole);
  // else the one of the body
  const ranges = simple.map(([a, b]) => ({ start: code[a].start, end: code[b - 1].end })).sort((a, b) => a.start - b.start);
  const inner = nearest(ranges, text, offset);
  const isNext = inner !== undefined && inner.start > offset && code.some((t) => t.start >= offset && t.end <= inner.start);
  if (inner && !isNext) return only(explained(text, tokensOf(inner)));
  return only(whole ?? 'there is no statement at the cursor.');
}

/** What to explain of a selected text. */
export function explainSelected(text: string): ToExplain {
  const { code, simple } = readStructure(text, LANGUAGE);
  const ranges = simple.map(([a, b]) => code.slice(a, b));
  const covered = ranges.reduce((sum, { length }) => sum + length, 0) + code.filter((t) => t.text === ';').length;
  // a part of a body has statements that stand in no file alone
  if (covered < code.length && !code.some((t) => isWord(t, 'BEGIN'))) {
    ranges.length = 0;
    for (let from = 0, at = 0; at <= code.length; at++) {
      if (at < code.length && code[at].text !== ';') continue;
      if (at > from) ranges.push(code.slice(from, at));
      from = at + 1;
    }
  }
  const found = ranges.filter(({ length }) => length).map((tokens) => explained(text, tokens));
  return {
    statements: found.filter((one) => typeof one === 'object'),
    problems: found.length ? found.filter((one) => typeof one === 'string') : ['the selection has no statement.'],
  };
}
