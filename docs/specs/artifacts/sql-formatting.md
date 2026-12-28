# SQL & SQLScript Formatting Specification (`sql-formatting.md`)

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Logic Container" … "Import and Export of Encrypted SQLScript Objects"
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Declarative SQLScript Logic" … "SQLScript Variable Cache"
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Imperative SQLScript Logic" … "Recursive SQLScript Logic"
> Source: SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "SAP HDI Artifact Types and Build Plug-ins Reference" … "Logical Schemas (.hdblogicalschema and .hdblogicalschemaconfig)"
> Source: `docs/specs/grammars/sql-sqlscript.md` §4.5 (hierarchy calls), §6 (formatting & HDI root semicolons)

Layout decisions (indent levels, line breaks, list breaking) are project conventions, not SAP syntax. SAP sources are cited only where syntax constrains the formatter (statement shapes, HDI headerless roots). Implementation: `src/formatter/formatter.ts` (layout + render), `src/formatter/tokenizer.ts`, `src/formatter/options.ts`, `src/formatter/dispatch.ts`. Word classes come from the catalog (`docs/specs/SPEC_RULES.md` §C.1) via the generated `src/formatter/keywords.ts`.

---

## 1. Metadata Table

| Item | Value |
| :--- | :--- |
| Language IDs | `SQL_LANGUAGES` in `src/formatter/dispatch.ts`: `hanasql` (`.sql`), `hdbprocedure`, `hdbfunction`, `hdbtablefunction`, `hdbtrigger`, `hdblibrary`, `hdbtabletype`, `hdbprojectionview`, `hdbindex`, `hdbvirtualtable`, ... (32 IDs) |
| Dual-mode IDs | `hdbtable`, `hdbstructure`, `hdbview`, `hdbsequence`: SQL formatter only when `isKeyValueArtifact()` is false. Otherwise `[XSC]` Classic KV (`classic-kv-formatting.md`) |
| Runtime | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| Settings namespace | `hanasql.format.*` (keys 1:1 with `FormatterOptions`) |
| Entry point | `format(text, userOptions, editor, extra)`. `extra.fragment` (range formatting: no final newline, no semicolon add / remove), `extra.initialLevel` (start indent) |
| Dependencies | None (pure TypeScript, AGENTS.md §3.5) |

---

## 2. Pipeline

```text
text ──tokenize()──▶ Token[] ──Layout.run()──▶ Line[] ──render()──▶ string
```

1. **Tokenizer**: `word`, `number`, `string`, `qident`, `var` (`:name`), `sysvar` (`::NAME`), `param` (`?`), `op`, `punct`, `lineComment`, `blockComment`, `other`, `raw`, `foreignBody`. Each token records `nlBefore` (line breaks before it) and `wsBefore`. A `hanasql-format off` ... `on` region becomes one `raw` token (§9), an R or GraphScript routine body one `foreignBody` token (§9.1).
2. **Layout**: one pass over the tokens. Keeps a statement state, a stack of blocks (`BEGIN`, `IF`, `CASE`, ...) and a stack of frames (§4). Emits `Line { level, toks, blank, kind: code | comment | raw, hang }`.
3. **Render**: indent = `level × unit` (`unit` = one tab or `indentWidth` spaces), then the tokens with the spacing decided in layout, then wrapping at `maxLineLength` (§4.6). Lines are joined with the resolved EOL.

Source whitespace is discarded except for: `nlBefore` (blank lines, standalone vs trailing comments), `wsBefore` (spacing before `(` after an identifier, `other` tokens), and `raw` regions.

---

## 3. Option Schema

> Source: `src/formatter/options.ts`, `package.json` `contributes.configuration`

Invalid values are ignored and the default is used. Integers are truncated and clamped to their range. Unknown `oneItemPerLine` entries are dropped.

| Option | Type | Default | Allowed values | Effect |
| :--- | :--- | :--- | :--- | :--- |
| `enable` | Boolean | `true` | | `false`: the provider returns no edits. |
| `indentSize` | Integer | `0` | `0`–`16` | Spaces per level. `0` = editor `tabSize` (fallback `4`). |
| `indentStyle` | Enum | `auto` | `auto`, `spaces`, `tabs` | `auto` = editor `insertSpaces`. |
| `keywordCase` | Enum | `upper` | `upper`, `lower`, `preserve` | Words of class `keyword` (§7.1). |
| `functionCase` | Enum | `upper` | same | Built-in function names directly before `(`. |
| `dataTypeCase` | Enum | `upper` | same | Built-in data types. |
| `identifierCase` | Enum | `preserve` | same | Unquoted identifiers and `:var` names. Never quoted identifiers. |
| `maxLineLength` | Integer | `120` | `0`–`1000` | Wrap column (§4.6). `0` = never wrap. |
| `spacesAroundOperators` | Boolean | `true` | | Spaces around binary operators. |
| `spaceAfterComma` | Boolean | `true` | | Space after `,` on the same line. |
| `spacesInsideParentheses` | Boolean | `false` | | `( a )` instead of `(a)`. |
| `spaceBeforeListParenthesis` | Boolean | `true` | | Space before the `(` of a list context (§4.4). |
| `commaPosition` | Enum | `trailing` | `trailing`, `leading` | Comma placement in broken lists. |
| `oneItemPerLine` | Array | `["select", "set", "columnDefinitions", "parameters"]` | `select`, `from`, `groupBy`, `orderBy`, `set`, `columnDefinitions`, `parameters`, `insertColumns`, `values` | Lists broken one item per line (§4.4). |
| `embeddedQueryLayout` | Enum | `hanging` | `hanging`, `aligned`, `newLine` | Query after `<target> =` / `:=` / `RETURN` (§5.1). |
| `beginOnNewLine` | Boolean | `true` | | `BEGIN` on its own line. |
| `procedureHeaderOnSeparateLines` | Boolean | `true` | | One line per routine header clause (§6.1). |
| `joinOnNewLine` | Boolean | `true` | | Join `ON` on its own, indented line. |
| `breakLogicalOperators` | Boolean | `true` | | One line per top-level `AND` / `OR` in `WHERE`, `HAVING`, `ON`. |
| `logicalOperatorPosition` | Enum | `before` | `before`, `after` | `AND` / `OR` starts or ends the line. |
| `caseLayout` | Enum | `multiline` | `multiline`, `inline` | `CASE` expression layout (§6.4). A `CASE JOIN` (§4.3) is always multiline. |
| `trailingSemicolon` | Enum | `preserve` | `preserve`, `add`, `remove` | §8.3. |
| `maxConsecutiveBlankLines` | Integer | `1` | `0`–`20` | Cap on kept source blank lines. |
| `blankLinesBetweenTopLevelStatements` | Integer | `1` | `-1`–`20` | Exact blank lines after a top-level statement. `-1` = keep source (capped). |
| `blankLinesBetweenStatements` | Integer | `-1` | `-1`–`20` | Same, inside blocks. |
| `removeBlankLinesAtBlockEdges` | Boolean | `true` | | No blank line after a block opener or before `END`. |
| `insertFinalNewline` | Boolean | `true` | | Ends the document with one EOL (not for fragments). |
| `endOfLine` | Enum | `auto` | `auto`, `lf`, `crlf` | `auto` = editor EOL. |
| `identifierQuotes` | Enum | `preserve` | `preserve`, `removeUnnecessary` | §7.3. |
| `notEqualOperator` | Enum | `preserve` | `preserve`, `<>`, `!=` | Rewrites the other spelling. |
| `spaceAfterCommentMarker` | Boolean | `false` | | `--foo` → `-- foo` (letter or digit after `--`). |

### 3.1 Examples (defaults unless stated, 4-space indent)

#### Indentation and case

```sql
-- indentSize: 2
BEGIN
  x = 1;
END

-- keywordCase: lower                  -- functionCase: lower
select a                               SELECT coalesce(a, 0)
from t                                 FROM t

-- dataTypeCase: lower                 -- identifierCase: upper
SELECT CAST(a AS nvarchar(10))         SELECT COL_A, "MixedCase"
FROM t                                 FROM TAB
```

