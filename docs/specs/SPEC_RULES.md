# SAP HANA Specification Rules (`SPEC_RULES.md`)

Rules for the compiler-grade, machine-actionable specifications in `docs/specs/` of the `vscode-sap-hana-dev-tools` extension. The specs and catalogs state facts from SAP's public SAP HANA guides (names, syntax, keys, types, values) and cite the guide they come from.

## 1. Global Rules

1. **Zero Prose Fluff:** Do not write high-level marketing summaries or conceptual introductions. Emit only EBNF/BNF grammars, lexical token tables, keyword lists, JSON/XML schemas, API signatures, and AST transformation rules.
2. **Protect BNF & Code Blocks:** Always wrap BNF/EBNF syntax definitions inside ` ```ebnf ` or ` ```text ` code fences so `<non_terminal>` angle brackets and `|` pipes are never stripped as HTML.
3. **Target Platform Tagging:** Explicitly tag every syntax rule, keyword, or artifact property with its supported platform:
   - `[XSC]` — SAP HANA XS Classic (HANA 1.0 / 2.0 `_SYS_REPO`)
   - `[XSA]` — SAP HANA XS Advanced (HANA 2.0 On-Premise)
   - `[HDI]` — SAP HANA Deployment Infrastructure (XSA & HANA Cloud)
   - `[CLOUD]` — SAP HANA Cloud specific (e.g., `REAL_VECTOR`, `HALF_VECTOR`)

   Data Lake Relational Engine syntax is no platform of this list: it is another product (§2.D, *Data Lake Relational Engine syntax*).
4. **Source Citations:** At the top of every section, a blockquote names the guide and the topic the rules come from, with the section of the topic or the pages of a PDF when the rule comes from one part of it:

   `> Source: <guide title>, "<topic title>" § <section>`
   `> Source: <guide title>, pp. X–Y`
   `> Source: <guide title>, "<topic title>", figure` (a rule read from a diagram, rule 6)

   Use the guide and topic titles as SAP prints them (`SAP HANA SQL Reference Guide for SAP HANA Platform, "CREATE TABLE Statement (Data Definition)" § Syntax`). A rule taken from several topics of one guide lists each title (`"A", "B"` or `"A" … "B"` for a range in table-of-contents order). Catalog `source` fields use the same form. Never cite file names, folder names or local paths.

   A source outside the SAP HANA guides (rule 8) is cited with its version:

   `> Source: <package>@<version> (npm): <file> § <section>`
   `> Source: <URL> (<product> <release>): § <section> (Page X)`
5. **Incremental Merging:** Never overwrite existing rules in a `docs/specs/` file when adding facts from another guide. Merge new keywords, edge cases, or version differences into the existing specification.
6. **Diagrams:** When a guide explains a rule with a diagram (PlanViz `Before` / `After` query plans, execution engine stacks, Calculation View node mappings, architecture flows), state its rules, transformations, or AST constraints as prose, tables, or code fences. Never copy or embed SAP images.
7. **Complete Syntax Lines:** SAP Dynamic Custom PDFs clip wide code lines at the right edge of the code box, and the cut text is not in the PDF at all. Take a syntax rule or code example from the first of these that has it:
   1. the guide's topic on the SAP Help Portal (HTML), which prints every line whole;
   2. the guide's prebuilt PDF, which wraps long lines instead of cutting them;
   3. a Custom PDF, checked against the Help Portal topic wherever a line looks cut mid-token.

   Cite the release of the guide that was read when a rule depends on it (`2.0 SPS 08`, `QRC 3/2026`).
