// A query runs from the editor: its result in the grid, a selection in it, and a statement with values for its placeholders.
export async function scene({ page, open, show, caption, logIn, line, cursorAt, webview, type, pick }) {
  // next to the short lines, above the results
  const above = (text, keys) => caption(text, keys, 'right:24px;top:126px');

  await logIn('DEV', 'not-a-password');
  await open('orders.sql');
  await line('SELECT o.ID').waitFor();
  await page.locator('.statusbar-item', { hasText: 'Select Connection' }).click();
  await pick('DEV');
  await page.keyboard.press('Enter');
  await page.locator('.statusbar-item', { hasText: 'DEV' }).waitFor();
  // the panel gets the place that the file leaves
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
  await line('SELECT o.ID').hover();
  await cursorAt(4, 8);
  await above('Run the statement at the cursor', 'Ctrl+Alt+Enter');
  await show(1.6);
  await page.keyboard.press('Control+Alt+Enter');
  const view = await webview('#grid');
  await view.locator('.cell', { hasText: 'Alma Bikes' }).first().waitFor();
  await above('The result opens in a grid');
  await show(2);
  await view.locator('#grid').focus();
  await above('Copy cells, or export the rows to a file', 'Ctrl+C');
  for (const key of ['ArrowRight', 'ArrowRight', 'Shift+ArrowRight', 'Shift+ArrowRight', 'Shift+ArrowDown', 'Shift+ArrowDown', 'Shift+ArrowDown']) {
    await page.keyboard.press(key);
    await show(0.16);
  }
  await show(1.4);
  // a click, so that VS Code knows that the editor has the focus
  await line('UPDATE ORDERS').click();
  await cursorAt(8, 10);
  await above('Placeholders ask for their values');
  await show(0.8);
  await page.keyboard.press('Control+Alt+Enter');
  await view.locator('#value-0:focus').waitFor();
  await show(0.6);
  await type('CLOSED');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await type('9124');
  await show(0.5);
  await page.keyboard.press('Enter');
  await view.locator('.outcome', { hasText: '1 row affected' }).waitFor();
  await above('Every statement has its message');
  await show(2);
}
