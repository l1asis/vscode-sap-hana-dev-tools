/**
 * The input parameters of calculation views where a query passes them: `FROM "app::CV" (PLACEHOLDER."$$P$$" => 1)` and
 * the older `('PLACEHOLDER' = ('$$P$$', '1'))`. Completion, hover and the place of the definition
 * (docs/specs/diagnostics/workspace-index.md §6.13). Pure TypeScript, no VS Code dependency.
 */
import { referenceText, type IndexedInputParameter, type IndexedObject, type SchemaIndex } from '../analyzer/schema-index';
import { codeTokens, isName, readName, up } from '../analyzer/schema-tokens';
import { readSqlNames } from '../analyzer/sql-names';
import type { Token } from '../formatter/tokenizer';
import type { WorkspaceCompletion, WorkspaceHover } from './workspace-intellisense';

// ---- the argument list ---------------------------------------------------------------------------------------------

/** The index of the `(` that is open at the token `k`, or `-1`. */
function openBefore(code: readonly Token[], k: number): number {
  let depth = 0;
  for (let i = k - 1; i >= 0 && code[i].text !== ';'; i--) {
    if (code[i].text === ')') depth++;
    else if (code[i].text === '(' && depth-- === 0) return i;
  }
  return -1;
}

/** The view with input parameters that a query reads right before the `(` at `open`. */
function viewBefore(code: readonly Token[], open: number, index: SchemaIndex): IndexedObject | undefined {
  let first = open - 1;
  // `app.views::CV` without quotes
  if (code[first]?.type === 'sysvar') first--;
  while (code[first - 1]?.text === '.' && isName(code[first - 2])) first -= 2;
  const name = readName(code, first);
  if (!name || name.next !== open) return undefined;
  const view = index.resolve({ ...(name.schema !== undefined ? { schema: name.schema } : {}), name: name.full })?.object;
  if (!view?.inputParameters) return undefined;
  // `INSERT INTO cv (`, `CREATE VIEW cv (`, `WITH cv (`: a list of columns
  const last = code[open - 1];
  const read = readSqlNames(code).objects.some((o) => o.access === 'read' && o.role === 'table-function' && o.tokens[o.tokens.length - 1] === last);
  return read ? view : undefined;
}

/** `PLACEHOLDER . "$$P$$"` with the name at the token `k`. */
const isNamed = (code: readonly Token[], k: number): boolean => code[k]?.type === 'qident' && code[k - 1]?.text === '.' && up(code[k - 2]) === 'PLACEHOLDER';

/** `'PLACEHOLDER' = ( '$$P$$'` with the name, or the place for it, at the token `k`. */
const isOlderPlace = (code: readonly Token[], k: number): boolean =>
  code[k - 1]?.text === '(' && code[k - 2]?.text === '=' && code[k - 3]?.type === 'string' && /^'PLACEHOLDER'$/i.test(code[k - 3].text);

/** The name between the quotes and the `$$` of a token, or `undefined`. */
function nameIn(token: Token): string | undefined {
  const quote = token.text[0];
  const name = /^.\$\$([^]+)\$\$.$/.exec(token.text)?.[1];
  return name?.split(quote + quote).join(quote);
}

/** The names that the argument list after the `(` at `open` passes, and whether it has an argument of the older form. */
function passedIn(code: readonly Token[], open: number): { readonly names: ReadonlySet<string>; readonly older: boolean } {
  const names = new Set<string>();
  let older = false;
  let depth = 0;
  for (let i = open; i < code.length && code[i].text !== ';'; i++) {
    if (code[i].text === '(') depth++;
    else if (code[i].text === ')' && --depth === 0) break;
    const olderName = depth === 2 && isOlderPlace(code, i);
    if (olderName) older = true;
    if (!olderName && !(depth === 1 && isNamed(code, i))) continue;
    const name = nameIn(code[i]);
    if (name !== undefined) names.add(name);
  }
  return { names, older };
}

// ---- cards ---------------------------------------------------------------------------------------------------------

const quoted = (name: string, quote: string): string => `${quote}$$${name.split(quote).join(quote + quote)}$$${quote}`;

const LANGUAGES: Readonly<Record<string, string>> = { SQL: 'SQL expression', COLUMN_ENGINE: 'column engine expression' };

/** What the file states about a parameter: `mandatory, default 2026`. */
export function factsOf({ mandatory, defaultValue, derivedFrom, multiple }: IndexedInputParameter): string {
  const expression = defaultValue?.expression;
  return [
    ...(mandatory ? ['mandatory'] : []),
    ...(defaultValue ? [`default ${defaultValue.text.replace(/\s+/g, ' ')}${expression !== undefined ? ` (${LANGUAGES[expression] ?? 'expression'})` : ''}`] : []),
    ...(derivedFrom !== undefined ? [`derived from ${derivedFrom}`] : []),
    ...(multiple ? ['multiple values'] : []),
  ].join(', ');
}

/** `PLACEHOLDER."$$P$$" NVARCHAR(4)  -- mandatory`. */
function parameterLine(p: IndexedInputParameter): string {
  const facts = factsOf(p);
  return `PLACEHOLDER.${quoted(p.name, '"')}${p.type ? ` ${p.type}` : ''}${facts ? `  -- ${facts}` : ''}`;
}

