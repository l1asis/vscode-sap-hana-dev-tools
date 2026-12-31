# XS Classic Repository over the SAP HANA REST API (`xsc-repository.md`)

**Status:** Active
**Target Platforms:** `[XSC]`
**Implementation:** `src/connectivity/rest-session.ts` (login, token), `src/connectivity/repository.ts` (File API, change tracking), `src/connectivity/repository-names.ts` (names), `src/connectivity/rest-error.ts` (failures), `src/connectivity/open-repository.ts` (opening it for a connection), `src/connectivity/repository-sync.ts` (check, save, activate, delete), `src/connectivity/repository-packages.ts` (whole packages), `src/connectivity/version-store.ts` (record of the versions), `src/connectivity/finding-position.ts` (position of an error), `src/connectivity/vscode-repository.ts` (commands that change the repository), `src/connectivity/vscode-repository-packages.ts` (download, comparison, update), `src/connectivity/vscode-pending-download.ts` (download into a folder that is opened for it), `src/connectivity/vscode-repository-access.ts` (session of the commands), `src/connectivity/vscode-repository-tree.ts` (packages in the view), `src/connectivity/vscode-repository-comparison.ts` (list of the differences), `src/connectivity/vscode-repository-documents.ts` (versions in the editor), `src/connectivity/vscode-repository-files.ts` (files of a selection, their packages), `src/connectivity/vscode-repository-findings.ts` (diagnostics)
**Tests:** `test/repository.test.ts`, `test/repository-sync.test.ts` and `test/repository-packages.test.ts` (offline, with a stand-in server), `test/host/repository.test.ts` and `test/host/repository-packages.test.ts` (the commands), `test/live/live.test.ts` (against a system, `live-access.md` §6)

The address, user and password come from the connection ([connections.md](connections.md) §1.2). The HTTP client is in [live-access.md](live-access.md) §1.1. The database procedures behind the repository are not used (§6.1).

"On 2.0 SPS 08" marks what SAP HANA 2.00.089.06 with `HANA_DT_BASE` 1.3.27 answered where the guides say nothing or something else.

---

## 1. Session

> Source: SAP HANA REST API Reference, "Orion-based API to HANA" § X-CSRF-Token, § SAP-specific Extensions (sapbackpack)

The API follows version 1.0 of the Orion server protocol. Every request has the header `Orion-Version: 1.0`.

A session is opened with one request:

```text
GET /sap/hana/xs/dt/base/info
X-CSRF-Token: Fetch
```

| Part of the response | Used for |
| :--- | :--- |
| Body | Whether the system has the API, and its version (`live-access.md` §3) |
| `X-CSRF-Token` | The token that every `PUT`, `POST` and `DELETE` has to send |
| `Set-Cookie` | The session, sent back as `Cookie`. The token is only valid together with it |

The guides fetch the token from another path. On 2.0 SPS 08 every path of the API gives one.

**Renewal.** On 2.0 SPS 08:

| Situation | Answer |
| :--- | :--- |
| Valid cookie | The server does not look at the credentials again, and sets no cookie |
| Expired or unknown cookie, `GET` | 200, with a cookie of a new session |
| Missing or expired token, or a token of another session | 403 with `X-CSRF-Token: Required`, and nothing is written |
| Refused login | 303 to the login page |

- When a response replaces the session cookie (`xsId…`, `xsSecureId…`), the next request opens a new session first.
- After `X-CSRF-Token: Required`, a new session is opened and the request is sent once more. A second refusal is an error.
- Requests that need a new session at the same time share one login.
- **After a refused login, the session sends nothing more.** Every later request fails with the same error, so that a wrong password is sent once and does not lock the user.

---

## 2. Names

A file is `/sap/hana/xs/dt/base/file/<package>/<name>`. `<package>` has a `/` between its parts, and each part and the name are percent-encoded (UTF-8).

> Source: SAP HANA REST API Reference, "File API"

| Name | Rule | Otherwise, on 2.0 SPS 08 |
| :--- | :--- | :--- |
| Part of a package | Letters `A`–`Z`, `a`–`z`, digits, `-` and `_`, not starting with `-` | Error 40149. A `.` separates packages: `a.b` is `a/b` |
| File | Needs a suffix: a `.` with something after the last one | The API takes the name for a package |
| File | No `&` | The name ends there: a request for `a&b.txt` changes the package `a` |
| File | No `"` | The part before it is taken for a package |
| File | No `?` `*` `:` `<` `>` `\|` `\` `/` | Error 556 |

**The client checks these rules before it sends anything.** A name that breaks one could change or delete a package. All other characters work, spaces, `%`, `#`, `+` and letters outside of ASCII included.

