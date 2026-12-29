# SAP HANA XSC <-> XSA/HDI Migration & Refactoring Specification

> **Status:** Authoritative Specification (Phase 3)
> **Rule Namespace:** `HANA-MIG-001` – `HANA-MIG-022`, `HANA-MIG-030` (to SAP HANA Cloud, §4)
> **Platforms:** `[XSC]` <-> `[XSA]` `[HDI]` `[CLOUD]`
>
> **Sources:**
> - SAP HANA XS Advanced Migration Guide, "Translation Texts in XS Classic & XS Advanced" … "xsaccess"
> - SAP HANA HDBTable Syntax Reference, "Creating the Persistence Model with HDBTable" … "Table-Import Configuration Error Messages"
> - SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "Roles (.hdbrole and .hdbroleconfig)" … "Table Type (.hdbtabletype)"
> - `docs/specs/grammars/hdb-classic-kv.md`
> - `docs/specs/artifacts/hdbrole-formatting.md`
> - `docs/specs/grammars/cds.md`
> - SAP HANA Cloud Migration Guide, "R INTEGRATION" (§4)
> - SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "Migration-Related SQL and SQLScript Compatibility" (§4)

---

## 1. Rule & Transformation Index

| Rule ID | Severity | Direction | Target Extensions | Auto-Convert / QuickFix | Summary |
| :--- | :--- | :--- | :--- | :---: | :--- |
| `HANA-MIG-001` | `Information` | `[XSC]` <-> `[HDI]` | `.hdbtable` | Bidirectional | Classic KV `.hdbtable` (`table.columns = [...]`) <-> HDI DDL (`COLUMN TABLE ...`). |
| `HANA-MIG-002` | `Information` | `[XSC]` <-> `[HDI]` | `.hdbview` | Bidirectional | Classic KV `.hdbview` (`query = "..."`) <-> HDI DDL (`VIEW ... AS ...`). |
| `HANA-MIG-003` | `Information` | `[XSC]` <-> `[HDI]` | `.hdbsequence` | Bidirectional | Classic KV `.hdbsequence` <-> HDI DDL (`SEQUENCE ...`). |
| `HANA-MIG-004` | `Information` | `[XSC]` -> `[HDI]` | `.hdbrole` | Yes | Classic `.hdbrole` privilege DSL -> HDI JSON `.hdbrole` schema. |
| `HANA-MIG-005` | `Warning` | `[XSC]` -> `[HDI]` | `.hdbdd`, `.hdbcds` | Yes | `.hdbdd` `@Schema` and XSC `@Catalog.*` annotations -> HDI `.hdbcds`. |
| `HANA-MIG-006` | `Information` | `[XSC]` -> `[HDI]` | `.hdbstructure` | Yes | Classic KV `.hdbstructure` -> HDI DDL `.hdbtabletype` (`TYPE ... AS TABLE (...)`). |
| `HANA-MIG-010` | `Warning` | `[XSC]` -> `[HDI]` | `.hdbprocedure`, `.hdbfunction` | Yes | Remove `DEFAULT SCHEMA <schema>` clause disallowed in schema-agnostic HDI deployments. |
| `HANA-MIG-011` | `Warning` | `[XSC]` -> `[HDI]` | `.hdbprocedure`, `.hdbview`, `.xsjs`, `.xsodata` | Yes | Remove hardcoded `_SYS_BIC` or explicit schema prefixes (`"SCHEMA"."pkg::OBJ"`). |
| `HANA-MIG-012` | `Information` | `[XSC]` -> `[HDI]` | `.hdbschema`, `.hdbti`, `.xsodata` | Partial | Obsolete `.hdbschema` / `.hdbti` -> `.hdbtabledata` / `.xsodata` `"/" -> "::"` & schema cleanup. |
| `HANA-MIG-013` | `Information` | `[XSC]` -> `[HDI]` | renamed, replaced or unsupported suffixes (`docs/specs/artifacts/artifact-registry.md`) | Rename | The file suffix is renamed, replaced or not supported in HDI. A file-rename QuickFix where the content stays valid. |
| `HANA-MIG-020` | `Warning` | `[XSC]` -> `[XSA]` | `.xsjs`, `.xsjslib` | No | XS Classic APIs that `@sap/xsjs` does not support (`$.repo`, `$.config`, `$.session` members tagged `none`) or that check XSUAA scopes instead (`hasAppPrivilege`, `assertAppPrivilege`). |
| `HANA-MIG-021` | `Warning` | `[XSC]` -> `[XSA]` | `.xsjs`, `.xsjslib` | Yes (single clause) | Guarded catch clause `catch (<name> if <expr>)`: a SpiderMonkey extension that Node.js rejects. |
| `HANA-MIG-022` | `Information` | `[XSC]` -> `[XSA]` | `.xsjs`, `.xsjslib` | Partial (`Array`, `String`) | `instanceof Array` / `String` / `RegExp` / `Number` can be false in `@sap/xsjs`. |
| `HANA-MIG-030` | `Error` / `Warning` | `[XSC]` `[XSA]` `[HDI]` -> `[CLOUD]` | SQL and SQLScript files | No | `LANGUAGE R` / `RLANG` procedure: SAP HANA Cloud has no R integration (`Error` for `cloud` alone, `Warning` beside another target). |

