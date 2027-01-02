# SAP HANA SQL, SQLScript & Artifact Suggestions Specification (`sql-intellisense.md`)

> **Status:** Authoritative Specification (Phase 3)
> **Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
>
> **Sources:**
> - `docs/specs/catalogs/sql-keywords.json` (`sql-keywords`)
> - `docs/specs/catalogs/builtin-functions.json` (`builtin-functions`)
> - `docs/specs/catalogs/configuration-parameters.json` (`ALTER SYSTEM ALTER CONFIGURATION` literals, `diagnostics/configuration-rules.md`)
> - `docs/specs/catalogs/system-views.json`, `afl-procedures.json` (schema objects of `_SYS_STATISTICS`, `_SYS_AFL`, `SAP_PA_APL`, §7)
> - `docs/specs/catalogs/xsjs-api.json` (`xsjs`, `dbutils`, `test_tools`)
> - `docs/specs/grammars/sql-sqlscript.md` (`SQLScript EBNF`, `SYS.SQLSCRIPT_*`, `::` variables)
> - `docs/specs/artifacts/classic-kv-formatting.md` (`.hdbtable`, `.hdbview`, `.hdbsequence`, `.hdbti`, `.xshttpdest`)
> - `docs/specs/artifacts/hdiconfig.md` (`.hdiconfig` properties and plug-in suffixes)
> - `docs/specs/diagnostics/security-rules.md` (`.xsaccess`, `.hdbrole`, `.hdbgrants` keys & secure defaults)

---

## 1. Target Language Coverage

### 1.1 SQL & SQLScript IntelliSense (`hanasql.sql.enableIntelliSense`)

Triggered for:
- Core SQL / SQLScript: `hanasql`, `sql`, `hdbprocedure`, `hdbfunction`, `hdbtablefunction`, `hdbscalarfunction`, `hdbtrigger`, `hdblibrary`
- Headerless HDI DDL: `hdbindex`, `hdbfulltextindex`, `hdbconstraint`, `hdbvirtualtable`, `hdbtabletype`, `hdbprojectionview`, `hdbstructuredprivilege`, `hdbstructuredfilter`, `hdbresultcache`, `hdbstatistics`, `hdbsystemversioning`, `hdbschedulerjob`, `hdbremotetablereplica`, `hdbcollection`, `hdbcollectionindex`, `hdbcollectionadjindex`, `hdbfabricvirtualtable`, `hdbdropcreatetable`, `hdbapplicationtime`, `hdbgraphworkspace`, `hdbvirtualprocedure`, `hdbvirtualfunction`
- Dual-mode extensions when NOT Classic Key-Value (`!isKeyValueArtifact(languageId, text)`): `hdbtable`, `hdbstructure`, `hdbview`, `hdbsequence`
- SQL bodies that are not formatted as SQL: `proceduretemplate` `[XSC]` and `hdbmigrationtable` `[XSA]` `[HDI]` `[CLOUD]`. They are not in `SQL_LANGUAGES` (the formatter and SQL analyzer list). `SQL_INTELLISENSE_LANGUAGES` in `src/sql/intellisense-core.ts` is the list for this section.
  - `.hdbmigrationtable`: the `== version = N` / `== migration = N` markers (`artifact-registry.md`) are not SQL words, so they get no hover or completion.
  - `.proceduretemplate` (`artifact-registry.md` §4.2): a template parameter is an identifier between `<` and `>`. Hovering the identifier of `<Name>` shows nothing, even when it is also a keyword (`<Table>`, `<Schema>`). Completion offers nothing while the word before the cursor follows a `<` directly, e.g. `FROM <Ta`. A `<` followed by a space still gets completion, so `WHERE a < b` keeps it, but `a<b` without a space does not. Signature help works inside placeholder arguments, e.g. `UPPER(<Value>)`.

### 1.2 Design-Time Config & Classic KV IntelliSense (`hanasql.sql.enableIntelliSense`)

Triggered for:
- JSON artifacts with known keys (§2.4): every language of the table there; `hdbrole` when it is JSON
- Classic Key-Value Artifacts: `hdbtable`, `hdbstructure`, `hdbview`, `hdbsequence`, `hdbschema`, `hdbti`, `xshttpdest` (when `isKeyValueArtifact(languageId, text)`)
- Hover (§2.15) and completion (§2.16) of the keywords of `hdbcds`, `hdbdd`, `xsodata` and a Classic `hdbrole`

### 1.3 Extended XSJS / XSDS / XSUnit IntelliSense (`hanasql.xsjs.enableIntelliSense`)

Only in the `fallback` mode of `xsjs-language-service.md` §6.1. While VS Code's TypeScript service serves XSJS files, the same knowledge comes from `resources/xsjs.d.ts` and these providers return nothing (§6.2).

Triggered for `xsjs`, `xsjslib`, covering:
- Global `$` namespaces (`$.db`, `$.hdb`, `$.net`, `$.session`, `$.security`, `$.text`, `$.trace`, `$.util`, `$.web`, `$.jobs`, `$.Application`, `$.Session`)
- `$.import(package, library)` module type resolution for:
  - `sap.hana.xs.libs.dbutils` -> `xsds` (`$importEntity`, `$defineEntity`, `$getEntity`, `Entity`, `Expr`, `Query`, `Rename`, `Transaction`), `procedures` (`allProcedures`, `procedure`, `procedureOfSchema`, `setTempSchema`, `configuration`, `notrace`, `simpletrace`)
  - `sap.hana.testtools.mockstar` -> `mockstar` / `apiFacade` (`TruncOptions`, `createTestModel`), `mockstarEnvironment` (`define`, `defineAndCreate`, `MockstarEnvironment`)
  - `sap.hana.testtools.unit.util` -> `sqlExecutor` (`SqlExecutor`), `tableDataSet` (`TableDataSet`, `createFromArray`, `createFromCSVList`, `createFromJSON`, `createFromResultSet`, `isTableDataSet`), `tableUtils` (`TableUtils`), `dateUtils` (`DateUtils`)
- XSUnit global BDD functions & namespace: `jasmine.*` (`CallTracker`, `Expectation`, `Spec`, `Spy`, `SpyStrategy`, `Suite`, `createSpy`, `createSpyObj`, `callHTTPService`, `dbConnection`, `hdbConnection`, `tags`, `addProfile`, `any`, `isSpy`, `log`, `objectContaining`), plus `describe`, `xdescribe`, `describeDb`, `xdescribeDb`, `it`, `xit`, `expect`, `spyOn`, `beforeEach`, `afterEach`, `beforeOnce`, `afterOnce`

---

## 2. Offline Suggestion, Hover & Signature Rules

### 2.1 Comment & String Suppression

- Line comments (`--`, `//`), block comments (`/* ... */`), and string literals MUST suppress SQL/XSJS identifier completions and hover popups.
- **Exception (`ALTER SYSTEM ALTER CONFIGURATION`):** completion and hover work inside the file, layer, section, key and value literals of the statement, from `docs/specs/catalogs/configuration-parameters.json` (`docs/specs/diagnostics/configuration-rules.md` §3).
- **Exception (XSJS `$.import`):** String literal completion is enabled inside the 1st and 2nd string arguments of `$.import("...", "...")` to suggest known SAP XS package and library names (`sap.hana.xs.libs.dbutils`, `sap.hana.testtools.mockstar`, `sap.hana.testtools.unit.util`, etc.).
- **Exception (XSDS entities):** completion, hover and definition work inside the strings of `$importEntity`, `$defineEntity`, `$getEntity`, `$entity`, `$viaEntity` and `$viaTable` that name a database object (`xsjs-language-service.md` §9.3), and on the fields of the entities after a `.` and in the keys of their object arguments (§9.4). Hover and definition also work on the objects and columns of the XSJS strings that read as SQL (`xsjs-language-service.md` §9.5).

### 2.2 SQLScript Context Triggers

| Trigger Context | Suggested Items | Example |
| :--- | :--- | :--- |
| `::` prefix | Built-in SQLScript system variables | `::ROWCOUNT`, `::SQL_ERROR_CODE`, `::SQL_ERROR_MESSAGE`, `::CURRENT_LINE_NUMBER`, `::CURRENT_OBJECT_NAME`, `::CURRENT_OBJECT_SCHEMA` |
| `USING [SYS.]` or `SYS.` | Built-in `SYS.SQLSCRIPT_*` libraries | `SQLSCRIPT_SYNC`, `SQLSCRIPT_STRING`, `SQLSCRIPT_PRINT`, `SQLSCRIPT_LOGGING`, `SQLSCRIPT_TEST` |
| `<libAlias>:` or `<LIB_NAME>:` | Members and constants of resolved library (from `USING [SYS.]<LIB> AS <alias>;` or direct `SQLSCRIPT_*`) | `STR_LIB:SPLIT`, `LOG_LIB:LEVEL_ERROR` |
| `:` variable prefix (not `::` and not preceded by identifier), also `:"` | The SQLScript symbols that are visible at the cursor and can be read with `:` (§8.9) | `:iv_id`, `:lt_items`, `:"Total"`, `:new_row` |
| `_SYS_STATISTICS.`, `_SYS_AFL.`, `SAP_PA_APL.`, `<schema>."` | Views, tables and AFL procedures of the schema (§7) | `_SYS_STATISTICS.HOST_SQL_PLAN_CACHE`, `_SYS_AFL.PAL_KMEANS` |
| General identifier context | Cased SQL keywords (`KEYWORDS`), data types (`TYPES`), system constants, and built-in functions (`SYS`, `GRAPHSCRIPT`) | `SELECT`, `NVARCHAR`, `CURRENT_TIMESTAMP`, `L2DISTANCE(...)`, `COALESCE(...)` |
| General identifier context, at the start of an operand of a query or DML statement | The columns of the statement's tables, from the workspace schema index, before the keywords (`workspace-index.md` §6.2, §6.3) | `SELECT` … `FROM CUSTOMERS`: `ID`, `NAME` |
| General identifier context, where the block is valid (§9.2) | Block snippets after the keywords (§9) | `IF … ELSEIF … ELSE`, `FOR … AS cursor`, `MERGE INTO … USING`, `CASE WHEN … END` |

### 2.3 Case Adaptation & Platform Hints

- Keyword, function, and data-type completion insert text respects `hanasql.format.keywordCase`, `hanasql.format.functionCase`, and `hanasql.format.dataTypeCase` (defaulting `'preserve'` to uppercase canonical form).
- Built-in function completions insert call snippet `<FUNC>($1)` / `<FUNC>()` when not immediately followed by `(`.
- Legacy `CE_*` operators carry platform notes (`[XSC]/[XSA]/[HDI]`). They are tagged `Deprecated`, with a deprecation note on the card, when `cloud` is in the target platform set (§11.4).
- **Target platforms:** `hanasql.targetPlatforms` and the single-value `hanasql.analyze.targetPlatform` resolve to one set of platforms (§11). Completion offers only entries documented for that set (§11.5).

### 2.4 Design-Time JSON & Classic KV Suggestions

Key completion and hover offer exactly the keys, types, defaults and enum values of the artifact specs. The code must not add keys the specs do not list. `src/sql/json-artifact-keys.ts` holds one tree of keys per JSON language, `src/sql/artifact-intellisense.ts` the tables of the Classic KV files.

| Language | Contexts (cursor inside ...) | Key schema |
| :--- | :--- | :--- |
| `xsaccess` | root, `authentication`, `cors`, `headers` and its `customHeaders`, `mime_mapping`, `rewrite_rules` | `docs/specs/artifacts/xsc-application-artifacts.md` §3 |
| `xshttpdest` (Classic KV) | file level; enum values of `authType`, `sslAuth`, `proxyType` | `xsc-application-artifacts.md` §8 |
| `hdiconfig` | root, `file_suffixes.<suffix>`; `plugin_name` values | `docs/specs/artifacts/hdiconfig.md`, plug-in list `artifact-registry.md` §2 / §3 |
| `hdbgrants`, `hdbrevokes` | grantee (`object_owner`, `application_user`), privilege-set items | `docs/specs/artifacts/hdi-grants-roles.md` §2 |
| `hdbrole` (HDI JSON) | root, `role`, privilege and role entries | `hdi-grants-roles.md` §3 |
| `hdbroleconfig` | the object of a reference | `hdi-grants-roles.md` §4 |
| `xsprivileges`, `xssqlcc`, `xsjob` | root, entries of `privileges` and `schedules` | `xsc-application-artifacts.md` §4 – §6 |
| `xsoauthappconfig`, `xsoauthclientconfig`, `xsoauthclientflavor` | root, entries of `parameters`; values of the fixed lists | `xsc-application-artifacts.md` §9, §10 |
| `hdbviewcache` | root | `xsc-legacy-artifacts.md`, _View Caches_ |
| `hdbsynonym`, `hdbsynonymconfig`, `hdbpublicsynonym`, `hdbsysbicsynonym`, `hdblogicalschema`, `hdblogicalschemaconfig`, `hdbvirtualtableconfig`, `hdbvirtualfunctionconfig`, `hdbvirtualprocedureconfig`, `hdbprojectionviewconfig` | the object of a name, its `target`; the template keys of `cfg/` | `hdi-target-configs.md` §2 – §6; `schema` next to `target` `[XSC]`: `xsc-application-artifacts.md` §11 |
| `hdbtabledata` | root, `imports` and their objects, a mapping of `column_mappings` | `hdi-target-configs.md` §7 (columns against the workspace: §7.7 of that spec) |
| `hdinamespace`, `hdbeshconfig`, `hdbafllangprocedure` | root, `EntityType` and its `Properties`, entries of `parameters` | `hdi-target-configs.md` §8, §9, §11 |
| `hdbtable`, `hdbview`, `hdbsequence`, `hdbschema`, `hdbti` (Classic KV) | file level, column and index objects | `docs/specs/artifacts/classic-kv-formatting.md`, `docs/specs/grammars/hdb-classic-kv.md` |

**A key that is a name.** Many files have names as keys: the synonym in a `.hdbsynonym`, the grantor service in a `.hdbgrants`, the column in `column_mappings`. Such a key gets no card and no completion here, and the tree goes on below it. The card of an object (§7.4) stays.

**No comma.** A string after a complete value starts a new key, also without a comma: `.xssqlcc` files have this form (`xsc-application-artifacts.md` §5).

**Without keys:** `.xsapp` (its content is ignored), `.xssecurestore` (only `{}`), `.xsappsite` and `.halmscenario` (no reference describes their keys) and `.hdbfabricvirtualtableconfig` (its schema is inferred, `hdbfabricvirtualtable.md` §2).

**Hover** on a key shows the key with its type, and its description. On a value of a fixed list, it shows the value and what it means.

- **The place decides**, as in completion: `name` is the name of an object in `object_privileges` of a `.hdbrole` and that of the role in `role`; `unique` in `table.indexes` is another key than `unique` in `table.columns`. A key that its place does not have, and a value that its key does not take (`"name": "roles"`), has no card.
- **Other spellings** that the specs list (`table.SchemaName`, `table.tableLoggingType`, `DSC`, `CPBTREE`) have the card of the usual one. Completion offers only the usual one.
- **`sqlType`** of a Classic table: every data type of SAP HANA XS Classic has the description and the facts of its SQL card (§2.10), with the limits of that platform. The documentation of the completion items is the same.
- `table.primaryKey = { ... };` takes `pkcolumns` and `indexType`.

| Code | Card |
| :--- | :--- |
| `table.indexes = [{ name = "I"; order = DSC; }];` on `name`, on `DSC` | `name: string`, *Name of the index.*; `DSC`, *Descending.* |
| `{ "headers": { "enabled": true } }` in a `.xsaccess`, on `enabled` | the switch of the custom headers, not that of `cors` |
| `table.columns = [{ sqlType = NVARCHAR; }];` on `NVARCHAR` | what the type holds, and its length limits |
| `{ "role": { "name": "roles" } }` on `roles` | none |
| `{ "schema": { "target": { "schema": "SYS", "object": "DUMMY" } } }` in a `.hdbsynonym` | the second `schema` has the card of the target; the first one is a synonym and has none |
| `{ "flow": "authCode" }` in a `.xsoauthclientconfig`, on `authCode` | what the flow is, and the key that it needs |

### 2.5 XSJS Inheritance, Overloads & Hover Cards `[XSC]` `[XSA]`

Applies to `xsjs` / `xsjslib` completions, hover, and signature help driven by `docs/specs/catalogs/xsjs-api.json`. Its texts are our own wording (`SPEC_RULES.md` §1 rule 9).

- **Inherited member resolution:** Members and methods are collected from the resolved type and its `extends` ancestors in breadth-first order (most-derived first).
  - Properties are deduplicated by name; the most-derived declaration wins.
  - Methods are deduplicated by **overload signature** — `name`, `static` flag, and the ordered list of parameter `type` + `optional` flags (parameter names are ignored). The most-derived declaration wins; ancestor overloads with a distinct signature are still inherited.
  - Example: `$.net.http.Request` → `$.web.WebRequest` → `$.web.WebEntityRequest` all declare `setBody(body: any | ArrayBuffer, index?: number)`; exactly one `setBody` overload is exposed, so completions show no `(+N overloads)` suffix and signature help lists one signature.
- **Static vs. instance filtering:** For `class` entries, hover applies the same rule as completions — a class reference (`$.net.http.Request.x`) only matches `static` members/methods, an instance (`new $.net.http.Request(...).x`, `$.request.x`) only matches non-static ones. Namespaces are not filtered.
- **XS Advanced notes:** an entry, member or method with `xsa` in `xsjs-api.json` gets one line after the deprecation note: `**[XSA]** Not supported in XS Advanced (@sap/xsjs).` or `**[XSA]** Differs in XS Advanced (@sap/xsjs): <note>`. The generated `resources/xsjs.d.ts` carries the same sentence in its JSDoc. Overloads that share the note show it once. Source: §2.6.
- **Consolidated overload card:** Hover over an overloaded method (and method completion documentation) renders **one** card, never one card per overload:
  1. One `ts` code block stacking every overload signature. When the hovered identifier is directly followed by a call `(...)`, the overload whose arity accepts the call-site argument count is listed first.
  2. `**@deprecated**` notes: when every overload shares the same deprecation message it is shown once; otherwise each note is prefixed with the deprecated overload's signature (e.g. `$.db.getConnection(sqlcc, isolationLevel)`).
  3. Description: shown once when all overloads share identical prose (`$.import`, `$.db.getConnection`); otherwise listed per overload as `` `name(p1, p2)` — description `` (`$.net.http.Client.request`). A description that only repeats the name (`cookies`: "Cookies.") is left empty in the catalog. A constant shows its value (`` Value: `200` ``).
  4. `**Parameters**`: the union of all overload parameters, deduplicated by name + type + description, rendered as `` - `name` (`type`): description ``.

### 2.6 XS JavaScript Reference cross-check `[XSC]` `[XSA]`

> Source: SAP HANA XS JavaScript Reference, "Differences between XS JavaScript on Node.js and on SAP HANA XS Classic" (2.0 SPS 08)
> Source: SAP HANA XS Advanced Migration Guide, "Migrated XS JavaScript (JS) Objects" § XS classic Javascript files

- **Coverage.** Every `$.<...>` chain of the guide's 78 topics resolves in `xsjs-api.json`, following member types (`$.request` → `$.web.WebRequest`). That includes the HTTP method and status constants of `$.net.http`, which the catalog keeps as constant properties of the `http` member of `$.net`. The only exceptions are not XS API members: `$.repo` (not cataloged; `HANA-MIG-020`), library paths of `$.import` examples (`$.sap.myapp.lib`, `$.path.to.your.library`), and the client-side jQuery `$.ajax` in the CSRF topic. No deprecation is added or changed.
- **`xsa` field.** The XS JavaScript Reference topic _Differences between XS JavaScript on Node.js and on SAP HANA XS Classic_ lists what `@sap/xsjs` lacks or does differently. Entries, members and methods carry `xsa: { support: "none" | "partial", note? }` (53 tags): `none` for an API the topic calls unsupported, `partial` for one that works with a stated difference. Notes are our own wording. Tagged: the `$.session` members other than `language`, `getUsername`, `hasAppPrivilege` and `assertAppPrivilege` (`none`; the two privilege checks and `language` are `partial`); `$.db.ParameterMetaData.hasDefault` / `isNullable` / `isSigned` and `$.db.ResultSetMetaData.getCatalogName` / `getColumnDisplaySize` (`none`), and their type code and name getters (`partial`); `$.db.ResultSet.close`; `$.hdb.ColumnMetadata.catalogName` / `displaySize` (`none`) and `isNullable` (`partial`); `$.jobs.Job` and `getConfiguration`; `$.jobs.JobLog.jobLogs`; `$.net.Destination`, `$.net.Mail`, `$.net.SMTPConnection`; `$.util.Zip`, `$.util.compression.gunzip`, `$.util.SAXParser` (`stop`, `resume`, the three position properties and ten handlers `none`); `$.text.analysis`; `$.web.WebResponse.setBody`; `$.web.WebRequest.headers`.
- **Migrator.** `HANA-MIG-020` takes its `$.session` list from the `none` tags (`migration-xsc-to-hdi.md` §3). The XS Advanced Migration Guide (_Migrated XS JavaScript (JS) Objects_) and that topic agree on `hasAppPrivilege` / `assertAppPrivilege`: they still run, but check XSUAA scopes, so the rule keeps reporting them, now with a scope message instead of calling them unsupported.
- **Not cataloged.** The same topic names `$.session.user` and `securityContext` as `@sap/xsjs` properties. The XS Classic JSDoc reference does not define them, and `xsjs-api.json` covers XS Classic (its `platform` is `XSC`), so they stay out. The `@sap/async-xsjs` library changes the call style (`await`), not the API names. Which calls it makes asynchronous is the `async` field (`xsjs-language-service.md` §7.2.1). It feeds only `resources/async-xsjs.d.ts`; our own completion and hover do not show it.

### 2.7 XSJS Local Bindings on Hover `[XSC]` `[XSA]`

`inferXsjsLocalBindings` reads every binding of a `.xsjs` / `.xsjslib` file in text order: `var | let | const <name> = <value>`, `var | let <name>;`, and a reassignment `<name> = <value>` (not `==`, `===`, `=>` or a compound operator). A declaration may have several names, separated by commas outside brackets, on one line or on several with the comma at the end or the start of a line: `var a = 1, b, c = f(x, y);`. Each is a binding with the keyword of the statement, and a value sees the names before it. After a value that goes on over several lines, a name counts as assigned only. Bindings are file-wide: function scopes are not modeled, a later declaration of the same name starts a new binding, and a reassignment of a `const` is ignored. The shown type is the cataloged type of the latest value that has one; otherwise the type of the latest value, except that `any` keeps an earlier known type.

**Type of the value**, by the first rule that matches:

| Value | Type | Value shown |
| :--- | :--- | :--- |
| A chain that resolves in `xsjs-api.json` (`$.hdb.getConnection()`, `new $.net.http.Request(...)`, a local of a cataloged type) | the cataloged type (§2.5) | no |
| A chain of the catalog whose last call or property has another type, when the chain is the whole value and all overloads agree (`$.request.parameters.get('id')`, `$.session.getUsername()`) | that type (`string`); not `any` and `void` | no |
| Number literal (`42`, `-0.19`, `1e3`, `0x1F`) | `number` | yes |
| String literal (`'...'`, `"..."`, a template without `${`) | `string` | yes |
| A template with `${` | `string` | no |
| A sum with a string literal, also over several lines (`'SELECT ' + name`), without any other operator outside brackets: `'a' + b - 1` is a number | `string` | no |
| `true`, `false` | `boolean` | yes |
| `null`, `undefined` | `null`, `undefined` | yes |
| Array literal | `number[]` / `string[]` when every element is a literal of that type, else `any[]` | when one line of 60 characters or less |
| Object literal | `object` | when one line of 60 characters or less |
| `function ...`, `(...) => ...`, `<name> => ...` | `function` | no |
| Regular expression literal | `RegExp` | no |
| `new <Name>(...)` of an uncataloged constructor | `<Name>` | no |
| anything else | `any` | no |

**Hover card** on a binding name that is not after `.`, including the name of its own declaration:

1. A `ts` code block `<keyword> <name>: <type>`, where `<keyword>` is the declaring `var`, `let` or `const` (`var` for a name only ever assigned). A `const` adds ` = <value>` when its value is shown. On the declaring name itself, `var` and `let` add it too.
2. Elsewhere, for `var` and `let`, the line *Last assignment above, line &lt;n&gt;:* followed by the assignment as written (`<name> = <value>`, whitespace collapsed, cut to 80 characters with `…`), when the latest binding of the name before the hovered name is not its declaration and its value is on one line. "Above" means text order, not control flow. Values in the code block are cut the same way.
3. The catalog description of a cataloged type, as before.

A binding hovered on its own declaration counts that declaration; a name on the right side of an assignment (`x = x + 1`) sees only the bindings whose statement ends before it. Completion and signature help use the cataloged types of the same bindings.

### 2.8 Routine Language on Hover `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

A word with the `routine-language` role of `sql-keywords.json` that directly follows `LANGUAGE` (any case, whitespace and comments between) is the language of a routine header. Hovering it shows a language card, before the library, function and keyword lookups. `RLANG` and `AFLLANG` have no keyword of their own, so this is their only card; `SQLSCRIPT` and `GRAPH` get it instead of their constant and keyword cards. `SQL` has no documented routine language meaning and keeps its keyword card.

````text
```hanasql
LANGUAGE <WORD>
```

SAP HANA routine language (<platform badges>).

<description>

<platform note of §11.5, when the target platforms miss the language>
````

| Word | Platforms | Description |
| :--- | :--- | :--- |
| `SQLSCRIPT` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | SQLScript body; the default when `LANGUAGE` is left out. |
| `R`, `RLANG` | `[XSC]` `[XSA]` `[HDI]` | R body, run by the R integration in an external R environment. The SQL Reference writes `R`; the R integration examples write `RLANG`. SAP HANA Cloud has no R integration (`HANA-MIG-030`). |
| `GRAPH` | `[XSA]` `[HDI]` `[CLOUD]` | GraphScript body (§6.5). |
| `AFLLANG` | `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` | Procedure that wraps a function of an Application Function Library (PAL, APL), such as one made by `SYS.AFLLANG_WRAPPER_PROCEDURE_CREATE`. |

`LANGUAGE` with any other value (a full-text index `LANGUAGE COLUMN`, a string such as `LANGUAGE 'en'`) gets no language card.

Sources: SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE PROCEDURE Statement (Procedural)" § Syntax Elements (`<lang>`); SAP HANA R Integration Guide; SAP HANA Cloud Migration Guide, "R INTEGRATION"; SAP HANA Automated Predictive Library Developer Guide, "Overall Workflow".

### 2.9 Hints `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "HINT Details"; SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "HINT Details"; the other topics a hint's `source` names

The words with the role `hint` of `sql-keywords.json` (SPEC_RULES.md §C.1) are the hints. A **hint list** is the parenthesized list that directly follows the word `HINT`: `WITH HINT ( ... )`, `ALTER SYSTEM ADD | ALTER STATEMENT HINT ( ... ) FOR ...`, `ALTER SYSTEM PIN SQL PLAN CACHE ENTRY <n> WITH HINT ( ... )`. A position is in a hint list when the innermost open parenthesis before it is the one after `HINT`; inside a hint argument (`ROUTE_BY( | )`) it is not.

- **Hover:** a hint name in a hint list shows the hint card. A word whose only scoped role is `hint` has no hover anywhere else: `FROM RESULT_CACHE` is the system view, `SELECT hash_join` a column. A word with another scoped role as well (`INLINE`, `NO_INLINE` are also pragmas) keeps its card everywhere, labeled `pragma and hint`.
- **Completion:** in a hint list, completion offers the hint names and nothing else, deprecated hints last. Elsewhere it never offers a word whose only scoped role is `hint`.

````text
```hanasql-syntax
<syntax lines of the hint, or its name>
```

<description>

SAP HANA hint (<platform badges>) · <hintCategory>. [Deprecated.]

<platform note of §11.5, when the target platforms miss the hint>
````

The description is our own text (SPEC_RULES.md §1 rule 9); the syntax lines and the category are the guide's facts.

### 2.10 Types, Keywords and System Variables on Hover `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

Every word with a scoped role in `sql-keywords.json` has a card that says what it does. The same card is the documentation of its completion item.

````text
```hanasql-syntax
<syntax lines of the word, or its name>
```

<block of the word, §2.12>

<description>

<facts of a data type>

<link to all uses of the word, or their list, §2.11>

SAP HANA <kind> (<platform badges>).

<platform note of §11.5, when the target platforms miss the word>
````

- **`description`** is required for every word with a scoped role. The only exception is a word that is always the documented function of the same name (`CURRENT_DATE`, `SESSION_USER`): it shows the function card (§6.2).
- **`syntax`** gives the usual form, not the whole production; a word with several uses has **`forms`** instead (§2.11). A word has this card only where it is a keyword, never where it is a name (§2.13). `<name>` is a placeholder, `[ ]` optional, `{ | }` a choice. A form too long for one line has line breaks, with the clauses indented by two spaces.
- The description of a word with several meanings names the most common one first. A word that the guides only list, such as the reserved word `LATERAL`, says that they document no syntax for it.

**Facts of a data type** (`src/sql/type-facts.ts`) come from `type-conversions.json` (`type-rules.md` §7.1), never from the description, so the card and the type checks give the same limits:

| Fact | Shown for |
| :--- | :--- |
| Range | numeric types with bounds, datetime types. A Cloud range that differs is added, or replaces the other when the target is Cloud alone. |
| Length | character and binary types: bounds, the default in a definition and in DML, and the largest length of a SQLScript variable |
| Precision, scale | `DECIMAL`, with the limits of the form without arguments; `SMALLDECIMAL` |
| Dimension | vector types |
| Elements, element types | `ARRAY` |
| Synonyms | a type with other names (`INTEGER`: `INT`) |
| Same as | a synonym, followed by the limits of the type it stands for. `FLOAT` lists its types by argument. `VARCHAR` and `CLOB` are synonyms on SAP HANA Cloud only. |

A type without a limit in the catalog (`REAL`, `TIME`, `BLOB`) shows none.

**Type or function:** `CHAR` and `NCHAR` name a data type and a function. Before `(`, the word is the type after `AS` (`CAST(a AS CHAR(10))`) and after a name (`c CHAR(10)`, `"C" CHAR(10)`). After a control flow word, a query word or a word operator, and after `DEFAULT`, `ESCAPE` or punctuation, it is the function (`SELECT CHAR(65)`).

### 2.11 The Form That Fits the Place `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SQL Statements" and "Compliance With Mandatory ANSI SQL Features" (`COLUMN` in `ALTER TABLE ... ADD`); SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "SQL Statements"
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Attributes of a Cursor", "Modifying the Content of Table Variables", "Search in Table Variables"
> Source: SAP HANA Cloud, SAP HANA Database Property Graph Engine Reference, "Language Fundamentals", "Graph Traversal Statements", "Table Operations"; SAP HANA Graph Reference, "Language Fundamentals", "Basic Graph Operations" (`ALTER ... ADD TEMPORARY`)

A card shows a syntax line only where it applies. So the catalog says for every syntax line where it fits, with patterns of its places (`SPEC_RULES.md` §C.1):

- A word with several uses has a list of `forms`. Each form has its syntax, its own description and its patterns.
- A word with one use has `syntax` and, in `when`, the patterns of that use: `RECLAIM` alone does not stand for `ALTER SYSTEM RECLAIM`.
- A word without patterns has the same use everywhere (`HAVING`, `OFFSET`, `TRUNCATE`). A test keeps the reviewed list of these words.

**Hover** compares the patterns with the code around the word (`src/sql/keyword-forms.ts`) and shows the syntax and the description of the form that fits. The rest of the card is the same (§2.10).