#### Spacing

```sql
-- spacesAroundOperators: false, spacesInsideParentheses: true, spaceAfterComma: false
SELECT a+b,f( x )
FROM t
WHERE ( a=1 )

-- spaceBeforeListParenthesis: false
CREATE COLUMN TABLE t(
    a INT,
    b INT
)
```

#### Lists (`select a, b from t1, t2 order by a, b`)

```sql
-- default                -- commaPosition: leading     -- oneItemPerLine: ["from", "orderBy"]
SELECT                    SELECT                        SELECT a, b
    a,                        a                         FROM
    b                       , b                             t1,
FROM t1, t2               FROM t1, t2                       t2
ORDER BY a, b             ORDER BY a, b                 ORDER BY
                                                            a,
                                                            b
```

`columnDefinitions` removed: `CREATE COLUMN TABLE t (a INT, b INT)`. `insertColumns` added: `INSERT INTO t (` ⏎ `a,` ⏎ `b` ⏎ `)`. `values` added: `VALUES (` ⏎ `1,` ⏎ `2` ⏎ `)`.

#### Layout

```sql
-- beginOnNewLine: false               -- procedureHeaderOnSeparateLines: false
CREATE PROCEDURE p                     CREATE PROCEDURE p (IN a INT) LANGUAGE SQLSCRIPT READS SQL DATA AS
AS BEGIN                               BEGIN
    x = 1;                                 x = 1;
END                                    END

-- joinOnNewLine: false                -- caseLayout: inline
SELECT a                               SELECT CASE WHEN a = 1 THEN 'x' ELSE 'y' END AS c
FROM t                                 FROM t
INNER JOIN u ON t.id = u.id

-- logicalOperatorPosition: after      -- breakLogicalOperators: false
SELECT a                               SELECT a
FROM t                                 FROM t
WHERE x = 1 OR                         WHERE x = 1 OR y = 2
    y = 2
```

#### Line length (`maxLineLength: 40`, `breakLogicalOperators: false`)

```sql
SELECT a
FROM t
WHERE customer_id = :iv_customer
    AND created_at > CURRENT_DATE
```

#### Semicolons and blank lines

```sql
-- trailingSemicolon: add (source "begin x = 1 end")     -- trailingSemicolon: remove (source "select 1 from dummy;")
BEGIN                                                    SELECT 1
    x = 1;                                               FROM dummy
END;

-- blankLinesBetweenTopLevelStatements: 0                -- removeBlankLinesAtBlockEdges: false
SELECT 1                                                 BEGIN
FROM dummy;
SELECT 2                                                     x = 1;
FROM dummy;
                                                         END
```

#### Misc

```sql
-- identifierQuotes: removeUnnecessary    -- notEqualOperator: "<>"    -- spaceAfterCommentMarker: true
SELECT COL_A, "col_b", "ORDER"            WHERE a <> 1                  -- foo
FROM "SCHEMA"."T"                             AND b <> 2
```

`embeddedQueryLayout` examples: §5.1.

---

## 4. Layout Model

> Source: `src/formatter/formatter.ts` (`Layout`, `Frame`, `clauseWord`, `render`), `src/formatter/wrap.ts` (§4.6)

### 4.1 Levels

- The **statement level** `L` is the number of open blocks (`BEGIN`, `IF`, `FOR`, ...) plus `extra.initialLevel`.
- Every line has an integer `level`. Render indent = `level × unit`. `aligned` lines also carry a space pad (§5.1).
- A line's **base** is the level that nested content on it is relative to. It equals `level`, except on the prefix line of a `hanging` embedded query (§5.1), where it is `level + 1`.

### 4.2 Frames

Each statement starts with one `stmt` frame. `(` pushes a frame and `)` pops it.

| Frame | Pushed by | Clause level | Lines inside | `)` |
| :--- | :--- | :--- | :--- | :--- |
| `stmt` | statement start | `L` | `L + 1` after a clause keyword | |
| `sub` | `(` followed by `SELECT` / `WITH` | `base + 1` | as `stmt` | own line at `base` |
| `list` | `(` of a list context in `oneItemPerLine` (§4.4) | parent | `base + 1` | own line at `base`, if the list broke |
| `hier` | `(` of `HIERARCHY*` functions (`sql-sqlscript.md` §4.5) | `base + 1` | one clause per line | own line at `base` |
| `plain` | any other `(` | parent | as a continuation line (§4.6), after a comment | inline, after a comment on its own line at `base` |

`base` is the base of the line holding the `(`. When wrapping (§4.6) moves the `(` to a continuation line, it is the level of that continuation line: the lines inside and the `)` move with it.

```sql
-- maxLineLength: 40
INSERT INTO
    archive_orders (order_id, amount) (
        SELECT
            order_id,
            amount
        FROM orders
    );
```

Clause keywords (§4.3) are recognised in `stmt` and `sub` frames only. Words inside `plain` and `list` frames never start a clause.

### 4.3 Clause Keywords

A clause keyword starts a new line at the frame's clause level. The lines that follow, until the next clause keyword, are at clause level `+ 1`.

| Keyword | Condition | Notes |
| :--- | :--- | :--- |
| `SELECT` | always | Stays on the current line when the line is empty, after a set operator, or after an embedded-query prefix (§5.1). Otherwise starts a line. |
| `DISTINCT`, `ALL`, `TOP n` | directly after `SELECT` | Stay on the `SELECT` line. The select list starts after them. |
| `FROM` | the frame has a `SELECT` | `DELETE FROM` stays inline. |
| `WHERE`, `HAVING`, `LIMIT` | always | |
| `GROUP BY`, `ORDER BY` | next word is `BY` | Window `PARTITION BY` / `ORDER BY` inside `OVER (...)` are in a `plain` frame and stay inline. |
| `INTO` | after `SELECT`, not in `FROM` / `WHERE` | `SELECT ... INTO lv FROM ...` |
| `UNION`, `INTERSECT`, `EXCEPT`, `MINUS` | after a query | Own line. `ALL` / `DISTINCT` stay on it. The next `SELECT` starts a new line at the same level. |
| `INNER`, `LEFT`, `RIGHT`, `FULL`, `CROSS`, `NATURAL`, `JOIN`, a join cardinality (below) | in `FROM` / join / `ON` | Starts the join phrase, which stays on one line up to its `JOIN`. `LEFT(` / `RIGHT(` (functions) are not joins. |
| `ON` | after a join or `FROM` | `joinOnNewLine`: own line at clause level `+ 1`. |
| `WITH` | first word of a statement, or after an embedded-query prefix (§5.1) | CTE list: each `,` between CTEs breaks to the clause level. Not recognised as the first word inside `( ... )`. |
| `VALUES` | `INSERT` / `UPSERT` / `REPLACE`, statement frame | |
| `SET` | `UPDATE`, statement frame | |
| `USING`, `ON`, `WHEN` | `MERGE`, statement frame | `WHEN [NOT] MATCHED` lines at clause level. The `WHEN` of a `CASE` expression is no clause keyword. |

```sql
SELECT
    o.order_id,
    o.customer_id
FROM orders o
INNER JOIN order_items i
    ON o.order_id = i.order_id
WHERE o.customer_id = :iv_customer
    AND o.status = 'A'
GROUP BY o.order_id, o.customer_id
ORDER BY o.order_id DESC
```

**Join cardinality.** The words between the join type and `JOIN` (`sql-sqlscript.md` §3.4.6) are a part of the join phrase. Without a join type, the cardinality starts the phrase:

```ebnf
join_phrase  ::= [ join_type ] [ cardinality ] [ "CASE" ] "JOIN"
cardinality  ::= side "TO" side
side         ::= "MANY" | "ONE" | "EXACT" "ONE"
```

