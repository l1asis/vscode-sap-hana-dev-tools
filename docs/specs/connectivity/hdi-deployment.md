# Deployment to an HDI Container (`hdi-deployment.md`)

**Status:** Active
**Target Platforms:** `[XSA]`, `[HDI]`, `[CLOUD]`
**Implementation:** `src/connectivity/hdi-container.ts` (API), `src/connectivity/hdi-deployment.ts` (operations), `src/connectivity/hdi-findings.ts` (messages), `src/connectivity/hdi-module.ts` (files of a module), `src/connectivity/finding-position.ts` (positions), `src/connectivity/vscode-hdi.ts` (commands), `src/connectivity/vscode-hdi-files.ts` (workspace), `src/connectivity/vscode-hdi-deployer.ts` (task)
**Tests:** `test/hdi-deployment.test.ts`, `test/host/hdi-deployment.test.ts`, `test/live/live.test.ts` (`live-access.md` §6)

The commands write files of the workspace into an HDI container and make them there. The connection says which container it is, and with which user (`connections.md` §1.3, `service-bindings.md` §3). The calls and return codes that all procedures share are in `live-access.md` §4.

---

## 1. Procedures and views

> Source: SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "WRITE", "DELETE", "STATUS", "MAKE", "MAKE ASYNC", "LIST_DEPLOYED", "READ_DEPLOYED", "GET_DEPENDENCIES", "M_JOBS", "M_MESSAGES", "M_OBJECTS", "SAP HDI Parameters"
> Source: SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "Cancel a Running Make Operation in an SAP HDI Container"
> Source: SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "MAKE"

**Platforms:** `[XSA]` `[HDI]` `[CLOUD]`

All of them are in the schema `"<container>#DI"`. Every procedure ends with `RETURN_CODE`, `REQUEST_ID` and `MESSAGES`, and some with a `RESULT`.

| Procedure | `IN` parameters | `RESULT` |
| :--- | :--- | :--- |
| `WRITE` | `TT_FILESFOLDERS_CONTENT`, `TT_PARAMETERS` | |
| `DELETE` | `TT_FILESFOLDERS`, `TT_PARAMETERS` | |
| `STATUS` | `TT_FILESFOLDERS`, `TT_PARAMETERS` | `PATH`, `STATUS`, `SHA256`, `SHA256_DEPLOYED` |
| `MAKE_ASYNC` | deploy: `TT_FILESFOLDERS`; undeploy: `TT_FILESFOLDERS`; `TT_FILESFOLDERS_PARAMETERS`; `TT_PARAMETERS` | |
| `LIST_DEPLOYED` | `TT_FILESFOLDERS`, `TT_PARAMETERS` | `PATH`, `SHA256` and others |
| `READ_DEPLOYED` | `TT_FILESFOLDERS`, `TT_PARAMETERS` | `PATH`, `CONTENT` and others |
| `GET_DEPENDENCIES` | `TT_OBJECTS`, `TT_PARAMETERS` | `OBJECT_NAME`, `DEPENDENCY_NAME` and others |
| `CANCEL` | the request ID, `TT_PARAMETERS` | |

| Table type in `_SYS_DI` | Columns |
| :--- | :--- |
| `TT_FILESFOLDERS` | `PATH NVARCHAR(511)` |
| `TT_FILESFOLDERS_CONTENT` | `PATH`, `CONTENT BLOB` |
| `TT_OBJECTS` | `DOMAIN NVARCHAR(256)`, `URI NVARCHAR(510)` |
| `TT_PARAMETERS` | `KEY NVARCHAR(256)`, `VALUE NVARCHAR(256)` |

A table parameter is the name of a table. The empty ones are `_SYS_DI.T_NO_FILESFOLDERS`, `T_NO_FILESFOLDERS_PARAMETERS` and `T_NO_PARAMETERS`. The others are local temporary tables of the session:

