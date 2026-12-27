/**
 * Block snippets of SQL completion `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: SQLScript control blocks,
 * declarations and handlers, and a few multi-clause SQL statements and expressions, each offered only where its
 * code is valid.
 *
 * Spec: `docs/specs/diagnostics/sql-intellisense.md` §9. Pure, no `vscode` import.
 */
import { type CaseMode } from '../formatter/options';
import { type Token } from '../formatter/tokenizer';
import { sqlScriptSymbolsOf } from '../analyzer/sqlscript-rename';
import { isInResolvedRoutine, sqlScriptSymbolBefore, sqlScriptSymbolsAt } from '../analyzer/sqlscript-symbols';
import { endsBlockModifier, isLabelAt } from '../analyzer/sql-statements';
import { COMPOUND_BOUNDARY_PREV_WORDS, END_SUFFIXES } from '../analyzer/keyword-sets';

/**
 * Where a snippet may be offered (§9.2):
 * - `statement`: statement start in a SQLScript body, after the declarations and handlers or anywhere;
 * - `declaration`: statement start in a SQLScript body while the block still takes declarations;
 * - `handler`: statement start in a SQLScript body while the block still takes handlers;
 * - `sql`: statement start in a SQLScript body or at the top level of a SQL script;
 * - `top`: statement start at the top level of a SQL script only;
 * - `expression`: anywhere else an expression can be written.
 */
export type BlockSnippetContext = 'statement' | 'declaration' | 'handler' | 'sql' | 'top' | 'expression';

export interface BlockSnippet {
  /** Label with keywords in upper case; `…` stands for the parts the user fills in. */
  readonly label: string;
  /** First word of `body`: the typed prefix must start it. */
  readonly trigger: string;
  readonly context: BlockSnippetContext;
  /** VS Code snippet text: one tab per indent level, keywords in upper case. */
  readonly body: string;
  /** The bodies that declare the variable of the snippet, where the variable `name` is not visible (§9.1, _Choices_). */
  readonly declares?: {
    readonly name: string;
    /** Where the block still takes declarations. */
    readonly inDeclarations: string;
    /** After its handlers or statements. */
    readonly inStatements: string;
  };
  /** One sentence of our own shown under the preview. */
  readonly note: string;
}

