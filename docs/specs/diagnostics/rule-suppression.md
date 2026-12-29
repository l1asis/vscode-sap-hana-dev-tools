# Analyzer Rule Settings and Suppression (`rule-suppression.md`)

> **Status:** Authoritative Specification (Phase 3)
> **Applies to:** every `HANA-SYN-*`, `HANA-SEC-*`, `HANA-PERF-*`, `HANA-LINT-*`, `HANA-MIG-*` and `HANA-STYLE-*` rule of `docs/specs/diagnostics/`
> **Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
> **Code:** `src/analyzer/suppression.ts` (directives, pragmas, QuickFix edits), `src/analyzer/dispatch.ts` (`analyzeDocument`), `src/analyzer/vscode-provider.ts` (code actions, settings command)

## 1. Order of Application

`analyzeDocument` runs these steps on every document:

1. The category switches `hanasql.analyze.security`, `performance`, `migration`, `calculationView` and `syntax`, `hanasql.analyze.styleConsistency` for the consistency rules of the `style` category (`style-rules.md` §2), and `hanasql.analyze.namingConventions` for its naming rules `HANA-STYLE-101` – `103` (`naming-conventions.md` §3), decide which rules run. A rule whose category is off is never reported, and §2 cannot turn it back on.
2. Suppression (§3, §4) drops the diagnostics it covers.
3. `hanasql.analyze.rules` (§2) drops the rules set to `off` and the rules off by default that it does not name, and changes the severity of the others it names.
4. The style rules get their document-wide fix (`style-rules.md` §4).

Each analyzer returns its diagnostics unfiltered. Embedded SQL is the one exception: the SQL of a Classic `.hdbview` / `.hdbsequence` `[XSC]` sits in a KV string, so its diagnostics are first filtered against the comments of the SQL text itself (§3.3 SQL family), and then mapped back to the document.

---

## 2. Setting `hanasql.analyze.rules`

| Property | Value |
| :--- | :--- |
| Type | `Object`: rule ID -> `off` \| `error` \| `warning` \| `information` \| `hint` |
| Default | `{}` |
| Key | A rule ID (`HANA-PERF-004`). Letter case is ignored. A key that names no rule has no effect. |
| Value | `off` drops every diagnostic of the rule. A severity replaces the rule's own severity, including a severity the rule picks per finding (`HANA-PERF-001` on `cloud`, `HANA-LINT-008`). Any other value is ignored. |
| `AnalyzerOptions` | `rules: Readonly<Record<string, RuleSetting>>` |

**Rules that are off by default:** `HANA-LINT-012` (`performance-rules.md` §4), and `HANA-LINT-403` and `HANA-LINT-409` (`type-rules.md`). Such a rule is reported only when the setting gives it a severity, and then with that severity; without an entry, or with `off`, it is dropped. The list is `DEFAULT_OFF_RULES` in `src/analyzer/suppression.ts`.

The setting is the only way to silence a rule in a file that cannot hold comments: HDI JSON artifacts (§3.3) and the files of the "Other" family. It also changes severities, which no comment can.

```jsonc
// .vscode/settings.json
{
  "hanasql.analyze.rules": {
    "HANA-PERF-004": "off",         // SELECT * is accepted in this project
    "HANA-SEC-001": "error",        // concatenated dynamic SQL fails the review
    "HANA-LINT-302": "hint"
  }
}
```

---

## 3. Comment Directives

### 3.1 Syntax

```ebnf
directive  ::= "hanasql-analyze-" kind [ rule_list ] [ reason ] ;
kind       ::= "disable-next-line" | "disable-file" | "disable" | "enable" ;
rule_list  ::= rule_ref { ( "," | whitespace ) rule_ref } ;
rule_ref   ::= rule_id | category | sap_id | "all" ;
rule_id    ::= "HANA-" letter { letter } "-" digit { digit } ;
category   ::= "security" | "performance" | "lint" | "migration" | "calculationview" | "syntax" | "style" ;
sap_id     ::= "SAP." rule_name [ "." sap_category ] ;
reason     ::= "--" { any_char } ;
```

- **Position:** the directive is the first text of a comment, after whitespace. In a `/* ... */` comment, leading `*` characters are skipped too. A comment that mentions a directive later in its text is no directive.
- **Comments only:** a directive is read only from a comment of the file's language family (§3.3). The same text inside a string literal, a quoted identifier, a JavaScript template or regular expression literal, an XML attribute value or a CDATA section is ordinary text.
- **Rule list:** runs to the end of the directive's line, to a `--` reason, or to the end of the comment, whichever comes first. An empty list means `all`. Letter case is ignored. `sap_id` matching is defined in §4.4.
- **Code line:** a line with at least one character that is neither whitespace nor part of a comment. Blank and comment-only lines are not code lines.
- **Coverage:** a diagnostic is covered when its start offset lies inside the range of a directive (§3.2) whose list matches its rule ID, its category, or its SAP Code Analyzer ID.