8. **External Sources:** The SAP HANA guides are the default source. Look outside them, without asking first, only when the guides:
   - never mention the suffix, key, value or statement in question;
   - mention it but print no syntax, schema or example;
   - contradict themselves (`.hdbconfig` next to `.hdiconfig` for the same file);
   - or when an issue asks for a check outside the guides.

   Do not use outside sources to add detail where the guides already give a clear answer.

   **A running system** answers what the guides leave open, by a probe (`connectivity/live-access.md` §6.1). It wins over every source of the table below for its own release and platform only:
   - Write the answer with the release (`On 2.0 SPS 08`), next to what the guides say. The other platforms keep the reading of the guides until a probe has run there.
   - Every answer that a rule builds on has a probe in the repository. State facts only: codes, results and limits, never the text of a message.
   - A finding stays an `error` only when SAP HANA rejects the statement. When the guides document an error that a release does not raise, it is a `warning`.

   **Sources, strongest first:**

   | Tier | Source | Pinned by |
   | :--- | :--- | :--- |
   | 1 | Source code and documentation shipped in an SAP tool (`@sap/hdi-deploy`, `@sap/cds-compiler`, ...) | `<package>@<version>` and the file path |
   | 2 | SAP Help Portal topics and SAP PDF guides | URL and product release (`SAP HANA Platform 2.0 SPS 02`) |
   | 3 | Repositories of the `SAP`, `SAP-samples`, `SAP-archive` and `sap-tutorials` GitHub organizations | repository, path and commit or branch |
   | 4 | SAP Community posts, third-party blogs and books | URL. Supporting evidence only: never the only source of a spec rule |

   When sources disagree, the behaviour of the shipped tool (tier 1) wins over documentation, and the newer release wins over the older one. Record the conflict in the spec next to the rule that depends on it; do not resolve it silently.

   **Manifest:** every outside source cited in `docs/specs/` or a catalog gets a row in `EXTERNAL_SOURCES.md` §1, in the same PR as the citation. The row gives the source pinned as in the table above, the product release, the tier, a license note, and what the source was used for. Sources that were only searched for a negative result go into §2 of the manifest. The manifest makes a lookup reproducible. It does not relax the Safety rules below. `test/external-sources.test.ts` fails when a cited URL, package or repository has no row.

   **Negative results are findings.** When nothing is found, write what was searched (sources, queries, versions) in the spec row that depends on it (for example the Reason column of `artifacts/artifact-registry.md` §3). Leave the item unregistered or blocked; never guess a format.

   - **Read every hit.** Before you record a name as undocumented, read every place the guides mention it and classify each as one of:
     - _definition_: a topic, syntax line or schema for the name;
     - _example_: the name used in a code example;
     - _mention_: the name in a list or in prose, with no syntax;
     - _other product_: text taken from another product (Data Lake, SQL Anywhere, ...).

     Record the classification with the negative result. A hit dismissed without reading it does not count as searched: an unread row of the Modeling Guides' _Using SQL Functions_ table once made the catalog call `TO_CHAR` / `TO_NCHAR` undocumented.
   - **Incomplete lists are not evidence.** A name missing from a list that also misses documented names, such as a generated keyword list, proves nothing. Measure the list's coverage of documented names first and record it, as `diagnostics/sql-intellisense.md` §6.1 does for the `@sap/cds-compiler` keyword list.

   **Safety:**
   - Search queries never contain project, user or customer details.
   - Downloaded packages and files go into a fresh scratch folder outside the repository. They are read, never installed or run (`npm pack`, not `npm install`).
   - Nothing from an outside source is committed. Specs keep only the rule and its citation (rule 4).
9. **Own Wording:** SAP documentation may be read, not republished. Take the facts and write the text yourself:
   - **Facts stay:** names, signatures and syntax productions, parameter names and types, optionality, return types, platforms, categories, kinds, keyword roles, column lists, short functional definitions, and the `source` / `> Source:` citations.
   - **Text is ours:** every `description`, `returnDescription`, `deprecated`, `comment` and `note` in `docs/specs/catalogs/*.json`, every spec sentence, and every sample or fixture. The catalog texts ship in the extension (hover, completion, signature help, `resources/xsjs.d.ts`). Write a clear, factual statement in your own words; readability comes first. Leave a parameter or return text empty when the name and signature already say enough.
   - **Samples, fixtures and spec examples** are our own examples that show the same format features, never SAP's example with the values changed. A conformance fixture (`test/fixtures/conformance/*.sql`) is the smallest statement that reproduces the case, not the guide's example block. A single syntax line from the guide is a fact and may stay.
   - **Quotes:** do not quote SAP sentences in specs, even with a citation. State the fact and cite the topic (rule 4).
   - **Check:** before a release, maintainers compare catalogs, specs, samples, fixtures and the built VSIX with the SAP guides for word-for-word copies (sentences in prose, runs of values in code). Facts are not checked: ```` ```ebnf ```` / ```` ```bnf ```` fences, `> Source:` lines, and a spec fence or line right after `<!-- wording: facts -->`, which marks a keyword, type or plugin listing. Use the marker only for such listings, never for examples.
   - **Markdown:** the texts of functions, parameters, words and XS API entries are shown as Markdown. A placeholder such as `<name>` stands in a code span: VS Code drops it as an unknown HTML tag otherwise. The build of the SQL catalog fails on one outside a code span, and `test/sql-function-docs.test.ts` checks the XS API texts.
   - **New catalog entries** hold facts only until someone writes their text: `test/sql-function-docs.test.ts` fails while a function has no description.

---

## 2. Folder-Specific Schema Contracts

### A. `docs/specs/grammars/<language>.md` (For Highlighters & Formatters)

Every grammar specification MUST contain these exact sections:

1. **File Extensions & Scope Name:** List all associated file extensions (e.g., `.xsodata`, `.hdbtextrule`) and the target TextMate `scopeName`.
2. **Lexical Tokens & Comments:** Line comments, block comments, string literals, escape sequences, numeric literals, and identifier quoting rules (`"..."` vs unquoted).
3. **Keywords by TextMate Scope:**
   - `keyword.control.<lang>` (clauses, control flow, directives)
   - `storage.type.<lang>` (data types, artifact declarations)
   - `storage.modifier.<lang>` (modifiers like `NULL`, `NOT NULL`, `PRIMARY KEY`, `INVOKER`, `DEFINER`)
   - `constant.language.<lang>` (booleans, system constants, pragmas)
   - `support.function.<lang>` (built-in functions, `CE_*`, `SQLSCRIPT_*`)
