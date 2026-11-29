/**
 * TypeScript 7 content mapper process for `.xsjs` / `.xsjslib` (`docs/specs/diagnostics/xsjs-language-service.md` §5).
 *
 * Started by TypeScript from the `typescript.contentMapper.exec` of `ts-plugin/package.json` (a
 * `contentMappers` entry) or of the extension's inferred-project contribution. Reads JSON-RPC
 * requests from stdin and writes responses to stdout. Ships inside the plugin package: imports
 * only Node.js built-ins and `./mapper`.
 */
import * as fs from 'fs';
import * as path from 'path';
import { frame, readFrames, respond, type MapperState } from './mapper';

/** `resources/xsjs.d.ts` above the mapper's folder (same search as the server plugin, §4.3 step 3). */
function findDeclarationFile(): string | undefined {
  let dir = __dirname;
  for (let i = 0; i < 6; i++) {
    const candidate = path.join(dir, 'resources', 'xsjs.d.ts');
    if (fs.existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return undefined;
}

function main(): void {
  const state: MapperState = { projects: new Map(), defaultDeclarationFile: findDeclarationFile(), fileExists: fs.existsSync };
  let buffer: Buffer = Buffer.alloc(0);
  process.stdin.on('data', (chunk: Buffer) => {
    // @types/node 20 types Buffer against an older Uint8Array than TypeScript 7's lib
    buffer = Buffer.concat([buffer, chunk] as unknown as Uint8Array[]);
    const { messages, rest } = readFrames(buffer);
    buffer = rest;
    for (const raw of messages) {
      const response = respond(state, raw);
      if (response !== undefined) process.stdout.write(frame(response));
    }
  });
  process.stdin.on('end', () => process.exit(0));
}

main();
