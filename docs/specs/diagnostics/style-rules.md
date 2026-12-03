# SQL Style Consistency Rules (`style-rules.md`)

> **Status:** Authoritative Specification (Phase 3)
> **Rule Namespace:** `HANA-STYLE-001` – `HANA-STYLE-006`
> **Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
> **Code:** `src/analyzer/style.ts` (rules, QuickFixes, document-wide fixes), `classifyWords` in `src/formatter/formatter.ts` (word classes), `splitMigrationTable` in `src/formatter/migration-table.ts` (sections), `src/analyzer/embedded-sql.ts` (embedded SQL), `src/analyzer/dispatch.ts` (`analyzeDocument`)

## 1. Rules

| Rule ID | Severity | Checks | Formatter setting (`formatter` mode) |
| :--- | :--- | :--- | :--- |
| `HANA-STYLE-001` | `Hint` | Not-equal operator: `<>` or `!=` | `hanasql.format.notEqualOperator` |
| `HANA-STYLE-002` | `Hint` | Letter case of keywords | `hanasql.format.keywordCase` |
| `HANA-STYLE-003` | `Hint` | Letter case of built-in function names | `hanasql.format.functionCase` |
| `HANA-STYLE-004` | `Hint` | Letter case of data types | `hanasql.format.dataTypeCase` |
| `HANA-STYLE-005` | `Hint` | Comma position at a line break: end of line or start of line | `hanasql.format.commaPosition` |
| `HANA-STYLE-006` | `Hint` | Letter case of unquoted identifiers and `:variable` names (`formatter` mode only) | `hanasql.format.identifierCase` |

All rules are category `style`, are off by default, and honour `hanasql-analyze-disable[-file] HANA-STYLE-00x` (or `style`) comments and `hanasql.analyze.rules` (`rule-suppression.md`). The rules only report spellings that mean the same to the database, so a QuickFix never changes what a statement does.

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Operators" § Comparison Operators (2.0 SPS 08)
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "Operators" § Comparison Operators (QRC 3/2026)
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Introduction to SQL" § Identifiers and case sensitivity

- `!=` and `<>` are two spellings of the same not-equal comparison operator on both platforms.
- The server upper-cases words without double quotes before it processes them, so the letter case of a keyword, function name, data type or unquoted identifier has no effect: `order_id`, `Order_Id` and `ORDER_ID` name the same column, while `"order_id"` names another one. Quoted identifiers, string literals and comments are never checked.

---

## 2. Setting `hanasql.analyze.styleConsistency`

| Property | Value |
| :--- | :--- |
| Type | `Enum`: `off` \| `inconsistent` \| `formatter` |
| Default | `off` |
| `AnalyzerOptions` | `styleConsistency: StyleConsistencyMode`, `stylePreferences: StylePreferences` (the six `hanasql.format.*` settings of §1 and `spaceAfterComma`, resolved for the document) |

| Value | Reports |
| :--- | :--- |
| `off` | Nothing. |
| `inconsistent` | Forms that differ from the file's dominant form (§3.2). A file that uses one form only gets no report. `HANA-STYLE-006` reports nothing. |
| `formatter` | Forms that differ from the formatter setting of the rule (§1), resolved for the document's folder and language like the formatter itself. A setting of `preserve` names no form, so that rule falls back to `inconsistent`; for `identifierCase`, `preserve` means that `HANA-STYLE-006` reports nothing. |

`HANA-STYLE-006` has no `inconsistent` mode because files mix identifier case on purpose: upper-case table and column names next to lower-case aliases and variables, or camel-case names (`orderId`), which have the form `mixed` and would all be reported against any dominant form. Only an explicit `identifierCase` says which case a team wants.

The setting is the category switch of `style` (`rule-suppression.md` §1 step 1): `hanasql.analyze.rules` cannot turn a style rule on while it is `off`, but it can turn single style rules off or change their severity.

---

## 3. Shared definitions

### 3.1 Checked documents and text

| Checked | Not checked |
| :--- | :--- |
| `.sql`, `hanasql`, and every SQL / DDL-style language of `SQL_LANGUAGES` (`src/formatter/dispatch.ts`), as one text | Classic key-value `.hdbtable` and `.hdbstructure` `[XSC]` (`isKeyValueArtifact`) |
| Classic key-value `.hdbview` and `.hdbsequence` `[XSC]`: the SQL of their `query` / `reset_by` value (§3.5) | The rest of a Classic key-value file: keys, other values, comments |
| `.hdbmigrationtable` `[HDI]` `[CLOUD]`: the body of each section (§3.6) | CDS (`.hdbdd`, `.hdbcds`), JSON, XML and XSJS artifacts |

