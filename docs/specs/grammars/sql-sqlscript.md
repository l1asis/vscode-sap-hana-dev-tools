# SAP HANA SQL, SQLScript, Vector, Spatial, Graph, Hierarchy, Series & JSON Grammar Specification (`sql-sqlscript.md`)

> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "SAP HANA Cloud, SAP HANA Database SQL Reference Guide" … "Important Disclaimer for Features in SAP HANA"
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SAP HANA SQL Reference Guide for SAP HANA Platform" … "Important Disclaimer for Features in SAP HANA"
> Source: SAP HANA Cloud, SAP HANA SQLScript Reference (all topics)
> Source: SAP HANA SQLScript Reference for SAP HANA Platform (all topics)

## 1. File Extensions & Scope Name

| File Extension | Language ID | TextMate Scope Name | Platform | Description |
| :--- | :--- | :--- | :--- | :--- |
| `.sql`, `.hanasql` | `hanasql` | `source.hanasql` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | SAP HANA SQL and SQLScript scripts; Data Lake Relational Engine forms only as `SPEC_RULES.md` §2.D allows |
| `.hdbprocedure` | `hanasql` | `source.hanasql` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Stored procedure (`PROCEDURE ...` or headerless HDI body) |
| `.hdbfunction`, `.hdbtablefunction`, `.hdbscalarfunction` | `hanasql` | `source.hanasql` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Table or scalar User-Defined Function (`FUNCTION ...`) |
| `.hdbtrigger` | `hanasql` | `source.hanasql` | `[XSA]` `[HDI]` `[CLOUD]` | Database trigger (`TRIGGER ...`) |
| `.hdblibrary` | `hanasql` | `source.hanasql` | `[XSA]` `[HDI]` `[CLOUD]` | SQLScript shared or test library (`LIBRARY ...`) |
| `.hdbtable` (HDI DDL), `.hdbmigrationtable`, `.hdbvirtualtable` | `hanasql` | `source.hanasql` | `[XSA]` `[HDI]` `[CLOUD]` | HDI headerless `COLUMN TABLE`, `ROW TABLE`, `MIGRATION TABLE`, `VIRTUAL TABLE` DDL |
| `.hdbview` (HDI DDL), `.hdbresultcache` | `hanasql` | `source.hanasql` | `[XSA]` `[HDI]` `[CLOUD]` | HDI headerless `VIEW` and `RESULT CACHE` DDL |
| `.hdbsequence` (HDI DDL), `.hdbindex`, `.hdbfulltextindex`, `.hdbconstraint`, `.hdbstatistics` | `hanasql` | `source.hanasql` | `[XSA]` `[HDI]` `[CLOUD]` | HDI headerless `SEQUENCE`, `INDEX`, `FULLTEXT INDEX`, `CONSTRAINT`, `STATISTICS` DDL |
| `.hdbtabletype`, `.hdbstructuredprivilege`, `.hdbgraphworkspace`, `.hdbcollection`, `.hdbschedulerjob` | `hanasql` | `source.hanasql` | `[XSA]` `[HDI]` `[CLOUD]` | HDI `TYPE`, `STRUCTURED PRIVILEGE`, `GRAPH WORKSPACE`, `COLLECTION`, `SCHEDULER JOB` DDL |
| `.hdbcollectionindex`, `.hdbcollectionadjindex` | `hdbcollectionindex`, `hdbcollectionadjindex` | `source.hanasql` | `[CLOUD]` | Headerless Document Store collection index and adjacency index DDL (`HASH INDEX` / `BLOCK RANGE INDEX` / `ADJACENCY INDEX`) |
| `.hdbfabricvirtualtable` | `hdbfabricvirtualtable` | `source.hanasql` | `[CLOUD]` | Headerless Fabric Virtual Table shared replica DDL (`SHARED [SNAPSHOT] REPLICA [PAGE\|COLUMN LOADABLE] ON`) |
| `.hdbvirtualfunction`, `.hdbvirtualprocedure` | `hanasql` | `source.hanasql` | `[XSA]` `[HDI]` `[CLOUD]` | HDI Smart Data Integration virtual function and procedure DDL |
| `.hdbstructuredfilter` | `hdbstructuredfilter` | `source.hanasql` | `[HDI]` `[CLOUD]` | Headerless structured filter DDL (`STRUCTURED FILTER ... FOR SELECT ...`), plug-in `com.sap.hana.di.structuredfilter` (§4.11) |
| `.hdbremotetablereplica` | `hdbremotetablereplica` | `source.hanasql` | `[HDI]` `[CLOUD]` | Remote table replication, custom syntax `REMOTE TABLE REPLICA "<target>" ON "<virtual_table>"`, plug-in `com.sap.hana.di.remotetablereplica` (§4.11) |

Not SQL: `.hdbvirtualtableconfig` and `.hdbafllangprocedure` are JSON artifacts with their own grammars, and `.hdbsearchruleset` is XML (`docs/specs/grammars/hana-xml.md`).

---

## 2. Lexical Tokens

> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "New and Changed Features in 2021 for SAP HANA Cloud, SAP HANA Database SQL Reference Guide" … "Data Types"
> Source: SAP HANA Cloud, SAP HANA SQLScript Reference, "System Variables" … "::CURRENT_LINE_NUMBER"
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Introduction to SQL" § Comments, "Introduction to SQL" § Identifiers

| Token Class | Pattern / Delimiters | TextMate Scope | Platform | Notes |
| :--- | :--- | :--- | :--- | :--- |
| Line Comment | `--[^\r\n]*` | `comment.line.double-dash.hanasql` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | SQL `--` single-line comment. C-style `//` is **not** a SQL/SQLScript comment (the SQL Reference *Comments* section defines only `--` and `/* ... */`) and is reported as `HANA-SYN-005`. |
| Block Comment | `/\*[\s\S]*?\*/` | `comment.block.hanasql` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Multi-line comment |
| Single-Quoted String | `[nN]?'(?:[^']\|'')*'` | `string.quoted.single.hanasql` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | SQL string literal (`'...'` or Unicode `N'...'`) |
| Binary String Literal | `[xX]'[0-9A-Fa-f]*'` | `string.quoted.single.binary.hanasql` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Hexadecimal binary literal (`X'01AF'`) |
| Typed Date/Time Literal | `(?i)\b(?:DATE\|TIME\|TIMESTAMP)\s*'(?:[^']\|'')*'` | `string.quoted.single.datetime.hanasql` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | ANSI date/time/timestamp literal |
| Double-Quoted Identifier | `"(?:[^"]\|"")*"` | `variable.other.quoted-identifier.hanasql` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Case-sensitive delimited identifier (`"ns::Table"`, `"Col"`). In a defining or object position the name gets the entity scope of §3.4.4 instead |
| JSON Root Path Identifier | `\$"(?:[^"]\|"")*"` or `\$(\.[A-Za-z_]\w*)+` | `variable.other.json-path.hanasql` | `[XSA]` `[HDI]` `[CLOUD]` | JSON Document Store root specifier (`$"address"."city"`) |
| SQLScript System Variable | `::(?i:ROWCOUNT\|SQL_ERROR_CODE\|SQL_ERROR_MESSAGE\|CURRENT_LINE_NUMBER\|CURRENT_OBJECT_NAME\|CURRENT_OBJECT_SCHEMA)\b` | `variable.language.system.hanasql` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Built-in SQLScript `::` system variables |
| SQLScript Variable Reference | `:[A-Za-z_][A-Za-z0-9_$#]*` | `variable.other.sqlscript.hanasql` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Bound scalar, table, or array variable (`:lt_data`, `:lv_id`) |
| SQLScript Inlining Hint | `#\[(?i:INLINE\|NO_INLINE)\]` | `keyword.control.directive.pragma.hanasql` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Statement-level table variable inlining hint |
| SQLScript Pragma / Annotation | `@(?i:AnalyzerSuppress\|pushscope\|popscope\|Test\|TestSetUp\|TestTearDown\|TestSetUpTest\|TestTearDownTest\|TestSetUpConfig\|TestTearDownConfig\|TestSetUpLibrary\|TestTearDownLibrary\|TestClassification)\b` | `storage.type.annotation.pragma.hanasql` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | SQLScript compiler pragmas and `SQLSCRIPT_TEST` annotations |
| Numeric Literal | `\b(?:0[xX][0-9A-Fa-f]+\|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\b`, `\b\d+\.(?:[eE][+-]?\d+\b\|(?![\w."]))`, `(?<!\.)\.\d+(?:[eE][+-]?\d+)?\b` | `constant.numeric.hanasql` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Integer, decimal, float, or hex literal. The digits after the point are optional (`1.`, `1.E3`; SAP HANA SQLScript Reference for SAP HANA Platform, "Backus Naur Form Notation", `<exact_numeric_literal>`). The point does not belong to the number before a second point (`1..3`, a range), a letter or a `"`. A point before a digit starts a number (`.5`), also after a word and a space (`THEN .5`). The formatter and the analyzer read it as a separator when it stands right after a name, `)` or `]` |
| Assignment & Named Parameter Operators | `:=`, `=>` | `keyword.operator.assignment.hanasql` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | SQLScript assignment `:=` and named argument binding `=>` |
| Concatenation Operator | `\|\|` | `keyword.operator.concatenation.hanasql` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | String or array concatenation |
| Comparison & Arithmetic Operators | `<>`, `!=`, `<=`, `>=`, `=`, `<`, `>`, `\+`, `-`, `\*`, `/`, `%` | `keyword.operator.hanasql` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Relational and arithmetic operators (SQL Reference *Comparison Operators*: `=`, `>`, `<`, `>=`, `<=`, `!=`, `<>`; `~=` / `^=` are not supported) |
| Namespace / Library Member Accessor | `::`, `:` | `punctuation.separator.namespace.hanasql` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Repository/HDI object separator `::` and SQLScript library member separator `alias:member` |
| Cursor Attribute | `<cursor>::(?i:ISCLOSED\|NOTFOUND\|ROWCOUNT)` | `variable.language.system.hanasql` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Cursor state attributes (`c_cursor1::NOTFOUND`). Any other `<ident>::<ident>` name must be a delimited identifier (`"com.acme::tbl"`): undelimited identifiers contain only letters, digits, `_`, `#`, and `$`. |
| Punctuation | `(`, `)`, `[`, `]`, `{`, `}`, `,`, `;`, `.`, `..` | `punctuation.*.hanasql` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | `.` separates name parts (`schema.table.column`, `:tv.col`, `t.*`); `..` separates `FOR i IN a..b` range bounds. |

