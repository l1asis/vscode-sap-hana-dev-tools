# Connections to SAP HANA Databases (`connections.md`)

**Status:** Active
**Target Platforms:** `[XSC]`, `[XSA]`, `[HDI]`, `[CLOUD]`
**Implementation:** `src/connectivity/connection-settings.ts` (settings), `src/connectivity/credential-store.ts` (secrets), `src/connectivity/hdb-driver.ts` (driver), `src/connectivity/open-connection.ts` (opening a session), `src/connectivity/connection-error.ts` (failures), `src/connectivity/connection-choice.ts` (connection of an editor), `src/connectivity/vscode-connections.ts` and `src/connectivity/vscode-connection-form.ts` (commands, status bar, form), `src/connectivity/connection-node.ts` and `src/connectivity/vscode-connection-view.ts` (view), `src/connectivity/studio-landscape.ts` and `src/connectivity/vscode-connection-import.ts` (import). Connections of service bindings: [service-bindings.md](service-bindings.md)
**Tests:** `test/connections.test.ts`, `test/hdb-driver.test.ts`, `test/studio-landscape.test.ts`, `test/host/connections.test.ts`, `test/host/connections-view.test.ts`, `test/host/connections-import.test.ts`. The live tests of `live-access.md` §6 open their sessions with the same driver file.

The interfaces that the features use (`SqlConnection`, `SqlError`) are in `live-access.md` §1.

---

## 1. Settings

**Platforms:** `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`

`hanasql.connections` is an array of objects. It counts in the user settings and in the workspace settings, and both lists add up.

| Key | Type | Required | Value |
| :--- | :--- | :---: | :--- |
| `name` | `String` | yes | Unique in its list, not empty |
| `host` | `String` | yes | Host name or IP address, without a port |
| `port` | `Integer` | one of the two | SQL port, `1` to `65535` |
| `instanceNumber` | `String` | one of the two | Two digits, `"00"` to `"99"` (§1.1) |
| `database` | `String` | no | Tenant database (§1.1). `[XSC]` `[XSA]` `[HDI]`, not `[CLOUD]` |
| `user` | `String` | yes | Database user, sent as written |
| `schema` | `String` | no | Current schema of the session (§3.3) |
| `role` | `Enum` | yes | `development`, `test` or `productive` |
| `tls` | `Object` | no | §3.1 |
| `proxy` | `Object` | no | §3.2 |
| `xsClassic` | `Object` | no | §1.2. `[XSC]` |
| `hdi` | `Object` | no | §1.3. `[XSA]` `[HDI]` `[CLOUD]` |
| `binding` | `Object` | no | §1.4. Instead of `host`, the port and `user`. `[XSA]` `[HDI]` `[CLOUD]` |

- `role` has no default: a system without a role could be a productive one.
- An entry that breaks a rule is not used. The list of connections shows it with the reason and leads to the settings.
- Unknown keys are ignored and kept when the extension writes the list. The JSON schema of the setting marks them, so a `password` is marked as well.
- A connection of the workspace hides the one of the user with the same name.
- **Untrusted workspaces:** the list of the workspace is ignored, and no connection is opened.

`hanasql.defaultConnection` is the name of the connection for files without a choice of their own (§5).

### 1.1 Ports

> Source: SAP HANA Client Interface Programming Reference, "How to Use the Client Interfaces with SAP HANA Platform", "Using the Client Interfaces with SAP HANA Cloud", "ADO.NET Connection Properties"

`<nn>` is the instance number.

| Settings | Port | Leads to |
| :--- | :--- | :--- |
| `instanceNumber` with `database` | `3<nn>13` | The system database, which names the address of the tenant database |
| `instanceNumber` alone | `3<nn>15` | The first tenant database, or the database of a system without tenants |
| `port` with `database` | `port` | The named database. The client checks the name, and is led on from a system database |
| `port` alone | `port` | The database at this port |

SAP HANA Cloud uses port 443. A database name can make a connection to SAP HANA Cloud fail.

### 1.2 XS Classic

