// A still image: the SQL in a classic view, without and with the extension.
export const viewport = { width: 1200, height: 290 };

export async function scene({ open, openBeside, show, caption }) {
  await open('before/OPEN_ORDERS.hdbview');
  await openBeside('after/OPEN_ORDERS.hdbview');
  await caption('Without the extension', '', 'right:624px;bottom:44px');
  await caption('With the extension');
  await show(0);
}
