/** The files with service bindings, which stay the source of their connections (`docs/specs/connectivity/service-bindings.md` §5). */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { BindingRef, BindingValues, Place } from './connection-settings';
import { parseBindingFile, type BoundService, type Services } from './service-binding';

/** A folder of the workspace. */
export interface Folder {
  readonly name: string;
  readonly path: string;
}

/** What a login needs from a service. */
export interface UsableBinding extends Pick<BoundService, 'credentials'> {
  readonly values: BindingValues;
}

/** The files are small. A larger one is something else, and reading it would block. */
const MAX_BYTES = 1024 * 1024;

const isWithin = (folder: string, file: string): string | undefined => {
  const relative = path.relative(folder, file);
  return relative && !/^\.\.(?:[\\/]|$)/.test(relative) && !path.isAbsolute(relative) ? relative.replace(/\\/g, '/') : undefined;
};

export class BindingFiles {
  /** What was read, with the time and size of the file at that moment. */
  private readonly known = new Map<string, { readonly stamp: string; readonly services: Services }>();

  constructor(private readonly folders: () => readonly Folder[]) {}

  /** The path of a file in the settings of `place`. A relative one counts only in the workspace. */
  pathOf(file: string, place: Place): string | undefined {
    const full = file.replace(/^~(?=[\\/])/, () => os.homedir());
    if (path.isAbsolute(full)) return path.normalize(full);
    const folders = place === 'workspace' ? this.folders() : [];
    if (folders.length < 2) return folders[0] && path.join(folders[0].path, full);
    // with several folders, the path starts with the name of one
    const [first, ...rest] = full.split(/[\\/]/);
    const folder = folders.find(({ name }) => name === first);
    return folder && path.join(folder.path, ...rest);
  }

  /** The path of a file for the settings of `place`: relative in the workspace, when the file is in it. */
  toSetting(file: string, place: Place): string {
    const folders = this.folders();
    if (place === 'workspace') {
      for (const folder of folders) {
        const relative = isWithin(folder.path, file);
        if (relative !== undefined) return folders.length > 1 ? `${folder.name}/${relative}` : relative;
      }
    }
    return file;
  }

  /** Whether the file is in a folder of the workspace. */
  isInWorkspace(file: string): boolean {
    return this.folders().some((folder) => isWithin(folder.path, file) !== undefined);
  }

  /** The services of a file. It is read again when its time or size changed, and always with `fresh`. */
  read(file: string, fresh = false): Services {
    let stamp: string;
    try {
      const { mtimeMs, ctimeMs, size } = fs.statSync(file);
      if (size > MAX_BYTES) return { problem: 'it has more than 1 MB' };
      stamp = [mtimeMs, ctimeMs, size].join();
    } catch {
      this.known.delete(file);
      return { problem: 'it does not exist' };
    }
    const known = this.known.get(file);
    if (known?.stamp === stamp && !fresh) return known.services;
    let services: Services;
    try {
      services = parseBindingFile(fs.readFileSync(file, 'utf8'));
    } catch {
      return { problem: 'it cannot be read' };
    }
    this.known.set(file, { stamp, services });
    return services;
  }

  /** The service that an entry of the settings names. The problem names the file as the settings do. */
  service({ file, service: name }: BindingRef, place: Place, fresh = false): UsableBinding | { readonly problem: string } {
    const full = this.pathOf(file, place);
    if (full === undefined) return { problem: place === 'user' ? '"binding.file" needs an absolute path in the user settings' : `the file ${file} is not in the workspace` };
    const read = this.read(full, fresh);
    if ('problem' in read) return { problem: `the file ${file} cannot be used: ${read.problem}` };
    const found = name === undefined ? read.services : read.services.filter((service) => service.name === name);
    if (!found.length) return { problem: `the file ${file} has no service ${name} for SAP HANA` };
    if (name === undefined && found.length > 1) return { problem: `"binding.service" is missing, because the file ${file} has several services` };
    const { values, credentials, problem } = found[0];
    return values ? { values, credentials } : { problem: `${name === undefined ? 'the service' : `the service ${name}`} in ${file} cannot be used: ${problem}` };
  }
}
