# Conformance Harness Specification (SQL / SQLScript)

**Status:** Active
**Target Platforms:** `[XSC]`, `[XSA]`, `[HDI]`, `[CLOUD]`
**Components under test:** `source.hanasql` TextMate grammar, semantic tokens, SQL formatter (`formatDocument`), syntax analyzer (`HANA-SYN-*`)
**Implementation:** `test/helpers/conformance.ts` (checks, fixture parser), `test/conformance.test.ts` (fixture suite), `test/mutation.test.ts` (mutation sweep), `test/name-drill.test.ts` (renaming drill), `test/layout-drill.test.ts` (layout drill), `test/statement-drill.test.ts` (statement drill)

---

## 1. Checks

Every check takes one snippet `S` (language `hanasql` unless stated) and returns a list of problems. An empty list means the check passes.

| Check | Name in fixtures | Passes when |
| :--- | :--- | :--- |
| Analyzer | `syntax` | `analyzeDocument(S)` with only `syntax: true` yields zero diagnostics of category `syntax` |
| Formatter | `formatter` | The safety invariants F1–F6 hold for `F = formatDocument(S, P)` under every profile `P` of §1.1. In the fixture suite (§2) the layout invariants L1–L5 hold too, under every profile of §5.1 |
| Grammar | `grammar` | `source.hanasql` leaves no gap (§1.2): no word of `S` that is a catalog keyword (a `sql-keywords.json` word with at least one role that has a `scope`, see `SPEC_RULES.md` §C.1) and stands in no name position is left without a significant scope |
| Tokens | `tokens` | Every name that `source.hanasql` scopes as a keyword has a semantic token (§1.2), so grammar and tokens together give it the colour of a name |
| Catalog | *(report only)* | No `NAME(` call is unknown to both the grammar and `builtin-functions.json` |

### 1.1 Formatter invariants

F1–F6 check that formatting is safe, L1–L5 that the layout shows the structure of the code.

**Safety (F1–F6).** Every invariant is checked once per option profile (`FORMATTER_PROFILES` in `test/helpers/conformance.ts`). Options a profile does not list keep their defaults.

| Profile | Options | Why |
| :--- | :--- | :--- |
| `default` | none | The shipped settings |
| `narrow` | `maxLineLength: 40` | Forces wrapping, where layout bugs show up that never trigger at 120 columns |

A violation under a non-default profile has its detail prefixed with `[<profile>]`.

| ID | Kind | Invariant |
| :--- | :--- | :--- |
| F1 | `throw` | `formatDocument` returns for `S` and for `F` |
| F2 | `non-idempotent` | `formatDocument(F, P) === F` |
| F3 | `word-sequence` | `lex(S) === lex(F)` over code lexemes, words case-folded |
| F4 | `comment-sequence` | Comment bodies in order are equal, internal whitespace collapsed |
| F5 | `format-off` | Every `-- hanasql-format off` … `-- hanasql-format on` region (or `off` to end of text) of `S` occurs verbatim in `F` |
| F6 | `foreign-body` | The body of every `LANGUAGE R`, `RLANG` or `GRAPH` routine of `S` occurs verbatim in `F`: the lines after the line of the first `BEGIN` after the language, up to the first line that starts with `END` (not `END TRAVERSE`). The formatter's own rule is finer (`sql-formatting.md` §9.1); this one is simple on purpose and fits the fixtures |

**Layout (L1–L5).** Checked on `F` under the profiles of the layout drill, with an outline of statements, blocks, clauses and parentheses of its own (§5).

| ID | Invariant |
| :--- | :--- |
| L1 | **Nesting.** A line inside a `(` of an earlier line is deeper than the line that holds the `(`. A line that starts with the matching `)` is at the indent of that line |
| L2 | **Clause continuation.** A line that continues a clause (`sql-formatting.md` §4.3) is deeper than the line of its clause keyword |
| L3 | **Blocks.** A line inside a block or a multiline `CASE` expression is deeper than the line of the opener. A line that starts a statement of a block is exactly one level deeper, in a statement `CASE` two levels (`sql-formatting.md` §6.2). `END`, `ELSEIF` and the `ELSE` of an `IF` are at the indent of that line, `WHEN` and the `ELSE` of a `CASE` one level deeper. For a `CASE` expression that does not start its line, that indent is at least one level deeper than the line of the clause or block header around it, the clauses of `HIERARCHY*` functions included (`sql-formatting.md` §6.4) |
| L4 | **Line length.** A line longer than `maxLineLength` has no break point of the priorities 1 to 5 (`sql-formatting.md` §4.6) after its first token. A trailing comment and the arguments of a type do not count |
| L5 | **Indent unit.** Every indent is a multiple of the unit. The pads of `embeddedQueryLayout: aligned` are columns, not levels (`sql-formatting.md` §5.1), so no profile uses that value |

Exceptions that the formatter spec defines:

