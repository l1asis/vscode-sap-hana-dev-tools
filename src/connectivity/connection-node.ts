/** How the view shows an entry of the settings (`docs/specs/connectivity/connections.md` §6.1). */
import { detailsOf } from './connection-choice';
import { addressOf, credentialKey, tlsWarning, type ConnectionEntry, type Place } from './connection-settings';

export interface NodeText {
  /** Stays the same while the place, the name and the login do, so that VS Code keeps the node expanded and selected. */
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly tooltip: string;
  /** For screen readers. */
  readonly spoken: string;
  readonly icon: 'database' | 'unlock' | 'warning';
  /** The ID of a theme color. */
  readonly color?: 'errorForeground' | 'list.warningForeground';
}

export function nodeText({ connection, label, problem, place, index }: ConnectionEntry): NodeText {
  if (!connection) {
    const description = `not valid: ${problem}`;
    return {
      id: `${place}#${index}`,
      label,
      description,
      tooltip: `${label} is ${description}`,
      spoken: `${label}, ${description}`,
      icon: 'warning',
      color: 'list.warningForeground',
    };
  }
  const { name, role, user } = connection;
  const warning = tlsWarning(connection);
  const address = addressOf(connection);
  return {
    id: `${place}:${JSON.stringify([name, credentialKey(connection)])}`,
    label: name,
    description: [role, ...(warning ? [warning] : []), address].join(' · '),
    tooltip: detailsOf(connection).join('\n'),
    spoken: [name, role, ...(warning ? [`warning: ${warning}`] : []), `${user} at ${address}`].join(', '),
    icon: warning ? 'unlock' : 'database',
    color: role === 'productive' ? 'errorForeground' : warning ? 'list.warningForeground' : undefined,
  };
}

export interface EntryGroup {
  /** Missing when the entries are shown at the top. */
  readonly place?: Place;
  readonly entries: readonly ConnectionEntry[];
}

/** The entries by their place, once the workspace has one. */
export function groupsOf(entries: readonly ConnectionEntry[]): EntryGroup[] {
  if (!entries.some(({ place }) => place === 'workspace')) return [{ entries }];
  return (['workspace', 'user'] as const).map((place) => ({ place, entries: entries.filter((entry) => entry.place === place) })).filter((group) => group.entries.length > 0);
}
