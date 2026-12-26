import {
  XSJS_CATALOG,
  XSJS_GLOBALS,
  XSJS_IMPORT_MODULES,
  type XsjsChildRef,
  type XsjsMemberDoc,
  type XsjsMethodDoc,
  type XsjsSymbolEntry,
  type XsjsXsaSupport,
} from './xsjs-catalog';

/** `@sap/xsjs` support note of an API (sql-intellisense.md §2.5), or '' when it works the same. */
function xsaNote(x: XsjsXsaSupport | undefined): string {
  if (!x) return '';
  return x.support === 'none'
    ? `**\`[XSA]\`** Not supported in XS Advanced (\`@sap/xsjs\`).${x.note ? ` ${x.note}` : ''}`
    : `**\`[XSA]\`** Differs in XS Advanced (\`@sap/xsjs\`): ${x.note ?? ''}`.trimEnd();
}

export type XsjsCompletionKind =
  | 'namespace'
  | 'class'
  | 'method'
  | 'function'
  | 'property'
  | 'constant';

export interface XsjsCompletionCandidate {
  readonly label: string;
  readonly kind: XsjsCompletionKind;
  readonly detail: string;
  readonly documentation: string;
  readonly deprecated?: string;
  readonly sortPrefix: string;
  readonly replaceStart?: number;
  readonly replaceEnd?: number;
}

export interface XsjsHoverResult {
  readonly markdown: string;
  readonly start: number;
  readonly end: number;
}

export interface XsjsSignatureParamInfo {
  readonly label: string;
  readonly documentation: string;
}

export interface XsjsSignatureInfo {
  readonly label: string;
  readonly documentation: string;
  readonly deprecated?: string;
  readonly parameters: readonly XsjsSignatureParamInfo[];
}

export interface XsjsSignatureHelpResult {
  readonly signatures: readonly XsjsSignatureInfo[];
  readonly activeSignature: number;
  readonly activeParameter: number;
}

interface ResolvedType {
  readonly typeName: string;
  readonly isInstance: boolean;
}

interface MaskedSource {
  /** Comments and string contents replaced by spaces (same length & indices as original text). */
  readonly masked: string;
}

const IDENT_CHAR_RE = /[a-zA-Z0-9_$]/;

/**
 * Replaces comments and string literal bodies with spaces while keeping exact character offsets.
 * String delimiters remain as `'` / `"` / `` ` `` so string boundaries stay recognizable.
 */
function maskCommentsAndStrings(text: string): MaskedSource {
  const chars = text.split('');
  let i = 0;
  while (i < chars.length) {
    const ch = chars[i];
    const next = chars[i + 1] ?? '';

    if (ch === '/' && next === '/') {
      chars[i] = ' ';
      chars[i + 1] = ' ';
      i += 2;
      while (i < chars.length && chars[i] !== '\n') {
        chars[i] = ' ';
        i++;
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      chars[i] = ' ';
      chars[i + 1] = ' ';
      i += 2;
      while (i < chars.length && !(chars[i] === '*' && chars[i + 1] === '/')) {
        if (chars[i] !== '\n') chars[i] = ' ';
        i++;
      }
      if (i + 1 < chars.length) {
        chars[i] = ' ';
        chars[i + 1] = ' ';
        i += 2;
      }
      continue;
    }

    if (ch === '\'' || ch === '"' || ch === '`') {
      const quote = ch;
      i++;
      while (i < chars.length) {
        if (chars[i] === '\\') {
          chars[i] = ' ';
          if (i + 1 < chars.length && chars[i + 1] !== '\n') {
            chars[i + 1] = ' ';
          }
          i += 2;
          continue;
        }
        if (chars[i] === quote) {
          i++;
          break;
        }
        if (chars[i] !== '\n') chars[i] = ' ';
        i++;
      }
      continue;
    }

    i++;
  }

  return { masked: chars.join('') };
}

interface CursorMaskState {
  readonly inComment: boolean;
  readonly quote: string | null;
  readonly quoteStart: number;
}

function getCursorMaskState(text: string, offset: number): CursorMaskState {
  if (offset <= 0 || offset > text.length) {
    return { inComment: false, quote: null, quoteStart: -1 };
  }
  let i = 0;
  let inLineComment = false;
  let inBlockComment = false;
  let quote: string | null = null;
  let quoteStart = -1;
  while (i < offset) {
    const c = text[i];
    const n = text[i + 1] ?? '';
    if (inLineComment) {
      if (c === '\n') inLineComment = false;
      i++;
      continue;
    }
    if (inBlockComment) {
      if (c === '*' && n === '/') {
        inBlockComment = false;
        i += 2;
      } else {
        i++;
      }
      continue;
    }
    if (quote !== null) {
      if (c === '\\') {
        i += 2;
        continue;
      }
      if (c === quote) {
        quote = null;
        quoteStart = -1;
      }
      i++;
      continue;
    }
    if (c === '/' && n === '/') {
      inLineComment = true;
      i += 2;
      continue;
    }
    if (c === '/' && n === '*') {
      inBlockComment = true;
      i += 2;
      continue;
    }
    if (c === '\'' || c === '"' || c === '`') {
      quote = c;
      quoteStart = i;
      i++;
      continue;
    }
    i++;
  }
  return { inComment: inLineComment || inBlockComment, quote, quoteStart };
}

function isInsideMask(text: string, masked: string, offset: number, allowStrings = false): boolean {
  void masked;
  const state = getCursorMaskState(text, offset);
  return state.inComment || (!allowStrings && state.quote !== null);
}

interface ParsedSegment {
  readonly name: string;
  readonly isCall: boolean;
  readonly argsStart?: number;
  readonly argsEnd?: number;
}

interface ParsedChain {
  readonly isNew: boolean;
  readonly segments: readonly ParsedSegment[];
  /** Offset of the first name. */
  readonly start: number;
}

/**
 * Extracts a chained member/call expression ending at `endOffset` inside `masked`.
 * Example: `new $.net.Mail().` -> chain ending before `.`.
 */
function extractExpressionChainEndingAt(masked: string, endOffset: number): ParsedChain | null {
  let i = endOffset;
  while (i > 0 && /\s/.test(masked[i - 1])) i--;

  const rawSegments: ParsedSegment[] = [];
  let start = i;

  while (i > 0) {
    let isCall = false;
    let argsStart: number | undefined;
    let argsEnd: number | undefined;
    while (i > 0 && /\s/.test(masked[i - 1])) i--;

    // Check trailing call `(...)`
    if (i > 0 && masked[i - 1] === ')') {
      isCall = true;
      argsEnd = i - 1;
      let depth = 1;
      i--;
      while (i > 0 && depth > 0) {
        if (masked[i - 1] === ')') depth++;
        else if (masked[i - 1] === '(') depth--;
        i--;
      }
      if (depth !== 0) return null;
      argsStart = i + 1;
      while (i > 0 && /\s/.test(masked[i - 1])) i--;
    }

    // Read identifier
    const identEnd = i;
    while (i > 0 && IDENT_CHAR_RE.test(masked[i - 1])) i--;
    if (i === identEnd) return null;
    const name = masked.slice(i, identEnd);
    start = i;
    rawSegments.unshift({
      name,
      isCall,
      ...(argsStart !== undefined ? { argsStart, argsEnd } : {}),
    });

    while (i > 0 && /\s/.test(masked[i - 1])) i--;
    if (i > 0 && masked[i - 1] === '.') {
      i--;
      while (i > 0 && /\s/.test(masked[i - 1])) i--;
      continue;
    }
    break;
  }

  if (rawSegments.length === 0) return null;

  // Check if preceded by `new` keyword
  let k = i;
  while (k > 0 && /\s/.test(masked[k - 1])) k--;
  const before = masked.slice(Math.max(0, k - 4), k);
  const isNew = /(?:^|[^a-zA-Z0-9_$])new$/.test(before);

  return { isNew, segments: rawSegments, start };
}

function getEntryAndAncestors(typeName: string): readonly XsjsSymbolEntry[] {
  const result: XsjsSymbolEntry[] = [];
  const visited = new Set<string>();
  const queue = [typeName];

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (visited.has(current)) continue;
    visited.add(current);
    const entry = XSJS_CATALOG[current];
    if (!entry) continue;
    result.push(entry);
    if (entry.extends) {
      for (const base of entry.extends) {
        if (!visited.has(base)) queue.push(base);
      }
    }
  }
  return result;
}