---

## 3. File API

> Source: SAP HANA REST API Reference, "File API"
> Source: SAP HANA Developer Guide, "SAP HANA REST File API"

### 3.1 `SapBackPack`

The header holds a JSON object with what is specific to SAP HANA. Characters outside of ASCII are written as `\uXXXX`, since a header cannot hold them.

**A `%` in the name of a file is written as `%25`** in `MassTransferData` and `ChangeIdList`. 2.0 SPS 08 decodes these names like those in a path: `p%41q.txt` would mean the file `pAq.txt`, and a `%` without two digits after it gives error 556.

| Key | Type | Meaning |
| :--- | :--- | :--- |
| `Activate` | `Boolean` | Activates the change. **`true` by default**, so every change says it |
| `ActivationMode` | `Integer` | §3.4 |
| `Active` | `Boolean` | Reads the active version. Without it, the inactive one wins |
| `Version` | `Integer` | Reads one version |
| `Versions` | `Boolean` | Adds the active versions so far to the metadata. `History` does the same without the current one |
| `Workspace` | `String` | Repository workspace of an inactive version (§3.5). Default: `""` |
| `ProcessWorkspace` | `Boolean` | The request is about the whole workspace (§3.5) |
| `MassTransfer`, `MassTransferData` | `Boolean`, `Array` | Several files, each `{ "Pkg": "<a/b>", "Name": "<name>", "Dir": false }` |
| `Regenerate` | `Boolean` | Generates the runtime object again. Wins over `Activate` |
| `ChangeId`, `ChangeIdList` | `String`, `Array` | §4 |
| `User`, `Status` | `String`, `Integer` | §4 |
| `CreatePkg` | `Boolean` | Not used, see §3.3 |

### 3.2 Requests

`<file>` and `<package>` stand for the paths of §2.

| Function | Request | `SapBackPack` | Success |
| :--- | :--- | :--- | :--- |
| `list` | `GET <package>?depth=<n>`; -1 stands for all levels, see *Lists of all levels* | | 200, JSON with `Children` |
| `read` | `GET <file>?parts=meta,body` | `Active` for the active version | 200, `multipart/form-data`: the metadata as JSON, then the content |
| `state` | `GET <file>?parts=meta` | `Active` for the active version | 200, the metadata as JSON |
| `read` of a version | the same | `Version` | the same. 404 when there is no such version, or the file is deleted |
| `versions` | `GET <file>?parts=meta` | `Versions: true` | 200, the metadata with `SapBackPack.Versions`: `Version`, `ActivatedAt`, `ActivatedBy` and `IsDeletion` of each active version, the newest first |
| `readMany` | `GET /sap/hana/xs/dt/base/file?parts=meta,body` | `MassTransfer`, `MassTransferData`, `Active` | 200, `multipart/form-data`: a JSON array with the metadata, then the contents in the same order |
| `write` | `PUT <file>` | `Activate: false`, `Workspace` | 200, metadata and `ETag` |
| `delete` | `DELETE <file>` | `Activate`, `Workspace` | 204 |
| `discardWorkspace` | `DELETE /sap/hana/xs/dt/base/file` | `Workspace`, `ProcessWorkspace: true` | 204 |
| `createPackage` | `POST <parent>/` with `Slug: <name>` and `{ "Name": "<name>", "Directory": "true" }` | | 201 |
| `activate`, `check` | `PUT /sap/hana/xs/dt/base/file?parts=meta` | `MassTransfer`, `MassTransferData`, `Activate: true`, `ActivationMode`, `Workspace`, `ChangeId`, `ChangeIdList` | 200, a `CheckResult` |
| `regenerate` | the same | `MassTransfer`, `MassTransferData`, `Activate: true`, `Regenerate: true` | 200, a `CheckResult`. Without `Activate`, 2.0 SPS 08 answers 204 without a result |

**State of a file.** `Attributes.SapBackPack.Activated` says whether the version is the active one. `IsDeletion` marks a deletion that is not active yet: on 2.0 SPS 08, its metadata can be read, its content gives 404, and a list has it. `SapBackPack.Version` is the number of the version. An inactive version has the number that it gets once it is active.

**Lists of all levels.** On 2.0 SPS 08, `depth=-1` does not always reach every level:

