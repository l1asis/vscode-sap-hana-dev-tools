// The README demo: format a procedure, fix an SQL injection, migrate an XS Classic table.

export async function scene({ page, editor, line, open, show, caption, nextProblem, openQuickFix }) {
  // 1. Format an untidy procedure
  await open('find_orders.hdbprocedure');
  await editor.locator('.squiggly-error').first().waitFor();
  await caption('An untidy SQLScript procedure');
  await show(2);
  await caption('Format Document', 'Shift+Alt+F');
  await show(0.9);
  await page.keyboard.press('Shift+Alt+F');
  await line('INNER JOIN "shop::items" AS i').waitFor();
  await editor.locator('.squiggly-error').first().waitFor();
  await show(2.6);

  // 2. Fix an SQL injection
  await nextProblem('risks SQL injection', 20);
  await caption('Finds SQL injection risks', 'F8');
  await show(2.8);
  await page.keyboard.press('Escape');
  await page.locator('.marker-widget').waitFor({ state: 'hidden' });
  await caption('Quick Fix', 'Ctrl+.');
  await openQuickFix('Refactor dynamic SQL');
  await show(1.6);
  await page.keyboard.press('Enter');
  await line('USING :iv_region').waitFor();
  await editor.locator('.squiggly-error').first().waitFor({ state: 'detached' });
  await caption('Now it uses a bind variable');
  await show(2.4);

  // 3. Migrate an XS Classic table to HDI
  await open('ORDERS.hdbtable');
  await line('table.columns').waitFor();
  await editor.locator('.squiggly-info').first().waitFor();
  await caption('A table in XS Classic syntax');
  await show(2);
  await caption('Convert it to HDI', 'Ctrl+.');
  await openQuickFix('Convert Classic .hdbtable to HDI DDL syntax');
  await show(1.6);
  await page.keyboard.press('Enter');
  await line('COLUMN TABLE "ORDERS"').waitFor();
  await editor.locator('.squiggly-info').first().waitFor({ state: 'detached' });
  await caption('Ready for HDI and SAP HANA Cloud');
  await show(3);
}