*(Note: Structural conversion diagnostics `HANA-MIG-001`–`004` and `006` fire as low-noise `Information` hints on classic artifacts or when reverse-converting HDI artifacts via command palette `hanasql.migrate.*`, enabling single-click preview/apply CodeActions without spamming errors in pure XSC workspaces.)*

---

## 2. AST Mapping Contracts

### 2.1 `.hdbtable` (`HANA-MIG-001`: Classic KV <-> HDI DDL)

> Source: SAP HANA XS Advanced Migration Guide, "hdbtable"; SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "Tables (.hdbtable and .hdbdropcreatetable)"

#### Classic KV Properties -> HDI DDL Clauses

| Classic KV Field | HDI DDL Equivalent | Notes |
| :--- | :--- | :--- |
| `table.schemaName = "S";` | *(Omitted in HDI)* | Container owns schema; stripped cleanly on XSC -> HDI. |
| `table.tableType = COLUMNSTORE \| ROWSTORE;` | `COLUMN TABLE` / `ROW TABLE` | Default to `COLUMN TABLE` if omitted. |
| `table.temporary = true;` | `GLOBAL TEMPORARY COLUMN TABLE` | Or `GLOBAL TEMPORARY ROW TABLE`. |
| `table.description = "...";` | `COMMENT '...'` (table-level) | Escapes single quotes (`''`). |
| `table.loggingType = NOLOGGING \| LOGGING;` | `NO LOGGING` (HDI `<table_option>`) | Appended after closing paren when `NOLOGGING`. |
| `table.columns = [{...}];` | `("<col>" <SQLTYPE> ...)` | Inside column list (see column field mapping below). |
| `table.primaryKey.pkcolumns = ["A", "B"];` | `, PRIMARY KEY ("A", "B")` | Appended inside column/constraint parenthesis list. |
| `table.indexes = [{...}];` | Extracted `.hdbindex` suggestion | HDI enforces one object per file; emits `-- TODO(.hdbindex): [UNIQUE] [BTREE\|CPBTREE] INDEX "<name>" ON "<tbl>" (...)` comment block below table DDL. |

#### Column Struct Mapping

| Classic Column Key | HDI Column Syntax | Notes |
| :--- | :--- | :--- |
| `name = "COL";` | `"COL"` | Preserves exact column identifier. |
| `sqlType = <TYPE>;` | `<TYPE>` | Base SQL type (`VARCHAR`, `NVARCHAR`, `INTEGER`, `BIGINT`, `DECIMAL`, `DAYDATE`, `SECONDDATE`, `TIMESTAMP`, `CLOB`, `NCLOB`, `BLOB`, `DOUBLE`, `REAL`, etc.). |
| `length = N;` | `(<N>)` | Applied to string/binary types (`VARCHAR`, `NVARCHAR`, `ALPHANUM`, `VARBINARY`, `SHORTTEXT`). |
| `precision = P; scale = S;` | `(<P>, <S>)` or `(<P>)` | Applied to `DECIMAL` / numeric precision types (`scale` defaults omitted if absent). |
| `nullable = false \| true;` | `NOT NULL` | Emitted only when `nullable = false`; `NULL` omitted or optional. |
| `defaultValue = <val>;` | `DEFAULT <literal>` | String literals `'...'`; unquoted keywords (`CURRENT_TIMESTAMP`, integers, booleans) kept unquoted unless string-typed. |
| `comment = "...";` | `COMMENT '...'` | Escapes internal `'`. |

**Unreadable columns:** when `table.columns` has no `]`, or has an item that is no `{ ... }` with a `name`, the conversion would leave columns out. `HANA-MIG-001` and `HANA-MIG-006` then have no QuickFix, and the conversion command says that the output misses columns.

**Unreadable assignments:** text that is no assignment, such as a key without its `=` (`classic-kv-formatting.md` §2.4), would be left out as well. `HANA-MIG-001`, `002`, `003` and `006` then have no QuickFix, and the conversion command says that the output misses a part of the file.

#### HDI DDL -> Classic KV Reverse Mapping
- Object name extracted from `<COLUMN|ROW> TABLE ["schema".]"name"` -> derives fallback identifier for `table.schemaName = "<TARGET_SCHEMA>";` (default `"MYSCHEMA"` unless workspace/file annotation provides it) and `table.tableType = COLUMNSTORE | ROWSTORE;`.
- Column definitions (`"COL" TYPE[(len|p,s)] [DEFAULT ...] [NOT NULL] [COMMENT '...']`) map back to `{name = "..."; sqlType = ...; nullable = true|false; length/precision/scale; defaultValue; comment;}`.
- `PRIMARY KEY ("A", "B")` maps to `table.primaryKey.pkcolumns = ["A", "B"];`.
- Table-level `COMMENT '...'` maps to `table.description = "...";`.

