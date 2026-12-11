import { useState } from 'react';
import { api, fieldErrors } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Async, Avatar, Button, Card, Dialog, EmptyState, Field, Pager, StatusBadge, Tabs, useQuery, useToast } from '../components/ui.jsx';
import { date, isoToday, STATUS } from '../format.js';

function RequestForm({ types, balances, onClose, onDone }) {
  const [f, setF] = useState({ leave_type_id: types[0]?.id ?? '', start_date: isoToday(), end_date: isoToday(), reason: '' });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const fe = fieldErrors(err);
  const bal = balances.find((b) => b.leave_type_id === f.leave_type_id);
  async function save() {
    setBusy(true); setErr(null);
    try { await api('/leave/requests', { method: 'POST', body: { ...f, reason: f.reason || undefined } }); onDone('Pengajuan cuti terkirim'); } catch (e) { setErr(e); } finally { setBusy(false); }
  }
  return (
    <Dialog title="Ajukan cuti" onClose={onClose} footer={<><Button onClick={onClose}>Batal</Button><Button variant="primary" disabled={busy || !f.leave_type_id} onClick={save}>{busy ? 'Mengirim...' : 'Kirim pengajuan'}</Button></>}>
      {err && <div className="state error" role="alert" style={{ padding: 0 }}><strong>{err.message}</strong></div>}
      <div className="form-grid">
        <div className="wide"><Field label="Jenis cuti" hint={bal ? `Saldo Anda: ${Number(bal.balance)} hari` : 'Jenis ini tidak memotong saldo'}>{(p) => (
          <select {...p} className="input" value={f.leave_type_id} onChange={(e) => setF({ ...f, leave_type_id: e.target.value })}>{types.map((t) => <option key={t.id} value={t.id}>{t.name}{t.paid_flag ? '' : ' (tanpa gaji)'}</option>)}</select>
        )}</Field></div>
        <Field label="Mulai" error={fe.start_date}>{(p) => <input {...p} className="input" type="date" value={f.start_date} onChange={(e) => setF({ ...f, start_date: e.target.value, end_date: e.target.value > f.end_date ? e.target.value : f.end_date })} />}</Field>
        <Field label="Sampai" error={fe.end_date} hint="Hanya hari kerja (Senin-Jumat) yang dihitung">{(p) => <input {...p} className="input" type="date" min={f.start_date} value={f.end_date} onChange={(e) => setF({ ...f, end_date: e.target.value })} />}</Field>
        <div className="wide"><Field label="Alasan (opsional)">{(p) => <textarea {...p} className="input" maxLength={500} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} />}</Field></div>
      </div>
    </Dialog>
  );
}

