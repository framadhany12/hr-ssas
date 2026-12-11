import { Router } from 'express';
import { z } from 'zod';
import { can, requirePerm, run } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { badRequest, forbidden, HttpError, notFound, wrap } from '../lib/errors.js';

export const employeesRouter = Router();

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal YYYY-MM-DD');
const today = () => new Date().toISOString().slice(0, 10);
const dayBefore = (s) => new Date(new Date(`${s}T00:00:00Z`).getTime() - 86400000).toISOString().slice(0, 10);

const CURRENT = `SELECT DISTINCT ON (employee_id) * FROM employee_assignment
  WHERE is_primary AND valid_from <= current_date AND (valid_to IS NULL OR valid_to >= current_date)
  ORDER BY employee_id, valid_from DESC`;

// BR-EMP-007: perubahan efektif mundur butuh izin khusus
function assertEffectiveDate(req, date) {
  if (date < today() && !can(req, 'employee.backdate')) {
    throw forbidden('Perubahan dengan tanggal efektif mundur membutuhkan izin khusus');
  }
}

// BR-EMP-005: manager harus karyawan aktif
async function assertManager(c, managerId, employeeId) {
  if (!managerId) return;
  if (managerId === employeeId) throw badRequest('Karyawan tidak boleh menjadi manager untuk dirinya sendiri');
  const m = await c.query(`SELECT status FROM employee WHERE id = $1`, [managerId]);
  if (!m.rowCount) throw notFound('Manager tidak ditemukan');
  if (!['active', 'on_leave'].includes(m.rows[0].status)) throw badRequest('Manager harus karyawan yang masih aktif');
}

employeesRouter.get('/', requirePerm('employee.read'), wrap(async (req, res) => {
  const q = z.object({
    search: z.string().trim().optional(),
    status: z.string().optional(),
    unit_id: z.string().uuid().optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  }).parse(req.query);
  const out = await run(req, async (c) => {
    const params = [];
    const where = [];
    if (q.search) {
      params.push(`%${q.search}%`);
      where.push(`(e.legal_name ILIKE $${params.length} OR e.employee_no ILIKE $${params.length} OR e.email ILIKE $${params.length})`);
    }
    if (q.status) { params.push(q.status); where.push(`e.status = $${params.length}`); }
    if (q.unit_id) { params.push(q.unit_id); where.push(`a.org_unit_id = $${params.length}`); }
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const base = `FROM employee e LEFT JOIN (${CURRENT}) a ON a.employee_id = e.id
      LEFT JOIN org_unit ou ON ou.id = a.org_unit_id AND ou.tenant_id = a.tenant_id
      LEFT JOIN position p ON p.id = a.position_id AND p.tenant_id = a.tenant_id
      LEFT JOIN work_location wl ON wl.id = a.work_location_id AND wl.tenant_id = a.tenant_id
      LEFT JOIN employee m ON m.id = a.manager_employee_id AND m.tenant_id = a.tenant_id ${w}`;
    const total = (await c.query(`SELECT count(*)::int AS n ${base}`, params)).rows[0].n;
    params.push(q.limit, (q.page - 1) * q.limit);
    const rows = (await c.query(
      `SELECT e.id, e.employee_no, e.legal_name, e.preferred_name, e.email, e.phone, e.status, e.hired_at,
              ou.id AS unit_id, ou.name AS unit_name, p.title AS position_title, wl.name AS location_name,
              m.legal_name AS manager_name
       ${base} ORDER BY e.employee_no LIMIT $${params.length - 1} OFFSET $${params.length}`, params)).rows;
    return { total, page: q.page, limit: q.limit, rows };
  });
  res.json(out);
}));

