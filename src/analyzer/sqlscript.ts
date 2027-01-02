import { onlyPlatform, platformSet, targetsPlatform, type TargetPlatforms } from './target-platforms';
import { tokenize, type Token } from '../formatter/tokenizer';
import {
  type AnalyzerContext,
  type AnalyzerDiagnostic,
  type CodeFixSuggestion,
  type DiagnosticSeverityLevel,
  type TextEditSpan,
} from './types';
import {
  CE_FUNCTIONS,
  DML_KEYWORDS,
  IDENT_CONTEXT_KEYWORDS,
  PROCEDURE_DDL_KEYWORDS,
} from './keyword-sets';
import { RESERVED, TYPES } from '../formatter/keywords';
import { analyzeSqlPerformance, declaredArrays, isCallArgument, type PerfContext, type RoutineParam, type RoutineScope } from './sql-performance';
import { checkMissingWhere } from './missing-where';
import { checkNullComparisons } from './null-comparison';
import { analyzeRowOrder, findSortedResults, type SortedResults } from './sql-order-by';
import { checkDuplicateNames } from './duplicate-names';
import { checkNameLengths } from './name-length';
import { checkTableLimits } from './table-limits';
import { checkForeignKeys } from './foreign-keys';
import { analyzeCrossProducts, checkDatabaseCrossProducts } from './sql-cross-product';
import { analyzeJoinPlans } from './sql-join-plan';
import { columnTypeReader } from './column-types';
import { joinQueries } from './sql-joins';
import { checkImplicitConversions } from './implicit-conversion';
import { sourcesNamed } from './query-columns';
import { readSelect } from './query-shape';
import { namedReturnTableTypeEnd, parseRoutineHeader } from './sql-header';
import { BLOCK_MODIFIERS, isEndLabelAt, isLabelAt, sqlFunctionBlocks } from './sql-statements';
import { joinedValue, staticStringLiterals } from './string-literals';
import { checkColumnNames, checkDatabaseColumns } from './sql-column-names';
import { checkCallArguments } from './sqlscript-calls';
import { calleesOf, type Callees, type CalleeSource } from './sqlscript-callees';
import { checkCursors } from './sqlscript-cursors';
import { checkFunctionCallArguments } from './sqlscript-function-calls';
import { checkFunctionArguments } from './sqlscript-functions';
import { dmlTarget, unhandledCommit } from './sqlscript-commits';
import { checkTableInserts } from './sqlscript-inserts';
import { findBodyEnd, normalizeSqlScriptName } from './sqlscript-symbols';
import { normalizeNamePart } from './schema-index';
import { checkReturnedColumns } from './sqlscript-results';
import { checkTypeNames } from './sqlscript-type-names';
import { checkValueKinds } from './sqlscript-kinds';
import { checkLiteralValues } from './sqlscript-literals';
import { checkDeclarations, checkReadOnlyWrites } from './sqlscript-writes';
import { checkTypeCalculations } from './type-calculations';
import { checkTypeComparisons } from './type-comparisons';
import { checkTypeSizes } from './type-sizes';
import { checkTypedLiterals } from './typed-literals';
import { TypedOperands } from './typed-operands';
import { checkVariableColon } from './variable-colon';
import { sqlScriptSymbolsOf } from './sqlscript-rename';
import { sysBicNameToHdi } from './sys-bic';
import { checkRProcedures } from './cloud-migration';

interface IndexedStatement {
  readonly tokens: readonly Token[];
  readonly start: number;
  readonly end: number;
  readonly inProcedureBody: boolean;
  readonly loopDepth: number;
  /** A declaration between `AS` and `BEGIN`, written with or without `DECLARE`. */
  readonly headerDeclaration?: boolean;
  /** Part of an exception handler, after its header: it runs only when a statement failed. */
  readonly inHandler?: boolean;
}

function upper(tok: Token | undefined): string {
  return tok ? tok.text.toUpperCase() : '';
}

function isWord(tok: Token | undefined, kw?: string): boolean {
  if (!tok || tok.type !== 'word') return false;
  return kw === undefined || tok.text.toUpperCase() === kw;
}

function unescapeSingleQuotedSql(rawLiteral: string): string {
  if (rawLiteral.length >= 2 && rawLiteral.startsWith('\'') && rawLiteral.endsWith('\'')) {
    return rawLiteral.slice(1, -1).replace(/''/g, '\'');
  }
  return rawLiteral;
}

function escapeSingleQuotedSql(content: string): string {
  return `'${content.replace(/'/g, '\'\'')}'`;
}

function lineIndentAt(text: string, offset: number): string {
  const lineStart = text.lastIndexOf('\n', Math.max(0, offset - 1)) + 1;
  let i = lineStart;
  while (i < text.length && (text[i] === ' ' || text[i] === '\t')) i++;
  return text.slice(lineStart, i);
}

/**
 * Finds the matching closing `)` or `]` starting from `openIndex`.
 */
/**
 * Range that removes the clause at `start..end` together with the whitespace it would leave behind
 * (`docs/specs/diagnostics/migration-xsc-to-hdi.md` §3 `HANA-MIG-010`):
 * - alone on its line: the whole line and one line break (the one before it on the last line);
 * - first on its line: the clause and the spaces after it, so the line keeps its indentation;
 * - otherwise: the spaces before the clause and the clause, plus trailing spaces at the end of a line.
 */
function clauseRemovalRange(text: string, start: number, end: number): { start: number; end: number } {
  const isBlank = (c: string | undefined): boolean => c === ' ' || c === '\t';
  let before = start;
  while (isBlank(text[before - 1])) before--;
  let after = end;
  while (isBlank(text[after])) after++;
  const atLineStart = before === 0 || text[before - 1] === '\n';
  const atLineEnd = after === text.length || text[after] === '\n' || text[after] === '\r';

  if (atLineStart && atLineEnd) {
    if (after < text.length) return { start: before, end: after + (text.startsWith('\r\n', after) ? 2 : 1) };
    if (before > 0) return { start: before - (text[before - 2] === '\r' ? 2 : 1), end: after };
    return { start: before, end: after };
  }
  if (atLineStart) return { start, end: after };
  return { start: before, end: atLineEnd ? after : end };
}

