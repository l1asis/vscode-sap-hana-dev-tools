/**
 * XSDS entity calls and what they are bound to (`docs/specs/diagnostics/xsjs-language-service.md` §9.2, §9.4).
 * Pure: no `vscode` import, and no index. The lookup of the objects is in `entity-intellisense.ts`.
 *
 * `$importEntity("<namespace>", "<contexts>.<entity>")` imports a CDS entity, `$defineEntity("<name>", "<table>")`
 * maps a catalog table. Both give an entity constructor, whose methods give instances.
 */
import { scanJsTokens, type JsToken } from './js-view';

export type EntityCallKind = 'import' | 'define';

const CALLS: ReadonlyMap<string, EntityCallKind> = new Map([
  ['$importEntity', 'import'],
  ['$defineEntity', 'define'],
]);

/** Options that give the fields other names than the columns, or leave fields out (§9.1). */
const FIELD_OPTIONS = new Set(['$renameFields', '$renameColumns', '$ignoreFields', '$ignoreColumns']);

// ---- strings (§9.2 rule 2) -----------------------------------------------------------------------------------------

const isString = (t: JsToken | undefined): t is JsToken & { readonly kind: 'literal' } => t?.kind === 'literal' && (t.text[0] === '"' || t.text[0] === "'");

const ESCAPES: Readonly<Record<string, string>> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', '0': '\0' };

/** The value of a string literal up to `limit` (an offset of the text), without its quotes and escapes. */
function decode(t: JsToken, limit = Infinity): { value: string; closed: boolean; contentEnd: number } {
  let value = '';
  let i = 1;
  while (i < t.text.length) {
    const ch = t.text[i];
    if (ch === t.text[0]) return { value, closed: true, contentEnd: t.start + i };
    let length = 1;
    let char = ch;
    if (ch === '\\') {
      const hex = /^\\(?:x([0-9a-fA-F]{2})|u([0-9a-fA-F]{4}))/.exec(t.text.slice(i, i + 6));
      const next = t.text[i + 1] ?? '';
      length = hex ? hex[0].length : next === '\r' && t.text[i + 2] === '\n' ? 3 : 2;
      char = hex ? String.fromCharCode(parseInt(hex[1] ?? hex[2], 16)) : /[\r\n]/.test(next) ? '' : (ESCAPES[next] ?? next);
    }
    if (t.start + i + length <= limit) value += char;
    i += length;
  }
  return { value, closed: false, contentEnd: t.end };
}

