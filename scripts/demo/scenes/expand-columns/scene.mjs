// The QuickFix that writes out the columns of a SELECT *.
export const viewport = { width: 960, height: 440 };

export async function scene({ page, editor, line, open, show, caption, openQuickFix }) {
  await open('ORDER_LIST.hdbview');
  await editor.locator('.squiggly-warning, .squiggly-info').first().waitFor();
  await caption('SELECT * reads every column');
  await show(1.8);
  await page.keyboard.press('F8');
  await page.locator('.marker-widget').waitFor();
  await page.keyboard.press('Escape');
  await caption('Quick Fix', 'Ctrl+.');
  await openQuickFix('Expand * into columns');
  await show(1.6);
  await page.keyboard.press('Enter');
  await line('o.ORDERED_ON').waitFor();
  await page.locator('.statusbar-item', { hasText: /^\s*0\s*0\s*$/ }).waitFor();
  await caption('The columns of both tables');
  await show(2.6);
}
