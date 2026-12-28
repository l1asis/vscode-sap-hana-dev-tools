# XS JavaScript Language Service Specification (`xsjs-language-service.md`)

> **Status:** Authoritative Specification (Phase 3).
> **Platforms:** `[XSC]` `[XSA]` (`@sap/xsjs`, `@sap/async-xsjs`)
> **Extensions / Language IDs:** `.xsjs` (`xsjs`), `.xsjslib` (`xsjslib`)
>
> **Related specs:**
> - `docs/specs/diagnostics/sql-intellisense.md` §1.3, §2.5–§2.7 (our XSJS completion, hover, signature help)
> - `docs/specs/diagnostics/syntax-rules.md` `HANA-SYN-030`..`034` (our XSJS syntax checks)
> - `docs/specs/diagnostics/security-rules.md`, `migration-xsc-to-hdi.md` (`HANA-SEC-010`..`012`, `HANA-MIG-011`, `HANA-MIG-020`)
> - `docs/specs/diagnostics/performance-rules.md` §10 (`HANA-PERF-201`..`203`)
> - `docs/specs/artifacts/xsjs-formatting.md` (formatting through VS Code's JavaScript formatter)
> - `docs/specs/catalogs/xsjs-api.json` → `resources/xsjs.d.ts`
> - `docs/specs/diagnostics/workspace-index.md` (the database objects of §9)

VS Code's TypeScript service provides plain JavaScript features for `.xsjs` / `.xsjslib`. This extension keeps the SAP-specific parts. No JavaScript parser or TypeScript copy ships in the VSIX (`AGENTS.md` §3 rule 5). Both backends below use the TypeScript instance the user's VS Code already runs.

---

## 1. Feature Ownership

Modes (§6): `ts6` = the TypeScript 6 server plugin serves the file (§4); `ts7` = the TypeScript 7 content mapper serves the file (§5); `fallback` = neither.

| Feature | `ts6` / `ts7` | `fallback` |
| :--- | :--- | :--- |
| Highlighting | ours (`syntaxes/xsjs.tmLanguage.json`, unchanged) | ours |
| Completion: locals, ES built-ins, members of inferred types | TypeScript | — |
| Completion / hover / signature help on `$` chains, XSUnit, XSDS | TypeScript, from `resources/xsjs.d.ts` JSDoc (§6.2) | ours (`sql-intellisense.md` §1.3) |
| Completion in `$.import` string arguments | ours | ours |
| Hover on locals | TypeScript | ours (`sql-intellisense.md` §2.7) |
| Go to definition, references, rename, document highlights within a file | TypeScript | — |
| Completion, hover and definition for `$.import` libraries of the workspace, `HANA-LINT-010` | ours (§8) | ours (§8) |
| Completion, hover and definition for the database objects and fields of XSDS entities; hover and definition for the objects and columns of SQL strings | ours (§9) | ours (§9) |
| Find All References and Rename of database objects named in strings | ours, beside TypeScript (§9.6) | ours (§9.6) |
| Syntax errors | TypeScript | ours (`HANA-SYN-030`..`034`) |
| Type checks | TypeScript, opt-in (§3 R5) | — |
| `HANA-SEC-*`, `HANA-MIG-*`, `HANA-PERF-*` | ours | ours |
| Formatting and `hanasql-format off` pragmas | ours (`xsjs-formatting.md`) | ours |

---

## 2. XSJS-to-JavaScript View

One pure TypeScript module, `src/xsjs/js-view.ts`, with no imports at all (the plugin package ships a copy). The server plugin, the content mapper and the analyzer use it.

```ts
type XsjsDialect = 'xsjs' | 'async-xsjs';           // §7
interface XsjsJsView {
  readonly text: string;                             // JavaScript handed to TypeScript
  readonly edits: readonly { start: number; end: number }[]; // blanked ranges, for tests and hover
}
function toJavaScriptView(text: string, dialect: XsjsDialect): XsjsJsView;
```

**Invariants** (tests enforce them):

1. `view.text.length === text.length`, and every `\n` / `\r` stays at its offset. Positions map one to one, so both backends can report a single verbatim span, and TypeScript's text edits apply to the `.xsjs` file unchanged.
2. A changed character becomes a space (U+0020). The view never inserts or removes text.
3. Comments, strings, template literals and regex literals are never changed. `scanJsTokens` splits the text into words, punctuation and literals: a string, a template literal with its nested `${ … }`, and a regex literal are one token each. A `/` starts a regex unless the token before it ends an operand: a literal, an identifier that is not a keyword such as `return` / `typeof`, or `)` / `]`.
4. Text that already parses as JavaScript comes back unchanged (`view.text === text`, `edits.length === 0`).

**Transforms:**

| ID | Dialect | Input | Output | Source |
| :--- | :--- | :--- | :--- | :--- |
| V1 | `xsjs` `[XSC]` | catch clause with a guard: `catch (<ident> if <expr>)` | the `if <expr>` is replaced with spaces: `catch (<ident>        )` | SAP HANA XS JavaScript Reference, "Differences between XS JavaScript on Node.js and on SAP HANA XS Classic" § JavaScript VM |

V1 trigger: the tokens `catch` `(` `<ident>` `if`. `<expr>` runs to the `)` that closes the catch `(`, counting nested `()`, `[]`, `{}`. Strings, comments and regexes inside it are skipped as tokens. Without a closing `)` (unbalanced input), the view keeps the text and the syntax error stays visible. `findConditionalCatches` returns each guarded clause with its block, so `HANA-MIG-021` (§7.3) shares the scan.

V1 limits:

- **Catch chains.** SpiderMonkey accepts several guarded clauses after one `try` (`catch (e if a) {…} catch (e if b) {…}`). The view blanks every guard, but JavaScript allows one `catch` per `try`, so TypeScript still reports the second clause. `HANA-MIG-021` tells the user to merge the clauses.
- **Errors inside a guard.** A typo inside `<expr>` is blanked with the guard. TypeScript does not see it, and neither do `HANA-SYN-030`..`034`, which run on the view too (§6.2).

Examples, our own:

```javascript
// input  [XSC]
try { load(); } catch (err if err.code === 404) { notFound(); }
// view (same length)
try { load(); } catch (err                    ) { notFound(); }
```

---

## 3. Project Rules

Every backend applies these to `.xsjs` / `.xsjslib` files.

| ID | Rule | Why |
| :--- | :--- | :--- |
| R1 | Script kind **JavaScript** (`ScriptKind.JS`; a `.js` virtual extension in `ts7`) | TypeScript 6 falls back to `TS` for an unknown extension (§4.2). JavaScript checking allows expando properties, JSDoc types and implicit `any`. |
| R2 | **One scope per file**: `moduleDetection: "force"` (`xsjs` dialect). In `async-xsjs`, files are ES modules anyway. | Top-level names of a `.xsjs` program are not visible to other programs. A library is reached only through `$.import` (§8). Without R2, TypeScript puts every script's top-level declarations in one global scope and reports false duplicate identifiers. `.d.ts` files stay global, so `$` keeps working. Source: SAP HANA XS JavaScript Reference, "Using Server-Side JavaScript Libraries" |
| R3 | **No DOM**: `lib` is an ES library only: `["es2018"]` (`xsjs`), `["es2023"]` (`async-xsjs`), unless the project sets `lib` (§3.2). | XSJS runs on the server: there is no `window`, `document` or `fetch`. `lib` only controls which globals exist. TypeScript does not reject newer syntax in JavaScript files by `target`, so a lib that is too new hides nothing. A lib that is too old reports false "cannot find name" errors. |
| R4 | **`resources/xsjs.d.ts` is a root file** of every project that contains an XSJS file, with no setup command. The `async-xsjs` dialect gets its variant `resources/async-xsjs.d.ts` instead (§7.2). | `$`, `jasmine`, `sap.*` and the XSUnit globals are declared there |
| R5 | **No forced type checking**: TypeScript's default for JavaScript applies. `// @ts-check` in a file, or `checkJs` in a `jsconfig.json`, turns it on. | Most XSJS code was never type-checked. Forcing it on would flood existing projects with errors. |

### 3.1 Strict Mode

> Source: SAP HANA XS JavaScript Reference, "Differences between XS JavaScript on Node.js and on SAP HANA XS Classic" § JavaScript VM
> Source: SAP HANA XS Advanced Migration Guide, "Optimizing XS Classic Application Development for Easier XS Advanced Migration" § Javascript VM
> Source: `@sap/xsjs@6.7.9` (npm): `differences.md` § JavaScript VM, `lib/runtime.js` § `readScript`
> Source: `@sap/async-xsjs@3.0.8` (npm): `lib/runtime.js` (`vm.SourceTextModule`)

**Conflict in the SAP guides.** Both guides are 2.0 SPS 08. The XS JavaScript Reference topic says XS Classic always runs XSJS in strict mode. The Migration Guide topic says XSJS does not always run in strict mode. Both statements sit in a V8-versus-SpiderMonkey comparison, and the Migration Guide does not say which runtime its sentence covers.

**Resolution** (rule 8: the shipped tool wins). The two statements describe different runtimes:

| Runtime | Strict mode | Evidence |
| :--- | :--- | :--- |
| `[XSC]` SpiderMonkey | always, without `'use strict'` | 076; `@sap/xsjs` `differences.md` (the text 076 excerpts) states it for XS Classic |
| `[XSA]` `@sap/xsjs` (Node.js) | only when the file itself starts with `'use strict'` | `readScript` compiles each `.xsjs` / `.xsjslib` with `new vm.Script(<file text>, <file name>)` and adds no directive, so Node.js runs the file in sloppy mode by default. This is the case 029 describes. |
| `[XSA]` `@sap/async-xsjs` (Node.js) | always | files are loaded as ES modules (`vm.SourceTextModule`), and module code is always strict |

**What TypeScript reports** (measured with TypeScript 6.0.3). TypeScript checks JavaScript as strict-mode code with or without R2. It reports a strict-mode error only in a file that is type-checked (`// @ts-check`, or `checkJs`), with two exceptions: legacy octal literals (`010`, 1121) and leading-zero decimals (`08`, 1489) are reported in every JavaScript file. These codes are errors only in strict-mode code:

<!-- wording: facts -->
| Code | Construct |
| :--- | :--- |
| 1100, 1215 | `eval` / `arguments` as a name or assignment target |
| 1101 | `with` statement |
| 1102 | `delete <identifier>` |
| 1121, 1487, 1489 | legacy octal literal, octal escape, decimal with a leading zero |
| 1212, 1214 | strict-mode reserved word as an identifier (`implements`, `package`, ...) |
| 1250, 1252 | function declaration inside a block, for ES5 |

Class bodies are strict on every runtime, so the class variants (1210, 1213, 1251) are not in the list. `test/xsjs-ts-plugin.test.ts` checks the list against TypeScript's message table.

**Rule.** For `[XSC]` and `async-xsjs`, these are real errors and are reported. For a file in the `xsjs` dialect (§7) with no `'use strict'` directive, they are real errors when the target platform set (`sql-intellisense.md` §11) holds `xsc`, and not when it has no `xsc` (`@sap/xsjs` only). The `ts6` plugin drops them in that case. For `ts7`, content mappers cannot filter diagnostics by code, so the extension filters the LSP diagnostic report (§5.4 step 3). The same code still breaks when it moves to `@sap/async-xsjs`. A migration hint for that move is not implemented yet.

### 3.2 Language Level

> Source: SAP HANA XS JavaScript Reference, "Differences between XS JavaScript on Node.js and on SAP HANA XS Classic" § JavaScript VM
> Source: `@sap/xsjs@6.7.9` (npm): `package.json` § `engines`
> Source: `@sap/async-xsjs@3.0.8` (npm): `package.json` § `engines`

| Runtime | Engine | Language level | Evidence |
| :--- | :--- | :--- | :--- |
| `[XSC]` | SpiderMonkey, version not documented | unknown | Negative result below |
| `[XSA]` `@sap/xsjs` | Node.js `^10 \|\| ^12 \|\| ^14` | ES2018 built-ins at least (Node.js 10) | `engines` |
| `[XSA]` `@sap/async-xsjs` | Node.js `^20.x \|\| ^22.x \|\| ^24.x` | ES2023 built-ins at least (Node.js 20) | `engines` |

**Negative result `[XSC]`** (`SPEC_RULES.md` §1 rule 8; manifest §2 S10):

- Search of the SAP guides for `spidermonkey|ecmascript|ES5|ES6|ES2015|ecmaVersion|jshint|eslint|jslint`:
  - _mention_: 076 and Migration Guide 029 name SpiderMonkey without a version; 077 says ECMAScript only for `@sap/async-xsjs` modules.
  - _mention_: XS JavaScript Reference 015 (JSLint in SAP HANA studio), Web Workbench Developer Guide 003, 004, 166 (ESLint in the editor). None names an ECMAScript edition or `ecmaVersion`.
  - Everything else is _other product_ (Node.js clients, SQL `JSON_*` functions).
- Outside the SAP guides: web search of the SAP Help Portal and SAP Community for the SpiderMonkey version and ES6 support of XS Classic. The SAP Community Q&A _JS engine in XS hana classic_ and the blog _SAP HANA SPS 11: New Developer Features; Node.js_ both returned HTTP 403, so they could not be read.
- SAP XS Classic samples at `SAP-archive/cloud-hana-shine-sp8` @ `1faebe9000f8` (20 files) and `SAP-archive/cloud-hana-shine-opensap` @ `4511e66d1e1d` (5 files): no `let`, `const`, arrow function, `class`, template literal or `for…of` in any `.xsjs` / `.xsjslib`. Absence in samples is not evidence that the engine lacks a feature (rule 8, _Incomplete lists are not evidence_).

**Rule (R3).** `lib` only decides which built-ins exist. Syntax newer than the runtime is not reported (R3 _Why_). So:

1. When the project's `jsconfig.json` / `tsconfig.json` sets `lib`, that value is used.
2. Otherwise the `xsjs` dialect gets `["es2018"]` and the `async-xsjs` dialect gets `["es2023"]`, the floors of the table above.
3. `[XSC]` gets the `xsjs` value too. No source states its level, and ES2018 is the most that XSJS code can rely on when it must also run on `@sap/xsjs`.
4. No rule reports ES2015+ syntax for `[XSC]` until a source states what the engine accepts.

---

## 4. Backend `ts6`: TypeScript 6 Server Plugin

### 4.1 Manifest

```jsonc
"contributes": {
  "typescriptServerPlugins": [{
    "name": "sap-hana-xsjs-ts-plugin",        // resolved from the extension's node_modules
    "enableForWorkspaceTypeScriptVersions": true,
    "languages": ["xsjs", "xsjslib"]          // no configNamespace (Q4)
  }]
},
"dependencies": { "sap-hana-xsjs-ts-plugin": "file:./ts-plugin" }
```

**Package.** `ts-plugin/` holds the plugin package (`package.json`, `main: dist/ts-plugin/index.js`). `npm run compile` runs `tsc` and then `scripts/build-ts-plugin.js`, which copies `out/src/ts-plugin/{index,rules}.js` and `out/src/xsjs/js-view.js` into `ts-plugin/dist/` with their relative paths. The build fails when a copied module requires anything except these files and the Node.js built-ins `fs` / `path`. `npm install` links `node_modules/sap-hana-xsjs-ts-plugin` to `ts-plugin/`. `vsce` follows the link and packages the files under `node_modules/sap-hana-xsjs-ts-plugin/`, the folder where tsserver looks for the plugin (`--pluginProbeLocations <extension folder>`). `.vscodeignore` drops the `ts-plugin/` copy.

### 4.2 VS Code and TypeScript behaviour the plugin relies on

> Source: `microsoft/vscode` @ `5ef4833c9e8c`: `extensions/typescript-language-features/src/tsServer/plugins.ts`, `src/typeScriptServiceClientHost.ts`, `src/tsServer/bufferSyncSupport.ts`, `src/configuration/fileSchemes.ts`
> Source: `microsoft/TypeScript` @ `v6.0.3`: `src/compiler/utilities.ts` § `ensureScriptKind`, `src/server/editorServices.ts` § `extraFileExtensions`

| Fact | Consequence |
| :--- | :--- |
| A plugin entry carries `languages`, `enableForWorkspaceTypeScriptVersions` and `configNamespace` | Manifest of §4.1 |
| Plugin languages get a full language provider: one per `configNamespace`, or one shared `typescript-plugins` provider when no namespace is set. Its diagnostics have the source `ts-plugin`. | VS Code opens `xsjs` documents in tsserver and registers completion, hover, definition, rename, diagnostics and formatting for them. §6 avoids duplicate providers. |
| `mode2ScriptKind` sends a script kind only for the four JS/TS language IDs | tsserver gets no script kind for `xsjs` |
| `ensureScriptKind` falls back to the file name and then to `TS` | Without a fix, `.xsjs` is checked as TypeScript (R1) |
| `extraFileExtensions` (host configuration) sets the script kind of files a `tsconfig.json` / `jsconfig.json` brings in, not of open files | The plugin needs both: `extraFileExtensions` for `jsconfig.json` `include`, and a `getScriptKind` override for open files |
| Full TypeScript features only for `file`, `untitled`, `walkThroughSnippet`, `vscode-notebook-cell`, `chat-code-block` schemes (plus workspace schemes on the web) | The formatter's `hanasql-xsjs-format:` document gets syntax-only features. Semantic features must come from the real document, through this plugin. |
| The TypeScript extension activates only for JS/TS languages (`onLanguage:*`) and `onCommand:_typescript.configurePlugin`. Once active, it starts tsserver for any open document of a standard or plugin language. | Our extension activates it (`extensions.getExtension(…).activate()`) when an `xsjs` / `xsjslib` document is open, and only then (§4.4) |
| tsserver keeps a plugin's `getExternalFiles` result as files attached to the project, but leaves them out of the program (TypeScript 6.0.3 `Project.updateGraphWorker`) | R4 also needs a `getScriptFileNames` override |
| `Project.close()` clears the project's root files and then asks the host for its compilation settings once more (TypeScript 6.0.3 `src/server/project.ts`, `src/compiler/resolutionCache.ts` § `clear`). From then on, `isClosed()` is true and `getRootFiles()` returns `undefined`, although its type says otherwise. | The host overrides of §4.3 must work on a closed project |
| VS Code sends `updateOpen` as a non-recoverable request: an error in it kills tsserver and counts as a crash. After five crashes within one hour, VS Code does not start tsserver again. | An exception in the plugin turns off JavaScript and TypeScript support for the whole window |
| Unified setting `js/ts.validate.enabled` (falls back to `<provider id>.validate.enable`) is read per language | A user can turn TypeScript's diagnostics off for XSJS alone with `"[xsjs]": { "js/ts.validate.enabled": false }` |

### 4.3 Plugin behaviour

Every rule applies only to a project with an `.xsjs` / `.xsjslib` root file. A project without one is left as tsserver built it (Q2). tsserver loads the plugin for every project, also in a workspace without XSJS files. A closed project counts as one without XSJS files (§4.2).

1. `create(info)`: wrap `info.languageServiceHost`:
   - `getScriptKind(f)` → `ScriptKind.JS` for `*.xsjs` / `*.xsjslib` (R1);
   - `getScriptSnapshot(f)` → snapshot of `toJavaScriptView(text, dialect).text` (§2) for those files, the original snapshot while the view changes nothing;
   - `getCompilationSettings()` → the base settings plus `moduleDetection: force` (R2), `lib` (R3) and `allowJs`, each only when the project does not set it (Q2). The result is cached per base object so tsserver sees stable options;
   - `getScriptFileNames()` → the root files plus the project's declaration file (R4): `async-xsjs.d.ts` when any XSJS root file is in the `async-xsjs` dialect (as for R3), else `xsjs.d.ts`.
2. Once per project service, `.xsjs` and `.xsjslib` are added to the host configuration's `extraFileExtensions` (`isMixedContent: false`, `ScriptKind.JS`). The plugin writes the field directly instead of calling `setHostConfiguration`, because that method reloads every project synchronously while tsserver is still creating one. When the first project is a configured project, the plugin reloads the projects once afterwards, so `include` patterns see the new extensions.
3. `getExternalFiles(project)` → that same declaration file, so tsserver watches it. The file is the extension's own `resources/xsjs.d.ts`, found by walking up from the plugin's folder: four levels in the VSIX (`node_modules/<plugin>/dist/ts-plugin/`), three in the repository. `async-xsjs.d.ts` is the file next to it; when it is missing, `xsjs.d.ts` serves both dialects.
4. The language service is wrapped:
   - syntactic and semantic diagnostics drop the strict-mode-only codes of §3.1 when `dropsStrictModeErrors(config, text)`;
   - with `enabled: false`, XSJS files get empty results: no diagnostics, an empty completion list, `undefined` for hover, signature help, definition, references and highlights, `[]` for code fixes, refactors and inlay hints, and `canRename: false`.
5. `onConfigurationChanged(config)` receives `{ enabled, targetPlatforms, dialect }` (`src/ts-plugin/rules.ts` `XsjsPluginConfig`), marks every project dirty and asks tsserver to refresh diagnostics.
6. The plugin uses the `typescript` module tsserver passes to it. At run time it imports only `fs`, `path`, `./rules` and `../xsjs/js-view`.

### 4.4 Extension side

`src/xsjs/ts-plugin-host.ts`. When the first `xsjs` / `xsjslib` document is open, it activates `vscode.typescript-language-features` and calls `getAPI(0).configurePlugin('sap-hana-xsjs-ts-plugin', config)`. It sends the config again when `hanasql.xsjs.languageService` or `hanasql.xsjs.dialect` changes, and when the target platform set changes (a setting or a workspace marker, `sql-intellisense.md` §11.2). `config.enabled` is `hanasql.xsjs.languageService !== "off"`. `config.targetPlatforms` is the resolved set, such as `["xsc", "hdi"]`, with `xsa` read as `hdi`. A payload without a valid list counts as every platform. When the TypeScript extension is missing or fails to activate, nothing is sent, and the fallback applies (§6).

### 4.5 Tests

`test/xsjs-ts-plugin.test.ts` starts the tsserver of `typescript@6.0.3` (devDependency `typescript-6`) with `--globalPlugins` / `--pluginProbeLocations`, as VS Code does. It opens `.xsjs` files without a script kind and checks each rule, with negative controls on a server started without the plugin. One test copies the plugin into a VSIX layout (`node_modules/<plugin>/` next to `resources/xsjs.d.ts`). Others close projects with `updateOpen`, with and without XSJS files.

---

## 5. Backend `ts7`: TypeScript 7 Content Mapper

> Source: <https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/> (TypeScript 7.0)
> Source: <https://github.com/microsoft/typescript-go/pull/4712> (content mappers, merged 2026-08-19)
> Source: <https://github.com/microsoft/TypeScript/issues/64356> (TypeScript 7 VS Code extension, 7.1.1 RC milestone)

### 5.1 Facts

| Fact | Consequence |
| :--- | :--- |
| TypeScript 7 ships no tsserver and loads no language service plugins. VS Code's TypeScript 7 extension (`js/ts.experimental.useTsgo`) ignores `typescriptServerPlugins` and warns once per session about each extension that contributes one. | `ts6` does nothing under TypeScript 7. Users with both may see that warning (Q5). |
| TypeScript 7.1 content mappers turn an unsupported extension into virtual JS or TS. A mapper is an external process, started from the `exec` command of the `typescript.contentMapper` field in its `package.json`, and answers a JSON-RPC `transform` request. | The mapper returns the §2 view |
| `transform` gets `fileName`, `content` and `projectHandle`, and returns `text` and `extension` (`.js` allowed; the extension decides how TypeScript parses the text). It may also return `mappings`, `diagnostics`, `diagnosticDirectives` and `supplemental`. | `extension: ".js"` gives R1 |
| Span kinds: verbatim (0), atom (1), alias (2). Text edits are written back only through verbatim spans. | One verbatim span over the whole file, thanks to §2 invariant 1 |
| A mapper cannot claim a built-in extension. | `.xsjs` / `.xsjslib` are not built in |
| Mappers run only with `--runExternalCode`. VS Code passes it only in trusted workspaces. | Untrusted workspace → `fallback` (§6) |
| An extension can register mappers through the TypeScript 7 extension API (`registerContentMappers(<extension id>, [{ extensions: [...] }])`), with an `inferredProjectContribution` for files outside a configured project | No `tsconfig.json` / `jsconfig.json` edit is needed (§5.4) |

### 5.2 Protocol (TypeScript 7.1)

> Source: `microsoft/TypeScript` @ `v7.1-beta` (`3e9236361fa9`): `tsc/internal/contentmapper/contentmapper.go`, `host.go`, `hostimpl.go`, `tsc/internal/ipc/protocol_jsonrpc.go`, `tsc/internal/jsonrpc/baseproto.go`, `tsc/internal/spanmap/spanmap.go`, `tsc/internal/testutil/contentmappertest/manifest.go`, `packages/vscode-typescript/src/extension.ts`, `packages/vscode-typescript/src/contentMapperContributions.ts`, `packages/vscode-typescript/package.json`
> Source: `typescript@7.1.0-beta` (npm): `dist/vscode/extensionApi.d.ts`, `schemas/tsconfig.schema.json` § `contentMappers`

<!-- wording: facts -->
| Item | Contract |
| :--- | :--- |
| Transport | child process stdio, JSON-RPC 2.0 with `Content-Length` headers (LSP base protocol) |
| `initialize` | params `{ locale?, positionEncodings: ["utf-8", "utf-16"] }` → `{ positionEncoding, diagnosticSource }`. The source must not be empty, `typescript`, `tsc` or a built-in extension name. The mapper must answer within 5 s. |
| `openProject` | params `{ configFileName, projectHandle, options?, compilerOptions }` → `{ configIdentity?, watchedFiles?, optionDiagnostics? }` (the first two only with `dynamicConfig`) |
| `closeProject` | params `{ projectHandle }` → `null` |
| `transform` | params `{ fileName, content, projectHandle }` → `{ text, extension, mappings?, diagnosticDirectives?, diagnostics?, supplemental? }`. `extension` is one of `.js .jsx .mjs .cjs .ts .tsx .mts .cts .json`. |
| Span map | JSON array of `[virtualStart, virtualLength, originalStart, originalLength, kind]`, an optional 6th value being the feature mask. Kind `0` verbatim, `1` atom, `2` alias. A verbatim segment must have the same text on both sides. Positions outside every segment are synthesized. |
| Manifest | `package.json` `typescript.contentMapper`: `exec` (argv), `compilerOptions` (names the mapper depends on), `dynamicConfig`, `outputExtensions`. The working directory is the package folder. |
| tsconfig | `contentMappers: [{ package, extensions, options? }]`, next to `compilerOptions`. It needs `--runExternalCode`, or TS18068. |
| VS Code | Extension `TypeScriptTeam.native-preview`. `activate()` returns the `ExtensionAPI` (`registerContentMappers`, `registerLspMiddleware`, `onLanguageServerInitialized`). Documents are routed by file extension, not by language ID. The extension activates only for JS/TS languages. |
| `registerContentMappers(contributorId, [{ extensions, inferredProjectContribution?: { options?, manifest: { name, version?, exec, cwd?, compilerOptions?, dynamicConfig?, outputExtensions? } } }])` | An extension must not end in a built-in extension. `cwd` is a `file` URI. |
| `registerLspMiddleware(method, transformer)` | Rewrites a language-feature response before VS Code converts it. Among others for `textDocument/diagnostic`, `textDocument/completion` and `textDocument/hover`. |

### 5.3 Mapper behaviour

`src/ts-plugin/mapper.ts` (pure) and `src/ts-plugin/content-mapper.ts` (process) ship in the plugin package next to the TypeScript 6 plugin. The package manifest declares `"typescript": { "contentMapper": { "exec": ["node", "./dist/ts-plugin/content-mapper.js"] } }`.

1. `initialize` → `{ positionEncoding: "utf-16", diagnosticSource: "hana-xsjs" }`. UTF-16 offsets are JavaScript string indexes.
2. `openProject` keeps the options per handle: `dialect`, `declarationFile`.
3. `transform` returns `extension: ".js"` (R1) and the text `<prefix><view><suffix>`:
   - prefix (R4): `/// <reference path="<xsjs.d.ts>" />` and a line break. TypeScript loads the referenced file once per program. The declaration file is the `declarationFile` option, or else `resources/xsjs.d.ts` found by walking up from the mapper's folder, as the plugin does (§4.3 step 3). A file in the `async-xsjs` dialect references `async-xsjs.d.ts` in the same folder instead, when that file exists (§7.2). Because the prefix is a comment, `// @ts-check` and `'use strict'` in the source still count;
   - view: `toJavaScriptView(content, dialect).text` (§2);
   - suffix (R2): a line break, `export {};` and a line break, which make the file a module, so it gets its own scope;
   - mappings: one verbatim segment per unchanged run of the source, shifted by the prefix length. A verbatim segment must equal the source, so the ranges V1 blanked stay unmapped (synthesized). A source without guards gets one segment `[prefixLength, n, 0, n, 0]`, and an empty file none.
4. **R3 is not the mapper's.** Mapper options and manifest `compilerOptions` cannot set compiler options, and an inferred project takes them from VS Code's settings, so its program keeps the DOM globals. The mapped text cannot drop them either: TypeScript 7.1 ignores `/// <reference no-default-lib="true"/>` in a mapped file, and the default lib stays loaded (measured with `tsc` 7.1.0-beta). The extension removes DOM globals from completion lists instead (§5.4 step 4). A configured project with its own `lib` gets R3 from that `lib`.

### 5.4 Extension side

`src/xsjs/ts7-mapper-host.ts`, with the pure parts in `src/xsjs/ts7-contribution.ts`. When an `xsjs` / `xsjslib` document is open, `js/ts.experimental.useTsgo` (or `typescript.experimental.useTsgo`) is `true`, and `hanasql.xsjs.languageService` is not `off`:

1. Activate `TypeScriptTeam.native-preview`. It is never activated otherwise, so its onboarding prompt cannot be triggered by us.
2. `registerContentMappers(<our extension id>, [{ extensions: [".xsjs", ".xsjslib"], inferredProjectContribution }])`. `options` is `{ dialect, declarationFile: <extension>/resources/xsjs.d.ts }`. `manifest` is `{ name: "sap-hana-xsjs-ts-plugin", version, exec, cwd: <extension>/node_modules/sap-hana-xsjs-ts-plugin, compilerOptions: [] }`. `exec` is `[<runtime>, <mapper script>]`, with the runtime from `mapperRuntime` (`src/xsjs/ts7-contribution.ts`):
   - `process.execPath` when the extension host is Node.js: VS Code Server (`process.versions.electron` unset), or an Electron host with `ELECTRON_RUN_AS_NODE` set. The TypeScript 7 extension starts its server with the extension host's environment, and the server starts the mapper without changing it, so the variable reaches the mapper.
   - `"node"` from `PATH` otherwise. That is the desktop default: the extension host is an Electron utility process, and nothing sets `ELECTRON_RUN_AS_NODE` there. The extension runs `node --version` once per session. When that fails, nothing is registered, the mode input `mapperRuntime` turns `false` (§6.1), and a warning says that our own XSJS features serve the files.
3. `registerLspMiddleware("textDocument/diagnostic", …)` drops the strict-mode-only codes of §3.1 from the report of an XSJS document when `dropsStrictModeErrors(config, text)`.
4. `registerLspMiddleware("textDocument/completion", …)` gives R3 to XSJS documents (`withoutDomGlobals`). It drops an item when its label is in `DOM_ONLY_GLOBALS` and its `sortText` is `"15"`, the sort text TypeScript gives globals and keywords. Members carry other sort texts (`"11"`), so a property named `document` stays. `DOM_ONLY_GLOBALS` (`src/xsjs/dom-globals.ts`, generated by `npm run build:dom-globals`) holds the top-level names of the files that `lib.esnext.full.d.ts` adds to the ES library (`dom`, `dom.iterable`, `dom.asynciterable`, `webworker.importscripts`, `scripthost`), minus every name an ES lib file declares, minus the globals of `xsjs.d.ts`. The source is the `typescript-7.1` devDependency. The filter is skipped when the nearest `tsconfig.json` (else `jsconfig.json`) above the file sets `compilerOptions.lib` (`projectSetsLib`, cached per folder, cleared when such a file changes and when any file or folder of the workspace is created or deleted, since VS Code may report a folder without the files in it). Its `extends` chain is not followed. Limits: hover and type checks still know `window` and the other DOM globals, since only completion is filtered.
5. A change of `hanasql.xsjs.languageService` or `useTsgo` disposes the registrations and registers again. `off` leaves them disposed, so TypeScript 7 does not serve XSJS files.

> Source: `microsoft/vscode` @ `adf84acb33e9`: `src/vs/platform/utilityProcess/electron-main/utilityProcess.ts` § `createEnv`, `src/vs/platform/extensions/electron-main/extensionHostStarter.ts`
> Source: `microsoft/TypeScript` @ `v7.1-beta`: `tsc/cmd/tsc/sys.go` § `spawnProcess`, `packages/vscode-typescript/src/client.ts` § `serverOptions`
> Source: `typescript@7.1.0-beta` (npm): `lib/lib.*.d.ts` of the platform package; completion `sortText` measured with `tsc --lsp --stdio`

### 5.5 Tests

`test/xsjs-ts7-mapper.test.ts` covers four layers: the pure handlers, framing and contribution; the mapper process over stdio; and `tsc` from `typescript@7.1.0-beta` (devDependency `typescript-7.1`) with `--runExternalCode` on a `contentMappers` project laid out like a VSIX. Those runs check that syntax and type errors come back at their `.xsjs` positions, that `$` is typed from the declarations, that the `declarationFile` option is used, and that files keep their own scope. The negative controls are TS18068 without `--runExternalCode` and TS2592 without the declarations. The same file covers `mapperRuntime` for the desktop, `ELECTRON_RUN_AS_NODE` and VS Code Server hosts. `test/xsjs-ts7-dom-globals.test.ts` checks the generated name list against the lib files, the completion filter and `projectSetsLib`. It also starts the `tsc --lsp --stdio` server of `typescript@7.1.0-beta` to confirm the sort texts the filter relies on. The editor path (`registerContentMappers` in a VS Code window) is not covered by a test. Q9 was settled from the sources of §5.4 step 2.

---

## 6. Mode Detection and Fallback

### 6.1 Resolution

Setting `hanasql.xsjs.languageService`: `"auto"` (default) | `"off"`. `resolveXsjsMode` (`src/xsjs/mode-rules.ts`, pure) decides; `src/xsjs/mode.ts` reads its inputs, tracks them and fires `onDidChangeXsjsMode`. The tracker starts before every provider in `activate`.

| Condition (first match) | Mode |
| :--- | :--- |
| setting `"off"` | `fallback` |
| TypeScript 7 extension (`TypeScriptTeam.native-preview`) installed and enabled, `js/ts.experimental.useTsgo` (or `typescript.experimental.useTsgo`) `true`, workspace trusted | `ts7`, or `fallback` when `js/ts.contentMappers.enabled` is `false` or no Node.js can run the mapper (§5.4 step 2) |
| `vscode.typescript-language-features` installed and enabled | `ts6` |
| otherwise | `fallback` |

The TypeScript 7 extension declares `untrustedWorkspaces.supported: false`, so in an untrusted workspace VS Code's built-in TypeScript serves JavaScript, and the mode is `ts6`. Inputs that change the mode: the four settings above, `extensions.onDidChange`, `workspace.onDidGrantWorkspaceTrust`, and the result of the `node` check (`setMapperRuntimeAvailable`).

> Source: `microsoft/TypeScript` @ `v7.1-beta`: `packages/vscode-typescript/package.json` (`js/ts.contentMappers.enabled`, `capabilities.untrustedWorkspaces`)

The extension sends `{ enabled, targetPlatforms, dialect }` to the plugin with `configurePlugin` when the first XSJS document opens, and again whenever a setting or the target platform set changes (§4.4). `enabled` is `hanasql.xsjs.languageService !== "off"`. With `enabled: false`, VS Code still registers the providers of §4.2, but they return empty results for XSJS files (§4.3 step 4).

### 6.2 What steps back in `ts6` / `ts7`

- **All of our XSJS completion, hover and signature help** (`src/xsjs/providers.ts`). The providers stay registered and return nothing unless the mode is `fallback`. Their knowledge reaches TypeScript through `resources/xsjs.d.ts` (`scripts/build-xsjs-dts.js`): descriptions, `@deprecated` tags (13), the `[XSA]` support line (`sql-intellisense.md` §2.5; 53 notes), and overload and inheritance texts. The `$.import` string completions step back too: TypeScript completes the package and library names of the cataloged `_import` overloads, which are string literal types (measured with the `ts6` plugin). Workspace libraries that TypeScript cannot know are covered in §8.
- **`HANA-SYN-030`..`034`**: `AnalyzerOptions.xsjsLexicalSyntax` is `false` outside `fallback`, so `analyzeXsjs` skips them. `src/analyzer/vscode-provider.ts` sets it per document and refreshes every open document when the mode changes.
- **Stay in every mode:** `HANA-SYN-035` (a dialect rule TypeScript does not know), `HANA-SEC-*`, `HANA-MIG-*`, formatting and highlighting.

The broken samples (`samples/broken/README.md`) document the `fallback` rules, and name the TypeScript codes that replace `HANA-SYN-030`..`034`. `test/xsjs-handover.test.ts` runs every XSJS sample through the `ts6` plugin. Samples outside `samples/broken/` have no TypeScript syntax error.

### 6.3 `hanasql.installXsjsTypes`

Title: **SAP HANA XSJS: Configure jsconfig.json for Project-Wide XSJS Features**. With the plugin, `.xsjs` / `.xsjslib` count for `include` (§4.3 step 2), so closed files join the project, and references, rename and go to definition reach across files. The command (`src/xsjs/jsconfig.ts` `updateJsconfigForXsjs`):

1. creates `jsconfig.json` as `{ compilerOptions: { checkJs: false }, include: ["**/*.js", "**/*.xsjs", "**/*.xsjslib"] }`, or adds the two XSJS patterns to an existing `include`. It sets no `lib` or `moduleDetection`, so the plugin's R2 and R3 apply;
2. removes `.vscode/xsjs.d.ts` from `include` (what the command added up to 0.13). The plugin adds `resources/xsjs.d.ts`, and a second copy would declare `$` twice. The copied file is not deleted;
3. leaves a `jsconfig.json` it cannot parse (for example one with comments) unchanged and says so.

It no longer copies the declaration file: no backend needs it.

---

## 7. Dialects

### 7.1 Facts

| Dialect | Platform | Shape | Source |
| :--- | :--- | :--- | :--- |
| `xsjs` | `[XSC]`, `[XSA]` `@sap/xsjs` | Scripts. Libraries via `$.import` (§8). `[XSC]` only: conditional catch (V1). | 029, 030, 076 (XS JavaScript Reference) |
| `async-xsjs` | `[XSA]` `@sap/async-xsjs` | ES modules. Calls to the asynchronous XS API are awaited. A library exports its members (`export default { … }`). `this` is `undefined` at module level. The Node.js app starts with `--experimental-vm-modules`. | SAP HANA XS JavaScript Reference, "Migrate SAP HANA XS JavaScript Applications to Asynchronous XS JavaScript" § Procedure |

`@sap/xsjs` serves files from `rootDir` (default `lib`) or from the `rootDirs` array, which wins when both are set. Source: SAP HANA XS JavaScript Reference, "The @sap/xsjs Compatibility Library for XS Advanced" § Usage.

### 7.2 Resolution

Setting `hanasql.xsjs.dialect`: `"auto"` (default) | `"xsjs"` | `"async-xsjs"`. `auto` resolves per file (`src/ts-plugin/dialect.ts` `resolveDialect`): `async-xsjs` when the nearest `package.json` above the file lists `@sap/async-xsjs` in `dependencies`, else `xsjs`. The nearest `package.json` decides even when it lists no dependency, so a nested Node.js module of another kind stops the search. A file without a path (an untitled document) is `xsjs`. Results are cached per folder; saving a `package.json` clears the cache.

Every consumer resolves the dialect per file. The server plugin and the content mapper use the setting they receive (`XsjsPluginConfig.dialect`, mapper option `dialect`). The analyzer gets `AnalyzerOptions.xsjsDialect` from `src/analyzer/vscode-provider.ts`.

| | `xsjs` | `async-xsjs` |
| :--- | :--- | :--- |
| R2 | `moduleDetection: "force"` | modules by syntax (`export` / `import`), `force` keeps scripts without them isolated |
| R3 | `lib: ["es2018"]` | `lib: ["es2023"]`. A `ts6` project gets it when any of its XSJS root files is `async-xsjs`. |
| V1 | on | off (Node.js rejects the guard) |
| `HANA-SYN-035` | top-level `import` / `export` declarations are errors | — |
| `HANA-MIG-021` | reported | — |
| `$` declarations | `resources/xsjs.d.ts` | `resources/async-xsjs.d.ts` (§7.2.1) |

#### 7.2.1 Asynchronous Results

> Source: `@sap/async-xsjs@3.0.8` (npm): `docs/*.html`
> Source: SAP HANA XS JavaScript Reference, "Migrate SAP HANA XS JavaScript Applications to Asynchronous XS JavaScript" § Procedure

The migration topic says to await every asynchronous call, but names none. The JSDoc pages shipped in the package mark each asynchronous method or property with `async`. Those marks are copied into `xsjs-api.json` (field `async` on a method or member, source key `asyncSource`):

| `async` | Meaning | Declared type in `async-xsjs.d.ts` |
| :--- | :--- | :--- |
| `"promise"` | the call (or the property's value) is a Promise of the documented type | `Promise<T>` |
| `"async-function"` | the call is a Promise of a function whose calls are Promises (`$.hdb.Connection.loadProcedure`) | `Promise<((…) => Promise<R>)>` |

51 members are marked, among them `$.db.getConnection`, `$.hdb.getConnection`, `$.import`, `executeQuery`, `executeUpdate`, `commit`, `rollback`, `close` of `$.db` / `$.hdb` connections and statements, `$.net.http.Client.getResponse`, the `$.security.Store` methods, `$.jobs` and `$.text.mining`. Everything else keeps its synchronous type.

**Declarations.** `npm run build:xsjs-dts` writes both files from the catalog. The only difference is the `Promise` wrapping of the marked members. Exception: an override without a mark takes the mark of the method it overrides. The package documents `$.web.WebRequest.setBody` as synchronous while its base `$.web.WebEntityRequest.setBody` is async, and TypeScript rejects a `void` override of a `Promise<void>` method (TS2416). Both results are `void`, so awaiting the call or not is valid either way.

**Choice per backend.** The two files declare the same names, so a program must load only one:

- `ts6`: one file per project. `async-xsjs.d.ts` when any XSJS root file is in the `async-xsjs` dialect, as for the R3 `lib` (§4.3 step 1).
- `ts7`: per file, through the reference prefix (§5.3 step 3).
- **Limit.** An inferred `ts7` project that holds files of both dialects (two apps of a workspace open together) loads both files. Their interfaces merge, so a method then has both results as overloads, and the `xsjs` files see the Promise ones too. Open each app with its own `jsconfig.json` to keep them apart.

**Effect.** With `// @ts-check` or `checkJs`, a missing `await` becomes a type error at the first use of the result (`conn.executeQuery` on `Promise<Connection>` is TS2339). Hover shows `Promise<$.hdb.Connection>`. The `xsjs` dialect is unchanged. Awaiting a plain value is valid JavaScript, so `xsjs` code that already awaits gets no errors.

### 7.3 Rules

Defined in `migration-xsc-to-hdi.md` (`HANA-MIG-021`, `HANA-MIG-022`) and `syntax-rules.md` (`HANA-SYN-035`). They run in every mode of §6.

| ID | Severity | Trigger | Platforms |
| :--- | :--- | :--- | :--- |
| `HANA-SYN-035` | error | top-level `import` / `export` declaration in the `xsjs` dialect (`findModuleSyntax`; `import(…)` and `import.meta` are not declarations) | `[XSC]` `[XSA]` `@sap/xsjs` |
| `HANA-MIG-021` | warning | guarded catch clause (V1 input) in the `xsjs` dialect, target not `xsc` | `[XSC]` → `[XSA]` |
| `HANA-MIG-022` | information | `<operand> instanceof Array` / `String` / `RegExp` / `Number`, target not `xsc`. Built-in types differ between the isolated contexts of `@sap/xsjs` (XS JavaScript Reference, _Differences between XS JavaScript on Node.js and on SAP HANA XS Classic_ § JavaScript VM). | `[XSC]` → `[XSA]` |

---

## 8. `$.import` Resolution

### 8.1 Facts

> Source: SAP HANA XS JavaScript Reference, "Using Server-Side JavaScript Libraries", "Import Server-Side JavaScript Libraries" § Procedure, "Using the Server-Side JavaScript APIs"

- `$.import(<package>, <library>)`: `<package>` is the full package name (`a.b.c`), `<library>` the `.xsjslib` file name without its suffix.
- The call returns the library object and also attaches it as `$.<package>.<library>`. A package segment that is not a JavaScript identifier is reached with bracket access (`$.a["x-y"].lib`).
- The library object's properties are the library's top-level variables and functions.
- An import fails when it would overwrite a predefined runtime object.

### 8.2 Rules

`src/xsjs/imports.ts` (pure), `src/xsjs/import-index.ts` (workspace lookup), `src/xsjs/import-providers.ts` (providers). They work in every mode of §6: TypeScript types an uncataloged `$.import` as `any`, so nothing is shown twice.

1. **Calls:** `findXsjsImports` finds `$.import(<string>, <string>)` (both arguments string literals; not after `.`). `X` of `var X = $.import(…)`, `X = $.import(…)` or `X = await $.import(…)` (`async-xsjs`) is the call's binding. Bindings are file-wide, like the local bindings of `sql-intellisense.md` §2.7.
2. **Package to file:** `<package>` with `.` replaced by `/`, then `/<library>.xsjslib` (`libraryPath`). `vscode.workspace.findFiles("**/<path>", "**/node_modules/**")` searches every workspace folder and sub-folder, since any folder may be the repository root. That includes the `rootDir` / `rootDirs` of an `@sap/xsjs` app (§7.1). Several matches: the one with the most leading folders in common with the importing file wins, then the shorter path (`pickNearest`). Results are cached per path. A created or deleted `.xsjslib`, or a change of workspace folders, clears the cache. The files found are kept until a library file is created or deleted, a folder is created, or a folder with one of them is deleted, moved or renamed: VS Code may report a folder without the files in it (`workspace-index.md` §4.2). The created paths of 300 ms are looked up together, and other new files start no search.
3. **Cataloged libraries** (`XSJS_IMPORT_MODULES`: `sap.hana.xs.libs.dbutils`, `sap.hana.testtools.*`) keep their types from `resources/xsjs.d.ts` and the catalog providers, and are never looked up on disk.
4. **Members** (`listLibraryMembers`): the top-level function declarations, and every declarator of a top-level `var` / `let` / `const` statement (`var a = 1, b = 2` gives two), in text order. A variable whose value starts with `function` is listed as a function with that parameter list. A `/** … */` comment right before the declaration is its documentation. `var` is scoped to the whole file, so every `var` declarator inside top-level statement blocks is listed too: `if` / `else`, `try` / `catch` / `finally`, `for` / `while` / `do`, `switch` cases, bare `{ … }`, and a `for (var …)` head. A `{` counts as a statement block after `;`, `}`, `{`, `:`, the start of the file, `else` / `try` / `finally` / `do`, or the `)` of an `if` / `for` / `while` / `with` / `catch` / `switch` head. After any other `)` or `=>` it is a function body. Not listed: anything inside a function body, an object literal or a class, and block-level `let`, `const` and function declarations, which are scoped to their block (strict mode, §3.1).
5. **Features:**
   - completion after `X.` or `$.<package>.<library>.` lists the members, with signature, documentation and the library's path (with `hanasql.xsjs.enableIntelliSense`). The documentation is shown as Markdown. Text in angle brackets that is no HTML tag, such as the type in `{Array<string>}`, is escaped (`docMarkdown`), because VS Code drops unknown tags;
   - hover on a member shows the same. Hover on a `$.import` string argument shows the resolved file, or that the workspace has none;
   - go to definition on a member opens its declaration. On a string argument, or on `$.<package>.<library>`, it opens the library file.
6. **`const` in `[XSA]`:** a top-level `const` of a library is not visible outside it in `@sap/xsjs`. Its hover and completion documentation say so unless the target platform is `xsc`. Source: SAP HANA XS JavaScript Reference, "Differences between XS JavaScript on Node.js and on SAP HANA XS Classic" § Other.
7. **Types in `ts6` / `ts7`** (Q6, decided): not generated. The `ts6` view must keep the source's length (§2 invariant 1), so it cannot add the `export` list that `typeof import("…")` would need. Under R2 the library's top-level names are module-local. A generated declaration per library would also need the checker to infer the members' types from another file. The `ts7` mapper could append a synthesized `export { … }` to each `.xsjslib` and give the importing file a typed `_import` overload, but only one of the two backends would have it. Our providers cover completion, hover and definition in every mode instead.

### 8.3 `HANA-LINT-010` — `$.import` Library Not in the Workspace

- **Severity:** `Information`. A library may be deployed from another project, so this is no error.
- **Platform Scope:** `[XSC]` `[XSA]`
- **Target Extensions:** `.xsjs`, `.xsjslib`
- **Trigger:** a `$.import` call (rule 1) whose library is not cataloged (rule 3), whose package is not SAP-delivered (`sap` or `sap.*`, which lives in the SAP HANA repository), and for which rule 2 finds no file.
- **Diagnostic Span & Message:** the library string's contents. `No library '<path>' in the workspace. It may be deployed from another project.`
- **QuickFix:** none.
- **Switch:** `hanasql.analyze.enable`. The check runs asynchronously in its own diagnostic collection (`hanasql-xsjs-imports`), refreshed 400 ms after a change, whenever a library file is created, deleted or changed, and when the files of §8.2 rule 2 are looked up again.

`test/host/xsjs-folders.test.ts`, in a VS Code extension host: the folders of a library and of a `jsconfig.json` (§5.4 step 4) are created in one go, moved out and back, and deleted on disk and in VS Code; the finding, Go to Definition and the cached answer follow.

---

## 9. Database Objects in XSDS and SQL Strings `[XSC]` `[XSA]`

### 9.1 Facts

> Source: SAP HANA XS DB Utilities JavaScript API Reference, "Namespace: xsds" § $importEntity (Field Mapping, Associations), § $defineEntity, § $getEntity; "Class: Entity" § new Entity, § $build, § $delete, § $find, § $findAll, § $get, § $select, § $upsert; "Class: Query" § $project, § $matching, § $aggregate, § $addFields, § $order
> Source: SAP HANA XS JavaScript Reference, "Tutorial: Query a CDS Entity using XS Data Services" § Procedure, "Tutorial: Update a CDS Entity Using XS Data Services" § Procedure
> Source: SAP HANA Developer Guide for SAP HANA XS Advanced Model (SAP Web IDE), "Node.js Data Services in XSJS Compatibility Mode"

| Call | Object |
| :--- | :--- |
| `$importEntity(<cdsNamespace>, <cdsName>[, <fields>[, <options>]])` | the CDS entity `<cdsNamespace>::<cdsName>`. `<cdsName>` is the path through the contexts (`Sales.Order`). |
| `$defineEntity(<entityName>, <tableName>[, <fields>[, <options>]])` | the catalog table `<tableName>`, a SQL name with its schema (`"SHOP"."acme.shop::Sales.Order"`). `<entityName>` is a free name. |
| `$getEntity(<name>)` | the entity imported or defined before under the entity name `<name>`. An `$importEntity` names its entity `<cdsNamespace>::<cdsName>`, or the `$entityName` of its options; a `$defineEntity` names it `<entityName>`. `$getEntity` reaches an entity that another file imports. |

- `[XSC]` calls them on `$.import("sap.hana.xs.libs.dbutils", "xsds")`, `[XSA]` on `$.require("@sap/cds").xsjs(<connection>)`.
- All three return the entity constructor. A field or an association of the entity is a property of the constructor (a reference for a query: `Order.NET`) and of an instance (its value: `order.NET`).
- `new <Entity>(…)`, `$get`, `$find` and `$build` give an instance, `$findAll` an array of instances, and `$clone` of an instance a plain copy with the same fields.
- A structured element is a nested object (`order.HISTORY.CHANGEDAT`). An association holds the instance of the target entity, or an array of them when its cardinality allows several. On the constructor it leads to the fields of the target without an index (`Order.items.NET`).
- `<options>` may rename the fields (`$renameFields`, `$renameColumns`) or leave some out (`$ignoreFields`, `$ignoreColumns`).
- **`<fields>`** is an object keyed by field name. A key whose object holds `$association` adds an association, or replaces the field of that name. `$entity` in the `$association` object is the target: an entity constructor, or the name of an entity. Without another key the association is one-to-one, by the foreign key that the other keys of the field give. `$viaBacklink` (one-to-many, by a field of the target), `$viaEntity` (many-to-many, through a linking entity, a constructor or a name), `$viaTable` (many-to-many through a table, in `$defineEntity`) and `$on` (unmanaged, a join condition) give an array-like object of instances.
- **Object arguments** keyed by the fields of the entity:

| Method | Argument | Values |
| :--- | :--- | :--- |
| `new <Entity>(…)`, `$build` | 1st | the values of a new instance |
| `$upsert` | 1st | the values written to the table |
| `$get` | 1st | the key of the instance |
| `$find`, `$findAll`, `$select`, `$delete` | 1st | a condition: a value, or an object of operators (`$eq`, `$gt`, `$like`, `$null`, `$empty`, …) per field |
| `$matching` of a query | 1st | a condition, as for `$find` |
| `$project`, `$aggregate` of a query | 1st | the paths of the result: `true`, `false` or an alias per field |

- In each of them a structure or an association holds a nested object, keyed by the fields of the structure or of the target (`{ HISTORY: { CREATEDAT: … } }`, `{ items: { NETAMOUNT: true } }`). The keys of `$addFields` are new names, and `$order` takes `$by` objects.
- `$query()` of the constructor returns a query. `$limit`, `$project`, `$matching`, `$aggregate`, `$addFields`, `$defaultProject`, `$order`, `$where` and `$distinct` of a query return a new query of the same entity.

> Source: SAP HANA XS Classic JavaScript API Reference, "Class: Connection" ($.db) § prepareCall, § prepareStatement; "Class: Connection" ($.hdb) § executeQuery, § executeUpdate
> Source: SAP HANA Test Tools API Reference, "Class: SqlExecutor" § callProcedure, § execQuery, § execSingle, § execSingleIgnoreFailing

| Method | First argument |
| :--- | :--- |
| `prepareStatement`, `prepareCall` of a `$.db` connection | the SQL statement that is prepared |
| `executeQuery`, `executeUpdate` of a `$.hdb` connection | the SQL statement that runs; the values of its `?` follow |
| `callProcedure`, `execQuery`, `execSingle`, `execSingleIgnoreFailing` of the XSUnit `SqlExecutor` | the SQL statement that runs |

### 9.2 Entity calls

`src/xsjs/entities.ts` (pure, without the index) reads the calls from the tokens of §2; `src/xsjs/entity-intellisense.ts` (pure) looks them up in the workspace schema index (`workspace-index.md`); `src/xsjs/entity-providers.ts` holds the providers. They work in every mode of §6.

1. **Calls:** `$importEntity(` or `$defineEntity(`, after any receiver, whose first two arguments are strings, and `$getEntity(` with one string argument. The names exist in no other API, so the receiver is not checked. The call with one object argument of the asynchronous Node.js API (`cds.$importEntity({ $entity: … }, …)`) is not one.
2. **Strings:** a `'…'` or `"…"` literal, or several joined with `+`. JavaScript escapes are resolved, so `"\"SHOP\".\"T\""` is `"SHOP"."T"`. A template literal, or an argument with any other operand, is not read.
3. **Object of `$importEntity`:** the CDS entities and views named `<cdsNamespace>::<cdsName>` exactly (`workspace-index.md` §3.2, files of `.hdbcds` and `.hdbdd` only). An empty namespace has none.
4. **Object of `$defineEntity`:** the reference `[<schema>.]<name>`, normalized and looked up as in SQL (`workspace-index.md` §3), through synonyms. More than two parts have none.
5. **Entity names:** the string of `$getEntity`, and the string value of a `$entity` or `$viaEntity` key in any object literal (a key in quotes too). The name of a call of the file comes first (§9.1: `<cdsNamespace>::<cdsName>`, the `$entityName` string of an options object literal, or `<entityName>`); several such calls: the first one. Otherwise a name with `::` is the CDS entity or view of that full name (rule 3), and a name with a `"` a table as in rule 4: the `$defineEntity` of the API reference names its target so. Any other name has none.
6. **Tables:** the string value of a `$viaTable` key is read as the 2nd argument of `$defineEntity` (rule 4).

### 9.3 Strings

| Position | Completion | Hover, Go to Definition |
| :--- | :--- | :--- |
| 1st argument of `$importEntity` | the namespaces of the CDS entities of the index | the entity that the two arguments name |
| 2nd argument of `$importEntity` | the contexts and entities of the namespace of the 1st argument. A context inserts its path and a `.`, and asks for suggestions again; one that is typed with its `.` is not offered. | the same |
| 1st argument of `$defineEntity` | — | — |
| 2nd argument of `$defineEntity`, value of `$viaTable` | the tables and views of the index: `"<schema>"."<name>"`, or `"<name>"` when the files do not say the schema (`[HDI]`) | the object |
| argument of `$getEntity`, value of `$entity` and `$viaEntity` | the CDS entities of the index: `<namespace>::<path>` | the object of §9.2 rule 5; for a call of the file, the object of that call |

- **Completion** also works while the call is not closed and before the string has its end quote. It is a candidate when the typed text starts its name, or the part of the name after a `.`, `:` or `/`, ignoring case and the `"` of SQL names. After `"…" +`, only the candidates that start with the strings before count, and only the rest is inserted.
- **Inserted text:** the quote character of the literal and `\` are escaped (`"\"SHOP\".\"T\""`, `'"SHOP"."T"'`). Accepting an item replaces the text before the cursor, or the whole string in replace mode.
- **Hover** shows the card of `workspace-index.md` §6.4. **Definition** goes to every object that matches, and to the target of a synonym.

### 9.4 Fields

Completion, hover and definition after `<receiver>.`, from the columns of the entity:

1. **Entities:** `X` of `X = <call>`, also with `var` / `let` / `const` and `await`. The call is one of §9.2 rule 1; the entity of `$getEntity` is the one its name gives (§9.2 rule 5).
2. **Instances:** `new X(…)`, `X.$get(…)`, `X.$find(…)`, `X.$build(…)`, an element `X.$findAll(…)[<i>]`, `$clone()` of an instance, and a variable with one of these as its value.
3. **Variables** are file-wide, as in §8.2 rule 1. The last assignment before the position counts, or the first one after it when there is none (a function above the import). A value that is an operand of a longer expression does not count, except before `||`.
4. **Names** of an `$importEntity`: the first step of each column name that the path so far leads to, and the associations, those of the CDS entity and those that `<fields>` adds (§9.4.1). `order.` offers `HISTORY` and `customer`, `order.HISTORY.` the elements of the structure, `order.customer.` the fields of the target when the index has it. On an instance, an association with a maximum above 1 needs an index (`order.items[0].`).
5. **Names** of a `$defineEntity`: the columns of the table, and the associations that `<fields>` adds. No source says how a column name with a `.` is mapped, so none is offered.
6. **No fields** when `<options>` is not an object literal, or holds one of the four keys of §9.1 that change the names.
7. A name that is no JavaScript identifier is not offered.
8. **Cards:** a column has the card of `workspace-index.md` §6.4, a structure its columns, an association the card of its target. Definition goes to the column, the first column of a structure, or the association.

#### 9.4.1 Associations added in `<fields>`

1. **Added:** a key of the `<fields>` object literal (3rd argument of `$importEntity` or `$defineEntity`) whose value is an object literal with an `$association` key whose value is an object literal. The key is the name of the field; it replaces a column or association of that name.
2. **Target**, from the value of `$entity`: a value of rule 1 of §9.4 that is an entity (a variable, or the call itself), or an entity name (§9.2 rule 5). The target of a call of the file is that call's entity, with its own added associations and options. Any other value has no target: the field is offered, without fields after it.
3. **Cardinality:** `$viaBacklink`, `$viaEntity`, `$viaTable` or `$on` in the `$association` object: several instances, so an instance needs an index (`order.items[0].`), as in rule 4 of §9.4. Without any of them, one.
4. **Card:** `Association added in <fields> of <object>`, then the card of the target. Definition goes to the key in `<fields>`.

#### 9.4.2 Keys of object literals

Completion, hover and definition on a key of the object arguments of §9.1, from the fields of the entity:

1. **Objects:** an object literal that is the 1st argument of `new X(…)`, or of `$get`, `$find`, `$findAll`, `$build`, `$select`, `$delete` or `$upsert` of an entity (§9.4 rule 1), or of `$project`, `$matching` or `$aggregate` of a query. A query is `$query()` of an entity, a method of §9.1 of a query, or a variable with one of these as its value (§9.4 rule 3). The receiver must be the entity itself, without fields after it.
2. **Nested objects:** the object value of a key leads to the fields that the key leads to, as a `.` does on the constructor (§9.4 rule 4): a structure to its elements, an association to the fields of its target, without an index. An object inside an array literal value is an element: it leads on only from an association with several instances (`items: [{ … }]`). Any other value leads nowhere; the operators of a condition (`{ net: { $gt: 1 } }`) are therefore not fields.
3. **Key positions:** right after the `{` or a `,` of the object, or on a name there. A name is a key when a `:`, `,` or `}` follows it, or nothing yet while it is typed. A key in quotes has hover and definition; completion offers names without quotes (§9.4 rule 7).
4. **Completion** offers the fields that the object leads to, without the keys that the object has already, and inserts the name.
5. **Cards and definition** as in §9.4 rule 8 and §9.4.1 rule 4.

**Types in `ts6` / `ts7`** (decided, as for libraries in §8.2 rule 7): not generated. `resources/xsjs.d.ts` declares one class `Entity` with an index signature, `[field: string]: any`, for every entity. Two entities of one file need two types, and the `ts6` view cannot add them, since it keeps the length of the source (§2 invariant 1). TypeScript therefore offers the `$` methods, and our providers the fields. The object arguments of §9.4.2 are typed `Record<string, any>`, so TypeScript offers no keys there either.

### 9.5 SQL Strings

`src/xsjs/sql-strings.ts` (pure) reads them from the tokens of §2.

1. **Strings:** a string or template literal, and the operands that `+` joins to it after it: more literals, and names, member chains, calls and expressions in parentheses. JavaScript escapes are resolved. Each other operand and each `${…}` of a template literal reads as `?`, a value that names no object: `'SELECT * FROM ' + table` names none. Any other operator ends the string. A literal without its end quote is none, and neither are the strings of §9.2.
2. **SQL:** a string is read by the rule for the strings of a SQL file (`sql-intellisense.md` §8.10): when it reads as SQL by itself, with a name in an object position (after `FROM`, `JOIN`, `INTO`, `UPDATE`, `CALL` and the like), or when it is part of a concatenation: joined to another operand with `+`, or added with `+=`. Such a part is read as a fragment, so a name after `FROM`, `JOIN`, `INTO`, `UPDATE`, `UPSERT` or `CALL` counts too, and a name with `::` anywhere. The first argument of a SQL method of §9.1 (`prepareStatement`, `executeQuery`, …) is always read; the receiver is not checked, as in §9.2. Each string is read alone: `sql += ' FROM "acme.shop::ORDERS"'` names `ORDERS`, and `'No order ' + id + ' in the cart'` names nothing.
3. **Hover and Go to Definition** on a name in a SQL string: the object or the column of `workspace-index.md` §6.4 and §6.6, as in a SQL file. Not on the `?` of an operand.

| Point | Decision |
| :--- | :--- |
| Which strings are SQL | Every string that reads as SQL, and the arguments of the SQL methods of §9.1 in any case. XSJS code builds most statements in a variable before it passes them on (`var sql = 'SELECT …'; conn.prepareStatement(sql)`), so the arguments alone would miss most of them. A rename asks to confirm every name of a string (§9.6), so a string that only looks like SQL changes nothing without the user. |

### 9.6 References and Rename

Find All References and Rename of `sql-intellisense.md` §8.10 read the `.xsjs` and `.xsjslib` files of the workspace, and start on these names too:

| Place | Name | Match (§8.10) |
| :--- | :--- | :--- |
| a SQL string (§9.5) | the names of a SQL string literal (§8.10, language table), and the columns that it reads through the tables it names (§8.10 columns, strings) | needs confirmation: `Dynamic SQL string` |
| the 2nd argument of `$importEntity` | the CDS entity or view `<namespace>::<path>` (§9.2 rule 3); a rename changes the last step of the path | as in a CDS file |
| the 2nd argument of `$defineEntity`, the value of `$viaTable` | the table or view, read as a SQL name (§9.2 rule 4); a rename changes the name, not the schema | as in a SQL file |
| the argument of `$getEntity`, the value of `$entity` and `$viaEntity` (§9.2 rule 5) | a name with `::`: the CDS entity or view of that full name, as the 2nd argument of `$importEntity`; a name with a `"`: as the 2nd argument of `$defineEntity`. A free entity name is no place. | as in a CDS file, or in a SQL file |

- **Edits** keep the form of their literal: its quote character and `\` are escaped, and in a template literal `` ` `` and `${` too. A name in double quotes in SQL gets `""` for a `"` first, then the JavaScript escape: `"SELECT * FROM \"acme.shop::ORDERS\""`. An undelimited name follows §8.4 of `sql-intellisense.md`: `orders` becomes `ORDER_HEAD`.
- **Switches:** a feature that starts in an XSJS file needs `hanasql.xsjs.enableIntelliSense` and `hanasql.sql.workspaceIndex` (§9.7). A rename that starts in another file reads the XSJS files whatever `hanasql.xsjs.enableIntelliSense` says, so that it leaves no old name behind.
- **Two providers.** VS Code's TypeScript service answers Rename and Find All References in these files too (§1). VS Code asks the rename providers of a file in turn and keeps the first that gives a range; a provider that gives none, or refuses, lets the next one answer. TypeScript renames a string only when its type is a string literal type, and the strings of §9.1 and §9.2 are typed `string`, so it refuses there. Ours gives no range outside the names of the table above. A JavaScript variable therefore stays with TypeScript, and a name in a string reaches ours, whichever provider VS Code asks first. In `fallback` no TypeScript provider exists: ours refuses with `This element can't be renamed.` instead, since VS Code would otherwise offer the word at the cursor and then find nothing to rename. Find All References shows the results of every provider; ours has none on a variable.
- **Refusals** of §8.10 (`prepareRename`) apply to the names of the table: a name that no object has, or that several objects have, and a calculation view.
- **Call Hierarchy** does not read XSJS files (`sql-intellisense.md` §14.5). VS Code shows the hierarchy of the first provider of a file only, and TypeScript's serves JavaScript.

> Source: <https://github.com/microsoft/vscode/blob/b282b1ac7d9a/src/vs/editor/contrib/rename/browser/rename.ts> § RenameSkeleton (`b282b1ac7d9a`)
> Source: <https://github.com/microsoft/vscode/blob/b282b1ac7d9a/extensions/typescript-language-features/src/languageFeatures/rename.ts> § prepareRename (`b282b1ac7d9a`)
> Source: `microsoft/TypeScript` @ `v6.0.3`: `src/services/rename.ts` § `getRenameInfoForNode`

### 9.7 Switches

`hanasql.xsjs.enableIntelliSense` turns the features off; so does `hanasql.sql.workspaceIndex`, because they read nothing but the index. §9.6 says which files a rename reads.

### 9.8 Limits

- `$getEntity` with a free entity name that another file defines (`$defineEntity("my.Log", …)`); a name of the CDS form is looked up in the index.
- Entities of `$deriveEntity`, fields that `<fields>` adds without `$association`, and the keys of `<fields>` itself: their values are mappings (`$key`, `$column`, `$source`, `$target`), not fields.
- The operators of a condition (`$gt`, `$like`, …), the names of `$addFields`, and the field name strings of `$field`.
- Entities that another library imports (`$.import("acme.shop", "model").Order`), parameters of functions, and elements in a callback (`orders.forEach(…)`).
- Fields when the options rename or ignore some (§9.4 rule 6).
- No diagnostic for an entity that the workspace does not have.
- SQL strings: a statement that a variable holds is read where its literals are, without what is added to it elsewhere; a `+` before the first literal (`prefix + ' FROM t'`) is not followed back. The schema and procedure strings of `loadProcedure` of a `$.hdb` connection are not read.

### 9.9 Tests

`test/xsjs-entities.test.ts`, without VS Code and with every object in another file: the calls and the arguments that are none, escapes and joined strings; the completion of each string, with an open string and in replace mode; the cards and definitions of both calls, also through a synonym; the fields of each value of §9.4, structures, associations, the options that turn them off, and the values that have none; the strings of §9.2 rules 5 and 6, each form of entity name and the names that have none; the associations of §9.4.1 with each target and cardinality; the keys of each object of §9.4.2, nested, in arrays, in quotes, with the keys already there left out, and the object literals and keys that have none (other methods and arguments, conditions, `$addFields`, operators). `test/host/xsjs-entities.test.ts` runs the providers in VS Code next to its TypeScript service, with both settings of §9.7.

`test/xsjs-sql-strings.test.ts`: the strings of §9.5 with both quote characters, escapes, joined strings with and without other operands, template literals with and without `${…}`, the arguments of §9.1, prose that mentions a name, and the strings that are none; hover and definition. `test/object-references.test.ts`: references and renames from and into XSJS files: SQL strings with confirmation, the XSDS strings as definite places, the escapes of each edit, the refusals. `test/host/xsjs-references.test.ts` runs the rename in VS Code next to TypeScript: a name in a string from the XSJS file and from a SQL file, a column in a string from the XSJS file and from its table, and a JavaScript variable that still renames through TypeScript.

---

## 10. Open Questions

| ID | Question | Owner |
| :--- | :--- | :--- |
| Q1 | ~~Packaging the plugin under `node_modules` in the VSIX~~ Resolved: `file:` dependency plus a copy step. `vsce` follows the link (§4.1). | — |
| Q2 | ~~R2 / R3 in a project that also holds `.js` files~~ Resolved: the rules apply to every project with an XSJS root file and never override an option the project sets. A project without XSJS files is not touched (§4.3). | — |
| Q3 | ~~Loading `resources/xsjs.d.ts` in a `ts7` project~~ Resolved: a `/// <reference path>` line before the mapped text (§5.3 step 3). | — |
| Q4 | ~~Whether a `configNamespace` gives a provider that can be switched off~~ Resolved: no namespace. `"off"` makes the plugin return empty results (§4.3 step 4), and users can turn TypeScript's diagnostics off per language with `js/ts.validate.enabled` (§4.2). | — |
| Q5 | The TypeScript 7 warning about our `typescriptServerPlugins` entry (microsoft/TypeScript#64356). It still shows once per session when `useTsgo` is set at user level. It goes away once the issue's proposal ships: extensions that register content mappers are skipped. Until then, the README says that the warning is harmless. | upstream |
| Q6 | ~~Types for imported libraries~~ Decided: not generated; our providers cover completion, hover and definition in every mode (§8.2 rule 7). | — |
| Q7 | SpiderMonkey version and accepted syntax of `[XSC]` per SAP HANA release (§3.2 negative result). Needed only for a rule that reports newer syntax. | reopen when a source appears |
| Q8 | ~~Dropping strict-mode-only errors in `ts7`~~ Resolved: `registerLspMiddleware("textDocument/diagnostic")` (§5.4 step 3). | — |
| Q9 | ~~Mapper process in a VS Code window~~ Resolved from the sources: the TypeScript 7 server does pass the extension host's environment on to the mapper. But the desktop extension host has no `ELECTRON_RUN_AS_NODE`, so `process.execPath` is used only when the host really is Node.js. Otherwise the mapper needs `node` on `PATH`, and without one the mode is `fallback` (§5.4 step 2, §6.1). A run in a VS Code window with the TypeScript 7 extension is still worth doing before a release. | — |
| Q10 | ~~R3 for inferred projects under `ts7`~~ Resolved: a mapper cannot set `lib`, and `no-default-lib` is ignored (§5.3 step 4). A `textDocument/completion` middleware drops DOM-only globals (§5.4 step 4). Hover and type checks still know them. | — |
