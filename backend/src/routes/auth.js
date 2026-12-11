import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { withoutTenant, withTenant } from '../lib/db.js';
import { authenticate, signToken } from '../lib/auth.js';
import { HttpError, wrap } from '../lib/errors.js';
import { audit } from '../lib/audit.js';

export const authRouter = Router();

// Hash dummy agar waktu respons tidak membedakan email yang ada dan yang tidak ada.
const DUMMY_HASH = bcrypt.hashSync('tidak-dipakai', 10);

// Pembatas percobaan login sederhana per email+IP (proses tunggal).
const attempts = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 8;
function throttled(key) {
  const now = Date.now();
  const list = (attempts.get(key) || []).filter((t) => now - t < WINDOW_MS);
  attempts.set(key, list);
  return list.length >= MAX_ATTEMPTS;
}

const loginSchema = z.object({ email: z.string().email('Email tidak valid'), password: z.string().min(1, 'Password wajib diisi') });

authRouter.post('/login', wrap(async (req, res) => {
  const { email, password } = loginSchema.parse(req.body);
  const key = `${email.toLowerCase()}|${req.ip}`;
  if (throttled(key)) throw new HttpError(429, 'Terlalu banyak percobaan masuk. Coba lagi dalam 15 menit.');

  const row = await withoutTenant(async (c) => (await c.query('SELECT * FROM auth_lookup($1)', [email])).rows[0]);
  const ok = await bcrypt.compare(password, row?.password_hash || DUMMY_HASH);
  if (!row || !ok || row.status !== 'active' || row.tenant_status === 'closed') {
    attempts.get(key).push(Date.now());
    throw new HttpError(401, 'Email atau password salah');
  }
  attempts.delete(key);
  await withTenant(row.tenant_id, async (c) => {
    await c.query('UPDATE user_account SET last_login_at = now() WHERE id = $1', [row.id]);
    await audit(c, { user: { id: row.id }, requestId: req.requestId }, { action: 'auth.login', entityType: 'user_account', entityId: row.id });
  });
  res.json({ token: signToken(row) });
}));

authRouter.get('/me', authenticate, (req, res) => {
  const { id, email, full_name, tenant_name, tenant_status, timezone, currency_code, permissions, roles, employeeId, entitlements } = req.user;
  res.json({ id, email, fullName: full_name, tenant: { name: tenant_name, status: tenant_status, timezone, currency: currency_code }, permissions, roles, employeeId, entitlements });
});