/** The snippets, in the order completion lists them (§9.1). */
export const BLOCK_SNIPPETS: readonly BlockSnippet[] = [
  {
    label: 'IF … END IF',
    trigger: 'IF',
    context: 'statement',
    body: 'IF ${1:bool_expr} THEN\n\t$0\nEND IF;',
    note: 'Runs the statements only when the condition is true.',
  },
  {
    label: 'IF … ELSE',
    trigger: 'IF',
    context: 'statement',
    body: 'IF ${1:bool_expr} THEN\n\t$2\nELSE\n\t$0\nEND IF;',
    note: 'Two branches: the first when the condition is true, the other otherwise.',
  },
  {
    label: 'IF … ELSEIF',
    trigger: 'IF',
    context: 'statement',
    body: 'IF ${1:bool_expr} THEN\n\t$2\nELSEIF ${3:bool_expr} THEN\n\t$0\nEND IF;',
    note: 'A second condition is tested only when the first is not true. SQLScript writes `ELSEIF` as one word.',
  },
  {
    label: 'IF … ELSEIF … ELSE',
    trigger: 'IF',
    context: 'statement',
    body: 'IF ${1:bool_expr} THEN\n\t$2\nELSEIF ${3:bool_expr} THEN\n\t$4\nELSE\n\t$0\nEND IF;',
    note: 'Add more `ELSEIF` branches as needed; `ELSE` must stay last.',
  },
  {
    label: 'WHILE … END WHILE',
    trigger: 'WHILE',
    context: 'statement',
    body: 'WHILE ${1:bool_expr} DO\n\t$0\nEND WHILE;',
    note: 'Repeats the body as long as the condition is true; it is tested before each pass.',
  },
  {
    label: 'FOR … IN … END FOR',
    trigger: 'FOR',
    context: 'statement',
    body: 'FOR ${1:i} IN ${2:1}..${3:10} DO\n\t$0\nEND FOR;',
    declares: {
      name: 'I',
      inDeclarations: 'DECLARE ${1:i} INTEGER;\nFOR ${1:i} IN ${2:1}..${3:10} DO\n\t$0\nEND FOR;',
      inStatements: 'BEGIN\n\tDECLARE ${1:i} INTEGER;\n\tFOR ${1:i} IN ${2:1}..${3:10} DO\n\t\t$0\n\tEND FOR;\nEND;',
    },
    note: 'Counts the loop variable up by one from the first bound to the second. `REVERSE` before the first bound counts down. The variable needs a declaration, which stands before the first statement of a block.',
  },
  {
    label: 'FOR … AS cursor',
    trigger: 'FOR',
    context: 'statement',
    body: 'FOR ${1:r} AS ${2:cursor_name} DO\n\t$0\nEND FOR;',
    note: 'Opens the cursor, binds each row to the loop variable (`r.<column>`) and closes the cursor at the end.',
  },
  {
    label: 'LOOP … END LOOP',
    trigger: 'LOOP',
    context: 'statement',
    body: 'LOOP\n\tIF ${1:bool_expr} THEN\n\t\tBREAK;\n\tEND IF;\n\t$0\nEND LOOP;',
    note: 'A loop without a condition of its own: it ends only by `BREAK` or `RETURN`, so the exit test comes with it.',
  },
  {
    label: 'BEGIN … END',
    trigger: 'BEGIN',
    context: 'statement',
    body: 'BEGIN\n\t$0\nEND;',
    note: 'A nested block: its declarations and handlers are visible only inside it.',
  },
  {
    label: 'BEGIN AUTONOMOUS TRANSACTION … END',
    trigger: 'BEGIN',
    context: 'statement',
    body: 'BEGIN AUTONOMOUS TRANSACTION\n\t$0\nEND;',
    note: 'Runs in a transaction of its own, committed at `END` whatever the calling transaction does later.',
  },
  {
    label: 'BEGIN PARALLEL EXECUTION … END',
    trigger: 'BEGIN',
    context: 'statement',
    body: 'BEGIN PARALLEL EXECUTION\n\t$0\nEND;',
    note: 'The statements run in parallel. Only DML on column tables is allowed inside.',
  },
  {
    label: 'DECLARE CURSOR … FOR SELECT',
    trigger: 'DECLARE',
    context: 'declaration',
    body: 'DECLARE CURSOR ${1:cursor_name} FOR\nSELECT ${2:column_name}\nFROM ${3:table_name};$0',
    note: 'Offered while the block still takes declarations. Read it with `FOR … AS cursor`.',
  },
  {
    label: 'DECLARE … CONDITION',
    trigger: 'DECLARE',
    context: 'declaration',
    body: 'DECLARE ${1:my_condition} CONDITION FOR SQL_ERROR_CODE ${2:10000};$0',
    note: 'Names an error code. A user-defined code is between 10000 and 19999.',
  },
  {
    label: 'DECLARE EXIT HANDLER … BEGIN … END',
    trigger: 'DECLARE',
    context: 'handler',
    body: 'DECLARE EXIT HANDLER FOR ${1:SQLEXCEPTION}\nBEGIN\n\t$0\n\tRESIGNAL;\nEND;',
    note: 'After the handler body runs, the block that declares it is left. `RESIGNAL` passes the error on to the caller; remove it only to swallow the error on purpose.',
  },
  {
    label: 'DECLARE CONTINUE HANDLER … BEGIN … END',
    trigger: 'DECLARE',
    context: 'handler',
    body: 'DECLARE CONTINUE HANDLER FOR ${1:SQLEXCEPTION}\nBEGIN\n\t$0\nEND;',
    note: 'After the handler body runs, execution goes on with the statement after the one that failed.',
  },
  {
    label: 'SIGNAL … SET MESSAGE_TEXT',
    trigger: 'SIGNAL',
    context: 'statement',
    body: "SIGNAL ${1:my_condition} SET MESSAGE_TEXT = '${2:message}';$0",
    note: 'Raises a user-defined condition, or `SQL_ERROR_CODE <n>`, with a message.',
  },
  {
    label: 'MERGE INTO … USING',
    trigger: 'MERGE',
    context: 'sql',
    body:
      'MERGE INTO ${1:target_table} AS t\n' +
      'USING ${2:source_table} AS s\n' +
      'ON ${3:t.id = s.id}\n' +
      'WHEN MATCHED THEN UPDATE SET ${4:t.val = s.val}\n' +
      'WHEN NOT MATCHED THEN INSERT VALUES (${5:s.id, s.val});$0',
    note: 'Updates the rows that match and inserts the others. Either `WHEN` clause can be dropped.',
  },
  {
    label: 'WITH … AS (…) SELECT',
    trigger: 'WITH',
    context: 'sql',
    body: 'WITH ${1:q} AS (\n\tSELECT ${2:column_name}\n\tFROM ${3:table_name}\n)\nSELECT ${4:column_name}\nFROM ${1:q};$0',
    note: 'Names a subquery for the statement that follows.',
  },
  {
    label: 'DO BEGIN … END',
    trigger: 'DO',
    context: 'top',
    body: 'DO BEGIN\n\t$0\nEND;',
    note: 'An anonymous block: runs SQLScript once without creating a procedure.',
  },
  {
    label: 'CASE WHEN … END',
    trigger: 'CASE',
    context: 'expression',
    body: 'CASE\n\tWHEN ${1:bool_expr} THEN ${2:then_value}\n\tELSE ${3:else_value}\nEND$0',
    note: 'An expression: the value of the first `WHEN` whose condition is true. SQLScript has no `CASE` statement.',
  },
  {
    label: 'CASE … WHEN … END',
    trigger: 'CASE',
    context: 'expression',
    body: 'CASE ${1:expr}\n\tWHEN ${2:match_value} THEN ${3:then_value}\n\tELSE ${4:else_value}\nEND$0',
    note: 'An expression: compares one value with each `WHEN`. SQLScript has no `CASE` statement.',
  },
];

