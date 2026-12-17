import fs from 'node:fs/promises';
import { createDbConnection, runSqlMigrations } from '@dockpilot/db';
import { loadConfig } from './config.js';
import { createApp } from './app.js';

async function main() {
  const config = loadConfig();

  await fs.mkdir(config.workspacesDir, { recursive: true });
  await fs.mkdir(config.backupsDir, { recursive: true });
  await fs.mkdir(config.traefikDynamicDir, { recursive: true });

  const dbConn = createDbConnection(config.databaseUrl);
  await runSqlMigrations(dbConn.pool);

  const { app } = await createApp({ db: dbConn.db, config });

  const shutdown = async () => {
    await app.close();
    await dbConn.close();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await app.listen({ host: config.apiHost, port: config.apiPort });
}

main().catch((err) => {
  console.error('Fatal API startup error:', err);
  process.exit(1);
});
