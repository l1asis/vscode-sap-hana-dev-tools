/**
 * XSDS entity calls and what they are bound to (`docs/specs/diagnostics/xsjs-language-service.md` §9.2, §9.4).
 * Pure: no `vscode` import, and no index. The lookup of the objects is in `entity-intellisense.ts`.
 *
 * `$importEntity("<namespace>", "<contexts>.<entity>")` imports a CDS entity, `$defineEntity("<name>", "<table>")`
 * maps a catalog table, `$getEntity("<name>")` finds an entity by its name. All give an entity constructor, whose
 * methods give instances and queries.
 */
import { scanJsTokens, type JsToken } from './js-view';

export type EntityCallKind = 'import' | 'define' | 'get';

const CALLS: ReadonlyMap<string, EntityCallKind> = new Map([
  ['$importEntity', 'import'],
  ['$defineEntity', 'define'],
  ['$getEntity', 'get'],
]);

/** Options that give the fields other names than the columns, or leave fields out (§9.1). */
const FIELD_OPTIONS = new Set(['$renameFields', '$renameColumns', '$ignoreFields', '$ignoreColumns']);

/** The keys of an `$association` object that give several instances (§9.4.1 rule 3). */
const SEVERAL_KEYS = new Set(['$viaBacklink', '$viaEntity', '$viaTable', '$on']);

/** The keys whose string value names an entity or a table (§9.2 rules 5 and 6). */
const NAME_KEYS: ReadonlyMap<string, EntityNameString['kind']> = new Map([
  ['$entity', 'name'],
  ['$viaEntity', 'name'],
  ['$viaTable', 'table'],
]);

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

// ---- brackets and object literals ----------------------------------------------------------------------------------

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

