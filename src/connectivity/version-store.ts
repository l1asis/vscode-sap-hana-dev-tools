/** Which version of the repository each local file had last (`docs/specs/connectivity/xsc-repository.md` §8.1). */
import { isUtf8 } from 'node:buffer';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { isRecord, jsonOf } from './rest-error';

export interface VersionRecord {
  /** `<package>/<name>`: the entry counts for this file alone. */
  readonly file: string;
  readonly etag: string;
  /** {@link hashOf} the content of the version. */
  readonly hash: string;
}

/** The records of one repository, by the URI of the local file. */
export interface VersionStore {
  get(key: string): VersionRecord | undefined;
  /** Without a record, the entry is removed. */
  set(key: string, record: VersionRecord | undefined): void;
}

/** The hash of a content as the repository stores it: a text has LF for each CRLF. */
export function hashOf(content: Uint8Array): string {
  const bytes = Buffer.from(content.buffer, content.byteOffset, content.byteLength);
  const stored = isUtf8(bytes) && bytes.includes('\r\n') ? Buffer.from(bytes.toString('latin1').replace(/\r\n/g, '\n'), 'latin1') : bytes;
  return createHash('sha256').update(stored).digest('hex');
}

const isVersionRecord = (value: unknown): value is VersionRecord =>
  isRecord(value) && typeof value.file === 'string' && typeof value.etag === 'string' && typeof value.hash === 'string';

/** Keeps the records of all repositories in a JSON file. */
export class VersionFile {
  private loaded: Promise<Map<string, Map<string, VersionRecord>>> | undefined;
  private saving: Promise<void> = Promise.resolve();

  /** Without `file`, the records last as long as the window. */
  constructor(private readonly file: string | undefined) {}

  /** The records of the repository at the address `url`. */
  async of(url: string): Promise<VersionStore> {
    const all = await (this.loaded ??= this.load());
    let records = all.get(url);
    if (!records) all.set(url, (records = new Map()));
    const own = records;
    return {
      get: (key) => own.get(key),
      set: (key, record) => void (record ? own.set(key, record) : own.delete(key)),
    };
  }

  /** Writes the file. A reader never sees half of it. */
  save(): Promise<void> {
    const write = async (): Promise<void> => {
      const { file } = this;
      if (file === undefined || !this.loaded) return;
      const repositories = Object.fromEntries([...(await this.loaded)].filter(([, records]) => records.size).map(([url, records]) => [url, Object.fromEntries(records)]));
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(`${file}.new`, JSON.stringify({ version: 1, repositories }));
      await fs.rename(`${file}.new`, file);
    };
    return (this.saving = this.saving.then(write, write));
  }

  private async load(): Promise<Map<string, Map<string, VersionRecord>>> {
    const all = new Map<string, Map<string, VersionRecord>>();
    const json = this.file === undefined ? undefined : await fs.readFile(this.file).then(jsonOf, () => undefined);
    if (!isRecord(json) || json.version !== 1 || !isRecord(json.repositories)) return all;
    for (const [url, records] of Object.entries(json.repositories)) {
      if (isRecord(records)) all.set(url, new Map(Object.entries(records).filter((entry): entry is [string, VersionRecord] => isVersionRecord(entry[1]))));
    }
    return all;
  }
}
