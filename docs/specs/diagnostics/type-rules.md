# SQLScript Type and Kind Rules (`type-rules.md`)

> **Status:** Authoritative Specification (Phase 3)
> **Rule Namespace:** `HANA-LINT-401` – `HANA-LINT-499`
> **Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
>
> **Sources:**
> - SAP HANA SQLScript Reference for SAP HANA Platform (2.0 SPS 08), "Scalar Variables", "Table Variable Type Definition", "Sorted Table Variables", "Index-Based Cell Access to Table Variables", "SQLScript Pragmas", "Procedure Parameters"
> - SAP HANA Cloud, SAP HANA SQLScript Reference (QRC 3/2026), the same topics
> - SAP HANA Performance Guide for Developers (2.0 SPS 08), "Searching for Key-Value Pairs in Table Variables"
>
> **Code:** `src/analyzer/sqlscript-writes.ts` (`HANA-LINT-401` – `403`), on the symbol resolver `src/analyzer/sqlscript-symbols.ts` (`sql-intellisense.md` §8).

The rules of this file check that a SQLScript value or variable is used as its declaration allows.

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
