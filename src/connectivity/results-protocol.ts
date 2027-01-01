/**
 * The messages between a run of SQL and the view with its results (docs/specs/connectivity/run-sql.md §3, §4). Types
 * only: the webview script imports them as types, so nothing of this module runs there.
 */
import type { ConnectionRole } from './connection-settings';
import type { ExportOptions } from './export-formats';
import type { CellRange, CopyForm, StatementState } from './sql-run';

export interface StatementView {
  /** Its first line. */
  readonly title: string;
  /** Where it starts in the file, from 1. */
  readonly line: number;
  readonly state: StatementState;
  readonly affected?: number;
  /** In milliseconds. */
  readonly time?: number;
  readonly error?: { readonly message: string; readonly code?: number };
}

export interface ColumnView {
  readonly name: string;
  readonly type: string;
  readonly numeric: boolean;
  /** In a preview: what its values can be compared with. */
  readonly operators?: readonly FilterOperator[];
  /** In a preview: the database can sort by it. */
  readonly sortable?: boolean;
}

export interface ResultView {
  readonly title: string;
  /** The index of its statement. */
  readonly statement: number;
  readonly columns: readonly ColumnView[];
  /** The database has more rows. */
  readonly more: boolean;
  /** The extension has rows that the view did not get yet. */
  readonly waiting: boolean;
  /** The extension keeps no more rows. */
  readonly full: boolean;
  readonly problem?: string;
}

/** An operator of a plan (docs/specs/connectivity/query-plan.md §3). */
export interface PlanNodeView {
  /** 0 for the top. Those below an operator come right after it. */
  readonly depth: number;
  readonly name: string;
  readonly object: string;
  readonly engine: string;
  readonly rows: string;
  readonly cost: string;
  /** Its own part of the cost, as a text and in percent. */
  readonly share: string;
  readonly percent: number;
  readonly cross: boolean;
  readonly large: boolean;
  /** What the details show about it, each with its name. */
  readonly facts: readonly (readonly [name: string, value: string])[];
}

export interface PlanView {
  readonly title: string;
  /** The index of its statement. */
  readonly statement: number;
  readonly summary: string;
  readonly nodes: readonly PlanNodeView[];
}

/** A list with one text: the beginning of a longer value. */
export type CellView = string | null | readonly [string];

export interface FieldView {
  readonly name: string;
  readonly type: string;
  readonly value: string | null;
  readonly problem?: string;
  /** What the box of the field does instead of sending `NULL`: the default of the database counts, or there is no box. */
  readonly box?: 'default' | 'none';
  /** What else to know about the value. */
  readonly note?: string;
}

export interface FormView {
  /** The statement that waits for the values, and its line. */
  readonly statement?: string;
  readonly line?: number;
  /** In a preview, the view that waits for them. */
  readonly object?: string;
  readonly fields: readonly FieldView[];
}

/** `starts`: starts with; `null` and `notNull` need no value. */
export type FilterOperator = '=' | '<>' | '<' | '<=' | '>' | '>=' | 'contains' | 'starts' | 'null' | 'notNull';

/** A condition of a preview (docs/specs/connectivity/data-preview.md §2.1). */
export interface FilterView {
  readonly column: string;
  readonly operator: FilterOperator;
  readonly value: string;
}

export interface SortView {
  readonly column: string;
  readonly descending: boolean;
}

/** What a preview shows besides its rows (docs/specs/connectivity/data-preview.md §4). */
export interface PreviewView {
  readonly object: string;
  readonly connection: string;
  readonly role: ConnectionRole;
  /** What the last query does. `waiting`: none was sent yet. */
  readonly state: StatementState;
  /** In milliseconds. */
  readonly time?: number;
  /** Why the last query gave no rows. */
  readonly problem?: string;
  readonly filters: readonly FilterView[];
  readonly order: readonly SortView[];
  /** The most rows that the query gives. */
  readonly limit: number;
  /** The view has input parameters. */
  readonly parameters: boolean;
}

/** The form for the export of a table or view (docs/specs/connectivity/data-export.md §2). */
export interface ExportView {
  readonly object: string;
  readonly connection: string;
  readonly role: ConnectionRole;
  readonly options: ExportOptions;
  /** The input parameters of a view. */
  readonly fields: readonly FieldView[];
}

/** From the extension to the view. */
export type ToResults =
  /** Another run: the view starts afresh. */
  | { readonly type: 'run'; readonly run: number; readonly connection: string; readonly role: ConnectionRole; readonly file: string; /** The last ones. */ readonly options: ExportOptions; /** It asks for plans and runs nothing. */ readonly explains?: true }
  | {
      readonly type: 'state';
      readonly running: boolean;
      /** The session can still give rows. */
      readonly open: boolean;
      readonly statements: readonly StatementView[];
      readonly results: readonly ResultView[];
    }
  /** The rows of a result from the row `from` on. */
  | { readonly type: 'rows'; readonly result: number; readonly from: number; readonly rows: readonly (readonly CellView[])[] }
  /** The next plan. It comes before the state of its statement. */
  | ({ readonly type: 'plan' } & PlanView)
  /** The form for the values of `?`, or none. */
  | { readonly type: 'form'; readonly form?: FormView }
  | ({ readonly type: 'preview' } & PreviewView)
  | ({ readonly type: 'export' } & ExportView)
  /** In a preview and for an export: the columns that show the user masks instead of values (docs/specs/connectivity/catalog.md §6). */
  | { readonly type: 'masks'; readonly user: string; readonly columns: readonly string[] }
  /** What is wrong with the conditions that the view sent, in their order. */
  | { readonly type: 'problems'; readonly problems: readonly (string | null)[] }
  /** Asks for the selected cells: the menu of the grid was used. */
  | { readonly type: 'copy'; readonly form: CopyForm };

/** What the user does with one run. */
export type ResultsRequest =
  | { readonly type: 'cancel' }
  | { readonly type: 'more'; readonly result: number }
  | { readonly type: 'copy'; readonly result: number; readonly range: CellRange; readonly form: CopyForm }
  /** `range`: only these cells. */
  | { readonly type: 'export'; readonly result: number; readonly options: ExportOptions; readonly range?: CellRange }
  /** Copies a plan as text. */
  | { readonly type: 'copyPlan'; readonly plan: number }
  /** All rows of a table or view, which the page does not have. */
  | { readonly type: 'exportData'; readonly options: ExportOptions; readonly values: readonly (string | null)[] }
  | { readonly type: 'open'; readonly result: number; readonly row: number; readonly column: number }
  /** Selects the statement in the editor. */
  | { readonly type: 'reveal'; readonly statement: number }
  | { readonly type: 'values'; readonly values: readonly (string | null)[] }
  | PreviewRequest;

/** What the user does with a preview, also before it has rows. */
export type PreviewRequest =
  /** Reads the rows again, with these conditions. */
  | { readonly type: 'query'; readonly filters: readonly FilterView[]; readonly order: readonly SortView[] }
  /** Shows the form with the input parameters. */
  | { readonly type: 'parameters' }
  /** Opens the query in an editor. */
  | { readonly type: 'openQuery' }
  /** Opens the setting for the number of rows. */
  | { readonly type: 'limit' };

/** From the view to the extension. `run`: the one that the view shows, which another one can have replaced. */
export type FromResults = { readonly type: 'ready' } | (ResultsRequest & { readonly run: number });
