/**
 * The base of the readers that find the keywords of CDS, OData services and Classic roles for the hover cards
 * (docs/specs/diagnostics/sql-intellisense.md §2.15). A reader marks only the words that its grammar expects at their
 * place; every other word is a name and gets no mark. Pure TypeScript, no VS Code dependency.
 */
import { artifactSyntaxBlock } from './card-text';

export interface ReaderToken {
  readonly type: string;
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

export interface KeywordCard {
  /** Syntax lines in the notation of `source.hana-artifact-syntax`. */
  readonly syntax: readonly string[];
  readonly text: string;
  /** The kind of file that has the keyword, when only one of the two CDS languages does. */
  readonly only?: 'hdbdd' | 'hdbcds';
}

/** A keyword at its place: `start` and `end` cover the whole phrase (`technical configuration`). */
export interface KeywordMark {
  readonly start: number;
  readonly end: number;
  /** The key of a card, or the card itself. */
  readonly card: string | KeywordCard;
  /** The offsets of the words of the phrase. */
  readonly words: readonly (readonly [number, number])[];
}

export class KeywordReader<T extends ReaderToken> {
  protected i = 0;
  readonly marks: KeywordMark[] = [];

  constructor(protected readonly code: readonly T[]) {}

  protected get done(): boolean {
    return this.i >= this.code.length;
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

  /** Steps over the sign `text`. */
  protected skip(text: string): boolean {
    if (!this.is(text)) return false;
    this.i++;
    return true;
  }

  /** `true` when the words come next. */
  protected ahead(phrase: string): boolean {
    return phrase.split(' ').every((w, k) => this.word(k) === w);
  }

  /** Marks the next `count` tokens as one phrase, and steps over them. */
  protected mark(card: string | KeywordCard, count = 1): void {
    const tokens = this.code.slice(this.i, this.i + count);
    this.marks.push({ start: tokens[0].start, end: tokens[tokens.length - 1].end, card, words: tokens.map((t) => [t.start, t.end]) });
    this.i += count;
  }

  /** Marks the words of `phrase` when they come next. */
  protected take(phrase: string, card: string | KeywordCard = phrase): boolean {
    if (!this.ahead(phrase)) return false;
    this.mark(card, phrase.split(' ').length);
    return true;
  }

  /** Marks the longest phrase of `phrases` that comes next. */
  protected takeAny(phrases: readonly string[], card?: string): boolean {
    const hit = phrases.filter((p) => this.ahead(p)).sort((a, b) => b.length - a.length)[0];
    return hit !== undefined && this.take(hit, card ?? hit);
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
}

/** The mark that covers `offset`: a position in, or directly after, one of its words. */
export function markAt(marks: readonly KeywordMark[], offset: number): KeywordMark | undefined {
  const hits = marks.filter((m) => m.words.some(([start, end]) => offset >= start && offset <= end));
  return hits.find((m) => m.words.some(([start, end]) => offset >= start && offset < end)) ?? hits[0];
}

const ONLY: Readonly<Record<'hdbdd' | 'hdbcds', string>> = {
  hdbdd: 'Only in `.hdbdd` files (XS Classic).',
  hdbcds: 'Only in `.hdbcds` files (XS Advanced, HDI).',
};

export function cardMarkdown(card: KeywordCard): string {
  return [artifactSyntaxBlock(card.syntax), card.text, card.only ? ONLY[card.only] : ''].filter(Boolean).join('\n\n');
}
