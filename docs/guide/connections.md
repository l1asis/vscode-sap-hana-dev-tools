# Connections to SAP HANA

Save the SAP HANA databases that you work with, test them, and select one for each file. You can then browse the [catalog of the database](catalog.md), [run SQL](run-sql.md), and work with the [XS Classic repository](xs-classic-repository.md) and with [HDI containers](hdi-deployment.md).

Completion, hover and two checks use the [objects of the database](intellisense.md#objects-of-the-connected-database) in addition to your files. Everything works without a connection too.

## Add a connection

1. Open **SAP HANA** in the activity bar and choose **Add Connection**, or run **SAP HANA: Add Connection…** from the Command Palette.
2. Enter the host, the port, the user, the password, the role and a name. The table below helps with the port.
3. A list shows all values. Choose **Test Connection**, change what doesn't fit, and choose **Save**.

![Adding a connection in the SAP HANA view: entering the host, the port and the password, testing the connection, saving it, and expanding it to the tables of its database](../media/add-connection.gif)

| System | Host and port |
| :--- | :--- |
| SAP HANA Cloud | The SQL endpoint, such as `<id>.hana.<region>.hanacloud.ondemand.com:443`, without a tenant database. Not tested on a real system yet |
| SAP HANA Platform, by instance number | The two digits of the instance number, and the name of the tenant database. Without a name, you get the first tenant |
| SAP HANA Platform, by port | The SQL port of the tenant, such as `30015` or `30041`. The name of the tenant database is not needed |

The user needs no special privileges. The [catalog](catalog.md) shows what the user may see.

**SAP HANA: Edit Connection…** shows the same list for a saved connection. **SAP HANA: Remove Connection…** deletes a connection with its password.

## Add a connection from a service binding

An HDI container has no user of your own. Its users and passwords are in a service binding or a service key, and the extension reads them from there.

Run **SAP HANA: Add Connection from Service Binding…**, or click its button in the title of the **Connections** view. Then choose one of these:

- **A service that the list shows.** It finds the services for SAP HANA in every `default-env.json` and `.env` of the workspace that has `VCAP_SERVICES`.
- **Paste a Service Key…** takes the output of `xs service-key <service> <key>` or `cf service-key <service> <key>`. Run the command yourself, since the extension doesn't.
- **Choose a File…** reads one of these formats from any other file.

Choose the role next, check the list, and choose **Save**.

| | From a file | From a pasted key |
| :--- | :--- | :--- |
| Address, users and schema | Stay in the file. The settings only name the file and the service | In the settings |
| Passwords | Stay in the file | In the secret storage of VS Code |
| When a new binding is created | Update the file. The connection follows it | Add the new key |

A file in the workspace gives a connection in the settings of the workspace, with a relative path. Your team can share it, and everyone has their own file.

**Keep the file out of Git.** The extension warns you when a file with passwords is not ignored, or is in the repository already.

### HDI containers

A binding has two users, and the connection keeps both:

- **The application user** reads and changes the data of the container. The [catalog](catalog.md) is read with it.
- **The HDI user** [deploys to the container](hdi-deployment.md), and can't read its data.

**Test Connection** logs in with both, and asks the container for its status.

You can also enter a container by hand in the [settings](settings.md#hanasqlconnections), with `hdi`. The password of its user is asked for when you test the connection.

## Import connections from SAP HANA studio

You don't have to enter the systems that you already have in SAP HANA studio, or in SAP HANA Tools for Eclipse, again.

1. In studio, choose **File > Export > SAP HANA > Landscape**, select the systems, and save the file. It has no passwords.
2. In VS Code, run **SAP HANA: Import Connections…**, or click its button in the title of the **Connections** view, and choose the file.
3. Choose the systems to import, and then the role for all of them.
4. A list shows the new connections. Click one to change its role. **Save in** puts them into the settings of the workspace instead of yours. Then choose **Import**.

Nothing logs in during the import. Each password is asked for when you first connect.

- **Names:** a connection gets the system ID as its name, such as `DEV`, or `T1@DEV` for a tenant database. If the name is taken, the user is added.
- **Encryption:** studio connects without encryption unless you turn it on there. The import asks whether to turn it on for these systems, and whether to check certificates that studio doesn't check. If studio accepts any host name in a certificate (`*`), the import checks the real one.
- **Default schema:** taken over when `currentSchema=<schema>` is the only JDBC option of the system. Other options are not imported.
- **Left out:** systems that you have already saved, systems that log in with the user of the operating system, and incomplete ones. A message at the end lists them with the reason.

The file has no address for [XS Classic](#xs-classic). Add it with **Edit Connection…**.

## The Connections view

**SAP HANA** in the activity bar lists your connections in the order of the settings, with their role and address. Opening it doesn't log in anywhere. Expand a connection to see the [catalog of its database](catalog.md), and the packages of its [XS Classic repository](xs-classic-repository.md) if it has one.

| Icon | Meaning |
| :--- | :--- |
| A database in red | The role of the connection is `productive` |
| An open lock | The connection is not encrypted, or any certificate is accepted |
| A warning triangle | The entry in the settings is not valid. The text says why, and a click opens the settings |

The buttons of a connection open an SQL console, test it and edit it. Its context menu, also with `Shift+F10`, has every action:

- **Open SQL Console** opens an [editor for SQL](sql-console.md) that keeps its session.
- **Use Connection for Active File** selects it for the file in the active editor.
- **Test Connection…**, **Edit Connection…** and **Remove Connection…** do the same as in the Command Palette.
- **Copy Connection Address** copies the host and the port.

Once the workspace has [connections of its own](#connections-in-the-settings), the view shows them under **Workspace Settings** and yours under **User Settings**.

## Passwords

Passwords are kept in the secret storage of VS Code, never in the settings. Those of a [service binding](#add-a-connection-from-a-service-binding) stay in its file. Leave the password empty to be asked when you connect.

- A stored password belongs to one address and user. When the host, the port, the database, the user, the proxy, the encryption, the user of the HDI container or XS Classic changes in a connection, it is not used any more. Changes of the encryption, the proxy or XS Classic in the list of **Edit Connection** keep it.
- When the database refuses a login, the stored password is deleted, and the next test asks for it. The extension never repeats a failed login by itself, because SAP HANA locks a user after several failures.

## Select a connection for a file

The status bar shows the connection of the file in the active editor. Click it, or run **SAP HANA: Select Connection for This File…**.

| Status bar | Meaning |
| :--- | :--- |
| **Select Connection** | No connection for this file |
| **DEV** | This connection is selected. It doesn't mean that a session is open. The tooltip says whether the editor uses the [objects of the database](intellisense.md#objects-of-the-connected-database) |
| **PRD (productive)** in red | The role of the connection is `productive` |
| An open lock after the name | The connection is not encrypted, or any certificate is accepted |

VS Code remembers the choice for each file of the workspace. For all other files, set [`hanasql.defaultConnection`](settings.md#hanasqldefaultconnection). If the selected connection is removed, the file has no connection until you select another one. It does not change to the default.

## Encryption

Connections use TLS, and the certificate of the server is checked. Two problems are common with SAP HANA Platform:

- **The certificate comes from an unknown authority.** Many systems have a self-signed certificate, or one from the authority of the company. Ask for the certificate of the authority as a PEM file, and choose it under **Certificate authority**.
- **The certificate is for another host.** This happens when you connect through a tunnel to `localhost`. Enter the host name of the certificate under **Host name in the certificate**.

You can turn off TLS, or the check of the certificate, for a single connection. Do this only for a tunnel that is encrypted itself, or for a system without real data. The status bar shows an open lock for such a connection.

## Proxy

Under **Proxy**, choose an HTTP or SOCKS5 proxy, with a user if it asks for a login. The proxy settings of VS Code are not used, except for [XS Classic](#xs-classic).

## XS Classic

A connection can also lead to the XS Classic repository of the system. Choose **XS Classic** in the list of the connection, and then the address. **Test Connection** then tries both logins. The guide to the [XS Classic repository](xs-classic-repository.md) explains what you can do with it.

- **Address:** the default is `https://<host>:43<instance>`, such as `https://hana-dev.example.com:4300`. A tenant database usually has a host name of its own for XS Classic. The host name of the system leads to the system database, where the login fails. Ask an administrator for the address of your tenant.
- **User:** the user and the password of the connection, or another user under **User for XS Classic**.
- **Encryption:** HTTPS, with the same certificate options as the database. An address with `http://` is possible after a confirmation, and the status bar then shows an open lock.
- **Proxy:** the proxy settings of VS Code, not the ones of the connection.
- **Activate on save:** off by default. See [Activate on save](xs-classic-repository.md#activate-on-save).

The system needs the SAP HANA REST API, which comes with SAP HANA Platform as the delivery unit `HANA_DT_BASE`. To read and change packages, your user also needs privileges for them, such as `REPO.READ`. The test doesn't check these.

## When a connection fails

| Message | What to do |
| :--- | :--- |
| The user or the password is wrong | Enter the password again. After several failures the database locks the user |
| The user or the password in a file is wrong | The binding or the key was probably deleted or renewed. Get the new one, and update the file |
| The HDI container could not be reached | The login works, but the user can't use the container. Check its name, or create a new service key |
| The user has to change the password first | The password has expired, or it is the first one. Change it in another tool with `ALTER USER <user> PASSWORD "<new password>"` |
| The user is locked | Wait until the lock ends, or ask an administrator |
| The host was not found, or cannot be reached | Check the host and the port, and whether you need a VPN |
| The server does not answer with TLS | Check the port. If the server has no TLS, turn it off |
| The database accepts only encrypted connections | Turn TLS on |
| The server answers, but not as a SAP HANA database | The port belongs to something else, such as the web server. Use the SQL port |
| XS Classic: the server refused the login | Check the [address](#xs-classic): it can lead to another database of the system. The server also has to accept basic authentication |
| XS Classic: the server has no SAP HANA REST API | Check the address, or ask an administrator to install `HANA_DT_BASE` |

The **SAP HANA SQL** output channel has the original text of the error.

## Connections in the settings

Connections are in [`hanasql.connections`](settings.md#hanasqlconnections), in your user settings. In the list of a new connection, **Save in** puts it into the settings of the workspace instead, so that a team can share it. Everyone enters their own password. A connection of the workspace hides your own one with the same name.

VS Code turns the extension off in Restricted Mode. No connection is opened in a workspace that you don't trust, and the connections in its settings are ignored.

## What the database sees

The extension opens a session of the database only when you test a connection or use a command for an HDI container, and closes it right after that. The [catalog](catalog.md) and each [run of SQL](run-sql.md#good-to-know) have a session of their own, which closes after a time without use. An [SQL console](sql-console.md) keeps its session until you close it, for 8 hours without use at most. For XS Classic, the first command logs in, or **Packages** in the SAP HANA view when you expand it. Everything after that uses the same session. It ends on the server after a time without requests. Administrators see it with the application name `Developer Tools for SAP HANA`. As with every SAP HANA client, the database also receives the name of your computer and of your operating system user.

## Limits

- A login needs a user and a password. Kerberos, SAML, JWT, certificates of the user, and the secure user store (`hdbuserstore`) are not supported.
- XS Classic needs its HTTP or HTTPS port. When only the SQL port can be reached, use an SSH tunnel to the port of XS Classic.
- A service binding needs a user and a password as well. One that logs in with a certificate is not supported.
- Service keys of SAP HANA Cloud have the same format, but have not been tested with a real system yet.

## Learn more

The specifications have every option and error code: [connections](../specs/connectivity/connections.md) and [service bindings](../specs/connectivity/service-bindings.md).