**Character Set & Token Separation** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` (enforced by `HANA-SYN-005`, `HANA-SYN-006`, `HANA-SYN-024`):

```text
valid_char     ::= letter | digit | whitespace | "_" | "#" | "$" | "'" | '"' | "(" | ")" | "[" | "]" | "{" | "}"
                 | "," | ";" | "." | ":" | "?" | "+" | "-" | "*" | "/" | "%" | "=" | "<" | ">"
                 | "!=" | "||" | "@" sqlscript_pragma_name
                 (* any other character outside string literals, quoted identifiers and comments is invalid,
                    e.g. "&", "|", "\", "`", "!", "~", "^", typographic quotes, arrows, dashes *)
delimiter_tok  ::= string_literal | quoted_identifier | punctuation | operator
                 | self_ending_number
self_ending_number ::= [ digits ] "." digits | digits "." digits exponent_mark digits
                 | ( digits [ "." [ digits ] ] | "." digits ) exponent_mark ( "+" | "-" ) digits
regular_tok    ::= identifier | keyword | any other numeric_literal
(* Adjacent regular_tok MUST be separated by whitespace or a comment: "123abc" is invalid, while "0x1F" is a
   hexadecimal literal. A delimiter_tok glued to a following identifier or literal ('s'AS, "T"alias, 1.5AS) is
   lexically legal but almost always a typo, so it is reported as a warning. *)
```

**A word right after a number** `[XSC]` `[XSA]` `[HDI]`: the guides don't say where a number ends. SAP HANA 2.0 SPS 08 (2.00.089.06) answers as below. No letter is a suffix of a number: the `f` of `SELECT 1.5f` is the alias of the column. `[CLOUD]` was not tried and is treated the same.

| Number | Example | Word right after it |
| :--- | :--- | :--- |
| With digits after the point | `1.5AS a`, `1.5f`, `.5f`, `1.5e2f` | accepted |
| With a signed exponent | `1e+2f`, `1.e-2f`, `.5e-2f` | accepted |
| Integer, also with an exponent without a sign, or hexadecimal | `1AS a`, `1f`, `1e2f`, `0x1Fx` | error 257 |
| With nothing after the point | `1.AS a`, `1.f`, `1.e2f` | error 257, or 260 where the word is read as the name of a column |

A quoted identifier is accepted right after each of these numbers except `1.` (`1"A"`, `1.5"A"`, `1e2"A"`). A string literal is not (`1.5'a'`, error 257). After `1.5`, a word that starts with `#`, `$` or a letter outside ASCII is error 257, with and without a space. `.5e2` is no number there (error 257, also alone), while `.5e+2` and `0.5e2` are; the extension accepts all three.

### 2.1 Letter Case in the Generated Patterns

VS Code compiles the regular expressions of a grammar when a line first needs them, and it stops coloring a line after 500 ms: the rest of the line keeps the last scope until the line is colored again. On a busy machine the first line of the first SQL file can reach that limit, so the patterns have to compile fast.

- **Letters are classes.** The generator writes its rules with `(?i)`, and `scripts/build-grammars.js` rewrites every generated grammar without it: `(?i)\bSET\b` becomes `\b[Ss][Ee][Tt]\b` (`scripts/lib/letter-case.js`). The engine folds the case of every string under `(?i)` when it compiles, which took over 90 % of the compile time. The length of a keyword list matters little: lists with shared prefixes (`AL(?:L|TER)`) compile no faster under `(?i)`.
- **Same matches.** Both forms match the same text in ASCII. Only `(?i)` also takes `ſ` for `S`, the Kelvin sign for `K` and `ß` for `SS`, which no keyword contains. The build fails on a construct that the rewrite does not know, such as a back reference.
- **Check:** `test/grammar-compile.test.ts` fails when a grammar contains `(?i)`, or when a short procedure compiles many more or much longer patterns than today. VS Code compiles a pattern again for each region that includes it, so a new `begin` / `end` rule with `$self` counts more than a new word. `npm run perf -- colors` measures the time.

---

## 3. Keywords & Built-ins

### 3.1 Official 88 SQL Reserved Words

> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "Data Types"
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Reserved Words"

```text
ALL, ALTER, AS, BEFORE, BEGIN, BOTH, CASE, CHAR, CONDITION, CONNECT, CROSS,
CUBE, CURRENT_CONNECTION, CURRENT_DATE, CURRENT_SCHEMA, CURRENT_TIME,
CURRENT_TIMESTAMP, CURRENT_TRANSACTION_ISOLATION_LEVEL, CURRENT_USER,
CURRENT_UTCDATE, CURRENT_UTCTIME, CURRENT_UTCTIMESTAMP, CURRVAL, CURSOR,
DECLARE, DISTINCT, ELSE, ELSEIF, END, EXCEPT, EXCEPTION, EXEC, FALSE, FOR,
FROM, FULL, GROUP, HAVING, IF, IN, INNER, INOUT, INTERSECT, INTO, IS, JOIN,
LATERAL, LEADING, LEFT, LIMIT, LOOP, MINUS, NATURAL, NCHAR, NEXTVAL, NULL,
ON, ORDER, OUT, PRIOR, RETURN, RETURNS, REVERSE, RIGHT, ROLLUP, ROWID,
SELECT, SESSION_USER, SET, SQL, START, SYSUUID, TABLESAMPLE, TOP, TRAILING,
TRUE, UNION, UNKNOWN, USING, UTCTIMESTAMP, VALUES, WHEN, WHERE, WHILE, WITH
```

*(Complete keyword catalog with categories, scopes, and platform tags is maintained in `docs/specs/catalogs/sql-keywords.json`. Complete built-in function and library catalog with signatures and return types is maintained in `docs/specs/catalogs/builtin-functions.json`.)*

**Functions without a reference chapter `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`:** The function groups also include functions that the references use or list without a chapter of their own. All are scoped only when followed by `(`:

- `support.function.conversion`: `TO_CHAR`, `TO_NCHAR` (SQL Reference, *Spatial Data Type Conversion*, explicit conversion list `TO_CHAR, TO_NCHAR, TO_VARCHAR, TO_NVARCHAR, TO_CLOB, TO_NCLOB, TO_BINARY, TO_VARBINARY`).
- `support.function.string`: `CHR` (`M_TOPOLOGY_TREE` example `'/index/' || CHR(1) || ...`).
- `support.function` (misc): `GET_NUM_SERVERS` (`PARTITION BY HASH (...) PARTITIONS { <num_partitions> | GET_NUM_SERVERS() }`).
- `support.function.sqlscript`: `RECORD_COUNT(<table_variable>)`, `IS_EMPTY(<table_variable>)` (SQLScript Reference, table variable operations).

### 3.2 Data Types Across Engines

> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "Binary Data Types" … "CONTAINS Predicate"
> Source: SAP HANA Cloud, SAP HANA Database Vector Engine Guide, "REAL_VECTOR and HALF_VECTOR Data Types"
> Source: SAP HANA Spatial Reference, "Support for ESRI Shapefiles" … "SpatialShapes Table"

| Category | Types | Platform |
| :--- | :--- | :--- |
| Datetime | `DATE`, `TIME`, `SECONDDATE`, `TIMESTAMP`, `UTCTIMESTAMP`, `DATS`, `TIMS` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| Numeric | `TINYINT`, `SMALLINT`, `INTEGER`, `INT`, `BIGINT`, `SMALLDECIMAL`, `DECIMAL`, `DEC`, `REAL`, `DOUBLE`, `FLOAT`, `NUMERIC`, `NUMBER` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| Character String | `VARCHAR`, `NVARCHAR`, `ALPHANUM` (`[XSC]` `[XSA]` `[HDI]`), `SHORTTEXT` (`[XSC]` `[XSA]` `[HDI]`), `CHAR`, `NCHAR`, `CLOB`, `NCLOB`, `TEXT` (`[XSC]` `[XSA]` `[HDI]`), `BINTEXT` (`[XSC]` `[XSA]` `[HDI]`), `STRING` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| Binary | `BINARY`, `VARBINARY`, `BLOB`, `RAW` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| Boolean | `BOOLEAN`, `BOOL` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| Document Store | `JSON` | `[CLOUD]` |
| Vector Engine | `REAL_VECTOR` (`REAL_VECTOR[(<n>)]`, `1..65000`), `HALF_VECTOR` (`HALF_VECTOR[(<n>)]`, `1..65000`) | `[CLOUD]` |
| Spatial | `ST_GEOMETRY`, `ST_POINT`, `ST_CURVE`, `ST_LINESTRING`, `ST_CIRCULARSTRING`, `ST_SURFACE`, `ST_POLYGON`, `ST_GEOMETRYCOLLECTION`, `ST_MULTIPOINT`, `ST_MULTICURVE`, `ST_MULTILINESTRING`, `ST_MULTISURFACE`, `ST_MULTIPOLYGON`, `ST_POINTZ`, `ST_POINTM`, `ST_POINTZM` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| SQLScript | `TABLE (...)`, `ROW (...)`, `ROW LIKE <type>`, `<type> ARRAY`, `CURSOR`, `CONDITION`, `SQLSCRIPT_STATEMENT_STATISTICS_TYPE`, `SQLSCRIPT_LOGGING_TABLE_TYPE` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| GraphScript (§3.4.1) | `GRAPH`, `VERTEX`, `EDGE`, `WEIGHTEDPATH<type>`, `MULTISET<type>`, `SEQUENCE<type>`, `MAP<key, value>` (`[CLOUD]`), `PRIORITYQUEUE<element, priority>` (`[CLOUD]`), and the scalar types above | `[XSA]` `[HDI]` `[CLOUD]` |

### 3.3 Built-In `SYS.SQLSCRIPT_*` Libraries

> Source: SAP HANA Cloud, SAP HANA SQLScript Reference, "Built-In Libraries" … "SQLSCRIPT_LOGGING_TABLE_TYPE"
> Source: SAP HANA Cloud, SAP HANA SQLScript Reference, "End-User Test Framework in SQLScript" … "Matchers for End-User Tests"
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Built-In Libraries" … "SQLSCRIPT_LOGGING_TABLE_TYPE"
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "End-User Test Framework in SQLScript" … "Matchers for End-User Tests"

| Library (`SYS.<name>`) | Public Members (Procedures, Functions, Constants) | Platform |
| :--- | :--- | :--- |
| `SQLSCRIPT_SYNC` | `SLEEP_SECONDS`, `WAKEUP_CONNECTION` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `SQLSCRIPT_STRING` | `SPLIT`, `SPLIT_TO_TABLE`, `SPLIT_TO_ARRAY`, `SPLIT_REGEXPR`, `SPLIT_REGEXPR_TO_TABLE`, `SPLIT_REGEXPR_TO_ARRAY`, `FORMAT`, `FORMAT_TO_TABLE`, `FORMAT_TO_ARRAY`, `TABLE_SUMMARY` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `SQLSCRIPT_PRINT` | `PRINT_LINE`, `PRINT_TABLE` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `SQLSCRIPT_LOGGING` | Constants: `LEVEL_FATAL`, `LEVEL_ERROR`, `LEVEL_WARNING`, `LEVEL_INFO`, `LEVEL_DEBUG`; Procedures: `CREATE_CONFIGURATION`, `DROP_CONFIGURATION`, `SET_OUTPUT_TABLE`, `SET_LEVEL`, `START_LOGGING`, `STOP_LOGGING`, `ADD_SQLSCRIPT_OBJECT`, `REMOVE_SQLSCRIPT_OBJECT`, `SET_FILTER`, `ADD_FILTER`, `REMOVE_FILTER`, `UNSET_FILTER`, `LOG` | `[XSA]` `[HDI]` `[CLOUD]` |
| `SQLSCRIPT_TEST` | `LIST_TESTS`, `LIST_CONFIGURATIONS`, `EXPECT_EQ`, `EXPECT_NE`, `EXPECT_GE`, `EXPECT_GT`, `EXPECT_LE`, `EXPECT_LT`, `EXPECT_NULL`, `EXPECT_TABLE_EQ`, `FAIL` (plus runner `SYS.SQLSCRIPT_RUN_TESTS_ON_ORIGINAL_DATA`) | `[XSA]` `[HDI]` `[CLOUD]` |

### 3.4 Context-Aware Keyword Scopes `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Reserved Words"
> Source: SAP HANA Cloud, SAP HANA Database Hierarchy Developer Guide, "HIERARCHY Generator Function" … "HIERARCHY_ANCESTORS_AGGREGATE Navigation Function"
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SELECT Statement (Data Manipulation)" § `<join_cardinality>`, § `<association_cardinality>`; SAP HANA Cloud, SAP HANA Database SQL Reference Guide, the same topic
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Sorted Table Variables" § Variable Declaration, § Procedure or Function Parameters; SAP HANA Cloud, SAP HANA SQLScript Reference, "Sorted Table Variables"

Only the 88 reserved words (§3.1) are keywords in every position. Non-reserved words such as `RANGE`, `DATA`, `FIRST`, `SOURCE` or `MATCHED` are valid unquoted column and table names, so `source.hanasql` scopes them only where they act as keywords. The word lists come from the catalog (`docs/specs/catalogs/sql-keywords.json`, `SPEC_RULES.md` §C.1). The phrases are in `scripts/lib/hanasql-grammar.js` (`CLAUSE_PHRASES`).

| Mechanism | Repository item | Scope | Applies to |
| :--- | :--- | :--- | :--- |
| Everywhere | `#logical-operators` | `keyword.other.logical.hanasql` | Role `word-operator` (`AND`, `OR`, `NOT`, `IN`, `IS`, `LIKE`, `BETWEEN`, `EXISTS`, `CONTAINS`, ...) |
| Everywhere | `#keywords` | `keyword.other.preposition.hanasql` | Role `preposition`: `TO`, `AT`, `OF` (`GRANT ... TO`, `RENAME ... TO`, `FROM 1 TO 2`, `AT LOCATION`, `INSTEAD OF`, `WHERE CURRENT OF`) |
| Region | `#hierarchy-call` | `keyword.other.clause.hanasql` | Roles `hierarchy-clause` and `hierarchy-option` inside `HIERARCHY*( ... )` (names: role `hierarchy-clause-function`). `#parens` balances nested `(...)`, so the region ends at the call's own `)`. Words may sit on different lines (`SIBLING` / `ORDER BY`) |
| Region | `#hint-list` | `support.constant.hint.hanasql` | Role `hint` (every hint of the "HINT Details" topics and the other guides, `sql-intellisense.md` §2.9) at the top level of the list after `HINT`: from the `(` that follows the word `HINT` (however `WITH HINT` / `STATEMENT HINT` is scoped) to its own `)`. Hint arguments in nested `(...)` keep the plain rules, and a hint name anywhere else is an identifier (`FROM RESULT_CACHE`, `SELECT hash_join`) |
| Region | `#text-mining-call` | `keyword.other.clause.hanasql` | Inside `TM_*( ... )` (function category `text-mining`, §4.15), up to the call's own `)`: `SEARCH [NEAREST NEIGHBORS]` before a name, a number or the end of the line, unless a word operator follows (`WHERE search IS NULL`), and `TERM` / `DOCUMENT` at the end of a line, so each clause may sit on its own line. A subquery in nested `(...)` keeps the plain rules |
| Region | `#table-function-call` | `keyword.other.clause.hanasql` | Inside `JSON_TABLE( ... )` and `XMLTABLE( ... )` (the name keeps its function scope), up to the call's own `)`, nested parentheses included: `COLUMNS`, `NESTED`, `PASSING`, and `XMLNAMESPACE` before `(` (§4.17) |
| Region | `#variable-cache` | `keyword.other.clause.hanasql` | From `VARIABLE CACHE` to `;`, `AS` or the end of the line: `ENABLE` / `DISABLE` after each variable (§4.17) |
| Region | `#graph-workspace-tables` | `keyword.other.clause.hanasql` | From the first `EDGE TABLE` / `VERTEX TABLE` of a graph workspace (§4.4) up to `;`, `)` or the end of a headerless `.hdbgraphworkspace`: `SOURCE`, `TARGET`, `KEY` (with `COLUMN` keeping `keyword.other.ddl`) and `LABEL` before `'`. The rule also takes the unquoted column name after the clause word and after each `,`, so `SOURCE COLUMN source TARGET COLUMN target` keeps both columns as identifiers. Words may sit on different lines |
| Region | `#graph-body` | `support.function.sqlscript.hanasql`, `storage.type.hanasql`, `constant.numeric.hanasql` | GraphScript built-ins named like SQL words (catalog category `graphscript-body`: `SOURCE`, `TARGET`, `GRAPH`, the type casts and `DATE` / `TIMESTAMP`, see §3.4.1) before `(`, GraphScript type names (role `graphscript-type`) in type position, and `BIGINT` literals (`10L`), from `LANGUAGE GRAPH` to the first `END` that is not `END TRAVERSE [ALL]`. `LANGUAGE` keeps `keyword.other.ddl`, `GRAPH` gets `support.constant.hanasql` as `SQLSCRIPT` does after `LANGUAGE`, and the closing `END` keeps `keyword.control.flow`. Outside the region the words keep their own scopes |
| Region | `#r-body` | `meta.embedded.block.r source.r` | From `LANGUAGE R` / `LANGUAGE RLANG` to the closing `END` (§3.4.2): the lines between `BEGIN` and that `END` are R and include `source.r`. `LANGUAGE`, `BEGIN` and `END` keep their scopes, `R` / `RLANG` get `support.constant.hanasql` as `SQLSCRIPT` does after `LANGUAGE` |
| Region and phrase | `#object-references`, `#from-list` | `entity.name.type.object.hanasql`, `entity.name.function.object.hanasql` | The name after `FROM`, `JOIN`, `INTO`, `UPDATE`, `CALL`, `RETURNS`, ... and a named table type in a declaration (§3.4.4). `#from-list` runs from `FROM` to the next clause on the same line |
| Phrase | `#clause-phrases` | `keyword.other.clause.hanasql` | A word next to a fixed neighbour, one regex on one line (table below). A phrase scopes its whole match unless it names captures: a neighbour that has its own scope keeps it (`UNIQUE BTREE`: `UNIQUE` stays `keyword.other.ddl`), and numbers keep `constant.numeric` |

**Word operators** use `keyword.other.logical.hanasql`, not `keyword.operator.logical.hanasql`. The default VS Code themes give `keyword.operator.*` the plain operator colour (the same as `=`), so stacked `WHERE ... AND ... AND ...` conditions looked unhighlighted. `keyword.operator.wordlike` is coloured by Dark+ and Light+ but not by High Contrast Dark. `keyword.other.*` gets the keyword colour in all ten default themes (Dark / Light Modern, Dark+ / Light+, Dark / Light VS, High Contrast Dark / Light, 2026 Dark / Light).

**Clause phrases** (`(?i)`; the whole match is scoped unless noted):

| Context | Phrases |
| :--- | :--- |
| Partitioning | `[SUB]PARTITION BY RANGE\|HASH\|ROUNDROBIN`, `RANGE\|HASH\|ROUNDROBIN` before `(` |
| Window frame | `ROWS\|RANGE` before `BETWEEN\|UNBOUNDED\|CURRENT\|<digit>`, `UNBOUNDED PRECEDING\|FOLLOWING`, `<n> PRECEDING\|FOLLOWING` (`<n>` keeps `constant.numeric`), `CURRENT ROW` |
| Null ordering | `NULLS FIRST\|LAST`, `IGNORE\|RESPECT NULLS` |
| Hints | `WITH HINT`, `STATEMENT HINT`, `HINT` before `(`, `STATEMENT` before `HINT\|HASH` |
| `MERGE` | `WHEN [NOT] MATCHED` |
| Triggers | `BEFORE\|AFTER INSERT\|UPDATE\|DELETE`, `INSTEAD OF`, `FOR EACH ROW\|STATEMENT`, `REFERENCING NEW\|OLD ROW\|TABLE` |
| Dynamic SQL | `EXEC[UTE] IMMEDIATE`, `IMMEDIATE` before `;` |
| Transactions, routines | `ISOLATION LEVEL`, `READ ONLY\|WRITE\|COMMITTED\|UNCOMMITTED`, `READS\|MODIFIES SQL DATA`, `HEADER\|DDL ONLY` |
| Table data | `WITH [NO] DATA` (not before `(` or `AS`: a CTE named `data`), `IMPORT\|EXPORT DATA`, `[VALID] FOR DATA DEPENDENCY`, `DELETE\|PRESERVE ROWS` |
| Cursors | `WITH\|WITHOUT HOLD` (not before `(` or `AS`: a CTE named `hold`) |
| Predicates | `ESCAPE` before `'` |
| Join cardinalities | `MANY\|ONE\|EXACT ONE` on both sides of `TO`, before `[CASE] JOIN` (`LEFT OUTER MANY TO ONE JOIN`, `WITH ASSOCIATIONS (MANY TO ONE JOIN ...)`, `t:a[b > 1 USING ONE TO MANY JOIN]`); `TO` keeps `keyword.other.preposition`. Not `RENAME TABLE one TO many` |
| Regular expression functions | `AFTER` before `'` or `:<name>` (`LOCATE_REGEXPR(AFTER '[0-9]+' IN s)`; `docs/specs/diagnostics/syntax-rules.md`, `HANA-SYN-023` *Clause-Syntax Function Exclusions*) |
| Import | `SKIP FIRST`, `FIRST ROW` |
| Sequences | `INCREMENT BY`, `RESET BY`, `NO CYCLE\|MINVALUE\|MAXVALUE`, `MINVALUE\|MAXVALUE` before a number |
| `NO` option | `NO` before a word that is not a `non-alias` or `word-operator` word (`NO PRIMARY KEY`, `NO FORCE_FIRST_PASSWORD_CHANGE`, but not `no FROM`, `no IS NULL`) |
| Administration | `WITH RECONFIGURE`, `SERIES TABLE` |
| Column attributes, table options (§4.12) | `FUZZY SEARCH INDEX\|MODE`, `SEARCH MODE`, `AUDIT READ\|NONE`, `DEFAULT LOADABLE`, `MEMORY THRESHOLD`, `CLIENTSIDE ENCRYPTION`, `NUMA NODE`, `PERSISTENT MEMORY [ON\|OFF\|DEFAULT [IMMEDIATE\|DEFERRED]]`, `[ENABLE\|DISABLE\|WITH] SCHEMA FLEXIBILITY` and its options `[NO] RECLAIM` and `AUTO DATA TYPE PROMOTION`, `THRESHOLD` before a number, `IMMEDIATE\|DEFERRED\|ENFORCED\|VALIDATED` right after `)` (`NUMA NODE ('1') IMMEDIATE`, `REFERENCES p (a) ENFORCED`) |
| Fulltext options (§4.12) | `SEARCH ONLY\|TEXT ANALYSIS` before `ON\|OFF`, `FAST PREPROCESS`, `ASYNC\|ASYNCHRONOUS FLUSH [QUEUE]`, `EVERY <n> MINUTES`, `AFTER <n> DOCUMENTS` (`<n>` keeps `constant.numeric`), `LANGUAGE DETECTION`, `DETECTION` before `(`, `MIME TYPE`, `PHRASE INDEX RATIO`, `TOKEN SEPARATORS`, `CONFIGURATION` before `'`, `PHRASE CHECK FACTOR` (`SCORE()` / `CONTAINS()` option) |
| Sorted table variables | `SEARCH KEY`, after the type of a table variable or table parameter: `DECLARE lt TABLE (...) SEARCH KEY (id)`, `IN it tt_orders SEARCH KEY (id)` |
| Index types (§4.12) | `UNIQUE\|KEY [CP]BTREE` (only the index type is scoped), `[CP]BTREE` before `INDEX` or `(`, `INVERTED HASH\|VALUE\|INDIVIDUAL` |
| Referential constraints (§4.12) | `NOT ENFORCED\|VALIDATED`, `ENFORCED` before `[NOT] VALIDATED\|INITIALLY`, `INITIALLY IMMEDIATE\|DEFERRED`, `CONSTRAINT <name> ENFORCED\|VALIDATED` (`ALTER CONSTRAINT fk ENFORCED`; `CONSTRAINT` keeps `keyword.other.ddl`) |
| Dynamic range partitions (§4.12) | `OTHERS [NO] DYNAMIC`, `NO DYNAMIC`, `DYNAMIC` before `BIDIRECTIONAL\|DECREASING\|INCREASING\|THRESHOLD\|INTERVAL\|DISTANCE`, each optionally followed by the direction and `THRESHOLD\|INTERVAL\|DISTANCE` (`<dynamic_range_property>`) |
| User groups (§4.13) | `SET PARAMETER` before `'` (not `UPDATE t SET parameter = 1`), `CLEAR PARAMETER`, `ENABLE\|DISABLE PARAMETER SET`, `ENABLE\|DISABLE CONNECT RESTRICTION\|CLIENT CONNECT\|USER ADMIN`, `CONNECT RESTRICTION`, `APPLICATION ALLOW\|DENY`, `IP\|AUTHENTICATION\|APPLICATION` before `(` or `'` |
| `EXPLAIN PLAN` (§4.13) | `EXPLAIN [RECOMPILED] PLAN [SET STATEMENT_NAME]`, `SQL PLAN CACHE ENTRY [<n> VARIANT]` |
| Anonymization views (§4.14) | `WITH ANONYMIZATION`, `ALGORITHM` before `'`, `ANONYMIZATION` before `;` or the line end |
| Full-text search (§4.15) | `EXACT\|FUZZY\|LINGUISTIC` before `(`, `)`, `;` or a `SCORE` option keyword, `WEIGHT` before `(`, `FULLTEXT` before `(ON\|OFF\|AUTOMATIC)`, `TEXT MINING [CONFIGURATION [OVERLAY]]` before `ON\|OFF` or `'` |
| Text mining functions (§4.15) | `TERM\|DOCUMENT` before `'` (and `DOCUMENT IN FULLTEXT`), `SEARCH [NEAREST NEIGHBORS]` before `<column> FROM`, `DEFAULT` or a number, `WITH TERM TYPE`, `PRINCIPAL COMPONENTS`; inside a `TM_*` call also the forms of region `#text-mining-call` |
| Administration, security, import / export (§4.17) | The phrases of the §4.17 table: import and export options, backup and recovery, users and providers, result caches, replicas, tenant databases, `ALTER SYSTEM` statements, table and function clauses, grants |
| Remote sources, virtual tables, role groups (§4.16) | `ADAPTER <name>`, `[WITH] CREDENTIAL TYPE`, `LOCATION DPSERVER|AGENT [GROUP]`, `REMOTE SOURCE|SUBSCRIPTION|PROPERTY`, `WITH REMOTE`, `PROPERTY` before `'`, file formats after `AS `, `WITH SCHEMA CHANGES`, `TARGET TABLE|TASK`, `FOR GRANTS ON TENANT OBJECTS|TO TENANT USERS`, `USING GROUP`, `[UN]SET ROLEGROUP`, `WORKLOAD CLASS|MAPPING`, hint `REMOTE` |

**Limits:** a phrase does not match across a line break (`NULLS` at the end of one line, `LAST` on the next); the semantic tokens of §3.4.6 scope its words there. The exceptions are the regions, and the `SERIES (` and `FILE <name> '...'` forms of §4.17 that open a line. Anywhere else, a bare `range`, `data`, `first`, `source` or `no` stays unscoped. A phrase that ends at `;` (`ALTER AUDIT POLICY p ENABLE;`, `ALTER REMOTE SUBSCRIPTION s RESET;`, `DROP TRIGGER t ONLINE;`) also scopes a column of that name right before `;` (`... ORDER BY enable;`), like `IMMEDIATE` before `;`. A word that is scoped everywhere but not reserved (`TYPE`, `KEY`, `DATE`) has the keyword scope in a name position too. The semantic tokens of §3.4.6 give both the colour of a name.

**Catalog words of these phrases** (role `clause-word`, so the conformance check measures them): `ALLOW`, `ANALYSIS`, `BTREE`, `CPBTREE`, `DEFERRED`, `DENY`, `DETECTION`, `ENFORCED`, `FLEXIBILITY`, `HOLD`, `INITIALLY`, `INVERTED`, `MANY`, `MIME`, `ONE`, `PHRASE`, `PREPROCESS`, `RATIO`, `RECOMPILED`, `THRESHOLD`, `VALIDATED`. Left out on purpose:

- `STATEMENT_NAME` is a column of `EXPLAIN_PLAN_TABLE` and `EXPLAIN_CALL_PLANS`, and the reference code uses it as one in most blocks (`WHERE statement_name = 'x'`). The `EXPLAIN ... PLAN SET STATEMENT_NAME` phrase highlights it; as a catalog keyword it would turn those identifiers into conformance findings.
- Words that only occur inside the phrases above (`SEPARATORS`, `FLUSH`, `QUEUE`, `MINUTES`, `DOCUMENTS`, `NODE`, `MODE`, `VARIANT`, `CLIENT`, `ADMIN`, `PARAMETER`, `OTHERS`, `IP`, `AUTHENTICATION`, `BIDIRECTIONAL`, `DECREASING`, `INCREASING`, `INDIVIDUAL`) are highlighted there but not cataloged, so they get no hover. `RANDOM` / `DETERMINISTIC` after `CLIENTSIDE ENCRYPTION ... WITH <key>` stay unscoped: the key name in between has no fixed shape.

#### 3.4.1 GraphScript Bodies `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA Cloud, SAP HANA Database Property Graph Engine Reference, "Integration into the SAP HANA Environment"; "Language Fundamentals" § Definition Statements; "Graph Primitives"; "Basic Graph Operations" § Constructors; "Basic Edge Operations" § SOURCE, § TARGET; "Container Types and Operations"; "MAP"; "PRIORITYQUEUE"; "Typed Literals" § Numeric Literals; "Type Casts"; "Date and Time Functions" § DATE, § TIMESTAMP; "Graph Traversal Statements"
> Source: SAP HANA Graph Reference, "Language Fundamentals"; "Graph Primitives"; "Basic Graph Operations" § Constructors; "Container Types and Operations"; "Typed Literals"; "Type Casts"; "Time Functions" § TIMESTAMP

A procedure, table function or anonymous block with `LANGUAGE GRAPH` has a GraphScript body: the `BEGIN ... END` after the header. GraphScript blocks use braces (`IF (...) { ... }`, `FOREACH e IN EDGES(:g) { ... }`), so the body has no nested `BEGIN` or `CASE`. Its only other `END` is the traversal statement `END TRAVERSE [ALL]`. The body therefore ends at the first `END` not followed by `TRAVERSE`.

Some GraphScript built-ins share their name with an SQL word that is also followed by `(` in plain SQL, so a global function rule would scope `HIERARCHY(SOURCE (SELECT ...))` or the column type `NVARCHAR(10)` as a call. They are cataloged in category `graphscript-body` and scoped only by `#graph-body`:

| Name | GraphScript form | Clash in plain SQL |
| :--- | :--- | :--- |
| `SOURCE`, `TARGET` | edge accessors, `SOURCE(<edge>)` → `VERTEX` | `HIERARCHY(SOURCE (...))`, graph workspace clauses, column names |
| `GRAPH` | graph constructor, `GRAPH([<schema>,] <workspace>)` or from edge and vertex table variables | `CREATE GRAPH WORKSPACE`, `LANGUAGE GRAPH` |
| `INTEGER`, `BIGINT`, `DOUBLE`, `VARCHAR`, `NVARCHAR` | type casts with one argument (SAP HANA Graph Reference) | data types (`NVARCHAR(10)`) |
| `DATE`, `TIMESTAMP` | `DATE(<string>)` `[CLOUD]`, `TIMESTAMP(<string>)` | data types, typed literals |
| `TO_BOOLEAN`, `TO_INTEGER`, `TO_BIGINT`, `TO_DOUBLE`, `TO_NVARCHAR`, `TO_TIMESTAMP`, `TO_DATE` | type casts with an optional default value `[CLOUD]` | SQL conversion functions of the same name, with other arguments |

The SAP HANA Cloud reference documents the casts only as `TO_*` functions, but its graph algorithm examples still call `INTEGER(...)` and `DOUBLE(...)`. The bare casts keep the platform tags of the SAP HANA Graph Reference, which documents them.

**Declarations.** A GraphScript definition statement starts with its type: `<type> <name> [= <expr>];`, or the constructor form `<type> <name>(<args>);` (`VERTEX v(:g, 1);`, `MAP<VERTEX, DOUBLE> m(:g, 1024L);`). The graph and container types are `GRAPH`, `VERTEX`, `EDGE`, `WEIGHTEDPATH<INT | BIGINT | DOUBLE>`, `MULTISET<element>` and `SEQUENCE<element>` (both may nest), and `[CLOUD]` `MAP<key, value>` and `PRIORITYQUEUE<vertex_or_edge, priority>`. Inside `#graph-body` these words (catalog role `graphscript-type`, no scope of its own) are `storage.type.hanasql` when a name, `<`, `,` or `>` follows. Before `(` they stay calls: `VERTEX(:g, 1)` and `EDGE(:g, 1)` are global GraphScript functions, `GRAPH("S", "W")` the `graphscript-body` constructor. In a traversal hook header (`ON VISIT VERTEX (VERTEX v, BIGINT lvl) { ... }`, `ON VISIT EDGE (EDGE e) { ... }`, `ON EXIT VERTEX (VERTEX v) { ... }`) the `VERTEX` / `EDGE` after `VISIT` or `EXIT` belongs to the hook keyword and gets the scope of `VISIT` (`keyword.control.sqlscript.hanasql`), not the call scope; the parameter types are types. In `WITH TEMPORARY ATTRIBUTES (VERTEX INTEGER cost = 1)` the leading `VERTEX` / `EDGE` is a type too. Outside the region `SEQUENCE` keeps its DDL scope, `VERTEX` / `EDGE` stay graph workspace clause words, and `map`, `multiset` are identifiers.

**Literals.** A `BIGINT` literal is an integer with the suffix `L` (`123L`). Inside `#graph-body` it is one `constant.numeric.hanasql` token; elsewhere `L` is no SQL literal suffix.

#### 3.4.2 R Bodies `[XSC]` `[XSA]` `[HDI]`

> Source: SAP HANA R Integration Guide (2.0 SPS 08), "R Integration with SAP HANA"

A procedure with `LANGUAGE R` or `LANGUAGE RLANG` has an R body: SAP HANA passes the code between `BEGIN` and `END` to the R environment. `#r-body` starts at the language clause, so the header before `BEGIN` keeps its SQL scopes. After `BEGIN` it opens an embedded region with content scope `meta.embedded.block.r source.r` and the patterns of `source.r`, the R grammar that VS Code ships. Without that grammar the body still gets `source.r`, so R words are never scoped as SQL keywords and a quote in an R `#` comment never opens an SQL string.

The embedded region ends before the first line that starts with `END` (any case, after blanks) and holds nothing after it but blanks, `;` or a SQL comment. These are the formatter's closing `END` candidates (`docs/specs/artifacts/sql-formatting.md` §9.1) without the third condition, since a grammar cannot see that the R line before continues an expression (`y <- x +` followed by a line `end`). A grammar also reads one line at a time, so it takes the first candidate where the formatter prefers the first one followed by `;`: an R line `end` inside the body ends the highlighted region there. Only highlighting differs; the formatter keeps the body. `#r-body` then ends at that `END`. The semantic tokens of §3.4.3 highlight the rest of the body as R.

The region also ends at the formatter's inline `END` (§9.1 of `sql-formatting.md`), so a routine written on one line (`LANGUAGE RLANG AS BEGIN result <- input1; END;`) leaves the statements after it in SQL. The region ends before a `;` when the rest of the line is that `;`, blanks, `END`, blanks, `;`, and blanks or a SQL comment. That `;` then keeps the SQL scopes. An empty body on the line of `BEGIN` (`BEGIN END;`) ends right after `BEGIN` (a fixed-length lookbehind on `BEGIN`). The final `END` of a one-line headerless HDI root has no `;`, and a grammar cannot see that the text ends after it, so that `END` stays in the R region. Nothing follows it that could be scoped wrongly. The end is a lookahead at the `;`, so it does not depend on how the R grammar splits the line, and it wins a tie with the R grammar's own `;` rule. A `;` inside an R string or comment never ends the region, because the R grammar consumes the string or comment first.

#### 3.4.3 Semantic Tokens for R Bodies `[XSC]` `[XSA]` `[HDI]`

> Source: https://code.visualstudio.com/api/language-extensions/semantic-highlight-guide (VS Code 1.75): § Semantic token provider, § Semantic token classification, § Enablement of semantic highlighting, § Semantic token scope map
> Source: https://github.com/microsoft/vscode/blob/f8bb386a48f7/extensions/r/syntaxes/r.tmLanguage.json (VS Code R grammar, f8bb386a48f7): repository § brackets, § function-calls, § comments, § strings, § keywords, § constants, § operators
> Source: `docs/specs/artifacts/sql-formatting.md` §9.1 (closing `END` of an R body)

The grammar (§3.4.2) can end the R region before the formatter's closing `END`. The semantic tokens provider of §3.4.5 highlights the part of the body after that point as R. It adds no tokens where the grammar and the formatter agree, so the R grammar's own scopes stay in charge there.

**Body.** The provider reads the R body spans from the formatter tokenizer (`foreignBodySpans` in `src/formatter/tokenizer.ts`, the spans with language `r`). GraphScript bodies get no tokens: the grammar and the formatter both end them at the first `END` that is not `END TRAVERSE`.

**Where the grammar ends the region.** The provider repeats the end rule of §3.4.2 inside each span, over the R lexemes of the formatter (`#` comments, `"..."` / `'...'` strings with `\` escapes, raw strings, backquoted names). VS Code's R grammar matches `(`, `[`, `[[`, `{` and a call `name(` as nested begin / end rules, and TextMate tries a parent rule's end only outside nested rules. So the region can end only at bracket depth 0, outside strings:

- at the start of a line that matches `^[ \t]*END\b[ \t]*(?:;|--|/\*|$)` (any case);
- at a `;` followed by blanks, `END`, blanks, `;`, and blanks or a SQL comment up to the end of the line.

If the first such point lies inside the span, the grammar and the formatter disagree from there to the end of the span. Otherwise the provider adds nothing for that span. This covers an R line `end` (an auto-printed variable) before the routine's `END;`, an `end` that continues an R expression (`y <- x +` then `end`), and an R line `end` before the bare final `END` of a headerless HDI routine.

**Tokens.** From that point to the end of the span the provider lexes R and emits one token per lexeme. A string or comment that spans lines gives one token per line, because VS Code semantic tokens cannot span lines. Blanks get no token. The token types are the extension's own, declared under `contributes.semanticTokenTypes` without a super type, so a theme's rules for the standard types do not apply to them. `contributes.semanticTokenScopes` maps each type, for each SQL language, to the scope that VS Code's R grammar gives the lexeme:

| Token type | Lexeme | Scope |
| :--- | :--- | :--- |
| `rComment` | `#` to the end of the line | `comment.line.number-sign.r` |
| `rString` | `"..."`, `'...'`, raw strings `r"(...)"` | `string.quoted.double.r` |
| `rNumber` | `1`, `1.5e3`, `0x1F`, `2L`, `1i`, `.5` | `constant.numeric.float.decimal.r` |
| `rConstant` | `TRUE`, `FALSE`, `NULL`, `NA`, `NA_integer_`, `NA_real_`, `NA_complex_`, `NA_character_`, `Inf`, `NaN` | `constant.language.r` |
| `rKeyword` | `if`, `else`, `for`, `while`, `repeat`, `break`, `next`, `function`, `return`, `in` | `keyword.control.r` |
| `rOperator` | `<-`, `<<-`, `->`, `->>`, `=`, `==`, `!=`, `<=`, `>=`, `<`, `>`, `+`, `-`, `*`, `/`, `^`, `&`, `&&`, `\|`, `\|\|`, `!`, `~`, `$`, `@`, `:`, `::`, `:::`, `\|>`, `?`, `%...%` | `keyword.operator.r` |
| `rFunction` | a name before `(` | `meta.function-call.r` |
| `rCode` | other names, backquoted names, brackets, `,`, `;` | `meta.embedded.block.r` |

`rCode` maps to the content scope of the R region (§3.4.2). The default themes give `meta.embedded` the editor's text colour, so an R name that the SQL grammar scoped as a keyword (`end`, `top`) loses the keyword colour.

**Enablement.** VS Code applies semantic tokens when `editor.semanticHighlighting.enabled` is `true`, or when it is `configuredByTheme` (the default) and the colour theme sets `semanticHighlighting`. The default themes set it. With a theme that does not, the setting can be turned on for the SQL languages only (`"[hdbprocedure]": { "editor.semanticHighlighting.enabled": true }`). The extension does not change the setting.

**Limits.**

- The grammar keeps the SQL scopes of the text after the span. A `'` in the R code after the point where the grammar ends the region opens a SQL string in the grammar. Inside the span the tokens hide it, but when the string is still open at the span's end, the `END` and the statements after it keep the string scope.
- A theme without a rule for `meta.embedded` keeps the SQL colour of an `rCode` token: the token has no style of its own then.
- The opposite case, an R region that runs past the formatter's `END`, needs a `;` inside an open bracket (`c(1,` then `2; END;`). That is not valid R, so the provider ignores it.

#### 3.4.4 Object References `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SELECT Statement (Data Manipulation)" § Syntax Elements; "INSERT Statement (Data Manipulation)"; "UPSERT Statement (Data Manipulation)"; "REPLACE Statement (Data Manipulation)"; "MERGE INTO Statement (Data Manipulation)"; "UPDATE Statement (Data Manipulation)"; "DELETE Statement (Data Manipulation)"; "TRUNCATE TABLE Statement (Data Manipulation)"; "CREATE TABLE Statement (Data Definition)" § Syntax Elements; "CALL Statement (Procedural)"; "REVOKE Statement (Access Control)"; "IMPORT FROM Statement (Data Import Export)" § Syntax Elements
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "CREATE FUNCTION" § Syntax Elements; "Procedure Parameters"; "Table Variable Type Definition" § Signature; "Table Types"

`#entity-definitions` gives the name a statement defines the scope `entity.name.type.hanasql`: `CREATE [OR REPLACE] [COLUMN | ROW | ...] TABLE | VIEW | PROCEDURE | FUNCTION | ... <name>`, and the HDI artifact headers without `CREATE` (`COLUMN TABLE "app::orders"`, `PROCEDURE "app::book"`). `TO` before a word is no name: `GRANT CREATE SCHEMA TO u`. `#object-references` scopes the names that a statement refers to, so a table looks the same whether it is written `orders`, `s.orders` or `"S"."app::orders"`:

| Position | Example | Scope |
| :--- | :--- | :--- |
| After `FROM`, and after each `,` of a `FROM` list on the same line | `FROM s.orders o, "S"."app::items" i` | `entity.name.type.object.hanasql` |
| After `JOIN` (every join form: `[INNER \| LEFT [OUTER] \| RIGHT \| FULL \| CROSS \| NATURAL] JOIN`, `MANY TO ONE JOIN`, ...) | `LEFT OUTER JOIN sales.customers c` | `entity.name.type.object.hanasql` |
| After `INSERT INTO`, `UPSERT`, `MERGE INTO` and the `USING` of `MERGE INTO`; after `REPLACE` where a statement starts (start of the line, after `;`, `BEGIN`, `THEN`, `ELSE` or `DO`) | `MERGE INTO t AS a USING s.src b` | `entity.name.type.object.hanasql` |
| After `UPDATE` (not after `FOR`, `ON`, `OF`, `THEN`, `BEFORE`, `AFTER`, `SYSTEM` or `,`) | `UPDATE "S"."T" SET a = 1` | `entity.name.type.object.hanasql` |
| After `TRUNCATE TABLE`, `REFERENCES`, and the `LIKE` of a table definition | `CREATE TABLE c2 LIKE s.c WITH DATA` | `entity.name.type.object.hanasql` |
| A table function: a name before `(` after `FROM`, a `FROM` list `,` or `JOIN` | `FROM tf_open(:d) x` | `entity.name.function.object.hanasql` |
| After `CALL` | `CALL "app::book"(1)` | `entity.name.function.object.hanasql` |
| A named table type (§4.1b): after `RETURNS`; after `DECLARE <var> [, <var> ...] [CONSTANT]`; after `IN`, `OUT` or `INOUT <param>`, when the mode starts the line or follows `(` or `,` | `RETURNS tt_order`, `DECLARE lt "app::tt_order";`, `OUT et s.tt_lines` | `entity.name.type.object.hanasql` |

The name is a sequence of parts, unquoted (`[A-Za-z_#$][\w#$]*`) or quoted (`"..."`), joined by `.` and an optional `::` (`s.t`, `"S"."app::t"`, `app.pkg::t`). The whole name gets one scope, like the defined name of `#entity-definitions`. The `.object` suffix lets a theme colour references apart from definitions; without a rule for it, a reference takes the colour of `entity.name.type` or `entity.name.function`. The keyword before the name keeps the scope the plain rules give it: its capture is tokenized again with the keyword rules.

**What keeps its scope.**

- A name in any other position: a column, an alias (`AS o`, `o`), a parameter or variable name. A quoted one keeps `variable.other.quoted-identifier.hanasql`.
- A word of the catalog roles that the grammar scopes everywhere (`reserved`, `control-flow`, `dml`, `ddl`, `preposition`, `word-operator`, `literal`, `system-value`, `type`, `system-variable`, `sqlscript-keyword`), unquoted and not followed by `.`: `FROM LATERAL (...)`, `DECLARE lv INT`, `DECLARE lt TABLE (...)`, `DECLARE c CURSOR`, `DECLARE EXIT HANDLER`, `RETURNS NVARCHAR(10)`, `FOR UPDATE NOWAIT`, `ON UPDATE CASCADE`. `PUBLIC.DUMMY` is a name.
- A built-in SQLScript object named `SQLSCRIPT_*`, optionally qualified by `SYS` (`FROM SQLSCRIPT_ANALYZER_RULES`, `DECLARE lt SYS.SQLSCRIPT_LOGGING_TABLE_TYPE`), which keeps `support.class.library.hanasql`.
- A built-in function of the catalog (`builtin-functions.json`), optionally qualified by `SYS`, before `(` or at the end of the line: `FROM HIERARCHY(...)`, `FROM SERIES_GENERATE_INTEGER(...)`, `FROM JSON_TABLE(...)`, `FROM SYS.VALIDATE_USERGROUP_CONNECT_RESTRICTION(...)`. After `CALL` a catalog procedure keeps its function scope with or without `(` (`CALL SYS.ANALYZE_SQLSCRIPT_DEFINITION(...)`).
- A table variable (`FROM :lt`), a subquery (`FROM (SELECT ...)`), a library member (`CALL lib:book(1)`) and `CALL DATABASE PROCEDURE` of a virtual procedure.
- A named table type is never followed by `(`: `DECLARE m MAP(INT, INT)` keeps the plain scopes. `RETURNS <name>` followed by `,`, a data type or a further name lists the return parameters of a scalar function (`RETURNS r INT, q NVARCHAR(10)`), not a table type.
- `FROM` before an operand: inside `EXTRACT(...)`, `TRIM(...)` and the `*_REGEXPR(...)` functions (`#from-operand-call`: the catalog functions with `FROM` in their argument syntax, except the hierarchy and text mining functions), at the top level of a hierarchy function (`DISTANCE FROM`, `VALID FROM`), in a `REVOKE` statement up to `;` or the end of the line (`REVOKE SELECT ON t FROM u1, u2`: grantees), and after `IMPORT`, `DISTINCT` (`IS DISTINCT FROM`) or `VALID` (`VALID FROM NOW`). Inside a hierarchy function `JOIN <name>` is a relation and `JOIN` keeps its clause scope; `SEARCH <column> FROM <table>` of a text mining function is a relation.
- `REPLACE` of an import option (`WITH REPLACE`, `... 'c' REPLACE THREADS 10`), `CREATE OR REPLACE`, the function `REPLACE(...)`, and a name followed by a number. `UPDATE` of `ALTER SYSTEM UPDATE ...` and `JOIN` of `CLEAR COLUMN JOIN DATA STATISTICS`.
- GraphScript bodies (§3.4.1) name no SQL objects: inside `#graph-body` the words above keep their plain scopes. R bodies (§3.4.2) are R.
- The embedded SQL of XS Classic key-value strings (`.hdbview`, `.hdbsequence`) includes only the keyword rules, so its names keep their scopes.

**`FROM` list.** `#from-list` runs from `FROM` to the next `;` or `)`, the next clause word (`WHERE`, `GROUP`, `HAVING`, `ORDER`, `UNION`, `EXCEPT`, `INTERSECT`, `MINUS`, `LIMIT`, `OFFSET`, `FOR`, `WITH`, `INTO`, `WHEN`, `THEN`, `SET`, `VALUES`, `SELECT`, `DO`) or the end of the line. It scopes the name right after `FROM` and the first name after each `,` at its own parenthesis level: the arguments of a table function and a subquery are balanced by `#parens`, so their commas start no item.

**Limits.** A rule sees one line, like the clause phrases:

- A name on the line after its keyword (`FROM`, then `orders` on the next line) stays unscoped, and so does a `FROM` list item after a line break.
- A parameter without a mode (`CREATE FUNCTION f (it tt_orders)`) stays unscoped: `(<name> <name>` also opens a select list with an alias.
- A `REPLACE` statement that does not start where the table above says, and a `REVOKE` whose `FROM` is on a later line, are not recognized.
- The object kind (table, view, synonym, table type) and whether the object exists are not known to the grammar.

The semantic tokens of §3.4.7 cover the names after a line break, the parameters without a mode and the object kinds.

#### 3.4.5 Semantic Tokens `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: https://code.visualstudio.com/api/language-extensions/semantic-highlight-guide (VS Code 1.75): § Semantic token provider, § Semantic token classification, § Semantic token scope map
> Source: https://github.com/microsoft/vscode/blob/b282b1ac7d9a/src/vs/editor/contrib/semanticTokens/common/getSemanticTokens.ts (VS Code, b282b1ac7d9a): § getDocumentSemanticTokensProviders, § getDocumentSemanticTokens
> Source: https://github.com/microsoft/vscode/blob/b282b1ac7d9a/src/vs/workbench/api/common/extHostLanguageFeatures.ts (VS Code, b282b1ac7d9a): § DocumentSemanticTokensAdapter
> Source: https://github.com/microsoft/vscode/blob/b282b1ac7d9a/src/vs/platform/theme/common/tokenClassificationRegistry.ts (VS Code, b282b1ac7d9a): § createDefaultTokenClassificationRegistry
> Source: https://github.com/microsoft/vscode/blob/b282b1ac7d9a/src/vs/workbench/services/themes/common/colorThemeData.ts (VS Code, b282b1ac7d9a): § resolveScopes

The grammar reads one line at a time and knows no declarations. Semantic tokens add what follows from the whole statement: the local symbols of a routine (this section), names that are no keywords and keywords of a split phrase (§3.4.6), and the kinds of database objects (§3.4.7). The grammar stays the base layer. Hover code blocks, injections, and editors without semantic highlighting (§3.4.3 *Enablement*) show the grammar alone, so it keeps its full coverage and its own tests.

**One provider.** VS Code asks the providers of the best matching selector and takes the first result; it never merges two. The provider of §3.4.3 therefore gives all tokens, for every language whose grammar is `source.hanasql` or includes it. A Classic key-value artifact (`schema = "S";`) gets none `[XSC]`.

**Precedence.** A semantic token replaces the colour that the grammar gives its characters. Tokens never overlap. A word takes the first of these that applies:

1. the R code of §3.4.3 (no other token lies in an R or GraphScript body);
2. a local symbol;
3. a database object (§3.4.7);
4. a name that the grammar scopes as a keyword (§3.4.6);
5. a keyword of a split phrase (§3.4.6).

Every other word keeps the grammar's colour. The definition of an object (`CREATE TABLE orders`) gets no token, since the grammar scopes it.

**Local symbols.** The symbols come from the SQLScript resolver (`docs/specs/diagnostics/sql-intellisense.md` §8). Only definite occurrences get a token: a bare name inside a SQL statement may be a column of the same name (§8.3 there, row 10), so it keeps the grammar's colour, and so does a placeholder in a dynamic SQL string (row 11). A token covers the `:` prefix and the double quotes.

| Symbol | Token type | Scope |
| :--- | :--- | :--- |
| Parameter, scalar return value, parameter of a cursor | `parameter` | VS Code's `variable.parameter` |
| Variable, loop variable, library variable, transition row of a trigger | `variable` | VS Code's `variable.other.readwrite`, the scope of `:lv` in the grammar |
| Constant (`DECLARE c CONSTANT INT = 1`, `PUBLIC VARIABLE c CONSTANT INT = 1`) | `variable` with `readonly` | VS Code's `variable.other.constant` |
| Table variable: implicit, a transition table of a trigger, or declared with `TABLE (...)`, `TABLE LIKE` or a named table type. A type name of §3.2 without catalog role `type` (role `unlisted-type`: `STRING`, `BOOL`, ...) is a scalar type | `sqlTableVariable` | `variable.other.readwrite.table.hanasql` |
| Cursor | `sqlCursor` | `variable.other.readwrite.cursor.hanasql` |
| Condition | `sqlCondition` | `variable.other.readwrite.condition.hanasql` |

`parameter` and `variable` are VS Code's own types, so a theme that styles the variables of other languages styles those of SQLScript the same way. The three types that other languages do not have are the extension's, with the super type `variable`: a theme rule for `variable` applies to them, and a rule of the user can set them apart. The types of §3.4.6 and §3.4.7 have no super type, because they stand for scopes of the grammar and must look like them.

Modifiers: `declaration` on the declaring name, `modification` on a write (an assignment target, `INTO`, an argument of `CALL`), `readonly` on a constant, `defaultLibrary` on an object of the system catalog (§3.4.7).

**Updates.** VS Code asks again after a pause in typing that grows with the time the last answer took, and its extension host sends only the difference to the window. The provider therefore always computes the whole document. It shares the symbol table with the diagnostics of the same text (`sqlScriptSymbolsOf`). A change of the workspace index (§3.4.7) asks for new tokens too.

#### 3.4.6 Names and Keywords `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Reserved Words"
> Source: §3.4 (the phrases and the words scoped everywhere), §3.4.4 (object references)
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE VIEW Statement (Data Definition)" § `<with_association_clause>`; SAP HANA Cloud, SAP HANA Database SQL Reference Guide, the same topic

Most keywords of SAP HANA are not reserved. `TYPE`, `KEY`, `DATE`, `COMMENT` or `LANGUAGE` is a valid column name, and the grammar scopes such a word wherever it stands. `src/analyzer/sql-names.ts` reads the statements and tells where a word is certain to be a name. It makes one pass over the tokens and keeps the clause of each parenthesis level, so line breaks do not matter and an incomplete statement is read as far as it goes. The lines of a `HANA_CLOUD` macro (§4.18) are left out, and the code of both branches is read one after the other.

**Name positions.** A word that is not reserved (§3.1) and no function without parentheses is a name at these places:

| Position | Example (the name) |
| :--- | :--- |
| A part of a qualified name, unless `(` follows the last part; the name before `.*`, `.(` or a library member | `t.`**`type`**, **`data`**`.orders`, **`type`**`.*`, **`lib`**`:f()` |
| An operand of a select list, `WHERE`, `HAVING`, `ON`, `GROUP BY`, `ORDER BY`, `PARTITION BY` of a window, `SET` or `VALUES`, between two tokens that only an operand can stand between (the test of `HANA-LINT-415`, `docs/specs/diagnostics/type-rules.md` §16) | `SELECT `**`date`**`, n`, `WHERE `**`type`**` = 1` |
| The argument of `CAST`, of a user-defined function, and of a built-in function outside a query; a filter or an index in `[...]`; an item of `GROUPING SETS`, `ROLLUP` or `CUBE`, also after their options (`BEST`, `WITH TOTAL`, `STRUCTURED RESULT`, `PREFIX`) | `RANGE (YEAR(`**`date`**`))`, `t[`**`type`**` < 5]` |
| The columns that a search function names after `IN`, alone or in a list with search options | `SCORE('x' IN `**`content`**` EXACT)`, `GROUP_SCORE('x' IN (`**`text`**` FUZZY MINIMAL SCORE 0.7))` |
| An alias of a select item, a table reference or a `WITH` query, with or without `AS` | `SUM(n) AS `**`key`**, `FROM t `**`source`**` WHERE` |
| An item of a column list: `INSERT INTO t (...)`, the elements of `TABLE (...)`, `PRIMARY KEY (...)`, `UNIQUE (...)`, `HASH (...)`, `RANGE (...)`, `USING (...)`, `ROW (...)`, `COLUMNS (...)` of `JSON_TABLE`, `PERIOD FOR ... (...)`, `MASK (...)`, `LEVELS (...)`, `PRELOAD (...)`, `ADD \| ALTER \| DROP (...)`, `:lt.(...)`, `LOAD t (...)`, the first argument of `:lt.SEARCH(...)`, the partitions of `DROP PARTITION WITH NAME (...)`, the columns of an index (not those of an `ADJACENCY INDEX`, which have a keyword before each path), of each table of `STATISTICS ON`, a view (and its parameters) or a `WITH` query | `CREATE TABLE t (`**`date`**` DATE)` |
| A column or parameter of `WITH ANNOTATIONS (...)`; a column of `XMLTABLE` after its `COLUMNS`; a key of a JSON object in `{...}` | `COLUMN `**`key`**` SET 'a' = 'b'`, `COLUMNS `**`date`**` DATE PATH 'd'`, `VALUES ({`**`type`**`: 1})` |
| An association that `WITH ASSOCIATIONS (...)` passes on, with its qualifier, and its alias | `WITH ASSOCIATIONS (o.`**`key`**` AS `**`type`**`)` |
| The label of an argument; the label of a block or loop and its repetition after `END`, `END LOOP`, `END FOR` or `END WHILE` | `SET (`**`LOCATION`**` => 'worker')`, **`load`**`: BEGIN` |
| The object of `ALTER`, `DROP`, `RENAME ... TO`, `SET SCHEMA` and `COMMENT ON`, when its kind is one of catalog role `drop-name-noun`, `CLASS`, `DATABASE`, `EXCHANGER`, `FILTER`, `MAPPING`, `POLICY`, `PROVIDER`, `SOURCE` or `WORKSPACE`; a constraint; a library variable or routine. A keyword counts as the name only when the end, `(`, `,` or a word that follows a name comes next (`DROP TABLE type;`, not `CREATE TABLE TYPE t`). After `DECLARE`, such a kind is the variable itself, and its type is no name (`DECLARE user VARCHAR(20)`) | `DROP TABLE `**`type`**`;`, `ALTER TABLE `**`key`**` ADD (...)` |
| The users and roles after `TO` and `FROM` of `GRANT` and `REVOKE`, and the object after their `ON` | `GRANT SELECT ON t TO `**`user`** |
| The names of administration statements and options in the list below | `GRANT `**`key`**` TO u`, `FOR SAML PROVIDER `**`text`** |
| The mapper, the group and the reducer of `MAP_REDUCE`, the mapper of `MAP_MERGE` | `MAP_REDUCE(t, `**`type`**`(t.a) GROUP BY b AS `**`key`**`, r(key.b, key))` |
| The transition row or table of a trigger; the cursor of `WHERE CURRENT OF`; the targets of `SELECT ... INTO` | `REFERENCING NEW ROW `**`key`** |
| A database object (§3.4.7), an argument of `CALL` that is a name alone, a local symbol (§3.4.5) | `CALL p (`**`result`**`)` |

The block of an `SQL FUNCTION` (§4.1b) is a table reference. The reader keeps the clauses of the query around it from its `BEGIN` to the matching `END` and goes on with them there, so the word after `END` or `END AS` is an alias (`END AS `**`type`**` WHERE`) under the same conditions as after a table name. `WHERE`, `ORDER BY`, a set operator or `FOR UPDATE` after the `END` stays a keyword.

**Administration statements and options.** The words before these names leave no other reading. `TO`, `DEFAULT` and the `LEVEL` of an audit policy stay keywords there.

| Statement | Names |
| :--- | :--- |
| `GRANT` and `REVOKE` without `ON` | Each item that is one name: a role. The privileges `EXPORT` and `IMPORT` are none, and neither is a privilege of several words (`ROLE ADMIN`) |
| `GRANT \| REVOKE \| ALTER \| DROP \| CREATE STRUCTURED PRIVILEGE` | The privilege. The same words as an audited action, or before `CHECK`, announce no name |
| `FOR { JWT \| LDAP \| SAML \| X509 } PROVIDER`, `CONDITION PROVIDER`, `COLUMN PROVIDER` | The provider or the procedure |
| `[ON] REMOTE SOURCE`, `AT <source>.'<path>'` | The remote source |
| `CONNECT RESTRICTION` | The restrictions, in a list with or without parentheses. An item that starts with `IP`, `AUTHENTICATION` or `APPLICATION` and its values has no name |
| `SET ROLEGROUP`, `SET USERGROUP`, `DEFAULT \| ON \| SET \| MATCH SCHEMA`, `OWNED BY`, `CREATE SCHEMA SYNONYM s FOR`, `CONNECT ... PASSWORD` | The group, the schema or the user |
| `ALTER SYSTEM ... USER`; `PLACEMENT (...)` and `UNSET (...)` of `ALTER SYSTEM ALTER TABLE PLACEMENT` | The users; the parameters without a value |
| `BACKUP ... FOR`, `RECOVER ... FOR` | The database |
| `FOR SELECT ON` of a structured filter, privilege or column mask | The objects |
| `TABLE GROUP g ... ADD \| REMOVE \| MATCH TABLE`, `REFRESH VIEW`, `LOAD`, `UNLOAD` | The tables or the view. `LOAD TABLE t` is a statement of the data lake Relational Engine |
| `CLIENTSIDE ENCRYPTION ON WITH` | The column encryption key |
| `WITH HINT (ROUTE_BY(...), ROUTE_BY_CARDINALITY(...))` | The tables |
| `WITH DEFAULT FILTER` of an association | The operands of its condition |

> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "GRANT Statement (Access Control)", "ALTER USER Statement (Access Control)", "CREATE USERGROUP Statement (Access Control)", "ALTER USERGROUP Statement (Access Control)", "CREATE STRUCTURED FILTER Statement (Data Definition)", "CREATE STRUCTURED PRIVILEGE Statement (Access Control)", "CREATE STRUCTURED COLUMN MASK Statement (Data Definition)", "CREATE TABLE GROUP Statement (Data Definition)", "ALTER TABLE GROUP Statement (Data Definition)", "REFRESH STATISTICS Statement (Data Definition)", "LOAD Statement (Data Manipulation)", "UNLOAD Statement (Data Manipulation)" § Syntax
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE SCHEMA Statement (Data Definition)", "CREATE SCHEMA SYNONYM Statement (Data Definition)", "CONNECT Statement (Session Management)", "ALTER SYSTEM {START|STOP|SAVE|CLEAR} KERNEL PROFILER Statement (System Management)", "ALTER SYSTEM ALTER TABLE PLACEMENT Statement (System Management)", "BACKUP DATA Statement (Backup and Recovery)", "RECOVER DATABASE Statement (Backup and Recovery)", "SELECT Statement (Data Manipulation)" § Syntax
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Map Reduce Operator", "Map Merge Operator", "Search in Table Variables"

**`CASE JOIN`.** Its `CASE` is no expression (`docs/specs/diagnostics/syntax-rules.md` `HANA-SYN-025` item 7): the operands of the `WHEN` and `ON` conditions and the names after `RETURN` are columns, the name after the `FROM` of each branch is a table reference (§3.4.7), and the word after `END` or `END AS` is an alias under the same conditions as after a table name.

**Association lists.** Each `,` of `WITH ASSOCIATIONS (...)` starts another association, not another table reference as in a `FROM` list. An association names a database object only after `JOIN`, so the `MANY`, `TO` and `ONE` before it are keywords in every association of the list, and an association without `JOIN` names no table.

Every other word stays undecided: it is a keyword, or a name at a place that the tables do not list. A table type named like a built-in type (`IN it_rows date`) is that type. The renaming drill (`docs/specs/diagnostics/conformance-harness.md` §4) measures how many names stay undecided and lists those of the samples and fixtures.

**Tokens.**

| Token type | Word | Scope |
| :--- | :--- | :--- |
| `sqlName` | A word in a name position that the grammar scopes as a keyword: one it scopes everywhere, or one that a clause phrase takes on this line (`... ORDER BY enable;`) | `meta.embedded.block.hanasql`, then `variable.other.column.hanasql` |
| `sqlKeyword` | A word in no name position that a clause phrase takes once the lines of the statement are joined, but not on its own line (`NULLS` / `LAST`, `ROWS` / `BETWEEN`, `SERIES` / `(`). A comment between the words counts as a line break | `keyword.other.clause.hanasql` |

The default themes give `meta.embedded` the editor's text colour, the colour of a column that is no keyword. With a theme without a rule for it, VS Code tries the second scope.

The phrases are those of §3.4: `npm run build:grammars` writes `#clause-phrases` and `#statements` of the grammar to `src/sql/clause-phrases.ts` as JavaScript regular expressions, without the forms that only open or end a line. A phrase is searched up to eight tokens before and after a word, never past a `;`.

**Limits.**

- The hint names of `WITH HINT` before a `(` on the next line keep the grammar's plain scope.
- A hint, hierarchy or text mining word that the grammar scopes inside the parentheses of its region keeps that scope in a name position there, unless it is one of the words scoped everywhere.
- The colours of the tokens follow those of the grammar after a moment, so a corrected word changes its colour once.

#### 3.4.7 Database Objects `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: §3.4.4 (the positions and their sources); `docs/specs/diagnostics/workspace-index.md` §3 (names), §6.1 (object positions)

A reference to a database object gets a token at the positions of §3.4.4, also when a line break or a comment stands between the keyword and the name, or between the items of a `FROM` list. The token covers the whole name, one token per line. A comment inside the name leaves one token per part. These positions are added, which the grammar cannot decide:

- the table of an index, statistics or fulltext index (`INDEX i ON t (a)`), of a trigger (`AFTER INSERT ON t FOR EACH ROW`) and of a table privilege (`GRANT SELECT ON t TO u`);
- the named table type of a parameter without a mode (`CREATE FUNCTION f (it tt_orders)`) and of every other declaration that the resolver reads, `TABLE LIKE` and `ROW LIKE` included;
- the target of `CREATE SYNONYM s FOR t`, the tables of `SERIES TABLE t`, `EDGE TABLE t`, `VERTEX TABLE t`, `MERGE DELTA OF t` and `SOURCE t` of a hierarchy function;
- the sequence of `<sequence>.NEXTVAL` and `.CURRVAL`;
- the library of `USING <library> AS <alias>;`.

The positions after `UPDATE`, `UPSERT` and `REPLACE` need the start of a statement. That is the start of the text, after a `;`, after a word that opens a list of statements (`BEGIN`, `THEN`, `ELSE`, `DO`, `LOOP`), after the options of a block (`BEGIN PARALLEL EXECUTION`, `BEGIN SEQUENTIAL EXECUTION`, `BEGIN AUTONOMOUS TRANSACTION`), after the conditions of a handler (`DECLARE EXIT HANDLER FOR SQLEXCEPTION UPDATE t SET ...`) and after an annotation (`@AnalyzerSuppress('...')`).

The reader also tells what the statement does with a table reference: `write` for the table that `INSERT INTO`, `UPDATE`, `DELETE`, `MERGE INTO`, `UPSERT`, `REPLACE` or `TRUNCATE TABLE` changes, `read` for the others of a query and for the source of a `MERGE` or a hierarchy function, and nothing where a statement only names the table (`LOCK TABLE t`, `REFERENCES t`). The workspace index reads it (`docs/specs/diagnostics/workspace-index.md` §2.14); the tokens do not.

The workspace schema index gives the kind of the object, after synonyms:

| Token type | Object | Position | Scope |
| :--- | :--- | :--- | :--- |
| `sqlTable` | Table | relation, table type | `entity.name.type.object.table.hanasql` |
| `sqlView` | View, calculation view; with `defaultLibrary` a system view | relation, table type | `entity.name.type.object.view.hanasql` |
| `sqlTableType` | Table type | table type | `entity.name.type.object.table-type.hanasql` |
| `sqlFunction` | Function, with `RETURNS TABLE (...)` or a named table type | a name before `(` in a table reference | `entity.name.function.object.function.hanasql` |
| `sqlProcedure` | Procedure | `CALL` | `entity.name.function.object.procedure.hanasql` |
| `sqlLibrary` | Library | `USING` | `entity.name.type.object.library.hanasql` |
| `sqlSequence` | Sequence | before `.NEXTVAL`, `.CURRVAL` | `entity.name.type.object.sequence.hanasql` |
| `sqlObject` | A name that the index does not resolve to an object that the position takes | every position but the next row | `entity.name.type.object.hanasql` |
| `sqlRoutine` | The same | `CALL`, a name before `(` in a table reference | `entity.name.function.object.hanasql` |

Each scope extends the scope of the grammar, so the default colours stay the same and a rule of a theme or a user tells the kinds apart:

```json
"editor.semanticTokenColorCustomizations": {
  "rules": { "sqlView": { "italic": true }, "sqlObject": { "underline": true } }
}
```

- A name before `(` in a table reference may also be a view with input parameters (`FROM cv ('PLACEHOLDER' = ...)`): the index decides.
- `sqlObject` is no finding. The object may live in another container, schema or the catalog, the index may be off (`hanasql.sql.workspaceIndex`), and the name of a `WITH` query is never looked up.
- A built-in object keeps the grammar's scope: a procedure of `builtin-functions.json` after `CALL`, a function of it after `FROM`, and the `SQLSCRIPT_*` libraries, types and views (§3.4.4). `CALL` calls no function, so the name of a built-in function after it is a procedure of the user (`CALL log(1)`), which the grammar scopes as a function. So do a library member (`lib:member(...)`) and the table types in the header of an R or GraphScript routine, which the resolver does not read.

### 3.5 Syntax Notation (`source.hanasql-syntax`) `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

The syntax lines of the catalogs (`sql-intellisense.md` §2.10) are SQL with a notation of their own. The language `hanasql-syntax` has no files; it colors these lines on the cards (`sql-intellisense.md` §2.14). It has to be in `package.json` with its ID as an alias, so *Change Language Mode* lists it, too.

| Notation | Scope | Where |
| :--- | :--- | :--- |
| `<name>`: `<`, a letter or digit, then anything but `<`, `>` and a line end, up to `>` | `variable.parameter.placeholder.hanasql-syntax` | everywhere except in comments, also in strings and quoted names (`'<value>'`, `"<schema>"`) |
| `[ ]`, `{ }`, `...`, a single `\|` | `punctuation.definition.notation.hanasql-syntax` | outside comments, strings and quoted names; `\|\|` stays the operator |
| a lower-case word: the name of a parameter, or a word of a return type (`-> type of <expression>`) | none | as for `[ ]` |
| any other text | the scopes of `source.hanasql` | |
| an upper-case word to which `source.hanasql` gives no scope | `keyword.other.clause.hanasql`; `support.function.hanasql` for a function: directly before `(`, at the start of a line or after `.` | outside comments, strings, quoted names and placeholders |

The last rule is needed because `source.hanasql` colors a word that can also be a name only in its phrases (§3.4.1), and the notation splits them: `AFTER INSERT` is `{ BEFORE | AFTER } <event>` here. In a syntax line an upper-case word is a part of the syntax, with two exceptions that stay without a scope: a word before or after `.` (`SYS.<table>`), and a parameter or column name before its type (`IN VALUE NVARCHAR(5000)`, `TABLE (RESULT NVARCHAR(5000))`).

All rules are injections of the grammar, so that they also hold inside the regions of `source.hanasql`, such as parentheses. The rule for the words has the lowest priority: where a rule of `source.hanasql` matches at the same place, that one wins.

---

## 4. Formal EBNF Grammar

### 4.1 SQLScript Procedures, Functions, Libraries & Imperative Constructs

> Source: SAP HANA Cloud, SAP HANA SQLScript Reference, "Logic Container" … "Matchers for End-User Tests"
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "User-Defined Libraries" (CREATE / ALTER PROCEDURE, CREATE / ALTER FUNCTION)
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE PROCEDURE Statement (Procedural)" (`READS SQL DATA WITH RESULT VIEW`)
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "CREATE TRIGGER Statement (Data Definition)"
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE VIEW Statement (Data Definition)" § Examples (`header_decl`)
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "CREATE VIEW Statement (Data Definition)" § Examples (`header_decl`)
> Source: SAP HANA Security Guide for SAP HANA Platform, "Examples: Securing Views Using SQL-Based Analytic Privileges" § Example 1: Secure a Column View Using an SQL-Based Analytic Privilege with a Fixed Filter Clause (`header_decl`, cursor)
> Source: SAP HANA Administration Guide for SAP HANA Platform, "Retrieve Statistics from a Remote Source" § SAP HANA (`header_decl`, cursor)
> Source: SAP HANA Developer Guide, "Custom Exits for OData Write Requests" (`header_decl` in a repository `.procedure` body)
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "CREATE PROCEDURE" § Syntax Elements (`<param_type>`, `<proc_cursor>`, `<proc_open>`, `<proc_fetch>`, `<proc_close>`); "Any Table Type Parameter"
> Source: SAP HANA Cloud, Data Lake SQL Reference for Data Lake Relational Engine, "BEGIN … END Statement for Data Lake Relational Engine" § Syntax (`label`)
> Source: SAP HANA Cloud, Data Lake SQL Reference for Data Lake Relational Engine, "LOOP Statement for Data Lake Relational Engine" § Syntax, "FOR Clause for Data Lake Relational Engine" § Syntax (`label` of a loop)
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "SQLScript Pragmas" § Syntax, § Limitations (`single_pragma`)

Header clauses `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` are accepted in any order before `AS` by the consuming header parser (`src/analyzer/sql-header.ts`); the canonical order below is enforced only where `HANA-SYN-028` says so (`RETURNS` first on functions). Block modifiers (`SEQUENTIAL EXECUTION`, `PARALLEL EXECUTION`, `AUTONOMOUS TRANSACTION`) belong after `BEGIN`, never in the header. Every token from the header start through `AS` -> `{ using_library_decl }` -> `{ header_decl }` -> `BEGIN` (or `HEADER ONLY`) must be consumed by these productions (`HANA-SYN-040`).

The declaration section `{ header_decl }` between `AS` and `BEGIN` `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` is not in the `CREATE PROCEDURE` / `CREATE FUNCTION` syntax of the SQLScript Reference, which shows only `AS { BEGIN ... END | HEADER ONLY }`. SAP's own examples in the SQL Reference (Platform and Cloud), the Security, Administration and Developer Guides use it, written without `DECLARE`. The section declares variables and cursors whose scope is the routine body, as a `proc_decl` at the top of the root `BEGIN` would. `DECLARE` is accepted there too, because no guide says whether it is allowed. Exception handlers (`DECLARE EXIT | CONTINUE HANDLER`) are not part of the section.

```ebnf
(* 1. Procedure Definition (Catalog DDL & HDI Headerless .hdbprocedure) *)
procedure_stmt ::=
    [ "CREATE" [ "OR" "REPLACE" ] | "ALTER" ] "PROCEDURE" object_name
    [ "(" [ proc_param { "," proc_param } ] ")" ]
    [ "LANGUAGE" ( "SQLSCRIPT" | "GRAPH" | "R" | "RLANG" | "AFLLANG" ) ]
    [ "SQL" "SECURITY" ( "DEFINER" | "INVOKER" ) ]
    [ "DEFAULT" "SCHEMA" schema_name ]
    [ "READS" "SQL" "DATA" [ "WITH" "RESULT" "VIEW" view_name ] ]
    [ variable_cache_clause ]
    [ "DETERMINISTIC" ]
    [ "WITH" "ENCRYPTION" ]
    [ "AUTOCOMMIT" "DDL" ( "ON" | "OFF" ) ]
    "AS"
    { using_library_decl }
    { header_decl }
    ( proc_block | "HEADER" "ONLY" ) ;

alter_routine_mgmt ::=                                   (* option-only / management forms, no body *)
    "ALTER" ( "PROCEDURE" | "FUNCTION" ) object_name
    ( "RECOMPILE" ... | "ENCRYPTION" "ON" | ( "ADD" | "DROP" ) variable_cache_clause
    | [ "NO" ] "STRUCTURED" "FILTER" "CHECK" ) ";" ;

proc_param ::=
    { single_pragma } [ "IN" | "OUT" | "INOUT" ] identifier param_type
    [ "DEFAULT" ( expression | "EMPTY" ) ] ;
param_type ::=                                           (* required: a name alone has no type *)
    sql_type [ "ARRAY" ]
    | table_type                                         (* a type created with CREATE TYPE ... AS TABLE *)
    | "TABLE" "(" column_def_list ")"                    (* at least one column *)
    | "TABLE" "(" "..." ")" ;                            (* any table type *)

variable_cache_clause ::=
    "VARIABLE" "CACHE" "ON" variable_entry [ ( "ENABLE" | "DISABLE" | "AUTOMATIC" ) ]
    { "," variable_entry [ ( "ENABLE" | "DISABLE" | "AUTOMATIC" ) ] } ;
variable_entry ::= identifier | "(" identifier { "," identifier } ")" ;

using_library_decl ::=
    "USING" [ "SYS" "." ] identifier "AS" identifier ";" ;

single_pragma ::=                                        (* not @pushscope / @popscope: HANA-SYN-005 *)
    "@" identifier "(" [ string_literal { "," string_literal } ] ")" ;

header_decl ::=                                          (* AS lv_n INTEGER; CURSOR c FOR SELECT ...; BEGIN *)
    { single_pragma } [ "DECLARE" ]
    ( identifier { "," identifier } [ "CONSTANT" ] ( sql_type [ "ARRAY" ] | "TABLE" "(" column_def_list ")" | table_type )
        [ "NOT" "NULL" ] [ ( "DEFAULT" | ":=" | "=" ) expression ]
    | identifier "CONDITION" [ "FOR" "SQL_ERROR_CODE" unsigned_integer ]
    | "CURSOR" identifier [ "(" param_list ")" ] [ holdability ] "FOR" query )
    ";" ;

(* 2. User-Defined Function Definition (.hdbfunction, .hdbtablefunction, .hdbscalarfunction) *)
function_stmt ::=
    [ "CREATE" [ "OR" "REPLACE" ] | "ALTER" ] "FUNCTION" object_name
    [ "(" [ func_param { "," func_param } ] ")" ]
    "RETURNS" ( "TABLE" "(" column_def_list ")" | table_type_name | return_scalar_list )   (* optional on ALTER *)
    [ "LANGUAGE" ( "SQLSCRIPT" | "GRAPH" ) ]
    [ "SQL" "SECURITY" ( "DEFINER" | "INVOKER" ) ]
    [ "DEFAULT" "SCHEMA" schema_name ]
    [ "READS" "SQL" "DATA" ]
    [ variable_cache_clause ]
    [ "DETERMINISTIC" ]
    [ "WITH" "ENCRYPTION" ]
    [ [ "NO" ] "STRUCTURED" "FILTER" "CHECK" ]
    "AS"
    { using_library_decl }
    { header_decl }
    ( [ "HEADER" "ONLY" "ON" "INVALID" ] proc_block [ cache_clause ] | "HEADER" "ONLY" ) ;

return_scalar_list ::= [ identifier ] sql_type [ "ARRAY" ] { "," [ identifier ] sql_type [ "ARRAY" ] } ;
table_type_name    ::= object_name ;   (* a table type: .hdbtabletype, .hdbstructure, a CDS type, CREATE TYPE ... AS TABLE *)
cache_clause ::= "WITH" [ "STATIC" ] "CACHE" [ "NAME" identifier ] [ "RETENTION" unsigned_integer ]
                 [ "OF" projection_list ] [ "FILTER" condition ] ;     (* after END, table UDFs only *)

(* 2b. Virtual routines [HDI] [CLOUD] (.hdbvirtualprocedure, .hdbvirtualfunction): remote adapter options
   such as "CONFIGURATION" string_literal and "AT" remote_location are accepted; other adapter-specific
   options are not validated. *)
virtual_routine ::=
    [ "CREATE" [ "OR" "REPLACE" ] ] "VIRTUAL" ( "PROCEDURE" | "FUNCTION" ) object_name
    [ "(" param_list ")" ] [ "RETURNS" ... ] { routine_option | "CONFIGURATION" string_literal | "AT" object_name }
    [ "AS" ( proc_block | "HEADER" "ONLY" ) ] ;

(* 3. SQLScript Shared & Test Library Definition (.hdblibrary) *)
library_stmt ::=
    [ "CREATE" [ "OR" "REPLACE" ] | "ALTER" ] "LIBRARY" object_name
    [ "LANGUAGE" "SQLSCRIPT" ]
    [ "TEST" ]
    [ "DEFAULT" "SCHEMA" schema_name ]
    "AS" "BEGIN"
        { [ "PUBLIC" | "PRIVATE" ] ( variable_decl | procedure_member | function_member ) }
    "END" ;
(* System documentation shows SYS.SQLSCRIPT_* signatures as "AS BUILTIN [BEGIN ... END]"; accepted, not user syntax. *)

(* 3b. Trigger Definition (.hdbtrigger) — no "AS" *)
trigger_stmt ::=
    [ "CREATE" [ "OR" "REPLACE" ] ] "TRIGGER" object_name
    ( "BEFORE" | "AFTER" | "INSTEAD" "OF" )
    trigger_event { "OR" trigger_event }
    "ON" object_name
    [ "REFERENCING" transition { "," transition } ]
    [ "FOR" "EACH" ( "ROW" | "STATEMENT" ) ]
    [ ( "FOLLOWS" | "PRECEDES" ) object_name { "," object_name } ]
    [ "ONLINE" ]
    proc_block ;
trigger_event ::= "INSERT" | "DELETE" | "UPDATE" [ [ "EXCEPT" ] "OF" identifier { "," identifier } ] ;
transition ::= ( "OLD" | "NEW" ) ( "ROW" | "TABLE" ) [ "AS" ] identifier ;

(* 3c. Anonymous Block; LANGUAGE GRAPH [CLOUD]: SAP HANA Cloud, SAP HANA Database Property Graph Engine Reference,
   "Integration into the SAP HANA Environment" § Syntax. The body is then GraphScript (§3.4.1), not proc_block content *)
do_block ::= "DO" [ "(" param_list ")" ] [ "LANGUAGE" ( "GRAPH" | "SQLSCRIPT" ) ] proc_block ;   (* SQLSCRIPT: the default *)

(* 4. SQLScript Block & Statements *)
proc_block ::=
    [ label ":" ] "BEGIN" [ "SEQUENTIAL" "EXECUTION" | "PARALLEL" "EXECUTION" | "AUTONOMOUS" "TRANSACTION" ]
        { declare_stmt }
        { sqlscript_stmt }
        [ exception_handler ]
    "END" [ label ] [ ";" ] ;                            (* label: read, and reported; see Labels below *)

declare_stmt ::=
    "DECLARE"
    ( identifier [ "," identifier ] [ "CONSTANT" ] data_type [ "NOT" "NULL" ] [ ( ":=" | "=" | "DEFAULT" ) expression ]
    | "CURSOR" identifier [ "(" param_list ")" ] [ holdability ] "FOR" query
    | identifier "CURSOR" [ "(" param_list ")" ] [ holdability ] "FOR" query
    | identifier "CONDITION" [ "FOR" "SQL_ERROR_CODE" unsigned_integer ]
    | "EXIT" "HANDLER" "FOR" condition_value { "," condition_value } sqlscript_stmt
    | "CONTINUE" "HANDLER" "FOR" condition_value { "," condition_value } sqlscript_stmt
    ) ";" ;
holdability ::= ( "WITH" | "WITHOUT" ) "HOLD" ;

(* No CASE statement: only the guides for Data Lake Relational Engine document CASE ... END CASE. CASE is an expression
   here. The formatter and the analyzer accept the statement for tolerance (sql-formatting.md §6.2) *)
sqlscript_stmt ::=
    [ "#[INLINE]" | "#[NO_INLINE]" ]
    ( assignment_stmt
    | select_into_stmt
    | if_stmt
    | while_stmt
    | loop_stmt
    | for_stmt
    | cursor_stmt
    | signal_resignal_stmt
    | dynamic_sql_stmt
    | sql_statistics_stmt
    | call_stmt
    | return_stmt
    | dml_or_ddl_stmt
    | start_task_stmt
    | proc_block
    ) ;

if_stmt ::=
    "IF" condition "THEN" stmt_list
    { "ELSEIF" condition "THEN" stmt_list }
    [ "ELSE" stmt_list ]
    "END" "IF" ";" ;

(* The body of a branch or loop: SEQUENTIAL EXECUTION is the only modifier here *)
stmt_list ::= [ "SEQUENTIAL" "EXECUTION" ] { declare_stmt } { sqlscript_stmt } ;

for_stmt ::=
    [ label ":" ] "FOR" identifier "IN" [ "REVERSE" ] expression ".." expression "DO"
        stmt_list
    "END" "FOR" [ label ] ";"
    | [ label ":" ] "FOR" identifier "AS" identifier [ "(" param_list ")" ] "DO"
        stmt_list
    "END" "FOR" [ label ] ";" ;

while_stmt ::= [ label ":" ] "WHILE" condition "DO" stmt_list "END" "WHILE" [ label ] ";" ;
loop_stmt  ::= [ label ":" ] "LOOP" stmt_list "END" "LOOP" [ label ] ";" ;

(* SAP HANA smart data integration: a statement of its own, in a routine and in dynamic SQL *)
start_task_stmt ::= "START" "TASK" [ schema_name "." ] task_name [ "ASYNC" ]
    [ "(" task_var { "," task_var } ")" ] [ "PROCEDURE" "PARAMETERS" "(" expression { "," expression } ")" ] ;
task_var        ::= ( string_literal | identifier ) "=>" expression ;

cursor_stmt ::=
    "OPEN" identifier [ "(" expression { "," expression } ")" ]
    | "FETCH" identifier "INTO" identifier { "," identifier }
    | "CLOSE" identifier ;

sql_statistics_stmt ::=
    "WITH" "SQL" "STATISTICS" "INTO" identifier "DO" sqlscript_stmt ;
```

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "CREATE PROCEDURE" § Syntax (`<proc_if>`, `<proc_loop>`, `<proc_while>`, `<proc_for>`, `<proc_foreach>`)
> Source: SAP HANA Smart Data Integration, Administration Guide, "START TASK" § Syntax

A routine parameter without a type or with a table type without columns, an `IF` / `ELSEIF` / `WHILE` without a condition, a `FOR` loop without its variable, `IN`, range or cursor, a cursor declaration without `FOR <query>`, a condition declaration without its error code, and `OPEN` / `FETCH` / `CLOSE` without a cursor or `INTO` are reported as `HANA-SYN-025` item 9 (`docs/specs/diagnostics/syntax-rules.md`). A label is `HANA-SYN-020` *Labels*.

**Labels.** SQLScript has none: `<proc_block>`, `<proc_loop>`, `<proc_while>`, `<proc_for>` and `<proc_foreach>` start with their keyword and end with `END [LOOP | WHILE | FOR] ;` in the SQLScript references for SAP HANA Platform and SAP HANA Cloud, and `BREAK` and `CONTINUE` take none. No other statement has a label in its syntax either. SAP HANA 2.0 SPS 08 (2.00.089.06) rejects every label with error 257 (syntax error), also before an `IF` or a `SELECT` and after `END IF`; SAP HANA Cloud is not confirmed. Labels come from data lake Relational Engine, whose loops with a condition end with `END LOOP`. The parser reads them as defined there, after `END WHILE` and `END IF` as after `END LOOP`, and before every statement, so that a label is the only finding about its statement. `l: v = 1;` has no label: it writes the member `v` of the library `l` (§4.1b), and SAP HANA reports a missing library (error 724).

A label is any name that is not reserved (§3.1), also a statement verb: `load: BEGIN ... END load;`. It may be in double quotes, and compares as other names do (`"L"` is `l`): `"My l": LOOP ... END LOOP "My l";`. A labeled `LOOP`, `WHILE` or `FOR` is a loop like any other: `BREAK` and `CONTINUE` are allowed in it. A labeled `BEGIN` block is none.

### 4.1b Cursor, Table Variable, Library Member & Embedded Function Forms `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Updatable Cursor"
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Attributes of a Cursor"
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Modifying the Content of Table Variables"
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Library Members", "Library Member Functions and Variables"
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "SQL Embedded Function"
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "End-User Test Framework in SQLScript"
> Source: SAP HANA Cloud, SAP HANA SQLScript Reference, "Built-In Library SQLSCRIPT_LOGGING"

These forms are valid SQLScript and must never be reported as missing operators, stray `.` separators or invalid statement starts.

```ebnf
(* Positioned UPDATE / DELETE through a cursor declared with FOR UPDATE; SQLScript only, not in a plain query *)
positioned_update ::= "UPDATE" table_name [ [ "AS" ] alias ] "SET" set_list "WHERE" "CURRENT" "OF" cursor_name ;
positioned_delete ::= "DELETE" "FROM" table_name [ [ "AS" ] alias ] "WHERE" "CURRENT" "OF" cursor_name ;

(* Cursor attributes: an operand, written with "::" and no blank around it *)
cursor_attribute  ::= cursor_name "::" ( "ISCLOSED" | "NOTFOUND" | "ROWCOUNT" ) ;

(* Table variable operations on a subset of columns; the omitted columns become NULL *)
tv_column_list    ::= "(" column_name { "," column_name } ")" ;
tv_insert         ::= ":" table_var [ "." tv_column_list ] "." "INSERT" "(" ( row_value | ":" table_var ) [ "," index ] ")" ;
tv_update         ::= ":" table_var [ "." tv_column_list ] "." "UPDATE" "(" row_value "," index ")"
                    | table_var [ "." tv_column_list ] "[" index "]" "=" row_value ;

(* Library member reference: an operand (variable, scalar function), a table function in FROM, a CALL target, a call
   without CALL, or the target of an assignment. The member may be a delimited identifier: lib:"get_rate"(1) *)
lib_member_ref    ::= [ schema_name "." ] ( library_name | library_alias ) ":" member_name ;

(* SQL embedded table function in a FROM clause; each parameter is assigned with "=>" *)
anonymous_function ::= "SQL" "FUNCTION" [ "(" [ anon_param { "," anon_param } ] ")" ]
                       "RETURNS" ( "TABLE" "(" column_def_list ")" | table_type | identifier data_type )
                       "BEGIN" sqlscript_body "END" ;
anon_param        ::= [ "IN" ] identifier data_type "=>" expression ;

(* End-user test library: annotations before parameterless member procedures *)
test_member       ::= { test_annotation } [ "PUBLIC" | "PRIVATE" ] procedure_member ;
test_annotation   ::= "@" ( "Test" | "TestClassification" | "TestSetUp" | "TestTearDown" | "TestSetUpTest"
                          | "TestTearDownTest" | "TestSetUpConfig" | "TestTearDownConfig" | "TestSetUpLibrary"
                          | "TestTearDownLibrary" ) "(" [ string_literal { "," string_literal } ] ")" ;
```

- **Blanks around the `:` of a library member:** SAP HANA 2.0 SPS 08 (2.00.089.06) accepts them, and a line break or a comment too, in every place of a member: `lib: v = 1;`, `CALL lib: p();`, `n = lib :v;`, `SELECT s.lib : f(1)`, `FROM lib: tf(1)`. SAP HANA Cloud is not confirmed. One reader (`libraryMembers`, `src/formatter/library-members.ts`) finds them for the parser, the names, the resolver, the workspace index and the formatter.

  In an expression, `lib :v` looks like a name and a variable without the operator or `,` between them. SAP HANA reads a member there even when the name is a variable or a column (error 724, or 2870 when a library has the name of the variable), so the reader does the same, except where no member can stand:

  | Form | Reading |
  | :--- | :--- |
  | `x = : v`: no name before the `:` | Error 257: a blank after the `:` never belongs to a variable. The extension has no finding |
  | `x = load :v`, `x = source :v`: a word with the catalog role `no-library-name`, and a `:` glued to the name after it, when no `USING ... AS load;` declares the word | Error 257: a variable. With the alias it is a member, and with a blank after the `:` (`load: v`) too. SAP HANA rejects the target `load :v = 1;` without the alias, too; the extension has no finding there. The letters `D`, `L`, `T`, `X` and `Y` are keywords here, too, but the catalog leaves them out, because they are common names |
  | `x = round :v`: the name of a built-in function, and a `:` glued to the name after it, without such an alias | A variable. SAP HANA gives error 257 for about 40 % of these names and reads a library for the others, but a missing operator is far more likely |
  | `x = lib: select`: a reserved word after the `:` | Error 257 |
  | `WHERE a :v`, `IF a :v THEN`, `WHERE b = 1 AND a :v;`: a whole condition, also in parentheses | Error 257: a member is no condition, also a `BOOLEAN` one, so an operator is missing. `BETWEEN 1 AND lib :v` is an operand |
  | `SELECT 1 INTO lib: v`, `LIMIT lib: v`, `TOP lib: v`, `FROM lib: v` without `(` | Error 257 |
  | `lib :v.c`, `lib :v[1]` | Error 257: a field or an index belongs to a variable |
  | `APPLY_FILTER(t :v)`, `APPLY_FILTER(t: v)` | Error 257: the first argument is a table, so a `,` is missing |
  | `{id: v}` | The key of a JSON object |

  A name that the text shows to be a variable or a column gets the finding of the missing operator or `,` (`HANA-SYN-024` *Name Suffixes*).
- **Label without a space:** `l:BEGIN` and `l :BEGIN` read as `l: BEGIN`; the same before every other statement verb that is reserved (§3.1), as in `l:IF(:i < 3) THEN`, which is no library call. None of these words names a variable or a library member without double quotes. Another verb can (`lib:load = 1`), so `l:COMMIT;` is a label only at the start of a statement and by the token after the verb (`HANA-SYN-020` *Labels*). The guides' examples have a space after the `:`. The tokenizer (`isLabelColon`, `src/formatter/tokenizer.ts`) splits the `:` from the word after a name at the start of a statement, also where the `;` before it is missing. Only a label named like a keyword with a space before the `:` (`load :BEGIN`) needs the `;`, because it looks like `LIKE :begin`. `:BEGIN` anywhere else, as in `WHERE d > :begin`, stays one variable token.
- The formatter adds no blank before or after the `:` of a library member or a variable (`lib:rowcount`, `lib:"get_rate"(1)`, `:"my var"`). `sql-formatting.md` §6.2 says what it does with written ones.
- `c:ISCLOSED` (one `:`) on a declared cursor is a cursor attribute written wrong, not a library member (`HANA-SYN-024`, QuickFix `Replace ':' with '::'`).
- Test annotations belong only to `LANGUAGE SQLSCRIPT TEST` libraries, and only to member procedures without parameters (`HANA-SYN-029`). A test library may also hold members without annotations (helpers), and those may take parameters.
- A table function names its return type after `RETURNS` in one of two ways: `TABLE (<columns>)`, or the name of a table type (`RETURNS "SALES"."acme.sales::tt_order"`, `RETURNS tt_order`): a `.hdbtabletype`, a `.hdbstructure`, a CDS type or a `CREATE TYPE ... AS TABLE`. The EBNF of `<return_table_type>` lists only `TABLE (...)` (SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE FUNCTION Statement (Procedural)" § Syntax), but the guides' own table functions name a table type there (SAP HANA SQLScript Reference for SAP HANA Platform and SAP HANA Cloud, SAP HANA SQLScript Reference, "CREATE OR REPLACE" § Example; SAP HANA Predictive Analysis Library (PAL), "Calling PAL Procedures in Parallel with Operator MAP_MERGE"), and the SQL embedded function writes it as `RETURNS <table_ref>` (SAP HANA SQLScript Reference for SAP HANA Platform, "SQL Embedded Function"). A name is the table type when it is one name (`[<schema>.]<name>`), not a built-in type and not a misspelling of one (`INTEGR`, `HANA-SYN-021`), and the next header clause, `AS`, `BEGIN` or the end of the header follows it. A scalar return always has a built-in type: `RETURNS INT`, or `RETURNS <name> <type>`. `parseRoutineHeader` (`src/analyzer/sql-header.ts`) gives both table forms `returnKind = 'table'`.
- A function may `CALL` procedures and library procedures, provided they are read-only (a catalog fact, not checked offline). `SQLSCRIPT_LOGGING`'s `LOG` is the exception: it is not available in scalar UDFs (`HANA-SYN-029`).

### 4.2 Vector Engine DDL & Query Clauses `[CLOUD]`

> Source: SAP HANA Cloud, SAP HANA Database Vector Engine Guide, "Creating Indexes on REAL_VECTOR COLUMNS and HALF_VECTOR Columns" … "Hints for Vector Indexes"
> Source: SAP HANA Cloud, SAP HANA Database Vector Engine Guide, "Vector Function Reference" … "CREATE_VECTOR_EMBEDDINGS (Procedural)"

```ebnf
vector_type ::=
    ( "REAL_VECTOR" | "HALF_VECTOR" ) [ "(" unsigned_integer ")" ] ;

create_vector_index_stmt ::=
    "CREATE" "HNSW" "VECTOR" "INDEX" index_name "ON" table_name "(" column_name ")"
    "SIMILARITY" "FUNCTION" ( "COSINE_SIMILARITY" | "L2DISTANCE" )
    [ "BUILD" "CONFIGURATION" json_string ]
    [ "SEARCH" "CONFIGURATION" json_string ]
    [ "ONLINE" ] ;

alter_vector_index_stmt ::=
    "ALTER" "INDEX" index_name "SEARCH" "CONFIGURATION" json_string ;
```

### 4.3 Spatial Clustering & SRS DDL

> Source: SAP HANA Spatial Reference, "Spatial Clustering" … "Use Cases for Spatial Clustering"

```ebnf
spatial_cluster_clause ::=
    [ "GROUP" ] "CLUSTER" "BY" column_name "USING" cluster_algorithm ;

cluster_algorithm ::=
    "KMEANS" "CLUSTERS" unsigned_integer [ "ITERATIONS" unsigned_integer ] [ "THRESHOLD" number ]
    | "DBSCAN" "EPS" number "MINPTS" unsigned_integer
    | "GRID" [ "X" "BETWEEN" number "AND" number ] "CELLS" unsigned_integer
             [ "Y" "BETWEEN" number "AND" number ] "CELLS" unsigned_integer
    | "HEXAGON" [ "X" "BETWEEN" number "AND" number ] [ "Y" "BETWEEN" number "AND" number ] "CELLS" unsigned_integer
    | "INTERSECTION" ;
```

### 4.4 Property Graph, OpenCypher & Knowledge Graph (`SPARQL_TABLE` / `SPARQL_EXECUTE`)

> Source: SAP HANA Cloud, SAP HANA Database Property Graph Engine Reference, "Graph Workspaces" … "RDF_GRAPH_TO_GRAPH_WORKSPACE Built-In Procedure"
> Source: SAP HANA Cloud, SAP HANA Database Property Graph Engine Reference, "OPENCYPHER_TABLE SQL Function"
> Source: SAP HANA Cloud, SAP HANA Database Knowledge Graph Engine Guide, "SQL Interface"
> Source: SAP HANA Cloud, SAP HANA Database SPARQL Reference Guide, "SPARQL_EXECUTE Stored Procedure"
> Source: SAP HANA Cloud, SAP HANA Database SPARQL Reference Guide, "SPARQL_TABLE Function" (the optional second string: query parameters in HTTP header format)

```ebnf
create_graph_workspace_stmt ::=
    [ "CREATE" [ "OR" "REPLACE" ] ] "GRAPH" "WORKSPACE" workspace_name
    ( edge_and_vertex_tables_spec [ graph_cache_spec ]
    | "ADJACENCY" "INDEX" object_name
    | "COLLECTION" object_name graph_collection_fields_spec
    ) ;

edge_and_vertex_tables_spec ::=
    "EDGE" "TABLE" table_name
        "SOURCE" [ "COLUMN" ] column_list [ "REFERENCES" table_name ]
        "TARGET" [ "COLUMN" ] column_list [ "REFERENCES" table_name ]
        "KEY" [ "COLUMN" ] column_list [ "LABEL" string_literal ]
    "VERTEX" "TABLE" table_name
        "KEY" [ "COLUMN" ] column_list [ "LABEL" string_literal ] ;

graph_cache_spec ::=
    "WITH" "DYNAMIC" "CACHE"
    | "NO" "CACHE"
    | "WITH" "STATIC" "CACHE" "RETENTION" unsigned_integer ;

opencypher_table_call ::=
    "OPENCYPHER_TABLE" "("
        "GRAPH" "WORKSPACE" workspace_name
        "QUERY" string_literal
        [ "PARAMETERS" "(" named_param_list ")" ]
    ")" ;

sparql_table_call ::=
    "SPARQL_TABLE" "(" string_literal [ "," string_literal ] ")" ;
```

**Highlighting**: `SOURCE`, `TARGET`, `KEY` and `LABEL` of `edge_and_vertex_tables_spec` are keywords only inside the `#graph-workspace-tables` region (§3.4), which starts at `EDGE TABLE` / `VERTEX TABLE`. A column named `source` or `target` in a column list stays an identifier.

### 4.5 Hierarchy Generator & Navigation Functions `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA Cloud, SAP HANA Database Hierarchy Developer Guide, "HIERARCHY Generator Function"
> Source: SAP HANA Cloud, SAP HANA Database Hierarchy Developer Guide, "HIERARCHY_SPANTREE Generator Function"
> Source: SAP HANA Cloud, SAP HANA Database Hierarchy Developer Guide, "HIERARCHY_TEMPORAL Generator Function"
> Source: SAP HANA Cloud, SAP HANA Database Hierarchy Developer Guide, "HIERARCHY_LEVELED Generator Function"
> Source: SAP HANA Cloud, SAP HANA Database Hierarchy Developer Guide, "HIERARCHY_DESCENDANTS Navigation Function" … "HIERARCHY_ANCESTORS_AGGREGATE Navigation Function"
> Source: SAP HANA Hierarchy Developer Guide, "HIERARCHY Generator Function" … "HIERARCHY_ANCESTORS_AGGREGATE Navigation Function" (same productions as the Cloud edition)

The nine clause-syntax functions are table functions: they appear where a `FROM` / `JOIN` table reference can, and as the `SOURCE` of another hierarchy function. Their clauses are separated by spaces, not commas. `HIERARCHY_COMPOSITE_ID(a, b, ...)` is an ordinary scalar function and is not covered here.

```ebnf
hierarchy_call     ::= hierarchy_function "(" source_spec { hierarchy_clause } ")" ;
hierarchy_function ::= "HIERARCHY" | "HIERARCHY_SPANTREE" | "HIERARCHY_TEMPORAL" | "HIERARCHY_LEVELED"
                     | "HIERARCHY_DESCENDANTS" | "HIERARCHY_ANCESTORS" | "HIERARCHY_SIBLINGS"
                     | "HIERARCHY_DESCENDANTS_AGGREGATE" | "HIERARCHY_ANCESTORS_AGGREGATE" ;

source_spec        ::= "SOURCE" table_valued_expr ;
table_valued_expr  ::= table_ref [ [ "AS" ] alias ]        (* name, "V"(params), :table_variable *)
                     | "(" query ")"
                     | hierarchy_call ;

hierarchy_clause   ::= "START" ( "WHERE" condition | table_valued_expr )
                     | "SIBLING" "ORDER" "BY" order_item { "," order_item }
                     | "LEVELS" "(" column_name { "," column_name } ")"
                     | "VALID" ( "FROM" expression [ "EXCLUDED" ] "UNTIL" expression [ "EXCLUDED" ]
                               | "AT" expression [ "FROM" "EXCLUDED" ] [ "UNTIL" "EXCLUDED" ] )
                     | "DEPTH" integer
                     | "MULTIPARENT" [ "ERROR" | "LEAVES" ]
                     | "ORPHAN" ( "IGNORE" | "ERROR" | "ADOPT" | "ROOT" )
                     | "CYCLE" ( "BREAKUP" | "ERROR" )
                     | "CACHE" [ "FORCE" | string_literal ]     (* 'on' | 'off' | 'force' *)
                     | "NO" "CACHE"
                     | "LOAD" ( "BULK" | "INCREMENTAL" | string_literal )   (* 'bulk' | 'incremental' *)
                     | "RETAIN" "NULLS" string_literal         (* 'none' | 'not trailing' | 'all' *)
                     | "DISTANCE" ( [ "FROM" expression ] [ "TO" expression ] | expression )
                     | "JOIN" table_valued_expr "ON" condition
                     | "MEASURES" "(" measure_item { "," measure_item } ")"
                     | "WHERE" condition
                     | "WITH" ( "SUBTOTAL" | "BALANCE" | "NOT" "MATCHED" | "TOTAL" ) [ expression ] ;
order_item         ::= expression [ "ASC" | "DESC" ] [ "NULLS" ( "FIRST" | "LAST" ) ] ;
measure_item       ::= aggregate_name "(" [ "DISTINCT" | "ALL" ] ( expression | "*" ) [ "," expression ] ")" [ "AS" alias ] ;
integer            ::= [ "+" | "-" ] unsigned_integer | "?" | ":" variable ;
```

Clauses per function (documented order; `*` = required by the reference):

| Function | Clauses after `SOURCE` |
| :--- | :--- |
| `HIERARCHY` | `START WHERE`, `SIBLING ORDER BY`\*, `DEPTH`, `MULTIPARENT`, `ORPHAN`, `CYCLE`, `CACHE`, `LOAD` |
| `HIERARCHY_SPANTREE` | `START WHERE`, `SIBLING ORDER BY`\*, `DEPTH`, `CACHE`, `LOAD` |
| `HIERARCHY_TEMPORAL` | `START WHERE`, `SIBLING ORDER BY`\*, `VALID`\*, `DEPTH`, `MULTIPARENT`, `CYCLE`, `CACHE`, `LOAD` |
| `HIERARCHY_LEVELED` | `LEVELS`, `SIBLING ORDER BY`\*, `CACHE`, `RETAIN NULLS` |
| `HIERARCHY_DESCENDANTS`, `HIERARCHY_ANCESTORS` | `START`, `DISTANCE` |
| `HIERARCHY_SIBLINGS` | `START` |
| `HIERARCHY_DESCENDANTS_AGGREGATE` | `JOIN ... ON`, `MEASURES`\* `[WHERE]`, `WITH SUBTOTAL`, `WITH BALANCE`, `WITH NOT MATCHED`, `WITH TOTAL` |
| `HIERARCHY_ANCESTORS_AGGREGATE` | `START`, `MEASURES`\* `[WHERE]` |

Not syntax, despite appearing in older examples: `DEPTH FIRST` (`DEPTH` takes an integer; traversal is always depth-first) and `LOAD BY <column>` (`LOAD` takes `BULK`, `INCREMENTAL` or a string).

**Measure aggregates** (`measure_item`, `aggregate_name`):

| Function | Aggregates | Platform |
| :--- | :--- | :--- |
| `HIERARCHY_DESCENDANTS_AGGREGATE` | `SUM`, `PRODUCT`, `COUNT`, `COUNT(DISTINCT ...)`, `AVG`, `MIN`, `MAX`. A measure on a column of the `JOIN` table: `SUM`, `COUNT` (not `COUNT(*)`), `MIN`, `MAX` only. | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `HIERARCHY_ANCESTORS_AGGREGATE` | `SUM`, `PRODUCT`, `COUNT`, `COUNT(DISTINCT ...)`, `AVG`, `MIN`, `MAX`, `STRING_AGG(<expr>, <delimiter>)` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `HIERARCHY_ANCESTORS_AGGREGATE` | `LAST_VALUE` | `[CLOUD]` |

`PRODUCT` is in neither SQL reference: it is a measure aggregate only. The catalog lists it under category `hierarchy` (`kind: aggregate`), so it gets a hover and a known-name check. The analyzer does not check which aggregate a measure uses.

**Result columns**. The generators add these columns to the source columns. They are columns, not keywords: they get no catalog word, so a user column named `hierarchy_level` keeps the identifier scope. The function hover lists them (`returnDescription` in `builtin-functions.json`).

| Column | Type | Added by |
| :--- | :--- | :--- |
| `HIERARCHY_RANK`, `HIERARCHY_TREE_SIZE`, `HIERARCHY_PARENT_RANK`, `HIERARCHY_ROOT_RANK` | `BIGINT NOT NULL` | every generator |
| `HIERARCHY_LEVEL` | `INTEGER NOT NULL` | every generator |
| `HIERARCHY_IS_CYCLE`, `HIERARCHY_IS_ORPHAN` | `TINYINT NOT NULL` (0 / 1) | every generator |
| `NODE_ID`, `PARENT_ID` | from the source (`HIERARCHY_LEVELED`: from the level columns, `VARCHAR(5000)` / `NVARCHAR(5000)` when one of them is a string) | source of `HIERARCHY`, `_SPANTREE`, `_TEMPORAL`; generated by `HIERARCHY_LEVELED` |
| `HIERARCHY_LEVEL_NAME` | `NVARCHAR(256) NOT NULL` | `HIERARCHY_LEVELED` |
| `HIERARCHY_DISTANCE` | `INTEGER NOT NULL` (`>= 0` descendants, `<= 0` ancestors) | `HIERARCHY_DESCENDANTS`, `HIERARCHY_ANCESTORS` |
| `HIERARCHY_SIBLING_DISTANCE` | `BIGINT NOT NULL` (rank difference to the start node) | `HIERARCHY_SIBLINGS` |
| `START_RANK` and the other columns of the `START` row | from the `START` source | the three navigation functions |
| `HIERARCHY_AGGREGATE_TYPE` | 0 node, 1 subtotal, 2 balance, 3 not matched, 4 total | `HIERARCHY_DESCENDANTS_AGGREGATE` |

`HIERARCHY_OBJECTS` (system view of hierarchy sources): `SCHEMA_NAME`, `OBJECT_NAME`, `OBJECT_TYPE` (`TABLE`, `VIEW`, `FUNCTION`), `OBJECT_OID`, and `[CLOUD]` `HIERARCHY_TYPE` (`RECURSIVE`, `LEVELED`, `TEMPORAL`).

`HIERARCHY_COMPOSITE_ID(<expression> [, <expression> ...])` takes one or more values that can be cast to `NVARCHAR` and returns a text key with each part prefixed by its length. Both editions document it, so the catalog tags it `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`.

**Platform vs. Cloud** (Platform 2.0 SPS 08 against Cloud QRC 3/2026; both guides print the same productions):

| Topic | `[XSC]` `[XSA]` `[HDI]` (Platform) | `[CLOUD]` |
| :--- | :--- | :--- |
| `NODE_ID` / `PARENT_ID` types of `HIERARCHY`, `_SPANTREE`, `_TEMPORAL` | include `ALPHANUM` | no `ALPHANUM` (the `HIERARCHY_LEVELED` topic still lists it) |
| `HIERARCHY_LEVELED` level columns of type `VARBINARY` | all level columns must share the type | no such restriction stated |
| Source columns named like a generated column (`HIERARCHY_RANK`, ..., and for `HIERARCHY_LEVELED` also `NODE_ID`, `PARENT_ID`, `HIERARCHY_LEVEL_NAME`) | not stated | must be aliased in the source query |
| Value range of `HIERARCHY_ROOT_RANK` | `[0, N-1]` | `[1, N]` |
| `START_RANK` without a `START` clause | not stated | always generated |
| `LAST_VALUE` in `HIERARCHY_ANCESTORS_AGGREGATE` measures | not listed | allowed |
| `HIERARCHY_TYPE` column of `HIERARCHY_OBJECTS` | absent | present |

The `HIERARCHY_ROOT_RANK` ranges disagree. A rank starts at 1, so `[1, N]` (the newer release) is the likely value. No rule depends on it. The analyzer applies none of these differences: they are value and result rules, not syntax.

**Analyzer** (`src/analyzer/sql-clauses.ts`, `HANA-SYN-021` / `HANA-SYN-042`): the consuming parser accepts the clauses above in any order and in any of the nine functions. SAP HANA itself rejects a clause the function does not take, or a missing required clause, with a precise run-time message, so the parser does not repeat the table check. It validates:

- every word in a clause-keyword slot (after `(`, after each complete clause, after an option word) against the clause keywords, and every option slot (`ORPHAN`, `CYCLE`, `MULTIPARENT`, `CACHE`, `LOAD`, `WITH`) against its options;
- the conditions after `START WHERE`, `WHERE` and `JOIN ... ON`, and the expressions of `DISTANCE`, `VALID` and `WITH ...`, with the Pratt expression parser. A condition ends at the next clause keyword, but only after a complete operand, so `START WHERE depth = 1` keeps `depth` as a column;
- `SOURCE` / `START` / `JOIN` subqueries with the query parser.

**Formatter** (`src/formatter/formatter.ts`): the call's `(` ends the line, each clause starts its own line one level deeper, and `)` returns to the call's level. Clause keywords and option words are cased as keywords only in clause / option position, so `START WHERE depth = 1` keeps `depth` as an identifier:

```sql
SELECT *
FROM HIERARCHY(
    SOURCE (
        SELECT node_id, parent_id
        FROM t
    )
    START WHERE parent_id IS NULL
    SIBLING ORDER BY node_id
    ORPHAN ROOT
    CYCLE BREAKUP
)
ORDER BY hierarchy_rank;
```

**Highlighting:** `SOURCE`, `DEPTH`, `CACHE`, `DISTANCE`, `ORPHAN ROOT`, ... are keywords only between the call's parentheses (`#hierarchy-call`, §3.4). The same words used as columns elsewhere stay unscoped.

### 4.6 JSON Document Store DDL, DML & Functions `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA Cloud, SAP HANA Database JSON Document Store Guide, "JSON Document Store Statements" … "Parsing JSON"

```ebnf
create_collection_stmt ::=
    [ "CREATE" ] "COLLECTION" [ "TABLE" ] collection_name
    [ "JSON" "SCHEMA" string_literal ]
    [ "RETURNING" ( "NVARCHAR" | "JSON" ) ] ;

alter_collection_stmt ::=
    "ALTER" "COLLECTION" [ "TABLE" ] collection_name
    ( "CHECKPOINT" [ "FULL" ]
    | "SET" "JSON" "SCHEMA" string_literal
    | "DROP" "JSON" "SCHEMA"
    | "RETURNING" ( "NVARCHAR" | "JSON" )
    ) ;

create_collection_index_stmt ::=
    "CREATE" ( [ "HASH" ] | "BLOCK" "RANGE" ) "INDEX" index_name "ON" collection_name "(" json_path ")"
    | "CREATE" "ADJACENCY" "INDEX" index_name "ON" collection_name
      "(" "ID" identifier "," "SOURCE" identifier "," "TARGET" identifier "," "TYPE" identifier ")" ;
```

### 4.7 Series Data Clauses & Functions `[XSC]` `[XSA]` `[HDI]`

> Source: SAP HANA Series Data Developer Guide, "Quick Reference: Series Data SQL Support and System Views" … "Series Descriptors"

```ebnf
series_table_clause ::=
    "SERIES" "("
        [ "SERIES" "KEY" "(" column_list ")" ]
        [ "NOT" "EQUIDISTANT"
        | "EQUIDISTANT" [ "PIECEWISE" ]
          [ "INCREMENT" "BY" series_interval ]
          [ "MISSING" "ELEMENTS" [ "NOT" ] "ALLOWED" ]
        ]
        [ "MINVALUE" literal ]
        [ "MAXVALUE" literal ]
        "PERIOD" "FOR" "SERIES" "(" column_name [ "," column_name ] ")"
    ")" ;
```

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SERIES_DISAGGREGATE Function (Series Data)", "SERIES_GENERATE Function (Series Data)" (*SERIES_GENERATE_TIMESTAMP Function*)
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SERIES_ROUND Function (Series Data)"

Series functions take a series table as an argument:

```ebnf
series_function_call ::= series_function_name "(" series_argument { "," series_argument } ")" ;
series_argument      ::= "SERIES" "TABLE" table_name | expression ;
```

`SERIES_GENERATE( SERIES TABLE <table_name> [, <min_value> [, <max_value> ]] )`, `SERIES_DISAGGREGATE_<type>( {SERIES TABLE <source> | <increment>}, {SERIES TABLE <target> | <increment>} ... )`, `SERIES_ROUND( <value>, { <increment_by> | SERIES TABLE <series_table> } [, <rounding_mode> ...] )`. The consuming parser reads `SERIES TABLE <t>` as one argument of any call (`HANA-SYN-023` on two adjacent arguments, `docs/specs/diagnostics/syntax-rules.md`).

### 4.10 Headerless Document Store Collection Indexes & Fabric Virtual Tables `[CLOUD]`

> Source: SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "Document Store Collection Indexes (.hdbcollectionindex)"
> Source: SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "Document Store Collection Adjacency Indexes (.hdbcollectionadjindex)"
> Source: SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "Fabric Virtual Tables (.hdbfabricvirtualtable)"
> Source: SAP HANA Cloud, SAP HANA Database JSON Document Store Guide, "CREATE HASH INDEX Statement"
> Source: SAP HANA Cloud, SAP HANA Database JSON Document Store Guide, "CREATE BLOCK RANGE INDEX Statement"
> Source: SAP HANA Cloud, SAP HANA Database JSON Document Store Guide, "CREATE ADJACENCY INDEX Statement"
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "ALTER USERGROUP Statement (Access Control)" … "ALTER VIEW Statement (Data Definition)"

```ebnf
collection_index_artifact ::=
    ( "HASH" | "BLOCK" "RANGE" ) "INDEX" identifier "ON" collection_name "(" path_expression ")" ;

collection_adj_index_artifact ::=
    "ADJACENCY" "INDEX" identifier "ON" collection_name
    "(" "ID" adj_field "," "SOURCE" adj_field "," "TARGET" adj_field "," "TYPE" adj_field ")" ;

fabric_virtual_table_artifact ::=
    "SHARED" [ "SNAPSHOT" ] "REPLICA" [ ( "PAGE" | "COLUMN" ) "LOADABLE" ] "ON" virtual_table_name ;
```

- Leading keywords `HASH`, `BLOCK`, `ADJACENCY`, and `SHARED` are root-level HDI artifact headers (no `CREATE` prefix and no root trailing semicolon appended).

### 4.11 Headerless Structured Filters & Remote Table Replications `[HDI]` `[CLOUD]`

> Source: SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "Remote Table Replications (.hdbremotetablereplica)"
> Source: SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "Structured Filters (.hdbstructuredfilter)"
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "CREATE STRUCTURED FILTER Statement (Data Definition)"
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "ALTER STRUCTURED FILTER Statement (Data Definition)"

Neither artifact is in the on-premise HDI references (`SAP_HANA_PLATFORM_SAP_HANA_Deployment_Infrastructure_*`), and neither statement is in the on-premise SQL references: both are SAP HANA Cloud only.

**`.hdbstructuredfilter`**: the `CREATE STRUCTURED FILTER` statement without the leading `CREATE`, plus a wildcard object list that only the HDI plug-in accepts. The filtered views must be defined `WITH STRUCTURED FILTER CHECK`.

```ebnf
structured_filter_artifact ::=
    "STRUCTURED" "FILTER" filter_name
    "FOR" "SELECT"
    [ "ON" object_name { "," object_name } ]
    [ wildcard_objects ]                                  (* [HDI] plug-in only, not in CREATE STRUCTURED FILTER *)
    filter_condition ;

filter_name          ::= [ schema_name "." ] identifier ;
object_name          ::= [ schema_name "." ] identifier ;

wildcard_objects     ::= [ "ESCAPE" single_char_string ]
                         "LIKE" wildcard_object { "," wildcard_object }
                         [ "NOT" "LIKE" wildcard_object { "," wildcard_object } ] ;
wildcard_object      ::= quoted_identifier ;              (* schema-local, wildcards '%' and '_' *)

filter_condition     ::= static_filter_condition | dynamic_filter_condition ;
static_filter_condition  ::= "WHERE" condition ;
dynamic_filter_condition ::= "CONDITION" "PROVIDER" [ schema_name "." ] identifier ;   (* a procedure *)
```

- Without an `ON` list or `LIKE` list the filter has no effect. It can serve as a placeholder that is granted before the objects exist.
- `LIKE a, b` / `NOT LIKE c, d` select the views `(a OR b) AND NOT (c OR d)`. `NOT LIKE` requires a `LIKE` list.
- A `wildcard_object` is double-quoted and schema-local: `"someSchema"."V%1"` is not allowed.
- `ESCAPE '\'` makes `\_` and `\%` match a literal `_` and `%`.

```sql
STRUCTURED FILTER ORDER_VIEWS_BY_OWNER
FOR SELECT ON SALES_ORDERS
ESCAPE '\'
LIKE "ORDERS\_%", "RETURNS\_%"
NOT LIKE "ORDERS\_ARCHIVE%"
WHERE SALES_ORDERS.OWNER = CURRENT_USER
```

**`.hdbremotetablereplica`**: a custom syntax, parsed by the `hdbremotetablereplica` build plug-in (it is not a catalog SQL statement).

```ebnf
remote_table_replica_artifact ::=
    "REMOTE" "TABLE" "REPLICA" target_table "ON" virtual_table ;
target_table   ::= identifier ;      (* created by the plug-in in the same container *)
virtual_table  ::= identifier ;      (* an existing virtual table in the same container *)
```

- Both objects are in the same HDI container. The plug-in creates the target table, and the virtual table must already exist (`.hdbvirtualtable`).
- Works only with the SAP HANA Smart Data Access adapter `hanaodbc`, not with the Smart Data Integration `HanaAdapter`.

```sql
REMOTE TABLE REPLICA "TARGET_TABLE" ON "VIRTUAL_TABLE"
```

**Diagnostics** (`docs/specs/diagnostics/syntax-rules.md`): the consuming clause parser checks both productions, and the catalog `CREATE STRUCTURED FILTER` statement in `.sql`. The `SELECT` of `[CREATE | ALTER] STRUCTURED FILTER <name> FOR SELECT` names the filtered privilege, so the `SELECT`-list heuristics (`HANA-SYN-023`, `-025`) do not scan the clauses after it as a projection.

| Input | Rule | Span | Message |
| :--- | :--- | :--- | :--- |
| `STRUCTURED FILTER F ON V WHERE ...` | `HANA-SYN-025` | `F` | `Incomplete structured filter: missing 'FOR SELECT' after 'F'.` |
| `STRUCTURED FILTER F FOR SELECT ON V` | `HANA-SYN-025` | `V` | `Incomplete structured filter: missing 'WHERE <condition>' or 'CONDITION PROVIDER <procedure>' after 'V'.` |
| `... ON V NOT LIKE "V%" WHERE ...` | `HANA-SYN-042` | `NOT LIKE` | `'NOT LIKE' requires a preceding 'LIKE' list in a structured filter.` |
| `... ESCAPE '\' WHERE ...` | `HANA-SYN-025` | `'\'` | `Incomplete structured filter: missing a 'LIKE' list after ''\''.` |
| `... LIKE 'V%' ...` | `HANA-SYN-042` | `'V%'` | `Unexpected ''V%'' in LIKE list; expected a double-quoted object name pattern.` |
| `... LIKE "S"."V%" ...` | `HANA-SYN-042` | `.` | `Unexpected '.' in LIKE list; a wildcard object name is schema-local.` |
| `... CONDITION PROVIDER` | `HANA-SYN-025` | `PROVIDER` | `Incomplete structured filter: missing a condition provider procedure name after 'PROVIDER'.` |
| `REMOTE TABLE REPLICA "T"` | `HANA-SYN-025` | `"T"` | `Incomplete remote table replica: missing 'ON <virtual_table>' after '"T"'.` |
| `REMOTE TABLE REPLICA "T" "V"` | `HANA-SYN-042` | `"V"` | `Unexpected '"V"' after remote table replica target; expected 'ON'.` |

A misspelled clause keyword (`FOR SELCT`, `WHER`) is `HANA-SYN-021` with a QuickFix. A missing filter name, object name, `SELECT` after `FOR`, `WHERE` condition, or virtual table name is `HANA-SYN-025` on the token before the gap. Trailing tokens after the condition, provider or virtual table follow the boundary rule of `HANA-SYN-042`. `ALTER STRUCTURED FILTER` is not parsed (long tail).

### 4.12 Table DDL: Column Definitions, Constraints, Indexes, Statistics & Partitions `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "CREATE TABLE Statement (Data Definition)", "CREATE STATISTICS Statement (Data Definition)" (`<table_contents_source>`, `<table_element>`, `<column_definition>`, `<column_constraint>`)
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "Non-Heterogeneous Create Partition Clauses" (`<unique_specification>`, `<rs_tree_type_index>`, `<cs_inverted_type_index>`, `<table_constraint>`, `<references_specification>`, `<as_subquery>`)
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "ALTER TABLE Statement (Data Definition)" (`<add_columns_clause>`, `<drop_columns_clause>`, `<add_constraint_clause>`, `<constraint_enforcement>`)
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "Non-Heterogeneous Alter Partition Clauses" … "Heterogeneous Alter Partition Clauses" (`<range_partition>`, `<partition_expression>`)
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "CREATE INDEX Statement (Data Definition)" (`<index_type>`, `<column_name_order_entry>`)
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "Window Functions and the Window Specification"
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE TABLE Statement (Data Definition)" (`<schema_flexibility>`, `<clientside_encryption>`)
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SAP HANA SQL Reference Guide for SAP HANA Platform" … "Expressions" (`TEXT`, `BINTEXT`, `<fulltext_elem>`)
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE TYPE Statement (Procedural)" (`<column_store_data_type>`)
> Source: SAP HANA Cloud, SAP HANA Database Property Graph Engine Reference, "CREATE GRAPH WORKSPACE Statement (Data Definition)" (`<source_columns_specification>`, `<column_name_list>`)

The headerless HDI forms (`.hdbtable`, `.hdbtabletype`, `.hdbstructure`, `.hdbindex`, `.hdbfulltextindex`, `.hdbstatistics`, `.hdbcollectionindex`, `.hdbgraphworkspace`, `.hdbmigrationtable` sections) are the same productions without the leading `CREATE`.

```ebnf
create_table        ::= [ "CREATE" ] [ table_type ] "TABLE" [ "IF" "NOT" "EXISTS" ] table_name table_contents  (* IF NOT EXISTS: data lake Relational Engine *)
                        [ "WITH" "ASSOCIATIONS" "(" ... ")" ] { table_option } ;
table_type          ::= "COLUMN" | "ROW" | "HISTORY" "COLUMN"
                      | ( "GLOBAL" | "LOCAL" ) "TEMPORARY" [ "COLUMN" | "ROW" ] ;
table_contents      ::= "(" table_element { "," table_element } ")"
                      | "LIKE" table_name ...                                         (* long tail *)
                      | [ "(" column_name { "," column_name } ")" ] [ "ADD" "(" table_element ")" ] "AS" ... ;
create_table_type   ::= [ "CREATE" ] "TYPE" type_name "AS" "TABLE" "(" table_element { "," table_element } ")" ... ;
alter_table_columns ::= "ALTER" "TABLE" table_name
                        ( "ADD" "(" table_element { "," table_element } ")"
                        | "ALTER" "(" table_element { "," table_element } ")"
                        | "DROP" "(" column_name { "," column_name } ")"
                        | "ADD" table_constraint
                        | "PARTITION" "BY" ... ) ... ;

table_element       ::= column_definition | table_constraint ;
column_definition   ::= column_name ( data_type [ "ARRAY" ] | "ALTER" ) { column_attribute } ;  (* "ALTER": in ALTER TABLE ... ALTER *)
column_attribute    ::= "NULL" | "NOT" "NULL" | [ "NOT" ] "HIDDEN"
                      | "DEFAULT" ( expression | "LOADABLE" )
                      | [ "CONSTRAINT" name ] ( "UNIQUE" [ index_type ] | "PRIMARY" "KEY" [ index_type ] | references_spec )
                      | "GENERATED" "ALWAYS" "AS" ( expression | "IDENTITY" [ "(" ... ")" ] | "ROW" ( "START" | "END" ) [ "COMMIT" ] )
                      | "GENERATED" "BY" "DEFAULT" "AS" "IDENTITY" [ "(" ... ")" ]
                      | "AS" expression                                               (* calculated field *)
                      | cs_or_ddic_type [ "(" ... ")" ]                               (* CS_INT, CS_FIXED(12, 2), DDIC_CHAR, ... *)
                      | "MEMORY" "THRESHOLD" ( integer | "NULL" )
                      | "CLIENTSIDE" "ENCRYPTION" ( [ "ON" ] "WITH" key_name [ "RANDOM" | "DETERMINISTIC" ] | "OFF" )
                      | ( "ENABLE" | "DISABLE" ) "SCHEMA" "FLEXIBILITY"
                      | "FUZZY" "SEARCH" ( "INDEX" on_off | "MODE" [ string | "NULL" ] )
                      | "PERSISTENT" "MEMORY" ( "ON" | "OFF" | "DEFAULT" )
                      | "COMMENT" string
                      | ( "COLUMN" | "PAGE" ) "LOADABLE"
                      | "NUMA" "NODE" ( "(" ... ")" | "NULL" ) [ "IMMEDIATE" | "DEFERRED" ]
                      | "AUDIT" ( "READ" | "NONE" )
                      | fulltext_elem ;                                               (* TEXT, BINTEXT, SHORTTEXT columns *)
fulltext_elem       ::= "LANGUAGE" ( "COLUMN" column_name | "DETECTION" "(" ... ")" )
                      | "MIME" "TYPE" ( "COLUMN" column_name | string )
                      | "SYNC" | "SYNCHRONOUS"
                      | ( "ASYNC" | "ASYNCHRONOUS" ) [ "FLUSH" [ "QUEUE" ] flush_queue ]
                      | "PHRASE" "INDEX" "RATIO" number | "CONFIGURATION" string | "TOKEN" "SEPARATORS" string
                      | ( "SEARCH" "ONLY" | "FAST" "PREPROCESS" | "TEXT" "ANALYSIS" ) on_off ;
flush_queue         ::= ( "EVERY" integer "MINUTES" | "AFTER" integer "DOCUMENTS" ) [ "OR" flush_queue ] ;
index_type          ::= "BTREE" | "CPBTREE" | "INVERTED" ( "HASH" | "VALUE" | "INDIVIDUAL" ) ;
on_off              ::= "ON" | "OFF" ;

table_constraint    ::= [ "CONSTRAINT" name ]
                        ( ( "PRIMARY" "KEY" | "UNIQUE" ) [ index_type ] "(" column_name [ "ASC" | "DESC" ] { "," ... } ")"
                        | "FOREIGN" "KEY" "(" column_name { "," column_name } ")" references_spec
                        | "CHECK" "(" condition ")"
                        | "PERIOD" "FOR" ... | "INDEX" ... ) ;                        (* long tail *)
references_spec     ::= "REFERENCES" table_name [ "(" column_name { "," column_name } ")" ]
                        { "ON" ( "UPDATE" | "DELETE" ) ( "CASCADE" | "RESTRICT" | "SET" ( "NULL" | "DEFAULT" ) ) }
                        [ [ "NOT" ] "ENFORCED" ] [ [ "NOT" ] "VALIDATED" ] [ "INITIALLY" ( "IMMEDIATE" | "DEFERRED" ) ] ;

table_option        ::= ( "PARTITION" | "SUBPARTITION" ) "BY" partition_scheme { "," partition_scheme }
                      | ... ;                                                         (* other options: long tail *)
partition_scheme    ::= "HASH" "(" partition_expr { "," partition_expr } ")" "PARTITIONS" ( integer | "GET_NUM_SERVERS" "(" ")" )
                      | "RANGE" "(" partition_expr { "," partition_expr } ")" [ [ "NO" ] "PRIMARY" "KEY" "CHECK" ] "(" part_range ... ")"
                      | "ROUNDROBIN" "PARTITIONS" ... ;
partition_expr      ::= column_name [ "AS" data_type ] | ( "YEAR" | "MONTH" | "HOUR" ) "(" column_name ")" ;

create_index        ::= [ "CREATE" ] ( [ "UNIQUE" ] [ index_type ] | "FULLTEXT" | "FUZZY" "SEARCH" | "HASH" | "BLOCK" "RANGE" )
                        "INDEX" index_name "ON" table_name "(" index_item [ "ASC" | "DESC" ] { "," ... } ")" ... ;
index_item          ::= column_name | "$" { "." name } ;                              (* document path of a collection index *)
create_statistics   ::= [ "CREATE" ] "STATISTICS" [ name ] "ON" table_name [ "(" column_name { "," column_name } ")" ] ... ;
window_spec         ::= "OVER" "(" [ window_name ] [ "PARTITION" "BY" expression { "," expression } ]
                        [ "ORDER" "BY" expression [ "ASC" | "DESC" ] [ "NULLS" ( "FIRST" | "LAST" ) ] { "," ... } ]
                        [ window_frame ] ")" ;
```

- `IF NOT EXISTS` before the table name is the data lake Relational Engine form (SAP HANA Cloud, Data Lake SQL Reference for Data Lake Relational Engine, "CREATE TABLE Statement for Data Lake Relational Engine" § Syntax); the SAP HANA database does not have it. The parser skips it and checks the rest of the statement as usual. It is highlighted as a clause phrase between the object kind and the table name.
- The column attributes may come in any order. Each one is recognized by its leading word or words (`FAST PREPROCESS`, `PAGE LOADABLE`), so columns named `text`, `language` or `comment` are not attributes. A word directly followed by a built-in data type starts the next column.
- The fulltext options belong to `TEXT`, `BINTEXT` and `SHORTTEXT` columns `[XSC]` `[XSA]`. The 2.0 grammar also allows a comma between them (`<fulltext_elem> [{, <fulltext_elem>}]`), but in an element list a `,` ends the column, and every example writes them space-separated. Only the space-separated form is parsed.
- `CS_*` / `DDIC_*` column store and DDIC types follow the data type. The Cloud reference keeps only the DDIC types.
- After the element list, `WITH ASSOCIATIONS (...)` is parsed (`docs/specs/diagnostics/syntax-rules.md`, *Views*). Every other table option (`UNLOAD PRIORITY`, `AUTO MERGE`, `WITH SYSTEM VERSIONING ...`, `COMMENT`, ...) is long tail. Only the column lists of `[SUB]PARTITION BY HASH | RANGE (...)` are validated, also after a `,` in a multi-level scheme. Range partition specs are skipped.
- The graph workspace column lists (`SOURCE | TARGET | KEY [COLUMN] <name> {, <name>}`, §4.4) have no parentheses. A list ends at the next clause word (catalog role `graph-workspace-clause`).
- **Highlighting**: the attribute, fulltext, index type, constraint and dynamic partition words are scoped by the clause phrases of §3.4, the graph workspace clause words by the `#graph-workspace-tables` region. Columns named `text`, `language` or `comment` keep their usual scope, and `source`, `target`, `label`, `validated` or `deferred` stay identifiers outside these clauses.

**Diagnostics** (`docs/specs/diagnostics/syntax-rules.md` `HANA-SYN-023` item 9): checked by the consuming clause parser (`src/analyzer/sql-clauses.ts`).

| Input | Rule | Span | Message |
| :--- | :--- | :--- | :--- |
| `("A" INT DEFAULT 1 "B" INT)` | `HANA-SYN-023` | `"B"` | `Expected ',' before column '"B"'.` |
| `("ID" INT NOT NULL PRIMARY KEY ("ID"))` | `HANA-SYN-023` | `PRIMARY` | `Expected ',' before table constraint 'PRIMARY'.` |
| `INDEX "I" ON "T" ("A" "B")` | `HANA-SYN-023` | `"B"` | `Expected ',' before index column '"B"'.` |
| `HASH INDEX "I" ON "C" ($."a" $."b")` | `HANA-SYN-023` | `$` | `Expected ',' before index column '$."b"'.` |
| `PARTITION BY HASH (a b)` | `HANA-SYN-023` | `b` | `Expected ',' before partitioning column 'b'.` |
| `OVER (PARTITION BY a b ORDER BY c)` | `HANA-SYN-023` | `b` | `Expected ',' before PARTITION BY item 'b'.` |
| `SOURCE COLUMN "A" "B"` | `HANA-SYN-023` | `"B"` | `Expected ',' before column '"B"'.` |
| `(a INT DEFALT 1)` | `HANA-SYN-021` | `DEFALT` | `Unknown keyword 'DEFALT' in column definition. Did you mean 'DEFAULT'?` |
| `(i INTEGER PRIMARYKEY)` | `HANA-SYN-021` | `PRIMARYKEY` | `Unknown keyword 'PRIMARYKEY' in column definition. Did you mean 'PRIMARY KEY'?` |
| `(a INTEGR)` | `HANA-SYN-021` | `INTEGR` | `Unknown data type 'INTEGR' in column definition. Did you mean 'INTEGER'?` |
| `(a MONEY)` | `HANA-SYN-046` | `MONEY` | `Unknown data type 'MONEY' in column definition: SAP HANA has no type of this name (SQL error 264).` |
| `CREATE TABLE (a INT)`, `DROP TABLE;` | `HANA-SYN-025` | `TABLE` | `Incomplete table definition: missing table name after 'TABLE'.`, `Incomplete DROP statement: missing object name after 'TABLE'.` |
| `CREATE TABLE t ()`, `ALTER TABLE t ADD ()` | `HANA-SYN-025` | `(` | `Incomplete table definition: missing column definition after '('.` |
| `(a VARCHAR())` | `HANA-SYN-025` | `(` | `Incomplete data type: missing the size of 'VARCHAR' after '('.` |
| `(a INT PRIMARY)`, `(a INT NOT)` | `HANA-SYN-025` | `PRIMARY`, `NOT` | `Incomplete column definition: missing 'KEY' after 'PRIMARY'.`, `... missing 'NULL' or 'HIDDEN' after 'NOT'.` |
| `(a INT DEFAULT)` | `HANA-SYN-025` | `DEFAULT` | `Incomplete column definition: missing a value after 'DEFAULT'.` |
| `FOREIGN KEY (a) u (a)` | `HANA-SYN-025` | `)` | `Incomplete table constraint: missing 'REFERENCES' after ')'.` |
| `ALTER TABLE t ADD c INT` | `HANA-SYN-025` | `ADD` | `Incomplete ALTER TABLE statement: missing '(' after 'ADD'.` |
| `CREATE INDEX i t (a)`, `CREATE INDEX i ON t` | `HANA-SYN-025` | `i`, `t` | `Incomplete index definition: missing 'ON' after 'i'.`, `... missing column list after 't'.` |

Every `HANA-SYN-023` has the QuickFix `Insert ','` and every `HANA-SYN-021` a `Replace` QuickFix. A missing required part is `HANA-SYN-025` (`docs/specs/diagnostics/syntax-rules.md` `HANA-SYN-025` item 10, with the views and `GRANT` statements that miss `AS`, a query or `TO`): a name after the object kind, the word after a committing word (`PRIMARY` -> `KEY`, `NOT` -> `NULL` | `HIDDEN`, `FOREIGN KEY (...)` -> `REFERENCES`, an index name -> `ON`), the parentheses of `ALTER TABLE ... ADD`, an element, column or type argument list, and a `DEFAULT` value. The committing words take `Insert '<keyword>'` and `ALTER TABLE ... ADD` takes `Enclose the column definitions in parentheses`; the other parts have no QuickFix. Any other token that the productions do not model is not a missing part: it ends validation of the statement silently (long tail): unknown attribute keywords, window frames, range partition specs, `ADJACENCY INDEX` field pairs, and `CREATE TABLE ... AS` subqueries.

### 4.13 User Groups & EXPLAIN PLAN `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "CREATE USERGROUP Statement (Access Control)" (`<connect_restriction_list>`, `<connect_restriction>`, `<client_ip_restriction>`, `<application_restriction>`)
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "ALTER USERGROUP Statement (Access Control)"
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE USERGROUP Statement (Access Control)" (`DISABLE USER ADMIN`)
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "ALTER USERGROUP Statement (Access Control)"
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "EXPLAIN PLAN Statement (Data Manipulation)" (Syntax 1 and 2)
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "EXPLAIN PLAN Statement (Data Manipulation)" (`<explain_plan_entry>`)

```ebnf
usergroup_stmt      ::= ( "CREATE" | "ALTER" ) "USERGROUP" usergroup_name { usergroup_clause } ;
usergroup_clause    ::= "NO" "GRANT" "TO" "CREATOR"
                      | "SET" "PARAMETER" string "=" string { "," string "=" string }
                      | "CLEAR" "PARAMETER" parameter_name { "," parameter_name }      (* ALTER *)
                      | ( "ENABLE" | "DISABLE" ) "PARAMETER" "SET" string               (* 'password policy' *)
                      | ( "ENABLE" | "DISABLE" ) "CLIENT" "CONNECT"
                      | ( "ENABLE" | "DISABLE" ) "USER" "ADMIN"                         (* [XSC] [XSA] (2.0) *)
                      | ( "ENABLE" | "DISABLE" ) "CONNECT" "RESTRICTION" ( name { "," name } | "ALL" )
                      | "DROP" "CONNECT" "RESTRICTION" ( name { "," name } | "ALL" )
                      | [ "ADD" | "ALTER" ] "CONNECT" "RESTRICTION" restriction_list ;
restriction_list    ::= restriction | "(" restriction { "," restriction } ")" ;
restriction         ::= restriction_name restriction_condition { restriction_condition } ;
restriction_condition ::= "AUTHENTICATION" value_list
                      | "IP" value_list
                      | "APPLICATION" [ "ALLOW" | "DENY" ] value_list ;
value_list          ::= string | "(" string { "," string } ")" ;

explain_plan        ::= "EXPLAIN" [ "RECOMPILED" ] "PLAN" [ "SET" "STATEMENT_NAME" "=" string ] "FOR"
                        ( statement                                                    (* query, CALL, DML *)
                        | "SQL" "PLAN" "CACHE" "ENTRY" plan_id [ "VARIANT" variant_id ] ) ;
```

- The references print `<connect_restriction>` without a name, but every example names it first (`CONNECT RESTRICTION (R1 IP ('1.2.3.4') APPLICATION ('hdbsql'))`, `ADD CONNECT RESTRICTION ("jumphost" IP ('1.2.3.4'))`), and `ENABLE | DISABLE | DROP CONNECT RESTRICTION <restriction_name>` refers to it. The parser requires the name.
- `CREATE USERGROUP` accepts the clauses of the `CREATE` syntax only (`NO GRANT TO CREATOR`, `SET PARAMETER`, `ENABLE | DISABLE PARAMETER SET`, `DISABLE CLIENT CONNECT`, `DISABLE USER ADMIN`, `CONNECT RESTRICTION`). The parser accepts the `ALTER` clauses on both and does not check which statement uses which.
- **Highlighting**: the user group clauses and the `EXPLAIN` header are scoped by the clause phrases of §3.4. `STATEMENT_NAME` is a keyword only in `EXPLAIN [RECOMPILED] PLAN SET STATEMENT_NAME`; elsewhere it is the column of the `EXPLAIN_*` views.
- The `SET` of `EXPLAIN PLAN SET STATEMENT_NAME`, of `SET PARAMETER` and of `ALTER SYSTEM ... SET (...) = ...` assigns no column. `HANA-SYN-024` checks `<column> = <expr>` assignments only after `UPDATE`, `MERGE ... THEN UPDATE` and `[RE]SIGNAL` (`docs/specs/diagnostics/syntax-rules.md`): the consuming parser in `UPDATE` and `SIGNAL`, the operator heuristic in `MERGE`.

**Diagnostics**: checked by the consuming clause parser (`src/analyzer/sql-clauses.ts`).

| Input | Rule | Span | Message |
| :--- | :--- | :--- | :--- |
| `CONNECT RESTRICTION (r1 IP ('a') r2 IP ('b'))` | `HANA-SYN-023` | `r2` | `Expected ',' before connect restriction 'r2'.` |
| `CREATE USERGROUP g SET PARAMETR 'a' = 'b'` | `HANA-SYN-021` | `PARAMETR` | `Unknown keyword 'PARAMETR' after 'SET'. Did you mean 'PARAMETER'?` |
| `... ENABLE PARAMETER SET 'password policy' junk` | `HANA-SYN-042` | `junk` | `Unexpected 'junk' after user group clause; expected 'ADD', 'ALTER', 'CLEAR', 'CONNECT', 'DISABLE', 'DROP', 'ENABLE', 'NO', 'SET', ';'.` |
| `EXPLAIN PLAN SET STATEMENT_NAME = 'x' FRO SELECT ...` | `HANA-SYN-021` | `FRO` | `Unknown keyword 'FRO' after ''x''. Did you mean 'FOR'?` |
| `ALTER USERGROUP g SET 'k' = 'v'` | `HANA-SYN-025` | `SET` | `Incomplete user group: missing 'PARAMETER' after 'SET'.` (QuickFix `Insert 'PARAMETER'`) |
| `ALTER USERGROUP g ENABLE RESTRICTION ALL` | `HANA-SYN-025` | `ENABLE` | `Incomplete user group: missing 'CONNECT' after 'ENABLE'.` (QuickFix `Insert 'CONNECT'`) |
| `CREATE USERGROUP g` + newline + `DROP USERGROUP g;` | `HANA-SYN-025` | `DROP` | `Missing ';' at end of preceding statement before 'DROP'.` (QuickFix `Insert ';'`; `docs/specs/diagnostics/syntax-rules.md` `HANA-SYN-025` item 5) |
| `ALTER USERGROUP g DISABLE;` | `HANA-SYN-025` | `DISABLE` | `Incomplete user group: missing 'PARAMETER', 'CLIENT', 'USER' or 'CONNECT' after 'DISABLE'.` (one `Insert` per choice) |
| `EXPLAIN PLAN SELECT ...` | `HANA-SYN-025` | `PLAN` | `Incomplete EXPLAIN PLAN statement: missing 'FOR' after 'PLAN'.` (QuickFix `Insert 'FOR'`) |

The explained statement gets the same checks as on its own. A missing `,` inside a `value_list` (`IP ('a' 'b')`) is `HANA-SYN-023` (`Expected ',' before IP address ''b''.`).

### 4.14 Anonymization Views `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "CREATE VIEW Statement (Data Definition)" § Syntax, § WITH ANONYMIZATION
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "ALTER VIEW Statement (Data Definition)" § Syntax
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "REFRESH VIEW Statement (Data Definition)" § Syntax
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE VIEW Statement (Data Definition)" § WITH ANONYMIZATION clause
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "ALTER VIEW Statement (Data Definition)", "REFRESH VIEW Statement (Data Definition)"
> Source: SAP HANA Cloud, SAP HANA Database Data Anonymization Guide, "Parameters (k-Anonymity)", "Parameters (l-Diversity)", "Parameters (Differential Privacy)"
> Source: SAP HANA Cloud, SAP HANA Database Data Anonymization Guide, "Recoding Schemes", "Generalization Hierarchies" … "Unmasking an Anonymized View", "GET_ANONYMIZATION_VIEW_STATISTICS", "KPI Parameters"
> Source: SAP HANA Data Anonymization Guide, "Parameters (k-Anonymity)", "Parameters (l-Diversity)", "Parameters (Differential Privacy)", "Generalization Hierarchies" … "KPI Parameters"

```ebnf
anonymized_view    ::= [ "CREATE" ] "VIEW" view_name ... "AS" query [ "WITH" "ASSOCIATIONS" "(" ... ")" ]
                       "WITH" "ANONYMIZATION" anonymization ... ;      (* not with OR REPLACE *)
alter_view_anon    ::= "ALTER" "VIEW" view_name "WITH" "ANONYMIZATION" anonymization ;
refresh_view       ::= "REFRESH" "VIEW" view_name "ANONYMIZATION" ;

anonymization      ::= "(" "ALGORITHM" algorithm_name
                           [ "PARAMETERS" string_literal ]                     (* view-level JSON *)
                           { "COLUMN" column_name "PARAMETERS" string_literal } (* column-level JSON *)
                       ")" ;
algorithm_name     ::= "'K-ANONYMITY'" | "'L-DIVERSITY'" | "'DIFFERENTIAL_PRIVACY'" ;
```

- In `CREATE VIEW`, the clause follows `WITH STRUCTURED PRIVILEGE CHECK` and comes before `WITH CHECK OPTION`, `WITH READ ONLY`, the cache clause and the structured filter checks. `CREATE OR REPLACE VIEW` cannot take it.
- `<column_name>` must be a name of the view's column list. The view must be refreshed (`REFRESH VIEW ... ANONYMIZATION`) before it can be queried, and after each `ALTER VIEW ... WITH ANONYMIZATION`.
- Both strings hold JSON. The keys are listed below. They are values to the parser, which does not check them.
- Doc conflicts, recorded and not resolved: the Cloud references print `<anonymization_clause> ::= ( ALGORITHM '<algorithm_name>' ... )` inside `WITH ANONYMIZATION ( ... )`, which gives two pairs of parentheses, while every example in both editions has one pair. The Cloud production also lists the algorithm names unquoted, and the examples quote them. The parser follows the examples: one pair, a quoted name.
- `GRANT UNMASKED ON <view> TO <grantee>` `[CLOUD]` (Data Anonymization Guide, _Unmasking an Anonymized View_): a grantee with `UNMASKED` reads the original values through the same view.

**JSON parameters** (`docs/specs/catalogs` has no JSON schema for them yet; key, type, where it goes):

| Key | Type | Level | Algorithms | Notes |
| :--- | :--- | :--- | :--- | :--- |
| `k` | number, `> 1` | view | k-anonymity, l-diversity | required |
| `l` | number, `0 < l <= k` | view | l-diversity | required |
| `loss` | number `0 ... 1`, default `0` | view | k-anonymity, l-diversity | share of rows that may be suppressed |
| `recoding` | `global_full_domain` (default), `multi_dimensional_strict`, `multi_dimensional_relaxed` | view | k-anonymity, l-diversity | `[CLOUD]` only |
| `data_change_strategy` | `restricted`, `static`, `qualified` (default), `qualified_best_effort` (k / l), `suppress_new_or_changed_data` (differential privacy) | view | all | |
| `is_sequence` | boolean | column | all | exactly one column |
| `is_quasi_identifier` | boolean | column | k-anonymity, l-diversity | at least one column |
| `is_sensitive` | boolean | column | l-diversity (one or more), differential privacy (exactly one) | |
| `hierarchy` | object: `embedded` (array of paths), or `view`, or `function` + `levels`, each with an optional `schema` | column | k-anonymity, l-diversity | `schema` is required for `view` / `function` on `[XSC]` `[XSA]` `[HDI]` and optional on `[CLOUD]` (default: current schema) |
| `suppression_symbol` | string or null, default `"*"` | column | k-anonymity, l-diversity | |
| `weight` | number `>= 0`, default `1.0` | column | k-anonymity, l-diversity | the weights must not all be 0 |
| `min`, `max` | number `>= 0` | column | k-anonymity, l-diversity | generalization level bounds |
| `epsilon`, `sensitivity` | number `> 0` | column | differential privacy | required on the sensitive column |

- **Hierarchy objects:** a hierarchy view lists the values per level (a `HIERARCHY(...)` view works, §4.5). A hierarchy function is a scalar UDF `(<value> NVARCHAR, <level> INTEGER) RETURNS NVARCHAR` that maps a value to its generalization at a level; `levels` gives the number of levels. Level 0 holds the original values, so the order is the reverse of a §4.5 hierarchy, where the root is level 1.
- **Statistics:** `CALL GET_ANONYMIZATION_VIEW_STATISTICS('get_names' | 'get_values', NULL, '<schema>', '<view>')` returns the KPI names (`table.*`, `tagging.*`, `model.*`, `hierarchies.*`, `result.*`) with descriptions or values (catalog: `builtin-functions.json`). Platform types `ACTION` as `VARCHAR(16)`; Cloud gives no type.
- **System views:** `ANONYMIZATION_VIEWS`, `ANONYMIZATION_VIEW_COLUMNS`, `M_ANONYMIZATION_VIEWS` (both editions).

**Platform vs. Cloud:** the statements are the same. Cloud adds `recoding`, makes `hierarchy.schema` optional, and documents `UNMASKED` on anonymized views and anonymizing data that comes from remote sources (a virtual table as the view's source; no extra syntax).

**Analyzer** (`src/analyzer/sql-clauses.ts`, `docs/specs/diagnostics/syntax-rules.md` `HANA-SYN-042`): the consuming parser checks the clause in `[CREATE] VIEW` (also headerless `.hdbview`) and `ALTER VIEW`, and the `REFRESH VIEW` statement. `ANONYMIZATION` has the catalog role `parser-owned-paren`, so the comma heuristic no longer reads `ANONYMIZATION ( ALGORITHM '...'` as a call with a missing `,` (`HANA-SYN-023`). The algorithm name is compared without letter case.

| Input | Rule | Span | Message |
| :--- | :--- | :--- | :--- |
| `ALTER VIEW v WITH (ALGORITHM 'K-ANONYMITY')` | `HANA-SYN-025` | `WITH` | `Incomplete anonymization clause: missing 'ANONYMIZATION' after 'WITH'.` (QuickFix `Insert 'ANONYMIZATION'`; a word after `WITH` is long tail) |
| `WITH ANONYMISATION (ALGORITHM 'K-ANONYMITY')` (`CREATE VIEW`, `ALTER VIEW`) | `HANA-SYN-021` | `ANONYMISATION` | `Unknown keyword 'ANONYMISATION' after 'WITH'. Did you mean 'ANONYMIZATION'?` (a near-miss of `ASSOCIATIONS` too; no comma is reported inside the group) |
| `WITH ANONYMIZATION (ALGORITM 'K-ANONYMITY')` | `HANA-SYN-021` | `ALGORITM` | `Unknown keyword 'ALGORITM' after '('. Did you mean 'ALGORITHM'?` |
| `WITH ANONYMIZATION ('K-ANONYMITY')` | `HANA-SYN-025` | `(` | `Incomplete anonymization clause: missing 'ALGORITHM' after '('.` (QuickFix `Insert 'ALGORITHM'`, giving `(ALGORITHM 'K-ANONYMITY')`) |
| `(ALGORITHM 'K-ANONIMITY')` | `HANA-SYN-042` | `'K-ANONIMITY'` | `Unknown anonymization algorithm 'K-ANONIMITY'; expected 'K-ANONYMITY', 'L-DIVERSITY', 'DIFFERENTIAL_PRIVACY'. Did you mean 'K-ANONYMITY'?` (QuickFix replaces the string; `-` and `_` are compared as one, so `'DIFFERENTIAL-PRIVACY'` gets the fix too) |
| `(ALGORITHM K)` | `HANA-SYN-042` | `K` | `Unexpected 'K' after 'ALGORITHM'; expected an algorithm name string (...).` |
| `WITH ANONYMIZATION ()`, `(COLUMN a ...)` | `HANA-SYN-025` | `(` | `Incomplete anonymization clause: missing 'ALGORITHM <name>' after '('.` |
| `CREATE OR REPLACE VIEW ... WITH ANONYMIZATION (...)` | `HANA-SYN-042` | `OR REPLACE` | `'OR REPLACE' cannot be combined with 'WITH ANONYMIZATION'; drop the view and create it again.` |
| `... COLUMN a PARAMETERS '{}' PARAMETERS '{...}'` | `HANA-SYN-042` | `PARAMETERS` | `View-level 'PARAMETERS' must come before the first 'COLUMN' of an anonymization clause.` |
| `... COLUMN a)` | `HANA-SYN-025` | `a` | `Incomplete anonymization clause: missing 'PARAMETERS <json>' after 'a'.` |
| `... COLUMN a '{}'` | `HANA-SYN-025` | `a` | `Incomplete anonymization clause: missing 'PARAMETERS' after 'a'.` (QuickFix `Insert 'PARAMETERS'`) |
| `... PARAMETERS 3` | `HANA-SYN-042` | `3` | `Unexpected '3' after 'PARAMETERS'; expected a JSON parameter string.` |
| `REFRESH VIEW v ANONYMISATION` | `HANA-SYN-021` | `ANONYMISATION` | `Unknown keyword 'ANONYMISATION' after 'v'. Did you mean 'ANONYMIZATION'?` |
| `REFRESH VIEW v;`, `REFRESH VIEW v x;` | `HANA-SYN-025` | `v` | `Incomplete REFRESH VIEW statement: missing 'ANONYMIZATION' after 'v'.` (QuickFix `Insert 'ANONYMIZATION'`) |

Long tail: `WITH ANONYMIZATION` after another view option (`WITH STRUCTURED PRIVILEGE CHECK WITH ANONYMIZATION (...)`) is skipped with the rest of the options, the JSON keys and values are not checked, and neither is whether a `COLUMN` is in the view's column list.

**Highlighting**: `WITH ANONYMIZATION`, `ALGORITHM` before `'`, and `ANONYMIZATION` before `;` or the line end (`REFRESH VIEW v ANONYMIZATION`) are clause phrases (§3.4). A column named `algorithm` or `anonymization` elsewhere stays an identifier.

### 4.15 Full-Text Search, Text Analysis & Text Mining `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "CONTAINS Predicate" § Syntax
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "CONTAINS Predicate" § Syntax
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "SCORE Function (Miscellaneous)", "GROUP_SCORE Function (Miscellaneous)" § Syntax
> Source: SAP HANA Search Developer Guide, "Search Queries with CONTAINS" § Search Operators and Syntax, "Available Fuzzy Search Options", "Full-Text Index Parameters"
> Source: SAP HANA Cloud, SAP HANA Database Search Developer Guide, "Available Fuzzy Search Options"
> Source: SAP HANA Search Developer Guide, "Interface of sys.esh_config()", "Interface of sys.esh_search()"; Cloud: "Interface of sys.esh_config()", "Interface of sys.esh_search()"
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Text Mining: TM_CATEGORIZE_KNN Function" … "Text Mining: TM_GET_SUGGESTED_TERMS Function" § Syntax
> Source: SAP HANA Text Mining Developer Guide, "Text Mining SQL API Example Application"
> Source: SAP HANA Text Analysis Developer Guide, "Stored Procedures for Managing Text Analysis and Text Mining Resources", "Using the Text Analysis SQL API"
> Source: SAP HANA Cloud Migration Guide, "FULLTEXT INDEX", "TEXT MINING", "OLD API VERSIONS OF ENTERPRISE SEARCH"

**`CONTAINS` predicate.** The Cloud reference prints the same production without `LINGUISTIC`, `LANGUAGE` and `FULLTEXT`. The Cloud migration guide lists `LINGUISTIC` and `FULLTEXT(...)` as removed. The Cloud topic's syntax block is also garbled (`<search_specifier><search_type>] [  ::=`), so the Platform production is the reference:

```ebnf
contains_predicate ::= "CONTAINS" "(" contains_columns "," string_literal [ "," search_specifier ] ")" ;
contains_columns   ::= "*" | column_name | "(" column_name { "," column_name } ")" ;
search_specifier   ::= [ search_type ] [ specifier2 { "," specifier2 } ]       (* default: EXACT *)
                     | specifier2 { "," specifier2 } ;
search_type        ::= "EXACT" [ "(" string_literal ")" ]
                     | "FUZZY" [ "(" fuzzy_params ")" | "(" "(" fuzzy_params ")" { "," "(" fuzzy_params ")" } ")" ]
                     | "LINGUISTIC" [ "(" string_literal ")" ] ;                (* [XSC] [XSA] [HDI] *)
fuzzy_params       ::= float_literal [ "," string_literal ] | "NULL" "," string_literal ;
specifier2         ::= "WEIGHT" "(" float_literal { "," float_literal } ")"
                     | "LANGUAGE" "(" string_literal ")"                       (* [XSC] [XSA] [HDI] *)
                     | "FULLTEXT" "(" ( "ON" | "OFF" | "AUTOMATIC" ) ")" ;     (* [XSC] [XSA] [HDI] *)
```

- `FUZZY(<f>)`: `<f>` from 0.0 (very fuzzy) to 1.0 (exact). The option string holds `name=value` pairs separated by commas (`'textSearch=compare, minTextScore=0.6'`). One `(...)` pair per column when the options differ by column. `WEIGHT` takes one value per (expanded) column.
- Search string operators (inside the literal): blank = AND, `OR`, `-` (not; never right after `OR`), `"..."` (exact phrase), `*` (0 or more characters), `?` (one character). Brackets are not operators.

**`SCORE()` / `GROUP_SCORE()`** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: `SCORE()` alone returns the relevance of the current row's `CONTAINS` match. `SCORE(<search> IN <columns>)` and `GROUP_SCORE(<search> IN <columns>)` score directly. The column list is `<col> [<scoring_type>]`, `( <col> [<scoring_type>] {, ...} )`, `( <col> {, <col>} ) <scoring_type>` or `* [<scoring_type>]`. `<scoring_type>` is `EXACT | FUZZY [<options>]` or `LINEAR | GAUSSIAN | LOGARITHMIC <details>`. The options are keyword phrases (`ABBREVIATION SIMILARITY <v>`, `AND THRESHOLD <v>`, `MINIMAL SCORE <v>`, `SEARCH MODE '<mode>'`, `SIMILARITY CALCULATION MODE '<mode>'`, `SPELL CHECK FACTOR <v>`, `TOKEN SEPARATORS '<chars>'`, ...). The catalog entries (`builtin-functions.json`) list them with the value ranges.

**Fuzzy search options** (option string of `FUZZY(...)`; most have a `SCORE` keyword phrase too). Both editions document the options in one table each. Values, defaults and types as printed, typos normalized (`0.0..1.0, 0.9` → `0.0..1.0`):

| Option | Short | Values | Default (Platform / Cloud) | Column types (Platform / Cloud) | Platform |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `abbreviationSimilarity` | `abs` | 0.0..1.0 | 0.0 | Text | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `andSymmetric` | `as` | `on`, `off`, `true`, `false` | off | Text | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `andThreshold` | `at` | 0.0..1.0 | 1.0 | Text | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `bestMatchingTokenWeight` | `bmtw` | 0.0..1.0 | 0 | Text | `[XSC]` `[XSA]` `[HDI]` |
| `composeWords` | `cw` | 1..5 | 1 | Text | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `compoundWordWeight` | `cww` | 0.0..1.0 | 0.9 | Text | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `considerNonMatchingTokens` | `cnmt` | `input`, `table`, `all`, `min`, `max` | max | Text | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `decomposeWords` | `dw` | 1..5 | 1 | Text | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `emptyMatchesNull` | `emn` | `on`, `off`, `true`, `false` | off | Text, String, Date / NVARCHAR, DATE | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `emptyScore` | `es` | 0.0..1.0 | not set | Text, String, Date / NVARCHAR, DATE | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `errorDevaluate` | `ed` | 0.0..1.0 | 0.9 | NVARCHAR, DATE | `[CLOUD]` |
| `excessTokenWeight` | `etw` | 0.0..1.0 | 1.0 / 0.0 | Text | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `fuzzySubstringMatch` | `fsm` | `off`, `false`, `anywhere`, `beginning` | off | NVARCHAR, DATE | `[CLOUD]` |
| `interScriptMatching` | `ism` | `on`, `off`, `true`, `false` | off | Text, String / NVARCHAR | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `lengthTolerance` | `lt` | 0.0..1.0 | 0.5 | NVARCHAR | `[CLOUD]` |
| `maxDateDistance` | `mdd` | 0..100 | 0 | Date | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `minSearchLength` | `msl` | integer > 0 | not set (4) | NVARCHAR | `[CLOUD]` |
| `minTextScore` | `mts` | 0.0..1.0 | 0.0 | Text | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `phraseCheckFactor` | `pcf` | 0.1..1.0 | 1.0 | Text | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `returnAll` | `ra` | `on`, `off`, `true`, `false` | off | Text, String, Date / NVARCHAR, DATE | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `scoreFunction` | `sf` | `linear`, `gaussian`, `logarithmic` | not set | Numeric | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `scoreFunctionDecay` | `sfd` | 0 <= decay < 1 (linear), 0 < decay < 1 (gaussian) | 0.5 | Numeric | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `scoreFunctionOffset` | `sfo` | >= 0 | 0 | Numeric | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `scoreFunctionScale` | `sfs` | > 0 | not set | Numeric | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `searchMode` | `sm` | `string`, `text`, `postcode`, `housenumber`, `alphanum`, `identifier`, `alphanum_identifier` | String / — | Text / NVARCHAR | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `similarCalculationMode` | `scm` | `search`, `compare`, `symmetricsearch`, `substringsearch`, `searchcomparesee`, `typeaheadsee` | compare | Text, String / NVARCHAR | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `spellCheckFactor` | `scf` | 0.0..1.0 | 0.9 | Text, String / NVARCHAR | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `stopwordListId` | `sli` | — | — | Text | `[XSC]` `[XSA]` `[HDI]` |
| `stopwordTable` | `st` | — | not set | Text | `[XSC]` `[XSA]` `[HDI]` |
| `termMappingListId` | `tmli` | — | — | Text, String / NVARCHAR | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `termMappingTable` | `tmt` | — | not set | Text, String / NVARCHAR | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` |
| `textSearch` | `ts` | `fulltext`, `compare`, `compareauto` | fulltext | Text, String, Date, Numeric | `[XSC]` `[XSA]` `[HDI]` |
| `unmatchedStopwordScore` | `uss` | 0.0..1.0 | 0.98 | Text | `[XSC]` `[XSA]` `[HDI]` |

**Full-text index options** `[XSC]` `[XSA]` (`CREATE | ALTER FULLTEXT INDEX`, and `TEXT` / `BINTEXT` / `SHORTTEXT` columns): the options of `fulltext_elem` in §4.12, plus `TEXT MINING { ON | OFF }`, `TEXT MINING CONFIGURATION '<name>'` and `TEXT MINING CONFIGURATION OVERLAY '<xml>'`. A fulltext index, the `TEXT` / `BINTEXT` / `SHORTTEXT` types, the `INDEXING_*`, `SNIPPETS`, `HIGHLIGHTED`, `LANGUAGE`, `MIMETYPE` and `PLAINTEXT` functions and `TA_ANALYZE` are not in SAP HANA Cloud (the migration converts the index to a fuzzy search index). `DOCUMENT_OBJECT` appears only in that list of removed functions, so it is not cataloged (negative result: no definition, example or other mention in the SAP guides).

**Text mining table functions** `[XSC]` `[XSA]` `[HDI]`. They work on the reference documents of a fulltext index with `TEXT MINING ON`. SAP HANA Cloud replaces them with PAL procedures (`_SYS_AFL.PAL_TF_ANALYSIS`, `PAL_TMGETRELATEDTERM`, ...).

```ebnf
tm_call        ::= tm_function "(" tm_input tm_search tm_return { "," tm_return } ")" ;   (* "," only between TM_CATEGORIZE_KNN returns *)
tm_function    ::= "TM_GET_RELATED_TERMS" | "TM_GET_RELEVANT_TERMS" | "TM_GET_SUGGESTED_TERMS"
                 | "TM_GET_RELATED_DOCUMENTS" | "TM_GET_RELEVANT_DOCUMENTS" | "TM_CATEGORIZE_KNN" ;
tm_input       ::= "TERM" string_literal [ "LANGUAGE" string_literal ]                     (* RELATED_TERMS, SUGGESTED_TERMS, RELEVANT_DOCUMENTS *)
                 | "DOCUMENT" ( string_literal | "(" subquery ")" ) [ "LANGUAGE" string_literal ] [ "MIME" "TYPE" string_literal ]
                 | "DOCUMENT" "IN" "FULLTEXT" "INDEX" "WHERE" condition ;
tm_search      ::= "SEARCH" [ "NEAREST" "NEIGHBORS" ( integer | "DEFAULT" ) ] column_name   (* NEAREST NEIGHBORS: TM_CATEGORIZE_KNN *)
                   "FROM" table_name [ "WHERE" condition ] [ "WITH" "TERM" "TYPE" string_literal { "," string_literal } ] ;
tm_return      ::= "RETURN" [ "PRINCIPAL" "COMPONENTS" integer ] [ "CLUSTERING" [ string_literal ] ] [ "CORRELATION" ]
                   [ "HIGHLIGHTED" ]                                                          (* document functions *)
                   "TOP" ( integer | "DEFAULT" )
                   [ column_name [ "AS" alias ] { "," column_name [ "AS" alias ] } ]           (* document functions *)
                 | "RETURN" "TOP" ( integer | "DEFAULT" ) column_name "FROM" table_name
                   [ "JOIN" column_name "ON" column_name "=" column_name ] ;               (* TM_CATEGORIZE_KNN *)
```

- `CLUSTERING` algorithms: `'SINGLE_LINKAGE'`, `'COMPLETE_LINKAGE'`, `'AVG_DISTANCE_WITHIN'`, `'AVG_DISTANCE_BETWEEN'`, `'WARD'`.
- Result columns are in the catalog (`returnDescription`): terms `RANK, TERM, NORMALIZED_TERM, TERM_TYPE, TERM_FREQUENCY, DOCUMENT_FREQUENCY, SCORE`, documents `RANK, <RETURN columns>, TOTAL_TERM_COUNT, TERM_COUNT, ..., SCORE`, categories `RANK, CATEGORY_SCHEMA, CATEGORY_TABLE, CATEGORY_COLUMN, CATEGORY_VALUE, NEIGHBOR_COUNT, SCORE`, plus `CORRELATIONS`, `FACTORS`, `ROTATED_FACTORS`, `CLUSTER_*` and `HIGHLIGHTED_*` when requested. The catalog once had four of them as scalar functions returning `ARRAY`.

**Text analysis procedures** `[XSC]` `[XSA]` `[HDI]` (catalog category `text-analysis`): `TA_ANALYZE(DOCUMENT_BINARY, DOCUMENT_TEXT, INOUT LANGUAGE_CODE, INOUT MIME_TYPE, TOKEN_SEPARATORS, LANGUAGE_DETECTION, CONFIGURATION_SCHEMA_NAME, CONFIGURATION, RETURN_PLAINTEXT, OUT TA_ANNOTATIONS, OUT PLAINTEXT)` runs text analysis on one document. Its annotation table mirrors `$TA_<index>` (`cgul-text-analysis.md` §5.5). `TEXT_CONFIGURATION_CREATE(<schema>, <name>, <type>, <data BLOB>)`, `TEXT_CONFIGURATION_DROP(<schema>, <name>, <type>)` and `TEXT_CONFIGURATION_CLEAR(<schema> [, <name> [, <type>]])` manage schema-stored resources. A rule set is created as `hdbtextrule` but dropped as `textrule`, and a dictionary as `hdbtextdict` / `textdict`.

**Enterprise search** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: `CALL SYS.ESH_SEARCH('<request>', ?)` and `CALL SYS.ESH_CONFIG('<request>', ?)` are built-in procedures `(IN request NCLOB, OUT response TABLE (response NCLOB))` with the same interface in both editions. The request is JSON in a string literal (OData-style URIs, `/v<api_version>/...`). Like `EXECUTE IMMEDIATE`, it gets no embedded highlighting (§5). Cloud does not accept API versions older than 2.0 SPS 04. The `@EnterpriseSearch.*` / `@Search.*` annotations of the search models are recorded in `docs/specs/grammars/cds.md` §3.4.

**Analyzer**: `SCORE`, `GROUP_SCORE` and the six `TM_*` functions have the catalog roles `special-call` and `clause-syntax-call`. The comma (`HANA-SYN-023`) and operator (`HANA-SYN-024`) checks, in the consuming parser and in the heuristics, skip their top level and the column list after `IN` inside `SCORE` / `GROUP_SCORE` (`docs/specs/diagnostics/syntax-rules.md`). No consuming parser validates the clauses yet (long tail).

**Highlighting** (§3.4): `EXACT`, `FUZZY`, `LINGUISTIC` before `(` / `)` / `;` or a scoring option keyword, `WEIGHT (`, `FULLTEXT (ON | OFF | AUTOMATIC)`, `TEXT MINING [CONFIGURATION [OVERLAY]]` before `ON` / `OFF` / `'`, and the text mining clause words (`TERM` / `DOCUMENT` before `'`, `SEARCH [NEAREST NEIGHBORS]` before `<column> FROM`, `WITH TERM TYPE`, `PRINCIPAL COMPONENTS`). Inside a `TM_*` call the region `#text-mining-call` also scopes `SEARCH` with its column and `FROM` on later lines and `TERM` / `DOCUMENT` with the string on the next line. Columns named `exact`, `fuzzy`, `weight`, `search` or `term` keep the identifier scope in a select list. `EXACT,` (a bare search type followed by `,`) stays unscoped, since a select list `exact, fuzzy` looks the same.

### 4.16 Remote Sources, Virtual Tables, SQL on Files, Role Groups & AI `[CLOUD]`

> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "CREATE REMOTE SOURCE Statement (Access Control)" § Syntax
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "CREATE VIRTUAL TABLE Statement (Data Definition)" § Syntax (`<remote_location_clause>`, `<sof_location_clause>`, `<file_source_property_clause>`, `<remote_property_clause>`)
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "CREATE REMOTE SUBSCRIPTION Statement (Miscellaneous)" § Syntax
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "CREATE ROLEGROUP Statement (Access Control)", "ALTER ROLEGROUP Statement (Access Control)", "GRANT Statement (Access Control)" § Syntax
> Source: SAP HANA Cloud, SAP HANA Database SQL on Files Guide, "Create a Virtual Table", "Built-In Procedures" … "GET_VIRTUAL_TABLE_FILE_PARTITIONS Function"
> Source: SAP HANA Cloud, SAP HANA Database Data Access Guide, "Create an SAP HANA Cloud, SAP HANA Database Remote Source" … "Create a MySQL Remote Source", "Verify a Remote Source", "Check Virtual Table Definitions", "Configure Remote Source Hint Pushdown", "List Current Properties for a Remote Source"
> Source: SAP HANA Cloud Multitenancy Guide, "Role Groups", "Creating Workload Classes Per Database Tenant"
> Source: SAP HANA Cloud, SAP HANA Database AI Development Guide, "Functions" … "NLP_VECTOR_EMBEDDING_MODELS System View"
> Source: SAP HANA Hadoop Integration, "Create a Virtual Function" … "Create a Remote Source" (`[XSC]`, 2.0 SPS 07)

```ebnf
create_remote_source  ::= "CREATE" "REMOTE" "SOURCE" name "ADAPTER" adapter_name
                          [ "AT" "LOCATION" ( "DPSERVER" | "AGENT" name | "AGENT" "GROUP" name ) ]
                          [ "CONFIGURATION" "FILE" string_literal ] "CONFIGURATION" string_literal
                          [ "WITH" "CREDENTIAL" "TYPE" ( "'PASSWORD'" | "'JWT'" | "'X509'" "PSE" name ) [ "USING" string_literal ] ] ;

create_virtual_table  ::= "CREATE" "VIRTUAL" "TABLE" [ schema "." ] name [ table_contents ]
                          [ "PROPERTY" string_literal "=" string_literal ]          (* SQL on Files guide only *)
                          "AT" ( remote_location | sof_location )
                          [ "WITH" "REMOTE" ]                                        (* SDA hanaodbc / iqodbc / aseodbc *)
                          [ "REMOTE" "PROPERTY" "'dataprovisioning_parameters'" "=" string_literal ]
                          [ "AS" file_format { file_option } ] ;
remote_location       ::= quoted_identifier "." quoted_identifier "." quoted_identifier "." quoted_identifier ;
                                                             (* "<source>"."<database>" | "<NULL>"."<schema>"."<object>" *)
sof_location          ::= name "." ( quoted_identifier | string_literal ) ;          (* "<source>"."<file_path>" *)
file_format           ::= "CSV" | "PARQUET" | "DELTA" | "ICEBERG" ;
file_option           ::= "FIELD" "DELIMITED" "BY" string_literal | "ESCAPE" string_literal
                        | "SKIP" "FIRST" integer "ROW" | "COLUMN" "LIST" "IN" "FIRST" "ROW"
                        | ( "DATE" | "TIME" | "TIMESTAMP" ) "FORMAT" string_literal
                        | "FILE" "COLUMN" "LIST" "(" integer { "," integer } ")"     (* not for DELTA / ICEBERG *)
                        | "PARTITION" "BY" column_name { "," column_name } ;

create_remote_subscription ::= "CREATE" "REMOTE" "SUBSCRIPTION" [ schema "." ] name
                          ( "ON" [ schema "." ] virtual_table | "AS" "(" subquery ")" )
                          [ "WITH" "SCHEMA" "CHANGES" ]
                          ( "TARGET" "TABLE" table_name [ change_columns ] | "TARGET" "TASK" ... | "PROCEDURE" ... ) ;

rolegroup_stmt        ::= "CREATE" "ROLEGROUP" name [ "FOR" "GRANTS" ( "ON" "TENANT" "OBJECTS" | "TO" "TENANT" "USERS" ) ]
                          [ "NO" "GRANT" "TO" "CREATOR" ] [ "ENABLE" "ROLE" "ADMIN" ]
                        | "ALTER" "ROLEGROUP" name ( "ENABLE" | "DISABLE" ) "ROLE" "ADMIN"
                        | "DROP" "ROLEGROUP" name ;
role_in_group         ::= ( "CREATE" | "ALTER" ) "ROLE" name "SET" "ROLEGROUP" name | "ALTER" "ROLE" name "UNSET" "ROLEGROUP" ;
grant_in_group        ::= "GRANT" role { "," role } "TO" grantee [ "WITH" "ADMIN" "OPTION" ] [ "USING" "GROUP" ] ;
hint_list             ::= "WITH" "HINT" "(" hint [ "REMOTE" ] { "," hint [ "REMOTE" ] } ")" ;
```

- **Adapters** used in the guides (`ADAPTER "<name>"`): `hanaodbc`, `iqodbc`, `aseodbc`, `abapodbc`, `file` (SQL on Files), `deltasharing`, `icebergcatalog`, `sapgenaihub` (generative AI hub), `bigqueryrest`, `athena`, `snowflake`, `azuresql`, `mysql`, `oracleoci`, `excelonline`, `sharepoint`, `googlesheets`, and the SDI adapters `HanaAdapter`, `MssqlECCAdapter`, `ASEECCAdapter`. `[XSC]` 2.0 SPS 07 Hadoop integration adds `hiveodbc` and `hadoop` (`CONFIGURATION 'webhdfs_url=...;webhcat_url=...'`). The `CONFIGURATION` string is adapter-specific `key=value;...` text and is not checked.
- **`CONFIGURATION`** may contain `sessionVariable:<name>=?`. A `?` there is part of the string, not a parameter marker.
- **Hint pushdown:** a hint followed by `REMOTE` is sent to the remote source (adapter property `PROP_PUSH_DOWN_HINTS`), and the others apply locally.
- **Role groups `[CLOUD]`:** `FOR GRANTS ON TENANT OBJECTS` groups roles with privileges on objects inside a tenant, `FOR GRANTS TO TENANT USERS` roles granted to tenant users. A role of a tenant role group is always granted `USING GROUP`, so the role group, not the executing user, is the grantor. `ROLEGROUPS.ALLOWED_GRANTS` is `TENANT OBJECTS`, `TENANT USERS` or `ANY`. Session statements: `SET ROLEGROUP <name>`, `UNSET ROLEGROUP`, function `CURRENT_ROLEGROUP()`.
- **Workload classes per tenant `[CLOUD]`:** `CREATE WORKLOAD MAPPING <m> WORKLOAD CLASS <c> SET 'TENANT NAME' = '<tenant_id>'`: an ordinary workload mapping with the tenant property.
- **`[XSC]` Hadoop virtual function** (repository file, Spark Controller 2.0 SPS 07): `VIRTUAL FUNCTION <schema>.<name>() RETURNS TABLE (...) PACKAGE <schema>.<mrjobs_archive> CONFIGURATION '<properties>' AT <hadoop_remote_source>`. The archive is the binary `.hdbmrjob` (`docs/specs/artifacts/hdi-target-configs.md` §10).

**Doc conflicts, recorded and not resolved:**

- `CREATE ROLEGROUP ... FOR GRANTS ...` is in the Multitenancy guide (examples and the `ALLOWED_GRANTS` values), not in the Cloud SQL Reference production. The grammar above follows the guide.
- The Multitenancy guide's prose says `USING GROUPS`. Its examples and the SQL Reference say `USING GROUP`, which is the form above.
- The SQL Reference and the SQL on Files guide print `<sof_location_clause>` as `"<source>"."<file_path>"` (quoted identifier), but every SQL on Files example quotes the path as a string (`AT S3_SRC.'s3://bucket/path/'`). The analyzer accepts both. The `PROPERTY '<name>' = '<value>'` clause is in the guide only.
- The `GET_DELTA_LAKE_TABLE_VERSION` / `_CHANGES` examples pass `'SCHEMA'.'TABLE'` (two string literals). The syntax line says `<table_reference>`, a table name, so the example is not modeled.

**Built-ins** (`builtin-functions.json`, all `[CLOUD]`; the ones marked + were added to the catalog later):

<!-- wording: facts -->
| Guide | Functions | Procedures |
| :--- | :--- | :--- |
| AI Development | `AI_TEXT_COMPLETION`, `AI_CORE_REQUEST` +, `VECTOR_EMBEDDING`, `CROSS_ENCODE` (window) | `AI_TABULAR_PREDICTION` +, `CREATE_VECTOR_EMBEDDINGS`, `GET_REMOTE_SOURCE_AI_MODELS` |
| SQL on Files | `GET_DELTA_LAKE_TABLE_VERSION`, `GET_DELTA_LAKE_TABLE_CHANGES`, `GET_ICEBERG_METADATA_FILES` +, `GET_ICEBERG_TABLE_SNAPSHOTS` +, `GET_VIRTUAL_TABLE_FILE_PARTITIONS` + | `DELTA_LAKE_TABLE_VERSION` +, `DELTA_LAKE_TABLE_CHANGES` +, `GET_REMOTE_SOURCE_FILE_COLUMNS` +, `REMOTE_SUBSCRIPTION_EXTERNAL_VERSIONS` + |
| Data Access | — | `CHECK_VIRTUAL_TABLES` + (`'CHECK'`, `'CHECK_VIRTUAL_TABLE_REPLICA'`), `CHECK_REMOTE_SOURCE` +, `GET_REMOTE_SOURCE_PROPERTIES` + |

**System views:** the AI guide's `NLP_CROSS_ENCODE_MODELS` and `NLP_VECTOR_EMBEDDING_MODELS` share one column set: `MODEL_NAME` / `MODEL_VERSION` `NVARCHAR(64)`, `DEFAULT_TOKEN_LIMIT` / `MAX_TOKEN_LIMIT` / `VECTOR_DIMENSION` `INTEGER`, `SUPPORTED_LANGUAGES` `NVARCHAR(64)`, `DESCRIPTION` `NVARCHAR(512)`. The SQL on Files guide adds `M_REMOTE_REPLICATION_JOBS` and `M_REMOTE_SUBSCRIPTION_INITIAL_LOADS`. No catalog lists system views yet (`SPEC_RULES.md` §C names a `system-views.json` for Phase 4), so they are recorded here only.

**SPARQL** (SPARQL Reference Guide, 280 topics): the query and update forms, property paths and SPARQL built-in functions (`BIND`, `STRDT`, `IRI`, ...) are SPARQL 1.1 syntax inside `SPARQL_TABLE('...')` / `SPARQL_EXECUTE('...')` strings (§4.4), not SQL. They are not cataloged as SQL functions, and `ABS` / `AVG` / `COUNT` there are SPARQL's, not the SQL catalog entries. SQL sees only the two system privileges `SPARQL QUERY` and `SPARQL UPDATE` (`GRANT SPARQL QUERY TO <user>`). The SQL references define no `SPARQL ADMIN` privilege: the search covered the Cloud SQL Reference `GRANT` topic and the SPARQL guide's privilege topics. Graph-level rights are SPARQL's own `GRANT` / `REVOKE` update forms. Embedded highlighting: see §5.

**Analyzer**: `AT <source>.'<path>'` is not a stray `.` (`HANA-SYN-024`, `sql-lexical.ts`), and `REMOTE` directly after a hint name in `WITH HINT (...)` is not a missing `,` (`HANA-SYN-023`). Both exceptions are narrow: `x.'a'` elsewhere, two hints without a comma, and `REMOTE REMOTE` are still reported. A quoted SQLScript variable reference (`:"OBJECT_TYPE"`, used in an AI guide procedure) is one operand: `syntax.ts` merges a `:` glued to a terminated delimited identifier into one variable token (conformance case `quoted variable reference` in `test/fixtures/conformance/sqlscript.sql`). The remote source, virtual table, subscription and role group statements have no consuming parser (long tail) and pass the heuristics.

**Highlighting** (§3.4): `ADAPTER <name>`, `[WITH] CREDENTIAL TYPE`, `LOCATION DPSERVER | AGENT [GROUP]`, `REMOTE SOURCE | SUBSCRIPTION | PROPERTY`, `WITH REMOTE`, `PROPERTY` before `'`, `CSV | PARQUET | DELTA | ICEBERG` after `AS `, `WITH SCHEMA CHANGES`, `TARGET TABLE | TASK`, `FOR GRANTS ON TENANT OBJECTS | TO TENANT USERS`, `USING GROUP`, `SET | UNSET ROLEGROUP`, `WORKLOAD CLASS | MAPPING`, and `REMOTE` right after a hint name before `,` / `)`. Columns named `adapter`, `delta`, `target` or `remote` keep the identifier scope.

### 4.17 Administration, Security & Import / Export Clauses `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "IMPORT FROM Statement (Data Import Export)", "IMPORT Statement (Data Import Export)", "EXPORT INTO Statement (Data Import Export)", "EXPORT Statement (Data Import Export)" § Syntax
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "BACKUP CHECK ACCESS Statement (Backup and Recovery)", "RECOVER DATABASE Statement (Backup and Recovery)" § Syntax
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "CREATE USER Statement (Access Control)", "ALTER USER Statement (Access Control)", "CREATE LDAP PROVIDER Statement (Access Control)", "ALTER LDAP PROVIDER Statement (Access Control)", "CREATE JWT PROVIDER Statement (Access Control)", "CREATE ROLE Statement (Access Control)", "ALTER AUDIT POLICY Statement (Access Control)", "GRANT Statement (Access Control)", "REVOKE Statement (Access Control)" § Syntax
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "ALTER PSE Statement (System Management)", "CREATE STRUCTURED COLUMN MASK Statement (Data Definition)" § Syntax; SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE CLIENTSIDE ENCRYPTION COLUMN KEY Statement (Encryption)", "ALTER CLIENTSIDE ENCRYPTION COLUMN KEY Statement (Encryption)" § Syntax
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "CREATE VIEW Statement (Data Definition)", "ALTER VIEW Statement (Data Definition)", "ALTER FUNCTION Statement (Procedural)", "ALTER PROCEDURE Statement (Procedural)", "CREATE PROCEDURE Statement (Procedural)", "CREATE SEQUENCE Statement (Data Definition)", "ALTER SYSTEM REFRESH RESULT CACHE ENTRY Statement (System Management)", "ALTER SYSTEM REMOVE CACHE Statement (System Management)", "ALTER SYSTEM REMOVE RESULT CACHE ENTRY Statement (System Management)" § Syntax
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "CREATE TABLE Statement (Data Definition)", "ALTER TABLE Statement (Data Definition)", "ALTER INDEX Statement (Data Definition)", "DROP TRIGGER Statement (Data Definition)", "DROP TABLE GROUP Statement (Data Definition)", "MERGE DELTA Statement (Data Manipulation)", "SELECT Statement (Data Manipulation)", "SET TRANSACTION Statement (Transaction Management)", "ALTER SCHEDULER JOB Statement (Data Definition)", "CREATE SCHEDULER JOB Statement (Data Definition)", "ALTER WORKLOAD CLASS Statement (Workload Management)", "ALTER REMOTE SUBSCRIPTION Statement" § Syntax
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE DATABASE Statement (Tenant Database Management)", "ALTER DATABASE Statement (Tenant Database Management)", "ALTER SYSTEM ENCRYPTION CONFIGURATION Statement (System Management)", "ALTER SYSTEM LOG ENCRYPTION Statement (System Management)", "ALTER SYSTEM SET ENCRYPTION ROOT KEYS BACKUP PASSWORD Statement (System Management)", "ALTER SYSTEM {REGISTER | UNREGISTER} SYSTEM REPLICATION SITE Statement (System Management)", "ALTER SYSTEM {ADD | ACTIVATE | ALTER | DROP} KEY MANAGEMENT CONFIGURATION Statement (System Management)", "ALTER SYSTEM RECLAIM VERSION SPACE Statement (System Management)", "ALTER SYSTEM UPDATE ABSTRACT SQL PLAN Statement (System Management)", "CREATE VIRTUAL PROCEDURE Statement (Procedural)" § Syntax
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "ALTER SYSTEM {ADD | REMOVE} ABSTRACT SQL PLAN FILTER Statement (System Management)", "ALTER SYSTEM {ADD | ALTER | REMOVE} STATEMENT HINT Statement (System Management)", "ALTER SYSTEM CANCEL [WORK IN] SESSION Statement (System Management)", "ALTER SYSTEM CLEAR AUDIT LOG Statement (System Management)", "ALTER SYSTEM CREATE RUNTIMEDUMP Statement (System Management)", "ALTER SYSTEM {START | STOP | CLEAR} SQLSCRIPT PLAN PROFILER Statement (System Management)", "ALTER SYSTEM {START | STOP | SAVE | CLEAR} KERNEL PROFILER Statement (System Management)", "ALTER SYSTEM {START | STOP} PERFTRACE Statement (System Management)", "CREATE VIRTUAL FUNCTION Statement (Procedural)" § Syntax
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "JSON_QUERY Function (JSON)", "JSON_TABLE Function (JSON)", "XMLTABLE Function (String)" § Syntax; SAP HANA SQLScript Reference for SAP HANA Platform, "UNNEST Function"
> Source: SAP HANA Dynamic Tiering: Administration Guide, "Modify Delta on Extended Storage", "Add a Dbspace File" … "Drop a Dbspace File"; SAP HANA SQL Reference Guide for SAP HANA Platform, "(Deprecated) ALTER EXTENDED STORAGE Statement [Dynamic Tiering]" (`[XSC]` `[XSA]`)
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "SELECT Statement (Data Manipulation)" § Syntax (`<group_by_clause>`, `<for_json_clause>`, `<for_xml_clause>`); SAP HANA SQL Reference Guide for SAP HANA Platform, "SELECT Statement (Data Manipulation)" § TEXT_FILTER, § FILL UP, § MULTIPLE RESULTSETS
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "CREATE VIEW Statement (Data Definition)", "ALTER VIEW Statement (Data Definition)" § Syntax (`<expression_macro_clause>`, `<associations_clause>`, `<annotations_clause>`); "ALTER TABLE Statement (Data Definition)" § Syntax (`<preload_clause>`); "JSON_TABLE Function (JSON)", "XMLTABLE Function (String)" § Syntax

In the `FOR <query>` of `ALTER SYSTEM { ADD | ALTER | REMOVE | ENABLE | DISABLE } STATEMENT HINT`, `$$?$$` stands for any one literal and `$$LIST$$` for the literals of an `IN` list (`region = $$?$$ AND id IN ($$LIST$$)`). Each of them is one word token and one operand; the formatter keeps `$$?$$` together.

These statements have no consuming parser; this section records only the clause words that are keywords and the neighbour that makes them one (§3.4, `CLAUSE_PHRASES`). The productions are the clause shapes the phrases rely on, not complete statements.

```ebnf
import_export_option  ::= "THREADS" integer | "ERROR" "LOG" string_literal | "SUCCESS" "FILE" string_literal
                        | "FILE" "COLUMN" "LIST" "(" integer { "," integer } ")"
                        | "CREDENTIAL" string_literal | "CREDENTIAL" "TYPE" string_literal "PSE" name
                        | "TOKEN" "EXCHANGER" name "TARGET" string_literal ;
import_file           ::= ( "CSV" | "PARQUET" | "JSON" | "CONTROL" ) "FILE" [ "IN" "HIVE" "PARTITION" ] string_literal ;
recover_option        ::= "UNTIL" "TIMESTAMP" string_literal | "CLEAR" "LOG" | "USING" ( "DATA" | "LOG" ) "PATH" "(" string_literal ")"
                        | "USING" "SOURCE" string_literal ;
user_option           ::= ( "ENABLE" | "DISABLE" ) ( "PASSWORD" [ "LIFETIME" ] | "SAML" | "X509" | "JWT" | "LDAP" | "KERBEROS" )
                        | "FORCE" "PASSWORD" "CHANGE" | ( "RESET" | "DROP" ) "CONNECT" "ATTEMPTS"
                        | "VALID" ( "FROM" ( string_literal | "NOW" ) | "UNTIL" ( string_literal | "FOREVER" ) )
                        | [ mapped_user ] "FOR" ( "SAML" | "JWT" | "X509" ) "PROVIDER" name | issuer "FOR" "X509" ;
ldap_user_creation    ::= "ENABLE" "USER" "CREATION" "FOR" "LDAP" [ "USER" "TYPE" ( "STANDARD" | "RESTRICTED" ) ] [ "USERGROUP" name ] ;
pse_purpose_object    ::= ( "ADD" | "DROP" ) ( "PROVIDER" name | "CERTIFICATE" name | "MANAGED" "PSE" name | "TOKEN" "EXCHANGER" name )
                          { "," name } ;
cache_clause          ::= ( "ADD" | "ALTER" | "DROP" ) [ "STATIC" | "DYNAMIC" ] "CACHE" [ "NAME" name ] [ "RETENTION" integer ]
                          [ "AT" [ "LOCATION" ] string_literal { "," string_literal } ] [ "FORCE" ] ;
variable_cache        ::= ( "ADD" | "ALTER" ) "VARIABLE" "CACHE" "ON" name ( "ENABLE" | "DISABLE" ) { "," name ( "ENABLE" | "DISABLE" ) }
                        | "DROP" "VARIABLE" "CACHE" ( "ON" name { "," name } | "ALL" ) ;
result_cache_entry    ::= "ALTER" "SYSTEM" ( "REFRESH" | "REMOVE" ) ( "STATIC" | "DYNAMIC" ) "RESULT" "CACHE" "ENTRY" cache_id ;
mask_clause           ::= "WITH" [ "SESSION" "USER" ] "MASK" "(" name "USING" expression { "," name "USING" expression } ")"
                        | ( "ADD" | "ALTER" ) [ "DEFAULT" | "SESSION" "USER" ] "MASK" "(" name "USING" expression { "," ... } ")"
                        | "DROP" "MASK" "(" name { "," name } ")" ;
replica_clause        ::= ( "ADD" | "DROP" | "ALTER" | "MOVE" ) [ "ASYNCHRONOUS" | "SYNCHRONOUS" ] "REPLICA" ...
                        | "LIKE" table_name [ "ASYNCHRONOUS" | "SYNCHRONOUS" ] "REPLICA" [ "(" column_list ")" ] [ "AT" ... | "PARTITION" "BY" ... ]
                        | ( "ENABLE" | "DISABLE" ) "ASYNCHRONOUS" "REPLICA" ;
series_clause         ::= "SERIES" "(" [ "SERIES" "KEY" "(" column_list ")" ] [ "PERIOD" "FOR" "SERIES" ... ] [ [ "NOT" ] "EQUIDISTANT" ... ]
                          [ "MINVALUE" literal ] [ "MAXVALUE" literal ] ... ")" ;
temporal_table        ::= "PERIOD" "FOR" ( "SYSTEM_TIME" | "APPLICATION_TIME" ) "(" name "," name ")"
                        | "WITH" "SYSTEM" "VERSIONING" "HISTORY" "TABLE" table_name ;
json_query_wrapper    ::= ( "WITHOUT" [ "ARRAY" ] | "WITH" [ "CONDITIONAL" | "UNCONDITIONAL" ] [ "ARRAY" ] ) "WRAPPER" ;
ordinality            ::= column_name "FOR" "ORDINALITY" | "UNNEST" "(" ... ")" "WITH" "ORDINALITY" ;
```

<!-- wording: facts -->
| Context | Phrases (each word is a keyword only next to the neighbour shown) |
| :--- | :--- |
| Import / export `[XSA]` `[HDI]` `[CLOUD]` | `CSV\|PARQUET\|JSON\|CONTROL FILE`, `FILE` before `'` or `COLUMN LIST`, `THREADS` before a number, `WITH CREDENTIAL` (not a CTE: not before `(` or `AS`), `CREDENTIAL` before `'`, `PSE` after a string, `MANAGED PSE`, `ERROR LOG`, `TOKEN EXCHANGE[R]`, `TARGET` before `'`, `IMPORT DATA INTO STATISTICS` |
| Backup and recovery `[XSC]` `[XSA]` `[HDI]` | `BACKUP\|RECOVER DATA`, `ACCESS USING FILE`, `USING FILE` before `(` and a string, `DATA\|LOG\|CATALOG PATH`, `CATALOG BACKINT`, `UNTIL LOG POSITION <n> AT VOLUME`, `CLEAR LOG`, `SOURCE` before `'`, `UNTIL` before `'`, `TIMESTAMP` or `FOREVER` |
| Users, providers, PSEs, keys | `ENABLE\|DISABLE PASSWORD [LIFETIME]\|SAML\|X509\|JWT\|LDAP\|KERBEROS\|PROVIDER\|DELTA\|[A]SYNCHRONOUS REPLICA\|USER CREATION\|ROLE ADMIN`, `ENABLE\|DISABLE` before `PROCEDURE` or `;`, `FOR SAML\|JWT\|X509\|LDAP [PROVIDER]` (not the loop `FOR ldap IN` / `AS`), `USERGROUP <name>` after `LDAP`, `STANDARD`, `RESTRICTED`, `PRINCIPALS` or `,`, `LDAP GROUP` before `'`, `VALID UNTIL`, `VALID FROM` before `'` or `NOW`, `FORCE PASSWORD CHANGE\|REBUILD`, `FORCE` before `;`, `RESET` before `CONNECT ATTEMPTS`, `TRAIL TYPE`, `RETENTION` or `;`, `APPLICATION USER`, `APPLICATIONUSER <name> APPLICATION`, `ADD\|DROP PROVIDER\|CERTIFICATE`, `ENCRYPTED WITH KEYPAIR`, `COLUMN PROVIDER` |
| Result caches | `STATIC\|DYNAMIC [RESULT] CACHE [ENTRY]`, `RESULT CACHE [ENTRY]`, `ADD\|ALTER\|DROP CACHE`, `CACHE` before `RETENTION`, `NAME`, `ENTRY` or a number (sequence `CACHE 100`), `RETENTION` before a number or after `SET` (not `SET retention =`), `ENTRY` after a string before `(`, `WITH RESULT VIEW`, `STRUCTURED RESULT`, region `#variable-cache` |
| Replicas, extended storage, tenants | `ADD\|DROP\|ALTER\|MOVE\|FINALIZE\|CANCEL\|ASYNCHRONOUS\|SYNCHRONOUS REPLICA`, `REPLICA` before `AT`, `PARTITION`, `GROUP` or `NAME`, `LIKE <table> REPLICA`, `ADD\|DROP\|ALTER\|EMPTY FILE <name>` and the next `FILE <name>` of the list, `LOCAL\|SOURCE\|SYSTEM\|LINKED DATABASE`, `AT DATABASE`, `DATABASE PROCEDURE`, `SYSTEM USER PASSWORD`, `REMOVE` before `'`, `FALLBACK SNAPSHOT`, `LOG ENCRYPTION`, `ENCRYPTION\|MANAGEMENT CONFIGURATION`, `SYSTEM REPLICATION`, `REMOTE HOST`, `LOCATION` before `'` or `('` |
| `ALTER SYSTEM` | `ROOT KEY[S]`, `SESSION` before `'`, `STATEMENT HASH`, `ABSTRACT SQL PLAN [FILTER]`, `FILTER` after `PLAN`, `PLAN PROFILER`, `TRACEPROFILE` before `'`, `SECTIONS` before `(`, `VERSION SPACE`, `SERVICE` before `'`, `AUDIT POLICY\|LOG`, `CLEAR COLUMN JOIN`, `DATA STATISTICS`, `LOB REORGANIZE` |
| Table clauses | `SERIES` before `(` with a series option inside, or opening a line with `(` (`SERIES (` / `OVER (SERIES (` and the options on the next line), `PERIOD FOR SYSTEM_TIME\|APPLICATION_TIME`, `MINVALUE\|MAXVALUE` before `'`, `SYSTEM VERSIONING [HISTORY TABLE]`, `WITHOUT HISTORY`, `HISTORY SESSION\|DELTA`, `DELETE HISTORY`, `TABLESAMPLE SYSTEM\|BERNOULLI`, `MASK` before `(<name> USING`, `DROP MASK`, `SESSION USER MASK`, `DEFAULT MASK\|FILTER`, `STRUCTURED COLUMN MASK\|FILTER\|PRIVILEGE CHECK`, `ONLINE` after `)` or `'` or before `;`, `INVERTED HASH\|VALUE\|INDIVIDUAL ONLINE`, `DYNAMIC RANGE CHECK`, `DATA` between `DEFAULT\|AUTO` and `TYPE`, `RECOMPILE` before `;` or `WITH PLAN`, `DDL ON\|OFF`, `PACKAGE <name> CONFIGURATION` after `)` |
| Function clauses | `FOR\|WITH ORDINALITY`, `WITH [[UN]CONDITIONAL] [ARRAY] WRAPPER`, `WITHOUT [ARRAY] WRAPPER`, `PATH` before `'`, `MINIMAL [TOKEN] SCORE` |
| Grants | `INIFILE ADMIN`, `ON ROLEGROUP \| USERGROUP \| PSE`, `ON JWT \| SAML \| X509 PROVIDER` (before the object name, not `ON pse.col`), `GRANT\|REVOKE STRUCTURED PRIVILEGE`, `GRANT\|REVOKE PRIVILEGE` (audit actions) |
| Grouping sets | `GROUPING SETS`, `BEST` before a number, `TEXT_FILTER` before `'` (the function `TEXT_FILTER(<grouping_column>)` is in `builtin-functions.json`), `FILL UP [SORT MATCHES TO TOP]`, `WITH OVERVIEW` (also `CALL ... WITH OVERVIEW`), `PREFIX` before `#`, `'` or `"`, `MULTIPLE RESULTSETS` |
| View and table lists | `WITH EXPRESSION MACROS\|ANNOTATIONS\|ASSOCIATIONS` (not a CTE: not before `AS` or a list followed by `AS`), `ADD\|DROP EXPRESSION MACROS`, `PRELOAD` before `(`, `ALL` or `NONE`, `WITH NAME` before `(` (partitions; not a CTE), `EXTENDED STORAGE`, `DEFAULT STORAGE`, `PARTITIONING ON ANY COLUMNS`, `FOR XML\|JSON` (not the loop `FOR xml IN` / `AS`) |
| Table functions | Region `#table-function-call`: `COLUMNS`, `NESTED`, `PASSING`, and `XMLNAMESPACE` before `(`, anywhere inside a `JSON_TABLE` / `XMLTABLE` call, nested column lists included; `DOCUMENT` before `(` in a `TM_*` call (§4.15) |

A neighbour that has a scope of its own keeps it (`ADD`, `DROP`, `WITH`, `FOR`, `ON`, `AT`, `LIKE`, `USER`, `TABLE`, `CHECK`, `TABLESAMPLE`, `DELETE`, `LOCAL`, `GRANT`, `REVOKE`).

**Region `#variable-cache`:** from `VARIABLE CACHE` to `;`, `AS` or the end of the line. `ENABLE` and `DISABLE` after each variable of the list are keywords there (`ADD VARIABLE CACHE ON a ENABLE, b DISABLE`). A list that continues on the next line loses the region there.

**Names that stay identifiers** (the guides use each of these words as a name too): `INSERT INTO target`, `UPDATE target SET ...`, `ON target` in a trigger, `IN source TABLE (...)`, `DECLARE result TABLE (...)`, `OUT result ...`, `SELECT ... AS path`, `WHERE path = '...'`, `FROM system.t`, `OWNED BY system`, `PARTITION BY class`, `SELECT content FROM t`, `AS first`, `IN root VARCHAR(30)`, `SELECT ... hash, b FROM t`, `INSERT INTO data VALUES (...)`. The table placement parameters of `ALTER SYSTEM ALTER TABLE PLACEMENT ... SET (LOCATION => 'worker')` are parameter names like `SCHEMA_NAME => ...`, so `LOCATION` there stays unscoped too.

### 4.18 The `HANA_CLOUD` Macro `[CLOUD]`

> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "HANA_CLOUD Macro" § Syntax, § Description, § Examples

```ebnf
macro ::= "##ifdef" "HANA_CLOUD" newline cloud_code [ "##else" newline on_premise_code ] "##endif" newline ;
```

The macro selects code by platform. It may stand between statements and inside one, for example around the type of a column or the table of a `FROM` clause. Each branch is any part of the text, so only the text with one branch left out is complete. Macros do not nest. The analyzer reads the text of each platform (`syntax-rules.md` §1 item 7), and the formatter keeps the macro lines (`sql-formatting.md` §9.2).

---

## 5. Embedded Language Injections

- The body of a `LANGUAGE R` / `LANGUAGE RLANG` routine embeds R (`source.r`, §3.4.2). GraphScript bodies (`LANGUAGE GRAPH`, §3.4.1) are scoped by `source.hanasql` itself.
- `OPENCYPHER_TABLE(GRAPH WORKSPACE <ws> QUERY '<cypher>')` embeds an OpenCypher query inside the single-quoted string literal after `QUERY`.
- `SPARQL_TABLE('<sparql>')` and `CALL SPARQL_EXECUTE('<sparql>', ...)` embed a SPARQL 1.1 query/update inside the single-quoted string literal.
  - **Decision: no embedded SPARQL grammar for now.** The text is a SQL string literal, so its own quotes are doubled (`''`), and an injected grammar would have to read `''` as one `'` and end at the first single `'`. Nothing else in the extension knows SPARQL, there is no `.rq` / `.sparql` language, and the query and update forms, property paths and the SPARQL built-in function list (§4.16) would all be new grammar. `EXECUTE IMMEDIATE '<sql>'` and `OPENCYPHER_TABLE(... QUERY '<cypher>')` take the same position. A SPARQL grammar would come first as its own language, and could then be injected into these two string positions.
- `CALL SYS.ESH_SEARCH('<json>', ?)` and `CALL SYS.ESH_CONFIG('<json>', ?)` take a JSON request, and `FUZZY(<f>, '<name>=<value>, ...')` an option list, inside a string literal (§4.15). Neither gets embedded highlighting.
- `EXECUTE IMMEDIATE '<sql>'` and `EXEC '<sql>'` embed dynamic SAP HANA SQL inside the string expression. Statement grammar (`proc_exec`) and checks: `docs/specs/diagnostics/syntax-rules.md` `HANA-SYN-042` (*Dynamic SQL*) and `HANA-SYN-043`. The grammar does not highlight SQL inside the string literal (outer and inner quotes are both `'`).

---

## 6. Formatting & Indentation Rules

> Source: SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "SAP HDI Artifact Types and Build Plug-ins Reference" … "Logical Schemas (.hdblogicalschema and .hdblogicalschemaconfig)"
> Source: SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "Application Time-Period Tables (.hdbapplicationtime)" … "Virtual Tables (.hdbvirtualtable and .hdbvirtualtableconfig)"

The complete formatter specification (options, layout model, embedded queries, safety invariants) is `docs/specs/artifacts/sql-formatting.md`. This section keeps the grammar-level rules.

- **Keyword Casing:** Upper-case SQL and SQLScript keywords, built-in types, and built-in function names (`upper` default) while preserving exact casing inside single-quoted strings `'...'`, double-quoted delimited identifiers `"..."`, and comments.
- **Block Indentation:** Indent statements inside `BEGIN ... END`, `IF ... THEN ... ELSEIF ... ELSE ... END IF`, `CASE ... WHEN ... THEN ... ELSE ... END`, `WHILE ... DO ... END WHILE`, `LOOP ... END LOOP`, `FOR ... DO ... END FOR`, and `DO BEGIN ... END`.
- **Clause Alignment:** Place major query clauses (`SELECT`, `FROM`, `INNER/LEFT/RIGHT/FULL/CROSS JOIN`, `WHERE`, `GROUP BY`, `HAVING`, `WINDOW`, `ORDER BY`, `LIMIT`, `UNION [ALL]`, `INTERSECT`, `EXCEPT`) on their own lines with indented projection lists and predicates.
- **Hierarchy Calls:** a `HIERARCHY*( ... )` call puts each clause on its own line, one level deeper than the call (§4.5).
- **HDI Headerless Root Semicolon Safety (`trailingSemicolon: 'add'`):**
  - HDI design-time DDL artifacts omit the leading `CREATE` command and do **not** carry a root trailing `;` (`com.sap.hana.di.*` build plug-ins treat the entire file as a single headerless object definition):
    - **`.hdbprocedure` (`PROCEDURE ... AS { USING ...; } BEGIN ... END`):** Inner statements inside `BEGIN ... END` (and optional `USING [SYS.]<lib> AS <alias>;` declarations between `AS` and `BEGIN`) are semicolon-terminated, while the root `END` must **not** receive an appended `;` under `trailingSemicolon: 'add'`.
    - **`.hdbfunction` / `.hdbtablefunction` (`FUNCTION ... RETURNS ... AS { USING ...; } BEGIN ... END`):** Same root `END` semicolon suppression across optional `USING ...;` declarations.
    - **`.hdbtabletype` (`TYPE "<name>" AS TABLE ( ... )`):** Root `TYPE` headerless table-type definition formats column definitions one per line and must **not** receive an appended `;`.
    - **`.hdbprojectionview` (`PROJECTION VIEW "<name>" AS SELECT ... FROM ...`):** Root `PROJECTION VIEW` headerless definition formats the `SELECT` query clauses and must **not** receive an appended `;`.
    - **Other HDI headerless root headers:** `COLUMN TABLE`, `ROW TABLE`, `VIEW`, `SEQUENCE`, `TRIGGER`, `LIBRARY`, `INDEX`, `FULLTEXT INDEX`, `FUZZY SEARCH INDEX`, `UNIQUE ... INDEX`, `HASH INDEX`, `BLOCK RANGE INDEX`, `ADJACENCY INDEX`, `SHARED ... REPLICA`, `GRAPH WORKSPACE`, `COLLECTION`, `SCHEDULER JOB`, `VIRTUAL TABLE`, `VIRTUAL PROCEDURE`, `VIRTUAL FUNCTION`, `STATISTICS`, `STRUCTURED PRIVILEGE`, `RESULT CACHE`, `APPLICATION TIME`, `SYSTEM VERSIONING`, `REMOTE TABLE REPLICA`, `STRUCTURED FILTER`.
    - **`.hdbstructuredfilter` (`STRUCTURED FILTER ... FOR SELECT ... { WHERE <condition> | CONDITION PROVIDER <proc> }`):** one headerless statement. Keep `FOR SELECT` on the header line; `ON`, `ESCAPE`, `LIKE`, `NOT LIKE`, `WHERE` and `CONDITION PROVIDER` each start a line at the header's indentation. No `;` is appended. The `ON` and `LIKE` lists stay on their clause line. After `WHERE`, the condition is laid out like any `WHERE` clause (`AND` / `OR` breaks, subqueries), and `LIKE` / `NOT` inside it are operators. The catalog `CREATE STRUCTURED FILTER` statement `[CLOUD]` uses the same layout and keeps its `;`.
    - **`.hdbremotetablereplica` (`REMOTE TABLE REPLICA <target> ON <virtual_table>`):** one line, no `;` appended. The plug-in parses a custom syntax, not a SQL statement.
  - Contrast: Catalog DDL (`CREATE PROCEDURE ...;`, `CREATE TYPE ...;`) and standalone DML (`SELECT ...;`) are **not** headerless HDI root statements and **do** receive `;` under `trailingSemicolon: 'add'`.
- **Safety Guarantees:** Never modify code between `-- hanasql-format off` and `-- hanasql-format on`, never strip comments, and support HDI headerless `.hdbprocedure` / `.hdbfunction` / `.hdbtabletype` / `.hdbprojectionview` / `.hdbtable` / `.hdbview` bodies that omit `CREATE`.
