# Offline Syntax Error Diagnostics Specification (`HANA-SYN-*`)

**Status:** Draft (Pass 3 — Syntax Diagnostics)
**Target Platforms:** `[XSC]`, `[XSA]`, `[HDI]`, `[CLOUD]`
**Master Switch:** `hanasql.analyze.syntax` (boolean, default `true`)
**Suppression Support:** `hanasql-analyze-disable-next-line`, `hanasql-analyze-disable` ... `hanasql-analyze-enable` and `hanasql-analyze-disable-file` in the comments of each language, native `@AnalyzerSuppress(...)` / `@pushscope(...)` pragmas, and the `hanasql.analyze.rules` setting (`rule-suppression.md`)

---

## 1. Design Principles

1. **Zero False Positives Across Valid HANA Dialects:** Rules honor platform-specific syntax rules documented across the repository specs (`sql-sqlscript.md`, `json-formatting.md`, `hdb-classic-kv.md`, `cds.md`), including multiline SQL single-quoted strings `'...'`, JSONC comments (`//`, `/* */`), headerless HDI DDL root objects, SQL `CASE ... END` inside procedures, `.xssqlcc` omitted commas, `.hdbview` trailing statements without `;`, and `.hdbmigrationtable` `== version=...` section markers.
2. **Never Mask Format-Off Regions:** Formatting pragmas (`-- hanasql-format off` ... `-- hanasql-format on`) disable **formatting only**, not syntax checking. Lexers scan inside format-off regions identically to active regions.
3. **Resilient Recovery:** Syntax errors must never abort downstream semantic rules (security, performance, migration) when partial ASTs can still be recovered (especially in `json-parser.ts`).
4. **Anchored Keyword Spellchecks:** Typo diagnostics trigger **only** at unambiguous declaration/statement anchor positions (never inside identifier positions such as `SELECT FUNC FROM MY_TABLE`), eliminating false positives on domain column/table names.
5. **Keyed by Language, Not by Target Platform:** no `HANA-SYN-*` rule reads the target platform set (`sql-intellisense.md` §11). A platform difference in syntax is keyed by the language or suffix of the file (`HANA-SYN-004` on headerless HDI artifacts, Classic KV on `.hdbtable` / `.hdbview` content), so a single, mixed or detected set gives the same syntax diagnostics. In XSJS files, TypeScript's strict-mode errors depend on the set; they are not `HANA-SYN-*` rules (`xsjs-language-service.md` §3.1).
6. **Routine Bodies in Another Language Are Blanked, Not Lexed:** the body of a `LANGUAGE R` / `LANGUAGE RLANG` routine `[XSC]` `[XSA]` `[HDI]` is R and the body of a `LANGUAGE GRAPH` routine `[XSA]` `[HDI]` `[CLOUD]` is GraphScript. Before the SQL analyzers read a document (syntax, security, performance, lint, migration, style and naming rules, and the suppression directives), each such body is replaced by blanks: every character except a line break becomes a space (`maskForeignBodies`, `src/analyzer/foreign-bodies.ts`). The body is the formatter's span (`sql-formatting.md` §9.1): from the line after `BEGIN` to the line before the closing `END`, found with an R-aware scan for R; a one-line routine (`LANGUAGE RLANG AS BEGIN result <- input1; END;`) ends at its inline `END`. Offsets and line numbers stay the same, and the routine keeps its header, `BEGIN` and `END`, which are checked like any other routine. So the analyzers never read R or GraphScript as SQL (an apostrophe in an R comment, `# it's`, would otherwise open a string that hides the rest of the file), and the statements after the routine are checked as usual. A body without any closing `END` runs to the end of the text, which leaves its `BEGIN` unclosed (`HANA-SYN-020`).
7. **The `HANA_CLOUD` Macro `[CLOUD]`** (`sql-sqlscript.md` §4.18): the syntax rules read a text with `##ifdef HANA_CLOUD ... [##else ...] ##endif` twice, once as each platform reads it (`macroBranches`, `src/analyzer/macro-branches.ts`). In the first pass the macro lines and the branches after `##else` are blank, in the second the macro lines and the branches after `##ifdef`. Line breaks stay, so offsets and lines do not change. A mistake in a branch or outside the macro is reported once. Without `##else`, the second pass has nothing in place of the macro.
   - `##if` is read like `##ifdef`, and the words are not case-sensitive.
   - A text whose macro lines do not pair is read as it stands, without the consuming parsers (`HANA-SYN-042`): a nested macro, which SAP HANA does not support, a missing `##endif`, or a `##` word after other code on its line.
   > Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "HANA_CLOUD Macro" § Syntax, § Description

---

## 2. Rule Index

| Rule ID | Severity | Category | Target Languages / Extensions | Platform Scope | Summary |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `HANA-SYN-001` | `error` | `syntax` | SQL, SQLScript, CDS, Classic KV, `.xsodata`, Classic `.hdbrole`, `.hdbmigrationtable`, XML artifacts (`hana-xml.md` §1), CGUL (`.hdbtextrule`, `.hdbtextinclude`, `.hdbtextlexicon`), `.xsxmla` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Unterminated string literal, quoted identifier, or CDS expression bracket (`![...]`) |
| `HANA-SYN-002` | `error` | `syntax` | SQL, SQLScript, CDS, Classic KV, `.xsodata`, Classic `.hdbrole`, `.hdbmigrationtable`, XML artifacts (`hana-xml.md` §1), `.xsxmla` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Unterminated block comment (`/* ... */`, XML `<!-- ... -->`) |
| `HANA-SYN-003` | `error` | `syntax` | SQL, SQLScript, CDS, Classic KV, `.xsodata`, Classic `.hdbrole`, `.hdbmigrationtable`, XML artifacts (`hana-xml.md` §1), CGUL (`.hdbtextrule`, `.hdbtextinclude`, `.hdbtextlexicon`), `.xsxmla` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Unmatched or unclosed delimiter (`( )`, `[ ]`, `{ }`, CGUL `< >`), XML tag or element |
| `HANA-SYN-004` | `error` / `warning` | `syntax` | Headerless HDI SQL DDL artifacts (`.hdbtable`, `.hdbview`, `.hdbprocedure`, `.hdbfunction`, `.hdblibrary`, `.hdbtrigger`, etc.) | `[XSA]` `[HDI]` `[CLOUD]` | Wrong root declaration keyword, redundant leading `CREATE`, invalid `CREATE` object kind, or extra trailing top-level statements in single-object artifact (with QuickFixes) |
| `HANA-SYN-005` | `error` | `syntax` | SQL, SQLScript, CGUL `//` / `--` lines, headerless HDI DDL, `.hdbmigrationtable` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Invalid SQL character, unsupported `//` comment, unknown `@` pragma, or misplaced pragma scope (with QuickFix) |
| `HANA-SYN-006` | `error` / `warning` | `syntax` | SQL, SQLScript, headerless HDI DDL, `.hdbmigrationtable` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Missing whitespace between adjacent tokens (`123abc`, `1.5AS`, `"T"alias`, `'s'AS`) or undelimited object name containing `::` (with QuickFix) |
| `HANA-SYN-010` | `error` | `syntax` | The JSON / JSONC artifact languages (`JSON_ARTIFACT_LANGUAGES`) + HDI JSON `.hdbrole` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | JSON / JSONC syntax error (missing colon, missing comma, unexpected token, unclosed string/comment/container) |
| `HANA-SYN-011` | `error` | `syntax` | The JSON / JSONC artifact languages (`JSON_ARTIFACT_LANGUAGES`) + HDI JSON `.hdbrole` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Trailing comma in JSON / JSONC object or array (with QuickFix) |
| `HANA-SYN-012` | `error` | `syntax` | XML artifacts (`hana-xml.md` §1) | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Malformed XML attribute: missing `=`, unquoted value, or a character that cannot start an attribute name |
| `HANA-SYN-020` | `error` | `syntax` | SQL, `.hdbprocedure`, `.hdbfunction`, `.hdbtablefunction`, `.hdbtrigger`, `.hdbmigrationtable`, `.sqlscript` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Unmatched, mismatched, or unclosed SQLScript compound block (`BEGIN..END`, `IF..END IF`, `FOR..END FOR`, `LOOP..END LOOP`, `WHILE..END WHILE`, `CASE..END`), or a label of a block or loop (with QuickFix) |
| `HANA-SYN-021` | `error` | `syntax` | SQL, SQLScript, headerless HDI DDL (`hdbtable`, `hdbview`, `hdbfunction`, `hdbprocedure`, etc.), CDS (`hdbdd`, `hdbcds`), CGUL `#` directives, `.xsodata` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Misspelled declaration header or SQL clause keyword (e.g., `CREATE FUNC`, `RETUNS`, `LANUAGE`, `INVOKR`, `SELCT`, `WHRE`, `ENTIY`) or built-in data type (`INTEGR`, `NVARCHR(10)`) with QuickFix |
| `HANA-SYN-022` | `error` | `syntax` | Classic KV (`.hdbtable`, `.hdbview`, `.hdbti`, `.hdbschema`, `.hdbsequence`, `.hdbstructure`, etc.) | `[XSC]` | Malformed Classic Key-Value assignment (missing `=`, missing RHS value, or missing `,` in `[ ... ]` array) |
| `HANA-SYN-023` | `error` (`warning` for a column on its own line, SQL or CDS) | `syntax` | SQL, SQLScript, HDI DDL, Classic KV (lists, embedded SQL), CDS, `.hdbmigrationtable` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Missing `,` separator between parameters, table columns, `SELECT` list items, function arguments, or array elements (with QuickFix) |
| `HANA-SYN-024` | `error` | `syntax` | SQL, SQLScript, HDI DDL, `.hdbmigrationtable` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Missing, dangling, or consecutive operator in SQL expressions; consecutive / leading / trailing `,` (before `)`, `;`, or a clause keyword); stray `.` separators; `IN` list without `(`; repeated or conflicting modifier (`DISTINCT DISTINCT`, `ASC DESC`) (with QuickFix) |
| `HANA-SYN-025` | `error` | `syntax` | SQL, SQLScript, HDI DDL, `.hdbmigrationtable` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Incomplete/empty SQL clause (`SELECT FROM`, `WHERE AND`), missing table, cardinality or condition of a join (`JOIN WHERE`, `MANY TO JOIN u`, `JOIN u WHERE`), missing operand, list or query (`LIMIT;`, `UNION;`), missing fixed keyword (`RESET` without `BY`), DML statement without its set clause, value list, table or source (`UPDATE t SET;`, `VALUES 1, 2`, `DELETE FROM WHERE`, `MERGE INTO t ON`), SQLScript statement or routine parameter without its condition, loop variable, range, query, error code, cursor, `INTO` or type (`IF THEN`, `FOR i 1..3`, `DECLARE CURSOR c SELECT`, `FETCH c x`, `(IN a, ...)`), DDL statement without its name, a required keyword, its element or column list (`DROP TABLE;`, `a INT PRIMARY`, `CREATE VIEW v SELECT`, `CREATE INDEX i t (a)`, `GRANT SELECT ON t r`, `ALTER TABLE t ADD c INT`) or missing `;` between SQLScript statements inside `BEGIN ... END` or between top-level statements (with QuickFix) |
| `HANA-SYN-026` | `error` / `warning` | `syntax` | CDS (`.hdbdd`, `.hdbcds`) | `[XSC]` `[XSA]` `[HDI]` | Missing `:`, missing type, or missing `;` in CDS `entity`/`type` members and top-level `namespace`/`using` headers; select-list alias without `as` (`warning`, with QuickFix) |
| `HANA-SYN-027` | `error` | `syntax` | SQL, SQLScript, `.hdbprocedure`, `.hdbfunction`, `.hdbtablefunction`, `.hdbtrigger`, `.hdbview`, `.hdblibrary`, `.hdbprojectionview`, `.hdbmigrationtable` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Out-of-order or duplicate `SELECT` query clause (`FROM`, `WHERE`, `GROUP BY`, `HAVING`, `ORDER BY`, `LIMIT`, `OFFSET`, `INTO`, `WITH HINT`) |
| `HANA-SYN-028` | `error` / `warning` | `syntax` | SQL, SQLScript, `.hdbprocedure`, `.hdbfunction`, `.hdbtablefunction`, `.hdblibrary`, `.hdbtrigger`, `.hdbvirtualprocedure`, `.hdbvirtualfunction`, `.hdbmigrationtable` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Routine header clause placement/compatibility, `USING` library placement, default of an `OUT` / `INOUT` parameter, `CONSTANT` table variable without a value, `DECLARE` / `HANDLER` / executable ordering in compound blocks, handler scope conflicts, or unreachable statements |
| `HANA-SYN-029` | `error` / `warning` | `syntax` | SQL, SQLScript, `.hdbprocedure`, `.hdbfunction`, `.hdbtablefunction`, `.hdblibrary`, `.hdbtrigger`, `.hdbmigrationtable` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Context-sensitive SQL/SQLScript statement legality (`FUNCTION` / `READS SQL DATA` write/DDL/TCL restrictions, `DETERMINISTIC` builtins, `RETURN`, `BREAK`/`CONTINUE`, `RESIGNAL`, `SIGNAL` range, `AUTONOMOUS`/`PARALLEL`/`DO`, top-level imperatives, one table changed and used by two statements of a parallel block, a trigger that changes its subject table) |
| `HANA-SYN-040` | `error` | `syntax` | SQL, SQLScript, `.hdbprocedure`, `.hdbfunction`, `.hdbtablefunction`, `.hdbscalarfunction`, `.hdblibrary`, `.hdbtrigger`, `.hdbvirtualprocedure`, `.hdbvirtualfunction`, `.hdbmigrationtable` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Unconsumed token, malformed clause argument, or missing `AS` in a routine / library / trigger / `DO` header (consuming header parser, with QuickFix) |
| `HANA-SYN-041` | `error` | `syntax` | SQL, SQLScript, `.hdbprocedure`, `.hdbfunction`, `.hdbtablefunction`, `.hdbscalarfunction`, `.hdblibrary`, `.hdbtrigger`, `.hdbvirtualprocedure`, `.hdbvirtualfunction`, `.hdbmigrationtable` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Invalid top-level or block-level statement start (not a SQL / SQLScript starter, imperative assignment target, or library member), with scope-aware typo QuickFix |
| `HANA-SYN-044` | `warning` | `syntax` | SQL, SQLScript, headerless HDI DDL, Classic KV embedded SQL, `.hdbmigrationtable` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | `TOP` or `ORDER BY` in a correlated subquery (SAP HANA SQL error 309) |
| `HANA-SYN-045` | `error` | `syntax` | SQL, SQLScript, headerless HDI DDL, Classic KV embedded SQL, `.hdbmigrationtable` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Reserved word used as an unquoted name in a declaration (variable, cursor, condition, parameter, loop variable, column), with QuickFix |
| `HANA-SYN-046` | `error` | `syntax` | SQL, SQLScript, headerless HDI DDL, Classic KV embedded SQL, `.hdbmigrationtable` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Data type that SAP HANA does not have (`MONEY`, `UUID`) in a column definition, an inline `TABLE (...)` or `CAST` (SAP HANA SQL error 264) |
| `HANA-SYN-047` | `error` | `syntax` | `.xsodata` | `[XSC]` `[XSA]` | Block in the wrong place (`settings` or `annotations` inside of another block or before the service, `annotations` after `settings`), a second block of the same name, or a `;` without an entry (with QuickFixes) |
| `HANA-SYN-043` | `error` | `syntax` | SQL, SQLScript, `.hdbprocedure`, `.hdbfunction`, `.hdbtablefunction`, `.hdblibrary`, `.hdbtrigger` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Dynamic SQL binding error (`EXEC` / `EXECUTE IMMEDIATE`): mixed `?` and `:<var>` parameters, `?` vs `USING` count, unbound `:<var>`, a table variable in both `INTO` and `USING` |
| `HANA-SYN-042` | `error` | `syntax` | SQL, SQLScript, headerless HDI DDL (`.hdbview`, `.hdbtable`, `.hdbsequence`, ...), `.hdbmigrationtable` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Unconsumed token at a clause or expression boundary (double alias, adjacent operands, trailing garbage) found by the consuming clause and Pratt expression parsers; clause-keyword typos reported as `HANA-SYN-021` with QuickFix |
| `HANA-SYN-030` | `error` | `syntax` | `.xsjs`, `.xsjslib` | `[XSC]` `[XSA]` | Unterminated JS string literal (`'...'`, `"..."`), template literal (`` `...` ``), line regex literal, or block comment (`/* ... */`) |
| `HANA-SYN-031` | `error` | `syntax` | `.xsjs`, `.xsjslib` | `[XSC]` `[XSA]` | Unmatched or unclosed JS delimiter (`( )`, `[ ]`, `{ }`, template `${ }`) |
| `HANA-SYN-032` | `error` | `syntax` | `.xsjs`, `.xsjslib` | `[XSC]` `[XSA]` | Misspelled JS statement or declaration keyword at anchored token boundary (e.g., `FUNC foo()`) with QuickFix |
| `HANA-SYN-033` | `error` | `syntax` | `.xsjs`, `.xsjslib` | `[XSC]` `[XSA]` | Missing `,` separator in JS `[...]` array literal or call argument list `(a b)` (with QuickFix) |
| `HANA-SYN-034` | `error` | `syntax` | `.xsjs`, `.xsjslib` | `[XSC]` `[XSA]` | Missing, dangling, or consecutive binary operator in JS expressions |
| `HANA-SYN-035` | `error` | `syntax` | `.xsjs`, `.xsjslib` | `[XSC]` `[XSA]` `@sap/xsjs` | Top-level `import` / `export` declaration in the `xsjs` dialect (ES module syntax needs `@sap/async-xsjs`) |

### QuickFix Matrix

Every trigger of the `HANA-SYN-*` rules emitted on SQL / SQLScript `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`, with whether a QuickFix can be computed from the text alone:

- **deterministic:** one edit is right. It is offered as the preferred fix (`isPreferred: true`), so *Fix All* and `Ctrl+.` apply it.
- **ambiguous:** several edits are plausible. Each is offered with `isPreferred: false`, so the author picks one and nothing is applied automatically. No fix is offered when no edit is likely enough to suggest.
- **none:** the edit depends on intent the text does not show (where a literal ends, which operand is missing, which clause order was meant).

A fix never produces text that the analyzer or the formatter rejects. `test/quickfix.test.ts` applies every deterministic fix (and one example of each ambiguous kind) to a minimal snippet in `test/fixtures/quickfix/*.sql` (`conformance-harness.md` §2.3). It checks the result against the expected text, against the analyzer (zero syntax diagnostics) and against the formatter invariants. It also checks that every other preferred fix offered on the same snippet leaves no syntax diagnostic, and that each `@fix` / `@choice` case has a `deterministic` / `ambiguous` row here (and each `deterministic` rule has a case).

| Rule | Trigger | Availability | QuickFix (edit) | `isPreferred` |
| :--- | :--- | :--- | :--- | :--- |
| `HANA-SYN-001` | Unterminated string literal or quoted identifier | none | Where the literal was meant to end is unknown | — |
| `HANA-SYN-002` | Unterminated block comment | none | Where the comment was meant to end is unknown | — |
| `HANA-SYN-003` | Unclosed opener, stray or mismatched closer, missing `)` | none | The missing bracket's position is unknown; a missing `)` is placed where its group must end, which may be past where it was meant | — |
| `HANA-SYN-004` | Redundant `CREATE` / `CREATE OR REPLACE` in a headerless artifact | deterministic | `Remove leading 'CREATE'` / `Remove leading 'CREATE OR REPLACE'` | yes |
| `HANA-SYN-004` | Trailing statements after the single root object | deterministic | `Remove trailing statement(s)` (keeps comments after the last one) | yes |
| `HANA-SYN-004` | Wrong root keyword, invalid `CREATE` object kind | none | The intended artifact kind is unknown | — |
| `HANA-SYN-005` | `//` line comment | deterministic | `Replace '//' with '--'` | yes |
| `HANA-SYN-005` | Pair of typographic quotes or backticks on one line | deterministic | `Replace with ASCII '...'` (`‘ ’`) / `Replace with ASCII "..."` (`“ ”`, `` ` ``): both characters in one edit | yes |
| `HANA-SYN-005` | Dash `–` / `—` / minus sign `−` | deterministic | `Replace '–' (U+2013) with '-'` | yes |
| `HANA-SYN-005` | `~=` / `^=` | deterministic | `Replace '~=' with '!='` | yes |
| `HANA-SYN-005` | CGUL line starting with `//` or `--` | deterministic | `Replace '//' with '!'` / `Replace '--' with '!'` | yes |
| `HANA-SYN-005` | Pragma typo (`@AnalyzerSupress`) | deterministic | `Replace '@AnalyzerSupress' with '@AnalyzerSuppress'`, in the author's letter case | yes |
| `HANA-SYN-005` | Any other character (`&`, `\|`, `\`, `!`, `→`, `…`), a quote without a partner | ambiguous | `Remove '<char>'` (removing `&` from `a & b` leaves a valid but different `a b`) | no |
| `HANA-SYN-005` | Unknown pragma that is no typo | none | — | — |
| `HANA-SYN-005` | Pragma scope after a single pragma | deterministic | `Move single pragmas after the pragma scopes` (the whole run in one edit) | yes |
| `HANA-SYN-005` | Pragma scope in a parameter list or between `AS` and `BEGIN` | none | Which declarations the scope was meant to cover is unknown | — |
| `HANA-SYN-006` | Glued tokens (`42total`, `1.5AS`, `'s'AS`) | deterministic | `Insert space` | yes |
| `HANA-SYN-006` | Undelimited name containing `::` | deterministic | `Quote as "app.sales::orders"` | yes |
| `HANA-SYN-020` | Bare `END` while `IF` / `FOR` / `WHILE` / `LOOP` blocks are open | deterministic | `Insert 'END IF'` (one closer per open block, innermost first) before the `END`, on its own line at the opener's indentation | yes |
| `HANA-SYN-020` | `END <kind>` while blocks above an enclosing `<kind>` are open | deterministic | `Insert 'END IF'` for the blocks above it, before the closer | yes |
| `HANA-SYN-020` | `END <kind>` of the wrong kind, no enclosing `<kind>` | deterministic | `Replace 'END WHILE' with 'END IF'` | yes |
| `HANA-SYN-020` | Blocks still open at the end of the section | deterministic | `Insert 'END IF', 'END'`: closers appended after the last token, each on its own line at its opener's indentation | yes |
| `HANA-SYN-020` | Stray `END` / `END <kind>` without an opener; an open `CASE` among the blocks | none | — | — |
| `HANA-SYN-020` | Label of a block or loop, before it, after its `END`, or both | deterministic | `Remove label 'lbl'` (both places in one edit) | yes |
| `HANA-SYN-021` | Misspelled keyword at any anchored slot: `CREATE` / `ALTER` / `DROP` object kind, headerless root, routine header, statement start, query clause boundaries, `AND` / `OR` in a condition, `INSERT INTO`, `VALUES`, `UPDATE ... SET`, hierarchy clauses and options, column attributes, built-in data types in a type position (`INTEGR`), `TO` of a `GRANT` | deterministic | `Replace '<typo>' with '<KEYWORD>'` | yes |
| `HANA-SYN-023` | Missing `,` between list items | deterministic | `Insert ','` after the previous item | yes |
| `HANA-SYN-023` | Bare column whose implicit alias starts a new line (`warning`) | deterministic | `Insert ','` (preferred); `Insert 'AS'` also offered | yes / no |
| `HANA-SYN-024` | Trailing `,` before `)`, `;` or a clause keyword | deterministic | `Remove trailing ','` | yes |
| `HANA-SYN-024` | Consecutive `,` / leading `,` after `(` | deterministic | `Remove extra ','` / `Remove leading ','` | yes |
| `HANA-SYN-024` | Stray `.` | deterministic | `Remove '.'` | yes |
| `HANA-SYN-024` | The same operator twice (`= =`) | deterministic | `Remove duplicate '='` | yes |
| `HANA-SYN-024` | `c:ISCLOSED` on a declared cursor | deterministic | `Replace ':' with '::'` | yes |
| `HANA-SYN-024` | `IN` followed by a value list without `(`, ending at a clause word, `;` or the statement end | deterministic | `Enclose the IN list in parentheses` | yes |
| `HANA-SYN-024` | The same modifier twice (`DISTINCT DISTINCT`, `DESC DESC`) | deterministic | `Remove duplicate 'DISTINCT'` (the second word) | yes |
| `HANA-SYN-024` | Conflicting modifiers (`DISTINCT ALL`, `ASC DESC`) | ambiguous | `Remove 'DESC'` (the second word) | no |
| `HANA-SYN-024` | Two different operators (`* /`) | ambiguous | `Remove '*'`, `Remove '/'` | no |
| `HANA-SYN-024` | Missing operator, dangling or leading operator, glued dot run (`a...b`) | none | The missing operand or operator is unknown | — |
| `HANA-SYN-025` | Missing `;` between statements in `BEGIN ... END`, between top-level statements, or before a statement that a committed slot read as its keyword (`CREATE USERGROUP g` + newline + `DROP USERGROUP g`) | deterministic | `Insert ';'` after the previous statement | yes |
| `HANA-SYN-025` | Missing keyword of a committed slot with one continuation (`RESET` without `BY`, `START 1`, a join without `ON`, a `MERGE INTO` source without the `ON` of the statement, a join cardinality without `TO` or `JOIN`, `WITH c (SELECT ...)`, `CAST(a INT)`) | deterministic | `Insert 'BY'` after the committing word | yes |
| `HANA-SYN-025` | A `,` of a `FROM` clause before a clause or join word (`FROM a, WHERE`, `HANA-SYN-025` item 7) | deterministic | `Remove trailing ','` | yes |
| `HANA-SYN-025` | `UPDATE <target> <column> =` without `SET`; a value group after an `INSERT` target or column list without `VALUES` (`HANA-SYN-025` item 8) | deterministic | `Insert 'SET'`, `Insert 'VALUES'` | yes |
| `HANA-SYN-025` | `VALUES` followed by a value list without `(`, ending at a clause word, `;` or the statement end | deterministic | `Enclose the VALUES list in parentheses` | yes |
| `HANA-SYN-025` | A cursor declaration followed by its query without `FOR`; `FETCH <cursor>` followed by a variable without `INTO`; `FOR <v>` followed by a range without `IN`, or by a cursor name without `AS` (`HANA-SYN-025` item 9) | deterministic | `Insert 'FOR'`, `Insert 'INTO'`, `Insert 'IN'`, `Insert 'AS'` | yes |
| `HANA-SYN-025` | An `IF` / `ELSEIF` / `WHILE` condition or a `FOR` loop header without `THEN` / `DO` before its body (`HANA-SYN-025` item 9); a `CASE` expression branch without `THEN` or `WHEN`; a `MERGE` branch without `WHEN` or `THEN` (`HANA-SYN-025` item 8) | deterministic | `Insert 'THEN'`, `Insert 'DO'` after the condition or header; `Insert 'WHEN'` before the branch | yes |
| `HANA-SYN-025` | `PRIMARY` of a column definition without `KEY`; `FOREIGN KEY (<columns>)` without `REFERENCES`; a view name before its query without `AS`; an index name without `ON`; `GRANT ... ON <object> <grantee>` without `TO`, `REVOKE ... ON <object> <grantee>` without `FROM`; an object privilege before its object without `ON` (`HANA-SYN-025` item 10) | deterministic | `Insert 'KEY'`, `Insert 'REFERENCES'`, `Insert 'AS'`, `Insert 'ON'`, `Insert 'TO'`, `Insert 'FROM'` | yes |
| `HANA-SYN-025` | `ALTER TABLE <t> ADD` followed by column definitions without `(`, up to the statement end (`HANA-SYN-025` item 10) | deterministic | `Enclose the column definitions in parentheses` | yes |
| `HANA-SYN-025` | `NOT` of a column definition without `NULL` / `HIDDEN` | deterministic | `Insert 'NULL'` (preferred: a column is far more often not nullable than not hidden); `Insert 'HIDDEN'` also offered | yes / no |
| `HANA-SYN-025` | `DECLARE HANDLER FOR ...` without `EXIT` / `CONTINUE` | deterministic | `Insert 'EXIT'` (preferred: an exit handler leaves the block); `Insert 'CONTINUE'` also offered | yes / no |
| `HANA-SYN-025` | Missing keyword of a committed slot with a closed choice (`NO` without `MAXVALUE` / `MINVALUE` / `CYCLE` / `CACHE`, `NULLS` without `FIRST` / `LAST`, a join cardinality without its second side) | ambiguous | `Insert 'MAXVALUE'`, `Insert 'MINVALUE'`, ... (each choice) | no |
| `HANA-SYN-025` | Incomplete clause (`SELECT FROM`, `WHERE;`), missing table after `JOIN`, missing join condition, operand, list or query (`ON WHERE`, `NOT;`, `LIMIT;`, `ORDER BY;`, `UNION;`, `()`, `OVER FROM`), missing clause of a headerless artifact, missing sequence option value or `RESET BY` subquery, missing data type of a `DECLARE`, missing handler condition, error code or handler statement, `SIGNAL` without a condition name or `SQL_ERROR_CODE <n>`, `SQL_ERROR_CODE` of a `SIGNAL` / `RESIGNAL` without an error code, an `UPDATE` without an assignment after `SET` or without a set clause, `VALUES` without a list, an `INSERT` column list without values, a DML statement without its table, a `MERGE INTO` without `USING`, without a source after it or without a condition after `ON`, an `IF` / `ELSEIF` / `WHILE` without a condition, a `FOR` loop without its variable, range, `..`, bound or cursor, a `DEFAULT` without a value, a condition declaration without `SQL_ERROR_CODE <n>` or its number, a cursor declaration without its query, `OPEN` / `FETCH` / `CLOSE` without a cursor, `FETCH ... INTO` without a variable, a routine parameter without a type, a table type without columns, a DDL statement without its name, an empty element or column list, a data type with `()`, a column `DEFAULT` without a value, a view without its query, an index without its column list, a `GRANT ... ON <object>` without `TO <grantee>` | none | The missing content is unknown | — |
| `HANA-SYN-027` | Out-of-order or duplicate query clause | none | Moving a clause or merging two `WHERE`s with `AND` can change the meaning (operator precedence) | — |
| `HANA-SYN-028` | Header clause after `AS` (`AS READS SQL DATA BEGIN`) | deterministic | `Move 'READS SQL DATA' before 'AS'` | yes |
| `HANA-SYN-028` | Exact duplicate header clause | deterministic | `Remove duplicate 'SQL SECURITY'` (the second occurrence) | yes |
| `HANA-SYN-028` | Conflicting duplicate header clause (`SQL SECURITY INVOKER ... DEFINER`) | ambiguous | `Remove duplicate '<clause>'` | no |
| `HANA-SYN-028` | `DECLARE` after executable statements or after handlers; `DECLARE ... HANDLER` after executable statements | deterministic | `Move declaration before the executable statements` / `... before the handlers`, at the target's indentation. Preferred only when the declaration reads no variable and its initializer holds only literals | yes |
| `HANA-SYN-028` | The same, with a variable read or a non-literal initializer (`DECLARE v INT = :a;`) | ambiguous | Same move; the moved initializer would run before the statements that set its inputs | no |
| `HANA-SYN-028` | Library variable after member procedures / functions | ambiguous | `Move declaration before first member` (`refactor`) | no |
| `HANA-SYN-028` | Library variable initializer without `CONSTANT` | deterministic | `Add 'CONSTANT'` | yes |
| `HANA-SYN-028` | `RETURNS` placement, block modifier in a header, parameter mode / clause compatibility, a default of an `OUT` / `INOUT` parameter, a `CONSTANT` table variable without a value, `USING` placement, handler conflicts, unreachable statement | none | — | — |
| `HANA-SYN-029` | Library member without `PUBLIC` / `PRIVATE` | deterministic | `Add 'PRIVATE'` (preferred), `Add 'PUBLIC'` | yes / no |
| `HANA-SYN-029` | Every other context rule (read-only routines, `RETURN`, `BREAK`, `SIGNAL` range, test annotations, ...) | none | The fix is a design change | — |
| `HANA-SYN-040` | Missing `AS` before `BEGIN` / `HEADER ONLY` | deterministic | `Insert 'AS'` | yes |
| `HANA-SYN-040` | Empty closed-choice argument (`SQL SECURITY AS`, `AUTOCOMMIT DDL;`) | ambiguous | `Insert 'DEFINER'`, `Insert 'INVOKER'` (each choice) | no |
| `HANA-SYN-040` | Unconsumed token, other malformed argument | none | — | — |
| `HANA-SYN-041` | Invalid statement start that is no typo | none | — | — |
| `HANA-SYN-042` | `EXECUTE` without `IMMEDIATE` | deterministic | `Insert 'IMMEDIATE'` | yes |
| `HANA-SYN-042` | `WHERE CURRENT <cursor>` without `OF` | deterministic | `Insert 'OF'` | yes |
| `HANA-SYN-042` | `SIGNAL` / `RESIGNAL ... SET MESSAGE_TEXT <message>` without `=` | deterministic | `Insert '='` | yes |
| `HANA-SYN-042` | Anonymization algorithm string close to a valid name (`'K-ANONIMITY'`, `'DIFFERENTIAL-PRIVACY'`) | deterministic | `Replace ''K-ANONIMITY'' with ''K-ANONYMITY''` | yes |
| `HANA-SYN-042` | Unknown anonymization algorithm with no close name, `OR REPLACE` with `WITH ANONYMIZATION`, view `PARAMETERS` after `COLUMN` | none | — | — |
| `HANA-SYN-042` | Double alias, adjacent operands, trailing token, dynamic SQL clause errors | none | — | — |
| `HANA-SYN-043` | Dynamic SQL binding errors | none | — | — |
| `HANA-SYN-044` | `TOP` or `ORDER BY` in a correlated subquery | none | The rewrite (`ROW_NUMBER()` in a derived table, or an aggregate) depends on the query | — |
| `HANA-SYN-045` | Reserved word as an unquoted declared name | deterministic | `Quote as "WHERE"`: the word in upper case between double quotes, the name SAP HANA would give the unquoted word | yes |
| `HANA-SYN-046` | Type of another database with exactly one counterpart (`INT8`, `IMAGE`), without arguments | deterministic | `Replace 'INT8' with 'BIGINT'` | yes |
| `HANA-SYN-046` | Any other unknown data type | none | The replacement depends on the values | — |

---

## 3. Detailed Rule Specifications
8. **A Lone `\r` Ends a Line:** a carriage return without a line feed is a line break, as in the editor. The rules read a text in which each one is a `\n`, so a `//` or `--` comment ends there and no offset changes (`analyzeDocument`, `src/analyzer/dispatch.ts`).

### `HANA-SYN-001` — Unterminated String, Quoted Identifier, or CDS Expression
- **Severity:** `error`
- **Target Extensions:** All SQL / SQLScript languages, CDS (`.hdbdd`, `.hdbcds`), Classic KV (`.hdbtable`, `.hdbview`, `.hdbti`, `.hdbschema`, `.hdbsequence`, `.hdbstructure`, `.hdbtid`, `.hdbtim`, `.xshttpdest`), `.xsodata`, Classic `.hdbrole`, `.hdbmigrationtable`.
- **Lexical Trigger:**
  - Single-quoted string `'...'` reaching EOF without a closing unescaped `'`.
    - Escaping rule: in SQL/SQLScript/CDS/XSODATA, `''` (and `\'` when applicable in KV/CDS) escapes an interior quote; multiline `'...'` strings are valid in SQL/SQLScript/HDI DDL. In Classic KV strings inside `schemaName = "..."`, `\"` and `\\` are backslash escapes.
  - Double-quoted identifier `"..."` reaching unescaped newline (`\r`/`\n`) or EOF without a closing `"` in SQL/SQLScript, CDS, `.xsodata`, and Classic `.hdbrole` (Classic KV `"..."` retains multiline allowance for embedded `query`/`sql` SQL blocks).
    - **A name that ends with a line break:** `"Quantity (Unit)` + newline + `"`: the closing `"` is the first character after the blanks of the next line (or the one after it), and no letter, digit, `_` or `"` follows it. The name is closed there.
    - **Same-Line Quote-Chain Localization:** When a missing opening or closing `"` causes parity inversion with a sibling quoted identifier on the same line (e.g., `"NAME AS "ITEM_NAME",` or `NAME" AS "ITEM_NAME",`), the tokenizer stops at EOL so downstream lines stay intact, and diagnostic span resolution walks backward across the zero-whitespace word/identifier chain (`wsBefore === false`) on that line to highlight the exact broken identifier token instead of blaming a distant identifier lines below.
  - CDS raw SQL expression bracket `![...]` reaching EOF without matching `]`. Its content is a CAP delimited identifier (`![PurchaseOrderId]`), not SQL: quotes and parentheses inside it are ordinary characters and are not checked.
  - **Classic KV value strings `[XSC]`** (`hdb-classic-kv.md` §4.3): only embedded SQL (`query`, `reset_by`) may span lines. Any other `"..."` value whose text runs into a following `<key> =` line has lost its closing quote (`schema = "S;` + newline + `query = "..."`): it is reported (`Unterminated string: the value of 'schema' runs into the next line.`) and cut at its line, so the next entry is scanned normally.
  - **Unescaped `"` inside embedded SQL `[XSC]`:** `query = "SELECT "ID" FROM T";` closes the KV string early. When more tokens follow the closing quote on the same line (other than `;` or a `<key> =`), the quote is reported (`Unescaped '"' ends the value of 'query' early. ...`). QuickFix `Escape the inner '"' quotes` when the value ends in `";` on that line. The value is then not analyzed as SQL.
  - **Recovery after an unclosed string (non-SQL scanners: CDS, Classic KV, `.xsodata`, Classic `.hdbrole`):** a string that reaches EOF is cut at the end of its first line, so the braces after it are still matched. When it does not span lines, the brackets opened before it are not reported as unclosed (they were closed inside the swallowed text). No cascading `HANA-SYN-003` on the enclosing `{`.
  - **Classic `.hdbrole` catalog names `[XSC]`:** `catalog sql object "SCHEMA"."NAME"` names are SQL delimited identifiers. Inside `"..."`, `""` is an escaped quote and a backslash is an ordinary character (`"C:\TEMP\"` is closed by its last `"`). A name still ends at the end of its line.
  - **XML artifacts** (`hana-xml.md` §5): an attribute value whose closing quote is missing, and an unterminated `<![CDATA[`. A `<` ends an open attribute value (XML 1.0 never allows `<` in a value), so the value is reported from its opening quote to the end of its line and parsing resumes at the `<`. Messages: `Unterminated attribute value in '<tag>'.`, `Unterminated CDATA section.`
  - **CGUL** (`cgul-text-analysis.md` §2): `"..."` strings with backslash escapes, ending at the end of the line. `'` is an ordinary character (`<n't>`, `<it's>`), and an unescaped `!` starts a comment to the end of the line. Brackets opened earlier on the line of an unterminated string are not reported as unclosed.
  - **`.xsxmla` `[XSC]`:** `"..."` names end at the end of their line (same scanner as `.xsodata`).
- **Diagnostic Span & Message:** Spans the broken identifier / unclosed token head on the offending line; message: `"Unterminated string literal."`, `"Unterminated quoted identifier."`, or `"Unterminated CDS expression literal '![...]'."`
- **Platform Notes:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` Apply identically; `.hdbmigrationtable` splits sections at `^\s*==\s*(?:version|dev-version|migration)\s*=` before scanning each SQL section independently.

### `HANA-SYN-002` — Unterminated Block Comment
- **Severity:** `error`
- **Target Extensions:** Same as `HANA-SYN-001`.
- **Lexical Trigger:** An opening `/*` token not inside a string literal or line comment (`--` / `//`) reaches EOF before encountering `*/`.
- **Diagnostic Span & Message:** Spans the opening `/*` (`2` chars); message: `"Unterminated block comment '/*'."`
- **XML artifacts:** an unterminated `<!--` (span: the 4-character opener; message `Unterminated XML comment.`). It swallows the rest of the file, so the elements still open are not also reported (`HANA-SYN-003`).

### `HANA-SYN-003` — Unmatched or Unclosed Delimiter
- **Severity:** `error`
- **Target Extensions:** Same as `HANA-SYN-001`.
- **Lexical Trigger:** While scanning non-comment, non-string tokens in order:
  - Fast path validates `( )`, `[ ]`, and `{ }` strictly in O(N). When an imbalance or mismatch occurs:
    - **Statement & Boundary Fencing:** SQL/SQLScript treats statement `;` as a hard delimiter fence so an unclosed `(` or `[` in one statement never pairs with a `)` or `]` in a later statement. A SQL/SQLScript `(` also pays a penalty for pairing with a `)` past a token that ends its group (*Missing `)`* item 1 below): `SUM(a AS total FROM t GROUP BY b)` leaves `SUM(` open, not the `(` around the query, and `DECIMAL(3, 2, IN b ...)` leaves `DECIMAL(` open, not the parameter list.
    - **Indentation- & Nesting-Aware Blame Localization:** Collapses same-line tight pairs first, then runs minimum-cost non-crossing bracket alignment across the unbalanced region using line indentation and opener/closer line-boundary symmetry (`O.isLineEnd` / `C.isLineStart`). Removing an inner `)` or `(` inside an outer pair (e.g. `DECIMAL(3, 2` or `DECIMAL3, 2)` inside `FUNCTION ... (\n    ...\n)`) pairs the outer `(`..`)` at matching indent `0` and pinpoints the exact inner missing bracket instead of falsely blaming the outer declaration line `1` or closing line `4`.
    - **Resilient Recovery:** Resolved unclosed/unmatched delimiter offsets are excluded from downstream paren depth tracking (`HANA-SYN-023`) so one missing bracket does not cascade bogus missing-comma diagnostics across subsequent declarations.
    - **`SQL FUNCTION` blocks** (`sql-sqlscript.md` §4.1b): the statements between the `BEGIN` and the `END` of the block are analyzed apart from the query around it. A `;` of the block fences only the brackets of the block, so a block may stand in a subquery in parentheses, and a missing `)` in the query or in the block is reported where it is missing.
    - Exception: `#[...]` attribute annotations in SQLScript and `[0..*]`/`[1..1]` multiplicity in CDS use balanced `[` and `]` and pass cleanly.
    - **Classic KV `;` fence `[XSC]`:** a `;` directly inside `[ ... ]` or `( ... )` ends the entry, so `depends_on = ["T1";` reports one unclosed `[` instead of pairing it with the `]` of a later entry. A `;` inside `{ ... }` (column / index objects) is the normal entry terminator and is not a fence.
- **Diagnostic Span & Message:**
  - Stray/mismatched closer: `"Unexpected closing delimiter ')'. Expected ']'."` or `"Unmatched closing delimiter ')'."`
  - Unclosed opener: `"Unclosed delimiter '('."`
- **Missing `)` (SQL / SQLScript):** when the only lexical error of a section is one unclosed `(` (no other delimiter, string or comment error), the diagnostic names the place where its `)` is missing.
  1. **Group end** (an `SQL FUNCTION` block that starts in the group is one part of it, and none of its tokens ends the group): the first token after the `(` that ends its group: a token at or past the enclosing closer the bracket alignment matched, a `)` at the group's depth, or at that depth, outside a `CASE ... END` the group holds:
     - in every group: `;`, `BEGIN`, `THEN`, `DO`, a word of catalog role `block-stop` (not the `END` of `AS ROW END`), and an `AND` or `OR` that starts a line left of the `(` (the layout puts it in the condition around the group: `WHERE NOT EXISTS (SELECT ... WHERE x.a = t.a` + newline + `  AND b > 1`; an `AND` indented under the subquery stays in it);
     - the arguments of a call that is the lower bound of `BETWEEN` (`BETWEEN <name> (`): an `AND`, unless a `BETWEEN` of the group's own precedes it (`c BETWEEN ADD_DAYS(d, -30 AND d`);
     - a routine's parameter list (`PROCEDURE | FUNCTION <name> (`, `DO (`) and `RETURNS TABLE (`: a word of catalog role `routine-clause-starter` (`LANGUAGE`, `SQL`, `READS`, `RETURNS`, `AS`, ...; `DEFAULT` only before `SCHEMA`, since a parameter takes a `DEFAULT` value);
     - a table type's column list (`TABLE (`): the same, and a `,` before a word of catalog role `param-mode` (`IN`, `OUT`, `INOUT`);
     - a table element list (`CREATE [OR REPLACE] [<table_type>] TABLE <name> (`): a word of catalog role `table-option-starter` (`PARTITION`, `UNLOAD`, `SERIES`, `GROUP`, `REPLICA`, ...: the first words of the table options after the list that start no column attribute or constraint inside it) after a token other than `,` or `(` (`(a INT, b INT` + newline + `PARTITION BY HASH (a) PARTITIONS 4;`). A column may take such a word as its name, but only at the start of an element;
     - the arguments of a type of catalog role `type-with-args` right before the `(` (`NVARCHAR(`): any token but a number, a `,` or a word of catalog role `type-length-unit`;
     - a subquery (`(SELECT`, `(WITH`): a `SELECT` after a token other than `(`, `)` or a set operator (with its `ALL` / `DISTINCT`); the source query of a hierarchy function (`SOURCE (SELECT`) also at a word of catalog role `hierarchy-clause` that no query takes (not of role `query-clause` or `join-starter`) after a token other than `,`, `(` or `.` (`SOURCE (SELECT ... FROM edges SIBLING ORDER BY ord)`: `SIBLING` could name `edges`, but the hierarchy clause is the likely reading);
     - the arguments of a built-in function of `builtin-functions.json` without clause syntax (no catalog role `special-call`, `clause-syntax-call` or `json-clause-function`): `AS`, `FROM` and a word of catalog role `expr-clause-terminator` without role `call-infix-or-clause`, never the first token after the `(` nor a word right before `(` (a call: `LEFT(`); for a function of catalog role `regexpr-clause-call`, not its clause words (catalog role `regexpr-clause`: `FROM`, `WITH`, ...). `CAST(`: its second `AS`.

     A group never ends in a `,`: when a `,` precedes the group end, the group ends before the `,`.
  2. **Placement:** the section is analyzed again with a `)` before the group end (and a space when a word or literal follows). The first diagnostic of that analysis after the `(`, up to the group end, starts at the token the `)` is missing before; without one, that token is the group end. This diagnostic and the later ones up to the group end are dropped: they read the tokens after the missing `)` as part of the group. The other diagnostics of the second analysis are reported, at their places in the text.
  3. **Diagnostic:** `HANA-SYN-003` on that token, `Missing ')' before 'LANGUAGE' to close '('.`; with no token left, on the `(`: `Missing ')' at the end of the text to close '('.`. No QuickFix: tokens after the missing `)` can also continue the group (`f(a, b, c FROM t` with the `)` meant after `b`; an `AND` indented under the subquery it does not belong to), so the place found is the last one the group allows, not always the one meant.
  4. When the second analysis still has a `HANA-SYN-001`, `HANA-SYN-002` or `HANA-SYN-003` error, the `(` is reported as an unclosed opener (`Unclosed delimiter '('.`), and the section is checked as any section with a `HANA-SYN-003` error.
- **CGUL** (`.hdbtextrule`, `.hdbtextinclude`, `.hdbtextlexicon`): `( )` and `{ }` use the delimiter analysis above. `<...>` tokens and `[...]` character classes / expression markers (`[SN]`, `[OD name="x"]`) are single-line atoms: an opener without a closer on its line is `Unclosed delimiter '<'.` / `'['.`, and a stray closer is `Unmatched closing delimiter '>'.` / `']'.`. `=>` and `->` are not closers. Tokens and brackets do not nest: a second `<` inside a token, or a second unescaped `[` inside `[...]`, leaves the first one unclosed, and so does an unescaped `!` inside a token (it starts a comment). The content of `[...]` is otherwise literal (`[(<{]` is valid).
- **`.xsxmla` `[XSC]`:** `( )`, `[ ]`, `{ }` of the service block (`service namespace "..." { ... }`).
- **XML artifacts** (`hana-xml.md` §5), span in brackets:
  - `Unterminated opening tag '<name'.` (`<name`): a start tag without `>`. A `<` outside quotes ends it, and parsing resumes there. The element is kept and closes silently at its own end tag or at its parent's end tag, because it may have been an empty element.
  - `Unterminated closing tag '</name'.` (`</name`), `Unterminated XML processing instruction.` (`<?`), `Unterminated XML declaration.` (`<!`).
  - `Mismatched closing tag '</b>' (expected '</a>').` (the end tag): the matching ancestor, if any, is closed with it.
  - `Unexpected closing tag '</a>'.` (the end tag) with nothing open.
  - `Unclosed XML element '<a>'.` (the start tag) at the end of the file, unless an unterminated comment, CDATA section, PI, declaration or attribute value swallowed the rest.
  - Calculation views (`.calculationview`, `.hdbcalculationview`) report the same parser errors as `HANA-LINT-101` (`calculationview-schema.md` §5) instead.

---

### `HANA-SYN-004` — Invalid HDI Artifact Root or Multiple Top-Level Statements

> Source: `docs/specs/grammars/sql-sqlscript.md` (§5 HDI Headerless Artifacts), SAP HANA SQLScript Reference for SAP HANA Platform, "Logic Container"

- **Platform:** `[XSA]` `[HDI]` `[CLOUD]`
- **Applies To:** Headerless HDI DDL artifact languages in `HDI_ROOT_TARGETS` (`hdbprocedure`, `hdbfunction`, `hdbtablefunction`, `hdbscalarfunction`, `hdblibrary`, `hdbtrigger`, `hdbtable`, `hdbstructure`, `hdbtabletype`, `hdbview`, `hdbsequence`, `hdbindex`, `hdbfulltextindex`, `hdbconstraint`, `hdbvirtualtable`, `hdbprojectionview`, `hdbstructuredprivilege`, `hdbstructuredfilter`, `hdbresultcache`, `hdbstatistics`, `hdbsystemversioning`, `hdbapplicationtime`, `hdbschedulerjob`, `hdbremotetablereplica`, `hdbfabricvirtualtable`, `hdbdropcreatetable`, `hdbgraphworkspace`, `hdbvirtualprocedure`, `hdbvirtualfunction`).
- **Severity:** `error` (`warning` for redundant leading `CREATE` / `CREATE OR REPLACE`)
- **Category:** `syntax`
- **Conditions:**
  1. **Root Declaration Mismatch (`error`) & Redundant `CREATE` (`warning`):**
     - When an HDI SQL DDL artifact starts with a non-typo keyword that is not in `HDI_ROOT_TARGETS[languageId]` (e.g., `SELECT`, `DROP`, `INSERT`, or `VIEW` at root of `.hdbprocedure`; `PROCEDURE` at root of `.hdbfunction`), report an unexpected root declaration (`error`, no QuickFix) instead of falling back to generic SQL. (Keyword typos within Damerau-Levenshtein distance `<= 2` continue to report `HANA-SYN-021` with QuickFix.)
     - When `CREATE [OR REPLACE] <object>` is used in an HDI artifact, `<object>` must match `HDI_ROOT_TARGETS[languageId]` (excluding `'CREATE'`); wrong object kinds emit `error` without a QuickFix, whereas a redundant `CREATE` / `CREATE OR REPLACE` prefix in front of an allowed headerless root keyword emits a `warning` with a preferred QuickFix (`Remove leading 'CREATE'` / `Remove leading 'CREATE OR REPLACE'`).
     - A `.hdbdropcreatetable` starts like a `.hdbtable` (`GLOBAL TEMPORARY COLUMN TABLE ...`): both have the syntax of `CREATE TABLE` without `CREATE` (SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "Tables (.hdbtable and .hdbdropcreatetable)").
     - Classic KV dual-mode artifacts (`table.schemaName = ...`), `.hdbmigrationtable`, `.sql`, and `.hanasql` are excluded.
  2. **Single-Object Artifact Enforcement (`error`):**
     - Every HDI DDL artifact except `.hdbdropcreatetable` defines a single design-time object. Top-level non-comment statements appearing after the root definition completes (after the root `BEGIN ... END` closes for procedural/library/trigger artifacts, or after the top-level `;` for DDL artifacts, excluding header `AS USING ...;` and the declarations between `AS` and `BEGIN`) emit one aggregated diagnostic spanning from the first trailing token through the last non-comment trailing token (reporting the count when multiple trailing statements are present), with a preferred QuickFix (`Remove trailing statement` / `Remove trailing statements`) that removes trailing content after the root declaration while preserving comments after the last trailing token.
- **Diagnostic Examples:**
  - `Unexpected 'SELECT' at root of '.hdbprocedure' artifact; expected PROCEDURE / CREATE.`
  - `Object type 'VIEW' is not valid at root of '.hdbprocedure' artifact; expected PROCEDURE.`
  - `Headerless '.hdbprocedure' artifact should omit leading 'CREATE'.`
  - `Only one top-level declaration is allowed in '.hdbprocedure'; unexpected trailing statement 'SELECT'.`
  - `Only one top-level declaration is allowed in '.hdbview'; found 3 unexpected trailing statements.`

---

### `HANA-SYN-005` — Invalid SQL Character, `//` Comment, Unknown or Misplaced Pragma

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Introduction to SQL" § Comments, "Introduction to SQL" § Identifiers
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "SQLScript Pragmas" § Syntax, § Semantics, § Limitations; SAP HANA Cloud, SAP HANA SQLScript Reference, "SQLScript Pragmas" (item 5)
> Source: `docs/specs/grammars/sql-sqlscript.md` §2 (Lexical Tokens, Character Set & Token Separation)

- **Severity:** `error`
- **Platform Scope:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
- **Target Extensions:** All SQL / SQLScript languages (`.sql`, `.hdbprocedure`, `.hdbfunction`, `.hdbtablefunction`, `.hdbscalarfunction`, `.hdblibrary`, `.hdbtrigger`, headerless HDI DDL, `.hdbmigrationtable` per section). Not applied inside `LANGUAGE R` / `RLANG` / `GRAPH` bodies.
- **Lexical Trigger** (outside string literals, quoted identifiers, and comments; `-- hanasql-format off` regions are still checked):
  1. **`//` line comment:** SQL and SQLScript only define `--` and `/* ... */` comments. The scanner still recognizes `//` up to end of line so that a stray quote inside it (`// it's`) cannot swallow the rest of the file, but every such comment is reported.
  2. **Character outside the SQL lexical grammar** (tokenizer `other` token): `&`, single `|`, `\`, `` ` ``, single `!`, `~`, `^` (SAP HANA has no `~=` / `^=` operators; the SQL Reference defines only `=`, `>`, `<`, `>=`, `<=`, `!=`, `<>`), typographic quotes (`‘ ’ “ ”`), dashes (`–`), arrows (`→`), ellipsis (`…`), and any other non-ASCII symbol. `!=` and `||` are valid operators.
  3. **CGUL `//` / `--` line** (`.hdbtextrule`, `.hdbtextinclude`, `.hdbtextlexicon`, `cgul-text-analysis.md` §2): CGUL comments start with `!`. `//` or `--` as the first characters of a line was meant as a comment, and CGUL reads it as pattern text. Message `'//' does not start a comment in CGUL; comments start with '!'.` (span: the two characters), QuickFix `Replace '//' with '!'`. The rest of the line is skipped. Inside a line, `/` and `-` are ordinary pattern characters and are not reported.
  4. **Unknown `@` pragma:** `@<name>` where `<name>` is not a SQLScript compiler pragma or `SQLSCRIPT_TEST` annotation (`AnalyzerSuppress`, `pushscope`, `popscope`, `Test`, `TestSetUp`, `TestTearDown`, `TestSetUpTest`, `TestTearDownTest`, `TestSetUpConfig`, `TestTearDownConfig`, `TestSetUpLibrary`, `TestTearDownLibrary`, `TestClassification`; case-insensitive).
  5. **Misplaced pragma scope `[XSA]` `[HDI]` `[CLOUD]`:** a pragma scope is `@pushscope(<single pragma> {, <single pragma>})` or `@popscope()` (names case-insensitive); every other `@<name>(...)` is a single pragma. A scope may stand before a declaration or a statement of a block body, and nowhere else. Each misplaced scope is reported once, on its `@<name>`:
     - **in a parameter list:** before a parameter or after one, in the list of `[CREATE] PROCEDURE | FUNCTION`, a library member or `DO (...)`. A parameter may have single pragmas before it, never a scope. The scope is no parameter and no missing `,` (`HANA-SYN-023`);
     - **in the declaration section between `AS` and `BEGIN`** of a procedure or function (`HANA-SYN-040` item 3). The section takes single pragmas before a declaration; the scope is skipped and is no unexpected token (`HANA-SYN-040`);
     - **after a single pragma:** in a run of pragmas before the same declaration or statement, every scope comes before the first single pragma. A scope that follows a single pragma of its run is reported, also when scopes and single pragmas alternate. Where a scope is also in a parameter list or the declaration section, only that placement is reported.
- **Cascade Suppression:** Diagnostics from later passes (`HANA-SYN-023`, `HANA-SYN-024`, ...) that start inside a `HANA-SYN-005` / `HANA-SYN-006` span are dropped.
- **Diagnostic Span & Message:**
  - `'//' is not a valid SQL comment; use '--' for line comments or '/* ... */' for block comments.` (spans the whole comment)
  - `Unexpected character '&' in SQL.` / `Typographic quote '’' (U+2019) is not valid in SQL; use ASCII ' for strings or " for identifiers.`
  - `Unknown SQLScript pragma '@someOtherPragma'.`
  - `Pragma scope '@pushscope' is not allowed in a parameter list; use single pragmas before a parameter.`
  - `Pragma scope '@pushscope' is not allowed between 'AS' and 'BEGIN'; use single pragmas before a declaration.`
  - `Pragma scope '@pushscope' must come before the single pragma '@AnalyzerSuppress'.` (names the first single pragma of the run)
- **QuickFix** (see *QuickFix Matrix*): `Replace '//' with '--'`; a typographic quote or backtick pair on one line -> `Replace with ASCII '...'` / `Replace with ASCII "..."`; a dash -> `Replace '–' (U+2013) with '-'`; `~=` / `^=` -> `Replace '~=' with '!='`; a pragma typo -> `Replace '@AnalyzerSupress' with '@AnalyzerSuppress'` (message `... Did you mean '@AnalyzerSuppress'?`); a scope after a single pragma -> `Move single pragmas after the pragma scopes`, which puts the scopes of the run first and its single pragmas after them, each group in its order, with the run's line breaks and comments in place. These are preferred. Any other character, or a quote without a partner, gets a non-preferred `Remove '<char>'`.
- **Pragma prefix:** a pragma `@name` / `@name(...)`, single or scope, prefixes the next statement, and a run of pragmas prefixes the statement after the run. That statement still starts a statement: on the next line it is not a missing `;` (`HANA-SYN-025`), a compound statement after it opens its block (`@AnalyzerSuppress('X') IF ... END IF;`, `HANA-SYN-020`), and a `DECLARE` after it is a declaration, so the pragma is no executable statement before a later `DECLARE` (`HANA-SYN-028`). A pragma right before the `END`, `ELSE` or `ELSEIF` that ends a statement list (`@popscope()` + newline + `END IF;`) prefixes nothing, and that word still ends the list.
  - **Before:**

    ```sql
    SQL SECURITY INVOKER // caller rights
    ```

  - **After:**

    ```sql
    SQL SECURITY INVOKER -- caller rights
    ```

### `HANA-SYN-006` — Missing Token Separator or Undelimited `::` Object Name

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Introduction to SQL" § Identifiers
> Source: `docs/specs/grammars/sql-sqlscript.md` §2 (Character Set & Token Separation)

- **Severity:** `warning` where SAP HANA accepts the tokens without a space, otherwise `error` (item 1); `error` for a `::` name
- **Platform Scope:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
- **Target Extensions:** Same as `HANA-SYN-005`.
- **Lexical Trigger:** Two tokens with no whitespace and no comment between them (`!wsBefore && nlBefore === 0` on the right token):
  1. **Glued literal / quoted identifier:** left token is a quoted identifier, string literal, or numeric literal; right token is an identifier/keyword, quoted identifier, string literal, or numeric literal (`"T"ddddddd`, `'str'abc`, `123abc`, `1.5f`).
     - `warning` after a string literal or a quoted identifier: it ends by itself and SAP HANA 2.0 SPS 08 accepts it (`'a'AS x`, `'a'ORDER BY x`, `"T"x`), but the form is almost always a typo.
     - `warning` after a number that ends by itself, when a word with an ASCII letter or `_` in front follows: a number with digits after its point (`1.5AS x`, `1.5f`, `.5f`, `1.5e2f`) or with a signed exponent (`1e+2f`). Also after any number when a quoted identifier follows (`1"A"`).
     - `error` after any other number (`1AS x`, `123abc`, `1e2f`, `0x1Fx`), and when a string literal, a number or another word follows a number (`1.5'a'`, `1.5.5`, `1.5#a`).
     - **Exclusions:** hexadecimal literals (`0x1F`); doubled-quote escapes (`'it''s'`, `"A""B"` are single tokens); `N'...'` / `X'...'` / `DATE'...'` prefixes (left token is a word); member access and operators (`:var`, `::`, `..`, `.`, `"S"."T"`, `$"a"."b"` JSON paths).
  2. **Undelimited name containing `::`:** an identifier chain `a.b.c` immediately followed by `::name` (`com.acme.app::tbl`). Undelimited identifiers may only contain letters, digits, `_`, `#`, and `$`, so repository/HDI names with `::` must be quoted. **Exclusion:** cursor attributes `<cursor>::ISCLOSED`, `::NOTFOUND`, `::ROWCOUNT`.
- **Diagnostic Span & Message:** spans both tokens (or the whole name):
  - `Missing whitespace between quoted identifier '"T"' and 'ddddddd'.`
  - `Object name 'com.acme.app::tbl' contains '::' and must be a quoted identifier.`
- **QuickFix:** `Insert space`; `Quote as "com.acme.app::tbl"`.
  - **Before:**

    ```sql
    SELECT * FROM com.acme.app::sample_table;
    ```

  - **After:**

    ```sql
    SELECT * FROM "com.acme.app::sample_table";
    ```

---

### `HANA-SYN-010` — JSON / JSONC Syntax Error
- **Severity:** `error`
- **Target Extensions:** every language of `JSON_ARTIFACT_LANGUAGES` (`src/formatter/dispatch.ts`; formatter `json` in `docs/specs/artifacts/artifact-registry.md` §2), including `.hdblogicalschema`, `.hdbsysbicsynonym`, `.hdbvirtualprocedureconfig`, `.hdbvirtualfunctionconfig` and `.hdbafllangprocedure`, and HDI JSON `.hdbrole` (detected via leading `{`). The aliases `.hdbsynonymgrantor` and `.hdbsynonymtemplate` are checked with their language. The binary `.hdbmrjob` family (`.hdbhadoopmrjob`, `.hdbrmjob`) is not checked (`docs/specs/artifacts/hdi-target-configs.md` §10), and neither are `.hdbvirtualpackagehadoop` and `.hdbvirtualpackagesparksql` (`docs/specs/artifacts/hdbvirtualpackage.md`).
- **AST / Parser Trigger:** `parseJsonAstWithErrors(text, options)` records structured recovery errors without aborting the partial AST needed for `HANA-SEC-*`:
  - Empty / comment-only document (no root JSON value). Note: `.xsapp` marker files permit empty or whitespace-only content without emitting `HANA-SYN-010`.
  - Unterminated string `"..."` (reaches EOF or unescaped newline before closing `"`).
  - Unterminated `/* ... */` block comment.
  - Missing `:` after object property key.
  - Missing `,` between object properties or array elements (**disabled when `languageId === 'xssqlcc'`** per documented `.xssqlcc` tolerance in `docs/specs/artifacts/json-formatting.md`).
  - Unmatched or unclosed `{` / `}` / `[` / `]` (using indentation/nesting recovery when containers are unbalanced so a missing inner `}` or `]` inside nested JSON objects/arrays blames the inner unclosed container rather than the root `{`).
  - Single-quoted strings `'...'`, unquoted object keys, or invalid literal identifiers (`undefined`, `NaN`, etc.).
  - Trailing non-comment tokens after the root JSON value closes. In a `.hdbviewcache` this is a `warning`: the activation ignores the text (`docs/specs/artifacts/xsc-legacy-artifacts.md`, _View Caches_).
  - A comment in a `.hdbviewcache`, whose activation refuses it. The other languages may hold comments.

### `HANA-SYN-012` — Malformed XML Attribute

> Source: SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "Analytic Privileges (.hdbanalyticprivilege)"
> Source: SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "Flowgraphs (.hdbflowgraph)"

- **Severity:** `error`
- **Platform Scope:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
- **Target Extensions:** the XML artifacts of `docs/specs/grammars/hana-xml.md` §1 except calculation views (`HANA-LINT-101`): `.analyticprivilege`, `.analyticview`, `.attributeview`, `.hdbanalyticprivilege`, `.hdbflowgraph`, `.hdbreptask`, `.hdbsearchruleset` / `.searchruleset`, `.hdbtextconfig`, `.hdbtextdict`, `.hdbtextminingconfig` / `.textminingconfig`, `.hdbdecisiontable` / `.hdbruldec` / `.decrule`, `.xswidget`, `.procedure`, and the former `xscxmlmodel` suffixes (`.hdbflowgraphtemplate`, `.aflpmml`, `.dqconfig`, `.dataflow`, `.epmmodel`, `.epmquerysource`, `.pvsscenario`, one language each).
- **AST / Lexical Trigger:** inside a well-terminated start tag (`hana-xml.md` §5 `attribute`): an attribute name not followed by `=`, a value that is not quoted, or a character that cannot start an attribute name. Parsing of that tag's attributes stops at the first error.
- **Diagnostic Span & Message:** the attribute name, or the offending character. `Expected '=' after attribute 'b'.`, `Expected quoted value for attribute 'b'.`, `Unexpected character '%' inside element attributes.`
- **QuickFix:** none.
  - **Invalid Code (`Before`):**

    ```xml
    <node id="target" type=DataTarget/>
    ```

  - **Fixed Code (`After`):**

    ```xml
    <node id="target" type="DataTarget"/>
    ```

### `HANA-SYN-011` — Trailing Comma in JSON / JSONC
- **Severity:** `error`
- **Target Extensions:** Same as `HANA-SYN-010`.
- **AST / Parser Trigger:** A `,` immediately followed (skipping JSONC whitespace/comments) by `}` or `]`.
- **Diagnostic Message:** `"Trailing comma is not allowed in JSON artifacts."`
- **QuickFix (`Remove trailing comma`):** Deletes the comma character `,`.
  - **Before:** `{ "exposed": true, }`
  - **After:** `{ "exposed": true }`

---

### `HANA-SYN-020` — SQLScript Compound Block Mismatch
- **Severity:** `error`; a label is a `warning` when `[CLOUD]` is the only target platform (`sql-intellisense.md` §11)
- **Target Extensions:** `.sql`, `.hdbprocedure`, `.hdbfunction`, `.hdbtablefunction`, `.hdbtrigger`, `.hdbmigrationtable` (per SQL section), `.sqlscript`, `.hdbscalarfunction`.
- **AST / Token Trigger:** Tracks SQLScript compound control blocks across uncollapsed SQL tokens (ignoring string/quoted-ident/comment tokens; the bodies of `LANGUAGE R`, `LANGUAGE RLANG` and `LANGUAGE GRAPH` routines are blank, §1 item 6, so their `BEGIN` and `END` match each other):
  - **Push:**
    - `BEGIN` (`BEGIN [SEQUENTIAL EXECUTION | PARALLEL EXECUTION | AUTONOMOUS TRANSACTION]`, all closed by `END`) — pushes `{ kind: 'BEGIN', start, end }`. Note: dynamic SQL `EXEC 'BEGIN ... END'` sits inside a string literal and is ignored.
    - `IF` (inside a compound body or at statement start, i.e. after a statement boundary, not preceded by `END`, and containing `THEN` at `parenDepth === 0` before `;`/`BEGIN`/`END`) — pushes `{ kind: 'IF' }`. The token after `IF` is irrelevant: `IF [NOT] EXISTS (<subquery>) THEN` and `IF NOT <expr> THEN` are valid SQLScript conditions and open a block (the same rule opens the `if_cond` expression context for `HANA-SYN-024`). DDL `DROP <object> <name> IF EXISTS` / `CREATE <object> IF NOT EXISTS` is excluded structurally: there `IF` follows an object keyword or name (not a boundary) and is never followed by `THEN`. `ELSEIF` never opens a block.
    - `FOR` (statement start preceded by `;`/`BEGIN`/`THEN`/`ELSE`/`ELSEIF`/`DO`/`LOOP`/`:` and not `HANDLER` or `END`, containing `DO` at `parenDepth === 0` before `;`/`BEGIN`/`END`) — pushes `{ kind: 'FOR' }`. Excludes `DECLARE EXIT HANDLER FOR SQLEXCEPTION`, `SELECT ... FOR UPDATE`, `DECLARE CURSOR ... FOR SELECT`, and `TRIGGER ... FOR EACH ROW`.
    - `WHILE` (statement start with `DO` before `;`) -> closed by `END WHILE`.
    - `LOOP` (statement start inside compound body, not preceded by `END`) -> closed by `END LOOP`.
    - `CASE` (expression or statement not preceded by `END`) -> pushes `{ kind: 'CASE' }`, closed cleanly by either `END CASE` or bare `END`. The `CASE` of `CASE SENSITIVE | INSENSITIVE IDENTITY`, an option of `CREATE` / `ALTER` `SAML PROVIDER` and `JWT PROVIDER`, opens nothing and has no `END`.
    > Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE SAML PROVIDER Statement (Access Control)" § Syntax; "CREATE JWT PROVIDER Statement (Access Control)" § Syntax
  - **Pop:**
    - `END IF` pops top `'IF'` (error if top is not `'IF'`).
    - `END FOR` pops top `'FOR'` (error if top is not `'FOR'`).
    - `END LOOP` pops top `'LOOP'` (error if top is not `'LOOP'`).
    - `END WHILE` pops top `'WHILE'` (error if top is not `'WHILE'`).
    - `END CASE` pops top `'CASE'` (error if top is not `'CASE'`).
    - Bare `END` pops top `'BEGIN'` or `'CASE'` (error if stack empty or top is `'IF'`/`'FOR'`/`'LOOP'`/`'WHILE'`).
  - **Not a closer:** the `END` of a generated validity column, `AS ROW END` (`<column> TIMESTAMP NOT NULL GENERATED ALWAYS AS ROW END` in a system-versioned table, SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE TABLE Statement (Data Definition)" § Syntax Elements, `<system_versioned_table_definition>`), is part of the column definition, like the `START` of `AS ROW START`. It pops nothing, in `CREATE TABLE`, in `ALTER TABLE ... ADD (...)` and in a DDL statement inside a `BEGIN ... END` body; a stray `END` after such a column is still reported. The `END` must follow `ROW` and `AS` directly: a `CASE` expression with a column named `row` (`ELSE row END`) still closes the `CASE`. One predicate (`isGeneratedRowEnd`, `src/analyzer/sql-lexical.ts`) serves this rule, the `HANA-SYN-024` / `HANA-SYN-025` expression stack, and the scans that find the closing `END` of a routine body (the routine header scan of `src/analyzer/sqlscript.ts` and the SQLScript symbol table, so `HANA-LINT-005` / `HANA-LINT-006` see the whole body) and of an exception handler body (`HANA-LINT-001` sees its `RESIGNAL`).
  - **`SQL FUNCTION` blocks** (`sql-sqlscript.md` §4.1b): the `BEGIN` of the block opens it at any parenthesis depth, and the query goes on at that depth after the `END`. The `END` stands alone: when `UPDATE`, `SHARE`, `JSON`, `XML` or a period (`SYSTEM_TIME`, `APPLICATION_TIME`) follows the `FOR` after it, the `FOR` starts a clause of the query (`END FOR UPDATE;`). It is `END FOR` when a `FOR` loop of the block is still open, or when another token follows (`END FOR;`). One function (`sqlFunctionBlocks`, `src/analyzer/sql-statements.ts`) finds the blocks for every check of a SQL text that follows `BEGIN` and `END`. A block without its `END` is read as any `BEGIN`.
  - **EOF Check:** Any unclosed entries remaining on the block stack emit `HANA-SYN-020`.
  - **Handler action:** the action of an exception handler starts a statement: the token after a complete header `DECLARE [EXIT | CONTINUE] HANDLER FOR <condition>, ...` (a condition is `SQLEXCEPTION`, `SQL_ERROR_CODE <n>` or a condition name; SAP HANA SQLScript Reference for SAP HANA Platform, "CREATE PROCEDURE" § Syntax, `<proc_handler>`) counts as a statement boundary, on the same line or the next. An `IF`, `WHILE`, `FOR` or `LOOP` action opens its block there (`DECLARE EXIT HANDLER FOR SQLEXCEPTION IF :n > 0 THEN ... END IF;`). One predicate (`startsHandlerAction`, `src/analyzer/sql-statements.ts`) serves this rule, the `HANA-SYN-024` expression contexts and the `HANA-SYN-025` token heuristic.
  - **Block modifier:** a statement starts right after `SEQUENTIAL EXECUTION`, `PARALLEL EXECUTION` or `AUTONOMOUS TRANSACTION`, on the same line or the next: the modifier belongs to the header of the block (SAP HANA SQLScript Reference for SAP HANA Platform, "CREATE PROCEDURE" § Syntax, `<proc_block_option>`, `<proc_if>`, `<proc_loop>`), so `BEGIN SEQUENTIAL EXECUTION FOR i IN 1..3 DO ... END FOR; END;` is one `FOR` block in one `BEGIN` block. Every check of this rule applies there as it does after `BEGIN`: a wrong closer, a missing closer and a missing `THEN` / `DO` are reported once. The same holds for a modifier in a place that `HANA-SYN-028` rejects (`THEN PARALLEL EXECUTION`), which is the one error there. One predicate (`endsBlockModifier`, `src/analyzer/sql-statements.ts`) serves this rule, the `HANA-SYN-021` body typos, the `HANA-SYN-024` expression contexts, the `HANA-SYN-025` token heuristic, the table names of a statement and the block snippets (`sql-intellisense.md` §9.2).
  - **Cascade after a missing `;`:** `IF`, `WHILE`, `FOR` and `LOOP` also open their block when they start a line inside a block's statement list (the innermost open block is not a `CASE`) and the token before them neither ends nor continues the previous statement: the position where `HANA-SYN-025` item 2a reports the missing `;` (`x = 1` + newline + `IF :x > 0 THEN ... END IF;`). The `THEN` / `DO` and `END` / `HANDLER` conditions above apply unchanged, and a `FOR` names its loop variable (`FOR <v> IN | AS`): a cursor query's `FOR UPDATE` on a line of its own is no loop. The label of a block or loop starts its statement there too (`x = 1` + newline + `l: LOOP`), and so does the `BEGIN` of a nested block (`HANA-SYN-025` item 2a *A nested `BEGIN`*). The one missing `;` is reported once, by `HANA-SYN-025`: the compound statement's `END <kind>` is matched, so the section's structure stays intact, and `HANA-SYN-029` checks the body in the statement's own scope (`BREAK` in a `WHILE` body stays legal). The statement walker (`sql-statements.ts`) ends the preceding statement at the compound statement and walks the compound statement next. One predicate (`opensCompoundAfterMissingSemicolon`, `src/analyzer/sql-statements.ts`) serves the block tracker of this rule, the `HANA-SYN-025` token heuristic and its expression contexts, the statement contexts of `HANA-SYN-029` and the statement walker; the consuming parser shares its `FOR` loop header check (`isForLoopHeader`). On the same line (`x = 1 IF ...`) no statement start is recognized, and the unmatched closer is reported as before.
  - **`FOR` after the `END` of a `CASE` expression:** the `END` stands alone too when the `FOR` after it starts a clause of the query, one of the words listed above (`WHERE a = CASE b WHEN 1 THEN 2 END FOR UPDATE;`, `END FOR JSON`). `UPDATE` with a table name after it is the next statement, so its `END FOR` lacks the `;` (`END FOR UPDATE t SET ...`, `HANA-SYN-025` item 2c). One function (`endKindWord`, `src/analyzer/sql-lexical.ts`) reads the kind word of an `END` for every check of a SQL text.
  - **`CASE` in a header:** the scan for the `THEN` / `DO` of `IF`, `WHILE` and `FOR` skips the `CASE ... END` expressions of the header, nested ones included, so a `THEN` or `END` of the expression neither opens nor ends the statement (`WHILE n < CASE WHEN n = 0 THEN 1 ELSE 2 END DO`). A `CASE` without an `END` before the next `;` or `BEGIN` is not skipped (the `END` of `END IF | WHILE | FOR | LOOP` is not its `END`): its words count as words of the header, so the block still opens. One predicate (`hasKeywordBeforeBoundary`, `src/analyzer/sql-statements.ts`) does the scan for every use named here.
  - **Missing `THEN` / `DO`:** at a statement start (the boundary of the push rules above, not the cascade after a missing `;`), `IF`, `WHILE` and a `FOR` loop header (`FOR <v> IN | AS`) also open their block when no `THEN` / `DO` comes before the header's `;`, `BEGIN` or `END`, as long as an `END IF` / `END WHILE` / `END FOR` follows later in the section. The three words are reserved, so a statement that starts with one is the compound statement, with its keyword missing (`IF :n > 10` + newline + `n = 0;` + newline + `END IF;`). `HANA-SYN-025` item 9 reports the missing keyword after the condition; the `END <kind>` is matched and gets no error, and the body's first statement gets no missing `;`. Without a later `END <kind>` (a header still being typed) no block opens, and only the missing keyword is reported. One predicate (`opensCompoundWithoutKeyword`, `src/analyzer/sql-statements.ts`) serves this rule and the expression contexts of the `HANA-SYN-024` / `HANA-SYN-025` token heuristic.
  - **Labels** (statement walker, `sql-statements.ts`): SQLScript has no labels. The syntax of every statement starts with its keyword or target, and that of a block, branch or loop ends with `END [IF | LOOP | WHILE | FOR]` (`sql-sqlscript.md` §4.1).

    | Platform | Labels | Severity |
    | :--- | :--- | :--- |
    | `[XSC]` `[XSA]` `[HDI]` | Rejected by SAP HANA 2.0 SPS 08 (2.00.089.06) with error 257: before `BEGIN`, `IF`, `LOOP`, `WHILE` and `FOR`, after the `END` of each, before every other statement (`SELECT`, DML, `CALL`, `COMMIT`, `DECLARE`, `lt = SELECT ...`, `:lt.INSERT(...)`), in double quotes, and on the body of a procedure, function, trigger, library or `DO` block, also when the label is the name of the routine (`END my_proc;`) | `error` |
    | `[CLOUD]` alone | Not in the syntax of the reference either, but not confirmed on a system | `warning` |

    There is one finding for each statement, on the label before it, or on the one after its `END` when there is no other: `Unexpected label 'lbl' before 'LOOP': SQLScript has no labels.`, `Unexpected label 'lbl' after 'END LOOP': ...`. The QuickFix removes both labels. They need not have the same name. Of two labels before one statement (`a: b: LOOP`), each has a finding.

    **Rest of the code:** the label still belongs to its statement, so a routine with labels gets the findings that it gets without them, and nothing else. `BREAK` and `CONTINUE` are legal in a labeled loop, and a statement after it is reachable. A label at a missing `;` (`x = 1` + newline + `l: LOOP`) is reported once the `;` is there.

    **Before the statement:** `<label>:` on the same line or the line before. A label is a plain word that is not reserved, or a name in double quotes (`"My l": BEGIN ... END "My l";`). What follows the `:` tells it from the library of a member (`sql-sqlscript.md` §4.1b) and from a variable:

    | After the `:` | Reading |
    | :--- | :--- |
    | A reserved statement verb: `BEGIN`, `CASE`, `DECLARE`, `EXEC`, `FOR`, `IF`, `LOOP`, `RETURN`, `SELECT`, `WHILE`, `WITH`, ... | Label |
    | Another statement verb and a `;`, a word, a name in double quotes, a string or a variable (`l: COMMIT;`, `l: INSERT INTO t ...`). `ELSE`, `END` and `WHEN` do not count: they end a value of a `CASE` expression (`THEN lib:load ELSE`) | Label |
    | A query in parentheses, or an operation on a table variable (`l: :lt.INSERT(...)`) | Label |
    | A blank, and a target that no library member can be: `l: lt = SELECT ...`, `l: a[1] = 1`, `l: lt.c[1] = 1` | Label |
    | A name and `=`, `:=` or `(`: `lib: v = 1`, `"lib":v = 1`, `lib: load = 1`, `lib: commit()` | Library member |
    | A name without a blank, in any other statement: `lib:lt = SELECT ...` | Library member. SAP HANA rejects the statement, which has no finding |
    | A name in double quotes without a blank (`IF :"lv_x" = 1`, `OPEN :"c"`) | Variable or library member |
    | Anything else, in a body (`l: ;`, `l: SELCT 1`) | Label, and the finding that the statement gets without it. At the top level it is none: `"id": {` is no SQL |

    One predicate (`isLabelAt`, `src/analyzer/sql-statements.ts`) serves every reader of a routine body. It shares the test of the statement verbs (`startsLabeledStatement`, `src/formatter/tokenizer.ts`) with the tokenizer. The header parser reads the label of a body (`AS l: BEGIN`).

    **After the `END`:** a name before `;`, after the bare `END` of the block or the `END IF | CASE | LOOP | FOR | WHILE` of the statement, that is neither `END` nor a statement verb. The label at the end of the text needs no `;` when it is on the line of the `END` (`END l`). After `END IF` and `END CASE` it stands on the line of the `END`: a name on the next line misses a `;` before it (`HANA-SYN-025` item 2c), unless the statement has that label. A statement verb is the end label only when the statement has that label, compared as other names are (`load: BEGIN ... END load;`); `END` + newline + `LOAD t ALL;` still misses its `;`. A name that starts a `FOR` clause of a query (`update`, `json`) is the end label after `; END FOR` when a `FOR` loop before it has that label. The name after the `END` of an `SQL FUNCTION` is the alias of a table.
    > Source: SAP HANA SQLScript Reference for SAP HANA Platform, "CREATE PROCEDURE" § Syntax (`<proc_block>`, `<proc_loop>`, `<proc_while>`, `<proc_for>`, `<proc_foreach>`); SAP HANA Cloud, SAP HANA SQLScript Reference, "CREATE PROCEDURE" § Syntax
- **Diagnostic Examples:**
  - `Unexpected 'END' without matching 'BEGIN' or 'CASE'.`
  - `Expected 'END IF' before 'END' (unclosed 'IF' at line 4).`
  - `Unclosed 'BEGIN' block; missing 'END'.`
  - `Unexpected label 'lbl' before 'LOOP': SQLScript has no labels.`
- **QuickFix** (see *QuickFix Matrix*): a bare `END` while control blocks are open -> `Insert 'END IF'` (one closer per open block, innermost first, each on its own line at its opener's indentation). `END <kind>` with open blocks above an enclosing `<kind>` -> the same insert. `END <kind>` of the wrong kind with no enclosing `<kind>` -> `Replace 'END WHILE' with 'END IF'`, and the closer still closes the open block, so the outer `END` is not reported again. Blocks open at the end of the section -> one fix appends every closer. No fix with an open `CASE`, or for a closer without an opener. A label -> `Remove label 'lbl'`: the label with its `:` and the white space after it, and the one after the `END` with the white space before it. Comments between them stay.

### `HANA-SYN-021` — Misspelled Declaration Header or SQL Clause Keyword
- **Severity:** `error`
- **Target Extensions:** All SQL / SQLScript languages, headerless HDI DDL artifacts, and CDS (`.hdbdd`, `.hdbcds`).
- **AST / Token Trigger:** Checked strictly at **anchored keyword positions** (Damerau-Levenshtein edit distance `<= 2`, same leading character or clear prefix truncation `len >= 4`, non-keyword unknown word, never matching a known SAP HANA keyword or column/table identifier position):
  1. Immediately following `CREATE`, `CREATE OR REPLACE`, `ALTER`, or `DROP` in SQL / SQLScript: expected object kind (`PROCEDURE`, `FUNCTION`, `TABLE`, `COLUMN`, `ROW`, `VIEW`, `TRIGGER`, `LIBRARY`, `SEQUENCE`, `INDEX`, `SCHEMA`, `SYNONYM`, `ROLE`, `USER`, `TYPE`, `COLLECTION`, `PROJECTION`, `STATISTICS`, `STRUCTURED`, `VIRTUAL`). E.g. `CREATE FUNC`, `CREATE OR REPLACE PROCEDUR`, `CREATE TABEL`.
  2. Document root / first statement token in headerless HDI artifacts (`.hdbtable`, `.hdbview`, `.hdbfunction`, `.hdbtablefunction`, `.hdbprocedure`, `.hdbtrigger`, `.hdblibrary`, `.hdbsequence`, `.hdbindex`, `.hdbconstraint`, `.hdbprojectionview`, `.hdbstructuredprivilege`, `.hdbvirtualtable`, etc.): checks leading token against expected HDI root keyword (`COLUMN`, `ROW`, `VIEW`, `FUNCTION`, `PROCEDURE`, `TRIGGER`, `LIBRARY`, `SEQUENCE`, `INDEX`, `CONSTRAINT`, `PROJECTION`, `STRUCTURED`, `VIRTUAL`, `TYPE`, etc.) — e.g. `FUNC "my_fn"()` -> QuickFix `FUNCTION`. Also skips if token is `@` annotation, comment, or valid KV syntax in dual-mode `.hdbview`/`.hdbtable`.
  3. Routine / library / trigger header keywords: every unconsumed word in a header is matched against the follow-set of its exact slot by the consuming header parser (see `HANA-SYN-040`), including short keywords — `RETURNS` (`RETUNS`, `RETURN`), `LANGUAGE` (`LANUAGE`, `LANGAUGE`), `SECURITY` (`SECURTY`), `INVOKER` (`INVOKR`), `DEFINER` (`DEFINR`), `AS` (`ASd`), `AFTER` (`AFTR`), `ON`, `EACH`, ...
  4. Top-level statement starts and unambiguous SQL query clause anchors:
     - Statement starts at top level, inside SQLScript blocks, and in library member scope: every invalid statement starter is matched against the valid starters of its scope (`RETURN` -> `RETERN`, `DECLARE` -> `DECLRE`, `SIGNAL` -> `SIGNL`, `SELECT` -> `SELECTT`, `PUBLIC` -> `PUBLC`) ONLY when it is structurally invalid (not an assignment such as `retern = 1;` or `col := ...`); see `HANA-SYN-041`.
     - Query clause typos at structural boundaries (`SELECT` -> `SELCT`/`SELET`/`SLECT` at statement start or after `RETURN`/`UNION`/`(`; `WHERE` -> `WHRE`/`WHER` at line start or after `FROM <table_ref>`; `GROUP` -> `GROP` before `BY`; `ORDER` -> `ORDR` before `BY`; `HAVING` -> `HAVNG`; `LIMIT` -> `LIMT`). After a table reference, a clause keyword wins over a block stop of the same distance (`WHER` -> `WHERE`, not `WHEN`).
     - Statement keyword slots of the consuming parser: `INSERT INOT` -> `INTO`, `INSERT INTO t VALUSE` -> `VALUES` (or `SELECT`), `UPDATE t SER` -> `SET` (also when the typo was read as the target's alias). `INTO` after `UPSERT` / `REPLACE` is optional, so a word there may be the table and is not checked.
     - `SELECT` right after the `FOR` of a cursor declaration (`HANA-SYN-025` item 9): `DECLARE CURSOR c FOR SELCT id FROM t` -> `Unknown keyword 'SELCT' after 'FOR'. Did you mean 'SELECT'?`. The rest of the statement must not read as a name or a call: a word alone, a qualified name (`selct.t`), a word before `AS`, and a word before `(` without a `FROM` after the group (`selct(1)`) are not reported. `HANA-LINT-425` reports a name alone (`type-rules.md` §26), so the two rules never report the same declaration.
     - `AND` / `OR` in a condition (`WHERE`, `ON`, `HAVING`, `IF`, `WHILE`, `UNTIL`): a typo followed by an operand (`a = 1 ANDD b = 2`) is reported instead of a missing operator, and the condition continues as if the keyword had been written.
  5. Top-level CDS declarations (`.hdbdd`, `.hdbcds`): anchored after optional `@Annotations` / `namespace ...;` / `using ...;` / statement start (`namespace`, `using`, `context`, `entity`, `type`, `view`, `annotate`, `extend`, `define`, `aspect`, `service`) — e.g. `entiy Customer {` -> QuickFix `entity`.
  6. Hierarchy function clauses (`HIERARCHY*( ... )`, `docs/specs/grammars/sql-sqlscript.md` §4.5), by the consuming parser (see `HANA-SYN-042`): clause-keyword slots (`SORCE` -> `SOURCE`, `STRT` -> `START`, `SIBLNG` -> `SIBLING`, `CACHEE` -> `CACHE`, `MULTIPARNT` -> `MULTIPARENT`, `ORPHN` -> `ORPHAN`, `DISTNCE` -> `DISTANCE`), keywords inside a clause (`START WHEER` -> `WHERE`, `DISTANCE FRM 1 TOO 3` -> `FROM` / `TO`), and option slots (`CACHE FORCEE` -> `FORCE`, `CYCLE BRKUP` -> `BREAKUP`). Option slots hold a closed list of two to four words, so a 2-edit typo of a word of 5+ letters is matched there too.
  7. CGUL directives (`.hdbtextrule`, `.hdbtextinclude`, `.hdbtextlexicon`, `cgul-text-analysis.md` §3.1): a `#word` at the start of a line that is not one of `#include`, `#lexicon`, `#define`, `#group`, `#subgroup` (the five directives of the Extraction Customization Guide) but is a typo of one (`#inclde`, `#grop`, `#subgrop`). Other unknown `#words` are not reported. Message `Unknown CGUL directive '#inclde'. Did you mean '#include'?`, QuickFix `Replace with '#include'` (lower case).
  8. Built-in data types in a type position (consuming parsers, `docs/specs/grammars/sql-sqlscript.md` §4.1 and §4.12): the type of a column definition of table DDL (`CREATE TABLE`, `CREATE TYPE ... AS TABLE`, `ALTER TABLE ... ADD | ALTER`), of a routine, `DO` or view parameter, of `RETURNS` (scalar, and each column of `RETURNS TABLE (...)`), of a variable declaration (`DECLARE`, also between `AS` and `BEGIN`, after `CONSTANT`), of each column of an inline `TABLE (...)` or `ROW (...)` type of a parameter or declaration, of a cursor parameter (`DECLARE CURSOR c (p INTEGR)`), and the target type of `CAST(<expr> AS <type>)`. A word there that is no built-in type or alias of one (catalog role `type`: `VARCHAR` for `NVARCHAR`, `CLOB` for `NCLOB`, `DATE` for `DAYDATE`, `LONGDATE` for `TIMESTAMP`, ...), no `CS_*` / `DDIC_*` storage type, no keyword (`TABLE`, `ROW`, `LIKE`, `AUTO`) and not qualified may name a user-defined type (`IN a my_tt`, `DECLARE lt my_tt`), or is a type that SAP HANA does not have (`HANA-SYN-046`). It is reported when it is a typo of a built-in type and either has five letters or more (`INTEGR` -> `INTEGER`, `TIMESTAP` -> `TIMESTAMP`) or is followed by `(`, which a user-defined type name cannot take (`NVARCHR(10)` -> `NVARCHAR`, `CHR(10)` -> `CHAR`; a word of 2 to 4 letters matches a built-in type of up to 4 letters one edit away with the same first letter). Shorter words without `(` are not matched: the type names of other engines that §3.2 of `sql-sqlscript.md` lists (`DATS`, `TIMS`, `BOOL`) are one edit away from a built-in type. Message in a column definition `Unknown data type 'INTEGR' in column definition. Did you mean 'INTEGER'?`, elsewhere `Unknown data type 'INTEGR'. Did you mean 'INTEGER'?`. In `DECLARE y NVARCHR(10)` this replaces the `HANA-SYN-042` on the `(`. Quoted and qualified names (`"INTEGR"`, `s.INTEGR`, `"S"."TT"`) are never reported. A word that is no typo is `HANA-SYN-046` where only a built-in type can stand. A user-defined type name close to a table type of the workspace schema index is `HANA-LINT-413` (`type-rules.md` §14). The header parser reports every misspelled type of a header; the clause parser the first one of a statement. Not checked here: the column lists of `CREATE VIRTUAL TABLE`, `JSON_TABLE ... COLUMNS` and the SQL embedded function `SQL FUNCTION (...)`, and GraphScript variable types.
     > Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Data Types", "CAST Function (Data Type Conversion)", "CREATE PROCEDURE Statement (Procedural)" § Syntax (`<parameter>`), "CREATE VIEW Statement (Data Definition)" (parameterized views); SAP HANA SQLScript Reference for SAP HANA Platform, "Scalar Variables", "Table Variable Type Definition", "Row-Type Variable", "Define Cursor"
  9. Keywords of OData services (`.xsodata`, `docs/specs/grammars/xsodata.md` §3.2) `[XSC]` `[XSA]`: a keyword in another letter case than the one of the language (`SERVICE`, `Keys`, `sum`, `odata4sap`), which SAP HANA 2.0 SPS 08 (2.00.089.06) `[XSC]` rejects with error 40136. Every name is in quotes, so each word outside of strings and comments is a keyword. Not reported while a string, comment or bracket is open. Message `Unknown keyword 'SERVICE' in .xsodata: keywords are case-sensitive. Did you mean 'service'?`, QuickFix `Replace with 'service'`. `etag`, in any letter case, which both platforms reject, is reported in the same places: `Unknown keyword 'etag' in .xsodata. Did you mean 'concurrencytoken'?`, QuickFix `Replace with 'concurrencytoken'`. Of the misspelled keywords, only the first word of the file is matched, against `service`.
- **QuickFix (`Replace with '<KEYWORD>'`):** Single text replacement preserving capitalization convention (`UPPERCASE` for SQL/HDI DDL, `lowercase` for CDS keywords).
  - **Before:** `CREATE FUNC "MY_FN"() RETURNS INT AS BEGIN RETURN 1; END;`
  - **After:** `CREATE FUNCTION "MY_FN"() RETURNS INT AS BEGIN RETURN 1; END;`

### `HANA-SYN-022` — Malformed Classic Key-Value Artifact
- **Severity:** `error`
- **Target Extensions:** Classic XSC KV formats (`hdbtable`, `hdbview`, `hdbschema`, `hdbsequence`, `hdbstructure`, `hdbti`, `hdbtid`, `hdbtim`, `xshttpdest`).
- **Lexical / Structural Trigger:** At top-level and inside `{ ... }` / `[ ... ]` KV blocks (excluding Classic KV string/comment payloads):
  - Statement/entry inside `{ ... }` or top-level (for Classic KV files) containing a key identifier not followed by `=` (note `.hdbti` `keys = ["COL": "VAL"]` uses `:` inside `[...]`, whereas object entries use `=`).
  - Assignment key `foo =` immediately followed by `;`, `}`, `]`, another `<key> =` assignment, or EOF without a RHS value.
  - Adjacent `[ ... ]` array elements without a separating `,` (also emitted as `HANA-SYN-023` when applicable).
  - A single-quoted string (`schema = 'S';`): Classic KV strings are double-quoted. QuickFix `Use double quotes` rewrites the literal (`'it\'s "x"'` -> `"it's \"x\""`).
  - A value that starts with `(` (`query = ("SELECT 1");`): Classic KV values are not parenthesized.
- **Mode detection (dual-mode `.hdbview`, `.hdbtable`, `.hdbsequence`, `.hdbstructure`):** `isKeyValueArtifact`, as for the formatter (`classic-kv-formatting.md` §1.1). It finds a file whose first assignment is broken. A bare word (`VIE "V" AS SELECT public FROM "T"`) does not switch a broken HDI file to KV mode.
- **Embedded SQL `[XSC]`:** the unescaped value of `query = "..."` (`.hdbview`) and `reset_by = "..."` (`.hdbsequence`) is checked by every SQL rule of this document (`HANA-SYN-001` ... `HANA-SYN-042`) and, in `analyzeDocument`, by the security and performance rules. Spans and QuickFix edits map back to the KV document (`hdb-classic-kv.md` §4.3).
- **Tolerances (`[XSC]`):**
  - `.hdbview` explicitly permits omitting trailing `;` after the final `public = false` property (`samples/xs-classic/MYVIEW.hdbview`, `samples/format-demos/classic-view.hdbview`) and comma-separated quoted lists after `=`. Never flag missing `;` in KV files!

### `HANA-SYN-023` — Missing Comma Separator (SQL / SQLScript / DDL / KV Arrays)
- **Severity:** `error`
- **Target Extensions:** SQL, SQLScript, HDI DDL (`.hdbprocedure`, `.hdbfunction`, `.hdbtablefunction`, `.hdbtable`, `.hdbview`, `.hdbtabletype`, `.hdbindex`, etc.), `.hdbmigrationtable`, Classic KV arrays and value lists (including the embedded SQL of `.hdbview` `query` / `.hdbsequence` `reset_by`), CDS (`.hdbdd`, `.hdbcds`).
- **AST / Token Trigger:** Emitted cleanly inside unambiguous comma-separated lists (when not already corrupted by an unclosed quote/comment on the same region):
  1. **Procedure / Function Parameters & Anonymous Table Types:** Inside `( ... )` parameter signatures (`PROCEDURE`, `FUNCTION`, `DO`, the SQL embedded function `SQL FUNCTION (IN <p> <type> => <expr>, ...)` (`sql-sqlscript.md` §4.1b), and SQLScript `DECLARE CURSOR <name> (<param> <type>, ...)` or `DECLARE <name> CURSOR (<param> <type>, ...)`; parentheses there that open a query (`(SELECT`, `(WITH`, `((`), after the `FOR` or without one, or after the `DO` of a loop or of `WITH SQL STATISTICS INTO <v> DO`, are no parameter list, and neither is the query after `AS` (`WITH procedure AS (SELECT ...)`); a `<name> <type>` pair is one parameter, not two adjacent operands, and so is a table parameter with a search key, `<name> TABLE (...) SEARCH KEY (...)` or `<name> <table_type> SEARCH KEY (...)` (SAP HANA SQLScript Reference for SAP HANA Platform, "Sorted Table Variables" § Procedure or Function Parameters)), `RETURNS TABLE (...)`, `IN | OUT <p> TABLE (...)`, `DECLARE <v> TABLE (...)` and the row-type variable `DECLARE <v> ROW (...)` (SAP HANA SQLScript Reference for SAP HANA Platform, "Row-Type Variable"; a row constructor `ROW(1, 2)` stays an expression) when a subsequent `IN`/`OUT`/`INOUT` mode or `<columnName> <type>` follows without `,`. A parameter may start with single pragmas, `{@<name>(...)} [IN | OUT | INOUT] <name> <type>` `[XSA]` `[HDI]` `[CLOUD]` (SAP HANA SQLScript Reference for SAP HANA Platform, "SQLScript Pragmas" § `<parameter_with_pragma>`): a single pragma is skipped whole and is no parameter name, but a pragma that follows a parameter without `,` is a missing `,` (`(@AnalyzerSuppress('X') IN a INT @AnalyzerSuppress('Y') IN b INT)` -> `Expected ',' before parameter pragma '@AnalyzerSuppress'.`, `Insert ','` after the previous parameter). A pragma scope (`@pushscope(...)`, `@popscope()`) is not allowed in a parameter list: `HANA-SYN-005` item 5 reports it, and this check skips it whole without a missing `,` before or after it. A `DEFAULT` or `=>` right after a parameter name is no type: the parameter lacks its type (`HANA-SYN-025` item 9), and `IN a DEFAULT EMPTY` is not also a missing `,` before `EMPTY`. Table element lists of `CREATE ... TABLE`, `CREATE TYPE ... AS TABLE` and `ALTER TABLE ... ADD | ALTER (...)` are checked by the consuming parser (item 9). The token heuristic checks them only in a section where the parser does not run (`HANA-SYN-003` / `HANA-SYN-020` errors, or `##IF` conditional compilation).
  2. **`SELECT` Projection Lists:** Between `SELECT` and its clause terminator (`FROM`, `INTO`, `BULK`, `WHERE`, `GROUP`, `HAVING`, `ORDER`, `UNION`, `INTERSECT`, `EXCEPT`, `MINUS`, `WINDOW`, `LIMIT`, `OFFSET`, `FOR`, `WITH`, `OPTION`, `;`, `)`):
     - After explicit `AS <alias>` when the next token is neither `,` nor a clause terminator.
     - Before `CASE` after a complete item (`SELECT a CASE WHEN ...`): `CASE` is reserved and only starts an operand. The same holds in an argument list (`COALESCE(a CASE WHEN ...)`).
     - After `<expr> <implicitAlias>` when a 3rd adjacent item follows, or when `<implicitAlias>` is immediately followed by an expression continuation operator (`*`, `+`, `-`, `/`, `||`, `.`, `(`, `=`), or when a 2nd adjacent token is a non-alias expression start (`literal`, `:var`, `::sysvar`, `(`, `?`). Preserves valid SQL implicit column aliases (`SELECT col alias FROM t`), typed literals (`DATE '...'`, `INTERVAL '1' DAY`), `OVER (...)`, `FILTER (...)`, and `WITHIN GROUP (...)`.
  3. **Function Call Arguments, `VALUES`, `IN`, and `INSERT` Column Lists:** Adjacent operands without operators or `,` inside standard function calls `fn(a b)`, `VALUES (1 2)`, `IN (1 2)`, and `INSERT INTO tbl (a b)` (excluding special-syntax calls such as `CAST`, `EXTRACT`, `SUBSTRING`, `TRIM`, `OVER`, type dimensions except adjacent literals like `DECIMAL(3 2)`).
  4. **Classic KV Lists:** Adjacent elements inside `[ ... ]` (`.hdbtable`, `.hdbti`, etc.) lacking `,` (respecting `.hdbti` `["K":"V"]` colon pairs), numbers included (`[1 2]`), and adjacent string or number values of an unbracketed list (`depends_on = "pkg::T1" "pkg::T2";`). Message: `Expected ',' before '"pkg::T2"' in the value list of 'depends_on'.`
  5. **`JSON_TABLE` Column Lists `[XSA]` `[HDI]` `[CLOUD]`:** Inside `JSON_TABLE(<ctx>, <path> COLUMNS ( ... ))` (and nested `NESTED [PATH] '<path>' COLUMNS ( ... )`), a new column entry following a complete entry without `,`. An entry is complete after `<col> FOR ORDINALITY`, after its `PATH '<path>'` literal, or after a nested `COLUMNS ( ... )`; only behavior/wrapper clauses may follow it (`ERROR | NULL | DEFAULT <value> | EMPTY ARRAY | EMPTY OBJECT` `ON EMPTY` / `ON ERROR`, `WITH [CONDITIONAL | UNCONDITIONAL] [ARRAY] WRAPPER`, `WITHOUT [ARRAY] WRAPPER`). Space-separated parts within an entry (`<type>`, `FORMAT JSON [ENCODING ...]`, `PATH`, path literals) are never flagged.
  6. **CDS Lists (`.hdbdd`, `.hdbcds`):** view select lists `{ ... }`, `group by` and `order by` lists, `with parameters` declarations, and the `on ( ... )` element lists of `technical configuration` indexes. Two adjacent items miss a `,`, except that a select item may carry one alias without `as` (`cds.md` §4 `select_item`). In a select list, a name right after a complete item that has no alias yet is that alias. It is reported as `HANA-SYN-026` (`warning`, `Insert 'as'`) when it is on the line where the item ends. When the item is a bare element path and the name starts a new line, a missing `,` is more likely: a `HANA-SYN-023` `warning` with `Insert ','` (preferred) and `Insert 'as'`, as in item 8. A further adjacent item (`a b c`, `a as b c`) stays an `error`. SQL keywords (`as`, `key`, `distinct`, `desc`, `case ... end`, ...), annotations (`@EndUserText.label: 'X' amount`), typed literals (`date'2024-01-01'`), path and parameter syntax (`a.b`, `:p`, `$projection.x`) never count as adjacent items. Not checked when the file has `HANA-SYN-001` / `HANA-SYN-003` errors.
  7. **Views & Associations (consuming parser, `HANA-SYN-042`):** a missing `,` between two `WITH ASSOCIATIONS (...)` definitions (`... ON a.id = id JOIN t3 ...`), and between parameters of a parameterized view `VIEW v (IN p1 INT IN p2 INT)`.
  8. **Column on its own line (`warning`):** `SELECT\n  "ID"\n  "NAME"` is valid SQL (`"NAME"` is an alias of `"ID"`), but far more likely a missing comma. When a select item is a bare (qualified) column reference and its implicit alias starts a new line, the consuming parser reports a **warning** with two QuickFixes, `Insert ','` (preferred) and `Insert 'AS'`. Wrapped long items (`WIDTH_BUCKET(...)` + newline + `"Wages"`) are not bare column references and stay silent: across all 27,456 `sql` examples of the SAP guides the check fires on none.
  9. **Table DDL (consuming parser, `docs/specs/grammars/sql-sqlscript.md` §4.12) `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`:** column definitions and table constraints of `[CREATE] [<table_type>] TABLE`, `[CREATE] TYPE ... AS TABLE` (`.hdbtabletype`, `.hdbstructure`), `ALTER TABLE ... ADD | ALTER | DROP (...)`; the column lists of indexes (`.hdbindex`, `.hdbfulltextindex`, `.hdbcollectionindex`), statistics (`.hdbstatistics`), `[SUB]PARTITION BY HASH | RANGE (...)`, window `OVER (PARTITION BY ... ORDER BY ...)`, and graph workspace `SOURCE | TARGET | KEY [COLUMN]` lists (`.hdbgraphworkspace`). After a column definition and its attributes, a `<name> <type>` or a table constraint (`PRIMARY KEY (`, `UNIQUE (`, `FOREIGN KEY`, `CHECK (`) is a missing `,`. In a column list, two adjacent names are. Messages: `Expected ',' before column '"B"'.`, `Expected ',' before table constraint 'PRIMARY'.`, `Expected ',' before index column '$."b"'.`, `Expected ',' before partitioning column 'b'.`, `Expected ',' before PARTITION BY item 'b'.`. A misspelled column attribute keyword is `HANA-SYN-021` (`DEFALT` -> `DEFAULT`, `PRIMARYKEY` -> `PRIMARY KEY`, `NOTNULL` -> `NOT NULL`).
  10. **Privilege lists of `GRANT` / `REVOKE` (consuming parser) `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`:** before `ON` / `TO` / `FROM`, at parenthesis depth 0, an object privilege word (catalog role `object-privilege`) or `ALTER` / `DROP` / `CREATE` right after a complete object privilege (an `object-privilege` word, `ALTER`, `DROP`, or the last word of `SELECT [CDS] METADATA` / `DEBUG MODIFY`) is a missing `,` (`GRANT INSERT SELECT ON t TO r` -> `Expected ',' before privilege 'SELECT'.`, `Insert ','`). Multi-word privileges stay one item: `REMOTE EXECUTE` and `SPARQL UPDATE` continue a word that is no object privilege, and system privileges (`CATALOG READ`, `CREATE SCHEMA`) start with other words. Not checked in `STRUCTURED PRIVILEGE` and `USERGROUP OPERATOR`.
     > Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "GRANT Statement (Access Control)" § Syntax Elements (`<system_privilege>`, `<source_privilege>`, `<schema_privilege>`, `<object_privilege>`); SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "GRANT Statement (Access Control)" § Syntax Elements
- **Reported by (SQL / SQLScript):** the consuming parser inside the statements it parses (`HANA-SYN-042`, *Parser-reported comma, operator and clause mistakes*), the token heuristic of `syntax.ts` everywhere else (*Parser-backed statement families*). Both use the triggers, messages and QuickFixes below.
- **De-duplication:** a `HANA-SYN-024` missing-operator diagnostic at the same token as a `HANA-SYN-023` (`IN (1 2)`) is dropped: one missing comma is one diagnostic.
- **Clause-Syntax Function Exclusions (no top-level comma checking):**
  - **Hierarchy generators & navigators `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`** (`docs/specs/grammars/sql-sqlscript.md` §4.5): `HIERARCHY`, `HIERARCHY_LEVELED`, `HIERARCHY_SPANTREE`, `HIERARCHY_TEMPORAL`, `HIERARCHY_ANCESTORS`, `HIERARCHY_ANCESTORS_AGGREGATE`, `HIERARCHY_DESCENDANTS`, `HIERARCHY_DESCENDANTS_AGGREGATE`, `HIERARCHY_SIBLINGS`. Their clauses (`SOURCE`, `START [WHERE]`, `JOIN ... ON`, `MEASURES`, `DISTANCE`, `LEVELS`, `SIBLING ORDER BY`, `VALID`, `DEPTH`, `MULTIPARENT`, `ORPHAN`, `CYCLE`, `[NO] CACHE`, `LOAD`, `RETAIN NULLS`, `WITH SUBTOTAL | BALANCE | NOT MATCHED | TOTAL`) are space-separated. Nested `LEVELS ( ... )`, `MEASURES ( ... )`, `IN ( ... )`, function calls, and `SOURCE` / `START ( SELECT ... )` subqueries are still checked. The clause list itself is validated by the consuming parser (`HANA-SYN-042`). `HIERARCHY_COMPOSITE_ID(a, b, ...)` is a plain comma-separated scalar call and stays checked.
  - **`WITH ASSOCIATIONS ( ... )` `[HDI]` `[CLOUD]`** on views, projection views and tables: the association list is validated by the consuming parser (`HANA-SYN-042`), not by this rule (catalog role `special-call`).
  - **Search and text mining calls** (`docs/specs/grammars/sql-sqlscript.md` §4.15): `SCORE`, `GROUP_SCORE` and the six `TM_*` table functions take space-separated clauses (`SCORE('x' IN c EXACT SEARCH MODE 'text')`, `TM_GET_RELATED_TERMS(TERM 'x' SEARCH c FROM t RETURN TOP 5)`). Catalog role `clause-syntax-call`: this rule and `HANA-SYN-024` skip the call's top level and, inside `SCORE(...)` / `GROUP_SCORE(...)`, the column list after `IN` (`IN (a FUZZY MINIMAL SCORE 0.7, b EXACT)`). No consuming parser checks these clauses yet (long tail). Nested subqueries (`DOCUMENT (SELECT ...)`) and other calls are still checked.
  - **Regular expression string functions `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`:** `LOCATE_REGEXPR`, `OCCURRENCES_REGEXPR`, `REPLACE_REGEXPR`, `SUBSTRING_REGEXPR` and its alias `SUBSTR_REGEXPR` take space-separated clauses, `[START | AFTER] <pattern> [FLAG <flag>] IN <subject> [WITH <replacement>] [FROM <start>] [OCCURRENCE <n> | ALL] [GROUP <n>]`. `START` / `AFTER` belong to `LOCATE_REGEXPR`, `WITH` and `OCCURRENCE ALL` to `REPLACE_REGEXPR`, `GROUP` to `LOCATE_REGEXPR` and `SUBSTR[ING]_REGEXPR`; `OCCURRENCES_REGEXPR` takes only `FLAG`, `IN` and `FROM`. Catalog roles `special-call` (this rule's heuristic skips the call) and `regexpr-clause-call`: the consuming parser reads the clause list (`HANA-SYN-042`, *Parser-reported comma, operator and clause mistakes*). Each clause word (catalog role `regexpr-clause`: `FLAG`, `IN`, `WITH`, `FROM`, `OCCURRENCE`, `GROUP`) ends the expression before it, and the expression after it keeps the operator checks (`REPLACE_REGEXPR('a' IN s ||)` is a dangling operator). The syntax of each function comes from its `builtin-functions.json` signature (`REGEXPR_CALL_SYNTAX`, generated by `npm run build:keywords`): the clause words in the order of the signature, `IN` required (outside `[ ... ]`), the keywords before the pattern (the `values` of `<regex_position_start_or_after>`, `START | AFTER`) and the keyword values of a clause (`<regex_replace_occurrence>`: `ALL`). The parser accepts each clause at most once, in that order, and only the clauses, prefix words and keyword values of the function. The reserved `START` before the pattern is always the prefix word; the non-reserved `AFTER` only when the pattern follows it, so before `)` or a reserved clause word (`IN`, `WITH`, `FROM`, `GROUP`) it is the pattern, a column (`LOCATE_REGEXPR(after IN s)`). The non-reserved `FLAG` and `OCCURRENCE` may name columns too. Every call is checked, also in a statement the parser does not consume (`MERGE INTO ... WHEN MATCHED THEN UPDATE SET c = REPLACE_REGEXPR(...)`, a generated column), after a construct it does not model, and after the statement's own issue (*De-duplication* of `HANA-SYN-042`). The calls are not checked only in the sections where the parser does not run (`HANA-SYN-003` / `HANA-SYN-020` errors, `##IF` conditional compilation).

    > Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "LOCATE_REGEXPR Function (String)", "OCCURRENCES_REGEXPR Function (String)", "REPLACE_REGEXPR Function (String)", "SUBSTRING_REGEXPR Function (String)" § Syntax; SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "LOCATE_REGEXPR Function (String)", "OCCURRENCES_REGEXPR Function (String)", "REPLACE_REGEXPR Function (String)", "SUBSTRING_REGEXPR Function (String)" § Syntax
  - **Hint pushdown `[CLOUD]`** (`sql-sqlscript.md` §4.16): in `WITH HINT ( ... )`, one `REMOTE` directly after a hint name belongs to that hint (`USE_OLAP_PLAN REMOTE, NO_AGGR_THRU_JOIN REMOTE`). Two hints without a comma, or `REMOTE REMOTE`, still miss a `,`.
  - **Series functions with a `SERIES TABLE <t>` argument `[XSC]` `[XSA]` `[HDI]`** (§4.7): `SERIES_GENERATE*(SERIES TABLE t [, <min> [, <max>]])`, `SERIES_DISAGGREGATE*`, `SERIES_ROUND`, ... The argument list is validated by the consuming parser, where `SERIES TABLE <t>` is one argument and two adjacent arguments are a missing `,` (`Expected ',' before argument ''2024-01-01''.`).
  - **Keyword lists:** the parts of some lists start with words and have no `,` between them. A word of catalog role `keyword-list-word` starts such a part inside the list of a word with role `keyword-list-paren`; the values of one part still need their commas (`SET 'a' = '1' 'b' = '2'` misses one).

    | List | Parts |
    | :--- | :--- |
    | `WITH ANNOTATIONS ( ... )` of tables and views `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | `SET '<key>' = '<value>', ...`, `UNSET '<key>', ...`, `COLUMN <column>` and `PARAMETER <parameter>` before their `SET` / `UNSET` |
    | `WITH SCHEMA FLEXIBILITY ( ... )` of column tables `[XSC]` `[XSA]` `[HDI]` | `[NO] RECLAIM`, `[NO] DEFAULT DATA TYPE [<type> \| *]`, `[NO] AUTO DATA TYPE PROMOTION` |
    | `XMLNAMESPACE ( ... )` in `XMLTABLE` `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | `'<url>' AS '<alias>', ...`, `DEFAULT '<url>'` |

    > Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE VIEW Statement (Data Definition)", "ALTER VIEW Statement (Data Definition)" § `<with_annotation_clause>`, "CREATE TABLE Statement (Data Definition)" § `<schema_flexibility_option>`, "XMLTABLE Function (String)" § `<XML_namespace_clause>`; SAP HANA Cloud, SAP HANA Database SQL Reference Guide, the topics of the same names
  - **Series order of an aggregate** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: the last argument of `AUTO_CORR`, `CROSS_CORR` and `DFT` may be followed by `SERIES ( ... )`, as by `ORDER BY` (`AUTO_CORR(v, 8 SERIES (PERIOD FOR SERIES (d) ...))`). The series definition is not checked.

    > Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "AUTO_CORR Function (Aggregate)", "CROSS_CORR Function (Aggregate)", "DFT Function (Aggregate)" § `<series_orderby>`
  - **Group of a `MAP_REDUCE` mapper** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: `GROUP BY <column>, ... AS <name>` belongs to the second argument, and a `,` separates it from the reducer. `MAP_REDUCE(:t, f_map(:t.id) GROUP BY id AS x f_reduce(x.id, x))` misses it: `Expected ',' before 'f_reduce'.` This holds for the value of an assignment and for the statement (`HANA-SYN-041`).

    > Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Map Reduce Operator" § Syntax; SAP HANA Cloud, SAP HANA SQLScript Reference, "MAP_REDUCE Operator" § Syntax
  - **Parameters of a hint:** `VECTOR_INDEX (<column> OPTIONS '<json>')` `[CLOUD]` and `COLUMN_VIEW_ESTIMATION (RECORD COUNT)` `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` are one parameter each. Other parameters are separated by commas.

    > Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "HINT Details"; SAP HANA SQL Reference Guide for SAP HANA Platform, "HINT Details"
  - **JSON objects as values** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: in `VALUES ({id: 1, "state": :s})` a `:` separates a key from its value, also when it is read as part of a variable (`{state:s}`). Two members, or two objects, without a `,` still miss one.
  - **Range of a table variable operator** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: `:<table_variable>.DELETE(<start>..<end>)` takes one range, whose bounds are expressions.

    > Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Modifying the Content of Table Variables" § Delete
  - **Audited columns of a virtual table** `[CLOUD]`: `AUDIT { READ | NONE }` after the type of a column in `CREATE VIRTUAL TABLE` belongs to that column, as in `CREATE TABLE`.

    > Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "CREATE VIRTUAL TABLE Statement (Data Definition)" § `<column_audit>`
  - **`OPENCYPHER_TABLE` `[HDI]` `[CLOUD]`** (§4.4): `GRAPH WORKSPACE <ws> QUERY '<cypher>' [PARAMETERS ( ... )]`; the nested `PARAMETERS ( ... )` list is still checked.
  - **`JSON_VALUE` / `JSON_QUERY` `[XSA]` `[HDI]` `[CLOUD]`:** `<ctx>, <path>` is checked as a normal argument list; checking stops at the first trailing clause keyword (`RETURNING`, `WITH`, `WITHOUT`, `ERROR`, `NULL`, `DEFAULT`, `EMPTY`, `ON`). Nested type arguments (`RETURNING DECIMAL(10, 2)`) are still checked.
  - **`LOCALTOUTC` / `UTCTOLOCAL` `[CLOUD]`:** the last argument may be followed by an error handling clause, `ERROR ON ERROR`, `NULL ON ERROR` or `DEFAULT '<value>' ON ERROR` (`LOCALTOUTC(:ts, 'EST', 'sap' NULL ON ERROR)`). Checking stops there, as for the JSON functions (catalog role `json-clause-function`).

    > Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "LOCALTOUTC Function (Datetime)" § Syntax, "UTCTOLOCAL Function (Datetime)" § Syntax
- **QuickFix (`Insert ','`):** Inserts `,` immediately after the preceding element token.

### `HANA-SYN-024` — Missing, Dangling, or Consecutive SQL Operator & Trailing Comma
- **Severity:** `error`
- **Target Extensions:** SQL, SQLScript, HDI DDL (`.hdbprocedure`, `.hdbfunction`, `.hdbtablefunction`, `.hdbtable`, `.hdbview`, `.hdbtabletype`, `.hdbindex`, etc.), `.hdbmigrationtable`.
- **Platform Scope:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
- **Reported by:** the consuming parser inside the statements it parses (`HANA-SYN-042`, *Parser-reported comma, operator and clause mistakes*), the token heuristic of `syntax.ts` everywhere else (*Parser-backed statement families*). Both use the triggers, messages and QuickFixes below.
- **AST / Token Trigger:** Emitted inside SQL expression contexts (`SELECT` items, `WHERE`, `ON`, `HAVING`, `WHEN`, `THEN`, `ELSE`, `SET`, `VALUES`, `RETURN`, `:=`, and parenthesized scalar expressions `(...)`):
  1. **Missing Binary / Comparison / Logical Operator:**
     - Adjacent value operands without an operator inside `WHERE`, `ON`, `HAVING`, `WHEN`, `THEN`, `ELSE`, `SET`, `RETURN`, `:=`, or parenthesized scalar expressions `(...)` (e.g., `WHERE "PRICE" :im_min_price`, `AND "IS_ACTIVE" TRUE`, `(1.0 :im_tax_rate)`, `WHERE "PRICE" >= :im_min_price "IS_ACTIVE" = TRUE`).
     - An `ON` condition also ends at a `,`: the next table of the `FROM` list follows it (`FROM t JOIN u ON t.a = u.a, v AS w`). A parenthesized query with a set operator, `ORDER BY` or `LIMIT` after it is the start of a query, not an operand (`RETURN (SELECT ...) UNION (SELECT ...);`, `a IN ((SELECT ...) UNION (SELECT ...))`). A statement that starts with such a query is checked like any other query (`(SELECT ...) UNION ALL;` lacks its second query, `HANA-SYN-025`).
     - Unqualified double-quoted column identifier `"COL"` (not schema/object-qualified via `.`, not containing `::`, and not preceded by DDL/DML target keywords) followed immediately by `(` inside an expression (e.g., `"PRICE" (1.0 + :im_tax_rate)`). The function argument of `MAP_MERGE` and `MAP_REDUCE` is a call, with or without a blank (`MAP_MERGE(:lt_in, "f_map" (:lt_in.id))`).
     - Preserves valid SQL predicates and multi-token constructs: `IS [NOT] NULL|TRUE|FALSE|UNKNOWN`, `[NOT] BETWEEN ... AND ...`, `[NOT] IN (...)`, `[NOT] LIKE ... [ESCAPE ...]`, `[NOT] LIKE_REGEXPR <pattern> [FLAG <flags>]` (`LIKE_REGEXPR 'x' 'i'` without `FLAG` is still flagged), `CASE ... WHEN ... THEN ... ELSE ... END`, typed literals (`DATE '...'`, `TIMESTAMP '...'`, `INTERVAL '...' UNIT`), `CAST(... AS ...)`, `EXTRACT(... FROM ...)`, `TRIM(... FROM ...)`, `SUBSTRING(... FROM ... FOR ...)`, `ANY`/`ALL`/`SOME`/`EXISTS`, `OVER (...)`, `WITHIN GROUP (...)`, `FILTER (...)`, `AT TIME ZONE ...`, `COLLATE ...`, `ASC`/`DESC`/`NULLS FIRST|LAST`.
  2. **Dangling / Leading Binary Operator:** Binary operator (`*`, `/`, `+`, `-`, `||`, `=`, `!=`, `<>`, `<`, `>`, `<=`, `>=`) at the end of an expression before `AS`, `,`, `;`, `)`, `END`, or a clause boundary (`FROM`, `WHERE`, `GROUP`, `ORDER`, `HAVING`, `LIMIT`, `UNION`, `AND`, `OR`, `WHEN`, `THEN`, `ELSE`), or non-unary operator (`*`, `/`, `||`, `=`, `!=`, `<>`, `<`, `>`, `<=`, `>=`) at expression start.
  3. **Consecutive Binary Operators:** Two incompatible binary operators side-by-side (`a * / b`, `a >= = b`, `a = = b`), excluding unary `+`, `-`, `NOT`, `PRIOR`, `NEW`, `BINARY`. The same operator twice gets `Remove duplicate '='` (preferred); two different operators get `Remove '*'` and `Remove '/'` (neither preferred).
     A glued dot run (`a...b`, item 6) is one mistake: a missing-comma diagnostic inside its span (`HANA-SYN-023`) is dropped.
  4. **Trailing Comma (`QuickFix: Remove trailing ','`):** Comma immediately before closing `)` in SQL lists (`DECIMAL(3, 2,)`, `RETURNS TABLE ("A" INT,)`), before `;`, or before major query clause keywords (`SELECT "A", FROM "T"`).
  5. **Consecutive / Leading Comma (`QuickFix: Remove extra ','` / `Remove leading ','`):** Two or more commas separated only by whitespace or comments (`a,,b`, `INVOKER,,,,`; one diagnostic per run spanning the extra commas), or a comma immediately after `(` (`INSERT INTO A (, ab)`).
  6. **Stray `.` Separator (`QuickFix: Remove '.'`):** A `.` that ends a number belongs to it (`1.`, `1.E3`, `sql-sqlscript.md` §2). Any other `.` must sit between two name parts: left operand is an identifier, quoted identifier, `:var`, `::sysvar`, `)` or `]`; right operand is an identifier, quoted identifier, or `*` (`t.*`). A run of glued dots other than a single `..` range separator (`...`, `a...b`, `.` glued to `..`) is reported once. `..` itself is valid only as the `FOR i IN a..b` range separator. The `...` of the any table type is valid too: `<name> TABLE(...)` or `TABLE (...)` as the type of a parameter in the parameter list of a `[CREATE] PROCEDURE | FUNCTION <name> (` header or of a library member, with nothing but the `...` between the parentheses (SAP HANA SQLScript Reference for SAP HANA Platform, "Any Table Type Parameter" § Syntax, `<any_table_type>`). Any other `...` is still reported (`a...b`, `SELECT ... FROM`, `TABLE(a ...)`, `DECLARE v TABLE(...)`, `RETURNS TABLE(...)`, where the any table type is not allowed). A `.` before the column list of a table variable operation is valid (`:tv.(a, b).INSERT(...)`, `:tv.(a, b).UPDATE(...)`, `tv.(a, b)[i] = (...)`, `sql-sqlscript.md` §4.1b): the list holds only names separated by `,`, glued to the `.`, and is followed by `.INSERT(` / `.UPDATE(` or `[`. A malformed list (`:tv.(a b).INSERT(...)`) is still a stray `.`. A `.` between the remote source name after `AT` and a string literal is valid too: `CREATE VIRTUAL TABLE t AT FILES_SRC.'/lake/path/' AS DELTA` (SQL on Files path, `sql-sqlscript.md` §4.16). Any other `x.'a'` is still a stray `.`.
  7. **`IN` List Without Parentheses** (consuming parser): `IN` followed by a value (literal, quoted identifier, parameter or a word that is not a keyword) instead of `(` or a table variable (`a IN 1, 2`). The guides write every `IN` list and subquery in parentheses; the `<search_in_expression_list>` production omits them, as it does for `<subquery>`, which is always parenthesized. Span: the first value. Message: `Expected '(' before '1': the values after 'IN' are enclosed in parentheses.` When the list ends at a clause word other than `AND` / `OR` / `AS` / `ON`, at `;` or at the statement end, QuickFix `Enclose the IN list in parentheses` (preferred) inserts `(` before the first value and `)` after the last; a list that ends at `AND` / `OR` or `)` gets no QuickFix, since its extent is unknown. Not reported inside the arguments of a call, where `IN` takes a plain operand (`SUBSTR_REGEXPR('[0-9]+' IN s)`, `SCORE('x' IN c)`), nor when a data type follows the value (`DEFAULT '' IN p INT`: the next view or routine parameter after a missing `,`, `HANA-SYN-023`).
     > Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "IN Predicate" § Syntax, § Examples; "SELECT Statement (Data Manipulation)" § Syntax (`<subquery>`)
  8. **Repeated or Conflicting Modifier** (consuming parser): `DISTINCT` / `ALL` after `SELECT [TOP n] DISTINCT | ALL` or after the `DISTINCT` / `ALL` of an aggregate argument, and `ASC` / `DESC` after the `ASC` / `DESC` of a query or window `ORDER BY` item. Span: the second word. Message: `Unexpected 'DESC' after 'ASC'.` QuickFix: `Remove duplicate 'DISTINCT'` (preferred) for the same word twice, `Remove 'DESC'` (not preferred) for two different words, since either may be the intended one. Special-syntax calls are not checked.
     > Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SELECT Statement (Data Manipulation)" § Syntax (`<select_clause>`, `<order_by_expression>`); "Window Functions and the Window Specification" § Syntax
- **Variables named like statements:** the first word of a statement in a block names a variable when `=`, `:=`, `[` or `.` follows it, also when it is a statement verb that is not reserved (`signal = 1;`, `explain[1] = 2;`, `continue = 0;`). Every syntax check reads such a statement as an assignment.
- **Columns and aliases named like clause words:** `OFFSET`, `WINDOW`, `OPTION`, `BULK`, `RETURNING`, `NULLS` and the words of a join cardinality `ONE`, `MANY` and `EXACT` (catalog role `clause-or-column`) start or end a clause but are not reserved, so a column may have their name (`ORDER BY a, offset`). Every syntax check reads such a word as a column when both of these hold (`isClauseWordColumn` in `src/analyzer/clause-columns.ts`):
  - It follows an operator, `,`, `(`, `AS` or a word that an operand follows (catalog role `column-slot-prev`: `SELECT`, `BY`, `WHERE`, `ON`, ...).
  - What comes next can only follow an operand: an operator, `,`, `)`, `[` (the filter of an association, `offset[a > 1].b`), `]`, `.`, `;`, the end, `AS`, a predicate word, `ASC`, `DESC`, `NULLS`, `ROWS`, `RANGE` or the next clause; the cardinality of the next join (`ON a.x = offset MANY TO ONE JOIN c`), unless the word is a part of it (`EXACT ONE TO`); or an alias before `,` or `FROM`. `FIRST` and `LAST` do not count (`NULLS LAST`).

  It is an alias, with or without `AS`, when both of these hold:
  - It follows a select item, or a table reference that has no alias yet: a name, a table function, a filter, a subquery, a table variable, the source of `MERGE INTO`, or the target of `UPDATE`, `DELETE` and `MERGE INTO`.
  - What comes next is the end, `,`, `;`, `)`, or a word that no value or name of the clause can be: after a select item `FROM`, `INTO` or a set operator, after a table reference a reserved word, a join word or the next clause (`FROM t JOIN u offset ON ...`). `FROM t WINDOW w AS (...)` is the clause, and `t EXACT ONE TO MANY JOIN u` a join cardinality.

  Where a table is expected, after `FROM`, `JOIN`, `USING` or a `,` between tables, it is the name of a table (`FROM offset x`), unless a number or a parameter follows. `HANA-PERF-023` does not check a query that ends the text with `MANY`, `ONE` or `EXACT` after a table (`FROM a, b MANY`): the word may be an alias or start a join that is being typed.

  A part of a qualified name (`t.offset`) is always a column. Anything else is the clause: `ORDER BY a, OFFSET 5`, `GROUP BY a, WINDOW w AS (...)`. The readers of select lists, `FROM` clauses and conditions make the same distinction (`query-shape.ts`, `workspace-index.md` §3.8; `HANA-PERF-023`, `HANA-LINT-415`). When SAP HANA Cloud is the only target platform, `WINDOW` is reserved there and stays a clause word.
  > Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Reserved Words"; SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "Reserved Words"; "SELECT Statement (Data Manipulation)" § Syntax (`<limit_clause>`, `<association_expression>`)
- **Name Suffixes and Positioned DML `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` (`sql-sqlscript.md` §4.1b):** these continue the operand on their left instead of starting a second one, in conditions, assignments and `SELECT` lists (also for `HANA-SYN-023` and `HANA-SYN-042`):
  - a cursor attribute glued to its cursor name, `c::ISCLOSED` / `c::NOTFOUND` / `c::ROWCOUNT` (catalog role `cursor-attribute`);
  - a library member reference, `lib:member` (`IF :v > lim:max_value THEN`, `SELECT mylib:phi FROM DUMMY`), also with a schema or double quotes, and with blanks around the `:` where `sql-sqlscript.md` §4.1b reads a member. The parser reads it as one name. With blanks, it stays a missing operator or `,` (`x = n :v;`, `CALL p(a :b);`) when the text shows that the name before the `:` is no library:
    - a symbol of the routine that is visible there: a variable, a parameter, a cursor (`sql-intellisense.md` §8.2);
    - a column: the name is one elsewhere in the statement (`SELECT n FROM t WHERE m = n :v`), a `CREATE TABLE` of the text defines it for a table of the statement, or the name before its `.` is a table or an alias of the statement (`o.n :v`).

    A column that only another file or the database defines is not known: `SELECT n :v FROM t` alone has no finding.
  - `c:ISCLOSED` with a single `:`, where `c` is a cursor declared in the section (`DECLARE CURSOR c` / `DECLARE c CURSOR`) and the member is a cursor attribute, is reported: `Cursor attribute 'ISCLOSED' of cursor 'c' is written with '::' ('c::ISCLOSED').`, QuickFix `Replace ':' with '::'`.
  - `UPDATE ... WHERE CURRENT OF <cursor>` and `DELETE FROM ... WHERE CURRENT OF <cursor>` are not a condition. `WHERE CURRENT <cursor>` without `OF` before the statement end is left to the consuming parser (`HANA-SYN-042`, QuickFix `Insert 'OF'`).
- **Clause Terminator Exceptions `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`:**
  - `LEFT` / `RIGHT` end a `WHERE` / `ON` / `HAVING` condition only as a join keyword (`LEFT [OUTER] JOIN`). Immediately followed by `(` they are the `LEFT(<str>, <n>)` / `RIGHT(<str>, <n>)` string functions and are operands (`WHERE x = 1 AND LEFT(c, 6) = :v` is valid; `WHERE x = 1 AND LEFT JOIN u ...` still reports the dangling `AND`).
  - A join cardinality ends an `ON` condition like a join word: `MANY`, `ONE`, `EXACT` or `EXACT ONE` followed by `TO` (`ON a.x = b.x MANY TO ONE JOIN c ON ...`). Its words are no operands, also when the rest of the join is missing (`HANA-SYN-025` item 7). Without the `TO`, the word is a column (`ON a.x = b.x one = 1` misses an operator).
  - The `CASE` of a `CASE JOIN` is no `CASE` expression: `JOIN` follows it, or it follows the second side of a join cardinality (`LEFT OUTER MANY TO ONE CASE`). Its branches hold conditions, columns and tables, not values, so `RETURN (city) FROM depots` misses no operator. The conditions after `WHEN` (up to `THEN`) and `ON` (up to the next `WHEN`, `ELSE` or `END`) are checked like any other condition. The `END` closes the join, and the clauses after it are checked as usual. This also holds in statements that the consuming parser does not model (`ALTER VIEW v AS SELECT ...`).
  - `WHERE`, `HAVING` and `UNTIL` of administration statements:
    - In `EXPORT <objects> WHERE | HAVING <condition> AS <format> INTO <path>`, the `AS` ends the condition, and so does the `,` before the next object. `WHERE AS` and `HAVING AS` miss their condition (`HANA-SYN-025`).
    - In `ALTER | DROP | REFRESH STATISTICS ... HAVING <properties>`, `HAVING` is followed by properties of the statistics (`HAVING TYPE HISTOGRAM`), not by a condition.
    - In `RECOVER DATABASE ... UNTIL TIMESTAMP '<time>' | UNTIL LOG POSITION <n> AT VOLUME <id>`, `UNTIL` names a point in time, and the options after it are no operands.
    > Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "EXPORT Statement (Data Import Export)" § Syntax; "DROP STATISTICS Statement (Data Definition)" § Syntax; "RECOVER DATABASE Statement (Backup and Recovery)" § Syntax
  - `$$?$$` in the query of a statement hint is one operand, like `$$LIST$$` (`sql-sqlscript.md` §4.17).
  - `SET` starts `<col> = <expr>` assignments only in `UPDATE <t> [[AS] <alias>] SET`, `MERGE ... THEN UPDATE SET` and `[RE]SIGNAL ... SET MESSAGE_TEXT`. Every other `SET` (`SET SCHEMA`, `SET '<key>' = '<value>'`, `EXPLAIN PLAN SET STATEMENT_NAME`, `SET PARAMETER` of user groups and users, `ALTER SYSTEM ALTER CONFIGURATION ... SET (...) = <value> WITH RECONFIGURE`, `ON UPDATE SET NULL`) is a clause of a statement the consuming parser models or that is long tail. An assignment also ends at `WHEN` (the next `MERGE INTO ... WHEN [NOT] MATCHED THEN ...` branch) and at `WITH` (`WITH HINT (...)`).
- **Hierarchy Function Clauses `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`:** tokens at the top level of a clause-syntax `HIERARCHY*` call (the 9 functions listed under `HANA-SYN-023`) are not checked by this rule. The consuming parser validates the clause list and its `START WHERE` / `WHERE` / `JOIN ... ON` conditions (`HANA-SYN-042`, §4.5). Nested parentheses (`SOURCE (SELECT ...)`, `MEASURES (...)`, function calls) are still checked here. The hierarchy clause words are non-reserved, so outside hierarchy calls `WHERE depth = 1 AND valid = 'Y'` treats them as columns, and `WHERE a = 1 DEPTH 2` is still flagged.
- **Search and Text Mining Calls `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`:** the top level of a `clause-syntax-call` (`SCORE`, `GROUP_SCORE`, `TM_*`) and the column list after `IN` inside `SCORE` / `GROUP_SCORE` are not checked by this rule, so `RETURN TOP 5` or `IN (a FUZZY MINIMAL SCORE 0.7)` is no missing operator (see `HANA-SYN-023`).

### `HANA-SYN-025` — Incomplete SQL Clause or Missing Statement Semicolon
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "CREATE PROCEDURE" § Syntax (`<proc_stmt_list>`, `<proc_block>`, `<proc_assign>`, `<proc_if>`, `<proc_for>`) … "User-Defined Libraries" (`<lib_proc_func>`)

- **Severity:** `error`
- **Target Extensions:** SQL, SQLScript, HDI DDL, `.hdbmigrationtable`.
- **Platform Scope:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
- **Reported by:** the consuming parser inside the statements it parses (`HANA-SYN-042`, *Parser-reported comma, operator and clause mistakes*), the token heuristic of `syntax.ts` everywhere else (*Parser-backed statement families*), and the statement walker for items 2b, 2c and 6. All use the triggers, messages and QuickFixes below. The mutation sweep (`conformance-harness.md` §3) removes each `;` of items 2 and 6 from the valid samples and fixtures and requires an error.
- **AST / Token Trigger:**
  1. **Incomplete / Empty SQL Clauses:** `SELECT` immediately followed by `FROM`/`WHERE`/`;` without a projection list (`SELECT FROM "T"`) (a `SELECT` that is a privilege name, see *Privilege `SELECT`* below, is not a query), `FROM` without a table reference, in a query and in `UPDATE ... FROM` alike: immediately followed by a word of catalog role `incomplete-from-follow` (`WHERE`, `GROUP`, `HAVING`, `ORDER`, `LIMIT`, a set operator, `WITH`, `FOR`, `END`), `;`, `)`, `,`, the end, a join word (a reserved word of catalog role `join-starter`; not a call such as `LEFT(`), a join cardinality (`MANY TO ONE`), or, inside a block, a statement on the next line (an assignment to a variable of the section, `<v> :=`, or a word of catalog role `unambiguous-statement-start`: `lt = SELECT a FROM` + newline + `lt2 = SELECT ...`, reported as the missing table reference before `lt2`), or `WHERE` immediately followed by `AND`/`OR`/`GROUP`/`HAVING`/`ORDER`/`;`/`END` without a condition predicate. A word that is not reserved may name the table: `FROM one`, `FROM many m` and `FROM offset` are complete, and `OFFSET` counts as the clause only before its row count (`FROM OFFSET 5`). The table reference after a `JOIN` or a `,` of the `FROM` clause is item 7.
  2. **Missing `;` Between Statements in `BEGIN ... END` (`QuickFix: Insert ';'`):** Every statement of a block's statement list ends with `;`, the last one before `END`, `ELSE` or `ELSEIF` included, and so does a compound statement (`END IF;`, `END FOR;`, a nested `BEGIN ... END;`) and a library member (`PUBLIC PROCEDURE p AS BEGIN ... END;`). Inside `BEGIN ... END` compound blocks at `parenDepth === 0`, the `;` is missing when:
     - **a. A statement starter follows on a new line:** a statement is followed on a subsequent line by a new statement starter without an intervening `;`, operator, `,`, `(`, `[`, `.`, `::`, `=`, `:=`, `=>` or word of catalog role `block-end-stop-prev` (`BEGIN`, `IF`, `WHILE`, `THEN`, `ELSE`, `DO`, `AS`, `UNION`, `FROM`, `RETURN`, ...), except the kind word that ends `END FOR | IF | LOOP | WHILE` (catalog role `end-compound-suffix`: `END FOR` + newline + `FOR i IN ...` misses its `;`), and not as the action after a handler's condition list (`DECLARE EXIT HANDLER FOR SQLEXCEPTION` + newline + `IF ...`, see `HANA-SYN-020` *Handler action*). `SIGNAL` and `RESIGNAL` do not carry the role: only a condition name, `SQL_ERROR_CODE <n>` or `SET MESSAGE_TEXT` continues them, so `RESIGNAL` + newline + `CALL p();` is a missing `;`, which the consuming parser reports before it reads a condition name. Starters: `RETURN`, `DECLARE`, `IF ... THEN`, `WHILE`, `FOR <v> IN | AS ... DO` (not a query's `FOR UPDATE`), `LOOP`, `INSERT`, `UPDATE`, `DELETE`, `UPSERT`, `MERGE`, `CALL`, `EXEC`, `EXECUTE`, `SIGNAL`, `RESIGNAL`, `OPEN`, `FETCH`, `CLOSE`, `COMMIT`, `ROLLBACK`, `WITH SQL STATISTICS`, `<ident> :=` (not the type of a declaration: `DECLARE n CONSTANT` + newline + `INTEGER := 1;`), a pragma `@<name>[(...)]` (it prefixes the next statement, and no statement goes on with it: `DECLARE a INT = 1` + newline + `@AnalyzerSuppress('X')` -> `Missing ';' at end of preceding statement before '@AnalyzerSuppress'.`), and:
       - **A DDL statement after a query, DML or SQLScript statement:** a word of catalog role `ddl-statement` (`CREATE`, `ALTER`, `DROP`, `RENAME`, `TRUNCATE`) after a `DECLARE`, a query, an assignment, `INSERT` / `UPSERT` / `REPLACE`, `UPDATE`, `DELETE`, `CALL`, `RETURN`, `EXEC`, `SIGNAL` or `RESIGNAL` (`DECLARE v INTEGER` + newline + `CREATE COLUMN TABLE t (a INT);`, `SELECT ... FROM t WHERE a = 1` + newline + `DROP TABLE t;`). No clause of these statements starts with a DDL verb. The consuming parser decides by the statement it parses; the token heuristic counts a DDL verb as a starter while an expression context (`WHERE`, a select list, `SET`, ...) is open at depth 0. After a DDL statement a DDL verb is not a starter: `ALTER TABLE t` + newline + `DROP (a)` is one statement. A cursor query (`DECLARE c CURSOR FOR SELECT ...`) and an initializer (`DEFAULT 0`) keep their own checks.
       - **An assignment to a variable of the section:** `<v> = ...`, `<v>[<index>] = ...` or `:<v>.<method>(...)`, where `<v>` is declared with `DECLARE` (`DECLARE a, b INT`), is a routine parameter (`IN | OUT | INOUT <v>`), a `FOR` loop variable (`FOR <v> IN | AS`) or the target of an assignment that starts a statement elsewhere in the section (`<v> = SELECT ...`). After a statement that can take `<name> = ...` as an operand or a column assignment, any other name before `=` stays one: `WHERE a = 1` + newline + `b = 2` is a missing operator (`HANA-SYN-024`), `SET a = 1` + newline + `b = 2` a missing `,`.
       - **An assignment to any other name after a statement that takes no `<name> = ...`:** `<name> = ...`, `<name>[<index>] = ...` or `<name>.<field> = ...`, where `<name>` is not a reserved word. It is typically the only assignment of a table variable, which needs no declaration: `DECLARE a TABLE (t INTEGER)` + newline + `c = :a;`, `:a.INSERT((4))` + newline + `c = :a;`, `CALL p(1)`, `COMMIT`, `x = :y + 1` or `DROP TABLE t` + newline + `c = :a;`. It does not apply when the statement before:
         - is a query, `INSERT`, `UPSERT`, `REPLACE`, `UPDATE`, `DELETE` or `MERGE` (catalog role `name-equals-statement`, with the words of the next point), or has a `SELECT`, or a `SET` other than its first word (`SET '<key>' = '<value>'`), at depth 0 (`lt = SELECT ... FROM t` + newline + `c = :a;` may be a condition without its `WHERE`), except the `SET MESSAGE_TEXT = <message>` of `SIGNAL` / `RESIGNAL`;
         - is the head of a compound statement (`IF a = 1` + newline + `b = 2 THEN`);
         - is a `DECLARE` that still lacks its type (`DECLARE v` + newline + `my_type = 1;` declares `v` of type `my_type`);
         - is a `SIGNAL` or `RESIGNAL` and the name is `MESSAGE_TEXT` (its `SET` is missing, `HANA-SYN-042` *Signals*).
       - **A label:** `<label>: BEGIN | FOR | LOOP | WHILE` (`x = 1` + newline + `load: BEGIN`), whatever the name of the label.
       - **A nested `BEGIN`:** the word is reserved, so it starts a block after every statement, a query included (`SELECT a INTO x FROM t` + newline + `BEGIN`). It belongs to the text before it, and no `;` is missing, when it is the `BEGIN` of an `SQL FUNCTION` in a query, of a routine, of a `DO` with parameters or of an exception handler. After the header of an `IF`, `WHILE` or `FOR` without its `THEN` or `DO`, item 9 reports that word.
       - **`BREAK;` and `CONTINUE;`:** the word with its `;` right after it. The two words are not reserved, so they start no statement where a name can stand:
         - right after the last table of a `FROM` or `JOIN` that has no alias yet: `SELECT a INTO x FROM t` + newline + `BREAK;` gives `t` the alias `BREAK`, which is valid, so there is no finding. The same holds after `FROM t FOR SYSTEM_TIME AS OF '<time>'`, after `DELETE FROM t` and in a query whose last clause is the select list or `INTO`. Everywhere else in a query or DML statement the `;` is missing: after an alias (`FROM t u`), `WHERE a = 1`, `ON t.a = u.a`, `GROUP BY a`, `ORDER BY a DESC`, `LIMIT 1`, `SET a = 1` or `VALUES (1)`;
         - as the type of a `DECLARE` without one, and after a word that a value follows (catalog roles `column-slot-prev`, `paren-expression-prev` and `value-prev`): `DECLARE y INT DEFAULT` + newline + `break;`;
         - after a keyword of any other statement, which a name may follow: `OPEN` + newline + `break;`, `DROP TABLE` + newline + `break;`. A declaration, an assignment, `COMMIT` and `ROLLBACK` may end with a keyword (`x = NULL` + newline + `BREAK;` misses its `;`);
         - in the header of an `IF`, `WHILE` or `FOR` without its `THEN` or `DO` (item 9).

         One predicate (`leavesLoopAfterMissingSemicolon`, `src/analyzer/sql-statements.ts`) serves the token heuristic and the consuming parser.
       - **`MAP_REDUCE(`:** the statement of `HANA-SYN-041`. No clause goes on with it on a new line, and it is no alias there: `lt = SELECT a FROM t` + newline + `MAP_REDUCE(...);`. After `=` it is the value of the assignment.
       - **A library call without `CALL`:** `<library>:<member>(...)` that is a whole statement: a `;`, `END`, `ELSE`, `ELSEIF`, `WHEN`, the end or another such call on the next line follows its `)` (`lt = SELECT a FROM t` + newline + `LIB:PRINT_LINE('x');`). When anything else follows, the call is an operand: `SELECT a` + newline + `lib:f(b) FROM t` misses a `,` (`HANA-SYN-023`). It is an operand too after a word that a value follows (catalog roles `column-slot-prev`, `paren-expression-prev` and `value-prev`): `LIMIT` + newline + `lib:f_max();`.
       - **`SELECT`** or a common table expression (`WITH c [(<columns>)] AS (`, also `WITH c [(<columns>)] (SELECT` without its `AS`, item 7), unless the query belongs to the statement: a word of catalog role `subselect-context` precedes it at depth 0, not as a method name after `.` (`:lt.INSERT(...)`) and, for `WITH`, only when it starts a common table expression or `WITH SQL STATISTICS` (`INSERT INTO t` + newline + `SELECT`, `WITH c AS (...)` + newline + `SELECT`; a `WITH` clause takes no query, so `... WITH SYSTEM VERSIONING HISTORY TABLE h` + newline + `SELECT` is a missing `;`), or it directly follows a set operator, `<set operator> ALL | DISTINCT`, `AS`, or the `DEFAULT` of a declaration (`DECLARE lt TABLE (a INTEGER) DEFAULT` + newline + `SELECT ...`). A column alias `AS` or a set operator earlier in the statement does not make a later `SELECT` part of it: `lt = SELECT a AS x FROM t ORDER BY x` + newline + `SELECT COUNT(*) INTO n FROM :lt;` is a missing `;`. `CREATE` and `ALTER` do not carry the role: the query of `CREATE TABLE ... AS (<subquery>)` is in parentheses and that of `CREATE | ALTER VIEW ... AS <query>` follows `AS`, so a `SELECT` on a new line after a complete DDL statement is a missing `;` (`CREATE COLUMN TABLE t (a INT)` + newline + `SELECT ...`).
     - **b. A block keyword follows the statement:** a statement of a block is directly followed, on the same line or a later one, by the `END`, `ELSE`, `ELSEIF` or `WHEN` that ends its statement list (`IF :n > 0 THEN x = 1 END IF;`, `THEN x = 'A' ELSE x = 'B'; END IF;`, `BEGIN x = 1 END;`). The statement walker (`sql-statements.ts`) reports it: it owns the statement extents and ends a statement at that keyword when no `;` comes first. Span: the keyword. The `WHEN [NOT] MATCHED` of a `MERGE` statement in a branch of a `CASE` statement belongs to the `MERGE`, so the scan goes on over it. Not reported when the statement already has a diagnostic (a cascade), or in a `LIBRARY` body (`HANA-SYN-029`).
     - **c. A statement follows a compound statement:** the `END [IF | WHILE | FOR | LOOP | CASE]` of a compound statement of a block, or the `END` of a library member, is followed by anything but `;` (`END FOR` + newline + `x = 1;`, `END IF END;`, `END` + newline + `PUBLIC FUNCTION ...`). The statement walker reports it on the next token. A top-level routine body keeps its optional final `;` (headerless HDI artifacts, `.hdbprocedure`); a statement after it is item 6a. `END` + newline + `END` is the outer block's `END`, never a block label (`END <label>;`), and neither is a SQL or SQLScript statement verb (`END` + newline + `COMMIT;`) unless the block has that label (`HANA-SYN-020` *End label*).

     A block header `BEGIN AUTONOMOUS TRANSACTION | SEQUENTIAL EXECUTION | PARALLEL EXECUTION` is not a statement: the first statement of the block follows it without `;` (the modifier list is the statement walker's `BLOCK_MODIFIERS`).
  3. **Missing Required Clause of a Headerless Artifact** `[HDI]` `[CLOUD]` (consuming parser, `sql-clauses.ts`; `docs/specs/grammars/sql-sqlscript.md` §4.11): `.hdbstructuredfilter` / `CREATE STRUCTURED FILTER` without `FOR SELECT`, without a `WHERE` / `CONDITION PROVIDER` condition, or with `ESCAPE` but no `LIKE` list; `.hdbremotetablereplica` without `ON <virtual_table>`; and a missing name or condition after `FILTER`, `ON`, `WHERE`, `PROVIDER` or `REPLICA`. The span is the last token before the gap: `Incomplete structured filter: missing 'FOR SELECT' after 'F'.`
  4. **Missing Fixed Keyword** (consuming parser, `sql-clauses.ts`): a word that commits to one continuation, or to a closed choice of keywords, is not followed by it (`RESET SELECT ...`, `INCREMENT 1`, `NO;`, `GROUP a`). The span is the committing word: `Incomplete sequence: missing 'BY' after 'RESET'.`, `Incomplete sequence: missing 'MAXVALUE', 'MINVALUE', 'CYCLE' or 'CACHE' after 'NO'.` The slots and the QuickFixes are listed under `HANA-SYN-042`, *Committed and speculative keyword slots*.
  5. **Missing `;` Before a Statement Read as a Clause** (consuming parser, `sql-clauses.ts`; `QuickFix: Insert ';'`): the statement walker ends a statement at `;` (and, in a block, at the keyword that ends the statement list), so a statement on the next line can be read as a clause of the one before. When the committing word of item 4 starts a line and begins a statement together with the words after it, the `;` before it is missing, not its keyword: `CREATE USERGROUP x509_users` + newline + `DROP USERGROUP x509_users;` -> `Missing ';' at end of preceding statement before 'DROP'.` on `DROP`, with `Insert ';'` after `x509_users`. A statement begins with a word of catalog role `unambiguous-statement-start` (item 2a) or with a DDL verb (catalog role `ddl-statement`) followed by an object noun (catalog role `ddl-noun`, after any words of role `ddl-modifier`): `DROP USERGROUP`, `CREATE COLUMN TABLE`, `ALTER VIEW`. The previous token must not continue the statement (item 2a). A clause keyword at the start of a line stays a clause: `ALTER USERGROUP g` + newline + `DROP CONNECT RESTRICTION ALL;` is one statement, and `DROP RESTRICTION ALL` on that line still misses `CONNECT`. The check applies to top-level statements and to block statements alike: item 2a does not count a DDL verb after a DDL statement as a starter, and item 5 runs only once a committed slot has failed, so it never takes a clause away from a valid statement (`DO BEGIN CREATE USERGROUP g` + newline + `DROP USERGROUP g; END;` is a missing `;` too). Library-level declarations and `IF` / `WHILE` conditions hold no DDL and are not checked.

  6. **Missing `;` Between Top-Level Statements** (statement walker, `sql-statements.ts`; `QuickFix: Insert ';'`): in a SQL section with top-level statements (`.sql`, SQLScript consoles; not a headerless HDI artifact, whose trailing statements are `HANA-SYN-004`), a complete statement is followed by the next one without `;`. The `;` after the last statement of the section stays optional, and so does the `;` after a routine's final `END` (item 2c). Span: the first word of the next statement; message and QuickFix as in item 2.
     - **a. After the `END` of a routine or `DO` body:** any top-level statement starter (catalog roles `sql-statement-starter`, `sqlscript-statement-starter`), on the next line or the same one (`CREATE PROCEDURE p AS BEGIN ... END` + newline + `CREATE TABLE z (a INT);`, `... END CREATE TABLE z (a INT);`, `END` + newline + `COMMIT;`). A `WITH` after the `END` is a clause of the routine (`END WITH HINT (...)` of an anonymous block, `END WITH CACHE RETENTION <n>` of a table function), unless it starts a common table expression. A `DO BEGIN` there opens its block for `HANA-SYN-029`.
     - **b. After other statements:** the walker ends the statement at a word that starts a later line after a token that does not continue it (item 2a: no `;`, operator, `,`, `(`, `.`, `=`, word of catalog role `block-end-stop-prev`, ...), at depth 0 outside a `CASE` expression, and that begins a SQL statement: `SELECT` or a common table expression under the rules of item 2a (a `FOR` never takes a query on a later line, and `REPLACE` does like `UPSERT`); `INSERT INTO`; `UPDATE` / `DELETE` (not after `FOR`, `ON`, `AFTER`, `BEFORE`); `MERGE INTO`, `MERGE DELTA`; `CALL`, `UPSERT`, `COMMIT`, `ROLLBACK` (catalog role `unambiguous-statement-start` ∩ `sql-statement-starter`); `DO BEGIN` / `DO (`; `GRANT`, `REVOKE`, `IMPORT`, `EXPORT`; `COMMENT ON`; `EXPLAIN PLAN`; `ALTER SYSTEM`; or a DDL verb followed by an object noun as in item 5 (`DROP TABLE`, `CREATE COLUMN TABLE`, `ALTER VIEW`). A routine management form without a body (`ALTER FUNCTION f DROP CACHE`) is scanned like any other statement. Each part is then checked as its own statement, and the token heuristics end their expressions there, so the next statement is not read as an operand of this one: `UPDATE t SET a = 1` + newline + `DELETE FROM u;` is a missing `;`, not a missing operator. A diagnostic of the next statement is kept (`SELECT a FROM t` + newline + `SELECT FROM u;` reports both).
       - **Not a statement start:** a verb right before `;` other than `COMMIT` / `ROLLBACK` (`... CHANGE TYPE COLUMN c` + newline + `UPSERT;` of a remote subscription); `MERGE` without `INTO` / `DELTA` (`ALTER TABLE t` + newline + `MERGE PARTITIONS`); in an `ALTER` statement, whose clauses drop, alter or rename parts of the object, a DDL verb whose noun has catalog role `alter-clause-noun` (`CONSTRAINT`, `CREDENTIAL`, `CERTIFICATE`, `LDAP`: `ALTER TABLE t` + newline + `DROP CONSTRAINT c`, `ALTER PSE p` + newline + `DROP CERTIFICATE c`) or is followed by a reserved word where a statement names its object (`ALTER VIEW v` + newline + `DROP INDEX ON ...`), except `TABLE GROUP`, the object noun of the table group statements, which no `ALTER` clause starts with (`ALTER TABLE t ADD (a INT)` + newline + `DROP TABLE GROUP g;` is a missing `;`; SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "CREATE TABLE GROUP Statement (Data Definition)", "ALTER TABLE GROUP Statement (Data Definition)", "DROP TABLE GROUP Statement (Data Definition)" § Syntax); in an `ALTER SYSTEM` statement, an action that starts with a DDL verb: most name no object after it (`ALTER CONFIGURATION`, `CREATE RUNTIMEDUMP`, `DROP PARTITION`), and the two that do are told from a statement by the word after the noun, of catalog role `alter-system-clause-word` (`ALTER TABLE PLACEMENT`, `ALTER AUDIT LOG`; `ALTER SYSTEM ...` + newline + `CREATE TABLE t (a INT);` is a missing `;`); in a `GRANT` before its `TO`, a `REVOKE` before its `FROM` and a `CREATE AUDIT POLICY` before its `LEVEL`, any word (privileges and audit actions are statement verbs: `GRANT` + newline + `CREATE SCHEMA TO u`); a `SELECT` that names a privilege (*Privilege `SELECT`* below); a `SELECT` after a view header that has only its name and column list, `CREATE [OR REPLACE] [PROJECTION] VIEW <name> [(<columns>)]` (the view's query without its `AS`: `Incomplete view definition: missing 'AS' after 'v'.`, item 10); SQLScript statements (`DECLARE`, `RETURN`, `EXEC`, ...), which do not stand at the top level; and other SQL statement verbs (`SET`, `LOAD`, `UNLOAD`, `REFRESH`, ...), which also start clauses (`UPDATE t` + newline + `SET a = 1`, `CREATE COLUMN TABLE t (a INT)` + newline + `UNLOAD PRIORITY 5`, `CREATE STATISTICS s ON t (a) TYPE HISTOGRAM` + newline + `REFRESH TYPE MANUAL`).
       - **Same line:** two statements on one line (`SELECT a FROM t SELECT b FROM u;`) are not split; the parser reads the second as part of the first.
  7. **Missing Join Condition, Operand, List or Query** (consuming parser, `sql-clauses.ts`), at the top level and in blocks alike:
     - **Join without `ON`:** a join other than `CROSS`, `NATURAL` and `CASE JOIN` takes `ON <condition>` (or `USING (<columns>)`, which the parser accepts). When its table reference, with its alias, is followed by the end of the join (the statement end, `;`, `,`, `)`, a block keyword `END` / `ELSE` / `ELSEIF` / `WHEN`, or a word of catalog role `query-clause` other than `FOR` and `WITH`: `WHERE`, `GROUP`, `ORDER`, `LIMIT`, a set operator, ...), the `ON` is missing: span the last token of the table reference, `Incomplete join: missing 'ON' after 'u'.`, QuickFix `Insert 'ON'` (preferred; the condition still has to be written). A join whose table reference is followed by another join stays open: joins nest, so the `ON` after the inner join's condition, or after the table reference of a `CROSS` / `NATURAL` join, is the open join's (`t JOIN u JOIN v ON c1 ON c2`, `t JOIN u CROSS JOIN v ON c`). A join still open where the joins end misses its `ON`, reported on the outermost one (`t JOIN u JOIN v ON c WHERE ...` -> after `u`). Any other word after the table reference may continue it (`FOR SYSTEM_TIME AS OF`, `TABLESAMPLE`, `PARTITION (...)`, `WITH ...`), so the slot stays speculative there. The source of a `MERGE INTO` is followed by the `ON` of the statement: item 8.
     - **Join cardinality:** `<side> TO <side>` with `<side> ::= MANY | ONE | EXACT ONE` stands between the join type, if there is one, and `JOIN`. `MANY`, `ONE` and `EXACT` are not reserved, so they may also name a table or its alias. The words are a cardinality:
       - after a join type (`LEFT OUTER MANY`), `CROSS` or `NATURAL`;
       - when `TO` follows the first side (`a MANY TO`);
       - when `JOIN` follows the first side and the table before it already has its alias or its join condition (`a x MANY JOIN c`, `ON a.x = b.x MANY JOIN c`).

       Each part of a cardinality is then a committed slot (`HANA-SYN-042`, *Committed and speculative keyword slots*):

       | After | Missing | Message | QuickFix |
       | :--- | :--- | :--- | :--- |
       | `EXACT` | `ONE` | `Incomplete join: missing 'ONE' after 'EXACT'.` | `Insert 'ONE'` (preferred) |
       | the first side | `TO` | `Incomplete join: missing 'TO' after 'MANY'.` | `Insert 'TO'` (preferred) |
       | `TO` | the second side | `Incomplete join: missing 'MANY', 'ONE' or 'EXACT ONE' after 'TO'.` | `Insert 'MANY'`, `Insert 'ONE'`, `Insert 'EXACT ONE'` (none preferred) |
       | the second side | `JOIN` | `Incomplete join: missing 'JOIN' after 'ONE'.` | `Insert 'JOIN'` (preferred) |
       | `CASE` after the second side | `JOIN` | `Incomplete join: missing 'JOIN' after 'CASE'.` | `Insert 'JOIN'` (preferred) |

       Everywhere else the word is a name: directly after a table without an alias it is the alias (`FROM a ONE`, `FROM a MANY WHERE ...`, `a ONE JOIN b`, `JOIN b ONE ON ...`, `a MANY MANY TO ONE JOIN b`), after a select item it is the alias of that item (`SELECT a ONE, b`), in an expression it is a table or a column (*Columns and aliases named like clause words*, `HANA-SYN-024`), and after a condition it is a column (`ON a.x = b.x one = 1`, a missing operator).
     - **`CASE JOIN`:** `CASE JOIN` after a join cardinality joins each row with the table of the first branch whose condition holds:

       ```ebnf
       case_join   ::= "LEFT" "OUTER" "MANY" "TO" "ONE" "CASE" "JOIN"
                       "WHEN" expr "THEN" case_branch { "WHEN" expr "THEN" case_branch } [ "ELSE" case_branch ]
                       "END" [ [ "AS" ] alias ] ;
       case_branch ::= "RETURN" ( columns | "(" columns ")" ) "FROM" table_ref "ON" expr ;
       columns     ::= expr { "," expr } ;
       ```

       The conditions, the column lists, the tables and the clauses after `END` are checked like those of any other join, with the same rules and messages (`WHEN p.kind 'A' THEN` misses an operator, `RETURN (city zip)` a `,`). The join itself takes no `ON`. These parts are committed slots:

       | After | Missing | Message | QuickFix |
       | :--- | :--- | :--- | :--- |
       | `JOIN` | `WHEN` | `Incomplete CASE JOIN: missing 'WHEN' after 'JOIN'.` | `Insert 'WHEN'` (preferred) |
       | the `ON` condition of a branch, before an operand and, later in the branch, a `THEN` | `WHEN` | `Incomplete CASE JOIN: missing 'WHEN' after 'id'.` | `Insert 'WHEN'` before the operand (preferred) |
       | a `WHEN` condition, before `RETURN` | `THEN` | `Incomplete CASE JOIN: missing 'THEN' after '1'.` | `Insert 'THEN'` (preferred) |
       | `THEN`, `ELSE` | `RETURN` | `Incomplete CASE JOIN: missing 'RETURN' after 'THEN'.` | `Insert 'RETURN'` (preferred) |
       | the table of a branch, before `WHEN`, `ELSE` or `END` | `ON` | `Incomplete join: missing 'ON' after 'depots'.` | `Insert 'ON'` (preferred) |

       A branch without its `FROM` silently ends validation, and a missing `END` is `HANA-SYN-020`. The guides give the join type and cardinality as `LEFT OUTER MANY TO ONE` only; another cardinality before `CASE JOIN` is read the same way and not reported.
     - **Join or `,` without a table:** no table reference follows the `JOIN` or a `,` of a `FROM` clause, in a query and in `UPDATE ... FROM` alike. The triggers are those of `FROM` without a table reference (item 1), and `ON` / `USING` after `JOIN`. Span: the `JOIN` or the `,`. Messages: `Incomplete join: missing table reference after 'JOIN'.` (no QuickFix, since the table is unknown) and `Incomplete 'FROM' clause: missing table reference after ','.` (`Remove trailing ','`, preferred). A `,` right before `;`, `)` or the statement end is a trailing comma (`HANA-SYN-024` item 4), and two commas in a row are `HANA-SYN-024` item 5.
     - **Missing operand, list or query:** a word that needs what follows it is followed by the end of the slot: the statement end, `)`, `,`, `;`, or a word of catalog role `select-stop-clause`, `expr-clause-terminator` or `operand-end` that is not directly followed by `(` (the `LEFT(` function), a set operator also before `(` (`UNION EXCEPT (SELECT ...)`), or the cardinality of the next join, one side and its `TO` (`ON MANY TO ONE JOIN c`). No QuickFix, since the missing part is unknown:

       | Word | Span | Message |
       | :--- | :--- | :--- |
       | `ON` of a join | `ON` | `Incomplete join: missing join condition after 'ON'.` |
       | `NOT` after a word of catalog role `predicate-slot-prev` (`WHERE`, `HAVING`, `ON`, `AND`, `OR`, `NOT`, `IF`, `ELSEIF`, `WHILE`) | `NOT` | `Incomplete condition: missing operand after 'NOT'.` |
       | `EXISTS` after a word of catalog role `predicate-slot-prev` | `EXISTS` | `Incomplete EXISTS predicate: missing subquery after 'EXISTS'.` |
       | `LIMIT`, `OFFSET` of a query | the word | `Incomplete LIMIT clause: missing row count after 'LIMIT'.` (`row offset` after `OFFSET`) |
       | `ORDER BY` of a query or window, `PARTITION BY` of a window, `GROUP BY` | both words | `Incomplete ORDER BY clause: missing sort expression after 'BY'.` (`partition expression`, `grouping expression`) |
       | A set operator, with its `ALL` / `DISTINCT` | all words | `Incomplete set operation: missing query after 'UNION'.` |
       | `OVER` after a call of a function that requires a window specification | `OVER` | `Incomplete window function: missing window specification after 'OVER'.` |
       | `()` as an operand, or as the list of `IN` / `VALUES` | `()` | `Incomplete expression: missing expression after '('.`, `Incomplete IN list: missing value after '('.` |
       | `(FROM`: a subquery without `SELECT` | `(` | `Incomplete subquery: missing 'SELECT' and its select list after '('.` |

       The condition of an `IF`, `ELSEIF` or `WHILE` starts in such a slot: `IF EXISTS THEN`, `WHILE NOT DO`. The `IF EXISTS` and `IF NOT EXISTS` of DDL (`DROP TABLE t IF EXISTS`) are options of the statement, not conditions.

       `NOT`, `EXISTS` and `OVER` are not reserved on SAP HANA Platform, so outside these slots they may name a column or alias (`SELECT exists FROM t`, `SELECT SUM(x) over FROM t`) and are not reported. SAP HANA Cloud reserves `NOT` and `OVER` (`HANA-SYN-045`, catalog role `reserved-cloud`): when the target platform set is `cloud` alone, `NOT` without an operand is reported in every operand slot and `OVER` without a window after any call (`SELECT SUM(x) over FROM t`). `EXISTS` is reserved on neither platform. The functions that require a window specification are the generated set `WINDOW_FUNCTIONS`: `builtin-functions.json` category `window`, without the ones whose signature makes `OVER` optional (`CUBIC_SPLINE_APPROX`).
     > Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SELECT Statement (Data Manipulation)" § Syntax (`<from_clause>`, `<joined_table>`, `<join_type>`, `<join_cardinality>`, `<case_join>`, `<group_by_clause>`, `<set_operator>`, `<order_by_clause>`, `<limit_clause>`, `<subquery>`); "EXISTS Predicate" § Syntax; "IN Predicate" § Syntax; "Window Functions and the Window Specification" § Syntax
     > Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "SELECT Statement (Data Manipulation)" § Syntax (`<joined_table>`: `CROSS JOIN` takes no `ON`)
  8. **Incomplete DML Statement** (consuming parser, `sql-clauses.ts`), at the top level and in blocks alike. A data manipulation statement lacks its set clause, its value list, its table or its source. The committed slots and their spans:

     | Statement | Trigger | Span | Message | QuickFix |
     | :--- | :--- | :--- | :--- | :--- |
     | `UPDATE` | `SET` followed by the statement end, `;`, `,`, `WHERE`, `FROM`, `WITH` (a hint) or a block keyword (`END`, `ELSE`, `ELSEIF`, `WHEN`) | `SET` | `Incomplete UPDATE statement: missing an assignment after 'SET'.` | — |
     | `UPDATE` | `<target> [[AS] <alias>]` followed by a column assignment (`<column> =`, `<alias>.<column> =`) | the last token before the assignment | `Incomplete UPDATE statement: missing 'SET' after 't'.` | `Insert 'SET'` (preferred) |
     | `UPDATE` | `<target> [[AS] <alias>]` followed by the statement end, `;`, `WHERE` or a block keyword | the target or its alias | `Incomplete UPDATE statement: missing a SET clause after 't'.` | — |
     | `INSERT`, `UPSERT`, `REPLACE` | `VALUES` followed by a value instead of `(` | `VALUES` | `Incomplete INSERT statement: missing '(' after 'VALUES'.` | `Enclose the VALUES list in parentheses` (preferred) when the list ends at `;`, the statement end, `WITH`, `WHERE` or a block keyword |
     | `INSERT`, `UPSERT`, `REPLACE` | `VALUES` followed by the statement end, `;`, `WITH`, `WHERE` or a block keyword | `VALUES` | `Incomplete INSERT statement: missing a value list after 'VALUES'.` | — |
     | `INSERT`, `UPSERT`, `REPLACE` | A column list followed by a parenthesized group that holds no query (`(a, b) (1, 2)`) | the `)` of the column list | `Incomplete INSERT statement: missing 'VALUES' after ')'.` | `Insert 'VALUES'` (preferred) |
     | `INSERT`, `UPSERT`, `REPLACE` | A group right after the target that is no column list (it holds something other than names separated by `,`) and no query, and that `VALUES`, a query or `(` does not follow (`t (1, 2)`; `t () VALUES ()` keeps its empty list diagnostic) | the target | `Incomplete INSERT statement: missing 'VALUES' after 't'.` | `Insert 'VALUES'` (preferred) |
     | `INSERT`, `UPSERT`, `REPLACE` | A column list followed by the statement end, `;` or a block keyword | the `)` | `Incomplete INSERT statement: missing a VALUES list or a query after ')'.` | — |
     | `INSERT INTO`, `UPSERT [INTO]`, `REPLACE [INTO]`, `DELETE [HISTORY] [FROM]`, `MERGE INTO` | A reserved word, `(`, `;` or the statement end where the table belongs | the word before the gap | `Incomplete DELETE statement: missing table name after 'FROM'.` | — |
     | `MERGE INTO` | `<target> [PARTITION (<n>)] [[AS] <alias>]` followed by `ON`, `(`, a variable or a name instead of `USING` | that token | `Incomplete MERGE statement: missing 'USING <source>' before 'ON'.` | — |
     | `MERGE INTO ... USING` | `USING` followed by `ON`, a branch, a block keyword, a join word, `,`, `)`, `;`, a clause word or the statement end | `USING` | `Incomplete MERGE statement: missing table reference after 'USING'.` | — |
     | `MERGE INTO ... USING <source>` | A join in the source without its `ON`: no `ON` follows its table, or the source and the statement have one `ON` for two conditions, and the condition names the target | the last token of the table reference of the join | `Incomplete join: missing 'ON' after 'c'.` | `Insert 'ON'` (preferred) |
     | `MERGE INTO ... USING <source>` | The source followed by a branch, a block keyword, `;` or the statement end instead of the `ON` of the statement | the last token of the source | `Incomplete MERGE statement: missing 'ON' after 's'.` | `Insert 'ON'` (preferred) |
     | `MERGE INTO ... USING <source> ON` | `ON` followed by a branch, `;` or the statement end | `ON` | `Incomplete MERGE statement: missing condition after 'ON'.` | — |
     | `MERGE INTO ... WHEN [NOT] MATCHED` | `AND` followed by `THEN` | `AND` | `Incomplete MERGE statement: missing condition after 'AND'.` | — |
     | `MERGE INTO ... WHEN [NOT] MATCHED ... THEN` | `THEN` followed by the next branch, `;`, a block keyword or the statement end | `THEN` | `Incomplete MERGE statement: missing 'UPDATE' or 'DELETE' after 'THEN'.`; `'INSERT'` after `NOT MATCHED` | — |
     | `MERGE INTO ... THEN UPDATE` | A column assignment without `SET` | `UPDATE` | `Incomplete MERGE statement: missing 'SET' after 'UPDATE'.` | `Insert 'SET'` (preferred) |
     | `MERGE INTO ... THEN UPDATE SET` | The triggers of `UPDATE ... SET`, and the next branch | `SET` | `Incomplete MERGE statement: missing an assignment after 'SET'.` | — |
     | `MERGE INTO ... THEN INSERT` | The triggers of `INSERT` for `VALUES` and its list; `INSERT` stands for the target | as for `INSERT` | as for `INSERT`, with `Incomplete MERGE statement`; a column list alone misses `a VALUES list` | as for `INSERT` |
     | `MERGE INTO ... USING` | `[NOT] MATCHED` at parenthesis depth 0, not after `.`, followed by `THEN`, `AND` or a merge operation, without `WHEN` before it | `NOT` or `MATCHED` | `Incomplete MERGE statement: missing 'WHEN' before 'MATCHED'.` | `Insert 'WHEN'` (preferred) |
     | `MERGE INTO ... USING` | `WHEN [NOT] MATCHED [AND <condition>]` followed by a merge operation (catalog role `merge-operation`: `UPDATE`, `DELETE`, `INSERT`) at depth 0 before its `THEN` | the operation word | `Incomplete MERGE statement: missing 'THEN' before 'UPDATE'.` | `Insert 'THEN'` (preferred) |

     The messages name the statement verb (`UPSERT`, `REPLACE`). No table name is reserved and no clause comes between the verb word and the table, so a reserved word there is a gap. A `SET` slot before any other token stays speculative (`UPDATE t FROM t, u SET ...`, `UPDATE t PARTITION (1) SET ...`, `UPDATE t FOR PORTION OF APPLICATION_TIME ... SET ...`), and so does a target the parser does not read (`UPDATE TOP 10 t ...`). `SET (` starts the `( <with_clause> <subquery> )` form and is not checked. A positioned delete without a table, `DELETE WHERE CURRENT OF <cursor>`, is valid in data lake Relational Engine and is not reported. A `WHEN` or `THEN` inside a `CASE ... END` belongs to the expression, not to a branch. A `CASE` expression without a `WHEN` or `THEN` gets the diagnostic and QuickFix it gets in every other statement (`Incomplete CASE expression: missing 'THEN' after ''A''.`, *Parser-reported comma, operator and clause mistakes* under `HANA-SYN-042`). An incomplete statement right before the `END` of its block gets only this diagnostic, not also the missing `;` of item 2b (*De-duplication* under `HANA-SYN-042`).

     **Source of `MERGE INTO`** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: one table reference, read like an item of a `FROM` clause and followed by the `ON` of the statement:

     | Source | Example |
     | :--- | :--- |
     | table or view | `USING staged s ON s.id = o.id` |
     | table variable (in a block) | `USING :lt_staged AS s ON s.id = o.id` |
     | subquery | `USING (SELECT id FROM staged) AS s ON s.id = o.id` |
     | table function | `USING staged_since(7) AS s ON s.id = o.id` |
     | joins of these | `USING staged s INNER JOIN customers c ON s.customer_id = c.id ON c.order_id = o.id` |

     - The mistakes of a `FROM` clause are reported in the source with the same rules: a join without its table, condition or `ON` (item 7), a misspelled join word, a mistake inside a subquery.
     - A join other than `CROSS` and `NATURAL` has its own `ON` or `USING (<columns>)`, so a source that ends with a join is followed by two `ON`: the join's, then the statement's. After a `CROSS` or `NATURAL` join, or a `CASE JOIN`, the `ON` is the statement's.
     - With one `ON` for two conditions, the condition tells which one is missing. The source cannot refer to the target, so a condition that qualifies a column with the target's alias, or with its name when it has no alias, is the statement's, and the join misses its `ON` (`USING staged s INNER JOIN customers c ON c.order_id = o.id WHEN` -> after `c`). Any other condition is the join's, and the statement misses its `ON` (`... ON s.customer_id = c.id WHEN` -> after `id`).
     - The `ON` condition of the statement is checked like the condition of a join.
     - Not checked: a `,` after the source (one table reference is allowed, and a list is long tail), a parenthesized join tree, and any other keyword after the source, which may continue its table reference.

     **Branches of `MERGE INTO`** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`:

     ```ebnf
     branch    ::= "WHEN" [ "NOT" ] "MATCHED" [ "AND" expr ] "THEN" operation ;
     operation ::= "UPDATE" "SET" column "=" expr { "," column "=" expr }   (* MATCHED *)
                 | "DELETE"                                                 (* MATCHED *)
                 | "INSERT" [ "(" columns ")" ] "VALUES" "(" values ")" ;   (* NOT MATCHED *)
     ```

     - The condition, the `SET` list, the column list and the `VALUES` list are checked like those of `UPDATE` and `INSERT`: a dangling or missing operator (`WHEN MATCHED AND s.qty > THEN`), a missing `,`, a trailing `,`.
     - An operation that does not fit `MATCHED` or `NOT MATCHED`, and the order of the branches, are not checked. `UPDATE` and `INSERT` alone are valid in data lake Relational Engine and are not reported.
     - **One issue per part:** the source with its `ON` condition and each branch are checked on their own, so a mistake in one does not hide a mistake in the next. In a part, a branch without its `WHEN` or `THEN` is reported first.
     - In a part with syntax that the parser does not model, only the `CASE` expressions are checked (in the source part from the first `ON` on); every other mistake there stays with the token heuristics.
     > Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "UPDATE Statement (Data Manipulation)" § Syntax (`<set_clause>`, `<from_clause>`); "INSERT Statement (Data Manipulation)" § Syntax (`<value_list_clause>`); "UPSERT Statement (Data Manipulation)" § Syntax; "DELETE Statement (Data Manipulation)" § Syntax; "MERGE INTO Statement (Data Manipulation)" § Syntax
     > Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "MERGE INTO Statement (Data Manipulation)" § Syntax Elements (`<table_reference>`)
     > Source: SAP HANA Cloud, Data Lake SQL Reference for Data Lake Relational Engine, "DELETE (Positioned) Statement [ESQL] [SP] for Data Lake Relational Engine" § Syntax
  9. **Incomplete SQLScript Statement or Routine Parameter**, in blocks (the parameters: in every routine header). A statement or a parameter lacks its condition, its loop variable or range, its query, its error code, its cursor, its `INTO` or its type. The statement walker (`sql-statements.ts`) checks the headers of `IF`, `ELSEIF`, `WHILE` and `FOR`, which it scans to their `THEN` / `DO`; the consuming parser (`sql-clauses.ts`) checks declarations and cursor statements; the routine header parser (`sql-header.ts`) checks the parameter list and `RETURNS TABLE`:

     | Statement | Trigger | Span | Message | QuickFix |
     | :--- | :--- | :--- | :--- | :--- |
     | `IF`, `ELSEIF`, `WHILE` | `THEN` / `DO` right after the word | the word | `Incomplete IF statement: missing condition after 'ELSEIF'.` (`WHILE statement`) | — |
     | `FOR` | `IN` or `AS` right after `FOR` | `FOR` | `Incomplete FOR loop: missing loop variable after 'FOR'.` | — |
     | `FOR <v>` | a range (a `..` at depth 0 before `DO`) without `IN` before it | `<v>` | `Incomplete FOR loop: missing 'IN' after 'i'.` | `Insert 'IN'` (preferred) |
     | `FOR <v>` | a name (or a delimited identifier) without `AS` before it, and no `..` before `DO` | `<v>` | `Incomplete FOR loop: missing 'AS' after 'r'.` | `Insert 'AS'` (preferred) |
     | `FOR <v>` | `DO` right after the variable | `<v>` | `Incomplete FOR loop: missing 'IN <range>' or 'AS <cursor>' after 'i'.` | — |
     | `FOR <v> IN [REVERSE]` | `DO` right after the word | `IN` / `REVERSE` | `Incomplete FOR loop: missing range after 'IN'.` | — |
     | `FOR <v> IN [REVERSE]` | no `..` at depth 0 before `DO` (`IN 1 3`) | `IN` / `REVERSE` | `Incomplete FOR loop: missing '..' in the range after 'IN'.` | — |
     | `FOR <v> IN [REVERSE]` | `..` with no bound before or after it | `..` | `Incomplete FOR loop: missing lower bound before '..'.` (`upper bound after`) | — |
     | `FOR <r> AS` | `DO` right after `AS` | `AS` | `Incomplete FOR loop: missing cursor name after 'AS'.` | — |
     | `IF`, `ELSEIF`, `WHILE` | no `THEN` / `DO` before the `;`, `BEGIN` or `END` that ends the header scan: the consuming parser reads the condition, which ends at a token that does not continue it (the body's first statement), or at that `;`, `BEGIN` or `END` | the last token of the condition | `Incomplete IF statement: missing 'THEN' after '10'.` (`ELSEIF` too; `Incomplete WHILE statement: missing 'DO' after ...`) | `Insert 'THEN'` / `Insert 'DO'` (preferred) |
     | `FOR <v> IN [REVERSE] <a> .. <b>` | the same, after the upper bound `<b>` | the last token of the bound | `Incomplete FOR loop: missing 'DO' after '3'.` | `Insert 'DO'` (preferred) |
     | `FOR <r> AS <cursor> [(<args>)]` | the same: a token other than `;` after the cursor name or its argument list | the cursor name or the `)` | `Incomplete FOR loop: missing 'DO' after 'c'.` | `Insert 'DO'` (preferred) |
     | `DECLARE <names> <type>` | `DEFAULT` followed by the statement end | `DEFAULT` | `Incomplete variable declaration: missing a value after 'DEFAULT'.` | — |
     | `DECLARE <name> CONDITION FOR` | the statement end or a word other than `SQL_ERROR_CODE` (a typo of it is `HANA-SYN-021`) | `FOR` | `Incomplete condition declaration: missing 'SQL_ERROR_CODE <n>' after 'FOR'.` | — |
     | `DECLARE <name> CONDITION FOR SQL_ERROR_CODE` | the statement end or a reserved word | `SQL_ERROR_CODE` | `Incomplete condition declaration: missing error code after 'SQL_ERROR_CODE'.` | — |
     | `DECLARE CURSOR <c> [(<params>)] [{ WITH \| WITHOUT } HOLD]`, `DECLARE <c> CURSOR [(<params>)] [{ WITH \| WITHOUT } HOLD]` | `SELECT`, a common table expression `WITH` or `(SELECT` instead of `FOR` | the token before the gap (the name, `CURSOR`, the `)` or `HOLD`) | `Incomplete cursor declaration: missing 'FOR' after 'c'.` | `Insert 'FOR'` (preferred) |
     | the same | the statement end | the token before the gap | `Incomplete cursor declaration: missing 'FOR <query>' after 'c'.` | — |
     | the same, with `FOR` | the statement end after `FOR` | `FOR` | `Incomplete cursor declaration: missing query after 'FOR'.` | — |
     | `OPEN`, `FETCH`, `CLOSE` | the statement end or a reserved word | the word | `Incomplete OPEN statement: missing cursor name after 'OPEN'.` | — |
     | `FETCH <c>` | a name, a delimited identifier or a variable instead of `INTO` | `<c>` | `Incomplete FETCH statement: missing 'INTO' after 'c'.` | `Insert 'INTO'` (preferred) |
     | `FETCH <c> INTO` | the statement end | `INTO` | `Incomplete FETCH statement: missing a variable after 'INTO'.` | — |
     | Routine parameter `[IN \| OUT \| INOUT] <name>` | `,`, `)`, `DEFAULT` or `=>` right after the name | `<name>` | `Incomplete parameter: missing data type after 'a'.` | — |
     | Routine parameter `<name> TABLE` | `,`, `)`, `DEFAULT` or `=>` right after `TABLE` | `TABLE` | `Incomplete parameter: missing column list after 'TABLE'.` | — |

     A missing `THEN` / `DO` is found by the statement walker, which scans each header to its keyword, and located by the consuming parser (hook `missingKeyword`), which parses the condition or the range bound up to its end. The walker then walks the body from that token, so the body's statements are checked as statements. When the parser cannot read the condition (another error in it, or syntax it does not model), the walker reports nothing and keeps the old extent. The block trackers open the compound statement (`HANA-SYN-020` *Missing `THEN` / `DO`*), so its `END <kind>` is no cascade.
     | `TABLE ()` of a parameter or of `RETURNS` | `)` right after `(` | `(` | `Incomplete table type: missing column definition after '('.` | — |

     The parameter checks apply to every list the header parser reads as parameters: `[CREATE] PROCEDURE | FUNCTION`, library members and `DO (...)`. A parameter's optional pragmas come first and its mode word is never the name. `TABLE(...)`, the any-table type, is a column list. `RETURNS TABLE` without `(` stays `HANA-SYN-040` item 3. A cursor query after `FOR` is parsed as a query, with or without a `HOLD` clause before the `FOR`. `WITH HOLD` before `AS` or before a column list starts a common table expression with the name `hold`. A cursor declared between a routine header and `BEGIN` has the same checks once it has its `FOR`; without a `FOR` it is no declaration (`HANA-SYN-040` item 3). Parentheses after the name hold the parameters, unless they open a query: `DECLARE CURSOR c (SELECT a FROM t);` lacks its `FOR` after `c`. `OPEN <c> (<args>)` takes arguments; `FETCH <c> INTO` takes the variables of a list, and two variables without `,` between them are a missing `,` (`HANA-SYN-023`, `Insert ','`). Data lake Relational Engine fetches without `INTO` (`FETCH c;`) and with a scroll orientation before the cursor (`FETCH NEXT c INTO ...`, `FETCH ABSOLUTE 2 c`; catalog role `fetch-orientation`): neither is reported, and the statement after an orientation is not checked. An `OPEN`, `FETCH` or `CLOSE` word followed by `=`, `:=`, `[` or `.` is an assignment target, not a statement. Both bounds of a range `FOR <v> IN [REVERSE] <a> .. <b> DO` are parsed as expressions, like the condition of a `WHILE`, once the header has its loop variable, `IN`, `..`, both bounds and `DO`: a header with one of the errors above gets no second one for its bounds. A mistake in a bound has the rule, message and QuickFix it has in any other expression: `1..CASE n = 0 THEN 1 ELSE 2 END` -> `Incomplete CASE expression: missing 'WHEN' after 'CASE'.` (`HANA-SYN-025`), `1..n + DO` -> `Dangling operator '+' before 'DO'.`, `1..n n DO` -> `Missing operator between 'n' and 'n'.` (`HANA-SYN-024`). Each bound is checked on its own, so a mistake in the lower one does not hide a mistake in the upper one. The loop variable and the cursor of `FOR <r> AS <c>` with its arguments are not checked further (`FOR <r> AS <c> (<args>)` and `FOR <r> AS <c> CURSOR FOR ...` in data lake Relational Engine stay valid). A `FOR` loop with a header error keeps its body: the block structure (`HANA-SYN-020`) and the statements of the body are checked as usual.
     > Source: SAP HANA SQLScript Reference for SAP HANA Platform, "CREATE PROCEDURE" § Syntax (`<param_type>`, `<table_type_definition>`, `<proc_default>`, `<proc_cursor>`, `<proc_condition>`, `<proc_if>`, `<proc_while>`, `<proc_for>`, `<proc_foreach>`, `<proc_open>`, `<proc_fetch>`, `<proc_close>`); "Procedure Parameters"; "Any Table Type Parameter"; "Define Cursor"; "Cursor Holdability"; "DECLARE CONDITION"
     > Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE FUNCTION Statement (Procedural)" § Syntax Elements (`<return_table_type>`)
     > Source: SAP HANA Cloud, Data Lake SQL Reference for Data Lake Relational Engine, "FETCH Statement [ESQL] [SP] for Data Lake Relational Engine" § Syntax
  10. **Incomplete DDL Statement** (consuming parser, `sql-clauses.ts`; `docs/specs/grammars/sql-sqlscript.md` §4.12), at the top level, in blocks and in headerless HDI artifacts alike. A data definition statement lacks its name, a required keyword, its element or column list, the size in a data type's parentheses, a column default value or a view query. These parts are required, so they are reported; syntax the productions do not model still ends validation silently (`HANA-SYN-042` *Long-Tail Safety*):

      | Statement | Trigger | Span | Message | QuickFix |
      | :--- | :--- | :--- | :--- | :--- |
      | `[CREATE] [<table_type>] TABLE`, `CREATE TYPE`, `[CREATE] [PROJECTION] VIEW`, `[CREATE] <index header> INDEX`, `[CREATE] SEQUENCE`, `ALTER TABLE` | A reserved word, `(`, `;` or the statement end where the name belongs | the object kind word | `Incomplete table definition: missing table name after 'TABLE'.` (`type definition` / `type name`, `view definition` / `view name`, `index definition` / `index name`, `sequence` / `sequence name`, `ALTER TABLE statement` / `table name`) | — |
      | `DROP [PUBLIC] <noun>`, the noun of catalog role `drop-name-noun` (`TABLE`, `VIEW`, `PROCEDURE`, `FUNCTION`, `INDEX`, `SCHEMA`, `USER`, ...: the nouns that `DROP` follows with the object name) | `;` or the statement end after the noun | the noun | `Incomplete DROP statement: missing object name after 'TABLE'.` | — |
      | Table element list of `[CREATE] TABLE`, `TYPE ... AS TABLE`, `ALTER TABLE ... ADD \| ALTER` | `)` right after `(` | `(` | `Incomplete table definition: missing column definition after '('.` (`type definition`, `ALTER TABLE statement`) | — |
      | Column list of `ALTER TABLE ... DROP`, an index, `PRIMARY KEY`, `UNIQUE`, `FOREIGN KEY`, `REFERENCES`, `[SUB]PARTITION BY HASH \| RANGE` | `)` right after `(` | `(` | `Incomplete column list: missing column name after '('.` (`index column name`, `partitioning column name`) | — |
      | Data type of a column definition | `)` right after the `(` of its arguments (`VARCHAR()`) | `(` | `Incomplete data type: missing the size of 'VARCHAR' after '('.` | — |
      | Column attribute `PRIMARY` | anything but `KEY` | `PRIMARY` | `Incomplete column definition: missing 'KEY' after 'PRIMARY'.` | `Insert 'KEY'` (preferred) |
      | Column attribute `NOT` | anything but `NULL` or `HIDDEN` | `NOT` | `Incomplete column definition: missing 'NULL' or 'HIDDEN' after 'NOT'.` | `Insert 'NULL'` (preferred), `Insert 'HIDDEN'` |
      | Column attribute `DEFAULT` | `,`, `)` or the statement end | `DEFAULT` | `Incomplete column definition: missing a value after 'DEFAULT'.` | — |
      | Table constraint `FOREIGN KEY (<columns>)` | anything but `REFERENCES` | the `)` | `Incomplete table constraint: missing 'REFERENCES' after ')'.` | `Insert 'REFERENCES'` (preferred) |
      | `ALTER TABLE <t> ADD` | a column definition (`<name>` and a built-in type) instead of `(` | `ADD` | `Incomplete ALTER TABLE statement: missing '(' after 'ADD'.` | `Enclose the column definitions in parentheses` (preferred), when the definitions, separated by `,`, reach the statement end |
      | `[CREATE] [PROJECTION] VIEW <name> [...]` | `SELECT` at parenthesis depth 0 before any `AS` | the token before `SELECT` | `Incomplete view definition: missing 'AS' after 'v'.` | `Insert 'AS'` (preferred) |
      | `... VIEW ... AS` | `;` or the statement end | `AS` | `Incomplete view definition: missing query after 'AS'.` | — |
      | `[CREATE] <index header> INDEX <name>` | anything but `ON` (a typo of it is `HANA-SYN-021`) | the name | `Incomplete index definition: missing 'ON' after 'i'.` | `Insert 'ON'` (preferred) |
      | `... INDEX <name> ON <table>` | `;` or the statement end | the table name | `Incomplete index definition: missing column list after 't'.` | — |
      | `GRANT <privileges> ON <object>`, `REVOKE <privileges> ON <object>` | `<object> <grantee>` and no `TO` / `FROM` before the statement end or `WITH` (a typo of `TO` / `FROM` there is `HANA-SYN-021`) | the object name | `Incomplete GRANT statement: missing 'TO' after 't'.` (`Incomplete REVOKE statement: missing 'FROM' after 't'.`) | `Insert 'TO'` / `Insert 'FROM'` (preferred) |
      | the same | `<object>` alone | the object name | `Incomplete GRANT statement: missing 'TO <grantee>' after 't'.` | — |
      | `GRANT`, `REVOKE` without `ON` | the last item of the privilege list starts with an object privilege (catalog role `object-privilege`: `SELECT`, `INSERT`, `UPDATE`, `DELETE`, `EXECUTE`, `INDEX`, `TRIGGER`, `REFERENCES`, `UNMASKED`, `DEBUG`, `USAGE`), its continuation words (`METADATA`, `CDS`, `MODIFY`), and a (qualified) name right before `TO` / `FROM` | the name | `Incomplete GRANT statement: missing 'ON' before 't'.` | `Insert 'ON'` before the name (preferred) |
      | the same | the object privilege right before `TO` / `FROM` | the privilege word | `Incomplete GRANT statement: missing 'ON <object>' after 'SELECT'.` | — |
      | `GRANT ... TO`, `REVOKE ... FROM` | the statement end, `WITH`, `USING` or `GRANTED BY` right after the word | `TO` / `FROM` | `Incomplete GRANT statement: missing grantee after 'TO'.` | — |
      | `EXPORT INTO ... FROM` | the statement end, `;` or `WITH` right after `FROM` | `FROM` | `Incomplete EXPORT statement: missing table, view or query after 'FROM'.` | — |

      A `GRANT` object is a name, qualified or not, after the words of its kind (catalog role `grant-object-kind`: `SCHEMA s`, `REMOTE SOURCE rs`, `PSE p`, `USERGROUP g`, `JWT PROVIDER p`, ...), and the grantee is one name. The object privileges start no system privilege, so an object privilege without `ON` lacks it; on data lake Relational Engine, `<privilege> ANY ...` and `<privilege> PUBLIC ...` name system privileges (`SELECT ANY TABLE`, `UPDATE PUBLIC DATABASE VARIABLE`) and are not checked. A missing `,` in the privilege list is `HANA-SYN-023` (item 10 of that rule). System privileges, roles, `STRUCTURED PRIVILEGE` and `USERGROUP OPERATOR` are names and phrases that are not checked beyond the grantee (long tail), and so is an object or grantee of another shape. `EXPORT INTO` is read only up to the word after its `FROM`; the binary `EXPORT <objects> AS ... INTO` takes no `FROM`. The name of `CREATE STATISTICS` is optional, so `ON` after it stays speculative, and so does the column list of a statistics object. `DROP TABLE GROUP <g>` names a table group and data lake Relational Engine writes `DROP TABLE IF EXISTS <t>`, so a reserved word after a `DROP` noun is no gap; for the same reason `IF [NOT] EXISTS` in the name position of a `CREATE` statement is not reported, and `[CREATE] [<table_type>] TABLE IF NOT EXISTS <name> (...)` is checked like `TABLE <name> (...)` (`sql-sqlscript.md` §4.12). `CREATE TABLE GROUP <g>` and `ALTER TABLE GROUP <g>` are table group statements, not tables, and are long tail. `ALTER TABLE ... ADD` without `(` is reported only before a column definition: `ADD [CONSTRAINT <n>] <table_constraint>`, `ADD PERIOD`, `ADD SYSTEM VERSIONING` and the other `ADD` clauses take no parentheses. Data lake Relational Engine accepts `ADD <column> <type>` without parentheses; SAP HANA requires them (`<add_columns_clause>`), and this check follows SAP HANA. `DEFAULT NOT NULL` reads `NOT NULL` as the default value and is not reported. An incomplete statement right before the `END` of its block gets only this diagnostic (*De-duplication* under `HANA-SYN-042`).
      > Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE TABLE Statement (Data Definition)" § Syntax (`<table_element>`, `<column_definition>`, `<column_constraint>`, `<references_specification>`); "ALTER TABLE Statement (Data Definition)" § Syntax (`<add_columns_clause>`, `<add_constraint_clause>`); "CREATE VIEW Statement (Data Definition)" § Syntax; "CREATE INDEX Statement (Data Definition)" § Syntax; "DROP TABLE Statement (Data Definition)" § Syntax; "GRANT Statement (Access Control)" § Syntax, § Syntax Elements (`<object_privilege>`, `<schema_privilege>`, `<source_privilege>`, `<system_privilege>`); "REVOKE Statement (Access Control)" § Syntax; "EXPORT INTO Statement (Data Import Export)" § Syntax; "Data Types"
      > Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "GRANT Statement (Access Control)" § Syntax; "DROP TABLE Statement (Data Definition)" § Syntax; "CREATE TABLE GROUP Statement (Data Definition)" § Syntax
      > Source: SAP HANA Cloud, Data Lake SQL Reference for Data Lake Relational Engine, "ALTER TABLE Statement for Data Lake Relational Engine" § Syntax (`ADD <add-column>`); "DROP TABLE Statement for Data Lake Relational Engine" § Syntax

- **Privilege `SELECT` `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`:** a `SELECT` followed by `ON`, or by a `, <privilege>` list that reaches `ON` before `FROM`, `INTO`, `;` or `)`, is a privilege name, not a query (`GRANT SELECT ON t`, `GRANT INSERT, SELECT ON t`, `REVOKE UPDATE, SELECT ON t`, `AUDITING ALL SELECT ON t`, `FOR SELECT ON v`). A query's `SELECT` is never followed by `ON` or `,`. A `SELECT` in the privilege list of `GRANT` / `REVOKE`, which only words and `,` separate from the verb, is one as well, before or without `ON` (`GRANT SELECT ANY TABLE TO u`, `GRANT SELECT METADATA, SELECT CDS METADATA ON SCHEMA s TO u`, `GRANT SELECT t TO u`); the `GRANT` of `WITH GRANT OPTION` starts no list. One predicate (`isPrivilegeSelect`, `src/analyzer/sql-order.ts`, catalog role `select-privilege-follow`) serves this rule, the `SELECT`-list checks of `HANA-SYN-023` and the clause order check of `HANA-SYN-027`. It replaces three lists of words *before* `SELECT` (`GRANT REVOKE ALLOW DENY PRIVILEGE COMMENT ON`), which missed `INSERT, SELECT ON` and `ALL SELECT ON`. `ALLOW`, `DENY`, `PRIVILEGE`, `COMMENT` and `ON` never precede a privilege `SELECT` in the reference code examples.

### `HANA-SYN-026` — CDS Member & Header Structural Syntax (`.hdbdd` / `.hdbcds`)
- **Severity:** `error` (`warning` for a select-list alias without `as`)
- **Target Extensions:** `.hdbdd`, `.hdbcds`
- **Platform Scope:** `[XSC]` `[XSA]` `[HDI]`
- **AST / Token Trigger:**
  1. **Header `;` Check:** Top-level `namespace ...` or `using ...` declaration missing terminating `;` before the next top-level keyword (`namespace`, `using`, `context`, `entity`, `type`, `view`, `annotate`, `extend`, `define`, `@Annotation`).
  2. **Entity / Type Field Declarations:** Inside `entity { ... }` or `type { ... }` (at member brace depth, excluding `view ... as select ...` and `technical configuration { ... }` blocks): field missing `:` before its type (`key ID Integer;`), `:` followed immediately by `;` / `}` (missing type), or missing `;` before the next field declaration on a following line. An element name is an unquoted or a double-quoted identifier (`"ORDER ID" : Integer;`, `key "ID" : Integer;`; `cds.md` §1; SAP HANA Developer Guide, "CDS Naming Conventions"), also after the `key`, `virtual` and `element` prefixes; messages quote it as written (`Expected ':' after CDS field '"QTY"' before 'Integer'.`). An element may have the name of a keyword, `type` and `entity` too (`TYPE : String(30);`, `key entity : Integer;`). Such a word starts a declaration only when a name with a `:` or `{` after it follows (`type T : String(3);`, `entity E {`), so `TYPE String(30);` is an element without its `:`.
     - **Nullability before the name:** `nullable <name> : <type>;` and `not nullable <name> : <type>;` are the form of SAP HANA 1.0 SPS 06. Since SPS 07 the modifier stands after the type (`null`, `not null`; `cds.md` §4 `nullability_modifier`; SAP HANA Core Data Services (CDS) Reference, "Entity Element Modifiers"). One finding on the old modifier: `'nullable' before a CDS element is not valid since SAP HANA 1.0 SPS 07; write 'null' after the type.` QuickFix (preferred): `Write 'null' after the type`, which removes the old modifier and adds the new one before the `;` unless the element has one. An element named `nullable` (`nullable : Integer;`) is an ordinary element.
  3. **Select-List Alias Without `as` (`warning`):** in a view select list `{ ... }`, a name that follows a complete item with no alias yet, on the line where the item ends (`count(id) total`, `upper(name) label`, `id ident`). The compiler accepts it but reports it as deprecated (`cds.md` §4 `select_item`). Message: `Add 'as' before the alias 'total'.` QuickFix: `Insert 'as'` (preferred). The same name on a new line after a bare element path is `HANA-SYN-023` item 6 instead; `group by`, `order by`, parameter and index lists never take an alias.

### `HANA-SYN-027` — Out-of-Order or Duplicate `SELECT` Query Clause
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SAVEPOINT Statement (Transaction Management)" … "SELECT Statement (Data Manipulation)"
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "User-Defined Functions" … "ALTER FUNCTION"
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "LOCK TABLE Statement (Transaction Management)" … "SELECT Statement (Data Manipulation)"

- **Severity:** `error`
- **Target Extensions:** `.sql`, `.hanasql`, `.hdbprocedure`, `.hdbfunction`, `.hdbtablefunction`, `.hdbtrigger`, `.hdbview`, `.hdblibrary`, `.hdbprojectionview`, `.hdbmigrationtable`
- **Platform Scope:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
- **AST / Token Trigger:** Tracks active `SELECT` queries per `(parenDepth, bracketDepth)` nesting level against canonical SAP HANA query clause precedence:
  ```ebnf
  subquery_clause_order ::=
      "SELECT" [ pre_from_into ]
      "FROM"
      [ "WHERE" ]
      [ "GROUP BY" ]
      [ "HAVING" ]
      [ "WINDOW" ]
      [ ( "UNION" | "INTERSECT" | "EXCEPT" | "MINUS" ) ... ]
      [ "ORDER BY" ]
      [ "LIMIT" [ "OFFSET" ] ]
      [ "FOR UPDATE" | "FOR SHARE LOCK" | "FOR XML" | "FOR JSON" | post_subquery_into ]
      [ "WITH HINT" ] ;
  ```
  1. **Out-of-Order Clause:**
     - `WHERE`, `GROUP BY`, `HAVING`, `WINDOW`, `ORDER BY`, `LIMIT`, `OFFSET`, `FOR UPDATE`/`SHARE LOCK`/`XML`/`JSON`, or `WITH HINT` appearing before `FROM`.
     - `FROM` appearing after `WHERE`, `GROUP BY`, `HAVING`, `WINDOW`, `ORDER BY`, `LIMIT`, `OFFSET`, `FOR UPDATE`/`SHARE LOCK`/`XML`/`JSON`, or `WITH HINT`.
     - Any query-body clause (`WHERE`, `GROUP BY`, `HAVING`, `WINDOW`, `ORDER BY`, `LIMIT`) appearing out of canonical sequence (e.g., `ORDER BY` before `WHERE`, `GROUP BY` after `HAVING`, `ORDER BY` after `LIMIT`, `OFFSET` before `LIMIT`, or any query clause after post-`FROM` `INTO` / `FOR UPDATE` / `WITH HINT`).
     - `ORDER BY`, `LIMIT`, `FOR UPDATE`/`SHARE LOCK`/`XML`/`JSON`, or `WITH HINT` appearing directly before an unparenthesized set operator (`UNION`, `INTERSECT`, `EXCEPT`, `MINUS`).
  2. **Duplicate Non-Repeatable Clause:** Duplicate `INTO`, `FROM`, `WHERE`, `GROUP BY`, `HAVING`, `WINDOW`, `ORDER BY` (SAP HANA SQL Error `398: ERR_SQL_MANY_ORDER_BY`), `LIMIT`, `OFFSET`, `FOR UPDATE`/`SHARE LOCK`/`XML`/`JSON`, or `WITH HINT` within the same query level and set-operator branch. (Set operators reset branch-local state `FROM`..`WINDOW` for the next branch's `SELECT`.)
  3. **False-Positive Exclusions:** Nested parenthesized subqueries `(SELECT ...)`, CTE headers `WITH cte AS (...)`, `OVER (... ORDER BY ...)`, `WITHIN GROUP (ORDER BY ...)`, `STRING_AGG`/`ARRAY_AGG` argument `ORDER BY`, `FILTER (WHERE ...)`, `EXTRACT`/`TRIM`/`SUBSTRING(... FROM ...)`, `IS [NOT] DISTINCT FROM`, temporal `FOR SYSTEM_TIME FROM ... TO ...`, `CASE ... WHEN ... THEN ... ELSE ... END`, and DDL `TRIGGER ... FOR EACH ROW` are isolated cleanly by paren depth and syntactic context.
  4. **Branch in parentheses:** when the last branch of a set operation is a query in parentheses, `ORDER BY`, `LIMIT`, `OFFSET`, `FOR ...` and `WITH HINT` after its `)` belong to the whole set operation: `SELECT a FROM t UNION ALL (SELECT a FROM u) ORDER BY a`. `WHERE`, `GROUP BY`, `HAVING` and `WINDOW` there have no `FROM` and are reported (item 1).
     > Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SELECT Statement (Data Manipulation)" § Syntax (`<select_statement>`, `<set_operator>`)
  5. **`SQL FUNCTION` blocks** (`sql-sqlscript.md` §4.1b): the block is one table reference of the query around it. Its statements are checked on their own, and no `;`, bracket or clause of the block changes the state of that query. The query goes on after the `END`, at its own parenthesis level: `... END ORDER BY a WHERE a > 0` and `... END WHERE a > 0 GROUP BY a WHERE a > 1` are reported as after a table name.
- **Diagnostic Examples:**
  - `'WHERE' clause must appear after 'FROM' clause in SELECT query.`
  - `Unexpected 'WHERE' clause after 'ORDER BY' clause in SELECT query.`
  - `Duplicate 'WHERE' clause in SELECT query.`

---

### `HANA-SYN-028` — SQLScript Header & Block Declaration Ordering

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Logic Container", "Imperative SQLScript Logic", "Built-In Libraries", "Default Values for Parameters", "DEFAULT EMPTY for Tabular Parameters", "Table Variable Type Definition", "Supported Error Codes" (`ERR_SQLSCRIPT_OUT_PARAM_DEFAULT` 1283, `ERR_SQLSCRIPT_INITIAL_ASSIGNMENT_REQUIRED_FOR_CONSTANT_TABLE` 1349)

- **Platform:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
- **Applies To:** `sql`, `hanasql`, `sqlscript`, `procedure`, `hdbprocedure`, `hdbfunction`, `hdbtablefunction`, `hdbscalarfunction`, `hdblibrary`, `hdbtrigger`, `hdbvirtualprocedure`, `hdbvirtualfunction`, `hdbmigrationtable`
- **Severity:** `error` (`warning` + `unnecessary` tag for unreachable statements)
- **Category:** `syntax`
- **Grammar Reference:**

```ebnf
procedure_header ::= [ "CREATE" [ "OR" "REPLACE" ] | "ALTER" ] "PROCEDURE" <name>
                     [ "(" <param_list> ")" ]
                     [ "LANGUAGE" <lang> ] [ "SQL" "SECURITY" ( "DEFINER" | "INVOKER" ) ]
                     [ "DEFAULT" "SCHEMA" <schema> ] [ "READS" "SQL" "DATA" ]
                     [ <variable_cache_clause> ] [ "DETERMINISTIC" ] [ "WITH" "ENCRYPTION" ]
                     [ "AUTOCOMMIT" "DDL" ( "ON" | "OFF" ) ]
                     "AS" [ "USING" <lib> [ "AS" <alias> ] ";" ... ] [ <header_decl> ... ] ( "BEGIN" ... "END" | "HEADER" "ONLY" ) ;

function_header  ::= [ "CREATE" [ "OR" "REPLACE" ] | "ALTER" | "VIRTUAL" ] "FUNCTION" <name>
                     [ "(" <in_param_list> ")" ]
                     "RETURNS" ( <scalar_ret_list> | "TABLE" "(" ... ")" )
                     [ "LANGUAGE" <lang> ] [ "SQL" "SECURITY" ( "DEFINER" | "INVOKER" ) ]
                     [ "DEFAULT" "SCHEMA" <schema> ] [ "READS" "SQL" "DATA" ] [ <variable_cache_clause> ]
                     [ "DETERMINISTIC" ] [ "WITH" "ENCRYPTION" ]
                     [ [ "NO" ] "STRUCTURED" "FILTER" "CHECK" ]
                     "AS" [ "USING" <lib> [ "AS" <alias> ] ";" ... ] [ <header_decl> ... ] ( "BEGIN" ... "END" | "HEADER" "ONLY" ) ;

compound_scope   ::= [ "SEQUENTIAL" "EXECUTION" | "PARALLEL" "EXECUTION" | "AUTONOMOUS" "TRANSACTION" ]
                     [ <using_stmt>* ]        /* root BEGIN only */
                     [ <proc_decl>* ]         /* DECLARE var | table | array | cursor | condition */
                     [ <proc_handler>* ]      /* DECLARE (EXIT | CONTINUE) HANDLER FOR ... */
                     [ <proc_stmt>* ] ;       /* executable statements */

header_decl      ::= [ "DECLARE" ] ( <proc_variable> | <proc_table_variable> | <proc_condition>
                                   | "CURSOR" <name> [ "(" ... ")" ] [ ( "WITH" | "WITHOUT" ) "HOLD" ] "FOR" <query> ) ";" ;
                     /* between AS and the root BEGIN; its names are routine variables */
```

- **Conditions:**
  1. **Routine Header Placement & Duplicates (`error`):**
     - Header clauses (`RETURNS`, `LANGUAGE`, `SQL SECURITY`, `DEFAULT SCHEMA`, `READS SQL DATA`, `DETERMINISTIC`, `WITH ENCRYPTION`, `AUTOCOMMIT DDL`, `[NO] STRUCTURED FILTER CHECK`) MUST precede `AS` (and `BEGIN`) and MUST NOT repeat in the same routine header.
     - On `FUNCTION` headers, `RETURNS` MUST appear after parameters and before trailing options (`LANGUAGE`, `SQL SECURITY`, `DEFAULT SCHEMA`, `DETERMINISTIC`, `WITH ENCRYPTION`, `STRUCTURED FILTER CHECK`, `AS`). (`RETURNS` is optional on `ALTER FUNCTION`.)
     - Block modifiers (`SEQUENTIAL EXECUTION`, `PARALLEL EXECUTION`, `AUTONOMOUS TRANSACTION`) MUST NOT appear in the routine header before `AS`.
  2. **Header Clause & Parameter Compatibility (`error`):**
     - `OUT` and `INOUT` parameter modes are disallowed in `FUNCTION` parameter lists (only `IN` is permitted).
     - An `OUT` or `INOUT` parameter of a `PROCEDURE` (library members included) takes no default value: `DEFAULT <value>` is reported on the word `DEFAULT`. `DEFAULT EMPTY` of an `OUT` parameter is allowed, and reported for `INOUT`. A procedure needs a `BEGIN` or `HEADER ONLY` for the check: the guides print `INOUT` defaults of built-in procedures (`AS BUILTIN`). In a `FUNCTION` the mode itself is reported, and nothing more.
     - `RETURNS` and `[NO] STRUCTURED FILTER CHECK` are disallowed in `PROCEDURE` headers.
     - `AUTOCOMMIT DDL ON|OFF` is disallowed in `FUNCTION` headers and in `READS SQL DATA` `PROCEDURE` headers.
     - `CREATE FUNCTION` / HDI `FUNCTION` / `VIRTUAL FUNCTION` headers MUST declare `RETURNS`.
  3. **`USING` Library Placement (`error`):**
     - `USING <library_name> [AS <alias>];` MUST appear either between `AS` and the root `BEGIN`, or at the start of the root `BEGIN` block before any `DECLARE` or executable statement.
     - `USING` after declarations/statements or inside nested blocks (`IF`, `ELSEIF`, `ELSE`, `FOR`, `WHILE`, `LOOP`, nested `BEGIN`, handler body) is rejected.
  4. **Compound Block Declaration Order (`error`):**
     - Every compound scope (`BEGIN ... END`, `IF ... THEN`, `ELSEIF ... THEN`, `ELSE`, `FOR ... DO`, `WHILE ... DO`, `LOOP`, handler `BEGIN ... END`) enforces: block option (`SEQUENTIAL EXECUTION`, etc.) -> `<proc_decl_list>` (`DECLARE <var|table|array|cursor|condition>`) -> `<proc_handler_list>` (`DECLARE EXIT|CONTINUE HANDLER FOR ...`) -> `<proc_stmt_list>` (executables).
     - Single-statement handler bodies (`DECLARE EXIT HANDLER FOR ... <stmt>;`) remain scoped to `<proc_handler_list>` and do not advance the enclosing block to `<proc_stmt_list>`.
     - Compound handler bodies (`DECLARE ... HANDLER FOR ... BEGIN ... END;`) open an independent nested child scope allowing local declarations inside the handler.
     - **Constant table variables:** a `CONSTANT` table variable is read-only, so it gets its rows in its declaration. `DECLARE <name> [, ...] CONSTANT ( TABLE ( ... ) | TABLE LIKE <table> | <table type> );` without `DEFAULT`, `=` or `:=` is reported on each name, in a block and between `AS` and `BEGIN`. A name after `CONSTANT` counts as a table type when it is no built-in type and no near miss of one (`HANA-SYN-021`). A scalar `CONSTANT` without a value is not reported: the guides do not say that it is an error.
  5. **Handler Scope Conflicts & Duplicates (`error`):**
     - `EXIT HANDLER` and `CONTINUE HANDLER` cannot appear in the same scope regardless of declaration order.
     - `EXIT HANDLER` cannot be declared in any nested scope inside an ancestor scope that declared a `CONTINUE HANDLER`. (A `CONTINUE HANDLER` nested inside an `EXIT HANDLER` scope is permitted.)
     - Duplicate condition specifications (e.g., two `SQLEXCEPTION`, two identical `SQL_ERROR_CODE <n>`, or two identical named conditions) within the same scope are rejected.
  6. **Unreachable Statements (`warning`, tag `unnecessary`):**
     - Sibling statements appearing after an unconditional control-flow terminator (`RETURN`, `SIGNAL`, `RESIGNAL`, `BREAK`, `CONTINUE`) within the same block/branch statement list (excluding single-statement handler bodies) are flagged as unreachable.
     - **Continue handlers:** after a `CONTINUE` handler has run, execution goes on with the statement after the one that raised the error (SAP HANA SQLScript Reference for SAP HANA Platform, "DECLARE CONTINUE HANDLER" § Continue After Handling). So a `SIGNAL` does not end its statement list when its block, or a block around it in the same routine, declares a `CONTINUE` handler that may catch it: one for `SQLEXCEPTION` or for the error code that it raises. A condition name, in the `SIGNAL` or in the handler, stands for the code of its declaration (`DECLARE <name> CONDITION FOR SQL_ERROR_CODE <n>`) in the innermost of these blocks. A condition declared without a code, or not declared in the routine, may match any code. Two different codes do not match, and an `EXIT` handler leaves its block, so the warning stays. `RESIGNAL` is valid only in an `EXIT` handler and always ends its list.
  7. **`.hdblibrary` Member Declaration Order (`error`):**
     - Inside `LIBRARY ... AS BEGIN ... END`, `PUBLIC` / `PRIVATE VARIABLE` declarations MUST precede any `PROCEDURE` or `FUNCTION` member declaration, and `DEFAULT` / `=` / `:=` initializers on library variables (including qualified/quoted variable names) require `CONSTANT`.
     - **QuickFix / Refactor:** Non-constant initializers offer preferred QuickFix `Add 'CONSTANT'` (inserting `CONSTANT` after the variable name); variables declared after member procedures/functions offer non-preferred `refactor` `Move declaration before first member`.
- **Diagnostic Examples:**
  - `Header clause 'READS SQL DATA' must appear before 'AS'.`
  - `Parameter mode 'OUT' is not allowed in a FUNCTION header; use PROCEDURE or RETURNS instead.`
  - `'AUTOCOMMIT DDL' is not allowed in a READS SQL DATA procedure or a function.`
  - `OUT parameter 'EV_TOTAL' cannot have a default value: only IN parameters can.`
  - `Constant table variable 'LT_ZONES' has no value: assign its rows in the declaration with '=' or DEFAULT.`
  - `'USING' declaration must appear before 'DECLARE' and statements at routine root level.`
  - `'DECLARE' must appear before executable statements in this block.`
  - `'DECLARE' variable/cursor/condition must appear before 'DECLARE ... HANDLER' in this block.`
  - `'EXIT HANDLER' cannot be combined with 'CONTINUE HANDLER' in the same or enclosing scope.`
  - `Duplicate condition handler for 'SQLEXCEPTION' in this scope.`
  - `Library variable declarations must appear before member procedures and functions.`
  - `Unreachable statement after 'RETURN'.`
- **QuickFix** (see *QuickFix Matrix*): a header clause after `AS` -> `Move 'READS SQL DATA' before 'AS'`. A duplicate header clause -> `Remove duplicate '<clause>'`, preferred only when both occurrences are the same text. A `DECLARE` after executable statements (or after handlers), and a handler after executable statements -> `Move declaration before the executable statements` / `... before the handlers`, at the indentation of the block's first handler or statement. That move is preferred only when the declaration reads no variable and its initializer holds only literals, because a moved initializer runs before the statements that set its inputs. A compound handler body (`BEGIN ... END`) is not moved.

---

### `HANA-SYN-029` — SQLScript Context-Sensitive Statement Rules

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Logic Container", "Imperative SQLScript Logic", "Explicit Parallel Execution", "Supported Error Codes" (`ERR_SQL_NOT_ALLOWED_SUBJ_TAB_ACCESS_TRIGGER` 451, `ERR_SQLSCRIPT_NOT_ALLOWED_CONCURRENT_WRITES` 1345, `ERR_SQLSCRIPT_NOT_ALLOWED_CONCURRENT_READ_AND_WRITE` 1346)
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE TRIGGER Statement (Data Definition)", "SELECT Statement (Data Manipulation)" (`INTO <table>`)

- **Platform:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
- **Applies To:** `sql`, `hanasql`, `sqlscript`, `procedure`, `hdbprocedure`, `hdbfunction`, `hdbtablefunction`, `hdbscalarfunction`, `hdblibrary`, `hdbtrigger`, `hdbmigrationtable`
- **Severity:** `error` (`warning` for `DETERMINISTIC` non-deterministic built-in usage)
- **Category:** `syntax`
- **Conditions:**
  1. **Read-Only Restrictions (`FUNCTION` & `READS SQL DATA` `PROCEDURE`) (`error`):**
     - Disallow DML modifying persistent catalog tables (`INSERT`, `UPDATE`, `DELETE`, `UPSERT`, `MERGE`, `REPLACE`) inside `FUNCTION` (scalar or table UDF) and `READS SQL DATA` `PROCEDURE` bodies. DML targeting local `:table_var` table variables (`:lt.INSERT(...)`, `INSERT INTO :lt ...`, `UPDATE :lt ...`, `DELETE FROM :lt ...`) IS permitted.
     - Disallow DDL (`CREATE`, `ALTER`, `DROP`, `RENAME`, `TRUNCATE`), transaction control (`COMMIT`, `ROLLBACK`, `SAVEPOINT`, `SET TRANSACTION`, `LOCK TABLE`), and `BEGIN AUTONOMOUS TRANSACTION`.
     - **Dynamic SQL (`EXEC`, `EXECUTE IMMEDIATE`):** allowed in table UDFs and `READS SQL DATA` procedures, where it runs read-only ("DSQL can be used in a read-only context, for example read-only procedures and table user-defined functions"; a statement that is not read-only fails at run time). Reported there only when the SQL is a static SQL string (one literal, or a chain of literals only: `sql-intellisense.md` §10.5) whose statement is not read-only (`EXEC 'DROP TABLE t'`, `EXEC 'DROP ' || 'TABLE t'`: DML write, DDL, `COMMIT` / `ROLLBACK`). The same check applies to an `EXEC ... READS SQL DATA` statement anywhere. SQL concatenated with a variable, and variable SQL, are not inspected. Still rejected in **scalar** UDFs (`Dynamic SQL ('EXEC') is not allowed inside a scalar FUNCTION.`).
     - Inside `FUNCTION` bodies, additionally disallow `BEGIN PARALLEL EXECUTION`.
     - **`CALL` inside a `FUNCTION`:** allowed. A function is read-only, so every function or procedure it selects from or calls must be read-only too; whether a callee is read-only is a catalog fact and is not checked offline. The one documented exception is reported: `CALL <lib>:LOG(...)` of the built-in `SQLSCRIPT_LOGGING` library (by its name or a `USING [SYS.]SQLSCRIPT_LOGGING AS <alias>` alias) inside a **scalar** UDF (`'SQLSCRIPT_LOGGING' procedure 'LOG' is not available inside a scalar FUNCTION; log from a procedure or a table function.`). Table UDFs may log. `CALL` inside `BEGIN AUTONOMOUS TRANSACTION` stays rejected (item 7), which also covers `LOG` there.

       > Source: SAP HANA SQLScript Reference for SAP HANA Platform, "CREATE FUNCTION" (read-only callees), "User-Defined Functions"
       > Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Built-In Library SQLSCRIPT_LOGGING" (`LOG` restriction, logging from table functions)
       > Source: SAP HANA Cloud, SAP HANA SQLScript Reference, "CREATE FUNCTION", "Built-In Library SQLSCRIPT_LOGGING"
  2. **`DETERMINISTIC` Routine Side-Effect / Nondeterminism Check (`warning`):**
     - Inside `DETERMINISTIC` procedures or functions, warn on non-deterministic functions/values (`RAND`, `RAND_SECURE`, `SYSUUID`, `SESSION_CONTEXT`, `SESSION_USER`, `CURRENT_TIMESTAMP`, `CURRENT_UTCTIMESTAMP`, `CURRENT_DATE`, `CURRENT_TIME`, `CURRENT_UTCDATE`, `CURRENT_UTCTIME`, `CURRENT_MVCC_SNAPSHOT_TIMESTAMP`, `CURRENT_TRANSACTION_ISOLATION_LEVEL`, `NOW`) and sequence access (`.NEXTVAL`, `.CURRVAL`).
  3. **`RETURN` Statement Semantics by Routine Kind (`error`):**
     - **Table UDF (`RETURNS TABLE (...)`, or `RETURNS <table type name>`: `sql-sqlscript.md` §4.1b):** A concrete SQLScript `BEGIN ... END` body (excluding `VIRTUAL`, `HEADER ONLY`, foreign language, and `ALTER FUNCTION` without `RETURNS`) MUST execute at least one `RETURN <table_expr_or_select>;` and MUST NOT use bare `RETURN;`.
     - **Scalar UDF / `PROCEDURE` / `TRIGGER` / `DO`:** `RETURN <expr>;` returning an expression is rejected; Scalar UDFs assign return variables directly and optionally exit with bare `RETURN;`, and `PROCEDURE`/`TRIGGER`/`DO` only allow bare `RETURN;`.
  4. **Loop Control (`BREAK` / `CONTINUE`) (`error`):**
     - `BREAK` and `CONTINUE` are rejected outside `LOOP`, `WHILE`, and `FOR` loop bodies (and inside exception handlers unless nested inside a handler-local loop).
  5. **Exception Handling Statements (`RESIGNAL` / `SIGNAL`) (`error`):**
     - `RESIGNAL` is rejected outside an exception handler body (`DECLARE EXIT|CONTINUE HANDLER`).
     - `SIGNAL SQL_ERROR_CODE <n>` requires user-defined error code `<n>` in range `10000..19999`. (`DECLARE <cond> CONDITION FOR SQL_ERROR_CODE <n>` permits built-in SQL error codes.)
  6. **Nested Anonymous Blocks (`DO BEGIN`) (`error`):**
     - Anonymous `DO [(...)] BEGIN ... END` blocks cannot be nested inside `PROCEDURE`, `FUNCTION`, `TRIGGER`, or `DO` bodies.
  7. **`BEGIN AUTONOMOUS TRANSACTION` & `BEGIN PARALLEL EXECUTION` Restrictions (`error`):**
     - Inside `BEGIN PARALLEL EXECUTION`: disallowed in `FUNCTION` and `TRIGGER` bodies; disallow `EXEC` / `EXECUTE IMMEDIATE`, DDL, `COMMIT` / `ROLLBACK` / `SAVEPOINT`, `DECLARE ... HANDLER`, and `RETURN`.
     - Inside `BEGIN AUTONOMOUS TRANSACTION`: disallow `CALL`, DDL, dynamic SQL (`EXEC` / `EXECUTE IMMEDIATE`), and cursor operations (`DECLARE ... CURSOR`, `OPEN`, `FETCH`, `CLOSE`). Disallowed in `TRIGGER` bodies.
     - **Tables of a parallel block:** two statements of a `BEGIN PARALLEL EXECUTION` block must not change one table, and a table that one statement changes must not be read by another. Two statements that only read a table are allowed, and so is a statement that reads the table it changes itself.
       - *Changes:* the target of `INSERT INTO`, `UPDATE`, `DELETE FROM`, `UPSERT`, `REPLACE` and `MERGE INTO`, and the table of `SELECT ... FROM ... INTO <table>` (one name that no parameter or declaration has).
       - *Reads:* the tables of every `FROM` clause of the statement (subqueries, joins and assigned queries included) and of the `USING` of a `MERGE`. Not a table variable, a name of the `WITH` clause, or a function.
       - A nested `BEGIN ... END` counts as one statement of the block that uses the tables of all its statements.
       - *Reported on:* the table name in the later statement that changes it, or the table name in the statement that reads it. A statement with both gets the first finding only.
       - *Not reported:* statements in an `IF` or a loop of the block (they may not run); a `CALL`, whose procedure may change tables; two names of which only one has a schema, or with different schemas (a synonym may join them); a block with conditional compilation; a block in a routine that allows no parallel block or no DML (above, item 1).
     - **Trigger Precedence:** When `BEGIN AUTONOMOUS TRANSACTION` or `BEGIN PARALLEL EXECUTION` is already rejected at the block header inside a `TRIGGER` body, secondary `autonomous`/`parallel` context restrictions are not additionally layered onto inner statements (direct `TRIGGER` restrictions such as DDL, transaction control, and dynamic SQL still apply).
  8. **Top-Level Imperative Statements (`error`):**
     - The block of an `SQL FUNCTION` is a routine body (item 10).
     - Imperative SQLScript statements (`DECLARE`, `IF ... THEN`, `LOOP`, `WHILE`, `FOR`, `BREAK`, `CONTINUE`, `SIGNAL`, `RESIGNAL`, `RETURN`) are rejected at top-level SQL script scope outside `PROCEDURE`, `FUNCTION`, `TRIGGER`, or `DO BEGIN ... END`.
  9. **`.hdblibrary` & `.hdbtrigger` Body Restrictions (`error`):**
     - Inside `LIBRARY ... AS BEGIN ... END`, only `[PUBLIC | PRIVATE] VARIABLE`, `PROCEDURE`, and `FUNCTION` members are permitted (`PUBLIC` or `PRIVATE` required on members; direct executable/declarative statements outside members are rejected). Missing visibility offers QuickFixes `Add 'PRIVATE'` (`isPreferred: true`) and `Add 'PUBLIC'` (`isPreferred: false`).
     - **End-user test annotations `[XSA]` `[HDI]` `[CLOUD]` (`sql-sqlscript.md` §4.1b):** one or more `@Test()`, `@TestSetUp...()`, `@TestTearDown...()` or `@TestClassification(...)` annotations (catalog role `test-annotation`) may precede a member procedure of a `LANGUAGE SQLSCRIPT TEST` library. Reported: an annotation in a library without `TEST` (`Test annotation '@Test' is only allowed in a 'LANGUAGE SQLSCRIPT TEST' library.`), before a `VARIABLE` or `FUNCTION` member (`... applies only to a library member procedure.`), and an annotated procedure with parameters (`A test procedure marked with '@Test' cannot have parameters.`, at its `(`). Members without annotations are helpers and may take parameters. Other pragmas before a library member stay rejected; an unknown `@name` is `HANA-SYN-005`.

       > Source: SAP HANA SQLScript Reference for SAP HANA Platform, "End-User Test Framework in SQLScript"
     - Inside `TRIGGER ... BEGIN ... END`, DDL (`CREATE`, `ALTER`, `DROP`, `RENAME`, `TRUNCATE`), transaction control (`COMMIT`, `ROLLBACK`, `SAVEPOINT`, `LOCK TABLE`, `SET TRANSACTION`), dynamic SQL (`EXEC`, `EXECUTE IMMEDIATE`), `BEGIN AUTONOMOUS TRANSACTION`, and `BEGIN PARALLEL EXECUTION` are rejected.
     - **Subject table of a trigger:** an `INSERT`, `UPDATE`, `DELETE`, `UPSERT`, `REPLACE` or `MERGE INTO` whose target is the table after `ON` is reported on the target name. In a `BEFORE` trigger, the row is changed by an assignment to the transition variable instead.
       - The names are the same when both have the same schema, or both none. A name with a schema and one without are not compared.
       - *Not reported:* an `INSTEAD OF` trigger, whose subject is a view; a query of the subject table: it is allowed unless the table is partitioned, which the trigger does not show.
  10. **SQL Embedded Functions (`sql-sqlscript.md` §4.1b) (`error`):**
     - The block of an `SQL FUNCTION` is the body of a table function, or of a scalar function with `RETURNS <name> <type>`, wherever the query stands. The rules for a function apply in it: it is read-only (item 1) and returns a table (item 3). The loops, handlers and block modifiers around the query do not count in it: `BREAK` needs a loop of the block. Inside a `DETERMINISTIC` routine, item 2 applies to the block too. The context of the statement around it goes on after the `END`.

       > Source: SAP HANA SQLScript Reference for SAP HANA Platform, "SQL Embedded Function"
- **Diagnostic Examples:**
  - `'INSERT' on persistent table 'TAB' is not allowed inside a READS SQL DATA procedure or FUNCTION.`
  - `Dynamic SQL ('EXECUTE IMMEDIATE') is not allowed inside a FUNCTION or READS SQL DATA procedure.`
  - `Non-deterministic expression 'RAND' used inside a DETERMINISTIC routine.`
  - `Table UDF must return a table expression via 'RETURN <query_or_table_var>;'.`
  - `'RETURN <expr>' is only allowed in a Table UDF; use return parameter assignment or bare 'RETURN;' instead.`
  - `'BREAK' is only allowed inside a 'LOOP', 'WHILE', or 'FOR' statement.`
  - `'RESIGNAL' is only allowed inside a 'DECLARE ... HANDLER' exception handler.`
  - `'SIGNAL SQL_ERROR_CODE' code 500 must be a user-defined error code between 10000 and 19999.`
  - `Nested 'DO BEGIN ... END' anonymous blocks are not allowed inside a routine.`
  - `'CALL' is not allowed inside 'BEGIN AUTONOMOUS TRANSACTION'.`
  - `Imperative statement 'DECLARE' is only allowed inside a routine or 'DO BEGIN ... END' block.`
  - `Library member 'FUNCTION' must specify 'PUBLIC' or 'PRIVATE' visibility.`
  - `DDL statement 'CREATE' is not allowed inside a TRIGGER body.`
  - `'UPDATE' changes 'ORDERS', the table of this trigger: a trigger cannot change its own table.`
  - `Another statement of this 'BEGIN PARALLEL EXECUTION' block changes 'STOCK' too: only one of them may change a table.`
  - `Another statement of this 'BEGIN PARALLEL EXECUTION' block changes 'STOCK', so this statement cannot read it.`

---

### `HANA-SYN-040` — Unconsumed Token or Missing `AS` in Routine / Library / Trigger Header

> Source: `docs/specs/grammars/sql-sqlscript.md` §4.1 (procedure, function, virtual routine, library, trigger, and `DO` headers)
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "User-Defined Libraries" (CREATE / ALTER PROCEDURE, CREATE / ALTER FUNCTION)

- **Severity:** `error`
- **Platform Scope:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
- **Target Extensions:** `.sql`, `.hanasql`, `.sqlscript`, `.hdbprocedure`, `.hdbfunction`, `.hdbtablefunction`, `.hdbscalarfunction`, `.hdblibrary` (library header and every `PUBLIC` / `PRIVATE` member header), `.hdbtrigger`, `.hdbvirtualprocedure`, `.hdbvirtualfunction`, `.hdbmigrationtable`.
- **AST / Token Trigger:** A deterministic consuming parser (`src/analyzer/sql-header.ts`) runs at every statement start that opens `[CREATE [OR REPLACE] | ALTER] [VIRTUAL] PROCEDURE | FUNCTION | LIBRARY`, `[CREATE [OR REPLACE]] TRIGGER`, `DO [(...)] BEGIN`, or a library member. Every token from the header start through `AS` -> `{ USING <lib> [AS <alias>]; }` -> `{ <header_decl> }` -> `BEGIN` (or `HEADER ONLY [ON INVALID]` / `;`) must be consumed by a §4.1 production. A procedure or function may declare variables and cursors between `AS` and `BEGIN` (`sql-sqlscript.md` §4.1 `header_decl`), with or without `DECLARE`; each declaration must end with `;` before `BEGIN` (the `BEGIN` of an `SQL FUNCTION` in the query of a cursor is part of the declaration, `sql-sqlscript.md` §4.1b, and the statements of that block are checked like those of any block):
  1. **Unconsumed token:** any word, literal, operator, or punctuation that does not start or continue a header production (`INVOKER,`, `AWlpqwkr`, stray `+`). One diagnostic is reported per contiguous run of unexpected tokens; parsing resumes at the next recognized clause keyword.
  2. **Missing `AS`:** `BEGIN`, `HEADER ONLY`, or the terminating `;` reached before `AS` on a procedure, function, or library header (QuickFix `Insert 'AS'` before `BEGIN` / `HEADER ONLY`). Not applied to triggers / `DO` (no `AS`), option-only `ALTER` forms (`ALTER FUNCTION f STRUCTURED FILTER CHECK;`), management forms (`ALTER PROCEDURE p RECOMPILE`, `... ENCRYPTION ON`, `... ADD | DROP VARIABLE CACHE ...`), or virtual routines.
  3. **Malformed clause argument:** `SQL SECURITY` without `DEFINER` / `INVOKER`, `AUTOCOMMIT DDL` without `ON` / `OFF`, `LANGUAGE` / `DEFAULT SCHEMA` / `WITH RESULT VIEW` / `USING` without a name, `RETURNS` without a type or with `TABLE` but no column list, `HEADER ONLY` not followed by `;` or `ON INVALID BEGIN`, `AS` followed by anything other than `USING`, a declaration (with optional single pragmas `@<name>(...)` before it), `BEGIN`, or `HEADER ONLY`; a pragma scope there is `HANA-SYN-005` item 5 (a statement, an exception handler, a declaration without its `;`, `CURSOR` without `FOR <query>`). A word one edit away from `BEGIN` / `USING` / `HEADER` and not followed by a type is the typo (`HANA-SYN-021`), not a declaration; a header clause word with no type after it (`AS READS SQL DATA BEGIN`) is a misplaced clause (`HANA-SYN-028`). When a closed-choice argument is missing and the next token is another clause, `AS`, `BEGIN` or `;`, each choice is offered as a non-preferred QuickFix (`Insert 'DEFINER'`, `Insert 'INVOKER'`).
  4. **Trigger header** (`BEFORE | AFTER | INSTEAD OF` -> `INSERT | DELETE | UPDATE [[EXCEPT] OF <cols>]` `{OR <event>}` -> `ON <table>` -> `[REFERENCING (OLD | NEW) (ROW | TABLE) [AS] <name>, ...]` -> `[FOR EACH ROW | STATEMENT]` -> `[FOLLOWS | PRECEDES <triggers>]` -> `[ONLINE]` -> `BEGIN`): a missing or misplaced element.
- **Slot-Aware Typo Recovery (`HANA-SYN-021`):** before reporting an unconsumed word, it is matched against the follow-set of its exact slot (including 2–3 letter keywords such as `AS`, `ON`, `OF`, `OR`), e.g. `ASd` -> `AS`, `LANUAGE` -> `LANGUAGE`, `SECURTY` -> `SECURITY`, `INVOKR` -> `INVOKER`, `RETURN` -> `RETURNS`, `AFTR` -> `AFTER`. A match is reported as `HANA-SYN-021` with a `Replace '<typo>' with '<KEYWORD>'` QuickFix, and parsing continues as if the keyword had been written (so no cascading `HANA-SYN-040`).
- **Cascade Suppression:** structural `HANA-SYN-040` issues are dropped for a header that contains an unclosed / unmatched delimiter (`HANA-SYN-003`); `HANA-SYN-005` / `HANA-SYN-006` lexical spans suppress diagnostics inside or directly after them.
- **Not Accepted (not in the SAP HANA references):** `MODIFIES SQL DATA`, `CALLED ON NULL INPUT`, `[NO] CACHE` in the header (the table-UDF result cache is `END WITH [STATIC] CACHE ...` after the body).
- **Diagnostic Examples:**
  - `Unexpected ',' in FUNCTION header; expected 'DEFAULT SCHEMA', 'READS SQL DATA', 'VARIABLE CACHE', 'DETERMINISTIC', 'WITH ENCRYPTION', 'STRUCTURED FILTER CHECK', 'AS'.`
  - `Unknown keyword 'ASd' in FUNCTION header. Did you mean 'AS'?` (`HANA-SYN-021`)
  - `Missing 'AS' before 'BEGIN' in PROCEDURE header.`
  - `Unexpected 'SELECT' after 'AS'; expected 'USING', 'BEGIN', 'HEADER ONLY' or a variable / cursor declaration.`
  - `Expected 'DEFINER' or 'INVOKER' after 'SECURITY'.`
  - `Expected 'ON' in TRIGGER header (before subject table), found 'FROM'.`
- **QuickFix:**
  - **Before:**

    ```sql
    PROCEDURE "p"() LANGUAGE SQLSCRIPT SQL SECURITY INVOKER
    BEGIN
      SELECT 1 FROM DUMMY;
    END
    ```

  - **After:**

    ```sql
    PROCEDURE "p"() LANGUAGE SQLSCRIPT SQL SECURITY INVOKER
    AS BEGIN
      SELECT 1 FROM DUMMY;
    END
    ```

### `HANA-SYN-041` — Invalid Statement Start

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SQL Statements"
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Table Variable Operators" (imperative statements, assignments, multiple-output scalar UDF assignment)
> Source: SAP HANA Cloud, SAP HANA SQLScript Reference, "Built-in Library SQLSCRIPT_PRINT" (library member calls `LIB:PRINT_LINE(...)`)
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Map Reduce Operator" § Retrieving Multiple Outputs from MAP_REDUCE; SAP HANA Cloud, SAP HANA SQLScript Reference, "MAP_REDUCE Operator", the same section

- **Severity:** `error`
- **Platform Scope:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
- **Target Extensions:** `.sql`, `.hanasql`, `.sqlscript`, `.hdbprocedure`, `.hdbfunction`, `.hdbtablefunction`, `.hdbscalarfunction`, `.hdblibrary`, `.hdbtrigger`, `.hdbvirtualprocedure`, `.hdbvirtualfunction`, `.hdbmigrationtable`.
- **Statement Walker:** `src/analyzer/sql-statements.ts` follows the compound structure of each SQL section: routine / library / trigger / `DO` headers (consuming header parser, `HANA-SYN-040`), `BEGIN [SEQUENTIAL EXECUTION | PARALLEL EXECUTION | AUTONOMOUS TRANSACTION] ... END`, a `SEQUENTIAL EXECUTION` at the start of a branch or loop body (after `THEN`, `ELSE`, `DO`, `LOOP`), `IF ... THEN ... {ELSEIF ... THEN ...} [ELSE ...] END IF`, `WHILE ... DO ... END WHILE`, `FOR ... DO ... END FOR`, `LOOP ... END LOOP`, statement-level `CASE [<expr>] WHEN ... THEN <stmts> ... [ELSE <stmts>] END CASE`, `DECLARE (EXIT | CONTINUE) HANDLER FOR <conditions> <stmt>`, and library member scope. Conditions (`IF` / `ELSEIF` / `WHILE` / `WHEN`) are scanned to their `THEN` / `DO` at parenthesis depth 0 outside `CASE ... END` **expressions**, so expression-level `CASE WHEN ... THEN <expr> ELSE <expr> END` never opens or closes a statement list. The conditions of `IF` / `ELSEIF` / `WHILE` (hook `checkCondition`) and the bounds of a `FOR` range (hook `checkRangeBound`) go to the consuming parser. A `BEGIN ... END` nested inside a statement (anonymous `SQL FUNCTION ... BEGIN ... END` in a query) is walked as a block. An `END` that closes an enclosing block instead of the innermost one is left to that block, as in `HANA-SYN-020`. The hook `onPart` gives the blocks, branches and statements to folding and Expand Selection (`sql-intellisense.md` §17).
- **Statement Prefixes (skipped before validation):** `@<pragma>[(...)]` (see `HANA-SYN-005`), `#[INLINE]` / `#[NO_INLINE]` hints, and labels `<ident>:` (`HANA-SYN-020` *Labels*), with or without a space after the `:` (`sql-sqlscript.md` §4.1).
- **Valid Starters by Scope:**

  ```text
  sql_statement_starter  ::= ALTER | ANNOTATE | BACKUP | CALL | CANCEL | COMMENT | COMMIT | CONNECT | CREATE | DELETE
                           | DO | DROP | EXPLAIN | EXPORT | GRANT | IMPORT | INSERT | LOAD | LOCK | MERGE | RECOVER
                           | REFRESH | RELEASE | RENAME | REPLACE | REVOKE | ROLLBACK | SAVEPOINT | SELECT | SET
                           | TRUNCATE | UNLOAD | UNSET | UPDATE | UPSERT | VALIDATE | VALUES | WITH
                           | START TASK                                          (* `START` alone is none *)
                           | "(" ( SELECT | WITH | "(" ) ...                     (* parenthesized query *)
  sqlscript_starter      ::= BEGIN | BREAK | CALL | CASE | CLOSE | CONTINUE | DECLARE | DO | EXEC | EXECUTE | FETCH
                           | FOR | IF | LOOP | OPEN | RESIGNAL | RETURN | SIGNAL | USING | WHILE | WITH
  imperative_target      ::= [ ":" ] <ident> { "." <ident> | "[" <expr> "]" } ( ":=" | "=" )
                           | [ ":" ] <ident> { "." <ident> } "." <method> "("    (* :tv.INSERT(...), tv.DELETE(...) *)
                           | [ ":" ] <ident> "." "(" <ident> { "," <ident> } ")"
                             ( "." <method> "(" | "[" <expr> "]" ( "=" | ":=" ) ) (* :tv.(a, b).INSERT(...) *)
                           | "(" <ident> { "," <ident> } ")" ( "=" | ":=" )      (* multi-output scalar UDF *)
                           | <lib_alias> ":" <member> "("                       (* library procedure call *)
  map_reduce_statement   ::= MAP_REDUCE "(" ...                                 (* the reducer is a procedure *)
  library_member_starter ::= PUBLIC | PRIVATE | USING | VARIABLE | PROCEDURE | FUNCTION
  ```

  - **Top level** (`.sql`, `.hanasql`, `.sqlscript`, `.hdbmigrationtable` sections): `sql_statement_starter`; SQLScript imperative starters are accepted here because `HANA-SYN-029` already reports them outside a routine; `.hdbmigrationtable` additionally accepts the headerless roots `COLUMN` / `ROW`. Headerless HDI artifacts skip top-level validation (their root is checked by `HANA-SYN-004`).
  - **Imperative block** (`BEGIN`, `IF` / `ELSEIF` / `ELSE`, loop, `CASE` branch, handler body): `sql_statement_starter`, `sqlscript_starter`, `imperative_target`, or `map_reduce_statement`.
  - **`MAP_REDUCE` as a statement** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: with a table function as the reducer, the operator is the value of an assignment. A read-only procedure as the reducer returns its tables through its output arguments, so nothing is assigned: `MAP_REDUCE(:lt_in, f_map(:lt_in.id) GROUP BY id AS x, p_reduce(x.id, x, lt_out));`. It is valid only in a block. `MAP_MERGE` takes only a table function and stays invalid there.
  - **Library member scope** (`.hdblibrary` / `CREATE LIBRARY` body): only `library_member_starter` typos are reported here (`HANA-SYN-021`, superseding the generic `HANA-SYN-029` report on the same token); other invalid members are reported by `HANA-SYN-029`.
- **AST / Token Trigger:** the first token of a statement (after prefixes) is not a valid starter for its scope, e.g. `foobar;`, `ASd;`, `'Active';`, `123;`, `+ 1;`, `SELECTT * FROM T;`.
- **Typo Suggestions (`HANA-SYN-021`):** an invalid word starter is matched against the valid starters of the enclosing scope (`SELECTT` -> `SELECT`, `DECLRE` -> `DECLARE`, `UPSRT` -> `UPSERT`, `PUBLC` -> `PUBLIC` in library scope) and reported with a `Replace '<typo>' with '<KEYWORD>'` QuickFix. A misspelled word that forms a valid assignment (`retrun = 5;`) is an assignment, not a typo.
- **Guards:** a section with a `HANA-SYN-003` (delimiter) or `HANA-SYN-020` (compound block, not a label) error is skipped, because its statement boundaries cannot be trusted; tokens on lines with a broken quoted identifier, and tokens already carrying a diagnostic, are not reported again.
- **Diagnostic Examples:**
  - `Invalid statement start: unexpected identifier 'foobar'; expected a SQL or SQLScript statement, or an assignment ('foobar = <expression>;').`
  - `Invalid statement start: unexpected string literal ''Active''; expected a SQL or SQLScript statement, or an assignment ('<variable> = <expression>;').`
  - `Unknown statement keyword 'DECLRE'. Did you mean 'DECLARE'?` (`HANA-SYN-021`)
- **QuickFix:**
  - **Before:**

    ```sql
    DO BEGIN
      DECLRE x INT;
    END;
    ```

  - **After:**

    ```sql
    DO BEGIN
      DECLARE x INT;
    END;
    ```

### `HANA-SYN-042` — Unconsumed Token at a Clause or Expression Boundary

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SELECT Statement (Data Manipulation)", "INSERT Statement (Data Manipulation)", "UPDATE Statement (Data Manipulation)", "DELETE Statement (Data Manipulation)", "CREATE VIEW Statement (Data Definition)", "CREATE TABLE Statement (Data Definition)", "Expressions", "Predicates", "Operators" (UPSERT / REPLACE, CREATE SEQUENCE Statements)
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "DECLARE EXIT HANDLER", "Return an Element of an Array", "Cursors" (assignments, SIGNAL / RESIGNAL)
> Source: `docs/specs/grammars/sql-sqlscript.md` §4.1

- **Severity:** `error`
- **Platform Scope:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
- **Target Extensions:** all SQL / SQLScript languages, including headerless HDI DDL (`.hdbview`, `.hdbtable`, `.hdbsequence`, ...) and `.hdbmigrationtable` sections.
- **Parsers:** `src/analyzer/sql-clauses.ts` (pure TypeScript, zero runtime dependencies) validates each statement range delimited by the statement walker (`HANA-SYN-041`). The walker owns statement extents, so a clause error never desynchronizes the walk.
  - **Pratt expression parser** (`<expr>`), binding powers `OR` 1 < `AND` 2 < `NOT` 3 < comparison / predicates 4 < `||` 5 < `+ -` 6 < `* / %` 7 < unary `+ -` 8. Operands: literals (strings, numbers, `?`, `DATE | TIME | TIMESTAMP | SECONDDATE '..'`, `INTERVAL '..' <unit>`), `:var`, `::sysvar`, (quoted) identifier chains, function calls with `OVER (...)` / `WITHIN GROUP (...)` / `FILTER (...)`, member / method / index postfixes (`.ST_X()`, `:tv.col`, `:arr[1]`, `t.*`), `CASE [<expr>] WHEN ... THEN ... [ELSE ...] END`, `EXISTS (<query>)`, `NEW <type>(...)`, scalar subqueries, and parenthesized lists. Predicates: `IS [NOT] NULL | TRUE | FALSE | UNKNOWN`, `IS [NOT] DISTINCT FROM`, `[NOT] BETWEEN .. AND ..`, `[NOT] IN (...)`, `[NOT] LIKE .. [ESCAPE ..]`, `[NOT] LIKE_REGEXPR .. [FLAG ..]`, `[NOT] MEMBER OF`, `<cmp> ANY | ALL | SOME (<query>)`, `COLLATE <name>`. Function arguments are parsed leniently: special-syntax arguments (`EXTRACT(YEAR FROM d)`, `TRIM(BOTH ' ' FROM s)`, `STRING_AGG(x, ',' ORDER BY y)`) are skipped without diagnostics. `CAST ( <expr> AS <type> )` is parsed: the expression is checked and the type skipped.
  - **Queries:**

    ```ebnf
    query      ::= [ "WITH" cte_name [ "(" cols ")" ] "AS" "(" query ")" { "," ... } ]
                   term { ( "UNION" [ "ALL" | "DISTINCT" ] | "INTERSECT" | "EXCEPT" | "MINUS" ) term }
                   [ "ORDER" "BY" expr [ "ASC" | "DESC" ] [ "NULLS" ( "FIRST" | "LAST" ) ] { "," ... } ]
                   [ "LIMIT" expr [ "OFFSET" expr ] [ "TOTAL" "ROWCOUNT" ] ] [ "WITH" "HINT" "(" ... ")" ] ;
    term       ::= "(" query ")"
                 | "SELECT" [ "TOP" expr ] [ "ALL" | "DISTINCT" ] item [ [ "AS" ] alias ] { "," ... }
                   [ "INTO" targets [ "DEFAULT" expr { "," expr } ] ] [ "FROM" from_item { "," from_item } ]
                   [ "WHERE" expr ] [ "GROUP" "BY" ( expr | "GROUPING" "SETS" "(" ... ")" ) { "," ... } ]
                   [ "HAVING" expr ] ;
    from_item  ::= table_ref [ [ "AS" ] alias [ "(" cols ")" ] ]
                   { [ "NATURAL" ] [ "INNER" | "CROSS" | ( "LEFT" | "RIGHT" | "FULL" ) [ "OUTER" ] ]
                     [ ( "MANY" | "ONE" | "EXACT" "ONE" ) "TO" ( "MANY" | "ONE" | "EXACT" "ONE" ) ]
                     "JOIN" table_ref [ alias ] [ "ON" expr { "ON" expr } | "USING" "(" cols ")" ]
                   | case_join } ;                 (* case_join: HANA-SYN-025 item 7 *)
                                                   (* ON required except after CROSS / NATURAL; a join without
                                                      one is open and takes a later ON: t JOIN u JOIN v ON c1 ON c2 *)
    table_ref  ::= ( name | ":" var | "(" query ")" ) { "(" args ")" | "[" filter "]" | ":" assoc | "." name }
                   [ "WITH" "ORDINALITY" ]         (* "V"(5):"ASSOC"('EN'), t2:a[y1 > 1] *)
                 | hierarchy_call ;                (* sql-sqlscript.md §4.5 *)
    ```

  - **Statements:** `INSERT INTO <t> [(cols)] (VALUES (...) | <query>)`, `UPSERT | REPLACE <t> [(cols)] (VALUES (...) [WHERE <expr> | WITH PRIMARY KEY] | <query>)`, `UPDATE <t> [<alias>] SET <col> = <expr>, ... [FROM ...] [WHERE <expr> | WHERE CURRENT OF <cursor>]`, `DELETE [HISTORY] [FROM] <t> [<alias>] [WHERE <expr> | WHERE CURRENT OF <cursor>]`, `MERGE INTO <t> [PARTITION (<n>)] [[AS] <alias>] USING <from_item> ON <expr> <branches>` (incomplete statements: `HANA-SYN-025` item 8; positioned forms; `WHERE CURRENT <cursor>` before the statement end: `Expected 'OF' in 'WHERE CURRENT OF c' ...`, QuickFix `Insert 'OF'`), `DECLARE <names> [CONSTANT] <type> [NOT NULL] [(DEFAULT | = | :=) <expr | query>]` (the type is checked, *Declarations and exception handlers* below), `DECLARE [CURSOR] <c> [CURSOR] [(params)] [{ WITH | WITHOUT } HOLD] FOR <query>` (also a cursor declared between a routine header's `AS` and `BEGIN`, `[DECLARE] CURSOR <c> [(params)] [{ WITH | WITHOUT } HOLD] FOR <query>;`, which the routine header parser delimits), `DECLARE <c> CONDITION [FOR SQL_ERROR_CODE <n>]`, `OPEN <c> [(<args>)]`, `FETCH <c> INTO <variables>`, `CLOSE <c>` (incomplete declarations and cursor statements: `HANA-SYN-025` item 9), `RETURN [<expr | query>]`, `<target> (= | :=) <expr | query>`, `CALL <proc>(...)`, `[WITH SQL STATISTICS INTO <v> DO] (EXEC | EXECUTE IMMEDIATE) ...` (grammar below), `SIGNAL <cond> | SQL_ERROR_CODE <n> [SET MESSAGE_TEXT = <expr>]` and `RESIGNAL [<cond> | SQL_ERROR_CODE <n>] [SET MESSAGE_TEXT = <expr>]` (*Signals* below), `IF` / `ELSEIF` / `WHILE` conditions, the bounds of `FOR <v> IN [REVERSE] <expr> .. <expr> DO`, `[CREATE [OR REPLACE]] [PROJECTION] VIEW <name> ... AS <query> [WITH ASSOCIATIONS (...)] [WITH ANONYMIZATION (...)]` (grammar below), `ALTER VIEW <name> WITH ANONYMIZATION (...)` and `REFRESH VIEW <name> ANONYMIZATION` (`docs/specs/grammars/sql-sqlscript.md` §4.14), `[CREATE] [<table_type>] TABLE <name> (<columns / constraints>)`, `[CREATE] TYPE <name> AS TABLE (...)`, `ALTER TABLE <name> ADD | ALTER | DROP (...)`, `[CREATE] ... INDEX` / `STATISTICS` / `GRAPH WORKSPACE` column lists (table DDL of `docs/specs/grammars/sql-sqlscript.md` §4.12, reported as `HANA-SYN-023` / `HANA-SYN-021`; incomplete statements: `HANA-SYN-025` item 10), the name of `DROP <noun>` and the `TO` of `GRANT ... ON <object>` (`HANA-SYN-025` item 10), `CREATE | ALTER USERGROUP` and `EXPLAIN [RECOMPILED] PLAN ... FOR <statement>` (§4.13), `[CREATE] SEQUENCE <name> [<option> {[,] <option>}] [RESET BY <subquery>]` (*Sequences* below), and the headerless `[HDI]` `[CLOUD]` `[CREATE] STRUCTURED FILTER` and `REMOTE TABLE REPLICA` productions of `docs/specs/grammars/sql-sqlscript.md` §4.11 (missing clauses are `HANA-SYN-025`; `NOT LIKE` without `LIKE`, a single-quoted or schema-qualified wildcard object, and a stray token after `REPLICA <target>` are `HANA-SYN-042`).
  - **Hierarchy functions** (`hierarchy_call`, §4.5): the clause list of the nine `HIERARCHY*` table functions, in any order, with their conditions, expressions and subqueries. Unlike the rest of the parser, a hierarchy call **recovers** after an error, so every misspelled clause keyword of one call is reported:
    - A typo in a clause-keyword or option slot is reported as `HANA-SYN-021` (with QuickFix) and parsing continues as if the suggested keyword had been written.
    - A token that fits no slot (`DEPTH FIRST`, `LOAD BI`) is reported as `HANA-SYN-042`. The tokens after it are skipped up to the next clause keyword (or typo of one), and parsing continues there.
    - An error inside a `SOURCE` / `START` / `JOIN` subquery is reported, the subquery's parentheses are skipped, and the clause list continues after them. A subquery the parser does not model is skipped silently.
  - **Views** (`[CREATE [OR REPLACE]]` HDI / catalog views and projection views):

    > Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "CREATE VIEW Statement (Data Definition)"
    > Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "CREATE PROJECTION VIEW Statement (Data Definition)"
    > Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "CREATE TABLE Statement (Data Definition)" (with_association_clause)

    ```ebnf
    view          ::= [ "PROJECTION" ] "VIEW" name [ "COMMENT" string ] [ "(" cols ")" ] [ "(" view_param { "," view_param } ")" ]
                      "AS" query [ "WITH" "ASSOCIATIONS" "(" association { "," association } ")" ] [ "WITH" ... ] ;
    view_param    ::= "IN" name type [ "DEFAULT" expr ] ;
    association   ::= [ ( "MANY" | "ONE" ) "TO" ( "MANY" | "ONE" ) ] "JOIN" name [ [ "AS" ] alias ] "ON" expr
                      [ "WITH" "DEFAULT" "FILTER" expr ]
                    | [ schema "." ] [ table "." ] association_name [ "AS" alias ] ;   (* reuse an association *)
    ```

    The column list and `COMMENT` are skipped. `WITH ANONYMIZATION (...)` right after the query (or after `WITH ASSOCIATIONS (...)`) is parsed with the production of `docs/specs/grammars/sql-sqlscript.md` §4.14. Other view options (`WITH READ ONLY`, `WITH STRUCTURED PRIVILEGE CHECK`, ...) are long tail, and so is `WITH ANONYMIZATION` after one of them. `WITH ASSOCIATIONS (...)` after a table's column list (`COLUMN TABLE t (...) WITH ASSOCIATIONS (...)`) uses the same `association` production. A missing `,` before an association (`JOIN`, `MANY TO`, `ONE TO`) is reported as `HANA-SYN-023` with QuickFix `Insert ','`.
  - **Dynamic SQL** (`EXEC` / `EXECUTE IMMEDIATE`, binding rules under `HANA-SYN-043`):

    > Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Dynamic SQL", "EXECUTE IMMEDIATE", "Limitations in the SQLScript Code Analyzer", "SELECT INTO with DEFAULT Values" (DSQL with INTO and USING)
    > Source: SAP HANA Cloud, SAP HANA SQLScript Reference, "CREATE PROCEDURE" § Syntax
    > Source: SAP HANA Cloud, SAP HANA SQLScript Reference, "SQLScript Statement Statistics Collection"

    ```ebnf
    proc_exec ::= [ "WITH" "SQL" "STATISTICS" "INTO" var "DO" ]
                  ( "EXEC" | "EXECUTE" "IMMEDIATE" ) expr
                  [ "INTO" var [ "[" index "]" ] { "," var [ "[" index "]" ] } [ "DEFAULT" expr { "," expr } ] ]
                  [ "USING" expr { "," expr } ]
                  [ "READS" "SQL" "DATA" ] ;
    ```

    The clauses come in this order, once each. Diagnostics: `EXECUTE` without `IMMEDIATE` (QuickFix `Insert 'IMMEDIATE'`; `IMMEDATE` -> `HANA-SYN-021`), a missing SQL expression (`EXEC;`), `INTO` after `USING` / `READS SQL DATA`, `USING` after `READS SQL DATA`, a duplicate clause, `DEFAULT` without `INTO`, an empty `INTO` / `DEFAULT` / `USING` list, a `DEFAULT` list whose length differs from the `INTO` list (`'DEFAULT' lists 1 value for 2 'INTO' variables.`), and `READS SQL DATA` typos (`READ SQL DATA`, `READS SQL DAT`). A missing word of `READS SQL DATA` is a committed slot (`HANA-SYN-025`, `Incomplete EXEC statement: missing 'SQL' after 'READS'.`, QuickFix `Insert 'SQL'`).
- **AST / Token Trigger (boundary rule):** once a clause has been consumed (select item and its alias, `FROM` item and its alias, `JOIN ... ON` / `WHERE` / `HAVING` / statement condition, `GROUP BY` / `ORDER BY` item, `LIMIT`, `INTO` list, `SET` assignment, initializer, `RETURN` value, assignment, sequence option), the next token must belong to the clause's follow-set (`,`, the following clause keywords, `)` inside subqueries, or the statement end):
  1. A word that is a typo of a follow-set keyword is reported as `HANA-SYN-021` with a QuickFix (`WHEREE` -> `WHERE`, `GROUPP BY` -> `GROUP BY`, `ORDR BY` -> `ORDER BY`, `ANDD` -> `AND`, `DSC` -> `DESC`). For an implicit-alias candidate (`FROM t WHEREE x = 1`, `FROM t GROUPP BY a`) the typo is reported only when the word is not itself followed by a valid boundary, so `SELECT a whre, b FROM t` keeps `whre` as an alias. A word of the `KEYWORDS` / `RESERVED` catalogs is never read as a typo (`WHERE a = 1 of b = 2` is not `OR`).
  2. A plain identifier, quoted identifier, literal, or punctuation token is reported as `HANA-SYN-042`: double aliases (`FROM t a b`), adjacent operands that no other rule names (`ORDER BY x y`), and trailing garbage after an initializer / assignment / `RETURN` value (`DECLARE v INT = 1 junk;`, `v = :v + 1 extra;`). In a select list, an argument or value list, a condition, a `SET` or `:=` assignment and a `RETURN` value, the token is a missing `,` (`HANA-SYN-023`) or a missing operator (`HANA-SYN-024`) instead (*Parser-reported comma, operator and clause mistakes* below).
  3. Any other keyword (`KEYWORDS` / `RESERVED` catalogs in `src/formatter/keywords.ts`) silently ends validation of the statement, because it may start a clause that is not modelled (`TABLESAMPLE`, `FOR SYSTEM_TIME`, `WITH READ ONLY`, `FOR UPDATE`, `WINDOW`, ...).
- **Committed and speculative keyword slots:** where the parser requires a fixed keyword, the slot is one of two kinds.
  - **Committed:** the word just consumed, read in a keyword position, leaves exactly one continuation, or a closed choice of keywords (`RESET` is always followed by `BY`). The next token is then either that keyword or a mistake. A typo of the keyword is `HANA-SYN-021` with `Replace` (`RESET BI` -> `BY`). Anything else, the statement end included, is `HANA-SYN-025` on the committing word (unless the word starts the next statement, `HANA-SYN-025` item 5): `Incomplete <production>: missing 'BY' after 'RESET'.`, with QuickFix `Insert 'BY'` after it (preferred). For a closed choice the message lists the choices (`missing 'FIRST' or 'LAST' after 'NULLS'`), and each choice is offered as `Insert '<keyword>'`, none preferred. The committed slots:

    | Production | Committed slots (word -> required continuation) |
    | :--- | :--- |
    | Sequences (`.hdbsequence`, `CREATE SEQUENCE`) | `START` / `RESTART` -> `WITH`; `INCREMENT` -> `BY`; `NO` -> `MAXVALUE` \| `MINVALUE` \| `CYCLE` \| `CACHE`; `RESET` -> `BY` |
    | Queries | `GROUP` -> `BY` (`GROUP CLUSTER BY`, spatial clustering, is long tail); `ORDER` -> `BY`; `TOTAL` -> `ROWCOUNT`; `NULLS` -> `FIRST` \| `LAST` (query and window `ORDER BY`, hierarchy `SIBLING ORDER BY`); `IS [NOT] DISTINCT` -> `FROM`; `INNER`, `CROSS`, `NATURAL`, `LEFT`, `RIGHT`, `FULL`, `OUTER` -> `JOIN` (or the join cardinality before it); each part of a join cardinality -> the next (`MANY` -> `TO` -> `MANY` \| `ONE` \| `EXACT ONE` -> `JOIN`; `EXACT` -> `ONE`) where the words cannot be a name (`HANA-SYN-025` item 7); `CASE` after a join cardinality -> `JOIN`; `CASE JOIN` -> `WHEN`; a `WHEN` condition of a `CASE JOIN` before `RETURN` -> `THEN`; its `THEN` and `ELSE` -> `RETURN`; `JOIN` -> a table reference; the table reference of a join other than `CROSS` / `NATURAL`, before the end of the join -> `ON` (`HANA-SYN-025` item 7); a common table expression name or column list before `(SELECT` / `(WITH` -> `AS` (`WITH c (SELECT ...)`); the expression of `CAST(` before a built-in type -> `AS` (`CAST(a INT)`, message `Incomplete CAST call: missing 'AS' after 'a'.`) |
    | Statements | `CREATE OR` -> `REPLACE`; `WITH SQL STATISTICS` -> `INTO`; `[RE]SIGNAL ... SET` -> `MESSAGE_TEXT`; `UPSERT` / `REPLACE ... WITH PRIMARY` -> `KEY`; dynamic SQL `READS` -> `SQL` -> `DATA`; `UPDATE <target> [<alias>]` before the end, `WHERE` or a column assignment -> `SET`; `UPDATE ... SET` -> an assignment; `VALUES` -> `(`; an `INSERT` column list -> `VALUES` or a query; `MERGE INTO <target> [<alias>]` -> `USING`; `MERGE INTO ... USING` -> a table reference; its source before a branch or the end -> `ON`; `THEN` of a branch before the end -> an operation; the table after `INSERT INTO`, `UPSERT`, `REPLACE`, `DELETE [FROM]`, `MERGE INTO` (`HANA-SYN-025` item 8) |
    | Anonymization views (§4.14) | `ALTER VIEW <name> WITH (` -> `ANONYMIZATION`; `WITH ANONYMIZATION (` -> `ALGORITHM`; `COLUMN <name>` -> `PARAMETERS`; `REFRESH VIEW <name>` -> `ANONYMIZATION` |
    | Table DDL (§4.12) | `PRIMARY` / `FOREIGN` -> `KEY` (`PRIMARY` of a column constraint too); `NOT` of a column definition -> `NULL` \| `HIDDEN`; `FOREIGN KEY (<columns>)` -> `REFERENCES`; `GENERATED BY` -> `DEFAULT` -> `AS` -> `IDENTITY`; `GENERATED ALWAYS` -> `AS`; `ENABLE` / `DISABLE SCHEMA` -> `FLEXIBILITY`; `FUZZY SEARCH` -> `INDEX` \| `MODE`; `FUZZY SEARCH INDEX`, `SEARCH ONLY`, `FAST PREPROCESS`, `TEXT ANALYSIS` -> `ON` \| `OFF`; `PERSISTENT MEMORY` -> `ON` \| `OFF` \| `DEFAULT`; `PHRASE INDEX` -> `RATIO`; `INITIALLY` -> `IMMEDIATE` \| `DEFERRED`; `ON DELETE` / `ON UPDATE ... SET` -> `NULL` \| `DEFAULT`; `INVERTED` -> `HASH` \| `VALUE` \| `INDIVIDUAL`; `TYPE <name> AS` -> `TABLE`; an index name -> `ON`; `ALTER TABLE <t> ADD` before a column definition -> `(` (`HANA-SYN-025` item 10) |
    | Views and grants (`HANA-SYN-025` item 10) | a view name and its header before `SELECT` -> `AS`; `GRANT ... ON <object>` before a grantee -> `TO`; `REVOKE ... ON <object>` before a grantee -> `FROM`; an object privilege before a (qualified) name and `TO` / `FROM` -> `ON` |
    | User groups (§4.13) | `NO` -> `GRANT` -> `TO` -> `CREATOR`; `SET` / `CLEAR` -> `PARAMETER`; `ENABLE` / `DISABLE` -> `PARAMETER` | `CLIENT` | `USER` | `CONNECT` (`CONNECT` alone before `RESTRICTION`); `ENABLE` / `DISABLE PARAMETER` -> `SET`; `CLIENT` -> `CONNECT`; `USER` -> `ADMIN`; `ADD` / `ALTER` / `DROP` -> `CONNECT`; `CONNECT` -> `RESTRICTION` |
    | `EXPLAIN PLAN` (§4.13) | `EXPLAIN [RECOMPILED]` -> `PLAN`; `SET` -> `STATEMENT_NAME` -> `=`; `PLAN` or the statement name string -> `FOR`; `FOR SQL PLAN` -> `CACHE` -> `ENTRY` |
    | SQLScript declarations (*Declarations and exception handlers* below) | `DECLARE EXIT` / `DECLARE CONTINUE` before `FOR` -> `HANDLER`; `EXIT` / `CONTINUE HANDLER` -> `FOR`; `HANDLER FOR` after `DECLARE` -> `EXIT` \| `CONTINUE` before `HANDLER`; a cursor name, its parameter list or its `HOLD` clause before a query or the end -> `FOR`; `CONDITION FOR` -> `SQL_ERROR_CODE` -> an error code; `FETCH <c>` -> `INTO` (`HANA-SYN-025` item 9) |

    A sequence option value is committed in the same way: `START WITH`, `RESTART WITH`, `INCREMENT BY`, `MAXVALUE`, `MINVALUE` and `CACHE` followed by the end, `,` or another option keyword report `HANA-SYN-025` (`Incomplete sequence: missing a start value after 'WITH'.`, no QuickFix), and so does `RESET BY` without a subquery.

    A name or value commits like a word when the grammar allows exactly one continuation after it and the parser reads it whole: the `REFRESH VIEW` name (qualified names included; `Incomplete REFRESH VIEW statement: missing 'ANONYMIZATION' after 'v'.`), an anonymization column name, and the `EXPLAIN PLAN SET STATEMENT_NAME` string. The word after the gap may narrow a choice to one keyword: `ENABLE RESTRICTION` lacks only `CONNECT`, and `ALTER VIEW <name> WITH (` lacks only `ANONYMIZATION`, because none of the other clauses after `WITH` (`[NO] READ ONLY`, `[NO] DDL ONLY`, `[NO] STRUCTURED FILTER CHECK`, `[NO] STRUCTURED COLUMN MASK CHECK`) starts with `(`. Where a slot has an optional word before its keyword (`EXPLAIN [RECOMPILED] PLAN`, `PLAN [SET ...] FOR`), a typo of the optional word is `HANA-SYN-021` for that word (`EXPLAIN RECOMPLED PLAN` -> `RECOMPILED`), not a missing keyword. A `(` takes the inserted keyword without a space, and a token glued to the committing word gets one: `('K-ANONYMITY'` -> `(ALGORITHM 'K-ANONYMITY'`. An anonymization clause that is empty or starts with `COLUMN` or `PARAMETERS` misses the whole `ALGORITHM <name>` part: `Incomplete anonymization clause: missing 'ALGORITHM <name>' after '('.`, no QuickFix, and so does `COLUMN <name>` before `)`, `COLUMN` or the end (`missing 'PARAMETERS <json>'`).
  - **Speculative:** the slot follows an expression, a name, a closed list or a `)`, or a word that may also be a name or start another form. The parser may have stopped short of the real continuation (syntax it does not model), so a missing keyword silently ends validation. These slots: `THEN` after a `CASE ... WHEN` expression when a `THEN` follows later in the branch (an operator is missing then; with no `THEN` before the branch's next `WHEN`, `ELSE` or `END`, a `)` that closes an enclosing group or the statement end, the slot is committed: *Parser-reported comma, operator and clause mistakes*) and `END` after its last branch; `AND` after `BETWEEN <expr>`; `OF` after `MEMBER` (`MEMBER` may be an alias); `)` after a subquery, an argument or a parameter list; `AS` after a common table expression name and its column list unless a `(SELECT` follows (committed above); `ON` after a join's table reference that other words follow (`FOR SYSTEM_TIME`, `TABLESAMPLE`, a nested join); `AS` after the expression of `CAST(` unless a built-in type follows; `DO` after `WITH SQL STATISTICS INTO <v>`; `PRIMARY` after the `WITH` that follows `VALUES (...)` (it may be `WITH HINT`); `SET` after an `UPDATE` target that another word follows (`FROM`, `PARTITION`, `FOR PORTION OF`; before the end, `WHERE` or a column assignment it is committed, `HANA-SYN-025` item 8) and `=` after a `SET` column; `FOR` after a cursor name or its `HOLD` clause that another word follows (before a query or the end it is committed, `HANA-SYN-025` item 9); `TO` after a cardinality word that may be a name (`HANA-SYN-025` item 7); `THEN` after a `WHEN` condition of a `CASE JOIN` unless `RETURN` follows (committed above), and `FROM` after the columns of its branch; `TO` after an association's `MANY` / `ONE`; `ON` after a statistics name (the name is optional); `AS` after a `TYPE` name; `START` / `END` after `GENERATED ALWAYS AS ROW` (`ROW` may be a column); `MINUTES` / `DOCUMENTS` after a fulltext queue value; `WITH` after `CLIENTSIDE ENCRYPTION [ON]`; `=` after a user group parameter key; `ANONYMIZATION` after `ALTER VIEW <name> WITH` when no `(` follows (`WITH` also starts the view access modes and the structured filter checks); `EXCLUDED` after a hierarchy `VALID AT` time; and the parser's own dispatch checks (`SELECT` at a query term, `SEQUENCE` at a sequence).
- **Sequences:** `[CREATE] SEQUENCE <name> [<option> {[,] <option>}] [RESET BY <subquery>]` with `<option> ::= START WITH <n> | RESTART WITH <n> | INCREMENT BY <n> | MAXVALUE <n> | NO MAXVALUE | MINVALUE <n> | NO MINVALUE | CYCLE | NO CYCLE | CACHE <n> | NO CACHE` (SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "CREATE SEQUENCE Statement (Data Definition)" § Syntax; `RESTART WITH`: "ALTER SEQUENCE Statement (Data Definition)" § Syntax). The options may be separated by `,` or by white space; a `,` at the end of the statement is a trailing comma (`HANA-SYN-024`, `Remove trailing ','`). The `RESET BY` subquery is parsed as a query and ends the statement.
- **Declarations and exception handlers** (SAP HANA SQLScript Reference for SAP HANA Platform, "CREATE PROCEDURE" § Syntax, `<proc_variable>`, `<proc_table_variable>`, `<proc_handler>`, `<proc_condition_value>`; "Auto Type Derivation"; "Row-Type Variable"; "Table Variable Type Definition"; SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE PROCEDURE Statement (Procedural)" § Syntax, `SQLWARNING`):
  - **Variable type** (consuming parser, `DECLARE <names> [CONSTANT] <type> [NOT NULL] [<default>]`): the type position holds a built-in type (catalog role `type`, with its `( ... )` arguments and an optional `ARRAY`), `AUTO`, `TABLE ( ... )` / `TABLE LIKE ...`, `ROW ( ... )` / `ROW LIKE ...`, `LIKE ...`, or a user-defined type name (a word that is not reserved, or a delimited identifier, qualified or not). The `TABLE`, `ROW` and `LIKE` forms are skipped to the initializer; only the column types of `TABLE ( ... )` / `ROW ( ... )` are checked for typos (`HANA-SYN-021` item 8). A misspelled built-in type (`DECLARE x INTEGR;`, `DECLARE y NVARCHR(10);`) is `HANA-SYN-021` item 8, not a user-defined type. A type position that is empty or holds a reserved word, `DEFAULT`, `NOT`, a literal or punctuation is a missing type: `HANA-SYN-025` on the last name (or `CONSTANT`), `Incomplete variable declaration: missing data type after 'x'.`, no QuickFix (`DECLARE x;`, `DECLARE x = 1;`, `DECLARE EXIT;`). After a built-in or user-defined type, a plain identifier, literal or punctuation is `HANA-SYN-042` (`DECLARE x FOO BAR;` -> `Unexpected 'BAR' after the data type of 'x'; expected 'NOT NULL', 'DEFAULT', '=' or ';'.`). A keyword there ends validation (`SEARCH KEY (...)` of a sorted table variable), and so does a pragma (`@AnalyzerSuppress(...)` on the next line, where the `;` before the next statement is missing and the token heuristic reports it). A user-defined type name directly followed by `,` or by a built-in type other than `ARRAY` is a name whose `,` is missing: `HANA-SYN-023` on that name, `Expected ',' before 'j' in DECLARE name list.`, `Insert ','` (`DECLARE i j INTEGER;`, `DECLARE a b, c INT;`).
  - **Broken handler header read as a variable** (consuming parser): `DECLARE HANDLER FOR ...` misses the handler kind, `HANA-SYN-025` on `HANDLER`: `Incomplete exception handler: missing 'EXIT' or 'CONTINUE' before 'HANDLER'.`, with `Insert 'EXIT'` (preferred: an exit handler leaves the block, so no statement runs after the failure) and `Insert 'CONTINUE'`. `DECLARE EXIT | CONTINUE FOR ...` misses `HANDLER` (committed slot, `Insert 'HANDLER'`). A typo of `EXIT` / `CONTINUE` before `HANDLER`, or of `HANDLER` between `EXIT` / `CONTINUE` and `FOR`, is `HANA-SYN-021` with `Replace` (`DECLARE EXIT HANDLR FOR ...`).
  - **Handler header** (statement walker, `sql-statements.ts`): `DECLARE { EXIT | CONTINUE } HANDLER FOR <condition> {, <condition>} <statement>`, where a condition is `SQLEXCEPTION`, `SQLWARNING`, `SQL_ERROR_CODE <n>` or a condition name (a word that is not reserved, or a delimited identifier). Whether a condition name is declared is a separate semantic check. The walker reports:
    - `HANDLER` not followed by `FOR`: committed slot, `HANA-SYN-025` on `HANDLER`, `Incomplete exception handler: missing 'FOR' after 'HANDLER'.`, `Insert 'FOR'` (a typo of `FOR` is `HANA-SYN-021`). The conditions are then read as if `FOR` were there.
    - No condition: the statement end, or a word that starts a statement (catalog roles `sql-statement-starter`, `sqlscript-statement-starter`), right after `FOR` or `,` (`FOR RESIGNAL;`, `FOR BEGIN ... END;`, `FOR;`). A starter that is not reserved can also name a condition, so it counts as the action only when neither `,` nor another statement starter follows it (`FOR RESIGNAL;` and `FOR UPDATE t SET ...` have no condition, `FOR close RESIGNAL;` has one). `HANA-SYN-025` on `FOR` / `,`: `Incomplete exception handler: missing condition after 'FOR'.`
    - `SQL_ERROR_CODE` without a number: `HANA-SYN-025`, `Incomplete exception handler: missing error code after 'SQL_ERROR_CODE'.`
    - Any other reserved word, a literal or punctuation in a condition position: `HANA-SYN-042`, `Unexpected 'FROM' in exception handler condition; expected 'SQLEXCEPTION', 'SQLWARNING', 'SQL_ERROR_CODE <n>' or a condition name.`
    - A condition list followed by the statement end: `HANA-SYN-025` on the last condition token, `Incomplete exception handler: missing handler statement after 'SQLEXCEPTION'.`

    None of these has a QuickFix except the committed slots. After a handler header error the walker skips the rest of the statement, so the `;` or the word read as the action is not reported again (`HANA-SYN-041`).
- **Signals** (consuming parser; SAP HANA SQLScript Reference for SAP HANA Platform, "SIGNAL and RESIGNAL"; SAP HANA Cloud, SAP HANA SQLScript Reference, "SIGNAL and RESIGNAL"; SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE PROCEDURE Statement (Procedural)" § Syntax, `<signal_value>`, `<set_signal_info>`): `SIGNAL <signal_value> [SET MESSAGE_TEXT = <message>]` and `RESIGNAL [<signal_value>] [SET MESSAGE_TEXT = <message>]`, where `<signal_value>` is a condition name declared with `DECLARE <name> CONDITION` or `SQL_ERROR_CODE <unsigned integer>`. SAP HANA supplies no default value for `SIGNAL`; only `RESIGNAL` may stand alone, and only inside a handler (`HANA-SYN-029`). A `SIGNAL` or `RESIGNAL` followed on a new line by a statement starter misses its `;` first (`HANA-SYN-025` item 2a), and that is the only diagnostic. An incomplete one before the `END` of its block gets only its own diagnostic (*De-duplication* below).
  - `SIGNAL` followed by the statement end or a reserved word (`SIGNAL;`, `SIGNAL SET MESSAGE_TEXT = 'x';`): `HANA-SYN-025` on `SIGNAL`, `Incomplete SIGNAL statement: missing a condition name or 'SQL_ERROR_CODE <n>' after 'SIGNAL'.`, no QuickFix (the condition or code is unknown). `RESIGNAL;` and `RESIGNAL SET MESSAGE_TEXT = :m;` are valid.
  - `SQL_ERROR_CODE` followed by the statement end or a reserved word (`SIGNAL SQL_ERROR_CODE;`, `SIGNAL SQL_ERROR_CODE SET ...`): `HANA-SYN-025` on `SQL_ERROR_CODE`, `Incomplete SIGNAL statement: missing error code after 'SQL_ERROR_CODE'.` (`RESIGNAL` alike), no QuickFix. Any other token that is not a number (`SQL_ERROR_CODE :code`, `SQL_ERROR_CODE 'E1'`, `SQL_ERROR_CODE -1`): `HANA-SYN-042` on that token, `Unexpected ':code' after 'SQL_ERROR_CODE'; expected an integer error code.`. The range of a number is `HANA-SYN-029` (`SIGNAL` only).
  - `SET` not followed by `MESSAGE_TEXT`: committed slot (`SET = 'x'`, `SET;`), `HANA-SYN-025` on `SET`, `Incomplete SIGNAL statement: missing 'MESSAGE_TEXT' after 'SET'.`, QuickFix `Insert 'MESSAGE_TEXT'` (preferred); a typo of `MESSAGE_TEXT` is `HANA-SYN-021` with `Replace`.
  - A value right after `MESSAGE_TEXT`: `HANA-SYN-042`, `Expected '=' in 'SIGNAL ... SET MESSAGE_TEXT = <message>'.`, QuickFix `Insert '='`.
  - `MESSAGE_TEXT =` without the `SET` before it, after the signal value or right after `RESIGNAL` (`SIGNAL SQL_ERROR_CODE 10001 MESSAGE_TEXT = 'x';`, `RESIGNAL MESSAGE_TEXT = 'x';`): `HANA-SYN-025` on `MESSAGE_TEXT`, `Incomplete SIGNAL statement: missing 'SET' before 'MESSAGE_TEXT'.` (`RESIGNAL` alike), no QuickFix. `MESSAGE_TEXT` is then no condition name.
- **SQL embedded functions** (`sql-sqlscript.md` §4.1b): `SQL FUNCTION [(<params>)] RETURNS <type> BEGIN ... END` is a table reference. An alias, a join and the clauses after its `END` belong to the query around the block and are checked as after a table name: `... END ORDER BY ;` and `... END GROUP BY ;` are `HANA-SYN-025`. The statements of the block are checked on their own. The parser takes the `END` from the statement walker (`HANA-SYN-041`). A block that the walker does not reach or that has no `END` leaves the query unchecked.
- **Long-Tail Safety:** statements without a dedicated consumer (`ALTER SYSTEM`, `CREATE` of other object kinds, engine-specific DDL, ...), constructs that are not understood (JSON object literals `{...}`, `GROUPING SETS <options> (...)`, parenthesized join trees) and the speculative keyword slots above are protected only by `HANA-SYN-005`, `HANA-SYN-006`, `HANA-SYN-040`, and `HANA-SYN-041`. A section containing `##IF` / `##ifdef` ... `##endif` conditional compilation is skipped by `HANA-SYN-041` and `HANA-SYN-042`.
- **De-duplication:** one diagnostic per statement; nothing is reported for a statement that already carries a diagnostic of another rule (`HANA-SYN-005`, `HANA-SYN-021` header and clause typos, `HANA-SYN-027`, ...), and sections with `HANA-SYN-003` / `HANA-SYN-020` errors are skipped (a section whose only lexical error is one missing `)` is checked with the `)` restored, `HANA-SYN-003` *Missing `)`*). The token heuristics of `HANA-SYN-023` / `024` / `025` do not count: inside a statement the parser checks, it reports instead of them (*Parser-backed statement families*), and a statement the parser reports keeps that one diagnostic: the heuristic's missing `;` on the `END`, `ELSE`, `ELSEIF` or `WHEN` that ends it (`HANA-SYN-025` item 2b) is dropped (`SIGNAL` + newline + `END;`, `DECLARE x` + newline + `END;`). A complete statement before that word still gets the missing `;`. Exception: recovered issues (a hierarchy call's clause list, the clause list of a regular expression function, a column on its own line under `HANA-SYN-023`) are reported even when the statement has other diagnostics, except at a token that already carries one (`ORDR BY` inside a `SOURCE` subquery is reported once).
- **Case Sensitivity:** SQL keywords are case-insensitive, so mixed-case spellings such as `FROm` are a valid `FROM` and are never reported.
- **Diagnostic Examples:**
  - `Unexpected 'eeeeee' after FROM item; expected ',', 'JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'CROSS', 'ON', 'USING', 'WHERE', ....`
  - `Unexpected 'y' after ORDER BY item; expected ',', 'ASC', 'DESC', 'NULLS', 'LIMIT', 'OFFSET', 'FOR', 'WITH', 'INTO', ';'.`
  - `Unknown keyword 'WHEREE' after table reference 't'. Did you mean 'WHERE'?` (`HANA-SYN-021`)
  - `Unexpected 'junk' after variable initializer; expected ';'.`
  - `Unknown keyword 'SORCE' in HIERARCHY call. Did you mean 'SOURCE'?` (`HANA-SYN-021`)
  - `Unexpected 'FIRST' after 'DEPTH' in HIERARCHY call; expected an integer.`
  - `Unexpected 'BI' after 'LOAD' in HIERARCHY call; expected 'BULK', 'INCREMENTAL' or a string.`
- **QuickFix (`HANA-SYN-021` only):**
  - **Before:**

    ```sql
    SELECT a, COUNT(*) FROM t GROUPP BY a;
    ```

  - **After:**

    ```sql
    SELECT a, COUNT(*) FROM t GROUP BY a;
    ```


#### Parser-reported comma, operator and clause mistakes

Inside a statement it parses, the consuming parser reports the mistakes of `HANA-SYN-023` / `024` / `025` itself, with the messages and QuickFixes of those rules:

| Slot | Input | Rule | Span | Message, QuickFix |
| :--- | :--- | :--- | :--- | :--- |
| Operand after an operator that ends the expression (statement end, `)`, `,`, `;`, a clause word of `select-stop-clause` / `expr-clause-terminator` / `operand-end`) | `SELECT a + FROM t` | `HANA-SYN-024` | `+` | `Dangling operator '+' before 'FROM'.` |
| Binary operator in an operand slot after an operator | `WHERE a = = 1`, `a * / b` | `HANA-SYN-024` | the second operator | `Unexpected operator '=' after '='.`, `Remove duplicate '='`; two different operators: `Remove '*'`, `Remove '/'` (neither preferred) |
| Binary operator at the start of an expression | `WHERE = 1` | `HANA-SYN-024` | `=` | `Unexpected leading operator '='.` |
| Operator after a `*` select item | `SELECT * * FROM t` | `HANA-SYN-024` | the operator | `Dangling operator '*' before 'FROM'.` |
| Unqualified quoted column, spaced `( ... )` without a top-level `,` | `WHERE "PRICE" (1.0 + :tax) > 1` | `HANA-SYN-024` | `(` | `Missing operator between "PRICE" and '('.` |
| Operand after a complete condition (`WHERE`, `JOIN ... ON`, `HAVING`, `IF` / `ELSEIF` / `WHILE`, `UPDATE` / `DELETE ... WHERE`, structured filter `WHERE`, association `ON`) | `WHERE a = 1 b = 2`, `WHERE a b` | `HANA-SYN-024` | `b` | `Missing logical or comparison operator before 'b'.` after a comparison or predicate, else `Missing operator between 'a' and 'b'.` |
| Word between two operands of a condition, close to `AND` / `OR` | `WHERE a = 1 ANDD b = 2` | `HANA-SYN-021` | `ANDD` | `Unknown keyword 'ANDD' in condition. Did you mean 'AND'?`, `Replace` |
| Operand after a complete `SET` / `:=` right-hand side, `RETURN` value, `SET MESSAGE_TEXT`, bound of a `FOR` range, `CASE` part or parenthesized expression; `ANY` / `SOME` / `ALL (` after an operand | `x := :a :b;`, `a ANY (SELECT ...)` | `HANA-SYN-024` | the operand | `Missing operator between ':a' and ':b'.` |
| Operand or `(` after a select item and its alias; an alias candidate followed by an operator, `.`, `(`, `[` or `AS` | `SELECT a b c`, `SELECT "NAME" "PRICE" * 1.1`, `SELECT a AS x *` | `HANA-SYN-023` | the next item | `Expected ',' before 'c' in SELECT list.`, `Insert ','` (`Expected ',' before '"PRICE"'.` before `AS`) |
| Operand after an argument (`fn(a b)`), a value of `IN ( ... )` / `VALUES ( ... )`, or a column of `INSERT ... ( ... )` | `VALUES (1 2)`, `INSERT INTO t (a b)` | `HANA-SYN-023` | `2`, `b` | `Expected ',' before '2'.`, `Insert ','` |
| `,` before `)`, the statement end, or the next clause of a select list, `GROUP BY`, `ORDER BY` or `SET` list | `SELECT a, FROM t`, `fn(a,)` | `HANA-SYN-024` | `,` | `Unexpected trailing ',' before 'FROM'.`, `Remove trailing ','` |
| `SELECT [TOP n] [DISTINCT \| ALL]` before `FROM`, `INTO`, `END`, `)` or the end; `FROM` before `incomplete-from-follow`; `WHERE` / `HAVING` before `incomplete-where-follow` / `incomplete-having-follow` | `SELECT FROM t`, `WHERE;` | `HANA-SYN-025` | the clause keyword | `Incomplete 'WHERE' clause: missing condition predicate before ';'.` |
| A statement starter on a new line inside a block, after a token that does not continue the statement (item 2a of `HANA-SYN-025`) | `x := 1` + newline + `y := 2;`, `DECLARE v INT` + newline + `v = 1;`, `DECLARE v INT` + newline + `DROP TABLE t;`, `CREATE TABLE t (a INT)` + newline + `SELECT ...`, `... ORDER BY x DESC` + newline + `SELECT ...` | `HANA-SYN-025` | `y`, `v`, `DROP`, `SELECT` | `Missing ';' at end of preceding statement before 'y'.`, `Insert ';'` |
| A statement followed by the `END` / `ELSE` / `ELSEIF` / `WHEN` that ends its statement list (item 2b of `HANA-SYN-025`, statement walker) | `THEN x = 1 END IF;` | `HANA-SYN-025` | `END` | `Missing ';' at end of preceding statement before 'END'.`, `Insert ';'` |
| A compound statement of a block, or a library member, whose `END [<suffix>]` is not followed by `;` (item 2c of `HANA-SYN-025`, statement walker) | `END FOR` + newline + `x = 1;` | `HANA-SYN-025` | `x` | `Missing ';' at end of preceding statement before 'x'.`, `Insert ';'` |
| A top-level statement after a routine's `END` or, on a later line, after another complete top-level statement (item 6 of `HANA-SYN-025`, statement walker) | `END` + newline + `CREATE TABLE z (a INT);`, `SELECT a FROM t` + newline + `SELECT b FROM u;` | `HANA-SYN-025` | `CREATE`, `SELECT` | `Missing ';' at end of preceding statement before 'CREATE'.`, `Insert ';'` |
| `c:ISCLOSED` on a declared cursor | `IF c:ISCLOSED THEN` | `HANA-SYN-024` | `:ISCLOSED` | `Cursor attribute 'ISCLOSED' of cursor 'c' is written with '::' ('c::ISCLOSED').`, `Replace ':' with '::'` |
| A value after `IN` (`HANA-SYN-024` item 7) | `WHERE a IN 1, 2;` | `HANA-SYN-024` | `1` | `Expected '(' before '1': the values after 'IN' are enclosed in parentheses.`, `Enclose the IN list in parentheses` |
| A repeated or conflicting modifier (`HANA-SYN-024` item 8) | `SELECT DISTINCT DISTINCT a`, `ORDER BY a ASC DESC` | `HANA-SYN-024` | the second word | `Unexpected 'DESC' after 'ASC'.`, `Remove duplicate 'DISTINCT'` / `Remove 'DESC'` |
| An `UPDATE` without an assignment or `SET`, a `VALUES` list without `(` or a value group without `VALUES`, a DML statement without its table, a `MERGE INTO` without `USING`, its source or its `ON` (`HANA-SYN-025` item 8) | `UPDATE t SET;`, `UPDATE t a = 1;`, `INSERT INTO t VALUES 1, 2;`, `INSERT INTO t (a) (1);`, `DELETE FROM WHERE a = 1;`, `MERGE INTO t ON ...`, `MERGE INTO t USING s WHEN ...` | `HANA-SYN-025` | `SET`, `t`, `VALUES`, `)`, `FROM`, `ON`, `s` | `Incomplete UPDATE statement: missing an assignment after 'SET'.`; `Insert 'SET'`, `Enclose the VALUES list in parentheses`, `Insert 'VALUES'`, `Insert 'ON'` where item 8 lists them |
| A cursor declaration without `FOR`, a `FETCH` without `INTO`, a condition declaration without its error code, a `DEFAULT` without a value (`HANA-SYN-025` item 9) | `DECLARE CURSOR c SELECT a FROM t;`, `FETCH c v;`, `DECLARE e CONDITION FOR SQL_ERROR_CODE;`, `DECLARE v INT DEFAULT;` | `HANA-SYN-025` | `c`, `c`, `SQL_ERROR_CODE`, `DEFAULT` | `Incomplete cursor declaration: missing 'FOR' after 'c'.`; `Insert 'FOR'`, `Insert 'INTO'` where item 9 lists them |
| A DDL statement without its name, a required keyword, its element or column list, a data type size, a column default or a view query (`HANA-SYN-025` item 10) | `DROP TABLE;`, `CREATE TABLE t ();`, `(a INT PRIMARY)`, `CREATE VIEW v SELECT ...`, `CREATE INDEX i t (a);`, `GRANT SELECT ON t r;`, `ALTER TABLE t ADD c INT;` | `HANA-SYN-025` | `TABLE`, `(`, `PRIMARY`, `v`, `i`, `t`, `ADD` | `Incomplete DROP statement: missing object name after 'TABLE'.`; `Insert 'KEY'`, `Insert 'AS'`, `Insert 'ON'`, `Insert 'TO'`, `Enclose the column definitions in parentheses` where item 10 lists them |
| A misspelled column data type (`HANA-SYN-021` item 8) | `(a INTEGR)` | `HANA-SYN-021` | `INTEGR` | `Unknown data type 'INTEGR' in column definition. Did you mean 'INTEGER'?`, `Replace` |
| A misspelled data type of a declaration or `CAST` (`HANA-SYN-021` item 8) | `DECLARE y NVARCHR(10);`, `CAST(a AS INTEGR)` | `HANA-SYN-021` | `NVARCHR`, `INTEGR` | `Unknown data type 'NVARCHR'. Did you mean 'NVARCHAR'?`, `Replace` |
| A `CASE` expression branch without `THEN`: no `THEN` before the branch's next `WHEN`, `ELSE` or `END`, a `)` that closes an enclosing group or the statement end; a simple `CASE` operand followed by `THEN`, or by an operand and, later in the branch, a `THEN` (`CASE grade 'A' THEN 1`: `missing 'WHEN' after 'grade'`); a branch result followed by an operand and, later in the branch, a `THEN` (`HANA-SYN-025`) | `CASE WHEN a > 1 'x' END`, `CASE a > 1 THEN 'x' END`, `THEN 'x' a = 2 THEN 'y'` | `HANA-SYN-025` | the last token of the condition, `CASE`, the last token of the result | `Incomplete CASE expression: missing 'THEN' after '1'.`, `Insert 'THEN'`; `... missing 'WHEN' after 'CASE'.`, `Insert 'WHEN'` |
| `CASE` after a complete select item or argument (`CASE` is reserved and only starts an operand; in a condition or other expression: a missing operator) | `SELECT a CASE WHEN ...`, `COALESCE(a CASE WHEN ...)` | `HANA-SYN-023` | `CASE` | `Expected ',' before 'CASE' in SELECT list.`, `Insert ','` |
| Two numbers without `,` in the arguments of a built-in column type of table DDL | `(a DECIMAL(15 2))` | `HANA-SYN-023` | `2` | `Expected ',' before '2'.`, `Insert ','` |
| A column and its `=` (`<column> =`, `<alias>.<column> =`) after a complete value of an `UPDATE ... SET` list | `SET a = 1 b = 2` | `HANA-SYN-023` | `b` | `Expected ',' before 'b' in SET list.`, `Insert ','` |
| Two object privileges without `,` in a `GRANT` / `REVOKE` privilege list (`HANA-SYN-023` item 10) | `GRANT INSERT SELECT ON t TO r` | `HANA-SYN-023` | `SELECT` | `Expected ',' before privilege 'SELECT'.`, `Insert ','` |
| An object privilege without `ON`, a `GRANT` / `REVOKE` without its grantee, an `EXPORT INTO ... FROM` without its source (`HANA-SYN-025` item 10) | `GRANT SELECT t TO r`, `REVOKE INSERT ON t FROM;`, `EXPORT INTO '/x' FROM;` | `HANA-SYN-025` | `t`, `FROM`, `FROM` | `Incomplete GRANT statement: missing 'ON' before 't'.`, `Insert 'ON'`; the others without QuickFix |
| A misspelled clause word in a regular expression function (`HANA-SYN-023`, *Clause-Syntax Function Exclusions*): a word that is no keyword, close to a clause word that may follow at that point | `SUBSTRING_REGEXPR('a' IN s OCCURENCE 2)` | `HANA-SYN-021` | `OCCURENCE` | `Unknown keyword 'OCCURENCE' in SUBSTRING_REGEXPR call. Did you mean 'OCCURRENCE'?`, `Replace` |
| An operand or `,` after the pattern or a complete clause of a regular expression function (a `,` before `)` is a trailing comma, `HANA-SYN-024` with `Remove trailing ','`); a clause word out of order, repeated or of another function | `REPLACE_REGEXPR('a' IN s WITH 'b' 'c')`, `SUBSTR_REGEXPR('a', s)`, `SUBSTR_REGEXPR('a' IN s GROUP 1 OCCURRENCE 2)`, `REPLACE_REGEXPR('a' IN s GROUP 1)` | `HANA-SYN-042` | `'c'`, `,`, `OCCURRENCE`, `GROUP` | `Unexpected ''c'' in REPLACE_REGEXPR call; expected 'FROM', 'OCCURRENCE' or ')'.`: the clauses that may still follow, up to the required `IN`, and `)` once `IN` is read |
| A prefix word of another regular expression function before the pattern; a keyword value the clause does not take | `SUBSTR_REGEXPR(START 'a' IN s)`, `SUBSTR_REGEXPR('a' IN s OCCURRENCE ALL)` | `HANA-SYN-042` | `START`, `ALL` | `Unexpected 'START' in SUBSTR_REGEXPR call; expected the pattern.`, `Unexpected 'ALL' after 'OCCURRENCE' in SUBSTR_REGEXPR call; expected a value.` |
| A regular expression function without its pattern or without `IN`; a clause word followed by `)` or a reserved clause word | `SUBSTR_REGEXPR()`, `LOCATE_REGEXPR(START IN s)`, `SUBSTR_REGEXPR('a' FLAG 'i')`, `OCCURRENCES_REGEXPR('a' IN s FROM)` | `HANA-SYN-025` | `(`, `START`, the call name to `)`, `FROM` | `Incomplete SUBSTR_REGEXPR call: missing the pattern after '('.`, `Incomplete SUBSTR_REGEXPR call: missing 'IN' before ')'.`, `Incomplete OCCURRENCES_REGEXPR call: missing value after 'FROM'.`, no QuickFix |
| A join cardinality without one of its parts, a `JOIN` or a `,` of a `FROM` clause without a table (`HANA-SYN-025` item 7) | `a LEFT OUTER MANY TO ONE c ON ...`, `a MANY TO`, `a JOIN WHERE`, `FROM a, WHERE` | `HANA-SYN-025` | `ONE`, `TO`, `JOIN`, `,` | `Incomplete join: missing 'JOIN' after 'ONE'.`, `Insert 'JOIN'`; `Incomplete join: missing table reference after 'JOIN'.` without QuickFix; `Incomplete 'FROM' clause: missing table reference after ','.`, `Remove trailing ','` |
| A join without `ON`, a missing operand, list or query (`HANA-SYN-025` item 7) | `JOIN u WHERE`, `ON WHERE`, `LIMIT;`, `UNION;`, `SELECT ()` | `HANA-SYN-025` | `u`, `ON`, `LIMIT`, `UNION`, `()` | `Incomplete join: missing 'ON' after 'u'.`, `Insert 'ON'`; the others without QuickFix |

The argument checks skip special-syntax and clause-syntax calls (catalog roles `special-call`, `clause-syntax-call`: `CAST(x AS INT)`, `TRIM(BOTH ' ' FROM s)`, `SCORE('x' IN c EXACT)`, also the `IN ( ... )` list directly inside `SCORE` / `GROUP_SCORE`), and they stop at the trailing clauses of `JSON_VALUE` / `JSON_QUERY` / `LOCALTOUTC` / `UTCTOLOCAL` (`HANA-SYN-023`, *Clause-Syntax Function Exclusions*). The clause list of a regular expression function (catalog role `regexpr-clause-call`) is parsed instead (rows above), wherever the call stands in the statement; any other keyword after a complete part ends its validation silently. `(+)` is not a dangling `+`. After `CALL <proc>(...)`, a statement starter on a new line is a missing `;`; any other token ends validation (`WITH OVERVIEW`, `IN DEBUG MODE`, `ASYNC`).

#### Parser-backed statement families

The comma and operator heuristics (`HANA-SYN-023` / `024` / `025`: `checkSqlMissingCommas()` and `checkSqlExpressionsAndClauses()` in `syntax.ts`) infer structure from neighbouring tokens. They still run on every SQL section, but their diagnostics are dropped inside the tokens the consuming parser checked: a statement (or a condition or range bound) it consumed, or its tokens up to the issue it reported (`StatementOutcome`, `sql-clauses.ts`). When that issue is a misspelled keyword directly followed by `(` (`HANA-SYN-021`: `WITH ANONYMISATION (ALGORITHM 'K-ANONYMITY')`, `CONNECT RESTRICTON (r1 IP ('1.2.3.4'))`), the range runs to the closing `)`: the group belongs to the clause the word misspells, so the comma read inside it (`Expected ',' before ''K-ANONYMITY''`, as if the word were a function) is a cascade. A call or a common table expression whose name is close to a clause word keeps its checks (`SELECT restrictions(a b)`, `WITH anonymisation (a b) AS (...)`): the parser reports no typo there. They stay where the parser does not decide:

- a section where the parser does not run (`HANA-SYN-003` / `HANA-SYN-020` errors, `##IF` conditional compilation);
- a statement the parser bails on (syntax it does not model), or one that already carries a diagnostic of another rule;
- a group or tail the parser skips without checking (special-syntax call arguments, `WITHIN GROUP ( ... )`, CTE column lists, the type of a `DECLARE`, index and table options, ...);
- the first token of a statement, since a missing `;` reported there belongs to the statement before it (`END IF` + newline + `CALL p;`). The action statement of a `DECLARE EXIT | CONTINUE HANDLER FOR <condition>` header is the exception: no `;` separates it from the header.

A heuristic diagnostic at the token the parser reported is the same mistake: the parser diagnostic takes its place. Each statement family moved to the parser in its own change:

| Family | Heuristic removed | Spec |
| :--- | :--- | :--- |
| Queries (`SELECT`, `WITH`, set operations, subqueries) | `HANA-SYN-023` select-list checks (adjacent items, alias followed by an operator), `HANA-SYN-024` operator and trailing-comma checks, `HANA-SYN-025` empty `SELECT` / `FROM` / `WHERE` / `HAVING`, inside every query the parser consumes | this rule, *Parser-reported comma, operator and clause mistakes* |
| DML: `INSERT` / `UPSERT` / `REPLACE`, `UPDATE`, `DELETE`, `MERGE INTO` | `HANA-SYN-023` checks of column and `VALUES` lists, `HANA-SYN-024` checks of `SET` assignments, `HANA-SYN-025` empty `WHERE` | same; incomplete statements: `HANA-SYN-025` item 8 |
| `DECLARE`, assignments, `RETURN`, `CALL`, `SIGNAL` / `RESIGNAL` | `HANA-SYN-024` checks of `:=` right-hand sides, `RETURN` values and `SET MESSAGE_TEXT`; the `HANA-SYN-025` missing-`;` check before the next statement of a block (it read `DECLARE EXIT HANDLER FOR SQLEXCEPTION` + newline + `RESIGNAL;` as two statements) | same |
| Conditions: `IF` / `ELSEIF` / `WHILE`, `WHERE`, `JOIN ... ON`, `HAVING` | `HANA-SYN-024` missing / dangling / consecutive operator checks and the `AND` / `OR` typo of `HANA-SYN-021` | same |
| Bounds of a `FOR` range | the `HANA-SYN-023` argument checks inside a bound; the token heuristic has no operator checks there | same; header errors: `HANA-SYN-025` item 9 |
| `VIEW`, `TABLE`, `SEQUENCE` | the query, condition and expression checks above inside the statement | same |
| Hierarchy functions (`HIERARCHY*( ... )`) | `HANA-SYN-024` condition checks at the top level of the call | §4.5 |
| Dynamic SQL (`EXEC` / `EXECUTE IMMEDIATE`) clauses, bindings and static literals | none (no heuristic covered it) | this rule, *Dynamic SQL*; `HANA-SYN-043` |
| View headers and `WITH ASSOCIATIONS` (views, projection views, tables) | `HANA-SYN-023` / `024` checks inside `ASSOCIATIONS ( ... )` (now a `special-call` frame) | this rule, *Views* |
| `STRUCTURED FILTER`, `REMOTE TABLE REPLICA` | `SELECT`-list tracking of the `FOR SELECT` header (`HANA-SYN-023` / `025`) | `sql-sqlscript.md` §4.11 |
| Table DDL: column definitions, table constraints, index / statistics / partition / window / graph workspace column lists | `HANA-SYN-023` declaration-list checks inside table element lists whenever the parser runs for the section; the `ALTER TABLE ... ADD (` look-back and the `table-columns-prev` catalog role are deleted. The declaration-list code stays for routine parameters and anonymous `TABLE (...)` types | `sql-sqlscript.md` §4.12 |
| `CREATE` / `ALTER USERGROUP` (incl. `CONNECT RESTRICTION`), `EXPLAIN PLAN` | `HANA-SYN-023` argument checks inside `CONNECT RESTRICTION ( ... )` (catalog role `parser-owned-paren`, which also replaces the inline `ASSOCIATIONS` check); the `HANA-SYN-024` `SET` assignment context outside `UPDATE` / `MERGE` / `SIGNAL`, with the `set-statement-object` catalog role | `sql-sqlscript.md` §4.13 |
| Series function arguments (`SERIES TABLE <t>`) | `HANA-SYN-023` argument checks of a call with a top-level `SERIES TABLE` argument | `sql-sqlscript.md` §4.7 |
| Regular expression functions (`LOCATE_REGEXPR`, `OCCURRENCES_REGEXPR`, `REPLACE_REGEXPR`, `SUBSTR[ING]_REGEXPR`) | `HANA-SYN-023` argument checks inside the call, which read each clause word and value as a missing `,` (now a `special-call` frame) | `HANA-SYN-023`, *Clause-Syntax Function Exclusions* |
| `BEGIN <modifier>` block headers | the `HANA-SYN-025` missing-`;` check reads the walker's `BLOCK_MODIFIERS` instead of treating `AUTONOMOUS TRANSACTION` as a statement | `HANA-SYN-025` item 2 |
| Privilege `SELECT` (one predicate for all checks) | the three word lists `select-privilege-prev`, `select-privilege-prev-clause` and the inline list in `checkSqlMissingCommas()` | `HANA-SYN-025`, *Privilege `SELECT`* |


### `HANA-SYN-043` — Dynamic SQL Binding Error (`EXEC` / `EXECUTE IMMEDIATE`)

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Dynamic SQL", "EXECUTE IMMEDIATE", "Limitations in the SQLScript Code Analyzer", "SELECT INTO with DEFAULT Values" (DSQL with INTO and USING)
> Source: SAP HANA Cloud, SAP HANA SQLScript Reference, "CREATE PROCEDURE" § Syntax
> Source: SAP HANA Cloud, SAP HANA SQLScript Reference, "SQLScript Statement Statistics Collection"

- **Severity:** `error`
- **Platform Scope:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
- **Trigger:** a statement consumed by the dynamic SQL production of `HANA-SYN-042`:
  1. **Table variable in `INTO` and `USING`:** `EXEC '...' INTO lt USING :lt` where `lt` is declared as a table variable in the same section (`DECLARE lt TABLE ...`, `IN | OUT | INOUT lt TABLE (...)`, `lt = SELECT ...`). Scalar variables are not reported.
  2. **Static SQL string only:** one string literal (`EXEC 'SELECT ...'`), or a chain of literals with the same prefix and nothing else (`EXEC 'SELECT a ' || 'FROM t'`, `sql-intellisense.md` §10.5). A concatenation with a variable or any other operand, and a variable, are never inspected. The literals are unescaped (`''` -> `'`) and joined, with an offset map into the document (`src/analyzer/embedded-sql.ts`). A QuickFix edit that spans the `' || '` between two literals replaces it too, which joins them into one valid literal. Placeholders are counted with the SQL tokenizer, so `'?'` inside an inner string literal or a comment is not a parameter.
     - `?` and `:<var>` parameters in the same statement: `'?' and ':<variable>' parameters cannot be mixed in one dynamic SQL statement.`
     - `?` parameters: their number must equal the number of `USING` expressions (`The SQL has 2 '?' parameters, but 'USING' binds 1 value.`, or `... but there is no 'USING' clause.`).
     - `:<var>` parameters with a `USING` clause: `USING` takes variable references only (`With ':<variable>' parameters, 'USING' takes variable references only.`), and each `:<var>` must be bound by a `USING` variable of the same name (`':b' is not bound: add ':b' to 'USING'.`). Without `USING`, nothing is reported.
  3. **The literal's SQL** is checked by every SQL rule of this document (`HANA-SYN-001` ... `HANA-SYN-042`, with their QuickFixes), mapped back into the literal (`EXEC 'SELCT 1 FROM DUMMY'` -> `HANA-SYN-021` at `SELCT`). Replacement text is re-escaped (`'` -> `''`).
- **Diagnostic Span:** the offending parameter, `USING` expression or keyword, or the literal.
- **Examples (valid):** `EXEC 'SELECT c FROM t WHERE c = ? AND d = ?' INTO x USING :a, :b + 1 READS SQL DATA;`, `EXEC 'select col1 + :a as col1 from :tv' INTO tv2 USING :a, :tv;`, `EXEC 'SELECT * FROM ' || :tbl;`.

---

### `HANA-SYN-044` — `TOP` or `ORDER BY` in a Correlated Subquery

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SQL Error Codes" (309 `ERR_SQL_SUBQ_TOP_ORDERBY`)
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "SQL Error Codes" (309 `ERR_SQL_SUBQ_TOP_ORDERBY`)
> Source: SAP HANA Cloud, SAP HANA SQLScript Reference, "Supported Error Codes" (309)
> Source: <https://community.sap.com/t5/technology-q-a/correlated-subquery-cannot-have-top-or-order-by/qaq-p/11475479> and <https://github.com/jOOQ/jOOQ/issues/14364> (supporting evidence only): the error on a scalar subquery with `TOP 1` or `ORDER BY` that refers to the outer query

- **Severity:** `warning`. The SAP guides list the error code but not its conditions. Reports differ on whether `LIMIT` without `ORDER BY` avoids it, so `LIMIT` alone is not reported.
- **Platform Scope:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
- **Target Extensions:** every SQL section `analyzeSqlSection` checks: SQL, SQLScript, headerless HDI DDL, the embedded SQL of Classic KV artifacts, `.hdbmigrationtable` sections, and the static SQL of `EXEC` literals. Runs only when the clause parsers run (`HANA-SYN-042`: block and delimiter structure intact).
- **Definitions:** query level and outermost query as in `performance-rules.md` `HANA-PERF-020`.
- **Trigger:** a query level `L` that is not the outermost query of its statement and is not a `LATERAL` derived table, when both of these hold:
  1. `L` has `TOP` (after `SELECT [DISTINCT | ALL]`) or an `ORDER BY` at its own level;
  2. `L` is correlated: inside `L` (at any depth) a two-part column reference `<q>.<column>` uses a qualifier `<q>` that is declared by an enclosing level and never appears inside `L` except as a qualifier. The reference is a word or quoted identifier followed by `.` and a name, with no `.` before it and no `.` or `(` after the name. Qualifiers compare upper-cased, quoted ones exactly.

  An enclosing level declares these names: the alias of each table reference after `FROM` or a join word, and of each further `FROM` list item after `,`, or the last part of the table name when there is no alias. The same goes for the target of `UPDATE` and `MERGE INTO`, and for the source after `MERGE ... USING`.
- **Diagnostic Span & Message:** `TOP`, or `ORDER BY` when the level has no `TOP`. `A correlated subquery cannot use TOP or ORDER BY (SAP HANA SQL error 309). Number the rows with ROW_NUMBER() in a derived table and filter on that number, or use an aggregate.`
- **QuickFix:** none.
- **Example (reported):** `SELECT c.id, (SELECT TOP 1 o.total FROM orders AS o WHERE o.customer_id = c.id ORDER BY o.placed_at DESC) AS last_total FROM customers AS c;`
- **Examples (valid):** `SELECT c.id, (SELECT MAX(o.total) FROM orders AS o WHERE o.customer_id = c.id) FROM customers AS c;`, and a derived table with `TOP` and `ORDER BY` that refers to no outer name.

### `HANA-SYN-045` — Reserved Word as an Unquoted Declared Name

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Reserved Words"
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "Reserved Words"
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "CREATE PROCEDURE" § Syntax (`<proc_decl>`, `<variable_name_list>`, `<proc_cursor>`, `<proc_cursor_param>`, `<proc_condition>`, `<proc_for>`, `<proc_foreach>`, `<parameter>`)

- **Severity:** `error`. SAP HANA rejects a reserved word as an identifier unless it is delimited with double quotes.
- **Platform Scope:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
- **Target Extensions:** every SQL section `analyzeSqlSection` checks: SQL, SQLScript, headerless HDI DDL, the embedded SQL of Classic KV artifacts and `.hdbmigrationtable` sections. The check reads tokens only, so it runs even when the clause parsers do not (`HANA-SYN-042`). It skips a token that a lexical error blocks (an unclosed delimiter, a line with a broken quoted identifier).
- **Reserved word:** an unquoted word with the catalog role `reserved` (`docs/specs/catalogs/sql-keywords.json`), the words both platforms reserve. A delimited identifier (`"WHERE"`) and a keyword without that role (`NAME`, `VALUE`, `TYPE`) are names.
- **Words reserved on SAP HANA Cloud only** `[CLOUD]`: SAP HANA Cloud reserves 20 more words (catalog role `reserved-cloud`: `ARRAY`, `AT`, `AUTHORIZATION`, `BETWEEN`, `BY`, `COLLATE`, `EMPTY`, `FILTER`, `GROUPING`, `NO`, `NOT`, `OF`, `OVER`, `RECURSIVE`, `ROW`, `TABLE`, `TO`, `UNNEST`, `WINDOW`, `WITHIN`). They count as reserved when the target platform set is `cloud` alone (*cloud only*, `sql-intellisense.md` §11.4): `CREATE COLUMN TABLE t (no INT);` and `DECLARE window INT;` are reported there with the same message and QuickFix. Any other set, the default one included, keeps the shared list, since another target accepts the name.
- **Declaration slots:**
  1. **`DECLARE`:** each name of the name list of a variable, constant, table variable or array (`DECLARE where INT;`, `DECLARE a, from TABLE (x INT);`), the cursor name of `DECLARE CURSOR <c>` and `DECLARE <c> CURSOR`, and the condition name of `DECLARE <c> CONDITION [FOR SQL_ERROR_CODE <n>]`, in a block, in a library (`PUBLIC DECLARE ...`) or between `AS` and `BEGIN`. The header of an exception handler (`DECLARE EXIT | CONTINUE HANDLER`) declares no name.
  2. **Parameters:** the name of each parameter of a list that `HANA-SYN-023` reads as a parameter list: `[CREATE] PROCEDURE | FUNCTION <name> (...)`, a library member, `DO (...)`, `SQL FUNCTION (...)`, a parameterized view `(IN <p> <type> ...)` `DECLARE CURSOR <c> (<param> <type>, ...)` and `DECLARE <c> CURSOR (<param> <type>, ...)`. The name follows the pragmas (`@<pragma>(...)`) and the mode (`IN`, `OUT`, `INOUT`) of the parameter; a mode word is never the name.
  3. **`FOR` loops:** the loop variable of `FOR <v> IN ... DO` and the row variable of `FOR <row> AS <cursor> DO` (the word after `FOR` when the third word is `IN` or `AS`; not after `HANDLER`).
  4. **Columns:** the first word of an element of a table element list (`[CREATE] [<table_type>] TABLE <name> (`, `TYPE <name> AS TABLE (`, `ALTER TABLE <name> ADD | ALTER (`) or of an anonymous table type (`TABLE (` of `RETURNS TABLE`, a parameter or `DECLARE <v> TABLE`), when a built-in SQL type (catalog role `type`) follows it. A table constraint starts with a word that is not reserved (`PRIMARY KEY`, `UNIQUE`, `FOREIGN KEY`, `CONSTRAINT`), and a subquery (`SELECT a FROM ...`) has no type after its first word.
- **Diagnostic Span & Message:** the reserved word. `'WHERE' is a reserved word and cannot be used as a <kind> name without double quotes.`, where `<kind>` is `variable`, `cursor`, `condition`, `parameter`, `loop variable` or `column`.
- **QuickFix (deterministic):** `Quote as "WHERE"` replaces the word with its upper-case form between double quotes. SAP HANA folds an unquoted name to upper case, so the quoted name is the one the author meant. The uses of the name elsewhere need the same quotes, and the fix leaves them alone.
- **Cascades:** the token heuristics and the clause parsers read the word as the keyword it is (`FOR where IN 1..3` opens a `WHERE` condition). The diagnostics of `HANA-SYN-021`, `023`, `024` and `042` that start inside the declaration are dropped: from the name to the end of the declaration, which is the `;` of a `DECLARE`, the `DO` of a `FOR` header, or the `,` or `)` after a parameter or column. A missing `;` (`HANA-SYN-025`) concerns the statement boundary and is kept (`DECLARE where INT` + newline + `x = 1;`). `HANA-LINT-005` and `HANA-LINT-006` skip the name (`performance-rules.md`), and the symbol table does not record it as a variable.
- **Not covered:** a declaration between `AS` and `BEGIN` without `DECLARE` (`AS where INT; BEGIN`), which `HANA-SYN-040` reports as an unexpected token, and reserved words used as names in other places (aliases, table names), which the clause parsers read as keywords.
- **Examples (reported):** `CREATE COLUMN TABLE t (where INT, b INT);`, `PROCEDURE p (IN where INT) AS BEGIN ... END`, `DECLARE from TABLE (a INT);`, `DECLARE CURSOR where FOR SELECT 1 FROM DUMMY;`, `DECLARE where CONDITION FOR SQL_ERROR_CODE 10001;`, `FOR where IN 1..3 DO ... END FOR;`
- **Examples (valid):** `DECLARE "WHERE" INT;`, `DECLARE name INT;`, `CREATE TABLE t (a INT, PRIMARY KEY (a));`. A word after `.` is part of a qualified name, and no slot starts there.

---

> **TypeScript modes.** `HANA-SYN-030`..`034` run only in the `fallback` mode of `xsjs-language-service.md` §6.1. While VS Code's TypeScript service serves XSJS files, it reports their syntax errors itself, and these rules step back (`AnalyzerOptions.xsjsLexicalSyntax`). `HANA-SYN-035` runs in every mode.
>
> **XSJS dialect.** `HANA-SYN-030`..`034` scan the JavaScript view of `xsjs-language-service.md` §2, not the raw text. The view has the same offsets, and in the `xsjs` dialect the guard of a conditional catch (`catch (e if …)`) is blanked, so the guard is not mistaken for a missing comma or operator. `HANA-MIG-021` reports the guard.

### `HANA-SYN-046` — Data Type That SAP HANA Does Not Have

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SQL Error Codes" (264 `ERR_SQL_INV_DATATYPE`), "Data Types", "CREATE TABLE Statement (Data Definition)" § Syntax (`<data_type>`), "CREATE TYPE Statement (Procedural)" § Syntax, "CAST Function (Data Type Conversion)" § Syntax Elements
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "Data Types", "CREATE TABLE Statement (Data Definition)" § Syntax (`<data_type>`)
> Source: SAP HANA Dynamic Tiering: Administration Guide, "Supported Data Types", "Multistore Table Supported Data Types"
> Source: SAP HANA Automated Predictive Library Developer Guide, "Example: DIRECT" (`DATETIME`); SAP HANA Client Interface Programming Reference, "Use the Microsoft Code First to an Existing Database with the SAP HANA Data Provider Tutorial" (`NTEXT`)

- **Severity:** `error`
- **Platform Scope:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`. A type that only one platform has is known everywhere; the rule does not ask for the platform.
- **Trigger:** a single unquoted word that is no known type, in a position where only a built-in type can stand:
  1. the type of a column definition of table DDL (`docs/specs/grammars/sql-sqlscript.md` §4.12): `CREATE TABLE`, `CREATE TYPE ... AS TABLE`, `ALTER TABLE ... ADD | ALTER (...)` and the headerless HDI forms;
  2. the type of a column of an inline `TABLE (...)` type: a parameter, `RETURNS TABLE (...)`, `DECLARE <v> TABLE (...)`;
  3. the target type of `CAST(<expr> AS <type>)`.

  The word must be complete: `,`, `)`, `(`, `ARRAY`, a column store type (`MONEY CS_FIXED(19, 4)`) or another column attribute (catalog role `column-attribute-starter`) follows it. Two words (`a LONG VARCHAR`, `a CHARACTER VARYING(10)`) are not reported, nor is a word at the end of the text, which may still be typed.
- **Known names**, never reported:
  - the built-in types and their synonyms (catalog role `type`), and the column store types `CS_*` / `DDIC_*`;
  - catalog role `unlisted-type`: types that the guides use for SAP HANA but do not list (`NUMERIC`, `DATETIME`, `NTEXT`, ...);
  - catalog role `uncertain-type`: names that a guide lists among the data types without saying that a column can have them (`GEOMETRY` and `LOB` of `CAST`, `POINT` and `FIXED` of dynamic tiering, `ST_CURVE`);
  - keywords and reserved words.
- **Not reported:**
  - the type of a scalar parameter or variable, of `RETURNS`, of a view or cursor parameter, and of a column of `ROW (...)`: a name there may be a table type, or is only checked for typos;
  - a quoted or qualified name (`"MONEY"`, `s.money`);
  - a misspelled built-in type, which is `HANA-SYN-021` item 8;
  - the column lists of `CREATE VIRTUAL TABLE`, `JSON_TABLE ... COLUMNS` and `SQL FUNCTION (...)`, and CDS files, which define their own types.
- **Data Lake Relational Engine:** `MONEY`, `BIT`, `UNIQUEIDENTIFIER` and others are types of that product (SAP HANA Cloud, Data Lake SQL Reference for Data Lake Relational Engine, "SQL Data Types in Data Lake Relational Engine"). SAP HANA rejects them, so they are reported (`SPEC_RULES.md` §2.D). A script for that product turns the rule off with `hanasql-analyze-disable-file` (`rule-suppression.md`).
- **Diagnostic Span & Message:** the word. `Unknown data type 'MONEY' in column definition: SAP HANA has no type of this name (SQL error 264).`, in an inline table type or `CAST` `Unknown data type 'MONEY': SAP HANA has no type of this name (SQL error 264).` Each unknown type of a statement is reported, and the check goes on after it; another syntax error ends it, as usual. The finding does not hold back others of the same statement, such as the missing `;` after it.
- **QuickFix (`Replace '<type>' with '<TYPE>'`, preferred):** only for a type of another database that has exactly one counterpart with the same values, and only without arguments (`otherDatabaseTypes` of `type-conversions.json`): `BINARY_DOUBLE` -> `DOUBLE`, `BINARY_FLOAT` -> `REAL`, `DATETIME2` -> `TIMESTAMP`, `IMAGE` -> `BLOB`, `INT2` -> `SMALLINT`, `INT4` -> `INTEGER`, `INT8` -> `BIGINT`, `SMALLFLOAT` -> `REAL`. Other types need a decision, so they have no QuickFix: `MONEY` a precision and scale, `UUID` a text or binary form, `BIT` a number or a truth value, `BYTEA` a large object or a binary string.
  > Source: SAP HANA Smart Data Integration: Modeling Guide for SAP HANA Web-based Development Workbench, "Oracle to SAP HANA Data Type Mapping", "Microsoft SQL Server to SAP HANA Data Type Mapping", "Camel Informix to SAP HANA Data Type Mapping", "Data Type Mapping" (`INT2`, `INT4`)
- **Examples (reported):** `CREATE COLUMN TABLE invoices (id INTEGER, total MONEY);`, `ALTER TABLE invoices ADD (token UUID);`, `SELECT CAST(total AS MONEY) FROM invoices;`
- **Examples (valid):** `CREATE COLUMN TABLE invoices (id INTEGER, total DECIMAL(19, 4), booked DATETIME);`, `CREATE PROCEDURE p (IN lines invoice_lines) AS BEGIN END;`

---

### `HANA-SYN-047` — Misplaced Block or Extra `;` in an OData Service

> Source: SAP HANA Developer Guide, "OData Service Definition Language Syntax (XS Advanced)", "OData Nullable Properties", "OData Configurable Cache Settings"
> Source: @sap/xsodata@8.5.0 (npm): lib/grammars/xsodata.peg § definition, servicebody, entry, settings

- **Severity:** `error`. The service cannot be activated `[XSC]` or parsed `[XSA]`.
- **Target Extension:** `.xsodata`. The order of the blocks is `docs/specs/grammars/xsodata.md` §5.1.
- **Triggers:**
  1. A `settings` or `annotations` block inside of another block, with or without a `;` after it, or before the `service` block.
  2. An `annotations` block after the `settings` block.
  3. A `;` after a `service`, `annotations` or `settings` block of the top level, also with comments between the two, and before the first block. Each `;` is a finding.
  4. A `;` inside of a block without an entry before it: `service { ; }`, `support null;;`.
  5. A second block of the same name at the top level, when both stand where that block can.
- **Confirmed on:** SAP HANA 2.0 SPS 08 (2.00.089.06) `[XSC]`, which answers each form with error 40136, a syntax error, when the file is activated.
- **Not reported:**
  - a `//` comment on the last line without a line break after it. `[XSC]` rejects it, `[XSA]` accepts it, and the formatter adds the line break;
  - a file without a `service` block;
  - a file with an open string, comment or bracket (`HANA-SYN-001` – `003`) or a misspelled `service` (`HANA-SYN-021`): the ends of its blocks are not certain;
  - what follows the first token at the top level that belongs to no block.
- **Diagnostic Span & Message:** the keyword of the block, or the `;`. `The 'settings' block cannot stand inside of the service. It follows the 'service' block.`, `The 'annotations' block cannot follow the 'settings' block. It stands before it.`, `The file has a second 'settings' block. Only one can stand.`, `No ';' can follow the 'service' block.`, `No ';' can stand without an entry before it.`
- **QuickFixes (preferred):**
  - `Move 'settings' after the service`: behind the `annotations` block when the file has one. `Move 'annotations' after the service`: directly behind the service.
  - `Move 'annotations' before 'settings'`: directly behind the service.
  - `Remove ';'`.
  - A moved block leaves its `;` behind, which is removed, and loses the indentation it had. It gets a blank line before it, or a space when other code follows on the same line. Comments inside of the block move with it, comments around it stay.
  - No move is offered when the file has a second block of the same name, since only one can stand.
- **Formatter:** it removes the `;` of triggers 3 and 4 and keeps the blocks where they are (`xsodata.md` §6 rule 1).
- **Examples (reported):** `service { settings { support null; } }`, `service { } settings { support null; } annotations { enable OData4SAP; }`, `service { };`
- **Example (valid):** `service { } annotations { enable OData4SAP; } settings { support null; }`

---

### `HANA-SYN-030` — Unterminated JS Literal or Comment (`.xsjs` / `.xsjslib`)
- **Severity:** `error`
- **Target Extensions:** `.xsjs`, `.xsjslib`
- **Platform Scope:** `[XSC]` `[XSA]`
- **Lexical Trigger:** Regex-aware JavaScript scanner tracks code state (preceding token context to distinguish regex `/pattern/flags` from division `/`):
  - Single-quoted `'...'` or double-quoted `"..."` string hitting an unescaped newline or EOF before matching closing quote.
  - Template literal `` `...` `` reaching EOF without closing backtick `` ` `` (correctly pushing/popping nested `${ ... }` brace expressions so braces, strings, and comments inside `${ ... }` do not falsely terminate the template!).
  - Regex literal `/.../` hitting an unescaped newline or EOF without closing `/`.
  - Block comment `/* ... */` reaching EOF without closing `*/`.

### `HANA-SYN-031` — Unmatched or Unclosed JS Delimiter (`.xsjs` / `.xsjslib`)
- **Severity:** `error`
- **Target Extensions:** `.xsjs`, `.xsjslib`
- **Platform Scope:** `[XSC]` `[XSA]`
- **Lexical Trigger:** Matches `( )`, `[ ]`, `{ }`, and `${ ... }` pairs outside strings, regex literals, and comments using the same fencing and indentation-aware alignment recovery when unbalanced (treating `;` inside `[...]` or non-`for` `(...)` without an intervening `{` as a hard fence so unclosed `foo(1, 2;` does not steal outer closers, and ignoring resolved bad delimiters in `HANA-SYN-033`):
  - Unexpected/unmatched closing delimiter (`HANA-SYN-031`).
  - Unclosed opener or unclosed template interpolation `'${'` (`HANA-SYN-031`).

### `HANA-SYN-032` — Misspelled JS Statement / Declaration Keyword (`.xsjs` / `.xsjslib`)
- **Severity:** `error`
- **Target Extensions:** `.xsjs`, `.xsjslib`
- **Platform Scope:** `[XSC]` `[XSA]`
- **AST / Token Trigger:** Strictly anchored JS token patterns (so normal variable/function names like `var func = 1;` never trigger!):
  - At statement start (after `;`, `{`, `}`, `(optional line start)`), an unknown identifier `W` directly followed by:
    - an identifier + `(` (without `.` / `=` / `:` in between), where `W` is within edit distance `<= 2` of `function` (e.g., `FUNC handleRequest()`, `functon process()`, `funtion helper()`), **OR**
    - `(` when `W` matches a common typo of `if`, `for`, `while`, `switch`, `catch` (only clear edit-distance-1/2 typos like `whlie`, `swich`, `ctach`, NEVER short valid 2-3 letter names that aren't control-flow keywords! Require minimum token length `>= 4` for edit distance matching, plus exact known shorthand typo `FUNC` / `func` before `<ident>(` -> `function`!), **OR**
    - a `{` block immediately after `W` where `W` is a typo of `else` (`esle {`, `els {`), `try` (`tyr {`), `finally` (`finaly {`, `finallly {`), **OR**
    - statement-start typo of `return` or `throw` (`retern`, `retrun`, `thrw`, `thro`) when followed by a return/throw operand or `;` (never when followed by assignment, postfix `++`/`--`, or indexing `[`).
- **QuickFix (`Replace with '<keyword>'`):** Replaces the misspelled token with the corrected lowercase JS keyword.
  - **Before:** `FUNC handleGet(req) { return $.net.http.OK; }`
  - **After:** `function handleGet(req) { return $.net.http.OK; }`

### `HANA-SYN-033` — Missing Comma Separator in JS Lists (`.xsjs` / `.xsjslib`)
- **Severity:** `error`
- **Target Extensions:** `.xsjs`, `.xsjslib`
- **Platform Scope:** `[XSC]` `[XSA]`
- **AST / Token Trigger:** Adjacent value operands without a separating operator, `;`, or `,` inside `[ ... ]` array literals or non-`for` call/grouping parentheses `( ... )` (e.g. `JSON.stringify(a b)`, `[1 2]`).
- **QuickFix (`Insert ','`):** Inserts `,` after the preceding operand token.

### `HANA-SYN-034` — Missing, Dangling, or Consecutive JS Operator (`.xsjs` / `.xsjslib`)
- **Severity:** `error`
- **Target Extensions:** `.xsjs`, `.xsjslib`
- **Platform Scope:** `[XSC]` `[XSA]`
- **AST / Token Trigger:**
  1. **Missing Binary Operator:** Adjacent value operands (`ident`, `number`, `string`, `template`) on the same line inside an expression (including `if (...)`, `while (...)`, `var x = ...`, `return ...`, not preceded by declaration/prefix keywords `function`, `var`, `let`, `const`, `new`, `typeof`, `delete`, `void`, `in`, `instanceof`, `return`, `case`, `throw`, `else`, `of`) without an intervening operator, `,`, `;`, or ternary `?`/`:`. A `++` / `--` ends an operand only as a postfix operator, on the line of the name or `]` before it (`a++ b`); elsewhere it is the prefix of the next operand (`for (...; ++i)`, `if (a) ++i;`). The label of `break` and `continue` is no operand (`break outer;`).
  2. **Dangling Binary Operator:** Binary operator (`*`, `/`, `%`, `===`, `!==`, `==`, `!=`, `<=`, `>=`, `<`, `>`, `&&`, `||`, `=`, `+=`, `-=`, `*=`, `/=`) immediately preceding `;`, `)`, `]`, `}`, or `,`.
  3. **Consecutive Binary Operators:** Two binary-only operators (`*`, `/`, `%`, `===`, `!==`, `==`, `!=`, `<=`, `>=`, `&&`, `||`, `=`) appearing consecutively (e.g. `a * / b`, `a >= = b`).

### `HANA-SYN-035` — ES Module Syntax in an XSJS Script (`.xsjs` / `.xsjslib`)
- **Severity:** `error`
- **Target Extensions:** `.xsjs`, `.xsjslib`
- **Platform Scope:** `[XSC]` `[XSA]` `@sap/xsjs` (the `xsjs` dialect of `xsjs-language-service.md` §7; never for `async-xsjs`)
> Source: SAP HANA XS JavaScript Reference, "Migrate SAP HANA XS JavaScript Applications to Asynchronous XS JavaScript" § Procedure
> Source: `@sap/xsjs@6.7.9` (npm): `lib/runtime.js` § `readScript`

- **Token Trigger:** an `import` or `export` word at the top level (outside every `()`, `[]`, `{}`), at the start of a statement (first token, or after `;` / `}`), not after `.` (`obj.export`), and for `import` not followed by `(` or `.` (`import(…)`, `import.meta`). Strings, comments and regexes are skipped (`findModuleSyntax`, `src/xsjs/js-view.ts`). XS Classic and `@sap/xsjs` (`vm.Script`) run XSJS files as scripts; only `@sap/async-xsjs` loads them as ES modules.
- **Diagnostic Span & Message:** the keyword. `'<keyword>' declarations are ES module syntax: XS Classic and @sap/xsjs run XSJS files as scripts. Use @sap/async-xsjs, or set hanasql.xsjs.dialect to async-xsjs.`
- **QuickFix:** none.
- **Example (reported):** `export default { formatPrice };` in a `.xsjslib` of an app without `@sap/async-xsjs`.
- **Examples (valid):** the same file under `async-xsjs`; `var lib = $.import("acme.util", "price");`.