```sql
CREATE LOCAL TEMPORARY COLUMN TABLE #HDI_1 LIKE _SYS_DI.TT_FILESFOLDERS;
INSERT INTO #HDI_1 (PATH) VALUES (?);
CALL "<container>#DI"."STATUS"(#HDI_1, _SYS_DI.T_NO_PARAMETERS, ?, ?, ?, ?);
DROP TABLE #HDI_1;
```

All rows of a table go to the server in one request. One request per row takes many seconds for a few hundred files.

| Parameter | Procedures | Value that is used |
| :--- | :--- | :--- |
| `recursive` | `LIST_DEPLOYED`, `DELETE` | `true` |
| `ignore_folders` | `LIST_DEPLOYED` | `true` |
| `ignore_non_existing_paths` | `DELETE` | `true` |
| `simulate_make` | `MAKE_ASYNC` | `true` for a check of changed files (`git-changes.md` §5.1), else not set |
| `variant` | `GET_DEPENDENCIES` | `impacted`: the files that directly depend on the given ones |

| View | Columns read |
| :--- | :--- |
| `M_JOBS` | `REQUEST_ID`, `USER_NAME`, `STATUS`, `CURRENT_JOB`, `NUM_JOBS`, `IS_INTERNAL_CONNECTION_ACTIVE` |
| `M_MESSAGES` | `REQUEST_ID`, `ROW_ID`, `LEVEL`, `TYPE`, `PATH`, `SEVERITY`, `MESSAGE_CODE`, `MESSAGE`, `LOCATION` |
| `M_OBJECTS` | `OBJECT_NAME`, `OBJECT_TYPE`, `PATH` |

**Platforms:** the procedures, table types and views are the same in the guides for SAP HANA Platform and SAP HANA Cloud. Only SAP HANA 2.0 SPS 08 was tried. In the `.hdiconfig` of SAP HANA Cloud, `plugin_version` is optional.

### 1.1 Behavior that the guides leave open

SAP HANA 2.0 SPS 08 (2.00.089.06) answers:

| Case | Answer |
| :--- | :--- |
| `WRITE` of a file without the folders above it | An error. Each folder is an own row with `/` at the end and no content. An existing one may be written again |
| `MAKE` without a `.hdiconfig` at or above a file, neither deployed nor in the request | An error |
| `MAKE` with an unchanged `.hdinamespace` | Every file below it is validated again |
| `STATUS` with paths | Only the files whose two versions differ. A path without a file is ignored |
| `READ_DEPLOYED` with a path that is not deployed | An error, code 8212757 |
| Undeploying a file that others depend on | An error, unless they are in the same request |
| After an undeployment | The files are still in the work file system, with the status `A` |
| `MAKE_ASYNC` | It returns at once. `M_JOBS` has the request while it runs and after it |
| The session that started an asynchronous make ends | The make goes on |
| Any procedure other than `MAKE_ASYNC`, while a make runs | It waits for the end of the make. `container_lock_wait_timeout` does not shorten that. The views answer at once |
| `CANCEL` of a running make, by a user with the default privileges of a content developer | It ends, and nothing of it stays. The guide describes the call for administrators |
| `CANCEL` of a make that waits for a lock on a table | It waits as well |

---

## 2. Privileges

> Source: SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "Grant Access to the SAP HDI Container Content-Development API"

**Platforms:** `[XSA]` `[HDI]` `[CLOUD]`

`_SYS_DI.T_DEFAULT_CONTAINER_USER_PRIVILEGES` is enough for all commands. The minimum is:

| Command | `EXECUTE` on | `SELECT` on |
| :--- | :--- | :--- |
| Deploy | `WRITE`, `STATUS`, `MAKE_ASYNC`, `CANCEL` | `M_JOBS`, `M_MESSAGES` |
| Undeploy | `LIST_DEPLOYED`, `GET_DEPENDENCIES`, `MAKE_ASYNC`, `DELETE`, `CANCEL` | `M_JOBS`, `M_MESSAGES`, `M_OBJECTS` |
| Compare | `READ_DEPLOYED` | |
| Changed files of a Git repository (`git-changes.md`) | All of the above, except for `GET_DEPENDENCIES` | `M_JOBS`, `M_MESSAGES` |

