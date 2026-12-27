/**
 * Starts VS Code with the extension and runs the extension host tests of this folder (`npm run test:host`).
 *
 * The fixture workspace is copied to a temporary directory first, because the tests edit, create and delete its
 * files and write its settings. `VSCODE_TEST_VERSION` picks the VS Code build (`stable` by default, `insiders`, or a
 * version such as `1.82.0`).
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { runTests } from '@vscode/test-electron';

const ROOT = path.resolve(__dirname, '..', '..', '..');
const FIXTURE = path.join(ROOT, 'test', 'fixtures', 'host-workspace');

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Deletes the temporary folder. On Windows, VS Code may hold the log files of its profile for some seconds after it has
 * ended, so this is tried for 10 seconds. A folder that stays gives a warning: the tests alone decide the exit code.
 */
async function removeTemp(dir: string): Promise<void> {
  const end = Date.now() + 10_000;
  for (;;) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      return;
    } catch (err) {
      if (Date.now() > end) {
        console.warn(`${dir} was not deleted: ${err instanceof Error ? err.message : String(err)}`);
        return;
      }
    }
    await pause(200);
  }
}

async function main(): Promise<void> {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'hanasql-host-'));
  const workspace = path.join(temp, 'workspace');
  fs.cpSync(FIXTURE, workspace, { recursive: true });
  // files that a test deletes through VS Code are gone at once: not every machine has a trash (WSL, containers)
  const userData = path.join(temp, 'user-data');
  fs.mkdirSync(path.join(userData, 'User'), { recursive: true });
  fs.writeFileSync(path.join(userData, 'User', 'settings.json'), JSON.stringify({ 'files.enableTrash': false }));
  try {
    await runTests({
      version: process.env.VSCODE_TEST_VERSION || 'stable',
      extensionDevelopmentPath: ROOT,
      extensionTestsPath: path.join(__dirname, 'index.js'),
      extensionTestsEnv: { HANASQL_TEST_USER_DATA: userData },
      launchArgs: [
        workspace,
        '--disable-extensions',
        '--disable-workspace-trust',
        `--user-data-dir=${userData}`,
      ],
    });
  } finally {
    await removeTemp(temp);
  }
}

// Exit explicitly: when a download of VS Code is aborted and retried, `@vscode/test-electron` leaves the `tar` of the
// failed attempt waiting for input, and that child process would keep this one running after the tests.
main().then(
  () => process.exit(0),
  (err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
);
