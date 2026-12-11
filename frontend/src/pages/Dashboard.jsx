import { useEffect, useState } from 'react';
import { Bar, BarChart, Cell, Pie, PieChart, ResponsiveContainer, Sector, Tooltip, XAxis, YAxis } from 'recharts';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import Icon from '../components/Icon.jsx';
import { Async, Avatar, Badge, Button, Card, Dialog, EmptyState, useQuery, useToast } from '../components/ui.jsx';
import { compactMoney, date, money, number, relative, time } from '../format.js';

const COLORS = ['#2563eb', '#f26a3d', '#1e3a8a', '#7fa6f5', '#64748b', '#bfd3fb'];

function Delta({ value, unit = '%', label = 'dibanding bulan lalu', invert }) {
  if (value == null) return <span className="stat-delta flat">Belum ada pembanding</span>;
  const good = invert ? value < 0 : value > 0;
  const cls = value === 0 ? 'flat' : good ? 'up' : 'down';
  return <span className={`stat-delta ${cls}`}>{value > 0 ? '▲' : value < 0 ? '▼' : '■'} {Math.abs(value)}{unit} <span className="muted" style={{ fontWeight: 500 }}>{label}</span></span>;
}

function Stat({ icon, tone, label, value, children }) {
  return (
    <div className="card stat">
      <span className="stat-icon" style={{ background: tone[0], color: tone[1] }}><Icon name={icon} size={24} /></span>
      <div style={{ minWidth: 0 }}>
        <div className="stat-label">{label}</div>
        <div className="stat-value num">{value}</div>
        {children}
      </div>
    </div>
  );
}