4. **Embedded Language Injections:** Exact start/end delimiters where another language is embedded (e.g., SQL expressions inside classic `.hdbview` `query = "..."`, or SQL inside `.hdbtable` / `.xsodata`).
5. **Complete EBNF / BNF Productions:** Every production rule from the reference guide.
6. **Canonical Formatting Rules (Phase 2):**
   - Block openers/closers that trigger indentation (`+1` / `-1` indent).
   - Mandatory line-break tokens and list-separator alignment rules.
   - Statement termination & semicolon safety rules (e.g., HDI headerless files vs `CREATE PROCEDURE` blocks).

### B. `docs/specs/artifacts/<artifact-family>.md` (For Design-Time Artifacts)

Every artifact specification MUST contain:

1. **Metadata Table:** File extension(s), Runtime (`XSC` | `XSA` | `HDI`), `.hdiconfig` plugin name, and minimum HANA version.
2. **Structural Format:** Key-Value AST (Classic `.hdbtable`, `.hdbview`, `.hdbschema`, `.hdbti`), DDL-style (HDI `.hdbtable`, `.hdbrole`), JSON (`.xsaccess`, `.hdbgrants`, `.hdbrole`), YAML (`mta.yaml`), or XML/XSD (`.calculationview`, `.hdbcalculationview`).
3. **Property & Key Schema:** Exhaustive table of all valid keys/properties, their types (`String`, `Boolean`, `Enum`, `Array`, `Object`), default values, and validation constraints.
4. **Valid & Invalid Examples:** Minimal, edge-case, and complex valid examples modeled on SAP docs and written as our own (§1 rule 9).

### C. `docs/specs/catalogs/<catalog>.json` (Machine-Readable JSON)

Catalogs MUST be valid, minifiable JSON arrays/objects so build scripts in `scripts/` can generate TextMate regexes, hover docs, and `.d.ts` files:

- `sql-keywords.json` + `builtin-functions.json`: the **SQL word catalog** (schema below). The single source of every SQL / SQLScript word list.
- `system-views.json`: views, tables and procedures of system schemas, facts only (schema §C.3; `_SYS_STATISTICS` and `SYS` now, more schemas with the Phase 4 live catalog).
- `afl-procedures.json`: PAL, APL and BFL procedures with their ordered parameters (schema §C.4).
- `configuration-parameters.json`: public configuration parameters of the Configuration Parameter References (schema §C.2).
- `type-conversions.json`: SQL data types, synonyms, value limits, data type precedence and conversions, and the SQL types of CDS element types, facts only (schema §C.5).
- `xsjs-api.json`: Structured namespace tree (`$.db`, `$.hdb`, `$.net`, `$.session`, `$.security`, `$.util`, `$.jobs`, plus `sap.hana.xs.libs.dbutils.*`, `sap.hana.testtools.*`, and `jasmine.*` / XSUnit globals) with methods, parameter types, return types, and JSDoc descriptions for generating `resources/xsjs.d.ts`. An entry, member or method may carry `xsa: { "support": "none" | "partial", "note": "..." }`: its `@sap/xsjs` support in XS Advanced (`diagnostics/sql-intellisense.md` §2.6).

#### C.1 SQL word catalog

A word can mean different things in different places: `LEFT` starts a join, but `LEFT(` is a string function. `SOURCE` is a clause keyword inside `HIERARCHY(...)` and an ordinary column name elsewhere. The catalog therefore records **roles** per word, and every role says where it applies. Nothing else in the repository may keep its own list of SQL words.

**`sql-keywords.json`**: every word that is not only a function name.

```jsonc
{
  "roles": {
    "<role-id>": {                       // kebab-case; registry order = hover precedence for lexical roles
      "group": "lexical" | "context",    // lexical: what the word is; context: where a heuristic expects it
      "const": "UPPER_SNAKE",            // generated constant name (required with emit / order)
      "emit": ["analyzer", "formatter"], // src/analyzer/keyword-sets.ts, src/formatter/keywords.ts
      "scope": "keyword.other.dml.hanasql", // lexical only: TextMate scope = highlighting and hover class
      "format": "keyword" | "type",      // lexical only: formatter word class (keywordCase / dataTypeCase)
      "description": "...",              // required: what the role means
      "context": "...",                  // where the role applies, e.g. "Only inside HIERARCHY*( ... )"
      "source": "<guide>, \"<topic>\" § <heading>", // citation (§1 rule 4), or a spec section
      "order": ["FROM", "INTO", ...]     // only for order-sensitive roles: exact member list, in display order
    }
  },
  "artifactRoots": { "<languageId>": ["PROCEDURE", "CREATE"] }, // headerless HDI artifact roots [HDI]
  "words": [
    { "name": "LEFT", "roles": ["dml", "reserved", "join-starter", "expr-clause-terminator", ...],
      "platforms": ["CLOUD"],            // omitted = [XSC] [XSA] [HDI] [CLOUD]
      "description": "...",              // hover text, our own wording (§1 rule 9); required for a word with a scoped role
      "hintCategory": "Result Cache",    // role `hint` only, required there: the guide's category of the hint
      "syntax": ["RESULT_LAG('<name>'[, <seconds>])"], // optional: the word's one usual form, a fact of the guide
      "when": ["SYSTEM RECLAIM"],        // with syntax only: the places of that form (below); omitted = the same use everywhere
      "forms": [                         // in place of syntax, for a word with several uses: at least two
        { "syntax": "GRANT <privilege>[, ...] ON <object> TO <grantee>", // the form, a fact of the guide
          "description": "...",          // what the word does in this form, our own wording
          "region": "graph-body",        // optional: a form of GraphScript bodies alone
          "when": ["GRANT/REVOKE .. ON", "!JOIN .. ON"] } // the places of the form (below)
      ],
      "deprecated": true,                // optional: the guide marks the word deprecated
      "source": "...", "note": "..." }   // optional per-word traceability
  ]
}
```

