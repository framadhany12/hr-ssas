import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Async, Avatar, Badge, Button, Card, Dialog, EmptyState, Pager, StatusBadge, useQuery, useToast } from '../components/ui.jsx';
import { date, STATUS, time } from '../format.js';

function getPosition() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude, accuracy_m: p.coords.accuracy }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 },
    );
  });
}

function PunchCard({ onPunched }) {
  const today = useQuery(() => api('/attendance/today'), []);
  const [now, setNow] = useState(new Date());
  const [busy, setBusy] = useState(false);
  const [toast, toastNode] = useToast();
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 15000); return () => clearInterval(t); }, []);

  async function punch(event_type) {
    setBusy(true);
    try {
      const pos = await getPosition();
      const r = await api('/attendance/punch', { method: 'POST', body: { event_type, device_time: new Date().toISOString(), ...(pos ?? {}) } });
      toast(r.exception ? `Tercatat, tetapi perlu ditinjau: ${r.reasons.join('; ')}` : event_type === 'check_in' ? 'Check-in tercatat' : 'Check-out tercatat', r.exception);
      today.reload(); onPunched();
    } catch (e) { toast(e.message, true); } finally { setBusy(false); }
  }

  const events = today.data?.events ?? [];
  const last = events.filter((e) => e.review_status !== 'rejected').at(-1);
  const next = !last || last.event_type === 'check_out' ? 'check_in' : 'check_out';
  return (
    <Card title="Absen saya" sub="Waktu resmi mengikuti jam server. Lokasi GPS dipakai bila lokasi kerja Anda mengaturnya.">
      <Async q={today} rows={2}>
        {(d) => !d.linked ? (
          <EmptyState title="Akun Anda belum ditautkan ke data karyawan">Minta HR Admin menautkan akun Anda sebelum bisa absen.</EmptyState>
        ) : (
          <>
            <div className="punch">
              <div><div className="clock num" aria-label="Jam sekarang">{now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', hour12: false }).replace('.', ':')}</div><div className="muted">{now.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long' })}</div></div>
              <Button variant="primary" disabled={busy || today.loading} onClick={() => punch(next)}>{busy ? 'Mengambil lokasi...' : next === 'check_in' ? 'Check-in' : 'Check-out'}</Button>
            </div>
            {events.length > 0 && (
              <ul className="list" style={{ marginTop: 12 }}>
                {events.map((e) => (
                  <li key={e.id}>
                    <b className="num" style={{ width: 48 }}>{time(e.occurred_at)}</b>
                    <div className="grow"><strong>{e.event_type === 'check_in' ? 'Masuk' : 'Pulang'}</strong>{e.exception_reason && <span>{e.exception_reason}</span>}</div>
                    {e.verification_status === 'exception' ? <Badge tone={e.review_status === 'accepted' ? 'ok' : e.review_status === 'rejected' ? 'bad' : 'warn'}>{e.review_status === 'accepted' ? 'Diterima' : e.review_status === 'rejected' ? 'Ditolak' : 'Menunggu tinjauan'}</Badge> : <Badge tone="ok">Terverifikasi</Badge>}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </Async>
      {toastNode}
    </Card>
  );
}

function Exceptions({ onChanged }) {
  const q = useQuery(() => api('/attendance/exceptions'), []);
  const [rv, setRv] = useState(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [toast, toastNode] = useToast();
  async function submit(decision) {
    setBusy(true);
    try { await api(`/attendance/events/${rv.id}/review`, { method: 'POST', body: { decision, note } }); toast(decision === 'accepted' ? 'Exception diterima' : 'Exception ditolak'); setRv(null); setNote(''); q.reload(); onChanged(); } catch (e) { toast(e.message, true); } finally { setBusy(false); }
  }
  return (
    <Card title="Exception menunggu tinjauan" sub="Absen di luar radius, akurasi GPS rendah, atau urutan tidak wajar. Tidak pernah otomatis dianggap valid.">
      <Async q={q} empty={Object.assign((d) => d.length === 0, { render: () => <EmptyState title="Tidak ada exception yang menunggu">Semua absen sudah terverifikasi atau sudah ditinjau.</EmptyState> })}>
        {(rows) => (
          <div className="table-wrap"><table>
            <caption className="sr-only">Exception absensi</caption>
            <thead><tr><th>Karyawan</th><th>Waktu</th><th>Jenis</th><th>Alasan</th><th><span className="sr-only">Aksi</span></th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id}>
                <td><div className="cell-person"><Avatar name={r.legal_name} /><div><strong>{r.legal_name}</strong><span>{r.employee_no}</span></div></div></td>
                <td className="num">{date(r.work_date)}, {time(r.occurred_at)}</td>
                <td>{r.event_type === 'check_in' ? 'Masuk' : 'Pulang'}</td><td style={{ minWidth: 220 }}>{r.exception_reason}</td>
                <td><Button size="sm" onClick={() => { setRv(r); setNote(''); }}>Tinjau</Button></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Async>
      {rv && (
        <Dialog title={`Tinjau absen ${rv.legal_name}`} onClose={() => setRv(null)} footer={<><Button variant="danger" disabled={busy || note.trim().length < 2} onClick={() => submit('rejected')}>Tolak</Button><Button variant="primary" disabled={busy || note.trim().length < 2} onClick={() => submit('accepted')}>Terima</Button></>}>
          <p>{rv.exception_reason}</p>
          <div className="field"><label htmlFor="rv-note">Catatan peninjauan</label><textarea id="rv-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} /><span className="hint">Wajib diisi dan tercatat di audit trail.</span></div>
        </Dialog>
      )}
      {toastNode}
    </Card>
  );
}

export default function Attendance() {
  const auth = useAuth();
  const all = auth.can('attendance.read.all');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const q = useQuery(() => api('/attendance', { query: { status, page, limit: 20 } }), [status, page]);
  return (
    <>
      <div className="page-head"><div><h1>Absensi</h1><p>{all ? 'Rekap kehadiran 30 hari terakhir seluruh karyawan.' : 'Riwayat kehadiran Anda 30 hari terakhir.'}</p></div></div>
      <div className={auth.can('attendance.review') ? 'grid-2' : ''}>
        {auth.user.employeeId && <PunchCard onPunched={q.reload} />}
        {auth.can('attendance.review') && <Exceptions onChanged={q.reload} />}
      </div>
      <Card title="Rekap harian" action={
        <select className="input" style={{ width: 'auto', minHeight: 36 }} aria-label="Filter status kehadiran" value={status} onChange={(e) => { setPage(1); setStatus(e.target.value); }}>
          <option value="">Semua status</option>
          {Object.entries(STATUS.attendance).map(([v, [l]]) => <option key={v} value={v}>{l}</option>)}
        </select>}>
        <Async q={q} empty={Object.assign((d) => d.rows.length === 0, { render: () => <EmptyState title="Belum ada data absensi">Rekap muncul setelah ada check-in. Coba ubah filter status.</EmptyState> })}>
          {(d) => (
            <>
              <div className="table-wrap"><table>
                <caption className="sr-only">Rekap absensi harian</caption>
                <thead><tr><th>Tanggal</th>{all && <th>Karyawan</th>}<th>Masuk</th><th>Pulang</th><th className="r">Jam kerja</th><th>Status</th></tr></thead>
                <tbody>{d.rows.map((r) => (
                  <tr key={r.id}>
                    <td className="num">{date(r.work_date)}</td>
                    {all && <td><div className="cell-person"><Avatar name={r.legal_name} /><div><strong>{r.legal_name}</strong><span>{r.employee_no}</span></div></div></td>}
                    <td className="num">{time(r.first_in)}</td><td className="num">{time(r.last_out)}</td>
                    <td className="r num">{r.worked_minutes ? `${Math.floor(r.worked_minutes / 60)}j ${r.worked_minutes % 60}m` : '-'}</td>
                    <td><StatusBadge map={STATUS.attendance} value={r.status} /></td>
                  </tr>
                ))}</tbody>
              </table></div>
              <Pager page={d.page} limit={d.limit} total={d.total} onPage={setPage} />
            </>
          )}
        </Async>
      </Card>
    </>
  );
}
