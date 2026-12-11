import { Router } from 'express';
import { z } from 'zod';
import { requirePerm, run } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { wrap } from '../lib/errors.js';

export const settingsRouter = Router();

settingsRouter.get('/', requirePerm('settings.manage'), wrap(async (req, res) => {
  res.json(await run(req, async (c) => {
    const tenant = (await c.query('SELECT * FROM tenant')).rows[0];
    const subscription = (await c.query(
      `SELECT s.*, p.name AS plan_name, p.entitlements FROM tenant_subscription s JOIN plan p ON p.id = s.plan_id
       ORDER BY s.starts_at DESC LIMIT 1`)).rows[0];
    const users = (await c.query(
      `SELECT u.id, u.email, u.full_name, u.status, u.last_login_at, COALESCE(json_agg(r.name) FILTER (WHERE r.id IS NOT NULL), '[]') AS roles
       FROM user_account u LEFT JOIN user_role ur ON ur.user_id = u.id AND ur.tenant_id = u.tenant_id
       LEFT JOIN role r ON r.id = ur.role_id AND r.tenant_id = ur.tenant_id GROUP BY u.id ORDER BY u.full_name`)).rows;
    return { tenant, subscription, users };
  }));
}));

const patchSchema = z.object({
  display_name: z.string().trim().min(1).optional(),
  timezone: z.string().trim().optional().refine((tz) => {
    if (!tz) return true;
    try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; }
  }, 'Zona waktu harus berformat IANA, misalnya Asia/Jakarta'),
  locale: z.string().trim().min(2).optional(),
  retention_days: z.coerce.number().int().min(30).optional(),
});

settingsRouter.patch('/', requirePerm('settings.manage'), wrap(async (req, res) => {
  const b = patchSchema.parse(req.body);
  const keys = Object.keys(b);
  const out = await run(req, async (c) => {
    const before = (await c.query('SELECT display_name, timezone, locale, retention_days FROM tenant')).rows[0];
    if (!keys.length) return before;
    const sets = keys.map((k, i) => `${k} = $${i + 1}`).join(', ');
    const after = (await c.query(`UPDATE tenant SET ${sets} RETURNING display_name, timezone, locale, retention_days`, keys.map((k) => b[k]))).rows[0];
    await audit(c, req, { action: 'settings.update', entityType: 'tenant', entityId: req.user.tenant_id, summary: 'Pengaturan perusahaan diubah', before, after });
    return after;
  });
  res.json(out);
}));

settingsRouter.get('/audit', requirePerm('audit.read'), wrap(async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Number(req.query.limit) || 30);
  res.json(await run(req, async (c) => {
    const total = (await c.query('SELECT count(*)::int AS n FROM audit_event')).rows[0].n;
    const rows = (await c.query(
      `SELECT a.id, a.action, a.entity_type, a.summary, a.occurred_at, u.full_name AS actor
       FROM audit_event a LEFT JOIN user_account u ON u.id = a.actor_user_id AND u.tenant_id = a.tenant_id
       ORDER BY a.occurred_at DESC LIMIT $1 OFFSET $2`, [limit, (page - 1) * limit])).rows;
    return { total, page, limit, rows };
  }));
}));
