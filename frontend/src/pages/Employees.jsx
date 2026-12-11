import { useState } from 'react';
import { api, fieldErrors } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Async, Avatar, Button, Card, Dialog, EmptyState, Field, Pager, StatusBadge, useQuery, useToast } from '../components/ui.jsx';
import { date, isoToday, money, STATUS } from '../format.js';

function useLookups() {
  return useQuery(async () => {
    const [units, positions, locations, managers] = await Promise.all([
      api('/org/units'), api('/org/positions'), api('/org/locations'), api('/employees', { query: { status: 'active', limit: 100 } }),
    ]);
    return { units: units.filter((u) => u.is_active), positions: positions.filter((p) => p.is_active), locations: locations.filter((l) => l.is_active), managers: managers.rows };
  }, []);
}

const Select = ({ options, value, onChange, empty = 'Tidak dipilih', ...p }) => (
  <select {...p} className="input" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
    <option value="">{empty}</option>
    {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
  </select>
);

function NewEmployee({ lookups, onClose, onDone }) {
  const auth = useAuth();
  const [f, setF] = useState({ legal_name: '', email: '', phone: '', hired_at: isoToday(), employment_type: 'permanent', org_unit_id: null, position_id: null, work_location_id: null, manager_employee_id: null, base_salary: '' });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const fe = fieldErrors(err);
  const set = (k) => (v) => setF((s) => ({ ...s, [k]: v }));

  async function save() {
    setBusy(true); setErr(null);
    const body = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== '' && v != null));
    try { await api('/employees', { method: 'POST', body }); onDone('Karyawan ditambahkan'); } catch (e) { setErr(e); } finally { setBusy(false); }
  }
  return (
    <Dialog title="Tambah karyawan" onClose={onClose} footer={<><Button onClick={onClose}>Batal</Button><Button variant="primary" disabled={busy || f.legal_name.trim().length < 2} onClick={save}>{busy ? 'Menyimpan...' : 'Simpan karyawan'}</Button></>}>
      {err && <div className="state error" role="alert" style={{ padding: 0 }}><strong>{err.message}</strong></div>}
      <div className="form-grid">
        <div className="wide"><Field label="Nama lengkap" error={fe.legal_name}>{(p) => <input {...p} className="input" value={f.legal_name} onChange={(e) => set('legal_name')(e.target.value)} />}</Field></div>
        <Field label="Email" error={fe.email}>{(p) => <input {...p} className="input" type="email" value={f.email} onChange={(e) => set('email')(e.target.value)} />}</Field>
        <Field label="Telepon">{(p) => <input {...p} className="input" value={f.phone} onChange={(e) => set('phone')(e.target.value)} />}</Field>
        <Field label="Tanggal mulai kerja" error={fe.hired_at}>{(p) => <input {...p} className="input" type="date" value={f.hired_at} onChange={(e) => set('hired_at')(e.target.value)} />}</Field>
        <Field label="Jenis hubungan kerja">{(p) => (
          <select {...p} className="input" value={f.employment_type} onChange={(e) => set('employment_type')(e.target.value)}>
            {[['permanent', 'Tetap'], ['contract', 'Kontrak'], ['probation', 'Masa percobaan'], ['intern', 'Magang'], ['part_time', 'Paruh waktu']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        )}</Field>
        <Field label="Unit organisasi">{(p) => <Select {...p} options={lookups.units.map((u) => [u.id, u.name])} value={f.org_unit_id} onChange={set('org_unit_id')} />}</Field>
        <Field label="Posisi">{(p) => <Select {...p} options={lookups.positions.map((x) => [x.id, x.title])} value={f.position_id} onChange={set('position_id')} />}</Field>
        <Field label="Lokasi kerja">{(p) => <Select {...p} options={lookups.locations.map((x) => [x.id, x.name])} value={f.work_location_id} onChange={set('work_location_id')} />}</Field>
        <Field label="Manager">{(p) => <Select {...p} options={lookups.managers.map((x) => [x.id, `${x.legal_name} (${x.employee_no})`])} value={f.manager_employee_id} onChange={set('manager_employee_id')} />}</Field>
        {auth.can('compensation.write') && (
          <div className="wide"><Field label="Gaji pokok per bulan (IDR)" hint="Angka saja, tanpa titik atau koma. Boleh dikosongkan dan diisi nanti." error={fe.base_salary}>{(p) => <input {...p} className="input" inputMode="numeric" value={f.base_salary} onChange={(e) => set('base_salary')(e.target.value.replace(/[^\d]/g, ''))} />}</Field></div>
        )}
      </div>
    </Dialog>
  );
}

function ChangeAssignment({ emp, lookups, onClose, onDone }) {
  const cur = emp.assignments.find((a) => !a.valid_to && a.is_primary) || {};
  const [f, setF] = useState({ org_unit_id: cur.org_unit_id ?? null, position_id: cur.position_id ?? null, work_location_id: cur.work_location_id ?? null, manager_employee_id: cur.manager_employee_id ?? null, valid_from: isoToday(), reason: '' });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (v) => setF((s) => ({ ...s, [k]: v }));
  async function save() {
    setBusy(true); setErr(null);
    try { await api(`/employees/${emp.id}/assignments`, { method: 'POST', body: { ...f, reason: f.reason || undefined } }); onDone('Penempatan diperbarui'); } catch (e) { setErr(e); } finally { setBusy(false); }
  }
  return (
    <Dialog title={`Ubah penempatan ${emp.legal_name}`} onClose={onClose} footer={<><Button onClick={onClose}>Batal</Button><Button variant="primary" disabled={busy} onClick={save}>Simpan perubahan</Button></>}>
      {err && <div className="state error" role="alert" style={{ padding: 0 }}><strong>{err.message}</strong></div>}
      <p className="muted">Riwayat penempatan lama tetap tersimpan. Perubahan berlaku mulai tanggal efektif.</p>
      <div className="form-grid">
        <Field label="Unit organisasi">{(p) => <Select {...p} options={lookups.units.map((u) => [u.id, u.name])} value={f.org_unit_id} onChange={set('org_unit_id')} />}</Field>
        <Field label="Posisi">{(p) => <Select {...p} options={lookups.positions.map((x) => [x.id, x.title])} value={f.position_id} onChange={set('position_id')} />}</Field>
        <Field label="Lokasi kerja">{(p) => <Select {...p} options={lookups.locations.map((x) => [x.id, x.name])} value={f.work_location_id} onChange={set('work_location_id')} />}</Field>
        <Field label="Manager">{(p) => <Select {...p} options={lookups.managers.filter((m) => m.id !== emp.id).map((x) => [x.id, x.legal_name])} value={f.manager_employee_id} onChange={set('manager_employee_id')} />}</Field>
        <Field label="Berlaku mulai">{(p) => <input {...p} className="input" type="date" value={f.valid_from} onChange={(e) => set('valid_from')(e.target.value)} />}</Field>
        <Field label="Alasan perubahan">{(p) => <input {...p} className="input" value={f.reason} onChange={(e) => set('reason')(e.target.value)} placeholder="Promosi, mutasi, restrukturisasi" />}</Field>
      </div>
    </Dialog>
  );
}

function ChangeSalary({ emp, onClose, onDone }) {
  const [f, setF] = useState({ base_salary: '', valid_from: isoToday(), reason: '' });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true); setErr(null);
    try { await api(`/employees/${emp.id}/compensation`, { method: 'POST', body: { ...f, reason: f.reason || undefined } }); onDone('Gaji diperbarui'); } catch (e) { setErr(e); } finally { setBusy(false); }
  }
  return (
    <Dialog title={`Ubah gaji ${emp.legal_name}`} onClose={onClose} footer={<><Button onClick={onClose}>Batal</Button><Button variant="primary" disabled={busy || !f.base_salary} onClick={save}>Simpan gaji</Button></>}>
      {err && <div className="state error" role="alert" style={{ padding: 0 }}><strong>{err.message}</strong></div>}
      <div className="form-grid">
        <Field label="Gaji pokok baru per bulan (IDR)">{(p) => <input {...p} className="input" inputMode="numeric" value={f.base_salary} onChange={(e) => setF({ ...f, base_salary: e.target.value.replace(/[^\d]/g, '') })} />}</Field>
        <Field label="Berlaku mulai">{(p) => <input {...p} className="input" type="date" value={f.valid_from} onChange={(e) => setF({ ...f, valid_from: e.target.value })} />}</Field>
        <div className="wide"><Field label="Alasan">{(p) => <input {...p} className="input" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} />}</Field></div>
      </div>
    </Dialog>
  );
}

