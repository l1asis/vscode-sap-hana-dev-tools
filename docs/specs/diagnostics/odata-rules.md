# OData Service Checks (`odata-rules.md`)

> **Status:** Authoritative Specification (Phase 3)
> **Rule Namespace:** `HANA-LINT-701` – `HANA-LINT-706`
> **Platforms:** `[XSC]` `[XSA]`
> **Code:** `src/analyzer/odata.ts` (reading a service, the rules, the names it reads from the index)

The checks of the columns that an `.xsodata` file names, against the workspace index (`workspace-index.md`) and against each other, and the clauses that the target platforms do not take. The syntax of the file is `grammars/xsodata.md` §5. Without them, a misspelled column fails only when the service is activated or called.

---

## 1. Rules

> Source: SAP HANA Developer Guide, "OData Service Definition Language Syntax (XS Advanced)" § Syntax, § conditions 5, 6 and 7; "OData Property Projection"; "OData Key Specification"; "OData Associations"

| Rule ID | Severity | Index | Trigger |
| :--- | :--- | :--- | :--- |
| `HANA-LINT-701` | `Error` | needed | A column name of an entity set or an association is no column of its object (§3.1). |
| `HANA-LINT-702` | `Error` | not read | The column lists of an association that belong together have different lengths (§3.2). |
| `HANA-LINT-703` | `Warning` | for the key of a table | `without` lists a key column, or `with` leaves one out (§3.3). |
| `HANA-LINT-704` | `Error` | not read | An entity set has a second `with` or `without` list (§3.4). |
| `HANA-LINT-705` | `Error` | not read | A clause or setting that only `[XSA]` has in a service for `[XSC]` (§3.5). |
| `HANA-LINT-706` | `Error` | for the key of a table | `concurrencytoken` on an entity set where the target platforms reject it (§3.6). |

**Common to all rules.** Target extension `.xsodata` (language `xsodata`). Category `lint`. Off with `hanasql.analyze.syntax` set to `false`. They follow `hanasql.analyze.rules` and the suppression comments of a C-like file (`rule-suppression.md`). They run on open documents and in workspace analysis, with the index of `workspace-index.md` §4.4.

| Point | Decision |
| :--- | :--- |
| One rule for a missing column, or one for each place | One, `HANA-LINT-701`. The mistake, the message and the fix are the same in every place. |
| `HANA-SYN-*` for the rules that need no index | No. The text follows the grammar, except for `HANA-LINT-704`, and the conditions are about what the names mean. One family keeps the checks of a service together. |
| `HANA-SYN-*` for `HANA-LINT-705` and `706` | No. Those rules do not read the target platforms, and the text is valid on one of them. |
| Severity of `HANA-LINT-703` | A warning. The guides say that key fields of tables must not be left out, but not what the activation does, and they do not mention the keys that a service lists itself. |

**Unknown stays silent.** A rule reports only what the file and the index make certain (§2.2, §2.3).

---

## 2. Shared Definitions

### 2.1 Places

The column names that the rules read are those of column rename (`sql-intellisense.md` §8.10 columns, the `xsodata` row), read by the same code (`readODataService`):

| Place | Object |
| :--- | :--- |
| the list after `with`, `without`, `key` / `keys`, `concurrencytoken` | the object of the entity set |
| the column after `of` in `aggregates` | the object of the entity set |
| the list after the entity set of `principal` and `dependent` | the object of that entity set of the service: its `as` name, or the name it has without one |
| the lists of `principal` and `dependent` after `over` | the link table |

`etag`, which `HANA-SYN-021` reports, is read as `concurrencytoken` (`grammars/xsodata.md` §3.2), so its columns are checked, too.

The column of `generate local` is no place: the service adds it. An end that names an entity set which the service does not have, or has twice, has no object.

### 2.2 The object

> Source: SAP HANA Developer Guide, "OData Service Definition Language Syntax (XS Advanced)" § Syntax

The reference is looked up in the index (`workspace-index.md` §3.2). Of the tables, views and synonyms that it matches, those of the workspace folder of the service count; when it has none, all of them. `"<package>/<file>.<suffix>"` matches the objects of the file that have the file's name.

The object is known when exactly one counts, and it is `certain` (`workspace-index.md` §2.10: a script may drop or change the others). A synonym is followed under the same conditions, at most 4 times; one whose target the index does not hold gives no object.

The columns are known when the index knows every column (`SchemaIndex.knowsEveryColumn`) and the database cannot have others: the columns of a calculation view, and of a view that takes `*` from a system view, are never known (`columnsRevisable`, `workspace-index.md` §2.11, §3.8).

### 2.3 Damaged files

