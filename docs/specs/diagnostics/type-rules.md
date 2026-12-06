# SQLScript Type and Kind Rules (`type-rules.md`)

> **Status:** Authoritative Specification (Phase 3)
> **Rule Namespace:** `HANA-LINT-401` – `HANA-LINT-499`
> **Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
>
> **Sources:**
> - SAP HANA SQLScript Reference for SAP HANA Platform (2.0 SPS 08), "Scalar Variables", "Table Variable Type Definition", "Sorted Table Variables", "Index-Based Cell Access to Table Variables", "SQLScript Pragmas", "Procedure Parameters", "Variable Scope Nesting", "DECLARE EXIT HANDLER", "DECLARE CONTINUE HANDLER", "DECLARE CONDITION", "SIGNAL and RESIGNAL", "Supported Error Codes"
> - SAP HANA Cloud, SAP HANA SQLScript Reference (QRC 3/2026), the same topics
> - SAP HANA Performance Guide for Developers (2.0 SPS 08), "Searching for Key-Value Pairs in Table Variables"
> - SAP HANA SQL Reference Guide for SAP HANA Platform (2.0 SPS 08), "Data Types", "Binary Data Types", "Boolean Data Type", "Character String Data Types", "Data Type Conversion", "Datetime Data Types", "Large Object (LOB) Data Types", "Multi-valued Data Types", "Numeric Data Types", "Spatial Data Types", "Operators", "Expressions", "CAST Function (Data Type Conversion)", "NULLIF Function (Miscellaneous)"
> - SAP HANA Cloud, SAP HANA Database SQL Reference Guide (QRC 3/2026), the same topics, and "Vector Data Types", "JSON as a SQL Data Type"
> - SAP HANA SQLScript Reference for SAP HANA Platform (2.0 SPS 08) and SAP HANA Cloud, SAP HANA SQLScript Reference (QRC 3/2026), "Scalar Data Types", "Row-Type Variable", "Declare a Variable of Type ARRAY", "Concatenate Two Arrays", "Auto Type Derivation" (Cloud)
>
> **Code:** `src/analyzer/sqlscript-writes.ts` (`HANA-LINT-401` – `406`), on the symbol resolver `src/analyzer/sqlscript-symbols.ts` (`sql-intellisense.md` §8). Type model and expression typer: `src/analyzer/sqlscript-types.ts` (§6 – §8), on the catalog `docs/specs/catalogs/type-conversions.json` (generated `src/analyzer/type-catalog.ts`, `npm run build:reference-catalogs`).

The rules of this file check that a SQLScript value or variable is used as its declaration allows, that every variable a routine assigns is declared once, and that every condition it signals or handles is declared. §6 – §8 define the types that the type checks compare: they report nothing by themselves.

## 1. Principles

1. **Unknown is silent.** A rule reports only when everything it compares is known in the file: a declaration, a parameter mode, the signature of a routine of the same file. Column types, routines of other files and dynamic SQL are unknown offline.
2. **Errors are certain.** A finding is an `error` only when SAP HANA rejects the code. Code that SAP HANA accepts but that looks unintended is at most a `Hint`, and off by default (rule-suppression.md §2).
3. **Category and switch.** Every rule is category `lint` and runs with `hanasql.analyze.syntax`: the errors are ones SAP HANA reports when it creates the routine. `hanasql.analyze.rules` re-grades or turns off a single rule, and turns on a rule that is off by default; `hanasql-analyze-disable[-next-line|-file] HANA-LINT-40x` comments suppress it locally (rule-suppression.md).
4. **Rule IDs.** Every rule of this file takes the next free ID of `HANA-LINT-401` – `HANA-LINT-499`, type checks on §6 – §8 included.
5. **Targets.** SQL and SQLScript files: `.sql`, `.hdbprocedure`, `.hdbfunction`, `.hdbtablefunction`, `.hdbscalarfunction`, `.hdblibrary` (member routines), `.hdbtrigger`. Every routine the resolver reads: `CREATE PROCEDURE | FUNCTION | TRIGGER`, headerless HDI routines, library members and `DO` blocks (`sql-intellisense.md` §8.1).

## 2. Rule Index

| Rule ID | Severity | Default | Platforms | QuickFix | Trigger |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `HANA-LINT-401` | `Error` | on | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | No | A write to a `CONSTANT` variable. |
| `HANA-LINT-402` | `Error` | on | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | No | A write to an `IN` table parameter declared with `SEARCH KEY` (a sorted table). |
| `HANA-LINT-403` | `Hint` | off | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | No | A write to any other `IN` parameter. |
| `HANA-LINT-404` | `Error` | on | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | No | A name declared twice in one block, declaration section or parameter list. |
| `HANA-LINT-405` | `Error` | on | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | No | A value that is no table assigned to a name that no parameter or declaration in scope has. |
| `HANA-LINT-406` | `Error` | on | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Yes | A condition name in `SIGNAL`, `RESIGNAL` or a handler's condition list that no declaration in scope has. |

## 3. Writes

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Scalar Variables", "Table Variable Type Definition", "Index-Based Cell Access to Table Variables"

`HANA-LINT-401` – `403` read the occurrences of the symbol resolver (`sql-intellisense.md` §8.3). An occurrence is a write when the table below says so; the declaration itself (row 1) never is.

