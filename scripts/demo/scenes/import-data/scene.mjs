// The rows of a CSV file go into a table: the command in the catalog, the form with the columns, and the new rows.
export const sidebar = true;

export async function scene({ page, show, captionAbove, openConnections, treeItem, answer, webview, message, clickOn, showPointer }) {
  const entry = (name) => page.locator('.monaco-menu .action-item', { hasText: name }).last();

  await openConnections();
  await treeItem('DEV').click();
  await treeItem('Catalog').click();
  await answer('not-a-password');
  await page.keyboard.press('Enter');
  await treeItem('SHOP').click();
  await treeItem('Tables').click();
  await treeItem('PRODUCTS').waitFor();
  await showPointer();
  await captionAbove('Import a CSV file into a table');
  await show(0.8);
  await clickOn(treeItem('PRODUCTS').locator('.label-name'), 'right');
  await entry('Import Data').waitFor();
  await show(0.5);
  await clickOn(entry('Import Data'));
  // the dialog starts in the workspace, whose path is that of the recorder
  const box = page.locator('.quick-input-widget:visible input').first();
  await box.waitFor();
  await page.waitForTimeout(500);
  await box.press('End');
  await page.keyboard.type('new-products.csv');
  await page.waitForTimeout(500);
  await page.keyboard.press('Enter');
  const view = await webview('#import-form:not([hidden])');
  await view.locator('#delimiter:focus').waitFor();
  await captionAbove('Columns are matched by name');
  await show(2.6);
  await captionAbove('All values are checked first');
  await show(0.6);
  await clickOn(view.locator('#submit'));
  await message('8 rows were imported');
  await captionAbove('All rows are in the table');
  await show(1.8);
  await clickOn(page.locator('.notifications-toasts .monaco-button', { hasText: 'Preview Data' }));
  const rows = await webview('#grid');
  await rows.getByText('Picnic blanket').waitFor();
  await show(2.4);
}
