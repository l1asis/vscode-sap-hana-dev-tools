# SQLScript Naming Convention Rules (`naming-conventions.md`)

> **Status:** Authoritative Specification (Phase 3)
> **Rule Namespace:** `HANA-STYLE-101` – `HANA-STYLE-103`
> **Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
> **Code:** `src/analyzer/naming-conventions.ts` (rules, QuickFixes), `src/analyzer/sqlscript-symbols.ts` (symbols), `renameSqlScriptSymbol` in `src/analyzer/sqlscript-rename.ts` (rename edits), `rootObjectName` in `src/analyzer/object-name.ts` (table type names)

## 1. Rules

| Rule ID | Severity | Checks | QuickFix |
| :--- | :--- | :--- | :--- |
| `HANA-STYLE-101` | `Hint` | Prefix of routine parameters and of the `RETURNS` value of a scalar function | none, except for the parameters of an anonymous block (§5) |
| `HANA-STYLE-102` | `Hint` | Prefix of local variables, constants and cursors | rename (§5) |
| `HANA-STYLE-103` | `Hint` | Prefix of table type names (`.hdbtabletype`, `CREATE TYPE ... AS TABLE`) | none |

All rules are category `style`, are off by default (§3), and honour `hanasql-analyze-disable[-file] HANA-STYLE-10x` (or `style`) comments and `hanasql.analyze.rules` (`rule-suppression.md`). A name is reported only when its kind has a prefix (§3), so a convention never reports a kind it says nothing about.

---

## 2. Research: conventions in use

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "CREATE PROCEDURE" § Syntax (2.0 SPS 08)
> Source: SAP HANA Cloud, SAP HANA SQLScript Reference, "CREATE PROCEDURE" § Syntax (QRC 3/2026)

The SAP HANA guides prescribe no convention for SQLScript names. A parameter or variable name is an `<identifier>`, with no rule about its form. Searched: `naming convention` in every guide (134 topics) and `naming convention` or `prefix` in both SQLScript References (13 topics). Every hit was read:

- _mention_, other names: the `naming convention` topics cover backup, trace, log and plan file names, identity providers, delivery units and repository packages, CDS documents and CDS types, HDI objects, name spaces and files ("Naming Conventions in SAP HDI"), cloud storage paths ("Object Naming Convention"), hierarchy source columns, snapshot objects of calculation views, the case of calculation view output parameters, technical users, data lake containers and renames during a migration to SAP HANA Cloud. None is about parameters or variables.
- _mention_: the SQLScript References use "prefix" for the `:` of a variable reference, the `VARIABLE CACHE` clause, `WITH SQL STATISTICS INTO` and library name patterns of end-user tests.

What the guides' examples, SAP's sample applications and the ABAP guidelines use instead, counted per declared name. Each declared name counts once; a repeated example counts once.

| Source | Tier | IN param | OUT param | Local scalar | Local table | Cursor | Table type |
| :--- | :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| SAP HANA guides, `sql` examples (173 routines) | 2 | none 81%, `it_` 6%, `i_` 4%, `im_` 3% | none 76%, `ot_` 9%, `out_` 6% | none 88%, `v_` 5% | `lt_` 43% of table assignments, none 47% | `c_` 36%, none 64% | none 34%, library prefixes (`bfl_`, `pal_`) 53%, `tt_` 9% |
| SHINE for XS Advanced and two openSAP course repositories (116 routines, §2.1 E1–E3) | 3 | `im_` 80%, none 11%, `ip_` 6% | `ex_` 88% scalar, 94% with a named table type, 43% with `TABLE (...)` (none 57%) | `lv_` 67%, none 27% | `lt_` 70%, none 30% | `c_` 2 of 4 | `tt_` 92% |
| `SAP-samples/hana-ml-samples`, `SAP/generative-ai-toolkit-for-sap-hana-cloud` (generated procedures, §2.1 E4, E6) | 3 | `in_` | `out_` | none | `lt_`, `in_`, `out_` | — | — |
| `SAP-samples/hana-cloud-learning` (§2.1 E5) | 3 | `ip_` 6 of 9 | — | `l_` | `lt_` 5 of 6 | — | — |
| ABAP Programming Guidelines, "Program-Internal Names" (§2.1 E8) | 2 (ABAP) | `i_` | `e_`; `c_` for changing, `r_` for returning | `l_` only to avoid hiding a global name | no type letters | — | — |
| Clean ABAP, "Avoid encodings, esp. Hungarian notation and prefixes" (§2.1 E7) | 3 (ABAP) | no prefixes | no prefixes | no prefixes | no prefixes | — | — |

