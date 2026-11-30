# SAP HANA Configuration Parameter IntelliSense & Lint Specification (`configuration-rules.md`)

> **Status:** Authoritative Specification (Phase 3)
> **Rule Namespace:** `HANA-LINT-201` – `HANA-LINT-206`
> **Platforms:** `[XSC]` `[XSA]` `[HDI]` (SAP HANA Platform 2.0 SPS 08 reference) and `[CLOUD]` (SAP HANA Cloud QRC 3/2026 reference)
>
> **Sources:**
> - SAP HANA Configuration Parameter Reference, "SAP HANA Configuration Parameter Reference" § Table CONFIGURATION_PARAMETER_PROPERTIES, § Parameter Templates, § Validation
> - SAP HANA Configuration Parameter Reference, "Configuration Parameters SPS 08" (1,202 rows)
> - SAP HANA Cloud, SAP HANA Database Configuration Parameter Reference, "SAP HANA Cloud Configuration Parameter Reference", "Configuration Parameters SAP HANA Cloud" (227 rows)
> - SAP HANA SQL Reference Guide for SAP HANA Platform, "ALTER SYSTEM ALTER CONFIGURATION Statement (System Management)"
> - SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "ALTER SYSTEM ALTER CONFIGURATION Statement (System Management)"
>
> **Catalog:** `docs/specs/catalogs/configuration-parameters.json` (schema: `SPEC_RULES.md` §C.2). **Code:** `src/sql/configuration.ts` (parser, lookup, restriction checks), `src/sql/config-intellisense.ts`, `src/analyzer/configuration.ts`.

---

## 1. Decision

The two Configuration Parameter References become a catalog. Reasons:

- `ALTER SYSTEM ALTER CONFIGURATION` names its target with three string literals (file, section, key) that no other part of the extension knows. A typo there is accepted by the statement and silently creates a new key (the SQL Reference: `SET` inserts a missing key), so completion and a lint for unknown keys catch real mistakes.
- Both references are one table each, read from the Help Portal HTML topics, which print every line whole (`SPEC_RULES.md` §1 rule 7). The columns are facts: names, data type, default, unit, restrictions, layers, flags.
- The Cloud reference lists a smaller public set and differs in defaults and restrictions for 90 shared parameters, and its statement syntax has no `SYSTEM` layer. Tagging these differences is what `[CLOUD]` checks need.

The `DESCRIPTION` column is SAP text and is not copied (`SPEC_RULES.md` §1 rule 9): the catalog has no description field, and the hover card is built from the facts. The `CUSTOM_RESTRICTIONS` messages are SAP text too and are left out.

## 2. Catalog

> Source: SAP HANA Configuration Parameter Reference, "Configuration Parameters SPS 08", SAP HANA Cloud, SAP HANA Database Configuration Parameter Reference, "Configuration Parameters SAP HANA Cloud"

Taken from the two references (facts only); `npm run build:reference-catalogs` generates `src/sql/config-parameters.ts`. The build validates the schema; `test/configuration.test.ts` fails when the generated file is stale.

| Column of the reference | Catalog field | Notes |
| :--- | :--- | :--- |
| `INIFILE_NAMES` | `files` | Split on commas. `<service>.ini` stands for the ini file of any service; it never matches `global.ini`, which the references list on its own. |
| `SECTION`, `KEY` | `section`, `key` | Matched case-insensitively (§1 of the reference: key names are not case sensitive). |
| — | `template` | `true` when the section or key holds `*`, which matches any characters (`traceprofile_*`, `trace` / `*`). 46 entries. |
| `DATA_TYPE_NAME` | `type` | `VARCHAR`, `BOOLEAN`, `BIGINT`, `INTEGER UNSIGNED`, ... |
| `DEFAULT_VALUE` | `default` | Kept as printed, including `<service-specific>` and per-service lists (one line per file). |
| `UNIT` | `unit` | `Second`, `Megabyte`, ... |
| `VALUE_RESTRICTIONS` | `restrictions` | Notation as printed (§2.1). |
| `LAYER_RESTRICTIONS` | `layers` | Only the values `SYSTEM`, `HOST`, `DATABASE`. The Cloud table prints custom restriction messages in this column (6 rows); they are not layers and are dropped. |
| `RESTART_REQUIRED` | `restart` | |
| `IS_SYSTEM_MANAGED` | `systemManaged` | No Cloud row is system managed. |
| edition | `platforms` | Platform rows `[XSC]` `[XSA]` `[HDI]`, Cloud rows `[CLOUD]`. An entry is one `(section, key, files)` triple. When both references list it, it has both tags, and `cloud` holds the Cloud values that differ (an empty string or list: the Cloud row has none). |

Counts: 1,243 entries; 1,201 Platform (the Platform table prints `inifile_checker` / `fixed_exclusion_*` twice), 227 Cloud, of which 42 Cloud only; 90 shared entries have Cloud values that differ.

### 2.1 Value restriction notation

> Source: SAP HANA Configuration Parameter Reference, "SAP HANA Configuration Parameter Reference" § Table CONFIGURATION_PARAMETER_PROPERTIES (`VALUE_RESTRICTIONS`)