A hint (role `hint`) is collected from the "HINT Details" topics and the other topics that document one; every hint carries a `description`, a `hintCategory` and a `source` (`test/keyword-catalog.test.ts`). Hover and completion of hints: `diagnostics/sql-intellisense.md` §2.9; of the other words: §2.10. A type description names no limit that `type-conversions.json` (§C.5) has.

**Places of a form.** Every form says where it fits, and so does the one `syntax` line of a word that is a keyword in more places than that. A pattern in `when` is a sequence of elements, separated by one space, that names the word itself. When it does so more than once, the last one is the place (`JOIN .. ON .. ON`). The elements before the word are compared with the code before it, the others with the code after it. Comments do not count. A form fits when one of its patterns fits and none that starts with `!` does; with `!` patterns alone it fits everywhere else. When several forms of a word fit, the one with the most telling pattern counts: each word or sign adds 2, `^`, `()` and a literal add 1, `<name>` and `*` take 1 off, `...` and `..` take 2 off; a form with `!` patterns alone has 0.

| Element | Fits |
| :--- | :--- |
| `GRANT`, `GRANT/REVOKE` | the word, or one of the words, not as part of a qualified name (`t.GRANT`) |
| `::ROWCOUNT` | the word as a system variable |
| `(`, `)`, `,`, `;`, `.`, `=`, `=>`, `<=` | this sign. `(` before the word is the parenthesis around it. A word after the dot of a qualifier fits only a pattern with that dot (`. NEXTVAL`, `. INSERT ()`). |
| `()` | a whole group in parentheses |
| `<name>` | a name, also delimited or qualified, that is no reserved word |
| `<string>`, `<number>`, `<operator>` | a literal or operator |
| `*` | one item: a token, a name with its qualifiers, a group in parentheses or a `CASE` expression |
| `...` | any number of items, none included. They end at `;`, at the parenthesis around the word, and at `BEGIN`, `DO`, `LOOP`, `THEN` and `ELSE`. |
| `..` | the same, but not past another occurrence of the word itself: `BETWEEN .. AND` is the first `AND` after `BETWEEN` |
| `^` | the start of a statement; only as the first element |

Prefer a pattern that is too strict: a place without a fitting form says so and lists all forms, a wrong form misleads. A word goes without patterns only when it has the same use wherever it is a keyword; `test/keyword-forms.test.ts` lists these words. A form with a `region` fits only there, and there the forms with it come before the others. How the card uses the forms: `diagnostics/sql-intellisense.md` §2.11.

**`builtin-functions.json`**: every built-in function and SQLScript library member.

```jsonc
{
  "categories": {
    "<category-id>": { "scope": "support.function.string.hanasql", "description": "...", "source": "..." }
    // a category without scope (sqlscript-library) is not highlighted as a global call
    // a category with a region (graphscript-body: "region": "graph-body") is scoped and documented only inside it
  },
  "functions": [
    { "name": "LEFT", "library": "SYS", "category": "string",
      "signatures": ["LEFT(<str>, <n>)"], "returnType": "NVARCHAR", "description": "...", "source": "...",
      "params": [{ "name": "str", "accepts": ["character"], "description": "" },   // accepts: type names, families,
                 { "name": "n", "accepts": ["numeric"], "description": "" }] }       // TABLE, ARRAY, or "any" alone
  ]
}
```

Function-specific fields beyond these (`kind`, `receiverType`, `platforms`, `params`, `returnTypes`, `confirmedReturnTypes`, `returnDescription`) and the hover / signature help rules built on them are specified in `docs/specs/diagnostics/sql-intellisense.md` §6. A parameter's `accepts` is the structured form of its free-text `type`: a list of SQL type names and synonyms of `type-conversions.json` (§C.5), type families (`numeric`, `character`, `binary`, `datetime`, `boolean`, `lob`, `spatial`, `vector`, `json`), `TABLE`, `ARRAY`, or `any` alone. Every argument of a signature of a `SYS` entry of kind `function`, `aggregate` or `window` has one (`test/function-rules.test.ts`); the type checks read it (`diagnostics/type-rules.md` §9.3, §12). Function entries hold the facts of the guides; their texts are written by hand (§1 rule 9).

