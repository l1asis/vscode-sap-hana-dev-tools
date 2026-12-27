/**
 * The order of the blocks of an `.xsodata` file `[XSC]` `[XSA]`: `service`, `annotations`, `settings`, without a `;`
 * after any of them (`HANA-SYN-047`, docs/specs/diagnostics/syntax-rules.md; grammars/xsodata.md §5.1).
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
  /** The `;` tokens after a top-level block, or the one after a block inside of the service. */
  readonly semicolons: readonly Token[];
}

interface Blocks {
  readonly top: readonly Block[];
  readonly inService: readonly Block[];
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
  const inService: Block[] = [];
  let i = 0;
  while (i < tokens.length) {
    const word = tokens[i];
    const name = blockName(word);
    const namespace = name === 'service' && tokens[i + 1]?.text.toLowerCase() === 'namespace' && tokens[i + 2]?.kind === 'string';
    const open = i + (namespace ? 3 : 1);
    if (!name || tokens[open]?.text !== '{') break;
    const close = closingBrace(tokens, open);
    for (let k = open + 1; name === 'service' && k < close; k++) {
      const inner = blockName(tokens[k]);
      if (tokens[k].text === '{') k = closingBrace(tokens, k);
      else if (inner && inner !== 'service' && tokens[k + 1]?.text === '{') {
        const last = closingBrace(tokens, k + 1);
        const next = tokens[last + 1];
        inService.push({ name: inner, word: tokens[k], end: tokens[last].end, semicolons: next?.text === ';' ? [next] : [] });
        k = last;
      }
    }
    const semicolons: Token[] = [];
    for (i = close + 1; tokens[i]?.text === ';'; i++) semicolons.push(tokens[i]);
    top.push({ name, word, end: tokens[close].end, semicolons });
  }
  return { top, inService };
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

  const [semicolon] = semicolons;
  const adjacent = semicolon && text.slice(end, semicolon.start).trim() === '';
  const removals = [removal(text, word.start, adjacent ? semicolon.end : end)];
  if (semicolon && !adjacent) removals.push(removal(text, semicolon.start, semicolon.end));
  return { title, kind: 'quickfix', isPreferred: true, edits: [insertion, ...removals] };
}

function finding(message: string, token: Token, fixes: readonly CodeFixSuggestion[]): AnalyzerDiagnostic {
  return { ruleId: 'HANA-SYN-047', category: 'syntax', severity: 'error', message, start: token.start, end: token.end, fixes };
}

/** `HANA-SYN-047` in the tokens of `text`, whose strings, comments and brackets are all closed. */
export function checkODataBlocks(text: string, tokens: readonly Token[]): AnalyzerDiagnostic[] {
  const { top, inService } = readBlocks(tokens);
  const service = top.find((b) => b.name === 'service');
  if (!service) return [];
  const settings = top.find((b) => b.name === 'settings');
  const all = [...top, ...inService];
  // of two blocks with one name, no move makes the file valid
  const only = (name: BlockName): boolean => all.filter((b) => b.name === name).length === 1;

  const out: AnalyzerDiagnostic[] = inService.map((block) => {
    const annotations = block.name === 'settings' ? top.find((b) => b.name === 'annotations') : undefined;
    const target = annotations && annotations.end > service.end ? annotations : service;
    return finding(
      `The '${block.name}' block cannot stand inside of the service. It follows the 'service' block.`,
      block.word,
      only(block.name) ? [move(text, `Move '${block.name}' after the service`, block, target.end)] : []
    );
  });
  for (const block of top) {
    if (block.name === 'annotations' && settings && settings.end < block.end && service.end < settings.end) {
      out.push(
        finding(
          "The 'annotations' block cannot follow the 'settings' block. It stands before it.",
          block.word,
          only('annotations') ? [move(text, "Move 'annotations' before 'settings'", block, service.end)] : []
        )
      );
    }
    for (const semicolon of block.semicolons) {
      out.push(
        finding(`No ';' can follow the '${block.name}' block.`, semicolon, [
          { title: "Remove ';'", kind: 'quickfix', isPreferred: true, edits: [removal(text, semicolon.start, semicolon.end)] },
        ])
      );
    }
  }
  return out.sort((a, b) => a.start - b.start);
}
