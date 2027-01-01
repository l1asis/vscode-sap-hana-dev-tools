/** Reads a ZIP file by its directory at the end, as other programs do, and checks the sizes and checksums. */
import assert from 'node:assert/strict';
import * as zlib from 'node:zlib';

export function readZip(bytes: Buffer): Map<string, string> {
  const end = bytes.length - 22;
  assert.equal(bytes.readUInt32LE(end), 0x06054b50, 'the end of the directory');
  const files = new Map<string, string>();
  let at = bytes.readUInt32LE(end + 16);
  assert.equal(at + bytes.readUInt32LE(end + 12), end);
  for (let i = bytes.readUInt16LE(end + 10); i > 0; i--) {
    assert.equal(bytes.readUInt32LE(at), 0x02014b50, 'an entry of the directory');
    const [crc, packed, size, nameLength, from] = [16, 20, 24].map((o) => bytes.readUInt32LE(at + o)).concat(bytes.readUInt16LE(at + 28), bytes.readUInt32LE(at + 42));
    const name = bytes.toString('utf8', at + 46, at + 46 + nameLength);
    assert.equal(bytes.readUInt32LE(from), 0x04034b50, name);
    const start = from + 30 + bytes.readUInt16LE(from + 26) + bytes.readUInt16LE(from + 28);
    const content = zlib.inflateRawSync(bytes.subarray(start, start + packed));
    assert.deepEqual([content.length, bytes.readUInt32LE(start + packed), bytes.readUInt32LE(start + packed + 4)], [size, 0x08074b50, crc], name);
    assert.equal(zlib.gzipSync(content).readUInt32LE(zlib.gzipSync(content).length - 8), crc, `the checksum of ${name}`);
    files.set(name, content.toString());
    at += 46 + nameLength;
  }
  return files;
}
