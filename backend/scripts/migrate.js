import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { config } from '../src/config.js';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const { host, port, database, admin } = config.db;
const ident = (s) => '"' + s.replace(/"/g, '""') + '"';

async function connect(db) {
  const c = new pg.Client({ host, port, user: admin.user, password: admin.password, database: db });
  await c.connect();
  return c;
}

async function main() {
  const appUser = config.db.app.user;
  const appPassword = config.db.app.password();

  const root = await connect('postgres');
  const exists = await root.query('SELECT 1 FROM pg_database WHERE datname = $1', [database]);
  if (!exists.rowCount) {
    await root.query(`CREATE DATABASE ${ident(database)}`);
    console.log(`database ${database} dibuat`);
  }
  const role = await root.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [appUser]);
  const pw = "'" + appPassword.replace(/'/g, "''") + "'";
  await root.query(
    role.rowCount
      ? `ALTER ROLE ${ident(appUser)} LOGIN PASSWORD ${pw} NOSUPERUSER NOBYPASSRLS`
      : `CREATE ROLE ${ident(appUser)} LOGIN PASSWORD ${pw} NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`,
  );
  await root.end();

  const db = await connect(database);
  await db.query(`GRANT CONNECT ON DATABASE ${ident(database)} TO ${ident(appUser)}`);
  await db.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  const done = new Set((await db.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    if (done.has(file)) continue;
    // hr_app dirujuk di SQL; nama role bisa dikonfigurasi lewat DB_APP_USER
    const sql = fs.readFileSync(path.join(dir, file), 'utf8').replace(/\bhr_app\b/g, ident(appUser));
    await db.query('BEGIN');
    try {
      await db.query(sql);
      await db.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
      await db.query('COMMIT');
      console.log(`migrasi ${file} diterapkan`);
    } catch (e) {
      await db.query('ROLLBACK');
      throw new Error(`migrasi ${file} gagal: ${e.message}`);
    }
  }
  await db.end();
  console.log('migrasi selesai');
}

main().catch((e) => { console.error(e.message); process.exit(1); });
