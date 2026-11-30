# SQL Style Consistency Rules (`style-rules.md`)

> **Status:** Authoritative Specification (Phase 3)
> **Rule Namespace:** `HANA-STYLE-001` – `HANA-STYLE-005`
> **Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
> **Code:** `src/analyzer/style.ts` (rules, QuickFixes, document-wide fixes), `classifyWords` in `src/formatter/formatter.ts` (word classes), `src/analyzer/dispatch.ts` (`analyzeDocument`)

## 1. Rules

| Rule ID | Severity | Checks | Formatter setting (`formatter` mode) |
| :--- | :--- | :--- | :--- |
| `HANA-STYLE-001` | `Hint` | Not-equal operator: `<>` or `!=` | `hanasql.format.notEqualOperator` |
| `HANA-STYLE-002` | `Hint` | Letter case of keywords | `hanasql.format.keywordCase` |
| `HANA-STYLE-003` | `Hint` | Letter case of built-in function names | `hanasql.format.functionCase` |
| `HANA-STYLE-004` | `Hint` | Letter case of data types | `hanasql.format.dataTypeCase` |
| `HANA-STYLE-005` | `Hint` | Comma position at a line break: end of line or start of line | `hanasql.format.commaPosition` |

All rules are category `style`, are off by default, and honour `hanasql-analyze-disable[-file] HANA-STYLE-00x` (or `style`) comments and `hanasql.analyze.rules` (`rule-suppression.md`). The rules only report spellings that mean the same to the database, so a QuickFix never changes what a statement does.

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Operators" § Comparison Operators (2.0 SPS 08)
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "Operators" § Comparison Operators (QRC 3/2026)
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Introduction to SQL" § Identifiers and case sensitivity

- `!=` and `<>` are two spellings of the same not-equal comparison operator on both platforms.
- The server upper-cases words without double quotes before it processes them, so the letter case of a keyword, function name or data type has no effect. Quoted identifiers, string literals and comments are never checked.

---

## 2. Setting `hanasql.analyze.styleConsistency`

| Property | Value |
| :--- | :--- |
| Type | `Enum`: `off` \| `inconsistent` \| `formatter` |
| Default | `off` |
| `AnalyzerOptions` | `styleConsistency: StyleConsistencyMode`, `stylePreferences: StylePreferences` (the five `hanasql.format.*` settings of §1 and `spaceAfterComma`, resolved for the document) |

| Value | Reports |
| :--- | :--- |
| `off` | Nothing. |
| `inconsistent` | Forms that differ from the file's dominant form (§3.2). A file that uses one form only gets no report. |
| `formatter` | Forms that differ from the formatter setting of the rule (§1), resolved for the document's folder and language like the formatter itself. A setting of `preserve` names no form, so that rule falls back to `inconsistent`. |

The setting is the category switch of `style` (`rule-suppression.md` §1 step 1): `hanasql.analyze.rules` cannot turn a style rule on while it is `off`, but it can turn single style rules off or change their severity.

---

## 3. Shared definitions

### 3.1 Checked documents and text

| Checked | Not checked |
| :--- | :--- |
| `.sql`, `hanasql`, and every SQL / DDL-style language of `SQL_LANGUAGES` (`src/formatter/dispatch.ts`) | Classic key-value `.hdbtable`, `.hdbstructure`, `.hdbview`, `.hdbsequence` `[XSC]` (`isKeyValueArtifact`), including the SQL in their `query` strings |
| | `.hdbmigrationtable`, CDS (`.hdbdd`, `.hdbcds`), JSON, XML and XSJS artifacts |

Inside a checked document, the rules see the tokens of the SQL tokenizer (`sql-formatting.md` §2) except:

1. **Comments, string literals and quoted identifiers.** They are never words of a rule.
2. **Format-off regions.** From a comment that starts with `hanasql-format off` (`-- hanasql-format off`, `/* hanasql-format off */`) to the next comment that starts with `hanasql-format on`, or to the end of the file. The formatter keeps these regions as they are, so the rules do too.
3. **Routine bodies in another language.** After `LANGUAGE R`, `LANGUAGE RLANG` or `LANGUAGE GRAPH`, everything from the body's `BEGIN` to the end of the file (from the language name when no `BEGIN` follows). The header before it is checked.

### 3.2 Forms and the dominant form

Every occurrence has a **form**:

| Rule | Forms |
| :--- | :--- |
| `HANA-STYLE-001` | `<>`, `!=` (an `op` token with that text) |
| `HANA-STYLE-002` – `004` | `upper` (the word equals its upper-case spelling), `lower` (it equals its lower-case spelling), `mixed` (neither, as in `Select`). A word with no cased letter has no form and is skipped. |
| `HANA-STYLE-005` | `trailing`, `leading` (§3.4) |

The **target form** of a rule in a document:

- `formatter` mode, setting not `preserve`: the setting's form.
- otherwise (`inconsistent`): the form with the most occurrences. Only `<>` / `!=`, `upper` / `lower` and `trailing` / `leading` can win; `mixed` never does. On a tie, the form of the first occurrence of the tied forms wins. Without any occurrence of a winning form there is no target and the rule reports nothing.

Every occurrence whose form differs from the target form is reported, `mixed` words included. Suppressed occurrences still count when the dominant form is chosen.

### 3.3 Word classes

`HANA-STYLE-002` – `004` use the word classes of the formatter (`sql-formatting.md` §7.1), computed over the whole document with `classifyWords`: `keyword` → `HANA-STYLE-002`, `function` → `HANA-STYLE-003`, `type` → `HANA-STYLE-004`. The name of a `::SYSVAR` (`::ROWCOUNT`) counts as a keyword, since the formatter cases it with `keywordCase`; its diagnostic and fix cover the name after `::`. A word of class `ident` is never checked. A word therefore gets a diagnostic exactly when formatting with the target case would change it.

### 3.4 Comma position

A comma is a `punct` token `,`. Let `P` be the code token before it and `N` the code token after it (comments are not code tokens).

| Position | Condition |
| :--- | :--- |
| `trailing` | `N` starts on a later line than the comma, and `P` ends on the comma's line. |
| `leading` | `P` ends on an earlier line than the comma, and `N` starts on the comma's line. |
| none | Both on the comma's line, a comma alone on its line, no `P` or `N`, or `P` / `N` is a comma or a format-off region. |

A comma with no position is never counted or reported.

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

## 4. Document-wide fixes

`analyzeDocument` adds the refactoring fix after suppression and `hanasql.analyze.rules` (`rule-suppression.md` §1), so it changes exactly the occurrences that are still reported:

- One fix per rule, offered on every diagnostic of the rule when the rule has at least two diagnostics in the document.
- Its edits are the edits of every diagnostic's preferred QuickFix. All diagnostics of a rule share the same fix object.
- Kind `refactor` (`RefactorRewrite` in VS Code). It is never preferred.

## 5. Not checked (follow-ups)

- `identifierCase`, string prefixes, spacing and the other layout settings of `sql-formatting.md` §3.
- SQL embedded in Classic key-value artifacts, CDS, `.hdbmigrationtable` and XSJS strings.
- A project-wide fix across files.
