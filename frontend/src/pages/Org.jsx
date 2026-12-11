import { useState } from 'react';
import { api, fieldErrors } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Async, Badge, Button, Card, Dialog, EmptyState, Field, Tabs, useQuery, useToast } from '../components/ui.jsx';
import { date } from '../format.js';

function UnitForm({ unit, units, onClose, onDone }) {
  const [f, setF] = useState({ code: unit?.code ?? '', name: unit?.name ?? '', unit_type: unit?.unit_type ?? 'department', parent_id: unit?.parent_id ?? '' });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const fe = fieldErrors(err);
  async function save() {
    setBusy(true); setErr(null);
    const body = { ...f, parent_id: f.parent_id || null };
    try {
      if (unit) await api(`/org/units/${unit.id}`, { method: 'PATCH', body: { name: body.name, unit_type: body.unit_type, parent_id: body.parent_id } });
      else await api('/org/units', { method: 'POST', body });
      onDone(unit ? 'Unit diperbarui' : 'Unit dibuat');
    } catch (e) { setErr(e); } finally { setBusy(false); }
  }
  return (
    <Dialog title={unit ? `Ubah unit ${unit.name}` : 'Tambah unit organisasi'} onClose={onClose} footer={<><Button onClick={onClose}>Batal</Button><Button variant="primary" disabled={busy || !f.name || !f.code} onClick={save}>Simpan</Button></>}>
      {err && <div className="state error" role="alert" style={{ padding: 0 }}><strong>{err.message}</strong></div>}
      <div className="form-grid">
        <Field label="Kode" error={fe.code} hint={unit ? 'Kode tidak bisa diubah' : undefined}>{(p) => <input {...p} className="input" value={f.code} disabled={!!unit} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} />}</Field>
        <Field label="Nama" error={fe.name}>{(p) => <input {...p} className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
        <Field label="Tipe unit" hint="Bebas, misalnya divisi, departemen, tim, proyek">{(p) => <input {...p} className="input" value={f.unit_type} onChange={(e) => setF({ ...f, unit_type: e.target.value })} />}</Field>
        <Field label="Induk unit" hint="Kosongkan untuk unit tingkat atas">{(p) => (
          <select {...p} className="input" value={f.parent_id} onChange={(e) => setF({ ...f, parent_id: e.target.value })}>
            <option value="">Tanpa induk</option>
            {units.filter((u) => u.is_active && u.id !== unit?.id).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        )}</Field>
      </div>
    </Dialog>
  );
}

function SimpleForm({ title, fields, initial, onSave, onClose }) {
  const [f, setF] = useState(initial);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const fe = fieldErrors(err);
  async function save() { setBusy(true); setErr(null); try { await onSave(f); } catch (e) { setErr(e); } finally { setBusy(false); } }
  return (
    <Dialog title={title} onClose={onClose} footer={<><Button onClick={onClose}>Batal</Button><Button variant="primary" disabled={busy} onClick={save}>Simpan</Button></>}>
      {err && <div className="state error" role="alert" style={{ padding: 0 }}><strong>{err.message}</strong></div>}
      <div className="form-grid">
        {fields.map(({ key, label, type = 'text', hint, wide, disabled }) => (
          <div key={key} className={wide ? 'wide' : ''}>
            <Field label={label} hint={hint} error={fe[key]}>{(p) => <input {...p} className="input" type={type} step={type === 'number' ? 'any' : undefined} disabled={disabled} value={f[key] ?? ''} onChange={(e) => setF({ ...f, [key]: e.target.value })} />}</Field>
          </div>
        ))}
      </div>
    </Dialog>
  );
}

export default function Org() {
  const auth = useAuth();
  const manage = auth.can('org.manage');
  const [tab, setTab] = useState('units');
  const [dlg, setDlg] = useState(null);
  const units = useQuery(() => api('/org/units'), []);
  const locs = useQuery(() => api('/org/locations'), []);
  const poss = useQuery(() => api('/org/positions'), []);
  const [toast, toastNode] = useToast();
  const done = (m) => { setDlg(null); toast(m); units.reload(); locs.reload(); poss.reload(); };

  const toggle = async (path, row, label) => {
    try { await api(`${path}/${row.id}`, { method: 'PATCH', body: { is_active: !row.is_active } }); done(`${label} ${row.is_active ? 'diarsipkan' : 'diaktifkan kembali'}`); } catch (e) { toast(e.message, true); }
  };
  const num = (v) => (v === '' || v == null ? null : Number(v));

  return (
    <>
      <div className="page-head">
        <div><h1>Organisasi</h1><p>Unit, lokasi kerja, dan posisi dikelola terpisah. Lokasi bukan bagian wajib dari hierarki unit.</p></div>
        {manage && (
          <Button variant="primary" icon="plus" onClick={() => setDlg({ kind: tab })}>
            {tab === 'units' ? 'Tambah unit' : tab === 'locations' ? 'Tambah lokasi' : 'Tambah posisi'}
          </Button>
        )}
      </div>
      <Card>
        <Tabs label="Bagian organisasi" value={tab} onChange={setTab} tabs={[['units', 'Unit organisasi'], ['locations', 'Lokasi kerja'], ['positions', 'Posisi']]} />
        <div style={{ marginTop: 14 }}>
          {tab === 'units' && (
            <Async q={units} empty={Object.assign((d) => d.length === 0, { render: () => <EmptyState title="Belum ada unit organisasi">Buat unit pertama, misalnya departemen atau divisi.</EmptyState> })}>
              {(rows) => (
                <div className="table-wrap"><table>
                  <caption className="sr-only">Unit organisasi</caption>
                  <thead><tr><th>Kode</th><th>Nama</th><th>Tipe</th><th>Induk</th><th className="r">Karyawan</th><th>Status</th>{manage && <th><span className="sr-only">Aksi</span></th>}</tr></thead>
                  <tbody>{rows.map((u) => (
                    <tr key={u.id}>
                      <td className="num">{u.code}</td><td><strong>{u.name}</strong></td><td>{u.unit_type}</td><td>{u.parent_name ?? '-'}</td>
                      <td className="r num">{u.employee_count}</td>
                      <td>{u.is_active ? <Badge tone="ok">Aktif</Badge> : <Badge tone="mute">Diarsipkan {date(u.valid_to)}</Badge>}</td>
                      {manage && <td style={{ whiteSpace: 'nowrap' }}>
                        <Button size="sm" onClick={() => setDlg({ kind: 'units', row: u })}>Ubah</Button>{' '}
                        <Button size="sm" onClick={() => toggle('/org/units', u, 'Unit')}>{u.is_active ? 'Arsipkan' : 'Aktifkan'}</Button>
                      </td>}
                    </tr>
                  ))}</tbody>
                </table></div>
              )}
            </Async>
          )}
          {tab === 'locations' && (
            <Async q={locs} empty={Object.assign((d) => d.length === 0, { render: () => <EmptyState title="Belum ada lokasi kerja">Lokasi dengan koordinat dan radius dipakai untuk verifikasi GPS absensi.</EmptyState> })}>
              {(rows) => (
                <div className="table-wrap"><table>
                  <caption className="sr-only">Lokasi kerja</caption>
                  <thead><tr><th>Kode</th><th>Nama</th><th>Koordinat</th><th className="r">Radius</th><th>Status</th>{manage && <th><span className="sr-only">Aksi</span></th>}</tr></thead>
                  <tbody>{rows.map((l) => (
                    <tr key={l.id}>
                      <td className="num">{l.code}</td><td><strong>{l.name}</strong></td>
                      <td className="num">{l.latitude != null ? `${l.latitude}, ${l.longitude}` : 'Tanpa verifikasi GPS'}</td>
                      <td className="r num">{l.radius_m ? `${l.radius_m} m` : '-'}</td>
                      <td>{l.is_active ? <Badge tone="ok">Aktif</Badge> : <Badge tone="mute">Nonaktif</Badge>}</td>
                      {manage && <td style={{ whiteSpace: 'nowrap' }}>
                        <Button size="sm" onClick={() => setDlg({ kind: 'locations', row: l })}>Ubah</Button>{' '}
                        <Button size="sm" onClick={() => toggle('/org/locations', l, 'Lokasi')}>{l.is_active ? 'Nonaktifkan' : 'Aktifkan'}</Button>
                      </td>}
                    </tr>
                  ))}</tbody>
                </table></div>
              )}
            </Async>
          )}
          {tab === 'positions' && (
            <Async q={poss} empty={Object.assign((d) => d.length === 0, { render: () => <EmptyState title="Belum ada posisi">Posisi adalah jabatan, bukan orang. Satu posisi dapat dipakai lintas unit.</EmptyState> })}>
              {(rows) => (
                <div className="table-wrap"><table>
                  <caption className="sr-only">Posisi jabatan</caption>
                  <thead><tr><th>Kode</th><th>Jabatan</th><th>Grade</th><th className="r">Pemegang</th><th>Status</th>{manage && <th><span className="sr-only">Aksi</span></th>}</tr></thead>
                  <tbody>{rows.map((p) => (
                    <tr key={p.id}>
                      <td className="num">{p.code}</td><td><strong>{p.title}</strong></td><td>{p.grade ?? '-'}</td>
                      <td className="r num">{p.holders}</td>
                      <td>{p.is_active ? (p.holders === 0 ? <Badge tone="warn">Kosong</Badge> : <Badge tone="ok">Aktif</Badge>) : <Badge tone="mute">Nonaktif</Badge>}</td>
                      {manage && <td style={{ whiteSpace: 'nowrap' }}>
                        <Button size="sm" onClick={() => setDlg({ kind: 'positions', row: p })}>Ubah</Button>{' '}
                        <Button size="sm" onClick={() => toggle('/org/positions', p, 'Posisi')}>{p.is_active ? 'Nonaktifkan' : 'Aktifkan'}</Button>
                      </td>}
                    </tr>
                  ))}</tbody>
                </table></div>
              )}
            </Async>
          )}
        </div>
      </Card>

      {dlg?.kind === 'units' && <UnitForm unit={dlg.row} units={units.data ?? []} onClose={() => setDlg(null)} onDone={done} />}
      {dlg?.kind === 'locations' && (
        <SimpleForm title={dlg.row ? `Ubah lokasi ${dlg.row.name}` : 'Tambah lokasi kerja'} onClose={() => setDlg(null)}
          initial={dlg.row ? { ...dlg.row, address: dlg.row.address?.text ?? '' } : { code: '', name: '', address: '', latitude: '', longitude: '', radius_m: '' }}
          fields={[{ key: 'code', label: 'Kode', disabled: !!dlg.row }, { key: 'name', label: 'Nama' }, { key: 'address', label: 'Alamat', wide: true },
            { key: 'latitude', label: 'Latitude', type: 'number', hint: 'Isi bersama longitude dan radius untuk verifikasi GPS' }, { key: 'longitude', label: 'Longitude', type: 'number' },
            { key: 'radius_m', label: 'Radius (meter)', type: 'number' }]}
          onSave={async (f) => {
            const body = { name: f.name, address: f.address || undefined, latitude: num(f.latitude), longitude: num(f.longitude), radius_m: num(f.radius_m) };
            if (dlg.row) await api(`/org/locations/${dlg.row.id}`, { method: 'PATCH', body }); else await api('/org/locations', { method: 'POST', body: { ...body, code: f.code } });
            done(dlg.row ? 'Lokasi diperbarui' : 'Lokasi dibuat');
          }} />
      )}
      {dlg?.kind === 'positions' && (
        <SimpleForm title={dlg.row ? `Ubah posisi ${dlg.row.title}` : 'Tambah posisi'} onClose={() => setDlg(null)}
          initial={dlg.row ?? { code: '', title: '', grade: '' }}
          fields={[{ key: 'code', label: 'Kode', disabled: !!dlg.row }, { key: 'title', label: 'Nama jabatan' }, { key: 'grade', label: 'Grade' }]}
          onSave={async (f) => {
            const body = { title: f.title, grade: f.grade || null };
            if (dlg.row) await api(`/org/positions/${dlg.row.id}`, { method: 'PATCH', body }); else await api('/org/positions', { method: 'POST', body: { ...body, code: f.code } });
            done(dlg.row ? 'Posisi diperbarui' : 'Posisi dibuat');
          }} />
      )}
      {toastNode}
    </>
  );
}
