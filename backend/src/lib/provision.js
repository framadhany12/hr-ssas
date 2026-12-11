import bcrypt from 'bcryptjs';

export const PERMISSIONS = [
  ['employee.read', 'Melihat data karyawan'],
  ['employee.write', 'Menambah dan mengubah karyawan'],
  ['employee.backdate', 'Membuat perubahan efektif mundur'],
  ['compensation.read', 'Melihat kompensasi'],
  ['compensation.write', 'Mengubah kompensasi'],
  ['org.manage', 'Mengelola unit organisasi, lokasi, posisi'],
  ['attendance.read.all', 'Melihat absensi semua karyawan'],
  ['attendance.review', 'Meninjau exception absensi'],
  ['leave.read.all', 'Melihat cuti semua karyawan'],
  ['leave.approve', 'Menyetujui cuti'],
  ['leave.adjust', 'Menyesuaikan saldo cuti'],
  ['payroll.read', 'Melihat hasil payroll'],
  ['payroll.run', 'Menghitung dan mengelola payroll run'],
  ['payroll.approve', 'Menyetujui dan mengunci payroll'],
  ['payroll.pay', 'Mencatat pembayaran payroll'],
  ['payslip.self', 'Melihat slip gaji sendiri'],
  ['audit.read', 'Melihat audit trail'],
  ['settings.manage', 'Mengelola pengaturan tenant'],
];

const ROLE_PERMS = {
  hr_admin: PERMISSIONS.map((p) => p[0]),
  manager: ['employee.read', 'attendance.read.all', 'attendance.review', 'leave.read.all', 'leave.approve', 'payslip.self'],
  employee: ['payslip.self'],
};
const ROLE_NAMES = { hr_admin: 'HR Admin', manager: 'Manager', employee: 'Karyawan' };

export async function ensureGlobalCatalog(c) {
  for (const [code, description] of PERMISSIONS) {
    await c.query('INSERT INTO permission (code, description) VALUES ($1,$2) ON CONFLICT (code) DO NOTHING', [code, description]);
  }
  await c.query(
    `INSERT INTO plan (code, name, entitlements) VALUES
      ('starter','Starter','{"payroll":false,"attendance_gps":true,"max_employees":50}'),
      ('business','Business','{"payroll":true,"attendance_gps":true,"max_employees":500}')
     ON CONFLICT (code) DO NOTHING`,
  );
}

/** Buat tenant lengkap: langganan, role, izin, workflow cuti. Dipanggil dengan koneksi admin. */
export async function provisionTenant(c, { legalName, displayName, planCode = 'business', status = 'active' }) {
  const t = await c.query(
    'INSERT INTO tenant (legal_name, display_name, status) VALUES ($1,$2,$3) RETURNING id',
    [legalName, displayName, status],
  );
  const tenantId = t.rows[0].id;
  const plan = await c.query('SELECT id FROM plan WHERE code = $1', [planCode]);
  await c.query(
    `INSERT INTO tenant_subscription (tenant_id, plan_id, billing_cycle, starts_at, status)
     VALUES ($1,$2,'monthly', now(), 'active')`,
    [tenantId, plan.rows[0].id],
  );

  const roleIds = {};
  for (const [code, perms] of Object.entries(ROLE_PERMS)) {
    const r = await c.query(
      'INSERT INTO role (tenant_id, code, name, is_system) VALUES ($1,$2,$3,true) RETURNING id',
      [tenantId, code, ROLE_NAMES[code]],
    );
    roleIds[code] = r.rows[0].id;
    await c.query(
      `INSERT INTO role_permission (tenant_id, role_id, permission_id)
       SELECT $1, $2, id FROM permission WHERE code = ANY($3)`,
      [tenantId, roleIds[code], perms],
    );
  }

  const def = await c.query(
    `INSERT INTO workflow_definition (tenant_id, code, name) VALUES ($1,'leave_approval','Persetujuan cuti') RETURNING id`,
    [tenantId],
  );
  const ver = await c.query(
    `INSERT INTO workflow_version (tenant_id, definition_id, version_no, definition_json, published_at)
     VALUES ($1,$2,1,$3, now()) RETURNING id`,
    [tenantId, def.rows[0].id, { steps: [{ key: 'manager', assignee: 'manager_or_hr', allow_self_approval: false }] }],
  );
  await c.query('UPDATE workflow_definition SET active_version_id = $1 WHERE id = $2', [ver.rows[0].id, def.rows[0].id]);
  return { tenantId, roleIds };
}

export async function createUser(c, { tenantId, roleIds, email, fullName, password, roleCode }) {
  const hash = await bcrypt.hash(password, 10);
  const u = await c.query(
    `INSERT INTO user_account (tenant_id, email, full_name, password_hash, status)
     VALUES ($1,$2,$3,$4,'active') RETURNING id`,
    [tenantId, email, fullName, hash],
  );
  await c.query('INSERT INTO user_role (tenant_id, user_id, role_id) VALUES ($1,$2,$3)', [tenantId, u.rows[0].id, roleIds[roleCode]]);
  return u.rows[0].id;
}
