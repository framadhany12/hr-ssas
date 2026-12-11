import { Router } from 'express';
import { z } from 'zod';
import { can, requireFeature, requirePerm, run } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { applyAdjustments, calculateRun } from '../lib/payroll.js';
import { badRequest, conflict, forbidden, notFound, wrap } from '../lib/errors.js';

export const payrollRouter = Router();
payrollRouter.use(requireFeature('payroll'));
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

// ------------------------------------------------------------------ periode
payrollRouter.get('/periods', requirePerm('payroll.read', 'payroll.run'), wrap(async (req, res) => {
  res.json(await run(req, async (c) => (await c.query(
    `SELECT p.*, (SELECT count(*)::int FROM payroll_run r WHERE r.period_id = p.id AND r.status <> 'void') AS run_count
     FROM payroll_period p ORDER BY p.start_date DESC`)).rows));
}));

const periodSchema = z.object({ code: z.string().trim().min(1), start_date: isoDate, end_date: isoDate, pay_date: isoDate });

payrollRouter.post('/periods', requirePerm('payroll.run'), wrap(async (req, res) => {
  const b = periodSchema.parse(req.body);
  if (b.end_date < b.start_date) throw badRequest('Tanggal akhir tidak boleh sebelum tanggal mulai');
  if (b.pay_date < b.end_date) throw badRequest('Tanggal bayar tidak boleh sebelum periode berakhir');
  const row = await run(req, async (c) => {
    const r = (await c.query(
      `INSERT INTO payroll_period (tenant_id, code, start_date, end_date, pay_date)
       VALUES (current_setting('app.tenant_id')::uuid, $1,$2,$3,$4) RETURNING *`, [b.code, b.start_date, b.end_date, b.pay_date])).rows[0];
    await audit(c, req, { action: 'payroll.period_create', entityType: 'payroll_period', entityId: r.id, summary: `Periode ${r.code} dibuat` });
    return r;
  });
  res.status(201).json(row);
}));

// ------------------------------------------------------------------ komponen berversi
payrollRouter.get('/components', requirePerm('payroll.read', 'payroll.run'), wrap(async (req, res) => {
  res.json(await run(req, async (c) => (await c.query(
    `SELECT pc.*, COALESCE(json_agg(json_build_object('id', v.id, 'version_no', v.version_no, 'formula', v.formula_json,
        'valid_from', v.valid_from, 'valid_to', v.valid_to) ORDER BY v.version_no DESC) FILTER (WHERE v.id IS NOT NULL), '[]') AS versions
     FROM pay_component pc LEFT JOIN pay_component_version v ON v.component_id = pc.id AND v.tenant_id = pc.tenant_id
     GROUP BY pc.id ORDER BY pc.component_type, pc.code`)).rows));
}));

const formulaSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('fixed_amount'), amount: z.union([z.string(), z.number()]) }),
  z.object({ type: z.literal('percent_of_base'), rate: z.union([z.string(), z.number()]), max_base: z.union([z.string(), z.number()]).optional() }),
]);
const compSchema = z.object({
  code: z.string().trim().min(1).transform((s) => s.toUpperCase()),
  name: z.string().trim().min(1),
  component_type: z.enum(['earning', 'deduction', 'employer_contribution', 'information']),
  tax_treatment: z.enum(['taxable', 'non_taxable', 'not_applicable']).default('taxable'),
  formula: formulaSchema,
  valid_from: isoDate,
});

payrollRouter.post('/components', requirePerm('payroll.run'), wrap(async (req, res) => {
  const b = compSchema.parse(req.body);
  const row = await run(req, async (c) => {
    const pc = (await c.query(
      `INSERT INTO pay_component (tenant_id, code, name, component_type, tax_treatment, calculation_method)
       VALUES (current_setting('app.tenant_id')::uuid, $1,$2,$3,$4,$5) RETURNING *`,
      [b.code, b.name, b.component_type, b.tax_treatment, b.formula.type])).rows[0];
    await c.query(
      `INSERT INTO pay_component_version (tenant_id, component_id, version_no, formula_json, valid_from, published_at)
       VALUES (current_setting('app.tenant_id')::uuid, $1, 1, $2, $3, now())`, [pc.id, b.formula, b.valid_from]);
    await audit(c, req, { action: 'payroll.component_create', entityType: 'pay_component', entityId: pc.id, summary: `Komponen ${pc.code} dibuat` });
    return pc;
  });
  res.status(201).json(row);
}));

