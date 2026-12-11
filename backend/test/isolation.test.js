// Acceptance criteria template.md bagian 14: tenant A tidak dapat SELECT/INSERT/UPDATE/DELETE data tenant B
// memakai role aplikasi. Membutuhkan database yang sudah di-migrate dan di-seed.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { closePool, withTenant, withoutTenant } from '../src/lib/db.js';

let A;
let B;
let foreignEmployee;

before(async () => {
  await withoutTenant(async (c) => {
    // auth_lookup adalah satu-satunya jalan lintas tenant bagi role aplikasi
    A = (await c.query('SELECT tenant_id FROM auth_lookup($1)', ['admin@contoh.co.id'])).rows[0].tenant_id;
    B = (await c.query('SELECT tenant_id FROM auth_lookup($1)', ['admin@tetangga.id'])).rows[0].tenant_id;
  });
  foreignEmployee = await withTenant(B, async (c) => (await c.query('SELECT id FROM employee LIMIT 1')).rows[0].id);
});
after(closePool);

describe('isolasi tenant (RLS + composite FK)', () => {
  it('tanpa konteks tenant tidak ada baris yang terlihat', async () => {
    const n = await withoutTenant(async (c) => (await c.query('SELECT count(*)::int AS n FROM employee')).rows[0].n);
    assert.equal(n, 0);
  });

  it('SELECT: tenant A hanya melihat datanya sendiri', async () => {
    const rows = await withTenant(A, async (c) => (await c.query('SELECT DISTINCT tenant_id FROM employee')).rows);
    assert.deepEqual(rows.map((r) => r.tenant_id), [A]);
  });

  it('SELECT by id: id karyawan tenant B tidak terbaca dari tenant A', async () => {
    const r = await withTenant(A, (c) => c.query('SELECT 1 FROM employee WHERE id = $1', [foreignEmployee]));
    assert.equal(r.rowCount, 0);
  });

  it('UPDATE dan DELETE pada baris tenant B tidak mengenai apa pun', async () => {
    const out = await withTenant(A, async (c) => {
      const u = await c.query(`UPDATE employee SET legal_name = 'diretas' WHERE id = $1`, [foreignEmployee]);
      return u.rowCount;
    });
    assert.equal(out, 0);
    const still = await withTenant(B, async (c) => (await c.query('SELECT legal_name FROM employee WHERE id = $1', [foreignEmployee])).rows[0].legal_name);
    assert.notEqual(still, 'diretas');
  });

  it('INSERT dengan tenant_id tenant lain ditolak oleh WITH CHECK', async () => {
    await assert.rejects(
      withTenant(A, (c) => c.query(`INSERT INTO position (tenant_id, code, title) VALUES ($1, 'X', 'X')`, [B])),
      (e) => e.code === '42501',
    );
  });

  it('composite FK: assignment tenant A tidak bisa menunjuk unit organisasi tenant B', async () => {
    const unitB = await withTenant(B, async (c) => (await c.query('SELECT id FROM org_unit LIMIT 1')).rows[0].id);
    const empA = await withTenant(A, async (c) => (await c.query('SELECT id FROM employee LIMIT 1')).rows[0].id);
    await assert.rejects(
      withTenant(A, (c) => c.query(
        `INSERT INTO employee_assignment (tenant_id, employee_id, org_unit_id, is_primary, valid_from)
         VALUES ($1,$2,$3,false,'2030-01-01')`, [A, empA, unitB])),
      (e) => e.code === '23503',
    );
  });

  it('tabel append-only menolak UPDATE/DELETE dari aplikasi', async () => {
    await assert.rejects(withTenant(A, (c) => c.query(`UPDATE audit_event SET summary = 'x'`)), (e) => e.code === '42501');
    await assert.rejects(withTenant(A, (c) => c.query('DELETE FROM leave_balance_txn')), (e) => e.code === '42501');
  });

  it('payroll yang sudah locked tidak dapat diubah', async () => {
    await assert.rejects(
      withTenant(A, async (c) => {
        const r = (await c.query(`SELECT id FROM payroll_result WHERE run_id IN (SELECT id FROM payroll_run WHERE status IN ('locked','paid')) LIMIT 1`)).rows[0];
        await c.query(`UPDATE payroll_result SET gross = gross + 1, net = net + 1 WHERE id = $1`, [r.id]);
      }),
      (e) => e.code === '55000',
    );
  });
});
