/** The connections in the setting `hanasql.connections` (`docs/specs/connectivity/connections.md` §1). */

export const ROLES = ['development', 'test', 'productive'] as const;
export type ConnectionRole = (typeof ROLES)[number];

export interface TlsOptions {
  readonly enabled: boolean;
  readonly validateCertificate: boolean;
  /** Path of a PEM file with a certificate authority. */
  readonly caFile?: string;
  /** The certificate authority itself in PEM format, as a service key has it. */
  readonly ca?: string;
  /** The host name that the certificate has to hold, when it is not the one of the connection. */
  readonly certificateHost?: string;
}

export interface ProxyOptions {
  readonly type: 'http' | 'socks5';
  readonly host: string;
  readonly port: number;
  readonly user?: string;
}

/** The XS Classic repository of the system. What is missing has a default (§1.2). */
export interface XsClassicOptions {
  readonly url?: string;
  /** Another user than the one of the connection, with a password of its own. */
  readonly user?: string;
  /** Files are activated when the user saves them; missing when they are not. */
  readonly activateOnSave?: true;
}

/** The HDI container of the connection (§1.3). */
export interface HdiOptions {
  readonly container: string;
  /** Another user than the one of the connection, with a password of its own. */
  readonly user?: string;
}

/** A service in a file (§1.4). */
export interface BindingRef {
  /** The path as the settings have it. */
  readonly file: string;
  /** The name of the service; missing when the file has only one. */
  readonly service?: string;
}

/** What a connection takes from a service binding, without the passwords. */
export interface BindingValues {
  readonly host: string;
  readonly port: number;
  readonly user: string;
  readonly schema?: string;
  readonly ca?: string;
  readonly certificateHost?: string;
  readonly hdi?: HdiOptions;
}

/** Reads the values of a service for an entry in the settings of `place`. */
export type ResolveBinding = (ref: BindingRef, place: Place) => { readonly values: BindingValues } | { readonly problem: string };

/** A connection without its secrets. It has a port or an instance number, never both. */
export interface Connection {
  readonly name: string;
  readonly host: string;
  readonly port?: number;
  readonly instanceNumber?: string;
  readonly database?: string;
  readonly user: string;
  readonly schema?: string;
  readonly role: ConnectionRole;
  readonly tls: TlsOptions;
  readonly proxy?: ProxyOptions;
  readonly xsClassic?: XsClassicOptions;
  readonly hdi?: HdiOptions;
  /** The service whose file has the address, the users and their passwords, and the host name of its certificate. */
  readonly binding?: BindingRef & Pick<TlsOptions, 'certificateHost'>;
}

/** The settings that hold a connection. */
export type Place = 'user' | 'workspace';

/** One element of the setting: a connection, or the reason why it is none. */
export interface ConnectionEntry {
  readonly place: Place;
  /** The position in the array of its place. */
  readonly index: number;
  /** The name for a list, also of an entry with a problem. */
  readonly label: string;
  readonly connection?: Connection;
  readonly problem?: string;
}

/** What VS Code gives for the setting, per place. */
export interface ConnectionLists {
  readonly user: unknown;
  readonly workspace: unknown;
}

export const DEFAULT_TLS: TlsOptions = { enabled: true, validateCertificate: true };

/** The driver uses TLS on this port whatever its options say. */
const TLS_ONLY_PORT = 443;

type Raw = Readonly<Record<string, unknown>>;
const isObject = (value: unknown): value is Raw => typeof value === 'object' && value !== null && !Array.isArray(value);
const isMissing = (value: unknown): boolean => value === undefined || value === null || value === '';

export const isPort = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 65535;
export const isInstanceNumber = (value: unknown): value is string => typeof value === 'string' && /^\d\d$/.test(value);

/** Thrown inside of `parseConnection` alone. */
class Problem extends Error {}

