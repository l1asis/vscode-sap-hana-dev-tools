/** Which connection an editor uses (`docs/specs/connectivity/connections.md` §5). */
import { addressOf, hdiOf, tlsWarning, xsClassicOf, type Connection, type ConnectionEntry } from './connection-settings';

export interface ActiveConnection {
  readonly connection: Connection;
  /** Chosen for the file, or the default of the settings. */
  readonly from: 'file' | 'default';
}

/**
 * The connection for a file with the choice `chosen` and the default `byDefault`. A choice whose connection is gone does
 * not fall back to the default, which could be another system.
 */
export function activeConnection(entries: readonly ConnectionEntry[], chosen: string | undefined, byDefault: string | undefined): ActiveConnection | undefined {
  const name = chosen ?? byDefault;
  const connection = name ? entries.find((e) => e.connection?.name === name)?.connection : undefined;
  return connection && { connection, from: chosen === undefined ? 'default' : 'file' };
}

export interface StatusText {
  readonly text: string;
  readonly tooltip: string;
  readonly productive: boolean;
}

/** What a tooltip says about a connection, line by line. */
export function detailsOf(connection: Connection): string[] {
  const warning = tlsWarning(connection);
  const xsClassic = xsClassicOf(connection);
  const hdi = hdiOf(connection);
  const { binding } = connection;
  return [
    `SAP HANA connection ${connection.name} (${connection.role})`,
    `${connection.user} at ${addressOf(connection)}`,
    ...(xsClassic ? [`XS Classic: ${xsClassic.user} at ${xsClassic.url}`] : []),
    ...(hdi ? [`HDI container: ${hdi.user} at ${hdi.container}`] : []),
    ...(binding ? [`Service binding: ${binding.service ? `${binding.service} in ` : ''}${binding.file}`] : []),
    warning ? `Warning: ${warning}` : 'Encrypted, with a checked certificate',
  ];
}

/** The status bar item for the connection of an editor. `catalog`: whether the editor uses its catalog. */
export function statusOf(active: ActiveConnection | undefined, catalog?: string): StatusText {
  if (!active) return { text: '$(database) Select Connection', tooltip: 'SAP HANA: no connection is selected for this file.', productive: false };
  const { connection, from } = active;
  const productive = connection.role === 'productive';
  const warning = tlsWarning(connection);
  return {
    text: `$(database) ${escapeIcons(connection.name)}${productive ? ' (productive)' : ''}${warning ? ' $(unlock)' : ''}`,
    tooltip: [...detailsOf(connection), from === 'file' ? 'Selected for this file' : 'The default connection', ...(catalog ? [catalog] : [])].join('\n'),
    productive,
  };
}

/** `text` for a label, where `$(name)` would be drawn as an icon. */
export const escapeIcons = (text: string): string => text.replace(/\$\(/g, '$\u200b(');