**Lexical roles** (registry order): `control-flow`, `dml`, `ddl`, `word-operator`, `literal`, `system-value`, `type`, `pragma`, `annotation`, `system-variable`, `hint` (highlighted only inside a hint list, `grammars/sql-sqlscript.md` §3.4), `sqlscript-keyword`, `reserved`, `alter-system-word`, `statement-noun`, `preposition` (`TO`, `AT`, `OF`: highlighted everywhere), `clause-word` (highlighted only by the context regions and phrases of `grammars/sql-sqlscript.md` §3.4), `keyword` (non-reserved, cased by the formatter everywhere), `quote-protected` (must keep its quotes under `identifierQuotes: "removeUnnecessary"`). Function roles are not repeated in `sql-keywords.json`: a function's category is its role.

**Context roles** replace the hand-written word sets of the analyzers and the SQL formatter, one role per set (`expr-clause-terminator`, `join-starter`, `hierarchy-clause`, `column-clause-modifier`, ...). Their `context` and `source` fields name the rule (`HANA-SYN-0xx`) or production they serve. A context role without `emit` can still drive highlighting: the grammar scopes the words of `hierarchy-clause` and `hierarchy-option` as `clause-word` inside `HIERARCHY*( ... )` calls, and the words of `graphscript-type` as data types in the declarations of `LANGUAGE GRAPH` bodies.

**Generated from the catalog** (`npm run build:keywords`; never hand-edit):

| Output | Content |
| :--- | :--- |
| `syntaxes/hanasql.tmLanguage.json` | Word alternations of every lexical role and function category with a `scope` (via `scripts/lib/hanasql-grammar.js`). Function categories match only before `(`; a category with a `region` only inside that grammar region (`graph-body`: `#graph-body`). Phrases and punctuation stay in the grammar script. The patterns are written with `(?i)` and generated without it (`grammars/sql-sqlscript.md` §2.1). |
| `src/sql/clause-phrases.ts` | The clause phrases of that grammar as JavaScript regular expressions, for the semantic tokens (via `scripts/lib/clause-phrases.js`; `grammars/sql-sqlscript.md` §3.4.6), and the words without role `reserved` that the grammar scopes everywhere. |
| `src/formatter/keywords.ts` | `KEYWORDS` (roles with `format: "keyword"`), `TYPES`, `FUNCTIONS` (functions of scoped categories without a `region`), `RESERVED`, `PROTECTED`, `SYSTEM_WORDS`, `STATEMENT_NOUNS`, and roles emitted to `formatter`. |
| `src/analyzer/keyword-sets.ts` | Roles emitted to `analyzer`, `CE_FUNCTIONS` (category `calculation-engine`), `HDI_ROOT_TARGETS` (`artifactRoots`). |
| `src/sql/sql-catalog.ts` | Hover / completion entries: words with a scoped role (kind and scope from the first scoped role), functions, library members, the functions of `graph-body` categories (`SQL_GRAPH_BODY_FUNCTIONS`) and the words of role `cursor-attribute` (`SQL_CURSOR_ATTRIBUTES`). |

**Validation** (build fails): role ids kebab-case with a description; every word role exists; no word listed twice; names match `^[A-Z_][A-Z0-9_]*$`; platforms from the four tags; every role has at least one word; an `order` lists exactly the role's words; two roles never emit the same constant into the same module; `artifactRoots` use catalog words; every function has a known category and at least one signature; a parameter's `accepts` is a non-empty list of names, `any` only alone; a word has `syntax` with one line or `forms` with two or more, each with a description and patterns of the elements above; `when` beside `syntax` has such patterns too, and none stands without `syntax`; the description of a word, a form, a function, a parameter or a result has no `<name>` outside a code span (§1 rule 9); a `region` is `graph-body`, and that of a category comes with a `scope`; `library:name` is unique.

**Ordering**: generated sets are alphabetical. Grammar alternations put a word before any word it is a prefix of (`PROFILER` before `PROFILE`), so an alternation is correct even without a trailing `\b`.

**Guard** (`test/keyword-catalog.test.ts`): `src/analyzer/*.ts` and `src/formatter/formatter.ts` must not declare a `new Set([...])` or named list of two or more catalog words, nor an inline list of six or more. Short inline lists are production alternatives (`expectAt(j, ['BEFORE', 'AFTER', 'INSTEAD'])`) and stay in code. The test keeps a small allowlist, with a reason for each entry, for ordered parser follow sets and `.hdbrole` privilege names. The same test fails when a generated file is stale.

#### C.2 Configuration parameter catalog

**`configuration-parameters.json`**: one entry per `(section, key, files)` of the two Configuration Parameter References. Facts only: no description field (§1 rule 9).

