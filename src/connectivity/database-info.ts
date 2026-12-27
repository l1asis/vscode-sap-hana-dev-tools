/** Name and version of the connected database (`docs/specs/connectivity/live-access.md` §2). */
import type { SqlConnection } from './sql';

export interface DatabaseInfo {
  readonly systemId: string;
  readonly databaseName: string;
  /** Major, minor, patch and build, separated by dots. */
  readonly version: string;
}

export async function readDatabaseInfo(connection: SqlConnection): Promise<DatabaseInfo> {
  const [row] = await connection.query('SELECT SYSTEM_ID, DATABASE_NAME, VERSION FROM SYS.M_DATABASE');
  if (!row) throw new Error('SYS.M_DATABASE has no row.');
  return { systemId: String(row.SYSTEM_ID), databaseName: String(row.DATABASE_NAME), version: String(row.VERSION) };
}
