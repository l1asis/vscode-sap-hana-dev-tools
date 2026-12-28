/** The prompts that import the systems of an export of SAP HANA studio (`docs/specs/connectivity/connections.md` §7). */
import * as vscode from 'vscode';
import { escapeIcons } from './connection-choice';
import { addressOf, tlsWarning, type Connection, type ConnectionRole, type Place } from './connection-settings';
import { freeName, parseLandscape, targetOf, withTls, type StudioConnection, type StudioSystem } from './studio-landscape';
import { confirm, pickRole, PLACE_TEXT } from './vscode-connection-form';

const TITLE = 'Import SAP HANA Connections';
const MAX_BYTES = 10 * 1024 * 1024;
/** The lines that a message shows at most. */
const MAX_LINES = 15;

/** What the settings of both places have already. */
export interface Existing {
  readonly names: ReadonlySet<string>;
  readonly connections: readonly Connection[];
}

export interface Import {
  readonly connections: readonly Connection[];
  readonly place: Place;
  /** What was not imported and why, line by line. */
  readonly notes: readonly string[];
}

type Importable = StudioSystem & { readonly connection: StudioConnection };

const count = (n: number, what: string): string => `${n} ${what}${n === 1 ? '' : 's'}`;
const shortList = (lines: readonly string[]): string =>
  [...lines.slice(0, MAX_LINES), ...(lines.length > MAX_LINES ? [`… and ${lines.length - MAX_LINES} more`] : [])].join('\n');
const titleOf = ({ label, user }: StudioSystem): string => (user ? `${label} (${user})` : label);

async function readFile(uri: vscode.Uri): Promise<readonly StudioSystem[]> {
  const name = uri.path.slice(uri.path.lastIndexOf('/') + 1);
  if ((await vscode.workspace.fs.stat(uri)).size > MAX_BYTES) throw new Error(`${name} cannot be imported: it has more than 10 MB.`);
  const landscape = parseLandscape(new TextDecoder().decode(await vscode.workspace.fs.readFile(uri)));
  if ('problem' in landscape) throw new Error(`${name} cannot be imported: ${landscape.problem}.`);
  return landscape.systems;
}

/** Splits the systems into those that can be imported, and the reasons why the others cannot. */
function sortOut(systems: readonly StudioSystem[], existing: Existing): { readonly importable: Importable[]; readonly leftOut: string[] } {
  const known = new Set(existing.connections.map(targetOf));
  const importable: Importable[] = [];
  const leftOut: string[] = [];
  for (const system of systems) {
    const { connection, problem } = system;
    const target = connection && targetOf(connection);
    if (!connection || !target) leftOut.push(`${titleOf(system)}: not imported, ${problem}`);
    else if (known.has(target)) leftOut.push(`${titleOf(system)}: not imported, it is saved already`);
    else {
      known.add(target);
      importable.push({ ...system, connection });
    }
  }
  return { importable, leftOut };
}

const describe = (connection: StudioConnection): string => `${connection.user} at ${addressOf({ ...connection, name: '', role: 'development' })}`;

async function pickSystems(systems: readonly Importable[], leftOut: number): Promise<readonly Importable[] | undefined> {
  const items = systems.map((system) => ({
    label: escapeIcons(system.label),
    description: escapeIcons(describe(system.connection)),
    detail: escapeIcons([system.folder, system.description].filter(Boolean).join(' · ')) || undefined,
    picked: true,
    system,
  }));
  const picked = await vscode.window.showQuickPick(items, {
    title: TITLE,
    placeHolder: `Choose the systems to import${leftOut ? `. ${count(leftOut, 'other')} cannot be imported; the reasons follow at the end` : ''}`,
    canPickMany: true,
    matchOnDescription: true,
    matchOnDetail: true,
    ignoreFocusOut: true,
  });
  return picked?.length ? picked.map(({ system }) => system) : undefined;
}

