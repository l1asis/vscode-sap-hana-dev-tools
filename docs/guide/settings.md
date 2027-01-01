# Settings

This page explains every setting of the extension: what it does, which values it takes, and what the result looks like. You don't need any of them to start.

| Topic | What the settings change |
| :--- | :--- |
| [Formatter](#formatter) | The layout and spelling of formatted code |
| [Checks](#checks) | Which problems are reported, and how severe they are |
| [Target platforms](#target-platforms) | The SAP HANA platforms that checks and completion follow |
| [SQL IntelliSense](#sql-intellisense) | Completion, hover, navigation and the workspace index |
| [XSJS](#xsjs) | JavaScript features and the dialect of XSJS files |
| [Workspace analysis](#workspace-analysis) | Which files are read and checked |
| [Database diagram](#database-diagram) | The lines and the size of the diagram |
| [Connections](#connections) | The SAP HANA databases that you connect to |

## Change a setting

### In the Settings editor

1. Run **SAP HANA SQL: Open Formatter Settings** from the Command Palette. The Settings editor opens with all settings of the extension, in the groups of this page.
2. Choose where the value counts, with the tabs at the top:
   - **User:** in every folder that you open.
   - **Workspace:** only in the folder or workspace that is open.
3. Change the value.

A workspace value wins over a user value. For settings that hold an object, such as [`hanasql.analyze.rules`](#hanasqlanalyzerules), VS Code merges the two, and the workspace wins for entries that both have.

### In `settings.json`

Run **Preferences: Open User Settings (JSON)** or **Preferences: Open Workspace Settings (JSON)**, and add the settings by name:

```json
{
  "hanasql.format.keywordCase": "lower",
  "hanasql.format.maxLineLength": 100
}
```

The examples on this page write values as this file does, so text is in double quotes.

### For a whole team

VS Code keeps the workspace values in `.vscode/settings.json` in your project. Commit this file, and everyone who opens the folder formats and checks the code in the same way:

```json
{
  "hanasql.targetPlatforms": ["hdi", "cloud"],
  "hanasql.format.keywordCase": "upper",
  "hanasql.format.trailingSemicolon": "add",
  "hanasql.analyze.rules": { "HANA-SEC-001": "error" }
}
```

A workspace with several folders keeps its values under `settings` in the `.code-workspace` file instead. There, only [`hanasql.analyze.workspace.exclude`](#hanasqlanalyzeworkspaceexclude) and [`hanasql.defaultConnection`](#hanasqldefaultconnection) can also be set for a single folder.

## Formatter

[Formatting](formatting.md) explains which files are formatted and how to keep your own layout. These settings apply to SQL and SQLScript, also inside classic views and sequences and in `.hdbmigrationtable` files.

Other formats, such as CDS, OData services, roles, classic files and JSON, use only these where they fit: `indentSize`, `indentStyle`, `maxLineLength`, `maxConsecutiveBlankLines`, `spaceAfterCommentMarker`, `insertFinalNewline` and `endOfLine`. XSJS files are formatted by VS Code and follow its JavaScript settings.

Completion offers keywords, functions and data types in the letter case that you set here, and in upper case with `"preserve"`.

### `hanasql.format.enable`

**Type:** boolean · **Default:** `true`

Turns the formatter on. With `false`, **Format Document** and format on save change nothing in SAP HANA files, XSJS included.

### `hanasql.format.indentSize`

**Type:** integer · **Default:** `0` · **Values:** `0` to `16`

The number of spaces per level. `0` takes the number from `editor.tabSize` of VS Code.

With `2`:

```sql
SELECT
  id,
  status
FROM orders;
```

With `4`:

```sql
SELECT
    id,
    status
FROM orders;
```

### `hanasql.format.indentStyle`

**Type:** string · **Default:** `"auto"` · **Values:** `"auto"`, `"spaces"`, `"tabs"`

Indents with `"spaces"` or `"tabs"`. `"auto"` follows `editor.insertSpaces` of VS Code.

### `hanasql.format.keywordCase`

**Type:** string · **Default:** `"upper"` · **Values:** `"upper"`, `"lower"`, `"preserve"`

The letter case of keywords, such as `SELECT` and `BEGIN`. `"preserve"` keeps them as they are.

Before:

```sql
Select status, count(*) from orders Group By status;
```

With `"upper"` (default):

```sql
SELECT
    status,
    COUNT(*)
FROM orders
GROUP BY status;
```

With `"lower"`:

```sql
select
    status,
    COUNT(*)
from orders
group by status;
```

With `"preserve"`:

```sql
Select
    status,
    COUNT(*)
from orders
Group By status;
```

### `hanasql.format.functionCase`

**Type:** string · **Default:** `"upper"` · **Values:** `"upper"`, `"lower"`, `"preserve"`

The letter case of built-in functions. The names of your own functions follow [`hanasql.format.identifierCase`](#hanasqlformatidentifiercase). `"preserve"` keeps them as they are.

Before:

```sql
SELECT Coalesce(city, 'none') FROM customers;
```

With `"upper"` (default):

```sql
SELECT COALESCE(city, 'none')
FROM customers;
```

With `"lower"`:

```sql
SELECT coalesce(city, 'none')
FROM customers;
```

With `"preserve"`:

```sql
SELECT Coalesce(city, 'none')
FROM customers;
```

### `hanasql.format.dataTypeCase`

**Type:** string · **Default:** `"upper"` · **Values:** `"upper"`, `"lower"`, `"preserve"`

The letter case of data types. `"preserve"` keeps them as they are.

Before:

```sql
CREATE COLUMN TABLE orders (id Integer, note nvarchar(200));
```

With `"upper"` (default):

```sql
CREATE COLUMN TABLE orders (
    id INTEGER,
    note NVARCHAR(200)
);
```

With `"lower"`:

```sql
CREATE COLUMN TABLE orders (
    id integer,
    note nvarchar(200)
);
```

With `"preserve"`:

```sql
CREATE COLUMN TABLE orders (
    id Integer,
    note nvarchar(200)
);
```

### `hanasql.format.identifierCase`

**Type:** string · **Default:** `"preserve"` · **Values:** `"upper"`, `"lower"`, `"preserve"`

The letter case of names without quotes, such as tables, columns and `:variables`. SAP HANA reads them in any letter case, so the code keeps its meaning. Names in double quotes never change. `"preserve"` keeps all names as they are.

Before:

```sql
SELECT Order_Id, "Note" FROM Orders WHERE Region = :iv_Region;
```

With `"preserve"` (default):

```sql
SELECT
    Order_Id,
    "Note"
FROM Orders
WHERE Region = :iv_Region;
```

With `"upper"`:

```sql
SELECT
    ORDER_ID,
    "Note"
FROM ORDERS
WHERE REGION = :IV_REGION;
```

With `"lower"`:

```sql
SELECT
    order_id,
    "Note"
FROM orders
WHERE region = :iv_region;
```

### `hanasql.format.maxLineLength`

**Type:** integer · **Default:** `120` · **Values:** `0` to `1000`

Wraps lines that are longer than this, after a comma or before an operator. `0` turns wrapping off. A single long name or string stays on its line.

With `120` (default):

```sql
CALL add_order(iv_customer => :lv_customer, iv_region => :lv_region, iv_amount => :lv_amount);
```

With `60`:

```sql
CALL add_order(iv_customer => :lv_customer,
        iv_region => :lv_region, iv_amount => :lv_amount);
```

### `hanasql.format.spacesAroundOperators`

**Type:** boolean · **Default:** `true`

Puts spaces around operators, such as `=`, `+`, `||` and `:=`. The minus of a negative number and the `*` of `COUNT(*)` never get one.

With `true` (default):

```sql
SELECT price * -1 + tax AS total
FROM orders
WHERE status = 'OPEN';
```

With `false`:

```sql
SELECT price*-1+tax AS total
FROM orders
WHERE status='OPEN';
```

### `hanasql.format.spaceAfterComma`

**Type:** boolean · **Default:** `true`

Puts a space after each comma that doesn't end a line.

With `true` (default):

```sql
SELECT COALESCE(city, region, 'none')
FROM customers;
```

With `false`:

```sql
SELECT COALESCE(city,region,'none')
FROM customers;
```

### `hanasql.format.spacesInsideParentheses`

**Type:** boolean · **Default:** `false`

Puts spaces inside parentheses.

With `false` (default):

```sql
SELECT COALESCE(city, 'none')
FROM customers;
```

With `true`:

```sql
SELECT COALESCE( city, 'none' )
FROM customers;
```

### `hanasql.format.spaceBeforeListParenthesis`

**Type:** boolean · **Default:** `true`

Puts a space between a name and the list that belongs to it, in `CREATE TABLE`, `CREATE PROCEDURE`, `CREATE FUNCTION` and `INSERT INTO`.

With `true` (default):

```sql
INSERT INTO orders (id, status)
VALUES (1, 'OPEN');
```

With `false`:

```sql
INSERT INTO orders(id, status)
VALUES(1, 'OPEN');
```

### `hanasql.format.commaPosition`

**Type:** string · **Default:** `"trailing"` · **Values:** `"trailing"`, `"leading"`

Puts the commas of a list at the end of a line (`"trailing"`) or at the start of the next one (`"leading"`).

With `"trailing"` (default):

```sql
SELECT
    id,
    status,
    amount
FROM orders;
```

With `"leading"`:

```sql
SELECT
    id
  , status
  , amount
FROM orders;
```

### `hanasql.format.oneItemPerLine`

**Type:** array of strings · **Default:** `["select", "set", "columnDefinitions", "parameters"]` · **Values:** `"select"`, `"from"`, `"groupBy"`, `"orderBy"`, `"set"`, `"columnDefinitions"`, `"parameters"`, `"insertColumns"`, `"values"`

The lists that get one item per line. A list with a single item stays on its line.

| Value | List |
| :--- | :--- |
| `"select"` | The columns after `SELECT` |
| `"from"` | Tables after `FROM` that are separated by commas |
| `"groupBy"`, `"orderBy"` | The columns after `GROUP BY` and `ORDER BY` |
| `"set"` | The assignments after `UPDATE ... SET` |
| `"columnDefinitions"` | The columns of `CREATE TABLE` and `TABLE (...)` |
| `"parameters"` | The parameters of a procedure or function |
| `"insertColumns"` | The column list of `INSERT` and `CREATE VIEW` |
| `"values"` | The values after `VALUES` |

With `["select", "set", "columnDefinitions", "parameters"]` (default):

```sql
SELECT
    region,
    status
FROM orders
GROUP BY region, status;
```

With `["groupBy"]`:

```sql
SELECT region, status
FROM orders
GROUP BY
    region,
    status;
```

### `hanasql.format.beginOnNewLine`

**Type:** boolean · **Default:** `true`

Puts `BEGIN` on a line of its own. `DO BEGIN` always stays together.

With `true` (default):

```sql
CREATE PROCEDURE close_orders
AS
BEGIN
    UPDATE orders
    SET status = 'CLOSED';
END;
```

With `false`:

```sql
CREATE PROCEDURE close_orders
AS BEGIN
    UPDATE orders
    SET status = 'CLOSED';
END;
```

### `hanasql.format.procedureHeaderOnSeparateLines`

**Type:** boolean · **Default:** `true`

Puts each part of the header of a procedure or function on a line of its own: `RETURNS`, `LANGUAGE`, `SQL SECURITY`, `DEFAULT SCHEMA`, `READS SQL DATA`, `DETERMINISTIC` and `AS`.

With `true` (default):

```sql
CREATE PROCEDURE close_orders (IN iv_region NVARCHAR(10))
LANGUAGE SQLSCRIPT
SQL SECURITY INVOKER
AS
BEGIN
    UPDATE orders
    SET status = 'CLOSED'
    WHERE region = :iv_region;
END;
```

With `false`:

```sql
CREATE PROCEDURE close_orders (IN iv_region NVARCHAR(10)) LANGUAGE SQLSCRIPT SQL SECURITY INVOKER AS
BEGIN
    UPDATE orders
    SET status = 'CLOSED'
    WHERE region = :iv_region;
END;
```

### `hanasql.format.joinOnNewLine`

**Type:** boolean · **Default:** `true`

Puts the `ON` condition of a join on a new, indented line.

With `true` (default):

```sql
SELECT o.id
FROM orders AS o
INNER JOIN customers AS c
    ON c.id = o.customer_id;
```

With `false`:

```sql
SELECT o.id
FROM orders AS o
INNER JOIN customers AS c ON c.id = o.customer_id;
```

### `hanasql.format.breakLogicalOperators`

**Type:** boolean · **Default:** `true`

Starts a new line for each `AND` and `OR` in `WHERE`, `HAVING` and `ON`. Those inside parentheses stay on their line.

With `true` (default):

```sql
SELECT id
FROM orders
WHERE region = 'EU'
    AND (status = 'OPEN' OR status = 'NEW');
```

With `false`:

```sql
SELECT id
FROM orders
WHERE region = 'EU' AND (status = 'OPEN' OR status = 'NEW');
```

### `hanasql.format.logicalOperatorPosition`

**Type:** string · **Default:** `"before"` · **Values:** `"before"`, `"after"`

Where a line breaks at `AND` and `OR`: `"before"` the word, or `"after"` it. It counts only while [`hanasql.format.breakLogicalOperators`](#hanasqlformatbreaklogicaloperators) is on.

With `"before"` (default):

```sql
SELECT id
FROM orders
WHERE region = 'EU'
    AND status = 'OPEN';
```

With `"after"`:

```sql
SELECT id
FROM orders
WHERE region = 'EU' AND
    status = 'OPEN';
```

### `hanasql.format.caseLayout`

**Type:** string · **Default:** `"multiline"` · **Values:** `"multiline"`, `"inline"`

Writes `CASE` expressions on several lines (`"multiline"`) or on one (`"inline"`). `CASE` statements in SQLScript always have several.

With `"multiline"` (default):

```sql
SELECT
    id,
    CASE
        WHEN amount > 1000 THEN 'large'
        ELSE 'small'
    END AS category
FROM orders;
```

With `"inline"`:

```sql
SELECT
    id,
    CASE WHEN amount > 1000 THEN 'large' ELSE 'small' END AS category
FROM orders;
```

### `hanasql.format.embeddedQueryLayout`

**Type:** string · **Default:** `"hanging"` · **Values:** `"hanging"`, `"aligned"`, `"newLine"`

The layout of a query that is assigned to a table variable (`lt_open = SELECT ...`) or returned (`RETURN SELECT ...`). A query in parentheses keeps its layout.

- `"hanging"`: the query starts after the `=`, and its clauses are one level deeper than the statement.
- `"aligned"`: the clauses start below the `SELECT`. With tabs, or when `SELECT` starts past half of [`hanasql.format.maxLineLength`](#hanasqlformatmaxlinelength), the layout is `"hanging"`.
- `"newLine"`: the query starts on the next line.

With `"hanging"` (default):

```sql
lt_open = SELECT
        id,
        amount
    FROM orders
    WHERE status = 'OPEN';
```

With `"aligned"`:

```sql
lt_open = SELECT
              id,
              amount
          FROM orders
          WHERE status = 'OPEN';
```

With `"newLine"`:

```sql
lt_open =
    SELECT
        id,
        amount
    FROM orders
    WHERE status = 'OPEN';
```

### `hanasql.format.trailingSemicolon`

**Type:** string · **Default:** `"preserve"` · **Values:** `"preserve"`, `"add"`, `"remove"`

What happens to the `;` at the end of statements. `"preserve"` keeps them as they are, `"add"` adds the missing ones, and `"remove"` removes the one at the end of the file. A double `;;` always becomes one.

`"add"` never puts a `;` after the root statement of an HDI file such as a `.hdbprocedure`, because HDI doesn't allow it there.

Before:

```sql
DO BEGIN
    DELETE FROM staging_orders
END;
SELECT COUNT(*) FROM orders;
```

With `"preserve"` (default):

```sql
DO BEGIN
    DELETE FROM staging_orders
END;

SELECT COUNT(*)
FROM orders;
```

With `"add"`:

```sql
DO BEGIN
    DELETE FROM staging_orders;
END;

SELECT COUNT(*)
FROM orders;
```

With `"remove"`:

```sql
DO BEGIN
    DELETE FROM staging_orders
END;

SELECT COUNT(*)
FROM orders
```

### `hanasql.format.maxConsecutiveBlankLines`

**Type:** integer · **Default:** `1` · **Values:** `0` to `20`

The most blank lines in a row that stay. The two settings below can ask for an exact number between statements instead.

Before:

```sql
DO BEGIN
    DELETE FROM staging_items;



    DELETE FROM staging_orders;
END;
```

With `1` (default):

```sql
DO BEGIN
    DELETE FROM staging_items;

    DELETE FROM staging_orders;
END;
```

With `0`:

```sql
DO BEGIN
    DELETE FROM staging_items;
    DELETE FROM staging_orders;
END;
```

### `hanasql.format.blankLinesBetweenTopLevelStatements`

**Type:** integer · **Default:** `1` · **Values:** `-1` to `20`

The number of blank lines between the statements of a script. `-1` keeps those that are there, up to [`hanasql.format.maxConsecutiveBlankLines`](#hanasqlformatmaxconsecutiveblanklines).

Before:

```sql
DELETE FROM staging_orders;
DELETE FROM staging_items;

COMMIT;
```

With `1` (default):

```sql
DELETE FROM staging_orders;

DELETE FROM staging_items;

COMMIT;
```

With `0`:

```sql
DELETE FROM staging_orders;
DELETE FROM staging_items;
COMMIT;
```

With `-1`:

```sql
DELETE FROM staging_orders;
DELETE FROM staging_items;

COMMIT;
```

### `hanasql.format.blankLinesBetweenStatements`

**Type:** integer · **Default:** `-1` · **Values:** `-1` to `20`

The number of blank lines between the statements inside `BEGIN ... END`, `IF` and loops. `-1` keeps those that are there, up to [`hanasql.format.maxConsecutiveBlankLines`](#hanasqlformatmaxconsecutiveblanklines).

Before:

```sql
DO BEGIN
    DELETE FROM staging_items;
    DELETE FROM staging_orders;

    COMMIT;
END;
```

With `-1` (default):

```sql
DO BEGIN
    DELETE FROM staging_items;
    DELETE FROM staging_orders;

    COMMIT;
END;
```

With `0`:

```sql
DO BEGIN
    DELETE FROM staging_items;
    DELETE FROM staging_orders;
    COMMIT;
END;
```

With `1`:

```sql
DO BEGIN
    DELETE FROM staging_items;

    DELETE FROM staging_orders;

    COMMIT;
END;
```

### `hanasql.format.removeBlankLinesAtBlockEdges`

**Type:** boolean · **Default:** `true`

Removes blank lines right after `BEGIN`, `THEN`, `ELSE` and `DO`, and right before `END`.

Before:

```sql
DO BEGIN

    DELETE FROM staging_items;

END;
```

With `true` (default):

```sql
DO BEGIN
    DELETE FROM staging_items;
END;
```

With `false`:

```sql
DO BEGIN

    DELETE FROM staging_items;

END;
```

### `hanasql.format.insertFinalNewline`

**Type:** boolean · **Default:** `true`

Ends the file with one line break. With `false`, the file ends without one.

### `hanasql.format.endOfLine`

**Type:** string · **Default:** `"auto"` · **Values:** `"auto"`, `"lf"`, `"crlf"`

The line breaks of the file: `"lf"` for Linux and macOS, `"crlf"` for Windows. `"auto"` keeps those that the file has.

### `hanasql.format.identifierQuotes`

**Type:** string · **Default:** `"preserve"` · **Values:** `"preserve"`, `"removeUnnecessary"`

`"removeUnnecessary"` drops double quotes that a name doesn't need. They stay around names with lower-case letters or special characters, reserved words, and names next to a dot (`"SALES"."ORDERS"`), so each name stays the same. `"preserve"` keeps all quotes.

Before:

```sql
SELECT "ID", "Note", "ORDER" FROM "ORDERS";
```

With `"preserve"` (default):

```sql
SELECT
    "ID",
    "Note",
    "ORDER"
FROM "ORDERS";
```

With `"removeUnnecessary"`:

```sql
SELECT
    ID,
    "Note",
    "ORDER"
FROM ORDERS;
```

### `hanasql.format.notEqualOperator`

**Type:** string · **Default:** `"preserve"` · **Values:** `"preserve"`, `"<>"`, `"!="`

SAP HANA has two spellings for "not equal". `"<>"` and `"!="` write all of them in one way, and `"preserve"` keeps them as they are.

Before:

```sql
SELECT id FROM orders WHERE status <> 'OPEN' AND region != 'EU';
```

With `"preserve"` (default):

```sql
SELECT id
FROM orders
WHERE status <> 'OPEN'
    AND region != 'EU';
```

With `"<>"`:

```sql
SELECT id
FROM orders
WHERE status <> 'OPEN'
    AND region <> 'EU';
```

With `"!="`:

```sql
SELECT id
FROM orders
WHERE status != 'OPEN'
    AND region != 'EU';
```

### `hanasql.format.spaceAfterCommentMarker`

**Type:** boolean · **Default:** `false`

Puts a space between `--` and the text of a comment.

Before:

```sql
--open orders of a region
SELECT id FROM orders;
```

With `false` (default):

```sql
--open orders of a region
SELECT id
FROM orders;
```

With `true`:

```sql
-- open orders of a region
SELECT id
FROM orders;
```

## Checks

[Checks and QuickFixes](checks.md) explains the rules. The first settings turn whole families of them on and off, and [`hanasql.analyze.rules`](#hanasqlanalyzerules) sets single rules.

### `hanasql.analyze.enable`

**Type:** boolean · **Default:** `true`

Turns the checks on. With `false`, none of the [families](checks.md#overview) runs, neither in open files nor for a whole workspace. JavaScript errors in XSJS files come from VS Code and stay.

### `hanasql.analyze.security`

**Type:** boolean · **Default:** `true`

Reports [security problems](checks.md#security) (`HANA-SEC-*`), such as SQL that is built by joining strings, and access rights that are too broad.

### `hanasql.analyze.performance`

**Type:** boolean · **Default:** `true`

Reports [slow constructs](checks.md#performance) (`HANA-PERF-*`) and [unreliable SQLScript](checks.md#reliability-of-sqlscript) (`HANA-LINT-001` – `009`, `011`, `012`), such as cursor loops, unused variables and lost errors.

### `hanasql.analyze.migration`

**Type:** boolean · **Default:** `true`

Shows [migration hints](checks.md#migration) (`HANA-MIG-*`) for classic code that will not deploy to HDI or SAP HANA Cloud, with their QuickFixes. They also depend on the [target platforms](#target-platforms).

### `hanasql.analyze.calculationView`

**Type:** boolean · **Default:** `true`

Checks [calculation views](checks.md#calculation-views) (`HANA-LINT-101` – `108`): broken XML, nodes and mappings that lead nowhere, and columns that a source doesn't have. The [performance rules for calculation views](checks.md#joins-and-filters-of-calculation-views) need this setting and `hanasql.analyze.performance`.

### `hanasql.analyze.syntax`

**Type:** boolean · **Default:** `true`

Reports [syntax errors](checks.md#syntax) (`HANA-SYN-*`) in all file types. It also turns on the checks for code that SAP HANA would reject for another reason:

- [names, types and values](checks.md#names-types-and-values-in-sqlscript), [calls](checks.md#calls), [cursors](checks.md#cursors)
- [queries](checks.md#queries), and [inserts, updates and merges](checks.md#inserts-updates-and-merges)
- [table definitions](checks.md#table-definitions), [table data](checks.md#table-data), and [objects defined twice](checks.md#objects-defined-twice)
- [configuration parameters](checks.md#configuration-parameters), [HDI build plug-ins](checks.md#hdi-build-plug-ins), and [OData services](checks.md#odata-services)

To turn off only some of these, use [`hanasql.analyze.rules`](#hanasqlanalyzerules).

### `hanasql.analyze.rules`

**Type:** object · **Default:** `{}` · **Values:** `"off"`, `"error"`, `"warning"`, `"information"`, `"hint"`

Turns single rules off, or changes how severe they are. Each entry has a rule ID and one of the values `"off"`, `"error"`, `"warning"`, `"information"` and `"hint"`:

```json
"hanasql.analyze.rules": {
  "HANA-PERF-004": "off",
  "HANA-SEC-001": "error"
}
```

A rule whose family is turned off stays off. [Three rules](checks.md#rules-that-are-off-by-default) run only once they have a severity here. The light bulb of a problem can add its rule to this setting. To silence a rule in one place only, [use a comment](checks.md#suppress-a-finding).

### `hanasql.analyze.fileNameConvention`

**Type:** boolean · **Default:** `false`

Reports HDI files that define an object with another name than the [file name](checks.md#file-names) (`HANA-LINT-302`). HDI allows this, so it is off by default. XS Classic requires equal names and is always checked.

### `hanasql.analyze.styleConsistency`

**Type:** string · **Default:** `"off"` · **Values:** `"off"`, `"inconsistent"`, `"formatter"`

Reports [mixed spellings](checks.md#style) as hints (`HANA-STYLE-001` – `006`): the letter case of words, `<>` next to `!=`, and the position of commas.

- `"off"`: nothing is reported.
- `"inconsistent"`: what differs from most of the file.
- `"formatter"`: what differs from your [formatter settings](#formatter).

With `"inconsistent"`, the `!=` gets a hint here:

```text
WHERE status <> 'OPEN'
    AND region <> 'EU'
    AND amount != 0
```

### `hanasql.analyze.namingConventions`

**Type:** string · **Default:** `"off"` · **Values:** `"off"`, `"importExport"`, `"custom"`

Reports SQLScript names without the prefix of your [naming convention](checks.md#naming-conventions) as hints (`HANA-STYLE-101` – `103`).

- `"off"`: nothing is reported.
- `"importExport"`: the prefixes of SAP's sample applications, listed at the next setting.
- `"custom"`: only the prefixes that you set in the next setting.

### `hanasql.analyze.namingPrefixes`

**Type:** object · **Default:** `{}` · **Keys:** `inScalarParameter`, `inTableParameter`, `outScalarParameter`, `outTableParameter`, `inoutParameter`, `returnValue`, `localScalarVariable`, `localRowVariable`, `localTableVariable`, `constant`, `cursor`, `tableType`

The prefix for each kind of name, for [`hanasql.analyze.namingConventions`](#hanasqlanalyzenamingconventions). With `"importExport"`, a prefix here replaces the one of the [convention](checks.md#naming-conventions). An empty prefix (`""`) stops the check for that kind.

| Key | Names | Prefix of `"importExport"` |
| :--- | :--- | :--- |
| `inScalarParameter` | `IN` parameters of a SQL data type | `im_` |
| `inTableParameter` | `IN` parameters of a table type | `im_` |
| `outScalarParameter` | `OUT` parameters of a SQL data type | `ex_` |
| `outTableParameter` | `OUT` parameters of a table type | `ex_` |
| `inoutParameter` | `INOUT` parameters | not checked |
| `returnValue` | The value that a scalar function returns | `ex_` |
| `localScalarVariable` | Variables of a SQL data type, and arrays | `lv_` |
| `localRowVariable` | Variables of a `ROW` type | not checked |
| `localTableVariable` | Table variables | `lt_` |
| `constant` | Constants | not checked |
| `cursor` | Cursors | `c_` |
| `tableType` | Table types | `tt_` |

For example, for the scheme with `iv_` and `ev_`:

```json
"hanasql.analyze.namingConventions": "importExport",
"hanasql.analyze.namingPrefixes": {
  "inScalarParameter": "iv_",
  "inTableParameter": "it_",
  "outScalarParameter": "ev_",
  "outTableParameter": "et_"
}
```

### `hanasql.analyze.variableColon`

**Type:** string · **Default:** `"sql"` · **Values:** `"off"`, `"sql"`, `"all"`

Reports SQLScript variables that are read [without a `:`](checks.md#variables-without-a-colon) (`HANA-LINT-008`).

- `"off"`: nowhere.
- `"sql"`: in SQL statements, where SAP HANA could take the name for a column or table.
- `"all"`: also in other code, such as the condition of an `IF`.

It needs [`hanasql.analyze.performance`](#hanasqlanalyzeperformance).

```text
IF lv_region <> '' THEN                       -- reported with "all"
    SELECT COUNT(*) INTO lv_count
        FROM orders WHERE region = lv_region; -- reported with "sql" and "all"
END IF;
```

## Target platforms

### `hanasql.targetPlatforms`

**Type:** array of strings · **Default:** `[]` · **Values:** `"xsc"`, `"xsa"`, `"hdi"`, `"cloud"`

The SAP HANA platforms that you deploy to: `"xsc"` for XS Classic, `"xsa"` for XS Advanced, `"hdi"` for HDI containers and `"cloud"` for SAP HANA Cloud. Completion offers only what these platforms have, and some [checks](checks.md#target-platforms) follow them too:

```json
"hanasql.targetPlatforms": ["xsc", "xsa"]
```

`"xsa"` and `"hdi"` do the same. When the list is empty, the next setting decides.

### `hanasql.analyze.targetPlatform`

**Type:** string · **Default:** `"auto"` · **Values:** `"auto"`, `"xsc"`, `"xsa"`, `"hdi"`, `"cloud"`

A single target platform, with the same names. It counts only while [`hanasql.targetPlatforms`](#hanasqltargetplatforms) is empty, which can also hold several. `"xsc"`, `"xsa"`, `"hdi"` and `"cloud"` name the platform. With `"auto"`, the [files of the workspace](checks.md#target-platforms) decide.

## SQL IntelliSense

### `hanasql.sql.enableIntelliSense`

**Type:** boolean · **Default:** `true`

Turns on [completion, hover, parameter hints](intellisense.md), [navigation and renames](navigation-and-rename.md) in SQL files, CDS models, OData services, roles, classic files and JSON. With `false`, the checks, the formatter and folding still work. XSJS files have [a setting of their own](#hanasqlxsjsenableintellisense).

### `hanasql.sql.workspaceIndex`

**Type:** boolean · **Default:** `true`

Reads the tables, views, procedures and other [objects of your files](intellisense.md#workspace-objects) in the background. With `false`, everything that needs other files is off:

- completion, hover, navigation and renames of these objects
- [checks](checks.md#when-a-check-stays-silent) that compare several files
- the [database diagram](database-diagram.md)

[`hanasql.analyze.workspace.exclude`](#hanasqlanalyzeworkspaceexclude) leaves out single folders instead.

### `hanasql.sql.databaseCatalog`

**Type:** boolean · **Default:** `true`

Uses the [objects of the connected database](intellisense.md#objects-of-the-connected-database) for names that no file of the workspace defines: in completion, hover, parameter hints and the checks for [unknown columns](checks.md#unknown-columns) and [cross products](checks.md#joins-and-conditions). With `false`, or without a [connection for the file](connections.md#select-a-connection-for-a-file), only your files count.

Needs [`hanasql.sql.enableIntelliSense`](#hanasqlsqlenableintellisense). The checks also need [`hanasql.sql.workspaceIndex`](#hanasqlsqlworkspaceindex).

### `hanasql.repositoryRoot`

**Type:** string · **Default:** `""`

The folder where the packages of the XS Classic repository start, relative to the workspace folder. Completion, hover and [new artifacts](new-artifacts.md#namespace) use it for the package of a file that doesn't name its own. The commands for the [XS Classic repository](xs-classic-repository.md) find the package of every file with it.

| Value | Package of `src/demo/sales/ORDERS.hdbtable` |
| :--- | :--- |
| `"src"` | `demo.sales` |
| `"."` | `src.demo.sales`: the packages start in the workspace folder |
| `""` | It follows from files that declare a namespace, such as a `.hdbdd`. Without one, as with `"."` |

Set it when the extension writes wrong package names. A path outside of the workspace folder is ignored.

### `hanasql.sql.updateReferencesOnFileRename`

**Type:** boolean · **Default:** `true`

When you [rename or move a file](navigation-and-rename.md#rename-or-move-files-in-the-explorer) in the Explorer, changes the references that follow its name. VS Code asks before it makes the changes. It needs the two settings above.

### `hanasql.sql.systemObjects`

**Type:** string · **Default:** `"all"` · **Values:** `"all"`, `"qualified"`

Where completion and hover know the [system views](intellisense.md#system-views-and-sap-procedures) of SAP HANA.

- `"all"`: with and without a schema, as in `FROM M_TABLES` and `FROM SYS.M_TABLES`.
- `"qualified"`: only after `SYS.` and `PUBLIC.`. This helps when your own tables have names of system views.

### `hanasql.sql.parameterNameHints`

**Type:** string · **Default:** `"call"` · **Values:** `"none"`, `"call"`, `"all"`

Shows the [names of parameters](intellisense.md#names-in-front-of-the-arguments) in front of arguments that a call passes by position. The gray `id:` and `et_rows:` are such hints, and not part of the file:

```text
CALL p_load(id: 1, et_rows: lt_rows);
```

- `"none"`: no hints.
- `"call"`: in `CALL` statements.
- `"all"`: also in calls of your own functions.

### `hanasql.sql.blockSnippets`

**Type:** boolean · **Default:** `true`

Offers whole [blocks](new-artifacts.md#blocks-in-sql-completion) in completion, such as `IF … END IF` when you type `if` in a procedure, or an association in an [OData service](new-artifacts.md#blocks-in-cds-odata-services-and-classic-roles). With `false`, completion offers only the single keywords.

## XSJS

### `hanasql.xsjs.enableIntelliSense`

**Type:** boolean · **Default:** `true`

Turns on the extension's own completion and hover in XSJS files: for [libraries](xsjs.md#libraries), for [database objects in strings](xsjs.md#database-objects-in-strings), and for the `$` API while VS Code's TypeScript service is not used. The JavaScript features of that service stay on with `false`.

### `hanasql.xsjs.languageService`

**Type:** string · **Default:** `"auto"` · **Values:** `"auto"`, `"off"`

- `"auto"`: VS Code's TypeScript service gives XSJS files their [JavaScript features](xsjs.md#javascript-features), such as inferred types, renames and syntax errors.
- `"off"`: only the extension's own, [simpler features](xsjs.md#turn-typescript-off) run.

### `hanasql.xsjs.dialect`

**Type:** string · **Default:** `"auto"` · **Values:** `"auto"`, `"xsjs"`, `"async-xsjs"`

The [kind of JavaScript](xsjs.md#dialects) in your XSJS files.

- `"xsjs"`: scripts of XS Classic and `@sap/xsjs`.
- `"async-xsjs"`: ES modules of `@sap/async-xsjs`, with `import`, `export` and `await`.
- `"auto"`: `"async-xsjs"` when the nearest `package.json` lists `@sap/async-xsjs` in its `dependencies`, otherwise `"xsjs"`.

## Workspace analysis

### `hanasql.analyze.workspace.exclude`

**Type:** object · **Default:** `{ "**/node_modules": true, "**/.git": true, "**/gen": true, "**/mta_archives": true }`

The files and folders that [an analysis of the workspace](workspace-analysis.md#leave-folders-out) and the [workspace index](intellisense.md#workspace-objects) leave out, as glob patterns relative to the folder. They add to `files.exclude` and `search.exclude` of VS Code. `true` leaves a folder out, and `false` brings back one of the defaults:

```json
"hanasql.analyze.workspace.exclude": {
  "**/legacy": true,
  "**/gen": false
}
```

An object with `when` works as in `files.exclude`.

### `hanasql.analyze.workspace.maxFiles`

**Type:** integer · **Default:** `5000` · **Values:** `1` to `100000`

The most files that one [run](workspace-analysis.md#limits) of **SAP HANA: Analyze Workspace** or **SAP HANA: Analyze Folder** checks. When there are more, the run stops with a warning.

## Database diagram

The toolbar of a [database diagram](database-diagram.md) changes the lines of that diagram. The first three settings are what a new diagram starts with.

### `hanasql.diagram.lines`

**Type:** string · **Default:** `"stepped"` · **Values:** `"stepped"`, `"curved"`, `"straight"`

The shape of the lines: `"stepped"` with right angles, `"curved"`, or `"straight"` from box to box.

### `hanasql.diagram.cardinality`

**Type:** string · **Default:** `"symbols"` · **Values:** `"symbols"`, `"text"`

How a line shows [how many rows](database-diagram.md#cardinality) belong together: with crow's foot marks (`"symbols"`), or as `"text"` such as `0..1`.

### `hanasql.diagram.lineEnds`

**Type:** string · **Default:** `"box"` · **Values:** `"box"`, `"column"`

Where a line ends: at the side of the `"box"`, or at the row of the `"column"` that it joins. With `"column"`, the lines that end at one column [share a trunk](database-diagram.md#change-the-lines).

### `hanasql.diagram.maxNodes`

**Type:** number · **Default:** `1000` · **Values:** `1` or more

The most objects that a diagram draws. When there are [more](database-diagram.md#many-objects), it asks you to filter, or to draw them all. Up to about 2000 is practical.

## Connections

[Connections to SAP HANA](connections.md) explains how to add, test and select a connection.

### `hanasql.connections`

**Type:** array of objects · **Default:** `[]`

The databases, without their passwords. **SAP HANA: Add Connection…** and **SAP HANA: Edit Connection…** write this setting for you. The lists of the user and the workspace settings add up.

```json
"hanasql.connections": [
  {
    "name": "DEV",
    "host": "hana-dev.example.com",
    "instanceNumber": "00",
    "database": "HDB",
    "user": "DEVELOPER",
    "role": "development",
    "tls": { "caFile": "/etc/ssl/company-ca.pem" }
  }
]
```

| Key | Value |
| :--- | :--- |
| `name` | Required |
| `host`, `user` | Required without `binding`. The host has no port |
| `port` or `instanceNumber` | One of the two without `binding`: a number, or two digits in quotes |
| `role` | Required: `"development"`, `"test"` or `"productive"` |
| `database` | The tenant database. Leave it out for SAP HANA Cloud |
| `schema` | The schema for names without one |
| `tls` | `enabled` and `validateCertificate`, both `true` by default, `caFile` or `ca`, and `certificateHost`. See [Encryption](connections.md#encryption) |
| `proxy` | `type` (`"http"` or `"socks5"`), `host`, `port` and `user` |
| `xsClassic` | `url`, `user` and `activateOnSave`, all optional. `{}` takes the defaults. See [XS Classic](connections.md#xs-classic) and [Activate on save](xs-classic-repository.md#activate-on-save) |
| `hdi` | `container`, and `user` for another user that deploys to it. See [HDI containers](connections.md#hdi-containers) |
| `binding` | `file` and `service`, for a [service binding](connections.md#add-a-connection-from-a-service-binding) instead of an address and a user |

An entry with a mistake is not used. The lists of the commands show it with the reason.

### `hanasql.defaultConnection`

**Type:** string · **Default:** `""`

The name of the connection for files that have [none of their own](connections.md#select-a-connection-for-a-file). When it is empty, you select a connection for each file.

### `hanasql.console.keepText`

**Type:** boolean · **Default:** `false`

With `true`, the text of open [SQL consoles](sql-console.md#what-is-stored) is there again after a restart of VS Code. It is stored **without encryption** in the storage of the workspace, and statements can contain passwords and personal data. Closing a console deletes its text, and turning the setting off deletes all of them. You can set it only in your user settings.

### `hanasql.preview.rowLimit`

**Type:** integer · **Default:** `1000` · **Values:** `1` to `100000`

How many rows a [data preview](data-preview.md) reads. Its filters and sort order are applied before, so they work on all rows of the table or view. A new value counts from the next refresh on.

### `hanasql.git.askAfterSwitch`

**Type:** boolean · **Default:** `true`

After a branch switch, pull, merge or rebase, a message offers to [activate or deploy the files that Git changed](git.md#after-a-branch-switch-or-pull). Your own commits never show it. With `false`, use **SAP HANA Git: Activate or Deploy Changed Files…** instead.