- The answer has the packages above a package that the user may read, also when the user has no `REPO.READ` on them. The list of such a package has no files, and ends at the packages directly below it. These have no `Children`, while a package that was read and is empty has an empty array.
- The root answers in the same way, for every user.
- So `list` with -1 lists each package without `Children` as well. A package that has no files in the answer, and only packages without `Children`, is given back as **not readable**.
- The server needs about 1.5 ms for each file: 107 s for 70,000 files in 9,100 packages. The time limit of this request is 10 minutes, and it can be cancelled.

**ETag.** The time of the last change in milliseconds, without quotes. An activation gives the version a new one. It is in the header and the metadata of a file. In a list, `SapBackPack` of a child is a JSON text instead of an object, and its `LastChangedAt` or `ActivatedAt` is the same number. `If-Match: <etag>` makes `write` and `delete` fail with 412 when the version is another one, and also when the file does not exist. A value in quotes, as in the examples of the reference, never matches on 2.0 SPS 08.

**Content.** On 2.0 SPS 08:

- Text needs `Content-Type: text/plain; charset=utf-8`. With any other type, or without the character set, the server reads the bytes as Latin-1 and stores each letter outside of ASCII as several wrong ones.
- A content that is not valid UTF-8 is stored byte by byte with this header too, so it serves every file.
- **Text loses the CR of each CRLF.** The repository stores LF. A CR without an LF stays, and binary content is not changed. A comparison with a local file has to ignore this.

**Several files in one answer.** On 2.0 SPS 08:

- `RunLocation` of the metadata is the path `/<a/b>/<name>`, not encoded. It says which file a content belongs to.
- When one file of the request does not exist, the whole answer is 404. An inactive deletion counts as a file with an empty content.
- The names travel in the header, and its size is limited: 400 files work, and 1,000 give 400 without JSON. One request has at most 50 files and 6,000 characters of names, which also passes a proxy with small limits.
- The server needs about 15 ms per file, so several requests at a time are faster than one large one.

### 3.3 Packages

`createPackage` asks for the package first, and creates it only after a 404: on 2.0 SPS 08, creating one that exists succeeds, but needs `REPO.MAINTAIN_NATIVE_PACKAGES` on its parent. Missing parents are created by the same request.

A package is created before the first file is written. Writing into a missing package makes 2.0 SPS 08 ask for `REPO.EDIT_IMPORTED_OBJECTS`, which a developer of native packages does not have.

### 3.4 Activation

| `ActivationMode` | Used for | Effect |
| ---: | :--- | :--- |
| 0 | `activate` | Commits when the files and all objects that depend on them are valid |
| 5 | `check` | Checks the files, and changes nothing |

The other modes commit in spite of errors, or without looking at the dependent objects. They are not used.

**A check does not look at the objects that depend on the files.** On 2.0 SPS 08, removing a column that a view reads passes the check, and the activation then fails with the error of the view. A check needs an inactive version: without one, 40112.

The files of one request are activated together: when one has an error, none is activated. An activation can take long, so it waits 10 minutes for an answer.

**`CheckResult`** is the body of a successful activation, and the key `CheckResult` of a failed one (status 555, or 202 in the reference):

| Key | Type | Meaning |
| :--- | :--- | :--- |
| `error_code` | `Integer` | 0 for no error |
| `error_msg` | `String` | The message. With several findings, all of them, joined with `<br>` |
| `location` | `String` | The position as text, or empty |
| `object` | `Object` or `Array` | `package` (with dots), `name`, and the suffix in `suffix` or `stype` |
| `severity` | `Integer` | 0 for no error, 3 for an error |
| `CheckResults` | `Array` | On 2.0 SPS 08, not in the reference: the same keys for each finding of each file |

`activate` and `check` return the findings: the entries of `CheckResults` with an `error_code`, each once, or the outer result when there is no such entry. So one response holds the errors of several files, also of files that depend on the activated ones. A finding without an `object` is left out when another one has the same message for a file.

| `error_code` on 2.0 SPS 08 | Meaning |
| ---: | :--- |
| 40112 | There is no inactive version to activate |
| 40129 | Someone activated another version since the inactive one was first written (§3.5) |
| 40193 | The file is in an open change list, and the request does not name it (§4) |
| 40194 | The change list is released already |

### 3.5 Workspaces

> Source: SAP HANA REST API Reference, "File API" § Set File Contents, § Get Files from Workspace, § Delete a Workspace

An inactive version belongs to one user and one repository workspace. Other users do not see it. The workspace `""` is the one of a request that names none. A workspace needs no setup: it exists with the first file in it.

On 2.0 SPS 08:

