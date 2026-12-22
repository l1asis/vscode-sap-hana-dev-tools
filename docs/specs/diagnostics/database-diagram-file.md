# Database Diagram Files (`database-diagram-file.md`)

> **Status:** Authoritative Specification (Phase 3)
> **Applies to:** the arrangement of a database diagram (`database-diagram.md`): where its objects stand, the objects it hides, its groups, its column lists and its filters, saved in a file of the workspace
> **Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
> **Code:** `src/diagram/diagram-file.ts` (format, keys, reconciliation, edits), `src/diagram/route.ts` (placement and lines of an arranged diagram), `src/diagram/layout.ts` (which of the two layouts runs), `src/diagram/vscode-diagram.ts` (Save Diagram, the custom editor, undo), `resources/schemas/hanadiagram.schema.json` (the schema of the text editor)

A diagram file holds how a user arranged a database diagram. It names the objects of the workspace schema index by their qualified names and never changes an artifact. The format, the keys and the reconciliation import no `vscode` API.

---

## 1. File Name and Location

> Source: SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "SAP HDI Container Configuration File Syntax" § file_suffixes
> Source: SAP HANA Cloud, SAP HANA Database Developer Guide for Cloud Foundry Multitarget Applications (SAP Business App Studio), "HDI Delta Deployment and Undeploy Allow List"
> Source: SAP HANA Developer Guide, "Design-Time Application Artifacts"

| Aspect | Rule |
| :--- | :--- |
| Name | `<name>.hanadiagram.json`. VS Code opens it in the diagram editor (§5); `Reopen Editor With… → Text Editor` shows the JSON, which `resources/schemas/hanadiagram.schema.json` checks (`contributes.jsonValidation`). |
| Suffix `[HDI]` `[XSA]` `[CLOUD]` | A suffix is the part after the last dot: `json`. No build plug-in binds `.json` by default, and `.hdiconfig` cannot bind a suffix that starts with `hdi`. A container configuration that binds `*` (every unbound suffix, often to the copy-only plug-in) would deploy a diagram file under `src/` or `cfg/`. |
| Suffix `[XSC]` | No design-time artifact type of the XS Classic repository has the suffix `.json` or `.hanadiagram`. `.diagram` is taken: the application function modeler writes it next to an `.aflpmml` file. |
| Default location | The save dialog of Save Diagram (§4) proposes `<workspace folder>/<name>.hanadiagram.json`: the workspace folder of the diagram's folder filter, else the first. `<name>` is the panel title after `Database Diagram: `, each run of characters outside `A-Z a-z 0-9 _ -` as one `-` and none at either end (`db/src` → `db-src`), or `database-diagram`. A chosen name without the suffix gets it. |
| HDI folders | The HDI Deployer scans the `src/` and `cfg/` folders of a database module. When the chosen file is below a folder `src` or `cfg` whose parent holds `src/.hdiconfig`, Save Diagram asks first: `The HDI Deployer deploys the files of <folder>/. Save the diagram there anyway?` with `Save` and `Choose Another Folder`. |

---

## 2. Format

### 2.1 Document

```ebnf
file      ::= "{" [ "expanded" ":" keys "," ] "filter" ":" filter [ "," "focus" ":" keys ] [ "," "groups" ":" groups ] "," "objects" ":" objects "," "version" ":" "1" "}" ;
filter    ::= "{" "folder" ":" string "," "kinds" ":" kinds "," "name" ":" string "," "relations" ":" relations [ "," "unchecked" ":" kinds ] "}" ;
keys      ::= "[" [ key { "," key } ] "]" ;
groups    ::= "{" [ string ":" keys { "," string ":" keys } ] "}" ;
objects   ::= "{" [ key ":" object { "," key ":" object } ] "}" ;
object    ::= "{" [ "columns" ":" ( '"all"' | '"none"' ) ] [ "hidden" ":" "true" ] [ "x" ":" integer "," "y" ":" integer ] "}" ;
key       ::= string ;
```

