// All rows of a table go to a file: the command in the catalog, the form with the options, and the file.
export const sidebar = true;

export async function scene({ page, show, captionAbove, openConnections, treeItem, answer, line, webview, message, clickOn, showPointer }) {
  const entry = (name) => page.locator('.monaco-menu .action-item', { hasText: name }).last();

  await openConnections();
  await treeItem('DEV').click();
  await treeItem('Catalog').click();
  await answer('not-a-password');
  await page.keyboard.press('Enter');
  await treeItem('SHOP').click();
  await treeItem('Tables').click();
  await treeItem('ORDERS').waitFor();
  await showPointer();
  await captionAbove('Export a table or view');
  await show(0.8);
  await clickOn(treeItem('ORDERS').locator('.label-name'), 'right');
  await entry('Export Data').waitFor();
  await show(0.5);
  await clickOn(entry('Export Data'));
  const view = await webview('#export-form:not([hidden])');
  await view.locator('#export-format:focus').waitFor();
  await captionAbove('Choose the format and its options');
  await show(1.8);
  await clickOn(view.locator('#export-submit'));
  // the dialog proposes a file in the workspace, whose path is that of the recorder
  await page.locator('.quick-input-widget:visible input').first().waitFor();
  await page.waitForTimeout(500);
  await page.keyboard.press('Enter');
  await message('2,500 rows');
  await captionAbove('All rows are in the file');
  await show(1.8);
  await clickOn(page.locator('.notifications-toasts .monaco-button', { hasText: 'Open File' }));
  await line('Alma Bikes').waitFor();
  await show(2.2);
}
