/** The prompts and the form that add and change a connection (`docs/specs/connectivity/connections.md` §4). */
import * as vscode from 'vscode';
import {
  addressOf,
  DEFAULT_TLS,
  defaultXsClassicUrl,
  hdiOf,
  isEncrypted,
  hdiLoginOf,
  loginOf,
  parseHost,
  parsePort,
  parseXsClassicUrl,
  ROLES,
  type Connection,
  type ConnectionRole,
  type Place,
  type ProxyOptions,
  xsClassicOf,
  type XsClassicOptions,
} from './connection-settings';
import type { Credentials } from './credential-store';

/** A connection while it is edited, with the secrets that were typed. */
export interface Draft extends Credentials {
  readonly connection: Connection;
  readonly place: Place;
}

export interface FormActions {
  /** Whether the settings of `place` have another connection with this name. */
  isTaken(name: string, place: Place): boolean;
  /** Tests the draft, and gives it back with the secrets that worked, or without those that were refused. */
  test(draft: Draft): Promise<Draft>;
  /** Whether the password of the connection is stored already. */
  readonly hasPassword: boolean;
  /** The same for the one of another user for XS Classic. */
  readonly hasXscPassword: boolean;
  /** The same for the one of another user for the HDI container. */
  readonly hasHdiPassword: boolean;
  /** Why the connection cannot be saved in the settings of `place`. */
  problemOf(connection: Connection, place: Place): string | undefined;
}

const ROLE_TEXT: Readonly<Record<ConnectionRole, string>> = {
  development: 'A system to develop in',
  test: 'A system to test in',
  productive: 'A system that a business runs on. The status bar marks it in red',
};
export const PLACE_TEXT: Readonly<Record<Place, string>> = { user: 'User settings, for every folder', workspace: 'Workspace settings, shared with the folder' };

const ask = (title: string, options: vscode.InputBoxOptions): Thenable<string | undefined> => vscode.window.showInputBox({ title, ignoreFocusOut: true, ...options });

const required = (what: string) => (value: string): string | undefined => (value.trim() ? undefined : `Enter ${what}.`);

export async function pickRole(title: string, current?: ConnectionRole): Promise<ConnectionRole | undefined> {
  const items = ROLES.map((role) => ({ label: role, description: role === current ? 'current' : '', detail: ROLE_TEXT[role] }));
  return (await vscode.window.showQuickPick(items, { title, placeHolder: 'What the system is used for', ignoreFocusOut: true }))?.label;
}

const askHost = (title: string, value?: string): Thenable<string | undefined> =>
  ask(title, {
    value,
    prompt: 'Host name or IP address. The port can follow after a colon.',
    placeHolder: 'hana.example.com',
    validateInput: (typed) => (parseHost(typed) ? undefined : 'Enter a host name or an IP address, without https://.'),
  });

const askPort = (title: string, value?: string): Thenable<string | undefined> =>
  ask(title, {
    value,
    prompt: 'SQL port, such as 30015, or the two digits of the instance number, such as 00. SAP HANA Cloud uses 443.',
    validateInput: (typed) => (parsePort(typed) ? undefined : 'Enter a port from 100 to 65535, or two digits for the instance number.'),
  });

const askDatabase = (title: string, value?: string): Thenable<string | undefined> =>
  ask(title, { value, prompt: 'Name of the tenant database. Leave it empty for the database at the port, and for SAP HANA Cloud.' });

const askPassword = (title: string, prompt: string): Thenable<string | undefined> =>
  ask(title, { password: true, prompt: `${prompt} It is kept in the secret storage of VS Code. Leave it empty to be asked when you connect.` });

