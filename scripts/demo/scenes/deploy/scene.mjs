// A folder is deployed to an HDI container: an error that only the container finds, its fix, and a success.
export const sidebar = true;

export async function scene({ page, open, show, captionAbove, logIn, message, clearMessages, nextProblem, closeProblem, line, cursorAt, replaceWord, showPointer, hidePointer, clickOn, moveTo, moveToSubmenu }) {
  const row = (name) => page.locator('.explorer-folders-view .monaco-list-row', { hasText: name });
  const entry = (name) => page.locator('.monaco-menu .action-item', { hasText: name }).last();
  const deploy = async () => {
    await row('src').click({ button: 'right' });
    await entry('SAP HANA HDI Container').hover();
    await entry(/^Deploy$/).hover();
  };

  await logIn('DEV', 'not-a-password');
  await open('CUSTOMER_REGIONS.hdbview');
  await line('SELECT').waitFor();
  await showPointer();
  await captionAbove('A view on a table of another schema');
  await show(1.4);
  await captionAbove('Deploy the folder');
  await clickOn(row('src'), 'right');
  await entry('SAP HANA HDI Container').waitFor();
  await show(0.3);
  await moveTo(entry('SAP HANA HDI Container'));
  await moveToSubmenu(entry(/^Deploy$/));
  await show(0.4);
  await clickOn(entry(/^Deploy$/));
  await hidePointer();
  await message('Nothing was deployed');
  await page.locator('.squiggly-error').first().waitFor();
  await captionAbove('The container reports an error');
  await show(2);
  await clearMessages();
  await page.locator('.editor-group-container.active .monaco-editor').first().click({ position: { x: 300, y: 200 } });
  await nextProblem('invalid column name', 4);
  await captionAbove('It is on its line', 'F8');
  await show(2);
  await closeProblem();
  await cursorAt(4, 11);
  await captionAbove('Fix it, and deploy again');
  await replaceWord('COUNTRY');
  await show(0.5);
  await deploy();
  await show(0.6);
  await entry(/^Deploy$/).click();
  await message('are deployed to SHOP_DB');
  await captionAbove('Deployed together');
  await show(2.4);
}
