/**
 * Minimal tsserver client for plugin tests: starts TypeScript 6's tsserver the way VS Code
 * does (`--globalPlugins`, `--pluginProbeLocations`, inferred project options) and speaks its
 * stdio protocol (requests: one JSON per line; responses: `Content-Length` framed JSON).
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { REPO_ROOT } from './conformance';

export const TSSERVER = path.join(REPO_ROOT, 'node_modules', 'typescript-6', 'lib', 'tsserver.js');

interface Pending {
  resolve(body: unknown): void;
  reject(err: Error): void;
}

export class TsServer {
  private readonly proc: ChildProcessWithoutNullStreams;
  private seq = 0;
  private buffer: Buffer = Buffer.alloc(0);
  private readonly pending = new Map<number, Pending>();

  /** `probeLocation`: folder whose `node_modules` holds the plugin (VS Code passes the extension folder). */
  constructor(opts: { plugin: boolean; probeLocation?: string }) {
    const args = [
      TSSERVER,
      '--useInferredProjectPerProjectRoot',
      '--disableAutomaticTypingAcquisition',
      '--suppressDiagnosticEvents',
      '--locale', 'en',
    ];
    if (opts.plugin) args.push('--globalPlugins', 'sap-hana-xsjs-ts-plugin', '--pluginProbeLocations', opts.probeLocation ?? REPO_ROOT);
    this.proc = spawn(process.execPath, args, { stdio: 'pipe' });
    this.proc.stdout.on('data', (chunk: Buffer) => this.onData(chunk));
  }

  private onData(chunk: Buffer): void {
    // @types/node 20 types Buffer against an older Uint8Array than TypeScript 7's lib
    this.buffer = Buffer.concat([this.buffer, chunk] as unknown as Uint8Array[]);
    for (;;) {
      const headerEnd = this.buffer.indexOf('\r\n\r\n');
      if (headerEnd < 0) return;
      const match = /Content-Length: (\d+)/.exec(this.buffer.subarray(0, headerEnd).toString('utf8'));
      if (!match) throw new Error('tsserver: bad header');
      const length = Number(match[1]);
      const start = headerEnd + 4;
      if (this.buffer.length < start + length) return;
      const message = JSON.parse(this.buffer.subarray(start, start + length).toString('utf8')) as {
        type: string; request_seq?: number; success?: boolean; body?: unknown; message?: string;
      };
      this.buffer = this.buffer.subarray(start + length);
      if (message.type !== 'response' || message.request_seq === undefined) continue;
      const p = this.pending.get(message.request_seq);
      if (!p) continue;
      this.pending.delete(message.request_seq);
      if (message.success) p.resolve(message.body);
      else p.reject(new Error(`tsserver: ${message.message ?? 'request failed'}`));
    }
  }

  request<T = unknown>(command: string, args?: unknown): Promise<T> {
    const seq = ++this.seq;
    this.proc.stdin.write(`${JSON.stringify({ seq, type: 'request', command, arguments: args })}\n`);
    return new Promise<T>((resolve, reject) => {
      this.pending.set(seq, { resolve: resolve as (b: unknown) => void, reject });
    });
  }

  /** Requests without a response (`open`, `configurePlugin` ...): follow with a request that answers. */
  notify(command: string, args?: unknown): void {
    const seq = ++this.seq;
    this.proc.stdin.write(`${JSON.stringify({ seq, type: 'request', command, arguments: args })}\n`);
  }

  /** VS Code's inferred project options (`js/ts.implicitProjectConfig.*` defaults). */
  async configureLikeVsCode(): Promise<void> {
    await this.request('compilerOptionsForInferredProjects', {
      options: {
        module: 'ESNext', moduleResolution: 'Bundler', target: 'ES2020', jsx: 'react',
        allowJs: true, allowSyntheticDefaultImports: true, allowNonTsExtensions: true,
        resolveJsonModule: true, checkJs: false,
      },
    });
  }

  /** Opens a file the way VS Code opens a document of a plugin language: no `scriptKindName`. */
  open(file: string, content: string, projectRootPath: string): void {
    this.notify('open', { file, fileContent: content, projectRootPath });
  }

  close(): void {
    for (const p of this.pending.values()) p.reject(new Error('tsserver closed'));
    this.pending.clear();
    this.proc.kill();
  }
}

/** A fresh workspace folder with the given files. */
export function makeWorkspace(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xsjs-plugin-'));
  for (const [rel, content] of Object.entries(files)) {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  }
  return dir;
}

/** 1-based line / offset of the first `marker` in `text`, at its end (or start). */
export function locate(text: string, marker: string, at: 'start' | 'end' = 'end'): { line: number; offset: number } {
  const i = text.indexOf(marker);
  if (i < 0) throw new Error(`marker not found: ${marker}`);
  const pos = at === 'end' ? i + marker.length : i;
  const before = text.slice(0, pos).split('\n');
  return { line: before.length, offset: before[before.length - 1].length + 1 };
}