/** `text` inside a string literal with the quote character `quote`. */
export function encodeString(text: string, quote: string): string {
  return text.replace(/["'\\]/g, (ch) => (ch === '\\' || ch === quote ? `\\${ch}` : ch));
}

/** The table of `$defineEntity`: `[<schema>.]<name>`, each part a SQL name (§9.2 rule 4). */
export const TABLE_NAME = /^\s*(?:("(?:[^"]|"")+"|[A-Za-z_][\w$#]*)\s*\.\s*)?("(?:[^"]|"")+"|[A-Za-z_][\w$#]*)\s*$/;

/** A string argument: one literal, or several joined with `+`. */
export interface StringArgument {
  readonly value: string;
  /** The contents of each literal, inside the quotes. */
  readonly ranges: readonly (readonly [number, number])[];
}

/** The string argument whose first literal is at `k`, with the index of the token after it. */
function stringArgument(tokens: readonly JsToken[], k: number): { argument: StringArgument; next: number } | undefined {
  let value = '';
  const ranges: [number, number][] = [];
  for (let i = k; ; i += 2) {
    const t = tokens[i];
    if (!isString(t)) return undefined;
    const { value: part, closed, contentEnd } = decode(t);
    if (!closed) return undefined;
    value += part;
    ranges.push([t.start + 1, contentEnd]);
    if (tokens[i + 1]?.text !== '+') return { argument: { value, ranges }, next: i + 1 };
  }
}

// ---- calls (§9.2) --------------------------------------------------------------------------------------------------

export interface EntityCall {
  readonly kind: EntityCallKind;
  /** The namespace of `$importEntity`, the entity name of `$defineEntity`. */
  readonly first: StringArgument;
  /** The path of the CDS entity, or the table. */
  readonly second: StringArgument;
  /** `false` when the options rename fields, leave some out, or cannot be read (§9.4 rule 6). */
  readonly fieldsKnown: boolean;
  /** Token indexes: the first token of the receiver, and the `)`. */
  readonly start: number;
  readonly end: number;
}

const CLOSERS: Readonly<Record<string, string>> = { '(': ')', '[': ']', '{': '}' };
const isOpener = (t: JsToken | undefined): boolean => t?.kind === 'punct' && t.text in CLOSERS;
const isCloser = (t: JsToken | undefined): boolean => t?.kind === 'punct' && (t.text === ')' || t.text === ']' || t.text === '}');

/** The index of the bracket that closes the one at `k`, or -1. */
function closerOf(tokens: readonly JsToken[], k: number): number {
  let depth = 0;
  for (let i = k; i < tokens.length; i++) {
    if (isOpener(tokens[i])) depth++;
    else if (isCloser(tokens[i]) && --depth === 0) return i;
  }
  return -1;
}

/** The index of the bracket that the one at `k` closes, or -1. */
function openerOf(tokens: readonly JsToken[], k: number): number {
  let depth = 0;
  for (let i = k; i >= 0; i--) {
    if (isCloser(tokens[i])) depth++;
    else if (isOpener(tokens[i]) && --depth === 0) return i;
  }
  return -1;
}

/** The first token of the member chain `a.b(…)[…].c` that ends with the token `k`, or -1. */
function chainStart(tokens: readonly JsToken[], k: number): number {
  let i = k;
  while (i >= 0) {
    if (tokens[i].text === ')' || tokens[i].text === ']') i = openerOf(tokens, i) - 1;
    else if (tokens[i].kind !== 'word') return -1;
    else if (tokens[i - 1]?.text === '.') i -= 2;
    else return i;
  }
  return -1;
}

/** The start of each argument of the call whose `(` is at `open`, and its `)`. */
function argumentsOf(tokens: readonly JsToken[], open: number): { starts: number[]; end: number } | undefined {
  const end = closerOf(tokens, open);
  if (end < 0) return undefined;
  const starts = open + 1 < end ? [open + 1] : [];
  for (let i = open + 1; i < end; i++) {
    if (isOpener(tokens[i])) i = closerOf(tokens, i);
    else if (tokens[i].text === ',' && i + 1 < end) starts.push(i + 1);
  }
  return { starts, end };
}

/** Whether the options from `start` to `end` leave the fields their column names. */
function keepsFields(tokens: readonly JsToken[], start: number, end: number): boolean {
  if (tokens[start].text !== '{') return false;
  return !tokens.slice(start, end).some((t) => FIELD_OPTIONS.has(isString(t) ? decode(t).value : t.text));
}

/** Every call of `$importEntity` and `$defineEntity` that names its object in strings, in text order. */
export function findEntityCalls(tokens: readonly JsToken[]): EntityCall[] {
  const found: EntityCall[] = [];
  for (let k = 0; k < tokens.length; k++) {
    const kind = tokens[k].kind === 'word' ? CALLS.get(tokens[k].text) : undefined;
    if (!kind || tokens[k + 1]?.text !== '(') continue;
    const args = argumentsOf(tokens, k + 1);
    const first = stringArgument(tokens, k + 2);
    if (!args || !first || tokens[first.next]?.text !== ',') continue;
    const second = stringArgument(tokens, first.next + 1);
    if (!second || (tokens[second.next]?.text !== ',' && second.next !== args.end)) continue;
    const start = chainStart(tokens, k);
    found.push({
      kind,
      first: first.argument,
      second: second.argument,
      fieldsKnown: args.starts.length < 4 || keepsFields(tokens, args.starts[3], args.end),
      start: start < 0 ? k : start,
      end: args.end,
    });
  }
  return found;
}

/** The call and the literal of it that `offset` is in, for hover and definition (§9.3). */
export function entityStringAt(calls: readonly EntityCall[], offset: number): { call: EntityCall; start: number; end: number } | undefined {
  for (const call of calls) {
    // the first argument of `$defineEntity` is a free name
    for (const argument of call.kind === 'import' ? [call.first, call.second] : [call.second]) {
      const range = argument.ranges.find(([s, e]) => offset >= s && offset <= e);
      if (range) return { call, start: range[0], end: range[1] };
    }
  }
  return undefined;
}

/** A string at the cursor that takes the name of a database object (§9.3). */
export interface EntityStringPrompt {
  readonly kind: 'namespace' | 'entity' | 'table';
  /** `entity`: the namespace of the first argument. */
  readonly namespace?: string;
  /** The value of the literals before this one. */
  readonly head: string;
  /** The value of this literal up to the cursor. */
  readonly typed: string;
  readonly quote: string;
  /** The contents of the literal; `end` is the cursor when it has no closing quote. */
  readonly start: number;
  readonly end: number;
}

export function entityPromptAt(tokens: readonly JsToken[], offset: number): EntityStringPrompt | undefined {
  const k = tokens.findIndex((t) => t.end >= offset);
  const t = tokens[k];
  if (!isString(t) || offset <= t.start) return undefined;
  const { closed, contentEnd } = decode(t);
  if (closed && offset > contentEnd) return undefined;

  let head = '';
  let first = k;
  while (tokens[first - 1]?.text === '+' && isString(tokens[first - 2])) {
    first -= 2;
    head = decode(tokens[first]).value + head;
  }
  const at = { head, typed: decode(t, offset).value, quote: t.text[0], start: t.start + 1, end: closed ? contentEnd : offset };
  const calleeBefore = (open: number): EntityCallKind | undefined => (tokens[open]?.text === '(' ? CALLS.get(tokens[open - 1]?.text) : undefined);
  if (calleeBefore(first - 1) === 'import') return { kind: 'namespace', ...at };
  if (tokens[first - 1]?.text !== ',') return undefined;

  let start = first - 2;
  while (isString(tokens[start]) && tokens[start - 1]?.text === '+') start -= 2;
  const argument = stringArgument(tokens, start);
  const kind = argument?.next === first - 1 ? calleeBefore(start - 1) : undefined;
  if (!argument || !kind) return undefined;
  return kind === 'import' ? { kind: 'entity', namespace: argument.argument.value, ...at } : { kind: 'table', ...at };
}

// ---- values (§9.4) -------------------------------------------------------------------------------------------------

/** A step from an entity to one of its fields. */
export interface FieldStep {
  readonly name: string;
  /** `[…]` follows the name: an element of an association to several instances. */
  readonly indexed: boolean;
}

/** An entity constructor, an instance of it or an array of instances, and the fields passed from there. */
interface EntityValue {
  readonly call: EntityCall;
  readonly type: 'constructor' | 'instance' | 'list';
  readonly steps: readonly FieldStep[];
}

/** The field at a position: `<receiver>.<name>` with the entity behind the receiver. */
export interface FieldAccess {
  readonly call: EntityCall;
  /** `false` on the constructor, where an association needs no index. */
  readonly instance: boolean;
  readonly steps: readonly FieldStep[];
  /** The name typed so far or under the cursor; `''` right after the `.`. */
  readonly name: string;
  readonly start: number;
  readonly end: number;
}

/** The methods of a constructor that give an instance or several. */
const CONSTRUCTOR_RESULTS: ReadonlyMap<string, EntityValue['type']> = new Map([
  ['$get', 'instance'],
  ['$find', 'instance'],
  ['$build', 'instance'],
  ['$findAll', 'list'],
]);

/** The most variables that a value is followed through. */
const MAX_VARIABLES = 8;

class EntityValues {
  private readonly calls: ReadonlyMap<number, EntityCall>;
  /** Name -> the token indexes of the values that it is assigned, in text order. */
  private readonly assigned = new Map<string, number[]>();

  constructor(private readonly tokens: readonly JsToken[], calls: readonly EntityCall[]) {
    this.calls = new Map(calls.map((c) => [c.start, c]));
    for (let k = 1; k + 1 < tokens.length; k++) {
      if (tokens[k].text !== '=' || tokens[k + 1].text === '=' || tokens[k + 1].text === '>') continue;
      const name = tokens[k - 1];
      if (name.kind !== 'word' || tokens[k - 2]?.text === '.') continue;
      const list = this.assigned.get(name.text);
      if (list) list.push(k + 1);
      else this.assigned.set(name.text, [k + 1]);
    }
  }

  /** The value of the variable `name` at the token `at`: that of the last assignment before it, else of the first. */
  private variable(name: string, at: number, depth: number): EntityValue | undefined {
    const list = this.assigned.get(name);
    if (!list || depth >= MAX_VARIABLES) return undefined;
    const start = list.filter((k) => k < at).pop() ?? list[0];
    const read = this.read(start, Infinity, depth + 1);
    const next = read && this.tokens[read.next];
    // an operand of a longer expression is not the value; a word starts the next statement
    if (next && !(next.kind === 'word' ? !/^(?:in|instanceof)$/.test(next.text) : /^[;,)}|]$/.test(next.text))) return undefined;
    return read?.value;
  }

  /** The value of the expression that starts at the token `k` and ends before `stop` at the latest, and the index of the token after it. */
  read(k: number, stop = Infinity, depth = 0): { value: EntityValue; next: number } | undefined {
    const { tokens } = this;
    let i = k;
    while (tokens[i]?.text === 'await') i++;
    const isNew = tokens[i]?.text === 'new';
    if (isNew) i++;

    const call = this.calls.get(i);
    let value: EntityValue | undefined;
    if (call) {
      value = { call, type: 'constructor', steps: [] };
      i = call.end + 1;
    } else if (tokens[i]?.kind === 'word') {
      value = this.variable(tokens[i].text, i, depth);
      i++;
    }
    if (!value) return undefined;
    if (isNew) {
      if (value.type !== 'constructor' || value.steps.length > 0) return undefined;
      value = { ...value, type: 'instance' };
      if (tokens[i]?.text === '(') {
        i = closerOf(tokens, i) + 1;
        if (i === 0) return undefined;
      }
    }

    for (;;) {
      const t = tokens[i];
      if (i < stop && t?.text === '.' && tokens[i + 1]?.kind === 'word') {
        const name = tokens[i + 1].text;
        if (tokens[i + 2]?.text === '(') {
          const type: EntityValue['type'] | undefined =
            value.steps.length > 0 ? undefined : value.type === 'constructor' ? CONSTRUCTOR_RESULTS.get(name) : value.type === 'instance' && name === '$clone' ? 'instance' : undefined;
          const end = closerOf(tokens, i + 2);
          if (!type || end < 0) return undefined;
          value = { ...value, type };
          i = end + 1;
        } else {
          if (value.type === 'list') return undefined;
          value = { ...value, steps: [...value.steps, { name, indexed: false }] };
          i += 2;
        }
      } else if (i < stop && t?.text === '[') {
        const end = closerOf(tokens, i);
        const last: FieldStep | undefined = value.steps[value.steps.length - 1];
        if (end < 0) return undefined;
        if (value.type === 'list') value = { ...value, type: 'instance' };
        else if (end === i + 2 && isString(tokens[i + 1])) value = { ...value, steps: [...value.steps, { name: decode(tokens[i + 1]).value, indexed: false }] };
        else if (last && !last.indexed) value = { ...value, steps: [...value.steps.slice(0, -1), { ...last, indexed: true }] };
        else return undefined;
        i = end + 1;
      } else return { value, next: i };
    }
  }
}

/** The field access at `offset` (§9.4): right after the `.`, or on the name. */
export function fieldAccessAt(text: string, offset: number, tokens: readonly JsToken[] = scanJsTokens(text), calls = findEntityCalls(tokens)): FieldAccess | undefined {
  if (calls.length === 0) return undefined;
  const named = tokens.findIndex((t) => t.kind === 'word' && t.start <= offset && offset <= t.end);
  let dot = named - 1;
  if (named < 0) {
    const after = tokens.findIndex((t) => t.end > offset);
    dot = (after < 0 ? tokens.length : after) - 1;
    // a comment between the dot and the cursor is no white space
    if (dot >= 0 && text.slice(tokens[dot].end, offset).trim() !== '') return undefined;
  }
  if (tokens[dot]?.text !== '.') return undefined;
  let start = chainStart(tokens, dot - 1);
  if (start < 0) return undefined;
  if (tokens[start - 1]?.text === 'new') start--;
  const read = new EntityValues(tokens, calls).read(start, dot);
  if (read?.next !== dot || read.value.type === 'list') return undefined;
  const { value } = read;
  const member = named >= 0 ? tokens[named] : undefined;
  return {
    call: value.call,
    instance: value.type === 'instance',
    steps: value.steps,
    name: member?.text ?? '',
    start: member?.start ?? offset,
    end: member?.end ?? offset,
  };
}
