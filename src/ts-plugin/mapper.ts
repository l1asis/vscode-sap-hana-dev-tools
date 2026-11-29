/**
 * TypeScript 7 content mapper for `.xsjs` / `.xsjslib` (`docs/specs/diagnostics/xsjs-language-service.md` §5).
 *
 * Pure part: the JSON-RPC handlers and the mapped output. `content-mapper.ts` runs them as the
 * mapper process. Protocol as implemented by TypeScript 7.1 (`tsc/internal/contentmapper`):
 * `initialize`, `openProject`, `closeProject`, `transform`, over JSON-RPC 2.0 with `Content-Length`
 * framing. Ships inside the plugin package: imports only `path`, `../xsjs/js-view` and `./dialect`.
 */
import * as path from 'path';
import { toJavaScriptView, type XsjsDialect } from '../xsjs/js-view';
import { readDialectSetting, resolveDialect, type XsjsDialectSetting } from './dialect';

/** Prefix of the codes of diagnostics the mapper reports itself (none yet). Must not be `typescript` / `tsc`. */
export const DIAGNOSTIC_SOURCE = 'hana-xsjs';

/** Mapper options: the `options` of a `contentMappers` entry or of the inferred-project contribution. */
export interface MapperOptions {
  /** `hanasql.xsjs.dialect`; resolved per file (§7.2). */
  readonly dialect?: XsjsDialectSetting;
  /** Absolute path of `xsjs.d.ts`; found from the mapper's own folder when absent. */
  readonly declarationFile?: string;
}

/** One span map segment: `[virtualStart, virtualLength, originalStart, originalLength, kind]`, kind 0 = verbatim. */
export type SpanTuple = [number, number, number, number, number];

export interface MappedOutput {
  readonly text: string;
  readonly extension: '.js';
  readonly mappings: SpanTuple[];
}

/** Synthesized text after the file: makes it a module, so it gets its own scope (R2). */
export const MODULE_SUFFIX = '\nexport {};\n';

/** The variant of `xsjs.d.ts` with Promise results, in the same folder (§7.2). */
export const ASYNC_DECLARATION_FILE = 'async-xsjs.d.ts';

/**
 * The declaration file a file of `dialect` references: `xsjs.d.ts` (or the `declarationFile`
 * option), and for `async-xsjs` the `async-xsjs.d.ts` next to it when that file exists.
 */
export function declarationsFor(
  dialect: XsjsDialect,
  declarationFile: string | undefined,
  fileExists: (file: string) => boolean
): string | undefined {
  if (dialect !== 'async-xsjs' || !declarationFile) return declarationFile;
  const sibling = path.join(path.dirname(declarationFile), ASYNC_DECLARATION_FILE);
  return fileExists(sibling) ? sibling : declarationFile;
}

/** Synthesized line before the file that loads the declarations once per program (R4). */
export function referencePrefix(declarationFile: string | undefined): string {
  return declarationFile ? `/// <reference path="${declarationFile.replace(/\\/g, '/')}" />\n` : '';
}

/**
 * The virtual JavaScript of one XSJS file: an optional reference line, the §2 view of the source,
 * and the module suffix. The view has the source's length; every unchanged run is one verbatim
 * segment, and the ranges the view blanked (V1) stay unmapped, because a verbatim segment must
 * equal the source. Text edits written through the segments apply to the `.xsjs` file unchanged.
 * Positions are UTF-16.
 */
export function mapXsjsFile(content: string, dialect: XsjsDialect, declarationFile: string | undefined): MappedOutput {
  const view = toJavaScriptView(content, dialect);
  const prefix = referencePrefix(declarationFile);
  const mappings: SpanTuple[] = [];
  let from = 0;
  for (const edit of [...view.edits, { start: content.length, end: content.length }]) {
    if (edit.start > from) mappings.push([prefix.length + from, edit.start - from, from, edit.start - from, 0]);
    from = Math.max(from, edit.end);
  }
  return { text: prefix + view.text + MODULE_SUFFIX, extension: '.js', mappings };
}