| Write | Example | Occurrence (§8.3) | Reported |
| :--- | :--- | :--- | :--- |
| Assignment with `=` or `:=`, also to an array element, a row field or a table cell | `lv = 1;` `la[2] = 1;` `lr.c = 1;` `lt.c[2] = 1;` | row 4 | yes |
| Multiple assignment from a function | `(lv_a, lv_b) = f(:x);` | row 4 | yes |
| `INTO` target of `SELECT`, `FETCH` and `EXEC` / `EXECUTE IMMEDIATE` | `SELECT c INTO lv FROM t;` | row 5 | yes |
| Table variable operation | `:lt.INSERT((1, 'a'));` `:lt.DELETE(2);` `UPDATE :lt SET ...;` `DELETE FROM :lt;` `INSERT INTO :lt VALUES (...);` | row 3 | yes |
| Whole-name argument of `CALL` bound to an `OUT` or `INOUT` parameter of a routine of the same file, by position or by `<param> =>` | `CALL p_load(:x, lv);` | row 7 | yes |
| Whole-name argument of `CALL` bound to an `IN` parameter, or to a routine the file does not declare | `CALL p_other(lv);` | row 7 | no: not a write, or unknown |
| Argument of `EXEC ... USING` | `EXEC 'SELECT ...' USING lv;` | row 7 | no: `USING` passes a value |
| `FOR` loop variable with the name of a visible symbol | `FOR lv IN 1 .. 3 DO` | row 4, `FOR` | no: the resolver links the two names without knowing that the loop writes the outer symbol (§8.2) |

Each finding spans the written name (without `:`). A symbol written several times gets one finding per write.

## 4. Rules

### `HANA-LINT-401` — Write to a Constant

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Scalar Variables" § Syntax, "Table Variable Type Definition" § Signature; SAP HANA Cloud, SAP HANA SQLScript Reference, the same topics

- **Facts:** `DECLARE <name> [, <name>]... CONSTANT <type> <default>` declares a scalar, row, array or table variable whose value is the default. A `CONSTANT` table variable is read-only: it cannot be assigned again, and its declaration needs a default.
- **Trigger:** a write (§3) to a symbol declared with `CONSTANT`: a `DECLARE` in the body, or a declaration in the routine header.
- **Severity:** `error`.
- **Message:** `Cannot write to constant '<name>': a CONSTANT keeps the value of its declaration.`
- **Not reported:** a write to an inner variable of the same name that hides the constant (scopes: `sql-intellisense.md` §8.2); a read of the constant.
- **Out of scope:** `VARIABLE <name> CONSTANT` members of a `.hdblibrary` are not symbols of the resolver (§8.1), so a write to one is not checked.

```sql
DO BEGIN
  DECLARE lc_rate CONSTANT DECIMAL(5, 2) = 0.19;
  DECLARE lc_codes CONSTANT TABLE (code NVARCHAR(3)) = SELECT 'A01' AS code FROM dummy;
  lc_rate = 0.2;                              -- HANA-LINT-401
  SELECT MAX(rate) INTO lc_rate FROM rates;   -- HANA-LINT-401
  :lc_codes.INSERT(('B02'));                  -- HANA-LINT-401
  BEGIN
    DECLARE lc_rate DECIMAL(5, 2);
    lc_rate = 0.2;                            -- no finding: the inner variable
  END;
END;
```

### `HANA-LINT-402` — Write to an Input Sorted Table

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Sorted Table Variables" § Procedure or Function Parameters; SAP HANA Cloud, SAP HANA SQLScript Reference, "Sorted Table Variables"

- **Facts:** a table parameter takes a search key with `IN <param> TABLE (<columns>) SEARCH KEY (<columns>)` or `IN <param> <table_type> SEARCH KEY (<columns>)`, which makes it a sorted table variable. An input sorted table variable cannot be modified in the procedure or function.
- **Trigger:** a write (§3) to an `IN` parameter whose declared type contains `SEARCH KEY`.
- **Severity:** `error`.
- **Message:** `Cannot modify '<name>': an IN parameter with a SEARCH KEY is a sorted table and is read-only in the routine.`
- **Out of scope:** a table type declared with a search key in its `CREATE TYPE` statement: the parameter's type is a name, and the type's definition is not read.

```sql
CREATE PROCEDURE p_rank (IN it_orders TABLE (id INT, amount DECIMAL(15, 2)) SEARCH KEY (id), OUT ev_count INT)
AS BEGIN
  :it_orders.DELETE(1);                       -- HANA-LINT-402
  ev_count = RECORD_COUNT(:it_orders);
END;
```

### `HANA-LINT-403` — Write to an Input Parameter

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Procedure Parameters", "Index-Based Cell Access to Table Variables", "SQLScript Pragmas" § Semantics; SAP HANA Performance Guide for Developers, "Searching for Key-Value Pairs in Table Variables"

- **Facts:** the reference's examples write to `IN` parameters of procedures and `DO` blocks: a scalar assignment, a table cell assignment, and `INSERT` / `DELETE` on an `IN` table parameter. SAP HANA accepts these writes; they change the routine's own copy. Only `OUT` and `INOUT` parameters return a value to the caller, and `INOUT` takes scalar values only.
- **Trigger:** a write (§3) to an `IN` parameter (also one declared without a mode) without `SEARCH KEY` (that one is `HANA-LINT-402`).
- **Severity:** `hint`. **Default:** off: the write is valid, and overwriting an input (`iv_date = COALESCE(:iv_date, CURRENT_DATE);`) is a common way to fill in a default. `"hanasql.analyze.rules": { "HANA-LINT-403": "hint" }` (or any severity) turns it on.
- **Message:** `'<name>' is an IN parameter: this write changes only the routine's copy, and the caller does not see it. Use a local variable, or an OUT parameter to return a value.`
- **Not reported:** `OUT` and `INOUT` parameters; the names of a scalar function's `RETURNS` list.

