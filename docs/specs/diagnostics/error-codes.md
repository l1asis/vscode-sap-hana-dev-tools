# SAP HANA Error Codes and Analyzer Rules (`error-codes.md`)

> **Status:** Authoritative Specification (Phase 3)
> **Applies to:** the SQL and SQLScript rules of `syntax-rules.md`, `type-rules.md`, `performance-rules.md`, `naming-rules.md`, `tabledata-rules.md` and `workspace-index.md` §4.5
> **Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
> **Tests:** `test/error-codes.test.ts`

SAP HANA reports each error with a number and a type name. This spec maps the SQL and SQLScript errors to the analyzer: which of them the source shows, which rule reports each one, and why the others are not reported. A rule that reports one of these errors before deployment saves a round trip to the database.

---

## 1. Sources

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform (2.0 SPS 08), "SQL Error Codes"
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide (QRC 3/2026), "SQL Error Codes"
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Supported Error Codes", "UDL Member Procedure Call Without SQLScript Artifacts" (1358)
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "System Limitations"

<!-- wording: facts -->
| Fact | Topic |
| :--- | :--- |
| The Platform list has 1,118 codes, the Cloud list 968 distinct codes (it prints 1896 three times) | "SQL Error Codes" |
| Each code has a type name; the types of SQL statements start with `ERR_SQL_`, `WRN_SQL_` or `ERROR_SQL_`, those of SQLScript with `ERR_SQLSCRIPT_` or `WRN_SQLSCRIPT_` | "SQL Error Codes" |
| The SQLScript list names the codes that an exit handler accepts, and adds none to the SQL Reference lists | "Supported Error Codes" |
| An identifier has at most 127 bytes, on Cloud 127 characters; an index and a unique constraint at most 16 columns | "System Limitations" |

---

## 2. Scope

The 540 codes whose type names start with `ERR_SQL`, `WRN_SQL` or `ERROR_SQL` (the SQLScript types included). The other codes of the lists belong to transactions, persistence, sessions, communication, authentication, distribution, text analysis and other services. They come from a running system, and the source cannot show them.

---

## 3. Classes and Status

| Class | The error depends on | Codes |
| :--- | :--- | ---: |
| `source` | the statement or the file alone | 109 |
| `index` | the definitions of other objects, as the workspace schema index holds them (`workspace-index.md`) | 38 |
| `run time` | values, the state of a cursor or a session, or a limit reached while the statement runs (§6.1) | 80 |
| `database` | catalog objects that no design-time file defines (users, roles, remote sources, adapters, workload classes, ...), administration, licenses, replication and plan stability (§6.2) | 199 |
| `unclear` | the list's name and short text, which do not say which statement raises it (§7) | 114 |

Each of the 147 codes of the classes `source` and `index` has one status:

| Status | Meaning | Codes |
| :--- | :--- | ---: |
| `reported` | A rule reports the cases that the source shows. | 42 |
| `partly` | A rule reports some forms; the row says which. | 49 |
| `planned` | No rule yet; a planned check of §8 covers it. | 2 |
| `by design` | Not reported on purpose; the row says why. An object that the workspace index does not hold may exist in the database (`workspace-index.md`, principle *Unknown stays silent*). | 34 |
| `not planned` | Rare, or it needs facts that the extension does not have; the row says which. | 20 |

---

## 4. Platforms

Every code of the scope that the Platform list has, the Cloud list has too, with the same type name, except 738. On Cloud, 738 is `ERR_SQL_INV_TENANT`, and `ERR_SQL_INV_RESULT_CACHE_TYPE` is 748. Only the Cloud list has 739–750, 1164, 1968. All of these are of the class `database`.

---

## 5. Codes the Source Shows

