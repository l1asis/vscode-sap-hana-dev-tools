// The rows of a table from the catalog: a filter that starts with a cell, a sort order, and the query in a console.
export const sidebar = true;

export async function scene({ page, show, caption, openConnections, treeItem, answer, line, webview, clickOn, showPointer }) {
  await openConnections();
  await treeItem('DEV').click();
  await treeItem('Catalog').click();
  await answer('not-a-password');
  await page.keyboard.press('Enter');
  await treeItem('SHOP').click();
  await treeItem('Tables').click();
  await treeItem('ORDERS').waitFor();
  await showPointer();
  await caption('Preview a table or view');
  await show(0.8);
  await treeItem('ORDERS').hover();
  await clickOn(treeItem('ORDERS').locator('.action-label[aria-label^="Preview Data"]'));
  const view = await webview('#grid');
  const cell = (text) => view.locator('#rows .cell', { hasText: text }).first();
  await cell('Alma Bikes').waitFor();
  await show(1.6);

  await clickOn(cell('DE'));
  await caption('Filter by the value of a cell', 'F');
  await show(0.5);
  await page.keyboard.press('f');
  await view.locator('.condition input').waitFor();
  await show(1.2);
  await page.keyboard.press('Enter');
  await cell('Nordlys').waitFor({ state: 'detached' });
  await show(1.4);

  await caption('Sort by a column, also in the database');
  const header = view.locator('#columns .header', { hasText: 'AMOUNT' });
  await header.hover();
  await clickOn(header.locator('.sort'));
  await view.locator('#columns .header[aria-sort="ascending"]').waitFor();
  await show(0.7);
  await clickOn(header.locator('.sort'));
  await view.locator('#columns .header[aria-sort="descending"]').waitFor();
  await show(1.5);

  await caption('Continue with the query in an SQL console');
  await clickOn(view.locator('#open-query'));
  await line('ORDER BY AMOUNT').waitFor();
  await show(2.2);
}