```jsonc
{
  "description": "...", "sources": { "platform": "<guide>, \"<topic>\"", "cloud": "..." }, "spec": "...",
  "parameters": [
    { "files": ["<service>.ini", "global.ini"],   // INIFILE_NAMES; <service>.ini = the file of any service
      "section": "session", "key": "idle_connection_timeout",
      "platforms": ["XSC", "XSA", "HDI", "CLOUD"], // Platform reference -> XSC/XSA/HDI, Cloud reference -> CLOUD
      "type": "BIGINT", "default": "...", "unit": "Minute",
      "restrictions": "[[0,2147483647]]",          // VALUE_RESTRICTIONS as printed
      "layers": ["HOST"],                          // LAYER_RESTRICTIONS; absent = any layer
      "restart": false, "systemManaged": false,
      "template": true,                            // only when section or key holds *
      "cloud": { "default": "..." } }              // Cloud values that differ ("" / [] = none)
  ]
}
```

Generated: `src/sql/config-parameters.ts` (`npm run build:reference-catalogs`, `scripts/build-reference-catalogs.js`). **Validation** (build fails): known fields only; `files` are `*.ini` names; `section`, `key`, `type` present; platforms from the four tags; layers from `SYSTEM`, `HOST`, `DATABASE`; `template` set exactly when `*` occurs; `cloud` only with the `CLOUD` tag; no triple listed twice. Consumers and rules: `diagnostics/configuration-rules.md`.

#### C.3 System view catalog

**`system-views.json`**: one entry per object of a system schema. Facts only: no summary or column description (§1 rule 9).

```jsonc
{
  "description": "...", "spec": "...",
  "objects": [
    { "schema": "_SYS_STATISTICS", "name": "HOST_CS_UNLOADS", // _SYS_STATISTICS | SYS
      "kind": "view",                              // view | table | procedure
      "platforms": ["XSC", "XSA", "HDI", "CLOUD"], // Platform reference -> XSC/XSA/HDI, Cloud reference -> CLOUD
      "columns": [{ "name": "SNAPSHOT_ID", "type": "TIMESTAMP", "unit": "Datetime" }],  // none for a procedure
      "cloudColumns": [],                          // only when the Cloud reference lists other columns
      "deprecated": true,                          // only when the topic title marks the view deprecated
      "note": "...",                               // own words, only where no topic gives columns (SYS.DUMMY)
      "source": "<guide>, \"<topic>\"", "cloudSource": "..." }
  ]
}
```

- A column's `type` is left out where the guide prints none. A view without `columns` is allowed only when `deprecated` is set, for a topic that names its replacement and nothing else.
- `SYS`: `cloudColumns` is left out when the Cloud list equals the Platform list with `VARCHAR(n)` written `NVARCHAR(n)`. `VARCHAR` is a Cloud synonym of `NVARCHAR` (`type-conversions.json`, `aliases`), and the Cloud SQL Reference prints the target type. `_SYS_STATISTICS` keeps every Cloud list that differs.

#### C.4 AFL procedure catalog

**`afl-procedures.json`**: one entry per procedure name of the PAL, APL and BFL guides. Facts only.

```jsonc
{
  "description": "...", "spec": "...",
  "procedures": [
    { "library": "PAL",                            // PAL | APL | BFL
      "schema": "_SYS_AFL",                        // _SYS_AFL | SAP_PA_APL
      "name": "PAL_KMEANS",                        // APL PROCEDURE technique: "sap.pa.apl.base::<FUNCTION>"
      "platforms": ["XSC", "XSA", "HDI", "CLOUD"],
      "signatures": [[{ "name": "DATA", "direction": "IN", "kind": "table" }]],  // absent: no parameter table
      "source": "<guide>, \"<topic>\"" }
  ]
}
```

Both generate `src/sql/schema-objects.ts` (`npm run build:reference-catalogs`). **Validation** (build fails): known fields only; upper-case identifiers for system schema and object names; kind `view` / `table` / `procedure`; views and tables have columns with an SQL type; platforms from the four tags; `cloudColumns` only with the `CLOUD` tag; AFL library and schema from the lists above; parameter names are identifiers, directions `IN` / `OUT` / `INOUT`, kinds `table` / `scalar`; a source per entry; no object listed twice. Consumers: `diagnostics/sql-intellisense.md` §7.

#### C.5 Type conversion catalog

**`type-conversions.json`**: the data types of the SQL References and the conversions between them. Facts only: `note` fields record a reading of the guide (§1 rule 9) and are not generated.