### 3.2 Ranges

| Directive | Covers |
| :--- | :--- |
| `hanasql-analyze-disable-next-line <list>` | The next code line after the line the comment ends on. Comment-only lines in between are skipped, so several directive lines stacked above one line all apply to it. |
| `hanasql-analyze-disable <list>` ... `hanasql-analyze-enable <list>` | From the start of the `disable` comment to the end of the `enable` comment. `enable` without a list closes every open rule; `enable X` closes `X` only. |
| `hanasql-analyze-disable <list>` with no later `enable` for a rule | That rule on the comment's own line and on the next code line. This keeps the meaning the directive had before `disable-next-line` existed; new code uses `disable-next-line`. |
| `hanasql-analyze-disable-file <list>` | The whole file, wherever the comment is. |
| `@AnalyzerSuppress('<id>', ...)` as the first text of a comment | The comment's own line and the next code line, like an unclosed `disable`. The arguments are `rule_ref`s in quotes. |

### 3.3 Comment Syntax per Language Family

| Family | Languages | Comments read | Comment written by §5 |
| :--- | :--- | :--- | :--- |
| SQL | SQL / SQLScript and DDL-style HDI artifacts (`SQL_LANGUAGES` of `src/formatter/dispatch.ts`, `.sql`), `.hdbmigrationtable` | `--`, `/* */`; strings `'...'`, identifiers `"..."` | `-- ...` |
| C-like | Classic KV (`.hdbtable`, `.hdbstructure`, `.hdbview`, `.hdbsequence` in KV form, `.hdbschema`, `.hdbti`, `.hdbtid`, `.hdbtim`, `.xshttpdest`), `.hdbdd`, `.hdbcds`, `.xsodata`, Classic `.hdbrole`, `.xsxmla` | `//`, `--`, `/* */`; strings `"..."` and `'...'` with `\` escapes (the comments the syntax scanner of `syntax-rules.md` skips) | `// ...` |
| JavaScript | `.xsjs`, `.xsjslib` | `//`, `/* */`; strings `'...'` / `"..."`, template literals with `${ }`, regular expression literals | `// ...` |
| XML | `.calculationview`, `.hdbcalculationview`, the XML artifacts of `hana-xml.md` §1 | `<!-- -->` outside tags, CDATA sections and processing instructions | `<!-- ... -->` |
| CGUL | `.hdbtextrule`, `.hdbtextinclude`, `.hdbtextlexicon` | `!` to the end of the line, except `\!` (`cgul-text-analysis.md` §2) | `! ...` |
| Properties | `.hdbtextbundle` | lines whose first non-blank character is `#` or `!` | `# ...` |
| XS Classic JSON | the `[XSC]` row of `json-formatting.md` §1 without `.hdbviewcache` and `.halmscenario` (`.xsaccess`, `.xsapp`, `.xsprivileges`, `.xssecurestore`, `.xssqlcc`, `.xsjob`, `.hdbsynonym`, `.xsappsite`, `.xsoauthappconfig`, `.xsoauthclientconfig`, `.xsoauthclientflavor`) | `//`, `/* */`; strings `"..."` | `// ...` |
| HDI JSON | every other JSON artifact language, also `.hdbviewcache` (whose activation refuses a comment) and `.halmscenario`, and `.hdbrole` whose first character after comments is `{` | `//`, `/* */` (read, for files that already have them) | none: these files are read as JSON, so the extension never adds a comment to them |
| Other | `.hdbremotesource`, `.hdbmrjob` | none | none |

An XML comment may not contain `--`, so XML directives have no `reason`.

### 3.4 Examples

```sql
-- hanasql-analyze-disable-next-line HANA-PERF-004 -- staging table, all columns are needed
SELECT * FROM "STAGE"."ORDERS_RAW";

-- hanasql-analyze-disable HANA-SEC-001, HANA-SEC-003
EXEC 'TRUNCATE TABLE "' || ESCAPE_DOUBLE_QUOTES(:iv_table) || '"';
EXEC 'DROP TABLE "' || ESCAPE_DOUBLE_QUOTES(:iv_table) || '_OLD"';
-- hanasql-analyze-enable

SELECT 'hanasql-analyze-disable-file' AS note FROM DUMMY;  -- a string: no directive
```

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!-- hanasql-analyze-disable-file HANA-PERF-101 -->
<Calculation:scenario id="SALES_BY_REGION">
  <dataSources>
    <DataSource id="ORDERS"/>
    <!-- hanasql-analyze-disable-next-line HANA-LINT-105 -->
    <DataSource id="ORDERS"/>
  </dataSources>
