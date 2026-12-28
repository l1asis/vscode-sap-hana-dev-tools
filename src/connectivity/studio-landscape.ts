/** The list of systems that SAP HANA studio exports (`docs/specs/connectivity/connections.md` §7). */
import { parseXmlTree, type XmlElementNode } from '../analyzer/xml-parser';
import { DEFAULT_TLS, parseHost, portOf, type Connection } from './connection-settings';

/** A connection of the file. The file has no role, and the name is given once the user has chosen the systems. */
export type StudioConnection = Omit<Connection, 'name' | 'role'>;

export interface StudioSystem {
  /** The system as studio shows it, such as `T1@DEV`. */
  readonly label: string;
  /** The user of the file, empty for a login with the one of the operating system. */
  readonly user: string;
  /** The folders in studio, joined with ` / `. */
  readonly folder?: string;
  readonly description?: string;
  readonly connection?: StudioConnection;
  /** Why the system cannot be imported. */
  readonly problem?: string;
  /** It has JDBC options that are not imported. */
  readonly otherOptions?: true;
  /** Studio accepts every host name in the certificate, which a connection cannot. */
  readonly anyCertificateHost?: true;
}

export type Landscape = { readonly systems: readonly StudioSystem[] } | { readonly problem: string };

const ROOTS = ['navigator', 'hdbstudio'];

const valueOf = (element: XmlElementNode | undefined, name: string): string => element?.attrMap.get(name)?.value.trim() ?? '';
const childOf = (element: XmlElementNode, name: string): XmlElementNode | undefined => element.children.find((c) => c.tagName === name);

/** The levels of folders that a list shows. */
const MAX_FOLDERS = 10;

/** The names of the folders around a system, from the outside. */
function folderOf(system: XmlElementNode): string {
  const names: string[] = [];
  for (let at = system.parent; at?.tagName === 'folder' && names.length < MAX_FOLDERS; at = at.parent) names.unshift(valueOf(at, 'name'));
  return names.filter(Boolean).join(' / ');
}

/** The folder and the position of each system in the tree, by its reference in capitals. */
function placesOf(tree: XmlElementNode | undefined): Map<string, { readonly folder: string; readonly order: number }> {
  const places = new Map<string, { folder: string; order: number }>();
  const open = tree ? [tree] : [];
  // a stack instead of a recursion: the depth is up to the file
  for (let element = open.pop(); element; element = open.pop()) {
    if (element.tagName === 'sapsystem') places.set(valueOf(element, 'name').toUpperCase(), { folder: folderOf(element), order: places.size });
    for (let i = element.children.length - 1; i >= 0; i--) open.push(element.children[i]);
  }
  return places;
}

/** The host name for the certificate that stands for every one. */
const ANY_HOST = '*';