/** Asks what to do with the systems that have less than the default encryption. `undefined` when the user stops. */
async function askTls(systems: readonly Importable[]): Promise<readonly Importable[] | undefined> {
  const ask = async (weak: readonly Importable[], text: string, detail: string, safe: string, less: string): Promise<boolean | undefined> => {
    if (!weak.length) return false;
    const picked = await vscode.window.showWarningMessage(text, { modal: true, detail: `${detail}\n\n${shortList(weak.map(titleOf))}` }, safe, less);
    return picked === undefined ? undefined : picked === less;
  };
  const plain = systems.filter(({ connection }) => !connection.tls.enabled);
  const withoutEncryption = await ask(
    plain,
    `SAP HANA studio connects to ${count(plain.length, 'system')} without encryption. Turn it on?`,
    'Without encryption, everyone on the way to the server can read the data. With it, the certificate of the server is checked as well. You can change this later for each connection.',
    'Turn On Encryption',
    'Import Without Encryption',
  );
  if (withoutEncryption === undefined) return undefined;
  const unchecked = systems.filter(({ connection }) => connection.tls.enabled && !connection.tls.validateCertificate);
  const anyCertificate = await ask(
    unchecked,
    `SAP HANA studio does not check the certificate of ${count(unchecked.length, 'system')}. Check it from now on?`,
    'Without the check, another server can pretend to be the system and receive your login. You can change this later for each connection.',
    'Check Certificates',
    'Accept Any Certificate',
  );
  if (anyCertificate === undefined) return undefined;
  return systems.map((system) => ({ ...system, connection: withTls(system.connection, { withoutEncryption, anyCertificate }) }));
}

function named(systems: readonly Importable[], existing: Existing, role: ConnectionRole): Connection[] {
  const taken = new Set(existing.names);
  return systems.map((system) => {
    const name = freeName(system, taken);
    taken.add(name);
    return { name, ...system.connection, role };
  });
}

/** Shows the connections until the user imports or leaves them. A click on one changes its role. */
async function review(first: readonly Connection[]): Promise<Pick<Import, 'connections' | 'place'> | undefined> {
  let connections = first;
  let place: Place = 'user';
  const save = { label: `$(check) Import ${count(first.length, 'Connection')}` };
  for (;;) {
    const where = { label: 'Save in', description: PLACE_TEXT[place] };
    const rows = connections.map((connection, index) => {
      const warning = tlsWarning(connection);
      return {
        label: escapeIcons(connection.name),
        description: `${connection.role}${warning ? ` · $(unlock) ${warning}` : ''}`,
        detail: escapeIcons(describe(connection)),
        index,
      };
    });
    const picked = await vscode.window.showQuickPick<vscode.QuickPickItem & { index?: number }>(
      [
        save,
        ...(vscode.workspace.workspaceFolders && vscode.workspace.isTrusted ? [where] : []),
        { label: 'Connections', kind: vscode.QuickPickItemKind.Separator },
        ...rows,
      ],
      { title: TITLE, placeHolder: 'Choose a connection to change its role, then import them', ignoreFocusOut: true },
    );
    if (picked === save) return { connections, place };
    if (picked === where) place = place === 'user' ? 'workspace' : 'user';
    else if (picked?.index !== undefined) {
      const { index } = picked;
      const role = await pickRole(`Role of ${connections[index].name}`, connections[index].role);
      if (role) connections = connections.map((connection, i) => (i === index ? { ...connection, role } : connection));
    } else if ((connections === first && place === 'user') || (await confirm('Leave without importing the connections?', 'Your changes are lost.', 'Discard'))) return undefined;
  }
}

/** Asks for the file and for all that it does not say. `undefined` when the user stops, or when nothing can be imported. */
export async function askImport(existing: Existing): Promise<Import | undefined> {
  const files = await vscode.window.showOpenDialog({ title: `${TITLE}: Export of SAP HANA Studio`, openLabel: 'Import', filters: { 'XML files': ['xml'], 'All files': ['*'] } });
  if (!files?.length) return undefined;
  const { importable, leftOut } = sortOut(await readFile(files[0]), existing);
  if (!importable.length) {
    void vscode.window.showInformationMessage('SAP HANA: no system of the file can be imported.', { modal: true, detail: shortList(leftOut) });
    return undefined;
  }
  const chosen = await pickSystems(importable, leftOut.length);
  const role = chosen && (await pickRole(`${TITLE}: Role of ${chosen.length === 1 ? chosen[0].label : `All ${chosen.length} Systems`}`));
  const systems = role && (await askTls(chosen));
  const result = systems && (await review(named(systems, existing, role)));
  if (!result) return undefined;
  const options = systems.filter(({ otherOptions }) => otherOptions).map((system) => `${titleOf(system)}: imported without its JDBC options`);
  const names = systems
    .filter(({ anyCertificateHost, connection }) => anyCertificateHost && connection.tls.validateCertificate)
    .map((system) => `${titleOf(system)}: the certificate has to hold the name of the host now, studio accepts any name`);
  return { ...result, notes: [...leftOut, ...options, ...names] };
}

export function showImported({ connections, notes }: Import): void {
  const text = `SAP HANA: ${count(connections.length, 'connection')} imported. The passwords are asked for when you connect.`;
  // not awaited: the command is done
  if (notes.length) void vscode.window.showInformationMessage(text, { modal: true, detail: shortList(notes) });
  else void vscode.window.showInformationMessage(text);
}
