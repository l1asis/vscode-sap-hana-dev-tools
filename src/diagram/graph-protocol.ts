/**
 * The messages between the calculation view graph and its webview (docs/specs/diagnostics/calculation-view-graph.md
 * §5). Types only: the webview script imports them as types, so nothing of this module runs there.
 */
import type { CalculationViewGraph, GraphFinding } from './calculation-view-graph';

/** From the extension to the webview. */
export type ToGraphView =
  | {
      readonly type: 'graph';
      readonly graph: CalculationViewGraph;
      /** By the `id` of the part; `''`: findings that no part can show. */
      readonly findings: Readonly<Record<string, readonly GraphFinding[]>>;
      /** The XML has errors: the graph is the last one without them, drawn faded (§3.3). */
      readonly stale: boolean;
      /** What the status line says before the counts. */
      readonly note?: string;
    }
  /** The part at the cursor of the text editor; none without `id`. */
  | { readonly type: 'current'; readonly id?: string };

/** From the webview to the extension. */
export type FromGraphView =
  | { readonly type: 'ready' }
  /**
   * Selects the XML element of a part or a line in the text editor. `preview`: the graph keeps the focus (a click);
   * otherwise the editor takes it (a double-click, `Enter`).
   */
  | { readonly type: 'open'; readonly id: string; readonly preview: boolean };