| Exception | Invariants | Rule |
| :--- | :--- | :--- |
| The line `<target> = SELECT`, `<target> := WITH` or `RETURN SELECT` counts as one level deeper than it is | L1–L3 | `sql-formatting.md` §5.1 (`hanging`) |
| A line that starts with a `,` outdented by 2 columns counts with the column of its item | L1–L3, L5 | §4.4 |
| A line that starts with `)` is checked against the line of its own `(` only | L1–L3 | §4.2 |
| The `END` of a `CASE` expression is checked by L2 and L3 only | L1 | §6.4 |
| The `ON` of a join and its `AND` / `OR` belong to the clause of the join | L2 | §4.3 |
| Each common table expression of a `WITH` list starts a clause | L2 | §4.3 |
| A block inside a clause (`FROM SQL FUNCTION ... BEGIN`) ends it | L2 | §6.2 |
| `CASE` expressions under `caseLayout: inline`, but not a `CASE JOIN` | L3 | §6.4 |
| A `CASE JOIN` in a `FROM` clause is relative to the line of its join: its `END` is at the indent of that line | L2, L3 | §4.3 |
| Inner lines of literals, comments and verbatim regions | all | §8.1, §9 |

Lines that hold only a comment are checked by L5 alone; §8.1 of the formatter spec places them.

`lex` is an independent lexer (no code shared with `src/formatter/tokenizer.ts`):

```text
skip        ::= whitespace
comment     ::= "--" <to end of line> | "/*" <to "*/" or end>
literal     ::= "'" ( <char> | "''" )* "'" | '"' ( <char> | '""' )* '"'     (verbatim)
word        ::= [A-Za-z_ U+00C0-U+FFFF] [A-Za-z0-9_$# U+00C0-U+FFFF]*   (upper-cased)
number      ::= "0" [xX] [0-9A-Fa-f]+ | [0-9]+ ( "." (?!".") [0-9]* )? ( [eE] [+-]? [0-9]+ )?
operator    ::= ".." | "<=" | ">=" | "<>" | "!=" | "||" | "=>" | "::" | ":=" | "->" | <any other char>
```

Trailing whitespace of `S` and `F` is layout and is ignored, also when an unterminated literal runs to the end of the text.

### 1.2 Grammar scope rule

- Tokenize `S` with `source.hanasql`. A word's significant scopes are its scopes minus the grammar root and every `meta.*` scope.
- A word is **unscoped** when it has no significant scope.
- Words inside strings, comments and quoted identifiers carry their own scope and are never unscoped.
- Words directly preceded by `.`, `:` or `"` (tails of qualified names, variables, `::` system variables) are never a gap.
- The position of a word comes from the classifier of the semantic tokens (`sqlNameStarts` in `src/sql/sql-tokens.ts`; `grammars/sql-sqlscript.md` §3.4.6). The grammar stays what the check measures, because it is the only highlighter in hovers, in injections and without semantic highlighting.

  | Word | Result |
  | :--- | :--- |
  | Catalog keyword in no name position, unscoped | **gap**: the `grammar` check fails |
  | The same, with the semantic token `sqlKeyword` | **split**: a line break or a comment hides the phrase from the grammar, which no rule can change; counted, no failure |
  | Catalog keyword in a name position, unscoped | correct |
  | Word in a name position with the scope of a keyword (the `scope` of a catalog role, `keyword.other.statement`, `keyword.control.ddl`) | **false positive** of the grammar: counted, no failure |
  | False positive without a semantic token | **uncorrected**: the `tokens` check fails |

- The classifier leaves a word undecided where the position alone is not certain, so an undecided name (a user after `TO`) still counts as a gap. A fixture that needs such a name uses one that is no catalog keyword.
- A word whose only scoped role is `hint` is no catalog keyword here: it is scoped only inside a hint list (`grammars/sql-sqlscript.md` §3.4) and is a name anywhere else (`FROM RESULT_CACHE`).

### 1.3 Catalog call rule (report only)

A word immediately followed by `(` is an unknown call when it is unscoped, is not in `builtin-functions.json` or `sql-keywords.json`, and is not preceded by a declaring word (`TABLE`, `INTO`, `VIEW`, `FUNCTION`, `PROCEDURE`, `TYPE`, `INDEX`, `ON`, `REFERENCES`, `CALL`, `TRIGGER`, `EXISTS`, `AS`, `UPDATE`, `KEY`, `SEQUENCE`, `SYNONYM`, `LIBRARY`, `WORKSPACE`, `HIERARCHY`, `PARTITION`, `OF`, `FROM`, `JOIN`, `USING`, `DECLARE`, `RETURNS`, `COLUMN`, `CURSOR`).

These are declarations, not calls, and are skipped too:

- the alias of `INSERT INTO <table> <alias> ( ... )` (the word two before is `INTO`);
- a name whose parenthesized list is followed by `AS`: a common table expression `q1 (c1, c2) AS ( ... )`;
- an annotation name, `@Name( ... )`;
- a name that some example block of the guides defines (`definedNames`, collected over every block in a first pass): the functions, procedures, synonyms, tables and views of `CREATE` statements, the cursors of `DECLARE CURSOR`, and the associations of `WITH ASSOCIATIONS ( ... JOIN <target> AS <name> ... )`.

What stays are names no guide block defines (an example that calls a function it never creates), other SQL dialects of the guides, and guide slips; none is a gap of the catalogs.

---

## 2. Committed fixture suite

Location: `test/fixtures/conformance/<family>.sql`, run by `npm test`.

### 2.1 Fixture format

```text
fixture     ::= header_comment* case+
case        ::= "-- @case " <title> NL directive* <snippet>
directive   ::= "-- @lang " <languageId> NL
              | "-- @todo " ( "syntax" | "formatter" | "grammar" | "tokens" ) " " <reason> NL
```