| Member | Meaning |
| :--- | :--- |
| `version` | `1`. A file with a higher number opens read-only: `The file was written by a newer version of the extension; the diagram is read-only.` Its filters and expansions do not change either. |
| `filter` | The filters of `database-diagram.md` §3.2. `kinds` and `relations`, the checked ones, in the order of the toolbar. `unchecked`: the object kinds that are not checked, in the same order; absent when every kind is checked. It tells a kind that the user unchecked from one that the extension added after the file was written (§2.3). As `routine` is unchecked by default, a file names it in one of the two lists. |
| `focus` | The objects of a Show in Database Diagram scope (`database-diagram.md` §3.1). Absent for the workspace scope. |
| `expanded` | The expanded objects (`database-diagram.md` §3.3). Absent when none is. |
| `groups` | Named groups: the keys of their objects. An object is in one group at most. |
| `objects` | Every object of the diagram (§3.3), with what the user changed about it. |
| `x`, `y` | The top left corner of the box, in pixels of the diagram. Both or neither. |
| `hidden` | The user hid the object: it is not drawn and not counted as a neighbour the diagram does not show. |
| `columns` | `all`: every column; `none`: the header alone. Absent: the column rows of `database-diagram.md` §4.3 (the first 10 of a long list, the `▸` row of a system view or a routine). For a routine, its parameters or members. |

### 2.2 Writing

The extension writes a stable text, so that one change of the diagram changes few lines of a diff:

- Members sorted by name (UTF-16 code units), in every object; `kinds` and `relations` in toolbar order; `focus`, `expanded` and each group's keys sorted.
- Two spaces of indentation. An entry of `objects`, an entry of `groups` and every array on one line: moving one object changes one line.
- Positions rounded to whole pixels. A final line break.
- Members the format does not know are dropped.

<!-- wording: facts -->
```json
{
  "filter": {
    "folder": "db/src",
    "kinds": ["table", "view", "tableType", "function", "external"],
    "name": "",
    "relations": ["foreign-key", "managed-association", "unmanaged-association", "view-source", "reads", "writes", "calls", "parameter-type"],
    "unchecked": ["routine", "systemView"]
  },
  "groups": {
    "Billing": ["shop::Invoices", "shop::Payments"]
  },
  "objects": {
    "shop::Invoices": { "x": 340, "y": 24 },
    "shop::Payments": { "columns": "none", "x": 340, "y": 210 },
    "shop::Tariffs": { "hidden": true }
  },
  "version": 1
}
```

### 2.3 Reading

| Input | Result |
| :--- | :--- |
| Empty text, or only white space | A diagram nobody arranged: the workspace scope with the default filters. A new empty file opens this way. |
| Not JSON, or not an object | No diagram; the status line reads `The diagram file cannot be read: <reason>. Reopen it with the text editor to fix it.` Nothing is written until the text parses. |
| A member of the wrong type, an `x` without `y`, a `columns` value other than `all` and `none` | The member is ignored and is gone after the next write. |
| `filter` absent or partial | The defaults of `database-diagram.md` §3.2 for what is missing; a kind the toolbar does not know is ignored. |
| A kind that neither `kinds` nor `unchecked` names | Unchecked when it is one of the kinds of the first format (`table`, `view`, `tableType`, `function`, `external`): such a file named every kind it showed. Checked when the extension added it later (`systemView`): the file was written before the kind existed. A file of the first format thus shows system views, which it drew as external objects. `routine` is the exception among the later kinds: unchecked, as by default, so a diagram saved before routines were drawn does not change. |
| A relation kind that `relations` does not name | Unchecked. But `reads`, `writes`, `calls` and `parameter-type` are checked when neither `kinds` nor `unchecked` names `routine`: the file was written before they existed. They show only while **Routines** is checked (`database-diagram.md` §3.2), and checking it then shows the routines with their lines. |
| A key in two groups | The first group, in name order, keeps it. |

---

## 3. Keys and Reconciliation

### 3.1 Keys

| Node | Key |
| :--- | :--- |
| Object with a schema | `<schema>.<fullName>`: `SALES."sales.data::Product"` is `SALES.sales.data::Product` |
| Object without a schema | `fullName`: `shop::Orders` |
| External or system view node (`database-diagram.md` §2.3, §2.6) | `fullName`, which holds the schema: `SYS.TABLES`, as a file of the first format named the system view as an external object |
| Two or more nodes of one key | `<key> @ <location>` for each (`shop::Orders @ db1/src/Orders.hdbtable`); a key that is still repeated then gets ` #` and a number, counting from two |