```sql
CREATE PROCEDURE p_total (IN iv_rate DECIMAL(5, 2), OUT ev_total DECIMAL(15, 2))
AS BEGIN
  iv_rate = 0.19;                             -- HANA-LINT-403, when turned on
  SELECT SUM(amount) * :iv_rate INTO ev_total FROM orders;
END;
```

## 5. Declarations

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Variable Scope Nesting", "Scalar Variables", "Table Variables", "Supported Error Codes" (`ERR_SQLSCRIPT_DUP_PARAMETERS` 1284, `ERR_SQLSCRIPT_DUP_DECL` 1285, `ERR_SQLSCRIPT_ID_NOT_DECLARED` 1287, `ERR_SQLSCRIPT_DUPLICATE_VARIABLE_NAME` 2821); SAP HANA Cloud, SAP HANA SQLScript Reference, the same topics

`HANA-LINT-404` – `406` read the symbols and scopes of the resolver (`sql-intellisense.md` §8.2): a `BEGIN ... END` block, each branch of an `IF`, and the body of `LOOP`, `WHILE` and `FOR` open a scope; a `FOR` loop variable has a scope of its own around the body's.

### `HANA-LINT-404` — Duplicate Declaration

- **Facts:** a local variable is visible in the block that declares it and in the blocks nested in it, where an inner declaration of the same name hides it. SAP HANA rejects a parameter list that names a parameter twice (`ERR_SQLSCRIPT_DUP_PARAMETERS`), a declaration section that declares a name twice (`ERR_SQLSCRIPT_DUP_DECL`), and a block that declares a variable twice (`ERR_SQLSCRIPT_DUPLICATE_VARIABLE_NAME`).
- **Trigger:** a second declaration of a name in the same scope, by a declaration of the same group: two `DECLARE` variables of one block (also two names of one `DECLARE x, x INT`), two declarations between `AS` and `BEGIN`, two parameters of a routine or `DO` block, or two names of a scalar function's `RETURNS` list.
- **Severity:** `error`, on the later declaration's name, once per later declaration.
- **Message:** `Duplicate declaration of 'x': this block already declares it.` (a `DECLARE` variable), `Duplicate declaration of 'x': the declaration section already declares it.` (between `AS` and `BEGIN`), `Duplicate parameter 'a': the parameter list already has it.`, `Duplicate return value 'r': the RETURNS list already has it.`
- **Not reported:**
  - a declaration in a nested block, `IF` branch or loop body that hides an outer one, and a `DECLARE` in a `FOR` body with the loop variable's name;
  - the same name in two branches of one `IF`;
  - a name declared once by each of two groups: a `DECLARE` of the outermost block with a parameter's name or with the name of a declaration between `AS` and `BEGIN`, or a `RETURNS` name that is also a parameter's. The resolver puts them in one scope (`sql-intellisense.md` §8.2), and the reference does not say whether SAP HANA rejects them;
  - cursors and conditions: a `DECLARE CURSOR` or `DECLARE ... CONDITION` with a name the block already has;
  - an implicit table variable assigned again (`lt = SELECT ...;` twice).

```sql
CREATE PROCEDURE p_dup (IN iv_id INT, IN iv_id INT)  -- HANA-LINT-404 on the second iv_id
AS BEGIN
  DECLARE lv_total INT;
  DECLARE lv_total DECIMAL(15, 2);           -- HANA-LINT-404
  BEGIN
    DECLARE lv_total INT;                    -- no finding: hides the outer variable
  END;
END;
```

### `HANA-LINT-405` — Assignment to an Undeclared Variable

- **Facts:** a scalar, array or row variable needs a `DECLARE` (or a parameter, a declaration between `AS` and `BEGIN`, a `FOR` loop variable) before a routine assigns it; SAP HANA rejects an identifier that is not declared (`ERR_SQLSCRIPT_ID_NOT_DECLARED`). A table variable needs no declaration: its first assignment from a table declares it.
- **Trigger:** `<name> = <value>;` or `<name> := <value>;`, also to an array element (`<name>[<i>] = ...`), where no symbol of that name is visible (`sql-intellisense.md` §8.2: parameters, declarations of the enclosing blocks, loop variables, implicit table variables declared before), and the value cannot be a table: anything but
  - a query, a table expression (`CE_*`, `APPLY_FILTER`, `UNNEST`, `MAP_MERGE`) or a table function of the catalog (`builtin-functions.json` kind `table-function` or a `TABLE` return type, generated as `TABLE_FUNCTIONS`);
  - a single name, with or without `:` (`lt2 = :lt1;`, which may copy a table variable);
  - a call of a user-defined function, of a library member (`lib:f(...)`, `SQLSCRIPT_STRING:SPLIT_TO_TABLE(...)`) or of a qualified name (`s.f(...)`), whose result may be a table.

  A literal, an expression with an operator, `CASE`, `CAST`, an array element, and a call of a built-in function that is no table function give a scalar, array or row value.
- **Severity:** `error`, on the target name.
- **Message:** `'zz' is not declared: declare it with DECLARE before assigning a value to it.`
- **Not reported:**
  - a table variable declared by its assignment (above), and a name that a `CALL` output binds first (`CALL p(lt_out)`);
  - a row field target (`lr.c = 1;`): a trigger's transition row is no symbol of the resolver;
  - assignments in a member routine of a `LIBRARY` body, whose library variables are no symbols of the resolver (`sql-intellisense.md` §8.1);
  - a target in an `INTO` list, and a multiple assignment `(a, b) = f(...)`.