| Code | Type | Platforms | Class | Fails when | Status | Rules |
| ---: | :--- | :--- | :--- | :--- | :--- | :--- |
| 257 | `ERR_SQL_PARSE` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A statement that does not parse. | reported | `HANA-SYN-*` |
| 259 | `ERR_SQL_INV_TABLE` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | A table or view name that the database does not have. | by design |  |
| 260 | `ERR_SQL_INV_COLUMN` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | A column name that none of the tables read has. | reported | `HANA-LINT-415` |
| 263 | `ERR_SQL_INV_ALIAS` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A qualifier (`x.c`) that names no table, alias or subquery of the query. Not reported: one that may be a path into an unknown table, and the name of a table that has an alias. 2.0 SPS 08 raises 260 for all of these, and no tested statement raises 263 (`type-rules.md` §21.1). | partly | `HANA-LINT-420` |
| 264 | `ERR_SQL_INV_DATATYPE` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A data type name that does not exist. Reported where only a built-in type can stand: columns and `CAST`. For parameters, variables and `RETURNS`, which may name a table type, typos of built-in types and names close to indexed table types are reported. | partly | `HANA-SYN-021`, `HANA-SYN-046`, `HANA-LINT-413` |
| 265 | `ERR_SQL_MISSING_EXP` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | An expression is missing. | reported | `HANA-SYN-025` |
| 266 | `ERR_SQL_INCNST_DATATYPE` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | Values whose types do not fit together. Reported for SQLScript values, arguments, inserts, the values of `UPDATE` and `MERGE INTO`, comparisons, calculations, and the values of `CASE` and `COALESCE`. Not reported: calculations with LOB values, `NULLIF`, and the values of an `INSERT ... SELECT`. | partly | `HANA-LINT-407`, `HANA-LINT-408`, `HANA-LINT-410`, `HANA-LINT-411`, `HANA-LINT-412`, `HANA-LINT-416`, `HANA-LINT-429`, `HANA-LINT-430` |
| 267 | `ERR_SQL_LONG_LEN_TYPE` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A length larger than its data type allows at its position (`NVARCHAR(6000)` for a column of a table, `type-rules.md` §18.1). | reported | `HANA-LINT-417` |
| 268 | `ERR_SQL_AMBG_COLUMN` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | An unqualified column that several tables of the query have. Not reported: `UPDATE ... FROM` and the branches of `MERGE INTO`. | partly | `HANA-LINT-421` |
| 269 | `ERR_SQL_MANY_VALUES` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | An insert with more values than columns, or a query with more columns, the insert of `MERGE INTO` included. Not reported: tables whose columns have no certain order without a column list. | partly | `HANA-LINT-412` |
| 270 | `ERR_SQL_FEW_VALUES` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | An insert with fewer values than columns, or a query with fewer columns. Not reported: the cases of 269. | partly | `HANA-LINT-412` |
| 271 | `ERR_SQL_DPLC_ALIAS` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | Two items of one `FROM` clause with the same alias, when the later one is a subquery or the statement an `UPDATE` (`type-rules.md` §19.1). | reported | `HANA-LINT-418` |
| 272 | `ERR_SQL_DPLC_COLUMN` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A column name given twice in a table, table type or view definition, or in the column list of an insert, that of `MERGE INTO` included. Also a column that one `SET` sets twice. The columns behind a `*` in a view are not compared. | partly | `HANA-LINT-412`, `HANA-LINT-418` |
| 274 | `ERR_SQL_INS_LARGE_VALUE` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | A value too large for its column. Reported for literals of variables, and for those that `INSERT`, `UPDATE` and `MERGE INTO` write to tables and table variables. Not reported: other values, whose size only the data shows. | partly | `HANA-LINT-408`, `HANA-LINT-412` |
| 275 | `ERR_SQL_NOT_FUNCTION` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | An aggregate function where none is allowed, such as `WHERE`, `GROUP BY` or a value of `UPDATE ... SET`. Not reported: the branches of `MERGE INTO`, and the `WHERE` of `UPDATE ... FROM`. | partly | `HANA-LINT-420` |
| 276 | `ERR_SQL_NOT_SINGLE_GROUP` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A query that groups and reads a column that is neither grouped nor aggregated. Not reported: the arguments of window functions. 2.0 SPS 08 raises 260 or 277 instead (`type-rules.md` §20.1). | partly | `HANA-LINT-419` |
| 277 | `ERR_SQL_NOT_GROUP_EXP` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | An expression that is not one of the `GROUP BY` expressions. Reported for columns; not for the arguments of window functions, nor for a column in an expression when another expression with it is grouped. | partly | `HANA-LINT-419` |
| 278 | `ERR_SQL_NESTED_WO_GROUP` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | Nested aggregate functions without `GROUP BY`. 2.0 SPS 08 raises 279 for them. | reported | `HANA-LINT-420` |
| 279 | `ERR_SQL_TOO_DEEP_NESTED` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | An aggregate function nested in another one. With `GROUP BY`, reported from the third level on. | partly | `HANA-LINT-420` |
| 280 | `ERR_SQL_ORDER_EXCEED_NUM` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | `ORDER BY <n>` with no `n`-th item in the select list. | reported | `HANA-LINT-420` |
| 286 | `ERR_SQL_LONG_IDENTIFIER` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | An identifier longer than 127 characters, or 127 bytes. For some names SAP HANA raises 8 or 129 instead (`type-rules.md` §25.1). Not reported: the names of CDS files and the catalog names that XS Classic builds from packages. | partly | `HANA-LINT-424` |
| 287 | `ERR_SQL_NOT_NULL` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | A `NULL` for a `NOT NULL` column or a column of the primary key. Reported for the literal `NULL` in `VALUES` and `UPDATE ... SET`. Not reported: a required column that the column list leaves out, which a trigger may fill (`type-rules.md` §13.4), and `NULL` for a generated column. | partly | `HANA-LINT-427` |
| 288 | `ERR_SQL_EXST_TABLE` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | A table name that is already used. Two files of one HDI container or one Classic package that define it, and a script that creates it twice, are seen. | partly | `HANA-LINT-801` |
| 290 | `ERR_SQL_EXST_QUERY` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | Two queries of one `WITH` clause with the same name. | planned |  |
| 292 | `ERR_SQL_FEW_ARGUMENT` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A call with the wrong number of arguments. | reported | `HANA-LINT-410`, `HANA-LINT-411`, `HANA-LINT-416` |
| 293 | `ERR_SQL_INV_ARGUMENT` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | An argument of the wrong type. | reported | `HANA-LINT-410`, `HANA-LINT-411`, `HANA-LINT-416` |
| 294 | `ERR_SQL_MANY_PRIMARY_KEY` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A table with more than one primary key. Not reported: a key added to a table that another file defines. | partly | `HANA-LINT-423` |
| 295 | `ERR_SQL_LONG_MULTIKEY` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | Key columns whose sizes add up to more than the key size limit. Needs the byte size of each column. | not planned |  |
| 308 | `ERR_SQL_EXST_COLUMN` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | A column added that the table already has. Not reported: a table that another script creates. | partly | `HANA-LINT-802` |
| 309 | `ERR_SQL_SUBQ_TOP_ORDERBY` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | `TOP` or `ORDER BY` in a correlated subquery. | reported | `HANA-SYN-044` |
| 311 | `ERR_SQL_DROP_ALL_COLUMNS` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | Dropping every column of a table. | not planned |  |
| 313 | `ERR_SQL_INV_SEQ` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | A sequence name that the database does not have. | by design |  |
| 315 | `ERR_SQL_INV_SYNONYM` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | A synonym name that the database does not have. | by design |  |
| 316 | `ERR_SQL_INV_NUM_ARG_FUNC` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A function call with the wrong number of arguments. | reported | `HANA-LINT-411`, `HANA-LINT-416` |
| 318 | `ERR_SQL_DECIMAL_PRECISION` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A `DECIMAL` precision outside its range. | reported | `HANA-LINT-417` |
| 319 | `ERR_SQL_DECIMAL_SCALE` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A `DECIMAL` scale outside its range. | reported | `HANA-LINT-417` |
| 320 | `ERR_SQL_LOB_INDEX` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | An index on a LOB column. | not planned |  |
| 321 | `ERR_SQL_INV_VIEW` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | A view name that the database does not have. | by design |  |
| 322 | `ERR_SQL_EXST_VIEW` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | A view name that is already used. As 288. | partly | `HANA-LINT-801` |
| 324 | `ERR_SQL_EXST_SEQ` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | A sequence name that is already used. As 288. | partly | `HANA-LINT-801` |
| 328 | `ERR_SQL_INV_FUNC_PROC` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | A function or procedure name that the database does not have. | by design |  |
| 329 | `ERR_SQL_EXST_FUNC_PROC` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | A function or procedure name that is already used. As 288. | partly | `HANA-LINT-801` |
| 330 | `ERR_SQL_EXST_SYNONYM` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | A synonym name that is already used. As 288. | partly | `HANA-LINT-801` |
| 334 | `ERR_SQL_INV_PRIV` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A privilege name that does not exist. The privilege list syntax is checked, not the names. | partly | `HANA-SYN-025`, `HANA-SYN-042` |
| 336 | `ERR_SQL_INV_DEFAULT` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A default value that the column or variable type cannot hold. | reported | `HANA-LINT-408` |
| 338 | `ERR_SQL_ZERO_LEN_NOT_ALLOWED` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A declared type of length zero. `CAST` takes one on 2.0 SPS 08. | reported | `HANA-LINT-417` |
| 340 | `ERR_SQL_VAR_NOT_BOUND` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A parameter without a value. Reported for the bind variables of dynamic SQL. | partly | `HANA-SYN-043` |
| 342 | `ERR_SQL_COLLATE_CONFLICT` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | Two collations that conflict. | not planned |  |
| 343 | `ERR_SQL_INV_COLLATE_NAME` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A collation name that does not exist. No catalog of collation names. | not planned |  |
| 348 | `ERR_SQL_INV_DATETIME_FORMAT` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A date and time format that is not valid. Needs a grammar of format strings. | not planned |  |
| 362 | `ERR_SQL_INV_SCHEMA` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | A schema name that the database does not have. | by design |  |
| 363 | `ERR_SQL_MAX_NUM_INDEX_COLUMN` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | An index with more columns than the limit: 16, or 1,000 in a column table on 2.0 SPS 08 (`type-rules.md` §24.1). Not reported: more than 16 for a row table that another file defines. | partly | `HANA-LINT-423` |
| 365 | `ERR_SQL_NO_MATCHING_UNIQUE_OR_PRIMARY_KEY` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | A foreign key whose referenced columns are no primary key or unique key of the referenced table. Not reported: the columns of a key in another order. | partly | `HANA-LINT-422` |
| 366 | `ERR_SQL_NO_PRIMARY_KEY` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | A foreign key without referenced columns to a table without a primary key. 2.0 SPS 08 raises 7 for it. | reported | `HANA-LINT-422` |
| 367 | `ERR_SQL_MISMATCH_OF_COLUMN_NUMBERS` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | A foreign key with another number of columns than it references. | reported | `HANA-LINT-422` |
| 368 | `ERR_SQL_TEMP_TABLE_WITH_UNIQUE` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A unique constraint on a temporary table. A global temporary row table takes one. | reported | `HANA-LINT-423` |
| 369 | `ERR_SQL_MAX_VIEW_DEPTH` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | Views nested deeper than the limit. | not planned |  |
| 383 | `ERR_SQL_INV_IDENTIFIER` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | An identifier that is not valid. Reported for reserved words and wrong characters. Not reported: `_a` and `""` as names; where the table is known, they are missing columns (260). | partly | `HANA-SYN-005`, `HANA-SYN-006`, `HANA-SYN-045` |
| 384 | `ERR_SQL_TOO_LONG_CONSTANT` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A string literal longer than the limit. | not planned |  |
| 386 | `ERR_SQL_EXST_SCHEMA` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | A schema name that is already used. | not planned |  |
| 387 | `ERR_SQL_AMBG_TABLE` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A column with a name that two tables of the `FROM` clause share. | reported | `HANA-LINT-418` |
| 395 | `ERR_SQL_INV_USER_DEFINED_TYPE` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | A user-defined type name that the database does not have. | by design |  |
| 396 | `ERR_SQL_EXST_USER_DEFINED_TYPE` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | A user-defined type name that is already used. As 288. | partly | `HANA-LINT-801` |
| 397 | `ERR_SQL_INV_OBJ_NAME` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | An object name that the database does not have. | by design |  |
| 398 | `ERR_SQL_MANY_ORDER_BY` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | Two `ORDER BY` clauses in one query. | reported | `HANA-SYN-027` |
| 406 | `ERR_SQL_CANT_UPDATE_GEN_COL` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | A value or a `NULL` for a column that is `GENERATED ALWAYS` (`type-rules.md` §28.1). | planned |  |
| 407 | `ERR_SQL_INV_DATE_FORMAT` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A date format that is not valid. Needs a grammar of format strings. | not planned |  |
| 411 | `ERR_SQL_INV_TABLE_TYPE` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | A table type name that the database does not have. `HANA-LINT-413` suggests close indexed names. | by design |  |
| 422 | `ERR_SQL_MIXED_PRIVILEGE_NAMESPACES` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | One `GRANT` with SQL privileges and privileges of a namespace. | not planned |  |
| 426 | `ERR_SQL_NUM_COLUMN_MISMATCH` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | Column counts that do not match in a set operation. Reported for `UNION`, not for `INTERSECT`, `EXCEPT` and `MINUS`. For the column list of a view 2.0 SPS 08 raises 293. | partly | `HANA-LINT-420` |
| 432 | `WRN_SQL_DEPRECATED_SYNTAX` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | Syntax that SAP HANA marks deprecated. Reported for the `CE_*` operators. | partly | `HANA-PERF-001` |
| 435 | `ERR_SQL_INV_EXP` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | An expression that is not valid. Reported for missing operands and doubled operators. Not reported: a condition used as a value, and a value used as a condition (`WHERE id`). | partly | `HANA-SYN-024`, `HANA-SYN-042` |
| 440 | `ERR_SQL_TABLE_TYPE_CONVERSION_ERROR` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A table that does not convert to the declared table type. Reported for returned and `OUT` tables. | partly | `HANA-LINT-414` |
| 441 | `WRN_SQL_DEPRECATED_FEATURE` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A feature that SAP HANA marks deprecated. Reported for the `CE_*` operators. | partly | `HANA-PERF-001` |
| 442 | `ERR_SQL_MAX_NUM_COLUMN` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | More columns than a table may have. | not planned |  |
| 443 | `ERR_SQL_INV_CALC_SCENARIO` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | A calculation view name that the database does not have. | by design |  |
| 445 | `ERR_SQL_INV_TRIGGER` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | A trigger name that the database does not have. | by design |  |
| 446 | `ERR_SQL_EXST_TRIGGER` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | A trigger name that is already used. | not planned |  |
| 451 | `ERR_SQL_NOT_ALLOWED_SUBJ_TAB_ACCESS_TRIGGER` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A trigger body that changes the trigger's subject table. Not reported: a target with a schema where the subject has none, or the reverse. | reported | `HANA-SYN-029` |
| 454 | `WRN_SQL_WRONG_HINT_SYNTAX` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A hint that is not written correctly. The hint catalog lists the documented hints only. | by design |  |
| 455 | `ERR_SQL_READ_ONLY_SESSION_VARIABLE` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | `SET` of a predefined session variable that cannot be set. | not planned |  |
| 457 | `ERR_SQL_DPLC_CONSTRAINT` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A constraint name given twice. The constraints of other tables are not compared. | partly | `HANA-LINT-418` |
| 463 | `ERR_SQL_MAX_NUM_TABLE` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | More tables in a statement than the limit. | not planned |  |
| 464 | `ERR_SQL_MAX_PARSE_TREE_DEPTH` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A statement nested deeper than the parse tree limit. | not planned |  |
| 468 | `ERR_SQL_HINT` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A hint that SAP HANA rejects. The hint catalog lists the documented hints only. | by design |  |
| 501 | `ERR_SQL_SERIES_INVALID_SPEC` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A series definition that is not valid. | not planned |  |
| 647 | `ERR_SQL_NOT_ALLOWED_SYNTAX_FOR_TRIGGER` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A statement that a trigger body may not contain. | reported | `HANA-SYN-029` |
| 651 | `ERR_SQL_EXST_OBJECT` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | An object name that is already used. As 288. | partly | `HANA-LINT-801` |
| 671 | `ERR_SQL_EXST_LIBRARY` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | A library name that is already used. As 288. | partly | `HANA-LINT-801` |
| 672 | `ERR_SQL_DPLC_ASSOCIATION` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | An association name given twice. | reported | `HANA-LINT-418` |
| 724 | `ERR_SQL_INV_LIBRARY` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | A library name that the database does not have. | by design |  |
| 1281 | `ERR_SQLSCRIPT_WRONG_PARAMS` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | A call with the wrong number or types of arguments. | reported | `HANA-LINT-410`, `HANA-LINT-416` |
| 1282 | `ERR_SQLSCRIPT_OUT_PARAM_VAR` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | index | A value instead of a variable for an output parameter. | reported | `HANA-LINT-410` |
| 1283 | `ERR_SQLSCRIPT_OUT_PARAM_DEFAULT` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A default value for an `OUT` or `INOUT` parameter (`DEFAULT EMPTY` of an `OUT` table is allowed). | reported | `HANA-SYN-028` |
| 1284 | `ERR_SQLSCRIPT_DUP_PARAMETERS` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A parameter name given twice. | reported | `HANA-LINT-404` |
| 1285 | `ERR_SQLSCRIPT_DUP_DECL` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A name declared twice. Not reported: a cursor or a condition as one of the two, and a declaration before `BEGIN` with one after it. | partly | `HANA-LINT-404` |
| 1286 | `ERR_SQLSCRIPT_CURSOR_SELECT_STMT` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A cursor whose statement is no query. Reported for another statement, for a name alone and for a misspelled `SELECT`. Not reported: a statement after a common table expression, a function call and a string. | partly | `HANA-SYN-021`, `HANA-SYN-025`, `HANA-SYN-042`, `HANA-LINT-425` |
| 1287 | `ERR_SQLSCRIPT_ID_NOT_DECLARED` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A name that is not declared. Reported for assignments, reads, range loops, conditions and cursors. Not reported: a bare name inside SQL, which may be a column. | reported | `HANA-LINT-405`, `HANA-LINT-406`, `HANA-LINT-425` |
| 1288 | `ERR_SQLSCRIPT_NOT_ASSIGN_TARGET` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | An expression as the target of an assignment. Reported for `a + 1 = 2`. Not reported: `(o) = 1` and `:o = 1`. | partly | `HANA-SYN-041`, `HANA-SYN-042` |
| 1290 | `ERR_SQLSCRIPT_LHS_CANNOT_ASSIGNED` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | An expression as the left side of an assignment. Reported for `SELECT ... INTO a + 1`. Not reported: `INTO 1`. | partly | `HANA-SYN-042` |
| 1291 | `ERR_SQLSCRIPT_EXPR_WRONG_TYPE` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | An expression of the wrong type. | reported | `HANA-LINT-407`, `HANA-LINT-408`, `HANA-LINT-411` |
| 1292 | `ERR_SQLSCRIPT_ILLEGAL_EXIT_STMT` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | `BREAK` or `CONTINUE` outside a loop. | reported | `HANA-SYN-029` |
| 1293 | `ERR_SQLSCRIPT_ID_EXCEPTION_TYPE` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A name used as a condition that is no condition. Reported for names that are not declared. Not reported: a variable or a cursor. | partly | `HANA-LINT-406` |
| 1295 | `ERR_SQLSCRIPT_NOT_ALLOWED_STMT` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A statement that the routine kind or block does not allow. | reported | `HANA-SYN-029` |
| 1296 | `ERR_SQLSCRIPT_NOT_CURSOR` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | `OPEN`, `FETCH` or `CLOSE` of a name that is no cursor. | reported | `HANA-LINT-425` |
| 1297 | `ERR_SQLSCRIPT_NUM_FETCH_VALUES` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | `FETCH ... INTO` with another number of variables than the cursor has columns. Not reported: a query with `*`. | partly | `HANA-LINT-425` |
| 1299 | `ERR_SQLSCRIPT_NO_DATA_FOUND` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | `SELECT ... INTO` that finds no row. A run-time error that the rule anticipates. | reported | `HANA-LINT-003` |
| 1302 | `ERR_SQLSCRIPT_OUT_PARAM_IN_FUNCTION` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | An `OUT` or `INOUT` parameter of a function. | reported | `HANA-SYN-028` |
| 1304 | `ERR_SQLSCRIPT_CURSOR_ALREADY_OPEN` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | `OPEN` of a cursor that is already open. Reported as a warning when it is open on every path to the statement: 2.0 SPS 08 accepts it (`type-rules.md` §27.1). | partly | `HANA-LINT-426` |
| 1305 | `ERR_SQLSCRIPT_INVALID_RETURN_TYPE` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A return type that is not valid for the routine kind. Reported for a missing `RETURNS`. Not reported: a type that does not exist. | partly | `HANA-SYN-028`, `HANA-SYN-029`, `HANA-LINT-414` |
| 1306 | `ERR_SQLSCRIPT_RETURN_TYPE_MISMATCH` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A returned value that does not fit the declared return type. Reported for another number of columns, and for other names or another order of them. Not reported: a table function that returns a scalar value, a column of the wrong type, and a query that is assigned to a table variable. | partly | `HANA-LINT-414` |
| 1309 | `ERR_SQLSCRIPT_INVALID_USE_OF_TABLE_VARIABLE` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A table variable where it cannot be used. | reported | `HANA-LINT-407` |
| 1310 | `ERR_SQLSCRIPT_NOT_ALLOWED_SCALAR_TYPE` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A scalar where it cannot be used. | reported | `HANA-LINT-407` |
| 1314 | `ERR_SQLSCRIPT_INVALID_VARIABLE_NAME` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A reserved word as a variable name. | reported | `HANA-SYN-045` |
| 1315 | `ERR_SQLSCRIPT_RETURN_RESULT_SET_WITH_RESULTVIEW` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A procedure `WITH RESULT VIEW` that also returns a result set. | not planned |  |
| 1316 | `ERR_SQLSCRIPT_NOT_ASSIGNED_OUT_TABVAR` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | An `OUT` table variable that is never assigned. | reported | `HANA-LINT-007` |
| 1317 | `ERR_SQLSCRIPT_FUNCTION_NAME_MAX_LEN` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A function name longer than the limit. | not planned |  |
| 1318 | `ERR_SQLSCRIPT_BUILTIN_NOT_DEFINED` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | An error in a call of a `CE_*` operator. The operators are deprecated, and the rule reports every call. | by design | `HANA-PERF-001` |
| 1319 | `ERR_SQLSCRIPT_BUILTIN_PARAM_NOT_TABLE_NAME` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | An error in a call of a `CE_*` operator. The operators are deprecated, and the rule reports every call. | by design | `HANA-PERF-001` |
| 1320 | `ERR_SQLSCRIPT_BUILTIN_PARAM_ATTRIBUTE_WITH_SCHEMA` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | An error in a call of a `CE_*` operator. The operators are deprecated, and the rule reports every call. | by design | `HANA-PERF-001` |
| 1321 | `ERR_SQLSCRIPT_BUILTIN_PARAM_ATTRIBUTE_WITH_ALIAS` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | An error in a call of a `CE_*` operator. The operators are deprecated, and the rule reports every call. | by design | `HANA-PERF-001` |
| 1322 | `ERR_SQLSCRIPT_CALC_ATTR_NOT_ALLOWED` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | An error in a call of a `CE_*` operator. The operators are deprecated, and the rule reports every call. | by design | `HANA-PERF-001` |
| 1323 | `ERR_SQLSCRIPT_BUILTIN_PARAM_NOT_COL_OR_AGGR_VECTOR` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | An error in a call of a `CE_*` operator. The operators are deprecated, and the rule reports every call. | by design | `HANA-PERF-001` |
| 1324 | `ERR_SQLSCRIPT_BUILTIN_MISSING_JOIN_ATTR_IN_PROJECTION` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | An error in a call of a `CE_*` operator. The operators are deprecated, and the rule reports every call. | by design | `HANA-PERF-001` |
| 1325 | `ERR_SQLSCRIPT_BUILTIN_PARAM_NOT_SQLIDENT_VECTOR` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | An error in a call of a `CE_*` operator. The operators are deprecated, and the rule reports every call. | by design | `HANA-PERF-001` |
| 1326 | `ERR_SQLSCRIPT_DUPLICATE_ATTRIBUTE_NAME` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A call of a `CE_*` operator with a column name twice. The operators are deprecated, and the rule reports every call. Also a query with such columns that is assigned to a table variable (`type-rules.md` §15.1), which is not reported. | partly | `HANA-PERF-001` |
| 1327 | `ERR_SQLSCRIPT_PARAM_UNSUPPORTED_TYPE` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | An error in a call of a `CE_*` operator. The operators are deprecated, and the rule reports every call. | by design | `HANA-PERF-001` |
| 1328 | `ERR_SQLSCRIPT_BUILTIN_MISSING_ATTRIBUTE_IN_PROJECTION` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | An error in a call of a `CE_*` operator. The operators are deprecated, and the rule reports every call. | by design | `HANA-PERF-001` |
| 1329 | `ERR_SQLSCRIPT_BUILTIN_DUPLICATE_COLUMN_NAME` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | An error in a call of a `CE_*` operator. The operators are deprecated, and the rule reports every call. | by design | `HANA-PERF-001` |
| 1330 | `ERR_SQLSCRIPT_BUILTIN_CALCATTR_EXPRESSION_SYNTAX` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | An error in a call of a `CE_*` operator. The operators are deprecated, and the rule reports every call. | by design | `HANA-PERF-001` |
| 1331 | `ERR_SQLSCRIPT_BUILTIN_FILTER_EXPRESSION_SYNTAX` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | An error in a call of a `CE_*` operator. The operators are deprecated, and the rule reports every call. | by design | `HANA-PERF-001` |
| 1332 | `ERR_SQLSCRIPT_BUILTIN_FIRST_PARAM_NOT_COLUMN_TABLE` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | An error in a call of a `CE_*` operator. The operators are deprecated, and the rule reports every call. | by design | `HANA-PERF-001` |
| 1333 | `ERR_SQLSCRIPT_BUILTIN_JOINATTR_NOT_FOUND_IN_VAR` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | An error in a call of a `CE_*` operator. The operators are deprecated, and the rule reports every call. | by design | `HANA-PERF-001` |
| 1334 | `ERR_SQLSCRIPT_BUILTIN_IN_PARAM_NOT_SAME_TABLE_TYPE` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | An error in a call of a `CE_*` operator. The operators are deprecated, and the rule reports every call. | by design | `HANA-PERF-001` |
| 1337 | `ERR_SQLSCRIPT_VAR_DEPENDS_ON_UNASSIGNED_VAR` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A variable that depends on one never assigned. Reported for scalar variables. Not reported: table variables, and a variable that only some branches assign. | partly | `HANA-LINT-004` |
| 1338 | `ERR_SQLSCRIPT_CE_CONVERSION_CUSTOM_TAB_MISSING` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | An error in a call of a `CE_*` operator. The operators are deprecated, and the rule reports every call. | by design | `HANA-PERF-001` |
| 1342 | `ERR_SQLSCRIPT_CE_CALC_ATTRIBUTE_AND_ALIAS_ARE_SAME` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | An error in a call of a `CE_*` operator. The operators are deprecated, and the rule reports every call. | by design | `HANA-PERF-001` |
| 1344 | `ERR_SQLSCRIPT_NOT_ALLOWED_DYNAMIC_SQL` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | Dynamic SQL or DDL where the routine kind or block does not allow it. | reported | `HANA-SYN-029` |
| 1345 | `ERR_SQLSCRIPT_NOT_ALLOWED_CONCURRENT_WRITES` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | Two statements of a parallel block that write one table. Not reported: the tables that a called procedure writes. | partly | `HANA-SYN-029` |
| 1346 | `ERR_SQLSCRIPT_NOT_ALLOWED_CONCURRENT_READ_AND_WRITE` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A parallel block that reads and writes one table. Not reported: the tables that a called procedure or function uses. | partly | `HANA-SYN-029` |
| 1349 | `ERR_SQLSCRIPT_INITIAL_ASSIGNMENT_REQUIRED_FOR_CONSTANT_TABLE` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A constant table variable declared without a value. | reported | `HANA-SYN-028` |
| 1350 | `ERR_SQLSCRIPT_NOT_ALLOWED_NON_DETERMINISTIC_FEATURE` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A non-deterministic function in a deterministic routine. | reported | `HANA-SYN-029` |
| 1353 | `ERR_SQLSCRIPT_NOT_NULL_COLUMN_IGNORED` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | `NOT NULL` in a table type of SQLScript. Whether SAP HANA ignores it depends on a configuration parameter and a session variable. | not planned |  |
| 1354 | `ERR_SQLSCRIPT_CURSOR_NOT_OPENED` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | `FETCH` from a cursor that is not open. Reported when it is open on no path to the statement. | partly | `HANA-LINT-426` |
| 1357 | `ERR_SQLSCRIPT_CE_TYPE_MISMATCH` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | An error in a call of a `CE_*` operator. The operators are deprecated, and the rule reports every call. | by design | `HANA-PERF-001` |
| 1358 | `ERR_SQLSCRIPT_LIB_WITHOUT_USING` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A library member used without `USING` of its library. The guides call members this way, by the name of the library (`lib:proc(...)`): without `USING`, SAP HANA looks for the library in the default schema. | by design |  |
| 1361 | `ERR_SQLSCRIPT_INVALID_PRAGMA` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | source | A pragma that does not exist. | reported | `HANA-SYN-005` |

