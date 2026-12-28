/** The files of a database module for its HDI container (`docs/specs/connectivity/hdi-deployment.md` §3). */
import { compileGlob } from '../analyzer/workspace-files';

/** The longest path that the API takes. */
const MAX_PATH = 511;

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/** `true` for the files that say how others are deployed. */
export const isConfiguration = (path: string): boolean => /^\.hdi(?:config|namespace)$/i.test(nameOf(path));

/** `true` for files that tools leave in folders. */
export const isForeign = (path: string): boolean => nameOf(path).startsWith('.git') || nameOf(path) === '.DS_Store';

/** What `.hdiignore` says: whether a path is left out, itself or with a folder above it. */
export function ignoredBy(hdiignore: string): (path: string) => boolean {
  const patterns = hdiignore.split(/\r?\n/).map((line) => line.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '')).filter((line) => line && !line.startsWith('#'));
  const matchers = patterns.map((pattern) => compileGlob(pattern));
  return (path) => {
    const parts = path.split('/');
    return parts.some((_, i) => matchers.some((matches) => matches(parts.slice(0, i + 1).join('/'))));
  };
}

/** The configuration files among `all` that are in the folder of a file or above it, from the top. */
export function configurationFor(files: readonly string[], all: readonly string[]): string[] {
  const own = new Set(files);
  return all
    .filter((path) => isConfiguration(path) && !own.has(path))
    .filter((path) => {
      const folder = path.slice(0, path.lastIndexOf('/') + 1);
      return files.some((file) => file.startsWith(folder));
    })
    .sort((a, b) => a.split('/').length - b.split('/').length || (a < b ? -1 : 1));
}

/** Why the container cannot take a file, else `undefined`. */
export function problemOf(path: string, content: Uint8Array): string | undefined {
  if (path.length > MAX_PATH) return `the path ${path} has more than ${MAX_PATH} characters.`;
  const isTemplate = /\.hdbsynonymtemplate$/i.test(path) || (/\.\w+config$/i.test(path) && /"[^"\r\n]*\.configure"\s*:/.test(Buffer.from(content).toString('utf8')));
  return isTemplate ? `${nameOf(path)} takes values from the services of the application, which only the HDI Deployer can fill in. Deploy the module with @sap/hdi-deploy.` : undefined;
}

/** The paths below the module where the file of a container path can be, the likeliest first. A reusable module in `node_modules` is in `lib` of the container. */
export function localPaths(path: string): string[] {
  if (path.split('/').some((part) => part === '' || part === '.' || part === '..')) return [];
  const [, name, rest] = /^lib\/((?:@[^/]+\/)?[^/]+)\/(.+)$/.exec(path) ?? [];
  return name === undefined ? [path] : [path, `node_modules/${name}/src/${rest}`];
}