function resolveCatalogReturnType(typeExpr: string): ResolvedType | null {
  const parts = typeExpr
    .split('|')
    .map((p) => p.trim())
    .filter((p) => p && p !== 'undefined' && p !== 'null' && p !== 'void');

  for (const part of parts) {
    if (part.startsWith('typeof ')) {
      const target = part.slice('typeof '.length).trim();
      const targetEntry = XSJS_CATALOG[target];
      if (targetEntry) {
        return { typeName: target, isInstance: targetEntry.kind === 'namespace' };
      }
    }
    const cleaned = part.replace(/\[\]$/, '').trim();
    const entry = XSJS_CATALOG[cleaned];
    if (entry) {
      return { typeName: cleaned, isInstance: entry.kind !== 'class' ? entry.kind === 'namespace' : true };
    }
  }
  return null;
}

/** Overload identity: name, static flag, and parameter types/optionality (names ignored). */
function methodOverloadKey(fn: XsjsMethodDoc): string {
  const params = fn.params.map((p) => `${p.type}${p.optional ? '?' : ''}`).join(',');
  return `${fn.static ? 'static ' : ''}${fn.name}(${params})`;
}

function collectInheritedMembers(entry: XsjsSymbolEntry): {
  children: readonly XsjsChildRef[];
  members: readonly XsjsMemberDoc[];
  methods: readonly XsjsMethodDoc[];
} {
  const entries = getEntryAndAncestors(entry.fullName);
  const seenMembers = new Set<string>();
  const seenMethods = new Set<string>();
  const members: XsjsMemberDoc[] = [];
  const methods: XsjsMethodDoc[] = [];

  // `entries` is ordered most-derived first, so the first declaration of a
  // property name / overload signature is the override that wins.
  for (const e of entries) {
    for (const m of e.members) {
      if (!seenMembers.has(m.name)) {
        seenMembers.add(m.name);
        members.push(m);
      }
    }
    for (const fn of e.methods) {
      const key = methodOverloadKey(fn);
      if (!seenMethods.has(key)) {
        seenMethods.add(key);
        methods.push(fn);
      }
    }
  }
  return {
    children: entry.children,
    members,
    methods,
  };
}

function resolveDollarImport(seg: ParsedSegment, rawText: string): ResolvedType | null {
  if (!seg.isCall || seg.argsStart === undefined || seg.argsEnd === undefined) {
    return null;
  }
  const argsText = rawText.slice(seg.argsStart, seg.argsEnd);
  const twoArg = /^\s*['"]([^'"]+)['"]\s*,\s*['"]([^'"]+)['"]\s*$/.exec(argsText);
  if (twoArg) {
    const key = `${twoArg[1]}:${twoArg[2]}`;
    const target = XSJS_IMPORT_MODULES[key];
    const targetEntry = target ? XSJS_CATALOG[target] : undefined;
    if (target && targetEntry) {
      return { typeName: target, isInstance: targetEntry.kind === 'namespace' };
    }
    return null;
  }
  const oneArg = /^\s*['"]([^'"]+)['"]\s*$/.exec(argsText);
  if (oneArg && XSJS_IMPORT_MODULES[oneArg[1]]) {
    const target = XSJS_IMPORT_MODULES[oneArg[1]];
    const targetEntry = XSJS_CATALOG[target];
    if (targetEntry) {
      return { typeName: target, isInstance: targetEntry.kind === 'namespace' };
    }
  }
  return null;
}

