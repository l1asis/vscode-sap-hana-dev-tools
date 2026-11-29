/**
 * XSJS dialect of a file (`docs/specs/diagnostics/xsjs-language-service.md` §7.2).
 *
 * `auto`: `async-xsjs` when the nearest `package.json` above the file lists `@sap/async-xsjs` in
 * `dependencies`, else `xsjs`. Shared by the server plugin, the content mapper and the analyzer;
 * ships in the plugin package, so it imports only Node.js built-ins and `../xsjs/js-view`.
 */
import * as fs from 'fs';
import * as path from 'path';
import type { XsjsDialect } from '../xsjs/js-view';

/** `hanasql.xsjs.dialect`. */
export type XsjsDialectSetting = 'auto' | XsjsDialect;

export function readDialectSetting(raw: unknown): XsjsDialectSetting {
  return raw === 'xsjs' || raw === 'async-xsjs' ? raw : 'auto';
}

/** `true` when a parsed `package.json` depends on `@sap/async-xsjs`. */
export function dependsOnAsyncXsjs(manifest: unknown): boolean {
  if (manifest === null || typeof manifest !== 'object') return false;
  const deps = (manifest as { dependencies?: unknown }).dependencies;
  return deps !== null && typeof deps === 'object' && Object.prototype.hasOwnProperty.call(deps, '@sap/async-xsjs');
}

export type ReadText = (file: string) => string | undefined;

const readFromDisk: ReadText = (file) => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
};

/** Dialect of the folder `dir` per its nearest `package.json`; results are cached per folder. */
function folderDialect(dir: string, read: ReadText, cache: Map<string, XsjsDialect>): XsjsDialect {
  const cached = cache.get(dir);
  if (cached) return cached;
  let result: XsjsDialect;
  const text = read(path.join(dir, 'package.json'));
  if (text !== undefined) {
    let manifest: unknown;
    try {
      manifest = JSON.parse(text);
    } catch {
      manifest = undefined;
    }
    result = dependsOnAsyncXsjs(manifest) ? 'async-xsjs' : 'xsjs';
  } else {
    const parent = path.dirname(dir);
    result = parent === dir ? 'xsjs' : folderDialect(parent, read, cache);
  }
  cache.set(dir, result);
  return result;
}

const defaultCache = new Map<string, XsjsDialect>();

/** Forgets cached folder results (a `package.json` changed). */
export function clearDialectCache(): void {
  defaultCache.clear();
}

/** The dialect of `fileName` (an absolute path) under `setting`. Files without a path get `xsjs`. */
export function resolveDialect(
  fileName: string,
  setting: XsjsDialectSetting,
  read: ReadText = readFromDisk,
  cache: Map<string, XsjsDialect> = defaultCache
): XsjsDialect {
  if (setting !== 'auto') return setting;
  if (!path.isAbsolute(fileName)) return 'xsjs';
  return folderDialect(path.dirname(path.resolve(fileName)), read, cache);
}
