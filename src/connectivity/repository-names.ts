/** Packages and files of the XS Classic repository (`docs/specs/connectivity/xsc-repository.md` §2). */
import { REST_API } from './rest-info';

export interface RepositoryFile {
  /** The package with dots between its parts; empty for the root. */
  readonly package: string;
  /** The name with its suffix. */
  readonly name: string;
}

const FILES = `${REST_API}/file`;

/** Names a file in maps and messages: `<package>/<name>`. */
export const fileKey = (file: RepositoryFile): string => `${file.package}/${file.name}`;

/** The path of a file in the requests about change lists. */
export const changePath = (file: RepositoryFile): string => `${file.package.split('.').join('/')}/${file.name}`;

/** Why `name` is no package; `undefined` when it is one. */
export function packageProblem(name: string): string | undefined {
  if (name === '' || name.split('.').every((part) => /^\w[\w-]*$/.test(part))) return undefined;
  return `${name} is not the name of a package. Each part has only letters, digits, hyphens and underscores, and no hyphen at the start.`;
}

/** Why `name` is no file of the repository; `undefined` when it is one. The API would take some of these for a package. */
export function fileProblem(name: string): string | undefined {
  if (!/\.[^.]+$/.test(name)) return `${name} has no suffix. Every file of the repository needs one.`;
  return /[\p{Cc}"&?*:<>|\\/]/u.test(name) ? `${name} has a character that the repository does not allow in the name of a file.` : undefined;
}

const check = (problem: string | undefined): void => {
  if (problem) throw new Error(problem);
};

/** The path of a package in the API. Throws for a name that is none. */
export function packagePath(name: string): string {
  check(packageProblem(name));
  return name === '' ? FILES : `${FILES}/${name.split('.').join('/')}`;
}

/** The path of a file in the API. Throws for a name that is none. */
export function filePath(file: RepositoryFile): string {
  check(fileProblem(file.name));
  return `${packagePath(file.package)}/${encodeURIComponent(file.name)}`;
}

/** The file as the header `SapBackPack` names it. */
export function massTransferEntry(file: RepositoryFile): { Pkg: string; Name: string; Dir: false } {
  check(fileProblem(file.name) ?? packageProblem(file.package));
  return { Pkg: file.package.split('.').join('/'), Name: file.name, Dir: false };
}