> Source: SAP HANA Administration Guide for SAP HANA Platform, "Configure HTTP(S) Access to Tenant Databases via SAP HANA XS Classic"

**Platforms:** `[XSC]`

The object says that the connection also leads to the XS Classic repository ([xsc-repository.md](xsc-repository.md)). An empty one takes every default.

| Key of `xsClassic` | Type | Default |
| :--- | :--- | :--- |
| `url` | `String` | `https://<host>:43<nn>` |
| `user` | `String` | `user` of the connection, with the same password |
| `activateOnSave` | `Boolean` | `false`. `true` activates files in the repository when they are saved (`xsc-repository.md` §8.6) |

- `<nn>` is `instanceNumber`, or the digits of a `port` of the form `3<nn><xx>`. With any other port, `url` is required.
- `url` starts with `https://` or `http://`, and can have a path. A user, password, query or fragment in it is an error.
- **A tenant database has a host name of its own** for HTTP, which an administrator sets. The host name of the system leads to the system database, so the default fits only when both are the same.
- The certificate is checked with `validateCertificate` and `caFile` of `tls`. `certificateHost` counts only when `url` has the `host` of the connection.
- The `proxy` of the connection does not count. The requests follow the proxy settings of VS Code.
- The form asks before it takes an `http://` address. The places that show weak TLS (§3.1) show it too.

### 1.3 HDI container

**Platforms:** `[XSA]` `[HDI]` `[CLOUD]`

| Key of `hdi` | Type | Required | Value |
| :--- | :--- | :---: | :--- |
| `container` | `String` | yes | Name of the container, which is the name of its schema |
| `user` | `String` | no | The user for the container API, with a password of its own. The default is `user` of the connection, with the same password |

### 1.4 Service binding

**Platforms:** `[XSA]` `[HDI]` `[CLOUD]`

`binding` names a service in a file, which has the address, the users and their passwords. Its keys and rules are in [service-bindings.md](service-bindings.md) §4.

---

## 2. Secrets

- Passwords are kept in the `SecretStorage` of VS Code only: the password of the user, the one of the proxy, and the ones of another user for XS Classic and for the HDI container. Those of a service binding stay in its file (`service-bindings.md` §4). Settings, logs, messages and the state of the workspace never hold one.
- All of them are in one secret, `hanasql.connections`, a JSON object. `SecretStorage` has no list of its keys in every supported version of VS Code, and passwords of deleted connections have to be found. When changes follow each other within milliseconds, `SecretStorage` can give the value before the last change for a moment. The extension therefore uses its own last value for two seconds after a change.
- **A password belongs to an address, not to a name.** Its key is made of the host, port, instance number, database, user, all TLS and proxy options, the address and user of XS Classic, and another user for the HDI container. A workspace that defines a connection with a known name but another host, another proxy or without certificate validation does not get the password.
- A password that was typed for a login is stored after the login succeeded, or when the form is saved (§4).
- **After a refused login (`credentials` and `password-change`, §3.4) the stored password is deleted.** The next login asks for it, so a wrong password is never sent again without the user. The same holds for the password of the proxy (`proxy-login`) and of another user for XS Classic (`xsc-login`) or for the HDI container.

| Event | Effect on the password |
| :--- | :--- |
| **Remove Connection** | Deleted, unless another connection has the same key |
| Address, database or user changed in the form | Asked for again |
| TLS, proxy or XS Classic options changed in the form | Moved to the new key |
| Entry deleted or changed in `settings.json` by hand | Deleted at the next start of the extension |

Each password carries the place of its connection: the user settings of this computer or remote host, or one workspace. The cleanup at the start looks at the places that the window can see, and does nothing in an untrusted workspace.

---

## 3. Opening a session

> Source: hdb@2.31.1 (npm): README.md § Establish a database connection, § Encrypted network communication, § Proxy Support, § Setting Session-Specific Client Information
> Source: hdb@2.31.1 (npm): lib/protocol/tcp.js, lib/protocol/ConnectionManager.js, lib/protocol/Proxy.js

The driver is loaded when the first connection opens, never at activation.