employeesRouter.get('/:id', requirePerm('employee.read'), wrap(async (req, res) => {
  const out = await run(req, async (c) => {
    const e = (await c.query('SELECT * FROM employee WHERE id = $1', [req.params.id])).rows[0];
    if (!e) throw notFound('Karyawan tidak ditemukan');
    const assignments = (await c.query(
      `SELECT a.*, ou.name AS unit_name, p.title AS position_title, wl.name AS location_name, m.legal_name AS manager_name
       FROM employee_assignment a
       LEFT JOIN org_unit ou ON ou.id = a.org_unit_id AND ou.tenant_id = a.tenant_id
       LEFT JOIN position p ON p.id = a.position_id AND p.tenant_id = a.tenant_id
       LEFT JOIN work_location wl ON wl.id = a.work_location_id AND wl.tenant_id = a.tenant_id
       LEFT JOIN employee m ON m.id = a.manager_employee_id AND m.tenant_id = a.tenant_id
       WHERE a.employee_id = $1 ORDER BY a.valid_from DESC`, [e.id])).rows;
    const employments = (await c.query('SELECT * FROM employment WHERE employee_id = $1 ORDER BY start_date DESC', [e.id])).rows;
    let compensation = null;
    if (can(req, 'compensation.read')) {
      compensation = (await c.query('SELECT * FROM compensation WHERE employee_id = $1 ORDER BY valid_from DESC', [e.id])).rows;
      await audit(c, req, { action: 'compensation.view', entityType: 'employee', entityId: e.id, summary: `Melihat kompensasi ${e.legal_name}` });
    }
    const balances = (await c.query(
      `SELECT lt.id AS leave_type_id, lt.code, lt.name, COALESCE(SUM(t.amount), 0)::text AS balance
       FROM leave_type lt LEFT JOIN leave_balance_txn t ON t.leave_type_id = lt.id AND t.tenant_id = lt.tenant_id AND t.employee_id = $1
       WHERE lt.accrual_policy->>'tracked' = 'true' GROUP BY lt.id ORDER BY lt.name`, [e.id])).rows;
    return { ...e, assignments, employments, compensation, leaveBalances: balances };
  });
  res.json(out);
}));

const createSchema = z.object({
  employee_no: z.string().trim().min(1).optional(),
  legal_name: z.string().trim().min(2, 'Nama lengkap minimal 2 karakter'),
  preferred_name: z.string().trim().optional(),
  email: z.string().email().optional().or(z.literal('')),
  phone: z.string().trim().optional(),
  hired_at: isoDate,
  employment_type: z.enum(['permanent', 'contract', 'probation', 'intern', 'part_time']).default('permanent'),
  org_unit_id: z.string().uuid().optional(),
  position_id: z.string().uuid().optional(),
  work_location_id: z.string().uuid().optional(),
  manager_employee_id: z.string().uuid().optional(),
  base_salary: z.union([z.string(), z.number()]).optional(),
});

employeesRouter.post('/', requirePerm('employee.write'), wrap(async (req, res) => {
  const b = createSchema.parse(req.body);
  assertEffectiveDate(req, b.hired_at);
  if (b.base_salary != null && !can(req, 'compensation.write')) throw forbidden('Mengisi gaji membutuhkan izin kompensasi');
  const out = await run(req, async (c) => {
    // batas jumlah karyawan sesuai paket (BR-SUB-004)
    const max = Number(req.user.entitlements?.max_employees ?? Infinity);
    const cnt = (await c.query(`SELECT count(*)::int AS n FROM employee WHERE status <> 'terminated'`)).rows[0].n;
    if (cnt >= max) throw new HttpError(402, `Paket Anda dibatasi ${max} karyawan aktif`);

    let no = b.employee_no;
    if (!no) {
      const n = (await c.query(`SELECT COALESCE(max(substring(employee_no from '\\d+$')::int), 0) + 1 AS n FROM employee`)).rows[0].n;
      no = `EMP-${String(n).padStart(4, '0')}`;
    }
    const e = (await c.query(
      `INSERT INTO employee (tenant_id, employee_no, legal_name, preferred_name, email, phone, status, hired_at)
       VALUES (current_setting('app.tenant_id')::uuid, $1,$2,$3,$4,$5, $6, $7) RETURNING *`,
      [no, b.legal_name, b.preferred_name || null, b.email || null, b.phone || null,
        b.hired_at > today() ? 'pre_hire' : 'active', b.hired_at])).rows[0];
    await c.query(
      `INSERT INTO employment (tenant_id, employee_id, employment_type, start_date, status)
       VALUES (current_setting('app.tenant_id')::uuid, $1,$2,$3,'active')`, [e.id, b.employment_type, b.hired_at]);
    await assertManager(c, b.manager_employee_id, e.id);
    await c.query(
      `INSERT INTO employee_assignment (tenant_id, employee_id, org_unit_id, position_id, manager_employee_id, work_location_id, valid_from)
       VALUES (current_setting('app.tenant_id')::uuid, $1,$2,$3,$4,$5,$6)`,
      [e.id, b.org_unit_id || null, b.position_id || null, b.manager_employee_id || null, b.work_location_id || null, b.hired_at]);
    if (b.base_salary != null) {
      await c.query(
        `INSERT INTO compensation (tenant_id, employee_id, base_salary, currency_code, valid_from)
         VALUES (current_setting('app.tenant_id')::uuid, $1,$2,$3,$4)`, [e.id, String(b.base_salary), req.user.currency_code, b.hired_at]);
    }
    await audit(c, req, { action: 'employee.hire', entityType: 'employee', entityId: e.id, summary: `Karyawan ${e.legal_name} (${e.employee_no}) ditambahkan` });
    return e;
  });
  res.status(201).json(out);
}));