// BR-PAY-002: perubahan formula = versi baru; versi lama ditutup, run yang sudah dihitung tidak berubah.
payrollRouter.post('/components/:id/versions', requirePerm('payroll.run'), wrap(async (req, res) => {
  const b = z.object({ formula: formulaSchema, valid_from: isoDate }).parse(req.body);
  const row = await run(req, async (c) => {
    const pc = (await c.query('SELECT * FROM pay_component WHERE id = $1', [req.params.id])).rows[0];
    if (!pc) throw notFound('Komponen tidak ditemukan');
    const cur = (await c.query('SELECT * FROM pay_component_version WHERE component_id = $1 ORDER BY version_no DESC LIMIT 1 FOR UPDATE', [pc.id])).rows[0];
    if (cur && b.valid_from <= cur.valid_from) throw badRequest('Tanggal berlaku harus setelah versi sebelumnya');
    if (cur && !cur.valid_to) {
      const before = new Date(new Date(`${b.valid_from}T00:00:00Z`).getTime() - 86400000).toISOString().slice(0, 10);
      await c.query('UPDATE pay_component_version SET valid_to = $2 WHERE id = $1', [cur.id, before]);
    }
    const v = (await c.query(
      `INSERT INTO pay_component_version (tenant_id, component_id, version_no, formula_json, valid_from, published_at)
       VALUES (current_setting('app.tenant_id')::uuid, $1,$2,$3,$4, now()) RETURNING *`,
      [pc.id, (cur?.version_no ?? 0) + 1, b.formula, b.valid_from])).rows[0];
    await c.query('UPDATE pay_component SET calculation_method = $2 WHERE id = $1', [pc.id, b.formula.type]);
    await audit(c, req, { action: 'payroll.component_version', entityType: 'pay_component', entityId: pc.id,
      summary: `Komponen ${pc.code} versi ${v.version_no} berlaku ${b.valid_from}`, before: cur?.formula_json ?? null, after: b.formula });
    return v;
  });
  res.status(201).json(row);
}));

// ------------------------------------------------------------------ run
payrollRouter.get('/runs', requirePerm('payroll.read', 'payroll.run'), wrap(async (req, res) => {
  res.json(await run(req, async (c) => (await c.query(
    `SELECT r.*, p.code AS period_code, p.start_date, p.end_date, p.pay_date,
            (SELECT count(*)::int FROM payroll_result x WHERE x.run_id = r.id) AS employee_count,
            (SELECT COALESCE(sum(gross),0)::text FROM payroll_result x WHERE x.run_id = r.id) AS gross,
            (SELECT COALESCE(sum(deductions),0)::text FROM payroll_result x WHERE x.run_id = r.id) AS deductions,
            (SELECT COALESCE(sum(net),0)::text FROM payroll_result x WHERE x.run_id = r.id) AS net
     FROM payroll_run r JOIN payroll_period p ON p.id = r.period_id AND p.tenant_id = r.tenant_id
     ORDER BY p.start_date DESC, r.run_no DESC`)).rows));
}));

const runSchema = z.object({
  period_id: z.string().uuid(),
  run_type: z.enum(['regular', 'off_cycle']).default('regular'),
  origin_run_id: z.string().uuid().optional(),
  adjustments: z.array(z.object({
    employee_id: z.string().uuid(), code: z.string().trim().min(1).transform((s) => s.toUpperCase()), name: z.string().trim().min(1),
    type: z.enum(['earning', 'deduction']), amount: z.union([z.string(), z.number()]), note: z.string().optional(),
  })).optional(),
});