- **One login per attempt.** Nothing is repeated without the user.
- **Time limit:** 30 seconds from the start to the end of the first statement (§3.3). The driver limits only the first reply of the server, to 15 seconds here (`initializationTimeout`): its default of 5 seconds is too short for a busy network, and 30 would hide that a port gives no answer (§3.3). An `AbortSignal` in the options of the driver reaches the socket and closes it. A login that ends after the limit all the same, through a proxy, is closed at once.
- **No tracing:** `dynatrace` and `openTelemetry` are `false`. The driver writes requests to a file when `HDB_TRACE` is set while it loads; the variable is hidden from it.

### 3.1 TLS

> Source: SAP HANA Client Interface Programming Reference, "Server Certificate Authentication", "ADO.NET Connection Properties"

| Key of `tls` | Type | Default | Option of `hdb` |
| :--- | :--- | :--- | :--- |
| `enabled` | `Boolean` | `true` | `useTLS` |
| `validateCertificate` | `Boolean` | `true` | `rejectUnauthorized` |
| `caFile` | `String` | none | `ca`, with `sslUseDefaultTrustStore`: the file adds to the authorities that Node.js trusts |
| `ca` | `String` | none | The same with the text of the certificate, from a service key. Not together with `caFile` |
| `certificateHost` | `String` | `host` | `servername`: the host name that the certificate has to hold, for a tunnel |

- `caFile` is an absolute path or starts with `~/`, and holds at least one certificate in PEM format.
- Without `caFile` and `ca`, the authorities are those of Node.js, and those of the operating system when VS Code adds them.
- The driver always uses TLS on port 443. `enabled: false` with this port is an error of the settings.
- The form asks before `enabled` or `validateCertificate` is turned off. The status bar, its tooltip, the list of connections, the view (§6) and the result of a test show that it is off.

### 3.2 Proxy

> Source: SAP HANA Client Interface Programming Reference, "Implement HTTP Proxy Client Connections"

| Key of `proxy` | Type | Required | Option of `hdb` |
| :--- | :--- | :---: | :--- |
| `type` | `Enum`: `http`, `socks5` | yes | `proxyHttp` |
| `host` | `String` | yes | `proxyHostname` |
| `port` | `Integer` | yes | `proxyPort` |
| `user` | `String` | no | `proxyUserName`; with it, a password is asked for (`proxyPassword`) |

`useTLS` is always given, since `proxyHttp` changes its default. The proxy settings of VS Code are not read.

### 3.3 Session settings

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SET SCHEMA Statement (Session Management)", "Session Variables"
> Source: SAP HANA Security Guide for SAP HANA Platform, "Password Policy Configuration Options"

| Setting | How |
| :--- | :--- |
| `APPLICATION` | Session variable with the name of the extension, so that administrators can tell its sessions |
| Current schema | `SET SCHEMA "<schema>"` as the first statement |

The first statement is part of opening a connection: `SET SCHEMA`, or `SELECT * FROM SYS.DUMMY` without a schema. A user who has to change the password can log in, and only the statements after it fail (code 414).

As every client does, the driver also sends the name of the operating system user and of the computer to the database.

### 3.4 Failures

> Source: SAP HANA SQL Reference Guide for SAP HANA Platform, "SQL Error Codes"
> Source: SAP HANA Troubleshooting and Performance Analysis Guide, "SQL Error Reference"
> Source: hdb@2.31.1 (npm): lib/protocol/ConnectionManager.js, lib/protocol/PhysicalConnection.js, lib/protocol/common/ProxyConstants.js

A failure is a `ConnectionError` with a `kind`. Its message says what happened and what to do. The text of the driver goes to the output channel **SAP HANA SQL**.

