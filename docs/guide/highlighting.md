# Highlighting

The extension colors 116 file extensions, from XS Classic repository files to HDI and SAP HANA Cloud SQL. The [README](../../README.md#supported-file-types) lists every one with what it gets.

## Classic and HDI syntax in the same file type

A `.hdbtable`, `.hdbview` or `.hdbsequence` file can hold classic key-value syntax (`table.columns = [...]`) or HDI SQL. The extension looks at the content and picks the right colors. You don't have to set anything.

## File icons

The file types of SAP HANA have icons of their own, for light and dark themes. They show in the Explorer and on the tabs where your file icon theme has none for the file type. [File types and icons](file-types.md) shows them all.

## SQL

Besides standard SQL, these parts of SAP HANA SQL have their own colors:

- `CE_*` functions, `MAP_MERGE` and `APPLY_FILTER`
- built-in libraries: `USING SQLSCRIPT_STRING AS lib;` and calls such as `lib:split_to_table(...)`
- vector types: `REAL_VECTOR` and `HALF_VECTOR`
- system statements, such as `CREATE JWT PROVIDER`

### SQL inside strings and XML

Classic files keep SQL in strings. The text of `query = "..."` in a `.hdbview` and of `reset_by = "..."` in a `.hdbsequence` is colored as SQL. So is the body of an XML `.procedure`.

![The same classic view as plain text and with the extension, which colors the SQL in its query string](../media/highlighting-strings.png)

### R and GraphScript bodies

The body of a `LANGUAGE R` or `LANGUAGE RLANG` procedure is colored as R. The body of a `LANGUAGE GRAPH` routine shows the types and built-in functions of GraphScript.

An R line that consists of the word `end` can end the R colors too early. [Semantic highlighting](#semantic-highlighting) then colors the rest of the body, so keep it turned on.

## XSJS

`.xsjs` and `.xsjslib` files are colored as JavaScript. The global objects of XS JavaScript stand out: `$.import`, `$.hdb`, `$.db`, `$.request`, `$.response`, `$.session` and `$.net.http.*`.

## Semantic highlighting

In SQL and SQLScript, colors follow the meaning of a name, not only its spelling:

- Parameters, variables, constants, table variables, cursors and conditions each have a color.
- A column named `type`, `date` or `key` looks like a column.
- A keyword that is split over two lines, such as `NULLS` and `LAST`, still looks like a keyword.
- Tables, views, table types, functions, procedures, libraries and sequences of your workspace each have a type of their own.

![The same procedure without and with semantic highlighting: with it, variables have a color of their own, and the columns KEY, TYPE and DATE no longer look like keywords](../media/highlighting-semantic.png)

### Turn semantic highlighting on

VS Code shows these colors when the color theme allows it, as the built-in themes do. With another theme, add this setting:

```json
"editor.semanticHighlighting.enabled": true
```

To limit it to one language, put it in a language block, such as `"[hanasql]"` for `.sql` files.

### Choose your own colors

Many themes give several of these types the same color. You can set a color or style for each one:

```json
"editor.semanticTokenColorCustomizations": {
  "rules": { "sqlView": { "italic": true }, "sqlTableVariable": "#4EC9B0" }
}
```

| Token type | What it colors |
| :--- | :--- |
| `parameter`, `variable` | Parameters, and scalar variables and constants |
| `sqlTableVariable` | Table variables |
| `sqlCursor`, `sqlCondition` | Cursors and conditions |
| `sqlTable`, `sqlView`, `sqlTableType` | Tables, views and table types of the workspace |
| `sqlFunction`, `sqlProcedure`, `sqlLibrary` | Functions, procedures and libraries of the workspace |
| `sqlSequence` | Sequences of the workspace |
| `sqlObject` | An object that no file of the workspace defines |
| `sqlRoutine` | A called procedure or function that no file of the workspace defines |

The workspace types need the [workspace index](intellisense.md#workspace-objects).
