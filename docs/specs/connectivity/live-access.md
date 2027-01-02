# Access to a SAP HANA System (`live-access.md`)

**Status:** Active
**Target Platforms:** `[XSC]`, `[XSA]`, `[HDI]`, `[CLOUD]`
**Implementation:** `src/connectivity/sql.ts` and `src/connectivity/http.ts` (interfaces), `src/connectivity/node-http.ts` (HTTP client), `src/connectivity/hdb-driver.ts` (SQL driver), `src/connectivity/database-info.ts`, `src/connectivity/rest-info.ts`, `src/connectivity/hdi-container.ts` (readers)
**Tests:** `test/connectivity.test.ts` (offline, with the stand-ins of `test/helpers/live-stand-ins.ts`), `test/live/live.test.ts` (against a system, §6)

This file holds the contracts that the live features share, and the three calls that show whether a system has what they need. How a connection is stored and opened is in [connections.md](connections.md), and the repository of XS Classic in [xsc-repository.md](xsc-repository.md). The test of a connection uses all three. How a service binding becomes a connection is in [service-bindings.md](service-bindings.md).

---

## 1. Interfaces

The readers (§2 – §4) get their access as a parameter and never open a connection. Tests pass a stand-in instead.

| Interface | Member | Contract |
| :--- | :--- | :--- |
| `SqlConnection` | `query(sql, parameters?)` | Runs one statement and returns its rows. A row is an object with the column names as keys. |
| | `call(sql, parameters?)` | Runs one `CALL`. Returns `output`, the scalar `OUT` parameters by name, and `tables`, the table `OUT` parameters in the order of the signature. |
| | `close()` | Ends the session. A statement that waits for its answer fails. |
| `SqlSession`, a `SqlConnection` | `execute(sql, bind?)` | Runs one statement and leaves its result sets open, to read them page by page (`run-sql.md` §2). `bind` gets the parameters of a statement with `?` and gives their values, or nothing to leave the statement. A result set has `columns`, `next()` for the next page, and `close()`. |
| | `prepare(sql)` | Prepares a statement of a `LastingSession` for many rows of values. `run(rows)` sends them at once, and rejects with a `BatchError` when the database refuses some: a `SqlError` with the places of these rows, if the database names them (`data-import.md` §4.1). `close()` drops the statement. |
| `LastingSession`, a `SqlSession` | `setAutoCommit(on)`, `hasChanges`, `busy`, `onEnd(listener)` | A session that stays open between statements (`sql-console.md` §2, §3): the mode of its transactions, whether changes are not committed, whether a statement waits for its answer, and its end. |
| `HttpClient` | `request({ method, path, headers?, body?, signal?, timeout? })` | Sends one request to the server of the client and returns `status`, `headers` (names in lower case) and `body` as bytes. Every status is a result, also 4xx and 5xx. Only a request without a response rejects. |

A refused statement rejects with a `SqlError`: the `code` of the database (§5) and its message. A connection problem without such a code rejects with the error of the driver.

### 1.1 HTTP client

`createHttpClient({ url, user, password, ca?, validateCertificate?, certificateHost? })`:

- `url` is `http:` or `https:` with an optional base path. User and password in the URL are rejected, since URLs end up in messages.
- The credentials go into the `Authorization` header (basic authentication).
- A certificate is validated with `https:`, unless `validateCertificate` is `false`. `ca` adds a certificate authority in PEM format. `certificateHost` is the host name that the certificate has to hold.
- `path` starts with one `/`, and the request always goes to the host of `url`.
- Redirects are not followed, so that credentials never reach another address.
- A request ends after 30 seconds without data from the server, or after its own `timeout`.

### 1.2 SQL driver

> Source: hdb@2.31.1 (npm): README.md § Calling Stored Procedures, § Different Representations of Query Results

| Statement | Call of `hdb` | Result |
| :--- | :--- | :--- |
| without parameters | `client.exec(sql, cb)` | `cb(err, rows)` |
| with parameters | `client.prepare(sql, cb)`, `statement.exec(values, cb)`, `statement.drop()` | `cb(err, rows)` |
| `CALL` | prepared, as above | `cb(err, scalars, table1, table2, ...)`; `scalars` is `{}` when there are none |

A prepared statement is dropped after its use, also after an error. With several rows of parameters, `values` is an array of arrays, and all rows go to the server in one request. `close()` ends the socket at once while a statement waits for its answer, which then fails. The driver has to get an error for that: without one, its `destroy()` never calls back. When a session ends by itself, everything that waits for an answer in it fails with `Connection closed`, or with the error of the network: the driver alone forgets requests that it took from its queue at that moment, and throws outside of any call when it is packing the rows of a batch. The extension ships the driver with its dependencies and their licenses. `src/connectivity/hdb-driver.ts` is the only file that loads it, when the first connection opens.