- Directives must directly follow the `-- @case` line. The snippet runs to the next `-- @case` or end of file, trimmed.
- Titles are unique per file.
- Snippets are re-authored minimal examples, never copied from the SAP references.
- Every snippet is valid SQL / SQLScript on its tagged platforms.

### 2.2 Pass / known-failure semantics

| Check state | Test result |
| :--- | :--- |
| No `@todo` for the check, passes | pass |
| No `@todo` for the check, fails | **fail** |
| `@todo` for the check, fails | `TODO` (reported, not failing) |
| `@todo` for the check, passes | **fail**: remove the marker in the PR that fixed it |

`@todo` is per check, so a grammar gap never disables the analyzer and formatter checks of the same case. Every fixed false positive adds or un-marks a fixture case.

### 2.3 QuickFix fixtures

Location: `test/fixtures/quickfix/<family>.sql`, run by `test/quickfix.test.ts` in `npm test`. Each case is one broken snippet, one QuickFix of one rule, and the text that fix must produce. Every deterministic QuickFix of the matrix in `syntax-rules.md` (*QuickFix Matrix*) has a case.

```text
fixture     ::= header_comment* case+
case        ::= "-- @case " <title> NL directive* <broken snippet> "-- @expect" NL <fixed snippet>
directive   ::= "-- @lang " <languageId> NL
              | "-- @fix " <ruleId> " " <QuickFix title> NL       (* deterministic: the fix is preferred *)
              | "-- @choice " <ruleId> " " <QuickFix title> NL    (* ambiguous: one of several non-preferred fixes *)
```

A case passes when:

1. A diagnostic of `<ruleId>` offers the fix titled `<QuickFix title>`, and its `isPreferred` is `true` for `@fix` and `false` for `@choice`.
2. Applying it (`applyTextEdits`) gives the fixed snippet (both trimmed).
3. The fixed text has no `HANA-SYN-*` diagnostic and passes the formatter invariants (§1.1).
4. Every *other* preferred fix offered on the broken snippet also leaves text without syntax diagnostics: a fix never produces text that the analyzer rejects.
5. The matrix has a `deterministic` (`@fix`) or `ambiguous` (`@choice`) row for `<ruleId>`.

Snippets follow the rules of §2.1: re-authored, minimal, one mistake per snippet.

---

## 3. Mutation sweep

Location: `test/mutation.test.ts`, run by `npm test`. The fixture suite proves that valid code stays clean; the sweep proves that the analyzer notices when valid code breaks. It derives broken snippets from valid ones and requires an error diagnostic for each.

### 3.1 Sources

- Every file under `samples/` outside `samples/broken/` whose language (`package.json` suffix) is a SQLScript block language: `sql`, `hanasql`, `hdbprocedure`, `hdbfunction`, `hdbtablefunction`, `hdbscalarfunction`, `hdblibrary`, `hdbtrigger`.
- Every case of `test/fixtures/conformance/*.sql` (§2) without `-- @todo syntax`.

A source with a `HANA-SYN-*` diagnostic of its own is skipped (the fixture suite and the clean-sample sweep report it). In a source with a routine body in another language (`LANGUAGE GRAPH`, `LANGUAGE R`, `LANGUAGE RLANG`), the sites are found in the text the analyzer reads, with that body blanked (`syntax-rules.md` §1 item 6): the body has no sites, while its header and the statements around it do.

### 3.2 Operators

Each mutant applies one operator at one site of one source. Mutants are enumerated in source order, never drawn at random, so the suite is the same on every run and a failure names the source, the line and the token.