```sql
CREATE PROCEDURE p_undeclared (OUT ev_total INT)
AS BEGIN
  DECLARE lv_n INT;
  lt_rows = SELECT amount FROM orders;       -- no finding: declares a table variable
  lv_count = RECORD_COUNT(:lt_rows);         -- HANA-LINT-405
  BEGIN
    DECLARE lv_inner INT = 1;
  END;
  lv_inner = 2;                              -- HANA-LINT-405: declared in a block that has ended
  FOR i IN 1 .. 3 DO
    lv_n = :i;                               -- no finding: declared, and i is the loop variable
  END FOR;
  ev_total = :lv_n;
END;
```

### `HANA-LINT-406` — Undeclared Condition

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "DECLARE CONDITION", "SIGNAL and RESIGNAL" § Syntax, "DECLARE EXIT HANDLER" § Syntax, "DECLARE CONTINUE HANDLER" § Syntax; SAP HANA Cloud, SAP HANA SQLScript Reference, the same topics

- **Facts:** `DECLARE <name> CONDITION [FOR SQL_ERROR_CODE <n>]` declares a condition. A handler's condition list (`DECLARE EXIT | CONTINUE HANDLER FOR <value> [, <value>]...`) takes `SQLEXCEPTION`, `SQL_ERROR_CODE <n>` or a condition name; `SIGNAL` takes a user-defined condition or `SQL_ERROR_CODE <n>`, and `RESIGNAL` the same or nothing. A condition name must be declared before it is used, like any other identifier (`ERR_SQLSCRIPT_ID_NOT_DECLARED`); a condition is visible in its block and the blocks nested in it.
- **Trigger:** the condition name of `SIGNAL <name>`, `RESIGNAL <name>`, or a handler's condition list, where no symbol of that name is visible at the name (`sql-intellisense.md` §8.2: declarations of the enclosing blocks and of the declaration section, made before the name).
- **Severity:** `error`, on the name, once per name.
- **Message:** `Condition 'no_dat' is not declared: declare it with DECLARE no_dat CONDITION before signaling or handling it.`
- **QuickFix:** `Replace 'no_dat' with 'no_data'` (preferred), when one condition visible at the name is a likely typo of it: a name of four or more characters with the same first letter, at most one edit away (names of up to five characters) or two (longer names), and no other visible condition as close. The replacement is the condition's name as its declaration spells it.
- **Not reported:**
  - `SQLEXCEPTION`, `SQLWARNING`, `SQL_ERROR_CODE <n>`, and `RESIGNAL` without a name;
  - a word after `SIGNAL` or `RESIGNAL` that neither ends the statement nor comes before `SET`, and names no condition: it starts the next statement after a missing `;` (`RESIGNAL` / `CALL p();`, `HANA-SYN-025`);
  - a name that a variable, parameter or cursor in scope has: the resolver finds that symbol, and the reference does not say how SAP HANA reads it there;
  - a statement outside a routine body, where no scope is known;
  - a routine with `##IF` / `##ifdef` conditional compilation: the resolver reads the sections one after the other, so a section that closes a block of its own shifts the scopes it sees;
  - a member routine of a `LIBRARY` body, whose library variables are no symbols of the resolver (`sql-intellisense.md` §8.1).

```sql
CREATE PROCEDURE p_signal (IN iv_qty INT)
AS BEGIN
  DECLARE no_data CONDITION FOR SQL_ERROR_CODE 10001;
  DECLARE EXIT HANDLER FOR no_data, SQLEXCEPTION RESIGNAL;  -- no finding
  DECLARE EXIT HANDLER FOR bad_qty RESIGNAL;                -- HANA-LINT-406
  BEGIN
    DECLARE too_large CONDITION;
    IF :iv_qty > 100 THEN
      SIGNAL too_large;                                     -- no finding
    END IF;
  END;
  IF :iv_qty IS NULL THEN
    SIGNAL no_dat;                                          -- HANA-LINT-406, QuickFix: Replace 'no_dat' with 'no_data'
  END IF;
  SIGNAL too_large;                                         -- HANA-LINT-406: declared in a block that has ended
END;
```

## 6. Type Model

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Data Types", "Numeric Data Types", "Character String Data Types", "Binary Data Types", "Datetime Data Types", "Boolean Data Type", "Large Object (LOB) Data Types", "Multi-valued Data Types", "Spatial Data Types"; SAP HANA Cloud, SAP HANA Database SQL Reference Guide, the same topics, "Vector Data Types", "JSON as a SQL Data Type"; SAP HANA SQLScript Reference for SAP HANA Platform, "Scalar Data Types", "Row-Type Variable", "Table Variable Type Definition", "Declare a Variable of Type ARRAY"; SAP HANA Cloud, SAP HANA SQLScript Reference, "Auto Type Derivation"

### 6.1 Kinds

Every value has one type of the kinds below (`SqlType` in `src/analyzer/sqlscript-types.ts`).

| Kind | Holds | Example declaration |
| :--- | :--- | :--- |
| `scalar` | a family; the catalog type name, when known; length (character and binary strings), precision and scale (fixed-point `DECIMAL` only), dimension (vectors); the literal, for a literal value (§6.3) | `INTEGER`, `NVARCHAR(20)`, `DECIMAL(15, 2)` |
| `table` | the columns of an inline definition, when known | `TABLE (id INT, amount DECIMAL(15, 2))` |
| `row` | the columns of an inline definition, when known | `ROW (id INT, name NVARCHAR(40))` |
| `array` | the element type | `NVARCHAR(10) ARRAY` |
| `cursor` | nothing | `DECLARE CURSOR c FOR ...` |
| `null` | nothing: `NULL`, a value of every type | `NULL` |
| `unknown` | the type name, for a name that is no built-in type (a table type, or one of another file) | `my_order_type`, `app.order_type` |