---

## 2. Database

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "M_DATABASE System View" § Structure
> Source: SAP HANA Cloud, SAP HANA Database SQL Reference Guide, "M_DATABASE System View" § Structure, § Permissions

**Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

```sql
SELECT SYSTEM_ID, DATABASE_NAME, VERSION FROM SYS.M_DATABASE
```

| Column | Type on Platform | Type on Cloud | Used as |
| :--- | :--- | :--- | :--- |
| `SYSTEM_ID` | `VARCHAR(3)` | `NVARCHAR(3)` | `systemId` |
| `DATABASE_NAME` | `NVARCHAR(256)` | `NVARCHAR(256)` | `databaseName` |
| `VERSION` | `VARCHAR(32)` | `NVARCHAR(32)` | `version`: major, minor, patch and build, separated by dots |

`HOST` is not read: no feature needs it, and it names a machine of the user. A result without a row is an error.

---

## 3. SAP HANA REST Info API

> Source: SAP HANA Developer Guide, "SAP HANA REST Info API"
> Source: SAP HANA REST API Reference, "Info API", "Orion-based API to HANA" § X-CSRF-Token
> Source: SAP HANA Security Guide for SAP HANA Platform, "HANA_DT_BASE" § Roles

**Platforms:** `[XSC]`

```text
GET /sap/hana/xs/dt/base/info
Orion-Version: 1.0
```

The response is a JSON object. These keys are read:

| Key | Type | Used as |
| :--- | :--- | :--- |
| `DeliveryUnit.name` | `String` | Has to be `HANA_DT_BASE` |
| `DeliveryUnit.version`, `.version_sp`, `.version_patch` | `String` | `version`, joined with dots |
| `Commands` | `String[]` | `commands`: the paths of the APIs that the system has |

A request that changes something also needs an `X-CSRF-Token`, which this one can fetch (`xsc-repository.md` §1).

**Failures** (`RestError.reason`):

| Response | Reason | Meaning |
| :--- | :--- | :--- |
| 401, a redirect (3xx), or a header `x-sap-login-page` | `login` | The server asks for a login: the credentials are wrong, or it does not accept basic authentication |
| 403 | `privilege` | The server refuses the user |
| 404 | `missing` | The system has no delivery unit `HANA_DT_BASE`, or the address leads to another database |
| any other status, or a body that is not the JSON above | `response` | Something else answered |

The guides document the header `x-sap-login-page` and the role `sap.hana.xs.dt.base::restapi`, but no status for a missing login or role. SAP HANA 2.0 SPS 08 (2.00.089.06) with `HANA_DT_BASE` 1.3.27 answers:

| Request | Response |
| :--- | :--- |
| Basic authentication with a valid user | 200 |
| No login, an unknown user or a wrong password | 303 to `/sap/hana/xs/formLogin/login.html`, so `login` |
| A valid user without the role | 200 with the full answer |

So a success of the Info API shows that the login works, and nothing about privileges. The File API does not ask for the role either: `REPO.READ` on a package is enough to list it, and a user without any package privilege gets 404 for the root. 401 and 403 are read by their general meaning in HTTP.

---

## 4. HDI Container API

> Source: SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "STATUS", "The HDI Container API", "The SQL API for SAP HANA Deployment Infrastructure (HDI)" § Return Codes, § Messages
> Source: SAP HANA Cloud, SAP HANA Database Deployment Infrastructure (HDI) Reference, "STATUS"

**Platforms:** `[XSA]` `[HDI]` `[CLOUD]`

`STATUS` lists the files whose work version differs from the deployed one. It changes nothing, so it is the call that shows whether a user can work with a container.

```sql
CALL "<container>#DI"."STATUS"(_SYS_DI.T_NO_FILESFOLDERS, _SYS_DI.T_NO_PARAMETERS, ?, ?, ?, ?)
```

The container name is a delimited identifier: a `"` in it is doubled.

| `OUT` parameter | Type | Position |
| :--- | :--- | :--- |
| `RETURN_CODE` | `INT` | `output` |
| `REQUEST_ID` | `BIGINT` | `output`, read as text: a value can be larger than a safe integer |
| `MESSAGES` | `_SYS_DI.TT_MESSAGES` | `tables[0]` |
| `RESULT` | `_SYS_DI.TT_FILESFOLDERS_STATUS` | `tables[1]` |