function Terminate({ emp, onClose, onDone }) {
  const [f, setF] = useState({ end_date: isoToday(), reason: '' });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true); setErr(null);
    try { await api(`/employees/${emp.id}/terminate`, { method: 'POST', body: f }); onDone('Hubungan kerja diakhiri'); } catch (e) { setErr(e); } finally { setBusy(false); }
  }
  return (
    <Dialog title={`Akhiri hubungan kerja ${emp.legal_name}`} onClose={onClose} footer={<><Button onClick={onClose}>Batal</Button><Button variant="danger" disabled={busy || f.reason.trim().length < 2} onClick={save}>Akhiri hubungan kerja</Button></>}>
      {err && <div className="state error" role="alert" style={{ padding: 0 }}><strong>{err.message}</strong></div>}
      <p className="muted">Data karyawan, absensi, payroll, dan riwayat persetujuan tetap tersimpan. Nomor karyawan tidak dipakai ulang.</p>
      <div className="form-grid">
        <Field label="Tanggal terakhir bekerja">{(p) => <input {...p} className="input" type="date" value={f.end_date} onChange={(e) => setF({ ...f, end_date: e.target.value })} />}</Field>
        <Field label="Alasan">{(p) => <input {...p} className="input" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="Mengundurkan diri, kontrak berakhir" />}</Field>
      </div>
    </Dialog>
  );
}