| Operator | Site | Expected |
| :--- | :--- | :--- |
| `drop-semicolon` | A `;` that ends a statement of a block's statement list, a compound statement or a library member (`syntax-rules.md` `HANA-SYN-025` item 2): inside `BEGIN ... END`, at parenthesis depth 0, not directly after another `;` or a word of catalog role `compound-boundary-prev` (`BEGIN`, `THEN`, `ELSE`, `DO`, ...), and not directly before another `;` | at least one `error` of category `syntax`; exactly one when the next word is `IF`, `WHILE`, `FOR` or `LOOP` (a compound statement follows, `syntax-rules.md` `HANA-SYN-020` *Cascade*) |
| `drop-top-semicolon` | A `;` that ends a top-level statement before the next one (`syntax-rules.md` `HANA-SYN-025` item 6): outside `BEGIN ... END` and outside a routine header's declarations between `AS` and `BEGIN`, at parenthesis depth 0, not next to another `;`, and either after a routine's `END` or before a statement on a later line that item 6b decides: one that starts with `SELECT`, `WITH`, `INSERT`, `UPDATE`, `DELETE`, `UPSERT`, `MERGE INTO`, `MERGE DELTA`, `CALL`, `DO`, `GRANT`, `REVOKE`, `IMPORT`, `EXPORT`, `COMMENT ON`, `EXPLAIN PLAN` or a DDL verb | exactly one `error` of category `syntax` |
| `drop-signal-code` | The number after `SQL_ERROR_CODE` in a `SIGNAL` / `RESIGNAL` statement (`syntax-rules.md` `HANA-SYN-042` *Signals*) | exactly one `error` of category `syntax` |
| `drop-signal-set` | The `SET` of `[RE]SIGNAL ... SET MESSAGE_TEXT` | exactly one `error` of category `syntax` |
| `drop-message-text` | The `MESSAGE_TEXT` of `[RE]SIGNAL ... SET MESSAGE_TEXT` | exactly one `error` of category `syntax` |
| `drop-join-on` | The `ON <condition>` of a join (`JOIN <name> [[AS] <alias>] ON`, outside any parentheses but subqueries; `syntax-rules.md` `HANA-SYN-025` item 7) | exactly one `error` of category `syntax` |
| `drop-join-condition` | The condition after that `ON`, keeping the `ON` | exactly one `error` of category `syntax` |
| `drop-cte-as` | The `AS` of a common table expression (`WITH c [(<columns>)] AS (SELECT`, or after `,` in the `WITH` list) | exactly one `error` of category `syntax` |
| `drop-cast-as` | The `AS` of `CAST(<expr> AS <built-in type>)` | exactly one `error` of category `syntax` |
| `drop-limit-value` | The value after `LIMIT`, or after the `OFFSET` of `LIMIT <n> OFFSET`, at a query level | exactly one `error` of category `syntax` |
| `drop-order-by-list` | The items of a query's or window's `ORDER BY` (not one inside a call such as `STRING_AGG(... ORDER BY ...)`, nor one before a window frame) | exactly one `error` of category `syntax` |
| `drop-group-by-list` | The items of a query's `GROUP BY` | exactly one `error` of category `syntax` |
| `drop-set-query` | The query after a set operator and its `ALL` / `DISTINCT`: a parenthesized query, or a `SELECT` up to the next set operator, `ORDER`, `LIMIT`, `FOR`, `WITH`, block keyword, `)` or `;` | exactly one `error` of category `syntax` |
| `drop-exists-subquery` | The `( <subquery> )` after `EXISTS` | exactly one `error` of category `syntax` |
| `drop-not-operand` | The `( ... )` or `EXISTS ( ... )` after `NOT` | exactly one `error` of category `syntax` |
| `drop-over-window` | The `( ... )` after the `OVER` of a function that requires a window specification (generated set `WINDOW_FUNCTIONS`) | exactly one `error` of category `syntax` |
| `drop-case-then` | The `THEN` of a branch of a `CASE` expression (`syntax-rules.md` `HANA-SYN-042`, *Parser-reported comma, operator and clause mistakes*); a `CASE` that starts a SQLScript statement is no expression | exactly one `error` of category `syntax` |
| `drop-case-when` | The `WHEN` of a branch of a `CASE` expression | exactly one `error` of category `syntax` |
| `drop-comma-before-case` | A `,` before `CASE` in a select list (the nearest clause word before it at its depth is `SELECT`), when white space separates the `,` from `CASE` (`HANA-SYN-023`) | exactly one `error` of category `syntax` |
| `drop-from-source` | The source of a query's `FROM` (the nearest clause word before it at its depth is `SELECT`; not `IS DISTINCT FROM`): a (qualified) name followed by `;`, `,`, `)`, the end or a clause or join word (`syntax-rules.md` `HANA-SYN-025` item 1) | exactly one `error` of category `syntax` |
| `drop-update-set` | The `SET` of `UPDATE <target> [[AS] <alias>] SET <column>` (`syntax-rules.md` `HANA-SYN-025` item 8) | exactly one `error` of category `syntax` |
| `drop-update-assignment` | The first assignment after that `SET`, up to its `,` or the next clause | exactly one `error` of category `syntax` |
| `drop-insert-values` | The `VALUES` of `INSERT INTO \| UPSERT \| REPLACE <target> [(<columns>)] VALUES (` | exactly one `error` of category `syntax` |
| `drop-values-parens` | The `(` and `)` of that value list, when white space separates `VALUES` from `(` | exactly one `error` of category `syntax` |
| `drop-dml-target` | The table of `INSERT INTO`, `UPSERT [INTO]`, `REPLACE [INTO]`, `DELETE [HISTORY] [FROM]` or `MERGE INTO` when a reserved word, `(`, `;` or the end follows it (no alias, which would become the table), not in `DELETE <t> WHERE CURRENT OF` | exactly one `error` of category `syntax` |
| `drop-merge-using` | The `USING` of `MERGE INTO <target> [[AS] <alias>] USING` | exactly one `error` of category `syntax` |
| `drop-merge-then` | The `THEN` of each branch `WHEN [NOT] MATCHED [AND <condition>] THEN` of a `MERGE INTO` | exactly one `error` of category `syntax` |
| `drop-statement-condition` | The condition of `IF`, `ELSEIF` or `WHILE`, up to its `THEN` / `DO` (`syntax-rules.md` `HANA-SYN-025` item 9) | exactly one `error` of category `syntax` |
| `drop-then-do` | The `THEN` / `DO` after the condition of `IF`, `ELSEIF` or `WHILE`, and the `DO` of a `FOR` loop header (`syntax-rules.md` `HANA-SYN-025` item 9, `HANA-SYN-020` *Missing `THEN` / `DO`*) | exactly one `error` of category `syntax` |
| `drop-for-in` | The `IN` of `FOR <v> IN [REVERSE] <a> .. <b> DO` | exactly one `error` of category `syntax` |
| `drop-for-range-dots` | The `..` of that range | exactly one `error` of category `syntax` |
| `drop-for-as` | The `AS` of `FOR <r> AS <cursor> [(<args>)] DO` | exactly one `error` of category `syntax` |
| `drop-cursor-for` | The `FOR` of `DECLARE CURSOR <c> [(<params>)] [{ WITH \| WITHOUT } HOLD] FOR` or of the same with `DECLARE <c> CURSOR` before `SELECT`, `WITH` or `(` | exactly one `error` of category `syntax` |
| `drop-fetch-into` | The `INTO` of `FETCH <c> INTO` | exactly one `error` of category `syntax` |
| `drop-condition-code` | The number after `SQL_ERROR_CODE` in `DECLARE <c> CONDITION FOR SQL_ERROR_CODE <n>` | exactly one `error` of category `syntax` |
| `drop-param-type` | The type of a routine parameter `[IN \| OUT \| INOUT] <name> <type>`, up to its `DEFAULT`, `,` or `)` (`[CREATE] PROCEDURE \| FUNCTION <name> (` at the top level) | exactly one `error` of category `syntax` |
| `misspell-type` | A built-in type of six letters or more (catalog role `type`, unqualified) in such a routine parameter, in `DECLARE <names> [CONSTANT] <type>` and in `CAST(<expr> AS <type>)`, replaced by its typo without the second-to-last letter (`INTEGER` -> `INTEGR`, `NVARCHAR` -> `NVARCHR`; `syntax-rules.md` `HANA-SYN-021` item 8) | exactly one `error` of category `syntax` |
| `drop-ddl-name` | The name of `CREATE [OR REPLACE] [<table_type>] TABLE <name> (`, `CREATE [OR REPLACE] [PROJECTION] VIEW <name>` before `AS` or `(`, `CREATE <index header> INDEX <name> ON`, and `DROP <noun> <name>` before `;` or the end, the noun of catalog role `drop-name-noun` (`syntax-rules.md` `HANA-SYN-025` item 10) | exactly one `error` of category `syntax` |
| `drop-primary-key` | The `KEY` of `PRIMARY KEY` in a table element list or after `ALTER TABLE <t> ADD [CONSTRAINT <n>]` | exactly one `error` of category `syntax` |
| `drop-not-null` | The `NULL` of a column definition's `NOT NULL` in a table element list | exactly one `error` of category `syntax` |
| `drop-column-default` | The value of a column definition's `DEFAULT` in a table element list, when it is one token before `,` or `)` | exactly one `error` of category `syntax` |
| `drop-references` | The `REFERENCES` of `FOREIGN KEY (<columns>) REFERENCES` | exactly one `error` of category `syntax` |
| `drop-add-parens` | The `(` and `)` of `ALTER TABLE <t> ADD (<column> <built-in type> ...)` | exactly one `error` of category `syntax` |
| `drop-view-as` | The `AS` of `CREATE [OR REPLACE] [PROJECTION] VIEW <name> [...] AS SELECT` | exactly one `error` of category `syntax` |
| `drop-index-on` | The `ON` of `CREATE <index header> INDEX <name> ON` | exactly one `error` of category `syntax` |
| `drop-grant-to` | The `TO` of `GRANT <privileges> ON <object> TO <grantee>`, or the `FROM` of `REVOKE <privileges> ON <object> FROM <grantee>`, when one name is the grantee, before `;`, `WITH` or the end | exactly one `error` of category `syntax` |
| `drop-grantee` | That grantee, in any `GRANT` / `REVOKE` | exactly one `error` of category `syntax` |
| `drop-grant-on` | The `ON` of `GRANT \| REVOKE ... <object privilege> ON <object> TO \| FROM`, when the object is a (qualified) name without kind words | exactly one `error` of category `syntax` |
| `drop-privilege-comma` | A `,` between two object privilege words (catalog role `object-privilege`) of a `GRANT` / `REVOKE ... ON`, when white space follows it (`syntax-rules.md` `HANA-SYN-023` item 10) | exactly one `error` of category `syntax` |
| `drop-close-paren` | The `)` of a group with a known meaning (`syntax-rules.md` `HANA-SYN-003` *Missing `)`*): the parameter list of `[CREATE [OR REPLACE]] PROCEDURE | FUNCTION <name> (` at the start of a statement, the arguments of a built-in type (catalog role `type`) or of a built-in function of `builtin-functions.json` that is no reserved word, with the `(` right after an unqualified name (`VARCHAR(`, `ROUND(`), a subquery (`(` before `SELECT` or `WITH`), a table element list (`CREATE [OR REPLACE] [<table_type>] TABLE <name> (`, `ALTER TABLE <name> ADD | ALTER (`), a value list (`VALUES (`) and the list of `IN (` (not `FOR <v> IN (`). Only the `)` is removed; a space takes its place when it alone keeps two words apart (`f(x)AS`) | exactly one `error` of category `syntax` |

