# Connections to SAP HANA

Save the SAP HANA databases that you work with, test them, and select one for each file. The live features of the coming releases use the selected connection.

Everything else works without a connection, as before: highlighting, formatting, checks, completion, diagrams and migration only read your files.

## Add a connection

1. Run **SAP HANA: Add Connection…** from the Command Palette.
2. Enter the host, the port, the user, the password, the role and a name. The table below helps with the port.
3. A list shows all values. Choose **Test Connection**, change what doesn't fit, and choose **Save**.

| System | Host and port |
| :--- | :--- |
| SAP HANA Cloud | The SQL endpoint, such as `<id>.hana.<region>.hanacloud.ondemand.com:443`. No tenant database |
| SAP HANA Platform, by instance number | The two digits of the instance number, and the name of the tenant database. Without a name, you get the first tenant |
| SAP HANA Platform, by port | The SQL port of the tenant, such as `30015` or `30041`. The name of the tenant database is not needed |

The user needs no special privileges.

**SAP HANA: Edit Connection…** shows the same list for a saved connection. **SAP HANA: Remove Connection…** deletes a connection with its password.

## Passwords

Passwords are kept in the secret storage of VS Code, never in the settings. Leave the password empty to be asked when you connect.

- A stored password belongs to one address and user. When the host, the port, the database, the user, the proxy or the encryption of a connection changes, it is not used any more. Changes of the encryption or the proxy in the list of **Edit Connection** keep it.
- When the database refuses a login, the stored password is deleted, and the next test asks for it. The extension never repeats a failed login by itself, because SAP HANA locks a user after several failures.

## Select a connection for a file

The status bar shows the connection of the file in the active editor. Click it, or run **SAP HANA: Select Connection for This File…**.

| Status bar | Meaning |
| :--- | :--- |
| **Select Connection** | No connection for this file |
| **DEV** | This connection is selected. It doesn't mean that a session is open |
| **PRD (productive)** in red | The role of the connection is `productive` |
| An open lock after the name | The connection is not encrypted, or any certificate is accepted |

VS Code remembers the choice for each file of the workspace. For all other files, set [`hanasql.defaultConnection`](settings.md#hanasqldefaultconnection). If the selected connection is removed, the file has no connection until you select another one. It does not change to the default.

## Encryption

Connections use TLS, and the certificate of the server is checked. Two problems are common with SAP HANA Platform:

- **The certificate comes from an unknown authority.** Many systems have a self-signed certificate, or one from the authority of the company. Ask for the certificate of the authority as a PEM file, and choose it under **Certificate authority**.
- **The certificate is for another host.** This happens when you connect through a tunnel to `localhost`. Enter the host name of the certificate under **Host name in the certificate**.

You can turn off TLS, or the check of the certificate, for a single connection. Do this only for a tunnel that is encrypted itself, or for a system without real data. The status bar shows an open lock for such a connection.

## Proxy

Under **Proxy**, choose an HTTP or SOCKS5 proxy, with a user if it asks for a login. The proxy settings of VS Code are not used.

## When a connection fails

| Message | What to do |
| :--- | :--- |
| The user or the password is wrong | Enter the password again. After several failures the database locks the user |
| The user has to change the password first | The password has expired, or it is the first one. Change it in another tool with `ALTER USER <user> PASSWORD "<new password>"` |
| The user is locked | Wait until the lock ends, or ask an administrator |
| The host was not found, or cannot be reached | Check the host and the port, and whether you need a VPN |
| The server does not answer with TLS | Check the port. If the server has no TLS, turn it off |
| The database accepts only encrypted connections | Turn TLS on |
| The server answers, but not as a SAP HANA database | The port belongs to something else, such as the web server. Use the SQL port |

The **SAP HANA SQL** output channel has the original text of the error.

## Connections in the settings

Connections are in [`hanasql.connections`](settings.md#hanasqlconnections), in your user settings. In the list of a new connection, **Save in** puts it into the settings of the workspace instead, so that a team can share it. Everyone enters their own password. A connection of the workspace hides your own one with the same name.

VS Code turns the extension off in Restricted Mode. No connection is opened in a workspace that you don't trust, and the connections in its settings are ignored.

## What the database sees

The extension opens a session only when you test a connection, and closes it at once. Administrators see it with the application name `Developer Tools for SAP HANA`. As with every SAP HANA client, the database also receives the name of your computer and of your operating system user.

## Limits

- A login needs a user and a password. Kerberos, SAML, JWT, certificates of the user, and the secure user store (`hdbuserstore`) are not supported.
- HDI containers need the user and password from their service key. Reading service keys is planned.

## Learn more

The [specification](../specs/connectivity/connections.md) has every option and error code.