| Kind | Recognized by | What the message advises |
| :--- | :--- | :--- |
| `credentials` | 10 | Enter the password again, or correct the file of the service binding; more failures lock the user |
| `password-change` | 414 | Change the password in another tool with `ALTER USER`, then enter the new one |
| `deactivated` | 415 | Ask an administrator |
| `locked` | 416 | Wait or ask an administrator, and don't try again before |
| `client-refused` | 663 | Ask an administrator |
| `database` | 488, or the text `general error: database '<name>' not connected` | Check the name of the tenant database |
| `schema` | 362 of the first statement | Check the default schema |
| `tls-required` | 4321 | Turn TLS on |
| `tls-unsupported` | The TLS handshake fails before the certificate | Check the port, or turn TLS off for a server without it |
| `certificate-untrusted` | Self-signed certificate, or an unknown issuer | Name the certificate authority in `caFile` |
| `certificate-expired` | Certificate expired or not valid yet | Renew the certificate; check the clock |
| `certificate-host` | The names in the certificate don't fit | Check the host, or name the one of the certificate in `certificateHost` |
| `unknown-host` | `ENOTFOUND`, `EAI_AGAIN` | Check the name; a VPN may be missing |
| `unreachable` | `ECONNREFUSED`, `EHOSTUNREACH`, `ENETUNREACH`, `ETIMEDOUT`, `ECONNRESET`, or no text | Check host, port and network |
| `no-answer` | `EHDBTIMEOUT`, `EHDBINIT`, `EHDBCLOSE` | Check that the port is the SQL port, and TLS |
| `timeout` | The time limit of §3 | Check host, port and network |
| `proxy` | `ERR_NETWORK_PROXY_*` | Check the proxy |
| `proxy-login` | `ERR_NETWORK_PROXY_AUTH_USERPASS_REJECT`, HTTP status 407 | Enter the password of the proxy again |
| `settings` | The file of `caFile` can't be read or has no certificate | Correct the setting |
| `hdi-container` | The login works, and `STATUS` of the container (`live-access.md` §4) fails | Check the name of the container and the privileges for its API |
| `other` | Anything else | The text of the driver or the database |

- The driver puts the errors of opening a socket into one text, `Could not connect to any host: [ <host>:<port> - <message> ]`, and drops their codes. They are recognized by the system error code or the wording in `<message>`. Node.js and VS Code use different TLS libraries: both write the reasons of a certificate in the same words, apart from a hyphen in "self-signed".
- SAP HANA 2.0 SPS 08 (2.00.089.06) answers an unknown tenant database before the login, on the port of the system database and of a tenant. The driver puts that answer into the same text, without a code. A tenant that exists but is stopped does not give this answer: the connection is reset or times out.
- When a host name has several addresses and all of them fail, Node.js gives an error with an empty message.
- The system database can lead to an address of a tenant database that this computer does not reach, for example through a tunnel. The text of the driver then holds that address instead of the one in the settings. `unknown-host` and `unreachable` name it, and advise a VPN or the SQL port of the tenant database without `database`.
- With a proxy, `unknown-host` and `unreachable` name the proxy: only its address is resolved and connected here.
- A code of the database wins over the wording.

### 3.5 XS Classic

`openRepository` opens a session of the REST API (`xsc-repository.md` §1) with one login. Its failures are `ConnectionError`s too:

| Kind | Recognized by | What the message advises |
| :--- | :--- | :--- |
| `xsc-login` | `login` | Enter the password again, for another user. For the user of the connection: check the address, which can lead to another database, and whether the server accepts basic authentication |
| `xsc-missing` | `missing` | Check the address, and whether the delivery unit `HANA_DT_BASE` is installed |
| `xsc-response` | `response`, `privilege`, `refused` | Check the address. For `privilege`, the message of the `RestError` |
| those of §3.4 | The errors of Node.js, by code or wording | The same, for the address of XS Classic |

The password of the connection is **not** deleted after `xsc-login`: the database may accept it.

The commands of the repository (`xsc-repository.md` §8, §9) and the nodes with its packages use one session for each key of §2. Those that need it at the same time share one login. It is given up when the login is refused, or when no connection has the key any more.

---

## 4. Commands