A site lies inside `BEGIN ... END` when a `BEGIN` is open: `BEGIN` and `CASE` open a level, `END CASE` and a plain `END` close one, and `END IF | WHILE | FOR | LOOP` and the `END` of a generated validity column (`AS ROW END`) close nothing (their openers are not counted). In a top-level statement with a `PROCEDURE` or `FUNCTION` word, a `;` between its `AS` and `BEGIN` ends a declaration of the routine header, not the statement, and holds no site. Comments, strings and quoted identifiers never hold a site (the formatter tokenizer skips them). A `SIGNAL` / `RESIGNAL` site belongs to the statement that the word starts, up to its `;`; the `SQL_ERROR_CODE` of a handler or condition declaration holds none. `EXISTS` and `NOT` sites follow a word of catalog role `predicate-slot-prev` (`WHERE`, `AND`, `NOT`, ...). A clause of a query site (a join condition, an `ORDER BY` / `GROUP BY` list, the query after a set operator) ends at the next `,`, `;`, `)` of its depth, or a clause or join word at its depth outside `CASE ... END`. A DML site belongs to a statement that starts with its verb (at the start, after `;` or after a word of catalog role `compound-boundary-prev`) outside a `MERGE` statement, so the `UPDATE` and `INSERT` operations of a `MERGE` and a trigger's `AFTER UPDATE` hold none, and its target is a name, a qualified name or a table variable. Removing a word also removes the white space before it. The `(` of `drop-values-parens` is removed alone, so the first value stays apart from `VALUES`. An `IF`, `ELSEIF`, `WHILE`, `FOR`, `DECLARE` or `FETCH` site belongs to a statement that starts with the word (after `;`, at the start, or after a word of catalog role `compound-boundary-prev`) inside `BEGIN ... END`, so a cursor declared between a routine header and `BEGIN`, a handler's `FOR` and a query's `FOR UPDATE` hold none. A DDL site (`drop-ddl-name` ... `drop-grant-to`) belongs to a statement that starts with its verb (`CREATE`, `ALTER`, `DROP`, `GRANT`), at the top level or inside `BEGIN ... END`. A table element list is the `( ... )` after `TABLE <name>` of a `CREATE` statement, or after `ADD` / `ALTER` of `ALTER TABLE <name>`; its sites lie at its own depth, not inside a nested group (`CHECK (...)`, a type argument list).