```sql
FROM orders o
LEFT OUTER MANY TO ONE JOIN hubs h
    ON o.hub_id = h.id
EXACT ONE TO MANY JOIN items i
    ON i.order_id = o.id
```

`MANY`, `ONE`, `EXACT` and `TO` are no reserved words. They are a cardinality only when both sides, the `TO` and the `JOIN` are there; otherwise each is a name or an alias (`FROM one JOIN many m`, `FROM orders one JOIN hubs`). Two uses of a cardinality are no join of the `FROM` clause and stay inline:

- in the list of `WITH ASSOCIATIONS (MANY TO ONE JOIN ...)`, which is in parentheses;
- in the filter of an association, where `]` follows the `JOIN` (`t:a[b > 1 USING ONE TO MANY JOIN]`).

**`CASE JOIN`.** Its branches hold the joined tables, so they are laid out below the join under every `caseLayout`:

- The `CASE JOIN` ends the line of the join phrase, which is at clause level.
- Each `WHEN` and `ELSE` starts a line at clause level `+ 1`.
- `END` starts a line at clause level. The alias stays on it.
- `THEN`, `RETURN`, `FROM`, `ON`, `AND` and `OR` of a branch start no line, and a `,` between the columns of a `RETURN` separates no items of the `FROM` list. A subquery in a branch has its own clauses (§4.2).
- A branch that is too long is wrapped like that of a `CASE` expression: before its `THEN` first (§4.6).

```sql
FROM parcels p
LEFT OUTER MANY TO ONE CASE JOIN
    WHEN p.kind = 'A' THEN RETURN (city, zip) FROM depots ON p.depot_id = depots.id
    ELSE RETURN (name, zip) FROM places ON p.place_id = places.id
END AS d
WHERE d.zip = :iv_zip
```

In parentheses that hold no subquery (`FROM (parcels p MANY TO ONE CASE JOIN ...)`), no clause word starts a line. There the `END` is at the level `C` of a `CASE` expression (§6.4), and the branches are at `C + 1`.

### 4.4 Lists

A list is broken one item per line only when its context is in `oneItemPerLine` **and** it has a top-level comma. Single-item lists stay inline (`SELECT a`, `PROCEDURE p (IN a INT)`), except for a list in parentheses on a line that is too long (below). When the first comma arrives, the items already emitted move to a new line at item level, and every line created since then is shifted by the same delta. The lines of a `CASE` on the clause line are at item level already (§6.4) and stay, with everything after them.

| Context | Container | Item level |
| :--- | :--- | :--- |
| `select` | after `SELECT [DISTINCT \| ALL] [TOP n]` | clause level `+ 1` |
| `from` | after `FROM` | clause level `+ 1` |
| `groupBy`, `orderBy` | after `GROUP BY` / `ORDER BY` | clause level `+ 1` |
| `set` | after `UPDATE ... SET` | clause level `+ 1` |
| `parameters` | first `(` after the routine name in `CREATE` / HDI `PROCEDURE` / `FUNCTION` | `base + 1` |
| `columnDefinitions` | first `(` after the table name in `CREATE TABLE`, `TABLE (` in `CREATE` / `DECLARE` (`RETURNS TABLE (...)`, `DECLARE lt TABLE (...)`) | `base + 1` |
| `insertColumns` | first `(` after the target name in `INSERT` / `CREATE VIEW` | `base + 1` |
| `values` | `(` after `VALUES` | `base + 1` |

**One item on a line that does not fit.** When a line is longer than `maxLineLength` and holds a whole list in parentheses with one item (`parameters`, `columnDefinitions`, `insertColumns` or `values`, when it is in `oneItemPerLine`), the list is laid out like one with several items: `(` ⏎ the item at `base + 1` ⏎ `)` at `base`, followed by the rest of the line. This comes before wrapping (§4.6), and each of the lines is wrapped if it is still too long. A list that starts with a comment, or whose `)` is on another line, stays as it is.

```sql
-- maxLineLength: 40
CREATE FUNCTION top_customers (
    p_min DECIMAL(15, 2)
)
```

`commaPosition: leading` puts `,` first on each item line and outdents it by 2 columns (space indentation, `indentWidth ≥ 2`, level `> 0`), so the item text stays aligned. A trailing comment of the previous item stays on the previous line.

### 4.5 Continuation Lines

- `AND` / `OR` at the top of a `WHERE`, `HAVING` or `ON` clause break to clause level `+ 1` (`breakLogicalOperators`, `logicalOperatorPosition`). They do not break inside a `CASE` expression or a `CASE JOIN` of the same frame, or inside `plain` / `list` parentheses (a `sub` frame has its own clauses).
- `BETWEEN x AND y`: that `AND` never breaks (and is not a wrap candidate).
- `ON`: see §4.3.

### 4.6 Wrapping (`maxLineLength > 0`)

Applied per rendered line after layout. Wrap candidates, by priority:

1. after `,`
2. before the `WHEN` or `ELSE` of a `CASE` expression (below)
3. before the `THEN` or `END` of a `CASE` expression (below)
4. before `AND` / `OR` (not the `BETWEEN` one)
5. before binary `||`, `+`, `-`, `*`, `/`, `%`
6. before the owner of a group, when that keeps the group whole (below)

The break is chosen at the lowest depth (the number of parentheses and `CASE` expressions open on the line), then the highest priority, then the rightmost position that fits. Never: before `)` or `;`, next to a comment, or after the leading comma of a `hang` line. A token longer than the limit stays on its line (the line may exceed `maxLineLength`).

**Width of comments.** A block comment with code after it on its line counts with its width, and so does the space before it. A trailing comment, block or line, does not count: the code before it does not break to make room for it. A block comment over several lines does not count either.

```sql
-- maxLineLength: 40
CALL /* daily */ add_order(first_one,
        second_one);
CALL add_order(first_one, second_one); /* daily */
```

**`CASE` expressions.** The branches of a `CASE` expression (§6.4) come before what is inside them: a `WHEN` line that is too long breaks before its `THEN` first, and inside the condition or the value only when that is not enough.

- `caseLayout: multiline`, and every `CASE JOIN` (§4.3): `WHEN`, `ELSE` and `END` start a line already, so `THEN` is the only one of these words that a line breaks before.
- `caseLayout: inline`: the whole `CASE` is on one line, and all four words count. The `WHEN` directly after `CASE` is no candidate. The words are one level deeper than the `CASE`, so a line breaks around a `CASE` (after a `,`, before a `||`) before it breaks inside.

The `WHEN`, `THEN`, `ELSE` and `END` of a statement are no candidates: `IF`, `ELSEIF`, the statement `CASE`, and the `WHEN [NOT] MATCHED` of a `MERGE`.

```sql
-- maxLineLength: 40
        WHEN amount >= 100
            AND region
            NOT IN ('EU', 'US')
            THEN 'large'
        WHEN is_overdue_since_last_month = 1
            THEN 'overdue_order'

-- maxLineLength: 40, caseLayout: inline
    CASE WHEN a = 1 THEN 'first'
        WHEN b = 2 THEN 'second'
        ELSE 'other' END AS size_class,
```

**Owner of a group.** A break inside parentheses is the last resort. The owner of a `(` is the keyword, function, type, name or `:variable` directly before it. Every such word is one: which words can stand before a `(` is not limited to a list. A string, a number, a `)` or an operator owns nothing. The candidate is at the depth outside the group, before the whole phrase of the owner:

- before the first part of a qualified name (`sales.top_n(`) or of a chain of calls (`shape.ST_Buffer(1).ST_Within(`), and before a sign or other token written against it;
- before the words of the catalog role `fmt-keeps-next` in front of it, which a line never ends with for the sake of a group: `NOT IN (`, `PRIMARY KEY (`, `PARTITION BY RANGE (`, `WITH HINT(`, `AS DECIMAL(`, `NEW ST_POINT(`, `CALL p(`, `WHEN ABS(`.