**Families** of `scalar`, with their types (`types` of the catalog, §7):

<!-- wording: facts -->
| Family | Types | Platforms |
| :--- | :--- | :--- |
| `numeric` | `TINYINT`, `SMALLINT`, `INTEGER`, `BIGINT`, `DECIMAL`, `SMALLDECIMAL`, `REAL`, `DOUBLE` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `character` | `NVARCHAR`, `CHAR`, `NCHAR` (legacy) | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `character` | `VARCHAR`, `ALPHANUM`, `SHORTTEXT` | `[XSC]` `[XSA]` `[HDI]`; in SAP HANA Cloud `VARCHAR` is a synonym of `NVARCHAR` |
| `binary` | `VARBINARY`; `BINARY` | all; `BINARY` `[CLOUD]` |
| `datetime` | `DATE`, `TIME`, `SECONDDATE`, `TIMESTAMP` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `boolean` | `BOOLEAN` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `lob` | `BLOB`, `NCLOB`; `CLOB`, `TEXT`, `BINTEXT` | all; `CLOB`, `TEXT`, `BINTEXT` `[XSC]` `[XSA]` `[HDI]` (in SAP HANA Cloud `CLOB` is a synonym of `NCLOB`) |
| `spatial` | `ST_GEOMETRY`, `ST_POINT` and the other `ST_` types of "Spatial Data Types" | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `vector` | `REAL_VECTOR`, `HALF_VECTOR` | `[CLOUD]` |
| `json` | `JSON` | `[CLOUD]` |

**Synonyms** read on every platform: `INT` is `INTEGER`, `DEC` is `DECIMAL`, `DAYDATE` is `DATE`, `LONGDATE` is `TIMESTAMP`, `FLOAT(<n>)` is `REAL` for `<n>` from 1 to 24 and `DOUBLE` for 25 to 53, and `FLOAT` without `<n>` is `DOUBLE`. The SAP HANA Cloud synonyms (`VARCHAR`, `CLOB`) are applied only where a platform is known: in conversion lookups (§7.3) and precedence (§7.4). A type keeps the name it was declared with otherwise, so a rule can still name it in a message.

`DECIMAL(<p>, <s>)` is a fixed-point number: `precision` is set, and `scale` is `<s>`, or 0 when only `<p>` is given. `DECIMAL` without arguments is a floating-point decimal: no precision is set. The two have different rows in the conversion tables (§7.2).

### 6.2 Declared Types

The typer reads the type text of a declaration (`SqlScriptSymbolDetail.type`, `sql-intellisense.md` §8.8) as follows; anything else, or text left over after the type, is `unknown`.

| Declaration text | Type |
| :--- | :--- |
| `<type> [( <n> [, <m>] )]`, a built-in type or synonym of §6.1 | `scalar`; for a spatial type the argument (an SRID) is ignored |
| `<type> [( <n> [, <m>] )] ARRAY` | `array` of that `scalar` |
| `TABLE ( <column> <type> {, ...} ) [SEARCH KEY ( ... )]` | `table` with the columns |
| `ROW ( <column> <type> {, ...} )` | `row` with the columns |
| `TABLE LIKE ...`, `ROW LIKE ...` | `table` / `row`, columns not known |
| `LIKE ...` (the type of a column) | `unknown` |
| `<name>`, `<schema>.<name>` that is no built-in type | `unknown` with the type name: a table type, read by no rule until a rule resolves `CREATE TYPE` |
| `AUTO` | the type of the default value (§8), without its literal |
| a trailing `NOT NULL` | ignored |

A symbol's type by its kind (`sql-intellisense.md` §8.1): a parameter, header declaration, `DECLARE` variable and cursor parameter take their declared type; a cursor is `cursor`; an implicit table variable is `table` without columns; a condition and a `FOR` loop variable are `unknown` (the guides give the loop variable no type).

### 6.3 Literals

A literal is a `scalar` whose `literal` records its form and value, so that a rule can check the value against a target type (range, length, a valid date).

<!-- wording: facts -->
| Written | Form | Type |
| :--- | :--- | :--- |
| `42`, `-42` | `integer` | `numeric`, no name |
| `4.2`, `.5` | `decimal` | `numeric`, no name |
| `4.2E1`, `1E-3` | `float` | `numeric`, no name |
| `0x2A` | `hex` | `numeric`, no name |
| `'abc'` | `string` | `VARCHAR(<characters>)` |
| `N'abc'` | `unicode` | `NVARCHAR(<characters>)` |
| `X'00FF'` | `binary` | `VARBINARY(<bytes>)` |
| `DATE'2024-01-31'`, `TIME'10:30:00'`, `TIMESTAMP'2024-01-31 10:30:00'` | `date`, `time`, `timestamp` | `DATE`, `TIME`, `TIMESTAMP` |
| `TRUE`, `FALSE`, `UNKNOWN` | `boolean` | `BOOLEAN` |
| `NULL` | — | `null` |

- The guides give no type to a number constant (the "Data Types" example only names its columns `integer`, `decimal1`, `decimal2`, `hexadecimal`), so a number literal has the family only.
- The value of a string is its characters with `''` read as one quote; its length counts characters. A binary string's value is its hexadecimal digits; its length is the number of bytes, rounded up.
- A sign before a number literal is part of its value (`-42`); parentheses keep the literal. Any operation, a variable and a function result drop it.

