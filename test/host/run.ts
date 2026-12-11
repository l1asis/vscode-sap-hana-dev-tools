/**
 * Starts VS Code with the extension and runs the extension host tests of this folder (`npm run test:host`).
 *
 * The fixture workspace is copied to a temporary directory first, because the tests edit, create and delete its
 * files and write its settings. `VSCODE_TEST_VERSION` picks the VS Code build (`stable` by default, `insiders`, or a
 * version such as `1.75.0`).
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { runTests } from '@vscode/test-electron';

const ROOT = path.resolve(__dirname, '..', '..', '..');
const FIXTURE = path.join(ROOT, 'test', 'fixtures', 'host-workspace');

async function main(): Promise<void> {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'hanasql-host-'));
  const workspace = path.join(temp, 'workspace');
  fs.cpSync(FIXTURE, workspace, { recursive: true });
  try {
    await runTests({
      version: process.env.VSCODE_TEST_VERSION || 'stable',
      extensionDevelopmentPath: ROOT,
      extensionTestsPath: path.join(__dirname, 'index.js'),
      launchArgs: [
        workspace,
        '--disable-extensions',
        '--disable-workspace-trust',
        `--user-data-dir=${path.join(temp, 'user-data')}`,
      ],
    });
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
