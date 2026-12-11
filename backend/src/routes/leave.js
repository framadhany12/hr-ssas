import { Router } from 'express';
import { z } from 'zod';
import { can, requirePerm, run } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { canDecideSql } from '../lib/leaveAccess.js';
import { badRequest, conflict, forbidden, HttpError, notFound, wrap } from '../lib/errors.js';

export const leaveRouter = Router();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const DAY = 86400000;

function workdays(from, to) {
  let n = 0;
  for (let t = new Date(`${from}T00:00:00Z`); t <= new Date(`${to}T00:00:00Z`); t = new Date(t.getTime() + DAY)) {
    const wd = t.getUTCDay();
    if (wd !== 0 && wd !== 6) n++;
  }
  return n;
}

const balanceOf = async (c, employeeId, leaveTypeId) =>
  Number((await c.query(
    'SELECT COALESCE(SUM(amount),0)::text AS b FROM leave_balance_txn WHERE employee_id = $1 AND leave_type_id = $2',
    [employeeId, leaveTypeId])).rows[0].b);

leaveRouter.get('/types', wrap(async (req, res) => {
  res.json(await run(req, async (c) => (await c.query('SELECT * FROM leave_type WHERE is_active ORDER BY name')).rows));
}));

// BR-LEV-001: saldo = SUM(ledger)
leaveRouter.get('/balances', wrap(async (req, res) => {
  const empId = req.query.employee_id || req.user.employeeId;
  if (!empId) throw badRequest('Akun Anda belum ditautkan ke data karyawan');
  if (empId !== req.user.employeeId && !can(req, 'leave.read.all')) throw forbidden();
  res.json(await run(req, async (c) => (await c.query(
    `SELECT lt.id AS leave_type_id, lt.code, lt.name, lt.unit, COALESCE(SUM(t.amount), 0)::text AS balance
     FROM leave_type lt LEFT JOIN leave_balance_txn t ON t.leave_type_id = lt.id AND t.tenant_id = lt.tenant_id AND t.employee_id = $1
     WHERE lt.is_active AND lt.accrual_policy->>'tracked' = 'true' GROUP BY lt.id ORDER BY lt.name`, [empId])).rows));
}));

leaveRouter.get('/requests', wrap(async (req, res) => {
  const q = z.object({ status: z.string().optional(), scope: z.enum(['mine', 'all', 'to_decide']).default('mine'),
    page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(20) }).parse(req.query);
  if (q.scope !== 'mine' && !can(req, 'leave.read.all') && !can(req, 'leave.approve')) throw forbidden();
  const out = await run(req, async (c) => {
    const me = [req.user.id, req.user.employeeId, req.user.roles.includes('hr_admin')];
    const p = [];
    const w = [];
    const ph = (v) => { p.push(v); return '$' + p.length; };
    if (q.scope === 'mine') w.push('lr.employee_id = ' + ph(req.user.employeeId));
    if (q.status) w.push('lr.status = ' + ph(q.status));
    // parameter identitas hanya dipasang sekali dan dipakai di filter maupun kolom can_decide
    const cd = canDecideSql(ph(me[0]), ph(me[1]), ph(me[2]));
    if (q.scope === 'to_decide') w.push(`lr.status = 'pending' AND ${cd}`);
    const where = w.length ? `WHERE ${w.join(' AND ')}` : '';
    const total = (await c.query(`SELECT count(*)::int AS n FROM leave_request lr ${where}`, p.slice(0, q.scope === 'to_decide' ? p.length : p.length - 3))).rows[0].n;
    const limitP = ph(q.limit);
    const offsetP = ph((q.page - 1) * q.limit);
    const rows = (await c.query(
      `SELECT lr.*, e.legal_name, e.employee_no, lt.name AS leave_type_name, lt.code AS leave_type_code, pos.title AS position_title,
              (lr.status = 'pending' AND ${cd}) AS can_decide
       FROM leave_request lr
       JOIN employee e ON e.id = lr.employee_id AND e.tenant_id = lr.tenant_id
       JOIN leave_type lt ON lt.id = lr.leave_type_id AND lt.tenant_id = lr.tenant_id
       LEFT JOIN employee_assignment a ON a.employee_id = e.id AND a.tenant_id = e.tenant_id AND a.is_primary AND a.valid_to IS NULL
       LEFT JOIN position pos ON pos.id = a.position_id AND pos.tenant_id = a.tenant_id
       ${where} ORDER BY lr.created_at DESC LIMIT ${limitP} OFFSET ${offsetP}`, p)).rows;
    return { total, page: q.page, limit: q.limit, rows };
  });
  res.json(out);
}));

