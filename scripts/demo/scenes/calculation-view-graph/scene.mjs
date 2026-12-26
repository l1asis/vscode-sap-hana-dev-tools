// A still image: a calculation view beside its XML, with the lineage of a column.
export const viewport = { width: 1120, height: 760 };

export async function scene({ open, show, command, webview }) {
  await open('CV_REVENUE.hdbcalculationview');
  await command('SAP HANA: Open Calculation View Graph');
  const graph = await webview('#canvas .node');
  await graph.locator('.node', { hasText: 'by_country' }).first().click();
  await graph.locator('#details').getByText('REVENUE').first().click();
  await graph.locator('#lineage').waitFor();
  await graph.locator('#fit').click();
  await show(0);
}