**Message check.** An operator that removes one required token names it in its error: `drop-semicolon`, `drop-top-semicolon`, `drop-signal-set`, `drop-message-text`, `drop-join-on`, `drop-cte-as`, `drop-cast-as`, `drop-case-then`, `drop-case-when`, `drop-comma-before-case`, `drop-update-set`, `drop-insert-values`, `drop-merge-using`, `drop-merge-then`, `drop-then-do`, `drop-for-in`, `drop-for-range-dots`, `drop-for-as`, `drop-cursor-for`, `drop-fetch-into`, `drop-primary-key`, `drop-not-null`, `drop-references`, `drop-view-as`, `drop-index-on`, `drop-grant-to`, `drop-grant-on`, `drop-privilege-comma` and `drop-close-paren`. One of the mutant's errors (the only one, where exactly one is expected):

- names the removed token in quotes, alone or at the start of a quoted phrase (`'THEN'`, `'USING <source>'`), case ignored; for `drop-join-on` the token is the `ON` before the removed condition;
- starts on a line of the mutant from the line of the cut to the line of the next token after it. The next token skips comments, and after a removed `)` the rest of a `)` run: removing one `)` of `))` gives the same text as removing the other, so either group may be the one left open.

The other operators remove a name, a value, a list or a pair of parentheses, and are checked by count only.

### 3.3 Known gaps

A mutant the analyzer does not report as §3.2 expects yet (no error, more errors than expected, or an error that does not name the removed token on its line) is listed in `KNOWN_GAPS` of `test/mutation.test.ts` as `<source>:<line>:<operator>` with a reason. `<source>` is the repository path of a sample or `<fixture file>#<case title>` of a fixture case; `<line>` counts from 1 within the sample or the case snippet. Several mutants may share a key (two sites of one operator on one line); an entry covers them all. The pass / known-failure semantics of §2.2 apply: an entry whose mutants all pass fails the suite until it is removed, and an unlisted mutant that fails fails it.

---

## 4. Renaming drill

Location: `test/name-drill.test.ts`, run by `npm test`. The `tokens` check (§1.2) asks the classifier which words are names, so it cannot see a name that the classifier misses. The drill knows the answer beforehand: it gives an identifier of a valid text the name of a keyword that is not reserved, such as `TYPE`, `DATE` or `KEY`, and the text means the same as before.

- **Sources:** the samples outside `samples/broken/` and the cases of §2, without texts that have an R or GraphScript routine.
- **Identifiers:** each word or variable of a source that is no catalog word, function or type. Words that are keywords but missing from the catalog (`MESSAGE_TEXT`, `HISTOGRAM`) are listed in the test.
- **Variants:** one per name for an identifier of a fixture case, one for an identifier of a sample, whose name is chosen in a fixed order. All occurrences of the identifier get the name, unless the text has that word already. A phrase of the grammar can take one name and leave another, so a single name would miss gaps.

A variant passes when:

1. every occurrence that the grammar scopes as a keyword has a semantic token other than `sqlKeyword`;
2. every other word has the same token as before the change, or no token where the grammar now scopes the word as a keyword (`SEARCH` before `KEY`).

Positions that the classifier leaves undecided are listed in `KNOWN_GAPS` of the test as `<source> <identifier>`, with the kind of statement. An entry that passes fails the test until it is removed. The second condition has no exceptions: a keyword that turns into a name is worse than a name that keeps the colour of a keyword.

---

## 5. Layout drill

Location: `test/helpers/layout-drill.ts` (sources, generators, checks), `test/layout-drill.test.ts` (run by `npm test`), `test/drill/layout-report.ts` (report, §5.6). The drill checks the layout: M1 and M2 know the right output beforehand, M3 reaches contexts that no fixture has, and L1–L5 (§1.1) hold for any output.