- **`If-Match` compares with the version that the workspace shows:** its inactive one, or the active one.
- **An inactive version keeps the active version that it was first written on.** Once someone activates another one, it cannot be activated any more (40129), also not after it was written again. It is **stale** when its `Version` is not greater than the one of the active version.
- Without an active version, `DELETE` of a file with `Activate: false` removes the inactive one. With an active version, it makes the inactive one a deletion. So no request gives a stale version up on its own.
- `discardWorkspace` removes the inactive versions of a workspace and leaves the active ones as they are. **The path must be the root.** With the path of a file, as in the example of the SAP HANA Developer Guide, the request deletes the active version of the file.
- `discardWorkspace` refuses the name `""`.

---

## 4. Change tracking

> Source: SAP HANA REST API Reference, "Change Tracking API", "File API" § Change Tracking
> Source: SAP HANA Developer Guide, "SAP HANA REST Change-Tracking API"

| Function | Request | Response |
| :--- | :--- | :--- |
| `tracksChanges` | `GET /sap/hana/xs/dt/base/change` | `{ "ChangeTrackingStatus": <Boolean> }`. The guides leave `base` out of this path, which gives 404 on 2.0 SPS 08 |
| `openChangeLists` | the same, with `User` and `Status: 1` in `SapBackPack` | The open change lists to which the user contributes: `changeID`, `status`, `description`, `createdOn`, `createdBy`. `Status: 2` gives the released ones |
| `createChangeList` | `POST` to the same path, with `{ "Description": "<text>" }` | `{ "ChangeId": "<system>//<number>" }`. The guides show no body; 2.0 SPS 08 takes the description from it, and ignores the key in lower case |
| `changeListsOf` | `GET` of the same path, with `MassTransfer` and `MassTransferData`: `{ "Path": "<a/b/name>" }` per file | `Unassigned`, `AssignedContributor` and `AssignedNotContributor`, each with `Path` and `ChangeId` |

`ChangeId` of an activation names the change list for the files, and `ChangeIdList` another one per file (`Path`, `ChangeId`). Without them, the activation creates a change list and releases it.

On 2.0 SPS 08:

- **A file stays in its change list until the list is released.** Any other list, or none, gives 40193, for a check as well. A user who does not contribute to the list can activate with it.
- `ChangeIdList` for some of the files without `ChangeId` for the others gives 555 without a `CheckResult`.
- **A check without a list also leaves an empty released one behind.** With an open list in `ChangeId`, it leaves nothing and does not assign the files.
- `changeListsOf` gives 404 for all files when one of them does not exist.
- An activation or check needs the system privileges `REPO.MODIFY_CHANGE` and `REPO.MODIFY_OWN_CONTRIBUTION` as soon as change tracking is on. Without them, the answer is a 555 that names no privilege: with an empty `CheckResult`, or with the `error_code` 555 for `createChangeList`. The message of the commands adds the two names.

> Source: SAP HANA Application Lifecycle Management, "Assign Objects to Changelists"

---

## 5. Failures

> Source: SAP HANA REST API Reference, "Orion-based API to HANA" § Error handling

An error body is JSON with `HttpCode`, `Message` and mostly a `CheckResult`. The client rejects with a `RestError`:

| `reason` | Response | Meaning |
| :--- | :--- | :--- |
| `login` | 401, 3xx, or a header `x-sap-login-page` | The server refused the login |
| `privilege` | `error_code` 40156, a message that names a missing privilege, or 403 without a token request | A privilege is missing. `privilege` and `package` name it when the message does |
| `missing` | 404 without JSON | The server does not have the API |
| `not-found` | 404 with JSON | The file or package does not exist, **or the user has no `REPO.READ` on it**. The root gives this answer to a user without any package privilege |
| `changed` | 412 | The `If-Match` version is not the current one |
| `refused` | Any other error with a message | The message of the repository |
| `response` | Anything else | Something else answered |

The text names the privilege and the package: `privilege: '<name>', package: '<package>'`. The package `.REPO_PACKAGE_ROOT` is the root. A system privilege has no package.

---

## 6. Not used

| API | Reason |
| :--- | :--- |
| Transfer | The File API reads and writes every file. An export packs a package into a ZIP archive, without the versions of its files |
| Workspace | Workspaces of an editor in a browser. They are not the repository workspaces of §3.5 |
| Metadata | Search in the catalog and the repository |

### 6.1 The API over the SQL connection