const createSchema = z.object({
  leave_type_id: z.string().uuid(),
  start_date: isoDate,
  end_date: isoDate,
  reason: z.string().trim().max(500).optional(),
});

leaveRouter.post('/requests', wrap(async (req, res) => {
  const b = createSchema.parse(req.body);
  if (!req.user.employeeId) throw badRequest('Akun Anda belum ditautkan ke data karyawan');
  if (b.end_date < b.start_date) throw badRequest('Tanggal selesai tidak boleh sebelum tanggal mulai');
  const out = await run(req, async (c) => {
    const empId = req.user.employeeId;
    const lt = (await c.query('SELECT * FROM leave_type WHERE id = $1 AND is_active', [b.leave_type_id])).rows[0];
    if (!lt) throw notFound('Jenis cuti tidak ditemukan');
    const qty = lt.unit === 'day' ? workdays(b.start_date, b.end_date) : null;
    if (!qty) throw badRequest('Rentang tanggal tidak memuat hari kerja');

    if (lt.accrual_policy?.tracked) {
      const bal = await balanceOf(c, empId, lt.id);
      const pending = Number((await c.query(
        `SELECT COALESCE(SUM(quantity),0)::text AS s FROM leave_request WHERE employee_id = $1 AND leave_type_id = $2 AND status = 'pending'`,
        [empId, lt.id])).rows[0].s);
      if (bal - pending < qty) throw conflict(`Saldo ${lt.name} tidak cukup: tersedia ${bal - pending} hari, diminta ${qty} hari`);
    }
    if (!lt.allow_overlap) {
      const ov = await c.query(
        `SELECT 1 FROM leave_request WHERE employee_id = $1 AND status IN ('pending','approved')
         AND daterange(start_date, end_date, '[]') && daterange($2::date, $3::date, '[]')`, [empId, b.start_date, b.end_date]);
      if (ov.rowCount) throw conflict('Tanggal ini bertabrakan dengan pengajuan cuti lain');
    }

    // workflow: kunci versi aktif, snapshot assignee (BR-WF-002/003)
    const ver = (await c.query(
      `SELECT d.active_version_id AS id FROM workflow_definition d WHERE d.code = 'leave_approval'`)).rows[0];
    if (!ver?.id) throw new HttpError(500, 'Workflow persetujuan cuti belum dikonfigurasi');
    const lr = (await c.query(
      `INSERT INTO leave_request (tenant_id, employee_id, leave_type_id, start_date, end_date, quantity, reason, status)
       VALUES (current_setting('app.tenant_id')::uuid, $1,$2,$3,$4,$5,$6,'pending') RETURNING *`,
      [empId, lt.id, b.start_date, b.end_date, qty, b.reason ?? null])).rows[0];
    const inst = (await c.query(
      `INSERT INTO workflow_instance (tenant_id, version_id, subject_type, subject_id, status)
       VALUES (current_setting('app.tenant_id')::uuid, $1,'leave_request',$2,'running') RETURNING id`, [ver.id, lr.id])).rows[0];
    const mgr = (await c.query(
      `SELECT m.user_id FROM employee_assignment a JOIN employee m ON m.id = a.manager_employee_id AND m.tenant_id = a.tenant_id
       WHERE a.employee_id = $1 AND a.is_primary AND a.valid_to IS NULL`, [empId])).rows[0];
    let assignee;
    if (mgr?.user_id) assignee = ['user', mgr.user_id];
    else assignee = ['role', (await c.query(`SELECT id FROM role WHERE code = 'hr_admin'`)).rows[0].id];
    await c.query(
      `INSERT INTO workflow_task (tenant_id, instance_id, step_key, assignee_type, assignee_id, status)
       VALUES (current_setting('app.tenant_id')::uuid, $1,'manager',$2,$3,'open')`, [inst.id, assignee[0], assignee[1]]);
    await c.query('UPDATE leave_request SET workflow_instance_id = $2 WHERE id = $1', [lr.id, inst.id]);
    await audit(c, req, { action: 'leave.request', entityType: 'leave_request', entityId: lr.id,
      summary: `Pengajuan ${lt.name} ${b.start_date} s/d ${b.end_date} (${qty} hari)` });
    return { ...lr, workflow_instance_id: inst.id };
  });
  res.status(201).json(out);
}));