| Part | In `npm test` |
| :--- | :--- |
| M1 reflow, M2 embedding | enforced |
| M3 slot substitution | F1–F6 enforced on every input |
| L1–L5 layout invariants | enforced on the sources and the inputs of M3 (§5.5) |

Statements, blocks, clauses and parentheses are found on the lexer of §1.1, by an outline of the drill's own. The drill reads nothing of the formatter but its output.

### 5.1 Sources, profiles and seed

- **Sources:** the samples of §3.1 and every case of §2, with LF line ends.
- **Seed:** `DRILL_SEED`. The random choices of an input depend on the seed and the ID of the input only, so an input stays the same when others are added. A failure names both.
- **Profiles** (`DRILL_PROFILES`):

| Profile | Options |
| :--- | :--- |
| `default` | none |
| `narrow` | `maxLineLength: 40` |
| `all-lists` | `oneItemPerLine` with every list context |
| `leading-comma` | `commaPosition: leading` |
| `case-inline` | `caseLayout: inline` |
| `tabs` | `indentStyle: tabs` |
| `lower-case` | `keywordCase: lower` |

### 5.2 M1: reflow

The white space between code tokens is rewritten. The output must equal that of the source. Input ID: `M1/<variant>/<source>`.

| Variant | White space between two code tokens |
| :--- | :--- |
| `one-line` | one blank |
| `random-1`, `random-2` | blanks, a tab, or a line break with a random indent; a line break may also open after a `,` without white space |

Kept, because the formatter reads it (`sql-formatting.md` §2, §8, §9):

- a gap without white space, and that a gap has some (the space before `(`);
- blank lines;
- the number of line breaks before and after a comment, which decides if it is standalone or trailing;
- `hanasql-format off` regions, and an R or GraphScript routine from its `BEGIN` to the end of the line of its `END`. That line break decides where the `END` of the body is (`sql-formatting.md` §9.1).

### 5.3 M2: embedding

A statement is put into a block. The output must be the layout of the statement at the top level, shifted by the level of the block, between the lines of the block. Input ID: `M2/<block>/<source>@<line>`.

| Block | Level |
| :--- | :---: |
| `do-block`: `DO BEGIN ... END;` | 1 |
| `procedure`: the body of a procedure | 1 |
| `if-branch`: the `ELSE` branch of an `IF` in a `DO` block | 2 |
| `nested-block`: a `BEGIN ... END;` in a `DO` block | 2 |

- **Statements:** every statement of a source, also those inside its blocks. Left out: routine definitions, `DO` blocks, structured filters and headerless HDI roots `[HDI]`, which exist at the top level only, and statements that hold a verbatim region.
- **Profiles:** those of §5.1 with `maxLineLength: 0`, since a deeper line wraps earlier. `narrow` is then the same as `default` and is left out.
- **Lines that do not shift by the full level:**
  - the inner lines of a multi-line literal, and of a block comment whose lines do not start with `*`, are copied;
  - a `,` that starts a line at column 0 (a `WITH` list, `commaPosition: leading`) has no indent for its outdent of 2 columns (`sql-formatting.md` §4.4). In a block it has.

**Known gaps:** a statement that differs is listed in `KNOWN_GAPS` of the test as `<source>@<line>` with a reason. The `formatter` check does not run M2, so an `@todo formatter` marker (§2.2) cannot hold it. An entry that passes under a profile fails the test until it is removed.

### 5.4 M3: slot substitution

Each expression is put into each slot. The result has no `HANA-SYN-*` diagnostic, and F1–F6 (§1.1) hold under every profile of §5.1. Input ID: `M3/<slot>/<expression>/<fill>`.

| Item | Values |
| :--- | :--- |
| Expressions, value | `CASE`, nested `CASE`, scalar subquery, nested function calls, window function with `PARTITION BY` and `ORDER BY`, `\|\|` chain, `+` chain |
| Expressions, predicate | `EXISTS (SELECT ...)`, `IN (SELECT ...)`, long `IN` list |
| Slots | select item (single, first, middle, last); operand of `WHERE`, `HAVING` and `ON` before and after `AND` / `OR`; first and last item of `GROUP BY` and `ORDER BY` (`ASC`, `DESC`); `PARTITION BY` and `ORDER BY` of a window; first and last function argument; first and last `SET` item; assignment; query after `RETURN`; `IF` condition; `VALUES` item; operand of `ON` and `WHEN MATCHED AND`, and last `SET` item, of a `MERGE` |
| Fill `plain` | columns as operands |
| Fill `nested` | one operand is another expression in parentheses |

- The seed chooses the columns, the number of branches, items and operands, and the nested expression.
- A value in the slot of a predicate is compared (`<value> > 1`). A predicate in the slot of a value becomes `CASE WHEN <predicate> THEN 1 ELSE 0 END`.
- SAP HANA rejects some combinations for their meaning (a window function in `WHERE`). Their syntax is valid, and the layout depends on nothing else.
- A failure becomes a minimal case of §2 with `-- @todo formatter`.

### 5.5 L1–L5: layout invariants

`npm test` enforces L1–L5 (§1.1) under every profile of §5.1:

| Input | Test | Known failure |
| :--- | :--- | :--- |
| Every case of §2 | `test/conformance.test.ts`, as part of the `formatter` check | `-- @todo formatter` (§2.2) |
| Every sample of §3.1 | `test/layout-drill.test.ts` | none allowed |
| Every input of M3 | `test/layout-drill.test.ts` | none allowed |