> Source: SAP HANA Developer Guide, "Roles and Permissions for XS Development"
> Source: SAP HANA Security Guide for SAP HANA Platform, "Developer Authorization in the Repository"
> Source: https://help.sap.com/doc/sap-api-policy/latest/en-US/API_Policy_latest.pdf (v.4.2026a) § 1.1 Published APIs, § 1.2 Non-Published APIs
> Source: https://d.dam.sap.com/x/UL9AiqH/SAP_API_Policy_FAQ_v1.3_June.pdf (version 1.3) questions 23, 24, 48

The procedure `SYS.REPOSITORY_REST` carries the same API through the SQL connection, for SAP HANA studio and other clients. **It is not supported as a second transport.**

| Question | Answer |
| :--- | :--- |
| Is the interface documented? | No. The guides name the procedure and the `EXECUTE` privilege on it. None describes its parameters, the format of a request or response, or its errors, and the SQL Reference Guide has no entry for it |
| Does the API policy of SAP allow it? | Not clearly. A published API is one that the documentation identifies, which the name alone may satisfy. But its permitted use is the one that the documentation describes, and there is no description. SAP leaves the use of undocumented interfaces at the risk of the user, without support or stability |
| Are requests and responses the same as over HTTP? | Open. The guides only say that the API is tunneled. It was not tried on a system, because the first answer already decides |
| How many users need it? | Unknown, SAP publishes no numbers. It would help where only the SQL port is open. An SSH tunnel to the HTTP port gives these users the documented API |

The extension uses documented interfaces only, and this one could change a repository in a way that nobody can check against a description. The decision is open again when SAP documents the parameters and the format. Its place would be a second `HttpClient` (`live-access.md` §1).

---

## 7. Package of a workspace file

The setting `hanasql.repositoryRoot` is the folder of a workspace folder that is the root of the repository, relative to it: `src`, or `.` for the workspace folder itself. An absolute path or one with `..` counts as not set.

| Order | Root | `from` |
| ---: | :--- | :--- |
| 1 | The setting | `setting` |
| 2 | What the namespaces in the files show (`diagnostics/workspace-index.md` §3.2, *Package of a file*) | `namespaces` |
| 3 | The workspace folder | `folder` |

- `SchemaIndex.repositoryPackage` gives the package of a folder and where it comes from, so that a feature that writes can ask before it relies on a guess. A folder outside of the root of the setting has no package.
- The names of new files, completion and hover take the package from the same function. For a folder outside of the root, they use the whole path.
- A folder whose name breaks the rules of §2 is no package.
- **A folder cannot stand for a package below the root of the repository.** The package `a.b` is always the folder `a/b` below the root. The workspace index finds the objects of files by the names of their folders (`diagnostics/workspace-index.md` §3.2), so a folder with another meaning would need a second rule in every feature that reads a name. Open a folder above it instead. A download always creates these folders.
- Without an open folder, a download asks for one (§9.6). A comparison fails with a message.
- `SchemaIndex.packageRoot` gives the folder of the root for a package that has no folder yet. When only the workspace folder says it, the user chooses between the workspace folder and the folders directly in it, and the answer is written to `hanasql.repositoryRoot`.

---

## 8. Files of the workspace and the repository

### 8.1 Record of the versions

`repository-versions.json` in the storage folder that VS Code gives the extension for the workspace. It is not part of the workspace folder, so nobody commits it.

```jsonc
{
  "version": 1,
  "repositories": {
    "<address of XS Classic, or the key of an HDI container>": {
      "<URI of the local file>": { "file": "<package>/<name>", "etag": "<ETag>", "hash": "<SHA-256 of the content>" }
    }
  }
}
```

- `etag` and `hash` are those of the version in the repository that the local file had last: after it was saved, activated or downloaded, or when both contents were found to be equal.
- The hash is taken after each CRLF of a valid UTF-8 content became LF, as the repository stores it (§3.2).
- An entry counts only for its `file`: when the root of the packages changes, it is ignored.
- The records of an HDI container are described in `git-changes.md` §3.2.
- A file that cannot be read is replaced by an empty record.

### 8.2 Comparison

The **base** is the inactive version of the user in the workspace `""` when it is not stale, else the active version. Several files are compared with one list per package. The content of the base is read only when the record does not answer.

| Base | Record | Content | Result |
| :--- | :--- | :--- | :--- |
| none | none | | `new` |
| none | has the file | | `conflict`: deleted in the repository |
| ETag of the record | | hash of the record | `same` |
| ETag of the record | | another hash | `changed` |
| another ETag, or no record | | equal | `same`, and the record is brought up to date |
| another ETag | has the file | different | `conflict`: a newer version |
| any | none | different | `conflict`: not known which version the local file came from |

