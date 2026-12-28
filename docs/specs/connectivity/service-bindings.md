# Service Bindings and Service Keys (`service-bindings.md`)

**Status:** Active
**Target Platforms:** `[XSA]`, `[HDI]`, `[CLOUD]`
**Implementation:** `src/connectivity/service-binding.ts` (formats), `src/connectivity/binding-files.ts` (files), `src/connectivity/git-exposure.ts` (Git), `src/connectivity/vscode-service-binding.ts` (prompts), `src/connectivity/connection-settings.ts` (entries), `src/connectivity/vscode-connections.ts` (logins, watchers)
**Tests:** `test/service-binding.test.ts`, `test/host/connections-binding.test.ts`, `test/live/live.test.ts` (`live-access.md` §6)

The service broker creates the database users of an HDI container with each binding and each key of the service. This file says how the extension makes a [connection](connections.md) of them.

---

## 1. Sources of the credentials

> Source: SAP HANA Developer Guide for SAP HANA XS Advanced Model (SAP Web IDE), "Database Connection Details and Options"
> Source: @sap/hdi-deploy@5.7.0 (npm): README.md § Database Connection Details, § VCAP_SERVICES, § default-env.json, § .env

`VCAP_SERVICES` holds lists of services by their label:

```ebnf
vcap_services = "{" [ list { "," list } ] "}" ;
list          = <label> ":" "[" [ service { "," service } ] "]" ;
service       = "{" '"name"' ":" <name> "," '"tags"' ":" tags "," '"credentials"' ":" credentials "}" ;
```

A service belongs to SAP HANA when one of these holds:

- Its label is `hana` or `hanatrial`.
- `tags` of the service, or `tags` in its `credentials`, is or contains `hana`. A user-provided service has no tags of its own, so they are in the credentials.

`name` is the name of the service instance. `instance_name` counts when `name` is missing.

### 1.1 Files

| File | Content |
| :--- | :--- |
| `default-env.json` | A JSON object with the variables. `VCAP_SERVICES` is an object, or a text with one |
| `.env` | One variable per assignment, `VCAP_SERVICES` as JSON |
| Any other file that the user chooses | One of the two above, or a service key (§1.2) |

A file whose first character is `{` is read as JSON, any other as a `.env` file. A byte order mark is skipped.

> Source: dotenv@16.4.5 (npm): README.md § What rules does the parsing engine follow?, § Multiline values, § Comments

Rules of a `.env` file:

- `<name>=<value>`, with an optional `export` before it. The last assignment of a name counts.
- A value in `'`, `"` or `` ` `` can have several lines and a `#`. In `"`, `\n` and `\r` are line breaks.
- A value without quotes ends at `#` or at the end of the line. **Exception:** a value that starts with `{` ends with its JSON object, since a password can contain a `#`.

`TARGET_CONTAINER` is read as well (§1.3). These sources are **not** read: `default-services.json`, `VCAP_SERVICES_FILE_PATH`, and the variables of the process of VS Code.

### 1.2 Service keys

> Source: SAP HANA XS Command-Line Interface Reference, "XS CLI: Services Management" § service-key
> Source: https://docs.cloudfoundry.org/devguide/services/service-keys.html: § View credentials for a service key

`xs service-key` and `cf service-key` print the credentials as a JSON object, after a line of text. The first JSON object of the text counts, whatever stands around it. It has one of these forms:

| Form | Read as |
| :--- | :--- |
| `{ "host": …, "user": … }` | The credentials |
| `{ "credentials": { … } }` | A service, with or without a name |
| `{ "VCAP_SERVICES": { … } }`, `{ "hana": [ … ] }` | The variables of an application, as `cf env` prints them |

A key has no name of its service.

### 1.3 Services without an address

> Source: @sap/hdi-deploy@5.7.0 (npm): README.md § Permitted types of granting services

A user-provided service can leave out `host` and `port`. It then belongs to the database of the target container, and takes `host`, `port` and the TLS keys that it does not have from there. The target container is the service that `TARGET_CONTAINER` names, or the only one with an `hdi_user`. Without either, `host` is missing.

---

## 2. Credentials

> Source: SAP HANA Developer Guide for SAP HANA XS Advanced Model (SAP Web IDE), "Database Connection Details and Options" § Sharing Passwords Between Services, "The Default Access Role for HDI Containers"
> Source: SAP HANA Cloud, SAP HANA Database Modeling Guide for SAP Web IDE Full-Stack, "Consume Objects That are not Included in Your Development Project"
> Source: @sap/hdi-deploy@5.7.0 (npm): README.md § Database Connection Details, § Deployment via Local Run

| Key | Type | Required | Value |
| :--- | :--- | :---: | :--- |
| `host` | `String` | yes (§1.3) | Host of the SQL port |
| `port` | `String`, `Integer` | yes (§1.3) | SQL port |
| `schema` | `String` | with `hdi_user` | Schema of the container, which has the name of the container |
| `user` | `String` | one of the two | The application user. It reads and changes data in the schema, and cannot deploy |
| `hdi_user` | `String` | one of the two | The user for the container API in `<schema>#DI`. It deploys, and has no privilege for the schema |
| `password`, `hdi_password` | `String`, `String[]` | with its user | The password, or the names of services that have its parts |
| `certificate` | `String` | no | Certificate authority in PEM format. `ca` has the same meaning in user-provided services |
| `encrypt` | `Boolean`, `String` | no | `false`: no TLS (§3.1) |
| `validate_certificate` | `Boolean`, `String` | no | `false`: any certificate (§3.1) |
| `hostname_in_certificate` | `String` | no | Host name that the certificate has to hold |

