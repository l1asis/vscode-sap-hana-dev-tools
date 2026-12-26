# Classic `.hdbrole` & HDI `.hdbmigrationtable` Formatting Specification (`hdbrole-formatting.md`)

> Source: SAP HANA Developer Guide, "Repository Roles" … "Application Privileges"
> Source: SAP HANA Developer Guide, "Package Privilege Options"
> Source: SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "SAP HDI Artifact Types and Build Plug-ins Reference" … "Virtual Packages (.hdbvirtualpackage)" (`hdbmigrationtable`)

---

## 1. Classic `.hdbrole` DSL `[XSC]`

### Dual-Mode Disambiguation (`hdbrole`)
- When first non-trivia token is `{`, route `.hdbrole` to the JSON/JSONC formatter (`[HDI]` / `[XSA]` / `[CLOUD]`).
- Otherwise (starts with `role` or anonymous classic block `{ ... }` containing `:` privilege statements), use the Classic `.hdbrole` DSL formatter (`[XSC]`).
- Note: Minimal `{ application privilege: ...; }` without a leading `role` keyword still contains privilege keywords + `;` instead of JSON `"key":`, so sniffing `role` OR top-level `{` followed by quoted string key cleanly disambiguates both SAP docs forms.

### Grammar & Tokens
- **Catalog names `[XSC]`:** `catalog sql object "SCHEMA"."NAME"` and `catalog schema "SCHEMA"` names are SQL delimited identifiers (`docs/specs/grammars/sql-sqlscript.md` §2). Inside `"..."`, `""` is an escaped quote and a backslash is an ordinary character, and a name does not span lines. The offline syntax check follows this rule (`HANA-SYN-001`, `syntax-rules.md`).
- **Comments:** `// ...` and `-- ...` line comments, plus `/* ... */` block comments; pragmas via `hanasql-format off` / `hanasql-format on`.
- **Header:**
  ```text
  role <package>::<role_name>
  [extends role <package>::<role_name> { , <package>::<role_name> }]
  [extends catalog role "<role>" { , "<role>" }]
  {
      ...
  }
  ```
- **Statements inside `{ ... }`:**
  Each terminated by `;`:
  - `system privilege: BACKUP ADMIN, USER ADMIN;`
  - `catalog schema "MYSCHEMA": SELECT, INSERT;`
  - `schema pkg:app1.hdbschema: INSERT, UPDATE, DELETE;`
  - `catalog sql object "MYSCHEMA"."MYTABLE": SELECT WITH GRANT OPTION;`
  - `sql object pkg:VIEW1.attributeview, pkg:PROC1.hdbprocedure: SELECT, DROP;`
  - `analytic privilege: pkg:AP1.analyticprivilege, pkg:AP2.analyticprivilege;`
  - `catalog analytic privilege: "sp3";`
  - `package pkg1, pkg2: REPO.READ;`
  - `application privilege: pkg::Execute, pkg::Save;`

- **What the statements grant** (hover cards: `docs/specs/diagnostics/sql-intellisense.md` §2.15):

  | Statement | Fact |
  | :--- | :--- |
  | `extends role` | The role has all privileges of the other roles. |
  | `catalog sql object` | An object by its catalog name. For an object of the repository, the next activation of its file drops the privilege: use `sql object`. |
  | `sql object` | The object that a design-time file creates. |
  | `package` | Also applies to the sub-packages. |
  | `application privilege` | Defined in the `.xsprivileges` of the package. |

- **Package privileges:** `REPO.READ`; for packages of this system `REPO.EDIT_NATIVE_OBJECTS`, `REPO.ACTIVATE_NATIVE_OBJECTS`, `REPO.MAINTAIN_NATIVE_PACKAGES`; for packages of another system `REPO.EDIT_IMPORTED_OBJECTS`, `REPO.ACTIVATE_IMPORTED_OBJECTS`, `REPO.MAINTAIN_IMPORTED_PACKAGES`.

### Canonical Layout Rules
1. **Header Alignment:** Keep `role <name>` at indent `0`; place each `extends role ...` / `extends catalog role ...` clause on its own line at indent `0`; place `{` at end of the last header line after a single space (matching VS Code/CDS conventions), or at indent `0` for anonymous `{ ... }` blocks. Close `}` at indent `0` without trailing `;`.
2. **Privilege Entries (`+1` indent):**
   - Preserve exact separator spacing inside qualified targets (`acme.com.roles::JobAdministrator`, `sap.example:VIEW1.attributeview`, `"SYSTEM"."TABLE2"` — **no** spaces around `.`, `::`, or target `:`).
   - Emit `: ` (no space before `:`, one space after `:`) before the privilege list, separating comma-delimited targets and privileges with `, `.
   - Wrap long privilege lines cleanly at indent `+2` after `,` when exceeding `maxLineLength`.
   - End each privilege statement with `;` (attaching any same-line trailing comment cleanly).
3. **Identifier & Keyword Case Safety:** Never alter case of package paths, object names, privilege constants, `role`, `extends`, or `WITH GRANT OPTION`.

---

## 2. HDI `.hdbmigrationtable` `[HDI]` `[CLOUD]`

### Section Marker Grammar
```text
== version = <int>
<HDI table DDL: COLUMN TABLE | ROW TABLE ... (no trailing semicolon)>
== migration = <int>
<Standard SQL DDL statements: ALTER TABLE ...; RENAME COLUMN ...;>
```
Markers matching `/^\s*==\s*(version|dev-version|migration)\s*=\s*(\d+)\s*((?:\/\*|--).*)?$/i` partition the file into independent SQL/DDL sections (including `== version=28` without spaces, and a marker followed by a comment). A line inside a `hanasql-format off` region (from a line with an `off` pragma comment to the next line with an `on` one) is never a marker. `splitMigrationTable` (`src/formatter/migration-table.ts`) does the split for the formatter and for the style rules (`docs/specs/diagnostics/style-rules.md` §3.6).

### Canonical Layout Rules
1. **Marker Header Line:** Normalize header lines to `== <lowercase-kind> = <number>` at indent `0` (`== version = 2`, `== dev-version = 28`, `== migration = 2`). Separate consecutive sections with 1 blank line (respecting `maxConsecutiveBlankLines` / header spacing).
2. **Section Bodies:**
   - Format each section's body using the core SQL formatter (`format()`).
   - `== version` / `== dev-version` bodies contain headerless HDI table definitions (`COLUMN TABLE ...`, `ROW TABLE ...`), which `HDI_FIRST` automatically keeps free of a trailing `;` even when `trailingSemicolon` is `'add'`.
   - `== migration` bodies contain migration DDL statements (`ALTER TABLE ...;`, `RENAME COLUMN ...;`), formatted under the user's configured SQL formatting options.
3. **Pragma & Recovery:** Handle `hanasql-format off`/`on` safely and never corrupt marker lines even if immediately adjacent to statements or comments.
