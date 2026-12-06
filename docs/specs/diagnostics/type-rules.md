# SQLScript Type and Kind Rules (`type-rules.md`)

> **Status:** Authoritative Specification (Phase 3)
> **Rule Namespace:** `HANA-LINT-401` – `HANA-LINT-499`
> **Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
>
> **Sources:**
> - SAP HANA SQLScript Reference for SAP HANA Platform (2.0 SPS 08), "Scalar Variables", "Table Variable Type Definition", "Sorted Table Variables", "Index-Based Cell Access to Table Variables", "SQLScript Pragmas", "Procedure Parameters", "Variable Scope Nesting", "DECLARE EXIT HANDLER", "DECLARE CONTINUE HANDLER", "DECLARE CONDITION", "SIGNAL and RESIGNAL", "Supported Error Codes"
> - SAP HANA Cloud, SAP HANA SQLScript Reference (QRC 3/2026), the same topics
> - SAP HANA Performance Guide for Developers (2.0 SPS 08), "Searching for Key-Value Pairs in Table Variables"
>
> **Code:** `src/analyzer/sqlscript-writes.ts` (`HANA-LINT-401` – `406`), on the symbol resolver `src/analyzer/sqlscript-symbols.ts` (`sql-intellisense.md` §8).

The rules of this file check that a SQLScript value or variable is used as its declaration allows, that every variable a routine assigns is declared once, and that every condition it signals or handles is declared.

## 1. Principles

1. **Unknown is silent.** A rule reports only when everything it compares is known in the file: a declaration, a parameter mode, the signature of a routine of the same file. Column types, routines of other files and dynamic SQL are unknown offline.
2. **Errors are certain.** A finding is an `error` only when SAP HANA rejects the code. Code that SAP HANA accepts but that looks unintended is at most a `Hint`, and off by default (rule-suppression.md §2).
3. **Category and switch.** Every rule is category `lint` and runs with `hanasql.analyze.syntax`: the errors are ones SAP HANA reports when it creates the routine. `hanasql.analyze.rules` re-grades or turns off a single rule, and turns on a rule that is off by default; `hanasql-analyze-disable[-next-line|-file] HANA-LINT-40x` comments suppress it locally (rule-suppression.md).
4. **Targets.** SQL and SQLScript files: `.sql`, `.hdbprocedure`, `.hdbfunction`, `.hdbtablefunction`, `.hdbscalarfunction`, `.hdblibrary` (member routines), `.hdbtrigger`. Every routine the resolver reads: `CREATE PROCEDURE | FUNCTION | TRIGGER`, headerless HDI routines, library members and `DO` blocks (`sql-intellisense.md` §8.1).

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
