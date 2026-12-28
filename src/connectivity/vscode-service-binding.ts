/** The prompts that make a connection of a service binding or a service key (`docs/specs/connectivity/service-bindings.md` §6). */
import * as vscode from 'vscode';
import type { BindingFiles } from './binding-files';
import { escapeIcons } from './connection-choice';
import { DEFAULT_TLS, withBinding, type BindingValues, type Connection } from './connection-settings';
import { gitExposureOf } from './git-exposure';
import { parseServiceKey, type BoundService, type Services } from './service-binding';
import { pickRole, type Draft } from './vscode-connection-form';

export const BINDING_TITLE = 'Add SAP HANA Connection from a Service Binding';
const FILES = '**/{default-env.json,.env}';
const NOT_IN = '**/node_modules/**';
/** The most files that are read. */
const MAX_FILES = 200;

type UsableService = BoundService & { readonly values: BindingValues };
interface Picked {
  readonly service: UsableService;
  /** Missing for a pasted service key. */
  readonly file?: string;
}

const relative = (file: string): string => vscode.workspace.asRelativePath(vscode.Uri.file(file));

const describe = ({ values, problem }: BoundService): string =>
  values ? `${values.hdi ? `container ${values.hdi.container}` : `user ${values.user}`} · ${values.host}:${values.port}` : `$(warning) ${escapeIcons(problem ?? '')}`;

const nameOf = ({ name, values }: BoundService): string => name ?? values?.hdi?.container ?? values?.schema ?? values?.host ?? 'Service';

interface ServiceItem extends vscode.QuickPickItem {
  readonly from?: { readonly service?: BoundService; readonly problem?: string; readonly file?: string };
}

const itemsOf = (services: Services, file?: string): ServiceItem[] => {
  const detail = file === undefined ? undefined : escapeIcons(relative(file));
  if ('problem' in services) return [{ label: detail ?? '', description: `$(warning) ${services.problem}`, from: { file, problem: services.problem } }];
  return services.services.map((service) => ({ label: escapeIcons(nameOf(service)), description: describe(service), detail, from: { service, file } }));
};

/** The services of the files in the workspace, in the order of their paths. Files without a binding are left out. */
async function findServices(files: BindingFiles): Promise<ServiceItem[]> {
  // also files that a setting hides: people hide the ones with passwords
  const uris = await vscode.workspace.findFiles(FILES, NOT_IN, MAX_FILES);
  const paths = uris.filter(({ scheme }) => scheme === 'file').map(({ fsPath }) => fsPath);
  return paths.sort().flatMap((file) => {
    const services = files.read(file, true);
    return 'problem' in services && services.unrelated ? [] : itemsOf(services, file);
  });
}

/** The service of an item, or `undefined` after a message about its problem. */
async function usable({ from }: ServiceItem): Promise<Picked | undefined> {
  const { service, file, problem = service?.problem } = from!;
  const { values } = service ?? {};
  if (service && values) return { service: { ...service, values }, file };
  const open = 'Open File';
  const text = `SAP HANA: ${file === undefined ? 'the service key' : relative(file)} cannot be used: ${service?.name ? `${service.name}: ` : ''}${problem}.`;
  const picked = await vscode.window.showErrorMessage(text, ...(file === undefined ? [] : [open]));
  if (picked === open) await vscode.window.showTextDocument(vscode.Uri.file(file!));
  return undefined;
}

/** The only service, or the one that the user picks. */
async function pickOne(services: Services, file?: string): Promise<Picked | undefined> {
  const items = itemsOf(services, file);
  const item = items.length === 1 ? items[0] : await vscode.window.showQuickPick(items, { title: BINDING_TITLE, placeHolder: 'Choose the service', ignoreFocusOut: true });
  return item && usable(item);
}

async function pasteKey(): Promise<Picked | undefined> {
  const text = await vscode.window.showInputBox({
    title: BINDING_TITLE,
    prompt: 'Paste the output of "xs service-key" or "cf service-key", or only its JSON. The passwords are kept in the secret storage of VS Code.',
    password: true,
    ignoreFocusOut: true,
    validateInput: (typed) => {
      const parsed = parseServiceKey(typed);
      return 'problem' in parsed ? `This cannot be used: ${parsed.problem}.` : undefined;
    },
  });
  return text === undefined ? undefined : pickOne(parseServiceKey(text));
}