```jsonc
{
  "description": "...", "spec": "...",
  "types": [
    { "name": "DECIMAL", "family": "numeric",       // numeric | character | binary | datetime | boolean | lob | spatial | vector | json
      "platforms": ["XSC", "XSA", "HDI", "CLOUD"],  // Platform guide -> XSC/XSA/HDI, Cloud guide -> CLOUD
      "min": "-32768", "max": "32767",              // integer and DOUBLE bounds as decimal text
      "length": { "min": 1, "max": 5000, "default": 1, "dmlDefault": 5000, "sqlscriptMax": 8388607 },
      "precision": { "min": 1, "max": 38 }, "scale": { "min": 0, "max": "precision", "default": 0 },
      "floating": { "precision": { ... }, "scale": { ... } },  // the form without precision and scale
      "range": { "min": "0001-01-01", "max": "9999-12-31" },   // datetime types
      "dimension": { "min": 1, "max": 65000 },      // vector types
      "legacy": true,                               // available for old code only (CHAR, NCHAR)
      "cloud": { "range": { ... } },                // Cloud limits that differ
      "source": "<guide>, \"<topic>\"", "note": "..." }
  ],
  "aliases": [                                      // synonyms; with "argument" only for an argument in its bounds
    { "name": "FLOAT", "type": "REAL", "platforms": [...], "argument": { "min": 1, "max": 24 }, "source": "..." }
  ],
  "array": { "platforms": [...], "cardinality": { "min": 1, "max": 2147483646 }, "elementTypes": ["DATE", ...], "source": "..." },
  "precedence": [{ "platforms": [...], "order": ["TIMESTAMP", ...], "source": "..." }],  // highest first, one list per platform
  "conversionTables": [                             // one per table of a guide, cells as printed
    { "id": "numeric", "platforms": [...], "source": "<guide>, \"Data Type Conversion\" § <table>",
      "targets": ["TINYINT", ..., "DECIMAL(p,s)"],  // columns; DECIMAL(p,s) = fixed-point, ARRAY = any array
      "rows": { "TINYINT": ["-", "OK", "CHK", ...] } }  // rows = source types; cell OK | CHK | - | the column's type name
  ],
  "conversions": [                                  // facts outside the tables; they replace a table cell of the same pair
    { "from": ["TIME"], "to": ["TIMESTAMP"], "mode": "explicit", "platforms": [...], "source": "..." }  // check | explicit | variable (only from a variable of a routine) | none
  ],
  "confirmedTables": [                              // what a probe found on a system, one table per release
    { "release": "2.0 SPS 08", "platforms": ["XSC", "XSA", "HDI"],
      "targets": ["TINYINT", ..., "BLOB"],          // the types; the rows have the same ones as sources
      "rows": { "TINYINT": ["=", "AQC", "C", "-", ...] } }  // A assignment in SQLScript, Q query (INSERT ... SELECT), C CAST; - none, = the type itself
  ],
  "confirmedComparisons": [                         // which types a system compares, one entry per release
    { "release": "2.0 SPS 08", "platforms": ["XSC", "XSA", "HDI"],
      "groups": [["DATE", "SECONDDATE", "TIMESTAMP"], ["TIME"], ...],  // a type compares with those of its group
      "withAll": ["VARCHAR", "NVARCHAR"],           // types that compare with every type of the groups, and with each other
      "neverInSql": ["CLOB", "NCLOB", "BLOB"] }     // a column of these types compares with nothing in a SQL statement
  ],
  "confirmedLengths": [                             // the largest lengths a system accepts where no column of a table stands
    { "release": "2.0 SPS 08", "platforms": ["XSC", "XSA", "HDI"],
      "types": { "VARBINARY": { "variable": 2147483647, "tableColumn": 5000, "arrayElement": 2147483647, "cast": 2147483647 } } }  // also libraryVariable
  ],
  "confirmedSizes": [                               // the digits and characters of the types in calculations and in ||
    { "release": "2.0 SPS 08", "platforms": ["XSC", "XSA", "HDI"], "note": "...",
      "digits": { "TINYINT": 3, ... },              // of an integer next to a DECIMAL(p, s)
      "characters": { "DATE": 10, ... } }           // of a value as a string, for types whose length is fixed
  ],
  "cdsTypes": [                                     // CDS element types and the SQL type of their column
    { "name": "Decimal", "sqlType": "DECIMAL",      // a name of `types`; absent when the guide gives none that is certain (with a note)
      "arguments": [{ "min": 1, "max": 34 }, { "min": 0, "max": "precision" }],  // in order, all mandatory; passed on to the SQL type
      "optionalArguments": true,                    // the arguments may be left out (SRID of a spatial type, length of String)
      "platforms": ["XSC", "XSA", "HDI"], "source": "..." }
  ],
  "otherDatabaseTypes": [                           // types SAP HANA does not have, with exactly one counterpart without arguments
    { "name": "INT8", "type": "BIGINT", "source": "..." }  // type: a name of `types` on every platform; the QuickFix of HANA-SYN-046
  ]
}
```