---

## 6. Codes That Need a Database

### 6.1 Run time

300–307, 310, 312, 314, 326, 339, 341, 344, 349, 359–361, 371–377, 379, 391, 402, 409, 429, 430, 433, 434, 439, 459, 461, 462, 465, 478, 479, 486, 487, 498, 640, 648, 658, 668–670, 677, 687, 689, 700, 716, 718, 719, 725, 726, 730, 731, 735, 749, 1298, 1300, 1301, 1303, 1335, 1336, 1339–1341, 1343, 1348, 1356, 1359, 1362–1365.

`HANA-LINT-003` reports the one run-time case that a statement makes likely: `SELECT ... INTO` without a handler, which raises 1299 when no row is found (§5). `HANA-LINT-408` reports 359, a string that is too long for a variable, 339, a string that is no number, and 303, a string that is no date or time, where the string is a literal (`type-rules.md` §10.2).

Some errors outside the scope of §2 come from the types of a statement, too: 7, a typed literal in an expression of SQLScript (`HANA-LINT-428`, `type-rules.md` §29), and 2, a `TIME` compared with a `SECONDDATE` or `TIMESTAMP` (`HANA-LINT-429`, §30). The same two types in `COALESCE` are 316, and in `GREATEST` and `LEAST` 264 (`HANA-LINT-430`, §31).