/** Animasi grafik hanya bila pengguna tidak meminta gerak dikurangi. Tujuannya menunjukkan data baru masuk, bukan hiasan. */
function useMotionOk() {
  const [ok, setOk] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const m = window.matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => setOk(!m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return ok;
}

const activeSlice = (p) => <Sector {...p} outerRadius={p.outerRadius + 6} />;
const clip = (s, n = 14) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Donat interaktif: arahkan kursor ke irisan atau baris legenda untuk menyorotnya; angka di tengah ikut berubah. */
function Donut({ data, centerTop, centerBottom, format = number }) {
  const motion = useMotionOk();
  const [active, setActive] = useState(null);
  const total = data.reduce((s, d) => s + d.value, 0);
  const cur = active == null ? null : data[active];
  const top = cur ? (format === money ? compactMoney(cur.value) : number(cur.value)) : centerTop;
  const bottom = cur ? clip(cur.name) : centerBottom;
  return (
    <div className="chart-split">
      <div style={{ height: 180 }} role="img" aria-label={`Diagram: ${data.map((d) => `${d.name} ${format(d.value)}`).join(', ')}`}>
        <ResponsiveContainer>
          <PieChart>
            <Pie
              data={data} dataKey="value" innerRadius="62%" outerRadius="92%" paddingAngle={2} stroke="none"
              isAnimationActive={motion} animationDuration={800} animationEasing="ease-out"
              activeIndex={active ?? undefined} activeShape={activeSlice}
              onMouseEnter={(_, i) => setActive(i)} onMouseLeave={() => setActive(null)}
            >
              {data.map((d, i) => <Cell key={d.name} fill={COLORS[i % COLORS.length]} fillOpacity={active == null || active === i ? 1 : 0.35} />)}
            </Pie>
            <text x="50%" y="47%" className="donut-center" fontSize={String(top).length > 7 ? 14 : 20} fontWeight="800" fill="#0f1b3d" dominantBaseline="middle">{top}</text>
            <text x="50%" y="60%" className="donut-center" fontSize="11" fill="#55627e" dominantBaseline="middle">{bottom}</text>
          </PieChart>
        </ResponsiveContainer>
      </div>
      <div className="legend" onMouseLeave={() => setActive(null)}>
        {data.map((d, i) => (
          <div key={d.name} className={active === i ? 'on' : ''} onMouseEnter={() => setActive(i)}><i style={{ background: COLORS[i % COLORS.length] }} /> {d.name}<b className="num">{format(d.value)}{total && format === number ? ` (${Math.round((d.value / total) * 100)}%)` : ''}</b></div>
        ))}
      </div>
    </div>
  );
}

const LIFE = { pre_hire: 'Belum mulai', active: 'Aktif', on_leave: 'Sedang cuti', suspended: 'Ditangguhkan', terminated: 'Berhenti' };
const BREAK = { basic: 'Gaji pokok', allowance: 'Tunjangan', employer: 'Kontribusi perusahaan' };

export default function Dashboard() {
  const auth = useAuth();
  const motion = useMotionOk();
  const q = useQuery(() => api('/dashboard'), []);
  const [toast, toastNode] = useToast();
  const [busy, setBusy] = useState(null);

  const [rejecting, setRejecting] = useState(null);
  const [reason, setReason] = useState('');

  async function decide(item, decision, comment) {
    setBusy(item.id);
    try {
      await api(`/leave/requests/${item.id}/decision`, { method: 'POST', body: { decision, comment }, headers: { 'Idempotency-Key': crypto.randomUUID() } });
      toast(decision === 'approve' ? 'Cuti disetujui' : 'Cuti ditolak');
      setRejecting(null); setReason('');
      q.reload();
    } catch (e) { toast(e.message, true); } finally { setBusy(null); }
  }

  return (
    <>
      <div className="page-head">
        <div><h1>Dashboard</h1><p>Ringkasan karyawan, absensi, dan payroll {auth.user.tenant.name}.</p></div>
      </div>
      <Async q={q} rows={6}>
        {(d) => (
          <>
            <div className="stats">
              <Stat icon="people" tone={['#eaf1ff', '#1d4ed8']} label="Total karyawan" value={number(d.stats.totalEmployees.value)}>
                <Delta value={d.stats.totalEmployees.changePct} label="dibanding 30 hari lalu" />
              </Stat>
              <Stat icon="clock" tone={['#e7f6ec', '#15803d']} label="Tingkat kehadiran (30 hari)" value={d.stats.attendanceRate.value == null ? '-' : `${String(d.stats.attendanceRate.value).replace('.', ',')}%`}>
                <Delta value={d.stats.attendanceRate.changePts} unit=" poin" label="dibanding 30 hari sebelumnya" />
              </Stat>
              <Stat icon="briefcase" tone={['#fff1de', '#a14b08']} label="Posisi kosong" value={number(d.stats.openPositions.value)}>
                <span className="stat-delta flat">Posisi aktif tanpa pemegang</span>
              </Stat>
              {d.stats.payrollThisMonth ? (
                <Stat icon="wallet" tone={['#fdeaea', '#b91c1c']} label={`Payroll periode ${d.stats.payrollThisMonth.period}`} value={compactMoney(d.stats.payrollThisMonth.value)}>
                  <Delta value={d.stats.payrollThisMonth.changePct} label="dibanding periode lalu" />
                </Stat>
              ) : (
                <Stat icon="wallet" tone={['#eef1f7', '#55627e']} label="Payroll" value="-"><span className="stat-delta flat">Belum ada run payroll</span></Stat>
              )}
            </div>

            <div className="grid-3">
              <Card title="Pengajuan cuti" sub={`${d.leaveRequests.pending} menunggu keputusan`} action={<Link to="/leave">Lihat semua</Link>}>
                {d.leaveRequests.items.length === 0 ? (
                  <EmptyState title="Tidak ada pengajuan yang menunggu">Pengajuan baru dari karyawan akan muncul di sini.</EmptyState>
                ) : (
                  <ul className="list">
                    {d.leaveRequests.items.map((l) => (
                      <li key={l.id}>
                        <Avatar name={l.legal_name} />
                        <div className="grow"><strong>{l.legal_name}</strong><span>{l.leave_type}, {date(l.start_date)}{l.end_date !== l.start_date ? ` - ${date(l.end_date)}` : ''}</span></div>
                        {auth.can('leave.approve') && (
                          <>
                            <Button size="sm" variant="icon" aria-label={`Setujui cuti ${l.legal_name}`} disabled={busy === l.id} onClick={() => decide(l, 'approve')}><Icon name="check" size={16} /></Button>
                            <Button size="sm" aria-label={`Tolak cuti ${l.legal_name}`} disabled={busy === l.id} onClick={() => { setRejecting(l); setReason(''); }}>Tolak</Button>
                          </>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </Card>

              <Card title="Karyawan per departemen" sub="Penempatan utama saat ini">
                {d.departments.length === 0 ? <EmptyState title="Belum ada data penempatan" /> : (
                  <Donut data={d.departments} centerTop={number(d.departments.reduce((s, x) => s + x.value, 0))} centerBottom="Karyawan" />
                )}
              </Card>

              <Card title="Status karyawan" sub="Posisi siklus kerja saat ini">
                {d.lifecycle.length === 0 ? <EmptyState title="Belum ada karyawan" /> : (
                  <div className="funnel">
                    {['pre_hire', 'active', 'on_leave', 'suspended', 'terminated'].map((s, i) => {
                      const v = d.lifecycle.find((x) => x.status === s)?.value ?? 0;
                      const max = Math.max(...d.lifecycle.map((x) => x.value), 1);
                      return (
                        <div className="funnel-row" key={s}>
                          <span>{LIFE[s]}</span>
                          <span className="funnel-bar" style={{ width: `${Math.max(2, (v / max) * 100)}%`, animationDelay: `${i * 70}ms`, background: s === 'terminated' ? '#64748b' : COLORS[i === 1 ? 0 : i === 3 ? 1 : 3] }} />
                          <b className="num">{v}</b>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Card>
            </div>

            <div className="grid-3">
              <Card title="Absensi perlu ditinjau" sub={`${d.exceptions.count} event menunggu`} action={auth.can('attendance.review') && <Link to="/attendance">Tinjau</Link>}>
                {d.exceptions.items.length === 0 ? (
                  <EmptyState title="Tidak ada exception">Absen di luar radius atau urutan tidak wajar akan muncul di sini.</EmptyState>
                ) : (
                  <ul className="list">
                    {d.exceptions.items.map((x) => (
                      <li key={x.id}>
                        <Avatar name={x.legal_name} />
                        <div className="grow"><strong>{x.legal_name}</strong><span>{x.exception_reason}</span></div>
                        <Badge tone="warn">{time(x.occurred_at)}</Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>

              <Card title="Absen hari ini" sub="Punch terbaru">
                {d.punches.length === 0 ? <EmptyState title="Belum ada absen hari ini" /> : (
                  <ul className="list">
                    {d.punches.map((p) => (
                      <li key={p.id}>
                        <b className="num" style={{ width: 48 }}>{time(p.occurred_at)}</b>
                        <div className="grow"><strong>{p.legal_name}</strong><span>{p.event_type === 'check_in' ? 'Masuk' : 'Pulang'}</span></div>
                        {p.verification_status === 'exception' && <Badge tone="bad">Exception</Badge>}
                      </li>
                    ))}
                  </ul>
                )}
              </Card>

              <Card title="Aktivitas HR terbaru">
                {d.activities.length === 0 ? <EmptyState title="Belum ada aktivitas">Perubahan data karyawan, cuti, dan payroll tercatat di sini.</EmptyState> : (
                  <ul className="list">
                    {d.activities.map((a) => (
                      <li key={a.id}>
                        <div className="grow"><strong style={{ fontWeight: 600 }}>{a.summary || a.action}</strong><span>{relative(a.occurred_at)}</span></div>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>

            {d.payroll && (
              <div className="grid-2-1">
                <Card title="Ringkasan gaji bersih" sub="Total gaji bersih per periode, 6 periode terakhir" action={<Link to="/payroll">Ke payroll</Link>}>
                  {d.payroll.history.length === 0 ? <EmptyState title="Belum ada run payroll">Buat run di halaman Payroll untuk melihat grafik ini.</EmptyState> : (
                    <div className="chart-split bars">
                      <div style={{ height: 220 }} role="img" aria-label={`Gaji bersih: ${d.payroll.history.map((h) => `${h.code} ${compactMoney(h.net)}`).join(', ')}`}>
                        <ResponsiveContainer>
                          <BarChart accessibilityLayer data={d.payroll.history} margin={{ top: 6, right: 4, left: 0, bottom: 0 }}>
                            <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: '#55627e' }} />
                            <YAxis tickLine={false} axisLine={false} width={54} tick={{ fontSize: 11, fill: '#55627e' }} tickFormatter={(v) => `${Math.round(v / 1e6)} jt`} />
                            <Tooltip cursor={{ fill: '#f4f7fc' }} formatter={(v) => [money(v), 'Gaji bersih']} labelFormatter={(_, p) => p?.[0]?.payload.code} />
                            <Bar dataKey="net" radius={[5, 5, 0, 0]} isAnimationActive={motion} animationDuration={800} animationEasing="ease-out" activeBar={{ fillOpacity: 0.8 }}>
                              {d.payroll.history.map((h, i) => <Cell key={h.code} fill={i === d.payroll.history.length - 1 ? '#f26a3d' : '#2563eb'} />)}
                            </Bar>
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                      <dl className="kv" style={{ gridTemplateColumns: '1fr' }}>
                        <div><dt>Gaji bersih periode {d.payroll.latest.code}</dt><dd className="num">{money(d.payroll.latest.net)}</dd></div>
                        <div><dt>Rata-rata gaji kotor</dt><dd className="num">{d.payroll.averageGross ? money(d.payroll.averageGross) : '-'}</dd></div>
                        <div><dt>Departemen biaya tertinggi</dt><dd>{d.payroll.topDepartment?.name ?? '-'}</dd></div>
                      </dl>
                    </div>
                  )}
                </Card>
                <Card title="Komposisi biaya payroll" sub={d.payroll.latest ? `Periode ${d.payroll.latest.code}` : ''}>
                  {!d.payroll.latest ? <EmptyState title="Belum ada data" /> : (
                    <Donut
                      format={money}
                      centerTop={compactMoney(d.payroll.breakdown.filter((b) => ['basic', 'allowance', 'employer'].includes(b.kind)).reduce((s, b) => s + Number(b.amount), 0))}
                      centerBottom="Total biaya"
                      data={d.payroll.breakdown.filter((b) => BREAK[b.kind]).map((b) => ({ name: BREAK[b.kind], value: Number(b.amount) }))}
                    />
                  )}
                </Card>
              </div>
            )}
          </>
        )}
      </Async>
      {rejecting && (
        <Dialog title={`Tolak cuti ${rejecting.legal_name}`} onClose={() => setRejecting(null)} footer={<><Button onClick={() => setRejecting(null)}>Batal</Button><Button variant="danger" disabled={reason.trim().length < 2 || busy === rejecting.id} onClick={() => decide(rejecting, 'reject', reason.trim())}>Tolak cuti</Button></>}>
          <div className="field"><label htmlFor="rj">Alasan penolakan</label><textarea id="rj" className="input" value={reason} onChange={(e) => setReason(e.target.value)} /><span className="hint">Alasan ini terlihat oleh karyawan dan tercatat di audit trail.</span></div>
        </Dialog>
      )}
      {toastNode}
    </>
  );
}