**Example (`HANA-MIG-001`):**
```text
// Before (XSC Classic .hdbtable)
table.schemaName = "APP_SCHEMA";
table.tableType = COLUMNSTORE;
table.description = "Sales orders";
table.columns = [
  {name = "ORDER_ID"; sqlType = BIGINT; nullable = false;},
  {name = "CUST_NAME"; sqlType = NVARCHAR; length = 120; nullable = true; defaultValue = "N/A"; comment = "Customer";},
  {name = "AMOUNT"; sqlType = DECIMAL; precision = 15; scale = 2; nullable = false;}
];
table.primaryKey.pkcolumns = ["ORDER_ID"];
```
```sql
-- After (HDI .hdbtable)
COLUMN TABLE "app.data::ORDERS" (
  "ORDER_ID" BIGINT NOT NULL,
  "CUST_NAME" NVARCHAR(120) DEFAULT 'N/A' COMMENT 'Customer',
  "AMOUNT" DECIMAL(15, 2) NOT NULL,
  PRIMARY KEY ("ORDER_ID")
) COMMENT 'Sales orders'
```

---

### 2.2 `.hdbview` (`HANA-MIG-002`: Classic KV <-> HDI DDL)

> Source: SAP HANA XS Advanced Migration Guide, "hdbview"; SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "SQL Views (.hdbview)"