const text = (raw: Raw, key: string, at = ''): string | undefined => {
  const value = raw[key];
  if (isMissing(value)) return undefined;
  if (typeof value !== 'string') throw new Problem(`"${at}${key}" must be a text`);
  return value.trim() || undefined;
};
const requiredText = (raw: Raw, key: string, at = ''): string => {
  const value = text(raw, key, at);
  if (value === undefined) throw new Problem(`"${at}${key}" is missing`);
  return value;
};
const flag = (raw: Raw, key: string, at: string, byDefault = true): boolean => {
  const value = raw[key];
  if (isMissing(value)) return byDefault;
  if (typeof value !== 'boolean') throw new Problem(`"${at}${key}" must be true or false`);
  return value;
};
const part = (raw: Raw, key: string): Raw | undefined => {
  const value = raw[key];
  if (value === undefined || value === null) return undefined;
  if (!isObject(value)) throw new Problem(`"${key}" must be an object`);
  return value;
};

function parseTls(raw: Raw | undefined): TlsOptions {
  if (!raw) return DEFAULT_TLS;
  const [caFile, ca] = [text(raw, 'caFile', 'tls.'), text(raw, 'ca', 'tls.')];
  if (caFile !== undefined && ca !== undefined) throw new Problem('it has both "tls.caFile" and "tls.ca"');
  return {
    enabled: flag(raw, 'enabled', 'tls.'),
    validateCertificate: flag(raw, 'validateCertificate', 'tls.'),
    caFile,
    ...(ca === undefined ? {} : { ca }),
    certificateHost: text(raw, 'certificateHost', 'tls.'),
  };
}

function parseProxy(raw: Raw | undefined): ProxyOptions | undefined {
  if (!raw) return undefined;
  if (raw.type !== 'http' && raw.type !== 'socks5') throw new Problem('"proxy.type" must be "http" or "socks5"');
  const host = requiredText(raw, 'host', 'proxy.');
  if (!isPort(raw.port)) throw new Problem('"proxy.port" must be a number from 1 to 65535');
  return { type: raw.type, host, port: raw.port, user: text(raw, 'user', 'proxy.') };
}

