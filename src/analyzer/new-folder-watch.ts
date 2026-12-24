/**
 * Watches folders that appear during the session, with every folder below them
 * (docs/specs/diagnostics/workspace-index.md §4.2, New folders on Linux). Node.js only, no `vscode` import.
 *
 * Each folder has a watcher of its own, which reports the names in it that come, go or change. What happened to a name
 * is read from the disk a moment later, so many events of one file count once.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

/** The most folders that are watched at once. */
export const MAX_WATCHED_FOLDERS = 2000;
/** The events of this time are read together. */
const COLLECT_MS = 50;

/** What a watcher of one folder reports, as `fs.watch`: `rename` for a name that came or went, `change` for new content. */
export type FolderListener = (event: string, name: string | null) => void;

export interface FolderHandle {
  close(): void;
}

export interface NewFolderWatchOptions {
  /** A file or folder is there now: a new one, or one that replaced another. A folder is watched already. */
  created(file: string): void;
  /** The content of a file is another one, or may be. */
  changed(file: string): void;
  /** Nothing lies at the path any more. */
  deleted(file: string): void;
  /** Whether a folder is left out, with everything below it. */
  excludes(folder: string): boolean;
  /** Called once, when a folder is not watched: beyond the limit, or because the system allows no more watchers. */
  onLimit(): void;
  readonly limit?: number;
  /** Starts the watcher of one folder; throws when it cannot. */
  readonly watch?: (folder: string, listener: FolderListener, failed: () => void) => FolderHandle;
}

function watchFolder(folder: string, listener: FolderListener, failed: () => void): FolderHandle {
  return fs.watch(folder, { persistent: false }, listener).on('error', failed);
}

const codeOf = (err: unknown): string | undefined => (err as NodeJS.ErrnoException | undefined)?.code;

type Found = 'folder' | 'file' | undefined;

/** What lies at `file`; a link to a folder counts as nothing to watch, like the walk of the index. */
async function found(file: string): Promise<Found | 'other'> {
  try {
    const link = await fs.promises.lstat(file);
    if (link.isDirectory()) return 'folder';
    if (link.isFile()) return 'file';
    return link.isSymbolicLink() && (await fs.promises.stat(file)).isFile() ? 'file' : 'other';
  } catch (err) {
    return codeOf(err) === 'ENOENT' || codeOf(err) === 'ENOTDIR' ? undefined : 'other';
  }
}

export class NewFolderWatch {
  private readonly folders = new Map<string, FolderHandle>();
  /** The paths with events that wait, and whether one of them says that the name came or went. */
  private waiting = new Map<string, boolean>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Ends when everything asked for so far is done. */
  private work: Promise<void> = Promise.resolve();
  private limitSaid = false;
  private disposed = false;

  constructor(private readonly options: NewFolderWatchOptions) {}

  /** The number of watched folders. */
  get size(): number {
    return this.folders.size;
  }

  /** Watches `file` when it is a folder, with the folders below it, and then reports it as created. */
  add(file: string): Promise<void> {
    return this.enqueue(async () => {
      if ((await found(file)) === 'folder') await this.addFolder(file);
    });
  }

  /** Ends the watchers at and below `file`. */
  remove(file: string): void {
    if (this.folders.size === 0) return;
    const below = file + path.sep;
    for (const [folder, handle] of [...this.folders]) {
      if (folder !== file && !folder.startsWith(below)) continue;
      this.folders.delete(folder);
      handle.close();
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) clearTimeout(this.timer);
    this.waiting.clear();
    for (const handle of this.folders.values()) handle.close();
    this.folders.clear();
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    this.work = this.work.then(async () => {
      if (!this.disposed) await task();
    }).catch(() => undefined);
    return this.work;
  }

  private async addFolder(folder: string): Promise<void> {
    if (this.options.excludes(folder)) return;
    await this.watchTree(folder);
    // after the watchers: who reads the folder now misses no later change
    if (!this.disposed) this.options.created(folder);
  }

  private async watchTree(top: string): Promise<void> {
    // a folder that replaced another one has a new watcher
    this.remove(top);
    const open = [top];
    for (let folder = open.pop(); folder !== undefined && !this.disposed; folder = open.pop()) {
      const started = this.watchOne(folder);
      if (started === 'full') return;
      if (started === 'gone') continue;
      // after its watcher started: a folder made meanwhile is in the list or has an event
      const entries = await fs.promises.readdir(folder, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        const child = path.join(folder, entry.name);
        if (entry.isDirectory() && !this.options.excludes(child)) open.push(child);
      }
    }
  }

  private watchOne(folder: string): 'watched' | 'gone' | 'full' {
    if (this.folders.has(folder)) return 'watched';
    if (this.folders.size >= (this.options.limit ?? MAX_WATCHED_FOLDERS)) return this.full();
    const start = this.options.watch ?? watchFolder;
    try {
      const handle = start(folder, (event, name) => this.collect(folder, event, name), () => this.remove(folder));
      this.folders.set(folder, handle);
      return 'watched';
    } catch (err) {
      const code = codeOf(err);
      return code === 'ENOSPC' || code === 'EMFILE' || code === 'ENFILE' ? this.full() : 'gone';
    }
  }

  private full(): 'full' {
    if (!this.limitSaid) this.options.onLimit();
    this.limitSaid = true;
    return 'full';
  }

  private collect(folder: string, event: string, name: string | null): void {
    // the events of a folder that is watched no more
    if (this.disposed || !name || !this.folders.has(folder)) return;
    const file = path.join(folder, name);
    this.waiting.set(file, event === 'rename' || this.waiting.get(file) === true);
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      const events = this.waiting;
      this.waiting = new Map();
      void this.enqueue(() => this.read(events));
    }, COLLECT_MS);
  }

  private async read(events: ReadonlyMap<string, boolean>): Promise<void> {
    const now = new Map<string, Found | 'other'>();
    for (const file of events.keys()) now.set(file, await found(file));
    if (this.disposed) return;
    // first what is gone: a moved folder ends its watchers before it has new ones
    for (const [file, kind] of now) {
      if (kind !== undefined) continue;
      this.remove(file);
      this.options.deleted(file);
    }
    for (const [file, moved] of events) {
      const kind = now.get(file);
      if (kind === 'folder' && moved) await this.addFolder(file);
      if (kind !== 'file' || this.disposed) continue;
      if (moved) this.options.created(file);
      this.options.changed(file);
    }
  }
}