A file moved to another folder keeps its key; an object renamed gets another.

### 3.2 Matching

The saved keys of `objects`, `groups`, `focus` and `expanded` are matched to the nodes of the graph:

1. A saved key equal to the key of a node is that node.
2. A saved key that is still unmatched, without its ` @ <location>` and ` #<n>`, matches the unmatched nodes of that key: the one at the saved location first, else the first in graph order. An object whose twin was removed, or that got a twin, keeps its place.
3. A saved key that matches no node is **missing**.

### 3.3 The diagram of a file

| Part | Rule |
| :--- | :--- |
| Scope | `selectDiagram` (`database-diagram.md` §3) with the file's `filter`, `focus` and `expanded`, the hidden objects left out: no hidden object is shown, counted in `hidden` of its neighbours, or expanded through. |
| New objects | An object that the scope selects and `objects` does not hold is shown, placed by §6.2. This is how a new table of the filtered folder joins the diagram. |
| Missing objects | A missing key of `objects` that is not hidden is drawn at its place as a box of its own: the key as title, `not in the workspace` as detail, a dashed border in `editorWarning-foreground`, no columns and no lines. Hidden or without a place, it is counted only. The status line ends with ` · <n> saved object[s] not found`, and the toolbar shows **Remove Missing (n)**. A missing member of a group stays in the group's list. |
| Objects left out | An object that exists but that the scope no longer selects (its file left the folder) is not drawn. |

### 3.4 What a write keeps

Every write (§4.3) first brings `objects` in line with the diagram, under the current keys (§3.1): an entry for every object shown, every hidden object that exists and every missing key. The entries of objects that exist but are neither shown nor hidden are dropped, and so are their group memberships. `focus` and `expanded` keep their keys, matched ones under their current key. When the diagram has too many objects (`database-diagram.md` §3.4), the file stays as it is. **Show All** there is the view's, not the file's: no write holds it.

---

## 4. Arranging

### 4.1 Modes and Actions

The toolbar's **View** and **Arrange** buttons (`aria-pressed`) choose what the mouse and the keys do. The buttons of this section show an icon, alone or with their words, as `database-diagram.md` §4.8 lists; the names here are their words or their `aria-label`. Each webview keeps its mode while it lives (`setState`), starting in View; the file does not hold it. A read-only file (§2.1) has no mode buttons and stays in View. A later Edit mode, for changing tables and relations, joins them.

| Input | View | Arrange |
| :--- | :--- | :--- |
| Click a header, a column row or a line | Shows it in a preview editor; the diagram keeps the focus (`database-diagram.md` §4.6) | A header or a row selects the box alone; `Ctrl`/`Cmd` adds it or takes it away. A line shows its declaration, as in View. |
| Click a group title | — | Selects its boxes (`Ctrl`/`Cmd` adds them) |
| Click the background | — | Clears the selection |
| `Shift`+drag on the background | Pans | Draws a selection rectangle (below); `Ctrl`/`Cmd`+`Shift`+drag adds |
| `Ctrl`/`Cmd`+`A` | Nothing, also not the browser's Select All (`database-diagram.md` §4.6) | Selects every shown box |
| Double-click a box, a row or a line | Opens the object, the column or the declaration in a kept editor, which takes the focus (`database-diagram.md` §4.6) | The same |
| Double-click a group title | — | Renames the group |
| `Enter` on a box | Opens the object, as a double-click does | The same |
| Drag a box or a group title | Pans | Moves (below) |
| `+<n>`, `▸ … more columns` | Expand, show all columns | The same |
| Arrow keys | Move the focus | Move the focus and select that box alone; `Ctrl`/`Cmd`+`Space` adds the focused box or takes it away |
| The keys and buttons of the actions below | — | As listed |

Switching to View clears the selection. **Undo**, **Redo** and **Save Diagram…** work in both modes, and so do the filters, the expansions and the long lists of `database-diagram.md` §4.3, which are edits too (§4.3).

