import crypto from 'node:crypto';
import { currencyPlaces, fmt4, money, mulRate, rate, roundTo } from './money.js';

const DAY = 86400000;
const d = (s) => new Date(`${s}T00:00:00Z`);
const iso = (dt) => dt.toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.floor((d(b) - d(a)) / DAY) + 1; // inklusif

function weekdaysIn(from, to) {
  let n = 0;
  for (let t = d(from); t <= d(to); t = new Date(t.getTime() + DAY)) {
    const wd = t.getUTCDay();
    if (wd !== 0 && wd !== 6) n++;
  }
  return n;
}
const maxDate = (a, b) => (a > b ? a : b);
const minDate = (a, b) => (a < b ? a : b);

/** Satu komponen -> jumlah (skala 1e4), tanpa angka regulasi di kode: semua dari formula_json versi komponen. */
export function evaluateFormula(formula, baseEarned, places) {
  let basis = baseEarned;
  if (formula.max_base != null) {
    const cap = money(formula.max_base);
    if (basis > cap) basis = cap;
  }
  let raw;
  let used;
  if (formula.type === 'fixed_amount') {
    raw = money(formula.amount);
    used = { type: 'fixed_amount', amount: fmt4(raw) };
  } else if (formula.type === 'percent_of_base') {
    const r = rate(formula.rate);
    raw = mulRate(basis, r);
    used = { type: 'percent_of_base', rate: formula.rate, basis: fmt4(basis), capped: basis !== baseEarned };
  } else {
    throw new Error(`Tipe formula tidak dikenal: ${formula.type}`);
  }
  return { amount: roundTo(raw, places), trace: { ...used, unrounded: fmt4(raw), rounding: `half_up_${places}dp` } };
}

/**
 * Hitung semua hasil untuk satu run. Menghapus hasil lama (hanya lolos trigger jika run belum approved/locked),
 * menyimpan snapshot, lalu mengembalikan ringkasan.
 */