function findMatchingClose(tokens: readonly Token[], openIndex: number): number {
  const open = tokens[openIndex]?.text;
  const close = open === '(' ? ')' : open === '[' ? ']' : '';
  if (!close) return -1;
  let depth = 0;
  for (let i = openIndex; i < tokens.length; i++) {
    if (tokens[i].text === open) depth++;
    else if (tokens[i].text === close) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Splits a token slice at top-level commas (outside nested `()` and `[]`).
 */
function splitTopLevelCommas(tokens: readonly Token[]): Token[][] {
  const parts: Token[][] = [];
  let current: Token[] = [];
  let parenDepth = 0;
  let bracketDepth = 0;
  for (const tok of tokens) {
    if (tok.text === '(') parenDepth++;
    else if (tok.text === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (tok.text === '[') bracketDepth++;
    else if (tok.text === ']') bracketDepth = Math.max(0, bracketDepth - 1);

    if (tok.text === ',' && parenDepth === 0 && bracketDepth === 0) {
      parts.push(current);
      current = [];
      continue;
    }
    current.push(tok);
  }
  if (current.length > 0 || parts.length > 0) parts.push(current);
  return parts;
}

/**
 * Joins tokens back into readable SQL preserving original spacing between adjacent tokens.
 */
function renderTokenRange(text: string, tokens: readonly Token[]): string {
  if (tokens.length === 0) return '';
  return text.slice(tokens[0].start, tokens[tokens.length - 1].end);
}

/**
 * The index of the last token of the header of a `DECLARE EXIT | CONTINUE HANDLER FOR <condition> {, <condition>}` at
 * `i`, before the statement or block that handles the error; `-1` for anything else.
 */
function handlerHeaderEnd(tokens: readonly Token[], i: number): number {
  if (!isWord(tokens[i], 'DECLARE') || !(isWord(tokens[i + 1], 'EXIT') || isWord(tokens[i + 1], 'CONTINUE'))) return -1;
  if (!isWord(tokens[i + 2], 'HANDLER') || !isWord(tokens[i + 3], 'FOR')) return -1;
  let k = i + 4;
  for (;;) {
    if (tokens[k]?.type !== 'word' && tokens[k]?.type !== 'qident') return -1;
    if (isWord(tokens[k], 'SQL_ERROR_CODE') && tokens[k + 1]?.type === 'number') k++;
    if (tokens[k + 1]?.text !== ',') return k;
    k += 2;
  }
}

/**
 * Splits code tokens into statements while tracking procedure body boundaries and loop nesting depth. A statement ends
 * at its `;`. What introduces another statement is one of its own: `IF ... THEN`, `ELSEIF ... THEN`, `ELSE`,
 * `FOR | WHILE ... DO`, `LOOP`, `BEGIN`, each with its block modifier (`SEQUENTIAL EXECUTION`), and the header of an
 * exception handler (performance-rules.md §3 Statements).
 */
function extractStatements(codeTokens: readonly Token[], headerDeclStarts: ReadonlySet<number>): IndexedStatement[] {
  const statements: IndexedStatement[] = [];
  const functions = sqlFunctionBlocks(codeTokens);
  let cur: Token[] = [];
  let inProcedureHeader = false;
  /** Inside the declaration section between `AS` and the body `BEGIN`. */
  let inDeclSection = false;
  let bodyBeginDepth = 0;
  let caseDepth = 0;
  let loopDepth = 0;
  let parenDepth = 0;
  /** The last token of the handler header that is read, and whether the statement after it is. */
  let handlerEnd = -1;
  let handlerAction = false;
  /** `bodyBeginDepth` around the block of the outermost open handler, or `-1`. */
  let handlerDepth = -1;

  const flush = (): void => {
    if (cur.length === 0) return;
    statements.push({
      tokens: cur,
      start: cur[0].start,
      end: cur[cur.length - 1].end,
      inProcedureBody: bodyBeginDepth > 0 || inDeclSection,
      loopDepth,
      ...(inDeclSection && !handlerAction ? { headerDeclaration: true } : {}),
      ...(handlerAction || handlerDepth >= 0 ? { inHandler: true } : {}),
    });
    cur = [];
    handlerAction = false;
  };

  for (let i = 0; i < codeTokens.length; i++) {
    const tok = codeTokens[i];
    const prev = codeTokens[i - 1];
    const next = codeTokens[i + 1];
    const w = tok.type === 'word' ? tok.text.toUpperCase() : '';
    /** Ends a block header at `i`, after its modifier. */
    const header = (): void => {
      cur.push(tok);
      if (BLOCK_MODIFIERS.some(([a, b]) => isWord(next, a) && isWord(codeTokens[i + 2], b))) {
        cur.push(codeTokens[i + 1], codeTokens[i + 2]);
        i += 2;
      }
      flush();
    };

    if (headerDeclStarts.has(i)) {
      // The header statement ends at `AS`; each declaration before `BEGIN` is a statement of the body scope.
      flush();
      inDeclSection = true;
    }

    // `l: LOOP`: the label is no part of the statement
    if (cur.length === 0 && isLabelAt(codeTokens, i)) {
      i++;
      continue;
    }

    if (cur.length === 0 && w === 'DECLARE') handlerEnd = handlerHeaderEnd(codeTokens, i);
    if (i === handlerEnd && next && next.text !== ';') {
      cur.push(tok);
      flush();
      handlerAction = true;
      continue;
    }

    if (tok.text === '(') parenDepth++;
    else if (tok.text === ')') parenDepth = Math.max(0, parenDepth - 1);

    if (parenDepth === 0) {
      if (w === 'PROCEDURE' || w === 'FUNCTION') {
        if (!prev || isWord(prev, 'CREATE') || isWord(prev, 'REPLACE') || prev.text === ';') {
          inProcedureHeader = true;
        }
      }

      if (w === 'CASE') {
        if (!isWord(prev, 'END')) caseDepth++;
      } else if (w === 'BEGIN') {
        if (inProcedureHeader && bodyBeginDepth === 0) {
          inProcedureHeader = false;
        }
        // Statement immediately before BEGIN (e.g. header AS / CREATE PROCEDURE ... BEGIN) is header.
        if (cur.length > 0) {
          flush();
        }
        inDeclSection = false;
        if (handlerAction && handlerDepth < 0) handlerDepth = bodyBeginDepth;
        bodyBeginDepth++;
        header();
        continue;
      } else if ((w === 'DO' && (isWord(cur[0], 'FOR') || isWord(cur[0], 'WHILE'))) || (w === 'LOOP' && cur.length === 0)) {
        header();
        loopDepth++;
        continue;
      } else if (caseDepth === 0 && ((w === 'THEN' && (isWord(cur[0], 'IF') || isWord(cur[0], 'ELSEIF'))) || (w === 'ELSE' && cur.length === 0))) {
        header();
        continue;
      } else if (w === 'END') {
        if (caseDepth > 0) {
          caseDepth--;
        } else if (functions.byEnd.has(i)) {
          // The query goes on after the `END`: `END FOR JSON`, `END WHERE ...`
          bodyBeginDepth = Math.max(0, bodyBeginDepth - 1);
        } else if (isWord(next, 'FOR') || isWord(next, 'WHILE') || isWord(next, 'LOOP')) {
          loopDepth = Math.max(0, loopDepth - 1);
        } else if (isWord(next, 'IF')) {
          // END IF does not close BEGIN
        } else if (next?.text === ';' || !next || isWord(next, 'PARALLEL') || isWord(next, 'USING') || isEndLabelAt(codeTokens, i + 1)) {
          bodyBeginDepth = Math.max(0, bodyBeginDepth - 1);
          if (bodyBeginDepth <= handlerDepth) handlerDepth = -1;
        }
      }
    }

    if (tok.text === ';' && parenDepth === 0) {
      cur.push(tok);
      flush();
      caseDepth = 0;
      continue;
    }

    cur.push(tok);
  }
  flush();
  return statements;
}

interface ProcedureHeaderInfo {
  readonly kind: 'PROCEDURE' | 'FUNCTION';
  readonly nameStart: number;
  readonly nameEnd: number;
  readonly isTableUdf: boolean;
  /** `RETURNS <name> <type>`: a scalar user-defined function (HANA-PERF-019). */
  readonly returnsScalar: boolean;
  readonly securityClause?: {
    readonly mode: 'DEFINER' | 'INVOKER';
    readonly modeStart: number;
    readonly modeEnd: number;
  };
  readonly insertSecurityAt?: number;
  /** `DEFAULT SCHEMA <name>`, and the range its QuickFix removes (`clauseRemovalRange`). */
  readonly defaultSchemaSpan?: {
    readonly start: number;
    readonly end: number;
    readonly removal: { readonly start: number; readonly end: number };
  };
  readonly bodyStartTokenIdx: number;
  readonly bodyEndTokenIdx: number;
  /** First token of the declaration section between `AS` and `BEGIN`, or `bodyStartTokenIdx` without one. */
  readonly scopeStartTokenIdx: number;
  /** Start index of each declaration between `AS` and `BEGIN`. */
  readonly declarationStarts: readonly number[];
  /** A `.hdblibrary` member (`PUBLIC | PRIVATE PROCEDURE | FUNCTION`): no header rules of its own. */
  readonly libraryMember: boolean;
  /** Parameters checked by HANA-LINT-006 / 007; empty for routines without a SQLScript body. */
  readonly params: readonly RoutineParam[];
  /** `READS SQL DATA` in the header: no transaction control in the body (HANA-PERF-006 QuickFix). */
  readonly readsSqlData: boolean;
}

/**
 * A `BEGIN ... END` SQLScript body: not `HEADER ONLY`, `VIRTUAL`, `AS BUILTIN`, another `LANGUAGE`, or a
 * documentation excerpt whose body is a `...` placeholder (HANA-LINT-006 / 007).
 */
function hasSqlScriptBody(
  codeTokens: readonly Token[],
  header: NonNullable<ReturnType<typeof parseRoutineHeader>>,
  bodyBeginIdx: number,
  bodyEndIdx: number
): boolean {
  if (header.headerOnly || header.isVirtual) return false;
  if (header.language !== null && header.language !== 'SQLSCRIPT') return false;
  if (!isWord(codeTokens[bodyBeginIdx], 'BEGIN')) return false;
  for (let j = bodyBeginIdx; j <= bodyEndIdx; j++) {
    const t = codeTokens[j].text;
    if (t === '…' || (t === '..' && codeTokens[j + 1]?.text === '.')) return false;
  }
  return true;
}

/**
 * Parameters between `paramOpenIdx` and `paramCloseIdx`: `{@<pragma>(...)} [IN | OUT | INOUT] <name> <type>`
 * at each top-level comma (performance-rules.md `HANA-LINT-006`).
 */
function parseRoutineParams(codeTokens: readonly Token[], openIdx: number, closeIdx: number): RoutineParam[] {
  const params: RoutineParam[] = [];
  if (openIdx < 0 || closeIdx <= openIdx) return params;
  let k = openIdx + 1;
  while (k < closeIdx) {
    // Pragmas in front of the parameter: `@AnalyzerSuppress('...')`.
    while (codeTokens[k]?.text === '@' && codeTokens[k + 1]?.type === 'word' && codeTokens[k + 2]?.text === '(') {
      k += 2;
      let depth = 0;
      for (; k < closeIdx; k++) {
        if (codeTokens[k].text === '(') depth++;
        else if (codeTokens[k].text === ')' && --depth === 0) break;
      }
      k++;
    }
    let mode: RoutineParam['mode'] = 'IN';
    const m = upper(codeTokens[k]);
    const nameAfter = codeTokens[k + 1];
    if ((m === 'IN' || m === 'OUT' || m === 'INOUT') && nameAfter && (nameAfter.type === 'word' || nameAfter.type === 'qident')) {
      mode = m;
      k++;
    }
    const name = k < closeIdx ? codeTokens[k] : undefined;
    // Skip the type to the next top-level comma.
    let depth = 0;
    let hasDefault = false;
    for (k++; k < closeIdx; k++) {
      const t = codeTokens[k].text;
      if (t === '(') depth++;
      else if (t === ')') depth--;
      else if (t === ',' && depth === 0) break;
      else if (depth === 0 && isWord(codeTokens[k], 'DEFAULT')) hasDefault = true;
    }
    // An unquoted reserved word is no name (`syntax-rules.md` `HANA-SYN-045` reports it).
    if (name && (name.type === 'qident' || (name.type === 'word' && !RESERVED.has(upper(name))))) params.push({ name, mode, hasDefault });
    k++;
  }
  return params;
}

/**
 * Scans top-level CREATE/headerless PROCEDURE or FUNCTION declarations.
 */
function findProcedureHeaders(codeTokens: readonly Token[], text: string): ProcedureHeaderInfo[] {
  const headers: ProcedureHeaderInfo[] = [];

  for (let i = 0; i < codeTokens.length; i++) {
    const t = codeTokens[i];
    if (t.type !== 'word') continue;
    const kw = t.text.toUpperCase();
    if (kw !== 'PROCEDURE' && kw !== 'FUNCTION') continue;

    // Must be start of input, after `;`, or preceded by CREATE [OR REPLACE]
    const prev = codeTokens[i - 1];
    const libraryMember = isWord(prev, 'PUBLIC') || isWord(prev, 'PRIVATE');
    const isDecl =
      !prev ||
      prev.text === ';' ||
      isWord(prev, 'CREATE') ||
      isWord(prev, 'REPLACE') ||
      libraryMember;
    if (!isDecl) continue;

    // Locate name token
    let p = i + 1;
    while (p < codeTokens.length && codeTokens[p].text !== '(' && codeTokens[p].type === 'word' &&
      (codeTokens[p + 1]?.text === '.')) {
      p += 2;
    }
    const nameTok = codeTokens[p];
    if (!nameTok) continue;

    // Find header terminator (`AS` or `BEGIN`) outside parameter parens
    let depth = 0;
    let headerEnd = -1;
    let bodyBeginIdx = -1;
    let isTableUdf = false;
    let returnsScalar = false;
    let securityClause: ProcedureHeaderInfo['securityClause'];
    let insertSecurityAt: number | undefined;
    let defaultSchemaSpan: ProcedureHeaderInfo['defaultSchemaSpan'];
    let readsSqlData = false;

    for (let j = i + 1; j < codeTokens.length; j++) {
      const cur = codeTokens[j];
      if (cur.text === '(') {
        depth++;
        continue;
      }
      if (cur.text === ')') {
        depth = Math.max(0, depth - 1);
        continue;
      }
      if (depth > 0) continue;

      const u = upper(cur);
      if (u === 'RETURNS' && (isWord(codeTokens[j + 1], 'TABLE') || namedReturnTableTypeEnd(codeTokens, j + 1) >= 0)) {
        isTableUdf = true;
      } else if (
        u === 'RETURNS' &&
        (codeTokens[j + 1]?.type === 'word' || codeTokens[j + 1]?.type === 'qident') &&
        TYPES.has(upper(codeTokens[j + 2]))
      ) {
        returnsScalar = true;
      } else if (
        u === 'SQL' &&
        isWord(codeTokens[j + 1], 'SECURITY') &&
        (isWord(codeTokens[j + 2], 'DEFINER') || isWord(codeTokens[j + 2], 'INVOKER'))
      ) {
        const modeTok = codeTokens[j + 2];
        securityClause = {
          mode: upper(modeTok) as 'DEFINER' | 'INVOKER',
          modeStart: modeTok.start,
          modeEnd: modeTok.end,
        };
      } else if (
        u === 'DEFAULT' &&
        isWord(codeTokens[j + 1], 'SCHEMA') &&
        codeTokens[j + 2]
      ) {
        const schemaTok = codeTokens[j + 2];
        defaultSchemaSpan = {
          start: cur.start,
          end: schemaTok.end,
          removal: clauseRemovalRange(text, cur.start, schemaTok.end),
        };
        if (insertSecurityAt === undefined) insertSecurityAt = cur.start;
      } else if (u === 'READS' && isWord(codeTokens[j + 1], 'SQL')) {
        readsSqlData = true;
        if (insertSecurityAt === undefined) insertSecurityAt = cur.start;
      } else if (u === 'AS') {
        if (insertSecurityAt === undefined) insertSecurityAt = cur.start;
        headerEnd = j;
        if (isWord(codeTokens[j + 1], 'BEGIN')) {
          bodyBeginIdx = j + 1;
        }
        break;
      } else if (u === 'BEGIN') {
        if (insertSecurityAt === undefined) insertSecurityAt = cur.start;
        headerEnd = j;
        bodyBeginIdx = j;
        break;
      } else if (cur.text === ';') {
        break;
      }
    }

    if (headerEnd === -1) continue;
    const header = parseRoutineHeader(codeTokens, i, { inLibrary: false });
    // Declarations between `AS` and `BEGIN` (`AS lv_n INTEGER; BEGIN`): the header parser finds the body.
    const parsed = bodyBeginIdx === -1 ? header : null;
    const declarationStarts = parsed?.declarations.map((d) => d.startIdx) ?? [];
    if (parsed && parsed.beginIdx > headerEnd) bodyBeginIdx = parsed.beginIdx;
    if (bodyBeginIdx === -1) {
      // AS ... might have BEGIN slightly later or single SQL query
      for (let j = headerEnd + 1; j < Math.min(codeTokens.length, headerEnd + 6); j++) {
        if (isWord(codeTokens[j], 'BEGIN')) {
          bodyBeginIdx = j;
          break;
        }
      }
    }

    let bodyEndIdx = codeTokens.length - 1;
    if (bodyBeginIdx >= 0) {
      bodyEndIdx = Math.min(findBodyEnd(codeTokens, bodyBeginIdx), codeTokens.length - 1);
    } else {
      bodyBeginIdx = headerEnd + 1;
      for (let j = bodyBeginIdx; j < codeTokens.length; j++) {
        if (codeTokens[j].text === ';') {
          bodyEndIdx = j;
          break;
        }
      }
    }

    headers.push({
      kind: kw,
      nameStart: nameTok.start,
      nameEnd: nameTok.end,
      isTableUdf,
      returnsScalar,
      securityClause,
      insertSecurityAt,
      defaultSchemaSpan,
      bodyStartTokenIdx: bodyBeginIdx,
      bodyEndTokenIdx: bodyEndIdx,
      scopeStartTokenIdx: declarationStarts[0] ?? bodyBeginIdx,
      declarationStarts,
      libraryMember,
      readsSqlData,
      params: header && hasSqlScriptBody(codeTokens, header, bodyBeginIdx, bodyEndIdx)
        ? parseRoutineParams(codeTokens, header.paramOpenIdx, header.paramCloseIdx)
        : [],
    });
  }

  return headers;
}

/**
 * Analyzes an `EXEC` / `EXECUTE IMMEDIATE` statement for SQL injection (`HANA-SEC-001` / `002`, with `checkSec`) and
 * generates an AST QuickFix rewriting `'...' || :v1 || '...'` into `EXECUTE IMMEDIATE '...' USING :v1`; otherwise
 * reports it as `HANA-PERF-006` (with `checkPerf`). `nativeTx`: a SQLScript `COMMIT` / `ROLLBACK` is allowed here.
 */
function analyzeDynamicSqlStatement(
  stmt: IndexedStatement,
  text: string,
  safeVars: ReadonlySet<string>,
  taintedVars: ReadonlySet<string>,
  diagnostics: AnalyzerDiagnostic[],
  flags: { readonly checkSec: boolean; readonly checkPerf: boolean; readonly nativeTx: boolean }
): void {
  const toks = stmt.tokens;
  let exprStartIdx = -1;
  if (isWord(toks[0], 'EXEC')) {
    exprStartIdx = 1;
  } else if (isWord(toks[0], 'EXECUTE') && isWord(toks[1], 'IMMEDIATE')) {
    exprStartIdx = 2;
  }
  if (exprStartIdx === -1 || exprStartIdx >= toks.length) return;

  // Locate optional INTO / USING clauses outside parens
  let depth = 0;
  let exprEndIdx = toks.length;
  let intoIdx = -1;
  let usingIdx = -1;
  for (let i = exprStartIdx; i < toks.length; i++) {
    const t = toks[i];
    if (t.text === '(') depth++;
    else if (t.text === ')') depth = Math.max(0, depth - 1);
    else if (depth === 0) {
      if (isWord(t, 'INTO') && intoIdx === -1 && usingIdx === -1) {
        intoIdx = i;
        if (exprEndIdx === toks.length) exprEndIdx = i;
      } else if (isWord(t, 'USING') && usingIdx === -1) {
        usingIdx = i;
        if (exprEndIdx === toks.length) exprEndIdx = i;
      } else if (t.text === ';') {
        if (exprEndIdx === toks.length) exprEndIdx = i;
      }
    }
  }

  const exprTokens = toks.slice(exprStartIdx, exprEndIdx);
  if (exprTokens.length === 0) return;

  // Split expression on top-level `||`
  const concatParts: Token[][] = [];
  let currentPart: Token[] = [];
  let pDepth = 0;
  for (const t of exprTokens) {
    if (t.text === '(') pDepth++;
    else if (t.text === ')') pDepth = Math.max(0, pDepth - 1);
    if (t.text === '||' && pDepth === 0) {
      concatParts.push(currentPart);
      currentPart = [];
      continue;
    }
    currentPart.push(t);
  }
  concatParts.push(currentPart);

  // A chain of literals only is a static SQL string, like one literal (sql-intellisense.md §10.5).
  const staticLiterals = staticStringLiterals(exprTokens, 0, exprTokens.length);
  const hasConcat = concatParts.length > 1 && !staticLiterals;
  const singleVar =
    !hasConcat && exprTokens.length === 1 && (exprTokens[0].type === 'var' || exprTokens[0].type === 'word')
      ? exprTokens[0].text.toUpperCase()
      : null;
  const isTaintedSingleVar = singleVar !== null && taintedVars.has(singleVar);

  if (flags.checkSec && (hasConcat || isTaintedSingleVar)) {
    const fixes: CodeFixSuggestion[] = [];
    if (hasConcat) {
      const paramFix = buildParameterizedExecFix(toks, stmt, concatParts, exprEndIdx, usingIdx, text);
      if (paramFix) fixes.push(paramFix);

      const escapeFix = buildEscapeDoubleQuotesFix(concatParts, text);
      if (escapeFix) fixes.push(escapeFix);
    }

    diagnostics.push({
      ruleId: 'HANA-SEC-001',
      sapCode: 'SAP.USE_OF_DYNAMIC_SQL.PERFORMANCE',
      category: 'security',
      severity: 'error',
      message:
        "Dynamic SQL concatenation risks SQL injection. Use 'EXECUTE IMMEDIATE ... USING ...' with '?' placeholders for value arguments.",
      start: stmt.start,
      end: exprTokens[exprTokens.length - 1].end,
      fixes,
    });
    return;
  }

  // Case 2: Unconcatenated variable without USING and without prior IS_SQL_INJECTION_SAFE / ESCAPE_* check
  if (
    flags.checkSec &&
    singleVar !== null &&
    usingIdx === -1 &&
    !safeVars.has(singleVar)
  ) {
    diagnostics.push({
      ruleId: 'HANA-SEC-002',
      sapCode: 'SAP.UNCHECKED_SQL_INJECTION_SAFETY.SECURITY',
      category: 'security',
      severity: 'warning',
      message:
        'Unchecked dynamic SQL input. Validate identifiers with IS_SQL_INJECTION_SAFE() or bind values with USING.',
      start: stmt.start,
      end: exprTokens[exprTokens.length - 1].end,
      fixes: [],
    });
    return;
  }

  // Case 3: Safe or literal EXEC/EXECUTE IMMEDIATE -> still flag dynamic SQL as Info for optimizer visibility
  if (!flags.checkPerf) return;
  const sqlText = staticLiterals ? joinedValue(staticLiterals).toUpperCase() : '';
  const isCommitOrRollback = /\b(?:COMMIT|ROLLBACK)\b/.test(sqlText);
  const fixes: CodeFixSuggestion[] = [];
  // performance-rules.md HANA-PERF-006 § COMMIT / ROLLBACK in dynamic SQL: the SQLScript statement instead
  const word = sqlText.trim();
  const hasClause = intoIdx !== -1 || usingIdx !== -1 || toks.slice(exprEndIdx).some((t) => isWord(t, 'READS'));
  if (isCommitOrRollback && flags.nativeTx && !hasClause && (word === 'COMMIT' || word === 'ROLLBACK')) {
    fixes.push({
      title: `Replace with '${word};'`,
      kind: 'quickfix',
      isPreferred: true,
      edits: [{ start: stmt.start, end: exprTokens[exprTokens.length - 1].end, newText: word }],
    });
  }
  diagnostics.push({
    ruleId: 'HANA-PERF-006',
    sapCode: isCommitOrRollback
      ? 'SAP.COMMIT_OR_ROLLBACK_IN_DYNAMIC_SQL.STYLE'
      : 'SAP.USE_OF_DYNAMIC_SQL.PERFORMANCE',
    category: 'performance',
    severity: 'information',
    message: isCommitOrRollback
      ? 'COMMIT or ROLLBACK in dynamic SQL leaves the transaction of the query execution open, so its memory is not freed. Write COMMIT or ROLLBACK as a SQLScript statement.'
      : 'Dynamic SQL prevents static dependency analysis and statement inlining.',
    start: stmt.start,
    end: exprTokens[exprTokens.length - 1].end,
    fixes,
  });
}

/**
 * A SQLScript `COMMIT` / `ROLLBACK` may replace the statement: it is in the body of a `PROCEDURE` without
 * `READS SQL DATA`, and that body has no `PARALLEL EXECUTION` block (syntax-rules.md `HANA-SYN-029`).
 * Functions, triggers and `DO` blocks get no rewrite.
 */
function nativeTransactionControl(
  headers: readonly ProcedureHeaderInfo[],
  codeTokens: readonly Token[],
  stmt: IndexedStatement
): boolean {
  const h = headers.find(
    (x) => (codeTokens[x.bodyStartTokenIdx]?.start ?? Infinity) <= stmt.start && stmt.end <= (codeTokens[x.bodyEndTokenIdx]?.end ?? -1)
  );
  if (!h || h.kind !== 'PROCEDURE' || h.readsSqlData) return false;
  for (let i = h.bodyStartTokenIdx; i < h.bodyEndTokenIdx; i++) {
    if (isWord(codeTokens[i], 'PARALLEL') && isWord(codeTokens[i + 1], 'EXECUTION')) return false;
  }
  return true;
}

function endsWithIdentifierKeyword(sqlSoFar: string): boolean {
  const words = sqlSoFar.trimEnd().toUpperCase().match(/[A-Z_]+$/);
  return words ? IDENT_CONTEXT_KEYWORDS.has(words[0]) : false;
}

/**
 * Converts `'SQL ' || :v1 || ...` into `EXECUTE IMMEDIATE 'SQL ?' USING :v1, ...`
 * when concatenated parts are scalar value arguments rather than table/column identifiers.
 */
function buildParameterizedExecFix(
  toks: readonly Token[],
  stmt: IndexedStatement,
  concatParts: readonly Token[][],
  exprEndIdx: number,
  usingIdx: number,
  text: string
): CodeFixSuggestion | null {
  const sqlFragments: string[] = [];
  const bindExprs: string[] = [];
  let hasBind = false;
  let openSingleQuote = false;

  for (let i = 0; i < concatParts.length; i++) {
    const part = concatParts[i];
    if (part.length === 0) return null;

    if (part.length === 1 && part[0].type === 'string') {
      let unescaped = unescapeSingleQuotedSql(part[0].text);
      if (openSingleQuote) {
        if (!unescaped.startsWith('\'')) return null;
        unescaped = unescaped.slice(1);
        openSingleQuote = false;
      }
      sqlFragments.push(unescaped);
      continue;
    }

    // Dynamic expression part (variable or scalar expression)
    const rawPart = renderTokenRange(text, part).trim();
    if (!rawPart) return null;

    // Already sanitized with ESCAPE_* -> cannot safely rewrite single piece into ?
    if (/^(?:ESCAPE_DOUBLE_QUOTES|ESCAPE_SINGLE_QUOTES)\s*\(/i.test(rawPart)) {
      return null;
    }

    const lastFrag = sqlFragments[sqlFragments.length - 1] ?? '';
    const trimmedFrag = lastFrag.trimEnd();
    const wrappedInQuotes = trimmedFrag.endsWith('\'');
    const wrappedInDoubleQuotes = trimmedFrag.endsWith('"');

    if (wrappedInDoubleQuotes || (!wrappedInQuotes && endsWithIdentifierKeyword(lastFrag))) {
      // Dynamic identifier (table/column name) cannot become a `?` placeholder in SAP HANA
      return null;
    }

    if (wrappedInQuotes) {
      // Strip the dangling opening `'` from previous fragment and expect closing `'` on next literal
      const nextPart = concatParts[i + 1];
      if (
        !nextPart ||
        nextPart.length !== 1 ||
        nextPart[0].type !== 'string' ||
        !unescapeSingleQuotedSql(nextPart[0].text).startsWith('\'')
      ) {
        return null;
      }
      const quotePos = lastFrag.lastIndexOf('\'');
      sqlFragments[sqlFragments.length - 1] = lastFrag.slice(0, quotePos);
      openSingleQuote = true;
    }

    sqlFragments.push('?');
    bindExprs.push(rawPart);
    hasBind = true;
  }

  if (!hasBind || openSingleQuote) return null;

  const combinedSql = escapeSingleQuotedSql(sqlFragments.join(''));
  const hasSemi = toks[toks.length - 1]?.text === ';';
  let tail = '';
  if (exprEndIdx < toks.length) {
    const tailEndTok = hasSemi ? toks[toks.length - 2] : toks[toks.length - 1];
    if (exprEndIdx <= (hasSemi ? toks.length - 2 : toks.length - 1)) {
      tail = ` ${text.slice(toks[exprEndIdx].start, tailEndTok.end).trim()}`;
    }
  }

  let newStatement: string;
  if (usingIdx !== -1 && tail) {
    newStatement = `EXECUTE IMMEDIATE ${combinedSql}${tail}, ${bindExprs.join(', ')}${hasSemi ? ';' : ''}`;
  } else {
    newStatement = `EXECUTE IMMEDIATE ${combinedSql}${tail} USING ${bindExprs.join(', ')}${hasSemi ? ';' : ''}`;
  }

  return {
    title: "Refactor dynamic SQL to parameterized 'EXECUTE IMMEDIATE ... USING ...'",
    kind: 'quickfix',
    isPreferred: true,
    edits: [{ start: stmt.start, end: stmt.end, newText: newStatement }],
  };
}

/**
 * Offers `ESCAPE_DOUBLE_QUOTES(:ident)` QuickFix when an identifier parameter is wrapped in `"..."`.
 */
function buildEscapeDoubleQuotesFix(concatParts: readonly Token[][], text: string): CodeFixSuggestion | null {
  const edits: TextEditSpan[] = [];
  for (let i = 1; i < concatParts.length; i++) {
    const prev = concatParts[i - 1];
    const cur = concatParts[i];
    if (prev.length === 1 && prev[0].type === 'string' && cur.length === 1 && cur[0].type === 'var') {
      const prevContent = unescapeSingleQuotedSql(prev[0].text).trimEnd();
      if (prevContent.endsWith('"') || endsWithIdentifierKeyword(prevContent)) {
        const exprText = renderTokenRange(text, cur);
        edits.push({
          start: cur[0].start,
          end: cur[cur.length - 1].end,
          newText: `ESCAPE_DOUBLE_QUOTES(${exprText})`,
        });
      }
    }
  }
  if (edits.length === 0) return null;
  return {
    title: 'Wrap concatenated SQL identifier in ESCAPE_DOUBLE_QUOTES(...)',
    kind: 'quickfix',
    edits,
  };
}

function formatCeColumnList(colTokens: readonly Token[], text: string): string {
  if (colTokens.length === 0) return '*';
  const items = splitTopLevelCommas(colTokens).filter((p) => p.length > 0);
  if (items.length === 0) return '*';

  const rendered: string[] = [];
  for (const item of items) {
    // Check CE_CALC('<expr>', <type>) AS <alias>
    const ceCalcIdx = item.findIndex((t) => isWord(t, 'CE_CALC'));
    if (ceCalcIdx !== -1 && item[ceCalcIdx + 1]?.text === '(') {
      const closeIdx = findMatchingClose(item, ceCalcIdx + 1);
      if (closeIdx !== -1) {
        const innerArgs = splitTopLevelCommas(item.slice(ceCalcIdx + 2, closeIdx));
        let formula = innerArgs[0]?.length === 1 && innerArgs[0][0].type === 'string'
          ? unescapeSingleQuotedSql(innerArgs[0][0].text)
          : renderTokenRange(text, innerArgs[0] ?? []);
        formula = formula.trim();
        const suffix = closeIdx + 1 < item.length ? ` ${renderTokenRange(text, item.slice(closeIdx + 1)).trim()}` : '';
        rendered.push(`${formula}${suffix}`);
        continue;
      }
    }
    rendered.push(renderTokenRange(text, item).trim());
  }
  return rendered.join(', ');
}

function unwrapBrackets(argTokens: readonly Token[]): readonly Token[] {
  if (
    argTokens.length >= 2 &&
    argTokens[0].text === '[' &&
    argTokens[argTokens.length - 1].text === ']'
  ) {
    return argTokens.slice(1, -1);
  }
  return argTokens;
}

/**
 * Converts supported `<lhs> = CE_*(...);` statements into pure standard SQL `SELECT`.
 */
function buildCeToSqlEdit(
  stmt: IndexedStatement,
  ceName: string,
  callOpenParenIdx: number,
  text: string
): TextEditSpan | null {
  const toks = stmt.tokens;
  const closeIdx = findMatchingClose(toks, callOpenParenIdx);
  if (closeIdx === -1) return null;

  // Locate target assignment `<var> = CE_*(...)`
  const eqIdx = toks.findIndex((t, idx) => idx < callOpenParenIdx && t.text === '=');
  if (eqIdx < 1) return null;
  const lhs = text.slice(toks[0].start, toks[eqIdx - 1].end).trim();
  const hasSemi = toks[toks.length - 1]?.text === ';';

  const args = splitTopLevelCommas(toks.slice(callOpenParenIdx + 1, closeIdx));
  if (args.length === 0) return null;

  let sqlExpr: string | null = null;
  const semi = hasSemi ? ';' : '';

  switch (ceName) {
    case 'CE_COLUMN_TABLE':
    case 'CE_JOIN_VIEW':
    case 'CE_CALC_VIEW': {
      const source = renderTokenRange(text, args[0]).trim();
      const cols = args[1] ? formatCeColumnList(unwrapBrackets(args[1]), text) : '*';
      sqlExpr = `SELECT ${cols} FROM ${source}`;
      break;
    }
    case 'CE_OLAP_VIEW': {
      const source = renderTokenRange(text, args[0]).trim();
      const proj = args[1] ? formatCeColumnList(unwrapBrackets(args[1]), text) : '*';
      const items = args[1] ? splitTopLevelCommas(unwrapBrackets(args[1])) : [];
      const groupCols = items
        .map((it) => renderTokenRange(text, it).trim())
        .filter((s) => s && !/^(?:SUM|MIN|MAX|COUNT|AVG)\s*\(/i.test(s));
      const groupClause = groupCols.length > 0 && groupCols.length < items.length
        ? ` GROUP BY ${groupCols.join(', ')}`
        : '';
      sqlExpr = `SELECT ${proj} FROM ${source}${groupClause}`;
      break;
    }
    case 'CE_PROJECTION': {
      const source = renderTokenRange(text, args[0]).trim();
      const proj = args[1] ? formatCeColumnList(unwrapBrackets(args[1]), text) : '*';
      let whereClause = '';
      if (args[2] && args[2].length === 1 && args[2][0].type === 'string') {
        const filterStr = unescapeSingleQuotedSql(args[2][0].text).trim();
        if (filterStr) whereClause = ` WHERE ${filterStr}`;
      }
      sqlExpr = `SELECT ${proj} FROM ${source}${whereClause}`;
      break;
    }
    case 'CE_JOIN':
    case 'CE_LEFT_OUTER_JOIN':
    case 'CE_RIGHT_OUTER_JOIN': {
      if (args.length < 3) break;
      const leftSrc = renderTokenRange(text, args[0]).trim();
      const rightSrc = renderTokenRange(text, args[1]).trim();
      const joinCols = splitTopLevelCommas(unwrapBrackets(args[2]))
        .map((c) => renderTokenRange(text, c).trim())
        .filter(Boolean);
      if (joinCols.length === 0) break;
      const joinType =
        ceName === 'CE_LEFT_OUTER_JOIN'
          ? 'LEFT OUTER JOIN'
          : ceName === 'CE_RIGHT_OUTER_JOIN'
            ? 'RIGHT OUTER JOIN'
            : 'INNER JOIN';
      const onClause = joinCols.map((c) => `L.${c} = R.${c}`).join(' AND ');
      const proj = args[3] ? formatCeColumnList(unwrapBrackets(args[3]), text) : '*';
      sqlExpr = `SELECT ${proj} FROM ${leftSrc} AS L ${joinType} ${rightSrc} AS R ON ${onClause}`;
      break;
    }
    case 'CE_AGGREGATION': {
      if (args.length < 2) break;
      const source = renderTokenRange(text, args[0]).trim();
      const aggs = formatCeColumnList(unwrapBrackets(args[1]), text);
      const groups = args[2]
        ? splitTopLevelCommas(unwrapBrackets(args[2]))
            .map((g) => renderTokenRange(text, g).trim())
            .filter(Boolean)
        : [];
      const selectCols = groups.length > 0 ? `${groups.join(', ')}, ${aggs}` : aggs;
      const groupBy = groups.length > 0 ? ` GROUP BY ${groups.join(', ')}` : '';
      sqlExpr = `SELECT ${selectCols} FROM ${source}${groupBy}`;
      break;
    }
    case 'CE_UNION_ALL': {
      if (args.length < 2) break;
      const v1 = renderTokenRange(text, args[0]).trim();
      const v2 = renderTokenRange(text, args[1]).trim();
      sqlExpr = `SELECT * FROM ${v1} UNION ALL SELECT * FROM ${v2}`;
      break;
    }
    default:
      break;
  }

  if (!sqlExpr) return null;
  return {
    start: stmt.start,
    end: stmt.end,
    newText: `${lhs} = ${sqlExpr}${semi}`,
  };
}

/** `true` when the handler statement `toks` returns a result set, or writes one of `outputs`, the output parameters of its routine. */
function handsToCaller(toks: readonly Token[], outputs: ReadonlySet<string>): boolean {
  const isOutput = (t: Token | undefined): boolean => !!t && t.type !== 'string' && outputs.has(normalizeSqlScriptName(t));
  const from = toks.findIndex((t) => isWord(t, 'FROM'));
  const into = toks.findIndex((t) => isWord(t, 'INTO'));
  if (isWord(toks[0], 'SELECT')) return into < 0 || toks.slice(into + 1, from > into ? from : undefined).some(isOutput);
  // `ov = ...`, `ov[1] = ...`; `:et.INSERT(...)`, `INSERT INTO :et ...`; `CALL p(ov)`
  if (isOutput(toks[0]) && toks[1]?.text !== '(') return true;
  return isWord(toks[0], 'CALL') ? toks.some((t, i) => isOutput(t) && isCallArgument(toks, i, i)) : isWord(toks[0], 'INSERT') && toks[2]?.type === 'var' && isOutput(toks[2]);
}

/** `HANA-LINT-001`. `scopes`: the routines of the text, for their output parameters. */
function analyzeHandlerStatement(
  statements: readonly IndexedStatement[],
  stmtIdx: number,
  text: string,
  scopes: readonly RoutineScope[],
  diagnostics: AnalyzerDiagnostic[]
): void {
  const stmt = statements[stmtIdx];
  const toks = stmt.tokens;
  // a handler for certain errors expects them
  if (!isWord(toks[1], 'EXIT') || !toks.some((t) => isWord(t, 'SQLEXCEPTION'))) return;
  const params = scopes.find((s) => s.start <= stmt.start && stmt.start < s.end)?.params ?? [];
  const outputs = new Set(params.filter((p) => p.mode !== 'IN').map((p) => normalizeSqlScriptName(p.name)));
  let handed = false;
  // without a statement after the header, the handler is incomplete
  const body = statements[stmtIdx + 1];
  if (!body || handlerHeaderEnd(toks, 0) !== toks.length - 1) return;
  // the block, the `IF`, the loop or the single statement that handles the error
  let last: IndexedStatement | undefined;
  for (let k = stmtIdx + 1, depth = 0; k < statements.length && !last; k++) {
    const { tokens } = statements[k];
    if (tokens.some((t) => isWord(t, 'RESIGNAL') || isWord(t, 'SIGNAL'))) return;
    handed ||= handsToCaller(tokens, outputs);
    if (/^(?:BEGIN|IF|LOOP)$/.test(upper(tokens[0])) || (/^(?:FOR|WHILE)$/.test(upper(tokens[0])) && tokens.some((t) => isWord(t, 'DO')))) depth++;
    else if (isWord(tokens[0], 'END')) depth--;
    if (depth <= 0) last = statements[k];
  }

  const indent = lineIndentAt(text, stmt.start);
  const fixes: CodeFixSuggestion[] = [];

  if (last && isWord(body.tokens[0], 'BEGIN')) {
    const at = last.start;
    const needsNewline = !/\n[ \t]*$/.test(text.slice(0, at));
    const newText = needsNewline
      ? `\n${indent}  RESIGNAL;\n${indent}`
      : `  RESIGNAL;\n${indent}`;
    fixes.push({
      title: "Add 'RESIGNAL;' to EXIT HANDLER so errors are not silently swallowed",
      kind: 'quickfix',
      isPreferred: !handed,
      edits: [{ start: at, end: at, newText }],
    });
  } else if (last) {
    const bodyRaw = text.slice(body.start, last.end).trim();
    const stmtBody = bodyRaw.endsWith(';') ? bodyRaw : `${bodyRaw};`;
    fixes.push({
      title: "Wrap EXIT HANDLER body in 'BEGIN ... RESIGNAL; END;'",
      kind: 'quickfix',
      isPreferred: !handed,
      edits: [
        {
          start: body.start,
          end: last.end,
          newText: `BEGIN\n${indent}  ${stmtBody}\n${indent}  RESIGNAL;\n${indent}END;`,
        },
      ],
    });
  }

  diagnostics.push({
    ruleId: 'HANA-LINT-001',
    category: 'lint',
    severity: handed ? 'information' : 'warning',
    message: handed
      ? 'The caller gets this error only as a value: the CALL succeeds, and changes made before the error stay unless the handler rolls them back. Add RESIGNAL when the caller must not go on.'
      : "'DECLARE EXIT HANDLER' catches SQL exceptions without propagating them via RESIGNAL/SIGNAL, silently masking failures and partial commits.",
    start: stmt.start,
    end: toks[Math.min(3, toks.length - 1)].end,
    fixes,
  });
}

/** The normalized names of the `WITH` queries of a statement: `<name> [( <columns> )] AS ( <query> )`. */
function withQueryNames(toks: readonly Token[]): Set<string> {
  const names = new Set<string>();
  toks.forEach((t, i) => {
    if (t.type !== 'word' && t.type !== 'qident') return;
    const as = toks[i + 1]?.text === '(' ? findMatchingClose(toks, i + 1) + 1 : i + 1;
    if (as > 0 && isWord(toks[as], 'AS') && toks[as + 1]?.text === '(' && /^(?:SELECT|WITH|\()$/.test(upper(toks[as + 2]))) names.add(normalizeNamePart(t.text));
  });
  return names;
}

/** `true` when the `*` at `star` in the list of the `SELECT` at `select` only stands for columns that the text itself lists. */
function isLocalStar(toks: readonly Token[], select: number, star: number, withQueries: ReadonlySet<string>): boolean {
  const { sources } = readSelect(toks, select).value;
  const qualifier = toks[star - 1]?.text === '.' ? toks[star - 2] : undefined;
  const read = qualifier ? sourcesNamed(sources, normalizeSqlScriptName(qualifier)) : sources;
  return (
    read.length > 0 &&
    read.every(({ variable, query, ref, call }) => variable !== undefined || query !== undefined || (!!ref && !call && ref.schema === undefined && withQueries.has(ref.name)))
  );
}

function checkSelectStar(
  stmt: IndexedStatement,
  text: string,
  ceConvertedRanges: ReadonlyArray<{ start: number; end: number }>,
  diagnostics: AnalyzerDiagnostic[]
): void {
  const toks = stmt.tokens;
  if (ceConvertedRanges.some((r) => stmt.start >= r.start && stmt.end <= r.end)) {
    return;
  }

  let withQueries: ReadonlySet<string> | undefined;
  for (let i = 0; i < toks.length; i++) {
    if (!isWord(toks[i], 'SELECT')) continue;

    // Skip EXISTS (SELECT * ...)
    if (i >= 2 && isWord(toks[i - 2], 'EXISTS') && toks[i - 1].text === '(') {
      continue;
    }

    // Track subquery depth starting at this SELECT until FROM at the same depth
    let depth = 0;
    for (let j = i + 1; j < toks.length; j++) {
      const t = toks[j];
      if (t.text === '(') {
        depth++;
        continue;
      }
      if (t.text === ')') {
        if (depth === 0) break;
        depth--;
        continue;
      }
      if (depth > 0) continue;

      if (isWord(t, 'FROM') || isWord(t, 'INTO') || t.text === ';') break;

      if (t.text === '*') {
        // Make sure it's not multiplication like `a * b` or `COUNT(*)` (`depth > 0` already skipped COUNT(*))
        const prev = toks[j - 1];
        const isProjectionWildcard =
          prev === toks[i] ||
          prev?.text === ',' ||
          prev?.text === '.' ||
          isWord(prev, 'DISTINCT') ||
          isWord(prev, 'ALL');
        if (isProjectionWildcard) {
          if (isLocalStar(toks, i, j, (withQueries ??= withQueryNames(toks)))) continue;
          diagnostics.push({
            ruleId: 'HANA-PERF-004',
            category: 'performance',
            severity: 'warning',
            message:
              "Avoid 'SELECT *' in stored procedures and views. Enumerate explicit columns to reduce column-store materialization and prevent schema-evolution breaks.",
            start: toks[i].start,
            end: t.end,
            fixes: [],
          });
          break;
        }
      }
    }
  }

  // Also check `WITH HINT (...)`
  for (let i = 0; i + 2 < toks.length; i++) {
    if (isWord(toks[i], 'WITH') && isWord(toks[i + 1], 'HINT') && toks[i + 2].text === '(') {
      // Top-level entries of the hint list: `IGNORE_PLAN_CACHE` gets its own message (performance-rules.md HANA-PERF-006)
      let ignoresPlanCache = false;
      for (let j = i + 3, depth = 0; j < toks.length; j++) {
        if (toks[j].text === '(') depth++;
        else if (toks[j].text === ')' && depth-- === 0) break;
        else if (depth === 0 && isWord(toks[j], 'IGNORE_PLAN_CACHE')) ignoresPlanCache = true;
      }
      diagnostics.push({
        ruleId: 'HANA-PERF-006',
        sapCode: 'SAP.USE_OF_WITH_HINT_CLAUSE.INFORMATION',
        category: 'performance',
        severity: 'information',
        message: ignoresPlanCache
          ? 'IGNORE_PLAN_CACHE compiles the statement on every execution and keeps it out of the plan cache. Remove the hint once the analysis is done.'
          : 'WITH HINT clause overrides the SQL optimizer plan selection; verify necessity across HANA upgrades.',
        start: toks[i].start,
        end: toks[i + 2].end,
        fixes: [],
      });
    }
  }

  void text;
}

function checkApplyFilterCalls(
  stmt: IndexedStatement,
  safeVars: ReadonlySet<string>,
  taintedVars: ReadonlySet<string>,
  diagnostics: AnalyzerDiagnostic[]
): void {
  const toks = stmt.tokens;
  for (let i = 0; i + 1 < toks.length; i++) {
    if (!isWord(toks[i], 'APPLY_FILTER') || toks[i + 1].text !== '(') continue;
    const closeIdx = findMatchingClose(toks, i + 1);
    if (closeIdx === -1) continue;
    const args = splitTopLevelCommas(toks.slice(i + 2, closeIdx));
    if (args.length < 2) continue;

    const filterArg = args[1];
    const hasConcat = filterArg.some((t) => t.text === '||');
    const singleVar =
      filterArg.length === 1 && (filterArg[0].type === 'var' || filterArg[0].type === 'word')
        ? filterArg[0].text.toUpperCase()
        : null;
    const isUnvalidatedVar =
      singleVar !== null && (!safeVars.has(singleVar) || taintedVars.has(singleVar));

    if (hasConcat || isUnvalidatedVar) {
      diagnostics.push({
        ruleId: 'HANA-SEC-005',
        sapCode: 'SAP.UNCHECKED_SQL_INJECTION_SAFETY.SECURITY',
        category: 'security',
        severity: 'warning',
        message:
          'Dynamic filter expression in APPLY_FILTER is not checked with IS_SQL_INJECTION_SAFE() or ESCAPE_SINGLE_QUOTES().',
        start: toks[i].start,
        end: toks[closeIdx].end,
        fixes: [],
      });
    }
  }
}

function checkSysBicAndSchemaPrefixes(
  codeTokens: readonly Token[],
  languageId: string,
  platforms: TargetPlatforms | undefined,
  diagnostics: AnalyzerDiagnostic[]
): void {
  if (onlyPlatform(platforms, 'xsc')) return;

  for (let i = 0; i < codeTokens.length; i++) {
    const t = codeTokens[i];
    const unquoted = t.text.replace(/^"|"$/g, '').toUpperCase();

    if (unquoted === '_SYS_BIC' && codeTokens[i + 1]?.text === '.' && codeTokens[i + 2]) {
      const targetTok = codeTokens[i + 2];
      const rawTarget = targetTok.text.replace(/^"|"$/g, '');
      const hdiName = `"${sysBicNameToHdi(rawTarget)}"`;
      const isMixedOrQuoted = t.type === 'qident' || t.type === 'word';
      if (isMixedOrQuoted) {
        diagnostics.push({
          ruleId: 'HANA-MIG-011',
          category: 'migration',
          severity: 'warning',
          message:
            `Hardcoded _SYS_BIC reference '${t.text}.${targetTok.text}' is not schema-agnostic in HDI. Replace with local '${hdiName}' or a synonym.`,
          start: t.start,
          end: targetTok.end,
          fixes: [
            {
              title: `Replace '_SYS_BIC.${targetTok.text}' with '${hdiName}'`,
              kind: 'quickfix',
              isPreferred: true,
              edits: [{ start: t.start, end: targetTok.end, newText: hdiName }],
            },
          ],
        });
      }
      i += 2;
      continue;
    }

    if (
      unquoted === '_SYS_REPO' &&
      (languageId === 'hdbprocedure' || languageId === 'hdbfunction' || languageId === 'hdbview')
    ) {
      diagnostics.push({
        ruleId: 'HANA-MIG-011',
        category: 'migration',
        severity: 'warning',
        message:
          "Reference to '_SYS_REPO' is XS Classic repository-specific and unavailable in HDI containers.",
        start: t.start,
        end: t.end,
        fixes: [],
      });
    }
  }
}

/** The first `SELECT` of a statement that reads a table, view or table function; not one over table variables or `DUMMY` alone. */
function tableQuery(toks: readonly Token[], variables: ReadonlySet<string>): Token | undefined {
  if (!toks.some((t) => isWord(t, 'SELECT'))) return undefined;
  // `FROM lt` without `:` may be a table variable, `FROM c` a `WITH` query
  const local = new Set([...variables, ...withQueryNames(toks)]);
  return toks.find((t, i) => isWord(t, 'SELECT') && readSelect(toks, i).value.sources.some(({ ref }) => ref && ref.name !== 'DUMMY' && !(ref.schema === undefined && local.has(ref.name))));
}

/**
 * The index of the `FROM` of `[<lt> =] SELECT COUNT(*) [[AS] <alias>] [INTO <variable>] FROM :<table variable> [[AS] <alias>]`,
 * which counts all rows; `-1` for any other statement.
 */
function countOfTableVariable(toks: readonly Token[]): number {
  const select = toks[1]?.text === '=' ? 2 : 0;
  if (!isWord(toks[select], 'SELECT') || !isWord(toks[select + 1], 'COUNT') || toks.slice(select + 2, select + 5).map((t) => t.text).join('') !== '(*)') return -1;
  const from = toks.findIndex((t) => isWord(t, 'FROM'));
  if (toks[from + 1]?.type !== 'var' || toks.slice(select + 5, from).some((t) => t.text === ',' || t.text === '(' || isWord(t, 'OVER'))) return -1;
  const rest = toks.slice(from + 2).filter((t) => t.text !== ';' && !isWord(t, 'AS'));
  return rest.length === 0 || (rest.length === 1 && (rest[0].type === 'qident' || rest[0].type === 'word')) ? from : -1;
}

/** The variable scopes of the routines of a text: their bodies, with the declaration section (the LINT rules). */
function routineScopes(headers: readonly ProcedureHeaderInfo[], codeTokens: readonly Token[], text: string): RoutineScope[] {
  return headers.map((h) => ({
    start: codeTokens[h.scopeStartTokenIdx]?.start ?? 0,
    end: codeTokens[h.bodyEndTokenIdx]?.end ?? text.length,
    returnsScalar: h.kind === 'FUNCTION' && h.returnsScalar,
    tableFunction: h.kind === 'FUNCTION' && !h.returnsScalar,
    params: h.params,
  }));
}

/**
 * The sorted results of a SQL / SQLScript text, for the workspace index (workspace-index.md §2.7): views, table
 * function returns and procedure outputs that come from a query with an `ORDER BY`. `viewQuery`: the text is the
 * `query` of a Classic `.hdbview` `[XSC]`. Offsets are those of `text`.
 */
export function sortedResultsOf(text: string, viewQuery = false): SortedResults {
  const codeTokens = tokenize(text).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment' && t.type !== 'raw');
  if (codeTokens.length === 0) return { views: [], returns: [], outputs: [] };
  const headers = findProcedureHeaders(codeTokens, text);
  const statements = extractStatements(codeTokens, new Set(headers.flatMap((h) => h.declarationStarts)));
  const scopes = routineScopes(headers, codeTokens, text);
  return findSortedResults({ text, codeTokens, statements, scopes, viewQuery });
}

/**
 * Analyzes SQL / SQLScript files (`.sql`, `.hdbprocedure`, `.hdbfunction`, `.hdbtablefunction`, `.hdblibrary`, `.hdbview`).
 */
export function analyzeSqlScript(ctx: AnalyzerContext): AnalyzerDiagnostic[] {
  const { text, languageId } = ctx;
  const opts = ctx.options ?? {};
  const checkSec = opts.security ?? true;
  const checkPerf = opts.performance ?? true;
  const checkMig = (opts.migration ?? true) && !onlyPlatform(opts.targetPlatforms, 'xsc');
  const platforms = opts.targetPlatforms;
  // The workspace schema index, for procedures of other files that a `CALL` calls and the types of other files
  // (type-rules.md §6.4, §11.2)
  const callees: CalleeSource | undefined = opts.schemaIndex
    ? { index: opts.schemaIndex, ...(opts.schemaIndexFile !== undefined ? { file: opts.schemaIndexFile } : {}) }
    : undefined;

  const allTokens = tokenize(text);
  const codeTokens = allTokens.filter(
    (t) => t.type !== 'lineComment' && t.type !== 'blockComment' && t.type !== 'raw'
  );
  if (codeTokens.length === 0) return [];

  const diagnostics: AnalyzerDiagnostic[] = [];
  const headers = findProcedureHeaders(codeTokens, text);
  const statements = extractStatements(codeTokens, new Set(headers.flatMap((h) => h.declarationStarts)));
  const arrayVars = declaredArrays(statements);

  // Track sanitized & tainted variables sequentially
  const safeVars = new Set<string>();
  const taintedVars = new Set<string>();
  const ceEntries: Array<{ stmt: IndexedStatement; ceName: string; start: number; end: number; edit: TextEditSpan | null }> = [];
  let hasPlainSqlInFile = false;
  let variableNames: ReadonlySet<string> | undefined;
  let lastExecKind: 'select' | 'exec' | 'other' | null = null;
  const scopes = routineScopes(headers, codeTokens, text);
  /** By loop depth: a `FETCH` of the loop is reported (HANA-PERF-003). */
  const fetchLoops: boolean[] = [];

  for (let stmtIdx = 0; stmtIdx < statements.length; stmtIdx++) {
    const stmt = statements[stmtIdx];
    const toks = stmt.tokens;

    // 1. Track sanitization calls & variable taint
    for (let i = 0; i + 2 < toks.length; i++) {
      if (
        (isWord(toks[i], 'IS_SQL_INJECTION_SAFE') ||
          isWord(toks[i], 'ESCAPE_SINGLE_QUOTES') ||
          isWord(toks[i], 'ESCAPE_DOUBLE_QUOTES')) &&
        toks[i + 1].text === '(' &&
        (toks[i + 2].type === 'var' || toks[i + 2].type === 'word')
      ) {
        safeVars.add(toks[i + 2].text.toUpperCase());
      }
    }
    if (toks.length >= 4 && toks[1].text === '=' && (toks[0].type === 'var' || toks[0].type === 'word')) {
      const lhsName = toks[0].text.toUpperCase();
      const rhsConcat = toks.slice(2).some((t) => t.text === '||');
      if (rhsConcat) taintedVars.add(lhsName);
    }

    // 2. Dynamic SQL & APPLY_FILTER
    const isDynamicExec = isWord(toks[0], 'EXEC') || (isWord(toks[0], 'EXECUTE') && isWord(toks[1], 'IMMEDIATE'));
    if ((checkSec || checkPerf) && isDynamicExec) {
      analyzeDynamicSqlStatement(stmt, text, safeVars, taintedVars, diagnostics, {
        checkSec,
        checkPerf,
        nativeTx: nativeTransactionControl(headers, codeTokens, stmt),
      });
    }

    if (checkSec) {
      checkApplyFilterCalls(stmt, safeVars, taintedVars, diagnostics);
    }

    // 3. Handler rules (HANA-LINT-001)
    if (checkPerf && isWord(toks[0], 'DECLARE') && isWord(toks[1], 'EXIT')) analyzeHandlerStatement(statements, stmtIdx, text, scopes, diagnostics);

    // 4. CE_* operators detection
    let stmtHadCe = false;
    for (let i = 0; i < toks.length; i++) {
      if (toks[i].type !== 'word') continue;
      const fnName = toks[i].text.toUpperCase();
      if (CE_FUNCTIONS.has(fnName) && toks[i + 1]?.text === '(') {
        if (fnName === 'CE_CALC') continue; // CE_CALC lives inside CE_PROJECTION list; handled by parent
        stmtHadCe = true;
        const closeParen = findMatchingClose(toks, i + 1);
        const ceEnd = closeParen !== -1 ? toks[closeParen].end : toks[i].end;
        const edit = buildCeToSqlEdit(stmt, fnName, i + 1, text);
        ceEntries.push({ stmt, ceName: fnName, start: toks[i].start, end: ceEnd, edit });
      }
    }

    // 5. Plain SQL / DML / DDL tracking
    const firstKw = upper(toks[0]);
    const isAssignSql = toks.length >= 3 && toks[1].text === '=' && isWord(toks[2], 'SELECT');
    const isSelect = !stmtHadCe && (firstKw === 'SELECT' || isAssignSql || firstKw === 'WITH');
    const isDml = DML_KEYWORDS.has(firstKw);
    const isDdl = stmt.inProcedureBody && PROCEDURE_DDL_KEYWORDS.has(firstKw);

    if ((isSelect || isDml) && !stmt.inHandler) {
      hasPlainSqlInFile = true;
    }
    if (isDml) {
      if (checkPerf && stmt.loopDepth > 0 && dmlTarget(toks, 0) !== 'variable') {
        diagnostics.push({
          ruleId: 'HANA-PERF-005',
          sapCode: 'SAP.DML_STATEMENTS_IN_LOOPS.PERFORMANCE',
          category: 'performance',
          severity: 'warning',
          message:
            'DML statement inside loop incurs per-iteration runtime stack transitions. Rewrite as bulk set-based DML.',
          start: stmt.start,
          end: toks[0].end,
          fixes: [],
        });
      }
    }

    // HANA-PERF-030 (performance-rules.md §3)
    if (checkPerf && stmt.loopDepth > 0 && !stmt.inHandler && !isDml && !isDynamicExec && !isWord(toks[0], 'DECLARE')) {
      const select = tableQuery(toks, (variableNames ??= new Set(sqlScriptSymbolsOf(text).symbols.map((s) => s.name))));
      if (select) {
        diagnostics.push({
          ruleId: 'HANA-PERF-030',
          category: 'performance',
          severity: 'information',
          message:
            'This query reads a table on every iteration of the loop. Read the rows in one query before the loop, or replace the loop with a join.',
          start: select.start,
          end: select.end,
          fixes: [],
        });
      }
    }

    if (checkPerf && isDdl) {
      diagnostics.push({
        ruleId: 'HANA-PERF-006',
        sapCode: 'SAP.USE_OF_DDL_STATEMENT.INFORMATION',
        category: 'performance',
        severity: 'information',
        message:
          'DDL inside SQLScript procedure blocks parallel statement scheduling and plan caching.',
        start: stmt.start,
        end: toks[0].end,
        fixes: [],
      });
    }

    // 6. Cursor rules (HANA-PERF-003)
    if (checkPerf) {
      fetchLoops.length = Math.min(fetchLoops.length, stmt.loopDepth);
      const firstFetch = isWord(toks[0], 'FETCH') && stmt.loopDepth > 0 && !fetchLoops[stmt.loopDepth - 1];
      if (firstFetch) fetchLoops[stmt.loopDepth - 1] = true;
      if (firstFetch || (isWord(toks[0], 'FOR') && isWord(toks[2], 'AS'))) {
        diagnostics.push({
          ruleId: 'HANA-PERF-003',
          category: 'performance',
          severity: 'warning',
          message:
            'Cursor iteration processes rows sequentially on the SQLScript engine instead of using parallel set-based SQL operators.',
          start: stmt.start,
          end: toks[Math.min(2, toks.length - 1)].end,
          fixes: [],
        });
      }

      // 7. SELECT * and WITH HINT (HANA-PERF-004 / HANA-PERF-006)
      checkSelectStar(stmt, text, [], diagnostics);

      // 8. Suboptimal table var checks: CARDINALITY(:v), SELECT COUNT(*) FROM :v, TRACE(:v) (HANA-PERF-007)
      for (let i = 0; i + 3 < toks.length; i++) {
        if (
          isWord(toks[i], 'CARDINALITY') &&
          toks[i + 1].text === '(' &&
          toks[i + 2].type === 'var' &&
          !arrayVars.has(toks[i + 2].text.slice(1).toUpperCase())
        ) {
          diagnostics.push({
            ruleId: 'HANA-PERF-007',
            category: 'performance',
            severity: 'information',
            message:
              'Prefer IS_EMPTY(:var) for emptiness checks or RECORD_COUNT(:var) for row counts over COUNT(*)/CARDINALITY(:var).',
            start: toks[i].start,
            end: toks[i + 3].end,
            fixes: [
              {
                title: "Replace 'CARDINALITY' with 'RECORD_COUNT'",
                kind: 'quickfix',
                isPreferred: true,
                edits: [{ start: toks[i].start, end: toks[i].end, newText: 'RECORD_COUNT' }],
              },
            ],
          });
        }
        if (isWord(toks[i], 'TRACE') && toks[i + 1].text === '(' && toks[i + 2].type === 'var') {
          const closeIdx = findMatchingClose(toks, i + 1);
          const varName = toks[i + 2].text;
          const edits: TextEditSpan[] = closeIdx !== -1
            ? [{ start: toks[i].start, end: toks[closeIdx].end, newText: `SELECT * FROM ${varName}` }]
            : [];
          diagnostics.push({
            ruleId: 'HANA-PERF-007',
            category: 'performance',
            severity: 'information',
            message:
              'Remove debug TRACE() operator before production deployment (materializes rows to a temporary trace table).',
            start: toks[i].start,
            end: closeIdx !== -1 ? toks[closeIdx].end : toks[i + 3].end,
            fixes: edits.length > 0
              ? [{ title: `Replace 'TRACE(${varName})' with 'SELECT * FROM ${varName}'`, kind: 'quickfix', edits }]
              : [],
          });
        }
      }

      if (isSelect) {
        const fromIdx = countOfTableVariable(toks);
        if (fromIdx !== -1) {
          diagnostics.push({
            ruleId: 'HANA-PERF-007',
            category: 'performance',
            severity: 'information',
            message:
              'Prefer IS_EMPTY(:var) for emptiness checks or RECORD_COUNT(:var) for row counts over COUNT(*)/CARDINALITY(:var).',
            start: stmt.start,
            end: toks[fromIdx + 1].end,
            fixes: [],
          });
        }
      }

      // 9. ::ROWCOUNT after SELECT or dynamic SQL (HANA-LINT-002)
      for (const tok of toks) {
        if (tok.type === 'sysvar' && tok.text.toUpperCase() === '::ROWCOUNT') {
          if (lastExecKind === 'select' || lastExecKind === 'exec') {
            diagnostics.push({
              ruleId: 'HANA-LINT-002',
              sapCode: lastExecKind === 'exec'
                ? 'SAP.ROW_COUNT_AFTER_DYNAMIC_SQL.BEHAVIOR'
                : 'SAP.ROW_COUNT_AFTER_SELECT.BEHAVIOR',
              category: 'lint',
              severity: 'information',
              message: `Use of ::ROWCOUNT after ${lastExecKind === 'exec' ? 'dynamic SQL' : 'SELECT'} may yield unreliable counts.`,
              start: tok.start,
              end: tok.end,
              fixes: [],
            });
          }
        }
      }
    }

    if (isDynamicExec) lastExecKind = 'exec';
    else if (isSelect) lastExecKind = 'select';
    else if (isDml) lastExecKind = 'other';
  }

  // Emit HANA-PERF-001 and HANA-PERF-002 for CE_* calls
  if (checkPerf && ceEntries.length > 0) {
    const ceSeverity: DiagnosticSeverityLevel = onlyPlatform(platforms, 'cloud') ? 'error' : 'warning';
    const allFixes = ceEntries.map((c) => c.edit).filter((e): e is TextEditSpan => e !== null);

    for (const ce of ceEntries) {
      const fixes: CodeFixSuggestion[] = [];
      if (ce.edit) {
        fixes.push({
          title: `Convert '${ce.ceName}' to standard SQL SELECT`,
          kind: 'quickfix',
          isPreferred: true,
          edits: [ce.edit],
        });
      }
      if (allFixes.length > 1) {
        fixes.push({
          title: `Convert all ${allFixes.length} supported CE_* operators to SQL`,
          kind: 'quickfix',
          edits: allFixes,
        });
      }
      diagnostics.push({
        ruleId: 'HANA-PERF-001',
        sapCode: 'SAP.USE_OF_CE_FUNCTIONS.PERFORMANCE',
        category: 'performance',
        severity: ceSeverity,
        tags: ['deprecated'],
        message: `Calculation Engine operator '${ce.ceName}' prevents SQL Optimizer / L-native optimizations and is removed in SAP HANA Cloud. Rewrite using standard SQL.`,
        start: ce.start,
        end: ce.end,
        fixes,
      });
    }

    if (hasPlainSqlInFile) {
      diagnostics.push({
        ruleId: 'HANA-PERF-002',
        sapCode: 'SAP.USE_OF_CE_FUNCTIONS.PERFORMANCE',
        category: 'performance',
        severity: 'warning',
        message:
          'Procedure mixes Calculation Engine (CE_*) operators with standard SQL. This forces intermediate materialization across engines and blocks query inlining.',
        start: ceEntries[0].start,
        end: ceEntries[0].end,
        fixes: allFixes.length > 0
          ? [{
              title: 'Convert all supported CE_* operators in block to standard SQL',
              kind: 'quickfix',
              isPreferred: true,
              edits: allFixes,
            }]
          : [],
      });
    }
  }

  // Procedure / Function header rules (HANA-SEC-003, HANA-SEC-004, HANA-MIG-010, HANA-LINT-002)
  for (const h of headers) {
    if (h.libraryMember) continue;
    const bodyToks = codeTokens.slice(h.bodyStartTokenIdx, h.bodyEndTokenIdx + 1);
    const hasDynSql = bodyToks.some(
      (t, idx) =>
        isWord(t, 'EXEC') ||
        (isWord(t, 'EXECUTE') && isWord(bodyToks[idx + 1], 'IMMEDIATE')) ||
        isWord(t, 'APPLY_FILTER')
    );

    let firedSec003OnOmitted = false;
    if (checkSec && !h.isTableUdf && hasDynSql) {
      if (!h.securityClause || h.securityClause.mode === 'DEFINER') {
        const edits: TextEditSpan[] = h.securityClause
          ? [{ start: h.securityClause.modeStart, end: h.securityClause.modeEnd, newText: 'INVOKER' }]
          : h.insertSecurityAt !== undefined
            ? [{ start: h.insertSecurityAt, end: h.insertSecurityAt, newText: 'SQL SECURITY INVOKER ' }]
            : [];
        if (!h.securityClause) firedSec003OnOmitted = true;
        diagnostics.push({
          ruleId: 'HANA-SEC-003',
          category: 'security',
          severity: 'warning',
          message:
            'Procedure runs with SQL SECURITY DEFINER privileges while executing dynamic SQL. Switch to SQL SECURITY INVOKER to enforce caller authorizations.',
          start: h.securityClause ? h.securityClause.modeStart : h.nameStart,
          end: h.securityClause ? h.securityClause.modeEnd : h.nameEnd,
          fixes: edits.length > 0
            ? [{ title: 'Switch to SQL SECURITY INVOKER', kind: 'quickfix', isPreferred: true, edits }]
            : [],
        });
      }
    }

    if (checkSec && !h.securityClause && !firedSec003OnOmitted) {
      const editsInvoker: TextEditSpan[] = h.insertSecurityAt !== undefined
        ? [{ start: h.insertSecurityAt, end: h.insertSecurityAt, newText: 'SQL SECURITY INVOKER ' }]
        : [];
      const editsDefiner: TextEditSpan[] = h.insertSecurityAt !== undefined
        ? [{ start: h.insertSecurityAt, end: h.insertSecurityAt, newText: 'SQL SECURITY DEFINER ' }]
        : [];
      const fixes: CodeFixSuggestion[] = [];
      if (editsInvoker.length > 0 && !h.isTableUdf) {
        fixes.push({
          title: 'Add SQL SECURITY INVOKER',
          kind: 'quickfix',
          isPreferred: true,
          edits: editsInvoker,
        });
      }
      if (editsDefiner.length > 0) {
        fixes.push({
          title: 'Add SQL SECURITY DEFINER',
          kind: 'quickfix',
          isPreferred: h.isTableUdf,
          edits: editsDefiner,
        });
      }
      diagnostics.push({
        ruleId: 'HANA-SEC-004',
        category: 'security',
        severity: 'information',
        message:
          'SQL SECURITY mode is omitted; SAP HANA defaults to DEFINER. Declare SQL SECURITY INVOKER or SQL SECURITY DEFINER explicitly.',
        start: h.nameStart,
        end: h.nameEnd,
        fixes,
      });
    }

    if (
      checkMig &&
      h.defaultSchemaSpan &&
      (languageId === 'hdbprocedure' ||
        languageId === 'hdbfunction' ||
        languageId === 'hdbtablefunction' ||
        languageId === 'hdbscalarfunction' ||
        !targetsPlatform(platforms, 'xsc'))
    ) {
      diagnostics.push({
        ruleId: 'HANA-MIG-010',
        category: 'migration',
        severity: 'warning',
        message:
          "'DEFAULT SCHEMA' is disallowed in schema-agnostic HDI deployments. Remove DEFAULT SCHEMA and rely on the HDI container schema.",
        start: h.defaultSchemaSpan.start,
        end: h.defaultSchemaSpan.end,
        fixes: [
          {
            title: 'Remove DEFAULT SCHEMA clause for HDI compatibility',
            kind: 'quickfix',
            isPreferred: true,
            edits: [{ ...h.defaultSchemaSpan.removal, newText: '' }],
          },
        ],
      });
    }

    const commit = checkPerf && h.kind === 'PROCEDURE' ? unhandledCommit(codeTokens, h.scopeStartTokenIdx, h.bodyStartTokenIdx, h.bodyEndTokenIdx) : undefined;
    if (commit) {
      diagnostics.push({
        ruleId: 'HANA-LINT-002',
        category: 'lint',
        severity: 'information',
        message:
          'An error after this COMMIT leaves the work of the procedure half done: the rollback does not undo what is committed. Declare an EXIT HANDLER FOR SQLEXCEPTION, or commit once at the end.',
        start: commit.start,
        end: commit.end,
        fixes: [],
      });
    }
  }

  // HANA-PERF-007 .. 019, HANA-LINT-003 .. 007 (performance-rules.md §3, §4)
  if (checkPerf) {
    // HANA-LINT-004 and 007 read the parameter a `CALL` argument binds (type-rules.md §11.2), resolved on first use.
    let callArgs: Callees | undefined;
    const callParameterMode = (offset: number): RoutineParam['mode'] | undefined =>
      (callArgs ??= calleesOf(sqlScriptSymbolsOf(text), callees)).parameterAt(offset)?.mode;
    // HANA-PERF-013 reads the type of a converted column, resolved on first use.
    let typeOfColumn: ReturnType<typeof columnTypeReader> | undefined;
    const columnType: PerfContext['columnType'] = (...name) => (typeOfColumn ??= columnTypeReader(text, callees))(...name);
    analyzeSqlPerformance({ text, codeTokens, statements, scopes, callParameterMode, columnType }, diagnostics);
    // HANA-PERF-020, HANA-LINT-009 (performance-rules.md §3, §4), with the sorted sources of other files
    analyzeRowOrder(
      { text, codeTokens, statements, scopes, viewQuery: ctx.embeddedQuery === 'view', ...(callees ? { source: callees } : {}) },
      diagnostics
    );
    const queries = joinQueries(text, statements, callees);
    // HANA-PERF-023 (performance-rules.md §3)
    analyzeCrossProducts(queries, diagnostics);
    // HANA-PERF-024 (performance-rules.md §3)
    checkImplicitConversions(text, statements, queries, platforms, diagnostics, callees);
    // HANA-PERF-025 .. 027 (performance-rules.md §3)
    analyzeJoinPlans(queries, diagnostics);
    // HANA-LINT-008 (performance-rules.md §4)
    checkVariableColon(text, opts.variableColon ?? 'sql', diagnostics, callees);
    // HANA-LINT-011 (performance-rules.md §4)
    checkNullComparisons(text, codeTokens, diagnostics);
    // HANA-LINT-012 (performance-rules.md §4)
    checkMissingWhere(text, codeTokens, diagnostics);
  }

  // HANA-LINT-401 .. 429 (type-rules.md §1 item 3: with `syntax`)
  if (opts.syntax ?? true) {
    checkReadOnlyWrites(text, diagnostics, callees);
    checkDeclarations(text, platforms, diagnostics, callees);
    checkValueKinds(text, platforms, diagnostics, callees);
    checkLiteralValues(text, platforms, diagnostics, callees);
    checkCallArguments(text, platforms, diagnostics, callees, (languageId === 'hanasql' || languageId === 'sql') && !ctx.embeddedQuery);
    checkFunctionArguments(text, platforms, diagnostics, callees);
    checkTableInserts(text, platforms, diagnostics, callees);
    checkTypeNames(text, diagnostics, callees);
    checkReturnedColumns(text, diagnostics, callees);
    checkColumnNames(text, platforms, diagnostics, callees);
    checkFunctionCallArguments(text, platforms, diagnostics, callees);
    checkTypeSizes(text, platforms, diagnostics);
    checkDuplicateNames(text, diagnostics, ctx.embeddedQuery === 'view');
    checkForeignKeys(text, diagnostics, callees);
    checkTableLimits(text, platforms, diagnostics, (languageId === 'hanasql' || languageId === 'sql') && !ctx.embeddedQuery);
    checkNameLengths(text, platforms, diagnostics);
    checkCursors(text, diagnostics);
    // SAP HANA Cloud has no confirmed types (docs/specs/diagnostics/type-rules.md §30, §31)
    if (!onlyPlatform(platforms, 'cloud')) {
      const operands = new TypedOperands(text, platformSet(platforms), callees);
      checkTypeComparisons(operands, diagnostics);
      checkTypeCalculations(operands, diagnostics);
    }
    // after the rules that report a typed literal as a value of the wrong type
    checkTypedLiterals(text, platforms, diagnostics, callees);
  }

  // what the catalog of the connected database adds (docs/specs/connectivity/editor-catalog.md §7)
  if (opts.database) {
    if (checkPerf) checkDatabaseCrossProducts(text, statements, diagnostics, opts.database, opts.schemaIndexFile);
    if (opts.syntax ?? true) checkDatabaseColumns(text, platforms, diagnostics, opts.database, opts.schemaIndexFile);
  }

  if (checkMig) {
    checkSysBicAndSchemaPrefixes(codeTokens, languageId, platforms, diagnostics);
    // HANA-MIG-030 (migration-xsc-to-hdi.md §4): only when `cloud` is a target
    checkRProcedures(text, platforms, diagnostics);
  }

  return diagnostics;
}
