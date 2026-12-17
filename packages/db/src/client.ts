import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema.js';

export type DockPilotDb = NodePgDatabase<typeof schema>;

export interface DbConnection {
  db: DockPilotDb;
  pool: pg.Pool;
  close: () => Promise<void>;
}

export function createDbConnection(connectionString: string): DbConnection {
  const pool = new pg.Pool({
    connectionString,
    max: 20,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  });

  const db = drizzle(pool, { schema });

  return {
    db,
    pool,
    close: async () => {
      await pool.end();
    },
  };
}
