/**
 * Layout drill for the SQL formatter: inputs made from valid SQL whose formatted output is known beforehand (M1, M2)
 * or must keep the safety invariants (M3), and the checks of the layout invariants L1–L5.
 *
 * Where a statement, a block, a clause or a parenthesis starts is decided here, on the independent lexer of the
 * conformance harness. Nothing is read from the formatter but its output, so the drill cannot repeat its mistakes.
 *
 * Spec: docs/specs/diagnostics/conformance-harness.md §5
 */
import * as fs from 'node:fs';
import { HIERARCHY_CLAUSE_FUNCTIONS, HIERARCHY_CLAUSE_STARTERS, SQL_TYPE_ARG_NAMES } from '../../src/analyzer/keyword-sets';
import { formatDocument } from '../../src/formatter/dispatch';
import { loadFixtureCases, scanLexemes, type FormatterProfile } from './conformance';
import { relativeToRepo, sampleLanguageId, walkSamples } from './samples';

// ---------------------------------------------------------------------------
// Profiles, seed and sources (§5.1)
// ---------------------------------------------------------------------------

/** Spaces per level of every profile (`indentSize: 0` without an editor), and the width of a tab. */
const UNIT = 4;

export const DRILL_PROFILES: readonly FormatterProfile[] = [
  { name: 'default', options: {} },
  { name: 'narrow', options: { maxLineLength: 40 } },
  {
    name: 'all-lists',
    options: {
      oneItemPerLine: ['select', 'from', 'groupBy', 'orderBy', 'set', 'columnDefinitions', 'parameters', 'insertColumns', 'values'],
    },
  },
  { name: 'leading-comma', options: { commaPosition: 'leading' } },
  { name: 'case-inline', options: { caseLayout: 'inline' } },
  { name: 'tabs', options: { indentStyle: 'tabs' } },
  { name: 'lower-case', options: { keywordCase: 'lower' } },
];

/** Every random choice of the drill comes from this seed and the ID of the input. */
export const DRILL_SEED = 1;

export type Random = () => number;

