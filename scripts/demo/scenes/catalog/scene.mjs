// The catalog of a database: a filter, the definition of an object, and the file that defines another one.
export const sidebar = true;

export async function scene({ page, show, caption, openConnections, treeItem, answer, line, typeAnswer, clickOn, showPointer }) {
  /** Clicks a button of a row, which is there while the mouse is over it. */
  const press = async (label, button) => {
    await treeItem(label).hover();
    await clickOn(treeItem(label).locator(`.action-label[aria-label^="${button}"]`));
  };

  await openConnections();
  await treeItem('DEV').click();
  await treeItem('Catalog').click();
  await answer('not-a-password');
  await page.keyboard.press('Enter');
  await treeItem('SHOP').click();
  await treeItem('Tables').click();
  await treeItem('CATEGORIES').waitFor();
  await showPointer();
  await caption('The catalog of the database');
  await show(1);
  await press('SHOP', 'Filter');
  await caption('Filter a schema by name');
  await typeAnswer('order');
  await show(0.6);
  await page.keyboard.press('Enter');
  await treeItem('CATEGORIES').waitFor({ state: 'detached' });
  await show(0.3);
  await clickOn(treeItem('Procedures').locator('.label-name'));
  await treeItem('CLOSE_ORDER').waitFor();
  await show(0.7);
  await press('CLOSE_ORDER', 'Open Definition');
  await line('SET STATUS').waitFor();
  await caption('Open a definition');
  await show(1.6);
  await press('ORDERS', 'Go to Workspace File');
  await page.locator('.tab.active', { hasText: 'ORDERS.hdbtable' }).waitFor();
  await caption('Go to the file of your workspace');
  await show(2.2);
}