- **The most specific place wins.** When several forms fit, only the ones with the most telling pattern are shown: words and signs count for a pattern, open elements such as `<name>` and `...` against it. `UPDATE SET` alone says less than `WHEN MATCHED THEN UPDATE SET`. Forms with equal patterns are shown together.
- **No guesses.** When no form fits, the card does not present another use as if it were this one. Its first block is the word alone, followed by the sentence *No known use of this word fits here. Its uses:* and a block with all syntax lines. This is the case in unfinished code (`SELECT * FROM t ON`), in invalid code, and in uses that the catalog does not have yet.
- **GraphScript bodies** have statements of their own, such as `IF (<condition>) { <statements> }`. Forms with the region `graph-body` give them and come first there. The other forms stand for what both languages share (`AND`, `IS NULL`). A word without a fitting form has no card there, since the guides describe it for SQL. SQL code, completion and the list of uses leave the forms of the region out. The body of an R routine has no keyword cards.
- **After a dot** a word is a keyword only in the few forms that are written so: `<sequence>.NEXTVAL`, `:<table variable>.INSERT(...)`. After `<cursor>::`, the words of role `cursor-attribute` have a card with the label *cursor attribute*.
- **All uses:** when the card shows some of the uses of a word, the link *Show all &lt;n&gt; uses* stands before the last line. It shows the card again with the syntax lines of all uses under *All &lt;n&gt; uses*, in the order of the catalog. In a GraphScript body the list has the forms of the region, too. A word with one use and a place without a known use have no link. The list stays until the document changes or the pointer rests on another word with several uses.
  - The link runs `hanasql.showKeywordUses` (`src/sql/vscode-keyword-uses.ts`), the only command that the card trusts. VS Code shows the hover at the cursor only, so the command puts the cursor on the word, asks for the card again and puts the cursor back. A document that has changed since then gets no card.
  - An HTML element that opens (`<details>`) is no replacement: VS Code sets the height and the scroll range of a card when it draws it, so an opened list would be cut off and could not be scrolled. The API for a `+` button on a card is a proposal, which a published extension cannot use.
  - Up to VS Code 1.85 the hover command moves the focus to an open card instead of asking for a new one. In these versions the list is on the card from the start.
- The marker line of a `.hdbmigrationtable` section (`== version = 2`) ends a statement: a statement starts after it.
- **Completion** documentation always has all forms and the description of the word.

| Code | Form on the card |
| :--- | :--- |
| `a JOIN b ON` | `JOIN <table> ON <condition>` |
| `CREATE INDEX i ON`, `INDEX i ON` `[HDI]` | `CREATE INDEX <index> ON <table> (<columns>)` |
| `GROUP BY a`, `INCREMENT BY 1`, on `BY` | `GROUP BY <expression>[, ...]`, `INCREMENT BY <n>` |
| `CASE WHEN a = 1 THEN 2 ELSE 3 END` | `THEN`: `WHEN <condition> THEN <result>`; `ELSE`: `ELSE <value>` |
| `GRANT SELECT ON`, on `ON` and on `SELECT` | `GRANT <privilege> ON ...`, `GRANT SELECT ON ...` |
| `SELECT ... FOR UPDATE` | `SELECT ... FOR UPDATE [OF <columns>] ...` |
| `a BETWEEN 1 AND 5 AND b = 2` | the first `AND`: `<expression> [NOT] BETWEEN <low> AND <high>`; the second: `<condition> AND <condition>` |
| `ALTER TABLE t ADD COLUMN c INT` | `ALTER TABLE <table> ADD (<column> <type>[, ...])`: SAP HANA does not accept `COLUMN` here |
| `COLUMN TABLE t (a INT) UNLOAD PRIORITY 5 AUTO MERGE` `[HDI]`, on `UNLOAD` and on `AUTO` | `CREATE TABLE <table> (<columns>) UNLOAD PRIORITY <0 to 9>`, `CREATE COLUMN TABLE <table> (<columns>) AUTO MERGE`, not the statement `UNLOAD <table>` |
| `SEQUENCE s RESET BY SELECT ...` `[HDI]`, on `RESET` | `CREATE SEQUENCE <name> ... RESET BY <subquery>`, not `ALTER SYSTEM RESET` |
| `SQL_ERROR_CODE` after `CONDITION FOR`, `HANDLER FOR`, `SIGNAL` and `::` | the form of each: only the first two have `FOR` |
| `MERGE INTO t USING a JOIN b ON a.x = b.x ON t.x = a.x` | the first `ON`: `JOIN <table> ON <condition>`; the second: `MERGE INTO <target> USING <source> ON <condition>` |
| `:lt.DELETE(1..3)`, `c::NOTFOUND` | `:<table variable>.DELETE([<index> \| <from>..<to> \| <array>])`, `<cursor>::NOTFOUND` |
| `WHILE (:i < 5) { ... }` in a GraphScript body `[XSA]` `[HDI]` `[CLOUD]` | `WHILE (<condition>) { <statements> }`, not `WHILE <condition> DO <statements> END WHILE` |

**Tests** (`test/keyword-forms.test.ts`): one place for every form of every word, which shows that form alone; places with no form; the reviewed list of words without patterns. **Drill** (`test/hover-drill.test.ts`): every word with a card in the valid samples and the conformance fixtures is hovered. None may get the card of an unknown use or of two uses at once, no name (§2.13) the card of a keyword or function, and every other keyword has a card. **All uses** (`test/keyword-uses.test.ts`): which cards have the link, the list, GraphScript bodies, and code that looks like a link; `test/host/keyword-hover.test.ts`: the command, the cursor and a changed document.

### 2.12 The Block of `END`, `ELSE` and `THEN` `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Imperative SQLScript Logic"; SAP HANA SQL Reference Guide for SAP HANA Platform, "Expressions" § Case Expressions, "SELECT Statement (Data Manipulation)" § Syntax (`CASE JOIN`)

The card of a word that belongs to a block has a line with the start of the block, between the syntax and the description:

| Word | Line |
| :--- | :--- |
| `END`, and the word after it in `END IF`, `END WHILE`, `END FOR`, `END LOOP`, `END CASE` | *Closes* `<start>`*, line &lt;n&gt;.* |
| `THEN`, `ELSE`, `ELSEIF` of an `IF`; `WHEN`, `THEN`, `ELSE` of a `CASE` statement, a `CASE` expression or a `CASE JOIN` | *Belongs to* `<start>`*, line &lt;n&gt;.* |

`<start>` is the source text below without comments, with runs of whitespace collapsed to one space, cut to 80 characters with `…`. The line number is that of its first word.

| Block | `<start>` |
| :--- | :--- |
| `IF`, `WHILE`, `FOR` | up to the `THEN` or `DO`: `IF :lv_count > 0`, `FOR i IN 1..3` |
| `LOOP` | `LOOP` |
| `CASE` with an operand | `CASE :lv_kind` |
| `CASE JOIN` | `CASE JOIN` |
| `CASE` without an operand | with its first condition: `CASE WHEN a = 1` |
| body of a routine, trigger or library | the header up to the name: `CREATE PROCEDURE "s"."p"`; `DO` of an anonymous block |
| block of an exception handler | the header of the handler: `DECLARE EXIT HANDLER FOR SQLEXCEPTION` |
| block of an `SQL FUNCTION` in a query | `SQL FUNCTION` |
| any other `BEGIN` | `BEGIN`, with its label: `outer: BEGIN`, also for `outer:BEGIN` |

- The `THEN` of an `ELSEIF` belongs to the `IF`, like the `ELSEIF`.
- **No guesses:** in unbalanced code, a missing `END` moves every later `END` to another block. When a top-level statement, such as a whole routine, has a block or `CASE` without its `END`, an `END` without a block or with the wrong word (`WHILE ... END IF`), or a branch after `ELSE`, no word in it gets the line. An `END` too many at the top level counts back to the `CREATE`, `ALTER` or `DO` of the routine before it, because a `BEGIN` may be missing anywhere in between. So does an R or GraphScript body without its `END`, which runs into the next routine. All other statements keep their lines. The rest of the card stays (§2.10).
- A block whose header lacks its `THEN` or `DO` gets no line on its `END` either.
- **Without the line:** `WHEN` and `THEN` of a `MERGE`; the words that open a block; `DO`, `EXIT`, `BREAK` and `CONTINUE`; R and GraphScript bodies; completion.
- **Code:** `blockLineAt(text, offset, languageId)` in `src/sql/block-owner.ts`, on the structure that folding reads (§17.5). The statement walker reports each block with its `END` through the hook `onBlockEnd`.
- **Tests:** `test/block-hover.test.ts`: each row of both tables, nested blocks, comments and line breaks, each kind of unbalanced code, and `MERGE`. On every sample file and conformance fixture, each `END` of a block has the line; with any one block word removed, each other word has the line it had or none.

### 2.13 A Word That Is a Name `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Reserved Words"

Most keywords are not reserved, so `TYPE`, `UNIT`, `KEY` or `LOCATION` is often the name of a column, an alias, a label or a user. The name reader of `grammars/sql-sqlscript.md` §3.4.6 tells where a word is certain to be a name. There the word has no card of a keyword, a data type or a function. What the extension knows about the name comes first, as always: a local symbol (§8.8), a column or an object of the workspace (`workspace-index.md` §6.4) or of a system schema (§7.4).

| Code | Card |
| :--- | :--- |
| `SELECT type, unit FROM t`, on both words | none |
| `FROM orders AS source`, on `source` | the alias (`workspace-index.md` §6.4) |
| `t.DATE` | none, unless the column is known |
| `WHERE type = 1 AND LENGTH(type) > 2`, on `LENGTH` | the function: a call of a built-in function is no name |
| `CREATE TABLE t (type DATE)`, on `DATE` | the data type |
| `FOR i IN 1..CARDINALITY(:a)`, on `CARDINALITY` | the function: the dots of a range are no qualifier |

The name reader does not read GraphScript bodies. In R bodies no word has a card.

### 2.14 Code Blocks of the Cards `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

The code blocks of hover, completion documentation and signature help name one of these languages. VS Code finds the language of a block by its aliases in `package.json`.

| Block | Language | Function in `src/sql/card-text.ts` |
| :--- | :--- | :--- |
| SQL or SQLScript code: objects, columns, variables, calls, block snippets | `hanasql` | `sqlBlock` |
| Syntax lines with the notation of §2.10: keywords, functions, libraries, AFL procedures | `hanasql-syntax` (`grammars/sql-sqlscript.md` §3.5) | `syntaxBlock` |
| Syntax lines of CDS, OData services and Classic roles (§2.15) | `hana-artifact-syntax` | `artifactSyntaxBlock` |
| Blocks of CDS, OData services and Classic roles (§9.5) | the language of the file | `artifactBlock` |

A block never names the language `sql`: the grammar of VS Code for it reads `[name]` as a quoted name and `]]` as an escaped bracket, so words in optional parts lose their color.

**Tests** (`test/syntax-notation.test.ts`): the source has no `sql` block; the languages of both blocks have a grammar and the alias; every syntax line and signature of the catalogs is tokenized with the notation grammar, and each upper-case word of it that is no name has a color.

### 2.15 Keywords of CDS, OData Services and Classic Roles `[XSC]` `[XSA]` `[HDI]`

Hover on a keyword of a `.hdbcds`, `.hdbdd`, `.xsodata` or Classic `.hdbrole` file shows the syntax of the clause and what it does. The facts are those of `grammars/cds.md` §3, `grammars/xsodata.md` §3.5, §5.2, §5.3 and `artifacts/hdbrole-formatting.md` §1.

**The place decides.** Almost every keyword of these languages can also be a name (`key key : Integer;`, `order : Integer;`). One reader per language follows the grammar and marks a word only where the grammar expects the keyword. It steps over names, which keep the card of the object or column (§7.4), or have none. A phrase (`technical configuration`) has one card on each of its words.

| Reader | Grammar |
| :--- | :--- |
| `src/sql/cds-keywords.ts`, texts in `cds-keyword-cards.ts` | `grammars/cds.md` §4 |
| `src/sql/odata-keywords.ts` | `grammars/xsodata.md` §5 |
| `src/sql/role-keywords.ts` | `artifacts/hdbrole-formatting.md` §1 |

The readers do not check the code. What they do not know ends at the next `;` or closing bracket, so a mistake hides the cards of its own statement at most.

**The card** has the syntax lines, then the text. The text tells what the code does not show: defaults, what the clause creates in the database, what excludes it. A keyword that only one of the two CDS files has names that file, and a keyword of an OData service that only `[XSA]` has (`grammars/xsodata.md` §3.2, §5.2) names XS Advanced. So does `concurrencytoken` after a generated key, which `[XSC]` rejects (§5.3 there).

**Primitive types of CDS** show the SQL type of the column with the arguments of the code, then the description and the limits of the SQL type (§2.10). The SQL type comes from the type checks (`type-rules.md` §6.4). Where the references do not state it (`Integer32`, `hana.BINARY`), the card says so. An artifact or import of the file with the name of a primitive type hides it: such a word is a name.

**Annotations of CDS** have a card on the annotation, on the known keys of its value (`tableType`, `elementNames`) and on their symbols (`#COLUMN`). An annotation of your own has none.

**Privileges of Classic roles** on objects, schemas and packages have a card, with the texts of the JSON roles (§2.4). System, analytic and application privileges are names and have none.

**SQL functions in CDS.** A call of a function of `grammars/cds.md` §3.6 in an expression has the card that it has in SQL (§6.2), from the same catalog, with the notes for the target platforms. A function that only `.hdbcds` files have says so. A word counts as a function only before a `(`; `current_*`, `session_user` and `sysuuid` also without one. An element with the name of a function (`left : Integer`) and a path (`o.left`) are names. `cast` is a keyword of CDS with a card of its own. `bitat` and `to_tims` have no card, as no SQL reference describes them. The list is in `src/sql/cds-functions.ts`.

**Color.** The syntax lines have the language `hana-artifact-syntax` (`source.hana-artifact-syntax`), which has no files. Every bare word is a keyword, and `<name>` a part to fill in. Brackets and braces belong to the code: an optional part has a syntax line of its own.

| Code | Card |
| :--- | :--- |
| `key key : Integer;` on the first `key`, on the second | the primary key; none |
| `name : String(100);` on `String` | `NVARCHAR(100)`, with its limits |
| `type String : LargeString;` in the file, then `name : String;` on `String` | none: it is the type of the file |
| `@Catalog.tableType: #ROW` on `#ROW` | storage by row |
| `"T" as "Items" key generate local "ID";` on `generate` | the generated key, and what it cannot be used for |
| `navigates ("A" as "Next" from principal)` on `from` | the end where the navigation starts |
| `upper(name) as upper` on the first `upper`, on the second | the function of SQL; none |
| `catalog sql object "S"."T": SELECT;` on `object` | the privilege on the object, and why a design-time object needs `sql object` |

**Without a card**, as no reference says what they do: `virtual`, `via entity`, `composition`, `to many`, `to one` and `service` in CDS; `retain order`, `metadata using` and `expand via global temporary table` in OData services, which the reader steps over; `@Comment` and the annotations of `[CLOUD]`.

**Tests** (`test/artifact-keyword-hover.test.ts`): every card belongs to a place in a test file, and every keyword at its place has a card; names have none; every start of a sample can be read; every word of a syntax line has a color; the list of functions is the one of `grammars/cds.md` §3.6.

### 2.16 Completion of Keywords in CDS, OData Services and Classic Roles `[XSC]` `[XSA]` `[HDI]`

Completion in a `.hdbcds`, `.hdbdd`, `.xsodata` or Classic `.hdbrole` file offers the keywords that can stand at the cursor. It comes with the objects and columns of `workspace-index.md` §6.12, which stay as they are.

**The place decides**, by the readers of §2.15. Such a reader gets the code up to the cursor, and a token of its own for the word that is written there. Every keyword that the reader looks for at this token can come next. Where a name, a number or a string has to come next, it offers nothing.

| Code | Offered |
| :--- | :--- |
| `entity E { \| }` | `key`, `element`, `const`, `series` |
| `entity E { key \| }`, `"T" as \|` | nothing: a new name |
| `id : Integer \|` | `not null`, `null`, `default`, and in `.hdbcds` the `generated` clauses |
| `} technical \|` | `configuration` |
| `service { "T" as "Items" \|` | the clauses that can follow the name, in the order of `grammars/xsodata.md` §5 |
| `service { \| }` | `entity`, `association`, `scopes`; `annotations` and `settings` only after the service (`grammars/xsodata.md` §5.1) |
| `sql object "a::T" : \|` | the privileges on objects |
| `package a.b : \|` | the `REPO.*` privileges |
| `system privilege : \|` | nothing: names of the system |

- **Once:** a clause that stands once is not offered again, and a clause that comes before one that is written is not offered after it.
- **Kind of file:** a keyword, type, annotation or value that only one of the two CDS files has is offered only there.
- **Target platforms:** the keywords of an OData service that name XS Advanced on their card (§2.15), such as `limits`, `scopes`, and `concurrencytoken` after a generated key, are not offered when `hdi` is not a target platform (§11), as `[XSC]` rejects them.
- **Types of CDS:** after the `:` of an element, a parameter or a type, the primitive types (without those that a name of the file hides), next to `type of`, `array of` and `Association` where they can stand. The types of the file and of its `using` declarations come from `workspace-index.md` §6.12.
- **Annotations of CDS:** after `@` where an annotation can stand, the annotations of `grammars/cds.md` §3.4 that have a card; after the `:`, the values of the annotation, if they are fixed.
- **Expressions of CDS:** the words that can stand at the place, `$projection` in a `mixin`, `$user` and `$env` in an access policy, `$parameters` in a view with parameters. SQL functions are not offered.
- **Names of the file:** VS Code offers the words of a file only when no provider has an item. Where an expression can start with a name, the names of the file are therefore part of the list, after the keywords, unless `editor.wordBasedSuggestions` is `off`.
- **Item:** the label is the words from the cursor on; the detail is the whole phrase, or the kind when the two are the same. The documentation is the card of §2.15. The item replaces the word at the cursor with its `@`, `#` or `$` and its dots (`REPO.READ`). Only items that start with the typed text are offered.
- **Blocks:** after the keywords, whole clauses that start with one of them (§9.5).
- **Nothing** in comments, strings, quoted names and numbers, and in a JSON `.hdbrole`, which has the completion of §2.4.
- **Trigger characters:** `@`, `#`, `$`, `:` and `.`.

A keyword without a card (§2.15) is not offered.

**Tests** (`test/artifact-keyword-completion.test.ts`): the table above and the other rules per language, positive and negative; at every keyword of a test file or sample that can stand there, completion offers this keyword with its card; every start of a sample can be completed. `test/host/keyword-completion.test.ts` checks the list in VS Code.

---

## 6. Built-in SQL Function Documentation `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: `docs/specs/catalogs/builtin-functions.json`, taken from the SQL References (Platform, Cloud, prebuilt PDF), SQLScript References, Spatial References, Hierarchy, Property Graph, Search and Series Data guides (facts only), then curated. The SAP HANA Cloud SQLScript, Spatial and Property Graph references are read from their Help Portal HTML topics (`SPEC_RULES.md` §1 rule 7), which print every syntax line whole. Every text is our own wording (`SPEC_RULES.md` §1 rule 9), checked with `node scripts/check-own-wording.js`. Catalog schema: `docs/specs/SPEC_RULES.md` §C.1.

### 6.1 Function entry schema

| Field | Required | Meaning |
| :--- | :---: | :--- |
| `name`, `library` | yes | Upper-case name; `SYS`, `GRAPHSCRIPT` or a `SQLSCRIPT_*` library. `library:name` is unique. |
| `category` | yes | Key of `categories`. A category with a `scope` is highlighted (before `(`) and cased by `functionCase`. A category that also names a `region` is highlighted, hovered and given signature help only inside that region, and is not cased by `functionCase` (§6.5). |
| `kind` | yes | `function`, `aggregate`, `window`, `table-function`, `procedure`, `method` (`<geometry>.ST_Area()`), `constructor` (`NEW ST_Point(...)`, `ARRAY(...)`), `constant` (library constants), `niladic` (no parentheses: `CURRENT_DATE`). |
| `receiverType` | methods | Type the method is called on (`ST_Geometry`, `ST_LineString`, ...). |
| `platforms` | yes | Platforms whose reference documents the function: Platform references → `[XSC]` `[XSA]` `[HDI]`, Cloud references → `[CLOUD]`. |
| `signatures` | yes | Every documented form, as in the reference, brackets balanced. Never a `NAME(...)` placeholder. |
| `params` | no | `{ name, type?, optional?, keyword?, accepts?, description }` per argument. `keyword` marks a clause argument (`SOURCE`, `START WHERE`, `AS`, `FROM`, `RETURNING`, `ON EMPTY`); its value is the clause text as written in the signature. `description` is empty when it could only repeat the name and the type (`SIN(<number>)`). It says what the argument is, not that it "specifies" it. `type` lists what the argument may be, the alternatives separated by `,` or `or` (`BIGINT, INTEGER or DOUBLE`); `TABLE` and `ARRAY` mark an argument that is a table variable or an array. `accepts`: the same as a list of type names, families, `TABLE`, `ARRAY` or `any` (`SPEC_RULES.md` §C.1), required for every argument of a `SYS` function, aggregate or window function and read by `HANA-LINT-407` and `411` (`type-rules.md` §9.3, §12); hover and signature help show `type`, and `accepts` in words when there is none. |
| `returnType` | yes | A data type (`BIGINT`, `ST_Point`, `TABLE`), a dependent type (`type of <string>`, `type of <expression1> or <expression2>`, `<data_type>`, `numeric (by input type)`; the type checks read the first two, `type-rules.md` §8.4), or a short rule (`CHAR(9), or INTEGER with a pattern`). Never a union guessed from the category. |
| `returnTypes` | no | The result type for each type of the first parameter, when the guides give it as a table: `{ "TINYINT": "INTEGER", "DECIMAL(p,s)": "DECIMAL(p',s)", ... }`. The keys are the type names of `type-conversions.json`. `DECIMAL(p,s)` is a decimal with a precision, `DECIMAL` one without. `p` and `s` in a result are those of the input, and `p'` is the smallest of 18, 28 and 38 that holds `p`. The card and the type checks read it (`type-rules.md` §8.4), and `returnType` is then `numeric (by input type)`. |
| `confirmedReturnTypes` | no | The result type on 2.0 SPS 08, where it is another one than `returnType` and `returnTypes` say, or where they say nothing. `{ "*": "BIGINT" }` for every input, else the types by the type of the first parameter as in `returnTypes`. `{}`: more than that type decides. Only for functions with an `[XSC]` tag. The type checks and the types of a call (§6.6) read it unless SAP HANA Cloud is the only target platform (`type-rules.md` §8.4); the general card keeps the type of the guides. |
| `returnDescription` | no | Result details: output columns of table functions (`Columns: ...`), or a short note such as `NULL for an empty geometry`. Omitted when the return type says enough. |
| `description` | yes | One short statement in our own words of what the function returns or does, without platform badges. Never a sentence copied from the reference. |
| `source` | no | Chapter cited as `<guide>/<file>.md § <heading>`. |

Functions not documented by any SAP HANA reference are not cataloged. GraphScript built-ins named like an SQL word that plain SQL also follows with `(` (`SOURCE(<edge>)`, `TARGET(<edge>)`, the type casts) are in category `graphscript-body`, region `graph-body`, never global functions (§6.5).

**Verified absent:** these names are in neither the SAP HANA guides (a whole-word search of every guide, including the prebuilt PDFs, Data Lake, SDI and Modeling guides) nor the SAP Help Portal (full-text search of all products, 2026-11-21; the same search finds `ST_LineInterpolatePoint`, `ST_VoronoiCell`, `ST_ConcaveHull` and `TO_DATS`): `ST_AllocatedSize`, `ST_AsEsriShape`, `ST_ClosestPoint`, `ST_CurveToLine`, `ST_Duplicates`, `ST_FlipCoordinates`, `ST_GeneratePoints`, `ST_GeohashBoundary`, `ST_GeohashNeighbors`, `ST_GeomFromEsriShape`, `ST_LineHash`, `ST_LineMerge`, `ST_MakeEnvelope`, `ST_MinimumBoundingCircle`, `ST_NumPatches`, `ST_PatchN`, `ST_SetPoint`, `ST_ShortestLine`, `ST_Split`, `ST_Subdivide`, `ST_VoronoiCellAggr`, `BITAT`, `RECORD_LOCK_STATE`, `ROW_LOCK_WAIT_STATISTICS`, `TO_TIMS`. Two near misses stay out too: `ST_InterpolatePoint` occurs once, in the `ST_LineLocatePoint` remarks, as a slip for the documented `ST_LineInterpolatePoint`; `geof:ST_SetSRID` is a GeoSPARQL function of the SPARQL Reference, not an SQL built-in.

**`TO_CHAR` / `TO_NCHAR`:** the SQL References have no chapter for them; they only list them among the explicit conversion functions for spatial values. Their syntax is in the calculation view SQL function list of the HANA 2.0 Modeling Guides (XS Advanced and SAP Web IDE, § Using SQL Functions > Conversion Functions): `TO_CHAR (value)` and `TO_NCHAR( string-expression [, source-charset-name ] )`. That text is copied from SAP SQL Anywhere (`TO_CHAR` purpose sentence word for word; `TO_NCHAR` syntax identical). Corroboration: both names are in the generated SAP HANA keyword list of `@sap/cds-compiler@7.2.1` (`lib/base/keywords.js`, `hana`), and `SAP-samples/hana-ml-samples` @ `5995b80a7c19` calls both with one argument on HANA (`APL-SQL/51_Get_JSON_Code_for_Standalone_Apply.sql`, `PAL-AMDP/ISLM-UnifiedClassification-example/sql_pal_ucl_sflight_validation.sql`). No source uses the `source-charset-name` argument on HANA; it stays in the signature as the only documented form, flagged in its parameter description. `TO_CHAR` takes an optional `<format>` second argument: the SAP HANA System Replication Guide ("Savepoint Performance") formats a timestamp with `TO_CHAR(<timestamp>, 'yyyy.mm.dd')` in a monitoring query, the only source for it. The return type is not documented (`string (type not documented)`).

**`CHR`:** not cataloged, because SAP HANA 2.0 has no such function. On SPS 08, `CHR(72)` fails with error 328, the code of any unknown function, and `CHAR(72)` returns `H`. The only use in the guides is `CHR(1)` in the `M_TOPOLOGY_TREE` examples of both SQL References, which fails on that release, too. SAP HANA Cloud was not asked, and its guides have no more than the same example. The keyword list of the cds-compiler does not tell which functions exist: it misses many documented ones (string 31/48, vector 0/12), so an absence there is not evidence.

**`GET_NUM_SERVERS`:** documented only inside the partition clauses, without a type.

### 6.2 Hover card

````text
<types of the call, §6.6>

```hanasql-syntax
<signature 1> -> <returnType>
<signature 2> -> <returnType>
```