Every command also needs `CREATE TEMPORARY TABLE` on the schema `"<container>#DI"` or another way to create local temporary tables, and `SELECT` on `_SYS_DI`.

Database error 258 (missing privilege) names the user, the container and the grant that helps: an administrator of the container calls `GRANT_CONTAINER_API_PRIVILEGES` with the default privileges. Errors 328 and 362 mean that the container does not exist, or that the user may not see it.

---

## 3. Files

> Source: SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "SAP HDI Containers", "The SAP HDI Container Configuration File", "The HDI Name-Space Configuration File"
> Source: @sap/hdi-deploy@5.7.0 (npm): README.md § Delta Deployment and Undeploy Allowlist, § Ignore List, § Configuration File Templating

**Platforms:** `[XSA]` `[HDI]` `[CLOUD]`

### 3.1 Module and path

The **module** of a file is the container folder of `workspace-index.md` §4.5: the parent of the `src`, `cfg` or `lib` that has a `.hdiconfig`, else the folder with the topmost `.hdiconfig`. The **container path** is the path from the module to the file, with `/`: `src/data/item.hdbtable`. It is the path that the HDI Deployer uses, so both work on the same files.

- The `.hdiconfig` files are searched on disk, so the setting for the workspace index does not matter.
- A single file without a module is an error. In a folder, such files are left out.
- All files of a command need the same module.
- `node_modules`, `.git*`, `.DS_Store` and the files that `.hdiignore` in the module names are left out of a folder. Its lines are paths and path patterns relative to the module.

### 3.2 Configuration files

Every `.hdiconfig` and `.hdinamespace` between the module and a deployed file belongs to it. They are always written, and made only when `STATUS` says that they differ (§1.1).

### 3.3 Templates

The deployer replaces markers in configuration files from the bound services, for example at the key `schema.configure` in a `.hdbsynonymconfig`. The commands do not have these services. So a file whose suffix ends with `config` and that has a key ending with `.configure` is refused, and so is a `.hdbsynonymtemplate`. The deployer (§7) is the way out.

---

## 4. Operations

### 4.1 Deploy

1. Save open changes of the files.
2. Analyze the files offline (`workspace-analysis.md` §3). Findings of the severity `error` stop the command, unless the user continues. Nothing is analyzed while `hanasql.analyze.enable` is `false`.
3. Ask for a connection with the role `productive`, with the list of files. This happens each time.
4. Open a session as the user of the container.
5. Wait while `M_JOBS` has an active request (§4.4).
6. `WRITE` the folders, configuration files and files.
7. `STATUS` of the configuration files, and of all files for a folder. What does not differ is left out of the make. Files that the user selected themselves are always made.
8. `MAKE_ASYNC`, then follow it (§4.3).

A failed make changes no object: it is one transaction. The written files stay in the work file system, which the next command overwrites.

### 4.2 Undeploy

1. `LIST_DEPLOYED` below the folder or for the file. For a folder, the user chooses. Files that are no longer in the workspace are chosen at first, the others not. Configuration files are not listed.
2. `GET_DEPENDENCIES` with `impacted`, repeated for the new files until there are none. It finds the files that depend on the chosen ones, also indirectly.
3. `M_OBJECTS` for the objects of all these files.
4. A modal message lists the files that go with them, the objects, and the tables whose data is lost. It is shown for every role, and names a productive system.
5. `MAKE_ASYNC` with the files and their dependents in the undeploy list. `undeploy_dependent_recursively` is not set, so that a file that came in the meantime makes the request fail.
6. `DELETE` of the same files from the work file system.

Nothing is undeployed by `hanasql.deployToHdi`, also not when a file is missing in the workspace. `hanasql.deployChangedFiles` undeploys the deleted files that the user chooses (`git-changes.md` §4.2).

### 4.3 Following a make

Every 500 ms, `M_MESSAGES` is read from the last `ROW_ID` on, and `M_JOBS` for the request. The messages go to the output channel **SAP HANA HDI**, indented by their level. The progress shows `CURRENT_JOB` of `NUM_JOBS`.