| `RETURN_CODE` | Meaning |
| ---: | :--- |
| 0 | Success |
| 1 | The messages hold warnings |
| -1 | The messages hold errors |
| -2 | Failure without messages: a problem of the database |

A negative return code rejects with an `HdiError` that has the return code, the request ID and the messages.

| Table | Columns read |
| :--- | :--- |
| `TT_MESSAGES` | `LEVEL`, `TYPE`, `SEVERITY`, `MESSAGE_CODE`, `MESSAGE`, `PATH`, `LOCATION` (`<line>:<column>`) |
| `TT_FILESFOLDERS_STATUS` | `PATH`, `STATUS`: `A` added, `M` modified, `D` deleted |

The calls that deploy files are in [hdi-deployment.md](hdi-deployment.md).

**Privileges:** the ones in `_SYS_DI.T_DEFAULT_CONTAINER_USER_PRIVILEGES`, which a container administrator grants with `GRANT_CONTAINER_API_PRIVILEGES`.

> Source: SAP HANA Deployment Infrastructure (HDI) Reference for SAP HANA Platform, "Grant Access to the SAP HDI Container Content-Development API"

---

## 5. Error codes of the database

> Source: SAP HANA Troubleshooting and Performance Analysis Guide, "SQL Error Reference"

| Code | Name | Meaning here |
| ---: | :--- | :--- |
| 10 | `ERR_AUTHENTICATION_FAILED` | Wrong user or password |
| 258 | `ERR_SQL_INSUFF_PRIV` | A privilege is missing |
| 328 | `ERR_SQL_INV_FUNC_PROC` | The procedure does not exist |
| 362 | `ERR_SQL_INV_SCHEMA` | The schema does not exist, or the user may not access it |
| 397 | `ERR_SQL_INV_OBJ_NAME` | The object does not exist |
| 414 | `ERR_SQL_ALTER_PASSWORD_NEEDED` | The user has to change the password first |

The codes that end the opening of a connection are in [connections.md](connections.md) §3.4.

---

## 6. Live tests

`npm run test:live` runs the readers against a system. It is not part of `npm test`, and CI does not run it.

- The connection comes from environment variables, or from the file `.env.live` in the root of the repository, which Git ignores (Node.js 20.12 or later). A variable of the environment wins over the file.
- **A test whose variables are missing is skipped.** An empty value counts as missing.
- **Each user logs in once per interface.** The tests of one user share the connection, and after a failed login the others fail with the same error. Repeated failures would lock the user.
- **The tests only read, except for those of the repository, the catalog, the deployment to the HDI container and the probes.** The first create a package with a random name in `HANA_TEST_XSC_PACKAGE`, one of them with a table and a view in the schema of the user, and delete it at the end. The test of the change lists leaves an empty open list. The deployment uses a module folder with a random name, and undeploys and deletes its files at the end. The test of the catalog creates objects with a random prefix in the schema of the developer, and drops them at the end. That of the editor does the same, and also creates a table with the name of a public synonym, when the schema has none. The probes create objects in the schema of the developer in the container and in the package of the repository, and remove them at the end (§6.1, §6.2). The tests print the versions that they find, and never a password. The error of a connection that cannot be opened names the address.

| Variable | Needed for | Meaning |
| :--- | :--- | :--- |
| `HANA_TEST_HOST`, `HANA_TEST_PORT` | SQL, HDI | Address of the SQL port of the database |
| `HANA_TEST_USER`, `HANA_TEST_PASSWORD` | SQL, REST, HDI | The developer |
| `HANA_TEST_TLS` | | `false` turns TLS off, for a tunnel that is encrypted itself. Any other value, or none, leaves it on |
| `HANA_TEST_CA` | | Path of a PEM file with a certificate authority, for SQL and HTTPS |
| `HANA_TEST_XSC_URL` | REST | Address of the XS Classic server |
| `HANA_TEST_XSC_USER`, `HANA_TEST_XSC_PASSWORD` | | Another user for the REST API |
| `HANA_TEST_XSC_PACKAGE` | Repository | A package in which the user may create, edit and activate native packages and files |
| `HANA_TEST_HDI_CONTAINER` | HDI | Name of the container. The deployment needs its build plug-ins (`CONFIGURE_LIBRARIES`) |
| `HANA_TEST_HDI_USER`, `HANA_TEST_HDI_PASSWORD` | | Another user for the container |
| `HANA_TEST_HDI_APP_USER`, `HANA_TEST_HDI_APP_PASSWORD` | Service binding | The application user of the container, with the default privileges for its schema and none for its API |
| `HANA_TEST_PROBES` | Probes | `true` runs them (§6.1). The probes of the container also need its user and its application user |
| `HANA_TEST_NOPRIV_USER`, `HANA_TEST_NOPRIV_PASSWORD` | Missing privileges | A user without the role and the privileges |

