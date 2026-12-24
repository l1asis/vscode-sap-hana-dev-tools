import { scanBackslashStringEnd, scanBlockCommentEnd, scanDoubledQuoteEnd, scanLineCommentEnd } from './shared';

/** XS Classic suffixes that are always `key = value;` `[XSC]`. */
const ALWAYS_KV_LANGUAGES: ReadonlySet<string> = new Set(['hdbschema', 'hdbti', 'hdbtid', 'hdbtim', 'xshttpdest']);
/** Suffixes that hold `key = value;` `[XSC]` or SQL DDL (`[HDI]`, and `[XSC]` 2.0 tables). */
const DUAL_KV_LANGUAGES: ReadonlySet<string> = new Set(['hdbtable', 'hdbstructure', 'hdbview', 'hdbsequence']);

/** The keys of a Classic `.hdbview` or `.hdbsequence` that no SQL statement of these files starts with. */
const START_KEYS: ReadonlySet<string> = new Set([
  'schema',
  'query',
  'public',
  'depends_on',
  'depends_on_table',
  'depends_on_view',
  'increment_by',
  'start_with',
  'nomaxvalue',
  'nominvalue',
  'cycles',
  'reset_by',
]);

type Kind = 'word' | 'string' | 'number' | 'punct';
interface Lexeme {
  readonly kind: Kind;
  readonly text: string;
}

const SPACE = /\s/;
const DIGIT = /[0-9]/;
const WORD_PART = /[\w$#]|[^\x00-\x7f\s]/;

/** Reads the tokens of `text` one at a time, without comments: the start of a file mostly decides. */
class LexemeReader {
  private readonly read: Lexeme[] = [];
  private pos = 0;

  constructor(private readonly text: string) {}

  /** The token at index `k`; `undefined` after the last one. */
  at(k: number): Lexeme | undefined {
    while (this.read.length <= k) {
      const next = this.next();
      if (!next) return undefined;
      this.read.push(next);
    }
    return this.read[k];
  }

  private next(): Lexeme | undefined {
    const { text } = this;
    for (;;) {
      while (this.pos < text.length && SPACE.test(text[this.pos])) this.pos++;
      const two = text.slice(this.pos, this.pos + 2);
      if (two === '//' || two === '--') this.pos = scanLineCommentEnd(text, this.pos);
      else if (two === '/*') this.pos = scanBlockCommentEnd(text, this.pos);
      else break;
    }
    const start = this.pos;
    if (start >= text.length) return undefined;
    const ch = text[start];
    let kind: Kind = 'punct';
    let end = start + 1;
    if (ch === '"') {
      kind = 'string';
      end = scanBackslashStringEnd(text, start, '"');
    } else if (ch === "'") {
      kind = 'string';
      end = scanDoubledQuoteEnd(text, start, "'");
    } else if (WORD_PART.test(ch)) {
      kind = DIGIT.test(ch) ? 'number' : 'word';
      while (end < text.length && WORD_PART.test(text[end])) end++;
    }
    this.pos = end;
    return { kind, text: text.slice(start, end) };
  }
}

/** Whether `t` ends a value or a statement of a Classic file. The word before a comparison in SQL never does. */
function endsValue(t: Lexeme): boolean {
  if (t.kind === 'word') return t.text === 'true' || t.text === 'false';
  return t.kind !== 'punct' || t.text === ';' || t.text === ']' || t.text === '}';
}

/** Whether a file with either form is key-value, also when its first assignment is broken (§1.1). */
function readsAsKeyValue(text: string): boolean {
  const tokens = new LexemeReader(text);
  for (let k = 0; ; ) {
    const t = tokens.at(k);
    if (!t || t.text === '(') return false;
    if (t.kind !== 'word') {
      k++;
      continue;
    }
    let end = k + 1;
    while (tokens.at(end)?.text === '.' && tokens.at(end + 1)?.kind === 'word') end += 2;
    const assigned = tokens.at(end)?.text === '=';
    if (k === 0) {
      if (assigned || START_KEYS.has(t.text) || (/^table$/i.test(t.text) && tokens.at(1)?.text === '.')) return true;
      // a key that is being typed above the first assignment
      if (startsAssignment(tokens, end)) return true;
    } else if (assigned && endsValue(tokens.at(k - 1)!) && startsAssignment(tokens, k)) return true;
    k = end;
  }
}

/** Whether an assignment of a Classic key starts at token `k`. */
function startsAssignment(tokens: LexemeReader, k: number): boolean {
  const key = tokens.at(k);
  if (key?.kind !== 'word') return false;
  let end = k + 1;
  while (tokens.at(end)?.text === '.' && tokens.at(end + 1)?.kind === 'word') end += 2;
  if (tokens.at(end)?.text !== '=') return false;
  if (end > k + 1) return key.text === 'table';
  return START_KEYS.has(key.text) || key.text === 'minvalue' || key.text === 'maxvalue';
}

/**
 * Whether the file is an XS Classic `key = value;` file (`table.schemaName = "X";`, `schema = "X";`) and not SQL.
 * `.hdbtable`, `.hdbstructure`, `.hdbview` and `.hdbsequence` hold either form, which their text decides.
 * Spec: docs/specs/artifacts/classic-kv-formatting.md §1.1.
 */
export function isKeyValueArtifact(languageId: string, text: string): boolean {
  return ALWAYS_KV_LANGUAGES.has(languageId) || (DUAL_KV_LANGUAGES.has(languageId) && readsAsKeyValue(text));
}