const codeBlock = (lines: readonly string[]): string => `\`\`\`sql\n${lines.join('\n')}\n\`\`\``;

/** The input parameters in the card of a view; `undefined` without one. */
export function inputParameterBlock(o: IndexedObject): string | undefined {
  return o.inputParameters && codeBlock(o.inputParameters.map(parameterLine));
}

const parameterCard = (index: SchemaIndex, view: IndexedObject, p: IndexedInputParameter): string =>
  [codeBlock([parameterLine(p)]), `_Input parameter of ${referenceText(index, view)}_ · \`${view.path}\``].join('\n\n');

// ---- hover and definition ------------------------------------------------------------------------------------------

export interface InputParameterTarget {
  readonly view: IndexedObject;
  readonly parameter: IndexedInputParameter;
  readonly start: number;
  readonly end: number;
}

/** The input parameter whose name is under `offset`, in either form, or `null`. */
export function inputParameterAt(text: string, offset: number, index: SchemaIndex): InputParameterTarget | null {
  if (!text.includes('$$')) return null;
  const code = codeTokens(text);
  const k = code.findIndex((t) => t.start <= offset && offset <= t.end && (t.type === 'qident' || t.type === 'string'));
  if (k < 0) return null;
  const named = isNamed(code, k);
  if (!named && !(code[k].type === 'string' && isOlderPlace(code, k))) return null;
  const name = nameIn(code[k]);
  if (name === undefined) return null;
  const view = viewBefore(code, openBefore(code, named ? k - 2 : k - 3), index);
  const parameter = view?.inputParameters?.find((p) => p.name === name);
  return view && parameter ? { view, parameter, start: code[k].start, end: code[k].end } : null;
}

export function inputParameterHover(text: string, offset: number, index: SchemaIndex): WorkspaceHover | null {
  const target = inputParameterAt(text, offset, index);
  return target && { markdown: parameterCard(index, target.view, target.parameter), start: target.start, end: target.end };
}

// ---- completion ----------------------------------------------------------------------------------------------------

/**
 * The input parameters that the argument list at `offset` does not pass yet, or `null` when the position takes none.
 * `quote`: that of the name or string the cursor is in. `cased`: writes a keyword in the letter case of the user.
 */
export function inputParameterCompletions(
  text: string,
  offset: number,
  index: SchemaIndex,
  quote: '"' | "'" | '',
  cased: (keyword: string) => string
): WorkspaceCompletion[] | null {
  const word = /[A-Za-z0-9_$#]*$/.exec(text.slice(0, offset))![0];
  const start = quote ? text.lastIndexOf(quote, offset - 1) : offset - word.length;
  if (start < 0) return null;
  const typed = text.slice(start + quote.length, offset).toUpperCase();
  // the rest of the name: up to its closing quote, when the text has one
  const rest = /^([A-Za-z0-9_$#]*)(["']?)/.exec(text.slice(offset))!;
  const end = quote ? (rest[2] === quote ? offset + rest[0].length : offset) : offset;

  // without the name at the cursor, so that an open quote does not hide what follows
  const code = codeTokens(text.slice(0, start) + ' '.repeat(end - start) + text.slice(end));
  const found = code.findIndex((t) => t.start >= start);
  const k = found < 0 ? code.length : found;
  const startsArgument = (i: number): boolean => code[i - 1]?.text === '(' || code[i - 1]?.text === ',';

  let open: number;
  let whole = false;
  if (quote === "'") {
    if (!isOlderPlace(code, k)) return null;
    open = openBefore(code, k - 3);
  } else if (code[k - 1]?.text === '.' && up(code[k - 2]) === 'PLACEHOLDER' && startsArgument(k - 2)) {
    if (!quote && rest[1]) return null;
    open = openBefore(code, k - 2);
  } else {
    if (quote || !startsArgument(k) || /^[A-Za-z0-9_$#."']/.test(text.slice(offset))) return null;
    open = openBefore(code, k);
    whole = true;
  }
  const view = open < 0 ? undefined : viewBefore(code, open, index);
  if (!view) return null;
  const { names, older } = passedIn(code, open);
  if (whole && older) return null;

  const arrow = whole && !/^\s*=>/.test(text.slice(end)) ? ' => ' : '';
  const items = view.inputParameters!.flatMap((p): WorkspaceCompletion[] => {
    const written = quoted(p.name, quote || '"');
    const label = whole ? `${cased('PLACEHOLDER')}.${written}` : written;
    if (names.has(p.name) || ![p.name, `$$${p.name}`, label].some((s) => s.toUpperCase().startsWith(typed))) return [];
    return [
      {
        label,
        insertText: label + arrow,
        filterText: whole ? `${p.name} ${label}` : quote ? written : `$$${p.name}`,
        kind: 'variable',
        detail: [p.type, factsOf(p)].filter(Boolean).join(' · '),
        documentation: parameterCard(index, view, p),
        replaceStart: start,
        replaceEnd: end,
      },
    ];
  });
  return items.length > 0 ? items : null;
}
