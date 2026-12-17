import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface QueryExecutor {
  query(sql: string, params?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_MIGRATIONS_DIR = path.resolve(__dirname, '../drizzle');

export async function runSqlMigrations(
  executor: QueryExecutor,
  migrationsDir: string = DEFAULT_MIGRATIONS_DIR,
): Promise<string[]> {
  await executor.query(`
    CREATE TABLE IF NOT EXISTS "_dockpilot_migrations" (
      "name" text PRIMARY KEY NOT NULL,
      "applied_at" timestamptz DEFAULT now() NOT NULL
    );
  `);

  const entries = await fs.readdir(migrationsDir);
  const sqlFiles = entries.filter((f) => f.endsWith('.sql')).sort();
  const applied: string[] = [];

  for (const file of sqlFiles) {
    const existing = await executor.query(
      'SELECT "name" FROM "_dockpilot_migrations" WHERE "name" = $1',
      [file],
    );
    if (existing.rows.length > 0) {
      continue;
    }

    const sql = await fs.readFile(path.join(migrationsDir, file), 'utf8');
    await executor.query('BEGIN');
    try {
      await executor.query(sql);
      await executor.query('INSERT INTO "_dockpilot_migrations" ("name") VALUES ($1)', [file]);
      await executor.query('COMMIT');
      applied.push(file);
    } catch (err) {
      await executor.query('ROLLBACK');
      throw err;
    }
  }

  return applied;
}
