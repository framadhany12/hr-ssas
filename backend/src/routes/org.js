import { Router } from 'express';
import { z } from 'zod';
import { requirePerm, run } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { badRequest, notFound, wrap } from '../lib/errors.js';

export const orgRouter = Router();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const uuid = z.string().uuid();

orgRouter.get('/units', requirePerm('employee.read'), wrap(async (req, res) => {
  const rows = await run(req, async (c) => (await c.query(
    `SELECT u.*, parent.name AS parent_name,
       (SELECT count(*)::int FROM employee_assignment a JOIN employee e ON e.id = a.employee_id AND e.tenant_id = a.tenant_id
         WHERE a.org_unit_id = u.id AND a.is_primary AND a.valid_to IS NULL AND e.status <> 'terminated') AS employee_count
     FROM org_unit u LEFT JOIN org_unit parent ON parent.id = u.parent_id AND parent.tenant_id = u.tenant_id
     ORDER BY u.is_active DESC, u.code`)).rows);
  res.json(rows);
}));

const unitSchema = z.object({
  code: z.string().trim().min(1),
  name: z.string().trim().min(1),
  unit_type: z.string().trim().min(1).default('department'), // BR-ORG-001: tipe dapat dikonfigurasi
  parent_id: uuid.nullable().optional(),
  valid_from: isoDate.default(() => new Date().toISOString().slice(0, 10)),
});

orgRouter.post('/units', requirePerm('org.manage'), wrap(async (req, res) => {
  const b = unitSchema.parse(req.body);
  const row = await run(req, async (c) => {
    const r = (await c.query(
      `INSERT INTO org_unit (tenant_id, parent_id, code, name, unit_type, valid_from)
       VALUES (current_setting('app.tenant_id')::uuid, $1,$2,$3,$4,$5) RETURNING *`,
      [b.parent_id ?? null, b.code, b.name, b.unit_type, b.valid_from])).rows[0];
    await audit(c, req, { action: 'org_unit.create', entityType: 'org_unit', entityId: r.id, summary: `Unit ${r.name} (${r.code}) dibuat` });
    return r;
  });
  res.status(201).json(row);
}));

const unitPatch = z.object({
  name: z.string().trim().min(1).optional(),
  unit_type: z.string().trim().min(1).optional(),
  parent_id: uuid.nullable().optional(),
  is_active: z.boolean().optional(),
});

