import { useEffect, useState } from 'react';
import { api, fieldErrors } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Async, Badge, Button, Card, EmptyState, Field, Pager, Tabs, useQuery, useToast } from '../components/ui.jsx';
import { dateTime } from '../format.js';

function Company({ data, onSaved }) {
  const t = data.tenant;
  const [f, setF] = useState({ display_name: t.display_name, timezone: t.timezone, locale: t.locale, retention_days: t.retention_days });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [toast, toastNode] = useToast();
  const fe = fieldErrors(err);
  useEffect(() => { setF({ display_name: t.display_name, timezone: t.timezone, locale: t.locale, retention_days: t.retention_days }); }, [t]);
  async function save(e) {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await api('/settings', { method: 'PATCH', body: { ...f, retention_days: Number(f.retention_days) } }); toast('Pengaturan disimpan'); onSaved(); } catch (x) { setErr(x); toast(x.message, true); } finally { setBusy(false); }
  }
  const s = data.subscription;
  return (
    <div className="grid-2">
      <Card title="Profil perusahaan">
        <form onSubmit={save} className="form-grid" noValidate>
          <div className="wide"><Field label="Nama perusahaan (legal)" hint="Nama legal tidak dapat diubah dari sini">{(p) => <input {...p} className="input" value={t.legal_name} disabled />}</Field></div>
          <div className="wide"><Field label="Nama tampilan" error={fe.display_name}>{(p) => <input {...p} className="input" value={f.display_name} onChange={(e) => setF({ ...f, display_name: e.target.value })} />}</Field></div>
          <Field label="Zona waktu" hint="Format IANA, mis. Asia/Jakarta. Menentukan tanggal kerja absensi." error={fe.timezone}>{(p) => <input {...p} className="input" value={f.timezone} onChange={(e) => setF({ ...f, timezone: e.target.value })} />}</Field>
          <Field label="Locale" error={fe.locale}>{(p) => <input {...p} className="input" value={f.locale} onChange={(e) => setF({ ...f, locale: e.target.value })} />}</Field>
          <Field label="Retensi data (hari)" hint="Dasar kebijakan penghapusan foto dan data sensitif. Minimal 30." error={fe.retention_days}>{(p) => <input {...p} className="input" inputMode="numeric" value={f.retention_days} onChange={(e) => setF({ ...f, retention_days: e.target.value })} />}</Field>
          <Field label="Mata uang" hint="Satu mata uang per run payroll">{(p) => <input {...p} className="input" value={t.currency_code} disabled />}</Field>
          <div className="wide"><Button variant="primary" type="submit" disabled={busy}>{busy ? 'Menyimpan...' : 'Simpan pengaturan'}</Button></div>
        </form>
      </Card>
      <Card title="Langganan">
        {s ? (
          <dl className="kv">
            <div><dt>Paket</dt><dd>{s.plan_name}</dd></div>
            <div><dt>Status</dt><dd><Badge tone={s.status === 'active' ? 'ok' : 'warn'}>{s.status}</Badge></dd></div>
            <div><dt>Siklus tagihan</dt><dd>{s.billing_cycle}</dd></div>
            <div><dt>Mulai</dt><dd>{dateTime(s.starts_at)}</dd></div>
            <div><dt>Fitur payroll</dt><dd>{s.entitlements.payroll ? 'Termasuk' : 'Tidak termasuk'}</dd></div>
            <div><dt>Batas karyawan</dt><dd className="num">{s.entitlements.max_employees}</dd></div>
          </dl>
        ) : <EmptyState title="Belum ada langganan" />}
        <p className="muted" style={{ marginTop: 14, fontSize: 12 }}>Pemeriksaan fitur dan batas dilakukan di server pada setiap permintaan, bukan hanya dengan menyembunyikan menu.</p>
      </Card>
      {toastNode}
    </div>
  );
}

function Users({ users }) {
  return users.length === 0 ? <EmptyState title="Belum ada pengguna" /> : (
    <div className="table-wrap"><table>
      <caption className="sr-only">Pengguna</caption>
      <thead><tr><th>Nama</th><th>Email</th><th>Peran</th><th>Status</th><th>Login terakhir</th></tr></thead>
      <tbody>{users.map((u) => (
        <tr key={u.id}><td><strong>{u.full_name}</strong></td><td>{u.email}</td><td>{u.roles.join(', ') || '-'}</td>
          <td><Badge tone={u.status === 'active' ? 'ok' : 'mute'}>{u.status}</Badge></td><td className="num">{u.last_login_at ? dateTime(u.last_login_at) : 'Belum pernah'}</td></tr>
      ))}</tbody>
    </table></div>
  );
}

function Audit() {
  const [page, setPage] = useState(1);
  const q = useQuery(() => api('/settings/audit', { query: { page, limit: 25 } }), [page]);
  return (
    <Async q={q} empty={Object.assign((d) => d.rows.length === 0, { render: () => <EmptyState title="Belum ada catatan audit">Perubahan data penting akan tercatat di sini.</EmptyState> })}>
      {(d) => (
        <>
          <div className="table-wrap"><table>
            <caption className="sr-only">Audit trail</caption>
            <thead><tr><th>Waktu</th><th>Pelaku</th><th>Tindakan</th><th>Ringkasan</th></tr></thead>
            <tbody>{d.rows.map((r) => <tr key={r.id}><td className="num" style={{ whiteSpace: 'nowrap' }}>{dateTime(r.occurred_at)}</td><td>{r.actor ?? 'Sistem'}</td><td><code>{r.action}</code></td><td>{r.summary ?? '-'}</td></tr>)}</tbody>
          </table></div>
          <Pager page={d.page} limit={d.limit} total={d.total} onPage={setPage} />
        </>
      )}
    </Async>
  );
}

export default function Settings() {
  const auth = useAuth();
  const manage = auth.can('settings.manage');
  const tabs = [...(manage ? [['company', 'Perusahaan'], ['users', 'Pengguna']] : []), ...(auth.can('audit.read') ? [['audit', 'Audit trail']] : [])];
  const [tab, setTab] = useState(tabs[0][0]);
  const q = useQuery(() => (manage ? api('/settings') : Promise.resolve(null)), [manage]);
  return (
    <>
      <div className="page-head"><div><h1>Pengaturan</h1><p>Perusahaan, pengguna, dan jejak audit.</p></div></div>
      <Tabs label="Bagian pengaturan" value={tab} onChange={setTab} tabs={tabs} />
      {tab === 'company' && <Async q={q}>{(d) => <Company data={d} onSaved={q.reload} />}</Async>}
      {tab === 'users' && <Card title="Pengguna"><Async q={q}>{(d) => <Users users={d.users} />}</Async></Card>}
      {tab === 'audit' && <Card title="Audit trail" sub="Catatan append-only: tidak dapat diubah atau dihapus dari aplikasi."><Audit /></Card>}
    </>
  );
}