A `conflict` is never written without the user. **Compare** opens the difference, **Overwrite** repeats the comparison and goes on only while the base is still the one that was shown. Every write and deletion has the ETag of the base in `If-Match`.

### 8.3 Operations

| Operation | Workspace | Steps |
| :--- | :--- | :--- |
| Check | temporary | Write the files, `check`, `discardWorkspace`. No comparison, since nothing stays |
| Activate | temporary | Write the files, `activate`. After a failure `discardWorkspace`, so nothing stays |
| Activate, when one of the files has an inactive version in `""` that is not stale | `""` | Write the files that differ, `activate`. The inactive version would become stale otherwise. After a failure, the new contents stay inactive |
| Activate with removed files (`git-changes.md` §4.1) | as for Activate | An inactive deletion of each removed file as well, before the one `activate`. A removed file without an active version is only deleted, after the activation |
| Save | `""` | Write the files that differ. A stale inactive version is an error, because nothing could activate it |
| Delete | as for Activate | An inactive deletion, then `activate`. After a failure in `""`, the content is written back. A file without an active version is only deleted |
| Activate the inactive files of a package | `""` | `activate` for the chosen files, deletions included. Nothing is written |
| Regenerate | | `regenerate` for the files |

- The name of a temporary workspace is `vscode_` with 12 random hexadecimal digits.
- Missing packages are created before the first write. A check asks first, because the package stays.
- After an activation, the ETag of the active version goes into the record only when its `Version` is the one that was written.
- Commands for the same window run one after the other. The lock is not held while a conflict waits for the user.

### 8.4 Position of an error

The message of a finding, or its `location`, has the position in one of these forms on 2.0 SPS 08. Lines count from 1.

| Form | Files | Column |
| :--- | :--- | :--- |
| `line 2 position 10` | `.xsjs`, `.xsjslib` | from 1, in characters |
| `line: 3, column: 1` | `.xsodata` | from 1 |
| `line 4 col 9` | `.hdbprocedure`, `.hdbscalarfunction`, `.hdbtablefunction` | from 1, in characters. In other files, this form is a position in a statement that the repository generates, and is not used |
| `row: 3 column: 31` | `.hdbtable`, `.hdbstructure`, `.hdbsequence`, `.hdbschema`, `.xshttpdest` | from 0, in bytes of UTF-8, and after the word that is meant |
| `lineNumber=3 columnNumber: 2` | XML files | from 0 |
| `line 1` | `.hdbtextconfig` | none: the whole line |

The word at the position is marked. A message without a position marks the first name of it that stands exactly once in the file: a quoted name, then one with `::` or `_`. Otherwise the first line is marked.

A table, view, table function or table type that a routine uses and that does not exist has no position. The `location` is empty, and the message ends with `SqlScript; <schema>.<object>: symbol not found`. The code is 40300 for `.hdbprocedure`, 40700 for `.hdbscalarfunction` and 40800 for `.hdbtablefunction`. The name has no quotes, also when the object has a dot, a space or a quote in it. A name without quotes in the file is in upper case, and one without a schema has the default schema. Only the first missing object is reported.

The name is looked up in the SQL of the file, without comments and strings. Quotes, upper case and the schema are compared as SAP HANA does. All of its places are wrong in the same way, so the first one that fits is marked:

1. The name with its schema. When the two parts stand in different lines, the object is marked.
2. The name without a schema where a table stands: after `FROM`, `JOIN`, `INTO`, `TABLE`, `UPDATE`, `UPSERT` or `USING`. A column or an alias can have the same name.
3. The name without a schema, when it stands once.

Otherwise the first line is marked: a part of the name can belong to another object. For a name without a schema in the file, the schema in the message ends at the first dot.

### 8.5 Diagnostics

- Their source is `SAP HANA repository`, and their collection is another one than that of the offline checks. The code is the `error_code`.
- A finding of a file that was not part of the request belongs to the local file with its package and name. Without such a file, it stands in the first line of the first file of the request, with the name in front.
- The findings of a run go away with the next run that has the file, or one of the files that caused them, and when the document is closed.

### 8.6 Safety

- `productive` asks before every command that writes, also for one file and on save. A check asks only when it has to create a package.
- A package that comes only from the workspace folder (`from: folder`, §7) is asked for first. The answer is written to `hanasql.repositoryRoot`.
- `activateOnSave` of `xsClassic` ([connections.md](connections.md) §1.2) activates a file after the user saved it, and not after an automatic save. It counts for files with a language of the extension and for those in the record. Files that are saved at the same time go into one request. After a refused or cancelled login it stays off until a command has worked. A file whose package is not known is skipped with a note in the status bar.
- A folder run leaves out names that the repository does not take (§2), `.git*` and `.DS_Store`, and shows the list before it writes.