</Calculation:scenario>
```

```javascript
// hanasql-analyze-disable-next-line HANA-SEC-011
var legacy = $.db.getConnection();
var text = "// hanasql-analyze-disable-file";  // a string: no directive
```

---

## 4. Native SQLScript Pragmas

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "SQLScript Pragmas" § Syntax, § Semantics, § Available Pragmas, § Limitations, "SQLScript Code Analyzer" § Manual Rule Suppression
> Source: SAP HANA Cloud, SAP HANA SQLScript Reference, "SQLScript Pragmas", "SQLScript Code Analyzer" § Manual Rule Suppression

### 4.1 Syntax `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

```ebnf
<parameter_with_pragma> ::= {<single_pragma>} <parameter>
<proc_decl_or_pragma>   ::= <proc_decl> | <single_pragma> | <pragma_scope>
<proc_stmt_or_pragma>   ::= <proc_stmt> | <single_pragma> | <pragma_scope>
<single_pragma>         ::= '@' <identifier> '(' [<string_literal> [{',' <string_literal>}]] ')'
<pragma_scope>          ::= '@' PUSHSCOPE '(' <single_pragma> [{',' <single_pragma>}] ')'
                          | '@' POPSCOPE '(' ')'
```

- The only pragma SAP HANA defines is `AnalyzerSuppress('<namespace>.<rule_name>.<category>', ...)`.
- Pragma identifiers, `PUSHSCOPE` and `POPSCOPE` are case-insensitive. SAP HANA compares the arguments with their case; the extension compares them without case (§4.4).
- `HANA-SYN-005` accepts the three names and the `SQLSCRIPT_TEST` annotations and reports any other `@<name>` (`syntax-rules.md`). It does not check where a pragma stands.
- Pragma scopes are not allowed in a parameter list or in the declarations before the first `BEGIN` of a procedure; a single pragma may not be followed directly by a pragma scope. The extension does not report either case.

### 4.2 Ranges

