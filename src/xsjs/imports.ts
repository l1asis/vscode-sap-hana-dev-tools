/**
 * `$.import` libraries (`docs/specs/diagnostics/xsjs-language-service.md` §8). Pure: no
 * `vscode` import. The workspace lookup is in `import-index.ts`, the providers in `import-providers.ts`.
 *
 * `$.import("<package>", "<library>")` loads `<package as folders>/<library>.xsjslib`. It returns
 * the library object and also attaches it as `$.<package>.<library>`; the object's properties are
 * the library's top-level variables and functions.
 */
import { scanJsTokens, type JsToken } from './js-view';
import { XSJS_IMPORT_MODULES } from './xsjs-catalog';

export interface XsjsImport {
  readonly packageName: string;
  readonly libraryName: string;
  /** Ranges of the string contents (inside the quotes). */
  readonly packageRange: readonly [number, number];
  readonly libraryRange: readonly [number, number];
  /** `$` of `$.import` to the closing `)`. */
  readonly callStart: number;
  readonly callEnd: number;
  /** `X` of `var X = $.import(…)`, `X = $.import(…)` or `X = await $.import(…)`. */
  readonly binding?: string;
}

const stringValue = (t: JsToken): string | undefined =>
  t.kind === 'literal' && /^(["']).*\1$/s.test(t.text) ? t.text.slice(1, -1) : undefined;

/** Every two-argument `$.import` call with string literal arguments, in text order. */
export function findXsjsImports(text: string, tokens: readonly JsToken[] = scanJsTokens(text)): XsjsImport[] {
  const found: XsjsImport[] = [];
  for (let k = 0; k + 7 < tokens.length; k++) {
    const [d, dot, kw, open, pkg, comma, lib, close] = tokens.slice(k, k + 8);
    if (d.text !== '$' || dot.text !== '.' || kw.text !== 'import' || open.text !== '(' || comma.text !== ',' || close.text !== ')') continue;
    if (tokens[k - 1]?.text === '.') continue; // `a.$.import`
    const packageName = stringValue(pkg);
    const libraryName = stringValue(lib);
    if (packageName === undefined || libraryName === undefined) continue;
    let binding: string | undefined;
    const b = tokens[k - 1]?.text === 'await' ? k - 1 : k; // `X = await $.import(…)` [XSA] async-xsjs
    const eq = tokens[b - 1];
    const name = tokens[b - 2];
    if (eq?.text === '=' && name?.kind === 'word' && tokens[b - 3]?.text !== '.') binding = name.text;
    found.push({
      packageName,
      libraryName,
      packageRange: [pkg.start + 1, pkg.end - 1],
      libraryRange: [lib.start + 1, lib.end - 1],
      callStart: d.start,
      callEnd: close.end,
      binding,
    });
  }
  return found;
}

/** Libraries `resources/xsjs.d.ts` types already (`sap.hana.xs.libs.dbutils`, `sap.hana.testtools.*`). */
export function isCatalogLibrary(packageName: string, libraryName: string): boolean {
  return Object.prototype.hasOwnProperty.call(XSJS_IMPORT_MODULES, `${packageName}:${libraryName}`);
}

/** SAP-delivered packages (`sap.*`) live in the SAP HANA repository, not in the workspace. */
export function isSapDeliveredPackage(packageName: string): boolean {
  return packageName === 'sap' || packageName.startsWith('sap.');
}

/** `a.b.c`, `lib` → `a/b/c/lib.xsjslib`. */
export function libraryPath(packageName: string, libraryName: string): string {
  return [...packageName.split('.').filter((s) => s.length > 0), `${libraryName}.xsjslib`].join('/');
}

/**
 * The candidate nearest the importing file: the most leading folders in common with it, then the
 * shortest path. Paths use `/` or `\`.
 */
export function pickNearest(importerPath: string, candidates: readonly string[]): string | undefined {
  const split = (p: string) => p.split(/[\\/]+/).filter(Boolean).map((s) => s.toLowerCase());
  const from = split(importerPath).slice(0, -1);
  let best: { path: string; common: number; length: number } | undefined;
  for (const c of candidates) {
    const parts = split(c);
    let common = 0;
    while (common < from.length && common < parts.length && from[common] === parts[common]) common++;
    if (!best || common > best.common || (common === best.common && parts.length < best.length)) {
      best = { path: c, common, length: parts.length };
    }
  }
  return best?.path;
}

export interface LibraryMember {
  readonly name: string;
  readonly kind: 'function' | 'variable';
  readonly keyword: 'function' | 'var' | 'let' | 'const';
  /** Parameter list of a function, e.g. `(name, options)`. */
  readonly params?: string;
  /** Offset of the name in the library text. */
  readonly start: number;
  /** Text of a `/** … *\/` comment right before the declaration, without the comment markers. */
  readonly doc?: string;
}

/** The JSDoc comment that ends right before `offset` (only whitespace between), cleaned. */
function docBefore(text: string, offset: number): string | undefined {
  let i = offset;
  while (i > 0 && /\s/.test(text[i - 1])) i--;
  if (!text.startsWith('*/', i - 2)) return undefined;
  const open = text.lastIndexOf('/**', i - 2);
  if (open < 0) return undefined;
  const body = text.slice(open + 3, i - 2);
  const lines = body.split(/\r?\n/).map((l) => l.replace(/^\s*\*?\s?/, '').trimEnd());
  const doc = lines.join('\n').trim();
  return doc || undefined;
}

/** HTML tags that JSDoc comments use for layout. VS Code leaves them out of a card and keeps their content. */
const DOC_HTML_TAGS = new Set(
  'a b big blockquote br center code dd div dl dt em font h1 h2 h3 h4 h5 h6 hr i img li ol p pre s small span strong sub sup table tbody td tfoot th thead tr tt u ul'.split(' ')
);

/**
 * A JSDoc comment as Markdown for a card (§8.2 rule 5): `<string>` in `{Array<string>}` is escaped, because VS Code
 * drops unknown HTML tags. Code spans, links (`<https://…>`) and HTML tags stay as they are.
 */
export function docMarkdown(doc: string): string {
  return doc.replace(/(`+)[\s\S]*?\1|<(?=\/?([a-zA-Z][\w-]*)[\s/>])/g, (match, ticks: string | undefined, tag: string | undefined) =>
    ticks || !tag || DOC_HTML_TAGS.has(tag.toLowerCase()) ? match : `\\${match}`
  );
}

type ContainerKind = 'block' | 'for-head' | 'other';

/** Statement keywords whose `( … )` is followed by a statement block. */
const BLOCK_HEADS = new Set(['if', 'for', 'while', 'with', 'catch', 'switch']);
/** Keywords followed directly by a statement block. */
const BLOCK_KEYWORDS = new Set(['else', 'try', 'finally', 'do']);

/**
 * Whether the `{` at `k` opens a statement block. `parenOpener` is the index of the `(` whose `)`
 * comes right before it, or -1. After `)`, the block belongs to a statement head (`if (…) {`);
 * otherwise it is a function or method body. An object literal taken for a block (`a: {`) does no
 * harm: it cannot hold a `var` statement, and a function inside it opens an `other` container.
 */
function blockKind(tokens: readonly JsToken[], k: number, parenOpener: number): ContainerKind {
  const prev = tokens[k - 1];
  if (!prev || prev.text === ';' || prev.text === '}' || prev.text === '{' || prev.text === ':') return 'block';
  if (prev.text === ')') return parenOpener > 0 && BLOCK_HEADS.has(tokens[parenOpener - 1].text) ? 'block' : 'other';
  return prev.kind === 'word' && BLOCK_KEYWORDS.has(prev.text) ? 'block' : 'other';
}

/**
 * Top-level declarations of a library, in text order: function declarations and every declarator
 * of a top-level `var` / `let` / `const` statement, plus every `var` declarator inside top-level
 * statement blocks and `for` heads, since `var` is scoped to the whole file. A variable whose
 * value starts with `function` is a function with that parameter list.
 */
export function listLibraryMembers(text: string, tokens: readonly JsToken[] = scanJsTokens(text)): LibraryMember[] {
  const members: LibraryMember[] = [];
  const paramsAt = (openIdx: number): { text: string; end: number } | undefined => {
    if (tokens[openIdx]?.text !== '(') return undefined;
    let d = 0;
    for (let j = openIdx; j < tokens.length; j++) {
      if (tokens[j].text === '(') d++;
      else if (tokens[j].text === ')' && --d === 0) {
        return { text: text.slice(tokens[openIdx].start, tokens[j].end).replace(/\s+/g, ' '), end: j };
      }
    }
    return undefined;
  };
  // Open brackets around the current token. A `var` inside statement blocks (`if (…) { … }`,
  // `try { … }`, a bare `{ … }`) or in a `for (…)` head still declares a library property; one
  // inside a function body or an object literal does not. `let`, `const` and function
  // declarations count only outside every bracket.
  const open: { kind: ContainerKind; at: number }[] = [];
  let closedParenAt = -1; // opener of the `)` right before the current token
  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k];
    const prev = tokens[k - 1];
    if (t.kind === 'punct') {
      const after = closedParenAt;
      closedParenAt = -1;
      if (t.text === '(') open.push({ kind: prev?.text === 'for' ? 'for-head' : 'other', at: k });
      else if (t.text === '[') open.push({ kind: 'other', at: k });
      else if (t.text === '{') open.push({ kind: blockKind(tokens, k, after), at: k });
      else if (t.text === '}' || t.text === ']') open.pop();
      else if (t.text === ')') closedParenAt = open.pop()?.at ?? -1;
      continue;
    }
    closedParenAt = -1;
    if (t.kind !== 'word') continue;
    const atStatementStart = !prev || prev.text === ';' || prev.text === '}' || prev.text === ')' || prev.text === '{' || prev.text === ':';
    const topLevel = open.length === 0;
    if (!topLevel) {
      if (t.text !== 'var') continue;
      const top = open[open.length - 1];
      const inForHead = top.kind === 'for-head' && prev?.text === '(';
      if (!open.every((c, i) => c.kind === 'block' || (i === open.length - 1 && inForHead))) continue;
      if (!atStatementStart && !inForHead) continue;
    }
    if (t.text === 'function' && atStatementStart && tokens[k + 1]?.kind === 'word') {
      const name = tokens[k + 1];
      members.push({
        name: name.text, kind: 'function', keyword: 'function', params: paramsAt(k + 2)?.text ?? '()',
        start: name.start, doc: docBefore(text, t.start),
      });
      continue;
    }
    if ((t.text === 'var' || t.text === 'let' || t.text === 'const') && (atStatementStart || !topLevel)) {
      const keyword = t.text;
      const doc = docBefore(text, t.start);
      // declarators: NAME [= value] { , NAME [= value] } up to `;` or the end of the statement at this depth
      let j = k + 1;
      let first = true;
      while (j < tokens.length && tokens[j].kind === 'word') {
        const name = tokens[j];
        let kind: LibraryMember['kind'] = 'variable';
        let params: string | undefined;
        if (tokens[j + 1]?.text === '=' && tokens[j + 2]?.text === 'function') {
          const p = paramsAt(tokens[j + 3]?.kind === 'word' ? j + 4 : j + 3);
          kind = 'function';
          params = p?.text ?? '()';
        }
        members.push({ name: name.text, kind, keyword, params, start: name.start, doc: first ? doc : undefined });
        first = false;
        // skip the initializer to the next `,` or `;` at the declaration's depth
        let d = 0;
        let m = j + 1;
        for (; m < tokens.length; m++) {
          const x = tokens[m].text;
          if (x === '(' || x === '[' || x === '{') d++;
          else if (x === ')' || x === ']' || x === '}') {
            if (d === 0) break;
            d--;
          } else if (d === 0 && (x === ',' || x === ';')) break;
        }
        if (tokens[m]?.text !== ',') {
          j = m;
          break;
        }
        j = m + 1;
      }
      k = Math.max(k, j - 1);
    }
  }
  return members;
}

export interface MemberAccess {
  readonly imp: XsjsImport;
  /** Member name typed so far (completion) or under the cursor (hover, definition). */
  readonly member: string;
  readonly memberStart: number;
  readonly memberEnd: number;
}

const IDENT = /[A-Za-z0-9_$]/;

/**
 * The library member at `offset`: `X.member` where `X` is bound to an import of the file, or
 * `$.<package>.<library>.member`. At a cursor right after the dot, `member` is empty.
 */
export function memberAccessAt(text: string, offset: number, imports: readonly XsjsImport[], tokens: readonly JsToken[] = scanJsTokens(text)): MemberAccess | undefined {
  if (tokens.some((t) => t.kind === 'literal' && offset > t.start && offset < t.end)) return undefined;
  let start = offset;
  while (start > 0 && IDENT.test(text[start - 1])) start--;
  let end = offset;
  while (end < text.length && IDENT.test(text[end])) end++;
  const before = /((?:[A-Za-z_$][\w$]*\s*\.\s*)+)$/.exec(text.slice(0, start));
  if (!before) return undefined;
  const chain = before[1].split('.').map((s) => s.trim()).filter(Boolean);
  const imp =
    chain.length === 1
      ? [...imports].reverse().find((i) => i.binding === chain[0])
      : chain[0] === '$'
        ? imports.find((i) => `${i.packageName}.${i.libraryName}` === chain.slice(1).join('.'))
        : undefined;
  if (!imp) return undefined;
  return { imp, member: text.slice(start, end), memberStart: start, memberEnd: end };
}

/** The `$.import` string argument at `offset`, if any. */
export function importArgumentAt(imports: readonly XsjsImport[], offset: number): { imp: XsjsImport; which: 'package' | 'library' } | undefined {
  for (const imp of imports) {
    if (offset >= imp.packageRange[0] && offset <= imp.packageRange[1]) return { imp, which: 'package' };
    if (offset >= imp.libraryRange[0] && offset <= imp.libraryRange[1]) return { imp, which: 'library' };
  }
  return undefined;
}

/** `$.a.b.lib` chain segment at `offset` that names an imported library (definition on the chain). */
export function libraryChainAt(text: string, offset: number, imports: readonly XsjsImport[]): XsjsImport | undefined {
  let start = offset;
  while (start > 0 && /[\w$.\s]/.test(text[start - 1]) && text[start - 1] !== '\n') start--;
  let end = offset;
  while (end < text.length && IDENT.test(text[end])) end++;
  const m = /\$\s*\.\s*([\w$]+(?:\s*\.\s*[\w$]+)*)$/.exec(text.slice(start, end));
  if (!m) return undefined;
  const chain = m[1].replace(/\s+/g, '');
  return imports.find((i) => `${i.packageName}.${i.libraryName}` === chain);
}