A **checked text** is a whole document, the SQL of a key-value value, or one section body. Inside a checked text, the rules see the tokens of the SQL tokenizer (`sql-formatting.md` §2) except:

1. **Comments, string literals and quoted identifiers.** They are never words of a rule.
2. **Format-off regions.** From a comment that starts with `hanasql-format off` (`-- hanasql-format off`, `/* hanasql-format off */`) to the next comment that starts with `hanasql-format on`, or to the end of the file. The formatter keeps these regions as they are, so the rules do too.
3. **Routine bodies in another language.** The body of a `LANGUAGE R`, `LANGUAGE RLANG` or `LANGUAGE GRAPH` routine, between its `BEGIN` and its closing `END`, is blanked before the tokenizer runs (`syntax-rules.md` §1 item 6). The header, `BEGIN`, `END` and the statements after the routine are checked.

### 3.2 Forms and the dominant form

Every occurrence has a **form**:

| Rule | Forms |
| :--- | :--- |
| `HANA-STYLE-001` | `<>`, `!=` (an `op` token with that text) |
| `HANA-STYLE-002` – `004`, `006` | `upper` (the word equals its upper-case spelling), `lower` (it equals its lower-case spelling), `mixed` (neither, as in `Select`). A word with no cased letter (`_1`) has no form and is skipped. |
| `HANA-STYLE-005` | `trailing`, `leading` (§3.4) |

The **target form** of a rule in a document:

- `formatter` mode, setting not `preserve`: the setting's form.
- otherwise (`inconsistent`): the form with the most occurrences in all checked texts of the document together. Only `<>` / `!=`, `upper` / `lower` and `trailing` / `leading` can win; `mixed` never does. On a tie, the form of the first occurrence of the tied forms wins. Without any occurrence of a winning form there is no target and the rule reports nothing.

Every occurrence whose form differs from the target form is reported, `mixed` words included. Suppressed occurrences still count when the dominant form is chosen.

### 3.3 Word classes

`HANA-STYLE-002` – `004` and `006` use the word classes of the formatter (`sql-formatting.md` §7.1), computed over each checked text with `classifyWords`: `keyword` → `HANA-STYLE-002`, `function` → `HANA-STYLE-003`, `type` → `HANA-STYLE-004`, `ident` → `HANA-STYLE-006`. Two more token types join a class:

- The name of a `::SYSVAR` (`::ROWCOUNT`) counts as a keyword, since the formatter cases it with `keywordCase`; its diagnostic and fix cover the name after `::`.
- The name of a `:variable` read (`:lv_total`) counts as an identifier, since the formatter cases it with `identifierCase`; its diagnostic and fix cover the name after `:`.

Only words the formatter classifies are checked, so a word gets a diagnostic exactly when formatting with the target case would change it. Declared names (parameters, variables, cursors, table types, labels) are identifiers like any other and are checked where they are declared and wherever they are used.

### 3.4 Comma position

A comma is a `punct` token `,`. Let `P` be the code token before it and `N` the code token after it (comments are not code tokens).

| Position | Condition |
| :--- | :--- |
| `trailing` | `N` starts on a later line than the comma, and `P` ends on the comma's line. |
| `leading` | `P` ends on an earlier line than the comma, and `N` starts on the comma's line. |
| none | Both on the comma's line, a comma alone on its line, no `P` or `N`, or `P` / `N` is a comma or a format-off region. |

A comma with no position is never counted or reported.

### 3.5 SQL in Classic key-value values `[XSC]`

> Source: `docs/specs/grammars/hdb-classic-kv.md` §4.3, `docs/specs/artifacts/classic-kv-formatting.md`

