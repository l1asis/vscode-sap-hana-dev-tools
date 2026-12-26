/**
 * The hover cards for the keywords of the artifacts that are neither SQL nor JSON: CDS, OData services and Classic roles
 * (docs/specs/diagnostics/sql-intellisense.md §2.15). Pure TypeScript, no VS Code dependency.
 */
import { isClassicHdbrole } from '../formatter/hdbrole';
import { CDS_CARDS } from './cds-keyword-cards';
import { cdsKeywords } from './cds-keywords';
import { sqlFunctionCard, type SqlHoverResult, type SqlIntelliSenseOptions } from './intellisense-core';
import { cardMarkdown, markAt, ONLY_IN, type FunctionCard, type KeywordCard, type KeywordMark } from './keyword-reader';
import { ODATA_CARDS, odataKeywords } from './odata-keywords';
import { ROLE_CARDS, roleKeywords } from './role-keywords';

/** Languages whose keywords have cards of this module and completion; a `.hdbrole` only in its Classic form. */
export const KEYWORD_CARD_LANGUAGES: readonly string[] = ['hdbcds', 'hdbdd', 'xsodata', 'hdbrole'];

/** The keywords of a file at their places. */
export function artifactKeywords(languageId: string, text: string): readonly KeywordMark[] {
  switch (languageId) {
    case 'hdbcds':
    case 'hdbdd':
      return cdsKeywords(text);
    case 'xsodata':
      return odataKeywords(text);
    case 'hdbrole':
      return isClassicHdbrole(text) ? roleKeywords(text) : [];
    default:
      return [];
  }
}

const CARDS: Readonly<Record<string, Readonly<Record<string, KeywordCard>>>> = { hdbcds: CDS_CARDS, hdbdd: CDS_CARDS, xsodata: ODATA_CARDS, hdbrole: ROLE_CARDS };

/** The card of a mark or an option; `undefined` when the tables have none for its key, which a test excludes. */
export function cardOf<T extends KeywordMark['card']>(languageId: string, { card }: { readonly card: T }): KeywordCard | Exclude<T, string> | undefined {
  return typeof card === 'string' ? CARDS[languageId]?.[card] : (card as Exclude<T, string>);
}

/** The card that the function has in SQL, with the kind of file when only one of them has the function. */
function functionMarkdown({ sqlFunction, only }: FunctionCard, options: SqlIntelliSenseOptions): string | undefined {
  const card = sqlFunctionCard(sqlFunction, options);
  return card && [card, only ? ONLY_IN[only] : ''].filter(Boolean).join('\n\n');
}

export function getKeywordCard(languageId: string, text: string, offset: number, options: SqlIntelliSenseOptions = {}): SqlHoverResult | null {
  const mark = markAt(artifactKeywords(languageId, text), offset);
  const card = mark && cardOf(languageId, mark);
  if (!mark || !card) return null;
  const markdown = 'sqlFunction' in card ? functionMarkdown(card, options) : cardMarkdown(card);
  return markdown ? { markdown, start: mark.start, end: mark.end } : null;
}
