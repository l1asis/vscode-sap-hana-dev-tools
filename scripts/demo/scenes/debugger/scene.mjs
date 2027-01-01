// A call from an SQL console waits at a breakpoint in the file of its procedure: the rows of a table variable, and a step.
export const viewport = { width: 1120, height: 640 };

export async function scene({ page, editor, open, show, caption, findCommand, pick, logIn, line, webview, clickOn, showPointer }) {
  const variable = (name) => page.locator('.debug-variables .monaco-list-row', { hasText: name }).first();

  // from the start: VS Code expands the variables only in a view that is open
  await page.locator('.activitybar .action-item', { has: page.locator('[aria-label^="Run and Debug"]') }).click();
  await page.locator('.part.sidebar .pane-header', { hasText: 'Variables' }).waitFor();
  await logIn('DEV', 'not-a-password');
  await findCommand('SAP HANA: Open SQL Console');
  await page.keyboard.press('Enter');
  await pick('DEV');
  await page.keyboard.press('Enter');
  await page.locator('.tab.active', { hasText: 'DEV 1' }).waitFor();
  await editor.click();
  await page.keyboard.insertText(`CALL "SHOP"."db::CLOSE_ORDERS"('DE', ?, ?);`);
  await line('CLOSE_ORDERS').waitFor();
  await open('CLOSE_ORDERS.hdbprocedure');
  await line('SELECT COUNT').waitFor();
  await showPointer();
  await caption('Set a breakpoint in the file of a procedure');
  await show(1);
  // the margin left of the number of the line
  const { y, height } = await line('SELECT COUNT').boundingBox();
  const margin = await editor.locator('.glyph-margin').first().boundingBox();
  await clickOn({ waitFor: async () => undefined, boundingBox: async () => ({ x: margin.x, y, width: margin.width, height }) });
  await page.locator('.codicon-debug-breakpoint, .codicon-debug-breakpoint-unverified').first().waitFor();
  await show(0.7);

  await clickOn(page.locator('.tab', { hasText: 'DEV 1' }));
  await line('CALL').waitFor();
  await caption('Debug the SQL console that calls it');
  await show(0.5);
  await clickOn(page.locator('.editor-actions .action-label[aria-label^="Debug SQL Console"]'));
  await page.locator('.debug-toolbar').waitFor();
  await show(0.5);
  await line('CALL').click();
  await caption('Run the call', 'Ctrl+Alt+Enter');
  await show(0.6);
  await page.keyboard.press('Control+Alt+Enter');
  const view = await webview('#grid');
  // the call runs while it waits: the screen never settles with the time and the turning circle, and how long it took differs
  await view.evaluate(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('#busy { animation: none !important; } #clock, #status { display: none; }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  });
  await page.locator('.debug-top-stack-frame-line').first().waitFor();
  await variable('OPEN_ORDERS').waitFor();
  await caption('It waits at the breakpoint');
  await show(1.5);
  await clickOn(variable('OPEN_ORDERS'));
  await variable('[3]').waitFor();
  await caption('Look at the rows of a table variable');
  await show(2.2);
  await caption('Go on step by step', 'F10');
  await show(0.5);
  await page.keyboard.press('F10');
  await variable('1645.90').waitFor();
  await show(2);
  await caption('Let the call end', 'F5');
  await show(0.5);
  await page.keyboard.press('F5');
  await view.locator('.cell', { hasText: '1645.90' }).first().waitFor();
  await show(2);
}