## 7. Conversion Catalog

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Data Type Conversion", "Binary Data Types", "Large Object (LOB) Data Types", "Numeric Data Types", "Character String Data Types", "Datetime Data Types"; SAP HANA Cloud, SAP HANA Database SQL Reference Guide, the same topics, "Vector Data Types"; SAP HANA SQLScript Reference for SAP HANA Platform, "Scalar Data Types", "Declare a Variable of Type ARRAY"

`docs/specs/catalogs/type-conversions.json` (schema: `SPEC_RULES.md` §C.5) holds the facts the type checks compare: types and families, synonyms, value limits, array limits, data type precedence and conversions. Facts of the SAP HANA Platform guides carry `[XSC]` `[XSA]` `[HDI]`, those of the SAP HANA Cloud guides `[CLOUD]`. `npm run build:reference-catalogs` validates it and generates `src/analyzer/type-catalog.ts`.

### 7.1 Value Limits

| Type | Limits in the catalog | Platform difference |
| :--- | :--- | :--- |
| `TINYINT` … `BIGINT`, `DOUBLE` | smallest and largest value (`min`, `max`) | — |
| `DECIMAL(<p>, <s>)` | `<p>` from 1 to 38, `<s>` from 0 to `<p>`, `<s>` 0 when not given; floating `DECIMAL`: precision 1 to 34, scale -6111 to 6176 | — |
| `SMALLDECIMAL` | floating: precision 1 to 16, scale -369 to 368 | — |
| `VARCHAR`, `NVARCHAR` | length 1 to 5000; 1 when not given in DDL, 5000 when not given in DML; a SQLScript variable up to 8388607 | — |
| `ALPHANUM` | length 1 to 127 | `[XSC]` `[XSA]` `[HDI]` only |
| `VARBINARY` | length 1 to 5000, 1 when not given | — |
| `BINARY` | length 1 to 2000, 1 when not given | `[CLOUD]` only |
| `DATE`, `TIMESTAMP` | first and last value (`range`) | — |
| `SECONDDATE` | first and last value | last value `9999-12-31 24:00:00` in the Platform guide, `9999-12-31 23:59:59` in the Cloud guide (`cloud`) |
| `REAL_VECTOR`, `HALF_VECTOR` | dimension 1 to 65000 | `[CLOUD]` only |
| array | cardinality 1 to 2147483646; element types: the numeric, character (`VARCHAR`, `NVARCHAR`), datetime, `VARBINARY` and LOB types (`CLOB`, `NCLOB`, `BLOB`) | — |

`TIME` has no range in the catalog: the TIME topic allows hour 24, the table of TIME formats in the same topic hours 0 to 23. `REAL` has no limits in the guides.

`BOOLEAN` is in no conversion table. "TO_BOOLEAN Function (Data Type Conversion)" converts `0`, `1`, `'0'`, `'1'`, `'true'`, `'false'` and `'unknown'` (any case) and rejects every other value; whether SAP HANA converts a number or string to `BOOLEAN` implicitly is not stated, so the catalog holds no `BOOLEAN` pair.

### 7.2 Conversion Tables

The "Data Type Conversion" topic prints one table per group of types (numeric, datetime, character string; vector in SAP HANA Cloud). The catalog keeps every table cell as printed (`conversionTables`), one table per guide:

| Cell | Meaning | Mode |
| :--- | :--- | :--- |
| `OK` | converts, no check | `ok` |
| `CHK` | converts when the value is valid for the target | `check` |
| `-` on the diagonal (source = target) | one type, no conversion | — (`same`, §7.3) |
| `-` elsewhere | does not convert | `none` |
| the target's own name (`SECONDDATE` → `TIME` reads `TIME`) | converts and drops the parts the target has not ("Data Type Conversion" § Example: a larger datetime type is truncated) | `truncate` |

`DECIMAL(p,s)` names the fixed-point decimal in the tables; `DECIMAL` the floating one; `ARRAY` any array (vector tables). The tables apply to implicit and explicit conversion alike.

**Orientation.** Rows are the source type and columns the target. The Cloud guide labels its tables `Source (Rows) / Target (Columns)`; the Platform guide labels the same tables `Target/Source`, but its cells only make sense with rows as sources (`SMALLINT` → `TINYINT` is `CHK`, `TINYINT` → `SMALLINT` is `OK`), and its cells equal the Cloud guide's. The catalog reads both with rows as sources. The Cloud guide spells one row `HALF_VRCTOR`; the catalog writes `HALF_VECTOR`.

**Entries beyond the tables** (`conversions`), applied after the tables and replacing a cell of the same pair:

| From | To | Mode | Platforms | Source |
| :--- | :--- | :--- | :--- | :--- |
| `TIME` | `TIMESTAMP` | `explicit` (`CAST`, `TO_TIMESTAMP`) | all | "Data Type Conversion" § Implicit type conversion |
| a LOB type | another LOB type | `none` | all | "Data Type Conversion" (note at the start) |
| `BLOB`, `CLOB`, `NCLOB` | `VARBINARY`, `VARCHAR`, `NVARCHAR` (in that order) | `check` | `CLOB` → `VARCHAR` `[XSC]` `[XSA]` `[HDI]`, the others all | "Large Object (LOB) Data Types" |
| `TEXT`, `BINTEXT` | `VARCHAR`, `NVARCHAR` | `explicit` | `[XSC]` `[XSA]` `[HDI]` | "Large Object (LOB) Data Types" |
| `VARBINARY` | `VARCHAR`, `NVARCHAR` | `check` (up to 8192 bytes) | all | "Binary Data Types" |
| a spatial type | `VARCHAR`, `NVARCHAR`, `CHAR`, `NCHAR`, `CLOB`, `NCLOB`, `VARBINARY` | `explicit` | `[XSC]` `[XSA]` `[HDI]` | "Data Type Conversion" § Spatial Data Type Conversion |
| `JSON` | `NVARCHAR`, `BIGINT`, `DECIMAL`, `BOOLEAN` | `check` | `[CLOUD]` | "Data Type Conversion" § Explicit type conversion |

