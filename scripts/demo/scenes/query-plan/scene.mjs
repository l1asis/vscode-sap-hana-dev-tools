// The plan of a query opens as a tree: a join without a condition stands out, and its details are next to it.
export async function scene({ page, open, show, caption, logIn, line, cursorAt, webview, pick, clickOn, showPointer }) {
  // at the right of the code, above the plan
  const above = (text, keys) => caption(text, keys, 'right:24px;top:118px');
  const entry = (name) => page.locator('.monaco-menu .action-item', { hasText: name }).last();

  await logIn('DEV', 'not-a-password');
  await open('customers.sql');
  await line('SELECT c.NAME').waitFor();
  await page.locator('.statusbar-item', { hasText: 'Select Connection' }).click();
  await pick('DEV');
  await page.keyboard.press('Enter');
  await page.locator('.statusbar-item', { hasText: 'DEV' }).waitFor();
  const panel = page.locator('.part.panel');
  await page.keyboard.press('Control+j');
  await panel.waitFor();
  const { x, y, width } = await panel.boundingBox();
  const borders = await page.locator('.monaco-sash.horizontal:not(.disabled)').evaluateAll((all) => all.map((sash) => sash.getBoundingClientRect()).filter((box) => box.width > 0).map((box) => box.y + box.height / 2));
  const border = borders.sort((a, b) => Math.abs(a - y) - Math.abs(b - y))[0];
  await page.mouse.move(x + width / 2, border);
  await page.mouse.down();
  await page.mouse.move(x + width / 2, 222, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.press('Control+j');
  await panel.waitFor({ state: 'hidden' });
  await cursorAt(3, 8);
  await showPointer();
  await above('Explain the query at the cursor');
  await show(1.2);
  await clickOn(line('FROM ORDERS o'), 'right');
  await entry('Explain Plan').waitFor();
  await show(0.4);
  await clickOn(entry('Explain Plan'));
  const view = await webview('#plan-tree');
  const row = (name) => view.locator('#plan-rows tr', { hasText: name }).first();
  await row('NESTED LOOP JOIN').waitFor();
  await above('The plan opens as a tree, and nothing ran');
  await show(2.4);
  await clickOn(row('NESTED LOOP JOIN').locator('.operator span').nth(1));
  await above('9 million rows: a join condition is missing');
  await show(2.6);
  await clickOn(row('ORDERS').locator('.operator span').nth(1));
  await above('Each step has its details');
  await show(2);
}