export async function calculateRun(c, run) {
  const period = (await c.query('SELECT * FROM payroll_period WHERE id = $1', [run.period_id])).rows[0];
  const currency = run.currency_code.trim();
  const places = currencyPlaces(currency);

  if (run.run_type === 'off_cycle') return null; // diisi lewat applyAdjustments

  const emps = (
    await c.query(
      `SELECT e.id, e.employee_no, e.legal_name,
              em.start_date, em.end_date,
              comp.base_salary, comp.id AS compensation_id,
              a.org_unit_id, a.position_id, ou.name AS unit_name, p.title AS position_title
       FROM employee e
       JOIN employment em ON em.employee_id = e.id AND em.tenant_id = e.tenant_id
         AND daterange(em.start_date, em.end_date, '[]') && daterange($1::date, $2::date, '[]')
       JOIN LATERAL (
         SELECT c.id, c.base_salary FROM compensation c
         WHERE c.employee_id = e.id AND c.currency_code = $3
           AND daterange(c.valid_from, c.valid_to, '[]') && daterange($1::date, $2::date, '[]')
         ORDER BY c.valid_from DESC LIMIT 1) comp ON true
       LEFT JOIN LATERAL (
         SELECT * FROM employee_assignment x
         WHERE x.employee_id = e.id AND x.is_primary
           AND daterange(x.valid_from, x.valid_to, '[]') && daterange($1::date, $2::date, '[]')
         ORDER BY x.valid_from DESC LIMIT 1) a ON true
       LEFT JOIN org_unit ou ON ou.id = a.org_unit_id AND ou.tenant_id = a.tenant_id
       LEFT JOIN position p ON p.id = a.position_id AND p.tenant_id = a.tenant_id
       WHERE e.status <> 'pre_hire'
       ORDER BY e.employee_no`,
      [period.start_date, period.end_date, currency],
    )
  ).rows;

  const versions = (
    await c.query(
      `SELECT v.id, v.version_no, v.formula_json, v.valid_from, pc.code, pc.name, pc.component_type
       FROM pay_component_version v JOIN pay_component pc ON pc.id = v.component_id AND pc.tenant_id = v.tenant_id
       WHERE v.published_at IS NOT NULL AND pc.is_active
         AND v.valid_from <= $1 AND (v.valid_to IS NULL OR v.valid_to >= $1)
       ORDER BY pc.component_type, pc.code`,
      [period.end_date],
    )
  ).rows;

  const unpaid = (
    await c.query(
      `SELECT lr.employee_id, lr.start_date, lr.end_date
       FROM leave_request lr JOIN leave_type lt ON lt.id = lr.leave_type_id AND lt.tenant_id = lr.tenant_id
       WHERE lr.status = 'approved' AND NOT lt.paid_flag
         AND daterange(lr.start_date, lr.end_date, '[]') && daterange($1::date, $2::date, '[]')`,
      [period.start_date, period.end_date],
    )
  ).rows;
  const unpaidDays = new Map();
  for (const u of unpaid) {
    const n = weekdaysIn(maxDate(u.start_date, period.start_date), minDate(u.end_date, period.end_date));
    unpaidDays.set(u.employee_id, (unpaidDays.get(u.employee_id) || 0) + n);
  }

  // hasil lama dihapus (trigger menolak bila run sudah approved/locked)
  await c.query(
    'DELETE FROM payroll_result_line WHERE payroll_result_id IN (SELECT id FROM payroll_result WHERE run_id = $1)',
    [run.id],
  );
  await c.query('DELETE FROM payroll_result WHERE run_id = $1', [run.id]);

  const periodDays = daysBetween(period.start_date, period.end_date);
  const periodWorkdays = weekdaysIn(period.start_date, period.end_date);
  const snapshot = [];
  let totals = { gross: 0n, deductions: 0n, net: 0n, employer: 0n };

  for (const e of emps) {
    const from = maxDate(period.start_date, e.start_date);
    const to = e.end_date ? minDate(period.end_date, e.end_date) : period.end_date;
    const eligible = daysBetween(from, to);
    const base = money(e.base_salary);
    const basicEarned = eligible >= periodDays ? base : roundTo((base * BigInt(eligible)) / BigInt(periodDays), places);

    const lines = [
      {
        code: 'BASIC', name: 'Gaji pokok', type: 'earning', versionId: null,
        quantity: eligible >= periodDays ? '1' : `${eligible}/${periodDays}`,
        rate: '0', amount: basicEarned, source: `compensation:${e.compensation_id}`,
        trace: { base_salary: fmt4(base), eligible_days: eligible, period_days: periodDays, prorated: eligible < periodDays },
      },
    ];
    for (const v of versions) {
      const { amount, trace } = evaluateFormula(v.formula_json, basicEarned, places);
      lines.push({
        code: v.code, name: v.name, type: v.component_type, versionId: v.id, quantity: '1',
        rate: String(v.formula_json.rate ?? 0), amount, source: `pay_component_version:${v.id}`,
        trace: { ...trace, version_no: v.version_no },
      });
    }
    const ud = unpaidDays.get(e.id) || 0;
    if (ud > 0 && periodWorkdays > 0) {
      const amt = roundTo((basicEarned * BigInt(ud)) / BigInt(periodWorkdays), places);
      lines.push({
        code: 'UNPAID_LEAVE', name: 'Potongan cuti tanpa gaji', type: 'deduction', versionId: null,
        quantity: String(ud), rate: '0', amount: amt, source: 'leave_request',
        trace: { unpaid_workdays: ud, period_workdays: periodWorkdays, basis: fmt4(basicEarned) },
      });
    }

    const sum = (t) => lines.filter((l) => l.type === t).reduce((s, l) => s + l.amount, 0n);
    const gross = sum('earning');
    const deductions = sum('deduction');
    const employer = sum('employer_contribution');
    const net = gross - deductions; // BR-PAY-005
    totals = { gross: totals.gross + gross, deductions: totals.deductions + deductions, net: totals.net + net, employer: totals.employer + employer };

    const res = await c.query(
      `INSERT INTO payroll_result (tenant_id, run_id, employee_id, gross, deductions, employer_cost, net, currency_code, employee_snapshot)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [run.tenant_id, run.id, e.id, fmt4(gross), fmt4(deductions), fmt4(employer), fmt4(net), currency,
        { employee_no: e.employee_no, legal_name: e.legal_name, unit: e.unit_name, position: e.position_title }],
    );
    for (const l of lines) {
      await c.query(
        `INSERT INTO payroll_result_line (tenant_id, payroll_result_id, component_code, component_name, component_type,
           component_version_id, quantity, rate, amount, source_ref, calculation_trace)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [run.tenant_id, res.rows[0].id, l.code, l.name, l.type, l.versionId,
          l.quantity.includes('/') ? '1' : l.quantity, l.rate, fmt4(l.amount), l.source, l.trace],
      );
    }
    snapshot.push({ e: e.id, base: fmt4(base), from, to, lines: lines.map((l) => [l.code, l.versionId, fmt4(l.amount)]) });
  }

  const hash = crypto
    .createHash('sha256')
    .update(JSON.stringify({ period: [period.start_date, period.end_date], currency, snapshot }))
    .digest('hex');
  await c.query(
    `UPDATE payroll_run SET status = 'calculated', input_snapshot_hash = $2, calculated_at = now() WHERE id = $1`,
    [run.id, hash],
  );
  return { employees: emps.length, hash, gross: fmt4(totals.gross), deductions: fmt4(totals.deductions), net: fmt4(totals.net), employer: fmt4(totals.employer) };
}