**Conflicts**, recorded here and resolved in favour of no finding (§1 rule 2):

- `VARBINARY` → `VARCHAR` / `NVARCHAR`: `-` in the character string table, convertible up to 8192 bytes in "Binary Data Types" (both guides); "TO_NVARCHAR Function (Data Type Conversion)" lists `VARBINARY` among its input types. The catalog says `check`. Read with rows as targets (the Platform label), the table's `VARBINARY` row and column would agree with "Binary Data Types", and `NVARCHAR` → `VARBINARY` would be `-`; the Cloud table, labelled rows = sources, prints the same cells. The catalog keeps `NVARCHAR` → `VARBINARY` `ok` as printed: no rule reports an `ok` pair.
- `JSON` [CLOUD]: the topic allows conversions from `JSON` to four types only and says nothing converts to `JSON` but `PARSE_JSON`, and then that only implicit conversion to `JSON` is supported. The catalog holds the four conversions from `JSON` and nothing to `JSON`; every other pair with `JSON` is unknown.
- Spatial types: implicit conversion is not supported, and the listed conversion functions are the only way to a string or binary type. The catalog holds those as `explicit`; a pair between two spatial types, and a conversion to a spatial type, are unknown. The Cloud guide has no such section, so the entries are Platform only.
- **Searched without a hit** (`EXTERNAL_SOURCES.md` §2 S12): the SAP Help Portal and the SQL Reference PDFs of SAP HANA 2.0 SPS 03 and SPS 05 print the same tables and labels; web searches found no other SAP source for these three conflicts, the type of a number literal (§6.3), arithmetic result types beyond `DECIMAL(p, s)` (§8.3) or the type of a `CASE` with differing results (§8.5). Each stays as recorded until a live SAP HANA database confirms it.

### 7.3 Conversion Lookup

`conversionMode(from, to, platform)` in `sqlscript-types.ts` answers one of `same`, `ok`, `check`, `truncate`, `explicit`, `none`, or `undefined`:

1. `NULL` converts to every known type: `ok`.
2. Each type becomes its catalog key on the platform: the name through the platform's synonyms (`VARCHAR` is `NVARCHAR` on `[CLOUD]`), `DECIMAL(p,s)` for a fixed-point decimal, `ARRAY` for an array. A type with no name (family only, `table`, `row`, `cursor`, `unknown`) has no key: `undefined`.
3. Two equal keys are `same` (`VARCHAR(3)` and `VARCHAR(10)` too: a length is checked by the rule, not here), except two fixed-point decimals, which the table gives as `check`.
4. Otherwise the mode of the pair on the platform, or `undefined` when no table or entry has the pair.

A rule reports a conversion only for `none` (or `explicit`, where only an implicit conversion can happen), on every platform of the target platform set (`sql-intellisense.md` §11). `undefined` is silent.

### 7.4 Data Type Precedence

In an operation on two types, the type of lower precedence converts to the one of higher precedence (`precedence` of the catalog, highest first):

<!-- wording: facts -->
```text
[XSC] [XSA] [HDI]: TIMESTAMP, SECONDDATE, DATE, TIME, DOUBLE, REAL, DECIMAL, SMALLDECIMAL, DECIMAL(p,s), BIGINT, INTEGER,
                   SMALLINT, TINYINT, NCLOB, NVARCHAR, CLOB, VARCHAR, BLOB, VARBINARY
[CLOUD]:           TIMESTAMP, SECONDDATE, DATE, TIME, DOUBLE, REAL, DECIMAL, DECIMAL(p,s), SMALLDECIMAL, BIGINT, INTEGER,
                   SMALLINT, TINYINT, NCLOB, NVARCHAR, BLOB, VARBINARY
```

The two lists differ in the order of `SMALLDECIMAL` and `DECIMAL(p,s)`. The typer (§8.3) uses the precedence only when every platform of the target platform set gives the same winner.

## 8. Expression Typing

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Operators", "Expressions", "CAST Function (Data Type Conversion)", "Data Type Conversion" § Data Type Precedence; SAP HANA SQLScript Reference for SAP HANA Platform, "Concatenate Two Arrays", "Row-Type Variable", "Index-Based Cell Access to Table Variables"; SAP HANA Cloud, the same topics

`typeOfExpression(tokens, start, end, scope)` types the tokens of one expression; `createSqlScriptTyper(table, platforms)` binds it to the symbol resolver of a file (`typeOfSymbol`, `typeOfRange`). The typer never reports anything: whatever it cannot know is `unknown`, and an `unknown` operand makes the result `unknown` unless a row below says otherwise.

### 8.1 Structure

Operators bind as in "Operators" § Operator Precedence: unary `+` / `-`, then `*` `/`, then `+` `-`, then `||`, then comparison and the predicates, then `NOT`, `AND`, `OR`. Operators of one level group from the left. The typer splits the expression at the top-level operator of lowest precedence (outside parentheses, brackets and `CASE ... END`).

### 8.2 Operands