| Command | Title | Does |
| :--- | :--- | :--- |
| `hanasql.addConnection` | SAP HANA: Add Connection… | Asks for host, port or instance number, user, password, role and name, then shows the form |
| `hanasql.addConnectionFromBinding` | SAP HANA: Add Connection from Service Binding… | Adds a connection from a service binding or a service key (`service-bindings.md` §6) |
| `hanasql.importConnections` | SAP HANA: Import Connections… | Adds the systems of an export of SAP HANA studio (§7) |
| `hanasql.editConnection` | SAP HANA: Edit Connection… | Shows the form |
| `hanasql.removeConnection` | SAP HANA: Remove Connection… | Asks, then removes the entry and its password |
| `hanasql.testConnection` | SAP HANA: Test Connection… | Opens a session, reads the version (`live-access.md` §2) and closes it. With `hdi`, a session of the user of the container calls `STATUS`. With `xsClassic`, it then opens the repository (§3.5). Apart from the container, this shows that the login works, and nothing about privileges |
| `hanasql.selectConnection` | SAP HANA: Select Connection for This File… | Chooses the connection of the editor (§5), also a new one, or clears the choice. With a stored password, the catalog of the connection opens for the editor (`editor-catalog.md` §4.1) |
| `hanasql.copyConnectionAddress` | SAP HANA: Copy Connection Address | Copies the address (§6.2) |

- The form is a list of the options with their values. It saves only with **Save**; leaving it with changes asks first.
- The port prompt takes two digits as an instance number and more as a port. A host can be pasted with its port (`host:port`, `[<IPv6>]:port`).
- A new connection goes into the user settings, or into those of the workspace when the form says so. A changed one stays where it is.
- The test of the form uses the values in it, saved or not. A password that was typed for it goes into the form and is stored with **Save**.

---

## 5. Connection of an editor

| Order | Source |
| ---: | :--- |
| 1 | The choice for the file, kept in the state of the workspace |
| 2 | `hanasql.defaultConnection`, which a folder can set |
| 3 | None |

A choice whose connection is gone counts as no connection, **not** as the default, which could be another system. Renaming a connection in the form changes the choices of this workspace. The choice of an unsaved document ends when it closes. An SQL console has the connection that it was opened for, and no other (`sql-console.md` §1).

**Status bar:** shown for an editor with a language of the extension while there is at least one connection.

| Connection | Text | Background |
| :--- | :--- | :--- |
| None | `Select Connection` | |
| `development`, `test` | `<name>` | |
| `productive` | `<name> (productive)` | `statusBarItem.errorBackground` |

An open lock follows the name when TLS or the validation of the certificate is off. The tooltip has the user, address, role and TLS state, and whether the connection is the choice of the file or the default, and whether the editor uses its catalog (`editor-catalog.md` §4.1). A click runs `hanasql.selectConnection`.

The item shows which connection a feature will use. It does not mean that a session is open.

---

## 6. View

The container **SAP HANA** in the activity bar has the view **Connections** (`hanasql.connections`). It shows the same entries as the lists of the commands (§1), also in an untrusted workspace, and reads nothing but the settings and the files of service bindings.

### 6.1 Nodes

| Node | Shown | `contextValue` |
| :--- | :--- | :--- |
| Place: **Workspace Settings**, **User Settings** | Once the workspace has an entry; the places without entries are left out. Expanded | `place` |
| Connection | Below its place, or at the top while only the user has entries | `connection` |
| Entry that breaks a rule of §1 | At its position in the list | `invalidConnection` |

The order is the one of the settings, with the workspace first. The list follows every change of `hanasql.connections`, of the files of service bindings, and of the trust of the workspace.

| Connection | Icon | Color | Description after the name |
| :--- | :--- | :--- | :--- |
| `development`, `test` | `database` | | `<role> · <address>` |
| `productive` | `database` | `errorForeground` | `productive · <address>` |
| Weak TLS (§3.1) | `unlock` | `list.warningForeground`, or the one of `productive` | `<role> · <warning> · <address>` |
| Breaks a rule | `warning` | `list.warningForeground` | `not valid: <reason>` |

- No state is told by the color alone.
- The tooltip has the lines of the status bar (§5) without the last one.
- The label for screen readers has the name, the role, the warning, the user and the address.
- Without an entry, the view says what a connection is for, with buttons for `hanasql.addConnection`, `hanasql.addConnectionFromBinding` and `hanasql.importConnections`. The text depends on the setting too, so it does not appear for a moment while the extension starts.

