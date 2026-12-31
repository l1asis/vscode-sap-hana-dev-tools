// The packages of an XS Classic repository: a file that opens from there, and two packages that are downloaded.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { PASSWORD, startRepository } from '../../repository.mjs';

export const sidebar = true;

/** The files of the repository are in the folder next to this file. */
export function prepare(workspace) {
  const folder = fileURLToPath(new URL('repository', import.meta.url));
  const files = {};
  const packages = new Set();
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    const key = path.relative(folder, path.join(entry.parentPath, entry.name)).split(path.sep).join('/');
    if (entry.isDirectory()) packages.add(key.replaceAll('/', '.'));
    else files[key] = readFileSync(path.join(folder, key), 'utf8');
  }
  return startRepository(
    workspace,
    { packages: [...packages], rights: { DEVELOPER: ['reporting', 'sales'] }, files },
    { 'workbench.activityBar.location': 'default', 'hanasql.repositoryRoot': '.' },
  );
}

export async function scene({ page, show, captionAbove, openConnections, treeItem, answer, line, message, clearMessages, showPointer, clickOn }) {
  const label = (name) => treeItem(name).locator('.label-name');
  const entry = (name) => page.locator('.monaco-menu .action-item', { hasText: name }).last();

  await openConnections();
  await treeItem('DEV').click();
  await treeItem('Packages').click();
  await answer(PASSWORD);
  await page.keyboard.press('Enter');
  await treeItem('sales').waitFor();
  await showPointer();
  await captionAbove('The packages of XS Classic');
  await show(1);
  await clickOn(label('sales'));
  await treeItem('procedures').waitFor();
  await show(0.3);
  await clickOn(label('procedures'));
  await treeItem('count_orders.hdbprocedure').waitFor();
  await show(0.3);
  await clickOn(label('count_orders.hdbprocedure'));
  await line('SELECT COUNT').waitFor();
  await captionAbove('Read a file without downloading it');
  await show(1.6);
  await captionAbove('Select several packages', 'Ctrl');
  await clickOn(label('data'));
  await treeItem('ORDERS.hdbtable').waitFor();
  await show(0.2);
  await page.keyboard.down('Control');
  await clickOn(label('procedures'));
  await page.keyboard.up('Control');
  await show(0.4);
  await clickOn(label('procedures'), 'right');
  await entry(/^Download$/).waitFor();
  await captionAbove('Download them together');
  await show(0.3);
  await clickOn(entry(/^Download$/));
  await message('downloaded from DEV');
  await show(1);
  await clearMessages();
  await clickOn(page.locator('.activitybar .action-item', { has: page.locator('[aria-label^="Explorer"]') }));
  for (const [folder, inside] of [['sales', 'procedures'], ['procedures', 'close_order.hdbprocedure'], ['data', 'ORDERS.hdbtable']]) {
    await clickOn(label(folder));
    await treeItem(inside).waitFor();
  }
  await captionAbove('Each package is a folder in your workspace');
  await show(2.2);
}
