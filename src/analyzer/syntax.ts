import { isKeyValueArtifact } from '../formatter/detect';
import { DEDICATED_ARTIFACT_LANGUAGES, JSON_ARTIFACT_LANGUAGES, SQL_LANGUAGES } from '../formatter/dispatch';
import { maskForeignBodies } from './foreign-bodies';
import { tokenize, type Token } from '../formatter/tokenizer';
import { analyzeCgulSyntax, analyzeXmlSyntax, CGUL_SYNTAX_LANGUAGES, XML_SYNTAX_LANGUAGES } from './artifact-syntax';
import { FUNCTIONS as FMT_FUNCTIONS, KEYWORDS as FMT_KEYWORDS, RESERVED as FMT_RESERVED } from '../formatter/keywords';
import { withClauseWordColumns } from './clause-columns';
import { mergeLibraryMembers } from './library-operands';
import { analyzeDelimiters, type DelimAnalysisOptions, type DelimAnalysisResult, type DelimTokenInput } from './delimiters';
import { embeddedOffset, type EmbeddedSql, mapEmbeddedDiagnostics, unescapeKvString, unescapeSqlLiterals } from './embedded-sql';
import { staticStringLiterals } from './string-literals';
import { parseJsonAstWithErrors } from './json-parser';
import { checkSqlSelectClauseOrder, isPrivilegeSelect } from './sql-order';
import { checkCorrelatedTopOrderBy } from './sql-order-by';
import { checkSqlScriptOrderAndContext } from './sql-context';
import { macroBranches } from './macro-branches';
import { checkODataBlocks, checkODataKeywords } from './odata-blocks';
import { checkSqlLexicalIntegrity, dedupeLexicalCascade, endKindWord, isCaseJoinAt, isGeneratedRowEnd, isIdentityCaseAt } from './sql-lexical';
import { createClauseHooks, isJoinCardinalityAt, type ExecStatement, type StatementOutcome, type TokenEdge } from './sql-clauses';
import { parseRoutineHeader } from './sql-header';
import { findReservedDeclaredNames } from './reserved-names';
import { onlyPlatform } from './target-platforms';
import {
  BLOCK_MODIFIERS,
  assignsAfterCompleteStatement,
  assignsSectionVariable,
  checkSqlStatements,
  closesWithLabel,
  collectSectionVariables,
  endsBlockModifier,
  endsPragma,
  hasKeywordBeforeBoundary,
  isBodyModifier,
  isDeclaredType,
  isLibraryCallStatement,
  isMapReduceCall,
  leavesLoopAfterMissingSemicolon,
  opensCompoundAfterMissingSemicolon,
  opensCompoundWithoutKeyword,
  sqlFunctionBlocks,
  type SqlFunctionBlocks,
  startsHandlerAction,
  takesFunctionCall,
  startsLineAfterOpenStatement,
  startsTopLevelStatement,
  withStart,
} from './sql-statements';
import { matchKeywordTypo, suggestSlotKeyword } from './typo';
import { filterSuppressedDiagnostics } from './suppression';
import {
  type AnalyzerContext,
  type AnalyzerDiagnostic,
  type CodeFixSuggestion,
} from './types';
import {
  BLOCK_STOPS,
  BODY_STATEMENT_WORDS,
  BODY_TYPO_TARGETS,
  CALL_INFIX_OR_CLAUSE,
  CALL_PREFIX_KEYWORDS_NO_OP,
  CALL_PREFIX_WORDS,
  CLAUSE_STARTERS,
  COLUMN_CLAUSE_MODIFIERS,
  COLUMN_END_MODIFIERS,
  COLUMN_LIST_CONSTRAINT_STARTERS,
  COMPARISON_WORDS,
  COMPOUND_BOUNDARY_PREV_WORDS,
  CURSOR_ATTRIBUTES,
  DATETIME_FIELDS,
  DDL_KEYWORDS,
  DDL_TYPO_CANDIDATES,
  END_COMPOUND_SUFFIXES,
  EXPR_CLAUSE_TERMINATORS,
  EXPR_INFIX_COMPOUND_AFTER_NOT,
  EXPR_INFIX_DIRECT,
  EXPR_PREFIX_WORDS,
  GENERAL_SQL_VALID_ROOTS,
  HDI_ROOT_TARGETS,
  HIERARCHY_CLAUSE_FUNCTIONS,
  HIERARCHY_CLAUSE_STARTERS,
  INCOMPLETE_FROM_FOLLOW,
  INCOMPLETE_HAVING_FOLLOW,
  INCOMPLETE_WHERE_FOLLOW,
  INTERVAL_UNITS,
  JOIN_STARTERS,
  JSON_CALL_CLAUSE_STARTERS,
  JSON_CLAUSE_CALL_NAMES,
  JSON_COLUMN_TRAILING_WORDS,
  MIGRATION_TABLE_ROOTS,
  ON_TARGET_DDL_NOUNS,
  PARAM_MODES,
  KEYWORD_LIST_PARENS,
  KEYWORD_LIST_WORDS,
  PARSER_OWNED_PARENS,
  CLAUSE_SYNTAX_CALLS,
  PAREN_EXPRESSION_PREV,
  QUERY_CLAUSES,
  QUERY_START_PREV_WORDS,
  REGEXPR_CLAUSE_CALLS,
  REGEXPR_CLAUSE_WORDS,
  SELECT_PREFIX_OP_WORDS,
  SELECT_STOP_CLAUSES,
  SET_OPERATORS,
  SPECIAL_CALL_NAMES,
  SQL_TYPE_ARG_NAMES,
  SQL_TYPE_ARG_UNITS,
  SUBSELECT_CONTEXT_WORDS,
  TABLE_OPTION_STARTERS,
  TYPED_LITERAL_WORDS,
  UNAMBIGUOUS_STMT_START_WORDS,
  VALID_DDL_MODIFIERS,
  VALID_DDL_NOUNS,
  WINDOW_OR_ORDER_MODS,
} from './keyword-sets';

export { damerauLevenshtein, matchKeywordTypo, type TypoMatchOptions } from './typo';

const SQL_SYNTAX_SET = new Set<string>([...SQL_LANGUAGES, 'sql']);
const JSON_SYNTAX_SET = new Set<string>(JSON_ARTIFACT_LANGUAGES);
const XML_SYNTAX_SET = new Set<string>(XML_SYNTAX_LANGUAGES);
const CGUL_SYNTAX_SET = new Set<string>(CGUL_SYNTAX_LANGUAGES);
const CDS_SET = new Set<string>(['hdbdd', 'hdbcds']);

const SQLSCRIPT_BLOCK_LANGUAGES = new Set<string>([
  'sql',
  'hanasql',
  'hdbprocedure',
  'hdbfunction',
  'hdbtablefunction',
  'hdbscalarfunction',
  'hdblibrary',
  'hdbtrigger',
  'hdbvirtualprocedure',
  'hdbvirtualfunction',
  'hdbmigrationtable',
  'procedure',
  'sqlscript',
]);

const MIGRATION_MARKER_RE = /^\s*==\s*(?:version|dev-version|migration)\s*=\s*\d+.*$/i;

const KV_TRAILING_SEMI_OPTIONAL_SET = new Set<string>(['hdbview']);

const CDS_DECLARATION_KEYWORDS: readonly string[] = [
  'namespace',
  'using',
  'context',
  'entity',
  'type',
  'view',
  'annotate',
  'extend',
  'define',
  'aspect',
  'service',
  'key',
  'association',
];

const CDS_TOP_KEYWORDS = new Set<string>([
  'namespace',
  'using',
  'context',
  'entity',
  'type',
  'view',
  'annotate',
  'extend',
  'define',
  'aspect',
  'service',
]);

// A known Classic KV key followed by `=` (a bare `public` in broken HDI DDL is not a key)
function makeReplaceFix(title: string, start: number, end: number, replacement: string): CodeFixSuggestion {
  return {
    title,
    kind: 'quickfix',
    isPreferred: true,
    edits: [{ start, end, newText: replacement }],
  };
}

/** `'it\'s "x"'` -> `"it's \"x\""`: a Classic KV single-quoted string rewritten with double quotes (QuickFix). */
function toDoubleQuotedKvString(raw: string): string {
  const body = raw.slice(1, -1);
  let out = '';
  for (let k = 0; k < body.length; k++) {
    const c = body[k];
    if (c === '\\' && k + 1 < body.length) {
      out += body[k + 1] === "'" ? "'" : c + body[k + 1];
      k++;
    } else {
      out += c === '"' ? '\\"' : c;
    }
  }
  return `"${out}"`;
}

function makeRemoveFix(title: string, start: number, end: number): CodeFixSuggestion {
  return makeReplaceFix(title, start, end, '');
}

function isDoubledQuoteClosed(raw: string, quote: "'" | '"'): boolean {
  let k = 1;
  while (k < raw.length) {
    if (raw[k] === quote) {
      if (raw[k + 1] === quote) {
        k += 2;
        continue;
      }
      return k === raw.length - 1;
    }
    k++;
  }
  return false;
}

/** Splits `.hdbmigrationtable` text into SQL body sections with exact UTF-16 base offsets. */
function splitMigrationTableSections(text: string): Array<{ slice: string; baseOffset: number }> {
  const sections: Array<{ slice: string; baseOffset: number }> = [];
  let pos = 0;
  let secStart = 0;
  const n = text.length;

  while (pos < n) {
    const nlIdx = text.indexOf('\n', pos);
    const lineEnd = nlIdx === -1 ? n : nlIdx;
    const rawLine = text.slice(pos, lineEnd).replace(/\r$/, '');
    if (MIGRATION_MARKER_RE.test(rawLine)) {
      if (pos > secStart) {
        sections.push({ slice: text.slice(secStart, pos), baseOffset: secStart });
      }
      secStart = nlIdx === -1 ? n : nlIdx + 1;
    }
    pos = nlIdx === -1 ? n : nlIdx + 1;
  }

  if (secStart < n) {
    sections.push({ slice: text.slice(secStart), baseOffset: secStart });
  }
  return sections;
}

interface SqlSectionScanOptions {
  readonly baseOffset: number;
  readonly languageId: string;
  readonly checkBlocks: boolean;
  readonly checkHeaderRoots: boolean;
  /** Additional valid top-level statement starters (headerless roots of `.hdbmigrationtable` sections). */
  readonly extraTopStarters?: ReadonlySet<string>;
  /** The target platform set is SAP HANA Cloud alone (`sql-intellisense.md` §11.4 *cloud only*). */
  readonly cloudOnly?: boolean;
  /** The text is a repair of an unclosed `(` ({@link locateMissingCloseParen}): it is not repaired again. */
  readonly repairing?: boolean;
}

function resolveUnclosedQidentSpan(
  tokens: readonly Token[],
  tokIdx: number
): { readonly start: number; readonly end: number; readonly message: string } {
  const tok = tokens[tokIdx];
  // Trace backward along zero-whitespace word/qident tokens on the same line
  // so `"NAME AS "ITEM_NAME",` and `NAME" AS "ITEM_NAME",` point to the broken identifier head.
  let headIdx = tokIdx;
  while (
    headIdx > 0 &&
    tokens[headIdx].nlBefore === 0 &&
    !tokens[headIdx].wsBefore &&
    (tokens[headIdx - 1].type === 'word' || tokens[headIdx - 1].type === 'qident')
  ) {
    headIdx--;
  }

  const head = tokens[headIdx];
  if (headIdx < tokIdx && head.type === 'word') {
    // Missing opening quote: `NAME" AS "ITEM_NAME",` -> highlight `NAME"`
    return {
      start: head.start,
      end: Math.min(tok.end, head.end + 1),
      message: `Unterminated quoted identifier (missing opening '"' before '${head.text}"').`,
    };
  }

  if (head.type === 'qident') {
    const body = head.text.slice(1);
    const spaceMatch = /[ \t\r\n,;()]/.exec(body);
    const wordEnd = spaceMatch ? head.start + 1 + Math.max(1, spaceMatch.index) : head.end;
    return {
      start: head.start,
      end: Math.min(head.end, Math.max(head.start + 2, wordEnd)),
      message: 'Unterminated quoted identifier.',
    };
  }

  return {
    start: tok.start,
    end: Math.min(tok.end, tok.start + 2),
    message: 'Unterminated quoted identifier.',
  };
}

function getLineStartOffsets(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') starts.push(i + 1);
  }
  return starts;
}

function findLineNumber(lineStarts: readonly number[], offset: number): number {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= offset) lo = mid + 1;
    else hi = mid - 1;
  }
  return Math.max(0, hi);
}

/**
 * A `:` glued to a terminated delimited identifier is one variable reference, `:"My Var"`
 * (`sql-sqlscript.md`, `sql-intellisense.md` §8.3 row 2): the tokenizer yields `:` and the identifier, and the
 * operand checks expect a single `var` token. After a glued word it is a library member: `lib:"x"(` is one word, as the
 * tokenizer reads `lib:x(`, and `lib:"x"` is a word and a `var`, as `lib:x`.
 */
function mergeQuotedVariables(tokens: Token[]): Token[] {
  const out: Token[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const q = tokens[i + 1];
    const prev = out[out.length - 1];
    if (
      t.type === 'punct' &&
      t.text === ':' &&
      q?.type === 'qident' &&
      q.start === t.end &&
      q.text.length >= 2 &&
      q.text.endsWith('"') &&
      !(prev && prev.end === t.start && prev.type === 'qident')
    ) {
      if (prev?.type === 'word' && prev.end === t.start && tokens[i + 2]?.text === '(') {
        out[out.length - 1] = { ...prev, text: `${prev.text}:${q.text}`, end: q.end };
        i++;
        continue;
      }
      out.push({ type: 'var', text: `:${q.text}`, nlBefore: t.nlBefore, wsBefore: t.wsBefore, start: t.start, end: q.end });
      i++;
      continue;
    }
    out.push(t);
  }
  return out;
}

/**
 * The words that end the group the `(` at `open` starts, by what the group is (`syntax-rules.md` `HANA-SYN-003`,
 * *Missing `)`*). Tested at the group's depth outside a `CASE ... END` it holds.
 * - Every group: a word of catalog role `block-stop` (not the `END` of `AS ROW END`), `THEN`, `DO`, and an `AND` / `OR`
 *   that starts a line left of the `(` (`columnOf` gives the column of an offset).
 * - The arguments of the lower bound of `BETWEEN` (`BETWEEN <name> (`): an `AND`, unless the group has its own `BETWEEN`.
 * - A subquery (`(SELECT`, `(WITH`): a `SELECT` after a token other than `(`, `)` or a set operator [`ALL` | `DISTINCT`];
 *   after `SOURCE` of a hierarchy function, a hierarchy clause word that no query takes, not after `,`, `(` or `.`.
 * - A routine's parameter list (`PROCEDURE | FUNCTION <name> (`, `DO (`) and `RETURNS TABLE (`: a routine header word
 *   (catalog role `routine-clause-starter`; `DEFAULT` only as `DEFAULT SCHEMA`).
 * - A table type's column list (`TABLE (`): a `,` before a parameter mode (`IN`, `OUT`, `INOUT`) too.
 * - A table element list (`CREATE [<table type words>] TABLE <name> (`): a table option word (catalog role
 *   `table-option-starter`) after a token other than `,` or `(`.
 * - The arguments of a built-in type (`NVARCHAR(10`): any token but a number, `,` or a length unit.
 * - The arguments of a built-in function without clause syntax: an expression terminator that is no call clause word
 *   (catalog roles `expr-clause-terminator` and not `call-infix-or-clause`), `AS`, `FROM`; for a regular expression
 *   function, not its clause words (`FROM`, `WITH`); never the first token, nor a word before `(` (a call:
 *   `LEFT(`). `CAST(`: its second `AS`.
 */
function groupEndTest(T: readonly Token[], open: number, columnOf: (offset: number) => number): (k: number) => boolean {
  const up = (k: number): string => (T[k]?.type === 'word' ? T[k].text.toUpperCase() : '');
  const byKind = groupEndByKind(T, open, columnOf);
  // `x BETWEEN ADD_DAYS(d, -30 AND y`: the `AND` of the BETWEEN, unless the group holds a BETWEEN of its own
  if (T[open - 1]?.type !== 'word' || up(open - 2) !== 'BETWEEN') return byKind;
  const ownBetween = (k: number): boolean => {
    for (let j = open + 1, depth = 0; j < k; j++) {
      if (T[j].text === '(') depth++;
      else if (T[j].text === ')') depth--;
      else if (depth === 0 && up(j) === 'BETWEEN') return true;
    }
    return false;
  };
  return (k) => byKind(k) || (up(k) === 'AND' && !ownBetween(k));
}

/** {@link groupEndTest} by what the group is. */
function groupEndByKind(T: readonly Token[], open: number, columnOf: (offset: number) => number): (k: number) => boolean {
  const up = (k: number): string => (T[k]?.type === 'word' ? T[k].text.toUpperCase() : '');
  const isName = (k: number): boolean => T[k]?.type === 'qident' || (T[k]?.type === 'word' && !FMT_RESERVED.has(up(k)));
  /** `AND` / `OR` that starts a line left of the `(`: the condition the group is part of goes on. */
  const outerCondition = (k: number): boolean =>
    (up(k) === 'AND' || up(k) === 'OR') && T[k].nlBefore > 0 && columnOf(T[k].start) < columnOf(T[open].start);
  const always = (k: number): boolean =>
    (BLOCK_STOPS.has(up(k)) && !isGeneratedRowEnd(T, k)) || up(k) === 'THEN' || up(k) === 'DO' || outerCondition(k);
  const prev = up(open - 1);
  if (up(open + 1) === 'SELECT' || up(open + 1) === 'WITH') {
    // A `SELECT` that no set operator joins to the query before it starts the next statement
    const joined = (k: number): boolean => SET_OPERATORS.has(up(k)) || ((up(k) === 'ALL' || up(k) === 'DISTINCT') && SET_OPERATORS.has(up(k - 1)));
    // The source query of a hierarchy function (`SOURCE (SELECT ...`): a clause word of the function that no query takes,
    // where no column name stands
    const source = prev === 'SOURCE';
    const hierarchyClause = (k: number): boolean =>
      HIERARCHY_CLAUSE_STARTERS.has(up(k)) && !QUERY_CLAUSES.includes(up(k)) && !JOIN_STARTERS.includes(up(k)) && ![',', '(', '.'].includes(T[k - 1].text);
    return (k) => always(k) || (up(k) === 'SELECT' && T[k - 1].text !== '(' && T[k - 1].text !== ')' && !joined(k - 1)) || (source && hierarchyClause(k));
  }
  let name = open - 1;
  while (isName(name) && T[name - 1]?.text === '.' && isName(name - 2)) name -= 2;
  const routine = isName(open - 1) && (up(name - 1) === 'PROCEDURE' || up(name - 1) === 'FUNCTION');
  const headerWord = (k: number): boolean => CLAUSE_STARTERS.has(up(k)) && (up(k) !== 'DEFAULT' || up(k + 1) === 'SCHEMA');
  if (routine || prev === 'DO' || (prev === 'TABLE' && up(open - 2) === 'RETURNS')) return (k) => always(k) || headerWord(k);
  if (prev === 'TABLE') return (k) => always(k) || headerWord(k) || (T[k].text === ',' && PARAM_MODES.has(up(k + 1)));
  // `CREATE [<table type words>] TABLE <name> (`: a table option after a complete element
  let create = name - 2;
  while (create >= 0 && create > name - 6 && T[create].type === 'word' && up(create) !== 'CREATE') create--;
  if (isName(open - 1) && up(name - 1) === 'TABLE' && up(create) === 'CREATE') {
    return (k) => always(k) || (TABLE_OPTION_STARTERS.has(up(k)) && T[k - 1].text !== ',' && T[k - 1].text !== '(');
  }
  if (SQL_TYPE_ARG_NAMES.has(prev)) return (k) => T[k].type !== 'number' && T[k].text !== ',' && !SQL_TYPE_ARG_UNITS.has(up(k));
  if (prev === 'CAST') {
    // The `AS` at `k` follows another `AS` at the call's depth
    const secondAs = (k: number): boolean => {
      for (let j = open + 1, depth = 0; j < k; j++) {
        if (T[j].text === '(') depth++;
        else if (T[j].text === ')') depth--;
        else if (depth === 0 && up(j) === 'AS') return true;
      }
      return false;
    };
    return (k) => always(k) || (up(k) === 'AS' && secondAs(k));
  }
  const regexpr = REGEXPR_CLAUSE_CALLS.has(prev);
  const strict = FMT_FUNCTIONS.has(prev) && !SPECIAL_CALL_NAMES.has(prev) && !CLAUSE_SYNTAX_CALLS.has(prev) && !JSON_CLAUSE_CALL_NAMES.has(prev);
  if (!regexpr && !strict) return always;
  return (k) => {
    const w = up(k);
    // `LOCATE_REGEXPR(START ...`: the first token is a prefix word
    if (k === open + 1 || T[k + 1]?.text === '(' || (regexpr && REGEXPR_CLAUSE_WORDS.has(w))) return false;
    return always(k) || w === 'AS' || w === 'FROM' || (EXPR_CLAUSE_TERMINATORS.has(w) && !CALL_INFIX_OR_CLAUSE.has(w));
  };
}

/**
 * Index of the first token after the `(` at `open`, before `limit`, that ends its group: a token at offset `stopBefore`
 * or later, a `)` at the group's depth (unless `pairing`: the span a `(` may pair over is being checked), and at the
 * group's depth a `;`, `BEGIN` or a token `endsGroup` accepts (outside a `CASE ... END` the group holds). `limit` when
 * there is none. The block of an `SQL FUNCTION` that starts inside the group is part of it.
 */
function firstGroupEnd(
  T: readonly Token[],
  open: number,
  limit: number,
  endsGroup: (k: number) => boolean,
  blocks: SqlFunctionBlocks,
  options: { readonly stopBefore?: number; readonly pairing?: boolean } = {}
): number {
  for (let k = open + 1, depth = 0, cases = 0; k < limit; k++) {
    const t = T[k];
    const w = t.type === 'word' ? t.text.toUpperCase() : '';
    if (options.stopBefore !== undefined && t.start >= options.stopBefore) return k;
    const block = blocks.byBegin.get(k);
    if (block && block.header > open) {
      k = block.end;
      continue;
    }
    if (t.text === '(') depth++;
    else if (t.text === ')') {
      if (depth > 0) depth--;
      else if (!options.pairing) return k;
    } else if (depth > 0) continue;
    else if (t.text === ';' || w === 'BEGIN') return k;
    else if (w === 'CASE') cases++;
    else if (w === 'END' && cases > 0) cases--;
    else if (cases === 0 && endsGroup(k)) return k;
  }
  return limit;
}

/**
 * `HANA-SYN-003`, missing `)`: the one unclosed `(` of a section whose text has no other lexical error. Its group ends
 * at the {@link firstGroupEnd} after it, or before the `,` in front of that token. The text with a `)` put there is
 * analyzed again: the first diagnostic after the `(` up to the group end starts at the token the `)` is missing before,
 * or the group end does when there is none. That diagnostic and every later one up to the group end are dropped (they
 * read the tokens after the missing `)` as part of the group), and `Missing ')' before '<token>' to close '('.` takes
 * their place, on that token. Returns `null` when the repaired text still has a `HANA-SYN-001` / `002` / `003` error.
 */
