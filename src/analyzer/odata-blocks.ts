/**
 * The blocks and keywords of an `.xsodata` file `[XSC]` `[XSA]` (docs/specs/diagnostics/syntax-rules.md):
 * - `HANA-SYN-047`: `service`, `annotations`, `settings` stand in this order, each once, and no `;` stands without an
 *   entry (grammars/xsodata.md §5.1);
 * - `HANA-SYN-021`: the keywords are case-sensitive, and `etag` is none (§3.2).
 */
import type { AnalyzerDiagnostic, CodeFixSuggestion, TextEditSpan } from './types';

/** A token of the file; comments are left out. */
interface Token {
  readonly kind: string;
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

type BlockName = 'service' | 'annotations' | 'settings';

interface Block {
  readonly name: BlockName;
  readonly word: Token;
  /** After the `}`. */
  readonly end: number;
  /** The block that it stands in; none at the top level. */
  readonly parent?: BlockName;
  /** The `;` tokens after the block; inside of another one, only the first. */
  readonly semicolons: readonly Token[];
}

interface Blocks {
  readonly top: readonly Block[];
  readonly nested: readonly Block[];
  /** The `;` tokens before the first block. */
  readonly leading: readonly Token[];
  /** The `;` tokens inside of a block that end no entry. */
  readonly stray: readonly Token[];
}

const BLOCK_NAMES: ReadonlySet<string> = new Set<BlockName>(['service', 'annotations', 'settings']);

function blockName(token: Token | undefined): BlockName | undefined {
  const name = token?.kind === 'word' ? token.text.toLowerCase() : '';
  return BLOCK_NAMES.has(name) ? (name as BlockName) : undefined;
}

/** The index of the `}` for the `{` at `open`; the brackets of the text are balanced. */
function closingBrace(tokens: readonly Token[], open: number): number {
  let depth = 0;
  for (let i = open; i < tokens.length; i++) {
    if (tokens[i].text === '{') depth++;
    else if (tokens[i].text === '}' && --depth === 0) return i;
  }
  return tokens.length - 1;
}

/** The blocks up to the first token that belongs to none: from there on, the text is not known well enough. */
function readBlocks(tokens: readonly Token[]): Blocks {
  const top: Block[] = [];
  const nested: Block[] = [];
  const leading: Token[] = [];
  const stray: Token[] = [];
  let i = 0;
  for (; tokens[i]?.text === ';'; i++) leading.push(tokens[i]);
  while (i < tokens.length) {
    const word = tokens[i];
    const name = blockName(word);
    const namespace = name === 'service' && tokens[i + 1]?.text.toLowerCase() === 'namespace' && tokens[i + 2]?.kind === 'string';
    const open = i + (namespace ? 3 : 1);
    if (!name || tokens[open]?.text !== '{') break;
    const close = closingBrace(tokens, open);
    for (let k = open + 1; k < close; k++) {
      const inner = blockName(tokens[k]);
      if (tokens[k].text === '{') k = closingBrace(tokens, k);
      else if (tokens[k].text === ';' && (k === open + 1 || tokens[k - 1].text === ';')) stray.push(tokens[k]);
      else if (inner && inner !== 'service' && tokens[k + 1]?.text === '{') {
        const last = closingBrace(tokens, k + 1);
        const next = tokens[last + 1];
        nested.push({ name: inner, word: tokens[k], end: tokens[last].end, parent: name, semicolons: next?.text === ';' ? [next] : [] });
        k = last;
      }
    }
    const semicolons: Token[] = [];
    for (i = close + 1; tokens[i]?.text === ';'; i++) semicolons.push(tokens[i]);
    top.push({ name, word, end: tokens[close].end, semicolons });
  }
  return { top, nested, leading, stray };
}

/** The end of the spaces and tabs from `at` on. */
function skipSpaces(text: string, at: number): number {
  while (text[at] === ' ' || text[at] === '\t') at++;
  return at;
}

const atLineEnd = (text: string, at: number): boolean => at >= text.length || text[at] === '\n' || text.startsWith('\r\n', at);

/**
 * Removes `start` ... `end`. A span with lines of its own goes with them and with the blank lines before it, and the line
 * break after it stays, so that a line comment before it never takes in what follows.
 */
function removal(text: string, start: number, end: number): TextEditSpan {
  const after = skipSpaces(text, end);
  let before = start;
  while (before > 0 && /[ \t]/.test(text[before - 1])) before--;
  const startsLine = before === 0 || text[before - 1] === '\n';
  if (!startsLine) return { start: before, end, newText: '' };
  if (!atLineEnd(text, after)) return { start, end: after, newText: '' };
  if (before === 0) return { start: 0, end: after + /^\s*/.exec(text.slice(after))![0].length, newText: '' };
  while (before > 0 && /\s/.test(text[before - 1])) before--;
  const blankLines = text[before - 1] === '{' ? /^(?:\r?\n[ \t]*)*(?=\r?\n)/.exec(text.slice(after))![0].length : 0;
  return { start: before, end: after + blankLines, newText: '' };
}

/** Where a block can follow the one that ends at `end`: after its `;` and the comments on the same line. */
function placeAfter(text: string, end: number): number {
  for (let at = end; ; ) {
    const next = skipSpaces(text, at);
    if (text[next] === ';') at = next + 1;
    else if (text.startsWith('//', next) || text.startsWith('--', next)) {
      const lineEnd = text.indexOf('\n', next);
      if (lineEnd < 0) return text.length;
      return text[lineEnd - 1] === '\r' ? lineEnd - 1 : lineEnd;
    } else if (text.startsWith('/*', next)) {
      const close = text.indexOf('*/', next) + 2;
      if (text.slice(next, close).includes('\n')) return at;
      at = close;
    } else return at;
  }
}

/** Moves `block`, without its `;`, behind the block that ends at `target`. Comments around it stay where they are. */
function move(text: string, title: string, block: Block, target: number): CodeFixSuggestion {
  const { word, end, semicolons } = block;
  const lineStart = text.lastIndexOf('\n', word.start - 1) + 1;
  const indent = text.slice(lineStart, skipSpaces(text, lineStart));
  const lines = text.slice(word.start, end).split('\n');
  const moved = lines.map((line, i) => (i > 0 && line.startsWith(indent) ? line.slice(indent.length) : line)).join('\n');

  const at = placeAfter(text, target);
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const insertion = { start: at, end: at, newText: (atLineEnd(text, skipSpaces(text, at)) ? eol + eol : ' ') + moved };

  // the `;` go too, without the comments before them
  let last = end;
  const removals: TextEditSpan[] = [];
  for (const semicolon of semicolons) {
    if (text.slice(last, semicolon.start).trim() === '') last = semicolon.end;
    else removals.push(removal(text, semicolon.start, semicolon.end));
  }
  removals.unshift(removal(text, word.start, last));
  return { title, kind: 'quickfix', isPreferred: true, edits: [insertion, ...removals] };
}

function finding(ruleId: string, message: string, token: Token, fixes: readonly CodeFixSuggestion[]): AnalyzerDiagnostic {
  return { ruleId, category: 'syntax', severity: 'error', message, start: token.start, end: token.end, fixes };
}

/** `HANA-SYN-047` in the tokens of `text`, whose strings, comments and brackets are all closed. */
export function checkODataBlocks(text: string, tokens: readonly Token[]): AnalyzerDiagnostic[] {
  const { top, nested, leading, stray } = readBlocks(tokens);
  const service = top.find((b) => b.name === 'service');
  if (!service) return [];
  const follows = (name: BlockName): Block | undefined => top.find((b) => b.name === name && b.end > service.end);
  const [annotations, settings] = [follows('annotations'), follows('settings')];
  const all = [...top, ...nested];
  const out: AnalyzerDiagnostic[] = [];
  const report = (message: string, token: Token, ...fixes: CodeFixSuggestion[]): void => void out.push(finding('HANA-SYN-047', message, token, fixes));

  /** Where `block` stands when that is wrong. */
  const misplaced = (block: Block): string | undefined => {
    if (block.parent) return block.parent === 'service' ? 'inside of the service' : `inside of the '${block.parent}' block`;
    return block.name !== 'service' && block.end < service.end ? 'before the service' : undefined;
  };
  const placed = new Set<BlockName>();
  for (const block of all) {
    const { name, word } = block;
    // of two blocks with one name, no move makes the file valid
    const only = all.filter((b) => b.name === name).length === 1;
    const place = misplaced(block);
    if (place) {
      const target = (name === 'settings' && annotations) || service;
      report(`The '${name}' block cannot stand ${place}. It follows the 'service' block.`, word, ...(only ? [move(text, `Move '${name}' after the service`, block, target.end)] : []));
    } else if (name === 'annotations' && settings && settings.end < block.end) {
      report("The 'annotations' block cannot follow the 'settings' block. It stands before it.", word, ...(only ? [move(text, "Move 'annotations' before 'settings'", block, service.end)] : []));
    } else if (placed.has(name)) report(`The file has a second '${name}' block. Only one can stand.`, word);
    else placed.add(name);
  }

  const remove = (message: string, { start, end }: Token): void =>
    report(message, { kind: '', text: ';', start, end }, { title: "Remove ';'", kind: 'quickfix', isPreferred: true, edits: [removal(text, start, end)] });
  for (const semicolon of leading) remove("No ';' can stand before the first block.", semicolon);
  for (const block of top) for (const semicolon of block.semicolons) remove(`No ';' can follow the '${block.name}' block.`, semicolon);
  for (const semicolon of stray) remove("No ';' can stand without an entry before it.", semicolon);
  return out.sort((a, b) => a.start - b.start);
}

/** The keywords that SAP HANA and `@sap/xsodata` take in this letter case only. */
const KEYWORDS: ReadonlyMap<string, string> = new Map(
  (
    'service namespace entity as with without key keys generate local concurrencytoken navigates from association principal dependent ' +
    'multiplicity over referential constraint storage no on aggregates always of parameters via and results property create update delete ' +
    'using events before after precommit postcommit forbidden annotations enable settings support null content metadata cache-control ' +
    'hints limits max_records max_expanded_records OData4SAP SUM AVG MIN MAX COUNT retain order expand global temporary table scopes read debug ' +
    'admindata add skip created modified by at max_body_size noDimensionAnnoOnTextProperty'
  )
    .split(' ')
    .map((word) => [word.toLowerCase(), word])
);

/** The guides call the concept so, but neither platform has the word (§3.2). */
const MISTAKES: ReadonlyMap<string, string> = new Map([['etag', 'concurrencytoken']]);

/** `HANA-SYN-021` for a keyword in another letter case, and for `etag`. Every name is a string, so each word is a keyword. */
export function checkODataKeywords(tokens: readonly Token[]): AnalyzerDiagnostic[] {
  const out: AnalyzerDiagnostic[] = [];
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].kind !== 'word') continue;
    let { text, end } = tokens[i];
    const { start } = tokens[i];
    // the scanner splits `cache-control`
    if (tokens[i + 1]?.text === '-' && tokens[i + 1].start === end && tokens[i + 2]?.kind === 'word' && tokens[i + 2].start === end + 1) {
      i += 2;
      text += `-${tokens[i].text}`;
      end = tokens[i].end;
    }
    const mistaken = MISTAKES.get(text.toLowerCase());
    const keyword = mistaken ?? KEYWORDS.get(text.toLowerCase());
    if (!keyword || keyword === text) continue;
    const reason = mistaken ? '' : ': keywords are case-sensitive';
    out.push(
      finding('HANA-SYN-021', `Unknown keyword '${text}' in .xsodata${reason}. Did you mean '${keyword}'?`, { kind: 'word', text, start, end }, [
        { title: `Replace with '${keyword}'`, kind: 'quickfix', isPreferred: true, edits: [{ start, end, newText: keyword }] },
      ])
    );
  }
  return out;
}
