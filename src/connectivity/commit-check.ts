/** The check before a commit: the lines of the hook, and the pipe through which it reaches this window (`docs/specs/connectivity/git-changes.md` §5). */
import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { pipePath } from './commit-check-client';

export interface CheckRequest {
  /** The working tree. */
  readonly root: string;
  /** The index of the commit, when it is not the one of the repository. */
  readonly index?: string;
}

export interface CheckAnswer {
  /** `false` stops the commit. */
  readonly ok: boolean;
  /** The first line has the result. */
  readonly lines: readonly string[];
}

// ---- hook (§5.2) ----------------------------------------------------------------------------------------------------

const FIRST = '# >>> SAP HANA: VS Code checks the staged files';
const LAST = '# <<< SAP HANA';

/** The lines for a hook of the shell. Without the folder of {@link CommitCheck} they do nothing. */
export const HOOK_LINES = `${FIRST}
hanasql="$(git rev-parse --git-dir)/hanasql"
if [ -r "$hanasql/window.sh" ]; then
  sh "$hanasql/window.sh" || exit 1
elif [ -d "$hanasql" ]; then
  echo "SAP HANA: the staged files were not checked. Open the folder in VS Code for that." >&2
fi
${LAST}
`;

const NEW_HOOK = `#!/bin/sh\n${HOOK_LINES}`;

/** Adds the hook. `false`: another one is there, or the folder is not the one of Git, so the user has to add the lines. */
export function addHook({ folder, isOwn }: { readonly folder: string; readonly isOwn: boolean }): boolean {
  const file = path.join(folder, 'pre-commit');
  const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined;
  if (before?.includes(FIRST)) return true;
  if (before !== undefined || !isOwn) return false;
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(file, NEW_HOOK, { mode: 0o755 });
  return true;
}

/** Removes the hook that {@link addHook} wrote. Any other one stays as it is. */
export function removeHook({ folder }: { readonly folder: string }): void {
  const file = path.join(folder, 'pre-commit');
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === NEW_HOOK) fs.rmSync(file);
}

/** A word of the shell. */
const quoted = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`;

/** How the hook starts its program: with the Node.js of VS Code, because the user may have no other one. */
export function windowScript(place: string, node = process.execPath, client = path.join(__dirname, 'commit-check-client.js'), { electron, 'microsoft-build': build }: Partial<Record<string, string>> = process.versions): string {
  // builds of Microsoft needed it until 2023
  const option = electron && build ? ' --ms-enable-electron-run-as-node' : '';
  return `ELECTRON_RUN_AS_NODE=1 ${quoted(node)} ${quoted(client)} ${quoted(place)}${option}\n[ $? -ne 10 ]\n`;
}

// ---- pipe (§5.3) ----------------------------------------------------------------------------------------------------

const isRequest = (value: unknown): value is CheckRequest =>
  typeof value === 'object' && value !== null && 'root' in value && typeof value.root === 'string' && (!('index' in value) || typeof value.index === 'string');

/** Answers the hooks of the repositories that have the check turned on. */
export class CommitCheck {
  private server: Promise<string> | undefined;
  private readonly sockets = new Set<net.Socket>();
  private close: () => void = () => undefined;
  /** The files that say how to reach this window, with their contents. */
  private readonly scripts = new Map<string, string>();

  /** `answer` gets a signal that ends with the program of the hook. */
  constructor(private readonly answer: (request: CheckRequest, signal: AbortSignal) => Promise<CheckAnswer>) {}

  /** The folder below the Git folder of a working tree that is there while the check is turned on. */
  private static folderIn = (gitFolder: string): string => path.join(gitFolder, 'hanasql');

  static isOn = (gitFolder: string): boolean => fs.existsSync(CommitCheck.folderIn(gitFolder));

  /** Turns the check on, or lets this window answer when it is on already. */
  async listen(gitFolder: string): Promise<void> {
    const script = windowScript(await (this.server ??= this.open()));
    const folder = CommitCheck.folderIn(gitFolder);
    const file = path.join(folder, 'window.sh');
    fs.mkdirSync(folder, { recursive: true });
    // a hook that runs now never sees half of it
    fs.writeFileSync(`${file}.new`, script);
    fs.renameSync(`${file}.new`, file);
    this.scripts.set(file, script);
  }

  /** Turns the check off, for all windows. */
  turnOff(gitFolder: string): void {
    const folder = CommitCheck.folderIn(gitFolder);
    this.scripts.delete(path.join(folder, 'window.sh'));
    fs.rmSync(folder, { recursive: true, force: true });
  }

  private open(): Promise<string> {
    const id = `hanasql-${randomBytes(16).toString('hex')}`;
    // nobody else can open the folder
    const place = process.platform === 'win32' ? id : fs.mkdtempSync(path.join(os.tmpdir(), 'hanasql-'));
    const server = net.createServer((socket) => this.serve(socket));
    this.close = () => {
      server.close();
      for (const socket of this.sockets) socket.destroy();
      if (place !== id) fs.rmSync(place, { recursive: true, force: true });
    };
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(pipePath(place), () => resolve(place));
    });
  }

  private serve(socket: net.Socket): void {
    const abort = new AbortController();
    let text = '';
    let isAsked = false;
    this.sockets.add(socket);
    socket.setEncoding('utf8');
    socket.on('error', () => undefined);
    socket.on('close', () => {
      this.sockets.delete(socket);
      abort.abort();
    });
    socket.on('data', (more: string) => {
      text += more;
      const end = text.indexOf('\n');
      if (end < 0 || isAsked) return;
      isAsked = true;
      void this.reply(text.slice(0, end), abort.signal).then((answer) => {
        if (!socket.destroyed) socket.end(JSON.stringify(answer));
      });
    });
  }

  private async reply(line: string, signal: AbortSignal): Promise<CheckAnswer> {
    try {
      const request: unknown = JSON.parse(line);
      if (!isRequest(request)) throw new Error('the request is not known.');
      return await this.answer(request, signal);
    } catch (error) {
      return { ok: true, lines: [`SAP HANA: the staged files were not checked: ${error instanceof Error ? error.message : String(error)}`] };
    }
  }

  /** Closes the pipe. Hooks then say that nothing was checked, unless another window answers. */
  dispose(): void {
    for (const [file, script] of this.scripts) {
      try {
        if (fs.readFileSync(file, 'utf8') === script) fs.rmSync(file);
      } catch {
        // the repository is gone, or another window writes the file
      }
    }
    this.scripts.clear();
    this.close();
  }
}