There is no candidate when the group goes on in other lines (a subquery, a broken list, a multiline `CASE`), or when the phrase starts the line, follows `,` or a binary operator of priority 5, or starts with `AND` / `OR` or a word of priority 2 or 3: those have a candidate of their own there, or none (`BETWEEN`).

The candidate counts only when it saves the group. With the break, everything from the owner up to the next candidate at the same or a lower depth, and at least up to the `)` of the group that the limit falls into, must fit on the continuation line. A longer group is broken inside, as if there were no candidate 6. Only when the line has no other candidate at all, the owner is also used for a group that is broken inside later, if the text up to the next candidate at any depth then fits.

```sql
ALTER SYSTEM ALTER CONFIGURATION ('indexserver.ini', 'SYSTEM')
    SET ('sql', 'plan_cache_size') = '4000000' WITH RECONFIGURE;

-- maxLineLength: 40
lv_flag = :some_long_value
    NOT IN (first_value, second);

-- no outer break: the group before the limit has no owner
CREATE VIEW emp_names COMMENT 'names' (emp,
        name) AS

-- no outer break: the group is too long for one line
lv = COALESCE(first_choice,
        second_choice, last_choice);
```

**Arguments of a type.** `DECIMAL(15, 2)` has no candidates inside when the type fits on a continuation line, even if the line stays too long. `NEW ST_POINT(1, 2)` is a call, not a type.

**Indent of a continuation line.** The larger of

- `base + 1 + d`, where `d` is the number of parentheses (`(`, `[`) that the line opened before the break and that are still open there;
- one level more than the rendered line that holds the innermost of them (`base` for the first rendered line).

So a break outside parentheses is at `base + 1`, a break inside a call is deeper than the call, and a later break at a lower depth returns to the lower indent. A parenthesis that an earlier line opened does not count: a line that starts with `)` or with the `END` of a `CASE` continues one level deeper than itself. `aligned` lines keep their pad, and the outdent of a leading comma (§4.4) is not part of the level.

```sql
FROM documents,
    JSON_TABLE(documents.doc,
        '$.lines[*]' COLUMNS (id INT PATH '$.id')) AS jt

-- maxLineLength: 40
CREATE VIEW emp_names COMMENT 'employee names' (emp,
        name) (IN p_dept INTEGER,
            IN p_status NVARCHAR(10) DEFAULT 'ACTIVE') AS
```

The second break of `emp_names` is at depth 1 like the first, but its `(` is on a continuation line, so it goes one level deeper than that line.

**After a comment.** A line comment, or a comment on its own line, ends the line inside parentheses too. The next line gets the indent of a continuation line at the same place, whatever `maxLineLength` is, and so does the comment on its own line. A `)` that starts the line after a comment is at the `base` of the line that holds its `(`. After the `)` of an inner group, the indent is that of the outer group again.

```sql
CALL load_orders(first_table, -- staging
        second_table, third_table);

CALL load_orders(pick_table(1, -- newest
            :lv_region), -- staging
        second_table -- archive
);
```

This holds for `plain` frames (§4.2). The lines of a broken list (§4.4), a subquery or a `HIERARCHY*` call have a level of their own.

**What a continuation line opens.** Lines that the layout places from a `(` (§4.2, broken lists of §4.4 included) or from a `CASE` (§6.4) are placed from the continuation line that the `(` or the `CASE` is on.

---

## 5. Embedded Queries

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Declarative SQLScript Logic" … "SQLScript Variable Cache": table variable assignment `<table_variable> = <select_statement>`, `<proc_table_default> ::= { DEFAULT | '=' } { <select_statement> | ... }`
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Logic Container" … "Import and Export of Encrypted SQLScript Objects": `<func_return_statement> ::= RETURN <function_return_expr>`, `<func_return_expr> ::= <table_variable> | <subquery>`

| Source shape | Layout |
| :--- | :--- |
| `lt = SELECT ...`, `lt := SELECT ...`, `lt = WITH ...` | `embeddedQueryLayout` (§5.1) |
| `RETURN SELECT ...`, `RETURN WITH ...` | `embeddedQueryLayout` (§5.1) |
| `lv := (SELECT ...)`, `lt = (SELECT ...)`, `IN (SELECT ...)`, `EXISTS (SELECT ...)`, `FROM (SELECT ...) x` | `sub` frame: body one level deeper, `)` back at the base (§4.2) |
| `CREATE VIEW v AS SELECT ...` | `AS` ends the line, `SELECT` starts a line flush with the statement |
| `DECLARE CURSOR c FOR SELECT ...` | `FOR` ends the line, `SELECT` flush |
| `DECLARE lt TABLE (...) = SELECT ...` / `DEFAULT SELECT` | `=` / `DEFAULT` ends the line, `SELECT` flush |
| `INSERT INTO t (...) SELECT ...` | `SELECT` flush on its own line |
| `WITH a AS (...), b AS (...) SELECT ...` | each CTE `sub` frame; `,` breaks to the clause level; main `SELECT` flush |
| `... UNION [ALL] SELECT ...` | set operator on its own line at the clause level; next `SELECT` at the same level |

```sql
CREATE VIEW v AS
SELECT
    a,
    b
FROM t
WHERE x = 1

SELECT a
FROM t
WHERE a IN (
    SELECT b
    FROM u
    WHERE c = 1
)
```

### 5.1 `embeddedQueryLayout` `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

**Trigger.** In the statement frame (not inside parentheses), the next word is `SELECT` or `WITH`, and the statement so far is either

- at most three code tokens ending with `=` or `:=` (`lt =`, `:lt =`, `lt :=`), or
- exactly `RETURN`.

The tokens before `SELECT` / `WITH` are the **prefix**. Parenthesised queries (`lv := (SELECT ...)`) are not affected: they are `sub` frames.

**Values.** `L` = statement level, `w` = `indentWidth`.