---

## 9. Whole packages

### 9.1 Status

A comparison covers a package with the packages below it. For the folder of the root, it covers the packages that have a folder there, not the whole repository. One list gives all versions (`list` with `depth=-1`), and contents are read only where the record does not answer (§8.2).

The status follows from the comparison of §8.2 and one more fact: whether the local file is **edited**, so its hash is not the one of the record.

| Local file | Base | Result of §8.2 | Edited | Status |
| :--- | :--- | :--- | :--- | :--- |
| yes | none | `new` | | `local`: only in the workspace |
| yes | yes | `same` | | none. `inactive` when the base is the inactive version of the user |
| yes | yes | `changed` | yes | `changed-local` |
| yes | yes | `conflict` | no | `changed-remote` |
| yes | yes | `conflict` | yes, or the user has a stale inactive version | `changed-both` |
| yes | yes | `conflict` | no record | `changed-both`, with the note that the version of the local file is not known |
| yes | none, or a deletion | `conflict` | no | `changed-remote`, with the note that it is deleted there |
| yes | none, or a deletion | `conflict` | yes, or no record | `changed-both`, with the same note |
| no | yes | | | `remote`: only in the repository. With a record, the note that it was deleted locally |
| no | a deletion | | | none |

A stale inactive version (§3.5) is work that was never active. The local file can be the only current copy of it, so an update does not select it.

A file with another status whose base is the inactive version of the user has a note about it.

- A difference of only CRLF and LF is none, because both hashes are equal (§8.1).
- Unsaved changes are saved first, as for every command.
- The local files are those that the search of VS Code finds, and each file of the repository is looked for at its own path as well. So a file that `files.exclude` hides is not taken for a missing one.
- Local files and folders with names that the repository does not take (§2, §8.6) are left out.
- Nobody knows what a package holds that the user may not read (§3.2, *Lists of all levels*). Local files in it, and in packages below it that the list does not have, are left out.

### 9.2 Download and update

| Operation | Files | Asks |
| :--- | :--- | :--- |
| Download | `remote`, and those that would be overwritten: `changed-remote`, `changed-local`, `changed-both` | Only when a file would be overwritten. The list has these files, and the edited ones are not selected |
| Update | `changed-remote`, and `remote` without a record | Always. A file that was deleted in the repository is listed for deletion and not selected |

- The content is the base of §8.2: what the user sees in the repository.
- **Nothing local is overwritten or deleted that the user did not select.** Each local file is read again before it is replaced. When it is not the one of the comparison any more, or has unsaved changes, it stays as it is and is named in a message. The same holds for a file that appeared at the path of a new one.
- A new file gets the bytes of the repository. A text that replaces a local file with only CRLF as line ends gets CRLF too. All other bytes stay.
- Each file is written and recorded as soon as its request ends. After a cancellation, the files so far stay and are complete.
- A deletion goes to the trash when VS Code is set to use it, and can be undone.
- **What was left out is named** in the message at the end, and in full in the output channel: packages that are missing or that the user may not read, files that are gone, and those of §9.3. The other files are downloaded. When nothing is left to compare, the message is an error.
- When a request for several files gives 404, its files are read one by one, and those that are gone are left out.

### 9.3 Names on the local computer

The names of the repository are checked with the rules of §2 before a path is made of them, so no answer leads out of the folder. These files are left out and named in a message:

| Case | Where |
| :--- | :--- |
| A part of the path is a device name (`CON`, `PRN`, `AUX`, `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`, with or without a suffix), or ends with a space | Windows |
| Two paths differ only in upper and lower case. The one that exists locally counts, else the first | Windows, macOS |

### 9.4 Versions in the editor

`hanasql.compareWithRepository` on a file shows a version of the repository next to it, read-only. With more than one version, the user chooses: the own inactive one, the active one, or an older one with its time and user (`versions`). A deletion is not listed.

A content that is not UTF-8 or has a NUL byte cannot be shown, and a message says whether it is equal.

### 9.5 Views

**Packages.** A connection with `xsClassic` has the node **Packages** in the view of the connections ([connections.md](connections.md) §6.3), with the packages and files of the repository below it.

- Only expanding **Packages** opens a session. So the nodes of other features below a connection do not need a login for XS Classic.
- Each package is read when it is expanded, and kept until **Refresh** or a command of the extension that changes the repository.
- After a failed or cancelled login, one node has the reason. Selecting it tries again.
- A file shows `inactive`, or `deleted, not active`, for the version of the user.