/** The cataloged type of a chain; with `plain`, the type of its last call or property is reported there when it is not cataloged (`string`). */
function resolveChain(
  chain: Pick<ParsedChain, 'isNew' | 'segments'>,
  locals: ReadonlyMap<string, ResolvedType>,
  rawText = '',
  plain?: (type: string) => void
): ResolvedType | null {
  if (chain.segments.length === 0) return null;
  const first = chain.segments[0];
  let current: ResolvedType | null = null;

  if (!first.isCall && XSJS_CATALOG[first.name]) {
    const rootEntry = XSJS_CATALOG[first.name];
    current = { typeName: first.name, isInstance: rootEntry.kind === 'namespace' };
  } else {
    const localType = locals.get(first.name);
    if (localType) {
      if (first.isCall) {
        if (!chain.isNew || XSJS_CATALOG[localType.typeName]?.kind !== 'class') {
          return null;
        }
        current = { typeName: localType.typeName, isInstance: true };
      } else {
        current = localType;
      }
    } else if (first.isCall) {
      const globalFn = XSJS_GLOBALS.find((g) => g.name === first.name);
      if (!globalFn) return null;
      current = resolveCatalogReturnType(globalFn.returnType);
      if (!current) {
        if (chain.segments.length === 1) plain?.(globalFn.returnType);
        return null;
      }
    } else {
      return null;
    }
  }

  for (let idx = 1; idx < chain.segments.length; idx++) {
    const seg = chain.segments[idx];
    const entry: XsjsSymbolEntry | undefined = XSJS_CATALOG[current.typeName];
    if (!entry) return null;

    if (current.typeName === '$' && seg.name === 'import' && seg.isCall) {
      const imported = resolveDollarImport(seg, rawText);
      if (imported) {
        current = imported;
        continue;
      }
    }

    // 1. Child namespace / class lookup (valid for namespace or static class side)
    const child: XsjsChildRef | undefined = entry.children.find((c) => c.name === seg.name);
    if (child) {
      const isLast: boolean = idx === chain.segments.length - 1;
      const instantiated: boolean = chain.isNew && child.kind === 'class' && (isLast || seg.isCall);
      current = {
        typeName: child.fullName,
        isInstance: instantiated ? true : child.kind === 'namespace',
      };
      continue;
    }

    const { members, methods } = collectInheritedMembers(entry);

    // 2. Call segment (.methodName(...)) or property reference
    if (seg.isCall) {
      const matchedMethod = methods.find((m) => m.name === seg.name);
      if (!matchedMethod) return null;
      const ret = resolveCatalogReturnType(matchedMethod.returnType);
      if (!ret) {
        const sameType = methods.every((m) => m.name !== seg.name || m.returnType === matchedMethod.returnType);
        if (idx === chain.segments.length - 1 && sameType) plain?.(matchedMethod.returnType);
        return null;
      }
      current = ret;
      continue;
    }

    const matchedMember = members.find((m) => m.name === seg.name);
    if (matchedMember) {
      const resolvedMember = resolveCatalogReturnType(matchedMember.type);
      if (!resolvedMember) {
        if (idx === chain.segments.length - 1) plain?.(matchedMember.type);
        return null;
      }
      current = resolvedMember;
      continue;
    }

    const matchedMethod = methods.find((m) => m.name === seg.name);
    if (matchedMethod && idx === chain.segments.length - 1) {
      return null;
    }

    return null;
  }

  if (chain.isNew && XSJS_CATALOG[current.typeName]?.kind === 'class') {
    return { typeName: current.typeName, isInstance: true };
  }
  return current;
}

/** `var`, `let` or `const` of a declaration; `null` for a name that is only ever assigned. */
export type XsjsBindingKeyword = 'var' | 'let' | 'const' | null;

/** One binding statement of the file (sql-intellisense.md §2.7), in text order. */
interface XsjsBindingEvent {
  readonly name: string;
  readonly keyword: XsjsBindingKeyword;
  readonly nameStart: number;
  /** End of the statement: a name after it sees the binding. */
  readonly statementEnd: number;
  /** Cataloged type of the value (§2.5), or `null`. */
  readonly resolved: ResolvedType | null;
  /** Type of a literal or other uncataloged value (§2.7 table); `null` for `var x;`. */
  readonly literalType: string | null;
  /** The value as written, when §2.7 shows it. */
  readonly value: string | null;
  /** `<name> = <value>` as written (whitespace collapsed, cut), or `null` without a one-line value. */
  readonly assignment: string | null;
}

/** A binding as seen from one position: its declaration and its latest binding statement before it. */
export interface XsjsLocalBinding {
  readonly name: string;
  readonly keyword: XsjsBindingKeyword;
  /** Offset of the name in the declaration (or first assignment). */
  readonly declarationStart: number;
  /** Cataloged type of the latest value that resolves, kept across later uncataloged values. */
  readonly resolved: ResolvedType | null;
  /** Shown type: the cataloged type, else the latest literal type, else `any`. */
  readonly typeName: string;
  /** Value of the declaration, when shown. */
  readonly declarationValue: string | null;
  /** The latest binding statement: offset of its name and the assignment as written. */
  readonly latest: { readonly nameStart: number; readonly assignment: string | null };
}

const MAX_SHOWN_VALUE = 80;
const MAX_SHOWN_COMPOSITE = 60;

function shownValue(raw: string): string {
  return raw.length > MAX_SHOWN_VALUE ? `${raw.slice(0, MAX_SHOWN_VALUE - 1)}…` : raw;
}

/** Type and shown value of an uncataloged value (§2.7 table), from the raw (unmasked) text. */
function literalOf(raw: string): { readonly type: string; readonly value: string | null } {
  const v = raw.trim();
  if (/^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/.test(v) || /^0[xX][0-9a-fA-F]+$/.test(v)) return { type: 'number', value: shownValue(v) };
  if (/^'(?:[^'\\\n]|\\.)*'$/.test(v) || /^"(?:[^"\\\n]|\\.)*"$/.test(v) || (/^`[^`]*`$/.test(v) && !v.includes('${'))) {
    return { type: 'string', value: shownValue(v) };
  }
  if (/^`[^`]*`$/.test(v)) return { type: 'string', value: null };
  if (v === 'true' || v === 'false') return { type: 'boolean', value: v };
  if (v === 'null' || v === 'undefined') return { type: v, value: v };
  const composite = (open: string, close: string): boolean => v.startsWith(open) && v.endsWith(close) && v.length <= MAX_SHOWN_COMPOSITE;
  if (v.startsWith('[')) {
    let type = 'any[]';
    if (v.endsWith(']') && !/[[\](){}]/.test(v.slice(1, -1))) {
      const items = v.slice(1, -1).split(',').map((x) => x.trim()).filter((x) => x);
      const types = new Set(items.map((x) => literalOf(x).type));
      if (items.length > 0 && types.size === 1 && (types.has('number') || types.has('string'))) type = `${[...types][0]}[]`;
    }
    return { type, value: composite('[', ']') ? v : null };
  }
  if (v.startsWith('{')) return { type: 'object', value: composite('{', '}') ? v : null };
  if (/^function\b/.test(v) || /^(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/.test(v)) return { type: 'function', value: null };
  if (/^\/(?![*/]).*\/[gimsuy]*$/.test(v)) return { type: 'RegExp', value: null };
  const ctor = /^new\s+([A-Za-z_$][\w$]*)\s*\(/.exec(v);
  if (ctor) return { type: ctor[1], value: null };
  return { type: 'any', value: null };
}

/** The offsets of `sign` in `code[start, end)` outside every bracket; `null` when a bracket is not closed there. */
function topLevel(code: string, sign: string, start: number, end: number): number[] | null {
  const found: number[] = [];
  let depth = 0;
  for (let i = start; i < end; i++) {
    const c = code[i];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') {
      if (--depth < 0) return null;
    } else if (depth === 0 && c === sign) found.push(i);
  }
  return depth === 0 ? found : null;
}

const lineEndOf = (code: string, from: number): number => {
  const at = code.slice(from).search(/[;\n]/);
  return at < 0 ? code.length : from + at;
};

/** `true` for a sum with a string in it, also over several lines: `'a' + b`. Any other operator outside brackets decides nothing. */
function isStringSum(masked: string, start: number, lineEnd: number): boolean {
  let end = lineEnd;
  for (let line = start; masked[end] === '\n'; ) {
    const next = masked.slice(end).search(/\S/);
    if (next < 0 || (masked[end + next] !== '+' && !masked.slice(line, end).trimEnd().endsWith('+'))) break;
    line = end + next;
    end = lineEndOf(masked, line);
  }
  const [comma] = topLevel(masked, ',', start, end) ?? [];
  end = comma ?? end;
  const signs = topLevel(masked, '+', start, end);
  if (!signs?.length) return false;
  const parts = [start - 1, ...signs].map((at, i) => masked.slice(at + 1, signs[i] ?? end).trim());
  if (parts.some((p) => p === '')) return false; // `x++`, or a sum without its end
  let flat = '';
  let depth = 0;
  for (const c of masked.slice(start, end)) {
    if (/[([{]/.test(c)) depth++;
    if (depth === 0) flat += c;
    if (/[)\]}]/.test(c)) depth--;
  }
  return !/[-*/%<>=!&|^?:~]|\b(?:in|instanceof)\b/.test(flat) && parts.some((p) => /^(['"`])[^'"`]*\1$/.test(p));
}