#### Classic KV -> HDI DDL Mapping
1. Parse `schema = "<S>";`, `query = "<Q>";`, optional `public = ...;`, `depends_on_table`, `depends_on_view`, `depends_on`.
2. Unescape JavaScript/KV string escapes inside `query` (`\"` -> `"`, `\n` -> newline, `\t` -> tab, `\\` -> `\`).
3. Strip the schema qualifier `<S>.` and rewrite `_SYS_BIC` references (`HANA-MIG-011`) in table/view references inside `<Q>` so container-local objects resolve cleanly (cross-schema objects still emit `.hdbsynonym` reminder comment if another schema prefix remains). A schema qualifier is an identifier token followed by `.`: a quoted identifier equal to `<S>` (`"SALES".`), or an unquoted one equal to `<S>` after upper-casing (`SALES.`, `sales.`). Quoted identifiers that only contain the name (`"sales.data::ORDERS"`, `"Sales.Region"`), string literals and comments are never changed.
4. Determine HDI view artifact name from active file URI path / basename (e.g., `my.pkg::MY_VIEW` or `"MY_VIEW"`).
5. Emit:
   ```sql
   VIEW "<OBJECT_NAME>"
   AS <unescaped_query>
   ```
   *(Omitting trailing semicolon unless project/dialect requires it; pure HDI `.hdbview` examples omit `;` or allow without `CREATE`.)*

#### HDI DDL -> Classic KV Reverse Mapping
1. Parse `[PUBLIC] VIEW ["schema".]"name" AS <SELECT ...>` (excluding trailing `WITH ASSOCIATIONS` or noting unsupported HDI associations in comment).
2. Escape `"` as `\"` inside `<SELECT ...>` and strip trailing `;`.
3. Extract `FROM` / `JOIN` table/view identifiers into `depends_on = [...];` (if resolvable), emit `schema = "MYSCHEMA";` + `query = "...";`.

---

### 2.3 `.hdbsequence` (`HANA-MIG-003`: Classic KV <-> HDI DDL)

> Source: SAP HANA XS Advanced Migration Guide, "hdbsequence"; SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "Sequences (.hdbsequence)"

| Classic KV Field | HDI DDL Clause | Notes |
| :--- | :--- | :--- |
| `schema = "...";` | *(Removed in HDI)* | |
| `increment_by = N;` | `INCREMENT BY N` | |
| `start_with = N;` | `START WITH N` | |
| `maxvalue = N;` | `MAXVALUE N` | |
| `nomaxvalue = true \| false;` | `NO MAXVALUE` (if `true`) | |
| `minvalue = N;` | `MINVALUE N` | |
| `nominvalue = true \| false;` | `NO MINVALUE` (if `true`) | |
| `cycles = true \| false;` | `CYCLE` (if `true`) / `NO CYCLE` (if `false`) | |
| `reset_by = "<query>";` | `RESET BY <unescaped query>` | Strips the `"<schema>".` prefix matching `schema=` (same rule as `.hdbview`, §2.2 step 3). |
| `public`, `depends_on*` | *(Removed in HDI)* | |

> `NO MAXVALUE` / `NO MINVALUE` are two words in the HANA SQL `<sequence_parameter>` grammar
> (SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "CREATE SCHEMA SYNONYM Statement (Data Definition)" … "CREATE TABLE Statement (Data Definition)":151-190).
> The single-word `NOMAXVALUE` / `NOMINVALUE` is invalid and must never be emitted; the reverse converter
> still accepts it so files written by converter versions <= 0.10.1 convert back.

```sql
-- Example HDI .hdbsequence output
SEQUENCE "my.pkg::SEQ_ORDER_ID"
  INCREMENT BY 1
  START WITH 1000
  NO MAXVALUE
  RESET BY SELECT IFNULL(MAX("ORDER_ID"), 0) + 1 FROM "my.pkg::ORDERS"
```

---

### 2.4 `.hdbrole` (`HANA-MIG-004`: Classic DSL -> HDI JSON)

> Source: SAP HANA XS Advanced Migration Guide, "hdbrole"; `docs/specs/artifacts/hdbrole-formatting.md`; SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "Roles (.hdbrole and .hdbroleconfig)"

| Classic `.hdbrole` Statement | HDI JSON `.hdbrole` Property | Notes |
| :--- | :--- | :--- |
| `role pkg::RoleName [extends ...]` | `"role": { "name": "pkg::RoleName", ... }` | The header is split at each `extends`: only the tokens before the first one form the name. Append `#` only when an object or schema privilege carries `WITH GRANT OPTION`. |
| `extends role pkg::A, pkg::B` | `"schema_roles": [{ "names": ["pkg::A", "pkg::B"] }]` | Container-local schema role reference. Allowed in the header or as a body statement, and may list several roles. |
| `extends catalog role "R1", "R2"` | `"global_roles": ["R1", "R2"]` | External catalog role. |
| `system privilege: P1, P2;` | `"system_privileges": ["P1", "P2"]` | Direct array. HDI has no grant-option form, so `WITH GRANT OPTION` is dropped and reported. |
| `schema x.hdbschema: P;` | `"schema_privileges": [{ "privileges": ["P"] }]` | Local container schema omits `"reference"`. |
| `catalog schema "S": P;` | `"schema_privileges": [{ "reference": "S_REF", "privileges": ["P"] }]` | Requires `.hdbroleconfig` / `.hdbgrants` mapping external schema `"S"`. |
| `sql object pkg:A.hdbtable, pkg:B.hdbprocedure: P;` | `"object_privileges": [{ "name": "pkg::A", "type": "TABLE", ... }, { "name": "pkg::B", "type": "PROCEDURE", ... }]` | One entry per comma-separated object, each sharing the privilege list. The name converts `pkg:OBJ.suffix` to `pkg::OBJ`, and the type comes from the object's own suffix (see the suffix table below). An unknown suffix is kept in the name, gets the `"TABLE"` placeholder, and is reported. |
| `catalog sql object "S"."O": P;` | `"object_privileges": [{ "name": "O", "type": "TABLE", "privileges": ["P"] }]` | Reports a `.hdbsynonym` reminder for the external object `S.O` and asks the user to confirm the assumed type. |
| `analytic privilege: ...;` | `"schema_analytic_privileges": [{ "privileges": [...] }]` | Must migrate classic XML analytic privilege to SQL analytic privilege. |
| `catalog analytic privilege: ...;` | `"schema_analytic_privileges": [...]` | Same. |
| `... WITH GRANT OPTION;` | `"privileges_with_grant_option": [...]` | Moves grantable privileges into `privileges_with_grant_option` (requires `#` on role name). |
| `package <pkg>: ...;` | *(Dropped — deprecated in HDI)* | Repository packages do not exist in HDI. Reported. |
| `application privilege: <p>;` | *(Dropped from `.hdbrole` — move to `xs-security.json`)* | Reported, with a pointer to XSUAA scope migration. |

**Object suffix -> `type`:** `hdbtable`, `table` -> `TABLE`; `hdbview`, `view`, `attributeview`, `analyticview`, `calculationview`, `hdbcalculationview` -> `VIEW`; `hdbprocedure`, `procedure` -> `PROCEDURE`; `hdbfunction`, `hdbtablefunction`, `hdbscalarfunction` -> `FUNCTION`; `hdbsequence`, `sequence` -> `SEQUENCE`; `hdbsynonym` -> `SYNONYM`.

**Reporting dropped content:** JSON cannot hold comments or notes. Everything the QuickFix cannot carry over is listed in the `HANA-MIG-004` diagnostic message under `Not carried over by the QuickFix:`, one `<statement> — <reason>` line per item. That covers source comments (§4), `package` and `application privilege` statements, the `catalog sql object` synonym reminder, unknown object types, and a system-privilege grant option.

---

### 2.5 `.hdbdd` -> `.hdbcds` (`HANA-MIG-005`)

> Source: SAP HANA XS Advanced Migration Guide, "Migrated XS Database Objects"; `docs/specs/grammars/cds.md`

| Classic `.hdbdd` Construct | HDI `.hdbcds` Conversion |
| :--- | :--- |
| `@Schema : 'MY_SCHEMA'` (or `@Schema: '...'`) | **Remove** completely (HDI assigns container schema automatically). |
| `@Catalog.tableType : #COLUMN` | Remove the annotation and add `column store;` to the entity's technical configuration, which follows the entity's closing brace: `entity E { ... } technical configuration { column store; };`. |
| `@Catalog.tableType : #ROW` | Same, with `row store;`. |
| `@Catalog.index : [ { name : 'IDX', unique : true, order : #ASC, elementNames : ['A', 'B'] } ]` | One clause per index, ordered as a whole: `[unique] index IDX on (A, B) asc;` (`#DESC` -> `desc`). |
| `@WithStructuredPrivilegeCheck` | Replace with `with structured privilege check` clause on `view` / `entity` (or note HDI compatibility). |
| `using "SCHEMA"::Obj;` | Strip explicit external schema where local container object applies. |

**Technical configuration placement** (SAP HANA Core Data Services (CDS) Reference, "CDS Entity Syntax Options in XS Advanced"; `docs/specs/grammars/cds.md`):

1. The block always goes **after** the entity's closing brace, never inside the element list: `} technical configuration { ... };`. XS advanced does not support `@Catalog.tableType` or `@Catalog.index`.
2. **No block yet:** insert `technical configuration { ... }` right after the entity's `}`, before its `;` (add the `;` when it is missing). For a multi-line entity, put each clause on its own line at the element indentation, with the closing `}` at the entity brace's indentation. For a single-line entity, keep it on one line.
3. **Block already present:** merge the clauses into it before its closing `}`. Skip the store clause when the block already has `column store;` or `row store;`, and skip any index whose name is already declared. SAP forbids the annotation and the matching clause together, so the existing clause wins and nothing is duplicated.
4. Store clauses come before index clauses. Running the fix again on its own output changes nothing.

### 2.6 `.attributeview` / `.analyticview` -> `.hdbcalculationview` (no rule yet)

> Source: SAP HANA XS Advanced Migration Guide, "Modeler Artifacts (Attribute, Analytic, Calcview etc.)" (Pages 73–74)

XS Classic attribute views become calculation views with `dataCategory="DIMENSION"` and analytic views become calculation views with `dataCategory="CUBE"`. The migrator has no conversion or diagnostic for them yet. The structure mapping and the list of features removed during migration are in `docs/specs/artifacts/xsc-modeled-views.md` §5. SQL references to the activated views (`"_SYS_BIC"."pkg/AT_X"` -> `"pkg::AT_X"`) are already rewritten by `HANA-MIG-011`.

---

## 3. Code-Level Migration Rules (`HANA-MIG-010` – `HANA-MIG-022`)

**Platform scope:** every rule in this section is off when `hanasql.analyze.migration` is `false` or the target platform set (`sql-intellisense.md` §11) is `xsc` alone, like the rules of §2 and `HANA-MIG-013`. An XS Classic project keeps its `DEFAULT SCHEMA` clauses, `_SYS_BIC` references and `$.repo` calls, so reporting them there only adds noise. A set with any other platform runs the rules as described below. So does a migration set such as `["xsc", "xsa"]`, where the hints are the point.

### `HANA-MIG-010` `DEFAULT SCHEMA` in Stored Procedures/Functions
- **Severity:** `Warning`
- **Target Extensions:** `.hdbprocedure`, `.hdbfunction`, `.sql`
- **AST / Lexical Trigger:** `DEFAULT SCHEMA <ident>` inside `CREATE PROCEDURE` / `PROCEDURE` / `FUNCTION` header in HDI-oriented code (also catches XSC KV artifact properties `default_schema` in headers).
- **Diagnostic Span:** from `DEFAULT` to the schema name.
- **QuickFix:** Remove `DEFAULT SCHEMA <ident>` from the procedure/function header (SAP HANA XS Advanced Migration Guide, "hdbprocedure"). The edit also removes the whitespace the clause leaves behind:
  - Alone on its line: the whole line, line break included.
  - First on its line, more header text after it: the clause and the spaces after it, so the line keeps its indentation.
  - Otherwise: the clause and the spaces before it, and the spaces after it when it ends its line.

### `HANA-MIG-011` Hardcoded Schema or `_SYS_BIC` Qualifiers
- **Severity:** `Warning`
- **Target Extensions:** `.hdbprocedure`, `.hdbfunction`, `.hdbview`, `.xsjs`, `.xsjslib`, `.xsodata`
- **AST / Lexical Trigger:**
  - Object reference matching `"_SYS_BIC"."pkg/name"` or `_SYS_BIC."pkg/name"` or `"_SYS_BIC"."pkg::name"`, OR explicit `"_SYS_REPO".*` usage.
  - `.xsodata` exposed service paths using slash separator `"pkg/VIEW.calculationview"` (SAP HANA XS Advanced Migration Guide, "Migrated XS JavaScript (JS) Objects" § XS Odata Files).
  - `.xsjs` / `.xsjslib`: every `_SYS_BIC` reference inside a string or template literal, each with its own diagnostic and QuickFix. The SQL identifier quotes may be plain (`'... "_SYS_BIC"."pkg/CV" ...'`) or escaped, as a double-quoted JavaScript string needs (`"... \"_SYS_BIC\".\"pkg/CV\" ..."`). The replacement writes its quotes the way the object name's quotes are written (`\"pkg::CV\"`), so the string stays valid.
- **QuickFix:**
  - Replace `"_SYS_BIC"."pkg/name"` -> `"pkg::name"` (add suggestion for `.hdbsysbicsynonym` / `.hdbsynonym` if cross-container). Only the first `/` changes: it separates the package (whose levels use `.`) from the object name, and the object name can hold more `/`. The views generated for a calculation view's hierarchies are named `<view_name>/<column_name>/hier/<column_name>` (SAP HANA Performance Guide for Developers, "Avoid Long Build Times for Calculation Views"), so `"_SYS_BIC"."sales.models/CV_ORDERS/REGION/hier/REGION"` becomes `"sales.models::CV_ORDERS/REGION/hier/REGION"`. The same rewrite applies in SQLScript artifacts, the classic `.hdbview` / `.hdbsequence` conversions, `.xsodata` and XSJS strings.
  - Replace `.xsodata` `"pkg/NAME.calculationview"` -> `"pkg::NAME"`.

### `HANA-MIG-012` Obsolete XSC Metadata Artifacts
- **Severity:** `Information`
- **Target Extensions:** `.hdbschema`, `.hdbti`, `.hdbstructure`
- **Trigger:**
  - `.hdbschema`: In HDI, database schemas are managed by the container (`#OO` / RT schema); `.hdbschema` files are obsolete (SAP HANA XS Advanced Migration Guide, "hdbschema").
  - `.hdbti`: Replaced by HDI JSON `.hdbtabledata` (SAP HANA XS Advanced Migration Guide, "Migrated XS Database Objects").
  - `.hdbstructure`: Replaced by HDI DDL `.hdbtabletype` (`HANA-MIG-006` QuickFix converts structure columns -> `TYPE "<name>" AS TABLE (...)`).

### `HANA-MIG-013` Renamed, Replaced or Unsupported Design-Time Suffix

> Source: SAP HANA XS Advanced Migration Guide, "Migrated XS Database Objects"
> Source: SAP HANA XS Advanced Migration Guide, "hdbtable"

- **Severity:** `Information`
- **Platform Scope:** `[XSC]` -> `[HDI]`. Off when `hanasql.analyze.migration` is `false` or the target platform set is `xsc` alone. Suppressible with `hanasql-analyze-disable`.
- **Scope:** the rule covers every suffix the migration guide marks as renamed, replaced or unsupported in HDI, including suffixes registered earlier (`.calculationview`, `.hdbtablefunction`, `.analyticprivilege`, `.attributeview`, `.analyticview`, `.hdbtid`, `.hdbtim`, `.hdbdecisiontable`). This matches `HANA-MIG-001` .. `-006` and `-012`, which also report XS Classic files whenever the set holds another platform. A workspace whose only markers are `.xsapp` / `.xsaccess` resolves to `xsc` alone (`sql-intellisense.md` §11.3) and gets none of these rules. To see them, set `hanasql.targetPlatforms` to `["xsc", "xsa"]` or `["xsc", "hdi"]`.
- **Target Extensions:** every suffix whose `artifact-registry.md` §2 Migrator column lists `HANA-MIG-013` (`SUFFIX_MIGRATIONS` in `src/analyzer/suffix-migration.ts`). Suffixes handled by `HANA-MIG-005`, `-006` and `-012` (`.hdbdd`, `.hdbstructure`, `.hdbschema`, `.hdbti`) are not repeated.
- **AST / Lexical Trigger:** the last suffix of the document's file path (case-insensitive). The content is not inspected, so the rule needs a file path and fires on untitled documents never.
- **Diagnostic Span & Message:** the first line. `'<suffix>' <reason>`, e.g. `'.searchruleset' is the XS Classic suffix of search rule sets. HDI uses '.hdbsearchruleset' with the same syntax.`
- **QuickFix:** `Rename to <suffix>`, a file rename without text edits (`CodeFixSuggestion.rename`), offered only when the registry status is `renamed → <suffix>`:

| Suffix | Status | QuickFix |
| :--- | :--- | :--- |
| `.calculationview` | `renamed → .hdbcalculationview` (same syntax) | `Rename to .hdbcalculationview` |
| `.searchruleset` | `renamed → .hdbsearchruleset` (same syntax) | `Rename to .hdbsearchruleset` |
| `.textminingconfig` | `renamed → .hdbtextminingconfig` (same syntax) | `Rename to .hdbtextminingconfig` |
| `.hdbsynonymgrantor` | `renamed → .hdbgrants` (backwards-compatible alias) | `Rename to .hdbgrants` |
| `.hdbscalarfunction`, `.hdbtablefunction` | `renamed → .hdbfunction` | `Rename to .hdbfunction` |
| `.analyticprivilege` | `replaced → .hdbanalyticprivilege` (classical XML privilege must become an SQL analytic privilege) | — |
| `.attributeview`, `.analyticview` | `replaced → .hdbcalculationview` (`artifacts/xsc-modeled-views.md` §5) | — |
| `.procedure` | `replaced → .hdbprocedure` (XML format) | — |
| `.hdbtid`, `.hdbtim` | `replaced → .hdbtabledata` | — |
| `.dqconfig` | `replaced → .hdbflowgraph` | — |
| `.hdbviewcache` | `replaced → .hdbresultcache` (`artifacts/xsc-legacy-artifacts.md`, _View Caches_) | — |
| `.hdbhadoopmrjob` | `replaced → .hdbvirtualpackagehadoop` (deprecated plug-in) | — |
| `.hdbremotesource` | `unsupported`: in HDI an administrator creates the remote source (`CREATE REMOTE SOURCE`), and `.hdbgrants` `global_object_privileges` with `"type": "REMOTE SOURCE"` grants the container access | — |
| `.hdbtextbundle`, `.hdbruldec`, `.decrule`, `.hdbdecisiontable`, `.aflpmml`, `.hdbflowgraphtemplate`, `.dataflow`, `.halmscenario` | `unsupported` | — |

  - **Legacy Code (`Before`):** `models/Search.searchruleset`

    ```xml
    <?xml version="1.0" encoding="UTF-8"?>
    <SearchRuleSet:ruleSet xmlns:SearchRuleSet="http://www.sap.com/ndb/SearchRuleSet.ecore">
    ```

  - **Migrated Code (`After`):** the same content in `models/Search.hdbsearchruleset`.

### `HANA-MIG-020` Unsupported XS Classic Runtime APIs in XSA (`$.repo`, `$.config`, `hasSystemPrivilege`)
- **Severity:** `Warning`
- **Target Extensions:** `.xsjs`, `.xsjslib`
> Source: SAP HANA XS Advanced Migration Guide, "Migrated XS JavaScript (JS) Objects" § XS classic Javascript files
> Source: SAP HANA XS JavaScript Reference, "Differences between XS JavaScript on Node.js and on SAP HANA XS Classic" § Session API ($.session), § Repository access ($.repo)

- **Trigger:** Calls or property accesses on `$.repo.*`, `$.config.*`, `$.session.hasAppPrivilege` / `$.session.assertAppPrivilege`, and every `$.session` member or method that `xsjs-api.json` tags `xsa.support: "none"` (`authType`, `samlAttribute`, `samlUserInfo`, `getInvocationCount`, `getSecurityToken`, `getTimeout`, `hasSystemPrivilege`, `assertSystemPrivilege`). `$.session.language` and `getUsername` are supported and not reported.
- **Diagnostic Message:** `'<api>' is not supported in XS Advanced (@sap/xsjs).`, with ` Remove it before migrating.` for `$.repo` / `$.config`; for the two privilege checks: `'<api>' checks an XSUAA scope in XS Advanced (@sap/xsjs): use a scope name from xs-security.json.`

### `HANA-MIG-021` Guarded Catch Clause (`catch (e if …)`)
- **Severity:** `Warning`
- **Platform Scope:** `[XSC]` -> `[XSA]` (not reported when the target platform set is `xsc` alone, nor for the `async-xsjs` dialect: `xsjs-language-service.md` §7)
- **Target Extensions:** `.xsjs`, `.xsjslib`
> Source: SAP HANA XS JavaScript Reference, "Differences between XS JavaScript on Node.js and on SAP HANA XS Classic" § JavaScript VM

- **Trigger:** the tokens `catch` `(` `<name>` `if`, outside strings, comments and regexes (`findConditionalCatches`, `src/xsjs/js-view.ts`). XS Classic accepts a guard in a catch clause; Node.js accepts only a single parameter.
- **Diagnostic Span & Message:** from `catch` to the closing `)`. `A guarded catch clause ('catch (e if ...)') is an XS Classic extension that Node.js in XS Advanced rejects.` When the `try` has more than one catch clause, every guarded clause in the chain reports instead: `Guarded catch clauses ('catch (e if ...)') are an XS Classic extension that Node.js in XS Advanced rejects. Merge them into one catch block that tests each condition.`
- **QuickFix `Move the catch condition into the catch block`** (only for a single clause with a block): removes ` if <expr>` and inserts `if (!(<expr>)) throw <name>;` as the first line of the block, indented like the block's first line (or the `catch` line plus two spaces). A guard that does not hold lets the exception propagate, as it did on XS Classic.
  - **Legacy Code (`Before`):**

    ```javascript
    try {
      runImport();
    } catch (problem if problem.code === 301) {
      skipRow(problem);
    }
    ```

  - **Migrated Code (`After`):**

    ```javascript
    try {
      runImport();
    } catch (problem) {
      if (!(problem.code === 301)) throw problem;
      skipRow(problem);
    }
    ```

### `HANA-MIG-022` `instanceof` on Built-In Types
- **Severity:** `Information`
- **Platform Scope:** `[XSC]` -> `[XSA]` (not reported for target `xsc`)
- **Target Extensions:** `.xsjs`, `.xsjslib`
> Source: SAP HANA XS JavaScript Reference, "Differences between XS JavaScript on Node.js and on SAP HANA XS Classic" § JavaScript VM

- **Trigger:** `instanceof Array`, `instanceof String`, `instanceof RegExp` or `instanceof Number`, not followed by `.`. `@sap/xsjs` runs every XSJS file in its own context, which has its own built-in constructors, so the test can be false for a value made elsewhere.
- **Diagnostic Span & Message:** `instanceof <Type>`. `'instanceof <Type>' can be false in XS Advanced (@sap/xsjs): every XSJS file runs in its own context with its own built-in types.`
- **QuickFix** (the replacements the XS JavaScript Reference topic _Differences between XS JavaScript on Node.js and on SAP HANA XS Classic_ names), when the left operand is a name or member chain (`a`, `a.b.c`) that is not part of a `typeof` / `void` / `delete` / `await` / `new` expression:
  - `Array` → `Use 'Array.isArray(<operand>)'`
  - `String` → `Use 'typeof <operand> === 'string''`
  - `RegExp`, `Number`: no QuickFix (the SAP guides name no replacement).
  - **Legacy Code (`Before`):** `var rows = input instanceof Array ? input : [input];`
  - **Migrated Code (`After`):** `var rows = Array.isArray(input) ? input : [input];`

---

## 4. Migration to SAP HANA Cloud (`HANA-MIG-030`)

**Platform scope:** a rule of this section reports only when the target platform set (`sql-intellisense.md` §11) holds `cloud`, and never when `hanasql.analyze.migration` is `false`. It names a feature that SAP HANA Platform 2.0 offers and SAP HANA Cloud does not, so code for XS Classic, XS Advanced or HDI on SAP HANA Platform alone is fine as written.

### `HANA-MIG-030` R Procedure in SAP HANA Cloud

> Source: SAP HANA Cloud Migration Guide, "R INTEGRATION"
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "Migration-Related SQL and SQLScript Compatibility" § SQLScript
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE PROCEDURE Statement (Procedural)" § Syntax
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "CREATE PROCEDURE Statement (Procedural)" § Syntax

- **Severity:** `Error` when the target platform set is `cloud` alone (predicate _cloud only_, `sql-intellisense.md` §11.4); `Warning` when it holds `cloud` and another platform (_targets cloud_), since the procedure still deploys to the other one; no diagnostic otherwise. Suppressible like every `HANA-MIG-*` rule (`rule-suppression.md`).
- **Platform Scope:** `[XSC]` `[XSA]` `[HDI]` -> `[CLOUD]`. SAP HANA Platform 2.0 runs R procedures on an external Rserve server; SAP HANA Cloud has no R integration, and its `CREATE PROCEDURE` accepts only `SQLSCRIPT` and `GRAPH` after `LANGUAGE`. A Cloud application has to replace the procedure with another design; nothing can be rewritten mechanically.
- **Target Extensions:** the SQL and SQLScript files of `analyzeSqlScript` (`.sql`, `.hdbprocedure`, `.hdbfunction`, `.hdbtablefunction`, `.hdbscalarfunction`, `.hdblibrary`, `.hdbtrigger`, DDL-style `.hdbview`).
- **AST / Lexical Trigger:** `LANGUAGE` followed by `R` or `RLANG` (any case) in a procedure header: the statement starts with `CREATE [OR REPLACE] PROCEDURE`, `ALTER PROCEDURE` or, in a headerless HDI artifact, `PROCEDURE`, and `LANGUAGE` stands outside the parameter list, before the header's `AS` or `BEGIN`. The SAP HANA Platform SQL Reference spells the language `R`; the R examples of the SAP guides write `RLANG`; both are reported. The scan reads the R body as one opaque piece (the formatter's closing `END`, `sql-formatting.md` §9.1), so an apostrophe in an R comment never hides a later procedure. Not reported: `LANGUAGE` with another value, `LANGUAGE` in other statements (full-text indexes, `CONTAINS`), comments and strings.
- **Diagnostic Span & Message:** from `LANGUAGE` to the end of the language name. `SAP HANA Cloud has no R integration, so a LANGUAGE <lang> procedure cannot be deployed there. Implement this logic another way.` (`<lang>` as written in the source.)
- **QuickFix:** none.
  - **Legacy Code (`Before`):**

    ```sql
    CREATE PROCEDURE sales.forecast_demand (IN history sales.t_history, OUT forecast sales.t_forecast)
    LANGUAGE RLANG AS
    BEGIN
      fit <- lm(qty ~ week, data = history)
      forecast <- data.frame(week = history$week, qty = predict(fit, history))
    END;
    ```

  - **Migrated Code (`After`):** no code: the logic moves out of R, for example into SQLScript or a function library that SAP HANA Cloud offers.

