// Data contoh untuk pengembangan. Semua nama dan angka fiktif; kredensial demo dicetak di akhir.
import pg from 'pg';
import { config } from '../src/config.js';
import { calculateRun } from '../src/lib/payroll.js';
import { createUser, ensureGlobalCatalog, provisionTenant } from '../src/lib/provision.js';

pg.types.setTypeParser(1082, (v) => v);
const { host, port, database, admin } = config.db;
const c = new pg.Client({ host, port, database, user: admin.user, password: admin.password });

const DEMO_PASSWORD = 'Demo12345!';
let seedN = 7;
const rnd = () => ((seedN = (seedN * 1664525 + 1013904223) % 4294967296) / 4294967296); // deterministik
const pick = (a) => a[Math.floor(rnd() * a.length)];
const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (d, n) => new Date(d.getTime() + n * 86400000);

const FIRST = ['Sophia', 'James', 'Olivia', 'Liam', 'Ethan', 'Ava', 'Noah', 'Isabella', 'Mia', 'Lucas', 'Amelia', 'Daniel', 'Hana', 'Rizky', 'Dewi', 'Budi', 'Sari', 'Agus', 'Putri', 'Fajar', 'Nadia', 'Rafi', 'Citra', 'Dimas', 'Laras', 'Bayu', 'Intan', 'Yusuf', 'Maya', 'Galih'];
const LAST = ['Williams', 'Anderson', 'Brown', 'Johnson', 'Davis', 'Martinez', 'Wilson', 'Taylor', 'Pratama', 'Santoso', 'Wijaya', 'Lestari', 'Hidayat', 'Kusuma', 'Saputra', 'Nugroho', 'Rahayu', 'Setiawan'];