Findings:

1. **One scheme is used consistently by SAP's sample applications:** `im_` for every IN parameter and `ex_` for every OUT parameter (scalar and table alike, the import / export terms of ABAP), `ex_` also for the `RETURNS` value of a scalar function (5 of 10), `lv_` for local scalars, `lt_` for local tables and `tt_` for table types (the `.hdbtabletype` files of E2 and E3). The one cursor of the applications is `c_products` (in two copies of the same procedure), and 17 of the guides' 47 example cursors start with `c_`. Developer guide examples use `im_` and `ex_` too. It is the `importExport` preset (§3.1).
2. **The `iv_` / `it_` / `ev_` / `et_` scheme** (direction letter + kind letter) is rare in tier 1–3 sources: 13 `it_`, 4 `iv_`, 2 `et_` and no `ev_` among the guides' 360 example parameters, and none in the sample applications. Another guide example names a table parameter `iv_tab`, against the kind letter. The scheme is not a preset; a team that uses it sets the prefixes per kind (§3.2).
3. **Direction-only prefixes** (`in_` / `out_`, `ip_`, `i_` / `e_`) and **no prefixes at all** are both in use. The ABAP guidelines advise against kind letters, and Clean ABAP against every prefix. A "no prefixes" check would have to tell a prefix from an ordinary first word (`is_active`, `max_hops`, `end_date` all occur), so it is not checked.
4. **Constants, row variables and `INOUT` parameters** have no prefix in any source (no constants or `INOUT` parameters in the sample applications, one row variable `ls_`), so the preset leaves them unchecked.

### 2.1 Sources

| ID | Source | Manifest |
| :--- | :--- | :--- |
| E1 | `SAP-samples/hana-shine-xsa` @ `0cfd539e629e`: 42 `.hdbprocedure`, 17 `.hdbfunction`, 1 `.hdblibrary` | `EXTERNAL_SOURCES.md` X37 |
| E2 | `SAP-samples/hana-xsa-opensap-hana7` @ `4f450b9dd77f`: 81 `.hdbprocedure`, 25 `.hdbfunction`, 2 `.hdblibrary`, 15 `.hdbtabletype` | X38 |
| E3 | `SAP-samples/hana-opensap-cloud-2020` @ `56cd47fd345a`: 17 `.hdbprocedure`, 4 `.hdbfunction`, 2 `.hdblibrary`, 11 `.hdbtabletype` | X39 |
| E4 | `SAP-samples/hana-ml-samples` @ `5995b80a7c19`: 20 `.hdbprocedure` files | X14 |
| E5 | `SAP-samples/hana-cloud-learning` @ `5777313d3045`: 36 `.hdbfunction`, 1 `.hdbtabletype` | X19 |
| E6 | <https://github.com/SAP/generative-ai-toolkit-for-sap-hana-cloud/tree/8127ed22ae329f97ae44acd36668f96bd6634baf>: 4 `.hdbprocedure` files | X40 |
| E7 | <https://github.com/SAP/styleguides/blob/42dee68d96f2724e6a7f9829a65ea1d080074f98/clean-abap/CleanABAP.md> § Avoid encodings, esp. Hungarian notation and prefixes, and `clean-abap/sub-sections/AvoidEncodings.md` | X41 |
| E8 | <https://help.sap.com/doc/abapdocu_751_index_htm/7.51/en-US/abenprog_intern_names_guidl.htm> (ABAP 7.51) § Prevent program-internal names from being confused or obscured | X42 |

`sap-tutorials/tutorials-ims` @ `1e8e49c1f560` (12 files, mostly unprefixed) and the searches of §2 are listed in `EXTERNAL_SOURCES.md` §2 S11.

---

## 3. Settings

| Setting | Type | Default | `AnalyzerOptions` |
| :--- | :--- | :--- | :--- |
| `hanasql.analyze.namingConventions` | `Enum`: `off` \| `importExport` \| `custom` | `off` | `namingConventions: NamingConventionMode` |
| `hanasql.analyze.namingPrefixes` | `Object`: name kind (§4) → prefix string | `{}` | `namingPrefixes: Partial<Record<NameKind, string>>` |

