/**
 * The program that the `pre-commit` hook starts (`docs/specs/connectivity/git-changes.md` §5.3). It asks the window of
 * VS Code whether SAP HANA accepts the staged files. It runs on its own, so it uses nothing but Node.js.
 */
import * as net from 'node:net';
import * as path from 'node:path';

/** The exit code that stops the commit. Every other one lets it go on. */
const REFUSED = 10;

/** Where the window listens: a named pipe on Windows, which Git's shell cannot hand over with its real name. */
export const pipePath = (place: string): string => (process.platform === 'win32' ? `\\\\.\\pipe\\${place}` : path.join(place, 'check.sock'));

function main(place: string): void {
  const say = (line: string): void => void process.stderr.write(`${line}\n`);
  // a program that reads the output gets the result in the first line
  if (process.stderr.isTTY) say('SAP HANA: VS Code checks the staged files…');
  let answer = '';
  const socket = net.connect(pipePath(place), () => {
    const index = process.env.GIT_INDEX_FILE;
    socket.write(`${JSON.stringify({ root: process.cwd(), ...(index ? { index: path.resolve(index) } : {}) })}\n`);
  });
  socket.setEncoding('utf8');
  socket.on('data', (text: string) => (answer += text));
  socket.on('error', () => undefined);
  socket.on('close', () => {
    try {
      const { ok, lines } = JSON.parse(answer) as { ok: boolean; lines: string[] };
      lines.forEach(say);
      process.exitCode = ok ? 0 : REFUSED;
    } catch {
      say('SAP HANA: the staged files were not checked, because VS Code did not answer.');
    }
  });
}

if (require.main === module) main(process.argv[2]);
