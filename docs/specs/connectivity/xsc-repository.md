# XS Classic Repository over the SAP HANA REST API (`xsc-repository.md`)

**Status:** Active
**Target Platforms:** `[XSC]`
**Implementation:** `src/connectivity/rest-session.ts` (login, token), `src/connectivity/repository.ts` (File API, change tracking), `src/connectivity/repository-names.ts` (names), `src/connectivity/rest-error.ts` (failures), `src/connectivity/open-repository.ts` (opening it for a connection)
**Tests:** `test/repository.test.ts` (offline, with a stand-in server), `test/live/live.test.ts` (against a system, `live-access.md` §6)

The address, user and password come from the connection ([connections.md](connections.md) §1.2). The HTTP client is in [live-access.md](live-access.md) §1.1. The database procedures behind the repository are not used.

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

| Key | Type | Meaning |
| :--- | :--- | :--- |
| `Activate` | `Boolean` | Activates the change. **`true` by default**, so every change says it |
| `ActivationMode` | `Integer` | §3.4 |
| `Active` | `Boolean` | Reads the active version. Without it, the inactive one wins |
| `Version` | `Integer` | Reads one version |
| `Workspace` | `String` | Repository workspace of an inactive version. Default: `""` |
| `MassTransfer`, `MassTransferData` | `Boolean`, `Array` | Several files, each `{ "Pkg": "<a/b>", "Name": "<name>", "Dir": false }` |
| `Regenerate` | `Boolean` | Generates the runtime object again. Wins over `Activate` |
| `ChangeId`, `ChangeIdList` | `String`, `Array` | §4 |
| `CreatePkg` | `Boolean` | Not used, see §3.3 |

### 3.2 Requests

`<file>` and `<package>` stand for the paths of §2.

| Function | Request | `SapBackPack` | Success |
| :--- | :--- | :--- | :--- |
| `list` | `GET <package>?depth=<n>` | | 200, JSON with `Children` |
| `read` | `GET <file>?parts=meta,body` | `Active` for the active version | 200, `multipart/form-data`: the metadata as JSON, then the content |
| `write` | `PUT <file>` | `Activate: false` | 200, metadata and `ETag` |
| `delete` | `DELETE <file>` | `Activate` | 204 |
| `createPackage` | `POST <parent>/` with `Slug: <name>` and `{ "Name": "<name>", "Directory": "true" }` | | 201 |
| `activate` | `PUT /sap/hana/xs/dt/base/file?parts=meta` | `MassTransfer`, `MassTransferData`, `Activate: true`, `ActivationMode` | 200, a `CheckResult` |

**State of a file.** `Attributes.SapBackPack.Activated` says whether the version is the active one. `IsDeletion` marks a deletion that is not active yet.

**ETag.** The time of the last change in milliseconds, without quotes. It is in the header and the metadata of a file. In a list, `SapBackPack` of a child is a JSON text instead of an object, and its `LastChangedAt` or `ActivatedAt` is the same number. `If-Match: <etag>` makes `write` and `delete` fail with 412 when the version is another one, and also when the file does not exist. A value in quotes, as in the examples of the reference, never matches on 2.0 SPS 08.

**Content.** On 2.0 SPS 08:

- Text needs `Content-Type: text/plain; charset=utf-8`. With any other type, or without the character set, the server reads the bytes as Latin-1 and stores each letter outside of ASCII as several wrong ones.
- A content that is not valid UTF-8 is stored byte by byte with this header too, so it serves every file.
- **Text loses the CR of each CRLF.** The repository stores LF. A CR without an LF stays, and binary content is not changed. A comparison with a local file has to ignore this.

### 3.3 Packages

`createPackage` asks for the package first, and creates it only after a 404: on 2.0 SPS 08, creating one that exists succeeds, but needs `REPO.MAINTAIN_NATIVE_PACKAGES` on its parent. Missing parents are created by the same request.

A package is created before the first file is written. Writing into a missing package makes 2.0 SPS 08 ask for `REPO.EDIT_IMPORTED_OBJECTS`, which a developer of native packages does not have.

### 3.4 Activation

| `ActivationMode` | Used for | Effect |
| ---: | :--- | :--- |
| 0 | `activate` | Commits when the files and all objects that depend on them are valid |
| 5 | `check` | Checks as mode 0 does, and changes nothing |

The other modes commit in spite of errors, or without looking at the dependent objects. They are not used.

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

`activate` and `check` return the findings: the entries of `CheckResults` with an `error_code`, each once, or the outer result when there is no such entry. So one response holds the errors of several files.

---

## 4. Change tracking

> Source: SAP HANA REST API Reference, "Change Tracking API", "File API" § Change Tracking
> Source: SAP HANA Developer Guide, "SAP HANA REST Change-Tracking API"

| Request | Response |
| :--- | :--- |
| `GET /sap/hana/xs/dt/base/change` | `{ "ChangeTrackingStatus": <Boolean> }`. The guides leave `base` out of this path, which gives 404 on 2.0 SPS 08 |
| the same, with `User` and `Status` in `SapBackPack` | The change lists of the user: `changeID`, `status`, `description`, `createdOn`, `createdBy` |

Without `ChangeId`, an activation creates a change list and releases it. `ChangeId` names the change list for the files, and `ChangeIdList` another one per file (`Path`, `ChangeId`).

The client reads the status. The change lists were not tested, because change tracking is off on the test system.

---

## 5. Failures

> Source: SAP HANA REST API Reference, "Orion-based API to HANA" § Error handling

An error body is JSON with `HttpCode`, `Message` and mostly a `CheckResult`. The client rejects with a `RestError`:

| `reason` | Response | Meaning |
| :--- | :--- | :--- |
| `login` | 401, 3xx, or a header `x-sap-login-page` | The server refused the login |
| `privilege` | `error_code` 40156, or 403 without a token request | A privilege is missing. `privilege` and `package` name it when the message does |
| `missing` | 404 without JSON | The server does not have the API |
| `not-found` | 404 with JSON | The file or package does not exist, **or the user has no `REPO.READ` on it**. The root gives this answer to a user without any package privilege |
| `changed` | 412 | The `If-Match` version is not the current one |
| `refused` | Any other error with a message | The message of the repository |
| `response` | Anything else | Something else answered |

Error 40156 names the privilege and the package in the text: `privilege: '<name>', package: '<package>'`. The package `.REPO_PACKAGE_ROOT` is the root.

---

## 6. Not used

| API | Reason |
| :--- | :--- |
| Transfer | The File API reads and writes every file. An export packs a package into a ZIP archive, without the versions of its files |
| Workspace | Workspaces of an editor in a browser |
| Metadata | Search in the catalog and the repository |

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
- The root of the workspace folder cannot stand for a package below the root of the repository. Open a folder above it instead.