The value of `query = "..."` (`.hdbview`) and `reset_by = "..."` (`.hdbsequence`) is unescaped (`\"` → `"`, `\\` → `\`, `\n` → line break, ...) and checked as a text of its own: the same text the key-value formatter hands to the SQL formatter. A value that the syntax rules report as unterminated, or as ended early by an unescaped `"`, is not checked.

- **Positions.** Every SQL character keeps the offset of the document text it came from (`src/analyzer/embedded-sql.ts`). Diagnostic spans and QuickFix edits map back through it, and their replacement text is re-escaped.
- **Fixes stay inside the string.** Every edit lies between the opening and the closing quote: a case fix replaces a word, and a comma fix deletes a comma with the spaces and tabs next to it and inserts `,` or `, ` next to a code token. A SQL value may span lines (`hdb-classic-kv.md` §4.3, line rule), so a comma moved across a raw line break keeps the literal intact. A line break written as `\n` is one SQL character that maps to the `\` of its escape, so an edit starts or ends before the escape and never splits it. Replacement text never contains `"` or `\`.
- **Line breaks.** Line positions (§3.4) are those of the SQL text: a `\n` escape and a raw line break both end a line.
- **Suppression.** Comments inside the SQL suppress as in a `.sql` file. The comments of the key-value file suppress as well (`rule-suppression.md`).

### 3.6 Sections of `.hdbmigrationtable` `[HDI]` `[CLOUD]`

> Source: `docs/specs/artifacts/hdbrole-formatting.md` §2

The file splits into sections at its marker lines (`== version = N`, `== dev-version = N`, `== migration = N`) exactly as the formatter splits it (`splitMigrationTable`): a marker line inside a format-off region is body text. Each section body (the lines after a marker up to the next marker, and the text before the first marker) is a checked text of its own, so its tokens, word classes and format-off regions never run into the next section. Marker lines are never checked. Offsets are document offsets, and suppression comments work as in a `.sql` file.

The dominant form (§3.2) is chosen over all sections together: a file whose `== version` body is in upper case and whose `== migration` body is in lower case has one dominant form, not one per section.

---

### `HANA-STYLE-001` Mixed Not-Equal Operators

- **Severity:** `Hint`
- **Platform Scope:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
- **AST / Lexical Trigger:** an `<>` or `!=` operator whose form differs from the target form (§3.2).
- **Diagnostic Span & Message:** the operator.
  - `inconsistent`: `Not-equal operator '!=' differs from '<>' used elsewhere in this file.`
  - `formatter`: `Not-equal operator '!=' differs from hanasql.format.notEqualOperator '<>'.`
- **QuickFix / Refactoring Transformation:**
  1. `Change '!=' to '<>'` (QuickFix, preferred): replaces the operator.
  2. `Change every '!=' in this file to '<>'` (refactoring, §4).

  - **Before** (`inconsistent`, two `<>` and one `!=`):

    ```sql
    SELECT order_id FROM orders WHERE status <> 'OPEN' AND region <> 'EU' AND channel != 'WEB';
    ```

  - **After** fix 1: `... AND channel <> 'WEB';`

---

### `HANA-STYLE-002` Mixed Keyword Case

- **Severity:** `Hint`
- **Platform Scope:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
- **AST / Lexical Trigger:** a word of class `keyword` (§3.3) whose form differs from the target form.
- **Diagnostic Span & Message:** the word.
  - `inconsistent`: `Keyword 'select' is not in upper case like the other keywords in this file.`
  - `formatter`: `Keyword 'select' is not in upper case (hanasql.format.keywordCase).`
- **QuickFix / Refactoring Transformation:**
  1. `Change 'select' to 'SELECT'` (QuickFix, preferred): replaces the word with its target-case spelling.
  2. `Change every keyword in this file to upper case` (refactoring, §4).

  - **Before** (`formatter`, `keywordCase: upper`):

    ```sql
    select region, COUNT(*) AS cnt FROM orders group by region;
    ```

  - **After** fix 2: `SELECT region, COUNT(*) AS cnt FROM orders GROUP BY region;`

---

### `HANA-STYLE-003` Mixed Function Name Case

- **Severity:** `Hint`
- **Platform Scope:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
- **AST / Lexical Trigger:** a word of class `function` (§3.3) whose form differs from the target form.
- **Diagnostic Span & Message:** the word.
  - `inconsistent`: `Function name 'upper' is not in upper case like the other function names in this file.`
  - `formatter`: `Function name 'upper' is not in upper case (hanasql.format.functionCase).`
- **QuickFix / Refactoring Transformation:**
  1. `Change 'upper' to 'UPPER'` (QuickFix, preferred).
  2. `Change every function name in this file to upper case` (refactoring, §4).

  - **Before** (`inconsistent`): `SELECT UPPER(name), LENGTH(name), trim(code) FROM customers;`
  - **After** fix 1: `SELECT UPPER(name), LENGTH(name), TRIM(code) FROM customers;`

---

### `HANA-STYLE-004` Mixed Data Type Case

- **Severity:** `Hint`
- **Platform Scope:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
- **AST / Lexical Trigger:** a word of class `type` (§3.3) whose form differs from the target form.
- **Diagnostic Span & Message:** the word.
  - `inconsistent`: `Data type 'Integer' is not in upper case like the other data types in this file.`
  - `formatter`: `Data type 'Integer' is not in upper case (hanasql.format.dataTypeCase).`
- **QuickFix / Refactoring Transformation:**
  1. `Change 'Integer' to 'INTEGER'` (QuickFix, preferred).
  2. `Change every data type in this file to upper case` (refactoring, §4).

  - **Before** (`.hdbtable`, `inconsistent`):

    ```sql
    COLUMN TABLE "app.sales::ORDER_LINES" (LINE_NO Integer, AMOUNT DECIMAL(15, 2), NOTE NVARCHAR(200))
    ```

  - **After** fix 1: `... (LINE_NO INTEGER, AMOUNT DECIMAL(15, 2), NOTE NVARCHAR(200))`

---

### `HANA-STYLE-005` Mixed Comma Position

- **Severity:** `Hint`
- **Platform Scope:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
- **AST / Lexical Trigger:** a comma with a position (§3.4) that differs from the target form. Commas at every nesting level count: select lists, column definitions, parameters, `VALUES`, function arguments.
- **Diagnostic Span & Message:** the comma.
  - `inconsistent`: `Comma at the start of the line; the other line breaks in this file put the comma at the end of the line.` (`end` / `start` swapped for a trailing comma)
  - `formatter`: `Comma at the start of the line (hanasql.format.commaPosition is 'trailing').`
- **QuickFix / Refactoring Transformation:**
  1. Preferred QuickFix, by target:
     - `Move comma to the end of the previous line` (target `trailing`): inserts `,` right after `P`, and replaces the comma with one space so the text after it keeps its column. A comma in column 0 is deleted instead, with the spaces and tabs after it.
     - `Move comma to the start of the next line` (target `leading`): deletes the comma with the spaces and tabs before it, and with the spaces and tabs after it when nothing else follows on the line. Before `N` it writes `, ` (`,` when `hanasql.format.spaceAfterComma` is `false`): over the last two (one) indentation characters when the indentation before `N` ends with that many spaces, otherwise as an insertion.
  2. `Move every comma in this file to the end of the line` / `... to the start of the line` (refactoring, §4).

  - **Before** (`inconsistent`, two trailing commas and one leading):

    ```sql
    SELECT order_id,
           customer_id,
           amount
         , currency
      FROM orders;
    ```

  - **After** fix 1:

    ```sql
    SELECT order_id,
           customer_id,
           amount,
           currency
      FROM orders;
    ```

---

### `HANA-STYLE-006` Mixed Identifier Case

- **Severity:** `Hint`
- **Platform Scope:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
- **AST / Lexical Trigger:** only in `formatter` mode with `hanasql.format.identifierCase` `upper` or `lower` (§2): a word of class `ident` or a `:variable` name (§3.3) whose form differs from the setting. Quoted identifiers (`"order_id"`) are never checked.
- **Diagnostic Span & Message:** the word (the name after `:` for a variable).
  - `formatter`: `Identifier 'order_id' is not in upper case (hanasql.format.identifierCase).`
- **QuickFix / Refactoring Transformation:**
  1. `Change 'order_id' to 'ORDER_ID'` (QuickFix, preferred): replaces the word with its target-case spelling.
  2. `Change every identifier in this file to upper case` (refactoring, §4).

  - **Before** (`.hdbprocedure`, `identifierCase: upper`):

    ```sql
    PROCEDURE "app.sales::TOTAL" (IN iv_region NVARCHAR(10), OUT ev_total DECIMAL(15, 2))
    AS
    BEGIN
      SELECT SUM(o.amount) INTO ev_total FROM orders o WHERE o.region = :iv_region;
    END
    ```

  - **After** fix 2:

    ```sql
    PROCEDURE "app.sales::TOTAL" (IN IV_REGION NVARCHAR(10), OUT EV_TOTAL DECIMAL(15, 2))
    AS
    BEGIN
      SELECT SUM(O.AMOUNT) INTO EV_TOTAL FROM ORDERS O WHERE O.REGION = :IV_REGION;
    END
    ```

- **Naming conventions:** a rule that checks the prefixes or patterns of names (`lv_`, `it_`) should match them regardless of letter case, so that it and `HANA-STYLE-006` never ask for contradicting spellings.

---

## 4. Document-wide fixes

`analyzeDocument` adds the refactoring fix after suppression and `hanasql.analyze.rules` (`rule-suppression.md` §1), so it changes exactly the occurrences that are still reported:

- One fix per rule, offered on every diagnostic of the rule when the rule has at least two diagnostics in the document.
- Its edits are the edits of every diagnostic's preferred QuickFix. All diagnostics of a rule share the same fix object.
- Kind `refactor` (`RefactorRewrite` in VS Code). It is never preferred.

## 5. Not checked (follow-ups)

- String prefixes, spacing and the other layout settings of `sql-formatting.md` §3 (the formatter covers these).
- SQL in CDS artifacts and in XSJS strings.
- `HANA-STYLE-006` in `inconsistent` mode (§2).
- A project-wide fix across files.