/** Per-process state: options per project handle. */
export interface MapperState {
  readonly projects: Map<string, MapperOptions>;
  /** Declaration file found from the mapper's folder (used when the options name none). */
  readonly defaultDeclarationFile: string | undefined;
  /** `fs.existsSync` in the process; tests pass their own. Absent: no `async-xsjs.d.ts` is used. */
  readonly fileExists?: (file: string) => boolean;
}

export class MapperRequestError extends Error {
  constructor(readonly code: number, message: string) {
    super(message);
  }
}

function readOptions(raw: unknown): MapperOptions {
  const r = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    dialect: readDialectSetting(r.dialect),
    declarationFile: typeof r.declarationFile === 'string' && r.declarationFile ? r.declarationFile : undefined,
  };
}

/** Answers one request; throws `MapperRequestError` for an unknown method or bad parameters. */
export function handleRequest(state: MapperState, method: string, params: unknown): unknown {
  const p = params !== null && typeof params === 'object' ? (params as Record<string, unknown>) : {};
  switch (method) {
    case 'initialize':
      return { positionEncoding: 'utf-16', diagnosticSource: DIAGNOSTIC_SOURCE };
    case 'openProject':
      if (typeof p.projectHandle !== 'string') throw new MapperRequestError(-32602, 'openProject: projectHandle missing');
      state.projects.set(p.projectHandle, readOptions(p.options));
      return {};
    case 'closeProject':
      if (typeof p.projectHandle === 'string') state.projects.delete(p.projectHandle);
      return null;
    case 'transform': {
      if (typeof p.content !== 'string') throw new MapperRequestError(-32602, 'transform: content missing');
      const options = (typeof p.projectHandle === 'string' && state.projects.get(p.projectHandle)) || readOptions(undefined);
      const fileName = typeof p.fileName === 'string' ? p.fileName : '';
      const dialect = resolveDialect(fileName, options.dialect ?? 'auto');
      const declarations = declarationsFor(dialect, options.declarationFile ?? state.defaultDeclarationFile, state.fileExists ?? (() => false));
      return mapXsjsFile(p.content, dialect, declarations);
    }
    default:
      throw new MapperRequestError(-32601, `content mapper: unknown method ${method}`);
  }
}

/**
 * Splits `Content-Length` framed messages off the front of `buffer`. Returns the complete message
 * bodies and the rest of the buffer.
 */
export function readFrames(buffer: Buffer): { messages: string[]; rest: Buffer } {
  const messages: string[] = [];
  let rest = buffer;
  for (;;) {
    const headerEnd = rest.indexOf('\r\n\r\n');
    if (headerEnd < 0) break;
    const header = rest.subarray(0, headerEnd).toString('ascii');
    const match = /(?:^|\r\n)Content-Length:\s*(\d+)/i.exec(header);
    if (!match) throw new Error('content mapper: message without Content-Length');
    const start = headerEnd + 4;
    const length = Number(match[1]);
    if (rest.length < start + length) break;
    messages.push(rest.subarray(start, start + length).toString('utf8'));
    rest = rest.subarray(start + length);
  }
  return { messages, rest };
}

export function frame(body: unknown): string {
  const json = JSON.stringify(body);
  return `Content-Length: ${Buffer.byteLength(json, 'utf8')}\r\n\r\n${json}`;
}

/** The JSON-RPC response to one incoming message, or `undefined` for a notification. */
export function respond(state: MapperState, raw: string): unknown {
  const message = JSON.parse(raw) as { id?: number | string | null; method?: string; params?: unknown };
  if (message.id === undefined || message.id === null || typeof message.method !== 'string') return undefined;
  try {
    return { jsonrpc: '2.0', id: message.id, result: handleRequest(state, message.method, message.params) ?? null };
  } catch (err) {
    const code = err instanceof MapperRequestError ? err.code : -32603;
    return { jsonrpc: '2.0', id: message.id, error: { code, message: err instanceof Error ? err.message : String(err) } };
  }
}