Generated: `src/analyzer/type-catalog.ts` (`npm run build:reference-catalogs`), with the conversions resolved per platform: table cells first, then `conversions`, names read through the platform's synonyms, a type with itself left out. **Validation** (build fails): known fields only; upper-case type names, each listed once; families from the list above; platforms from the four tags; limits are integer bounds (`scale.max` may be `"precision"`); `cloud` only with the `CLOUD` tag; a synonym points to a type of its platforms and is no type name there; every name in `array`, `precedence`, the tables and `conversions` is a type (or synonym) on every platform of its entry; one precedence list per platform; a table row has one cell per target, and a cell is `OK`, `CHK`, `-` or its column's type name; a table id once per platform; a confirmed table has a release, the same types as rows and as targets, and its cells use the letters above; confirmed lengths have a release, types with a `length`, each once per platform, and positive integers at the positions above; confirmed sizes have a release, types of their platforms and positive integers; a CDS type once, letter case ignored, as `<Name>` or `hana.<NAME>`, with a `sqlType` that is a type on every platform of the entry, or a `note` that says why there is none, and never with the `CLOUD` tag; a source per entry.

**Confirmed facts.** `confirmedTables` holds what a system answered, next to what the guides print in `conversionTables` and `conversions`. Neither replaces the other. The build adds a pair of `confirmedTables` to the generated conversions only where no table and no entry of the guides has it (`type-rules.md` §7.5); `confirmedComparisons`, `confirmedLengths` and `confirmedSizes` are generated as they are. The same goes for the functions: `confirmedReturnTypes` in `builtin-functions.json` has the result types of a system next to the `returnType` of the guides (`type-rules.md` §8.4). A probe repeats the table on another release, which gets a table of its own (`connectivity/live-access.md` §6.1). Consumers and the reading of the tables: `diagnostics/type-rules.md` §6 – §8.

### D. `docs/specs/diagnostics/<domain>-rules.md` (Linter, Syntax, Security, Migrator & IntelliSense)

Every diagnostic, syntax, security, performance, or migration rule MUST follow this template:

- **Rule ID:** `HANA-SYN-XXX` (Syntax/Structural), `HANA-SEC-XXX` (Security), `HANA-PERF-XXX` (Performance), `HANA-LINT-XXX` (Semantic/XML Lint), or `HANA-MIG-XXX` (XSC $\rightarrow$ XSA/HDI Migration, and migration to SAP HANA Cloud)
- **Severity:** `Error` | `Warning` | `Information` | `Hint` (plus `hanasql.analyze.*` setting and `@AnalyzerSuppress` / `hanasql-analyze-disable` suppression behavior where applicable; the shared suppression and `hanasql.analyze.rules` contract is `diagnostics/rule-suppression.md`)
- **Platform Scope:** `[XSC]` | `[XSA]` | `[HDI]` | `[CLOUD]`
- **Target Extensions:** e.g., `.sql`, `.hdbprocedure`, `.hdbfunction`, `.xsjs`, `.hdbrole`, `.xsaccess`, `.hdiconfig`
- **AST / Lexical Trigger:** Exact condition to match in the parser/analyzer.
- **Diagnostic Span & Message:** Exact span targeting rules and clear diagnostic message shown in VS Code Problems panel.
- **QuickFix / Refactoring Transformation:** (use the matching language fence: `sql`, `jsonc`, `javascript`, `xml`, etc.)
  - **Vulnerable / Invalid / Legacy Code (`Before`):**

    ```sql
    -- Example before
    ```

  - **Refactored / Fixed / Migrated Code (`After`):**

    ```sql
    -- Example after
    ```

_(Note: Pure IntelliSense capability specs such as `docs/specs/diagnostics/sql-intellisense.md` may instead document target languages, comment/string suppression rules, trigger tables, and catalog mappings.)_

#### Data Lake Relational Engine syntax

> Source: SAP HANA Cloud, Data Lake Administration Guide for Data Lake Relational Engine (SAP HANA DB-Managed), "Data Lake Relational Engine Versus SAP HANA Database Syntax"

Data Lake Relational Engine is another product with its own SQL; statements of both products can look alike and still differ in their clauses. `.sql` files hold SAP HANA SQL, and a rule decides a Data Lake Relational Engine form by this test:

1. **Accept** it when SAP HANA reads the same words in no other way, so that accepting it cannot hide a SAP HANA error (`CREATE TABLE IF NOT EXISTS`, `FETCH NEXT c INTO ...`).
2. **Report** it when SAP HANA gives the same words another meaning or requires a form that Data Lake Relational Engine leaves out (`ALTER TABLE t ADD c INT`, which SAP HANA writes `ADD (c INT)`). The diagnostic follows SAP HANA.

A rule that accepts or reports such a form says so in its own text, with a citation of the Data Lake SQL reference topic. Data Lake Relational Engine procedures, functions and types that SAP HANA does not have are out of scope: no rule models them, and a Data Lake Relational Engine script silences their findings with `hanasql-analyze-disable-file` (`diagnostics/rule-suppression.md`).

### E. `docs/specs/connectivity/<protocol>.md` (Live DB Management & Activation)

Must document exact wire-level and SQL-level contracts:

- Stored procedure signatures, input/output table types, and parameter schemas (`_SYS_REPO`, `_SYS_DI`).
- JSON request/response payloads and status/error code tables.
- `@sap/hana-client` connection parameters, SSL/TLS options, and catalog introspection SQL queries.