/** Asks for what every connection needs. `undefined` when the user stops. */
export async function askNewConnection(title: string, actions: FormActions): Promise<Draft | undefined> {
  const typedHost = await askHost(title);
  if (typedHost === undefined) return undefined;
  const { host, port: pastedPort } = parseHost(typedHost)!;
  let address: Pick<Connection, 'port' | 'instanceNumber'> = { port: pastedPort };
  if (pastedPort === undefined) {
    const typedPort = await askPort(title, /\.hanacloud\.ondemand\.com$/i.test(host) ? '443' : undefined);
    if (typedPort === undefined) return undefined;
    address = parsePort(typedPort)!;
  }
  let database: string | undefined;
  // these lead to the system database, which is rarely the one that is meant
  if (address.instanceNumber !== undefined || /^3\d\d13$/.test(String(address.port))) {
    database = await askDatabase(title);
    if (database === undefined) return undefined;
  }
  const user = await ask(title, { prompt: 'Database user', validateInput: required('the database user') });
  if (user === undefined) return undefined;
  const password = await askPassword(title, `Password of ${user.trim()}.`);
  if (password === undefined) return undefined;
  const role = await pickRole(title);
  if (role === undefined) return undefined;
  const name = await ask(title, {
    value: `${user.trim()}@${/^[\d.:]+$/.test(host) ? host : host.split('.')[0]}`,
    prompt: 'Name of the connection, as the status bar shows it',
    validateInput: (typed) => required('a name')(typed) ?? (actions.isTaken(typed.trim(), 'user') ? 'Another connection has this name.' : undefined),
  });
  if (name === undefined) return undefined;
  return {
    connection: { name: name.trim(), host, ...address, database: database?.trim() || undefined, user: user.trim(), role, tls: DEFAULT_TLS },
    place: 'user',
    password: password || undefined,
  };
}

async function askProxy(title: string, current: ProxyOptions | undefined): Promise<{ proxy?: ProxyOptions; proxyPassword?: string } | undefined> {
  const picked = await vscode.window.showQuickPick(
    [
      { label: 'No proxy', type: undefined },
      { label: 'HTTP proxy', type: 'http' as const },
      { label: 'SOCKS5 proxy', type: 'socks5' as const },
    ],
    { title, ignoreFocusOut: true },
  );
  if (!picked) return undefined;
  if (!picked.type) return {};
  const address = await ask(title, {
    value: current && `${current.host}:${current.port}`,
    prompt: 'Host and port of the proxy',
    placeHolder: 'proxy.example.com:8080',
    validateInput: (typed) => (parseHost(typed)?.port === undefined ? 'Enter the host and the port, separated by a colon.' : undefined),
  });
  if (address === undefined) return undefined;
  const user = await ask(title, { value: current?.user, prompt: 'User of the proxy. Leave it empty for a proxy without a login.' });
  if (user === undefined) return undefined;
  const { host, port } = parseHost(address)!;
  const proxy: ProxyOptions = { type: picked.type, host, port: port!, user: user.trim() || undefined };
  if (!proxy.user) return { proxy };
  const proxyPassword = await askPassword(title, `Password of ${proxy.user} for the proxy.`);
  return proxyPassword === undefined ? undefined : { proxy, proxyPassword: proxyPassword || undefined };
}

/** Asks for the address of XS Classic. Its other values stay. */
async function askXsClassic(title: string, connection: Connection): Promise<{ xsClassic?: XsClassicOptions } | undefined> {
  const { xsClassic: current } = connection;
  const byDefault = defaultXsClassicUrl(connection);
  const none = { label: 'Not used' };
  const standard = { label: byDefault ?? '', description: 'the default for the host and instance' };
  const other = { label: 'Enter an address…' };
  const picked = await vscode.window.showQuickPick(byDefault ? [standard, other, none] : [other, none], {
    title,
    placeHolder: 'The XS Classic server. A tenant database can have a host name of its own',
    ignoreFocusOut: true,
  });
  if (picked === undefined) return undefined;
  if (picked === none) return {};
  if (picked === standard) return { xsClassic: { ...current, url: undefined } };
  const typed = await ask(title, {
    value: current?.url ?? byDefault,
    prompt: 'Address of the XS Classic server',
    placeHolder: 'https://hana.example.com:4300',
    validateInput: (value) => {
      const parsed = parseXsClassicUrl(value);
      return 'problem' in parsed ? `The address ${parsed.problem}.` : undefined;
    },
  });
  const parsed = typed === undefined ? undefined : parseXsClassicUrl(typed);
  if (!parsed || 'problem' in parsed) return undefined;
  if (!isEncrypted(parsed.url) && parsed.url !== current?.url) {
    const detail = 'Everyone on the way to the server can read the password. Use this only inside of an encrypted tunnel.';
    if (!(await confirm(`Connect to XS Classic of ${connection.name} without encryption?`, detail, 'Use HTTP'))) return undefined;
  }
  return { xsClassic: { ...current, url: parsed.url } };
}

