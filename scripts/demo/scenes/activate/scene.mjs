// A procedure is activated in an XS Classic repository: an error that only the system finds, its fix, and a success.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { selfSigned } from '../../../../out/test/helpers/certificates.js';
import { repositoryServer } from '../../../../out/test/helpers/repository-server.js';

const PASSWORD = 'not-a-password';

/** Starts the repository, and writes the connection with its address. */
export async function prepare(workspace) {
  const certificate = selfSigned('localhost');
  const server = await repositoryServer({
    users: { DEVELOPER: PASSWORD },
    packages: ['shop', 'shop.procedures'],
    certificate,
    delay: 250, // VS Code does not show notifications that follow each other too fast
    inspect: (_, text) => {
      const lines = text.split('\n');
      const line = lines.findIndex((l) => l.includes('STATE'));
      return line < 0 ? [] : [{ code: 40305, message: `invalid column name: STATE: line ${line + 1} col ${lines[line].indexOf('STATE') + 1}` }];
    },
  });
  const caFile = path.join(path.dirname(workspace), 'authority.pem');
  writeFileSync(caFile, certificate.cert);
  const settings = {
    'hanasql.connections': [
      {
        name: 'DEV', host: 'hana-dev.example.com', port: 30015, user: 'DEVELOPER', role: 'development',
        tls: { caFile },
        xsClassic: { url: server.url },
      },
    ],
    'hanasql.defaultConnection': 'DEV',
  };
  mkdirSync(path.join(workspace, '.vscode'), { recursive: true });
  writeFileSync(path.join(workspace, '.vscode', 'settings.json'), JSON.stringify(settings));
  return () => server.close();
}

export async function scene({ page, open, show, captionAbove, findCommand, typeCommand, logIn, message, clearMessages, nextProblem, closeProblem, line, cursorAt, replaceWord }) {
  await logIn('DEV', PASSWORD);
  await open('count_orders.hdbprocedure');
  await line('SELECT COUNT').waitFor();
  await captionAbove('A procedure of XS Classic');
  await show(1.5);
  await captionAbove('Activate it in the repository', 'F1');
  await typeCommand('repository: act', 'SAP HANA Repository: Activate');
  await show(0.8);
  await page.keyboard.press('Enter');
  await message('Nothing was activated');
  await page.locator('.squiggly-error').first().waitFor();
  await captionAbove('SAP HANA reports an error');
  await show(2);
  await clearMessages();
  await nextProblem('invalid column name', 13);
  await captionAbove('It is on its line', 'F8');
  await show(2);
  await closeProblem();
  await cursorAt(13, 10);
  await captionAbove('Fix it, and activate again');
  await replaceWord('STATUS');
  await show(0.6);
  await findCommand('SAP HANA Repository: Activate');
  await page.keyboard.press('Enter');
  await message('is active on DEV');
  await captionAbove('Active for everyone');
  await show(2.4);
}