/** One `<name> [= <value>]` of a statement; offsets in the text. */
interface Declarator {
  readonly keyword: XsjsBindingKeyword;
  readonly nameStart: number;
  /** Start of the value, or `null` without one. */
  readonly valueStart: number | null;
  readonly end: number;
}

/**
 * The declarators from `nameStart` on: those separated by commas on the line, and on the next ones when a comma ends or
 * starts a line. Text that is none, such as the rest of a regular expression with a comma, belongs to the value before it.
 */
function declaratorsAt(masked: string, keyword: XsjsBindingKeyword, nameStart: number): Declarator[] {
  const out: Declarator[] = [];
  for (let from = nameStart; ; ) {
    const lineEnd = lineEndOf(masked, from);
    const commas = topLevel(masked, ',', from, lineEnd) ?? [];
    for (let i = 0; i <= commas.length; i++) {
      const start = i === 0 ? from : commas[i - 1] + 1;
      const m = /^(\s*)[a-zA-Z_$][a-zA-Z0-9_$]*\s*(?:=(?![=>])|$)/.exec(masked.slice(start, commas[i] ?? lineEnd));
      if (!m) {
        // the empty rest after a comma at the end of the line
        if (masked.slice(start, lineEnd).trim() === '') break;
        if (i === 0) return out;
        out[out.length - 1] = { ...out[out.length - 1], end: commas[i] ?? lineEnd };
        continue;
      }
      out.push({ keyword, nameStart: start + m[1].length, valueStart: m[0].endsWith('=') ? start + m[0].length : null, end: commas[i] ?? lineEnd });
    }
    if (masked[lineEnd] !== '\n' || topLevel(masked, ',', from, lineEnd) === null) return out;
    const endsWithComma = commas.length > 0 && masked.slice(commas[commas.length - 1] + 1, lineEnd).trim() === '';
    const next = /^\s*(,?)\s*(?=[a-zA-Z_$])/.exec(masked.slice(lineEnd));
    if (!next || endsWithComma === (next[1] === ',')) return out;
    from = lineEnd + next[0].length;
  }
}

/**
 * Every binding statement of the file in text order (§2.7): `var | let | const <name> [= <value>][, ...]` and
 * `<name> = <value>`. Cataloged types resolve against the bindings before each of them.
 */
function scanXsjsBindings(masked: string, rawText: string): XsjsBindingEvent[] {
  const events: XsjsBindingEvent[] = [];
  const locals = new Map<string, ResolvedType>();
  const constants = new Set<string>();
  const add = ({ keyword, nameStart, valueStart, end }: Declarator): void => {
    const name = /^[a-zA-Z0-9_$]+/.exec(masked.slice(nameStart))![0];
    if (!keyword && constants.has(name)) return; // reassigning a const
    if (keyword === 'const') constants.add(name);
    else if (keyword) constants.delete(name);

    let resolved: ResolvedType | null = null;
    let literal: { type: string; value: string | null } | null = null;
    let assignment: string | null = null;
    const value = valueStart === null ? '' : masked.slice(valueStart, end);
    if (valueStart !== null && value.trim()) {
      const rhsEnd = valueStart + value.trimEnd().length;
      const rhsStart = rhsEnd - value.trim().length;
      const rawRhs = rawText.slice(rhsStart, rhsEnd);
      const chain = extractExpressionChainEndingAt(masked, rhsEnd);
      let plain = null as string | null;
      resolved = chain ? resolveChain(chain, locals, rawText, (type) => (plain = chain.start === rhsStart && !/\b(?:any|void)\b/.test(type) ? type : null)) : null;
      if (!resolved) {
        literal = plain !== null ? { type: plain, value: null } : literalOf(rawRhs);
        if (literal.type === 'any' && isStringSum(masked, rhsStart, end)) literal = { type: 'string', value: null };
      }
      // A value that continues on the next line (`x = {`, `x = 'a' +`) has no one-line form to show.
      const opens = (rawRhs.match(/[([{]/g) ?? []).length;
      const closes = (rawRhs.match(/[)\]}]/g) ?? []).length;
      if (opens === closes && !/[^+]\+$/.test(rawRhs)) assignment = shownValue(`${name} = ${rawRhs.replace(/\s+/g, ' ')}`);
    }
    if (resolved) locals.set(name, resolved);
    else if (keyword) locals.delete(name);
    events.push({
      name,
      keyword,
      nameStart,
      statementEnd: end,
      resolved,
      literalType: literal?.type ?? null,
      value: literal?.value ?? null,
      assignment,
    });
  };

  const re = /(^|[;{}\n(])[ \t]*(?:(var|let|const)\s+)?([a-zA-Z_$][a-zA-Z0-9_$]*)[ \t]*(?:=(?![=>])|(?=[;\n,]|$))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(masked)) !== null) {
    if (m[0].length === 0) {
      re.lastIndex++;
      continue;
    }
    const [, prefix, kw, name] = m;
    const nameStart = m.index + m[0].indexOf(name, prefix.length + (kw ? m[0].indexOf(kw) - prefix.length + kw.length : 0));
    const matchEnd = m.index + m[0].length;
    if (kw) {
      const declarators = declaratorsAt(masked, kw as XsjsBindingKeyword, nameStart);
      declarators.forEach(add);
      re.lastIndex = Math.max(matchEnd, declarators[declarators.length - 1]?.end ?? 0);
      continue;
    }
    if (!m[0].endsWith('=')) continue; // a bare expression statement
    const end = lineEndOf(masked, matchEnd);
    re.lastIndex = end;
    if (prefix === '(') continue; // `if (x = 1)`, `f(x = 1)`: not a binding statement
    // a value ends at a comma: `b = 2,` goes on with another expression
    add({ keyword: null, nameStart, valueStart: matchEnd, end: topLevel(masked, ',', matchEnd, end)?.[0] ?? end });
  }
  return events;
}