/** The index of the bracket that holds the token `k`, or -1. */
function enclosingOpener(tokens: readonly JsToken[], k: number): number {
  let depth = 0;
  for (let i = k - 1; i >= 0; i--) {
    if (isCloser(tokens[i])) depth++;
    else if (isOpener(tokens[i]) && depth-- === 0) return i;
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

/** The name of a key: a word, or a closed string in quotes. */
function keyName(t: JsToken | undefined): string | undefined {
  if (t?.kind === 'word') return t.text;
  if (!isString(t)) return undefined;
  const { value, closed } = decode(t);
  return closed ? value : undefined;
}

/** The index of the `,` or closer after the value that starts at `k`, at the depth of `k`. */
function valueEnd(tokens: readonly JsToken[], k: number): number {
  let i = k;
  while (i < tokens.length && tokens[i].text !== ',' && !isCloser(tokens[i])) {
    if (!isOpener(tokens[i])) i++;
    else {
      const close = closerOf(tokens, i);
      if (close < 0) return tokens.length;
      i = close + 1;
    }
  }
  return i;
}

/** A property of an object literal: `<key>: <value>`, or a key alone (`{ id }`). */
interface Property {
  readonly key: string;
  /** Token indexes: the key, the first token of the value (-1 for a key alone), and the `,` or `}` after it. */
  readonly token: number;
  readonly value: number;
  readonly end: number;
}

/** The properties of the object literal whose `{` is at `open`; one without its `}` is read to the end. */
function propertiesOf(tokens: readonly JsToken[], open: number): Property[] {
  const out: Property[] = [];
  for (let i = open + 1; i < tokens.length && !isCloser(tokens[i]); ) {
    const key = keyName(tokens[i]);
    const value = key !== undefined && tokens[i + 1]?.text === ':' ? i + 2 : -1;
    const end = valueEnd(tokens, value >= 0 ? value : i);
    if (key !== undefined && (value >= 0 || end === i + 1)) out.push({ key, token: i, value, end });
    i = tokens[end]?.text === ',' ? end + 1 : end;
  }
  return out;
}

/** The properties of the object literal at `k`, or none when there is none. */
const objectAt = (tokens: readonly JsToken[], k: number | undefined): Property[] => (k !== undefined && tokens[k]?.text === '{' ? propertiesOf(tokens, k) : []);

// ---- calls (§9.2) --------------------------------------------------------------------------------------------------

/** An association that `<fields>` adds (§9.4.1). */
export interface AddedAssociation {
  readonly name: string;
  /** The key in `<fields>`. */
  readonly start: number;
  readonly end: number;
  readonly several: boolean;
  /** The value of `$entity`: an entity call of the file, or an entity name. */
  readonly target?: { readonly call: EntityCall } | { readonly name: string };
}

export interface EntityCall {
  readonly kind: EntityCallKind;
  /** The namespace of `$importEntity`, the entity name of `$defineEntity`, the name of `$getEntity`. */
  readonly first: StringArgument;
  /** The path of the CDS entity, or the table; `$getEntity` has none. */
  readonly second?: StringArgument;
  /** The name that `$getEntity` finds the entity by (§9.1); `$getEntity` has none. */
  readonly entityName?: string;
  /** `false` when the options rename fields, leave some out, or cannot be read (§9.4 rule 6). */
  readonly fieldsKnown: boolean;
  readonly associations: readonly AddedAssociation[];
  /** Token indexes: the first token of the receiver, and the `)`. */
  readonly start: number;
  readonly end: number;
}

/** Whether the options from `start` to `end` leave the fields their column names. */
function keepsFields(tokens: readonly JsToken[], start: number, end: number): boolean {
  if (tokens[start].text !== '{') return false;
  return !tokens.slice(start, end).some((t) => FIELD_OPTIONS.has(isString(t) ? decode(t).value : t.text));
}

/** The associations of the `<fields>` object at `k`, with the token of the value of each `$entity`. */
function addedAssociations(tokens: readonly JsToken[], k: number | undefined): { association: AddedAssociation; entity?: number }[] {
  return objectAt(tokens, k).flatMap(({ key, token, value }) => {
    const spec = objectAt(tokens, value).find((p) => p.key === '$association');
    if (!spec || tokens[spec.value]?.text !== '{') return [];
    const keys = objectAt(tokens, spec.value);
    const entity = keys.find((p) => p.key === '$entity' && p.value >= 0);
    const association: AddedAssociation = { name: key, start: tokens[token].start, end: tokens[token].end, several: keys.some((p) => SEVERAL_KEYS.has(p.key)) };
    return [{ association, entity: entity?.value }];
  });
}

/** The `$entityName` of the options at `k`, when it is a string. */
function entityNameOption(tokens: readonly JsToken[], k: number | undefined): string | undefined {
  const option = objectAt(tokens, k).find((p) => p.key === '$entityName' && p.value >= 0);
  const value = option && stringArgument(tokens, option.value);
  return value?.next === option?.end ? value?.argument.value : undefined;
}

/** Every entity call that names its object in strings, in text order. */
export function findEntityCalls(tokens: readonly JsToken[]): EntityCall[] {
  const found: EntityCall[] = [];
  const pending: { association: AddedAssociation; entity?: number }[][] = [];
  for (let k = 0; k < tokens.length; k++) {
    const kind = tokens[k].kind === 'word' ? CALLS.get(tokens[k].text) : undefined;
    if (!kind || tokens[k + 1]?.text !== '(') continue;
    const args = argumentsOf(tokens, k + 1);
    const first = stringArgument(tokens, k + 2);
    if (!args || !first) continue;
    const start = chainStart(tokens, k);
    const place = { start: start < 0 ? k : start, end: args.end };
    if (kind === 'get') {
      if (first.next !== args.end) continue;
      found.push({ kind, first: first.argument, fieldsKnown: true, associations: [], ...place });
      pending.push([]);
      continue;
    }
    if (tokens[first.next]?.text !== ',') continue;
    const second = stringArgument(tokens, first.next + 1);
    if (!second || (tokens[second.next]?.text !== ',' && second.next !== args.end)) continue;
    const added = addedAssociations(tokens, args.starts[2]);
    const entityName = kind === 'import' ? (entityNameOption(tokens, args.starts[3]) ?? `${first.argument.value}::${second.argument.value}`) : first.argument.value;
    found.push({
      kind,
      first: first.argument,
      second: second.argument,
      entityName,
      fieldsKnown: args.starts.length < 4 || keepsFields(tokens, args.starts[3], args.end),
      associations: added.map((a) => a.association),
      ...place,
    });
    pending.push(added);
  }
  // the targets may be calls further down
  const values = new EntityValues(tokens, found);
  for (const added of pending) {
    for (const { association, entity } of added) {
      if (entity === undefined) continue;
      const name = stringArgument(tokens, entity);
      const read = name ? undefined : values.read(entity);
      const target = name ? { name: name.argument.value } : read?.value.type === 'constructor' && read.value.steps.length === 0 ? { call: read.value.call } : undefined;
      if (target) (association as { target?: AddedAssociation['target'] }).target = target;
    }
  }
  return found;
}

/** A string of §9.2 rules 5 and 6: the name of an entity, or a table. */
export interface EntityNameString {
  readonly kind: 'name' | 'table';
  readonly argument: StringArgument;
}

/** The argument of each `$getEntity`, and the string value of each `$entity`, `$viaEntity` and `$viaTable` key. */
export function findEntityNames(tokens: readonly JsToken[]): EntityNameString[] {
  const out: EntityNameString[] = [];
  for (let k = 0; k + 2 < tokens.length; k++) {
    const t = tokens[k];
    let kind: EntityNameString['kind'] | undefined;
    if (t.kind === 'word' && t.text === '$getEntity' && tokens[k + 1].text === '(') kind = 'name';
    else if (tokens[k + 1].text === ':' && (tokens[k - 1]?.text === '{' || tokens[k - 1]?.text === ',')) kind = NAME_KEYS.get(keyName(t) ?? '');
    if (!kind) continue;
    const argument = stringArgument(tokens, k + 2);
    const after = argument && tokens[argument.next]?.text;
    if (argument && (kind === 'name' && t.text === '$getEntity' ? after === ')' : after === ',' || after === '}' || after === undefined)) out.push({ kind, argument: argument.argument });
  }
  return out;
}

/** The call or name string, and the literal of it, that `offset` is in, for hover and definition (§9.3). */
export function entityStringAt(
  tokens: readonly JsToken[],
  calls: readonly EntityCall[],
  offset: number
): ({ call: EntityCall; name?: undefined } | { name: EntityNameString; call?: undefined }) & { start: number; end: number } | undefined {
  const inside = (argument: StringArgument) => argument.ranges.find(([s, e]) => offset >= s && offset <= e);
  for (const call of calls) {
    // the first argument of `$defineEntity` is a free name; that of `$getEntity` is a name string
    for (const argument of call.kind === 'import' ? [call.first, call.second!] : call.kind === 'define' ? [call.second!] : []) {
      const range = inside(argument);
      if (range) return { call, start: range[0], end: range[1] };
    }
  }
  for (const name of findEntityNames(tokens)) {
    const range = inside(name.argument);
    if (range) return { name, start: range[0], end: range[1] };
  }
  return undefined;
}

/** A string at the cursor that takes the name of a database object (§9.3). */
export interface EntityStringPrompt {
  /** `name`: the full name of a CDS entity (§9.2 rule 5). */
  readonly kind: 'namespace' | 'entity' | 'table' | 'name';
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
  const callee = calleeBefore(first - 1);
  if (callee === 'import') return { kind: 'namespace', ...at };
  if (callee === 'get') return { kind: 'name', ...at };
  if (tokens[first - 1]?.text === ':') {
    const kind = tokens[first - 3]?.text === '{' || tokens[first - 3]?.text === ',' ? NAME_KEYS.get(keyName(tokens[first - 2]) ?? '') : undefined;
    return kind && { kind, ...at };
  }
  if (tokens[first - 1]?.text !== ',') return undefined;

  let start = first - 2;
  while (isString(tokens[start]) && tokens[start - 1]?.text === '+') start -= 2;
  const argument = stringArgument(tokens, start);
  const kind = argument?.next === first - 1 ? calleeBefore(start - 1) : undefined;
  if (!argument || !kind || kind === 'get') return undefined;
  return kind === 'import' ? { kind: 'entity', namespace: argument.argument.value, ...at } : { kind: 'table', ...at };
}

// ---- values (§9.4) -------------------------------------------------------------------------------------------------

/** A step from an entity to one of its fields. */
export interface FieldStep {
  readonly name: string;
  /** `[…]` follows the name: an element of an association to several instances. */
  readonly indexed: boolean;
}

/** An entity constructor, an instance of it, an array of instances or a query, and the fields passed from there. */
interface EntityValue {
  readonly call: EntityCall;
  readonly type: 'constructor' | 'instance' | 'list' | 'query';
  readonly steps: readonly FieldStep[];
}

/** The field at a position: `<receiver>.<name>` with the entity behind the receiver, or a key of an object (§9.4.2). */
export interface FieldAccess {
  readonly call: EntityCall;
  /** `false` on the constructor and in object literals, where an association needs no index. */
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
  ['$query', 'query'],
]);

/** The methods of a query that give a query (§9.1). */
const QUERY_METHODS = new Set(['$limit', '$project', '$matching', '$aggregate', '$addFields', '$defaultProject', '$order', '$where', '$distinct']);

/** The methods whose first argument is an object keyed by fields (§9.4.2 rule 1). */
const KEYED_METHODS: Readonly<Record<'constructor' | 'query', ReadonlySet<string>>> = {
  constructor: new Set(['$get', '$find', '$findAll', '$build', '$select', '$delete', '$upsert']),
  query: new Set(['$project', '$matching', '$aggregate']),
};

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

  /** The result of the method `name` of `value`, if it gives an entity value. */
  private static resultOf(value: EntityValue, name: string): EntityValue['type'] | undefined {
    if (value.steps.length > 0) return undefined;
    if (value.type === 'constructor') return CONSTRUCTOR_RESULTS.get(name);
    if (value.type === 'instance') return name === '$clone' ? 'instance' : undefined;
    return value.type === 'query' && QUERY_METHODS.has(name) ? 'query' : undefined;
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
          const type = EntityValues.resultOf(value, name);
          const end = closerOf(tokens, i + 2);
          if (!type || end < 0) return undefined;
          value = { ...value, type };
          i = end + 1;
        } else {
          if (value.type === 'list' || value.type === 'query') return undefined;
          value = { ...value, steps: [...value.steps, { name, indexed: false }] };
          i += 2;
        }
      } else if (i < stop && t?.text === '[') {
        const end = closerOf(tokens, i);
        const last: FieldStep | undefined = value.steps[value.steps.length - 1];
        if (end < 0 || value.type === 'query') return undefined;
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
  if (read?.next !== dot || read.value.type === 'list' || read.value.type === 'query') return undefined;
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

// ---- keys of object literals (§9.4.2) ------------------------------------------------------------------------------

/** A key of an object argument at a position. */
export interface KeyAccess extends FieldAccess {
  /** The key is in quotes: it has hover and definition, no completion. */
  readonly quoted: boolean;
  /** The other keys of the object. */
  readonly present: readonly string[];
}

/** The key of `key: …` whose `{` or `,` is at `sep`, and the `{` of its object; `undefined` when it is none. */
function ownerOf(tokens: readonly JsToken[], key: number): { name: string; open: number } | undefined {
  const name = keyName(tokens[key]);
  const sep = tokens[key - 1]?.text;
  if (name === undefined || (sep !== '{' && sep !== ',')) return undefined;
  const open = sep === '{' ? key - 1 : enclosingOpener(tokens, key - 1);
  return tokens[open]?.text === '{' ? { name, open } : undefined;
}

/** The key at `offset` (§9.4.2): right after the `{` or a `,` of an object argument, or on a name there. */
export function keyAccessAt(text: string, offset: number, tokens: readonly JsToken[] = scanJsTokens(text), calls = findEntityCalls(tokens)): KeyAccess | undefined {
  if (calls.length === 0) return undefined;
  const k = tokens.findIndex((t) => (t.kind === 'word' ? t.start <= offset && offset <= t.end : isString(t) && t.start < offset && offset < t.end));
  let before = k - 1;
  if (k < 0) {
    const after = tokens.findIndex((t) => t.start >= offset);
    before = (after < 0 ? tokens.length : after) - 1;
    // a comment between the `{` and the cursor is no white space
    if (before >= 0 && text.slice(tokens[before].end, offset).trim() !== '') return undefined;
  }
  const key = k >= 0 ? tokens[k] : undefined;
  if (key) {
    // a key is followed by `:`, `,` or `}`, or by nothing yet while it is typed
    const next = tokens[k + 1];
    const typed = !next || /[\r\n]/.test(text.slice(key.end, next.start));
    if (isString(key) ? next?.text !== ':' : !(typed || /^[:,}]$/.test(next.text))) return undefined;
  }
  const sep = tokens[before]?.text;
  const open = sep === '{' ? before : sep === ',' ? enclosingOpener(tokens, before) : -1;
  if (tokens[open]?.text !== '{') return undefined;

  // from the object out to the argument
  const steps: FieldStep[] = [];
  let brace = open;
  for (let guard = 0; guard < 64; guard++) {
    const p = tokens[brace - 1]?.text;
    let owner: { name: string; open: number } | undefined;
    if (p === ':') {
      owner = ownerOf(tokens, brace - 2);
      if (owner) steps.unshift({ name: owner.name, indexed: false });
    } else if (p === '[' || p === ',') {
      // an element of an array literal
      const array = p === '[' ? brace - 1 : enclosingOpener(tokens, brace - 1);
      owner = tokens[array]?.text === '[' && tokens[array - 1]?.text === ':' ? ownerOf(tokens, array - 2) : undefined;
      if (owner) steps.unshift({ name: owner.name, indexed: true });
    } else if (p === '(') {
      const call = keyedCall(tokens, calls, brace - 2);
      if (!call) return undefined;
      const present = propertiesOf(tokens, open)
        .filter((q) => q.token !== k)
        .map((q) => q.key);
      return {
        call,
        instance: false,
        steps,
        name: key ? (keyName(key) ?? decode(key, offset).value) : '',
        start: key ? (isString(key) ? key.start + 1 : key.start) : offset,
        end: key ? (isString(key) ? decode(key).contentEnd : key.end) : offset,
        quoted: isString(key),
        present,
      };
    }
    if (!owner) return undefined;
    brace = owner.open;
  }
  return undefined;
}

/** The entity call behind `new X(` or `<receiver>.<method>(` whose name is at `callee`, when the method takes fields. */
function keyedCall(tokens: readonly JsToken[], calls: readonly EntityCall[], callee: number): EntityCall | undefined {
  if (tokens[callee]?.kind !== 'word') return undefined;
  const start = chainStart(tokens, callee);
  if (start < 0) return undefined;
  const values = new EntityValues(tokens, calls);
  if (tokens[start - 1]?.text === 'new') {
    const read = values.read(start, callee + 1);
    return read?.next === callee + 1 && read.value.type === 'constructor' && read.value.steps.length === 0 ? read.value.call : undefined;
  }
  if (tokens[callee - 1]?.text !== '.') return undefined;
  const read = values.read(start, callee - 1);
  if (read?.next !== callee - 1 || read.value.steps.length > 0) return undefined;
  const { type } = read.value;
  return (type === 'constructor' || type === 'query') && KEYED_METHODS[type].has(tokens[callee].text) ? read.value.call : undefined;
}
