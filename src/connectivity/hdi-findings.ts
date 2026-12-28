/** The errors and warnings in the messages of an HDI container (`docs/specs/connectivity/hdi-deployment.md` §5, §7). */
import type { HdiMessage } from './hdi-container';

/** An error or warning about a file. */
export interface HdiFinding extends Pick<HdiMessage, 'code' | 'message' | 'path' | 'location'> {
  readonly isError: boolean;
}

const isProblem = ({ severity }: HdiMessage): boolean => severity === 'ERROR' || severity === 'WARNING';

/** The findings, each once. A message whose reason follows is left out. */
export function findingsOf(messages: readonly HdiMessage[]): HdiFinding[] {
  const problems = messages.filter(isProblem);
  const found = new Map<string, HdiFinding>();
  for (const [i, { severity, code, message, path, location, level }] of problems.entries()) {
    const next = problems[i + 1];
    if (!path || (next?.path === path && next.level > level)) continue;
    const finding = { isError: severity === 'ERROR', code, message, path, location };
    const key = JSON.stringify(finding);
    if (!found.has(key)) found.set(key, finding);
  }
  return [...found.values()];
}

/** Why a request failed when no message is about a file: the error that is the deepest. */
export function reasonOf(messages: readonly HdiMessage[]): string | undefined {
  const errors = messages.filter(({ severity }) => severity === 'ERROR');
  return errors.reduce<HdiMessage | undefined>((best, error) => (best && best.level >= error.level ? best : error), undefined)?.message;
}

/** A message as a line of the log. */
export const logLine = ({ severity, message, path, location, level }: HdiMessage): string =>
  `${'  '.repeat(level)}${severity === 'INFO' ? '' : `${severity}: `}${message}${severity !== 'INFO' && path ? ` (${path}${/^0:0$|^$/.test(location) ? '' : `:${location}`})` : ''}`;

/** The messages of the server in a file that the HDI Deployer wrote with `--structured-log`. */
export function readStructuredLog(log: string): HdiMessage[] {
  const text = (value: unknown): string => (typeof value === 'string' || typeof value === 'number' ? String(value) : '');
  return log.split(/\r?\n/).flatMap((line) => {
    let entry: unknown;
    try {
      entry = JSON.parse(line);
    } catch {
      return [];
    }
    if (typeof entry !== 'object' || entry === null || !('origin' in entry) || entry.origin !== 'server') return [];
    const { severity, message_code, message, path, location, level, type } = entry as Record<string, unknown>;
    return [{ severity: text(severity), code: text(message_code), message: text(message), path: text(path), location: text(location), level: Number(level) || 0, type: text(type) }];
  });
}