- A list counts only when it is whole: strings that are not empty and end on their line, one comma between two of them, and the closing parenthesis. `aggregates` needs `<function> of "<column>"` between the commas.
- An entry is read up to where another one seems to start, when the `;` between them is missing: a string that no keyword of the entry introduces, or the word `association`.

---

## 3. Rule Details

### 3.1 `HANA-LINT-701` – no column of the object

- **Trigger:** the object of a place and its columns are known (§2.2), and the name is none of them. Names are compared exactly, letter case included: `"id"` is not the column `ID`. A column of a CDS entity has its name as the index gives it (`workspace-index.md` §3.7). The name of the column that `generate local` adds is not reported in the lists of its entity set, nor at an end of an association that names the entity set.
- **Span:** the string, quotes included.
- **Message:** `Table "<object>" has no column "<name>".` or `View "<object>" has no column "<name>".`, then `Did you mean "<column>"?` when one column is close, after a space. `<object>` is the object after synonyms.
- **QuickFix:** `Change to "<column>"` for the close column, preferred. Close is defined in `tabledata-rules.md` §3.3.

Before (`shop::ORDERS` has `ORDER_ID`, `AMOUNT`):

```xsodata
service { "shop::ORDERS" as "Orders" with ("ORDER_ID", "AMOUNTS"); }
```

After:

```xsodata
service { "shop::ORDERS" as "Orders" with ("ORDER_ID", "AMOUNT"); }
```

### 3.2 `HANA-LINT-702` – association lists of different lengths

> Source: SAP HANA Developer Guide, "OData Service Definition Language Syntax (XS Advanced)" § conditions 5, 6 and 7

The columns of the two ends are joined in pairs, by their order. With a link table, the list after `over` for an end is joined with the list of that end.

- **Trigger:** both lists of a pair are there and whole, and their numbers of columns differ:
  - `principal` and `dependent` of the association;
  - `principal` and `principal` after `over`; `dependent` and `dependent` after `over`.
- With `over`, the ends are joined through the link table, but the guides ask for the same number there, too, so the first pair counts as well.
- **Span:** the second list of the pair, parentheses included.
- **Messages:** `The dependent end lists 1 column, the principal end 2. The columns are joined in pairs.`; `The link table lists 1 column for the principal end, which has 2. The columns are joined in pairs.` (`columns` for any other number than 1).

Before:

```xsodata
association "Order_Items" principal "Orders"("ORDER_ID", "YEAR") multiplicity "1" dependent "Items"("ORDER_ID") multiplicity "*";
```

After:

```xsodata
association "Order_Items" principal "Orders"("ORDER_ID", "YEAR") multiplicity "1" dependent "Items"("ORDER_ID", "YEAR") multiplicity "*";
```

### 3.3 `HANA-LINT-703` – key column without a property

> Source: SAP HANA Developer Guide, "OData Property Projection"; "OData Key Specification"

The key of an entity type refers to its properties, so a key column needs one.

- **Key columns:** those of the `key` / `keys` list; without the clause, the primary key of the object when it is a table whose columns are known (`SchemaIndex.primaryKeyOf`). With `generate local`, none: the generated column is the key.
- **Trigger:** the entity set has one property list, which is whole, and:
  - `without` names a key column; each one is a finding on its string;
  - `with` lacks key columns; one finding on the word `with`. Not when `HANA-LINT-701` reports a name in the list, which may be the misspelled key.
- A key column that `HANA-LINT-701` reports is left out.
- **Messages:** `"<name>" is a key column: the entity set needs its property.`; `with leaves out the key column "<name>".`, `with leaves out the key columns "<name>", "<name>".`
- **QuickFix:** preferred. `Remove "<name>" from without`, unless it is the only name or a comment stands beside it; `Add "<name>" to with`, `Add the key columns to with` for several.

Before (`ORDER_ID` is the primary key):

```xsodata
service { "shop::ORDERS" as "Orders" with ("AMOUNT"); }
```

After:

```xsodata
service { "shop::ORDERS" as "Orders" with ("AMOUNT", "ORDER_ID"); }
```

### 3.4 `HANA-LINT-704` – second property list

> Source: SAP HANA Developer Guide, "OData Service Definition Language Syntax (XS Advanced)" § Syntax

- **Trigger:** an entity set with more than one whole list after `with` or `without`: `with` and `without` together, or one of them twice.
- **Span:** the word before each list after the first.
- **Message:** `An entity set takes one property list: with or without.`

### 3.5 `HANA-LINT-705` – clause of XS Advanced in a service for XS Classic

`grammars/xsodata.md` §3.2 and §5.2 have the platforms of the keywords. SAP HANA rejects the file when it is activated.