| Action | Mouse | Key | Edit |
| :--- | :--- | :--- | :--- |
| Select | Click a box; `Ctrl`/`Cmd`+click adds it or takes it away; click a group title for its boxes; `Shift`+drag a rectangle on the background | Arrow keys, `Ctrl`/`Cmd`+`Space`; `Enter` on a group title; `Ctrl`/`Cmd`+`A` selects every shown box | none; `Escape` or a click on the background clears the selection |
| Move | Drag a box (all selected boxes when it is selected), or a group title (its boxes) | `Alt`+`Arrow` moves the selection by 10 pixels (`Alt`+`Shift`+`Arrow`: 1) | `x`, `y` of the moved objects (§4.2) |
| Hide | **Hide** | `Delete`, `H` | `hidden`; on a missing box, its entry is removed |
| Show hidden objects | **Show Hidden (n)** | — | `hidden` removed from every object |
| Columns | **Columns** | `C` | `none` ↔ the default; `Space` on a long list: `all` ↔ the default |
| Group | **Group…** | `G` | asks `Name of the group` (input box; an existing name adds to that group); the objects leave other groups |
| Ungroup | **Ungroup** | `Shift`+`G` | the objects leave their groups; a group without objects is gone |
| Rename a group | Double-click its title | `F2` on a selected title | asks for the new name; a taken name is refused |
| Auto layout | **Auto Layout** | — | every `x`, `y` removed: the layout of `database-diagram.md` §4.2 runs again. The tooltip says that the positions are dropped and that Undo brings them back. Disabled while no box has a position (below). |
| Remove missing | **Remove Missing (n)** | — | every missing key removed from `objects` and `groups` |
| Undo, Redo | **Undo**, **Redo** | `Ctrl`/`Cmd`+`Z`, `Ctrl`/`Cmd`+`Shift`+`Z`, `Ctrl`+`Y` | §4.4 |

The actions of this table, but Undo and Redo, are Arrange mode's. The selection actions apply to the selected boxes, else to the box that has the keyboard focus; their buttons show, after `<n> selected`, while there is one. A drag of 4 pixels or less is a click.

**Nothing to lay out again.** While no box of the diagram has a position, neither a shown object nor a missing one (§3.3), the layered layout already places every box: **Auto Layout** is `disabled`, drawn as such (`database-diagram.md` §4.7), and its tooltip says why. It adds no edit then, so the panel gets no Undo step that changes nothing and keeps its Redo. The webview decides it from the arrangement of each diagram it receives, so a move, Undo, Redo or a diagram opened with positions enables the button. The position of an object that is not drawn (hidden, or left out by the scope) does not count.

**Cancelled move.** When the browser cancels the pointer during a move (`pointercancel`), the boxes and the group frames go back to where they were and no edit is made: the event carries no usable pointer position. A cancelled selection rectangle selects nothing.