Pragmas are read from the code tokens of the SQL family (§3.3) only, never from strings or comments (a pragma inside a comment is §3.2's comment form). A pragma other than `@AnalyzerSuppress` is skipped; in `@pushscope(...)`, only its `@AnalyzerSuppress(...)` arguments are read.

| Pragma | Covers |
| :--- | :--- |
| `@AnalyzerSuppress(...)` inside the `( )` of a routine head | Its parameter: the tokens up to the next `,` or the `)` that ends the list. |
| `@AnalyzerSuppress(...)` before `IF` | The `IF` and its condition, through `THEN`. The branches are not covered. |
| `@AnalyzerSuppress(...)` before `WHILE` or `FOR` | The loop head, through `DO`. The loop body is not covered. |
| `@AnalyzerSuppress(...)` before `LOOP` or `BEGIN` | The keyword only. The block's contents are not covered. |
| `@AnalyzerSuppress(...)` before any other statement or declaration | The statement through its `;` at the same parenthesis depth (`CASE ... END` included). A `BEGIN` before that `;` ends the range in front of it, so the block of `DECLARE EXIT HANDLER FOR ... BEGIN ... END;` is not covered. |
| `@pushscope(@AnalyzerSuppress(...), ...)` | Everything from the pragma to the next `@popscope()`, whatever the blocks in between. Scopes nest. Without a `@popscope()`, the scope runs to the end of the file. A `@popscope()` without an open scope is ignored. |

Several single pragmas in a row apply to the same statement, declaration or parameter.

### 4.3 Examples

```sql
CREATE PROCEDURE "LOAD_ORDERS" (
  @AnalyzerSuppress('SAP.UNNECESSARY_VARIABLE.CONSISTENCY') IN iv_batch INT,  -- kept for the caller
  OUT ot_orders TABLE (id INT, total DECIMAL(15, 2))
) AS
BEGIN
  @pushscope(@AnalyzerSuppress('SAP.UNNECESSARY_VARIABLE.CONSISTENCY'))
  DECLARE lv_unused_a INT;
  DECLARE lv_unused_b NVARCHAR(10);
  @popscope()
  @AnalyzerSuppress('SAP.USE_OF_CE_FUNCTIONS.PERFORMANCE')
  lt_orders = CE_COLUMN_TABLE("ORDERS", ["ID", "TOTAL"]);
  ot_orders = SELECT * FROM :lt_orders;   -- not covered
END;
```

### 4.4 Matching SAP Code Analyzer IDs

A `sap_id` in a directive or pragma matches a diagnostic when:

- the diagnostic's SAP Code Analyzer ID (`performance-rules.md` §1, *Diagnostic code*) has the same rule name, whatever the category part (`SAP.USE_OF_DYNAMIC_SQL.SECURITY` also matches `SAP.USE_OF_DYNAMIC_SQL.PERFORMANCE`); or
- the rule name maps to the diagnostic's rule ID in this table:

| SAP rule name | Rule IDs |
| :--- | :--- |
| `UNCHECKED_SQL_INJECTION_SAFETY` | `HANA-SEC-001`, `HANA-SEC-002`, `HANA-SEC-005` |
| `USE_OF_DYNAMIC_SQL` | `HANA-SEC-001`, `HANA-SEC-003`, `HANA-PERF-006` |
| `USE_OF_CE_FUNCTIONS` | `HANA-PERF-001`, `HANA-PERF-002` |
| `DML_STATEMENTS_IN_LOOPS` | `HANA-PERF-005` |
| `USE_OF_DDL_STATEMENT`, `USE_OF_WITH_HINT_CLAUSE`, `COMMIT_OR_ROLLBACK_IN_DYNAMIC_SQL` | `HANA-PERF-006` |
| `ROW_COUNT_AFTER_SELECT`, `ROW_COUNT_AFTER_DYNAMIC_SQL` | `HANA-LINT-002` |
| `USE_OF_SELECT_IN_SCALAR_UDF` | `HANA-PERF-019` |
| `USE_OF_UNASSIGNED_SCALAR_VARIABLE` | `HANA-LINT-004` |
| `UNNECESSARY_VARIABLE` | `HANA-LINT-005`, `HANA-LINT-006` |

A native pragma also reads the extension's own `rule_ref`s (`@AnalyzerSuppress('HANA-PERF-004')`). The guides do not say how SAP HANA treats an argument outside its own rule names, so §5 never writes one.

---

## 5. QuickFixes

The code action provider offers these actions for every rule ID among the diagnostics under the cursor, once per rule ID, after the rule's own fixes. They are `quickfix` actions and never preferred.

| Title | Edit | Offered when |
| :--- | :--- | :--- |
| `Suppress <rule> on this line` | Inserts `<indent><open> hanasql-analyze-disable-next-line <rule><close><eol>` at the start of the line where the diagnostic starts. `<indent>` copies the line's leading whitespace, `<eol>` is the document's line break. When the line above is a comment that holds only a `disable-next-line` directive, ` <rule>` is appended to its list instead. | The family writes comments (§3.3) and the line starts in code: not inside a string, comment, tag, CDATA section or processing instruction, not on the line of an XML declaration, and not after a properties line that ends in `\`. |
| `Suppress <rule> in this file` | Inserts `<open> hanasql-analyze-disable-file <rule><close><eol>` at the start of the file, after a byte order mark, and in XML after the XML declaration (`<?xml ...?>`), on the next line. When the file already has a `disable-file` directive with a list, ` <rule>` is appended to the first one instead. | The family writes comments (§3.3). |
| `Turn off <rule> in workspace settings` | Runs `hanasql.analyze.turnOffRule` with the rule ID: sets `hanasql.analyze.rules["<rule>"]` to `"off"` in the workspace settings, keeping the other entries. Without an open folder, the title ends `in user settings` and the user settings are changed. | Always. |

`<open>` is `--` (SQL), `//` (C-like, JavaScript, XS Classic JSON), `<!--` (XML), `!` (CGUL) or `#` (Properties). In XML, `<close>` is a space followed by `-->`; everywhere else it is empty.

- **Before:**

  ```sql
  CREATE PROCEDURE "LIST_ORDERS" AS
  BEGIN
    SELECT * FROM "ORDERS";
  END;
  ```

- **After** (`Suppress HANA-PERF-004 on this line`):

  ```sql
  CREATE PROCEDURE "LIST_ORDERS" AS
  BEGIN
    -- hanasql-analyze-disable-next-line HANA-PERF-004
    SELECT * FROM "ORDERS";
  END;
  ```

- **After** (`Suppress HANA-PERF-004 in this file`):

  ```sql
  -- hanasql-analyze-disable-file HANA-PERF-004
  CREATE PROCEDURE "LIST_ORDERS" AS
  BEGIN
    SELECT * FROM "ORDERS";
  END;
  ```