orgRouter.patch('/units/:id', requirePerm('org.manage'), wrap(async (req, res) => {
  const b = unitPatch.parse(req.body);
  const row = await run(req, async (c) => {
    const before = (await c.query('SELECT * FROM org_unit WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
    if (!before) throw notFound('Unit tidak ditemukan');
    if (b.parent_id !== undefined && b.parent_id !== null) {
      // BR-ORG-003: cegah siklus. Parent baru tidak boleh berada di bawah unit ini.
      const cyc = await c.query(
        `WITH RECURSIVE down AS (
           SELECT id FROM org_unit WHERE id = $1
           UNION SELECT o.id FROM org_unit o JOIN down d ON o.parent_id = d.id)
         SELECT 1 FROM down WHERE id = $2`, [before.id, b.parent_id]);
      if (cyc.rowCount) throw badRequest('Perubahan parent akan membuat siklus pada struktur organisasi');
    }
    const next = { ...before, ...b };
    // BR-ORG-004: unit yang dipakai diarsipkan, bukan dihapus; arsip menutup rentang efektif
    const validTo = b.is_active === false && before.is_active ? new Date().toISOString().slice(0, 10) : before.valid_to;
    const r = (await c.query(
      `UPDATE org_unit SET name=$2, unit_type=$3, parent_id=$4, is_active=$5, valid_to=$6 WHERE id=$1 RETURNING *`,
      [before.id, next.name, next.unit_type, next.parent_id, next.is_active, validTo])).rows[0];
    await audit(c, req, { action: 'org_unit.update', entityType: 'org_unit', entityId: r.id, summary: `Unit ${r.name} diubah`,
      before: { name: before.name, parent_id: before.parent_id, is_active: before.is_active }, after: { name: r.name, parent_id: r.parent_id, is_active: r.is_active } });
    return r;
  });
  res.json(row);
}));

orgRouter.get('/locations', requirePerm('employee.read'), wrap(async (req, res) => {
  res.json(await run(req, async (c) => (await c.query('SELECT * FROM work_location ORDER BY code')).rows));
}));

const locSchema = z.object({
  code: z.string().trim().min(1),
  name: z.string().trim().min(1),
  address: z.string().trim().optional(),
  latitude: z.coerce.number().min(-90).max(90).nullable().optional(),
  longitude: z.coerce.number().min(-180).max(180).nullable().optional(),
  radius_m: z.coerce.number().int().positive().nullable().optional(),
  is_active: z.boolean().optional(),
});

orgRouter.post('/locations', requirePerm('org.manage'), wrap(async (req, res) => {
  const b = locSchema.parse(req.body);
  const row = await run(req, async (c) => {
    const r = (await c.query(
      `INSERT INTO work_location (tenant_id, code, name, address, latitude, longitude, radius_m)
       VALUES (current_setting('app.tenant_id')::uuid, $1,$2,$3,$4,$5,$6) RETURNING *`,
      [b.code, b.name, b.address ? { text: b.address } : null, b.latitude ?? null, b.longitude ?? null, b.radius_m ?? null])).rows[0];
    await audit(c, req, { action: 'work_location.create', entityType: 'work_location', entityId: r.id, summary: `Lokasi ${r.name} dibuat` });
    return r;
  });
  res.status(201).json(row);
}));

orgRouter.patch('/locations/:id', requirePerm('org.manage'), wrap(async (req, res) => {
  const b = locSchema.partial().parse(req.body);
  const row = await run(req, async (c) => {
    const before = (await c.query('SELECT * FROM work_location WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
    if (!before) throw notFound('Lokasi tidak ditemukan');
    const n = { ...before, ...b, address: b.address !== undefined ? (b.address ? { text: b.address } : null) : before.address };
    const r = (await c.query(
      `UPDATE work_location SET name=$2, address=$3, latitude=$4, longitude=$5, radius_m=$6, is_active=$7 WHERE id=$1 RETURNING *`,
      [before.id, n.name, n.address, n.latitude, n.longitude, n.radius_m, n.is_active])).rows[0];
    await audit(c, req, { action: 'work_location.update', entityType: 'work_location', entityId: r.id, summary: `Lokasi ${r.name} diubah` });
    return r;
  });
  res.json(row);
}));

orgRouter.get('/positions', requirePerm('employee.read'), wrap(async (req, res) => {
  res.json(await run(req, async (c) => (await c.query(
    `SELECT p.*, (SELECT count(*)::int FROM employee_assignment a WHERE a.position_id = p.id AND a.tenant_id = p.tenant_id
       AND a.is_primary AND a.valid_to IS NULL) AS holders
     FROM position p ORDER BY p.code`)).rows));
}));

const posSchema = z.object({ code: z.string().trim().min(1), title: z.string().trim().min(1), grade: z.string().trim().nullable().optional(), is_active: z.boolean().optional() });

orgRouter.post('/positions', requirePerm('org.manage'), wrap(async (req, res) => {
  const b = posSchema.parse(req.body);
  const row = await run(req, async (c) => {
    const r = (await c.query(
      `INSERT INTO position (tenant_id, code, title, grade) VALUES (current_setting('app.tenant_id')::uuid, $1,$2,$3) RETURNING *`,
      [b.code, b.title, b.grade ?? null])).rows[0];
    await audit(c, req, { action: 'position.create', entityType: 'position', entityId: r.id, summary: `Posisi ${r.title} dibuat` });
    return r;
  });
  res.status(201).json(row);
}));

orgRouter.patch('/positions/:id', requirePerm('org.manage'), wrap(async (req, res) => {
  const b = posSchema.partial().parse(req.body);
  const row = await run(req, async (c) => {
    const before = (await c.query('SELECT * FROM position WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
    if (!before) throw notFound('Posisi tidak ditemukan');
    const n = { ...before, ...b };
    const r = (await c.query('UPDATE position SET title=$2, grade=$3, is_active=$4 WHERE id=$1 RETURNING *',
      [before.id, n.title, n.grade, n.is_active])).rows[0];
    await audit(c, req, { action: 'position.update', entityType: 'position', entityId: r.id, summary: `Posisi ${r.title} diubah` });
    return r;
  });
  res.json(row);
}));