```ebnf
<restriction>  ::= <part> [ { , <part> }... ]
<part>         ::= <value_list> | <range>
<value_list>   ::= { <value> [ { , <value> }... ] }
<range>        ::= <lower> <bound> , <bound> <upper>
<lower>        ::= [ | (            -- [ includes the bound, ( excludes it
<upper>        ::= ] | )
<bound>        ::= <number> | -     -- - : no bound on that side
```

A value is valid when it is in a list or inside a range of any part (`{-1},[3,-)`: `-1` or at least 3). A value with commas against a list part (`authentication_methods`) is valid when every item is in the list. Lists compare case-insensitively.

**Doubled brackets.** Most rows print the brackets doubled: `{{none,warning,error}}`, `[[0,128]]`, `((0,-))`. Neither reference explains the doubling. The only related text is § Validation: some parameters have strong validation, which warns even when `unsupported_configuration_change` is `none`. Doubling may mark these, but no source says so (search: `EXTERNAL_SOURCES.md` §2 S8). The catalog keeps the notation as printed, and the checks read a doubled bracket like a single one.

## 3. IntelliSense

Applies to the SQL languages of `sql-intellisense.md` §1.1 when `hanasql.sql.enableIntelliSense` is on. The statement is recognized at a statement start (file start, after `;`, `BEGIN`, `THEN`, `ELSE`, `DO`):

```ebnf
<alter_configuration> ::= ALTER SYSTEM ALTER CONFIGURATION ( <filename>, <layer> [, <layer_name> ] )
                          { SET | UNSET } <entry> [ { , <entry> }... ]
                          [ WITH RECONFIGURE ] [ COMMENT <comment_string> ]
<entry>               ::= ( <section_name>, <parameter_name> ) [ = <parameter_value> ]
<layer>               ::= 'SYSTEM' | 'HOST' | 'DATABASE'     -- [XSC] [XSA] [HDI]
<layer>               ::= 'HOST' | 'DATABASE'                -- [CLOUD]
```

Every name and value is a string literal. The completion and hover exception to the string suppression of `sql-intellisense.md` §2.1 applies to these literals only.

### 3.1 Completion

Inside a literal the candidate replaces the typed content; in an empty slot (right after `(`, `,` or `=`) it is inserted with quotes. `'` is a completion trigger character. Candidates follow the target platform set (`sql-intellisense.md` §11): `cloud` in the set uses the Cloud reference, `xsc` or `hdi` the Platform one, and a set with both uses both.

| Literal | Candidates |
| :--- | :--- |
| `<filename>` | ini files the catalog names (without `<service>.ini`) |
| `<layer>` | `SYSTEM`, `HOST`, `DATABASE`; `HOST`, `DATABASE` when the set is `cloud` alone |
| `<section_name>` | non-template sections of parameters for the file |
| `<parameter_name>` | non-template keys of the section (a template section such as `traceprofile_*` matches its pattern) |
| `<parameter_value>` | `true` / `false` for `BOOLEAN`, the list values of the restriction, the default |
| `<layer_name>`, `<comment_string>` | none |

### 3.2 Hover

The key and value literals show the parameter card; the file, layer and section literals show a short card (number of documented parameters).

````text
```ini
; <files>
[<section>]
<key> = <default>
```