async function pickCaFile(title: string, current: string | undefined): Promise<{ caFile?: string } | undefined> {
  const choose = 'Choose a file…';
  const none = 'No file';
  const picked = await vscode.window.showQuickPick([choose, none], { title, placeHolder: current ?? 'A PEM file with the certificate authority of the system', ignoreFocusOut: true });
  if (picked === none) return {};
  if (picked !== choose) return undefined;
  const files = await vscode.window.showOpenDialog({ title, openLabel: 'Use File', filters: { Certificates: ['pem', 'crt', 'cer'], 'All files': ['*'] } });
  return files?.[0] && { caFile: files[0].fsPath };
}

export const confirm = async (message: string, detail: string, button: string): Promise<boolean> =>
  (await vscode.window.showWarningMessage(message, { modal: true, detail }, button)) === button;

/** Turns a part of TLS on, or off once the user has confirmed it. */
async function toggleTls(connection: Connection, key: 'enabled' | 'validateCertificate'): Promise<Connection> {
  const { tls, name } = connection;
  if (tls[key]) {
    const off =
      key === 'enabled'
        ? await confirm(`Connect to ${name} without encryption?`, 'Everyone on the way to the server can read the data. Use this only inside of an encrypted tunnel.', 'Turn Off Encryption')
        : await confirm(`Accept any certificate for ${name}?`, 'Another server can pretend to be this one and receive your login. It is safer to choose the certificate authority of the system.', 'Accept Any Certificate');
    if (!off) return connection;
  }
  return { ...connection, tls: { ...tls, [key]: !tls[key] } };
}

interface FormItem extends vscode.QuickPickItem {
  readonly run?: () => Promise<Draft | undefined>;
}

const separator = (label: string): FormItem => ({ label, kind: vscode.QuickPickItemKind.Separator });