/** The schema of `currentSchema=<schema>`. Several options are not taken apart. */
const schemaOf = (options: string): string | undefined => /^currentschema=([^&;="\s]+)$/i.exec(options)?.[1];

type ReadSystem = Pick<StudioSystem, 'connection' | 'problem' | 'anyCertificateHost'>;

function readConnection(system: XmlElementNode, options: string): ReadSystem {
  const jdbc = childOf(system, 'jdbc');
  const host = parseHost(valueOf(system, 'hostname'));
  if (!host || host.port !== undefined) return { problem: 'the host name is missing or not valid' };
  const instance = valueOf(system, 'instancenumber');
  if (!/^\d{1,2}$/.test(instance)) return { problem: 'the instance number is missing or not valid' };
  const instanceNumber = instance.padStart(2, '0');
  const database = valueOf(system, 'databasename');
  const type = valueOf(system, 'databasetype').toUpperCase() || (database ? 'USERDB' : 'SINGLEDB');
  if (type !== 'SINGLEDB' && type !== 'SYSTEMDB' && type !== 'USERDB') return { problem: `the type of the database, ${type}, is not known` };
  if (type === 'USERDB' && !database) return { problem: 'the name of the tenant database is missing' };
  const user = valueOf(system, 'username');
  if (!user || valueOf(jdbc, 'externally') === 'true') return { problem: 'it logs in with the user of the operating system, which is not supported' };
  const encrypted = valueOf(system, 'ssl') !== 'false';
  const certificateHost = encrypted ? valueOf(jdbc, 'hostname_crtf') : '';
  const schema = schemaOf(options);
  return {
    connection: {
      host: host.host,
      ...(type === 'SYSTEMDB' ? { port: Number(`3${instanceNumber}13`) } : { instanceNumber }),
      ...(type === 'USERDB' ? { database } : {}),
      user,
      ...(schema ? { schema } : {}),
      tls: {
        enabled: encrypted,
        // studio leaves the attribute out when the certificate is not checked
        validateCertificate: !encrypted || !jdbc || valueOf(jdbc, 'validate_crtf') === 'true',
        ...(certificateHost && certificateHost !== ANY_HOST ? { certificateHost } : {}),
      },
    },
    ...(certificateHost === ANY_HOST ? { anyCertificateHost: true } : {}),
  };
}

function readSystem(system: XmlElementNode): StudioSystem {
  const type = valueOf(system, 'databasetype').toUpperCase();
  const database = type === 'SYSTEMDB' ? type : valueOf(system, 'databasename');
  const sid = valueOf(system, 'systemname') || valueOf(system, 'hostname') || 'System without a name';
  const options = valueOf(childOf(system, 'jdbc'), 'custom_args');
  return {
    label: database ? `${database}@${sid}` : sid,
    user: valueOf(system, 'username'),
    description: valueOf(system, 'description') || undefined,
    ...readConnection(system, options),
    ...(options && !schemaOf(options) ? { otherOptions: true } : {}),
  };
}

/** The name of a system in the tree. Version 1.0 has no database in it. */
function referencesOf(system: XmlElementNode): string[] {
  const type = valueOf(system, 'databasetype');
  const [sid, host, user] = ['systemname', 'hostname', 'username'].map((name) => valueOf(system, name));
  const instance = valueOf(system, 'instancenumber').padStart(2, '0');
  const database = valueOf(system, 'databasename') || type;
  return [[sid, host, instance, database, user], [sid, host, instance, user]].map((parts) => parts.join(':').toUpperCase());
}

/** Reads the text of an export, or says why it is none. */
export function parseLandscape(text: string): Landscape {
  const { roots, errors } = parseXmlTree(text);
  const root = roots.find(({ tagName }) => ROOTS.includes(tagName));
  if (!root) return { problem: 'it is not a list of systems from SAP HANA studio' };
  if (errors.length) return { problem: `it is damaged: line ${text.slice(0, errors[0].start).split('\n').length}: ${errors[0].message}` };
  const elements = childOf(root, 'sapsystems')?.children.filter(({ tagName }) => tagName === 'sapsystem') ?? [];
  if (!elements.length) return { problem: 'it has no systems' };
  const places = placesOf(childOf(root, 'tree'));
  const systems = elements.map((element) => {
    const place = referencesOf(element).flatMap((reference) => places.get(reference) ?? [])[0];
    return { system: { ...readSystem(element), folder: place?.folder || undefined }, order: place?.order ?? places.size };
  });
  return { systems: systems.sort((a, b) => a.order - b.order).map(({ system }) => system) };
}

/** Says who logs in to which database. Two connections with the same text lead to the same place. */
export function targetOf(connection: Pick<Connection, 'host' | 'port' | 'instanceNumber' | 'database' | 'user'>): string {
  const database = connection.database?.toUpperCase();
  // the port of the system database leads to it without its name
  return JSON.stringify([connection.host.toLowerCase(), portOf(connection), database === 'SYSTEMDB' ? null : database ?? null, connection.user.toUpperCase()]);
}

/** A name that is not in `taken`: the label, with the user, or with a number as well. */
export function freeName({ label, user }: Pick<StudioSystem, 'label' | 'user'>, taken: ReadonlySet<string>): string {
  const withUser = `${label} (${user})`;
  if (!taken.has(label)) return label;
  let name = withUser;
  for (let n = 2; taken.has(name); n++) name = `${withUser} ${n}`;
  return name;
}

/** What the user decides for the systems whose encryption is weaker than the default (§7.3). */
export interface TlsChoice {
  readonly withoutEncryption: boolean;
  readonly anyCertificate: boolean;
}

/** The connection with TLS as the user wants it. Without a decision for less, it is encrypted and the certificate checked. */
export function withTls<T extends Pick<Connection, 'tls'>>(connection: T, choice: TlsChoice): T {
  const { tls } = connection;
  if (!tls.enabled) return choice.withoutEncryption ? connection : { ...connection, tls: DEFAULT_TLS };
  return tls.validateCertificate || choice.anyCertificate ? connection : { ...connection, tls: { ...tls, validateCertificate: true } };
}
