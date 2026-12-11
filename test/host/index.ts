/**
 * Entry point VS Code loads in the extension host (`extensionTestsPath`): loads every `*.test.js` of this folder,
 * runs its cases one after another and rejects when one fails, which makes `run.js` exit with an error.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { CASE_TIMEOUT_MS, cases, withTimeout } from './harness';

export async function run(): Promise<void> {
  for (const name of fs.readdirSync(__dirname).filter((n) => n.endsWith('.test.js')).sort()) {
    require(path.join(__dirname, name));
  }
  const failed: string[] = [];
  for (const c of cases) {
    const start = Date.now();
    try {
      await withTimeout(c.fn, CASE_TIMEOUT_MS);
      console.log(`ok - ${c.name} (${Date.now() - start} ms)`);
    } catch (err) {
      failed.push(c.name);
      console.error(`not ok - ${c.name}\n${err instanceof Error ? err.stack ?? err.message : String(err)}`);
    }
  }
  console.log(`\n${cases.length - failed.length} passed, ${failed.length} failed`);
  if (failed.length > 0) throw new Error(`${failed.length} of ${cases.length} extension host tests failed`);
}
