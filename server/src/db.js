import { readFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));

// Uses a real PostgreSQL server when DATABASE_URL is set; otherwise an embedded
// PostgreSQL (PGlite) stored on disk, so the app runs with no database setup.
async function connect() {
  if (process.env.DATABASE_URL) {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    return {
      kind: 'postgres',
      query: (text, params) => pool.query(text, params),
      exec: (sql) => pool.query(sql),
    };
  }
  const { PGlite } = await import('@electric-sql/pglite');
  const dataDir = path.join(here, '..', 'data', 'pglite');
  await mkdir(dataDir, { recursive: true });
  const lite = new PGlite(dataDir);
  return {
    kind: 'pglite',
    query: (text, params) => lite.query(text, params),
    exec: (sql) => lite.exec(sql),
  };
}

export const db = await connect();

const schema = await readFile(path.join(here, 'schema.sql'), 'utf8');
await db.exec(schema);