- **Trigger:** one of the words `hints`, `limits`, `noDimensionAnnoOnTextProperty`, `admindata`, `scopes`, `expand` and `COUNT`, in any letter case, and the target platforms (`sql-intellisense.md` §11) have `xsc` and not `hdi`. With both, or without a known platform, the service can be one of XS Advanced, and the rule is silent.
- **Span:** the word.
- **Message:** `'hints' is available in XS Advanced only. XS Classic rejects the service.`
  Every name of a service is a string, so the word is always the keyword. The words inside of a reported clause (`max_body_size`, `read`) have no finding of their own.
- **QuickFix:** none. The clauses have no counterpart in `[XSC]`, and removing a limit or a scope is a decision.

Reported for `[XSC]`, valid for `[XSA]`:

```xsodata
service { "shop::ORDERS" as "Orders"; }
settings { support null; limits max_records = 500; }
```

### 3.6 `HANA-LINT-706` – `concurrencytoken` where it cannot stand

`grammars/xsodata.md` §5.3 has the conditions of the platforms.

- **Trigger:** each target platform (`sql-intellisense.md` §11) that has OData services rejects the entity set: `xsc` for the first row, `hdi` for the others. With both, or without a known platform, a service that one of them takes is not reported.

| Condition | Rejected by | Span | Message |
| :--- | :--- | :--- | :--- |
| A generated key | `[XSC]` | the word `concurrencytoken` | `XS Classic does not take concurrencytoken with a generated key.` |
| `aggregates` | `[XSA]` | the word `concurrencytoken` | `XS Advanced does not take concurrencytoken with aggregates.` |
| A name of its list is a key column (§3.3) or the generated column | `[XSA]` | the string | `"<name>" is a key column: XS Advanced does not take it in concurrencytoken.` |

- When both platforms reject it, each has its finding, as the reasons differ.
- The list counts only when it is whole (§2.3). The primary key of a table is known only with the index.
- **QuickFix:** for a key column `Remove "<name>" from concurrencytoken`, preferred, unless it is the only name or a comment stands beside it. None for the others: the service needs another key, or no ETag.

Reported for `[XSC]`, valid for `[XSA]`:

```xsodata
service { "shop::ORDERS" as "Orders" key generate local "ID" concurrencytoken; }
```

Reported for `[XSA]`, valid for `[XSC]` (`ORDER_ID` is the primary key):

```xsodata
service { "shop::ORDERS" as "Orders" concurrencytoken ("STATUS", "ORDER_ID"); }
```

After the fix:

```xsodata
service { "shop::ORDERS" as "Orders" concurrencytoken ("STATUS"); }
```

---

## 4. Re-analysis

An open `.xsodata` document, and the workspace result of a closed one, is analyzed again when the index announces a name it reads (`workspace-index.md` §4.4): of each entity set and link table the name after the last `::`, else after the first `/`; of `"<package>/<file>.<suffix>"` the name of the file. A change of a synonym's target announces the synonym, too.

---

## 5. Out of Scope

- An object that the index does not hold: it may be in the database. An end that names an entity set the service does not have.
- The other conditions of the syntax: a `key` list for a table and a table without a primary or generated key, both of which `[XSC]` rejects; `aggregates` without a generated key, which `[XSC]` activates; `from` in `navigates`.
- The place of `retain order`, the operations of `scopes`, and scopes of an entity set without those of the service (`grammars/xsodata.md` §5.2).
- `aggregates`, `concurrencytoken` and association columns that the property list leaves out.
- The types of the columns that an association joins.

---

## 6. Tests

`test/odata-rules.test.ts`, without VS Code, with a `SchemaIndex` built from file contents:

- `HANA-LINT-701`: each place with a column of the object and with a missing one, letter case, quoted names with escapes, the QuickFix, `generate local`; a table, a view, a CDS entity; the object by name, schema, file, and through a synonym; an object outside the index, two objects of one name, an object of another workspace folder, a script that leaves an object uncertain, a calculation view, a table known in part (all silent).
- `HANA-LINT-702`: each pair, equal lengths, an absent list.
- `HANA-LINT-703`: `with` and `without`, a listed key, a primary key, a generated key, a view without a key, the QuickFixes.
- `HANA-LINT-704`: both words, one word twice.
- `HANA-LINT-705`: each setting and clause, each set of target platforms, the words as names.
- `HANA-LINT-706`: each condition for each set of target platforms, the primary key with and without the index, lists that are not whole, the messages and the QuickFix.
- Damaged files: an unclosed list, a missing comma, a missing `;`, an unclosed string, no index.
- Settings, suppression, and the names that a service reads.

`test/host/workspace-index.test.ts`, in VS Code: an open service whose table changes on disk.

`samples/broken/odata/`: one finding of each rule, with its QuickFixes (`samples/broken/README.md`).
