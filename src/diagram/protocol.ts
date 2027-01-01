/**
 * The messages between the database diagram panel and its webview (docs/specs/diagnostics/database-diagram.md §4,
 * database-diagram-file.md §4). Types only: the webview script imports them as types, so nothing of this module
 * runs there.
 */
import type { Diagram, DiagramNodeKind, DiagramRelationKind } from './database-diagram';
import type { Point, Routing } from './layout';
import type { LineColumns } from './line-columns';

/** How the lines are drawn (§4.4): `hanasql.diagram.lines`, `hanasql.diagram.cardinality` and `hanasql.diagram.lineEnds`. */
export interface DiagramStyle {
  readonly lines: Routing;
  readonly cardinality: 'symbols' | 'text';
  /** Where the lines meet their boxes: anywhere on a side, or at the rows of their columns. */
  readonly lineEnds: 'box' | 'column';
}

/** The filters of the toolbar (§3.2). */
export interface DiagramFilter {
  readonly folder: string;
  readonly name: string;
  readonly kinds: readonly DiagramNodeKind[];
  readonly relations: readonly DiagramRelationKind[];
}

/** Where the top left corner of a box is on the panel, in its pixels (§4.5). */
export interface BoxAnchor {
  readonly id: string;
  readonly x: number;
  readonly y: number;
}

/** Which columns a box shows, when the user chose (`database-diagram-file.md` §2.1). */
export type ColumnsChoice = 'all' | 'none';

/** How the user arranged the diagram, by node id (`database-diagram-file.md` §3.3). */
export interface DiagramArrangement {
  /** The top left corners of the boxes that have a position. */
  readonly positions: Readonly<Record<string, Point>>;
  readonly columns: Readonly<Record<string, ColumnsChoice>>;
  readonly groups: readonly { readonly name: string; readonly members: readonly string[] }[];
  /** How many objects the user hid. */
  readonly hidden: number;
  /** The missing objects drawn as boxes at their place, and how many are missing in all. */
  readonly missing: readonly { readonly id: string; readonly key: string; readonly x: number; readonly y: number }[];
  readonly missingCount: number;
}

/**
 * The panel of the commands, the editor of a diagram file (`database-diagram-file.md` §5), or the panel of a connected
 * database (`docs/specs/connectivity/catalog-diagram.md` §4).
 */
export type DiagramMode = 'panel' | 'file' | 'catalog';

/** What the extension keeps and saves of one action of the user (`database-diagram-file.md` §4.1, §4.3). */
export type DiagramEdit =
  | { readonly kind: 'move'; readonly positions: Readonly<Record<string, Point>> }
  | { readonly kind: 'hide'; readonly ids: readonly string[] }
  | { readonly kind: 'showHidden' }
  | { readonly kind: 'columns'; readonly ids: readonly string[]; readonly value?: ColumnsChoice }
  | { readonly kind: 'group'; readonly ids: readonly string[] }
  | { readonly kind: 'ungroup'; readonly ids: readonly string[] }
  | { readonly kind: 'renameGroup'; readonly name: string }
  | { readonly kind: 'autoLayout' }
  | { readonly kind: 'removeMissing' }
  | { readonly kind: 'filter'; readonly filter: DiagramFilter }
  | { readonly kind: 'expand'; readonly id: string }
  | { readonly kind: 'resetExpansion' }
  | { readonly kind: 'showWorkspace' };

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
      /**
       * How the view moves after the layout (§4.5): fit the whole diagram, center an object, put a box whose columns
       * opened or closed back where it was, or stay.
       */
      readonly view: { readonly fit: true } | { readonly center: string } | { readonly anchor: BoxAnchor } | { readonly keep: true };
      /** The style of the settings; a choice in the toolbar wins until they change. */
      readonly style: DiagramStyle;
      readonly arrangement: DiagramArrangement;
      readonly mode: DiagramMode;
      /** A file of a newer format: nothing can be changed. */
      readonly readOnly: boolean;
    }
  /**
   * Whether Undo and Redo can act, after each `diagram` (`database-diagram-file.md` §4.4): a file's editor sends both,
   * as VS Code does not tell whether its document has anything to undo.
   */
  | { readonly type: 'history'; readonly undo: boolean; readonly redo: boolean }
  /** The columns of a line that `columns` asked for (§2.7). */
  | { readonly type: 'columns'; readonly id: string; readonly columns: LineColumns }
  /** `clear` takes the drawing away: the file cannot be read, or the index is off. */
  | { readonly type: 'status'; readonly text: string; readonly clear?: true }
  /** Asks for the positions of the boxes, for Save Diagram: the webview answers with `save`. */
  | { readonly type: 'collect' }
  /** Asks for the PNG of an SVG that `export` sent, `width` by `height` pixels (§5.3): the webview answers with `png`. */
  | { readonly type: 'png'; readonly svg: string; readonly width: number; readonly height: number };

/** From the webview to the extension. */
export type FromWebview =
  | { readonly type: 'ready' }
  /**
   * `placed` holds the top left corners that the layout gave the boxes without a saved position
   * (`database-diagram-file.md` §4.2).
   */
  | {
      readonly type: 'edit';
      readonly edit: DiagramEdit;
      readonly placed: Readonly<Record<string, Point>>;
      /** The box that the edit should leave where it is on the screen: one whose columns open or close (§4.5). */
      readonly anchor?: BoxAnchor;
    }
  | { readonly type: 'undo' }
  | { readonly type: 'redo' }
  /** Show All (§3.4): draws every match in this view, whatever the limit, until the view closes. */
  | { readonly type: 'showAll' }
  /** Refresh: reads the catalog of the connection again (`catalog-diagram.md` §4). */
  | { readonly type: 'refresh' }
  /** Change the Limit (§3.4): opens the Settings editor at `hanasql.diagram.maxNodes`. */
  | { readonly type: 'changeLimit' }
  | { readonly type: 'save'; readonly placed: Readonly<Record<string, Point>> }
  /**
   * The source of a box, a column or a line (§4.6). `preview`: show it, in a preview editor while the diagram keeps
   * the focus (a click); otherwise open it in a kept editor that takes the focus (a double-click, `Enter`).
   */
  | { readonly type: 'open'; readonly id: string; readonly column?: string; readonly preview: boolean }
  | { readonly type: 'openEdge'; readonly id: string; readonly preview: boolean }
  /** Asks for the columns of lines from a routine (§2.7): the extension answers with a `columns` for each. */
  | { readonly type: 'columns'; readonly ids: readonly string[] }
  /**
   * Export… (§5): the extension asks for the file, whose extension picks the format. The webview sends the SVG along,
   * with its width and height, as only it can draw it; the Mermaid text comes from the diagram the extension holds.
   */
  | { readonly type: 'export'; readonly svg: string; readonly width: number; readonly height: number }
  /** The PNG that `png` asked for, its bytes in Base64; `data` is absent when the webview cannot draw it (§5.3). */
  | { readonly type: 'png'; readonly data?: string };