A user of the REST API or of the container counts only together with its password. One without the other is an error, so that a password is never tried with the wrong user.

| Test | Expects |
| :--- | :--- |
| Database | One row with a version (§2) |
| REST Info API | `HANA_DT_BASE`, a version, and the path of the Info API among the commands (§3) |
| HDI container | A return code of 0 or 1 (§4) |
| Service binding | A `default-env.json` that is written by hand opens a session for each of its two users. The application user has the schema as its current one and gets error 258 from `STATUS`; the other one gets its answer (`service-bindings.md` §3) |
| Catalog | The queries and the mapping of [catalog.md](catalog.md) on objects of every kind, their definitions, what a user without privileges sees, and the statements of [editor-catalog.md](editor-catalog.md) §3 with the same result |
| Database diagram | The nodes and lines of tables, views and routines in a schema and around one object, a static `EXEC`, the columns of a line, and a procedure whose text the user may not see ([catalog-diagram.md](catalog-diagram.md)) |
| Editor | What names stand for (`editor-catalog.md` §2): the current schema, a synonym, a public synonym, a flexible table |
| Running SQL | The statements, values and results of [run-sql.md](run-sql.md): values of the main types from placeholders, the rest of a large value, the first page of a million rows, the places of errors, and a cancelled statement that ends in the database |
| Data preview | The queries of [data-preview.md](data-preview.md) on a table with a column of each type: every comparison and order that the filter offers, the literals, `LIKE` with its escape character, the types without an order. The parameters of an SQL view, the missing privilege and the missing object |
| Data export | All rows of a view with an input parameter and large values, more than the grid keeps, without keeping one ([data-export.md](data-export.md) §3). The missing privilege. The count in a session of its own while rows arrive, and its end after a time (§3.1) |
| Data import | A table with a column of each type gets the rows back that an export wrote ([data-import.md](data-import.md)). A key that is there already, a text with too many bytes, a cancelled import and a missing privilege leave the table as it was, and the first two name the lines. Rows with the same key are replaced. So does a connection that is cut during a batch, before the `COMMIT` or while its answer is on the way, and a lock that another session holds for too long |
| Masked columns | A developer, a user without `UNMASKED`, and then with it, on a table, on views with masks of their own and below them, and through a synonym ([catalog.md](catalog.md) §6). An import that replaces rows keeps the values of a masked column that is left out |
| SQL consoles | The sessions and transactions of [sql-console.md](sql-console.md): temporary tables, variables and the schema stay for the next run, two consoles share nothing, the database ends a session, uncommitted changes, and a cancelled statement that leaves the session |
| Debugger | A call of a console stops in a procedure of a file, steps into another one, and shows its variables and the rows of a table variable. The missing privilege for the sessions of another user ([sqlscript-debugger.md](sqlscript-debugger.md)) |
| Plans | The requests of [query-plan.md](query-plan.md) in a session of their own and in a console: queries with variables, statements that write, cross products in two engines, the place of an error. Nothing is executed, changes that are not committed stay, a transaction with the isolation level `REPEATABLE READ` goes on, and no row is left in the tables for plans. For each case, `HANA-PERF-023` with the columns and keys of the catalog is compared with the cross products of the plan |
| Deployment to the HDI container | Files are deployed, and skipped when they did not change. Errors have the positions of `hdi-deployment.md` §5.2, also in a dependent file. The plan of an undeployment has the dependent files and the objects. Skipped without a user of the container |
| Changed files on the HDI container | A simulated make finds the errors, also of a dependent file, and changes nothing. A removed and a new table with the view between them go in one make. The hashes of the deployed files are those of the bytes (`git-changes.md` §3.1, §4.2, §5.1) |
| Repository | Packages, names, content, versions, activation with several errors, and an expired session, as in `xsc-repository.md` |
| Packages | A selection of packages and files, and a list that ends below packages that the user may not read, as in `xsc-repository.md` §3.2 and §9.6 |
| Files of the workspace | Check, activation, deletion and the positions of errors, an inactive version that is used up or too old, and an error in a dependent object, as in `xsc-repository.md` §3.4, §3.5 and §8 |
| Changed files in the repository | A removed and a new table with the view between them go in one activation, and a deletion that breaks a view changes nothing (`git-changes.md` §4.1) |
| OData services | Only the orders of the blocks that `xsodata.md` §5.1 calls valid are activated, and keywords only in the letter case of its §3. `hints`, `limits`, `etag` the other words that §3.2 excludes, and the clauses that §5.2 gives to `[XSA]` are syntax errors. `concurrencytoken` is refused with a generated key only (§5.3) |
| Change lists | The rules of `xsc-repository.md` §4. Skipped while change tracking is off |
| Repository without privileges | `not-found` for the root, and the name of the missing privilege for a package that cannot be created |
| REST Info API with an unknown user | `login` (§3). The user name does not exist, so no user can be locked |
| REST Info API without the role | The same answer as for the developer (§3) |
| HDI container without privileges | A `SqlError` |
| Probes | The answers of §6.1 and §6.2 |

