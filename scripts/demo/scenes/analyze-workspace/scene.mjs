// Analyze Workspace lists the problems of files that are not open.
export const sidebar = true;

export async function scene({ page, show, caption, typeCommand, command }) {
  await page.locator('.explorer-folders-view .monaco-list-row', { hasText: 'data' }).waitFor();
  for (const folder of ['services', 'procedures', 'data']) await page.locator('.explorer-folders-view .monaco-list-row', { hasText: folder }).click();
  await command('Problems: Focus on Problems View');
  await command('View: Toggle Maximized Panel');
  await caption('No file is open');
  await show(1.6);
  await caption('Analyze Workspace', 'F1');
  await typeCommand('analyze work', 'SAP HANA: Analyze Workspace');
  await show(0.8);
  await page.keyboard.press('Enter');
  await page.locator('.output-view .view-line', { hasText: 'By file' }).waitFor();
  await caption('A summary per rule and file');
  await show(2.4);
  await command('Problems: Focus on Problems View');
  await page.locator('.markers-panel .monaco-list-row', { hasText: 'orders.xsjs' }).waitFor();
  await caption('The problems of every file');
  await show(3.2);
}
