/** Compressed files that are written as a stream (`docs/specs/connectivity/run-sql.md` §4.3, §4.4). Pure, no `vscode` import. */
import * as zlib from 'node:zlib';

/** Takes the next part of a file; a text is written in UTF-8. */
export type Sink = (part: string | Buffer) => Promise<void>;

/** Writes to `sink` through `stream`, which compresses. */
export function compressing(stream: zlib.Gzip | zlib.DeflateRaw, sink: Sink): { readonly write: Sink; readonly end: () => Promise<void> } {
  let parts: Buffer[] = [];
  let failed: Error | undefined;
  stream.on('data', (part: Buffer) => parts.push(part));
  stream.on('error', (error) => (failed = error));
  const taken = async (run: (done: () => void) => void): Promise<void> => {
    await new Promise<void>((resolve) => run(resolve));
    if (failed) throw failed;
    const ready = parts;
    parts = [];
    for (const part of ready) await sink(part);
  };
  return {
    write: (part) => taken((done) => stream.write(part, () => done())),
    end: () => taken((done) => void stream.once('close', done).end()),
  };
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});

function crc32(bytes: Buffer, before: number): number {
  let crc = ~before;
  for (let i = 0; i < bytes.length; i++) crc = CRC[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return ~crc >>> 0;
}

/** The largest size and position of a ZIP file without its extension for larger ones. */
export const MAX_SIZE = 0xffffffff;
/** The names are in UTF-8, and the sizes of a file follow its content. */
const FLAGS = 0x0808;
const VERSION = 20;
const DEFLATE = 8;

interface Entry {
  readonly name: Buffer;
  readonly at: number;
  crc: number;
  packed: number;
  size: number;
}

/** Numbers with two or four bytes, as `[bytes, value]`. */
const record = (...fields: readonly (readonly [2 | 4, number])[]): Buffer =>
  Buffer.concat(
    fields.map(([bytes, value]) => {
      const field = Buffer.alloc(bytes);
      field.writeUIntLE(value, 0, bytes);
      return field;
    }),
  );

/** A ZIP file whose entries are written one after the other. */
export class ZipWriter {
  private readonly entries: Entry[] = [];
  private position = 0;
  private open: { readonly entry: Entry; readonly content: ReturnType<typeof compressing> } | undefined;
  private readonly time: readonly [number, number];

  constructor(
    private readonly sink: Sink,
    now = new Date(),
  ) {
    const date = (Math.max(now.getFullYear() - 1980, 0) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    this.time = [(now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1), date];
  }

  /** The bytes that are written so far. */
  get size(): number {
    return this.position;
  }

  private readonly put = async (part: string | Buffer): Promise<void> => {
    this.position += part.length;
    if (this.position > MAX_SIZE) throw new Error('the file would be larger than 4 GB, the most for this format.');
    await this.sink(part);
  };

  /** Starts an entry, and ends the one before. */
  async start(name: string): Promise<void> {
    await this.finishEntry();
    const entry: Entry = { name: Buffer.from(name), at: this.position, crc: 0, packed: 0, size: 0 };
    this.entries.push(entry);
    const [time, date] = this.time;
    await this.put(Buffer.concat([record([4, 0x04034b50], [2, VERSION], [2, FLAGS], [2, DEFLATE], [2, time], [2, date], [4, 0], [4, 0], [4, 0], [2, entry.name.length], [2, 0]), entry.name]));
    const content = compressing(zlib.createDeflateRaw(), async (part) => {
      entry.packed += part.length;
      await this.put(part);
    });
    this.open = { entry, content };
  }

  /** Adds to the entry that was started last. */
  async write(text: string): Promise<void> {
    const { entry, content } = this.open!;
    const bytes = Buffer.from(text);
    entry.crc = crc32(bytes, entry.crc);
    entry.size += bytes.length;
    await content.write(bytes);
  }

  private async finishEntry(): Promise<void> {
    if (!this.open) return;
    const { entry, content } = this.open;
    this.open = undefined;
    await content.end();
    await this.put(record([4, 0x08074b50], [4, entry.crc], [4, entry.packed], [4, entry.size]));
  }

  async end(): Promise<void> {
    await this.finishEntry();
    const [time, date] = this.time;
    const from = this.position;
    for (const { name, at, crc, packed, size } of this.entries) {
      await this.put(
        Buffer.concat([
          record([4, 0x02014b50], [2, VERSION], [2, VERSION], [2, FLAGS], [2, DEFLATE], [2, time], [2, date], [4, crc], [4, packed], [4, size], [2, name.length], [2, 0], [2, 0], [2, 0], [2, 0], [4, 0], [4, at]),
          name,
        ]),
      );
    }
    const count = this.entries.length;
    await this.put(record([4, 0x06054b50], [2, 0], [2, 0], [2, count], [2, count], [4, this.position - from], [4, from], [2, 0]));
  }
}
