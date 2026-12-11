import { Router } from 'express';
import { z } from 'zod';
import { can, requirePerm, run } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { rebuildDay, verifyGps } from '../lib/attendance.js';
import { badRequest, forbidden, notFound, wrap } from '../lib/errors.js';

export const attendanceRouter = Router();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const punchSchema = z.object({
  event_type: z.enum(['check_in', 'check_out']),
  lat: z.coerce.number().min(-90).max(90).nullable().optional(),
  lon: z.coerce.number().min(-180).max(180).nullable().optional(),
  accuracy_m: z.coerce.number().min(0).nullable().optional(),
  device_time: z.string().datetime().nullable().optional(),
  source: z.enum(['web', 'mobile']).default('web'),
});

// Punch milik sendiri. Waktu resmi adalah waktu server UTC (BR-ATT-001).
attendanceRouter.post('/punch', wrap(async (req, res) => {
  const b = punchSchema.parse(req.body);
  if (!req.user.employeeId) throw badRequest('Akun Anda belum ditautkan ke data karyawan');
  const out = await run(req, async (c) => {
    const empId = req.user.employeeId;
    const tz = req.user.timezone;
    const loc = (await c.query(
      `SELECT wl.* FROM employee_assignment a JOIN work_location wl ON wl.id = a.work_location_id AND wl.tenant_id = a.tenant_id
       WHERE a.employee_id = $1 AND a.is_primary AND a.valid_from <= current_date AND (a.valid_to IS NULL OR a.valid_to >= current_date)`,
      [empId])).rows[0];

    // work_date: check_out mengikuti check_in terbuka dalam 20 jam terakhir (jadwal lintas tengah malam, BR-ATT-006)
    const last = (await c.query(
      `SELECT * FROM attendance_event WHERE employee_id = $1 AND review_status <> 'rejected' ORDER BY occurred_at DESC LIMIT 1`, [empId])).rows[0];
    const nowLocalDate = (await c.query(`SELECT (now() AT TIME ZONE $1)::date::text AS d`, [tz])).rows[0].d;
    let workDate = nowLocalDate;
    let sequenceProblem = null;
    if (b.event_type === 'check_out') {
      const open = last && last.event_type === 'check_in' && Date.now() - new Date(last.occurred_at).getTime() < 20 * 3600 * 1000;
      if (open) workDate = last.work_date;
      else sequenceProblem = 'Check-out tanpa check-in sebelumnya';
    } else if (last && last.event_type === 'check_in' && last.work_date === nowLocalDate) {
      sequenceProblem = 'Check-in ganda pada hari yang sama';
    }

    const gps = verifyGps(loc, b);
    const reasons = [gps.reason, sequenceProblem].filter(Boolean);
    const status = reasons.length ? 'exception' : gps.status;
    const ev = (await c.query(
      `INSERT INTO attendance_event (tenant_id, employee_id, event_type, device_time, tenant_timezone, work_date, lat, lon, accuracy_m,
         source, verification_status, exception_reason, review_status)
       VALUES (current_setting('app.tenant_id')::uuid, $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [empId, b.event_type, b.device_time ?? null, tz, workDate, b.lat ?? null, b.lon ?? null, b.accuracy_m ?? null, b.source,
        status, reasons.join('; ') || null, status === 'exception' ? 'pending' : 'none'])).rows[0];
    await rebuildDay(c, req.user.tenant_id, empId, workDate, tz);
    return { event: ev, exception: status === 'exception', reasons };
  });
  res.status(201).json(out);
}));

attendanceRouter.get('/today', wrap(async (req, res) => {
  if (!req.user.employeeId) return res.json({ linked: false, events: [] });
  const out = await run(req, async (c) => {
    const rows = (await c.query(
      `SELECT id, event_type, occurred_at, verification_status, exception_reason, review_status
       FROM attendance_event WHERE employee_id = $1 AND work_date = (now() AT TIME ZONE $2)::date ORDER BY occurred_at`,
      [req.user.employeeId, req.user.timezone])).rows;
    return { linked: true, events: rows };
  });
  res.json(out);
}));

attendanceRouter.get('/', wrap(async (req, res) => {
  const q = z.object({
    from: isoDate.optional(), to: isoDate.optional(), employee_id: z.string().uuid().optional(), status: z.string().optional(),
    page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(200).default(30),
  }).parse(req.query);
  const all = can(req, 'attendance.read.all');
  if (!all && !req.user.employeeId) throw forbidden();
  const out = await run(req, async (c) => {
    const p = [];
    const w = [];
    const add = (sql, v) => { p.push(v); w.push(sql.replace('?', `$${p.length}`)); };
    if (!all) add('d.employee_id = ?', req.user.employeeId);
    else if (q.employee_id) add('d.employee_id = ?', q.employee_id);
    add('d.work_date >= ?', q.from ?? new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10));
    if (q.to) add('d.work_date <= ?', q.to);
    if (q.status) add('d.status = ?', q.status);
    const where = `WHERE ${w.join(' AND ')}`;
    const total = (await c.query(`SELECT count(*)::int AS n FROM attendance_day d ${where}`, p)).rows[0].n;
    p.push(q.limit, (q.page - 1) * q.limit);
    const rows = (await c.query(
      `SELECT d.id, d.work_date, d.first_in, d.last_out, d.worked_minutes, d.status, e.id AS employee_id, e.employee_no, e.legal_name
       FROM attendance_day d JOIN employee e ON e.id = d.employee_id AND e.tenant_id = d.tenant_id ${where}
       ORDER BY d.work_date DESC, e.employee_no LIMIT $${p.length - 1} OFFSET $${p.length}`, p)).rows;
    return { total, page: q.page, limit: q.limit, rows };
  });
  res.json(out);
}));

attendanceRouter.get('/exceptions', requirePerm('attendance.review'), wrap(async (req, res) => {
  res.json(await run(req, async (c) => (await c.query(
    `SELECT ev.id, ev.event_type, ev.occurred_at, ev.work_date, ev.exception_reason, ev.lat, ev.lon, ev.accuracy_m,
            e.id AS employee_id, e.employee_no, e.legal_name
     FROM attendance_event ev JOIN employee e ON e.id = ev.employee_id AND e.tenant_id = ev.tenant_id
     WHERE ev.review_status = 'pending' ORDER BY ev.occurred_at DESC LIMIT 200`)).rows));
}));

const reviewSchema = z.object({ decision: z.enum(['accepted', 'rejected']), note: z.string().trim().min(2, 'Catatan peninjauan wajib diisi') });

attendanceRouter.post('/events/:id/review', requirePerm('attendance.review'), wrap(async (req, res) => {
  const b = reviewSchema.parse(req.body);
  const out = await run(req, async (c) => {
    const ev = (await c.query('SELECT * FROM attendance_event WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
    if (!ev) throw notFound('Event absensi tidak ditemukan');
    if (ev.review_status !== 'pending') throw badRequest('Event ini tidak sedang menunggu peninjauan');
    if (ev.employee_id === req.user.employeeId) throw forbidden('Anda tidak dapat meninjau absensi Anda sendiri');
    await c.query(`UPDATE attendance_event SET review_status = $2, reviewed_by = $3, reviewed_at = now() WHERE id = $1`,
      [ev.id, b.decision, req.user.id]);
    await rebuildDay(c, req.user.tenant_id, ev.employee_id, ev.work_date, req.user.timezone);
    await audit(c, req, { action: `attendance.exception_${b.decision}`, entityType: 'attendance_event', entityId: ev.id,
      summary: `Exception absensi ${b.decision === 'accepted' ? 'diterima' : 'ditolak'}: ${b.note}`, before: { reason: ev.exception_reason } });
    return { id: ev.id, review_status: b.decision };
  });
  res.json(out);
}));
