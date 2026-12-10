import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate as drizzleMigrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { runKitMigrations } from '@integrata/server-kit';
import { env } from '../env.js';
import * as schema from './schema.js';

export const pool = new pg.Pool({ connectionString: env.DATABASE_URL, max: env.DATABASE_POOL_MAX });
export const db = drizzle(pool, { schema });
export { schema };

const here = path.dirname(fileURLToPath(import.meta.url));

/** The kit's tables first (sessions, audit log), then Documents' own versioned migrations in /drizzle. */
export async function migrate() {
  const client = await pool.connect();
  try { await runKitMigrations(client); } finally { client.release(); }
  await drizzleMigrate(db, { migrationsFolder: path.resolve(here, '../../../drizzle') });
}
