// A style hint, fixed for the whole file.
export const viewport = { width: 960, height: 480 };

export async function scene({ page, editor, line, open, show, caption, cursorAt, openQuickFix }) {
  await open('monthly_report.sql');
  await editor.locator('.squiggly-hint, .squiggly-info').first().waitFor();
  await caption('Keywords in upper and lower case');
  await show(2);
  await cursorAt(3, 1);
  await caption('Quick Fix', 'Ctrl+.');
  await openQuickFix('Change every keyword in this file to upper case');
  await show(1.8);
  await page.keyboard.press('Enter');
  await line('HAVING SUM').waitFor();
  await caption('Fixed in the whole file');
  await show(2.4);
}
