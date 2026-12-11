import pg from 'pg';
import { config } from '../config.js';

// numeric dan bigint dikembalikan sebagai string agar nilai uang tidak melewati float.
pg.types.setTypeParser(1082, (v) => v); // date tetap 'YYYY-MM-DD'

let appPool;
export function pool() {
  if (!appPool) {
    const { host, port, database, app } = config.db;
    appPool = new pg.Pool({ host, port, database, user: app.user, password: app.password(), max: 10 });
  }
  return appPool;
}

/**
 * Jalankan fn dalam transaksi dengan app.tenant_id terpasang (SET LOCAL via set_config is_local=true).
 * tenantId selalu berasal dari token yang diverifikasi server, bukan dari payload klien.
 */
export async function withTenant(tenantId, fn) {
  const client = await pool().connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

export async function withoutTenant(fn) {
  const client = await pool().connect();
  try {
    return await fn(client);
  } finally {
    client.release();
  }
}

export async function closePool() {
  if (appPool) await appPool.end();
  appPool = undefined;
}