**Selection rectangle.** In Arrange mode, `Shift`+drag that starts outside the boxes and the group titles draws a rectangle from the press to the pointer; a plain drag there still pans. The rectangle is drawn in `focusBorder` with a light fill of the same color, and the boxes it holds are marked while it is drawn. On release it selects the shown boxes that lie wholly inside it, by their drawn frames (a box with its columns collapsed by its smaller frame, a box in a group by its own frame, not the group's): alone, or added to the selection with `Ctrl`/`Cmd` held at the press. A box the rectangle only cuts is not selected. The selection no longer holds a group (§6.4). `Escape` during the drag removes the rectangle and leaves the selection as it was. Near the edge of the panel the view does not scroll; zoom out first to reach farther boxes. **Select All** (`Ctrl`/`Cmd`+`A` on the diagram) selects every shown box, the missing ones (§3.3) among them; hidden objects are no boxes and stay out.

### 4.2 Positions

- The first move in a diagram without positions gives every shown box the position the layout gave it, and the dragged ones their new place: one edit.
- Once a diagram has positions, every edit gives a position to the shown boxes that have none (those that §6.2 placed). A filter change in a diagram without positions keeps it without them.
- Save Diagram gives every shown box its position.

### 4.3 Edits

Every action of §4.1 and every change of a filter, an expansion and Whole Workspace is one edit of the diagram's arrangement. Expanding keeps the arrangement; Whole Workspace in a file removes `focus` and `expanded`.

### 4.4 Undo

| View | Undo and redo |
| :--- | :--- |
| Panel (Open, Show in Database Diagram) | The panel keeps the arrangements before and after each edit, at most 100. A command that shows another diagram in the panel starts a new history. The webview's keys post `undo` and `redo`, except in a text input. |
| Diagram file (§5) | Each edit is an edit of the text document: VS Code's undo stack, dirty state, save and hot exit apply. The keys are VS Code's; the toolbar buttons run `undo` and `redo`. |

After each diagram it sends, the extension sends `history`: whether Undo can act and whether Redo can. A button that cannot act is `disabled` and drawn as such (`database-diagram.md` §4.7); its key still posts its message, which changes nothing.

| View | `history` |
| :--- | :--- |
| Panel | From its history: a new diagram has neither; an edit gives Undo and takes Redo away; an undo gives Redo and keeps Undo while an older arrangement remains; a redo the reverse. |
| Diagram file | Both, always. The buttons run VS Code's `undo` and `redo` on the text document, and the extension API does not tell whether that document has anything to undo or redo. |

---

## 5. Commands and Editor

| Contribution | Rule |
| :--- | :--- |
| `hanasql.saveDatabaseDiagram` (`SAP HANA: Save Database Diagram`) | Argument: a target `Uri`, optional. Asks the panel's webview for the positions of its boxes (none after 2 seconds), gives every shown box its position (§4.2), and writes the file of §2.2: to the `Uri`, else to the file the save dialog of §1 gives. It then opens the file in the diagram editor in the panel's column, closes the panel, and reports `Saved the diagram to <file name>.`. Returns the `Uri`, or `undefined` when nothing was saved. In the Command Palette while the panel is active (`activeWebviewPanelId == 'hanasql.databaseDiagram'`). The toolbar's **Save Diagram…** runs it. |
| Custom editor `hanasql.databaseDiagramFile` | `Database Diagram`, for `*.hanadiagram.json`, priority `default`; a custom text editor (`CustomTextEditorProvider`). Several editors of one document show the same text. It needs the workspace schema index like the panel (`database-diagram.md` §1): while the index is off, the status line gives the message of §1 there. |
| Webview | The page of `database-diagram.md` §4.1. A file's editor has no **Save Diagram…** button and no title of its own; the tab shows the file name. Its tab shows the diagram icon of the panel (`database-diagram.md` §1): a webview's icon takes the place of the icon that the file icon theme gives the file, so the diagram editor and the text editor of one file are told apart. The view (zoom, pan) is the webview's, not the file's. |

---

## 6. Layout of an Arranged Diagram

### 6.1 Which layout

| Diagram | Layout |
| :--- | :--- |
| No shown box has a position | The layout of `database-diagram.md` §4.2: the parts packed side by side, each part with relations laid out in layers. A group is a compound node: its boxes stay together inside a frame with room for the title (24 pixels, 12 around), in one part with the boxes related to them. |
| Some box has a position | Each box at its position; the boxes without one placed by §6.2; the lines routed by §6.3. |

### 6.2 Placing new boxes

In graph order, as long as boxes get placed: a box with a placed neighbour goes 90 pixels to the right of the first such neighbour when it is the target of their relation, to the left when it is the source, at the neighbour's top, then 28 pixels lower or higher, alternately, until it overlaps no box (with 14 pixels of room) and no frame of a group it is not in (§6.4). The boxes without a placed neighbour go in a row 90 pixels under all others, from their left edge, 60 pixels apart, a new row 60 pixels lower past 1,200 pixels.

### 6.3 Routing

| Aspect | Rule |
| :--- | :--- |
| Sides | A line leaves and enters on the sides that face each other: right and left when the boxes are apart horizontally by twice the track margin, else bottom and top when apart vertically by as much, else right and left again when a line fits in the narrower gap (Narrow gaps), else both on the right. A line with an end at a column (`database-diagram.md` §4.4) leaves and enters on the left or right side, as a row meets no other: right and left when the boxes are apart horizontally by twice the track margin or a line fits in the narrower gap, else both on the right. |
| Narrow gaps | `stepped`, `curved`: a line fits in a horizontal gap narrower than twice the track margin when the gap is at least twice the end room and 4 pixels wide (44 pixels with crow's feet, 52 with texts), and a step across in it, at least the end room from both boxes, passes no box closer than 4 pixels. The end room on each side is what a mark or the trunk of a shared end takes. Whether the line fits is tested before the ends are spread, between the rows of ends at columns and the middles of the sides for the others. |
| Ends | The ends on one side of a box are spread around its middle, in the order of the other ends, as far apart as the end room asks (`database-diagram.md` §4.2) and at least 12 pixels from the corners. When they do not fit that far apart, they share one place, the middle of the side, as the layered engine does (`database-diagram.md` §4.2 Crowded sides). An end at a column is not spread: it is at its row (`columnPort`), and the ends at one row share their place. The ends without columns are spread among themselves, or share one place when they do not fit, and their spread moves along the side, a pixel at a time and toward the bottom or right first, as little as keeps each of them the end room from the ends at columns while it stays 12 pixels from the corners; when no place does, they stay around the middle. |
| Ends that meet | `stepped`, `curved`: when the two ends of a line are on sides that face each other and those sides overlap along their length, both ends move to one place in the overlap: the place nearest the middle of their spread places that stays 12 pixels from the corners of both sides and keeps the room of the spread (the end room, or less on a crowded side) to the ends next to it on each side, in their order. An end at a column or at a shared place of a crowded side does not move: the other end moves to its place, under the same conditions, and a line with both ends fixed so keeps them. They move only when the straight line between them at that place passes no box closer than 4 pixels; else they keep their spread places. The lines are taken in their order, and an end that moved is where the later lines keep their room from. |
| `stepped`, `curved` | Right-angled routes. A route leaves its box along the side's normal for the track margin, or for half the room to the next box in the way when that is less. When the two ends face each other on one line with nothing between, the route is that line. Else, between two sides that face each other, it steps across once in the gap between the sides, with two bends (Steps across), when those three legs pass no box closer than 4 pixels; in a narrow gap, the legs at the boxes may be as short as the end room. Else it runs on the tracks (Tracks): it reaches them from each end along the end's direction, at the track of its side when it left for the whole track margin, and then to the nearest track on either side. A route passes no box closer than 4 pixels. The search takes the cheapest route, each bend costing 40 pixels and each stretch that another route already uses half its length again: first within 400 pixels around the two ends (8,000 steps), then anywhere (40,000 steps). A route still not found is searched for again in the same way with more tracks (Tracks between close boxes), else it takes the last resort. `curved` draws the same points as `database-diagram.md` §4.4 does. |
| Tracks | `stepped`, `curved`: the lines at the track margin around every box, one for each side, 16 pixels apart (the spacing between lines of `database-diagram.md` §4.2). They are set before the first route, on each axis on its own: the tracks of the right (bottom) sides from left to right (top to bottom), then those of the left (top) sides the other way. Tracks of sides that face the same way are one, at the outermost of them, when they are less than 4 pixels apart. A track closer than 16 pixels to one set before it moves outward, away from its own box, by as little as keeps it 16 pixels from it. It never moves past the place 4 pixels before a box that begins farther out, wherever that box is on the other axis, so every way between the boxes stays open. When it has no room to move, or would come closer than 16 pixels to a track farther out, it is one with the next track that it can reach outward; when it reaches none, the track of the same direction before it comes out to it under the same condition; else it stays where it is, closer than 16 pixels to another. |
| Tracks between close boxes | `stepped`, `curved`, only for a route not found on the tracks above, which stay: one more track for each side of a box that has another box in front of it, less than twice the track margin away: halfway to that box, but at least 6 pixels from the side. There is none where it would be closer than 4 pixels to that box. These tracks do not move apart. So a route finds its way through every gap of at least 10 pixels. |
| Last resort | `stepped`, `curved`: for a route not found on any tracks, such as between boxes that overlap or are less than 10 pixels apart. The route leaves each end for the track margin, or for half the way to the next box in front of it, and joins the two with one leg across: upright or level, at either of the two places, in the middle between them, or at the track margin outside both boxes on either side. Of these routes it takes the one that runs through the fewest boxes, its own two included, then the one that passes the fewest closer than 4 pixels, then the shortest, each bend counting as 40 pixels. |
| Steps across | `stepped`, `curved`: the step is in the middle of the gap; in a narrow gap, on the track nearest the middle when one runs closer than 16 pixels to it, and where a box is in the way there, at the nearest place that keeps 4 pixels from every box. When a leg of an earlier route, other than its first and last, runs beside it closer than 16 pixels, the step moves to the nearest place 16 pixels from every such leg: away from that leg, else to its other side, but not back onto the stretches along which the route leaves the two boxes. A step whose middle is less than 4 pixels from where an earlier one was meant to be is one with it. When the gap has no such place, the step is one with the leg beside it when that is clear of the boxes, else it stays in the middle. |
| Steps at the ends | `stepped`, `curved`: each route, once found, loses the small steps next to its ends by the rule of `database-diagram.md` §4.2 (Steps at the ends), keeping the end room of the side in place of 8 pixels to its other ends, and only when the leg that takes the step's place passes no box closer than 4 pixels. The routes found after it see the moved end. An end at a column keeps its row, and an end at a shared place keeps that place. |
| `straight` | A straight line between the boxes' sides, on the line between their centers. An end at a column is at its row, on the side toward the other box's center (right when that center is at or right of its own); the line runs from there to the other end, which is where the line toward that row leaves the other box when it has no column. |
| Shared ends | With ends at columns, the track margin grows by the trunk length, as in `database-diagram.md` §4.2. The routes of a shared end, at a column or at a crowded side, all leave its place by the same stub, so they run together for their trunk; the trunk and the marks of its branches follow `database-diagram.md` §4.2 (Shared ends). A `stepped` or `curved` line whose two ends are at the same two fixed places as an earlier line's (at columns, or shared places of crowded sides) runs on a parallel track: past the trunk at each end, which is no longer than the first leg of its route there, it steps across by 16 pixels for each earlier such line, and every leg between moves across as much, away from its first box unless that turns a leg next to an end back. When it would pass a box closer than 4 pixels there, or run closer than 16 pixels beside a leg of another route, it takes the first free one of the next five places, 16 pixels apart, or of six on the other side; when none is free, the one clear of the boxes where it runs so close for the shortest length; when none is clear of the boxes, the one that runs through the fewest boxes, then the one that passes the fewest closer than 4 pixels. A `straight` line steps across by 16 pixels for each earlier one, and runs straight between the steps. |
| Self-reference | A loop out of the right side and into the top. |
| Texts | The middle label at the middle of the longest leg, not counting the first and the last when there are others; the end texts as `database-diagram.md` §4.2 places them. |
| Size | The drawing spans every box, group frame and route, with a margin of 24 pixels; it may start left of or above `0, 0`. |

### 6.4 Groups

A group is drawn behind the lines: a frame around its shown boxes with 12 pixels of room and 24 above for the title, the name at its top left. A group without a shown box is not drawn. The frame's color is `editorWidget-border`; a selected group uses `focusBorder`.

---

## 7. Module Boundaries

| Module | Imports | Exports |
| :--- | :--- | :--- |
| `diagram-file.ts` | `database-diagram.ts` (pure) | `DIAGRAM_FILE_SUFFIX`, `DiagramFile`, `parseDiagramFile`, `stringifyDiagramFile`, `emptyDiagramFile`, `nodeKeys`, `resolveDiagramFile`, `syncObjects`, the edit functions |
| `route.ts` | none (pure) | `placeNewBoxes`, `routeArranged` |
| `layout.ts` | `route.ts` | `computeLayout`: the layered layout or the arranged one (§6.1); `boxFrames` and `pickBoxes`: the boxes a selection rectangle or Select All selects (§4.1), which the bundle hands the webview |

---

## 8. Out of Scope

- Changing tables, columns or relations from the diagram.
- Saving the zoom and pan, the line style, the cardinality style or the line ends in the file.
- Merging two edited copies of a file: a conflict is fixed in the text editor (§2.3).

---

## 9. Tests

`test/database-diagram-file.test.ts`, without VS Code:

- **Format:** the text of §2.2 for a file with every member, sorted whatever the order of the input; parse and write give the same text; moving one object changes one line; a newer `version`; text that is no JSON and members of the wrong type (§2.3); `unchecked` written only when a kind is unchecked; a file of the first format without `systemView` shows system views and keeps its other kinds unchecked, and one that unchecks it keeps it unchecked; a file without `routine` keeps it unchecked, shows the same diagram as before, and has the relations of the code checked; a file that checks `routine` keeps it checked, and the relations that it does not name unchecked.
- **Keys:** with and without a schema, external and system view nodes, repeated keys with locations and numbers.
- **Reconciliation:** on a changed index: a removed object is missing and drawn at its place, a hidden missing one counted only; a renamed object is missing and its new name a new object; a new table in the filtered folder is shown without a position; a twin added or removed keeps the place of the saved one; hidden objects are not shown, counted or expanded through; without a limit every match is shown, and the written file has no member for it; groups list their shown members; focus and expanded keys.
- **Edits:** each action of §4.1, the positions of §4.2, and what a write keeps (§3.4).
- **Selection:** a rectangle drawn from any corner selects the boxes wholly inside it and not one it cuts; a box in a group by its own frame, inside the group's frame or not; a box with its columns collapsed by its smaller frame; adding keeps the selection and selects a box once; Select All selects the shown boxes, a missing one among them, and no hidden object.
- **Cancelled move** (§4.1), in `test/diagram-view.test.ts` on the compiled webview script: a move ended by `pointerup` posts one `move` edit with the new corners; one ended by `pointercancel` posts none and puts the boxes and group frames back.
- **Layout:** the layout of `database-diagram.md` §4.2 keeps a group's boxes inside its frame, in one part with the boxes related to them; an arranged diagram keeps every box at its position, places a new box next to its neighbour without overlap and boxes without placed neighbours in a row, routes every stepped line around the boxes with right angles, leaves and enters on the sides of §6.3, runs one straight line between boxes a few pixels out of line and between facing boxes of different heights, steps once in the gap between facing sides that do not overlap, takes the tracks around a box in that gap, runs its lines 16 pixels apart or on one track beside boxes of different widths lined up in a column (on the tracks, and in the gap before a box that faces the column; with box ends and column ends), keeps a track that has no room to move 4 pixels from every box, runs a second line between the same two rows clear of the boxes and of the line on the next track, runs lines between two boxes 20 to 130 pixels apart through no box, at the same height and offset, on the facing sides from the smallest gap of §6.3 on, with symbols and texts, box ends and column ends, and a second line and a shared end among them, runs around a third box between the ends of a line with 20 pixels on each side, runs through no box of a dense diagram, runs through as few boxes as it can where boxes touch or overlap, keeps the room and order of several ends on one side, passes no box closer than 4 pixels, gives the same routes for the same input, loops a self-reference, places the label and end texts outside the boxes, draws straight and curved lines, and spans negative positions. Line ends at the columns, with each routing: each end at its row on the left or right side, also for boxes above each other; a box end of the same line moves to the row's place when the line runs straight there; three ends at one row share a trunk and split into branches with their marks apart; the branches of two boxes 8 pixels apart in width run 16 pixels apart, and their marks do not touch; a view source stays at the box, the end room from the ends at rows; two lines between the same columns run apart; without column ends the routes are what they were. Crowded sides, with `stepped` and `curved` routes (a `straight` line meets a box where the line between the centers leaves it, without a spread): the ends of six lines into a box 60 pixels tall share the middle of its side, with a trunk and their marks apart; three lines into a box with room keep their spread places the end room apart; two lines between the same crowded boxes run apart; the large arranged diagram shares an end only through a trunk, runs its lines 16 pixels apart or on one track with box ends, and with column ends keeps its time and its 4 pixels from the boxes.

`test/host/database-diagram.test.ts`, in a VS Code extension host: Save Diagram with a target writes the file of the shown objects and opens it in the diagram editor, whose `history` has both Undo and Redo. Undo and Redo of the panel (§4.4), as the `history` it sends: a new panel has neither; an edit gives Undo; undoing it gives Redo and takes Undo away; a new edit takes Redo away; another diagram in the panel has neither.