---

## 5. Comment Preservation & Regression Harness

AGENTS.md says tooling must never strip comments. Every structural migration QuickFix either keeps each source comment or reports it as dropped.

| QuickFix | Comment handling |
| :--- | :--- |
| `HANA-MIG-001`, `002`, `003`, `006` (classic KV -> SQL DDL) | All comments outside string values move to a SQL header block before the DDL, in source order. `//` becomes `--`; `--` and `/* */` are kept. Comments inside a value (such as `query = "..."`) stay inside it. |
| Reverse `001`, `002`, `003` (SQL DDL -> classic KV) | Comments come back as a KV header block, with `--` turned into `//`. Comments inside verbatim-copied SQL (the `.hdbview` query, the `RESET BY` subquery) stay inside it and are not duplicated. `-- TODO(.hdbindex): ...` lines written by `HANA-MIG-001` are parsed back into `table.indexes`, not kept as comments. |
| `HANA-MIG-004` (`.hdbrole` -> JSON) | JSON cannot hold comments, so each comment is listed in the diagnostic message as `<comment> — comment dropped: JSON .hdbrole cannot hold comments` (see §2.4). |
| `HANA-MIG-005` (`.hdbdd` -> `.hdbcds`) | Edits in place. Comments are never touched, including a comment that shares a line with a removed annotation. |

**Regression harness** (`test/migration-transformer.test.ts`) applies every structural QuickFix to every file in `samples/xs-classic/` and `samples/format-demos/` and asserts:

1. The output is non-empty.
2. The output has no `syntax` diagnostics of severity `error` in its target language (`.hdbstructure` -> `hdbtabletype`, `.hdbdd` -> `hdbcds`).
3. Running the analyzer on the output finds nothing left to migrate (idempotency).
4. Each source comment appears in the output or in the diagnostic message.
5. For bidirectional rules, forward -> reverse -> forward reproduces the first forward output exactly.

A new classic sample is covered automatically. Add it to `EXPECTED_MIGRATABLE_SAMPLES` so the harness fails if the QuickFix stops being offered.