payrollRouter.post('/runs', requirePerm('payroll.run'), wrap(async (req, res) => {
  const b = runSchema.parse(req.body);
  if (b.run_type === 'off_cycle' && (!b.origin_run_id || !b.adjustments?.length)) {
    throw badRequest('Off-cycle run membutuhkan run asal dan minimal satu penyesuaian');
  }
  const out = await run(req, async (c) => {
    const period = (await c.query('SELECT * FROM payroll_period WHERE id = $1', [b.period_id])).rows[0];
    if (!period) throw notFound('Periode tidak ditemukan');
    if (b.run_type === 'regular') {
      const open = await c.query(`SELECT run_no, status FROM payroll_run WHERE period_id = $1 AND run_type = 'regular' AND status <> 'void'`, [period.id]);
      if (open.rowCount) throw conflict(`Periode ${period.code} sudah punya run reguler (#${open.rows[0].run_no}, ${open.rows[0].status}). Gunakan off-cycle untuk koreksi.`);
    } else {
      const o = (await c.query('SELECT status FROM payroll_run WHERE id = $1', [b.origin_run_id])).rows[0];
      if (!o) throw notFound('Run asal tidak ditemukan');
      if (!['locked', 'paid'].includes(o.status)) throw conflict('Koreksi off-cycle hanya untuk run yang sudah dikunci');
    }
    const no = (await c.query('SELECT COALESCE(max(run_no),0)+1 AS n FROM payroll_run WHERE period_id = $1', [period.id])).rows[0].n;
    const runRow = (await c.query(
      `INSERT INTO payroll_run (tenant_id, period_id, run_no, run_type, origin_run_id, currency_code, status, created_by)
       VALUES (current_setting('app.tenant_id')::uuid, $1,$2,$3,$4,$5,'draft',$6) RETURNING *`,
      [period.id, no, b.run_type, b.origin_run_id ?? null, req.user.currency_code, req.user.id])).rows[0];
    const summary = b.run_type === 'off_cycle'
      ? await applyAdjustments(c, runRow, b.adjustments)
      : await calculateRun(c, runRow);
    await audit(c, req, { action: 'payroll.run_create', entityType: 'payroll_run', entityId: runRow.id,
      summary: `Run #${no} periode ${period.code} dihitung (${summary.employees} karyawan)` });
    return { id: runRow.id, run_no: no, ...summary };
  });
  res.status(201).json(out);
}));

async function loadRun(c, id) {
  const r = (await c.query('SELECT * FROM payroll_run WHERE id = $1 FOR UPDATE', [id])).rows[0];
  if (!r) throw notFound('Run tidak ditemukan');
  return r;
}

payrollRouter.post('/runs/:id/recalculate', requirePerm('payroll.run'), wrap(async (req, res) => {
  const out = await run(req, async (c) => {
    const r = await loadRun(c, req.params.id);
    if (!['draft', 'calculated', 'reviewed'].includes(r.status)) throw conflict(`Run berstatus ${r.status} tidak dapat dihitung ulang`);
    if (r.run_type === 'off_cycle') throw conflict('Run off-cycle dibuat ulang dengan penyesuaian baru');
    const s = await calculateRun(c, r);
    await audit(c, req, { action: 'payroll.run_recalculate', entityType: 'payroll_run', entityId: r.id, summary: `Run #${r.run_no} dihitung ulang` });
    return s;
  });
  res.json(out);
}));

const transitions = {
  review: { from: ['calculated'], to: 'reviewed', perm: 'payroll.run', label: 'ditinjau' },
  approve: { from: ['reviewed'], to: 'approved', perm: 'payroll.approve', label: 'disetujui' },
  lock: { from: ['approved'], to: 'locked', perm: 'payroll.approve', label: 'dikunci' },
  void: { from: ['draft', 'calculated', 'reviewed', 'approved', 'locked'], to: 'void', perm: 'payroll.approve', label: 'dibatalkan' },
};

for (const [name, t] of Object.entries(transitions)) {
  payrollRouter.post(`/runs/:id/${name}`, requirePerm(t.perm), wrap(async (req, res) => {
    const out = await run(req, async (c) => {
      const r = await loadRun(c, req.params.id);
      if (!t.from.includes(r.status)) throw conflict(`Run berstatus ${r.status}, tidak bisa ${name}`);
      // pemisahan tugas: pembuat run tidak boleh menyetujui run-nya sendiri
      if (name === 'approve' && r.created_by === req.user.id) throw forbidden('Pembuat run tidak boleh menyetujui run yang sama (pemisahan tugas)');
      const sets = [`status = '${t.to}'`];
      if (name === 'approve') sets.push(`approved_by = '${req.user.id}'`, 'approved_at = now()');
      if (name === 'lock') sets.push('locked_at = now()');
      await c.query(`UPDATE payroll_run SET ${sets.join(', ')} WHERE id = $1`, [r.id]);
      await audit(c, req, { action: `payroll.run_${name}`, entityType: 'payroll_run', entityId: r.id, summary: `Run #${r.run_no} ${t.label}` });
      return { id: r.id, status: t.to };
    });
    res.json(out);
  }));
}