/** The address of an XS Classic server without a slash at the end, or what is wrong with it. */
export function parseXsClassicUrl(typed: string): { readonly url: string } | { readonly problem: string } {
  let url: URL;
  try {
    url = new URL(typed.trim());
  } catch {
    return { problem: 'must be an address, such as https://hana.example.com:4300' };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { problem: 'must start with https:// or http://' };
  if (url.username || url.password) return { problem: 'must not contain a user or password' };
  if (url.search || url.hash) return { problem: 'must not contain "?" or "#"' };
  return { url: url.origin + url.pathname.replace(/\/+$/, '') };
}

function parseXsClassic(raw: Raw | undefined, connection: Connection): XsClassicOptions | undefined {
  if (!raw) return undefined;
  const typed = text(raw, 'url', 'xsClassic.');
  const parsed = typed === undefined ? undefined : parseXsClassicUrl(typed);
  if (parsed && 'problem' in parsed) throw new Problem(`"xsClassic.url" ${parsed.problem}`);
  if (!parsed && !defaultXsClassicUrl(connection)) throw new Problem('"xsClassic.url" is missing, because the port does not show the instance number');
  return { url: parsed?.url, user: text(raw, 'user', 'xsClassic.'), ...(flag(raw, 'activateOnSave', 'xsClassic.', false) ? { activateOnSave: true } : {}) };
}

function parseHdi(raw: Raw | undefined): HdiOptions | undefined {
  return raw && { container: requiredText(raw, 'container', 'hdi.'), user: text(raw, 'user', 'hdi.') };
}

const roleOf = (raw: Raw): ConnectionRole => {
  const role = ROLES.find((r) => r === raw.role);
  if (!role) throw new Problem(`"role" must be one of ${ROLES.map((r) => `"${r}"`).join(', ')}`);
  return role;
};

/** The keys that an entry with a service binding cannot have: the file has the values, or they make no sense with it. */
const NOT_WITH_BINDING = ['host', 'port', 'instanceNumber', 'database', 'user', 'schema', 'hdi', 'xsClassic'];

/** A connection with the values of its service. Of its TLS options, the settings win over the file. */
export function withBinding({ name, role, tls, proxy }: Pick<Connection, 'name' | 'role' | 'tls' | 'proxy'>, { file, service }: BindingRef, values: BindingValues): Connection {
  const { host, port, user, schema, ca, certificateHost, hdi } = values;
  const { ca: _, ...own } = tls;
  return {
    name,
    host,
    port,
    user,
    schema,
    role,
    tls: { ...own, ...(tls.caFile || !ca ? {} : { ca }), certificateHost: tls.certificateHost ?? certificateHost },
    proxy,
    hdi,
    binding: { file, service, certificateHost },
  };
}

const TLS_NEEDED = 'port 443 always uses TLS, so "tls.enabled" cannot be false';

function parseBound(raw: Raw, binding: Raw, resolve: (ref: BindingRef) => ReturnType<ResolveBinding>): Connection {
  const name = requiredText(raw, 'name');
  const extra = NOT_WITH_BINDING.find((key) => !isMissing(raw[key]));
  if (extra) throw new Problem(`it has both "binding" and "${extra}"`);
  const role = roleOf(raw);
  const tls = parseTls(part(raw, 'tls'));
  if (tls.ca !== undefined) throw new Problem('it has both "binding" and "tls.ca"');
  const ref = { file: requiredText(binding, 'file', 'binding.'), service: text(binding, 'service', 'binding.') };
  const proxy = parseProxy(part(raw, 'proxy'));
  const found = resolve(ref);
  if ('problem' in found) throw new Problem(found.problem);
  if (!tls.enabled && found.values.port === TLS_ONLY_PORT) throw new Problem(TLS_NEEDED);
  return withBinding({ name, role, tls, proxy }, ref, found.values);
}

function parse(raw: unknown, resolve: (ref: BindingRef) => ReturnType<ResolveBinding>): Connection {
  if (!isObject(raw)) throw new Problem('it is not an object');
  const binding = part(raw, 'binding');
  if (binding) return parseBound(raw, binding, resolve);
  const name = requiredText(raw, 'name');
  const host = requiredText(raw, 'host');
  const { port, instanceNumber } = raw;
  if (!isMissing(port) && !isMissing(instanceNumber)) throw new Problem('it has both "port" and "instanceNumber"');
  if (isMissing(port) && isMissing(instanceNumber)) throw new Problem('"port" or "instanceNumber" is missing');
  if (!isMissing(port) && !isPort(port)) throw new Problem('"port" must be a number from 1 to 65535');
  if (!isMissing(instanceNumber) && !isInstanceNumber(instanceNumber)) throw new Problem('"instanceNumber" must be two digits in quotes, such as "00"');
  const role = roleOf(raw);
  const tls = parseTls(part(raw, 'tls'));
  if (!tls.enabled && port === TLS_ONLY_PORT) throw new Problem(TLS_NEEDED);
  const connection: Connection = {
    name,
    host,
    ...(isPort(port) ? { port } : { instanceNumber: instanceNumber as string }),
    database: text(raw, 'database'),
    user: requiredText(raw, 'user'),
    schema: text(raw, 'schema'),
    role,
    tls,
    proxy: parseProxy(part(raw, 'proxy')),
  };
  const xsClassic = parseXsClassic(part(raw, 'xsClassic'), connection);
  const hdi = parseHdi(part(raw, 'hdi'));
  return { ...connection, ...(xsClassic ? { xsClassic } : {}), ...(hdi ? { hdi } : {}) };
}

const NO_BINDINGS: ResolveBinding = () => ({ problem: 'service bindings cannot be read here' });

/** The connection of one element of the setting of `place`, or what is wrong with it. */
export function parseConnection(raw: unknown, resolve: ResolveBinding = NO_BINDINGS, place: Place = 'user'): Connection | { readonly problem: string } {
  try {
    return parse(raw, (ref) => resolve(ref, place));
  } catch (error) {
    if (error instanceof Problem) return { problem: error.message };
    throw error;
  }
}

/**
 * The entries of both places, those of the workspace first. A connection of the workspace hides the one of the user with
 * the same name. In an untrusted workspace its list does not count.
 */
export function readConnections(lists: ConnectionLists, trusted: boolean, resolve?: ResolveBinding): ConnectionEntry[] {
  const entries: ConnectionEntry[] = [];
  for (const place of trusted ? (['workspace', 'user'] as const) : (['user'] as const)) {
    const list = lists[place];
    if (!Array.isArray(list)) continue;
    const names = new Set<string>();
    list.forEach((raw: unknown, index) => {
      const parsed = parseConnection(raw, resolve, place);
      if ('problem' in parsed) {
        const name = isObject(raw) && typeof raw.name === 'string' && raw.name.trim();
        entries.push({ place, index, label: name || `Entry ${index + 1}`, problem: parsed.problem });
      } else if (names.has(parsed.name)) {
        entries.push({ place, index, label: parsed.name, problem: 'another entry has the same name' });
      } else {
        names.add(parsed.name);
        if (entries.some((e) => e.connection?.name === parsed.name)) return;
        entries.push({ place, index, label: parsed.name, connection: parsed });
      }
    });
  }
  return entries;
}

/** The element of the setting for `connection`, without the values that are the default. */
export function toSetting(connection: Connection): Record<string, unknown> {
  const { tls, proxy, binding, ...others } = connection;
  // the values of the file stay there
  const rest = binding ? { name: others.name, role: others.role, binding: { file: binding.file, service: binding.service } } : others;
  const tlsSetting = {
    ...(tls.enabled ? {} : { enabled: false }),
    ...(tls.validateCertificate ? {} : { validateCertificate: false }),
    ...(tls.caFile ? { caFile: tls.caFile } : {}),
    ...(tls.ca && !binding ? { ca: tls.ca } : {}),
    ...(tls.certificateHost && tls.certificateHost !== binding?.certificateHost ? { certificateHost: tls.certificateHost } : {}),
  };
  const setting = { ...rest, ...(Object.keys(tlsSetting).length ? { tls: tlsSetting } : {}), ...(proxy ? { proxy: { ...proxy } } : {}) };
  // the settings are JSON, which has no undefined
  return JSON.parse(JSON.stringify(setting)) as Record<string, unknown>;
}

/** The keys of the setting that the extension writes. Others in an entry are kept as they are. */
const KEYS = ['name', 'host', 'port', 'instanceNumber', 'database', 'user', 'schema', 'role', 'tls', 'proxy', 'xsClassic', 'hdi', 'binding'];

/** The element `before` with the values of `connection`. */
export function updatedSetting(before: unknown, connection: Connection): Record<string, unknown> {
  const others = isObject(before) ? Object.entries(before).filter(([key]) => !KEYS.includes(key)) : [];
  return { ...toSetting(connection), ...Object.fromEntries(others) };
}

/** The port to connect to (§1.1). */
export const portOf = ({ port, instanceNumber, database }: Pick<Connection, 'port' | 'instanceNumber' | 'database'>): number =>
  port ?? Number(`3${instanceNumber}${database ? '13' : '15'}`);

/** `<host>:<port>`. */
export const serverOf = (connection: Connection): string => `${connection.host.includes(':') ? `[${connection.host}]` : connection.host}:${portOf(connection)}`;

/** `<host>:<port>`, with the database when there is one. */
export const addressOf = (connection: Connection): string => `${serverOf(connection)}${connection.database ? ` / ${connection.database}` : ''}`;

/** The address of XS Classic when the settings have none (§1.2); `undefined` when the port does not show the instance number. */
export function defaultXsClassicUrl({ host, port, instanceNumber }: Pick<Connection, 'host' | 'port' | 'instanceNumber'>): string | undefined {
  const instance = instanceNumber ?? /^3(\d\d)\d\d$/.exec(String(port))?.[1];
  return instance && `https://${host.includes(':') ? `[${host}]` : host}:43${instance}`;
}

export interface XsClassicAccess {
  readonly url: string;
  readonly user: string;
  /** The user has a password of its own. */
  readonly ownUser: boolean;
  /** The host of the address, without the brackets of an IPv6 address. */
  readonly host: string;
  /** The host name that the certificate has to hold. The one of the connection counts for its host alone. */
  readonly certificateHost?: string;
}

/** Where XS Classic is and who logs in; `undefined` for a connection without it. */
export function xsClassicOf(connection: Connection): XsClassicAccess | undefined {
  const { xsClassic, user, tls } = connection;
  const url = xsClassic && (xsClassic.url ?? defaultXsClassicUrl(connection));
  if (!url) return undefined;
  const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
  return {
    url,
    user: xsClassic.user ?? user,
    ownUser: xsClassic.user !== undefined && xsClassic.user !== user,
    host,
    certificateHost: host === connection.host.toLowerCase() ? tls.certificateHost : undefined,
  };
}

export interface HdiAccess {
  readonly container: string;
  readonly user: string;
  /** The user has a password of its own. */
  readonly ownUser: boolean;
}

/** The HDI container and who deploys to it; `undefined` for a connection without one. */
export function hdiOf({ hdi, user }: Connection): HdiAccess | undefined {
  return hdi && { container: hdi.container, user: hdi.user ?? user, ownUser: hdi.user !== undefined && hdi.user !== user };
}

/** The connection for a session of the user of the HDI container. Its statements name the schema of the container API. */
export const asHdiUser = (connection: Connection): Connection => ({ ...connection, user: hdiOf(connection)?.user ?? connection.user, schema: undefined });

export const isEncrypted = (url: string): boolean => /^https:/i.test(url);

/** What is less safe than the defaults; `undefined` for encrypted access with a validated certificate. */
export function tlsWarning(connection: Connection): string | undefined {
  const { enabled, validateCertificate } = connection.tls;
  const xsClassic = xsClassicOf(connection);
  const warnings = [
    ...(!enabled ? ['not encrypted'] : !validateCertificate ? ['the certificate is not checked'] : []),
    ...(xsClassic && !isEncrypted(xsClassic.url) ? ['XS Classic is not encrypted'] : []),
  ];
  return warnings.join(', ') || undefined;
}

/** The parts of a connection that say who logs in where. */
export const loginOf = (c: Connection): string =>
  JSON.stringify([c.host.toLowerCase(), c.port ?? null, c.instanceNumber ?? null, c.database ?? null, c.user]);

/** The same for the user of the HDI container. */
export const hdiLoginOf = (c: Connection): string => loginOf(asHdiUser(c));

/**
 * The key of the secrets of a connection (§2). It has everything that decides who receives the password, and not the
 * name: another connection with the same name does not get it.
 */
export const credentialKey = (c: Connection): string => {
  const xsClassic = xsClassicOf(c);
  const hdi = hdiOf(c);
  return JSON.stringify([
    loginOf(c),
    [c.tls.enabled, c.tls.validateCertificate, c.tls.caFile ?? null, c.tls.certificateHost ?? null, ...(c.tls.ca ? [c.tls.ca] : [])],
    c.proxy ? [c.proxy.type, c.proxy.host.toLowerCase(), c.proxy.port, c.proxy.user ?? null] : null,
    ...(xsClassic ? [[xsClassic.url, xsClassic.user]] : []),
    ...(hdi?.ownUser ? [{ hdi: hdi.user }] : []),
  ]);
};

/** Splits what the user typed as the host: `host`, `host:port`, `[<IPv6>]:port` or an IPv6 address. */
export function parseHost(typed: string): { readonly host: string; readonly port?: number } | undefined {
  const value = typed.trim();
  const match = /^\[([0-9a-f:.]+)\](?::(\d+))?$/i.exec(value) ?? /^([^\s:/@[\]]+)(?::(\d+))?$/.exec(value);
  if (!match) return /^[0-9a-f:.]+$/i.test(value) && value.includes('::') ? { host: value } : undefined;
  if (match[2] === undefined) return { host: match[1] };
  const port = Number(match[2]);
  return isPort(port) ? { host: match[1], port } : undefined;
}

/** Reads what the user typed as the port: two digits are an instance number (§4). */
export function parsePort(typed: string): Pick<Connection, 'port' | 'instanceNumber'> | undefined {
  const value = typed.trim();
  if (isInstanceNumber(value)) return { instanceNumber: value };
  return /^\d{3,5}$/.test(value) && isPort(Number(value)) ? { port: Number(value) } : undefined;
}

/** The connections of both places, also those that another one with their name hides. */
export const allConnections = ({ user, workspace }: ConnectionLists, resolve?: ResolveBinding): Connection[] =>
  [{ user, workspace: undefined }, { user: undefined, workspace }].flatMap((lists) => readConnections(lists, true, resolve).flatMap(({ connection }) => connection ?? []));

/** The keys of the secrets that the connections of both places use. */
export const usedKeys = (lists: ConnectionLists, resolve?: ResolveBinding): Set<string> => new Set(allConnections(lists, resolve).map(credentialKey));
