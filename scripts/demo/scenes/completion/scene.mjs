// Completion of a join and of columns, and the card of a built-in function.

export async function scene({ page, open, show, caption, cursorAt, type }) {
  const suggestions = page.locator('.suggest-widget.visible');
  const suggestion = (text) => suggestions.locator('.monaco-list-row', { hasText: text }).first();

  await open('due_orders.hdbprocedure');
  await cursorAt(10, 25);
  await caption('Completion knows your tables');
  await show(0.8);

  await page.keyboard.press('Enter');
  await type('JOIN ');
  await page.keyboard.press('Control+Space');
  await suggestion('CUSTOMERS').waitFor();
  await caption('Tables with their join condition', 'Ctrl+Space');
  await show(1.8);
  await page.keyboard.press('Enter');
  await suggestions.waitFor({ state: 'hidden' });
  await show(0.5);

  await page.keyboard.press('Enter');
  await type('WHERE CUSTOMERS.');
  await suggestion('COUNTRY').waitFor();
  await caption('Columns with their types');
  await show(1.3);
  await type('CO');
  await page.keyboard.press('Enter');
  await suggestions.waitFor({ state: 'hidden' });
  await type(" = 'DE'");
  await page.waitForTimeout(500);
  if (await suggestions.count()) await page.keyboard.press('Escape');
  await suggestions.waitFor({ state: 'hidden' });
  await show(0.4);

  await cursorAt(9, 24);
  await page.keyboard.press('Control+K');
  await page.keyboard.press('Control+I');
  await page.locator('.monaco-hover:visible', { hasText: 'ADD_DAYS' }).first().waitFor();
  await caption('Every built-in function explained', 'Ctrl+K Ctrl+I');
  await show(2.4);
}