/** Shows the form until the user saves or leaves it. `isNew` lets the user choose the settings that get the connection. */
export async function showConnectionForm(title: string, first: Draft, isNew: boolean, actions: FormActions): Promise<Draft | undefined> {
  let draft = first;
  let saved = false;
  const change = (connection: Partial<Connection>): Draft => {
    const next = { ...draft.connection, ...connection };
    // a password belongs to its user and database
    const { password, hdiPassword } = draft;
    const same = (login: (c: Connection) => string): boolean => login(next) === login(draft.connection);
    return { ...draft, connection: next, password: same(loginOf) ? password : undefined, hdiPassword: same(hdiLoginOf) ? hdiPassword : undefined };
  };
  const askText = async (key: 'database' | 'schema' | 'user' | 'name', prompt: string): Promise<Draft | undefined> => {
    const needed = key === 'user' || key === 'name';
    const typed = await ask(title, { value: draft.connection[key], prompt, validateInput: needed ? required('a value') : undefined });
    return typed === undefined ? undefined : change({ [key]: typed.trim() || undefined });
  };

  const save = async (): Promise<undefined> => {
    const problem = actions.problemOf(draft.connection, draft.place) ?? (actions.isTaken(draft.connection.name, draft.place) ? 'another connection has the same name' : undefined);
    if (problem) void vscode.window.showErrorMessage(`SAP HANA: the connection cannot be saved: ${problem}.`);
    else saved = true;
    return undefined;
  };

  const items = (): FormItem[] => {
    const { connection: c, place } = draft;
    const sameLogin = loginOf(c) === loginOf(first.connection);
    const xsClassic = xsClassicOf(c);
    const checksCertificate = c.tls.enabled || (!!xsClassic && isEncrypted(xsClassic.url));
    const before = xsClassicOf(first.connection);
    const sameXsClassic = xsClassic?.url === before?.url && xsClassic?.user === before?.user;
    const hdi = hdiOf(c);
    /** What the file of a service binding has instead of the settings. */
    const address: FormItem[] = [
      {
        label: 'Host',
        description: c.host,
        run: async () => {
          const typed = await askHost(title, c.host);
          if (typed === undefined) return undefined;
          const { host, port } = parseHost(typed)!;
          return change({ host, ...(port === undefined ? {} : { port, instanceNumber: undefined }) });
        },
      },
      {
        label: 'Port or instance number',
        description: c.instanceNumber === undefined ? String(c.port) : `instance ${c.instanceNumber}`,
        run: async () => {
          const typed = await askPort(title, c.instanceNumber ?? String(c.port));
          return typed === undefined ? undefined : change({ port: undefined, instanceNumber: undefined, ...parsePort(typed)! });
        },
      },
      {
        label: 'Tenant database',
        description: c.database ?? 'the database at the port',
        run: async () => {
          const typed = await askDatabase(title, c.database);
          return typed === undefined ? undefined : change({ database: typed.trim() || undefined });
        },
      },
      { label: 'User', description: c.user, run: () => askText('user', 'Database user') },
      {
        label: 'Password',
        description: draft.password ? 'entered' : sameLogin && actions.hasPassword ? 'stored' : 'asked when you connect',
        run: async () => {
          const typed = await askPassword(title, `Password of ${c.user}.`);
          return typed === undefined ? undefined : { ...draft, password: typed || undefined };
        },
      },
      { label: 'Default schema', description: c.schema ?? 'the schema of the user', run: () => askText('schema', 'Schema for names without one. Leave it empty for the schema of the user.') },
    ];
    const targets: FormItem[] = [
      separator('Repository'),
      {
        label: 'XS Classic',
        description: xsClassic ? `${isEncrypted(xsClassic.url) ? '' : '$(unlock) '}${xsClassic.url}` : c.xsClassic ? '$(warning) enter the address' : 'not used',
        run: async () => {
          const answer = await askXsClassic(title, c);
          return answer && { ...change({ xsClassic: answer.xsClassic }), xscPassword: undefined };
        },
      },
      ...(c.xsClassic
        ? [
            {
              label: 'User for XS Classic',
              description: c.xsClassic.user ?? 'the user of the connection',
              run: async () => {
                const typed = await ask(title, { value: c.xsClassic?.user, prompt: 'Leave it empty for the user and password of the connection.' });
                return typed === undefined ? undefined : { ...change({ xsClassic: { ...c.xsClassic, user: typed.trim() || undefined } }), xscPassword: undefined };
              },
            },
          ]
        : []),
      ...(c.xsClassic
        ? [
            {
              label: 'Activate on save',
              description: c.xsClassic.activateOnSave ? 'on: saving a file changes the repository for all users' : 'off',
              run: async () => {
                const { activateOnSave, ...others } = c.xsClassic ?? {};
                return change({ xsClassic: activateOnSave ? others : { ...others, activateOnSave: true } });
              },
            },
          ]
        : []),
      ...(xsClassic?.ownUser
        ? [
            {
              label: 'Password for XS Classic',
              description: draft.xscPassword ? 'entered' : sameXsClassic && actions.hasXscPassword ? 'stored' : 'asked when you connect',
              run: async () => {
                const typed = await askPassword(title, `Password of ${xsClassic.user}.`);
                return typed === undefined ? undefined : { ...draft, xscPassword: typed || undefined };
              },
            },
          ]
        : []),
      separator('HDI'),
      {
        label: 'HDI container',
        description: hdi?.container ?? 'not used',
        run: async () => {
          const typed = await ask(title, { value: hdi?.container ?? c.schema, prompt: 'Name of the container, which is also the name of its schema. Leave it empty for none.' });
          return typed === undefined ? undefined : change({ hdi: typed.trim() ? { ...c.hdi, container: typed.trim() } : undefined });
        },
      },
      ...(hdi
        ? [
            {
              label: 'User for the HDI container',
              description: c.hdi?.user ?? 'the user of the connection',
              run: async () => {
                const typed = await ask(title, { value: c.hdi?.user, prompt: 'The user that deploys, "hdi_user" in a service key. Leave it empty for the user and password of the connection.' });
                return typed === undefined ? undefined : change({ hdi: { container: hdi.container, user: typed.trim() || undefined } });
              },
            },
          ]
        : []),
      ...(hdi?.ownUser
        ? [
            {
              label: 'Password for the HDI container',
              description: draft.hdiPassword ? 'entered' : hdiLoginOf(c) === hdiLoginOf(first.connection) && actions.hasHdiPassword ? 'stored' : 'asked when you connect',
              run: async () => {
                const typed = await askPassword(title, `Password of ${hdi.user}.`);
                return typed === undefined ? undefined : { ...draft, hdiPassword: typed || undefined };
              },
            },
          ]
        : []),
    ];
    return [
      { label: '$(check) Save', run: save },
      { label: '$(plug) Test Connection', run: () => actions.test(draft) },
      separator(c.binding ? `Service binding: ${c.binding.service ? `${c.binding.service} in ` : ''}${vscode.workspace.asRelativePath(c.binding.file)}` : 'Connection'),
      { label: 'Name', description: c.name, run: () => askText('name', 'Name of the connection, as the status bar shows it') },
      ...(c.binding ? [] : address),
      {
        label: 'Role',
        description: c.role,
        run: async () => {
          const role = await pickRole(title, c.role);
          return role && change({ role });
        },
      },
      ...(c.binding ? [] : targets),
      separator('Encryption'),
      {
        label: 'TLS',
        description: c.tls.enabled ? 'on' : '$(unlock) off: the connection is not encrypted',
        run: async () => ({ ...draft, connection: await toggleTls(c, 'enabled') }),
      },
      ...(checksCertificate
        ? [
            {
              label: 'Check the certificate',
              description: c.tls.validateCertificate ? 'on' : '$(unlock) off: any server is accepted',
              run: async () => ({ ...draft, connection: await toggleTls(c, 'validateCertificate') }),
            },
          ]
        : []),
      ...(checksCertificate && c.tls.validateCertificate
        ? [
            {
              label: 'Certificate authority',
              description: c.tls.caFile ?? (c.tls.ca ? `the one of the service ${c.binding ? 'binding' : 'key'}` : 'the ones that this computer trusts'),
              run: async () => {
                const picked = await pickCaFile(title, c.tls.caFile);
                return picked && change({ tls: { ...c.tls, caFile: picked.caFile, ca: undefined } });
              },
            },
            {
              label: 'Host name in the certificate',
              description: c.tls.certificateHost ?? 'the host',
              run: async () => {
                const typed = await ask(title, { value: c.tls.certificateHost, prompt: 'Needed only when you connect through a tunnel. Leave it empty for the host of the connection.' });
                return typed === undefined ? undefined : change({ tls: { ...c.tls, certificateHost: typed.trim() || undefined } });
              },
            },
          ]
        : []),
      separator('Network'),
      {
        label: 'Proxy',
        description: c.proxy ? `${c.proxy.type} ${c.proxy.user ? `${c.proxy.user} at ` : ''}${c.proxy.host}:${c.proxy.port}` : 'none',
        run: async () => {
          const answer = await askProxy(title, c.proxy);
          return answer && { ...change({ proxy: answer.proxy }), proxyPassword: answer.proxyPassword };
        },
      },
      ...(isNew && vscode.workspace.workspaceFolders && vscode.workspace.isTrusted
        ? [
            separator('Settings'),
            { label: 'Save in', description: PLACE_TEXT[place], run: async () => ({ ...draft, place: place === 'user' ? ('workspace' as const) : ('user' as const) }) },
          ]
        : []),
    ];
  };

  for (;;) {
    const picked = await vscode.window.showQuickPick(items(), {
      title: `${title}: ${draft.connection.user} at ${addressOf(draft.connection)}`,
      placeHolder: 'Choose a value to change it, then save',
      ignoreFocusOut: true,
    });
    if (!picked) {
      if (!isNew && draft === first) return undefined;
      if (await confirm(`Leave without saving ${draft.connection.name}?`, 'Your changes are lost.', 'Discard')) return undefined;
      continue;
    }
    draft = (await picked.run?.()) ?? draft;
    if (saved) return draft;
  }
}