async function main() {
  await c.connect();
  await c.query('BEGIN');
  try {
    const existing = await c.query(`SELECT 1 FROM tenant WHERE legal_name = 'PT Contoh Nusantara'`);
    if (existing.rowCount) { console.log('Seed sudah pernah dijalankan (PT Contoh Nusantara ada). Lewati.'); await c.query('ROLLBACK'); return; }

    await ensureGlobalCatalog(c);
    const { tenantId, roleIds } = await provisionTenant(c, { legalName: 'PT Contoh Nusantara', displayName: 'Contoh Nusantara' });
    const T = tenantId;
    const today = new Date();
    const todayStr = iso(today);

    // ---------- organisasi
    const unitDefs = [['ENG', 'Engineering'], ['MKT', 'Marketing'], ['SAL', 'Sales'], ['HR', 'Human Resources'], ['FIN', 'Finance'], ['OPS', 'Operations']];
    const units = {};
    for (const [code, name] of unitDefs) {
      units[code] = (await c.query(
        `INSERT INTO org_unit (tenant_id, code, name, unit_type, valid_from) VALUES ($1,$2,$3,'department','2024-01-01') RETURNING id`, [T, code, name])).rows[0].id;
    }
    await c.query(`INSERT INTO org_unit (tenant_id, parent_id, code, name, unit_type, valid_from) VALUES ($1,$2,'ENG-PLAT','Platform Team','team','2024-01-01')`, [T, units.ENG]);
    const locs = {};
    for (const [code, name, lat, lon] of [['HO', 'Kantor Pusat Jakarta', -6.2088, 106.8456], ['BDG', 'Kantor Bandung', -6.9175, 107.6191], ['REM', 'Remote', null, null]]) {
      locs[code] = (await c.query(
        `INSERT INTO work_location (tenant_id, code, name, latitude, longitude, radius_m) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [T, code, name, lat, lon, lat ? 150 : null])).rows[0].id;
    }
    const posDefs = [
      ['ENG-SR', 'Senior Developer', 'G5', 'ENG'], ['ENG-SW', 'Software Engineer', 'G4', 'ENG'], ['ENG-QA', 'QA Engineer', 'G3', 'ENG'], ['ENG-UX', 'UI/UX Designer', 'G4', 'ENG'],
      ['MKT-MG', 'Marketing Manager', 'G6', 'MKT'], ['MKT-SP', 'Marketing Specialist', 'G3', 'MKT'],
      ['SAL-EX', 'Sales Executive', 'G3', 'SAL'], ['SAL-MG', 'Sales Manager', 'G6', 'SAL'],
      ['HR-MG', 'HR Manager', 'G6', 'HR'], ['HR-EX', 'HR Executive', 'G3', 'HR'], ['HR-GN', 'HR Generalist', 'G3', 'HR'],
      ['FIN-AC', 'Accountant', 'G4', 'FIN'], ['FIN-MG', 'Finance Manager', 'G6', 'FIN'],
      ['OPS-CO', 'Operations Coordinator', 'G3', 'OPS'], ['OPS-MG', 'Operations Manager', 'G6', 'OPS'],
      ['ENG-ARC', 'Solution Architect', 'G7', 'ENG'], ['FIN-AN', 'Financial Analyst', 'G4', 'FIN'],
    ];
    const pos = {};
    for (const [code, title, grade] of posDefs) {
      pos[code] = (await c.query(`INSERT INTO position (tenant_id, code, title, grade) VALUES ($1,$2,$3,$4) RETURNING id`, [T, code, title, grade])).rows[0].id;
    }

    // ---------- jenis cuti
    const lt = {};
    for (const [code, name, paid, tracked, quota] of [['ANNUAL', 'Cuti Tahunan', true, true, 12], ['SICK', 'Cuti Sakit', true, false, 0], ['PERSONAL', 'Cuti Pribadi', true, true, 3], ['UNPAID', 'Cuti Tanpa Gaji', false, false, 0]]) {
      lt[code] = { quota, id: (await c.query(
        `INSERT INTO leave_type (tenant_id, code, name, paid_flag, accrual_policy) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [T, code, name, paid, { tracked, annual_quota: quota }])).rows[0].id };
    }

    // ---------- komponen payroll (angka contoh, BUKAN aturan regulasi; atur sesuai rule pack sebelum go-live)
    const comps = [
      ['TRANSPORT', 'Tunjangan transport', 'earning', 'non_taxable', { type: 'fixed_amount', amount: '500000' }],
      ['MEAL', 'Tunjangan makan', 'earning', 'non_taxable', { type: 'fixed_amount', amount: '600000' }],
      ['POSITION', 'Tunjangan jabatan', 'earning', 'taxable', { type: 'percent_of_base', rate: '0.05' }],
      ['DED_HEALTH', 'Iuran kesehatan (contoh)', 'deduction', 'not_applicable', { type: 'percent_of_base', rate: '0.01', max_base: '12000000' }],
      ['DED_PENSION', 'Iuran pensiun (contoh)', 'deduction', 'not_applicable', { type: 'percent_of_base', rate: '0.02', max_base: '10000000' }],
      ['ER_HEALTH', 'Kontribusi perusahaan kesehatan (contoh)', 'employer_contribution', 'not_applicable', { type: 'percent_of_base', rate: '0.04', max_base: '12000000' }],
    ];
    for (const [code, name, type, tax, formula] of comps) {
      const id = (await c.query(
        `INSERT INTO pay_component (tenant_id, code, name, component_type, tax_treatment, calculation_method) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [T, code, name, type, tax, formula.type])).rows[0].id;
      await c.query(`INSERT INTO pay_component_version (tenant_id, component_id, version_no, formula_json, valid_from, published_at) VALUES ($1,$2,1,$3,'2024-01-01', now())`, [T, id, formula]);
    }

    // ---------- karyawan
    const people = [];
    const used = new Set();
    const mk = (n) => { let nm; do { nm = `${pick(FIRST)} ${pick(LAST)}`; } while (used.has(nm)); used.add(nm); return nm; };
    const plan = [
      ['HR', 'HR-MG', 1, 'HO', 24000000], ['HR', 'HR-EX', 2, 'HO', 11000000], ['HR', 'HR-GN', 1, 'HO', 10000000],
      ['ENG', 'ENG-ARC', 1, 'HO', 30000000], ['ENG', 'ENG-SR', 4, 'HO', 22000000], ['ENG', 'ENG-SW', 7, 'BDG', 15000000], ['ENG', 'ENG-QA', 3, 'BDG', 11000000], ['ENG', 'ENG-UX', 2, 'REM', 13000000],
      ['MKT', 'MKT-MG', 1, 'HO', 20000000], ['MKT', 'MKT-SP', 4, 'HO', 10500000],
      ['SAL', 'SAL-MG', 1, 'HO', 21000000], ['SAL', 'SAL-EX', 6, 'HO', 9500000],
      ['FIN', 'FIN-MG', 1, 'HO', 22000000], ['FIN', 'FIN-AC', 2, 'HO', 12000000], ['FIN', 'FIN-AN', 2, 'HO', 12500000],
      ['OPS', 'OPS-MG', 1, 'HO', 18000000], ['OPS', 'OPS-CO', 4, 'BDG', 9000000],
    ];
    const managers = {};
    let no = 0;
    for (const [unit, posCode, n, loc, base] of plan) {
      for (let i = 0; i < n; i++) {
        no++;
        const hired = iso(addDays(today, -Math.floor(40 + rnd() * 1400)));
        people.push({ no: `EMP-${String(no).padStart(4, '0')}`, name: mk(), unit, posCode, loc, base: Math.round(base * (0.92 + rnd() * 0.16) / 50000) * 50000, hired, isManager: posCode.endsWith('-MG') });
      }
    }
    // satu karyawan baru bulan ini untuk memperlihatkan proration
    const lastPeriodStart = iso(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1)));
    people.push({ no: `EMP-${String(++no).padStart(4, '0')}`, name: 'Hana Lestari', unit: 'ENG', posCode: 'ENG-SW', loc: 'BDG', base: 14000000, hired: iso(addDays(new Date(`${lastPeriodStart}T00:00:00Z`), 17)), isManager: false });

    const ids = new Map();
    for (const p of people) {
      const e = (await c.query(
        `INSERT INTO employee (tenant_id, employee_no, legal_name, email, status, hired_at) VALUES ($1,$2,$3,$4,'active',$5) RETURNING id`,
        [T, p.no, p.name, `${p.name.toLowerCase().replace(/[^a-z]+/g, '.')}@contoh.co.id`, p.hired])).rows[0].id;
      p.id = e; ids.set(p.no, e);
      await c.query(`INSERT INTO employment (tenant_id, employee_id, employment_type, start_date, status) VALUES ($1,$2,'permanent',$3,'active')`, [T, e, p.hired]);
      await c.query(`INSERT INTO compensation (tenant_id, employee_id, base_salary, currency_code, valid_from) VALUES ($1,$2,$3,'IDR',$4)`, [T, e, p.base, p.hired]);
      if (p.isManager) managers[p.unit] = e;
    }
    // satu karyawan sudah berhenti (riwayat tetap ada)
    const leaver = people.find((p) => p.posCode === 'OPS-CO');
    for (const p of people) {
      const mgr = p.isManager ? null : managers[p.unit] ?? null;
      await c.query(
        `INSERT INTO employee_assignment (tenant_id, employee_id, org_unit_id, position_id, manager_employee_id, work_location_id, valid_from)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`, [T, p.id, units[p.unit], pos[p.posCode], mgr, locs[p.loc], p.hired]);
    }
    const leaveDate = iso(addDays(today, -45));
    await c.query(`UPDATE employment SET end_date=$2, status='ended', end_reason='Mengundurkan diri' WHERE employee_id=$1`, [leaver.id, leaveDate]);
    await c.query(`UPDATE employee_assignment SET valid_to=$2 WHERE employee_id=$1`, [leaver.id, leaveDate]);
    await c.query(`UPDATE compensation SET valid_to=$2 WHERE employee_id=$1`, [leaver.id, leaveDate]);
    await c.query(`UPDATE employee SET status='terminated' WHERE id=$1`, [leaver.id]);
    const active = people.filter((p) => p.id !== leaver.id);

    // ---------- akun demo
    const hrMgr = people.find((p) => p.posCode === 'HR-MG');
    const engMgrCandidate = active.find((p) => p.posCode === 'ENG-ARC');
    const emp = active.find((p) => p.posCode === 'ENG-SW' && p.name !== 'Hana Lestari');
    const demo = [
      ['admin@contoh.co.id', hrMgr, 'hr_admin'],
      ['manager@contoh.co.id', engMgrCandidate, 'manager'],
      ['karyawan@contoh.co.id', emp, 'employee'],
      ['finance@contoh.co.id', active.find((p) => p.posCode === 'FIN-MG'), 'hr_admin'], // penyetuju kedua untuk pemisahan tugas payroll
    ];
    for (const [email, person, roleCode] of demo) {
      const uid = await createUser(c, { tenantId: T, roleIds, email, fullName: person.name, password: DEMO_PASSWORD, roleCode });
      await c.query('UPDATE employee SET user_id = $2 WHERE id = $1', [person.id, uid]);
    }
    // manager unit Engineering = Solution Architect agar persetujuan cuti tim Engineering ke akun manager demo
    await c.query(
      `UPDATE employee_assignment SET manager_employee_id = $2
       WHERE tenant_id = $1 AND org_unit_id = $3 AND employee_id <> $2 AND valid_to IS NULL`, [T, engMgrCandidate.id, units.ENG]);
    await c.query(`UPDATE employee_assignment SET manager_employee_id = NULL WHERE employee_id = $1`, [engMgrCandidate.id]);

    // ---------- saldo cuti
    for (const p of active) {
      for (const k of ['ANNUAL', 'PERSONAL']) {
        await c.query(
          `INSERT INTO leave_balance_txn (tenant_id, employee_id, leave_type_id, effective_date, amount, txn_type, source_type, note)
           VALUES ($1,$2,$3,$4,$5,'opening','opening_balance','Saldo awal tahun')`, [T, p.id, lt[k].id, `${today.getUTCFullYear()}-01-01`, lt[k].quota]);
      }
    }

    // ---------- absensi 60 hari terakhir (hari kerja)
    for (const p of active) {
      for (let back = 60; back >= 0; back--) {
        const day = addDays(today, -back);
        const wd = day.getUTCDay();
        if (wd === 0 || wd === 6 || iso(day) < p.hired) continue;
        const r = rnd();
        if (r < 0.03) continue; // absen
        const late = r < 0.12;
        const inH = late ? 9 : 8, inM = late ? 20 + Math.floor(rnd() * 30) : 30 + Math.floor(rnd() * 28);
        const inUtc = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), inH - 7, inM));
        const outUtc = new Date(inUtc.getTime() + (8 * 60 + 15 + Math.floor(rnd() * 90)) * 60000);
        const today0 = back === 0;
        const exc = rnd() < 0.015 && p.loc !== 'REM';
        for (const [type, t] of [['check_in', inUtc], ...(today0 && outUtc > new Date() ? [] : [['check_out', outUtc]])]) {
          await c.query(
            `INSERT INTO attendance_event (tenant_id, employee_id, event_type, occurred_at, tenant_timezone, work_date, source, verification_status, exception_reason, review_status)
             VALUES ($1,$2,$3,$4,'Asia/Jakarta',$5,'mobile',$6,$7,$8)`,
            [T, p.id, type, t, iso(day), exc && type === 'check_in' ? 'exception' : 'verified',
              exc && type === 'check_in' ? 'Berjarak 420 m dari Kantor Pusat Jakarta (radius 150 m)' : null, exc && type === 'check_in' && back < 4 ? 'pending' : exc && type === 'check_in' ? 'accepted' : 'none']);
        }
        const hasOut = !(today0 && outUtc > new Date());
        const status = exc && back < 4 ? 'exception' : !hasOut ? 'incomplete' : late ? 'late' : 'present';
        await c.query(
          `INSERT INTO attendance_day (tenant_id, employee_id, work_date, first_in, last_out, worked_minutes, status) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [T, p.id, iso(day), inUtc, hasOut ? outUtc : null, hasOut ? Math.floor((outUtc - inUtc) / 60000) : 0, status]);
      }
    }

    // ---------- pengajuan cuti
    const wfVer = (await c.query(`SELECT active_version_id AS id FROM workflow_definition WHERE tenant_id=$1 AND code='leave_approval'`, [T])).rows[0].id;
    const hrRole = roleIds.hr_admin;
    const leaveSeeds = [
      ['ANNUAL', 'pending', 6, 8, 'Liburan keluarga'], ['SICK', 'pending', 3, 4, 'Demam dan flu'], ['PERSONAL', 'pending', 10, 10, 'Urusan keluarga'], ['ANNUAL', 'pending', 14, 16, 'Acara pernikahan saudara'],
      ['ANNUAL', 'approved', -20, -18, 'Cuti tahunan'], ['SICK', 'approved', -9, -8, 'Sakit'], ['PERSONAL', 'rejected', -30, -30, 'Keperluan pribadi'],
    ];
    const askers = active.filter((p) => !p.isManager);
    for (let i = 0; i < leaveSeeds.length; i++) {
      const [code, status, s, e2, reason] = leaveSeeds[i];
      const p = askers[(i * 5 + 2) % askers.length];
      const sd = addDays(today, s); const ed = addDays(today, e2);
      let qty = 0; for (let t = sd; t <= ed; t = addDays(t, 1)) if (![0, 6].includes(t.getUTCDay())) qty++;
      if (!qty) continue;
      const lr = (await c.query(
        `INSERT INTO leave_request (tenant_id, employee_id, leave_type_id, start_date, end_date, quantity, reason, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [T, p.id, lt[code].id, iso(sd), iso(ed), qty, reason, status])).rows[0].id;
      const wfStatus = status === 'pending' ? 'running' : status;
      const inst = (await c.query(
        `INSERT INTO workflow_instance (tenant_id, version_id, subject_type, subject_id, status, completed_at) VALUES ($1,$2,'leave_request',$3,$4,$5) RETURNING id`,
        [T, wfVer, lr, wfStatus, status === 'pending' ? null : new Date()])).rows[0].id;
      const mgrUser = (await c.query(`SELECT m.user_id FROM employee_assignment a JOIN employee m ON m.id = a.manager_employee_id WHERE a.employee_id = $1 AND a.valid_to IS NULL`, [p.id])).rows[0]?.user_id;
      const task = (await c.query(
        `INSERT INTO workflow_task (tenant_id, instance_id, step_key, assignee_type, assignee_id, status) VALUES ($1,$2,'manager',$3,$4,$5) RETURNING id`,
        [T, inst, mgrUser ? 'user' : 'role', mgrUser ?? hrRole, status === 'pending' ? 'open' : status])).rows[0].id;
      await c.query('UPDATE leave_request SET workflow_instance_id = $2 WHERE id = $1', [lr, inst]);
      if (status !== 'pending') {
        const actor = (await c.query(`SELECT id FROM user_account WHERE tenant_id=$1 AND email='admin@contoh.co.id'`, [T])).rows[0].id;
        await c.query(`INSERT INTO workflow_decision (tenant_id, task_id, actor_user_id, decision, comment) VALUES ($1,$2,$3,$4,$5)`,
          [T, task, actor, status === 'approved' ? 'approve' : 'reject', status === 'rejected' ? 'Bertepatan dengan tenggat proyek' : null]);
        if (status === 'approved' && lt[code].quota) {
          await c.query(
            `INSERT INTO leave_balance_txn (tenant_id, employee_id, leave_type_id, effective_date, amount, txn_type, source_type, source_id)
             VALUES ($1,$2,$3,$4,$5,'usage','leave_request',$6)`, [T, p.id, lt[code].id, iso(sd), -qty, lr]);
        }
      }
    }

    // ---------- payroll 6 periode bulanan, dihitung oleh mesin yang sama dengan API
    const adminUser = (await c.query(`SELECT id FROM user_account WHERE tenant_id=$1 AND email='admin@contoh.co.id'`, [T])).rows[0].id;
    await c.query(`SELECT set_config('app.tenant_id', $1, false)`, [T]);
    for (let m = 5; m >= 0; m--) {
      const start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - m, 1));
      const end = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - m + 1, 0));
      const code = `${start.getUTCFullYear()}-${String(start.getUTCMonth() + 1).padStart(2, '0')}`;
      const per = (await c.query(
        `INSERT INTO payroll_period (tenant_id, code, start_date, end_date, pay_date) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [T, code, iso(start), iso(end), iso(addDays(end, 1))])).rows[0].id;
      if (m === 0) continue; // periode berjalan dibiarkan tanpa run agar bisa dicoba dari UI
      const r = (await c.query(
        `INSERT INTO payroll_run (tenant_id, period_id, run_no, currency_code, status, created_by) VALUES ($1,$2,1,'IDR','draft',$3) RETURNING *`, [T, per, adminUser])).rows[0];
      await calculateRun(c, r);
      const final = m >= 2 ? 'paid' : m === 1 ? 'locked' : 'calculated';
      if (final !== 'calculated') {
        await c.query(`UPDATE payroll_run SET status='approved', approved_by=$2, approved_at=now() WHERE id=$1`, [r.id, adminUser]);
        await c.query(`UPDATE payroll_run SET status='locked', locked_at=now() WHERE id=$1`, [r.id]);
        if (final === 'paid') {
          await c.query(`INSERT INTO payroll_payment (tenant_id, payroll_result_id, amount, payment_reference, status)
                         SELECT tenant_id, id, net, 'BATCH-' || $2::text, 'paid' FROM payroll_result WHERE run_id = $1`, [r.id, code]);
          await c.query(`UPDATE payroll_run SET status='paid' WHERE id=$1`, [r.id]);
        }
      }
    }

    // ---------- tenant kedua (bukti isolasi)
    const other = await provisionTenant(c, { legalName: 'CV Tetangga Digital', displayName: 'Tetangga Digital', planCode: 'starter', status: 'trial' });
    const ou = (await c.query(`INSERT INTO org_unit (tenant_id, code, name, unit_type, valid_from) VALUES ($1,'OPS','Operations','department','2025-01-01') RETURNING id`, [other.tenantId])).rows[0].id;
    const oe = (await c.query(`INSERT INTO employee (tenant_id, employee_no, legal_name, status, hired_at) VALUES ($1,'EMP-0001','Karyawan Tenant Lain','active','2025-01-01') RETURNING id`, [other.tenantId])).rows[0].id;
    await c.query(`INSERT INTO employee_assignment (tenant_id, employee_id, org_unit_id, valid_from) VALUES ($1,$2,$3,'2025-01-01')`, [other.tenantId, oe, ou]);
    await createUser(c, { tenantId: other.tenantId, roleIds: other.roleIds, email: 'admin@tetangga.id', fullName: 'Admin Tetangga', password: DEMO_PASSWORD, roleCode: 'hr_admin' });

    await c.query('COMMIT');
    console.log('Seed selesai.');
    console.log(`  Tenant 1 (paket Business): admin@contoh.co.id | finance@contoh.co.id | manager@contoh.co.id | karyawan@contoh.co.id`);
    console.log('  Tenant 2 (paket Starter, uji isolasi): admin@tetangga.id');
    console.log(`  Password demo semua akun: ${DEMO_PASSWORD}`);
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    await c.end();
  }
}

main().catch((e) => { console.error('Seed gagal:', e.message); process.exit(1); });