_Configuration parameter_ · `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

- Type: `<type>` (<unit>)
- Default: `<default>`
- Allowed: `<restrictions>`
- Layers: `<layer>` only
- Takes effect after a restart | without a restart
- Managed by the system: not meant to be changed by users

**SAP HANA Cloud:** `<field>` <Cloud value> · ...      (only when the editions differ)
````

The card shows the Cloud values first when the target platform set is `cloud` alone or the parameter is Cloud only, and then lists the Platform values that differ.

## 4. Rules

All rules use category `lint` and run for the SQL / SQLScript analyzer languages with `hanasql.analyze.syntax` on. They honour `@AnalyzerSuppress` / `hanasql-analyze-disable`. `<layer_name>` and `COMMENT` are not checked.

| Rule ID | Severity | Platforms | Trigger | QuickFix |
| :--- | :--- | :--- | :--- | :---: |
| `HANA-LINT-201` | `Hint` | all | Key not in the catalog for a section the catalog documents for the file | Yes, closest key |
| `HANA-LINT-202` | `Warning` | all | `SET` value outside the restriction, or not a number for a numeric type | No |
| `HANA-LINT-203` | `Warning` | all / `[CLOUD]` | Layer other than `SYSTEM`, `HOST`, `DATABASE`; `SYSTEM` when the target platform set is `cloud` alone | Yes for `SYSTEM` |
| `HANA-LINT-204` | `Information` | target-specific | Parameter in no reference of the target platform set (set `cloud` alone: Platform only; set without `cloud`: Cloud only) | No |
| `HANA-LINT-205` | `Warning` | all | Layer outside the parameter's layer restriction | No |
| `HANA-LINT-206` | `Information` | `[XSC]` `[XSA]` `[HDI]` | `SET` of a system-managed parameter | No |

### `HANA-LINT-201` — Undocumented Parameter Key

- **Severity:** `Hint`. The references list the public parameters only, and `SET` may add keys of its own, so an unknown key is not an error.
- **Target Extensions:** `.sql`, `.hdbprocedure`, `.hdbfunction`, `.hdbtablefunction`, `.hdbscalarfunction`, `.hdblibrary`, `.hdbtrigger`
- **Trigger:** `(file, section, key)` matches no catalog entry of either reference, and the section matches at least one entry for the file. Unknown sections are not reported. Also not reported: `indexserver.ini` `[sql] esx_level` and `[sql] hex_enabled`, which the SAP HANA Troubleshooting and Performance Analysis Guide documents ("Statement Performance Analysis"); `performance-rules.md` `HANA-PERF-022` reports turning them off.
- **Span & Message:** the key literal. `'<key>' is not a documented parameter of [<section>] in <file>; did you mean '<closest>'?`
- **QuickFix:** when exactly one key of the section is closest by Damerau-Levenshtein distance ≤ 2 (`src/analyzer/typo.ts`), replace the literal's content with it.

  ```sql
  ALTER SYSTEM ALTER CONFIGURATION ('global.ini', 'SYSTEM')
    SET ('abstract_sql_plan', 'capture_thread_cont') = '4';
  ```

  ```sql
  ALTER SYSTEM ALTER CONFIGURATION ('global.ini', 'SYSTEM')
    SET ('abstract_sql_plan', 'capture_thread_count') = '4';
  ```

### `HANA-LINT-202` — Value Outside the Parameter's Restriction

- **Trigger:** `SET` with a value literal for a cataloged parameter. The value is checked against every matching entry and edition the target uses (§3.1); the rule fires only when all of them reject it. A non-numeric value against ranges only is not decided by the notation and is not reported. A numeric type (`TINYINT`, `SMALLINT`, `INTEGER`, `BIGINT`, `FLOAT`, `DOUBLE`, signed or unsigned) without a decisive restriction rejects a value that is not a number (a trailing `%` counts as a number: the Cloud defaults use it). `BOOLEAN` values are not checked: the references do not list the accepted spellings.
- **Span & Message:** the value literal. `'<value>' is not a valid value of [<section>] <key>: allowed: <restrictions>.` or `...: type <type> expects a number.`

  ```sql
  ALTER SYSTEM ALTER CONFIGURATION ('global.ini', 'SYSTEM')
    SET ('abstract_sql_plan', 'capture_thread_count') = '512';   -- allowed: [[0,128]]
  ```

### `HANA-LINT-203` — Invalid Configuration Layer

> Source: the two `ALTER SYSTEM ALTER CONFIGURATION` topics § Syntax Elements (`<layer>`)

- **Trigger:** the layer literal is not `SYSTEM`, `HOST` or `DATABASE` (case-insensitive), or it is `SYSTEM` and the target platform set is `cloud` alone.
- **Span & Message:** the layer literal. `Unknown configuration layer '<layer>': use 'SYSTEM', 'HOST', 'DATABASE'.` / `SAP HANA Cloud has no 'SYSTEM' layer: use 'DATABASE' (or 'HOST' with a host name).`
- **QuickFix (`SYSTEM` on Cloud):** replace the content with `DATABASE`.

  ```sql
  ALTER SYSTEM ALTER CONFIGURATION ('indexserver.ini', 'SYSTEM')
    SET ('sql', 'plan_cache_size') = '1073741824';
  ```

  ```sql
  ALTER SYSTEM ALTER CONFIGURATION ('indexserver.ini', 'DATABASE')
    SET ('sql', 'plan_cache_size') = '1073741824';
  ```

### `HANA-LINT-204` — Parameter Not Documented for the Target Platform

- **Trigger:** the parameter is cataloged, but by no reference of the target platform set: a Platform-only parameter with the set `cloud` alone (Cloud lists only the parameters of interest for administration, so the key may still exist there), or a Cloud-only one with a set without `cloud`. Not reported when the set holds `cloud` and an on-premise platform.
- **Span & Message:** the key literal. `[<section>] <key> is not in the SAP HANA Cloud configuration parameter reference.` / `[<section>] <key> is documented for SAP HANA Cloud only.`

### `HANA-LINT-205` — Layer Outside the Parameter's Layer Restriction

- **Trigger:** every matching entry and edition restricts the parameter to layers that do not include the statement's layer (`SET` and `UNSET`).
- **Span & Message:** the layer literal. `[<section>] <key> can only be set on the 'HOST' layer.`

  ```sql
  ALTER SYSTEM ALTER CONFIGURATION ('daemon.ini', 'SYSTEM')
    SET ('nameserver', 'instances') = '1';   -- daemon.ini [*] instances: HOST only
  ```

### `HANA-LINT-206` — System-Managed Parameter Changed

- **Trigger:** `SET` of a parameter whose every matching entry and edition is system managed (`IS_SYSTEM_MANAGED`).
- **Span & Message:** the key literal. `[<section>] <key> is managed by the system and is not meant to be changed.`