// ---- context ------------------------------------------------------------------------------------------------

type FrameKind = 'begin' | 'if' | 'while' | 'for' | 'loop' | 'case' | 'paren';

interface Frame {
  readonly kind: FrameKind;
  /** Offset of the opening token. */
  readonly start: number;
  /** Part of the block's statement list reached so far (syntax-rules.md `HANA-SYN-028` order). */
  part: 'declarations' | 'handlers' | 'statements';
}

/** Where the cursor stands, as far as block snippets care (§9.2). */
export interface BlockSnippetPosition {
  /** At the start of a statement. */
  readonly statementStart: boolean;
  /** Inside the body of a SQLScript routine or `DO` block. */
  readonly inBody: boolean;
  /** Outside every block and parenthesis. */
  readonly topLevel: boolean;
  /** The part of the innermost block's statement list the cursor is in. */
  readonly part: Frame['part'];
  /** The token before the cursor is `END` (or `END IF`, `END FOR`, ...). */
  readonly afterEnd: boolean;
}

const word = (t: Token | undefined): string => (t?.type === 'word' ? t.text.toUpperCase() : '');

const BLOCK_FRAMES: ReadonlySet<FrameKind> = new Set<FrameKind>(['begin', 'if', 'while', 'for', 'loop']);

/**
 * The body of `snippet` for the position `pos` in `text`, where the word being typed is `[wordStart, wordEnd)`: a snippet
 * with a variable declares it unless the variable is visible there (§9.1).
 */
export function blockSnippetBody(snippet: BlockSnippet, pos: BlockSnippetPosition, text: string, wordStart: number, wordEnd: number): string {
  const { declares } = snippet;
  if (!declares) return snippet.body;
  // the table that `blockSnippetPosition` has read; a routine still being typed ends with its last token, before the cursor
  const table = sqlScriptSymbolsOf(text);
  const symbol = isInResolvedRoutine(table, wordStart)
    ? sqlScriptSymbolBefore(table, declares.name, wordStart)
    : sqlScriptSymbolsAt(text, wordStart, wordEnd)?.symbols.find((s) => s.name === declares.name);
  if (symbol && /^(?:variable|parameter|header-declaration)$/.test(symbol.kind)) return snippet.body;
  return pos.part === 'declarations' ? declares.inDeclarations : declares.inStatements;
}

/**
 * Reads the code tokens before `wordStart` (the start of the word being typed) and tells where the cursor stands.
 * The walk follows blocks, `CASE` and parentheses only; it does not check the code, so it also works on code that
 * is still being typed.
 */
