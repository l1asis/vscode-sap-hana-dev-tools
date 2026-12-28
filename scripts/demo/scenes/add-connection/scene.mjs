// The first connection: added in the SAP HANA view, tested, saved, and expanded to the schemas of its database.
export const sidebar = true;

export async function scene({ page, show, captionAbove, openConnections, treeItem, answer, pick, message }) {
  await openConnections();
  const add = page.locator('.part.sidebar .monaco-button', { hasText: 'Add Connection' });
  await add.waitFor();
  await captionAbove('The SAP HANA view');
  await show(1.4);
  await add.click();
  await answer('hana-dev.example.com:30015');
  await captionAbove('Host and port');
  await show(1.3);
  await page.keyboard.press('Enter');
  await answer('DEVELOPER');
  await page.keyboard.press('Enter');
  await answer('not-a-password');
  await captionAbove('Passwords stay out of the settings');
  await show(1.4);
  await page.keyboard.press('Enter');
  await pick('development');
  await page.keyboard.press('Enter');
  await answer('DEV');
  await page.keyboard.press('Enter');
  await pick('Test Connection');
  await captionAbove('Check the values and test them');
  await show(1.5);
  await page.keyboard.press('Enter');
  await message('DEV works');
  await captionAbove('The connection works');
  await show(1.8);
  await pick('Save');
  await page.keyboard.press('Enter');
  await treeItem('DEV').click();
  await treeItem('Catalog').click();
  await treeItem('SHOP').click();
  await treeItem('Tables').click();
  await treeItem('PRODUCTS').waitFor();
  await captionAbove('Browse the database');
  await show(2.4);
}