| Value | Prefix line | Clauses | Lists, `ON`, `AND` / `OR` | Nested `(...)` on the prefix line |
| :--- | :--- | :--- | :--- | :--- |
| `hanging` (default) | `SELECT` / `WITH` stays on it | `L + 1` | `L + 2` | relative to `L + 1` (the prefix line's base) |
| `aligned` | `SELECT` / `WITH` stays on it | column of `SELECT` / `WITH` | that column `+ w` | relative to that column |
| `newLine` | ends after `=` / `:=` / `RETURN` | `L + 1` (`SELECT` starts the line) | `L + 2` | n/a |

The layout applies to every clause of the query: `WITH` CTEs and their `,`, the main `SELECT`, set operators and the `SELECT` after them, `INTO`, joins, `ON`, `AND` / `OR` continuations, `sub` frames (indented relative to the new base) and wrapped continuation lines. The terminating `;` stays on the last line.

```sql
-- hanging (default)
    lt = SELECT
            o.order_id,
            o.customer_id
        FROM orders o
        INNER JOIN order_items i
            ON o.order_id = i.order_id
        WHERE o.customer_id = :iv_customer
        ORDER BY amount DESC;

-- aligned
    lt = SELECT
             o.order_id,
             o.customer_id
         FROM orders o
         INNER JOIN order_items i
             ON o.order_id = i.order_id
         WHERE o.customer_id = :iv_customer
         ORDER BY amount DESC;

-- newLine
    lt =
        SELECT
            o.order_id,
            o.customer_id
        FROM orders o
        WHERE o.customer_id = :iv_customer;
```

`WITH`, set operators and nested queries:

```sql
-- hanging                          -- aligned                       -- newLine
    lt = WITH c AS (                    lt = WITH c AS (                 lt =
            SELECT a                             SELECT a                    WITH c AS (
            FROM t                               FROM t                          SELECT a
        )                                    )                                   FROM t
        SELECT a                             SELECT a                        )
        FROM c                               FROM c                          SELECT a
        UNION ALL                            UNION ALL                       FROM c
        SELECT b                             SELECT b                        UNION ALL
        FROM u;                              FROM u;                         SELECT b
                                                                             FROM u;

-- hanging: a sub-query in the prefix line is relative to L + 1
    RETURN SELECT a
        FROM (
            SELECT a
            FROM t
        ) s
        WHERE a > 0;
```

**Fallbacks.**

| Condition | Result |
| :--- | :--- |
| `aligned` and indentation resolves to tabs (`useTabs`) | `hanging`. A column cannot be reached with tabs. |
| `aligned`, `maxLineLength > 0`, and the 0-based column of `SELECT` / `WITH` is greater than `⌊maxLineLength / 2⌋` | `hanging`. A long prefix would push the query into the right half. |
| A line comment ends the prefix line (`lt = -- note` ⏎ `SELECT ...`) | `newLine`, for every value. |

**Out of scope.** `CREATE VIEW ... AS`, `DECLARE CURSOR ... FOR`, `DECLARE ... = / DEFAULT` and `INSERT ... SELECT` keep the flush layout of §5. Their `SELECT` is on its own line, so the clauses do not read as a new statement. The previous behaviour (`SELECT` inline, clauses at `L`) is not offered as a value: it made the clauses look like separate statements.

---

## 6. Statements & Blocks

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Logic Container" … "Import and Export of Encrypted SQLScript Objects"
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Imperative SQLScript Logic" … "Recursive SQLScript Logic"

### 6.1 Routine Headers

`CREATE [OR REPLACE] PROCEDURE | FUNCTION | LIBRARY` and the headerless HDI forms `[HDI]` (`PROCEDURE "p" ...`, `FUNCTION "f" ...`).

- Parameters: `parameters` list (§4.4).
- `procedureHeaderOnSeparateLines`: `LANGUAGE`, `SQL SECURITY`, `DEFAULT SCHEMA`, `READS SQL DATA`, `MODIFIES SQL DATA`, `DETERMINISTIC`, `RETURNS`, `AS` each start a line at `L`. Not inside the parameter list. `DEFAULT` only before `SCHEMA`, `SQL` only before `SECURITY` and not after `READS` / `MODIFIES`.
- `RETURNS TABLE (...)`: `columnDefinitions` list.
- `USING <lib> AS <alias>;` between `AS` and `BEGIN` is its own statement at `L`.
- Declarations of variables and cursors between `AS` and `BEGIN` (`sql-sqlscript.md` §4.1) each start a line at `L + 1`.
- `AS HEADER ONLY` and `AS HEADER ONLY ON INVALID` stay on one line. They are no declaration: `BEGIN` ... `END` after `ON INVALID` is laid out as after a plain `AS`. `HEADER` without `ONLY` after it is the name of a variable.
- `beginOnNewLine`: `BEGIN` starts a line. `false`: it stays after `AS`. `DO BEGIN` always stays together.

```sql
CREATE PROCEDURE p (
    IN a INT,
    OUT b INT
)
LANGUAGE SQLSCRIPT
SQL SECURITY INVOKER
DEFAULT SCHEMA s
READS SQL DATA
AS
BEGIN
    b = :a;
END
```

```sql
CREATE FUNCTION list_rates
RETURNS TABLE (rate INTEGER)
AS HEADER ONLY ON INVALID
BEGIN
    RETURN SELECT rate
        FROM rates;
END;
```

### 6.2 Blocks

| Opener | Header ends at | Body level | Closer |
| :--- | :--- | :--- | :--- |
| `BEGIN [SEQUENTIAL EXECUTION \| PARALLEL EXECUTION \| AUTONOMOUS TRANSACTION \| ATOMIC]` | the modifiers | `L + 1` | `END` |
| `IF <cond> THEN` | `THEN` | `L + 1` | `ELSEIF <cond> THEN` / `ELSE` at `L`, `END IF` |
| `WHILE <cond> DO`, `FOR ... DO` | `DO` | `L + 1` | `END WHILE` / `END FOR` |
| `LOOP` | `LOOP` | `L + 1` | `END LOOP` |
| `CASE <expr>` (statement) | `CASE` line | `WHEN ... THEN` at `L + 1`, body at `L + 2` | `ELSE` at `L + 1`, `END CASE` at `L` |

A `SEQUENTIAL EXECUTION` after `THEN`, `ELSE`, `DO` or `LOOP` stays on the line of the header, as it does after `BEGIN`.

`IF`, `WHILE`, `FOR`, `LOOP` and statement `CASE` open a block only where a statement starts in the statement frame: as its first word, and at the two positions below. `BEGIN` opens a block anywhere in the statement frame (`AS BEGIN`, `DO BEGIN`), and inside parentheses after `SQL FUNCTION`. A condition that contains a query (`IF EXISTS (SELECT ...) THEN`) uses a `sub` frame.

The layout of statement `CASE` is for tolerance only: SQLScript in the SAP HANA database has no such statement (`sql-sqlscript.md` §4.1).

```sql
BEGIN
    DECLARE i INTEGER;
    IF :a = 1 THEN
        x = 1;
    ELSEIF :a = 2 THEN
        x = 2;
    ELSE
        x = 3;
    END IF;
    FOR i IN 1..10 DO
        x = :x + 1;
    END FOR;
    CASE :a
        WHEN 1 THEN
            x = 1;
        ELSE
            x = 3;
    END CASE;
END
```

**Labels:** the label of a statement (`sql-sqlscript.md` §4.1) stands on the line where the statement starts: `l: BEGIN`, `l: SELECT a`, without a blank before the `:` and with one after it. The label starts the line where the word after it would start one, also at the two positions below, after `AS` and with `beginOnNewLine`; `DO l: BEGIN` stays together. The statement is laid out as without the label, so `END` and the clauses of a query are at the level of the label. Only a line comment after the `:`, or a comment on its own line, moves the word to the next line. The library before a member with a blank after the `:` is laid out as a label (`lib : v = 1` as `lib: v = 1`), also in an expression (`x = lib : v + lib : f (1)` as `x = lib: v + lib: f (1)`). The blank after the `:` stays, because `date: v` is a member and `date:v` is an error. `lib :v` keeps its blank too: only the declarations of the routine could tell it from a name and a variable without the operator between them. A name before the `;` of an `END` that closes a `BEGIN` block, or of the `END IF`, `END CASE`, `END LOOP`, `END WHILE` or `END FOR` of a statement, is the end label and stays on the line of the `END`, also with `trailingSemicolon: add`. A statement verb there is one only when the statement has that label.

```sql
BEGIN
    load: BEGIN
        x = 1;
    END load;
    l: LOOP
        x = :x + 1;
        BREAK;
    END LOOP l;
END
```

**`BEGIN` inside a query:** the `BEGIN` of `FROM SQL FUNCTION ... BEGIN` (SAP HANA SQLScript Reference for SAP HANA Platform, "SQL Embedded Function") starts a line at the clause level (`beginOnNewLine`), also after a comment. A comment on its own line before it is at that level too. In an embedded query (§5.1) this level is deeper than `L`. The body is one level deeper than the line that holds the `BEGIN`, and `END` is at the level of that line. The query goes on after the `END` with the clause it had before the `BEGIN`: a join, its `ON` and the `AND` / `OR` of its condition, and the clauses that follow, are laid out as after a table name. With `embeddedQueryLayout: aligned` all of them keep the column of the query. The next statement is at `L` again, also when the query has several of these blocks. The same holds for an `SQL FUNCTION` inside the body of another one. The word after this `END` is never part of it: `END FOR UPDATE` is `END` and a clause.

```sql
BEGIN
    lt = SELECT x.a
        FROM SQL FUNCTION RETURNS TABLE (a INTEGER)
        BEGIN
            RETURN SELECT 1 AS a
                FROM dummy;
        END x
        JOIN stock t
            ON x.a = t.a
            AND x.a > 0
        WHERE x.a < 10;
    n = 1;
END
```

**`SQL FUNCTION` inside parentheses:** the `BEGIN` opens a block there too, at any depth. `BEGIN` and `END` are at the clause level of the subquery, the body one level deeper. The statement around the block and its open parentheses go on after the `END`: the clauses that follow stay at the level of the subquery, its `)` closes it, and the next statement is at `L`. In parentheses that hold no query (`FROM (t JOIN SQL FUNCTION ... END x ON ...)`), `BEGIN` and `END` are one level deeper than the line of the `(`. A `BEGIN` in parentheses without `SQL FUNCTION` before it opens no block.

```sql
BEGIN
    lt = SELECT *
        FROM (
            SELECT a
            FROM SQL FUNCTION RETURNS TABLE (a INTEGER)
            BEGIN
                RETURN SELECT 1 AS a
                    FROM dummy;
            END
            WHERE a > 0
        ) x;
    n = 1;
END
```

**After a handler header or annotations:** a statement also starts

- after the header of an exception handler, `DECLARE [EXIT | CONTINUE] HANDLER FOR <condition> [, ...]`. A condition is `SQLEXCEPTION`, `SQL_ERROR_CODE <n>` or a condition name. The `FOR` of `HANDLER FOR` opens no block;
- after the annotations `@<name>` or `@<name>(...)` before it, one or more, also between a handler header and its action.

There `IF`, `WHILE`, `FOR`, `LOOP` and statement `CASE` start a line at `L`, without a blank line before it, and are laid out as at the start of a statement. This does not depend on `beginOnNewLine`, which places `BEGIN` only. An action or an annotated statement that is no compound statement keeps the layout of its kind: `n = 2` stays on the line of the header.

```sql
BEGIN
    DECLARE EXIT HANDLER FOR SQL_ERROR_CODE 301, SQLEXCEPTION
    IF :n = 1 THEN
        n = 2;
    ELSE
        RESIGNAL;
    END IF;
    DECLARE EXIT HANDLER FOR stock_low n = 2;
    @AnalyzerSuppress('X')
    WHILE :n < 3 DO
        n = :n + 1;
    END WHILE;
    @AnalyzerSuppress('X') n = 5;
END
```

### 6.3 Other Statements

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE AUDIT POLICY Statement (Access Control)" § Syntax
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "CREATE AUDIT POLICY Statement (Access Control)" § Syntax (`EXCEPT` before `FOR`)

`UPDATE ... SET ... WHERE`, `MERGE INTO ... USING ... ON ... WHEN [NOT] MATCHED THEN ...`, `INSERT ... VALUES` follow §4.3. DDL and administration statements (`CREATE TABLE`, `ALTER SYSTEM ...`, `GRANT`, ...) have no clause keywords: they stay on one line (wrapped at `maxLineLength`) except for their list contexts.

In a statement that starts with `GRANT`, `REVOKE` or `CREATE AUDIT POLICY`, no word of §4.3 is a clause keyword: the privileges and audit actions `SELECT`, `INSERT`, `UPDATE` and `DELETE`, `FROM <grantee>` of `REVOKE`, `WITH GRANT OPTION`, and the `EXCEPT` before the `FOR` of an audit policy stay on the statement's line.

```sql
GRANT SELECT, INSERT, UPDATE ON sales.orders TO reporting WITH GRANT OPTION;
REVOKE UPDATE, SELECT ON sales.orders FROM reporting;
CREATE AUDIT POLICY watch_logins AUDITING ALL ACTIONS EXCEPT FOR ops_user LEVEL INFO;
```

The words of privileges are keywords in `GRANT` and `REVOKE`, also those that are names elsewhere (`DEBUG`, `ADMIN`, `METADATA`). The words of the catalog role `fmt-privilege-word` follow `keywordCase` in three places of the statement, and are names everywhere else:

| Place | Example (`keywordCase: lower`) |
| :--- | :--- |
| the privilege list, up to the first `ON`, `TO` or `FROM` | `grant catalog read, user admin to ops;` |
| after `ON`, a word that another name follows: the kind of the object | `grant usage on pse trust_store to app_user;`, `on remote source src` |
| `GRANTED` after the grantees, and the words after `WITH` | `granted by`, `with admin option` |

The name of the object (the last word before `TO` or `FROM`), the grantees and the grantor after `GRANTED BY` stay names: in `grant select on METADATA to r;` the table `METADATA` keeps its letter case. A role in the privilege list whose name is one of these words is cased as a keyword too (`grant monitor to ops;` for a role `MONITOR`). SAP HANA stores an unquoted name in upper case, so the statement means the same.

### 6.4 `CASE` Expressions

`CASE` that is not the first word of a statement is an expression, unless `JOIN` follows it (`CASE JOIN`, §4.3) or it starts `CASE SENSITIVE | INSENSITIVE IDENTITY` of an identity provider, which has no `END`.

- `caseLayout: multiline`: each `WHEN` and `ELSE` starts a line at `C + 1`, `END` starts a line at `C`.
- `caseLayout: inline`: no breaks (only wrapping, §4.6).

`THEN` stays on the line of its `WHEN`, unless that line is too long (§4.6).

`C` is the base of the line that holds the `CASE`. If that line is at the level of the clause or block header around the `CASE`, `C` is one level deeper, so that `END` does not read like a new clause or the end of the block:

| Line that holds the `CASE` | `C` |
| :--- | :--- |
| starts with the `CASE` | base |
| at the clause level of the innermost clause (§4.3) around the `CASE`, also through `plain` and `list` parentheses (`HAVING SUM(CASE`, `OVER (ORDER BY CASE`) | clause level `+ 1` |
| at the level of a clause of a `HIERARCHY*` function (`hier` frame, §4.2) | that level `+ 1` |
| at the level of the block header around the `CASE`: `IF`, `ELSEIF`, `WHILE`, `FOR`, statement `CASE` and its `WHEN` | that level `+ 1` |
| a continuation line (§4.6) | the level of that line |
| any other: a list item, the `ON` of a join, an `AND` or `OR` line, an assignment, an outer `CASE` | base |

```sql
SELECT
    CASE
        WHEN a = 1 THEN 'x'
        ELSE 'y'
    END AS c,
    b
FROM t
WHERE b = CASE
        WHEN c = 1 THEN 1
        ELSE 0
    END
    AND d = 2
ORDER BY CASE
        WHEN status = 'A' THEN 1
        ELSE 0
    END DESC, b
```

```sql
    IF CASE
            WHEN qty = 0 THEN 1
            ELSE 2
        END > 1 THEN
        n = 1;
    END IF;
    lv = CASE
        WHEN qty = 0 THEN 1
        ELSE 2
    END;
```

```sql
-- maxLineLength: 40
SELECT
    a,
    COALESCE(first_choice,
            second_choice, CASE
                WHEN x = 1 THEN y
                ELSE z
            END) AS r
FROM t;
```

---

## 7. Tokens: Case & Spacing

### 7.1 Word Classes

| Class | Rule | Option |
| :--- | :--- | :--- |
| `ident` | next to `.` (`t.select`, `s.f(`), the label of a block or loop and its end label (`load: BEGIN`, §6.2), or no other class applies | `identifierCase` |
| `function` | in catalog `FUNCTIONS` and followed by `(`. If the word is also a type, it is a type after an identifier, a quoted identifier or `AS` (`CAST(a AS DECIMAL(10))`) | `functionCase` |
| `type` | in catalog `TYPES` | `dataTypeCase` |
| `keyword` | catalog `KEYWORDS`; `YEAR` ... `SECOND` before `FROM` (`EXTRACT(YEAR FROM d)`); statement nouns in the first 6 tokens of a DDL verb statement or HDI root; `ALTER SYSTEM` words; the words of the catalog role `fmt-privilege-word` in their places of a `GRANT` or `REVOKE` statement (§6.3); `HIERARCHY*` clause / option words in their slot (`sql-sqlscript.md` §4.5); `HEADER` and `INVALID` (catalog role `fmt-header-only-word`) in `AS HEADER ONLY [ON INVALID]` of a routine header (§6.1), after `CREATE` and `ALTER`, so a column `invalid` or a variable `header` stays a name; a routine language (catalog `KNOWN_LANGUAGES`: `SQLSCRIPT`, `GRAPH`, `R`, `RLANG`, `AFLLANG`, ...) right after `LANGUAGE`, so `R` elsewhere stays a name | `keywordCase` |

String prefixes are upper-cased (`n'abc'` → `N'abc'`). String bodies, quoted identifiers and comments are never changed. `::SYSVAR` names follow `keywordCase`.

### 7.2 Spacing

- No space before `,` `;` `.` `..` `)` `]` or after `(` `[` `.` (except `spacesInsideParentheses` for `(` `)`).
- `(`: no space after a function, a type, `HINT` or a unary operator; a space after a keyword; after an identifier or a quoted identifier, as in the source. List-context `(` follows `spaceBeforeListParenthesis`.
- `+` / `-` are unary when the previous token is not value-like. `*` after a non-value is a wildcard (`COUNT(*)`, `t.*`). With `spacesAroundOperators: false`, `- -` and `/ *` keep a space so they never form a comment.

### 7.3 Identifier Quotes

`removeUnnecessary` unquotes `"NAME"` when the name matches `^[A-Z_][A-Z0-9_]*$`, is not catalog `PROTECTED` (reserved words and quote-protected words), and is not next to `.` (qualified names keep their quotes).

---

## 8. Comments, Blank Lines & Semicolons

### 8.1 Comments

- **Standalone** (a line break before it, or first in the file): own line. Between statements at `L`. Inside a statement at the indent of the next line, except before some clause keywords (§11).
- A comment does not change the level of the line after it. After a `WITH` list or a set operator, `SELECT` starts at the clause level with or without a comment before it, and the comments on their own lines before it are at that level too. The same holds for the next common table expression after a `,`.
- **Trailing**: stays on the line of the previous token. A line comment ends the line.
- Multi-line block comments: if every inner line starts with `*`, the inner lines are re-indented to the comment's indent `+ 1` space; otherwise they are kept verbatim. Trailing whitespace is removed.

```sql
WITH recent AS (
    SELECT order_id
    FROM orders
)
-- main query
SELECT
    order_id,
    1 AS n
FROM recent
UNION ALL
-- older orders
SELECT
    order_id,
    0
FROM archive_orders;
```

### 8.2 Blank Lines

Before each top-level statement: `blankLinesBetweenTopLevelStatements` (if `≥ 0`), inside blocks `blankLinesBetweenStatements` (if `≥ 0`). Otherwise the source count, capped at `maxConsecutiveBlankLines`. A standalone comment without a blank line before the next statement stays attached to it. `removeBlankLinesAtBlockEdges` drops blank lines after a block opener and before `END`.

- **`ELSEIF`, `ELSE` and a later `WHEN`** of a statement `CASE` get the blank lines of a statement: they follow the last statement of the branch before them, so `blankLinesBetweenStatements: 1` puts a blank line before each. This is intended. After a branch without statements they follow a block opener.
- **The first `WHEN`** of a statement `CASE` follows a header, not a statement: the line of `CASE` counts as a block opener. `blankLinesBetweenStatements` puts no blank line before this `WHEN`, whatever its value.

```sql
-- blankLinesBetweenStatements: 1
BEGIN
    CASE :a
        WHEN 1 THEN
            x = 1;

        ELSE
            x = 2;

            y = 1;
    END CASE;

    IF :x = 2 THEN
        y = 2;

    ELSE
        y = 3;
    END IF;
END
```

### 8.3 Semicolons

- `;;` → `;`.
- `add` (not for fragments): terminates every statement before `END`, `ELSE`, `ELSEIF`, `WHEN` (statement `CASE`), and at end of input. Never after an `IF` / `WHILE` / `CASE` header, and never after the root statement of a headerless HDI artifact `[HDI]` (`PROCEDURE "p" ... END`, `TYPE "t" AS TABLE (...)`, `PROJECTION VIEW ...`, the roots in `sql-sqlscript.md` §6, `artifactRoots` in the catalog).
- `add` puts no `;` after the `END` of an `SQL FUNCTION` block (§6.2) when the query goes on after it, also when the block is in a subquery in parentheses. The query goes on with `,`, `)`, an alias, a join, `ON`, `WHERE`, `GROUP BY`, `HAVING`, `ORDER BY`, `LIMIT`, a set operator, `WITH HINT (...)`, `FOR UPDATE` and any other word that starts no statement. The statement ends, and gets its `;`, before `END`, `ELSE`, `ELSEIF`, `WHEN`, at the end of input and before a new statement: a statement word of the catalog (roles `sql-statement-starter`, `sqlscript-statement-starter`), a name followed by `=`, `:=` or `[`, or any other token that is no name. `WITH` starts a statement as `WITH <name> [(<columns>)] AS`, `FOR` as `FOR <name> IN` or `FOR <name> AS <cursor>`.
- `add` never ends a run of annotations (`@<name>`, `@<name>(...)`) that no statement follows: an annotation is no statement, and its syntax has no `;` (SAP HANA SQLScript Reference for SAP HANA Platform, "SQLScript Pragmas" § Syntax). `@popscope()` stays as it is before `END`, `ELSE`, `ELSEIF`, `WHEN` and at the end of input. The same holds for the header of an exception handler without its action. An annotated statement gets its `;` as any other: `@AnalyzerSuppress('X') n = 2 END` → `n = 2;`.
- `add` adds nothing at the end of a text that ends inside an unclosed string, quoted identifier, block comment or `hanasql-format off` region: the `;` would become part of it, and another one would follow on every pass.
- `remove` (not for fragments): removes only the last `;` of the document, before a `raw` region stops the search.

---

## 9. Safety Invariants

| Invariant | Mechanism / test |
| :--- | :--- |
| Never corrupt valid code: the output has the same token sequence as the input, apart from documented rewrites (case, quotes, `<>` / `!=`, `;` add / remove / dedupe) | `test/conformance.test.ts` (`word-sequence` check) |
| Never strip or reorder comments | §8.1 |
| No `;` appended to headerless HDI root statements `[HDI]` | §8.3, `test/format.test.ts` |
| `-- hanasql-format off` ... `-- hanasql-format on` (also `/* hanasql-format off */`, optional `:`) is copied verbatim, including its whitespace. An unterminated `off` runs to end of file | `tokenizer.ts` `collapseFormatOff` |
| Idempotent: `format(format(x)) === format(x)` for every option set. An unterminated string, quoted identifier or block comment runs to end of text but never includes the trailing whitespace there, so the final newline of pass 1 cannot widen it on pass 2 | `test/format.test.ts`, conformance harness (`default` and `narrow` profiles) |
| `[XSC]` Classic KV content in dual-mode files is never given to the SQL formatter | `isKeyValueArtifact()` |
| The lines between `BEGIN` and the closing `END` of a `LANGUAGE R` / `RLANG` / `GRAPH` routine are copied verbatim (§9.1) | `tokenizer.ts` `rawForeignBodies`, `test/format.test.ts` |
| The lines of a `HANA_CLOUD` macro stay lines of their own (§9.2) | `tokenizer.ts` `macroLines`, `test/format.test.ts` |

### 9.1 R and GraphScript Routine Bodies `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA R Integration Guide (2.0 SPS 08), "R Integration with SAP HANA"
> Source: SAP HANA Graph Reference, "Language Fundamentals" § Comments; "Typed Literals" § String Literals; "Graph Traversal Statements"
> Source: `docs/specs/grammars/sql-sqlscript.md` §3.4.1 (GraphScript bodies)
> Source: `docs/specs/grammars/sql-sqlscript.md` §4.1 (`LANGUAGE` clause)
> Source: https://cran.r-project.org/doc/manuals/r-release/R-lang.html (R 4.6.2): § 10.2 Comments, § 10.3.1 Constants, § 10.3.2 Identifiers
> Source: https://stat.ethz.ch/R-manual/R-patched/library/base/html/Quotes.html (R 4.5.0): § Raw character constants, § Names and Identifiers

The body of a `LANGUAGE R` or `LANGUAGE RLANG` routine `[XSC]` `[XSA]` `[HDI]` is R code that SAP HANA hands to the R environment. The formatter must not lex it as SQL: an R `#` comment, the R assignment `<-` and R names that are SQL keywords would all be changed. The body of a `LANGUAGE GRAPH` routine `[XSA]` `[HDI]` `[CLOUD]` is GraphScript, whose blocks use braces (`FOREACH v IN VERTICES(:g) { ... }`), which the SQLScript layout does not know: it would break them and add `;` after `}`. Both bodies are copied as written.

- **Trigger:** the word `R`, `RLANG` or `GRAPH` directly after the word `LANGUAGE` (comments between them are allowed), then the first word `BEGIN` before the next `;`.
- **Closing `END` of a GraphScript body:** GraphScript has the comments and literals of SQL (`--`, `/* */`, `'...'`, `"..."`), so it is lexed as SQL. The body ends at the first word `END` that is not followed by `TRAVERSE` (`END TRAVERSE [ALL];` is a GraphScript statement), as in the grammar (`sql-sqlscript.md` §3.4.1). Without one, the body runs to the end of the text.
- **Closing `END` of an R body:** a candidate is a word `END` (any case) after that `BEGIN` that is outside R comments (`#` to end of line), R strings (`"..."`, `'...'` with `\` escapes, raw strings `r"(...)"` / `R'[...]'` / `r"--{...}--"`) and backquoted names, and that:
  1. starts its line (only blanks before it),
  2. is followed on its line by nothing but blanks, `;` or a SQL comment,
  3. does not continue an R expression: the last R character before it is not one of `+ - * / ^ < > = ! & | ~ , ( [ { $ @ : % ?`.

  The first candidate followed by `;` closes the body; without one, the last candidate does. An R line `end` inside the body (an auto-printed variable) has no `;`, so it is passed over both for the routine's `END;` and for the final `END` of an HDI artifact. Without a candidate, the body runs to the end of the text (trailing whitespace excluded).

  **Inline `END`:** a routine may end on a line of R code, as the one-line examples of the SAP HANA Cloud Migration Guide do (`LANGUAGE RLANG AS BEGIN result <- input1; END;`). A word `END` outside R comments, strings and backquoted names that does not start its line also closes the body when the last R character before it is `;` (or no R code comes between `BEGIN` and it: `BEGIN END;`), `;` follows it, and only blanks or a SQL comment follow that `;` on the line. The final `END` of a headerless HDI root has no `;`: there, only blanks and SQL comments up to the end of the text may follow it (`PROCEDURE "P" (IN t "T") LANGUAGE RLANG AS BEGIN r <- t; END`). The body then ends at the first `END` of either kind that closes it (an inline `END`, or a candidate followed by `;`). R code stays safe: in `x <- end; y <- 1` more code follows on the line, `x <- end;` has no `;` before `end`, and an auto-printed `end` has no `;` after it.
- **Body region:** from the line after `BEGIN` to the end of the line before the closing `END`. When code follows `BEGIN` on its line, the region starts right after `BEGIN` (blanks included) and is rendered on the line of `BEGIN`. When code precedes the closing `END` on its line (a GraphScript body, or an inline `END` of an R body), the region runs up to the `END` (blanks included) and `END` is rendered on the region's last line. The region becomes one `foreignBody` token and is copied verbatim like a `hanasql-format off` region: indentation, blank lines, trailing blanks and line breaks (converted to the resolved EOL). So `BEGIN INTEGER i = 0; END` stays one line. A body of blanks only gives no region.
- **Everything else is formatted as usual:** the routine header (§6.1), `BEGIN` (`beginOnNewLine`) and `END` (re-cased, at `L`), the `;` after `END` (§8.3, no `;` after a headerless HDI root), and the statements that follow.
- **Range formatting:** a range that overlaps such a body is formatted only when the range alone holds the whole body and its `LANGUAGE` clause. Otherwise it is left unchanged (`rangeKeepsForeignBodies` in `dispatch.ts`).

```sql
CREATE PROCEDURE "SCORE" (
    IN input1 "T_IN",
    OUT result "T_OUT"
)
LANGUAGE RLANG
AS
BEGIN
  # fit a model; keep rows where x > 0
  m <- lm(y ~ x, data = input1[input1$x > 0, ])
END;
```

### 9.2 The `HANA_CLOUD` Macro `[CLOUD]`

> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "HANA_CLOUD Macro" § Syntax
> Source: `docs/specs/grammars/sql-sqlscript.md` §4.18

A line that starts with `##ifdef`, `##if`, `##else`, `##endif` or `##end` (in any case) is laid out like a comment on a line of its own: its text is kept, it takes the indent of the code after it, and no code moves across it or onto its line. The code of both branches is laid out as if the macro were not there. A `,` that starts a branch stays in the branch.

```sql
CREATE TABLE parcels (
    id INT,
    remark
    ##ifdef HANA_CLOUD
    NVARCHAR(5000)
    ##else
    TEXT
    ##endif
);
```

---

## 10. Platform Notes

| Platform | Note |
| :--- | :--- |
| `[XSC]` | `.hdbprocedure` bodies, `.hdbview` / `.hdbtable` SQL DDL variants. KV variants use `classic-kv-formatting.md`. |
| `[XSA]` `[HDI]` | Headerless roots without `CREATE` (`PROCEDURE "p" ...`, `FUNCTION`, `VIEW`, `COLUMN TABLE`, `TYPE`, `PROJECTION VIEW`, ...) are formatted like their `CREATE` forms and never get a root `;` (§8.3). `USING ... AS ...;` before `BEGIN` keeps the HDI root state. |
| `[CLOUD]` | No layout differences. Cloud-only words (`REAL_VECTOR`, ...) are cased through the catalog. |

---

## 11. Known Gaps & Non-Goals

- No AST: layout is a single token pass with frame and block heuristics. Invalid SQL is laid out on a best-effort basis but never loses tokens.
- A standalone comment before a clause keyword other than `SELECT`, or before a set operator, is indented at the previous clause's continuation level (a `-- c` line after `FROM t` is indented one level deeper than the following `WHERE`). The clause keyword itself is at its own level.
- DDL statements (`CREATE TABLE ... PARTITION BY ...`, `ALTER TABLE ...`, `GRANT ...`) get no clause layout beyond list contexts and wrapping.
- `WINDOW` clauses and `OVER (...)` windows are not broken.
- `WITH` as the first word inside parentheses (`(WITH a AS (...) SELECT ...)`) is not a clause keyword, so its CTE commas do not break.
- `blankLinesBetweenTopLevelStatements` also applies between `USING ...;` and `BEGIN` of an HDI routine.
- Declarations between a routine header's `AS` and `BEGIN` (`sql-sqlscript.md` §4.1 `header_decl`) start on the line after `AS`, one per line, indented one level. Between them `blankLinesBetweenStatements` applies, before `BEGIN` `blankLinesBetweenTopLevelStatements`. A headerless HDI root keeps its `END` without `;`.
- No alignment of `AS` aliases or `=` signs, and no vertical alignment except `embeddedQueryLayout: aligned`.
- R or GraphScript routine bodies are copied, not formatted (§9.1).
- An R body line `end;` closes the body early. An R routine without `;` after its `END`, followed in the same file by more statements and another `END ...;`, keeps those statements in its body: they are copied unformatted (§9.1).
- Range formatting does not see a `hanasql-format off` pragma outside the range.
- Embedded SQL in other hosts (`.hdbview` KV `query = "..."`, CDS, `.xsjs` strings) is not formatted.