The request has ended when `IS_INTERNAL_CONNECTION_ACTIVE` is `FALSE` and the last message of the table below is there, or when it is `FALSE` twice in a row.

| Last message of level 0 with the type `SUMMARY`, after the one of `MAKE_ASYNC` | Outcome |
| :--- | :--- |
| Severity `ERROR` | failed |
| Another severity | done |
| None | stopped: the request was cancelled before its end, or its connection was closed |

**Cancel** calls `CANCEL`. When it does not answer within 10 seconds (§1.1), the session is closed, and a message says that the make goes on. A make that was done before `CANCEL` reached it counts as done.

### 4.4 Locked container

While `M_JOBS` has an active request of someone, the progress names its user and its state, and the command waits. Cancelling then changes nothing. The same text is shown when another request comes first after `MAKE_ASYNC`: the own one waits as long as its `REQUEST_ID` is not the lowest of the active ones.

---

## 5. Messages

> Source: SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "The SQL API for SAP HANA Deployment Infrastructure (HDI)" § Messages, "M_MESSAGES"

**Platforms:** `[XSA]` `[HDI]` `[CLOUD]`

### 5.1 Findings

A message with the severity `ERROR` or `WARNING` and a `PATH` is a finding, unless the next error or warning has the same path and a higher `LEVEL`: then that one is the reason, and this one only says that the file failed. Equal findings count once.

| Message | Severity | Shown |
| :--- | :--- | :--- |
| `Could not redeploy the database object`, level 4 | `ERROR` | no |
| `Database error 260: : invalid column name: X: line 4 col 3 (at pos 36)`, level 5 | `ERROR` | yes |
| `Making... failed`, no path | `ERROR` | no |

A failure without any finding shows the error of the highest level.

### 5.2 Position

```ebnf
location = line ":" column [ "-" column ] ;
```

Lines and columns start at 1 and count characters. `0:0` means that there is none. The place is the first of these that exists:

1. `LOCATION`. Without an end, it is the quoted name that starts at the column, or the word around it.
2. `line <n> col <m>` in the message. The database counts the lines of a generated statement, which are one more than those of the file. So line `n - 1` is tried, then `n`. It counts only when the message has the name at that column. Errors in dependent files have only this form.
3. The only place of a name in the message.
4. The first line.

### 5.3 Files

The path leads to the file of the workspace below the module, also for a file that was not deployed itself: a dependent file. Without such a file, the finding is shown in the first deployed file, with the path in front.

A finding goes away with the next deployment of the files that led to it, and when the document closes.

---

## 6. Compare

`READ_DEPLOYED` of the file, shown read-only next to the local one. When it is not deployed, a message says so. A file that is no text is only compared for equality.

---

## 7. HDI Deployer

> Source: @sap/hdi-deploy@5.7.0 (npm): README.md § Integration into a Database Module, § default-env.json, § Options for Interactive Scenarios

**Platforms:** `[XSA]` `[HDI]` `[CLOUD]`

The deployer handles whole modules: grants, `undeploy.json`, reusable modules in `node_modules` and templates. It is not part of the extension. When a module has `node_modules/@sap/hdi-deploy/package.json`, a task of VS Code runs it in the folder of the module:

```text
node node_modules/@sap/hdi-deploy/ --exit --structured-log <temporary file>
```

- Deploying the folder of a module offers it. There is a command of its own as well.
- It takes the container from `default-env.json` of the module, not from the connection. Before it starts, a message names this container. It is left out only when a connection with the role `development` or `test` has the same container on the same server.
- It never runs in Restricted Mode.

`--structured-log` writes one JSON object per line. The README does not describe the keys. Those of a message of the server were observed with version 5.7.0:

```jsonc
{ "origin": "server", "row_id": 30, "level": 5, "type": "PLUGIN", "path": "src/v.hdbview", "severity": "ERROR",
  "message_code": 8201003, "message": "…", "location": "3:5" }
```

They have the names and values of `M_MESSAGES`, so §5 applies. A line that is no such object is ignored: without them, only the terminal shows the errors. The file is deleted after the task.
