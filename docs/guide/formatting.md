# Formatting

Press `Shift+Alt+F` to format a file. The formatter changes the layout, and only what your settings ask for beyond it. The code keeps its meaning.

## What is formatted

| Files | Formatted as |
| :--- | :--- |
| `.sql`, `.hdbprocedure`, `.hdbfunction` and other SQL files | SAP HANA SQL and SQLScript, with the settings below |
| `.hdbtable`, `.hdbview`, `.hdbsequence`, `.hdbstructure`, `.hdbschema`, `.hdbti` and more with classic syntax | Classic key-value syntax |
| `.hdbdd`, `.hdbcds` | CDS |
| `.xsodata` | OData service definitions |
| `.hdbgrants`, `.hdiconfig`, `.xsaccess`, `.xsapp`, HDI `.hdbrole` and other JSON files | JSON. Comments are kept |
| XS Classic `.hdbrole`, `.hdbmigrationtable` | Their own formats |
| `.xsjs`, `.xsjslib` | JavaScript, with VS Code's own formatter |

The SQL inside a classic `.hdbview` or `.hdbsequence` is formatted too. The body of an R or GraphScript routine stays as it is.

### Format a selection

**Format Selection** formats the selected lines only. It works in SQL files and in XSJS. CDS, `.xsodata`, role, JSON, migration table and classic key-value files can only be formatted as a whole.

### Format on save

The extension is already the default formatter of its file types. To format when you save, turn it on for the languages you want:

```json
"[hanasql][hdbprocedure][hdbfunction]": {
  "editor.formatOnSave": true
}
```

`hanasql` is the language of `.sql` files. The other SAP HANA file types have a language of their own, which is mostly named like the suffix.

## What the formatter never changes

- **Your names:** case settings change keywords, functions, data types and unquoted names. Quoted names (`"MyColumn"`), strings (`'text'`, `N'text'`, `X'00'`) and comments keep their text. Only `hanasql.format.identifierQuotes` set to `removeUnnecessary` drops quotes, and only where the name stays the same.
- **The end of an HDI file:** an HDI file such as a `.hdbprocedure` must not end in `;`. The formatter adds none after the root statement, even with `"hanasql.format.trailingSemicolon": "add"`.
- **Comments:** they are kept, in the same order.

## Keep your own layout

Put two comments around code that the formatter should leave alone:

```sql
-- hanasql-format off
SELECT   MANDT,   BUKRS,   BELNR   FROM "BSEG";
-- hanasql-format on
```

- `/* hanasql-format off */` works as well. Where a file type has `//` comments, use `// hanasql-format off`.
- Without the second comment, the rest of the file stays as it is.
- **Format Selection** in a SQL file doesn't see a comment outside the selected lines. In an XSJS file that has such a region, it changes nothing.

## Settings

[Settings](settings.md#formatter) shows every option with an example of its result. Run **SAP HANA SQL: Open Formatter Settings** to change them. These are the ones that teams change most often:

| Setting | Values (default first) | What it does |
| :--- | :--- | :--- |
| [`hanasql.format.keywordCase`](settings.md#hanasqlformatkeywordcase) | `upper`, `lower`, `preserve` | Letter case of keywords |
| [`hanasql.format.functionCase`](settings.md#hanasqlformatfunctioncase) | `upper`, `lower`, `preserve` | Letter case of built-in functions |
| [`hanasql.format.dataTypeCase`](settings.md#hanasqlformatdatatypecase) | `upper`, `lower`, `preserve` | Letter case of data types |
| [`hanasql.format.identifierCase`](settings.md#hanasqlformatidentifiercase) | `preserve`, `upper`, `lower` | Letter case of unquoted names and `:variables` |
| [`hanasql.format.maxLineLength`](settings.md#hanasqlformatmaxlinelength) | `120` | Wraps longer lines. `0` turns wrapping off |
| [`hanasql.format.commaPosition`](settings.md#hanasqlformatcommaposition) | `trailing`, `leading` | Commas at the end of a line or at the start of the next one |
| [`hanasql.format.oneItemPerLine`](settings.md#hanasqlformatoneitemperline) | `["select", "set", "columnDefinitions", "parameters"]` | Lists that get one item per line. `groupBy` is another choice |
| [`hanasql.format.embeddedQueryLayout`](settings.md#hanasqlformatembeddedquerylayout) | `hanging`, `aligned`, `newLine` | Layout of a query after `lt =`, `:=` or `RETURN` |
| [`hanasql.format.trailingSemicolon`](settings.md#hanasqlformattrailingsemicolon) | `preserve`, `add`, `remove` | Adds missing semicolons, or removes the last one |
| [`hanasql.format.identifierQuotes`](settings.md#hanasqlformatidentifierquotes) | `preserve`, `removeUnnecessary` | Drops the quotes of `"UPPER_CASE_NAMES"` that don't need them |
| [`hanasql.format.notEqualOperator`](settings.md#hanasqlformatnotequaloperator) | `preserve`, `<>`, `!=` | One spelling of the not-equal operator |

The indentation follows the editor (`editor.tabSize`, `editor.insertSpaces`). The settings apply to SQL. The other formats use [the ones that fit them](settings.md#formatter), such as the indentation.

### Example

```jsonc
{
  "[hanasql]": {
    "editor.formatOnSave": true,
    "editor.tabSize": 2
  },
  "hanasql.format.dataTypeCase": "lower",
  "hanasql.format.maxLineLength": 100,
  "hanasql.format.commaPosition": "leading",
  "hanasql.format.trailingSemicolon": "add",
  "hanasql.format.identifierQuotes": "removeUnnecessary",
  "hanasql.format.notEqualOperator": "<>"
}
```

Before:

```sql
select "ORDER_ID", cast(amount as DECIMAL(15,2)) as total from orders where status != 'OPEN'
```

After:

```sql
SELECT
  ORDER_ID
, CAST(amount AS decimal(15, 2)) AS total
FROM orders
WHERE status <> 'OPEN';
```

## Find style differences without formatting

If a team doesn't format on save, the [style checks](checks.md#style) can report mixed spellings as hints instead.
