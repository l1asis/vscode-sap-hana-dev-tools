/**
 * The messages between an import and its form (docs/specs/connectivity/data-import.md §5). Types only: the webview script
 * imports them as types, so nothing of this module runs there.
 */
import type { ConnectionRole } from './connection-settings';
import type { ImportOptions, ImportProblem, Matches } from './data-import';

export interface ImportColumnView {
  readonly name: string;
  readonly type: string;
  readonly key: boolean;
  /** The database refuses a row without a value. */
  readonly needed: boolean;
  /** The user gets masks instead of its values. */
  readonly masked: boolean;
}

export interface ImportView {
  readonly object: string;
  readonly connection: string;
  readonly user: string;
  readonly role: ConnectionRole;
  readonly file: string;
  readonly options: ImportOptions;
  readonly columns: readonly ImportColumnView[];
  /** The columns that no file can fill. */
  readonly others: readonly string[];
  /** The table has a primary key. */
  readonly canReplace: boolean;
  /** The names of the columns in the file. */
  readonly sources: readonly string[];
  /** The first rows, with the beginnings of long values. */
  readonly rows: readonly (readonly (string | null)[])[];
  readonly matches: Matches;
  /** What the import does now. */
  readonly state: 'ready' | 'checking' | 'sending';
  /** Why it did not start or did not work. */
  readonly problem?: string;
  /** The first values that do not fit. */
  readonly problems: readonly ImportProblem[];
}

/** From the extension to the form. */
export type ToImport = ({ readonly type: 'import' } & ImportView) | { readonly type: 'progress'; readonly rows: number };

/** What the user does in the form. */
export type ImportRequest =
  /** Reads the file in another way. */
  | { readonly type: 'options'; readonly options: ImportOptions; readonly matches: Matches }
  | { readonly type: 'submit'; readonly options: ImportOptions; readonly matches: Matches }
  /** Ends what runs, or closes the form. */
  | { readonly type: 'cancel' };

export type FromImport = { readonly type: 'ready' } | ImportRequest;