function Detail({ id, lookups, onClose, onChanged }) {
  const auth = useAuth();
  const q = useQuery(() => api(`/employees/${id}`), [id]);
  const [sub, setSub] = useState(null);
  const e = q.data;
  const done = (msg) => { setSub(null); q.reload(); onChanged(msg); };
  const cur = e?.assignments.find((a) => !a.valid_to && a.is_primary);
  const comp = e?.compensation?.find((c) => !c.valid_to);
  return (
    <>
      <Dialog wide title="Detail karyawan" onClose={onClose} footer={e && e.status !== 'terminated' && auth.can('employee.write') ? (
        <>
          <Button onClick={() => setSub('assign')}>Ubah penempatan</Button>
          {auth.can('compensation.write') && <Button onClick={() => setSub('salary')}>Ubah gaji</Button>}
          <Button variant="danger" onClick={() => setSub('term')}>Akhiri hubungan kerja</Button>
        </>
      ) : null}>
        <Async q={q}>
          {(d) => (
            <>
              <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
                <Avatar name={d.legal_name} size="lg" />
                <div><h2 style={{ fontSize: 18 }}>{d.legal_name}</h2><p className="muted">{d.employee_no}{cur?.position_title ? ` · ${cur.position_title}` : ''}</p><StatusBadge map={STATUS.employee} value={d.status} /></div>
              </div>
              <dl className="kv">
                <div><dt>Unit</dt><dd>{cur?.unit_name ?? '-'}</dd></div>
                <div><dt>Manager</dt><dd>{cur?.manager_name ?? '-'}</dd></div>
                <div><dt>Lokasi kerja</dt><dd>{cur?.location_name ?? '-'}</dd></div>
                <div><dt>Mulai bekerja</dt><dd>{date(d.hired_at)}</dd></div>
                <div><dt>Email</dt><dd>{d.email ?? '-'}</dd></div>
                <div><dt>Telepon</dt><dd>{d.phone ?? '-'}</dd></div>
                {d.compensation && <div><dt>Gaji pokok saat ini</dt><dd className="num">{comp ? money(comp.base_salary) : '-'}</dd></div>}
              </dl>
              {d.leaveBalances.length > 0 && (
                <div><h3 style={{ marginBottom: 6 }}>Saldo cuti</h3>
                  <div className="toolbar">{d.leaveBalances.map((b) => <span className="badge" key={b.leave_type_id}>{b.name}: {Number(b.balance)} hari</span>)}</div></div>
              )}
              <div><h3 style={{ marginBottom: 6 }}>Riwayat penempatan</h3>
                <div className="table-wrap"><table>
                  <thead><tr><th>Berlaku</th><th>Unit</th><th>Posisi</th><th>Manager</th></tr></thead>
                  <tbody>{d.assignments.map((a) => <tr key={a.id}><td className="num">{date(a.valid_from)} - {a.valid_to ? date(a.valid_to) : 'sekarang'}</td><td>{a.unit_name ?? '-'}</td><td>{a.position_title ?? '-'}</td><td>{a.manager_name ?? '-'}</td></tr>)}</tbody>
                </table></div>
              </div>
              {d.compensation && (
                <div><h3 style={{ marginBottom: 6 }}>Riwayat gaji</h3>
                  <div className="table-wrap"><table>
                    <thead><tr><th>Berlaku</th><th className="r">Gaji pokok</th></tr></thead>
                    <tbody>{d.compensation.map((c) => <tr key={c.id}><td className="num">{date(c.valid_from)} - {c.valid_to ? date(c.valid_to) : 'sekarang'}</td><td className="r num">{money(c.base_salary)}</td></tr>)}</tbody>
                  </table></div>
                  <p className="muted" style={{ marginTop: 6, fontSize: 12 }}>Akses ke data gaji dicatat di audit trail.</p>
                </div>
              )}
            </>
          )}
        </Async>
      </Dialog>
      {sub === 'assign' && e && <ChangeAssignment emp={e} lookups={lookups} onClose={() => setSub(null)} onDone={done} />}
      {sub === 'salary' && e && <ChangeSalary emp={e} onClose={() => setSub(null)} onDone={done} />}
      {sub === 'term' && e && <Terminate emp={e} onClose={() => setSub(null)} onDone={done} />}
    </>
  );
}

