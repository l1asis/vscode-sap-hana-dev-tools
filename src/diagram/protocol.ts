/**
 * The messages between the database diagram panel and its webview (docs/specs/diagnostics/database-diagram.md §4).
 * Types only: the webview script imports them as types, so nothing of this module runs there.
 */
import type { RelationKind } from '../analyzer/schema-index';
import type { Diagram, DiagramNodeKind } from './database-diagram';
import type { Routing } from './layout';

/** How the lines are drawn (§4.4): `hanasql.diagram.lines` and `hanasql.diagram.cardinality`. */
export interface DiagramStyle {
  readonly lines: Routing;
  readonly cardinality: 'symbols' | 'text';
}

/** The filters of the toolbar (§3.2). */
export interface DiagramFilter {
  readonly folder: string;
  readonly name: string;
  readonly kinds: readonly DiagramNodeKind[];
  readonly relations: readonly RelationKind[];
}

/** From the extension to the webview. */
export type ToWebview =
  | {
      readonly type: 'diagram';
      readonly diagram: Diagram;
      readonly filter: DiagramFilter;
      /** The folders the folder filter offers. */
      readonly folders: readonly string[];
      /** The diagram shows the neighbours of objects (Show in Database Diagram): no folder or name filter. */
      readonly focus: boolean;
      /** Some object was expanded: Reset Expansion applies. */
      readonly expanded: boolean;
      /** How the view moves after the layout (§4.5): fit the whole diagram, center an object, or stay. */
      readonly view: { readonly fit: true } | { readonly center: string } | { readonly keep: true };
      /** The style of the settings; a choice in the toolbar wins until they change. */
      readonly style: DiagramStyle;
    }
  | { readonly type: 'status'; readonly text: string };

/** From the webview to the extension. */
export type FromWebview =
  | { readonly type: 'ready' }
  | { readonly type: 'filter'; readonly filter: DiagramFilter }
  | { readonly type: 'expand'; readonly id: string }
  | { readonly type: 'resetExpansion' }
  | { readonly type: 'showWorkspace' }
  | { readonly type: 'open'; readonly id: string; readonly column?: string }
  | { readonly type: 'openEdge'; readonly id: string }
  | { readonly type: 'exportSvg'; readonly svg: string }
  | { readonly type: 'exportMermaid' };