async function chooseFile(files: BindingFiles): Promise<Picked | undefined> {
  const chosen = await vscode.window.showOpenDialog({ title: `${BINDING_TITLE}: File with VCAP_SERVICES or a Service Key`, openLabel: 'Use File' });
  return chosen?.length ? pickOne(files.read(chosen[0].fsPath, true), chosen[0].fsPath) : undefined;
}

async function pickService(files: BindingFiles): Promise<Picked | undefined> {
  const found = await findServices(files);
  const paste: ServiceItem = { label: '$(clippy) Paste a Service Key…' };
  const choose: ServiceItem = { label: '$(folder-opened) Choose a File…' };
  const item = await vscode.window.showQuickPick([...found, ...(found.length ? [{ label: '', kind: vscode.QuickPickItemKind.Separator }] : []), paste, choose], {
    title: BINDING_TITLE,
    placeHolder: found.length ? 'Choose the service of your database or HDI container' : 'No default-env.json or .env in the workspace has a service for SAP HANA',
    matchOnDescription: true,
    matchOnDetail: true,
    ignoreFocusOut: true,
  });
  if (item === paste) return pasteKey();
  if (item === choose) return chooseFile(files);
  return item && usable(item);
}

/** Asks whether to follow a service that turns off a part of TLS. `undefined` when the user stops. */
async function askTls({ encryption, certificate }: BoundService['weak']): Promise<Connection['tls'] | undefined> {
  const ask = async (text: string, detail: string, safe: string, less: string): Promise<boolean | undefined> => {
    const picked = await vscode.window.showWarningMessage(text, { modal: true, detail }, safe, less);
    return picked === undefined ? undefined : picked === less;
  };
  if (encryption) {
    const detail = 'Without encryption, everyone on the way to the server can read the data. With it, the certificate of the server is checked as well.';
    const off = await ask('The service connects without encryption. Turn it on?', detail, 'Turn On Encryption', 'Connect Without Encryption');
    return off === undefined ? undefined : { ...DEFAULT_TLS, enabled: !off };
  }
  if (certificate) {
    const detail = 'Without the check, another server can pretend to be the system and receive your login.';
    const any = await ask('The service does not check the certificate of the server. Check it?', detail, 'Check the Certificate', 'Accept Any Certificate');
    return any === undefined ? undefined : { ...DEFAULT_TLS, validateCertificate: !any };
  }
  return DEFAULT_TLS;
}

function freeName(name: string, taken: ReadonlySet<string>): string {
  let free = name;
  for (let n = 2; taken.has(free); n++) free = `${name} ${n}`;
  return free;
}

/** Asks for the service and for all that it does not say. `undefined` when the user stops. */
export async function askServiceBinding(files: BindingFiles, taken: ReadonlySet<string>): Promise<Draft | undefined> {
  const picked = await pickService(files);
  if (!picked) return undefined;
  const { service, file } = picked;
  const name = nameOf(service);
  const role = await pickRole(`${BINDING_TITLE}: Role of ${name}`);
  const tls = role && (await askTls(service.weak));
  if (!tls) return undefined;
  const bound = withBinding({ name: freeName(name, taken), role, tls }, { file: file ?? '', service: service.name }, service.values);
  if (file !== undefined) return { connection: bound, place: vscode.workspace.isTrusted && files.isInWorkspace(file) ? 'workspace' : 'user' };
  const { binding: _, ...connection } = bound;
  return { connection, place: 'user', ...service.credentials };
}

/** The Git that VS Code uses, which is not always in the search path of the system. */
async function gitPath(): Promise<string | undefined> {
  interface GitExtension {
    getAPI(version: 1): { readonly git: { readonly path: string } };
  }
  try {
    const extension = vscode.extensions.getExtension<GitExtension>('vscode.git');
    return (extension?.isActive ? extension.exports : await extension?.activate())?.getAPI(1).git.path;
  } catch {
    // Git is turned off in VS Code, or not installed
    return undefined;
  }
}

/** Warns when Git has a file with passwords, or can take it with the next commit. */
export async function warnAboutGit(file: string): Promise<void> {
  const exposure = await gitExposureOf(file, await gitPath());
  if (!exposure) return;
  const what =
    exposure === 'tracked'
      ? 'is in the Git repository. Remove it there with "git rm --cached", add it to .gitignore, and renew the passwords if anyone else has the repository'
      : 'is not ignored by Git. Add it to .gitignore, so that no commit takes it';
  void vscode.window.showWarningMessage(`SAP HANA: ${relative(file)} has passwords and ${what}.`);
}