- `off`: no `HANA-STYLE-10x` rule runs. `hanasql.analyze.rules` cannot turn one on.
- `importExport`: the prefixes of §3.1, each of which `namingPrefixes` may replace. A kind set to `""` is not checked.
- `custom`: only the kinds `namingPrefixes` lists with a non-empty prefix.
- A prefix is matched without regard to letter case, so `LV_TOTAL`, `lv_total` and `Lv_Total` all start with `lv_`, and the rules never contradict `HANA-STYLE-006` (`style-rules.md`). A prefix is any text; one that is not a valid start of an identifier never matches an undelimited name.
- These settings are independent of `hanasql.analyze.styleConsistency`. The `style` category of suppression comments covers both families.

### 3.1 Preset `importExport`

| Kind | Prefix | Kind | Prefix |
| :--- | :--- | :--- | :--- |
| `inScalarParameter` | `im_` | `localScalarVariable` | `lv_` |
| `inTableParameter` | `im_` | `localRowVariable` | — |
| `outScalarParameter` | `ex_` | `localTableVariable` | `lt_` |
| `outTableParameter` | `ex_` | `constant` | — |
| `inoutParameter` | — | `cursor` | `c_` |
| `returnValue` | `ex_` | `tableType` | `tt_` |

### 3.2 Example: the `iv_` / `it_` scheme as a custom convention

```json
"hanasql.analyze.namingConventions": "custom",
"hanasql.analyze.namingPrefixes": {
  "inScalarParameter": "iv_", "inTableParameter": "it_",
  "outScalarParameter": "ev_", "outTableParameter": "et_", "inoutParameter": "cv_",
  "localScalarVariable": "lv_", "localTableVariable": "lt_", "constant": "lc_"
}
```

---

## 4. Name kinds

The kinds come from the symbols of `sql-intellisense.md` §8.2 (`resolveSqlScriptSymbols`), in every routine with a SQLScript body of a SQL, SQLScript or HDI DDL document (`.sql`, `hanasql` and the routine languages of `SQL_LANGUAGES`), and from table type definitions.

| Kind | Symbol (§8.2) | Rule |
| :--- | :--- | :--- |
| `inScalarParameter` / `inTableParameter` | parameter, mode `IN` (also when no mode is written) | `101` |
| `outScalarParameter` / `outTableParameter` | parameter, mode `OUT` | `101` |
| `inoutParameter` | parameter, mode `INOUT` (scalar or array only) | `101` |
| `returnValue` | the name in the `RETURNS` list of a scalar function | `101` |
| `localScalarVariable` | variable or header declaration of a scalar or array type, not `CONSTANT` | `102` |
| `localRowVariable` | variable of a `ROW` type | `102` |
| `localTableVariable` | variable or header declaration of a table type; implicit table variable (`lt = SELECT ...`) | `102` |
| `constant` | variable or header declaration with `CONSTANT` | `102` |
| `cursor` | cursor | `102` |
| `tableType` | the object name (after the last `::`) of the root of a `.hdbtabletype` (`naming-rules.md` §2.1), or of each `CREATE TYPE <name> AS TABLE` | `103` |

Not checked: cursor parameters, conditions, loop variables, library variables and constants, transition rows and tables of a trigger, routine and other object names (`naming-rules.md`), and the names of Classic key-value `.hdbstructure` table types.

### 4.1 Table or scalar

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "CREATE PROCEDURE" § Syntax (2.0 SPS 08): `<param_type> ::= <sql_type> [ARRAY] | <table_type> | <table_type_definition> | <any_table_type>`, `<table_type> ::= <identifier>`
> Source: SAP HANA Cloud, SAP HANA SQLScript Reference, "CREATE PROCEDURE" § Syntax (QRC 3/2026): the same productions

A parameter's type is a SQL data type, optionally with `ARRAY`, or a table type. A type that is not a SQL data type is therefore a table type, even when only its name is known (`"app.sales::TT_ORDERS"`), so the kind follows from the file alone:

| Declared type (first word) | Kind |
| :--- | :--- |
| a data type of the word catalog (`INTEGER`, `NVARCHAR`, ...), with or without `ARRAY` | scalar |
| `TABLE` (`TABLE (...)`, `TABLE LIKE ...`), `ANY TABLE TYPE`, `LIKE`, or any other name (quoted or not) | table |
| `ROW` (local variables only) | row |

---

### `HANA-STYLE-101` Parameter Name Without the Convention's Prefix

