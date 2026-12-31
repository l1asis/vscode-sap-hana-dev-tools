// The XS Classic repository of a scene: the stand-in of the tests, and a connection to it.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { selfSigned } from '../../out/test/helpers/certificates.js';
import { repositoryServer } from '../../out/test/helpers/repository-server.js';

export const PASSWORD = 'not-a-password';

/** Starts the repository, and writes the connection with its address and `settings`. Returns what ends it. */
export async function startRepository(workspace, options, settings = {}) {
  const certificate = selfSigned('localhost');
  const server = await repositoryServer({
    users: { DEVELOPER: PASSWORD },
    certificate,
    delay: 250, // VS Code does not show notifications that follow each other too fast
    ...options,
  });
  const caFile = path.join(path.dirname(workspace), 'authority.pem');
  writeFileSync(caFile, certificate.cert);
  const all = {
    'hanasql.connections': [
      {
        name: 'DEV', host: 'hana-dev.example.com', port: 30015, user: 'DEVELOPER', role: 'development',
        tls: { caFile },
        xsClassic: { url: server.url },
      },
    ],
    'hanasql.defaultConnection': 'DEV',
    ...settings,
  };
  mkdirSync(path.join(workspace, '.vscode'), { recursive: true });
  writeFileSync(path.join(workspace, '.vscode', 'settings.json'), JSON.stringify(all));
  return () => server.close();
}
