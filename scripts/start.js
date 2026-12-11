// Satu perintah untuk menyiapkan dan menjalankan seluruh aplikasi: npm start
// Langkah: pasang dependensi, buat rahasia .env, minta password PostgreSQL bila perlu, migrasi, seed, build, jalankan.
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import readline from 'node:readline';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const backend = path.join(root, 'backend');
const frontend = path.join(root, 'frontend');
const envFile = path.join(backend, '.env');
const isWin = process.platform === 'win32';
const log = (m) => console.log(`\n\x1b[34m==>\x1b[0m ${m}`);
const die = (m) => { console.error(`\n\x1b[31mGagal:\x1b[0m ${m}`); process.exit(1); };

function run(cmd, args, cwd, extraEnv = {}) {
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: isWin, env: { ...process.env, ...extraEnv } });
  if (r.status !== 0) die(`perintah "${cmd} ${args.join(' ')}" berhenti dengan kode ${r.status}`);
}

// ---- .env
function readEnv() {
  if (!fs.existsSync(envFile)) fs.copyFileSync(path.join(backend, '.env.example'), envFile);
  const map = new Map();
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) map.set(m[1], m[2]);
  }
  return map;
}
function setEnv(key, value) {
  const text = fs.readFileSync(envFile, 'utf8');
  const re = new RegExp(`^${key}=.*$`, 'm');
  fs.writeFileSync(envFile, re.test(text) ? text.replace(re, () => `${key}=${value}`) : `${text.trimEnd()}\n${key}=${value}\n`);
}
const isPlaceholder = (v) => !v || v.startsWith('ganti-dengan');

function askHidden(question) {
  return new Promise((resolve) => {
    let muted = false;
    const rl = readline.createInterface({
      input: process.stdin,
      output: new Writable({ write(chunk, enc, cb) { if (!muted) process.stdout.write(chunk, enc); cb(); } }),
      terminal: true,
    });
    process.stdout.write(question);
    muted = true;
    rl.question('', (answer) => { muted = false; process.stdout.write('\n'); rl.close(); resolve(answer); });
  });
}

async function tryConnect(pg, env, password) {
  const c = new pg.Client({
    host: env.get('DB_HOST') || 'localhost', port: Number(env.get('DB_PORT') || 5432),
    user: env.get('DB_ADMIN_USER') || 'postgres', password, database: 'postgres', connectionTimeoutMillis: 5000,
  });
  try { await c.connect(); await c.end(); return null; } catch (e) { return e; }
}

async function ensureAdminPassword() {
  const pg = createRequire(path.join(backend, 'package.json'))('pg');
  let env = readEnv();
  let err = await tryConnect(pg, env, env.get('DB_ADMIN_PASSWORD') || '');
  for (let attempt = 0; err && attempt < 3; attempt++) {
    const authProblem = err.code === '28P01' || err.code === '28000' || /password/i.test(err.message);
    if (!authProblem) {
      die(`tidak bisa terhubung ke PostgreSQL di ${env.get('DB_HOST')}:${env.get('DB_PORT')} (${err.code || err.message}). Pastikan layanan PostgreSQL berjalan.`);
    }
    if (!process.stdin.isTTY) {
      die('password PostgreSQL belum benar atau belum diisi. Isi DB_ADMIN_PASSWORD di backend/.env, atau jalankan "npm start" dari terminal interaktif.');
    }
    if (attempt === 0) console.log(`PostgreSQL meminta password untuk user "${env.get('DB_ADMIN_USER') || 'postgres'}". Password hanya disimpan di backend/.env (tidak ikut git).`);
    else console.log('Password ditolak, coba lagi.');
    const pw = await askHidden('Password PostgreSQL: ');
    err = await tryConnect(pg, env, pw);
    if (!err) setEnv('DB_ADMIN_PASSWORD', pw);
  }
  if (err) die('password PostgreSQL tetap ditolak setelah 3 percobaan.');
}

async function main() {
  const major = Number(process.versions.node.split('.')[0]);
  if (major < 20) die(`dibutuhkan Node.js 20 atau lebih baru (terpasang ${process.versions.node})`);

  log('Memeriksa dependensi');
  for (const dir of [backend, frontend]) {
    if (!fs.existsSync(path.join(dir, 'node_modules'))) run('npm', ['install', '--no-audit', '--no-fund'], dir);
  }

  log('Menyiapkan konfigurasi');
  const env = readEnv();
  if (isPlaceholder(env.get('DB_APP_PASSWORD'))) { setEnv('DB_APP_PASSWORD', crypto.randomBytes(18).toString('hex')); console.log('DB_APP_PASSWORD dibuat otomatis'); }
  if (isPlaceholder(env.get('JWT_SECRET'))) { setEnv('JWT_SECRET', crypto.randomBytes(48).toString('hex')); console.log('JWT_SECRET dibuat otomatis'); }

  log('Menghubungkan ke PostgreSQL');
  await ensureAdminPassword();

  log('Membuat database, role aplikasi, dan skema');
  run('node', ['scripts/migrate.js'], backend);
  log('Mengisi data contoh (dilewati bila sudah ada)');
  run('node', ['scripts/seed.js'], backend);

  log('Membangun tampilan');
  run('npm', ['run', 'build'], frontend);

  const port = readEnv().get('PORT') || '4000';
  log(`Aplikasi siap di http://localhost:${port}`);
  console.log('Akun demo (password Demo12345!): admin@contoh.co.id | manager@contoh.co.id | karyawan@contoh.co.id\nTekan Ctrl+C untuk berhenti.\n');
  const server = spawn('node', ['src/server.js'], { cwd: backend, stdio: 'inherit', env: { ...process.env, SERVE_FRONTEND: '1' } });
  server.on('exit', (code) => process.exit(code ?? 0));
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.kill(sig));
}

main().catch((e) => die(e.stack || e.message));