const decisionSchema = z.object({ decision: z.enum(['approve', 'reject']), comment: z.string().trim().max(500).optional() });

leaveRouter.post('/requests/:id/decision', requirePerm('leave.approve'), wrap(async (req, res) => {
  const b = decisionSchema.parse(req.body);
  const idem = req.get('Idempotency-Key') || null;
  if (b.decision === 'reject' && !b.comment) throw badRequest('Alasan penolakan wajib diisi');
  const out = await run(req, async (c) => {
    // BR-WF-006: retry dengan kunci yang sama mengembalikan hasil sebelumnya
    if (idem) {
      const prev = (await c.query(
        `SELECT d.decision, t.status FROM workflow_decision d JOIN workflow_task t ON t.id = d.task_id AND t.tenant_id = d.tenant_id
         WHERE d.idempotency_key = $1`, [idem])).rows[0];
      if (prev) return { id: req.params.id, status: prev.decision === 'approve' ? 'approved' : 'rejected', replayed: true };
    }
    const lr = (await c.query('SELECT * FROM leave_request WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
    if (!lr) throw notFound('Pengajuan cuti tidak ditemukan');
    if (lr.status !== 'pending') throw conflict('Pengajuan ini sudah diputuskan');
    const task = (await c.query(`SELECT * FROM workflow_task WHERE instance_id = $1 AND status = 'open' FOR UPDATE`, [lr.workflow_instance_id])).rows[0];
    if (!task) throw conflict('Tidak ada tugas persetujuan aktif');

    // BR-WF-005: tidak boleh menyetujui pengajuan sendiri
    if (lr.employee_id === req.user.employeeId) throw forbidden('Anda tidak dapat memutuskan pengajuan cuti Anda sendiri');
    // BR-WF-007: hanya assignee task (user) atau pemegang role assignee
    const allowed = task.assignee_type === 'user'
      ? task.assignee_id === req.user.id || req.user.roles.includes('hr_admin')
      : (await c.query('SELECT 1 FROM user_role WHERE user_id = $1 AND role_id = $2', [req.user.id, task.assignee_id])).rowCount > 0;
    if (!allowed) throw forbidden('Tugas persetujuan ini ditugaskan ke orang lain');

    await c.query(
      `INSERT INTO workflow_decision (tenant_id, task_id, actor_user_id, decision, comment, idempotency_key)
       VALUES (current_setting('app.tenant_id')::uuid, $1,$2,$3,$4,$5)`, [task.id, req.user.id, b.decision, b.comment ?? null, idem]);
    const status = b.decision === 'approve' ? 'approved' : 'rejected';
    await c.query('UPDATE workflow_task SET status = $2 WHERE id = $1', [task.id, status]);
    await c.query('UPDATE workflow_instance SET status = $2, completed_at = now() WHERE id = $1', [lr.workflow_instance_id, status]);
    await c.query('UPDATE leave_request SET status = $2 WHERE id = $1', [lr.id, status]);
    if (status === 'approved') {
      const lt = (await c.query('SELECT * FROM leave_type WHERE id = $1', [lr.leave_type_id])).rows[0];
      if (lt.accrual_policy?.tracked) {
        await c.query(
          `INSERT INTO leave_balance_txn (tenant_id, employee_id, leave_type_id, effective_date, amount, txn_type, source_type, source_id, created_by)
           VALUES (current_setting('app.tenant_id')::uuid, $1,$2,$3,$4,'usage','leave_request',$5,$6)`,
          [lr.employee_id, lr.leave_type_id, lr.start_date, -Number(lr.quantity), lr.id, req.user.id]);
      }
    }
    await audit(c, req, { action: `leave.${b.decision}`, entityType: 'leave_request', entityId: lr.id,
      summary: `Cuti ${status === 'approved' ? 'disetujui' : 'ditolak'}${b.comment ? `: ${b.comment}` : ''}` });
    return { id: lr.id, status };
  });
  res.json(out);
}));

// Pembatalan: pending langsung dibatalkan; approved membuat reversal ledger (BR-LEV-004), bukan menghapus transaksi.
leaveRouter.post('/requests/:id/cancel', wrap(async (req, res) => {
  const out = await run(req, async (c) => {
    const lr = (await c.query('SELECT * FROM leave_request WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
    if (!lr) throw notFound('Pengajuan cuti tidak ditemukan');
    const mine = lr.employee_id === req.user.employeeId;
    if (!mine && !can(req, 'leave.approve')) throw forbidden();
    if (!['pending', 'approved'].includes(lr.status)) throw conflict('Pengajuan ini tidak bisa dibatalkan');
    if (lr.status === 'approved' && lr.start_date <= new Date().toISOString().slice(0, 10) && !can(req, 'leave.approve')) {
      throw forbidden('Cuti yang sudah berjalan hanya bisa dibatalkan oleh HR');
    }
    await c.query(`UPDATE leave_request SET status = 'cancelled' WHERE id = $1`, [lr.id]);
    await c.query(`UPDATE workflow_task SET status = 'cancelled' WHERE instance_id = $1 AND status = 'open'`, [lr.workflow_instance_id]);
    if (lr.status === 'pending') {
      await c.query(`UPDATE workflow_instance SET status = 'cancelled', completed_at = now() WHERE id = $1`, [lr.workflow_instance_id]);
    } else {
      const use = (await c.query(`SELECT 1 FROM leave_balance_txn WHERE source_id = $1 AND txn_type = 'usage'`, [lr.id])).rowCount;
      if (use) {
        await c.query(
          `INSERT INTO leave_balance_txn (tenant_id, employee_id, leave_type_id, effective_date, amount, txn_type, source_type, source_id, note, created_by)
           VALUES (current_setting('app.tenant_id')::uuid, $1,$2,current_date,$3,'reversal','leave_request',$4,'Pembatalan cuti',$5)`,
          [lr.employee_id, lr.leave_type_id, Number(lr.quantity), lr.id, req.user.id]);
      }
    }
    await audit(c, req, { action: 'leave.cancel', entityType: 'leave_request', entityId: lr.id, summary: 'Pengajuan cuti dibatalkan' });
    return { id: lr.id, status: 'cancelled' };
  });
  res.json(out);
}));

const adjustSchema = z.object({
  employee_id: z.string().uuid(), leave_type_id: z.string().uuid(),
  amount: z.coerce.number().refine((n) => n !== 0, 'Jumlah tidak boleh nol'),
  note: z.string().trim().min(2, 'Catatan wajib diisi'),
});

leaveRouter.post('/adjustments', requirePerm('leave.adjust'), wrap(async (req, res) => {
  const b = adjustSchema.parse(req.body);
  const out = await run(req, async (c) => {
    const t = (await c.query(
      `INSERT INTO leave_balance_txn (tenant_id, employee_id, leave_type_id, effective_date, amount, txn_type, source_type, note, created_by)
       VALUES (current_setting('app.tenant_id')::uuid, $1,$2,current_date,$3,'adjustment','manual',$4,$5) RETURNING *`,
      [b.employee_id, b.leave_type_id, b.amount, b.note, req.user.id])).rows[0];
    await audit(c, req, { action: 'leave.adjust', entityType: 'employee', entityId: b.employee_id, summary: `Penyesuaian saldo cuti ${b.amount}: ${b.note}` });
    return t;
  });
  res.status(201).json(out);
}));