### 6.2 Actions

| Action | Command | Where |
| :--- | :--- | :--- |
| Add | `hanasql.addConnection` | Title of the view |
| Add from a service binding | `hanasql.addConnectionFromBinding` | Title of the view |
| Open an SQL console (`sql-console.md`) | `hanasql.openConsole` | Row and context menu of a connection |
| Import | `hanasql.importConnections` | Title of the view |
| Test | `hanasql.testConnection` | Row and context menu |
| Edit | `hanasql.editConnection` | Row and context menu. For an entry that breaks a rule, also a click or `Enter`: it opens the settings |
| Use for the active file | `hanasql.useConnection` | Context menu |
| Copy the address | `hanasql.copyConnectionAddress` | Context menu |
| Remove | `hanasql.removeConnection` | Context menu |

- A command of a node gets the node as its argument, and does not ask for the connection. Without one, as from the Command Palette, it asks.
- `hanasql.useConnection` makes the choice of `hanasql.selectConnection` (§5) without a list. The Command Palette has only the latter.
- The copied address is `<host>:<port>` without the tenant database, as the prompt for the host takes it (§4).
- Every action on a row is in the context menu as well, which the keyboard opens.

### 6.3 Nodes of other features

A feature adds nodes below the connections with `ConnectionView.add(source)`:

| Member of `source` | Rule |
| :--- | :--- |
| `hasNodes(entry)` | Whether the connection can be expanded. It reads the settings only and opens no session |
| `nodes(entry, parent)` | The nodes below the connection, whose node is `parent`. It may open a session |
| `onDidChange` | Optional. The view asks for all visible nodes again |

| Source | Nodes |
| :--- | :--- |
| XS Classic repository | **Packages** ([xsc-repository.md](xsc-repository.md) §9.5) |
| Catalog of the database | **Catalog** ([catalog.md](catalog.md) §4), for every connection |

A node (`ViewNode`) is a `TreeItem` with an optional `children()`. `ConnectionView.reveal(node)` selects one whose nodes above it are known by `parent`. The nodes of several sources follow each other in the order in which they were added.

- **Showing the view opens no session.** Connections are always collapsed at first, so `nodes` runs only after the user has expanded one.
- The `id` of a connection holds its place, its name and the key of §2. After a change of the address or the login, the connection is collapsed again, and nothing logs in without the user.
- VS Code asks for the nodes of an expanded connection again after every change of the list. A source keeps what it has read. **After a failed or cancelled login it does not log in again by itself**: it shows a node with the reason and a command to try again.

---

## 7. Import from SAP HANA studio

> Source: SAP HANA Administration with SAP HANA Studio, "Export a List of SAP HANA Systems", "Import a List of SAP HANA Systems", "System Connection Properties", "Add an SAP HANA System"
> Source: SAP HANA Tools 2.3.90 for Eclipse: the file of **File > Export > SAP HANA > Landscape**

**Platforms:** `[XSC]` `[XSA]` `[HDI]`

The guides name the content of the file (name, description, host and instance of each system, no passwords), not its format. The format below is the one that SAP HANA Tools 2.3.90 writes.

### 7.1 Format

```ebnf
document   = "<navigator version='1.2'>" tree sapsystems "</navigator>" ;
tree       = "<tree>" { folder | reference } "</tree>" ;
folder     = "<folder name='…'>" { folder | reference } "</folder>" ;
reference  = "<sapsystem name='<SID>:<HOST>:<nn>:<database>:<USER>'/>" ;
sapsystems = "<sapsystems>" { system } "</sapsystems>" ;
system     = "<sapsystem …>" "<jdbc …/>" [ "<sapcontrol state='OFF'/>" ] "</sapsystem>" ;
```

- The file is UTF-8. The list that studio keeps in its workspace (`hdbstudio_1.2.xml`) has the same content below the root `hdbstudio`.
- In a `reference`, the host is in capitals, `<nn>` has two digits, and `<database>` is `SINGLEDB`, `SYSTEMDB` or the name of the tenant database. Version 1.0 of the format has no `<database>` there, and neither `databasetype` nor `jdbc`.

