import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { withTenant } from './db.js';
import { forbidden, unauthorized, HttpError } from './errors.js';

export const signToken = (user) =>
  jwt.sign({ uid: user.id, tid: user.tenant_id }, config.jwtSecret(), { expiresIn: '8h' });

/** Verifikasi token, muat izin dan employee dari DB (bukan dari payload klien), pasang req.user. */
export async function authenticate(req, _res, next) {
  try {
    const h = req.headers.authorization || '';
    if (!h.startsWith('Bearer ')) throw unauthorized();
    let claims;
    try {
      claims = jwt.verify(h.slice(7), config.jwtSecret());
    } catch {
      throw unauthorized();
    }

    const user = await withTenant(claims.tid, async (c) => {
      const u = await c.query(
        `SELECT u.id, u.tenant_id, u.email, u.full_name, u.status, t.status AS tenant_status,
                t.timezone, t.currency_code, t.display_name AS tenant_name
         FROM user_account u JOIN tenant t ON t.id = u.tenant_id WHERE u.id = $1`,
        [claims.uid],
      );
      if (!u.rowCount || u.rows[0].status !== 'active') return null;
      const perms = await c.query(
        `SELECT DISTINCT p.code FROM user_role ur
         JOIN role_permission rp ON rp.tenant_id = ur.tenant_id AND rp.role_id = ur.role_id
         JOIN permission p ON p.id = rp.permission_id WHERE ur.user_id = $1`,
        [claims.uid],
      );
      const roles = await c.query(
        `SELECT r.code FROM user_role ur JOIN role r ON r.tenant_id = ur.tenant_id AND r.id = ur.role_id
         WHERE ur.user_id = $1`,
        [claims.uid],
      );
      const e = await c.query('SELECT id FROM employee WHERE user_id = $1', [claims.uid]);
      const ent = await c.query(
        `SELECT p.entitlements FROM tenant_subscription s JOIN plan p ON p.id = s.plan_id
         WHERE s.status IN ('trial','active','grace') ORDER BY s.starts_at DESC LIMIT 1`,
      );
      return {
        ...u.rows[0],
        permissions: perms.rows.map((r) => r.code),
        roles: roles.rows.map((r) => r.code),
        employeeId: e.rows[0]?.id ?? null,
        entitlements: ent.rows[0]?.entitlements ?? {},
      };
    });
    if (!user) throw unauthorized();

    // BR-SUB-004: entitlement diperiksa di backend. Suspended/closed hanya boleh baca (termasuk ekspor).
    if (['suspended', 'closed'].includes(user.tenant_status) && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      throw new HttpError(402, `Langganan ${user.tenant_status}. Data tetap bisa dibaca dan diekspor, perubahan dinonaktifkan.`);
    }
    req.user = user;
    next();
  } catch (e) {
    next(e);
  }
}

export const can = (req, code) => req.user.permissions.includes(code);
export const requirePerm = (...codes) => (req, _res, next) =>
  codes.some((c) => can(req, c)) ? next() : next(forbidden());
export const requireFeature = (feature) => (req, _res, next) =>
  req.user.entitlements?.[feature]
    ? next()
    : next(new HttpError(402, `Fitur ${feature} tidak termasuk paket langganan Anda`));

export const run = (req, fn) => withTenant(req.user.tenant_id, fn);