// BR-PAY-008: pembayaran dicatat terpisah dari kalkulasi
payrollRouter.post('/runs/:id/pay', requirePerm('payroll.pay'), wrap(async (req, res) => {
  const ref = z.object({ payment_reference: z.string().trim().min(1, 'Referensi pembayaran wajib diisi') }).parse(req.body);
  const out = await run(req, async (c) => {
    const r = await loadRun(c, req.params.id);
    if (r.status !== 'locked') throw conflict('Hanya run yang sudah dikunci yang bisa dibayar');
    const n = await c.query(
      `INSERT INTO payroll_payment (tenant_id, payroll_result_id, amount, payment_reference, status)
       SELECT tenant_id, id, net, $2 || '-' || employee_id::text, 'paid' FROM payroll_result WHERE run_id = $1`, [r.id, ref.payment_reference]);
    await c.query(`UPDATE payroll_run SET status = 'paid' WHERE id = $1`, [r.id]);
    await audit(c, req, { action: 'payroll.run_pay', entityType: 'payroll_run', entityId: r.id, summary: `Run #${r.run_no} dibayar (${n.rowCount} pembayaran)` });
    return { id: r.id, status: 'paid', payments: n.rowCount };
  });
  res.json(out);
}));

payrollRouter.get('/runs/:id', requirePerm('payroll.read'), wrap(async (req, res) => {
  const out = await run(req, async (c) => {
    const r = (await c.query(
      `SELECT r.*, p.code AS period_code, p.start_date, p.end_date, p.pay_date FROM payroll_run r
       JOIN payroll_period p ON p.id = r.period_id AND p.tenant_id = r.tenant_id WHERE r.id = $1`, [req.params.id])).rows[0];
    if (!r) throw notFound('Run tidak ditemukan');
    const results = (await c.query(
      `SELECT x.id, x.employee_id, x.gross, x.deductions, x.employer_cost, x.net, x.employee_snapshot,
              (SELECT status FROM payroll_payment pp WHERE pp.payroll_result_id = x.id ORDER BY paid_at DESC LIMIT 1) AS payment_status
       FROM payroll_result x WHERE x.run_id = $1 ORDER BY x.employee_snapshot->>'employee_no'`, [r.id])).rows;
    await audit(c, req, { action: 'payroll.run_view', entityType: 'payroll_run', entityId: r.id, summary: `Melihat hasil run #${r.run_no}` });
    return { ...r, results };
  });
  res.json(out);
}));

// Slip gaji: HR dengan payroll.read, atau karyawan untuk dirinya sendiri. Setiap akses diaudit (BR-PAY-009).
payrollRouter.get('/results/:id', wrap(async (req, res) => {
  const out = await run(req, async (c) => {
    const x = (await c.query(
      `SELECT x.*, r.run_no, r.status AS run_status, r.run_type, p.code AS period_code, p.start_date, p.end_date, p.pay_date
       FROM payroll_result x JOIN payroll_run r ON r.id = x.run_id AND r.tenant_id = x.tenant_id
       JOIN payroll_period p ON p.id = r.period_id AND p.tenant_id = r.tenant_id WHERE x.id = $1`, [req.params.id])).rows[0];
    if (!x) throw notFound('Slip gaji tidak ditemukan');
    const own = x.employee_id === req.user.employeeId && can(req, 'payslip.self');
    if (!can(req, 'payroll.read') && !own) throw forbidden();
    if (own && !can(req, 'payroll.read') && !['approved', 'locked', 'paid'].includes(x.run_status)) {
      throw forbidden('Slip gaji belum diterbitkan');
    }
    const lines = (await c.query(
      `SELECT component_code, component_name, component_type, quantity, rate, amount, calculation_trace
       FROM payroll_result_line WHERE payroll_result_id = $1 ORDER BY CASE component_type WHEN 'earning' THEN 1 WHEN 'deduction' THEN 2 ELSE 3 END, component_code`, [x.id])).rows;
    const payments = (await c.query('SELECT * FROM payroll_payment WHERE payroll_result_id = $1 ORDER BY paid_at', [x.id])).rows;
    await audit(c, req, { action: 'payslip.view', entityType: 'payroll_result', entityId: x.id,
      summary: `Melihat slip gaji ${x.employee_snapshot.legal_name} periode ${x.period_code}` });
    return { ...x, lines, payments };
  });
  res.json(out);
}));

payrollRouter.get('/my-payslips', requirePerm('payslip.self'), wrap(async (req, res) => {
  if (!req.user.employeeId) return res.json([]);
  res.json(await run(req, async (c) => (await c.query(
    `SELECT x.id, x.gross, x.deductions, x.net, p.code AS period_code, p.start_date, p.end_date, p.pay_date, r.run_type, r.status AS run_status
     FROM payroll_result x JOIN payroll_run r ON r.id = x.run_id AND r.tenant_id = x.tenant_id
     JOIN payroll_period p ON p.id = r.period_id AND p.tenant_id = r.tenant_id
     WHERE x.employee_id = $1 AND r.status IN ('approved','locked','paid') ORDER BY p.start_date DESC`, [req.user.employeeId])).rows));
}));
