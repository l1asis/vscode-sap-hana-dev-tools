# XSJS

`.xsjs` and `.xsjslib` files get the JavaScript features of VS Code, together with what the extension knows about SAP HANA. Nothing has to be set up.

## JavaScript features

VS Code's own TypeScript service reads the files as JavaScript:

- completion for local variables and built-ins such as `Array` or `JSON`
- hover with inferred types
- Go to Definition, references and renames
- syntax errors

Every file has its own scope, as on the server. Browser globals such as `window` and `document` are not offered.

### The `$` API

The `$` API, XSDS and XSUnit (`jasmine`, Mockstar) have types. Hover shows their documentation, whether they are deprecated, and which APIs XS Advanced (`@sap/xsjs`) does not support or runs differently.

### Type checks

TypeScript reports types only when you ask for it. Put this comment at the top of a file:

```js
// @ts-check
```

To check every file, set `checkJs` to `true` in the [`jsconfig.json`](#project-wide-references-and-renames).

### Language level

By default, the built-ins of ES2018 are offered in `xsjs` files, and those of ES2023 in `async-xsjs` files. A `jsconfig.json` or `tsconfig.json` that sets `lib` decides for itself.

## Dialects

`hanasql.xsjs.dialect` tells the extension which JavaScript you write:

| Value | Files |
| :--- | :--- |
| `auto` (default) | `async-xsjs` when the nearest `package.json` lists `@sap/async-xsjs` in its `dependencies`, else `xsjs` |
| `xsjs` | Scripts of XS Classic and `@sap/xsjs` |
| `async-xsjs` | ES modules of `@sap/async-xsjs` |

- **`xsjs`:** the guarded `catch (e if ...)` of XS Classic is accepted. A top-level `import` or `export` is reported (`HANA-SYN-035`).
- **`async-xsjs`:** the asynchronous calls of the XS API return Promises, such as `$.hdb.getConnection`, `executeQuery`, `commit` and `$.import`. With `// @ts-check`, a missing `await` shows up as a type error.

```js
// @ts-check
const conn = $.hdb.getConnection();
conn.executeQuery('SELECT * FROM DUMMY'); // error: getConnection() needs an await
```

## Libraries

A library that is loaded with `$.import("<package>", "<library>")` is looked up in the workspace as `<package as folders>/<library>.xsjslib`. When several files match, the nearest one counts.

```js
const orders = $.import('demo.sales.lib', 'orders'); // demo/sales/lib/orders.xsjslib
orders.loadOpen();
```

- **Completion and hover** show the top-level functions and variables of the library. A `var` inside a top-level `if` or `try` block counts too.
- **Go to Definition** works on the call, on `$.<package>.<library>` and on each member.
- **Missing libraries** get an information note (`HANA-LINT-010`), because another project may deploy them. Packages of SAP (`sap.*`) are skipped.

## Database objects in strings

XSJS code names tables and views in strings. The extension reads these names from the [workspace index](intellisense.md#workspace-objects).

### XS Data Services

| Where | What you get |
| :--- | :--- |
| Strings of `$importEntity` | Completion of the CDS namespaces, contexts and entities |
| Table name of `$defineEntity` | Completion of the tables and views |
| Entity names of `$getEntity` and `$entity` | Completion of the CDS entities |
| The entity and its instances (`order.`) | Completion of the fields, also through structures and associations (`order.customer.name`) |
| Keys of the objects that you pass to `$get`, `$findAll`, `new Order({ … })` or `$project` | Completion of the fields |

Hover shows the columns, and Go to Definition opens the file. An association that you add on import leads to the fields of its target.

### SQL strings

A table, view, procedure or column in a SQL string shows its card on hover and opens its definition. Find All References and Rename include these strings. See [Rename a database object](navigation-and-rename.md#rename-a-database-object).

## Project-wide references and renames

References and renames of JavaScript names reach open files only, until a `jsconfig.json` lists the others. Run **SAP HANA XSJS: Configure jsconfig.json for Project-Wide XSJS Features** to create it:

```json
{
  "compilerOptions": { "checkJs": false },
  "include": ["**/*.js", "**/*.xsjs", "**/*.xsjslib"]
}
```

An existing `jsconfig.json` gets the two XSJS patterns added to its `include`. One that contains comments stays as it is, and a message says so. Add the patterns by hand then.

## TypeScript 7

The features work with the TypeScript that is built into VS Code, and with the TypeScript 7 extension (`js/ts.experimental.useTsgo`). TypeScript 7 has two more needs:

- **A trusted workspace.** In an untrusted one, the built-in TypeScript serves the files.
- **`node` on the `PATH`**, on the desktop. TypeScript 7 uses it to run this extension's XSJS converter. Without it, a warning says so, and [the extension's own features](#turn-typescript-off) serve the files.

With TypeScript 7 turned on for all workspaces, its extension may warn once per session that our TypeScript server plugin will not load. The warning is harmless: that plugin serves only the built-in TypeScript.

## Turn TypeScript off

Set `hanasql.xsjs.languageService` to `off` to keep TypeScript out of XSJS files. The default is `auto`.

The extension's own features then take over, as they do when no TypeScript service is available: completion, hover and parameter hints for the `$` API, XSDS and XSUnit, and simpler syntax checks (`HANA-SYN-030` – `034`). Inferred types and renames of JavaScript names are not available.

Set `hanasql.xsjs.enableIntelliSense` to `false` to turn off these features. It also turns off the completion and hover for [libraries](#libraries) and [database objects in strings](#database-objects-in-strings).

## Checks

XSJS files have checks for [security](checks.md#security), [performance](checks.md#performance) and [migration](checks.md#migration). They run with and without TypeScript.

## Learn more

The [specification](../specs/diagnostics/xsjs-language-service.md) has the exact behavior.