function locateMissingCloseParen(
  slice: string,
  codeTokens: readonly Token[],
  unclosed: { readonly start: number; readonly stopBeforeOffset?: number },
  blocks: SqlFunctionBlocks,
  opts: SqlSectionScanOptions
): AnalyzerDiagnostic[] | null {
  const open = codeTokens.findIndex((t) => t.start === unclosed.start);
  if (open < 0) return null;
  const lineStarts = getLineStartOffsets(slice);
  const columnOf = (offset: number): number => offset - lineStarts[findLineNumber(lineStarts, offset)];
  let fence = firstGroupEnd(codeTokens, open, codeTokens.length, groupEndTest(codeTokens, open, columnOf), blocks, { stopBefore: unclosed.stopBeforeOffset });
  // A group never ends in a `,`: the `)` is missing before it
  if (fence > open + 1 && codeTokens[fence - 1].text === ',') fence--;
  const fenceTok = codeTokens[fence] as Token | undefined;
  const at = fenceTok ? fenceTok.start : codeTokens[codeTokens.length - 1].end;
  // A space keeps the `)` apart from a word or literal after it
  const inserted = fenceTok && /[\w"'$#:]/.test(slice[at] ?? '') ? ') ' : ')';
  const repaired = analyzeSqlSection(slice.slice(0, at) + inserted + slice.slice(at), { ...opts, baseOffset: 0, repairing: true });
  if (repaired.some((d) => d.ruleId === 'HANA-SYN-001' || d.ruleId === 'HANA-SYN-002' || d.ruleId === 'HANA-SYN-003')) return null;
  /** Repaired text offset -> original offset; the `)` itself maps to the fence. */
  const back = (pos: number): number => (pos < at ? pos : pos < at + inserted.length ? at : pos - inserted.length);
  const inGroup = (pos: number): boolean => pos > unclosed.start && pos <= at;
  const mapped = repaired.map((d) => ({
    ...d,
    start: back(d.start),
    end: Math.max(back(d.start), back(d.end)),
    // A fix that edits the restored `)` makes no sense in the original text
    fixes: d.fixes
      .filter((f) => f.edits.every((e) => e.end <= at || e.start >= at + inserted.length))
      .map((f) => ({ ...f, edits: f.edits.map((e) => ({ ...e, start: back(e.start), end: back(e.end) })) })),
  }));
  const first = mapped.filter((d) => inGroup(d.start)).reduce<number | null>((m, d) => (m === null || d.start < m ? d.start : m), null);
  const missingAt = first ?? at;
  const before = codeTokens.find((t) => t.end > missingAt) ?? fenceTok;
  const { baseOffset } = opts;
  const diagnostic: AnalyzerDiagnostic = before
    ? {
        ruleId: 'HANA-SYN-003',
        category: 'syntax',
        severity: 'error',
        message: `Missing ')' before '${before.text}' to close '('.`,
        start: baseOffset + before.start,
        end: baseOffset + before.end,
        fixes: [],
      }
    : {
        ruleId: 'HANA-SYN-003',
        category: 'syntax',
        severity: 'error',
        message: "Missing ')' at the end of the text to close '('.",
        start: baseOffset + unclosed.start,
        end: baseOffset + unclosed.start + 1,
        fixes: [],
      };
  const kept = mapped
    .filter((d) => !(d.start >= missingAt && d.start <= at))
    .map((d) => ({
      ...d,
      start: d.start + baseOffset,
      end: d.end + baseOffset,
      fixes: d.fixes.map((f) => ({ ...f, edits: f.edits.map((e) => ({ ...e, start: e.start + baseOffset, end: e.end + baseOffset })) })),
    }));
  return [...kept, diagnostic].sort((a, b) => a.start - b.start);
}

/**
 * The delimiter analysis of a SQL section (`HANA-SYN-003`). The statements of an `SQL FUNCTION` block are analyzed apart
 * from the query around it: a `;` of the block ends no `(` of the query, and still ends a `(` of the block.
 */
function analyzeSqlDelimiters(
  text: string,
  inputs: readonly DelimTokenInput[],
  codeTokens: readonly Token[],
  blocks: SqlFunctionBlocks,
  options: DelimAnalysisOptions
): DelimAnalysisResult {
  if (blocks.byBegin.size === 0) return analyzeDelimiters(text, inputs, options);
  const groups: DelimTokenInput[][] = [];
  const outside: DelimTokenInput[] = [];
  /** The delimiters of each open block, innermost last. */
  const open: DelimTokenInput[][] = [];
  let next = 0;
  codeTokens.forEach((t, k) => {
    if (blocks.byBegin.has(k)) groups.push(open[open.push([]) - 1]);
    else if (blocks.byEnd.has(k)) open.pop();
    else if (inputs[next]?.start === t.start) (open[open.length - 1] ?? outside).push(inputs[next++]);
  });
  const results = [outside, ...groups].map((g) => analyzeDelimiters(text, g, options));
  return {
    diagnostics: results.flatMap((r) => r.diagnostics).sort((a, b) => a.start - b.start),
    unclosedStarts: new Map(results.flatMap((r) => [...r.unclosedStarts])),
    unmatchedCloseStarts: new Set(results.flatMap((r) => [...r.unmatchedCloseStarts])),
  };
}

/** The diagnostics of a SQL section. With `##ifdef` macros, those of the text that each platform reads (§1 item 7). */
function analyzeSqlSection(source: string, opts: SqlSectionScanOptions): AnalyzerDiagnostic[] {
  // R and GraphScript routine bodies are blank (§1 item 6)
  const slice = maskForeignBodies(source);
  const branches = macroBranches(slice);
  if (!branches) return analyzeSqlText(slice, opts);
  const diagnostics = analyzeSqlText(branches[0], opts);
  const seen = new Set(diagnostics.map((d) => `${d.ruleId}:${d.start}`));
  return [...diagnostics, ...analyzeSqlText(branches[1], opts).filter((d) => !seen.has(`${d.ruleId}:${d.start}`))];
}

function analyzeSqlText(slice: string, opts: SqlSectionScanOptions): AnalyzerDiagnostic[] {
  const { baseOffset, languageId, checkBlocks, checkHeaderRoots, cloudOnly = false } = opts;
  const diagnostics: AnalyzerDiagnostic[] = [];
  // `//` is NOT a SQL/SQLScript comment (only `--` and `/* ... */` are). The tokenizer still recognizes it so a
  // stray quote inside `// it's` cannot swallow the rest of the file; every such comment is reported as an
  // error (`HANA-SYN-005`) by `checkSqlLexicalIntegrity`.
  const allTokens = mergeQuotedVariables(
    tokenize(slice, {
      collapseFormatOff: false,
      slashComments: true,
      singleLineQident: true,
    })
  );
  const tokens = allTokens;

  // 1. Lexical checks: unterminated comments/strings/qidents (HANA-SYN-001, HANA-SYN-002) & delimiters (HANA-SYN-003)
  const delimInputs: DelimTokenInput[] = [];
  const lineStarts = getLineStartOffsets(slice);
  const brokenQidentLines = new Set<number>();
  let hasEofSwallow = false;

  for (let idx = 0; idx < tokens.length; idx++) {
    const tok = tokens[idx];
    if (tok.type === 'lineComment') continue;
    if (tok.type === 'blockComment') {
      if (tok.text.length < 4 || !tok.text.endsWith('*/')) {
        hasEofSwallow = true;
        diagnostics.push({
          ruleId: 'HANA-SYN-002',
          category: 'syntax',
          severity: 'error',
          message: "Unterminated block comment '/*'.",
          start: baseOffset + tok.start,
          end: baseOffset + Math.min(tok.end, tok.start + 2),
          fixes: [],
        });
      }
      continue;
    }

    if (tok.type === 'string') {
      const quoteIdx = tok.text.indexOf("'");
      const body = quoteIdx >= 0 ? tok.text.slice(quoteIdx) : tok.text;
      if (!isDoubledQuoteClosed(body, "'")) {
        hasEofSwallow = true;
        const nlPos = tok.text.search(/[\r\n]/);
        const headEnd = nlPos >= 0 ? tok.start + nlPos : Math.min(tok.end, tok.start + 16);
        diagnostics.push({
          ruleId: 'HANA-SYN-001',
          category: 'syntax',
          severity: 'error',
          message: 'Unterminated string literal.',
          start: baseOffset + tok.start,
          end: baseOffset + Math.max(headEnd, Math.min(tok.end, tok.start + 2)),
          fixes: [],
        });
      }
      continue;
    }

    if (tok.type === 'qident') {
      if (!isDoubledQuoteClosed(tok.text, '"')) {
        const resolved = resolveUnclosedQidentSpan(tokens, idx);
        brokenQidentLines.add(findLineNumber(lineStarts, tok.start));
        brokenQidentLines.add(findLineNumber(lineStarts, resolved.start));
        diagnostics.push({
          ruleId: 'HANA-SYN-001',
          category: 'syntax',
          severity: 'error',
          message: resolved.message,
          start: baseOffset + resolved.start,
          end: baseOffset + resolved.end,
          fixes: [],
        });
      }
      continue;
    }

    if (tok.type === 'punct') {
      const ch = tok.text;
      if (ch === '(' || ch === '[' || ch === '{' || ch === ')' || ch === ']' || ch === '}' || ch === ';') {
        delimInputs.push({ ch, start: tok.start, end: tok.end, tokenIdx: idx });
      }
    }
  }

  // A column named like a clause word (`ORDER BY a, offset`) and a library member are one name for every check below
  const codeTokens = withClauseWordColumns(mergeLibraryMembers(slice, tokens.filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment')), cloudOnly);
  /** Index in `codeTokens` of each code token of `tokens`. */
  const codeIndex = new Map<Token, number>(codeTokens.map((t, k) => [t, k]));
  const groupEnds = new Map<number, (k: number) => boolean>();
  const columnOf = (offset: number): number => offset - lineStarts[findLineNumber(lineStarts, offset)];
  const blocks = sqlFunctionBlocks(codeTokens);
  const delimOptions: DelimAnalysisOptions = {
    fenceSemicolon: 'all',
    lineStarts,
    // A `(` does not pair with a `)` past a token that ends its group (`HANA-SYN-003`, *Missing `)`*)
    spanPenalty: (open, close) => {
      if (open.ch !== '(' || open.tokenIdx === undefined || close.tokenIdx === undefined) return 0;
      const from = codeIndex.get(tokens[open.tokenIdx]);
      const to = codeIndex.get(tokens[close.tokenIdx]);
      if (from === undefined || to === undefined) return 0;
      let endsGroup = groupEnds.get(from);
      if (!endsGroup) groupEnds.set(from, (endsGroup = groupEndTest(codeTokens, from, columnOf)));
      return firstGroupEnd(codeTokens, from, to, endsGroup, blocks, { pairing: true }) < to ? 500 : 0;
    },
  };
  const delimResult = analyzeSqlDelimiters(slice, delimInputs, codeTokens, blocks, delimOptions);

  // One unclosed `(` and no other lexical error: the analysis of the text with the `)` restored names the place
  const onlyUnclosedParen =
    !opts.repairing && !hasEofSwallow && diagnostics.length === 0 && delimResult.diagnostics.length === 1 && delimResult.diagnostics[0].kind === 'unclosed-open';
  if (onlyUnclosedParen && slice[delimResult.diagnostics[0].start] === '(') {
    const located = locateMissingCloseParen(slice, codeTokens, delimResult.diagnostics[0], blocks, opts);
    if (located) return located;
  }

  for (const d of delimResult.diagnostics) {
    diagnostics.push({
      ruleId: 'HANA-SYN-003',
      category: 'syntax',
      severity: 'error',
      message: d.message,
      start: baseOffset + d.start,
      end: baseOffset + d.end,
      fixes: [],
    });
  }

  // Only suppress code-level checks if an unclosed literal/comment swallowed through EOF.
  // Line-contained unclosed quoted identifiers still allow downstream lines to be checked.
  if (codeTokens.length === 0 || hasEofSwallow) {
    return diagnostics;
  }

  // 1b. Lexical integrity: `//` comments, invalid characters, glued tokens, comma/dot hygiene
  //     (HANA-SYN-005, HANA-SYN-006, HANA-SYN-024)
  const lexicalStartIdx = diagnostics.length;
  const delimBlamed = new Set<number>([...delimResult.unclosedStarts.keys(), ...delimResult.unmatchedCloseStarts]);
  checkSqlLexicalIntegrity({
    tokens,
    text: slice,
    baseOffset,
    skipStarts: delimBlamed,
    brokenLines: brokenQidentLines,
    lineOf: (offset) => findLineNumber(lineStarts, offset),
    diagnostics,
  });
  const afterLexicalIdx = diagnostics.length;

  // 2. Anchored DDL & headerless HDI root keyword typo checks (HANA-SYN-021, HANA-SYN-004)
  checkSqlHeaderTypos(slice, codeTokens, languageId, baseOffset, checkHeaderRoots, diagnostics);

  // 3. Compound block matching (HANA-SYN-020)
  if (checkBlocks) {
    checkSqlScriptBlocks(
      slice,
      codeTokens,
      blocks,
      baseOffset,
      delimResult.unclosedStarts,
      delimResult.unmatchedCloseStarts,
      diagnostics
    );
  }

  // The consuming clause parsers (step 9) run only when block and delimiter structure is intact. Statement boundaries
  // cannot be trusted otherwise.
  const sectionStart = baseOffset;
  const sectionEnd = baseOffset + slice.length;
  const structureBroken = diagnostics.some(
    (d) => (d.ruleId === 'HANA-SYN-020' || d.ruleId === 'HANA-SYN-003') && d.start >= sectionStart && d.start <= sectionEnd
  );
  // `##` lines that `macroBranches` could not pair: the text interleaves alternative code paths.
  const hasConditionalCompilation = codeTokens.some((t) => t.type === 'word' && t.text.startsWith('##'));
  const parserTokenCount = codeTokens.length;
  const clauseParserRuns = parserTokenCount > 0 && !structureBroken && !hasConditionalCompilation;
  /** The section holds top-level statements: the walker checks their starters and the `;` between them. */
  const topLevelStatements = SQLSCRIPT_BLOCK_LANGUAGES.has(languageId) && !HDI_ROOT_TARGETS[languageId];

  // Diagnostics of the token heuristics (steps 4 and 5). Inside the tokens the consuming parsers check (step 9),
  // the parsers report these mistakes themselves, and the heuristic diagnostics are dropped there.
  const heuristic = new Set<AnalyzerDiagnostic>();
  const markHeuristic = (from: number): void => {
    for (let k = from; k < diagnostics.length; k++) heuristic.add(diagnostics[k]);
  };

  // 4. Missing comma separators (HANA-SYN-023) & trailing commas (HANA-SYN-024)
  const commasFrom = diagnostics.length;
  checkSqlMissingCommas(
    codeTokens,
    blocks,
    baseOffset,
    lineStarts,
    brokenQidentLines,
    delimResult.unclosedStarts,
    delimResult.unmatchedCloseStarts,
    clauseParserRuns ? parserTokenCount : 0,
    diagnostics
  );
  markHeuristic(commasFrom);

  // 5. Expression operators, incomplete clauses & missing body semicolons (HANA-SYN-024, HANA-SYN-025)
  // 6. SELECT query clause ordering & duplicate clause checks (HANA-SYN-027)
  // 7. SQLScript header & block declaration order & context checks (HANA-SYN-028, HANA-SYN-029)
  // 8. Single-object HDI artifact trailing statement check (HANA-SYN-004)
  if (checkHeaderRoots && HDI_ROOT_TARGETS[languageId] && languageId !== 'hdbdropcreatetable') {
    checkSingleObjectHdiTrailing(
      codeTokens,
      blocks,
      languageId,
      baseOffset,
      lineStarts,
      brokenQidentLines,
      delimResult.unclosedStarts,
      delimResult.unmatchedCloseStarts,
      diagnostics
    );
  }
  const exprFrom = diagnostics.length;
  checkSqlExpressionsAndClauses(
    codeTokens,
    blocks,
    baseOffset,
    lineStarts,
    brokenQidentLines,
    delimResult.unclosedStarts,
    delimResult.unmatchedCloseStarts,
    diagnostics,
    clauseParserRuns && topLevelStatements
  );
  markHeuristic(exprFrom);
  checkSqlSelectClauseOrder({
    codeTokens,
    blocks,
    baseOffset,
    lineStarts,
    brokenQidentLines,
    unclosedStarts: delimResult.unclosedStarts,
    unmatchedCloseStarts: delimResult.unmatchedCloseStarts,
    diagnostics,
  });
  if (SQLSCRIPT_BLOCK_LANGUAGES.has(languageId)) {
    checkSqlScriptOrderAndContext({
      languageId,
      text: slice,
      codeTokens,
      baseOffset,
      lineStarts,
      brokenQidentLines,
      unclosedStarts: delimResult.unclosedStarts,
      unmatchedCloseStarts: delimResult.unmatchedCloseStarts,
      diagnostics,
    });
  }
  // 9. Statement starters & imperative assignment targets (HANA-SYN-041, HANA-SYN-021) and consuming clause /
  //    expression parsers (HANA-SYN-042, HANA-SYN-021, HANA-SYN-023, HANA-SYN-024, HANA-SYN-025), which replace the
  //    diagnostics of steps 4 and 5 inside the statements they check (`dropParserOwnedHeuristics`).
  if (clauseParserRuns) {
    const parserTokens = codeTokens;
    const isBlocked = (tok: Token): boolean =>
      delimResult.unclosedStarts.has(tok.start) ||
      delimResult.unmatchedCloseStarts.has(tok.start) ||
      brokenQidentLines.has(findLineNumber(lineStarts, tok.start));
    const execStatements: ExecStatement[] = [];
    const outcomes: StatementOutcome[] = [];
    /** Parser diagnostics by offset: a heuristic diagnostic at the same token is the same mistake. */
    const parserAt = new Map<number, AnalyzerDiagnostic>();
    const hooks = createClauseHooks(
      codeTokens,
      (issue) => {
        const tok = codeTokens[issue.tokIdx];
        if (!tok || isBlocked(tok)) return;
        const fixes: CodeFixSuggestion[] = [];
        if (issue.replaceWith !== undefined) {
          fixes.push(makeReplaceFix(`Replace '${tok.text}' with '${issue.replaceWith}'`, baseOffset + tok.start, baseOffset + tok.end, issue.replaceWith));
        } else if (issue.insertCommaAfter !== undefined && codeTokens[issue.insertCommaAfter]) {
          fixes.push(makeInsertCommaFix(baseOffset + codeTokens[issue.insertCommaAfter].end));
          if (issue.likelyAlias) fixes.push({ ...makeReplaceFix("Insert 'AS'", baseOffset + tok.start, baseOffset + tok.start, 'AS '), isPreferred: false });
        } else if (issue.insert && codeTokens[issue.insert.afterTok]) {
          const at = baseOffset + codeTokens[issue.insert.afterTok].end;
          fixes.push(makeReplaceFix(`Insert '${issue.insert.text.trim()}'`, at, at, issue.insert.text));
        }
        const edge = ([k, side, delta = 0]: TokenEdge): number => baseOffset + (side === 'start' ? codeTokens[k].start : codeTokens[k].end) + delta;
        for (const f of issue.fixes ?? []) {
          const fix = makeReplaceFix(f.title, edge(f.from), edge(f.to), f.text);
          const more = (f.more ?? []).map((e) => ({ start: edge(e.from), end: edge(e.to), newText: e.text }));
          fixes.push({ ...fix, edits: [...fix.edits, ...more], isPreferred: f.preferred });
        }
        const parserDiag: AnalyzerDiagnostic = {
          ruleId: issue.ruleId,
          category: 'syntax',
          severity: issue.likelyAlias ? 'warning' : 'error',
          message: issue.message,
          start: baseOffset + tok.start,
          end: baseOffset + (codeTokens[issue.endTokIdx ?? issue.tokIdx] ?? tok).end,
          fixes,
        };
        diagnostics.push(parserDiag);
        if (!parserAt.has(parserDiag.start)) parserAt.set(parserDiag.start, parserDiag);
      },
      (start, end) => {
        const from = baseOffset + codeTokens[start].start;
        const to = baseOffset + codeTokens[Math.min(end, codeTokens.length) - 1].end;
        // A missing `;` on the first token belongs to the statement before it (`HANA-SYN-025` items 2c and 6).
        const before = (d: AnalyzerDiagnostic): boolean => d.start === from && d.ruleId === 'HANA-SYN-025' && d.message.startsWith("Missing ';'");
        // An unknown data type is no reason to distrust the rest of a statement; at its own token it is a duplicate.
        const aside = (d: AnalyzerDiagnostic): boolean => d.ruleId === 'HANA-SYN-046' && end > start + 1;
        return diagnostics.some((d) => !heuristic.has(d) && d.start >= from && d.start <= to && !before(d) && !aside(d));
      },
      (stmt) => execStatements.push(stmt),
      (outcome) => outcomes.push(outcome),
      cloudOnly
    );
    checkSqlStatements({
      languageId,
      codeTokens: parserTokens,
      text: slice,
      baseOffset,
      cloudOnly,
      validateTopLevel: topLevelStatements,
      extraTopStarters: opts.extraTopStarters,
      isBlocked,
      diagnostics,
      hooks,
      isHeuristic: (d) => heuristic.has(d),
    });
    dropParserOwnedHeuristics(diagnostics, heuristic, outcomes, parserAt, codeTokens, baseOffset);
    for (const stmt of execStatements) checkDynamicSql(stmt, codeTokens, slice, baseOffset, diagnostics, cloudOnly);
    // 10. `TOP` / `ORDER BY` in a correlated subquery (HANA-SYN-044)
    checkCorrelatedTopOrderBy(parserTokens, baseOffset, isBlocked, diagnostics);
  }

  // 11. Reserved words used as unquoted declared names (HANA-SYN-045)
  checkReservedDeclaredNames(
    codeTokens,
    baseOffset,
    (tok) =>
      delimResult.unclosedStarts.has(tok.start) ||
      delimResult.unmatchedCloseStarts.has(tok.start) ||
      brokenQidentLines.has(findLineNumber(lineStarts, tok.start)),
    diagnostics,
    cloudOnly
  );

  // `IN (1 2)`: one missing comma is reported once (HANA-SYN-023), not also as a missing operator (HANA-SYN-024).
  const commaStarts = new Set(diagnostics.filter((d) => d.ruleId === 'HANA-SYN-023').map((d) => d.start));
  for (let k = diagnostics.length - 1; k >= 0 && commaStarts.size > 0; k--) {
    const d = diagnostics[k];
    if (d.ruleId === 'HANA-SYN-024' && commaStarts.has(d.start) && /^Missing (?:logical or comparison )?operator\b/.test(d.message)) diagnostics.splice(k, 1);
  }

  // `a...b`: the glued dot run is one mistake (HANA-SYN-024); a missing comma inside it is a cascade whose
  // `Insert ','` would leave the run broken.
  const dotRuns = diagnostics.filter((d) => d.ruleId === 'HANA-SYN-024' && d.message.startsWith("Unexpected '.."));
  for (let k = diagnostics.length - 1; k >= 0 && dotRuns.length > 0; k--) {
    const d = diagnostics[k];
    if (d.ruleId === 'HANA-SYN-023' && dotRuns.some((r) => d.start >= r.start && d.start < r.end)) diagnostics.splice(k, 1);
  }

  if (afterLexicalIdx > lexicalStartIdx) dedupeLexicalCascade(diagnostics, afterLexicalIdx, slice, baseOffset);
  return diagnostics;
}

/**
 * Removes the token-heuristic diagnostics (`HANA-SYN-023` / `024` / `025`, and the `AND` / `OR` typo of `HANA-SYN-021`)
 * that lie in tokens a consuming parser checked: a statement it consumed, or its tokens up to the issue it reported.
 * Groups the parser skipped, statements it bailed on, and statements that already carried another diagnostic keep them.
 * The first token of a statement keeps them too: a missing `;` reported there belongs to the statement before it
 * (`END IF` + newline + `CALL p;`), except after a `DECLARE ... HANDLER FOR <condition>` header, which takes no `;`. A heuristic diagnostic at a token the parser reported is the same mistake: the
 * parser diagnostic takes its place in the list. A statement the parser reported keeps one diagnostic: the missing
 * `;` on the token that ends it (`SIGNAL` + newline + `END;`, `DECLARE x` + newline + `END;`) is dropped.
 */
function dropParserOwnedHeuristics(
  diagnostics: AnalyzerDiagnostic[],
  heuristic: ReadonlySet<AnalyzerDiagnostic>,
  outcomes: readonly StatementOutcome[],
  parserAt: ReadonlyMap<number, AnalyzerDiagnostic>,
  codeTokens: readonly Token[],
  baseOffset: number
): void {
  if (heuristic.size === 0) return;
  const owned: Array<readonly [number, number]> = [];
  const holes: Array<readonly [number, number]> = [];
  /** Offsets of the tokens that end a statement the parser reported (`HANA-SYN-025` item 2b). */
  const stoppedEnds = new Set<number>();
  const span = (from: number, to: number): readonly [number, number] => [baseOffset + codeTokens[from].start, baseOffset + codeTokens[to].end];
  for (const o of outcomes) {
    if (o.kind === 'bail' || o.prior || o.end <= o.start) continue;
    if (o.kind === 'stop' && o.end < codeTokens.length) stoppedEnds.add(baseOffset + codeTokens[o.end].start);
    const last = Math.min(o.kind === 'stop' ? o.stopTok : o.end - 1, codeTokens.length - 1);
    if (last < o.start || (last === o.start && !o.handlerBody)) continue;
    // The statements of a nested block have outcomes of their own
    let from = o.handlerBody ? o.start : o.start + 1;
    for (const [a, b] of o.nested) {
      if (a > last) break;
      if (a > from) owned.push(span(from, a - 1));
      from = b;
    }
    if (from <= last) owned.push(span(from, last));
    for (const [a, b] of o.skipped) if (b > a) holes.push(span(a, Math.min(b, codeTokens.length) - 1));
  }
  const inside = (ranges: ReadonlyArray<readonly [number, number]>, at: number): boolean => ranges.some(([a, b]) => at >= a && at < b);
  const moved = new Set<AnalyzerDiagnostic>();
  const kept: AnalyzerDiagnostic[] = [];
  for (const d of diagnostics) {
    if (moved.has(d)) continue;
    if (!heuristic.has(d)) {
      kept.push(d);
      continue;
    }
    if (d.ruleId === 'HANA-SYN-025' && stoppedEnds.has(d.start) && d.message.startsWith("Missing ';'")) continue;
    const twin = parserAt.get(d.start);
    if (twin && !moved.has(twin)) {
      kept.push(twin);
      moved.add(twin);
    } else if (!twin && !(inside(owned, d.start) && !inside(holes, d.start))) kept.push(d);
  }
  diagnostics.splice(0, diagnostics.length, ...kept);
}

/**
 * Rules whose diagnostics inside a declaration with a reserved name read the name as a keyword (cascade). A missing `;`
 * (`HANA-SYN-025`) is about the statement boundary, not the name, and stays.
 */
const RESERVED_NAME_CASCADE = new Set<string>(['HANA-SYN-021', 'HANA-SYN-023', 'HANA-SYN-024', 'HANA-SYN-042']);

/**
 * `HANA-SYN-045`: an unquoted reserved word in a declaration slot, with `Quote as "<WORD>"`. Drops the diagnostics of
 * {@link RESERVED_NAME_CASCADE} that start inside the declaration.
 */
function checkReservedDeclaredNames(
  codeTokens: readonly Token[],
  baseOffset: number,
  isBlocked: (tok: Token) => boolean,
  diagnostics: AnalyzerDiagnostic[],
  cloudOnly: boolean
): void {
  const slots = findReservedDeclaredNames(codeTokens, (openIdx) => isTypeListOpener(codeTokens, openIdx), cloudOnly);
  const spans: Array<readonly [number, number]> = [];
  const found: AnalyzerDiagnostic[] = [];
  for (const { tokIdx, kind, endTokIdx } of slots) {
    const tok = codeTokens[tokIdx];
    if (isBlocked(tok)) continue;
    const word = tok.text.toUpperCase();
    const start = baseOffset + tok.start;
    found.push({
      ruleId: 'HANA-SYN-045',
      category: 'syntax',
      severity: 'error',
      message: `'${word}' is a reserved word and cannot be used as a ${kind} name without double quotes.`,
      start,
      end: baseOffset + tok.end,
      fixes: [makeReplaceFix(`Quote as "${word}"`, start, baseOffset + tok.end, `"${word}"`)],
    });
    spans.push([start, baseOffset + codeTokens[Math.max(endTokIdx, tokIdx)].end]);
  }
  if (!found.length) return;
  const cascade = (d: AnalyzerDiagnostic): boolean => RESERVED_NAME_CASCADE.has(d.ruleId) && spans.some(([a, b]) => d.start >= a && d.start < b);
  diagnostics.splice(0, diagnostics.length, ...diagnostics.filter((d) => !cascade(d)), ...found);
}

/** Upper-case name of a variable reference or identifier token (`:lt` -> `LT`, `"Lt"` -> `Lt`). */
function variableName(t: Token): string {
  if (t.type === 'var') return t.text.slice(1).toUpperCase();
  if (t.type === 'qident') return t.text.slice(1, -1);
  return t.text.toUpperCase();
}

/**
 * Names declared as table variables in a section: `DECLARE <v> TABLE ...`, `IN | OUT | INOUT <v> TABLE (...)`,
 * and table variable assignments `<v> = SELECT ...`.
 */
function collectTableVariables(codeTokens: readonly Token[]): ReadonlySet<string> {
  const out = new Set<string>();
  const up = (k: number): string => (codeTokens[k]?.type === 'word' ? codeTokens[k].text.toUpperCase() : '');
  for (let k = 0; k + 2 < codeTokens.length; k++) {
    const w = up(k);
    if ((w === 'DECLARE' || w === 'IN' || w === 'OUT' || w === 'INOUT') && up(k + 2) === 'TABLE') out.add(variableName(codeTokens[k + 1]));
    else if ((codeTokens[k + 1].text === '=' || codeTokens[k + 1].text === ':=') && up(k + 2) === 'SELECT' && codeTokens[k].type !== 'punct') {
      out.add(variableName(codeTokens[k]));
    }
  }
  return out;
}

/**
 * Binding rules and the static SQL of a consumed `EXEC` / `EXECUTE IMMEDIATE` statement (`HANA-SYN-043`,
 * SQLScript Reference 8.10 Dynamic SQL):
 * - a table variable cannot be used in both `INTO` and `USING`;
 * - for a static SQL string (one literal, or a chain of literals only: `sql-intellisense.md` §10.5): `?` and
 *   `:<variable>` parameters cannot be mixed; the `?` count must match the `USING` values; with `:<variable>`
 *   parameters, `USING` takes variable references only and must bind each name;
 * - its SQL is checked by every SQL rule, with spans mapped back into the literals (`''` escapes).
 * SQL concatenated with a variable (`'...' || :v`) or held in a variable is never inspected.
 */
function checkDynamicSql(
  stmt: ExecStatement,
  codeTokens: readonly Token[],
  slice: string,
  baseOffset: number,
  diagnostics: AnalyzerDiagnostic[],
  cloudOnly: boolean
): void {
  const push = (start: number, end: number, message: string): void => {
    diagnostics.push({ ruleId: 'HANA-SYN-043', category: 'syntax', severity: 'error', message, start: baseOffset + start, end: baseOffset + end, fixes: [] });
  };
  const usingVars = (stmt.using ?? []).filter(([s, e]) => e === s + 1 && codeTokens[s].type === 'var').map(([s]) => s);

  const tableVars = collectTableVariables(codeTokens);
  for (const u of usingVars) {
    const name = variableName(codeTokens[u]);
    if (tableVars.has(name) && stmt.into.some((k) => variableName(codeTokens[k]) === name)) {
      push(codeTokens[u].start, codeTokens[u].end, `Table variable '${codeTokens[u].text}' cannot be used in both 'INTO' and 'USING'.`);
    }
  }

  const literals = staticStringLiterals(codeTokens, stmt.sql[0], stmt.sql[1]);
  if (!literals) return;
  const lit = { start: codeTokens[stmt.sql[0]].start, end: codeTokens[stmt.sql[1] - 1].end };
  const emb = unescapeSqlLiterals(slice, literals, 'EXEC');
  if (!emb || !emb.sql.trim()) return;
  const inner = tokenize(emb.sql, { collapseFormatOff: false, slashComments: true, singleLineQident: true });
  const params = inner.filter((t) => t.type === 'param');
  const vars = inner.filter((t) => t.type === 'var');
  const at = (t: Token): [number, number] => [embeddedOffset(emb, t.start), embeddedOffset(emb, t.end)];
  const usingTok = stmt.usingIdx >= 0 ? codeTokens[stmt.usingIdx] : null;

  if (params.length > 0 && vars.length > 0) {
    push(...at(vars[0]), `'?' and ':<variable>' parameters cannot be mixed in one dynamic SQL statement.`);
  } else if (params.length > 0) {
    const n = stmt.using?.length ?? 0;
    if (n !== params.length) {
      const what = `The SQL has ${params.length} '?' parameter${params.length === 1 ? '' : 's'}`;
      if (usingTok) push(usingTok.start, usingTok.end, `${what}, but 'USING' binds ${n} value${n === 1 ? '' : 's'}.`);
      else push(lit.start, lit.end, `${what}, but there is no 'USING' clause.`);
    }
  } else if (vars.length > 0 && stmt.using) {
    let onlyVariables = true;
    for (const [s, e] of stmt.using) {
      if (!(e === s + 1 && codeTokens[s].type === 'var')) {
        onlyVariables = false;
        push(codeTokens[s].start, codeTokens[e - 1].end, "With ':<variable>' parameters, 'USING' takes variable references only.");
      }
    }
    const bound = new Set(usingVars.map((k) => variableName(codeTokens[k])));
    for (const v of onlyVariables ? vars : []) {
      if (!bound.has(variableName(v))) push(...at(v), `'${v.text}' is not bound: add '${v.text}' to 'USING'.`);
    }
  }

  // The static SQL itself: every SQL rule, mapped back into the literal
  const sqlDiags = analyzeSqlSection(emb.sql, { baseOffset: 0, languageId: 'hanasql', checkBlocks: false, checkHeaderRoots: false, cloudOnly });
  for (const d of mapEmbeddedDiagnostics(sqlDiags, emb)) {
    diagnostics.push({
      ...d,
      start: d.start + baseOffset,
      end: d.end + baseOffset,
      fixes: d.fixes.map((f) => ({ ...f, edits: f.edits.map((e) => ({ ...e, start: e.start + baseOffset, end: e.end + baseOffset })) })),
    });
  }
}

const PROCEDURAL_HDI_LANGUAGES = new Set<string>([
  'hdbprocedure',
  'hdbfunction',
  'hdbtablefunction',
  'hdbscalarfunction',
  'hdblibrary',
  'hdbtrigger',
  'hdbvirtualprocedure',
  'hdbvirtualfunction',
]);

/** Counts top-level non-comment statements starting at `startIdx` inside `codeTokens`. */
function countTrailingStatements(codeTokens: readonly Token[], startIdx: number): number {
  let count = 0;
  let inStmt = false;
  let parenDepth = 0;
  let bracketDepth = 0;
  let caseDepth = 0;
  let beginDepth = 0;
  let skipNext = false;

  for (let k = startIdx; k < codeTokens.length; k++) {
    if (skipNext) {
      skipNext = false;
      continue;
    }
    const t = codeTokens[k];
    if (t.text === '(') {
      parenDepth++;
      inStmt = true;
      continue;
    }
    if (t.text === ')') {
      if (parenDepth > 0) parenDepth--;
      continue;
    }
    if (t.text === '[') {
      bracketDepth++;
      inStmt = true;
      continue;
    }
    if (t.text === ']') {
      if (bracketDepth > 0) bracketDepth--;
      continue;
    }
    const tUp = t.type === 'word' ? t.text.toUpperCase() : '';
    if (tUp === 'CASE') {
      caseDepth++;
      inStmt = true;
      continue;
    }
    if (tUp === 'BEGIN' && parenDepth === 0 && bracketDepth === 0) {
      beginDepth++;
      inStmt = true;
      continue;
    }
    if (tUp === 'END') {
      if (END_COMPOUND_SUFFIXES.has(endKindWord(codeTokens, k))) {
        skipNext = true;
        continue;
      }
      if (caseDepth > 0) {
        caseDepth--;
        continue;
      }
      if (parenDepth === 0 && bracketDepth === 0 && beginDepth > 0) {
        beginDepth--;
        if (beginDepth === 0 && inStmt && k + 1 < codeTokens.length && codeTokens[k + 1].text !== ';') {
          count++;
          inStmt = false;
        }
      }
      continue;
    }
    if (t.text === ';' && parenDepth === 0 && bracketDepth === 0 && caseDepth === 0 && beginDepth === 0) {
      if (inStmt) {
        count++;
        inStmt = false;
      }
      continue;
    }
    if (t.text !== ';') {
      inStmt = true;
    }
  }
  if (inStmt) count++;
  return Math.max(1, count);
}

function checkSingleObjectHdiTrailing(
  codeTokens: readonly Token[],
  blocks: SqlFunctionBlocks,
  languageId: string,
  baseOffset: number,
  lineStarts: readonly number[],
  brokenQidentLines: ReadonlySet<number>,
  unclosedStarts: ReadonlyMap<number, number | undefined>,
  unmatchedCloseStarts: ReadonlySet<number>,
  diagnostics: AnalyzerDiagnostic[]
): void {
  const isProcedural = PROCEDURAL_HDI_LANGUAGES.has(languageId);
  let parenDepth = 0;
  let bracketDepth = 0;
  let caseDepth = 0;
  let beginDepth = 0;
  let sawRootBegin = false;
  let skipNext = false;
  // `;` inside the root header (`AS USING lib;`, declarations between `AS` and `BEGIN`) does not end the root.
  const rootHdr = isProcedural && codeTokens.length > 0 ? parseRoutineHeader(codeTokens, 0, { inLibrary: false }) : null;
  const rootBeginIdx = rootHdr?.beginIdx ?? -1;

  const emitAggregatedTrailing = (afterIdx: number, rootKeepEndOffset: number): void => {
    const firstTok = codeTokens[afterIdx];
    const lastTok = codeTokens[codeTokens.length - 1];
    if (!firstTok || !lastTok) return;
    if (unclosedStarts.has(firstTok.start) || unmatchedCloseStarts.has(firstTok.start)) return;
    if (brokenQidentLines.has(findLineNumber(lineStarts, baseOffset + firstTok.start))) return;

    const count = countTrailingStatements(codeTokens, afterIdx);
    const message =
      count === 1
        ? `Only one top-level declaration is allowed in '.${languageId}'; unexpected trailing statement '${firstTok.text}'.`
        : `Only one top-level declaration is allowed in '.${languageId}'; found ${count} unexpected trailing statements.`;
    const fixTitle = count === 1 ? 'Remove trailing statement' : 'Remove trailing statements';

    diagnostics.push({
      ruleId: 'HANA-SYN-004',
      category: 'syntax',
      severity: 'error',
      message,
      start: baseOffset + firstTok.start,
      end: baseOffset + lastTok.end,
      fixes:
        lastTok.end > rootKeepEndOffset
          ? [makeRemoveFix(fixTitle, baseOffset + rootKeepEndOffset, baseOffset + lastTok.end)]
          : [],
    });
  };

  for (let idx = 0; idx < codeTokens.length; idx++) {
    if (skipNext) {
      skipNext = false;
      continue;
    }
    // The block of an `SQL FUNCTION` is part of the declaration
    idx = blocks.byBegin.get(idx)?.end ?? idx;
    const tok = codeTokens[idx];
    if (blocks.byEnd.has(idx)) continue;
    if (tok.text === '(') {
      parenDepth++;
      continue;
    }
    if (tok.text === ')') {
      if (parenDepth > 0) parenDepth--;
      continue;
    }
    if (tok.text === '[') {
      bracketDepth++;
      continue;
    }
    if (tok.text === ']') {
      if (bracketDepth > 0) bracketDepth--;
      continue;
    }
    const up = tok.type === 'word' ? tok.text.toUpperCase() : '';
    if (up === 'CASE') {
      caseDepth++;
      continue;
    }
    if (up === 'BEGIN' && parenDepth === 0 && bracketDepth === 0) {
      sawRootBegin = true;
      beginDepth++;
      continue;
    }
    if (up === 'END') {
      if (END_COMPOUND_SUFFIXES.has(endKindWord(codeTokens, idx))) {
        skipNext = true;
        continue;
      }
      if (caseDepth > 0) {
        caseDepth--;
        continue;
      }
      if (parenDepth === 0 && bracketDepth === 0 && beginDepth > 0) {
        beginDepth--;
        if (beginDepth === 0 && sawRootBegin) {
          // the label of the body is `HANA-SYN-020`
          let after = closesWithLabel(codeTokens, idx + 1, rootHdr?.labelIdx ?? -1) ? idx + 2 : idx + 1;
          while (after < codeTokens.length && codeTokens[after].text === ';') after++;
          if (after < codeTokens.length) {
            emitAggregatedTrailing(after, tok.end);
          }
          return;
        }
      }
      continue;
    }
    if (tok.text === ';' && parenDepth === 0 && bracketDepth === 0 && caseDepth === 0 && beginDepth === 0) {
      let after = idx + 1;
      while (after < codeTokens.length && codeTokens[after].text === ';') after++;
      if (after >= codeTokens.length) return;
      const afterUp = codeTokens[after].type === 'word' ? codeTokens[after].text.toUpperCase() : '';
      if (isProcedural && !sawRootBegin && (afterUp === 'USING' || afterUp === 'BEGIN' || idx < rootBeginIdx)) {
        continue;
      }
      emitAggregatedTrailing(after, tok.end);
      return;
    }
  }
}

function checkSqlHeaderTypos(
  slice: string,
  codeTokens: readonly Token[],
  languageId: string,
  baseOffset: number,
  checkHeaderRoots: boolean,
  diagnostics: AnalyzerDiagnostic[]
): void {
  // Root check for headerless HDI artifacts (first non-comment token at file root)
  if (checkHeaderRoots && codeTokens[0].type === 'word') {
    const first = codeTokens[0];
    const upper = first.text.toUpperCase();
    const hdiTargets = HDI_ROOT_TARGETS[languageId];
    if (hdiTargets) {
      if (!hdiTargets.includes(upper)) {
        const nextTok = codeTokens[1];
        // Do not flag labels (`lbl:`) or KV-like (`a = b` / `a.b`) if any slipped through
        const looksLikeIdentExpr = nextTok && (nextTok.text === '=' || nextTok.text === ':=' || nextTok.text === '.');
        if (!looksLikeIdentExpr) {
          const fixKw = GENERAL_SQL_VALID_ROOTS.has(upper) ? undefined : matchKeywordTypo(first.text, hdiTargets);
          if (fixKw) {
            diagnostics.push({
              ruleId: 'HANA-SYN-021',
              category: 'syntax',
              severity: 'error',
              message: `Unknown keyword '${first.text}' at artifact root. Did you mean '${fixKw}'?`,
              start: baseOffset + first.start,
              end: baseOffset + first.end,
              fixes: [makeReplaceFix(`Replace '${first.text}' with '${fixKw}'`, baseOffset + first.start, baseOffset + first.end, fixKw)],
            });
          } else {
            diagnostics.push({
              ruleId: 'HANA-SYN-004',
              category: 'syntax',
              severity: 'error',
              message: `Unexpected '${first.text}' at root of '.${languageId}' artifact; expected ${hdiTargets.join(' / ')}.`,
              start: baseOffset + first.start,
              end: baseOffset + first.end,
              fixes: [],
            });
          }
        }
      } else if (upper === 'CREATE') {
        let j = 1;
        if (
          codeTokens[j]?.type === 'word' &&
          codeTokens[j].text.toUpperCase() === 'OR' &&
          codeTokens[j + 1]?.type === 'word' &&
          codeTokens[j + 1].text.toUpperCase() === 'REPLACE'
        ) {
          j += 2;
        }
        const objTok = codeTokens[j];
        if (objTok && objTok.type === 'word') {
          const objUpper = objTok.text.toUpperCase();
          const expectedNonCreate = hdiTargets.filter((t) => t !== 'CREATE');
          if (
            !expectedNonCreate.includes(objUpper) &&
            (VALID_DDL_NOUNS.has(objUpper) || VALID_DDL_MODIFIERS.has(objUpper))
          ) {
            diagnostics.push({
              ruleId: 'HANA-SYN-004',
              category: 'syntax',
              severity: 'error',
              message: `Object type '${objTok.text}' is not valid at root of '.${languageId}' artifact; expected ${expectedNonCreate.join(' / ')}.`,
              start: baseOffset + objTok.start,
              end: baseOffset + objTok.end,
              fixes: [],
            });
          } else if (expectedNonCreate.includes(objUpper)) {
            const stripEndTok = codeTokens[j - 1];
            const between = slice.slice(stripEndTok.end, objTok.start);
            const delEnd = between.trim().length === 0 ? objTok.start : stripEndTok.end;
            const prefixLabel = j === 3 ? 'CREATE OR REPLACE' : 'CREATE';
            diagnostics.push({
              ruleId: 'HANA-SYN-004',
              category: 'syntax',
              severity: 'warning',
              message: `Headerless '.${languageId}' artifact should omit leading '${prefixLabel}'.`,
              start: baseOffset + first.start,
              end: baseOffset + stripEndTok.end,
              fixes: [
                makeRemoveFix(
                  `Remove leading '${prefixLabel}'`,
                  baseOffset + first.start,
                  baseOffset + delEnd
                ),
              ],
            });
          }
        }
      } else if (
        (upper === 'COLUMN' || upper === 'ROW' || upper === 'VIRTUAL' || upper === 'PROJECTION' || upper === 'STRUCTURED' || upper === 'FULLTEXT') &&
        codeTokens[1]?.type === 'word'
      ) {
        const second = codeTokens[1];
        const secUpper = second.text.toUpperCase();
        const secondTargets =
          upper === 'STRUCTURED'
            ? ['PRIVILEGE', 'FILTER']
            : upper === 'FULLTEXT'
              ? ['INDEX']
              : ['TABLE', 'VIEW', 'PROCEDURE', 'FUNCTION'];
        if (!secondTargets.includes(secUpper) && !VALID_DDL_NOUNS.has(secUpper) && !VALID_DDL_MODIFIERS.has(secUpper)) {
          const fixKw = matchKeywordTypo(second.text, secondTargets);
          if (fixKw) {
            diagnostics.push({
              ruleId: 'HANA-SYN-021',
              category: 'syntax',
              severity: 'error',
              message: `Unknown keyword '${second.text}' after '${upper}'. Did you mean '${fixKw}'?`,
              start: baseOffset + second.start,
              end: baseOffset + second.end,
              fixes: [makeReplaceFix(`Replace '${second.text}' with '${fixKw}'`, baseOffset + second.start, baseOffset + second.end, fixKw)],
            });
          }
        }
      }
    } else if (languageId === 'sql' || languageId === 'hanasql') {
      // In plain .sql/.hanasql, check bare declaration typo like `FUNC my_fn() ...` at root
      const nextTok = codeTokens[1];
      if ((upper === 'FUNC' || upper === 'FUNCTON' || upper === 'FUNCTOIN' || upper === 'FUNTION') && nextTok && (nextTok.type === 'word' || nextTok.type === 'qident')) {
        const fixKw = 'FUNCTION';
        diagnostics.push({
          ruleId: 'HANA-SYN-021',
          category: 'syntax',
          severity: 'error',
          message: `Unknown keyword '${first.text}'. Did you mean 'CREATE ${fixKw}' or '${fixKw}'?`,
          start: baseOffset + first.start,
          end: baseOffset + first.end,
          fixes: [makeReplaceFix(`Replace '${first.text}' with '${fixKw}'`, baseOffset + first.start, baseOffset + first.end, fixKw)],
        });
      }
    }
  }

  // Statement-start checks across the file (`CREATE [OR REPLACE] <TYPO>`, `ALTER <TYPO>`, `DROP <TYPO>`).
  // Routine header clauses (`RETUNS`, `LANUAGE`, `INVOKR`, ...) are validated by the consuming header parser
  // (`sql-header.ts`, run from `checkSqlScriptOrderAndContext`).
  let parenDepth = 0;

  const pushTypo = (tok: Token, fixKw: string, message: string): void => {
    const absStart = baseOffset + tok.start;
    if (diagnostics.some((d) => d.ruleId === 'HANA-SYN-021' && d.start === absStart)) return;
    diagnostics.push({
      ruleId: 'HANA-SYN-021',
      category: 'syntax',
      severity: 'error',
      message,
      start: absStart,
      end: baseOffset + tok.end,
      fixes: [makeReplaceFix(`Replace '${tok.text}' with '${fixKw}'`, absStart, baseOffset + tok.end, fixKw)],
    });
  };

  for (let i = 0; i < codeTokens.length; i++) {
    const tok = codeTokens[i];
    if (tok.text === '(') {
      parenDepth++;
      continue;
    }
    if (tok.text === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
      continue;
    }
    if (parenDepth > 0 || tok.type !== 'word') continue;

    const prev = i > 0 ? codeTokens[i - 1] : null;
    const isStmtStart = !prev || prev.text === ';';
    const kw = tok.text.toUpperCase();

    if (isStmtStart && (kw === 'CREATE' || kw === 'ALTER' || kw === 'DROP')) {
      let j = i + 1;
      if (kw === 'CREATE' && codeTokens[j]?.text.toUpperCase() === 'OR' && codeTokens[j + 1]?.text.toUpperCase() === 'REPLACE') {
        j += 2;
      }
      while (j < codeTokens.length && codeTokens[j].type === 'word' && VALID_DDL_MODIFIERS.has(codeTokens[j].text.toUpperCase())) {
        j++;
      }
      const targetTok = codeTokens[j];
      if (!targetTok || targetTok.type !== 'word') continue;
      const targetUpper = targetTok.text.toUpperCase();
      if (VALID_DDL_NOUNS.has(targetUpper)) continue;
      const fixKw = matchKeywordTypo(targetTok.text, [...DDL_TYPO_CANDIDATES]);
      if (fixKw) {
        pushTypo(targetTok, fixKw, `Unexpected keyword '${targetTok.text}' after '${kw}'. Did you mean '${fixKw}'?`);
      }
    }
  }

  // Query clause keyword typo checks (works at all paren depths for queries & subqueries)
  checkQueryClauseTypos(codeTokens, baseOffset, diagnostics);
}

const COMPARISON_AFTER_WORD_SET = new Set<string>(['=', '<>', '!=', '<', '>', '<=', '>=', '~=', '^=', ...COMPARISON_WORDS]);
const QUERY_START_PREV = new Set<string>([';', '(', ':=', ...QUERY_START_PREV_WORDS]);

function checkQueryClauseTypos(
  codeTokens: readonly Token[],
  baseOffset: number,
  diagnostics: AnalyzerDiagnostic[]
): void {
  for (let i = 0; i < codeTokens.length; i++) {
    const tok = codeTokens[i];
    if (tok.type !== 'word') continue;
    const kw = tok.text.toUpperCase();
    const prev = i > 0 ? codeTokens[i - 1] : null;
    const next = i + 1 < codeTokens.length ? codeTokens[i + 1] : null;
    const next2 = i + 2 < codeTokens.length ? codeTokens[i + 2] : null;

    if (!next || next.text === '.' || next.text === '=' || next.text === ':=' || next.text === '(') {
      // Allow `whre(1)`, `whre := 1`, `whre = 1`, `whre.col`, and lone trailing identifier `...`
      // unless it's `ORDR BY` / `GROP BY` checked below (`next` is `BY`, not punct).
      if (!(next?.type === 'word' && next.text.toUpperCase() === 'BY')) continue;
    }

    const prevTextUp = prev?.type === 'word' ? prev.text.toUpperCase() : prev?.text ?? '';
    let fixKw: string | null = null;

    // 1. SELECT typo at query/statement start (`SELCT "A" FROM "T"`, `RETURN SELCT ...`)
    if (!prev || QUERY_START_PREV.has(prevTextUp)) {
      if (kw !== 'SELECT' && kw !== 'SIGNAL' && kw !== 'SET' && kw !== 'SLICE') {
        const cand = matchKeywordTypo(tok.text, ['SELECT'], { allowShort: false });
        if (cand && next && (next.type === 'qident' || next.type === 'word' || next.type === 'number' || next.type === 'string' || next.text === '*' || next.text === '(')) {
          fixKw = cand;
        }
      }
    }

    // 2. GROP BY / ORDR BY
    if (!fixKw && next?.type === 'word' && next.text.toUpperCase() === 'BY' && prev?.text !== '.') {
      if (kw === 'GROP' || kw === 'GROU' || kw === 'GRUOP') fixKw = 'GROUP';
      else if (kw === 'ORDR' || kw === 'OREDR' || kw === 'ODER') fixKw = 'ORDER';
    }

    // 3. WHRE <operand> <comparison> (after FROM <table_ref>, never after SELECT/comma/dot/AS)
    if (
      !fixKw &&
      tok.nlBefore > 0 &&
      prev &&
      prev.text !== '.' &&
      prev.text !== ',' &&
      prevTextUp !== 'SELECT' &&
      prevTextUp !== 'AS' &&
      prevTextUp !== 'FROM' &&
      prevTextUp !== 'JOIN' &&
      prev.type !== 'op'
    ) {
      const candWhere = matchKeywordTypo(tok.text, ['WHERE'], { allowShort: false });
      if (candWhere && next && next2) {
        const next2Up = next2.type === 'word' ? next2.text.toUpperCase() : next2.text;
        const looksLikePred =
          ((next.type === 'qident' || next.type === 'word' || next.type === 'var') && COMPARISON_AFTER_WORD_SET.has(next2Up)) ||
          (next.type === 'word' && (next.text.toUpperCase() === 'EXISTS' || next.text.toUpperCase() === 'NOT') && next2.text === '(');
        if (looksLikePred) {
          fixKw = candWhere;
        }
      }
    }

    // 4. HAVNG <expr> <cmp> or LIMT <num>
    if (!fixKw && tok.nlBefore > 0 && prev && prev.text !== '.' && prev.text !== ',' && prev.type !== 'op') {
      const candHavLim = matchKeywordTypo(tok.text, ['HAVING', 'LIMIT'], { allowShort: false });
      if (candHavLim === 'LIMIT' && next && (next.type === 'number' || next.type === 'var' || next.type === 'param')) {
        const n2 = next2?.text;
        if (!n2 || n2 === ';' || n2 === ')' || next2?.text.toUpperCase() === 'OFFSET' || next2?.text.toUpperCase() === 'END') {
          fixKw = 'LIMIT';
        }
      } else if (candHavLim === 'HAVING' && next && next2) {
        const next2Up = next2.type === 'word' ? next2.text.toUpperCase() : next2.text;
        if (next2.text === '(' || COMPARISON_AFTER_WORD_SET.has(next2Up)) {
          fixKw = 'HAVING';
        }
      }
    }

    if (fixKw) {
      const absStart = baseOffset + tok.start;
      if (!diagnostics.some((d) => d.ruleId === 'HANA-SYN-021' && d.start === absStart)) {
        diagnostics.push({
          ruleId: 'HANA-SYN-021',
          category: 'syntax',
          severity: 'error',
          message: `Unknown SQL clause keyword '${tok.text}'. Did you mean '${fixKw}'?`,
          start: absStart,
          end: baseOffset + tok.end,
          fixes: [makeReplaceFix(`Replace '${tok.text}' with '${fixKw}'`, absStart, baseOffset + tok.end, fixKw)],
        });
      }
    }
  }
}

type BlockKind = 'BEGIN' | 'IF' | 'FOR' | 'WHILE' | 'LOOP' | 'CASE';

interface BlockFrame {
  readonly kind: BlockKind;
  readonly start: number;
  readonly end: number;
}

const COMPOUND_BOUNDARY_PREV = new Set<string>([';', ':', ...COMPOUND_BOUNDARY_PREV_WORDS]);

function checkSqlScriptBlocks(
  text: string,
  codeTokens: readonly Token[],
  blocks: SqlFunctionBlocks,
  baseOffset: number,
  unclosedStarts: ReadonlyMap<number, number | undefined>,
  unmatchedCloseStarts: ReadonlySet<number>,
  diagnostics: AnalyzerDiagnostic[]
): void {
  const stack: BlockFrame[] = [];
  let parenDepth = 0;
  /** The parenthesis depth of the query around each open `SQL FUNCTION` block, innermost last. */
  const queryDepths: number[] = [];

  const hasOpenCompound = (): boolean => stack.some((f) => f.kind !== 'CASE');
  const closerOf = (f: BlockFrame): string => (f.kind === 'BEGIN' || f.kind === 'CASE' ? 'END' : `END ${f.kind}`);
  const indentOf = (offset: number): string => {
    const lineStart = text.lastIndexOf('\n', offset - 1) + 1;
    return /^[ \t]*/.exec(text.slice(lineStart))![0];
  };
  /**
   * QuickFix inserting the closers of `frames` (innermost first) before the token `at`: on lines of their own
   * at each opener's indentation when `at` starts its line, else inline.
   */
  const insertClosersFix = (frames: readonly BlockFrame[], at: Token): CodeFixSuggestion => {
    const lineStart = text.lastIndexOf('\n', at.start - 1) + 1;
    const ownLine = /^[ \t]*$/.test(text.slice(lineStart, at.start));
    const closers = frames.map((f) => `${closerOf(f)};`);
    const edit = ownLine
      ? { start: baseOffset + lineStart, end: baseOffset + lineStart, newText: frames.map((f, k) => `${indentOf(f.start)}${closers[k]}\n`).join('') }
      : { start: baseOffset + at.start, end: baseOffset + at.start, newText: closers.map((c) => `${c} `).join('') };
    return { title: `Insert ${frames.map((f) => `'${closerOf(f)}'`).join(', ')}`, kind: 'quickfix', isPreferred: true, edits: [edit] };
  };

  for (let i = 0; i < codeTokens.length; i++) {
    const tok = codeTokens[i];
    if (tok.text === ';') {
      parenDepth = 0;
      continue;
    }
    if (tok.text === '(') {
      if (!unclosedStarts.has(tok.start)) parenDepth++;
      continue;
    }
    if (tok.text === ')') {
      if (!unmatchedCloseStarts.has(tok.start)) parenDepth = Math.max(0, parenDepth - 1);
      continue;
    }
    if (tok.type !== 'word') continue;

    const up = tok.text.toUpperCase();
    const prev = i > 0 ? codeTokens[i - 1] : null;
    const prevUp = prev?.type === 'word' ? prev.text.toUpperCase() : prev?.text ?? '';
    // The action of a `DECLARE ... HANDLER FOR <condition>` header, and a statement after a pragma prefix or a block
    // modifier, start a statement without a `;` before it.
    const isBoundaryPrev =
      !prev ||
      COMPOUND_BOUNDARY_PREV.has(prevUp) ||
      startsHandlerAction(codeTokens, i) ||
      endsBlockModifier(codeTokens, i - 1) ||
      (parenDepth === 0 && endsPragma(codeTokens, i - 1));

    // Check anchored statement-start control-flow typos inside BEGIN..END bodies (HANA-SYN-021)
    if (parenDepth === 0 && isBoundaryPrev && hasOpenCompound()) {
      const next = codeTokens[i + 1];
      const nextText = next?.text ?? '';
      if (
        nextText !== ':=' &&
        nextText !== '=' &&
        nextText !== '.' &&
        nextText !== '(' &&
        nextText !== '[' &&
        nextText !== ',' &&
        !BODY_STATEMENT_WORDS.has(up)
      ) {
        const bodyTypo =
          up === 'ELSIF'
            ? 'ELSEIF'
            : matchKeywordTypo(tok.text, [...BODY_TYPO_TARGETS], { allowShort: false });
        if (bodyTypo) {
          diagnostics.push({
            ruleId: 'HANA-SYN-021',
            category: 'syntax',
            severity: 'error',
            message: `Unknown SQLScript keyword '${tok.text}'. Did you mean '${bodyTypo}'?`,
            start: baseOffset + tok.start,
            end: baseOffset + tok.end,
            fixes: [
              makeReplaceFix(
                `Replace '${tok.text}' with '${bodyTypo}'`,
                baseOffset + tok.start,
                baseOffset + tok.end,
                bodyTypo
              ),
            ],
          });
        }
      }
    }

    if (blocks.byBegin.has(i)) {
      queryDepths.push(parenDepth);
      parenDepth = 0;
    }
    if (up === 'BEGIN' && parenDepth === 0 && prevTextNotMember(prev)) {
      stack.push({ kind: 'BEGIN', start: tok.start, end: tok.end });
      continue;
    }

    if (up === 'CASE' && prevTextNotMember(prev) && prevUp !== 'END' && !isIdentityCaseAt(codeTokens, i)) {
      stack.push({ kind: 'CASE', start: tok.start, end: tok.end });
      continue;
    }

    // A compound statement after a statement that lost its `;` (`HANA-SYN-025` item 2a) still opens its block: its
    // `END <kind>` is not a second error.
    const innermost = stack[stack.length - 1];
    const startsCompound =
      isBoundaryPrev || (innermost !== undefined && innermost.kind !== 'CASE' && opensCompoundAfterMissingSemicolon(codeTokens, i));

    if (up === 'IF' && parenDepth === 0 && prevUp !== 'END' && startsCompound) {
      // `IF [NOT] EXISTS (...) THEN` / `IF NOT <expr> THEN` are valid conditions. DDL `DROP ... IF EXISTS` /
      // `CREATE ... IF NOT EXISTS` never follows a statement boundary nor reaches a `THEN`, so no next-token guard is needed.
      if (hasKeywordBeforeBoundary(codeTokens, i + 1, 'THEN') || (isBoundaryPrev && opensCompoundWithoutKeyword(codeTokens, i))) {
        stack.push({ kind: 'IF', start: tok.start, end: tok.end });
      }
      continue;
    }

    if (up === 'FOR' && parenDepth === 0 && prevUp !== 'END' && prevUp !== 'HANDLER' && startsCompound) {
      if (hasKeywordBeforeBoundary(codeTokens, i + 1, 'DO') || (isBoundaryPrev && opensCompoundWithoutKeyword(codeTokens, i))) {
        stack.push({ kind: 'FOR', start: tok.start, end: tok.end });
      }
      continue;
    }

    if (up === 'WHILE' && parenDepth === 0 && prevUp !== 'END' && startsCompound) {
      if (hasKeywordBeforeBoundary(codeTokens, i + 1, 'DO') || (isBoundaryPrev && opensCompoundWithoutKeyword(codeTokens, i))) {
        stack.push({ kind: 'WHILE', start: tok.start, end: tok.end });
      }
      continue;
    }

    if (up === 'LOOP' && parenDepth === 0 && prevUp !== 'END' && startsCompound && hasOpenCompound()) {
      stack.push({ kind: 'LOOP', start: tok.start, end: tok.end });
      continue;
    }

    // `GENERATED ALWAYS AS ROW END` is a column attribute, not a block closer.
    if (up === 'END' && prevTextNotMember(prev) && !isGeneratedRowEnd(codeTokens, i)) {
      const next = codeTokens[i + 1];
      const endsFunction = blocks.byEnd.has(i);
      if (endsFunction) parenDepth = queryDepths.pop() ?? 0;
      // After the `END` of an `SQL FUNCTION`, `FOR` starts a clause of the query
      const nextUp = endsFunction ? '' : endKindWord(codeTokens, i);

      if (nextUp) {
        const expectedKind = nextUp as Exclude<BlockKind, 'BEGIN'>;
        const closeEnd = next.end;
        i++; // consume qualifier (`IF`, `FOR`, `WHILE`, `LOOP`, `CASE`)
        const top = stack[stack.length - 1];
        // An enclosing frame of the closed kind: the frames above it lost their closers, insert them. None: the closer
        // names the wrong kind, replace it with the open frame's closer.
        const mismatchFixes = (): CodeFixSuggestion[] => {
          if (!top || top.kind === 'CASE') return [];
          const match = stack.map((f) => f.kind).lastIndexOf(expectedKind);
          if (match >= 0) {
            const leaked = stack.slice(match + 1).reverse();
            return leaked.some((f) => f.kind === 'CASE' || f.kind === 'BEGIN') ? [] : [insertClosersFix(leaked, tok)];
          }
          const want = closerOf(top);
          return [makeReplaceFix(`Replace 'END ${expectedKind}' with '${want}'`, baseOffset + tok.start, baseOffset + closeEnd, want)];
        };
        if (!top) {
          diagnostics.push({
            ruleId: 'HANA-SYN-020',
            category: 'syntax',
            severity: 'error',
            message: `Unexpected 'END ${expectedKind}' without matching '${expectedKind}'.`,
            start: baseOffset + tok.start,
            end: baseOffset + closeEnd,
            fixes: [],
          });
        } else if (top.kind !== expectedKind) {
          diagnostics.push({
            ruleId: 'HANA-SYN-020',
            category: 'syntax',
            severity: 'error',
            message: `Unexpected 'END ${expectedKind}'; open '${top.kind}' block expects '${closerOf(top)}'.`,
            start: baseOffset + tok.start,
            end: baseOffset + closeEnd,
            fixes: mismatchFixes(),
          });
          // Recover the stack: an enclosing frame of the closed kind closes with everything above it. Without one, the
          // closer only names the wrong kind and still closes the open control frame (no cascade at the outer END).
          const match = stack.map((f) => f.kind).lastIndexOf(expectedKind);
          if (match >= 0) stack.length = match;
          else if (top.kind !== 'BEGIN' && top.kind !== 'CASE') stack.pop();
        } else {
          stack.pop();
        }
        continue;
      }

      // Bare `END`: closes `CASE` expression or `BEGIN` block
      const top = stack[stack.length - 1];
      if (!top) {
        diagnostics.push({
          ruleId: 'HANA-SYN-020',
          category: 'syntax',
          severity: 'error',
          message: "Unexpected 'END' without matching 'BEGIN' or 'CASE'.",
          start: baseOffset + tok.start,
          end: baseOffset + tok.end,
          fixes: [],
        });
      } else if (top.kind === 'BEGIN' || top.kind === 'CASE') {
        stack.pop();
      } else {
        // Control frames above the nearest BEGIN lost their closers; a CASE among them makes the fix ambiguous.
        const leaked: BlockFrame[] = [];
        for (let k = stack.length - 1; k >= 0 && stack[k].kind !== 'BEGIN'; k--) leaked.push(stack[k]);
        const fixable = !leaked.some((f) => f.kind === 'CASE');
        diagnostics.push({
          ruleId: 'HANA-SYN-020',
          category: 'syntax',
          severity: 'error',
          message: `Expected 'END ${top.kind}' before 'END'.`,
          start: baseOffset + tok.start,
          end: baseOffset + tok.end,
          fixes: fixable ? [insertClosersFix(leaked, tok)] : [],
        });
        // Pop the leaked inner control frames and the outer BEGIN this END closes
        stack.length -= leaked.length;
        if (stack[stack.length - 1]?.kind === 'BEGIN') {
          stack.pop();
        }
      }
    }
  }

  // Blocks still open at the end of the section: one fix appends every closer, innermost first, each at its opener's
  // indentation. An open CASE (expression or statement) makes the end of the block ambiguous: no fix.
  const last = codeTokens[codeTokens.length - 1];
  const open = [...stack].reverse();
  const eofFix: CodeFixSuggestion | null =
    open.length > 0 && last && !open.some((f) => f.kind === 'CASE')
      ? {
          title: `Insert ${open.map((f) => `'${closerOf(f)}'`).join(', ')}`,
          kind: 'quickfix',
          isPreferred: true,
          edits: [
            {
              start: baseOffset + last.end,
              end: baseOffset + last.end,
              newText: (last.text === ';' ? '' : ';') + open.map((f) => `\n${indentOf(f.start)}${closerOf(f)};`).join(''),
            },
          ],
        }
      : null;
  for (const unclosed of stack) {
    diagnostics.push({
      ruleId: 'HANA-SYN-020',
      category: 'syntax',
      severity: 'error',
      message: `Unclosed '${unclosed.kind}' block; expected '${closerOf(unclosed)}'.`,
      start: baseOffset + unclosed.start,
      end: baseOffset + unclosed.end,
      fixes: eofFix ? [eofFix] : [],
    });
  }
}

function prevTextNotMember(prev: Token | null): boolean {
  return !prev || prev.text !== '.';
}

/** True when `(` at `openIdx` opens a `COLUMNS (...)` list of `JSON_TABLE` (incl. `NESTED [PATH] '...' COLUMNS (...)`). */
function isJsonTableColumnsParen(codeTokens: readonly Token[], openIdx: number): boolean {
  const prev = openIdx > 0 ? codeTokens[openIdx - 1] : null;
  if (!prev || prev.type !== 'word' || prev.text.toUpperCase() !== 'COLUMNS') return false;
  let depth = 0;
  for (let k = openIdx - 2; k >= 0; k--) {
    const t = codeTokens[k].text;
    if (t === ';') return false;
    if (t === ')') depth++;
    else if (t === '(') {
      if (depth === 0) {
        const owner = k > 0 ? codeTokens[k - 1] : null;
        const ownerUp = owner?.type === 'word' ? owner.text.toUpperCase() : '';
        if (ownerUp === 'JSON_TABLE') return true;
        if (ownerUp === 'COLUMNS') return isJsonTableColumnsParen(codeTokens, k);
        return false;
      }
      depth--;
    }
  }
  return false;
}

const SELECT_PREFIX_OPS = new Set<string>(['+', '-', '*', '/', '%', '||', '.', '=', '<>', '!=', '<', '>', '<=', '>=', '~=', '^=', '=>', ...SELECT_PREFIX_OP_WORDS]);

function makeInsertCommaFix(insertAt: number): CodeFixSuggestion {
  return {
    title: "Insert ','",
    kind: 'quickfix',
    isPreferred: true,
    edits: [{ start: insertAt, end: insertAt, newText: ',' }],
  };
}

function makeInsertSemiFix(insertAt: number): CodeFixSuggestion {
  return {
    title: "Insert ';'",
    kind: 'quickfix',
    isPreferred: true,
    edits: [{ start: insertAt, end: insertAt, newText: ';' }],
  };
}

function isValueOperandStart(tok: Token, inCall = false): boolean {
  if (tok.type === 'number' || tok.type === 'string' || tok.type === 'qident' || tok.type === 'var' || tok.type === 'sysvar' || tok.type === 'param') {
    return true;
  }
  if (tok.text === '(' || tok.text === '[') return true;
  if (tok.type === 'word') {
    const up = tok.text.toUpperCase();
    if (inCall && CALL_INFIX_OR_CLAUSE.has(up)) return false;
    return !SELECT_STOP_CLAUSES.has(up) && !SELECT_PREFIX_OPS.has(up);
  }
  return false;
}

/**
 * `(` at `openIdx` opens a table element list that the consuming clause parser validates (`sql-clauses.ts`,
 * `sql-sqlscript.md` §4.12): `[CREATE] [<table_type>] TABLE [IF NOT EXISTS] <name> (`, `[CREATE] TYPE <name> AS TABLE (` and
 * `ALTER TABLE <name> { ADD | ALTER } (`. The comma heuristic skips these lists.
 */
function isParserTableElementList(codeTokens: readonly Token[], openIdx: number): boolean {
  const upAt = (k: number): string => (codeTokens[k]?.type === 'word' ? codeTokens[k].text.toUpperCase() : codeTokens[k]?.text ?? '');
  const isName = (k: number): boolean => codeTokens[k]?.type === 'word' || codeTokens[k]?.type === 'qident';
  /** Index of the token before the qualified name that ends at `end`, or `-2` when `end` is not a name. */
  const beforeName = (end: number): number => {
    if (!isName(end)) return -2;
    let k = end;
    while (codeTokens[k - 1]?.text === '.' && isName(k - 2)) k -= 2;
    return k - 1;
  };
  /** `TABLE` at `k` follows a statement start, `CREATE` or a table type (`COLUMN`, `ROW`, `GLOBAL TEMPORARY`, ...). */
  const isDdlTable = (k: number): boolean => {
    if (upAt(k) !== 'TABLE') return false;
    const lead = upAt(k - 1);
    return k === 0 || lead === ';' || lead === 'CREATE' || lead === 'REPLACE' || lead === 'COLUMN' || lead === 'ROW' || lead === 'TEMPORARY';
  };
  let k = openIdx - 1;
  const clause = upAt(k);
  if (clause === 'ALTER' || (clause === 'ADD' && codeTokens[k - 1]?.text !== ')')) {
    const t = beforeName(k - 1);
    return t >= 1 && upAt(t) === 'TABLE' && upAt(t - 1) === 'ALTER';
  }
  if (clause === 'ADD') {
    // `CREATE TABLE <name> (<columns>) ADD (<identity column>) AS (<subquery>)`: find the statement's `TABLE <name>`
    let depth = 0;
    for (let b = k - 1; b >= 0 && codeTokens[b].text !== ';'; b--) {
      const t = codeTokens[b].text;
      if (t === ')') depth++;
      else if (t === '(') depth--;
      else if (depth === 0 && isDdlTable(b)) return true;
    }
    return false;
  }
  if (clause === 'TABLE') {
    // `TYPE <name> AS TABLE (`
    if (upAt(k - 1) !== 'AS') return false;
    const t = beforeName(k - 2);
    return t >= 0 && upAt(t) === 'TYPE';
  }
  k = beforeName(k);
  // `TABLE IF NOT EXISTS <name> (` of data lake Relational Engine
  if (upAt(k) === 'EXISTS' && upAt(k - 1) === 'NOT' && upAt(k - 2) === 'IF') k -= 3;
  return k >= 0 && isDdlTable(k);
}

function isTypeListOpener(codeTokens: readonly Token[], openIdx: number): 'params' | 'columns' | null {
  // Parameterized view `VIEW <name> [(<cols>)] (IN <p> <type> [DEFAULT <v>], ...)`: a typed parameter list
  if (codeTokens[openIdx + 1]?.type === 'word' && codeTokens[openIdx + 1].text.toUpperCase() === 'IN' && isInViewHeader(codeTokens, openIdx)) {
    return 'params';
  }
  let k = openIdx - 1;
  // Walk back over optional qualified object name `("ns"."fn")` or `name`
  while (k >= 0 && (codeTokens[k].type === 'word' || codeTokens[k].type === 'qident')) {
    if (k - 1 >= 0 && codeTokens[k - 1].text === '.') {
      k -= 2;
      continue;
    }
    break;
  }
  if (k < 0) return null;

  if (isParserTableElementList(codeTokens, openIdx)) return 'columns';
  const before = codeTokens[k];
  const beforeUp = before.type === 'word' ? before.text.toUpperCase() : '';
  // `WITH procedure AS (SELECT ...)`: `AS` is reserved and names nothing
  if (beforeUp === 'AS') return null;
  // Anonymous table type of a routine parameter, `RETURNS TABLE (...)` or `DECLARE <v> TABLE (...)`
  if (beforeUp === 'TABLE') return 'columns';
  // Row-type variable `DECLARE <v> [CONSTANT] ROW (<column> <type>, ...)`; a row constructor `ROW(1, 2)` is an expression
  if (beforeUp === 'ROW' && k === openIdx - 1) {
    const prev = codeTokens[k - 1];
    const lead = codeTokens[k - 2];
    const leadUp = lead?.type === 'word' ? lead.text.toUpperCase() : lead?.text;
    if (prev && (prev.type === 'word' || prev.type === 'qident') && (leadUp === 'DECLARE' || leadUp === ',' || prev.text.toUpperCase() === 'CONSTANT')) return 'columns';
  }
  // SQL embedded function `SQL FUNCTION (IN <p> <type> => <expr>, ...) RETURNS ...`: no name before `(`
  if (beforeUp === 'FUNCTION' && k === openIdx - 1 && codeTokens[k - 1]?.type === 'word' && codeTokens[k - 1].text.toUpperCase() === 'SQL') {
    return 'params';
  }
  if (before.type === 'word' || before.type === 'qident') {
    // Check header keyword immediately before object name: `PROCEDURE "name" (...)`, `FUNCTION "name" (...)`, `TABLE "name" (...)`
    const prevWordIdx = k;
    let headerIdx = prevWordIdx - 1;
    // Handle `FUNCTION "pkg::name"` when tokenized as one qident: headerIdx is keyword
    while (headerIdx >= 0 && codeTokens[headerIdx].text === '.') headerIdx -= 2;
    const hdr = headerIdx >= 0 && codeTokens[headerIdx].type === 'word' ? codeTokens[headerIdx].text.toUpperCase() : '';
    if (hdr === 'PROCEDURE' || hdr === 'FUNCTION' || isCursorParameterList(codeTokens, openIdx)) return 'params';
    if (hdr === 'TABLE') return 'columns';
    // Handle `DO (IN ...)`, but not a query in parentheses: `WHILE ... DO (SELECT ...) UNION ALL ...`
    if (beforeUp === 'DO') return opensQuery(codeTokens, openIdx) ? null : 'params';
  }
  return null;
}

/** The `(` at `openIdx` holds a query, not a list of parameters: `(SELECT ...`, `(WITH ...`, `((SELECT ...`. */
function opensQuery(codeTokens: readonly Token[], openIdx: number): boolean {
  return /^(?:\(|SELECT|WITH)$/i.test(codeTokens[openIdx + 1]?.text ?? '');
}

/**
 * `openIdx` opens the parameters of `DECLARE CURSOR <name> (<param> <type>, ...)` or `DECLARE <name> CURSOR (...)`, not
 * the query of `DECLARE <name> CURSOR FOR (SELECT ...)` or of a declaration that lacks its `FOR`.
 */
function isCursorParameterList(codeTokens: readonly Token[], openIdx: number): boolean {
  const upAt = (k: number): string => (codeTokens[k]?.type === 'word' ? codeTokens[k].text.toUpperCase() : '');
  if (opensQuery(codeTokens, openIdx)) return false;
  return upAt(openIdx - 2) === 'CURSOR' ? upAt(openIdx - 1) !== 'FOR' : upAt(openIdx - 1) === 'CURSOR' && upAt(openIdx - 3) === 'DECLARE';
}

/** `openIdx` is a top-level `(` between `[CREATE [OR REPLACE]] [PROJECTION] VIEW <name>` and its `AS`. */
function isInViewHeader(codeTokens: readonly Token[], openIdx: number): boolean {
  let depth = 0;
  for (let b = openIdx - 1; b >= 0; b--) {
    const t = codeTokens[b];
    if (t.text === ')') depth++;
    else if (t.text === '(') {
      if (depth === 0) return false;
      depth--;
    } else if (t.text === ';') return false;
    else if (depth === 0 && t.type === 'word') {
      const w = t.text.toUpperCase();
      if (w === 'VIEW') return true;
      if (w === 'AS' || w === 'SELECT') return false;
    }
  }
  return false;
}

/** `(` at `openIdx` opens the range of `:<table_variable>.DELETE(<start>..<end>)`. */
function isRangeCall(codeTokens: readonly Token[], openIdx: number): boolean {
  return codeTokens[openIdx - 1]?.text.toUpperCase() === 'DELETE' && codeTokens[openIdx - 2]?.text === '.';
}

function classifyParenFrame(
  codeTokens: readonly Token[],
  openIdx: number,
  enclosing: { readonly kind: string; readonly declPhase?: string } | undefined
): 'params' | 'columns' | 'call' | 'skip' | 'json_columns' {
  const listKind = isTypeListOpener(codeTokens, openIdx);
  if (listKind) return listKind;

  // `JSON_TABLE(<ctx>, <path> COLUMNS (<col> <type> PATH '...' [...], NESTED [PATH] '...' COLUMNS (...)))`
  if (isJsonTableColumnsParen(codeTokens, openIdx)) return 'json_columns';

  // Type parameter list inside a parameter/column declaration, e.g. DECIMAL(3, 2)
  if ((enclosing?.kind === 'params' || enclosing?.kind === 'columns') && enclosing.declPhase === 'sawType') {
    return 'call';
  }

  // Skip parens inside constraint/default/check clauses of CREATE TABLE
  if (enclosing?.kind === 'columns' || enclosing?.kind === 'params') {
    return 'skip';
  }

  const prev = openIdx > 0 ? codeTokens[openIdx - 1] : null;
  const prevUp = prev?.type === 'word' ? prev.text.toUpperCase() : '';
  if (prevUp && SPECIAL_CALL_NAMES.has(prevUp)) return 'skip';

  // Skip index definition parens `ON "TBL" ("COL1" ASC, "COL2")` and CTE/table column lists after `WITH name (`
  const next = codeTokens[openIdx + 1];
  const nextUp = next?.type === 'word' ? next.text.toUpperCase() : '';
  if (nextUp === 'SELECT' || nextUp === 'WITH') return 'skip';

  if (prevUp === 'VALUES' || prevUp === 'IN') return 'call';

  // `INSERT INTO "T" ("A", "B")` or DDL clauses `ON "TBL" (...)` / `WITH PARAMETERS (...)`
  if (prev && (prev.type === 'word' || prev.type === 'qident')) {
    if (prevUp === 'PARAMETERS' && codeTokens[openIdx - 2]?.type === 'word' && codeTokens[openIdx - 2].text.toUpperCase() === 'WITH') {
      return 'skip';
    }

    // Walk back past optional qualified object name `[schema.]name`
    let preNameIdx = openIdx - 2;
    while (preNameIdx >= 1 && codeTokens[preNameIdx].text === '.') {
      preNameIdx -= 2;
    }
    const preNameUp =
      preNameIdx >= 0 && codeTokens[preNameIdx].type === 'word' ? codeTokens[preNameIdx].text.toUpperCase() : '';
    if (preNameUp === 'REFERENCES') return 'skip';
    if (preNameUp === 'ON') {
      for (let b = preNameIdx - 1; b >= Math.max(0, preNameIdx - 10); b--) {
        if (codeTokens[b].text === ';' || codeTokens[b].text === ')') break;
        const w = codeTokens[b].type === 'word' ? codeTokens[b].text.toUpperCase() : '';
        if (ON_TARGET_DDL_NOUNS.has(w)) return 'skip';
        if (w === 'SELECT' || w === 'JOIN' || w === 'WHERE' || w === 'SET') break;
      }
    }

    for (let b = openIdx - 1; b >= Math.max(0, openIdx - 6); b--) {
      if (codeTokens[b].text === ';' || codeTokens[b].text === ')') break;
      const w = codeTokens[b].type === 'word' ? codeTokens[b].text.toUpperCase() : '';
      if (w === 'INSERT' || w === 'UPSERT') return 'call';
      if (w === 'CREATE' || w === 'ALTER' || w === 'ON' || w === 'AS') break;
    }
    // Exclude SQL keywords introducing parenthesized expressions or clauses rather than call arg lists
    if (
      prevUp &&
      PAREN_EXPRESSION_PREV.has(prevUp)
    ) {
      return 'skip';
    }
    return 'call';
  }

  return 'skip';
}

interface DeclParenFrame {
  readonly kind: 'params' | 'columns' | 'call' | 'skip' | 'json_columns';
  readonly depth: number;
  // A table element list validated by the consuming clause parser (`isParserTableElementList`)
  readonly parserOwned: boolean;
  // For `JSON_VALUE` / `JSON_QUERY` 'call' frames: disable comma checks at the first clause keyword
  readonly jsonClauseCall: boolean;
  /** `WITH HINT ( ... )`: a hint may carry the pushdown modifier `REMOTE` (`USE_OLAP_PLAN REMOTE`). */
  readonly hintCall: boolean;
  /** The parameters of a hint: `VECTOR_INDEX (<column> OPTIONS '<json>')`, `COLUMN_VIEW_ESTIMATION (RECORD COUNT)`. */
  readonly hintParameters: boolean;
  /** Parts that start with a word have no `,` between them (`WITH ANNOTATIONS (SET 'k' = 'v' COLUMN c SET ...)`). */
  readonly keywordList: boolean;
  /** `:<table_variable>.DELETE(<start>..<end>)`. */
  readonly rangeCall: boolean;
  /** Open `{` of JSON objects in the list (`VALUES ({id: 1})`), and whether the last operand is a key without its `:`. */
  jsonDepth: number;
  jsonKey: boolean;
  // For 'json_columns' frames (`JSON_TABLE ... COLUMNS (...)`):
  // `start` (before an entry), `entry` (inside `<col> <type> PATH`/`NESTED ...`), `complete` (entry ended,
  // only trailing behavior/wrapper clauses may follow), `value` (awaiting a `DEFAULT <value>` operand).
  jsonPhase: 'start' | 'entry' | 'complete' | 'value';
  jsonNested: boolean;
  declPhase: 'start' | 'sawName' | 'sawType' | 'inConstraint';
  lastItemEnd: number;
  awaitingTypeSegment: boolean;
  // For 'call' frames:
  callExpectOperand: boolean;
  callPrevOperandEnd: number;
  callDisabled: boolean;
  caseDepth: number;
}

interface SelectListFrame {
  readonly depth: number;
  caseDepth: number;
  itemParts: number;
  skipTopCount: boolean;
  expectOperand: boolean;
  expectExplicitAlias: boolean;
  afterExplicitAlias: boolean;
  lastItemEnd: number;
  tentativeAliasTok: Token | null;
  beforeAliasEnd: number;
}

/**
 * The `SELECT` of each `[CREATE | ALTER] STRUCTURED FILTER <name> FOR SELECT` header `[HDI]` `[CLOUD]`
 * (`sql-sqlscript.md` §4.11). It names the privilege being filtered and does not start a query, so the
 * `SELECT`-list heuristics must not scan `ON` / `LIKE` / `CONDITION PROVIDER` as projection items.
 */
function structuredFilterSelects(codeTokens: readonly Token[]): ReadonlySet<Token> {
  const out = new Set<Token>();
  const isWord = (k: number, w: string): boolean => codeTokens[k]?.type === 'word' && codeTokens[k].text.toUpperCase() === w;
  for (let k = 0; k + 1 < codeTokens.length; k++) {
    if (!isWord(k, 'STRUCTURED') || !isWord(k + 1, 'FILTER')) continue;
    let j = k + 2;
    const isName = (t: Token | undefined): boolean => t?.type === 'word' || t?.type === 'qident';
    if (!isName(codeTokens[j])) continue;
    j++;
    while (codeTokens[j]?.text === '.' && isName(codeTokens[j + 1])) j += 2;
    if (isWord(j, 'FOR') && isWord(j + 1, 'SELECT')) out.add(codeTokens[j + 1]);
  }
  return out;
}

function hasTopLevelCommaInParen(codeTokens: readonly Token[], openIdx: number): boolean {
  let depth = 1;
  for (let k = openIdx + 1; k < codeTokens.length; k++) {
    const t = codeTokens[k].text;
    if (t === '(') depth++;
    else if (t === ')') {
      depth--;
      if (depth === 0) return false;
    } else if (depth === 1 && t === ',') {
      return true;
    } else if (t === ';') {
      return false;
    }
  }
  return false;
}

/**
 * True when `"COL" (` looks like an unqualified quoted column missing a binary operator
 * (e.g. `"PRICE" (1.0 + :tax)`) rather than a valid function or procedure invocation.
 */
function isUnqualifiedColumnParenExpr(codeTokens: readonly Token[], openIdx: number): boolean {
  const tok = codeTokens[openIdx];
  const prev = openIdx > 0 ? codeTokens[openIdx - 1] : null;
  if (!tok || !prev || prev.type !== 'qident') return false;
  if (!tok.wsBefore && tok.nlBefore === 0) return false;
  if (prev.text.includes('::')) return false;
  const beforePrev = openIdx > 1 ? codeTokens[openIdx - 2] : null;
  if (beforePrev?.text === '.' || beforePrev?.text === '::') return false;
  if (beforePrev?.type === 'word' && CALL_PREFIX_KEYWORDS_NO_OP.has(beforePrev.text.toUpperCase())) {
    return false;
  }
  if (beforePrev?.text === ',' && takesFunctionCall(enclosingCallName(codeTokens, openIdx - 2))) return false;
  return !hasTopLevelCommaInParen(codeTokens, openIdx);
}

/** `codeTokens[k]` is the `)` of a parenthesized query (`(SELECT ...)`, `((SELECT ...))`). */
function closesQuery(codeTokens: readonly Token[], k: number): boolean {
  let depth = 0;
  for (let j = k; j >= 0; j--) {
    if (codeTokens[j].text === ')') depth++;
    else if (codeTokens[j].text === '(' && --depth === 0) {
      while (codeTokens[j].text === '(') j++;
      return codeTokens[j].type === 'word' && /^(?:SELECT|WITH)$/i.test(codeTokens[j].text);
    }
    if (depth === 0) return false;
  }
  return false;
}

/** The name (upper case) before the `(` that is open at `k`, or `''`. */
function enclosingCallName(codeTokens: readonly Token[], k: number): string {
  let depth = 0;
  for (let j = k; j > 0 && codeTokens[j].text !== ';'; j--) {
    if (codeTokens[j].text === ')') depth++;
    else if (codeTokens[j].text === '(' && depth-- === 0) return codeTokens[j - 1].type === 'word' ? codeTokens[j - 1].text.toUpperCase() : '';
  }
  return '';
}

/**
 * Detects missing comma separators (`HANA-SYN-023`) in unambiguous SQL lists:
 * procedure/function parameter lists, table column definitions, `SELECT` projections,
 * function call arguments, `VALUES`, `IN`, and `INSERT` column lists,
 * as well as trailing commas (`HANA-SYN-024`) before `)` or query stop clauses.
 */
function checkSqlMissingCommas(
  codeTokens: readonly Token[],
  blocks: SqlFunctionBlocks,
  baseOffset: number,
  lineStarts: readonly number[],
  brokenQidentLines: ReadonlySet<number>,
  unclosedStarts: ReadonlyMap<number, number | undefined>,
  unmatchedCloseStarts: ReadonlySet<number>,
  /** Tokens `[0, n)` are validated by the consuming clause parsers (`0` when they do not run). */
  parserTokenCount: number,
  diagnostics: AnalyzerDiagnostic[]
): void {
  const filterSelects = structuredFilterSelects(codeTokens);
  const parenStack: DeclParenFrame[] = [];
  const selectStack: SelectListFrame[] = [];
  let parenDepth = 0;
  let bracketDepth = 0;
  /** The query around each open `SQL FUNCTION` block, innermost last. */
  const queries: Array<{ parens: DeclParenFrame[]; selects: SelectListFrame[]; parenDepth: number; bracketDepth: number }> = [];

  const isOnBrokenLine = (tok: Token): boolean =>
    brokenQidentLines.has(findLineNumber(lineStarts, tok.start));

  const emitMissingComma = (insertPos: number, diagTok: Token, message: string): void => {
    const absInsert = baseOffset + insertPos;
    const absStart = baseOffset + diagTok.start;
    const absEnd = baseOffset + diagTok.end;
    if (diagnostics.some((d) => d.ruleId === 'HANA-SYN-023' && d.start === absStart)) return;
    diagnostics.push({
      ruleId: 'HANA-SYN-023',
      category: 'syntax',
      severity: 'error',
      message,
      start: absStart,
      end: absEnd,
      fixes: [makeInsertCommaFix(absInsert)],
    });
  };

  const emitTrailingComma = (commaTok: Token, beforeText: string): void => {
    const absStart = baseOffset + commaTok.start;
    const absEnd = baseOffset + commaTok.end;
    if (diagnostics.some((d) => d.ruleId === 'HANA-SYN-024' && d.start === absStart)) return;
    diagnostics.push({
      ruleId: 'HANA-SYN-024',
      category: 'syntax',
      severity: 'error',
      message: `Unexpected trailing ',' before '${beforeText}'.`,
      start: absStart,
      end: absEnd,
      fixes: [makeRemoveFix("Remove trailing ','", absStart, absEnd)],
    });
  };

  /**
   * Missing-comma check between `JSON_TABLE` column entries: an entry is complete after `FOR ORDINALITY`,
   * after its `PATH '<path>'` literal, or after a nested `COLUMNS (...)`; only behavior/wrapper clauses
   * (`ERROR|NULL|DEFAULT <v>|EMPTY ARRAY|EMPTY OBJECT ON EMPTY|ERROR`, `WITH|WITHOUT ... WRAPPER`) may follow.
   */
  const checkJsonTableColumnToken = (frame: DeclParenFrame, tok: Token, up: string, prev: Token | null): void => {
    if (tok.text === ',') {
      frame.jsonPhase = 'start';
      frame.jsonNested = false;
      frame.lastItemEnd = tok.end;
      return;
    }
    const prevUpWord = prev?.type === 'word' ? prev.text.toUpperCase() : '';
    switch (frame.jsonPhase) {
      case 'start':
        frame.jsonPhase = 'entry';
        frame.jsonNested = up === 'NESTED';
        break;
      case 'entry':
        if (up === 'ORDINALITY' && prevUpWord === 'FOR') {
          frame.jsonPhase = 'complete';
        } else if (tok.type === 'string' && !frame.jsonNested && prevUpWord === 'PATH') {
          frame.jsonPhase = 'complete';
        }
        break;
      case 'value':
        if (tok.type !== 'op' && tok.text !== '.' && tok.text !== '::') frame.jsonPhase = 'complete';
        break;
      case 'complete':
        if (up === 'DEFAULT' || tok.type === 'op') {
          frame.jsonPhase = 'value';
        } else if (JSON_COLUMN_TRAILING_WORDS.has(up)) {
          // trailing behavior / wrapper clause
        } else if (!isOnBrokenLine(tok)) {
          emitMissingComma(frame.lastItemEnd, tok, `Expected ',' before JSON_TABLE column '${tok.text}'.`);
          frame.jsonPhase = 'entry';
          frame.jsonNested = up === 'NESTED';
        }
        break;
    }
    frame.lastItemEnd = tok.end;
  };

  for (let i = 0; i < codeTokens.length; i++) {
    const tok = codeTokens[i];
    const up = tok.type === 'word' ? tok.text.toUpperCase() : '';
    const prev = i > 0 ? codeTokens[i - 1] : null;
    const prevUp = prev?.type === 'word' ? prev.text.toUpperCase() : prev?.text ?? '';

    if (blocks.byBegin.has(i)) {
      queries.push({ parens: parenStack.splice(0), selects: selectStack.splice(0), parenDepth, bracketDepth });
      parenDepth = 0;
      bracketDepth = 0;
    } else if (blocks.byEnd.has(i)) {
      const query = queries.pop();
      if (query) {
        parenStack.splice(0, parenStack.length, ...query.parens);
        selectStack.splice(0, selectStack.length, ...query.selects);
        ({ parenDepth, bracketDepth } = query);
      }
      continue;
    }

    if (tok.text === ';') {
      const topSelSemi = selectStack[selectStack.length - 1];
      if (topSelSemi && topSelSemi.depth === parenDepth && topSelSemi.caseDepth === 0 && prev?.text === ',' && !isOnBrokenLine(prev)) {
        emitTrailingComma(prev, ';');
      }
      parenStack.length = 0;
      selectStack.length = 0;
      parenDepth = 0;
      bracketDepth = 0;
      continue;
    }

    if (tok.text === '[') {
      if (unclosedStarts.has(tok.start)) continue;
      bracketDepth++;
      continue;
    }
    if (tok.text === ']') {
      if (unmatchedCloseStarts.has(tok.start)) continue;
      bracketDepth = Math.max(0, bracketDepth - 1);
      if (bracketDepth === 0) {
        const tp = parenStack[parenStack.length - 1];
        if (tp && tp.depth === parenDepth) {
          tp.lastItemEnd = tok.end;
          tp.callPrevOperandEnd = tok.end;
          tp.callExpectOperand = false;
        }
        const ts = selectStack[selectStack.length - 1];
        if (ts && ts.depth === parenDepth && ts.caseDepth === 0) {
          ts.lastItemEnd = tok.end;
          ts.expectOperand = false;
          if (ts.itemParts === 0) ts.itemParts = 1;
        }
      }
      continue;
    }
    if (bracketDepth > 0) continue;

    if (tok.text === '(') {
      if (parenDepth > 0 && unclosedStarts.has(tok.start)) continue;
      const topParen = parenStack[parenStack.length - 1];
      const topSel = selectStack[selectStack.length - 1];

      // Check active SELECT list right before `( ... )`:
      // e.g. `fn(...)` is part of expression, whereas `"A" AS "X" (1)` or `1 (2)` is invalid.
      if (topSel && topSel.depth === parenDepth && topSel.caseDepth === 0) {
        if (topSel.afterExplicitAlias) {
          if (!isOnBrokenLine(tok)) {
            emitMissingComma(topSel.lastItemEnd, tok, "Expected ',' before '(' in SELECT list.");
          }
          topSel.afterExplicitAlias = false;
          topSel.itemParts = 1;
        } else if (!topSel.expectOperand && prev && prev.type !== 'word' && prev.type !== 'qident' && prev.type !== 'sysvar') {
          if (!isOnBrokenLine(tok)) {
            emitMissingComma(topSel.lastItemEnd, tok, "Expected ',' before '(' in SELECT list.");
          }
        } else if (!topSel.expectOperand && prev && (prev.type === 'word' || prev.type === 'qident') && topSel.tentativeAliasTok === prev) {
          // Case `SELECT "NAME"\n SUM(x)`: `SUM` was mistakenly held as tentativeAliasTok!
          if (!isOnBrokenLine(prev)) {
            emitMissingComma(topSel.beforeAliasEnd, prev, `Expected ',' before '${prev.text}' in SELECT list.`);
          }
          topSel.tentativeAliasTok = null;
          topSel.itemParts = 1;
        }
        topSel.expectOperand = false;
      } else if (topParen && topParen.depth === parenDepth && topParen.kind === 'call' && !topParen.callDisabled) {
        if (!topParen.callExpectOperand && prev && prev.type !== 'word' && prev.type !== 'qident' && prev.type !== 'sysvar') {
          if (!isOnBrokenLine(tok)) {
            emitMissingComma(topParen.callPrevOperandEnd, tok, "Expected ',' before '(' in argument list.");
          }
        }
        topParen.callExpectOperand = false;
      }

      parenDepth++;
      const ownedList =
        prev?.type === 'word' && (PARSER_OWNED_PARENS.has(prevUp) || hasSeriesTableArg(codeTokens, i) || isClauseSyntaxList(codeTokens, i)) && i < parserTokenCount;
      const kind = ownedList ? 'skip' : classifyParenFrame(codeTokens, i, topParen);
      parenStack.push({
        kind,
        depth: parenDepth,
        parserOwned: kind === 'columns' && i < parserTokenCount && isParserTableElementList(codeTokens, i),
        jsonClauseCall: kind === 'call' && prev?.type === 'word' && JSON_CLAUSE_CALL_NAMES.has(prev.text.toUpperCase()),
        hintCall: kind === 'call' && prevUp === 'HINT',
        hintParameters: kind === 'call' && topParen?.hintCall === true,
        keywordList: kind === 'call' && KEYWORD_LIST_PARENS.has(prevUp),
        rangeCall: kind === 'call' && isRangeCall(codeTokens, i),
        jsonDepth: 0,
        jsonKey: false,
        jsonPhase: 'start',
        jsonNested: false,
        declPhase: 'start',
        lastItemEnd: tok.end,
        awaitingTypeSegment: false,
        callExpectOperand: true,
        callPrevOperandEnd: tok.end,
        callDisabled: false,
        caseDepth: 0,
      });
      continue;
    }

    if (tok.text === ')') {
      if (unmatchedCloseStarts.has(tok.start)) continue;
      if (prev?.text === ',' && !isOnBrokenLine(prev)) {
        emitTrailingComma(prev, ')');
      }
      // Close any SELECT opened at this paren depth
      while (selectStack.length > 0 && selectStack[selectStack.length - 1].depth >= parenDepth) {
        selectStack.pop();
      }
      const popped = parenStack.length > 0 && parenStack[parenStack.length - 1].depth === parenDepth
        ? parenStack.pop()
        : undefined;
      parenDepth = Math.max(0, parenDepth - 1);

      // Update enclosing frame's last item end to include the closed `(...)`
      const parentParen = parenStack[parenStack.length - 1];
      if (parentParen && parentParen.depth === parenDepth && popped) {
        parentParen.lastItemEnd = tok.end;
        parentParen.callPrevOperandEnd = tok.end;
        parentParen.callExpectOperand = false;
        // `NESTED [PATH] '...' COLUMNS (...)` entry ends with its nested column list
        if (parentParen.kind === 'json_columns' && popped.kind === 'json_columns') {
          parentParen.jsonPhase = 'complete';
          parentParen.jsonNested = false;
        } else if (parentParen.kind === 'json_columns' && parentParen.jsonPhase === 'value') {
          parentParen.jsonPhase = 'complete';
        }
      }
      const topSelAfter = selectStack[selectStack.length - 1];
      if (topSelAfter && topSelAfter.depth === parenDepth && topSelAfter.caseDepth === 0) {
        topSelAfter.lastItemEnd = tok.end;
        topSelAfter.expectOperand = false;
        if (topSelAfter.itemParts === 0) topSelAfter.itemParts = 1;
      }
      continue;
    }

    // Track `SELECT` lists cleanly
    if (up === 'SELECT' && !isPrivilegeSelect(codeTokens, i) && !filterSelects.has(tok)) {
      const topParen = parenStack[parenStack.length - 1];
      if (!topParen || (topParen.kind !== 'params' && topParen.kind !== 'columns')) {
        selectStack.push({
          depth: parenDepth,
          caseDepth: 0,
          itemParts: 0,
          skipTopCount: false,
          expectOperand: true,
          expectExplicitAlias: false,
          afterExplicitAlias: false,
          lastItemEnd: tok.end,
          tentativeAliasTok: null,
          beforeAliasEnd: tok.end,
        });
        continue;
      }
    }

    // Active paren declaration/call handling at exact top paren depth
    const topParen = parenStack[parenStack.length - 1];
    if (topParen && topParen.depth === parenDepth) {
      if (topParen.parserOwned) continue;
      if (topParen.kind === 'params' || topParen.kind === 'columns') {
        if (tok.text === ',') {
          topParen.declPhase = 'start';
          topParen.lastItemEnd = tok.end;
          topParen.awaitingTypeSegment = false;
          continue;
        }

        // Single pragmas in front of a parameter: `@AnalyzerSuppress('...') [IN] <name> <type>`
        // (SAP HANA SQLScript Reference for SAP HANA Platform, "SQLScript Pragmas" § `<parameter_with_pragma>`).
        // A pragma scope (`@pushscope(...)`, `@popscope()`) is not allowed in a parameter list: `HANA-SYN-005` reports it,
        // and it is skipped here without a missing `,` before or after it.
        const pragmaName = tok.text === '@' && codeTokens[i + 1]?.type === 'word' ? codeTokens[i + 1].text.toUpperCase() : '';
        const pragmaScope = pragmaName === 'PUSHSCOPE' || pragmaName === 'POPSCOPE';
        if (topParen.kind === 'params' && pragmaName && codeTokens[i + 2]?.text === '(') {
          let close = -1;
          for (let k = i + 2, depth = 0; k < codeTokens.length; k++) {
            const s = codeTokens[k].text;
            if (s === '(') depth++;
            else if (s === ')' && --depth === 0) {
              close = k;
              break;
            } else if (s === ';') break;
          }
          if (close > 0 && pragmaScope) {
            i = close;
            continue;
          }
          if (close > 0) {
            if (topParen.declPhase !== 'start' && !isOnBrokenLine(tok) && prev) {
              emitMissingComma(prev.end, tok, `Expected ',' before parameter pragma '@${codeTokens[i + 1].text}'.`);
            }
            topParen.declPhase = 'start';
            topParen.awaitingTypeSegment = false;
            topParen.lastItemEnd = codeTokens[close].end;
            i = close;
            continue;
          }
        }

        if (topParen.kind === 'params' && PARAM_MODES.has(up)) {
          if (topParen.declPhase !== 'start' && !isOnBrokenLine(tok) && prev) {
            emitMissingComma(prev.end, tok, `Expected ',' before parameter '${tok.text}'.`);
          }
          topParen.declPhase = 'start';
          topParen.awaitingTypeSegment = false;
          continue;
        }

        if (topParen.declPhase === 'start') {
          if (COLUMN_LIST_CONSTRAINT_STARTERS.has(up)) {
            topParen.declPhase = 'inConstraint';
          } else if (tok.type === 'word' || tok.type === 'qident') {
            topParen.declPhase = 'sawName';
          }
          topParen.lastItemEnd = tok.end;
          continue;
        }

        if (topParen.declPhase === 'sawName') {
          // `IN a DEFAULT EMPTY`, `IN a => 5`: a parameter without its type (`HANA-SYN-025` item 9, header parser)
          if (topParen.kind === 'params' && (up === 'DEFAULT' || tok.text === '=>')) {
            topParen.declPhase = 'inConstraint';
            topParen.lastItemEnd = tok.end;
            continue;
          }
          topParen.declPhase = 'sawType';
          topParen.lastItemEnd = tok.end;
          topParen.awaitingTypeSegment = tok.text === '.';
          continue;
        }

        if (topParen.declPhase === 'sawType') {
          if (tok.text === '.' || tok.text === '::' || tok.text === '[' || tok.text === ']') {
            topParen.awaitingTypeSegment = tok.text === '.' || tok.text === '::';
            topParen.lastItemEnd = tok.end;
            continue;
          }
          if (topParen.awaitingTypeSegment) {
            topParen.awaitingTypeSegment = false;
            topParen.lastItemEnd = tok.end;
            continue;
          }
          if (COLUMN_END_MODIFIERS.has(up) || SQL_TYPE_ARG_UNITS.has(up)) {
            topParen.lastItemEnd = tok.end;
            continue;
          }
          // `IN <param> TABLE (...) SEARCH KEY (...)`: a sorted table parameter (syntax-rules.md `HANA-SYN-023`)
          const searchKey = topParen.kind === 'params' && up === 'SEARCH' && codeTokens[i + 1]?.text.toUpperCase() === 'KEY';
          if (COLUMN_CLAUSE_MODIFIERS.has(up) || tok.text === '=>' || searchKey) {
            topParen.declPhase = 'inConstraint';
            topParen.lastItemEnd = tok.end;
            continue;
          }
          // `<column> <type> AUDIT { READ | NONE }` of a virtual table
          if (topParen.kind === 'columns' && up === 'AUDIT' && /^(?:READ|NONE)$/i.test(codeTokens[i + 1]?.text ?? '')) {
            i++;
            topParen.lastItemEnd = codeTokens[i].end;
            continue;
          }
          // Non-modifier word or quoted identifier after `<col> <type>` -> missing comma!
          if ((tok.type === 'word' || tok.type === 'qident') && !isOnBrokenLine(tok)) {
            emitMissingComma(
              topParen.lastItemEnd,
              tok,
              `Expected ',' before ${topParen.kind === 'params' ? 'parameter' : 'column'} '${tok.text}'.`
            );
            topParen.declPhase = 'sawName';
            topParen.lastItemEnd = tok.end;
            continue;
          }
          topParen.lastItemEnd = tok.end;
          continue;
        }

        // In 'inConstraint' (e.g. DEFAULT ..., REFERENCES ...):
        // Already catches missing `,` before `IN`/`OUT`/`INOUT` above; skip rest until `,` or `)`
        topParen.lastItemEnd = tok.end;
        continue;
      }

      if (topParen.kind === 'json_columns') {
        checkJsonTableColumnToken(topParen, tok, up, prev);
        continue;
      }

      if (topParen.kind === 'call' && !topParen.callDisabled) {
        if (topParen.jsonClauseCall && JSON_CALL_CLAUSE_STARTERS.has(up)) {
          topParen.callDisabled = true;
          continue;
        }
        if (up === 'CASE' && prevUp !== 'END') {
          topParen.caseDepth++;
          continue;
        }
        if (up === 'END') {
          if (topParen.caseDepth > 0) {
            topParen.caseDepth--;
            topParen.callExpectOperand = false;
            topParen.callPrevOperandEnd = tok.end;
          }
          continue;
        }
        if (topParen.caseDepth > 0) continue;
        // `WITH HINT (USE_OLAP_PLAN REMOTE, ...)`: push the hint down to the remote source (sql-sqlscript.md §4.16)
        if (topParen.hintCall && up === 'REMOTE' && prevUp !== 'REMOTE' && !topParen.callExpectOperand) {
          topParen.callPrevOperandEnd = tok.end;
          continue;
        }

        // JSON object literals (`VALUES ({id: 1, "state": :s, tag:t})`)
        if (tok.text === '{') {
          if (!topParen.callExpectOperand && prev?.text === '}' && !isOnBrokenLine(tok)) {
            emitMissingComma(topParen.callPrevOperandEnd, tok, "Expected ',' before '{'.");
          }
          topParen.jsonDepth++;
          topParen.jsonKey = false;
          topParen.callExpectOperand = true;
          continue;
        }
        if (tok.text === '}') {
          topParen.jsonDepth = Math.max(0, topParen.jsonDepth - 1);
          topParen.jsonKey = false;
          topParen.callExpectOperand = false;
          topParen.callPrevOperandEnd = tok.end;
          continue;
        }
        if (topParen.jsonDepth > 0 && topParen.jsonKey) {
          topParen.jsonKey = false;
          if (tok.text === ':' || (tok.type === 'var' && !topParen.callExpectOperand)) {
            topParen.callExpectOperand = tok.text === ':';
            topParen.callPrevOperandEnd = tok.end;
            continue;
          }
        }

        if (tok.text === ',') {
          topParen.callExpectOperand = true;
          topParen.callPrevOperandEnd = tok.end;
          continue;
        }
        // `AUTO_CORR(<value>, <lag> SERIES ( ... ))`: the order of the series, in place of `ORDER BY`
        const seriesOrder = up === 'SERIES' && codeTokens[i + 1]?.text === '(' && !topParen.callExpectOperand;
        if (up === 'ORDER' || up === 'GROUP' || up === 'PARTITION' || seriesOrder) {
          topParen.callDisabled = true;
          continue;
        }
        const hintWord =
          topParen.hintParameters &&
          ((up === 'OPTIONS' && codeTokens[i + 1]?.type === 'string') || (up === 'RECORD' && codeTokens[i + 1]?.text.toUpperCase() === 'COUNT'));
        if (hintWord || (topParen.keywordList && KEYWORD_LIST_WORDS.has(up)) || (topParen.rangeCall && tok.text === '..')) {
          topParen.callExpectOperand = true;
          continue;
        }
        if (tok.type === 'op' || tok.text === '.' || tok.text === '::' || tok.text === ']') {
          topParen.callExpectOperand = true;
          continue;
        }
        if (tok.type === 'word' && (CALL_INFIX_OR_CLAUSE.has(up) || CALL_PREFIX_WORDS.has(up))) {
          topParen.callExpectOperand = true;
          continue;
        }
        if (isValueOperandStart(tok, true)) {
          if (!topParen.callExpectOperand && !isOnBrokenLine(tok)) {
            emitMissingComma(topParen.callPrevOperandEnd, tok, `Expected ',' before '${tok.text}'.`);
          }
          topParen.jsonKey = topParen.jsonDepth > 0 && (prev?.text === '{' || prev?.text === ',' || !topParen.callExpectOperand);
          topParen.callExpectOperand = false;
          topParen.callPrevOperandEnd = tok.end;
        }
      }
    }

    // Active SELECT projection list check (at exact select depth)
    const topSel = selectStack[selectStack.length - 1];
    if (topSel && topSel.depth === parenDepth) {
      if (up === 'CASE' && prevUp !== 'END') {
        topSel.caseDepth++;
        continue;
      }
      if (up === 'END') {
        if (topSel.caseDepth > 0) {
          topSel.caseDepth--;
          topSel.expectOperand = false;
          topSel.itemParts = Math.max(1, topSel.itemParts);
          topSel.lastItemEnd = tok.end;
          continue;
        }
        selectStack.pop();
        continue;
      }
      if (topSel.caseDepth > 0) continue;

      // Close SELECT on clause terminators (note `WITHIN GROUP` is not a GROUP BY terminator)
      if (SELECT_STOP_CLAUSES.has(up) && !(up === 'GROUP' && prevUp === 'WITHIN')) {
        if (prev?.text === ',' && !isOnBrokenLine(prev)) {
          emitTrailingComma(prev, tok.text);
        }
        selectStack.pop();
        continue;
      }

      if (tok.text === ',') {
        topSel.itemParts = 0;
        topSel.expectOperand = true;
        topSel.expectExplicitAlias = false;
        topSel.afterExplicitAlias = false;
        topSel.tentativeAliasTok = null;
        topSel.lastItemEnd = tok.end;
        continue;
      }

      if (topSel.itemParts === 0 && (up === 'DISTINCT' || up === 'ALL')) {
        continue;
      }
      if (topSel.itemParts === 0 && up === 'TOP') {
        topSel.skipTopCount = true;
        continue;
      }
      if (topSel.skipTopCount) {
        topSel.skipTopCount = false;
        continue;
      }

      if (topSel.expectExplicitAlias) {
        topSel.expectExplicitAlias = false;
        topSel.afterExplicitAlias = true;
        topSel.lastItemEnd = tok.end;
        continue;
      }

      if (up === 'AS') {
        if (topSel.tentativeAliasTok && !isOnBrokenLine(topSel.tentativeAliasTok)) {
          // Previous expression had a bare next column followed by `AS`: e.g. `"NAME"\n "PRICE" AS "P"`
          emitMissingComma(
            topSel.beforeAliasEnd,
            topSel.tentativeAliasTok,
            `Expected ',' before '${topSel.tentativeAliasTok.text}'.`
          );
          topSel.tentativeAliasTok = null;
        }
        topSel.expectExplicitAlias = true;
        topSel.afterExplicitAlias = false;
        continue;
      }

      if (topSel.afterExplicitAlias) {
        if (!isOnBrokenLine(tok)) {
          emitMissingComma(topSel.lastItemEnd, tok, `Expected ',' before '${tok.text}' in SELECT list.`);
        }
        topSel.afterExplicitAlias = false;
        topSel.itemParts = 1;
        topSel.expectOperand = false;
        topSel.lastItemEnd = tok.end;
        continue;
      }

      // Operators / expression continuations
      if (tok.type === 'op' || tok.text === '.' || tok.text === '::' || tok.text === '[' || tok.text === ']' || (tok.type === 'word' && SELECT_PREFIX_OPS.has(up))) {
        if (
          topSel.tentativeAliasTok &&
          (tok.type === 'op' || tok.text === '.' || tok.text === '::') &&
          !isOnBrokenLine(topSel.tentativeAliasTok)
        ) {
          // Pattern: `"NAME" "PRICE" * 1.1` -> `"PRICE"` starts a new computed column, not an alias!
          emitMissingComma(
            topSel.beforeAliasEnd,
            topSel.tentativeAliasTok,
            `Expected ',' before '${topSel.tentativeAliasTok.text}' in SELECT list.`
          );
          topSel.tentativeAliasTok = null;
          topSel.itemParts = 1;
        }
        topSel.expectOperand = tok.text !== ']';
        if (tok.text === '*') {
          // Could be `SELECT *` or `t.*` or binary multiplication `a * b`
          if (prevUp === 'SELECT' || prevUp === ',' || prev?.text === '.') {
            topSel.expectOperand = false;
            topSel.itemParts = Math.max(1, topSel.itemParts);
            topSel.lastItemEnd = tok.end;
          }
        }
        continue;
      }

      if (up === 'TIME' || up === 'ZONE' || up === 'AT' || (up === 'GROUP' && prevUp === 'WITHIN') || DATETIME_FIELDS.has(up)) {
        topSel.expectOperand = up === 'AT' || up === 'TIME' || up === 'ZONE' || up === 'GROUP';
        topSel.lastItemEnd = tok.end;
        continue;
      }

      // Glued name suffix: library member variable `lib:member`, cursor attribute `c::ISCLOSED`
      if (
        !topSel.expectOperand &&
        !tok.wsBefore &&
        prev?.type === 'word' &&
        (tok.type === 'var' || (tok.type === 'sysvar' && CURSOR_ATTRIBUTES.has(tok.text.slice(2).toUpperCase())))
      ) {
        topSel.lastItemEnd = tok.end;
        continue;
      }

      // Operand token inside SELECT list
      if (topSel.expectOperand) {
        topSel.expectOperand = false;
        topSel.itemParts = 1;
        topSel.lastItemEnd = tok.end;
        continue;
      }

      // Second or third adjacent operand with no separating comma or operator!
      const isPlainAliasCandidate = tok.type === 'word' || tok.type === 'qident';
      const nextIsParen = codeTokens[i + 1]?.text === '(';
      if (topSel.itemParts >= 2 || !isPlainAliasCandidate || nextIsParen) {
        if (!isOnBrokenLine(tok)) {
          emitMissingComma(topSel.lastItemEnd, tok, `Expected ',' before '${tok.text}' in SELECT list.`);
        }
        topSel.tentativeAliasTok = null;
        topSel.itemParts = 1;
        topSel.lastItemEnd = tok.end;
      } else {
        // Record tentative implicit alias (`SELECT col alias`) in case a 3rd item or `*`/`+` follows
        topSel.beforeAliasEnd = topSel.lastItemEnd;
        topSel.tentativeAliasTok = tok;
        topSel.itemParts = 2;
        topSel.lastItemEnd = tok.end;
      }
    }
  }
}

const EXPR_BINARY_ONLY_OPS = new Set<string>([
  '*',
  '/',
  '%',
  '||',
  '=',
  '<>',
  '!=',
  '<',
  '>',
  '<=',
  '>=',
  '~=',
  '^=',
  '=>',
]);

type ExprClauseKind =
  | 'select'
  | 'where'
  | 'on'
  | 'having'
  | 'if_cond'
  | 'while_cond'
  | 'until_cond'
  | 'set_rhs'
  | 'return'
  | 'case_when'
  | 'paren_expr';

interface ExprClauseState {
  readonly kind: ExprClauseKind;
  readonly depth: number;
  state: 'start' | 'expectOperand' | 'expectOp';
  pendingOpTok: Token | null;
  unaryOpTok: Token | null;
  lastOperandTok: Token | null;
  isWildcardPossible: boolean;
  inBetween: boolean;
  isPredicateSuffix: boolean;
  afterIntervalLiteral: boolean;
  caseDepth: number;
  awaitingSetEquals: boolean;
  selectItemParts: number;
  sawAsInSelect: boolean;
  sawSelectComparison: boolean;
}

interface ExprParenFrame {
  readonly kind: 'params' | 'columns' | 'skip' | 'call' | 'paren_expr';
  readonly depth: number;
  // `HIERARCHY*( ... )` call or `WITH ASSOCIATIONS ( ... )` list: its top-level tokens belong to the consuming parser (sql-clauses.ts)
  readonly parserOwned: boolean;
  callPendingOpTok: Token | null;
  callUnaryOpTok: Token | null;
}

/**
 * The `(` at `openIdx` opens clause syntax that no heuristic models (`sql-sqlscript.md` §4.15): the argument
 * list of a `clause-syntax-call` function (`TM_GET_RELATED_TERMS(TERM 'x' SEARCH c FROM t RETURN TOP 5)`,
 * `SCORE('x' IN c EXACT SEARCH MODE 'text')`), or the column list after `IN` directly inside `SCORE(...)` /
 * `GROUP_SCORE(...)` (`IN (a FUZZY MINIMAL SCORE 0.7, b EXACT)`).
 */
function isClauseSyntaxList(codeTokens: readonly Token[], openIdx: number): boolean {
  const word = (k: number): string => (codeTokens[k]?.type === 'word' ? codeTokens[k].text.toUpperCase() : '');
  if (CLAUSE_SYNTAX_CALLS.has(word(openIdx - 1))) return true;
  if (word(openIdx - 1) !== 'IN') return false;
  let depth = 0;
  for (let k = openIdx - 2; k >= 0; k--) {
    const t = codeTokens[k].text;
    if (t === ';') return false;
    if (t === ')') depth++;
    else if (t === '(' && depth-- === 0) return word(k - 1) === 'SCORE' || word(k - 1) === 'GROUP_SCORE';
  }
  return false;
}

/**
 * The call group opened at `openIdx` has a top-level `SERIES TABLE <name>` argument (`SERIES_GENERATE(SERIES TABLE t)`,
 * `sql-sqlscript.md` §4.7). Its arguments are validated by the consuming clause parser.
 */
function hasSeriesTableArg(codeTokens: readonly Token[], openIdx: number): boolean {
  const isWord = (k: number, w: string): boolean => codeTokens[k]?.type === 'word' && codeTokens[k].text.toUpperCase() === w;
  let depth = 0;
  for (let k = openIdx; k < codeTokens.length; k++) {
    const t = codeTokens[k].text;
    if (t === ';') return false;
    if (t === '(') depth++;
    else if (t === ')' && --depth === 0) return false;
    else if (depth === 1 && isWord(k, 'SERIES') && isWord(k + 1, 'TABLE')) return true;
  }
  return false;
}

/**
 * `SET` at `i` starts `<column> = <expr>` assignments: `UPDATE <t> [[AS] <alias>] SET`, `MERGE ... THEN UPDATE SET` and
 * `[RE]SIGNAL <condition> SET MESSAGE_TEXT = <expr>`. Any other `SET` (`SET SCHEMA`, `SET '<k>' = '<v>'`,
 * `EXPLAIN PLAN SET STATEMENT_NAME = ...`, `SET PARAMETER ...` of user groups, `ALTER SYSTEM ... SET (...) = ...`) is a
 * clause of a statement that the consuming parser models or that is long tail.
 */
function isAssignmentSet(codeTokens: readonly Token[], i: number): boolean {
  for (let k = i - 1, n = 0; k >= 0 && n < 8; k--, n++) {
    const t = codeTokens[k];
    const w = t.type === 'word' ? t.text.toUpperCase() : '';
    // `ON UPDATE SET NULL | DEFAULT` is a referential action, not an assignment
    if (w === 'UPDATE') return !(codeTokens[k - 1]?.type === 'word' && codeTokens[k - 1].text.toUpperCase() === 'ON');
    if (w === 'SIGNAL' || w === 'RESIGNAL') return true;
    if (!(t.type === 'word' || t.type === 'qident' || t.type === 'var' || t.type === 'number' || t.text === '.')) return false;
  }
  return false;
}

/**
 * Validates SQL/SQLScript expressions and clause boundaries for:
 * - `HANA-SYN-024`: missing binary/comparison/logical operators (including `"COL" (` and
 *   parenthesized scalar expressions), dangling binary operators, and consecutive binary operators.
 * - `HANA-SYN-025`: incomplete/empty SQL clauses (`SELECT FROM`, `WHERE AND`) and missing `;`
 *   between SQLScript statements inside `BEGIN ... END` compound blocks.
 */
function checkSqlExpressionsAndClauses(
  codeTokens: readonly Token[],
  blocks: SqlFunctionBlocks,
  baseOffset: number,
  lineStarts: readonly number[],
  brokenQidentLines: ReadonlySet<number>,
  unclosedStarts: ReadonlyMap<number, number | undefined>,
  unmatchedCloseStarts: ReadonlySet<number>,
  diagnostics: AnalyzerDiagnostic[],
  topLevelStatements = false
): void {
  const filterSelects = structuredFilterSelects(codeTokens);
  const cursorNames = declaredCursorNames(codeTokens);
  const exprStack: ExprClauseState[] = [];
  const parenFrames: ExprParenFrame[] = [];
  const blockStack: Array<{ kind: BlockKind; isLibraryRoot: boolean; hasStmtToken: boolean }> = [];
  /** `JOIN` / `MERGE` words per depth still waiting for their `ON` (`t JOIN u JOIN v ON c1 ON c2` nests). */
  const openJoinsAtDepth = new Map<number, number>();
  /** Parenthesis depth of each `CASE JOIN` before its `END`, innermost last. */
  const caseJoinDepths: number[] = [];
  const stmtAllowsSubSelectAtDepth = new Map<number, boolean>();

  let parenDepth = 0;
  let bracketDepth = 0;
  let skipTokensCount = 0;
  /** First token after a `BEGIN <modifier>` header: a statement starts there, no `;` is missing before it. */
  let blockBodyStart = -1;
  /** The query around each open `SQL FUNCTION` block, innermost last. */
  const queries: Array<{
    exprs: ExprClauseState[];
    parens: ExprParenFrame[];
    joins: Array<[number, number]>;
    caseJoins: number[];
    subSelects: Array<[number, boolean]>;
    blocks: number;
    parenDepth: number;
  }> = [];

  const isOnBrokenLine = (tok: Token): boolean =>
    brokenQidentLines.has(findLineNumber(lineStarts, tok.start));

  const pushExprErr = (ruleId: 'HANA-SYN-021' | 'HANA-SYN-024' | 'HANA-SYN-025', tok: Token, message: string, fixes: CodeFixSuggestion[] = []): void => {
    if (isOnBrokenLine(tok)) return;
    const absStart = baseOffset + tok.start;
    if (diagnostics.some((d) => (d.ruleId === 'HANA-SYN-024' || d.ruleId === 'HANA-SYN-025') && Math.abs(d.start - absStart) <= 1)) {
      return;
    }
    diagnostics.push({
      ruleId,
      category: 'syntax',
      severity: 'error',
      message,
      start: absStart,
      end: baseOffset + tok.end,
      fixes,
    });
  };

  const makeExprState = (kind: ExprClauseKind, depth: number, awaitingSetEquals = false): ExprClauseState => ({
    kind,
    depth,
    state: 'start',
    pendingOpTok: null,
    unaryOpTok: null,
    lastOperandTok: null,
    isWildcardPossible: false,
    inBetween: false,
    isPredicateSuffix: false,
    afterIntervalLiteral: false,
    caseDepth: 0,
    awaitingSetEquals,
    selectItemParts: 0,
    sawAsInSelect: false,
    sawSelectComparison: false,
  });

  /**
   * `a = = 1`: the repeated operator is removed (preferred). `a * / b`: either operator may be the wrong one, so
   * both removals are offered, neither preferred.
   */
  const consecutiveOperatorFixes = (first: Token, second: Token): CodeFixSuggestion[] => {
    if (first.text === second.text) {
      return [makeRemoveFix(`Remove duplicate '${second.text}'`, baseOffset + first.end, baseOffset + second.end)];
    }
    return [
      { ...makeRemoveFix(`Remove '${first.text}'`, baseOffset + first.start, baseOffset + second.start), isPreferred: false },
      { ...makeRemoveFix(`Remove '${second.text}'`, baseOffset + first.end, baseOffset + second.end), isPreferred: false },
    ];
  };

  const checkDanglingBeforeBoundary = (ctx: ExprClauseState, boundaryText: string): void => {
    const dangling = ctx.pendingOpTok ?? ctx.unaryOpTok;
    if (dangling) {
      pushExprErr('HANA-SYN-024', dangling, `Dangling operator '${dangling.text}' before '${boundaryText}'.`);
      ctx.pendingOpTok = null;
      ctx.unaryOpTok = null;
    }
  };

  const popExprsAtDepth = (targetDepth: number, boundaryText: string): void => {
    while (exprStack.length > 0 && exprStack[exprStack.length - 1].depth === targetDepth) {
      const top = exprStack.pop()!;
      checkDanglingBeforeBoundary(top, boundaryText);
    }
  };

  const pushExprAtDepth = (kind: ExprClauseKind, depth: number, awaitingSetEquals = false): ExprClauseState => {
    if (kind !== 'case_when' && kind !== 'paren_expr') {
      popExprsAtDepth(depth, kind.toUpperCase());
    }
    const next = makeExprState(kind, depth, awaitingSetEquals);
    exprStack.push(next);
    return next;
  };

  /** Variables of the section (`HANA-SYN-025` item 2a), collected on first use. */
  let sectionVariables: ReadonlySet<string> | null = null;
  /** First token of the current top-level statement (`HANA-SYN-025` item 6b). */
  let topStmtStart = 0;
  /** `at`: first word of the current top-level statement (0), or one that follows it. */
  const topStmtWord = (at: number): string => {
    const t = codeTokens[topStmtStart + at];
    return t?.type === 'word' ? t.text.toUpperCase() : '';
  };
  /** Ends the expression contexts of the statement before a `;` or a statement start. */
  const endStatement = (boundary: string): void => {
    while (exprStack.length > 0) {
      const popped = exprStack.pop()!;
      checkDanglingBeforeBoundary(popped, boundary);
    }
    parenFrames.length = 0;
    openJoinsAtDepth.clear();
    caseJoinDepths.length = 0;
    stmtAllowsSubSelectAtDepth.clear();
    parenDepth = 0;
    bracketDepth = 0;
  };
  for (let i = 0; i < codeTokens.length; i++) {
    if (skipTokensCount > 0) {
      skipTokensCount--;
      continue;
    }

    const tok = codeTokens[i];
    const up = tok.type === 'word' ? tok.text.toUpperCase() : '';
    const prev = i > 0 ? codeTokens[i - 1] : null;
    const prevUp = prev?.type === 'word' ? prev.text.toUpperCase() : prev?.text ?? '';
    const next = i + 1 < codeTokens.length ? codeTokens[i + 1] : null;
    const nextUp = next?.type === 'word' ? next.text.toUpperCase() : next?.text ?? '';

    if (blocks.byBegin.has(i)) {
      queries.push({
        exprs: exprStack.splice(0),
        parens: parenFrames.splice(0),
        joins: [...openJoinsAtDepth],
        caseJoins: [...caseJoinDepths],
        subSelects: [...stmtAllowsSubSelectAtDepth],
        blocks: blockStack.length,
        parenDepth,
      });
      endStatement('BEGIN');
    }
    if (tok.text === ';') {
      endStatement(';');
      const topBlk = blockStack[blockStack.length - 1];
      if (topBlk) topBlk.hasStmtToken = true;
      else topStmtStart = i + 1;
      continue;
    }

    // A top-level statement that starts without the `;` before it (`HANA-SYN-025` item 6b, reported by the statement
    // walker): the expressions of the statement before end here, so they do not read it as an operand.
    if (
      topLevelStatements &&
      parenDepth === 0 &&
      bracketDepth === 0 &&
      blockStack.length === 0 &&
      exprStack[exprStack.length - 1]?.kind !== 'case_when' &&
      startsTopLevelStatement(codeTokens, i, topStmtStart)
    ) {
      endStatement(tok.text);
      topStmtStart = i;
    }

    if (tok.text === '[') {
      if (unclosedStarts.has(tok.start)) continue;
      bracketDepth++;
      continue;
    }
    if (tok.text === ']') {
      if (unmatchedCloseStarts.has(tok.start)) continue;
      bracketDepth = Math.max(0, bracketDepth - 1);
      if (bracketDepth === 0) {
        const active = exprStack[exprStack.length - 1];
        if (active && active.depth === parenDepth) {
          active.state = 'expectOp';
          active.lastOperandTok = tok;
          active.pendingOpTok = null;
          active.unaryOpTok = null;
        }
      }
      continue;
    }
    if (bracketDepth > 0) continue;

    // `CASE JOIN`: its branches are parts of the join, not values of a `CASE` expression. The conditions after `WHEN` and
    // `ON` are read as such; the columns and tables between them hold no expression.
    if (isCaseJoinAt(codeTokens, i)) {
      popExprsAtDepth(parenDepth, 'CASE');
      caseJoinDepths.push(parenDepth);
      if (nextUp === 'JOIN') skipTokensCount = 1;
      continue;
    }
    while (caseJoinDepths.length > 0 && caseJoinDepths[caseJoinDepths.length - 1] > parenDepth) caseJoinDepths.pop();
    const innermostExpr = exprStack[exprStack.length - 1];
    if (caseJoinDepths[caseJoinDepths.length - 1] === parenDepth && !(innermostExpr?.kind === 'case_when' && innermostExpr.depth === parenDepth)) {
      if (up === 'WHEN' || up === 'ON') {
        popExprsAtDepth(parenDepth, up);
        pushExprAtDepth('on', parenDepth);
        continue;
      }
      if (up === 'THEN' || up === 'RETURN' || up === 'ELSE' || up === 'END') {
        popExprsAtDepth(parenDepth, up);
        if (up === 'END') caseJoinDepths.pop();
        continue;
      }
    }

    // Missing `;` between statements inside BEGIN ... END (HANA-SYN-025)
    if (
      parenDepth === 0 &&
      prev &&
      blockStack.length > 0 &&
      i !== blockBodyStart
    ) {
      const topBlk = blockStack[blockStack.length - 1];
      const topExpr = exprStack[exprStack.length - 1];
      const insideCaseExpr = topExpr && topExpr.kind === 'case_when';
      if (
        !topBlk.isLibraryRoot &&
        topBlk.kind !== 'CASE' &&
        !insideCaseExpr &&
        startsLineAfterOpenStatement(codeTokens, i)
      ) {
        const isAssignmentStart =
          ((tok.type === 'word' || tok.type === 'var') && codeTokens[i + 1]?.text === ':=' && !isDeclaredType(codeTokens, i)) ||
          assignsSectionVariable(codeTokens, i, (sectionVariables ??= collectSectionVariables(codeTokens))) ||
          assignsAfterCompleteStatement(codeTokens, i);
        // `... UNION ALL` + newline + `SELECT`: the next block of the query
        const afterSetQuantifier = (prevUp === 'ALL' || prevUp === 'DISTINCT') && SET_OPERATORS.has(codeTokens[i - 2]?.text.toUpperCase() ?? '');
        const isBlockStmtStart =
          UNAMBIGUOUS_STMT_START_WORDS.has(up) ||
          (up === 'INSERT' && !['AFTER', 'BEFORE', 'INSTEAD'].includes(prevUp)) ||
          (up === 'UPDATE' && !['FOR', 'ON', 'AFTER', 'BEFORE'].includes(prevUp)) ||
          (up === 'DELETE' && !['ON', 'AFTER', 'BEFORE'].includes(prevUp)) ||
          opensCompoundAfterMissingSemicolon(codeTokens, i) ||
          leavesLoopAfterMissingSemicolon(codeTokens, i) ||
          // the `MAP_REDUCE(...)` statement: no clause goes on with it on a new line
          isMapReduceCall(codeTokens, i) ||
          isLibraryCallStatement(codeTokens, i) ||
          // `... WHERE a = 1` + newline + `DROP TABLE t`: no expression goes on with a DDL verb
          (DDL_KEYWORDS.has(up) && exprStack.some((e) => e.depth === 0)) ||
          // `DECLARE lt TABLE (...) DEFAULT` + newline + `SELECT`: the value of the variable
          ((up === 'SELECT' || withStart(codeTokens, i) === 'query') && !stmtAllowsSubSelectAtDepth.get(0) && !afterSetQuantifier && prevUp !== 'DEFAULT') ||
          withStart(codeTokens, i) === 'statement';
        const isBlockEndWithoutSemi = up === 'END' && topBlk.hasStmtToken;
        // A pragma `@name[(...)]` prefixes the next statement: no statement goes on with it.
        const nextTok = codeTokens[i + 1];
        const isPragmaStart = tok.type === 'other' && tok.text === '@' && nextTok?.type === 'word' && !nextTok.wsBefore;

        if ((isAssignmentStart || isBlockStmtStart || isBlockEndWithoutSemi || isPragmaStart) && !isOnBrokenLine(tok)) {
          popExprsAtDepth(0, tok.text);
          const insertPos = baseOffset + prev.end;
          pushExprErr(
            'HANA-SYN-025',
            tok,
            `Missing ';' at end of preceding statement before '${isPragmaStart ? `@${nextTok.text}` : tok.text}'.`,
            [makeInsertSemiFix(insertPos)]
          );
          stmtAllowsSubSelectAtDepth.set(0, false);
        }
      }
    }

    const query = blocks.byEnd.has(i) ? queries.pop() : undefined;
    if (query) {
      // The query goes on where the block interrupted it
      endStatement('END');
      exprStack.push(...query.exprs);
      parenFrames.push(...query.parens);
      for (const [depth, joins] of query.joins) openJoinsAtDepth.set(depth, joins);
      caseJoinDepths.push(...query.caseJoins);
      for (const [depth, allowed] of query.subSelects) stmtAllowsSubSelectAtDepth.set(depth, allowed);
      blockStack.length = query.blocks;
      if (blockStack.length === 0) topStmtStart = i + 1;
      parenDepth = query.parenDepth;
      continue;
    }

    // Pop `CASE ... END` expressions at any parenDepth (e.g. `(CASE WHEN a = 1 THEN 1 ELSE 0 END)`); the `END` of
    // `GENERATED ALWAYS AS ROW END` closes nothing.
    if (tok.type === 'word' && up === 'END' && !isGeneratedRowEnd(codeTokens, i)) {
      const topCaseExpr = exprStack[exprStack.length - 1];
      if (topCaseExpr && topCaseExpr.kind === 'case_when' && topCaseExpr.depth === parenDepth && !END_COMPOUND_SUFFIXES.has(endKindWord(codeTokens, i))) {
        checkDanglingBeforeBoundary(exprStack.pop()!, 'END');
        const outer = exprStack[exprStack.length - 1];
        if (outer && outer.depth === parenDepth) {
          outer.state = 'expectOp';
          outer.lastOperandTok = tok;
          outer.pendingOpTok = null;
          outer.unaryOpTok = null;
        }
        continue;
      }
    }

    // Track compound SQLScript blocks inside body (matching checkSqlScriptBlocks rules)
    if (parenDepth === 0 && tok.type === 'word') {
      // `THEN SEQUENTIAL EXECUTION`: part of the header of a branch or loop body, as in the walker
      if (blockStack.length > 0 && ['THEN', 'ELSE', 'DO', 'LOOP'].includes(up) && isBodyModifier(codeTokens, i + 1)) {
        skipTokensCount = 2;
        blockBodyStart = i + 3;
      }
      if (up === 'BEGIN') {
        const isLibRoot =
          blockStack.length === 0 &&
          hasPreviousWordBeforeSemi(codeTokens, i, 'LIBRARY');
        blockStack.push({ kind: 'BEGIN', isLibraryRoot: isLibRoot, hasStmtToken: false });
        popExprsAtDepth(0, 'BEGIN');
        stmtAllowsSubSelectAtDepth.set(0, false);
        // `BEGIN AUTONOMOUS TRANSACTION` / `SEQUENTIAL EXECUTION` / `PARALLEL EXECUTION`: block header, as in the walker
        if (BLOCK_MODIFIERS.some(([a, b]) => nextUp === a && codeTokens[i + 2]?.type === 'word' && codeTokens[i + 2].text.toUpperCase() === b)) {
          skipTokensCount = 2;
          blockBodyStart = i + 3;
        }
        continue;
      }
      if (up === 'END' && !isGeneratedRowEnd(codeTokens, i)) {
        popExprsAtDepth(0, 'END');
        stmtAllowsSubSelectAtDepth.set(0, false);
        if (blockStack.length > 0) {
          const kindWord = endKindWord(codeTokens, i);
          if (kindWord) {
            const want = kindWord as BlockKind;
            if (blockStack[blockStack.length - 1].kind === want) {
              blockStack.pop();
            }
            skipTokensCount = 1;
          } else {
            const top = blockStack[blockStack.length - 1];
            if (top.kind === 'BEGIN' || top.kind === 'CASE') {
              blockStack.pop();
              // The `END` of a top-level routine or `DO` body: the next top-level statement starts after it
              if (blockStack.length === 0) topStmtStart = i + 1;
            }
          }
        }
        continue;
      }
      // A compound statement after a statement that lost its `;` (`HANA-SYN-025` item 2a), as the action of a
      // handler header, or after a pragma prefix or a block modifier, still opens its block.
      const prevIsStmtBoundary =
        !prev ||
        COMPOUND_BOUNDARY_PREV.has(prevUp) ||
        startsHandlerAction(codeTokens, i) ||
        endsBlockModifier(codeTokens, i - 1) ||
        (parenDepth === 0 && endsPragma(codeTokens, i - 1)) ||
        (blockStack.length > 0 && blockStack[blockStack.length - 1].kind !== 'CASE' && opensCompoundAfterMissingSemicolon(codeTokens, i));
      if (prevIsStmtBoundary) {
        const noKeyword = opensCompoundWithoutKeyword(codeTokens, i);
        if (up === 'IF' && (noKeyword || hasKeywordBeforeBoundary(codeTokens, i + 1, 'THEN'))) {
          blockStack.push({ kind: 'IF', isLibraryRoot: false, hasStmtToken: false });
          pushExprAtDepth('if_cond', 0);
          continue;
        }
        if (up === 'FOR' && prevUp !== 'HANDLER' && (noKeyword || hasKeywordBeforeBoundary(codeTokens, i + 1, 'DO'))) {
          blockStack.push({ kind: 'FOR', isLibraryRoot: false, hasStmtToken: false });
          stmtAllowsSubSelectAtDepth.set(0, true);
          continue;
        }
        if (up === 'WHILE' && (noKeyword || hasKeywordBeforeBoundary(codeTokens, i + 1, 'DO'))) {
          blockStack.push({ kind: 'WHILE', isLibraryRoot: false, hasStmtToken: false });
          pushExprAtDepth('while_cond', 0);
          continue;
        }
        if (up === 'LOOP') {
          blockStack.push({ kind: 'LOOP', isLibraryRoot: false, hasStmtToken: false });
          continue;
        }
      }
      if (up === 'CASE' && prevUp !== 'END' && exprStack.length === 0 && !isIdentityCaseAt(codeTokens, i)) {
        blockStack.push({ kind: 'CASE', isLibraryRoot: false, hasStmtToken: false });
        continue;
      }
      if (up === 'ELSEIF' && blockStack.some((b) => b.kind === 'IF')) {
        pushExprAtDepth('if_cond', 0);
        continue;
      }
      const topBlk = blockStack[blockStack.length - 1];
      if (topBlk && up !== 'IF' && up !== 'FOR' && up !== 'WHILE' && up !== 'LOOP') {
        topBlk.hasStmtToken = true;
      }
    }

    // Track whether current statement allows `SELECT` subclause without `;`
    // A method name (`:lt.INSERT(...)`) is no statement word
    if (parenDepth === 0 && SUBSELECT_CONTEXT_WORDS.has(up) && prev?.text !== '.' && (up !== 'WITH' || withStart(codeTokens, i) !== null)) {
      stmtAllowsSubSelectAtDepth.set(0, true);
    }

    if (tok.text === '(') {
      if (parenDepth > 0 && unclosedStarts.has(tok.start)) continue;

      const activeExpr = exprStack[exprStack.length - 1];
      const topFrame = parenFrames[parenFrames.length - 1];
      const declKind = isTypeListOpener(codeTokens, i);

      let frameKind: ExprParenFrame['kind'] = 'skip';
      if (declKind) {
        frameKind = declKind;
      } else if (topFrame && (topFrame.kind === 'params' || topFrame.kind === 'columns')) {
        frameKind = 'skip';
      } else if (prevUp && (SPECIAL_CALL_NAMES.has(prevUp) || PARSER_OWNED_PARENS.has(prevUp) || hasSeriesTableArg(codeTokens, i) || isClauseSyntaxList(codeTokens, i))) {
        frameKind = 'skip';
      } else if (nextUp === 'SELECT' || nextUp === 'WITH') {
        frameKind = 'skip';
      } else if (isUnqualifiedColumnParenExpr(codeTokens, i) && activeExpr && activeExpr.depth === parenDepth) {
        pushExprErr('HANA-SYN-024', tok, `Missing operator between ${prev!.text} and '('.`);
        activeExpr.pendingOpTok = null;
        activeExpr.unaryOpTok = null;
        activeExpr.state = 'expectOp';
        frameKind = 'paren_expr';
      } else if (activeExpr && activeExpr.depth === parenDepth && (activeExpr.state === 'start' || activeExpr.state === 'expectOperand')) {
        activeExpr.pendingOpTok = null;
        activeExpr.unaryOpTok = null;
        frameKind = 'paren_expr';
      } else if (activeExpr && activeExpr.depth === parenDepth && activeExpr.state === 'expectOp') {
        // After value literal / `:var` / `)` / `]` without binary op or call identifier
        if (prev && (prev.type === 'number' || prev.type === 'string' || prev.type === 'var' || prev.type === 'sysvar' || prev.type === 'param' || prev.text === ')' || prev.text === ']')) {
          pushExprErr('HANA-SYN-024', tok, `Missing operator between '${prev.text}' and '('.`);
          frameKind = 'paren_expr';
        } else {
          frameKind = 'call';
        }
      } else if (topFrame && topFrame.kind === 'call' && (topFrame.callPendingOpTok || prev?.text === '(' || prev?.text === ',')) {
        topFrame.callPendingOpTok = null;
        topFrame.callUnaryOpTok = null;
        frameKind = 'paren_expr';
      } else if (prev && (prev.type === 'word' || prev.type === 'qident')) {
        frameKind = 'call';
      }

      parenDepth++;
      parenFrames.push({
        kind: frameKind,
        depth: parenDepth,
        parserOwned:
          frameKind === 'skip' &&
          prev?.type === 'word' &&
          (HIERARCHY_CLAUSE_FUNCTIONS.has(prevUp) || PARSER_OWNED_PARENS.has(prevUp) || hasSeriesTableArg(codeTokens, i) || isClauseSyntaxList(codeTokens, i)),
        callPendingOpTok: null,
        callUnaryOpTok: null,
      });

      if (frameKind === 'paren_expr') {
        exprStack.push(makeExprState('paren_expr', parenDepth));
      }
      continue;
    }

    if (tok.text === ')') {
      if (unmatchedCloseStarts.has(tok.start)) continue;

      const poppedFrame =
        parenFrames.length > 0 && parenFrames[parenFrames.length - 1].depth === parenDepth
          ? parenFrames.pop()
          : undefined;
      if (poppedFrame && poppedFrame.kind === 'call') {
        const callDangling = poppedFrame.callPendingOpTok ?? poppedFrame.callUnaryOpTok;
        if (callDangling && !(codeTokens[i - 2]?.text === '(' && callDangling.text === '+')) {
          pushExprErr('HANA-SYN-024', callDangling, `Dangling operator '${callDangling.text}' before ')'.`);
        }
      }

      while (exprStack.length > 0 && exprStack[exprStack.length - 1].depth >= parenDepth) {
        const poppedExpr = exprStack.pop()!;
        checkDanglingBeforeBoundary(poppedExpr, ')');
      }

      parenDepth = Math.max(0, parenDepth - 1);

      const outerExpr = exprStack[exprStack.length - 1];
      if (outerExpr && outerExpr.depth === parenDepth) {
        outerExpr.state = 'expectOp';
        outerExpr.lastOperandTok = tok;
        outerExpr.pendingOpTok = null;
        outerExpr.unaryOpTok = null;
      }
      const outerFrame = parenFrames[parenFrames.length - 1];
      if (outerFrame && outerFrame.depth === parenDepth && outerFrame.kind === 'call') {
        outerFrame.callPendingOpTok = null;
        outerFrame.callUnaryOpTok = null;
      }
      continue;
    }

    // Track `CALL` frame operators for dangling / consecutive checks inside `fn(...)`
    const curFrame = parenFrames[parenFrames.length - 1];
    const inDeclOrSkipFrame =
      curFrame &&
      curFrame.depth === parenDepth &&
      (curFrame.kind === 'params' || curFrame.kind === 'columns' || curFrame.kind === 'skip');
    if (inDeclOrSkipFrame && (curFrame.kind !== 'skip' || curFrame.parserOwned)) {
      continue;
    }

    // Track clause entry & incomplete clauses (HANA-SYN-025)
    if (tok.type === 'word') {
      if (up === 'SELECT' && !isPrivilegeSelect(codeTokens, i) && !filterSelects.has(tok)) {
        if (nextUp === 'FROM' || nextUp === 'INTO' || nextUp === ';' || nextUp === 'END' || nextUp === ')') {
          pushExprErr('HANA-SYN-025', tok, `Incomplete 'SELECT' clause: missing projection expression before '${next?.text ?? 'EOF'}'.`);
        }
        pushExprAtDepth('select', parenDepth);
        continue;
      }
      if (up === 'FROM') {
        const topE = exprStack[exprStack.length - 1];
        const closingSelect = topE && topE.depth === parenDepth && topE.kind === 'select' && topE.caseDepth === 0;
        if (closingSelect) {
          checkDanglingBeforeBoundary(topE, 'FROM');
          exprStack.pop();
          if (INCOMPLETE_FROM_FOLLOW.has(nextUp) || nextUp === ';' || nextUp === ')') {
            pushExprErr('HANA-SYN-025', tok, `Incomplete 'FROM' clause: missing table reference before '${next?.text ?? 'EOF'}'.`);
          }
          continue;
        }
      }
      if (up === 'JOIN' || up === 'MERGE') {
        openJoinsAtDepth.set(parenDepth, (openJoinsAtDepth.get(parenDepth) ?? 0) + 1);
      }
      if (up === 'WHERE') {
        popExprsAtDepth(parenDepth, 'WHERE');
        openJoinsAtDepth.set(parenDepth, 0);
        // Positioned `UPDATE | DELETE ... WHERE CURRENT OF <cursor>` (updatable cursor): not a condition.
        // `WHERE CURRENT <cursor>;` (missing `OF`) is left to the consuming parser, which offers `Insert 'OF'`.
        const afterCurrent = codeTokens[i + 2];
        const isNamePart = (t: Token | undefined): boolean => t?.type === 'word' || t?.type === 'qident';
        if (nextUp === 'CURRENT' && isNamePart(afterCurrent)) {
          if (afterCurrent.type === 'word' && afterCurrent.text.toUpperCase() === 'OF' && isNamePart(codeTokens[i + 3])) {
            skipTokensCount = 3;
            continue;
          }
          const after = codeTokens[i + 3];
          if (!after || after.text === ';' || (after.type === 'word' && after.text.toUpperCase() === 'END')) {
            skipTokensCount = 2;
            continue;
          }
        }
        if (INCOMPLETE_WHERE_FOLLOW.has(nextUp) || nextUp === ';' || nextUp === ')' || (nextUp === 'AS' && topStmtWord(0) === 'EXPORT')) {
          pushExprErr('HANA-SYN-025', tok, `Incomplete 'WHERE' clause: missing condition predicate before '${next?.text ?? 'EOF'}'.`);
        }
        pushExprAtDepth('where', parenDepth);
        continue;
      }
      if (up === 'HAVING') {
        popExprsAtDepth(parenDepth, 'HAVING');
        // `DROP STATISTICS ON t HAVING TYPE HISTOGRAM`: properties of the statistics, not a condition
        if (topStmtWord(1) === 'STATISTICS') continue;
        if (INCOMPLETE_HAVING_FOLLOW.has(nextUp) || nextUp === ';' || nextUp === ')' || (nextUp === 'AS' && topStmtWord(0) === 'EXPORT')) {
          pushExprErr('HANA-SYN-025', tok, `Incomplete 'HAVING' clause: missing condition predicate before '${next?.text ?? 'EOF'}'.`);
        }
        pushExprAtDepth('having', parenDepth);
        continue;
      }
      if (up === 'ON' && (openJoinsAtDepth.get(parenDepth) ?? 0) > 0) {
        openJoinsAtDepth.set(parenDepth, (openJoinsAtDepth.get(parenDepth) ?? 0) - 1);
        pushExprAtDepth('on', parenDepth);
        continue;
      }
      if (up === 'RETURN' && !['SELECT', 'WITH', ';', 'END', 'TABLE'].includes(nextUp)) {
        const curExpr = exprStack[exprStack.length - 1];
        if (!curExpr || curExpr.depth < parenDepth) {
          pushExprAtDepth('return', parenDepth);
          continue;
        }
      }
      // `RECOVER DATABASE UNTIL TIMESTAMP '...' | UNTIL LOG POSITION <n>` names a point in time, not a condition
      if (up === 'UNTIL' && topStmtWord(0) !== 'RECOVER') {
        pushExprAtDepth('until_cond', parenDepth);
        continue;
      }
    }

    if (tok.text === ':=' && !['SELECT', 'WITH'].includes(nextUp)) {
      const topE = exprStack[exprStack.length - 1];
      if (!topE || topE.depth < parenDepth) {
        pushExprAtDepth('set_rhs', parenDepth);
        continue;
      }
    }
    if (up === 'SET' && isAssignmentSet(codeTokens, i)) {
      // Wait for `=` inside `SET col = <expr>`
      pushExprAtDepth('set_rhs', parenDepth, true);
      continue;
    }

    // Active `'call'` paren frame checks when no deeper ExprClauseState is active
    const activeExpr = exprStack[exprStack.length - 1];
    if ((!activeExpr || activeExpr.depth < parenDepth) && curFrame && curFrame.depth === parenDepth && curFrame.kind === 'call') {
      if (tok.text === ',') {
        const dangling = curFrame.callPendingOpTok ?? curFrame.callUnaryOpTok;
        if (dangling) {
          pushExprErr('HANA-SYN-024', dangling, `Dangling operator '${dangling.text}' before ','.`);
        }
        curFrame.callPendingOpTok = null;
        curFrame.callUnaryOpTok = null;
        continue;
      }
      if (tok.type === 'op') {
        if (tok.text === '*' && (prev?.text === '(' || prev?.text === ',' || prev?.text === '.')) {
          curFrame.callPendingOpTok = null;
          continue;
        }
        if (tok.text === '+' || tok.text === '-') {
          if (prev?.text === '(' || prev?.text === ',' || prev?.type === 'op') {
            curFrame.callUnaryOpTok = tok;
          } else {
            curFrame.callPendingOpTok = tok;
          }
          continue;
        }
        if (EXPR_BINARY_ONLY_OPS.has(tok.text)) {
          if (curFrame.callPendingOpTok) {
            pushExprErr('HANA-SYN-024', tok, `Unexpected operator '${tok.text}' after '${curFrame.callPendingOpTok.text}'.`, consecutiveOperatorFixes(curFrame.callPendingOpTok, tok));
          } else {
            curFrame.callPendingOpTok = tok;
          }
          curFrame.callUnaryOpTok = null;
          continue;
        }
      } else {
        curFrame.callPendingOpTok = null;
        curFrame.callUnaryOpTok = null;
      }
      continue;
    }

    if (!activeExpr || activeExpr.depth !== parenDepth) {
      continue;
    }

    // Inside `UPDATE ... SET col = expr`: skip LHS column before `=`
    if (activeExpr.awaitingSetEquals) {
      if (tok.text === '=' || tok.text === ':=') {
        activeExpr.awaitingSetEquals = false;
        activeExpr.state = 'expectOperand';
        activeExpr.pendingOpTok = null;
      } else if (EXPR_CLAUSE_TERMINATORS.has(up) && up !== 'SET') {
        exprStack.pop();
      }
      continue;
    }

    // Nested CASE ... END inside an active expression
    if (up === 'CASE' && prevUp !== 'END') {
      activeExpr.pendingOpTok = null;
      activeExpr.unaryOpTok = null;
      pushExprAtDepth('case_when', parenDepth);
      continue;
    }

    if (activeExpr.kind === 'case_when') {
      if (up === 'WHEN' || up === 'THEN' || up === 'ELSE') {
        checkDanglingBeforeBoundary(activeExpr, tok.text);
        activeExpr.state = 'expectOperand';
        activeExpr.lastOperandTok = null;
        continue;
      }
    }

    // Check clause terminators
    const shouldTerminateExpr =
      (activeExpr.kind === 'select' && SELECT_STOP_CLAUSES.has(up) && !(up === 'GROUP' && prevUp === 'WITHIN')) ||
      ((activeExpr.kind === 'where' || activeExpr.kind === 'on' || activeExpr.kind === 'having') &&
        EXPR_CLAUSE_TERMINATORS.has(up) &&
        !(up === 'GROUP' && prevUp === 'WITHIN') &&
        // `LEFT(` / `RIGHT(` are string functions; only `LEFT [OUTER] JOIN` / `RIGHT [OUTER] JOIN` end the condition
        !((up === 'LEFT' || up === 'RIGHT') && next?.text === '(')) ||
      // `EXPORT t WHERE a > 1 AS CSV INTO ...`: the format follows the condition
      ((activeExpr.kind === 'where' || activeExpr.kind === 'having') && up === 'AS' && topStmtWord(0) === 'EXPORT') ||
      // `ON a.x = b.x MANY TO ONE JOIN c`: the cardinality of the next join
      (activeExpr.kind === 'on' && isJoinCardinalityAt(codeTokens, i)) ||
      (activeExpr.kind === 'if_cond' && up === 'THEN') ||
      (activeExpr.kind === 'while_cond' && up === 'DO') ||
      // `RETURN (SELECT ...) UNION (SELECT ...)`, `a IN ((SELECT ...) UNION (SELECT ...))`: the value is a query, no expression
      ((activeExpr.kind === 'return' || activeExpr.kind === 'set_rhs' || activeExpr.kind === 'paren_expr') && SET_OPERATORS.has(up) && closesQuery(codeTokens, i - 1)) ||
      (activeExpr.kind === 'set_rhs' &&
        // `WHEN`: next `MERGE` branch; `WITH`: `UPDATE ... SET <c> = <v> WITH HINT (...)`
        (up === 'WHERE' || up === 'FROM' || up === 'RETURNING' || up === 'END' || up === 'WHEN' || up === 'WITH'));

    if (shouldTerminateExpr) {
      checkDanglingBeforeBoundary(activeExpr, tok.text);
      exprStack.pop();
      // Special: `FROM` after `SELECT` may itself be incomplete (`SELECT 1 FROM WHERE`)
      if (up === 'FROM' && activeExpr.kind === 'select') {
        if (INCOMPLETE_FROM_FOLLOW.has(nextUp) || nextUp === ';' || nextUp === ')') {
          pushExprErr('HANA-SYN-025', tok, `Incomplete 'FROM' clause: missing table reference before '${next?.text ?? 'EOF'}'.`);
        }
      }
      continue;
    }

    // `WHILE a < 3 SEQUENTIAL EXECUTION`: the body of a header that lost its `DO` / `THEN` (`HANA-SYN-025` item 9)
    if ((activeExpr.kind === 'if_cond' || activeExpr.kind === 'while_cond') && isBodyModifier(codeTokens, i)) {
      exprStack.pop();
      skipTokensCount = 1;
      blockBodyStart = i + 2;
      continue;
    }

    // Comma handling inside expressions
    if (tok.text === ',') {
      checkDanglingBeforeBoundary(activeExpr, ',');
      // `FROM t JOIN u ON a = b, v AS w`: the `,` ends the join condition, and a table follows
      if (activeExpr.kind === 'on') {
        exprStack.pop();
        continue;
      }
      if (activeExpr.kind === 'set_rhs') {
        // Next assignment in `UPDATE T SET a = 1, b = 2`
        activeExpr.awaitingSetEquals = true;
        activeExpr.state = 'start';
        activeExpr.lastOperandTok = null;
      } else {
        activeExpr.state = 'start';
        activeExpr.lastOperandTok = null;
        activeExpr.selectItemParts = 0;
        activeExpr.sawAsInSelect = false;
        activeExpr.isWildcardPossible = false;
      }
      continue;
    }

    // Cursor attribute `c::ISCLOSED` and library member reference `lib:member`: both continue the name
    // glued to their left, so they are part of that operand rather than a second operand.
    if (activeExpr.state === 'expectOp' && !tok.wsBefore && (prev?.type === 'word' || prev?.type === 'qident')) {
      const member = tok.type === 'sysvar' ? tok.text.slice(2).toUpperCase() : tok.type === 'var' ? tok.text.slice(1).toUpperCase() : '';
      if (tok.type === 'sysvar' && CURSOR_ATTRIBUTES.has(member)) {
        activeExpr.lastOperandTok = tok;
        continue;
      }
      if (tok.type === 'var' && prev.type === 'word') {
        // `c:ISCLOSED` on a declared cursor is a cursor attribute written with one ':' instead of '::'
        if (CURSOR_ATTRIBUTES.has(member) && cursorNames.has(prev.text.toUpperCase())) {
          pushExprErr('HANA-SYN-024', tok, `Cursor attribute '${member}' of cursor '${prev.text}' is written with '::' ('${prev.text}::${tok.text.slice(1)}').`, [
            makeReplaceFix("Replace ':' with '::'", baseOffset + tok.start, baseOffset + tok.start + 1, '::'),
          ]);
        }
        activeExpr.lastOperandTok = tok;
        continue;
      }
    }

    // Handle member access `.` / `::`
    if (tok.text === '.' || tok.text === '::') {
      activeExpr.state = 'expectOperand';
      activeExpr.pendingOpTok = null;
      activeExpr.unaryOpTok = null;
      activeExpr.isWildcardPossible = tok.text === '.';
      continue;
    }

    // Handle `SELECT` list modifiers and aliases (`DISTINCT`, `ALL`, `TOP n`, `AS "ALIAS"`, implicit alias)
    if (activeExpr.kind === 'select') {
      if (activeExpr.state === 'start' && (up === 'DISTINCT' || up === 'ALL')) {
        continue;
      }
      if (activeExpr.state === 'start' && up === 'TOP' && next && (next.type === 'number' || next.type === 'var' || next.type === 'param')) {
        skipTokensCount = 1;
        continue;
      }
      if (up === 'AS') {
        checkDanglingBeforeBoundary(activeExpr, 'AS');
        activeExpr.sawAsInSelect = true;
        continue;
      }
      if (activeExpr.sawAsInSelect) {
        activeExpr.sawAsInSelect = false;
        activeExpr.state = 'expectOp';
        activeExpr.lastOperandTok = tok;
        continue;
      }
    }

    // Handle punctuation operators
    if (tok.type === 'op') {
      // Wildcard `*` after `.` or at start of SELECT (`SELECT *`, `SELECT t.*`)
      if (tok.text === '*' && (prev?.text === '.' || (activeExpr.kind === 'select' && (activeExpr.state === 'start' || activeExpr.isWildcardPossible)))) {
        activeExpr.state = 'expectOp';
        activeExpr.pendingOpTok = null;
        activeExpr.unaryOpTok = null;
        activeExpr.lastOperandTok = tok;
        activeExpr.isWildcardPossible = false;
        continue;
      }

      if (tok.text === '+' || tok.text === '-') {
        if (activeExpr.state === 'start' || activeExpr.state === 'expectOperand') {
          activeExpr.unaryOpTok = tok;
          activeExpr.state = 'expectOperand';
        } else {
          activeExpr.pendingOpTok = tok;
          activeExpr.unaryOpTok = null;
          activeExpr.state = 'expectOperand';
        }
        continue;
      }

      if (EXPR_BINARY_ONLY_OPS.has(tok.text)) {
        if (activeExpr.state === 'start') {
          pushExprErr('HANA-SYN-024', tok, `Unexpected leading operator '${tok.text}'.`);
          activeExpr.state = 'expectOperand';
        } else if (activeExpr.state === 'expectOperand') {
          const prevOp = activeExpr.pendingOpTok ?? activeExpr.unaryOpTok;
          if (prevOp) {
            pushExprErr('HANA-SYN-024', tok, `Unexpected operator '${tok.text}' after '${prevOp.text}'.`, consecutiveOperatorFixes(prevOp, tok));
          } else {
            pushExprErr('HANA-SYN-024', tok, `Unexpected operator '${tok.text}'.`);
          }
        } else {
          if (activeExpr.kind === 'where' || activeExpr.kind === 'on' || activeExpr.kind === 'having' || activeExpr.kind === 'if_cond') {
            activeExpr.sawSelectComparison = true;
          }
          activeExpr.pendingOpTok = tok;
          activeExpr.unaryOpTok = null;
          activeExpr.state = 'expectOperand';
        }
        continue;
      }
    }

    // Word / identifier / literal tokens inside expression
    if (tok.type === 'word') {
      // Typed literals: DATE '...', TIME '...', TIMESTAMP '...', SECONDDATE '...', INTERVAL '...' [UNIT]
      if (activeExpr.state !== 'expectOp') {
        if (TYPED_LITERAL_WORDS.has(up) && next?.type === 'string') {
          skipTokensCount = 1;
          activeExpr.state = 'expectOp';
          activeExpr.lastOperandTok = next;
          activeExpr.pendingOpTok = null;
          activeExpr.unaryOpTok = null;
          continue;
        }
        if (up === 'INTERVAL' && next?.type === 'string') {
          let adv = 1;
          if (codeTokens[i + 2]?.type === 'word' && INTERVAL_UNITS.has(codeTokens[i + 2].text.toUpperCase())) {
            adv = 2;
            if (codeTokens[i + 3]?.type === 'word' && codeTokens[i + 3].text.toUpperCase() === 'TO' && codeTokens[i + 4]?.type === 'word') {
              adv = 4;
            }
          }
          skipTokensCount = adv;
          activeExpr.state = 'expectOp';
          activeExpr.lastOperandTok = codeTokens[i + adv];
          activeExpr.pendingOpTok = null;
          activeExpr.unaryOpTok = null;
          activeExpr.afterIntervalLiteral = true;
          continue;
        }
        if (/^[NXB]$/i.test(tok.text) && next?.type === 'string' && !next.wsBefore) {
          skipTokensCount = 1;
          activeExpr.state = 'expectOp';
          activeExpr.lastOperandTok = next;
          activeExpr.pendingOpTok = null;
          activeExpr.unaryOpTok = null;
          continue;
        }
        if (EXPR_PREFIX_WORDS.has(up)) {
          activeExpr.pendingOpTok = null;
          activeExpr.state = 'expectOperand';
          continue;
        }
      }

      // Valid SQL infix keyword operators when in 'expectOp'
      if (activeExpr.state === 'expectOp') {
        if (EXPR_INFIX_DIRECT.has(up)) {
          if (up === 'AND' && activeExpr.inBetween) {
            activeExpr.inBetween = false;
          } else if (up === 'AND' || up === 'OR') {
            activeExpr.sawSelectComparison = false;
          } else {
            activeExpr.sawSelectComparison = true;
          }
          if (up === 'BETWEEN') activeExpr.inBetween = true;
          activeExpr.pendingOpTok = tok;
          activeExpr.unaryOpTok = null;
          activeExpr.state = 'expectOperand';
          continue;
        }
        if (up === 'IS') {
          activeExpr.isPredicateSuffix = true;
          activeExpr.sawSelectComparison = true;
          activeExpr.pendingOpTok = tok;
          activeExpr.unaryOpTok = null;
          activeExpr.state = 'expectOperand';
          continue;
        }
        if (up === 'NOT' && EXPR_INFIX_COMPOUND_AFTER_NOT.has(nextUp)) {
          // e.g. `x NOT IN (...)`, `x NOT BETWEEN 1 AND 5`, `x NOT LIKE '%a%'`
          continue;
        }
        if (
          (up === 'MEMBER' && nextUp === 'OF') ||
          (up === 'SUBMULTISET' && nextUp === 'OF') ||
          (up === 'SIMILAR' && nextUp === 'TO') ||
          (up === 'SOUNDS' && nextUp === 'LIKE')
        ) {
          skipTokensCount = 1;
          activeExpr.pendingOpTok = codeTokens[i + 1];
          activeExpr.unaryOpTok = null;
          activeExpr.state = 'expectOperand';
          continue;
        }
        if (up === 'AT' && nextUp === 'TIME' && codeTokens[i + 2]?.text.toUpperCase() === 'ZONE') {
          skipTokensCount = 2;
          activeExpr.pendingOpTok = codeTokens[i + 2];
          activeExpr.state = 'expectOperand';
          continue;
        }
        if (up === 'COLLATE' && next) {
          skipTokensCount = 1;
          activeExpr.state = 'expectOp';
          activeExpr.lastOperandTok = next;
          continue;
        }
        if (up === 'OVER' || up === 'FILTER') {
          continue;
        }
        if (up === 'WITHIN' && nextUp === 'GROUP') {
          skipTokensCount = 1;
          continue;
        }
        if (WINDOW_OR_ORDER_MODS.has(up)) {
          continue;
        }
      }

      if (activeExpr.isPredicateSuffix && (up === 'NULL' || up === 'TRUE' || up === 'FALSE' || up === 'UNKNOWN' || up === 'EMPTY')) {
        activeExpr.isPredicateSuffix = false;
        activeExpr.pendingOpTok = null;
        activeExpr.unaryOpTok = null;
        activeExpr.state = 'expectOp';
        activeExpr.lastOperandTok = tok;
        continue;
      }
      if (activeExpr.isPredicateSuffix && up === 'DISTINCT' && nextUp === 'FROM') {
        activeExpr.isPredicateSuffix = false;
        skipTokensCount = 1;
        activeExpr.state = 'expectOperand';
        continue;
      }
      if (activeExpr.afterIntervalLiteral && INTERVAL_UNITS.has(up)) {
        continue;
      }

      // If `AND` or `OR` arrives right while expecting RHS operand (`WHERE "PRICE" >= AND ...`), dangling operator!
      if ((activeExpr.state === 'expectOperand' || activeExpr.state === 'start') && (up === 'AND' || up === 'OR')) {
        checkDanglingBeforeBoundary(activeExpr, tok.text);
        activeExpr.state = 'expectOperand';
        continue;
      }
    }

    // Operand token reached (`word`, `qident`, `number`, `string`, `var`, `sysvar`, `param`)
    activeExpr.isPredicateSuffix = false;
    activeExpr.afterIntervalLiteral = false;
    activeExpr.isWildcardPossible = false;

    if (activeExpr.state === 'start' || activeExpr.state === 'expectOperand') {
      activeExpr.state = 'expectOp';
      activeExpr.pendingOpTok = null;
      activeExpr.unaryOpTok = null;
      activeExpr.lastOperandTok = tok;
      if (activeExpr.kind === 'select') activeExpr.selectItemParts = 1;
      continue;
    }

    // activeExpr.state === 'expectOp' and a new operand arrived without an operator!
    if (activeExpr.kind === 'select') {
      // Top-level SELECT list items can have 1 implicit alias (`SELECT "PRICE" "ALIAS" FROM "T"`),
      // handled alongside `HANA-SYN-023`; keep implicit alias tolerance here.
      if (activeExpr.selectItemParts === 1 && (tok.type === 'word' || tok.type === 'qident') && nextUp !== '(') {
        activeExpr.selectItemParts = 2;
        activeExpr.lastOperandTok = tok;
      }
      continue;
    }

    // Inside `where`, `on`, `having`, `if_cond`, `while_cond`, `until_cond`, `set_rhs`, `return`, `case_when`, `paren_expr`:
    // Two adjacent operands with no operator is an unambiguous missing-operator syntax error (`HANA-SYN-024`)!
    const isCondition =
      activeExpr.kind === 'where' || activeExpr.kind === 'on' || activeExpr.kind === 'having' ||
      activeExpr.kind === 'if_cond' || activeExpr.kind === 'while_cond' || activeExpr.kind === 'until_cond';
    // A word that is itself a keyword (`OF`, `ON`, `AS`) is never read as a typo of `AND` / `OR`.
    const isKnownWord = tok.type === 'word' && (FMT_KEYWORDS.has(tok.text.toUpperCase()) || FMT_RESERVED.has(tok.text.toUpperCase()));
    const logical =
      isCondition && tok.type === 'word' && !isKnownWord && next && isValueOperandStart(next) ? suggestSlotKeyword(tok.text, ['AND', 'OR']) : null;
    if (logical) {
      pushExprErr('HANA-SYN-021', tok, `Unknown keyword '${tok.text}' in condition. Did you mean '${logical}'?`, [
        makeReplaceFix(`Replace '${tok.text}' with '${logical}'`, baseOffset + tok.start, baseOffset + tok.end, logical),
      ]);
      activeExpr.sawSelectComparison = false;
      activeExpr.pendingOpTok = tok;
      activeExpr.unaryOpTok = null;
      activeExpr.state = 'expectOperand';
      continue;
    }
    const prevText = activeExpr.lastOperandTok?.text ?? prev?.text ?? '';
    const msg =
      activeExpr.sawSelectComparison &&
      (activeExpr.kind === 'where' || activeExpr.kind === 'on' || activeExpr.kind === 'having' || activeExpr.kind === 'if_cond' || activeExpr.kind === 'while_cond')
        ? `Missing logical or comparison operator before '${tok.text}'.`
        : `Missing operator between '${prevText}' and '${tok.text}'.`;
    pushExprErr('HANA-SYN-024', tok, msg);
    activeExpr.sawSelectComparison = false;
    activeExpr.lastOperandTok = tok;
    activeExpr.pendingOpTok = null;
    activeExpr.unaryOpTok = null;
    activeExpr.state = 'expectOp';
  }

  while (exprStack.length > 0) {
    checkDanglingBeforeBoundary(exprStack.pop()!, 'EOF');
  }
}

/** Upper-case names of the cursors declared in a section: `DECLARE CURSOR <c>` and `DECLARE <c> CURSOR`. */
function declaredCursorNames(codeTokens: readonly Token[]): ReadonlySet<string> {
  const out = new Set<string>();
  const isWord = (t: Token | undefined, w: string): boolean => t?.type === 'word' && t.text.toUpperCase() === w;
  for (let k = 0; k + 2 < codeTokens.length; k++) {
    if (!isWord(codeTokens[k], 'DECLARE')) continue;
    const a = codeTokens[k + 1];
    const b = codeTokens[k + 2];
    if (isWord(a, 'CURSOR') && b.type === 'word') out.add(b.text.toUpperCase());
    else if (a.type === 'word' && isWord(b, 'CURSOR')) out.add(a.text.toUpperCase());
  }
  return out;
}

function hasPreviousWordBeforeSemi(codeTokens: readonly Token[], idx: number, targetWord: string): boolean {
  for (let k = idx - 1; k >= 0; k--) {
    const t = codeTokens[k];
    if (t.text === ';' || t.text === ')') return false;
    if (t.type === 'word' && t.text.toUpperCase() === targetWord) return true;
  }
  return false;
}

interface NonSqlToken {
  readonly kind: 'word' | 'string' | 'number' | 'punct' | 'expr';
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

/** Classic KV scanning (`hdb-classic-kv.md` §4.3). */
interface KvScanOptions {
  /** Keys whose `"..."` value is embedded SQL and may span lines (`query`, `reset_by`). */
  readonly sqlKeys: ReadonlySet<string>;
}

/** Classic KV keys whose string value is embedded SQL, per language (`hdb-classic-kv.md` §4.1). */
const KV_EMBEDDED_SQL_KEYS: Readonly<Record<string, string>> = { hdbview: 'query', hdbsequence: 'reset_by' };

/** The key of a `<key> = <value>` assignment whose value starts after `tokens`' last `=`, or `''`. */
function kvKeyBeforeValue(tokens: readonly NonSqlToken[]): string {
  const n = tokens.length;
  if (n < 2 || tokens[n - 1].text !== '=' || tokens[n - 2].kind !== 'word') return '';
  return tokens[n - 2].text;
}

/**
 * Lexical + delimiter scanner for non-SQL HANA artifacts using backslash string escapes:
 * CDS (`.hdbdd`, `.hdbcds`), Classic KV, `.xsodata`, and Classic `.hdbrole`.
 */
function scanNonSqlArtifacts(
  text: string,
  options: {
    readonly allowCdsExpr?: boolean;
    readonly singleLineDoubleQuote?: boolean;
    /** Classic `.hdbrole` catalog names: `""` is an escaped quote inside `"..."` and a backslash is an ordinary character. */
    readonly doubledQuoteEscape?: boolean;
    readonly kv?: KvScanOptions;
  }
): { tokens: NonSqlToken[]; diagnostics: AnalyzerDiagnostic[] } {
  const diagnostics: AnalyzerDiagnostic[] = [];
  const tokens: NonSqlToken[] = [];
  const delimInputs: DelimTokenInput[] = [];
  const openStack: string[] = [];
  const n = text.length;
  let i = 0;
  // Start of an unterminated string that runs to the end of the file on its own line: the closers it swallowed
  // are gone, so unclosed brackets opened before it are not reported again.
  let swallowedAt = -1;

  while (i < n) {
    const ch = text[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v' || ch === '\ufeff') {
      i++;
      continue;
    }

    // Line comment `//` or `--`
    if ((ch === '/' && text[i + 1] === '/') || (ch === '-' && text[i + 1] === '-')) {
      i += 2;
      while (i < n && text[i] !== '\n') i++;
      continue;
    }

    // Block comment `/* ... */`
    if (ch === '/' && text[i + 1] === '*') {
      const start = i;
      i += 2;
      let closed = false;
      while (i + 1 < n) {
        if (text[i] === '*' && text[i + 1] === '/') {
          i += 2;
          closed = true;
          break;
        }
        i++;
      }
      if (!closed) {
        i = n;
        diagnostics.push({
          ruleId: 'HANA-SYN-002',
          category: 'syntax',
          severity: 'error',
          message: "Unterminated block comment '/*'.",
          start,
          end: Math.min(n, start + 2),
          fixes: [],
        });
      }
      continue;
    }

    // Backslash-escaped string literals (`"..."` and `'...'`)
    if (ch === '"' || ch === "'") {
      const quote = ch;
      const start = i;
      const key = options.kv ? kvKeyBeforeValue(tokens) : '';
      i++;
      let closed = false;
      const doubled = options.doubledQuoteEscape === true && quote === '"';
      while (i < n) {
        if (options.singleLineDoubleQuote && quote === '"' && (text[i] === '\n' || text[i] === '\r')) {
          break;
        }
        if (doubled && text[i] === '"' && text[i + 1] === '"') {
          i += 2;
          continue;
        }
        if (text[i] === '\\' && !doubled) {
          i += 2;
          continue;
        }
        if (text[i] === quote) {
          i++;
          closed = true;
          break;
        }
        i++;
      }
      const lineEnd = text.slice(start, i).search(/[\r\n]/);
      // A string that reaches the end of the file unclosed is cut at the end of its first line, so the braces and
      // keys after it are still scanned (no cascading `HANA-SYN-003` on the enclosing `{`).
      let cutAtLine = !closed && lineEnd >= 0;
      // Classic KV: only embedded SQL may span lines. Another value that runs into a following `<key> =` line has
      // lost its closing quote (`schema = "S;` + newline + `query = "..."`).
      let kvRunaway = false;
      if (closed && options.kv && lineEnd >= 0 && quote === '"' && !options.kv.sqlKeys.has(key)) {
        kvRunaway = /[\r\n][ \t]*[A-Za-z_][\w.]*[ \t]*=/.test(text.slice(start + lineEnd, i));
        cutAtLine = kvRunaway;
      }
      if (cutAtLine) i = start + lineEnd;
      else if (!closed && swallowedAt < 0) swallowedAt = start;
      if (!closed || kvRunaway) {
        const spanEnd = lineEnd >= 0 ? start + Math.max(2, lineEnd) : Math.min(n, Math.max(i, start + 2));
        diagnostics.push({
          ruleId: 'HANA-SYN-001',
          category: 'syntax',
          severity: 'error',
          message: kvRunaway
            ? `Unterminated string: the value of '${key}' runs into the next line.`
            : quote === '"'
              ? 'Unterminated string or quoted identifier.'
              : 'Unterminated string literal.',
          start,
          end: Math.min(spanEnd, start + 24),
          fixes: [],
        });
      }
      tokens.push({ kind: 'string', text: text.slice(start, i), start, end: i });
      continue;
    }

    // Classic KV numbers (`increment_by = 1`, `[1, 2]`, `-1.5`)
    if (options.kv && /[0-9]/.test(ch)) {
      const start = i;
      while (i < n && /[0-9]/.test(text[i])) i++;
      if (text[i] === '.' && /[0-9]/.test(text[i + 1] ?? '')) {
        i++;
        while (i < n && /[0-9]/.test(text[i])) i++;
      }
      tokens.push({ kind: 'number', text: text.slice(start, i), start, end: i });
      continue;
    }

    // CDS raw SQL expression literal `![ ... ]`
    if (options.allowCdsExpr && ch === '!' && text[i + 1] === '[') {
      const start = i;
      i += 2;
      let depth = 1;
      while (i < n && depth > 0) {
        const c = text[i];
        if (c === "'") {
          i++;
          while (i < n) {
            if (text[i] === "'" && text[i + 1] === "'") {
              i += 2;
              continue;
            }
            if (text[i] === "'") {
              i++;
              break;
            }
            i++;
          }
          continue;
        }
        if (c === '[') depth++;
        else if (c === ']') depth--;
        i++;
      }
      if (depth > 0) {
        diagnostics.push({
          ruleId: 'HANA-SYN-001',
          category: 'syntax',
          severity: 'error',
          message: "Unterminated CDS expression literal '![...]'.",
          start,
          end: Math.min(n, start + 2),
          fixes: [],
        });
      }
      tokens.push({ kind: 'expr', text: text.slice(start, i), start, end: i });
      continue;
    }

    // Words / identifiers
    if (/[A-Za-z_@#$\p{L}]/u.test(ch)) {
      const start = i;
      i++;
      while (i < n && /[A-Za-z0-9_#$\p{L}\p{N}]/u.test(text[i])) i++;
      tokens.push({ kind: 'word', text: text.slice(start, i), start, end: i });
      continue;
    }

    // Delimiters
    if (ch === '(' || ch === '[' || ch === '{' || ch === ')' || ch === ']' || ch === '}') {
      delimInputs.push({ ch, start: i, end: i + 1 });
      if (ch === '(' || ch === '[' || ch === '{') openStack.push(ch);
      else openStack.pop();
      tokens.push({ kind: 'punct', text: ch, start: i, end: i + 1 });
      i++;
      continue;
    }

    // Classic KV: `;` never sits directly inside `[...]` / `(...)`, so it fences an unclosed one
    // (`depends_on = ["T1";`). Inside `{...}` column objects it is the normal entry terminator.
    if (ch === ';' && options.kv) {
      const inner = openStack[openStack.length - 1];
      if (inner === '[' || inner === '(') {
        delimInputs.push({ ch, start: i, end: i + 1 });
        openStack.length = 0;
      }
    }

    tokens.push({ kind: 'punct', text: ch, start: i, end: i + 1 });
    i++;
  }

  const delimResult = analyzeDelimiters(text, delimInputs, { fenceSemicolon: options.kv ? 'all' : 'none' });
  for (const d of delimResult.diagnostics) {
    if (swallowedAt >= 0 && d.start < swallowedAt && delimResult.unclosedStarts.has(d.start)) continue;
    diagnostics.push({
      ruleId: 'HANA-SYN-003',
      category: 'syntax',
      severity: 'error',
      message: d.message,
      start: d.start,
      end: d.end,
      fixes: [],
    });
  }

  return { tokens, diagnostics };
}

function skipCdsAnnotation(tokens: readonly NonSqlToken[], startIdx: number): number {
  let i = startIdx + 1;
  while (i < tokens.length && tokens[i].text === '.') i += 2;
  if (tokens[i]?.text === ':') {
    i++;
    const startedBracket = tokens[i]?.text === '{' || tokens[i]?.text === '[' || tokens[i]?.text === '(';
    let annotDepth = 0;
    while (i < tokens.length) {
      if (tokens[i].text === '{' || tokens[i].text === '[' || tokens[i].text === '(') {
        annotDepth++;
      } else if (tokens[i].text === '}' || tokens[i].text === ']' || tokens[i].text === ')') {
        if (annotDepth === 0) return i - 1;
        annotDepth--;
        if (annotDepth === 0 && startedBracket) return i;
      } else if (annotDepth === 0) {
        const nxt = tokens[i + 1];
        if (
          tokens[i].kind !== 'punct' &&
          (!nxt || (nxt.text !== '.' && nxt.text !== ':' && nxt.text !== ','))
        ) {
          return i;
        }
      }
      i++;
    }
    return Math.min(startIdx, tokens.length - 1);
  }
  if (tokens[i]?.text === '(') {
    let p = 1;
    i++;
    while (i < tokens.length && p > 0) {
      if (tokens[i].text === '(') p++;
      else if (tokens[i].text === ')') p--;
      i++;
    }
    return i - 1;
  }
  return Math.max(startIdx, i - 1);
}

function checkCdsDeclarationTypos(tokens: readonly NonSqlToken[], diagnostics: AnalyzerDiagnostic[]): void {
  let depth = 0;
  let expectStmtStart = true;

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.text === '{' || t.text === '[' || t.text === '(') {
      depth++;
      expectStmtStart = t.text === '{';
      continue;
    }
    if (t.text === '}' || t.text === ']' || t.text === ')') {
      depth = Math.max(0, depth - 1);
      expectStmtStart = t.text === '}';
      continue;
    }
    if (t.text === ';') {
      expectStmtStart = true;
      continue;
    }
    if (!expectStmtStart) continue;

    // Skip CDS `@Annotation` headers (`@Schema: 'X'`, `@Catalog.index: [...]`)
    if (t.kind === 'word' && t.text.startsWith('@')) {
      i = skipCdsAnnotation(tokens, i);
      expectStmtStart = true;
      continue;
    }

    if (t.kind === 'word') {
      const lower = t.text.toLowerCase();
      if (!CDS_TOP_KEYWORDS.has(lower)) {
        const next = tokens[i + 1];
        // Never flag entity field declarations (`field : Type;` or `field = ...;`) or member access
        const nextIsDelimiter = !next || [':', '=', ',', ';', '(', '.'].includes(next.text);
        if (!nextIsDelimiter && next.kind === 'word') {
          const fixKw = matchKeywordTypo(t.text, CDS_DECLARATION_KEYWORDS, {
            allowShort: false,
            lowercase: true,
          });
          if (fixKw && (depth === 0 || ['entity', 'context', 'type', 'view', 'key', 'association'].includes(fixKw))) {
            diagnostics.push({
              ruleId: 'HANA-SYN-021',
              category: 'syntax',
              severity: 'error',
              message: `Unknown CDS keyword '${t.text}'. Did you mean '${fixKw}'?`,
              start: t.start,
              end: t.end,
              fixes: [makeReplaceFix(`Replace '${t.text}' with '${fixKw}'`, t.start, t.end, fixKw)],
            });
          }
        }
      }
    }
    expectStmtStart = false;
  }
}

interface CdsBraceFrame {
  readonly kind: 'context' | 'members' | 'skip';
  parenDepth: number;
  bracketDepth: number;
  memberState: 'start' | 'expectColonOrEnd' | 'afterColon' | 'inType';
  memberNameTok: NonSqlToken | null;
}

/**
 * A CDS element name: an unquoted identifier or a double-quoted one (`"ORDER ID"`, `cds.md` §1). The CDS tokens
 * give a quoted identifier the kind `string`; a `'...'` string literal never names an element.
 */
function isCdsElementName(tok: NonSqlToken | null | undefined): boolean {
  if (!tok) return false;
  if (tok.kind === 'word') return !tok.text.startsWith('@');
  return tok.kind === 'string' && tok.text.startsWith('"');
}

/**
 * `nullable <name> :` / `not nullable <name> :` at `tokens[i]`: the nullability of SAP HANA 1.0 SPS 06, which later
 * releases write as `null` / `not null` at the end of the element (`cds.md` §4). The QuickFix moves it there.
 */
function oldCdsNullability(tokens: readonly NonSqlToken[], i: number, text: string): { diagnostic: AnalyzerDiagnostic; nameIdx: number } | null {
  const word = (k: number): string => (tokens[k]?.kind === 'word' ? tokens[k].text.toLowerCase() : '');
  const last = word(i) === 'not' ? i + 1 : i;
  if (word(last) !== 'nullable' || !isCdsElementName(tokens[last + 1]) || tokens[last + 2]?.text !== ':') return null;
  const old = text.slice(tokens[i].start, tokens[last].end);
  const modifier = last > i ? 'not null' : 'null';
  let end = last + 3;
  let hasNull = false;
  while (end < tokens.length && ![';', '{', '}'].includes(tokens[end].text)) {
    if (word(end) === 'null') hasNull = true;
    end++;
  }
  const edits = [{ start: tokens[i].start, end: tokens[last + 1].start, newText: '' }];
  if (!hasNull) edits.push({ start: tokens[end - 1].end, end: tokens[end - 1].end, newText: ` ${modifier}` });
  return {
    diagnostic: {
      ruleId: 'HANA-SYN-026',
      category: 'syntax',
      severity: 'error',
      message: `'${old}' before a CDS element is not valid since SAP HANA 1.0 SPS 07; write '${modifier}' after the type.`,
      start: tokens[i].start,
      end: tokens[last].end,
      fixes: tokens[end]?.text === ';' ? [{ title: `Write '${modifier}' after the type`, kind: 'quickfix', isPreferred: true, edits }] : [],
    },
    nameIdx: last + 1,
  };
}

/**
 * Validates CDS (`.hdbdd`, `.hdbcds`) structural syntax (`HANA-SYN-026`):
 * - missing `;` on top-level `namespace` / `using` directives;
 * - missing `:`, missing type after `:`, or missing `;` between `entity`/`type` members.
 */
function checkCdsStructuralSyntax(
  tokens: readonly NonSqlToken[],
  text: string,
  diagnostics: AnalyzerDiagnostic[]
): void {
  const braceStack: CdsBraceFrame[] = [];
  let pendingHeaderStmt: { kw: string; lastTok: NonSqlToken } | null = null;
  let lastDeclStartIdx = 0;

  const classifyBraceKind = (openIdx: number): CdsBraceFrame['kind'] => {
    const headerSlice: NonSqlToken[] = [];
    for (let k = lastDeclStartIdx; k < openIdx; k++) {
      headerSlice.push(tokens[k]);
    }
    // Check from nearest non-annotation declaration head backward
    let hasColonBeforeBrace = false;
    let hasTechConfig = false;
    let hasViewOrSelect = false;
    let hasAccessPolicy = false;
    let firstKw = '';
    for (let j = headerSlice.length - 1; j >= 0; j--) {
      const h = headerSlice[j];
      if (h.text === ';' || h.text === '}' || h.text === '{') break;
      const low = h.kind === 'word' ? h.text.toLowerCase() : '';
      if (h.text === ':') hasColonBeforeBrace = true;
      if (low === 'configuration' && headerSlice[j - 1]?.text.toLowerCase() === 'technical') hasTechConfig = true;
      if (low === 'select' || low === 'view') hasViewOrSelect = true;
      if (low === 'accesspolicy' || low === 'series') hasAccessPolicy = true;
      if (h.kind === 'word' && !h.text.startsWith('@') && ['entity', 'type', 'context', 'view', 'accesspolicy'].includes(low)) {
        firstKw = low;
      }
    }
    if (hasTechConfig || hasViewOrSelect || hasAccessPolicy || hasColonBeforeBrace) return 'skip';
    if (firstKw === 'context') return 'context';
    if (firstKw === 'entity' || firstKw === 'type') return 'members';
    return 'skip';
  };

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const prev = i > 0 ? tokens[i - 1] : null;
    const next = i + 1 < tokens.length ? tokens[i + 1] : null;
    const low = tok.kind === 'word' ? tok.text.toLowerCase() : '';
    const topBrace = braceStack[braceStack.length - 1];

    // Skip annotations smoothly in top-level or context/member start
    if (tok.kind === 'word' && tok.text.startsWith('@')) {
      if (pendingHeaderStmt && braceStack.length === 0) {
        const ins = pendingHeaderStmt.lastTok.end;
        diagnostics.push({
          ruleId: 'HANA-SYN-026',
          category: 'syntax',
          severity: 'error',
          message: `Missing ';' at end of '${pendingHeaderStmt.kw}' declaration before '${tok.text}'.`,
          start: tok.start,
          end: tok.end,
          fixes: [makeInsertSemiFix(ins)],
        });
        pendingHeaderStmt = null;
      } else if (
        topBrace &&
        topBrace.kind === 'members' &&
        topBrace.parenDepth === 0 &&
        topBrace.bracketDepth === 0 &&
        topBrace.memberState === 'inType' &&
        prev &&
        text.slice(prev.end, tok.start).includes('\n')
      ) {
        const ins = prev.end;
        diagnostics.push({
          ruleId: 'HANA-SYN-026',
          category: 'syntax',
          severity: 'error',
          message: `Missing ';' at end of CDS member before '${tok.text}'.`,
          start: tok.start,
          end: tok.end,
          fixes: [makeInsertSemiFix(ins)],
        });
        topBrace.memberState = 'start';
        topBrace.memberNameTok = null;
      }
      i = skipCdsAnnotation(tokens, i);
      lastDeclStartIdx = i + 1;
      continue;
    }

    if (tok.text === '{') {
      if (pendingHeaderStmt && braceStack.length === 0) {
        const ins = pendingHeaderStmt.lastTok.end;
        diagnostics.push({
          ruleId: 'HANA-SYN-026',
          category: 'syntax',
          severity: 'error',
          message: `Missing ';' at end of '${pendingHeaderStmt.kw}' declaration before '{'.`,
          start: tok.start,
          end: tok.end,
          fixes: [makeInsertSemiFix(ins)],
        });
        pendingHeaderStmt = null;
      }
      braceStack.push({
        kind: classifyBraceKind(i),
        parenDepth: 0,
        bracketDepth: 0,
        memberState: 'start',
        memberNameTok: null,
      });
      lastDeclStartIdx = i + 1;
      continue;
    }

    if (tok.text === '}') {
      if (braceStack.length > 0) braceStack.pop();
      lastDeclStartIdx = i + 1;
      continue;
    }

    // Track top-level `namespace` / `using` header semicolons
    if (braceStack.length === 0) {
      if (tok.text === ';') {
        pendingHeaderStmt = null;
        lastDeclStartIdx = i + 1;
        continue;
      }
      if (!pendingHeaderStmt && (low === 'namespace' || low === 'using')) {
        pendingHeaderStmt = { kw: low, lastTok: tok };
        continue;
      }
      if (pendingHeaderStmt) {
        if (
          tok.kind === 'word' &&
          CDS_TOP_KEYWORDS.has(low) &&
          prev?.text !== '.' &&
          prev?.text !== '::' &&
          prev?.text.toLowerCase() !== 'as'
        ) {
          const ins = pendingHeaderStmt.lastTok.end;
          diagnostics.push({
            ruleId: 'HANA-SYN-026',
            category: 'syntax',
            severity: 'error',
            message: `Missing ';' at end of '${pendingHeaderStmt.kw}' declaration before '${tok.text}'.`,
            start: tok.start,
            end: tok.end,
            fixes: [makeInsertSemiFix(ins)],
          });
          pendingHeaderStmt = low === 'namespace' || low === 'using' ? { kw: low, lastTok: tok } : null;
          lastDeclStartIdx = i;
        } else {
          pendingHeaderStmt.lastTok = tok;
        }
      }
      continue;
    }

    if (!topBrace || topBrace.kind !== 'members') {
      if (tok.text === ';') lastDeclStartIdx = i + 1;
      continue;
    }

    if (tok.text === '(') {
      topBrace.parenDepth++;
      continue;
    }
    if (tok.text === ')') {
      topBrace.parenDepth = Math.max(0, topBrace.parenDepth - 1);
      continue;
    }
    if (tok.text === '[') {
      topBrace.bracketDepth++;
      continue;
    }
    if (tok.text === ']') {
      topBrace.bracketDepth = Math.max(0, topBrace.bracketDepth - 1);
      continue;
    }
    if (topBrace.parenDepth > 0 || topBrace.bracketDepth > 0) {
      continue;
    }

    if (tok.text === ';') {
      if (topBrace.memberState === 'afterColon') {
        diagnostics.push({
          ruleId: 'HANA-SYN-026',
          category: 'syntax',
          severity: 'error',
          message: `Expected type specification after ':' for CDS field '${topBrace.memberNameTok?.text ?? ''}'.`,
          start: prev?.start ?? tok.start,
          end: prev?.end ?? tok.end,
          fixes: [],
        });
      } else if (topBrace.memberState === 'expectColonOrEnd') {
        diagnostics.push({
          ruleId: 'HANA-SYN-026',
          category: 'syntax',
          severity: 'error',
          message: `Expected ': <type>' for CDS field '${topBrace.memberNameTok?.text ?? ''}'.`,
          start: topBrace.memberNameTok?.start ?? tok.start,
          end: topBrace.memberNameTok?.end ?? tok.end,
          fixes: [],
        });
      }
      topBrace.memberState = 'start';
      topBrace.memberNameTok = null;
      lastDeclStartIdx = i + 1;
      continue;
    }

    if (topBrace.memberState === 'start') {
      if (isCdsElementName(tok)) {
        if ((low === 'key' || low === 'virtual' || low === 'element') && isCdsElementName(next)) {
          continue;
        }
        // `TYPE : String(30)`: an element named like the keyword. A declaration has its own name and a `:` or `{`.
        if ((low === 'type' || low === 'entity') && isCdsElementName(next) && (tokens[i + 2]?.text === ':' || tokens[i + 2]?.text === '{')) {
          lastDeclStartIdx = i;
          continue;
        }
        const nullable = oldCdsNullability(tokens, i, text);
        if (nullable) {
          diagnostics.push(nullable.diagnostic);
          i = nullable.nameIdx - 1;
          continue;
        }
        topBrace.memberNameTok = tok;
        topBrace.memberState = 'expectColonOrEnd';
      }
      continue;
    }

    if (topBrace.memberState === 'expectColonOrEnd') {
      if (tok.text === ':') {
        topBrace.memberState = 'afterColon';
      } else if (tok.kind === 'word') {
        diagnostics.push({
          ruleId: 'HANA-SYN-026',
          category: 'syntax',
          severity: 'error',
          message: `Expected ':' after CDS field '${topBrace.memberNameTok?.text ?? ''}' before '${tok.text}'.`,
          start: tok.start,
          end: tok.end,
          fixes: prev ? [{ title: "Insert ':'", kind: 'quickfix', isPreferred: true, edits: [{ start: prev.end, end: prev.end, newText: ' :' }] }] : [],
        });
        topBrace.memberState = 'inType';
      } else {
        topBrace.memberState = 'inType';
      }
      continue;
    }

    if (topBrace.memberState === 'afterColon') {
      if (tok.text === ';' || tok.text === '}') {
        diagnostics.push({
          ruleId: 'HANA-SYN-026',
          category: 'syntax',
          severity: 'error',
          message: `Expected type specification after ':' for CDS field '${topBrace.memberNameTok?.text ?? ''}'.`,
          start: prev?.start ?? tok.start,
          end: prev?.end ?? tok.end,
          fixes: [],
        });
        topBrace.memberState = 'start';
        topBrace.memberNameTok = null;
      } else {
        topBrace.memberState = 'inType';
      }
      continue;
    }

    // topBrace.memberState === 'inType'
    if (prev && text.slice(prev.end, tok.start).includes('\n') && isCdsElementName(tok)) {
      const nextIsColon = next?.text === ':';
      const nextModAndColon =
        (low === 'key' || low === 'virtual' || low === 'element') &&
        isCdsElementName(next) &&
        tokens[i + 2]?.text === ':';
      if (nextIsColon || nextModAndColon) {
        const ins = prev.end;
        diagnostics.push({
          ruleId: 'HANA-SYN-026',
          category: 'syntax',
          severity: 'error',
          message: `Missing ';' at end of CDS member '${topBrace.memberNameTok?.text ?? ''}' before '${tok.text}'.`,
          start: tok.start,
          end: tok.end,
          fixes: [makeInsertSemiFix(ins)],
        });
        topBrace.memberState = 'start';
        topBrace.memberNameTok = null;
        i--; // Re-process the new field declaration from 'start'
      }
    }
  }
}

/**
 * Validates Classic Key-Value syntax (`key = value;`, `{ k = v; }`) for `HANA-SYN-022`
 * while preserving documented tolerances (optional trailing semicolon in `.hdbview`, comma lists).
 */
/**
 * Missing `,` in CDS lists (`HANA-SYN-023`, `cds.md` §4 views and technical configuration): view select lists
 * `{ ... }`, `group by` / `order by` lists, `with parameters` declarations, and the `on ( ... )` element lists of
 * `technical configuration` indexes. Two adjacent items miss a `,`. SQL keywords (`as`, `key`, `desc`, `case ... end`,
 * ...) and annotations never count as items.
 *
 * A select item may carry one alias without `as` (`cds.md` §4 `select_item`): `count(id) total` is a
 * `HANA-SYN-026` warning with `Insert 'as'`. A bare element path followed by a name on a new line (`id` / `name`)
 * is more likely a missing `,`: a `HANA-SYN-023` warning offering both fixes. A second alias stays an error.
 */
function checkCdsListCommas(tokens: readonly NonSqlToken[], text: string, diagnostics: AnalyzerDiagnostic[]): void {
  const low = (k: number): string => (tokens[k]?.kind === 'word' ? tokens[k].text.toLowerCase() : '');
  const isKeyword = (k: number): boolean => FMT_KEYWORDS.has(tokens[k].text.toUpperCase()) || FMT_RESERVED.has(tokens[k].text.toUpperCase());
  const isName = (k: number): boolean => tokens[k]?.kind === 'word' && !tokens[k].text.startsWith('@') && !isKeyword(k);
  /** `date'2024-01-01'`, `x'0F'`: a word glued to a string is one typed literal. */
  const gluedToString = (k: number): boolean => tokens[k + 1]?.kind === 'string' && tokens[k + 1].start === tokens[k].end;
  const endsItem = (k: number): boolean =>
    tokens[k].kind === 'string' || tokens[k].kind === 'expr' || tokens[k].text === ')' || tokens[k].text === ']' || (isName(k) && !gluedToString(k));
  const startsItem = (k: number): boolean => tokens[k].kind === 'string' || tokens[k].kind === 'expr' || isName(k);
  /** `[key] a.b.c`: the item `[from, to]` is a bare element path. */
  const isBarePath = (from: number, to: number): boolean => {
    for (let j = low(from) === 'key' ? from + 1 : from; j <= to; j++) {
      if (!isName(j) && tokens[j].text !== '.') return false;
    }
    return true;
  };

  /**
   * Checks the tokens of `[from, to)` at their own nesting level. In a select list (`selectList`), one name after a
   * complete item is its alias.
   */
  const checkList = (from: number, to: number, what: string, selectList = false): void => {
    let depth = 0;
    let prev = -1;
    let itemStart = from;
    let aliased = false;
    for (let k = from; k < to; k++) {
      const t = tokens[k];
      if (t.text === '(' || t.text === '[' || t.text === '{') {
        if (depth === 0) prev = -1;
        depth++;
        continue;
      }
      if (t.text === ')' || t.text === ']' || t.text === '}') {
        depth = Math.max(0, depth - 1);
        if (depth === 0) prev = k;
        continue;
      }
      if (depth > 0) continue;
      if (t.kind === 'word' && t.text.startsWith('@')) {
        k = skipCdsAnnotation(tokens, k);
        prev = -1;
        itemStart = k + 1;
        continue;
      }
      if (t.text === ',') {
        itemStart = k + 1;
        aliased = false;
      } else if (low(k) === 'as') {
        aliased = true;
      }
      const adjacent = prev >= 0 && startsItem(k) && tokens[k - 1] === tokens[prev];
      // `case ... end total`: `end` closes a complete item, which may take an alias
      if (adjacent && selectList && !aliased && (endsItem(prev) || low(prev) === 'end')) {
        aliased = true;
        const insertAs = makeReplaceFix("Insert 'as'", t.start, t.start, 'as ');
        if (text.slice(tokens[prev].end, t.start).includes('\n') && isBarePath(itemStart, prev)) {
          const pathStart = low(itemStart) === 'key' ? itemStart + 1 : itemStart;
          const element = text.slice(tokens[pathStart].start, tokens[prev].end);
          diagnostics.push({
            ruleId: 'HANA-SYN-023',
            category: 'syntax',
            severity: 'warning',
            message: `'${t.text}' on its own line reads as an alias of '${element}'. Add ',' if it is the next element, or 'as' if it is an alias.`,
            start: t.start,
            end: t.end,
            fixes: [makeInsertCommaFix(tokens[prev].end), { ...insertAs, isPreferred: false }],
          });
        } else {
          diagnostics.push({
            ruleId: 'HANA-SYN-026',
            category: 'syntax',
            severity: 'warning',
            message: `Add 'as' before the alias '${t.text}'.`,
            start: t.start,
            end: t.end,
            fixes: [insertAs],
          });
        }
      } else if (adjacent && endsItem(prev)) {
        diagnostics.push({
          ruleId: 'HANA-SYN-023',
          category: 'syntax',
          severity: 'error',
          message: `Expected ',' before '${t.text}' in ${what}.`,
          start: t.start,
          end: t.end,
          fixes: [makeInsertCommaFix(tokens[prev].end)],
        });
      }
      prev = k;
    }
  };
  /** Index of the `)` / `]` / `}` that closes the group opened at `open`, or `-1`. */
  const closeOf = (open: number): number => {
    let depth = 0;
    for (let k = open; k < tokens.length; k++) {
      const x = tokens[k].text;
      if (x === '(' || x === '[' || x === '{') depth++;
      else if (x === ')' || x === ']' || x === '}') {
        depth--;
        if (depth === 0) return k;
      }
    }
    return -1;
  };
  /** First index in `[from, tokens.length)` at nesting level 0 where `stop(k)` holds, or where the level is left. */
  const scanTo = (from: number, stop: (k: number) => boolean): number => {
    let depth = 0;
    for (let k = from; k < tokens.length; k++) {
      const x = tokens[k].text;
      if (depth === 0 && stop(k)) return k;
      if (x === '(' || x === '[' || x === '{') depth++;
      else if (x === ')' || x === ']' || x === '}') {
        if (depth === 0) return k;
        depth--;
      }
    }
    return tokens.length;
  };

  for (let k = 0; k < tokens.length; k++) {
    if (low(k) === 'technical' && low(k + 1) === 'configuration' && tokens[k + 2]?.text === '{') {
      const close = closeOf(k + 2);
      for (let j = k + 3; j < (close < 0 ? tokens.length : close); j++) {
        if (low(j) === 'on' && tokens[j + 1]?.text === '(') {
          const c = closeOf(j + 1);
          if (c > 0) checkList(j + 2, c, "an index's element list");
        }
      }
      continue;
    }
    if (low(k) !== 'view' || tokens[k + 1]?.kind !== 'word') continue;
    // view <name> [with parameters <decls>] as select from <source> [mixin { ... } into] { <list> } <clauses>
    const asIdx = scanTo(k + 2, (j) => low(j) === 'as' || tokens[j].text === ';');
    if (low(asIdx) !== 'as') continue;
    const params = scanTo(k + 2, (j) => low(j) === 'parameters' || j >= asIdx);
    if (low(params) === 'parameters' && params < asIdx) checkList(params + 1, asIdx, 'view parameters');
    let j = asIdx + 1;
    while (low(j) === 'select' && low(j + 1) === 'from') {
      let open = scanTo(j + 2, (x) => tokens[x].text === '{' || low(x) === 'mixin' || tokens[x].text === ';');
      if (low(open) === 'mixin') {
        const mixinClose = closeOf(open + 1);
        if (mixinClose < 0 || low(mixinClose + 1) !== 'into') break;
        open = mixinClose + 2;
      }
      if (tokens[open]?.text !== '{') break;
      const close = closeOf(open);
      if (close < 0) break;
      checkList(open + 1, close, 'the select list', true);
      // Trailing clauses up to `;`, the next `union`, or the end of the enclosing block
      j = close + 1;
      const end = scanTo(j, (x) => tokens[x].text === ';' || low(x) === 'union');
      for (let c = j; c < end; c++) {
        if ((low(c) === 'group' || low(c) === 'order') && low(c + 1) === 'by') {
          const stop = scanTo(c + 2, (x) => x >= end || ['having', 'order', 'limit', 'where'].includes(low(x)));
          checkList(c + 2, Math.min(stop, end), `the ${low(c)} by list`);
          c = stop - 1;
        }
      }
      j = end;
      if (low(j) !== 'union') break;
      j++;
      if (low(j) === 'all') j++;
    }
  }
}

function checkClassicKvStructure(
  tokens: readonly NonSqlToken[],
  languageId: string,
  diagnostics: AnalyzerDiagnostic[]
): void {
  const stack: Array<{ mode: 'top' | 'object' | 'array'; arrayExpectSep: boolean; lastArrayItemEnd: number }> = [
    { mode: 'top', arrayExpectSep: false, lastArrayItemEnd: 0 },
  ];
  let state: 'expectKey' | 'expectEq' | 'expectVal' | 'inVal' = 'expectKey';
  let currentKey = '';
  let valDepth = 0;
  // Last item of an unbracketed value list (`depends_on = "a", "b";`), to find a missing `,`
  let lastValue: NonSqlToken | null = null;
  const sqlKey = KV_EMBEDDED_SQL_KEYS[languageId] ?? '';

  const isKeyMode = (): boolean => {
    const mode = stack[stack.length - 1].mode;
    return mode === 'top' || mode === 'object';
  };
  /** `tokens[k]` starts `<key>[.<sub>]* =`. */
  const isKeyStart = (k: number): boolean => {
    if (tokens[k]?.kind !== 'word') return false;
    let look = k + 1;
    while (tokens[look]?.text === '.' && tokens[look + 1]?.kind === 'word') look += 2;
    return tokens[look]?.text === '=';
  };

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const topFrame = stack[stack.length - 1];

    // Classic KV strings are double-quoted (`hdb-classic-kv.md` §5 StringLiteral)
    if (t.kind === 'string' && t.text.startsWith("'")) {
      const closed = t.text.length >= 2 && t.text.endsWith("'") && !t.text.endsWith("\\'");
      diagnostics.push({
        ruleId: 'HANA-SYN-022',
        category: 'syntax',
        severity: 'error',
        message: 'Classic key-value strings use double quotes.',
        start: t.start,
        end: t.end,
        fixes: closed ? [makeReplaceFix('Use double quotes', t.start, t.end, toDoubleQuotedKvString(t.text))] : [],
      });
    }
    if (t.text === '(' && state === 'expectVal' && isKeyMode()) {
      diagnostics.push({
        ruleId: 'HANA-SYN-022',
        category: 'syntax',
        severity: 'error',
        message: `Unexpected '(' after '=' for key '${currentKey}': Classic key-value values are not parenthesized.`,
        start: t.start,
        end: t.end,
        fixes: [],
      });
    }

    if (t.text === '(' || t.text === '[' || t.text === '{') {
      if (topFrame.mode === 'array' && (t.text === '{' || t.text === '[') && topFrame.arrayExpectSep) {
        diagnostics.push({
          ruleId: 'HANA-SYN-023',
          category: 'syntax',
          severity: 'error',
          message: `Expected ',' before '${t.text}' in array literal.`,
          start: t.start,
          end: t.end,
          fixes: [makeInsertCommaFix(topFrame.lastArrayItemEnd)],
        });
      }
      if (state === 'expectKey' && t.text === '{') {
        stack.push({ mode: 'object', arrayExpectSep: false, lastArrayItemEnd: t.end });
        continue;
      }
      if (state === 'inVal' || state === 'expectVal') {
        state = 'inVal';
        if (t.text === '{') {
          stack.push({ mode: 'object', arrayExpectSep: false, lastArrayItemEnd: t.end });
          state = 'expectKey';
        } else if (t.text === '[') {
          stack.push({ mode: 'array', arrayExpectSep: false, lastArrayItemEnd: t.end });
        } else {
          valDepth++;
        }
      } else {
        stack.push({
          mode: t.text === '[' ? 'array' : t.text === '{' ? 'object' : 'top',
          arrayExpectSep: false,
          lastArrayItemEnd: t.end,
        });
      }
      continue;
    }

    if (t.text === ')' || t.text === ']' || t.text === '}') {
      if (valDepth > 0 && t.text === ')') {
        valDepth--;
        continue;
      }
      if (state === 'expectVal' && isKeyMode()) {
        diagnostics.push({
          ruleId: 'HANA-SYN-022',
          category: 'syntax',
          severity: 'error',
          message: `Expected value after '=' for key '${currentKey}'.`,
          start: t.start,
          end: t.end,
          fixes: [],
        });
      } else if (state === 'expectEq' && isKeyMode()) {
        diagnostics.push({
          ruleId: 'HANA-SYN-022',
          category: 'syntax',
          severity: 'error',
          message: `Expected '=' after key '${currentKey}'.`,
          start: t.start,
          end: t.end,
          fixes: [],
        });
      }
      if (stack.length > 1) {
        stack.pop();
      }
      const newTop = stack[stack.length - 1];
      if (newTop.mode === 'array') {
        newTop.arrayExpectSep = true;
        newTop.lastArrayItemEnd = t.end;
      }
      state = isKeyMode() ? (stack.length > 1 ? 'inVal' : 'expectKey') : 'inVal';
      // When an object inside `[ ... ]` or value closes back to enclosing KV block, expect `;` or `,`
      if (stack.length === 1 && t.text === '}') state = 'inVal';
      continue;
    }

    if (topFrame.mode === 'array') {
      // `depends_on = ["T1";`: the `;` ends the statement; the unclosed `[` is reported as HANA-SYN-003
      if (t.text === ';') {
        stack.pop();
        state = isKeyMode() ? 'expectKey' : 'inVal';
        continue;
      }
      if (t.text === ',' || (languageId === 'hdbti' && t.text === ':')) {
        topFrame.arrayExpectSep = false;
        topFrame.lastArrayItemEnd = t.end;
        continue;
      }
      if (t.text === '.' || t.text === '-') {
        topFrame.arrayExpectSep = false;
        topFrame.lastArrayItemEnd = t.end;
        continue;
      }
      if (t.kind === 'word' || t.kind === 'string' || t.kind === 'number') {
        if (topFrame.arrayExpectSep) {
          diagnostics.push({
            ruleId: 'HANA-SYN-023',
            category: 'syntax',
            severity: 'error',
            message: `Expected ',' before '${t.text}' in array literal.`,
            start: t.start,
            end: t.end,
            fixes: [makeInsertCommaFix(topFrame.lastArrayItemEnd)],
          });
        }
        topFrame.arrayExpectSep = true;
        topFrame.lastArrayItemEnd = t.end;
      }
      continue;
    }

    if (!isKeyMode()) {
      continue;
    }

    if (state === 'expectKey') {
      if (t.text === ';') {
        continue;
      }
      if (t.kind === 'word') {
        currentKey = t.text;
        while (tokens[i + 1]?.text === '.' && tokens[i + 2]?.kind === 'word') {
          currentKey += `.${tokens[i + 2].text}`;
          i += 2;
        }
        state = 'expectEq';
        continue;
      }
      // Stray token where key was expected inside `{}` or top-level
      continue;
    }

    if (state === 'expectEq') {
      if (t.text === '=') {
        state = 'expectVal';
        continue;
      }
      diagnostics.push({
        ruleId: 'HANA-SYN-022',
        category: 'syntax',
        severity: 'error',
        message: `Expected '=' after key '${currentKey}'.`,
        start: t.start,
        end: t.end,
        fixes: [],
      });
      if (t.text === ';') {
        state = 'expectKey';
      } else {
        state = 'inVal';
      }
      continue;
    }

    if (state === 'expectVal') {
      if (t.text === ';') {
        diagnostics.push({
          ruleId: 'HANA-SYN-022',
          category: 'syntax',
          severity: 'error',
          message: `Expected value after '=' for key '${currentKey}'.`,
          start: t.start,
          end: t.end,
          fixes: [],
        });
        state = 'expectKey';
        continue;
      }
      // Detect missing value before the next `nextKey(.sub)* =` assignment
      if (t.kind === 'word') {
        let look = i + 1;
        while (tokens[look]?.text === '.' && tokens[look + 1]?.kind === 'word') look += 2;
        if (tokens[look]?.text === '=') {
          diagnostics.push({
            ruleId: 'HANA-SYN-022',
            category: 'syntax',
            severity: 'error',
            message: `Expected value after '=' for key '${currentKey}'.`,
            start: t.start,
            end: t.end,
            fixes: [],
          });
          i--; // re-process `t` as next key
          state = 'expectKey';
          continue;
        }
      }
      state = 'inVal';
      lastValue = t.kind === 'string' || t.kind === 'word' || t.kind === 'number' ? t : null;
      continue;
    }

    if (state === 'inVal' && valDepth === 0) {
      if (t.text === ';') {
        state = 'expectKey';
        lastValue = null;
        continue;
      }
      if (t.text === ',') {
        lastValue = null;
        continue;
      }
      // A following `<key> =` after a value without `;` starts the next entry (the `;` itself is not required)
      if (isKeyStart(i)) {
        state = 'expectKey';
        lastValue = null;
        i--;
        continue;
      }
      // `depends_on = "a" "b"`: two values of one list without `,` (embedded SQL keys: see the unescaped-quote check)
      if ((t.kind === 'string' || t.kind === 'number') && lastValue && currentKey !== sqlKey) {
        diagnostics.push({
          ruleId: 'HANA-SYN-023',
          category: 'syntax',
          severity: 'error',
          message: `Expected ',' before '${t.text}' in the value list of '${currentKey}'.`,
          start: t.start,
          end: t.end,
          fixes: [makeInsertCommaFix(lastValue.end)],
        });
      }
      if (t.kind === 'string' || t.kind === 'word' || t.kind === 'number') lastValue = t;
    }
  }

  if (state === 'expectEq') {
    const last = tokens[tokens.length - 1];
    if (last) {
      diagnostics.push({
        ruleId: 'HANA-SYN-022',
        category: 'syntax',
        severity: 'error',
        message: `Expected '=' after key '${currentKey}'.`,
        start: last.start,
        end: last.end,
        fixes: [],
      });
    }
  } else if (state === 'expectVal') {
    const last = tokens[tokens.length - 1];
    if (last) {
      diagnostics.push({
        ruleId: 'HANA-SYN-022',
        category: 'syntax',
        severity: 'error',
        message: `Expected value after '=' for key '${currentKey}'.`,
        start: last.start,
        end: last.end,
        fixes: [],
      });
    }
  }
  void languageId;
  void KV_TRAILING_SEMI_OPTIONAL_SET;
}

function analyzeJsonArtifactSyntax(text: string, languageId: string): AnalyzerDiagnostic[] {
  const { errors } = parseJsonAstWithErrors(text, {
    allowMissingCommas: languageId === 'xssqlcc',
    allowEmpty: languageId === 'xsapp',
    // the repository rejects a view cache with a comment (`xsc-legacy-artifacts.md`, View Caches)
    allowComments: languageId !== 'hdbviewcache',
  });

  return errors.map((err): AnalyzerDiagnostic => {
    if (err.code === 'trailing-comma') {
      return {
        ruleId: 'HANA-SYN-011',
        category: 'syntax',
        severity: 'error',
        message: err.message,
        start: err.start,
        end: err.end,
        fixes: [makeReplaceFix('Remove trailing comma', err.start, err.end, '')],
      };
    }
    return {
      ruleId: 'HANA-SYN-010',
      category: 'syntax',
      // the repository ignores the text after a view cache
      severity: languageId === 'hdbviewcache' && err.code === 'trailing-token' ? 'warning' : 'error',
      message: err.message,
      start: err.start,
      end: err.end,
      fixes: [],
    };
  });
}

function isHdiJsonHdbrole(text: string): boolean {
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\ufeff') {
      i++;
      continue;
    }
    if ((ch === '/' && text[i + 1] === '/') || (ch === '-' && text[i + 1] === '-')) {
      i += 2;
      while (i < n && text[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end === -1 ? n : end + 2;
      continue;
    }
    return ch === '{';
  }
  return false;
}

/**
 * Embedded SQL values of a scanned Classic KV document: `query = "..."` (`.hdbview`), `reset_by = "..."`
 * (`.hdbsequence`). A value whose closing quote is followed by more tokens on the same line contains an unescaped
 * `"` (`query = "SELECT "ID" FROM T";`): it is reported (`HANA-SYN-001`, with a QuickFix that escapes the inner
 * quotes when the value ends in `";`) and not analyzed as SQL.
 */
function findKvEmbeddedSql(
  text: string,
  tokens: readonly NonSqlToken[],
  languageId: string,
  diagnostics: AnalyzerDiagnostic[] | null
): EmbeddedSql[] {
  const key = KV_EMBEDDED_SQL_KEYS[languageId];
  if (!key) return [];
  const out: EmbeddedSql[] = [];
  for (let k = 2; k < tokens.length; k++) {
    const t = tokens[k];
    if (t.kind !== 'string' || !t.text.startsWith('"') || tokens[k - 1].text !== '=' || tokens[k - 2].text !== key) continue;
    if (t.text.length < 2 || !t.text.endsWith('"')) continue; // unterminated: HANA-SYN-001 already
    const next = tokens[k + 1];
    const sameLine = !!next && !/[\r\n]/.test(text.slice(t.end, next.start));
    if (next && sameLine && next.text !== ';' && !(next.kind === 'word' && tokens[k + 2]?.text === '=')) {
      if (diagnostics) {
        // The value most likely runs to the last `"` before the `;` that ends its line
        let last = k + 1;
        while (tokens[last + 1] && tokens[last + 1].text !== ';' && !/[\r\n]/.test(text.slice(tokens[last].end, tokens[last + 1].start))) last++;
        const tail = tokens[last];
        const endsValue = tail.kind === 'string' && tail.text.endsWith('"') && tokens[last + 1]?.text === ';';
        const inner = text.slice(t.start + 1, tail.end - 1);
        diagnostics.push({
          ruleId: 'HANA-SYN-001',
          category: 'syntax',
          severity: 'error',
          message: `Unescaped '"' ends the value of '${key}' early. Write '\\"' for a double quote inside the SQL.`,
          start: t.end - 1,
          end: t.end,
          fixes: endsValue
            ? [makeReplaceFix("Escape the inner '\"' quotes", t.start + 1, tail.end - 1, inner.replace(/\\?"/g, '\\"'))]
            : [],
        });
      }
      continue;
    }
    out.push(unescapeKvString(text, t.start, t.end, key));
  }
  return out;
}

/** The embedded SQL values of a Classic KV `.hdbview` / `.hdbsequence` (empty for HDI DDL or other languages). */
export function classicKvEmbeddedSql(languageId: string, text: string): EmbeddedSql[] {
  if (!KV_EMBEDDED_SQL_KEYS[languageId] || !isKeyValueArtifact(languageId, text)) return [];
  const { tokens } = scanNonSqlArtifacts(text, { kv: { sqlKeys: new Set([KV_EMBEDDED_SQL_KEYS[languageId]]) } });
  return findKvEmbeddedSql(text, tokens, languageId, null);
}

/**
 * Pure-TS offline syntax checker (`HANA-SYN-*`) covering SQL/SQLScript, JSON/JSONC,
 * CDS, Classic KV, `.xsodata`, Classic `.hdbrole`, and `.hdbmigrationtable`.
 */
export function analyzeSyntax(ctx: AnalyzerContext): AnalyzerDiagnostic[] {
  if (ctx.options?.syntax === false) return [];
  const { languageId, text } = ctx;
  const cloudOnly = onlyPlatform(ctx.options?.targetPlatforms, 'cloud');

  // Empty documents are valid placeholders except strict JSON (which `.xsapp` explicitly allows).
  if (JSON_SYNTAX_SET.has(languageId)) {
    return analyzeJsonArtifactSyntax(text, languageId);
  }

  if (languageId === 'hdbrole') {
    if (isHdiJsonHdbrole(text)) {
      return analyzeJsonArtifactSyntax(text, languageId);
    }
    const { tokens, diagnostics } = scanNonSqlArtifacts(text, { singleLineDoubleQuote: true, doubledQuoteEscape: true });
    if (tokens.length > 0 && tokens[0].kind === 'word' && tokens[0].text.toLowerCase() !== 'role') {
      const fixKw = matchKeywordTypo(tokens[0].text, ['role'], { allowShort: true, lowercase: true });
      if (fixKw) {
        diagnostics.push({
          ruleId: 'HANA-SYN-021',
          category: 'syntax',
          severity: 'error',
          message: `Unknown keyword '${tokens[0].text}' in Classic .hdbrole. Did you mean 'role'?`,
          start: tokens[0].start,
          end: tokens[0].end,
          fixes: [makeReplaceFix("Replace with 'role'", tokens[0].start, tokens[0].end, 'role')],
        });
      }
    }
    return diagnostics;
  }

  if (XML_SYNTAX_SET.has(languageId)) {
    return analyzeXmlSyntax(text);
  }

  if (CGUL_SYNTAX_SET.has(languageId)) {
    return analyzeCgulSyntax(text);
  }

  if (languageId === 'xsxmla') {
    // XS Classic XMLA service definition: `//` and `/* */` comments, `"..."` names, `{ }` blocks (`xsc-legacy-artifacts.md`).
    return scanNonSqlArtifacts(text, { singleLineDoubleQuote: true }).diagnostics;
  }

  if (languageId === 'hdbmigrationtable') {
    const sections = splitMigrationTableSections(text);
    const out: AnalyzerDiagnostic[] = [];
    for (const sec of sections) {
      if (!sec.slice.trim()) continue;
      out.push(
        ...analyzeSqlSection(sec.slice, {
          baseOffset: sec.baseOffset,
          languageId: 'sql',
          checkBlocks: true,
          checkHeaderRoots: false,
          extraTopStarters: MIGRATION_TABLE_ROOTS,
          cloudOnly,
        })
      );
    }
    return out;
  }

  if (CDS_SET.has(languageId)) {
    const { tokens, diagnostics } = scanNonSqlArtifacts(text, {
      allowCdsExpr: true,
      singleLineDoubleQuote: true,
    });
    if (!diagnostics.some((d) => d.ruleId === 'HANA-SYN-002')) {
      const lexicallyBroken = diagnostics.some((d) => d.ruleId === 'HANA-SYN-001' || d.ruleId === 'HANA-SYN-003');
      checkCdsDeclarationTypos(tokens, diagnostics);
      checkCdsStructuralSyntax(tokens, text, diagnostics);
      if (!lexicallyBroken) checkCdsListCommas(tokens, text, diagnostics);
    }
    return diagnostics;
  }

  if (languageId === 'xsodata') {
    const { tokens, diagnostics } = scanNonSqlArtifacts(text, { singleLineDoubleQuote: true });
    if (tokens.length > 0 && tokens[0].kind === 'word' && tokens[0].text.toLowerCase() !== 'service') {
      const fixKw = matchKeywordTypo(tokens[0].text, ['service'], { allowShort: false, lowercase: true });
      if (fixKw) {
        diagnostics.push({
          ruleId: 'HANA-SYN-021',
          category: 'syntax',
          severity: 'error',
          message: `Unknown keyword '${tokens[0].text}' in .xsodata. Did you mean 'service'?`,
          start: tokens[0].start,
          end: tokens[0].end,
          fixes: [makeReplaceFix("Replace with 'service'", tokens[0].start, tokens[0].end, 'service')],
        });
      }
    }
    // an open string, comment or bracket hides where the blocks end
    if (diagnostics.length === 0) diagnostics.push(...checkODataBlocks(text, tokens), ...checkODataKeywords(tokens));
    return diagnostics;
  }

  if (isKeyValueArtifact(languageId, text)) {
    const sqlKey = KV_EMBEDDED_SQL_KEYS[languageId];
    const { tokens, diagnostics } = scanNonSqlArtifacts(text, { kv: { sqlKeys: new Set(sqlKey ? [sqlKey] : []) } });
    if (!diagnostics.some((d) => d.ruleId === 'HANA-SYN-001' || d.ruleId === 'HANA-SYN-002')) {
      checkClassicKvStructure(tokens, languageId, diagnostics);
    }
    // Embedded SQL (`hdb-classic-kv.md` §4.3): every SQL rule, mapped back to the KV document
    for (const emb of findKvEmbeddedSql(text, tokens, languageId, diagnostics)) {
      if (!emb.sql.trim()) continue;
      const sqlDiags = analyzeSqlSection(emb.sql, { baseOffset: 0, languageId: 'hanasql', checkBlocks: false, checkHeaderRoots: false });
      // the SQL sits in a KV string: its own comments suppress (rule-suppression.md §1)
      diagnostics.push(...mapEmbeddedDiagnostics(filterSuppressedDiagnostics(emb.sql, 'hanasql', sqlDiags), emb));
    }
    return diagnostics;
  }

  if (SQL_SYNTAX_SET.has(languageId) || DEDICATED_ARTIFACT_LANGUAGES.includes(languageId)) {
    if (!text.trim()) return [];
    const diagnostics = analyzeSqlSection(text, {
      baseOffset: 0,
      languageId,
      checkBlocks: SQLSCRIPT_BLOCK_LANGUAGES.has(languageId),
      checkHeaderRoots: languageId !== 'sql' && languageId !== 'hanasql',
      cloudOnly,
    });
    return diagnostics;
  }

  return [];
}
