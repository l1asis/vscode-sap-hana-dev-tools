/**
 * A `DirectoryReader` over a local folder for workspace analysis outside VS Code
 * (docs/specs/diagnostics/workspace-analysis.md §8).
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { DirectoryReader, EntryKind } from './workspace-files';

/** Reads the folders below `root`; a link to a file counts as a file, a link to a folder is not followed (§2.1). */
export function nodeDirectoryReader(root: string): DirectoryReader {
  return {
    async readDirectory(rel) {
      const dir = path.join(root, ...rel.split('/').filter(Boolean));
      const entries = await fs.promises.readdir(dir, { withFileTypes: true });
      return Promise.all(
        entries.map(async (e): Promise<readonly [string, EntryKind]> => {
          if (e.isFile()) return [e.name, 'file'];
          if (e.isDirectory()) return [e.name, 'directory'];
          if (e.isSymbolicLink()) {
            try {
              return [e.name, (await fs.promises.stat(path.join(dir, e.name))).isFile() ? 'file' : 'other'];
            } catch {
              return [e.name, 'other'];
            }
          }
          return [e.name, 'other'];
        })
      );
    },
  };
}