A layout defect that is not fixed at once becomes a minimal case of §2 with `-- @todo formatter` and a reason. The checks themselves are tested on written layouts, right and wrong ones.

### 5.6 Report

```text
npm run drill:layout -- [--seed <n>] [--invariant <L1-L5>] [--profile <name>] [--limit <n>] [--show <input ID>]
```

- Prints the number of L1–L5 violations by invariant and profile, then the first ones of each with input ID, line and seed. `--limit 0` lists all.
- `--show` prints one source or M3 input with its output and violations under each profile. With `--seed` it gives the input of that seed.
- The known failures of the fixtures (§2.2) are listed too. A violation never changes the exit code. An unknown option value exits with 2.

---

## 6. Statement drill

Location: `test/helpers/statement-drill.ts` (parts, places, generator), `test/statement-drill.test.ts` (run by `npm test`), `test/drill/statement-report.ts` (report, §6.4). A clause that the analyzer reads in a `SELECT` statement may still be misread in a view, a cursor or a subquery, and the fixtures of §2 have each clause in a few statements only. The drill puts each valid part into every place that allows it. The input is valid by construction, so every syntax diagnostic on it is wrong.

The parts and places are written by hand from the syntax of the statements. The drill takes nothing from the analyzer but its diagnostics.

### 6.1 Parts and places

A place is a statement with `@` where the part goes, and a list of the needs that it allows. A part names its needs, and goes into a place that allows all of them.

| Group | Parts | Places |
| :--- | :--- | :--- |
| `query` | Forms of a query: modifiers, joins, grouping, ordering, set operators, `WITH` lists, `FOR UPDATE`, `FOR JSON`, hints | View, table, sequence, `INSERT`, `MERGE`, `EXPLAIN PLAN`, statement hint, export, privilege, subquery, set operand, table variable, cursor, routine, trigger, `IF`, loop, handler |
| `source` | Table references: aliases, time travel, partitions, samples, joins, parameters, functions, `UNNEST`, `JSON_TABLE`, hierarchies, table variables | `FROM` before each clause, table list, sides of a join, the same in other statements |
| `condition` | Predicates and their combinations | `WHERE`, `HAVING`, `ON`, `CASE`, `IF`, `WHILE`, `MERGE`, `EXPORT`, privileges |
| `value` | Literals, operators, functions with a syntax of their own, scalar subqueries | Select list, `GROUP BY`, `VALUES`, `SET`, `CALL`, assignment, declaration, window |
| `type` | Data types | Columns, parameters, variables, `CAST` |
| `statement` | Statements of a block | Body of each kind of block, branch, loop and handler |
| `name` | Each word of `sql-keywords.json` that is reserved on no platform | Tables, columns, aliases, variables, parameters, cursors, routines |
| `mixed` | Queries of random clauses, with random parts of the other groups | The places of `query` |

| Need | The part |
| :--- | :--- |
| `columns` | returns more than one column |
| `with`, `lock`, `document`, `suffix` | has a `WITH` list; ends with `FOR UPDATE` or `FOR SHARE LOCK`; with `FOR JSON` or `FOR XML`; with `WITH HINT` or `WITH COLLATION` |
| `script`, `block` | reads a variable of the block around it; holds a `BEGIN ... END` of its own |
| `definition`, `transaction`, `runtime`, `dynamic`, `leaves` | is a statement that a trigger or an autonomous transaction does not allow, or that nothing may follow (`syntax-rules.md` `HANA-SYN-028`, `HANA-SYN-029`) |

- The ID of an input is `<group>/<place>/<part>`. For `mixed`, the last segment is a number.
- Tables, columns and variables of the drill have lower-case names that are not reserved. A test checks this.
- The `CASE` statement (`CASE ... END CASE`) is a part and a place too, although only the data lake Relational Engine has it (`sql-sqlscript.md` §4): the analyzer reads it in every block.
- `AND`, `OR`, `THEN`, `DO`, `LIKE` and `LIKE_REGEXPR` are no names: the syntax takes them anywhere in a condition or a block.

### 6.2 Seed and line breaks

- Only `mixed` depends on the seed. `npm test` uses a fixed one, and a query is made from the seed and its ID, so a failure can be repeated alone.
- Each input is also checked with every word on a line of its own (`<ID>/lines`): the checks for a missing `;` or `,` read line breaks (`HANA-SYN-023`, `HANA-SYN-025`). The warning about an alias without `AS` on its own line is expected there. The inputs of `name` keep their lines, because a name such as `DELETE` at the start of a line may start a statement.

### 6.3 Known gaps

Inputs with a wrong diagnostic that is not fixed are listed in `KNOWN_GAPS` of the test, with the reason. An entry that passes, or that is no input, fails the test until it is removed. A defect that is fixed becomes a minimal case of §2.

One more test breaks a condition in every place of `condition` and expects a diagnostic, so a place that the analyzer skips does not look like one that passes. The filter of an association (`assoc[<condition>]`) is the only one that is skipped.

### 6.4 Report

```text
npm run drill:statements -- [--seed <n>] [--group <name>] [--limit <n>] [--show <input ID>]
```

- Prints the number of inputs and of inputs with a diagnostic by group, then the first ones of each group with ID, text and diagnostics. `--limit 0` lists all. Known gaps are included.
- `--show` prints one input with its diagnostics. With `--seed` it gives the input of that seed.
- A diagnostic never changes the exit code. An unknown option value exits with 2.