export default function Employees() {
  const auth = useAuth();
  const [filters, setFilters] = useState({ search: '', status: '', unit_id: '' });
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState(null);
  const lookups = useLookups();
  const q = useQuery(() => api('/employees', { query: { ...filters, page, limit: 15 } }), [filters, page]);
  const [toast, toastNode] = useToast();
  const setF = (k) => (e) => { setPage(1); setFilters((s) => ({ ...s, [k]: e.target.value })); };

  return (
    <>
      <div className="page-head">
        <div><h1>Karyawan</h1><p>Data karyawan, penempatan, dan riwayat kerja.</p></div>
        {auth.can('employee.write') && <Button variant="primary" icon="plus" disabled={!lookups.data} onClick={() => setCreating(true)}>Tambah karyawan</Button>}
      </div>
      <Card>
        <div className="toolbar" style={{ marginBottom: 14 }} role="search">
          <input className="input search" type="search" aria-label="Cari karyawan" placeholder="Cari nama, nomor, atau email" value={filters.search} onChange={setF('search')} />
          <select className="input" aria-label="Filter status" value={filters.status} onChange={setF('status')}>
            <option value="">Semua status</option>
            {Object.entries(STATUS.employee).map(([v, [l]]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <select className="input" aria-label="Filter unit" value={filters.unit_id} onChange={setF('unit_id')}>
            <option value="">Semua unit</option>
            {lookups.data?.units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </div>
        <Async q={q} empty={Object.assign((d) => d.rows.length === 0, { render: () => <EmptyState title="Tidak ada karyawan yang cocok">Ubah kata kunci atau filter, atau tambahkan karyawan baru.</EmptyState> })}>
          {(d) => (
            <>
              <div className="table-wrap"><table>
                <caption className="sr-only">Daftar karyawan</caption>
                <thead><tr><th>Karyawan</th><th>Unit</th><th>Posisi</th><th>Lokasi</th><th>Mulai</th><th>Status</th></tr></thead>
                <tbody>
                  {d.rows.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <div className="cell-person"><Avatar name={r.legal_name} />
                          <div><button type="button" className="link-btn" style={{ minHeight: 24, textAlign: 'left' }} onClick={() => setOpenId(r.id)}>{r.legal_name}</button><span>{r.employee_no}</span></div>
                        </div>
                      </td>
                      <td>{r.unit_name ?? '-'}</td><td>{r.position_title ?? '-'}</td><td>{r.location_name ?? '-'}</td>
                      <td className="num">{date(r.hired_at)}</td><td><StatusBadge map={STATUS.employee} value={r.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
              <Pager page={d.page} limit={d.limit} total={d.total} onPage={setPage} />
            </>
          )}
        </Async>
      </Card>
      {creating && lookups.data && <NewEmployee lookups={lookups.data} onClose={() => setCreating(false)} onDone={(m) => { setCreating(false); toast(m); q.reload(); }} />}
      {openId && lookups.data && <Detail id={openId} lookups={lookups.data} onClose={() => setOpenId(null)} onChanged={(m) => { toast(m); q.reload(); }} />}
      {toastNode}
    </>
  );
}
