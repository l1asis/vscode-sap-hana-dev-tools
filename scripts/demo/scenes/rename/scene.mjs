// A table is renamed in every file that names it, and its file with it.
export const sidebar = true;
export const viewport = { width: 960, height: 420 };

export async function scene({ page, open, openBeside, show, caption, cursorAt }) {
  await open('OPEN_ORDERS.hdbview');
  await openBeside('close_order.hdbprocedure');
  await cursorAt(7, 12);
  await caption('A table that several files use');
  await show(1.5);
  await page.keyboard.press('F2');
  await page.locator('.rename-box input').waitFor();
  await caption('Rename Symbol', 'F2');
  await show(1.2);
  await page.keyboard.type('SALES_ORDERS');
  await show(1.2);
  await page.keyboard.press('Enter');
  await page.locator('.explorer-folders-view .monaco-list-row', { hasText: 'SALES_ORDERS.hdbtable' }).waitFor();
  for (const text of [/FROM\sSALES_ORDERS/, /UPDATE\sSALES_ORDERS/]) await page.locator('.view-line', { hasText: text }).waitFor();
  await caption('Renamed in every file');
  await show(2.5);
}
