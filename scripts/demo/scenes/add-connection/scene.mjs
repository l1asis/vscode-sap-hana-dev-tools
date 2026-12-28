// The first connection: added in the SAP HANA view, tested, saved, and expanded to the schemas of its database.
export const sidebar = true;

export async function scene({ page, show, captionAbove, openConnections, treeItem, typeAnswer, pick, message, clearMessages, showPointer, clickOn }) {
  await openConnections();
  const add = page.locator('.part.sidebar .monaco-button', { hasText: 'Add Connection' });
  await add.waitFor();
  await showPointer();
  await captionAbove('The SAP HANA view');
  await show(0.8);
  await clickOn(add);
  await captionAbove('Host and port');
  await typeAnswer('hana-dev.example.com:30015', { fast: true });
  await show(0.5);
  await page.keyboard.press('Enter');
  await typeAnswer('DEVELOPER', { fast: true });
  await show(0.2);
  await page.keyboard.press('Enter');
  await captionAbove('Passwords stay out of the settings');
  await typeAnswer('not-a-password', { fast: true });
  await show(0.8);
  await page.keyboard.press('Enter');
  await pick('development');
  await show(0.5);
  await page.keyboard.press('Enter');
  await typeAnswer('DEV');
  await show(0.2);
  await page.keyboard.press('Enter');
  await pick('Test Connection');
  await captionAbove('Check the values and test them');
  await show(1.2);
  await page.keyboard.press('Enter');
  await message('DEV works');
  await captionAbove('The connection works');
  await show(1.2);
  await pick('Save');
  await page.keyboard.press('Enter');
  await treeItem('DEV').waitFor();
  await clearMessages();
  await captionAbove('Browse the database');
  for (const label of ['DEV', 'Catalog', 'SHOP', 'Tables']) {
    await treeItem(label).waitFor();
    await show(0.2);
    await clickOn(treeItem(label).locator('.label-name'));
  }
  await treeItem('PRODUCTS').waitFor();
  await show(2);
}
