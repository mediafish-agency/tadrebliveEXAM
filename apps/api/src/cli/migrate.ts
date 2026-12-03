/** Apply pending migrations (deploy.sh runs this before the switch; migrations are expand-only). */
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { closeDatabase, database } from '../db/db.js';

const migrationsFolder = fileURLToPath(new URL('../../drizzle', import.meta.url));
try {
  await migrate(database().db, { migrationsFolder });
  console.log('migrations applied');
} finally {
  await closeDatabase();
}