| Operand | Type |
| :--- | :--- |
| A literal | §6.3 |
| `:<name>`, or a bare name that the resolver links to a symbol (an occurrence of kind `definite`, `sql-intellisense.md` §8.3) | the symbol's type (§6.2) without a literal |
| A bare name that is no symbol (a column) | `unknown` |
| `:<array>[<i>]` | the element type of an `array`; otherwise `unknown` |
| `:<row>.<field>` | the field's type of a `row` with known columns |
| `:<table>.<column>[<i>]` | the column's type of a `table` with known columns; without the index, `unknown` |
| `( <expression> )` | the inner type, literal kept |
| `( <subquery> )` | `unknown` (column types are not known offline) |
| A system variable (`::ROWCOUNT`), a parameter marker `?` | `unknown`: the guides give no type |
| A comparison, a predicate (`IS NULL`, `BETWEEN`, `IN`, `LIKE`, `EXISTS`, `MEMBER OF`, ...), `NOT`, `AND`, `OR` | `unknown`: predicates are no `BOOLEAN` values ("Boolean Data Type") |

### 8.3 Operators

| Expression | Type |
| :--- | :--- |
| `+ <e>`, `- <e>` | the type of `<e>` when it is numeric (a literal takes the sign), else `unknown` |
| `<e1> <op> <e2>`, `<op>` one of `+ - * /`, both fixed-point decimals `DECIMAL(p1, s1)`, `DECIMAL(p2, s2)` | `DECIMAL(p, s)` by "Operators" § Arithmetic Operators: `+` / `-`: `s = max(s1, s2)`, `p = s + max(p1 - s1, p2 - s2) + 1`; `*`: `p = p1 + p2`, `s = s1 + s2`; `/`: `s = max(6, s1 + p2 + 1)`, `p = p1 - s1 + s2 + s`. A precision above 38 gives the floating `DECIMAL` |
| the same, both numeric with a name | the type of higher precedence (§7.4), when every target platform agrees and the winner is no fixed-point decimal (its precision would not be known); else `numeric` without a name |
| the same, both numeric, one without a name (a number literal) | `numeric` without a name |
| the same, any other operands; `%` | `unknown` (datetime arithmetic and implicit conversions of strings are left to the rules) |
| `<e1> \|\| <e2>`, both character strings | `NVARCHAR` when either is `NVARCHAR`, `VARCHAR` when both are; else `character` without a name. No length: the guides give none |
| `<a1> \|\| <a2>`, both arrays | `array` of the common element type (§8.5) |
| `<e1> \|\| <e2>`, any other operands | `unknown` |

### 8.4 Calls

| Expression | Type |
| :--- | :--- |
| `CAST( <e> AS <type> )` | the declared type `<type>` (§6.2) |
| `ARRAY( <e> {, <e>} )` | `array` of the common type of the elements (§8.5); `ARRAY( <subquery> )` an array of `unknown` |
| `NEW <spatial type>( ... )` | that spatial type |
| `CASE ... END` | §8.5 |
| `<function>( <args> ) [OVER ( ... )]`, a function of library `SYS` in `builtin-functions.json` | the catalog's `returnType` when it reads as a type of §6.2 (`INTEGER`, `NVARCHAR(5000) ARRAY`, `ST_Geometry`, `TABLE (RESULT NVARCHAR(5000))`); `TABLE`: a `table` without columns |
| the same, with `returnType` `type of <x>` | the type of the argument in the place of `<x>`, when every signature that names `<x>` puts it at the same position with no alternative (`\|`, `{`) before it; without a literal |
| the same, with `returnType` `element type of <x>` | the element type of that argument, when it is an `array` |
| `CURRENT_DATE`, `CURRENT_TIMESTAMP` and the other functions called without parentheses | their `returnType` |
| any other `returnType` (`numeric (by input type)`, `type of the arguments`, `VOID`, a name that is no SQL type), a user-defined function, a library member (`lib:f(...)`), a qualified call (`s.f(...)`) | `unknown` |

Aggregate result types ("Expressions" § Aggregate Expressions) are not modelled yet: their catalog return types are texts (`numeric (by input type)`), so `SUM(...)` and the like are `unknown`.

### 8.5 Common Type

`CASE` takes the common type of its `THEN` and `ELSE` results, the array constructor that of its elements. `NULL` results are left out (a `CASE` without `ELSE` may be `NULL`, which every type holds), and literals are dropped. The common type of the rest is:

1. their type, when all are one type with the same arguments;
2. else the type name without arguments, when all have one name;
3. else the family, when all are scalars of one family;
4. else `unknown`. Only `NULL` results give `null`.

The guides give no rule for the type of a `CASE` whose results differ, so the typer goes no further than the family they share.

### 8.6 Examples

```sql
DO BEGIN
  DECLARE lv_qty INT = 5;                        -- INTEGER, default 5 (integer literal)
  DECLARE lv_rate DECIMAL(5, 2) = 0.19;
  DECLARE lv_price DECIMAL(10, 2) = 25;
  DECLARE la_codes NVARCHAR(3) ARRAY;
  DECLARE lv_auto AUTO = :lv_rate * :lv_price;   -- DECIMAL(15, 4)
  DECLARE lv_total DOUBLE = :lv_qty * TO_DOUBLE(:lv_price);  -- DOUBLE: DOUBLE has higher precedence than INTEGER
  DECLARE lv_text NVARCHAR(50) = 'Qty ' || :la_codes[1];     -- NVARCHAR
  DECLARE lv_flag VARCHAR(1) = CASE WHEN :lv_qty > 3 THEN 'Y' ELSE 'N' END;  -- VARCHAR(1)
  DECLARE lv_day DATE = ADD_DAYS(CURRENT_DATE, :lv_qty);    -- DATE: type of <date>
  DECLARE lv_sum BIGINT = :lv_qty + 1;           -- numeric: the literal has no type name
END;
```
