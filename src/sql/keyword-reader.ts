/**
 * The base of the readers that find the keywords of CDS, OData services and Classic roles for the hover cards
 * (docs/specs/diagnostics/sql-intellisense.md §2.15) and for completion (§2.16). A reader marks only the words that its
 * grammar expects at their place; every other word is a name and gets no mark. Pure TypeScript, no VS Code dependency.
 */
import { artifactSyntaxBlock } from './card-text';

export interface ReaderToken {
  readonly type: string;
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

export type CdsLanguage = 'hdbdd' | 'hdbcds';

export interface KeywordCard {
  /** Syntax lines in the notation of `source.hana-artifact-syntax`. */
  readonly syntax: readonly string[];
  readonly text: string;
  /** The kind of file that has the keyword, when only one of the two CDS languages does; `xsa` for a keyword of an OData service that XS Classic rejects. */
  readonly only?: CdsLanguage | 'xsa';
}

/** A built-in SQL function, which has the card of SQL. */
export interface FunctionCard {
  readonly sqlFunction: string;
  readonly only?: CdsLanguage;
}

/** A keyword at its place: `start` and `end` cover the whole phrase (`technical configuration`). */
export interface KeywordMark {
  readonly start: number;
  readonly end: number;
  /** The key of a card, or the card itself. */
  readonly card: string | KeywordCard | FunctionCard;
  /** The offsets of the words of the phrase. */
  readonly words: readonly (readonly [number, number])[];
}

export type KeywordOptionKind = 'keyword' | 'type' | 'property' | 'constant';

/** A keyword that can stand at the cursor. */
export interface KeywordOption {
  /** The words from the cursor on: `configuration` after `technical`. */
  readonly text: string;
  readonly phrase: string;
  /** The key of a card, or the card itself. */
  readonly card: string | KeywordCard;
  readonly kind: KeywordOptionKind;
  /** The index of the token that the phrase starts at. */
  readonly from: number;
}

/** What completion offers at the end of the code. */
export interface KeywordOptions {
  readonly options: readonly KeywordOption[];
  /** A name of the file can stand at the cursor, too. */
  readonly names: boolean;
}

/** After these signs the next item of a list, or the next statement of a block, starts. */
const ITEM_START = /^[[({,;]$/;

/**
 * With `completes`, the code ends at the cursor, and a token of its own stands for the word that is written there. The
 * reader looks for the same keywords as ever, and `take` records those that would come next. Where something else has to
 * come next, such as a name, the reader steps over the token, and nothing more is recorded.
 */
export class KeywordReader<T extends ReaderToken> {
  protected i = 0;
  readonly marks: KeywordMark[] = [];
  protected readonly code: readonly T[];
  /** The index of the token of the cursor; `Infinity` when the reader looks for marks. */
  private readonly place: number;
  private readonly recorded: KeywordOption[] = [];
  /** A name of the file can stand at the cursor. */
  protected takesNames = false;

  constructor(code: readonly T[], completes = false) {
    this.place = completes ? code.length : Infinity;
    const end = code[code.length - 1]?.end ?? 0;
    this.code = completes ? [...code, { type: 'place', text: '', start: end, end } as unknown as T] : code;
  }

  protected get done(): boolean {
    return this.i >= this.code.length;
  }

  /** The next token is the one of the cursor. */
  protected get atPlace(): boolean {
    return this.i === this.place;
  }

  /** The token `k` ahead is not written yet, so it can become what the grammar needs there. */
  protected unwritten(k = 0): boolean {
    return this.i + k >= this.place;
  }

  /** At the cursor, something that has no keyword has to come next. */
  protected stop(): void {
    if (this.atPlace) this.i++;
  }

  /** The text of the token before, `''` at the start. */
  protected get before(): string {
    return this.code[this.i - 1]?.text ?? '';
  }

  /** The word `k` tokens ahead in lower case, `''` for any other token. */
  protected word(k = 0): string {
    const t = this.code[this.i + k];
    return t?.type === 'word' ? t.text.toLowerCase() : '';
  }

  /** `true` when the token `k` ahead is the sign `text`. */
  protected is(text: string, k = 0): boolean {
    const t = this.code[this.i + k];
    return t !== undefined && t.text === text && t.type !== 'word';
  }

  /** `true` when the sign `text` is `k` tokens ahead, or can still be written there. */
  protected canBe(text: string, k: number): boolean {
    return this.unwritten(k) || this.is(text, k);
  }

  /** Steps over the sign `text`. */
  protected skip(text: string): boolean {
    if (!this.is(text)) return false;
    this.i++;
    return true;
  }

  /** `true` when the words come next. */
  protected ahead(phrase: string): boolean {
    return phrase.split(' ').every((w, k) => this.word(k) === w.toLowerCase());
  }

  /** Marks the next `count` tokens as one phrase, and steps over them. */
  protected mark(card: KeywordMark['card'], count = 1): void {
    const tokens = this.code.slice(this.i, this.i + count);
    this.marks.push({ start: tokens[0].start, end: tokens[tokens.length - 1].end, card, words: tokens.map((t) => [t.start, t.end]) });
    this.i += count;
  }

  /**
   * Records `phrase` when the cursor is at one of its words and the ones before are written. A phrase that would start at
   * the cursor counts only when it is `possible` there.
   */
  protected offer(phrase: string, card: string | KeywordCard = phrase, possible = true, kind: KeywordOptionKind = 'keyword'): void {
    const written = this.place - this.i;
    if (written < 0 || written === Infinity || (written === 0 && !possible)) return;
    const words = phrase.split(' ');
    if (written >= words.length || !words.slice(0, written).every((w, k) => this.word(k) === w.toLowerCase())) return;
    this.recorded.push({ text: words.slice(written).join(' '), phrase, card, kind, from: this.i });
  }

  /** Marks the words of `phrase` when they come next. Completion offers the phrase here when it is `possible`. */
  protected take(phrase: string, card: string | KeywordCard = phrase, possible = true): boolean {
    this.offer(phrase, card, possible);
    if (!this.ahead(phrase)) return false;
    this.mark(card, phrase.split(' ').length);
    return true;
  }

  /** Marks the longest phrase of `phrases` that comes next, with the card `cards` has for it, and returns it. */
  protected takeOf(cards: Readonly<Record<string, string>>, possible: (phrase: string) => boolean = () => true): string | undefined {
    let hit: string | undefined;
    for (const phrase of Object.keys(cards)) {
      // a name can be the start of a phrase that cannot stand here (`mime` before `mime type`)
      if (this.place !== Infinity && possible(phrase)) this.offer(phrase, cards[phrase]);
      if (this.ahead(phrase) && phrase.length > (hit?.length ?? 0)) hit = phrase;
    }
    if (hit !== undefined) this.mark(cards[hit], hit.split(' ').length);
    return hit;
  }

  /** The index after the bracket that closes the one at `from`; the end of the code for an open one. */
  protected afterClose(from: number): number {
    const pairs: Readonly<Record<string, string>> = { '(': ')', '[': ']', '{': '}' };
    const open: string[] = [];
    for (let k = from; k < this.code.length; k++) {
      const { text, type } = this.code[k];
      if (type === 'word') continue;
      if (pairs[text]) open.push(pairs[text]);
      else if (text === open[open.length - 1]) {
        open.pop();
        if (open.length === 0) return k + 1;
      }
    }
    return this.code.length;
  }

  /** `true` at the cursor when the item before it has not ended, so that no other can start; steps over the cursor. */
  protected insideItem(start: RegExp = ITEM_START): boolean {
    if (!this.atPlace || start.test(this.before)) return false;
    this.i++;
    return true;
  }

  /** What the reader recorded, once it has read the code. */
  protected recordedOptions(): KeywordOptions {
    // after the first words of a phrase that are no keyword by themselves (`technical`), only its phrases can go on
    const starts = new Set(this.marks.flatMap((m) => m.words.map(([start]) => start)));
    const open = this.recorded.filter((o) => o.from < this.place && !starts.has(this.code[o.from].start)).map((o) => o.from);
    if (open.length === 0) return { options: this.recorded, names: this.takesNames };
    const from = Math.min(...open);
    return { options: this.recorded.filter((o) => o.from === from), names: false };
  }
}

/** The mark that covers `offset`: a position in, or directly after, one of its words. */
export function markAt(marks: readonly KeywordMark[], offset: number): KeywordMark | undefined {
  const hits = marks.filter((m) => m.words.some(([start, end]) => offset >= start && offset <= end));
  return hits.find((m) => m.words.some(([start, end]) => offset >= start && offset < end)) ?? hits[0];
}

/** The line that names the only kind of file, or the only platform, with a keyword or function. */
export const ONLY_IN: Readonly<Record<CdsLanguage | 'xsa', string>> = {
  hdbdd: 'Only in `.hdbdd` files (XS Classic).',
  hdbcds: 'Only in `.hdbcds` files (XS Advanced, HDI).',
  xsa: 'Only in XS Advanced. XS Classic rejects a service with it.',
};

export function cardMarkdown(card: KeywordCard): string {
  return [artifactSyntaxBlock(card.syntax), card.text, card.only ? ONLY_IN[card.only] : ''].filter(Boolean).join('\n\n');
}