### 6.1 Probes

A probe answers a question that the guides leave open, or answer in two ways. `test/live/sql-probes.ts` holds them: the question, the section of the spec that states the answer, and statements with the answer of SAP HANA 2.0 SPS 08 (2.00.089.06) `[XSC]` `[XSA]` `[HDI]`. An answer is an error code, the rows of a query, or that the statement works.

- **How a question becomes a probe:** the smallest statement that needs the answer. A conversion is an assignment in a `DO` block, an `INSERT ... SELECT` and a `CAST`. The type of an expression is that of the column which `CREATE TABLE ... AS` makes of it, read from `SYS.TABLE_COLUMNS`. The error code tells a conversion that does not exist (266, 1291) from a value that does not fit (303, 314, 339, 359).
- **The conversion table** `confirmedTables` of `type-conversions.json` (`SPEC_RULES.md` §C.5) is a probe of its own: each cell is asked again. So is `confirmedComparisons`, for each pair of types in a condition of a query and of SQLScript.
- **On request only:** a probe creates objects, so it runs only with `HANA_TEST_PROBES=true`, and never on a connection of the extension.
- **CDS and calculation views** need a deployment. `test/live/hdi-probes.ts` holds these probes: files, and the queries or the errors of the deployment that answer the question. A probe deploys its files to the container in a module folder with a random name, and a namespace of its own. The queries run as the application user. At the end the test undeploys and deletes the files. The answers are those of `[HDI]`; where a spec names `[XSC]` for one of them, it was asked by hand in the repository.
- **In the schema of the developer**, which needs no further privilege. The names of the objects start with a random prefix. At the end, also after a failure, the test drops the objects with that prefix and no others. This holds for the probes of `sql-probes.ts`.
- **A failed probe is a finding:** the system answers otherwise than the release above. Record the answer with its release in the section that the test names.
- `query` gives no rows of a `DO` block: the driver returns its result sets after an object with the scalar outputs, as for a `CALL`. A probe that needs a value from one writes it to a table of its own.

### 6.2 Probes of the repository

`test/live/repository-probes.ts` asks what the repository of XS Classic activates `[XSC]`, for file formats that the guides do not print: the XML of `.procedure`, the JSON of `.hdbviewcache`, the schema of `.textminingconfig`, and which suffixes are stored with any content. They also ask how `_SYS_BI` describes the input parameters and variables of a calculation view, and which queries an analytic view refuses (`data-preview.md` §2, §3). They need `HANA_TEST_PROBES=true`, a user of the REST API and `HANA_TEST_XSC_PACKAGE`.

- Each probe has a package with a random name, which the test deletes at the end with everything in it.
- Its files are activated one after the other. Then the test tries those that have to fail, each alone: one of the errors has the expected code. An error may bring others along, such as the SQL error behind it.
- The queries run as the developer after that. They show what the activation created.
- **To ask for the format of a suffix**, activate a file with nonsense under it first. If that works, the repository has no check for the suffix, and its errors cannot tell the format.

## 7. Stand-ins

`test/helpers/live-stand-ins.ts` replaces the two interfaces of §1. Their responses are written for this project: made-up names and versions, and no text, host or user of a real system.

- `standInSql(replies)` answers a statement with the first reply whose pattern fits: rows, the result of a call, or an error. A statement without a reply fails the test.
- `standInHttp(replies)` does the same by method and path.
- Both keep what they were asked for, so that a test can check it.

`test/helpers/catalog-stand-in.ts` is a catalog in memory. It evaluates the conditions, the order and the limit of the queries in `catalog.md` and `editor-catalog.md`.

`test/helpers/hdi-stand-in.ts` is a container with files, objects and makes. A test sets what the next make answers, and whether another one runs. It implements the calls and views of `hdi-deployment.md` §1.

`test/helpers/hdb-client.ts` is the client of the driver on top of these: it also answers the statements that the user runs, with open results, and takes batches of rows. The host tests and the scenes of `scripts/demo` put it into the extension. `test/helpers/repository-server.ts` is a server on this computer for the REST API of `xsc-repository.md`.