### 6.2 Database

258, 261, 289, 296–299, 317, 323, 327, 331, 332, 345, 346, 350–358, 364, 370, 378, 380–382, 385, 388–390, 392–394, 399, 403–405, 408, 410, 412–417, 419, 420, 423–425, 427, 431, 436–438, 444, 447–450, 452, 453, 456, 460, 466, 469–477, 480–484, 488–496, 502–510, 513, 641–646, 649, 650, 653–657, 659–667, 673–676, 678–686, 690–699, 701, 702, 704–715, 717, 720–723, 727–729, 732, 734, 736–748, 750, 1152–1164, 1856, 1968.

---

## 7. Unclear Codes

256, 262, 273, 281–285, 291, 325, 333, 335, 337, 347, 400, 401, 418, 421, 458, 467, 485, 499, 500, 652, 733, 1280, 1289, 1294, 1307, 1308, 1311–1313, 1347, 1351, 1352, 1355, 1360, 2816–2891.

The list describes 2816–2891 only as `SqlScript`. Their type names are close to those of 1281–1365, and some name the `CE_*` operators and routines of other languages. A code moves to §5 when a guide or a probe (`../connectivity/live-access.md` §6.1) shows which statement raises it.

`HANA-LINT-418` reports the statement that 335 (an alias given twice in the select list of a view) may stand for, without this code. 2.0 SPS 08 raises 272 for it (`type-rules.md` §19.1).

---

## 8. Planned Checks

A new check is listed here with the `planned` codes of §5 that it covers. Its rules are specified with the check.

| Check | Codes | Needs |
| :--- | :--- | :--- |
| A name twice in a `WITH` clause | 290 | the statement |
| A write to a column that SAP HANA generates | 406 | `generated` of the column in the index, with `ALWAYS` told apart from `BY DEFAULT` |

---

## 9. Maintenance

- §5 is the map from codes to rules. A rule's spec may also name the code among its facts, as `type-rules.md` §16.1 does for 260 and `syntax-rules.md` `HANA-SYN-044` for 309.
- A new rule or a rule that reports more forms updates the status of its codes here, in the same change.
- When a guide adds codes, they are classified here before a rule uses them.

---

## 10. Tests

`test/error-codes.test.ts` reads §5 and checks: codes in ascending order, each once, within the scope; a class and a status of the lists of §3; every rule named is a rule of a spec of `docs/specs/diagnostics/`; a `reported` or `partly` row names at least one rule, and a `planned` row none; every `planned` code appears in §8, and §8 names only codes that are `planned` or `partly`; the numbers of codes in §3 are those of §5.