/** Off-cycle: hanya baris penyesuaian eksplisit yang mereferensikan run asal (BR-PAY-004). */
export async function applyAdjustments(c, run, adjustments) {
  const currency = run.currency_code.trim();
  const places = currencyPlaces(currency);
  await c.query(
    'DELETE FROM payroll_result_line WHERE payroll_result_id IN (SELECT id FROM payroll_result WHERE run_id = $1)', [run.id]);
  await c.query('DELETE FROM payroll_result WHERE run_id = $1', [run.id]);
  const byEmp = new Map();
  for (const a of adjustments) {
    if (!byEmp.has(a.employee_id)) byEmp.set(a.employee_id, []);
    byEmp.get(a.employee_id).push(a);
  }
  const snapshot = [];
  for (const [empId, adjs] of byEmp) {
    const emp = (await c.query('SELECT employee_no, legal_name FROM employee WHERE id = $1', [empId])).rows[0];
    if (!emp) throw Object.assign(new Error('Karyawan tidak ditemukan'), { status: 404 });
    const lines = adjs.map((a) => ({ ...a, amt: roundTo(money(a.amount), places) }));
    const gross = lines.filter((l) => l.type === 'earning').reduce((s, l) => s + l.amt, 0n);
    const ded = lines.filter((l) => l.type === 'deduction').reduce((s, l) => s + l.amt, 0n);
    const res = await c.query(
      `INSERT INTO payroll_result (tenant_id, run_id, employee_id, gross, deductions, employer_cost, net, currency_code, employee_snapshot)
       VALUES ($1,$2,$3,$4,$5,0,$6,$7,$8) RETURNING id`,
      [run.tenant_id, run.id, empId, fmt4(gross), fmt4(ded), fmt4(gross - ded), currency, emp],
    );
    for (const l of lines) {
      await c.query(
        `INSERT INTO payroll_result_line (tenant_id, payroll_result_id, component_code, component_name, component_type,
           quantity, rate, amount, source_ref, calculation_trace)
         VALUES ($1,$2,$3,$4,$5,1,0,$6,$7,$8)`,
        [run.tenant_id, res.rows[0].id, l.code, l.name, l.type, fmt4(l.amt), `run:${run.origin_run_id}`, { adjustment: true, note: l.note ?? null }],
      );
    }
    snapshot.push([empId, lines.map((l) => [l.code, fmt4(l.amt)])]);
  }
  const hash = crypto.createHash('sha256').update(JSON.stringify({ origin: run.origin_run_id, snapshot })).digest('hex');
  await c.query(
    `UPDATE payroll_run SET status = 'calculated', input_snapshot_hash = $2, calculated_at = now() WHERE id = $1`, [run.id, hash]);
  return { employees: byEmp.size, hash };
}