**Differences.** The view `hanasql.repositoryComparison` appears with the first comparison of a folder or package and shows its files by status, in the order: `changed-both`, `changed-remote`, `changed-local`, `remote`, `local`, `inactive`. A click compares a file. A file leaves the list when a command of the extension makes it equal. All other changes need **Refresh**.

| Command | Title | On |
| :--- | :--- | :--- |
| `hanasql.compareWithRepository` | Compare with Repository | A file, a folder, a package |
| `hanasql.downloadPackage` | Download Package… | A folder, a package, or the selected nodes (§9.6). Without one, it asks for the package |
| `hanasql.downloadPackages` | Download Packages… | **Packages**. Without it, it asks for the connection |
| `hanasql.updateFromRepository` | Update from Repository… | A folder, a package. Without one, it asks for the package |
| `hanasql.downloadRepositoryFiles` | Download | Files in both views, and several selected packages and files below **Packages** |
| `hanasql.openRepositoryFile` | Open | A file in both views |
| `hanasql.editRepositoryFile` | Edit in Workspace | A file below **Packages** that is not deleted, and the read-only editor with a version of the repository (§9.7) |
| `hanasql.refreshRepository` | Refresh | **Packages**, a package |
| `hanasql.updateComparison`, `hanasql.refreshComparison`, `hanasql.closeComparison` | Update from Repository…, Refresh, Close | The title of the view with the differences |

The view of the connections allows several nodes to be selected. Only the downloads work on the whole selection. Every other command works on the node that was clicked.

### 9.6 Several packages

**Selection.** The packages and files that are selected below **Packages** are one download: one comparison, one list of the files that would be overwritten, one progress, and one message.

- A package below another selected one, and a file in a selected package or below it, is part of that package. So each file is downloaded once.
- Deleted files and the node **Packages** itself are left out of a selection.
- Nodes of different connections are refused: their packages would have the same folders.
- VS Code shows the commands that all selected nodes have. So packages have **Download** instead of **Download Package…** in the menu of a selection, as files do.

**All packages.** `hanasql.downloadPackages` shows a list of the packages at the top of the repository. All are selected except for `sap`, which holds the content that SAP delivers. The selected ones are then downloaded as a selection.

**No open folder.** The user chooses a folder, and VS Code opens it in the same window. This starts the extension again, so the download is kept before:

- `hanasql.pendingDownload` in the global storage of the extension has the folder, the key and the name of the connection, the packages and files, and the time when it ends, one hour later. It has no secret.
- When the extension starts in a window with that folder, it deletes the entry and continues. Another folder leaves the entry as it is.
- VS Code starts the extension only when it is needed, and an empty folder does not need it. The message before the choice says that opening the view **SAP HANA** continues the download.
- VS Code can open a new folder in Restricted Mode. The extension and its view are off there until the user trusts the folder, so the message names this step too.
- The password is asked for again, unless it is stored.
- The connection has to be in the settings of the user. A saved workspace without a folder can have connections of its own, so there the command asks the user to add a folder instead.

### 9.7 Edit in the workspace

`hanasql.editRepositoryFile` goes from a file of the repository to a local file that can be edited. Selecting a file below **Packages** still opens it read-only, so looking around writes nothing.

| Local file | What happens |
| :--- | :--- |
| none | The file is downloaded as in §9.2, and opened |
| the same as the base of §8.2 | It is opened |
| `changed` | It is opened. A message says that it has changes that the repository does not have, and offers **Compare** |
| `conflict` | It is opened. A message says that the repository has another version, and offers **Compare** |
| there, and the repository has the file no more | It is opened. A message says so |

- **A local file is opened before the repository is asked,** so a failed or cancelled login does not keep the user from it. It is never written, and its unsaved changes stay unsaved. The comparison takes the content on the disk.
- **Compare** shows the base of §8.2 next to the local file, without a choice of versions.
- The local file takes the place of a read-only preview of the same file. A read-only editor that the user keeps open stays.
- The folder is found as for a download (§7). A name that this computer cannot have (§9.3) is an error.
- The read-only editor keeps the connection and the file that it was opened with. When the extension started again since then, the command asks the user to open the file from the view again.
- The command has an entry in the Command Palette while such an editor is active, so it can be reached with the keyboard from there as well as from the menu of the view.
- Without an open folder, the user chooses one as in §9.6. The entry in the global storage says that the file is to be edited, so the table above holds in the new folder too.
