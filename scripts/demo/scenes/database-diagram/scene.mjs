// A still image: the database diagram of a small shop.
export const viewport = { width: 1200, height: 640 };

export async function scene({ page, show, command, webview }) {
  await command('SAP HANA: Open Database Diagram');
  const diagram = await webview('#canvas .node');
  await diagram.locator('#fit').click();
  await show(0);
}