/**
 * The bindings seen at `limitOffset`: statements that end before it, plus the one whose name starts at
 * `ownNameStart` (a hover on the declaring name, §2.7).
 */
function foldXsjsBindings(events: readonly XsjsBindingEvent[], limitOffset: number, ownNameStart = -1): Map<string, XsjsLocalBinding> {
  const bindings = new Map<string, XsjsLocalBinding>();
  for (const e of events) {
    const prev = bindings.get(e.name);
    // The hovered name's own statement counts only when it declares (a reassignment `x = 1` is not "above").
    const own = e.nameStart === ownNameStart && (e.keyword !== null || !prev);
    if (e.statementEnd > limitOffset && !own) continue;
    if (e.keyword || !prev) {
      bindings.set(e.name, {
        name: e.name,
        keyword: e.keyword,
        declarationStart: e.nameStart,
        resolved: e.resolved,
        typeName: e.resolved?.typeName ?? e.literalType ?? 'any',
        declarationValue: e.value,
        latest: { nameStart: e.nameStart, assignment: e.assignment },
      });
      continue;
    }
    const resolved = e.resolved ?? prev.resolved;
    // `any` (an expression we can't type) keeps the type known so far.
    const literalType = e.literalType === 'any' ? null : e.literalType;
    bindings.set(e.name, {
      ...prev,
      resolved,
      typeName: resolved?.typeName ?? literalType ?? prev.typeName,
      latest: { nameStart: e.nameStart, assignment: e.assignment },
    });
  }
  return bindings;
}

/** The local bindings of an XSJS file as seen at `limitOffset` (sql-intellisense.md §2.7). */
export function inferXsjsLocalBindings(text: string, limitOffset: number, ownNameStart = -1): Map<string, XsjsLocalBinding> {
  const { masked } = maskCommentsAndStrings(text);
  return foldXsjsBindings(scanXsjsBindings(masked, text), limitOffset, ownNameStart);
}

/**
 * Infers the cataloged types of local `var`/`let`/`const` bindings and simple reassignments prior to `offset`.
 * Example: `var conn = $.hdb.getConnection();` -> `conn: $.hdb.Connection (instance)`.
 */
export function inferXsjsLocalVariables(
  masked: string,
  limitOffset: number,
  rawText = masked
): Map<string, ResolvedType> {
  const locals = new Map<string, ResolvedType>();
  for (const [name, b] of foldXsjsBindings(scanXsjsBindings(masked, rawText), limitOffset)) {
    if (b.resolved) locals.set(name, b.resolved);
  }
  return locals;
}

