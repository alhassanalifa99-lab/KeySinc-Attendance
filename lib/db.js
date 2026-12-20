// lib/db.js
// Neon PostgreSQL connection pool for Next.js (App Router, Node.js runtime).
//
// Setup:
//   npm install @neondatabase/serverless
//   .env.local  ->  DATABASE_URL="postgresql://user:pass@ep-xxxx.neon.tech/dbname?sslmode=require"
//
// Notes:
//   - Use the *pooled* Neon connection string (host contains "-pooler") on Vercel.
//   - Node 22+ (Vercel's default) has a global WebSocket, so no `ws` package is needed.
//     On older Node versions, install `ws` and set:
//       neonConfig.webSocketConstructor = require('ws');
//   - API routes that import this file must run on the Node.js runtime
//     (the default). Do not add `export const runtime = 'edge'` to them.

import { neon, Pool } from '@neondatabase/serverless';

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is not set. Add it to .env.local and to your Vercel project settings.');
}

const connectionString = process.env.DATABASE_URL;
const databaseHostname = new URL(connectionString).hostname;
if (
  databaseHostname.endsWith('.neon.tech') &&
  !databaseHostname.split('.')[0].endsWith('-pooler')
) {
  console.warn('[db] DATABASE_URL uses an unpooled Neon hostname. Use the pooled (-pooler) endpoint for transaction connections.');
}

// Reuse both clients across hot reloads. Stateless queries use Neon HTTP and
// do not occupy a PostgreSQL connection; the Pool is kept for transactions.
const globalForDb = globalThis;
const sql =
  globalForDb.__neonHttpSql ??
  neon(connectionString, { fullResults: true });

const pool =
  globalForDb.__neonPool ??
  new Pool({
    connectionString,
    max: 5,                        // small: each serverless instance is short-lived
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
  });

if (!globalForDb.__neonHttpSql) {
  globalForDb.__neonHttpSql = sql;
}

if (!globalForDb.__neonPool) {
  pool.on('error', (err) => {
    console.error('[db] Unexpected pool error:', err);
  });
  globalForDb.__neonPool = pool;
}

/**
 * Run a single parameterised query.
 *   const { rows } = await query('SELECT * FROM students WHERE index_number = $1', [idx]);
 *
 * On failure, the thrown error keeps pg's `code` (e.g. '23505' for unique
 * violations) and `constraint` (e.g. 'attendance_unique_device'), which the
 * sign-in route uses to tell duplicate index numbers from duplicate devices.
 */
export async function query(text, params = []) {
  return sql.query(text, params);
}

/**
 * Run several statements atomically.
 *   await withTransaction(async (client) => {
 *     await client.query('UPDATE sessions SET ...');
 *     await client.query('...');
 *   });
 */
export async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackErr) {
      console.error('[db] Rollback failed:', rollbackErr);
    }
    throw err;
  } finally {
    client.release();
  }
}

export function getDbErrorCode(error) {
  return (
    error?.code ||
    error?.sourceError?.code ||
    error?.sourceError?.cause?.code ||
    error?.cause?.code ||
    "SERVER_ERROR"
  );
}

export default pool;