/** A generator of numbers in [0, 1) that depends on the seed and the input alone (mulberry32 over an FNV-1a hash). */
export function randomFor(seed: number, id: string): Random {
  let h = 0x811c9dc5 ^ seed;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T>(random: Random, items: readonly T[]): T => items[Math.floor(random() * items.length)];

export interface DrillSource {
  /** The repository path of a sample, or `<fixture file>#<case title>`. */
  readonly id: string;
  readonly text: string;
  readonly languageId: string;
}

const SQLSCRIPT_LANGUAGES: ReadonlySet<string> = new Set([
  'sql', 'hanasql', 'hdbprocedure', 'hdbfunction', 'hdbtablefunction', 'hdbscalarfunction', 'hdblibrary', 'hdbtrigger',
]);

/** The SQLScript samples outside `samples/broken/`. */
export function drillSamples(): DrillSource[] {
  return walkSamples({ includeBroken: false }).flatMap((file) => {
    const languageId = sampleLanguageId(file);
    if (!languageId || !SQLSCRIPT_LANGUAGES.has(languageId)) return [];
    return [{ id: relativeToRepo(file), text: fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'), languageId }];
  });
}

/** The samples and every conformance fixture case. */
export function drillSources(): DrillSource[] {
  const fixtures = loadFixtureCases().map((c) => ({ id: `${c.file}#${c.title}`, text: c.text, languageId: c.languageId }));
  // a macro line ends at its line break, so other white space is another text
  return [...drillSamples(), ...fixtures.filter((f) => !/^##/m.test(f.text))];
}

// ---------------------------------------------------------------------------
// Tokens
// ---------------------------------------------------------------------------

export interface DrillToken {
  /** `verbatim`: a `hanasql-format off` region, or the rest of an R or GraphScript routine after its `BEGIN`. */
  readonly kind: 'word' | 'comment' | 'other' | 'verbatim';
  /** Words in upper case, comments and verbatim regions as written. */
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

const PRAGMA_OFF = /^(?:--|\/\*)\s*hanasql-format\s*:?\s*off\b/i;
const PRAGMA_ON = /^(?:--|\/\*)\s*hanasql-format\s*:?\s*on\b/i;
/** The `END` of a routine body in another language, with the rest of its line; not `END TRAVERSE`. */
const FOREIGN_END = /\bEND\b(?!\s+TRAVERSE\b)[ \t]*(?:;[^\n]*|(?=\s*$))/gi;

/** The lexemes of `text`, regions that are copied as written being one token each. */
export function drillTokens(text: string): DrillToken[] {
  const out: DrillToken[] = [];
  let from = 0;
  while (from < text.length) {
    const resume = scanUntilRegion(text, from, out);
    if (resume === null) break;
    from = resume;
  }
  return out;
}

/** Scans up to the end of the next verbatim region. Returns that offset, or null at the end of the text. */
function scanUntilRegion(text: string, from: number, out: DrillToken[]): number | null {
  let foreign = false;
  let offStart = -1;
  let previous = '';
  for (const l of scanLexemes(text, from)) {
    const source = text.slice(l.start, l.end);
    if (offStart >= 0) {
      if (l.kind !== 'comment' || !PRAGMA_ON.test(source)) continue;
      out.push({ kind: 'verbatim', text: text.slice(offStart, l.end), start: offStart, end: l.end });
      return l.end;
    }
    if (l.kind === 'comment') {
      if (PRAGMA_OFF.test(source)) offStart = l.start;
      else out.push({ kind: 'comment', text: source, start: l.start, end: l.end });
      continue;
    }
    out.push({ kind: l.kind, text: l.text, start: l.start, end: l.end });
    if (l.text === ';') foreign = false;
    else if (previous === 'LANGUAGE' && /^(?:R|RLANG|GRAPH)$/.test(l.text)) foreign = true;
    else if (foreign && l.text === 'BEGIN') {
      FOREIGN_END.lastIndex = l.end;
      const close = FOREIGN_END.exec(text);
      const end = close ? close.index + close[0].length : text.trimEnd().length;
      out.push({ kind: 'verbatim', text: text.slice(l.end, end), start: l.end, end });
      return end;
    }
    previous = l.text;
  }
  if (offStart >= 0) out.push({ kind: 'verbatim', text: text.slice(offStart).trimEnd(), start: offStart, end: text.trimEnd().length });
  return null;
}

// ---------------------------------------------------------------------------
// Outline: parentheses, statements and blocks
// ---------------------------------------------------------------------------

export type BlockKind = 'begin' | 'if' | 'while' | 'for' | 'loop' | 'case' | 'case-expression';

export interface DrillBlock {
  readonly kind: BlockKind;
  /** Token index of the opener. */
  readonly open: number;
  /** Token index of the `END`, or -1. */
  close: number;
  /** `WHEN`, `ELSE` and `ELSEIF` of the block itself. */
  readonly parts: number[];
  /** Open parentheses at the opener. */
  readonly parens: number;
  readonly statement: DrillStatement;
  /** A condition (`IF`, `WHEN`) or loop header is being read. */
  header: boolean;
  /** `case-expression`: a `CASE JOIN`. */
  readonly join: boolean;
}

export interface DrillStatement {
  readonly first: number;
  /** Token index of the last token, the `;` included. */
  last: number;
  /** Blocks around the statement. */
  readonly depth: number;
}

export interface DrillOutline {
  /** The code tokens; every index of the outline refers to them. */
  readonly code: readonly DrillToken[];
  readonly statements: readonly DrillStatement[];
  readonly blocks: readonly DrillBlock[];
  /** Opening parenthesis -> its closing one. */
  readonly pairs: ReadonlyMap<number, number>;
  /** The innermost open parenthesis around each token, or -1. */
  readonly paren: readonly number[];
  /** The statement that each token belongs to directly; none for the parts and the `END` of a block. */
  readonly statementOf: readonly (DrillStatement | null)[];
  /** The token lies in a `CASE` expression, outside parentheses that opened inside it. */
  readonly inCase: readonly boolean[];
}

const BLOCK_OPENERS: Readonly<Record<string, BlockKind>> = { IF: 'if', WHILE: 'while', FOR: 'for', LOOP: 'loop', CASE: 'case' };
const BEGIN_MODIFIERS: ReadonlySet<string> = new Set(['SEQUENTIAL', 'PARALLEL', 'EXECUTION', 'AUTONOMOUS', 'TRANSACTION', 'ATOMIC']);

/** The index after the annotation `@Name( ... )` at `at`. */
function annotationEnd(code: readonly DrillToken[], at: number): number {
  let i = at + 2;
  if (code[i]?.text !== '(') return i;
  for (let depth = 0; i < code.length; i++) {
    if (code[i].text === '(') depth++;
    else if (code[i].text === ')' && --depth === 0) return i + 1;
  }
  return i;
}

/** The statement at `first` is `DECLARE EXIT | CONTINUE HANDLER FOR ...`. */
const isHandler = (code: readonly DrillToken[], first: number): boolean =>
  code[first].text === 'DECLARE' && code[first + 2]?.text === 'HANDLER';

export function outlineOf(tokens: readonly DrillToken[]): DrillOutline {
  const code = tokens.filter((t) => t.kind !== 'comment');
  const statements: DrillStatement[] = [];
  const blocks: DrillBlock[] = [];
  const pairs = new Map<number, number>();
  const paren: number[] = [];
  const statementOf: (DrillStatement | null)[] = [];
  const inCase: boolean[] = [];

  const open: DrillBlock[] = [];
  let parens: number[] = [];
  /** The open parentheses around an `SQL FUNCTION` block in a subquery: they go on after its `END`. */
  const around = new Map<DrillBlock, number[]>();
  let current: DrillStatement | null = null;
  /** The next token starts a statement. */
  let starting = true;
  /** The token where a compound statement may open: the first of a statement, or the first after its annotations and its label. */
  let opener = -1;

  const top = (): DrillBlock | undefined => open[open.length - 1];
  const depth = (): number => open.filter((b) => b.kind !== 'case-expression').length;
  const push = (kind: BlockKind, at: number, header: boolean): void => {
    // the condition of an `ELSEIF` or `WHEN` belongs to no statement directly: a `CASE` there is in that of the block
    const statement = (current ?? top()?.statement)!;
    const join = kind === 'case-expression' && code[at + 1]?.text === 'JOIN';
    const block: DrillBlock = { kind, open: at, close: -1, parts: [], parens: parens.length, statement, header, join };
    open.push(block);
    blocks.push(block);
  };

  /** The token at `at` is a word of a block modifier. */
  const modifier = (at: number): void => {
    paren[at] = -1;
    statementOf[at] = current;
    inCase[at] = false;
  };

  for (let i = 0; i < code.length; i++) {
    const { text, kind } = code[i];
    const block = top();
    const own = !!block && block.parens === parens.length;

    if (kind === 'verbatim') {
      paren.push(-1);
      statementOf.push(null);
      inCase.push(false);
      // the body and the `END;` of an R or GraphScript routine
      if (block && block.open === i - 1 && code[i - 1].end === code[i].start) {
        block.close = i;
        open.pop();
      }
      current = null;
      starting = true;
      continue;
    }
    const part = own && /^(?:END|ELSE|ELSEIF|WHEN)$/.test(text);
    if (starting && !part && text !== ';') {
      current = { first: i, last: i, depth: depth() };
      statements.push(current);
      opener = i;
    }
    if (opener === i && text === '@') opener = annotationEnd(code, i);
    // the label of a loop: `l: LOOP`
    if (opener === i && code[i + 1]?.text === ':' && /^(?:FOR|LOOP|WHILE)$/.test(code[i + 2]?.text ?? '')) opener = i + 2;
    // the action of an exit or continue handler is a statement: `DECLARE EXIT HANDLER FOR SQLEXCEPTION IF ...`
    const action = !!current && parens.length === 0 && isHandler(code, current.first) && code[i - 1].text !== 'HANDLER';
    const first = opener === i || (action && !blocks.some((b) => b.statement === current));
    starting = false;

    if (text === ')' && parens.length) pairs.set(parens.pop()!, i);
    paren.push(parens[parens.length - 1] ?? -1);
    statementOf.push(current);
    inCase.push(own && block.kind === 'case-expression');
    if (current) current.last = i;

    if (text === '(') parens.push(i);
    if (text === ';') {
      parens = [];
      while (top()?.kind === 'case-expression') open.pop();
      current = null;
      starting = true;
    }
    if (kind !== 'word') continue;

    if (first && text in BLOCK_OPENERS) {
      push(BLOCK_OPENERS[text], i, text !== 'LOOP');
      if (text === 'LOOP') starting = true;
    } else if (text === 'CASE' && !(/^(?:IN)?SENSITIVE$/.test(code[i + 1]?.text ?? '') && code[i + 2]?.text === 'IDENTITY')) {
      push('case-expression', i, false);
    } else if (text === 'BEGIN') {
      const outer = parens;
      parens = [];
      push('begin', i, false);
      around.set(top()!, outer);
      while (BEGIN_MODIFIERS.has(code[i + 1]?.text)) modifier(++i);
      starting = true;
    } else if (block && own) {
      switch (text) {
        case 'THEN':
          if (block.header && (block.kind === 'if' || block.kind === 'case')) starting = true;
          break;
        case 'DO':
          if (block.header && (block.kind === 'while' || block.kind === 'for')) starting = true;
          break;
        case 'WHEN':
        case 'ELSEIF':
          if (block.kind === 'case' || block.kind === 'case-expression' || block.kind === 'if') block.parts.push(i);
          if (block.kind === 'case' || block.kind === 'if') block.header = true;
          break;
        case 'ELSE':
          if (block.kind === 'case-expression') block.parts.push(i);
          else if ((block.kind === 'if' || block.kind === 'case') && !block.header) {
            block.parts.push(i);
            starting = true;
          }
          break;
        case 'END':
          block.close = i;
          open.pop();
          if (block.kind === 'case-expression') break;
          current = block.statement;
          current.last = i;
          parens = around.get(block) ?? parens;
          // `END FOR UPDATE` after an `SQL FUNCTION`: the `FOR` starts a clause
          if (block.kind !== 'begin' && (code[i + 1]?.text ?? '') in BLOCK_OPENERS) {
            i++;
            paren.push(-1);
            statementOf.push(null);
            inCase.push(false);
          }
          break;
        default:
          break;
      }
      if (starting) block.header = false;
    }
    // `THEN SEQUENTIAL EXECUTION`: part of the header of a branch or loop
    if (starting && text !== 'BEGIN' && code[i + 1]?.text === 'SEQUENTIAL' && code[i + 2]?.text === 'EXECUTION') {
      modifier(++i);
      modifier(++i);
    }
    if (starting) current = null;
  }
  return { code, statements, blocks, pairs, paren, statementOf, inCase };
}

// ---------------------------------------------------------------------------
// M1: reflow (§5.2)
// ---------------------------------------------------------------------------

export const REFLOWS = ['one-line', 'random-1', 'random-2'] as const;
export type Reflow = (typeof REFLOWS)[number];

const lineBreaks = (text: string): number => text.split('\n').length - 1;

/**
 * `text` with other white space between its code tokens. Kept: gaps without white space (but one may open after `,`),
 * the number of line breaks next to a comment or a verbatim region, and blank lines.
 */
export function reflow(text: string, mode: Reflow, random: Random): string {
  const blanks = (): string => (mode === 'one-line' ? ' ' : pick(random, [' ', '  ', '\t', '       ']));
  const indent = (): string => (mode === 'one-line' ? '' : pick(random, ['', '  ', '\t', '            ']));
  const tokens = drillTokens(text);
  let out = '';
  tokens.forEach((t, i) => {
    const before = tokens[i - 1];
    const gap = text.slice(before?.end ?? 0, t.start);
    const breaks = lineBreaks(gap);
    if (!before) out += gap;
    else if (gap === '') out += mode !== 'one-line' && before.text === ',' && t.kind !== 'comment' && random() < 0.3 ? `\n${indent()}` : '';
    else if (breaks > 1 || [before, t].some((x) => x.kind === 'comment' || x.kind === 'verbatim')) {
      out += breaks ? '\n'.repeat(breaks) + indent() : blanks();
    } else out += mode !== 'one-line' && random() < 0.5 ? `\n${indent()}` : blanks();
    out += text.slice(t.start, t.end);
  });
  return out + text.slice(tokens[tokens.length - 1]?.end ?? 0);
}

// ---------------------------------------------------------------------------
// M2: embedding (§5.3)
// ---------------------------------------------------------------------------

export interface Embedding {
  readonly name: string;
  /** The formatted lines around the statement; as input they are joined by blanks. */
  readonly before: readonly string[];
  readonly after: readonly string[];
  readonly level: number;
}

export const EMBEDDINGS: readonly Embedding[] = [
  { name: 'do-block', before: ['DO BEGIN'], after: ['END;'], level: 1 },
  { name: 'procedure', before: ['CREATE PROCEDURE p', 'AS', 'BEGIN'], after: ['END;'], level: 1 },
  {
    name: 'if-branch',
    before: ['DO BEGIN', '    IF :n = 1 THEN', '        n = 2;', '    ELSE'],
    after: ['    END IF;', 'END;'],
    level: 2,
  },
  { name: 'nested-block', before: ['DO BEGIN', '    BEGIN'], after: ['    END;', 'END;'], level: 2 },
];

/** First words of the headerless root statements of HDI artifacts, which exist at the top level only. */
const HDI_ROOTS: ReadonlySet<string> = new Set([
  'PROCEDURE', 'FUNCTION', 'LIBRARY', 'TRIGGER', 'TYPE', 'VIEW', 'TABLE', 'COLUMN', 'ROW', 'STRUCTURED',
]);
/** What `CREATE` makes with a body or a layout of its own at the top level only. */
const TOP_LEVEL_OBJECTS = /^(?:PROCEDURE|FUNCTION|LIBRARY|TRIGGER|STRUCTURED)$/;

/** The statements of a source that can stand in a block, each ending with `;`. */
export function embeddableStatements(source: DrillSource): { readonly id: string; readonly text: string }[] {
  const { code, statements } = outlineOf(drillTokens(source.text));
  const seen = new Set<string>();
  return statements.flatMap((s) => {
    const words = code.slice(s.first, s.last + 1);
    const verb = words[0].text;
    const routine =
      verb === 'DO' ||
      verb === 'USING' ||
      (s.depth === 0 && (HDI_ROOTS.has(verb) || verb === 'BEGIN')) ||
      (verb === 'CREATE' && words.some((w) => TOP_LEVEL_OBJECTS.test(w.text)));
    // an annotation before the `END` of a block is no statement
    const open = words[words.length - 1].text !== ';' && s.last < code.length - 1;
    const text = source.text.slice(words[0].start, words[words.length - 1].end);
    if (routine || open || drillTokens(text).some((t) => t.kind === 'verbatim') || seen.has(text)) return [];
    seen.add(text);
    return [{ id: `${source.id}@${lineBreaks(source.text.slice(0, words[0].start)) + 1}`, text: text.endsWith(';') ? text : `${text};` }];
  });
}

/** The profiles without wrapping. A profile that only sets `maxLineLength` is then `default` and is left out. */
export const EMBEDDING_PROFILES: readonly FormatterProfile[] = DRILL_PROFILES.filter(
  (p) => p.name === 'default' || Object.keys(p.options).some((k) => k !== 'maxLineLength')
).map((p) => ({ name: p.name, options: { ...p.options, maxLineLength: 0 } }));

export const embed = (statement: string, e: Embedding): string => [...e.before, statement, ...e.after].join('\n');

/** The output that `embed` must have: the top-level layout of the statement, shifted by the level of the block. */
export function expectedEmbedding(statement: string, e: Embedding, options: FormatterProfile['options']): string {
  const own = (lines: readonly string[]): string[] =>
    lines.map((l) => {
      const cased = options.keywordCase === 'lower' ? l.toLowerCase() : l;
      return options.indentStyle === 'tabs' ? cased.replace(/ {4}/g, '\t') : cased;
    });
  const unit = options.indentStyle === 'tabs' ? '\t' : ' '.repeat(UNIT);
  const top = formatDocument('hanasql', statement, options).trimEnd();
  const kept = keptLines(top);
  const body = top.split('\n').map((line, i) => {
    if (line === '' || kept.has(i)) return line;
    // a leading comma at column 0 has no indent to give back its two columns to (sql-formatting.md §4.4)
    const outdent = line.startsWith(',') && options.indentStyle !== 'tabs' ? 2 : 0;
    return unit.repeat(e.level).slice(outdent) + line;
  });
  return [...own(e.before), ...body, ...own(e.after), ''].join('\n');
}

/** Lines (from 0) that start inside a token and are copied: of a literal, a verbatim region, or a comment without `*`. */
function keptLines(text: string): Set<number> {
  const out = new Set<number>();
  for (const t of drillTokens(text)) {
    const source = text.slice(t.start, t.end);
    if (!source.includes('\n')) continue;
    const starred = t.kind === 'comment' && source.split('\n').slice(1).every((l) => /^\s*(?:\*|$)/.test(l));
    const first = lineBreaks(text.slice(0, t.start));
    if (!starred) for (let k = 1; k <= lineBreaks(source); k++) out.add(first + k);
  }
  return out;
}

// ---------------------------------------------------------------------------
// M3: slot substitution (§5.4)
// ---------------------------------------------------------------------------

type ExpressionKind = 'value' | 'predicate';

interface Expression {
  readonly name: string;
  readonly kind: ExpressionKind;
  /** `operand` gives a column, or once per expression another expression. */
  readonly build: (operand: () => string, random: Random) => string;
}

const COLUMNS = ['amount', 'region', 'status', 'customer_id', 'net_total', 'valid_from', 'note', 'x', 'qty'] as const;
const between = (random: Random, low: number, high: number): number => low + Math.floor(random() * (high - low + 1));
const times = <T>(n: number, make: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => make(i));

export const EXPRESSIONS: readonly Expression[] = [
  {
    name: 'case',
    kind: 'value',
    build: (o, r) => `CASE ${times(between(r, 1, 3), (i) => `WHEN ${o()} = ${i} THEN ${o()}`).join(' ')} ELSE ${o()} END`,
  },
  {
    name: 'nested-case',
    kind: 'value',
    build: (o) => `CASE WHEN ${o()} > 1 THEN CASE WHEN ${o()} = 2 THEN ${o()} ELSE 0 END ELSE CASE ${o()} WHEN 3 THEN 4 END END`,
  },
  { name: 'scalar-subquery', kind: 'value', build: (o) => `(SELECT MAX(u.price) FROM prices u WHERE u.id = ${o()} AND u.kind = ${o()})` },
  { name: 'exists', kind: 'predicate', build: (o) => `EXISTS (SELECT 1 FROM refunds u WHERE u.id = ${o()} AND u.open = 1)` },
  { name: 'in-subquery', kind: 'predicate', build: (o) => `${o()} IN (SELECT u.id FROM refunds u WHERE u.kind = ${o()})` },
  {
    name: 'nested-calls',
    kind: 'value',
    build: (o) => `COALESCE(UPPER(SUBSTRING(${o()}, 1, 10)), CONCAT(${o()}, LOWER(${o()})), 'nothing found')`,
  },
  {
    name: 'window',
    kind: 'value',
    build: (o) => `SUM(${o()}) OVER (PARTITION BY ${o()}, ${o()} ORDER BY ${o()} DESC, ${o()})`,
  },
  {
    name: 'in-list',
    kind: 'predicate',
    build: (o, r) => `${o()} IN (${times(between(r, 4, 24), (i) => `'item ${i}'`).join(', ')})`,
  },
  { name: 'concat-chain', kind: 'value', build: (o, r) => times(between(r, 4, 12), () => o()).join(" || '-' || ") },
  { name: 'plus-chain', kind: 'value', build: (o, r) => times(between(r, 4, 16), () => o()).join(' + ') },
];

/** `@v` takes a value and `@p` a predicate. */
export const SLOTS: Readonly<Record<string, string>> = {
  'select-single': 'SELECT @v AS r FROM t;',
  'select-first': 'SELECT @v AS r, b FROM t;',
  'select-middle': 'SELECT a, @v AS r, b FROM t;',
  'select-last': 'SELECT a, @v AS r FROM t;',
  'where-before-and': 'SELECT a FROM t WHERE @p AND d = 2;',
  'where-after-and': 'SELECT a FROM t WHERE d = 2 AND @p;',
  'where-before-or': 'SELECT a FROM t WHERE @p OR d = 2;',
  'where-after-or': 'SELECT a FROM t WHERE d = 2 OR @p ORDER BY a;',
  'having-before-and': 'SELECT a FROM t GROUP BY a HAVING @p AND COUNT(*) > 1;',
  'having-after-or': 'SELECT a FROM t GROUP BY a HAVING COUNT(*) > 1 OR @p;',
  'on-before-and': 'SELECT a FROM t INNER JOIN s ON @p AND t.id = s.id WHERE a = 1;',
  'on-after-and': 'SELECT a FROM t LEFT OUTER JOIN s ON t.id = s.id AND @p;',
  'on-after-or': 'SELECT a FROM t LEFT OUTER JOIN s ON t.id = s.id OR @p;',
  'group-by-first': 'SELECT COUNT(*) FROM t GROUP BY @v, b;',
  'group-by-last': 'SELECT COUNT(*) FROM t GROUP BY a, @v;',
  'order-by-first': 'SELECT a FROM t ORDER BY @v DESC, b;',
  'order-by-last': 'SELECT a FROM t ORDER BY a, @v ASC;',
  'partition-by': 'SELECT a, ROW_NUMBER() OVER (PARTITION BY @v, b ORDER BY c) AS rn FROM t;',
  'window-order-by': 'SELECT a, ROW_NUMBER() OVER (PARTITION BY k ORDER BY @v DESC, b) AS rn FROM t;',
  'argument-first': 'SELECT COALESCE(@v, 0) AS r, b FROM t;',
  'argument-last': 'SELECT a, COALESCE(b, @v) AS r FROM t;',
  'set-first': 'UPDATE t SET a = @v, b = 2 WHERE c = 1;',
  'set-last': 'UPDATE t SET b = 2, a = @v WHERE c = 1;',
  assignment: 'DO BEGIN lv = @v; END;',
  return: 'CREATE FUNCTION f (p INTEGER) RETURNS TABLE (r INTEGER) AS BEGIN RETURN SELECT @v AS r FROM t; END;',
  'if-condition': 'DO BEGIN IF @p THEN n = 1; END IF; END;',
  'values-item': 'INSERT INTO t (a, b) VALUES (@v, 1);',
  'merge-on': 'MERGE INTO t USING s ON @p AND t.id = s.id WHEN MATCHED THEN UPDATE SET a = 1;',
  'merge-when': 'MERGE INTO t USING s ON t.id = s.id WHEN MATCHED AND @p THEN UPDATE SET a = 1;',
  'merge-set': 'MERGE INTO t USING s ON t.id = s.id WHEN MATCHED THEN UPDATE SET b = 2, a = @v;',
};

/** `plain` fills the operands with columns, `nested` one of them with another expression. */
export const FILLS = ['plain', 'nested'] as const;

export interface DrillInput {
  readonly id: string;
  readonly text: string;
  readonly languageId: string;
}

const asKind = (text: string, from: ExpressionKind, to: ExpressionKind): string =>
  from === to ? text : to === 'predicate' ? `${text} > 1` : `CASE WHEN ${text} THEN 1 ELSE 0 END`;

/** Every expression in every slot, with both fills. */
export function slotInputs(seed: number = DRILL_SEED): DrillInput[] {
  return Object.entries(SLOTS).flatMap(([slot, template]) =>
    EXPRESSIONS.flatMap((e) =>
      FILLS.map((fill) => {
        const id = `M3/${slot}/${e.name}/${fill}`;
        const random = randomFor(seed, id);
        const column = (): string => pick(random, COLUMNS);
        // every expression has two operands or more, so the first or second one always exists
        const nestedAt = fill === 'nested' ? between(random, 0, 1) : -1;
        let n = 0;
        const operand = (): string => {
          if (n++ !== nestedAt) return column();
          const inner = pick(random, EXPRESSIONS);
          return `(${asKind(inner.build(column, random), inner.kind, 'value')})`;
        };
        const built = e.build(operand, random);
        const text = template.replace(/@([vp])/, (_, k: string) => asKind(built, e.kind, k === 'v' ? 'value' : 'predicate'));
        return { id, text, languageId: 'hanasql' };
      })
    )
  );
}

// ---------------------------------------------------------------------------
// L1–L5: the layout invariants (§1.1, §5.5)
// ---------------------------------------------------------------------------

export type LayoutInvariant = 'L1' | 'L2' | 'L3' | 'L4' | 'L5';
export const LAYOUT_INVARIANTS: readonly LayoutInvariant[] = ['L1', 'L2', 'L3', 'L4', 'L5'];

export interface LayoutViolation {
  readonly invariant: LayoutInvariant;
  /** From 1. */
  readonly line: number;
  readonly detail: string;
  /** L3: the kind of the block. */
  readonly block?: BlockKind;
}

interface OutputLine {
  readonly text: string;
  /** Column of the first character, a tab being one unit wide. */
  readonly indent: number;
  /** The first code token that starts on the line, or -1. */
  readonly first: number;
  /** Nothing places the line: it starts inside a token (literal, comment) or belongs to a verbatim region. */
  readonly kept: boolean;
}

/** Checks a formatted text. `options` are those it was formatted with. */
export function layoutViolations(text: string, options: FormatterProfile['options'] = {}): LayoutViolation[] {
  const tokens = drillTokens(text);
  const outline = outlineOf(tokens);
  const { code, blocks, pairs, paren } = outline;
  const lines = outputLines(text, tokens, code);
  const lineOf = (at: number): number => lineBreaks(text.slice(0, code[at].start));
  const lineIndex = code.map((_, i) => lineOf(i));
  const out: LayoutViolation[] = [];
  const report = (invariant: LayoutInvariant, line: number, detail: string, block?: BlockKind): void => {
    out.push({ invariant, line: line + 1, detail, block });
  };
  const at = (line: number): string => `line ${line + 1} (${lines[line].text.trim().slice(0, 40)})`;

  /** The column of the text of a line: a leading comma is outdented by two columns, the item after it is not. */
  const column = (l: OutputLine): number =>
    l.first >= 0 && code[l.first].text === ',' && l.indent % UNIT === UNIT - 2 ? l.indent + 2 : l.indent;
  /** What nested lines of a line are relative to: one level more for `<target> = SELECT` (sql-formatting.md §5.1). */
  const base = (line: number): number => column(lines[line]) + (isPrefixLine(outline, lineIndex, line) ? UNIT : 0);
  /** The lines from after the line of `from` whose first token is before `to`. */
  const linesIn = (from: number, to: number): number[] => {
    const inside: number[] = [];
    for (let l = lineIndex[from] + 1; l < lines.length; l++) {
      if (lines[l].first >= to) break;
      if (lines[l].first > from && !lines[l].kept) inside.push(l);
    }
    return inside;
  };

  // Lines that start with a closer belong to the line of its opener, which may be the one that holds the `(`: an inner
  // `)` is checked with its own pair, the `END` of a `CASE` expression by L3 (sql-formatting.md §4.2, §6.4).
  const caseEnds = new Set(blocks.filter((b) => b.kind === 'case-expression').map((b) => b.close));
  for (const [open, close] of pairs) {
    const holder = lineIndex[open];
    for (const l of linesIn(open, close)) {
      if (caseEnds.has(lines[l].first) || code[lines[l].first].text === ')') continue;
      if (column(lines[l]) <= base(holder)) report('L1', l, `not deeper than ${at(holder)}, which opens the parenthesis around it`);
    }
    const last = lineIndex[close];
    if (last !== holder && lines[last].first === close && column(lines[last]) !== base(holder)) {
      report('L1', last, `not at the indent of ${at(holder)}, which holds its "("`);
    }
  }

  const clauses = clausesOf(outline);
  /** The first token of the join clause that a `CASE JOIN` at `open` belongs to, or -1 (sql-formatting.md §4.3). */
  const joinOf = (open: number): number =>
    Math.max(-1, ...clauses.filter(([from, to]) => from <= open && open < to && paren[from] === paren[open]).map(([from]) => from));
  const joinEnds = new Set(blocks.filter((b) => b.join && joinOf(b.open) >= 0).map((b) => b.close));
  for (const [start, end] of clauses) {
    const holder = lineIndex[start];
    for (const l of linesIn(start, end)) {
      if (code[lines[l].first].text === ')') continue; // placed by L1
      if (joinEnds.has(lines[l].first)) continue; // placed by L3
      if (column(lines[l]) <= base(holder)) report('L2', l, `continues the ${code[start].text} clause, but is not deeper than ${at(holder)}`);
    }
  }

  // A `CASE` expression is relative to the text of its clause or block header, unless it starts its line.
  const contexts = [...clauses, ...hierarchyClausesOf(outline), ...headersOf(outline)];
  const caseBase = (open: number): number => {
    const own = base(lineIndex[open]);
    if (lines[lineIndex[open]].first === open) return own;
    const start = Math.max(-1, ...contexts.filter(([from, to]) => from < open && open < to).map(([from]) => from));
    return start < 0 ? own : Math.max(own, base(lineIndex[start]) + UNIT);
  };

  /** The number of blocks around each statement, by its first token. */
  const depthOf = new Map(outline.statements.map((s) => [s.first, s.depth]));
  for (const b of blocks) {
    if (b.kind === 'case-expression' && !b.join && options.caseLayout === 'inline') continue; // wrapping alone places it
    const join = b.join ? joinOf(b.open) : -1;
    const holder = lineIndex[join >= 0 ? join : b.open];
    const own = b.kind === 'case-expression' && join < 0 ? caseBase(b.open) : base(holder);
    const partLevel = b.kind === 'if' ? own : own + UNIT;
    const bodyLevel = b.kind === 'case' ? own + 2 * UNIT : own + UNIT;
    const closed = b.close >= 0 ? b.close : code.length;
    const parts = new Set(b.parts);
    for (const l of linesIn(b.open, closed)) {
      if (code[lines[l].first].text === ')') continue; // placed by L1
      if (parts.has(lines[l].first)) {
        if (column(lines[l]) !== partLevel) report('L3', l, `${code[lines[l].first].text} is not at the level of its block, opened on ${at(holder)}`, b.kind);
      } else if (b.kind !== 'case-expression' && depthOf.get(lines[l].first) === b.statement.depth + 1) {
        if (column(lines[l]) !== bodyLevel) report('L3', l, `a statement at column ${column(lines[l])}, not ${bodyLevel}, in the block opened on ${at(holder)}`, b.kind);
      } else if (column(lines[l]) <= own) report('L3', l, `not deeper than ${at(holder)}, which opens the block around it`, b.kind);
    }
    const last = b.close >= 0 ? lineIndex[b.close] : holder;
    if (last !== holder && lines[last].first === b.close && column(lines[last]) !== own) {
      report('L3', last, `END is at column ${column(lines[last])}, not ${own}, for the block opened on ${at(holder)}`, b.kind);
    }
  }

  const max = options.maxLineLength ?? 120;
  if (max > 0) {
    const breaks = breakPoints(tokens, code, outline);
    lines.forEach((line, l) => {
      if (line.kept || line.first < 0) return;
      const on = code.map((_, i) => i).slice(line.first).filter((i) => lineIndex[i] === l);
      const last = code[on[on.length - 1]];
      if (last.text.includes('\n')) return;
      const lineStart = code[line.first].start - line.text.search(/\S/);
      const width = line.indent + text.slice(code[line.first].start, last.end).length;
      const candidate = on.find((i) => i > line.first && breaks.has(i) && !(i === line.first + 1 && code[line.first].text === ','));
      if (width > max && candidate !== undefined) {
        report('L4', l, `${width} columns, although it can break at column ${code[candidate].start - lineStart}`);
      }
    });
  }

  lines.forEach((line, l) => {
    if (line.kept || line.text === '') return;
    const pad = /^\s*/.exec(line.text)![0];
    const allowed = options.indentStyle === 'tabs' ? /^\t*$/.test(pad) : /^ *$/.test(pad) && column(line) % UNIT === 0;
    if (!allowed) report('L5', l, `an indent of ${line.indent} columns is no multiple of ${UNIT}`);
  });
  return out.sort((a, b) => a.line - b.line || a.invariant.localeCompare(b.invariant));
}

function outputLines(text: string, tokens: readonly DrillToken[], code: readonly DrillToken[]): OutputLine[] {
  const inside = new Set<number>();
  for (const t of tokens) {
    const from = lineBreaks(text.slice(0, t.start));
    if (t.kind === 'verbatim') inside.add(from);
    for (let k = 1; k <= lineBreaks(text.slice(t.start, t.end)); k++) inside.add(from + k);
  }
  let offset = 0;
  let next = 0;
  return text.split('\n').map((line, i) => {
    const end = offset + line.length;
    while (next < code.length && code[next].start < offset) next++;
    const first = next < code.length && code[next].start <= end && text.slice(offset, code[next].start).trim() === '' ? next : -1;
    offset = end + 1;
    const pad = /^\s*/.exec(line)![0];
    return { text: line, indent: pad.replace(/\t/g, ' '.repeat(UNIT)).length, first, kept: inside.has(i) };
  });
}

/** The line holds `<target> = SELECT`, `<target> := WITH` or `RETURN SELECT` from the start of the statement. */
function isPrefixLine({ code, statements }: DrillOutline, lineIndex: readonly number[], line: number): boolean {
  return statements.some((s) => {
    if (lineIndex[s.first] !== line) return false;
    for (let i = s.first + 1; i <= Math.min(s.last, s.first + 4) && lineIndex[i] === line; i++) {
      if (/^(?:SELECT|WITH)$/.test(code[i].text)) {
        return /^:?=$/.test(code[i - 1].text) || (code[i - 1].text === 'RETURN' && i === s.first + 1);
      }
    }
    return false;
  });
}

/** The headers of blocks as `[first token, its THEN or DO]`: `IF`, `ELSEIF`, `WHILE`, `FOR`, statement `CASE` and its `WHEN`. */
function headersOf({ code, blocks, paren, inCase }: DrillOutline): [number, number][] {
  return blocks
    .filter((b) => b.kind === 'if' || b.kind === 'while' || b.kind === 'for' || b.kind === 'case')
    .flatMap((b) =>
      [b.open, ...b.parts.filter((i) => code[i].text !== 'ELSE')].map((from): [number, number] => {
        const end = code.findIndex((t, i) => i > from && (b.parts.includes(i) || (paren[i] === -1 && !inCase[i] && /^(?:THEN|DO)$/.test(t.text))));
        return [from, end < 0 ? code.length : end];
      })
    );
}

const JOIN_WORDS: ReadonlySet<string> = new Set(['INNER', 'LEFT', 'RIGHT', 'FULL', 'CROSS', 'NATURAL', 'JOIN']);
const JOIN_PHRASE_WORDS: ReadonlySet<string> = new Set([...JOIN_WORDS, 'OUTER']);
/** The words from a join cardinality to its `JOIN`. */
const CARDINALITY = /^(?:MANY|ONE|EXACT ONE) TO (?:MANY|ONE|EXACT ONE) (?:CASE )?JOIN\b(?! \])/;
const SET_OPERATORS: ReadonlySet<string> = new Set(['UNION', 'INTERSECT', 'EXCEPT', 'MINUS']);

/**
 * The clauses of every statement and subquery as `[first token, first token of what follows]`
 * (sql-formatting.md §4.3). A join with its `ON` is one clause, and so is each common table expression.
 */
function clausesOf(outline: DrillOutline): [number, number][] {
  const { code, statements, pairs, paren, statementOf, inCase } = outline;
  const out: [number, number][] = [];
  const read = (direct: readonly number[], end: number, statement: boolean): void => {
    const starts = clauseStarts(direct, code, inCase, statement);
    // `FROM SQL FUNCTION ... BEGIN`: the block is placed by L3
    starts.forEach((s, k) => out.push([s, Math.min(starts[k + 1] ?? end, direct.find((i) => i > s && code[i].text === 'BEGIN') ?? end)]));
  };
  for (const s of statements) {
    const direct: number[] = [];
    for (let i = s.first; i <= s.last; i++) if (paren[i] === -1 && statementOf[i] === s) direct.push(i);
    read(direct, s.last + 1, true);
  }
  for (const [open, close] of pairs) {
    if (!/^(?:SELECT|WITH)$/.test(code[open + 1].text)) continue;
    const direct: number[] = [];
    for (let i = open + 1; i < close; i++) if (paren[i] === open) direct.push(i);
    read(direct, close, false);
  }
  return out;
}

/** The clauses of the `HIERARCHY*` functions as `[first token, first token of what follows]` (sql-formatting.md §4.2, `hier`). */
function hierarchyClausesOf({ code, pairs, paren }: DrillOutline): [number, number][] {
  return [...pairs].flatMap(([open, close]) => {
    if (!HIERARCHY_CLAUSE_FUNCTIONS.has(code[open - 1]?.text)) return [];
    const starts = code.flatMap((t, i) => (paren[i] === open && HIERARCHY_CLAUSE_STARTERS.has(t.text) ? [i] : []));
    return starts.map((s, k): [number, number] => [s, starts[k + 1] ?? close]);
  });
}

function clauseStarts(direct: readonly number[], code: readonly DrillToken[], inCase: readonly boolean[], statement: boolean): number[] {
  const verb = code[direct[0]]?.text ?? '';
  // privileges and grantees; audit actions; the clauses of a structured filter (sql-formatting.md §6.3, sql-sqlscript.md §6)
  if (verb === 'GRANT' || verb === 'REVOKE' || verb === 'STRUCTURED' || code[direct[1]]?.text === 'STRUCTURED') return [];
  if (verb === 'CREATE' && code[direct[1]]?.text === 'AUDIT') return [];
  const starts: number[] = [];
  let clause = '';
  let query = false;
  /** Up to this position of `direct`, the words belong to the join phrase of the last cardinality. */
  let phraseEnd = -1;
  const start = (i: number, name: string): void => {
    starts.push(i);
    clause = name;
  };
  direct.forEach((i, k) => {
    const word = code[i].text;
    const previous = code[direct[k - 1]]?.text ?? '';
    const next = code[direct[k + 1]]?.text ?? '';
    if (inCase[i]) return;
    // the next common table expression: its line starts with the comma or right after it
    if (clause === 'WITH' && (word === ',' || previous === ',')) start(i, 'WITH');
    // `UNION ALL (SELECT ...)`: the query in parentheses stands at the level of the operator, like a `SELECT`
    if (word === '(' && SET_OPERATORS.has(clause)) {
      query = true;
      start(i, word);
    }
    if (code[i].kind !== 'word' || previous === '.' || next === '.') return;
    const words = direct.slice(k, k + 8).map((d) => code[d].text);
    const cardinality = k > phraseEnd && CARDINALITY.test(words.join(' '));
    if (cardinality) phraseEnd = k + words.indexOf('JOIN');
    if (word === 'SELECT') {
      query = true;
      start(i, word);
    } else if (word === 'WITH' && (k === 0 || /^(?:=|:=|RETURN)$/.test(previous))) start(i, word);
    else if (word === 'FROM' && query) start(i, word);
    else if (word === 'WHERE' || word === 'HAVING' || word === 'LIMIT') start(i, word);
    else if ((word === 'GROUP' || word === 'ORDER') && next === 'BY') start(i, word);
    else if (word === 'INTO' && query && clause === 'SELECT') start(i, word);
    else if (SET_OPERATORS.has(word) && query) {
      query = false;
      start(i, word);
    } else if (cardinality && /^(?:FROM|JOIN)$/.test(clause) && !JOIN_PHRASE_WORDS.has(previous)) start(i, 'JOIN');
    else if (word === 'CASE' && next === 'JOIN' && k > phraseEnd && /^(?:FROM|JOIN)$/.test(clause) && !JOIN_PHRASE_WORDS.has(previous)) start(i, 'JOIN');
    else if (JOIN_WORDS.has(word) && k > phraseEnd && /^(?:FROM|JOIN)$/.test(clause) && !JOIN_PHRASE_WORDS.has(previous) && next !== ']' && !(next === '(' && /^(?:LEFT|RIGHT)$/.test(word))) start(i, 'JOIN');
    else if (!statement) return;
    else if (word === 'VALUES' && /^(?:INSERT|UPSERT|REPLACE)$/.test(verb)) start(i, word);
    else if (word === 'SET' && verb === 'UPDATE' && clause === '') start(i, word);
    else if (verb === 'MERGE' && /^(?:USING|ON|WHEN)$/.test(word)) start(i, word);
  });
  return starts;
}

const VALUE_END = /^(?:[)\]]|['"0-9A-Z_\u00C0-\uFFFF].*)$/s;
/** Words that no operand ends with, so that a sign after them is unary. */
const BEFORE_OPERAND: ReadonlySet<string> = new Set([
  'SELECT', 'DISTINCT', 'ALL', 'WHERE', 'HAVING', 'ON', 'BY', 'AND', 'OR', 'NOT', 'WHEN', 'THEN', 'ELSE', 'CASE', 'IN', 'LIKE',
  'BETWEEN', 'RETURN', 'DEFAULT', 'VALUES', 'LIMIT', 'OFFSET', 'SET', 'IF', 'ELSEIF', 'WHILE', 'WITH', 'TOP', 'IS', 'ESCAPE',
]);

/** Code tokens that a line may start with when it is too long (sql-formatting.md §4.6). */
function breakPoints(tokens: readonly DrillToken[], code: readonly DrillToken[], { paren, inCase }: DrillOutline): Set<number> {
  const out = new Set<number>();
  /** The token is an argument of a type, as in `DECIMAL(15, 2)`. */
  const inType = (i: number): boolean => SQL_TYPE_ARG_NAMES.has(code[paren[i] - 1]?.text) && code[paren[i] - 2]?.text !== 'NEW';
  const afterComment = new Set(tokens.filter((_, i) => tokens[i - 1]?.kind === 'comment'));
  /** Open `BETWEEN`s by parenthesis: their `AND` is no break point. */
  const ranges = new Map<number, number>();
  code.forEach((t, i) => {
    const previous = code[i - 1];
    const open = ranges.get(paren[i]) ?? 0;
    if (t.text === 'BETWEEN') ranges.set(paren[i], open + 1);
    if (!previous || t.text === ')' || t.text === ';') return;
    if (t.text === 'AND' && open > 0) {
      ranges.set(paren[i], open - 1);
      return;
    }
    if (afterComment.has(t)) return;
    const binary = /^(?:\|\||[-+*/%])$/.test(t.text) && VALUE_END.test(previous.text) && !BEFORE_OPERAND.has(previous.text);
    // the words of a `CASE` expression, but not the first `WHEN` directly after `CASE`
    const branch = inCase[i] && /^(?:WHEN|THEN|ELSE|END)$/.test(t.text) && previous.text !== 'CASE';
    if ((previous.text === ',' && !inType(i)) || t.text === 'AND' || t.text === 'OR' || binary || branch) out.add(i);
  });
  return out;
}

/** The violations of `input` formatted under `profile`. */
export function layoutViolationsOf(input: DrillInput, profile: FormatterProfile): LayoutViolation[] {
  return layoutViolations(formatDocument(input.languageId, input.text, profile.options), profile.options);
}

/** The violations of `input` under every profile, one line each with the profiles that have it. */
export function layoutProblems(input: DrillInput): string[] {
  const found = new Map<string, string[]>();
  for (const profile of DRILL_PROFILES) {
    for (const v of layoutViolationsOf(input, profile)) {
      const problem = `line ${v.line}: ${v.detail}`;
      const key = `${v.invariant} ${problem}`;
      found.set(key, [...(found.get(key) ?? []), profile.name]);
    }
  }
  return [...found].map(([key, profiles]) => `layout ${key.slice(0, 2)} [${profiles.join(', ')}] ${key.slice(3)}`);
}