export default function Leave() {
  const auth = useAuth();
  const tabs = [['mine', 'Pengajuan saya'], ...(auth.can('leave.approve') ? [['to_decide', 'Perlu keputusan']] : []), ...(auth.can('leave.read.all') ? [['all', 'Semua pengajuan']] : [])];
  const [tab, setTab] = useState(auth.user.employeeId ? 'mine' : tabs[0][0]);
  const [page, setPage] = useState(1);
  const [form, setForm] = useState(false);
  const [rej, setRej] = useState(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(null);
  const [toast, toastNode] = useToast();
  const linked = !!auth.user.employeeId;
  const types = useQuery(() => api('/leave/types'), []);
  const balances = useQuery(() => (linked ? api('/leave/balances') : Promise.resolve([])), [linked]);
  const q = useQuery(() => api('/leave/requests', { query: { scope: tab, page, limit: 15 } }), [tab, page]);
  const refresh = () => { q.reload(); balances.reload(); };

  async function act(fn, ok) {
    try { await fn(); toast(ok); setRej(null); setReason(''); refresh(); } catch (e) { toast(e.message, true); } finally { setBusy(null); }
  }
  const decide = (r, decision, comment) => { setBusy(r.id); return act(() => api(`/leave/requests/${r.id}/decision`, { method: 'POST', body: { decision, comment }, headers: { 'Idempotency-Key': crypto.randomUUID() } }), decision === 'approve' ? 'Cuti disetujui' : 'Cuti ditolak'); };
  const cancel = (r) => { setBusy(r.id); return act(() => api(`/leave/requests/${r.id}/cancel`, { method: 'POST' }), 'Pengajuan dibatalkan'); };

  return (
    <>
      <div className="page-head">
        <div><h1>Cuti</h1><p>Saldo dihitung dari buku besar transaksi, bukan angka yang diedit langsung.</p></div>
        {linked && <Button variant="primary" icon="plus" disabled={!types.data} onClick={() => setForm(true)}>Ajukan cuti</Button>}
      </div>

      {linked && (
        <Card title="Saldo cuti saya">
          <Async q={balances} rows={1} empty={Object.assign((d) => d.length === 0, { render: () => <EmptyState title="Tidak ada jenis cuti dengan saldo">Jenis cuti Anda tidak memotong saldo.</EmptyState> })}>
            {(rows) => <div className="stats" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>{rows.map((b) => <div key={b.leave_type_id}><div className="stat-label">{b.name}</div><div className="stat-value num">{Number(b.balance)} <span style={{ fontSize: 14 }} className="muted">hari</span></div></div>)}</div>}
          </Async>
        </Card>
      )}

      <Card>
        <Tabs label="Daftar pengajuan" value={tab} onChange={(t) => { setPage(1); setTab(t); }} tabs={tabs} />
        <div style={{ marginTop: 14 }}>
          <Async q={q} empty={Object.assign((d) => d.rows.length === 0, { render: () => <EmptyState title={tab === 'to_decide' ? 'Tidak ada pengajuan yang menunggu' : 'Belum ada pengajuan cuti'}>{tab === 'mine' ? 'Gunakan tombol Ajukan cuti untuk membuat pengajuan pertama.' : 'Pengajuan baru akan muncul di sini.'}</EmptyState> })}>
            {(d) => (
              <>
                <div className="table-wrap"><table>
                  <caption className="sr-only">Pengajuan cuti</caption>
                  <thead><tr>{tab !== 'mine' && <th>Karyawan</th>}<th>Jenis</th><th>Tanggal</th><th className="r">Hari</th><th>Status</th><th><span className="sr-only">Aksi</span></th></tr></thead>
                  <tbody>{d.rows.map((r) => (
                    <tr key={r.id}>
                      {tab !== 'mine' && <td><div className="cell-person"><Avatar name={r.legal_name} /><div><strong>{r.legal_name}</strong><span>{r.position_title ?? r.employee_no}</span></div></div></td>}
                      <td>{r.leave_type_name}{r.reason && <div className="muted" style={{ fontSize: 12 }}>{r.reason}</div>}</td>
                      <td className="num">{date(r.start_date)}{r.end_date !== r.start_date ? ` - ${date(r.end_date)}` : ''}</td>
                      <td className="r num">{Number(r.quantity)}</td>
                      <td><StatusBadge map={STATUS.leave} value={r.status} /></td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {r.can_decide && (<>
                          <Button size="sm" variant="primary" disabled={busy === r.id} onClick={() => decide(r, 'approve')}>Setujui</Button>{' '}
                          <Button size="sm" disabled={busy === r.id} onClick={() => { setRej(r); setReason(''); }}>Tolak</Button>{' '}
                        </>)}
                        {['pending', 'approved'].includes(r.status) && (r.employee_id === auth.user.employeeId || auth.can('leave.approve')) && (
                          <Button size="sm" disabled={busy === r.id} onClick={() => cancel(r)}>Batalkan</Button>
                        )}
                      </td>
                    </tr>
                  ))}</tbody>
                </table></div>
                <Pager page={d.page} limit={d.limit} total={d.total} onPage={setPage} />
              </>
            )}
          </Async>
        </div>
      </Card>

      {form && types.data && <RequestForm types={types.data} balances={balances.data ?? []} onClose={() => setForm(false)} onDone={(m) => { setForm(false); toast(m); refresh(); }} />}
      {rej && (
        <Dialog title={`Tolak cuti ${rej.legal_name}`} onClose={() => setRej(null)} footer={<><Button onClick={() => setRej(null)}>Batal</Button><Button variant="danger" disabled={reason.trim().length < 2 || busy === rej.id} onClick={() => decide(rej, 'reject', reason.trim())}>Tolak cuti</Button></>}>
          <div className="field"><label htmlFor="rj2">Alasan penolakan</label><textarea id="rj2" className="input" value={reason} onChange={(e) => setReason(e.target.value)} /><span className="hint">Terlihat oleh karyawan dan tercatat di audit trail.</span></div>
        </Dialog>
      )}
      {toastNode}
    </>
  );
}