const patchSchema = z.object({
  legal_name: z.string().trim().min(2).optional(),
  preferred_name: z.string().trim().nullable().optional(),
  email: z.string().email().nullable().optional(),
  phone: z.string().trim().nullable().optional(),
  status: z.enum(['active', 'on_leave', 'suspended']).optional(),
});

employeesRouter.patch('/:id', requirePerm('employee.write'), wrap(async (req, res) => {
  const b = patchSchema.parse(req.body);
  const keys = Object.keys(b);
  if (!keys.length) throw badRequest('Tidak ada perubahan');
  const out = await run(req, async (c) => {
    const before = (await c.query('SELECT * FROM employee WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
    if (!before) throw notFound('Karyawan tidak ditemukan');
    if (before.status === 'terminated') throw new HttpError(409, 'Karyawan yang sudah berhenti tidak dapat diubah');
    const sets = keys.map((k, i) => `${k} = $${i + 2}`).join(', ');
    const after = (await c.query(`UPDATE employee SET ${sets} WHERE id = $1 RETURNING *`, [req.params.id, ...keys.map((k) => b[k])])).rows[0];
    await audit(c, req, { action: 'employee.update', entityType: 'employee', entityId: before.id,
      summary: `Data ${before.legal_name} diubah (${keys.join(', ')})`,
      before: Object.fromEntries(keys.map((k) => [k, before[k]])), after: Object.fromEntries(keys.map((k) => [k, after[k]])) });
    return after;
  });
  res.json(out);
}));

const assignSchema = z.object({
  org_unit_id: z.string().uuid().nullable().optional(),
  position_id: z.string().uuid().nullable().optional(),
  work_location_id: z.string().uuid().nullable().optional(),
  manager_employee_id: z.string().uuid().nullable().optional(),
  valid_from: isoDate,
  reason: z.string().trim().optional(),
});

// Transfer, promosi, ganti manager, ganti lokasi: tutup assignment aktif, buka yang baru (riwayat tidak ditimpa).
employeesRouter.post('/:id/assignments', requirePerm('employee.write'), wrap(async (req, res) => {
  const b = assignSchema.parse(req.body);
  assertEffectiveDate(req, b.valid_from);
  const out = await run(req, async (c) => {
    const e = (await c.query('SELECT * FROM employee WHERE id = $1', [req.params.id])).rows[0];
    if (!e) throw notFound('Karyawan tidak ditemukan');
    if (e.status === 'terminated') throw new HttpError(409, 'Karyawan sudah berhenti');
    await assertManager(c, b.manager_employee_id, e.id);
    const cur = (await c.query(
      `SELECT * FROM employee_assignment WHERE employee_id = $1 AND is_primary AND valid_to IS NULL FOR UPDATE`, [e.id])).rows[0];
    if (cur) {
      if (b.valid_from <= cur.valid_from) throw badRequest('Tanggal efektif harus setelah penempatan saat ini dimulai');
      await c.query('UPDATE employee_assignment SET valid_to = $2 WHERE id = $1', [cur.id, dayBefore(b.valid_from)]);
    }
    const pick = (k) => (b[k] !== undefined ? b[k] : cur?.[k] ?? null);
    const n = (await c.query(
      `INSERT INTO employee_assignment (tenant_id, employee_id, org_unit_id, position_id, manager_employee_id, work_location_id, valid_from)
       VALUES (current_setting('app.tenant_id')::uuid, $1,$2,$3,$4,$5,$6) RETURNING *`,
      [e.id, pick('org_unit_id'), pick('position_id'), pick('manager_employee_id'), pick('work_location_id'), b.valid_from])).rows[0];
    await audit(c, req, { action: 'employee.assignment_change', entityType: 'employee', entityId: e.id,
      summary: `Penempatan ${e.legal_name} diubah efektif ${b.valid_from}${b.reason ? `: ${b.reason}` : ''}`, before: cur ?? null, after: n });
    return n;
  });
  res.status(201).json(out);
}));

const compSchema = z.object({ base_salary: z.union([z.string(), z.number()]), valid_from: isoDate, reason: z.string().trim().optional() });

employeesRouter.post('/:id/compensation', requirePerm('compensation.write'), wrap(async (req, res) => {
  const b = compSchema.parse(req.body);
  assertEffectiveDate(req, b.valid_from);
  if (!/^\d+(\.\d{1,4})?$/.test(String(b.base_salary))) throw badRequest('Gaji pokok harus angka tanpa pemisah ribuan');
  const out = await run(req, async (c) => {
    const e = (await c.query('SELECT * FROM employee WHERE id = $1', [req.params.id])).rows[0];
    if (!e) throw notFound('Karyawan tidak ditemukan');
    const cur = (await c.query('SELECT * FROM compensation WHERE employee_id = $1 AND valid_to IS NULL FOR UPDATE', [e.id])).rows[0];
    if (cur) {
      if (b.valid_from <= cur.valid_from) throw badRequest('Tanggal efektif harus setelah kompensasi saat ini dimulai');
      await c.query('UPDATE compensation SET valid_to = $2 WHERE id = $1', [cur.id, dayBefore(b.valid_from)]);
    }
    const n = (await c.query(
      `INSERT INTO compensation (tenant_id, employee_id, base_salary, currency_code, valid_from)
       VALUES (current_setting('app.tenant_id')::uuid, $1,$2,$3,$4) RETURNING *`,
      [e.id, String(b.base_salary), req.user.currency_code, b.valid_from])).rows[0];
    await audit(c, req, { action: 'compensation.change', entityType: 'employee', entityId: e.id,
      summary: `Gaji ${e.legal_name} diubah efektif ${b.valid_from}${b.reason ? `: ${b.reason}` : ''}`,
      before: cur ? { base_salary: cur.base_salary } : null, after: { base_salary: n.base_salary } });
    return n;
  });
  res.status(201).json(out);
}));

const termSchema = z.object({ end_date: isoDate, reason: z.string().trim().min(2, 'Alasan wajib diisi') });

// BR-EMP-006: terminasi tidak menghapus apa pun
employeesRouter.post('/:id/terminate', requirePerm('employee.write'), wrap(async (req, res) => {
  const b = termSchema.parse(req.body);
  assertEffectiveDate(req, b.end_date);
  const out = await run(req, async (c) => {
    const e = (await c.query('SELECT * FROM employee WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
    if (!e) throw notFound('Karyawan tidak ditemukan');
    if (e.status === 'terminated') throw new HttpError(409, 'Karyawan sudah berhenti');
    const em = (await c.query(`SELECT * FROM employment WHERE employee_id = $1 AND status = 'active' ORDER BY start_date DESC LIMIT 1`, [e.id])).rows[0];
    if (em && b.end_date < em.start_date) throw badRequest('Tanggal berhenti tidak boleh sebelum tanggal mulai kerja');
    if (em) await c.query(`UPDATE employment SET end_date = $2, status = 'ended', end_reason = $3 WHERE id = $1`, [em.id, b.end_date, b.reason]);
    await c.query(`UPDATE employee_assignment SET valid_to = $2 WHERE employee_id = $1 AND valid_to IS NULL`, [e.id, b.end_date]);
    await c.query(`UPDATE compensation SET valid_to = $2 WHERE employee_id = $1 AND valid_to IS NULL`, [e.id, b.end_date]);
    const status = b.end_date <= today() ? 'terminated' : e.status;
    await c.query('UPDATE employee SET status = $2 WHERE id = $1', [e.id, status]);
    await audit(c, req, { action: 'employee.terminate', entityType: 'employee', entityId: e.id,
      summary: `${e.legal_name} berhenti efektif ${b.end_date}: ${b.reason}` });
    return { id: e.id, status, end_date: b.end_date };
  });
  res.json(out);
}));