export function blockSnippetPosition(text: string, wordStart: number): BlockSnippetPosition {
  const table = sqlScriptSymbolsOf(text);
  const T = table.tokens.filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment' && t.end <= wordStart);
  const frames: Frame[] = [];
  const top = (): Frame | undefined => frames[frames.length - 1];

  /** Tells whether `T[i]` (or the cursor, for `i === T.length`) starts a statement. */
  const startsStatement = (i: number): boolean => {
    const f = top();
    if (f && !BLOCK_FRAMES.has(f.kind)) return false;
    if (i === 0) return true;
    const prev = T[i - 1];
    if (prev.text === ';') return true;
    const p = word(prev);
    if (endsBlockModifier(T, i - 1) || isLabelAt(T, i - 2)) return true;
    if (!COMPOUND_BOUNDARY_PREV_WORDS.has(p) || p === 'ELSEIF') return false;
    // `DO` starts a loop body; at the top level it is the anonymous block's `DO`.
    if (p === 'DO') return f?.kind === 'while' || f?.kind === 'for';
    if (p === 'THEN' || p === 'ELSE') return f?.kind === 'if';
    if (p === 'LOOP') return f?.kind === 'loop';
    return true;
  };

  for (let i = 0; i < T.length; i++) {
    const t = T[i];
    if (t.text === '(') {
      frames.push({ kind: 'paren', start: t.start, part: 'statements' });
      continue;
    }
    if (t.text === ')') {
      while (frames.length > 0 && frames.pop()?.kind !== 'paren');
      continue;
    }
    const w = word(t);
    if (!w) continue;
    if (w === 'END') {
      const closed = frames.pop();
      if (closed?.kind === 'paren') frames.push(closed);
      if (END_SUFFIXES.has(word(T[i + 1]))) i++;
      continue;
    }
    if (w === 'BEGIN') {
      // A nested block is a statement of its parent; a routine, `DO` or handler body is not.
      const parent = top();
      if (parent && startsStatement(i)) parent.part = 'statements';
      frames.push({ kind: 'begin', start: t.start, part: 'declarations' });
      continue;
    }
    if (w === 'CASE') {
      frames.push({ kind: 'case', start: t.start, part: 'statements' });
      continue;
    }
    const f = top();
    if ((w === 'ELSE' || w === 'ELSEIF') && f?.kind === 'if') {
      f.part = 'declarations';
      continue;
    }
    if (!startsStatement(i) || endsBlockModifier(T, i + 1)) continue;
    if (w === 'IF' || w === 'WHILE' || w === 'FOR' || w === 'LOOP') {
      if (f) f.part = 'statements';
      frames.push({ kind: w.toLowerCase() as FrameKind, start: t.start, part: 'declarations' });
      continue;
    }
    if (!f) continue;
    if (w === 'DECLARE') {
      const kind = word(T[i + 1]);
      const isHandler = (kind === 'EXIT' || kind === 'CONTINUE') && word(T[i + 2]) === 'HANDLER';
      if (isHandler && f.part === 'declarations') f.part = 'handlers';
      continue;
    }
    f.part = 'statements';
  }

  const bodyStarts = new Set(table.routines.map((r) => r.bodyStart));
  const prev = T[T.length - 1];
  const afterEnd =
    word(prev) === 'END' || (END_SUFFIXES.has(word(prev)) && word(T[T.length - 2]) === 'END');
  return {
    statementStart: startsStatement(T.length),
    inBody: frames.some((f) => f.kind === 'begin' && bodyStarts.has(f.start)),
    topLevel: frames.length === 0,
    part: top()?.part ?? 'statements',
    afterEnd,
  };
}

/** Tells whether `snippet` may be offered at `pos` (§9.2). `topLevelStatements` is false for artifact files. */
export function isBlockSnippetAllowed(
  snippet: BlockSnippet,
  pos: BlockSnippetPosition,
  topLevelStatements: boolean
): boolean {
  if (pos.afterEnd) return false;
  const inBodyStatement = pos.statementStart && pos.inBody;
  const atTop = pos.statementStart && pos.topLevel && topLevelStatements;
  switch (snippet.context) {
    case 'statement':
      return inBodyStatement;
    case 'declaration':
      return inBodyStatement && pos.part === 'declarations';
    case 'handler':
      return inBodyStatement && pos.part !== 'statements';
    case 'sql':
      return inBodyStatement || atTop;
    case 'top':
      return atTop;
    case 'expression':
      return !pos.statementStart;
  }
}

// ---- text ---------------------------------------------------------------------------------------------------

const TEMPLATE_PART_RE = /'[^']*'|\b[A-Z][A-Z_]*\b/g;

/**
 * Applies the keyword case to the upper-case words of `template` (keywords: placeholder names are lower case),
 * leaving string literals alone. `preserve` keeps the canonical upper case, as for keyword completion (§2.3).
 */
export function caseBlockSnippet(template: string, mode: CaseMode | undefined): string {
  if (mode !== 'lower') return template;
  return template.replace(TEMPLATE_PART_RE, (m) => (m.startsWith("'") ? m : m.toLowerCase()));
}

/**
 * The snippet body as inserted: every placeholder has its default text, every choice its first value, the tab stops are
 * removed and `\$` is `$` (§9.3 preview).
 */
export function previewBlockSnippet(body: string): string {
  return body
    .replace(/\$\{\d+:([^}]*)\}/g, '$1')
    .replace(/\$\{\d+\|([^,|]*)[^|]*\|\}/g, '$1')
    .replace(/\$\d+/g, '')
    .replace(/\\\$/g, '$');
}