function lineAt(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

/** The §2.7 hover card of a local binding hovered at its name `[start, end)`. */
function bindingHover(text: string, binding: XsjsLocalBinding, start: number, end: number): XsjsHoverResult {
  const keyword = binding.keyword ?? 'var';
  const onDeclaration = binding.declarationStart === start;
  const init = binding.declarationValue !== null && (keyword === 'const' || onDeclaration) ? ` = ${binding.declarationValue}` : '';
  const parts = [`\`\`\`ts\n${keyword} ${binding.name}: ${binding.typeName}${init}\n\`\`\``];
  if (keyword !== 'const' && !onDeclaration && binding.latest.nameStart !== binding.declarationStart && binding.latest.assignment !== null) {
    parts.push(`Last assignment above, line ${lineAt(text, binding.latest.nameStart)}: \`${binding.latest.assignment}\``);
  }
  const entry = binding.resolved ? XSJS_CATALOG[binding.resolved.typeName] : undefined;
  if (entry?.description) parts.push(entry.description);
  return { markdown: parts.join('\n\n'), start, end };
}

function formatMethodSignature(name: string, method: XsjsMethodDoc, classOrNsPrefix?: string): string {
  const params = method.params
    .map((p) => `${p.name}${p.optional ? '?' : ''}: ${p.type}`)
    .join(', ');
  const prefix = classOrNsPrefix ? `${classOrNsPrefix}.` : '';
  return `${prefix}${name}(${params}): ${method.returnType}`;
}

function acceptsArgCount(fn: XsjsMethodDoc, argCount: number): boolean {
  const hasRest = fn.params.some((p) => p.name.startsWith('...'));
  const required = fn.params.filter((p) => !p.optional && !p.name.startsWith('...')).length;
  return argCount >= required && (hasRest || argCount <= fn.params.length);
}

/**
 * Renders one consolidated card for a method and all of its overloads:
 * stacked signatures, deprecation notes, shared (or per-overload) description,
 * and the deduplicated parameter list. See sql-intellisense.md §2.5.
 */
function buildMethodDocumentation(
  overloads: readonly XsjsMethodDoc[],
  options: { prefix?: string; callArgCount?: number } = {}
): string {
  if (overloads.length === 0) return '';
  const { prefix, callArgCount } = options;

  let ordered = overloads;
  if (callArgCount !== undefined) {
    const best = overloads.findIndex((fn) => acceptsArgCount(fn, callArgCount));
    if (best > 0) {
      ordered = [overloads[best], ...overloads.slice(0, best), ...overloads.slice(best + 1)];
    }
  }

  const multi = ordered.length > 1;
  const shortSig = (fn: XsjsMethodDoc): string =>
    `\`${prefix ? `${prefix}.` : ''}${fn.name}(${fn.params.map((p) => p.name).join(', ')})\``;

  const sections: string[] = [];
  sections.push('```ts\n' + ordered.map((fn) => formatMethodSignature(fn.name, fn, prefix)).join('\n') + '\n```');

  const deprecated = ordered.filter((fn) => fn.deprecated);
  const sameDeprecation =
    deprecated.length === ordered.length && new Set(deprecated.map((fn) => fn.deprecated)).size === 1;
  if (sameDeprecation) {
    sections.push(`**@deprecated** ${deprecated[0].deprecated}`);
  } else if (deprecated.length > 0) {
    sections.push(deprecated.map((fn) => `**@deprecated** ${shortSig(fn)}: ${fn.deprecated}`).join('\n\n'));
  }

  const xsaNotes = new Set(ordered.map((fn) => xsaNote(fn.xsa)));
  if (xsaNotes.size === 1 && !xsaNotes.has('')) {
    sections.push([...xsaNotes][0]);
  } else if (xsaNotes.size > 1) {
    sections.push(ordered.filter((fn) => fn.xsa).map((fn) => `${shortSig(fn)}: ${xsaNote(fn.xsa)}`).join('\n\n'));
  }

  const descriptions = new Set(ordered.map((fn) => fn.description).filter(Boolean));
  if (descriptions.size === 1) {
    sections.push([...descriptions][0]);
  } else if (descriptions.size > 1) {
    sections.push(
      ordered
        .filter((fn) => fn.description)
        .map((fn) => `- ${shortSig(fn)} — ${fn.description}`)
        .join('\n')
    );
  }

  const seenParams = new Set<string>();
  const paramLines: string[] = [];
  for (const fn of ordered) {
    for (const p of fn.params) {
      const key = `${p.name}\u0000${p.type}\u0000${p.description}`;
      if (seenParams.has(key)) continue;
      seenParams.add(key);
      paramLines.push(`- \`${p.name}\` (\`${p.type}\`)${p.description ? `: ${p.description}` : ''}`);
    }
  }
  if (paramLines.length > 0) {
    sections.push((multi ? '**Parameters**\n\n' : '') + paramLines.join('\n'));
  }

  return sections.join('\n\n');
}

/**
 * When the identifier ending at `end` is directly followed by `(...)`, returns
 * the number of top-level call arguments; otherwise `undefined`.
 */
function countCallArgsAfter(masked: string, end: number): number | undefined {
  let i = end;
  while (i < masked.length && /\s/.test(masked[i])) i++;
  if (masked[i] !== '(') return undefined;
  let depth = 0;
  let commas = 0;
  let hasContent = false;
  for (i = i + 1; i < masked.length; i++) {
    const ch = masked[i];
    if (ch === '(' || ch === '[' || ch === '{') {
      depth++;
    } else if (ch === ')' || ch === ']' || ch === '}') {
      if (depth === 0) return hasContent ? commas + 1 : 0;
      depth--;
    } else if (ch === ',' && depth === 0) {
      commas++;
    }
    if (!/\s/.test(ch)) hasContent = true;
  }
  return undefined;
}

function mapChildKind(child: XsjsChildRef): XsjsCompletionKind {
  return child.kind === 'class' ? 'class' : 'namespace';
}

function isConstantMember(entry: XsjsSymbolEntry, member: XsjsMemberDoc): boolean {
  if (member.readonly && member.static) return true;
  if (entry.fullName.endsWith('.types') || entry.fullName === '$.net.http') {
    return /^[A-Z][A-Z0-9_]*$/.test(member.name);
  }
  return false;
}

function getImportStringCompletions(
  text: string,
  masked: string,
  quoteStart: number,
  offset: number
): readonly XsjsCompletionCandidate[] {
  const prefix = text.slice(quoteStart + 1, offset);
  if (prefix.includes('\n')) return [];
  const lowerPrefix = prefix.toLowerCase();
  const beforeQuote = masked.slice(0, quoteStart);

  // 1st argument: $.import("sap.hana...", "...")
  if (/(?:^|[^a-zA-Z0-9_$])\$\s*\.\s*import\s*\(\s*$/.test(beforeQuote)) {
    const packages = new Map<string, string[]>();
    for (const [key, target] of Object.entries(XSJS_IMPORT_MODULES)) {
      const idx = key.indexOf(':');
      if (idx <= 0) continue;
      const pkg = key.slice(0, idx);
      const lib = key.slice(idx + 1);
      const libs = packages.get(pkg) ?? [];
      libs.push(`${lib} -> ${target}`);
      packages.set(pkg, libs);
    }

    const candidates: XsjsCompletionCandidate[] = [];
    for (const [pkg, libs] of [...packages.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      if (lowerPrefix && !pkg.toLowerCase().startsWith(lowerPrefix)) continue;
      candidates.push({
        label: pkg,
        kind: 'namespace',
        detail: 'SAP HANA XS package',
        documentation: `Available libraries: ${libs.map((l) => `\`${l}\``).join(', ')}`,
        sortPrefix: '0',
        replaceStart: quoteStart + 1,
        replaceEnd: offset,
      });
    }
    return candidates;
  }

  // 2nd argument: $.import("sap.hana.xs.libs.dbutils", "xsds")
  const secondArgMatch = /(?:^|[^a-zA-Z0-9_$])\$\s*\.\s*import\s*\(\s*(['"])[^\n'"]*\1\s*,\s*$/.exec(beforeQuote);
  if (secondArgMatch) {
    const pkgCallMatch = /(?:^|[^a-zA-Z0-9_$])\$\s*\.\s*import\s*\(\s*['"]([^'"]+)['"]\s*,\s*$/.exec(
      text.slice(Math.max(0, quoteStart - 256), quoteStart)
    );
    if (!pkgCallMatch) return [];
    const pkg = pkgCallMatch[1];
    const prefixKey = `${pkg}:`;
    const candidates: XsjsCompletionCandidate[] = [];
    for (const [key, target] of Object.entries(XSJS_IMPORT_MODULES).sort((a, b) => a[0].localeCompare(b[0]))) {
      if (!key.startsWith(prefixKey)) continue;
      const lib = key.slice(prefixKey.length);
      if (lowerPrefix && !lib.toLowerCase().startsWith(lowerPrefix)) continue;
      const entry = XSJS_CATALOG[target];
      candidates.push({
        label: lib,
        kind: 'namespace',
        detail: target,
        documentation: entry?.description ?? `SAP HANA XS library \`${target}\``,
        sortPrefix: '0',
        replaceStart: quoteStart + 1,
        replaceEnd: offset,
      });
    }
    return candidates;
  }

  return [];
}

const ROOT_NAMESPACE_NAMES = ['$', 'jasmine', 'sap'] as const;

/**
 * Computes completion candidates at `offset` inside an XSJS/XSJSLIB document.
 */
export function getXsjsCompletions(text: string, offset: number): readonly XsjsCompletionCandidate[] {
  const { masked } = maskCommentsAndStrings(text);
  const maskState = getCursorMaskState(text, offset);
  if (maskState.inComment) return [];
  if (maskState.quote !== null) {
    return getImportStringCompletions(text, masked, maskState.quoteStart, offset);
  }

  // Identify optional partial word currently being typed right before cursor.
  let wordStart = offset;
  while (wordStart > 0 && IDENT_CHAR_RE.test(masked[wordStart - 1])) {
    wordStart--;
  }
  const typedPrefix = masked.slice(wordStart, offset);

  let beforeWord = wordStart;
  while (beforeWord > 0 && /\s/.test(masked[beforeWord - 1])) {
    beforeWord--;
  }

  // Case 1: Root namespace (`$`, `jasmine`, `sap`) and XSUnit globals when typing top-level identifier
  if (beforeWord === 0 || masked[beforeWord - 1] !== '.') {
    if (!typedPrefix) return [];
    const lowerPrefix = typedPrefix.toLowerCase();
    const candidates: XsjsCompletionCandidate[] = [];

    for (const rootName of ROOT_NAMESPACE_NAMES) {
      const rootEntry = XSJS_CATALOG[rootName];
      if (!rootEntry) continue;
      if (!rootName.toLowerCase().startsWith(lowerPrefix)) continue;
      candidates.push({
        label: rootName,
        kind: 'namespace',
        detail: `namespace ${rootName}`,
        documentation: rootEntry.description,
        sortPrefix: '0',
      });
    }

    for (const g of XSJS_GLOBALS) {
      if (!g.name.toLowerCase().startsWith(lowerPrefix)) continue;
      candidates.push({
        label: g.name,
        kind: 'function',
        detail: formatMethodSignature(g.name, g),
        documentation: buildMethodDocumentation([g]),
        ...(g.deprecated ? { deprecated: g.deprecated } : {}),
        sortPrefix: '1',
      });
    }

    return candidates;
  }

  // Case 2: Member completion `<receiver>.<partial>`
  const dotIndex = beforeWord - 1;
  const chain = extractExpressionChainEndingAt(masked, dotIndex);
  if (!chain) return [];

  const locals = inferXsjsLocalVariables(masked, dotIndex, text);
  const resolved = resolveChain(chain, locals, text);
  if (!resolved) return [];

  const entry = XSJS_CATALOG[resolved.typeName];
  if (!entry) return [];

  const { children, members, methods } = collectInheritedMembers(entry);
  const candidates: XsjsCompletionCandidate[] = [];
  const lowerPrefix = typedPrefix.toLowerCase();

  // Child namespaces / nested classes
  for (const c of children) {
    if (lowerPrefix && !c.name.toLowerCase().startsWith(lowerPrefix)) continue;
    candidates.push({
      label: c.name,
      kind: mapChildKind(c),
      detail: `${c.kind} ${c.fullName}`,
      documentation: c.description,
      sortPrefix: '1',
    });
  }

  const isClassType = entry.kind === 'class';
  for (const m of members) {
    if (isClassType && !resolved.isInstance && !m.static) continue;
    if (isClassType && resolved.isInstance && m.static) continue;
    if (lowerPrefix && !m.name.toLowerCase().startsWith(lowerPrefix)) continue;

    candidates.push({
      label: m.name,
      kind: isConstantMember(entry, m) ? 'constant' : 'property',
      detail: m.type,
      documentation: [m.deprecated ? `**@deprecated** ${m.deprecated}` : '', xsaNote(m.xsa), m.description]
        .filter(Boolean)
        .join('\n\n'),
      ...(m.deprecated ? { deprecated: m.deprecated } : {}),
      sortPrefix: '2',
    });
  }

  // Group overloaded methods by name
  const methodsByName = new Map<string, XsjsMethodDoc[]>();
  for (const fn of methods) {
    if (isClassType && !resolved.isInstance && !fn.static) continue;
    if (isClassType && resolved.isInstance && fn.static) continue;
    if (lowerPrefix && !fn.name.toLowerCase().startsWith(lowerPrefix)) continue;
    const list = methodsByName.get(fn.name) ?? [];
    list.push(fn);
    methodsByName.set(fn.name, list);
  }

  for (const [name, overloads] of methodsByName.entries()) {
    const first = overloads[0];
    const overloadNote = overloads.length > 1 ? ` (+${overloads.length - 1} overload${overloads.length > 2 ? 's' : ''})` : '';
    const allDeprecated = overloads.every((o) => Boolean(o.deprecated));
    candidates.push({
      label: name,
      kind: entry.kind === 'namespace' ? 'function' : 'method',
      detail: `${formatMethodSignature(name, first)}${overloadNote}`,
      documentation: buildMethodDocumentation(overloads),
      ...(allDeprecated && first.deprecated ? { deprecated: first.deprecated } : {}),
      sortPrefix: '3',
    });
  }

  return candidates;
}

/**
 * Computes hover documentation at `offset` inside an XSJS/XSJSLIB document.
 */
export function getXsjsHover(text: string, offset: number): XsjsHoverResult | null {
  const { masked } = maskCommentsAndStrings(text);
  if (isInsideMask(text, masked, offset)) return null;

  let start = offset;
  let end = offset;
  while (start > 0 && IDENT_CHAR_RE.test(masked[start - 1])) start--;
  while (end < masked.length && IDENT_CHAR_RE.test(masked[end])) end++;
  if (start === end) return null;

  const ident = masked.slice(start, end);
  let before = start;
  while (before > 0 && /\s/.test(masked[before - 1])) before--;

  // Top-level identifier hover (`$`, `jasmine`, `sap`, local variable, or XSUnit global function)
  if (before === 0 || masked[before - 1] !== '.') {
    if (ROOT_NAMESPACE_NAMES.includes(ident as (typeof ROOT_NAMESPACE_NAMES)[number])) {
      const rootEntry = XSJS_CATALOG[ident];
      if (rootEntry) {
        return {
          markdown: `\`\`\`ts\ndeclare namespace ${ident}\n\`\`\`\n\n${rootEntry.description}`,
          start,
          end,
        };
      }
    }

    // Local bindings (§2.7), including the declaring name itself.
    const binding = foldXsjsBindings(scanXsjsBindings(masked, text), start, start).get(ident);
    if (binding) return bindingHover(text, binding, start, end);

    const globalFns = XSJS_GLOBALS.filter((g) => g.name === ident);
    if (globalFns.length > 0) {
      return {
        markdown: buildMethodDocumentation(globalFns, { callArgCount: countCallArgsAfter(masked, end) }),
        start,
        end,
      };
    }

    return null;
  }

  // Member hover (`receiver.ident`)
  const chain = extractExpressionChainEndingAt(masked, before - 1);
  if (!chain) return null;
  const locals = inferXsjsLocalVariables(masked, before - 1, text);
  const resolved = resolveChain(chain, locals, text);
  if (!resolved) return null;
  const entry = XSJS_CATALOG[resolved.typeName];
  if (!entry) return null;

  const child = entry.children.find((c) => c.name === ident);
  if (child) {
    const kindPrefix = child.kind === 'class' ? 'class' : 'namespace';
    return {
      markdown: `\`\`\`ts\n${kindPrefix} ${child.fullName}\n\`\`\`${child.xsa ? `\n\n${xsaNote(child.xsa)}` : ''}${child.description ? `\n\n${child.description}` : ''}`,
      start,
      end,
    };
  }

  const { members, methods } = collectInheritedMembers(entry);
  // Same static/instance rule as getXsjsCompletions (sql-intellisense.md §2.5).
  const isClassType = entry.kind === 'class';
  const visible = (m: { readonly static?: boolean }): boolean =>
    !isClassType || Boolean(m.static) !== resolved.isInstance;
  const matchedMember = members.find((m) => m.name === ident && visible(m));
  if (matchedMember) {
    const dep =
      (matchedMember.deprecated ? `\n\n**@deprecated** ${matchedMember.deprecated}` : '') +
      (matchedMember.xsa ? `\n\n${xsaNote(matchedMember.xsa)}` : '');
    const ro = matchedMember.readonly ? 'readonly ' : '';
    return {
      markdown: `\`\`\`ts\n(property) ${ro}${entry.fullName}.${matchedMember.name}: ${matchedMember.type}\n\`\`\`${dep}${matchedMember.description ? `\n\n${matchedMember.description}` : ''}`,
      start,
      end,
    };
  }

  const matchedMethods = methods.filter((m) => m.name === ident && visible(m));
  if (matchedMethods.length > 0) {
    return {
      markdown: buildMethodDocumentation(matchedMethods, {
        prefix: entry.fullName,
        callArgCount: countCallArgsAfter(masked, end),
      }),
      start,
      end,
    };
  }

  return null;
}

/**
 * Computes active function/constructor signature help inside `(...)` at `offset`.
 */
export function getXsjsSignatureHelp(text: string, offset: number): XsjsSignatureHelpResult | null {
  const { masked } = maskCommentsAndStrings(text);
  if (isInsideMask(text, masked, offset, true)) return null;

  // Walk backward to find unmatched '(' and count top-level commas
  let depth = 0;
  let commaCount = 0;
  let openParen = -1;
  for (let i = offset - 1; i >= 0; i--) {
    const ch = masked[i];
    if (ch === ')') {
      depth++;
    } else if (ch === '(') {
      if (depth === 0) {
        openParen = i;
        break;
      }
      depth--;
    } else if (ch === ',' && depth === 0) {
      commaCount++;
    } else if (ch === ';' || ch === '{' || ch === '}') {
      if (depth === 0) return null;
    }
  }
  if (openParen < 0) return null;

  const chain = extractExpressionChainEndingAt(masked, openParen);
  if (!chain || chain.segments.length === 0) return null;

  const locals = inferXsjsLocalVariables(masked, openParen, text);

  // Constructor invocation: `new $.net.Mail(...)` or `new TableUtils(...)`
  if (chain.isNew) {
    const resolvedClass = resolveChain({ isNew: false, segments: chain.segments }, locals, text);
    if (!resolvedClass) return null;
    const entry = XSJS_CATALOG[resolvedClass.typeName];
    if (!entry || entry.constructors.length === 0) return null;

    const signatures = entry.constructors.map((ctor) => toSignatureInfo(`new ${resolvedClass.typeName}`, ctor));
    return {
      signatures,
      activeSignature: selectBestOverload(entry.constructors, commaCount),
      activeParameter: commaCount,
    };
  }

  // Top-level XSUnit global invocation: `describe(...)`, `expect(...)`, `spyOn(...)`
  if (chain.segments.length === 1) {
    const fnName = chain.segments[0].name;
    const globalMatches = XSJS_GLOBALS.filter((g) => g.name === fnName);
    if (globalMatches.length === 0) return null;
    return {
      signatures: globalMatches.map((g) => toSignatureInfo(g.name, g)),
      activeSignature: selectBestOverload(globalMatches, commaCount),
      activeParameter: commaCount,
    };
  }

  // Method / function invocation: `receiver.method(...)`
  const methodSeg = chain.segments[chain.segments.length - 1];
  const receiverChain = { isNew: false, segments: chain.segments.slice(0, -1) };
  const resolvedReceiver = resolveChain(receiverChain, locals, text);
  if (!resolvedReceiver) return null;

  const entry = XSJS_CATALOG[resolvedReceiver.typeName];
  if (!entry) return null;

  const { methods } = collectInheritedMembers(entry);
  const matching = methods.filter((m) => m.name === methodSeg.name);
  if (matching.length === 0) return null;

  const signatures = matching.map((m) => toSignatureInfo(`${entry.fullName}.${m.name}`, m));
  return {
    signatures,
    activeSignature: selectBestOverload(matching, commaCount),
    activeParameter: commaCount,
  };
}

function toSignatureInfo(displayName: string, method: XsjsMethodDoc): XsjsSignatureInfo {
  const paramStrings = method.params.map((p) => `${p.name}${p.optional ? '?' : ''}: ${p.type}`);
  const label = `${displayName}(${paramStrings.join(', ')}): ${method.returnType}`;
  return {
    label,
    documentation: method.description,
    ...(method.deprecated ? { deprecated: method.deprecated } : {}),
    parameters: method.params.map((p, idx) => ({
      label: paramStrings[idx],
      documentation: p.description ? `\`${p.type}\` — ${p.description}` : `\`${p.type}\``,
    })),
  };
}

function selectBestOverload(methods: readonly XsjsMethodDoc[], paramIndex: number): number {
  for (let i = 0; i < methods.length; i++) {
    const params = methods[i].params;
    const hasRest = params.some((p) => p.name.startsWith('...'));
    if (hasRest || paramIndex < params.length) {
      return i;
    }
  }
  return 0;
}