- **Severity:** `Hint`
- **Platform Scope:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
- **AST / Lexical Trigger:** a parameter or `RETURNS` value whose kind (§4) has a prefix, and whose name (as written, without double quotes) does not start with it.
- **Diagnostic Span & Message:** the declaring name token. `IN table parameter 'orders' does not start with 'im_' (hanasql.analyze.namingConventions).` The kind is written `IN scalar parameter`, `IN table parameter`, `OUT scalar parameter`, `OUT table parameter`, `INOUT parameter` or `Return value`.
- **QuickFix:** none. A parameter name is part of the routine's interface: callers in other files pass it with `=>`, and renaming it would break them. Exception: the parameters of an anonymous block (`DO (IN ... => ...) BEGIN ... END`) have no callers and get the rename fix of §5.

  - **Before** (`importExport`): `PROCEDURE "app.sales::TOTAL" (IN region NVARCHAR(10), OUT ex_total DECIMAL(15, 2))`
  - Reported: `region` (`IN scalar parameter 'region' does not start with 'im_' ...`).

---

### `HANA-STYLE-102` Local Name Without the Convention's Prefix

- **Severity:** `Hint`
- **Platform Scope:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
- **AST / Lexical Trigger:** a local variable, constant, cursor or implicit table variable whose kind (§4) has a prefix, and whose name does not start with it.
- **Diagnostic Span & Message:** the declaring name token (the first binding of an implicit table variable). `Local table variable 'items' does not start with 'lt_' (hanasql.analyze.namingConventions).` The kind is written `Local scalar variable`, `Local row variable`, `Local table variable`, `Constant` or `Cursor`.
- **QuickFix:** `Rename 'items' to 'lt_items'` (§5).

  - **Before** (`importExport`):

    ```sql
    DO BEGIN
      DECLARE total DECIMAL(15, 2) = 0;
      items = SELECT amount FROM "app.sales::ORDER_ITEMS";
      SELECT SUM(amount) INTO total FROM :items;
    END;
    ```

  - **After** both fixes:

    ```sql
    DO BEGIN
      DECLARE lv_total DECIMAL(15, 2) = 0;
      lt_items = SELECT amount FROM "app.sales::ORDER_ITEMS";
      SELECT SUM(amount) INTO lv_total FROM :lt_items;
    END;
    ```

---

### `HANA-STYLE-103` Table Type Name Without the Convention's Prefix

- **Severity:** `Hint`
- **Platform Scope:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
- **AST / Lexical Trigger:** `tableType` has a prefix, and the object name of a table type definition (§4) does not start with it.
- **Diagnostic Span & Message:** the name token. `Table type 'ORDER_LINES' does not start with 'tt_' (hanasql.analyze.namingConventions).`
- **QuickFix:** none. A table type is a database object that other files refer to, and `.hdbtabletype` files are often named like it (`HANA-LINT-302`).

  - **Before** (`.hdbtabletype`, `importExport`): `TYPE "app.sales::ORDER_LINES" AS TABLE (LINE_NO INTEGER, AMOUNT DECIMAL(15, 2))`
  - Reported: `"app.sales::ORDER_LINES"`.

---

## 5. Rename fix

The QuickFix of `HANA-STYLE-102` (and of `HANA-STYLE-101` in an anonymous block) renames the symbol with `renameSqlScriptSymbol` (`sql-intellisense.md` §8.4), so the declaration and every definite occurrence change together. The fix of each finding is checked while the document is analyzed; the check reads only the routine of the symbol (`sql-intellisense.md` §8.6), so its cost does not grow with the rest of the file.

- **New name:** the name without a prefix that the convention assigns to another kind (the longest that matches, compared without regard to case), with the kind's prefix in front: `items` → `lt_items`, `lv_items` (declared as a table) → `lt_items`. The prefix takes the case of the name when the name is in upper case (`ITEMS` → `LT_ITEMS`), otherwise it is written as configured. A delimited name stays delimited (`"items"` → `"lt_items"`).
- **No fix** when the rename is refused (a conflict of §8.4, such as a visible symbol of the new name), or when any of its edits needs confirmation (an ambiguous occurrence that may be a column, or a dynamic SQL placeholder). Both cases need the Rename Symbol preview, which a QuickFix cannot show.
- Title `Rename '<name>' to '<new name>'`, kind `quickfix`, preferred. There is no document-wide fix: each rename is checked on its own.

## 6. Not checked (follow-ups)

- Suffix conventions and patterns other than a prefix.
- A "no prefixes" convention (§2 finding 3).
- Library member variables and constants (`PUBLIC` / `PRIVATE VARIABLE`, `CONSTANT`) of `.hdblibrary`, transition rows and tables of a trigger, cursor parameters, conditions and loop variables.
- Parameter renames that update callers in other files.
