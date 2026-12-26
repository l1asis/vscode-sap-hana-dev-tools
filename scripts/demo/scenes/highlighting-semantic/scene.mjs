// A still image: a procedure without and with semantic highlighting.
export const viewport = { width: 1200, height: 290 };

export async function scene({ open, openBeside, show, caption }) {
  await open('before/COUNT_EVENTS.hdbprocedure');
  await openBeside('after/COUNT_EVENTS.hdbprocedure');
  await caption('Without semantic highlighting', '', 'right:624px;bottom:44px');
  await caption('With semantic highlighting');
  await show(0);
}