| Attribute | Of | Value | Becomes |
| :--- | :--- | :--- | :--- |
| `hostname` | `sapsystem` | Host name or IP address | `host` |
| `instancenumber` | `sapsystem` | Number without a leading zero | `instanceNumber` with two digits |
| `databasetype` | `sapsystem` | `SINGLEDB` (also when missing) | `instanceNumber` alone |
| | | `SYSTEMDB` | `port` `3<nn>13` instead of `instanceNumber` |
| | | `USERDB` | `instanceNumber` with `database` |
| `databasename` | `sapsystem` | Name of the tenant database, with `USERDB` | `database` |
| `username` | `sapsystem` | Database user. Empty for a login with the user of the operating system | `user` |
| `systemname` | `sapsystem` | System ID | `name` (§7.2) |
| `description` | `sapsystem` | Text, missing without one | Shown in the list only |
| `ssl` | `sapsystem` | `true`: the SQL connection is encrypted | `tls.enabled` (§7.3) |
| `validate_crtf` | `jdbc` | `true`, or missing when the certificate is not checked | `tls.validateCertificate` (§7.3) |
| `hostname_crtf` | `jdbc` | Host name that the certificate has to hold. `*`: any name | `tls.certificateHost`, for an encrypted connection. `*` is left out (§7.3) |
| `custom_args` | `jdbc` | Further JDBC options as they were typed | `schema`, for `currentSchema=<schema>` as the only option. Others are reported by their presence, without the text |
| `externally` | `jdbc` | `true`: login with the user of the operating system | Not imported (§7.4) |
| `secure` | `sapsystem` | HTTPS for the SAP start service | Not used |
| `state` | `sapcontrol` | `OFF`: no connection to the SAP start service | Not used |
| `encrypt` | `jdbc` | The same as `ssl` | Not used |
| `open`, `locale` | `sapsystem`, `jdbc` | State and language of studio | Not used |

Other elements and attributes are ignored. The file has no role, no path of a certificate authority and no address of XS Classic.

### 7.2 Names

The name is `<SID>`, `<database>@<SID>` for a tenant database and `SYSTEMDB@<SID>` for a system database, as studio shows them. When it is taken in the user settings, in those of the workspace or by a system before it, the user follows in parentheses, and then a number: `DEV`, `DEV (TESTER)`, `DEV (TESTER) 2`.

### 7.3 Encryption

| File | Import |
| :--- | :--- |
| `ssl="true"`, `validate_crtf="true"` | The defaults of §3.1 |
| `ssl="true"`, `jdbc` without `validate_crtf="true"` | Asks: check the certificates, or accept any |
| `ssl="false"` | Asks: turn encryption on with the check of the certificate, or import without encryption |

One question covers all chosen systems with the same case. Leaving it ends the import. A missing `ssl` or `jdbc` gives the defaults.

With `hostname_crtf="*"`, the JDBC driver of studio checks the authority of the certificate but not the host name. The driver of the extension has no such option. The connection is imported without `certificateHost`, so the certificate has to hold `host`. The message at the end names these systems when their certificate is checked.

### 7.4 Steps

1. The user chooses the file. It is refused, with the reason, when it has more than 10 MB, is no well-formed XML, has another root element, or lists no system.
2. The user chooses the systems. All are chosen at first, in the order of the tree, with their folder and description.
3. The user chooses a role for all of them. There is no default.
4. The questions of §7.3.
5. A list shows every connection with its role, which a click changes, and the settings that get them: those of the user, or of the workspace. **Import** saves them.

- All connections are saved in one change of the settings. No connection is opened and no password is asked for.
- These systems are left out, and a message lists them with the reason at the end:

| Reason | Recognized by |
| :--- | :--- |
| It is saved already | A connection, or a system before it in the file, with the same host, port, database and user. Letter case does not count |
| Login with the user of the operating system | `externally="true"`, or no `username` |
| Incomplete or not valid | `hostname`, `instancenumber`, or `databasename` for `USERDB` |
| Unknown type of database | Another `databasetype` |