_<Category label>[, <kind label>]_[ of `<receiverType>`] · `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

<description>

**Parameters**

- `<name>` _(<type>, optional)_: <description>      (clause arguments: `START WHERE` instead of `<name>`)

**Returns** `<returnType>`: By input type: <type> -> <type>, ... <returnDescription>      (the types of `returnTypes`)
````

- **Type of a parameter:** `type`, else `accepts` in words: `["character", "binary", "lob"]` is *character, binary or lob*; `["any"]` shows none.
- **Parameters without facts:** a parameter with neither a type nor a description has no line, since the signature has its name. Without any line, the heading is left out as well.
- **One result type:** the list of result types by input type is shown only when they differ. When all are the same, that type stands in the signatures and after **Returns**, once. No `returnDescription` holds such a list.
- Niladic values render their name only (`CURRENT_DATE -> DATE`), never `NAME(...)`.
- A built-in procedure returning `VOID` has no **Returns** line.
- After `.`, a spatial method name gets its method card (`p1.ST_Distance(p2)`, `ST_Point.ST_GeomFromText(...)`). Any other identifier after `.` is a qualified column name and gets no hover, except `SYS.<member>` and the keywords that follow a dot (§2.11). The two dots of a range qualify nothing (§2.13).
- Call context: a word that is both a keyword and a function whose signatures all need `(` shows the keyword card unless `(` follows (`LEFT JOIN` vs `LEFT(`). Without a call, a function that is no keyword has a card only after `FUNCTION` (`SIMILARITY FUNCTION COSINE_SIMILARITY`). A `NEW`-only constructor that is also a data type (`ST_POINT`) shows the type card unless `NEW` precedes it (`geom ST_POINT(4326)` vs `NEW ST_POINT(1, 2)`).
- A catalog keyword whose kind is `function` is labelled "built-in function".

### 6.3 Signature help

- Parameters of a signature: the documented positional `params` whose `<name>` occurs in that signature, in signature order, so optional arguments are separate (`ROUND(<number> [, <position> [, <rounding_mode>]])` → three parameters). An undocumented signature is split on top-level commas. Clause `params` follow, labelled with their clause text.
- A function whose `params` are all clauses (`HIERARCHY*`, `OPENCYPHER_TABLE`) has no positional part.
- Active parameter: the clause whose keyword sequence was typed last at the call's top level (`ERROR ON EMPTY` activates `ON EMPTY`, not `ON ERROR`). Otherwise the top-level comma count. Variadic arguments keep counting, and a comma never reaches a clause parameter.
- `ParameterInformation.documentation` is `(<type>, optional) <description>` from `params`, with the type of §6.2.
- Niladic values and library constants get no signature help.

### 6.4 Completion

- `detail`: `<first signature> -> <returnType>`. `documentation`: the hover card.
- Insert text: the bare name for constants, niladic values and functions with optional parentheses (`CURRENT_TIMESTAMP`). Otherwise `NAME()` for zero-argument functions and the snippet `NAME($1)` for the rest.

### 6.5 GraphScript body functions `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA Cloud, SAP HANA Database Property Graph Engine Reference, "Basic Edge Operations"; "Type Casts"; "Date and Time Functions"
> Source: SAP HANA Graph Reference, "Type Casts"; "Time Functions"

Category `graphscript-body` (`region: "graph-body"`) holds the GraphScript built-ins of `grammars/sql-sqlscript.md` §3.4.1: `SOURCE`, `TARGET`, the graph constructor `GRAPH`, the casts `INTEGER`, `BIGINT`, `DOUBLE`, `VARCHAR`, `NVARCHAR`, `DATE`, `TIMESTAMP` and the `[CLOUD]` casts `TO_BOOLEAN`, `TO_INTEGER`, `TO_BIGINT`, `TO_DOUBLE`, `TO_NVARCHAR`, `TO_TIMESTAMP`, `TO_DATE` (library `GRAPHSCRIPT`). They are emitted as `SQL_GRAPH_BODY_FUNCTIONS`, not into `SQL_FUNCTIONS`.

- **Graph body:** from the first `BEGIN` after a `LANGUAGE GRAPH` header to the first `END` not followed by `TRAVERSE`, with comments and strings masked. The header belongs to `CREATE PROCEDURE`, `CREATE FUNCTION`, a headerless HDI routine or `DO [(...)] LANGUAGE GRAPH`.
- **Hover:** inside a graph body, a word of the category directly followed by `(` gets the card of its `graphscript-body` entry, before the global function and keyword lookups. So `GRAPH("NET", "ROADS")` shows the constructor, `TO_INTEGER(:v, 2)` shows the GraphScript cast with its default argument, and `INTEGER(:x)` the cast instead of the data type. Without `(` (`INTEGER i = 1;`), or outside a body, the usual lookup applies: `SOURCE` and `INTEGER` keep their keyword and data type cards and `TO_INTEGER` its SQL card.
- **Signature help:** inside a graph body the call name resolves in the category first, then globally.
- **Completion:** not offered from the category. The words are already offered as keywords, data types or SQL functions, and a second item with the same label would only differ in the inserted parentheses.
- **Formatter:** the category is not in `FUNCTIONS`. `INTEGER(:x)` keeps the data type case and `SOURCE(:e)` stays as written.

### 6.6 The Types of a Call `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: `type-rules.md` §6 – §8, §12.1

On the name of a function that is called, the card starts with a block that shows the call with the types of its arguments and of its result:

| Code | Block |
| :--- | :--- |
| `ADD_DAYS(order_date, 5)` | `ADD_DAYS(order_date DATE, 5) -> DATE` |
| `SUM(DISTINCT o.amount)` | `SUM(DISTINCT o.amount DECIMAL(15, 2)) -> DECIMAL(18, 2)` |
| `COALESCE(amount * 2, 0)` | `COALESCE(amount * 2 DECIMAL(16, 2), 0) -> DECIMAL(16, 2)` |
| `SUM(name)` | `SUM(name NVARCHAR(40))`: the type of the result is not known |
| `CAST(:lv_text AS DATE)` | `CAST(:lv_text NVARCHAR(10) AS DATE) -> DATE` |
| `EXTRACT(YEAR FROM order_date)` | `EXTRACT(YEAR FROM order_date DATE) -> INTEGER` |
| `"app::net_price"(amount, rate => :lv_rate)` | `"app::net_price"(amount DECIMAL(15, 2), rate => :lv_rate DECIMAL(5, 2)) -> DECIMAL(15, 2)` |
| `LENGTH('abc')` | no block: the general signature says the same |

- **Same types as the checks:** each type is the one that `typeOfRange` gives (`type-rules.md` §8), with the target platforms and the index of the diagnostics. A call that reads a variable with an uncertain declaration has no block (`type-rules.md` §9.2: a name declared twice, conditional compilation).
- **Without a type:** a literal, which shows its type itself; `NULL`; a type of which only the family is known (`amount + 1` with SAP HANA Cloud as the only target platform); a table, row or cursor; what follows `AS`, `RETURNING` and `ORDER BY`; the name of a named argument. A result without a type has no `->`.
- **No block** when no argument has a type and the result has none or that of the general signature; when the call is not complete; in completion and signature help.
- **Functions:** built-in functions, constructors (`NEW ST_Point(...)`), spatial methods without what is before the `.`, members of the built-in libraries, and the functions of the workspace where they have a card (`workspace-index.md` §6.4), whose names keep their schema. Not the built-ins of GraphScript bodies (§6.5).
- **Layout:** the source text of each argument without comments, with runs of whitespace collapsed, cut to 40 characters with `…`. A call of more than 80 characters has one argument per line. After ten arguments, `…` stands for the others.
- **Code:** `callTypesAt(text, nameEnd, options)` in `src/sql/call-types.ts`.
- **Tests:** `test/call-types-hover.test.ts`; `npm run perf -- scale --kind calls --operation hover` measures the card on a call in the middle of a long procedure.

---

## 7. Schema Objects of the Reference Catalogs `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA Embedded Statistics Service Catalog (_SYS_STATISTICS) Reference, "GLOBAL_CATALOG_CONSISTENCY View (Embedded Statistics Service)" … "TEL_SYSTEM_OVERVIEW View (Embedded Statistics Service)" § Structure (2.0 SPS 08)
> Source: SAP HANA Cloud, SAP HANA Database Embedded Statistics Service Catalog (_SYS_STATISTICS) Reference, "GLOBAL_CATALOG_CONSISTENCY View (Embedded Statistics Service)" … "SHARED_ALTER_PAGE_LOADABLE Procedure (Embedded Statistics Service)" § Structure (QRC 3/2026)
> Source: SAP HANA Predictive Analysis Library (PAL), "PAL Procedures" (procedure list) and the algorithm topics "Clustering Algorithms" … "Text Tokenize" § Overview of all tables
> Source: SAP HANA Automated Predictive Library Developer Guide _Function Reference_ topics (51 functions) § Syntax, and their _Input/Output Tables_ children
> Source: SAP HANA Business Function Library (BFL), "Diminishing Balance Depreciation" … "Year-to-Date Statistical" § Signature, § Example (the `CALL` names the procedure)
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "System Views Reference" › "System Views", "Monitoring Views": "ABSTRACT_SQL_PLANS System View" … "XSA_AUDIT_LOG System View" § Structure (2.0 SPS 08)
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "System Views Reference" › "System Views", "Monitoring Views" § Structure (QRC 3/2026)
> Source: SAP HANA Administration Guide for SAP HANA Platform, "System and Statistics Views" (public synonyms of the system views)
> Source: SAP HANA Developer Quick Start Guide, "Tutorial: Retrieve Data from SAP HANA" (`DUMMY`: one row, column `DUMMY`, value `X`)
> Source: SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "Synonyms (.hdbsynonym and .hdbsynonymconfig)" (`SYS.DUMMY` table, its public synonym, synonyms for `SYS.` and `PUBLIC.` names); "Predefined Database Roles for SAP HDI" (`SELECT` on `SYS.DUMMY`)

### 7.1 Decisions

| Guide | Decision | Reason |
| :--- | :--- | :--- |
| Embedded Statistics Service Catalog (`_SYS_STATISTICS`), Platform and Cloud | Catalog: `system-views.json` (`SPEC_RULES.md` §C.3) | Monitoring SQL names these views schema-qualified; the topics are one table each (column, type, unit), so the facts carry over exactly. A live catalog (Phase 4, `SYS.VIEW_COLUMNS`) can replace the offline list later without changing the IntelliSense rules below. |
| SQL Reference Guides, _System Views Reference_ (`SYS`), Platform and Cloud | Catalog: `system-views.json`, schema `SYS` (`SPEC_RULES.md` §C.3) | Catalog and monitoring queries read these views every day, mostly without a schema, through their public synonyms. Each topic prints one column table, as the `_SYS_STATISTICS` topics do. The views of _System Views Reference for Additional SAP HANA Contexts_ (dynamic tiering, streaming analytics) need an optional component and are not cataloged. |
| `SYS.DUMMY` (no system view topic) | One hand-made entry in `system-views.json` | It is the most common source of a query, and the guides state its facts in several places: a table in `SYS` with a public synonym, one row with column `DUMMY` and value `X`, readable in HDI containers. No guide prints its data type, so the entry has none. |
| PAL, APL, BFL | Catalog: `afl-procedures.json` (`SPEC_RULES.md` §C.4) | They are procedures, not built-in functions: their arguments are tables in a fixed order, which a signature card shows well and which is easy to get wrong. They stay out of `builtin-functions.json` because they are not called without a schema, are not keywords, and need no highlighting. |

Both catalogs keep facts only (`SPEC_RULES.md` §1 rule 9): names, kinds, column types and units, parameter order, direction and table or scalar kind. The view summaries, column descriptions, parameter tables and examples are not copied, and no entry has a description.

### 7.2 Catalog contents

- **`_SYS_STATISTICS`**: 93 objects (83 views, 8 tables, 2 procedures); 91 in the Platform reference, 71 in the Cloud one. 43 shared views list other columns in the Cloud reference (mostly an added `SITE_ID`; `HOST_SQL_PLAN_CACHE` adds the execution memory and buffer cache counters) and keep them in `cloudColumns`. The Platform reference prints `HOST_SAVEPOINTS.STATE` and `HOST_DATA_VOLUME_PAGE_STATISTICS.PORT` twice, with two types for `STATE`; the catalog keeps the first row. The editions name one view differently: Platform `HOST_PERSISTENT_MEMORY_VOLUME_STATISTICS`, Cloud `HOST_PERSISTENT_MEMORY_VOLUMES_STATISTICS`; both are cataloged as printed.
- **`SYS`**: 632 objects: 631 views (408 monitoring views `M_*`, 223 system views) and the table `DUMMY`. 583 views are in the Platform reference, 542 in the Cloud one; 89 are Platform only, 48 Cloud only.
  - **Columns:** 9377 in all. A table whose header names the column and the data type is read wherever it stands in the topic. Some topics have no _Structure_ heading, a header such as `Name | Type`, or an empty header row; their table is read as name, type, description when its first row has a data type in the second cell. `M_HOST_INFORMATION` (Cloud) prints a second table of keys after the columns; only the first table counts. A column printed twice (`M_SCHEDULER_JOBS.SCHEMA_NAME`) is kept once.
  - **Printed forms:** names and types are read without markup (backticks, a trailing period) and with the line-break artefacts of the HTML undone (`ABSTRACT_ SQL_PLAN` -> `ABSTRACT_SQL_PLAN`, `URL TYPE` -> `URL_TYPE`). Types are upper case, without a space before `(` (`NVARCHAR (64)`), without `NOT NULL` and without a remark in parentheses (`NCLOB (JSON)` -> `NCLOB`, `NVARCHAR(<variable>)` -> `NVARCHAR`). `VARCHAR(1.024)` is `VARCHAR(1024)`. Three misspelled types are corrected (`NLCOB`, `NVARHAR(256)`, `NVARFCHAR(5)`). Two columns print no type (`M_KERNEL_PROFILER.STATUS`, `M_LANDSCAPE_HOST_CONFIGURATION.STORAGE_PARTITION`) and keep none. Three Cloud rows whose name cell holds editing remarks instead of a name are left out.
  - **`*_RESET` views (47 names):** every Platform topic and 14 Cloud topics print no table. Such a topic names the base view and the added `RESET_TIME` timestamp, so the entry has the base view's columns of the same edition followed by `RESET_TIME TIMESTAMP`. The other Cloud topics print their own table. One topic writes the base view `M__ASYNCHRONOUS_TABLE_REPLICAS`, which is read as `M_ASYNCHRONOUS_TABLE_REPLICAS`.
  - **Deprecated (8):** a topic titled `<NAME> System View - Deprecated` sets `deprecated`. Three of them (`COLUMNS`, `M_CS_PARTITIONS`, `M_CS_RECORD_LOCK_STATISTICS`) print no table and have no columns.
  - **Not cataloged:** views documented for internal use only, without a table (3 in the Platform reference, 8 in the Cloud one, such as `HAS_NEEDED_SYSTEM_PRIV`).
  - **Editions:** 185 views keep `cloudColumns`: other names, units or types. A Cloud list that differs only by `VARCHAR(n)` printed `NVARCHAR(n)` is not stored (`SPEC_RULES.md` §C.3); the card shows it as §7.4 says.
  - **`DUMMY`:** kind `table`, all four platforms, one column `DUMMY` without a type, and a `note` in our words.
  - **Loading:** the generated module (`src/sql/schema-objects.ts`, about 1 MB) is loaded at the first catalog lookup, not when the extension activates.
- **PAL** (`_SYS_AFL`): the 279 names of the procedure list (_PAL Procedures_). 238 have their parameters, read from the _Overview of all tables_ table under the procedure's heading. The headings are written in four ways (`_SYS_AFL.PAL_X`, `_SYS_AFL. PAL_X`, `_AFL_SYS.PAL_X`, `PAL_X`) and the table header in three; all are read. 41 procedures (31 of them `PAL_MASSIVE_*` batch variants, which the _Massive Execution_ topic describes generically) have no table and get name completion only. Parameter names are the printed table labels in upper snake case (`<TRAINING DATA table>` → `TRAINING_DATA`). Tagged `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: the SAP HANA Cloud product page links this deliverable (`CHECKLIST.md`: the Cloud PAL copy is a duplicate).
- **APL**: 102 procedures of the two call forms that have a fixed name: `"SAP_PA_APL"."sap.pa.apl.base::<FUNCTION>"` (PROCEDURE technique, 46 names) and `"_SYS_AFL"."APL_<FUNCTION>[__OVERLOAD_<n>_<m>]"` (ANY PROCEDURE technique, 56 names). The DIRECT technique calls a wrapper the user generates, so it has no catalog name. Directions come from the _Input/Output Tables_ child, matched in order, so the `DATASET` input and the `DATASET` output of `APPLY_MODEL` keep their own direction. The `*_SCHEMA` / `*_NAME` arguments of the PROCEDURE technique are scalar strings. Tagged with all four platforms: APL 2624 documents SAP HANA Cloud as well (_Configuration Settings in the SAP HANA Cloud, SAP HANA Database_).
- **BFL** (`_SYS_AFL`): 49 `AFLBFL_<FUNCTION>_PROC` procedures, parameters in the order of the _Signature_ tables (input tables, input values, output tables, as each topic prints them). Two procedures serve two topics each (`AFLBFL_CUMULATE_DECUMULATE_PROC`, `AFLBFL_MAX_MIN_VALUE_PROC`, selected by a flag value). The six functions that need `SYS.AFLLANG_WRAPPER_PROCEDURE_CREATE` (Delay, Driver, Forecast Driver, Forecast Dual Driver, Moving Average & Moving Sum, Time Sum) have a user-chosen procedure name and are not cataloged. Tagged `[XSC]` `[XSA]` `[HDI]`: the guide is a Platform deliverable only.

### 7.3 Completion

| Trigger | Candidates | Insert text |
| :--- | :--- | :--- |
| `_SYS_STATISTICS.` | views, tables and procedures of the schema | the name |
| `_SYS_AFL.` | PAL, ANY PROCEDURE APL and BFL procedures | the name |
| `SAP_PA_APL.` (empty prefix) | the PROCEDURE technique names | the name in double quotes |
| `SYS.` | the `SYS` views and `DUMMY`, in one list with the built-in libraries and `SYS` functions that `SYS.` already offers (views and libraries by name, then the functions) | the name |
| `PUBLIC.` | the `SYS` views and `DUMMY` (their public synonyms) | the name |
| `<schema>."` (inside a quoted name) | the same objects, compared case-sensitively | the name |
| A bare name in a read position (the relation positions of `workspace-index.md` §6.1 after `FROM`, `JOIN` or a `FROM` list `,`) with 2 or more characters typed, and `hanasql.sql.systemObjects` = `all` (§7.6) | the `SYS` views and `DUMMY` whose name starts with the typed text, except a name that a workspace object of the list already has; they sort after the workspace objects and before the keywords | the name |

The schema may be quoted (`"_SYS_AFL".`) and is compared upper-case when it is not. A bare name needs two characters, so completion right after `FROM` lists the workspace objects and keywords, not some 600 system views. `M_` lists the monitoring views. A deprecated view is marked deprecated in the list. The other relation positions write a table or define a name (`INSERT INTO`, `UPDATE`, `CREATE TABLE <name>`, `SELECT ... INTO <variable>`), which a system view never is, so they offer no `SYS` object. Candidates are the objects available for the target platform set (§11.5): with `cloud` alone, Cloud-tagged objects; with `xsc` or `hdi`, the Platform-tagged ones as well. Comments and strings suppress the trigger as in §2.1.

**Columns.** The columns of the `SYS` views, `DUMMY` and the `_SYS_STATISTICS` views and tables are offered wherever a statement reads the columns of an object of the workspace index (`workspace-index.md` §6.2, §6.3), by the same rules: with and without a qualifier, in subqueries, and through `WITH` queries, derived tables and table variables. A name that several table references have is qualified.

| Reference | Columns |
| :--- | :--- |
| `SYS.<name>`, `PUBLIC.<name>`, `_SYS_STATISTICS.<name>` | of the catalog entry, always |
| `<name>` alone | of a `WITH` query of the name, else of the workspace object (`workspace-index.md` §3.2), else of the `SYS` entry when `hanasql.sql.systemObjects` = `all` |
| a name of a workspace synonym (`.hdbsynonym` with `.hdbsynonymconfig`) whose target has the schema `SYS`, `PUBLIC` or `_SYS_STATISTICS` | of the catalog entry that the target names, always |
| `<name>` alone as the table that a statement changes (`INSERT INTO`, `UPSERT`, `UPDATE`, `DELETE FROM`, `MERGE INTO`) | of the workspace object only: such a table is never a system view |
| `<name>(...)` | of the workspace object only: a table function |

A workspace object hides the system view also when the index does not know its columns.

**Synonyms** `[XSC]` `[HDI]`: an artifact of an HDI container cannot name `SYS.` or `PUBLIC.`, so it reads a system view through a synonym. The target counts after the chain of `workspace-index.md` §3.3, and the target of a `.hdbsynonymconfig` first. A target without `schema` is an object of the container, and one with `database`, `logical_schema` or `remote` is not known: these never name a system view. The schema makes the target certain, so `hanasql.sql.systemObjects` does not matter, and a statement may also change the table.

- **Platforms:** the columns that the target platform set has (§11.5). With `cloud` alone these are the columns of the Cloud list, with the types of §7.4. Any other set has the Platform list, followed, when `cloud` is in the set, by the columns that only the Cloud list has. A view that no target platform has gives none.
- **Not known:** a deprecated view without columns, and a view that no target platform has. The columns of the other references are then qualified (`workspace-index.md` §6.2).
- **Order:** the order of the printed columns need not be that of the catalog, so a column list over a `*` (`WITH q (a, b) AS (SELECT * FROM M_TABLES)`) gets no types.
- **Item:** as for a workspace column. The detail is the type, when the entry has one, and the reference; after `<qualifier>.` the type and `<SCHEMA>.<NAME>`.
- The columns come from the catalog, so `hanasql.sql.workspaceIndex` = `false` does not turn them off.
- A workspace view that reads a system view has these columns and types, too (`workspace-index.md` §3.8). What the diagnostics take from them is in `type-rules.md` §6.4.

### 7.4 Hover

The card shows on the name part of `<schema>.<name>` (either part may be quoted):

````text
```hanasql
_SYS_STATISTICS.<VIEW> (
  <COLUMN> <TYPE>,  -- <unit>
  ...
)
```

_Embedded statistics service view | table | procedure_ · `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

**SAP HANA Cloud:** adds `SITE_ID`; has no `<COLUMN>`.      (only when the editions list other columns)
````

When the target platform set is `cloud` alone (§11.4), the card lists the Cloud columns and names the Platform differences. A procedure card is `CALL <schema>.<name>(<DIRECTION> <PARAM>, ...);` per documented call form, then `_<Library> procedure_` and the platform badges. A procedure without a parameter table says so.

**`SYS` objects.** The same card, with `SYS.<NAME>` in the code block and the kind line `_Monitoring view_` (a name starting with `M_`), `_System view_` or `_System table_` (`DUMMY`). A column without a type is listed by its name alone. More lines follow the platform badges:

- `**Deprecated.**` for a deprecated view, and `The guide lists no columns.` for one without columns;
- the entry's `note` (`DUMMY`);
- for a bare name, one line: `Public synonym of SYS.<NAME>; an object of this name in the current schema comes first.`;
- for `PUBLIC.<NAME>`, `Public synonym of SYS.<NAME>.`

With `cloud` alone, a `SYS` view without `cloudColumns` lists its columns with `VARCHAR(n)` shown as `NVARCHAR(n)`, the type SAP HANA Cloud gives that synonym (`SPEC_RULES.md` §C.3).

**Where the card shows.**

| Written | Card | Condition |
| :--- | :--- | :--- |
| `SYS.<name>`, `"SYS"."<name>"` | on the name part | always, like the other schemas; a built-in function or library of the same name keeps its own card (`SYS.` is followed by a call or `:`) |
| `PUBLIC.<name>` | on the name part | always |
| `<name>`, `"<name>"` alone | on the name | in a read position (§7.3), not before `(`, not a common table expression of the statement (`WITH <name> AS (...)`), no workspace object for the reference (`workspace-index.md` §3.2), and `hanasql.sql.systemObjects` = `all` |

The database reads a bare name in the current schema first and uses the public synonym only when that schema has no such object (the HDI Reference's _Synonyms_ topic warns against a local `DUMMY` synonym for this reason). The editor knows neither the current schema nor objects outside the workspace index, such as tables created by `.sql` scripts (`workspace-index.md` §8). So a card for a bare name is a guess, and says so in its last line. `SYS.` and `PUBLIC.` names are certain.

**Columns.** A column that §7.3 finds for a name, with or without a qualifier (`workspace-index.md` §6.4), also one that a query, a derived table or a table variable passes on:

````text
```hanasql
<COLUMN> <TYPE>  -- <unit>
```

_Column of `<SCHEMA>.<NAME>`_ · `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
````

The badges are the platforms whose list has the column, so a column of one edition shows which one. The view is the one that the reference stands for, also behind a synonym. A name that no reference has on the target platforms is looked up in all columns and all views; its card has the line of §11.5. There is no Go to Definition: no file defines the column.

**Synonyms.** The card of a workspace synonym that names a system view (§7.3) ends with the card of the view, in completion and hover. For a `PUBLIC` target it has the line of `PUBLIC.<NAME>`; for a view that no target platform has, the line of §11.5.

### 7.5 Signature help

Inside the parentheses of `<schema>.<name>(` for a cataloged procedure with parameters: one signature per call form, labelled `<schema>.<name>(IN DATA, IN PARAMETER, OUT RESULT, ...)`. Each parameter is `<DIRECTION> <NAME>` with the documentation `Input table`, `Output table`, `Input value`, .... The active parameter is the top-level comma count; the active signature is the first with enough parameters.

### 7.6 Setting `hanasql.sql.systemObjects`

| Value | Bare names (`FROM M_TABLES`) | `SYS.<name>`, `PUBLIC.<name>` |
| :--- | :--- | :--- |
| `all` (default) | card and completion as §7.3, §7.4 | card and completion |
| `qualified` | nothing from the `SYS` catalog, its columns included | card and completion |

`qualified` is for projects whose own names collide with system views (`USERS`, `SCHEMAS`, `TABLES`). No value turns the qualified forms or a workspace synonym for them off: they name the system object for certain. `DUMMY` follows the same rule as every other view. The setting is read on every request, so a change applies at once. `hanasql.sql.enableIntelliSense` = `false` turns off everything, as before.

### 7.7 Tests

`test/schema-objects.test.ts`: catalog counts per edition and schema, the `*_RESET` columns, deprecated entries, `DUMMY`, and the validator (typeless columns, a deprecated view without columns, `note`, unknown schemas). Completion after `SYS.` (merged with the libraries and functions), `PUBLIC.` and a bare prefix, the two-character threshold, the platform filter, deprecated items, and workspace objects that hide a system view. Hover on `SYS.`, `"SYS".`, `PUBLIC.` and bare names, the bare-name line, the `DUMMY` card, the Cloud `NVARCHAR` view, and the negative cases: column, alias and select-list positions, a table function call, a common table expression, comments and strings, a shadowing workspace object, and `qualified`.

`test/system-view-columns.test.ts`: the columns of §7.3 and §7.4 in completion and hover. Each way to write the name, in each clause and through `WITH` queries, derived tables and table variables; joins with a workspace table and with a view without columns; each target platform set; a column without a type and one with a unit; the index switched off. Negative: a workspace object and a `WITH` query of the same name, `qualified`, a view of another platform, a view without columns, a changed table, a table function, and no definition. Synonyms: each schema, a full name with `::`, a configuration file that names or replaces the target, a chain, a changed table, `qualified`, and the card; negative: a target without `schema`, with another schema, with `database`, `logical_schema` or `remote`, an unknown view, and a synonym without a target.

## 8. SQLScript Local Symbols: Rename, References, Definition, Highlight `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Variable Scope Nesting" (2.0 SPS 08)
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "CREATE PROCEDURE" § Syntax (`<proc_decl_list>`, `<proc_cursor>`, `<proc_condition>`, `<proc_if>`, `<proc_loop>`, `<proc_while>`, `<proc_for>`, `<proc_foreach>`)
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "FOR Loop" § Syntax, "Looping Over Result Sets" § Syntax, "Loop" § Syntax
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Referencing Variables", "Binding Table Variables", "Row-Type Variable" § Syntax
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "SELECT INTO with DEFAULT Values" § Syntax, "USING and INTO Clauses in DSQL"
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Anonymous Block" § Syntax, "CREATE FUNCTION" § Syntax (`<return_parameter_list>`)
> Source: SAP HANA Cloud, SAP HANA SQLScript Reference, "Variable Scope Nesting", "Referencing Variables", "USING and INTO Clauses in DSQL" (QRC 3/2026, same rules as the Platform topics)
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Introduction to SQL" § Identifiers and case sensitivity
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE TRIGGER Statement (Data Definition)" § Syntax Elements (`<transition_variable>`, `<transition_table>`), § Description; SAP HANA Cloud, SAP HANA Database SQL Reference Guide, the same topic (QRC 3/2026)
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "User-Defined Libraries" § Syntax (`<lib_var_decl>`), § Limitations, "Library Members" § Library Member Variable, § Resolving Unqualified Names; SAP HANA Cloud, SAP HANA SQLScript Reference, the same topics (QRC 3/2026)

### 8.1 Features

| VS Code feature | Provider | Result |
| :--- | :--- | :--- |
| Rename Symbol (F2) | `RenameProvider` (`prepareRename`, `provideRenameEdits`) | one `WorkspaceEdit`: on the current document for a local symbol (§8.4), on the files of the workspace for a parameter, a library member, a database object and a column (§8.10) |
| Find All References | `ReferenceProvider` | the definite occurrences of §8.3, with the declaration when `includeDeclaration` is set; the references of §8.10 for a parameter, a library member, a database object and a column |
| Go to Definition | `DefinitionProvider` | the declaring name token (§8.2) |
| Go to Type Definition | `TypeDefinitionProvider` | the table type, table or view that the declaration names (§8.11) |
| Document Highlight | `DocumentHighlightProvider` | the definite occurrences, kind `Write` or `Read` as in §8.3 |

- **Languages:** `hanasql`, `sql`, `hdbprocedure`, `hdbfunction`, `hdbtablefunction`, `hdbscalarfunction`, `hdbtrigger`, `hdblibrary` (from §1.1), gated by `hanasql.sql.enableIntelliSense`. Database objects: the languages of §8.10.
- **Where:** inside a routine with a SQLScript body (`CREATE PROCEDURE`, `CREATE FUNCTION`, `CREATE TRIGGER`, headerless HDI routines, `DO [(...)] BEGIN ... END`), and inside an `SQL FUNCTION` of any query (§8.2). A file may hold several routines, each with its own symbols. Outside a body, these features return nothing, except on the declaration of a library variable (§8.2).
- **Comments** never hold occurrences. Strings hold only the dynamic SQL placeholders of §8.3 row 11. The literals of an `EXEC` / `EXECUTE IMMEDIATE` expression are read in order as one SQL text, so a nested `''...''` literal may open in one literal and close in a later one (`'... WHERE c = ''' || :v || ''' AND d = :w'`: `:w` is a placeholder).

### 8.2 Symbols and scopes

Names compare normalized: an undelimited identifier upper-cased, a delimited one (`"..."`) as written. `lv_sum`, `LV_SUM` and `"LV_SUM"` are one name; `"lv_sum"` is another.

| Kind | Declared by | Scope |
| :--- | :--- | :--- |
| Parameter | `IN` / `OUT` / `INOUT <name>` in the routine header; `<name> <type>` in the `RETURNS` list of a scalar function; `(IN \| OUT) <name> <type> => <value>` of an anonymous block | the routine body |
| Header declaration | `<name> <type>;` between `AS` and `BEGIN` (`headerDeclaration` of `extractStatements`) | the routine body |
| Variable | `DECLARE <name> [, <name>]... [CONSTANT] <type \| ROW ... \| TABLE ... \| <type> ARRAY \| LIKE ...>` | the enclosing block |
| Cursor | `DECLARE CURSOR <name> [(<params>)] [{ WITH \| WITHOUT } HOLD] FOR <subquery>` | the enclosing block |
| Cursor parameter | `<param> <type>` in the parentheses of `DECLARE CURSOR <name>`, or of `DECLARE <name> CURSOR`, whose name is a variable (`type-rules.md` §26.3) and whose query is read like that of a cursor | that cursor's subquery |
| Condition | `DECLARE <name> CONDITION [FOR SQL_ERROR_CODE <n>]` | the enclosing block |
| Loop variable | `FOR <name> IN ... DO`, `FOR <name> AS <cursor> ... DO` | the loop, `DO` to `END FOR` (see below) |
| Implicit table variable | `<name> = <subquery>` (or another table expression: `CE_*`, `APPLY_FILTER`, `UNNEST`, `MAP_MERGE`, `:<table_variable>`) or a bare whole argument of `CALL` (an output table, `CALL p(:it_in, lt_out)`) or of the reducer of a `MAP_REDUCE` statement, with no visible declaration of `<name>`; the first binding is the definition, and its own value does not see it (`lt = SELECT * FROM lt` reads the table `LT`) | the routine body |
| Transition row or table | `{ OLD \| NEW } { ROW \| TABLE } [AS] <name>` in the `REFERENCING` clause of a trigger | the trigger body |
| Library variable | `{ PUBLIC \| PRIVATE } VARIABLE <name> [CONSTANT] <type> [<default>]` in a `LIBRARY` body | every member routine of the library |

**Blocks that open a scope:** `BEGIN ... END`; each branch of an `IF` (`THEN`, each `ELSEIF ... THEN`, `ELSE`, up to the next branch or `END IF`); `LOOP ... END LOOP`; `WHILE ... DO ... END WHILE`; `FOR ... DO ... END FOR`. The grammar places `<proc_decl_list>` at the start of each, so a declaration covers its whole block. The parameters, the transition rows and tables, the header declarations and the declarations of the outermost `BEGIN ... END` share one scope. A `FOR` loop opens two: the loop variable's, and inside it the scope of the loop body's declarations, so a `DECLARE` in the body hides the loop variable instead of clashing with it. An inner declaration hides an outer one of the same name until its block ends. A handler body (`DECLARE EXIT | CONTINUE HANDLER FOR ... <stmt>`) sees the declarations of the block that declares the handler.

**SQL embedded functions.** The block of an `SQL FUNCTION` (`sql-sqlscript.md` §4.1b) is part of the statement that holds the query: the statement ends at its own `;`, not at one of the block. The block is a function of its own, also in a query outside a routine, where §8.1 applies between its `SQL` and its `END`:

- It opens a scope with its parameters, the names of a scalar `RETURNS` list, the declarations of its `BEGIN ... END` and its implicit table variables. The blocks in it open scopes as in a routine.
- A name declared in it hides an outer one of the same name until the `END`. An `SQL FUNCTION` in the block opens a scope inside that of the block.
- The value after the `=>` of a parameter belongs to the scope around the query: in `(IN n INTEGER => :n)`, `:n` is the outer `n`.
- Only `:<name>` refers to a symbol from outside the block; a bare name does not. So `<name> = <query>` and `FOR <name> IN ...` in the block declare a name of their own when only the text around the block has one.
- The rules that read a routine body read the block, too (`type-rules.md` §1 item 6).
- No other text calls the block, so the rename of its parameter needs no confirmation (§8.4).

**Broken blocks.** While code is edited, a block may lack its head or its end. A `FOR` at the start of a statement opens its block also when the head does not read (`FOR i 1 .. 3 DO`, `FOR IN 1 .. 3 DO`); it declares the loop variable when the head has a name, and an `IN`, `AS` or `DO`. Without any of these, what follows the `FOR` is the body. A cursor at the place of `<cursor>` is read as one (§8.3 row 8), also when the `AS` is missing (`FOR r c DO`). `END IF`, `END FOR`, `END WHILE` and `END LOOP` close the innermost open block of their kind, together with the unclosed blocks in it. Where none of that kind is open, they close nothing, and the body goes on. A plain `END` in place of one of them is read as the end of a `BEGIN`, so it may end the body.

**Loop variable with the name of a visible symbol.** The variable of a range loop is the visible variable of that name: on SAP HANA 2.0 SPS 08 it keeps the last value after `END FOR`, and an assignment in the body changes it. The resolver therefore links the two: one symbol, renamed together. It does the same for the row variable of a cursor loop. Only when no symbol of that name is visible is the loop variable a symbol of its own. For a range loop, SAP HANA rejects that (`undeclaredLoops`, `type-rules.md` `HANA-LINT-405`), but hover, rename and completion work in the loop all the same.

**Transition rows and tables.** A row is read by its fields (`:new_row.id`), a table like a table variable (`FROM :new_tab`). Both have the columns of the trigger's table or view; completion, hover and definition after `:new_row.` take them from the workspace index (`workspace-index.md` §6.3), and the type model does, too (`type-rules.md` §6.2). The names `OLD` and `NEW` are allowed (`NEW ROW NEW`).

**Library variables.** The library has a scope of its own around its member routines, so the members share its variables. Other libraries and routines of the same file do not see them. The grammar puts the variables before the first member; one that follows a member (`HANA-SYN-028`) resolves all the same.

- A parameter, `DECLARE` variable or `FOR` loop variable of a member with the name of a library variable is a symbol of its own and hides it in its scope. The linking of loop variables above does not apply to library variables.
- Library variables have scalar types only. A query or table expression assigned to the name of one (`v = SELECT ...`) therefore declares an implicit table variable of the member. `v = :x` writes the library variable.
- `[<schema>.]<library or alias>:<member>` names a member of a library, also in the library itself and when a symbol of the member's name is visible. Neither its library nor its member is an occurrence: `u:maxval` does not read a local variable `maxval`, and `other:maxval` in a library does not read the library's own `maxval`. With the workspace index, §8.10 finds them.

### 8.3 Occurrences

A token is classified by the first row that matches. A bare name that resolves to no visible symbol is never an occurrence.

| # | Context | Form | Occurrence | Highlight |
| :-: | :--- | :--- | :--- | :--- |
| 1 | The declaring token of §8.2 | `DECLARE lv_x INT`, `IN iv_id INT` | definite (declaration) | `Write` |
| 2 | Variable reference, anywhere in the body | `:lv_x`, `:"Lv X"` | definite | `Read` |
| 3 | Table variable written through a reference | `INSERT INTO :lt`, `UPDATE :lt`, `DELETE FROM :lt`, `:lt.INSERT(...)`, `:lt.(c1).DELETE(...)` (`TABLE_VARIABLE_METHODS`) | definite | `Write` |
| 4 | Assignment target of an imperative statement | `lv_x = ...`, `lv_x := ...`, `la_arr[2] = ...`, `lr_row.c1 = ...`, `lt = SELECT ...` | definite | `Write` |
| 5 | `INTO` list | `SELECT ... INTO lv_a, lv_b ...`, `FETCH c INTO lv_a`, `EXEC '...' INTO lv_a` | definite | `Write` |
| 6 | Bare name in an imperative expression | `IF lv_x > 0`, `WHILE lv_i < 9`, `FOR i IN 1 .. lv_n`, the right side of a scalar assignment, `RETURN lv_x`, `SIGNAL ... SET MESSAGE_TEXT = lv_msg` | definite | `Read` |
| 7 | Bare whole argument of `CALL` or `EXEC ... USING`, or of the reducer of a `MAP_REDUCE` statement (*Statements* below) | `CALL p(lt_in, lv_out)`, `CALL p(x => lv_out)`, `MAP_REDUCE(..., p_reduce(x.id, x, lt_out));` | definite | `Write` |
| 8 | Cursor name | `OPEN c`, `FETCH c`, `CLOSE c`, `FOR r AS c`, `c::ISOPEN`, `UPDATE` / `DELETE ... WHERE CURRENT OF c` | definite | `Read` |
| 9 | Condition name | `DECLARE EXIT HANDLER FOR cond`, `SIGNAL cond`, `RESIGNAL cond` | definite | `Read` |
| 10 | Bare name inside a SQL statement (`SELECT`, `INSERT`, `UPDATE`, `DELETE`, `UPSERT`, `MERGE`, the subquery of a table assignment or a cursor), outside its `INTO` list | `WHERE id = lv_id` | **ambiguous**: a column of that name takes precedence, so it is usually a column | none |
| 11 | `:name` placeholder in a string literal of an `EXEC` / `EXECUTE IMMEDIATE` statement whose `USING` or `INTO` clause lists `name`, outside a nested `''...''` literal of the SQL | `EXEC 'SELECT :lv_x FROM DUMMY' INTO lv_y USING :lv_x` | **string**: `USING` / `INTO` bind placeholders by name | none |

Never an occurrence: a name after `.` (`t.lv_x`, `:lr_row.lv_x`: a column or row field), the library and the member of `lib:lv_x`, also with blanks around the `:` (`sql-sqlscript.md` §4.1b) unless a symbol named like the library is visible, the left side of `=>` (`CALL p(lv_x => :a)`: the callee's parameter), a column of a `ROW (...)` or `TABLE (...)` type or of the column list of `INSERT INTO <t> (...)`, `UPSERT <t> (...)`, `CREATE TABLE <t> (...)` or `WITH <q> (...) AS`, the column of `SET <column> = ...`, an alias (`AS x`, or a name right after an operand: `SELECT amount total`, `FROM orders o`, `COUNT(*) n`), a database object name (after `FROM`, `JOIN`, `UPDATE`, `UPSERT`, `INTO` of `INSERT`, `TABLE`, `CALL`, a name followed by `(` that is not a built-in function, and a user-defined type), a reserved keyword in its position, and anything in a comment. A table position that names a visible symbol (`FROM lt` with a table variable `lt`) is recorded apart, for `HANA-LINT-008` (`performance-rules.md`).

**Common table expressions.** `WITH <q> [(<columns>)] AS (<query>)` defines `<q>` for what follows it in the same query: the later queries of the clause and the main query, with their subqueries, up to the `)` or the statement end. There `<q>` hides a symbol of the name written without `:`, as a table (`FROM <q>`, `JOIN <q>`, `FROM t, <q>`) and before a `.` (`<q>.<column>`). So these and the defining name are never occurrences, and the table positions are not recorded for `HANA-LINT-008`. The query of `<q>` itself does not see it (`WITH lt AS (SELECT * FROM lt)` reads the table `LT`). `:<q>` is always the symbol, and a bare `<q>` elsewhere stays an occurrence of row 10.

**Statements.** A pragma at statement start (`@pushscope(...)`, `@popscope()`) has no `;` and is skipped. So is the label of a block or a loop (`load: BEGIN ... END load;`): it is no symbol, and the block opens a scope as without it. `SEQUENTIAL EXECUTION`, `PARALLEL EXECUTION` and `AUTONOMOUS TRANSACTION` after a `BEGIN`, that of the routine included, belong to the block. A statement that is only `<name> {. <name>} (<args>)` is a procedure call without `CALL`, read as `CALL`. `MAP_REDUCE(<input>, <mapper>(...) GROUP BY ... AS <alias>, <reducer>(...))`, with or without `WITH HINT (...)`, is no such call: its reducer is a procedure (`syntax-rules.md`, `HANA-SYN-041`), whose bare whole arguments are its output tables (row 7). The `<alias>` there is the group, never a variable, and a scalar variable is read (row 6), since the reducer has no scalar outputs. An index after a reference (`:arr[i]`, `:lt.c[i]`) is an imperative expression, also inside a SQL statement.

### 8.4 Rename

**`prepareRename`** returns the name's range, without the `:` prefix and the double quotes, and its text as the placeholder. It refuses with a message when the cursor is on:

| Cursor on | Message |
| :--- | :--- |
| an ambiguous occurrence (§8.3 row 10) | `'<name>' is read as a column here. Write ':<name>' to refer to the variable, then rename it.` |
| a name after `.`, or a column of a table type, that names no column of §8.10 (columns): a row field (`:lr_row.c1`), a column of a table variable or of a `TABLE (...)` declaration | `Row fields, and columns that no file of the workspace defines, can't be renamed.` |
| a table, view, procedure, function, synonym or schema name, while `hanasql.sql.workspaceIndex` is `false` | `Renaming database objects needs the workspace index.` With the index: §8.10 |
| a keyword, built-in function, type, literal, system variable (`::ROWCOUNT`), comment or string | `This element can't be renamed.` |
| a bare name with no visible declaration | `No declaration of '<name>' is visible here.` |

**New name.** An undelimited identifier (`^[A-Za-z_][A-Za-z0-9_#$]*$`) that has no reserved role in `sql-keywords.json` is written as typed. A name typed in double quotes is written quoted at every occurrence (`"New Name"`, `:"New Name"`). Anything else is refused: `'<text>' is not a valid SQLScript identifier. Put it in double quotes.`

**Conflicts.** The resolver runs again on the renamed text. The rename is refused when any occurrence of any symbol resolves to a different symbol than before:

| Cause | Message |
| :--- | :--- |
| a symbol of the new name is declared in the same scope | `'<new>' is already declared in this block.` |
| an inner scope declares the new name, so an occurrence of the renamed symbol would bind to it | `'<new>' is declared in an inner block and would hide the renamed symbol at line <n>.` |
| an outer symbol of the new name is used inside the renamed symbol's scope | `The renamed symbol would hide '<new>' at line <n>.` |
| a loop variable of the new name would become linked to the renamed symbol (§8.2) | `The loop variable '<new>' at line <n> would become the renamed variable.` |
| the new name changes how a statement parses (an unreserved keyword in that position, such as `DO` after `WHILE`), so an occurrence no longer resolves | `'<new>' would change how line <n> is read.` |

When several apply, the message is chosen in this order: same block, loop variable, inner block, hides an outer symbol, changes how a line is read. Within one cause, the first line wins. The loop variable row comes before the hiding rows because linking a loop variable also changes where its uses in the loop resolve.

**Edits.** Definite occurrences are replaced and keep their `:` prefix. The others are added with `WorkspaceEditEntryMetadata.needsConfirmation = true`, which opens the Refactor Preview:

| Edit | Annotation label |
| :--- | :--- |
| ambiguous occurrence (§8.3 row 10) | `May be a column with the same name (no ':' prefix)` |
| string placeholder (§8.3 row 11) | `Dynamic SQL placeholder` |
| the declaration of a parameter, when the callers are not updated: without the workspace index, or for a name in a `RETURNS` list; not for an `SQL FUNCTION` | `Changes the routine signature: callers that pass '<old> =>' are not updated` |
| the declaration of a `PUBLIC` library variable, without the workspace index | `Changes the public members of the library: references '<library>:<old>' are not updated` |

With the workspace index, the rename of a library variable is that of §8.10 (library members): it adds the references from other files and needs no confirmation for the declaration.

A rename whose edits are all definite is applied at once.

### 8.5 Example

```sql
CREATE PROCEDURE p_tally (IN iv_limit INT, OUT ov_sum INT) AS
BEGIN
  DECLARE lv_sum INT = 0;              -- (A) declaration
  DECLARE i INT;
  FOR i IN 1 .. :iv_limit DO           -- the variable i
    DECLARE lv_sum INT = 10;           -- (B) hides (A) inside the loop
    lv_sum = :lv_sum + :i;             -- (B) write, (B) read, i read
  END FOR;
  SELECT COUNT(*) INTO lv_sum          -- (A) write
    FROM orders WHERE lv_sum > 0;      -- ambiguous, probably the column ORDERS.LV_SUM
  ov_sum = :lv_sum;                    -- (A) read
END;
```

- Renaming (A) to `lv_total` edits its declaration, the `INTO` target and the `:lv_sum` that sets `ov_sum`. The `WHERE` occurrence waits for confirmation in the Refactor Preview, and the loop lines keep `lv_sum`.
- Renaming (A) to `i` is refused: the block already declares `i`.
- Renaming (B) to `i` is refused: (B) would hide the variable `i` at `:i`.
- Renaming (B) to `lv_total` edits only the two loop lines.

### 8.6 Implementation

- One resolver, pure TypeScript with no `vscode` import (`AGENTS.md` §3 rule 5), in `src/analyzer/sqlscript-symbols.ts`. `resolveSqlScriptSymbols(text)` returns the symbols (kind, name token, scope range, parent scope) and the classified occurrences of §8.3. It works on the `sql-lexical` tokens and the routine boundaries of `findProcedureHeaders`, and adds the block scopes of §8.2. It also lists the names declared twice in one scope (`duplicates`) and the assignment targets that name no visible symbol and get a value that is no table (`undeclaredWrites`), the reads of names that no symbol of the routine has (`undeclaredReads`), the range loops whose variable no visible symbol declares, with the place for its declaration (`undeclaredLoops`), and the condition names of `SIGNAL`, `RESIGNAL` and handler condition lists that name no visible symbol, with the conditions visible there (`undeclaredConditions`), for `type-rules.md` `HANA-LINT-404` – `406`; the later declaration still hides the earlier one for rename. `assignments` lists every assignment statement `<name> [ '[' <i> ']' ] { .<field> } (= | :=) <value>` with its target symbol, operator and value, for the kind check of `type-rules.md` §9. `cursorFlows` lists, for each body that uses cursors, its cursor statements with the blocks, branches, handlers and exits around them, in text order, for `type-rules.md` §26 and §27. These lists, the inserts and the calls include those of an `SQL FUNCTION`, each with that function as its `routine`; `sqlFunctions` lists the functions apart from `routines`.
- The queries on top of it (`prepareSqlScriptRename`, `renameSqlScriptSymbol`, `findSqlScriptReferences`, `findSqlScriptDefinition`, `findSqlScriptHighlights`) are pure too, in `src/analyzer/sqlscript-rename.ts`, and return offsets, edits and the messages of §8.4.
- The conflict check of §8.4 resolves only the outermost routine of the symbol again: the symbol is not visible outside it, and a new name cannot move its end, since the words that open or close a block are reserved. The whole text is resolved for a member of a library, which sees the library variables, and for a routine that does not read the same on its own (other occurrences, kinds or symbols). Edits, refusals and line numbers are the same either way. The routine's own symbol table is kept with that of the text, since the naming rules (`naming-conventions.md` §5) check the rename of every name they report.
- The providers live in `src/sql/providers.ts` next to completion and hover, and only map offsets to `vscode` ranges.
- `HANA-LINT-003` – `007` keep `countUses`: they over-count on purpose (`performance-rules.md` §4). Variable hover (§8.8) and variable completion (§8.9) use the resolver.
- `sqlScriptSymbolsAt(text, start, end)` returns the symbols visible at a reference that is still being typed, for §8.9. `extractSqlLocalVariables` finds names by patterns in the text before the cursor; it is only the fallback of §8.8 and §8.9.

### 8.7 Out of scope

- Table aliases: their hover and Go to Definition are in `workspace-index.md` §6.4 and §6.6, and they have no rename, references or highlight. Row fields, and the columns of table variables and `TABLE (...)` declarations. The columns of tables, views and table types: §8.10 (columns).
- Global session variables. References to a library variable from outside its library (`<library>:<variable>`) need the workspace index (§8.10).
- `HANA-LINT-003` – `007`, the naming conventions and `HANA-LINT-404` do not read transition rows and tables or library variables: an unused or repeated one is not reported.
- XSJS (`.xsjs`, `.xsjslib`): rename and references come from VS Code's TypeScript service, not from the XSJS formatter's virtual document, which gets syntax-only features (`xsjs-language-service.md` §1, §4.2).

### 8.8 Hover

Hover over any occurrence of §8.3 (the declaration, a `:name` reference, a bare name, an assignment target) shows its symbol, for every language of §8.1. It comes before the keyword, function and library hovers of §2, which never apply to an occurrence. Only the alias of a table comes before an ambiguous occurrence (`workspace-index.md` §6.4). A string placeholder (row 11) gets no hover. Where the resolver finds no occurrence, a `:name` falls back to `extractSqlLocalVariables`, so a routine it cannot read still gets the old card.

**Code block** (`hanasql`), one line. Each `<...>` part is the source text with runs of whitespace collapsed to one space, cut to 80 characters with `…`:

| Kind | Line |
| :--- | :--- |
| Parameter | `(IN \| OUT \| INOUT) :<name> <type> [DEFAULT <value>]`; `(RETURNS) :<name> <type>` for a scalar function's `RETURNS` list; `=> <value>` instead of `DEFAULT` for an anonymous block |
| Header declaration, variable | `(DECLARE) :<name> [CONSTANT] <type> [DEFAULT \| = \| := <value>]` |
| Cursor | `(CURSOR) <name> [(<params>)] FOR <subquery>` |
| Cursor parameter | `(CURSOR PARAMETER) :<name> <type>` |
| Condition | `(CONDITION) <name> [FOR SQL_ERROR_CODE <n>]` |
| Loop variable | `(FOR) :<name> IN [REVERSE] <from> .. <to>`, `(FOR) :<name> AS <cursor> [(<args>)]` |
| Implicit table variable | `(TABLE VARIABLE) :<name> = <value>` for an assignment; `(TABLE VARIABLE) :<name>` for a `CALL` output, with the line *Bound by* `<call>` *at line &lt;n&gt;.* |
| Transition row or table | `(OLD \| NEW ROW \| TABLE) :<name> ON <table>`, such as `(NEW ROW) :new_row ON orders` |
| Library variable | `(PUBLIC \| PRIVATE VARIABLE) :<name> [CONSTANT] <type> [DEFAULT \| = \| := <value>]` |

Cursors and conditions are written without `:`, because the code names them without it. A loop variable linked to a visible symbol (§8.2) is that symbol, so its card is the symbol's.

**Lines under the code block**, in this order:

1. On an ambiguous occurrence (§8.3 row 10): *In a SQL statement a column named* `<name>` *takes precedence. Write* `:<name>` *to read the variable.*
2. For a symbol that is not `CONSTANT`: the latest definite write before the hovered token, in text order, when it is not the declaration. An assignment (row 4) shows *Last assignment above, line &lt;n&gt;:* followed by the statement in code, without its `;`. The other writes show *Last write above, line &lt;n&gt;:* followed by `<what>`, where `<what>` is `SELECT ... INTO` or `FETCH ... INTO` or `EXEC ... INTO` (row 5), `a table variable operation` (row 3), `an argument of CALL` or `an argument of EXEC ... USING` or `an output of MAP_REDUCE` (row 7), or `the FOR loop` (a linked loop variable). Text order is not control flow: the line says "above", and a write in a loop or branch counts as well. Only writes of the routine that holds the hovered token count: another member that writes a library variable may run later, or never.

### 8.9 Completion

After `:` in a routine body, completion offers the symbols of §8.2 that the resolver finds visible at the cursor. So it offers exactly the names that hover, rename and references resolve there.

**Which symbols:**

- The innermost declaration of each name. An outer one of the same name is hidden and not offered.
- No conditions, and cursors only after `ROW LIKE` (`DECLARE lr ROW LIKE :cur`): elsewhere the code names both without `:`. One that hides a variable hides it here, too.
- Only names declared before the cursor, and the variables of the library in its member routines. A declaration whose block has ended, and one of another routine, is not visible.
- Not the name that the statement at the cursor declares: the variable in its own initial value (`DECLARE lv_a INT = :`), the table variable in its own query (`lt = SELECT * FROM :`), the loop variable in its own range, and an output table in the other arguments of its `CALL`. The parameters of a cursor are offered in the cursor's subquery.

**Incomplete text.** The statement at the cursor is usually incomplete, and the body may have no `END`. The resolver therefore reads the text with a complete reference in place of the typed one, and notes the visible names when it comes to that reference. It reads a body from the start, so nothing in the body after the cursor changes the result. It starts at the last `CREATE [OR REPLACE] { PROCEDURE | FUNCTION | TRIGGER | LIBRARY }` before the cursor, so an unclosed body above does not swallow the routine at the cursor.

**Candidates:**

| Part | Content |
| :--- | :--- |
| Label | `:<name>`, as the declaration writes the name, with the double quotes of a delimited one (`:"Total"`) |
| Inserted text | the name after the `:` already typed, with its double quotes |
| Detail | the mode or kind and the type: `IN INT`, `DECLARE CONSTANT DECIMAL(5, 2)`, `FOR`, `TABLE VARIABLE`, `NEW ROW ON orders` |
| Documentation | the code block of the hover card (§8.8), and its *Bound by* line for the output of a `CALL`. No note on the last write |

The typed text filters by prefix without letter case, and a delimited name matches without its quotes (`:to` finds `:"Total"`). After `:"` only the delimited names are offered, and a closing `"` right after the cursor is replaced.

**Fallback.** Where the resolver reads no reference at the cursor, the names come from `extractSqlLocalVariables`. That is a fragment, a header that does not parse, a body without `BEGIN`, a body in another language such as GraphScript, a place of a routine that takes no variable (`DECLARE lv_a :`), and the text after a plain `END` that ends the body too early (§8.2 broken blocks).

### 8.10 Database Objects: References and Rename

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Introduction to SQL" § Identifiers and case sensitivity
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "CALL" § Syntax (named parameters)
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Library Members" § Syntax, § Access Mode, § Resolving Unqualified Names; "Library Member Functions and Variables" § Syntax; SAP HANA Cloud, SAP HANA SQLScript Reference, the same topics (QRC 3/2026)
> Source: SAP HANA Developer Guide, "SAP HANA Repository Packages and Namespaces" § Package Naming Conventions
> Source: SAP HANA Developer Guide, "OData Service Definition Language Syntax (XS Advanced)" § Syntax, § conditions 3; "OData Service Definitions"; "Custom Exits for OData Write Requests"
> Source: SAP HANA XS Advanced Migration Guide, "Migrated XS JavaScript (JS) Objects" § XS Odata Files
> Source: SAP HANA Developer Guide, "Table-Import Configuration-File Syntax" § table, § schema
> Source: SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "Analytic Privileges (.hdbanalyticprivilege)", "Flowgraph (.hdbflowgraph)" § Example Artifact Code
> Source: `.hdbflowgraph` files of SAP-archive/hana-xsa-live-reporting on GitHub (`artifacts/hdbflowgraph.md`)
> Source: `.analyticprivilege` files and schema types of SAP-archive repositories on GitHub (`artifacts/analytic-privileges.md` §5.2)
> Source: SAP HANA Cloud, SAP HANA Database Modeling Guide for SAP Business Application Studio, "Rename Calculation Views", "Create Snapshots"
> Source: SAP HANA Modeling Guide for SAP Web IDE for SAP HANA, "Rename and Refactor Calculation Views"
> Source: SAP HANA Performance Guide for Developers, "Creating Snapshots of Queries on Calculation Views", "Avoid Long Build Times for Calculation Views"
> Source: SAP-samples/hana-cloud-learning @ 5777313d3045 and SAP-samples/hana-shine-xsa @ 0cfd539e629e (GitHub): the names that their `.hdbcalculationview` files write

Find All References and Rename for the objects of the workspace schema index (`workspace-index.md` §1.1), gated by `hanasql.sql.enableIntelliSense` and `hanasql.sql.workspaceIndex`. A local symbol under the cursor comes first.

Go to Definition, hover and completion read the same names in the artifact files of the language table below (CDS, calculation, attribute and analytic views, synonyms and configurations, grants, roles, OData services, table imports, analytic privileges): a name there goes to, and shows, the objects that this section matches it to, and completion offers names where this section reads one (`workspace-index.md` §6.12).

**Scan.** The index records definitions, not references. Both features read the files on demand: every file of the languages below that discovery finds (`workspace-index.md` §4.1), with the text of the editor for an open document. A document that shows a copy of a file (`workspace-index.md` §4.2) is not read, and neither is an open document without unsaved changes whose file was deleted: an edit would write the file again. A file whose text does not contain the name, in any letter case, is not parsed. A running index build ends first, and open documents are indexed as they are now.

| Language | Names read |
| :--- | :--- |
| the SQL languages of §1.1 | the object positions of `grammars/sql-sqlscript.md` §3.4.7 and the table types of declarations; `LIKE <table>.<column>`; calls of functions; `<library>:<member>`; the name after an object kind (`DROP TABLE <name>`, `ALTER VIEW <name>`, `COMMENT ON TABLE <name>`) and after `ON` (`GRANT EXECUTE ON <name>`, `STRUCTURED PRIVILEGE ... ON <name>`); any other name with a `::`; a qualifier of a column (`orders.id`) when the statement reads the table by this name without an alias |
| string literals in them | the same names, when the string reads as SQL, or is part of an `EXEC` / `EXECUTE IMMEDIATE` statement or of a concatenation. One level: no string in a string |
| `hdbview`, `hdbsequence`, Classic `[XSC]` | the SQL of `query` and `reset_by`; the names of `depends_on`, `depends_on_table`, `depends_on_view` |
| `hdbcds`, `hdbdd` | `using`, `from`, `join`, the target of an association, `via entity`, `extend`, the types of elements and `type of`; the name of a source without an alias before an element (`Orders.id`) |
| `hdbsynonym`, `hdbpublicsynonym`, `hdbsynonymconfig`, `hdbprojectionviewconfig` | `target.object` of a target in this database (`workspace-index.md` §3.3); in the configurations also the key, which names the synonym or the view |
| `hdbvirtualtableconfig`, `hdbvirtualfunctionconfig`, `hdbvirtualprocedureconfig` | the key |
| `hdbrole` | JSON: `name` of `object_privileges` without `pattern_mode`. Classic `[XSC]`: `catalog sql object "<schema>"."<name>"`; `sql object <package>:<file>.<suffix>`, which names a file |
| `hdbgrants`, `hdbrevokes` | `name` of `object_privileges`, with its `schema` |
| `calculationview`, `hdbcalculationview` | the object of each data source, the `associatedObjectUri` of each shared dimension of a star join, the `resourceUri` that a parameter is derived from, and that of the parameters which a view passes on (`artifacts/calculationview-schema.md` §8.3); the names in the SQL of the file: snapshot queries and the script of a script-based view `[XSC]` (`artifacts/calculationview-schema.md` §8.6) |
| `attributeview`, `analyticview` `[XSC]` | the tables of the data foundation wherever the file names them: `table`, both sides of a join and the mapping of each column; the attribute views of an analytic view, joined and in the filter of a restricted measure (`artifacts/xsc-modeled-views.md` §2.3) |
| `xsjs`, `xsjslib` `[XSC]` `[XSA]` | the names of the string literals that read as SQL, and the object strings of the XSDS calls (`xsjs-language-service.md` §9.5, §9.6) |
| `xsodata` `[XSC]` `[XSA]` | the object of each entity set and the link table after `over`, in the forms of `grammars/xsodata.md` §5: `"<schema>"."<name>"`, `"<name>"`, `"<package>::<name>"`, and `"<package>/<file>.<suffix>"`, which names a file (file name, below); the procedure after `using`, that of `metadata using` included, and after an event type of `events`, not an XSJS exit (`"<package>:<file>.xsjslib::<function>"`). A `"<package>/<name>"` without a suffix is no form of the grammar and is not read |
| `hdbtabledata` `[XSA]` `[HDI]` `[CLOUD]` | `target_table` of each entry of `imports`, as `tabledata-rules.md` §2.2 reads it: a value with a `"` as a SQL name; not an empty value or one that starts with `#` |
| `hdbti` `[XSC]` | in each `{ ... }` entry: `table` with the `schema` of the entry, `hdbtable`, `cdstable` |
| `hdbanalyticprivilege` `[XSA]` `[HDI]` `[CLOUD]` | the text of each `modelUri` (`artifacts/analytic-privileges.md` §5.1): the name of a calculation view, `<package>::<view>`. Only calculation views are secured models. Not with `useWildCards="true"`: the text is a pattern that matches names, no name. The names in the SQL of `whereSql` |
| `analyticprivilege` `[XSC]` | the text of each `modelUri`, `originInformationModelUri` and `dimensionUri` (`artifacts/analytic-privileges.md` §5.2): the repository path of a calculation, attribute or analytic view, `/<package>/calculationviews/<view>`. The names in the SQL of `whereSql` |
| `hdbflowgraph` | of each `nodes` element without `authoringSchemaName`: `catalogObjectName`, and `procedureName`, whose edit needs confirmation (`artifacts/hdbflowgraph.md` §2). Not the `name` of a node, an input or an output, which is local to the file |

**Matching.** A name refers to the object when it matches by the rules of `workspace-index.md` §3.2. It is **definite** when it matches no other object. Otherwise, and in these cases, it only **may be** the object:

| Case | Annotation label in the Refactor Preview |
| :--- | :--- |
| the name matches an object of another file, too | `Another object of the workspace has this name` |
| a script creates an object of the name itself, and the renamed one is in another file: its definition there and the names in the script | `This script creates its own '<name>'` |
| a name in a string literal | `Dynamic SQL string` |
| an entry of `hdbgrants` / `hdbrevokes` without `schema` | `The schema comes from the grantor service` |
| `procedureName` of a flowgraph | `The form of a procedure name in a flowgraph is not certain` |
| a name in a position that is not certain to take an object | `May be another element with the same name` |

An object of a script that has an artifact of the same name is meant only in its own file (`workspace-index.md` §3.2).

**Find All References** lists the definite references and those that may be the object, without the last row of the table, and the definition when `includeDeclaration` is set. A definition in a document that the index does not hold, such as the old side of a diff, stands for the objects of its name. On a name that matches several objects, it lists the references of all. A reference to a synonym is a reference to the synonym, not to its target.

**`prepareRename`** returns the range of the object name: the part after the last `::`, without the double quotes, and for a CDS object the last step (`Item` of `"app::ctx.Item"`). Namespace, schema and contexts stay. It refuses:

| Cursor on | Message |
| :--- | :--- |
| a name that no object of the index has | `No file of the workspace defines '<name>'.` |
| a name that several objects have | `'<name>' may be one of several objects: <paths>. Rename it where it is defined.` |
| an attribute or analytic view `[XSC]` | `Attribute views can't be renamed yet.`, `Analytic views can't be renamed yet.` |

Outside a routine body, a position that names no object and no parameter is refused as well. Without the refusal, VS Code would offer the word at the cursor and then find nothing to rename (`No result`). The same rows apply while `hanasql.sql.workspaceIndex` is `false`, and in the files of §8.10 that have no routine body:

| Cursor on | Message |
| :--- | :--- |
| the name of a column in its definition: a column of a SQL table, table type or view, and that name elsewhere in the statement that defines the object (`PRIMARY KEY (<column>)`, the columns of an index); an element of a CDS entity or view; `name` of an entry of `table.columns` and the entries of `table.primaryKey.pkcolumns` and of `indexColumns` in a Classic `.hdbtable` or `.hdbstructure` `[XSC]`; a column name of table data, a table import or an OData service (columns, below); while `hanasql.sql.workspaceIndex` is `false` | `Renaming columns needs the workspace index.` With the index: columns, below |
| a column in a SQL statement that hover and Go to Definition resolve (`workspace-index.md` §6.4) and no file of the workspace defines: of a `WITH` query or a derived table that shows no column of an object, of a table variable; a column name of table data, a table import or an OData service whose object has no such column in the index | `Row fields, and columns that no file of the workspace defines, can't be renamed.` |
| a table, view, procedure, function, synonym or schema name, while `hanasql.sql.workspaceIndex` is `false` | `Renaming database objects needs the workspace index.` |
| anything else: a property or a value of a Classic file (`nullable`, `sqlType`, `VARCHAR`), a keyword, a type, a literal, a comment, a name that matches no column and no object | `This element can't be renamed.` |

**New name.** It is read as the name under the cursor is written. On an undelimited SQL name, §8.4 applies: `order_head` is `ORDER_HEAD`. On any other name (double-quoted, JSON, CDS) the text is the name, and an undelimited SQL reference to the object gets double quotes when the name needs them. A name in double quotes is always taken as it stands. Each edit keeps the form of its place: the quotes, the namespace as written, the escapes of JSON, of a Classic value and of a string literal.

| Refused | Message |
| :--- | :--- |
| a name with `::`, or with `.` for a CDS object | `'<new>' can't contain '::'.`, `'<new>' can't contain '.'.` |
| a name for a calculation view with another character than letters, digits, `_`, `-` and spaces `[XSA]` `[HDI]` `[CLOUD]` | `'<new>' can't name a calculation view: only letters, digits, '_', '-' and spaces are allowed.` |
| an artifact of the index has the new name, with the same namespace and schema | `'<new>' is already defined in <path>.` |
| the file is renamed too, and the name is no file name (`naming-rules.md` `HANA-LINT-301` fix 2), or the folder has such a file | `'<new>' can't be a file name, and <path> is named after the object.`, `'<file>' already exists.` |
| the file name is the only definition of the object, and the file can't get the new name because of its letter case (file name, below) | `The file system doesn't tell '<new>' from '<kept>', and <path> is named after the object.` |
| after the edits, a definite reference does not read as the new name (a `WITH` query or an alias has it), or another name reads as the object | `'<new>' would change how line <n> of <path> is read.` |

**Edits.** The definition, the definite references, and with confirmation (`needsConfirmation`) the ones that may be the object. A rename without the latter is applied at once; the rename box offers the Refactor Preview for it.

**File name.** The file is renamed with its object when it is named after it:

- A Classic object without a name of its own (`workspace-index.md` §2.5): the file name is the only definition. The package stays the folder.
- An artifact whose base name is the object's name, also in another letter case: an artifact with one object, or a CDS file whose outermost definition is the object. A lower-case file name stays lower case for an upper-case object. So a Classic routine keeps the name of its file (`HANA-LINT-301`).
- Never a script (`.sql`).

A renamed file changes the entries that name it: `sql object <package>:<file>.<suffix>` of a Classic role, and `"<package>/<file>.<suffix>"` of an OData service. Such an entry names the objects of the file: Find All References lists it, and both features start on it for an object that the file is named after.

**Calculation views.** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` The definition is the `id` of `<Calculation:scenario>`, and the file is named after the view (`workspace-index.md` §2.11):

| View | `id` | References |
| :--- | :--- | :--- |
| of the repository `[XSC]`, which its file names | the whole value becomes the new name, also when it was not the name of the file | `"_SYS_BIC"."<package>/<view>"`, `/<package>/calculationviews/<view>`, and the entries that name the file |
| of an HDI container `[XSA]` `[HDI]` `[CLOUD]` | the part after the `::` | `"<namespace>::<view>"` |

A calculation view creates further objects, whose names start with its own: `<view>/<column>/hier/<column>` for a hierarchy, `<view>/<query>/SNAP/SNAPSHOT` for the table of a snapshot, and `<view>/<query>/SNAP/SNAPSHOT/INSERT` and the like for its procedures. They get their names from the view when it is deployed or activated. So a name whose part before the first `/` (of the repository: before the second one, after the package) is a view of a modeler names that view: Find All References lists it, both features start on that part, and a rename changes the part and keeps the rest. A name that an object of the index has as a whole names this object.

```sql
CALL "acme.shop::STOCK/Query_1/SNAP/SNAPSHOT/INSERT"();
-- after the rename of STOCK to STOCK_NOW
CALL "acme.shop::STOCK_NOW/Query_1/SNAP/SNAPSHOT/INSERT"();
```

| Point | Decision |
| :--- | :--- |
| Names inside a view that only look like a view's | Stay: the `id` of a data source, `node` of the inputs, `dataSource` and `columnObjectName` of the mappings that refer to this `id`, and the names of shapes. They are local to the file and agree with each other, not with the object. The same holds for the data source of a renamed table. |
| Descriptions, the `id` of a hierarchy or a snapshot query, `generatedSnapshotView` | Stay: texts and names of their own, also when they repeat the name of the view. |
| `resourceUri` of a passed parameter, as some modelers write it: `/undefined/calculationviews/<namespace>::<view>`, `undefined::<view>` | The first follows: its end is the whole name of the view. The second stays: its namespace is not that of a view. |
| Characters of a new name | Those that the guide of SAP HANA Cloud allows. The guides of SAP HANA Platform state none for `.hdbcalculationview`, and get the same rule. A view of the repository only needs a valid file name. |

**OData entity sets.** An entity without `as "<name>"` names its entity set after its object: the name after the last `::`, the catalog name, or the base name of the file. The clients of the service and its associations use that name. So a rename that changes the object of such an entity, or the file that it names, also adds `as "<old name>"` after the object, and the service keeps its entity set. An entity with `as` keeps it as it is.

```text
service { "acme.shop::ORDERS"; "acme.shop::ITEMS" as "Items"; }
// after the rename of ORDERS to SALES, and of ITEMS to LINES
service { "acme.shop::SALES" as "ORDERS"; "acme.shop::LINES" as "Items"; }
```

**Letter case of a file name.** On a file system that ignores letter case, VS Code gives a file the letter case that it has seen for the name before. `CARTS.hdbtable` can't become `carts.hdbtable`, and neither can `X.hdbtable` once VS Code has seen a `CARTS.hdbtable` in the folder, even when that file is gone. It has seen the files that it opened, created, renamed or deleted, and the new names of renames that were only previewed; not those that other programs changed. An object that its file names is then not renamed (message above), since its references would not match. The file of any other object keeps the letter case that VS Code gives it, which still counts as the object's name. Fix 2 of `HANA-LINT-301` (`naming-rules.md`) is refused with the same message. Files that were opened and closed before the extension started are not known here.

**Files renamed or moved in VS Code.** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` The reverse of the file name rule: when a file or folder is renamed or moved in the Explorer, the names that follow from its place are changed with it. Setting `hanasql.sql.updateReferencesOnFileRename` (default `true`), which also needs the two settings above.

| What the file gives a name to | Edits |
| :--- | :--- |
| a Classic table, structure, view or sequence, which its file names (`workspace-index.md` §2.5): the base name is the name, the folder the package | those of Rename Symbol, with the new name, the new package, or both |
| any file that an entry names: `sql object <package>:<file>.<suffix>` of a Classic role, `"<package>/<file>.<suffix>"` of an OData service | the entry, with the new package, base name and suffix |
| a calculation view of the repository `[XSC]`: the base name is the name, the folder the package | the same, and the `id` when the base name changes (moved calculation views, below) |
| a calculation view of an HDI container `[XSA]` `[HDI]` `[CLOUD]` whose file is named after it | those of Rename Symbol when the base name changes (moved calculation views, below) |
| any other artifact whose text writes the name of its object (a routine, a CDS file, any other HDI artifact) | none for the object: it keeps its name. `HANA-LINT-301` reports a routine that is no longer named like its file |
| an attribute or analytic view `[XSC]` | none for the view: Rename Symbol does not rename it either. Entries that name the file follow |

**New package.** The package that a reference writes leads to the folder of its root: the old folder without the package's own folders. The new package is the path from there to the new folder.

| New folder | New package |
| :--- | :--- |
| below that root, in the same workspace folder | the path from the root: `src/demo/sales` to `src/demo/archive` makes `demo.sales` `demo.archive` |
| elsewhere, and its path still ends in the written package (the folder above the packages was renamed, a module was moved) | the written one: no edit |
| elsewhere | the package of the folder by `workspace-index.md` §3.2 (Package of a file), with confirmation: `The package of the new folder is not certain` |

An OData entity without `as` gets one when the base name changes (OData entity sets, above), not when only the package does: its entity set has the same name as before. In CDS the namespace and the name are edited each where they are written, so a name that a `using` declaration brought in changes with the base name alone.

**Moved calculation views.** The modeling tools of SAP HANA rename a view from its file: the `id` changes with the file name, also when the user keeps the references as they are. So a calculation view follows its file, unlike the other artifacts that write their name:

| Point | Rule |
| :--- | :--- |
| `id`, of the repository `[XSC]` | the whole value becomes the new base name, also when it was not the name of the file. It has no package, so a move alone leaves it |
| `id`, of a container | the part after the `::` becomes the new base name. Only for a file that is named after its view (file name, above); any other file has a name of its own, and the view keeps its name |
| Lower-case file of an upper-case view of a container (`cv_sales` for `CV_SALES`) | a new lower-case name gives an upper-case one, the reverse of the file name rule. A name with a capital letter is taken as typed |
| References | those of Rename Symbol, with its confirmations, also of the further objects of the view (`<view>/<column>/hier/<column>`) |
| New package `[XSC]` | in each form where it is written: `"_SYS_BIC"."<package>/<view>"`, `/<package>/calculationviews/<view>`. An OData entity over the first form is named after the whole catalog name, so it gets `as` for a new package, too |
| A view of a container in another folder | keeps its namespace, like every other HDI artifact: the `id` writes it, and the `.hdinamespace` files say which one a folder needs. A move with a new name changes the name alone |
| The file gets another suffix | a view of a container also follows from `.calculationview` to `.hdbcalculationview` and back. A view of the repository is no longer one under another suffix: no edits |

```text
demo/sales/CV_ORDERS.calculationview moved to demo/archive/CV_OLD.calculationview
id="CV_ORDERS"                                 id="CV_OLD"
"_SYS_BIC"."demo.sales/CV_ORDERS"              "_SYS_BIC"."demo.archive/CV_OLD"
/demo.sales/calculationviews/CV_ORDERS         /demo.archive/calculationviews/CV_OLD
```

**Several files.** A renamed or moved folder counts as each file below it that discovery finds (`workspace-index.md` §4.1), and all files of one operation make one edit. A reference that two moved files match gets the name that both have after the move. When these differ, it gets that of the first file in file order, with confirmation (`Another object of the workspace has this name`). The other cases that need confirmation are those of the table above.

**No edits.** The rename of the file always goes through. The references of an object are left as they are, and a warning says so when there are any. The `id` of a calculation view stays with them for the first three causes, so that a view of a container is still found by its old name, and the warning comes also without a reference:

| Cause | Reason in the warning |
| :--- | :--- |
| the new base name has a `::` | `'<new>' can't contain '::'.` |
| the new base name of a calculation view of a container has a character that Rename Symbol refuses (new name, above) | `'<new>' can't name a calculation view: only letters, digits, '_', '-' and spaces are allowed.` |
| an artifact that stays where it is, or another moved one, has the new name with the same package and schema | `'<new>' is already defined in <path>.` |
| the new folder is no package: it is the package root, or a folder on the way has a `.` in its name | `The folder of <path> is not a package.` |

```text
References to 'demo.sales::ORDERS' keep the old name. 'SALES' is already defined in src/demo/sales/SALES.hdbview.
References to 'demo.sales::A', 'demo.sales::B', 'demo.sales::C' and 2 more keep the old names. The folder of src/A.hdbtable is not a package.
The calculation view 'app::CV_ORDERS' and its references keep the old name. 'CV_SALES' is already defined in src/CV_SALES.hdbcalculationview.
```

No edits and no warning: a file that leaves the workspace folders or goes to an excluded folder, a file that gets a suffix the extension does not know (`ORDERS.hdbtable.bak`), a Classic object whose file gets the suffix of another kind of artifact, and a rename that is undone, which also undoes the edits.

| Point | Decision |
| :--- | :--- |
| When to ask | VS Code asks before it makes the edits of an extension with the rename of a file: `OK`, `Show Preview` or `Skip Changes`, and offers not to ask again. An edit that needs confirmation always opens the Refactor Preview. So the setting only turns the edits on or off, and the extension does not ask a second time. |
| Undo | The edits are part of the rename: one undo reverts both. |
| Changed files | VS Code opens them with unsaved changes, as after any refactoring of an extension. |
| Letter case | No refusal, unlike Rename Symbol: a rename in the Explorer gives the file the letter case that was typed, also on a file system that ignores it, and the references get the same. |
| Renames that the extension makes | Rename Symbol and the QuickFixes of `naming-rules.md` rename a file as part of their own edits: these are not computed again. The rename of a file is their own when one of the texts has some of its edits and no other change (the Refactor Preview may leave edits out), or within 2 seconds after the edit was given: the command `vscode.executeDocumentRenameProvider` puts the rename of the file before the text edits. |
| Which files are read | Those that mention the base name of a moved file; for a folder with more files than folders, those that mention the last folder of a package, which every reference writes, and always those that mention a view of a container, whose references need not write a folder. A calculation view whose `id` changes is read itself. For files that name no object, the Classic roles and OData services alone. |

**Parameters.** The rename of a parameter of a procedure, function or library member also updates the label of the callers that pass it by name (`CALL p(<param> => ...)`, `FROM tf(<param> => ...)`, `f(<param> => ...)`, `<library or alias>:<member>(<param> => ...)`), in the same file and in others, also through a synonym. Rename and Find All References start from such a label, too. A caller whose routine only may be the one, by the table above, needs confirmation. The new name follows §8.4 for the routine. A member is called as below (library members).

**Library members.** The procedures, functions and variables of a library have their own Find All References and Rename. They start on:

- the name in the member's header (`PUBLIC PROCEDURE <member>`) or declaration (`PUBLIC VARIABLE <variable>`);
- the member part, after the `:`, of `[<schema>.]<library>:<member>` and of `<alias>:<member>` (`USING <library> AS <alias>`), in any file and in strings, also through a synonym of the library. The part before the `:` names the library (above);
- a library variable in its own library (§8.2);
- a call of a member by another member of its library, without the library's name. Inside a library, an unqualified name looks for the members defined before the routine that holds it, and only then in the schema. So a call of a member defined later, or of the routine itself, names a procedure or function of the schema, and is matched as an object. A call in dynamic SQL runs outside the library, and is an object, too.

A member of another library, and a name that no member or variable of the library has, is none of them. `PUBLIC` and `PRIVATE` members are found alike: a reference to a `PRIVATE` member from outside its library does not deploy, but it names the member.

**References:** the declaration, the uses of a variable in its library (§8.3), the calls inside the library, and each `<library>:<member>` whose library matches by the table above, with that table's confirmation label. On a `<library>:<member>` whose library several objects have, `prepareRename` refuses with the message `several` of its table.

**Rename.** The new name follows §8.4. Each edit changes the member name and keeps the library name or alias. A variable is renamed in its library as §8.4 does it, with the conflicts of §8.4. Refused:

| Cause | Message |
| :--- | :--- |
| another member or variable of the library has the new name | `The library already has a member '<new>'.` |
| an unqualified call with the new name, in a member defined after the renamed one, would call it | `'<new>' would change how line <n> of <path> is read.` |

**Columns.** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE TABLE Statement (Data Definition)" § Syntax, "ALTER TABLE Statement (Data Definition)" § Syntax, "CREATE INDEX Statement (Data Definition)" § Syntax, "COMMENT ON Statement (Data Definition)" § Syntax, "RENAME COLUMN Statement (Data Definition)" § Syntax
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE VIEW Statement (Data Definition)" § Syntax, "SELECT Statement (Data Manipulation)" § `<select_list>`, § `<with_clause>`
> Source: SAP HANA Core Data Services (CDS) Reference, "CDS Associations", "CDS Association Syntax Options", "CDS User-Defined Data Types", "CDS Entity Syntax Options", "CDS View Syntax Options"
> Source: SAP HANA HDBTable Syntax Reference, "Table Configuration Syntax", "Reusable Table Structures"
> Source: SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "Table Data (.hdbtabledata)" § column_mappings, § import_settings, § [in|ex]clude_filter, § source_data
> Source: SAP HANA Developer Guide, "Table-Import Configuration-File Syntax" § keys, § useHeaderNames
> Source: SAP HANA Developer Guide, "OData Service Definition Language Syntax (XS Advanced)" § Syntax, § conditions 6; "OData Property Projection"; "OData Key Specification"; "OData Associations"; "OData Aggregation"; "OData ETag Support"; "OData Service-Definition Type Mapping"
> Source: SAP HANA Cloud, SAP HANA Database Modeling Guide for SAP Business Application Studio, "Rename Columns and Input Parameters in Calculation Views", "Where-Used Functionality"

The columns of the tables, views and table types of the index, the elements of CDS entities, types and views, and the columns of calculation views and of their nodes have their own Find All References and Rename. Not the columns of attribute and analytic views, of system views, of table variables and of `TABLE (...)` declarations, and no row fields.

A column is named, one name at a time, by:

| Language | Definition | Names that read or write it |
| :--- | :--- | :--- |
| SQL and SQLScript | the column in the column list of the table or table type; the select item, its alias, or the entry of the column list of a view | the names of `workspace-index.md` §6.4 that hover and Go to Definition resolve to the column, qualified or not, also through `WITH` queries, derived tables and table variables: the select list, conditions, `GROUP BY`, `ORDER BY`, the left side of `SET`, the column list of `INSERT`, `UPSERT`, `REPLACE` and `MERGE`; the column lists of `PRIMARY KEY`, `UNIQUE`, `FOREIGN KEY`, `CHECK` and the partition specification of the table that the statement creates, of `ALTER TABLE <table>` and of `CONSTRAINT <name> ON <table>`; `REFERENCES <table> (<columns>)`; `INDEX <name> ON <table> (<columns>)`; `COMMENT ON COLUMN <table>.<column>`, `RENAME COLUMN <table>.<column>` |
| SQL in the strings of a Classic `[XSC]` file (`query`, `reset_by`) | the select item or its alias of a Classic view | the same names |
| string literals in SQL and SQLScript (dynamic SQL) | none | the same names, in the strings that the objects' language table reads (string literals): when the string reads as SQL, or is part of an `EXEC` / `EXECUTE IMMEDIATE` statement or of a concatenation. One level: no string in a string |
| `xsjs`, `xsjslib` `[XSC]` `[XSA]` | none | the same names, in the SQL strings of `xsjs-language-service.md` §9.5 |
| Classic `.hdbtable`, `.hdbstructure` `[XSC]` | `name` of an entry of `table.columns` | the entries of `table.primaryKey.pkcolumns` (also `table.primaryKey = { pkcolumns = [...]; }`) and of `indexColumns` of `table.indexes` |
| `hdbcds`, `hdbdd` | the element of the entity or type, an association, a structure and an element of an inline structure included; the select item or its alias of the view | the foreign key of a managed association (`association to <target> { <element> }`); in the `on` condition of an association `<association>.<element>` (the target's) and a bare `<element>` (the entity's own); `type of <element>` (an element of the same entity) and `type of <entity>.<element>`; in the technical configuration the elements of `index ... on (<elements>)` and of the partitions `hash (<elements>)` and `range (<elements>)`; `elementNames` of `@Catalog.index` `[XSC]`; the value of a calculated element (`= <expression>` or `generated always as <expression>`); the lists of a `series (...)` clause, in the body or behind it; in a view `<source>.<element>`, a bare `<element>` of the one source that has it, and `$projection.<element>` for the view itself. The associations and `type of` of a structured type count, too. Each of these may be a path (CDS paths, below) |
| `hdbtabledata` `[XSA]` `[HDI]` `[CLOUD]` | none | in each import, for the object of its `target_table` (the objects' language table): the keys of `column_mappings`, the strings of `import_settings.import_columns`, the keys of the objects of `include_filter` and `exclude_filter` (`tabledata-rules.md` §3.3). Not in an import with `"is_collection_table": true`, whose mapping names a collection. The header of a data file: below |
| `hdbti` `[XSC]` | none | the left side of each pair of `keys = [ "<column>" : "<value>" ]`, for the table of its entry: `table` with the `schema` of the entry, `hdbtable`, `cdstable` |
| `xsodata` `[XSC]` `[XSA]` | none | for the object of an entity set (the objects' language table, a file of `"<package>/<file>.<suffix>"` included): the lists of `with` and `without`, of `key` / `keys` (not the column of `generate local`, which the service adds), of `concurrencytoken`, and the column after `of` in `aggregates`. For an association: the list after the entity set of `principal` and of `dependent`, for the object of that entity set of the service (its `as` name, or the name it has without one, OData entity sets above); after `over`, the lists of `principal` and `dependent`, for the link table |
| `calculationview` `[XSC]`, `hdbcalculationview` `[XSA]` `[HDI]` `[CLOUD]` | the `id` of an output column in `<logicalModel>`; the `alias` of a dimension's column in a star join | the places of `artifacts/calculationview-schema.md` §13: those of a data source for its object, those of the semantics node, the variables and the cubes for the view itself, those that name an object beside the column for that object. In the SQL of the file (`artifacts/calculationview-schema.md` §8.6) the same names as in SQL |
| `hdbanalyticprivilege` `[XSA]` `[HDI]` `[CLOUD]` | none | `attributeName` of a `filter` in `<restriction>`, for each secured view: the `modelUri` elements, one with wildcards for the calculation views of the index that it matches; in `whereSql` the names that a query of each secured view with this condition would read, subqueries included |
| `analyticprivilege` `[XSC]` | none | the same, and the text of `attributeName` in `<restriction>`. With an `originInformationModelUri` or a `dimensionUri` beside it, both name a column of that view |

A name reaches a column only when no alias or column list renames it on the way: in `WITH q AS (SELECT a AS a FROM t) SELECT a FROM q` the outer `a` is a column of `q`, not of `t`. A query with a set operator passes a column on when each of its queries reads that column at the position (`workspace-index.md` §3.8). A name that the statement's sources have in several of them is none of them.

**Strings.** A string is read alone, as a text of SQL: a name in it reaches a column only through the tables that the string itself names. In `EXEC 'SELECT status FROM orders WHERE ' || :cond` the `status` is the column of `orders`. A fragment without its table (`' WHERE status = '`, `'status'`) names no column, also when the statement that the concatenation builds would read one: what the other parts hold is known only at run time, and a guess would offer edits in every string that mentions the name. The variables of the routine are no symbols of the string: dynamic SQL runs outside the routine. In XSJS code an operand of `+` reads as `?` (`xsjs-language-service.md` §9.5 rule 1). Each edit keeps the escapes of its literal: `''` in SQL, the quote of a JavaScript literal and `\`. Find All References and Rename start on such a name, too.

| Point | Decision |
| :--- | :--- |
| A fragment that reads as SQL only in part | Read like any string, with no table of its own: a name whose table the fragment names counts, any other does not. Most fragments then name no column, and none is guessed. |
| The `misread` check of the new name | Leaves the strings out, as CDS and Classic files: every name in a string needs confirmation, and a string that only looks like SQL would refuse renames that change nothing in it. |

**CDS paths.** `[XSC]` `[XSA]` `[HDI]` Each step of a path names an element: the first one of the entity that the path starts in, each further one an element of the target of the association or of the structure before it (`workspace-index.md` §3.6, §3.7). In `Order`, `customer.region.name` names `customer` of `Order`, `region` of `Customer` and `name` of `Region`. Associations are managed, unmanaged or those of a `mixin`.

- A filter or a projection after an association names elements of its target: `lines[quantity > 1].{ product.id }`.
- The source of a query may be a path: `select from Order[quantity > 1].customer` reads `Customer`, and `customer` is a reference to the element of `Order`.
- Each query of a view has its own sources: the queries on both sides of a set operator, and a subquery. A name that no source of a subquery has is read from the query around it.
- `:name` and `$parameters.name` are parameters of the view, not elements.
- A view passes on the associations of its `mixin`, and the associations and structures that it publishes without an alias or with one (`{ customer as buyer }` gives `buyer.name`).
- A path that leads to no element of an entity in the index is no reference.

**Columns that CDS generates.** `[XSC]` `[XSA]` `[HDI]` Each step of the name of a generated column is the name of an element: in `customer.id`, a column of `Order`, `customer` is the association of `Order` and `id` the key element of `Customer` (`workspace-index.md` §3.7). When one of these elements is renamed, the columns that take a step from it change with it, also through further associations and structured types (`line.order.id`), in any file. Each of them is treated like a column of its own object:

- its readers get the new name, in every language of the table above: `"customer.id"` becomes `"customer.customerId"` with `id`, and `"buyer.id"` with `customer`;
- a `*` passes it on, a view keeps its columns, and a new name that the object has already is refused;
- Find All References on the element lists the readers of these columns, too.

```text
id -> customerId in the entity Customer
customer : association to Customer;            the same, but the column of Order is now "customer.customerId"
agent : association to Customer { id };        agent : association to Customer { customerId as id };
view V as select from Order { customer.id };   view V as select from Order { customer.customerId as id };
SELECT "customer.id" FROM "shop::m.Order"      SELECT "customer.customerId" FROM "shop::m.Order"

customer -> buyer in the entity Order
customer : association to Customer;            buyer : association to Customer;
view V as select from Order { customer };      view V as select from Order { buyer as customer };
view V as select from Order { customer.id };   view V as select from Order { buyer.id };
SELECT "customer.id" FROM "shop::m.Order"      SELECT "buyer.id" FROM "shop::m.Order"
```

| Point | Decision |
| :--- | :--- |
| An element that an association lists without an alias | Gets one, as in a view. The column in the source table keeps its name, so neither the deployed table nor its readers change. |
| An association or a structure itself | Is no column of the database, only the first part of the names of several. So only CDS files name it, and the other files name the columns that it gives. |
| An element of a type that creates no table type | Its readers are those of the columns that the type gives to entities and table types, and the paths through them. Several types of the name in the workspace: with confirmation, as for tables. |
| A filter behind a published association (`{ lines[quantity > 1] }`) | The alias goes behind the filter: `{ items[quantity > 1] as lines }`. |
| An association without a list | The column changes. A list with an alias would keep it, too, but the foreign key would then no longer follow the key of the target. |
| Several definitions of the target entity that give the same column | The readers of the column are edited with confirmation, label `Another object of the workspace has this name`. |

**Table data, table imports, OData services.** A name in them is the column's name as it stands: compared exactly, and each edit keeps the escapes of its string (JSON, a Classic value, an OData string). Find All References and Rename start on such a name, too. Besides the files that mention the column's name, both features read the `.hdbtabledata` and `.xsodata` files that mention the name of its object, without a namespace or contexts: an import may fill the column from the header of a data file, and a service may expose it, without writing its name.

**Header of a data file.** `[XSA]` `[HDI]` `[CLOUD]` An import without `column_mappings` fills the columns from the header fields of the same name (`tabledata-rules.md` §3.6). For such an import (a `CSV` source with `"has_header": true`, not a collection table) of the table, the header field of its data file (the file of the name, `tabledata-rules.md` §2.3) whose name, without white space at its ends, is the column's:

- Find All References lists it;
- a rename edits it with confirmation, label `Header of a data file`: another import may read the file too, for another table. The edit keeps the quotes of the field. A field without quotes gets the quote character of the import when the new name holds the delimiter, the quote character, a line end, or white space at its ends. Under `"do_quote": false` that is refused: `'<new>' can't be written in the header of <path>, whose fields have no quotes.`
- the header names of the imports that read the same file (the string values of `column_mappings` and `column_name` of a function mapping, `tabledata-rules.md` §3.4) name the field, not a column: Find All References does not list them, and a rename that edits the field edits them with confirmation, label `Header name of a data file`.

A data file whose first line is not known (`tabledata-rules.md` §2.4), or whose name several files may have, is not read. The features do not start in a data file: it has no language of the extension.

**Damaged OData services.** The names of a list that is not closed count, too. An entry whose `;` is missing is read up to where the next one seems to start (`odata-rules.md` §2.3). The checks of these names against the index are `odata-rules.md`.

**OData properties.** `[XSC]` `[XSA]` An entity set has a property for each column of its object that `with` and `without` keep, with the column's name, and the service language gives a property no other name. So a rename of such a column changes the property that the clients of the service read. When the rename has edits and a service of the files exposes the column (the object of an entity set, by the matching of references, and the lists of `with` and `without`), a warning notification says so, one for each name that changes. It names up to three services, and how many there are:

```text
'STATUS' is a property of the OData service src/shop.xsodata. Its clients read 'ORDER_STATUS' after the rename.
'STATUS' is a property of 4 OData services: src/a.xsodata, src/b.xsodata, src/c.xsodata, and 1 more. Their clients read 'ORDER_STATUS' after the rename.
```

| Point | Decision |
| :--- | :--- |
| Header fields of data files | Edited, with confirmation: without the edit the import fails at deployment (`HANA-LINT-506`), and the header names that read the field follow it. |
| OData properties | The service can't keep the name, as an entity set keeps its own with `as`: the edits are made, and the notification tells that clients see a new property. |

**Calculation views.** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` A view keeps its output columns when a column that it reads is renamed, as a SQL view does (below): only the name that the view reads from its data source changes. This is what SAP's modeler does by default, too. The other changes follow from it:

| Renamed column | Edits in the calculation view |
| :--- | :--- |
| a column of a data source, read by a mapping | `source` of the mapping, or `columnName` of a `keyMapping` / `measureMapping` in a view without nodes |
| a column of a data source or of a node, read under the same name without a mapping (`artifacts/calculationview-schema.md` §9.3) | the node gets a mapping, `target` the old name and `source` the new one. Find All References lists the `id` of the node's column, whose cursor names the node's column |
| an output column of the view | its `id` and each place of the semantics node, the variables and the cubes that names it. The column that it reads keeps its name |
| a column of a dimension view | its name in `attributeName`. The star join keeps its own column: one without an `alias` gets the old name as its alias, also when the file does not write the column (a new `attributeReference`) |
| a column that a star join takes from a dimension | its `alias`, or a new one. The column of the dimension keeps its name |

```text
STATUS -> ORDER_STATUS in the table app::ORDERS
<mapping target="STATE" source="STATUS"/>    <mapping target="STATE" source="ORDER_STATUS"/>
<viewAttribute id="STATUS"/>                 the same, and in its <input>: <mapping target="STATUS" source="ORDER_STATUS"/>
"ORDERS"."STATUS" = "ITEMS"."STATUS"         "ORDERS"."ORDER_STATUS" = "ITEMS"."STATUS"
```

A star join takes the columns of its dimensions without writing them, so both features also read the calculation views that mention the name of the column's object, or of a synonym of it.

**Columns of a node.** A column of a node of a calculation view has both features, too, from its definition and from any place that names it. No other file reads it, so only its own file is searched and changed. The nodes above it and the output columns keep their names: their mappings change, and a node that reads it without a mapping gets one. The node itself goes on reading its input under the old name, with a new mapping where it had none. `prepareRename` refuses a column of a script or table function node (`Calculation:ScriptView`, `Calculation:SqlScriptView`, `Calculation:TableFunctionView`), and a new name that the node has already is refused:

| Cause | Message |
| :--- | :--- |
| the node's code gives the column | `'<column>' comes from the code of the node '<id>'. Rename it there first.` |
| the node has a column or a mapping of the new name | `'<new>' is already a column of the node '<id>'.` |

| Point | Decision |
| :--- | :--- |
| A column without a mapping | Gets one. To give the node's column the new name instead would change every name above it, up to an output column that then needs a mapping all the same. |
| A name that the column model can't follow (`artifacts/calculationview-schema.md` §9.5) | `ambiguous`: edited with confirmation when several parts have the `id`, as one of them is meant. `missing-column`, `missing-input`: no edit, the name stands for no column. |
| Columns of the nodes | Renamed on their own, not together with the output column: the two often have different names, and one output column can read several of them. |
| `<column>$local` in a star join | Not renamed: it is the modeler's copy of a join column, no column of the view (`artifacts/calculationview-schema.md` §12.1). It keeps its name when the column that it reads is renamed. |
| Labels (`defaultDescription`) | Stay: they are texts, also when they are the name. |
| Classic `.analyticprivilege` | Edited: SAP's own files and schema types agree on where it writes a column (`artifacts/analytic-privileges.md` §5.2). |

**References** are like those of an object (above), matched by the table that a name reads, after synonyms. A name that only may be the column is listed and needs confirmation in a rename:

| Case | Annotation label in the Refactor Preview |
| :--- | :--- |
| the table's name matches an object of another file, too | `Another object of the workspace has this name` |
| a script creates a table of the name itself, and the renamed one is in another file | `This script creates its own '<name>'` |
| a name without a qualifier in a statement where another source's columns are not all known (`workspace-index.md` §3.5), or where a table is not in the index | `A table of the statement whose columns are not all known may have this column` |
| a bare name in a SQL statement of a routine that a visible SQLScript symbol has, too (§8.3 row 10) | `May be the SQLScript variable '<name>'` |
| a name in a string literal (strings, above) | `Dynamic SQL string` |
| a name that reads the column of a view whose `*` gives it the renamed column (below) | `Reads the column through the '*' of <view>` |
| a name in the script of a calculation view `[XSC]`: its result must keep the columns that the view declares | `Script of a calculation view` |
| a name of a calculation view whose data source or node shares its `id` with another one | `Several parts of the view have this id` |
| a restriction of an analytic privilege that secures several views | `The privilege also secures other views` |
| a restriction of an analytic privilege with a `modelUri` with wildcards | `The privilege secures the views that match a pattern` |

**Views.** A view keeps its columns when a column it reads is renamed, so its readers do not change: a select item that is the column alone, without an alias (`a`, `t.a`), gets one, `SELECT a_new AS a FROM t`. With a column list (`VIEW v (x, y) AS`), or after an alias, the item changes alone. A `WITH` query, a derived table and a table variable have no readers outside their statement or routine: their names follow the rename. A `*` has nothing to edit, so the column of a view whose `*` gives the renamed one changes its name too: the names that read the view's column, and those of the views whose `*` takes it on, are edited with confirmation. In CDS the alias is written `as`. The renamed column of a view itself is edited the same way: a select item without an alias gets the new name as its alias (`SELECT a AS a_new`), an alias or an entry of a column list changes. On a select item without an alias, the cursor names the column of the view, which the item defines, not the column that it reads.

**`prepareRename`** returns the column name without its quotes. Refused:

| Cursor on | Message |
| :--- | :--- |
| a name whose table matches several objects | `'<column>' may be a column of several objects: <paths>. Rename it where it is defined.` |
| a column of a view that a `*` of its query gives | `'<column>' comes from a '*' in <path>. Rename the column where its source defines it.` |
| a column of an attribute or analytic view | `Columns of attribute views can't be renamed yet.`, with `analytic views` for these |
| a column that a CDS structure or a managed association stands for (`address.city`, `customer.id`) | `'<column>' stands for an element of a structure or an association. Rename the element where it is defined.` |

**New name.** Read as for an object: on an undelimited SQL name §8.4 applies, on any other (double-quoted, CDS, Classic) the text is the name, and an undelimited SQL place gets double quotes when the name needs them. Refused:

| Cause | Message |
| :--- | :--- |
| a CDS element with a `.` | `'<new>' can't contain '.'.` |
| the table, or a view that a `*` passes the column to, has a column of the new name, a hidden one of a calculation view included | `'<new>' is already a column of <object> in <path>.` |
| after the edits, the SQL of a file that names the old or the new name reads one of them otherwise: a name without a qualifier that another table of the statement has, a column that an alias of the same name hid | `'<new>' would change how line <n> of <path> is read.` |
| after the edits, a name in a calculation view stands for the column of another part: a formula reads the column `<new>` of the output node, and the view gets an output column of that name | the same |

The check reads the SQL of the files again on an index with the edited definitions, and the calculation views that have edits; it does not read CDS and Classic files, table data, table imports and OData services, whose references are found by name alone, nor strings (strings, above).

**Not read:** attribute and analytic views `[XSC]` and flowgraphs (`.hdbflowgraph`). Their names of a renamed column keep the old name. A rename that has edits says so in a warning notification when such files write the old name: as a whole word in its letter case, which is how these files write a column (`STATUS`, not `status` or `ORDER_STATUS`). The notification names up to three of them, and how many there are:

```text
'STATUS' stays in 2 files that the rename doesn't read: src/ORDERS_AN.analyticview, src/load.hdbflowgraph.
'STATUS' stays in 5 files that the rename doesn't read: src/a.analyticview, src/b.attributeview, src/c.hdbflowgraph, and 2 more.
```

| Point | Decision |
| :--- | :--- |
| Where the warning shows | A notification, as the file limit's (limits, below): the rename message only shows a refusal, and the Refactor Preview lists edits, not files that have none. |
| Which files count | Those of the languages above, whether the name in them is the renamed column or one of another table: they are not read, so it is not known. |

**Limits.** At most 20000 files are read; a rename that did not read all says so. Not read:

- The procedures of an analytic privilege (`procedureName`, `conditionProcedureName`): no source shows how the file writes them (`artifacts/analytic-privileges.md` §5.2).
- The other places of a flowgraph that may name an object (`artifacts/hdbflowgraph.md` §3): lookup tables, nodes with an `authoringSchemaName`, `resourceURI`, and the reader options of a virtual table.
- The further objects of a calculation view that are named after a column, `<view>/<column>/hier/<column>` (calculation views, above): they keep the old column.
- Readers of a column that a CDS view gets by publishing an association or a structure as a whole (`{ customer }`): the index does not know these columns (`workspace-index.md` §3.8).

**Flowgraphs that keep a name.** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` When a flowgraph has the old name of a renamed object in a place that is not read, a warning notification names the file. It covers Rename Symbol, the QuickFixes of `naming-rules.md`, and files renamed or moved in VS Code. It lists up to three files, and how many there are:

```text
'VT_TILLS' still appears in 1 flowgraph, in a place that the rename doesn't change: src/load.hdbflowgraph.
'VT_TILLS' still appears in 5 flowgraphs, in places that the rename doesn't change: src/a.hdbflowgraph, src/b.hdbflowgraph, src/c.hdbflowgraph, and 2 more.
```

| Point | Decision |
| :--- | :--- |
| What counts | the name of the object without its namespace, as a whole word in its letter case, in the value of any attribute that the rename does not read. When a file only moves to another package `[XSC]`, the value must also have the old package |
| What does not | `name` attributes, and the annotations `columns`, `sap.afm.displayName` and `sap.afm.description`: columns, and names and texts of the editor |
| Several renamed objects | one notification, with up to three names |
| A refused rename in the Explorer | no notification for its object: the references keep the old name, too |

Not renamed: CDS contexts, the names of CDS types that create no object, the associations of a `mixin`, the elements in `array of { ... }`, schemas.

**Implementation.** Pure, no `vscode` import: `src/sql/object-sites.ts` (the names of one file and the edit of each), `src/sql/object-references.ts` (matching, references, rename), `src/sql/column-sites.ts` and `src/sql/column-references.ts` (the same for columns; the names in calculation views and the columns of their nodes in `src/sql/calculationview-names.ts`, the sites of calculation views and analytic privileges in `src/sql/modeled-column-sites.ts`; the header fields of data files and the properties of OData services in `column-references.ts`, the fields of a header line in `src/analyzer/tabledata-source.ts`). `CdsTypeTable` in `src/analyzer/cds-columns.ts` follows a CDS path (`elementAt`) and gives the elements that the steps of a generated column take their names from (`originsOf`). The queries of a CDS view with their sources come from `src/analyzer/cds-query-shape.ts` (`cdsSelects`). The names of SQL columns come from `WorkspaceTargets` in `src/sql/workspace-intellisense.ts`, which hover and Go to Definition use, and which reads a text once for many names. `ResultColumn.renamed` (`src/analyzer/query-columns.ts`) marks a column that an alias or a column list named on the way. `src/sql/file-moves.ts` works out the edits of files that are renamed or moved. `src/sql/vscode-object-references.ts` reads the files and is shared by the providers, the QuickFixes of `naming-rules.md` and the listener of `workspace.onWillRenameFiles`. `src/sql/artifact-objects.ts` reads the same names for Go to Definition, hover and completion in artifact files (`workspace-index.md` §6.12).

**Tests.** `test/object-references.test.ts`: each row of the language table, positive and negative; quoted, namespaced and schema-qualified names, file-named objects; each case that needs confirmation; each refusal, also on a column, a property and a keyword, with and without the index, beside object names that still open the rename box; file names; parameters and their callers; library members and variables: library names and aliases, quoted, namespaced and schema-qualified libraries, synonyms, strings, private members, two libraries with a member of one name, calls before and after the member, a local variable with the name of a library variable, and each refusal; the XSJS strings of `xsjs-language-service.md` §9.6; the dimension views of a star join, with the quotes, spaces and columns of the element kept; calculation views of a container and of the repository: the definition, the file, each kind of reference, snapshot queries, passed parameters, scripts, further objects, a view of the same name in another package, damaged XML, and each refusal; the tables and joined views of attribute and analytic views (`test/modeled-view-index.test.ts`); per format of OData services, table data, table imports and analytic privileges (of the repository, too): each form of a name, escapes, names of other packages and schemas, wildcards, exits, the SQL of a condition, damaged files, and the entity sets that keep their names; flowgraphs: data nodes, a procedure node, local names, and the places that are not read with their notification. `test/column-references.test.ts`: per language row of the columns, positive and negative across files; the views that keep their columns, with an alias and with a column list, parameterized views, `*`; `WITH` queries, derived tables, table variables and an alias of the same name; each case that needs confirmation; a name that two tables of the statement have; each refusal and each new name that is refused; strings: `EXEC` and `EXECUTE IMMEDIATE`, a string that reads as SQL alone, concatenations, fragments with and without their table, escaped quotes, a string in a string, XSJS strings with each quote style and operands, a column of another table with the same name, both features started in a string, the confirmation of each edit; per format of table data, table imports and OData services: each place of the table, escapes, a column of another table with the same name, an import of a collection table, `generate local`, association ends and link tables, damaged files, both features started there; header fields of data files: quoted and bare fields, white space, delimiters and quote characters, a new name that needs quotes with and without `do_quote`, the header names of other imports, imports with `column_mappings`, unknown files; the notification of OData properties, with `with` and `without`; the files that are not read, in the letter case of the column and in another, and their count. `test/cds-column-references.test.ts`: the columns that CDS generates and the CDS paths, renames of associations, structures and elements of types, the queries of a view, calculated elements and series clauses: an association without a list, with one, with an alias; nested associations, structured types, several files; each language that reads the columns; a `*`; filters, projections, mixins, published associations; partitions and indexes; two entities of one name; a name that the object has already; an element of the same name that another entity gives. `test/calculationview-column-references.test.ts`: a renamed column of a table, a view, a CDS entity, another calculation view and a synonym; per place of `artifacts/calculationview-schema.md` §13 the owner of the name; a mapping, a column without one, joins, unions, calculated and restricted columns, filters, hierarchies, variables; the columns of nodes; star joins with an alias, without one and with a column that the file does not write; shared ids, a data source with a column of the same name, hidden columns, damaged XML, the escapes of XML and SQL, CDATA and comments; each refusal; analytic privileges with one and several views, wildcards, `whereSql`, and the Classic form; the origins of the output columns after each rename. `test/file-moves.test.ts`: per form of a name a new name, a new package and both; entries of roles and services; the new package below, above and outside the root of the written one; renamed folders; names that two files share; what needs confirmation; each cause that leaves the references. `test/host/workspace-moves.test.ts`: a renamed file, a renamed folder and a file moved in the Explorer with closed readers, the setting, and the file rename of Rename Symbol. `test/host/workspace-index.test.ts`: references, a rename with its file and a QuickFix of `naming-rules.md` over closed files; the rename of a Classic column with a closed reader; renames there and back, with the tab open, closed, and from a reference at once; a new name in another letter case.

### 8.11 Go to Type Definition

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Table Variable Type Definition" § Syntax, "Row-Type Variable" § Syntax, "CREATE FUNCTION" § Syntax
> Source: SAP HANA Cloud, SAP HANA SQLScript Reference, the same topics (QRC 3/2026); SAP HANA Cloud, SAP HANA Database Performance Guide for Developers, "Searching for Key-Value Pairs in Table Variables" (`LIKE :<table_variable>.<column>`)

From a parameter, a variable or a `RETURNS` to what its declaration names as its type. Languages and gate: §8.1. Without `hanasql.sql.workspaceIndex`, only the objects that the same text creates are found.

**Where it starts:**

- A definite occurrence of §8.3: the declaration of a symbol, and every use of it (`:lt_orders`, an assignment target). An ambiguous occurrence and a string placeholder have no target, as for Go to Definition.
- The type name in the declaration of a parameter or variable, and in `RETURNS`.
- The word `RETURNS` before a type name.

**Target by the declared type:**

| Declared type | Target |
| :--- | :--- |
| `[<schema> .] <name>`, also with `SEARCH KEY (...)` or `NOT NULL` | the object |
| `TABLE LIKE <name>`, `ROW LIKE <name>` | the object |
| `LIKE <name>.<column>` | the column's name; the object when the place of the column is not known |
| `TABLE LIKE :<variable>`, `LIKE :<variable>.<column>` | the type of that variable, by this table |
| `ROW LIKE :<cursor>` | the declaration of the cursor, whose query gives the row its columns |
| `TABLE (...)`, `ROW (...)` | the declaration of the variable itself, the only place that defines the type |
| a built-in type, also with `ARRAY`; `AUTO` | none |

After `LIKE :`, an implicit table variable leads to its first binding. On their own, a cursor, a condition, a loop variable, an implicit table variable and a transition row or table have no type definition.

**Objects.** A name is a reference (`workspace-index.md` §3.2) to a table type, table or view:

1. The objects that the text creates (`workspace-index.md` §2.10) come first, read from the text as it is now.
2. Otherwise, every object of the other files of the index that the reference matches.
3. Otherwise, the CDS types of that name (`workspace-index.md` §1.4): those that create no table type.

A synonym leads to its target alone, while Go to Definition lists both. A synonym that stays unresolved (`workspace-index.md` §3.3) is the target itself. An object of another kind, such as a procedure of that name, is none.

```sql
CREATE TYPE tt_orders AS TABLE (id INTEGER, amount DECIMAL(15, 2));   -- (A)
CREATE PROCEDURE p_orders (IN it_orders tt_orders, IN iv_id INTEGER) AS
BEGIN
  DECLARE lt_open tt_orders;                            -- (A)
  DECLARE lt_copy TABLE LIKE :lt_open;                  -- (A), the type of lt_open
  DECLARE lt_ids TABLE (id INTEGER);                    -- its own declaration
  lt_open = SELECT * FROM :it_orders;                   -- (A) from both names
  lt_ids = SELECT id FROM :lt_copy WHERE id = :iv_id;   -- nothing from iv_id
END;
```

The logic is `findTypeDefinitions(text, offset, index, file)` in `src/sql/type-definition.ts`, without `vscode`. Tests: `test/type-definition.test.ts`, each row of the table from the declaration, a use and the type name; same-file and indexed types, columns, synonyms, CDS types; built-in and unknown types, other kinds of objects, ambiguous names, and no index.

## 9. Block Snippets `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Conditionals", "Loop", "While Loop", "FOR Loop", "Break and Continue", "Looping Over Result Sets" § Syntax
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Variable Scope Nesting", "Autonomous Transaction", "Explicit Parallel Execution", "Anonymous Block" § Syntax
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Define Cursor", "DECLARE EXIT HANDLER", "DECLARE CONTINUE HANDLER", "DECLARE CONDITION", "SIGNAL and RESIGNAL" § Syntax
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "MERGE INTO Statement (Data Manipulation)", "SELECT Statement (Data Manipulation)" (`<with_clause>`), "Expressions" § Case Expressions
> Source: SAP HANA Cloud, SAP HANA SQLScript Reference, "Conditionals" … "Break and Continue", "Anonymous Block", "Define Cursor", "Looping Over Result Sets", "Autonomous Transaction", "DECLARE EXIT HANDLER" … "SIGNAL and RESIGNAL", "Explicit Parallel Execution" (QRC 3/2026, same syntax as the Platform topics)

SQL completion also offers whole blocks: a control structure with its closing words, a declaration, a handler, or a statement or expression of several clauses. Each one is offered only where its code is valid, so picking it never adds a syntax diagnostic. The code is in `src/sql/block-snippets.ts`, the completion item in `getSqlCompletions` (`src/sql/intellisense-core.ts`). The blocks of CDS, OData services and Classic roles are in §9.5.

### 9.1 Snippets

Listed in completion order. `…` in a label stands for the parts to fill in. In the code column, `<x>` is a placeholder whose default text is `x`, `$0` the final cursor position, and `/` a line break. Bodies of blocks are indented one level.

| Label | Context (§9.2) | Inserted code |
| :--- | :--- | :--- |
| `IF … END IF` | statement | `IF <bool_expr> THEN` / `$0` / `END IF;` |
| `IF … ELSE` | statement | `IF <bool_expr> THEN` / tab stop / `ELSE` / `$0` / `END IF;` |
| `IF … ELSEIF` | statement | `IF <bool_expr> THEN` / tab stop / `ELSEIF <bool_expr> THEN` / `$0` / `END IF;` |
| `IF … ELSEIF … ELSE` | statement | the two above combined, `ELSE` last |
| `WHILE … END WHILE` | statement | `WHILE <bool_expr> DO` / `$0` / `END WHILE;` |
| `FOR … IN … END FOR` | statement | `FOR <i> IN <1>..<10> DO` / `$0` / `END FOR;`, with the declaration of `<i>` (see _Choices_) |
| `FOR … AS cursor` | statement | `FOR <r> AS <cursor_name> DO` / `$0` / `END FOR;` |
| `LOOP … END LOOP` | statement | `LOOP` / `IF <bool_expr> THEN` / `BREAK;` / `END IF;` / `$0` / `END LOOP;` |
| `BEGIN … END` | statement | `BEGIN` / `$0` / `END;` |
| `BEGIN AUTONOMOUS TRANSACTION … END` | statement | `BEGIN AUTONOMOUS TRANSACTION` / `$0` / `END;` |
| `BEGIN PARALLEL EXECUTION … END` | statement | `BEGIN PARALLEL EXECUTION` / `$0` / `END;` |
| `DECLARE CURSOR … FOR SELECT` | declaration | `DECLARE CURSOR <cursor_name> FOR` / `SELECT <column_name>` / `FROM <table_name>;` |
| `DECLARE … CONDITION` | declaration | `DECLARE <my_condition> CONDITION FOR SQL_ERROR_CODE <10000>;` |
| `DECLARE EXIT HANDLER … BEGIN … END` | handler | `DECLARE EXIT HANDLER FOR <SQLEXCEPTION>` / `BEGIN` / `$0` / `RESIGNAL;` / `END;` |
| `DECLARE CONTINUE HANDLER … BEGIN … END` | handler | `DECLARE CONTINUE HANDLER FOR <SQLEXCEPTION>` / `BEGIN` / `$0` / `END;` |
| `SIGNAL … SET MESSAGE_TEXT` | statement | `SIGNAL <my_condition> SET MESSAGE_TEXT = '<message>';` |
| `MERGE INTO … USING` | sql | `MERGE INTO <target_table> AS t` / `USING <source_table> AS s` / `ON <t.id = s.id>` / `WHEN MATCHED THEN UPDATE SET <t.val = s.val>` / `WHEN NOT MATCHED THEN INSERT VALUES (<s.id, s.val>);` |
| `WITH … AS (…) SELECT` | sql | `WITH <q> AS (` / `SELECT <column_name>` / `FROM <table_name>` / `)` / `SELECT <column_name>` / `FROM <q>;` (the second `<q>` mirrors the first) |
| `DO BEGIN … END` | top | `DO BEGIN` / `$0` / `END;` |
| `CASE WHEN … END` | expression | `CASE` / `WHEN <bool_expr> THEN <then_value>` / `ELSE <else_value>` / `END` |
| `CASE … WHEN … END` | expression | `CASE <expr>` / `WHEN <match_value> THEN <then_value>` / `ELSE <else_value>` / `END` |

**Choices:**

- **`ELSEIF`** is one word in SQLScript, so the labels spell it that way. More `ELSEIF` branches are added by hand.
- **`LOOP`** has no condition of its own and ends only by `BREAK` or `RETURN`, so the snippet brings an exit test with it.
- **`FOR … IN`** needs a declared variable (`type-rules.md` `HANA-LINT-405`), so the snippet brings the declaration where it is valid. The second `<i>` mirrors the first:

  | At the cursor | Inserted code |
  | :--- | :--- |
  | a variable or parameter `i` is visible | the loop alone |
  | the block is in its declarations (§9.2) | `DECLARE <i> INTEGER;` / `FOR <i> IN <1>..<10> DO` / `$0` / `END FOR;` |
  | the block has handlers or statements | `BEGIN` / `DECLARE <i> INTEGER;` / the loop / `END;`, a block of its own |

- **Cursor and condition declarations** are separate from the loop or `SIGNAL` that uses them. `HANA-SYN-028` (`syntax-rules.md`) wants every declaration before the handlers and the executable statements of its block, so a combined "declare and loop" snippet would be wrong anywhere after the first statement.
- **`EXIT HANDLER`** keeps `RESIGNAL;` after the cursor, so the error still reaches the caller and `HANA-LINT-001` (`performance-rules.md`) does not fire. To swallow the error on purpose, delete it.
- **`CASE`** is offered only as an expression. SQLScript in the SAP HANA database has no `CASE` statement: no guide documents an `END CASE` for it, only the Data Lake Relational Engine.
- **Placeholder names** are not reserved words (`bool_expr`, not `condition`), and the queries name a column instead of `*`. With the defaults kept, the inserted code has no syntax diagnostic and no `HANA-PERF-004`. A cursor loop still gets `HANA-PERF-003`, as any cursor does.
- **Left out:**
  - one-word statements (`BREAK`, `CONTINUE`, `RETURN`, `COMMIT`, `ROLLBACK`): keyword completion already inserts them whole;
  - call-shaped operators (`MAP_MERGE`, `MAP_REDUCE`, `APPLY_FILTER`, `EXEC`, `EXECUTE IMMEDIATE`);
  - whole objects (`PROCEDURE`, `FUNCTION`, `LIBRARY`): these are skeletons of new files, `hana-proc`, `hana-tfunc`, `hana-sfunc` and `hana-lib` in `snippets/artifacts.code-snippets` (`artifacts/artifact-templates.md` §5);
  - options that are quick to type afterwards (`REVERSE`, `SEQUENTIAL EXECUTION`, cursor parameters, `SQL_ERROR_CODE <n>` handlers, `WITH HINT`).
- **Static `hana-exit-handler`** stays. It is a different template: it copies `::SQL_ERROR_CODE` and `::SQL_ERROR_MESSAGE` into variables and appears only under its `hana-` prefix, while the handler snippets appear under `DECLARE`.

### 9.2 Where a snippet is offered

The typed word must be a prefix of the snippet's first keyword (its trigger: `IF`, `WHILE`, `FOR`, `LOOP`, `BEGIN`, `DECLARE`, `SIGNAL`, `MERGE`, `WITH`, `DO`, `CASE`), compared without letter case. An empty word matches every trigger. Nothing is offered in comments or strings, after `.` or `::`, or right after `END` (`END IF`, `END FOR`, ...). The other cases of §2.2, such as `:` variables and `USING` libraries, return before the general list, so they get no snippets either.

The position comes from a walk over the code tokens before the typed word. It follows `BEGIN ... END`, `IF ... END IF`, `WHILE ... END WHILE`, `FOR ... END FOR`, `LOOP ... END LOOP`, `CASE ... END` and parentheses, and tolerates code that is still being typed:

- **Statement start:** one of these positions, outside parentheses and `CASE`:
  - the first token of the file;
  - after `;` or `BEGIN`;
  - after a block option (`BEGIN AUTONOMOUS TRANSACTION`, `DO SEQUENTIAL EXECUTION`, `THEN SEQUENTIAL EXECUTION`, and the other `BLOCK_MODIFIERS` of `sql-statements.ts`);
  - after `THEN` or `ELSE` of an `IF`, `DO` of a `WHILE` or `FOR`, or `LOOP`;
  - the `LOOP`, `WHILE`, `FOR` or `BEGIN` after a label (`l: LOOP`).

  These words come from the catalog role `compound-boundary-prev`. `THEN` and `ELSE` of a `CASE` expression are no statement start. Neither are `ELSEIF` and `IF`, which a condition follows, nor `DO` at the top level, which the anonymous block's `BEGIN` follows.
- **In a body:** an open `BEGIN` is the body of a routine read by `resolveSqlScriptSymbols` (§8.1: `CREATE PROCEDURE | FUNCTION | TRIGGER`, headerless HDI routines, `.hdblibrary` member routines, `DO` blocks). A body that is not closed yet counts too, so the snippets work right after typing `BEGIN`. Between the members of a library, the position is not in a body.
- **Top level:** no block or parenthesis is open, and the language is `hanasql` or `sql`. An artifact file (`.hdbprocedure`, `.hdbview`, ...) holds one object, so its top level takes none of these statements.
- **Part of the block:** each block, each `IF` branch and each loop body starts in its declarations. A `DECLARE ... EXIT | CONTINUE HANDLER` moves it to the handlers. Any other statement, including a nested block or compound statement, moves it to the statements.

| Context | Offered when |
| :--- | :--- |
| statement | statement start in a body |
| declaration | statement start in a body, while the block is in its declarations |
| handler | statement start in a body, while the block is in its declarations or handlers |
| sql | statement start in a body, or at the top level |
| top | statement start at the top level |
| expression | no statement start (a `SELECT` list, the right side of an assignment, an argument, a condition, ...) |

### 9.3 Completion item

- **Kind** `Snippet`. **Insert text:** the body as a VS Code snippet (`${n:default}`, `$n`, `$0`). One tab per indent level, so VS Code applies the editor's indentation and the current line's indent.
- **Case:** the upper-case words of the label, body and trigger follow `hanasql.format.keywordCase` (§2.3: `lower` lowers them, `upper` and `preserve` keep upper case). Placeholder names are lower case already, and string literals are left alone.
- **Filter text:** the cased trigger, so every `IF` form appears with the `IF` keyword when `if` is typed.
- **Order:** sort prefix `1~NN`, with `NN` the position in §9.1. In the sort text `<prefix>_<label>`, `1~` sorts after every keyword (`1_…`) and before functions and data types (`2_…`).
- **Detail:** `SQLScript block`, `SQLScript declaration`, `SQLScript handler`, `SQL statement`, `SQLScript anonymous block` or `SQL expression`, by context.
- **Documentation:** the body with its placeholders at their default text, as a `hanasql` code block, then one sentence of our own on what the block does.
- **Setting:** `hanasql.sql.blockSnippets` (default `true`) turns block snippets off. Keyword completion is unchanged. `hanasql.sql.enableIntelliSense` turns off both.
- **Layout:** each body is laid out the way the SQL formatter writes it. With its tab stops filled, formatting the inserted code changes nothing.

### 9.4 Tests

`test/block-snippets.test.ts`:

- every body, with its defaults and a statement in each empty tab stop, has no `HANA-SYN-*` diagnostic and stays unchanged under the formatter;
- order between keywords and functions;
- case modes;
- each context of §9.2 positive and negative: unclosed bodies, headerless and library routines, declarations and handlers after statements, each branch and nested block, top level and artifacts, `CASE` expressions, `THEN` / `ELSE` of a `CASE`, after `END`, parentheses, conditions, strings, comments, `.`, `::`;
- the setting.

### 9.5 Blocks of CDS, OData Services and Classic Roles `[XSC]` `[XSA]` `[HDI]`

Completion of keywords in `.hdbcds`, `.hdbdd`, `.xsodata` and Classic `.hdbrole` files (§2.16) also offers whole blocks. The code is in `src/sql/artifact-block-snippets.ts`, the completion item in `getKeywordCompletions` (`src/sql/keyword-completion.ts`). The grammars are `grammars/cds.md` §4, `grammars/xsodata.md` §5 and `artifacts/hdbrole-formatting.md` §1.

The notation is that of §9.1. `<a | b>` is a choice whose first value is the default. The part in the last column is the end of the code.

| Files | Label | Keyword | Inserted code | End |
| :--- | :--- | :--- | :--- | :--- |
| CDS | `view … as select from … { }` | `view` | `view <MyView> as select from <MyEntity> {` / `key <id>,` / `<name>` / `}` | `;` |
| CDS | `Association to … on …` | `Association` | `Association[<0..* \| 0..1 \| 1>] to <Items> on <items>.<order_id> = <id>` | `;` |
| CDS | `mixin { } into { }` | `mixin` | `mixin {` / `<items> : Association[<0..* \| 0..1 \| 1>] to <Items> on <items>.<order_id> = $projection.<id>;` / `} into` | `{` / `<id>,` / `<items>` / `}` |
| CDS | `technical configuration { }` | `technical configuration` | `technical configuration {` / `<column store \| row store>;` / `}` | `;` |
| `.hdbcds` | `generated … as identity (…)` | `generated always as identity` | `generated <always \| by default> as identity (start with <1> increment by <1>)` | `;` |
| `.hdbcds` | `AccessPolicy … { role … { } }` | `AccessPolicy` | `AccessPolicy <MyPolicy> {` / `role <MyRole> {` / `grant select on <MyView> where <region> = '<EMEA>';` / `};` / `}` | `;` |
| `.xsodata` | `association … principal … dependent …` | `association` | `association "<OrderItems>"` / `principal "<Orders>"("<ID>") multiplicity "<1 \| 0..1 \| 1..* \| *>"` / `dependent "<Items>"("<ORDER_ID>") multiplicity "<* \| 1..* \| 0..1 \| 1>"` | `;` |
| `.xsodata` | `navigates (… as …)` | `navigates` | `navigates ("<OrderItems>" as "<Items>")` | |
| `.xsodata` | `create using …`, `update using …`, `delete using …` | `create`, `update`, `delete` | `create using "<my.pkg::create_row>"` | |
| `.xsodata` | `create events (…)`, `update events (…)`, `delete events (…)` | `create`, `update`, `delete` | `create events (before "<my.pkg::check_row>", after "<my.pkg::log_row>")` | |
| `.xsodata` | `settings { }` | `settings` | `settings {` / `<support null \| content cache-control "no-store" \| metadata cache-control "no-store">;` / `}` | |
| `.hdbrole` | `catalog sql object "…"."…": …;` | `catalog sql object` | `catalog sql object "<MY_SCHEMA>"."<MY_TABLE>": <SELECT>` | `;` |
| `.hdbrole` | `package …: REPO.READ;` | `package` | `package <my.pkg>: <REPO.READ>` | `;` |

- **Place:** a block is offered exactly where §2.16 offers its keyword from the first word on, with the card of the block's clause. So it is never offered for a new name, after the first words of its keyword (`technical |`), or for the same word with another meaning (`extend view`). A block whose keyword only `.hdbcds` files have is offered only there.
- **End:** the end is left out when the code after the cursor, without blanks and comments, starts with the same sign. `id : Integer |;` keeps its one `;`, and `select from Orders | { id }` its one element list.
- **Item:** kind, insert text and preview as in §9.3. The label and the code have the keywords as §2.16 writes them; `hanasql.format.keywordCase` does not change them. The filter text is the keyword. The item replaces the same range as the keywords.
- **Order:** sort prefix `3~NN`, after the keywords of the place (`3_…`) and before the types `hana.*` and the names of the file.
- **Detail:** `CDS block`, `OData service block` or `Classic role block`.
- **Documentation:** the inserted code with its defaults as a code block in the language of the file (§2.14), then one sentence.
- **Setting:** `hanasql.sql.blockSnippets` turns these blocks off, too. The keywords stay as they are.
- **Layout:** with its defaults, the formatter keeps the inserted code as it is, and the code has no syntax diagnostic.
- **Left out:** single keywords and their short options (`key`, `not null`, `create forbidden`), skeletons of whole files (`artifacts/artifact-templates.md` §5) and calls of SQL functions.

**Tests** (`test/artifact-block-snippets.test.ts`): each block with its defaults and with every value of its choices has no `HANA-SYN-*` diagnostic and stays unchanged under the formatter; places of each block, positive and negative; at every place of the test files, a block comes only with its keyword; kinds of files; order, range, end, preview and setting. `test/host/keyword-completion.test.ts` inserts a block in VS Code.

## 10. String Literal Refactors: Split and Join `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Data Types" § Typed Constants
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Operators" § Operator Precedence, § String Operators
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "EXEC", "USING and INTO Clauses in DSQL", "Scalar Variables" § Syntax (`<proc_default>`), "SIGNAL and RESIGNAL"
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "SQLScript Code Analyzer" § SINGLE_SPACE_LITERAL, § COMMIT_OR_ROLLBACK_IN_DYNAMIC_SQL
> Source: SAP HANA Client Interface Programming Reference, "Node.js Connection Properties" (`abapVarCharMode`)
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "Data Types" § Typed Constants, "Operators" § String Operators (QRC 3/2026, same rules as the Platform topics)

Two code actions of kind `refactor.rewrite` cut a long string literal into a `||` chain and put a chain of literals back together. Both keep the value of the expression exactly. Where the tokens cannot show that, the action is not offered.

### 10.1 Facts the actions rely on

| Fact | Consequence |
| :--- | :--- |
| A character string constant is `'...'`, a Unicode one `N'...'`; `''` inside stands for one quote. | Both parts of a split keep the prefix. A split never falls between the two quotes of `''`. |
| `X'...'` is a binary string constant; `DATE'...'`, `TIME'...'`, `TIMESTAMP'...'` are typed constants (with or without a space before the quote). | Neither is split or joined. The prefix words are the catalog role `typed-literal-prefix`, which also holds `SECONDDATE`. |
| Adjacent literals are not concatenated implicitly; `\|\|` concatenates. | A split inserts `\|\|`. |
| `\|\|` binds more loosely than `*`, `/`, `+`, `-` and more tightly than comparisons. | A literal next to an arithmetic operator is not split, and is not part of a join. |
| A `VARCHAR` concatenation is limited to 5000 characters; an `NVARCHAR` one to 64 MB. | A literal without `N` whose value is longer than 5000 characters is not split, and a join whose value would be longer is not offered. |
| Under ABAP VARCHAR mode a single space and an empty string are the same value. | A split never creates a part `' '`. A join is not offered when an operand is `''` or `' '`. |
| Many clauses that take a string, such as `COMMENT ... IS`, `CONTAINS`, `LANGUAGE`, `JSON SCHEMA` and many function arguments, are written as `<string_literal>` in the syntax, not as an expression. | A split is offered only in the expression positions of §10.3. A join turns a chain into one literal, so it is offered wherever the chain is. |

### 10.2 Literals

A **splittable literal** is a `string` token of the SQL tokenizer that:

- is closed (its last quote is not part of a `''` pair);
- has no prefix or the prefix `N` / `n`;
- does not follow a word of the catalog role `typed-literal-prefix` (`DATE`, `TIME`, `TIMESTAMP`, `SECONDDATE`);
- has a value (the text between the quotes with `''` read as `'`) of at most 5000 characters when it has no `N`.

A literal inside a comment or another string is not a token and is never offered. A `-- hanasql-format off` region turns off formatting only, so its literals are offered like any other.

### 10.3 Split string literal

Offered when the selection is empty, the cursor is strictly between the quotes of a splittable literal `L` (not right after the opening quote, not right before the closing one), and `L` stands in one of these positions. "Before" and "after" mean the neighbouring code tokens, comments skipped.

| # | Position | Before `L` | After `L` |
| :-: | :--- | :--- | :--- |
| 1 | Operand of a concatenation | `\|\|` | not `*`, `/`, `%`, `+`, `-` |
| 1 | | not `*`, `/`, `%`, `+`, `-` | `\|\|` |
| 2 | SQL of dynamic SQL | `EXEC`, or `IMMEDIATE` after `EXECUTE` | `;`, `INTO`, `USING`, `READS`, or the end of the text |
| 3 | Value of a scalar assignment | `=` or `:=` of an assignment whose target is an occurrence of §8.3 row 4, with `L` as its whole value | `;` |
| 4 | Default of a variable | `DEFAULT`, `=` or `:=` of a variable declaration (§8.2: `DECLARE` in a body, or a declaration between `AS` and `BEGIN`), with `L` as its whole value | `;` |
| 5 | Message of `SIGNAL` / `RESIGNAL` | `SET MESSAGE_TEXT =` | `;` |

Positions 3 and 4 come from the resolver of §8.6 (`resolveSqlScriptSymbols`), so they hold only inside routines with a SQLScript body. A routine parameter's default and the `=>` of an anonymous block's parameters are not offered.

**Split point.** The cursor offset. It moves only where a split there would break something, in this order:

1. Between the two quotes of `''` (the split would leave an unclosed literal): to after the pair, or to before it when after would be the closing quote.
2. Inside a placeholder: after its sign and before the end of its name, where the sign is `:` (not part of `::`) or `?` and the name is a run of letters, digits, `_`, `#` and `$`. The point moves to before the sign. When that is the start of the value, it moves to the end of the name instead. Rename reads the placeholders of each literal (§8.3 row 11), so a cut placeholder would drop out of Rename and Find All References.

Anywhere else, including inside a word, the split falls exactly at the cursor: the parts concatenate to the same value. The action is not offered when the point is at the start or the end of the value, or when one part would be `' '`.

**Edits.** `p` is the literal's prefix as written (none, `N` or `n`). With `hanasql.format.spacesAroundOperators` on (default), the operator is ` || `, otherwise `||`.

| Title | Inserted at the split point |
| :--- | :--- |
| `Split string literal` | `'`, the operator, `p'` |
| `Split string literal onto a new line` | `'`, a line break, the indent, `\|\|`, a space when the operator has spaces, `p'` |

The indent of the new line is the leading whitespace of the line holding `L`'s opening quote plus one indent unit of the SQL formatter (`hanasql.format.indentSize` / `indentStyle`, falling back to the editor's tab size and `insertSpaces`), and one more for each parenthesis that the line opens before `L` and that is still open there. The formatter puts a line it breaks before `||` at that indent too (`sql-formatting.md` §4.6), so formatting moves only what no longer fits. The line break is the document's.

```sql
-- before (cursor after "FROM t1 ")
EXEC 'SELECT a, b FROM t1 WHERE a > 0';
-- Split string literal
EXEC 'SELECT a, b FROM t1 ' || 'WHERE a > 0';
-- Split string literal onto a new line
EXEC 'SELECT a, b FROM t1 '
    || 'WHERE a > 0';
```

### 10.4 Join string literals

Offered when the cursor, or the whole selection, is on a literal `S` (from its first character to its last, prefix and quotes included) that belongs to a **constant chain**: the longest run `S1 || S2 || ... || Sk` (`k ≥ 2`) of code tokens around `S` where

- every `Si` is a closed `string` token with the same prefix as `S1`, compared without letter case, and that prefix is none or `N`;
- `S1` does not follow a `typed-literal-prefix` word, `*`, `/`, `%`, `+` or `-`, and `Sk` is not followed by `*`, `/`, `%`, `+` or `-` (the run is shortened from that end instead, and the action is not offered when fewer than two literals are left);
- there is no comment between `S1` and `Sk`;
- no `Si` has the value `''` or `' '`;
- without `N`, the joined value has at most 5000 characters.

In a longer chain with other operands (`'a' || 'b' || :v || 'c'`), only the run of literals around the cursor is joined (`'ab' || :v || 'c'`). `||` is associative and a literal is never `NULL`, so the value is the same.

**Edit.** Title `Join string literals`. The text from `S1`'s first character to `Sk`'s last is replaced by `S1`'s prefix, `'`, the texts between the quotes of `S1` ... `Sk` (escapes kept as written), and `'`. Line breaks and spaces between the operands go away.

### 10.5 Dynamic SQL after a split

A **static SQL string** is one closed literal, or a run `S1 || ... || Sk` as in §10.4 without its last two conditions (operand values and length), that makes up the whole SQL position of `EXEC` / `EXECUTE IMMEDIATE`. The analyzers read its joined value as they read a single literal: `HANA-SYN-029` and `HANA-SYN-043` (`syntax-rules.md`), `HANA-SEC-001` (`security-rules.md`) and `HANA-PERF-006` (`performance-rules.md`). A split therefore never turns a check off or a finding on. The SQLScript Code Analyzer of the database checks only a single literal; that is a limit of that tool, not of this extension.

### 10.6 Scope and implementation

- **Languages:** every SQL language of §1.1. Positions 3 and 4 occur only in SQLScript bodies.
- **Setting:** `hanasql.sql.enableIntelliSense`, as for §8.
- **Not covered:** JavaScript strings in `.xsjs` / `.xsjslib` (VS Code's JavaScript tooling), Classic KV string values, CDS, quoted identifiers.
- **Code:** the shared reader of literals and static SQL strings in `src/analyzer/string-literals.ts`; the pure refactor logic in `src/sql/string-literal-refactor.ts` (`stringLiteralRefactors(text, start, end, options)` returns titles and edits); the `CodeActionProvider` in `src/sql/providers.ts` only reads the settings and maps offsets to ranges.

### 10.7 Tests

`test/string-literal-refactor.test.ts`:

- each position of §10.3, positive and negative: a literal in `COMMENT ... IS`, a function argument, a `WHERE` comparison, an `UPDATE ... SET`, a `SELECT` list, an assignment outside a body, an assignment without `;`;
- split points: `''` pairs (also next to the closing quote), exactly at the cursor inside a word, `:name`, `::name` and `?n` placeholders (also at the start of the value), the edges of the value, a `' '` part;
- prefixes: `N'`, `n'`; refused: `X'`, `DATE'...'`, `DATE '...'`, an unclosed literal, an arithmetic neighbour, a value over 5000 characters without `N`;
- the new-line variant with spaces, tabs and an indented line; the operator without spaces;
- join: whole chains, runs inside longer chains, a selection, mixed prefixes, comments, arithmetic neighbours at both ends, `''` and `' '` operands, the 5000-character limit;
- every split followed by a join gives back the original text;
- a split dynamic SQL literal keeps its `HANA-SYN-043` and `HANA-SYN-029` findings and gets no `HANA-SEC-001`.

---

## 11. Target Platform Set `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA Developer Guide, "The SAP HANA XS Application Descriptor", "The Application-Access File" (`.xsapp` and `.xsaccess` mark an XS Classic application package)
> Source: SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "The SAP HDI Container Configuration File"
> Source: SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "The SAP HDI Container Configuration File"
> Source: SAP HANA Developer Guide for SAP HANA XS Advanced Model (SAP Web IDE), "The MTA Development Descriptor"

The analyzers, the SQL IntelliSense of this file and the XSJS TypeScript plugin read one resolved set of target platforms. A workspace can name several platforms, for example XS Classic and HDI during a migration.

### 11.1 Settings

| Setting | Values | Default | Meaning |
| :--- | :--- | :--- | :--- |
| `hanasql.targetPlatforms` | array of `xsc`, `xsa`, `hdi`, `cloud` | `[]` | The platforms the workspace deploys to. Empty: §11.2 steps 2 to 4 decide. |
| `hanasql.analyze.targetPlatform` | `auto`, `xsc`, `xsa`, `hdi`, `cloud` | `auto` | Single-value form. Read only when `hanasql.targetPlatforms` has no known value. |

- `xsa` is read as `hdi`. An XS Advanced database module deploys through HDI, the catalogs always tag `[XSA]` and `[HDI]` together, and no rule tells them apart.
- Unknown values and duplicates are ignored. A list with only unknown values counts as empty.

### 11.2 Resolution

The first step that gives platforms wins:

1. `hanasql.targetPlatforms` with at least one known value: those platforms.
2. `hanasql.analyze.targetPlatform` other than `auto` (an unknown value counts as `auto`): that platform.
3. Workspace markers (§11.3): the union of their platforms.
4. Every platform: `xsc`, `hdi`, `cloud`.

The resolved set is never empty and is kept in the order `xsc`, `hdi`, `cloud`. The full set behaves like the former single value `auto` in every rule (§11.4). Code: `resolveTargetPlatforms` in `src/analyzer/target-platforms.ts` (pure). `src/analyzer/platform-tracker.ts` reads the settings on every request and keeps the marker list.

### 11.3 Workspace markers

| File name | Platforms | Reason |
| :--- | :--- | :--- |
| `.xsapp` | `xsc` | XS Classic application descriptor |
| `.xsaccess` | `xsc` | XS Classic application-access file |
| `.hdiconfig` | `hdi`, `cloud` | HDI container configuration. HDI containers run on SAP HANA Platform and on SAP HANA Cloud, and the file does not say which. |
| `mta.yaml` | `hdi`, `cloud` | MTA development descriptor of an XS Advanced or SAP HANA Cloud application |

- **Search:** every workspace folder, glob `**/{.xsapp,.xsaccess,.hdiconfig,mta.yaml}`, without `**/node_modules/**`, at most 200 files. The base name must equal a marker exactly.
- **When:** only while steps 1 and 2 give nothing. The search runs again when a setting of §11.1 changes, when a marker file is created or deleted, when a folder comes or goes (below), and when workspace folders are added or removed. Until the first search ends, step 4 applies.
- **Folders:** VS Code reports a folder that is deleted, moved or renamed as a whole by one event, without the files in it. On Linux so does a new folder that already has files. So a deleted path with a known marker below it starts the search, as does a created path that is a folder. Of up to 20 created paths, each is looked up; more of them start the search without a look. On Linux, what happens later in such a new folder is reported by the watchers of `workspace-index.md` §4.2 (New folders on Linux). Paths below `node_modules` do not count.
- **Pace:** the events of 300 ms lead to one search, and the next one starts only when it has ended.
- **Mixed workspaces:** XS Classic and HDI markers together give all three platforms.
- **Cloud:** no marker means SAP HANA Cloud alone. A Cloud-only workspace sets `["cloud"]`.

### 11.4 Predicates

Every platform-dependent rule uses one of these predicates. Each is true for the full set exactly when the former `auto` applied the rule. In a mixed set, a rule does not raise a severity for one platform if another target accepts the code. Migration hints stay on while any target is not XS Classic.

| Predicate | True when | Used by |
| :--- | :--- | :--- |
| **available** | the entry's catalog tags meet the set (`[XSC]` → `xsc`; `[XSA]`, `[HDI]` → `hdi`; `[CLOUD]` → `cloud`) | completion filtering (§11.5); `HANA-LINT-204` (`configuration-rules.md`); `HANA-LINT-705`, when `xsc` is in the set, and `HANA-LINT-706` (`odata-rules.md` §3.5, §3.6) |
| **cloud only** | the set is `cloud` alone | `HANA-PERF-001` / `002` (`performance-rules.md`), `HANA-LINT-107` (`calculationview-schema.md`) and `HANA-MIG-030` (`migration-xsc-to-hdi.md` §4) as `error`; `SYSTEM` layer reported by `HANA-LINT-203`; the words reserved on SAP HANA Cloud only (catalog role `reserved-cloud`) as reserved in `HANA-SYN-045` and in the `NOT` / `OVER` operand checks of `HANA-SYN-025` item 7 (`syntax-rules.md`); Cloud columns and Cloud values first on the cards (§7.4, `configuration-rules.md` §3.2) |
| **targets cloud** | `cloud` is in the set | the `Deprecated` tag and the deprecation note of `CE_*` operators (§2.3); `HANA-MIG-030` reported (`warning` in a mixed set); Cloud values of configuration parameters checked and offered |
| **targets on-premise** | `xsc` or `hdi` is in the set | Platform values of configuration parameters checked and offered; the `SYSTEM` layer offered |
| **XS Classic only** | the set is `xsc` alone | migration rules off (`migration-xsc-to-hdi.md`: `HANA-MIG-*`) |
| **no XS Classic** | `xsc` is not in the set | a `.calculationview` validated as an XS Advanced one (`HANA-LINT-103`, `HANA-LINT-107`, `HANA-PERF-106` – `108`); `HANA-MIG-010` in `hanasql` / `sql` files; `HANA-LINT-301` / `302` selection (`naming-rules.md` §2.3); XSJS strict-mode errors dropped (`xsjs-language-service.md` §3.1) |

### 11.5 IntelliSense

- **Completion** offers only available entries: built-in functions (global, `SYS.` and library members), keywords, data types, constants, `::` system variables, the built-in libraries after `USING` and `SYS.`, schema objects (§7.3) and configuration files, sections and keys (`configuration-rules.md` §3.1). A catalog word without `platforms` is available everywhere. Block snippets and local symbols are not filtered.
- **Hover and signature help** still show an entry that is not available: the name is already in the text. The card gets one more line, `_Not documented for the target platforms_` followed by the badges of the set (`` `[XSC]` ``, `` `[HDI]` ``, `` `[CLOUD]` ``), after the platform badges of the entry. Configuration parameters keep their behaviour: the card shows only parameters of the target, and `HANA-LINT-204` reports the others.
- **Library data:** `SQL_BUILT_IN_LIBRARIES` carries `platforms`, written by `scripts/build-sql-catalog.js`. The library card shows them as badges instead of the description.

### 11.6 Consumers

- **Analyzer:** `AnalyzerOptions.targetPlatforms`, the resolved set (`src/analyzer/types.ts`). An empty or missing set counts as every platform.
- **SQL IntelliSense:** `SqlIntelliSenseOptions.targetPlatforms`.
- **XSJS TypeScript plugin and content mapper:** the `configurePlugin` payload `{ enabled, targetPlatforms, dialect }` (`xsjs-language-service.md` §4.3), sent again when the set changes.
- **XSJS library hover:** the `[XSA]` note on top-level `const` is shown unless the set is `xsc` alone.

### 11.7 Tests

`test/target-platform.test.ts`:

- reading the list: `xsa` as `hdi`, unknown values, duplicates, order, a non-array value;
- precedence: list over single value, single value over markers, markers over the fallback; `auto` and unknown single values;
- markers: each marker, nested paths and both separators, mixed markers, names that only contain a marker (`x.xsaccess`, `.hdiconfig.bak`); which deleted paths have a known marker at or below them;
- the full set gives the same diagnostics and completions as no option;
- single sets, the mixed sets `["xsc", "xsa"]` (migration hints and XS Classic naming on) and `["hdi", "cloud"]` (`CE_*` stays a warning); `HANA-MIG-030` for every set (`test/migration-cloud.test.ts`);
- completion filtering: `xsc` hides a Cloud-only function, data type and schema object, and `cloud` hides an XS Classic-only function; a mixed set offers the union; the hover note for an entry outside the set.

`test/host/workspace-platforms.test.ts`, in a VS Code extension host: a folder with a marker is created, moved out of the workspace and back, and deleted on disk and in VS Code, and the set follows each time.

---

## 12. Expand `*` into Columns `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SELECT Statement (Data Manipulation)" § `<select_list>`, § `<from_clause>`; "CREATE TABLE Statement (Data Definition)" § HIDDEN
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "Reserved Words"
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "SELECT Statement (Data Manipulation)", "Reserved Words" (same rules as the Platform topics)

A code action of kind `refactor.rewrite`, titled `Expand * into columns`, replaces a `*` or `<qualifier>.*` item of a select list with the columns it stands for. It is offered only when every column is known, so that the new list returns the same columns as the `*`. On a list with several star items, `Expand all * into columns` replaces all of them in one edit. On a `*` that `HANA-PERF-004` reports (`performance-rules.md`), the expansion is offered as the preferred QuickFix of the warning (§12.2).

### 12.1 Facts the action relies on

| Fact | Consequence |
| :--- | :--- |
| A select item `*` gives the columns of every item of the `FROM` clause, in their order; `<table_name>.*` gives those of one item. | A `*` expands to the columns of every table reference of its query, a `<qualifier>.*` to those of the reference that the qualifier names. |
| A column declared `HIDDEN` is not part of a `*`. | Hidden columns are left out. |
| A column name of one table reference may be written without a qualifier; a name that several references have must be qualified. | §12.4 decides when a column takes a qualifier. |
| A reserved word, and a name that is not an upper-case undelimited identifier, must be written in double quotes. | §12.5. |

### 12.2 Where it is offered

The cursor, or the whole selection, is on a **star item**: the token `*` of a select list together with its qualifier (`o.*`, `"SALES"."ORDERS".*`), from the first character of the qualifier to the `*`. The item is one of the items that `readSelect` (`src/analyzer/query-shape.ts`) splits from the list at depth 0. Therefore none of these is a star item: `COUNT(*)` and any other `*` in an argument list, the operator `*` (`a * b`), a `*` outside a select list (`WHERE a * 2 > 1`).

**As a QuickFix of `HANA-PERF-004`.** The warning runs from the `SELECT` to the first star item of its list, so its last character is the `*` it reports. For each `HANA-PERF-004` diagnostic of the request (`context.diagnostics`), the action is offered with kind `quickfix`, `isPreferred` and the diagnostic in its `diagnostics`, from any cursor position or selection that the diagnostic's range touches, including the `SELECT`. It expands the star items of the reported list, not a `*` at the cursor:

- **One star item, or one that cannot be expanded:** `Expand * into columns` for the reported `*`, with the edits that the refactor gives on that `*` (§12.3–§12.6); when the refactor would not be offered there, neither is the QuickFix. In `SELECT o.*, m.*` with the columns of `m` unknown, it expands `o.*`, and the next analysis reports `m.*`, which gets no QuickFix.
- **Several star items, each of which the refactor would expand:** `Expand all * into columns`, which expands every star item of the list, so that the warning goes for the whole list. A diagnostic whose last character is no longer a `*` (an older analysis of a changed document) gets none. The suppression QuickFixes of the warning (`rule-suppression.md` §5) stay as they are.

**Expand all `*` into columns.** With the cursor or selection on a star item of a list that has several, each of which the refactor would expand, a second `refactor.rewrite` action, titled `Expand all * into columns`, replaces every star item of the list. The items are expanded from left to right, each as §12.3–§12.6 lay out one item, on the text that the items before it give, so a column of an earlier item counts for the quoting, the qualifiers and the line length of a later one. The result is one edit, from the start of the first changed text to the end of the last. Other items of the list stay as they are (`SELECT id, o.*, 1 AS flag, c.*`).

**No duplicate entry.** When a response holds a QuickFix, it does not also hold a `refactor.rewrite` action with the same edit: `Expand * into columns` for the `*` that a one-star QuickFix expands, `Expand all * into columns` for the list that an all-star QuickFix expands. A refactor with another edit stays: on `o.*` of `SELECT o.*, c.*` with the warning, the menu lists the QuickFix `Expand all * into columns` and the refactor `Expand * into columns` for `o.*` alone. On `c.*`, past the range of the warning, the request holds no diagnostic, and both are refactors. A `*` without the diagnostic keeps the refactor: the second star item of a list, the `*` of `EXISTS (SELECT * ...)`, which the rule leaves out, a file or line where the rule is off or suppressed. A request that asks only for refactors (`context.only` is `refactor` or `refactor.rewrite`) gets the refactor on a reported `*` as well, since no QuickFix is listed there; one that asks only for `quickfix` gets no refactor.

### 12.3 Sources and their columns

The table references of the query that holds the item come from the `FROM` clause, read as for completion (`workspace-index.md` §6.3, `visibleSources` in `src/sql/column-scope.ts`):

- tables, views, synonyms and table functions with a `RETURNS TABLE` clause of the workspace schema index, CDS entities included;
- the queries of a `WITH` clause and derived tables, through their own select lists;
- table variables and table parameters (`:lt`) with a declared table type or a known assigned query.

The action is **not offered** when one of the references that the item reads:

- has no known columns, or a column list that misses columns (`complete` is `false`);
- has a column list that a revision of the database may change (`revisable`: system views, and calculation, attribute and analytic views);
- has a column without a name (an expression without an alias in a derived table);
- has two visible columns of the same name, and no qualifier can tell them apart;
- is not named by exactly one reference (`<qualifier>.*` with no or several references of that name).

The columns follow the order of the index. For a CDS entity that order may differ from the order of the table in the catalog (`workspace-index.md` §2.4); the expanded list fixes the order that the index gives.

### 12.4 Qualifiers

| Item | Qualifier of each column |
| :--- | :--- |
| `<qualifier>.*` | the qualifier as written, parts joined by `.` (`o.`, `"SALES"."ORDERS".`) |
| `*`, several references | the name that the query calls the reference, as written: its alias, else the last part of its name, `:lt` for a table variable without alias |
| `*`, one reference | none, unless the statement already writes a qualified column of the reference (`<name>.<column>` or `<name>.*`, where `<name>` is what the query calls it): then that name |

With several references, the action is not offered when two of them have the same name or one has none.

The statement is the code between the `;` before and the `;` after the item; in a routine body it starts after the last `BEGIN` before the item.

### 12.5 Quoting

A column name is written in double quotes, with `"` doubled inside, when

- it is not an upper-case undelimited identifier (`[A-Z_][A-Z0-9_#$]*`), or it is a reserved word (catalog role `reserved`); or
- the statement **quotes its names**: it has a quoted identifier that would be valid without quotes (`"SALES"`, `"ID"`). A quoted name that needs its quotes (`"shop::Orders"`) does not count.

Otherwise the name is written bare.

### 12.6 Layout

Options: `hanasql.format.oneItemPerLine`, `maxLineLength`, `commaPosition`, `spaceAfterComma`, `embeddedQueryLayout`, the indent unit of §10.3, and the document's line break. On code that the formatter has laid out, the result is laid out as the formatter lays it out: formatting it again changes nothing.

- **Inline:** the columns joined by `,` (and a space with `spaceAfterComma`) replace the item. Used for one column, and for several when `oneItemPerLine` does not hold `select` and the line stays within `maxLineLength` (`0`: no limit; a tab counts as the editor's tab size).
- **Filled lines:** when `oneItemPerLine` does not hold `select` and the inline columns would pass `maxLineLength`, the list is wrapped as the formatter wraps a long line (`sql-formatting.md` §4.6). The text from the start of the line of the item to the end of the select list is read as one line: the item replaced by the inline columns, and every line break joined (after `,` as the space of `spaceAfterComma`, elsewhere as one space). It is then cut greedily: a token that would pass the limit ends the line at the best break point before it (the lowest depth of parentheses and `CASE` expressions, counted from the start of the line of `SELECT`, then after `,`, before the `WHEN` or `ELSE` and then the `THEN` or `END` of a `CASE`, before `AND` / `OR` other than the `AND` of `BETWEEN`, before a binary `||`, `+`, `-`, `*`, `/`, `%`, then before the owner of a group that stays whole, then the rightmost; never inside the arguments of a type that fits); on the line of `SELECT`, the text up to `SELECT` stays as it is and takes no break. The first line keeps its indent. Every other line gets the indent of a continuation line (`sql-formatting.md` §4.6): one unit deeper than its base, and one more for each open parenthesis, but always deeper than the line that holds the innermost one. The base is the **clause column**, or, when a line from the one after `SELECT` to that of the item starts with the `END` of a `CASE` or a `)`, the indent of the last such line. Parentheses count from the base line on. The commas stay at the line ends whatever `commaPosition` says, as the formatter writes them in a filled list.
  - The lines before the line of the item stay as they are: the formatter fills a line from its start, so on code it laid out they come out the same, even where it broke a `CASE` into lines of its own.
  - When a `CASE` follows the item in the list, the part ends with the line of the item, since the formatter may break the `CASE` into lines of its own; the lines after it stay as they are.
  - A clause that follows on the same line (`FROM`) moves to a new line at the clause column.
  - When the part holds a comment, the action uses one column per line.
- **One column per line:** otherwise (`oneItemPerLine` holds `select`, or the filled lines hold a comment), as the formatter breaks a select list (`sql-formatting.md` §4.4).
  - The item starts its line (only white space before it, or white space and a leading `,`): the first column takes the item's place, every other one goes on a new line at the item's column.
  - Otherwise the first column moves to a new line too, and the white space before the item goes away; the column is the **clause column** plus one indent unit. A comment before the item stays where it is, and the line break follows it.
  - `commaPosition: trailing`: each line but the last ends with `,`. `leading`: each new line starts with `, `, placed two characters before the item column when that column is indented by at least two spaces, else right after the indent.
  - A clause that follows on the same line (`FROM`) moves to a new line at the clause column. A `,`, `)` or `;` stays after the last column.

The **clause column** is where the formatter puts the clauses of the query (`FROM`, `WHERE`, set operators). The first rule that applies gives it:

| # | Condition | Clause column |
| :-: | :--- | :--- |
| 1 | `SELECT` starts its line | the column of `SELECT` |
| 2 | the token after the select list (`FROM`, `INTO`, `WHERE`, a set operator) starts its line | the column of that token |
| 3 | `SELECT` is an embedded query (`sql-formatting.md` §5.1: after `RETURN`, or after at most three tokens that end with `=` or `:=`) and `embeddedQueryLayout` is `aligned`, without its fallbacks to `hanging` (tabs, or a `SELECT` past half of `maxLineLength`) | the column of `SELECT` |
| 4 | `SELECT` is an embedded query, any other layout | the indent of the line plus one indent unit |
| 5 | `SELECT` follows `(` | the indent of the line plus one indent unit |
| 6 | otherwise | the indent of the line |

Rules 3 to 6 apply to a query that is still on one line.

```sql
-- oneItemPerLine without select, maxLineLength 60 (cursor on *)
    lt = SELECT o.ID AS ORDER_ID, c.*
        FROM orders o
        JOIN customers c
            ON c.ID = o.CUSTOMER_ID;
-- Expand * into columns
    lt = SELECT o.ID AS ORDER_ID, c.ID, c.NAME, c.REGION,
            c.CREATED_AT, c.CREDIT_LIMIT
        FROM orders o
        JOIN customers c
            ON c.ID = o.CUSTOMER_ID;
``` The action does not move `SELECT` itself: under `newLine`, and before `SELECT` in `INSERT INTO t SELECT`, formatting moves it afterwards.

```sql
-- before (cursor on *)
SELECT * FROM "SALES"."ORDERS" o JOIN "SALES"."CUSTOMERS" c ON c."ID" = o."CUSTOMER_ID";
-- Expand * into columns (defaults)
SELECT
    o."ID",
    o."CUSTOMER_ID",
    o."AMOUNT",
    c."ID",
    c."NAME"
FROM "SALES"."ORDERS" o JOIN "SALES"."CUSTOMERS" c ON c."ID" = o."CUSTOMER_ID";
```

### 12.7 Scope and implementation

- **Languages:** every SQL language of §1.1: `.sql` scripts, the bodies of routine artifacts, views.
- **Setting:** `hanasql.sql.enableIntelliSense`, for the refactor and the QuickFix of `HANA-PERF-004` alike. Without the workspace schema index only the references whose columns the file gives count (table variables, `WITH` queries, derived tables over them).
- **Not covered:** CDS projections, a `*` in `COUNT(*)` and other arguments. A list with a star item that cannot be expanded gets no `Expand all * into columns`: the new list would not return the same columns. A star item of another query of the statement (a subquery, the other branch of a `UNION`) belongs to another list.
- **Code:** the pure logic in `src/sql/star-expansion.ts`: `expandStarRefactor(text, start, end, index, options)` returns the title, the edits and the offset of the expanded `*`; `expandAllStarsRefactor(text, at, index, options)` does the same for every star item of the list that holds the star item whose `*` is at offset `at`, or returns `null` when the list has fewer than two star items or one cannot be expanded; `starExpansionActions(text, start, end, diagnosed, kinds, index, options)` gives the QuickFixes for the reported ranges `diagnosed` and the refactors at the cursor without the duplicates, for the kinds that the request accepts. The `CodeActionProvider` in `src/sql/providers.ts` reads the settings, picks the `HANA-PERF-004` diagnostics of the extension (source `SAP HANA`) from `context.diagnostics`, and maps offsets to ranges; it provides the kinds `quickfix` and `refactor.rewrite`. The analyzer stays as it is: the fix is computed only when actions are requested, so analysis does no extra work per keystroke.

### 12.8 Tests

`test/star-expansion.test.ts`:

- one reference: bare names, qualified when the statement qualifies a column, `<alias>.*`, `DISTINCT` and `TOP`;
- several references: every column qualified with alias or name, `<alias>.*` of one of them, a parenthesized join;
- table variables and table parameters, `WITH` queries, derived tables, a table function, a view, a CDS entity;
- hidden columns left out;
- quoting: names that need quotes, reserved words, a statement that quotes its names, one whose quotes are all needed;
- layout: inline without `select` in `oneItemPerLine`, one per line by default, filled lines past `maxLineLength` without `select` in `oneItemPerLine` (items before the star item on earlier lines, depth and operator break points, the indent inside parentheses and after the lines of a subquery or a `CASE`, `BETWEEN`, `spaceAfterComma`, leading commas, a comment in the line, the clause after it on the same line), at `maxLineLength`, trailing and leading commas, tabs, an item that starts its line, a `FROM` on the same line, a subquery; each rule of the clause column, with the `aligned` fallbacks;
- the formatter's layout: on statements that the formatter laid out (top level, `DISTINCT` and `TOP`, other items before the `*`, `lt =`, `RETURN`, set operators, `INSERT ... SELECT`, subqueries, derived tables, `WITH` queries), for each `embeddedQueryLayout`, each `commaPosition`, and indents of 4 and 2 spaces and tabs, formatting the result changes nothing; so it does with `oneItemPerLine` without `select`, at the default line length and at line lengths that fill several lines, with expressions, functions, string concatenation and `CASE` before and after the star item in the list.
- not offered: unknown and incomplete references, system and calculation views, unnamed and duplicate columns, two references of one name, `COUNT(*)`, `a * b`, `*` in `WHERE`, the cursor away from the item.
- the QuickFix of `HANA-PERF-004`, on the diagnostics of the analyzer: offered from every position of the diagnostic's range, with the refactor's edits for the reported `*`; not offered when the columns are unknown or incomplete, or when the range no longer ends at a `*`; no refactor for a `*` with the QuickFix; the refactor for a `*` without the diagnostic (a second star item, `EXISTS (SELECT * ...)`, a suppressed warning); requests for `quickfix` only and for `refactor.rewrite` only; after the QuickFix, the analyzer reports no `HANA-PERF-004` for that `*`, and formatting the result changes nothing.
- `Expand all * into columns`: as the QuickFix on a list of several star items, qualified and bare, with other items between them, and as the refactor without the diagnostic; the edit equals the single expansions applied one after another; the single refactor beside it; not offered for one star item, or when one star item cannot be expanded (the QuickFix then expands the reported `*`); star items of a subquery and of a `UNION` branch stay; after it, the analyzer reports no `HANA-PERF-004` for the list, and formatting the result changes nothing. In the extension host (`test/host/workspace-index.test.ts`): the preferred QuickFix on the `SELECT` of the warning, listed once on the `*`, the refactor in a request for `refactor.rewrite`, and the warning gone after the edit; on `SELECT o.*, c.*`, the QuickFix `Expand all * into columns` and the single refactor on `o.*`, both refactors on `c.*`, and the warning gone after the QuickFix.

---

## 13. Generate Statements for Database Objects `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SELECT Statement (Data Manipulation)", "INSERT Statement (Data Manipulation)", "UPDATE Statement (Data Manipulation)", "DELETE Statement (Data Manipulation)", "UPSERT Statement (Data Manipulation)" § `WITH PRIMARY KEY`
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "CALL Statement (Procedural)" § `<proc_param>`
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "GRANT Statement (Access Control)" § `<object_privilege>`, § `<object_name>`; "REVOKE Statement (Access Control)"
> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "DROP TABLE Statement (Data Definition)", "DROP VIEW Statement (Data Definition)", "DROP SEQUENCE Statement (Data Definition)", "DROP SYNONYM Statement (Data Definition)", "DROP PROCEDURE Statement (Procedural)", "DROP FUNCTION Statement (Procedural)", "DROP TYPE Statement (Procedural)", "DROP LIBRARY Statement (SQLScript)"

The extension writes a statement for an object of the workspace schema index (`workspace-index.md`): the column list of a `SELECT`, the columns and values of an `INSERT`, the key condition of an `UPDATE`, the arguments of a `CALL`. The statement is a snippet: its values, the grantee, the privilege and an unknown schema are tab stops.

### 13.1 Facts the statements rely on

| Fact | Consequence |
| :--- | :--- |
| `UPSERT ... VALUES (...) WITH PRIMARY KEY` finds the row by the primary key among the values. | `UPSERT` needs a primary key, and lists every column. |
| An argument of a procedure is bound by name with `<parameter> => <value>`. A tabular `OUT` parameter takes `?`; a tabular `IN` parameter takes a table or a view. | `CALL` names every parameter; the value of a table-typed `IN` parameter is a name. |
| The object privileges and the objects they apply to (table below). The object of `GRANT` / `REVOKE` is a table, view, sequence, procedure, function or synonym. | No `GRANT` / `REVOKE` for table types and libraries. |
| `DROP [PUBLIC] SYNONYM`, `DROP TYPE` for a table type. | §13.4 `DROP`. |

| Object | Privileges, first the default |
| :--- | :--- |
| table | `SELECT`, `INSERT`, `UPDATE`, `DELETE`, `ALTER`, `DROP`, `INDEX`, `REFERENCES`, `TRIGGER`, `UNMASKED`, `ALL PRIVILEGES` |
| view | `SELECT`, `INSERT`, `UPDATE`, `DELETE`, `ALTER`, `DROP`, `UNMASKED`, `ALL PRIVILEGES` |
| sequence | `SELECT`, `DROP` |
| procedure, function | `EXECUTE`, `DEBUG`, `ALTER`, `DROP` |
| synonym | those of its target; with a target the index does not hold: `SELECT`, `INSERT`, `UPDATE`, `DELETE`, `EXECUTE` |

### 13.2 The object description

The generator reads a plain description of the object, so that the live catalog can give one as well:

| Field | Meaning |
| :--- | :--- |
| `kind` | `table`, `view`, `tableType`, `procedure`, `function`, `library`, `synonym`, `sequence` |
| `schema` | the schema; `null` when it is not known |
| `name` | the name after the schema, normalized and without quotes: `ORDERS`, `app.db::Orders`, `app.db::Model.Item`, `pkg/CV_SALES` |
| `returnsTable` | a table function |
| `columns` | every column in order, with `hidden`; absent when the list is not known in full |
| `primaryKey` | the primary key columns; absent without one |
| `uniqueKeys` | the column lists of the unique keys |
| `parameters` | every parameter in order, with its mode and whether it has a table type; absent when the list is not known in full |
| `target` | a synonym: the description of the object it stands for; absent when unresolved |

From the index (`describeObject`):

- `name`: `<namespace>::<name>` with the namespace of `workspace-index.md` §3.2 (the package of an object named by its file); a view of the repository `<package>/<name>` with the schema `_SYS_BIC` (§2.11).
- `columns`: of tables and table types, when `knowsEveryColumn` holds; of views and table functions (through their table type, §3.3), the result columns (`resultOf`) when they are complete, each has a name and no name occurs twice.
- `primaryKey`: `SchemaIndex.primaryKeyOf` (§3.9, the primary key alone); `uniqueKeys`: the others of `SchemaIndex.uniqueKeys`.
- `parameters`: when `parametersComplete` is not `false`. A parameter has a table type when its type starts with `TABLE` or names a table type or table of the index.
- `target`: `SchemaIndex.follow`, when it is `complete`.

### 13.3 Names and placeholders

- **Object:** `<schema>.<name>`. A name part is written bare when it is an upper-case undelimited identifier (`[A-Z_][A-Z0-9_#$]*`) and no reserved word, otherwise in double quotes with `"` doubled. A public synonym (schema `PUBLIC`) has no schema.
- **Unknown schema:** a tab stop `"<schema>"`: objects of HDI containers, CDS entities without `@Schema`, objects of scripts without `SET SCHEMA`.
- **Columns and parameters:** as name parts.
- **Values:** a tab stop `?` for each value (`VALUES`, `SET`, `WHERE`, arguments); `"<table>"` for a table-typed `IN` parameter.
- **Privilege:** a choice of the privileges of §13.1, the first by default.
- **Grantee:** a tab stop `"<grantee>"`.

The tab stops follow the order of the text. With every tab stop at its default, the statement is valid SQL and the analyzer reports nothing on it. The one exception is the migration hint `HANA-MIG-011` on a view of the repository (`_SYS_BIC`) when the target platforms include HDI: such a view exists only on XS Classic.

### 13.4 Statements

The object that a statement reads or writes is the object, or the `target` of a synonym; the statement names the object itself.

| Statement | Offered for | Text |
| :--- | :--- | :--- |
| `SELECT` | tables, views, table functions, with at least one column that is not `hidden` | `SELECT <columns> FROM <object>;`; a table function `FROM <object>(<value>, ...)`, one value for each parameter. Hidden columns are left out, as `*` leaves them out. Needs the parameters of a table function. |
| `INSERT` | tables | `INSERT INTO <object> (<columns>) VALUES (<value>, ...);` |
| `UPDATE` | tables with a key and a column outside it | `UPDATE <object> SET <column> = <value>, ... WHERE <key column> = <value> AND ...;` |
| `DELETE` | tables with a key | `DELETE FROM <object> WHERE <key column> = <value> AND ...;` |
| `UPSERT` | tables with a primary key | `UPSERT <object> (<columns>) VALUES (<value>, ...) WITH PRIMARY KEY;` |
| `CALL` | procedures | `CALL <object>(<parameter> => <value>, ...);` every parameter in declaration order, also those with a default |
| `GRANT` | tables, views, sequences, procedures, functions, synonyms | `GRANT <privilege> ON <object> TO <grantee>;` |
| `REVOKE` | as `GRANT` | `REVOKE <privilege> ON <object> FROM <grantee>;` |
| `DROP` | every object | `DROP TABLE`, `VIEW`, `TYPE` (table types), `PROCEDURE`, `FUNCTION`, `LIBRARY`, `SYNONYM` (`PUBLIC SYNONYM` for a public one), `SEQUENCE` |

- A CDS entity is a table, a CDS view a view.
- `INSERT`, `UPDATE`, `UPSERT` list every column, hidden ones included; `UPDATE` sets each column outside the key.
- The **key** of `UPDATE` and `DELETE` is the primary key, else the first unique key. A table without either gets neither statement: no condition would address one row, and a statement without `WHERE` changes every row.
- A statement that needs the columns or the parameters is not offered when the description has none.

### 13.5 Layout

The statement is written on one line and laid out by the SQL formatter with the `hanasql.format` settings (`sql-formatting.md`), `trailingSemicolon` kept: formatting it again changes nothing. The choice of privileges follows `keywordCase`. When the formatter changes a token other than its letter case, the statement stays on one line.

```sql
-- Generate UPDATE for SALES.ORDERS (defaults)
UPDATE SALES.ORDERS
SET
    CUSTOMER_ID = ?,
    AMOUNT = ?
WHERE ID = ?;
-- Generate CALL for app.db::GET_ORDERS, a procedure of an HDI container
CALL "<schema>"."app.db::GET_ORDERS"(IV_ID => ?, ET_ORDERS => ?);
```

### 13.6 Entry points

| Entry point | Objects | Where the statement goes |
| :--- | :--- | :--- |
| Code action of kind `refactor.generate`, one per statement: `Generate SELECT for SALES.ORDERS` | the object under the cursor: a reference that hover reads as an object (`workspace-index.md` §6.4), or the name of an object that the document defines | a `.sql` script (`hanasql`): on a new line after the `;` that ends the statement holding the name, else at the end of the document. Other languages: a new untitled `.sql` document. |
| **SAP HANA: Generate SQL Statement…** (`hanasql.generateStatement`) in the Command Palette | a quick pick of the objects of the index (one per name), then of the statements | the cursor of the active editor when its language is one of §1.1; else a new untitled `.sql` document |
| The same command in the Explorer context menu of a file that defines objects (`.hdbtable`, `.hdbview`, `.hdbprocedure`, `.hdbcds`, `.hdbdd`, `.sql`, ...) | the objects of the file; a quick pick when it defines several | a new untitled `.sql` document |

The title names the object as `<schema>.<name>` without quotes, `<name>` when the schema is not known. The quick pick of objects shows the name, the kind and the path. Without the index (`hanasql.sql.workspaceIndex`, `hanasql.sql.enableIntelliSense`) the command says so; with a file that defines no object of the index, it says that.

### 13.7 Scope and implementation

- **Not covered:** `ALTER` statements, `SELECT *` (§12), running the statements, scalar functions in a `SELECT`, the input parameters of calculation views, library members, generated and identity columns (the index does not know them: `INSERT` lists them).
- **Code:** `src/sql/statement-generator.ts` (pure): `describeObject(index, object)`, `generateStatements(description, options)` (title, snippet, and the text with every tab stop at its default), `statementObjectAt(text, offset, index, file)`. `src/sql/vscode-statement-generator.ts`: the code action provider, the commands and the quick picks.

### 13.8 Tests

`test/statement-generator.test.ts`:

- each statement for each kind of object it is offered for: tables, views, table functions, procedures, sequences, table types, libraries, synonyms (resolved, unresolved, public);
- names: a schema, no schema, HDI namespaces, XS Classic `"<schema>"."<package>::<name>"`, file-named objects, CDS entities with and without `@Schema`, a view of the repository, names that need quotes and reserved words;
- keys: primary key of several columns, a unique key only, no key, only key columns, CDS `key` elements;
- the snippet: tab stop order, escapes of `$`, `}` and `\`, the choice of privileges in `keywordCase`;
- the layout: defaults, `keywordCase: lower`, leading commas; formatting the default text again changes nothing;
- every statement, with its tab stops at their default and with values filled in, gives no diagnostic of the analyzer with the index;
- not offered: unknown and incomplete columns and parameters, a cursor away from a name, a name the index does not know, a column name.

## 14. Call Hierarchy: Callers, Callees and Dependent Objects `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "Content Development in SAP HDI"; "SAP HDI Parameters" § `undeploy_dependent_recursively`, § `validate_external_dependencies`
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "EXEC", "EXECUTE IMMEDIATE" § Syntax

Before a signature, the columns of a view or a table change, a developer needs the objects that use it, and their users in turn. HDI deploys the artifacts of a container in the order of their dependencies, and a dependent artifact that no longer fits makes the deployment fail. VS Code's **Call Hierarchy** (Shift+Alt+H, **Show Call Hierarchy**, **Peek Call Hierarchy**) shows this tree one level at a time, in both directions: **incoming** (the users of an item) and **outgoing** (what an item uses). Gated by `hanasql.sql.enableIntelliSense` and `hanasql.sql.workspaceIndex`.

### 14.1 Decisions

| Point | Decision |
| :--- | :--- |
| Items | One tree for routines and for every other object of the index (`workspace-index.md` §1.1). A table, view, table type, synonym or sequence is an item with the symbol kind of Go to Symbol in Workspace (`workspace-index.md` §6.11): a read is a call. No second **Dependencies** view: the Call Hierarchy view already loads one level at a time, switches the direction and opens each place. |
| Uses | A use is a name that Find All References lists (§8.10): the same files, the same names, the same matching, also the names that only may be the object. A name in a position that is not certain to take an object (`May be another element with the same name`) is no use. |
| Synonyms | A synonym is an item of its own: its users are its incoming calls, its target its outgoing call. A chain of synonyms is a chain of levels (`workspace-index.md` §3.3). |
| Calculation views | Items in both directions: the data sources and the shared dimensions (`workspace-index.md` §2.11) are their outgoing calls, and a calculation view that names another one as either is an incoming call of it. The snapshot queries of a view read the view itself, which is no call. An attribute or analytic view calls the tables of its data foundation, an analytic view also the attribute views that it names (`workspace-index.md` §2.16). |
| Library members | No items of their own: `<library>:<member>` is a use of the library. A member that calls another member of its library uses nothing: the library would be its own caller. |
| Dynamic SQL | A name in a string literal is a use as in §8.10 (`EXEC 'CALL p()'`). A statement whose text is built at run time is shown as its own item, since the objects it uses are not known (§14.3). |

### 14.2 Who uses a name

Each use belongs to the item whose definition holds it:

1. the innermost object of the file whose definition (`start` – `end`, `workspace-index.md` §1.1) holds the name: a routine for its body, a view for its query, a table for its foreign keys and associations, a synonym for its target, a CDS entity or view for its elements, associations and sources;
2. else, in a file that is not a script and defines one object, that object: a Classic `.hdbview` `[XSC]` for its `query` and `depends_on`, a calculation view for its data sources and shared dimensions, an attribute or analytic view for its tables and attribute views;
3. else the **file**: a top-level statement of a `.sql` script, a trigger, a role, `hdbgrants`, a synonym configuration, an `extend` of a CDS file, an OData service, table data, a table import, an analytic privilege, a flowgraph.

An entry that names a file (`sql object <package>:<file>.<suffix>`, `"<package>/<file>.<suffix>"` of an OData service) is a use of the objects of the file (§8.10 file name).

The `using` declarations of a CDS file are no uses: they bring a name into the file, and the definitions that use it are the uses. Neither are the name of a definition (`LIBRARY <name>`), the view that a snapshot query in its own file reads, and the view that a passed parameter names (`<targetVariable>`): its data source uses it.

### 14.3 Items

| Item | Name | Detail | Symbol kind | Opens |
| :--- | :--- | :--- | :--- | :--- |
| an object of the index | `[<schema>.]<namespace>::<name>`, as Go to Symbol in Workspace (`workspace-index.md` §6.11) | its container there (`procedure`, `CDS entity`, `calculation view`, ...) and its path: `procedure · db/src/GET_ORDERS.hdbprocedure` | as Go to Symbol in Workspace | its definition, with the name selected; an object named by its file opens at the start of its file |
| a file whose names lie outside every definition (§14.2 rule 3) | the file name | its path | File | the file |
| a name that matches no object of the index | the name as written, normalized: `SYS.DUMMY`, `ORDERS_EXT` | `system view` when the catalog of the extension has it (§7), else `not in the workspace` | Object | the use |
| a statement that builds dynamic SQL: `EXEC` or `EXECUTE IMMEDIATE` whose argument is not a string literal alone, or literals joined by `\|\|` | `dynamic SQL` | `built at run time: objects not known` | String | the keyword |

### 14.4 Calls

- **Start:** the item of the object name under the cursor: a definition or a use, as for Find All References (§8.10), a parameter or a label of a call for its routine. On a name that several objects have, there is one item for each. Elsewhere in a definition, the innermost object whose definition holds the cursor, as in §14.2 rules 1 and 2. A name that matches no object starts an item of the name (§14.3 row 3). In any other place there is no item.
- **Outgoing calls** of an object or a file: the uses that belong to it (§14.2), one call per item they reach, with every range of the use. A use that matches several objects gives a call to each. Uses that match no object give an item of the name, except names in string literals. The statements that build dynamic SQL give one `dynamic SQL` item with each of their keywords. A synonym whose target a configuration gives (`workspace-index.md` §2.6) reaches that target, at the synonym's name.
- **Incoming calls** of an object: the items that the uses of the object belong to, read in the files of §8.10, one call per item with every range of the use. A routine that calls itself is its own caller. Of a name that matches no object: the uses of the same name that match no object either.
- Items of files, of dynamic SQL and of names outside the index have no incoming calls; the latter two have no outgoing calls either.
- Calls come in the order of their first range: incoming calls by file, then offset.
- An item keeps the object by its file, schema, namespace and name. When the index no longer has the object, its levels are empty.

```sql
-- db/src/ORDERS.hdbtable
COLUMN TABLE ORDERS (ID INTEGER PRIMARY KEY, AMOUNT DECIMAL(15, 2))
-- db/src/V_ORDERS.hdbview
VIEW V_ORDERS AS SELECT ID, AMOUNT FROM ORDERS
-- db/src/TOTAL.hdbprocedure
PROCEDURE TOTAL (OUT sum DECIMAL(15, 2)) AS BEGIN SELECT SUM(AMOUNT) INTO sum FROM V_ORDERS; END
```

Incoming calls of `ORDERS`: `V_ORDERS`, and below it `TOTAL`. Outgoing calls of `TOTAL`: `V_ORDERS`, and below it `ORDERS`.

### 14.5 Scope and implementation

- **Not covered:** the objects that a statement built at run time uses; XSJS code and XSDS entities, which TypeScript serves (`xsjs-language-service.md` §9.6), and the files that §8.10 does not read; columns, which are no items; triggers, indexes and constraints, which are no objects of the index (`workspace-index.md` §2): their files are items (§14.2 rule 3).
- **Limits:** at most 20000 files are read for the incoming calls of one item (§8.10).
- **Code:** `src/sql/object-hierarchy.ts` (pure): the items of a position, the owner of each use, the calls of an item. `src/sql/vscode-object-hierarchy.ts`: the `CallHierarchyProvider`, with the files of `vscode-object-references.ts`.

### 14.6 Tests

`test/object-hierarchy.test.ts`:

- both directions over two and more levels: tables, views, table types, routines, sequences, libraries by name and by alias;
- synonyms: a chain, a target in a configuration, a target the index does not hold;
- CDS entities and views: associations, sources, element types, `using` that is no use, `extend` as a file;
- calculation views: data sources, the shared dimensions of a star join, a calculation view over another one, a view of the repository `[XSC]`;
- the objects of `.sql` scripts, and their top-level statements as the file; a script that has its own copy of an object;
- recursion through other files, and a routine that calls itself;
- names the index does not know: in both directions, system views, no item for a name in a string literal;
- dynamic SQL: a static literal gives a use, a built statement a `dynamic SQL` item;
- the start: a definition, a use, a parameter, a cursor in a body, a name of several objects, no item outside a definition.

`test/host/workspace-index.test.ts`: the provider over closed files, both directions.

## 15. Parameter Name Hints `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "CALL" § Syntax Elements, "CALL with Named Parameters", "Procedure Parameters", "Function Parameters"; SAP HANA Cloud, SAP HANA SQLScript Reference, the same topics (QRC 3/2026)

Inlay hints show the name of the parameter before each argument that a call passes by position, so that a call reads without the file of the called routine. Nothing is written into the document; `HANA-PERF-018` still asks for named arguments.

### 15.1 Decisions

- **Setting:** `hanasql.sql.parameterNameHints`: `none`; `call` (default), the arguments of `CALL` statements; `all`, also those of calls of user-defined functions. A `CALL` often passes many values and output variables, where the names help most, while a function call in a query is short and stands among other expressions. `hanasql.sql.enableIntelliSense` turns the hints off as well, and VS Code's `editor.inlayHints.enabled` decides when hints are shown at all.
- **Built-in functions** have no hints. Most take few arguments in a well-known order, and signature help (§6.3) shows their parameters.
- **The direction** of a parameter (`IN`, `OUT`, `INOUT`) stands in the tooltip, not in the hint, so that the hint is the name to write before `=>`.

### 15.2 Calls

The languages are those of §1.1, except Classic key-value artifacts. The called routine is found as for the argument checks, and a call whose routine is not certain has no hint:

| Call | Read by | Routine by |
| :--- | :--- | :--- |
| `CALL` in a routine body or the block of an `SQL FUNCTION`, also without the word `CALL`; also in a member of a library | `type-rules.md` §11.2 | `type-rules.md` §11.2: a procedure of the file, then the workspace schema index; library members of the index |
| `CALL` at the top level of an `.sql` script | `type-rules.md` §11.5 | the index alone; none for a procedure that the script creates or changes |
| a user-defined function (`all`) | `type-rules.md` §17.2 | `type-rules.md` §17.2 |

A routine with `##IF` / `##ifdef` conditional compilation has no hints in its body. Unlike the checks, hints stay on a call with an empty argument (`p(1, , 2)`, `p(1, )`), which is common while typing.

### 15.3 Arguments

| Argument | Hint |
| :--- | :--- |
| by position, a parameter at that position | the parameter's name and `:`, before the value |
| named (`id => 1`), and every other argument of a call that names one | none: such a call binds only its named arguments (`type-rules.md` §11.1) |
| the parameter's name itself: `id`, `:id`, `"ID"` or `:"ID"` for `ID`, compared as SAP HANA compares names | none |
| empty, or after the last parameter | none |

The name is shown as its declaration writes it, without double quotes. The tooltip is the declaration: mode, name and type (`OUT et_rows TABLE (id INTEGER)`). Hints of open documents are asked for again when a signature of the index (`workspace-index.md` §4.4) or one of the settings changes.

```sql
CREATE PROCEDURE p_load (IN id INTEGER, IN from_day DATE, OUT et_rows TABLE (id INTEGER)) AS BEGIN
  et_rows = SELECT id FROM orders WHERE id = :id AND created >= :from_day;
END;
CREATE PROCEDURE p_main (IN id INTEGER) AS BEGIN
  CALL p_load(1, CURRENT_DATE, lt_rows);      -- id: 1, from_day: CURRENT_DATE, et_rows: lt_rows
  CALL p_load(:id, CURRENT_DATE, lt_rows);    -- no hint for :id
  CALL p_load(id => 1, from_day => CURRENT_DATE, et_rows => lt_rows);   -- no hints
END;
```

### 15.4 Implementation and tests

`parameterHints(text, options)` in `src/sql/parameter-hints.ts`, without `vscode`; the `InlayHintsProvider` is in `src/sql/vscode-parameter-hints.ts`. Tests: `test/parameter-hints.test.ts`: positional, named and mixed arguments, names that repeat the parameter, a callee of the file and of another file, unknown and ambiguous callees, procedures of one name with different parameters, too many and empty arguments, library members, scripts, functions, and the setting. `test/host/workspace-index.test.ts`: the provider, over a closed file.

## 16. Name the Arguments of a CALL `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "CALL with Named Parameters", "Default Values for Parameters"; SAP HANA Cloud, SAP HANA SQLScript Reference, the same topics (QRC 3/2026)

The code action `Name the arguments` writes the parameter's name before each argument of a positional `CALL`: `CALL p(1, :lv_id, ?)` becomes `CALL p(iv_count => 1, iv_id => :lv_id, ev_result => ?)`. The values and their order stay as they are.

### 16.1 Where it is offered

The calls are the `CALL` rows of §15.2, with the same lookup of the called procedure: `CALL` in a routine body or the block of an `SQL FUNCTION`, also without the word `CALL` and in a member of a library; `CALL` at the top level of an `.sql` script. Calls of functions are left out.

| Call | Action |
| :--- | :--- |
| as many arguments as parameters | offered |
| fewer arguments, and every parameter after the last one has a default | offered: the given arguments are named, the others keep their defaults |
| fewer arguments, and a parameter without a default is left out | not offered: `HANA-LINT-410` reports the call, and names do not repair it |
| more arguments than parameters | not offered |
| no argument, an empty argument (`p(1, , 2)`), or an argument that is already named | not offered |
| a procedure that is not certain; a routine with `##IF` / `##ifdef` | not offered |

**As a QuickFix of `HANA-PERF-018`.** For each `HANA-PERF-018` diagnostic of the request, the action has kind `quickfix`, `isPreferred` and the diagnostic in its `diagnostics`.

**As a refactor.** With the cursor or the whole selection on a call, from the word `CALL` to its `)`, the action has kind `refactor.rewrite`. This covers the calls the rule leaves out: one argument, the top level of a script, a file or line where the rule is off or suppressed. A call whose QuickFix is in the response has no refactor beside it; a request for refactors only gets the refactor.

### 16.2 Names

The name is written as its declaration writes it (`iv_count`), when it is valid without quotes. A name with other characters or lower-case letters, and a reserved word, is written in double quotes: `"Mixed Case" => 1`, `"From" => :lv_day`.

### 16.3 Layout

- `=>` has a space on both sides, or none with `hanasql.format.spacesAroundOperators` `false`.
- A call whose arguments stand on several lines keeps its line breaks and comments: only the names are inserted. One argument per line stays one argument per line.
- A call whose arguments stand on one line stays on it while the line fits `hanasql.format.maxLineLength`. Otherwise the line breaks before each argument that does not fit any more, two indent levels deeper than the line of the call (one for the continuation line, one for the parenthesis), as the formatter fills a long call (`artifacts/sql-formatting.md` §4.6). A comment between the arguments leaves the line as it is.

```sql
CREATE PROCEDURE p_load (IN id INTEGER, IN "From" DATE, OUT et_rows TABLE (id INTEGER), IN max_rows INTEGER DEFAULT 100) AS BEGIN
  et_rows = SELECT id FROM orders WHERE id = :id AND created >= :"From" LIMIT :max_rows;
END;
DO BEGIN
  CALL p_load(1, CURRENT_DATE, lt_rows);  -- CALL p_load(id => 1, "From" => CURRENT_DATE, et_rows => lt_rows);
  CALL p_load(1, CURRENT_DATE);           -- not offered: et_rows has no default
END;
```

### 16.4 Implementation and tests

- **Setting:** `hanasql.sql.enableIntelliSense`, for the QuickFix and the refactor alike.
- **Code:** `nameArgumentsActions(text, start, end, diagnosed, kinds, options)` in `src/sql/named-arguments.ts`, without `vscode`; the `CodeActionProvider` is in `src/sql/providers.ts`. The analyzer computes no fix, as for `HANA-PERF-004` (§12.7).
- **Tests:** `test/named-arguments.test.ts`: a callee of the file and of another file, unknown and ambiguous callees, library members, synonyms, quoted names, too many, too few and empty arguments, defaults, scripts, the QuickFix against the refactor, wrapped and long calls, and the spacing. A changed call has no `HANA-PERF-018` and no `HANA-LINT-410`. `test/host/workspace-index.test.ts`: the provider, over a closed file.

## 17. Folding and Expand Selection `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SELECT Statement (Data Manipulation)" § Syntax; "Operators" § Operator Precedence
> Source: SAP HANA SQLScript Reference for SAP HANA Platform, "Imperative SQLScript Logic"

Folding ranges and the steps of Expand Selection come from the structure of the code instead of its indentation. The languages are those of §1.1. Classic key-value artifacts keep VS Code's folding by indentation.

### 17.1 Decisions

- **Clauses:** a clause of a query or DML statement, a group of parentheses or brackets and a `CASE` expression fold when this hides at least two lines, so that short ones add nothing to the gutter. Blocks, branches, statements and comments fold from one hidden line.
- **One range per line:** VS Code keeps one folding range per first line. When several start on a line, the one that ends last is given: at the first line of `SELECT ... FROM ...`, the statement folds and not its select list.
- **The end of a block stays visible:** when the `END` of a block, or the `)` or `END` whose partner stands on the first line of the range, starts its line, the range ends on the line before. Otherwise the last line is hidden too, unless more code than `;` and `,` follows on it.
- **No setting:** folding is no suggestion, so `hanasql.sql.enableIntelliSense` does not turn it off. VS Code's `editor.folding` does, and `editor.foldingStrategy` `indentation` brings back the folding by indentation.

### 17.2 Folding ranges

| Part | From | To |
| :--- | :--- | :--- |
| statement, also a routine, handler, loop or `CASE` statement | its first line | its last line, or before its `END` |
| `BEGIN ... END` | `BEGIN` | before `END` |
| branch of an `IF` or `CASE` statement | `IF`, `ELSEIF`, `ELSE`, `WHEN` | before the next branch or the `END` |
| clause of a query, `INSERT`, `UPDATE`, `UPSERT`, `REPLACE`, `DELETE` or `MERGE`; a query of a set operation | its first word | its last line |
| parentheses, such as a subquery, a `WITH` query or a column list; brackets; a `CASE` expression | the line that opens it | before the `)`, `]` or `END` |
| block comment; line comments on consecutive lines (`Comment`) | first line | last line |
| `-- region` ... `-- endregion`, also `-- #region` (`Region`), nested | the start marker | the end marker |
| brackets in an R or GraphScript body | the line that opens them | before the closing bracket |
| version or migration of a `.hdbmigrationtable` file | its `==` line | its last line |

An `IF` statement has no range of its own beside those of its branches. A comment after code on its line and a region marker belong to no run of line comments.

```sql
CREATE PROCEDURE p_close (IN id INTEGER) AS      -- folds to the line before END
BEGIN                                            -- the same
  IF id > 0 THEN                                 -- hides the UPDATE
    UPDATE orders SET state = 'C'
      WHERE id = :id;
  ELSE                                           -- hides the SIGNAL
    SIGNAL SQL_ERROR_CODE 10001;
  END IF;
END;
```

### 17.3 Damaged code

- A block, loop or `IF` without its `END` has no range, and neither has the statement that it ends. The blocks around it keep theirs: an `END` that closes an enclosing block is left to that block, as in `HANA-SYN-020`. The branches before the last one of such an `IF` are complete and fold.
- An `END IF`, `END FOR`, `END WHILE` or `END LOOP` without an open block of its kind closes nothing in a `BEGIN` block.
- A parenthesis without its partner has no range. An open one ends at the `;` of its statement, so that the statements after it keep their ranges.
- A string, quoted name or block comment without its end has no range, and neither has the statement around it.

### 17.4 Expand Selection

Each step selects the smallest part that contains the selection before it. Parts with the same text are one step.

1. The text inside quotes, then the token with its quotes or `:`.
2. The qualified name (`o.id`, `"S"."T"`, `:lt.id`), then the call with its arguments and its `OVER (...)`.
3. The operations around it, by the precedence of the operators: `*` `/`, `+` `-`, `||`, comparisons and predicates, `NOT`, `AND`, `OR`. Operands of one level are one step: `a + b + c`.
4. The list item with its alias or `<name> =>`, the list, and the parentheses around it. In a `FROM` clause, the join with its condition is a step before the item. In a `CASE` expression, the `WHEN ... THEN ...` is one.
5. The clause, the query of a set operation, the query.
6. The statement with its `;`, then with its label and pragmas, the statements of its block or branch, the branch, and the `BEGIN ... END`, up to the routine.

In a comment, the steps are its text, the comment, and the run of line comments, then the parts around it. In an R or GraphScript body, they are the brackets and the body. In a `.hdbmigrationtable` file, the version or migration is the last step before the file.

```sql
SELECT o.id, SUM(i.price * i.pieces) AS total FROM orders o JOIN items i ON i.order_id = o.id GROUP BY o.id;
-- from `price`: i.price | i.price * i.pieces | (i.price * i.pieces) | SUM(...) | SUM(...) AS total |
--               o.id, SUM(...) AS total | SELECT o.id, SUM(...) AS total | the query | the statement
```

VS Code adds the word at the cursor, the lines and the whole file. Its own steps for brackets are gone once a language has a provider, so step 4 has them.

### 17.5 Implementation and tests

- **Code:** `sqlFoldingRanges(text, languageId)` and `sqlSelectionRanges(text, languageId, offsets)` in `src/sql/sql-structure.ts`, without `vscode`; the providers are in `src/sql/vscode-sql-structure.ts`. Blocks, branches and statements come from the statement walker (`src/analyzer/sql-statements.ts`, hook `onPart`), so that both features and the diagnostics agree on where a statement ends.
- **Out of scope:** CDS models, OData services and the JSON artifacts.
- **Tests:** `test/sql-structure.test.ts`: each row of §17.2, nested blocks, code on one line, the visible ends, damaged code, the steps of §17.4, and for every sample file that folding ranges never cross and each step contains the one before. `test/host/sql-structure.test.ts`: both providers, and the folding by indentation of a Classic key-value artifact.