- **Split passwords:** each name leads to a service of the same `VCAP_SERVICES`. Its value of the same key (`password` or `hdi_password`) is one part, and the parts are joined in the order of the list. A missing service or part is a problem of the binding.
- An empty password is a problem as well. The guide allows an empty list of services, which gives one.
- **Login with a certificate of the user** (`client_authentication_certificate`, or a certificate in the password) is not supported.
- `db_hosts`, `url`, `driver` and other keys are ignored.
- The platforms use the same keys. SAP HANA Cloud uses port 443, which is always encrypted. No key of a real SAP HANA Cloud database has been tested yet.
- Apart from the names of services, no message has a value of a text that could not be read, since that can be a password.

---

## 3. The connection

| Connection | From |
| :--- | :--- |
| `host`, `port`, `schema` | The same keys |
| `user`, with its password | `user`, or `hdi_user` for a binding without `user` |
| `hdi.container` | `schema`, when there is an `hdi_user` |
| `hdi.user`, with its password | `hdi_user`, when it is not the user of the connection |
| `tls.ca` | `certificate`, or `ca` |
| `tls.certificateHost` | `hostname_in_certificate` |

**Two users, two sessions.** A feature opens the session that it needs:

| User | Session | For |
| :--- | :--- | :--- |
| The connection | Current schema is the one of the container | Reading the catalog and data, running SQL |
| `hdi` | Without a current schema | The container API (`live-access.md` §4) |

On SAP HANA 2.0 SPS 08 (2.00.089.06), the application user gets error 258 from `STATUS`. `SET SCHEMA` works without any privilege for the schema, so a login with a schema shows nothing about the access to the container.

### 3.1 Weaker TLS

The defaults of `connections.md` §3.1 count whatever a service says, also when it has none of the TLS keys. For `encrypt: false`, or `validate_certificate: false` without it, the command asks once. The answer is stored in `tls` of the entry. A later change of the file never makes a connection weaker. `encrypt: false` with port 443 is ignored.

---

## 4. Entries in the settings

| Source | Entry of `hanasql.connections` | Passwords |
| :--- | :--- | :--- |
| File | `name`, `role`, `binding`, and `tls` and `proxy` when they are set | Read from the file for each login, never stored |
| Pasted service key | All values, with `tls.ca` and `hdi` (`connections.md` §1.3) | `SecretStorage` |

`binding` has these keys:

| Key | Type | Required | Value |
| :--- | :--- | :---: | :--- |
| `file` | `String` | yes | Path of the file |
| `service` | `String` | when the file has several services | Name of the service |

- **Path:** absolute, or starting with `~/`. In the settings of the workspace also relative to its folder. With several folders, a relative path starts with the name of one.
- An entry with `binding` cannot have `host`, `port`, `instanceNumber`, `database`, `user`, `schema`, `hdi`, `xsClassic` or `tls.ca`.
- `tls.caFile` and `tls.certificateHost` of the entry win over the values of the file.
- When the file or the service cannot be used, the entry breaks a rule, with the reason (`connections.md` §1). When the file is correct again, so is the entry.
- The password of a proxy is kept in `SecretStorage`, as for any connection.

---

## 5. Files

### 5.1 Reading

- A file is read when a list, the view or the status bar needs its values, and again once its time or size has changed. A login always reads it.
- A watcher refreshes the view and the status bar.
- A file with more than 1 MB is not read.
- In an untrusted workspace, no file is read for the entries of the workspace.
- **Refused login:** nothing is deleted. The message names the file and does not ask for a password.

### 5.2 Git

`git check-ignore` tells whether a commit can take a file with passwords, and `git ls-files` whether the repository has it already. Both read only. The program is the one that VS Code uses, or `git`.

| State | Message |
| :--- | :--- |
| Ignored, in no repository, or Git does not run | None |
| Not ignored | Add the file to `.gitignore` |
| In the repository | Remove it there, ignore it, and renew the passwords |

The extension asks once per file and window, when a connection is added or tested.

---

## 6. Command

`hanasql.addConnectionFromBinding`, **SAP HANA: Add Connection from Service Binding…**:

1. A list shows the services for SAP HANA of every `default-env.json` and `.env` in the workspace, with the container, the address and the file. Files below `node_modules` are left out, and those without such a service. A service or file with a problem shows the reason. More entries paste a service key or choose a file.
2. The service key is typed into a hidden field, and refused with the reason when it cannot be read. A text or file with several services shows them in a list.
3. The user chooses the role. There is no default.
4. The question of §3.1.
5. The form of `connections.md` §4. For a file it has the name, the role, the encryption and the proxy, and the header names the service and the file. A pasted key has every option.

- The name is the one of the service, else of the container. A number follows when it is taken.
- A connection with a file of the workspace goes into the settings of the workspace, any other into those of the user. **Save in** changes that.
- The extension does not run `xs` or `cf`.
